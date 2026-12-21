import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { createGithub } from './github.mjs';
import { invokeTirionFix, runCommand } from './mechanic.mjs';
import { checkDiff } from './policy.mjs';
import { listIssues } from './sonar.mjs';
import { runCycle } from './workflow.mjs';

const usage = 'Usage: node crew/run-shift.mjs --mode dry-run|live [--once] [--shift-id <id>] [--repo-dir <path>]';

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (!['--once', '--mode', '--shift-id', '--repo-dir'].includes(flag) || Object.hasOwn(options, flag)) return;
    if (flag === '--once') options[flag] = true;
    else {
      const value = args[++index];
      if (!value || value.startsWith('--')) return;
      options[flag] = value;
    }
  }
  const mode = options['--mode'];
  const shiftId = options['--shift-id'] ?? randomUUID();
  if (!['dry-run', 'live'].includes(mode) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(shiftId)) return;
  return { mode, shiftId, repoDir: resolve(options['--repo-dir'] ?? process.cwd()) };
}

function liveHandlers({ repoDir, shiftId }) {
  const git = async (...args) => (await runCommand('git', args, repoDir)).stdout;
  const github = createGithub({ repoDir });
  const branch = `daybreak/${shiftId}`;
  // Runtime files are untracked and never staged. Refuse even tracked edits under runs/.
  const paths = ['--', '.', ':(exclude)runs/'];
  const patch = () => git('-c', 'core.quotePath=true', 'diff', '--cached', '--no-ext-diff', '--no-textconv',
    '--no-renames', '--binary', '--src-prefix=a/', '--dst-prefix=b/', 'HEAD');
  return {
    listIssues,
    async fix(issue, effect) {
      if (await git('status', '--porcelain', '--untracked-files=all', ...paths) ||
          await git('status', '--porcelain', '--untracked-files=no')) {
        throw new Error('Live shifts require a clean checkout (apart from untracked runs/)');
      }
      await git('fetch', 'origin', 'refs/heads/main:refs/remotes/origin/main');
      const baseSha = (await git('rev-parse', 'refs/remotes/origin/main')).trim();
      const { exitCode, resultFile, attempts } = await effect('branch', branch, () => invokeTirionFix({
        repoDir, branch, issue, from: baseSha,
      }));
      await rm(dirname(resultFile), { recursive: true, force: true });
      if (exitCode !== 0) throw new Error(`Tirion build failed: ${exitCode ?? 'terminated'}`);
      if ((await git('rev-parse', 'HEAD')).trim() !== baseSha ||
          (await git('symbolic-ref', '--short', 'HEAD')).trim() !== branch) {
        throw new Error('Mechanic changed the checked-out branch or committed');
      }
      await git('add', '-A', ...paths);
      const diff = await patch();
      if (!diff) return { status: 'deferred', reason: 'Mechanic produced no diff', branch, mechanicAttempts: attempts };
      const inspection = checkDiff(diff, { jobType: 'fix' });
      if (!inspection.ok || /^(?:GIT binary patch|(?:old|new|new file) mode (?:120000|160000))$/m.test(diff)) {
        return { status: 'deferred', reason: 'Diff failed policy', violations: inspection.violations, branch, mechanicAttempts: attempts };
      }
      const tree = (await git('write-tree')).trim();
      const tests = await runCommand('npm', ['test'], repoDir, { allowFailure: true });
      if (tests.exitCode !== 0) return { status: 'deferred', reason: 'Tests failed', branch, mechanicAttempts: attempts };
      if ((await git('write-tree')).trim() !== tree || await git('diff', '--name-only') ||
          await git('ls-files', '--others', '--exclude-standard', ...paths)) {
        throw new Error('Working tree changed during tests');
      }
      await effect('commit', branch, () => git('commit', '-m', `Fix Sonar issue ${issue.key}`));
      const sha = (await git('rev-parse', 'HEAD')).trim();
      if ((await git('rev-parse', 'HEAD^{tree}')).trim() !== tree ||
          (await git('rev-parse', 'HEAD^')).trim() !== baseSha) throw new Error('Commit differs from reviewed changes');
      await effect('push', branch, () => github.pushBranch(branch));
      const prUrl = await effect('pr', branch, async () => {
        const url = await github.openPr({ base: 'main', head: branch, title: `Fix Sonar issue ${issue.key}`,
          body: 'One policy-approved Sonar fix. Local tests passed. Awaiting Steward and SonarCloud.' });
        prNumber(url);
        return url;
      });
      let gate;
      for (let attempt = 0; attempt < 30; attempt++) {
        if (attempt) await sleep(10_000);
        gate = await github.sonarGateForSha(sha);
        if (gate === 'passed' || gate === 'failed') break;
      }
      return { status: 'review', branch, sha, prUrl, gate, mechanicAttempts: attempts,
        diffSummary: (await git('show', '--stat', '--format=', sha)).trim(),
        diff: diff.slice(0, 12_000), truncated: diff.length > 12_000 };
    },
    async finalize(job, approved, effect) {
      if (job.status !== 'review') return job.status;
      const number = prNumber(job.prUrl);
      if (approved && !job.truncated && job.gate === 'passed') {
        await effect('merge', job.prUrl, () => github.mergePr(number, job.sha), { skipDone: true });
        return 'merged';
      }
      await effect('close', job.prUrl, () => github.closePr(number), { skipDone: true });
      return 'abandoned';
    },
  };
}

function prNumber(url) {
  const match = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/([1-9]\d*)$/.exec(url);
  if (!match) throw new Error('Expected a GitHub pull request URL');
  return match[1];
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  if (!options) { console.error(usage); return 2; }
  const { mode, shiftId, repoDir } = options;
  const dir = join(repoDir, 'runs', shiftId);
  const onEvent = async ({ kind, nodeId, effect, key, error, message }) => {
    const timestamp = new Date().toISOString();
    const event = { timestamp, kind, nodeId, effect, key, error, message };
    const line = [kind, nodeId, effect, key, error, message].filter(Boolean).join(' — ').replace(/[\r\n]+/g, ' ');
    await appendFile(join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`);
    await appendFile(join(dir, 'timeline.md'), `- ${timestamp} ${line}\n`);
  };
  try {
    await mkdir(dir, { recursive: true });
    await onEvent({ kind: 'crew.shift.started', message: mode });
    const handlers = mode === 'live' ? liveHandlers(options) : {
      listIssues,
      async fix(issue) {
        const message = `Would branch, fix ${issue.key}, test, check diff, open PR, wait for SonarCloud, and request review before merge`;
        await onEvent({ kind: 'crew.dry-run', message });
        return { status: 'dry-run', message };
      },
    };
    const summary = await runCycle({ repoDir, mode, handlers, checkpointFile: join(dir, 'checkpoint.json'), runId: shiftId, onEvent });
    await onEvent({ kind: 'crew.shift.finished', message: summary.status });
    const { diff, ...publicSummary } = summary;
    console.log(JSON.stringify({ shiftId, mode, ...publicSummary }));
    return 0;
  } catch (error) {
    const message = String(error);
    await onEvent({ kind: 'crew.shift.failed', error: message }).catch(() => {});
    console.error(message);
    console.log(JSON.stringify({ shiftId, mode, status: 'failed', error: message }));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
