// code-heat S1: where the dashboard's time goes. The sampling profile of a process the rule admits (codetime.mjs timeServer), its line
// in <home state>/code/time/spool, and, folded, the reader behind `norn code time` (codetimestore.mjs, through codecli.mjs codeCmd).
// The stage's Scope holds no fixture file, so this file is also the measured process: started with CT=<part> it runs the child half
// below and exits before a test is declared. spin and tick are the measured code: they sit under the repo root that the layout
// registers (tests/helpers/codeuse-fixture.mjs), and the child calls them only after the session started (a profiler started after a
// function ran hot credits an inlined function's time to its caller: PLAN-code-heat 0, "start order").
// hook-cost S1: sourceOf reads a file through the sha cache of codeuse.mjs (srcCache), once per content.
// reads: engine/lib/codetime.mjs, engine/lib/codetimestore.mjs, engine/lib/codeuse.mjs, engine/lib/codecli.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import v8 from 'node:v8';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkTmp, cleanTmp, SYSTEM_TMP } from './helpers/tmp.mjs';
import { useLayout, countedEnv, spoolLines, REPO } from './helpers/codeuse-fixture.mjs';
import { USE, countServer, countProcess, srcCache } from '../engine/lib/codeuse.mjs';
import { TIME, timeDir, compactProfile, parseProfile, sourceOf, handOverTime, timeServer, timeProcess, drawOf } from '../engine/lib/codetime.mjs';
import { timeAt, foldTime } from '../engine/lib/codetimestore.mjs';
import { codeCmd } from '../engine/lib/codecli.mjs';
import { tempEnv } from '../engine/lib/scratch.mjs';

const SELF = fileURLToPath(import.meta.url), HERE = 'tests/codetime.test.mjs', MARK = 'zq7marker9xk', T_MS = 400;
const ROUTES = ['/api/strip', '/api/lanes', '/api/inbox', '/api/records?project=kestrel'];

// ---- the child half: the measured process ----
function spin(ms) { const end = performance.now() + ms; let x = 0; while (performance.now() < end) for (let i = 0; i < 1e5; i++) x += i % 7; return x; }
function tick(x) { return x + 1; }
function ticks(n) { let x = 0; for (let i = 0; i < n; i++) x = tick(x); return x; }
async function child(part) {
  // tests/helpers/tmp.mjs marks every process that imports it as a test owner; the measured process is none (the parent's env decides the rest)
  const env = { ...process.env }, wait = ms => new Promise(r => setTimeout(r, ms));
  delete env.META_TEST_OWNER;
  if (part === 'proc') return proc(env);
  TIME.dash_interval_ms = T_MS;
  // norn.mjs dashCmd's two lines: the counters, then the profiler (the rule part asks the profiler alone)
  const use = part === 'rule' ? null : countServer({ env }), SI = globalThis.setInterval, reads = { turn: 0, later: 0, most: 0, promised: 0 }, appends = { turn: 0, later: 0 };
  let inTurn = false, turned = null;
  // the two parts that look at an interval's take wrap the profiler's timer alone. Its turn is marked: the callback and the microtasks
  // behind it, until the event loop moves on (the immediate). turned() runs at the callback's end
  if (part === 'turns' || part === 'held') globalThis.setInterval = (fn, ms) => SI(() => { inTurn = true; setImmediate(() => { inTurn = false; }); try { fn(); } finally { turned?.(); } }, ms);
  const time = timeServer({ env, argv: process.argv.slice(2), counted: use?.counting });
  globalThis.setInterval = SI;
  const out = { timing: time.timing, why: time.why, counting: use?.counting, inspector: process.moduleLoadList.includes('NativeModule inspector') };
  if (part === 'spin') { use.hit(); spin(300); ticks(10000); }   // no stop(): the lines are written at the exit
  // a regular expression that runs hot: V8 names its code by its source, here with a quote and backslashes (no match: each test scans it all)
  if (part === 'regexp') { use.hit(); const re = new RegExp('"q"\\d\\s\\d'), s = 'k'.repeat(400000), end = performance.now() + 400; while (performance.now() < end) re.test(s); spin(100); }
  if (part === 'turns') {
    // from now on, by where it falls (the timer's turn, or later): every synchronous stat and read of a file, and every appended line.
    // most: the most files stat'ed in one round of the event loop (an immediate starts a round); promised: the reads that leave the thread
    const RI = globalThis.setImmediate;
    let inRound = 0;
    globalThis.setImmediate = (fn, ...a) => RI((...b) => { inRound = 0; return fn(...b); }, ...a);
    for (const k of ['statSync', 'readFileSync', 'appendFileSync']) { const real = fs[k], n = k === 'appendFileSync' ? appends : reads;
      fs[k] = (...a) => { n[inTurn ? 'turn' : 'later']++; if (k === 'statSync') reads.most = Math.max(reads.most, ++inRound); return real(...a); }; }
    for (const k of ['stat', 'readFile']) { const real = fs.promises[k]; fs.promises[k] = (...a) => { reads.promised++; return real.apply(fs.promises, a); }; }
    // two busy intervals, each waited for until its line is appended: the first take names new sources, the second finds them named
    for (const line of [1, 2]) { use.hit(); spin(150); for (let i = 0; i < 1000 && appends.turn + appends.later < line; i++) await wait(20); }
    Object.assign(out, { reads: { ...reads }, appends: { ...appends } });
  }
  if (part === 'held') {
    const keep = setTimeout(() => {}, 60e3);   // the profiler's timer is unref'd: alone it does not keep the process
    use.hit(); spin(150);
    await new Promise(r => { turned = r; });   // the timer's turn is over and the take's second turn has not come: the profile is held
    clearTimeout(keep); turned = null; time.stop();
    await wait(T_MS);   // the second turn comes too late: it must write nothing
  }
  if (part === 'dash') {
    const { fixture } = await import('./helpers/dash-fixture.mjs'), f = await fixture();
    for (let i = 0; i < 3; i++) for (const r of ROUTES) await f.get(`${r}${r.includes('?') ? '&' : '?'}mark=${MARK}`).catch(() => null);
    await wait(1.5 * T_MS);   // a take falls into the served stretch
    await f.done();   // an open dashboard is never idle: its stall timer runs every 100 ms
    await wait(T_MS);   // what the close left behind settles
    out.idle = [Date.now()]; await wait(3 * T_MS); out.idle.push(Date.now());
    spin(100); time.stop();
  }
  console.log(JSON.stringify(out));
  process.exit(0);
}
// a short-lived process as an entry starts it (norn.mjs, supervisor.mjs): the counters, then the profiler with their answer. CT_KIND the
// kind, CT_DRAW the values its draws get in turn (then 0.99: not drawn), CT_SPIN the ms of work (forever: until killed), CT_EXIT its code
function proc(env) {
  const kind = process.env.CT_KIND, draws = (process.env.CT_DRAW || '').split(',').filter(Boolean).map(Number), rand = () => draws.shift() ?? 0.99;
  const use = countProcess({ kind, cmd: 'help', entry: pathToFileURL(SELF).href, env, argv: [], rand }), time = timeProcess({ kind, cmd: 'help', counted: use.counting, env, argv: [], rand });
  console.log(JSON.stringify({ counting: use.counting, timing: time.timing, why: time.why }));
  if (process.env.CT_SPIN === 'forever') for (;;) spin(50);
  spin(Number(process.env.CT_SPIN || 100)); ticks(1000);
  process.exit(Number(process.env.CT_EXIT || 0));
}
if (process.env.CT) await child(process.env.CT);

// ---- the tests ----
after(cleanTmp);

function part(name, env, args = []) {
  const r = spawnSync(process.execPath, [SELF, ...args], { env: { ...env, CT: name }, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  let out = null;
  try { out = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { /* the assert on out prints stdout and stderr */ }
  return { out, said: `${r.stdout}\n${r.stderr}` };
}
const spoolDir = state => path.join(timeDir(state), 'spool');
const rawSpool = state => (fs.existsSync(spoolDir(state)) ? fs.readdirSync(spoolDir(state)).sort().map(f => fs.readFileSync(path.join(spoolDir(state), f), 'utf8')).join('') : '');
const timeLines = state => rawSpool(state).split('\n').filter(Boolean).map(l => JSON.parse(l));
// spool lines -> what in them looks like a URL: [] when none. V8 names a function in an object literal after its key, so a route
// handler is named `GET /api/lanes`: a name with `api/` is a route key, not a request, when it stands quoted in its source at its line (DEC-b-532)
const URLISH = /api\/|\?|127\.0\.0\.1|https?:/, srcLines = new Map();
const urlsIn = lines => {
  const bad = [], rest = lines.map(l => JSON.stringify({ ...l, files: Object.fromEntries(Object.entries(l.files).map(([p, x]) => [p, { ...x, f: x.f.map(r => ['', ...r.slice(1)]) }])) }));
  if (URLISH.test(rest.join('\n'))) bad.push('no URL outside the names');
  for (const l of lines) for (const [p, x] of Object.entries(l.files)) for (const [name, line] of x.f) {
    if (/\?|127\.0\.0\.1|https?:/.test(name)) { bad.push(`no URL: ${name} at ${p}:${line}`); continue; }
    if (!name.includes('api/')) continue;
    const text = srcLines.get(p) || srcLines.set(p, fs.readFileSync(path.join(REPO, p), 'utf8').split('\n')).get(p), s = text[line - 1] || '';
    if (!["'", '"', '`'].some(q => s.includes(q + name + q))) bad.push(`no URL: ${name} at ${p}:${line} is no route key in its source`);
  }
  return bad;
};
// a Node whose v8.startCpuProfile takes no sampling interval (before 26; CI runs 24) times nothing: the three tests of a timed child are a gap there, not a pass
const TIMED = { skip: v8.startCpuProfile?.length > 0 ? false : 'this Node cannot start a CPU profile at a set interval: the dashboard is not timed on it' };
const KEYS = ['v', 'src', 'kind', 'cmd', 'at', 'w', 'interval_us', 'counted', 'wall_us', 'idle_us', 'gc_us', 'program_us', 'other_us', 'own_us', 'rest_us', 'files'];
const HEAD = { v: 1, src: 'node', kind: 'dash', cmd: 'dash', w: 1, interval_us: 10000, counted: true };

// a V8 profile from samples [stack (outermost frame first), microseconds, positionTicks of the top frame]
const ROOT = 'file:///repo/', frame = (functionName, url = '', lineNumber = 0) => ({ functionName, scriptId: '7', url, lineNumber, columnNumber: 0 });
function profileOf(samples) {
  const nodes = [{ id: 1, callFrame: frame('(root)'), children: [] }], at = new Map(), ids = [], deltas = [];
  for (const [stack, us, ticks] of samples) {
    let cur = nodes[0], key = '';
    for (const fr of stack) {
      key += `>${fr.functionName}@${fr.url}:${fr.lineNumber}`;
      if (!at.has(key)) { const n = { id: nodes.length + 1, callFrame: fr, children: [] }; nodes.push(n); cur.children.push(n.id); at.set(key, n); }
      cur = at.get(key);
    }
    if (ticks) cur.positionTicks = ticks;
    ids.push(cur.id); deltas.push(us);
  }
  return { nodes, startTime: 0, endTime: deltas.reduce((a, b) => a + b, 0), samples: ids, timeDeltas: deltas };
}
const idle = frame('(idle)'), src = () => ({ len: 12345, sha: 'a'.repeat(40) });

test('time, not counts: one 300 ms spin ranks first with self >= 200 ms, above the function called 10,000 times; the counters rank them the other way', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' }), r = part('spin', countedEnv(L));
  assert.deepEqual([r.out?.timing, r.out?.counting, r.out?.inspector], [true, true, true], r.said);
  const later = Date.now() + 20 * 60e3;   // the slot ended and its grace passed: the fold takes it
  assert.equal(foldTime({ state: L.state, repo: REPO, now: later }).slots, 1);
  const t = timeAt({ state: L.state, now: later });
  assert.equal(t.ok, true, JSON.stringify(t));
  // the names are right because the session started before spin's first call (the child's order)
  assert.deepEqual([t.fns[0].file, t.fns[0].name, t.fns[0].kind], [HERE, 'spin', 'dash'], JSON.stringify(t.fns.slice(0, 5)));
  assert.ok(t.fns[0].self_us >= 200e3 && t.fns[0].total_us >= t.fns[0].self_us, JSON.stringify(t.fns[0]));
  assert.ok(t.fns[0].share > 0 && t.fns[0].share <= 1);
  const called = t.fns.filter(f => f.file === HERE && ['tick', 'ticks'].includes(f.name)).reduce((s, f) => s + f.self_us, 0);
  assert.ok(called < t.fns[0].self_us / 10, `tick + ticks ${called} us`);
  assert.ok(t.files.get(HERE).self_us >= t.fns[0].self_us);
  const calls = Object.fromEntries(spoolLines(L.state).flatMap(l => l.files[HERE]?.f ?? []).map(([n, , c]) => [n, c]));
  assert.deepEqual([calls.spin, calls.tick], [1, 10000]);
});

test('a profile that sampled a regular expression is not lost: Node writes its name (the source, quotes and backslashes) unescaped into the profile\'s text', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' }), r = part('regexp', countedEnv(L)), lines = timeLines(L.state);
  assert.deepEqual([r.out?.timing, r.out?.counting], [true, true], r.said);
  assert.equal(lines.length, 1, r.said);
  assert.ok(lines[0].files[HERE]?.f.some(([n, , self]) => n === 'spin' && self > 0), JSON.stringify(lines[0].files[HERE]));
  // the expression's own time is Node's, not the project's: it is in other_us, and its source is in no spool byte
  assert.ok(lines[0].other_us >= 200e3, String(lines[0].other_us));
  assert.ok(!rawSpool(L.state).includes('RegExp'));
});

test('an interval\'s take has two turns: the timer\'s reads no source file and appends no line; the sources are read after it on the thread, one per round of the event loop; its line still names the executed source', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' }), r = part('turns', countedEnv(L)), lines = timeLines(L.state), { later, ...reads } = r.out?.reads ?? {};
  // on the thread, not through fs.promises: Node's own code for a promised read runs with no frame of codetime.mjs on the stack, so a
  // sample that falls there is busy time of the next interval (an idle one then wrote a line in 4 runs of 11: NOTES-S1)
  assert.deepEqual([r.out?.timing, reads, r.out?.appends], [true, { turn: 0, most: 1, promised: 0 }, { turn: 0, later: 2 }], r.said);
  assert.ok(later >= 4, `the first take names two sources or more (this file, codetime.mjs), a stat and a read each: ${later}`);
  // the first two lines are the intervals' (the child waited for each); the exit's take may add one (the use line's own take at the exit is busy time)
  assert.ok(lines.length >= 2, r.said);
  for (const l of lines.slice(0, 2)) {
    assert.ok(l.files[HERE]?.f.some(([n, , self]) => n === 'spin' && self >= 100e3), JSON.stringify(l.files[HERE]));
    assert.deepEqual([l.files[HERE].len, l.files[HERE].sha], Object.values(hashOf(fs.readFileSync(SELF, 'utf8'))));
  }
});

test('a process that ends between the two turns of a take writes the held profile once, with its source named', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' }), r = part('held', countedEnv(L)), lines = timeLines(L.state);
  assert.equal(r.out?.timing, true, r.said);
  assert.equal(lines.length, 1, r.said);
  assert.ok(lines[0].files[HERE]?.f.some(([n, , self]) => n === 'spin' && self >= 100e3), JSON.stringify(lines[0].files[HERE]));
  assert.deepEqual([lines[0].files[HERE].len, lines[0].files[HERE].sha], Object.values(hashOf(fs.readFileSync(SELF, 'utf8'))));
});

let dash = null;   // one fixture dashboard run, read by the next two tests
const dashRun = () => (dash ??= (() => { const L = useLayout({ prefix: 'meta-ct-' }); return { L, ...part('dash', countedEnv(L), ['--note', MARK]) }; })());

test('a fixture dashboard with the session on: a served interval writes one line of the PLAN shape, an idle one none', TIMED, () => {
  const { L, out, said } = dashRun(), lines = timeLines(L.state);
  assert.deepEqual([out?.timing, out?.counting], [true, true], said);
  assert.ok(lines.length >= 2, said);
  for (const l of lines) {
    assert.deepEqual(Object.keys(l), KEYS);
    assert.deepEqual([l.v, l.src, l.kind, l.cmd, l.w, l.interval_us, l.counted], [1, 'node', 'dash', 'dash', 1, TIME.kinds.dash.interval_us, true]);
    assert.equal(l.wall_us, l.idle_us + l.gc_us + l.program_us + l.other_us + l.own_us);
    assert.ok(l.wall_us > l.idle_us && l.rest_us === 0, JSON.stringify([l.wall_us, l.idle_us, l.rest_us]));
  }
  // served: the dashboard's own code is in a line, with the executed source's length and sha
  const served = lines.filter(l => l.files['engine/dash/server.mjs']), text = fs.readFileSync(path.join(REPO, 'engine/dash/server.mjs'), 'utf8').replace(/^\uFEFF/, '');
  assert.ok(served.length >= 1, JSON.stringify(lines.map(l => Object.keys(l.files))));
  assert.deepEqual([served[0].files['engine/dash/server.mjs'].len, served[0].files['engine/dash/server.mjs'].sha], [text.length, crypto.createHash('sha1').update(text, 'utf8').digest('hex')]);
  assert.ok(served.some(l => l.files['engine/dash/server.mjs'].f.some(([, , , total]) => total > 0)));
  // idle: no line holds a profile that began 100 ms or more into the idle stretch (a take lasts less) ...
  const [i0, i1] = out.idle, began = l => l.at - l.wall_us / 1000;
  assert.deepEqual(lines.filter(l => began(l) >= i0 + 100 && l.at <= i1), []);
  // ... and takes did happen in it: the last line (the spin before stop) began inside the stretch, so the profile before it was dropped
  assert.ok(began(lines.at(-1)) > i0 && lines.at(-1).files[HERE]?.f.some(([n]) => n === 'spin'), JSON.stringify([out.idle, lines.map(l => [l.at, l.wall_us])]));
});

test('no argv word, no request URL and no value reaches the spool: names, lines and times only, under the root', TIMED, () => {
  const { L, said } = dashRun(), raw = rawSpool(L.state);
  assert.ok(raw.length > 0, said);
  assert.ok(!raw.includes(MARK), 'the marker of argv and of every request query is in no spool byte');
  assert.deepEqual(urlsIn(timeLines(L.state)), []);
  for (const l of timeLines(L.state)) for (const [p, x] of Object.entries(l.files)) {
    assert.ok(!/^[/.]|:|\\/.test(p) && fs.existsSync(path.join(REPO, p)), p);
    assert.deepEqual(Object.keys(x), ['len', 'sha', 'f', 'l']);
    assert.ok(x.f.every(r => r.length === 4 && typeof r[0] === 'string' && r.slice(1).every(Number.isInteger)), JSON.stringify(x.f));
    assert.ok(x.l.every(r => r.length === 2 && r.every(Number.isInteger)), JSON.stringify(x.l));
  }
});

test('no URL, planted: a handler named by its route key in the source at its line passes; a request path or a query in a name fails', () => {
  const at = pathToFileURL(REPO).href + '/', lanes = at + 'engine/dash/routes/lanes.mjs', line = 1 + fs.readFileSync(path.join(REPO, 'engine/dash/routes/lanes.mjs'), 'utf8').split('\n').findIndex(s => s.includes("'GET /api/lanes'"));
  const lineOf = name => compactProfile(profileOf([[[frame(name, lanes, line - 1)], 1000]]), at, src);
  assert.ok(line > 0);
  assert.deepEqual(urlsIn([lineOf('GET /api/lanes')]), []);
  for (const name of ['GET /api/lanes/abc123', 'tick?x=1']) { const bad = urlsIn([lineOf(name)]); assert.ok(bad.length === 1 && bad[0].includes(`${name} at engine/dash/routes/lanes.mjs:${line}`), `${name}: ${bad}`); }
});

test('a test process, a temp META_ROOT, a lane worktree\'s engine and policy.code.use false open no session', () => {
  const L = useLayout({ prefix: 'meta-ct-' }), lane = useLayout({ prefix: 'meta-ct-', repo: base => base + '/repo' }), off = useLayout({ prefix: 'meta-ct-', policy: { code: { use: false } } });
  // in this process: the test marks, and a layout under the real temp folder
  for (const [why, env] of [['this test process', process.env], ['node --test', countedEnv(L, { NODE_TEST_CONTEXT: 'child-v8' })], ['a process a test started', countedEnv(L, { META_TEST_OWNER: '1:2' })], ['META_ROOT under the temp folder', countedEnv(L)]]) {
    const t = timeServer({ env });
    t.stop();
    assert.deepEqual([t.timing, typeof t.why], [false, 'string'], why);
  }
  // in a child whose temp folder is elsewhere (the one condition left broken); the same layout with nothing broken times (the spin test)
  for (const [why, env] of [['META_ROOT under the temp folder', countedEnv(L, tempEnv(SYSTEM_TMP))], ['a lane worktree\'s engine', countedEnv(lane)], ['policy.code.use false', countedEnv(off)]]) {
    const r = part('rule', env);
    assert.deepEqual([r.out?.timing, r.out?.inspector], [false, false], `${why}: ${r.said}`);
  }
  for (const x of [L, lane, off]) assert.equal(fs.existsSync(timeDir(x.state)), false);
});

test('compactProfile: self by the top frame, total once per sample, lines by positionTicks, Node\'s own time under other; idle alone is no line', () => {
  const a = frame('a', ROOT + 'engine/x.mjs', 9), b = frame('b', ROOT + 'engine/y.mjs', 4), read = frame('readFileSync', 'node:fs', 400);
  const m = compactProfile(profileOf([[[a, b, a], 1000, [{ line: 11, ticks: 3 }, { line: 12, ticks: 1 }]], [[a, b], 500], [[a, read], 300], [[idle], 5000],
    [[frame('(garbage collector)')], 70], [[frame('(program)')], 30], [[frame('elsewhere', 'file:///other/z.mjs', 1)], 100]]), ROOT, () => ({ len: 1, sha: 'x' }));
  assert.deepEqual(m, { wall_us: 7000, idle_us: 5000, gc_us: 70, program_us: 30, other_us: 400, own_us: 1500, rest_us: 0,
    files: { 'engine/x.mjs': { len: 1, sha: 'x', f: [['a', 10, 1000, 1800]], l: [[11, 750], [12, 250]] }, 'engine/y.mjs': { len: 1, sha: 'x', f: [['b', 5, 500, 1500]], l: [[5, 500]] } } });
  assert.equal(compactProfile(profileOf([[[idle], 5000]]), ROOT, src), null);
  // the take's own stack (V8 samples the caller of each start) is no busy sample; beside a busy one its time is kept, under other
  const take = [frame('flush', new URL('../engine/lib/codetime.mjs', import.meta.url).href, 90), frame('startCpuProfile', 'node:v8', 100)];
  assert.equal(compactProfile(profileOf([[[idle], 5000], [take, 30000]]), ROOT, src), null);
  assert.deepEqual([compactProfile(profileOf([[[idle], 5000], [take, 30000], [[a], 10]]), ROOT, src)].map(x => [x.other_us, x.own_us]), [[30000, 10]]);
});

// Node 26 on Linux: 386158 us, one stray (program) sample, and only the take on the stack when the next profile starts.
const repoUrl = new URL('../', import.meta.url).href;
function idleTake(v8Name, ...extra) {
  const take = ['tick', 'taken', 'take', 'begin'].map(name => frame(name, repoUrl + 'engine/lib/codetime.mjs'));
  take.push(frame('startCpuProfile', 'node:v8'));
  return compactProfile(profileOf([[take, 12], [[idle], 180000], [[frame(v8Name)], 10088], [[idle], 196058], ...extra]), repoUrl, src);
}

for (const name of ['(program)', '(garbage collector)']) {
  test(`compactProfile: idle, one ${name} sample and the take write no line`, () => {
    assert.equal(idleTake(name), null);
  });
}

test('compactProfile: one project sample keeps the whole interval, including (program) and the take', () => {
  const m = idleTake('(program)', [[frame('serve', repoUrl + 'engine/x.mjs')], 10]);
  assert.deepEqual([m.wall_us, m.idle_us, m.program_us, m.other_us, m.own_us], [386168, 376058, 10088, 12, 10]);
  assert.deepEqual(m.files['engine/x.mjs'].f, [['serve', 1, 10, 10]]);
});

test('compactProfile: a native frame alone is no line; a JavaScript caller outside the root counts', () => {
  const native = { ...frame('RegExp: a'), scriptId: 0, lineNumber: -1 };
  assert.equal(compactProfile(profileOf([[[native], 1000]]), ROOT), null);
  for (const caller of [frame('read', 'node:fs'), frame('eval')]) {
    const m = compactProfile(profileOf([[[caller, native], 1000], [[frame('(garbage collector)')], 70]]), ROOT);
    assert.deepEqual([m.wall_us, m.other_us, m.gc_us, m.files], [1070, 1000, 70, {}]);
  }
});

test('a profile over max_fns functions writes rest_us and a line under 64 KB; lines over max_lines and long names are cut the same way', () => {
  const bytes = m => JSON.stringify({ ...HEAD, at: Date.now(), ...m }).length, sum = (m, k, i) => Object.values(m.files).flatMap(x => x[k]).reduce((s, r) => s + r[i], 0);
  // 1,500 functions, one sample each, self 1000 + i: the 400 with the most self stay
  const many = compactProfile(profileOf(Array.from({ length: 1500 }, (_, i) => [[frame(`fn${i}`, `${ROOT}engine/lib/file${i % 60}.mjs`, i * 4)], 1000 + i, [{ line: i * 4 + 2, ticks: 1 }]])), ROOT, src);
  const kept = Object.values(many.files).flatMap(x => x.f);
  assert.equal(kept.length, TIME.max_fns);
  assert.deepEqual(kept.map(r => r[0]).sort(), Array.from({ length: TIME.max_fns }, (_, i) => `fn${1500 - TIME.max_fns + i}`).sort());
  assert.ok(many.rest_us > 0);
  assert.equal(sum(many, 'f', 2) + many.rest_us, many.own_us);
  assert.ok(bytes(many) < 64 * 1024, String(bytes(many)));
  // 300 functions with 10 sampled lines each: max_lines lines stay, the cut lines' time is in rest_us
  const lined = compactProfile(profileOf(Array.from({ length: 300 }, (_, i) => [[frame(`fn${i}`, `${ROOT}engine/lib/file${i % 60}.mjs`, i * 20)], 10000, Array.from({ length: 10 }, (_, k) => ({ line: i * 20 + 1 + k, ticks: 1 + k }))])), ROOT, src);
  assert.deepEqual([Object.values(lined.files).flatMap(x => x.f).length, Object.values(lined.files).flatMap(x => x.l).length], [300, TIME.max_lines]);
  assert.ok(lined.rest_us > 0 && Math.abs(sum(lined, 'l', 1) + lined.rest_us - lined.own_us) <= TIME.max_lines, JSON.stringify([sum(lined, 'l', 1), lined.rest_us, lined.own_us]));
  // names of 300 characters: 400 functions would not fit, so fewer stay and the line is still under 64 KB
  const long = compactProfile(profileOf(Array.from({ length: 400 }, (_, i) => [[frame(`${'n'.repeat(300)}${i}`, `${ROOT}engine/lib/file${i}.mjs`, 3)], 1000 + i, [{ line: 5, ticks: 1 }]])), ROOT, src);
  assert.ok(bytes(long) < 64 * 1024 && long.rest_us > 0 && Object.keys(long.files).length > 0, String(bytes(long)));
  // rest_us is counted at line level: the listed lines and rest_us add up to own (here every line was cut before a function was)
  assert.ok(Math.abs(sum(long, 'l', 1) + long.rest_us - long.own_us) <= TIME.max_lines, JSON.stringify([sum(long, 'l', 1), long.rest_us, long.own_us]));
});

// a repo whose engine/x.mjs and engine/y.mjs are the contents the lines below say ran (the fold keeps functions only for those)
const XS = 'export const x = 1;\n', YS = 'export const y = 2;\n', hashOf = t => ({ len: t.length, sha: crypto.createHash('sha1').update(t, 'utf8').digest('hex') });

test('parseProfile: the text as Node writes it, a frame\'s name and url unescaped, parses to the names as they are', () => {
  const B = '\\', name = `RegExp: "q"${B}w${B}d+(?!${B}d)${B}b`, url = `C:${B}Users${B}x${B}n.cjs`;
  const node = (id, functionName, at, rest = '') => `{"id":${id},"hitCount":1,"callFrame":{"functionName":"${functionName}","lineNumber":-1,"columnNumber":-1,"scriptId":0,"url":"${at}"}${rest}}`;
  const text = `{"nodes":[${node(1, '(root)', '', ',"children":[2,3]')},${node(2, name, '')},${node(3, 'a', url, ',"positionTicks":[{"line":4,"ticks":2}]')}],"startTime":5,"endTime":25,"samples":[2,3],"timeDeltas":[10,10]}`;
  assert.throws(() => JSON.parse(text), SyntaxError);
  const p = parseProfile(text);
  assert.deepEqual(p.nodes.map(n => [n.id, n.callFrame.functionName, n.callFrame.url, n.callFrame.lineNumber, n.callFrame.scriptId]), [[1, '(root)', '', -1, 0], [2, name, '', -1, 0], [3, 'a', url, -1, 0]]);
  assert.deepEqual([p.nodes[0].children, p.nodes[2].positionTicks, p.startTime, p.endTime, p.samples, p.timeDeltas], [[2, 3], [{ line: 4, ticks: 2 }], 5, 25, [2, 3], [10, 10]]);
});

test('sourceOf: the length and sha of a file older than the process; a file changed since, a missing file and no file URL have neither', () => {
  const f = path.join(mkTmp('meta-ct-src-'), 'a.mjs'), text = 'export const a = 1;\n', url = pathToFileURL(f).href, MIN = 60e3;
  fs.writeFileSync(f, '\uFEFF' + text);
  assert.deepEqual(sourceOf(url, Date.now() + MIN), hashOf(text));   // a process that started after the file was written: the BOM dropped
  assert.deepEqual(sourceOf(url, Date.now() - MIN), {});   // the file changed after the process started: the text on disk is not the text that ran
  assert.deepEqual(sourceOf(url), {});   // this process is older than the file
  assert.deepEqual([sourceOf(pathToFileURL(f + '.none').href, Date.now() + MIN), sourceOf('node:fs', Date.now() + MIN)], [{}, {}]);
});
test('sourceOf uses the sha cache: a second cache over the same unchanged file reads it 0 times with the same len / sha; a rewritten file is read again', () => {
  const d = mkTmp('meta-ct-sc-'), f = path.join(d, 'a.mjs'), state = path.join(d, 'state'), url = pathToFileURL(f).href, born = Date.now() + 60e3, real = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (p, ...a) => { if (path.resolve(String(p)) === f) reads++; return real(p, ...a); };
  const once = (b = born) => { reads = 0; const c = srcCache(state), v = sourceOf(url, b, c); c.save(); return { reads, ...v }; };
  try {
    fs.writeFileSync(f, 'export const a = 1;\n');
    assert.deepEqual(once(), { reads: 1, ...hashOf('export const a = 1;\n') });
    assert.deepEqual(once(), { reads: 0, ...hashOf('export const a = 1;\n') }, 'unchanged: the cache answers');
    fs.writeFileSync(f, 'export const a = 22;\n');
    assert.deepEqual(once(), { reads: 1, ...hashOf('export const a = 22;\n') }, 'rewritten: read again');
    assert.deepEqual(once(), { reads: 0, ...hashOf('export const a = 22;\n') }, 'the entry renewed');
    assert.deepEqual(once(Date.now() - 60e3), { reads: 0 }, 'changed since the process started: nothing, not the cached entry');
  } finally { fs.readFileSync = real; }
});
function repoOf() { const r = path.join(mkTmp('meta-ct-r-'), 'repo'); fs.mkdirSync(path.join(r, 'engine'), { recursive: true }); fs.writeFileSync(path.join(r, 'engine/x.mjs'), XS); fs.writeFileSync(path.join(r, 'engine/y.mjs'), YS); return r; }

test('the hand-over appends to its slot\'s file and removes none (the fold owns the spool); folded, timeAt adds the window\'s lines per function, w times', () => {
  const S = mkTmp('meta-ct-s-'), repo = repoOf(), now = Date.UTC(2026, 11, 2, 12, 7), DAY = 86400e3, later = now + 20 * 60e3;
  const line = (at, o = {}) => ({ ...HEAD, at, wall_us: 1000000, idle_us: 600000, gc_us: 10000, program_us: 0, other_us: 90000, own_us: 300000, rest_us: 0,
    files: { 'engine/x.mjs': { ...hashOf(XS), f: [['a', 10, 200000, 290000], ['(anonymous)', 30, 0, 250000]], l: [[11, 200000]] }, 'engine/y.mjs': { ...hashOf(YS), f: [['b', 5, 100000, 100000]], l: [[5, 100000]] } }, ...o });
  assert.equal(path.basename(handOverTime(S, line(now - 9 * DAY))), '20261123-1200.jsonl');
  handOverTime(S, line(now - DAY)); handOverTime(S, line(now, { w: 2 })); handOverTime(S, line(now + 60e3));
  assert.deepEqual(fs.readdirSync(spoolDir(S)).sort(), ['20261123-1200.jsonl', '20261201-1200.jsonl', '20261202-1200.jsonl']);
  assert.equal(timeLines(S).length, 4);
  assert.equal(foldTime({ state: S, repo, now: later }).slots, 3);
  const t = timeAt({ state: S, now: later });
  assert.deepEqual(t.kinds, { dash: { profiles: 3, wall_us: 4000000, idle_us: 2400000, busy_us: 1600000, gc_us: 40000, program_us: 0, other_us: 360000, own_us: 1200000, rest_us: 0, unplaced_us: 0, counted: true, interval_us: 10000, unit: 'us', every: 1 } });
  assert.deepEqual(t.fns, [{ kind: 'dash', file: 'engine/x.mjs', name: 'a', line: 10, self_us: 800000, total_us: 1160000, share: 0.5 }, { kind: 'dash', file: 'engine/y.mjs', name: 'b', line: 5, self_us: 400000, total_us: 400000, share: 0.25 },
    { kind: 'dash', file: 'engine/x.mjs', name: '(anonymous)', line: 30, self_us: 0, total_us: 1000000, share: 0 }]);
  assert.deepEqual([...t.files], [['engine/x.mjs', { self_us: 800000, total_us: 1160000, estimated: false }], ['engine/y.mjs', { self_us: 400000, total_us: 400000, estimated: false }]]);
  const f = path.join(S, 'code');
  fs.rmSync(f, { recursive: true }); fs.writeFileSync(f, 'a file where the folder goes');
  assert.doesNotThrow(() => assert.equal(handOverTime(S, line(now)), null));
});

test('norn code time: the first line says what the numbers are; the top functions; a file; --json; nothing folded is exit 3', () => {
  const S = mkTmp('meta-ct-c-'), repo = repoOf(), now = Date.UTC(2026, 11, 2, 12, 7);
  const run = (...argv) => { const o = [], e = []; const code = codeCmd(['time', ...argv, '--state', S, '--repo', repo], { out: s => o.push(s), err: s => e.push(s), where: f => ({ project: null, state: f.state }), now }); return { code, out: o, err: e.join('\n') }; };
  const none = run();
  assert.equal(none.code, 3); assert.match(none.err, /nothing folded yet/);
  handOverTime(S, { ...HEAD, at: now - 60 * 60e3, wall_us: 2000000, idle_us: 1500000, gc_us: 20000, program_us: 5000, other_us: 175000, own_us: 300000, rest_us: 0,
    files: { 'engine/x.mjs': { ...hashOf(XS), f: [['a', 10, 200000, 290000]], l: [[11, 200000]] }, 'engine/y.mjs': { ...hashOf(YS), f: [['b', 5, 100000, 100000]], l: [[5, 100000]] } } });
  assert.equal(run('fold').code, 0);
  const r = run(), head = r.out[0];
  assert.equal(r.code, 0, r.err);
  for (const re of [/this computer/, /the last 7 days \(2026-11-26 to 2026-12-02\)/, /dash: 1 profile\b/, /busy 0\.5 s against idle 1\.5 s/, /measured while the call counters are on/, /one sample every 10 ms asked/, /since 2026-12-02, as of 2026-12-02T12:07/]) assert.match(head, re);
  assert.deepEqual(r.out.slice(1).map(l => l.trim().split(/\s{2,}/)), [['200.0 ms self', '290.0 ms total', '40.0 % of busy', 'engine/x.mjs:10 a (dash)'], ['100.0 ms self', '100.0 ms total', '20.0 % of busy', 'engine/y.mjs:5 b (dash)']]);
  assert.equal(run('--top', '1').out.length, 2);
  const one = run('engine\\y.mjs');
  assert.deepEqual([one.code, one.out.length], [0, 3]); assert.match(one.out[1], /engine\/y\.mjs: self 100\.0 ms/); assert.match(one.out[2], /engine\/y\.mjs:5 b/);
  assert.match(run('engine/none.mjs').out[1], /engine\/none\.mjs: no time measured/);
  const j = JSON.parse(run('--json').out[0]);
  assert.deepEqual([j.ok, j.kinds.dash.busy_us, j.fns.length, j.files['engine/x.mjs']], [true, 500000, 2, { self_us: 200000, total_us: 290000, estimated: false }]);
  for (const bad of [['--top', 'x'], ['--top'], ['a', 'b'], ['--nope']]) { const b = run(...bad); assert.equal(b.code, 2, bad.join(' ')); assert.match(b.err, /usage: norn code time/); }
});

// ---- code-heat S4: the short-lived processes and the supervisor (timeProcess) ----
const procRun = (L, kind, draw, extra = {}) => { const t = performance.now(), r = part('proc', countedEnv(L, { CT_KIND: kind, CT_DRAW: draw, ...extra })); return { ...r, ms: performance.now() - t }; };
const useLines = state => spoolLines(state);
// every file function the rule reads, counted while fn runs in this process
function fileReads(fn) {
  const n = { calls: 0 }, keys = ['existsSync', 'readFileSync', 'statSync', 'readdirSync', 'openSync'], real = Object.fromEntries(keys.map(k => [k, fs[k]]));
  for (const k of keys) fs[k] = (...a) => { n.calls++; return real[k](...a); };
  try { return { out: fn(), calls: n.calls }; } finally { Object.assign(fs, real); }
}

test('a cli run is counted or timed, never both: a counted run writes no time line, a timed one no use line; the line holds load_ms and counted false', TIMED, () => {
  const A = useLayout({ prefix: 'meta-ct-' }), B = useLayout({ prefix: 'meta-ct-' });
  const counted = procRun(A, 'cli', '0'), timed = procRun(B, 'cli', '0.99,0', { CT_EXIT: '7' });
  assert.deepEqual([counted.out?.counting, counted.out?.timing], [true, false], counted.said);
  assert.match(counted.out.why, /counted or timed, never both/);
  assert.deepEqual([useLines(A.state).length, timeLines(A.state).length], [1, 0]);
  assert.deepEqual([timed.out?.counting, timed.out?.timing], [false, true], timed.said);
  const lines = timeLines(B.state);
  assert.deepEqual([useLines(B.state).length, lines.length], [0, 1], timed.said);
  const l = lines[0];
  assert.deepEqual(Object.keys(l), [...KEYS.slice(0, 8), 'load_ms', ...KEYS.slice(8)]);
  assert.deepEqual([l.kind, l.cmd, l.w, l.interval_us, l.counted], ['cli', 'help', TIME.kinds.cli.every, TIME.kinds.cli.interval_us, false]);
  assert.ok(l.files[HERE]?.f.some(([n, , self]) => n === 'spin' && self > 0), JSON.stringify(l.files[HERE]));
  // load_ms: the module load before the session, a positive number; it and the profile fit in the process's whole run
  assert.ok(l.load_ms > 0 && l.load_ms + l.wall_us / 1000 < timed.ms, JSON.stringify([l.load_ms, l.wall_us, timed.ms]));
});

test('the exit line never changes the exit code, and a spool that cannot be written fails nothing', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' });
  fs.mkdirSync(L.state, { recursive: true }); fs.writeFileSync(path.join(L.state, 'code'), 'a file where the folder goes');
  const env = countedEnv(L, { CT: 'proc', CT_KIND: 'cli', CT_DRAW: '0.99,0', CT_EXIT: '7' }), r = spawnSync(process.execPath, [SELF], { env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  assert.equal(r.status, 7, r.stderr);
  assert.match(r.stdout, /"timing":true/);
  assert.equal(r.stderr.trim(), '');
});

test('a supervisor run is counted and timed: both lines, the time line with counted true', TIMED, () => {
  const L = useLayout({ prefix: 'meta-ct-' }), r = procRun(L, 'supervisor', '');
  assert.deepEqual([r.out?.counting, r.out?.timing], [true, true], r.said);
  const lines = timeLines(L.state);
  assert.deepEqual([useLines(L.state).length, lines.length], [1, 1], r.said);
  assert.deepEqual([lines[0].kind, lines[0].counted, lines[0].w], ['supervisor', true, TIME.kinds.supervisor.every]);
  assert.ok(lines[0].load_ms > 0, String(lines[0].load_ms));
});

test('hook: counting and timing share one gate budget (DEC-a-927): counted one in 8, timed one in 4, a run counted OR timed, never both', () => {
  assert.deepEqual([USE.kinds.hook.every, TIME.kinds.hook.every, USE.kinds.hook.blocks], [8, 4, false]);
  // one in 8 counted, and an uncounted run timed with p 2/7: one in 4 of all runs timed, and no run both
  assert.deepEqual(drawOf('hook'), { p: 1 / (4 * (7 / 8)), w: 4 });
  const counted = timeProcess({ kind: 'hook', cmd: 'scope', counted: true, rand: () => 0 });
  assert.deepEqual([counted.timing, /^counted: /.test(counted.why)], [false, true], counted.why);
});

test('one run in N: of N cli runs with the draws spread evenly, one is timed, and its line says w: N; an untimed run reads no file', TIMED, () => {
  const N = TIME.kinds.cli.every, U = USE.kinds.cli.every;
  // an uncounted run draws with p = 1 / (N (1 - 1/U)): with one run in U counted, one in N of all runs is timed
  assert.deepEqual(drawOf('cli'), { p: 1 / (N * (1 - 1 / U)), w: N });
  // here, a test process: a run whose draw falls is turned away by the rule after it; one whose draw does not, before it, reading nothing
  const runs = Array.from({ length: N }, (_, i) => fileReads(() => timeProcess({ kind: 'cli', cmd: 'help', counted: false, rand: () => (i + 0.5) / N })));
  const drawn = runs.map((r, i) => [i, r]).filter(([, r]) => !/^not drawn/.test(r.out.why));
  assert.deepEqual(drawn.map(([i]) => i), [0], JSON.stringify(runs.map(r => r.out.why)));
  assert.ok(runs.filter(r => /^not drawn/.test(r.out.why)).every(r => r.calls === 0));
  const counted = fileReads(() => timeProcess({ kind: 'cli', cmd: 'help', counted: true, rand: () => 0 }));
  assert.deepEqual([counted.out.timing, counted.calls], [false, 0]);
  // the drawn one, in a process the rule passes: one line, w: N
  const L = useLayout({ prefix: 'meta-ct-' }), r = procRun(L, 'cli', `0.99,${0.5 / N}`);
  assert.equal(r.out?.timing, true, r.said);
  assert.deepEqual(timeLines(L.state).map(l => l.w), [N]);
  // a kind with no row is not measured
  const saved = TIME.kinds.hook;
  try { delete TIME.kinds.hook; assert.match(timeProcess({ kind: 'hook', cmd: 'scope', rand: () => 0 }).why, /^not measured: the profiler costs more than the gate allows/); } finally { TIME.kinds.hook = saved; }
});

test('a timed process killed before its exit leaves a spool in which every line parses', TIMED, async () => {
  const L = useLayout({ prefix: 'meta-ct-' });
  for (let i = 0; i < 2; i++) assert.equal(procRun(L, 'cli', '0.99,0').out?.timing, true);
  const c = spawn(process.execPath, [SELF], { env: countedEnv(L, { CT: 'proc', CT_KIND: 'cli', CT_DRAW: '0.99,0', CT_SPIN: 'forever' }), windowsHide: true });
  let said = '';
  await new Promise((ok, no) => { c.stdout.on('data', d => { said += d; if (said.includes('\n')) ok(); }); c.on('exit', () => no(new Error('ended before it spun: ' + said))); });
  assert.match(said, /"timing":true/);
  const gone = new Promise(r => c.on('exit', r));
  c.kill('SIGKILL'); await gone;
  const text = rawSpool(L.state), rows = text.split('\n');
  assert.equal(rows.pop(), '', 'the spool ends with a whole line');
  assert.equal(rows.length, 2);
  for (const row of rows) assert.doesNotThrow(() => JSON.parse(row));
});
