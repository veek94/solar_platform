# Relational cutover checks

The relational backfill verifier is a read-only gate between backfilling the legacy workspace snapshot and switching application reads and writes to normalized tables. It does not create schema objects, run migrations, write rows, or enable cutover.

## Required inputs

- A consistent, encrypted copy of the source `store.json` from the same point in time as its project media.
- The existing production database connection and `DATABASE_SCHEMA`.
- `DATA_ENCRYPTION_KEY`, `FIELD_KEYS`, and `FIELD_KEY_ACTIVE` configured in the environment running the command. Do not put secret values in shell history or commit them.
- For file-backed media, the matching `DATA_DIR`. For PostgreSQL-backed media, set `STORAGE_BACKEND=postgres` so the verifier loads the legacy media records from PostgreSQL.

## Sequence

1. Run the existing read-only source check: `npm run preflight:relational -- <verified-store-backup.json>`.
2. After resolving every blocker, run the one-time relational backfill: `npm run backfill:relational -- <verified-store-backup.json>`.
3. Run the new read-only destination check: `npm run verify:relational -- <verified-store-backup.json>`.
4. Proceed with a separately reviewed application cutover only if the verifier reports `"verified": true` for every installer. A mismatch means stop and reconcile; do not retry by overwriting relational rows.

The verifier confirms that all expected migration versions and checksums are applied, each installer's backfill receipt matches the supplied source snapshot and media, relational row counts match the source-derived mapping, and quote and invoice financial invariants still hold. When the current app stores media in PostgreSQL, the backfill preserves its original photo rows for the still-active snapshot-backed app and adds normalized-ID copies. The verifier checks both copies until the app cutover. It prints per-installer verification results and a source SHA-256 digest, but no installer PII, credential, or raw session token.

Passing this command is necessary but not sufficient for a production cutover. It does not prove the backup was taken during a write freeze, compare live app behavior against every route, or replace a restore drill. The app still uses the encrypted workspace snapshot as its active read/write store. A future cutover must switch all relevant routes together, verify photo access through the normalized IDs, remove duplicate legacy media only after snapshot reads stop, and pass PostgreSQL integration, reconciliation, and restore acceptance.
