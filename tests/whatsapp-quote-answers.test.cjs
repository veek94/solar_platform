'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fillSingleBackupAnswer, handleQuoteReply, quoteStateFromReply } = require('../server/whatsapp-quote');
const { states } = require('../peak-sun-hours.json');

test('state answers resolve against the solar-resource table without guessing between states', () => {
  assert.equal(quoteStateFromReply('Lagos', states), 'LAGOS');
  assert.equal(quoteStateFromReply('Ikeja, Lagos State', states), 'LAGOS');
  assert.equal(quoteStateFromReply('the site is in Lagos', states), 'LAGOS');
  assert.equal(quoteStateFromReply('Lagos, Ogun', states), null);
});

function fans() {
  return { appliances: [{ name: 'fans', qty: 2, watts: 65, hoursPerDay: 8, backupHours: null }], state: 'Lagos' };
}

test('standalone backup answers bind to the question, including zero', () => {
  for (const [reply, hours] of [['0', 0], ['8', 8], ['8 hours', 8]]) {
    const quote = { draft: fans(), sizing: null };
    assert.deepEqual(handleQuoteReply(quote, {}, reply), { rebuild: true });
    assert.equal(quote.draft.appliances[0].backupHours, hours);
  }
  const quote = { draft: fans(), sizing: null };
  assert.match(handleQuoteReply(quote, {}, '25 hours').text, /outside the supported range/);
  assert.equal(quote.draft.appliances[0].backupHours, null);
});

test('the original backup answer can fill an omitted value for the matching single load', () => {
  const draft = fans();
  fillSingleBackupAnswer(draft, '2 fans, 8hrs');
  assert.equal(draft.appliances[0].backupHours, 8);
  const other = fans();
  fillSingleBackupAnswer(other, '1 fan, 8hrs');
  assert.equal(other.appliances[0].backupHours, null);
});

test('a sized survey with no stock gets editable budget lines, never an approved stock quote', () => {
  const { createQuoteConversation, quotationText } = require('../server/whatsapp-quote');
  const design = { inverter: 2.5, battery: 2.5, pv: 1.5, peak: 1.5, energy: 3.6 };
  const quote = createQuoteConversation(fans(), design, [], Date.now());
  assert.equal(quote.lines.length, 3);
  assert.match(quotationText(quote, {}), /selling price.*Inverter 2.5 kVA/);
  for (const price of ['450000','500000','300000']) handleQuoteReply(quote, {}, price);
  assert.match(quotationText(quote, {}), /Draft total: NGN 1,250,000/);
  assert.ok(!handleQuoteReply(quote, {}, 'Approve quote').approve);
  const supplier = { name: 'Mono 500W', category: 'Solar panel', id: 'panel1', stock: 'On order',
    price: 100000, cost: 75000, supplierImportOnly: true };
  const budget = createQuoteConversation(fans(), design, [supplier], Date.now());
  assert.equal(budget.lines[2].qty, 3);
  assert.match(quotationText(budget, {}), /confirm stock/);
  assert.doesNotMatch(quotationText(budget, {}), /75,000/);
  assert.equal(supplier.stock, 'On order');
});
