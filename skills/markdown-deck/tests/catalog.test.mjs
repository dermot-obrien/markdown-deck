// SPDX-License-Identifier: Apache-2.0
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { findPublishedDecks, publishes, slugOf } = require('../src/catalog.cjs');

function workspace(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const doc = (fm) => `---\n${fm}\n---\n# T\n\n<!-- deck:slide -->\n## S\n\nx\n`;

test('a workspace can name its own publish key and publish from a lifecycle state', () => {
  const root = workspace({
    'a/ABB-001-x/index.md': doc('site_outputs: true\nstatus: Draft'),
    'a/ABB-002-y/index.md': doc('status: Review'),
    'a/ABB-003-z/index.md': doc('status: Final\nsite_outputs: false'),
    'a/ABB-004-w/index.md': doc('status: Draft'),
    'a/ABB-005-v/index.md': '---\nstatus: Final\n---\n# No deck tags\n',
    'a/ABB-006-u/index.md': doc('deck_publish: true\ndeck_id: legacy'),
  });
  const { decks, problems } = findPublishedDecks(root, { publishKey: 'site_outputs', publishFromStatus: 'Review' });
  assert.deepEqual(problems, []);
  // The key publishes a draft; Review is reached; false keeps a Final out; a Final with no deck
  // tags is left out quietly; the old key means nothing once another is named.
  assert.deepEqual(decks.map((d) => d.id).sort(), ['abb-001-x', 'abb-002-y']);
  // Without options the catalog reads deck_publish, as before, and needs a deck_id.
  assert.deepEqual(findPublishedDecks(root).decks.map((d) => d.id), ['legacy']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('publishes and slugOf', () => {
  assert.equal(publishes({ status: 'final' }, { publishFromStatus: 'Review' }), 'status');
  assert.equal(publishes({ status: 'Retired' }, { publishFromStatus: 'Review' }), 'status');
  assert.equal(publishes({ status: 'draft' }, { publishFromStatus: 'Review' }), false);
  assert.equal(publishes({ deck_publish: true }), 'key');
  assert.equal(slugOf('building-blocks/abbs/ABB-124-ai-agent/index.md'), 'abb-124-ai-agent');
  assert.equal(slugOf('guides/Deck Guide.md'), 'deck-guide');
});
