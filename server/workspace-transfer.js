'use strict';

function toKobo(amount) {
  const kobo = Math.round(amount * 100);
  return Number.isSafeInteger(kobo) && Math.abs(amount - kobo / 100) < 0.0000001 ? kobo : null;
}

function readTransfer(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !['amount', 'reference', 'note'].includes(key))) return null;
  const amountKobo = typeof body.amount === 'number' ? toKobo(body.amount) : null;
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!amountKobo || amountKobo < 0 || !reference || reference.length > 120 ||
      /[\u0000-\u001f\u007f]/.test(reference) || note.length > 500 ||
      (body.note != null && typeof body.note !== 'string')) return null;
  return { amountKobo, reference, note };
}

function recordWorkspaceTransfer(workspace, invoiceId, transfer, now = new Date()) {
  const invoice = workspace?.invoices?.find(item => item.id === invoiceId);
  if (!invoice || invoice.replacedBy || ['Revised', 'Void', 'Cancelled', 'Canceled'].includes(invoice.status)) {
    return { status: 404, error: 'This invoice is no longer available for payment.' };
  }
  const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
  const reference = value => String(value || '').trim().toLowerCase();
  const known = payments.findIndex(payment => reference(payment.reference) === reference(transfer.reference));
  if (known >= 0) {
    return toKobo(Number(payments[known].amount)) === transfer.amountKobo
      ? { invoice, index: known, replay: true }
      : { status: 409, error: 'This transfer reference already belongs to a payment with a different amount.' };
  }
  const amount = toKobo(Number(invoice.amount));
  const paid = toKobo(Number(invoice.paid ?? 0));
  if (amount === null || paid === null || paid < 0 || transfer.amountKobo > amount - paid) {
    return { status: 409, error: 'Payment exceeds the current balance. Check the invoice and the amount received.' };
  }
  const notices = Array.isArray(invoice.paymentNotices) ? invoice.paymentNotices : [];
  const notice = notices.find(item =>
    item.status === 'Needs installer verification' && reference(item.reference) === reference(transfer.reference));
  if (notice && toKobo(Number(notice.amount)) !== transfer.amountKobo) {
    return { status: 409, error: 'The amount differs from the customer’s transfer notice. Check your bank and ask the customer to confirm the amount.' };
  }
  const confirmed = paid + transfer.amountKobo;
  invoice.paid = confirmed / 100;
  invoice.status = confirmed === amount ? 'Paid' : 'Part paid';
  invoice.updated = 'Today';
  invoice.payments = [...payments, {
    amount: transfer.amountKobo / 100, method: 'manual_transfer', reference: transfer.reference,
    createdAt: now.toISOString(),
    date: now.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' }),
    note: transfer.note
  }];
  if (notice) notice.status = 'Verified and recorded';
  return { invoice, index: payments.length, replay: false };
}

module.exports = { readTransfer, recordWorkspaceTransfer };
