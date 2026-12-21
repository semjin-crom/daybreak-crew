function escape(text) {
  return text.replace(/[\r\n\u2028\u2029]/g, ' ').replace(/[\\`*_{}\[\]()#+.!<>|&~-]/g, '\\$&');
}

function counts(summary) {
  return Object.keys(summary)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map(key => `- ${key}: ${summary[key]}`);
}

export function renderMarkdown(report) {
  const lines = [];
  if (report.tests) {
    lines.push('# Flakebook report', '', ...counts(report.counts), '');
    if (report.tests.length === 0) lines.push('No tests.');
    else {
      lines.push('| Test | Classification | Runs | Passes | Failures | Failure rate | Flips |',
        '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
      for (const test of report.tests) {
        const { testId, classification, runs, passes, failures, failureRate, flips } = test;
        lines.push(`| ${escape(testId)} | ${classification} | ${runs} | ${passes} | ${failures} | ${(failureRate * 100).toFixed(2)}% | ${flips} |`);
      }
    }
  } else {
    lines.push('# Flakebook comparison', '', '## Baseline', '', ...counts(report.counts.base),
      '', '## Head', '', ...counts(report.counts.head));
    for (const [key, ids] of Object.entries(report.changes)) {
      lines.push('', `## ${key}`, '', ...(ids.length ? ids.map(id => `- ${escape(id)}`) : ['None.']));
    }
  }
  return lines.join('\n') + '\n';
}
