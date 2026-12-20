'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeWhatsAppCommandReply } = require('../server/whatsapp-command');

test('WhatsApp command reply accepts a safe answer without a proposed action', () => {
  assert.deepEqual(normalizeWhatsAppCommandReply({ answer: 'Open your project list.', actions: [] }), {
    answer: 'Open your project list.',
    action: null
  });
});

test('WhatsApp command reply accepts one allowlisted navigation proposal', () => {
  assert.deepEqual(normalizeWhatsAppCommandReply({
    answer: 'I can open your inventory.',
    actions: [{
      type: 'navigate', projectId: null, view: 'catalog', label: 'Open inventory',
      edits: null, profileField: null, profileValue: null
    }]
  }), {
    answer: 'I can open your inventory.',
    action: {
      type: 'navigate', projectId: null, view: 'catalog', label: 'Open inventory',
      edits: null, profileField: null, profileValue: null, catalogId: null, invoiceRequest: null
    }
  });
});

test('WhatsApp command reply rejects multiple actions and unlisted fields', () => {
  const action = {
    type: 'navigate', projectId: null, view: 'home', label: 'Open workspace',
    edits: null, profileField: null, profileValue: null
  };
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Done.', actions: [action, action] }), /unsupported structure/);
  assert.throws(() => normalizeWhatsAppCommandReply({
    answer: 'Done.',
    actions: [{ ...action, executeNow: true }]
  }), /unsupported structure/);
});

test('WhatsApp command reply rejects unsupported destinations and malformed quote edits', () => {
  const action = {
    type: 'navigate', projectId: null, view: 'external_url', label: 'Open a link',
    edits: null, profileField: null, profileValue: null
  };
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Open it.', actions: [action] }), /invalid/);

  assert.throws(() => normalizeWhatsAppCommandReply({
    answer: 'I can change the quote.',
    actions: [{
      type: 'prepare_quote_change', projectId: 'project-1', view: null, label: 'Review quote',
      edits: [{ operation: 'set_quantity', catalogId: 'item-1', quantity: 'all' }],
      profileField: null, profileValue: null
    }]
  }), /quote line change is invalid/);
});

test('WhatsApp command reply accepts an explicit review-only inventory item proposal', () => {
  const inventoryItem = {
    category: 'Battery', brand: 'Example', name: '5 kWh module', spec: null, dimension: null,
    capacity: 5, unit: 'kWh', warrantyYears: null, price: null, stock: null
  };
  const normalized = normalizeWhatsAppCommandReply({ answer: 'I prepared a draft for your review.', actions: [{
    type: 'prepare_inventory_item', projectId: null, view: null, label: 'Review inventory item',
    edits: null, profileField: null, profileValue: null, inventoryItem
  }] });
  assert.deepEqual(normalized.action.inventoryItem, inventoryItem);
  assert.equal(normalized.action.type, 'prepare_inventory_item');
});

test('WhatsApp command reply accepts a specific existing inventory item for a review-only datasheet lookup', () => {
  const normalized = normalizeWhatsAppCommandReply({ answer: 'I can open the datasheet lookup for this inventory item.', actions: [{
    type: 'open_datasheet_lookup', projectId: null, view: 'catalog', label: 'Review datasheet lookup',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, catalogId: 'catalog-panel-1'
  }] });
  assert.equal(normalized.action.type, 'open_datasheet_lookup');
  assert.equal(normalized.action.catalogId, 'catalog-panel-1');
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Search it.', actions: [{
    type: 'open_datasheet_lookup', projectId: null, view: 'catalog', label: 'Review datasheet lookup',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, catalogId: null
  }] }), /missing required details/);
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Open it.', actions: [{
    type: 'navigate', projectId: null, view: 'catalog', label: 'Open inventory',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, catalogId: 'catalog-panel-1'
  }] }), /missing required details/);
});

test('WhatsApp command reply accepts explicit review-only changes to one existing inventory item', () => {
  const inventoryChanges = { brand: null, name: null, spec: null, dimension: null, capacity: null, unit: null, warrantyYears: null, price: 125000, stock: null };
  const normalized = normalizeWhatsAppCommandReply({ answer: 'I prepared the price change for review.', actions: [{
    type: 'prepare_inventory_change', projectId: null, view: null, label: 'Review inventory change',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges, catalogId: 'catalog-item-1'
  }] });
  assert.equal(normalized.action.type, 'prepare_inventory_change');
  assert.equal(normalized.action.catalogId, 'catalog-item-1');
  assert.deepEqual(normalized.action.inventoryChanges, inventoryChanges);
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Change it.', actions: [{
    type: 'prepare_inventory_change', projectId: null, view: null, label: 'Review inventory change',
    edits: null, profileField: null, profileValue: null, inventoryItem: null,
    inventoryChanges: { ...inventoryChanges, purchaseCost: 1 }, catalogId: 'catalog-item-1'
  }] }), /proposed inventory changes are invalid/);
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Change it.', actions: [{
    type: 'prepare_inventory_change', projectId: null, view: null, label: 'Review inventory change',
    edits: null, profileField: null, profileValue: null, inventoryItem: null,
    inventoryChanges: { ...inventoryChanges, price: null }, catalogId: 'catalog-item-1'
  }] }), /proposed inventory changes are empty/);
});

test('WhatsApp command reply accepts only an exact inventory delete-confirmation handoff', () => {
  const normalized = normalizeWhatsAppCommandReply({ answer: 'I prepared the removal request for review.', actions: [{
    type: 'prepare_inventory_delete', projectId: null, view: null, label: 'Review inventory removal',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: 'catalog-item-1'
  }] });
  assert.equal(normalized.action.type, 'prepare_inventory_delete');
  assert.equal(normalized.action.catalogId, 'catalog-item-1');
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Remove one.', actions: [{
    type: 'prepare_inventory_delete', projectId: null, view: null, label: 'Review inventory removal',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null
  }] }), /missing required details/);
});

test('WhatsApp command accepts only explicit, review-only invoice details', () => {
  const staged = normalizeWhatsAppCommandReply({ answer: 'I prepared the staged invoice for review.', actions: [{
    type: 'prepare_invoice', projectId: 'project-1', view: null, label: 'Review invoice draft',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null,
    invoiceRequest: { kind: 'staged', amount: 250000, stage: 'Equipment deposit', dueDate: '2027-01-15' }
  }] });
  assert.deepEqual(staged.action.invoiceRequest, { kind: 'staged', amount: 250000, stage: 'Equipment deposit', dueDate: '2027-01-15' });

  const full = normalizeWhatsAppCommandReply({ answer: 'I prepared the full invoice for review.', actions: [{
    type: 'prepare_invoice', projectId: 'project-1', view: null, label: 'Review invoice draft',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null,
    invoiceRequest: { kind: 'full', amount: null, stage: null, dueDate: null }
  }] });
  assert.deepEqual(full.action.invoiceRequest, { kind: 'full', amount: null, stage: null, dueDate: null });

  for (const invoiceRequest of [
    { kind: 'staged', amount: null, stage: 'Deposit', dueDate: null },
    { kind: 'staged', amount: 10, stage: '', dueDate: null },
    { kind: 'staged', amount: 10, stage: 'Deposit', dueDate: '2027-02-30' },
    { kind: 'full', amount: 10, stage: 'Deposit', dueDate: null },
    { kind: 'staged', amount: 10, stage: 'Deposit', dueDate: null, customerPhone: '+2348012345678' }
  ]) {
    assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Prepare this.', actions: [{
      type: 'prepare_invoice', projectId: 'project-1', view: null, label: 'Review invoice draft',
      edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null, invoiceRequest
    }] }), /invoice|stage/i);
  }
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Open the quote.', actions: [{
    type: 'open_project', projectId: 'project-1', view: null, label: 'Open project',
    edits: null, profileField: null, profileValue: null, inventoryItem: null, inventoryChanges: null, catalogId: null,
    invoiceRequest: { kind: 'full', amount: null, stage: null, dueDate: null }
  }] }), /proposal is missing/i);
});

test('WhatsApp command reply rejects invented inventory cost fields, invalid categories, and missing names', () => {
  const inventoryItem = {
    category: 'Battery', brand: 'Example', name: '5 kWh module', spec: null, dimension: null,
    capacity: 5, unit: 'kWh', warrantyYears: null, price: null, stock: null
  };
  const action = { type: 'prepare_inventory_item', projectId: null, view: null, label: 'Review item', edits: null, profileField: null, profileValue: null, inventoryItem };
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Review it.', actions: [{ ...action, inventoryItem: { ...inventoryItem, purchaseCost: 1 } }] }), /inventory item is invalid/);
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Review it.', actions: [{ ...action, inventoryItem: { ...inventoryItem, category: 'Unknown' } }] }), /inventory item is invalid/);
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'Review it.', actions: [{ ...action, inventoryItem: { ...inventoryItem, name: null } }] }), /missing required details/);
});

test('WhatsApp command reply strips control characters and caps answer length', () => {
  const normalized = normalizeWhatsAppCommandReply({ answer: 'Use\nthis\tlink.', actions: [] });
  assert.equal(normalized.answer, 'Use this link.');
  assert.throws(() => normalizeWhatsAppCommandReply({ answer: 'x'.repeat(1001), actions: [] }), /too long/);
});
