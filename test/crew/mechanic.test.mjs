import assert from 'node:assert/strict';
import test from 'node:test';
import { outOfScopePaths, targetFileOf } from '../../crew/mechanic.mjs';

test('extracts the target path after the first component separator', () => {
  assert.equal(targetFileOf({ component: 'project:src/example.js' }), 'src/example.js');
  assert.equal(targetFileOf({ component: 'project:src/with:colon.js' }), 'src/with:colon.js');
});

test('returns null for missing components, missing separators, and empty paths', () => {
  assert.equal(targetFileOf({}), null);
  assert.equal(targetFileOf({ component: 'project' }), null);
  assert.equal(targetFileOf({ component: 'project:' }), null);
});

test('rejects paths other than the target and runs/ in first-seen order', () => {
  assert.deepEqual(outOfScopePaths([
    'src/target.js', 'runs/shift/events.jsonl', 'test/target.test.js', 'src/other.js',
    'test/target.test.js', 'README.md', 'src/other.js',
  ], 'src/target.js'), ['test/target.test.js', 'src/other.js', 'README.md']);
  assert.deepEqual(outOfScopePaths(['src/target.js', 'runs/log'], 'src/target.js'), []);
  assert.deepEqual(outOfScopePaths(['src/target.js', 'runs/log'], null), ['src/target.js']);
});
