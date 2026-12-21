export function normalize(records) {
  const normalized = [];
  const seen = new Set();
  let invalid = 0;
  let duplicates = 0;
  for (const record of records) {
    if (!record || typeof record.testId !== 'string' || !record.testId.trim() ||
        (record.status !== 'pass' && record.status !== 'fail')) {
      invalid++;
      continue;
    }
    const timestamp = record.timestamp;
    const time = typeof timestamp === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)
      ? Date.parse(timestamp) : Number.NaN;
    const entry = {
      testId: record.testId.trim(),
      suite: typeof record.suite === 'string' ? record.suite : null,
      status: record.status,
      durationMs: Number.isFinite(record.durationMs) && record.durationMs >= 0 ? record.durationMs : null,
      timestamp: Number.isFinite(time) ? new Date(time).toISOString() : null,
      runId: typeof record.runId === 'string' ? record.runId : null,
    };
    const key = JSON.stringify(entry);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    normalized.push(entry);
  }
  return { records: normalized, invalid, duplicates };
}
