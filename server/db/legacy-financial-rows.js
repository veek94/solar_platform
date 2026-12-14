'use strict';

const { derivedLegacyKey, deterministicLegacyUuid } = require('./legacy-ids');
const { INVOICE_STATUS } = require('./legacy-backfill-preflight');

function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

function mappedLegacyId(installerId, entity, legacyId, idMap) {
  return idMap?.get(`${entity}\0${legacyId}`) || deterministicLegacyUuid(installerId, entity, legacyId);
}

function moneyKobo(value, label) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) {
    throw new Error(`Legacy ${label} is invalid.`);
  }
  const kobo = Math.round(amount * 100);
  if (!Number.isSafeInteger(kobo)) throw new Error(`Legacy ${label} is invalid.`);
  return kobo;
}

function legacyTimestamp(value, label, { dateOnly = true } = {}) {
  if (value == null || value === '') return undefined;
  if (dateOnly && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const normalized = new Date(`${value}T00:00:00.000Z`);
    if (Number.isFinite(normalized.getTime()) && normalized.toISOString().slice(0, 10) === value) return normalized.toISOString();
  }
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    || !Number.isFinite(Date.parse(value))) throw new Error(`Legacy ${label} timestamp is invalid.`);
  return value;
}

function lineRows(lines, versionId, installerId, catalogIds, context, idMap) {
  return lines.map((line, position) => {
    if (!isRecord(line)) throw new Error(`Legacy ${context} line is invalid.`);
    const qty = Number(line.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) throw new Error(`Legacy ${context} quantity is invalid.`);
    return {
      quote_version_id: versionId,
      position,
      catalog_item_id: line.catalogId ? (catalogIds.get(line.catalogId) || mappedLegacyId(installerId, 'catalog_item', line.catalogId, idMap)) : null,
      description: String(line.label || '').trim(),
      qty,
      unit_cost_kobo: moneyKobo(line.cost ?? 0, `${context} line cost`),
      unit_price_kobo: moneyKobo(line.price, `${context} line price`)
    };
  });
}

function lineTotals(lines, context) {
  let total = 0;
  let costTotal = 0;
  for (const line of lines) {
    const qty = Number(line.qty);
    const linePrice = Math.round(qty * moneyKobo(line.price, `${context} line price`));
    const lineCost = Math.round(qty * moneyKobo(line.cost ?? 0, `${context} line cost`));
    if (!Number.isSafeInteger(linePrice) || !Number.isSafeInteger(lineCost)
      || !Number.isSafeInteger(total + linePrice) || !Number.isSafeInteger(costTotal + lineCost)) {
      throw new Error(`Legacy ${context} totals are invalid.`);
    }
    total += linePrice;
    costTotal += lineCost;
  }
  return { totalKobo: total, costTotalKobo: costTotal };
}

function budgetOptionRows(options) {
  if (options == null) return [];
  if (!Array.isArray(options)) throw new Error('Legacy quote budget options are invalid.');
  return options.map(option => {
    if (!isRecord(option)) throw new Error('Legacy quote budget option is invalid.');
    return {
      id: String(option.id || ''),
      title: String(option.title || ''),
      description: String(option.description || ''),
      amount_kobo: moneyKobo(option.amount, 'quote budget option amount')
    };
  });
}

function projectQuoteRows(installerId, project, catalogIds, idMap) {
  const quoteId = mappedLegacyId(installerId, 'quote', derivedLegacyKey('project-quote', project.id), idMap);
  const history = Array.isArray(project.revisions) ? project.revisions : [];
  const currentRevision = Number(project.quoteRevision || history.length + 1);
  if (!Number.isInteger(currentRevision) || currentRevision !== history.length + 1) {
    throw new Error('Legacy project quote revision history is incomplete.');
  }
  const priorByRevision = new Map();
  for (const snapshot of history) {
    if (!isRecord(snapshot) || !Number.isInteger(Number(snapshot.revision)) || Number(snapshot.revision) < 1
      || !Array.isArray(snapshot.items) || priorByRevision.has(Number(snapshot.revision))) {
      throw new Error('Legacy project quote revision history is invalid.');
    }
    priorByRevision.set(Number(snapshot.revision), snapshot);
  }
  for (let revision = 1; revision < currentRevision; revision += 1) {
    if (!priorByRevision.has(revision)) throw new Error('Legacy project quote revision history has a gap.');
  }
  const snapshots = [...priorByRevision.entries()].sort(([a], [b]) => a - b)
    .map(([revision, snapshot]) => ({ revision, snapshot, current: false }));
  snapshots.push({ revision: currentRevision, snapshot: project, current: true });
  const quote = {
    id: quoteId,
    project_id: mappedLegacyId(installerId, 'project', project.id, idMap),
    installer_id: installerId,
    number: `legacy-project-${project.id}`,
    ...(legacyTimestamp(project.quoteCreatedAt || project.createdAt || project.created, 'project quote createdAt')
      ? { created_at: legacyTimestamp(project.quoteCreatedAt || project.createdAt || project.created, 'project quote createdAt') } : {})
  };
  const versions = [];
  const lines = [];
  let supersedesId = null;
  for (const { revision, snapshot, current } of snapshots) {
    const versionId = mappedLegacyId(installerId, 'quote_version', derivedLegacyKey('project-quote-version', project.id, revision), idMap);
    const items = current ? (project.items || []) : snapshot.items;
    const totals = lineTotals(items, current ? 'project quote' : 'project quote revision');
    if (!current && snapshot.total != null && moneyKobo(snapshot.total, 'project quote revision total') !== totals.totalKobo) {
      throw new Error('Legacy project quote revision lines do not reconcile to its saved total.');
    }
    const createdAt = current
      ? legacyTimestamp(project.quoteCreatedAt || project.createdAt || project.created, 'project quote createdAt')
      : legacyTimestamp(snapshot.savedAt, 'project quote revision savedAt', { dateOnly: false });
    const assumptions = {
      legacySnapshot: {
        source: current ? 'workspace.projects.items' : 'workspace.projects.revisions',
        projectId: project.id,
        revision,
        ...(current && isRecord(project.design) ? { design: structuredClone(project.design) } : {}),
        ...(!current ? { priorDesignSnapshot: 'not-stored-by-source' } : {}),
        ...(snapshot.reason ? { revisionReason: String(snapshot.reason).slice(0, 500) } : {}),
        dateProvenance: 'Sent and accepted dates are stored only when the legacy project contains explicit timestamps.'
      }
    };
    versions.push({
      id: versionId,
      quote_id: quoteId,
      version: revision,
      supersedes_id: supersedesId,
      design_id: current && isRecord(project.design) ? mappedLegacyId(installerId, 'design', project.id, idMap) : null,
      sizing_version: String(current ? (project.sizingVersion || 'legacy-unknown') : 'legacy-unknown'),
      assumptions,
      subtotal_kobo: totals.totalKobo,
      total_kobo: totals.totalKobo,
      cost_total_kobo: totals.costTotalKobo,
      confirmations: {},
      budget_options: current ? budgetOptionRows(project.budgetOffers) : [],
      validity: current && project.validity ? String(project.validity).slice(0, 120) : null,
      sent_at: current ? legacyTimestamp(project.quoteSentAt, 'project quote sentAt', { dateOnly: false }) || null : null,
      accepted_at: current ? legacyTimestamp(project.customerAcceptedAt || project.quoteAcceptedAt, 'project quote acceptedAt', { dateOnly: false }) || null : null,
      ...(createdAt ? { created_at: createdAt } : {})
    });
    lines.push(...lineRows(items, versionId, installerId, catalogIds, current ? 'project quote' : 'project quote revision', idMap));
    supersedesId = versionId;
  }
  return { quote, versions, lines };
}

function revisionChains(invoices) {
  const byId = new Map(invoices.map(invoice => [invoice.id, invoice]));
  const children = new Map();
  for (const invoice of invoices) {
    if (invoice.replaces) children.set(invoice.replaces, invoice);
  }
  const roots = invoices.filter(invoice => !invoice.replaces);
  const seen = new Set();
  const chains = [];
  for (const root of roots) {
    const chain = [];
    let current = root;
    while (current) {
      if (seen.has(current.id)) throw new Error('Legacy invoice revision chain is ambiguous.');
      seen.add(current.id);
      chain.push(current);
      current = children.get(current.id) || null;
    }
    chains.push(chain);
  }
  if (seen.size !== invoices.length || [...children.keys()].some(id => !byId.has(id))) {
    throw new Error('Legacy invoice revision chain is incomplete.');
  }
  return chains;
}

function buildLegacyFinancialRows(installerId, workspace, { catalogIds = new Map(), idMap } = {}) {
  if (!workspace || !Array.isArray(workspace.projects) || !Array.isArray(workspace.invoices)) {
    throw new Error('Legacy financial workspace is invalid.');
  }

  const quotes = [];
  const quoteVersions = [];
  const quoteLines = [];
  const invoices = [];
  const invoiceStages = [];
  const payments = [];
  const projects = new Map(workspace.projects.map(project => [project.id, project]));

  for (const project of workspace.projects) {
    if (!isRecord(project) || typeof project.id !== 'string') throw new Error('Legacy project is invalid.');
    const mapped = projectQuoteRows(installerId, project, catalogIds, idMap);
    quotes.push(mapped.quote);
    quoteVersions.push(...mapped.versions);
    quoteLines.push(...mapped.lines);
  }

  for (const chain of revisionChains(workspace.invoices)) {
    const root = chain[0];
    const project = projects.get(root.projectId);
    if (!project) throw new Error('Legacy invoice project is missing.');
    const quoteId = mappedLegacyId(installerId, 'quote', derivedLegacyKey('invoice-quote', root.id), idMap);
    quotes.push({
      id: quoteId,
      project_id: mappedLegacyId(installerId, 'project', root.projectId, idMap),
      installer_id: installerId,
      number: `legacy-invoice-${root.id}`,
      ...(legacyTimestamp(root.createdAt, 'invoice quote createdAt') ? { created_at: legacyTimestamp(root.createdAt, 'invoice quote createdAt') } : {})
    });
    let previousVersionId = null;
    let previousInvoiceId = null;
    for (let index = 0; index < chain.length; index += 1) {
      const invoice = chain[index];
      const versionId = mappedLegacyId(installerId, 'quote_version', derivedLegacyKey('invoice-quote-version', invoice.id), idMap);
      const mappedInvoiceId = mappedLegacyId(installerId, 'invoice', invoice.id, idMap);
      const stageId = mappedLegacyId(installerId, 'invoice_stage', derivedLegacyKey('invoice-stage', invoice.id, 1), idMap);
      const lines = invoice.items || [];
      const totals = lineTotals(lines, 'invoice');
      const expectedTotal = moneyKobo(invoice.amount, 'invoice total');
      if (totals.totalKobo !== expectedTotal) throw new Error('Legacy invoice lines do not reconcile to the invoice total.');
      const previous = index ? chain[index - 1] : null;
      const revision = Number(invoice.revision || index + 1);
      if (!Number.isInteger(revision) || revision !== index + 1) throw new Error('Legacy invoice revision sequence is invalid.');
      const versionAssumptions = {
        legacySnapshot: {
          source: 'workspace.invoices',
          invoiceId: invoice.id,
          stage: invoice.stage || 'Project invoice',
          design: isRecord(invoice.design) ? structuredClone(invoice.design) : (isRecord(project.design) ? structuredClone(project.design) : null),
          note: 'This is an imported invoice pricing snapshot. Sent/accepted timestamps remain blank unless they were explicitly stored.'
        }
      };
      quoteVersions.push({
        id: versionId,
        quote_id: quoteId,
        version: revision,
        supersedes_id: previousVersionId,
        design_id: null,
        sizing_version: String(invoice.sizingVersion || project.sizingVersion || 'legacy-unknown'),
        assumptions: versionAssumptions,
        subtotal_kobo: totals.totalKobo,
        total_kobo: totals.totalKobo,
        cost_total_kobo: totals.costTotalKobo,
        confirmations: {},
        sent_at: null,
        accepted_at: null,
        ...(legacyTimestamp(invoice.createdAt, 'invoice quote version createdAt')
          ? { created_at: legacyTimestamp(invoice.createdAt, 'invoice quote version createdAt') } : {})
      });
      quoteLines.push(...lineRows(lines, versionId, installerId, catalogIds, 'invoice', idMap));

      const status = INVOICE_STATUS.get(String(invoice.status || '').trim().toLowerCase());
      if (!status) throw new Error('Legacy invoice status is unsupported.');
      invoices.push({
        id: mappedInvoiceId,
        project_id: mappedLegacyId(installerId, 'project', invoice.projectId, idMap),
        installer_id: installerId,
        quote_version_id: versionId,
        number: String(invoice.number || invoice.id).trim(),
        status,
        total_kobo: expectedTotal,
        issued_at: legacyTimestamp(invoice.issuedAt, 'invoice issuedAt', { dateOnly: false }) || null,
        supersedes_id: previousInvoiceId,
        ...(legacyTimestamp(invoice.createdAt, 'invoice createdAt') ? { created_at: legacyTimestamp(invoice.createdAt, 'invoice createdAt') } : {})
      });
      const stageAmount = moneyKobo(invoice.amount, 'invoice stage amount');
      invoiceStages.push({
        id: stageId,
        invoice_id: mappedInvoiceId,
        position: 0,
        label: String(invoice.stage || 'Project invoice').trim(),
        amount_kobo: stageAmount,
        due_date: invoice.due,
        reference_code: invoice.referenceCode || null
      });

      // Revision code copies previously recorded receipts into the replacement invoice.
      // Preserve one ledger copy on the latest version in each chain; retaining copies
      // on void revisions would count the same customer payment multiple times.
      if (index === chain.length - 1) {
        for (let paymentIndex = 0; paymentIndex < (invoice.payments || []).length; paymentIndex += 1) {
          const payment = invoice.payments[paymentIndex];
          const amount = moneyKobo(payment.amount, 'payment amount');
          payments.push({
            id: mappedLegacyId(installerId, 'payment', derivedLegacyKey('payment', invoice.id, paymentIndex + 1), idMap),
            stage_id: stageId,
            kind: 'receipt',
            amount_kobo: amount,
            reverses_id: null,
            method: payment.method,
            reference: payment.reference || null,
            provider: null,
            provider_event_id: null,
            provider_fee_kobo: 0,
            sunwise_fee_kobo: 0,
            confirmed_by: installerId,
            note: payment.note || null,
            ...(legacyTimestamp(payment.createdAt || payment.date, 'payment createdAt')
              ? { created_at: legacyTimestamp(payment.createdAt || payment.date, 'payment createdAt') } : {})
          });
        }
      }
      previousVersionId = versionId;
      previousInvoiceId = mappedInvoiceId;
    }
  }

  return { quotes, quoteVersions, quoteLines, invoices, invoiceStages, payments };
}

module.exports = { buildLegacyFinancialRows, revisionChains, lineTotals };
