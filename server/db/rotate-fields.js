const { decryptField, encryptField, needsReencrypt } = require('../security');

const CONTACT_COLUMNS = ['phone_enc', 'email_enc', 'address_enc'];
const INSTALLER_CONTACT_COLUMNS = ['business_phone_enc', 'business_address_enc'];

function schemaName(schema) {
  if (typeof schema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('DATABASE_SCHEMA must be a valid PostgreSQL schema name.');
  return `"${schema}"`;
}

function staleWhere(columns, activeKid, prefix = '') {
  return columns.map((column) => `${prefix}${column} IS NOT NULL AND get_byte(${prefix}${column}, 0) <> ${activeKid}`).join(' OR ');
}

async function rotateEncryptedContacts(pool, { schema = 'public', keys, activeKid, batchSize = 500 } = {}) {
  const db = schemaName(schema);
  const active = Number(activeKid);
  if (!Number.isInteger(active) || active < 1 || active > 255 || !keys?.[active]) throw new Error('FIELD_KEY_ACTIVE must identify a configured field-encryption key.');
  const size = Math.max(1, Math.min(500, Math.trunc(Number(batchSize) || 500)));
  let updatedRows = 0;
  while (true) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const customerWhere = staleWhere(CONTACT_COLUMNS, active);
      const customers = await client.query(
        `SELECT id, phone_enc, email_enc, address_enc FROM ${db}."customers"
         WHERE ${customerWhere} ORDER BY id LIMIT $1 FOR UPDATE`,
        [size]
      );
      const leads = await client.query(
        `SELECT id, contact_enc FROM ${db}."leads"
         WHERE contact_enc IS NOT NULL AND get_byte(contact_enc, 0) <> ${active}
         ORDER BY id LIMIT $1 FOR UPDATE`,
        [size]
      );
      const installers = await client.query(
        `SELECT id, business_phone_enc, business_address_enc FROM ${db}."installers"
         WHERE ${staleWhere(INSTALLER_CONTACT_COLUMNS, active)} ORDER BY id LIMIT $1 FOR UPDATE`,
        [size]
      );
      const copilot = await client.query(
        `SELECT installer_id AS id, messages_enc FROM ${db}."copilot_state"
         WHERE messages_enc IS NOT NULL AND get_byte(messages_enc, 0) <> ${active}
         ORDER BY installer_id LIMIT $1 FOR UPDATE`,
        [size]
      );
      const journal = await client.query(
        `SELECT id, note_enc FROM ${db}."project_journal_entries"
         WHERE note_enc IS NOT NULL AND get_byte(note_enc, 0) <> ${active}
         ORDER BY id LIMIT $1 FOR UPDATE`,
        [size]
      );
      const photos = await client.query(
        `SELECT id, name_enc FROM ${db}."project_photos"
         WHERE name_enc IS NOT NULL AND get_byte(name_enc, 0) <> ${active}
         ORDER BY id LIMIT $1 FOR UPDATE`,
        [size]
      );
      for (const row of customers.rows) {
        const values = CONTACT_COLUMNS.map((column) => {
          const encrypted = row[column];
          if (!encrypted || !needsReencrypt(encrypted, active)) return encrypted;
          return encryptField(decryptField(encrypted, keys, `customers.${column}:${row.id}`), keys, active, `customers.${column}:${row.id}`);
        });
        await client.query(
          `UPDATE ${db}."customers" SET phone_enc = $2, email_enc = $3, address_enc = $4, updated_at = now() WHERE id = $1`,
          [row.id, ...values]
        );
      }
      for (const row of leads.rows) {
        if (!row.contact_enc || !needsReencrypt(row.contact_enc, active)) continue;
        const aad = `leads.contact_enc:${row.id}`;
        const encrypted = encryptField(decryptField(row.contact_enc, keys, aad), keys, active, aad);
        await client.query(`UPDATE ${db}."leads" SET contact_enc = $2 WHERE id = $1`, [row.id, encrypted]);
      }
      for (const row of installers.rows) {
        const values = INSTALLER_CONTACT_COLUMNS.map((column) => {
          const encrypted = row[column];
          if (!encrypted || !needsReencrypt(encrypted, active)) return encrypted;
          const aad = `installers.${column}:${row.id}`;
          return encryptField(decryptField(encrypted, keys, aad), keys, active, aad);
        });
        await client.query(
          `UPDATE ${db}."installers" SET business_phone_enc = $2, business_address_enc = $3 WHERE id = $1`,
          [row.id, ...values]
        );
      }
      for (const [table, column, rows] of [
        ['copilot_state', 'messages_enc', copilot.rows],
        ['project_journal_entries', 'note_enc', journal.rows],
        ['project_photos', 'name_enc', photos.rows]
      ]) {
        for (const row of rows) {
          const aad = `${table}.${column}:${row.id}`;
          const encrypted = encryptField(decryptField(row[column], keys, aad), keys, active, aad);
          const keyColumn = table === 'copilot_state' ? 'installer_id' : 'id';
          await client.query(`UPDATE ${db}."${table}" SET ${column} = $2 WHERE ${keyColumn} = $1`, [row.id, encrypted]);
        }
      }
      await client.query('COMMIT');
      const batchRows = [customers.rows, leads.rows, installers.rows, copilot.rows, journal.rows, photos.rows];
      updatedRows += batchRows.reduce((sum, rows) => sum + rows.length, 0);
      if (batchRows.every(rows => rows.length < size)) return updatedRows;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = { rotateEncryptedContacts, CONTACT_COLUMNS, INSTALLER_CONTACT_COLUMNS };
