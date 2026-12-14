# Password KDF benchmark

The ZIP requires measuring the current scrypt settings on the deployed Render
instance, then recording the result here. Run `npm run benchmark:password` in
Render's service shell after deployment. The script prints runtime, platform,
iteration durations, and median; it never prints a password or password hash.

| Environment | Date | Node | Iterations | Median | Min–max | Result |
|---|---|---|---:|---:|---:|---|
| Local Windows x64 | 2026-12-10 | v20.20.2 | 5 | 448.2 ms | 388.7–517.6 ms | Diagnostic baseline only |
| Render production | Pending | Pending | Pending | Pending | Pending | Not measured yet |

Do not substitute a developer-machine result for the production measurement.
