'use strict';

const catalogSpecs = require('../catalog-specs');

const chemistryValues = ['lifepo4', 'agm', 'gel', 'tubular'];
const datasheetCategories = ['Solar panel', 'Inverter', 'Battery', 'Controller', 'Cable', 'SPD', 'Breaker'];

function normalizeCategory(category) {
  const key = String(category || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return datasheetCategories.find(value => value.toLowerCase().replace(/[^a-z0-9]/g, '') === key) || '';
}

function schemaForCategory(category) {
  const fields = catalogSpecs.fieldsFor(normalizeCategory(category));
  if (!fields.length) return null;
  const properties = {};
  for (const field of fields) {
    properties[field.key] = field.key === 'chemistry'
      ? { type: ['string', 'null'], enum: [...chemistryValues, null], description: field.label }
      : { type: ['number', 'null'], description: `${field.label}${field.key === 'tcVoc' || field.key === 'tcVmp' ? '; convert percent per °C to a negative fraction per °C' : ''}` };
  }
  return {
    type: 'object', additionalProperties: false,
    required: ['modelMatch', 'matchedModel', 'evidence', 'confidence', 'specs'],
    properties: {
      modelMatch: { type: 'boolean', description: 'True only when a cited manufacturer or authorized-source page identifies the exact brand and model supplied.' },
      matchedModel: { type: 'string' },
      evidence: { type: 'string', description: 'Short explanation of the exact model match and datasheet evidence.' },
      confidence: { type: 'number' },
      specs: { type: 'object', additionalProperties: false, required: fields.map(field => field.key), properties }
    }
  };
}

function citationsFromResponse(response) {
  const citations = [];
  const seen = new Set();
  const add = citation => {
    const rawUrl = String(citation?.url || '').trim();
    if (!rawUrl) return;
    let parsed;
    try { parsed = new URL(rawUrl); } catch { return; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return;
    const url = parsed.toString();
    if (seen.has(url)) return;
    seen.add(url);
    citations.push({ url, title: String(citation.title || parsed.hostname).slice(0, 180) });
  };
  for (const item of Array.isArray(response?.output) ? response.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) {
      for (const annotation of Array.isArray(content?.annotations) ? content.annotations : []) {
        if (annotation?.type === 'url_citation') add(annotation);
      }
    }
    if (item?.type === 'web_search_call') {
      for (const source of item.action?.sources || []) add(source);
    }
  }
  return citations.slice(0, 8);
}

function normalizeProposal(category, generated, citations) {
  category = normalizeCategory(category);
  const fields = catalogSpecs.fieldsFor(category);
  if (!fields.length) return null;
  const exactMatch = generated?.modelMatch === true;
  const rawSpecs = exactMatch && citations.length && generated.specs && typeof generated.specs === 'object'
    ? generated.specs
    : {};
  const normalized = catalogSpecs.normalize(category, rawSpecs);
  const specs = Object.fromEntries(Object.entries(normalized.specs).filter(([key]) => !normalized.invalid.includes(key)));
  return {
    modelMatch: exactMatch,
    matchedModel: String(generated?.matchedModel || '').trim().slice(0, 180),
    evidence: String(generated?.evidence || '').trim().slice(0, 500),
    confidence: Math.max(0, Math.min(1, Number(generated?.confidence) || 0)),
    specs,
    citations
  };
}

module.exports = { normalizeCategory, schemaForCategory, citationsFromResponse, normalizeProposal };
