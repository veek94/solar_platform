const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { encodeStore, loadEncryptionKey } = require('./store-crypto');

function main() {
  const [sourceArg, destinationArg] = process.argv.slice(2);
  if (!sourceArg || !destinationArg || process.argv.length !== 4) {
    throw new Error('Usage: npm run encrypt-store -- <plain-store.json> <new-encrypted-store.json>');
  }
  const key = loadEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
  if (!key) throw new Error('Set DATA_ENCRYPTION_KEY to base64 encoding of 32 random bytes before running this command.');

  const source = path.resolve(sourceArg);
  const destination = path.resolve(destinationArg);
  if (source === destination) throw new Error('Choose a different destination; the source file is never overwritten.');
  if (fs.existsSync(destination)) throw new Error('Destination already exists; choose a new path so existing data is not overwritten.');

  const store = JSON.parse(fs.readFileSync(source, 'utf8'));
  if (store?.format === 'sunwise-aes-256-gcm-v1') throw new Error('Source is already encrypted.');
  if (!store || !Array.isArray(store.installers) || !Array.isArray(store.sessions)) {
    throw new Error('Source file is not a valid Sunwise workspace store.');
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, encodeStore(store, key));
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, destination);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  }
  console.log(`Encrypted copy created at ${destination}. The source file was left unchanged.`);
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
