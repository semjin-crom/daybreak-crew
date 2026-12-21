export function group(records) {
  const groups = new Map();
  for (const record of records) {
    if (!groups.has(record.testId)) groups.set(record.testId, []);
    groups.get(record.testId).push(record);
  }
  const ids = [...groups.keys()].sort((left, right) => {
    const a = `${left}`;
    const b = `${right}`;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return new Map(ids.map(id => [id, groups.get(id)]));
}
