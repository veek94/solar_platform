'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'workspace-features.js'), 'utf8');

async function openImport(status, ok = true) {
  let modal, open;
  const calls = [];
  vm.runInNewContext(source, {
    apiMode: true, setInterval() {},
    window: { SunwiseSupplierCsv: require("../shared/supplier-csv"), SunwiseAppHandlers: { extend() {} } },
    document: { addEventListener(name, handler) { if (name === 'sunwise:open-catalog-import') open = handler; } },
    fetch: async url => { calls.push(url); return { ok, json: async () => status }; },
    showModal: (...args) => { modal = args; }
  });
  await open();
  assert.deepEqual(calls, ['/api/copilot/status']);
  return modal;
}

test('missing monthly limits offer the reviewed supplier CSV flow without an AI upload', async () => {
  const [, notice, form] = await openImport({ configured: false, providerConfigured: true, spendProtectionConfigured: true, monthlySpendConfigured: false });
  assert.match(notice, /on this device/);
  assert.match(form, /data-ai="false"/);
  assert.match((await openImport({}, false))[2], /data-ai="false"/);
});

test('configured AI keeps the multi-file picker and consent', async () => {
  const [, , form] = await openImport({ configured: true, catalogAiAllowed: true });
  assert.match(form, /name="importFiles" multiple/);
  assert.match(form, /name="consent" required/);
});

function importHarness(failures = [], items = []) {
  const calls = [], forms = [], submits = [], changes = [];
  let pause = true;
  const context = {
    apiMode: true, setInterval() {}, clearTimeout, setTimeout, allEquipmentCategories: () => [],
    syncQueue: Promise.resolve(), activeInstaller: { id: 'owner' },
    SunwiseFeedback: { beginButton: () => () => {} },
    window: { SunwiseSupplierCsv: require("../shared/supplier-csv"), SunwiseAppHandlers: { extend() {} } }, esc: String,
    document: { querySelector() {}, addEventListener(name, handler) {
      if (name === 'submit') submits.push(handler);
      if (name === 'change') changes.push(handler);
    } },
    FileReader: class { readAsDataURL() { this.result = 'data:,YQ=='; this.onload(); } },
    MutationObserver: class { observe() {} disconnect() {} },
    Worker: class {
      postMessage({ file, start }) {
        calls.push([file.name, start]);
        if (pause) {
          pause = false;
          this.onmessage({ data: { items: [], next: 4 } });
          this.onmessage({ data: { error: 'Wait 24 hours.' } });
        } else this.onmessage({ data: { items: [], next: 5, done: true } });
      }
      terminate() {}
    },
    async fetch(url, options) {
      const body = JSON.parse(options.body);
      calls.push([url, body.files?.map(file => file.name).join(',')]);
      const failure = failures.shift();
      if (failure) return { ok: false, status: failure.status, json: async () => failure };
      return { ok: true, json: async () => ({ items, rows: [{ rowNumber: 2, status: 'added', reviewNote: 'Check label' }] }) };
    },
    showModal: (...args) => forms.push(args)
  };
  vm.runInNewContext(source, context);
  const status = { querySelector() { return this; }, querySelectorAll() { return []; } }, partial = {}, label = { style: {} };
  const form = { id: 'catalog-import-form', dataset: {ai:'true'}, isConnected: true, querySelector: selector => selector === '[data-review-partial-import]' ? partial : status,
    elements: { readerMode: {value:'ai'}, csvAI: {}, importFiles: { name: 'importFiles' }, consent: { closest: () => label } } };
  const select = async files => {
    const target = Object.assign(form.elements.importFiles, { files, form });
    const handler = changes.find(fn => fn.toString().includes('supplierCsv('));
    await handler({ target });
  };
  const submit = () => submits.find(fn => fn.toString().includes('previewCatalogSelection('))({ target: form, preventDefault() {} });
  return { calls, forms, form, select, submit, status, partial };
}

test('mixed import batches both images separately and resumes the PDF without repeating images', async () => {
  const h = importHarness([], [{ name:'Panel', category:'Other' }]);
  await h.select(['sample.pdf','list.jpeg','list2.jpeg'].map(name => ({ name, size: 10 })));
  h.form.elements.consent.checked = true;
  await h.submit();
  assert.match(h.status.textContent, /page 5/);
  await h.submit();
  assert.deepEqual(h.calls, [['/api/catalog/import-preview','list.jpeg'],['/api/catalog/import-preview','list2.jpeg'],['sample.pdf',0],['sample.pdf',4]]);
  assert.equal(h.forms[0]?.[0], 'Review catalog import', h.status.textContent);
});

test('an incomplete combined preview splits the group and keeps completed files on retry', async () => {
  const h = importHarness([
    { code: 'catalog_preview_incomplete' },
    null,
    { code: 'catalog_token_limit', error: 'Wait 24 hours.' }
  ], [{ name:'Panel', category:'Other' }]);
  await h.select(['list.jpeg', 'list2.jpeg'].map(name => ({ name, size: 10 })));
  h.form.elements.consent.checked = true;
  await h.submit();
  assert.match(h.status.textContent, /Wait 24 hours/);
  await h.submit();
  assert.deepEqual(h.calls.map(([, names]) => names), [
    'list.jpeg,list2.jpeg', 'list.jpeg', 'list2.jpeg', 'list2.jpeg'
  ]);
  assert.equal(h.forms[0]?.[0], 'Review catalog import', h.status.textContent);
});

test('supplier CSV uses the private preview without AI and flagged rows start unchecked', async () => {
  const h = importHarness();
  await h.select([{ name: 'prices.csv', size: 100, text: async () => 'sku,name,brand,kind,price_ngn,valid_from,review_note\nA,Panel,B,panel,10,2026-01-01,Check label' }]);
  assert.equal(h.form.elements.consent.required, false);
  await h.submit();
  assert.deepEqual(h.calls, [['/api/catalog/prices/import-preview',undefined]]);
  assert.match(h.forms[0][2], /Check label/);
  assert.doesNotMatch(h.forms[0][2], / checked/);
  await h.select([{ name: 'random.csv', size: 25, text: async () => 'name,model' }]);
  assert.equal(h.form.elements.consent.required, false);
  await h.submit();
  assert.equal(h.calls.length, 1);
});

test('an interrupted batch lets the installer review completed rows without applying anything', async () => {
  const h = importHarness([null, { error: 'Provider quota reached.' }], [{ name: 'Test item', category: 'Other' }]);
  await h.select(['first.jpg', 'second.jpg'].map(name => ({ name, size: 10 * 1024 * 1024 })));
  h.form.elements.consent.checked = true;
  await h.submit();
  assert.equal(h.partial.hidden, false);
  h.partial.onclick();
  assert.match(h.forms[0][1], /1 item extracted from first.jpg/);
  assert.match(h.forms[0][2], /Only completed parts are shown/);
  assert.match(h.forms[0][2], /Import paused at second.jpg/);
  assert.equal(h.calls.length, 2);
});

test('Table 1 and a second supplier sheet map to one private preview without AI', async () => {
  const h = importHarness();
  await h.select(['Table 1.csv', 'Table 2.csv'].map((name,i) => ({name, size: 100,
    text: async () => 'Product Type;Price (NGN/pc)\nPanel ' + i + ';₦25,000'})));
  for (const i of [0,1]) {
    for (const [field,value] of Object.entries({name:0,price_ngn:1,brand:-1,kind:-1,valid_from:-1,sku:-1})) {
      h.form.elements['csv-' + i + '-' + field] = {value:String(value)};
    }
    for (const [field,value] of Object.entries({brand:'Sample',kind:'Solar panel',valid_from:'2025-01-01'})) {
      h.form.elements['csv-' + i + '-' + field + '-fixed'] = {value};
    }
  }
  await h.submit();
  assert.deepEqual(h.calls, [['/api/catalog/prices/import-preview',undefined]]);
  assert.equal(h.form.elements.consent.required, false);
});

test('malformed CSV stays local even if AI consent was checked', async () => {
  const h = importHarness();
  await h.select([{name:'Table 1.csv', size: 42, text: async () => 'name,price\n"unfinished'}]);
  h.form.elements.consent.checked = true;
  await h.submit();
  assert.match(h.status.textContent,/unclosed/);
  assert.equal(h.calls.length,0);
});

test('a token block with zero rows offers no dead review button or extra requests', async () => {
  const h = importHarness([{code:'catalog_token_limit',error:'Try later.'}]);
  await h.select(['a.jpeg','b.jpeg'].map(name=>({name,size:10})));
  h.form.elements.consent.checked = true;
  await h.submit();
  assert.equal(h.calls.length,1);
  assert.equal(h.partial.hidden,true);
  assert.equal(h.partial.onclick,null);
  assert.match(h.status.textContent,/Try later/);
});
test('local price reader keeps uncertain lines editable and orders PDF text by position', () => {
  const {priceRow,pdfLines} = require('../supplier-reader');
  const lines = pdfLines([{str:'20,000',transform:[1,0,0,1,40,90]}, {str:'1 PANEL RT 60W Mono 15 Years',transform:[1,0,0,1,0,91]}]);
  assert.deepEqual(priceRow(lines[0]),{name:'PANEL RT 60W Mono',price:'20000',category:'Solar panel'});
  assert.equal(priceRow('Inverter 1.5KW (24V)').price,'');
  assert.equal(priceRow('Battery USD 700').price,'');
});

test('bulk import selects eligible rows, leaves exceptions editable and clears without submitting', () => {
  const handlers = {};
  vm.runInNewContext(source, {
    window:{SunwiseAppHandlers:{extend(){}}}, setInterval(){},
    document:{addEventListener(name,fn) {
      if (fn.toString().includes('updateImportSelection')) handlers[name]=fn;
    }}
  });
  for (const id of ['reader-review','supplier-price-import-review-form','catalog-import-review-form']) {
    const status = {}, boxes = [0,1,2].map(value => ({value, checked:false,disabled:value===2, closest:()=>null, matches:()=>true}));
    const form = {id, elements:{},querySelector:()=>status,querySelectorAll:()=>boxes};
    for (const box of boxes) {
      box.form = form;
      for (const field of ['product','cost','kind']) form.elements[field+'-'+box.value]={value:'1'};
    }
    form.elements['kind-1'].value='';
    const click = action => handlers.click({target:{closest:()=>({form,dataset:{importSelect:action}})}});
    click('all');
    assert.equal(boxes[0].checked,true);
    assert.equal(boxes[1].checked,id!=='reader-review');
    assert.equal(boxes[2].checked,false);
    form.elements['kind-1'].value='Inverter';
    click('all');
    assert.equal(status.textContent,'2 selected');
    boxes[0].checked=false;
    handlers.change({target:boxes[0]});
    assert.equal(status.textContent,'1 selected');
    click('none');
    assert.equal(boxes[1].checked,false);
    assert.equal(status.textContent,'0 selected');
  }
});

test('free import hides AI consent even when the provider is ready', async () => {
  const [,notice,form] = await openImport({configured:true,catalogAiAllowed:false});
  assert.match(notice,/Upgrade to a paid plan/);
  assert.doesNotMatch(form,/name="consent"/);
  assert.match(form,/data-ai="false"/);
  const h = importHarness();
  h.form.dataset = {ai:'false',paidRequired:'true'};
  delete h.form.elements.consent;
  await h.select([{name:'prices.csv',size:120,text:async()=> 'sku,name,brand,kind,price_ngn,valid_from\nA,Panel,B,panel,10,2025-01-01'}]);
  await h.submit();
  assert.deepEqual(h.calls,[['/api/catalog/prices/import-preview',undefined]]);
  await h.select([{name:'list.xlsx',size:120}]);
  await h.submit();
  assert.equal(h.calls.length,1);
});

test('AI imports require a current paid term for Pro and Founding', () => {
  const {canImportCatalogWithAi} = require('../server/plan-billing');
  for (const plan of ['pro','founding']) {
    for (const paidThrough of [null,'2026-01-01','2026-02-31']) {
      assert.equal(canImportCatalogWithAi({plan,paidThrough},'2026-02-01'),false);
    }
    assert.equal(canImportCatalogWithAi({plan,paidThrough:'2026-02-01'},'2026-02-01'),true);
  }
  assert.equal(canImportCatalogWithAi({plan:'free',paidThrough:'2099-01-01'}),false);
});

test('Back from a completed preview restores the file picker and its finished state', () => {
  const app = fs.readFileSync(path.join(__dirname,'..','app.js'),'utf8');
  const fn = name => app.split(/\r?\n/).find(line => line.startsWith('function '+name+'('));
  const original = {files:['catalogue.pdf'], disabled:true, busy:true, page:3};
  const modal = {querySelector: selector => selector.includes('catalog-import-form') ? original : null};
  const root = {
    childNodes:[original],querySelector:()=>modal,
    set innerHTML(value) { this.childNodes=[{html:value}]; },
    replaceChildren(...nodes) { this.childNodes=nodes; }
  };
  const context={document:{querySelector:()=>root},esc:String,modalHistory:[]};
  vm.runInNewContext(fn('showModalBase')+'\n'+fn('backModal'),context);
  context.showModalBase('Check scanned prices','','preview');
  original.disabled=false;
  original.busy=false;
  context.backModal();
  assert.equal(root.childNodes[0],original);
  assert.equal(root.childNodes[0].disabled,false);
  assert.equal(root.childNodes[0].page,3);
  assert.deepEqual(root.childNodes[0].files,['catalogue.pdf']);
});

test('price review suggests 30% markup and leaves existing price changes unchecked', () => {
  const start = source.indexOf('function supplierPriceRowsMarkup(');
  const fn = source.slice(start,source.indexOf('\n  }',start)+4);
  const render = vm.runInNewContext('('+fn+')',{bulkControls:'',markupControls:'',esc:String});
  const html = render({rows:[
    {rowNumber:2,status:'added',priceNgn:100000},
    {rowNumber:3,status:'changed',priceNgn:100000,sellingPriceNgn:145000},
    {rowNumber:4,status:'rejected'},
    {rowNumber:5,status:'unchanged',priceNgn:100000,sellingPriceNgn:130000}
  ]});
  assert.match(html,/name="sell-2"[^>]*value="130000"/);
  assert.match(html,/Current selling price ₦145,000/);
  assert.doesNotMatch(html,/value="3" checked|name="sell-4"/);
  assert.match(html,/value="5" disabled/);
});

test('batch markup recalculates from purchase cost, including zero markup, without changing selections',()=>{
  const start = source.indexOf('function applyMarkup(');
  const fn = source.slice(start,source.indexOf('\n  }',start)+4);
  const apply = vm.runInNewContext('('+fn+')',{updateImportSelection:()=>{}});
  const rows = [100000,200000,0].map(cost=>({dataset:{purchaseCost:String(cost)},closest:()=>null,value:'9'}));
  const batchMarkup = {value:'12.5',checkValidity:()=>true,focus:()=>{}};
  const form = {elements:{batchMarkup},querySelector:()=>({}),querySelectorAll:()=>rows};
  apply(form);
  assert.deepEqual(rows.map(r=>r.value),['112500','225000','9']);
  batchMarkup.value='0';
  apply(form);
  assert.equal(rows[0].value,'100000');
  batchMarkup.value='-1';
  apply(form);
  assert.equal(rows[0].value,'100000');
});
