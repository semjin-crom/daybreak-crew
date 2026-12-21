import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateReport } from '../../crew/morning-report.mjs';

test('Morning Report aggregates cycle, batch, idle, and main evidence', async t => {
  const repoDir = await mkdtemp(join(tmpdir(), 'daybreak-report-'));
  t.after(() => rm(repoDir, { recursive: true, force: true }));
  const shiftId = 'fake';
  const dir = join(repoDir, 'runs', shiftId);
  const batch = join(dir, 'verify', 'batch-1');
  await mkdir(batch, { recursive: true });
  await writeFile(join(dir, 'supervisor-state.json'), JSON.stringify({ shiftId,
    cycles: [{ n: 1, status: 'merged', issueKey: 'S1', prUrl: 'https://github.com/example/example/pull/1' },
      { n: 2, status: 'failed', error: 'No summary' }],
    tirionLaunches: 5, fixJobs: 1, idlePeriods: [{ reason: 'Phase 3' }],
    verifyBatches: [{ batch: 1, seed: 1001, ok: true }, { batch: 2, seed: 1002, ok: false }],
  }));
  await writeFile(join(batch, 'result.json'), JSON.stringify({ batch: 1, seed: 1001, ok: true }));
  const summary = await generateReport({ repoDir, shiftId, sonar: {
    listIssues: async branch => { assert.equal(branch, 'main'); return [{ key: 'S2', message: 'Open' }]; },
    qualityGate: async branch => { assert.equal(branch, 'main'); return { status: 'ERROR', conditions: [{ metricKey: 'coverage' }] }; },
  } });
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8')), summary);
  const markdown = await readFile(join(dir, 'morning-report.md'), 'utf8');
  for (const text of ['Cycles run: 2', 'Verify batches: 2 total, 1 ok, 1 failed', 'accounting): 5', 'Started: unknown',
    'issue S1', 'error: No summary', 'Phase 3', 'Remaining open issues on main (1)', 'quality gate: ERROR', 'coverage']) {
    assert.ok(markdown.includes(text), `Missing ${text}`);
  }
});
