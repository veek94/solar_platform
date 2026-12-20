'use strict';

const AGENT_TOOL_NAMES = new Set([
  'extract_appliances', 'size_system', 'create_quote_draft', 'draft_message', 'propose_payment_match',
  'navigate', 'open_project', 'new_project', 'invoice_project', 'open_journal', 'catalog_import',
  'account_settings', 'edit_quote', 'prepare_quote_change', 'prepare_profile_change',
  'prepare_inventory_item', 'prepare_inventory_change', 'prepare_inventory_delete',
  'open_datasheet_lookup', 'prepare_invoice', 'unsupported_action'
]);
const MAX_AUDIT_ENTRIES = 1000;
const MAX_ENTRY_BYTES = 12_000;
const SENSITIVE_KEYS = new Set([
  'accountemail', 'accesskey', 'accesstoken', 'address', 'apikey', 'answer', 'authorization', 'authtoken', 'businessphone',
  'cookie', 'customer', 'customeraddress', 'customeremail', 'customername', 'customerphone',
  'email', 'filename', 'image', 'imagebase64', 'input', 'label', 'message', 'messagetext',
  'context', 'error', 'notes', 'otp', 'password', 'pass', 'paymentdetails', 'phone', 'photopayload', 'prompt',
  'privatekey', 'profilevalue', 'response', 'secret', 'secretkey', 'signingsecret', 'text', 'token', 'value', 'workspace'
]);

function safeJson(value) {
  try {
    const encoded = JSON.stringify(value);
    if (!encoded || Buffer.byteLength(encoded, 'utf8') > MAX_ENTRY_BYTES) return null;
    return JSON.parse(encoded);
  } catch { return null; }
}

function redactSensitiveArguments(value) {
  if (Array.isArray(value)) return value.map(redactSensitiveArguments);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => {
    const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
    return [key, SENSITIVE_KEYS.has(normalized) ? '[REDACTED]' : redactSensitiveArguments(nested)];
  }));
}

function appendAgentToolAudit(data, { installerId, tool, args, result, createdAt = new Date().toISOString() } = {}) {
  if (!data || typeof data !== 'object' || typeof installerId !== 'string' || !installerId
    || !AGENT_TOOL_NAMES.has(tool) || typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return false;
  const serializedArgs = safeJson(args), serializedResult = safeJson(result);
  const safeArgs = serializedArgs === null ? null : redactSensitiveArguments(serializedArgs);
  const safeResult = serializedResult === null ? null : redactSensitiveArguments(serializedResult);
  if (safeArgs === null || safeResult === null) return false;
  data.agentAuditLog = Array.isArray(data.agentAuditLog) ? data.agentAuditLog : [];
  data.agentAuditLog.push({ actor: 'agent', installerId, tool, args: safeArgs, result: safeResult, createdAt });
  if (data.agentAuditLog.length > MAX_AUDIT_ENTRIES) data.agentAuditLog.splice(0, data.agentAuditLog.length - MAX_AUDIT_ENTRIES);
  return true;
}

module.exports = { AGENT_TOOL_NAMES, MAX_AUDIT_ENTRIES, appendAgentToolAudit, redactSensitiveArguments };
