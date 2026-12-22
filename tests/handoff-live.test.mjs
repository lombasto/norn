// The live hand-off state (handoffs.mjs handoffOf): one server-side field every page reads. Unit cases over a real records fold (fresh
// run, hand-off pending at each step, resumed, ended, refused, a slop resume), then one dashboard fixture walked through a hand-off:
// the Lanes, Runs and Map pages, the controller window's Now view, the live feed head and the plain log each show the chip / line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { record, loadState } from '../engine/lib/records.mjs';
import { handoffOf, handoffWords, HANDOFF_WAIT_MS } from '../engine/lib/handoffs.mjs';
import { renderTab, loadTab, loadParts } from '../engine/dash/ui.mjs';
import { renderFeedHead } from '../engine/dash/cells.mjs';
import { hoChip } from '../engine/dash/widgets.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const start = (S, data = {}) => record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'relay', ...data } }).id;
const end = (S, id, outcome = 'handoff') => record(S, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome } });
const resume = (S, id, data) => record(S, { kind: 'run', ev: 'resume', id, by: 'launcher', data });
const items = S => loadState(S).items;

test('handoffOf: a fresh run and a run whose session goes on are no hand-off', () => {
  const S = mkTmp('meta-ho-'), a = start(S);
  assert.equal(handoffOf(items(S)[a], items(S), { wrote: () => false }), null, 'fresh run');
  end(S, a, 'done');
  assert.equal(handoffOf(items(S)[a], items(S)), null, 'ended DONE');
  assert.equal(handoffOf(null, {}), null);
});

test('handoffOf: pending while the session closes, the supervisor decides, the next run waits and starts; resumed once it talks', () => {
  const S = mkTmp('meta-ho-'), a = start(S);
  let I = items(S);
  // the worker wrote HANDOFF; its executor is still alive (RUN-65 of solve-shack: a background suite kept it running)
  const closing = handoffOf(I[a], I, { wrote: id => id === a });
  assert.deepEqual({ ...closing, text: undefined }, { phase: 'pending', step: 'closing', session: 2, run: a, from: a, text: undefined, short: 'hand-off: session 2 next' });
  assert.match(closing.text, /^hand-off in progress - session 2 next/);
  // it exited HANDOFF, no resume verdict yet: pending for at most waitMs
  end(S, a); I = items(S);
  assert.equal(handoffOf(I[a], I).step, 'ending');
  assert.equal(handoffOf(I[a], I).text, 'hand-off in progress - session 2 next');
  assert.equal(handoffOf(I[a], I, { now: Date.parse(I[a].updated) + HANDOFF_WAIT_MS }).step, 'ending', 'a slow supervisor still decides');
  assert.equal(handoffOf(I[a], I, { now: Date.parse(I[a].updated) + HANDOFF_WAIT_MS + 1 }), null, 'a supervisor that never decided: the hand-off is no longer in progress');
  const t = Date.parse(I[a].updated) + 30 * 60000, read = { ...I[a], updated: new Date(t).toISOString(), history: [...I[a].history, { ev: 'review', by: 'checkin', ts: new Date(t).toISOString(), data: { refs: [] } }] };
  assert.equal(handoffOf(read, { ...I, [a]: read }, { now: t + 1000 }), null, 'a review 30 min after it does not open the wait again');
  // the resume is queued (a cap slot), then starts
  const q = record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'relay', resume_of: a, resumes: 1 } }).id;
  resume(S, a, { next: q, count: 1, max: 2 }); I = items(S);
  assert.deepEqual([handoffOf(I[a], I).step, handoffOf(I[q], I).step, handoffOf(I[q], I).session], ['queued', 'queued', 2]);
  // a run that starts straight away (the usual path): the new run is the tip of the chain from either end
  const S2 = mkTmp('meta-ho-'), x = start(S2); end(S2, x); const y = start(S2, { resume_of: x, resumes: 1 }); resume(S2, x, { next: y, count: 1, max: 2 });
  const J = items(S2), silent = { talked: () => false }, talking = { talked: id => id === y };
  for (const id of [x, y]) assert.deepEqual({ ...handoffOf(J[id], J, silent), text: undefined }, { phase: 'pending', step: 'starting', session: 2, run: y, from: x, text: undefined, short: 'hand-off: session 2 starting' }, id);
  assert.equal(handoffOf(J[x], J, silent).text, 'hand-off in progress - session 2 starting');
  const on = handoffOf(J[y], J, talking);
  assert.deepEqual([on.phase, on.session, on.text, on.short], ['resumed', 2, 'resumed after hand-off (session 2)', 'resumed (session 2)']);
  assert.equal(handoffOf(J[x], J, talking).phase, 'resumed', 'the old run says where its work went on');
  // session 2 hands off in turn: session 3 next
  assert.equal(handoffOf(J[x], J, { ...talking, wrote: id => id === y }).text, 'hand-off in progress - session 3 next (the last session is closing)');
  // the chain ended: its tip's own state says how
  end(S2, y, 'done');
  assert.equal(handoffOf(items(S2)[x], items(S2), talking), null, 'ended');
});

// one project, to 22 December: 52 of its 57 resumes waited in the queue and started under an id of their own; "session n starting" was said of none of them
test('handoffOf: a resume that waited in the queue runs under an id of its own, filled or queued again: one hand-off from every run of it; another run that names the same hand-off is none', () => {
  const S = mkTmp('meta-ho-'), a = start(S); end(S, a);
  const queue = () => record(S, { kind: 'run', ev: 'queue', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'relay', resume_of: a, resumes: 1 } }).id;
  const q = queue(), again = queue(), on = (ev, id, data) => record(S, { kind: 'run', ev, id, by: 'launcher', data });
  resume(S, a, { next: q, count: 1, max: 2 }); on('withdraw', q, { next: again, why: 'queued again' });
  const said = (id, o) => { const I = items(S), h = handoffOf(I[id], I, o); return h && [h.step ?? h.phase, h.session, h.run, h.from]; };
  for (const id of [a, q, again]) assert.deepEqual(said(id), ['queued', 2, again, a], id);
  const b = start(S, { resume_of: a, resumes: 1, from_queue: again }); on('fill', again, { next: b });
  for (const id of [a, q, again, b]) assert.deepEqual([said(id, { talked: () => false }), said(id)], [['starting', 2, b, a], ['resumed', 2, b, a]], id);
  assert.equal(said(start(S, { resume_of: a, resumes: 1 }), { talked: () => false }), null, 'a second run on the same hand-off is not the session it went on as');
});

test('handoffOf: a refused resume and a slop / Done-check resume are no hand-off in progress', () => {
  const S = mkTmp('meta-ho-'), a = start(S); end(S, a); resume(S, a, { refused: 'cap 2/2', count: 2, max: 2 });
  assert.equal(handoffOf(items(S)[a], items(S)), null);
  const T = mkTmp('meta-ho-'), b = start(T); end(T, b, 'done'); const c = start(T, { resume_of: b, slop_of: b });
  assert.equal(handoffOf(items(T)[c], items(T), { talked: () => false }), null);
  assert.equal(handoffWords(null), null);
});

test('hoChip: one chip shape, the words escaped, the tip named on an older run', () => {
  const h = { phase: 'pending', step: 'starting', session: 2, run: 'RUN-4', from: 'RUN-3', text: 'hand-off in progress - session 2 starting' };
  assert.match(hoChip(h, 'RUN-3'), /^<span class="ho pending" role="status"><span class="pulse" aria-hidden="true"><\/span><span>hand-off in progress - session 2 starting <span class="id">RUN-4<\/span>/);
  assert.doesNotMatch(hoChip(h, 'RUN-4'), /class="id"/);
  assert.match(hoChip({ ...h, phase: 'resumed', text: 'resumed after hand-off (session 2)' }), /class="ho resumed"/);
  assert.match(hoChip({ ...h, short: 'hand-off: session 2 starting' }, null, { short: true }), /title="hand-off in progress - session 2 starting"><span class="pulse" aria-hidden="true"><\/span><span>hand-off: session 2 starting</);
  assert.equal(hoChip(null), '');
});

test('dashboard: every page that shows the run or its lane carries the hand-off chip, from pending to resumed', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, ui = async r => (await f.get(r)).data, now = Date.now(), ctx = { now, project: 'kestrel' };
    record(S, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'relay' } });
    fs.mkdirSync(path.join(S, 'logs'), { recursive: true });
    const log = path.join(S, 'logs', 'relay.log'); fs.writeFileSync(log, 'start RUN-x\n');
    const sid1 = 'aaaaaaaa-0000-4000-8000-000000000001', sid2 = 'aaaaaaaa-0000-4000-8000-000000000002';
    const a = start(S, { log, session_id: sid1 });
    fs.writeFileSync(path.join(S, 'hb', `${a}.hb`), '{}');
    // 1. the session wrote HANDOFF and is closing
    fs.mkdirSync(path.join(S, 'results', a), { recursive: true });
    fs.writeFileSync(path.join(S, 'results', a, 'HANDOFF.md'), 'next: the suite\n');
    fs.writeFileSync(path.join(S, 'results', a, 'result.json'), JSON.stringify({ v: 1, run: a, outcome: 'handoff', handoff: 'HANDOFF.md', at: new Date().toISOString() }));
    const lane = (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === 'relay');
    // the Lanes row is the lane's state (lanestate.mjs): a session that is closing still runs - its chip is the run's, on Runs and the feed head
    assert.deepEqual([lane.st.state, lane.st.run, 'handoff' in lane], ['running', a, false], JSON.stringify(lane.st));
    // 2. it ended; the supervisor started session 2, which has said nothing yet
    end(S, a); fs.rmSync(path.join(S, 'hb', `${a}.hb`));
    const b = start(S, { log, session_id: sid2, resume_of: a, resumes: 1 }); resume(S, a, { next: b, count: 1, max: 2 });
    fs.writeFileSync(path.join(S, 'hb', `${b}.hb`), '{}');
    const tree = (await f.get('/api/agents?project=kestrel')).data.tree;
    assert.deepEqual([a, b].map(id => tree.find(n => n.id === id)?.handoff?.text), Array(2).fill('hand-off in progress - session 2 starting'));
    const r0 = await loadTab('runs', 'kestrel', ui), runs = renderTab('runs', { ...r0, ...await loadParts('runs', 'kestrel', r0, ui), parts_loading: false }, ctx);   // the ended run is in the history part
    assert.match(runs, new RegExp(`id="node-${b}"[^]*?<div class="rline small rho"><span class="ho pending"[^]*?session 2 starting`));
    const old = runs.match(new RegExp(`id="node-${a}"[^]*?<!--/row-->`))?.[0] ?? '';   // run-closure S4: an ended run's closure line names what followed
    assert.match(old, new RegExp(`resumed by <button class="lnk" data-act="run-open" data-run="${b}"[^>]*>${b}</button> \\(running\\)`), 'the old run names the run its work went on in');
    assert.doesNotMatch(old, /class="ho /, 'said once: no chip beside "resumed by" (the chip is on the live run)');
    const lanes = await loadTab('lanes', 'kestrel', ui);
    assert.deepEqual([lanes.lanes.find(l => l.name === 'relay')?.st.run, lanes.lanes.find(l => l.name === 'relay')?.st.reason], [b, 'Hand-off in progress - session 2 starting']);
    assert.match(renderTab('lanes', lanes, ctx), /id="lane-relay"[^]*?class="lnow small" title="Hand-off in progress - session 2 starting"><span class="prose pinline">Hand-off in progress - session 2 starting</, 'the Lanes row says it in its now line');
    const side = (await ui('/api/home?project=kestrel')).side;   // the window's panel reads its Now view from here (index.html inbox)
    assert.equal(side.now.find(n => n.run === b)?.handoff?.step, 'starting');
    assert.match(inboxPanel('now', side, ctx), /class="hrow ho-row"><span class="ho pending"/);
    // 3. session 2 talks: resumed
    const dir = path.join(f.root, 'claude-projects', 'C--fx-wt');
    fs.writeFileSync(path.join(dir, `${sid2}.jsonl`), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), requestId: 'r1',
      message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 9, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 } } }) + '\n');
    const l2 = (await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === 'relay');
    assert.deepEqual([l2.st.state, l2.st.run, l2.st.reason.startsWith(`${b} running `)], ['running', b, true], 'once session 2 talks the lane reads as its run running');
    // 4. the chain ends: no chip anywhere
    end(S, b, 'done'); fs.rmSync(path.join(S, 'hb', `${b}.hb`));
    assert.doesNotMatch((await f.get('/api/lanes?project=kestrel')).data.lanes.find(l => l.name === 'relay').line, /hand-off/i);
    assert.doesNotMatch(renderTab('lanes', await loadTab('lanes', 'kestrel', ui), ctx), /class="ho /);
  } finally { await f.done(); }
});

test('live feed head: the hand-off chip under the head line', () => {
  const h = { run: 'RUN-3', dwarf: { id: 'balin', name: 'Balin' }, state: 'running', handoff: { phase: 'pending', step: 'closing', session: 2, run: 'RUN-3', from: 'RUN-3', text: 'hand-off in progress - session 2 next (the last session is closing)' } };
  assert.match(renderFeedHead(h), /<div class="fh-ho"><span class="ho pending" role="status"><span class="pulse"/);
  assert.doesNotMatch(renderFeedHead({ ...h, handoff: null }), /fh-ho/);
});
