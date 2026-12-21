import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { echoModel, messageToText } from '@future-agi/omega-core';
import { Ledger } from '../../crew/ledger.mjs';
import { runCycle } from '../../crew/workflow.mjs';

const issue = { key: 'issue-1', rule: 'javascript:S2871', type: 'BUG', message: 'A safe issue' };

function setup(t, selected = issue) {
  const dir = mkdtempSync(join(tmpdir(), 'daybreak-cycle-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const echo = echoModel('tirion-ask');
  const provider = { ...echo, async generate(request) {
    const isScout = request.messages.some(message => message.role === 'system' && messageToText(message).includes('Triage'));
    if (isScout) assert.match(messageToText(request.messages.find(message => message.role === 'user')), /issue-1/);
    // Echo is deterministic; supply the intended agent reply and remove its display prefix.
    const result = await echo.generate({ ...request, messages: [{ role: 'user', content: isScout
      ? `${selected.key} Small, safe issue` : 'APPROVE Focused fix' }] });
    return { ...result, content: result.content.replace(/^Echo: /, '') };
  } };
  return { provider, runId: 'test-shift', repoDir: dir, checkpointFile: join(dir, 'checkpoint.json'), ledgerFile: join(dir, 'ledger.db') };
}

test('dry-run executes Omega, records a ledger row and resumes without replaying the fix', async t => {
  const options = setup(t);
  let fixes = 0;
  const handlers = { listIssues: async () => [issue], async fix(selected) {
    assert.deepEqual({ ...selected }, issue);
    fixes++;
    return { status: 'dry-run', message: 'Would fix issue-1' };
  } };
  const summary = await runCycle({ ...options, handlers });
  assert.equal(summary.status, 'dry-run');
  assert.equal(summary.review, 'APPROVE Focused fix');
  assert.equal(JSON.parse(readFileSync(options.checkpointFile, 'utf8')).phase, 'finished');
  const ledger = new Ledger(options.ledgerFile);
  try {
    assert.deepEqual(ledger.list(options.runId).map(({ kind, status }) => [kind, status]), [['dry-run', 'done']]);
  } finally { ledger.close(); }
  assert.deepEqual(await runCycle({ ...options, handlers }), summary);
  assert.equal(fixes, 1);
});

test('an ineligible Scout pick is deferred without invoking the fix', async t => {
  const unsafe = { ...issue, type: 'VULNERABILITY' };
  const summary = await runCycle({ ...setup(t, unsafe), handlers: {
    listIssues: async () => [unsafe], fix: () => assert.fail('fix must not run'),
  } });
  assert.equal(summary.status, 'deferred');
  assert.equal(summary.reason, 'Security vulnerabilities require human review.');
});

test('an ambiguous PR effect is marked uncertain and is not repeated on resume', async t => {
  const options = { ...setup(t), mode: 'live' };
  let attempts = 0;
  const handlers = {
    listIssues: async () => [issue],
    fix: (_, effect) => effect('pr', 'fix-branch', () => {
      attempts++;
      throw new Error('connection lost opening PR');
    }),
  };
  await assert.rejects(runCycle({ ...options, handlers }), /connection lost opening PR/);
  await assert.rejects(runCycle({ ...options, handlers }), /Workflow failed|Will not replay/);
  const ledger = new Ledger(options.ledgerFile);
  try {
    const row = ledger.get(options.runId, 'pr', 'fix-branch');
    assert.equal(row.status, 'uncertain');
    assert.match(row.detail, /connection lost opening PR/);
  } finally { ledger.close(); }
  assert.equal(attempts, 1);
});
