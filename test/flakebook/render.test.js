import assert from 'node:assert/strict';
import test from 'node:test';
import { renderJson } from '../../src/render-json.js';
import { renderMarkdown } from '../../src/render-markdown.js';

test('JSON sorts object keys recursively and test IDs without mutating the report', () => {
  const z = { testId: 'z', classification: 'flaky' };
  const a = { classification: 'stable-pass', testId: 'a' };
  const report = { tests: [z, a], counts: { tests: 2, errors: 0 } };
  assert.equal(renderJson(report), JSON.stringify({
    counts: { errors: 0, tests: 2 },
    tests: [a, { classification: 'flaky', testId: 'z' }],
  }, null, 2) + '\n');
  assert.equal(renderJson(report), renderJson({ counts: { errors: 0, tests: 2 }, tests: [a, z] }));
  assert.deepEqual(report.tests, [z, a]);
});

test('Markdown renders statistics and escapes IDs inside tables', () => {
  const report = { counts: { tests: 1 }, tests: [{
    testId: 'a|<b>\nc', classification: 'flaky', runs: 4, passes: 3, failures: 1, failureRate: 0.25, flips: 2,
  }] };
  const markdown = renderMarkdown(report);
  assert.ok(markdown.startsWith('# Flakebook report\n'));
  assert.ok(markdown.includes('| a\\|\\<b\\> c | flaky | 4 | 3 | 1 | 25.00% | 2 |'));
  assert.equal(renderMarkdown(report), markdown);
  assert.match(renderMarkdown({ counts: {}, tests: [] }), /No tests\./);
});
