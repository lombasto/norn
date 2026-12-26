// S1 records core: role table, transitions, ids, envelope, lock, fold (node --test, temp dirs only).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ROLES, record, recordAsync, readEvents, fold, loadState, withLock, withLockAsync, RecordError, recordsFile } from '../engine/lib/records.mjs';
import { tickLanes } from '../engine/lib/lifecycle.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = () => mkTmp('meta-rec-');
let tick = 0;
const now = () => new Date(Date.UTC(2026, 9, 31, 2, 0, tick++));
const rec = (dir, e) => record(dir, e, { now, views: false });

for (const ev of ['queue', 'start']) test(`lane-live-work B1: ${ev} reopens its archived lane as launcher, naming the run`, () => {
  const dir = tmp();
  const l = rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'again' } }).id;
  rec(dir, { kind: 'lane', ev: 'archive', id: l, by: 'controller', data: {} });
  const r = rec(dir, { kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'again' } });
  const lane = loadState(dir).items[l], un = lane.history.at(-1);
  assert.equal(lane.state, 'active'); assert.equal(un.ev, 'unarchive'); assert.equal(un.by, 'launcher'); assert.equal(un.data.run, r.id);
});

test('lane-live-work B3: rec unarchive by checkin stays refused', () => {
  const dir = tmp(), l = rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'again' } }).id;
  rec(dir, { kind: 'lane', ev: 'archive', id: l, by: 'controller', data: {} });
  assert.throws(() => rec(dir, { kind: 'lane', ev: 'unarchive', id: l, by: 'checkin', data: {} }), /role/);
  assert.throws(() => rec(dir, { kind: 'lane', ev: 'unarchive', id: l, by: 'launcher', data: {} }), /role/);
  assert.equal(loadState(dir).items[l].state, 'archived');
});

test('lane-live-work B extra batch: two queued runs reopen the lane once', () => {
  const dir = tmp(), id = rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'again' } }).id;
  rec(dir, { kind: 'lane', ev: 'archive', id, by: 'controller', data: {} });
  const rs = rec(dir, [1, 2].map(() => ({ kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'again' } })));
  const l = loadState(dir).items[id]; assert.equal(l.state, 'active');
  assert.equal(l.history.filter(h => h.ev === 'unarchive').length, 1); assert.equal(l.history.at(-1).data.run, rs[0].id);
});

test('lane-live-work B extra async: concurrent dispatches reopen once; no role can archive live work', async () => {
  const dir = tmp(), id = rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'again' } }).id;
  rec(dir, { kind: 'lane', ev: 'archive', id, by: 'controller', data: {} });
  const rs = await Promise.all([1, 2].map(() => recordAsync(dir, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'again' } }, { views: false })));
  const l = loadState(dir).items[id]; assert.equal(l.state, 'active');
  assert.equal(l.history.filter(h => h.ev === 'unarchive').length, 1); assert.ok(rs.some(r => r.id === l.history.at(-1).data.run));
  for (const by of ['owner', 'controller', 'checkin', 'tick']) assert.throws(() => rec(dir, { kind: 'lane', ev: 'archive', id, by, data: { override: 'keep the live lane active' } }), /cannot be archived.*queued/);
});

// 22 December: 30 stages had run on 16 lanes that stayed "parked" - the tick then archived 5 of them, "parked and stopped", while their controller worked on
test('a stage asked for after the park unparks its lane as it starts; work from before the park, a helper, a check-in and a queued stage do not', () => {
  const dir = tmp(), run = (ev, data) => rec(dir, { kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', ...data } }).id, lane = () => loadState(dir).items['L:gen'];
  rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } });
  const old = run('start', { stage: 'S1' }), early = run('queue', { stage: 'S2' });
  rec(dir, { kind: 'lane', ev: 'park', id: 'L:gen', by: 'controller', data: { why: 'look first' } });
  for (const d of [{ stage: 'S1', resume_of: old }, { stage: 'S2', from_queue: early }, { role: 'helper', parent: old }, { kind: 'checkin' }]) { run('start', d); assert.equal(lane().state, 'parked', JSON.stringify(d)); }
  const q = run('queue', { stage: 'S3' }); assert.equal(lane().state, 'parked', 'its start lifts the park, not its place in the queue');
  const r = run('start', { stage: 'S3', from_queue: q }), un = lane().history.at(-1);
  assert.deepEqual([lane().state, un.ev, un.by, un.data.run], ['active', 'unpark', 'launcher', r]);
  // parked again while it runs: that park is newer than the stage, so it stands
  rec(dir, { kind: 'lane', ev: 'park', id: 'L:gen', by: 'controller', data: { why: 'stop after this' } });
  assert.deepEqual(tickLanes(dir, { now: now().getTime(), roadmap: [] }), []); assert.equal(lane().state, 'parked');
  assert.throws(() => rec(dir, { kind: 'lane', ev: 'unpark', id: 'L:gen', by: 'launcher', data: { run: r } }), /launcher may unpark only for a running stage of the lane that was asked for after the park/);
  // a start whose own write of it was cut off: the tick writes it
  const late = run('queue', { stage: 'S4' }), f = recordsFile(dir, 'run'), at = now().toISOString();
  fs.appendFileSync(f, JSON.stringify({ v: 1, seq: 900, ts: at, id: 'RUN-900', kind: 'run', ev: 'start', by: 'launcher', run: null, data: { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S4', from_queue: late } }) + '\n');
  assert.deepEqual(tickLanes(dir, { now: now().getTime(), roadmap: [] }).map(x => [x.id, x.act, x.run]), [['L:gen', 'unpark', 'RUN-900']]); assert.equal(lane().state, 'active');
});

// The design's role table (META-GENERAL-DESIGN 3.4), written out independently of the implementation.
// O = owner-acting roles (owner + dashboard, the owner's buttons); migration (stored rows of the first import, the run backfills, norn adopt's roadmap lines) may write every event.
const O = ['owner', 'dashboard'], C = ['controller'], K = ['checkin'], L = ['launcher'], S = ['status'];
const SPEC = {
  question: { create: [...C, ...K, ...L],   // lane-outputs: the launcher posts a run's owner asks (runasks.mjs)
    answer: O, apply: [...C, ...K], supersede: [...C, ...K], withdraw: [...C, ...K], reopen: O },
  decision: { create: [...C, ...K, ...O], overrule: O, supersede: [...C, ...K] },
  directive: { create: O, done: [...C, ...K, ...O], supersede: [...C, ...K, ...O], revoke: O },
  lane: { create: [...O, ...C, ...K, 'tick'], park: [...C, ...K], unpark: [...C, ...K], done: [...C, ...K], archive: [...O, ...C, ...K, 'tick'], unarchive: [...O, ...C, ...L] },   // launcher unarchives only for this lane's live run, and unparks only for a stage asked for after the park (below)
  run: { start: L, end: L, lost: [...L, ...S], kill: [...O, ...C], review: [...K, ...C, ...L] },   // META-CHECKIN-DIET R1: the launcher reviews a routine end (checkins.mjs)
};

const qData = { title: 'Which basin?', lane: 'gen', body: 'b', options: [{ key: 'a', text: 'A', cost: '1h' }, { key: 'b', text: 'B', cost: '' }], recommend: { key: 'a', why: 'cited' }, class: 'ii', blocks: [], source: 'NOTES.md:1' };
const decData = { lane: 'gen', question: 'q', choice: 'c', why: 'w', cost: '', source: 's' };

// Build a fresh dir with the target item in the from-state the event needs; returns {dir, id, extra data}.
function fixture(kind, ev) {
  const dir = tmp();
  if (kind === 'question') {
    if (ev === 'create') return { dir, data: qData };
    const q = rec(dir, { kind, ev: 'create', by: 'checkin', data: qData }).id;
    if (ev === 'answer' || ev === 'withdraw') return { dir, id: q, data: ev === 'answer' ? { choice: 'a', text: 'a', via: 'chat' } : { why: 'moot' } };
    rec(dir, { kind, ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a please', via: 'dashboard' } });
    if (ev === 'apply') return { dir, id: q, data: { refs: ['DEC-1'] } };
    if (ev === 'supersede') { const dir2 = rec(dir, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'newer', via: 'chat' } }).id; return { dir, id: q, data: { by: dir2, why: 'owner said' } }; }
    if (ev === 'reopen') return { dir, id: q, data: {} };
  }
  if (kind === 'decision') {
    if (ev === 'create') return { dir, data: decData };
    const d = rec(dir, { kind, ev: 'create', by: 'checkin', data: decData }).id;
    if (ev === 'overrule') return { dir, id: d, data: { text: 'no', rework_lane: 'gen' } };
    const d2 = rec(dir, { kind, ev: 'create', by: 'checkin', data: decData }).id;
    return { dir, id: d, data: { by: d2, why: 'newer' } };
  }
  if (kind === 'directive') {
    if (ev === 'create') return { dir, data: { text: 'do x', via: 'chat' } };
    const d = rec(dir, { kind, ev: 'create', by: 'owner', data: { text: 'do x', via: 'chat' } }).id;
    if (ev === 'supersede') { const d2 = rec(dir, { kind, ev: 'create', by: 'owner', data: { text: 'do y', via: 'chat' } }).id; return { dir, id: d, data: { by: d2, why: 'newer' } }; }
    return { dir, id: d, data: ev === 'done' ? { refs: ['RUN-1'] } : {} };
  }
  if (kind === 'lane') {
    if (ev === 'create') return { dir, data: { name: 'gen', worktree: 'w', notes: 'n', branch: 'b' } };
    const l = rec(dir, { kind, ev: 'create', by: 'controller', data: { name: 'gen' } }).id;
    if (ev === 'unpark') rec(dir, { kind, ev: 'park', id: l, by: 'controller', data: { why: 'w' } });
    if (ev === 'unarchive') {
      const r = rec(dir, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen' } });
      rec(dir, { kind, ev: 'archive', id: l, by: 'migration', data: {} });
      return { dir, id: l, data: { run: r.id } };
    }
    return { dir, id: l, data: ev === 'park' ? { why: 'w' } : {} };
  }
  if (kind === 'run') {
    if (ev === 'start') return { dir, data: { kind: 'fake', lane: 'gen' } };
    const r = rec(dir, { kind, ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id;
    if (ev === 'review') rec(dir, { kind, ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    return { dir, id: r, data: ev === 'end' ? { exit: 0, outcome: 'done' } : ev === 'review' ? { refs: ['DEC-1'] } : {} };
  }
  throw new Error('no fixture ' + kind + ' ' + ev);
}

test('role table: every kind x event x role is allowed or refused exactly as SPEC says (one table)', () => {
  for (const [kind, evs] of Object.entries(SPEC)) for (const [ev, allowed] of Object.entries(evs)) {
    for (const role of ROLES) {
      const f = fixture(kind, ev);
      const call = () => rec(f.dir, { kind, ev, id: f.id, by: role, data: f.data });
      if (allowed.includes(role) || role === 'migration') assert.doesNotThrow(call, `${role} may ${kind} ${ev}`);
      else assert.throws(call, e => e instanceof RecordError && e.code === 2 && /role/.test(e.message), `${role} may not ${kind} ${ev}`);
    }
  }
});

test('every role in the enum is one of the design roles (+ status pass)', () => {
  assert.deepEqual([...ROLES].sort(), ['checkin', 'controller', 'dashboard', 'launcher', 'migration', 'owner', 'status', 'tick', 'worker']);
});

// Illegal transitions (from-state wrong, or citation wrong) - each refused with exit code 2 and nothing appended.
const ILLEGAL = [
  ['apply an open question', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'apply', id: q, by: 'checkin', data: { refs: ['DEC-1'] } }; }],
  ['apply without refs', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; rec(d, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'x', via: 'chat' } }); return { kind: 'question', ev: 'apply', id: q, by: 'checkin', data: { refs: [] } }; }],
  ['answer an applied question', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; rec(d, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'x', via: 'chat' } }); rec(d, { kind: 'question', ev: 'apply', id: q, by: 'checkin', data: { refs: ['DEC-1'] } }); return { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'y', via: 'chat' } }; }],
  ['answer with an unknown option key', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'z', text: 'z', via: 'chat' } }; }],
  ['answer via talk (only dashboard | chat)', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'x', via: 'talk' } }; }],
  ['supersede a question citing an OLDER open question', d => { const a = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; const b = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'supersede', id: b, by: 'checkin', data: { by: a, why: 'x' } }; }],
  ['supersede a question citing a checkin decision', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; const dec = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; return { kind: 'question', ev: 'supersede', id: q, by: 'checkin', data: { by: dec, why: 'x' } }; }],
  ['supersede a question citing a missing record', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'supersede', id: q, by: 'checkin', data: { by: 'DIR-9', why: 'x' } }; }],
  ['withdraw an answered question', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; rec(d, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { text: 'x', via: 'chat' } }); return { kind: 'question', ev: 'withdraw', id: q, by: 'checkin', data: {} }; }],
  ['reopen an open question', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'reopen', id: q, by: 'owner', data: {} }; }],
  ['question title over 120 chars', () => ({ kind: 'question', ev: 'create', by: 'checkin', data: { ...qData, title: 'x'.repeat(121) } })],
  ['question class outside i-v', () => ({ kind: 'question', ev: 'create', by: 'checkin', data: { ...qData, class: 'vi' } })],
  ['supersede a decision by an OLDER decision', d => { const a = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; const b = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; return { kind: 'decision', ev: 'supersede', id: b, by: 'checkin', data: { by: a, why: 'x' } }; }],
  ['supersede an OWNER decision by a checkin decision (rule iv)', d => { const a = rec(d, { kind: 'decision', ev: 'create', by: 'owner', data: decData }).id; const b = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; return { kind: 'decision', ev: 'supersede', id: a, by: 'checkin', data: { by: b, why: 'x' } }; }],
  ['supersede a stored OWNER ruling role migration wrote (legacy_by) by a controller decision (rule iv)', d => { const a = rec(d, { kind: 'decision', ev: 'create', by: 'migration', data: { ...decData, legacy_by: 'owner' } }).id; const b = rec(d, { kind: 'decision', ev: 'create', by: 'controller', data: decData }).id; return { kind: 'decision', ev: 'supersede', id: a, by: 'controller', data: { by: b, why: 'x' } }; }],
  ['overrule an overruled decision', d => { const a = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; rec(d, { kind: 'decision', ev: 'overrule', id: a, by: 'owner', data: { text: 'no' } }); return { kind: 'decision', ev: 'overrule', id: a, by: 'owner', data: { text: 'no' } }; }],
  ['checkin supersedes a directive citing an OLDER directive', d => { const a = rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a', via: 'chat' } }).id; const b = rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'b', via: 'chat' } }).id; return { kind: 'directive', ev: 'supersede', id: b, by: 'checkin', data: { by: a, why: 'x' } }; }],
  ['checkin supersedes a directive citing a checkin decision', d => { const a = rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a', via: 'chat' } }).id; const dec = rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id; return { kind: 'directive', ev: 'supersede', id: a, by: 'checkin', data: { by: dec, why: 'x' } }; }],
  ['revoke a done directive', d => { const a = rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'a', via: 'chat' } }).id; rec(d, { kind: 'directive', ev: 'done', id: a, by: 'checkin', data: { refs: ['RUN-1'] } }); return { kind: 'directive', ev: 'revoke', id: a, by: 'owner', data: {} }; }],
  ['unpark an active lane', d => { const l = rec(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }).id; return { kind: 'lane', ev: 'unpark', id: l, by: 'controller', data: {} }; }],
  ['create a lane twice', d => { rec(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }); return { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }; }],
  ['end a run twice', d => { const r = rec(d, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id; rec(d, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } }); return { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done' } }; }],
  ['run end with an outcome outside the grammar', d => { const r = rec(d, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id; return { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'ok' } }; }],
  ['review a running run', d => { const r = rec(d, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id; return { kind: 'run', ev: 'review', id: r, by: 'checkin', data: {} }; }],
  ['unknown event', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'question', ev: 'close', id: q, by: 'checkin', data: {} }; }],
  ['unknown id', () => ({ kind: 'question', ev: 'withdraw', id: 'Q-99', by: 'checkin', data: {} })],
  ['id of another kind', d => { const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id; return { kind: 'directive', ev: 'revoke', id: q, by: 'owner', data: {} }; }],
];
for (const [name, build] of ILLEGAL) test('illegal: ' + name, () => {
  const d = tmp();
  const e = build(d);
  const before = fs.existsSync(recordsFile(d, e.kind)) ? fs.readFileSync(recordsFile(d, e.kind), 'utf8') : '';
  assert.throws(() => rec(d, e), x => x instanceof RecordError && x.code === 2);
  const after = fs.existsSync(recordsFile(d, e.kind)) ? fs.readFileSync(recordsFile(d, e.kind), 'utf8') : '';
  assert.equal(after, before, 'nothing appended');
});

test('legal supersede citations: newer Q, answered Q, owner DEC, any DIR; owner supersedes a DIR without a citation', () => {
  const d = tmp();
  const q1 = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id;
  const q2 = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id;
  rec(d, { kind: 'question', ev: 'supersede', id: q1, by: 'checkin', data: { by: q2, why: 'newer' } });
  const q3 = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id;
  const dec = rec(d, { kind: 'decision', ev: 'create', by: 'owner', data: decData }).id;
  rec(d, { kind: 'question', ev: 'supersede', id: q3, by: 'controller', data: { by: dec, why: 'owner ruled' } });
  const q4 = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id;
  rec(d, { kind: 'question', ev: 'answer', id: q2, by: 'owner', data: { choice: 'b', text: 'b', via: 'dashboard' } });
  rec(d, { kind: 'question', ev: 'supersede', id: q4, by: 'checkin', data: { by: q2, why: 'answered there' } });
  const dir1 = rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'x', via: 'talk' } }).id;
  rec(d, { kind: 'directive', ev: 'supersede', id: dir1, by: 'owner', data: { why: 'changed my mind' } });
  const dec2 = rec(d, { kind: 'decision', ev: 'create', by: 'owner', data: decData }).id;
  rec(d, { kind: 'decision', ev: 'supersede', id: dec, by: 'checkin', data: { by: dec2, why: 'newer owner DEC' } });
  const st = fold(readEvents(recordsFile(d, 'question')));
  assert.deepEqual([q1, q2, q3, q4, dir1, dec].map(i => st.items[i].state), ['superseded', 'answered', 'superseded', 'superseded', 'superseded', 'superseded']);
  assert.equal(st.items[q1].superseded_by, q2);
});

test('envelope: v, seq, ts, id, kind, ev, to (the state it moves to), by, run from META_RUN_ID; ids per kind sequential and never reused', () => {
  const d = tmp();
  process.env.META_RUN_ID = 'RUN-311';
  try {
    const e = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData });
    assert.deepEqual(Object.keys(e), ['v', 'seq', 'ts', 'id', 'kind', 'ev', 'to', 'by', 'run', 'data']); assert.equal(e.to, 'open');
    assert.equal(e.v, 1); assert.equal(e.seq, 1); assert.equal(e.id, 'Q-1'); assert.equal(e.run, 'RUN-311');
    assert.match(e.ts, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  } finally { delete process.env.META_RUN_ID; }
  assert.equal(rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 't', via: 'chat' } }).run, null);
  rec(d, { kind: 'question', ev: 'withdraw', id: 'Q-1', by: 'checkin', data: {} });
  assert.equal(rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: qData }).id, 'Q-2');
  assert.equal(rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: decData }).id, 'DEC-1');
  assert.equal(rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 't', via: 'chat' } }).id, 'DIR-2');
  assert.equal(rec(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'relief' } }).id, 'L:relief');
  assert.equal(rec(d, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id, 'RUN-1');
  const lines = fs.readFileSync(recordsFile(d, 'question'), 'utf8').split('\n');
  assert.equal(lines.at(-1), ''); assert.deepEqual(lines.slice(0, -1).map(l => JSON.parse(l).seq), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(path.basename(recordsFile(d, 'run')), 'runs.jsonl');
  assert.equal(readEvents(recordsFile(d, 'run')).length, 1, 'runs live in their own log with their own seq');
});

test('a question that blocks lanes parks them; its apply unparks them (explicit lane events)', () => {
  const d = tmp();
  rec(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } });
  const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: { ...qData, blocks: ['gen', 'nolane'] } }).id;
  let st = loadState(d);
  assert.equal(st.items['L:gen'].state, 'parked'); assert.equal(st.items['L:gen'].park.q, q);
  rec(d, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a', via: 'chat' } });
  rec(d, { kind: 'question', ev: 'apply', id: q, by: 'checkin', data: { refs: ['DEC-4'] } });
  st = loadState(d);
  assert.equal(st.items['L:gen'].state, 'active');
  assert.deepEqual(st.items['L:gen'].history.map(h => h.ev), ['create', 'park', 'unpark']);
});

test('fold is a pure, deterministic function of the events in seq order', () => {
  const d = tmp();
  rec(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } });
  const q = rec(d, { kind: 'question', ev: 'create', by: 'checkin', data: { ...qData, blocks: ['gen'] } }).id;
  rec(d, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a', via: 'chat' } });
  rec(d, { kind: 'decision', ev: 'create', by: 'checkin', data: { ...decData, answers: q } });
  rec(d, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'go', via: 'chat' } });
  const evs = readEvents(recordsFile(d, 'question'));
  const frozen = JSON.stringify(evs);
  const a = JSON.stringify(fold(evs));
  assert.equal(JSON.stringify(evs), frozen, 'fold does not mutate its input');
  assert.equal(JSON.stringify(fold(evs)), a, 'same input, same output');
  const shuffled = [...evs].reverse();
  assert.equal(JSON.stringify(fold(shuffled)), a, 'fold orders by seq, not by array position');
  assert.equal(JSON.stringify(fold(JSON.parse(frozen))), a, 'round-trips through JSON');
  assert.equal(fold(evs).seq, evs.length);
});

// MAIL-28 (1): a supervisor started before the `alive` event existed replayed lost -> alive with its old table, dropped the alive,
// read lost and refused its own end (norn RUN-80, RUN-89, RUN-104). A writer stamps the state an event moves to; a reader that does
// not know the event still applies that state.
test('a newer writer never makes an older reader drop a state change: each event line names its `to`, and fold applies the `to` of an event it does not know', () => {
  const d = tmp();
  const id = rec(d, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x' } }).id;
  rec(d, { kind: 'run', ev: 'lost', id, by: 'status', data: { why: 'heartbeat 300 s old', cause: 'stale' } });
  rec(d, { kind: 'run', ev: 'alive', id, by: 'status', data: { why: 'beating again' } });
  const evs = readEvents(recordsFile(d, 'run'));
  assert.deepEqual(evs.map(e => e.to), ['running', 'lost', 'running'], 'the writer stamps each event with the state it moves to');
  // an older reader: the same lines with an event its table does not know (here a renamed alive)
  const older = evs.map(e => (e.ev === 'alive' ? { ...e, ev: 'revive-from-the-future' } : e));
  const it = fold(older).items[id];
  assert.equal(it.state, 'running', 'the unknown event still moves the state');
  assert.deepEqual(it.history.map(h => h.ev), ['start', 'lost', 'revive-from-the-future']);
  // an unknown event with no `to` (a note) changes no state, an unknown event on no item makes none
  const note = { ...evs[0], seq: 9, ev: 'note-from-the-future', to: undefined, data: {} };
  assert.equal(fold([...older, note]).items[id].state, 'running');
  assert.equal(fold([{ ...note, id: 'RUN-99' }]).items['RUN-99'], undefined);
});

test('readEvents refuses a torn (unterminated) last line and a non-JSON line', () => {
  const d = tmp(); const f = path.join(d, 'records.jsonl');
  fs.writeFileSync(f, '{"v":1,"seq":1}\n{"v":1,"se');
  assert.throws(() => readEvents(f), /torn/);
  fs.writeFileSync(f, '{"v":1,"seq":1}\nnot json\n');
  assert.throws(() => readEvents(f), /line 2/);
});

test('lock: exclusive, breaks a stale lock (> 10 s), released after a throw', () => {
  const d = tmp(); const lk = path.join(d, 'records.lock');
  fs.writeFileSync(lk, JSON.stringify({ pid: 1, ts: new Date(Date.now() - 11000).toISOString() }));
  assert.equal(withLock(lk, () => { assert.ok(fs.existsSync(lk)); return 7; }), 7);
  assert.equal(fs.existsSync(lk), false);
  assert.throws(() => withLock(lk, () => { throw new Error('boom'); }), /boom/);
  assert.equal(fs.existsSync(lk), false);
  fs.writeFileSync(lk, JSON.stringify({ pid: 1, ts: new Date().toISOString() }));
  assert.throws(() => withLock(lk, () => 1, { timeoutMs: 200 }), /lock/);
});

// Only a dead local owner or an expired anonymous marker permits takeover.
const deadPid = () => { const r = spawnSync(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true }); assert.equal(r.status, 0); return r.pid; };
const lockAt = (lk, o) => fs.writeFileSync(lk, JSON.stringify({ ts: new Date().toISOString(), start: Date.now(), ...o }));
for (const [name, wl] of [['withLock', (lk, o) => withLock(lk, () => 7, o)], ['withLockAsync', (lk, o) => withLockAsync(lk, async () => 7, o)]]) {
  test(`${name}: a fresh lock left by a pid that is not running on this host is broken at once`, async () => {
    const lk = path.join(tmp(), 'home.lock'); lockAt(lk, { pid: deadPid(), host: os.hostname() });
    assert.equal(await wl(lk, { staleMs: 60000, timeoutMs: 0 }), 7);   // timeout 0: no wait is allowed, so a 7 proves the break came at the first look
    assert.equal(fs.existsSync(lk), false);
  });
  test(`${name}: age never overrides a live pid on this host`, async () => {
    const lk = path.join(tmp(), 'home.lock'); lockAt(lk, { pid: process.pid, host: os.hostname() });
    await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: 300 }), /lock busy/);
    assert.equal(JSON.parse(fs.readFileSync(lk, 'utf8')).pid, process.pid);
    lockAt(lk, { pid: process.pid, host: os.hostname(), ts: new Date(Date.now() - 61000).toISOString() });
    await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: -1 }), /lock busy/);
  });
  test(`${name}: another host's pid is unknown; only an anonymous marker expires`, async () => {
    const lk = path.join(tmp(), 'home.lock'), pid = deadPid();
    for (const o of [{ pid, host: os.hostname() + '-other' }, { pid }]) {
      lockAt(lk, o);
      await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: 300 }), /lock busy/);
      lockAt(lk, { ...o, ts: new Date(Date.now() - 61000).toISOString() });
      if (o.host) await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: -1 }), /lock busy/);
      else assert.equal(await wl(lk, { staleMs: 60000, timeoutMs: 5000 }), 7);
    }
  });
  // tick-limit S1 (RM-a-124): a waiting CLI call names the lock, its holder and since when
  test(`${name}: a busy lock's error names pid and since when`, async () => {
    const lk = path.join(tmp(), 'home.lock'), ts = new Date(Date.now() - 5000).toISOString(); lockAt(lk, { pid: process.pid, host: os.hostname(), ts });
    await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: 300 }), e => {
      assert.match(e.message, new RegExp(`^lock busy: .*home\\.lock \\(held > 300 ms; holder pid ${process.pid} since ${ts} \\(\\d+ s ago\\)\\)$`)); return true; });
    lockAt(lk, { pid: 4242, host: 'elsewhere', ts });
    await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: 300 }), /holder pid 4242 on elsewhere since /, 'another host is named');
  });
  test(`${name}: a lock file with no record says so`, async () => {
    const lk = path.join(tmp(), 'home.lock'); fs.writeFileSync(lk, 'held');
    await assert.rejects(async () => wl(lk, { staleMs: 60000, timeoutMs: 300 }), e => { assert.match(e.message, /^lock busy: .*home\.lock \(held > 300 ms; no holder record\)$/); return true; });
  });
}
// CI-48026662442: the dash fixture's server runs in the test's process. withLockAsync's writeFile(wx) opened records.lock (threadpool),
// then the test's sync record() blocked the loop before the write callback: an empty lock no rule breaks, held > 60 s. The lock must
// appear with its record in one step, so a holder stopped (or killed) between the two leaves no empty lock behind. writeFile here is
// Node 24's (CI): open, then write - Node 26 writes small data in one threadpool step, which hid the gap on a newer machine
test('lock: an async acquire stalled mid-way by a blocked event loop leaves no empty lock: a sync withLock in the same process takes it', async () => {
  const d = tmp(), lk = path.join(d, 'records.lock'), order = [], nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const fp = fs.promises, writeFile = fp.writeFile;
  fp.writeFile = async (f, data, o) => { const fh = await fp.open(f, o?.flag ?? 'w'); try { await fh.write(data); } finally { await fh.close(); } };
  try {
    const a = withLockAsync(lk, async () => { order.push('async'); return 'a'; });
    for (const t0 = Date.now(); !fs.readdirSync(d).length && Date.now() - t0 < 2000;) nap(5);   // the acquire's open has run
    nap(50);   // its write cannot start: the loop is blocked, as under a sync waiter
    assert.equal(withLock(lk, () => { order.push('sync'); return 's'; }, { staleMs: 200, timeoutMs: 1500 }), 's');
    assert.equal(await a, 'a'); assert.deepEqual(order, ['sync', 'async']);
    assert.deepEqual(fs.readdirSync(d), [], 'no lock and no temp file left behind');
  } finally { fp.writeFile = writeFile; }
});
test('lock: the record names its holder (pid, ts, host, start)', () => {
  const lk = path.join(tmp(), 'home.lock');
  const r = withLock(lk, () => JSON.parse(fs.readFileSync(lk, 'utf8')));
  assert.equal(r.pid, process.pid); assert.equal(r.host, os.hostname());
  assert.ok(Number.isInteger(r.start) && Math.abs(r.start - (Date.now() - process.uptime() * 1000)) < 1000);
  assert.ok(Number.isFinite(Date.parse(r.ts)));
});

test('8 processes x 50 appends -> 400 lines, unique consecutive seq, unique ids, no torn lines', async () => {
  const d = tmp();
  const worker = path.join(HERE, 'helpers', 'append-worker.mjs');
  const codes = await Promise.all(Array.from({ length: 8 }, (_, w) => new Promise((res, rej) => {
    const p = spawn(process.execPath, [worker, d, String(w), '50'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', b => { err += b; });
    p.on('error', rej); p.on('exit', c => res(c === 0 ? 0 : err || c));
  })));
  assert.deepEqual(codes, Array(8).fill(0));
  const raw = fs.readFileSync(recordsFile(d, 'question'), 'utf8');
  assert.ok(raw.endsWith('\n'));
  const evs = readEvents(recordsFile(d, 'question'));
  assert.equal(evs.length, 400);
  assert.deepEqual(evs.map(e => e.seq), Array.from({ length: 400 }, (_, i) => i + 1));
  assert.equal(new Set(evs.map(e => e.id)).size, 400);
  assert.deepEqual(new Set(evs.map(e => e.id)), new Set(Array.from({ length: 400 }, (_, i) => 'Q-' + (i + 1))));
  for (let w = 0; w < 8; w++) assert.equal(evs.filter(e => e.data.title.startsWith(`w${w}-`)).length, 50);
  assert.equal(fs.existsSync(path.join(d, 'records.lock')), false);
});


for (const async of [false, true]) for (const ev of ['queue', 'start']) for (const refused of [false, true])
  test(`lane-live-work R2: ${async ? 'async' : 'sync'} ${ev} returns its committed event when reopen ${refused ? 'is refused' : 'throws'}`, async t => {
    const dir = tmp(), id = rec(dir, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'again' } }).id;
    rec(dir, { kind: 'lane', ev: 'archive', id, by: 'controller', data: {} });
    const api = async ? fs.promises : fs, key = async ? 'open' : 'openSync', original = api[key];
    const fail = new RecordError('reopen refused for test', 5);
    const error = refused ? fail : Object.assign(new Error('reopen EACCES for test'), { code: 'EACCES' });
    const blocked = (file, mode) => file === recordsFile(dir, 'lane') && mode === 'a';
    t.mock.method(api, key, async ? async function(file, mode, ...args) {
      if (blocked(file, mode)) throw error; return original.call(this, file, mode, ...args);
    } : function(file, mode, ...args) {
      if (blocked(file, mode)) throw error; return original.call(this, file, mode, ...args);
    });
    let out;
    try { out = await (async ? recordAsync : record)(dir, { kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'again' } }, { views: false }); }
    finally { t.mock.restoreAll(); }
    assert.equal(out.ev, ev); assert.equal(loadState(dir).items[out.id].state, ev === 'queue' ? 'queued' : 'running');
    assert.equal(loadState(dir).items[id].state, 'archived', 'only the reopen failed');
    const log = JSON.parse(fs.readFileSync(path.join(dir, 'scope', 'refusals.jsonl'), 'utf8').trim());
    assert.equal(log.run, out.id); assert.equal(log.target, id); assert.match(log.why, /reopen.*test/);
    assert.deepEqual(tickLanes(dir, { git: () => null }).map(x => [x.id, x.act]), [[id, 'unarchive']]);
    assert.equal(loadState(dir).items[id].state, 'active');
  });

// dash-speed S4: with no store (the CLI) readEvents is the old read: the file's events, a new array each call, nothing shared
test('S4: readEvents without a store reads the file as today: the same events, a new array and new objects each call', () => {
  const dir = tmp();
  rec(dir, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'a', lane: 'gen', body: 'b', options: [], class: 'i', blocks: [] } });
  const f = recordsFile(dir, 'question'), a = readEvents(f), b = readEvents(f);
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a[0], b[0]);
  assert.ok(!Object.isFrozen(a) && !Object.isFrozen(a[0]), 'a caller may still change its own copy');
  a.push({}); a[0].data.title = 'changed';
  assert.equal(readEvents(f).length, 1); assert.equal(readEvents(f)[0].data.title, 'a');
});

// usage-context S7a: the migrated per-model split of an ended run - migration only, a full row per model, once; fold puts it on end
test('a models run event: migration only, every row priced and counted, once; it folds onto end with the main model', () => {
  const dir = tmp(), r = rec(dir, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake' } }).id;
  const row = { usd: 1.25, input: 8, cache_read: 50000, cache_create: 4000, output: 300, thinking: 120 }, data = { model: 'claude-opus-5-5', models: { 'claude-opus-5-5': row } };
  assert.throws(() => rec(dir, { kind: 'run', ev: 'models', id: r, by: 'migration', data }), /models/, 'a running run has no split to backfill');
  rec(dir, { kind: 'run', ev: 'end', id: r, by: 'launcher', data: { exit: 0, outcome: 'done', model: 'claude-haiku-5-5' } });
  assert.throws(() => rec(dir, { kind: 'run', ev: 'models', id: r, by: 'controller', data }), /role/);
  assert.throws(() => rec(dir, { kind: 'run', ev: 'models', id: r, by: 'migration', data: { ...data, models: { 'claude-opus-5-5': { usd: 1 } } } }), /models must map/);
  rec(dir, { kind: 'run', ev: 'models', id: r, by: 'migration', data });
  const end = loadState(dir).items[r].end;
  assert.equal(end.model, 'claude-opus-5-5'); assert.deepEqual(end.models, data.models); assert.equal(end.outcome, 'done');
  assert.throws(() => rec(dir, { kind: 'run', ev: 'models', id: r, by: 'migration', data }), /has its models already/);
});
