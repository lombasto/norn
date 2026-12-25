// RM-46 S1d (multi-home SPEC 3.7, 3.8, 4.2, 4.6): the merged fold of the own log + the other homes' copies, record() on the merged
// view (pending, the double-pending refusal, the foreign-lane refusal, the HLC ts), the relay at the primary + relay.jsonl, cross-home
// mail. Synthetic homes a (bare) and b, project dirs on temp trees only; "the fetch" is a verbatim copy of the other home's shared
// files into <state>/homes/<h>/ (sync.test covers the git side). Clocks are injected; no test sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, fold, foldHomes, loadState, loadShared, readEvents, recordsFile, refreshViews, homeOf, laneHere, RecordError, SHARED_KINDS, KINDS } from '../engine/lib/records.mjs';
import { loadRoadmap } from '../engine/lib/roadmap.mjs';
import { loadMail, sendMail, checkMail, ackMail } from '../engine/lib/mail.mjs';
import { relayPass } from '../engine/lib/sync.mjs';
import { tryDigest } from '../engine/lib/digest.mjs';
import { qShown, asksOwner } from '../engine/lib/qshown.mjs';
import { controllerTodo, handle, context } from '../engine/lib/mcp.mjs';
import { laneWorld, lanesState, tickArchives, stateLine } from '../engine/lib/lanestate.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
import { laneIndex } from '../engine/lib/laneindex.mjs';
import { laneAsks } from '../engine/lib/laneout.mjs';
import { laneDriver } from '../engine/lib/purpose.mjs';
import { runAsks } from '../engine/lib/runasks.mjs';
import { renderQuestions } from '../engine/lib/views.mjs';
import { buildStatus } from '../engine/lib/status.mjs';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const clock = iso => { let n = 0; const t0 = Date.parse(iso); return () => new Date(t0 + 1000 * n++); };
const qData = { title: 'Which basin?', lane: 'gen', body: 'b', options: [{ key: 'a', text: 'A', cost: '1h' }, { key: 'b', text: 'B', cost: '' }], recommend: { key: 'a', why: 'cited' } };
function homeDir(id) {
  const d = path.join(mkTmp(`foldhomes-${id}-`), 'state', 'demo');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'home.json'), JSON.stringify({ id, bare_home: 'a', cut_at: '2026-11-20T09:00:00Z' }) + '\n');
  return d;
}
// the fetch, simulated: every shared file (+ relay.jsonl) of `from` copied verbatim to <to>/homes/<h>/
const logs = () => [...new Set(SHARED_KINDS.map(k => KINDS[k].file + '.jsonl')), 'relay.jsonl'];
function copy(from, h, to) {
  for (const f of logs()) { const src = path.join(from, f); if (fs.existsSync(src)) { fs.mkdirSync(path.join(to, 'homes', h), { recursive: true }); fs.copyFileSync(src, path.join(to, 'homes', h, f)); } }
}
const view = st => ({ items: st.items, pending: st.pending, conflicts: st.conflicts });
// norn <args> in-process on a state dir: { code, out (lines) }
const cli = (state, ...args) => { const o = []; const code = main([...args, '--state', state], { ...process.env, META_ROLE: 'owner' }, s => o.push(s), () => {}); return { code, out: o }; };

test('golden: foldHomes over one stream equals fold() of that file', () => {
  const d = path.join(mkTmp('foldhomes-solo-'), 'state', 'demo'), now = clock('2026-11-20T10:00:00Z'), R = e => record(d, e, { now, views: false });
  const q1 = R({ kind: 'question', ev: 'create', by: 'controller', data: qData }).id, q2 = R({ kind: 'question', ev: 'create', by: 'checkin', data: qData }).id;
  R({ kind: 'question', ev: 'reply', id: q1, by: 'controller', data: { text: 'new list', options: [{ key: 'c', text: 'C', cost: '' }] } });
  R({ kind: 'question', ev: 'answer', id: q1, by: 'owner', data: { choice: 'c', text: 'c please', via: 'dashboard' } });
  R({ kind: 'question', ev: 'apply', id: q1, by: 'controller', data: { refs: ['DEC-1'] } });
  R({ kind: 'question', ev: 'supersede', id: q2, by: 'controller', data: { by: q1, why: 'folded' } });
  R({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } });
  R({ kind: 'directive', ev: 'create', by: 'owner', data: { text: 'keep it small', via: 'chat' } });
  const evs = readEvents(recordsFile(d, 'question')), one = foldHomes([{ home: 'a', events: evs }], { bare_home: 'a', own: 'a' }), want = fold(evs);
  assert.deepEqual({ seq: one.seq, next: one.next, items: one.items }, want);
  assert.deepEqual([one.pending, one.conflicts, one.integrity], [{}, [], []]);
});

test('order: a skewed clock on b still folds to one view on both homes, and the answer sorts after its question (HLC ts)', () => {
  const a = homeDir('a'), b = homeDir('b');
  const q = record(a, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: clock('2026-11-20T10:00:05Z'), views: false }).id;
  const rm = record(b, { kind: 'item', ev: 'create', by: 'owner', data: { title: 'twin', kind: 'theme' } }, { now: clock('2026-11-20T09:00:00Z'), views: false }).id;
  assert.equal(q, 'Q-a-1'); assert.equal(rm, 'RM-b-1');
  copy(a, 'a', b);
  // b's clock is an hour slow: the answer still gets a ts after the question it answers
  const ans = record(b, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a please', via: 'dashboard' } }, { now: clock('2026-11-20T09:00:00Z'), views: false });
  assert.equal(ans.ts, '2026-11-20T10:00:06Z');
  copy(b, 'b', a);
  const va = loadState(a), vb = loadState(b);
  assert.deepEqual(view(va), view(vb), 'the same view on both homes');
  assert.equal(va.items[q].state, 'open', 'a foreign transition is pending until the primary relays it');
  assert.deepEqual(va.pending[q].map(e => [e.home, e.ev]), [['b', 'answer']]);
  assert.ok(loadRoadmap(a).items[rm], 'a sees b\'s roadmap item');
  // the stream order of the inputs does not matter
  const s = [{ home: 'a', events: readEvents(recordsFile(a)) }, { home: 'b', events: readEvents(recordsFile(b)) }];
  assert.deepEqual(view(foldHomes(s, { bare_home: 'a', own: 'a' })), view(foldHomes([s[1], s[0]], { bare_home: 'a', own: 'b' })));
  // the relay at a commits it; both views agree again
  const r = relayPass(a, { now: clock('2026-11-20T10:01:00Z') });
  assert.deepEqual([r.relayed.length, r.refused.length], [1, 0]);
  copy(a, 'a', b);
  const va2 = loadState(a), vb2 = loadState(b);
  assert.deepEqual(view(va2), view(vb2));
  assert.equal(va2.items[q].state, 'answered');
  assert.deepEqual(va2.items[q].history.map(h => h.ev), ['create', 'answer']);
  assert.deepEqual(va2.pending, {});
});

test('double answer (C2): b answers twice = refused on b; a answered first, so a\'s relay refuses b\'s answer -> a conflict on b; a\'s answer stands', () => {
  const a = homeDir('a'), b = homeDir('b'), A = clock('2026-11-20T10:00:00Z'), B = clock('2026-11-20T10:00:30Z');
  const q = record(a, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: A, views: false }).id;
  copy(a, 'a', b);
  record(a, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a on a', via: 'dashboard' } }, { now: A, views: false });
  const ans = { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'b', text: 'b on b', via: 'dashboard' } };
  record(b, ans, { now: B, views: false });
  assert.throws(() => record(b, ans, { now: B, views: false }), e => e instanceof RecordError && /pending/.test(e.message), 'nobody answers twice');
  copy(b, 'b', a);
  const r = relayPass(a, { now: A });
  assert.deepEqual([r.relayed.length, r.refused.length], [0, 1]);
  assert.equal(relayPass(a, { now: A }).refused.length, 0, 'a refusal is written once');
  const rows = fs.readFileSync(path.join(a, 'relay.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(rows.map(x => [x.home, x.id, x.ev, x.file]), [['b', q, 'answer', 'records']]);
  copy(a, 'a', b);
  const vb = loadState(b), va = loadState(a);
  assert.deepEqual(view(va), view(vb));
  assert.equal(vb.items[q].answer.text, 'a on a', 'the primary\'s answer stands');
  assert.deepEqual(vb.pending, {});
  assert.equal(vb.conflicts.length, 1);
  assert.match(vb.conflicts[0].why, /answered/);
  assert.equal(vb.conflicts[0].home, 'b');
  // answer-pending T4: the refusal is b's own (a's view has none); the question is answered by a, so it reads its state, not "open again"
  assert.match(vb.refusals[q].why, /not applied on home a/);
  assert.deepEqual([vb.refusals[q].home, va.refusals], ['a', {}]);
  assert.equal(qShown(vb, vb.items[q]).key, 'answered');
  const dg = tryDigest(b, { name: 'demo' }, { dlv: [], evalAfter: () => ({ met: true, gone: false }), ready: [] });
  assert.ok(dg?.sections.homes?.some(x => x.kind === 'conflict' && x.id === q), JSON.stringify(dg?.sections.homes));
});

test('a foreign create is rejected; a copy that does not parse is an integrity row, never a crash', () => {
  const a = homeDir('a'), b = homeDir('b');
  record(a, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: clock('2026-11-20T10:00:00Z'), views: false });
  const forged = { v: 1, seq: 1, ts: '2026-11-20T10:00:01Z', id: 'Q-a-7', kind: 'question', ev: 'create', by: 'controller', run: null, data: qData };
  fs.writeFileSync(recordsFile(b), JSON.stringify(forged) + '\n');
  copy(b, 'b', a);
  const va = loadState(a);
  assert.equal(va.items['Q-a-7'], undefined);
  assert.deepEqual(va.conflicts.map(c => [c.kind, c.home, c.id]), [['foreign create', 'b', 'Q-a-7']]);
  fs.writeFileSync(path.join(a, 'homes', 'b', 'records.jsonl'), 'not json\n');
  const v2 = loadState(a);
  assert.ok(v2.items['Q-a-1']);
  assert.deepEqual(v2.integrity.map(x => x.home), ['b']);
  // what the fetch noted (a copy that was not an append of the last one) shows as an integrity row of that log
  fs.mkdirSync(path.join(a, 'sync'), { recursive: true });
  fs.writeFileSync(path.join(a, 'sync', 'copy-integrity.json'), JSON.stringify([{ home: 'b', file: 'records.jsonl', why: 'not an append' }]));
  assert.deepEqual(loadState(a).integrity.map(x => x.why).slice(1), ['not an append']);
});

test('record() on the merged view: a check-in / controller write on another home\'s lane is refused; a create takes the own prefix', () => {
  const a = homeDir('a'), b = homeDir('b');
  record(a, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'x' } }, { now: clock('2026-11-20T10:00:00Z'), views: false });
  copy(a, 'a', b);
  assert.ok(loadState(b).items['L:a/x']);
  assert.throws(() => record(b, { kind: 'lane', ev: 'park', id: 'L:a/x', by: 'checkin', data: { why: 'idle' } }, { now: clock('2026-11-20T10:00:00Z'), views: false }),
    e => e instanceof RecordError && /L:a\/x belongs to home a/.test(e.message));
  assert.equal(record(b, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: clock('2026-11-20T10:00:00Z'), views: false }).id, 'Q-b-1');
});

test('a relay is idempotent: a second pass relays nothing, and the event is committed once', () => {
  const a = homeDir('a'), b = homeDir('b');
  const q = record(a, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: clock('2026-11-20T10:00:00Z'), views: false }).id;
  copy(a, 'a', b);
  record(b, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'yes', via: 'dashboard' } }, { now: clock('2026-11-20T10:00:00Z'), views: false });
  copy(b, 'b', a);
  assert.equal(relayPass(a, { now: clock('2026-11-20T10:02:00Z') }).relayed.length, 1);
  assert.deepEqual(relayPass(a, { now: clock('2026-11-20T10:02:00Z') }), { relayed: [], refused: [] });
  const mine = readEvents(recordsFile(a)).filter(e => e.ev === 'answer');
  assert.deepEqual(mine.map(e => [e.by, e.from_home?.home, e.from_home?.seq]), [['owner', 'b', 1]]);
});

test('mail across homes: MAIL-a-n to RUN-b-n is delivered by b and the ack commits at once (b is the primary)', () => {
  const a = homeDir('a'), b = homeDir('b');
  const run = record(b, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'fake', lane: 'x' } }, { now: clock('2026-11-20T10:00:00Z'), views: false }).id;
  assert.equal(run, 'RUN-b-1');
  const m = sendMail(a, { by: 'controller', to: run, subject: 'hello', body: 'from a' });
  assert.equal(m.id, 'MAIL-a-1');
  copy(a, 'a', b);
  const got = checkMail(b, { by: 'worker', run, via: 'hook' });
  assert.deepEqual(got.map(x => x.id), ['MAIL-a-1']);
  ackMail(b, { by: 'worker', run, id: 'MAIL-a-1' });
  assert.equal(loadMail(b)['MAIL-a-1'].state, 'acked');
  assert.deepEqual(loadShared(b, 'mail').pending, {});
  copy(b, 'b', a);
  assert.equal(loadMail(a)['MAIL-a-1'].state, 'acked', 'a sees b\'s delivery and ack');
  assert.deepEqual(relayPass(a, {}), { relayed: [], refused: [] }, 'nothing to relay: b committed its own transitions');
});

// answer-pending S1 (RM-a-88, PLAN.md section 7): b answers a's question; until a commits it, b's view knows it waits (b's events only)
function waitingPair() {
  const a = homeDir('a'), b = homeDir('b');
  const q = record(a, { kind: 'question', ev: 'create', by: 'controller', data: qData }, { now: clock('2026-11-20T10:00:00Z'), views: false }).id;
  copy(a, 'a', b);
  const ans = record(b, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'b', text: 'b please', via: 'dashboard' } }, { now: clock('2026-11-20T10:00:00Z'), views: false });
  copy(b, 'b', a);
  return { a, b, q, ans };
}

test('T1: a pending answer from this home reads "answered here (b), waiting for home a" on b with its choice and time; home a\'s view has no wait', () => {
  const { a, b, q, ans } = waitingPair(), vb = loadState(b), va = loadState(a);
  assert.deepEqual(vb.waits, { [q]: { home: 'a', choice: 'b', ts: ans.ts, seq: ans.seq } });
  assert.deepEqual([va.waits, vb.refusals, va.refusals], [{}, {}, {}]);
  assert.deepEqual(view(va), view(vb), 'the items stay the same on both homes');
  assert.equal(vb.items[q].state, 'open');
  const s = qShown(vb, vb.items[q]);
  assert.deepEqual([s.key, s.list, s.short, s.long], ['waiting', 'resolved', 'answered here (b), waiting for home a', `answered here ${ans.ts}: (b); waiting for home a`]);
  assert.equal(qShown(va, va.items[q]).key, 'open', 'the owning home still sees an open question');
});

test('T3: the commit clears it: after relayPass and the copy, the question reads answered on both homes and waits is empty', () => {
  const { a, b, q } = waitingPair();
  assert.equal(relayPass(a, { now: clock('2026-11-20T10:01:00Z') }).relayed.length, 1);
  copy(a, 'a', b);
  const vb = loadState(b), va = loadState(a);
  assert.deepEqual([vb.waits, va.waits], [{}, {}]);
  assert.deepEqual([qShown(vb, vb.items[q]).key, qShown(va, va.items[q]).key], ['answered', 'answered']);
});

test('T4: a refusal of an answer to a still-open question reads open again on b with a\'s why; a new answer waits again', () => {
  const { a, b, q, ans } = waitingPair();
  fs.writeFileSync(path.join(a, 'relay.jsonl'), JSON.stringify({ home: 'b', seq: ans.seq, file: 'records', id: q, ev: 'answer', why: 'the role may not answer', ts: '2026-11-20T10:02:00Z' }) + '\n');
  copy(a, 'a', b);
  const vb = loadState(b), s = qShown(vb, vb.items[q]);
  assert.deepEqual(vb.waits, {});
  assert.deepEqual([s.key, s.list, s.home, s.short], ['refused', 'open', 'a', 'open again: home a refused the answer']);
  assert.match(s.why, /not applied on home a: the role may not answer/);
  assert.equal(s.long, `open again: ${s.why}`);
  assert.deepEqual(loadState(a).refusals, {}, 'the refusal is b\'s, not a\'s');
  record(b, { kind: 'question', ev: 'answer', id: q, by: 'owner', data: { choice: 'a', text: 'a then', via: 'dashboard' } }, { now: clock('2026-11-20T10:03:00Z'), views: false });
  const v2 = loadState(b);
  assert.deepEqual([qShown(v2, v2.items[q]).key, v2.waits[q].choice], ['waiting', 'a']);
});

test('T7: norn rec list and rec show print the words on the answering home; --json carries shown; the owning home prints open', () => {
  const { a, b, q, ans } = waitingPair();
  const row = r => r.out.find(l => l.startsWith(q + ' '));
  assert.equal(row(cli(b, 'rec', 'list')), `${q}  answered here (b), waiting for home a  a/gen  Which basin?`);
  assert.equal(row(cli(b, 'rec', 'list', '--open')), `${q}  answered here (b), waiting for home a  a/gen  Which basin?`, 'still unresolved: listed by --open');
  assert.equal(row(cli(a, 'rec', 'list')), `${q}  open  gen  Which basin?`);
  const sh = cli(b, 'rec', 'show', q);
  assert.equal(sh.code, 0);
  assert.deepEqual(sh.out.slice(0, 2), [`${q} question open: Which basin?`, `  answered here ${ans.ts}: (b); waiting for home a (seq ${ans.seq} here)`]);
  assert.equal(cli(a, 'rec', 'show', q).out[1].trimStart().startsWith('#'), true, 'no extra line when the words are the state');
  assert.equal(JSON.parse(cli(b, 'rec', 'show', q, '--json').out.join('\n')).shown.key, 'waiting');
  const lj = JSON.parse(cli(b, 'rec', 'list', '--json').out.join('\n')).find(i => i.id === q);
  assert.deepEqual([lj.state, lj.shown.key, lj.shown.short], ['open', 'waiting', 'answered here (b), waiting for home a']);
});

// answer-pending S2 (RM-a-88): the controller's to-do, QUESTIONS.md and norn status read the same words
test('T2: the count: a waiting question leaves to_act on the answering home and stays in the owning home\'s until it commits', () => {
  const { a, b, q } = waitingPair(), vb = loadState(b), va = loadState(a);
  assert.equal(controllerTodo(vb.items[q], null, b, vb), null, 'b: the owner answered, nothing to act on');
  assert.equal(asksOwner(vb, vb.items[q]), false);
  assert.equal(controllerTodo(va.items[q], null, a, va), 'open question', 'a: still open until it commits');
  assert.equal(relayPass(a, { now: clock('2026-11-20T10:01:00Z') }).relayed.length, 1);
  copy(a, 'a', b);
  const va2 = loadState(a), vb2 = loadState(b);
  assert.deepEqual([controllerTodo(va2.items[q], null, a, va2), controllerTodo(vb2.items[q], null, b, vb2)], ['answered, not applied', 'answered, not applied']);
});

// 24 December: S3 and S4 had never been built: the digest told the check-in of the question as open, its lane stood under "Needs you", and every idle lane here still waited for the answer.
// Each home writes its own lane bare, so home a's gen is a/gen on home b, never b's own lane of that name (44 of home a's 175 questions, on 12 of the 77 lanes they name, have such a twin on the other PC)
test('S3/S4: a waiting question is no row of the digest on the answering home and holds no lane there; before the answer it is a/gen that asks, not b\'s own lane gen, and only a question of b\'s own controller holds b\'s idle lanes', () => {
  const { a, b, q } = waitingPair(), asked = homeDir('b');
  for (const d of [a, b, asked]) record(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }, { views: false });
  for (const d of [b, asked]) copy(a, 'a', d);
  const of = d => { const w = laneWorld(d); return { digest: tryDigest(d, { name: 'demo' }, { dlv: [], evalAfter: () => ({ met: true, gone: false }), ready: [] }).sections.questions.map(r => [r.id, r.lane]), needs: w.needs, rows: laneRows(w).map(l => [l.name, l.st.group, l.ask, l.st.halt?.id ?? null]).sort() }; };
  assert.deepEqual(of(a), { digest: [[q, 'gen']], needs: { gen: [q] }, rows: [['gen', 'needs', q, null]] }, 'the owning home, until it commits');
  assert.deepEqual(of(asked), { digest: [[q, 'a/gen']], needs: { 'a/gen': [q] }, rows: [['a/gen', 'needs', q, null], ['gen', 'waiting', null, null]] }, 'not answered');
  assert.deepEqual(of(b), { digest: [], needs: {}, rows: [['a/gen', 'away', null, null], ['gen', 'waiting', null, null]] }, 'answered here');
  // on no lane of either home: home a's controller moves no lane of b, so its question holds none here; b's own does
  const free = (d, title) => record(d, { kind: 'question', ev: 'create', by: 'controller', data: { ...qData, title, lane: 'next' } }, { now: () => new Date(), views: false }).id, idle = () => of(asked).rows.find(r => r[0] === 'gen')[3];
  free(a, 'What runs next on a?'); copy(a, 'a', asked);
  assert.equal(idle(), null);
  assert.equal(free(asked, 'What runs next?'), 'Q-b-1'); assert.equal(idle(), 'Q-b-1');
});

// 25 December: every reader worked out for itself which lane a question is about, most by the bare name. The opened Lanes row, the record lists, the generated lists and the controller's tools said of b's own gen what
// home a asks about its gen. And a home can write the other's lanes only bare: a question home a's check-in had asked about a lane only b has was no lane's here, and that lane read as finished, for the tick to
// archive, with the question open (two of the live ones)
function twinLanes() {
  const a = homeDir('a'), b = homeDir('b'), at = clock('2026-11-20T10:00:00Z'), R = (d, kind, ev, by, data, id) => record(d, { kind, ev, by, data, ...(id ? { id } : {}) }, { now: at, views: false }).id;
  const ask = (d, title, lane) => R(d, 'question', 'create', 'checkin', { ...qData, title, lane });
  for (const [d, name] of [[a, 'gen'], [b, 'gen'], [b, 'solo']]) R(d, 'lane', 'create', 'controller', { name });
  const q = { theirs: ask(a, 'Which basin?', 'gen'), solo: ask(a, 'Does solo go on?', 'solo'), ours: ask(b, 'Which valve?', 'gen') }, meet = () => { copy(a, 'a', b); copy(b, 'b', a); };
  meet();
  return { a, b, q, R, ask, meet };
}

test('two homes with a lane of one name: the closed and the opened Lanes row, the reason a lane exists and what it needs are of the same questions, on both homes', () => {
  const { a, b, q } = twinLanes(), want = { a: { gen: q.theirs, 'b/gen': q.ours, 'b/solo': q.solo }, b: { gen: q.ours, solo: q.solo, 'a/gen': q.theirs } };
  for (const [h, d] of [['a', a], ['b', b]]) {
    const w = laneWorld(d), ix = laneIndex(w.items, homeOf(d)), of = f => Object.fromEntries(laneRows(w).map(l => [l.name, f(l.name, l)]));
    assert.deepEqual(of((n, l) => l.ask), want[h], `home ${h}: the closed row`);
    assert.deepEqual(of(n => laneAsks(ix, n).map(x => x.id).join()), want[h], `home ${h}: the opened row`);
    assert.deepEqual(of(n => laneDriver(n, { items: w.items, ix }).sources.map(s => s.id).join()), want[h], `home ${h}: why the lane exists`);
    assert.deepEqual(w.needs, Object.fromEntries(Object.entries(want[h]).map(([n, id]) => [n, [id]])), `home ${h}: what it needs`);
  }
});

test('a question home a asked about a lane only b has holds that lane: nothing calls it finished and the tick does not archive it', () => {
  const { b, q, R } = twinLanes(), run = R(b, 'run', 'start', 'launcher', { kind: 'worker', executor: 'claude', lane: 'solo', stage: 'S1' });
  R(b, 'run', 'end', 'launcher', { exit: 0, outcome: 'done', head: 'c1', branch: 'norn/b/solo' }, run);
  const of = days => { const now = Date.parse('2026-11-20T12:00:00Z') + days * 864e5, at = new Date(now).toISOString(), git = { at, github: null, branches: [], worktrees: [], runs: { [run]: { own: 1, on_main: 'yes', how: 'merge', took: { pr: 5, at: '2026-11-20T11:00:00Z' }, reachable: true } } };
    const s = lanesState({ ...laneWorld(b, { now, live: {}, roadmap: {} }), git }, { all: true }).find(x => x.lane === 'solo'); return [s.group, tickArchives(s, now), stateLine(s)]; };
  const open = of(8);
  assert.deepEqual(open.slice(0, 2), ['needs', false], open[2]); assert.ok(open[2].includes(q.solo), open[2]);
  R(b, 'question', 'answer', 'owner', { choice: 'b', text: 'no', via: 'dashboard' }, q.solo);
  assert.deepEqual(of(8).slice(0, 2), ['old', true], 'answered: finished, and its day has come');
});

// 1 December: home a parked its lane model-limits and home b made its own of that name, to go on there. Two questions of home a's check-in for b's next stage read as asked on a's parked copy: b's lane,
// which waited for the owner's answer, stood as idle
test('a lane that home b took over under its name: what home a writes on it from then on is about b\'s lane, on both homes; what a wrote before, on a lane it took up again, on one it only paused and on one that both had all along is about its own', () => {
  const { a, b, R, ask, meet } = twinLanes(), park = name => R(a, 'lane', 'park', 'controller', { why: name === 'pause' ? 'waits for DIR-1' : 'given to home b' }, `L:a/${name}`), q = {}, names = ['gift', 'loan', 'pause'];
  R(b, 'lane', 'create', 'controller', { name: 'both' }); meet(); R(a, 'lane', 'create', 'controller', { name: 'both' }); park('both'); q['both, parked'] = ask(a, 'both, parked?', 'both');
  for (const name of names) { R(a, 'lane', 'create', 'controller', { name }); q[`${name}, before`] = ask(a, `${name}, before?`, name); park(name); q[`${name}, parked`] = ask(a, `${name}, parked?`, name); }
  meet(); for (const name of names) { R(b, 'lane', 'create', 'controller', { name }); q[`${name}, after`] = ask(a, `${name}, after?`, name); }
  R(a, 'lane', 'archive', 'owner', { why: 'b builds it' }, 'L:a/gift'); R(a, 'lane', 'unpark', 'controller', { why: 'a goes on' }, 'L:a/loan'); meet();
  const on = d => { const { items } = loadState(d); return Object.fromEntries(Object.entries(q).map(([k, id]) => [k, laneHere(items[id], homeOf(d), items)])); };
  assert.deepEqual(on(b), { 'gift, before': 'a/gift', 'gift, parked': 'a/gift', 'gift, after': 'gift', 'loan, before': 'a/loan', 'loan, parked': 'a/loan', 'loan, after': 'a/loan', 'pause, before': 'a/pause', 'pause, parked': 'a/pause', 'pause, after': 'a/pause', 'both, parked': 'a/both' });
  assert.deepEqual(on(a), { 'gift, before': 'gift', 'gift, parked': 'gift', 'gift, after': 'b/gift', 'loan, before': 'loan', 'loan, parked': 'loan', 'loan, after': 'loan', 'pause, before': 'pause', 'pause, parked': 'pause', 'pause, after': 'pause', 'both, parked': 'both' });
  assert.deepEqual(laneRows(laneWorld(b)).filter(l => l.name === 'gift').map(l => [l.st.group, l.ask]), [['needs', q['gift, after']]]);
});

// two decisions of 20 November named a lane of home a that has no record; home b made its own of that name 15 days later. And the page writes a changed slop rule on the name slop-rules, a real lane on home a alone
test('a record on a lane its home does not have is about the other home\'s only if that lane was there within a day, and only from a check-in or a controller', () => {
  const { a, b, R, meet } = twinLanes(), dec = (d, by, lane) => R(d, 'decision', 'create', by, { lane, question: `on ${lane}`, choice: 'x', why: 'w' }), late = (d, name, now) => record(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name } }, { now: clock(now), views: false });
  const soon = dec(a, 'checkin', 'soon'), old = dec(a, 'checkin', 'old'), page = dec(b, 'dashboard', 'rules'); R(a, 'lane', 'create', 'controller', { name: 'rules' }); const own = dec(b, 'checkin', 'rules');
  late(b, 'soon', '2026-11-20T20:00:00Z'); late(b, 'old', '2026-12-05T10:00:00Z'); meet();
  const { items } = loadState(b); assert.deepEqual([soon, old, page, own].map(id => laneHere(items[id], homeOf(b), items)), ['soon', 'a/old', 'rules', 'a/rules']);
});

test('the record list, the controller\'s tools, the generated lists, STATUS.md and the digest name the lane of a question or a decision the same, and a filter by lane finds that lane\'s alone', async () => {
  const { a, b, q, R, meet } = twinLanes(), lanes = { [q.theirs]: 'a/gen', [q.solo]: 'solo', [q.ours]: 'gen' }, far = '2027-11-20T10:00:00Z';
  R(a, 'question', 'say', 'owner', { text: 'what is a basin?', via: 'dashboard' }, q.theirs);
  R(a, 'lane', 'claim', 'controller', { until: far, why: 'edits', via: 'chat:chat' }, 'L:a/gen');
  const dec = R(a, 'decision', 'create', 'controller', { lane: 'gen', question: 'the colour', choice: 'blue', why: 'w' }); meet();
  const list = (...f) => Object.fromEntries(cli(b, 'rec', 'list', ...f).out.map(l => l.split('  ')).map(x => [x[0], x[2]]));
  assert.deepEqual(list('--kind', 'Q'), lanes);
  assert.deepEqual([list('--kind', 'Q', '--lane', 'gen'), list('--lane', 'a/gen')], [{ [q.ours]: 'gen' }, { [q.theirs]: 'a/gen', [dec]: 'a/gen', 'L:a/gen': '' }]);
  assert.deepEqual(JSON.parse(cli(b, 'rec', 'list', '--kind', 'Q', '--json').out.join('\n')).map(i => [i.id, i.lane]).sort(), Object.entries(lanes).sort());
  const ctx = context({ state: b, project: null, profile: 'controller', client: 'test', env: {}, cli: (...x) => main(...x) }), tool = async (name, args = {}) => (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, ctx)).result;
  const box = await tool('norn_inbox'), all = await tool('norn_records', { kind: 'question' }), own = await tool('norn_records', { kind: 'question', lane: 'gen' });
  assert.deepEqual(Object.fromEntries(box.structuredContent.items.filter(i => i.kind === 'question').map(i => [i.id, i.lane])), lanes);
  assert.deepEqual([Object.fromEntries(all.structuredContent.rows.map(i => [i.id, i.lane])), own.structuredContent.rows.map(i => i.id)], [lanes, [q.ours]]);
  assert.ok(all.content[0].text.includes(`${q.theirs}  open  a/gen  Which basin?`), all.content[0].text);
  refreshViews(b); const md = f => fs.readFileSync(path.join(b, 'views', f), 'utf8');
  assert.deepEqual([...md('OWNER-QUESTIONS.md').matchAll(/### (\S+) .*\nlane (\S+) /g)].map(m => [m[1], m[2]]).sort(), Object.entries(lanes).sort());
  assert.match(md('DECISIONS-LOG.md'), new RegExp(`\\| ${dec} \\| in-force \\| [^|]+ \\| a/gen \\|`));
  const now = new Date('2026-11-20T11:00:00Z'), said = buildStatus({ state: b, now, budget: {} }).text.split(/\r?\n/).filter(l => l.startsWith(`- ${q.theirs} `));
  assert.deepEqual(said.map(l => l.replace(/:.*/, '')), [`- ${q.theirs} open a/gen`, `- ${q.theirs} HELD REPLY a/gen`], 'one lane, one name in STATUS.md');
  const row = tryDigest(b, { name: 'demo' }, { now: now.getTime(), dlv: [], evalAfter: () => ({ met: true, gone: false }), ready: [] }).sections.questions.find(r => r.id === q.theirs);
  assert.deepEqual([row.lane, row.held_reply?.who], ['a/gen', 'the controller chat']);
});

test('a decision on b\'s own lane is no answer to home a\'s question on its lane of that name, neither refused at the write nor hinted later; b\'s answer by name goes through and home a commits it', () => {
  const { a, b, q, R, ask, meet } = twinLanes(), pick = { lane: 'gen', question: 'the colour', choice: 'OWNER PICK: blue', why: 'w' }, decide = data => R(b, 'decision', 'create', 'controller', { ...pick, ...data });
  const hints = () => tryDigest(b, { name: 'demo' }, { dlv: [], evalAfter: () => ({ met: true, gone: false }), ready: [] }).sections.questions.filter(r => r.answered_by).map(r => [r.id, r.answered_by]);
  R(b, 'question', 'withdraw', 'controller', { why: 'moot' }, q.ours);
  assert.equal(decide({}), 'DEC-b-1'); assert.deepEqual(hints(), []);
  // the same lane: b's own question on it, and home a's on b's lane solo
  const hue = ask(b, 'Which hue?', 'gen');
  for (const [lane, id] of [['gen', hue], ['solo', q.solo]]) assert.throws(() => decide({ lane }), e => e instanceof RecordError && e.message.startsWith(`${id} is open on lane ${lane} - pass --answers ${id}`), lane);
  // an earlier decision of b on solo is none that could answer it: the numbers of two homes' logs say nothing about which came first
  assert.deepEqual(hints(), []);
  // the owner's words on home a's question, given on b, whose controller can write that lane only bare
  decide({ choice: 'b: B', answers: q.theirs, owner_words: 'b please' });
  assert.equal(loadState(b).waits[q.theirs]?.choice, 'b'); meet();
  const r = relayPass(a, { now: clock('2026-11-20T11:00:00Z') });
  assert.deepEqual([r.refused, loadState(a).items[q.theirs].state], [[], 'answered']);
  // another lane is another lane
  const other = decide({ lane: 'solo', not_an_answer: true, choice: 'x', owner_words: 'red' });
  assert.throws(() => R(b, 'question', 'answer', 'owner', { from: other }, hue), e => e instanceof RecordError && e.message === `${other} is on lane solo, ${hue} on lane gen: not its answer`);
});

test('a hold on b\'s own lane keeps b\'s check-in from that lane alone, not from home a\'s question on its lane of that name; the chat\'s act there holds no lane of b', async () => {
  const { a, b, q, R, meet } = twinLanes(), reply = id => R(b, 'question', 'reply', 'checkin', { text: 'a pool' }, id), held = lane => e => e instanceof RecordError && e.message.startsWith(`L:${lane} is held by`), far = '2027-11-20T10:00:00Z';
  R(b, 'lane', 'claim', 'controller', { until: far, why: 'edits' }, 'L:b/gen');
  assert.throws(() => reply(q.ours), held('b/gen')); reply(q.theirs);
  R(b, 'lane', 'release', 'controller', { why: 'done' }, 'L:b/gen'); R(a, 'lane', 'claim', 'controller', { until: far, why: 'edits' }, 'L:a/gen'); meet();
  reply(q.ours); assert.throws(() => reply(q.theirs), held('a/gen'));
  const chat = context({ state: b, project: null, profile: 'chat', client: 'chat', env: {}, cli: (...x) => main(...x), approvalMs: 60000, pollMs: 10, notifyFn: () => {} }), claims = () => loadState(b).items['L:b/gen'].history.filter(h => h.ev === 'claim').length, had = claims();
  const drop = async id => { const r = (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'norn_record_event', arguments: { id, event: 'withdraw', fields: { why: 'moot' } } } }, chat)).result; assert.ok(!r.isError, r.content[0].text); };
  await drop(q.theirs); assert.equal(claims(), had);
  await drop(q.ours); assert.equal(claims(), had + 1, 'its own lane is held while the chat works on it');
});

test('a run\'s question is posted though home a\'s lane of the same name asked those words once; a lane b took over with its notes does not ask the same line of them again', () => {
  const { a, b, R, meet } = twinLanes(), notes = '# NOTES\n\n## Owner rulings needed\n\n1. Where does the landed list live?\n   - (a) on the page (recommended)\n   - (b) in the header\n';
  const run = R(b, 'run', 'start', 'launcher', { kind: 'worker', executor: 'claude', lane: 'gen', stage: 'S1', notes: 'C:/b/notes/gen/NOTES.md' }); R(b, 'run', 'end', 'launcher', { exit: 0, outcome: 'done' }, run);
  const asks = () => runAsks(loadState(b).items, run, { files: { 'NOTES.md': notes }, dir: 'C:/b/notes/gen', home: homeOf(b) }).map(x => x.data.title), title = 'gen: Where does the landed list live?', line = notes.split('\n').findIndex(l => l.startsWith('1. ')) + 1;
  const theirs = origin => { const id = R(a, 'question', 'create', 'controller', { ...qData, title, ...(origin ? { origin } : {}) }); R(a, 'question', 'withdraw', 'controller', { why: 'moot' }, id); meet(); };
  theirs(); assert.deepEqual(asks(), [title]);
  theirs({ file: 'C:/a/notes/gen/NOTES.md', section: 'Owner rulings needed', line: line + 40 }); assert.deepEqual(asks(), [title], 'another line');
  theirs({ file: 'C:/a/notes/gen/NOTES.md', section: 'Owner rulings needed', line }); assert.deepEqual(asks(), [], 'the same note, copied');
  // home a asked it on a lane that it gave away afterwards: the lane goes on here with its questions, wherever the line stands by now
  R(a, 'lane', 'create', 'controller', { name: 'gift' }); R(a, 'question', 'create', 'controller', { ...qData, title: 'gift: Where does the landed list live?', lane: 'gift', origin: { file: 'C:/a/notes/gift/NOTES.md', section: 'Owner rulings needed', line: line + 40 } });
  const on = R(b, 'run', 'start', 'launcher', { kind: 'worker', executor: 'claude', lane: 'gift', stage: 'S2', notes: 'C:/b/notes/gift/NOTES.md' }), again = () => { meet(); return runAsks(loadState(b).items, on, { files: { 'NOTES.md': notes }, dir: 'C:/b/notes/gift', home: homeOf(b) }).map(x => x.data.title); };
  R(b, 'run', 'end', 'launcher', { exit: 0, outcome: 'done' }, on); R(a, 'lane', 'park', 'controller', { why: 'given to home b' }, 'L:a/gift'); R(b, 'lane', 'create', 'controller', { name: 'gift' });
  assert.deepEqual(again(), []); R(a, 'lane', 'unpark', 'controller', { why: 'a goes on' }, 'L:a/gift'); assert.deepEqual(again(), ['gift: Where does the landed list live?'], 'two lanes again');
});

test('a stage queued behind an answer: answered here, it waits for home a to write it, and asks you no more', () => {
  const { b, q, ans } = waitingPair(), asked = homeDir('b'); copy(path.join(b, 'homes', 'a'), 'a', asked);
  const line = d => { record(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'next' } }, { views: false });
    const run = record(d, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'next', stage: 'S1', after: [{ kind: 'q', id: q, state: 'answered' }] } }, { views: false }).id;
    const w = laneWorld(d); w.queue = { at: ans.ts, rows: { [run]: { ready: false, terms: [`after q:${q}:answered unmet`] } } }; const s = lanesState(w, { all: true }).find(x => x.lane === 'next'); return [s.reason, s.who]; };
  assert.deepEqual(line(asked), [`Queued: RUN-b-1 (stage S1), waits for the answer to ${q}`, 'you or the controller']);
  assert.deepEqual(line(b), [`Queued: RUN-b-1 (stage S1), waits for home a to write your answer to ${q}`, 'home a']);
});

test('T9: QUESTIONS.md lists a waiting question under Open without counting it, with its line; norn status prints the short words, never STALE', () => {
  const { a, b, q, ans } = waitingPair(), vb = loadState(b), va = loadState(a);
  const md = renderQuestions(vb, i => i.data.lane);
  assert.match(md, /## Open \(0\)/);
  const block = md.slice(md.indexOf('## Open'), md.indexOf('## Answered, not applied'));
  assert.ok(block.includes(`### ${q} · Which basin?`), 'still listed under Open');
  assert.ok(block.includes(`answered here ${ans.ts}: (b); waiting for home a`), 'with the long line');
  assert.match(renderQuestions(va, i => i.data.lane), /## Open \(1\)/, 'the owning home counts it');
  assert.doesNotMatch(renderQuestions(va, i => i.data.lane), /waiting for home/);
  const now = new Date('2026-12-01T12:00:00Z'), line = d => buildStatus({ state: d, now, budget: {} }).text.split(/\r?\n/).find(l => l.startsWith(`- ${q} `));
  assert.equal(line(b), `- ${q} answered here (b), waiting for home a a/gen: Which basin?`);
  assert.equal(line(a), `- ${q} open STALE gen: Which basin?`, 'the owning home: open, stale after a day');
});
