(function (root) {
'use strict';
const MAX_ROWS = 2000;
function parseCsvRecords(input, delimiter = ',') {
  const records = [];
  let row = [], field = '', quoted = false, afterQuote = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else field += char;
      continue;
    }
    if (afterQuote && ![delimiter, '\r', '\n', ' ', '\t'].includes(char)) throw new Error('The CSV contains unexpected text after a quoted field.');
    if (char === '"') {
      if (field.trim()) throw new Error('The CSV contains a quote inside an unquoted field.');
      field = '';
      quoted = true;
      afterQuote = false;
    } else if (char === delimiter) {
      if (row.length >= 50) throw new Error('The CSV contains too many columns.');
      row.push(field.trim()); field = ''; afterQuote = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field.trim()); field = ''; afterQuote = false;
      if (row.some(value => value !== '')) records.push(row);
      row = [];
      if (records.length > MAX_ROWS + 1) throw new Error(`The CSV may contain no more than ${MAX_ROWS} data rows.`);
    } else {
      if (!afterQuote) field += char;
      else if (char !== ' ' && char !== '\t') throw new Error('The CSV contains unexpected text after a quoted field.');
    }
  }
  if (quoted) throw new Error('The CSV has an unclosed quoted field.');
  row.push(field.trim());
  if (row.some(value => value !== '')) records.push(row);
  if (records.length > MAX_ROWS + 1) throw new Error(`The CSV may contain no more than ${MAX_ROWS} data rows.`);
  return records;
}

const fields = {
  name: ['name','product name','product','product type','item name','item','description','product description','model','model name'],
  price_ngn: ['price ngn','price ngn pc','unit price ngn','unit price','purchase cost','purchase price','unit cost','cost','price','amount ngn'],
  brand: ['brand','manufacturer','supplier','make'],
  kind: ['kind','category','product category','item category','type'],
  valid_from: ['valid from','effective date','price date','date'],
  sku: ['sku','item code','product code','model code','model number','model no'],
  review_note: ['review note','note','notes']
};
function inspect(text) {
  const data = text.replace(/^\uFEFF/, '').trimStart();
  if (!data || /[\0\uFFFD]/.test(data)) throw new Error('Choose a non-empty UTF-8 CSV file.');
  const first = data.split(/[\r\n]/, 1)[0];
  const delimiter = ['\t',';',','].sort((a,b) => first.split(b).length - first.split(a).length)[0];
  const [headers, ...rows] = parseCsvRecords(data, delimiter);
  if (!headers || headers.length > 50 || headers.length < 2) throw new Error('Use a CSV with headings and separate columns for product and price.');
  const names = headers.map(h => h.toLowerCase().replace(/₦/g,' ngn ').replace(/[^a-z0-9]+/g,' ').trim());
  const columns = {};
  for (const [key, aliases] of Object.entries(fields)) {
    const matches = names.flatMap((name,i) => aliases.includes(name) ? [i] : []);
    columns[key] = matches.length === 1 ? matches[0] : -1;
  }
  const standard = delimiter === ',' && Object.keys(fields).every(k => k === 'review_note' || headers.some(h => h.toLowerCase() === k));
  if (standard) for (const key of Object.keys(fields)) columns[key] = headers.findIndex(h => h.toLowerCase() === key);
  return { headers, rows, columns, standard };
}
function combine(sheets) {
  const keys = Object.keys(fields);
  const lines = [keys.join(',')];
  for (const { headers, rows, columns, defaults = {} } of sheets) {
    if (!rows.length) throw new Error('The CSV has headings but no product rows.');
    const used = Object.values(columns).filter(i => i >= 0);
    if (new Set(used).size !== used.length) throw new Error('Choose a different column for each field.');
    for (const row of rows) {
      if (row.length !== headers.length) {
        lines.push('invalid column count');
        continue;
      }
      const values = Object.fromEntries(keys.map(k => [k, columns[k] >= 0 ? row[columns[k]] : defaults[k] || '']));
      if (columns.sku < 0) values.sku = values.name;
      values.price_ngn = values.price_ngn.replace(/^(?:NGN|₦)\s*/i,'').replace(/\s*NGN$/i,'');
      lines.push(keys.map(k => '"' + values[k].replace(/"/g,'""') + '"').join(','));
      if (lines.length > MAX_ROWS + 1) throw new Error('Select up to 2,000 price rows at once.');
    }
  }
  return lines.join('\n');
}
const api = { parseCsvRecords, inspect, combine };
if (typeof module === 'object' && module.exports) module.exports = api;
else root.SunwiseSupplierCsv = api;
})(globalThis);
