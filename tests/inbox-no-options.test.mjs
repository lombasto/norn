// ask-options S2 (DIR-b-38): an open question with no options says so on its Inbox card - one plain line (with the source link when
// it has an origin) in place of the options block - so "no choices were given" is not mistaken for "the choices failed to load".
import test from 'node:test';
import assert from 'node:assert/strict';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { record } from '../engine/lib/records.mjs';
import { laneWorld } from '../engine/lib/lanestate.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const NOW = Date.parse('2026-12-01T09:00:00Z'), NONE = 'No options were given: write your answer below.';
const q = (id, extra) => ({ type: 'question', id, project: 'kestrel', title: `ask ${id}`, lane: 'gen', created: '2026-12-01T08:00:00Z', state: 'open', ...extra });
const card = (html, id) => html.match(new RegExp(`<article class="q openq" id="q-${id}">[\\s\\S]*?</article>`))?.[0] ?? '';
const origin = { file: 'docs/PLAN.md', section: '3.2', line: 12 };

test('inbox: a question with no options says so (with its source link when it has one); one with options renders its options as before', () => {
  const html = inboxPanel('needs', { items: [q('Q-1', { options: [] }), q('Q-2', { options: [], origin }),
    q('Q-3', { options: [{ key: 'a', text: 'SQLite' }, { key: 'b', text: 'flat files' }], origin })] }, { project: 'kestrel', now: NOW });
  const [c1, c2, c3] = ['Q-1', 'Q-2', 'Q-3'].map(id => card(html, id));
  assert.ok(c1 && c2 && c3, 'all three cards render');
  assert.match(c1, new RegExp(`<div class="small mute qsrc" id="qsrc-Q-1">${NONE}</div>`));
  assert.doesNotMatch(c1, /data-ins=|class="opts"/);
  assert.match(c1, /data-act="answer" data-project="kestrel" data-id="Q-1" disabled title="Pick an option or write your answer">/, 'B3: no options, the same one Answer (it sends the words)');
  assert.match(c2, new RegExp(`<div class="small mute qsrc" id="qsrc-Q-2">${NONE} · from <button class="lnk" data-ins="path:docs/PLAN.md" data-line="12" title="docs/PLAN.md">PLAN.md#3.2</button></div>`));
  assert.doesNotMatch(c2, /class="opts"/);
  assert.doesNotMatch(c3, /No options were given/);
  assert.match(c3, /<div class="small mute qsrc" id="qsrc-Q-3">2 options · no recommendation given · from <button class="lnk"[^>]*>PLAN\.md#3\.2<\/button><\/div><div class="opts" role="radiogroup" aria-label="Options of Q-3" data-id="Q-3"><div class="opt" data-key="a" role="radio"/);
  assert.match(c3, /data-act="answer" data-project="kestrel" data-id="Q-3" disabled title="Pick an option or write your answer"><svg[^]*?<\/svg>Answer<\/button>/);
  for (const c of [c1, c2, c3]) assert.match(c, /<textarea id="ans-Q-\d"/, 'the answer box stays on every card');
});

// asks-shape AS1 (RM-b-111): the star is drawn only from a recommend key, so a question with options and none says so in its options head
test('AS1 (l) the options head: "no recommendation given" with no recommend, "no recommendation: <why>" (escaped) with recommend_none; neither with recommend', () => {
  const two = [{ key: 'a', text: 'top shelf' }, { key: 'b', text: 'bottom shelf' }];
  const html = inboxPanel('needs', { items: [q('Q-4', { options: two }), q('Q-5', { options: two, recommend_none: 'only you know <the room>' }),
    q('Q-6', { options: two, recommend: { key: 'b', why: 'easier to reach' } })] }, { project: 'kestrel', now: NOW });
  const head = id => card(html, id).match(/<div class="small mute qsrc"[^]*?<\/div>/)?.[0] ?? '';
  assert.match(head('Q-4'), /2 options · no recommendation given</);
  assert.match(head('Q-5'), /2 options · no recommendation: only you know &lt;the room&gt;</); assert.doesNotMatch(head('Q-5'), /given/);
  assert.doesNotMatch(head('Q-6'), /no recommendation/);
  assert.match(card(html, 'Q-6'), /data-key="b"[^]*?recommended/, 'the star and the word on the recommended option');
});

test('AS1 (m) GET /api/inbox: a question recorded with recommend_none carries it on its row', async () => {
  const f = await fixture();
  try {
    const id = record(f.pa.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'Which shelf?', lane: 'gen', options: [{ key: 'a', text: 'top' }, { key: 'b', text: 'bottom' }], recommend_none: 'only you know the room' } }).id;
    const row = (await f.get('/api/inbox?project=kestrel')).data.items.find(i => i.id === id);
    assert.equal(row?.recommend_none, 'only you know the room');
  } finally { await f.done(); }
});

// AS4 (RM-b-122): a run's ask posted with no options is "unshaped" - the controller's to shape, not the owner's - until a reply gives it
// options, or for 24 h at most; a question posted with no options on purpose (no ask.run) is the owner's as before
const H = 3600e3, mk = (f, title, ago = 0, ask = { run: 'RUN-5', kind: 'ruling' }) => record(f.pa.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title, lane: 'gen', options: [], ...(ask ? { ask } : {}) } }, { now: () => new Date(Date.now() - ago) }).id;
const inboxOf = async f => (await f.get('/api/inbox?project=kestrel')).data;
test('AS4 (e) GET /api/inbox: an unshaped question is not listed nor counted; after a reply with two options and a recommend it is, with them and the star', async () => {
  const f = await fixture();
  try {
    const before = (await inboxOf(f)).needs_you, id = mk(f, 'gen: Follow up on the hinge screws');
    const a = await inboxOf(f);
    assert.equal(a.items.some(i => i.id === id), false); assert.equal(a.needs_you, before);
    record(f.pa.state, { kind: 'question', ev: 'reply', id, by: 'checkin', data: { text: 'shaped', options: [{ key: 'a', text: 'tighten them now' }, { key: 'b', text: 'wait a week' }], recommend: { key: 'b', why: 'the wood settles first' } } });
    const b = await inboxOf(f), row = b.items.find(i => i.id === id);
    assert.deepEqual(row?.options.map(o => o.key), ['a', 'b']); assert.equal(row.recommend.key, 'b'); assert.equal(b.needs_you, before + 1);
  } finally { await f.done(); }
});
test('AS4 (f) an unshaped question 25 h old is listed as it is, its row saying nobody gave it options in 24 h', async () => {
  const f = await fixture();
  try {
    const id = mk(f, 'gen: Remind me about the shelf paint', 25 * H), row = (await inboxOf(f)).items.find(i => i.id === id);
    assert.ok(row, 'listed'); assert.deepEqual(row.options, []); assert.match(row.unshaped, /nobody gave this question options in 24 h/);
    assert.match(inboxPanel('needs', { items: [row] }, { project: 'kestrel', now: Date.now() }), /nobody gave this question options in 24 h/);
  } finally { await f.done(); }
});
test('AS4 (g) a question posted with no options on purpose (no ask.run) is listed as before', async () => {
  const f = await fixture();
  try {
    const id = mk(f, 'Anything else for the shelf?', 0, null), row = (await inboxOf(f)).items.find(i => i.id === id);
    assert.ok(row, 'listed'); assert.equal(row.unshaped, undefined);
  } finally { await f.done(); }
});

// AS4-r2: every other count of open questions leaves an unshaped one out as the Inbox does (runasks.mjs shapeWaits) - (a) is in
// strip-speed.test.mjs; (b) the lanes' needs before the project's first Inbox read (routes/lanes.mjs worldOf), (c) laneWorld's needs
const ruling = (f, lane, options = []) => record(f.pa.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: `${lane}: Sand the shelf edge first?`, lane, options, ask: { run: 'RUN-5', kind: 'ruling' } } }).id;
test('AS4-r2 (b) the lanes route before any Inbox read: a lane whose only open question is unshaped has no ask in its row', async () => {
  const f = await fixture();
  try {
    ruling(f, 'render');
    const s = (await f.get('/api/lane?project=kestrel&lane=render')).data.st;
    assert.notEqual(s.group, 'needs'); assert.doesNotMatch(JSON.stringify(s.facts), /the lane asks you/);
  } finally { await f.done(); }
});
test('AS4-r2 (c) laneWorld: an unshaped question gives its lane no need; a shaped one does', async () => {
  const f = await fixture();
  try {
    ruling(f, 'render'); assert.equal(laneWorld(f.pa.state).needs.render, undefined);
    const id = ruling(f, 'seabed', [{ key: 'a', text: 'yes' }, { key: 'b', text: 'no' }]); assert.deepEqual(laneWorld(f.pa.state).needs.seabed, [id]);
  } finally { await f.done(); }
});
