'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { evaluateSurveyExtractionLines } = require('./survey-extraction-evaluator');

function parseArgs(args) {
  const result = { file: null, model: null, promptSha256: null, targetRecall: null };
  for (let index = 0; index < args.length; index++) {
    const value = args[index];
    if (value === '--help' || value === '-h') result.help = true;
    else if (value === '--model') result.model = args[++index];
    else if (value === '--prompt-sha256') result.promptSha256 = args[++index];
    else if (value === '--target-recall') result.targetRecall = Number(args[++index]);
    else if (!value.startsWith('--') && !result.file) result.file = value;
    else throw new Error(`Unsupported argument: ${value}`);
  }
  if (result.help) return result;
  if (!result.file || !result.model || !result.promptSha256) {
    throw new Error('Usage: npm run evaluate:survey-extraction -- <private-eval.jsonl> --model <model> --prompt-sha256 <sha256> [--target-recall 0.8]');
  }
  return result;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write('Usage: npm run evaluate:survey-extraction -- <private-eval.jsonl> --model <model> --prompt-sha256 <sha256> [--target-recall 0.8]\n');
    return;
  }
  const file = path.resolve(options.file);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(`Eval JSONL line ${index + 1} is invalid.`); }
  });
  const result = evaluateSurveyExtractionLines(lines, options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

try { main(); }
catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
