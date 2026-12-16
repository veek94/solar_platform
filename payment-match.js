(() => {
  'use strict';

  const escapeHtml = value => esc(String(value ?? ''));
  const transferToolbar = `<section class="transfer-match-toolbar"><div><strong>Match a bank transfer</strong><span>Get an AI suggestion, then check your bank before confirming any payment.</span></div><button class="button-secondary" type="button" data-action="open-transfer-match">Review screenshot</button></section>`;

  window.SunwiseAppHandlers.extend('billingView', next => function (...args) {
    return next(...args).replace('<div class="invoice-summary">', `${transferToolbar}<div class="invoice-summary">`);
  });

  function openTransferMatch() {
    if (!apiMode) { toast('Transfer screenshot matching requires a signed-in, synced workspace.', true); return; }
    showModal('Match a bank transfer', 'AI can suggest which open invoice a receipt may belong to.', `
      <form id="transfer-match-form">
        <div class="transfer-match-privacy"><strong>One-time private review</strong><p>The screenshot is sent to the configured AI provider for extraction and is not saved to your workspace. AI can misread a receipt; verify the transfer in your bank before recording payment.</p></div>
        <label class="form-field"><span>Bank transfer screenshot</span><input name="screenshot" type="file" accept="image/jpeg,image/png,image/webp" required><small>JPEG, PNG, or WebP · the image is resized before upload.</small></label>
        <label class="ai-data-consent"><input name="consent" type="checkbox" required><span>I consent to sending this screenshot to the configured AI provider once to prepare a transfer review.</span></label>
        <div id="transfer-match-results" aria-live="polite"></div>
      </form>`, '<button class="button-quiet" data-action="close-modal">Cancel</button><button class="button-primary" type="submit" form="transfer-match-form">Prepare review</button>', true);
  }

  async function compactScreenshot(file) {
    if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) throw new Error('Choose a JPEG, PNG, or WebP screenshot.');
    if (file.size > 12 * 1024 * 1024) throw new Error('Choose a screenshot under 12 MB.');
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) { bitmap.close(); throw new Error('This browser could not prepare the screenshot.'); }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let quality = 0.9, blob;
    do { blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality)); quality -= 0.1; } while (blob && blob.size > 1_800_000 && quality >= 0.5);
    if (!blob || blob.size > 2 * 1024 * 1024) throw new Error('The screenshot could not be compressed under 2 MB. Choose a smaller image.');
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('The screenshot could not be read.'));
      reader.readAsDataURL(blob);
    });
    return { contentType: 'image/webp', data };
  }

  function transferResultMarkup(result) {
    const extracted = result.extracted || {};
    const details = [
      ['Amount', extracted.amountNaira == null ? 'Unclear' : money(extracted.amountNaira)],
      ['Reference', extracted.reference || 'Not found'],
      ['Sender', extracted.senderName || 'Not found'],
      ['Date', extracted.transactionDate || 'Not found'],
      ['Receipt status', extracted.transactionStatus || 'Unknown']
    ];
    const candidates = (result.matches || []).filter(item => Number(item.score) >= 25);
    const statusNotice = extracted.transactionStatus !== 'completed'
      ? '<p class="notice">The screenshot does not clearly show a completed transfer, so Sunwise did not rank invoices.</p>'
      : result.confident
        ? '<p class="transfer-match-confidence is-confident">One invoice is the strongest match. It is only a suggestion.</p>'
        : '<p class="notice">No single invoice is a confident match. Review the possible invoices or record the transfer manually after checking your bank.</p>';
    const matches = candidates.length ? `<div class="transfer-match-candidates"><h3>Possible invoices</h3>${candidates.map(item => `<article class="transfer-match-candidate ${result.proposal?.invoiceId === item.invoiceId ? 'is-proposed' : ''}"><div><strong>${escapeHtml(item.projectName)} · ${escapeHtml(item.customerName)}</strong><span>${escapeHtml(item.invoiceId)} · ${escapeHtml(item.stage)}</span><small>Balance ${money(item.balance)} · match signal ${Number(item.score) >= 50 ? 'strong' : 'partial'}</small></div><button class="button-secondary" type="button" data-action="review-transfer-match" data-invoice-id="${escapeHtml(item.invoiceId)}" data-amount="${extracted.amountNaira == null ? '' : Number(extracted.amountNaira)}" data-reference="${escapeHtml(extracted.reference || '')}">Review invoice</button></article>`).join('')}</div>` : '<p class="muted">No likely open invoice match was found. You can close this review and record payment from the correct invoice after checking your bank.</p>';
    return `<section class="transfer-match-result"><h3>Extracted details · review carefully</h3><dl>${details.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>${statusNotice}${matches}</section>`;
  }

  document.addEventListener('click', event => {
    if (event.target.closest('[data-action="open-transfer-match"]')) openTransferMatch();
    const review = event.target.closest('[data-action="review-transfer-match"]');
    if (!review) return;
    const invoice = activeInvoices().find(item => item.id === review.dataset.invoiceId);
    if (!invoice) { toast('That invoice is no longer open. Refresh the workspace and review again.', true); return; }
    paymentModal(invoice.id);
    const form = document.querySelector('#payment-form');
    const amount = form?.elements.amount;
    const reference = form?.elements.reference;
    const extractedAmount = Number(review.dataset.amount);
    const balance = Number(invoice.amount) - Number(invoice.paid || 0);
    if (amount && extractedAmount > 0 && extractedAmount <= balance) amount.value = String(extractedAmount);
    if (reference && review.dataset.reference) reference.value = review.dataset.reference;
    const note = form?.elements.note;
    if (note) note.value = 'AI suggested this match. I checked the transfer in my bank before confirming.';
  });

  document.addEventListener('submit', async event => {
    const form = event.target.closest('#transfer-match-form');
    if (!form) return;
    event.preventDefault();
    if (!apiMode) { toast('Transfer screenshot matching requires a signed-in, synced workspace.', true); return; }
    const file = form.elements.screenshot.files?.[0];
    if (!file || !form.elements.consent.checked) { toast('Choose a screenshot and confirm the one-time AI processing notice.', true); return; }
    const submit = document.querySelector('.modal-foot button[form="transfer-match-form"]');
    const results = document.querySelector('#transfer-match-results');
    if (submit) submit.disabled = true;
    const finish = SunwiseFeedback.beginButton(submit, 'Preparing review…');
    if (results) results.innerHTML = '<p class="muted" data-feedback="progress" role="status">Reading the screenshot and checking open invoices…</p>';
    try {
      const image = await compactScreenshot(file);
      const response = await fetch('/api/payments/transfer-match/proposal', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...image, consent: true })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not prepare a transfer review.');
      if (results) results.innerHTML = transferResultMarkup(result);
      toast('Transfer review is ready.');
    } catch (error) {
      if (results) results.innerHTML = `<p class="notice" data-feedback="failure" role="alert">${escapeHtml(error.message || 'Could not prepare a transfer review.')}</p>`;
    } finally {
      finish();
      if (submit?.isConnected) submit.disabled = false;
    }
  });
})();
