export function classify({ runs, passes, failures }) {
  if (runs < 3) return 'insufficient-data';
  if (passes && failures) return 'flaky';
  return failures ? 'stable-fail' : 'stable-pass';
}
