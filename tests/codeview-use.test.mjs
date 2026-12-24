// RM-a-92 code-use S7 (PLAN-code-use 5.5, SPEC 6.6): the code viewer's use per line, the parts in node - codeView draws a bar per counted
// line (its number in the cell's label), the never-ran mark on a count of 0 and an empty cell on a line in no entry; codeHead says what
// the numbers are, or not measured / changed since; a 5,000-line file reads use.lines once; GET /api/source carries useFile's answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { codeView, codeHead } from '../engine/dash/testparts.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { cleanTmp } from './helpers/tmp.mjs';
import { useFile } from '../engine/lib/codeusestore.mjs';
import { foldedUse } from './helpers/usestore-fixture.mjs';

process.env.TZ = 'UTC';   // the head prints the reader's own days (cells.mjs fmtDate): pin the zone these expectations are written in
after(cleanTmp);

const TEXT = Array.from({ length: 8 }, (_, i) => `const l${i + 1} = ${i + 1};`).join('\n') + '\n';
const USE = { measured: true, source: 'node', runs: 1234, called_in: 9, calls: 41, since: '2026-11-27T08:00:00.000Z', stale: false, max: 40, lines: [[2, 2, 40], [3, 4, 1], [5, 6, 0]], fns: [] };
/** the use cell of line n in a codeView's HTML */
const cell = (h, n) => h.match(new RegExp(`<tr id="srcl-${n}"[^>]*><td class="ln mute">${n}</td>(<td class="cu"[^]*?</td>)<td class="lt">`))?.[1];
const width = c => Number(c.match(/class="cub" style="width:([\d.]+)%"/)?.[1]);

test('codeView: a bar per counted line, longest at the max, a count of 1 visible, the number in its label; 0 the never-ran mark; no entry an empty cell', () => {
  const h = codeView({ file: 'a.mjs', text: TEXT, use: USE });
  const [c2, c3, c5, c7] = [2, 3, 5, 7].map(n => cell(h, n));
  assert.ok(c2 && c3 && c5 && c7, 'every line has its use cell');
  assert.equal(width(c2), 100, 'the max has the longest bar');
  assert.ok(width(c3) > 0 && width(c3) < width(c2), 'a count of 1 has a visible bar');
  assert.match(c2, /aria-label="40 calls"/); assert.match(c3, /aria-label="1 call"/);
  assert.match(c2, /class="cun">40</, 'the number, shown on hover and on focus (a tap)');
  assert.match(c2, /tabindex="0"/, 'a tap focuses the cell');
  assert.match(c5, /class="cu0"[^>]*aria-label="never ran"/); assert.doesNotMatch(c5, /cub/, 'never ran: no bar');
  assert.match(c5, /class="cu0"[^>]*>∅</, 'the mark carries a sign, not colour alone');
  assert.equal(c7, '<td class="cu"></td>', 'a line in no entry: neither');
  assert.equal((h.match(/class="cub"/g) || []).length, 3); assert.equal((h.match(/class="cu0"/g) || []).length, 2);
});

test('use not measured: no bar and no mark; the head says not measured and why', () => {
  const u = { measured: false, why: 'no source counted a.mjs in the last 7 days' }, h = codeView({ file: 'a.mjs', text: TEXT, use: u });
  assert.doesNotMatch(h, /class="cu/);
  assert.match(codeHead({ file: 'a.mjs', lines: 9, use: u }), /not measured: no source counted a\.mjs in the last 7 days/);
});

test('use stale: no bar, the head says the counts start again; measured: what the numbers are', () => {
  const u = { ...USE, stale: true, since: null, max: 0, lines: [] };
  assert.doesNotMatch(codeView({ file: 'a.mjs', text: TEXT, use: u }), /class="cub|class="cu0/);
  assert.match(codeHead({ file: 'a.mjs', lines: 9, use: u }), /changed since it was counted: line counts start again/);
  assert.match(codeHead({ file: 'a.mjs', lines: 9, use: USE }), /use in the last 7 days · 1,234 runs · counted since 2026-11-27/);
  process.env.TZ = 'America/Chicago';   // the count began at 19:01 on 23 December; the head said the 24th
  try { assert.match(codeHead({ file: 'a.mjs', lines: 9, use: { ...USE, since: '2026-12-24T01:01:09.851Z' } }), /counted since 2026-12-23</); } finally { process.env.TZ = 'UTC'; }
  assert.doesNotMatch(codeHead({ file: 'a.mjs', lines: 9 }), /use in|not measured/, 'no use given (loading): nothing said');
});

test('a 5,000-line file: use.lines is read once, not once per line', () => {
  const text = Array.from({ length: 5000 }, (_, i) => `x(${i});`).join('\n'), entries = Array.from({ length: 2500 }, (_, i) => [2 * i + 1, 2 * i + 1, i % 7]);
  let gets = 0;
  const lines = new Proxy(entries, { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) gets++; return Reflect.get(t, k, r); } });
  const h = codeView({ file: 'big.txt', text, use: { ...USE, max: 6, lines } });
  assert.equal((h.match(/<td class="cu/g) || []).length, 5000);
  assert.ok(gets <= 2 * entries.length, `${gets} reads of use.lines for ${entries.length} entries`);
});

const B = '// b\nexport function hot(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\nexport function cold() {\n  return 3;\n}\nconst top = 1;\n';
test('GET /api/source: use is useFile\'s answer on a folded store; no store: not measured; the guard answers as before', async () => {
  const f = await fixture();
  try {
    const repo = f.pa.root, state = f.pa.state, now = Date.now();
    fs.mkdirSync(path.join(repo, 'lib'), { recursive: true }); fs.writeFileSync(path.join(repo, 'lib/b.mjs'), B);   // no store yet
    let r = await f.get('/api/source?project=kestrel&file=lib/b.mjs');
    assert.equal(r.status, 200); assert.equal(r.data.use.measured, false); assert.match(r.data.use.why, /no code use store/);
    foldedUse({ state, repo, files: { 'lib/b.mjs': B }, hits: { 'lib/b.mjs': { f: [['hot', B.indexOf('function hot'), 3]], b: [[B.indexOf('{\n    return 1'), B.indexOf('  }\n  return 2') + 3, 0]] } }, now });
    r = await f.get('/api/source?project=kestrel&file=lib/b.mjs');
    assert.equal(r.data.use.measured, true);
    assert.deepEqual(r.data.use.lines, (await useFile({ state, repo, file: 'lib/b.mjs' })).lines);
    assert.ok(r.data.use.lines.length > 0, 'the store gave lines');
    assert.deepEqual(Object.keys(r.data), ['file', 'text', 'lines', 'use']);
    assert.equal((await f.get('/api/source?project=kestrel&file=..%2Fescape')).status, 403);
    fs.writeFileSync(path.join(repo, 'big.txt'), Buffer.alloc(2 * 1024 * 1024 + 1, 97)); assert.equal((await f.get('/api/source?project=kestrel&file=big.txt')).status, 413);
    fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([1, 0, 2])); assert.equal((await f.get('/api/source?project=kestrel&file=bin.dat')).status, 415);
  } finally { await f.done(); }
});
