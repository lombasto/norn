// SloppaChoppa 2 S2 (the worker hears first): `norn done` checks the run's branch in the worker's own session and refuses a DONE
// with open BLOCK findings or one of the second voice neither fixed nor answered (exit 4, no result); stopped / handoff are never refused;
// the check it ran is stored, and the run end's check (endCheck) reads it instead of checking the same head and rule set again. Temp git repos; K15 (junk names) needs no tool.
// `norn done` runs in a child process: the slop code it drives is declared, not imported (pr-pick S1, DEC-a-794)
// reads: engine/lib/slop/**
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { endCheck } from '../engine/lib/slop/runend.mjs';
import { slopResumes } from '../engine/lib/slop/daily.mjs';
import { record } from '../engine/lib/records.mjs';
import { slopChecks, slopHolds, slopAnswers } from '../engine/lib/slop/host.mjs';
import { voiceRoute } from '../engine/lib/slop/voice.mjs';
import { binOf, sourceHash, CODE_STORE_SCHEMA } from '../engine/lib/rustbin.mjs';
import { doneSlop } from '../engine/bin/cmd/run.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { noToolRules } from './helpers/slop.mjs';

const NORN = path.join(import.meta.dirname, '..', 'engine', 'bin', 'norn.mjs');
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

/**
 * a state with run RUN-1 whose worktree is on feat/x with one junk file (K15 BLOCK) past main. The check runs the real tools; these
 * tests are not about them, so the run's project (pdir) switches every installed one off (noToolRules, DEC-a-810): nothing is installed
 */
function fixture({ policy = {}, stage = 'S1' } = {}) {
  const root = mkTmp('meta-done-slop-'), state = path.join(root, 'state'), wt = path.join(root, 'wt'), pdir = noToolRules(path.join(root, 'project'));
  fs.mkdirSync(path.join(state, 'runs'), { recursive: true }); fs.mkdirSync(wt);
  git(wt, 'init', '-q', '-b', 'main'); git(wt, 'config', 'user.email', 't@t'); git(wt, 'config', 'user.name', 't'); git(wt, 'config', 'core.autocrlf', 'false');
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'a');
  git(wt, 'checkout', '-q', '-b', 'feat/x');
  fs.writeFileSync(path.join(wt, 'a.txt.orig'), 'left by a merge\n'); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', 'oops');
  fs.writeFileSync(path.join(state, 'runs', 'RUN-1.spec.json'), JSON.stringify({ run: 'RUN-1', lane: 'x', stage, worktree: wt, policy: { ...policy, slop: { ...policy.slop, project_dir: pdir } } }));
  return { root, state, wt, pdir };
}
const norn = ({ root, state, wt, ans }, ...a) => spawnSync(process.execPath, [NORN, ...a], { cwd: wt, encoding: 'utf8', env: { ...process.env, META_ROOT: root, META_RUN_ID: 'RUN-1', META_RUN_STATE: state, META_RESULT_DIR: '', ...(ans ? { FAKE_RESULT: ans } : {}) }, windowsHide: true });
const done = (fx, ...a) => norn(fx, 'done', ...a);
const result = state => path.join(state, 'results', 'RUN-1', 'result.json');

test('norn done with a BLOCK on the branch: the list with what / why / fix and the two ways out, no result, exit 4; fixed: DONE', () => {
  const fx = fixture();
  let r = done(fx);
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /1 BLOCK finding\(s\)[\s\S]*K15 `a\.txt\.orig`[\s\S]*what: [\s\S]*why: [\s\S]*fix: /);
  assert.match(r.stdout, /run `norn done` again/); assert.match(r.stdout, /norn done --outcome stopped --why "slop waiver needed"/);
  assert.match(r.stdout, /DONE refused/);
  assert.equal(fs.existsSync(result(fx.state)), false, 'no result written');
  assert.deepEqual(slopHolds(fx.state)['feat/x'].blocks.map(b => b.rule), ['K15'], 'the check it ran is stored (the hold)');
  git(fx.wt, 'rm', '-q', 'a.txt.orig'); fs.writeFileSync(path.join(fx.wt, 'b.txt'), 'b\n'); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'fix');
  r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /RUN-1 DONE/);
  assert.equal(JSON.parse(fs.readFileSync(result(fx.state), 'utf8')).outcome, 'done');
  assert.equal(slopHolds(fx.state)['feat/x'], undefined, 'the clean check drops the hold');
});

test('norn done with findings of the second voice: refused with the BLOCKs in one list; each fixed or answered by its author: DONE, on the one read', () => {
  const fx = fixture({ policy: { slop: { voice: voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' }) } } });
  const put = text => { fs.writeFileSync(path.join(fx.wt, 'b.mjs'), text); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'b'); };
  put('export const wait = 45000;\nexport const ports = [80, 443];\n');
  fx.ans = path.join(fx.root, 'answer.json');
  fs.writeFileSync(fx.ans, JSON.stringify({ findings: ['export const wait = 45000;', 'export const ports = [80, 443];'].map(quote => ({ rule: 'M6', file: 'b.mjs', quote, why: 'a number nobody can set' })) }));
  let r = done(fx);
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /1 BLOCK finding\(s\)[^]*K15 `a\.txt\.orig`[^]*The second voice, another model, read your diff\. 2 finding\(s\)[^]*M6 `b\.mjs:1`[^]*M6 `b\.mjs:2`[^]*norn slop answer <id> --why/);
  assert.match(r.stdout, /1 open slop BLOCK finding\(s\) and 2 finding\(s\) of the second voice neither fixed nor answered on feat\/x, no result written/);
  const id = rule => r.stdout.match(new RegExp(`${rule} .*\\[([0-9a-f]{16})\\]`))[1], ports = id('M6 `b\\.mjs:2`'), junk = id('K15');
  for (const [a, why] of [[[ports], /answer wants <id> .* and --why/], [[junk, '--why', 'x'], /a BLOCK is fixed or waived, never answered/]]) {
    const bad = norn(fx, 'slop', 'answer', ...a); assert.equal(bad.status, 2, bad.stdout); assert.match(bad.stderr, why);
  }
  git(fx.wt, 'rm', '-q', 'a.txt.orig'); put('export const ports = [80, 443];\n');
  r = done(fx);
  assert.equal(r.status, 4); assert.match(r.stdout, /DONE refused: 1 finding\(s\) of the second voice/); assert.doesNotMatch(r.stdout, /BLOCK|waiver/, 'only the open one, and its own way out');
  const said = norn(fx, 'slop', 'answer', ports, '--why', 'the two ports of the web are no setting');
  assert.equal(said.status, 0, said.stderr); assert.match(said.stdout, /^answered M6 `b\.mjs:1` .*: the two ports of the web are no setting$/m);
  r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal(fs.existsSync(result(fx.state)), true);
  assert.deepEqual(slopAnswers(fx.state).map(a => [a.fp, a.branch, a.run]), [[ports, 'feat/x', 'RUN-1']]);
  assert.deepEqual(slopChecks(fx.state).map(c => c.voice_reads), [1, undefined], 'read once; the last DONE reads the check stored at its head');
});

test('norn done of a landing run: it wrote none of the code, so the second voice does not read it and none of its open findings refuses it', () => {
  const voice = voiceRoute({ project: { policy: { slop: { voice_reader: 'fake' } } }, author: 'claude' }), fx = fixture({ stage: 'resolve', policy: { slop: { voice } } }), line = 'export const wait = 45000;';
  git(fx.wt, 'rm', '-q', 'a.txt.orig'); fs.writeFileSync(path.join(fx.wt, 'b.mjs'), `${line}\n`); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'b');
  const was = process.env.FAKE_RESULT; fx.ans = path.join(fx.root, 'answer.json');
  fs.writeFileSync(fx.ans, JSON.stringify({ findings: [{ rule: 'M6', file: 'b.mjs', quote: line, why: 'a number nobody can set' }] }));
  process.env.FAKE_RESULT = fx.ans;
  try { assert.equal(endCheck({ repo: fx.wt, state: fx.state, projectDir: fx.pdir, voice, lane: 'x', run: 'RUN-0' }).asks.length, 1, 'the run that wrote it left it open'); } finally { if (was === undefined) delete process.env.FAKE_RESULT; else process.env.FAKE_RESULT = was; }
  fs.writeFileSync(path.join(fx.wt, 'c.txt'), 'the merge\n'); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'merge');
  const r = done(fx);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(slopChecks(fx.state).map(c => [c.run, c.voice_reads, c.findings.filter(f => f.voice).length]), [['RUN-0', 1, 1], ['RUN-1', undefined, 1]], 'not read again; the pull request still lists it');
});

test('norn done: stopped and handoff are never refused; slop off for the project = no check', () => {
  const fx = fixture();
  const r = done(fx, '--outcome', 'stopped', '--why', 'slop waiver needed');
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /RUN-1 STOPPED/);
  assert.equal(slopChecks(fx.state).length, 0, 'no check for a STOPPED (the run end checks it)');
  const ho = fixture();
  assert.equal(done(ho, '--outcome', 'handoff', '--handoff', 'half way\n\n## Read next\n- none').status, 0); assert.equal(slopChecks(ho.state).length, 0);
  const off = fixture({ policy: { slop: { enabled: false } } });
  assert.equal(done(off).status, 0); assert.equal(slopChecks(off.state).length, 0);
});

test('endCheck: the run end reads the check norn done stored at this head and rule set, and checks a new head', () => {
  const fx = fixture();
  assert.equal(done(fx).status, 4);
  const c = endCheck({ repo: fx.wt, state: fx.state, projectDir: fx.pdir, lane: 'x', run: 'RUN-1' });
  assert.equal(c.result, null, 'not checked again'); assert.equal(slopChecks(fx.state).length, 1, 'not stored again');
  assert.deepEqual(c.open.map(f => f.rule), ['K15']);
  fs.writeFileSync(path.join(fx.wt, 'b.txt'), 'b\n'); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'more');
  const c2 = endCheck({ repo: fx.wt, state: fx.state, projectDir: fx.pdir, lane: 'x', run: 'RUN-1' });
  assert.ok(c2.result, 'a new head is checked'); assert.equal(slopChecks(fx.state).length, 2);
});

test('slopResumes: the daily report counts the run ends resumed with slop BLOCK findings in the last 7 days', () => {
  const state = mkTmp('meta-done-slop-rs-'), now = Date.parse('2026-11-20T12:00:00Z');
  for (const [id, at] of [['RUN-1', now - 3600e3], ['RUN-2', now - 8 * 864e5]]) {
    record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x' } }, { now: () => new Date(at) });
    record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done' } }, { now: () => new Date(at) });
    record(state, { kind: 'run', ev: 'resume', id, by: 'launcher', data: { next: 'RUN-9', slop: 2 } }, { now: () => new Date(at) });
  }
  assert.equal(slopResumes(state, now), 1, 'the one inside the week');
});

// NORN-DONE-FRESH: `norn done` is the engine on PATH; its stored check reads the code graph (K10) when the worktree holds an imports
// root (rustbin graphReads, the supervisor's condition too). Then norn-code of THIS engine is ensured first, a build announced in one
// line; a part that cannot be had refuses the DONE with rustbin's ONE reason and stores no check. A fake code part in a temp store and
// an injected cargo: no real cargo runs here
const EXE = process.platform === 'win32' ? '.exe' : '';
function codePart(root) {
  const src = path.join(root, 'eng', 'code-rs'), store = path.join(root, 'store');
  fs.mkdirSync(path.join(src, 'src'), { recursive: true }); fs.writeFileSync(path.join(src, 'Cargo.toml'), '[package]\nname = "x"\n'); fs.writeFileSync(path.join(src, 'src', 'main.rs'), 'fn main() {}\n');
  return [{ p: 'code', src, store, exe: binOf('code', { src, store }) }];
}
// the fake binary answers `version` as a built one does (NORN-PART-PROOF): the hash of the sources it was built from
const says = exe => ({ status: 0, stdout: fs.readFileSync(exe, 'utf8') + '\n' });
const graphFixture = () => { const fx = fixture(); fs.mkdirSync(path.join(fx.wt, 'engine')); fs.writeFileSync(path.join(fx.wt, 'engine', 'a.mjs'), 'export const a = 1;\n'); git(fx.wt, 'add', '-A'); git(fx.wt, 'commit', '-q', '-m', 'engine'); return fx; };

test('norn done, the check reads the graph: norn-code is built first, said in one line, then the check runs and is stored', async () => {
  const fx = graphFixture(), parts = codePart(fx.root), outs = [], calls = [];
  const cargo = async args => {
    assert.equal(slopChecks(fx.state).length, 0, 'built before the check');
    calls.push(args); const t = args[args.indexOf('--target-dir') + 1]; fs.mkdirSync(path.join(t, 'release'), { recursive: true }); fs.writeFileSync(path.join(t, 'release', 'norn-code' + EXE), JSON.stringify({ crate: '0.1.0', store_schema: CODE_STORE_SCHEMA, source: sourceHash(parts[0].src) })); return { status: 0 };
  };
  await doneSlop(fx.state, 'RUN-1', s => outs.push(s), s => outs.push(s), { parts, rust: { cargo, cc: () => null, run: says } });
  // a fresh store has no target dir yet: no build state there to call fresh, so no clean (rustbin.mjs plan, CI-47341763753)
  assert.deepEqual(calls.map(a => a[0]), ['build'], 'the build alone (rustbin.mjs plan)');
  assert.match(outs[0], /^norn done: building norn-code \(the code graph .*\) for this engine's sources before the branch check/);
  assert.equal(slopChecks(fx.state).length, 1, 'the check ran and is stored');
});

test('norn done: a check that does not read the graph builds nothing; a part that cannot be had refuses the DONE with the ONE reason and stores no check', async () => {
  const fx = fixture(), outs = [];
  assert.equal(await doneSlop(fx.state, 'RUN-1', s => outs.push(s), s => outs.push(s), { parts: codePart(fx.root), rust: { cargo: () => assert.fail('no graph read: no build'), cc: () => null } }), true, 'K15 still refuses');
  assert.doesNotMatch(outs.join('\n'), /building norn-code/);
  assert.equal(slopChecks(fx.state).length, 1);
  const gx = graphFixture(), gouts = [];
  const refused = await doneSlop(gx.state, 'RUN-1', s => gouts.push(s), s => gouts.push(s), { parts: codePart(gx.root), rust: { cc: () => null, cargo: async a => a[0] === 'clean' ? { status: 0 } : ({ status: 101, stdout: '', stderr: 'error: linker `cc` not found\n' }) } });
  assert.equal(refused, true);
  const all = gouts.join('\n');
  assert.match(all, /norn-code \(the code graph .*\) did not build \(cargo exit 101: error: linker `cc` not found\); build command: cargo build --release --locked /);
  assert.match(all, /RUN-1 DONE refused: the branch check cannot run/);
  assert.doesNotMatch(all, /K10/, 'not a K10 finding');
  assert.equal(slopChecks(gx.state).length, 0, 'no check stored'); assert.equal(slopHolds(gx.state)['feat/x'], undefined);
});
