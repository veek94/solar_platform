'use strict';

const REQUIRED_HEADERS = ['sku', 'name', 'brand', 'kind', 'price_ngn', 'valid_from'];
const MAX_CSV_BYTES = 1_000_000;
const MAX_ROWS = 2_000;
const CATEGORY_ALIASES = new Map([
  ['inverter', 'Inverter'],
  ['battery', 'Battery'],
  ['panel', 'Solar panel'], ['solar panel', 'Solar panel'], ['solar_panel', 'Solar panel'], ['solar module', 'Solar panel'],
  ['controller', 'Controller'], ['charge controller', 'Controller'], ['mppt', 'Controller'], ['pwm', 'Controller'],
  ['cable', 'Cable'],
  ['breaker', 'Breaker'],
  ['protection', 'Protection'], ['protection box', 'Protection'],
  ['accessory', 'Accessories'], ['accessories', 'Accessories'],
  ['mounting hardware', 'Mounting hardware'], ['bos', 'Balance of systems (BoS)'], ['balance of systems', 'Balance of systems (BoS)'],
  ['other', 'Other']
]);

function normalizeProductKey(brand, model) {
  return `${String(brand || '').normalize('NFKC')} ${String(model || '').normalize('NFKC')}`
    .trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}

function parseCsvRecords(input) {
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
    if (afterQuote && ![',', '\r', '\n', ' ', '\t'].includes(char)) throw new Error('The CSV contains unexpected text after a quoted field.');
    if (char === '"') {
      if (field.trim()) throw new Error('The CSV contains a quote inside an unquoted field.');
      field = '';
      quoted = true;
      afterQuote = false;
    } else if (char === ',') {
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

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizePriceDate(value) {
  if (validDateOnly(value)) return value;
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!parts) return '';
  const [, firstPart, secondPart, year] = parts;
  const first = Number(firstPart);
  const second = Number(secondPart);
  if (first <= 12 && second <= 12 && first !== second) return '';
  const [day, month] = second > 12 ? [second, first] : [first, second];
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return validDateOnly(date) ? date : '';
}

function categoryForKind(value) {
  const normalized = String(value || '').normalize('NFKC').trim().toLocaleLowerCase('en').replace(/\s+/g, ' ');
  return CATEGORY_ALIASES.get(normalized) || '';
}

function parseSupplierPriceCsv(csv, { today = new Date().toISOString().slice(0, 10) } = {}) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('Choose a non-empty UTF-8 CSV price list.');
  if (Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) throw new Error('CSV price lists must be 1 MB or smaller.');
  if (csv.includes('\0')) throw new Error('The CSV contains invalid binary characters.');
  const records = parseCsvRecords(csv.replace(/^\uFEFF/, ''));
  if (!records.length) throw new Error('The CSV has no header row.');
  const headers = records[0].map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) throw new Error('The CSV contains duplicate column names.');
  const missing = REQUIRED_HEADERS.filter(header => !headers.includes(header));
  if (missing.length) throw new Error(`CSV is missing required columns: ${missing.join(', ')}.`);
  if (headers.length > 50) throw new Error('The CSV contains too many columns.');
  const column = Object.fromEntries(REQUIRED_HEADERS.map(name => [name, headers.indexOf(name)]));
  const seenKeys = new Set();
  const rows = records.slice(1).map((values, index) => {
    const rowNumber = index + 2;
    const reject = reason => ({ rowNumber, status: 'rejected', reason });
    if (values.length !== headers.length) return reject('The number of values does not match the header.');
    const sku = values[column.sku].trim();
    const name = values[column.name].trim();
    const brand = values[column.brand].trim();
    const rawKind = values[column.kind].trim();
    if ([['SKU', sku, 120], ['name', name, 160], ['brand', brand, 120], ['kind', rawKind, 80]]
      .some(([label, value, max]) => value.length > max || /[\u0000-\u001f\u007f]/.test(value))) {
      return reject('SKU, name, brand, or kind is too long or contains control characters.');
    }
    const category = categoryForKind(rawKind);
    const rawPrice = values[column.price_ngn].trim();
    const validFrom = normalizePriceDate(values[column.valid_from].trim());
    if (!sku || !name || !brand || !rawKind) return reject('SKU, name, brand, and kind are required.');
    if (!category) return reject('Item kind is not supported. Use a recognized inventory category.');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(rawPrice)) return reject('Price must be a non-negative NGN amount with at most two decimal places.');
    const priceNgn = Number(rawPrice.replace(/,/g, ''));
    const costKobo = Math.round(priceNgn * 100);
    if (!Number.isSafeInteger(costKobo) || costKobo < 0) return reject('Price is outside the supported range.');
    if (!validFrom) return reject('Enter a real date for valid_from. Use YYYY-MM-DD if the day and month could be swapped.');
    if (validFrom > today) return reject('This price takes effect in the future; import it when valid_from is reached.');
    const productKey = normalizeProductKey(brand, name);
    if (!productKey || seenKeys.has(productKey)) return reject('This product appears more than once in the file.');
    seenKeys.add(productKey);
    const noteColumn = headers.indexOf('review_note');
    const reviewNote = noteColumn >= 0 ? values[noteColumn].trim().slice(0, 240) : '';
    return { rowNumber, sku, name, brand, category, rawKind, priceNgn, costKobo, validFrom, productKey, ...(reviewNote ? { reviewNote } : {}) };
  });
  return rows;
}

function previewSupplierPriceRows(rows, catalog = []) {
  const existingByKey = new Map();
  for (const item of catalog) {
    const key = normalizeProductKey(item?.brand, item?.name);
    if (!key) continue;
    const matches = existingByKey.get(key) || [];
    matches.push(item);
    existingByKey.set(key, matches);
  }
  const result = rows.map(row => {
    if (row.status === 'rejected') return row;
    const matches = existingByKey.get(row.productKey) || [];
    if (matches.length > 1) return { rowNumber: row.rowNumber, status: 'rejected', reason: 'More than one inventory item has this brand and model; resolve the duplicate before importing.' };
    const existing = matches[0];
    if (!existing) return { ...row, status: 'added', existingId: null, previousCost: null };
    if (String(existing.category || '').trim().toLowerCase() !== row.category.toLowerCase()) {
      return { rowNumber: row.rowNumber, status: 'rejected', reason: 'A matching brand and model already exists under a different category; review it manually.' };
    }
    const previousCost = Math.round(Number(existing.cost) * 100);
    return {
      ...row,
      status: Number.isSafeInteger(previousCost) && previousCost === row.costKobo ? 'unchanged' : 'changed',
      existingId: String(existing.id),
      previousCost: Number.isSafeInteger(previousCost) ? previousCost : null,
      sellingPrice: Number.isFinite(Number(existing.price)) && Number(existing.price) >= 0 ? Number(existing.price) : 0
    };
  });
  const summary = { added: 0, changed: 0, unchanged: 0, rejected: 0 };
  for (const row of result) summary[row.status] += 1;
  return { rows: result, summary };
}

module.exports = {
  REQUIRED_HEADERS,
  MAX_CSV_BYTES,
  MAX_ROWS,
  normalizeProductKey,
  parseSupplierPriceCsv,
  previewSupplierPriceRows,
  categoryForKind
};
