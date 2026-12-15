'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const migrationPath = path.join(__dirname, '..', 'server', 'db', 'migrations', '006_legacy_profile_and_invoice_history.sql');
const entityIdsMigrationPath = path.join(__dirname, '..', 'server', 'db', 'migrations', '007_legacy_financial_entity_ids.sql');
const backfillReceiptMigrationPath = path.join(__dirname, '..', 'server', 'db', 'migrations', '008_legacy_backfill_receipts.sql');
const workspaceStateMigrationPath = path.join(__dirname, '..', 'server', 'db', 'migrations', '009_legacy_workspace_state.sql');
const installerSecurityStateMigrationPath = path.join(__dirname, '..', 'server', 'db', 'migrations', '010_installer_security_state.sql');

test('forward migration preserves installer business identity and invoice revision links', () => {
  const sql = fs.readFileSync(migrationPath, 'utf8');
  assert.match(sql, /ALTER TABLE installers[\s\S]*ADD COLUMN installer_name text/i);
  assert.match(sql, /ADD COLUMN business_phone_enc bytea/i);
  assert.match(sql, /ADD COLUMN business_address_enc bytea/i);
  assert.match(sql, /ADD COLUMN service_area text/i);
  assert.match(sql, /ALTER TABLE invoices[\s\S]*ADD COLUMN supersedes_id uuid REFERENCES invoices\(id\)/i);
  assert.match(sql, /ALTER TABLE invoice_stages ALTER COLUMN reference_code DROP NOT NULL/i);
  assert.match(sql, /CREATE INDEX invoices_supersedes_idx ON invoices \(supersedes_id\)/i);
});

test('forward migrations map financial child IDs and record atomic backfill receipts', () => {
  const entitySql = fs.readFileSync(entityIdsMigrationPath, 'utf8');
  assert.match(entitySql, /quote_version/);
  assert.match(entitySql, /invoice_stage/);
  assert.match(entitySql, /payment/);
  const receiptSql = fs.readFileSync(backfillReceiptMigrationPath, 'utf8');
  assert.match(receiptSql, /CREATE TABLE legacy_backfills/);
  assert.match(receiptSql, /source_sha256 bytea NOT NULL CHECK \(octet_length\(source_sha256\) = 32\)/);
  assert.match(receiptSql, /entity_counts jsonb NOT NULL/);
});

test('workspace migration preserves project conversations, journal metadata and account defaults', () => {
  const sql = fs.readFileSync(workspaceStateMigrationPath, 'utf8');
  assert.match(sql, /ADD COLUMN installation_progress jsonb/i);
  assert.match(sql, /ADD COLUMN customer_request jsonb/i);
  assert.match(sql, /ADD COLUMN budget_options jsonb/i);
  assert.match(sql, /ALTER TABLE messages[\s\S]*ADD COLUMN invoice_id uuid REFERENCES invoices\(id\)/i);
  assert.match(sql, /CREATE TABLE installer_preferences/i);
  assert.match(sql, /CREATE TABLE copilot_state/i);
  assert.match(sql, /messages_enc bytea NOT NULL/i);
  assert.match(sql, /CREATE TABLE project_journal_entries/i);
  assert.match(sql, /note_enc bytea NOT NULL/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS sunwise_project_media/i);
  assert.match(sql, /NEW\.budget_options, NEW\.validity/i);
  for (const entity of ['message', 'notice', 'customer_link', 'design', 'journal_entry', 'project_photo']) assert.match(sql, new RegExp(`'${entity}'`));
});

test('installer security migration preserves reset, contact, WhatsApp, and KYC state safely', () => {
  const sql = fs.readFileSync(installerSecurityStateMigrationPath, 'utf8');
  assert.match(sql, /ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK \(version > 0\)/i);
  assert.match(sql, /ADD COLUMN first_quote_reached_customer_at timestamptz/i);
  assert.match(sql, /CREATE TABLE installer_account_state/i);
  assert.match(sql, /password_reset_hash bytea[\s\S]*octet_length\(password_reset_hash\) = 32/i);
  assert.match(sql, /contact_challenges_enc bytea/i);
  assert.match(sql, /whatsapp_consent_enc bytea/i);
  assert.match(sql, /whatsapp_inbox_enc bytea/i);
  assert.match(sql, /CREATE TABLE installer_identity_submissions/i);
  assert.match(sql, /status text NOT NULL CHECK \(status IN \('Pending verification', 'Verified', 'Needs changes'\)\)/i);
  assert.match(sql, /review_metadata_enc bytea NOT NULL/i);
  assert.match(sql, /documents_enc bytea NOT NULL/i);
});
