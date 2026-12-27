/* Account settings form with separate, responsive fields and clear verification states. */
window.openAccountSettings = async function openAccountSettings(profileDraft = null) {
  if (!apiMode || !activeInstaller) return;
  try {
    const response = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load the latest account profile.');
    activeInstaller = { ...activeInstaller, ...await response.json() };
  } catch (error) {
    toast(error.message || 'Could not load the latest account profile.', true);
  }
  const profile = activeInstaller.businessProfile || {};
  let inPerson = false, contactEmail = null;
  let kyc = null, kycLoadFailed = false, intakePaused = false, privacyUrl = null, isKycReviewer = false, submissionEnabled = false, contacts = activeInstaller.contactVerification || {};
  let referralSummary = null, referralLoadFailed = false;
  try {
    const response = await fetch('/api/account/kyc', { credentials: 'same-origin', cache: 'no-store' });
    if (response.status === 404) {
      intakePaused = true;
    } else {
      if (!response.ok) throw new Error('Could not load verification status.');
      const accountStatus = await response.json();
      kyc = accountStatus.kyc;
      inPerson = accountStatus.mode === 'in-person';
      contactEmail = accountStatus.contactEmail;
      intakePaused = !!accountStatus.intakePaused;
      privacyUrl = accountStatus.privacyUrl || null;
      isKycReviewer = !!accountStatus.reviewer;
      submissionEnabled = !!accountStatus.submissionEnabled;
      contacts = accountStatus.contacts || contacts;
    }
  } catch (error) {
    kycLoadFailed = true;
    toast(error.message || 'Could not load verification status.', true);
  }
  try {
    const response = await fetch('/api/account/referrals', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load referral details.');
    referralSummary = await response.json();
  } catch {
    referralLoadFailed = true;
  }

  const verifiedBadge = verified => `<span class="verification-badge ${verified ? 'is-verified' : 'is-pending'}">${verified ? 'Verified' : 'Not verified'}</span>`;
  const profileBadge = complete => `<span class="verification-badge ${complete ? 'is-verified' : 'is-pending'}">${complete ? 'Complete' : 'Details needed'}</span>`;
  const documentRows = (kyc?.documents || []).map(doc => `<li>${esc(doc.slot === 'front' ? 'Front' : 'Back')}: ${esc(doc.name)}</li>`).join('');
  const missingProfileFields = [
    !String(activeInstaller.name || '').trim() && 'installer name',
    !String(profile.businessName || '').trim() && 'business name',
    !String(profile.phone || '').trim() && 'business phone',
    !String(profile.address || '').trim() && 'business address'
  ].filter(Boolean);
  const verificationItems = [
    ['Sign-in email', contacts.emailVerified, contacts.emailConfigured ? 'Code sent to your inbox' : 'Email delivery is not configured', verifiedBadge(contacts.emailVerified)],
    ['Business phone', contacts.phoneVerified, contacts.phoneConfigured ? 'SMS code verification' : 'SMS delivery is not configured', verifiedBadge(contacts.phoneVerified)],
    ['Business details', contacts.profileComplete, missingProfileFields.length ? `Add ${missingProfileFields.join(', ')}` : 'Required profile details are complete', profileBadge(contacts.profileComplete)]
  ];
  const verificationSummary = `<div class="verification-summary" aria-label="Verification status">${verificationItems.map(([label, done, detail, badge]) => `<div class="verification-summary-item"><div><span>${esc(label)}</span>${badge}</div><small>${esc(detail)}</small></div>`).join('')}</div>`;
  const kycPanel = kycLoadFailed
    ? '<div class="kyc-empty" role="status">We could not load identity verification. Close and reopen this page to try again.</div>'
    : inPerson
      ? kyc ? `<div class="kyc-status-card"><div><strong>${esc(kyc.status)}</strong><span>Requested ${new Date(kyc.submittedAt).toLocaleDateString()}</span></div></div>` : ''
      : kyc
      ? `<div class="kyc-status-card"><div><strong>${esc(kyc.status)}</strong><span>${esc(kyc.documentType)} · Submitted ${new Date(kyc.submittedAt).toLocaleDateString()}${kyc.expiresAt ? ` · Files auto-delete ${new Date(kyc.expiresAt).toLocaleDateString()}` : ''}</span></div><ul>${documentRows}</ul><button type="button" class="button-danger" data-action="delete-kyc">Remove submitted documents</button></div>`
      : intakePaused ? '' : '<div class="kyc-empty">No identity documents submitted.</div>';
  const emailMessage = contacts.emailVerified
    ? 'This email is verified.'
    : contacts.emailConfigured ? 'We’ll email a one-time code to verify this sign-in address.' : 'Email codes are unavailable until an email API or SMTP provider is configured.';
  const phoneProviderName = contacts.phoneProvider === 'messaging.ng' ? 'Messaging.ng' : contacts.phoneProvider === 'twilio' ? 'Twilio' : '';
  const phoneMessage = contacts.phoneVerified
    ? 'This business number is verified.'
    : contacts.phoneConfigured ? `A one-time SMS code will be sent via ${phoneProviderName}.` : 'SMS codes are unavailable until Messaging.ng or Twilio is configured.';
  const referralPanel = referralLoadFailed
    ? '<section class="settings-section"><div class="settings-section-heading"><div><h3>Invite installers</h3><p>We could not load your referral details. Close and reopen account settings to try again.</p></div></div></section>'
    : `<section class="settings-section referral-settings-section"><div class="settings-section-heading"><div><h3>Invite installers</h3><p>Share your personal invite link. You and the installer you refer each receive one free month of Pro after their first priced quote reaches a customer.</p></div></div><div data-referral-content>${referralSummary?.link ? `<label class="form-field"><span>Your invite link</span><input id="referral-link" type="url" readonly value="${esc(referralSummary.link)}"></label><div class="referral-actions"><button type="button" class="button-secondary" data-action="copy-referral-link">Copy invite link</button><small class="auth-hint">${Number(referralSummary.credited) || 0} of ${Number(referralSummary.total) || 0} referrals have earned the reward.</small></div>` : '<p class="auth-hint">Create a link to invite another installer.</p><button type="button" class="button-secondary" data-action="create-referral-link">Create invite link</button>'}</div></section>`;
  const publicProfileUrl = activeInstaller.publicProfileSlug ? `${window.location.origin}/i/${encodeURIComponent(activeInstaller.publicProfileSlug)}` : '';
  const publicProfilePanel = `<section class="settings-section"><div class="settings-section-heading"><div><h3>Public installer profile</h3><p>Choose whether customers can find a public summary of your business.</p></div></div><form id="public-installer-profile-form"><label class="price-data-consent-option"><input type="checkbox" name="enabled" ${activeInstaller.showPublicProfile === true ? 'checked' : ''}><span><strong>Show my public profile</strong><small>Displays your business name, city, verification badge, completed installation count, and a customer rating when at least three ratings are available. Email, phone, address, registration number, and customer details stay private.</small></span></label><p class="auth-hint" data-public-profile-status role="status">${activeInstaller.showPublicProfile === true ? 'Your profile is public.' : 'Your profile is private.'}</p><p data-public-profile-link-row${publicProfileUrl && activeInstaller.showPublicProfile === true ? '' : ' hidden'}><a data-public-profile-link href="${esc(publicProfileUrl)}" target="_blank" rel="noopener noreferrer">View your public profile</a></p><button class="button-secondary" type="submit">Save profile visibility</button></form></section>`;
  businessDetailsLocked = !!(contacts.phoneVerified || kyc?.status === 'Verified');
  const inPersonInstructions = `
    ${intakePaused ? '<div class="kyc-empty" role="status">In-person identity checks are paused.</div>' : '' }
    ${!intakePaused && !isKycReviewer ? `
      ${privacyUrl ? `<p><a href="${esc(privacyUrl)}" target="_blank" rel="noopener noreferrer">Read the privacy notice</a></p>` : ''}
      ${kyc?.status !== 'Verified' && contactEmail ? `<p>Email <a href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a> to arrange the check after requesting it here. Bring your original government ID. Keep ID numbers and photos out of email, chat, and Sunwise.</p>` : ''}
      ${kyc?.status === 'Needs changes' ? '<p>Request another check and contact the reviewer to arrange it.</p>' : ''}
      ${submissionEnabled && kyc?.status !== 'Verified' && kyc?.status !== 'Pending verification' ? '<button type="button" class="button-primary" data-action="request-in-person-kyc">Request in-person ID check</button>' : ''}
      ${!contacts.canSubmitKyc ? '<p>Verify your email and business phone and complete your profile before requesting an identity check.</p>' : ''}` : ''}`;
  const paymentDetails = profile.invoicePaymentDetails || {};
  const body = `
    <form id="installer-profile-form" class="account-settings-form">
      <section class="settings-section">
        <div class="settings-section-heading"><div><h3>Personal account</h3><p>Your name and sign-in email.</p></div></div>
        <div class="form-grid account-profile-grid">
          <label class="form-field"><span>Installer name</span><input name="name" required minlength="2" maxlength="100" autocomplete="name" value="${esc(activeInstaller.name || '')}"${businessDetailsLocked ? ' disabled aria-describedby="profile-identity-lock-note"' : ''}><small id="profile-identity-lock-note" class="auth-hint" data-profile-identity-lock-note${businessDetailsLocked ? '' : ' hidden'}>Verified installer details are locked. Contact Sunwise support to request a correction.</small></label>
          <div class="form-field contact-field"><label for="profile-account-email">Account email</label><input id="profile-account-email" type="email" name="email" required maxlength="254" autocomplete="email" value="${esc(activeInstaller.email || '')}"${contacts.emailVerified ? ' disabled aria-describedby="profile-email-note"' : ''}><div class="contact-action-row"><button type="button" class="button-secondary" data-action="edit-verified-contact" data-kind="email"${contacts.emailVerified ? '' : ' hidden'}>Change email</button><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="email"${contacts.emailVerified ? ' hidden' : ''}${contacts.emailConfigured ? '' : ' disabled'}>Send verification code</button></div><small id="profile-email-note" class="auth-hint" data-email-status>${emailMessage}</small><div class="contact-code-entry" data-contact-code="email" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Email verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="email">Confirm email</button></div></div>
        </div>
      </section>
      <section class="settings-section">
        <div class="settings-section-heading"><div><h3>Business profile</h3><p>These details appear on customer quotations and invoices.</p><small class="auth-hint" data-profile-save-status aria-live="polite">${businessDetailsLocked ? 'Verified business details are locked.' : 'Changes save automatically.'}</small></div></div>
        <div class="form-grid account-profile-grid">
          <label class="form-field full"><span>Business name</span><input name="businessName" maxlength="120" autocomplete="organization" value="${esc(profile.businessName || '')}" placeholder="Registered or trading name"${businessDetailsLocked ? ' disabled' : ''}></label>
          <label class="form-field"><span>Business registration number</span><input name="registrationNumber" maxlength="120" autocomplete="off" value="${esc(profile.registrationNumber || activeInstaller.registrationNumber || '')}" placeholder="CAC / registration number"${businessDetailsLocked ? ' disabled' : ''}><small class="auth-hint">Used for the installer verification badge. It is not shown publicly.</small></label>
          <label class="form-field"><span>Business city</span><input name="city" maxlength="120" autocomplete="address-level2" value="${esc(profile.city || '')}" placeholder="City"${businessDetailsLocked ? ' disabled' : ''}></label>
          <label class="form-field"><span>Business state</span><input name="stateCode" maxlength="20" autocomplete="address-level1" value="${esc(profile.stateCode || '')}" placeholder="State, e.g. Lagos"${businessDetailsLocked ? ' disabled' : ''}></label>
          <div class="form-field contact-field"><label for="profile-business-phone">Business phone</label><input id="profile-business-phone" name="phone" maxlength="40" autocomplete="tel" value="${esc(profile.phone || '')}" placeholder="+234 801 234 5678"${contacts.phoneVerified ? ' disabled aria-describedby="profile-phone-note"' : ''}><div class="contact-action-row"><button type="button" class="button-secondary" data-action="edit-verified-contact" data-kind="phone"${contacts.phoneVerified ? '' : ' hidden'}>Change phone</button><button type="button" class="button-secondary contact-code-send" data-action="send-contact-code" data-kind="phone"${contacts.phoneVerified ? ' hidden' : ''}${contacts.phoneConfigured ? '' : ' disabled'}>Send verification code</button></div><small id="profile-phone-note" class="auth-hint" data-phone-status>${phoneMessage}</small><div class="contact-code-entry" data-contact-code="phone" hidden><input inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="6-digit code" aria-label="Phone verification code"><button type="button" class="button-primary" data-action="confirm-contact-code" data-kind="phone">Confirm phone</button></div></div>
          <label class="form-field"><span>Service area</span><input name="serviceArea" maxlength="300" value="${esc(profile.serviceArea || '')}" placeholder="States or cities served"${businessDetailsLocked ? ' disabled' : ''}></label>
          <label class="form-field full"><span>Business address</span><textarea name="address" maxlength="200" autocomplete="street-address"${businessDetailsLocked ? ' disabled' : ''}>${esc(profile.address || '')}</textarea></label>
        </div>
        <p class="auth-hint verified-profile-lock" role="status" data-profile-identity-lock-note${businessDetailsLocked ? '' : ' hidden'}>Verified business details are locked. Contact Sunwise support to request a correction.</p>
      </section>
    </form>
    <section class="settings-section">
      <div class="settings-section-heading"><div><h3>Invoice payment details</h3><p>Customers will see these bank details on your invoices. Clear all three fields and save to remove them.</p></div></div>
      <form id="invoice-payment-settings-form">
        <div class="form-grid account-profile-grid">
          <label class="form-field"><span>Bank name</span><input name="bankName" maxlength="100" value="${esc(paymentDetails.bankName || '')}"></label>
          <label class="form-field"><span>Account holder name</span><input name="accountName" maxlength="120" value="${esc(paymentDetails.accountName || '')}"></label>
          <label class="form-field"><span>Account number</span><input name="accountNumber" inputmode="numeric" maxlength="20" value="${esc(paymentDetails.accountNumber || '')}"></label>
        </div>
        <p class="auth-hint" data-invoice-payment-status role="status"></p>
        <button type="submit" class="button-secondary">Save bank details</button>
      </form>
    </section>
    ${referralPanel}
    ${publicProfilePanel}
    <section class="settings-section price-data-sharing-section">
      <div class="settings-section-heading"><div><h3>Optional price benchmarks</h3><p>Choose whether Sunwise may use your selling-price history in anonymous regional comparisons.</p></div></div>
      <form id="price-data-consent-form"><label class="price-data-consent-option"><input type="checkbox" name="enabled" ${activeInstaller.dataUseConsent === true ? 'checked' : ''}><span><strong>Contribute eligible selling prices</strong><small>When enabled, Sunwise uses the product model, broad region, month, and selling price for a regional median. A result appears only after at least five installers contribute. Your identity, customer details, and purchase costs are excluded. You can turn this off later.</small></span></label><p class="auth-hint" data-price-consent-status role="status">${activeInstaller.dataUseConsent === true ? 'Price sharing is on.' : 'Price sharing is off. Your pricing history stays in your account.'}</p><button class="button-secondary" type="submit">Save sharing preference</button></form>
    </section>
    <section class="account-kyc">
      <div class="settings-section-heading"><div><h3>Optional identity verification</h3><p>${inPerson ? 'A reviewer checks your original ID in person. Sunwise saves the review result.' : 'Email and phone verification are enough to use the platform. Government ID verification is optional for beginners and may be required for premium features later.'}</p></div></div>
      ${verificationSummary}
      ${kycPanel}
      ${intakePaused && !inPerson ? '<div class="kyc-empty" role="status">Identity checks are not open yet.</div>' : ''}
      ${isKycReviewer
        ? '<div class="kyc-role-notice"><strong>Platform reviewer account</strong><p>This account reviews other installers. Open the queue to see who has requested a review.</p><button type="button" class="button-secondary" data-action="open-kyc-review">Open review queue</button></div>'
        : inPerson ? inPersonInstructions
          : submissionEnabled
? `<form id="kyc-form" class="kyc-upload-form"><div class="form-grid"><label class="form-field full"><span>Document type</span><select name="documentType" required><option value="">Choose an ID type</option><option>National ID (NIN)</option><option>International passport</option><option>Driver's licence</option><option>Voter's card</option><option>Business registration (CAC)</option></select></label><label class="form-field"><span>Front or photo page</span><input type="file" name="front" accept="image/jpeg,image/png,application/pdf" required><small class="auth-hint">PDF, JPEG or PNG · max 4 MB</small></label><label class="form-field"><span>Back (if applicable)</span><input type="file" name="back" accept="image/jpeg,image/png,application/pdf"><small class="auth-hint">Optional · max 4 MB</small></label></div>${privacyUrl ? `<p class="auth-hint"><a href="${esc(privacyUrl)}" target="_blank" rel="noopener noreferrer">Read the privacy notice before submitting your ID</a></p>` : ''}<label class="kyc-consent"><input type="checkbox" name="consent" required><span>I confirm this document is accurate and consent to its use only for optional installer identity verification. I understand an authorized reviewer will assess my submission. ID verification may be required for premium features later.</span></label><button class="button-primary" type="submit">${kyc ? 'Replace submitted ID' : 'Submit ID for review'}</button></form>`
          : intakePaused || kycLoadFailed ? '' : '<div class="kyc-prerequisite-notice"><strong>Complete verification prerequisites</strong><p>Verify your email and business phone, then complete your installer name, business name, and business address before you can submit an ID.</p></div>'}
      ${inPerson || intakePaused || kycLoadFailed ? '' : `<details class="kyc-privacy-details"><summary>How we protect your documents</summary><p>Files are encrypted before storage, are not exposed in customer links, and are reviewed manually. Active copies are removed after the configured retention period; encrypted backups may retain copies until their own expiry.</p></details>`}
    </section>
    ${isKycReviewer || kycLoadFailed ? '' : '<section class="settings-section account-delete-section"><div class="settings-section-heading"><div><h3>Delete installer account</h3><p>Permanently remove your account and workspace data, including projects, quotes, invoices, inventory, saved identity documents, and uploaded project media.</p><small class="auth-hint">This cannot be undone. Encrypted backups may retain copies until they expire.</small></div></div><button type="button" class="button-danger" data-action="delete-account">Delete account</button></section>'}`;
  showModal('Account settings', 'Manage your personal and business details, then review verification status.', body, '<span class="modal-save-hint" role="status">Profile details save automatically.</span><button class="button-primary" data-action="close-modal">Done</button>', true);
  const allowedDraftFields = ['email', 'phone', 'name', 'businessName', 'serviceArea', 'address'];
  if (profileDraft && allowedDraftFields.includes(profileDraft.field) && typeof profileDraft.value === 'string') {
    const form = document.getElementById('installer-profile-form');
    const field = form?.elements.namedItem(profileDraft.field);
    if (field) {
      if (['email', 'phone'].includes(profileDraft.field) && contacts[`${profileDraft.field}Verified`]) {
        document.querySelector(`[data-action="edit-verified-contact"][data-kind="${profileDraft.field}"]`)?.click();
      }
      if (!field.disabled) {
        field.value = profileDraft.value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.focus();
        field.scrollIntoView({ block: 'center', behavior: 'smooth' });
        if (['email', 'phone'].includes(profileDraft.field)) {
          field.closest('.contact-field')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      } else toast('Verified installer and business details are locked. Contact Sunwise support to request a correction.', true);
    }
  }
};

let profileAutosaveTimer = null;
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action="request-in-person-kyc"]');
  if (!button || button.disabled) return;
  button.disabled = true;
  const finish = SunwiseFeedback.beginButton(button, 'Requesting ID check…');
  try {
    const response = await fetch('/api/account/kyc/request', { method: 'POST', credentials: 'same-origin' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not request an in-person identity check.');
    if (button.isConnected) await window.openAccountSettings();
    toast(result.status === 'Verified' ? 'Your identity is already verified.' : 'In-person identity check requested.');
  } catch (error) {
    toast(error.message || 'Could not request an in-person identity check.', true);
  } finally {
    finish();
    button.disabled = false;
  }
});
document.addEventListener('click', async event => {
  const createButton = event.target.closest('[data-action="create-referral-link"]');
  if (createButton) {
    createButton.disabled = true;
    const finish = SunwiseFeedback.beginButton(createButton, 'Creating link…');
    try {
      const response = await fetch('/api/account/referrals', { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.link) throw new Error(result.error || 'Could not create your invite link.');
      const content = document.querySelector('[data-referral-content]');
      if (content) content.innerHTML = `<label class="form-field"><span>Your invite link</span><input id="referral-link" type="url" readonly value="${esc(result.link)}"></label><div class="referral-actions"><button type="button" class="button-secondary" data-action="copy-referral-link">Copy invite link</button><small class="auth-hint">0 of 0 referrals have earned the reward.</small></div>`;
      toast('Your invite link is ready.');
    } catch (error) {
      toast(error.message || 'Could not create your invite link.', true);
    } finally { finish(); }
    return;
  }
  const copyButton = event.target.closest('[data-action="copy-referral-link"]');
  if (!copyButton) return;
  const input = document.querySelector('#referral-link');
  if (!input?.value) return;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(input.value);
    else {
      input.focus(); input.select();
      if (!document.execCommand('copy')) throw new Error('Copy is unavailable. Select the invite link and copy it.');
    }
    toast('Invite link copied.');
  } catch (error) {
    input.focus(); input.select();
    toast(error.message || 'Select and copy your invite link.', true);
  }
});
document.addEventListener('submit', async event => {
  if (event.target.id !== 'price-data-consent-form') return;
  event.preventDefault();
  const form = event.target, checkbox = form.elements.enabled, button = form.querySelector('button[type="submit"]');
  if (!checkbox || !button) return;
  button.disabled = true;
  const finish = SunwiseFeedback.beginButton(button, 'Saving preference…');
  try {
    const response = await fetch('/api/account/data-use-consent', {
      method: 'PUT', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: checkbox.checked })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save your price-sharing preference.');
    activeInstaller = { ...activeInstaller, dataUseConsent: result.dataUseConsent, dataUseConsentVersion: result.dataUseConsentVersion, dataUseConsentAt: result.dataUseConsentAt };
    const status = form.querySelector('[data-price-consent-status]');
    if (status) status.textContent = result.dataUseConsent ? 'Price sharing is on. You can turn it off here at any time.' : 'Price sharing is off. Your pricing history stays in your account.';
    toast(result.dataUseConsent ? 'Price-sharing preference saved.' : 'Price-sharing turned off.');
  } catch (error) {
    const status = form.querySelector('[data-price-consent-status]');
    if (status) status.textContent = error.message || 'Could not save your price-sharing preference.';
    toast(error.message || 'Could not save your price-sharing preference.', true);
  } finally { finish(); button.disabled = false; }
});

document.addEventListener('submit', async event => {
  if (event.target.id !== 'public-installer-profile-form') return;
  event.preventDefault();
  const form = event.target, checkbox = form.elements.enabled, button = form.querySelector('button[type="submit"]');
  if (!checkbox || !button) return;
  button.disabled = true;
  const finish = SunwiseFeedback.beginButton(button, 'Saving visibility…');
  try {
    const response = await fetch('/api/account/public-profile', {
      method: 'PUT', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: checkbox.checked })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not update your public profile.');
    activeInstaller = { ...activeInstaller, showPublicProfile: result.showPublicProfile, publicProfileSlug: result.slug };
    const status = form.querySelector('[data-public-profile-status]');
    if (status) status.textContent = result.showPublicProfile ? 'Your profile is public.' : 'Your profile is private.';
    const row = form.querySelector('[data-public-profile-link-row]');
    const link = form.querySelector('[data-public-profile-link]');
    if (row && link && result.url) { link.href = result.url; row.hidden = !result.showPublicProfile; }
    else if (row) row.hidden = true;
    toast(result.showPublicProfile ? 'Public profile enabled.' : 'Public profile hidden.');
  } catch (error) {
    checkbox.checked = activeInstaller?.showPublicProfile === true;
    const status = form.querySelector('[data-public-profile-status]');
    if (status) status.textContent = error.message || 'Could not update your public profile.';
    toast(error.message || 'Could not update your public profile.', true);
  } finally { finish(); button.disabled = false; }
});

let profileSaveQueue = Promise.resolve();
let profileDraftRevision = 0;
let businessDetailsLocked = false;
  const businessDetailFieldNames = ['businessName', 'registrationNumber', 'city', 'stateCode', 'serviceArea', 'address'];
const identityFieldNames = ['name', ...businessDetailFieldNames];
function setProfileIdentityLock(locked) {
  businessDetailsLocked = locked;
  const form = document.getElementById('installer-profile-form');
  for (const name of identityFieldNames) {
    const field = form?.elements.namedItem(name);
    if (field) field.disabled = locked;
  }
  const notes = document.querySelectorAll('[data-profile-identity-lock-note]');
  for (const note of notes) note.hidden = !locked;
  const saveStatus = document.querySelector('[data-profile-save-status]');
  if (saveStatus && locked) saveStatus.textContent = 'Verified business details are locked.';
}
function profileDraftFromForm(form) {
  const verifiedPhone = activeInstaller?.contactVerification?.phoneVerified ? String(activeInstaller.businessProfile?.phone || '') : null;
  return {
    name: String(form.elements.name?.value || '').trim(),
    businessName: String(form.elements.businessName?.value || '').trim(),
    registrationNumber: String(form.elements.registrationNumber?.value || '').trim(),
    city: String(form.elements.city?.value || '').trim(),
    stateCode: String(form.elements.stateCode?.value || '').trim(),
    // Keep the active verified number in the profile until the replacement OTP succeeds.
    phone: verifiedPhone ?? String(form.elements.phone?.value || '').trim(),
    address: String(form.elements.address?.value || '').trim(),
    serviceArea: String(form.elements.serviceArea?.value || '').trim()
  };
}
function profileDraftMatchesAccount(draft) {
  const profile = activeInstaller?.businessProfile || {};
  const comparablePhone = value => String(value || '').replace(/[^\d+]/g, '');
  return draft.name === String(activeInstaller?.name || '').trim()
    && draft.businessName === String(profile.businessName || '').trim()
    && draft.registrationNumber === String(profile.registrationNumber || activeInstaller?.registrationNumber || '').trim()
    && draft.city === String(profile.city || '').trim()
    && draft.stateCode === String(profile.stateCode || '').trim()
    && comparablePhone(draft.phone) === comparablePhone(profile.phone)
    && draft.address === String(profile.address || '').trim()
    && draft.serviceArea === String(profile.serviceArea || '').trim();
}
function setProfileSaveStatus(message, state) {
  const status = document.querySelector('[data-profile-save-status]');
  if (!status) return;
  SunwiseFeedback.setStatus(status, message, state);
  status.classList.toggle('is-error', state === 'failure');
}
window.saveInstallerProfileDraft = function saveInstallerProfileDraft(form) {
  if (profileAutosaveTimer) clearTimeout(profileAutosaveTimer);
  profileAutosaveTimer = null;
  const draft = profileDraftFromForm(form);
  const revision = profileDraftRevision;
  profileSaveQueue = profileSaveQueue.catch(() => {}).then(async () => {
    if (draft.name.length < 2) throw new Error('Enter your installer name before saving your business profile.');
    if (profileDraftMatchesAccount(draft)) {
      if (revision === profileDraftRevision) setProfileSaveStatus('Saved automatically.');
      return activeInstaller;
    }
    setProfileSaveStatus('Saving profile…', 'progress');
    const response = await fetch('/api/account/profile', {
      method: 'PUT', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save your profile.');
    activeInstaller = { ...activeInstaller, ...result };
    const detailsBadge = document.querySelector('.verification-checklist span:nth-child(3) .verification-badge');
    const complete = !!result.contactVerification?.profileComplete;
    if (detailsBadge) {
      detailsBadge.textContent = complete ? 'Complete' : 'Details needed';
      detailsBadge.classList.toggle('is-verified', complete);
      detailsBadge.classList.toggle('is-pending', !complete);
    }
    if (revision === profileDraftRevision) setProfileSaveStatus('Saved automatically.', 'success');
    return activeInstaller;
  }).catch(error => {
    setProfileSaveStatus(error.message || 'Could not save your profile.', 'failure');
    throw error;
  });
  return profileSaveQueue;
};

document.addEventListener('input', event => {
  const field = event.target;
  if (field?.form?.id !== 'installer-profile-form' || !['name', 'businessName', 'registrationNumber', 'city', 'stateCode', 'phone', 'address', 'serviceArea'].includes(field.name)) return;
  if (identityFieldNames.includes(field.name) && businessDetailsLocked) return;
  profileDraftRevision++;
  setProfileSaveStatus('Unsaved changes. Saving automatically…');
  if (profileAutosaveTimer) clearTimeout(profileAutosaveTimer);
  const form = field.form;
  profileAutosaveTimer = setTimeout(() => window.saveInstallerProfileDraft(form).catch(() => {}), 700);
});

document.addEventListener('change', event => {
  const field = event.target;
  if (field?.form?.id === 'installer-profile-form' && ['name', 'businessName', 'registrationNumber', 'city', 'stateCode', 'phone', 'address', 'serviceArea'].includes(field.name)
    && !(identityFieldNames.includes(field.name) && businessDetailsLocked)) {
    window.saveInstallerProfileDraft(field.form).catch(() => {});
  }
});

document.addEventListener('click', event => {
  if (!event.target.closest('#modal-root [data-action="close-modal"]')) return;
  const form = document.getElementById('installer-profile-form');
  if (form) window.saveInstallerProfileDraft(form).catch(() => {});
}, true);

document.addEventListener('input', event => {
  const field = event.target;
  if (field?.form?.id !== 'installer-profile-form' || !['email', 'phone'].includes(field.name)) return;
  const kind = field.name === 'email' ? 'email' : 'phone';
  const previousValue = kind === 'email' ? activeInstaller?.email : activeInstaller?.businessProfile?.phone;
  const verified = !!activeInstaller?.contactVerification?.[`${kind}Verified`];
  const changed = String(field.value).trim().toLowerCase() !== String(previousValue || '').trim().toLowerCase();
  const sendButton = document.querySelector(`.contact-code-send[data-kind="${kind}"]`);
  const editing = document.querySelector(`[data-action="edit-verified-contact"][data-kind="${kind}"]`)?.dataset.editing === 'true';
  if (sendButton && verified) sendButton.hidden = !editing || !changed;
  if (!changed) return;
  const status = document.querySelector(kind === 'email' ? '[data-email-status]' : '[data-phone-status]');
  status?.replaceChildren(document.createTextNode(kind === 'email' ? 'Your current verified email stays active until you confirm this new address.' : 'Your current verified number stays active until you confirm this new number.'));
});

document.addEventListener('click', event => {
  const action = event.target.closest('[data-action="edit-verified-contact"]');
  if (!action) return;
  const kind = action.dataset.kind;
  const field = document.querySelector(kind === 'email' ? '#profile-account-email' : '#profile-business-phone');
  const sendButton = document.querySelector(`.contact-code-send[data-kind="${kind}"]`);
  const status = document.querySelector(kind === 'email' ? '[data-email-status]' : '[data-phone-status]');
  if (!field || !activeInstaller?.contactVerification?.[`${kind}Verified`]) return;
  if (action.dataset.editing === 'true') {
    field.value = kind === 'email' ? activeInstaller.email : activeInstaller.businessProfile?.phone || '';
    field.disabled = true;
    action.dataset.editing = 'false';
    action.textContent = kind === 'email' ? 'Change email' : 'Change phone';
    if (sendButton) sendButton.hidden = true;
    const codeEntry = document.querySelector(`[data-contact-code="${kind}"]`);
    if (codeEntry) {
      codeEntry.hidden = true;
      const codeField = codeEntry.querySelector('input');
      if (codeField) codeField.value = '';
    }
    status?.replaceChildren(document.createTextNode(kind === 'email' ? 'This email is verified.' : 'This business number is verified and ready for installer KYC.'));
    return;
  }
  field.disabled = false;
  action.dataset.editing = 'true';
  action.textContent = 'Cancel change';
  if (sendButton) sendButton.hidden = true;
  status?.replaceChildren(document.createTextNode(kind === 'email' ? 'Enter the new address. Your current verified email remains active until the new one is confirmed.' : 'Enter the new number. Your current verified number remains active until the new one is confirmed.'));
  field.focus();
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
    const field = document.querySelector(kind === 'email' ? '#profile-account-email' : '#profile-business-phone');
    const editButton = document.querySelector(`[data-action="edit-verified-contact"][data-kind="${kind}"]`);
    if (field) field.disabled = true;
    if (kind === 'phone') setProfileIdentityLock(true);
    if (editButton) {
      editButton.hidden = false;
      editButton.dataset.editing = 'false';
      editButton.textContent = kind === 'email' ? 'Change email' : 'Change phone';
    }
    if (sendButton) sendButton.hidden = true;
    if (codeEntry) codeEntry.hidden = true;
    observer.disconnect();
  });
  observer.observe(status, { childList: true, characterData: true, subtree: true });
  setTimeout(() => observer.disconnect(), 10000);
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'invoice-payment-settings-form') return;
  event.preventDefault();
  const button = form.querySelector('button[type=submit]');
  if (button.disabled) return;
  const status = form.querySelector('[data-invoice-payment-status]');
  button.disabled = true;
  status.textContent = 'Saving bank details…';
  try {
    const response = await fetch('/api/account/invoice-payment-details', {
      method: 'PUT', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save bank details.');
    const invoicePaymentDetails = result.businessProfile.invoicePaymentDetails;
    activeInstaller = {
      ...activeInstaller,
      businessProfile: { ...activeInstaller.businessProfile, invoicePaymentDetails }
    };
    status.textContent = invoicePaymentDetails ? 'Bank details saved.' : 'Bank details removed.';
  } catch (error) {
    status.textContent = error.message || 'Could not save bank details.';
  } finally {
    button.disabled = false;
  }
});
