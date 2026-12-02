// RM-a-92 code-use S2: `norn code use [<file>] | fold` (engine/lib/codeusecli.mjs through codecli.mjs codeCmd) and the tick's
// tickUse. Two real `norn code use fold` processes started together count every run once (over the same slots, and over different
// slots of one day); the text form's first line says what the numbers are and names what was skipped; no store is exit 3.
// reads: engine/lib/codeusecli.mjs, engine/lib/codeusestore.mjs, engine/lib/codemapgraph.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { slotFile, useDir } from '../engine/lib/codeuse.mjs';
import { useAt, USE_STORE } from '../engine/lib/codeusestore.mjs';
import { mapRedrawDue } from '../engine/lib/codeusecli.mjs';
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
