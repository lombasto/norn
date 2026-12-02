// RM-b-83 (dash-speed S12): HP1, a process start or a whole event-log read that a dashboard request handler newly reaches, read
// through the code graph's callers. The rule's data (level, sinks, handler, explain), its fixture's hit and near-miss on temp git
// repos, and the chain its finding names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadRules, slopCheck } from '../engine/lib/slop/check.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { rustReady } from './helpers/rust.mjs';

test.before(() => rustReady());   // the rule reads norn-code: a cold build runs here, never in a step
const HP1 = loadRules().find(r => r.id === 'HP1'), SERVER = 'engine/dash/server.mjs';
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const writeTree = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
/** a repo: main = the fixture's base, feat/x = its head */
function repoOf({ base, head }) {
  const dir = mkTmp('meta-hp1-');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  writeTree(dir, base); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/x'); writeTree(dir, head); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', 'head');
  return dir;
}

test('HP1 data: WARN, kind hotpath, the six process starts, depth 6, serve the handler, no log-read walks; explain names what the graph cannot see', () => {
  assert.equal(HP1.level, 'WARN'); assert.equal(HP1.kind, 'hotpath'); assert.equal(HP1.depth, 6);
  assert.deepEqual(HP1.calls, ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'execSync', 'fork']);
  assert.equal(HP1.defs, undefined, 'the log-read walks were blind (the row cap) and cost ~9 s a check: removed, and said so');
  assert.deepEqual(HP1.handlers, [`${SERVER}:serve`]);
  const e = HP1.explain, all = JSON.stringify(e);
  assert.match(e.what, /a dashboard request handler reaches a process start/i); assert.match(e.why, /event-log reads (readEvents, loadState) are not covered/);
  assert.match(e.why, /about 200 ms on Windows/); assert.match(e.why, /blocks or delays every other request/);
  assert.match(e.fix, /refresher on a timer and read its cached result/);
  for (const re of [/ps\.map\(closureCtx\)/, /`ambiguous`/, /`method-unique`/, /import\(\)/, /realpath/, /engine\/dash\/budgets\.json/]) assert.match(all, re);
  assert.doesNotMatch(all, /\d+ ms budget/, 'S2 is not built: the budgets file is cited by name only');
});

test('HP1 hit: a GET branch that newly calls a helper running spawnSync is one new WARN at the call in serve, naming the chain', () => {
  const fx = HP1.fixture.hit, r = slopCheck({ repo: repoOf(fx), base: 'main', rules: [HP1] }), news = r.findings.filter(f => f.new);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  const [f] = news, line = fx.head[SERVER].split('\n').findIndex(l => l.includes('res.end(gitHead())')) + 1;
  assert.equal(f.level, 'WARN'); assert.equal(f.file, SERVER); assert.equal(f.line, line);
  assert.match(f.msg, /serve -> gitHead -> spawnSync/);
  assert.deepEqual(r.blocks, [], 'HP1 is WARN: it holds nothing');
});

test('HP1 miss: the helper run from a setInterval refresher, and a call in serve that only moved, are no new finding', () => {
  const fx = HP1.fixture.miss, r = slopCheck({ repo: repoOf(fx), base: 'main', rules: [HP1] });
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.deepEqual(r.findings.filter(f => f.new), [], JSON.stringify(r.findings, null, 1));
  // the moved call is seen at both sides and paired, not missed: one old finding at its new line
  const old = r.findings.filter(f => !f.new), line = fx.head[SERVER].split('\n').findIndex(l => l.includes('res.end(gitHead())')) + 1;
  assert.deepEqual(old.map(f => [f.file, f.line]), [[SERVER, line]]);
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
for (const [name, line, chain] of [
  ['the start written in the route line', '      if (route === \'/api/home\') { spawnSync(\'git\', [\'rev-parse\', \'HEAD\'], { windowsHide: true }); return send(200, homeOf()); }', /^serve -> spawnSync/],
  ['the route line newly calling a helper closure that starts it', '      if (route === \'/api/home\') return send(200, { ...homeOf(), head: gitHead() });', /^serve -> gitHead -> spawnSync/],
]) test(`HP1 on server.mjs's shape: ${name} is exactly one new WARN at the route line`, () => {
  const head = DASH(line), r = slopCheck({ repo: repoOf({ base: { [SERVER]: DASH(HOME) }, head: { [SERVER]: head } }), base: 'main', rules: [HP1] }), news = r.findings.filter(f => f.new);
  assert.deepEqual(r.ran, ['HP1'], JSON.stringify(r.findings));
  assert.equal(news.length, 1, JSON.stringify(r.findings, null, 1));
  assert.equal(news[0].level, 'WARN'); assert.equal(news[0].line, head.split('\n').indexOf(line) + 1); assert.match(news[0].msg, chain);
});
