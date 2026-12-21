const fs = require('node:fs');
const path = require('node:path');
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
  let destinationStat;
  try { destinationStat = fs.lstatSync(destinationDir); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (destinationStat?.isSymbolicLink()) {
    throw new Error('Restore destination cannot be a symbolic link or junction.');
  }
  if (destinationStat && !destinationStat.isDirectory()) {
    throw new Error('Restore destination must be a directory.');
  }
  if (destinationStat && fs.readdirSync(destinationDir).length > 0) {
    throw new Error('Restore destination must be empty so existing data cannot be overwritten.');
  }

  fs.mkdirSync(destinationDir, { recursive: true });
  let descriptor;
  let destinationCreated = false;
  try {
    // Exclusive creation prevents an empty-directory check race from replacing
    // a file another process added before the restore is written.
    descriptor = fs.openSync(destination, 'wx', 0o600);
    destinationCreated = true;
    fs.writeFileSync(descriptor, Buffer.from(contents, 'utf8'));
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
  } catch (error) {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (destinationCreated) fs.rmSync(destination, { force: true });
    throw error;
  }
  console.log(`Verified encrypted backup restored to ${destination}. The source backup was left unchanged.`);
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
