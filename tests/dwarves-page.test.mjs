// DWARVES S4 (DWARVES.md 3.1, 3.2, 2.4): History > Dwarves - the Crew cards, the Box scores (one row per dwarf and per config, grey rows
// under the gate, a field a run lacks "not recorded"), the Retired hall, and the dossier (&dwarf=<id>: the identity card with the figure,
// 4 summary numbers, three views - Career, Box score, Memory (S5: lessons with where / from / by / at, pending ones with Accept / Reject,
// the history counts, Reset / Restore) - the acts Pin / Look / Fork / Retire / Recall and the lesson rulings, each a crew event + a DEC,
// Undo the reverse + a DEC citing the first; S5b: Edit of a pending or loaded lesson's text / where / fault kind, and a lesson tied to a fault
// kind says "since this lesson: <n> repeats in <m> runs"; S4b: the owner's config on the card and its Config act - Save config / Restore config, each a DEC with Undo). Every dwarf name chip links to its dossier; the route is a W9 module whose GET reads every project and is in the census.
// The pure renders on made-up answers; the route and the acts on the shared dash fixture (temp state); the 390 px row in a browser (CI).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TABS, renderTab } from '../engine/dash/ui.mjs';
import { MORE, routeTab, PAGE_KEYS, renderMore } from '../engine/dash/shell.mjs';
import { dwarves, DWARVES_SUBS, DOSSIER_SUBS } from '../engine/dash/pages/dwarves.mjs';
import { dwarfName } from '../engine/dash/cells.mjs';
import { iconSvg, figureSvg } from '../engine/dash/norn/dwarf.mjs';
import { SUB_CAP } from '../engine/dash/subviews.mjs';
import { rollLook, crewState, readCrew } from '../engine/lib/crew.mjs';
import { loadFolder } from '../engine/lib/folder.mjs';
import { loadState, record } from '../engine/lib/records.mjs';
import { main as norn } from '../engine/bin/norn.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const look = id => rollLook(id, 0);
const stat = (o = {}) => ({ index: null, range: null, verdict: null, shown: false, runs: 0, words: 'not recorded', ...o });
const STATS = { done: stat({ runs: 6, too_few: [6, 10], words: 'too few (6 of 10)' }), handoff: stat({ runs: 12, shown: true, index: 112, range: [96, 130], verdict: 'level', words: '112 (96-130)' }),
  err: stat(), scope: stat(), red: stat(), tokens: stat({ runs: 12, shown: true, index: 131, range: [110, 150], verdict: 'better', words: '131 (110-150) better' }), usd: stat() };
const LABELS = [['done', 'DONE+'], ['handoff', 'HO+'], ['err', 'ERR+'], ['scope', 'SCOPE+'], ['red', 'RED+'], ['tokens', 'TOK+'], ['usd', '$+']];
const card = (id, name, o = {}) => ({ id, name, state: 'active', look: look(id), pins: [], hired: '2026-11-20T10:00:00Z', busy: null, G: 12, avg: 0.447, usd7: 8.5, ...o });
const grow = (group, o = {}) => ({ group, G: 12, avg: 0.447, rw: 0, q: 1, crash: 0, stopped: 1, lost: 0, stats: STATS, ...o });
const answer = (o = {}) => ({ at: '2026-12-06T10:00:00Z',
  crew: [card('brakdun', 'Brakdun Stonebeard', { busy: { run: 'RUN-212', project: 'norn', lane: 'capacity-ux' }, pins: ['norn/capacity-ux'] }), card('oddal', 'Oddal Ironfist', { G: 3, avg: 0, usd7: 0 })],
  retired: [card('kolur', 'Kolur Ashdelve', { state: 'retired', retired: '2026-12-01T00:00:00Z', why: 'too slow' })],
  box: { labels: LABELS, dwarves: [grow('Brakdun Stonebeard', { id: 'brakdun' }), grow('Oddal Ironfist', { id: 'oddal', G: 3 })], configs: [grow('claude-opus-5-5/medium')], one_config: true, runs: 15 },
  dossier: null, ...o });
const dossier = (o = {}) => ({ ...card('brakdun', 'Brakdun Stonebeard', { busy: { run: 'RUN-212', project: 'norn', lane: 'capacity-ux' }, pins: ['norn/capacity-ux'] }),
  config: { role: 'implementer', model: 'claude-opus-5-5', effort: 'high' }, prev_look: true, lanes: ['norn/capacity-ux', 'norn/dwarves'], layers: { hair: ['black', 'ginger'], headwear: ['none', 'crown'] },
  numbers: { runs: 12, landed: 5, best: { label: 'TOK+', index: 131, n: 12 } },
  career: { places: [{ project: 'norn', lane: 'capacity-ux', n: 9 }, { project: 'solve', lane: 'gen', n: 3 }], n: 12,
    rows: Array.from({ length: 12 }, (_, i) => ({ id: `RUN-${300 - i}`, project: 'norn', lane: 'capacity-ux', stage: 'S1', outcome: i % 2 ? 'handoff' : 'done', usd: 1.25, landed: !(i % 3), at: `2026-12-0${(i % 5) + 1}T10:00:00Z` })) },
  box: grow('Brakdun Stonebeard', { id: 'brakdun' }), of: null, memory: memory(),
  owner_config: {}, config_back: false, config_roles: ['implementer', 'planner', 'runner'], config_efforts: ['low', 'medium', 'high', 'xhigh'], ...o });
function memory(o = {}) {
  const l = (n, state, x = {}) => ({ n, ref: `brakdun#${n}`, text: `lesson ${n}: run one test file with norn tests run`, where: 'lane:norn/capacity-ux', from: `RUN-${200 + n}`, of: null, by: state === 'pending' ? null : 'checkin', at: state === 'pending' ? null : '2026-12-02T10:00:00Z', state, why: null, doc: null, ...x });
  return { lessons: [l(1, 'accepted', { fault: 'scope', since: { fault: 'scope', repeats: 0, runs: 9 } }), l(2, 'promoted', { doc: 'docs/TESTING.md' }), l(3, 'pending', { text: 'a-very-long-unbroken-lesson-text-'.repeat(5) }), l(4, 'archived', { of: 'Oddal Ironfist' })],
    counts: { accepted: 14, rejected: 3, docs: 2, archived: 1, pending: 1 }, loaded: 2, cap: 12, snapshot: { at: '2026-12-01T00:00:00Z', n: 5 },
    faults: { scope: 'scope refusal', red: 'red test after landing', slop: 'slop finding', question: 'question to the owner' }, ...o };
}

test('placement: Dwarves is the fourth History page (after Records, Ledger, Docs); one name for its label, id and URL; its refetch keys', () => {
  assert.deepEqual(MORE.find(([g]) => g === 'History')[1], ['records', 'ledger', 'docs', 'dwarves']);
  const i = TABS.findIndex(([k]) => k === 'dwarves');
  assert.deepEqual(TABS[i], ['dwarves', 'Dwarves']); assert.equal(TABS[i - 1][0], 'docs');
  assert.equal(routeTab('dwarves'), 'dwarves');
  assert.match(renderMore('dwarves', { project: 'p' }), /<a href="\?project=p&amp;tab=dwarves" data-tab="dwarves" aria-current="page"><svg[^]*?<span class="bl">Dwarves<\/span><\/a>/);
  assert.ok(PAGE_KEYS.dwarves.includes('runs'), 'a run start or end repaints the crew');
});

test('Crew: three views (Crew, Box scores, Retired) on subviewPage; a card per active dwarf - icon, name, working / free, the pin, G, AVG, $ 7 days', () => {
  assert.deepEqual(DWARVES_SUBS.map(v => v[0]), ['crew', 'box', 'retired']);
  const html = dwarves({ ...answer(), sub: 'crew' });
  assert.match(html, /<div class="phead pagehead" id="dwarves-head"><h2 class="ptitle">Dwarves<\/h2>/);
  assert.match(html, /id="dwarves-sub-crew"[^>]*aria-pressed="true"/); assert.match(html, /id="dwarves-sub-retired"[^>]*>Retired <span class="mute">1<\/span>/);
  const cards = html.match(/<article class="dwcard[^]*?<\/article>/g);
  assert.equal(cards.length, 2, 'the active dwarves only');
  assert.ok(cards[0].includes(iconSvg(look('brakdun'))), 'the icon of its stored look');
  assert.match(cards[0], /<a class="aname" href="\?tab=dwarves&amp;dwarf=brakdun" data-dwarf="brakdun">Brakdun Stonebeard<\/a>/);
  assert.match(cards[0], /working <span class="id">RUN-212<\/span> norn \/ capacity-ux/); assert.match(cards[1], /<span class="chip idle">free<\/span>/);
  assert.match(cards[0], /pinned norn\/capacity-ux/); assert.doesNotMatch(cards[1], /pinned/);
  assert.match(cards[0], /<b>12<\/b> G/); assert.match(cards[0], /<b>\.447<\/b> AVG/); assert.match(cards[0], /<b>\$8\.50<\/b> 7 days/);
  assert.match(cards[1], /<b>\.000<\/b> AVG/);
  assert.match(dwarves({ ...answer({ crew: [] }), sub: 'crew' }), /no dwarf hired yet/);
});

// a card's dollars said nothing of the three runs they leave out: a sum of "?? 0" had counted those as free
test('$ 7 days names the runs that recorded no cost: on a card, in the page\'s number, in the dossier\'s; with none recorded it is not known', () => {
  const crew = [card('brakdun', 'Brakdun Stonebeard', { no_cost7: 1 }), card('oddal', 'Oddal Ironfist', { usd7: null, no_cost7: 2 }), card('kolur', 'Kolur Ashdelve', { usd7: 0, no_cost7: 0 })];
  const html = dwarves({ ...answer({ crew }), sub: 'crew' }), week = html.match(/<article class="dwcard[^]*?<\/article>/g).map(c => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').split('AVG ')[1].trim());
  assert.deepEqual(week, ['$8.50 7 days · without 1 run that recorded no cost', '- 7 days · without 2 runs that recorded no cost', '$0.00 7 days']);
  assert.match(html, /\$8\.50<\/b><span class="small mute">\$ 7 days · without 3 runs that recorded no cost</);
  assert.match(dwarves({ ...answer({ dossier: dossier({ no_cost7: 1 }) }), sub: 'career' }), /\$8\.50<\/b><span class="small mute">\$ 7 days · without 1 run that recorded no cost</);
});

test('Box scores: one row per dwarf and one per config, a + number with its range, grey rows under the gate, "not recorded", the plain words', () => {
  const html = dwarves({ ...answer(), sub: 'box' });
  const table = html.match(/<table class="dwbox"[^]*?<\/table>/g);
  assert.equal(table.length, 2, 'the dwarves table and the config table');
  assert.match(table[0], /<th[^>]*>DONE\+<\/th>[^]*<th[^>]*>\$\+<\/th>/);
  assert.equal((table[0].match(/<tr class="dwrow/g) || []).length, 2); assert.equal((table[1].match(/<tr class="dwrow/g) || []).length, 1);
  assert.match(table[0], /<a class="aname" href="\?tab=dwarves&amp;dwarf=brakdun" data-dwarf="brakdun">Brakdun Stonebeard<\/a>/);
  assert.match(table[0], /<td class="gate"[^>]*>too few \(6 of 10\)<\/td>/, 'under the gate: grey, in words');
  assert.match(table[0], /<td class="gate"[^>]*>not recorded<\/td>/, 'a field no run carries');
  assert.match(table[0], /<td class="better"[^>]*>131 \(110-150\) better<\/td>/); assert.match(table[0], /<td[^>]*>112 \(96-130\)<\/td>/);
  assert.match(html, /Each \+ number compares a dwarf with what the crew does on runs like its own: same role, model and effort, same kind of work, same brief size, /);
  // "same role and model" stood under this table too, where $+ 16 says dearer than the other models' runs
  const byConfig = /In the By config table a model and effort is compared with the crew's runs on all the others\./;
  assert.match(html, byConfig); assert.doesNotMatch(dwarves({ ...answer({ dossier: dossier() }), sub: 'box' }), byConfig, 'a dossier has the one table');
  assert.match(html, /100 is the crew; above 100 is better\. A number shows only after 10 runs/);
  assert.match(html, /id="dwbox-one"[^>]*>All active dwarves share one config/, 'one config: the config row is the real comparison');
  assert.doesNotMatch(dwarves({ ...answer({ box: { ...answer().box, one_config: false } }), sub: 'box' }), /dwbox-one/);
});

test('Retired: the hall - the full figure of the stored look, the why, Recall', () => {
  const html = dwarves({ ...answer(), sub: 'retired' });
  const c = html.match(/<article class="dwcard dwretired[^]*?<\/article>/)[0];
  assert.ok(c.includes(figureSvg(look('kolur'))), 'the full figure, not the icon');
  assert.match(c, /retired <span[^>]*>[^<]*<\/span> · too slow/);
  assert.match(c, /<button[^>]*data-act="dwarf-act" data-do="recall" data-dwarf="kolur"[^>]*>Recall<\/button>/);
  assert.match(dwarves({ ...answer({ retired: [] }), sub: 'retired' }), /nobody retired/);
});

test('the dossier: identity card with the figure (4x, 3x on a phone), the config line, hired / runs / state / pin, 4 numbers, Career / Box score / Memory, the acts', () => {
  const html = dwarves({ ...answer({ dossier: dossier() }), sub: 'career' });
  assert.match(html, /<h2 class="ptitle">Brakdun Stonebeard<\/h2>/); assert.match(html, /data-act="dwarf-close"[^>]*>Dwarves<\/button>/, 'back to the crew');
  assert.match(html, /<div class="dwfig">[^]*?class="dwarf-fig"[^]*?role="img" aria-label="Brakdun Stonebeard"/, 'the figure carries the name (no name beside it in the picture)');
  assert.match(html, /implementer · claude-opus-5-5 · effort high/);
  assert.match(html, /hired <span[^>]*>[^<]+<\/span> · 12 runs · working <span class="id">RUN-212<\/span> norn \/ capacity-ux/);
  assert.match(html, /pinned to <b>norn\/capacity-ux<\/b>/);
  const sum = html.match(/<div class="subsum" id="dwarves-sum">[^]*?<\/div><\/div><\/div>/)?.[0] ?? html.match(/id="dwarves-sum"[^]*$/)[0];
  assert.equal((sum.match(/class="subnum/g) || []).length, 4);
  assert.match(sum, /12<\/b><span class="small mute">runs/); assert.match(sum, /5<\/b><span class="small mute">landed/); assert.match(sum, /\$8\.50<\/b><span class="small mute">\$ 7 days/);
  assert.match(sum, /131<\/b><span class="small mute">TOK\+ \(12 runs\)/);
  assert.deepEqual(DOSSIER_SUBS.map(v => v[0]), ['career', 'box', 'memory']);
  assert.match(html, /id="dwarves-subs"[^]*?id="dwarves-sub-career"[^>]*aria-pressed="true"[^]*?id="dwarves-sub-box"[^]*?id="dwarves-sub-memory"[^>]*>Memory <span class="mute">2<\/span>/, 'three views on the title line');
  const career = html.slice(html.indexOf('id="dw-career"'));
  assert.ok(html.includes('id="dw-career"') && !html.includes('id="dw-box"') && !html.includes('id="dw-memory"'), 'one view at a time');
  assert.match(career, /norn \/ capacity-ux <b>9<\/b>[^]*solve \/ gen <b>3<\/b>/);
  assert.ok(career.indexOf('RUN-300') < career.indexOf('RUN-299'), 'newest first');
  assert.match(career, /<span class="chip done">done<\/span>/); assert.match(career, /\$1\.25/); assert.match(career, /landed/);
  assert.match(dwarves({ ...answer({ dossier: dossier() }), sub: 'box' }), /id="dw-box"[^]*too few \(6 of 10\)/);
  for (const [k, w] of [['pin', 'Pin'], ['unpin', 'Unpin'], ['fork', 'Fork'], ['reroll', 'Re-roll'], ['back', 'Back'], ['retire', 'Retire']]) assert.match(html, new RegExp(`data-act="dwarf-act" data-do="${k}" data-dwarf="brakdun"[^>]*>${w}`), `${w}`);
  assert.match(html, /<select id="dwarf-pick-layer"/); assert.match(html, /data-do="pick"/);
  assert.match(html, /<select id="dwarf-pin-lane"[^>]*>[^]*<option>norn\/dwarves<\/option>/);
  assert.doesNotMatch(html, /data-do="recall"/);
  const gone = dwarves({ ...answer({ dossier: dossier({ state: 'retired', busy: null, pins: [], retired: '2026-12-01T00:00:00Z', why: 'w' }) }) });
  assert.match(gone, /data-do="recall"/); assert.doesNotMatch(gone, /data-do="retire"/); assert.doesNotMatch(gone, /data-do="pin"/);
});

test('S4b the dossier shows the config (the override marked, the prompt additions in full) and a Config act on the identity card', () => {
  const own = { roles: ['implementer'], model: 'opus', harness: 'claude', effort: 'high', prompt: 'Say what you checked & why.' };
  const html = dwarves({ ...answer({ dossier: dossier({ owner_config: own, config_back: true }) }), sub: 'career' });
  const card = html.slice(html.indexOf('class="card dwid"'), html.indexOf('id="dw-career"'));
  assert.match(card, /id="dw-config"[^]*roles <b>implementer<\/b>[^]*model <b>opus<\/b> <span class="chip warn">override<\/span>[^]*effort <b>high<\/b> <span class="chip warn">override<\/span>/);
  assert.match(card, /prompt additions <q>Say what you checked &amp; why\.<\/q>/, 'in full, escaped');
  assert.match(card, /<details class="dwconfig"><summary>Config<\/summary>/);
  assert.match(card, /id="dwarf-config-roles"[^]*value="implementer" checked[^]*value="planner">/);
  assert.match(card, /<input type="text" id="dwarf-config-model"[^>]*value="opus"/);
  assert.match(card, /<select id="dwarf-config-effort"[^>]*><option value="">no override<\/option>[^]*<option value="high" selected>high<\/option>/);
  assert.match(card, /<textarea id="dwarf-config-prompt"[^>]*maxlength="400"[^>]*>Say what you checked &amp; why\.<\/textarea>/);
  assert.match(card, /data-act="dwarf-act" data-do="config" data-dwarf="brakdun"[^>]*>Save config/);
  assert.match(card, /data-do="config-restore"[^>]*>Restore config/);
  const none = dwarves({ ...answer({ dossier: dossier() }) });
  assert.match(none, /id="dw-config"[^>]*>[^<]*no role limit, no override, no prompt additions/); assert.doesNotMatch(none, /config-restore/);
  const gone = dwarves({ ...answer({ dossier: dossier({ state: 'retired', busy: null, pins: [], retired: '2026-12-01T00:00:00Z', owner_config: own }) }) });
  assert.match(gone, /id="dw-config"/); assert.doesNotMatch(gone, /data-do="config"/, 'a retired dwarf shows its config, no act');
});

test('the dossier\'s Memory: lessons with where / from / by / at; pending ones highlighted with Accept / Reject; the history counts; Reset / Restore', () => {
  const html = dwarves({ ...answer({ dossier: dossier({ of: { id: 'oddal', name: 'Oddal Ironfist' } }) }), sub: 'memory' });
  const m = html.slice(html.indexOf('id="dw-memory"'));
  assert.ok(m.length > 20 && !html.includes('id="dw-career"'), 'the Memory view');
  assert.match(m, /2 of 12 lessons loaded · history: 14 accepted, 3 rejected, 2 moved to the project docs, 1 archived/);
  const rows = m.match(/<li class="dwlesson[^]*?<\/li>/g);
  assert.equal(rows.length, 4);
  assert.match(rows[0], /class="dwlesson dwpending" data-state="pending"/, 'the pending lesson first, highlighted');
  assert.match(rows[0], /data-do="accept" data-dwarf="brakdun"[^>]*data-n="3">Accept/); assert.match(rows[0], /data-do="reject"[^>]*data-n="3">Reject/);
  const acc = rows.find(r => r.includes('data-state="accepted"'));
  assert.match(acc, /where<\/span> <b>lane:norn\/capacity-ux<\/b>/); assert.match(acc, /from<\/span> <span class="id">RUN-201<\/span>/); assert.match(acc, /by<\/span> checkin <span class="mute">/);
  assert.match(acc, /data-do="promote"[^>]*data-n="1">To the docs/); assert.match(acc, /data-do="drop"[^>]*>Drop/);
  assert.match(rows.find(r => r.includes('data-state="promoted"')), /docs\/TESTING\.md/);
  const arch = rows.find(r => r.includes('data-state="archived"'));
  assert.match(arch, /copied from<\/span> Oddal Ironfist/); assert.match(arch, /data-do="lesson-restore"[^>]*data-n="4">Restore/);
  assert.match(m, /<input type="text" id="dwarf-lesson-why"/); assert.match(m, /<input type="text" id="dwarf-lesson-doc"/);
  assert.match(m, /data-do="reset"[^>]*>Reset memory/); assert.match(m, /data-do="restore"[^>]*>Restore \(5 from /);
  assert.match(html, /apprentice of <a class="aname" href="\?tab=dwarves&amp;dwarf=oddal"/);
  const empty = dwarves({ ...answer({ dossier: dossier({ memory: memory({ lessons: [], loaded: 0, snapshot: null, counts: { accepted: 0, rejected: 0, docs: 0, archived: 0, pending: 0 } }) }) }), sub: 'memory' });
  assert.match(empty, /no lesson yet/); assert.doesNotMatch(empty, /data-do="reset"/); assert.doesNotMatch(empty, /data-do="restore"/);
});

test('S5b the Memory view: Edit on a pending or loaded lesson (text, where, fault kind; Save); a lesson tied to a fault kind says "since this lesson: n repeats in m runs"', () => {
  const html = dwarves({ ...answer({ dossier: dossier() }), sub: 'memory' }), rows = html.slice(html.indexOf('id="dw-memory"')).match(/<li class="dwlesson[^]*?<\/li>/g);
  const of = st => rows.find(r => r.includes(`data-state="${st}"`));
  for (const st of ['pending', 'accepted', 'promoted']) {
    const r = of(st), n = r.match(/data-n="(\d+)"/)[1];
    assert.match(r, /<details class="dwedit"><summary>Edit<\/summary>/, `${st}: Edit`);
    assert.match(r, new RegExp(`<input type="text" id="dwarf-edit-text-${n}"[^>]*maxlength="200" value="[^"]+"`)); assert.match(r, new RegExp(`id="dwarf-edit-where-${n}"[^>]*value="lane:norn/capacity-ux"`));
    assert.match(r, new RegExp(`<select id="dwarf-edit-fault-${n}"[^>]*><option value="">no fault kind</option><option value="scope"`));
    assert.match(r, new RegExp(`data-do="edit" data-dwarf="brakdun"[^>]*data-n="${n}">Save`));
  }
  assert.doesNotMatch(of('archived'), /dwedit/, 'an archived lesson is restored, not edited');
  const acc = of('accepted');
  assert.match(acc, /<option value="scope" selected>/, 'its fault kind picked'); assert.match(acc, /fault<\/span> scope refusal/);
  assert.match(acc, /<span class="dwsince">since this lesson: 0 repeats in 9 runs<\/span>/);
  assert.doesNotMatch(of('promoted'), /since this lesson/, 'no fault kind: no line');
  const ret = dwarves({ ...answer({ dossier: dossier({ state: 'retired', retired: '2026-12-01T00:00:00Z' }) }), sub: 'memory' });
  assert.doesNotMatch(ret, /dwedit/, 'a retired dwarf\'s memory is read-only');
});

test('the dossier\'s Career is capped by SUB_CAP with "show more"', () => {
  const rows = Array.from({ length: SUB_CAP }, (_, i) => ({ id: `RUN-${1000 - i}`, project: 'p', lane: 'l', outcome: 'done', usd: 1, landed: false, at: '2026-12-01T00:00:00Z' }));
  const html = dwarves({ ...answer({ dossier: dossier({ career: { places: [], rows, n: SUB_CAP + 5 } }) }) });
  assert.match(html, /showing 40 of 45 · <button class="lnk" data-act="sub-more">show more<\/button>/);
});

test('every dwarf name chip links to its dossier (cells.mjs dwarfName)', () => {
  assert.equal(dwarfName({ id: 'dori', name: 'Dori' }), ' <a class="aname" href="?tab=dwarves&amp;dwarf=dori" data-dwarf="dori">Dori</a>');
  assert.match(dwarfName({ id: 'x', name: 'X', look: look('x') }), /^ <a class="aname" href="\?tab=dwarves&amp;dwarf=x" data-dwarf="x"><span class="dwarf-tile" aria-hidden="true"><svg/);
  const idx = fs.readFileSync(path.join(HERE, '..', 'engine', 'dash', 'index.html'), 'utf8');
  assert.match(idx, /closest\('a\[data-dwarf\]'\)/, 'index.html opens the dossier in the page on a plain click');
  assert.match(idx, /from '\/pages\/dwarves-acts\.mjs'/);
});

test('the route: a W9 module (routes/dwarves.mjs) - its keys, the GET reads every project, the census asks it; server.mjs does not name it', async () => {
  const mods = await loadFolder(pathToFileURL(path.join(HERE, '..', 'engine', 'dash', 'routes') + path.sep));
  const m = mods.find(x => x.name === 'dwarves'); assert.ok(m, 'routes/dwarves.mjs is loaded');
  const built = m.mod.default({ o: {}, projects: [], use: () => ({}), fail: (s, t) => Object.assign(new Error(t), { status: s }) });
  assert.deepEqual(Object.keys(built.routes).sort(), ['GET /api/dwarves', 'POST /api/dwarves/act', 'POST /api/dwarves/undo']);
  assert.equal(built.routes['GET /api/dwarves'].every, true, 'a career spans every project');
  assert.ok(!fs.readFileSync(path.join(HERE, '..', 'engine', 'dash', 'server.mjs'), 'utf8').includes('dwarves'), 'server.mjs does not name Dwarves: a route line would be wiring routes/ already does');
  const census = fs.readFileSync(path.join(HERE, 'dash-async-census.test.mjs'), 'utf8');
  assert.ok(census.includes("'/api/dwarves?project=kestrel'") && census.includes("'/api/dwarves?project=kestrel&dwarf=harvald-marblekeg'"), 'the census asks the crew and a dossier');
});

const crewOf = f => path.join(path.dirname(f.pa.state), 'crew', 'crew.jsonl');
const addLooks = f => fs.appendFileSync(crewOf(f), ['harvald-marblekeg', 'vondrak-torchgrip'].map((id, i) => JSON.stringify({ v: 1, seq: 3 + i, at: '2026-10-30T00:00:01Z', id, kind: 'dwarf', ev: 'look', by: 'launcher', data: { roll: 0, config: look(id), prev: null, act: 'hire' } }) + '\n').join(''));

test('GET /api/dwarves: the crew (working / free, G), the box scores from runstats (not recorded, too few), the dossier with its career', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    addLooks(f);
    const r = await f.get('/api/dwarves?project=kestrel'); assert.equal(r.status, 200);
    const by = Object.fromEntries(r.data.crew.map(c => [c.id, c]));
    assert.deepEqual(Object.keys(by).sort(), ['harvald-marblekeg', 'vondrak-torchgrip']);
    assert.deepEqual(by['vondrak-torchgrip'].busy, { run: 'RUN-2', project: 'kestrel', lane: 'render' }); assert.equal(by['harvald-marblekeg'].busy, null);
    assert.equal(by['harvald-marblekeg'].G, 1); assert.deepEqual(by['harvald-marblekeg'].look, look('harvald-marblekeg'));
    const h = r.data.box.dwarves.find(g => g.id === 'harvald-marblekeg');
    assert.equal(h.group, 'Harvald Marblekeg'); assert.equal(h.stats.done.words, 'no crew runs', 'its one run is the only one: nothing to compare it with'); assert.equal(h.stats.done.shown, false);
    assert.equal(h.stats.err.words, 'not recorded', 'no run of it has a diff or slop: not recorded, never 0');
    assert.ok(r.data.box.configs.length >= 1); assert.deepEqual(r.data.box.labels.map(l => l[0]), ['done', 'handoff', 'err', 'scope', 'red', 'tokens', 'usd']);
    assert.equal(r.data.dossier, null);
    const d = (await f.get('/api/dwarves?project=kestrel&dwarf=harvald-marblekeg')).data.dossier;
    assert.equal(d.id, 'harvald-marblekeg'); assert.deepEqual(d.career.places, [{ project: 'kestrel', lane: 'seabed', n: 1 }]);
    assert.deepEqual(d.career.rows.map(x => [x.id, x.outcome]), [['RUN-1', 'stopped']]); assert.equal(d.numbers.runs, 1);
    assert.ok(d.lanes.includes('kestrel/gen'), 'the lanes a pin can name');
    assert.equal((await f.get('/api/dwarves?project=kestrel&dwarf=nobody')).status, 404);
    assert.deepEqual(['harvald-marblekeg', 'vondrak-torchgrip'].map(k => [by[k].usd7, by[k].no_cost7]), [[null, 1], [0, 0]], 'its one ended run recorded no cost: not known, never $0; no ended run: nothing spent');
    const run = record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', dwarf: 'harvald-marblekeg' } }).id;
    record(f.pa.state, { kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', cost_usd: 2 } });
    const paid = (await f.get('/api/dwarves?project=kestrel')).data.crew.find(c => c.id === 'harvald-marblekeg');
    assert.deepEqual([paid.usd7, paid.no_cost7], [2, 1]);
    const html = renderTab('dwarves', { ...(await f.get('/api/dwarves?project=kestrel')).data, sub: 'crew' }, { project: 'kestrel' });
    assert.match(html, /^<div id="panel-dwarves">/);
  } finally { await f.done(); }
});

// 45 of 49 lanes of one project were its other home's, whose runs never start on this machine; a name both homes use stood there twice
test('the lanes a pin can name are this home\'s: another home\'s is neither offered nor taken, a name both homes use is offered once', { timeout: 120000 }, async () => {
  const f = await fixture({ synced: true });
  try {
    const ID = 'harvald-marblekeg', lanes = async () => (await f.get(`/api/dwarves?project=kestrel&dwarf=${ID}`)).data.dossier.lanes, pin = () => f.post('/api/dwarves/act', { project: 'kestrel', id: ID, do: 'pin', lane: 'kestrel/slop' });
    assert.deepEqual(await lanes(), ['kestrel/gen', 'kestrel/render', 'kestrel/seabed'], 'lane slop is home b\'s');
    const no = await pin(); assert.equal(no.status, 409, JSON.stringify(no.data)); assert.match(no.data.error, /no open lane "kestrel\/slop" on this machine/);
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'slop' } });
    assert.deepEqual(await lanes(), ['kestrel/gen', 'kestrel/render', 'kestrel/seabed', 'kestrel/slop'], 'and now this home\'s too: once');
    assert.equal((await pin()).status, 200);
  } finally { await f.done(); }
});

test('landed: both runs of work merged once a stage count, on the Dwarves page, in norn runstats and in the Spend page\'s class table; the stage still open does not', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, R = (kind, ev, data, id) => record(S, { kind, ev, by: 'launcher', data, ...(id ? { id } : {}) }).id, tip = c => c.repeat(40);
    const done = stage => { const r = R('run', 'start', { kind: 'worker', executor: 'claude', model: 'opus', lane: 'ship', stage, dwarf: 'harvald-marblekeg', class: 'implementation', class_basis: 'given' }); R('run', 'end', { exit: 0, outcome: 'done' }, r); return r; };
    const a = done('S1'), d = R('deliverable', 'create', { repo: 'owner/demo', branch: 'norn/ship', lane: 'ship', run: a, delivers: 'ship', tip: tip('a') });
    R('deliverable', 'merged', { how: 'pr', pr: 5 }, d);
    const b = done('S2'); R('deliverable', 'done', { run: b, tip: tip('b') }, d);
    const page = async () => (await f.get('/api/dwarves?project=kestrel&dwarf=harvald-marblekeg')).data.dossier.career.rows.filter(r => r.lane === 'ship').map(r => [r.id, r.landed]).sort();
    assert.deepEqual(await page(), [[a, true], [b, false]]);
    R('deliverable', 'merged', { how: 'pr', pr: 6 }, d);
    const c = done('S3'); R('deliverable', 'done', { run: c, tip: tip('c') }, d);
    assert.deepEqual(await page(), [[a, true], [b, true], [c, false]], 'the page follows a merge with no run event');
    const out = []; assert.equal(norn(['runstats', '--state', S, '--json'], { ...process.env, META_ROOT: f.root }, s => out.push(s), s => out.push(s)), 0, out.join('\n'));
    assert.deepEqual(JSON.parse(out.join('\n')).rows.filter(r => r.lane === 'ship').map(r => [r.id, r.landed]).sort(), [[a, true], [b, true], [c, false]], 'norn runstats');
    const cls = (await f.get('/api/usage?project=kestrel')).data.parts[0].classes.byClass.find(r => r.class === 'implementation');
    assert.deepEqual([cls.stages, cls.done, Math.round(cls.merged_rate * cls.stages)], [3, 3, 2], 'the Spend page');
  } finally { await f.done(); }
});

test('the acts: Pin / Look / Retire / Recall each write crew events + a DEC by the dashboard; Undo writes the reverse and a DEC citing the first', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    addLooks(f);
    const S = f.pa.state, st = () => crewState(readCrew(S)).dwarves['harvald-marblekeg'], dec = id => loadState(S).items[id];
    const pin = await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'pin', lane: 'kestrel/gen' });
    assert.equal(pin.status, 200, JSON.stringify(pin.data)); assert.match(pin.data.dec, /^DEC-/); assert.equal(pin.data.what, 'pin Harvald Marblekeg to kestrel/gen');
    assert.deepEqual(st().pins, ['kestrel/gen']);
    assert.deepEqual(dec(pin.data.dec).data.links, ['dwarf:harvald-marblekeg']); assert.equal(dec(pin.data.dec).history[0].by, 'dashboard');
    const u = await f.post('/api/dwarves/undo', { project: 'kestrel', dec: pin.data.dec });
    assert.equal(u.status, 200, JSON.stringify(u.data)); assert.deepEqual(st().pins, []);
    assert.deepEqual(dec(u.data.dec).data.links, ['dwarf:harvald-marblekeg', `dec:${pin.data.dec}`], 'the undo cites the act it takes back');
    // retire drops the pin in the same DEC; its undo recalls and pins again
    await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'pin', lane: 'kestrel/gen' });
    assert.equal((await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'retire' })).status, 409, 'retire needs a why');
    const ret = await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'retire', why: 'too slow' });
    assert.equal(ret.status, 200); assert.equal(st().state, 'retired'); assert.deepEqual(st().pins, []);
    const back = await f.post('/api/dwarves/undo', { project: 'kestrel', dec: ret.data.dec });
    assert.equal(back.status, 200, JSON.stringify(back.data)); assert.equal(st().state, 'active'); assert.deepEqual(st().pins, ['kestrel/gen']);
    // look: re-roll, pick one layer, its undo (the look before the pick), then Back (the look before the current one: the pick again)
    const rr = await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'reroll' });
    assert.equal(rr.status, 200); assert.equal(st().look.roll, 1); assert.deepEqual(st().look.config, rollLook('harvald-marblekeg', 1));
    const pk = await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'pick', pick: 'headwear=crown' });
    assert.equal(pk.status, 200); assert.equal(st().look.config.headwear, 'crown');
    await f.post('/api/dwarves/undo', { project: 'kestrel', dec: pk.data.dec }); assert.deepEqual(st().look.config, rollLook('harvald-marblekeg', 1));
    await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'back' }); assert.equal(st().look.config.headwear, 'crown');
    assert.equal((await f.post('/api/dwarves/act', { project: 'kestrel', id: 'harvald-marblekeg', do: 'pick', pick: 'headwear=tophat' })).status, 409);
    assert.equal((await f.post('/api/dwarves/act', { project: 'kestrel', id: 'nobody', do: 'recall' })).status, 409);
    assert.equal((await f.post('/api/dwarves/undo', { project: 'kestrel', dec: 'DEC-1' })).status, 409, 'a DEC with no crew act has nothing to undo');
    // every act is one DEC on the project's records, with the dwarf in its links
    const decs = Object.values(loadState(S).items).filter(i => i.kind === 'decision' && (i.data.links || []).includes('dwarf:harvald-marblekeg'));
    assert.equal(decs.length, 9);
  } finally { await f.done(); }
});

test('S4b the Config act: a config event + a DEC by the dashboard; a prompt addition over 400 characters is refused; Restore config and Undo return the previous one', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    addLooks(f);
    const S = f.pa.state, ID = 'harvald-marblekeg', st = () => crewState(readCrew(S)).dwarves[ID], act = b => f.post('/api/dwarves/act', { project: 'kestrel', id: ID, ...b });
    const a = await act({ do: 'config', roles: ['implementer'], model: 'opus', effort: 'high', prompt: 'Say what you checked.' });
    assert.equal(a.status, 200, JSON.stringify(a.data)); assert.match(a.data.what, /config Harvald Marblekeg/);
    assert.deepEqual(st().config, { roles: ['implementer'], model: 'opus', harness: 'claude', effort: 'high', prompt: 'Say what you checked.' });
    assert.deepEqual(loadState(S).items[a.data.dec].data.links, [`dwarf:${ID}`]);
    const d = (await f.get(`/api/dwarves?project=kestrel&dwarf=${ID}`)).data.dossier;
    assert.deepEqual(d.owner_config, st().config); assert.equal(d.config_back, true); assert.deepEqual(d.config_roles, ['implementer', 'planner', 'runner']); assert.ok(d.config_efforts.includes('xhigh'));
    const long = await act({ do: 'config', prompt: 'x'.repeat(401) });
    assert.equal(long.status, 409); assert.match(long.data.error ?? JSON.stringify(long.data), /at most 400 characters \(got 401\)/);
    assert.equal((await act({ do: 'config', effort: 'low' })).status, 200); assert.deepEqual(st().config, { effort: 'low' }, 'the form sends the whole config');
    assert.equal((await act({ do: 'config-restore' })).status, 200); assert.equal(st().config.prompt, 'Say what you checked.', 'Restore config: the one before');
    const u = await f.post('/api/dwarves/undo', { project: 'kestrel', dec: a.data.dec });
    assert.equal(u.status, 200, JSON.stringify(u.data)); assert.deepEqual(st().config, {}, 'Undo of the first config: none');
  } finally { await f.done(); }
});

test('the Memory acts: Accept / Reject / To the docs on a lesson, Reset / Restore, Fork - each crew events + a DEC by the dashboard, each with Undo', { timeout: 120000 }, async () => {
  const f = await fixture();
  try {
    addLooks(f);
    const S = f.pa.state, ID = 'harvald-marblekeg', all = () => crewState(readCrew(S)).dwarves, st = () => all()[ID], ls = n => st().memory.lessons.find(l => l.n === n);
    fs.appendFileSync(crewOf(f), [1, 2].map(n => JSON.stringify({ v: 1, seq: 10 + n, at: '2026-10-30T00:00:09Z', id: ID, kind: 'dwarf', ev: 'lesson', by: 'worker', data: { act: 'add', n, text: `lesson ${n}`, where: 'any', from: 'RUN-1' } }) + '\n').join(''));
    const act = b => f.post('/api/dwarves/act', { project: 'kestrel', id: ID, ...b });
    const acc = await act({ do: 'accept', n: 1 });
    assert.equal(acc.status, 200, JSON.stringify(acc.data)); assert.equal(ls(1).state, 'accepted'); assert.equal(ls(1).by, 'dashboard');
    assert.equal((await act({ do: 'reject', n: 2 })).status, 409, 'reject needs a why');
    assert.equal((await act({ do: 'reject', n: 2, why: 'vague' })).status, 200); assert.equal(ls(2).why, 'vague');
    assert.equal((await act({ do: 'promote', n: 1 })).status, 409, 'to the docs needs the doc');
    const pro = await act({ do: 'promote', n: 1, doc: 'docs/TESTING.md' });
    assert.equal(pro.status, 200); assert.equal(ls(1).state, 'promoted');
    assert.equal((await f.post('/api/dwarves/undo', { project: 'kestrel', dec: pro.data.dec })).status, 200); assert.equal(ls(1).state, 'accepted', 'undo: back to accepted');
    const reset = await act({ do: 'reset' });
    assert.equal(reset.status, 200); assert.equal(ls(1).state, 'archived');
    const d = (await f.get(`/api/dwarves?project=kestrel&dwarf=${ID}`)).data.dossier;
    assert.deepEqual(d.memory.snapshot.n, 1); assert.equal(d.memory.loaded, 0); assert.deepEqual(d.memory.lessons.map(l => [l.ref, l.state]), [[`${ID}#1`, 'archived']], 'rejected ones are counts');
    assert.equal(d.memory.counts.rejected, 1);
    assert.equal((await act({ do: 'restore' })).status, 200); assert.equal(ls(1).state, 'accepted');
    const fork = await act({ do: 'fork' });
    assert.equal(fork.status, 200, JSON.stringify(fork.data)); assert.match(fork.data.what, /^fork Harvald Marblekeg: hire /);
    const kid = Object.values(all()).find(x => x.of === ID);
    assert.ok(kid?.look, 'the apprentice has its own look'); assert.deepEqual(kid.memory.lessons.map(l => [l.text, l.of]), [['lesson 1', 'Harvald Marblekeg']]);
    assert.ok(loadState(S).items[fork.data.dec].data.links.includes(`dwarf:${kid.id}`), 'the DEC links the apprentice');
    assert.equal((await f.post('/api/dwarves/undo', { project: 'kestrel', dec: fork.data.dec })).status, 200); assert.equal(all()[kid.id].state, 'retired');
    // S5b Edit: the text / where / fault kind of a loaded lesson, a DEC with Undo; the dossier's lesson carries its fault kind and its since line
    const ed = await act({ do: 'edit', n: 1, text: 'lesson 1, sharper', where: 'project:kestrel', fault: 'scope' });
    assert.equal(ed.status, 200, JSON.stringify(ed.data)); assert.match(ed.data.what, /^edit Harvald Marblekeg's lesson/);
    assert.deepEqual([ls(1).text, ls(1).where, ls(1).fault, ls(1).state], ['lesson 1, sharper', 'project:kestrel', 'scope', 'accepted']);
    assert.equal(loadState(S).items[ed.data.dec].kind, 'decision');
    const d2 = (await f.get(`/api/dwarves?project=kestrel&dwarf=${ID}`)).data.dossier, l1 = d2.memory.lessons.find(l => l.n === 1);
    assert.equal(l1.fault, 'scope'); assert.equal(d2.memory.faults.scope, 'scope refusal', 'the fault kinds and their words (lessons.mjs FAULT_KINDS)'); assert.deepEqual(Object.keys(l1.since ?? {}).sort(), ['fault', 'repeats', 'runs'], 'a lesson tied to a fault kind has its since line');
    assert.equal((await act({ do: 'edit', n: 1, text: 'lesson 1, sharper', where: 'project:kestrel', fault: 'scope' })).status, 409, 'nothing to change');
    assert.equal((await f.post('/api/dwarves/undo', { project: 'kestrel', dec: ed.data.dec })).status, 200); assert.deepEqual([ls(1).text, ls(1).where, ls(1).fault], ['lesson 1', 'any', null], 'Undo: the old lesson');
    assert.equal((await act({ do: 'constructor', n: 1 })).status, 409);
  } finally { await f.done(); }
});

test('the browser: the Crew page and a dossier at 390 px - nothing scrolls sideways; a name chip opens the dossier in the page', { skip: skipWhy, timeout: 300000 }, async () => {
  const f = await fixture(), pg = await openPage([390, 844]);
  try {
    addLooks(f);
    record(f.pa.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'a-very-long-lane-name-that-must-wrap-on-a-phone-screen' } });
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    for (const sub of ['crew', 'box', 'retired']) {
      await pg.go(`${f.url}/?project=kestrel&tab=dwarves&sub=${sub}`);
      await pg.until(`document.body.dataset.ready === 'dwarves'`, 60000);
      assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, `${sub}: no sideways scroll at 390 px`);
    }
    await pg.go(`${f.url}/?project=kestrel&tab=dwarves`);
    await pg.until(`document.body.dataset.ready === 'dwarves' && !!document.querySelector('#panel-dwarves a[data-dwarf="harvald-marblekeg"]')`, 60000);
    await pg.ev(`document.querySelector('#panel-dwarves a[data-dwarf="harvald-marblekeg"]').click()`);
    await pg.until(`location.search.includes('dwarf=harvald-marblekeg') && !!document.querySelector('.dwfig svg')`, 30000);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'the dossier: no sideways scroll at 390 px');
    assert.ok(await pg.ev(`document.querySelector('.dwfig svg').getBoundingClientRect().width`) <= 96 + 1, 'the figure at 3x on a phone');
    // the Memory view with a long pending lesson: it wraps, nothing scrolls sideways
    fs.appendFileSync(crewOf(f), JSON.stringify({ v: 1, seq: 20, at: '2026-10-30T00:00:09Z', id: 'harvald-marblekeg', kind: 'dwarf', ev: 'lesson', by: 'worker', data: { act: 'add', n: 1, text: 'a-long-unbroken-lesson-'.repeat(8).slice(0, 190), where: 'lane:kestrel/a-very-long-lane-name-that-must-wrap', from: 'RUN-1' } }) + '\n');
    await pg.go(`${f.url}/?project=kestrel&tab=dwarves&dwarf=harvald-marblekeg&sub=memory`);
    await pg.until(`!!document.querySelector('#dw-memory .dwpending')`, 60000);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'Memory: no sideways scroll at 390 px');
    // S5b: the lesson's Edit open (its text, where and fault kind boxes and Save) still fits
    await pg.ev(`document.querySelector('#dw-memory .dwedit').open = true`);
    await pg.until(`!!document.querySelector('#dw-memory .dwedit[open] select')`, 10000);
    assert.equal(await pg.ev('document.documentElement.scrollWidth'), 390, 'Memory with Edit open: no sideways scroll at 390 px');
  } finally { await pg.close(); await f.done(); }
});
