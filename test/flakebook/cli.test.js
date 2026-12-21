import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sample = 'fixtures/sample-history.ndjson';
const baseline = 'fixtures/baseline-history.ndjson';

function run(...args) {
  const result = spawnSync(process.execPath, ['bin/flakebook.js', ...args], { cwd: root });
  if (result.error) throw result.error;
  return result;
}

function success(...args) {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 0, stderr.toString());
  assert.equal(stderr.length, 0);
  return stdout;
}

test('sample fixture covers every class and output is byte-identical across runs', () => {
  const json = success('report', sample);
  const report = JSON.parse(json);
  assert.deepEqual(report.counts, { duplicates: 0, errors: 0, invalid: 0, records: 32, tests: 6 });
  assert.deepEqual([...new Set(report.tests.map(item => item.classification))].sort(),
    ['flaky', 'insufficient-data', 'stable-fail', 'stable-pass']);
  assert.deepEqual(json, success('report', sample, '--format', 'json'));
  const args = ['report', sample, '--format', 'markdown'];
  const markdown = success(...args);
  assert.match(markdown.toString(), /# Flakebook report/);
  assert.deepEqual(markdown, success(...args));
});

test('report separates shared test IDs by suite and keeps unsuited IDs plain', t => {
  const dir = mkdtempSync(join(tmpdir(), 'flakebook-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'history.ndjson');
  const rows = [
    { testId: 'shared', suite: 'alpha', status: 'pass' },
    { testId: 'shared', suite: 'beta', status: 'pass' },
    { testId: 'shared', status: 'pass' },
    { testId: 'shared', suite: null, status: 'fail' },
  ];
  writeFileSync(path, rows.map(row => JSON.stringify(row)).join('\n'));
  const report = JSON.parse(success('report', path));
  assert.equal(report.counts.tests, 3);
  assert.deepEqual(report.tests.map(item => item.testId), ['alpha::shared', 'beta::shared', 'shared']);
});

test('messy input reports malformed lines, invalid records, and duplicates separately', () => {
  const report = JSON.parse(success('report', 'fixtures/messy-history.ndjson'));
  assert.deepEqual(report.counts, { duplicates: 1, errors: 2, invalid: 3, records: 2, tests: 2 });
  assert.ok(report.tests.every(item => item.classification === 'insufficient-data'));
});

test('comparison fixtures show one recovery and one regression in both formats', () => {
  const args = ['compare', baseline, sample];
  const json = success(...args);
  assert.deepEqual(JSON.parse(json).changes, {
    added: ['export::export.csv'], newFlaky: ['search::search.index'], recovered: ['auth::auth.login'],
    regressed: ['billing::billing.refund'], removed: [], stillFailing: ['storage::storage.restore'],
  });
  assert.deepEqual(json, success(...args));
  const markdownArgs = [...args, '--format', 'markdown'];
  const markdown = success(...markdownArgs);
  assert.match(markdown.toString(), /## recovered\n\n- auth::auth\\\.login/);
  assert.match(markdown.toString(), /## regressed\n\n- billing::billing\\\.refund/);
  assert.deepEqual(markdown, success(...markdownArgs));
});

test('empty input succeeds; missing files and bad usage exit with code 2', t => {
  const dir = mkdtempSync(join(tmpdir(), 'flakebook-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const empty = join(dir, 'empty.ndjson');
  const missing = join(dir, 'missing.ndjson');
  writeFileSync(empty, '');
  assert.deepEqual(JSON.parse(success('report', empty)), {
    counts: { duplicates: 0, errors: 0, invalid: 0, records: 0, tests: 0 }, tests: [],
  });
  for (const args of [['report', missing], ['compare', empty, missing], ['report', empty, '--format', 'csv']]) {
    const { status, stdout, stderr } = run(...args);
    assert.equal(status, 2);
    assert.equal(stdout.length, 0);
    assert.match(stderr.toString(), /^(Cannot read|Usage:)/);
  }
});
