// code-heat S6: the ranked cross-view (engine/lib/coderank.mjs, docs/code-rank.md). rank() is pure, so every case hands it made-up
// inputs (an index, signals, a use store's answer, a graph): "not measured" is never "zero" (a Rust file, a script no counted entry
// reaches), delete waits for the store's floors, split names its hot functions, a test and its subject are not tangled, signals of
// another commit give no change reading, and the same input gives the same JSON text. Then `norn code rank --write` and the tick's start.
// reads: engine/lib/coderank.mjs, engine/lib/codecli.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { RANK, rank, readRank, rankCmd, rankHead } from '../engine/lib/coderank.mjs';
import { LIMITS, reach } from '../engine/lib/codegraph.mjs';
import { browserOf } from '../engine/lib/codemapgraph.mjs';
import { tickRank } from '../engine/lib/codecli.mjs';

after(cleanTmp);

const DAY = 86400e3, NOW = Date.UTC(2026, 11, 3, 12), SHA = 'abcdef123456', ENTRY = 'engine/bin/norn.mjs';
const day = ms => new Date(ms).toISOString().slice(0, 10);
const row = (file, lines, lang = file.endsWith('.rs') ? 'rust' : file.endsWith('.py') ? 'python' : 'javascript') => ({ file, lines, tokens: lines * 8, lang });
/** a graph over files, with import edges [from, to] */
const graphOf = (files, edges = []) => ({ ok: true, prefix: '', stamp: { commit: SHA + '0'.repeat(28) }, files: new Map(files.map(f => [f, { lang: f.endsWith('.rs') ? 'rust' : 'javascript' }])),
  edges: edges.map(([from, to, kind = 'import']) => ({ from, to, kind })) });
/** a FileUse (useAt's) of the source node */
const fu = (o = {}) => ({ source: 'node', runs: 500, called_in: 0, loaded_in: 500, calls: 0, step: 0, last: null, seen: NOW - 30 * DAY, cmds: [], fns: [], fns_total: 5, fns_never: 5, data_only: false, gone: false, ...o });
/** useAt's answer: the store began `days` days ago with `runs` runs of node */
const useOf = (files, { days = 30, runs = 500 } = {}) => ({ ok: true, v: 1, window: { days: 7 }, since: day(NOW - days * DAY), as_of: new Date(NOW).toISOString(), sources: { node: { runs, kinds: { cli: runs }, every: {} } },
  files: new Map(Object.entries(files)), skipped: {}, homes: {} });
const sigOf = (files, sha = SHA) => ({ sha, at: new Date(NOW).toISOString(), fixes: { status: 'measured' }, files });
const input = (o = {}) => ({ index: { sha: SHA, files: [row(ENTRY, 100)] }, signals: null, use: useOf({}), time: null, graph: graphOf([ENTRY]), tests: new Set(), browser: new Set(), now: NOW, ...o });
const of = (r, file) => r.rows.find(x => x.file === file);

test('RANK holds every threshold, frozen', () => {
  assert.ok(Object.isFrozen(RANK));
  assert.deepEqual({ ...RANK }, { big_lines: 150, split_lines: 400, split_min_fns: 10, split_never_share: 0.6, split_hot_share: 0.8, split_max_hot: 5, hot_step: 3, hot_time_share: 0.01,
    fixes_90d: 3, tangled_min: 3, min_days: 14, min_runs: 200, entries: ['engine/bin/norn.mjs', 'engine/lib/supervisor.mjs', 'engine/bin/exit-watch.mjs'], reach_kinds: ['import', 'reexport', 'require', 'dynamic'] });
});

test('(1) a 500-line Rust file with no use row is not measured: use null, no delete reading', () => {
  const f = 'crates/x/src/lib.rs', r = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(f, 500)] }, graph: graphOf([ENTRY, f]) }));
  const x = of(r, f);
  assert.equal(x.use, null);
  assert.deepEqual(x.readings, []);
  assert.match(x.why, /Rust: no hit-count file fed/);
  assert.equal(r.measured.why['Rust: no hit-count file fed'], 1);
});

test('(2) a JavaScript file no counted entry reaches (a CI script) is not measured', () => {
  const ci = 'engine/bin/ci-suite.mjs', lib = 'engine/lib/a.mjs';
  const r = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(ci, 300), row(lib, 300)] }, graph: graphOf([ENTRY, ci, lib], [[ENTRY, lib], [ci, lib]]) }));
  assert.equal(of(r, ci).use, null);
  assert.match(of(r, ci).why, /^no counted process imports it;/);
  assert.deepEqual(of(r, ci).readings, []);
  assert.equal(of(r, lib).use.called_in, 0, 'reached from the entry, never listed: measured and zero');
  assert.deepEqual(of(r, lib).readings, ['delete']);
  // a type-only edge is not a load: not reached
  const t = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(lib, 300)] }, graph: graphOf([ENTRY, lib], [[ENTRY, lib, 'type']]) }));
  assert.equal(of(t, lib).use, null);
  // no graph: (b) cannot hold
  const n = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(lib, 300)] }, graph: { ok: false, why: 'norn-code not built' } }));
  assert.equal(of(n, lib).use, null); assert.match(of(n, lib).why, /^no code graph;/);
});

test('(3) a reached, 300-line, never-called file is delete only once it was counted for 14 days - the store\'s, or its own when it is younger - and 200 runs deep', () => {
  const f = 'engine/lib/dead.mjs', base = { index: { sha: SHA, files: [row(ENTRY, 100), row(f, 300)] }, graph: graphOf([ENTRY, f], [[ENTRY, f]]) };
  const files = { [f]: fu() };
  const young = of(rank(input({ ...base, use: useOf(files, { days: 13 }) })), f);
  assert.deepEqual(young.readings, []); assert.match(young.why, /; counted for 13 days: too early to say$/);
  const thin = of(rank(input({ ...base, use: useOf({ [f]: fu({ runs: 199 }) }, { days: 30, runs: 199 }) })), f);
  assert.deepEqual(thin.readings, []); assert.match(thin.why, /; counted for 30 days, 199 runs of node in the last 7: too early to say$/);
  const ok = of(rank(input({ ...base, use: useOf(files, { days: 14 }) })), f);
  assert.deepEqual(ok.readings, ['delete']);
  // two files that had landed 6 hours before read delete beside a store of 23 days (24 December): nearly all of its runs were from before them
  const own = n => of(rank(input({ ...base, index: { sha: SHA, files: [row(ENTRY, 100), { ...row(f, 300), born: day(NOW - n * DAY) }] }, use: useOf(files, { days: 30 }) })), f);
  assert.deepEqual(own(1).readings, []); assert.match(own(1).why, /; counted for 1 day: too early to say$/);
  assert.deepEqual([own(14).readings, own(14).use.since], [['delete'], day(NOW - 14 * DAY)], 'from its own first day');
  assert.deepEqual([own(200).readings, own(200).use.since], [['delete'], day(NOW - 30 * DAY)], 'older than the store: from the store\'s');
  const called = of(rank(input({ ...base, use: useOf({ [f]: fu({ called_in: 3, last: NOW - DAY, step: 1, calls: 3 }) }) })), f);
  assert.deepEqual(called.readings, []);
  const once = of(rank(input({ ...base, use: useOf({ [f]: fu({ last: NOW - 20 * DAY }) }) })), f);
  assert.deepEqual(once.readings, [], 'called before the window: not never');
  const data = of(rank(input({ ...base, use: useOf({ [f]: fu({ data_only: true, loaded_in: 4, fns_total: 0, fns_never: 0 }) }) })), f);
  assert.deepEqual(data.readings, [], 'a data-only file that is loaded is used');
  const small = of(rank(input({ ...base, index: { sha: SHA, files: [row(ENTRY, 100), row(f, 149)] } })), f);
  assert.deepEqual(small.readings, []);
});

test('(4) a 600-line file with 20 functions, 15 never run and 2 holding 90 % of the calls is split and names those 2', () => {
  const f = 'engine/lib/big.mjs', fns = [['hotA', 10, 500], ['hotB', 90, 400], ['c', 200, 40], ['d', 300, 30], ['e', 400, 30]];
  const use = useOf({ [f]: fu({ called_in: 300, calls: 1000, step: 4, last: NOW, fns, fns_total: 20, fns_never: 15 }) });
  const r = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(f, 600)] }, graph: graphOf([ENTRY, f], [[ENTRY, f]]), use }));
  assert.deepEqual(of(r, f).readings, ['split']);
  assert.deepEqual(of(r, f).hot_fns, [['hotA', 10, 500, null], ['hotB', 90, 400, null]]);
  const spread = useOf({ [f]: fu({ called_in: 300, calls: 1000, step: 4, last: NOW, fns: Array.from({ length: 10 }, (_, i) => [`f${i}`, i * 10 + 1, 100]), fns_total: 20, fns_never: 15 }) });
  assert.deepEqual(of(rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(f, 600)] }, graph: graphOf([ENTRY, f], [[ENTRY, f]]), use: spread })), f).readings, [], 'ten functions hold the calls');
});

test('(5) a test file and its subject changing together is not tangled; three partners without an import edge is', () => {
  const f = 'engine/lib/foo.mjs', t = 'tests/foo.test.mjs', a = 'engine/lib/a.mjs', b = 'engine/lib/b.mjs', c = 'engine/lib/c.mjs', d = 'engine/lib/d.mjs';
  const p = file => ({ file, shared: 5, share: 0.5, landings: 9 });
  const files = [ENTRY, f, t, a, b, c, d], index = { sha: SHA, files: files.map(x => row(x, 100)) };
  const two = rank(input({ index, graph: graphOf(files), tests: new Set([t]), signals: sigOf({ [f]: { landings: 10, partners: [p(t), p(a), p(b)], fixes: { n_90d: 0, n_365d: 0 } } }) }));
  assert.deepEqual(of(two, f).readings, [], 'the test is its own: two unexplained partners');
  assert.deepEqual(of(two, f).unexplained, [a, b]);
  const three = rank(input({ index, graph: graphOf(files, [[d, f]]), tests: new Set([t]), signals: sigOf({ [f]: { landings: 10, partners: [p(t), p(a), p(b), p(c), p(d)], fixes: { n_90d: 0, n_365d: 0 } } }) }));
  assert.deepEqual(of(three, f).readings, ['tangled']);
  assert.deepEqual(of(three, f).unexplained, [a, b, c], 'd imports foo: explained');
  const nog = rank(input({ index, graph: { ok: false, why: 'x' }, tests: new Set([t]), signals: sigOf({ [f]: { landings: 10, partners: [p(a), p(b), p(c)], fixes: { n_90d: 0, n_365d: 0 } } }) }));
  assert.deepEqual(of(nog, f).readings, []); assert.match(of(nog, f).why, /no code graph/);
});

test('(6) signals of another commit than the index: no change-based reading, why says so', () => {
  const f = 'engine/lib/hot.mjs', a = 'x/a.mjs', b = 'x/b.mjs', c = 'x/c.mjs', files = [ENTRY, f, a, b, c], index = { sha: SHA, files: files.map(x => row(x, 100)) };
  const p = file => ({ file, shared: 5, share: 0.5, landings: 9 });
  const S = { [f]: { landings: 10, partners: [p(a), p(b), p(c)], fixes: { n_90d: 5, n_365d: 9 } } };
  const use = useOf({ [f]: fu({ called_in: 400, calls: 9000, step: 4, last: NOW }) });
  const same = of(rank(input({ index, graph: graphOf(files, [[ENTRY, f]]), use, signals: sigOf(S) })), f);
  assert.deepEqual(same.readings, ['risk', 'tangled']);
  assert.deepEqual(same.change.fixes, { n_90d: 5, n_365d: 9 });
  const old = of(rank(input({ index, graph: graphOf(files, [[ENTRY, f]]), use, signals: sigOf(S, '000000aaaaaa') })), f);
  assert.deepEqual(old.readings, []); assert.equal(old.change, null);
  assert.match(old.why, /signals are of 000000aaaaaa, the index of abcdef123456/);
});

test('order: risk, split, delete, tangled; risk by fixes then use step; a file with two readings is one row', () => {
  const r1 = 'a/r1.mjs', r2 = 'a/r2.mjs', del = 'a/del.mjs', big = 'a/delbig.mjs', files = [ENTRY, r1, r2, del, big];
  const index = { sha: SHA, files: [row(ENTRY, 100), row(r1, 100), row(r2, 100), row(del, 200), row(big, 900)] };
  const use = useOf({ [r1]: fu({ called_in: 300, step: 4, last: NOW }), [r2]: fu({ called_in: 100, step: 3, last: NOW }) });
  const S = { [r1]: { landings: 9, partners: [], fixes: { n_90d: 3, n_365d: 3 } }, [r2]: { landings: 9, partners: [], fixes: { n_90d: 4, n_365d: 4 } } };
  const r = rank(input({ index, use, signals: sigOf(S), graph: graphOf(files, files.slice(1).map(f => [ENTRY, f])) }));
  assert.deepEqual(r.rows.slice(0, 4).map(x => [x.file, x.readings]), [[r2, ['risk']], [r1, ['risk']], [big, ['delete']], [del, ['delete']]]);
});

test('time: the split counts self time when the time store has the file; time null says so', () => {
  const f = 'engine/lib/big.mjs', fns = [['a', 10, 500], ['b', 90, 400], ['c', 200, 100]];
  const use = useOf({ [f]: fu({ called_in: 300, calls: 1000, step: 4, last: NOW, fns, fns_total: 20, fns_never: 15 }) });
  const time = { ok: true, since: day(NOW - 3 * DAY), kinds: { dash: { busy_us: 1e6 } }, files: new Map([[f, { self_us: 100000, total_us: 200000, estimated: true }]]),
    fns: [{ kind: 'dash', file: f, name: 'c', line: 200, self_us: 90000, total_us: 1 }, { kind: 'dash', file: f, name: 'a', line: 10, self_us: 10000, total_us: 1 }] };
  const base = { index: { sha: SHA, files: [row(ENTRY, 100), row(f, 600)] }, graph: graphOf([ENTRY, f], [[ENTRY, f]]), use };
  const x = of(rank(input({ ...base, time })), f);
  assert.deepEqual(x.hot_fns, [['c', 200, 100, 90000]]);
  assert.deepEqual(x.time, { self_us: 100000, total_us: 200000, estimated: true, share: 0.1, kind: 'dash' });
  const lines = [];
  rankCmd([], { out: s => lines.push(s), err: s => lines.push(s), where: () => ({ project: null, state: '.' }), now: NOW, compute: () => rank(input({ ...base, time })) });
  assert.match(lines[1], /time: ~100 ms self \(10\.0 % of dash\)/, 'a time not every run was timed for is an estimate: ~');
  const n = rank(input(base));
  assert.equal(of(n, f).time, null);
});

test('time (code-heat S13): a file with a us kind and a samples kind orders its hot functions by the us kind only, the 80 % cut over us', () => {
  const f = 'engine/lib/big.mjs', fns = [['a', 10, 500], ['b', 90, 400], ['c', 200, 100]];
  const use = useOf({ [f]: fu({ called_in: 300, calls: 1000, step: 4, last: NOW, fns, fns_total: 20, fns_never: 15 }) });
  const time = { ok: true, since: day(NOW - 3 * DAY), kinds: { dash: { busy_us: 1e6, unit: 'us' }, 'file:py-spy:samples': { busy_us: 1000, unit: 'samples' } }, files: new Map([[f, { self_us: 100000, total_us: 200000 }]]),
    fns: [{ kind: 'file:py-spy:samples', file: f, name: 'b', line: 90, self_us: 900000, total_us: 900000 }, { kind: 'dash', file: f, name: 'c', line: 200, self_us: 90000, total_us: 1 }, { kind: 'dash', file: f, name: 'a', line: 10, self_us: 10000, total_us: 1 }] };
  const x = of(rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row(f, 600)] }, graph: graphOf([ENTRY, f], [[ENTRY, f]]), use, time })), f);
  assert.deepEqual(x.hot_fns, [['c', 200, 100, 90000]], '900000 samples are no 900 ms');
  assert.deepEqual(x.time, { self_us: 100000, total_us: 200000, share: 0.1, kind: 'dash' });
});

test('(7) the same input gives the same JSON text, whatever the order of the input', () => {
  const f = 'engine/lib/a.mjs', g = 'engine/lib/b.mjs', h = 'x/c.rs';
  const mk = rev => input({ index: { sha: SHA, files: (rev ? [row(h, 500), row(g, 300), row(f, 300), row(ENTRY, 100)] : [row(ENTRY, 100), row(f, 300), row(g, 300), row(h, 500)]) },
    graph: graphOf(rev ? [h, g, f, ENTRY] : [ENTRY, f, g, h], rev ? [[ENTRY, g], [ENTRY, f]] : [[ENTRY, f], [ENTRY, g]]) });
  assert.equal(JSON.stringify(rank(mk(false))), JSON.stringify(rank(mk(false))));
  assert.equal(JSON.stringify(rank(mk(false))), JSON.stringify(rank(mk(true))));
});

test('norn code rank --write stores rank.json atomically; readRank reads it; the tick starts it when an input is newer', async () => {
  const state = mkTmp('meta-rank-'), code = path.join(state, 'code');
  fs.mkdirSync(code, { recursive: true });
  const r = rank(input({ index: { sha: SHA, files: [row(ENTRY, 100), row('a/x.rs', 500)] } }));
  const o = [], e = [];
  const exit = rankCmd(['--write', '--json'], { out: s => o.push(s), err: s => e.push(s), where: f => ({ project: null, state: f.state ?? state }), now: NOW, compute: () => r });
  assert.equal(exit, 0, e.join('\n'));
  assert.deepEqual(await readRank(state), JSON.parse(JSON.stringify(r)));
  assert.equal(await readRank(mkTmp('meta-rank-none-')), null);
  const t = [], lines = [];
  assert.equal(rankCmd([], { out: s => lines.push(s), err: s => e.push(s), where: () => ({ project: null, state }), now: NOW, compute: () => r }), 0);
  assert.match(lines[0], /time: not measured/);
  // the tick: rank.json newer than index.json -> nothing; index.json newer -> started, then not again within 15 minutes
  const p = { file: path.join(state, 'p.json'), root: state }, spawnFn = (exe, args) => { t.push(args); return { pid: 7 }; };
  const at = (f, ms) => fs.utimesSync(path.join(code, f), new Date(ms), new Date(ms));
  fs.writeFileSync(path.join(code, 'index.json'), '{}'); at('rank.json', NOW); at('index.json', NOW - 3600e3);
  assert.equal(tickRank(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW }), null);
  at('index.json', NOW + 3600e3);
  assert.match(tickRank(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW }), /code rank: started pid 7/);
  assert.deepEqual(t[0].slice(1, 4), ['code', 'rank', '--write']);
  assert.equal(tickRank(p, state, { metaCmd: 'norn.mjs', spawnFn, now: NOW + 60e3 }), null, 'started a minute ago');
  assert.equal(t.length, 1);
});

// RM-a-93 S2: the use store joins another home's copied days (useAt's homes): the head line names the computers it was counted on
test('the head line names both computers and the day the copy ends; with no copy it says this computer', () => {
  assert.match(rankHead(rank(input())), /; use of the last 7 days \(runs node 500; counted since \S+; this computer\); time: not measured;/);
  const time = { ok: true, since: day(NOW - 3 * DAY), as_of: new Date(NOW).toISOString(), kinds: {}, files: new Map(), fns: [] };
  assert.match(rankHead(rank(input({ time }))), new RegExp(`; time of the last 7 days \\(counted since ${time.since}\\);`), 'the runs and times are the window\'s, the dates the stores\'');
  const r = rank(input({ use: { ...useOf({}), homes: { b: { to: day(NOW - DAY) } } } }));
  assert.deepEqual(r.measured.use.homes, { b: { to: '2026-12-02' } });
  assert.match(rankHead(r), /; use of the last 7 days \(runs node 500; counted since \S+; 2 computers \(here and home b to 2026-12-02\)\);/);
  assert.doesNotMatch(rankHead(r), /this computer/);
});

test('a shared module past the reach display limit is still browser code, not a delete candidate', () => {
  const root = mkTmp('rank-reach-'), boot = 'boot.mjs', last = 'shared.mjs', server = 'server.mjs';
  fs.writeFileSync(path.join(root, 'index.html'), '<script type="module" src="./boot.mjs"></script>');
  const imports = Array.from({ length: 500 }, (_, i) => `part${i}.mjs`);
  const graph = { root, ...graphOf([ENTRY, server, boot, ...imports, last], [
    ...imports.map(f => [boot, f]), [imports[0], last, 'dynamic'], [ENTRY, last], [ENTRY, server],
  ]) };
  const shown = reach(graph, [boot], { reverse: false });
  assert.equal(shown.rows.length, LIMITS.rows);
  assert.equal(shown.truncated, 1);
  assert.ok(!shown.rows.some(x => x.file === last));
  const browser = browserOf(graph, ['index.html']), index = { sha: SHA, files: [row(last, 300), row(server, 300)] };
  const r = rank(input({ graph, browser, index }));
  assert.deepEqual(of(r, server).readings, ['delete']);
  assert.deepEqual(of(r, last).readings, []);
  assert.match(of(r, last).why, /^browser code;/);
  assert.ok(browser.has(last));
});

// RM-a-95 S3: the page's own counts (the source browser) measure browser code; with no such source it stays "browser code"
test('the rank reads a browser file as measured when the browser source has it', () => {
  const W = 'engine/dash/pages/lanes.mjs', Q = 'engine/dash/cells.mjs', index = { sha: SHA, files: [row(ENTRY, 100), row(W, 400), row(Q, 400)] };
  const bu = fu({ source: 'browser', runs: 40, called_in: 30, loaded_in: 40, calls: 30, step: 4 }), u = useOf({ [W]: bu, [Q]: { ...fu({ called_in: 400, step: 4 }), each: { node: fu({ called_in: 400, step: 4 }), browser: fu({ source: 'browser', runs: 40, loaded_in: 40 }) } } });
  u.sources.browser = { runs: 40, kinds: { page: 40 }, every: {} };
  const r = rank(input({ index, use: u, graph: graphOf([ENTRY, W, Q]), browser: new Set([W, Q]) }));
  assert.deepEqual([of(r, W).use.source, of(r, W).use.step, of(r, W).use.called_in, of(r, W).use.browser], ['browser', 4, 30, true], 'measured by the page'); assert.doesNotMatch(of(r, W).why, /browser/);
  assert.deepEqual([of(r, Q).use.source, of(r, Q).use.step, of(r, Q).use.runs, of(r, Q).use.listed], ['browser', 0, 40, true], 'the browser\'s entry, not the server\'s pick');
  assert.match(of(r, Q).why, /; browser code: the page counts its pages' renders and its actions, not what they call$/);
  assert.ok(!of(r, Q).readings.includes('delete'), 'never ran in the browser is no delete: the page does not count every call');
  const none = useOf({ [W]: fu({ called_in: 0 }) }), r0 = rank(input({ index, use: none, graph: graphOf([ENTRY, W, Q]), browser: new Set([W, Q]) }));
  assert.deepEqual([of(r0, W).use, of(r0, W).why.split('; ')[0], of(r0, Q).why.split('; ')[0]], [null, 'browser code', 'browser code'], 'no browser source: as before');
});
