const safeRules = new Set(['javascript:S2871', 'javascript:S7773']);
const writablePath = /^(src|test|fixtures|bin)\/.+/;

export function classifyIssue({ rule, type }) {
  if (type === 'VULNERABILITY') return { action: 'defer', reason: 'Security vulnerabilities require human review.' };
  if (safeRules.has(rule) && (type === 'BUG' || type === 'CODE_SMELL')) {
    return { action: 'fix', reason: `${rule} is on the safe-fix list; the diff must preserve public exports.` };
  }
  return { action: 'defer', reason: `${rule ?? 'Unknown rule'} (${type ?? 'unknown type'}) is not approved for automatic fixes.` };
}

function diffPath(value) {
  const path = value.split('\t', 1)[0];
  if (!path.startsWith('"')) return path;
  try { return JSON.parse(path); } catch { return path; }
}

function filePath(value, prefix) {
  const path = diffPath(value);
  if (path === '/dev/null') return null;
  return path.startsWith(prefix) ? path.slice(2) : path;
}

export function checkDiff(diffText, { jobType }) {
  const violations = new Set();
  let file;
  let before = 0;
  let after = 0;
  const isTest = path => path?.startsWith('test/');

  function finishFile() {
    if (!file) return;
    const { oldPath, newPath, paths, added, deleted } = file;
    for (const path of [oldPath, newPath, ...paths]) {
      if (path !== null && (!writablePath.test(path) || path.split('/').some(part => part === '.' || part === '..'))) {
        violations.add(`Path is outside writable directories: ${path}`);
      }
    }
    if (oldPath === null && newPath === null) violations.add('Could not identify the changed file.');
    if (jobType === 'fix') {
      if (deleted || newPath === null) violations.add(`Fix job deletes a file: ${oldPath}`);
      if (!added && (isTest(oldPath) || isTest(newPath) || paths.some(isTest))) {
        violations.add(`Fix job modifies or deletes a test file: ${newPath ?? oldPath}`);
      }
    }
    if (jobType === 'test-add' && isTest(oldPath) && (deleted || oldPath !== newPath)) {
      violations.add(`Test-add job removes or renames a test file: ${oldPath}`);
    }
  }

  const lines = diffText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (before || after) {
      if (line.startsWith('\\ ')) continue;
      if (line.startsWith('+') && after) {
        after--;
        if (/NOSONAR|eslint-disable|sonar\.issue\.ignore/.test(line)) {
          violations.add(`Gate-weakening directive added in ${file.newPath}: ${line.slice(1)}`);
        }
        continue;
      }
      if (line.startsWith('-') && before) {
        before--;
        if (jobType === 'fix' && file.oldPath?.startsWith('src/') && line.includes('export ')) {
          violations.add(`Fix job removes a public export in ${file.oldPath}`);
        }
        if (jobType === 'test-add' && (isTest(file.oldPath) || isTest(file.newPath))) {
          violations.add(`Test-add job removes an existing line in ${file.oldPath}`);
        }
        continue;
      }
      if (line.startsWith(' ') && before && after) {
        before--;
        after--;
        continue;
      }
      violations.add('Malformed diff hunk.');
      before = after = 0;
    }

    if (line.startsWith('diff --git ')) {
      finishFile();
      const paths = /^diff --git (a\/.*|"a\/.*") (b\/.*|"b\/.*")$/.exec(line);
      const oldPath = paths ? filePath(paths[1], 'a/') : null;
      const newPath = paths ? filePath(paths[2], 'b/') : null;
      file = { oldPath, newPath, paths: [oldPath, newPath], headers: false };
    } else if (line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) {
      if (!file || file.headers) {
        finishFile();
        file = { paths: [] };
      }
      file.oldPath = filePath(line.slice(4), 'a/');
      file.newPath = filePath(lines[++i].slice(4), 'b/');
      file.added ||= file.oldPath === null;
      file.headers = true;
    } else if (file && /^(GIT binary patch|Binary files .* differ)$/.test(line)) {
      if (jobType === 'test-add' && !file.added && (isTest(file.oldPath) || isTest(file.newPath))) {
        violations.add(`Cannot verify append-only changes in binary test file: ${file.newPath}`);
      }
    } else if (file && line.startsWith('deleted file mode ')) {
      file.deleted = true;
    } else if (file && line.startsWith('new file mode ')) {
      file.added = true;
      file.oldPath = null;
    } else if (file && /^(rename|copy) (from|to) /.test(line)) {
      const [, kind, side, value] = /^(rename|copy) (from|to) (.*)$/.exec(line);
      const path = diffPath(value);
      file.paths.push(path);
      if (side === 'from' && kind === 'rename') file.oldPath = path;
      if (side === 'to') file.newPath = path;
    } else if (line.startsWith('@@')) {
      const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      if (!file || !hunk) violations.add('Malformed diff hunk header.');
      else {
        before = Number(hunk[1] ?? 1);
        after = Number(hunk[2] ?? 1);
      }
    }
  }
  if (before || after) violations.add('Incomplete diff hunk.');
  finishFile();
  return { ok: violations.size === 0, violations: [...violations] };
}
