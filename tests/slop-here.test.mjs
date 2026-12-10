// slop-here S1: a hand `norn slop check` stored at the run's head does not stand in for the run's own check when a voice is routed (the
// run end's voice read was skipped on 106 of 592 run ends); `norn slop check` inside a run reads the run's state and project (shared.mjs `where`);
// a rule that could not run and holds nothing gets one row per reason before the summary; slop-unrun S1: a model rule where no voice is
// routed is not asked - one row names them, the could-not-run list does not. Temp repos and states, the fake voice only.
// reads: engine/lib/slop/runend.mjs, engine/lib/slop/cli.mjs, engine/bin/cmd/libs.mjs, engine/lib/slop/host.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { voiceRoute } from '../engine/lib/slop/voice.mjs';
import { hostWrite, slopChecks } from '../engine/lib/slop/host.mjs';
import { endCheck, checkBranch } from '../engine/lib/slop/runend.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { noToolRules } from './helpers/slop.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
function repoOf() {
  const dir = mkTmp('slop-here-'), put = (f, t) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); };
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@t'); git(dir, 'config', 'user.name', 't'); git(dir, 'config', 'core.autocrlf', 'false');
  put('src/a.mjs', 'export const a = 1;\n'); put('src/b.mjs', 'export const b = 1;\n'); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/h'); put('src/a.mjs', 'export const a = 2;\n'); git(dir, 'commit', '-q', '-am', 'head');
  return dir;
}
// the check `norn slop check --project P` stores minutes before `norn done` (cli.mjs's check verb): this branch, head and rule set, no run
function handCheck() {
  const repo = repoOf(), state = mkTmp('slop-here-state-'), pd = noToolRules(mkTmp('slop-here-proj-')), c = checkBranch({ repo, state, projectDir: pd });
  hostWrite(state, { type: 'check', branch: c.branch, base: c.base, head: c.result.head, hash: c.result.hash, blocks: c.result.blocks, findings: c.result.findings });
  return { repo, state, pd };
}
function withFake(f) {
  const ans = path.join(mkTmp('slop-here-ans-'), 'answer.md'), was = process.env.FAKE_RESULT;
  fs.writeFileSync(ans, JSON.stringify({ findings: [] })); process.env.FAKE_RESULT = ans;
  try { return f(); } finally { if (was === undefined) delete process.env.FAKE_RESULT; else process.env.FAKE_RESULT = was; }
}

test('a hand check stored at this head does not stand in when a voice is routed', () => withFake(() => {
  const { repo, state, pd } = handCheck(), voice = voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' });
  const one = endCheck({ repo, state, projectDir: pd, voice, lane: 'h', run: 'RUN-1' });
  assert.ok(one.result, 'the run checks the head itself: the voice reads');
  assert.equal(slopChecks(state).length, 2); assert.equal(one.check.voice_reads, 1, 'the run end counts its one read');
  const two = endCheck({ repo, state, projectDir: pd, voice, lane: 'h', run: 'RUN-1' });
  assert.equal(two.result, null, 'the run end reads the check norn done stored with the voice'); assert.equal(slopChecks(state).length, 2);
}));

test('with no voice routed the stored check is reused', () => {
  const { repo, state, pd } = handCheck(), c = endCheck({ repo, state, projectDir: pd, voice: null, lane: 'h', run: 'RUN-1' });
  assert.equal(c.result, null); assert.equal(slopChecks(state).length, 1, 'nothing stored again');
});

// a run: its state holds runs/<RUN>.spec.json (ctx_from = the project file) and the code signals K27 reads; the spawn's env has no META_*
// but META_ROOT and, inside the run, META_RUN_STATE + META_RUN_ID
function slopIn(inRun) {
  const repo = repoOf(), root = mkTmp('slop-here-root-'), state = mkTmp('slop-here-run-state-'), pf = path.join(noToolRules(root), 'project.json');
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'k', root: repo.replace(/\\/g, '/'), ledger: '${root}/L.md', briefs_dir: '${root}', policy: {} }));
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true }); fs.writeFileSync(path.join(state, 'runs', 'RUN-7.spec.json'), JSON.stringify({ ctx_from: pf }));
  fs.mkdirSync(path.join(state, 'code'), { recursive: true });
  fs.writeFileSync(path.join(state, 'code', 'signals.json'), JSON.stringify({ at: '2026-01-02T00:00:00.000Z', sha: 'abcdef012345', basis: 'measured', files: { 'src/a.mjs': { landings: 10, partners: [{ file: 'src/b.mjs', shared: 8, share: 0.8, landings: 10 }] } } }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('META_')));
  return spawnSync(process.execPath, [NORN, 'slop', 'check'], { cwd: repo, env: { ...env, META_ROOT: root, ...(inRun ? { META_RUN_STATE: state, META_RUN_ID: 'RUN-7' } : {}) }, encoding: 'utf8', windowsHide: true });
}
const sumOf = o => o.split('\n').find(l => l.startsWith('slop check: ')) ?? '';
const unrunOf = o => (sumOf(o).match(/; could not run: ([^;]*)/)?.[1] ?? '').split(' ').filter(Boolean);

test('`norn slop check` inside a run reads the run\'s state', () => {
  const r = slopIn(true), o = r.stdout;
  assert.match(sumOf(o), /; ran: [^;]*\bK27\b/, o + r.stderr); assert.ok(!unrunOf(o).includes('K27'), o);
  assert.match(o, /^shadow WARN K27 `src\/a\.mjs/m, 'the companion read the run\'s signals');
  const out = slopIn(false).stdout;
  assert.ok(unrunOf(out).includes('K27'), out); assert.doesNotMatch(sumOf(out), /; ran: [^;]*\bK27\b/);
});

test('a model rule is not asked where no voice is routed, and the check says so in one row', () => {
  const o = slopIn(true).stdout, lines = o.split('\n'), rows = lines.filter(l => l.startsWith('could not run '));
  const m = lines.filter(l => l.startsWith('M1 '));
  assert.deepEqual(m, ['M1 M2 M3 M4 M5 M6: read at the run end, not here'], o);
  assert.ok(lines.indexOf(m[0]) < lines.findIndex(l => l.startsWith('slop check: ')), 'the row comes before the summary');
  for (const id of ['M1', 'M2', 'M3', 'M4', 'M5', 'M6']) assert.ok(!unrunOf(o).includes(id), `${id} is not on the summary's could-not-run list`);
  assert.doesNotMatch(o, /no second voice/, 'nothing failed: the by-design sentence is gone');
  assert.equal(new Set(rows.map(l => l.split(': ').slice(1).join(': '))).size, rows.length, 'one row per reason');
});
