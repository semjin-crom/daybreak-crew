import assert from 'node:assert/strict';
import test from 'node:test';
import { compare } from '../../src/compare.js';

function history(entries) {
  return { counts: { tests: entries.length }, tests: entries.map(([testId, classification]) => ({ testId, classification })) };
}

test('compares classification transitions and sorts IDs in each category', () => {
  const base = history([
    ['z', 'stable-pass'], ['a', 'insufficient-data'], ['b', 'stable-fail'], ['c', 'flaky'],
    ['d', 'stable-pass'], ['e', 'stable-fail'], ['f', 'stable-pass'], ['g', 'flaky'],
  ]);
  const head = history([
    ['z', 'flaky'], ['a', 'flaky'], ['b', 'stable-pass'], ['c', 'stable-pass'],
    ['d', 'stable-fail'], ['e', 'stable-fail'], ['h', 'flaky'], ['g', 'flaky'],
  ]);
  assert.deepEqual(compare(base, head), {
    changes: { newFlaky: ['a', 'z'], recovered: ['b', 'c'], regressed: ['d'], stillFailing: ['e'], added: ['h'], removed: ['f'] },
    counts: { base: base.counts, head: head.counts },
  });
});

test('comparing two empty histories returns no changes', () => {
  const empty = history([]);
  assert.deepEqual(compare(empty, empty).changes, {
    newFlaky: [], recovered: [], regressed: [], stillFailing: [], added: [], removed: [],
  });
});
