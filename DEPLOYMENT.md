# Deployment and production readiness

## Current status

The server now supports a PostgreSQL backend for production and an encrypted JSON file backend for local development or single-instance compatibility. PostgreSQL stores an AES-256-GCM encrypted state payload and serializes writes with a transaction row lock, so multiple app instances do not overwrite one another. The payload is still one shared document: writes serialize globally, and this design will become a throughput and size limit as the business grows.

The application is not ready for a public launch until a managed PostgreSQL service, HTTPS domain, automated database backups, and a restore drill are configured. Account recovery, operational monitoring, incident response, and a qualified security review are also still needed. Validate the system-sizing assumptions and invoice wording with qualified installers and local accounting requirements.

## Monthly AI budgets

Production requires a provider key, daily USD budget and exact model rates, plus a monthly policy. If both database settings `ai_prices` and `ai_caps` are absent, set `SUNWISE_AI_MONTHLY_JSON` on the service and any separate AI workers. Use the format in `.env.example`. Set `koboPerUsd` to the accounting rate in kobo per dollar and each `capsKobo` value to the monthly allowance per installer in kobo (100 kobo = ₦1). A zero cap blocks spending on that plan. The app converts the daily model rates and rounds each rate up to a whole kobo. Review the conversion rate when prices or exchange rates change.

Database policies take precedence. If only one database setting exists, finish provisioning both with the authenticated platform configuration API. A missing model, invalid policy or database error blocks production AI calls. Check `monthlySpendConfigured` and `configured` on the signed-in `/api/copilot/status` response without logging the response body. A supplier price CSV can still be reviewed without AI when setup is incomplete.

## Source control and hosting choice

### Render service settings

For the Render service at `https://solar-platform-eub2.onrender.com`, set `PUBLIC_ORIGIN` to that exact origin. Put the web service and its Postgres database in the same region, then set `DATABASE_URL` to the database's **Internal Database URL**. If startup reports `self-signed certificate`, set `DATABASE_SSL_MODE=require` after deploying code that supports that setting. This keeps TLS encryption enabled and accepts Render's self-signed internal certificate; do not use this mode for an untrusted/public database endpoint. Keep `sslmode=disable` out of the URL. Render's [Postgres connection docs](https://render.com/docs/postgresql-creating-connecting) document the internal URL and self-signed certificate behavior. Updating environment variables in Render triggers a redeploy; verify the next log reaches `Sunwise is available` and the service health check passes.

GitHub stores the project source code; Vercel and Render host deployments. They are different parts of the setup, and a GitHub repository is optional when deploying with the Vercel CLI. Vercel documents direct CLI deployment with `vercel` and `vercel --prod` ([CLI deployment guide](https://vercel.com/docs/projects/deploy-from-cli)).

This codebase currently starts a conventional Node.js HTTP server with `server.js`, and is prepared for a long-running Node.js service backed by PostgreSQL. Use Render or another host that runs a persistent Node.js web service for the current architecture. Vercel's Node.js runtime runs function entrypoints ([Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js)); deploying this app there requires adapting its server routes to Vercel Functions and connecting them to a separate managed PostgreSQL database. Do not treat a successful CLI upload as proof that the current server is compatible or production-ready.

## PostgreSQL production setup

Use Node.js 24 or 26. Install locked dependencies with `npm ci`. Create a managed PostgreSQL database in the same region as the web service, require TLS, enable automated backups or point-in-time recovery, and keep a separate protected copy of the application encryption key. Configure the app to use the provider's private/internal database URL. Restrict public database access; if you migrate from your computer using an external URL, allow only your current IP temporarily, then remove that rule and switch the deployed service to the internal URL.

Use [.env.example](.env.example) as a variable checklist, then set values in the hosting provider's secret/configuration panel. It is only a reference file; the server does not load dotenv files. Do not commit secrets to this repository:

- `NODE_ENV=production`
- `NODE_VERSION=24.22.1` when the hosting provider needs an explicit Node.js runtime pin
- `PUBLIC_ORIGIN=https://your-real-domain.example`
- `DATABASE_URL` with a PostgreSQL connection URL
- `DATA_ENCRYPTION_KEY` containing base64 encoding of exactly 32 cryptographically random bytes
- `KYC_RETENTION_DAYS=730` to remove installer-submitted government IDs from active app data after two years. Publish this period in the privacy notice and account for encrypted copies retained by provider backups.
- `KYC_REVIEWER_INSTALLER_ID` set to the immutable ID of one existing, designated platform admin account. Copy the ID from that account's settings. Production review access is bound to this ID, not an unverified email address. Only that authenticated account can access the human review queue or download encrypted ID documents; the app never approves submissions automatically. Do not use the review account to submit its own documents.
- `KYC_PRODUCTION_ENABLED=true` explicitly opens production identity verification. On Render, keep `FEATURE_ID_UPLOAD=false` and use `KYC_IN_PERSON_REVIEW=true` for in-person checks. In-person mode closes the upload and document download routes, including if a stale upload flag is present.
- Publish the in-person privacy notice and terms through the public business settings before opening requests. Confirm the designated reviewer and test with synthetic accounts. Installers request a check in Account settings and arrange it with the public contact email. The reviewer checks the original document in person and records the outcome from the review queue. In-person records hold status, timestamps and the reviewer account ID. In-person requests and results expire after 730 days from the request or most recent reviewer decision, respectively. `KYC_RETENTION_DAYS` is for the legacy file flow.
- Sunwise serves `/privacy` and `/terms`. Set `SUNWISE_PUBLIC_BUSINESS_JSON` to a JSON object with `registeredName`, `registrationNumber`, `businessAddress`, `contactEmail`, `whatsappE164`, `privacyUrl` and `termsUrl`. A saved `public_business` configuration takes precedence.
- Government ID review is optional for workspace access. Email and business-phone verification are required; government ID submission and human review are available separately.
- `RESEND_API_KEY` and `RESEND_FROM` to send verification and password-recovery emails through Resend's HTTPS API. Verify the sending domain in Resend and use a sender address on that domain. This works on Render Free because it uses HTTPS. When these are set, Resend is preferred over SMTP.
- Alternatively, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` on a host that allows outbound SMTP. Use port 587 with `SMTP_SECURE=false` for STARTTLS, or port 465 with `SMTP_SECURE=true`. Render Free blocks outbound SMTP on ports 465 and 587; use the HTTPS API instead.
- `OPENAI_API_KEY` to enable the optional AI copilot, supplier-file catalog import, and cited manufacturer datasheet lookup; set `OPENAI_MODEL` only when you need to override the default. `OPENAI_SEARCH_MODEL` optionally selects a Responses API model that supports `web_search` for datasheet searches; when blank, it uses `OPENAI_MODEL`. Keep the key in the host's secret manager. The UI requests explicit installer consent before sending prompts, limited project context, supplier files, or item category/brand/model/capacity/unit for a datasheet search. Datasheet suggestions include provider citations, require installer review, and only fill the unsaved form after an explicit apply action; saving remains a separate step. The Responses API request sets `store:false`, but confirm your provider's current abuse-monitoring and file-processing retention terms before enabling the feature for sensitive supplier data. Web searches and model use may incur provider charges.
- `DATABASE_SCHEMA` if the database should use a schema other than `public` (optional)
- `DATABASE_CA_FILE` if the provider requires a custom server CA certificate (optional)
- `DATABASE_SSL_MODE=verify-full` by default; set to `require` only for a trusted private database endpoint whose TLS certificate is self-signed and cannot be supplied through `DATABASE_CA_FILE`. `require` keeps TLS encryption but does not authenticate the server certificate.
- `TRUST_PROXY=true` only when a trusted host proxy sets/appends `X-Forwarded-For`; for Render, enable it so IP-based throttles use the visitor address forwarded by Render
- Persistent request throttles use configurable defaults of 30 logins per IP per 15 minutes, 3 phone codes per destination per hour, 10 ID submissions per installer per day, 30 copilot/catalog/datasheet AI calls per installer per hour, 10 WhatsApp AI survey drafts per installer per hour, 120 AI calls per installer per UTC day across all of those features, and 60 customer-portal actions per IP and link per 10 minutes. `LOGIN_IP_LIMIT`, `SMS_VERIFICATION_LIMIT`, `ID_UPLOAD_DAILY_LIMIT`, `AI_CALLS_HOURLY_LIMIT`, `AI_CALLS_DAILY_LIMIT`, and `PORTAL_ACTION_LIMIT` override their corresponding configurable limits; WhatsApp AI has a fixed 10-per-hour cap. Counters are stored as hashes in the shared encrypted workspace state and expire after 24 hours. These request caps bound call volume; they are not a provider-billing dollar limit.
- Login failures are locked per normalized account after five attempts; the first lock lasts one minute and exponentially backs off to a 15-minute cap. Locks persist across process restarts.
- `PORT` is assigned by the hosting platform; `4173` is only the local-development fallback
- `HOST=0.0.0.0` if the platform requires an explicit bind address

PostgreSQL is the default production backend. Startup fails if the HTTPS origin, database URL, or encryption key is missing. Production connections require TLS; `sslmode=disable` is rejected. Certificate and hostname validation are enabled by default, and the server supports `sslrootcert` or `DATABASE_CA_FILE` for a custom CA. Render Postgres internal endpoints can use self-signed certificates: when the web service and database are in the same Render region, prefer the database's internal URL and set `DATABASE_SSL_MODE=require` so traffic remains encrypted without rejecting that self-signed certificate. Use this only for the trusted private endpoint; use `verify-full` for publicly reachable endpoints. Connections and statements have bounded timeouts so database or lock stalls fail instead of leaving requests waiting indefinitely. Keep provider credentials and the encryption key in the host's secret manager. Losing the encryption key makes the application data unrecoverable.

### Versioned relational schema (staged migration)

The forward-only SQL schema in `server/db/migrations` is an additive foundation for the relational repository rollout. Apply it explicitly with `npm run migrate-schema` against a disposable database first, using the same `DATABASE_URL`, `DATABASE_SCHEMA`, and TLS settings as the service. The runner serializes concurrent migration attempts, wraps each numbered migration in a transaction, records SHA-256 checksums, and rejects edits to an already-applied migration. It does not import or alter the current encrypted workspace-state row, and it is not invoked automatically at app startup. Keep the current app on its existing data path until a backfill and cutover plan has been reviewed against a production backup and tested on a restored copy; never point this command at production as a substitute for that migration rehearsal. `npm run check-invariants` runs the zero-row financial and accepted-quote checks in `scripts/invariants.sql`; run it after restores and database migration rehearsals.

`npm run preflight:relational -- <store.json>` performs a read-only shape and reconciliation check before a normalized relational backfill. It prints counts and row-level blocker codes only; it does not print installer/customer values, connect to PostgreSQL, or change the source. Encrypted source snapshots or journal media require `DATA_ENCRYPTION_KEY`. When the workspace has journal photos, set `DATA_DIR` to the source persistent volume so the preflight can verify each encrypted file under `project-media`; an unverified or missing photo stops the migration. For a PostgreSQL-backed source, the backfill transaction checks and copies the old media records itself.

The transactional `npm run backfill:relational -- <store.json>` applies migrations 001–009 and writes installer, customer, inventory, project, survey/design, quote history, invoice, payment, message, customer-link, payment-notice, preference, copilot, and journal rows on a **disposable restored database**. It requires `DATABASE_URL`, `FIELD_KEYS`, and `FIELD_KEY_ACTIVE`; encrypted source snapshots and journal media require `DATA_ENCRYPTION_KEY`, and file-backed media also requires `DATA_DIR`. It encrypts contacts, journal notes, photo names and copilot transcripts, copies encrypted photo payloads into the destination media table, preserves quote and invoice revision links, and records a source hash including media payloads. Before writing the completion receipt, the transaction compares counts in every normalized installer-owned table against the validated source mapping and checks persisted quote-line totals, invoice-stage totals, and paid/partial invoice balances. Any mismatch rolls back the transaction. An identical retry safely skips; a changed snapshot requires reconciliation. It stops if normalized rows already exist without a receipt. This is a backfill tool only: it does not switch app reads or writes away from the encrypted workspace snapshot. A successful local run is not evidence of PostgreSQL acceptance; a restored-database rehearsal and explicit financial reconciliation are still required before any cutover.

### Relational background worker (T21)

After the relational migrations are applied in a staging database, create a separate Render Background Worker from the same repository and branch. Use `npm ci` as the build command and `npm run worker` as the start command. Copy `DATABASE_URL`, `DATABASE_SCHEMA` (if used), and `DATABASE_SSL_MODE` from the web service, and set `NODE_ENV=production`. Do not point it at production invoices until the T11 data backfill/cutover has been rehearsed. The worker currently queues daily Lagos-time reminder scans and deduplicated WhatsApp delivery jobs; it does not send customer messages. WhatsApp delivery still requires the T25 provider integration and approved templates. The queue's PostgreSQL concurrency, retry, dedupe and lease-reaper integration test runs only when `TEST_POSTGRES_URL` is supplied.

Relational installer business phone/address, customer contacts, and lead contact columns use `server/security.js` AES-256-GCM envelopes with row/column-bound associated data. `FIELD_KEYS` contains comma-separated `kid:base64-32-byte-key` entries and `FIELD_KEY_ACTIVE` selects the key for new writes. To rotate, add the new key without removing the old key, set `FIELD_KEY_ACTIVE` to the new ID for every writer, back up the database and secrets, then run `npm run rotate-field-keys`; verify the logged row count and keep the old key until all backups encrypted under it expire. The command updates in batches of 500 and only touches normalized contact columns. Do not remove an older key before rotation and restore validation are complete.

`PUBLIC_ORIGIN` must be the bare HTTPS origin, such as `https://sunwise.example`, without a path or query. The server uses it to publish the landing page's canonical and social URLs and to generate `/sitemap.xml` plus the sitemap entry in `/robots.txt`.

### Migrate an existing local store

Generate the key in PowerShell and keep it only in the current shell and the hosting secret manager:

```powershell
$env:DATA_ENCRYPTION_KEY = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))"
```

Before copying a local snapshot, run the read-only relational preflight. It prints no account names, emails, phone numbers, or payment references:

```powershell
npm run preflight:relational -- .\data\store.json
```

Exit code `2` means one or more rows need explicit reconciliation. Do not guess missing payment dates, methods, totals, or links to make the report pass.

Set `DATABASE_URL` to the destination database and run this once before starting the app:

```powershell
npm run migrate-to-postgres -- .\data\store.json
```

The command accepts a development JSON store or an existing encrypted JSON store, writes an encrypted snapshot copy to an empty PostgreSQL workspace-state table, and leaves the source untouched. It refuses to overwrite a database that already has application state. It does not backfill normalized relational tables or switch application reads and writes to them. Run `npm run backfill:relational -- <store.json>` separately on a disposable restored database when evaluating the normalized model. Do not start the app against a database with only normalized rows; current app persistence still uses the encrypted workspace snapshot.

### Rotate the PostgreSQL encryption key

Take a provider backup first, stop every app instance, and keep the old key in the secret manager. Set `OLD_DATA_ENCRYPTION_KEY` to the current key and `DATA_ENCRYPTION_KEY` to a newly generated key in the command environment, then run:

```powershell
npm run rotate-postgres-key
```

The command locks the encrypted state row, verifies and decrypts it with the old key, and re-encrypts it with the new key in one transaction. If verification or the write fails, the transaction rolls back. After it succeeds, update the app's `DATA_ENCRYPTION_KEY` to the new value and restart every instance. Retain the old key for as long as any backups encrypted with it need to remain restorable. Do not rotate while app instances are running; they still hold the old key in memory.

To restore PostgreSQL data, use the managed provider's point-in-time restore into a new database, then update `DATABASE_URL` and restart the app. Because the payload is encrypted before it enters PostgreSQL, database snapshots contain encrypted application state. Test the provider's restore process before onboarding real customers.

## Legacy encrypted file backend

The file backend is not safe for multiple app instances. To use it in production, explicitly set `STORAGE_BACKEND=file`, set `DATA_DIR` to a persistent writable volume, and run exactly one app instance. The store and dated snapshots are AES-256-GCM encrypted. This mode is for compatibility and small single-instance installations; PostgreSQL is preferred.

Convert a plaintext local store to an encrypted file copy without modifying the source:

```powershell
npm run encrypt-store -- .\data\store.json .\migration\store.json
```

The destination must not already exist. Deploy it as `store.json` inside `DATA_DIR` and supply the same key through the host's secret configuration. To restore a dated encrypted snapshot, stop the app and run:

```powershell
npm run restore-store -- <snapshot-file> <empty-data-directory>
```

The restore command verifies the authentication tag and data structure, refuses to overwrite a non-empty directory, and leaves the snapshot untouched. It does not replace a managed backup service or a tested host recovery plan.

## Container and CI

The repository includes a non-root Node 24 container image and a `/healthz` readiness endpoint. Build with:

```powershell
docker build -t sunwise .
```

The image installs only locked production dependencies. For PostgreSQL, configure the environment variables above in the hosting provider and do not mount a local data volume. For file storage, mount a persistent writable volume at `/app/data` and set `STORAGE_BACKEND=file`.

The GitHub Actions workflow runs on pushes, pull requests, and weekly; it can also be started manually. It runs `npm ci`, `npm audit`, and the smoke suite on Node 24 and 26, and builds the container. The test job starts PostgreSQL 18 and exercises encrypted migration, shared reads, and competing updates through two app instances; a CI-only required flag makes the job fail rather than silently skip if its database URL is missing.

Local runs without `TEST_POSTGRES_URL` skip that database integration test. To run it locally, start an isolated PostgreSQL 18 test database, then use PowerShell:

```powershell
$env:TEST_POSTGRES_URL = 'postgresql://postgres:your_password@localhost:5432/sunwise_test'
npm test
Remove-Item Env:\TEST_POSTGRES_URL
```

The integration test creates and drops uniquely named test schemas, so the database role must be allowed to create schemas. Use a disposable test database, never the production database URL.

```powershell
npm test
```

The suite does not replace browser-based interaction testing or a security review. Sign-in, account creation, verification, KYC uploads, AI calls, and customer portal limits persist as hashed fixed-window counters in shared workspace state, so PostgreSQL-backed app instances share the same counters. The file backend is single-instance only. Set `TRUST_PROXY=true` only when the app is reachable through a trusted proxy that appends the visitor address to `X-Forwarded-For`; Render forwards the visitor address in that header. Do not enable it behind a proxy that allows clients to spoof the trusted rightmost address. Edge rate limits remain recommended.

## Included protections

- Passwords use salted asynchronous scrypt hashes (`N=131072`, `r=8`, `p=1`) with no more than two concurrent derivations. Prior deployed scrypt formats remain readable and upgrade after a successful login. On Node 24.23.0 in the development environment, two concurrent current-cost derivations took 0.94 s and 0.96 s. This is not a Render measurement; check production login latency and memory after deployment. Session cookies are HttpOnly, SameSite Strict, and Secure in production. Active sessions are capped at 20 per installer, with older sessions revoked first.
- Signed-in installers can change their password after re-authenticating with the current password; the server revokes the account's other active sessions. One-time email password recovery is implemented with expiring, hashed tokens and generic responses; configure the Resend HTTPS API or an SMTP provider and verify delivery before relying on recovery.
- Installer account settings include business profile fields and a government-ID submission form. Files accept PDF/JPEG/PNG up to 4 MB each, are separately AES-256-GCM encrypted before persistence, and are not returned by customer or profile APIs. Production uploads require `DATA_ENCRYPTION_KEY`, `KYC_RETENTION_DAYS=730`, and `KYC_REVIEWER_INSTALLER_ID`; the expiry date is shown to installers, and expired submissions are removed from active workspace data on startup, during saves, and by a daily cleanup. Installers can remove submissions sooner; database backups or the file backend's dated snapshots may retain encrypted copies until their configured expiry. The designated reviewer can view the queue, download documents, and mark a submission Verified or Needs changes with a note. Verification is a human decision, never automated.
- Server-backed workspace data is not cached in browser local storage; the UI warns before leaving with unsynced edits.
- Production state-changing API requests require a same-origin `Origin` header.
- Public file serving is allowlisted; workspace data and database credentials are not served as static assets.
- Responses include a content security policy, browser security headers, compression for text assets, and private-route noindex headers.
- HTTP request and header timeouts are configured. Remaining in-memory password-change abuse counters expire and have fixed size limits.
- Unexpected API failures return a request ID and emit structured server logs without request bodies, cookies, or customer-link bearer tokens.
- Corrupt or unreadable workspace data causes startup or health checks to fail rather than returning an empty workspace.
- PostgreSQL payloads and legacy file stores are authenticated AES-256-GCM encrypted.
- Customer portal updates refresh automatically; bearer links expire after 30 days and can be revoked or replaced.
- Customer portal bearer URLs bypass the offline cache, and server responses for private portal pages are not stored by the browser.

## Still required before public launch

Provision the production database and hosting, configure the real HTTPS domain and secrets, enable monitored provider backups, and complete a restore drill. Before enabling production identity intake, designate an existing account used solely for reviews and publish the HTTPS privacy notice through the public business settings. Confirm the published text reflects the configured active-data retention and provider backup expiry, and test submission, review and deletion with synthetic documents. On Render, enable `KYC_PRODUCTION_ENABLED` only after those checks. If `FEATURE_ID_UPLOAD` is set, set it to `true` when enabling intake. Government ID review remains optional for workspace access; installers need a verified email address and business phone. Installers with incomplete contact verification retain access to sign-in and Account settings. The designated account uses Account settings to review submissions. Existing customer portal links follow their normal expiration and revocation rules. Configure and test the Resend HTTPS API or SMTP password recovery before launch. Before collecting real identity documents, publish a privacy notice that matches the 730-day active-data retention and the backup or snapshot expiry, restrict the review queue to the designated platform admin, and confirm deletion and backup-expiry procedures. Customer reminders are not delivered by email or WhatsApp, online payment processing is not included, and bank transfers are confirmed manually by installers. Run visual browser checks for the installer and customer workflows and commission a security review before onboarding real users.
