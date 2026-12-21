export function compare(base, head) {
  const before = new Map(base.tests.map(test => [test.testId, test.classification]));
  const after = new Map(head.tests.map(test => [test.testId, test.classification]));
  const changes = { newFlaky: [], recovered: [], regressed: [], stillFailing: [], added: [], removed: [] };
  for (const id of [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const previous = before.get(id);
    const current = after.get(id);
    if (!before.has(id)) changes.added.push(id);
    else if (!after.has(id)) changes.removed.push(id);
    else {
      if (current === 'flaky' && previous !== 'flaky') changes.newFlaky.push(id);
      if (current === 'stable-pass' && (previous === 'stable-fail' || previous === 'flaky')) changes.recovered.push(id);
      if (current === 'stable-fail' && previous === 'stable-pass') changes.regressed.push(id);
      if (current === 'stable-fail' && previous === 'stable-fail') changes.stillFailing.push(id);
    }
  }
  return { changes, counts: { base: base.counts, head: head.counts } };
}
