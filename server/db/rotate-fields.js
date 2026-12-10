const { decryptField, encryptField, needsReencrypt } = require('../security');

const CONTACT_COLUMNS = ['phone_enc', 'email_enc', 'address_enc'];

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
      await client.query('COMMIT');
      updatedRows += customers.rows.length + leads.rows.length;
      if (customers.rows.length < size && leads.rows.length < size) return updatedRows;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch {}
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = { rotateEncryptedContacts, CONTACT_COLUMNS };
