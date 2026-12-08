// code-heat S8: `norn code time add <file> --source <name>` (engine/lib/codetimeadd.mjs through codetimestore.mjs timeCmd): one
// profile of a project that is not Norn, as one time line of its source. py-spy's raw output (the shape py-spy 0.4.4 wrote here: frames
// `name (<full path>:<line>)`, `<frozen ...>` frames, an empty stack ` 1`), a real `node --cpu-prof` profile (the same numbers as
// compactProfile), Rust folded stacks over a committed repo's code graph (a unique symbol placed, an ambiguous one not), the refusals,
// and a source's shares kept apart from node's. RM-a-95 S1: a browser profile's loopback dashboard URLs placed in the repo files
// dashserved.mjs names, another host's frames other.
// reads: engine/lib/codetimeadd.mjs, engine/lib/codetimestore.mjs, engine/lib/codetime.mjs, engine/lib/codegraph.mjs, engine/lib/dashserved.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { timeDir, compactProfile, handOverTime } from '../engine/lib/codetime.mjs';
import { foldTime, timeAt } from '../engine/lib/codetimestore.mjs';
import { codeCmd } from '../engine/lib/codecli.mjs';
import { collapsedLine } from '../engine/lib/codetimeadd.mjs';

after(cleanTmp);

const NOW = Date.UTC(2026, 11, 3, 12, 7), MIN = 60000;
// the generator on its own line: two functions sampled on one line share the store's entry (codetimestore.mjs addFn)
const MAIN_PY = 'def inner(n):\n    return sum(i * i\n               for i in range(n))\ndef outer():\n    for _ in range(400): inner(20000)\nouter()\n';
const hashOf = t => ({ len: t.length, sha: crypto.createHash('sha1').update(t, 'utf8').digest('hex') });
/** a repo with the given files, and its state; git: committed and its code graph indexed -> { d, repo, state, put(name, text) -> path } */
function setup(files, { git = false } = {}) {
  const d = mkTmp('meta-cta-'), repo = path.join(d, 'repo'), state = path.join(d, 'state');
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  if (git) {
    const g = (...a) => { const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true }); assert.equal(r.status, 0, r.stderr); };
    g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'x');
  }
  return { d, repo, state, put: (n, t) => { const f = path.join(d, n); fs.writeFileSync(f, t); return f; } };
}
let clock = NOW - 50 * MIN;   // each add a minute later: two adds of one process in one ms would name one spool file
const run = (s, ...argv) => { const o = [], e = []; const code = codeCmd(['time', ...argv, '--state', s.state, '--repo', s.repo], { out: x => o.push(x), err: x => e.push(x), where: f => ({ project: null, state: f.state }), now: (clock += MIN) }); return { code, out: o, err: e.join('\n') }; };
const spool = state => { const d = path.join(timeDir(state), 'spool'); return fs.existsSync(d) ? fs.readdirSync(d).map(n => [n, fs.readFileSync(path.join(d, n), 'utf8')]) : []; };
/** py-spy record --format raw --full-filenames: frames as py-spy 0.4.4 wrote them on Windows (the full path, `\`), the line a frame stood on */
const pyspy = root => {
  const p = l => `(${path.join(root, 'game', '__main__.py')}:${l})`, base = `_run_module_as_main (<frozen runpy>:198);_run_code (<frozen runpy>:88);<module> ${p(6)};outer ${p(5)}`;
  return `${base};inner ${p(2)} 10\n${base};inner ${p(2)};inner.<locals>.<genexpr> ${p(3)} 20\n${base} 5\n 1\n`;
};
const fnOf = (t, kind, name) => t.fns.find(e => e.kind === kind && e.name === name);

test('(1) py-spy raw: self and total per function in the store - with --hz 100 in milliseconds, without it in samples (shares, not ms)', () => {
  const s = setup({ 'game/__main__.py': MAIN_PY }), f = s.put('session.txt', pyspy(s.repo));
  const a = run(s, 'add', f, '--source', 'play', '--hz', '100');
  assert.equal(a.code, 0, a.err);
  const b = run(s, 'add', f, '--source', 'play');
  assert.equal(b.code, 0, b.err);
  const sp = spool(s.state);
  assert.equal(sp.length, 2, 'each add its own spool file');
  for (const [n, t] of sp) {
    assert.match(n, /^\d{8}-\d{4}-add-\d+-\d+\.jsonl$/);
    const L = JSON.parse(t);
    assert.deepEqual([L.v, L.src, L.kind, L.cmd, L.counted, L.w], [1, 'play', 'file', 'add', false, 1]);
    assert.deepEqual(L.files['game/__main__.py'].len, hashOf(MAIN_PY).len);
    assert.ok(!t.includes('frozen') && !t.includes(s.d.replace(/\\/g, '\\\\')), 'no path outside the repo, no absolute path');
  }
  foldTime({ state: s.state, repo: s.repo, now: NOW });
  const t = timeAt({ state: s.state, now: NOW });
  assert.equal(t.ok, true, t.why);
  const ms = t.kinds['file:play'], sm = t.kinds['file:play:samples'];
  assert.equal(ms.unit, 'us'); assert.equal(ms.interval_us, 10000);
  assert.equal(sm.unit, 'samples'); assert.equal(sm.interval_us, null);
  assert.deepEqual([ms.wall_us, ms.own_us, ms.other_us], [360000, 350000, 10000], '36 samples at 10 ms: 35 under the repo, the empty stack is other');
  assert.deepEqual([sm.wall_us, sm.own_us, sm.other_us], [36, 35, 1]);
  const inner = fnOf(t, 'file:play', 'inner'), outer = fnOf(t, 'file:play', 'outer');
  assert.deepEqual([inner.file, inner.line, inner.self_us, inner.total_us], ['game/__main__.py', 2, 100000, 300000]);
  assert.deepEqual([outer.file, outer.line, outer.self_us, outer.total_us], ['game/__main__.py', 5, 50000, 350000]);
  const innerS = fnOf(t, 'file:play:samples', 'inner');
  assert.deepEqual([innerS.self_us, innerS.total_us], [10, 30]);
  assert.equal(innerS.share, inner.share); assert.equal(inner.share, 10 / 36);
  const txt = run(s);
  assert.equal(txt.code, 0, txt.err);
  const rows = txt.out.join('\n');
  assert.match(rows, /10 samples self .* game\/__main__\.py:2 inner/, 'a samples kind reads in samples');
  assert.match(rows, /100\.0 ms self .* game\/__main__\.py:2 inner/);
  assert.match(txt.out[0], /file:play:samples: 1 profile, busy 36 samples \(no sampling rate given: shares only\)/);
  // py-spy's own run here put inner and its generator on one line: the line's time is one entry, the two functions' self added
  const one = collapsedLine([{ frames: ['inner (a.py:2)'], n: 3 }, { frames: ['inner (a.py:2)', 'g (a.py:2)'], n: 4 }], { us: 1, under: p => p, place: () => null, content: () => ({}) });
  assert.deepEqual(one.files['a.py'].l, [[2, 7]]);
});

test('(2) a node --cpu-prof profile gives the numbers compactProfile gives on it', () => {
  const SPIN = 'function spin(n) { let x = 0; for (let i = 0; i < n; i++) x += Math.sqrt(i); return x; }\nconst t = Date.now(); while (Date.now() - t < 150) spin(1e5);\n';
  const s = setup({ 'game.js': SPIN }), prof = path.join(s.d, 'prof');
  const r = spawnSync(process.execPath, ['--cpu-prof', '--cpu-prof-dir', prof, 'game.js'], { cwd: fs.realpathSync.native(s.repo), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const file = path.join(prof, fs.readdirSync(prof)[0]), want = compactProfile(JSON.parse(fs.readFileSync(file, 'utf8')), pathToFileURL(fs.realpathSync.native(s.repo)).href, () => hashOf(SPIN))   // node names the file by its real path;
  const a = run(s, 'add', file, '--source', 'js session', '--json');
  assert.equal(a.code, 0, a.err);
  const L = JSON.parse(spool(s.state)[0][1]);
  for (const k of ['wall_us', 'idle_us', 'gc_us', 'program_us', 'other_us', 'own_us', 'rest_us']) assert.equal(L[k], want[k], k);
  assert.deepEqual(L.files, want.files);
  assert.equal(L.unit, 'us');
  assert.ok(L.files['game.js'].f.some(([n]) => n === 'spin'));
  assert.equal(run(s, 'add', file, '--source', 'js session', '--hz', '100').code, 2, 'a V8 profile carries its own times');
});

test('(3) Rust folded stacks: a symbol the graph defines once is placed in its file; an ambiguous one and one with no definition are not placed', () => {
  const MAIN = 'mod a;\nmod b;\n\nfn main() {\n    step();\n}\n\nfn step() {\n    a::update();\n    b::update();\n}\n';
  const s = setup({ 'Cargo.toml': '[package]\nname = "game"\nversion = "0.1.0"\nedition = "2021"\n', 'src/main.rs': MAIN, 'src/a.rs': 'pub fn update() {}\n', 'src/b.rs': 'pub fn update() {}\n' }, { git: true });
  const f = s.put('session.folded', 'game;main;game::main;game::step 30\ngame;main;game::main;game::step;game::a::update 20\ngame;main;game::main;game::step;core::fmt::write 5\n');
  const a = run(s, 'add', f, '--source', 'rust play', '--hz', '1000');
  assert.equal(a.code, 0, a.err);
  const L = JSON.parse(spool(s.state)[0][1]);
  assert.deepEqual(L.files['src/main.rs'].f.map(r => r.slice(0, 2)).sort(), [['main', 4], ['step', 8]], 'unique names placed at their definition');
  assert.deepEqual(Object.keys(L.files), ['src/main.rs']);
  const un = Object.fromEntries(L.unplaced.map(([n, self, total]) => [n, [self, total]]));
  assert.deepEqual(un['game::a::update'], [20000, 20000], 'update: two definitions, not placed');
  assert.deepEqual(un['core::fmt::write'], [5000, 5000], 'no definition: not placed');
  assert.equal(L.unplaced_us, 25000);
  foldTime({ state: s.state, repo: s.repo, now: NOW });
  const t = timeAt({ state: s.state, now: NOW });
  assert.deepEqual([fnOf(t, 'file:rust play', 'step').self_us, fnOf(t, 'file:rust play', 'step').total_us], [30000, 55000]);
  assert.ok(t.unplaced.some(u => u.kind === 'file:rust play' && u.name === 'game::a::update' && u.self_us === 20000));
  const txt = run(s).out.join('\n');
  assert.match(txt, /not placed in a file/);
  assert.match(txt, /game::a::update/);
});

test('(4) refused with exit 2 and nothing written: a bad name, node, an empty file, neither format, no frame under the repo', () => {
  const s = setup({ 'game/__main__.py': MAIN_PY }), good = s.put('good.txt', pyspy(s.repo));
  const cases = [['add', good, '--source', 'Play'], ['add', good, '--source', 'node'], ['add', good], ['add', good, '--source', 'a/b'],
    ['add', s.put('empty.txt', ''), '--source', 'play'], ['add', s.put('words.txt', 'hello world\nnothing here\n'), '--source', 'play'],
    ['add', s.put('elsewhere.txt', pyspy(path.join(s.d, 'other'))), '--source', 'play'],
    ['add', s.put('v8.cpuprofile', JSON.stringify({ nodes: [{ id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1, columnNumber: -1, scriptId: '0' } }], samples: [1], timeDeltas: [5], startTime: 0, endTime: 5 })), '--source', 'play'],
    ['add', good, '--source', 'play', '--hz', '0'], ['add', path.join(s.d, 'missing.txt'), '--source', 'play']];
  for (const c of cases) { const r = run(s, ...c); assert.equal(r.code, 2, `${c.join(' ')}: ${r.err}`); }
  assert.deepEqual(spool(s.state), [], 'nothing written');
  assert.equal(run(s, 'add', good, '--source', 'play 2_x-y').code, 0, 'the name\'s own characters');
});

test('(5) a source\'s shares never mix with node\'s: each over its own busy time', () => {
  const s = setup({ 'game/__main__.py': MAIN_PY, 'lib/x.mjs': 'export function a() {}\n' }), f = s.put('session.txt', pyspy(s.repo));
  handOverTime(s.state, { v: 1, src: 'node', kind: 'dash', cmd: 'dash', at: NOW - 40 * MIN, w: 1, interval_us: 10000, counted: true, wall_us: 1000000, idle_us: 600000, gc_us: 0, program_us: 0, other_us: 300000, own_us: 100000, rest_us: 0,
    files: { 'lib/x.mjs': { ...hashOf('export function a() {}\n'), f: [['a', 1, 100000, 100000]], l: [[1, 100000]] } } });
  assert.equal(run(s, 'add', f, '--source', 'play', '--hz', '100').code, 0);
  foldTime({ state: s.state, repo: s.repo, now: NOW });
  const t = timeAt({ state: s.state, now: NOW });
  assert.deepEqual(Object.keys(t.kinds).sort(), ['dash', 'file:play']);
  assert.equal(t.kinds.dash.busy_us, 400000, 'node\'s busy time holds none of the source\'s');
  assert.equal(fnOf(t, 'dash', 'a').share, 100000 / 400000);
  assert.equal(fnOf(t, 'file:play', 'inner').share, 100000 / 360000);
});

// RM-a-95 S1: a browser profile (DevTools > Performance > save, Profiler.stop) names its scripts by the dashboard's URLs: a loopback URL
// is the repo file engine/lib/dashserved.mjs servedFile names; any other host, or a URL the dashboard serves no file for, is other
const DASH = { 'engine/dash/ui.mjs': 'export function boot() {}\n', 'engine/dash/pages/lanes.mjs': 'export function lanesPage() {}\n', 'engine/lib/nid.mjs': 'export const NID = 1;\n', 'engine/dash/server.mjs': '// served to no browser\n' };
const browserProf = urls => {
  const cf = (functionName, url, lineNumber = 0) => ({ functionName, url, lineNumber, columnNumber: 0, scriptId: String(lineNumber) });
  const tops = urls.map(([name, url], i) => ({ id: 10 + i, callFrame: cf(name, url, i + 1) }));
  return JSON.stringify({ nodes: [{ id: 1, callFrame: cf('(root)', '', -1), children: [2, ...tops.map(n => n.id)] }, { id: 2, callFrame: cf('(idle)', '', -1) }, ...tops],
    samples: [2, ...tops.flatMap(n => [n.id, n.id])], timeDeltas: [1000, ...tops.flatMap(() => [500, 500])], startTime: 0, endTime: 1000 + tops.length * 1000 });
};

test('(6) a browser .cpuprofile whose frames are loopback dashboard URLs is placed in engine/dash files (and engine/lib/nid.mjs)', () => {
  const s = setup(DASH), f = s.put('dash.cpuprofile', browserProf([['boot', 'http://127.0.0.1:4317/ui.mjs'], ['lanesPage', 'http://localhost:4317/pages/lanes.mjs?v=2'], ['NID', 'http://[::1]:4317/lib/nid.mjs']]));
  const a = run(s, 'add', f, '--source', 'browser');
  assert.equal(a.code, 0, a.err);
  const L = JSON.parse(spool(s.state)[0][1]);
  assert.deepEqual(Object.keys(L.files).sort(), ['engine/dash/pages/lanes.mjs', 'engine/dash/ui.mjs', 'engine/lib/nid.mjs']);
  assert.deepEqual(L.files['engine/dash/ui.mjs'].f.map(x => x[0]), ['boot']);
  assert.equal(L.files['engine/dash/ui.mjs'].len, hashOf(DASH['engine/dash/ui.mjs']).len, 'the file\'s own content');
  assert.equal(L.own_us, 3000); assert.equal(L.other_us, 0);
});

test('(7) a frame of another host, or a loopback URL the dashboard serves no file for, stays other', () => {
  const s = setup(DASH), f = s.put('mixed.cpuprofile', browserProf([['boot', 'http://127.0.0.1:4317/ui.mjs'], ['cdn', 'https://cdn.example.com/ui.mjs'], ['lan', 'http://192.168.1.5:4317/ui.mjs'],
    ['srv', 'http://127.0.0.1:4317/server.mjs'], ['up', 'http://127.0.0.1:4317/../engine/dash/server.mjs']]));
  const a = run(s, 'add', f, '--source', 'browser');
  assert.equal(a.code, 0, a.err);
  const L = JSON.parse(spool(s.state)[0][1]);
  assert.deepEqual(Object.keys(L.files), ['engine/dash/ui.mjs']);
  assert.deepEqual(L.files['engine/dash/ui.mjs'].f.map(x => x[0]), ['boot']);
  assert.equal(L.own_us, 1000); assert.equal(L.other_us, 4000);
  const only = s.put('away.cpuprofile', browserProf([['cdn', 'https://cdn.example.com/ui.mjs']]));
  assert.equal(run(s, 'add', only, '--source', 'browser').code, 2, 'no frame under the repo: refused');
});
