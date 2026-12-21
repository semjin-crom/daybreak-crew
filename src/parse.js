export function parse(text) {
  const records = [];
  let errors = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      errors++;
    }
  }
  return { records, errors };
}
