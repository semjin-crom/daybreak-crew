import assert from 'node:assert/strict';
import test from 'node:test';
import { normalize } from '../../src/normalize.js';

test('rejects missing IDs and unsupported or absent statuses', () => {
  assert.deepEqual(normalize([null, [], 1, {}, { status: 'pass' }, { testId: ' ' , status: 'pass' },
    { testId: 'a', status: 'skip' }, { testId: 'a' }]), { records: [], invalid: 8, duplicates: 0 });
});

test('normalizes metadata and counts duplicates without dropping distinct runs', () => {
  const first = { testId: ' a ', suite: 'unit', status: 'pass', durationMs: 0, timestamp: '2026-02-01T03:00:00+01:00', runId: '1' };
  const result = normalize([first, { ...first, testId: 'a', timestamp: '2026-02-01T02:00:00Z' },
    { testId: 'a', status: 'fail', durationMs: -1, timestamp: '2026-02-02T02:00:00' }]);
  assert.deepEqual(result, {
    records: [
      { ...first, testId: 'a', timestamp: '2026-02-01T02:00:00.000Z' },
      { testId: 'a', suite: null, status: 'fail', durationMs: null, timestamp: null, runId: null },
    ],
    invalid: 0, duplicates: 1,
  });
});
