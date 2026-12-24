// META-UX-BUILD S6 (REPORT s.3 "End to end" 1-2, DIR-65 Q2 A): Fix all = ONE sheet over Slop's batches (ready + to draft ticked; your
// call = two buttons, a pick adds it; count rows not offered; stale paragraphs and the owner's own files never pre-ticked) and ONE send
// = one decision + one directive through the existing record path, with the chosen finding ids and the usage approval. Nothing is
// edited, no run starts. Sandbox only: pure renders, the shared dash fixture (temp dirs) and a private headless browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { advisory } from '../engine/lib/advisory.mjs';
import { CHECKS } from '../engine/lib/instrchecks.mjs';
import { guardRows, guardView } from '../engine/lib/guardview.mjs';
import { guardSummary, fixSheet, fixPick, fixOne } from '../engine/dash/guardparts.mjs';
import { renderTab, loadTab } from '../engine/dash/ui.mjs';
import { setPauses } from '../engine/dash/cells.mjs';
import { renderRecord } from '../engine/dash/pages/ledger.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

/** an instructions view: drafts (check 16, one row in the owner's own file), a ready tighten, a stale (call) tighten, a call rule, a count row */
function insView() {
  const f = (check, i, severity = 'medium', path = 'C:/r/CLAUDE.md') => advisory({ phase: 'P1', check, key: `instr-c${check}`, severity, surface: CHECKS[check].title, places: [{ file: path, line: i + 1 }], why: `c${check} ${i}`, source: 's', subject: `${check}|${i}`,
    fix: { tier: 'card', action: `fix ${check}`, kind: severity === 'count' ? CHECKS[check].info ?? CHECKS[check].fix.kind : CHECKS[check].fix.kind, ways: CHECKS[check].fix.ways } });
  return { rows: [{ id: 'claude', path: 'C:/r/CLAUDE.md' }, { id: 'user', path: 'C:/u/.claude/CLAUDE.md', machine_only: true }],
    findings: [f(16, 0), f(16, 1), f(16, 2, 'medium', 'C:/u/.claude/CLAUDE.md'), f(9, 4, 'count')],
    rules: { advisories: [advisory({ phase: 'P3', key: 'rule-drift-claim', severity: 'medium', surface: 'rule', places: [{ file: 'C:/r/CLAUDE.md', line: 9 }], why: 'claims', source: 's', fix: { tier: 'card', action: 'add or drop', kind: 'call', ways: ['Add the enforcement', 'Drop the claim'] } })] },
    hints: [],
    suggest: [{ id: 'S-1', class: 'stale', places: [{ file: 'C:/r/CLAUDE.md', line: 20 }], head: 'old para', why: 'old', action: 'delete it, or confirm it', patch: '@@ -20,1 +19,0 @@', saved_per_day: 50, owner_file: false },
      { id: 'S-2', class: 'superseded', places: [{ file: 'C:/r/CLAUDE.md', line: 30 }], head: 'cites DEC-1', why: 'DEC-1 is superseded', action: 'delete it', patch: '@@ -30,1 +29,0 @@', saved_per_day: 9, owner_file: false },
      { id: 'S-3', class: 'superseded', places: [{ file: 'C:/u/.claude/CLAUDE.md', line: 3 }], head: 'cites DEC-2', why: 'DEC-2 is superseded', action: 'delete it', patch: '@@ -3,1 +2,0 @@', saved_per_day: 4, owner_file: true }] };
}
const view = () => ({ ...guardView(guardRows({ ins: insView() })), project: 'kestrel', pending: false, slop: true, voice: { popups: 'off' }, errors: [] });

test('the sheet: ready + to draft ticked, your call as two ways (never ticked), counts not offered, the owner\'s files never pre-ticked; counts match the summary', () => {
  const g = view(), rows = g.rows, s = guardSummary(g), sh = fixSheet(g);
  assert.ok(rows.find(r => r.id === 'T-S-3').owner_file && rows.filter(r => r.owner_file).length === 2, 'a row on the owner\'s own file says so');
  assert.ok(!sh.items.some(i => i.kind === 'count'), 'rows that only count are not offered');
  for (const k of ['ready', 'drafts', 'call']) assert.equal(sh.items.filter(i => i.kind === k).reduce((n, i) => n + i.n, 0), s.kinds[k], `the sheet's ${k} = the Slop summary's`);
  assert.deepEqual(sh.kinds, s.kinds);
  const by = k => sh.items.find(i => i.key === k);
  assert.deepEqual([by('instr-c16|drafts').tick, by('instr-c16|drafts').n], [true, 2], 'to draft: ticked, without the owner\'s file');
  assert.deepEqual([by('instr-c16|drafts|own').tick, by('instr-c16|drafts|own').own, by('instr-c16|drafts|own').n], [false, true, 1], 'the owner\'s file: offered, never pre-ticked');
  assert.deepEqual([by('tighten-superseded|ready').tick, by('tighten-superseded|ready').n, by('tighten-superseded|ready|own').tick], [true, 1, false]);
  const stale = by('tighten-stale|call'), claim = by('rule-drift-claim|call');
  assert.deepEqual([stale.tick, stale.ways], [false, ['Delete it', 'Confirm it']], 'a stale paragraph is your call: never ticked for you');
  assert.deepEqual([claim.tick, claim.ways], [false, ['Add the enforcement', 'Drop the claim']]);
  assert.equal(sh.ticked, 3, 'Fix all (n) = the ticked findings');
  assert.equal(s.fixable, 3, 'the summary carries the same n for the button');
  assert.equal(sh.sig, s.sig);
});

test('fixPick: the ticked keys + the picked ways -> the finding ids; a wrong way or key is refused; the same set has the same hash', () => {
  const g = view(), ids = k => g.rows.filter(r => r.batch === k && !r.owner_file).map(r => r.id).sort();
  const x = fixPick(g, { keys: ['instr-c16|drafts', 'tighten-superseded|ready'], picks: { 'rule-drift-claim|call': 'Drop the claim' } });
  assert.deepEqual(x.ids, [...ids('instr-c16|drafts'), ...ids('tighten-superseded|ready'), ...ids('rule-drift-claim|call')].sort());
  assert.deepEqual(x.picks, [{ key: 'rule-drift-claim|call', way: 'Drop the claim', ids: ids('rule-drift-claim|call') }]);
  assert.equal(x.batches, 3);
  const own = fixPick(g, { keys: ['instr-c16|drafts|own'], picks: {} });
  assert.deepEqual(own.ids, g.rows.filter(r => r.batch === 'instr-c16|drafts' && r.owner_file).map(r => r.id), 'ticked by hand, the owner\'s rows go');
  assert.equal(fixPick(g, { keys: ['tighten-superseded|ready', 'instr-c16|drafts'], picks: { 'rule-drift-claim|call': 'Drop the claim' } }).set, x.set);
  assert.notEqual(fixPick(g, { keys: ['instr-c16|drafts', 'tighten-superseded|ready'], picks: { 'rule-drift-claim|call': 'Add the enforcement' } }).set, x.set);
  assert.throws(() => fixPick(g, { keys: [], picks: { 'rule-drift-claim|call': 'Burn it' } }), /way/);
  assert.throws(() => fixPick(g, { keys: ['rule-drift-claim|call'], picks: {} }), /pick one of its two ways/);
  assert.throws(() => fixPick(g, { keys: ['nope|drafts'], picks: {} }), /no batch/);
  assert.throws(() => fixPick(g, { keys: ['instr-c9|count'], picks: {} }), /no batch/);
  assert.throws(() => fixPick(g, { keys: [], picks: {} }), /nothing/);
});

test('fixOne: one finding from the Docs reader\'s line popover -> fixPick\'s shape; your call needs one of its ways; a count or a sent row is refused', () => {
  const g = view(), row = k => g.rows.find(r => r.batch === k && !r.owner_file);
  const d = row('instr-c16|drafts'), x = fixOne(g, { id: d.id });
  assert.deepEqual([x.ids, x.picks, x.batches], [[d.id], [], 1]);
  const c = row('rule-drift-claim|call'), y = fixOne(g, { id: c.id, way: 'Drop the claim' });
  assert.deepEqual(y.picks, [{ key: 'rule-drift-claim|call', way: 'Drop the claim', ids: [c.id] }]);
  assert.notEqual(fixOne(g, { id: c.id, way: 'Add the enforcement' }).set, y.set);
  assert.throws(() => fixOne(g, { id: c.id }), /your call: pick one of/);
  assert.throws(() => fixOne(g, { id: row('instr-c9|count').id }), /not open to fix/);
  assert.throws(() => fixOne({ ...g, rows: g.rows.map(r => (r.id === d.id ? { ...r, sent: 'DEC-1' } : r)) }, { id: d.id }), /not open to fix/);
});

test('the Slop page: Fix all (n) in the action line; the sheet: ticks, two buttons per your call, Send the fixer (n), the usage line', () => {
  const g = view(), s = guardSummary(g), base = { ...s, limit: 40, sub: 'fix', fix: { batches: [], nb: 0, n: 0 }, parts_loading: false };
  const page = renderTab('slop', base, { project: 'kestrel' });
  assert.match(page, /id="slop-act"[^]*<button[^>]*data-act="fixall-open"[^>]*>Fix all \(3\)<\/button>/);
  const usage = { line: 'One fixer run (docs work: runner, claude-sonnet-5-5 medium) · the median is ~0.2 M cache reads (4 runs, 7 days)' };
  const html = renderTab('slop', { ...base, sheet: { ...fixSheet(g), usage } }, { project: 'kestrel' });
  assert.match(html, /id="fixall"/);
  assert.equal((html.match(/data-fx-key="[^"]*"[^>]* checked/g) || []).length, 2, 'ready + to draft (not the owner\'s) ticked');
  assert.match(html, /data-fx-key="instr-c16\|drafts\|own"(?![^>]* checked)/);
  assert.match(html, /data-act="fx-way" data-key="rule-drift-claim\|call" data-way="Add the enforcement"[^]*data-way="Drop the claim"/);
  assert.match(html, /data-act="fx-way" data-key="tighten-stale\|call" data-way="Delete it"/);
  assert.doesNotMatch(html, /instr-c9\|count/);
  assert.match(html, /<button[^>]*data-act="fixall-send"[^>]*>Send the fixer \(<span id="fx-n">3<\/span>\)<\/button>/);
  assert.ok(html.includes(usage.line));
  assert.match(html, /Nothing is edited when you tap/i);
  const sent = renderTab('slop', { ...base, sheet: { ...fixSheet(g), usage }, sheet_sent: { id: 'DEC-9', directive: 'DIR-4', n: 3 } }, { project: 'kestrel' });
  assert.match(sent, /DEC-9[^]*DIR-4/);
  assert.match(sent, /data-act="fixall-send"[^>]* disabled/);
  // the tick starts it by code, one run after the other, each with its card: 100 findings said "the check-in starts the one fixer run" over "3 fixer runs"
  const say = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(say(html), /The fixer drafts every change\. You get one card per run with the exact text, and you apply it there\./);
  assert.match(say(sent), /DEC-9 \+ DIR-4: 3 finding\(s\)\. Nothing is edited; the next tick starts the fixer, and each run's card is where you apply\./);
});

// the Docs reader's fix button tapped -> the words that take its place
async function docFix() {
  const { acts } = await import('../engine/dash/pages/context-acts.mjs'), box = {};
  acts['doc-fix']({ dataset: { id: 'A-3' }, closest: () => box }, { S: { project: 'kestrel' }, post: async () => ({ id: 'DEC-9', directive: 'DIR-4' }), err: assert.fail });
  await new Promise(r => setImmediate(r));
  return box.innerHTML.replace(/<[^>]+>/g, '');
}
test('Send to the fixer from the Docs reader: the next tick starts it, no check-in', async () => {
  assert.equal(await docFix(), "sent DEC-9 + DIR-4: the next tick starts the fixer; apply its change from the fixer's card in Slop");
});

// Slop said "the next tick starts the fixer" below a header that said "Pause everything": a paused tick ends before it starts anything
test('a fix sent under Pause everything: the first tick after the pause starts the fixer, in Slop and in the Docs reader', async t => {
  setPauses([{ project: 'kestrel', pause: 'all' }]); t.after(() => setPauses([]));
  const g = view(), html = renderTab('slop', { ...guardSummary(g), limit: 40, sub: 'fix', fix: { batches: [], nb: 0, n: 0 }, parts_loading: false, sheet: fixSheet(g), sheet_sent: { id: 'DEC-9', directive: 'DIR-4', n: 3 } }, { project: 'kestrel' });
  assert.match(html.replace(/<[^>]+>/g, ''), /Nothing is edited; the first tick after the pause starts the fixer, and each run's card is where you apply\./);
  assert.equal(await docFix(), "sent DEC-9 + DIR-4: the first tick after the pause starts the fixer; apply its change from the fixer's card in Slop");
});

test('after a Send: the sent findings are not offered again, the summary and the page say they are with the fixer', () => {
  const g0 = view(), ids = g0.rows.filter(r => r.batch === 'instr-c16|drafts' && !r.owner_file).map(r => r.id);
  const g = { ...g0, rows: g0.rows.map(r => (ids.includes(r.id) ? { ...r, sent: 'DEC-9' } : r)), sent: [{ id: 'DEC-9', directive: 'DIR-4', n: ids.length, open: ids.length }] };
  const sh = fixSheet(g), s = guardSummary(g);
  assert.ok(!sh.items.some(i => i.key === 'instr-c16|drafts'), 'the sent batch is not on the sheet');
  assert.ok(sh.items.some(i => i.key === 'instr-c16|drafts|own'), 'the rest of the batch still is');
  assert.equal(sh.ticked, 1); assert.equal(s.fixable, 1);
  assert.notEqual(sh.sig, fixSheet(g0).sig, 'a send changes the sheet sig');
  assert.throws(() => fixPick(g, { keys: ['instr-c16|drafts'], picks: {} }), /no batch/, 'a sent batch cannot be sent again');
  const page = renderTab('slop', { ...s, limit: 40, sub: 'fix', fix: { batches: [], nb: 0, n: 0 }, parts_loading: false }, { project: 'kestrel' });
  assert.match(page, /id="slop-sent"[^]*DEC-9 \+ DIR-4: 2 finding/);
  assert.match(page, /Fix all \(1\)/);
  // everything sent: no Fix all button, the line says so
  const all = g0.rows.map(r => ({ ...r, sent: 'DEC-9' })), ga = { ...g0, rows: all, sent: [{ id: 'DEC-9', directive: 'DIR-4', n: all.length, open: all.length }] };
  const pa = renderTab('slop', { ...guardSummary(ga), limit: 40, sub: 'fix', fix: { batches: [], nb: 0, n: 0 }, parts_loading: false }, { project: 'kestrel' });
  assert.doesNotMatch(pa, /data-act="fixall-open"/);
  assert.match(pa, /Nothing else to send/);
});

test('loadTab(slop) with the sheet open asks for part=sheet', async () => {
  const asked = [];
  const d = await loadTab('slop', 'kestrel', async u => { asked.push(u); return u.includes('part=sheet') ? { sheet: { items: [] } } : { sig: 'x' }; }, { sub: 'fix', fixall: {} });
  assert.ok(asked.includes('/api/guard?project=kestrel&part=sheet'), asked.join(' '));
  assert.deepEqual(d.sheet, { items: [] });
});

test('POST /api/fixall: ONE decision + ONE directive with the ids, the picked way and the usage approval; a second tap writes nothing; the phone sheet', { timeout: 240000 }, async t => {
  const f = await fixture();
  try {
    let s = (await f.get('/api/guard?project=kestrel&part=summary')).data;
    for (let i = 0; s.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); s = (await f.get('/api/guard?project=kestrel&part=summary')).data; }
    const sh = (await f.get('/api/guard?project=kestrel&part=sheet')).data.sheet;
    assert.equal(sh.sig, s.sig);
    for (const k of ['ready', 'drafts', 'call']) assert.equal(sh.items.filter(i => i.kind === k).reduce((n, i) => n + i.n, 0), s.kinds[k], k);
    assert.match(sh.usage.line, /One fixer run \(docs work: runner, claude-sonnet-5-5 medium\)/);
    // the fixture's findings sit on Norn's own prompts (norn_file: offered, never pre-ticked), so the owner ticks them by hand here
    const picked = sh.items.filter(i => i.kind !== 'call'), keys = picked.map(i => i.key), call = sh.items.find(i => i.kind === 'call');
    assert.ok(keys.length && call, 'the fixture has ticked batches and a your-call batch');
    const before = (await f.get('/api/records?project=kestrel')).data;
    assert.equal((await f.post('/api/fixall', { project: 'kestrel', sig: 'stale', keys, picks: {} })).status, 409, 'a sheet of an older scan is refused');
    const body = { project: 'kestrel', sig: sh.sig, keys, picks: { [call.key]: call.ways[1] } };
    const r = await f.post('/api/fixall', body);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const after = (await f.get('/api/records?project=kestrel')).data;
    assert.equal(after.decisions.length, before.decisions.length + 1); assert.equal(after.directives.length, before.directives.length + 1);
    const whole = async id => (await f.get(`/api/record?project=kestrel&id=${id}`)).data.record;   // a Records row is the list part; the drawer's GET has the data
    assert.ok(after.decisions.some(x => x.id === r.data.id) && after.directives.some(x => x.id === r.data.directive), 'Records lists both');
    const dec = await whole(r.data.id), dir = await whole(r.data.directive);
    const n = picked.reduce((a, i) => a + i.n, 0) + call.n;
    assert.equal(r.data.n, n);
    assert.equal(dec.data.lane, 'fixall'); assert.equal(dec.data.findings.length, n);
    assert.deepEqual(dec.data.picks.map(p => [p.key, p.way]), [[call.key, call.ways[1]]]);
    const m = Math.ceil(n / sh.usage.batch); assert.equal(dec.data.runs, m, 'the tap approves the real number of runs (S7)'); assert.ok(dec.data.why.includes(`approves ${m} fixer run(s) of at most ${sh.usage.batch} findings`), dec.data.why); assert.equal(dec.data.usage, sh.usage.line);
    assert.deepEqual(dir.data.findings, dec.data.findings); assert.equal(dir.data.fixall, dec.id);
    assert.match(dir.data.text, new RegExp(`${dec.id}[^]*${dec.data.findings[0]}`));
    assert.match(dir.data.text, /edits nothing; the owner applies them on each run's result card\./); assert.match(dec.data.why, /a change lands only on Apply on its run's result card/);
    assert.match(dir.data.text, /the engine starts the fixer by code \(\d+ runs? of at most \d+ findings \(docs work: runner, claude-sonnet-5-5 medium\)[^)]*\)[^]*never reads these ids/); assert.doesNotMatch(dir.data.text, /One fixer run/, 'the usage is said once');
    const again = await f.post('/api/fixall', body);
    assert.equal(again.status, 409, 'the sheet it was drawn from changed: its findings are with the fixer now');
    // the server remembers the send: the summary + a fresh sheet leave the sent findings out (leaving the tab no longer loses it)
    const s2 = (await f.get('/api/guard?project=kestrel&part=summary')).data, sh2 = (await f.get('/api/guard?project=kestrel&part=sheet')).data.sheet;
    assert.deepEqual(s2.sent.map(x => [x.id, x.directive, x.open]), [[dec.id, dir.id, n]]);
    assert.ok(!sh2.items.some(i => keys.includes(i.key) || i.key === call.key), 'the sent batches are not offered again');
    const last = (await f.get('/api/records?project=kestrel')).data;
    assert.equal(last.decisions.length + last.directives.length, after.decisions.length + after.directives.length);
    // Records lists the directive; its drawer (the record whole, ui-inbox-ledger) folds the finding ids it was sent with
    const rec = renderTab('records', last, { project: 'kestrel' }), doc = renderRecord(await whole(dir.id), last, {});
    assert.match(rec, new RegExp(`id="rec-${dir.id}"[^]*data-act="rec-open" data-id="${dir.id}"`), 'Records lists the directive, its id opens the drawer');
    assert.match(doc, new RegExp(`${n} finding ids[^]*${dec.data.findings.at(-1)}`), 'the drawer shows the directive with its ids');
    if (skipWhy) { t.diagnostic(`browser part skipped: ${skipWhy}`); return; }
    const pg = await openPage([390, 844]);
    try {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await pg.go(`${f.url}/?project=kestrel&tab=slop`);
      assert.ok(await pg.until(`document.querySelector('[data-act=fixall-open]')`, 60000));
      await pg.ev(`document.querySelector('[data-act=fixall-open]').click()`);
      assert.ok(await pg.until(`document.querySelector('#fixall [data-act=fx-way]')`, 60000), 'the sheet opens');
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'no sideways scroll on a phone');
      assert.ok(await pg.ev(`[...document.querySelectorAll('#fixall [data-act=fx-way]')].every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.width > 0; })`), 'the two-way buttons are reachable');
      const n0 = Number(await pg.ev(`document.querySelector('#fx-n').textContent`));
      await pg.ev(`document.querySelector('#fixall [data-act=fx-way]').click()`);
      assert.ok(Number(await pg.ev(`document.querySelector('#fx-n').textContent`)) > n0, 'a pick adds its batch to the count');
      await pg.ev(`document.querySelector('#fixall [data-act=fixall-send]').click()`);
      assert.ok(await pg.until(`document.querySelector('#fixall-sent') && document.querySelector('#fixall [data-act=fixall-send]').disabled`, 60000), 'the send says what it wrote and cannot be sent twice');
      const end = (await f.get('/api/records?project=kestrel')).data;
      assert.equal(end.directives.length, last.directives.length + 1, 'the page tap wrote its own pair (another set: the first way)');
    } finally { await pg.close(); }
  } finally { await f.done(); }
});

// doc-findings-view S5 (PLAN 4 "Curation", Q3 A): "Curate this file" posts { curate: <the reader's key>, tap? } on the same route: ONE
// decision + ONE directive whose one finding is the file's curation row, kept in the findings file for `norn fix start`. Norn's prompts
// and the owner's home files are refused unless the request carries his own tap; a project file needs none. The run it starts is the
// fixer's read-only run; no file changes before Apply. Server only (the dash fixture, temp dirs), no browser.
import fs from 'node:fs';
import path from 'node:path';
import { findingsFile, fixerBrief, curateId, guarantorAnswer, keepProposal, keepRegisterDraft } from '../engine/lib/fixer.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { hookRulesDir } from '../engine/lib/scope.mjs';
import { main } from '../engine/bin/norn.mjs';

test('POST /api/fixall { curate }: a Norn prompt only on its own tap, a project doc without; ONE pair, the row kept; the run read-only; nothing edited', { timeout: 240000 }, async () => {
  const f = await fixture({ project: { policy: { lanes: {}, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } } });   // a fake docs executor: norn fix start needs no claude here
  try {
    let d = (await f.get('/api/docs?project=kestrel')).data;
    for (let i = 0; d.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); d = (await f.get('/api/docs?project=kestrel')).data; }
    const rows = d.groups.flatMap(g => g.rows), keyOf = async k => (await f.get(`/api/docs?project=kestrel&part=file&file=${k}`)).data.doc;
    let prompt = null;
    for (const r of rows.filter(x => x.exists !== false && !/^doc-/.test(x.key))) { const x = await keyOf(r.key); if (x.norn_file) { prompt = x; break; } }
    assert.ok(prompt, 'the fixture scan lists one of Norn\'s prompts');
    const bytes = fs.readFileSync(prompt.path), count = async () => { const x = (await f.get('/api/records?project=kestrel')).data; return x.decisions.length + x.directives.length; };
    const n0 = await count();
    const no = await f.post('/api/fixall', { project: 'kestrel', curate: prompt.key });
    assert.equal(no.status, 403, JSON.stringify(no.data)); assert.match(no.data.error ?? JSON.stringify(no.data), /one of Norn's prompts: it is curated only on your own tap/);
    assert.equal(await count(), n0, 'refused: nothing written');
    const yes = await f.post('/api/fixall', { project: 'kestrel', curate: prompt.key, tap: true });
    assert.equal(yes.status, 200, JSON.stringify(yes.data));
    const whole = async id => (await f.get(`/api/record?project=kestrel&id=${id}`)).data.record, dec = await whole(yes.data.id), dir = await whole(yes.data.directive);
    assert.equal(await count(), n0 + 2, 'ONE decision + ONE directive');
    const id = curateId(prompt.path);
    assert.deepEqual([dec.data.lane, dec.data.findings, dec.data.runs, dec.data.tap, dir.data.fixall, dir.data.findings], ['fixall', [id], 1, "one of Norn's prompts", dec.id, [id]]);
    assert.match(dec.data.why, /approves ONE fixer run[^]*edits nothing[^]*only on Apply/);
    const kept = JSON.parse(fs.readFileSync(findingsFile(f.pa.state, dir.id), 'utf8')).rows;
    assert.deepEqual(kept.map(r => r.id), [id], 'the curation row is kept for norn fix start');
    assert.equal(kept[0].curate.sections.length, prompt.sections.length, 'its section table');
    assert.equal(kept[0].curate.findings.length, prompt.findings.filter(x => x.id && x.places?.length).length, 'every finding with a place in the file');
    const again = await f.post('/api/fixall', { project: 'kestrel', curate: prompt.key, tap: true });
    assert.deepEqual([again.status, again.data.again, again.data.directive], [200, true, dir.id], 'a second tap: the pair it wrote');
    // a project doc: no tap needed
    const doc = await f.post('/api/fixall', { project: 'kestrel', curate: 'doc-0' });
    assert.equal(doc.status, 200, JSON.stringify(doc.data));
    assert.equal((await f.post('/api/fixall', { project: 'kestrel', curate: 'doc-1' })).status, 404, 'a missing doc');
    // the run: norn fix start briefs the kept row and starts the fixer's read-only run (queued: no worker slot); still no byte changed
    fs.writeFileSync(f.budgetFile, JSON.stringify({ max_claude_workers: 0 }));
    const o = [], e = [], pf = path.join(f.root, 'projects', 'kestrel.json');
    assert.equal(main(['fix', 'start', dir.id, '--queue', '--project', pf, '--state', f.pa.state, '--budget', f.budgetFile], { META_ROOT: f.root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s)), 0, e.join(' '));
    assert.match(o.join('\n'), /QUEUED RUN-\d+ fixer of [^:]+: 1 finding\(s\), read-only/);
    const brief = fs.readdirSync(path.join(f.pa.state, 'fixer')).find(x => x.startsWith(`${dir.id}-`) && x.endsWith('.brief.md'));
    const text = fs.readFileSync(path.join(f.pa.state, 'fixer', brief), 'utf8');
    assert.match(text, /^You are READ-ONLY: draft every change, edit nothing\./m); assert.match(text, new RegExp(`- id: ${id}\n`)); assert.match(text, /Q2 = A \+ C/);
    assert.equal(text, fixerBrief({ project: 'kestrel', dir: dir.id, dec: dec.id, rows: kept, root: f.pa.root }), 'the brief is the kept row\'s');
    assert.ok(fs.readFileSync(prompt.path).equals(bytes), 'nothing on disk changed before Apply');
  } finally { await f.done(); }
});

// doc-findings-view H6 (PLAN-HOMES s.4): a checked proposal is ONE card on Docs > Guarantors; its buttons ride on the switch route (from
// proposed): Install on is refused unless Q1 allows it, Install off writes the rule file (watch) and the row's link in the project folder
// with ONE decision, nothing in the repo; the card ends. The register draft's card (Docs > Rules) applies the same way (id register, from drafted).
test('H6: install from the proposal card - the rule file and the row\'s link in the project folder, one decision, nothing in the repo; the register draft applies as ONE card', { timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    const bash = command => ({ tool_name: 'Bash', tool_input: { command } }), row = { id: 'D-no-stash', source: 'CLAUDE.md', class: 'mechanical', text: 'Never use `git stash` in a worktree.' };
    const rule = { id: 'PH-no-stash', on: 'command', program: 'git', args: '^stash( |$)', needles: ['stash'], rule: 'D-no-stash', say: 'git stash is refused (CLAUDE.md, Git): commit on your branch', explain: 'every stash subcommand hits',
      fixture: { hit: [bash('git stash'), bash('bash -c "git stash pop"')], miss: [bash('git log --grep stash')] } };
    const regF = path.join(f.pa.project_dir, 'rules', 'slop', 'register.json'); fs.mkdirSync(path.dirname(regF), { recursive: true });
    fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-no-stash', source: 'CLAUDE.md', text: row.text, class: 'mechanical' }] }));
    const a = guarantorAnswer('```json\n' + JSON.stringify(rule) + '\n```', { row });
    assert.equal(a.state, 'card', a.why); keepProposal(f.pa.state, a);
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'Run tests through the runner only.\n\nThis file was split in two.\n');
    const snap = d => fs.readdirSync(d, { recursive: true }).filter(x => !x.split(path.sep).includes('.git')).sort().map(x => [x, fs.statSync(path.join(d, x)).mtimeMs]);
    const before = snap(f.pa.root), decs = () => Object.values(loadState(f.pa.state).items).filter(i => i.kind === 'decision' && ['guarantors', 'register'].includes(i.data?.lane));
    const g = (await f.get('/api/docs?project=kestrel&part=guarantors')).data;
    assert.deepEqual(g.proposals.map(c => [c.id, c.row, c.actions]), [['PH-no-stash', 'D-no-stash', ['watch', 'discard']]], 'ONE card, Install on not offered (not a hard stop)');
    const on = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'proposed', to: 'on', why: 'now' });
    assert.equal(on.status, 400); assert.match(on.data.error, /starts in watch/); assert.equal(decs().length, 0, 'refused: no decision');
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'proposed', to: 'watch', why: 'watch it two weeks' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(JSON.parse(fs.readFileSync(path.join(hookRulesDir(f.pa.project_dir), 'PH-no-stash.json'), 'utf8')).mode, 'watch', 'the rule file, in watch');
    assert.deepEqual(JSON.parse(fs.readFileSync(regF, 'utf8')).rows[0].guarantor, { kind: 'hook', ids: ['PH-no-stash'] }, 'the row\'s link');
    assert.deepEqual(decs().map(d => d.data.proposal), [{ id: 'PH-no-stash', row: 'D-no-stash', to: 'watch' }], 'ONE decision');
    assert.ok(r.data.written.every(x => x.startsWith(f.pa.project_dir.split(path.sep).join('/'))), r.data.written.join(', '));
    assert.deepEqual(snap(f.pa.root), before, 'nothing in the repo');
    assert.deepEqual((await f.get('/api/docs?project=kestrel&part=guarantors')).data.proposals, [], 'the card ended');
    // the register draft: ONE card on Rules, Apply adds its rows to the project's register. It waits while its file goes on: a sentence that is gone is neither offered nor added
    const drafted = (id, text) => ({ id, source: 'CLAUDE.md', side: 'repo', text, class: 'unchecked', how: 'nothing checks the words' });
    keepRegisterDraft(f.pa.state, { rows: [drafted('D-old-suite', 'Never start the old suite by hand.'), drafted('D-tests-runner', 'Run tests through the runner only.')], prose: { 'CLAUDE.md': ['The old suite took an hour.', 'This file was split in two.'] }, dropped: [], sides: { 'CLAUDE.md': 'repo' } });
    const card = (await f.get('/api/docs?project=kestrel&part=rules')).data.draft;
    assert.deepEqual([card.rows, card.prose, card.of, card.sample.map(x => x.id)], [1, 1, { rows: 2, prose: 2 }, ['D-tests-runner']]);
    const ap = await f.post('/api/guarantor', { project: 'kestrel', id: 'register', from: 'drafted', to: 'apply', why: 'the rows read right' });
    assert.equal(ap.status, 200, JSON.stringify(ap.data)); assert.equal(ap.data.added, 1);
    const reg = JSON.parse(fs.readFileSync(regF, 'utf8'));
    assert.deepEqual([reg.rows.map(w => w.id), reg.prose], [['D-no-stash', 'D-tests-runner'], { 'CLAUDE.md': ['This file was split in two.'] }], 'rows only added');
    assert.deepEqual(decs().at(-1).data.rows, ['D-tests-runner'], 'the decision names the rows that were added');
    assert.equal((await f.get('/api/docs?project=kestrel&part=rules')).data.draft, null, 'the card ended');
    assert.deepEqual(snap(f.pa.root), before, 'still nothing in the repo');
  } finally { await f.done(); }
});

test('a Fix all is closed by the tap that gives its last verdict, not by a sentence that asks a check-in to; one with a finding left stays active', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, fx = path.join(S, 'fixer');
    fs.mkdirSync(fx, { recursive: true }); fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'x\nIMPORTANT: ALWAYS think.\ny\n');
    const fixAll = findings => {
      const dec = record(S, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'fixall', question: 'Fix all', choice: 'send the fixer', why: 'w', runs: 1 } }).id;
      const id = record(S, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: 'Fix all', via: 'dashboard', fixall: dec, findings } }).id, brief = path.join(fx, `${id}-1.brief.md`), notes = path.join(fx, `${id}-1.md`);
      fs.writeFileSync(brief, `- id: ${findings[0]}\n  file: CLAUDE.md:2\n`);
      fs.writeFileSync(notes, ['### `CLAUDE.md:2` - high - remove', '```diff', '--- a/CLAUDE.md', '+++ b/CLAUDE.md', '@@ -1,3 +1,2 @@', ' x', '-IMPORTANT: ALWAYS think.', ' y', '```', '## Findings', `- ${findings[0]}: drafted`].join('\n'));
      const run = record(S, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: 'fixall', kind: 'audit', executor: 'fake', brief, notes } }).id;
      record(S, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0 } });
      return { id, run };
    };
    const tap = async (run, choice) => { const r = await f.post('/api/fixresult', { project: 'kestrel', run, choice }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
    const at = id => loadState(S).items[id], one = fixAll(['F-1']), two = fixAll(['F-2', 'F-3']), three = fixAll(['F-4']);
    const a = await tap(one.run, 'apply'), b = await tap(two.run, 'apply'), c = await tap(three.run, 'discard');
    assert.deepEqual([at(one.id).state, at(one.id).done.refs, at(one.id).history.at(-1).by], ['done', [a.id], 'dashboard']);
    assert.match(at(a.directive).data.text, /^Apply the fixer hunks of RUN-\d+ \(Fix all DIR-\d+, DEC-\d+\): 1 hunk\(s\) in CLAUDE\.md\./, 'what is left to do is an order of its own');
    assert.doesNotMatch(at(a.directive).data.text, /rec done/);
    assert.deepEqual([at(two.id).state, b.closes], ['active', false], 'F-3 has no verdict yet');
    assert.deepEqual([at(three.id).state, c.directive], ['done', null], 'a discard: closed too, and nothing is asked for');
  } finally { await f.done(); }
});
