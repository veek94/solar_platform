'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PDFDocument } = require('pdf-lib');
const worker = fs.readFileSync(path.join(__dirname, '..', 'catalog-pdf-worker.js'), 'utf8');
const library = fs.readFileSync(require.resolve('pdf-lib/dist/pdf-lib.min.js'), 'utf8');

async function fixture(count, size = 0) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([200 + i, 400]);
    if (size) {
      const stream = doc.context.stream('%' + 'x'.repeat(Math.floor(size / count)) + '\n');
      page.node.addContentStream(doc.context.register(stream));
    }
  }
  return doc.save();
}

async function run(bytes, failures = [], start = 0) {
  const events = [], requests = [], delays = [];
  const context = vm.createContext({
    Uint8Array, ArrayBuffer, setTimeout, clearTimeout,
    importScripts() { vm.runInContext(library, context); },
    Blob: class { constructor([chunk]) { this.bytes = chunk; } },
    FileReaderSync: class {
      readAsDataURL(blob) { return 'data:application/pdf;base64,' + Buffer.from(blob.bytes).toString('base64'); }
    },
    async fetch(url, options) {
      assert.equal(url, '/api/catalog/import-preview');
      const body = JSON.parse(options.body);
      assert.equal(body.consent, true);
      assert.equal(body.installerId, 'installer');
      const pdf = await PDFDocument.load(Buffer.from(body.files[0].data, 'base64'));
      const pages = pdf.getPages().map(page => page.getWidth() - 200);
      requests.push(pages);
      const failure = failures.shift();
      return { ok: !failure, json: async () => failure || { items: pages } };
    },
    postMessage(message) { events.push(message); }
  });
  context.self = context;
  vm.runInContext(worker, context);
  context.setTimeout = (fn, ms) => {
    if (ms >= 1000) { delays.push(ms); fn(); }
    else return setTimeout(fn, ms);
  };
  await context.onmessage({ data: { file: { name: 'sample.pdf', arrayBuffer: async () => bytes.buffer }, installerId: 'installer', start } });
  return { events, requests, delays };
}

test('18.5 MB PDF keeps page order and resumes with smaller requests after a token limit', async () => {
  const bytes = await fixture(9, 18500000);
  assert.equal((bytes.length / 1e6).toFixed(1), '18.5');
  const token = { code: 'catalog_token_limit', retryAfterSeconds: 12, error: 'limit' };
  const { events, requests, delays } = await run(bytes, [null, token]);
  assert.equal(events.at(-1).done, true, events.at(-1).error);
  assert.deepEqual(requests, [[0,1,2,3], [4,5,6,7], [4,5], [6,7], [8]]);
  assert.deepEqual(delays, [12000]);
  assert.deepEqual(events.flatMap(e => e.items || []), [0,1,2,3,4,5,6,7,8]);
});

test('an incomplete PDF batch is retried in smaller page ranges', async () => {
  const { events, requests, delays } = await run(await fixture(5), [
    { code: 'catalog_preview_incomplete', error: 'Incomplete preview.' }
  ]);
  assert.equal(events.at(-1).done, true, events.at(-1).error);
  assert.deepEqual(requests, [[0,1,2,3], [0,1], [2,3], [4]]);
  assert.deepEqual(delays, []);
  assert.deepEqual(events.flatMap(event => event.items || []), [0,1,2,3,4]);
});

test('a timed-out PDF request shrinks the batch and retains page order', async () => {
  const { events, requests } = await run(await fixture(5), [
    { code: 'catalog_preview_timeout', error: 'Timed out.' }
  ]);
  assert.deepEqual(requests, [[0,1,2,3], [0,1], [2,3], [4]]);
  assert.deepEqual(events.flatMap(event => event.items || []), [0,1,2,3,4]);
  assert.equal(events.at(-1).done, true);
});

test('PDF import stops on quota, resumes at the next page, and bounds token retries', async () => {
  const bytes = await fixture(6);
  const stopped = await run(bytes, [null, { code: 'provider_quota', error: 'quota' }]);
  assert.equal(stopped.events.at(-1).error, 'quota');
  assert.deepEqual(stopped.delays, []);
  const continued = await run(bytes, [], stopped.events.find(e => e.next).next);
  assert.deepEqual(continued.requests, [[4,5]]);
  const token = { code: 'catalog_token_limit', error: 'limit' };
  const limited = await run(bytes, [token, token, token]);
  assert.deepEqual(limited.delays, [60000,60000]);
  assert.equal(limited.events.at(-1).error, 'limit');
  assert.equal((await run(new Uint8Array([1,2,3]))).requests.length, 0);
});
