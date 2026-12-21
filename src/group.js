export function group(records) {
  const groups = new Map();
  for (const record of records) {
    if (!groups.has(record.testId)) groups.set(record.testId, []);
    groups.get(record.testId).push(record);
  }
  return new Map([...groups.keys()].sort().map(id => [id, groups.get(id)]));
}
