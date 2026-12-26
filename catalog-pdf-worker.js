'use strict';

// Only the requested pages leave the browser. Keep PDF parsing off the UI thread.
importScripts('/vendor/pdf-lib.min.js?v=1.17.1');

async function submit(bytes, name, installerId) {
  const data = new FileReaderSync().readAsDataURL(new Blob([bytes])).split(',')[1];
  const response = await fetch('/api/catalog/import-preview', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ installerId, consent: true, files: [{ role: 'combined', name, contentType: 'application/pdf', data }] })
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok && Array.isArray(result.items)) return result;
  throw Object.assign(new Error(result.error || 'Could not read the catalog.'), {
    code: result.code || ([502, 503, 504].includes(response.status) ? 'catalog_preview_timeout'
      : response.ok ? 'catalog_preview_incomplete' : undefined),
    retryAfterSeconds: result.retryAfterSeconds
  });
}

async function prepare({ file, installerId, start }) {
  const bytes = await file.arrayBuffer();
  let source;
  try {
    source = await self.PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    throw new Error('Could not read the PDF. Export an unlocked copy and try again.');
  }
  const total = source.getPageCount();
  if (!total || start >= total) throw new Error('No readable pages. Select the PDF again.');
  let batchSize = 4, retries = 0;
  while (start < total) {
    const count = Math.min(batchSize, total - start);
    const range = `${start + 1}–${start + count}`;
    self.postMessage({ status: `Reading pages ${range} of ${total}…` });
    let chunk = bytes, name = file.name;
    if (count < total) {
      const part = await self.PDFLib.PDFDocument.create({ updateMetadata: false });
      const pages = await part.copyPages(source, Array.from({ length: count }, (_, i) => start + i));
      for (const page of pages) part.addPage(page);
      chunk = await part.save();
      name = `${file.name.slice(0, 82)} (pages ${range}).pdf`;
    }
    if (chunk.byteLength > 24 * 1024 * 1024) {
      if (count === 1) throw new Error('A single page exceeds 24 MB. Export a smaller PDF.');
      batchSize = Math.ceil(count / 2);
      continue;
    }
    let result;
    try {
      result = await submit(chunk, name, installerId);
    } catch (error) {
      if (['catalog_preview_incomplete', 'catalog_preview_timeout'].includes(error.code) && count > 1) {
        batchSize = Math.ceil(count / 2);
        continue;
      }
      const seconds = error.retryAfterSeconds || (error.code === 'catalog_preview_timeout' ? 5 : 60);
      if (!['catalog_token_limit', 'provider_throttled', 'catalog_preview_timeout'].includes(error.code) || seconds > 90 || retries >= 2) throw error;
      retries++;
      batchSize = Math.max(1, Math.ceil(count / 2));
      self.postMessage({ status: `Waiting ${seconds}s before retrying page ${start + 1} of ${total}…` });
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      continue;
    }
    start += count;
    retries = 0;
    self.postMessage({ next: start, items: result.items, done: start === total });
  }
}

self.onmessage = ({ data }) => prepare(data).catch(error => {
  self.postMessage({ error: error.message || 'PDF preparation failed. Please retry.' });
});
