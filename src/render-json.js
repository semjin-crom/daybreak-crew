function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map(key => [key, ordered(value[key])]));
  }
  return value;
}

export function renderJson(report) {
  const data = report.tests ? {
    ...report,
    tests: [...report.tests].sort((a, b) => a.testId < b.testId ? -1 : Number(a.testId > b.testId)),
  } : report;
  return JSON.stringify(ordered(data), null, 2) + '\n';
}
