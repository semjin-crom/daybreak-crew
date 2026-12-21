import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computePhase, loadState, parseArgs, saveState } from '../../crew/supervise.mjs';

test('supervisor validates options and applies defaults', () => {
  assert.deepEqual(parseArgs(['--shift-id', 'night']), { shiftId: 'night', durationMin: 375, patrolMin: 15,
    maxFixJobs: 8, maxTirionLaunches: 32, cycleMode: 'live', phase1Min: 240, phase2Min: 90, repoDir: process.cwd() });
  assert.equal(parseArgs(['--shift-id', 'night', '--cycle-mode', 'dry-run', '--phase1-min', '0']).phase1Min, 0);
  for (const args of [['--shift-id', '../night'], ['--patrol-min', '0'], ['--duration-min', '-1'],
    ['--max-fix-jobs', '1.1'], ['--max-tirion-launches', 'NaN'], ['--phase2-min', 'Infinity'],
    ['--cycle-mode', 'prod'], ['--shift-id', 'again'], ['--bogus', 'yes'], ['--repo-dir']]) {
    assert.equal(parseArgs(['--shift-id', 'night', ...args]), undefined);
  }
  assert.equal(parseArgs([]), undefined);
});

test('phase boundaries are exclusive at the end of each phase', () => {
  assert.deepEqual([0, 239.99, 240, 329.99, 330].map(elapsed => computePhase(elapsed, 240, 90)), [1, 1, 2, 2, 3]);
  assert.equal(computePhase(0, 0, 0), 3);
});

test('persisted state resumes with the original deadline and finished work', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'daybreak-state-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'supervisor-state.json');
  const shiftId = 'night';
  const original = await loadState(path, { shiftId, durationMin: 30 }, 0);
  assert.equal(original.startedAt, '1970-01-01T00:00:00.000Z');
  assert.equal(original.deadlineAt, '1970-01-01T00:30:00.000Z');
  original.cycles.push({ n: 1, status: 'merged' });
  original.verifyBatches.push({ batch: 1, seed: 1001, ok: true });
  await saveState(path, original);
  assert.deepEqual(await loadState(path, { shiftId, durationMin: 375 }, 10_000), original);
  await assert.rejects(loadState(path, { shiftId: 'other', durationMin: 375 }), /Invalid supervisor state/);
});
