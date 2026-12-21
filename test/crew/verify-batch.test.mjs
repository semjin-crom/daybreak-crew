import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { mulberry32 } from '../../crew/verify-batch.mjs';

const sequence = seed => Array.from({ length: 8 }, mulberry32(seed));

test('Mulberry32 produces a repeatable seed-dependent sequence', () => {
  assert.deepEqual(sequence(42), sequence(42));
  assert.notDeepEqual(sequence(42), sequence(43));
  assert.ok(sequence(42).every(value => value >= 0 && value < 1));
});

test('verify batch CLI checks real Flakebook reports and comparison', async t => {
  const out = await mkdtemp(join(tmpdir(), 'daybreak-verify-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../crew/verify-batch.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script, '--seed', '42', '--batch', '2', '--out', out]);
  const result = JSON.parse(await readFile(join(out, 'result.json'), 'utf8'));
  assert.deepEqual(JSON.parse(stdout), result);
  assert.equal(result.ok, true);
  assert.equal(result.checks.length, 4);
  assert.ok(result.checks.every(check => check.ok));
});
