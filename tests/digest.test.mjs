// NORN-WATCH S1 (DIR-83, DEC-684): `norn digest` - the resume digest. A row is in it while its STATE needs action (one about an ended run
// or a directive for 72 h at most), never gone because someone looked at it. Temp state dirs + fake git only.
// `norn status` runs in a child process: the code it drives is declared, not imported (DEC-a-803)
// reads: engine/lib/status.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { record, recordsFile, loadState } from '../engine/lib/records.mjs';
import { plansProbe } from '../engine/lib/proposals.mjs';
import { digest, digestIds, tryDigest } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';
import { sendMail, checkMail, ackMail } from '../engine/lib/mail.mjs';
import { homesStatus } from '../engine/lib/sync.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const tmp = p => mkTmp(p);
const T0 = Date.parse('2026-11-09T00:00:00Z');
const at = min => () => new Date(T0 + min * 60000);
const fwd = p => String(p).replace(/\\/g, '/').toLowerCase();

// fake git: rev-parse --abbrev-ref HEAD in a worktree -> its branch. "On main" is not git's here: the branches scan's fact (merge-credit MC1)
function fakeGit({ branches = {} } = {}) {
  const g = (repo, args, { allowFail = false } = {}) => {
    g.calls++;
    if (args[0] === 'rev-parse' && args.includes('--abbrev-ref')) { const b = branches[fwd(repo)]; if (b) return b + '\n'; }
    if (allowFail) return null;
    throw new Error('fake git: ' + args.join(' '));
  };
  g.calls = 0;
  return g;
}
const start = (state, min, data = {}) => record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'meta-x', ...data } }, { now: at(min), run: null });
const end = (state, id, min, data = {}) => record(state, { kind: 'run', ev: 'end', id, by: 'launcher', data: { outcome: 'done', exit: 0, ...data } }, { now: at(min), run: null });
const review = (state, id, min, by, refs) => record(state, { kind: 'run', ev: 'review', id, by: 'checkin', data: { refs } }, { now: at(min), run: by });
const ids = rows => rows.map(r => r.id);
// the tick's branches scan says these runs' work is on main (branches.json runs[RUN-n], branches.mjs runOnMain reads it)
const onMain = (state, ...runs) => fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ refs: [], worktrees: [], runs: Object.fromEntries(runs.map(r => [r.id, { own: 1, on_main: 'yes' }])) }));
// the CLI reads the real clock: a CLI test derives its record times from it (minutes since T0, ending ~5 min ago), never T0 itself
const nowMin = () => Math.floor((Date.now() - T0) / 60000) - 10;
const dg = (state, o = {}) => digest(state, {}, { now: T0 + (o.min ?? 120) * 60000, git: o.git || fakeGit(), dlv: o.dlv ?? [] });

test('digest sec 1: a DONE run with an empty review (refs = its reviewer) whose branch is not on main is listed; gone after the merge', () => {
  const state = path.join(tmp('meta-dg1-'), 'state', 'demo');
  const wt = 'C:/wt/ops';
  const w = start(state, 0, { lane: 'meta-ops', worktree: wt });
  end(state, w.id, 30);
  const ck = start(state, 40, { kind: 'checkin', lane: 'checkin' });
  review(state, w.id, 41, ck.id, [ck.id]);
  const real = start(state, 0, { lane: 'meta-y', worktree: 'C:/wt/y' });
  end(state, real.id, 30);
  review(state, real.id, 41, ck.id, ['DEC-1']);   // a review that acted: not "acknowledged, not acted"
  const branches = { [fwd(wt)]: 'feat/meta-ops', 'c:/wt/y': 'feat/y' };
  const d = dg(state, { git: fakeGit({ branches }) });
  assert.deepEqual(ids(d.sections.finished), [w.id]);
  assert.equal(d.sections.finished[0].branch, 'feat/meta-ops');
  assert.equal(d.sections.finished[0].review, 'empty');
  onMain(state, w); assert.deepEqual(ids(dg(state, { git: fakeGit({ branches }) }).sections.finished), []);
  assert.deepEqual(ids(dg(state, { min: 30 + 73 * 60, git: fakeGit({ branches }) }).sections.finished), [], 'older than 72 h: out of the run window');
});

test('digest sec 1: every done deliverable (any age) is listed; merged or parked (not expired) -> not listed; a run its DLV covers is not doubled', () => {
  const state = path.join(tmp('meta-dg2-'), 'state', 'demo');
  const w = start(state, 0, { lane: 'meta-visual', worktree: 'C:/wt/vis' });
  end(state, w.id, 30);
  const row = (id, o = {}) => ({ id, state: 'done', record_state: 'open', park: null, lane: 'meta-visual', branch: 'feat/dash-visual', run: w.id, delivers: 'mocks', days: 30, ...o });
  const git = fakeGit({ branches: { 'c:/wt/vis': 'feat/dash-visual' } });
  assert.deepEqual(ids(dg(state, { git, dlv: [row('DLV-19')] }).sections.finished), ['DLV-19']);
  assert.deepEqual(ids(dg(state, { git, dlv: [row('DLV-19', { state: 'merged' })] }).sections.finished), []);
  assert.deepEqual(ids(dg(state, { git, dlv: [row('DLV-19', { record_state: 'parked', park: { why: 'owner', expired: false } })] }).sections.finished), []);
  assert.deepEqual(ids(dg(state, { git, dlv: [row('DLV-19', { record_state: 'parked', park: { why: 'owner', expired: true } })] }).sections.finished), ['DLV-19']);
  assert.deepEqual(ids(dg(state, { git, dlv: [row('DLV-19', { record_state: 'dropped', dropped: { why: 'not wanted' } })] }).sections.finished), [], 'RM-b-69: dropped = ended, its run not listed either');
});

test('digest sec 1: a run whose worktree is gone is judged by the scan alone, before its first scan it is listed; a merge run makes no commit and never is', () => {
  const state = path.join(tmp('meta-dg2b-'), 'state', 'demo'), git = fakeGit({ branches: {} });
  const m = start(state, 0, { lane: 'x', stage: 'MERGE', worktree: 'C:/gone/merge-1' }), w = start(state, 5, { lane: 'y', stage: 'S1', worktree: 'C:/gone/y' });
  for (const r of [m, w]) end(state, r.id, 30);
  assert.deepEqual(ids(dg(state, { git }).sections.finished), [w.id], 'no scan answer yet: its branch unknown');
  fs.writeFileSync(path.join(state, 'branches.json'), JSON.stringify({ refs: [], worktrees: [], runs: { [m.id]: { own: 0, on_main: 'none' }, [w.id]: { own: 2, on_main: 'no' } } }));
  assert.deepEqual(ids(dg(state, { git }).sections.finished), [w.id]);
});

test('digest sec 4: a crash (exit 143) with no successor is listed with its evidence; gone once a run on the same lane + stage starts', () => {
  const state = path.join(tmp('meta-dg3-'), 'state', 'demo');
  const w = start(state, 0, { lane: 'meta-ckgate', stage: 'GT-1' });
  end(state, w.id, 30, { outcome: 'crash', exit: 143, dirty: 4, external_term: true });
  const other = start(state, 40, { lane: 'meta-ckgate', stage: 'GT-2' });   // another stage is not a successor
  end(state, other.id, 50);
  const d = dg(state);
  assert.deepEqual(ids(d.sections.ended), [w.id]);
  assert.equal(d.sections.ended[0].exit, 143);
  assert.equal(d.sections.ended[0].dirty, 4);
  assert.equal(d.sections.ended[0].external_term, true);
  start(state, 60, { lane: 'meta-ckgate', stage: 'GT-1' });
  assert.deepEqual(ids(dg(state).sections.ended), []);
});

// 22 December: 29 of norn's 52 bad ends stood here for up to 72 h after somebody had dealt with them, and each check-in explained them once more
test('digest sec 4: a bad end somebody dealt with is not listed (a review that acted, a drop, gone on under another id, stopped for good or for other work); one nobody touched, or that waits, is', () => {
  const state = path.join(tmp('meta-dg3b-'), 'state', 'demo'), bad = stage => start(state, 0, { lane: `l-${stage}`, stage }).id;
  const rec = (ev, id, min, data, by = 'controller') => record(state, { kind: 'run', ev, id, by, data }, { now: at(min), run: null }), crash = id => end(state, id, 30, { outcome: 'crash', exit: 1 });
  const ck = start(state, 40, { kind: 'checkin', lane: 'checkin' }).id;
  const acted = bad('acted'), read = bad('read'), dropped = bad('dropped'), went = bad('went'), superseded = bad('superseded'), withdrawn = bad('withdrawn'), waits = bad('waits'), alone = bad('alone');
  for (const id of [acted, read, dropped, went, alone]) crash(id);
  review(state, acted, 41, ck, ['DEC-1']); review(state, read, 41, ck, [ck]);
  rec('drop', dropped, 41, { why: 'not wanted', refs: [] });
  const next = start(state, 45, { lane: 'l-elsewhere', stage: 'other', resume_of: went }).id;   // no run of the same lane and stage: only its own word says it went on
  const kill = (id, intent) => rec('kill', id, 31, { why: 'ruled', intent });
  kill(superseded, { kind: 'superseded', run: next }); kill(withdrawn, { kind: 'withdrawn' }); kill(waits, { kind: 'paused', hand: true });
  assert.deepEqual(ids(dg(state).sections.ended).sort(), [read, waits, alone].sort());
});

test('digest sec 4: a run the sweep closed days later ended when it was lost - out of the window from then on, and a run of its stage started in between took over', () => {
  const state = path.join(tmp('meta-dg3c-'), 'state', 'demo'), H1 = 60, late = { outcome: 'crash', exit: null, outcome_source: 'sweep', why: 'lost: machine rebooted; supervisor and executor gone, no end record' };
  const lost = (id, min) => record(state, { kind: 'run', ev: 'lost', id, by: 'status', data: { why: 'machine rebooted', cause: 'boot' } }, { now: at(min), run: null });
  const old = start(state, 0, { lane: 'l-old', stage: 'S1' }).id, went = start(state, 1, { lane: 'l-went', stage: 'S1' }).id, alone = start(state, 2, { lane: 'l-alone', stage: 'S1' }).id;
  lost(old, 10); lost(went, 40 * H1); lost(alone, 40 * H1);
  start(state, 41 * H1, { lane: 'l-went', stage: 'S1' });
  for (const id of [old, went, alone]) end(state, id, 50 * H1, late);
  const rows = dg(state, { min: 73 * H1 }).sections.ended;
  assert.deepEqual(ids(rows), [alone], 'lost 72 h 50 min ago: out, whenever the sweep closed it; a new run on the stage: nothing waits');
  assert.deepEqual([rows[0].ended, rows[0].hours, rows[0].outcome], [new Date(T0 + 40 * 3600e3).toISOString().replace('.000Z', 'Z'), 33, 'crash'], 'when it was lost, what the end says');
});

test('digest sec 3 + 5: owner_only open questions first (oldest first), then open, then answered; a young directive no DEC / RUN cites', () => {
  const state = path.join(tmp('meta-dg4-'), 'state', 'demo');
  const q = (min, title, data = {}) => record(state, { kind: 'question', ev: 'create', by: 'controller', data: { title, lane: 'x', ...data } }, { now: at(min), run: null });
  const a = q(0, 'plain old');
  const b = q(10, 'owner young', { owner_only: true });
  const c = q(5, 'owner old', { owner_only: true });
  const e = q(1, 'answered');
  record(state, { kind: 'question', ev: 'answer', id: e.id, by: 'owner', data: { text: 'yes', via: 'chat' } }, { now: at(20), run: null });
  assert.deepEqual(ids(dg(state).sections.questions), [c.id, b.id, a.id, e.id]);
  assert.equal(dg(state).sections.questions[0].owner_only, true);
  const dir = record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'make sure Norn keeps work', via: 'chat' } }, { now: at(30), run: null });
  assert.deepEqual(ids(dg(state).sections.directives), [dir.id]);
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'x', question: `${dir.id} how`, choice: 'a', why: '-' } }, { now: at(40), run: null });
  assert.deepEqual(ids(dg(state).sections.directives), []);
});

// one given to a lane three days after its archive read as over from its first minute, so no check-in would have been told of it (17 December)
test('digest sec 5: an order given to a lane before its archive is over; one given after it is listed until somebody acts on it', () => {
  const state = path.join(tmp('meta-dg4o-'), 'state', 'demo'), rec = (e, min) => record(state, e, { now: at(min), run: null }).id;
  const order = (text, min) => rec({ kind: 'directive', ev: 'create', by: 'owner', data: { text, via: 'chat', scope: ['x'] } }, min);
  rec({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, 0);
  order('land it by hand', 10); rec({ kind: 'lane', ev: 'archive', id: 'L:x', by: 'owner', data: { why: 'landed' } }, 20); const after = order('take its last change out again', 30);
  assert.deepEqual(ids(dg(state).sections.directives), [after]);
});

test('digest sec 2: a queued run is listed with its after / inputs; renderDigest names every section and row', () => {
  const state = path.join(tmp('meta-dg5-'), 'state', 'demo');
  const qd = record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'meta-b', not_before: null, after: [{ kind: 'q', id: 'Q-9', state: 'answered' }], inputs: ['DLV-3'] } }, { now: at(0), run: null });
  const d = dg(state);
  assert.deepEqual(ids(d.sections.queued), [qd.id]);
  assert.deepEqual(d.sections.queued[0].inputs, ['DLV-3']);
  const text = renderDigest(d);
  for (const h of ['Finished, not on main', 'Queued + triggers', 'Questions', 'Ended in the last 72 h without a clean successor', 'Directives of the last 72 h with no action']) assert.match(text, new RegExp(h.replace(/[+]/g, '\\+')));
  assert.match(text, new RegExp(qd.id));
});

// "Directives with no action (0) - (none)" stood there while 32 orders in force had none, under a title that said a row leaves only when its target state is reached
test('renderDigest: a section that looks back 72 h says so, and the title does not promise that a row stays until it is settled', () => {
  const state = path.join(tmp('meta-dg5w-'), 'state', 'demo'), w = start(state, 0, { lane: 'l-old', stage: 'S1' }), DONE = start(state, 0, { lane: 'l-done', stage: 'S1' });
  end(state, w.id, 30, { outcome: 'crash', exit: 1 }); end(state, DONE.id, 30, { branch: 'feat/old' });
  record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'an order nobody acted on', via: 'chat' } }, { now: at(30), run: null });
  const L = renderDigest(dg(state, { min: 74 * 60 })).split('\n').filter(l => !l.startsWith('- '));
  assert.deepEqual([L[0], L[1], ...L.slice(4, 6)], ['## Digest 2026-11-12T02:00Z (from the records now; reading a row does not clear it)',
    '### 1 Finished, not on main (runs: the last 72 h) (0)', '### 4 Ended in the last 72 h without a clean successor (0)', '### 5 Directives of the last 72 h with no action (0)']);
});

test('digest replay: the 11-09 records (anonymised replay fixture: synthetic prose, real shape / ids / times) list RUN-1604/1636/1637/1638/1640 and DLV-19 as finished, not on main', () => {
  const state = path.join(tmp('meta-dgr-'), 'state', 'kestrel');
  fs.mkdirSync(state, { recursive: true });
  for (const f of ['runs.jsonl', 'records.jsonl', 'deliverables.jsonl']) fs.copyFileSync(path.join(HERE, 'fixtures', 'digest-1109', f), path.join(state, f));
  // as of 11-09 08:32Z nothing of these lanes was merged: every worktree is on a feature branch, nothing is an ancestor of main
  const git = (repo, args, { allowFail = false } = {}) => {
    if (args[0] === 'rev-parse' && args.includes('--abbrev-ref')) return 'feat/' + path.basename(repo) + '\n';
    if (allowFail) return null;
    throw new Error('offline');
  };
  git.calls = 0;
  const d = digest(state, { root: 'D:/ws/dev/kestrel-mono' }, { now: Date.parse('2026-11-09T08:32:31Z'), git });
  const got = ids(d.sections.finished);
  for (const id of ['RUN-1604', 'RUN-1636', 'RUN-1637', 'RUN-1638', 'RUN-1640', 'DLV-19']) assert.ok(got.includes(id), `${id} missing from ${got.join(' ')}`);
});

test('norn digest --state D [--json]: the CLI prints the digest (read-only: no record written)', () => {
  const state = path.join(tmp('meta-dgc-'), 'state', 'demo');
  const m = nowMin();
  const w = start(state, m, { lane: 'meta-z', stage: 'S1' });
  end(state, w.id, m + 5, { outcome: 'crash', exit: 143 });
  const before = fs.readFileSync(path.join(state, 'runs.jsonl'), 'utf8');
  const env = { ...process.env, META_ROLE: '', META_PROJECT: '', META_RUN_ID: '', CLAUDE_CONFIG_DIR: path.join(state, 'claude') };
  const r = spawnSync(process.execPath, [META, 'digest', '--state', state, '--json'], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).sections.ended.map(x => x.id), [w.id]);
  const t = spawnSync(process.execPath, [META, 'digest', '--state', state], { encoding: 'utf8', env });
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /without a clean successor/);
  const h = spawnSync(process.execPath, [META, 'digest', '--state', state, '--hook'], { encoding: 'utf8', env });
  assert.equal(h.status, 0, h.stderr);
  assert.equal(JSON.parse(h.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(JSON.parse(h.stdout).hookSpecificOutput.additionalContext, new RegExp(w.id));
  // a supervised run (worker / MERGE stage / check-in) started in the main checkout gets no digest injected: interactive only
  for (const extra of [{ META_RUN_ID: 'RUN-9' }, { META_ROLE: 'checkin' }]) {
    const q = spawnSync(process.execPath, [META, 'digest', '--state', state, '--hook'], { encoding: 'utf8', env: { ...env, ...extra } });
    assert.equal(q.status, 0, q.stderr);
    assert.equal(q.stdout, '', JSON.stringify(extra));
  }
  assert.equal(fs.readFileSync(path.join(state, 'runs.jsonl'), 'utf8'), before);
});

test('norn status: STATUS.md carries a ## Digest block and <state>/DIGEST.md is the generated view of the same digest', () => {
  const state = path.join(tmp('meta-dgs-'), 'state', 'demo');
  const m = nowMin();
  const w = start(state, m, { lane: 'meta-s', stage: 'S1' });
  end(state, w.id, m + 5, { outcome: 'crash', exit: 143 });
  const env = { ...process.env, META_ROLE: '', META_PROJECT: '', CLAUDE_CONFIG_DIR: path.join(state, 'claude') };
  const r = spawnSync(process.execPath, [META, 'status', '--state', state, '--budget', path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), '--machine', path.join(state, 'none.json')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const st = fs.readFileSync(path.join(state, 'STATUS.md'), 'utf8');
  assert.match(st, /## Digest/); assert.match(st, new RegExp(`- ${w.id} meta-s S1`));
  assert.match(fs.readFileSync(path.join(state, 'DIGEST.md'), 'utf8'), new RegExp(`${w.id} meta-s S1 exited crash exit=143`));
});

// NORN-WATCH S5 (brief DIGEST GAP): a DEC whose on_runs, or a DEC / DIR whose refs, name the run = acted (no new record kind)
test('S5 digest sec 1: a DONE run with an empty review leaves once a DEC on_runs or a DIR done refs name it', () => {
  const state = path.join(tmp('meta-dg5-'), 'state', 'demo');
  const mk = (lane) => { const w = start(state, 0, { lane, worktree: `C:/wt/${lane}` }); end(state, w.id, 30); return w; };
  const a = mk('meta-a'), b = mk('meta-b'), c = mk('meta-c');
  const ck = start(state, 40, { kind: 'checkin', lane: 'checkin' });
  for (const w of [a, b, c]) review(state, w.id, 41, ck.id, [ck.id]);
  const branches = { 'c:/wt/meta-a': 'feat/a', 'c:/wt/meta-b': 'feat/b', 'c:/wt/meta-c': 'feat/c' };
  assert.deepEqual(ids(dg(state, { git: fakeGit({ branches }) }).sections.finished), [a.id, b.id, c.id]);
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'x', question: 'merge?', choice: 'yes', why: '-', on_runs: [a.id] } }, { now: at(50), run: null });
  const dir = record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'do b', via: 'chat' } }, { now: at(50), run: null });
  record(state, { kind: 'directive', ev: 'done', id: dir.id, by: 'controller', data: { refs: [b.id] } }, { now: at(55), run: null });
  assert.deepEqual(ids(dg(state, { git: fakeGit({ branches }) }).sections.finished), [c.id]);
  // the live 11-09 DECs name their runs in the text (DEC-646: "round 2 RUN-1627 fixed review RUN-1623"): the same cite rule as sec. 5
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'x', question: `merged (${c.id}0 is another run)`, choice: 'ok', why: '-' } }, { now: at(60), run: null });
  assert.deepEqual(ids(dg(state, { git: fakeGit({ branches }) }).sections.finished), [c.id], 'RUN-n0 does not cite RUN-n');
  record(state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'x', question: `merged: round 2 ${c.id} fixed it`, choice: 'ok', why: '-' } }, { now: at(61), run: null });
  assert.deepEqual(ids(dg(state, { git: fakeGit({ branches }) }).sections.finished), []);
});

// NORN-WATCH S5 (brief DIGEST BUG): the end record's branch / head win over the worktree's CURRENT branch (a reused worktree)
test('S5 digest sec 1: the branch + head recorded at the end are preferred; the worktree is the fallback for older runs', () => {
  const state = path.join(tmp('meta-dg6-'), 'state', 'demo');
  const w = start(state, 0, { lane: 'meta-a', worktree: 'C:/wt/reused' });
  end(state, w.id, 30, { branch: 'feat/a', head: 'a1b2c3d' });
  const old = start(state, 0, { lane: 'meta-o', worktree: 'C:/wt/old' });
  end(state, old.id, 30);
  const branches = { 'c:/wt/reused': 'feat/norn-visual', 'c:/wt/old': 'feat/o' };
  let d = dg(state, { git: fakeGit({ branches }) });
  assert.deepEqual(d.sections.finished.map(r => [r.id, r.branch]), [[w.id, 'feat/a'], [old.id, 'feat/o']]);
  onMain(state, w); d = dg(state, { git: fakeGit({ branches }) });
  assert.deepEqual(ids(d.sections.finished), [old.id], 'the run\'s work on main = merged, whatever the branch name is now');
});

test('L-21: a digest that cannot be built is an {error} STATUS prints; a corrupt deliverables or roadmap log is never "nothing to do"', () => {
  const state = path.join(tmp('meta-dge-'), 'state', 'demo'), m = nowMin();
  const w = start(state, m, { lane: 'meta-e', stage: 'S1' });
  end(state, w.id, m + 5, { outcome: 'crash', exit: 143 });
  for (const kind of ['deliverable', 'item']) {
    const f = recordsFile(state, kind);
    fs.writeFileSync(f, '{ torn\n');
    const re = new RegExp(path.basename(f).replace('.', '\.'));
    assert.throws(() => digest(state, {}, { git: fakeGit() }), re, `${kind}: a records error, not an empty section`);
    assert.match(tryDigest(state, {}).error, re);
    fs.rmSync(f);
  }
  fs.writeFileSync(recordsFile(state, 'deliverable'), '{ torn\n');
  const env = { ...process.env, META_ROLE: '', META_PROJECT: '', CLAUDE_CONFIG_DIR: path.join(state, 'claude') };
  const r = spawnSync(process.execPath, [META, 'status', '--state', state, '--budget', path.join(HERE, 'fixtures', 'status', 'BUDGET.json'), '--machine', path.join(state, 'none.json')], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const md = fs.readFileSync(path.join(state, 'STATUS.md'), 'utf8');
  assert.match(md, /## Digest\r\n- could not be built: .*deliverables\.jsonl/);
  // the lane lines read the same log (lanestate.mjs laneWorld): they say it too, never "(no open lane)" from a log that did not parse
  assert.match(md, /## Lanes [^\r\n]*\r\n- could not be built: .*deliverables\.jsonl[^\r\n]*\r\n\r\n/);
});

test('digest collisions: each open row carries the real command - the remedy when a check-in may apply it, else an ask for it', () => {
  const d = tmp('meta-digest-col-');
  const row = (col, kind, grade, remedy) => ({ col, kind, grade, verdict: 'warn', lane: 'web-runs', run: null, other: 'web-nav', why: 'synthetic', files: [], files_n: 0, pick: { remedy, why: 'w' } });
  fs.writeFileSync(path.join(d, 'collide.json'), JSON.stringify({ at: new Date().toISOString(), rows: [row('COL-1', 'territory', 'covers', 'narrow'), row('COL-2', 'territory', 'exclusive', 'narrow'), row('COL-3', 'item', null, 'fold'), row('COL-4', 'item', null, 'part')], handled: [], wide: [] }));
  const dos = p => digest(d, p).sections.collisions.map(r => r.do);
  assert.deepEqual(dos({}), ['norn collide narrow COL-1 --as checkin --why W', 'norn collide ask COL-2 --want narrow --as checkin --why W',
    'norn collide ask COL-3 --want fold --as checkin --why W', 'norn collide part COL-4 --as checkin --why W']);
  assert.equal(dos({ policy: { collide: { apply_by: { exclusive: { narrow: 'checkin' } } } } })[1], 'norn collide narrow COL-2 --as checkin --why W', 'apply_by lowers the cell');
});

// HOME-MAIL S2 (REPORT 3.2): mail waiting for this home's controller is a row with its age until the ack
test('digest mail: each unacked mail for role:controller@<own home> is a row with its age; it stays at the delivery and leaves at the ack', () => {
  const t = tmp('meta-digest-mail-'), dir = id => { const s = path.join(t, id); fs.mkdirSync(s, { recursive: true }); fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify({ id, bare_home: 'a' })); return s; };
  const a = dir('a'), b = dir('b');
  const sync = () => { fs.mkdirSync(path.join(b, 'homes', 'a'), { recursive: true }); fs.copyFileSync(path.join(a, 'mail.jsonl'), path.join(b, 'homes', 'a', 'mail.jsonl')); };
  const m = sendMail(a, { by: 'controller', to: 'role:controller@b', subject: 'for b', body: 'x', urgent: true });
  sendMail(a, { by: 'controller', to: 'role:checkin@b', subject: 'not the controller', body: 'y' });
  sync();
  const now = Date.parse(m.ts) + 12 * 60000 + 3000, mailRows = () => digest(b, {}, { now, git: fakeGit(), dlv: [] }).sections.mail;
  assert.deepEqual(mailRows().map(r => [r.id, r.state, r.age_min, r.urgent, r.from]), [[m.id, 'queued', 12, true, 'role:controller@a']]);
  assert.equal(digest(a, {}, { now, git: fakeGit(), dlv: [] }).sections.mail, undefined, 'not a row on the sending home');
  const out = renderDigest(digest(b, {}, { now, git: fakeGit(), dlv: [] }));
  assert.match(out, /Mail for role:controller@b \(1\)/);
  assert.ok(out.includes(`- ${m.id} queued URGENT from role:controller@a (12 min): for b - norn mail check`), out);
  checkMail(b, { by: 'controller', to: 'role:controller', via: 'cli' });
  assert.deepEqual(mailRows().map(r => [r.id, r.state]), [[m.id, 'delivered']], 'delivered, not acked: still a row');
  ackMail(b, { by: 'controller', id: m.id });
  assert.equal(mailRows(), undefined, 'the row leaves at the ack');
});

// HOME-MAIL S3 (REPORT 3.3): a broken sync rule (a home's heartbeat past 30 min, our mail unacked past 30) is a row while it holds
test('digest sync: a silent home is a row, its late mails are one row together with the unread ones counted, and the text prints both; a fresh receipt clears its row', () => {
  const t = tmp('meta-digest-sync-'), [a, b] = ['a', 'b'].map(id => { const s = path.join(t, id); fs.mkdirSync(path.join(s, 'homes', id === 'a' ? 'b' : 'a'), { recursive: true }); fs.writeFileSync(path.join(s, 'home.json'), JSON.stringify({ id, bare_home: 'a' })); return s; });
  const send = subject => sendMail(a, { by: 'controller', to: 'role:controller@b', subject, body: 'x' }), copy = (from, to, id) => fs.copyFileSync(path.join(from, 'mail.jsonl'), path.join(to, 'homes', id, 'mail.jsonl'));
  const read = send('read there'); copy(a, b, 'a'); checkMail(b, { by: 'controller', to: 'role:controller', via: 'cli' }); copy(b, a, 'b');
  const m = send('ping'), T = Date.parse(m.ts) + 40 * 60000;
  const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const seen = (ms, held = {}) => fs.writeFileSync(path.join(a, 'homes', 'b', 'seen.json'), JSON.stringify({ polled_at: iso(ms), held }));
  fs.writeFileSync(path.join(a, 'seen.json'), JSON.stringify({ polled_at: iso(T), held: {} }));
  seen(T - 35 * 60000);
  const dig = () => digest(a, {}, { now: T, git: fakeGit(), dlv: [] }), late = () => homesStatus(a, { now: T }).broken.filter(r => r.rule === 'mail').map(r => r.why);
  const mails = '- home b: 2 mails of ours not acknowledged there in time (1 of them unread), the oldest 0.7 h: norn sync status names them';
  const L = renderDigest(dig()).split('\n'), h = L.indexOf('### 19 Sync between homes (2)');
  assert.ok(h > 0 && L[h + 1].startsWith('- home b: heartbeat 35 min old (last polled ') && L[h + 2] === mails, L.join('\n'));
  assert.deepEqual(digestIds(dig()).sync, ['b heartbeat', 'b mail']);
  seen(T, { a: { 'mail.jsonl': m.seq } });
  assert.deepEqual(dig().sections.sync.map(r => `- ${r.why}`), [mails], 'fresh heartbeat: that row leaves');
  assert.match(late()[0], new RegExp(`^${read.id} to role:controller@b unacked 40 min .*delivered at b, not acked$`)); assert.match(late()[1], /b holds it/);
  fs.rmSync(path.join(a, 'homes', 'b', 'seen.json'));
  assert.match(late()[1], /b sends no receipts/);
});

// norn_boot's JSON held "speed": [null, null, ...], 112 mail ids of one home and three keys of which no text says what they mean; CHECKIN.md 2h asked for an act on rows no text printed
test('the boot digest names each row, a section that only `norn digest --json` words is not in it, and every section the check-in prompt names is printed under its number', () => {
  const none = ['held', 'hold', 'stranded', 'backlog', 'finished', 'queued', 'questions', 'ended', 'directives', 'ci', 'roadmap', 'guard', 'slop', 'advice', 'critique', 'dupdirs', 'lanes', 'stalled', 'stale_decisions', 'split', 'overlap', 'sync'];
  const breach = path.join(tmp('meta-dgs-'), 'dash-speed.jsonl'), at0 = '2026-11-09T00:00:00.000Z';
  fs.writeFileSync(breach, JSON.stringify({ ev: 'open', at: at0, budget: '/api/lanes p95_ms', route: '/api/lanes', value: 90, limit: 50, unit: 'ms', since: at0 }) + '\n');
  const { speed } = digest(path.join(tmp('meta-dgs-'), 'state', 'demo'), {}, { now: T0 + 60000, git: fakeGit(), dlv: [], speedFile: breach }).sections, row = id => [{ id, why: 'w' }];
  const d = { project: 'demo', at: at0, window_h: 72, sections: { ...Object.fromEntries(none.map(k => [k, []])), speed, claims: row('work/demo/b/x.json'), homes: row('Q-a-9'), collisions: row('COL-1'), mail: [{ ...row('MAIL-1')[0], to: 'role:controller' }] } };
  assert.deepEqual(digestIds(d), { ...Object.fromEntries(none.map(k => [k, []])), speed: ['/api/lanes p95_ms'], mail: ['MAIL-1'] });
  const printed = [...renderDigest(d).matchAll(/^### (\d+[a-z]?) (.+?) \(\d+\)$/gm)].map(m => m[1]), prompt = fs.readFileSync(path.join(HERE, '..', 'engine', 'prompts', 'CHECKIN.md'), 'utf8');
  assert.match(prompt, /## 2h\. Upstream overlap \(digest sec\. 18;/); assert.ok(printed.includes('18'), String(printed));
  assert.deepEqual([...prompt.matchAll(/digest (?:sec\.|rows?) (\d+[a-z]?)\b/gi)].map(m => m[1]).filter(n => !printed.includes(n)), []);
});

test('renderDigest prints the stale_decisions section (RM-a-58): id, title, the changed path, sha and age, in the order given', () => {
  const d = { project: 'demo', at: '2026-11-09T00:00:00Z', window_h: 72, sections: { finished: [], queued: [], questions: [], ended: [], directives: [],
    stale_decisions: [{ id: 'DEC-9', title: 'newer rule? -> keep', lane: 'x', stale_at: '2026-11-08T20:00:00Z', age_h: 4, path: 'engine/a.mjs', sha: 'abc123def456' },
      { id: 'DEC-3', title: 'older rule? -> cut', lane: null, stale_at: '2026-11-07T00:00:00Z', age_h: 48, path: 'docs/x.md', sha: '0123456789ab' }] } };
  const text = renderDigest(d), L = text.split('\n');
  const h = L.indexOf('### 15 Decisions gone stale in the last 72 h (a governed path changed on main since) (2)');
  assert.ok(h >= 0, text);
  assert.equal(L[h + 1], '- DEC-9 stale: engine/a.mjs changed in abc123def456 (4 h ago): newer rule? -> keep');
  assert.equal(L[h + 2], '- DEC-3 stale: docs/x.md changed in 0123456789ab (48 h ago): older rule? -> cut');
  assert.doesNotMatch(renderDigest({ ...d, sections: { ...d.sections, stale_decisions: undefined } }), /Decisions gone stale/, 'only while any');
});

// usage-context S5b (RM-a-102): the split? rows (digest.mjs splitRows) printed as sec. 17: id, lane, stage and the row's line; only while any
test('renderDigest prints the split section (S5b): id, lane, stage and line under 17 Stages worth splitting; none, no heading', () => {
  const d = { project: 'demo', at: '2026-12-08T00:00:00Z', window_h: 72, sections: { finished: [], queued: [], questions: [], ended: [], directives: [],
    split: [{ id: 'RUN-7', lane: 'big', stage: 'S2', median: 90, p75: 140, split_turns: 120, basis: 'lane+stage', peers: ['RUN-3', 'RUN-5'], line: 'split? p75 140 turns > 120 (peers RUN-3, RUN-5)' }] } };
  const text = renderDigest(d), L = text.split('\n'), h = L.indexOf('### 17 Stages worth splitting (split?) (1)');
  assert.ok(h >= 0, text);
  assert.equal(L[h + 1], '- RUN-7 big S2: split? p75 140 turns > 120 (peers RUN-3, RUN-5)');
  assert.doesNotMatch(renderDigest({ ...d, sections: { ...d.sections, split: undefined } }), /Stages worth splitting/, 'absent: no heading');
});

// stalled-plan S1 (DEC-a-679): a planner DONE on an active lane whose first open stage nobody queued for stall_hours is sec. 16
function planFixture() {
  const state = path.join(tmp('meta-dg-plan-'), 'state', 'demo'), notes = path.join(state, 'notes', 'dwarves');
  fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, 'NOTES.md'), '# dwarves\n\n## Summary\n\n- a plan\n');
  fs.writeFileSync(path.join(notes, 'brief-S1.md'), '# dwarves / S1: name the dwarves\n');
  record(state, { kind: 'lane', ev: 'create', by: 'owner', data: { name: 'dwarves' } }, { now: at(0), run: null });
  const p = start(state, 0, { lane: 'dwarves', stage: 'plan', agent: 'planner', notes: path.join(notes, 'NOTES.md') });
  end(state, p.id, 10);
  return { state, run: p.id };
}

test('digest sec 13: a worktree the clean-up kept for work that is nowhere else names the act that ends it, by its reason, never a removal; a lane reopened since the pass has no row', () => {
  const state = path.join(tmp('meta-dgrisk-'), 'state', 'demo'), S = state.replace(/\\/g, '/'), drop = 'the branch or rule it dropped: norn branches drop <branch> --why W', only = 'ignored files that may be the only copy: own/NOTES.md';
  const CASES = {
    ignored: [only, `move them into ${S}/notes/ignored: the next clean-up then removes the folder`],
    changed: ['uncommitted changes: a.txt', `commit them, then merge ${drop}`],
    ahead: ['commits not on main: branch norn/ahead at abc1234', `merge ${drop}`],
    loose: ['commits not on main: no branch at abc1234', `give them a branch (git branch <branch> abc1234), then merge it ${drop.replace('the branch ', '')}`],
    inside: [only, `move them into ${S}/notes/inside: the next clean-up then removes the folder`],   // its run had its NOTES in the very worktree that is to go
    temp: ['the git worktree tree in it: uncommitted changes: a.txt', `commit them, then merge ${drop}`],
    midway: ['a merge or a rebase is under way in it (MERGE_HEAD)', 'look at it: norn clean --project demo'],
    nested: ['a repository in it, vendor/lib: uncommitted changes', 'look at it: norn clean --project demo'],   // its branches are not the project's
    back: ['uncommitted changes: a.txt'],
  };
  const lane = (ev, n, data = {}) => record(state, { kind: 'lane', ev, id: `L:${n}`, by: data.override ? 'owner' : 'controller', data }, { now: at(0), run: null });
  for (const n of Object.keys(CASES)) {
    lane('create', n, { name: n }); if (n === 'inside') end(state, start(state, 0, { lane: n, notes: path.join(state, 'own', 'NOTES.md') }).id, 1);
    lane('archive', n, { why: 'over', ...(n === 'inside' ? { override: 'its run' } : {}) });
  }
  lane('unarchive', 'back');
  fs.writeFileSync(path.join(state, 'clean.json'), JSON.stringify({ held: [...Object.entries(CASES).map(([n, [why]]) => ({ path: S, lane: n, why })), { path: S, lane: null, why: only }] }));
  const said = Object.fromEntries(dg(state).sections.lanes.filter(r => r.rule === 'at-risk').map(r => [r.id, r.why]));
  assert.deepEqual(said, { ...Object.fromEntries(Object.entries(CASES).filter(([, c]) => c[1]).map(([n, [why, act]]) => [`L:${n}`, `work at risk: ${S}: ${why} - ${act}`])),
    [S]: `work at risk: ${S}: ${only} - move them into a lane's NOTES folder: the next clean-up then removes the folder` });
});

test('digest sec 16: a stalled plan stage is a row (run, stage, lane, held-by, the command); no stall, no section', () => {
  const { state, run } = planFixture();
  assert.equal(dg(state, { min: 10 + 10 * 60 }).sections.stalled, undefined, 'not yet stalled: no section');
  const d = dg(state, { min: 10 + 30 * 60 });
  assert.deepEqual(d.sections.stalled.map(r => [r.id, r.stage, r.lane, r.held]), [[`${run}/S1`, 'S1', 'dwarves', null]]);
  const text = renderDigest(d), L = text.split('\n'), h = L.indexOf('### 16 Plans that stall (rule each this pass) (1)');
  assert.ok(h >= 0, text);
  assert.match(L[h + 1], new RegExp(`^- ${run} S1 dwarves: name the dwarves; .*held by none.*next: norn proposal rule ${run} S1 queue$`));
  assert.doesNotMatch(renderDigest({ ...d, sections: { ...d.sections, stalled: undefined } }), /Plans that stall/);
});

test('plansProbe: a stalled plan stage is the gate fact plans:stall:RUN-n:S<k>, a MAJOR wake once (lanesProbe shape)', () => {
  const { state, run } = planFixture();
  const all = Object.values(loadState(state).items), ctx = h => ({ at: T0 + (10 + h * 60) * 60000, items: all.filter(i => i.kind !== 'run'), runs: all.filter(i => i.kind === 'run') });
  assert.deepEqual(plansProbe({ plans: { stall_hours: 24 } }, null)(ctx(30)), [`plans:stall:${run}:S1`]);
  assert.deepEqual(plansProbe({ plans: { stall_hours: 48 } }, null)(ctx(30)), []);
  assert.deepEqual(plansProbe(undefined, null)(ctx(30)), [`plans:stall:${run}:S1`], 'default policy.plans.stall_hours 24');
});

// usage-context S5 (RM-a-102): a queued run whose predicted turns (sizing.mjs predictTurns: its peers' p75) are over policy.sizing.split_turns
// is one split? row with its peers named; a run under the line, or with no peers, has none. A row, never a hold.
test('digest split?: a queued run whose predicted p75 is over the line is a row with its peers; under it or with no peers, none', () => {
  const state = path.join(tmp('meta-dgs-'), 'state', 'demo');
  const peers = [['S1', 80], ['S2', 95], ['S3', 110]].map(([stage, requests], i) => { const r = start(state, i * 10, { lane: 'sap', stage });
    end(state, r.id, i * 10 + 5, { ctx: { floor: 40000, first_edit: 60000, peak: 90000, end: 90000, requests, commits: 1 } }); return r.id; });
  const q = id => record(state, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', ...id } }, { now: at(60), run: null });
  const big = q({ lane: 'sap', stage: 'S4' }), fresh = q({ lane: 'fresh', stage: 'S1' });
  const d = dg(state);
  assert.deepEqual(d.sections.split.map(r => [r.id, r.lane, r.stage, r.median, r.p75, r.split_turns, r.peers]), [[big.id, 'sap', 'S4', 95, 102.5, 60, peers]]);
  assert.match(d.sections.split[0].line, /^split\? predicted ~95 turns \(p75 103\) over policy\.sizing\.split_turns 60/);
  assert.ok(!ids(d.sections.split).includes(fresh.id), 'no peers: no row');
  assert.equal(digest(state, { policy: { sizing: { split_turns: 120 } } }, { now: T0 + 120 * 60000, git: fakeGit(), dlv: [] }).sections.split, undefined, 'p75 under the line: no section');
});

// AS4 (RM-b-122): a run's ask posted with no options is the controller's to shape: the digest names it first, "unshaped", with its age
test('AS4 (h) digest sec 3: an unshaped question first, its state "unshaped" and its age, before an owner_only one', () => {
  const state = path.join(tmp('meta-dg-unshaped-'), 'state', 'demo');
  const q = (min, title, data = {}) => record(state, { kind: 'question', ev: 'create', by: 'controller', data: { title, lane: 'x', ...data } }, { now: at(min), run: null });
  const own = q(0, 'owner old', { owner_only: true }), plain = q(5, 'plain'), un = q(30, 'x: follow up on the hinges', { options: [], ask: { run: 'RUN-4', kind: 'ruling' } });
  const d = dg(state), [row] = d.sections.questions;
  assert.deepEqual(ids(d.sections.questions), [un.id, own.id, plain.id]);
  assert.equal(row.state, 'unshaped'); assert.equal(row.hours, 1.5);
  assert.match(renderDigest(d), new RegExp(`- ${un.id} unshaped x \\(1\\.5 h\\): x: follow up on the hinges`));
});
