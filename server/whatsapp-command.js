'use strict';

const commandEditSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['operation', 'catalogId', 'quantity'],
  properties: {
    operation: { type: 'string', enum: ['add', 'remove', 'set_quantity'] },
    catalogId: { type: 'string' },
    quantity: { type: ['integer', 'null'] }
  }
});

const inventoryItemSchema = Object.freeze({
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['category', 'brand', 'name', 'spec', 'dimension', 'capacity', 'unit', 'warrantyYears', 'price', 'stock'],
  properties: {
    category: { type: ['string', 'null'], enum: ['Inverter', 'Battery', 'Solar panel', 'Accessories', 'Cable', 'Controller', 'Protection', 'Other', null] },
    brand: { type: ['string', 'null'] },
    name: { type: ['string', 'null'] },
    spec: { type: ['string', 'null'] },
    dimension: { type: ['string', 'null'] },
    capacity: { type: ['number', 'null'] },
    unit: { type: ['string', 'null'] },
    warrantyYears: { type: ['number', 'null'] },
    price: { type: ['number', 'null'] },
    stock: { type: ['string', 'null'], enum: ['In stock', 'Low stock', 'On order', null] }
  }
});

const inventoryChangesSchema = Object.freeze({
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['brand', 'name', 'spec', 'dimension', 'capacity', 'unit', 'warrantyYears', 'price', 'stock'],
  properties: {
    brand: { type: ['string', 'null'] },
    name: { type: ['string', 'null'] },
    spec: { type: ['string', 'null'] },
    dimension: { type: ['string', 'null'] },
    capacity: { type: ['number', 'null'] },
    unit: { type: ['string', 'null'] },
    warrantyYears: { type: ['number', 'null'] },
    price: { type: ['number', 'null'] },
    stock: { type: ['string', 'null'], enum: ['In stock', 'Low stock', 'On order', null] }
  }
});

const invoiceRequestSchema = Object.freeze({
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['kind', 'amount', 'stage', 'dueDate'],
  properties: {
    kind: { type: ['string', 'null'], enum: ['full', 'staged', null] },
    amount: { type: ['number', 'null'] },
    stage: { type: ['string', 'null'] },
    dueDate: { type: ['string', 'null'] }
  }
});

const whatsappCommandSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['answer', 'actions'],
  properties: {
    answer: { type: 'string' },
    actions: {
      type: 'array',
      maxItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'projectId', 'view', 'label', 'edits', 'profileField', 'profileValue', 'inventoryItem', 'inventoryChanges', 'catalogId', 'invoiceRequest'],
        properties: {
          type: {
            type: 'string',
            enum: ['navigate', 'open_project', 'new_project', 'invoice_project', 'open_journal', 'catalog_import', 'account_settings', 'edit_quote', 'prepare_quote_change', 'prepare_profile_change', 'prepare_inventory_item', 'prepare_inventory_change', 'prepare_inventory_delete', 'open_datasheet_lookup', 'prepare_invoice']
          },
          projectId: { type: ['string', 'null'] },
          view: { type: ['string', 'null'], enum: ['home', 'projects', 'catalog', 'billing', null] },
          label: { type: 'string' },
          edits: { type: ['array', 'null'], items: commandEditSchema },
          profileField: { type: ['string', 'null'], enum: ['email', 'phone', 'name', 'businessName', 'serviceArea', 'address', null] },
          profileValue: { type: ['string', 'null'] },
          inventoryItem: inventoryItemSchema,
          inventoryChanges: inventoryChangesSchema,
          catalogId: { type: ['string', 'null'] },
          invoiceRequest: invoiceRequestSchema
        }
      }
    }
  }
});

const allowedTypes = new Set(['navigate', 'open_project', 'new_project', 'invoice_project', 'open_journal', 'catalog_import', 'account_settings', 'edit_quote', 'prepare_quote_change', 'prepare_profile_change', 'prepare_inventory_item', 'prepare_inventory_change', 'prepare_inventory_delete', 'open_datasheet_lookup', 'prepare_invoice']);
const allowedViews = new Set(['home', 'projects', 'catalog', 'billing']);
const allowedProfileFields = new Set(['email', 'phone', 'name', 'businessName', 'serviceArea', 'address']);
const allowedInventoryCategories = new Set(['Inverter', 'Battery', 'Solar panel', 'Accessories', 'Cable', 'Controller', 'Protection', 'Other']);

function cleanText(value, limit, label) {
  if (typeof value !== 'string') throw new Error(`${label} must be text.`);
  const result = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!result || result.length > limit) throw new Error(`${label} is empty or too long.`);
  return result;
}

function normalizeWhatsAppCommandReply(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['answer', 'actions'].includes(key))
    || typeof value.answer !== 'string' || !Array.isArray(value.actions) || value.actions.length > 1) {
    throw new Error('The WhatsApp command response has an unsupported structure.');
  }
  const answer = cleanText(value.answer, 1000, 'Answer');
  if (!value.actions.length) return { answer, action: null };
  const source = value.actions[0];
  const allowedKeys = ['type', 'projectId', 'view', 'label', 'edits', 'profileField', 'profileValue', 'inventoryItem', 'inventoryChanges', 'catalogId', 'invoiceRequest'];
  if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).some(key => !allowedKeys.includes(key))) {
    throw new Error('The WhatsApp command action has an unsupported structure.');
  }
  if (!allowedTypes.has(source.type)
    || (source.projectId !== null && typeof source.projectId !== 'string')
    || (source.view !== null && !allowedViews.has(source.view))
    || typeof source.label !== 'string'
    || (source.edits !== null && !Array.isArray(source.edits))
    || (source.profileField !== null && !allowedProfileFields.has(source.profileField))
    || (source.profileValue !== null && typeof source.profileValue !== 'string')
    || (source.catalogId != null && typeof source.catalogId !== 'string')) {
    throw new Error('The WhatsApp command action is invalid.');
  }
  const edits = source.edits == null ? null : source.edits.map(edit => {
    if (!edit || typeof edit !== 'object' || Array.isArray(edit)
      || Object.keys(edit).some(key => !['operation', 'catalogId', 'quantity'].includes(key))
      || !['add', 'remove', 'set_quantity'].includes(edit.operation)
      || typeof edit.catalogId !== 'string'
      || (edit.quantity !== null && !Number.isInteger(edit.quantity))) {
      throw new Error('A requested quote line change is invalid.');
    }
    return { operation: edit.operation, catalogId: cleanText(edit.catalogId, 160, 'Inventory item ID'), quantity: edit.quantity };
  });
  if (edits && edits.length > 20) throw new Error('Too many quote line changes were requested.');
  let inventoryItem = null;
  if (source.inventoryItem != null) {
    const item = source.inventoryItem;
    const itemKeys = ['category', 'brand', 'name', 'spec', 'dimension', 'capacity', 'unit', 'warrantyYears', 'price', 'stock'];
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.keys(item).some(key => !itemKeys.includes(key))
      || itemKeys.some(key => !Object.hasOwn(item, key))
      || (item.category !== null && !allowedInventoryCategories.has(item.category))
      || ['brand', 'name', 'spec', 'dimension', 'unit'].some(key => item[key] !== null && typeof item[key] !== 'string')
      || ['capacity', 'warrantyYears', 'price'].some(key => item[key] !== null && (typeof item[key] !== 'number' || !Number.isFinite(item[key])))
      || (item.stock !== null && !['In stock', 'Low stock', 'On order'].includes(item.stock))) {
      throw new Error('The proposed inventory item is invalid.');
    }
    inventoryItem = {
      category: item.category,
      brand: item.brand === null ? null : cleanText(item.brand, 100, 'Brand'),
      name: item.name === null ? null : cleanText(item.name, 120, 'Inventory item name'),
      spec: item.spec === null ? null : cleanText(item.spec, 300, 'Technical details'),
      dimension: item.dimension === null ? null : cleanText(item.dimension, 80, 'Dimension'),
      capacity: item.capacity,
      unit: item.unit === null ? null : cleanText(item.unit, 16, 'Capacity unit'),
      warrantyYears: item.warrantyYears,
      price: item.price,
      stock: item.stock
    };
  }
  let inventoryChanges = null;
  if (source.inventoryChanges != null) {
    const changes = source.inventoryChanges;
    const changeKeys = ['brand', 'name', 'spec', 'dimension', 'capacity', 'unit', 'warrantyYears', 'price', 'stock'];
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)
      || Object.keys(changes).some(key => !changeKeys.includes(key))
      || changeKeys.some(key => !Object.hasOwn(changes, key))
      || ['brand', 'name', 'spec', 'dimension', 'unit'].some(key => changes[key] !== null && typeof changes[key] !== 'string')
      || ['capacity', 'warrantyYears', 'price'].some(key => changes[key] !== null && (typeof changes[key] !== 'number' || !Number.isFinite(changes[key])))
      || (changes.stock !== null && !['In stock', 'Low stock', 'On order'].includes(changes.stock))) {
      throw new Error('The proposed inventory changes are invalid.');
    }
    inventoryChanges = {};
    for (const key of changeKeys) {
      const value = changes[key];
      inventoryChanges[key] = value === null ? null : ['brand', 'name', 'spec', 'dimension', 'unit'].includes(key)
        ? cleanText(value, key === 'spec' ? 300 : key === 'dimension' ? 80 : key === 'unit' ? 16 : key === 'name' ? 120 : 100, `Inventory ${key}`)
        : value;
    }
    if (!changeKeys.some(key => inventoryChanges[key] !== null)) throw new Error('The proposed inventory changes are empty.');
  }
  let invoiceRequest = null;
  if (source.invoiceRequest != null) {
    const request = source.invoiceRequest;
    if (!request || typeof request !== 'object' || Array.isArray(request)
      || Object.keys(request).some(key => !['kind', 'amount', 'stage', 'dueDate'].includes(key))
      || !['kind', 'amount', 'stage', 'dueDate'].every(key => Object.hasOwn(request, key))) {
      throw new Error('The proposed invoice details are invalid.');
    }
    if (request.kind === 'full') {
      if (request.amount !== null || request.stage !== null || request.dueDate !== null) throw new Error('A full invoice proposal cannot invent stage details.');
      invoiceRequest = { kind: 'full', amount: null, stage: null, dueDate: null };
    } else if (request.kind === 'staged') {
      if (typeof request.amount !== 'number' || !Number.isFinite(request.amount) || request.amount <= 0 || request.amount > 1_000_000_000_000
        || typeof request.stage !== 'string' || (typeof request.dueDate !== 'string' && request.dueDate !== null)) {
        throw new Error('A staged invoice proposal requires an explicit amount and stage.');
      }
      let dueDate = null;
      if (request.dueDate !== null) {
        const parsed = /^\d{4}-\d{2}-\d{2}$/.test(request.dueDate) ? new Date(`${request.dueDate}T00:00:00.000Z`) : null;
        if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== request.dueDate) throw new Error('The requested invoice due date is invalid.');
        dueDate = request.dueDate;
      }
      invoiceRequest = { kind: 'staged', amount: request.amount, stage: cleanText(request.stage, 80, 'Invoice stage'), dueDate };
    } else throw new Error('The proposed invoice type is invalid.');
  }
  if ((source.type === 'prepare_inventory_item' && (!inventoryItem || !inventoryItem.category || !inventoryItem.name))
    || (source.type !== 'prepare_inventory_item' && inventoryItem)
    || (source.type === 'prepare_inventory_change' && (!inventoryChanges || !source.catalogId))
    || (source.type !== 'prepare_inventory_change' && inventoryChanges)
    || (source.type === 'prepare_invoice' && !invoiceRequest)
    || (source.type !== 'prepare_invoice' && invoiceRequest)
    || (['open_datasheet_lookup', 'prepare_inventory_change', 'prepare_inventory_delete'].includes(source.type) && !source.catalogId)
    || (!['open_datasheet_lookup', 'prepare_inventory_change', 'prepare_inventory_delete'].includes(source.type) && source.catalogId != null)) {
    throw new Error('The inventory proposal is missing required details or has the wrong action type.');
  }
  const action = {
      type: source.type,
      projectId: source.projectId,
      view: source.view,
      label: cleanText(source.label, 100, 'Action label'),
      edits,
      profileField: source.profileField,
      profileValue: source.profileValue === null ? null : cleanText(source.profileValue, 300, 'Profile value'),
      catalogId: source.catalogId == null ? null : cleanText(source.catalogId, 160, 'Inventory item ID'),
      invoiceRequest
  };
  if (inventoryItem) action.inventoryItem = inventoryItem;
  if (inventoryChanges) action.inventoryChanges = inventoryChanges;
  return { answer, action };
}

module.exports = { whatsappCommandSchema, normalizeWhatsAppCommandReply };
