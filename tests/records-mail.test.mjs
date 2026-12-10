// controller-window X2d (X2-PLAN 3, RM-a-104): the agents' mail is a kind on the Records page (readable-text S8 moved off the old questions page,
// which X2e deletes). A Mail chip beside Directives / Decisions, off by default; on, the project's mails newest first (GET /api/mail) -
// from, to, subject, state, the body through the one renderer, clamped; read-only. A MAIL chip in any text (prose.mjs open-mail) and a
// typed MAIL in the go-to box open Records with Mail on and that mail as the page's place (rec-<id>), marked and scrolled to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordAsync } from '../engine/lib/records.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { recView, recordsLoad } from '../engine/dash/pages/ledger.mjs';
import { acts } from '../engine/dash/pages/ledger-acts.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';
process.env.TZ = 'UTC';

const MAILS = [
  { id: 'MAIL-b-9', project: 'p', from: 'RUN-b-7', to: 'role:controller@b', subject: 'Main red 780bf19b', state: 'queued', urgent: true, created: '2026-12-06T11:00:00Z',
    body: `Main red 780bf19b (windows shard 2/4: tests/dash-latency.test.mjs:82 one strip request per render 2 !== 1). Home b owns it: RUN-b-1976 on b/ci-fix. ${'More words. '.repeat(30)}` },
  { id: 'MAIL-b-8', project: 'p', from: 'role:checkin@b', to: 'lane:b/ci-fix', subject: 'take <it>', state: 'acked', urgent: false, created: '2026-12-06T10:00:00Z', body: 'short' },
];
const zero = { directive: 0, decision: 0 }, NOW = Date.parse('2026-12-06T12:00:00Z');
const D = (mail, o = {}) => ({ project: 'p', directives: [], decisions: [], size: 40, counts: { kind: zero, group: { force: 0, ended: 0 }, lane: {}, shown: zero }, ...(mail ? { mail } : {}), ...o });
const chipOf = h => h.match(/<button class="hf" data-act="rec-kind" data-show="mail"[^>]*>[^]*?<\/button>/)?.[0] ?? '';

test('X2d Records has a Mail kind: off by default; on, the mails newest first - from, to, subject, state, the body through the renderer, clamped; read-only', () => {
  const off = renderTab('records', D(null), { project: 'p', now: NOW, recView: { ...recView, kinds: new Set(['directive', 'decision']) } });
  assert.match(chipOf(off), /aria-pressed="false"/, 'a Mail chip, off by default'); assert.match(chipOf(off), /Mail/);
  assert.doesNotMatch(off, /id="rec-mails"/, 'off: no mail');
  const ctx = { project: 'p', now: NOW, recView: { ...recView, kinds: new Set(['mail']) }, prose: { p: { lanes: ['ci-fix'], homes: ['b'] } } };
  const on = renderTab('records', D({ mails: MAILS, n: 2, limit: 40, max: 500 }), ctx), sec = on.slice(on.indexOf('id="rec-mails"'));
  assert.match(chipOf(on), /aria-pressed="true"/); assert.match(chipOf(on), />2</, 'its count, once read');
  assert.ok(!on.includes('id="rec-directives"') && !on.includes('id="rec-decisions"'), 'only the kinds shown');
  assert.ok(sec.indexOf('id="rec-MAIL-b-9"') > 0 && sec.indexOf('id="rec-MAIL-b-9"') < sec.indexOf('id="rec-MAIL-b-8"'), 'newest first, as the server sends them; the card is the Records page\'s place element (rec-<id>), so a jump marks it');
  const m9 = sec.slice(sec.indexOf('id="rec-MAIL-b-9"'), sec.indexOf('id="rec-MAIL-b-8"'));
  assert.match(m9, /data-rid="RUN-b-7"/, 'from: a run is its chip'); assert.match(m9, /role:controller@b/, 'to');
  assert.match(m9, /Main red/, 'the subject'); assert.match(m9, /class="chip open">queued</, 'its state'); assert.match(m9, /urgent/);
  assert.match(m9, /<div class="prose pclamp" data-key="p:MAIL-b-9">/, 'the body through the renderer, clamped, its "more" kept over a repaint');
  assert.match(m9, /data-rid="RUN-b-1976"/); assert.match(m9, /data-path="tests\/dash-latency\.test\.mjs"[^>]*data-line="82"/); assert.match(m9, /data-rid="L:b\/ci-fix"/);
  assert.match(sec, /take &lt;it&gt;/, 'a subject is escaped'); assert.match(sec, /class="chip done">acked</);
  assert.doesNotMatch(sec, /<textarea|data-act="answer|data-act="got-it"|data-act="rule"/, 'read-only: no answer box, no answer button');
  const more = renderTab('records', D({ mails: MAILS, n: 120, limit: 40, max: 500 }), ctx);
  assert.match(more.slice(more.indexOf('id="rec-mails"')), /data-act="sub-more"[^>]*>Show older \(40 more of 118\)/, 'past the limit: the older ones on a tap');
  const bad = renderTab('records', D({ error: 'the mail log does not fold' }), ctx);
  assert.match(bad, /id="rec-mails"[^]*Could not read the mail: the mail log does not fold/, 'a failed read says why, the records still show');
});

test('X2d recordsLoad reads GET /api/mail only with Mail on; an open mail is asked for by id (listed past the limit) and turns Mail on', async () => {
  const urls = [], get = async u => { urls.push(u); return u.startsWith('/api/mail') ? { mails: MAILS, n: 2, limit: 40, max: 500 } : { ...D(null), page: 0 }; };
  const v = () => ({ ...recView, kinds: new Set(['directive', 'decision']), states: new Set(recView.states) });
  await recordsLoad('project=p', get, { view: v() }); assert.ok(!urls.some(u => u.startsWith('/api/mail')), 'Mail off: no mail read');
  urls.length = 0; const on = v(); on.kinds.add('mail'); const d = await recordsLoad('project=p', get, { view: on });
  assert.ok(urls.some(u => /^\/api\/records\?[^]*kind=directive,decision&/.test(u)), 'the records route gets the record kinds only');
  assert.ok(urls.includes('/api/mail?project=p&limit=40'), urls.join(' ')); assert.equal(d.mail.n, 2);
  urls.length = 0; const open = v(); await recordsLoad('project=p', get, { view: open, open: 'MAIL-b-9' });
  assert.ok(open.kinds.has('mail'), 'an open mail turns Mail on (a reload of its link)'); assert.ok(urls.includes('/api/mail?project=p&limit=40&id=MAIL-b-9'), urls.join(' '));
  const failing = await recordsLoad('project=p', async u => { if (u.startsWith('/api/mail')) throw new Error('no fold'); return { ...D(null) }; }, { view: on });
  assert.deepEqual(failing.mail, { error: 'no fold' }, 'a failed mail read is the Mail part\'s, not the page\'s');
});

test('X2d a MAIL chip opens Records with Mail on, the mail open (the page\'s place, a new history entry; another project\'s chip switches to it)', async () => {
  const was = globalThis.history, pushed = []; globalThis.history = { pushState: (a, b, u) => pushed.push(u) };
  try {
    const S = { project: 'p', tab: 'lanes', sub: 'x' }, done = []; let streams = 0;
    const C = { S, render: () => done.push(S.tab), openStream: () => { streams++; }, tabUrl: () => `?project=${S.project}&tab=${S.tab}&rec=${S.place?.id}` };
    recView.kinds.delete('mail');
    await acts['open-mail']({ dataset: { mail: 'MAIL-b-9', project: 'q' } }, C);
    assert.equal(S.tab, 'records'); assert.equal(S.sub, null); assert.ok(recView.kinds.has('mail'), 'Mail on');
    assert.deepEqual(S.place, { tab: 'records', id: 'MAIL-b-9' }, 'the mail is the page\'s place: marked and scrolled to after the paint'); assert.equal(S.placeGo, true);
    assert.equal(S.find ?? null, null, 'not the search filter: the records stay listed');
    assert.equal(S.project, 'q', 'the chip\'s project'); assert.equal(streams, 1);
    assert.deepEqual(pushed, ['?project=q&tab=records&rec=MAIL-b-9'], 'a new history entry: Back returns'); assert.deepEqual(done, ['records']);
  } finally { globalThis.history = was; recView.kinds.delete('mail'); }
});

test('X2d /api/inbox carries no mail; GET /api/mail lists the project\'s mails newest first, the named one past the limit', async () => {
  const f = await fixture();
  try {
    const ids = [];
    for (let i = 1; i <= 4; i++) ids.push((await recordAsync(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'role:checkin', subject: `note ${i}`, body: `body ${i}: see RUN-7` } })).id);
    await recordAsync(f.pa.state, { kind: 'mail', ev: 'ack', id: ids[0], by: 'checkin', data: {} });
    const ib = (await f.get('/api/inbox?project=kestrel')).data;
    assert.ok(!('mail_n' in ib), 'the Inbox has no mail any more'); assert.doesNotMatch(JSON.stringify(ib), /body \d: see/);
    const m = await f.get('/api/mail?project=kestrel&limit=2');
    assert.equal(m.status, 200, JSON.stringify(m.data));
    assert.deepEqual(m.data.mails.map(x => x.id), [ids[3], ids[2]], 'newest first, at most limit'); assert.equal(m.data.n, 4); assert.equal(m.data.limit, 2);
    assert.deepEqual(Object.keys(m.data.mails[0]).sort(), ['body', 'created', 'from', 'id', 'project', 'state', 'subject', 'to', 'urgent', 'where']);
    assert.deepEqual([m.data.mails[0].subject, m.data.mails[0].body, m.data.mails[0].project, m.data.mails[0].state], ['note 4', 'body 4: see RUN-7', 'kestrel', 'queued']);
    const one = (await f.get(`/api/mail?project=kestrel&limit=2&id=${ids[0]}`)).data;
    assert.deepEqual(one.mails.map(x => x.id), [ids[3], ids[2], ids[0]], 'the named mail is listed though past the limit'); assert.equal(one.mails[2].state, 'acked');
    assert.equal((await f.get('/api/mail?project=nope')).status, 404, 'an unknown project');
    for (const bad of ['limit=0', 'limit=x', 'limit=501', 'id=DEC-1']) assert.equal((await f.get(`/api/mail?project=kestrel&${bad}`)).status, 400, bad);
  } finally { await f.done(); }
});

test('the browser, X2d: a MAIL chip in a question in the panel opens Records with Mail on and that mail marked; at 390 px a 2,000-character body does not scroll sideways', { skip: skipWhy, timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    await recordAsync(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'mail-read' } });
    const long = `${'a-long-folder-name-for-the-phone-'.repeat(3)}x/${'and-a-long-file-name-'.repeat(3)}y.md`;
    const body = `Main red: see notes/${long}:3 and RUN-7. ${'Word salad for a long body. '.repeat(80)}`.slice(0, 2000);
    const m = await recordAsync(f.pa.state, { kind: 'mail', ev: 'create', by: 'controller', data: { from: 'role:controller', to: 'role:checkin', subject: 'a long one', body } });
    const qid = (await recordAsync(f.pa.state, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'Read it?', lane: 'mail-read', body: `As ${m.id} says.`, options: [{ key: 'A', text: 'yes' }] } })).id;
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      assert.equal(await pg.go(`${f.url}/?project=kestrel&tab=lanes#q=${qid}`), 'lanes');
      const chip = `document.querySelector('#cwin #q-${qid} .qbody [data-act=open-mail]')`, mailGets = `performance.getEntriesByType('resource').filter(e => /\\/api\\/mail\\b/.test(e.name)).length`;
      assert.ok(await pg.until(`!!${chip}`, 60000), 'the MAIL chip in the question\'s body, in the panel');
      assert.equal(await pg.ev(mailGets), 0, 'no mail fetched before it is asked for');
      await pg.ev(`${chip}.click(); true`);
      assert.ok(await pg.until(`document.body.dataset.ready === 'records' && !!document.querySelector('#rec-${m.id}.hit')`, 60000), 'Records, the mail in view and marked');
      assert.equal(await pg.ev(`document.querySelector('[data-act=rec-kind][data-show=mail]').getAttribute('aria-pressed')`), 'true', 'Mail is on');
      assert.ok(await pg.ev(mailGets) >= 1, 'the mails came from GET /api/mail');
      assert.equal(await pg.ev(`new URLSearchParams(location.search).get('rec')`), m.id, 'the place is in the URL');
      await pg.ev(`document.querySelector('#rec-${m.id} .pmore')?.click(); true`);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the opened 2,000-character body wraps: no sideways scroll');
      assert.equal(await pg.ev(`document.querySelectorAll('#rec-mails textarea, #rec-mails [data-act^=answer]').length`), 0, 'read-only');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});
