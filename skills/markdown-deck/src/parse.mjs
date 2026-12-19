// SPDX-License-Identifier: Apache-2.0
/**
 * Tag parsing for markdown-deck.
 *
 * The document is the source of truth. Slides are selected by HTML comments, which are
 * invisible wherever the Markdown is rendered normally, and slide boundaries never use a
 * `---` ruler because a ruler is visible in the rendered document.
 *
 * Pure functions over strings. Nothing here touches the filesystem.
 */

export const COVER_RE = /<!--\s*deck:cover([^>]*?)-->/;
export const SLIDE_RE = /<!--\s*deck:slide([^>]*?)-->/g;
export const IMAGE_RE = /<!--\s*deck:image([^>]*?)-->/g;
export const HTML_RE = /<!--\s*deck:html([^>]*?)-->/g;
export const INCLUDE_RE = /<!--\s*deck:include([^>]*?)-->/g;
export const DIVIDER_RE = /<!--\s*deck:divider([^>]*?)-->/g;
// A link reference definition: `[label]: url "optional title"`, up to three spaces in.
const LINK_DEF_RE = /^ {0,3}\[([^\]]+)\]:[ \t]*(\S+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/gm;
export const SKIP_RE = /<!--\s*deck:skip\s*-->[\s\S]*?<!--\s*\/deck:skip\s*-->/g;
export const NOTE_RE = /<!--\s*deck:note\s*-->([\s\S]*?)<!--\s*\/deck:note\s*-->/g;
export const COMMENT_RE = /<!--[\s\S]*?-->/g;
const HEADING_RE = /^(#{1,6})\s+(.*)$/gm;
export const FENCE_RE = /^(```|~~~)/;

/** Parse `label="x" order="2"` style attributes off a tag body. */
export function attrs(s) {
  const out = {};
  for (const m of String(s || '').matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

export function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'slide';
}

/**
 * A test for whether an offset in `md` lies inside a fenced code block, fences included.
 * A document that shows deck tags or headings in a code example must not have them read as
 * its own.
 */
function fencedTest(md) {
  const ranges = [];
  let open = -1;
  let offset = 0;
  for (const line of md.split('\n')) {
    if (FENCE_RE.test(line)) {
      if (open < 0) open = offset;
      else { ranges.push([open, offset + line.length + 1]); open = -1; }
    }
    offset += line.length + 1;
  }
  if (open >= 0) ranges.push([open, offset]);
  return (at) => ranges.some(([a, b]) => at >= a && at < b);
}

/**
 * Headings outside fenced code blocks. A `# comment` line inside a bash fence is not a
 * heading, and treating it as one silently truncates the preceding slide.
 */
function headings(md) {
  const inFence = fencedTest(md);
  const out = [];
  for (const m of md.matchAll(HEADING_RE)) {
    if (inFence(m.index)) continue;
    out.push({
      level: m[1].length,
      title: m[2].trim(),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return out;
}

/**
 * Collect the slides a document declares, in document order.
 *
 * A deck:slide tag attaches to the NEXT heading; the slide body is that heading's
 * section, running to the next heading of the same or higher level.
 *
 * A deck:image tag stands alone and is a whole slide: a finished 16:9 image, such as a
 * slide exported from another deck, with a title for the index, comments and address.
 * It needs no heading, because the image carries its own.
 *
 * A deck:html tag is also a whole slide: a self-contained HTML file designed on the
 * 1920x1080 canvas, for a layout Markdown cannot express. The deck isolates it in a frame.
 *
 * A deck:divider tag is a section divider: a title, and optionally a subtitle and an
 * eyebrow, on the cover's ground. With `title` it stands alone; without one it takes the
 * NEXT heading's text, and that heading's body stays out of the divider.
 *
 * No tag inside a deck:skip block is collected, so a skip block can hold a whole section
 * or appendix, with its dividers, slides and includes, and keep all of it off the deck.
 *
 * @returns {({kind: 'content', title: string, label: string, body: string} |
 *            {kind: 'image', title: string, label: string, src: string, header: boolean} |
 *            {kind: 'html', title: string, label: string, src: string, header: boolean} |
 *            {kind: 'divider', title: string, label: string, subtitle: string})[]}
 */
export function collectSlides(md, { onWarn = () => {} } = {}) {
  // A deck:skip block keeps everything inside it out of the deck, tags included, so a whole
  // section or appendix can be kept in the document and left off the slides in one place.
  // Headings inside it still end the section before it, as they do in the document.
  const skipped = [...md.matchAll(SKIP_RE)].map((m) => [m.index, m.index + m[0].length]);
  // A tag shown in a code example is text, not a tag.
  const inFence = fencedTest(md);
  const inSkip = (at) => inFence(at) || skipped.some(([a, b]) => at >= a && at < b);
  const hs = headings(md);
  const slides = [];
  for (const tag of md.matchAll(IMAGE_RE)) {
    if (inSkip(tag.index)) continue;
    const a = attrs(tag[1]);
    if (!a.src) {
      onWarn(`deck:image tag at offset ${tag.index} has no src; skipped`);
      continue;
    }
    const title = a.title || a.label || a.src.split('/').pop().replace(/\.[^.]+$/, '');
    slides.push({
      kind: 'image', at: tag.index, title, label: a.label || title, src: a.src,
      header: a.header === 'true', list: a.list || '',
    });
  }
  for (const tag of md.matchAll(HTML_RE)) {
    if (inSkip(tag.index)) continue;
    const a = attrs(tag[1]);
    if (!a.src) {
      onWarn(`deck:html tag at offset ${tag.index} has no src; skipped`);
      continue;
    }
    const title = a.title || a.label || a.src.split('/').pop().replace(/\.[^.]+$/, '');
    slides.push({
      kind: 'html', at: tag.index, title, label: a.label || title, src: a.src,
      header: a.header === 'true',
      ...('eyebrow' in a ? { eyebrow: a.eyebrow } : {}),
    });
  }
  for (const tag of md.matchAll(INCLUDE_RE)) {
    if (inSkip(tag.index)) continue;
    const a = attrs(tag[1]);
    if (!(a.src || a.deck) || !(a.section || a.slide)) {
      onWarn(`deck:include tag at offset ${tag.index} needs src or deck, and section or slide; skipped`);
      continue;
    }
    slides.push({
      kind: 'include', at: tag.index,
      src: a.src || '', deck: a.deck || '', section: a.section || '', slide: a.slide || '',
      title: a.title || '', label: a.label || a.title || '', header: a.header === 'true',
      ...('eyebrow' in a ? { eyebrow: a.eyebrow } : {}),
    });
  }
  for (const tag of md.matchAll(DIVIDER_RE)) {
    if (inSkip(tag.index)) continue;
    const a = attrs(tag[1]);
    const h = a.title ? null : hs.find((x) => x.start >= tag.index);
    if (!a.title && !h) {
      onWarn(`deck:divider tag at offset ${tag.index} has no title and no heading after it; skipped`);
      continue;
    }
    const title = a.title || h.title;
    slides.push({
      kind: 'divider', at: tag.index, title, label: a.label || title, subtitle: a.subtitle || '',
      ...('eyebrow' in a ? { eyebrow: a.eyebrow } : {}),
    });
  }
  // A sub-heading with its own slide or divider is not also part of its parent's slide, so a
  // section's table is never shown twice.
  const owned = [...md.matchAll(SLIDE_RE), ...md.matchAll(DIVIDER_RE)]
    .filter((t) => !inSkip(t.index)).map((t) => t.index).sort((x, y) => x - y);
  for (const tag of md.matchAll(SLIDE_RE)) {
    if (inSkip(tag.index)) continue;
    const a = attrs(tag[1]);
    const h = hs.find((x) => x.start >= tag.index);
    if (!h) {
      onWarn(`deck:slide tag at offset ${tag.index} has no heading after it`);
      continue;
    }
    const next = hs.find((x) => x.start > h.start && x.level <= h.level);
    const stop = next ? next.start : md.length;
    // Leave out each sub-section inside this one that has a slide of its own: from its tag to
    // the end of its section. Everything else in the section stays, in order.
    let body = '';
    let from = h.end;
    for (const t of owned.filter((i) => i > h.end && i < stop)) {
      if (t < from) continue;
      const sub = hs.find((x) => x.start >= t);
      if (!sub || sub.start >= stop) continue;
      const after = hs.find((x) => x.start > sub.start && x.level <= sub.level);
      body += md.slice(from, t);
      // The sub-section ends at the next heading of its level, or at that heading's own tag
      // when one sits just above it, so a sibling with a slide of its own is cut out too.
      let end = Math.min(after ? after.start : stop, stop);
      const lead = after && owned.find((i) => i > sub.start && i < after.start && hs.find((x) => x.start >= i) === after);
      if (lead !== undefined && lead !== false && lead < end) end = lead;
      from = end;
    }
    body += md.slice(from, stop);
    slides.push({
      kind: 'content',
      at: tag.index,
      title: a.title || h.title,
      ...('eyebrow' in a ? { eyebrow: a.eyebrow } : {}),
      ...('table-rows' in a ? { tableRows: Number(a['table-rows']) } : {}),
      ...('pages' in a ? { pages: Number(a.pages) } : {}),
      label: a.label || h.title,
      body,
    });
  }
  return slides.sort((x, y) => x.at - y.at).map(({ at, ...s }) => s);
}

/**
 * Local images the deck leaves out: every Markdown image that lies outside each deck:slide
 * section, outside deck:skip and outside fenced code. The usual case is a diagram placed under
 * the cover, between the cover tag and the first slide, where no slide picks it up.
 * @returns {string[]} the image hrefs, in document order
 */
export function imagesOutsideSlides(md) {
  const inFence = fencedTest(md);
  const skipped = [...md.matchAll(SKIP_RE)].map((m) => [m.index, m.index + m[0].length]);
  const within = (ranges, at) => ranges.some(([a, b]) => at >= a && at < b);
  const hs = headings(md);
  const sections = [];
  for (const tag of md.matchAll(SLIDE_RE)) {
    if (inFence(tag.index) || within(skipped, tag.index)) continue;
    const h = hs.find((x) => x.start >= tag.index);
    if (!h) continue;
    const next = hs.find((x) => x.start > h.start && x.level <= h.level);
    sections.push([h.end, next ? next.start : md.length]);
  }
  const out = [];
  for (const m of md.matchAll(/!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
    if (inFence(m.index) || within(skipped, m.index) || within(sections, m.index)) continue;
    if (/^(https?:|data:|#)/.test(m[1])) continue;
    out.push(m[1]);
  }
  return out;
}

/**
 * One section of a document, found by its heading text, as the body a slide would have.
 * The match ignores case and surrounding space; the body runs to the next heading of the
 * same or higher level. Returns null when no heading matches.
 */
export function findSection(md, heading) {
  const want = String(heading).trim().toLowerCase();
  const hs = headings(md);
  const h = hs.find((x) => x.title.trim().toLowerCase() === want);
  if (!h) return null;
  const next = hs.find((x) => x.start > h.start && x.level <= h.level);
  return { title: h.title, body: md.slice(h.end, next ? next.start : md.length) };
}

const plain = (s) => String(s)
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, '').replace(/<[^>]+>/g, '').trim();

/**
 * The items of a section's first table, for the strip under a diagram slide (deck:image
 * `list`): each row's id, its first cell, and its name, the first sentence of its
 * Description (or Name) column, else its second column. Rows with no id are left out.
 * Returns [] when the section or a table is missing.
 */
export function listItems(md, heading) {
  const sec = findSection(md, heading);
  if (!sec) return [];
  const lines = sec.body.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*\|/.test(l));
  if (at < 0) return [];
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
  const rows = [];
  for (let i = at; i < lines.length && /^\s*\|/.test(lines[i]); i += 1) rows.push(cells(lines[i]));
  const [head, , ...body] = rows;
  if (!head || !body.length) return [];
  let col = head.findIndex((h) => /^(description|name)$/i.test(plain(h)));
  if (col < 1) col = 1;
  return body.map((r) => {
    const id = plain(r[0] || '');
    const text = plain(r[col] || '');
    const name = text.split(/(?<=[.!?])\s+(?=[A-Z0-9`(])/)[0].replace(/[.;:]$/, '');
    return { id, name };
  }).filter((x) => x.id);
}

/**
 * Every link reference definition in the document, as Markdown lines.
 *
 * Reference links, `[PROJ-47][PROJ-47]`, resolve against definitions that usually sit
 * at the foot of the document, outside any slide's section. A slide is rendered on its
 * own, so each one is given the whole set, or the link renders as its literal brackets.
 */
export function linkDefinitions(md) {
  const out = [];
  let open = false;
  for (const line of md.split('\n')) {
    if (FENCE_RE.test(line)) open = !open;
    if (!open && LINK_DEF_RE.test(line)) out.push(line.trim());
    LINK_DEF_RE.lastIndex = 0;
  }
  return out.join('\n');
}

// A GFM table's delimiter row: `|---|:--:|`, with or without the outer pipes.
export const TABLE_DELIM_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * Split a slide body into pages so that no table carries more than `limit` rows on one
 * page. A long table continues on the next page with its header row repeated, and the
 * rows are spread evenly, so 26 rows at a limit of 12 become 9, 9 and 8 rather than
 * 12, 12 and 2. Text before a table stays on the page where the table starts; text after
 * it follows the last rows.
 *
 * A limit of 0, or anything not a positive number, turns splitting off.
 * @returns {string[]} one body per page; a single page when nothing needs splitting
 */
export function paginateTables(body, limit) {
  if (!(limit > 0)) return [body];
  const lines = body.split('\n');
  const pages = [[]];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_RE.test(line)) fenced = !fenced;
    const delim = lines[i + 1] ?? '';
    const isTable = !fenced && line.includes('|') && delim.includes('-')
      && (delim.includes('|') || line.trim().startsWith('|')) && TABLE_DELIM_RE.test(delim);
    if (!isTable) {
      pages[pages.length - 1].push(line);
      continue;
    }
    let j = i + 2;
    while (j < lines.length && lines[j].trim() && lines[j].includes('|')) j++;
    const rows = lines.slice(i + 2, j);
    const count = Math.ceil(rows.length / limit);
    const size = Math.ceil(rows.length / Math.max(count, 1));
    for (let k = 0; k === 0 || k * size < rows.length; k++) {
      if (k > 0) pages.push([]);
      pages[pages.length - 1].push(line, delim, ...rows.slice(k * size, (k + 1) * size));
    }
    i = j - 1;
  }
  const out = pages.map((p) => p.join('\n').trim());
  return out.length > 1 ? out : [body];
}

/** The cover declaration, or null. */
export function collectCover(md) {
  const inFence = fencedTest(md);
  const m = [...md.matchAll(new RegExp(COVER_RE.source, 'g'))].find((x) => !inFence(x.index));
  return m ? attrs(m[1]) : null;
}

/**
 * Strip doc-only content and all remaining comments; pull out presenter notes.
 * @returns {{body: string, notes: string[]}}
 */
export function slideBody(body) {
  const notes = [];
  let out = body.replace(SKIP_RE, '');
  out = out.replace(NOTE_RE, (_m, inner) => {
    notes.push(inner.trim());
    return '';
  });
  out = out.replace(COMMENT_RE, '');
  return { body: out.replace(/\n{3,}/g, '\n\n').trim(), notes };
}

/**
 * Rewrite local image references through `resolve`, which returns the new href or null
 * to leave the reference untouched. Keeps filesystem concerns out of this module.
 */
export function rewriteImages(body, resolve) {
  return body.replace(/!\[([^\]]*)\]\(([^)\s]+)([^)]*)\)/g, (m, alt, href, rest) => {
    if (/^(https?:|data:|\/|#)/.test(href)) return m;
    const next = resolve(decodeURIComponent(href));
    return next ? `![${alt}](${next}${rest})` : m;
  });
}

const LOCAL = (href) => href && !/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(href);
const REMOTE = (href) => /^(https?:)?\/\//i.test(href || '');
const RESOURCE_ATTR = /(\s(?:src|poster)\s*=\s*)(["'])([^"']*)\2/gi;
const LINK_HREF = /(\shref\s*=\s*)(["'])([^"']*)\2/i;
const CSS_URL = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;

/**
 * Rewrite the local files that HTML loads through `resolve`, which returns the new href
 * or null to leave the reference untouched.
 *
 * Covers what a browser fetches to draw the content: `src` and `poster` on any tag, the
 * `href` of a `<link>`, and, with `css`, every CSS `url(...)`. The `href` of an ordinary
 * link is left alone, because following a link is not loading a resource. Used for raw
 * media tags in Markdown slides and for whole deck:html slides.
 */
export function rewriteResources(html, resolve, { css = false } = {}) {
  const fix = (href) => {
    if (!LOCAL(href)) return null;
    let clean = href;
    try { clean = decodeURIComponent(href); } catch { /* keep as written */ }
    return resolve(clean.split(/[?#]/)[0]);
  };
  const swap = (m, pre, q, href) => {
    const next = fix(href);
    return next ? `${pre}${q}${next}${q}` : m;
  };
  let out = html.replace(/<[a-z][^>]*>/gi, (tag) => {
    const t = tag.replace(RESOURCE_ATTR, swap);
    return /^<link\b/i.test(t) ? t.replace(LINK_HREF, swap) : t;
  });
  if (css) {
    out = out.replace(CSS_URL, (m, q, href) => {
      const next = fix(href.trim());
      return next ? `url(${q}${next}${q})` : m;
    });
  }
  return out;
}

const A_HREF = /(<a\b[^>]*?\shref\s*=\s*)(["'])([^"']*)\2/gi;
// An inline link, `[text](href "title")`, whose text may hold one level of brackets, such
// as an image, `[![alt](a.png)](b.md)`. An image itself is not a link.
const INLINE_LINK = /(?<!!)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|[^)\s]+)([^)]*)\)/g;

/**
 * Rewrite where local links point through `resolve(path, suffix)`, which returns the new
 * href or null to leave the link untouched. `path` is decoded and has no query or
 * fragment; `suffix` is the `?query#fragment` as written, for resolve to keep.
 *
 * Covers inline Markdown links, reference definitions and the `href` of an HTML `<a>`;
 * with `markdown: false`, for a whole HTML file, only the `<a>`. Images and the resources
 * HTML loads are rewriteImages' and rewriteResources' business. Fenced code is left alone.
 */
export function rewriteLinks(text, resolve, { markdown = true } = {}) {
  const fix = (href) => {
    const bare = href.replace(/^<|>$/g, '');
    if (!LOCAL(bare)) return null;
    const cut = bare.search(/[?#]/);
    const file = cut < 0 ? bare : bare.slice(0, cut);
    if (!file) return null;
    let clean = file;
    try { clean = decodeURIComponent(file); } catch { /* keep as written */ }
    return resolve(clean, cut < 0 ? '' : bare.slice(cut));
  };
  const anchors = (s) => s.replace(A_HREF, (m, pre, q, href) => {
    const next = fix(href);
    return next ? `${pre}${q}${next}${q}` : m;
  });
  if (!markdown) return anchors(text);
  let open = false;
  return text.split('\n').map((line) => {
    if (FENCE_RE.test(line)) { open = !open; return line; }
    if (open) return line;
    const def = line.match(/^( {0,3}\[[^\]]+\]:[ \t]*)(\S+)(.*)$/);
    if (def) {
      const next = fix(def[2]);
      return next ? `${def[1]}${next}${def[3]}` : line;
    }
    return anchors(line.replace(INLINE_LINK, (m, label, href, rest) => {
      const next = fix(href);
      return next ? `[${label}](${next}${rest})` : m;
    }));
  }).join('\n');
}

/**
 * The resources HTML would fetch from the network: `src`, `poster`, a `<link>` `href`,
 * CSS `url(...)` and `@import`. A deck is meant to open from disk, so each one is a place
 * the slide will be incomplete offline. Ordinary links are not included.
 */
export function remoteResources(html) {
  const found = new Set();
  for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
    for (const m of tag[0].matchAll(RESOURCE_ATTR)) if (REMOTE(m[3])) found.add(m[3]);
    if (/^<link\b/i.test(tag[0])) {
      const m = tag[0].match(LINK_HREF);
      if (m && REMOTE(m[3])) found.add(m[3]);
    }
  }
  for (const m of html.matchAll(CSS_URL)) if (REMOTE(m[2].trim())) found.add(m[2].trim());
  for (const m of html.matchAll(/@import\s+(["'])([^"']+)\1/gi)) if (REMOTE(m[2])) found.add(m[2]);
  return [...found];
}
