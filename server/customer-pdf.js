'use strict';

const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { customerItemLabel } = require('../shared/utils');

// Only receives the public portal view, never the installer's workspace.
async function customerPdf({ project, businessContact: contact, quotePaymentDetails }, invoice) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const supported = new Set(regular.getCharacterSet());
  const clean = value => Array.from(String(value ?? '').replace(/\s+/g, ' ').replace(/₦/g, 'NGN '),
    c => supported.has(c.codePointAt(0)) ? c : c.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^ -~]/g, '?')).join('').trim();
  const green = rgb(.07,.22,.18), lime = rgb(.83,.94,.47), pale = rgb(.93,.97,.94);
  const white = rgb(1,1,1), grey = rgb(.3,.39,.36);
  const title = invoice?.proposed ? 'Proposed invoice revision ' + invoice.revision : invoice ? 'Invoice' : project.status === 'Estimate under review' ? 'Preliminary estimate' : 'Quotation';
  const amount = n => Number(n).toLocaleString('en-NG', { maximumFractionDigits:2 });
  const staged = invoice && Number(invoice.quotationTotal) > Number(invoice.amount);
  const fullItems = staged && Array.isArray(invoice.quotationItems) && invoice.quotationItems.length ? invoice.quotationItems : null;
  const items = fullItems || (invoice ? invoice.items : project.items);
  const percentage = staged ? Number((Number(invoice.amount) / Number(invoice.quotationTotal) * 100).toFixed(2)) : null;
  const bank = invoice ? invoice.paymentDetails : quotePaymentDetails;
  doc.setTitle(title + ' - ' + clean(invoice?.id || project.name));
  let page, y;
  function box(top, height, color) {
    page.drawRectangle({x:36, y:842-top-height, width:523, height, color});
  }
  function text(value, x, top, size=10, font=regular, color=green, width=500, right=false) {
    const str = clean(value);
    if (!str) return;
    size = Math.min(size, width / font.widthOfTextAtSize(str,1));
    page.drawText(str, {x:right ? x-font.widthOfTextAtSize(str,size) : x, y:842-top-size, size, font, color});
  }
  function wrap(value, width, size=10, font=regular) {
    const lines = [];
    let row = '';
    for (const word of clean(value).split(' ')) {
      if (row && font.widthOfTextAtSize(row+' '+word,size)>width) {lines.push(row); row='';}
      if (row) row+=' ';
      for (const char of word) {
        if (font.widthOfTextAtSize(row+char,size)>width) {lines.push(row); row='';}
        row+=char;
      }
    }
    return [...lines,row];
  }
  function logo(x,top,r) {
    const cy=842-top;
    page.drawCircle({x,y:cy,size:r,color:green});
    page.drawCircle({x,y:cy,size:r*.39,color:lime});
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      const point=t=>({x:x+t*r*Math.cos(a),y:cy+t*r*Math.sin(a)});
      page.drawLine({start:point(.56),end:point(.83),thickness:r*.13,color:lime});
    }
  }
  function begin() {
    page=doc.addPage([595,842]);
    logo(474,46,15);
    text('Sunwise',496,38,14,bold);
    text(title+'  /  '+doc.getPageCount(),36,803,9,regular,grey);
    logo(459,809,7);
    text('Powered by Sunwise',472,804,9,bold);
    y=32;
    for(const line of wrap(contact.businessName,395,15,bold)) {text(line,36,y,15,bold); y+=18;}
    for(const line of [contact.phone,contact.email,contact.address].filter(Boolean).flatMap(v=>wrap(v,390,9))){
      text(line,36,y+2,9,regular,grey); y+=12;
    }
    y=Math.max(78,y+17);
    const caption = wrap(invoice ? invoice.id+'  /  '+invoice.stage : project.name + (project.status === 'Estimate under review' ? ' / Equipment compatibility under review' : ''),490);
    const fields = [
      ['PREPARED FOR',project.customer,49,178],
      ['SITE',[project.city,project.state].filter(Boolean).join(', '),240,166],
      invoice ? ['DUE DATE',invoice.due,420,128] : ['VALID FOR',project.validity,420,128]
    ].map(([label,value,x,w])=>[label,wrap(value || '-',w,10,bold),x]);
    const h=79+caption.length*13+Math.max(...fields.map(f=>f[1].length))*13;
    box(y,h,green);
    text(title,49,y+9,23,bold,lime);
    caption.forEach((v,i)=>text(v,49,y+38+i*13,10,regular,white));
    for(const [label,lines,x] of fields){
      const top=y+49+caption.length*13;
      text(label,x,top,8,bold,lime);
      lines.forEach((v,i)=>text(v,x,top+13+i*13,10,bold,white));
    }
    y+=h;
    const d=(invoice || project).design || {};
    const system = [[d.inverter,'kVA inverter'],[d.battery,'kWh battery'],[d.pv,'kWp solar array']]
      .filter(([v])=>v!=null).map(([v,u])=>v+' '+u).join('   /   ');
    if(system){box(y,26,pale);text(system,49,y+7,10,bold,green,495);y+=26;}
    y+=16;
  }
  function columns(){
    box(y,26,pale);
    text('Description',46,y+8,9,bold);
    text('Qty',320,y+8,9,bold,green,40,true);
    text('Unit price (NGN)',431,y+8,9,bold,green,105,true);
    text('Amount (NGN)',549,y+8,9,bold,green,110,true);
    y+=26;
  }
  begin();
  if (staged) {
    box(y, 30, pale);
    text('Payment for this stage: '+percentage+'% of the full quotation',49,y+8,11,bold);
    y+=39;
  }
  if (fullItems) {
    text('Full quotation items and prices',46,y,10,bold,grey);
    y+=18;
  }
  if(items.length) columns();
  items.forEach((item,i)=>{
    const lines=wrap(customerItemLabel(item.label),234);
    const height=16+lines.length*13;
    if(y+height>777){begin();columns();}
    if(i%2)box(y,height,rgb(.97,.98,.97));
    lines.forEach((line,j)=>text(line,46,y+8+13*j));
    text(item.qty,320,y+8,10,regular,green,36,true);
    text(item.pricePending?'Pending':amount(item.price),431,y+8,10,regular,green,103,true);
    text(item.pricePending?'Pending':amount(item.qty*item.price),549,y+8,10,bold,green,110,true);
    y+=height;
  });
  const details = bank && [bank.bankName,bank.accountName,bank.accountNumber].every(Boolean)
    ? [['BANK',bank.bankName],['ACCOUNT HOLDER',bank.accountName],['ACCOUNT NUMBER',bank.accountNumber]]
        .map(([key,v])=>[key,wrap(v,156,10,bold)]) : [];
  const bankHeight=details.length ? 56+13*Math.max(...details.map(f=>f[1].length)) : 0;
  if(y+bankHeight+(invoice?124:68)>785)begin();
  y+=10;
  if(invoice){
    if(Number.isFinite(invoice.quotationTotal) && invoice.quotationTotal > 0) {
      text('Full quotation total   NGN '+amount(invoice.quotationTotal),46,y,11,bold);
      y+=20;
    }
    text((staged ? 'Amount for this stage'+(percentage !== null ? ' ('+percentage+'% of quotation)' : '') : 'Invoice amount')+'   NGN '+amount(invoice.amount),46,y,11,bold);
    text('Paid   NGN '+amount(invoice.paid || 0),549,y,11,bold,green,235,true);
    y+=24;
  }
  const total=invoice ? Math.max(0,invoice.amount-(invoice.paid || 0)) : items.reduce((sum,i)=>sum+i.qty*i.price,0);
  box(y,38,green);
  text(invoice?.proposed?'Proposed balance':invoice?'Balance due now':'Quotation total',49,y+12,12,bold,white);
  text(!invoice && items.some(i=>i.pricePending)?'Pending':'NGN '+amount(total),546,y+9,16,bold,lime,330,true);
  y+=52;
  if(details.length){
    box(y,bankHeight,pale);
    text('Bank details',49,y+9,11,bold);
    details.forEach(([key,lines],i)=>{
      text(key,49+i*170,y+28,8,bold,grey);
      lines.forEach((v,j)=>text(v,49+i*170,y+40+j*13,10,bold));
    });
  }
  return Buffer.from(await doc.save());
}

module.exports = { customerPdf };
