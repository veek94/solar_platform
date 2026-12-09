/* Account settings form with separate, responsive fields and clear verification states. */
window.openAccountSettings = async function openAccountSettings() {
  if (!apiMode || !activeInstaller) return;
  const profile = activeInstaller.businessProfile || {};
  let kyc = null, kycLoadFailed = false, contacts = activeInstaller.contactVerification || {};
  try {
    const response = await fetch('/api/account/kyc', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load verification status.');
    const accountStatus = await response.json();
    kyc = accountStatus.kyc;
    contacts = accountStatus.contacts || contacts;
  } catch (error) {
    kycLoadFailed = true;
    toast(error.message || 'Could not load verification status.', true);
  }

  const verifiedBadge = verified => `<span class="verification-badge ${verified ? 'is-verified' : 'is-pending'}">${verified ? 'Verified' : 'Not verified'}</span>`;
  const profileBadge = complete => `<span class="verification-badge ${complete ? 'is-verified' : 'is-pending'}">${complete ? 'Complete' : 'Details needed'}</span>`;
  const documentRows = (kyc?.documents || []).map(doc => `<li>${esc(doc.slot === 'front' ? 'Front' : 'Back')}: ${esc(doc.name)}</li>`).join('');
  const kycPanel = kycLoadFailed
    ? '<p class="kyc-empty">Verification status is unavailable. Close and reopen settings to try again.</p>'
    : kyc
      ? `<div class="kyc-status-card"><div><strong>${esc(kyc.status)}</strong><span>${esc(kyc.documentType)} · Submitted ${new Date(kyc.submittedAt).toLocaleDateString()}${kyc.expiresAt ? ` · Files auto-delete ${new Date(kyc.expiresAt).toLocaleDateString()}` : ''}</span></div><ul>${documentRows}</ul><button type="button" class="button-danger" data-action="delete-kyc">Remove submitted documents</button></div>`
      : '<p class="kyc-empty">No identity documents submitted.</p>';
  const emailMessage = contacts.emailVerified
    ? 'This email is verified and ready for installer KYC.'
    : contacts.emailConfigured ? 'We’ll email a one-time code to verify this sign-in address.' : 'Email codes are unavailable until SMTP is configured for the app.';
  const phoneProviderName = contacts.phoneProvider === 'messaging.ng' ? 'Messaging.ng' : contacts.phoneProvider === 'twilio' ? 'Twilio' : '';
  const phoneMessage = contacts.phoneVerified
    ? 'This business number is verified and ready for installer KYC.'
    : contacts.phoneConfigured ? `A one-time SMS code will be sent via ${phoneProviderName}.` : 'SMS codes are unavailable until Messaging.ng or Twilio is configured.';
  const body = `
    <form id="installer-profile-form" class="account-settings-form">
      <section class="settings-section">
        <div class="settings-section-heading"><div><h3>Personal account</h3><p>Your name and sign-in email.</p></div></div>
        <div class="form-grid account-profile-grid">
          <label class="form-field"><span>Installer name</span><input name="name" required minlength="2" maxlength="100" autocomplete="name" value="${esc(activeInstaller.name || '')}"></label>
          <div class="form-field contact-field"><label for="profile-account-email">Account email</label><input id="profile-account-email" type="email" name="email" required maxlength="254" autocomplete="email" value="${esc(activeInstaller.email || '')}"><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="email"${contacts.emailVerified ? ' hidden' : ''}${contacts.emailConfigured ? '' : ' disabled'}>Send verification code</button><small id="profile-email-note" class="auth-hint" data-email-status>${emailMessage}</small><div class="contact-code-entry" data-contact-code="email" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Email verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="email">Confirm email</button></div></div>
        </div>
      </section>
      <section class="settings-section">
        <div class="settings-section-heading"><div><h3>Business profile</h3><p>These details appear on customer quotations and invoices.</p></div></div>
        <div class="form-grid account-profile-grid">
          <label class="form-field full"><span>Business name</span><input name="businessName" maxlength="120" autocomplete="organization" value="${esc(profile.businessName || '')}" placeholder="Registered or trading name"></label>
          <div class="form-field contact-field"><label for="profile-business-phone">Business phone</label><input id="profile-business-phone" name="phone" maxlength="40" autocomplete="tel" value="${esc(profile.phone || '')}" placeholder="+234 801 234 5678"><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="phone"${contacts.phoneVerified ? ' hidden' : ''}${contacts.phoneConfigured ? '' : ' disabled'}>Send verification code</button><small class="auth-hint" data-phone-status>${phoneMessage}</small><div class="contact-code-entry" data-contact-code="phone" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Phone verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="phone">Confirm phone</button></div></div>
          <label class="form-field"><span>Service area</span><input name="serviceArea" maxlength="300" value="${esc(profile.serviceArea || '')}" placeholder="States or cities served"></label>
          <label class="form-field full"><span>Business address</span><textarea name="address" maxlength="200" autocomplete="street-address">${esc(profile.address || '')}</textarea></label>
        </div>
      </section>
    </form>
    <section class="account-kyc">
      <div class="settings-section-heading"><div><h3>Installer identity verification</h3><p>Submit a government ID so your installer account can be verified. Customers cannot see these files.</p></div></div>
      <div class="account-verification-note"><strong>Verification checklist</strong><div class="verification-checklist"><span>Email ${verifiedBadge(contacts.emailVerified)}</span><span>Business phone ${verifiedBadge(contacts.phoneVerified)}</span><span>Business details ${profileBadge(contacts.profileComplete)}</span></div><p>“Details needed” means the installer name, business name, or business address is missing. It does not mean Sunwise checked a government business registry. Enter those details above and save your profile before submitting an ID.</p></div>
      ${kycPanel}
      <form id="kyc-form"><div class="form-grid"><label class="form-field full"><span>Document type</span><select name="documentType" required><option value="">Choose an ID type</option><option>National ID (NIN)</option><option>International passport</option><option>Driver's licence</option><option>Voter's card</option><option>Business registration (CAC)</option></select></label><label class="form-field"><span>Front or photo page</span><input type="file" name="front" accept="image/jpeg,image/png,application/pdf" required><small class="auth-hint">PDF, JPEG or PNG · max 4 MB</small></label><label class="form-field"><span>Back (if applicable)</span><input type="file" name="back" accept="image/jpeg,image/png,application/pdf"><small class="auth-hint">Optional · max 4 MB</small></label></div><label class="kyc-consent"><input type="checkbox" name="consent" required><span>I confirm this document is accurate and consent to its use only for installer identity verification. I understand this submission remains pending until an authorized verifier reviews it, and encrypted backups may retain it until they expire after deletion.</span></label><button class="button-secondary" type="submit">${kyc ? 'Replace submitted ID' : 'Submit ID for verification'}</button></form>
      <p class="kyc-privacy-note">Files are encrypted before storage and are not exposed in customer links. A designated platform admin reviews each submission manually; the app never approves identity documents automatically. Production uploads require configured 730-day retention and an assigned reviewer. Removing files deletes them from active account data, while encrypted backups or snapshots may retain copies until they expire.</p>
    </section>`;
  showModal('Account settings', 'Manage your installer profile, business details, password and verification.', body, '<button class="button-quiet" data-action="close-modal">Close</button><button class="button-primary" type="submit" form="installer-profile-form">Save profile</button>', true);
};

document.addEventListener('input', event => {
  const field = event.target;
  if (field?.form?.id !== 'installer-profile-form' || !['email', 'phone'].includes(field.name)) return;
  const kind = field.name === 'email' ? 'email' : 'phone';
  const previousValue = kind === 'email' ? activeInstaller?.email : activeInstaller?.businessProfile?.phone;
  const verified = !!activeInstaller?.contactVerification?.[`${kind}Verified`];
  const changed = String(field.value).trim().toLowerCase() !== String(previousValue || '').trim().toLowerCase();
  const sendButton = document.querySelector(`.contact-code-send[data-kind="${kind}"]`);
  if (sendButton && verified) sendButton.hidden = !changed;
  if (!changed) return;
  const status = document.querySelector(kind === 'email' ? '[data-email-status]' : '[data-phone-status]');
  status?.replaceChildren(document.createTextNode(kind === 'email' ? 'This new sign-in email is not verified yet.' : 'This phone number is not verified yet.'));
});

document.addEventListener('click', event => {
  const confirmButton = event.target.closest('[data-action="confirm-contact-code"]');
  if (!confirmButton) return;
  const kind = confirmButton.dataset.kind;
  const status = document.querySelector(kind === 'email' ? '[data-email-status]' : '[data-phone-status]');
  const sendButton = document.querySelector(`.contact-code-send[data-kind="${kind}"]`);
  const codeEntry = document.querySelector(`[data-contact-code="${kind}"]`);
  if (!status) return;
  const observer = new MutationObserver(() => {
    if (!activeInstaller?.contactVerification?.[`${kind}Verified`]) return;
    if (sendButton) sendButton.hidden = true;
    if (codeEntry) codeEntry.hidden = true;
    observer.disconnect();
  });
  observer.observe(status, { childList: true, characterData: true, subtree: true });
  setTimeout(() => observer.disconnect(), 10000);
});
