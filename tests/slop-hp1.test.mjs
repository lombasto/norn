// RM-b-83 (dash-speed S12): HP1, a process start or a whole event-log read that a dashboard request handler newly reaches, read
// through the code graph's callers. The rule's data (level, sinks, handler, explain), its fixture's hit and near-miss on temp git
// repos, and the chain its finding names.
// reads: engine/lib/slop/rules/HP1.json, engine/lib/codegraph.mjs, engine/code-rs/**
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRules, slopCheck } from '../engine/lib/slop/check.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { rustPart } from './helpers/rust.mjs';

test.before(() => rustPart('code'));   // the rule reads norn-code (not norn-hook): a cold build runs here, never in a step
const HP1 = loadRules().find(r => r.id === 'HP1'), SERVER = 'engine/dash/server.mjs';
// a process start costs ~250 ms on Windows (a checkout-add-commit repo setup took ~3 s), so every case's commits are written into ONE
// repo by one `git fast-import`: per case a base branch and a head branch off it (no work tree: slopCheck reads commits)
const git = (cwd, a, input) => { const r = spawnSync('git', a, { cwd, input, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); };
const commitOf = (ref, files, from) => [`commit refs/heads/${ref}`, 'committer t <t@t> 0 +0000', 'data 1', 'c', ...(from ? [`from refs/heads/${from}`] : []),
  ...Object.entries(files).flatMap(([f, t]) => [`M 100644 inline ${f}`, `data ${Buffer.byteLength(t)}`, t]), ''];
let repo = null;   // the cases: <k>/base and <k>/head for k in hit, miss, shape0, shape1 (the shape cases share the base)
const repoOf = () => repo ??= (() => {
  const dir = mkTmp('meta-hp1-'), { hit, miss } = HP1.fixture, shapeBase = { [SERVER]: DASH(HOME) };
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['fast-import', '--quiet'], [['hit', hit], ['miss', miss]].flatMap(([k, fx]) => [...commitOf(`${k}/base`, fx.base), ...commitOf(`${k}/head`, fx.head, `${k}/base`)])
    .concat(commitOf('shape/base', shapeBase), ...SHAPES.map(([, line], k) => commitOf(`shape${k}/head`, { [SERVER]: DASH(line) }, 'shape/base'))).join('\n'));
  return dir;
})();
/** HP1 alone over case k's head against its base */
const check = (k, base = k) => slopCheck({ repo: repoOf(), base: `${base}/base`, head: `${k}/head`, rules: [HP1] });

test('HP1 data: WARN, kind hotpath, the six process starts, depth 6, serve the handler, no log-read walks; explain names what the graph cannot see', () => {
  assert.equal(HP1.level, 'WARN'); assert.equal(HP1.kind, 'hotpath'); assert.equal(HP1.depth, 6);
  assert.deepEqual(HP1.calls, ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'execSync', 'fork']);
  assert.equal(HP1.defs, undefined, 'the log-read walks were blind (the row cap) and cost ~9 s a check: removed, and said so');
  assert.deepEqual(HP1.handlers, [`${SERVER}:serve`]);
  const e = HP1.explain, all = JSON.stringify(e);
  assert.match(e.what, /a dashboard request handler reaches a process start/i); assert.match(e.why, /event-log reads \(readEvents, loadState\) are not covered/);
  assert.match(e.why, /about 200 ms on Windows/); assert.match(e.why, /blocks or delays every other request/);
  assert.match(e.fix, /refresher on a timer and read its cached result/);
  for (const re of [/ps\.map\(closureCtx\)/, /`ambiguous`/, /`method-unique`/, /import\(\)/, /realpath/, /engine\/dash\/budgets\.json/]) assert.match(all, re);
  assert.doesNotMatch(all, /\d+ ms budget/, 'S2 is not built: the budgets file is cited by name only');
});

test('HP1 hit: a GET branch that newly calls a helper running spawnSync is one new WARN at the call in serve, naming the chain', () => {
  const fx = HP1.fixture.hit, r = check('hit'), news = r.findings.filter(f => f.new);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  const [f] = news, line = fx.head[SERVER].split('\n').findIndex(l => l.includes('res.end(gitHead())')) + 1;
  assert.equal(f.level, 'WARN'); assert.equal(f.file, SERVER); assert.equal(f.line, line);
  assert.match(f.msg, /serve -> gitHead -> spawnSync/);
  assert.deepEqual(r.blocks, [], 'HP1 is WARN: it holds nothing');
});

test('HP1 miss: the helper run from a setInterval refresher, and a call in serve that only moved, are no new finding', () => {
  const r = check('miss');
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.deepEqual(r.findings.filter(f => f.new), [], JSON.stringify(r.findings, null, 1));
  // the moved call is one gitHead() removed and one added in serve: no new call, so its chain is not fresh and the base is never walked
  assert.deepEqual(r.findings, []);
  assert.ok(!r.findings.some(f => /branchOf/.test(f.msg)), 'a refresher on a timer is not a request');
});

// round 2: the shape of the real engine/dash/server.mjs - serve a `const` arrow nested in an exported createDashboard(o), its routes
// one line each; the start written in a route line, and in a helper closure of createDashboard (already there, run by a timer) that
// a route line newly calls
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
  ['the start written in the route line', '      if (route === \'/api/home\') { spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { windowsHide: true }); return send(200, homeOf()); }', /^serve -> spawnSync/],
  ['the route line newly calling a helper closure that starts it', '      if (route === \'/api/home\') return send(200, { ...homeOf(), head: gitHead() });', /^serve -> gitHead -> spawnSync/],
];
for (const [k, [name, line, chain]] of SHAPES.entries()) test(`HP1 on server.mjs's shape: ${name} is exactly one new WARN at the route line`, () => {
  const head = DASH(line), r = check(`shape${k}`, 'shape'), news = r.findings.filter(f => f.new);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  assert.equal(news[0].level, 'WARN'); assert.equal(news[0].line, head.split('\n').indexOf(line) + 1); assert.match(news[0].msg, chain);
});
