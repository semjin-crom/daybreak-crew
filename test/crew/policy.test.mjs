import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDiff, classifyIssue } from '../../crew/policy.mjs';

function change(path, hunk) {
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunk}\n`;
}

const append = '@@ -1 +1,2 @@\n existing();\n+extra();';
const remove = '@@ -1 +0,0 @@\n-existing();';

test('classifies only approved bugs and code smells as fixes', () => {
  for (const [rule, type, action] of [
    ['javascript:S2871', 'BUG', 'fix'],
    ['javascript:S7773', 'CODE_SMELL', 'fix'],
    ['javascript:S2871', 'VULNERABILITY', 'defer'],
    ['javascript:S9999', 'BUG', 'defer'],
  ]) {
    const outcome = classifyIssue({ rule, type, severity: 'MAJOR', component: 'src/example.js' });
    assert.equal(outcome.action, action);
    assert.ok(outcome.reason);
  }
});

test('rejects added gate-weakening directives but permits their removal', () => {
  for (const directive of ['NOSONAR', 'eslint-disable', 'sonar.issue.ignore']) {
    const added = change('src/fix.js', `@@ -1 +1 @@\n-foo();\n+foo(); // ${directive}`);
    assert.match(checkDiff(added, { jobType: 'fix' }).violations[0], /Gate-weakening/);
    const removed = change('src/fix.js', `@@ -1 +1 @@\n-foo(); // ${directive}\n+foo();`);
    assert.deepEqual(checkDiff(removed, { jobType: 'fix' }), { ok: true, violations: [] });
  }
});

test('locks writes to approved directories, including header-only changes', () => {
  for (const path of ['crew/policy.mjs', 'config/tool.yml', '.github/workflows/ci.yml', 'README.md']) {
    assert.equal(checkDiff(change(path, append), { jobType: 'fix' }).ok, false);
  }
  const mode = 'diff --git a/crew/tool.mjs b/crew/tool.mjs\nold mode 100644\nnew mode 100755\n';
  assert.equal(checkDiff(mode, { jobType: 'fix' }).ok, false);
});

test('fix jobs reject removed exports, deleted files and edits to existing tests', () => {
  const exported = change('src/fix.js', '@@ -1 +1 @@\n-export function f(a) {}\n+export function f(a, b) {}');
  assert.match(checkDiff(exported, { jobType: 'fix' }).violations[0], /public export/);
  const deleted = 'diff --git a/src/fix.js b/src/fix.js\ndeleted file mode 100644\n';
  assert.match(checkDiff(deleted, { jobType: 'fix' }).violations[0], /deletes a file/);
  assert.equal(checkDiff(change('test/fix.test.js', append), { jobType: 'fix' }).ok, false);
  const newTest = 'diff --git a/test/new.js b/test/new.js\nnew file mode 100644\n--- /dev/null\n+++ b/test/new.js\n@@ -0,0 +1 @@\n+extra();\n';
  assert.equal(checkDiff(newTest, { jobType: 'fix' }).ok, true);
});

test('test-add accepts new lines but rejects removal, including header-like content', () => {
  const options = { jobType: 'test-add' };
  assert.deepEqual(checkDiff(change('test/fix.test.js', append), options), { ok: true, violations: [] });
  assert.match(checkDiff(change('test/fix.test.js', remove), options).violations[0], /removes an existing line/);
  const headerLike = change('test/fix.test.js', '@@ -1 +1 @@\n--- a/src/fake.js\n+++ b/src/fake.js');
  assert.match(checkDiff(headerLike, options).violations[0], /removes an existing line/);
});
