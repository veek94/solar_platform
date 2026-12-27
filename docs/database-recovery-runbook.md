# Sunwise database recovery before January 6, 2027

The December 27 owner-authorized Render inspection reported PostgreSQL 18.7 on the Free tier, expiring January 6, 2027. The dashboard offered neither managed exports nor point-in-time recovery. Confirm the expiry in Render before scheduling an approved export. [Render Free limits](https://render.com/docs/free) · [Render logical backup instructions](https://render.com/docs/postgresql-backups#exporting-with-pg_dump)

## Prepare the recovery environment

- Use PostgreSQL 18 client binaries and an empty isolated PostgreSQL 18 database. Verify the client versions with `pg_dump --version` and `pg_restore --version`. Use a nonproduction project, separate login, and a loopback connection for rehearsal. Prepare a new nonproduction encryption key for synthetic data only.
- Put dumps in an access-controlled encrypted volume. Keep the production `DATA_ENCRYPTION_KEY` in a separate approved secret store, with a named recovery owner and a tested access procedure. Record the deployed commit, `DATABASE_SCHEMA`, backend mode, and file storage paths in an access-controlled manifest. Record neither connection strings nor keys in the manifest.
- Supply database credentials through a restricted PostgreSQL password file and host, port, user, and database through local libpq settings. Use TLS with server verification for the actual export, according to the provider’s connection documentation. Avoid passwords in command lines, transcripts, environment dumps, and shell history.
- Seed an isolated source with a synthetic installer and project, an invoice with a partial payment, a revocable customer link, and one media upload. Capture source counts for the configured schema and check expected migration versions. This rehearsal requires two isolated databases so an export cannot accidentally be restored over its source.

## Dump and verify

After the owner separately authorizes a production export, run the following from a protected encrypted directory. For rehearsal, configure the source to point at the synthetic database. Use a unique filename every run.

```powershell
$archive = 'sunwise-2027-01-02.dump'
if (Test-Path -LiteralPath $archive) { throw 'Choose a new backup filename.' }
pg_dump --format=custom --no-owner --no-privileges --file=$archive
if ($LASTEXITCODE -ne 0) { throw 'The database dump failed.' }
pg_restore --list $archive
if ($LASTEXITCODE -ne 0) { throw 'The archive could not be read.' }
Get-FileHash -Algorithm SHA256 -LiteralPath $archive
```

Record the checksum and compare it after copying to a second protected location. Confirm the archive contains the configured schema, the encrypted workspace snapshot and media table, and any relational migrations/tables the deployment uses. The database archive does not automatically capture files stored outside PostgreSQL. Inventory configured filesystem mounts, KYC attachments and any external object storage separately, then preserve authorized data and object version manifests using the same retention and access rules.

## Restore and prove the result

Disconnect the export credentials. Configure libpq for the isolated restore destination and verify its host, database name, and current user before restoring. The database must be empty and must never be the production database. Restore only a trusted archive.

```powershell
psql --no-psqlrc --command='select current_database(), current_user, inet_server_addr();'
pg_restore --single-transaction --exit-on-error --no-owner --no-privileges --dbname=sunwise_recovery_rehearsal $archive
if ($LASTEXITCODE -ne 0) { throw 'Restore failed; do not promote this restore.' }
```

Compare schema and table counts, including workspace and media rows, to the source manifest. Start the matching app commit against the restored database with the matching escrowed key, using a private nonproduction environment. Disable outbound WhatsApp, email and real payment integrations. Verify login, project totals, invoice balance, media retrieval, and customer-link scope with synthetic fixtures first. For a real backup, an authorized owner must repeat the verification in a restricted environment and record date, checksum, elapsed time, test results and verifier without customer details.

## Hosting decision before expiry

A logical dump buys time for recovery. A durable destination needs enough space above the current data and media size, a supported PostgreSQL version, compatible extensions, automated backups that can actually be restored, and a named operator. Compare a managed PostgreSQL plan with backup retention against PostgreSQL on already-owned durable infrastructure with scheduled off-site backups. A free tier is suitable only after confirming expiry, limits and recovery terms. Rehearse on an isolated target and obtain separate approval for settings changes, write freeze, final export, cutover, and rollback. Keep the old source available throughout the agreed rollback window where the provider allows it.

**Verification status.** On December 27 a local loopback PostgreSQL 18.7 rehearsal used separate source and restore databases and synthetic fixtures. The custom archive and a separate copy had matching SHA-256 hashes. `pg_restore --list` contained the workspace, media, and configuration tables. A single-transaction restore recovered the encrypted installer workspace, scoped media retrieval, customer-link record and a ₦750 balance on a ₦1,000 invoice with ₦250 paid. Rehearsal archive SHA-256 was `cf69a85979346a113870cc6456ced81b93fc1d5eee7577934fcc90f518e02a09`. The server was stopped after testing. No production export, migration, backup checksum, restore, or live recovery verification has been performed. [PostgreSQL 18 pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [PostgreSQL 18 pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)
