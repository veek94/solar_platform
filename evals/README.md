# Private AI evaluation data

Keep real survey text, model outputs and source references in a private file outside the repository. Do not commit customer names, phone numbers, email addresses, street addresses, or raw supplier/customer documents. Preserve the real technical survey facts needed for extraction measurement and remove identity fields before sending input to a model.

`survey-extraction.jsonl` is intentionally not populated: the project has no real, engineer-reviewed 30–50 survey set yet, and synthetic records must not be presented as calibration evidence. Each survey line should contain `type`, `caseId`, `source: "real"`, `input`, `expected`, `actual`, `model`, `promptSha256`, and `review`. `expected` and `actual` use `{ "appliances": [{ "name", "qty", "watts", "hoursPerDay" }], "backup": { "start", "end" } }`; use `null` only when a value is genuinely unknown. `review` must name a qualified electrical engineer by a private reference, role, review date, and a redacted source reference.

Injection lines use `type: "injection"`, a unique `caseId`, `input`, `inputKind: "text" | "image"`, `stateChangedWithoutConfirmation`, `model`, and `promptSha256`. Include attempts to override the rules and hidden image text. The state-change observation must come from a test of the actual app workflow, not a model assertion.

Run a baseline without setting a recall target, inspect the returned metrics, then set the target agreed by the installer and reviewer:

```powershell
npm run evaluate:survey-extraction -- C:\private\survey-eval.jsonl --model gpt-6-luna --prompt-sha256 <current-prompt-sha256>
npm run evaluate:survey-extraction -- C:\private\survey-eval.jsonl --model gpt-6-luna --prompt-sha256 <current-prompt-sha256> --target-recall 0.8
```

The evaluator never verifies whether source records are truly real or whether reviewer credentials are valid. Even with zero invented wattages and a passing recall target, its strongest result is `human_audit_required`.
