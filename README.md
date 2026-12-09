# Sunwise — Nigerian solar installer workspace

Sunwise is a browser-based workspace for the Nigerian solar installation workflow. It runs in a modern browser with a small Node.js server; install its locked runtime dependencies before starting it.

## Included capabilities

- Installer overview with project pipeline and outstanding balances.
- Installer registration and sign-in; passwords are stored as salted scrypt hashes, with HttpOnly session cookies.
- Signed-in installers can change their password after confirming the current one; other active sessions are revoked.
- Installer account settings persist personal and business details on the server. Account email and business phone can be verified using expiring one-time codes; production KYC submission and approval require a complete business profile and verified contacts. Government ID review remains a human decision.
- Customer quotations show the installer's business name, account email, business phone, and business address from the saved profile, with a “Powered by Sunwise” attribution.
- Installer-owned server workspaces with version checks to detect concurrent edits.
- New customer and site survey form with separate daily-use and per-appliance standby-hour inputs; battery sizing uses the sum of each appliance's standby energy.
- Private installer equipment catalog with internal purchase costs and customer-facing selling prices.
- Equipment capacity units offer common presets plus a custom unit field.
- Product warranty years are required in the catalog and copied into customer invoice snapshots.
- Customer quote preview with budget-fitting equipment options and change requests that stay pending until installer review.
- Installer quotation and invoice editors for swapping catalog components, adding custom lines, and changing quantities, selling prices, and private costs; prior revisions are retained.
- Revised quote approval and customer acceptance, preserving earlier quote item snapshots.
- Full-project or staged invoice creation, invoice printing, and manual bank-transfer confirmation with reference capture.
- Staged invoices list the accepted quotation components with their allocated stage amounts.
- Printable payment receipts with the transfer reference and remaining balance.
- Invoice revisions preserve the replaced invoice and its history, carry forward confirmed payments, and block a revised total below payments already received.
- Customer invoices show the appliance-by-appliance daily-use and expected backup schedule, plus component warranty terms entered from product documentation.
- Revised invoices can be previewed as the customer sees them; the local demo supports simulated acceptance or a customer change request.
- Installers can issue 30-day customer portal links, revoke or replace them, and reply to customer messages from the project record.
- The customer portal shows the quote or active invoices, appliance use and expected backup hours, system component warranties, and project status. Customers can accept a quote, request a change, message the installer, and submit a bank transfer notice.
- Revised invoices sent from an installer account stay pending until the customer accepts them in the portal; the earlier invoice remains active in the meantime. Customers can request another change, which appears in the installer conversation.
- Projects can be permanently deleted from project details after confirmation; linked invoices and payment history are removed, and the customer portal link stops working.
- Customer budget requests report the budget to the installer without generating or applying a package. Installers can optionally publish named, described, priced options for customers to select; selections remain requests until the installer prepares a revised quotation.
- Survey sizing includes an optional formula breakdown for daily energy, peak load, appliance-specific standby energy, inverter, battery, and solar array estimates. Installers can adjust conversion factors, headroom, usable capacity, performance ratio, minimum sizes, and rounding increments, then save workspace defaults; each new project retains its own assumption snapshot.
- Optional AI copilot suggests navigation and workflow actions for installer review. Supplier catalog import supports PDF, JPG, PNG, WebP, Excel `.xlsx`, Word `.docx`, and CSV; AI results are editable drafts with source references and confidence, and no items are saved until confirmed. Legacy `.xls` is not supported.
- Project journals guide installers through survey, equipment purchase, pre-installation, installation, and completion notes with encrypted private photos. Entries join the installer's private portfolio only when selected, and project deletion removes its journal media.
- Transfer notices do not mark an invoice paid; installers must verify and record payments.
- Device-only mode stores its workspace in that browser; signed-in workspace data stays on the server and is not copied into browser storage.
- Installable app shell caches the interface for quick return visits; customer portal bearer URLs and private portal pages are excluded from offline caches, and server-backed account/customer updates require a connection.

## Contact verification setup

Email verification and password recovery prefer the Resend HTTPS API when `RESEND_API_KEY` and `RESEND_FROM` are configured; verify a sending domain you control in Resend and use its sender address. This works on Render Free. Add both values as Render environment variables; after the environment update redeploys, verify delivery in Resend's email activity and Render's service logs. SMTP variables remain an optional fallback for hosts that allow outbound SMTP; Render Free blocks SMTP ports 465 and 587. For Nigerian phone verification, configure `MESSAGING_NG_PUBLIC_KEY`, `MESSAGING_NG_SECRET_KEY`, and an approved `MESSAGING_NG_SENDER_ID` in the hosting environment; when all three are present, Messaging.ng is selected ahead of Twilio. Twilio remains available as a fallback through `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`. Keep provider credentials out of source control. Account profile edits save directly to the server database; new email addresses take effect only after their code is confirmed.
- Landing-page SEO includes structured application metadata, a dynamic canonical URL, Open Graph metadata, `robots.txt`, and a sitemap when a production HTTPS origin is configured. The interface uses expressive, lightweight motion for page entrances and feedback while respecting reduced-motion preferences.

## Important implementation boundary

Local development stores account workspaces in `data/store.json` without encryption and binds to `127.0.0.1`; links created there only work on that computer. Production defaults to PostgreSQL, where the application stores an AES-256-GCM encrypted state payload and serializes writes in a database transaction. A managed PostgreSQL service with TLS and automated backups is still required. The current payload is one shared document, so its write lock serializes changes and it is not designed for high-throughput workloads. The legacy encrypted file backend is available only when explicitly selected and must run as a single application instance. Customer links are random bearer tokens, stored as hashes, expire after 30 days, and can be revoked. Installer account settings support profile details, password changes, and encrypted government-ID submission when `DATA_ENCRYPTION_KEY` is configured; ID review is currently manual, and submitted files can be removed from active account data. Do not upload real identity documents in local development. One-time email password recovery is implemented but requires SMTP settings; customer reminders are not sent by email or WhatsApp, and online payment processing is not included. Installers record verified bank transfers manually. Printing uses the browser print dialog to save a PDF. Solar sizing is a planning estimate and needs review against final engineering rules and equipment compatibility before use in a final design. Journal photo upload requires `DATA_ENCRYPTION_KEY` and stays private from customers. AI copilot and catalog import are optional and require `OPENAI_API_KEY`; prompts, selected project details, and supplier files go to the configured AI provider only after consent, and AI output must be reviewed.

## Production deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for PostgreSQL setup, migration and key-rotation instructions, security protections, and the remaining launch requirements. For this Render deployment, use the database's Internal Database URL and set `DATABASE_SSL_MODE=require` only if its private endpoint presents a self-signed certificate; TLS stays enabled. [.env.example](.env.example) lists the production variables without credentials; it is a reference only because the server does not load dotenv files. Set real values in the hosting provider's secret and configuration panel. The app refuses production startup without an HTTPS public origin, database URL, and data encryption key.

If an existing installer account is missing its products after deployment, use **My equipment → Restore catalog** with that account's local `data/store.json` backup. This imports only catalog rows and leaves live projects and invoices intact.

## Run

Use Node.js 24 or 26. From PowerShell in this folder, run `npm ci`, then `npm start`, and open `http://127.0.0.1:4173/workspace` for installer sign-in and the app. The public product page is at `http://127.0.0.1:4173/`. Keep that PowerShell window open while using account features. Do not open `index.html` directly for sign-in or account creation; those need the local API server. Create an installer account or choose device-only mode. Local development account data is stored as plain JSON in `data/store.json`; only device-only workspace data is stored in local storage. Production requires `PUBLIC_ORIGIN`, `DATABASE_URL`, and `DATA_ENCRYPTION_KEY`. Run the documented migration command before starting production with existing local account data. Once loaded, the browser caches the app files; install it from your browser's install option if you want it in your app launcher. After an update, refresh the page to install the newest app shell.

Run `npm test` for the isolated smoke suite. It checks the installer greeting, route privacy, compressed assets, account and workspace APIs, customer acceptance and messages, invoice revisions and payment updates, customer-link rotation, encrypted migration and restore, and production-mode security headers. Tests create temporary data outside the saved workspace and remove it when finished.
