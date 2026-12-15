# Password KDF benchmark

The ZIP requires measuring the current scrypt settings on the deployed Render
instance, then recording the result here. Run `npm run benchmark:password` in
Render's service shell after deployment. The script prints runtime, platform,
iteration durations, and median; it never prints a password or password hash.

| Environment | Date | Node | Iterations | Median | Min–max | Result |
|---|---|---|---:|---:|---:|---|
| Local Windows x64 | 2026-12-10 | v20.20.2 | 5 | 448.2 ms | 388.7–517.6 ms | Diagnostic baseline only |
| Local Windows x64 | 2026-12-15 | v20.20.2 | 5 | 866.4 ms | 725.3–966.1 ms | Diagnostic baseline only |
| Render production | Pending | Pending | Pending | Pending | Pending | Not measured: Render dashboard shows this service is on Free compute, which does not support Shell access. |

Do not substitute a developer-machine result for the production measurement.
The Render dashboard offered an upgrade to enable Shell; no plan change was
made. Run the benchmark on the service after Shell access is available.
