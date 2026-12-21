import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from '../../src/parse.js';

test('counts malformed lines and continues past them', () => {
  assert.deepEqual(parse('{"status":"pass"}\r\n{\r\n \r\nnull\r\nnope'), {
    records: [{ status: 'pass' }, null], errors: 2,
  });
});

test('empty or whitespace-only input has no records or errors', () => {
  for (const text of ['', ' \n\r\n\t']) assert.deepEqual(parse(text), { records: [], errors: 0 });
});
