(function(root) {
  'use strict';
  function pdfLines(items) {
    const lines = [];
    for (const item of items.filter(i => i.str?.trim()).sort((a,b) => b.transform[5] - a.transform[5])) {
      const y = item.transform[5];
      if (!lines.length || Math.abs(lines.at(-1).y-y) > 3) lines.push({ y, words: [] });
      lines.at(-1).words.push(item);
    }
    return lines.map(line => line.words.sort((a,b) => a.transform[4]-b.transform[4]).map(i => i.str).join(' '));
  }

  function priceRow(raw) {
    const line = raw.trim().replace(/[|]+/g,' ').replace(/\s+/g,' ').trim();
    const match = /(?:^|\s)(?:₦|NGN)?\s*((?:\d{1,3}(?:,\d{3})+|\d{3,})(?:\.\d{1,2})?)\s*(?:NGN)?$/i.exec(line);
    const name = (match ? line.slice(0,match.index) : line).replace(/^\d{1,3}[.)]?\s+/,'').replace(/\s+(?:(?:one|\d+)\s*years?|out of stock)$/i,'').trim();
    const category = [['Solar panel',/\b(?:panel|module)s?\b/i],['Battery',/\bbatter(?:y|ies)\b/i],['Inverter',/\binverters?\b/i],['Cable',/\bcables?\b/i],['Controller',/\bcontrollers?\b/i],['Breaker',/\bbreakers?\b/i]].find(([,re]) => re.test(name))?.[0] || '';
    return { name, category, price: match && name && !/(?:USD|\$|EUR|GBP|€|£)/i.test(line) ? match[1].replaceAll(',','') : '' };
  }

  // Clear continuous table borders before enlarging small phone screenshots.
  function prepare(canvas) {
    const {width:w,height:h} = canvas;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    const pixels = ctx.getImageData(0,0,w,h);
    const xs = new Uint32Array(w), ys = new Uint32Array(h);
    for (let i=0;i<w*h;i++) {
      if (pixels.data[i*4+1]<125) { xs[i%w]++; ys[Math.floor(i/w)]++; }
    }
    for (let i=0;i<w*h;i++) {
      if (xs[i%w]>h*.58 || ys[Math.floor(i/w)]>w*.65) pixels.data.fill(255,i*4,i*4+3);
    }
    ctx.putImageData(pixels,0,0);
    if (w >= 1500) return canvas;
    const zoom = Math.min(4,1350/w,Math.sqrt(5000000/(w*h)));
    if (zoom <= 1) return canvas;
    const big = document.createElement('canvas');
    big.width = w*zoom; big.height = h*zoom;
    big.getContext('2d').drawImage(canvas,0,0,big.width,big.height);
    return big;
  }

  async function read(files, report, current, start=1, end=0, stop=()=>false) {
    const rows = [], skipped = [];
    let worker, rejectWorker;
    const failed = new Promise((_,reject) => { rejectWorker = reject; });
    async function recognize(canvas) {
      if (!worker) {
        const {default: engine} = await import('/reader/ocr.js');
        worker = await Promise.race([failed,engine.createWorker('eng',1,{
          workerPath:'/reader/worker.js', corePath:'/reader', langPath:'/reader',
          logger: m => { if (m.status === 'recognizing text') report('Reading text on this device · ' + Math.round(100*m.progress) + '%'); }, workerBlobURL:false, cacheMethod:'none', errorHandler:() => rejectWorker(new Error('Text reader failed to start. Check your connection and reopen the import.'))
        })]);
        await worker.setParameters({ tessedit_pageseg_mode:'6' });
      }
      const result = await Promise.race([failed,worker.recognize(prepare(canvas))]);
      return result.data.text.split(/\r?\n/);
    }
    function collect(lines,source) {
      const before = rows.length;
      for (const line of lines) {
        if (rows.length >= 500) throw new Error('Review up to 500 lines at once. Choose a smaller page range for the rest.');
        if (line.trim()) rows.push({ raw:line.trim().slice(0,400), source, ...priceRow(line.slice(0,400)) });
      }
      if (before === rows.length) skipped.push(source + ' had no readable text.');
    }
    try {
      for (const file of files) {
        if (!current()) break;
        if (stop()) { skipped.push(file.name + ' was not read.'); continue; }
        report('Reading ' + file.name + ' on this device…');
        try {
          if (/\.pdf$/i.test(file.name)) {
            const pdf = await import('/reader/pdf.js');
            pdf.GlobalWorkerOptions.workerSrc = '/reader/pdf.worker.js';
            const task = pdf.getDocument({data:await file.arrayBuffer(), isEvalSupported:false, useWasm:false, wasmUrl:'/reader/', maxImageSize:24000000});
            try {
              const doc = await task.promise;
              const last = Math.min(end || start+9,doc.numPages);
              if (last < start || last-start >= 10) throw new Error('Select up to 10 consecutive pages in this PDF.');
              for (let p=start;p<=last && current();p++) {
                report(file.name + ' · page ' + p + ' of ' + doc.numPages);
                const page = await doc.getPage(p);
                try {
                  let lines = pdfLines((await page.getTextContent()).items);
                  if (!lines.some(line => priceRow(line).price)) {
                    const base = page.getViewport({scale:1});
                    const viewport = page.getViewport({scale:Math.min(2000/base.width,3000/base.height)});
                    const canvas = document.createElement('canvas');
                    canvas.width=viewport.width; canvas.height=viewport.height;
                    await page.render({canvas,viewport}).promise;
                    const scanned = await recognize(canvas);
                    if (scanned.some(s=>s.trim())) lines = scanned;
                  }
                  collect(lines,file.name + ' p.' + p);
                } finally { page.cleanup(); }
                if (stop()) {
                  if (p < last) skipped.push(file.name + ' paused after page ' + p + '.');
                  break;
                }
              }
              if (!stop() && last < doc.numPages) skipped.push(file.name + ' continues on page ' + (last+1) + ' of ' + doc.numPages + '.');
            } finally { await task.destroy(); }
          } else {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1,2200/bitmap.width,3200/bitmap.height);
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width*scale; canvas.height = bitmap.height*scale;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle='white'; ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
            bitmap.close();
            collect(await recognize(canvas),file.name);
          }
        } catch (error) { skipped.push(file.name + ' · ' + error.message); }
      }
    } finally { if (worker) await worker.terminate(); }
    if (!rows.length) throw new Error(skipped.join(' ') || 'No readable lines found.');
    return {rows, skipped};
  }
  const api = {read, priceRow, pdfLines};
  if (typeof module !== 'undefined') module.exports = api;
  else root.SunwiseReader = api;
})(globalThis);
