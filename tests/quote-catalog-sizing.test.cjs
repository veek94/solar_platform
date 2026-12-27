const test = require('node:test');
const assert = require('node:assert/strict');
const { planCatalogEquipment, selectQuoteDefaults } = require('../quote-review');

const design = {
  inverter: 1.5,
  battery: 5.5,
  pv: 1.5,
  peak: 0.9,
  raw: { inverterTarget: 1.3, peak: 900, runningW: 900, surgeExtraW: 0, energy: 3000, backupEnergy: 5500 },
  assumptions: { pf: 0.8, inverterEfficiency: 0.9, tempColdC: 10, tempCellHotC: 70, psh: 4, batteryShare: 0.5 }
};

const catalog = [
  { id: 'inv-small', category: 'Inverter', brand: 'Example', name: 'Small', capacity: 1, stock: 'In stock', cost: 100000, technicalSpecs: {
    ratedVa: 1000, surgeVa: 1500, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 4000
  } },
  { id: 'inv-fit', category: 'Inverter', brand: 'Example', name: 'Fit', capacity: 2, stock: 'In stock', cost: 180000, technicalSpecs: {
    ratedVa: 2000, surgeVa: 2500, systemV: 48, vdcMax: 500, mpptMin: 120, mpptMax: 450, nMppt: 2, maxIscPerMppt: 30, maxPvInputW: 4000
  } },
  { id: 'battery-5', category: 'Battery', brand: 'Example', name: '5 kWh', capacity: 5, stock: 'In stock', cost: 600000, technicalSpecs: {
    chemistry: 'lifepo4', moduleV: 48, moduleAh: 105, maxDischargeA: 100
  } },
  { id: 'panel-550', category: 'Solar panel', brand: 'Example', name: '550 W', capacity: 550, unit: 'W', stock: 'In stock', cost: 100000, technicalSpecs: {
    wp: 550, voc: 49.5, vmp: 41.5, isc: 14, tcVoc: -0.0025, tcVmp: -0.0029
  } }
];

test('catalog plan matches inverter nameplate and panel string limits, and sizes battery quantity', () => {
  const plan = planCatalogEquipment(design, catalog, { Inverter: ['inv-small'] });
  assert.equal(plan.selected.Inverter.item.id, 'inv-fit');
  assert.equal(plan.selected.Inverter.quantity, 1);
  assert.equal(plan.selected.Battery.item.id, 'battery-5');
  assert.equal(plan.selected.Battery.quantity, 2);
  assert.equal(plan.selected['Solar panel'].item.id, 'panel-550');
  assert.equal(plan.selected['Solar panel'].quantity, 6);
  assert.ok(plan.selected['Solar panel'].quantity * 550 >= (3000 * (0.5 + 0.5 / 0.9) + 5500 / 0.9) / (4 * 0.75));
  assert.ok(plan.selected['Solar panel'].sizingBasis.includes('parallel string'));
  assert.ok(plan.selected['Solar panel'].sizingBasis.includes('MPPT 1: 1 parallel string(s), 14.00 A'));
  assert.equal(plan.pvProtection.panelIscA, 14);
  assert.equal(plan.pvProtection.parallelStrings, 1);
  assert.deepEqual(plan.pvProtection.mpptAllocation, [{ mppt: 1, parallelStrings: 1, arrayIscA: 14 }]);
  assert.equal(plan.pvProtection.arrayIscA, 14);
  assert.equal(plan.pvProtection.standardA, 20);
  assert.ok(plan.pvProtection.minimumVoltageV > 200);
  assert.ok(plan.warnings.some(warning => warning.includes('saved inverter default was not used')));
});

test('compatible saved inverter and battery defaults take priority over automatic lowest-cost choices', () => {
  const cheaperBattery = {
    ...catalog.find(item => item.id === 'battery-5'),
    id: 'battery-cheaper',
    name: 'Lower cost 5 kWh',
    cost: 1
  };
  const plan = planCatalogEquipment(design, [...catalog, cheaperBattery], { Inverter: ['inv-fit'], Battery: ['battery-5'] });
  assert.equal(plan.selected.Inverter.item.id, 'inv-fit');
  assert.equal(plan.selected.Battery.item.id, 'battery-5');
  assert.equal(plan.selected.Battery.quantity, 2);
  assert.ok(!plan.warnings.some(warning => warning.includes('saved battery default was not used')));
});

test('catalog plan does not invent electrical matches from incomplete specs', () => {
  const incomplete = catalog.map(item => ({ ...item, technicalSpecs: {} }));
  const plan = planCatalogEquipment(design, incomplete);
  assert.deepEqual(plan.selected, {});
  assert.ok(plan.warnings.some(warning => warning.includes('complete datasheet specifications')));
});

test('catalog plan excludes out-of-stock/on-order inventory from automatic selection', () => {
  const unavailable = catalog.map(item => ({ ...item, stock: 'On order' }));
  const plan = planCatalogEquipment(design, unavailable);
  assert.deepEqual(plan.selected, {});
  assert.ok(plan.warnings.length >= 1);
});

test('quote defaults size a PV DC breaker from panel current and cold voltage as well as array kW', () => {
  const presets = [
    { id: 'ac-small', category: 'Breaker', name: 'AC breaker 16 A', stock: 'In stock' },
    { id: 'ac-large', category: 'Breaker', name: 'AC breaker 32 A', stock: 'In stock' },
    { id: 'dc-small', category: 'Breaker', name: 'DC breaker 16 A', stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 16, ratedVoltageV: 600, interruptingKa: 6, poles: 2 } },
    { id: 'dc-fit', category: 'Breaker', name: 'DC breaker 20 A', stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 20, ratedVoltageV: 300, interruptingKa: 6, poles: 2 } },
    { id: 'dc-large', category: 'Breaker', name: 'DC breaker 32 A', stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 32, ratedVoltageV: 600, interruptingKa: 6, poles: 2 } }
  ];
  const defaults = [
    { catalogId: 'ac-small', qty: 1, maxInverterKva: 1.5 }, { catalogId: 'ac-large', qty: 1, maxInverterKva: 3 },
    { catalogId: 'dc-small', qty: 1, maxSolarKw: 3 }, { catalogId: 'dc-fit', qty: 1, maxSolarKw: 2 },
    { catalogId: 'dc-large', qty: 1, maxSolarKw: 3 }
  ];
  const plan = selectQuoteDefaults(defaults, presets, { inverter: 2, pv: 1.5 }, 1.65, {
    panelIscA: 14, parallelStrings: 1, arrayIscA: 14, requiredA: 17.5, standardA: 20,
    minimumVoltageV: 205, breakerFactor: 1.25
  });
  assert.deepEqual(plan.lines.map(line => line.item.id).sort(), ['ac-large', 'dc-fit']);
  assert.ok(plan.lines.find(line => line.item.id === 'dc-fit').sizingBasis.includes('panel Isc'));
  assert.equal(plan.warnings.length, 0);
});

test('quote defaults omit a DC breaker when inventory ratings do not meet the panel array basis', () => {
  const breaker = { id: 'dc-small', category: 'Breaker', name: 'DC breaker 16 A', stock: 'In stock', technicalSpecs: { circuit: 3, ratedA: 16, ratedVoltageV: 150, interruptingKa: 6, poles: 2 } };
  const plan = selectQuoteDefaults([{ catalogId: breaker.id, qty: 1, maxSolarKw: 3 }], [breaker], design, 1.65, {
    panelIscA: 14, parallelStrings: 1, arrayIscA: 14, requiredA: 17.5, standardA: 20,
    minimumVoltageV: 205, breakerFactor: 1.25
  });
  assert.equal(plan.lines.length, 0);
  assert.ok(plan.warnings.some(warning => warning.includes('No configured DC breaker')));
});

test('price-only inventory matches produce panel multiples and WhatsApp review without declaring compatibility', () => {
  const { createQuoteConversation, quotationText } = require('../server/whatsapp-quote');
  const items = ['Hybrid 2.5kW (12V)','Lithium 2 kWh 12V','Mono 600W'].map((name,i)=>({
    name, category:['Inverter','Battery','Solar panel'][i], id:String(i), stock:'In stock', price:100000, cost:80000
  }));
  const request = {inverter:2.5, peak:1.5, battery:2, pv:1.2, energy:3};
  const plan = planCatalogEquipment(request,items);
  assert.deepEqual(plan.selected,{});
  assert.equal(plan.estimates['Solar panel'].quantity,2);
  assert.equal(planCatalogEquipment({...request,pv:1.21},items).estimates['Solar panel'].quantity,3);
  const {handleQuoteReply,approvedQuote} = require('../server/whatsapp-quote');
  const above = createQuoteConversation({appliances:[]},{...request,pv:1.21},items,Date.now());
  assert.match(quotationText(above,{}),/2 panels for 1.2 kWp \(10 W short\).*3 panels for 1.8 kWp \(590 W above/);
  assert.match(handleQuoteReply(above,{},'2 panels').text,/Below solar target by 10 W/);
  assert.equal(above.lines[2].qty,2);
  assert.match(approvedQuote(above,{businessProfile:{}},Date.now()).scope,/10 W below/);
  handleQuoteReply(above,{},'3 panels');
  assert.equal(above.sizing.arrayKwp,1.8);
  const closer = planCatalogEquipment({...request,pv:1.21},[...items,{...items[2],id:'other',name:'Mono 410 W'}]);
  assert.equal(closer.estimates['Solar panel'].amount,410);
  const quote = createQuoteConversation({appliances:[]},request,items,Date.now());
  assert.deepEqual(quote.missingModels,[]);
  assert.equal(quote.sizing.arrayKwp,1.2);
  assert.equal(quote.lines[2].qty,2);
  const review = quotationText(quote,{});
  assert.match(review,/Check kVA separately/);
  assert.match(review,/NGN 200,000/);
  assert.doesNotMatch(review,/80,000/);
  items[0].technicalSpecs = {ratedVa:1200};
  items[1].supplierImportOnly = true;
  items[2].name = 'Panel 550W/600W';
  assert.deepEqual(planCatalogEquipment(request,items).estimates,{});
  items[2].name = 'Mono';
  items[2].capacity = 600;
  items[2].unit = 'W';
  assert.equal(planCatalogEquipment(request,items).estimates['Solar panel'].quantity,2);
});

test('WhatsApp separates input and output protection, priced cable runs and SPDs', () => {
  const {createQuoteConversation, handleQuoteReply, quotationText} = require('../server/whatsapp-quote');
  const stock = [...catalog,
    { id:'wire', name:'AC cable', category:'Cable', unit:'m', technicalSpecs:{csa:10,ampacity:50} },
    ...[16,32].map(ratedA=>({ id:'b'+ratedA, name:'AC breaker', category:'Breaker',
      technicalSpecs:{circuit:1,ratedA,ratedVoltageV:250,interruptingKa:10,poles:2} })),
    { id:'spd', name:'AC surge', category:'SPD', technicalSpecs:{circuit:1,mode:2,layout:1,uc:275,up:1.2,discharge:20,fault:10} }
  ].map(item=>({...item,stock:'In stock',price:1000}));
  const site = {acInputVoltageV:230,acInputPhaseCount:1,acOutputVoltageV:230,acPhaseCount:1,
    protection:{input:{maxLoad:24,limit:32,poles:2,fault:6,mode:2,layout:1,points:1,uc:275,up:1.5,discharge:20},
      ac:{maxLoad:10,limit:16,poles:2,fault:6}}};
  const quote = createQuoteConversation({appliances:[]},design,stock,Date.now(),null,site);
  const answer = handleQuoteReply(quote,{},'Battery 2m, solar 15m, AC output 8m, AC input 5m');
  assert.equal(answer.installation.acInputCableRunM,5);
  assert.deepEqual(handleQuoteReply(quote,{},'2m 15m 5m 8m').installation,answer.installation);
  assert.deepEqual(handleQuoteReply(quote,{},'battery is 2m solar 15m ac input 5m and ac output 8m').installation,answer.installation);
  const next = createQuoteConversation(quote.draft,design,stock,Date.now(),quote,answer.installation);
  assert.deepEqual(next.lines.filter(l=>l.role==='input').map(l=>[l.catalogId,l.qty]),[['b32',1],['wire',11],['spd',1]]);
  assert.deepEqual(next.lines.filter(l=>l.role==='ac').map(l=>[l.catalogId,l.qty]),[['b16',1],['wire',18],['spd',1]]);
  assert.match(next.lines.find(l=>l.role==='ac' && l.catalogId==='spd').label,/protection to verify/);
  assert.match(quotationText(next,{}),/Excluded pending/);
  const lengths = handleQuoteReply({...quote,installation:{}},{},'2,15,5,8').installation;
  assert.equal(createQuoteConversation(quote.draft,design,stock,Date.now(),quote,lengths).lines.filter(l=>l.role).length,0);
  assert.match(handleQuoteReply(quote,{},'cables 2,15,501,8').text,/0.1 to 500/);
  assert.equal(handleQuoteReply(quote,{},'skip').installation.routesSkipped,true);
});

test('the electrical review identifies a known inverter PV input overload as a hard stop', () => {
  const { reviewQuote } = require('../quote-review');
  const high = reviewQuote(catalog, [{ catalogId: 'inv-fit', qty: 1 }, { catalogId: 'panel-550', qty: 10 }], design);
  assert.ok(high.hardStops.some(message => message.includes('exceeds the inverter’s recorded maximum PV input')));
  const lower = reviewQuote(catalog, [{ catalogId: 'inv-fit', qty: 1 }, { catalogId: 'panel-550', qty: 6 }], design);
  assert.equal(lower.hardStops.length, 0);
});

test('phase enables preliminary protection suggestions without site measurements', () => {
  const stock = [...catalog,
    { id:'ac-16', name:'AC breaker 16A', category:'Breaker', stock:'In stock', price:1000 },
    { id:'bat-80', name:'Battery DC breaker 80A', category:'Breaker', stock:'In stock', price:2000 },
    { id:'ac-spd', name:'AC SPD', category:'SPD', stock:'In stock', price:3000 },
    { id:'wrong', name:'AC breaker 2A', category:'Breaker', stock:'In stock', price:1 },
    { id:'off', name:'AC breaker 16A', category:'Breaker', stock:'On order', price:1 }
  ];
  const plan = planCatalogEquipment({ ...design, installation:{acPhaseCount:1} },stock);
  const suggestions = plan.accessories.filter(row=>row.provisional);
  assert.ok(suggestions.some(row=>row.item.id==='ac-16' && row.role==='ac'));
  assert.ok(suggestions.some(row=>row.item.id==='bat-80' && row.role==='battery'));
  assert.ok(suggestions.some(row=>row.item.id==='ac-spd' && row.role==='ac'));
  assert.ok(!suggestions.some(row=>['wrong','off'].includes(row.item.id)));
  assert.ok(suggestions.every(row=>/candidate/i.test(row.sizingBasis)));
});

test('WhatsApp accepts a natural phase reply and allows skipping it', () => {
  const {createQuoteConversation,handleQuoteReply,quotationText} = require('../server/whatsapp-quote');
  const quote = createQuoteConversation({appliances:[]},design,catalog,Date.now());
  assert.match(quotationText(quote,{}),/single phase or three phase/);
  assert.equal(handleQuoteReply(quote,{},'it is three phase').installation.acPhaseCount,3);
  assert.equal(handleQuoteReply(quote,{},'single phase').installation.acPhaseCount,1);
  assert.equal(handleQuoteReply(quote,{},'SKIP PHASE').installation.phaseSkipped,true);
});
