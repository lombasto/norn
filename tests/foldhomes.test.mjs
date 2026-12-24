// RM-46 S1d (multi-home SPEC 3.7, 3.8, 4.2, 4.6): the merged fold of the own log + the other homes' copies, record() on the merged
// view (pending, the double-pending refusal, the foreign-lane refusal, the HLC ts), the relay at the primary + relay.jsonl, cross-home
// mail. Synthetic homes a (bare) and b, project dirs on temp trees only; "the fetch" is a verbatim copy of the other home's shared
// files into <state>/homes/<h>/ (sync.test covers the git side). Clocks are injected; no test sleeps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, fold, foldHomes, loadState, loadShared, readEvents, recordsFile, RecordError, SHARED_KINDS, KINDS } from '../engine/lib/records.mjs';
import { loadRoadmap } from '../engine/lib/roadmap.mjs';
import { loadMail, sendMail, checkMail, ackMail } from '../engine/lib/mail.mjs';
import { relayPass } from '../engine/lib/sync.mjs';
import { tryDigest } from '../engine/lib/digest.mjs';
import { qShown, asksOwner } from '../engine/lib/qshown.mjs';
import { controllerTodo } from '../engine/lib/mcp.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { laneRows } from '../engine/lib/lanes.mjs';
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
  assert.equal(row(cli(b, 'rec', 'list')), `${q}  answered here (b), waiting for home a  gen  Which basin?`);
  assert.equal(row(cli(b, 'rec', 'list', '--open')), `${q}  answered here (b), waiting for home a  gen  Which basin?`, 'still unresolved: listed by --open');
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
// Each home writes its own lane bare, so home a's gen is a/gen on home b, never b's own lane of that name (44 of the 175 lanes home a's questions name have such a twin on the other PC)
test('S3/S4: a waiting question is no row of the digest on the answering home and holds no lane there, neither its own nor the idle ones; before the answer it is a/gen that asks, not b\'s own lane gen', () => {
  const { a, b, q } = waitingPair(), asked = homeDir('b'); copy(a, 'a', asked);
  for (const d of [b, asked]) record(d, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }, { views: false });
  const of = d => { const w = laneWorld(d); return { digest: tryDigest(d, { name: 'demo' }, { dlv: [], evalAfter: () => ({ met: true, gone: false }), ready: [] }).sections.questions.map(r => [r.id, r.lane]), needs: w.needs, rows: laneRows(w).map(l => [l.name, l.st.group, l.ask, l.st.halt?.id ?? null]).sort() }; };
  assert.deepEqual(of(a), { digest: [[q, 'gen']], needs: { gen: [q] }, rows: [] }, 'the owning home, until it commits');
  assert.deepEqual(of(asked), { digest: [[q, 'a/gen']], needs: { 'a/gen': [q] }, rows: [['gen', 'waiting', null, q]] }, 'not answered: nothing runs here, so the idle lane waits for it');
  assert.deepEqual(of(b), { digest: [], needs: {}, rows: [['gen', 'waiting', null, null]] }, 'answered here');
  // with a record of a's lane the question is that lane's own: it holds no other
  record(a, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'gen' } }, { views: false }); for (const d of [b, asked]) copy(a, 'a', d);
  assert.deepEqual([of(asked).rows, of(b).rows], [[['a/gen', 'needs', q, null], ['gen', 'waiting', null, null]], [['a/gen', 'away', null, null], ['gen', 'waiting', null, null]]]);
});

test('T9: QUESTIONS.md lists a waiting question under Open without counting it, with its line; norn status prints the short words, never STALE', () => {
  const { a, b, q, ans } = waitingPair(), vb = loadState(b), va = loadState(a);
  const md = renderQuestions(vb);
  assert.match(md, /## Open \(0\)/);
  const block = md.slice(md.indexOf('## Open'), md.indexOf('## Answered, not applied'));
  assert.ok(block.includes(`### ${q} · Which basin?`), 'still listed under Open');
  assert.ok(block.includes(`answered here ${ans.ts}: (b); waiting for home a`), 'with the long line');
  assert.match(renderQuestions(va), /## Open \(1\)/, 'the owning home counts it');
  assert.doesNotMatch(renderQuestions(va), /waiting for home/);
  const now = new Date('2026-12-01T12:00:00Z'), line = d => buildStatus({ state: d, now, budget: {} }).text.split(/\r?\n/).find(l => l.startsWith(`- ${q} `));
  assert.equal(line(b), `- ${q} answered here (b), waiting for home a a/gen: Which basin?`);
  assert.equal(line(a), `- ${q} open STALE gen: Which basin?`, 'the owning home: open, stale after a day');
});
