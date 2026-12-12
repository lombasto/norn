// ask-options S2 (DIR-b-38): an open question with no options says so on its Inbox card - one plain line (with the source link when
// it has an origin) in place of the options block - so "no choices were given" is not mistaken for "the choices failed to load".
import test from 'node:test';
import assert from 'node:assert/strict';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { record } from '../engine/lib/records.mjs';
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
