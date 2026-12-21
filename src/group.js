export function group(records) {
  const groups = new Map();
  for (const record of records) {
    const id = record.suite == null ? record.testId : `${record.suite}::${record.testId}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(record);
  }
  return new Map([...groups.keys()].sort().map(id => [id, groups.get(id)]));
}
