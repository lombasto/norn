// META-CHECKIN-GUARDS R1 (owner DIR-51): the two harmful check-in moves of the P4 replay, refused in code - guard A (a new run on a
// worktree with a live writer, unchained: exit 6) and guard B (an open owner_only Q ruled by a check-in: exit 2; the controller relays the owner's answer); one function per
// kind, used by the engine's door (a refused move is noted on the check-in's run).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState } from '../engine/lib/records.mjs';
import { busyRefusal, ownerOnlyRefusal, BUSY_EXIT, OWNER_ONLY_EXIT } from '../engine/lib/checkinguards.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

function sandbox() {
  const s = mkTmp('meta-guards-', 'p'), wt = mkTmp('meta-guards-wt-'), wt2 = mkTmp('meta-guards-wt2-'), brief = path.join(wt, 'b.md');
  fs.writeFileSync(brief, 'b');
  const live = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'water', stage: 'S1', worktree: wt } }).id;
  const ck = record(s, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'fake', lane: 'checkin', worktree: wt2 } }).id;
  return { s, wt, wt2, brief, live, ck, env: { META_ROLE: 'checkin', META_RUN_ID: ck, META_RUN_STATE: s } };
}
// the run id rides in the process env (records.record stamps META_RUN_ID from it, as every supervised run sets it)
const withEnv = (env, fn) => { const old = {}; for (const k of Object.keys(env)) { old[k] = process.env[k]; process.env[k] = env[k]; } try { return fn(); } finally { for (const k of Object.keys(env)) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } };
const run = (d, extra, env = d.env) => withEnv(env.META_RUN_ID ? env : {}, () => { const out = [], err = []; const code = main(['run', '--executor', 'fake', '--lane', 'water', '--stage', 'S2', '--brief', d.brief, '--state', d.s, '--queue', '--no-tick', ...extra], env, x => out.push(x), x => err.push(x)); return { code, text: out.join('\n') + err.join('\n') }; });
const runItems = s => Object.values(loadState(s).items).filter(i => i.kind === 'run');

test('guard A: a check-in run on a worktree with a live writer is refused (exit 6, named, noted on its run); chained, elsewhere or not a check-in passes the guard', () => {
  const d = sandbox();
  assert.equal(BUSY_EXIT, 6);
  const r = run(d, ['--worktree', d.wt]);
  assert.equal(r.code, 6, r.text);
  assert.match(r.text, new RegExp(`REFUSED: lane busy: worktree .* has live run ${d.live} \\(water S1\\) - a check-in chains behind it \\(norn run --queue --after run:${d.live}:ended\\)`));
  assert.equal(runItems(d.s).length, 2, 'nothing was queued');
  const note = loadState(d.s).items[d.ck].history.find(h => h.ev === 'refuse');
  assert.equal(note.data.guard, 'busy'); assert.equal(note.data.lane, 'water'); assert.match(note.data.why, /^lane busy/);
  const chained = run(d, ['--worktree', d.wt, '--stage', 'S3', '--after', `run:${d.live}:ended`]);
  assert.notEqual(chained.code, 6, chained.text);
  assert.doesNotMatch(chained.text, /lane busy/);
  const other = run(d, ['--worktree', d.wt2, '--stage', 'S4']);
  assert.doesNotMatch(other.text, /lane busy/);
  const ctl = run(d, ['--worktree', d.wt, '--stage', 'S5'], { META_ROLE: 'controller' });
  assert.doesNotMatch(ctl.text, /lane busy/);
});

test('guard A scope (both projects\' history): the worktree not the lane, a live writer not a queued run, chained behind the worktree\'s queue, MERGE is the merge gate\'s', () => {
  const runs = [{ id: 'RUN-1', state: 'running', data: { kind: 'worker', lane: 'store', stage: 'SV1', worktree: 'C:\\w\\a' } },
    { id: 'RUN-2', state: 'queued', data: { kind: 'worker', lane: 'ci', stage: 'FIX', worktree: 'C:/w/b' } },
    { id: 'RUN-3', state: 'queued', data: { kind: 'worker', lane: 'store', stage: 'SV2', worktree: 'c:/w/a/' } },
    { id: 'RUN-4', state: 'running', data: { kind: 'worker', role: 'helper', lane: 'ro', worktree: 'C:/w/c' } }];
  assert.match(busyRefusal({ lane: 'store', worktree: 'C:/W/A', stage: 'SV9' }, runs), /live run RUN-1/);
  assert.equal(busyRefusal({ lane: 'store', worktree: 'C:/w/other', stage: 'SV9' }, runs), null, 'a parallel stage in its own worktree');
  assert.equal(busyRefusal({ lane: 'ci', worktree: 'C:/w/b', stage: 'FIX2' }, runs), null, 'only a queued run there');
  assert.equal(busyRefusal({ lane: 'store', worktree: 'C:/w/a', stage: 'SV9', after: [{ kind: 'run', id: 'RUN-3', state: 'ended' }] }, runs), null, 'behind the queue');
  assert.match(busyRefusal({ lane: 'store', worktree: 'C:/w/a', stage: 'SV9', after: [{ kind: 'run', id: 'RUN-2', state: 'ended' }] }, runs), /RUN-1/, 'chained to another worktree');
  assert.equal(busyRefusal({ lane: 'store', worktree: 'C:/w/a', stage: 'MERGE' }, runs), null);
  assert.equal(busyRefusal({ lane: 'ro', worktree: 'C:/w/c', stage: 'X' }, runs), null, 'a read-only helper writes nothing');
  assert.match(busyRefusal({ lane: 'store', stage: 'SV9' }, runs), /lane store has live run RUN-1/, 'no worktree named: the lane\'s');
});

test('guard B: an open owner_only Q ruled by a check-in is refused (exit 2, noted); the controller and the owner rule it; a DIR-47 Q (class iii) is the check-in\'s', () => {
  const d = sandbox();
  assert.equal(OWNER_ONLY_EXIT, 2);
  const oo = record(d.s, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'pick a look', lane: 'water', class: 'i', owner_only: true, options: [{ key: 'a', text: 'A' }] } }).id;
  const iii = record(d.s, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'DLV-1: merge, batch or park?', lane: 'dlv', class: 'iii', options: [{ key: 'merge', text: 'merge' }] } }).id;
  const dec = (q, lane, env) => withEnv(env.META_RUN_ID ? env : {}, () => { const err = []; return { code: main(['rec', 'add', 'decision', '--lane', lane, '--question', 'q', '--choice', 'c', '--why', 'w', '--answers', q, '--state', d.s], env, () => {}, x => err.push(x)), err: err.join('\n') }; });
  const r = dec(oo, 'water', d.env);
  assert.equal(r.code, 2, r.err);
  assert.match(r.err, new RegExp(`owner-only ask: ${oo} is owner_only - only the owner answers it`));
  const note = loadState(d.s).items[d.ck].history.find(h => h.ev === 'refuse');
  assert.deepEqual([note.data.guard, note.data.lane, note.data.answers], ['owner-only', 'water', oo]);
  assert.equal(ownerOnlyRefusal(loadState(d.s).items[oo], 'controller'), null, 'the controller relays the owner answer (DEC-305; owner-ask + q-reconcile pin the write)');
  assert.equal(loadState(d.s).items[oo].state, 'open');
  assert.equal(ownerOnlyRefusal(loadState(d.s).items[oo], 'owner'), null);
  assert.equal(ownerOnlyRefusal(loadState(d.s).items[oo], 'dashboard'), null);
  const ok = dec(iii, 'dlv', d.env);
  assert.equal(ok.code, 0, ok.err);
});

test('dash: the Runs drawer shows a refused move in its facts', async () => {
  const { fixture } = await import('./helpers/dash-fixture.mjs');
  const { renderTab } = await import('../engine/dash/ui.mjs'), { proseLine } = await import('../engine/dash/prose.mjs');
  const f = await fixture();
  try {
    const ck = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin', worktree: f.pa.root ?? 'C:/x' } }).id;
    record(f.pa.state, { kind: 'run', ev: 'refuse', id: ck, by: 'launcher', data: { guard: 'busy', why: 'lane busy: worktree C:/w has live run RUN-1 (river S1)', lane: 'river', stage: 'S2' } });
    const a = (await f.get('/api/agents?project=kestrel')).data;
    assert.deepEqual(a.tree.find(n => n.id === ck).refused.map(x => [x.words, x.lane, x.stage]), [['lane busy', 'river', 'S2']]);
    const doc = renderTab('runs', a, { project: 'kestrel', now: Date.now(), run: ck });
    const head = new RegExp(`id="node-${ck}"[^]*<article class="rdoc drawer" id="run-doc" data-run="${ck}"[^]*<span class="mute">refused</span><span><div><span class="chip refused">refused: lane busy</span> <span class="mute">[^<]* - `).exec(doc);
    assert.ok(head, 'the drawer\'s facts hold the refused move');
    // readable-text S4: the refusal's why is printed through the one renderer (its path and its run marked), in its own words
    assert.ok(doc.slice(head.index + head[0].length).startsWith(`${proseLine('lane busy: worktree C:/w has live run RUN-1 (river S1)', { project: 'kestrel' })}</span></div>`), 'the refused move says its why');
  } finally { await f.done(); }
});
