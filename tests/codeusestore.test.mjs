// RM-a-92 code-use S2: the store of code use (engine/lib/codeusestore.mjs, docs/code-use.md). Spool files written by hand on mkTmp
// states over small repos made here: the steps, shares per source, weights, the four review conditions (a torn line, another content,
// another version; two folds at once is tests/codeusecli.test.mjs), the grace, a crash between the day file and the claim's removal,
// useFile's lines over a committed repo's code graph, no graph -> null, the 30 days under 50 MB.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { rustPart } from './helpers/rust.mjs';
import { slotFile, useDir, USE } from '../engine/lib/codeuse.mjs';
import { graphAt } from '../engine/lib/codegraph.mjs';
import { stepOf, foldUse, useAt, useFile, closedDays, USE_STORE, USE_STEPS } from '../engine/lib/codeusestore.mjs';

after(cleanTmp);

const NOW = Date.UTC(2026, 11, 1, 12, 0), MIN = 60000, DAY = 86400e3;
const B = '// b\nexport function hot(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\nexport function cold() {\n  return 3;\n}\nconst top = 1;\n';
const hashOf = t => ({ len: t.length, sha: crypto.createHash('sha1').update(t, 'utf8').digest('hex') });
/** a repo (files written; git: committed and its code graph indexed into the state) -> { repo, state } */
function setup(files = { 'lib/b.mjs': B }, { git = false } = {}) {
  const d = mkTmp('cus-'), repo = path.join(d, 'repo'), state = path.join(d, 'state');
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  if (git) {
    const g = (...a) => { const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
    g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'fixture');
    const gr = graphAt({ state, repo }); assert.equal(gr.ok, true, gr.why);
  }
  return { repo, state };
}
const line = (o = {}) => ({ v: 1, src: 'node', kind: 'cli', cmd: 'help', entry: null, at: NOW - 60 * MIN, w: 1, unit: 'offset', files: {}, ...o });
/** the lines (objects, or raw text) appended to the slot of their own `at` (or `at`) -> the spool file */
function spool(state, lines, at = lines.find(l => typeof l === 'object')?.at ?? NOW - 60 * MIN, tag = '') {
  const f = slotFile(state, at, tag); fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l) + '\n')).join(''));
  return f;
}
/** b.mjs called: hot 3 times, its if-block not run */
const bCalled = (t = B, extra = {}) => ({ ...hashOf(t), f: [['hot', t.indexOf('function hot'), 3]], b: [[t.indexOf('{\n    return 1'), t.indexOf('  }\n  return 2') + 3, 0]], ...extra });
const days = state => fs.readdirSync(path.join(useDir(state), 'days'));

test('stepOf: the five steps by share, bounds inclusive as the PLAN says', () => {
  assert.deepEqual([0, 9, 10, 100, 500, 501].map(n => stepOf(n, 1000)), [0, 1, 2, 3, 3, 4]);
  assert.equal(USE_STEPS.length, 5); assert.equal(USE_STORE.keep_days, 30); assert.equal(USE_STORE.window_days, 7);
});

test('shares are per source: 5 runs of play and 2,000 of node, a file of play called in 5 is step 4', () => {
  const { repo, state } = setup({ 'game/a.rs': 'fn a() {}\n', 'lib/b.mjs': B });
  for (let i = 0; i < 5; i++) spool(state, [line({ src: 'play', kind: 'file', cmd: 'add', unit: 'line', at: NOW - 60 * MIN + i, files: { 'game/a.rs': { f: [['a', 1, 1]], b: [[1, 1, 1]] } } })]);
  spool(state, [line({ w: 2000, files: { 'lib/b.mjs': bCalled() } })]);
  assert.equal(foldUse({ state, repo, now: NOW }).runs, 2005);
  const u = useAt({ state, now: NOW }), a = u.files.get('game/a.rs');
  assert.equal(u.sources.play.runs, 5); assert.equal(u.sources.node.runs, 2000);
  assert.deepEqual([a.source, a.runs, a.called_in, a.step], ['play', 5, 5, 4]);
});

test('weights: a line with w 8 is 8 runs and its calls count 8 times', () => {
  const { repo, state } = setup();
  spool(state, [line({ w: 8, kind: 'tick', cmd: 'tick', files: { 'lib/b.mjs': bCalled() } })]);
  foldUse({ state, repo, now: NOW });
  const u = useAt({ state, now: NOW }), b = u.files.get('lib/b.mjs');
  assert.deepEqual(u.sources.node, { runs: 8, kinds: { tick: 8 }, every: { tick: 8 } });
  assert.deepEqual([b.called_in, b.calls, b.fns[0]], [8, 24, ['hot', 2, 24]]);
  assert.deepEqual(b.cmds, [['tick', 8]]);
});

test('a torn last line: the whole lines fold, torn 1, and a second fold is clean', () => {
  const { repo, state } = setup(), whole = JSON.stringify(line({ files: { 'lib/b.mjs': bCalled() } }));
  spool(state, [whole + '\n', whole.slice(0, 40)]);
  const r = foldUse({ state, repo, now: NOW });
  assert.deepEqual([r.ok, r.slots, r.runs, r.skipped.torn], [true, 1, 1, 1]);
  const r2 = foldUse({ state, repo, now: NOW + MIN });
  assert.deepEqual([r2.slots, r2.runs, r2.skipped], [0, 0, { old_version: 0, torn: 0, stale_content: 0 }]);
  assert.equal(useAt({ state, now: NOW }).files.get('lib/b.mjs').called_in, 1);
});

test('another content (len, or a same-length edit), a deleted path, seen kept: file-level numbers only, stale_content, gone', () => {
  const { repo, state } = setup({ 'lib/b.mjs': B, 'lib/c.mjs': B, 'lib/d.mjs': B });
  const sameLen = B.replace('return 3', 'return 4');
  assert.equal(sameLen.length, B.length);
  spool(state, [line({ files: { 'lib/b.mjs': bCalled(B + '\n'), 'lib/c.mjs': bCalled(sameLen), 'lib/d.mjs': bCalled() } })]);
  const r = foldUse({ state, repo, now: NOW });
  assert.equal(r.skipped.stale_content, 2);
  let u = useAt({ state, now: NOW });
  for (const p of ['lib/b.mjs', 'lib/c.mjs']) { const x = u.files.get(p); assert.deepEqual([x.called_in, x.calls, x.fns], [1, 3, []], p); }
  assert.deepEqual(u.files.get('lib/d.mjs').fns, [['hot', 2, 3]]);
  const seen = u.files.get('lib/d.mjs').seen;
  assert.equal(seen, NOW);
  fs.rmSync(path.join(repo, 'lib/d.mjs'));
  spool(state, [line({ at: NOW + 10 * MIN, files: { 'lib/b.mjs': { ...hashOf(B), f: [] } } })]);
  foldUse({ state, repo, now: NOW + 30 * MIN });
  u = useAt({ state, now: NOW + 30 * MIN });
  const d = u.files.get('lib/d.mjs');
  assert.deepEqual([d.gone, d.seen, d.called_in], [true, seen, 1]);
  assert.equal(u.files.get('lib/b.mjs').gone, false);
  assert.equal(u.skipped.stale_content, 2);
});

test('another version: a spool line and a day file of v 2 are skipped whole and counted', () => {
  const { repo, state } = setup();
  spool(state, [line({ v: 2, files: { 'lib/b.mjs': bCalled() } }), line({ files: { 'lib/b.mjs': bCalled() } })]);
  const r = foldUse({ state, repo, now: NOW });
  assert.deepEqual([r.runs, r.skipped.old_version], [1, 1]);
  const dayV2 = new Date(NOW - DAY).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(useDir(state), 'days', dayV2 + '.json'), JSON.stringify({ v: 2, day: dayV2, whatever: true }));
  const u = useAt({ state, now: NOW });
  assert.equal(u.skipped.old_version, 2); assert.equal(u.sources.node.runs, 1);
  spool(state, [line({ at: NOW - DAY, files: { 'lib/b.mjs': bCalled() } })]);
  const r2 = foldUse({ state, repo, now: NOW });
  assert.deepEqual([r2.runs, r2.skipped.old_version], [0, 1]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(useDir(state), 'days', dayV2 + '.json'), 'utf8')).v, 2, 'nothing migrated');
});

test('a file whose counts are all zero (functions and lines) is not called; every listed file is loaded', () => {
  const { repo, state } = setup({ 'lib/b.mjs': B, 'x.rs': 'fn x() {}\n' });
  spool(state, [line({ files: { 'lib/b.mjs': { ...hashOf(B), f: [['hot', B.indexOf('function hot'), 0]] } } })]);
  spool(state, [line({ src: 'play', kind: 'file', cmd: 'add', unit: 'line', files: { 'x.rs': { f: [], b: [[1, 1, 0]] } } })], NOW - 60 * MIN, 'add-1-1');
  foldUse({ state, repo, now: NOW });
  const u = useAt({ state, now: NOW });
  for (const p of ['lib/b.mjs', 'x.rs']) { const x = u.files.get(p); assert.deepEqual([x.called_in, x.loaded_in, x.step], [0, 1, 0], p); }
});

test('a slot inside the grace is left alone; a crash after the day was written and before the claim went counts the slot once', () => {
  const { repo, state } = setup();
  const young = spool(state, [line({ at: NOW - 2 * MIN, files: { 'lib/b.mjs': bCalled() } })]);
  const old = spool(state, [line({ files: { 'lib/b.mjs': bCalled() } })]), text = fs.readFileSync(old, 'utf8');
  const end = Math.floor((NOW - 2 * MIN) / (15 * MIN)) * 15 * MIN + 15 * MIN;
  assert.ok(end + USE.grace_ms > NOW);
  assert.equal(foldUse({ state, repo, now: NOW }).runs, 1);
  assert.ok(fs.existsSync(young), 'the young slot stays in the spool');
  // the crash: the day lists the slot, its claim is still there (left by a fold dead for over 10 minutes)
  const claim = path.join(useDir(state), 'claim', `${path.basename(old)}.${NOW - 11 * MIN}.claim`);
  fs.writeFileSync(claim, text);
  const r = foldUse({ state, repo, now: NOW + 0.5 * MIN });
  assert.deepEqual([r.slots, r.runs], [0, 0]);
  assert.ok(!fs.existsSync(claim), 'the listed claim is deleted');
  assert.equal(useAt({ state, now: NOW }).sources.node.runs, 1);
});

test('no code graph: loaded_in, fns_total, fns_never and data_only are null', () => {
  const { repo, state } = setup();
  spool(state, [line({ entry: 'main.mjs', files: { 'lib/b.mjs': bCalled() } })]);
  foldUse({ state, repo, now: NOW });
  const b = useAt({ state, now: NOW }).files.get('lib/b.mjs');
  assert.deepEqual([b.loaded_in, b.fns_total, b.fns_never, b.data_only], [null, null, null, null]);
  assert.equal(b.called_in, 1);
});

test('with the code graph: loads by static imports, functions never called, data only; useFile gives the lines', async () => {
  rustPart('code');
  const files = { 'main.mjs': "import './lib/a.mjs';\n", 'lib/a.mjs': "import { hot } from './b.mjs';\nimport { N } from './data.mjs';\nexport const go = () => hot(N);\n", 'lib/b.mjs': B, 'lib/data.mjs': 'export const N = 1;\n', 'lib/other.mjs': 'export function o() {}\n' };
  const { repo, state } = setup(files, { git: true });
  spool(state, [line({ entry: 'main.mjs', files: { 'main.mjs': { ...hashOf(files['main.mjs']), f: [] }, 'lib/b.mjs': bCalled() } })]);
  foldUse({ state, repo, now: NOW });
  const u = useAt({ state, now: NOW }), f = p => u.files.get(p);
  assert.deepEqual(['main.mjs', 'lib/a.mjs', 'lib/b.mjs', 'lib/data.mjs'].map(p => f(p).loaded_in), [1, 1, 1, 1]);
  assert.equal(f('lib/other.mjs'), undefined, 'a file no run loaded is counted by no source');
  assert.deepEqual([f('lib/b.mjs').fns_total, f('lib/b.mjs').fns_never, f('lib/b.mjs').data_only, f('lib/b.mjs').step], [2, 1, false, 4]);
  assert.deepEqual([f('lib/data.mjs').data_only, f('lib/data.mjs').fns_total, f('lib/data.mjs').called_in, f('lib/data.mjs').step], [true, 0, 0, 4]);
  const fl = await useFile({ state, repo, file: 'lib/b.mjs', now: NOW });
  assert.deepEqual([fl.measured, fl.source, fl.runs, fl.called_in, fl.calls, fl.stale, fl.max], [true, 'node', 1, 1, 3, false, 3]);
  assert.equal(fl.since, new Date(NOW).toISOString());
  // hot 2-7 ran 3 times, its if-block 3-5 never; cold 8-10 never called; line 1 (a comment) and 11 (top level) in no entry
  assert.deepEqual(fl.lines, [[2, 2, 3], [3, 5, 0], [6, 7, 3], [8, 10, 0]]);
  assert.deepEqual(fl.fns, [['hot', 2, 7, 3], ['cold', 8, 10, 0]]);
  assert.deepEqual(await useFile({ state, repo, file: 'lib/other.mjs', now: NOW }), { measured: false, why: 'no source counted lib/other.mjs in the last 7 days' });
  fs.writeFileSync(path.join(repo, 'lib/b.mjs'), B + '// edited\n');
  const st = await useFile({ state, repo, file: 'lib/b.mjs', now: NOW });
  assert.deepEqual([st.measured, st.stale, st.lines], [true, true, []]);
});

// RM-a-93 S1: what sync.mjs publishes on the home branch: the window's closed days with a file, never today's, never one before the window
test('closedDays: the window\'s days before today that have a day file, as code/use/days/<d>.json under the state', () => {
  const state = path.join(mkTmp('cds-'), 'state'), days = path.join(state, 'code', 'use', 'days'), d = n => new Date(NOW - n * DAY).toISOString().slice(0, 10);
  assert.deepEqual(closedDays(state, NOW), [], 'no store: none');
  fs.mkdirSync(days, { recursive: true });
  for (const n of [0, 1, 4, 6, 7]) fs.writeFileSync(path.join(days, d(n) + '.json'), '{}');
  assert.deepEqual(closedDays(state, NOW), [6, 4, 1].map(n => `code/use/days/${d(n)}.json`));
});

test('useFile makes no sync file call (it runs on a request path)', () => {
  const src = fs.readFileSync(new URL('../engine/lib/codeusestore.mjs', import.meta.url), 'utf8');
  const readers = src.slice(src.indexOf('// ---- the readers'), src.indexOf('export function useAt')) + src.slice(src.indexOf('export async function useFile'));
  assert.ok(readers.length > 1000);
  assert.doesNotMatch(readers, /Sync\(|execFile|spawn/);
});

test('30 days kept under 50 MB: 31 days of 300 files with 13 functions and 60 blocks each, day 1 dropped', t => {
  const fn = k => `export function f${k}(x) {\n${Array.from({ length: 5 }, (_, i) => `  if (x > ${i}) {\n    x++;\n  }\n`).join('')}  return x;\n}\n`;
  const text = Array.from({ length: 13 }, (_, k) => fn(k)).join(''), h = hashOf(text), files = {};
  const fstarts = Array.from({ length: 13 }, (_, k) => text.indexOf(`function f${k}(`));
  const blocks = []; for (let i = text.indexOf('{\n    x++'); i >= 0 && blocks.length < 60; i = text.indexOf('{\n    x++', i + 1)) blocks.push([i, text.indexOf('}', i + 2) + 1]);
  for (let i = 0; i < 300; i++) files[`src/m${String(i).padStart(3, '0')}.mjs`] = text;
  const { repo, state } = setup(files);
  const first = NOW - 30 * DAY;
  for (let d = 0; d <= 30; d++) {
    const at = first + d * DAY, lf = {};
    for (const p of Object.keys(files)) lf[p] = { ...h, f: fstarts.map((s, k) => [`f${k}`, s, 1 + ((d * 7 + k) % 50)]), b: blocks.map(([s, e], j) => [s, e, (d + j) % 9]) };
    spool(state, [line({ at, kind: 'supervisor', cmd: 'supervisor', files: lf })]);
    const r = foldUse({ state, repo, now: at + 20 * MIN });
    assert.equal(r.runs, 1);
  }
  const ds = days(state), bytes = ds.reduce((n, f) => n + fs.statSync(path.join(useDir(state), 'days', f)).size, 0);
  t.diagnostic(`days/: ${ds.length} files, ${bytes} bytes (${(bytes / 1048576).toFixed(1)} MB)`);
  assert.equal(ds.length, 30);
  assert.ok(!ds.includes(new Date(first).toISOString().slice(0, 10) + '.json'), 'day 1 is gone');
  assert.ok(bytes < USE_STORE.max_bytes, `${bytes} bytes`);
});

// RM-a-93 S2: the readers join the other homes' copies (<state>/homes/<h>/code/use/days/: S1's publish, then the fetch); the meta stays
// this computer's, so a path only the other home ran reads its counts with no last call, first sight or definitions
/** home h's day files copied into state where the fetch lands them */
const copyHome = (state, from, h) => fs.cpSync(path.join(useDir(from), 'days'), path.join(state, 'homes', h, 'code', 'use', 'days'), { recursive: true });
const dayAt = ms => new Date(ms).toISOString().slice(0, 10);

test('useAt sums this computer\'s and another home\'s copied days per source', () => {
  const here = setup(), there = setup({ 'game/a.rs': 'fn a() {}\n', 'lib/b.mjs': B });
  spool(here.state, [line({ w: 3, files: { 'lib/b.mjs': bCalled() } })]);
  spool(there.state, [line({ at: NOW - DAY, w: 2, files: { 'lib/b.mjs': bCalled() } }), line({ at: NOW - DAY, src: 'play', kind: 'file', cmd: 'add', unit: 'line', files: { 'game/a.rs': { f: [['a', 1, 1]], b: [[1, 1, 1]] } } })]);
  spool(there.state, [line({ at: NOW - 8 * DAY, w: 50, files: { 'lib/b.mjs': bCalled() } })]);   // a copy that left the window: never read
  foldUse({ ...here, now: NOW }); foldUse({ ...there, now: NOW }); copyHome(here.state, there.state, 'b');
  const u = useAt({ state: here.state, now: NOW }), b = u.files.get('lib/b.mjs'), a = u.files.get('game/a.rs');
  assert.deepEqual([u.sources.node.runs, u.sources.play.runs], [5, 1]);
  assert.deepEqual(u.homes, { b: { to: dayAt(NOW - DAY) } });
  assert.deepEqual([b.source, b.runs, b.called_in, b.calls, b.seen], ['node', 5, 5, 15, NOW]);
  assert.deepEqual([a.source, a.runs, a.called_in, a.last, a.seen], ['play', 1, 1, null, null], 'a path only the other home ran: its counts, no meta');
});

test('a day file present at both homes is counted from each home once', () => {
  const here = setup(), there = setup();
  for (const [s, w] of [[here, 3], [there, 2]]) { spool(s.state, [line({ at: NOW - DAY, w, files: { 'lib/b.mjs': bCalled() } })]); foldUse({ ...s, now: NOW }); }
  copyHome(here.state, there.state, 'b'); copyHome(here.state, there.state, 'Not-a-home');
  const u = useAt({ state: here.state, now: NOW });
  assert.deepEqual([u.sources.node.runs, u.files.get('lib/b.mjs').called_in], [5, 5], 'here 3, home b 2; a folder that is no home id is not read');
  assert.deepEqual(u.homes, { b: { to: dayAt(NOW - DAY) } });
});

test('useFile paints a line from the other home\'s counts when the content sha matches', async () => {
  const C = 'export const c = 1;\n', here = setup({ 'lib/b.mjs': B, 'lib/c.mjs': C }), there = setup();
  spool(here.state, [line({ files: { 'lib/c.mjs': { ...hashOf(C), f: [] } } })]);
  const hot = bCalled(B, { b: [[B.indexOf('function hot'), B.indexOf('\n}\nexport function cold') + 2, 3], [B.indexOf('{\n    return 1'), B.indexOf('  }\n  return 2') + 3, 0]] });
  spool(there.state, [line({ at: NOW - DAY, files: { 'lib/b.mjs': hot } })]);
  foldUse({ ...here, now: NOW }); foldUse({ ...there, now: NOW }); copyHome(here.state, there.state, 'b');
  const fl = await useFile({ state: here.state, repo: here.repo, file: 'lib/b.mjs', now: NOW });
  assert.deepEqual([fl.measured, fl.source, fl.runs, fl.called_in, fl.calls, fl.stale, fl.since], [true, 'node', 2, 1, 3, false, null]);
  assert.deepEqual(fl.lines, [[2, 2, 3], [3, 5, 0], [6, 7, 3]]);
  assert.deepEqual(fl.fns, [['hot', 2, 2, 3]], 'no definitions here for that content: the counted starts');
  fs.writeFileSync(path.join(here.repo, 'lib/b.mjs'), B + '// edited\n');
  assert.deepEqual((await useFile({ state: here.state, repo: here.repo, file: 'lib/b.mjs', now: NOW })).stale, true);
});

test('with no copy the answer is as before (this computer): homes {}; a copy holding only days outside the window joins nothing', () => {
  const here = setup(), there = setup();
  spool(here.state, [line({ w: 3, files: { 'lib/b.mjs': bCalled() } })]); foldUse({ ...here, now: NOW });
  const u0 = useAt({ state: here.state, now: NOW });
  assert.deepEqual([u0.homes, u0.sources.node.runs], [{}, 3]);
  spool(there.state, [line({ at: NOW - 8 * DAY, files: { 'lib/b.mjs': bCalled() } })]); foldUse({ ...there, now: NOW }); copyHome(here.state, there.state, 'b');
  const u1 = useAt({ state: here.state, now: NOW });
  assert.deepEqual([u1.homes, u1.sources, u1.files], [{}, u0.sources, u0.files]);
});

// RM-a-95 S3: the map steps a browser file by the source browser, so a path both browser and another source counted carries each's entry
test('useAt: a path counted by browser and node carries each source\'s entry (the pick stays the file\'s); one source: no each', () => {
  const { repo, state } = setup({ 'lib/b.mjs': B, 'lib/c.mjs': B });
  spool(state, [line({ w: 5, files: { 'lib/b.mjs': bCalled(), 'lib/c.mjs': bCalled() } }), line({ src: 'browser', kind: 'page', cmd: 'page', unit: 'line', files: { 'lib/b.mjs': { f: [['hot', 2, 4]] } } })]);
  foldUse({ state, repo, now: NOW });
  const u = useAt({ state, now: NOW }), b = u.files.get('lib/b.mjs');
  assert.deepEqual([b.source, b.called_in, b.step], ['node', 5, 4], 'the pick: called in more runs');
  assert.deepEqual(Object.keys(b.each), ['node', 'browser'], 'in the pick\'s order');
  assert.deepEqual([b.each.browser.source, b.each.browser.runs, b.each.browser.called_in, b.each.browser.calls, b.each.browser.step], ['browser', 1, 1, 4, 4]);
  assert.equal(b.each.node.called_in, 5); assert.equal(b.each.browser.each, undefined);
  assert.equal(u.files.get('lib/c.mjs').each, undefined, 'one source: the one pick');
});
