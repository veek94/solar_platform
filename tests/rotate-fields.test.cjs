const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const test = require('node:test');
const { decryptField, encryptField, loadFieldKeys } = require('../server/security');
const { rotateEncryptedContacts } = require('../server/db/rotate-fields');

function encryptedContact(keyMap, kid, table, column, id, value) {
  return encryptField(value, keyMap, kid, `${table}.${column}:${id}`);
}

class RotationPool {
  constructor({ customers = [], leads = [], installers = [], copilot = [], journal = [], photos = [] } = {}) {
    this.customers = customers.map(row => ({ ...row }));
    this.leads = leads.map(row => ({ ...row }));
    this.installers = installers.map(row => ({ ...row }));
    this.copilot = copilot.map(row => ({ ...row }));
    this.journal = journal.map(row => ({ ...row }));
    this.photos = photos.map(row => ({ ...row }));
    this.calls = [];
    this.releaseCount = 0;
    this.committed = false;
    this.rolledBack = false;
  }

  async connect() {
    const snapshots = {
      customers: this.customers.map(row => ({ ...row })),
      leads: this.leads.map(row => ({ ...row })),
      installers: this.installers.map(row => ({ ...row }))
      ,copilot: this.copilot.map(row => ({ ...row }))
      ,journal: this.journal.map(row => ({ ...row }))
      ,photos: this.photos.map(row => ({ ...row }))
    };
    return {
      query: async (sql, values = []) => {
        this.calls.push({ sql, values });
        if (sql === 'BEGIN') return { rows: [] };
        if (sql === 'COMMIT') { this.committed = true; return { rows: [] }; }
        if (sql === 'ROLLBACK') {
          this.customers = snapshots.customers;
          this.leads = snapshots.leads;
          this.installers = snapshots.installers;
          this.copilot = snapshots.copilot;
          this.journal = snapshots.journal;
          this.photos = snapshots.photos;
          this.rolledBack = true;
          return { rows: [] };
        }
        if (sql.includes('SELECT id, phone_enc, email_enc, address_enc')) {
          const limit = values[0];
          const rows = this.customers.filter(row => ['phone_enc', 'email_enc', 'address_enc']
            .some(column => row[column] && row[column][0] !== Number(sql.match(/<> (\d+)/)[1])))
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, limit)
            .map(row => ({ ...row }));
          return { rows };
        }
        if (sql.includes('SELECT id, contact_enc')) {
          const limit = values[0];
          const activeKid = Number(sql.match(/<> (\d+)/)[1]);
          const rows = this.leads.filter(row => row.contact_enc && row.contact_enc[0] !== activeKid)
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, limit)
            .map(row => ({ ...row }));
          return { rows };
        }
        if (sql.includes('SELECT id, business_phone_enc, business_address_enc')) {
          const limit = values[0];
          const activeKid = Number(sql.match(/<> (\d+)/)[1]);
          const rows = this.installers.filter(row => ['business_phone_enc', 'business_address_enc']
            .some(column => row[column] && row[column][0] !== activeKid))
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, limit)
            .map(row => ({ ...row }));
          return { rows };
        }
        if (sql.includes('SELECT installer_id AS id, messages_enc')) {
          const activeKid = Number(sql.match(/<> (\d+)/)[1]);
          return { rows: this.copilot.filter(row => row.messages_enc && row.messages_enc[0] !== activeKid).slice(0, values[0]).map(row => ({ ...row, id: row.installer_id })) };
        }
        if (sql.includes('SELECT id, note_enc')) {
          const activeKid = Number(sql.match(/<> (\d+)/)[1]);
          return { rows: this.journal.filter(row => row.note_enc && row.note_enc[0] !== activeKid).slice(0, values[0]).map(row => ({ ...row })) };
        }
        if (sql.includes('SELECT id, name_enc')) {
          const activeKid = Number(sql.match(/<> (\d+)/)[1]);
          return { rows: this.photos.filter(row => row.name_enc && row.name_enc[0] !== activeKid).slice(0, values[0]).map(row => ({ ...row })) };
        }
        if (sql.includes('UPDATE') && sql.includes('."customers"')) {
          const row = this.customers.find(item => item.id === values[0]);
          Object.assign(row, { phone_enc: values[1], email_enc: values[2], address_enc: values[3] });
          return { rows: [] };
        }
        if (sql.includes('UPDATE') && sql.includes('."leads"')) {
          const row = this.leads.find(item => item.id === values[0]);
          row.contact_enc = values[1];
          return { rows: [] };
        }
        if (sql.includes('UPDATE') && sql.includes('."installers"')) {
          const row = this.installers.find(item => item.id === values[0]);
          Object.assign(row, { business_phone_enc: values[1], business_address_enc: values[2] });
          return { rows: [] };
        }
        if (sql.includes('UPDATE') && sql.includes('."copilot_state"')) {
          const row = this.copilot.find(item => item.installer_id === values[0]); row.messages_enc = values[1]; return { rows: [] };
        }
        if (sql.includes('UPDATE') && sql.includes('."project_journal_entries"')) {
          const row = this.journal.find(item => item.id === values[0]); row.note_enc = values[1]; return { rows: [] };
        }
        if (sql.includes('UPDATE') && sql.includes('."project_photos"')) {
          const row = this.photos.find(item => item.id === values[0]); row.name_enc = values[1]; return { rows: [] };
        }
        throw new Error(`Unexpected rotation query: ${sql}`);
      },
      release: () => { this.releaseCount++; }
    };
  }
}

test('PostgreSQL field rotation re-encrypts installer, customer, and lead contacts in bounded batches', async () => {
  const oldKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const keys = loadFieldKeys(`1:${oldKey.toString('base64')},2:${activeKey.toString('base64')}`);
  const customers = [
    {
      id: 'customer-a',
      phone_enc: encryptedContact(keys, 1, 'customers', 'phone_enc', 'customer-a', '+234800000001'),
      email_enc: encryptedContact(keys, 1, 'customers', 'email_enc', 'customer-a', 'a@example.test'),
      address_enc: null
    },
    {
      id: 'customer-b',
      phone_enc: encryptedContact(keys, 1, 'customers', 'phone_enc', 'customer-b', '+234800000002'),
      email_enc: null,
      address_enc: encryptedContact(keys, 1, 'customers', 'address_enc', 'customer-b', 'Lagos')
    }
  ];
  const leads = [{
    id: 'lead-a',
    contact_enc: encryptedContact(keys, 1, 'leads', 'contact_enc', 'lead-a', 'installer lead contact')
  }];
  const installers = [{
    id: 'installer-a',
    business_phone_enc: encryptedContact(keys, 1, 'installers', 'business_phone_enc', 'installer-a', '+234800000003'),
    business_address_enc: encryptedContact(keys, 1, 'installers', 'business_address_enc', 'installer-a', 'Installer address')
  }];
  const copilot = [{ installer_id: 'installer-a', messages_enc: encryptedContact(keys, 1, 'copilot_state', 'messages_enc', 'installer-a', 'chat history') }];
  const journal = [{ id: 'entry-a', note_enc: encryptedContact(keys, 1, 'project_journal_entries', 'note_enc', 'entry-a', 'private work note') }];
  const photos = [{ id: 'photo-a', name_enc: encryptedContact(keys, 1, 'project_photos', 'name_enc', 'photo-a', 'private-photo.jpg') }];
  const pool = new RotationPool({ customers, leads, installers, copilot, journal, photos });

  const updated = await rotateEncryptedContacts(pool, { schema: 'sunwise_test', keys, activeKid: 2, batchSize: 1 });

  assert.equal(updated, 7);
  assert.equal(pool.committed, true);
  assert.equal(pool.rolledBack, false);
  assert.equal(pool.releaseCount, 3);
  for (const row of pool.customers) {
    for (const column of ['phone_enc', 'email_enc', 'address_enc']) {
      const envelope = row[column];
      if (!envelope) continue;
      assert.equal(envelope[0], 2);
      assert.equal(decryptField(envelope, keys, `customers.${column}:${row.id}`),
        decryptField(customers.find(source => source.id === row.id)[column], keys, `customers.${column}:${row.id}`));
    }
  }
  assert.equal(pool.leads[0].contact_enc[0], 2);
  assert.equal(decryptField(pool.leads[0].contact_enc, keys, 'leads.contact_enc:lead-a'), 'installer lead contact');
  for (const column of ['business_phone_enc', 'business_address_enc']) {
    const envelope = pool.installers[0][column];
    assert.equal(envelope[0], 2);
    assert.equal(decryptField(envelope, keys, `installers.${column}:installer-a`),
      decryptField(installers[0][column], keys, `installers.${column}:installer-a`));
  }
  assert.equal(pool.copilot[0].messages_enc[0], 2);
  assert.equal(decryptField(pool.copilot[0].messages_enc, keys, 'copilot_state.messages_enc:installer-a'), 'chat history');
  assert.equal(pool.journal[0].note_enc[0], 2);
  assert.equal(decryptField(pool.journal[0].note_enc, keys, 'project_journal_entries.note_enc:entry-a'), 'private work note');
  assert.equal(pool.photos[0].name_enc[0], 2);
  assert.equal(decryptField(pool.photos[0].name_enc, keys, 'project_photos.name_enc:photo-a'), 'private-photo.jpg');
  assert.ok(pool.calls.some(({ sql }) => sql.includes('ORDER BY id LIMIT $1 FOR UPDATE')));
});

test('PostgreSQL field rotation rolls back if an old contact cannot be authenticated', async () => {
  const wrongKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const keys = loadFieldKeys(`1:${wrongKey.toString('base64')},2:${activeKey.toString('base64')}`);
  const sourceKeys = loadFieldKeys(`1:${randomBytes(32).toString('base64')}`);
  const pool = new RotationPool({ customers: [{
    id: 'customer-a',
    phone_enc: encryptedContact(sourceKeys, 1, 'customers', 'phone_enc', 'customer-a', '+234800000001'),
    email_enc: null,
    address_enc: null
  }] });

  await assert.rejects(rotateEncryptedContacts(pool, { schema: 'sunwise_test', keys, activeKid: 2, batchSize: 10 }));
  assert.equal(pool.committed, false);
  assert.equal(pool.rolledBack, true);
  assert.equal(pool.releaseCount, 1);
  assert.equal(pool.customers[0].phone_enc[0], 1);
});
