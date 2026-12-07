const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { decodeStore, loadEncryptionKey } = require('./store-crypto');

function main() {
  const [backupArg, destinationArg] = process.argv.slice(2);
  if (!backupArg || !destinationArg || process.argv.length !== 4) {
    throw new Error('Usage: npm run restore-store -- <encrypted-backup.json> <empty-data-directory>');
  }
  const key = loadEncryptionKey(process.env.DATA_ENCRYPTION_KEY || '');
  if (!key) throw new Error('Set DATA_ENCRYPTION_KEY to the key used when the backup was created.');

  const backup = path.resolve(backupArg);
  const destinationDir = path.resolve(destinationArg);
  const destination = path.join(destinationDir, 'store.json');
  const contents = fs.readFileSync(backup, 'utf8');
  const store = decodeStore(contents, key, { requireEncryption: true });
  if (!store || !Array.isArray(store.installers) || !Array.isArray(store.sessions)) {
    throw new Error('Backup does not contain a valid Sunwise workspace store.');
  }
  if (fs.existsSync(destinationDir) && fs.readdirSync(destinationDir).length > 0) {
    throw new Error('Restore destination must be empty so existing data cannot be overwritten.');
  }

  fs.mkdirSync(destinationDir, { recursive: true });
  const temporary = path.join(destinationDir, `store.json.${crypto.randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(descriptor, Buffer.from(contents, 'utf8'));
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporary, destination);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  }
  console.log(`Verified encrypted backup restored to ${destination}. The source backup was left unchanged.`);
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
