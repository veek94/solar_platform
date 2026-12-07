const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');
const nodemailer = require('nodemailer');
const { encodeStore, decodeStore, loadEncryptionKey } = require('./store-crypto');

const root = __dirname;
const scrypt = promisify(crypto.scrypt);
const port = Number(process.env.PORT) || 4173;
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const production = process.env.NODE_ENV === 'production';
const trustProxy = process.env.TRUST_PROXY === 'true';
const configuredOrigin = process.env.PUBLIC_ORIGIN || '';
let publicOrigin = configuredOrigin;
const encryptionKey = loadEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
const storageBackend = process.env.STORAGE_BACKEND || (production ? 'postgres' : 'file');
const databaseUrl = process.env.DATABASE_URL || '';
const databaseSchema = process.env.DATABASE_SCHEMA || 'public';
const smtpHost = (process.env.SMTP_HOST || '').trim();
const smtpPort = Number(process.env.SMTP_PORT || 587);
const smtpSecure = process.env.SMTP_SECURE === 'true';
const smtpUser = process.env.SMTP_USER || '';
const smtpPass = process.env.SMTP_PASS || '';
const smtpFrom = (process.env.SMTP_FROM || '').trim();
const passwordResetMailer = smtpHost && Number.isInteger(smtpPort) && smtpPort > 0 && smtpPort <= 65535
  && smtpFrom && !/[\r\n]/.test(smtpHost + smtpFrom + smtpUser)
  && (!!smtpUser === !!smtpPass)
  ? nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      ...(production && !smtpSecure ? { requireTLS: true } : {}),
      ...(smtpUser ? { auth: { user: smtpUser, pass: smtpPass } } : {}),
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
      tls: { minVersion: 'TLSv1.2' }
    })
  : null;
const kycRetentionSetting = process.env.KYC_RETENTION_DAYS || '';
const kycRetentionDays = /^\d{1,5}$/.test(kycRetentionSetting) && Number(kycRetentionSetting) >= 1 && Number(kycRetentionSetting) <= 36500
  ? Number(kycRetentionSetting)
  : 0;
const customerLinkDuration = 30 * 24 * 60 * 60 * 1000;
if (!['file', 'postgres'].includes(storageBackend)) throw new Error('STORAGE_BACKEND must be either file or postgres.');
if (production) {
  let originUrl;
  try { originUrl = new URL(configuredOrigin); } catch {}
  if (!originUrl || originUrl.protocol !== 'https:' || originUrl.username || originUrl.password || !['', '/'].includes(originUrl.pathname) || originUrl.search || originUrl.hash) {
    throw new Error('Production PUBLIC_ORIGIN must be an HTTPS origin without a path, query, or fragment.');
  }
  publicOrigin = originUrl.origin;
  if (!encryptionKey) throw new Error('Production startup requires a 32-byte DATA_ENCRYPTION_KEY.');
}
if (storageBackend === 'postgres' && (!databaseUrl || !encryptionKey)) throw new Error('PostgreSQL storage requires DATABASE_URL and DATA_ENCRYPTION_KEY.');
if (production && storageBackend === 'file' && !process.env.DATA_DIR) throw new Error('Production file storage requires a persistent DATA_DIR volume. Prefer PostgreSQL for production.');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};
const publicFiles = new Set(['landing.html', 'landing.js', 'index.html', 'styles.css', 'app.js', 'startup.js', 'dashboard-greeting.js', 'catalog-restore.js', 'manifest.webmanifest', 'sunwise-icon.svg', 'service-worker.js', 'robots.txt']);
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data');
const storeFile = path.join(dataDir, 'store.json');
const sessionDuration = 7 * 24 * 60 * 60 * 1000;
const maxSessionsPerInstaller = 20;
let storeQueue = Promise.resolve();
const { PostgresStore } = require('./postgres-store');
const postgresStore = storageBackend === 'postgres' ? new PostgresStore({
  databaseUrl,
  key: encryptionKey,
  production,
  schema: databaseSchema,
  caFile: process.env.DATABASE_CA_FILE || '',
  tlsMode: process.env.DATABASE_SSL_MODE || 'verify-full'
}) : null;
const loginFailures = new Map();
const registrationAttempts = new Map();
const passwordChangeFailures = new Map();
const passwordResetRequests = new Map();
const passwordResetEmails = new Map();
const passwordResetCompletions = new Map();
const customerRate = new Map();
const kycSubmissionRate = new Map();
function setBounded(map, key, value, limit = 10000) {
  if (!map.has(key) && map.size >= limit) map.delete(map.keys().next().value);
  map.set(key, value);
}
function takeRateLimit(map, key, limit, windowMs) {
  const now = Date.now();
  const record = map.get(key) || { count: 0, start: now };
  if (now - record.start > windowMs) { record.count = 0; record.start = now; }
  if (record.count >= limit) { setBounded(map, key, record); return false; }
  record.count++;
  setBounded(map, key, record);
  return true;
}
function requestIp(req) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(value => value.trim()).filter(Boolean);
    if (forwarded.length) return forwarded[forwarded.length - 1];
  }
  return req.socket.remoteAddress || 'local';
}
function pruneRateLimits() {
  const now = Date.now();
  for (const [key, record] of loginFailures) if (now - record.start > 15 * 60 * 1000) loginFailures.delete(key);
  for (const [key, record] of registrationAttempts) if (now - record.start > 15 * 60 * 1000) registrationAttempts.delete(key);
  for (const [key, record] of passwordChangeFailures) if (now - record.start > 15 * 60 * 1000) passwordChangeFailures.delete(key);
  for (const [key, record] of passwordResetRequests) if (now - record.start > 15 * 60 * 1000) passwordResetRequests.delete(key);
  for (const [key, record] of passwordResetEmails) if (now - record.start > 60 * 60 * 1000) passwordResetEmails.delete(key);
  for (const [key, record] of passwordResetCompletions) if (now - record.start > 60 * 60 * 1000) passwordResetCompletions.delete(key);
  for (const [key, record] of customerRate) if (now - record.start > 60 * 60 * 1000) customerRate.delete(key);
  for (const [key, record] of kycSubmissionRate) if (now - record.start > 60 * 60 * 1000) kycSubmissionRate.delete(key);
}
const rateLimitCleanup = setInterval(pruneRateLimits, 5 * 60 * 1000);
rateLimitCleanup.unref();
if (storageBackend === 'file') {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(storeFile)) fs.writeFileSync(storeFile, encodeStore({ installers: [], sessions: [] }, encryptionKey), { mode: 0o600 });
}

function json(res, status, value, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders });
  res.end(JSON.stringify(value));
}
let jsonLdHashes;
function inlineJsonLdHashes() {
  if (jsonLdHashes) return jsonLdHashes;
  jsonLdHashes = ['index.html', 'landing.html'].flatMap(file => {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(([, jsonLd]) => `'sha256-${crypto.createHash('sha256').update(jsonLd, 'utf8').digest('base64')}'`);
  }).join(' ');
  return jsonLdHashes;
}
function readFileStore() {
  let data;
  try { data = decodeStore(fs.readFileSync(storeFile, 'utf8'), encryptionKey, { requireEncryption: production }); }
  catch (error) { throw new Error(`Could not read workspace data at ${storeFile}: ${error.message}`); }
  if (!data || !Array.isArray(data.installers) || !Array.isArray(data.sessions)) throw new Error(`Workspace data at ${storeFile} has an invalid structure.`);
  return data;
}
async function readStore() { return postgresStore ? postgresStore.read() : readFileStore(); }
async function initializeStore() {
  if (postgresStore) return postgresStore.initialize();
  readFileStore();
}
function removeExpiredKyc(data, now = Date.now()) {
  let removed = 0;
  for (const installer of data.installers) {
    const submission = installer.kyc;
    if (!submission || typeof submission !== 'object') continue;
    const submittedAt = Date.parse(submission.submittedAt || '');
    if (!Number.isFinite(submittedAt)) {
      delete installer.kyc;
      removed++;
      continue;
    }
    const policyExpiry = submittedAt + kycRetentionDays * 24 * 60 * 60 * 1000;
    const storedExpiry = Date.parse(submission.expiresAt || '');
    const expiresAt = Number.isFinite(storedExpiry) ? Math.min(storedExpiry, policyExpiry) : policyExpiry;
    if (expiresAt <= now) { delete installer.kyc; removed++; }
    else if (!Number.isFinite(storedExpiry) || storedExpiry !== expiresAt) submission.expiresAt = new Date(expiresAt).toISOString();
  }
  return removed;
}
function updateStore(update) {
  if (postgresStore) return postgresStore.update(data => {
    if (kycRetentionDays) removeExpiredKyc(data);
    return update(data);
  });
  const work = storeQueue.then(() => {
    const data = readFileStore();
    if (kycRetentionDays) removeExpiredKyc(data);
    const result = update(data);
    const temporary = `${storeFile}.${crypto.randomUUID()}.tmp`;
    const day = new Date().toISOString().slice(0, 10);
    const backup = `${storeFile}.${day}.bak`;
    if (fs.existsSync(storeFile) && !fs.existsSync(backup)) { fs.copyFileSync(storeFile, backup, fs.constants.COPYFILE_EXCL); fs.chmodSync(backup, 0o600); }
    let descriptor;
    try {
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, encodeStore(data, encryptionKey));
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor);
      descriptor = undefined;
      fs.renameSync(temporary, storeFile);
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
    }
    const backups = fs.readdirSync(dataDir).filter(name => /^store\.json\.\d{4}-\d{2}-\d{2}\.bak$/.test(name)).sort().reverse();
    for (const oldBackup of backups.slice(30)) { try { fs.unlinkSync(path.join(dataDir, oldBackup)); } catch {} }
    return result;
  });
  storeQueue = work.catch(() => {});
  return work;
}
async function cleanupExpiredKyc() {
  if (!kycRetentionDays) return 0;
  return updateStore(data => removeExpiredKyc(data));
}
const kycRetentionCleanup = production && kycRetentionDays
  ? setInterval(() => {
      cleanupExpiredKyc().catch(() => console.error('KYC retention cleanup failed.'));
    }, 24 * 60 * 60 * 1000)
  : null;
kycRetentionCleanup?.unref();
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function encryptKycDocument(installerId, slot, value) {
  if (!encryptionKey) throw Object.assign(new Error('Government ID uploads require encrypted production storage. Set DATA_ENCRYPTION_KEY before uploading.'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  cipher.setAAD(Buffer.from(`sunwise-kyc-v1:${installerId}:${slot}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: encrypted.toString('base64') };
}
function validateKycDocument(document, slot) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) return { error: `Choose the ${slot} document.` };
  const name = path.basename(String(document.name || '')).replace(/[\u0000-\u001f]/g, '').slice(0, 100);
  const contentType = String(document.type || '').toLowerCase();
  const encoded = String(document.data || '');
  if (!name || encoded.length < 8 || encoded.length > 5_600_000 || encoded.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return { error: `The ${slot} document is invalid or larger than 4 MB.` };
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return { error: `The ${slot} document must be 4 MB or smaller.` };
  const pdf = contentType === 'application/pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-';
  const jpeg = contentType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = contentType === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!pdf && !jpeg && !png) return { error: `The ${slot} document must be a valid PDF, JPEG, or PNG file.` };
  return { name, contentType, bytes };
}
function setSessionCookie(token, secure = production) { return `sunwise_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(sessionDuration / 1000)}${secure ? '; Secure' : ''}`; }
function cookieValue(req, name) {
  const item = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : '';
}
async function requestJson(req, maxBytes = 2_000_000) {
  let content = '', length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maxBytes) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    content += chunk.toString('utf8');
  }
  try {
    const value = JSON.parse(content || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('JSON body must be an object.');
    return value;
  }
  catch { throw Object.assign(new Error('Invalid JSON body.'), { status: 400 }); }
}
function safeWorkspace(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Array.isArray(value.projects) && Array.isArray(value.catalog) && Array.isArray(value.invoices)
    && (value.customCategories === undefined || (Array.isArray(value.customCategories) && value.customCategories.length <= 50 && value.customCategories.every(category => typeof category === 'string' && category.trim().length >= 2 && category.trim().length <= 50 && !/[<>\u0000-\u001f]/.test(category))))
    && Buffer.byteLength(JSON.stringify(value)) <= 1_500_000;
}
async function installerFor(req) {
  const token = cookieValue(req, 'sunwise_session');
  if (!token) return null;
  const data = await readStore();
  const session = data.sessions.find(x => x.hash === sha256(token) && x.expires > Date.now());
  if (!session) return null;
  return data.installers.find(x => x.id === session.installerId) || null;
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return !production || ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  try {
    const expected = publicOrigin ? new URL(publicOrigin).origin : `${req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
    return new URL(origin).origin === expected;
  }
  catch { return false; }
}
function tokenPair(installerId) {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, session: { hash: sha256(token), installerId, expires: Date.now() + sessionDuration } };
}
function addSession(data, session) {
  const now = Date.now();
  data.sessions = data.sessions.filter(existing => existing.expires > now);
  const retained = data.sessions
    .filter(existing => existing.installerId === session.installerId)
    .slice(-(maxSessionsPerInstaller - 1));
  const retainedHashes = new Set(retained.map(existing => existing.hash));
  data.sessions = data.sessions.filter(existing => existing.installerId !== session.installerId || retainedHashes.has(existing.hash));
  data.sessions.push(session);
}
function customerAccessExpiresAt(access) {
  if (!access) return 0;
  const explicit = access.expiresAt == null ? NaN : Number(access.expiresAt);
  if (Number.isFinite(explicit)) return explicit;
  const created = Date.parse(access.createdAt || '');
  return Number.isFinite(created) ? created + customerLinkDuration : 0;
}
function locateCustomerProject(data, token) {
  const candidate = sha256(token);
  for (const installer of data.installers) {
    for (const project of installer.workspace?.projects || []) {
      const access = project.customerAccess;
      if (access && access.tokenHash === candidate && !access.revokedAt && customerAccessExpiresAt(access) > Date.now()) return { installer, project };
    }
  }
  return null;
}
function customerRateAllowed(req, token) {
  const key = `${requestIp(req)}:${sha256(token).slice(0, 12)}`;
  const now = Date.now(), record = customerRate.get(key) || { count: 0, start: now };
  if (now - record.start > 60 * 60 * 1000) { record.count = 0; record.start = now; }
  record.count++;
  setBounded(customerRate, key, record);
  return record.count <= 40;
}
function customerProduct(project, item, catalog) {
  const product = catalog.find(x => x.id === item.catalogId) || catalog.find(x => `${x.brand} ${x.name}` === item.label || item.label.startsWith(`${x.brand} ${x.name}`));
  return { label: item.label, qty: item.qty, price: item.price, category: item.category || product?.category || 'Custom', warrantyYears: item.warrantyYears ?? product?.warrantyYears ?? null };
}
function customerView(installer, project) {
  const catalog = installer.workspace.catalog || [];
  const publicItems = items => (items || []).map(item => customerProduct(project, item, catalog));
  const invoices = (installer.workspace.invoices || []).filter(i => i.projectId === project.id && !i.replacedBy && i.status !== 'Revised').map(i => ({
    id:i.id, stage:i.stage || 'Project invoice', amount:i.amount, paid:i.paid, due:i.due, status:i.status,
    items:publicItems(i.items), appliances:i.appliances || project.appliances || [], design:i.design || project.design,
    surveyMode:i.surveyMode || project.surveyMode || 'appliances', aggregateLoad:i.aggregateLoad || project.aggregateLoad || null,
    pendingRevision:i.pendingRevision ? { revision:i.pendingRevision.revision, stage:i.pendingRevision.stage, amount:i.pendingRevision.amount, due:i.pendingRevision.due, status:i.pendingRevision.status, items:publicItems(i.pendingRevision.items) } : null
  }));
  return { project:{id:project.id,name:project.name,customer:project.customer,city:project.city,state:project.state,address:project.address,status:project.status,validity:project.validity || '14 days',design:project.design,appliances:project.appliances || [],surveyMode:project.surveyMode || 'appliances',aggregateLoad:project.aggregateLoad || null,items:publicItems(project.items),budgetOffers:(project.budgetOffers||[]).map(o=>({id:o.id,title:o.title,amount:o.amount,description:o.description})),customerRequest:project.customerRequest?{status:project.customerRequest.status,message:project.customerRequest.message,budget:project.customerRequest.budget,selectedOfferId:project.customerRequest.selectedOfferId,selectedOfferTitle:project.customerRequest.selectedOfferTitle,selectedOfferAmount:project.customerRequest.selectedOfferAmount}:null,messages:(project.customerMessages || []).map(m=>({from:m.from,message:m.message,createdAt:m.createdAt}))},invoices };
}
function queuePasswordResetEmail(req, email, token, tokenHash, installerId) {
  const requestProtocol = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const origin = publicOrigin || `${requestProtocol}://${req.headers.host}`;
  const resetUrl = new URL('/', origin);
  resetUrl.searchParams.set('reset', token);
  setImmediate(() => {
    passwordResetMailer.sendMail({
      from: smtpFrom,
      to: email,
      subject: 'Reset your Sunwise password',
      text: `Use this one-time link to reset your Sunwise installer password. It expires in 60 minutes.\n\n${resetUrl.toString()}\n\nIf you did not request a reset, ignore this message.`
    }).catch(async () => {
      try {
        await updateStore(data => {
          const installer = data.installers.find(item => item.id === installerId);
          if (installer?.passwordReset?.hash === tokenHash) delete installer.passwordReset;
        });
      } catch {}
      console.error('Password reset email delivery failed.');
    });
  });
}
async function handleApi(req, res) {
  if (!originAllowed(req)) return json(res, 403, { error: 'Origin rejected.' });
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const method = req.method;
  try {
    if (method === 'POST' && pathname === '/api/register') {
      const ip = requestIp(req);
      const now = Date.now();
      const record = registrationAttempts.get(ip) || { count: 0, start: now };
      if (now - record.start > 15 * 60 * 1000) { record.count = 0; record.start = now; }
      if (record.count >= 8) return json(res, 429, { error: 'Too many account creation attempts. Try again in 15 minutes.' });
      record.count++;
      setBounded(registrationAttempts, ip, record);
      const body = await requestJson(req, 20000);
      const name = String(body.name || '').trim().slice(0, 100);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
      const password = String(body.password || '');
      if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || password.length > 256) return json(res, 400, { error: 'Enter your name, a valid email, and a password of at least 12 characters.' });
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scrypt(password, salt, 64)).toString('hex');
      const result = await updateStore(data => {
        if (data.installers.some(x => x.email === email)) return { error: 'An account with this email already exists.' };
        const installer = { id: crypto.randomUUID(), name, email, salt, passwordHash, businessProfile: {}, version: 1, workspace: { projects: [], catalog: [], invoices: [], customCategories: [] }, createdAt: new Date().toISOString() };
        const pair = tokenPair(installer.id);
        data.installers.push(installer);
        addSession(data, pair.session);
        return { installer: { id: installer.id, name, email, businessProfile: installer.businessProfile, version: installer.version, workspace: installer.workspace }, cookie: setSessionCookie(pair.token, production || !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https') };
      });
      if (result.error) return json(res, 409, { error: result.error });
      return json(res, 201, { installer: result.installer }, { 'Set-Cookie': result.cookie });
    }
    if (method === 'POST' && pathname === '/api/password-reset/request') {
      if (!passwordResetMailer) return json(res, 503, { error: 'Password recovery is not configured. Contact your workspace administrator.' });
      const ip = requestIp(req);
      if (!takeRateLimit(passwordResetRequests, ip, 12, 15 * 60 * 1000)) return json(res, 429, { error: 'Too many recovery requests. Try again later.' });
      const body = await requestJson(req, 12000);
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json(res, 400, { error: 'Enter a valid account email address.' });
      const genericMessage = 'If an account exists for that address, a password reset link will be sent.';
      if (!takeRateLimit(passwordResetEmails, sha256(email), 4, 60 * 60 * 1000)) return json(res, 202, { message: genericMessage });
      const data = await readStore();
      const installer = data.installers.find(item => item.email === email);
      if (installer) {
        const token = crypto.randomBytes(32).toString('base64url');
        const tokenHash = sha256(token);
        const saved = await updateStore(state => {
          const target = state.installers.find(item => item.id === installer.id && item.email === email);
          if (!target) return false;
          target.passwordReset = { hash: tokenHash, expiresAt: Date.now() + 60 * 60 * 1000 };
          return true;
        });
        if (saved) queuePasswordResetEmail(req, email, token, tokenHash, installer.id);
      }
      return json(res, 202, { message: genericMessage });
    }
    if (method === 'POST' && pathname === '/api/password-reset/complete') {
      const ip = requestIp(req);
      if (!takeRateLimit(passwordResetCompletions, ip, 12, 60 * 60 * 1000)) return json(res, 429, { error: 'Too many reset attempts. Try again later.' });
      const body = await requestJson(req, 12000);
      const email = String(body.email || '').trim().toLowerCase();
      const token = String(body.token || '');
      const newPassword = String(body.password || '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !/^[A-Za-z0-9_-]{43}$/.test(token) || newPassword.length < 12 || newPassword.length > 256) {
        return json(res, 400, { error: 'This reset link is invalid or expired. Request a new link and try again.' });
      }
      const tokenHash = sha256(token);
      const data = await readStore();
      const installer = data.installers.find(item => item.email === email);
      if (!installer?.passwordReset || installer.passwordReset.hash !== tokenHash || !Number.isFinite(installer.passwordReset.expiresAt) || installer.passwordReset.expiresAt <= Date.now()) {
        return json(res, 400, { error: 'This reset link is invalid or expired. Request a new link and try again.' });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scrypt(newPassword, salt, 64)).toString('hex');
      const result = await updateStore(state => {
        const target = state.installers.find(item => item.id === installer.id && item.email === email);
        if (!target?.passwordReset || target.passwordReset.hash !== tokenHash || target.passwordReset.expiresAt <= Date.now()) return { invalid: true };
        target.salt = salt;
        target.passwordHash = passwordHash;
        delete target.passwordReset;
        state.sessions = state.sessions.filter(session => session.installerId !== target.id);
        return { ok: true };
      });
      if (result.invalid) return json(res, 400, { error: 'This reset link is invalid or expired. Request a new link and try again.' });
      return json(res, 200, { ok: true, message: 'Password reset. Sign in with your new password.' }, { 'Set-Cookie': `sunwise_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${production || req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` });
    }
    if (method === 'POST' && pathname === '/api/login') {
      const ip = requestIp(req);
      const record = loginFailures.get(ip) || { count: 0, start: Date.now() };
      if (Date.now() - record.start > 15 * 60 * 1000) { record.count = 0; record.start = Date.now(); }
      if (record.count >= 8) return json(res, 429, { error: 'Too many sign-in attempts. Try again in 15 minutes.' });
      const body = await requestJson(req, 12000);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const data = await readStore();
      const installer = data.installers.find(x => x.email === email);
      const candidate = await scrypt(password.slice(0, 256), installer?.salt || 'sunwise-invalid-account-salt', 64);
      const valid = !!installer && crypto.timingSafeEqual(candidate, Buffer.from(installer.passwordHash, 'hex'));
      if (!valid) { record.count++;setBounded(loginFailures, ip, record);return json(res, 401, { error: 'Email or password is incorrect.' }); }
      loginFailures.delete(ip);
      const pair = tokenPair(installer.id);
      await updateStore(state => { addSession(state, pair.session); });
      return json(res, 200, { installer: { id: installer.id, name: installer.name, email: installer.email, businessProfile: installer.businessProfile || {}, version: installer.version, workspace: installer.workspace } }, { 'Set-Cookie': setSessionCookie(pair.token, production || !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https') });
    }
    if (method === 'POST' && pathname === '/api/logout') {
      const token = cookieValue(req, 'sunwise_session');
      if (token) await updateStore(data => { const hash = sha256(token);data.sessions = data.sessions.filter(x => x.hash !== hash); });
      return json(res, 200, { ok: true }, { 'Set-Cookie': `sunwise_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${production || req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}` });
    }
    if (method === 'POST' && pathname === '/api/account/password') {
      const installer = await installerFor(req);
      if (!installer) return json(res, 401, { error: 'Sign in again to change your password.' });
      const ip = requestIp(req);
      const attempt = passwordChangeFailures.get(ip) || { count: 0, start: Date.now() };
      if (Date.now() - attempt.start > 15 * 60 * 1000) { attempt.count = 0; attempt.start = Date.now(); }
      if (attempt.count >= 8) return json(res, 429, { error: 'Too many password change attempts. Try again in 15 minutes.' });
      attempt.count++;
      setBounded(passwordChangeFailures, ip, attempt);
      const body = await requestJson(req, 12000);
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (!currentPassword || currentPassword.length > 256 || newPassword.length < 12 || newPassword.length > 256) {
        return json(res, 400, { error: 'Enter your current password and choose a new password between 12 and 256 characters.' });
      }
      if (currentPassword === newPassword) return json(res, 400, { error: 'Choose a new password that differs from your current password.' });
      const currentHash = Buffer.from(installer.passwordHash || '', 'hex');
      const candidate = await scrypt(currentPassword, installer.salt || 'sunwise-invalid-account-salt', 64);
      if (currentHash.length !== candidate.length || !crypto.timingSafeEqual(candidate, currentHash)) {
        return json(res, 401, { error: 'Your current password is incorrect.' });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scrypt(newPassword, salt, 64)).toString('hex');
      const token = cookieValue(req, 'sunwise_session');
      const sessionHash = sha256(token);
      const result = await updateStore(data => {
        const target = data.installers.find(x => x.id === installer.id);
        if (!target || target.passwordHash !== installer.passwordHash || target.salt !== installer.salt) return { conflict: true };
        if (!data.sessions.some(x => x.hash === sessionHash && x.installerId === installer.id && x.expires > Date.now())) return { unauthorized: true };
        target.salt = salt;
        target.passwordHash = passwordHash;
        delete target.passwordReset;
        data.sessions = data.sessions.filter(x => x.installerId !== installer.id || x.hash === sessionHash);
        return { ok: true };
      });
      if (result.conflict) return json(res, 409, { error: 'Account credentials changed in another session. Sign in again and retry.' });
      if (result.unauthorized) return json(res, 401, { error: 'Sign in again to change your password.' });
      passwordChangeFailures.delete(ip);
      return json(res, 200, { ok: true, message: 'Password changed. Other signed-in sessions have been revoked.' });
    }
    const linkRoute = pathname.match(/^\/api\/projects\/([^/]+)\/customer-link(\/revoke)?$/);
    if (linkRoute && method === 'POST') {
      const installer = await installerFor(req);
      if (!installer) return json(res, 401, { error: 'Sign in required.' });
      const projectId = decodeURIComponent(linkRoute[1]);
      const revoke = !!linkRoute[2];
      const result = await updateStore(data => {
        const owner = data.installers.find(x => x.id === installer.id);
        const project = owner?.workspace.projects.find(x => x.id === projectId);
        if (!project) return { notFound:true };
        if (revoke) {
          if (project.customerAccess) project.customerAccess.revokedAt = new Date().toISOString();
          owner.version++;
          return { access:project.customerAccess || null, version:owner.version };
        }
        const token = crypto.randomBytes(32).toString('base64url');
        const access = { tokenHash:sha256(token), createdAt:new Date().toISOString(), expiresAt:Date.now()+customerLinkDuration, revokedAt:null };
        project.customerAccess = access;
        owner.version++;
        return { token, access, version:owner.version };
      });
      if (result.notFound) return json(res, 404, { error:'Project not found.' });
      const linkOrigin=publicOrigin?new URL(publicOrigin).origin:(req.headers.origin?new URL(req.headers.origin).origin:`${req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`);
      return json(res, 200, revoke?{access:result.access,version:result.version}:{token:result.token,url:`${linkOrigin}/customer/${result.token}`,access:result.access,version:result.version});
    }
    const customerRoute = pathname.match(/^\/api\/customer\/([A-Za-z0-9_-]{32,})(?:\/(requests|messages|accept|accept-invoice|request-invoice-change|payment-notices))?$/);
    if (customerRoute && method === 'GET' && !customerRoute[2]) {
      const data = await readStore(), match = locateCustomerProject(data, customerRoute[1]);
      return match ? json(res, 200, customerView(match.installer,match.project)) : json(res, 404, { error:'This customer link is invalid, expired, or has been revoked.' });
    }
    if (customerRoute && method === 'POST' && customerRoute[2]) {
      const token=customerRoute[1],action=customerRoute[2];
      if(!customerRateAllowed(req,token))return json(res,429,{error:'Too many requests. Please try again later.'});
      const body=await requestJson(req,20000);
      const result=await updateStore(data=>{
        const match=locateCustomerProject(data,token);if(!match)return{notFound:true};
        const {installer,project}=match,now=new Date().toISOString();project.customerMessages=project.customerMessages||[];
        if(action==='accept'){
          if(!['Quote ready','Awaiting acceptance'].includes(project.status))return{invalidState:true,status:project.status};
          const items=Array.isArray(project.items)?project.items:[],total=items.reduce((sum,item)=>sum+(Number(item?.qty)||0)*(Number(item?.price)||0),0);
          if(!items.some(item=>Number(item?.qty)>0&&Number(item?.price)>0)||total<=0)return{emptyQuote:true};
          project.status='Customer accepted';project.customerAcceptedAt=now;project.customerMessages.push({from:'Customer',message:'Accepted the quotation.',createdAt:now});
        }else if(action==='requests'){
          const message=String(body.message||'').trim().slice(0,2000);const budget=Number(body.budget)||0;const offer=body.offerId?(project.budgetOffers||[]).find(o=>o.id===String(body.offerId)):null;if(body.offerId&&!offer)return{invalidInput:true};if(!message&&!budget&&!offer)return{invalidInput:true};
          project.customerRequest={message,budget,items:(project.items||[]).map(i=>({...i})),selectedOfferId:offer?.id||null,selectedOfferTitle:offer?.title||null,selectedOfferAmount:offer?.amount||null,status:'Pending review',submitted:now};project.status='Awaiting installer review';project.customerMessages.push({from:'Customer',message:message||(offer?`Interested in: ${offer.title}`:`Budget: ₦${budget}`),createdAt:now});
        }else if(action==='messages'){
          const message=String(body.message||'').trim().slice(0,2000);if(!message)return{invalidInput:true};project.customerMessages.push({from:'Customer',message,createdAt:now});
        }else if(action==='accept-invoice'){
          const invoice=(installer.workspace.invoices||[]).find(i=>i.id===body.invoiceId&&i.projectId===project.id&&!i.replacedBy&&i.pendingRevision);
          if(!invoice)return{invalidInput:true};
          const draft=invoice.pendingRevision,revision=(invoice.revision||1)+1,newId=`${invoice.id}-R${revision}`;
          const next={...invoice,id:newId,revision,replaces:invoice.id,replacedBy:null,pendingRevision:null,items:draft.items.map(i=>({...i})),amount:draft.amount,due:draft.due,stage:draft.stage,paid:invoice.paid,payments:(invoice.payments||[]).map(p=>({...p})),status:invoice.paid>=draft.amount?'Paid':invoice.paid?'Part paid':'Unpaid',updated:'Today',customerAcceptedAt:now,revisedAt:now};
          invoice.replacedBy=newId;invoice.status='Revised';invoice.pendingRevision=null;installer.workspace.invoices.push(next);
          project.customerMessages.push({from:'Customer',message:`Accepted revised invoice ${newId}.`,createdAt:now});
        }else if(action==='request-invoice-change'){
          const invoice=(installer.workspace.invoices||[]).find(i=>i.id===body.invoiceId&&i.projectId===project.id&&!i.replacedBy&&i.pendingRevision);
          const message=String(body.message||'').trim().slice(0,2000);if(!invoice||!message)return{invalidInput:true};
          invoice.pendingRevision.status='Changes requested';invoice.customerRevisionRequest={message,createdAt:now};
          project.customerMessages.push({from:'Customer',message:`Requested a change to revised invoice ${invoice.id}: ${message}`,createdAt:now,invoiceId:invoice.id});
        }else if(action==='payment-notices'){
          const invoice=(installer.workspace.invoices||[]).find(i=>i.id===body.invoiceId&&i.projectId===project.id&&!i.replacedBy&&i.status!=='Revised');
          const amount=Number(body.amount),reference=String(body.reference||'').trim().slice(0,120);if(!invoice||!Number.isFinite(amount)||amount<=0||amount>invoice.amount-invoice.paid||!reference)return{invalidInput:true};
          invoice.paymentNotices=invoice.paymentNotices||[];if(invoice.paymentNotices.some(n=>n.reference.toLowerCase()===reference.toLowerCase()))return{duplicate:true};invoice.paymentNotices.push({amount,reference,createdAt:now,status:'Needs installer verification'});project.customerMessages.push({from:'Customer',message:`Submitted a bank transfer notice for ₦${amount}; reference ${reference}. This is not yet confirmed.`,createdAt:now});
        }
        project.updated='Today';installer.version++;return{ok:true,status:project.status};
      });
      if(result.notFound)return json(res,404,{error:'This customer link is invalid, expired, or has been revoked.'});
      if(result.invalidState)return json(res,409,{error:`This quote cannot be accepted while the project is ${result.status}.`});
      if(result.emptyQuote)return json(res,409,{error:'This quotation is not ready for acceptance. The installer needs to add priced components first.'});
      if(result.invalidInput)return json(res,400,{error:'Complete the required fields and check the amount.'});
      if(result.duplicate)return json(res,409,{error:'That transfer reference has already been submitted.'});
      return json(res,200,{ok:true,status:result.status});
    }
    const installer = await installerFor(req);
    if (method === 'GET' && pathname === '/api/me') return installer ? json(res, 200, { id: installer.id, name: installer.name, email: installer.email, businessProfile: installer.businessProfile || {} }) : json(res, 401, { error: 'Sign in required.' });
    if (!installer) return json(res, 401, { error: 'Sign in required.' });
    if (method === 'GET' && pathname === '/api/account/kyc') {
      const submission = installer.kyc || null;
      return json(res, 200, { kyc: submission ? { status: submission.status, documentType: submission.documentType, submittedAt: submission.submittedAt, expiresAt: submission.expiresAt || null, documents: submission.documents.map(doc => ({ slot: doc.slot, name: doc.name })) } : null, retentionDays: kycRetentionDays || null });
    }
    if (method === 'POST' && pathname === '/api/account/kyc') {
      if (!encryptionKey) return json(res, 503, { error: 'Government ID uploads require encrypted server storage. Configure DATA_ENCRYPTION_KEY before submitting documents.' });
      if (production && !kycRetentionDays) return json(res, 503, { error: 'ID submissions are paused until KYC_RETENTION_DAYS is configured from 1 to 36500 days and the retention period is included in your privacy notice.' });
      const rateKey = `${installer.id}:${requestIp(req)}`;
      const rate = kycSubmissionRate.get(rateKey) || { count: 0, start: Date.now() };
      if (Date.now() - rate.start > 60 * 60 * 1000) { rate.count = 0; rate.start = Date.now(); }
      if (rate.count >= 5) return json(res, 429, { error: 'Too many ID submissions. Try again in one hour.' });
      rate.count++;
      setBounded(kycSubmissionRate, rateKey, rate);
      const body = await requestJson(req, 11_500_000);
      const allowedTypes = new Set(['National ID (NIN)', 'International passport', "Driver's licence", "Voter's card", 'Business registration (CAC)']);
      if (!allowedTypes.has(body.documentType) || body.consent !== true) return json(res, 400, { error: 'Choose an ID document type and confirm the verification consent.' });
      const front = validateKycDocument(body.front, 'front');
      if (front.error) return json(res, 400, { error: front.error });
      const documents = [{ slot: 'front', name: front.name, contentType: front.contentType, encrypted: encryptKycDocument(installer.id, 'front', front.bytes) }];
      if (body.back) {
        const back = validateKycDocument(body.back, 'back');
        if (back.error) return json(res, 400, { error: back.error });
        documents.push({ slot: 'back', name: back.name, contentType: back.contentType, encrypted: encryptKycDocument(installer.id, 'back', back.bytes) });
      }
      const submittedAt = new Date();
      const expiresAt = kycRetentionDays ? new Date(submittedAt.getTime() + kycRetentionDays * 24 * 60 * 60 * 1000).toISOString() : null;
      const result = await updateStore(data => {
        const target = data.installers.find(x => x.id === installer.id);
        if (!target) return { notFound: true };
        target.kyc = { status: 'Pending verification', documentType: body.documentType, submittedAt: submittedAt.toISOString(), expiresAt, documents };
        return { kyc: { status: target.kyc.status, documentType: target.kyc.documentType, submittedAt: target.kyc.submittedAt, expiresAt: target.kyc.expiresAt, documents: documents.map(doc => ({ slot: doc.slot, name: doc.name })) } };
      });
      return result.notFound ? json(res, 401, { error: 'Sign in again to submit verification documents.' }) : json(res, 201, result);
    }
    if (method === 'DELETE' && pathname === '/api/account/kyc') {
      const result = await updateStore(data => {
        const target = data.installers.find(x => x.id === installer.id);
        if (!target) return { notFound: true };
        delete target.kyc;
        return { ok: true };
      });
      return result.notFound ? json(res, 401, { error: 'Sign in again to remove verification documents.' }) : json(res, 200, result);
    }
    if (method === 'PUT' && pathname === '/api/account/profile') {
      const body = await requestJson(req, 12000);
      const name = String(body.name || '').trim();
      const businessName = String(body.businessName || '').trim();
      const phone = String(body.phone || '').trim();
      const address = String(body.address || '').trim();
      const serviceArea = String(body.serviceArea || '').trim();
      if (name.length < 2 || name.length > 100 || businessName.length > 120 || phone.length > 40 || address.length > 200 || serviceArea.length > 300) {
        return json(res, 400, { error: 'Check your name and business profile fields; some entries are too long or incomplete.' });
      }
      const result = await updateStore(data => {
        const target = data.installers.find(x => x.id === installer.id);
        if (!target) return { notFound: true };
        target.name = name;
        target.businessProfile = { businessName, phone, address, serviceArea };
        return { id: target.id, name: target.name, email: target.email, businessProfile: target.businessProfile };
      });
      if (result.notFound) return json(res, 401, { error: 'Sign in again to update your profile.' });
      return json(res, 200, result);
    }
    if (method === 'GET' && pathname === '/api/workspace') return json(res, 200, { workspace: installer.workspace, version: installer.version });
    if (method === 'PUT' && pathname === '/api/workspace') {
      const body = await requestJson(req);
      if (!safeWorkspace(body.workspace)) return json(res, 400, { error: 'Workspace data is invalid or too large.' });
      const result = await updateStore(data => {
        const target = data.installers.find(x => x.id === installer.id);
        if (!target || target.version !== Number(body.baseVersion)) return { conflict: true, version: target?.version };
        target.workspace = { ...body.workspace, customCategories: Array.isArray(body.workspace.customCategories) ? [...new Set(body.workspace.customCategories.map(category => category.trim().replace(/\s+/g, ' ')).filter(category => category.length >= 2 && category.length <= 50))] : [] };
        target.version++;
        return { version: target.version };
      });
      return result.conflict ? json(res, 409, { error: 'Workspace was changed in another session.', version: result.version }) : json(res, 200, result);
    }
    return json(res, 404, { error: 'API route not found.' });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) {
      const safeRoute = pathname.replace(/^\/api\/customer\/[^/]+/, '/api/customer/:token').replace(/^\/api\/projects\/[^/]+/, '/api/projects/:projectId');
      console.error(JSON.stringify({ event: 'api_request_failed', requestId: req.requestId, method, route: safeRoute, error: error.name || 'Error' }));
    }
    return json(res, status, { error: error.status ? error.message : 'The request could not be completed.', ...(req.requestId ? { requestId: req.requestId } : {}) });
  }
}

const server = http.createServer((req, res) => {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  if (req.url.startsWith('/api/')) { handleApi(req, res); return; }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
  catch { res.writeHead(400).end('Bad request'); return; }

  if (pathname === '/healthz') {
    if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }).end(); return; }
    const headers = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };
    readStore().then(() => json(res, 200, { status: 'ok' }, headers))
      .catch(() => json(res, 503, { status: 'unavailable' }, headers));
    return;
  }

  if (pathname === '/sitemap.xml') {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    if (!publicOrigin) { res.writeHead(404, { 'X-Robots-Tag': 'noindex, nofollow' }).end(); return; }
    res.writeHead(200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    });
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${publicOrigin}/</loc></url></urlset>`);
    return;
  }

  const requested = pathname === '/' ? 'landing.html' : pathname.startsWith('/customer/') || pathname === '/workspace' || pathname === '/workspace/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (requested.includes('/') || !publicFiles.has(requested)) { res.writeHead(404).end('Not found'); return; }
  const file = path.resolve(root, requested);
  const relative = path.relative(root, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(file, (statError, stat) => {
    if (statError || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
    const contentType = mime[path.extname(file)] || 'application/octet-stream';
    const compressible = /^(text\/|application\/(?:javascript|manifest\+json))/.test(contentType) || contentType === 'image/svg+xml';
    const useGzip = compressible && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(req.headers['accept-encoding'] || '');
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      ...(compressible ? { 'Vary': 'Accept-Encoding' } : {}),
      ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
      ...(pathname.startsWith('/customer/') || pathname === '/workspace' || pathname === '/workspace/' ? { 'X-Robots-Tag': 'noindex, nofollow, noarchive' } : {}),
      'Content-Security-Policy': `default-src 'self'; script-src 'self' ${inlineJsonLdHashes()}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`,
      ...(production ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      'Cache-Control': path.basename(file) === 'service-worker.js' ? 'no-cache' : 'no-store'
    });
    if (req.method === 'HEAD') { res.end(); return; }
    let content;
    if (requested === 'landing.html' && publicOrigin) {
      const canonicalUrl = `${publicOrigin}/`;
      content = fs.readFileSync(file, 'utf8').replace('</head>', `  <link rel="canonical" href="${canonicalUrl}">\n  <meta property="og:url" content="${canonicalUrl}">\n</head>`);
    } else if (requested === 'robots.txt' && publicOrigin) {
      content = `${fs.readFileSync(file, 'utf8').trimEnd()}\nSitemap: ${publicOrigin}/sitemap.xml\n`;
    }
    if (content !== undefined) {
      if (useGzip) {
        zlib.gzip(Buffer.from(content, 'utf8'), { level: zlib.constants.Z_BEST_SPEED }, (error, compressed) => {
          if (error) { if (!res.headersSent) res.writeHead(500).end(); else res.destroy(error); return; }
          res.end(compressed);
        });
      } else res.end(content);
      return;
    }
    const source = fs.createReadStream(file);
    if (useGzip) source.pipe(zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED })).pipe(res);
    else source.pipe(res);
  });
});
server.headersTimeout = 10000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
server.maxRequestsPerSocket = 1000;
let shutdownStarted = false;
function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`Sunwise is shutting down (${signal}).`);
  clearInterval(rateLimitCleanup);
  if (kycRetentionCleanup) clearInterval(kycRetentionCleanup);
  const forceClose = setTimeout(() => server.closeAllConnections?.(), 10000);
  forceClose.unref();
  server.close(async error => {
    clearTimeout(forceClose);
    if (postgresStore) {
      try { await postgresStore.close(); }
      catch (closeError) {
        console.error(`Could not close the PostgreSQL connection pool: ${closeError.message}`);
        process.exitCode = 1;
      }
    }
    if (error) {
      console.error(`HTTP server shutdown failed: ${error.message}`);
      process.exitCode = 1;
    }
  });
  server.closeIdleConnections?.();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
initializeStore().then(async () => {
  if (production && kycRetentionDays) await cleanupExpiredKyc();
  server.listen(port, host, () => {
    console.log(`Sunwise is available at ${production ? publicOrigin : `http://${host}:${port}`}`);
    if (!production) console.log(`Development mode: ${storageBackend} storage is active.`);
  });
}).catch(async error => {
  console.error(`Sunwise startup failed: ${error.message}`);
  if (error.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || /self[- ]signed certificate/i.test(error.message || '')) {
    console.error('PostgreSQL rejected a self-signed TLS certificate. For a trusted Render internal database URL, set DATABASE_SSL_MODE=require; this keeps TLS encryption enabled but skips certificate verification.');
  }
  if (postgresStore) await postgresStore.close().catch(() => {});
  process.exitCode = 1;
});
const customerViewBeforeInstallationProgress = customerView;
function publicInstallationProgress(progress) {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) return null;
  const stages = ['Awaiting payment', 'Quote accepted', 'Invoice issued', 'Payment confirmed', 'Preparing equipment', 'Installation scheduled', 'Installation in progress', 'Testing & handover', 'Completed'];
  const stage = String(progress.stage || '').trim();
  if (!stages.includes(stage)) return null;
  const rawDate = String(progress.scheduledDate || '');
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? new Date(`${rawDate}T00:00:00.000Z`) : null;
  const scheduledDate = parsedDate && Number.isFinite(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === rawDate ? rawDate : '';
  return {
    stage,
    scheduledDate,
    note: String(progress.note || '').trim().slice(0, 500),
    updatedAt: String(progress.updatedAt || '').slice(0, 40)
  };
}
customerView = function(installer, project) {
  const result = customerViewBeforeInstallationProgress(installer, project);
  const progress = publicInstallationProgress(project.installationProgress);
  if (progress) result.project.installationProgress = progress;
  return result;
};
