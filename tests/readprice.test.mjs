// code-tokens S5: a brief's reading list priced before the launch (engine/lib/readprice.mjs): both headings, numbered and bulleted
// lists, ranges, backticks, absolute and relative paths; a folder, a missing file and a binary not priced; the line's words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readingList, priceList, priceBrief, priceLine } from '../engine/lib/readprice.mjs';
import { readTokens } from '../engine/lib/tokens.mjs';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';

test.after(cleanTmp);

const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the file`).join('\n') + '\n';
function tree() {
  const root = mkTmp('meta-readprice-');
  fs.mkdirSync(path.join(root, 'lib'));
  fs.writeFileSync(path.join(root, 'lib', 'a.mjs'), ten);
  fs.writeFileSync(path.join(root, 'b.md'), 'short\n');
  fs.writeFileSync(path.join(root, 'pic.png'), Buffer.from([137, 80, 78, 71, 0, 0, 0, 13]));
  return root;
}

test('readingList: both headings, any level and case, bulleted and numbered items, ranges, backticks; other sections ignored', () => {
  const brief = ['# Brief', '- other.md - not in a reading list', '## Read first', '- `lib/a.mjs:3-5` - the middle', '* b.md - whole',
    '### Other', '- c.md', '#### READ NEXT', '1. lib/a.mjs:7 - one line', '2) "C:/x/y.md" - absolute', 'prose c2.md not an item', '## Done'].join('\n');
  assert.deepEqual(readingList(brief), [
    { path: 'lib/a.mjs', from: 3, to: 5 }, { path: 'b.md', from: null, to: null },
    { path: 'lib/a.mjs', from: 7, to: 7 }, { path: 'C:/x/y.md', from: null, to: null }]);
  assert.deepEqual(readingList('## Read first\n- e.g. the 1.5 rule / see https://x.org/a.md and `norn size`\n'), []);
  assert.deepEqual(readingList('# Brief\nno list here\n'), []);
});

test('priceList: relative and absolute paths priced whole or by range; folder, missing, binary not priced', () => {
  const root = tree(), abs = path.join(root, 'b.md');
  const p = priceList([{ path: 'lib/a.mjs', from: 3, to: 5 }, { path: abs, from: null, to: null }, { path: 'lib/a.mjs', from: null, to: null },
    { path: 'lib', from: null, to: null }, { path: 'gone.md', from: null, to: null }, { path: 'pic.png', from: null, to: null }], { root });
  const part = readTokens(ten.split('\n').slice(2, 5).join('\n')), whole = readTokens(ten), short = readTokens('short\n');
  assert.deepEqual(p.rows.map(r => r.tokens), [part, short, whole]);
  assert.equal(p.tokens, part + short + whole);
  assert.equal(p.files, 3);
  assert.deepEqual(p.heaviest, { path: 'lib/a.mjs', tokens: whole });
  assert.deepEqual(p.not_priced, [{ path: 'lib', why: 'folder' }, { path: 'gone.md', why: 'missing' }, { path: 'pic.png', why: 'binary' }]);
});

test('priceLine: the words, the share of the given hand-off line, no list', () => {
  const root = tree();
  const p = priceBrief('## Read first\n- lib/a.mjs - whole\n- gone.md - missing\n', { root }), t = readTokens(ten);
  assert.equal(priceLine(p, 300), `reading list: 1 file, ~${t} tokens to read whole = 0 % of the hand-off line (300k); heaviest lib/a.mjs ~${t}; 1 not priced (gone.md: missing)`);
  const big = { tokens: 212400, files: 14, heaviest: { path: 'engine/bin/norn.mjs', tokens: 96000 }, not_priced: [{ path: 'x', why: 'folder' }, { path: 'y', why: 'missing' }], entries: 16, priced_entries: 16 };
  assert.equal(priceLine(big, 300), 'reading list: 14 files, ~212k tokens to read whole = 71 % of the hand-off line (300k); heaviest engine/bin/norn.mjs ~96k; 2 not priced (x: folder, y: missing)');
  assert.match(priceLine(big, 150), /= 142 % of the hand-off line \(150k\)/);
  assert.equal(priceBrief('# Brief\n- a.md\n', { root }), null);
  assert.equal(priceLine(null, 300), 'reading list: none in the brief');
});

test('priceList: more than 200 entries are priced for the first 200, and the line says so', () => {
  const root = tree(), list = Array.from({ length: 205 }, (_, i) => ({ path: `f${i}.md`, from: null, to: null }));
  const p = priceList(list, { root });
  assert.equal(p.not_priced.length, 200);
  assert.match(priceLine(p, 300), /; only the first 200 of 205 entries priced$/);
});
