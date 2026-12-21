import assert from 'node:assert/strict';
import test from 'node:test';
import { createGithub } from '../../crew/github.mjs';

const sonar = (status, conclusion) => ({ name: 'SonarCloud Code Analysis', status, conclusion, id: 1 });

test('GitHub classifies check runs for the requested commit', async () => {
  for (const [check, expected] of [
    [null, 'unknown'], [sonar('queued', null), 'pending'], [sonar('in_progress', null), 'pending'],
    [sonar('completed', 'success'), 'passed'], [sonar('completed', 'failure'), 'failed'],
    [sonar('completed', 'skipped'), 'failed'],
  ]) {
    const calls = [];
    const github = createGithub({ run: async args => {
      calls.push(args);
      if (args[0] === 'repo') return JSON.stringify({ nameWithOwner: 'owner/repo' });
      return JSON.stringify([{ check_runs: [{ name: 'another job', status: 'completed', conclusion: 'success' }] },
        { check_runs: check ? [check] : [] }]);
    } });
    assert.equal(await github.sonarGateForSha('abc123'), expected);
    const mapped = await github.prChecks('abc123');
    assert.equal(mapped[0].name, 'another job');
    if (check) assert.deepEqual(mapped[1], { name: check.name, status: check.status, conclusion: check.conclusion });
    assert.deepEqual(calls, [['repo', 'view', '--json', 'nameWithOwner'], ...Array.from({ length: 2 }, () =>
      ['api', 'repos/owner/repo/commits/abc123/check-runs?per_page=100', '--paginate', '--slurp'])]);
  }
});

test('GitHub never merges without a head SHA', async () => {
  const calls = [];
  const github = createGithub({ run: async args => { calls.push(args); return ''; } });
  await assert.rejects(github.mergePr(42), /SHA is required/);
  await assert.rejects(github.mergePr(42, ' '), /SHA is required/);
  await github.mergePr(42, 'abc123');
  assert.deepEqual(calls, [['pr', 'merge', '--merge', '--match-head-commit', 'abc123', '--', '42']]);
});
