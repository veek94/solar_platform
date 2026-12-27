const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('mobile help stays within the viewport and inventory actions can wrap', () => {
  const css = fs.readFileSync('styles.css', 'utf8');
  const mobile = css.slice(css.lastIndexOf('/* Keep the help launcher inside'));
  assert.match(mobile, /overflow-x:\s*clip/);
  assert.match(mobile, /\.equipment-card-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(mobile, /\.sunwise-copilot-launcher\s*\{[^}]*right:\s*max\(12px/);
  assert.match(mobile, /\.sunwise-copilot-launcher\s*\{[^}]*max-width:/);
});

test('workspace and offline shell use the same asset versions', () => {
  const html = fs.readFileSync('index.html', 'utf8');
  const worker = fs.readFileSync('service-worker.js', 'utf8');
  for (const asset of ['styles.css', 'app.js', 'quote-review.js', 'workspace-features.js', 'workspace-today.js']) {
    const version = html.match(new RegExp('/' + asset.replace('.', '\\.') + '\\?v=\\d+'))?.[0];
    assert.ok(version && worker.includes('.' + version), asset);
  }
});
