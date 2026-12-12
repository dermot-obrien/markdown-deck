// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginateToFit, estimateHeight, CANVAS } from '../src/layout.mjs';

const table = (n, cell = 'x') => ['| Id | Text |', '|---|---|',
  ...Array.from({ length: n }, (_, i) => `| R-${i + 1} | ${cell} |`)].join('\n');
const long = 'A sentence long enough to wrap across most of a slide when it is set at the table size. '.repeat(3);

test('a table that fits stays on one page, however many rows a fixed limit would allow', () => {
  const body = `Intro.\n\n${table(15)}`;
  assert.deepEqual(paginateToFit(body), [body]);
});

test('a table of long cells splits sooner than one of short cells', () => {
  const short = paginateToFit(table(16));
  const wordy = paginateToFit(table(16, long));
  assert.equal(short.length, 1);
  assert.ok(wordy.length > 1, 'wrapped rows take more room');
  assert.ok(estimateHeight(table(1, long)) > estimateHeight(table(1)));
});

test('the pages are filled evenly and each repeats the header', () => {
  const pages = paginateToFit(table(40));
  assert.equal(pages.length, 2);
  const rows = pages.map((p) => p.split('\n').filter((l) => /^\| R-/.test(l)).length);
  assert.ok(Math.abs(rows[0] - rows[1]) <= 1, `balanced: ${rows}`);
  for (const p of pages) assert.match(p, /^\| Id \| Text \|\n\|---\|---\|/m);
});

test('the minimum scale is honoured', () => {
  assert.ok(paginateToFit(table(24), { minScale: 1 }).length >= paginateToFit(table(24), { minScale: 0.6 }).length);
});

test('text around a table stays in order, and a body with no table is left whole', () => {
  const body = `Before.\n\n${table(40)}\n\nAfter.`;
  const pages = paginateToFit(body);
  assert.match(pages[0], /^Before\./);
  assert.match(pages[pages.length - 1], /After\.$/);
  const words = Array.from({ length: 30 }, () => `- ${long}`).join('\n');
  assert.deepEqual(paginateToFit(words), [words]);
  assert.ok(CANVAS.height > 800);
});

test('a page hint from the document is never exceeded and the pages stay balanced', () => {
  const body = table(60, long);
  const free = paginateToFit(body);
  assert.ok(free.length > 2);
  const two = paginateToFit(body, { maxPages: 2 });
  assert.equal(two.length, 2);
  const rows = two.map((p) => p.split('\n').filter((l) => /^\| R-/.test(l)).length);
  assert.ok(Math.abs(rows[0] - rows[1]) <= 1, `balanced: ${rows}`);
  assert.deepEqual(paginateToFit(table(10), { maxPages: 4 }), [table(10)], 'a hint never adds pages');
});
