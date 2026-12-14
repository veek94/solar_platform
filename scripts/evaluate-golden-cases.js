'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { evaluateGoldenCases } = require('./golden-case-evaluator');

function main() {
  const fileArg = process.argv[2];
  if (!fileArg || process.argv.length !== 3) throw new Error('Usage: npm run evaluate:golden-cases -- <de-identified-cases.json>');
  const file = path.resolve(fileArg);
  const dataset = JSON.parse(fs.readFileSync(file, 'utf8'));
  process.stdout.write(`${JSON.stringify(evaluateGoldenCases(dataset), null, 2)}\n`);
}

try { main(); }
catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
