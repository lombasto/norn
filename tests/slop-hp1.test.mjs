// RM-b-83 (dash-speed S12, perf-decay D4): HP1, a process start that a dashboard request handler newly reaches, read through the
// code graph's callers, and a whole event-log read written in a GET route or one call below it. The handlers: server.mjs's serve and
// every GET entry of a route module's table (engine/dash/routes/*.mjs, where every route lives since W9 D10). The rule's data, its
// fixture's hit and near-miss (a route module of today's shape) on temp git repos, and the chain its finding names.
// reads: engine/lib/slop/rules/HP1.json, engine/lib/codegraph.mjs, engine/code-rs/**
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import cp, { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { loadRules, slopCheck } from '../engine/lib/slop/check.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { rustPart } from './helpers/rust.mjs';

test.before(() => rustPart('code'));   // the rule reads norn-code (not norn-hook): a cold build runs here, never in a step
const HP1 = loadRules().find(r => r.id === 'HP1'), SERVER = 'engine/dash/server.mjs', ROUTE = 'engine/dash/routes/x.mjs';
// a process start costs ~250 ms on Windows (a checkout-add-commit repo setup took ~3 s), so every case's commits are written into ONE
// repo by one `git fast-import`: per case a base branch and a head branch off it (no work tree: slopCheck reads commits)
const git = (cwd, a, input) => { const r = spawnSync('git', a, { cwd, input, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); };
const commitOf = (ref, files, from) => [`commit refs/heads/${ref}`, 'committer t <t@t> 0 +0000', 'data 1', 'c', ...(from ? [`from refs/heads/${from}`] : []),
  ...Object.entries(files).flatMap(([f, t]) => [`M 100644 inline ${f}`, `data ${Buffer.byteLength(t)}`, t]), ''];

// a route module of today's shape: the default export's table, a helper closure that starts a process, the refresher step
const MOD = ({ get = '      \'GET /api/x\': () => ({ head }),', post = '      \'POST /api/x\': ({ data }) => ({ ok: !!data }),', refresh = '    refresh: () => { head = \'x\'; },' } = {}) => [
  '// a route module (fixture, today\'s shape)', 'import { spawnSync } from \'node:child_process\';', 'import { loadState } from \'../../lib/records.mjs\';',
  'export default cx => {', '  const helper = () => spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { encoding: \'utf8\', windowsHide: true }).stdout.trim();',
  '  const count = p => loadState(p.state).items.length;', '  let head = \'\';', '  return {', '    routes: {', get, post, '    },', refresh, '  };', '};', ''].join('\n');
// server.mjs's shape: serve a `const` arrow nested in an exported createDashboard(o), its own code one line each; the start written in
// serve, and in a helper closure of createDashboard (already there, run by a timer) that serve newly calls
const DASH = route => [
  '// a dashboard server (fixture, the real one\'s shape)', 'import http from \'node:http\';', 'import { spawnSync } from \'node:child_process\';',
  'export function createDashboard(o) {', '  const homeOf = () => ({ at: Date.now() });',
  '  const gitHead = () => spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { encoding: \'utf8\', windowsHide: true }).stdout.trim();',
  '  let head = \'\';', '  setInterval(() => { head = gitHead(); }, 60000);',
  '  const serve = async (req, res, store) => {', '    const send = (code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); };',
  '    const url = new URL(req.url, \'http://x\'), route = url.pathname;', '    try {',
  '      if (route === \'/api/plan\') return send(200, { head });', route, '      return send(404, {});', '    } catch (e) { return send(500, { error: String(e) }); }', '  };',
  '  return http.createServer((req, res) => serve(req, res, o.store));', '}', ''].join('\n');
const HOME = '      if (route === \'/api/home\') return send(200, homeOf());';
const SHAPES = [
  ['the start written in serve', '      if (route === \'/api/home\') { spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { windowsHide: true }); return send(200, homeOf()); }', /^serve -> spawnSync/],
  ['serve newly calling a helper closure that starts it', '      if (route === \'/api/home\') return send(200, { ...homeOf(), head: gitHead() });', /^serve -> gitHead -> spawnSync/],
];
const ROWS = {   // red rows 1-3 of PLAN.md D4: [head's changed line, the new findings' chains]
  route: [{ get: '      \'GET /api/x\': () => ({ head: helper() }),' }, [/^GET \/api\/x -> helper -> spawnSync/]],
  refresh: [{ refresh: '    refresh: () => { head = helper(); },' }, []],
  direct: [{ get: '      \'GET /api/x\': () => ({ head: spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { windowsHide: true }).stdout }),' }, [/^GET \/api\/x -> spawnSync/]],
  read: [{ get: '      \'GET /api/x\': ({ url }) => ({ head, n: loadState(cx.projectOf(url).state).items.length }),' }, [/^GET \/api\/x -> loadState/]],
  readBelow: [{ get: '      \'GET /api/x\': ({ url }) => ({ head, n: count(cx.projectOf(url)) }),' }, [/^GET \/api\/x -> count -> loadState/]],
  readPost: [{ post: '      \'POST /api/x\': ({ data }) => ({ ok: !!data, n: loadState(cx.projectOf(data).state).items.length }),' }, []],
};
const LIB = 'engine/lib/y.mjs', LIB0 = '// a library module (fixture)\nexport const one = () => 1;\n', LIB1 = `${LIB0}export const two = p => loadState(p).items.length + one();\n`;
let repo = null;
const repoOf = () => repo ??= (() => {
  const dir = mkTmp('meta-hp1-'), { hit, miss } = HP1.fixture, serveMiss = HP1Serve;
  const cases = [['hit', hit], ['miss', miss], ['servemiss', serveMiss], ...Object.entries(ROWS).map(([k, [mod]]) => [k, { base: { [ROUTE]: MOD() }, head: { [ROUTE]: MOD(mod) } }]),
    ['lib', { base: { [ROUTE]: MOD(), [LIB]: LIB0 }, head: { [LIB]: LIB1 } }]];
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['fast-import', '--quiet'], cases.flatMap(([k, fx]) => [...commitOf(`${k}/base`, fx.base), ...commitOf(`${k}/head`, fx.head, `${k}/base`)])
    .concat(commitOf('shape/base', { [SERVER]: DASH(HOME) }), ...SHAPES.map(([, line], k) => commitOf(`shape${k}/head`, { [SERVER]: DASH(line) }, 'shape/base'))).join('\n'));
  return dir;
})();
// serve's own near-miss: a helper run from a setInterval refresher, and a call in serve that only moved
const SRV = (lines, get) => ['// a dashboard server (fixture)', 'import http from \'node:http\';', 'import { spawnSync } from \'node:child_process\';', 'export function createDashboard() {',
  '  const gitHead = () => spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { encoding: \'utf8\' }).stdout.trim();', ...lines, '  const serve = async (req, res) => {', ...get, '    res.end(\'no\');', '  };', '  return http.createServer(serve);', '}', ''].join('\n');
const HP1Serve = { base: { [SERVER]: SRV([], ['    if (req.method === \'GET\') { res.end(gitHead()); return; }']) },
  head: { [SERVER]: SRV(['  const branchOf = () => spawnSync(\'git\', [\'branch\', \'--show-current\'], { encoding: \'utf8\' }).stdout.trim();', '  let branch = \'\';', '  setInterval(() => { branch = branchOf(); }, 60000);'],
    ['    if (req.method === \'GET\') {', '      res.setHeader(\'x-branch\', branch);', '      res.end(gitHead());', '      return;', '    }']) } };
/** HP1 alone over case k's head against its base */
const check = (k, base = k) => slopCheck({ repo: repoOf(), base: `${base}/base`, head: `${k}/head`, rules: [HP1] });
/** RM-b-105: a code-graph walk is a start of norn-code (codegraph.mjs io.code, its one spawnSync): f's result and the norn-code starts it
 *  made, by a spy on spawnSync the engine's named import sees (syncBuiltinESMExports), undone after. This file's own git starts pass uncounted */
const walks = f => {
  const orig = cp.spawnSync; let n = 0;
  cp.spawnSync = function (...a) { if (path.basename(String(a[0])).startsWith('norn-code')) n++; return orig.apply(this, a); }; syncBuiltinESMExports();
  try { const r = f(); return { r, n }; } finally { cp.spawnSync = orig; syncBuiltinESMExports(); }
};
const lineOf = (text, part) => text.split('\n').findIndex(l => l.includes(part)) + 1;

test('HP1 data: WARN, kind hotpath, the six process starts, depth 6, serve and every route module\'s GET the handlers, the log reads at depth 1; explain names what it cannot see', () => {
  assert.equal(HP1.level, 'WARN'); assert.equal(HP1.kind, 'hotpath'); assert.equal(HP1.depth, 6);
  assert.deepEqual(HP1.calls, ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'execSync', 'fork']);
  assert.deepEqual(HP1.handlers, [`${SERVER}:serve`, 'engine/dash/routes/*.mjs:GET']);
  assert.deepEqual(HP1.reads, ['readEvents', 'loadState', 'loadShared', 'copyItems', 'readFileSync(?=\\s*\\([^)\\n]*\\.jsonl)']);
  const e = HP1.explain, all = JSON.stringify(e);
  assert.match(e.what, /a dashboard request handler reaches a process start/i); assert.match(e.what, /GET entry of a route module's table/);
  assert.match(e.why, /about 200 ms on Windows/); assert.match(e.why, /blocks or delays every other request/); assert.match(e.why, /one call below/);
  assert.match(e.fix, /refresher on a timer and read its cached result/);
  for (const re of [/`ambiguous`/, /`method-unique`/, /import\(\)/, /realpath/, /engine\/dash\/budgets\.json/]) assert.match(all, re);
});

test('HP1 hit (red row 1): a GET of a route module that newly calls a helper running spawnSync is one new WARN at the route line, naming the chain', () => {
  const fx = HP1.fixture.hit, { r, n } = walks(() => check('hit')), news = r.findings.filter(f => f.new);
  assert.ok(n >= 1, `${n} norn-code start(s): the first check of a commit walks its graph, so the count sees a walk`);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  const [f] = news;
  assert.equal(f.level, 'WARN'); assert.equal(f.file, ROUTE); assert.equal(f.line, lineOf(fx.head[ROUTE], '\'GET /api/x\''));
  assert.match(f.msg, /^GET \/api\/x -> helper -> spawnSync/);
  assert.deepEqual(r.blocks, [], 'HP1 is WARN: it holds nothing');
});

test('HP1 miss (red row 2): the same helper run from the module\'s refresh step is no finding', () => {
  const r = check('miss');
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
});

for (const [k, [mod, chains]] of Object.entries(ROWS)) test(`HP1 on a route module (${k}): ${chains.length} new WARN`, () => {
  const r = check(k), news = r.findings.filter(f => f.new), text = MOD(mod), changed = Object.values(mod)[0];
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, chains.length, JSON.stringify(r.findings, null, 1));
  news.forEach((f, i) => { assert.equal(f.level, 'WARN'); assert.equal(f.file, ROUTE); assert.equal(f.line, text.split('\n').indexOf(changed) + 1); assert.match(f.msg, chains[i]); });
});

test('HP1 red row 4: a branch that changes no route module and adds no start runs no code-graph walk (well under 3 s)', () => {
  const { n } = walks(() => check('lib'));   // the rule's first read of this commit: no row asked for its graph before, so a walk would start norn-code
  assert.equal(n, 0, `${n} norn-code start(s): no route module changed, so no graph is walked`);
  const t = Date.now(), r = check('lib'), ms = Date.now() - t;
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
  assert.ok(ms < 3000, `${ms} ms`);
});

test('HP1 on serve: a helper run from a setInterval refresher, and a call in serve that only moved, are no new finding', () => {
  const r = check('servemiss');
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 1));
});

for (const [k, [name, line, chain]] of SHAPES.entries()) test(`HP1 on server.mjs's shape: ${name} is exactly one new WARN at the line`, () => {
  const head = DASH(line), r = check(`shape${k}`, 'shape'), news = r.findings.filter(f => f.new);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  assert.equal(news[0].level, 'WARN'); assert.equal(news[0].line, head.split('\n').indexOf(line) + 1); assert.match(news[0].msg, chain);
});
