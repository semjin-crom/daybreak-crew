import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../../src/classify.js';
import { group } from '../../src/group.js';
import { statistics } from '../../src/statistics.js';

test('classifies at the three-run boundary', () => {
  for (const [passes, failures, expected] of [
    [0, 0, 'insufficient-data'], [1, 1, 'insufficient-data'], [0, 2, 'insufficient-data'],
    [3, 0, 'stable-pass'], [0, 3, 'stable-fail'], [1, 2, 'flaky'], [2, 1, 'flaky'],
  ]) assert.equal(classify({ runs: passes + failures, passes, failures }), expected);
});

test('statistics count flips in timestamp order with stable ties and missing times last', () => {
  const day1 = '2026-02-01T00:00:00.000Z';
  const day2 = '2026-02-02T00:00:00.000Z';
  const records = Object.freeze([
    { testId: 'z', status: 'fail', timestamp: day2 },
    { testId: 'z', status: 'pass', timestamp: null },
    { testId: 'a', status: 'fail', timestamp: day1 },
    { testId: 'z', status: 'pass', timestamp: day1 },
    { testId: 'z', status: 'fail', timestamp: day1 },
  ]);
  const groups = group(records);
  assert.deepEqual([...groups.keys()], ['a', 'z']);
  assert.deepEqual(groups.get('z'), [records[0], records[1], records[3], records[4]]);
  assert.deepEqual(statistics(groups.get('z')), { runs: 4, passes: 2, failures: 2, failureRate: 0.5, flips: 2 });
  assert.deepEqual(statistics([]), { runs: 0, passes: 0, failures: 0, failureRate: 0, flips: 0 });
});
