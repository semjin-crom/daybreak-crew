import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/flakebook.js', import.meta.url));

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const scenarios = {
  'stable-pass': ['stable-pass', 'stable-pass'],
  'stable-fail': ['stable-fail', 'stable-fail'],
  flaky: ['flaky', 'flaky'],
  recovering: ['stable-fail', 'stable-pass'],
  regressing: ['stable-pass', 'stable-fail'],
  'new-flaky': ['stable-pass', 'flaky'],
};

export async function verifyBatch({ seed, batch, out }) {
  const random = mulberry32(seed);
  const result = { batch, seed, ok: false, checks: [] };
  const paths = ['baseline', 'current'].map(label => join(out, `${label}.ndjson`));
  await mkdir(out, { recursive: true });
  for (const [index, path] of paths.entries()) {
    const lines = [];
    for (const [testId, expected] of Object.entries(scenarios)) {
      for (let run = 0; run < 5; run++) {
        const classification = expected[index];
        lines.push(JSON.stringify({ testId, suite: 'synthetic', runId: `${batch}-${index}-${run}`,
          timestamp: new Date(Date.UTC(2026, 0, 1, index, run)).toISOString(),
          durationMs: 1 + Math.floor(random() * 100),
          status: classification === 'stable-fail' || (classification === 'flaky' && run % 2) ? 'fail' : 'pass' }));
      }
    }
    await writeFile(path, `${lines.join('\n')}\n`);
  }
  const runCli = async (...args) => (await exec(process.execPath, [cli, ...args], { encoding: 'buffer' })).stdout;
  const check = async (name, action) => {
    try { result.checks.push({ name, ok: true, detail: await action() }); }
    catch (error) { result.checks.push({ name, ok: false, detail: error.message }); }
  };
  let baselineReport;
  await check('deterministic baseline report', async () => {
    baselineReport = await runCli('report', paths[0]);
    assert.deepEqual(baselineReport, await runCli('report', paths[0]));
    return 'Two baseline reports were byte-identical';
  });
  for (const [index, path] of paths.entries()) {
    await check(`${index ? 'current' : 'baseline'} classifications`, async () => {
      const { tests } = JSON.parse(index ? await runCli('report', path) : baselineReport);
      assert.deepEqual(Object.fromEntries(tests.map(test => [test.testId, test.classification])),
        Object.fromEntries(Object.entries(scenarios).map(([id, expected]) => [id, expected[index]])));
      return 'All synthetic tests matched their expected classifications';
    });
  }
  await check('comparison transitions', async () => {
    const { changes } = JSON.parse(await runCli('compare', ...paths));
    assert.deepEqual(changes, { recovered: ['recovering'], regressed: ['regressing'], newFlaky: ['new-flaky'],
      stillFailing: ['stable-fail'], added: [], removed: [] });
    return 'All comparison sets matched the expected transitions';
  });
  result.ok = result.checks.every(check => check.ok);
  await writeFile(join(out, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

async function main(args) {
  const values = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    if (!['--seed', '--batch', '--out'].includes(flag) || values.has(flag) || !value || value.startsWith('--')) return 1;
    values.set(flag, value);
  }
  const integer = flag => /^-?\d+$/.test(values.get(flag)) ? Number(values.get(flag)) : Number.NaN;
  const seed = integer('--seed');
  const batch = integer('--batch');
  const out = values.get('--out');
  if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(batch) || !out) {
    console.error('Usage: node crew/verify-batch.mjs --seed <int> --batch <int> --out <dir>');
    return 1;
  }
  const result = await verifyBatch({ seed, batch, out });
  console.log(JSON.stringify(result));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
