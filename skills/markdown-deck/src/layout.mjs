// SPDX-License-Identifier: Apache-2.0
// Paginating a slide body to fit the slide, rather than by a fixed number of table rows.
//
// The body is estimated against the canvas _base.css lays out: 1920x1080, a header of about
// 134px (166 with an eyebrow), and a body box 1744px wide inside 88px side padding and 30px
// top and 52px bottom padding. Each block's height is estimated from its text and the font
// sizes _base.css gives it; a table's columns are sized as the browser's automatic table
// layout sizes them, so a long cell wraps and its row grows. The page count is the fewest
// that fit at no less than `minScale` (the browser then fits each page exactly), and the
// blocks are spread so the pages are filled evenly.
//
// The constants are calibrated against the browser's own fit of this repository's decks:
// the estimate comes out within about 5% below to 12% above the height laid out, so a page it
// keeps whole fits at about the minimum scale, and one it gets wrong is still fitted in the
// browser, only smaller.

import { FENCE_RE, TABLE_DELIM_RE, paginateTables as paginateRows } from './parse.mjs';

export const CANVAS = Object.freeze({
  width: 1744,
  height: 1080 - 134 - 30 - 52,
  eyebrow: 32,
});
export const DEFAULT_MIN_SCALE = 0.75;

const EM = 0.47;                              // average glyph width in a table cell, in ems
const PEM = 0.42;                             // and in running text and lists (calibrated)

const TYPE = {
  p: { size: 26, line: 39, after: 18, indent: 0 },
  li: { size: 24, line: 36, after: 8, indent: 30, listAfter: 18 },
  h2: { height: 30 * 1.25 + 26 + 12 },
  h3: { height: 24 * 1.25 + 20 + 10 },
  quote: { size: 24, line: 36, pad: 36 + 20 },
  code: { line: 30, pad: 44 + 20 },
  table: { size: 21, line: 26, cellPadX: 32, tdPadY: 23, thPadY: 25, after: 22 },
  image: 720,
  imageAlone: 820,
};

/** Text as it is shown: inline markup, link targets and HTML tags gone. */
export function visibleText(s) {
  return String(s)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`~]+/g, '')
    .replace(/&[a-z]+;|&#\d+;/gi, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapLines(text, charsPerLine) {
  const t = visibleText(text);
  if (!t || t.length <= charsPerLine) return 1;
  // Word wrapping leaves each line a little short of full; 1.02 covers it.
  return Math.ceil((t.length * 1.02) / Math.max(1, charsPerLine));
}

function cells(row) {
  let r = row.trim();
  if (r.startsWith('|')) r = r.slice(1);
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1);
  return r.split(/(?<!\\)\|/).map((c) => c.trim());
}

/**
 * Column widths, in characters, as an automatic table layout gives them: every column at
 * least its longest word, then the remaining width shared in proportion to how much more
 * each column's longest cell wants.
 */
export function columnWidths(rows, width) {
  const n = Math.max(...rows.map((r) => r.length));
  const chars = (width - n * TYPE.table.cellPadX) / (TYPE.table.size * EM);
  const desired = Array(n).fill(1);
  const minimum = Array(n).fill(1);
  for (const r of rows) {
    r.forEach((c, i) => {
      const t = visibleText(c);
      desired[i] = Math.max(desired[i], t.length);
      minimum[i] = Math.max(minimum[i], ...t.split(' ').map((w) => w.length), 1);
    });
  }
  const total = desired.reduce((a, b) => a + b, 0);
  if (total <= chars) return desired;
  const minTotal = minimum.reduce((a, b) => a + b, 0);
  const spare = Math.max(0, chars - minTotal);
  const want = desired.reduce((a, d, i) => a + (d - minimum[i]), 0) || 1;
  return desired.map((d, i) => minimum[i] + (spare * (d - minimum[i])) / want);
}

function rowHeight(row, widths, header) {
  const lines = Math.max(1, ...row.map((c, i) => wrapLines(c, widths[i] || 1)));
  return lines * TYPE.table.line + (header ? TYPE.table.thPadY : TYPE.table.tdPadY);
}

/** A run of text between tables, split into blocks with an estimated height each. */
function textBlocks(text, width) {
  const out = [];
  const lines = text.split('\n');
  let chunk = [];
  let fenced = false;
  const flush = () => {
    const t = chunk.join('\n').trim();
    chunk = [];
    if (!t) return;
    out.push({ kind: 'text', text: t, height: blockHeight(t, width) });
  };
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      fenced = !fenced;
      chunk.push(line);
      if (!fenced) flush();
      continue;
    }
    if (!fenced && !line.trim()) { flush(); continue; }
    if (!fenced && /^#{1,6}\s/.test(line)) { flush(); chunk.push(line); flush(); continue; }
    chunk.push(line);
  }
  flush();
  return out;
}

export function blockHeight(block, width = CANVAS.width) {
  const first = block.split('\n')[0];
  if (FENCE_RE.test(first)) return block.split('\n').length * TYPE.code.line + TYPE.code.pad;
  if (/^##\s/.test(first)) return TYPE.h2.height;
  if (/^#{3,6}\s/.test(first)) return TYPE.h3.height;
  if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(block)) return TYPE.image;
  if (/^\s*>/.test(first)) {
    const t = block.replace(/^\s*>\s?/gm, '');
    return wrapLines(t, (width - 60) / (TYPE.quote.size * PEM)) * TYPE.quote.line + TYPE.quote.pad;
  }
  if (/^\s*([-*+]|\d+[.)])\s/.test(first)) {
    const items = [];
    for (const line of block.split('\n')) {
      if (/^\s*([-*+]|\d+[.)])\s/.test(line) || !items.length) items.push(line);
      else items[items.length - 1] += ` ${line.trim()}`;
    }
    const per = (width - TYPE.li.indent) / (TYPE.li.size * PEM);
    return items.reduce((h, it) => h + wrapLines(it.replace(/^\s*([-*+]|\d+[.)])\s/, ''), per) * TYPE.li.line
      + TYPE.li.after, 0) + TYPE.li.listAfter;
  }
  return wrapLines(block, width / (TYPE.p.size * PEM)) * TYPE.p.line + TYPE.p.after;
}

/** The body as a sequence of text blocks and tables, each table with its row heights. */
export function layoutBlocks(body, width = CANVAS.width) {
  const lines = body.split('\n');
  const blocks = [];
  let text = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_RE.test(line)) fenced = !fenced;
    const delim = lines[i + 1] ?? '';
    const isTable = !fenced && line.includes('|') && delim.includes('-')
      && (delim.includes('|') || line.trim().startsWith('|')) && TABLE_DELIM_RE.test(delim);
    if (!isTable) { text.push(line); continue; }
    blocks.push(...textBlocks(text.join('\n'), width));
    text = [];
    let j = i + 2;
    while (j < lines.length && lines[j].trim() && lines[j].includes('|')) j++;
    const rows = lines.slice(i + 2, j);
    const parsed = [cells(line), ...rows.map(cells)];
    const widths = columnWidths(parsed, width);
    blocks.push({
      kind: 'table', header: line, delim, rows,
      headerHeight: rowHeight(parsed[0], widths, true),
      rowHeights: parsed.slice(1).map((r) => rowHeight(r, widths, false)),
    });
    i = j - 1;
  }
  blocks.push(...textBlocks(text.join('\n'), width));
  // A body that is only an image is given the whole slide.
  if (blocks.length === 1 && blocks[0].kind === 'text' && blocks[0].height === TYPE.image) blocks[0].height = TYPE.imageAlone;
  return blocks;
}

/** The estimated height of a whole body at scale 1. */
export function estimateHeight(body, width = CANVAS.width) {
  return layoutBlocks(body, width).reduce((h, b) => h + (b.kind === 'table'
    ? b.headerHeight + b.rowHeights.reduce((a, r) => a + r, 0) + TYPE.table.after : b.height), 0);
}

// Pack the blocks in order into pages of at most `cap` height. A table is split between
// rows, with its header repeated; a piece of a table carries at least two rows (fewer only
// when the table has fewer). Returns pages of pieces: { kind: 'text', text } or
// { kind: 'table', header, delim, rows }.
function pack(blocks, cap) {
  const pages = [[]];
  let used = 0;
  const newPage = () => { pages.push([]); used = 0; };
  for (const b of blocks) {
    if (b.kind === 'text') {
      if (used > 0 && used + b.height > cap) newPage();
      pages[pages.length - 1].push({ kind: 'text', text: b.text });
      used += b.height;
      continue;
    }
    let k = 0;
    while (k < b.rows.length || (k === 0 && !b.rows.length)) {
      const min = Math.min(2, b.rows.length - k);
      const need = b.headerHeight + b.rowHeights.slice(k, k + min).reduce((a, r) => a + r, 0);
      if (used > 0 && used + need > cap) newPage();
      let h = used + b.headerHeight;
      let end = k;
      while (end < b.rows.length && (end - k < min || h + b.rowHeights[end] <= cap)) {
        h += b.rowHeights[end];
        end++;
      }
      pages[pages.length - 1].push({ kind: 'table', header: b.header, delim: b.delim, rows: b.rows.slice(k, end) });
      used = h + TYPE.table.after;
      k = end;
      if (!b.rows.length) break;
      if (k < b.rows.length) newPage();
    }
  }
  return pages.filter((p) => p.length);
}

function render(page) {
  return page.map((p) => (p.kind === 'text' ? p.text : [p.header, p.delim, ...p.rows].join('\n'))).join('\n\n');
}

/**
 * Split a slide body into the fewest pages that fit at no less than `minScale`, filled
 * evenly. `maxPages`, when a positive number, is the author's hint from the document: never
 * more pages than that, so a page the estimate thinks too full is shrunk to fit rather than
 * split further. `eyebrow` reserves the eyebrow line's height.
 * @returns {string[]} one body per page; the body itself when it fits on one
 */
export function paginateToFit(body, { minScale = DEFAULT_MIN_SCALE, eyebrow = false, maxPages = 0 } = {}) {
  const scale = minScale > 0 && minScale <= 1 ? minScale : DEFAULT_MIN_SCALE;
  const width = CANVAS.width / scale;
  const cap = (CANVAS.height - (eyebrow ? CANVAS.eyebrow : 0)) / scale;
  const blocks = layoutBlocks(body, width);
  if (!blocks.some((b) => b.kind === 'table')) return [body];
  const fit = pack(blocks, cap).length;
  const target = maxPages > 0 ? Math.min(fit, maxPages) : fit;
  if (target <= 1) return [body];
  // The smallest page height that still needs no more than the target spreads the content
  // evenly, so 26 rows become 13 and 13 rather than 24 and 2.
  const total = blocks.reduce((h, b) => h + (b.kind === 'table'
    ? (b.headerHeight + TYPE.table.after) * Math.max(1, b.rows.length) + b.rowHeights.reduce((a, r) => a + r, 0)
    : b.height), 0);
  let lo = 0;
  let hi = Math.max(cap, total);
  for (let n = 0; n < 30; n++) {
    const mid = (lo + hi) / 2;
    if (pack(blocks, mid).length <= target) hi = mid; else lo = mid;
  }
  return pack(blocks, hi).map(render);
}

/** How many pages a fixed row limit would make: the page count a table-rows hint implies. */
export function pagesForRows(body, rows) {
  return paginateRows(body, rows).length;
}
