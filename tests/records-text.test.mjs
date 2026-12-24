// The Records page (UI redesign 2026-11-20): each text cell (directive text, decision question / choice / why) is structured by
// ledger.mjs recordMarkdown (owner prefix in italics, quoted owner words as a quote, "(1) .. (2) .." left for the renderer's list, top-level "; "
// clauses as lines) and rendered by the one prose renderer (ids / paths / `code` inline). A row (GET /api/records, S10a) shows the title
// and the weight's counts; the drawer (GET /api/record) the record whole. Directives / Decisions are filter chips; state, age and lane
// filter; each row opens its drawer. Synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recordMarkdown } from '../engine/dash/ledger.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { recView, recordHead, renderRecord } from '../engine/dash/pages/ledger.mjs';
process.env.TZ = 'UTC';   // the dash prints local time (cells.mjs fmtTime): pin the zone these expectations are written in

const NOW = Date.parse('2026-01-20T05:00Z');
const W = (o = {}) => ({ cited: { records: 1, runs: 2, notes: 3, ledger: 0, total: 6 }, by: { runs: ['RUN-4'], lanes: ['alpha'], records: ['DEC-2'], notes: ['state/notes/x/NOTES.md'] },
  edits: 1, supersedes: [], superseded_by: null, conflicts: [], age_days: 19, stood_days: 19, violations: [], ...o });
const rec = (id, kind, state, data, o = {}) => ({ id, kind, state, data, by: 'controller', created: '2026-01-01T03:04Z', history: [{ seq: 1, ts: '2026-01-01T03:04Z', ev: 'create', by: 'owner' }], weight: W(), ...o });
// a list row as routes/records.mjs writes it: the title, the data keys the row reads, the weight's counts (a zero left out)
const R = (o = {}) => ({ cited: 6, edits: 1, age_days: 19, stood_days: 19, ...o });
const row0 = (id, kind, state, title, data = {}, o = {}) => ({ id, kind, state, by: 'controller', created: '2026-01-01T03:04Z', title, data, weight: R(), ...o });
// the answer's counts as the route writes them over all rows (records-speed S1): a chip's passes every filter but its own, shown = a table's
const C = (dir, dec, force, ended, lane = {}, shown = { directive: dir, decision: dec }) => ({ kind: { directive: dir, decision: dec }, group: { force, ended }, lane, shown });

test('recordMarkdown: meta / quote / head + clause lines / list, as markdown for the prose renderer', () => {
  const m = recordMarkdown("Owner 01-02 ~03:04Z: 'yes' -> DIR-4 at 53a3f65; why: because; (1) DEC-5 (2) see docs/plan.md");
  assert.equal(m, '*Owner 01-02 ~03:04Z*\n\n> yes\n\n-> DIR-4 at 53a3f65\n**why** because (1) DEC-5 (2) see docs/plan.md', 'the points stay as written: the renderer draws them (readable-text S3)');
  assert.equal(recordMarkdown('plain words'), 'plain words');
});

test('XSS: hostile directive text and decision fields render escaped in the Records tab and its drawer', () => {
  const bad = `Owner 01-02 (<img src=x onerror=alert(1)>): '<script>alert(2)</script>' -> <b>x</b>; (1) <i>y</i> (2) \`</code><svg>\``;
  const d = { project: 'demo', directives: [row0('DIR-1', 'directive', 'active', bad, { via: '<em>chat</em>' })], decisions: [row0('DEC-1', 'decision', 'in-force', bad, { lane: '<s>l</s>' }, { by: 'controller<u>' })], size: 40, counts: C(1, 1, 2, 0, { '<s>l</s>': 1 }) };
  const full = rec('DEC-1', 'decision', 'in-force', { question: bad, choice: bad, why: bad, lane: '<s>l</s>', source: '<a>' }, { by: 'controller<u>' });
  const html = renderTab('records', d, { project: 'demo', now: NOW }) + renderRecord(full, d, { now: NOW });
  assert.ok(!/<(?:img|script|svg|u|s|i)[ >]|<em>chat/i.test(html), html);   // prose itself writes <em> / <strong>
  assert.match(html, /&lt;img src=x/); assert.match(html, /<code>&lt;\/code&gt;&lt;svg&gt;<\/code>/);
});

test('Records: one chip row Directives / Decisions, state / age / lane filters, the title through the prose renderer, a weight per row', () => {
  const d = { project: 'demo', directives: [row0('DIR-7', 'directive', 'active', 'Owner 01-02 ~03:04Z: clause 0 with words; clause 1 per DIR-8', { via: 'chat' }), row0('DIR-8', 'directive', 'done', 'short one', { via: 'chat' }, { weight: R({ age_days: 2, stood_days: 1 }) })],
    decisions: [row0('DEC-9', 'decision', 'in-force', 'Q text; with arrow (1) a (2) b', { lane: 'alpha' }, { weight: R({ conflicts: 1, violations: 1 }) })], size: 40, counts: C(2, 1, 2, 1, { alpha: 1 }) };
  const html = renderTab('records', d, { project: 'demo', now: NOW });
  const row = id => html.match(new RegExp(`<tr id="rec-${id}"[\\s\\S]*?</tr>`))[0];
  assert.match(html, /class="fchips" role="group" aria-label="Show"><button class="hf" data-act="rec-kind" data-show="directive" aria-pressed="true">Directives <b>2<\/b><\/button><button class="hf" data-act="rec-kind" data-show="decision" aria-pressed="true">Decisions <b>1<\/b>/);
  assert.match(html, /data-act="rec-state" data-show="force" aria-pressed="true">In force <b>2<\/b>/); assert.match(html, /data-act="rec-state" data-show="ended" aria-pressed="true">Ended <b>1<\/b>/);
  assert.match(html, /data-act="rec-age" data-show="7"/); assert.match(html, /data-act="rec-lane" data-show="alpha"/); assert.match(html, /data-act="rec-sort" data-show="cited"/);
  assert.match(row('DIR-7'), /<p><em>Owner 01-02 .*?:04Z<\/em><\/p>/); assert.match(row('DIR-7'), /data-rid="DIR-8"/); assert.ok(!html.includes('pclamp'), 'a title (at most 160 chars) has no expander');   // the meta line in italics (prose marks "~03" as an approximate value)
  assert.match(row('DIR-7'), /data-act="rec-open" data-id="DIR-7"/); assert.match(row('DIR-7'), /cited <b>6<\/b> · 1 edit · stood 19 d/);
  assert.match(row('DIR-7'), /data-act="revoke"/); assert.match(row('DEC-9'), /data-act="overrule"/); assert.doesNotMatch(row('DIR-8'), /data-act="revoke"/);
  assert.match(row('DEC-9'), /1 conflict/); assert.match(row('DEC-9'), /1 violation recorded/);
  assert.match(row('DEC-9'), /<ol class="ppts"><li>\(1\) a<\/li><li>\(2\) b<\/li><\/ol>/); assert.match(row('DEC-9'), /lane alpha/); assert.doesNotMatch(row('DIR-8'), /conflict|violation|supersedes/, 'a zero count is no bit');
  assert.doesNotMatch(html, /\d+ decisions · \d+ directives/, 'no counter row: the counts live on the chips');
  assert.doesNotMatch(html, /data-act="sub-more"/, 'every row of the view is loaded: no Show older');
  // the view (records-speed S1: the server filters the rows, records-speed.test.mjs / dash-records-rows.test.mjs): the page presses its chips,
  // drops a table whose kind is off and offers the next page while the view holds more rows than are loaded
  const only = v => renderTab('records', d, { project: 'demo', now: NOW, recView: { ...recView, ...v } });
  const decs = only({ kinds: new Set(['decision']) });
  assert.match(decs, /data-show="directive" aria-pressed="false">Directives <b>2<\/b>/); assert.match(decs, /data-show="decision" aria-pressed="true">/);
  assert.doesNotMatch(decs, /id="rec-directives"|id="rec-DIR-7"/, 'Directives off: no Directives table'); assert.match(decs, /id="rec-decisions"/);
  assert.match(only({ kinds: new Set() }), /Pick Directives, Decisions or Mail above\./, 'every kind off: no table, a hint');
  const forced = only({ states: new Set(['force']) }); assert.match(forced, /data-show="force" aria-pressed="true"/); assert.match(forced, /data-show="ended" aria-pressed="false">Ended <b>1<\/b>/);
  const young = only({ age: '7' }); assert.match(young, /data-act="rec-age" data-show="7" aria-pressed="true"/); assert.match(young, /data-act="rec-age" data-show="" aria-pressed="false"/);
  const lane = only({ lane: 'alpha' }); assert.match(lane, /lane: <b>alpha<\/b>/); assert.match(lane, /data-act="rec-lane" data-show="alpha" aria-pressed="true">alpha <b>1<\/b>/);
  const older = renderTab('records', { ...d, counts: C(45, 1, 45, 1, { alpha: 1 }) }, { project: 'demo', now: NOW });
  assert.match(older, /<h3>Directives <b>45<\/b><\/h3>/, 'a table counts the view, not the loaded rows'); assert.match(older, /data-act="sub-more">Show older \(40 more of 43\)/, 'one page (size) more');
  assert.equal(older.match(/data-act="sub-more"/g).length, 1, 'only the table with more rows than loaded');
});

// "over its lane usage-priced is archived on a": the chip names the PC that wrote the order, and read as the place of the archive, which was the other PC (23 December)
test('the state of a record: the home that wrote it comes first, then the state, and the reason of an order that is over ends the line; in the drawer\'s head the reason comes last too', () => {
  const words = h => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), over = { home: 'a', over: 'its lane usage-priced is archived' };
  const d = { project: 'demo', directives: [row0('DIR-a-114', 'directive', 'active', 'price the tokens', { via: 'chat' }, over), row0('DIR-a-130', 'directive', 'active', 'small commits', { via: 'chat' }, { home: 'a' })], decisions: [], size: 40, counts: C(2, 0, 1, 1) };
  const html = renderTab('records', d, { project: 'demo', now: NOW }), cell = id => words(html.match(new RegExp(`<tr id="rec-${id}"[\\s\\S]*?</td>\\s*<td>([\\s\\S]*?)</td>`))[1]);
  assert.deepEqual([cell('DIR-a-114'), cell('DIR-a-130')], ['on a over its lane usage-priced is archived', 'on a active']);
  const whole = rec('DIR-a-114', 'directive', 'active', { text: 'price the tokens', via: 'chat' }, over);
  assert.match(words(renderRecord(whole, d, { now: NOW })), /state on a over its lane usage-priced is archived when /);
  assert.equal(words(recordHead(whole)), 'DIR-a-114 directive over its lane usage-priced is archived');
});

test('the record drawer: the numbers, who cites it (links where each lives), the conflicts, violations as recorded, history', () => {
  const r = rec('DIR-3', 'directive', 'superseded', { text: 'do x', via: 'chat' }, { weight: W({ supersedes: ['DIR-1'], superseded_by: 'DIR-5', conflicts: [{ id: 'DIR-2', why: 'possible duplicate: same words' }] }) });
  const h = renderRecord(r, { project: 'demo' }, { now: NOW });
  assert.match(h, /cited<\/dt><dd>6 <span class="mute">\(records 1 · runs 2 · notes 3 · ledger lines 0\)/);
  for (const id of ['RUN-4', 'L:alpha', 'DEC-2', 'DIR-1', 'DIR-5', 'DIR-2']) assert.match(h, new RegExp(`data-rid="${id}"`), id);
  assert.match(h, /state\/notes\/x\/NOTES\.md/); assert.match(h, /none recorded/); assert.match(h, /create by owner/);
  assert.match(renderRecord(null, {}, {}), /not found/);
});
