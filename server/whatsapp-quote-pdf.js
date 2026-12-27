'use strict';

const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { customerItemLabel } = require('../shared/utils');
const { naira } = require('./whatsapp-quote');

async function renderWhatsAppQuotePdf(quote) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Quotation ${quote.ref}`);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.09, 0.21, 0.17);
  const muted = rgb(0.29, 0.36, 0.33);
  const margin = 42;
  let page, y;

  function startPage() {
    page = doc.addPage([595.28, 841.89]);
    y = page.getHeight() - margin;
    page.drawText('Quotation ' + quote.ref, { x: margin, y, size: 20, font: bold, color: ink });
    page.drawText(`Page ${doc.getPageCount()}`, { x: margin, y: 28, size: 9, font: regular, color: muted });
    y -= 29;
  }

  function line(value, { font = regular, size = 11 } = {}) {
    const supported = new Set(font.getCharacterSet());
    const valueForFont = Array.from(String(value).normalize('NFC'), char => {
      if (supported.has(char.codePointAt(0))) return char;
      const base = char.normalize('NFKD').replace(/\p{M}/gu, '');
      return [...base].every(part => supported.has(part.codePointAt(0))) && base ? base : '?';
    }).join('');
    const width = page.getWidth() - 2 * margin;
    let row = '';
    const addRow = () => {
      if (y < margin + 15) startPage();
      page.drawText(row, { x: margin, y, size, font, color: font === bold ? ink : muted });
      y -= size + 5;
    };
    for (const word of valueForFont.split(/\s+/)) {
      const next = row ? row + ' ' + word : word;
      if (row && font.widthOfTextAtSize(next, size) > width) {
        addRow();
        row = '';
      }
      if (row) row += ' ';
      for (const char of word) {
        if (font.widthOfTextAtSize(row + char, size) > width) { addRow(); row = ''; }
        row += char;
      }
    }
    if (row) addRow();
  }

  startPage();
  line(quote.business.name, { font: bold, size: 14 });
  line(quote.business.phone);
  if (quote.business.address) line(quote.business.address);
  line(`Date ${quote.date}`);
  y -= 12;
  line('Prepared for', { font: bold });
  line(quote.customer.name);
  line([quote.customer.phone, quote.customer.address].filter(Boolean).join(' | '));
  y -= 12;
  line('System estimate', { font: bold });
  line(`${quote.sizing.energy} kWh/day | ${quote.sizing.inverter} kVA inverter | ${quote.sizing.battery} kWh battery | ${quote.sizing.pv} kWp solar target`);
  if (quote.sizing.arrayKwp) line(`Quoted panel array ${quote.sizing.arrayKwp} kWp`);
  y -= 12;
  line('Itemized prices', { font: bold });
  quote.lines.forEach((item, index) => {
    line(`${index + 1}. ${customerItemLabel(item.label)}`, { font: bold });
    line(`${item.qty} x ${naira(item.unitKobo)} per unit  |  ${naira(item.qty * item.unitKobo)}`);
  });
  y -= 10;
  const total = quote.lines.reduce((sum, line) => sum + line.qty * line.unitKobo, 0);
  line(`Total ${naira(total)}`, { font: bold, size: 14 });
  line(quote.scope);
  return Buffer.from(await doc.save());
}

module.exports = { renderWhatsAppQuotePdf };
