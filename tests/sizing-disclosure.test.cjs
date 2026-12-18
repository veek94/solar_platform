const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.join(__dirname, '..');

test('appliance backup-window errors use clear, helpful wording', () => {
  const survey = fs.readFileSync(path.join(root, 'survey-engineering.js'), 'utf8');
  assert.match(survey, /function friendlySizingError/);
  assert.match(survey, /The standby time for .* must be 0 to/);
  assert.match(survey, /Reduce it or choose a longer backup window/);
  assert.match(survey, /friendlySizingError\(error, form\)/);
});

test('invalid standby hours preserve and label the last estimate until corrected', () => {
  const survey = fs.readFileSync(path.join(root, 'survey-engineering.js'), 'utf8');
  const context = {
    window: { SunwiseAppHandlers: { extend() {} } },
    document: {
      querySelector() { return null; },
      addEventListener() {},
      createElement() { return { className: '', textContent: '', setAttribute(name, value) { this[name] = value; }, remove() {} }; }
    },
    fetch: () => Promise.resolve({ ok: false })
  };
  vm.runInNewContext(survey, context);
  const form = {
    elements: { backupStart: { value: '18' }, backupEnd: { value: '22' }, surveyMode: { value: 'detailed' } },
    querySelectorAll: () => [{ querySelector: () => ({ value: 'Freezer' }) }]
  };
  const error = Object.assign(new Error('Hours must be within [0, 4].'), { field: 'appliances[0].hoursInWindow' });
  const estimate = { className: 'sizing-result' };
  const items = [estimate, { className: 'notice quote-warning' }];
  const preview = {
    querySelector(selector) { return items.find(item => selector === '.sizing-result' ? item.className === 'sizing-result' : item.className === selector.slice(1)) || null; },
    prepend(item) { items.unshift(item); },
    replaceChildren(...next) { items.splice(0, items.length, ...next); }
  };

  context.window.SunwiseSurveyEngineering.renderSizingError(preview, error, form);
  assert.equal(items[0].className, 'notice sizing-input-error');
  assert.equal(items[0].role, 'status');
  assert.match(items[0].textContent, /Freezer must be 0 to 4 hours/);
  assert.match(items[0].textContent, /previous estimate remains visible/);
  assert.ok(items.includes(estimate));
  assert.ok(items.some(item => item.className === 'notice quote-warning'));

  const emptyItems = [];
  const emptyPreview = {
    querySelector: () => null,
    prepend(item) { emptyItems.unshift(item); },
    replaceChildren(...next) { emptyItems.splice(0, emptyItems.length, ...next); }
  };
  context.window.SunwiseSurveyEngineering.renderSizingError(emptyPreview, error, form);
  assert.equal(emptyItems.length, 1);
  assert.doesNotMatch(emptyItems[0].textContent, /previous estimate remains visible/);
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
