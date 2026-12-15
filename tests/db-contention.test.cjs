const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const test = require('node:test');
const { Pool } = require('pg');
const { databaseConfig } = require('../postgres-store');
const { runMigrations } = require('../server/db/migrate');
const { PostgresRepository } = require('../server/db/repository');
const { recordPayment, reversePayment } = require('../server/commands/record-payment');
const { resolveTransferNotice } = require('../server/commands/resolve-notice');
const { acceptLatestQuote, postCustomerMessage, createTransferNotice, hashPortalToken } = require('../server/commands/customer-actions');
const { parseInvariantQueries, assertDatabaseInvariants } = require('../scripts/check-invariants');
const { encryptField, decryptField, needsReencrypt } = require('../server/security');
const { rotateEncryptedContacts } = require('../server/db/rotate-fields');
const { createInvoice } = require('../server/commands/create-invoice');
const { createProject } = require('../server/commands/create-project');
const { resolveLegacyEntityId } = require('../server/db/legacy-ids');
const fs = require('node:fs/promises');
const path = require('node:path');

test('relational repository accepts 50 concurrent tenant-scoped writes without loss', {
  skip: !process.env.TEST_POSTGRES_URL && 'TEST_POSTGRES_URL is not set'
}, async () => {
  const schema = `sunwise_repo_${randomBytes(6).toString('hex')}`;
  const pool = new Pool(databaseConfig(process.env.TEST_POSTGRES_URL, {
    production: false,
    schema,
    caFile: '',
    tlsMode: 'verify-full'
  }));
  try {
    await runMigrations({ pool, schema });
    const installerId = randomUUID();
    const otherInstallerId = randomUUID();
    const customerId = randomUUID();
    const projectId = randomUUID();
    await pool.query(`INSERT INTO "${schema}".installers (id, email, password_hash, business_name) VALUES ($1, $2, $3, $4)`, [installerId, `${installerId}@example.test`, 'test-hash', 'Test Installer']);
    await pool.query(`INSERT INTO "${schema}".installers (id, email, password_hash, business_name) VALUES ($1, $2, $3, $4)`, [otherInstallerId, `${otherInstallerId}@example.test`, 'test-hash', 'Other Installer']);
    const legacyProjectId = 'prj-legacy-2026-01';
    const mappedProjectId = await resolveLegacyEntityId(pool, installerId, 'project', legacyProjectId, { schema });
    assert.match(mappedProjectId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(await resolveLegacyEntityId(pool, installerId, 'project', legacyProjectId, { schema }), mappedProjectId, 'retries preserve the original project UUID');
    assert.notEqual(await resolveLegacyEntityId(pool, otherInstallerId, 'project', legacyProjectId, { schema }), mappedProjectId, 'the same legacy string remains isolated by installer');
    await pool.query(`INSERT INTO "${schema}".customers (id, installer_id, name) VALUES ($1, $2, $3)`, [customerId, installerId, 'Test Customer']);
    const oldFieldKey = randomBytes(32);
    const activeFieldKey = randomBytes(32);
    const fieldKeys = { 1: oldFieldKey, 2: activeFieldKey };
    const customerAad = (column) => `customers.${column}:${customerId}`;
    await pool.query(
      `UPDATE "${schema}".customers SET phone_enc = $2, email_enc = $3, address_enc = $4 WHERE id = $1`,
      [customerId,
        encryptField('+2348012345678', fieldKeys, 1, customerAad('phone_enc')),
        encryptField('customer@example.test', fieldKeys, 1, customerAad('email_enc')),
        encryptField('1 Test Street', fieldKeys, 1, customerAad('address_enc'))]
    );
    const leadId = randomUUID();
    await pool.query(
      `INSERT INTO "${schema}".leads (id, city, state_code, contact_enc, summary, consent_to_share)
       VALUES ($1, 'Lagos', 'LA', $2, '{}', true)`,
      [leadId, encryptField('Test lead contact', fieldKeys, 1, `leads.contact_enc:${leadId}`)]
    );
    assert.equal(await rotateEncryptedContacts(pool, { schema, keys: fieldKeys, activeKid: 2, batchSize: 1 }), 2);
    const encryptedCustomer = await pool.query(`SELECT phone_enc, email_enc, address_enc FROM "${schema}".customers WHERE id = $1`, [customerId]);
    assert.equal(needsReencrypt(encryptedCustomer.rows[0].phone_enc, 2), false);
    assert.equal(decryptField(encryptedCustomer.rows[0].email_enc, fieldKeys, customerAad('email_enc')), 'customer@example.test');
    const encryptedLead = await pool.query(`SELECT contact_enc FROM "${schema}".leads WHERE id = $1`, [leadId]);
    assert.equal(decryptField(encryptedLead.rows[0].contact_enc, fieldKeys, `leads.contact_enc:${leadId}`), 'Test lead contact');
    await pool.query(`INSERT INTO "${schema}".projects (id, installer_id, customer_id, title, status) VALUES ($1, $2, $3, $4, 'quoted')`, [projectId, installerId, customerId, 'Contention test']);

    const repository = new PostgresRepository({ pool, schema });
    const results = await Promise.all(Array.from({ length: 50 }, (_, index) =>
      repository.appendInstallerMessage(installerId, projectId, `Concurrent update ${index + 1}`)
    ));
    assert.equal(results.filter(Boolean).length, 50);
    const count = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".messages WHERE project_id = $1`, [projectId]);
    assert.equal(count.rows[0].count, 50);
    assert.equal(await repository.appendInstallerMessage(randomUUID(), projectId, 'Cross-tenant write'), null);
    const portalToken = randomBytes(32).toString('base64url');
    await pool.query(
      `INSERT INTO "${schema}".customer_links (project_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '30 days')`,
      [projectId, hashPortalToken(portalToken)]
    );
    await pool.query(
      `INSERT INTO "${schema}".customer_links (project_id, token_hash, expires_at)
       SELECT $1, decode(md5('dummy-' || item::text), 'hex'), now() + interval '30 days'
       FROM generate_series(1, 5000) AS series(item)`,
      [projectId]
    );
    await pool.query(`ANALYZE "${schema}".customer_links`);
    const portalLookupPlan = await pool.query(
      `EXPLAIN (FORMAT JSON)
       SELECT id FROM "${schema}".customer_links
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [hashPortalToken(portalToken)]
    );
    assert.match(JSON.stringify(portalLookupPlan.rows[0]['QUERY PLAN'][0].Plan), /customer_links_token_hash_key/);
    const [customerMessage, editedProject] = await Promise.all([
      postCustomerMessage(pool, portalToken, 'Can you confirm the installation date?', { schema }),
      repository.updateProject(installerId, projectId, 1, { title: 'Contention test updated' })
    ]);
    assert.equal(customerMessage.sender, 'customer');
    assert.equal(editedProject.version, 2);
    assert.equal(await repository.getProject(otherInstallerId, projectId), null);
    assert.equal(await repository.updateProject(otherInstallerId, projectId, 2, { title: 'Foreign edit' }), null);
    const savedAppliances = await repository.replaceProjectAppliances(installerId, projectId, 2, [
      { name: 'Freezer', category: 'Appliance', qty: 1, watts: 240, hoursPerDay: 8, hoursInWindow: 4, isMotor: true, surgeMult: 3 },
      { name: 'LED lamp', category: 'Lighting', qty: 2, watts: 10, hoursPerDay: 6, hoursInWindow: 3 }
    ]);
    assert.equal(savedAppliances.projectVersion, 3);
    assert.deepEqual(savedAppliances.appliances.map((row) => Number(row.position)), [0, 1]);
    assert.deepEqual((await repository.listProjectAppliances(installerId, projectId)).map((row) => row.name), ['Freezer', 'LED lamp']);
    assert.equal(await repository.replaceProjectAppliances(otherInstallerId, projectId, 3, []), null);
    const quote = await pool.query(
      `INSERT INTO "${schema}".quotes (project_id, installer_id, number) VALUES ($1, $2, $3) RETURNING id`,
      [projectId, installerId, `Q-${randomUUID()}`]
    );
    const quoteVersion = await pool.query(
      `INSERT INTO "${schema}".quote_versions (quote_id, version, sizing_version, assumptions, subtotal_kobo, total_kobo, cost_total_kobo, sent_at)
       VALUES ($1, 1, 'test-v1', '{}', 100, 100, 80, now()) RETURNING id`,
      [quote.rows[0].id]
    );
    const accepted = await acceptLatestQuote(pool, portalToken, { schema });
    assert.equal(accepted.alreadyAccepted, false);
    assert.equal((await acceptLatestQuote(pool, portalToken, { schema })).alreadyAccepted, true);
    const projectAfterCustomerAction = await repository.getProject(installerId, projectId);
    assert.equal(projectAfterCustomerAction.status, 'accepted');
    assert.equal(projectAfterCustomerAction.version, 3);
    const invoiceInput = {
      quoteVersionId: quoteVersion.rows[0].id,
      stages: [
        { label: 'Deposit', amountKobo: 60, dueDate: new Date().toISOString().slice(0, 10) },
        { label: 'Balance', amountKobo: 40, dueDate: new Date().toISOString().slice(0, 10) }
      ],
      idempotencyKey: randomUUID()
    };
    await assert.rejects(createInvoice(pool, otherInstallerId, { ...invoiceInput, idempotencyKey: randomUUID() }, { schema }), (error) => error.code === 'not_found');
    const [issuedInvoice, repeatedInvoice] = await Promise.all([
      createInvoice(pool, installerId, invoiceInput, { schema }),
      createInvoice(pool, installerId, invoiceInput, { schema })
    ]);
    assert.deepEqual(repeatedInvoice, issuedInvoice);
    assert.equal(issuedInvoice.invoice.status, 'issued');
    assert.equal(issuedInvoice.stages.reduce((sum, row) => sum + Number(row.amount_kobo), 0), 100);
    const stage = { rows: [issuedInvoice.stages[0]] };
    await assert.rejects(recordPayment(pool, otherInstallerId, {
      stageId: stage.rows[0].id,
      amountKobo: 1,
      method: 'cash',
      idempotencyKey: randomUUID()
    }, { schema }), (error) => error.code === 'not_found');
    const notice = await createTransferNotice(pool, portalToken, {
      stageId: stage.rows[0].id,
      amountKobo: 60,
      reference: `NOTICE-${randomUUID()}`,
      senderName: 'Test Customer'
    }, { schema });
    const paymentCountBeforeConfirmation = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".payments`);
    assert.equal(paymentCountBeforeConfirmation.rows[0].count, 0);
    await assert.rejects(resolveTransferNotice(pool, otherInstallerId, {
      noticeId: notice.id,
      decision: 'accepted',
      idempotencyKey: randomUUID()
    }, { schema }), (error) => error.code === 'not_found');
    const afterForeignNoticeAttempt = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".payments`);
    assert.equal(afterForeignNoticeAttempt.rows[0].count, 0);
    const paymentInput = {
      stageId: stage.rows[0].id,
      amountKobo: 60,
      method: 'manual_transfer',
      reference: notice.reference,
      idempotencyKey: randomUUID()
    };
    const noticeDecisionInput = { noticeId: notice.id, decision: 'accepted', idempotencyKey: randomUUID() };
    const [firstDecision, repeatedDecision] = await Promise.all([
      resolveTransferNotice(pool, installerId, noticeDecisionInput, { schema }),
      resolveTransferNotice(pool, installerId, noticeDecisionInput, { schema })
    ]);
    assert.deepEqual(repeatedDecision, firstDecision);
    assert.equal(firstDecision.notice.status, 'accepted');
    assert.equal(firstDecision.notice.payment_id, firstDecision.payment.id);
    const firstPayment = firstDecision;
    assert.equal(firstPayment.balanceKobo, 40);
    assert.equal(firstPayment.overpaid, false);
    const payment = firstPayment.payment;
    const retryKey = randomUUID();
    const retriedReference = await recordPayment(pool, installerId, { ...paymentInput, idempotencyKey: retryKey }, { schema });
    assert.equal(retriedReference.payment.id, payment.id);
    assert.equal(retriedReference.balanceKobo, 40);
    await assert.rejects(recordPayment(pool, randomUUID(), { ...paymentInput, idempotencyKey: retryKey }, { schema }), (error) => error.code === 'idempotency_conflict');
    const rejectedNotice = await createTransferNotice(pool, portalToken, {
      stageId: stage.rows[0].id,
      amountKobo: 10,
      reference: `REJECT-${randomUUID()}`,
      senderName: 'Test Customer'
    }, { schema });
    const beforeRejectCount = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".payments`);
    const rejection = await resolveTransferNotice(pool, installerId, {
      noticeId: rejectedNotice.id,
      decision: 'rejected',
      idempotencyKey: randomUUID()
    }, { schema });
    assert.equal(rejection.notice.status, 'rejected');
    assert.equal(rejection.notice.payment_id, null);
    const afterRejectCount = await pool.query(`SELECT count(*)::integer AS count FROM "${schema}".payments`);
    assert.equal(afterRejectCount.rows[0].count, beforeRejectCount.rows[0].count);
    const [secondProject, thirdProject] = await Promise.all([
      createProject(pool, installerId, { customerId, title: 'Second active project', idempotencyKey: randomUUID() }, { schema }),
      createProject(pool, installerId, { customerId, title: 'Third active project', idempotencyKey: randomUUID() }, { schema })
    ]);
    assert.equal(secondProject.project.status, 'survey');
    assert.equal(thirdProject.project.status, 'survey');
    await assert.rejects(createProject(pool, installerId, { customerId, title: 'Fourth active project', idempotencyKey: randomUUID() }, { schema }), (error) => error.status === 402 && error.code === 'plan_limit');
    const otherProject = await createProject(pool, otherInstallerId, { customerId, title: 'Foreign customer', idempotencyKey: randomUUID() }, { schema }).catch((error) => error);
    assert.equal(otherProject.code, 'customer_not_found');
    const reversalInput = { paymentId: payment.id, amountKobo: 50, note: 'Correction', idempotencyKey: randomUUID() };
    const [firstReversal, repeatedReversal] = await Promise.all([
      reversePayment(pool, installerId, reversalInput, { schema }),
      reversePayment(pool, installerId, reversalInput, { schema })
    ]);
    assert.deepEqual(repeatedReversal, firstReversal);
    assert.equal(firstReversal.payment.kind, 'reversal');
    assert.equal(firstReversal.balanceKobo, 90);
      const directReversalAttempts = await Promise.allSettled([1, 2].map(() =>
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by)
           VALUES ($1, 'reversal', 6, $2, 'manual_transfer', $3) RETURNING id`,
          [stage.rows[0].id, payment.id, installerId]
        )
      ));
      assert.equal(directReversalAttempts.filter((result) => result.status === 'fulfilled').length, 1, 'only one concurrent direct reversal may consume the remaining balance');
      assert.equal(directReversalAttempts.filter((result) => result.status === 'rejected').length, 1);
    await assert.rejects(reversePayment(pool, installerId, {
      ...reversalInput,
        amountKobo: 5,
      idempotencyKey: randomUUID()
    }, { schema }), (error) => error.code === 'amount_exceeds_remaining');
    await assert.rejects(reversePayment(pool, otherInstallerId, {
      ...reversalInput,
      idempotencyKey: randomUUID()
    }, { schema }), (error) => error.code === 'not_found');
    const client = await pool.connect();
    try {
      const sql = await fs.readFile(path.join(__dirname, '..', 'scripts', 'invariants.sql'), 'utf8');
      const queries = parseInvariantQueries(sql);
      await assertDatabaseInvariants({ client, schema, queries });
      await assert.rejects(pool.query(`UPDATE "${schema}".payments SET amount_kobo = 1 WHERE id = $1`, [payment.id]), /append-only/);
      await assert.rejects(pool.query(`DELETE FROM "${schema}".payments WHERE id = $1`, [payment.id]), /append-only/);
      await assert.rejects(pool.query(`TRUNCATE "${schema}".payments CASCADE`), /TRUNCATE on payments is not allowed/);
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by)
           VALUES ($1, 'reversal', 61, $2, 'manual_transfer', $3)`,
          [stage.rows[0].id, payment.id, installerId]
        ),
        /reversal exceeds the remaining receipt amount/
      );
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by)
           VALUES ($1, 'reversal', 1, $2, 'manual_transfer', $3)`,
          [stage.rows[0].id, firstReversal.payment.id, installerId]
        ),
        /reversal must refer to an existing receipt/
      );
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by)
           VALUES ($1, 'reversal', 1, $2, 'manual_transfer', $3)`,
          [issuedInvoice.stages[1].id, payment.id, installerId]
        ),
        /reversal must use the original receipt stage/
      );
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, reverses_id, method, confirmed_by)
           VALUES ($1, 'reversal', 1, $2, 'cash', $3)`,
          [stage.rows[0].id, payment.id, installerId]
        ),
        /reversal must use the original receipt method/
      );
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, method, confirmed_by, provider_fee_kobo)
           VALUES ($1, 'receipt', 1, 'cash', $2, -1)`,
          [stage.rows[0].id, installerId]
        ),
        /payments_provider_fee_nonnegative/
      );
      await assert.rejects(
        pool.query(
          `INSERT INTO "${schema}".payments (stage_id, kind, amount_kobo, method, confirmed_by, provider_event_id)
           VALUES ($1, 'receipt', 1, 'cash', $2, $3)`,
          [stage.rows[0].id, installerId, `event-${randomUUID()}`]
        ),
        /payments_provider_event_has_provider/
      );
      await assertDatabaseInvariants({ client, schema, queries });
    } finally {
      client.release();
    }
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool.end();
  }
});
