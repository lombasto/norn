// One chop at a time (engine/lib/slop/chop.mjs): what the finders call a target, whose turn it is, what holds the next one, the brief, and the
// start - by the daily report, by hand (`norn slop chop`), refused, skipped - and rule G4, which refuses a chop that does not shrink the code,
// in every check of its branch. Temp repos and state dirs only; the code graph and the CLI that queues a run are stand-ins, so no run is ever started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp } from './helpers/tmp.mjs';
import { noToolRules } from './helpers/slop.mjs';
import { emptyRepo, fastImport } from './helpers/git-fast.mjs';
import { queuedRun, refusedRun } from './helpers/run-result.mjs';
import { CHOP, CHOP_KINDS, chopTargets, chopsOf, pickChop, chopWait, chopBrief, lookForChop, skipChop, startChop, dailyChop } from '../engine/lib/slop/chop.mjs';
import { loadRules, slopCheck, fixtureFault, gitRun } from '../engine/lib/slop/check.mjs';
import { doorCheck } from '../engine/lib/slop/door.mjs';
import { endCheck } from '../engine/lib/slop/runend.mjs';
import { slopCmd } from '../engine/lib/slop/cli.mjs';
import { growsCode } from '../engine/lib/slop/growth.mjs';
import { RANK_FILE } from '../engine/lib/coderank.mjs';
import { writeSignals } from '../engine/lib/codesignals.mjs';
import { parseReady } from '../engine/lib/ready.mjs';
import { loadState, record } from '../engine/lib/records.mjs';

const NOW = Date.parse('2026-12-25T15:00:00Z'), DAY = 864e5, iso = daysAgo => new Date(NOW - daysAgo * DAY).toISOString();
const START = { mjs: "spawnSync('git', ['log']);\n", py: "subprocess.run(['git', 'log'], check=True)\n", rs: 'Command::new("git").arg("log");\n' };
const fn = (name, line, end_line, hash, tokens = 50) => ({ name, kind: 'function', line, end_line, hash, tokens });
const fixes = (landings, n_90d, last) => ({ landings, fixes: { n_90d, last: [{ day: iso(last).slice(0, 10), sha: 'abc1234', subject: 'fix: again' }] } });

/** a project whose main holds one target or two of each kind, and beside each something that looks like one and is none */
function world({ subdir = '', policy = {} } = {}) {
  const t = mkTmp('meta-chop-'), root = path.join(t, 'repo'), state = path.join(t, 'state', 'k'), at = f => (subdir ? `${subdir}/${f}` : f);
  const files = { 'lib/dead.mjs': 'export const dead = 1;\n', 'lib/a.mjs': 'export const a = 1;\n', 'lib/b.mjs': 'export const b = 1;\n', 'x/build.mjs': 'export const same = 1;\n', 'y/build.mjs': 'export const same = 1;\n',
    'tests/a.test.mjs': START.mjs, 'lib/npm.mjs': "execFileSync('npm', ['ci']);\n", ...Object.fromEntries(['mjs', 'mjs', 'mjs', 'mjs', 'mjs', 'mjs', 'mjs', 'mjs', 'py', 'rs'].map((e, i) => [`lib/s${i}.${e}`, START[e].repeat(i ? 1 : 2)])) };
  const [tip] = fastImport(emptyRepo(root, { autocrlf: false }), [{ ref: 'main', msg: 'base', files: { ...Object.fromEntries(Object.entries(files).map(([f, x]) => [at(f), x])), ...(subdir ? { 'other/z.mjs': START.mjs } : {}) } }]);
  for (const d of [path.join(state, 'code'), path.join(root, subdir)]) fs.mkdirSync(d, { recursive: true });   // the checkout has the project's folder
  const use = { runs: 4000, since: '2026-12-01' };
  fs.writeFileSync(path.join(state, 'code', RANK_FILE), JSON.stringify({ measured: { use: true }, rows: [{ file: 'lib/dead.mjs', lines: 120, readings: ['delete'], use }, { file: 'lib/gone.mjs', lines: 900, readings: ['delete'], use }, { file: 'lib/a.mjs', lines: 900, readings: ['split'], use }] }));
  writeSignals(state, { fixes: { status: 'measured' }, files: { 'lib/a.mjs': fixes(10, 9, 2), 'lib/b.mjs': fixes(30, 9, 2), 'lib/dead.mjs': fixes(9, 9, 40), 'lib/npm.mjs': fixes(3, 3, 1) } });
  const both = [fn('load', 1, 30, 'h1'), fn('save', 31, 45, 'h2')], defs = { 'lib/a.mjs': [...both, fn('tiny', 46, 99, 'h3', 5)], 'lib/b.mjs': [...both, fn('tiny', 46, 99, 'h3', 5)], 'x/build.mjs': [fn('sha', 1, 80, 'h4')], 'y/build.mjs': [fn('sha', 1, 80, 'h4')] };
  const symbolsOf = () => ({ ok: true, files: Object.fromEntries(Object.entries(defs).map(([f, d]) => [at(f), { defs: d }])) });
  const p = { name: 'k', file: path.join(t, 'project.json'), root, policy, briefs_dir: path.join(t, 'briefs'), lane_defaults: { worktree: path.join(t, 'wt', '${lane}'), notes: path.join(t, 'notes', '${lane}', 'NOTES.md') }, ...(subdir ? { subdir } : {}) };
  return { state, root, tip, p, symbolsOf, look: (o = {}) => chopTargets({ repo: root, state, subdir, tip, now: NOW, symbolsOf, ...o }) };
}

for (const subdir of ['', 'app']) test(`the finders: a target of each kind, its size and its words${subdir ? '; a monorepo project sees its own folder' : ''}`, () => {
  const { rows, why } = world({ subdir }).look();
  assert.deepEqual(why, []);
  assert.deepEqual(rows.map(r => [r.kind, r.key, r.size, r.words]), [
    ['never', 'lib/dead.mjs', 120, '`lib/dead.mjs` never runs: 120 lines, not called once in 4,000 counted runs since 2026-12-01'],
    ['copies', 'lib/a.mjs lib/b.mjs', 45, '`lib/a.mjs` and `lib/b.mjs` hold the same 2 functions: 45 lines too many'],
    ['copies', 'starts:git', 11, '`git` is started directly from 11 places in 10 files'],
    ['fixes', 'lib/a.mjs', 9, '`lib/a.mjs` keeps needing fixes: 9 landings fixed it in 90 days, the last on 2026-12-23']],
  'not: a file that is gone from main, a function of a few tokens, a file that stands twice byte for byte, a test, a program two files start, a busy file, one fixed long ago');
  assert.deepEqual(rows[1].facts, ['`load` (30 lines): lib/a.mjs:1, lib/b.mjs:1', '`save` (15 lines): lib/a.mjs:31, lib/b.mjs:31']);
  assert.equal(rows[2].facts[0], '`lib/s0.mjs`: 2'); assert.equal(rows[3].facts[0], '2026-12-23 abc1234 fix: again');
});

test('a finder with nothing to read, or one that fails, says so and stops no other', () => {
  const w = world(), kinds = r => [...new Set(r.rows.map(x => x.kind))];
  const torn = w.look({ symbolsOf: () => { throw new Error('the index is torn\nat x'); } });
  assert.deepEqual([torn.why, kinds(torn)], [['sameFunctions: the index is torn'], ['never', 'copies', 'fixes']]);
  const bare = w.look({ state: mkTmp('meta-chop-bare-'), symbolsOf: () => ({ ok: false, why: 'norn-code is not built' }) });
  assert.deepEqual([bare.why, kinds(bare)], [['no run is counted here (`norn code rank`)', 'no code graph: norn-code is not built', 'no code signals stored (`norn code history`)'], ['copies']]);
});

test('the pick: the kind that waited longest, in it the biggest; a target started or skipped has 90 quiet days', () => {
  const T = (kind, key, size) => ({ kind, key, size }), rows = [T('never', 'n1', 10), T('never', 'n2', 30), T('copies', 'c1', 5), T('fixes', 'f1', 9), T('fixes', 'f2', 8)], started = [], got = [];
  for (let day = 0; day < 6; day++) { const t = pickChop(rows, { started, skipped: [] }, NOW + day * DAY); got.push(t?.key ?? null); if (t) started.push({ ...t, at: iso(-day) }); }
  assert.deepEqual(got, ['n2', 'c1', 'f1', 'n1', 'f2', null], 'each kind has its turn; copies has no target left on the fifth day; then nothing');
  const after = days => pickChop([T('never', 'n1', 10)], { started: [], skipped: [{ kind: 'never', key: 'n1', at: iso(days) }] }, NOW)?.key ?? null;
  assert.deepEqual([after(CHOP.quiet_days - 1), after(CHOP.quiet_days + 1)], [null, 'n1']);
});

test('what holds the next chop: the limit of the week, none by itself at 0, and one at a time until its work is merged', () => {
  const pol = n => ({ slop: { chops_per_week: n } }), started = [{ lane: 'chop-1-x', at: iso(8) }, { lane: 'chop-2-y', at: iso(3) }], run = (state, id = 'RUN-1') => ({ [id]: { kind: 'run', id, state, data: { lane: 'chop-2-y' } } });
  const dlv = (...evs) => ({ 'DLV-1': { kind: 'deliverable', state: 'open', history: [{ ev: 'done', data: { run: 'RUN-1' } }, ...evs.map(ev => ({ ev, data: {} }))] } });
  const wait = (p, items = {}, dlvs = {}) => chopWait('no-state', p, started, { now: NOW, items, dlvs });
  assert.equal(wait(pol(2)), null, 'one in the last 7 days, two allowed');
  assert.equal(wait(pol(1)), '1 started in the last 7 days, the limit is 1');
  for (const p of [{}, pol(0), { slop: { enabled: false, chops_per_week: 2 } }]) assert.match(wait(p), /^chops start by hand only/);
  const on = 'chop-2-y is still on its way, and chops go one at a time';
  assert.deepEqual([wait(pol(2), run('queued')), wait(pol(2), run('running')), wait(pol(2), run('exited'), dlv())], [on, on, on]);
  assert.equal(wait(pol(2), run('exited'), dlv('merged')), null, 'merged');
  assert.equal(wait(pol(2), run('exited')), null, 'a run that kept the code has nothing to merge');
});

test('the brief: its Ready lines are whole, it is a chop to the queue, and each kind has its own check and cut', () => {
  const { rows } = world().look(), texts = rows.map(r => chopBrief(r, 'chop-1-x', { dir: '', remote: 'origin', main: 'main', notes: 'C:/n/NOTES.md' }));
  for (const [i, text] of texts.entries()) {
    const r = parseReady(text), f = path.join(mkTmp('meta-chop-b-'), 'b.md');
    assert.deepEqual([r.missing, r.scope, r.builds_on, r.chop], [[], ['**'], [], rows[i].words]);
    fs.writeFileSync(f, text); assert.equal(growsCode({ lane: 'chop-1-x', stage: 'S1', brief: f }), false, 'the growth limit lets it start');
    for (const l of [`# chop-1-x: ${rows[i].words}`, `- ${rows[i].facts[0] ?? '`git fetch origin`, then `git merge --ff-only origin/main`: cut the main of today.'}`, 'Notes: C:/n/NOTES.md']) assert.ok(text.split('\n').includes(l), l);
  }
  assert.equal(new Set(texts.map(t => t.split('## The cut')[1].split('\n')[1])).size, 4);
});

test('the daily look starts the target: its lane, its brief, its queued run; a refusal is kept with the target, and the next try takes the same lane', () => {
  const w = world({ policy: { slop: { chops_per_week: 2 } } }), calls = [], cli = r => a => { calls.push(a); return r; }, o = r => ({ now: NOW, symbolsOf: w.symbolsOf, cli: cli(r) }), words = '`lib/dead.mjs` never runs: 120 lines, not called once in 4,000 counted runs since 2026-12-01';
  assert.equal(dailyChop({ ...w.p, policy: {} }, w.state, o(queuedRun('RUN-7'))), `chop: next: ${words}; not started: chops start by hand only (Settings: Chops in 7 days is 0)`);
  assert.equal(calls.length, 0);
  assert.equal(dailyChop(w.p, w.state, o(refusedRun({ kind: 'cap', text: 'no slot' }))), 'chop: could not start chop-1-dead: no slot');
  assert.deepEqual([chopsOf(w.state).next.refused, chopsOf(w.state).next.target.key, chopsOf(w.state).started], ['chop-1-dead: no slot', 'lib/dead.mjs', []]);
  assert.equal(dailyChop(w.p, w.state, o({ code: 2, stdout: '', out: 'usage: norn run\nerror: no claude executable' })), 'chop: could not start chop-1-dead: error: no claude executable', 'the last line is the error');
  assert.equal(dailyChop(w.p, w.state, o(queuedRun('RUN-7'))), `chop: chop-1-dead queued (RUN-7): ${words}`);
  const flag = k => calls.at(-1)[calls.at(-1).indexOf(k) + 1], lane = loadState(w.state).items['L:chop-1-dead'];
  assert.deepEqual(['--executor', '--class', '--lane', '--stage', '--priority', '--project', '--state', '--as'].map(flag), ['claude', 'critical_implementation', 'chop-1-dead', 'S1', 'P2', w.p.file, w.state, 'tick']);
  assert.deepEqual([lane.state, lane.history[0].by, fs.existsSync(path.join(lane.data.worktree, 'lib', 'dead.mjs'))], ['active', 'tick', true]);
  assert.equal(parseReady(fs.readFileSync(flag('--brief'), 'utf8')).chop, words);
  const s = chopsOf(w.state).started;
  assert.deepEqual(s.map(({ kind, key, lane: l, run, by }) => [kind, key, l, run, by]), [['never', 'lib/dead.mjs', 'chop-1-dead', 'RUN-7', 'tick']]);
  const { next } = chopsOf(w.state); assert.deepEqual([next.target.key, next.refused], ['lib/a.mjs lib/b.mjs', undefined], 'the page offers the one after it at once, not the one that has just started');
  assert.equal(lookForChop(w.p, w.state, { now: Date.now(), symbolsOf: w.symbolsOf }).target.key, 'lib/a.mjs lib/b.mjs', 'the next look: the turn of the next kind');
});

test('a monorepo project: the run may cut in the project folder only, and its brief starts there; a repo with no remote gives it its own main', () => {
  const w = world({ subdir: 'app' }), look = lookForChop(w.p, w.state, { now: NOW, symbolsOf: w.symbolsOf }), calls = [];
  assert.deepEqual(startChop(w.p, w.state, look, { by: 'owner', cli: a => { calls.push(a); return queuedRun('RUN-1'); } }), { lane: 'chop-1-dead', run: 'RUN-1' });
  const text = fs.readFileSync(calls[0][calls[0].indexOf('--brief') + 1], 'utf8');
  assert.deepEqual(parseReady(text).scope, ['app/**']);
  assert.deepEqual(text.split('## First\n')[1].split('\n').slice(0, 2), ['- `git merge --ff-only main`: cut the main of today.', '- `cd app`: the paths and the commands of this brief start in that folder.']);
});

test('norn slop chop: shows the next one and what holds it; --start and --skip act on the target the caller read, or on none', () => {
  const w = world(), runs = [], ask = (...a) => { const out = [], code = slopCmd(['chop', ...a], { env: {}, out: l => out.push(l), err: l => out.push(l), where: () => ({ project: w.p, state: w.state }), cli: x => { runs.push(x); return queuedRun('RUN-3'); } }); return { code, out }; };
  const a = ask();
  assert.equal(a.code, 0); assert.match(a.out[0], /^next: `lib\/dead\.mjs` never runs/); assert.match(a.out.at(-1), /^chops start by hand only/);
  for (const [did, ...act] of [['started', '--start'], ['skipped', '--skip', 'why']]) { const late = ask(...act, '--target', 'lib/old.mjs');
    assert.deepEqual([late.code, late.out.length, runs.length, chopsOf(w.state).skipped.length], [3, 1, 0, 0]); assert.match(late.out[0], new RegExp(`^refused: not ${did}: the next chop is another one now: \`lib/dead\\.mjs\` never runs`)); }
  assert.deepEqual([ask('--start', '--skip', 'why').code, ask('--skip', ' ').code], [2, 2]);
  const skip = ask('--skip', 'setup needs it', '--target', 'lib/dead.mjs');
  assert.equal(skip.code, 0); assert.match(skip.out[0], /^left alone for 90 days: `lib\/dead\.mjs`/); assert.match(skip.out[1], /^next: /);
  assert.deepEqual(chopsOf(w.state).skipped.map(r => [r.key, r.why, r.by]), [['lib/dead.mjs', 'setup needs it', 'owner']]);
  const go = ask('--start');
  assert.equal(go.code, 0); assert.match(go.out[0], /^chop-1-[a-z-]+: queued \(RUN-3\): /); assert.equal(runs.length, 1);
  assert.equal(slopCmd(['chop'], { env: {}, out: () => {}, err: () => {}, where: () => null }), 2, 'no project named');
  w.p.policy = { slop: { enabled: false } }; for (const a of [[], ['--start'], ['--skip', 'why']]) assert.deepEqual(ask(...a), { code: 3, out: ['refused: SloppaChoppa is off for this project (policy.slop.enabled)'] });
  assert.equal(runs.length, 1);
});

test('skipChop: the look goes on to the target after it, and keeps why', () => {
  const w = world(), look = lookForChop(w.p, w.state, { now: NOW, symbolsOf: w.symbolsOf }), after = skipChop(w.state, look, { why: 'w', by: 'owner', now: NOW });
  assert.deepEqual([look.target.key, after.target.key, chopsOf(w.state).next.target.key], ['lib/dead.mjs', 'lib/a.mjs lib/b.mjs', 'lib/a.mjs lib/b.mjs']);
  assert.deepEqual(Object.keys(CHOP_KINDS), ['never', 'copies', 'fixes']);
});

test('the daily report looks for the next chop, and starts none by itself while the setting is 0', () => {
  const w = world(), out = [], code = slopCmd(['daily'], { env: {}, out: l => out.push(l), err: l => out.push(l), where: () => ({ project: w.p, state: w.state }), cli: () => assert.fail('no run may start') });
  assert.deepEqual([code, out.length], [0, 2]); assert.match(out[1], /^chop: next: `lib\/dead\.mjs` never runs: .*; not started: chops start by hand only/);
});

test('rule G4: a branch that is no chop is none of its business; a chop that changes no code has kept its target, a good end', () => {
  const G4 = loadRules().find(r => r.id === 'G4'), fx = G4.fixture.hit, dir = emptyRepo(path.join(mkTmp('meta-chop-g4-'), 'repo'), { autocrlf: false });
  fastImport(dir, [{ ref: 'main', msg: 'base', files: fx.base }, { ref: 'x', from: 0, msg: 'cut', files: fx.head }, { ref: 'kept', from: 0, msg: 'notes', files: { 'NOTES.md': 'why the code stays\n' } }]);
  const found = (head, chop) => slopCheck({ repo: dir, base: 'main', head, rules: [G4], chop }).blocks.map(b => b.msg);
  assert.deepEqual(found('x', true), ['the brief is a chop, and the branch changes the code by +1 net lines: a chop takes out 1 or more']);
  assert.deepEqual([found('x', false), found('kept', true)], [[], []]);
  assert.equal(fixtureFault(G4), null, 'a patch of its threshold can be tried on its fixture');
});

test('every check of a chop\'s branch knows it from the records: the run\'s own, one by hand, the merge door\'s after a landing run; another branch is no chop', () => {
  const w = world(), pd = noToolRules(mkTmp('meta-chop-pd-')), calls = [], out = [];
  const { lane } = startChop(w.p, w.state, lookForChop(w.p, w.state, { now: NOW, symbolsOf: w.symbolsOf }), { by: 'owner', cli: a => { calls.push(a); return queuedRun('RUN-1'); } });
  const { worktree: wt, branch } = loadState(w.state).items[`L:${lane}`].data, brief = calls[0][calls[0].indexOf('--brief') + 1], merge = path.join(path.dirname(brief), 'merge.md');
  const starts = (stage, b) => record(w.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane, stage, brief: b } });
  const grow = f => { fs.writeFileSync(path.join(wt, f), 'export const more = 1;\n'); gitRun(wt, ['add', '-A']); gitRun(wt, ['commit', '-q', '-m', f]); };
  const door = b => doorCheck({ state: w.state, repo: wt, branch: b, head: 'HEAD', projectDir: pd }), held = c => c.open.filter(f => f.rule === 'G4').length, own = () => endCheck({ repo: wt, state: w.state, projectDir: pd, voice: false, lane, run: 'RUN-1' });
  starts('S1', brief); grow('lib/more.mjs');
  assert.equal(held(own()), 1);
  assert.equal(slopCmd(['check', '--repo', wt], { env: {}, out: l => out.push(l), err: l => out.push(l), where: () => ({ project: { ...w.p, project_dir: pd }, state: w.state }) }), 1);
  assert.ok(out.some(l => /^BLOCK G4 /.test(l)), out.join('\n'));
  assert.equal(held(own()), 1, 'the check by hand is the stored one now, and holds the same');
  fs.writeFileSync(merge, '# land it\nScope: **\n'); starts('MERGE', merge); grow('lib/most.mjs');
  assert.deepEqual([door(branch), door('feat/other')].map(d => [d.ran, held(d)]), [[true, 1], [true, 0]]);
});
