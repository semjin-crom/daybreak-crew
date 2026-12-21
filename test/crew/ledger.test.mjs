import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Ledger } from '../../crew/ledger.mjs';

test('ledger deduplicates effects and persists status across connections', t => {
  const dir = mkdtempSync(join(tmpdir(), 'daybreak-ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'nested', 'effects.db');
  const ledger = new Ledger(path);
  let id;
  try {
    const row = ledger.begin('run', 'branch', 'feature', 'first attempt');
    id = row.id;
    assert.equal(row.status, 'started');
    assert.deepEqual(ledger.begin('run', 'branch', 'feature', 'retry'), row);
    ledger.complete(id);
  } finally {
    ledger.close();
  }

  const reopened = new Ledger(path);
  try {
    const row = reopened.get('run', 'branch', 'feature');
    assert.equal(row.id, id);
    assert.equal(row.status, 'done');
    assert.equal(row.detail, 'first attempt');
    assert.deepEqual(reopened.begin('run', 'branch', 'feature'), row);
    const pr = reopened.begin('run', 'pr', '123');
    reopened.markUncertain(pr.id, 'request timed out');
    assert.equal(reopened.get('run', 'pr', '123').detail, 'request timed out');
    const otherPr = reopened.begin('run', 'pr', '456');
    reopened.begin('other-run', 'pr', '123');
    assert.deepEqual(reopened.list('run').map(row => row.id), [id, pr.id, otherPr.id]);
    assert.deepEqual(reopened.counts('run'), {
      branch: { started: 0, done: 1, uncertain: 0 },
      pr: { started: 1, done: 0, uncertain: 1 },
    });
    assert.deepEqual(reopened.counts('missing'), {});
  } finally {
    reopened.close();
  }
});
