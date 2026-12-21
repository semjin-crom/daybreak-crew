import { runCommand } from './mechanic.mjs';

export function createGithub({ repoDir, run = async args => (await runCommand('gh', args, repoDir)).stdout } = {}) {
  let repository;
  async function repo() {
    repository ??= JSON.parse(await run(['repo', 'view', '--json', 'nameWithOwner'])).nameWithOwner;
    return repository;
  }
  async function prChecks(sha) {
    const endpoint = `repos/${await repo()}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`;
    const pages = JSON.parse(await run(['api', endpoint, '--paginate', '--slurp']));
    return [pages].flat().flatMap(page => page.check_runs.map(({ name, status, conclusion }) => ({ name, status, conclusion })));
  }
  return {
    async createBranch(name, from = 'main') {
      const prefix = `repos/${await repo()}/git`;
      const { object: { sha } } = JSON.parse(await run(['api', `${prefix}/ref/heads/${encodeURIComponent(from)}`]));
      await run(['api', `${prefix}/refs`, '-f', `ref=refs/heads/${name}`, '-f', `sha=${sha}`]);
    },
    async pushBranch(name) {
      // gh has no branch-push command; pushing sends local objects via Git.
      await runCommand('git', ['push', 'origin', `refs/heads/${name}:refs/heads/${name}`], repoDir);
    },
    async openPr({ base, head, title, body }) {
      return (await run(['pr', 'create', '--base', base, '--head', head, '--title', title, '--body', body])).trim();
    },
    prChecks,
    async sonarGateForSha(sha) {
      const checks = (await prChecks(sha)).filter(check => check.name === 'SonarCloud Code Analysis');
      if (!checks.length) return 'unknown';
      if (checks.some(check => check.status !== 'completed')) return 'pending';
      return checks.every(check => check.conclusion === 'success') ? 'passed' : 'failed';
    },
    async mergePr(number, expectedSha) {
      if (typeof expectedSha !== 'string' || !expectedSha.trim()) throw new Error('Expected head SHA is required');
      await run(['pr', 'merge', '--merge', '--match-head-commit', expectedSha, '--', String(number)]);
    },
    async closePr(number) {
      await run(['pr', 'close', '--', String(number)]);
    },
  };
}
