#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parse } from '../src/parse.js';
import { normalize } from '../src/normalize.js';
import { group } from '../src/group.js';
import { statistics } from '../src/statistics.js';
import { classify } from '../src/classify.js';
import { compare } from '../src/compare.js';
import { renderJson } from '../src/render-json.js';
import { renderMarkdown } from '../src/render-markdown.js';

function history(text) {
  const parsed = parse(text);
  const { records, invalid, duplicates } = normalize(parsed.records);
  const tests = [...group(records)].map(([testId, entries]) => {
    const stats = statistics(entries);
    return { testId, classification: classify(stats), ...stats };
  });
  return { counts: { errors: parsed.errors, invalid, duplicates, records: records.length, tests: tests.length }, tests };
}

function main([command, ...args]) {
  const arity = command === 'report' ? 1 : command === 'compare' ? 2 : 0;
  const paths = args.slice(0, arity);
  const options = args.slice(arity);
  const format = options.length ? options[1] : 'json';
  if (!arity || paths.length !== arity || paths.includes('--format') ||
      (options.length && (options.length !== 2 || options[0] !== '--format')) ||
      !['json', 'markdown'].includes(format)) {
    console.error('Usage: flakebook report <history> | compare <base> <head> [--format json|markdown]');
    return 2;
  }
  const histories = [];
  for (const path of paths) {
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch (error) {
      console.error(`Cannot read ${JSON.stringify(path)} (${error.code ?? 'input error'}).`);
      return 2;
    }
    histories.push(history(text));
  }
  const report = command === 'report' ? histories[0] : compare(...histories);
  process.stdout.write(format === 'json' ? renderJson(report) : renderMarkdown(report));
  return 0;
}

process.exitCode = main(process.argv.slice(2));
