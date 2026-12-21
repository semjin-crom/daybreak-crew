const project = 'semjin-crom_daybreak-crew';

async function get(path, params, fetchImpl) {
  const url = new URL(path, 'https://sonarcloud.io');
  url.search = new URLSearchParams(params);
  const response = await fetchImpl(url.href);
  if (!response.ok) throw new Error(`SonarCloud ${path}: HTTP ${response.status}`);
  return response.json();
}

export async function listIssues(branch = 'main', { fetchImpl = globalThis.fetch } = {}) {
  const { issues } = await get('/api/issues/search', {
    componentKeys: project, branch, issueStatuses: 'OPEN,CONFIRMED', ps: 100,
  }, fetchImpl);
  return issues.map(({ key, rule, type, severity, component, message }) => ({
    key, rule, type, severity, component, message,
  }));
}

export async function qualityGate(branch = 'main', { fetchImpl = globalThis.fetch } = {}) {
  const { projectStatus: { status, conditions } } = await get('/api/qualitygates/project_status', {
    projectKey: project, branch,
  }, fetchImpl);
  return { status, conditions };
}
