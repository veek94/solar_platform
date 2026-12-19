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
        required: ['type', 'projectId', 'view', 'label', 'edits', 'profileField', 'profileValue'],
        properties: {
          type: {
            type: 'string',
            enum: ['navigate', 'open_project', 'new_project', 'invoice_project', 'open_journal', 'catalog_import', 'account_settings', 'edit_quote', 'prepare_quote_change', 'prepare_profile_change']
          },
          projectId: { type: ['string', 'null'] },
          view: { type: ['string', 'null'], enum: ['home', 'projects', 'catalog', 'billing', null] },
          label: { type: 'string' },
          edits: { type: ['array', 'null'], items: commandEditSchema },
          profileField: { type: ['string', 'null'], enum: ['email', 'phone', 'name', 'businessName', 'serviceArea', 'address', null] },
          profileValue: { type: ['string', 'null'] }
        }
      }
    }
  }
});

const allowedTypes = new Set(['navigate', 'open_project', 'new_project', 'invoice_project', 'open_journal', 'catalog_import', 'account_settings', 'edit_quote', 'prepare_quote_change', 'prepare_profile_change']);
const allowedViews = new Set(['home', 'projects', 'catalog', 'billing']);
const allowedProfileFields = new Set(['email', 'phone', 'name', 'businessName', 'serviceArea', 'address']);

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
  const allowedKeys = ['type', 'projectId', 'view', 'label', 'edits', 'profileField', 'profileValue'];
  if (!source || typeof source !== 'object' || Array.isArray(source) || Object.keys(source).some(key => !allowedKeys.includes(key))) {
    throw new Error('The WhatsApp command action has an unsupported structure.');
  }
  if (!allowedTypes.has(source.type)
    || (source.projectId !== null && typeof source.projectId !== 'string')
    || (source.view !== null && !allowedViews.has(source.view))
    || typeof source.label !== 'string'
    || (source.edits !== null && !Array.isArray(source.edits))
    || (source.profileField !== null && !allowedProfileFields.has(source.profileField))
    || (source.profileValue !== null && typeof source.profileValue !== 'string')) {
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
  return {
    answer,
    action: {
      type: source.type,
      projectId: source.projectId,
      view: source.view,
      label: cleanText(source.label, 100, 'Action label'),
      edits,
      profileField: source.profileField,
      profileValue: source.profileValue === null ? null : cleanText(source.profileValue, 300, 'Profile value')
    }
  };
}

module.exports = { whatsappCommandSchema, normalizeWhatsAppCommandReply };
