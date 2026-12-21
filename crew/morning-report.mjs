import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listIssues, qualityGate } from './sonar.mjs';

const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const show = value => String(value ?? 'unknown').replace(/[\r\n]+/g, ' ');

export async function generateReport({ shiftId, repoDir = process.cwd(), sonar } = {}) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(shiftId ?? '')) throw new Error('Invalid shift ID');
  const dir = join(repoDir, 'runs', shiftId);
  const state = await readJson(join(dir, 'supervisor-state.json'));
  const errors = {};
  const batches = new Map((state.verifyBatches ?? []).map(batch => [batch.batch, batch]));
  const entries = await readdir(join(dir, 'verify'), { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') errors.verify = error.message;
    return [];
  });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const result = await readJson(join(dir, 'verify', entry.name, 'result.json'));
      if (!Number.isSafeInteger(result.batch) || typeof result.ok !== 'boolean') throw new Error('Invalid verify result');
      // A recorded supervisor failure (e.g. deadline or process failure) takes precedence.
      batches.set(result.batch, { ...result, ...batches.get(result.batch) });
    } catch (error) {
      (errors.verifyResults ??= {})[entry.name] = error.message;
    }
  }
  const fetchImpl = url => fetch(url, { signal: AbortSignal.timeout(15_000) });
  const query = async (name, fn) => {
    try { return await fn('main', { fetchImpl }); }
    catch (error) { errors[name] = error.message; return null; }
  };
  const [issues, gate] = await Promise.all([
    query('issues', sonar?.listIssues ?? listIssues), query('gate', sonar?.qualityGate ?? qualityGate),
  ]);
  const results = [...batches.values()].sort((a, b) => a.batch - b.batch);
  const countsKnown = Array.isArray(state.verifyBatches) || entries.length > 0;
  const summary = {
    shiftId, startedAt: state.startedAt ?? null, endedAt: state.endedAt ?? null,
    deadlineAt: state.deadlineAt ?? null, status: state.status ?? null,
    cyclesCompleted: state.cycles?.length ?? null, cycles: state.cycles ?? null,
    tirionLaunches: state.tirionLaunches ?? null, fixJobs: state.fixJobs ?? null,
    verify: { total: countsKnown ? results.length : null,
      ok: countsKnown ? results.filter(batch => batch.ok === true).length : null,
      failed: countsKnown ? results.filter(batch => batch.ok === false).length : null,
      unknown: countsKnown ? results.filter(batch => typeof batch.ok !== 'boolean').length : null, batches: results },
    idlePeriods: state.idlePeriods ?? null, openIssues: issues ?? null,
    openIssueCount: issues && issues.length < 100 ? issues.length : null,
    finalGate: gate ?? null, phase3Gate: state.finalGate ?? null, errors,
  };
  const list = (items, render) => items == null ? '- unknown' : items.length ? items.map(render).join('\n') : '- None';
  const lines = [
    `# Daybreak morning report: ${shiftId}`, '',
    `- Started: ${show(summary.startedAt)}`, `- Ended: ${show(summary.endedAt)}`,
    `- Scheduled deadline: ${show(summary.deadlineAt)}`, `- Status: ${show(summary.status)}`,
    `- Cycles run: ${show(summary.cyclesCompleted)}`,
    `- Verify batches: ${show(summary.verify.total)} total, ${show(summary.verify.ok)} ok, ${show(summary.verify.failed)} failed, ${show(summary.verify.unknown)} unknown`,
    `- Tirion launches (supervisor accounting): ${show(summary.tirionLaunches)}`,
    `- Fix jobs: ${show(summary.fixJobs)}`, '', '## Cycles', '',
    list(summary.cycles, cycle => {
      const fields = [`- c${show(cycle.n)}: ${show(cycle.status)}`];
      if (cycle.issueKey || cycle.status === 'merged') fields.push(`issue ${show(cycle.issueKey)}`);
      if (cycle.prUrl || cycle.status === 'merged') fields.push(`PR ${show(cycle.prUrl)}`);
      if (cycle.reason || cycle.status === 'deferred') fields.push(`reason: ${show(cycle.reason)}`);
      if (cycle.error || cycle.status === 'failed') fields.push(`error: ${show(cycle.error)}`);
      return fields.join(' — ');
    }), '', '## IDLE periods', '',
    list(summary.idlePeriods, period => `- ${show(period.startedAt)} to ${show(period.endedAt)} — ${show(period.reason)}`),
    '', `## Remaining open issues on main (${show(summary.openIssueCount)})`, '',
    ...(issues?.length === 100 ? ['Sonar returned its page limit; total is unknown.', ''] : []),
    list(issues, issue => `- ${show(issue.key)} (${show(issue.severity)}): ${show(issue.message)}`),
    '', `## Final main quality gate: ${show(gate?.status)}`, '',
    list(gate?.conditions, condition => `- ${show(condition.metricKey)}: ${show(condition.status)} (actual ${show(condition.actualValue)}, threshold ${show(condition.errorThreshold)}, comparator ${show(condition.comparator)})`),
  ];
  if (Object.keys(errors).length) lines.push('', '## Evidence errors', '', ...Object.entries(errors)
    .map(([name, error]) => `- ${name}: ${show(typeof error === 'string' ? error : JSON.stringify(error))}`));
  await writeFile(join(dir, 'morning-report.md'), `${lines.join('\n')}\n`);
  await writeFile(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const options = {};
  try {
    for (let i = 0; i < args.length; i += 2) {
      const key = { '--shift-id': 'shiftId', '--repo-dir': 'repoDir' }[args[i]];
      const value = args[i + 1];
      if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw new Error('Invalid arguments');
      options[key] = value;
    }
    await generateReport(options);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
