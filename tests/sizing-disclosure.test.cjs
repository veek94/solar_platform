const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

test('appliance backup-window errors use clear, helpful wording', () => {
  const survey = fs.readFileSync(path.join(root, 'survey-engineering.js'), 'utf8');
  assert.match(survey, /function friendlySizingError/);
  assert.match(survey, /The standby time for .* must be 0 to/);
  assert.match(survey, /Reduce it or choose a longer backup window/);
  assert.match(survey, /friendlySizingError\(error, form\)/);
});

test('sizing assumptions and on-site review warning are present in result, customer quote, and print output', () => {
  const survey = fs.readFileSync(path.join(root, 'survey-engineering.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  assert.match(survey, /Sizing version/);
  assert.match(survey, /Peak sun hours/);
  assert.match(survey, /pshSource/);
  assert.match(survey, /backupWindow/);
  assert.match(survey, /loadProfile/);
  assert.match(survey, /Draft for installer review\. Verify surge, compatibility, string layout, cable and breaker on site\./);
  assert.match(survey, /detailTab === 'quote'\) appendSizingBasis\(document\.querySelector\('\.modal \.portal-preview'\), basis\)/);
  assert.match(survey, /appendLiveSizingBasis\(form\)/);
  assert.match(server, /project\.design\.assumptionsSnapshot = structuredClone\(project\.designAssumptions\)/);
  assert.match(app, /const content=preview\.cloneNode\(true\)/, 'printed quotation clones the preview that holds the assumptions');
  assert.match(styles, /\.quote-print-document \.sizing-basis details>\*:not\(summary\),\.customer-print-document \.sizing-basis details>\*:not\(summary\)\{display:block!important\}/, 'print stylesheet forces closed disclosure content into the PDF');
});
