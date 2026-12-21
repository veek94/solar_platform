# Relational cutover checks

The relational backfill verifier is a read-only gate between backfilling the legacy workspace snapshot and switching application reads and writes to normalized tables. It does not create schema objects, run migrations, write rows, or enable cutover.

## Required inputs

- A consistent, encrypted copy of the source `store.json` from the same point in time as its project media.
- The existing production database connection and `DATABASE_SCHEMA`.
- `DATA_ENCRYPTION_KEY`, `FIELD_KEYS`, and `FIELD_KEY_ACTIVE` configured in the environment running the command. Do not put secret values in shell history or commit them.
- For file-backed media, the matching `DATA_DIR`. For PostgreSQL-backed media, set `STORAGE_BACKEND=postgres` so the verifier loads the legacy media records from PostgreSQL.

For a PostgreSQL-backed workspace, create the encrypted snapshot artifact with `npm run export:relational-source -- <new-encrypted-backup.json>`. This read-only command selects and authenticates the existing encrypted workspace row, then creates a new file with exclusive-create semantics; it does not create tables, run migrations, seed an empty snapshot, or modify PostgreSQL. It does not copy photos: leave the same database available so preflight can validate the snapshot's photo references against PostgreSQL media. The export is a point-in-time row copy. If workspace or media changes before backfill, the preflight and locked backfill consistency checks must pass; any mismatch stops the process.

## Sequence

1. For PostgreSQL source storage, create a new encrypted source artifact with `npm run export:relational-source -- <new-encrypted-backup.json>`. For file source storage, take a consistent encrypted snapshot and media backup instead.
2. Run the existing read-only source check: `npm run preflight:relational -- <verified-store-backup.json>`.
3. After resolving every blocker, run the one-time relational backfill: `npm run backfill:relational -- <verified-store-backup.json>`.
4. Run the new read-only destination check: `npm run verify:relational -- <verified-store-backup.json>`.
5. Proceed with a separately reviewed application cutover only if the verifier reports `"verified": true` for every installer. A mismatch means stop and reconcile; do not retry by overwriting relational rows.

The verifier confirms that all expected migration versions and checksums are applied, each installer's backfill receipt matches the supplied source snapshot and media, relational row counts match the source-derived mapping, and quote and invoice financial invariants still hold. When the current app stores media in PostgreSQL, the backfill preserves its original photo rows for the still-active snapshot-backed app and adds normalized-ID copies. The verifier checks both copies until the app cutover. It prints per-installer verification results and a source SHA-256 digest, but no installer PII, credential, or raw session token.

Before inserting normalized rows, each backfill transaction decrypts the current PostgreSQL workspace snapshot and confirms that the supplied installer and session state still match it. It holds a shared lock on that snapshot row until commit, and a shared lock on the project-media table while it validates and copies media. This prevents a concurrent workspace save or PostgreSQL media write from making the backfill stale mid-transaction. Schedule backfills in a maintenance window: writes to that snapshot row and project-media table can wait until the transaction completes. For file-backed media, keep the media directory and source backup unchanged for the duration of the run; PostgreSQL cannot lock external files. The production source backup must still be consistent with its media, and a mismatch now stops the transaction instead of writing a partial cutover dataset.

Passing this command is necessary but not sufficient for a production cutover. It does not prove the backup was taken during a write freeze, compare live app behavior against every route, or replace a restore drill. The app still uses the encrypted workspace snapshot as its active read/write store. A future cutover must switch all relevant routes together, verify photo access through the normalized IDs, remove duplicate legacy media only after snapshot reads stop, and pass PostgreSQL integration, reconciliation, and restore acceptance.

## Current Render production gate (checked 2026-12-21)

The Render dashboard currently shows `solar-platform-db` as **Available**, PostgreSQL 18.7 Free, with a stated expiry of **January 6, 2027** unless upgraded. On the live Recovery page, both **Restore database** and **Create export** are disabled and the page says backups and point-in-time recovery require a paid compute plan. The `solar_platform` web service is also Free, and Render says Auto-Deploy is disabled. The app service environment contains `DATABASE_URL`, `DATA_ENCRYPTION_KEY`, `DATABASE_SCHEMA`, and `DATABASE_SSL_MODE` variables; no values are copied into this runbook.

No production backup, export, migration, or restore has been run. A paid plan is not required just to make a logical dump: Render's [backup guide](https://render.com/docs/postgresql-backups) explicitly supports running `pg_dump` from a local machine for Free databases. Use the external connection URL with TLS, store the dump in an approved protected location, record a checksum, and restore it into a separate empty PostgreSQL database before using it as cutover evidence. Never restore into the active production schema. The whole-database dump includes both the encrypted workspace snapshot and project-media rows; the narrower `export:relational-source` command exports only the snapshot and must not be treated as a full backup. Do not run the relational migration against production until the backup and restore path is confirmed. Dashboard exports and PITR remain unavailable on the current Free plan.
