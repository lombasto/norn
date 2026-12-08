// RM-a-92 code-use S2: `norn code use [<file>] | fold` (engine/lib/codeusecli.mjs through codecli.mjs codeCmd) and the tick's
// tickUse. Two real `norn code use fold` processes started together count every run once (over the same slots, and over different
// slots of one day); the text form's first line says what the numbers are and names what was skipped; no store is exit 3.
// S9: `norn code use add` turns an LCOV file into one run of its source (its own spool file); bad input is refused with nothing written.
// reads: engine/lib/codeusecli.mjs, engine/lib/codeusestore.mjs, engine/lib/codemapgraph.mjs, engine/lib/codeuselcov.mjs, engine/lib/rustbin.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { slotFile, useDir } from '../engine/lib/codeuse.mjs';
import { useAt, useFile, USE_STORE } from '../engine/lib/codeusestore.mjs';
import { mapRedrawDue, useCmd } from '../engine/lib/codeusecli.mjs';
import { codeCmd, tickUse } from '../engine/lib/codecli.mjs';

after(cleanTmp);

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs'), MIN = 60000;
const B = 'export function hot(x) {\n  return x;\n}\n';
function setup() {
  const d = mkTmp('cuc-'), repo = path.join(d, 'repo'), state = path.join(d, 'state');
  fs.mkdirSync(path.join(repo, 'lib'), { recursive: true }); fs.writeFileSync(path.join(repo, 'lib/b.mjs'), B);
  return { repo, state };
}
const line = (at, o = {}) => ({ v: 1, src: 'node', kind: 'cli', cmd: 'help', entry: null, at, w: 1, unit: 'offset', files: { 'lib/b.mjs': { len: B.length, sha: 'x', f: [['hot', 7, 2]] } }, ...o });
const spool = (state, lines) => { const f = slotFile(state, lines[0].at); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l) + '\n')).join('')); return f; };
const run = (argv, { state, repo }, now) => { const o = [], e = []; const code = codeCmd(['use', ...argv, '--state', state, '--repo', repo], { out: s => o.push(s), err: s => e.push(s), where: f => ({ project: null, state: f.state }), now }); return { code, out: o, err: e }; };
const fold = ({ state, repo }) => new Promise(res => { const c = spawn(process.execPath, [NORN, 'code', 'use', 'fold', '--json', '--state', state, '--repo', repo], { windowsHide: true }); let o = ''; c.stdout.on('data', d => { o += d; }); c.on('close', code => res({ code, out: o })); });

test('two norn code use fold processes started together over the same slots: every run counted once', async () => {
  const s = setup(), t0 = Date.now() - 3 * 3600e3;
  for (let k = 0; k < 4; k++) spool(s.state, Array.from({ length: 25 }, (_, i) => line(t0 + k * 15 * MIN + i, { w: 1 + (i % 2) })));
  const rs = await Promise.all([fold(s), fold(s)]);
  for (const r of rs) assert.equal(r.code, 0, r.out);
  const folded = rs.map(r => JSON.parse(r.out));
  assert.equal(folded[0].runs + folded[1].runs, 4 * (13 + 12 * 2));
  assert.equal(folded[0].slots + folded[1].slots, 4);
  const u = useAt({ state: s.state });
  assert.equal(u.sources.node.runs, 148); assert.equal(u.files.get('lib/b.mjs').called_in, 148);
});

test('two folds started together holding different slots of one day: the day holds both', async () => {
  const s = setup(), day = new Date(Date.now() - 2 * 3600e3), at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, 5);
  spool(s.state, [line(at, { w: 3 })]); spool(s.state, [line(at + 30 * MIN, { w: 5 })]);
  const rs = await Promise.all([fold(s), fold(s)]);
  for (const r of rs) assert.equal(r.code, 0, r.out);
  const D = JSON.parse(fs.readFileSync(path.join(useDir(s.state), 'days', new Date(at).toISOString().slice(0, 10) + '.json'), 'utf8'));
  assert.equal(D.slots.length, 2); assert.equal(D.sources.node.runs, 8); assert.equal(D.files.node['lib/b.mjs'].called, 8);
});

test('norn code use: the first line says what the numbers are and what was skipped; the steps; a file; --json; no store is 3', () => {
  const s = setup(), now = Date.UTC(2026, 11, 1, 12, 0);
  const none = run([], s, now);
  assert.equal(none.code, 3); assert.match(none.err.join('\n'), /no code use store/);
  spool(s.state, [line(now - 60 * MIN, { w: 4 }), line(now - 60 * MIN, { v: 2 }), '{"v":1,"src":"no']);
  const f = run(['fold'], s, now);
  assert.equal(f.code, 0); assert.match(f.out[0], /1 slots, 4 runs; skipped 1 of another version, 1 torn, 1 of another content/);
  const r = run([], s, now), head = r.out[0];
  assert.equal(r.code, 0);
  for (const re of [/this computer/, /last 7 days \(2026-11-25 to 2026-12-01\)/, /node 4 runs \(cli 4\)/, /counted since 2026-12-01/, /as of 2026-12-01T12:00:00/, /taken: cli one run in 4, blocks off/, /1 of another version, 1 torn, 1 of another content/]) assert.match(head, re);
  assert.deepEqual(r.out.slice(1).map(l => l.trim().replace(/\s+/g, ' ')), ['over 50 % 1 files', '10 to 50 % 0 files', '1 to 10 % 0 files', 'under 1 % 0 files', 'never ran 0 files']);
  const one = run(['lib/b.mjs'], s, now);
  assert.match(one.out[1], /^lib\/b\.mjs: over 50 % - called in 4 of 4 node runs \(100 %\), loaded in 4, 8 calls; functions: \? \(no code graph\); last call today/);
  assert.match(one.out.join('\n'), /commands: help 4/);
  const j = JSON.parse(run(['--json'], s, now).out[0]);
  assert.deepEqual([j.ok, j.files['lib/b.mjs'].called_in, j.skipped.torn], [true, 4, 1]);
  assert.equal(run(['a', 'b'], s, now).code, 2);
});

test('tickUse starts one fold when a slot is foldable, and none again inside 15 minutes', () => {
  const s = setup(), now = Date.now(), started = [], spawnFn = (exe, args) => { started.push(args); return { pid: 7 }; }, p = { file: 'p.json', root: s.repo };
  assert.equal(tickUse(p, s.state, { metaCmd: NORN, spawnFn, now }), null, 'nothing to fold');
  spool(s.state, [line(now - 60 * MIN)]);
  assert.equal(tickUse(p, s.state, { metaCmd: NORN, spawnFn, now }), 'code use fold: started pid 7');
  assert.deepEqual(started[0].slice(1, 4), ['code', 'use', 'fold']);
  assert.equal(tickUse(p, s.state, { metaCmd: NORN, spawnFn, now: now + 14 * MIN }), null);
  assert.equal(started.length, 1);
  assert.ok(tickUse(p, s.state, { metaCmd: NORN, spawnFn, now: now + 16 * MIN }));
});

test('the fold redraws the map when it folded a run and the drawn page\'s use.as_of is 15 minutes old or more', () => {
  const now = Date.UTC(2026, 11, 1, 12, 0), drawn = min => ({ sha: 'abc', use: { as_of: new Date(now - min * MIN).toISOString(), runs: 3, since: '2026-11-30' } });
  assert.equal(USE_STORE.redraw_min, 15);
  assert.equal(mapRedrawDue({ runs: 1, map: drawn(16), now }), true, 'one run, drawn 16 minutes ago');
  assert.equal(mapRedrawDue({ runs: 1, map: drawn(5), now }), false, 'drawn 5 minutes ago');
  assert.equal(mapRedrawDue({ runs: 0, map: drawn(16), now }), false, 'a fold of no run');
  assert.equal(mapRedrawDue({ runs: 1, map: { sha: 'abc', use: null }, now }), true, 'a page drawn with no store yet');
  // through the verb: due -> the fold tries the redraw (no code graph here: the drawn page is kept, the reason said); not due -> no try
  for (const [min, tried] of [[16, true], [5, false]]) {
    const s = setup(), mj = path.join(s.state, 'code', 'graphmap', 'map.json');
    fs.mkdirSync(path.dirname(mj), { recursive: true }); fs.writeFileSync(mj, JSON.stringify({ at: 'x', ...drawn(min), na: null }));
    spool(s.state, [line(now - 60 * MIN)]);
    const r = run(['fold', '--json'], s, now), j = JSON.parse(r.out[0]);
    assert.equal(r.code, 0); assert.equal(j.runs, 1);
    if (tried) { assert.equal(j.map.drawn, false); assert.ok(j.map.why); } else assert.equal(j.map, null);
    assert.deepEqual(JSON.parse(fs.readFileSync(mj, 'utf8')).use, drawn(min).use, 'a page that cannot be redrawn stays as drawn');
  }
});

// RM-a-92 code-use S9: `norn code use add <file> --source <name>`: one LCOV file is one run of its source, written as its own spool file
const PY = { 'game/play.py': 'import menu\n\ndef move(p):\n    p.x += 1\n    return p\n', 'game/menu.py': 'def open_menu():\n    pass\n', 'game/idle.py': 'x = 1\n' };
const LCOV = path.join(import.meta.dirname, 'fixtures', 'codeuse', 'lcov');
function setupGame() {
  const s = setup(), d = path.dirname(s.repo);
  for (const [p, t] of Object.entries(PY)) { fs.mkdirSync(path.join(s.repo, path.dirname(p)), { recursive: true }); fs.writeFileSync(path.join(s.repo, p), t); }
  return { ...s, lcov: (name, text) => { const f = path.join(d, name); fs.writeFileSync(f, text); return f; } };
}
const spoolNow = state => { const d = path.join(useDir(state), 'spool'); return fs.existsSync(d) ? fs.readdirSync(d).sort().map(n => [n, fs.readFileSync(path.join(d, n), 'utf8')]) : []; };
const hit = n => `SF:game/play.py\nFN:3,move\nFNDA:${n},move\nDA:3,${n}\nDA:4,${n}\nDA:5,${n}\nend_of_record\nSF:game/menu.py\nFN:1,open_menu\nFNDA:0,open_menu\nDA:1,0\nDA:2,0\nend_of_record\n`;

test('norn code use add: one file is one run of its source; a file hit in one of two runs is called in 1 of 2; node\'s runs unchanged; no hit reads never ran', async () => {
  const s = setupGame(), now = Date.UTC(2026, 11, 1, 12, 0);
  spool(s.state, [line(now - 60 * MIN, { w: 3 })]);
  const a = run(['add', s.lcov('a.info', hit(2)), '--source', 'play session'], s, now - 50 * MIN);
  assert.equal(a.code, 0, a.err.join('\n'));
  assert.match(a.out.join('\n'), /play session/); assert.match(a.out.join('\n'), /2 files/); assert.match(a.out.join('\n'), /norn code use fold/);
  const b = run(['add', s.lcov('b.info', hit(0)), '--source', 'play session', '--json'], s, now - 40 * MIN);
  assert.equal(b.code, 0, b.err.join('\n'));
  const j = JSON.parse(b.out[0]);
  assert.deepEqual([j.src, j.files, j.fns, j.outside], ['play session', 2, 2, []]);
  const sp = spoolNow(s.state).filter(([n]) => /-add-/.test(n));
  assert.equal(sp.length, 2, 'each add its own spool file');
  for (const [, t] of sp) { const L = JSON.parse(t); assert.deepEqual(Object.keys(L), ['v', 'src', 'kind', 'cmd', 'entry', 'at', 'w', 'unit', 'files']); assert.deepEqual([L.v, L.kind, L.cmd, L.entry, L.w, L.unit], [1, 'file', 'add', null, 1, 'line']); }
  assert.equal(run(['fold'], s, now).code, 0);
  const u = useAt({ state: s.state, now });
  assert.equal(u.sources['play session'].runs, 2); assert.deepEqual(u.sources['play session'].kinds, { file: 2 });
  assert.equal(u.sources.node.runs, 3); assert.equal(u.files.get('lib/b.mjs').runs, 3); assert.equal(u.files.get('lib/b.mjs').called_in, 3);
  const p = u.files.get('game/play.py'), m = u.files.get('game/menu.py');
  assert.deepEqual([p.source, p.runs, p.called_in, p.loaded_in], ['play session', 2, 1, 2]);
  assert.deepEqual([m.source, m.called_in, m.step], ['play session', 0, 0], 'measured and never ran: step 0');
  assert.equal(u.files.has('game/idle.py'), false, 'a file no source named stays absent');
  const fl = await useFile({ state: s.state, repo: s.repo, file: 'game/play.py', now });
  assert.equal(fl.measured, true); assert.equal(fl.stale, false);
  assert.deepEqual(fl.lines, [[3, 5, 2]]);
  const fm = await useFile({ state: s.state, repo: s.repo, file: 'game/menu.py', now });
  assert.deepEqual([fm.measured, fm.lines], [true, [[1, 2, 0]]], 'a measured line that did not run: count 0');
  assert.equal((await useFile({ state: s.state, repo: s.repo, file: 'game/idle.py', now })).measured, false);
});

test('norn code use add refuses with exit 2 and writes nothing: a bad name, node, no SF, every path outside, a number of runs, no source', () => {
  const s = setupGame(), now = Date.UTC(2026, 11, 1, 12, 0), good = s.lcov('g.info', hit(1));
  const before = spoolNow(s.state);
  const cases = [
    ['add', good, '--source', 'Play'], ['add', good, '--source', '-x'], ['add', good, '--source', 'a'.repeat(41)], ['add', good, '--source', 'a/b'],
    ['add', good, '--source', 'node'], ['add', good],
    ['add', s.lcov('none.info', 'TN:x\nDA:1,1\nend_of_record\n'), '--source', 'play'],
    ['add', s.lcov('out.info', 'SF:/elsewhere/x.py\nDA:1,1\nend_of_record\nSF:../y.py\nDA:1,1\nend_of_record\n'), '--source', 'play'],
    ['add', good, '--source', 'play', '--runs', '3'], ['add', good, '--source', 'play', '--w', '3'],
    ['add', path.join(path.dirname(s.repo), 'missing.info'), '--source', 'play'], ['add', '--source', 'play'], ['--source', 'play'],
  ];
  for (const c of cases) { const r = run(c, s, now); assert.equal(r.code, 2, `${c.join(' ')}: ${r.out.join('\n')}`); assert.ok(r.err.length, c.join(' ')); }
  assert.deepEqual(spoolNow(s.state), before, 'the spool unchanged');
  assert.equal(run(['add', good, '--source', 'play 2_x-y'], s, now).code, 0, 'the name\'s own characters');
});

test('norn code use add keeps paths, names and counts only: no test name, no checksum', () => {
  const s = setupGame(), now = Date.UTC(2026, 11, 1, 12, 0);
  const r = run(['add', path.join(LCOV, 'python.info'), '--source', 'py tests'], s, now);
  assert.equal(r.code, 0, r.err.join('\n'));
  const [[, t]] = spoolNow(s.state);
  assert.doesNotMatch(t, /play_session_secret|gG9DiAv0rX0OnURWaHTeaw|ZmFrZWNo|bWVudWNo|jump to line|TN|BRDA|"LF|"LH/);
  assert.deepEqual(JSON.parse(t).files['game/menu.py'], { f: [['open_menu', 1, 0]], b: [[1, 1, 0], [2, 2, 0]] });
});

test('a hand-over of 5 MB is written as one whole file and folds', () => {
  const s = setupGame(), now = Date.UTC(2026, 11, 1, 12, 0), n = 350000;
  const parts = ['SF:game/play.py\nFN:3,move\nFNDA:1,move\n'];
  for (let i = 1; i <= n; i++) parts.push(`DA:${i},${i % 3}\n`);
  parts.push('end_of_record\n');
  const r = run(['add', s.lcov('big.info', parts.join('')), '--source', 'big'], s, now - 30 * MIN);
  assert.equal(r.code, 0, r.err.join('\n'));
  const d = path.join(useDir(s.state), 'spool'), names = fs.readdirSync(d);
  assert.equal(names.length, 1, 'one file, no temp left');
  const t = fs.readFileSync(path.join(d, names[0]), 'utf8');
  assert.ok(t.length > 5 * 1024 * 1024, `${t.length} bytes`); assert.equal(t.indexOf('\n'), t.length - 1, 'one whole line');
  assert.equal(JSON.parse(t).files['game/play.py'].b.length, n);
  const f = JSON.parse(run(['fold', '--json'], s, now).out[0]);
  assert.deepEqual([f.slots, f.runs], [1, 1]);
  assert.equal(useAt({ state: s.state, now }).files.get('game/play.py').called_in, 1);
});

// RM-a-93 S2: the use joined from another home's copied days (codeusestore.mjs homeWindow): the first line stops saying "this computer"
test('the first line names both computers and the day the copy ends; with no copy it says this computer', () => {
  const s = setup(), there = setup(), now = Date.UTC(2026, 11, 1, 12, 0);
  spool(s.state, [line(now - 60 * MIN)]); run(['fold'], s, now);
  assert.match(run([], s, now).out[0], /^code use on this computer, the last 7 days \(2026-11-25 to 2026-12-01\): node 1 runs/);
  spool(there.state, [line(now - 25 * 60 * MIN, { w: 2 })]); run(['fold'], there, now);
  fs.cpSync(path.join(useDir(there.state), 'days'), path.join(s.state, 'homes', 'b', 'code', 'use', 'days'), { recursive: true });
  const head = run([], s, now).out[0];
  assert.match(head, /^code use on 2 computers \(here and home b to 2026-11-30\), the last 7 days \(2026-11-25 to 2026-12-01\): node 3 runs/);
  assert.doesNotMatch(head, /this computer/);
});

// RM-a-95 S4: `norn code use rust export <part>`: the profiles a part's cov variant wrote under <state>/code/use/rust/<part>/ (named
// <source sha12>-<pid>.profraw) merged by llvm-profdata, exported as LCOV by llvm-cov against that variant, handed over as source rust.
// A fake toolchain (rustc's sysroot with the two tools, a run that answers for them) and a temp store: no cargo, no LLVM.
const RS = { 'engine/code-rs/src/main.rs': 'fn main() {\n    go();\n}\n', 'engine/code-rs/src/graph.rs': 'pub fn go() {}\npub fn idle() {}\n' };
const SHA = 'abcdef012345', CEXE = process.platform === 'win32' ? '.exe' : '';
function setupRust({ tools = true } = {}) {
  const s = setup(), d = path.dirname(s.repo), sys = path.join(d, 'sysroot'), bin = path.join(sys, 'lib', 'rustlib', 'x86_64-unknown-linux-gnu', 'bin'), store = path.join(d, 'store');
  for (const [p, t] of Object.entries(RS)) { fs.mkdirSync(path.join(s.repo, path.dirname(p)), { recursive: true }); fs.writeFileSync(path.join(s.repo, p), t); }
  fs.mkdirSync(bin, { recursive: true }); if (tools) for (const n of ['llvm-profdata', 'llvm-cov']) fs.writeFileSync(path.join(bin, n + CEXE), '');
  const exe = path.join(store, 'bin', `norn-code-${SHA}-cov${CEXE}`); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, '');
  const prof = path.join(s.state, 'code', 'use', 'rust', 'code'); fs.mkdirSync(prof, { recursive: true });
  for (const n of [`${SHA}-101.profraw`, `${SHA}-202.profraw`]) fs.writeFileSync(path.join(prof, n), n);
  return { ...s, sys, store, exe, prof };
}
// the LCOV llvm-cov exports: the crate under the folder it was built in (another checkout), a registry crate and std outside the repo
const BUILT = 'C:\\elsewhere\\wt\\lane\\engine\\code-rs';
const RUST_LCOV = `SF:${BUILT}\\src\\main.rs\nFN:1,_RNvCs1_9norn_code4main\nFNDA:2,_RNvCs1_9norn_code4main\nDA:1,2\nDA:2,2\nend_of_record\n`
  + `SF:${BUILT}\\src\\graph.rs\nFN:1,_RNvCs1_5graph2go\nFN:2,_RNvCs1_5graph4idle\nFNDA:2,_RNvCs1_5graph2go\nFNDA:0,_RNvCs1_5graph4idle\nDA:1,2\nDA:2,0\nend_of_record\n`
  + 'SF:D:\\cargo-home\\registry\\src\\index.crates.io-1\\serde-1.0\\src\\lib.rs\nDA:1,5\nend_of_record\n'
  + 'SF:/rustc/0123abcd/library/std/src/rt.rs\nDA:1,1\nend_of_record\n';
const fakeLlvm = (s, calls, { cov = () => ({ status: 0, stdout: RUST_LCOV, stderr: '' }) } = {}) => (c, a, o) => {
  calls.push({ c: path.basename(c).replace(/\.exe$/, ''), a, o });
  if (c === 'rustc') return { status: 0, stdout: s.sys + '\n', stderr: '' };
  if (/llvm-profdata/.test(c)) { fs.writeFileSync(a[a.indexOf('-o') + 1], 'merged'); return { status: 0, stdout: '', stderr: '' }; }
  return cov(a);
};
const runRust = (argv, s, o) => { const out = [], e = []; const code = useCmd(['rust', ...argv, '--state', s.state, '--repo', s.repo], { out: x => out.push(x), err: x => e.push(x), where: f => ({ project: null, state: f.state }), now: o.now, run: o.run, rust: { store: s.store } }); return { code, out, err: e }; };

test('norn code use rust export <part> merges the profiles under <state>/code/use/rust/<part>/, exports LCOV and hands it over as source rust', () => {
  const s = setupRust(), now = Date.UTC(2026, 11, 1, 12, 0), calls = [];
  const r = runRust(['export', 'code', '--json'], s, { now: now - 30 * MIN, run: fakeLlvm(s, calls) });
  assert.equal(r.code, 0, r.err.join('\n'));
  assert.deepEqual(calls.map(x => x.c), ['rustc', 'llvm-profdata', 'llvm-cov']);
  assert.ok(calls.every(x => x.o.windowsHide === true), 'every spawn windowsHide');
  const [merge, exp] = calls.slice(1), out = merge.a[merge.a.indexOf('-o') + 1];
  assert.deepEqual(merge.a.filter(a => a.endsWith('.profraw')).map(a => path.basename(a)).sort(), [`${SHA}-101.profraw`, `${SHA}-202.profraw`]);
  assert.equal(merge.a[0], 'merge'); assert.ok(merge.a.includes('-sparse'));
  assert.deepEqual(exp.a, ['export', '-format=lcov', `-instr-profile=${out}`, s.exe], 'exported against the cov variant the profiles name');
  const j = JSON.parse(r.out[0]);
  assert.deepEqual([j.src, j.part, j.profiles, j.files, j.fns], ['rust', 'code', 2, 2, 3]);
  const sp = spoolNow(s.state);
  assert.equal(sp.length, 1);
  const L = JSON.parse(sp[0][1]);
  assert.deepEqual([L.src, L.kind, L.cmd, L.unit, L.w], ['rust', 'file', 'rust export', 'line', 1]);
  assert.deepEqual(L.files['engine/code-rs/src/graph.rs'], { f: [['_RNvCs1_5graph2go', 1, 2], ['_RNvCs1_5graph4idle', 2, 0]], b: [[1, 1, 2], [2, 2, 0]] });
  assert.equal(run(['fold'], s, now).code, 0);
  const u = useAt({ state: s.state, now });
  assert.equal(u.sources.rust.runs, 1); assert.equal(u.files.get('engine/code-rs/src/main.rs').called_in, 1);
});

test('norn code use rust export: the profiles it took are removed, a failed export keeps them', () => {
  const s = setupRust(), now = Date.UTC(2026, 11, 1, 12, 0), names = () => fs.readdirSync(s.prof).sort();
  const before = names();
  const bad = runRust(['export', 'code'], s, { now, run: fakeLlvm(s, [], { cov: () => ({ status: 1, stdout: '', stderr: 'error: malformed instrumentation profile data\n' }) }) });
  assert.equal(bad.code, 2); assert.match(bad.err.join('\n'), /llvm-cov export.*exit 1: error: malformed instrumentation profile data/);
  assert.deepEqual(names(), before, 'every profile back under its own name, no merge file left');
  assert.deepEqual(spoolNow(s.state), [], 'nothing handed over');
  const none = runRust(['export', 'code'], s, { now, run: fakeLlvm(s, [], { cov: () => ({ status: 0, stdout: 'SF:/elsewhere/x.rs\nDA:1,1\nend_of_record\n', stderr: '' }) }) });
  assert.equal(none.code, 2); assert.deepEqual(names(), before, 'no file in the repo: kept');
  fs.writeFileSync(path.join(s.prof, 'default.profraw'), 'x'); fs.writeFileSync(path.join(s.prof, `${'f'.repeat(12)}-7.profraw`), 'x');
  const ok = runRust(['export', 'code'], s, { now, run: fakeLlvm(s, []) });
  assert.equal(ok.code, 0, ok.err.join('\n'));
  assert.deepEqual(names(), ['default.profraw', `${'f'.repeat(12)}-7.profraw`], 'the two it took removed; one with no source hash and one whose variant is gone stay');
  assert.match(ok.out.join('\n'), /left: default\.profraw \(no source hash in its name\), ffffffffffff-7\.profraw \(no norn-code-ffffffffffff-cov in the store\)/);
  assert.equal(runRust(['export', 'code'], { ...s }, { now, run: fakeLlvm(s, []) }).code, 3, 'nothing to take: exit 3');
});

test('norn code use rust export: no llvm-tools is one reason naming the rustup command, the profiles kept; a part not in RUST_PARTS is refused', () => {
  const s = setupRust({ tools: false }), now = Date.UTC(2026, 11, 1, 12, 0), before = fs.readdirSync(s.prof).sort();
  const r = runRust(['export', 'code'], s, { now, run: fakeLlvm(s, []) });
  assert.equal(r.code, 2); assert.match(r.err.join('\n'), /rustup component add llvm-tools-preview/);
  assert.deepEqual(fs.readdirSync(s.prof).sort(), before);
  assert.equal(runRust(['export', 'nope'], s, { now, run: fakeLlvm(s, []) }).code, 2);
  assert.equal(runRust(['frob', 'code'], s, { now, run: fakeLlvm(s, []) }).code, 2);
});
