import assert from 'node:assert/strict';
import test from 'node:test';
import { listIssues, qualityGate } from '../../crew/sonar.mjs';

const project = 'semjin-crom_daybreak-crew';

test('Sonar maps issues and sends the branch and open statuses', async () => {
  const issue = { key: 'A', rule: 'javascript:S2871', type: 'BUG', severity: 'MAJOR', component: 'component', message: 'Fix it' };
  const issues = await listIssues('fix/one & two', { fetchImpl: async input => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, 'https://sonarcloud.io/api/issues/search');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      componentKeys: project, branch: 'fix/one & two', issueStatuses: 'OPEN,CONFIRMED', ps: '100',
    });
    return Response.json({ issues: [{ ...issue, extra: true }] });
  } });
  assert.deepEqual(issues, [issue]);
});

test('Sonar parses the gate and reports HTTP failures', async () => {
  const gate = { status: 'ERROR', conditions: [{ metricKey: 'coverage', status: 'ERROR' }] };
  assert.deepEqual(await qualityGate(undefined, { fetchImpl: async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/api/qualitygates/project_status');
    assert.deepEqual(Object.fromEntries(url.searchParams), { projectKey: project, branch: 'main' });
    return Response.json({ projectStatus: { ...gate, ignoredConditions: false } });
  } }), gate);
  await assert.rejects(listIssues(undefined, { fetchImpl: async () => new Response(null, { status: 503 }) }), /HTTP 503/);
});
