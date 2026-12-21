export function statistics(records) {
  const ordered = records.map(record => ({
    status: record.status,
    time: record.timestamp === null ? Infinity : Date.parse(record.timestamp),
  })).sort((a, b) => a.time - b.time);
  const runs = ordered.length;
  let passes = 0;
  let flips = 0;
  for (let i = 0; i < runs; i++) {
    if (ordered[i].status === 'pass') passes++;
    if (i > 0 && ordered[i].status !== ordered[i - 1].status) flips++;
  }
  const failures = runs - passes;
  return { runs, passes, failures, failureRate: runs ? failures / runs : 0, flips };
}
