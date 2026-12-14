# Real-job validation templates

Use de-identified records only. Remove customer names, phone numbers, email
addresses, street addresses, account numbers, and document images before sharing.
Do not replace missing readings with guesses. Write `unknown` where the source
does not contain a value.

## A. Engineering golden cases — 10 completed jobs

Copy this section once for each job. Include the survey as it was recorded and
the final design that a qualified engineer approved. A quote or installed
equipment list alone is not enough to validate the sizing calculations.

### Case `G01` (change the ID for each case)

**Location and context**

- State / FCT:
- City (no street address):
- Building type:
- Survey date or approximate month/year:
- Design type: off-grid / hybrid / other / unknown
- Was the job installed? yes / no / unknown

**Survey inputs as recorded**

| Appliance or load | Quantity | Watts each | Daily-use hours | Backup hours | Motor/compressor? | Starting multiplier or measured surge | Source or note |
|---|---:|---:|---:|---:|---|---:|---|
| | | | | | | | |

- Backup-window start and end (local time), if collected:
- Day/night/evening load profile, if collected:
- Peak sun hours used and source (state, dataset, manual, or unknown):
- Sizing assumptions used at the time (power factor, inverter headroom,
  usable battery percentage, solar performance, minimum sizes, and rounding):

**Engineer-approved design for this same survey**

- Inverter: make/model (optional), rated VA or kVA, system voltage, surge rating:
- Battery: chemistry, module voltage, capacity per unit, quantity, total usable
  capacity (kWh):
- PV array: panel make/model (optional), watts per panel, panel quantity, total
  array (kWp):
- Cable and breaker selections, if documented:
- Engineer’s notes, including any conditions or deviations:

**Final installed result (if different or available)**

- Installed inverter and rating:
- Installed battery and total capacity:
- Installed panel count and array capacity:
- Changes made on site and why:

**Evidence**

- Source file/reference (a redacted filename or document section; do not include
  customer identity):
- Reviewer name/role or initials:
- Review date:
- Verdict: suitable / revise / insufficient source data:
- Explanation:

Repeat as `G02` through `G10`. If an engineer cannot verify the historical
design, mark the case `insufficient source data`; it cannot count toward the
10 reviewed cases.

## B. AI survey-extraction evaluation — separate 30–50 surveys

This is a separate corpus for the later agent milestone. For each de-identified
survey, preserve the original text or image (with permission) and provide the
correct transcription. Unknown appliance wattage must remain `null`; never
infer it from a product name.

One JSONL record per survey:

```json
{"case_id":"S01","input_text":"","expected":{"appliances":[{"name":"","qty":1,"watts":null,"isMotor":null,"hoursPerDay":null}],"backup":{"start":null,"end":null}},"source_reference":"redacted filename or page","reviewed_by":"role or initials"}
```

For image-only surveys, keep the image separately in a controlled location and
use an opaque `image_ref`; do not put a public URL or customer name in this
file. Record corrections from a human reviewer, not AI output.

## What to send back

You can return the completed sections as a redacted PDF, spreadsheet, or text
file. Start with the 10 engineering cases. The AI corpus can be prepared after
the sizing golden cases are reviewed. These records are required before the
corresponding validation gates can be marked passed.

## Optional machine-readable comparison

For the engineering cases, copy [`golden-case-data-template.json`](golden-case-data-template.json)
and add one object per case. Keep unknown values as `null`; the evaluator will
leave a case incomplete instead of treating missing readings as zero. Record
the actual peak-sun-hours source, backup window, load profile, appliance use
factor, duty cycle, and motor surge multiplier when available. If any of these
are not supported by the source record, leave them unknown.

Run the comparison from the project folder:

```powershell
npm run evaluate:golden-cases -- .\path\to\de-identified-cases.json
```

The output runs each complete case through both the server sizing module and
the browser compatibility path, records whether their results match, and
compares the recommendation with the engineer-approved inverter, battery, and
PV capacities. It reports percentage differences for a qualified person to
assess; it does not choose a tolerance, certify a design, or pass Gate A/B. Ten
documented reviews still require a human to verify the source records and
reviewers. Do not put customer contact details, street addresses, or ID
documents in the JSON file.
