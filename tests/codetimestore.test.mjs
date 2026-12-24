// code-heat S2: the store of code time (engine/lib/codetimestore.mjs, docs/code-time.md). Time lines handed over by hand
// (codetime.mjs handOverTime) on mkTmp states over small repos made here: a slot folded twice counts once, a crash between the day file
// and the claim's removal, a line of another version, a file edited since its profile, the 30 days, the 20 MB cap (lines of the oldest
// days first), timeAt over two days, timeFile, `norn code time fold` and the tick's start.
// reads: engine/lib/codetimestore.mjs, engine/lib/codetime.mjs, engine/lib/codecli.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { timeDir, handOverTime } from '../engine/lib/codetime.mjs';
import { TIME_STORE, timeFoldable, foldTime, timeAt, timeTop, timeFile, closedDays } from '../engine/lib/codetimestore.mjs';
import { codeCmd, tickTime } from '../engine/lib/codecli.mjs';

after(cleanTmp);

const NOW = Date.UTC(2026, 11, 2, 12, 7), MIN = 60000, DAY = 86400e3, LATER = 20 * MIN;
const X = '// x\nexport function a() {\n  return 1;\n}\nexport function b() {\n  return 2;\n}\n', Y = '// y\nexport const c = () => 3;\n';
const hashOf = t => ({ len: t.length, sha: crypto.createHash('sha1').update(t, 'utf8').digest('hex') });
/** a repo with x.mjs and y.mjs, and its state -> { repo, state } */
function setup() {
  const d = mkTmp('meta-cts-'), repo = path.join(d, 'repo'), state = path.join(d, 'state');
  fs.mkdirSync(path.join(repo, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'lib/x.mjs'), X); fs.writeFileSync(path.join(repo, 'lib/y.mjs'), Y);
  return { repo, state };
}
/** one profile's line: x.mjs's a and b, y.mjs's c (times in us; o overrides) */
const line = (at, o = {}, fx = {}) => ({ v: 1, src: 'node', kind: 'dash', cmd: 'dash', at, w: 1, interval_us: 10000, counted: true,
  wall_us: 1000000, idle_us: 600000, gc_us: 10000, program_us: 0, other_us: 90000, own_us: 300000, rest_us: 0,
  files: { 'lib/x.mjs': { ...hashOf(X), f: [['a', 2, 200000, 250000], ['b', 5, 50000, 50000]], l: [[3, 200000], [6, 50000]], ...fx }, 'lib/y.mjs': { ...hashOf(Y), f: [['c', 2, 50000, 50000]], l: [[2, 50000]] } }, ...o });
const days = state => fs.readdirSync(path.join(timeDir(state), 'days')).sort();
const dayFile = (state, k) => JSON.parse(fs.readFileSync(path.join(timeDir(state), 'days', k + '.json'), 'utf8'));
const run = (state, repo, ...argv) => { const o = [], e = []; const code = codeCmd(['time', ...argv, '--state', state, '--repo', repo], { out: s => o.push(s), err: s => e.push(s), where: f => ({ project: null, state: f.state }), now: NOW }); return { code, out: o, err: e.join('\n') }; };

test('a slot is folded after its 60 s grace into one day file that lists it; two folds of the same slot add its times once', () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN, f = handOverTime(state, line(at)), text = fs.readFileSync(f, 'utf8');
  assert.equal(timeFoldable(state, at + 8 * MIN), 0, 'the slot has not ended');
  assert.equal(foldTime({ state, repo, now: at }).slots, 0);
  assert.equal(timeFoldable(state, NOW), 1);
  const r = foldTime({ state, repo, now: NOW });
  assert.deepEqual([r.ok, r.slots, r.profiles, r.skipped, r.days_dropped], [true, 1, 1, { old_version: 0, torn: 0, stale_content: 0 }, 0]);
  assert.deepEqual(days(state), ['2026-12-02.json']);
  const D = dayFile(state, '2026-12-02');
  assert.deepEqual([D.v, D.day, D.slots], [1, '2026-12-02', ['20261202-1100']]);
  assert.deepEqual(D.kinds, { dash: { profiles: 1, wall_us: 1000000, idle_us: 600000, gc_us: 10000, program_us: 0, other_us: 90000, own_us: 300000, rest_us: 0, unplaced_us: 0, counted: true, interval_us: 10000, unit: 'us' } });
  assert.deepEqual(D.files.dash['lib/x.mjs'], { self_us: 250000, total_us: 250000, c: { [hashOf(X).sha]: { f: { 2: ['a', 200000, 250000], 5: ['b', 50000, 50000] }, l: { 3: 200000, 6: 50000 } } } });
  // the same slot again (a writer that came back, a copy): the day lists it, so it is removed, not added
  fs.writeFileSync(f, text);
  assert.equal(foldTime({ state, repo, now: NOW + MIN }).slots, 0);
  assert.equal(fs.existsSync(f), false);
  assert.deepEqual(dayFile(state, '2026-12-02').kinds.dash.wall_us, 1000000);
  // a w: 4 line of another slot that day counts four times
  handOverTime(state, line(at + 30 * MIN, { w: 4 }));
  foldTime({ state, repo, now: NOW });
  const D2 = dayFile(state, '2026-12-02');
  assert.deepEqual([D2.slots, D2.kinds.dash.profiles, D2.kinds.dash.wall_us, D2.files.dash['lib/x.mjs'].c[hashOf(X).sha].f[2]], [['20261202-1100', '20261202-1130'], 2, 5000000, ['a', 1000000, 1250000]]);
});

test('a crash after the day file was written leaves a claim the next fold only removes', () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN, f = handOverTime(state, line(at)), text = fs.readFileSync(f, 'utf8');
  foldTime({ state, repo, now: NOW });
  // the fold died after the day file and meta.json, before the claim's removal; 11 minutes later the claim is stale
  const claim = path.join(timeDir(state), 'claim', `${path.basename(f)}.${NOW}.claim`);
  fs.writeFileSync(claim, text);
  assert.equal(timeFoldable(state, NOW + 5 * MIN), 0, 'a fresh claim is another fold\'s');
  assert.equal(timeFoldable(state, NOW + 11 * MIN), 1);
  const r = foldTime({ state, repo, now: NOW + 11 * MIN });
  assert.deepEqual([r.slots, fs.existsSync(claim), fs.readdirSync(path.join(timeDir(state), 'claim'))], [0, false, []]);
  assert.deepEqual([dayFile(state, '2026-12-02').kinds.dash.profiles, dayFile(state, '2026-12-02').slots], [1, ['20261202-1100']]);
});

test('a line of v 2 is skipped and counted (old_version), a torn one too (torn); nothing is migrated', () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN, f = handOverTime(state, line(at, { v: 2 }));
  fs.appendFileSync(f, '{"v":1,"src":"no\n'); handOverTime(state, line(at));
  const r = foldTime({ state, repo, now: NOW });
  assert.deepEqual([r.slots, r.profiles, r.skipped], [1, 1, { old_version: 1, torn: 1, stale_content: 0 }]);
  assert.deepEqual(dayFile(state, '2026-12-02').skipped, { old_version: 1, torn: 1, stale_content: 0 });
  const t = timeAt({ state, now: NOW });
  assert.deepEqual([t.kinds.dash.profiles, t.skipped], [1, { old_version: 1, torn: 1, stale_content: 0 }]);
  // a day file of another version is neither read nor written: its slot's lines are old_version
  fs.writeFileSync(path.join(timeDir(state), 'days', '2026-12-01.json'), JSON.stringify({ v: 2, day: '2026-12-01' }));
  handOverTime(state, line(NOW - DAY));
  const r2 = foldTime({ state, repo, now: NOW });
  assert.deepEqual([r2.slots, r2.skipped.old_version, JSON.parse(fs.readFileSync(path.join(timeDir(state), 'days', '2026-12-01.json'), 'utf8')).v], [1, 1, 2]);
});

test('a file edited since its profile keeps its totals and loses its functions and lines (stale_content; timeFile: stale)', async () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN;
  handOverTime(state, line(at, {}, { sha: 'f'.repeat(40) }));   // x.mjs ran as another content
  const r = foldTime({ state, repo, now: NOW });
  assert.equal(r.skipped.stale_content, 1);
  assert.deepEqual(dayFile(state, '2026-12-02').files.dash['lib/x.mjs'], { self_us: 250000, total_us: 250000, c: {} });
  assert.deepEqual(await timeFile({ state, repo, file: 'lib/x.mjs', now: NOW }), { measured: true, kinds: ['dash'], self_us: 250000, total_us: 250000, estimated: false, samples: {}, stale: true, fns: [], lines: [] });
  assert.deepEqual(await timeFile({ state, repo, file: 'lib/y.mjs', now: NOW }), { measured: true, kinds: ['dash'], self_us: 50000, total_us: 50000, estimated: false, samples: {}, stale: false, fns: [['c', 2, null, 50000, 50000]], lines: [[2, 50000]] });
  fs.writeFileSync(path.join(repo, 'lib/y.mjs'), Y + '// edited after the fold\n');   // the disk moved on after the fold
  const y = await timeFile({ state, repo, file: 'lib/y.mjs', now: NOW });
  assert.deepEqual([y.stale, y.self_us, y.fns, y.lines], [true, 50000, [], []]);
  const n = await timeFile({ state, repo, file: 'lib/none.mjs', now: NOW });
  assert.equal(n.measured, false); assert.match(n.why, /lib\/none\.mjs/);
  const e = await timeFile({ state: mkTmp('meta-cts-'), repo, file: 'lib/x.mjs', now: NOW });
  assert.equal(e.measured, false); assert.match(e.why, /nothing folded/);
});

test('timeFile keeps a samples kind out of self_us, total_us, functions and lines, and names it with its count (code-heat S13)', async () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN;
  handOverTime(state, line(at));
  handOverTime(state, line(at, { src: 'py-spy', kind: 'file', unit: 'samples', interval_us: null, files: { 'lib/x.mjs': { ...hashOf(X), f: [['a', 2, 7, 9], ['b', 5, 3, 3]], l: [[3, 7], [6, 3]] } } }));
  foldTime({ state, repo, now: NOW });
  assert.deepEqual(await timeFile({ state, repo, file: 'lib/x.mjs', now: NOW }), { measured: true, kinds: ['dash'], self_us: 250000, total_us: 250000, estimated: false, samples: { 'file:py-spy:samples': 10 }, stale: false,
    fns: [['a', 2, null, 200000, 250000], ['b', 5, null, 50000, 50000]], lines: [[3, 200000], [6, 50000]] }, 'the counts are no microseconds: apart, never added');
  assert.deepEqual(await timeFile({ state, repo, file: 'lib/y.mjs', now: NOW }), { measured: true, kinds: ['dash'], self_us: 50000, total_us: 50000, estimated: false, samples: {}, stale: false, fns: [['c', 2, null, 50000, 50000]], lines: [[2, 50000]] });
});

test('keeping: the day 30 days before today is removed at the next fold, the one 29 days before stays', () => {
  const { repo, state } = setup(), d30 = NOW - 30 * DAY, d29 = NOW - 29 * DAY;
  handOverTime(state, line(d30)); handOverTime(state, line(d29));
  foldTime({ state, repo, now: d29 + LATER });
  assert.deepEqual(days(state), ['2026-11-02.json', '2026-11-03.json']);
  const r = foldTime({ state, repo, now: NOW });
  assert.deepEqual([r.days_dropped, days(state)], [1, ['2026-11-03.json']]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(timeDir(state), 'meta.json'), 'utf8')).since, '2026-11-03');
});

test('over the size cap the line maps of the oldest days go first; norn code time names those days', () => {
  const { repo, state } = setup(), keep = TIME_STORE.max_bytes;
  const many = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [i + 1, 100 + i]));
  const big = at => line(at, {}, { l: Object.entries(many).map(([l, us]) => [Number(l), us]) });
  for (const k of [3, 2, 1]) handOverTime(state, big(NOW - k * DAY));
  foldTime({ state, repo, now: NOW });
  const size = () => days(state).reduce((s, n) => s + fs.statSync(path.join(timeDir(state), 'days', n)).size, 0), one = fs.statSync(path.join(timeDir(state), 'days', days(state)[0])).size;
  try {
    TIME_STORE.max_bytes = size() - one / 2;   // dropping the oldest day's lines is enough
    const r = foldTime({ state, repo, now: NOW });
    assert.deepEqual(r.lines_dropped, ['2026-11-29']);
    const [d1, d2, d3] = days(state).map(n => dayFile(state, n.slice(0, 10))), sha = hashOf(X).sha;
    assert.deepEqual([d1.lines_dropped, d1.files.dash['lib/x.mjs'].c[sha].l, Object.keys(d1.files.dash['lib/x.mjs'].c[sha].f)], [true, {}, ['2', '5']]);
    assert.deepEqual([d2.lines_dropped, Object.keys(d2.files.dash['lib/x.mjs'].c[sha].l).length, Object.keys(d3.files.dash['lib/x.mjs'].c[sha].l).length], [undefined, 400, 400]);
    assert.ok(size() <= TIME_STORE.max_bytes);
    assert.match(run(state, repo).out[0], /line times dropped for size: 2026-11-29/);
  } finally { TIME_STORE.max_bytes = keep; }
});

test('timeAt over two days adds per function and re-ranks; share by the kind\'s busy time; a day outside the window is not read', () => {
  const { repo, state } = setup();
  assert.match(timeAt({ state, now: NOW }).why, /nothing folded/);
  handOverTime(state, line(NOW - 8 * DAY, {}, { f: [['b', 5, 900000, 900000]] }));   // outside the window
  handOverTime(state, line(NOW - DAY, {}, { f: [['a', 2, 300000, 300000], ['b', 5, 100000, 100000]] }));
  handOverTime(state, line(NOW - 60 * MIN, {}, { f: [['b', 5, 400000, 450000]] }));
  foldTime({ state, repo, now: NOW });
  const t = timeAt({ state, now: NOW });
  assert.deepEqual([t.ok, t.window, t.since, t.lines_dropped], [true, { days: 7, from: '2026-11-26', to: '2026-12-02' }, '2026-11-24', []]);
  assert.deepEqual(t.kinds.dash.busy_us, 800000);
  assert.deepEqual(t.fns.filter(e => e.file === 'lib/x.mjs'), [{ kind: 'dash', file: 'lib/x.mjs', name: 'b', line: 5, self_us: 500000, total_us: 550000, share: 0.625 }, { kind: 'dash', file: 'lib/x.mjs', name: 'a', line: 2, self_us: 300000, total_us: 300000, share: 0.375 }]);
  assert.deepEqual(t.files.get('lib/x.mjs'), { self_us: 800000, total_us: 750000, estimated: false });
});

test('timeTop (code-heat S3, the Code page\'s async read) answers as timeAt, its functions cut to the top 20; no store: not ok', async () => {
  const { repo, state } = setup();
  assert.match((await timeTop({ state, now: NOW })).why, /nothing folded/);
  const many = Array.from({ length: 25 }, (_, i) => [`f${i}`, 10 + i, 1000 * (i + 1), 1000 * (i + 1)]);
  handOverTime(state, line(NOW - 60 * MIN, {}, { f: many }));
  foldTime({ state, repo, now: NOW });
  const a = timeAt({ state, now: NOW }), t = await timeTop({ state, now: NOW });
  assert.deepEqual([t.ok, t.window, t.as_of, t.kinds], [true, a.window, a.as_of, a.kinds]);
  assert.deepEqual(t.fns, a.fns.slice(0, TIME_STORE.top));
  assert.equal(t.fns.length, 20); assert.deepEqual(t.fns.slice(0, 2).map(e => e.name), ['c', 'f24']);
});

test('a kind of which one run in N is timed: its times are an estimate of all runs, and the readers, the first line and the rows of norn code time say so', async () => {
  const { repo, state } = setup(), at = NOW - 60 * MIN;
  handOverTime(state, line(at));
  handOverTime(state, line(at, { kind: 'tick', cmd: 'tick', w: 4, interval_us: 1000, counted: false }, { f: [['a', 2, 100000, 100000]] }));
  foldTime({ state, repo, now: NOW });
  const o = run(state, repo).out;
  assert.match(o[0], /: dash: 1 profile, busy 0\.4 s against idle 0\.6 s \([^)]*\), measured while the call counters are on, one sample every 10 ms asked; tick: busy about 1\.6 s against idle 2\.4 s \([^)]*\) in all runs, estimated from 1 profile \(one run in 4\) taken with the call counters off, one sample every 1 ms asked;/);
  assert.deepEqual(o.slice(1, 4).map(l => l.trim().split(/\s{2,}/).slice(0, 2)), [['~400.0 ms self', '~400.0 ms total'], ['200.0 ms self', '250.0 ms total'], ['~200.0 ms self', '~200.0 ms total']]);
  assert.equal(run(state, repo, 'lib/x.mjs').out[1], 'lib/x.mjs: self ~650.0 ms, on the stack ~650.0 ms or more, in 3 functions', 'a file of a timed kind and an estimated one: an estimate');
  const t = timeAt({ state, now: NOW });
  assert.deepEqual([t.kinds.dash.every, t.kinds.tick.every, t.files.get('lib/x.mjs').estimated], [1, 4, true]);
  assert.equal((await timeFile({ state, repo, file: 'lib/x.mjs', now: NOW })).estimated, true);
});

test('norn code time fold [--json] folds now; the tick starts it detached when a slot can be folded, once in 15 minutes', () => {
  const { repo, state } = setup();
  handOverTime(state, line(NOW - 60 * MIN));
  const p = { file: path.join(repo, 'project.json'), root: repo }, spawned = [], spawnFn = (cmd, args) => { spawned.push(args); return { pid: 7 }; };
  assert.equal(tickTime(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW - 55 * MIN }), null, 'nothing foldable yet');
  assert.equal(tickTime(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW }), 'code time fold: started pid 7');
  assert.deepEqual(spawned, [['norn.mjs', 'code', 'time', 'fold', '--project', p.file, '--state', state]]);
  assert.equal(fs.readFileSync(path.join(state, 'code', 'time.started'), 'utf8'), String(NOW));
  assert.equal(tickTime(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 14 * MIN }), null, 'one started in the last 15 minutes');
  const j = run(state, repo, 'fold', '--json');
  assert.equal(j.code, 0, j.err);
  assert.deepEqual([JSON.parse(j.out[0]).slots, JSON.parse(j.out[0]).profiles], [1, 1]);
  assert.match(run(state, repo, 'fold').out[0], /^code time fold: 0 slots, 0 profiles; skipped 0 of another version, 0 torn, 0 of another content; 0 days dropped; as of /);
  assert.equal(tickTime(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 16 * MIN }), null, 'nothing left to fold');
});

// RM-a-93 S1: what sync.mjs publishes on the home branch: the window's closed days with a file, never today's, never one before the window
test('closedDays: the window\'s days before today that have a day file, as code/time/days/<d>.json under the state', () => {
  const state = path.join(mkTmp('cds-'), 'state'), days = path.join(state, 'code', 'time', 'days'), d = n => new Date(NOW - n * DAY).toISOString().slice(0, 10);
  assert.deepEqual(closedDays(state, NOW), [], 'no store: none');
  fs.mkdirSync(days, { recursive: true });
  for (const n of [0, 1, 4, 6, 7]) fs.writeFileSync(path.join(days, d(n) + '.json'), '{}');
  assert.deepEqual(closedDays(state, NOW), [6, 4, 1].map(n => `code/time/days/${d(n)}.json`));
});

// no-shim S3d (RM-38, DEC-b-490): a day file is a cache. One folded before S8 (a kind with no unplaced_us) is refused, counted as
// another version, never summed as 0; the next fold of that day starts it over
test('a day without unplaced_us is refused (old_version), not summed as 0; the next fold of that day starts it over', () => {
  const { repo, state } = setup();
  handOverTime(state, line(NOW - 60 * MIN)); foldTime({ state, repo, now: NOW });
  const { unplaced_us, ...pre } = dayFile(state, '2026-12-02').kinds.dash;
  fs.writeFileSync(path.join(timeDir(state), 'days', '2026-12-01.json'), JSON.stringify({ v: 1, day: '2026-12-01', slots: ['20261201-0900'], kinds: { dash: pre }, files: {}, skipped: { old_version: 0, torn: 0, stale_content: 0 } }));
  const t = timeAt({ state, now: NOW });
  assert.deepEqual([t.kinds.dash.profiles, t.kinds.dash.wall_us, t.skipped.old_version], [1, 1000000, 1]);
  handOverTime(state, line(NOW - DAY)); foldTime({ state, repo, now: NOW });
  const D = dayFile(state, '2026-12-01');
  assert.deepEqual([D.slots, D.kinds.dash.profiles, D.kinds.dash.unplaced_us], [['20261201-1200'], 1, 0]);
  assert.deepEqual([timeAt({ state, now: NOW }).kinds.dash.profiles, timeAt({ state, now: NOW }).skipped.old_version], [2, 0]);
});

// RM-a-93 S2: the readers join the other homes' copies (<state>/homes/<h>/code/time/days/: S1's publish, then the fetch)
const copyHome = (state, from, h) => fs.cpSync(path.join(timeDir(from), 'days'), path.join(state, 'homes', h, 'code', 'time', 'days'), { recursive: true });

test('timeAt joins the other home\'s days, shares per kind over the joined busy time', async () => {
  const here = setup(), there = setup();
  handOverTime(here.state, line(NOW - 60 * MIN, {}, { f: [['b', 5, 400000, 450000]] }));
  handOverTime(there.state, line(NOW - DAY, {}, { f: [['a', 2, 300000, 300000], ['b', 5, 100000, 100000]] }));
  handOverTime(there.state, line(NOW - 8 * DAY, {}, { f: [['b', 5, 900000, 900000]] }));   // a copy that left the window: never read
  foldTime({ ...here, now: NOW }); foldTime({ ...there, now: NOW }); copyHome(here.state, there.state, 'b');
  const t = timeAt({ state: here.state, now: NOW });
  assert.deepEqual([t.ok, t.homes, t.kinds.dash.profiles, t.kinds.dash.busy_us], [true, { b: { to: '2026-12-01' } }, 2, 800000]);
  assert.deepEqual(t.fns.filter(e => e.file === 'lib/x.mjs'), [{ kind: 'dash', file: 'lib/x.mjs', name: 'b', line: 5, self_us: 500000, total_us: 550000, share: 0.625 }, { kind: 'dash', file: 'lib/x.mjs', name: 'a', line: 2, self_us: 300000, total_us: 300000, share: 0.375 }]);
  const top = await timeTop({ state: here.state, now: NOW });
  assert.deepEqual([top.homes, top.kinds, top.fns], [t.homes, t.kinds, t.fns.slice(0, TIME_STORE.top)]);
  const f = await timeFile({ state: here.state, repo: here.repo, file: 'lib/x.mjs', now: NOW });
  assert.deepEqual([f.self_us, f.stale, f.fns.map(x => [x[0], x[3]])], [800000, false, [['b', 500000], ['a', 300000]]]);
});

test('the head line names both computers and the day the copy ends; with no copy the answer and the head line are as before (this computer)', () => {
  const here = setup(), there = setup();
  handOverTime(here.state, line(NOW - 60 * MIN)); foldTime({ ...here, now: NOW });
  assert.deepEqual(timeAt({ state: here.state, now: NOW }).homes, {});
  assert.match(run(here.state, here.repo).out[0], /^code time on this computer, the last 7 days \(2026-11-26 to 2026-12-02\)/);
  handOverTime(there.state, line(NOW - DAY)); foldTime({ ...there, now: NOW }); copyHome(here.state, there.state, 'b');
  const head = run(here.state, here.repo).out[0];
  assert.match(head, /^code time on 2 computers \(here and home b to 2026-12-01\), the last 7 days \(2026-11-26 to 2026-12-02\), CPU time by sampling profilers: dash: 2 profiles/);
  assert.doesNotMatch(head, /this computer/);
});
