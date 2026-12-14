'use strict';

const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { createPasswordCredential, PASSWORD_KDF_CURRENT } = require('../server/security');

async function main() {
  const iterations = Number(process.argv[2] || process.env.PASSWORD_BENCHMARK_ITERATIONS || 5);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 20) {
    throw new Error('Choose between 1 and 20 benchmark iterations.');
  }

  const durationsMs = [];
  for (let index = 0; index < iterations; index += 1) {
    const benchmarkOnlyPassword = crypto.randomBytes(32).toString('base64');
    const startedAt = performance.now();
    const credential = await createPasswordCredential(benchmarkOnlyPassword);
    durationsMs.push(Number((performance.now() - startedAt).toFixed(1)));
    if (credential.passwordKdf.cost !== PASSWORD_KDF_CURRENT.cost) {
      throw new Error('The measured credential did not use the current password KDF.');
    }
  }

  const ordered = [...durationsMs].sort((a, b) => a - b);
  const median = ordered.length % 2
    ? ordered[(ordered.length - 1) / 2]
    : Number(((ordered[ordered.length / 2 - 1] + ordered[ordered.length / 2]) / 2).toFixed(1));
  process.stdout.write(`${JSON.stringify({
    runtime: process.version,
    platform: `${process.platform}-${process.arch}`,
    environment: process.env.RENDER_SERVICE_ID ? 'render' : 'local-or-other',
    algorithm: PASSWORD_KDF_CURRENT.algorithm,
    N: PASSWORD_KDF_CURRENT.cost,
    r: PASSWORD_KDF_CURRENT.blockSize,
    p: PASSWORD_KDF_CURRENT.parallelization,
    iterations,
    durationsMs,
    medianMs: median,
    minMs: ordered[0],
    maxMs: ordered.at(-1)
  }, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
