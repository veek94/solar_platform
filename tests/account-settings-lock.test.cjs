'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const accountSettingsSource = fs.readFileSync(path.join(__dirname, '..', 'account-settings.js'), 'utf8');

async function renderSettings({ phoneVerified = false, kycVerified = false, reviewer = false } = {}) {
  let modalBody = '';
  const profile = { businessName: 'Test Solar', phone: '+2348031234567', address: '1 Example Road', serviceArea: 'Lagos' };
  const installer = {
    id: 'installer-test', name: 'Test Installer', email: 'installer@example.test', businessProfile: profile,
    contactVerification: { phoneVerified }
  };
  const document = {
    addEventListener() {},
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const response = value => ({ ok: true, status: 200, async json() { return value; } });
  const context = {
    window: {}, document, activeInstaller: installer, apiMode: true,
    fetch: async url => url === '/api/me'
      ? response({ ...installer })
      : response({
        kyc: kycVerified ? { status: 'Verified', documentType: 'National ID (NIN)', submittedAt: '2026-01-01T00:00:00.000Z', documents: [] } : null,
        reviewer,
        contacts: { phoneVerified, phoneConfigured: true, phoneProvider: 'messaging.ng', emailVerified: false, emailConfigured: false, profileComplete: true, canSubmitKyc: false },
        intakePaused: true, submissionEnabled: false
      }),
    esc: value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]),
    toast() {},
    showModal(_title, _subtitle, body) { modalBody = body; },
    setTimeout, clearTimeout, Date, Array, Object, String, Boolean, console
  };
  vm.runInNewContext(accountSettingsSource, context, { filename: 'account-settings.js' });
  await context.window.openAccountSettings();
  return modalBody;
}

test('verified installer identity and business fields are read-only in account settings', async () => {
  for (const verification of [{ phoneVerified: true }, { kycVerified: true }]) {
    const html = await renderSettings(verification);
    for (const field of ['name', 'businessName', 'serviceArea']) {
      const input = html.match(new RegExp(`<input[^>]*name="${field}"[^>]*>`))?.[0];
      assert.ok(input, `expected ${field} input`);
      assert.match(input, /\bdisabled\b/, `${field} must be disabled after verification`);
    }
    const address = html.match(/<textarea[^>]*name="address"[^>]*>[\s\S]*?<\/textarea>/)?.[0];
    assert.ok(address, 'expected business address field');
    assert.match(address, /\bdisabled\b/, 'business address must be disabled after verification');
    assert.doesNotMatch(html, /data-action="edit-business-profile"/, 'verified business details must have no edit action');
    if (verification.phoneVerified) assert.match(html, /data-action="edit-verified-contact" data-kind="phone"/, 'a phone replacement must still use the OTP change flow');
    else assert.match(html, /data-action="send-contact-code" data-kind="phone"/, 'an unverified phone must still use the OTP verification flow');
    assert.match(html, /Verified business details are locked/);
  }
});

test('installer and business fields remain editable before verification', async () => {
  const html = await renderSettings();
  for (const field of ['name', 'businessName', 'serviceArea']) {
    const input = html.match(new RegExp(`<input[^>]*name="${field}"[^>]*>`))?.[0];
    assert.ok(input, `expected ${field} input`);
    assert.doesNotMatch(input, /\bdisabled\b/, `${field} should be editable before verification`);
  }
  const address = html.match(/<textarea[^>]*name="address"[^>]*>[\s\S]*?<\/textarea>/)?.[0];
  assert.ok(address, 'expected business address field');
  assert.doesNotMatch(address, /\bdisabled\b/);
});

test('account deletion is available to installers but hidden for the designated reviewer', async () => {
  const installerHtml = await renderSettings();
  assert.match(installerHtml, /data-action="delete-account"/);
  assert.match(installerHtml, /Permanently remove your account/);

  const reviewerHtml = await renderSettings({ reviewer: true });
  assert.doesNotMatch(reviewerHtml, /data-action="delete-account"/);
  assert.match(reviewerHtml, /Platform reviewer account/);
});
