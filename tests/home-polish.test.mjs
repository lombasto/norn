// META-HOME-POLISH R1 (DIR-17 follow-up): the chat Home reads at a glance. A check-in event is ONE line built from the record facts
// the check-in wrote (reviewed runs, DECs and alarms ruled, runs dispatched, questions asked, "nothing to rule"), never the ledger prose; a tap
// expands the full ledger text. The Home opens on the viewer's last pick, else the first project that needs you, else the first one.
// A live chat line repaints only the thread (no header fetch - /api/strip - no page). The README's picture is the Home.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { homeEvents, renderThread, checkinFacts, checkinLine, checkinFull, pickProject } from '../engine/dash/home.mjs';
import { parseLedgerLine } from '../engine/dash/ledger.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { icon } from '../engine/dash/icons.mjs';
import { record } from '../engine/lib/records.mjs';
import { ENGINE, fixture } from './helpers/dash-fixture.mjs';
import { dashCss } from './helpers/dash-css.mjs';

const T = m => new Date(Date.parse('2026-11-13T14:00:00.000Z') + m * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
let seq = 0;
const h = (ev, ts, by, run, data = {}) => ({ seq: ++seq, ts, ev, by, run, data });
// synthetic items in the shape of the records fold of real check-ins: run review / landed / start / queue events and DEC / Q creates
// carry run = the check-in's RUN id (the launcher stamps a dispatched run's start with its parent check-in)
const ITEMS = [
  { id: 'RUN-40', kind: 'run', state: 'exited', data: { kind: 'checkin', lane: 'checkin' }, history: [h('start', T(0), 'launcher', null), h('end', T(2), 'launcher', null, { outcome: 'done' })] },
  { id: 'RUN-31', kind: 'run', state: 'exited', data: { kind: 'worker', lane: 'tide-api' }, history: [h('start', T(-60), 'launcher', null), h('end', T(-5), 'launcher', null), h('review', T(1), 'checkin', 'RUN-40', { refs: ['DEC-9'] })] },
  { id: 'RUN-33', kind: 'run', state: 'exited', data: { kind: 'codex', lane: 'charts' }, history: [h('start', T(-50), 'launcher', null), h('end', T(-4), 'launcher', null), h('review', T(1), 'checkin', 'RUN-40'), h('landed', T(1), 'checkin', 'RUN-40', { sha: 'abc1234' })] },
  { id: 'RUN-38', kind: 'run', state: 'exited', data: { kind: 'checkin', lane: 'checkin' }, history: [h('start', T(-20), 'launcher', null), h('review', T(1), 'checkin', 'RUN-40')] },
  { id: 'DEC-9', kind: 'decision', state: 'active', data: { question: 'q', choice: 'c' }, history: [h('create', T(1), 'checkin', 'RUN-40')] },
  { id: 'Q-4', kind: 'question', state: 'open', data: { title: 't' }, history: [h('create', T(1), 'checkin', 'RUN-40')] },
  { id: 'RUN-41', kind: 'run', state: 'running', data: { kind: 'worker', lane: 'charts' }, history: [h('start', T(1.5), 'launcher', 'RUN-40')] },
  { id: 'RUN-42', kind: 'run', state: 'queued', data: { kind: 'worker', lane: 'tide-api' }, history: [h('queue', T(1.6), 'launcher', 'RUN-40')] },
  // a later check-in that only looked
  { id: 'RUN-50', kind: 'run', state: 'exited', data: { kind: 'checkin', lane: 'checkin' }, history: [h('start', T(15), 'launcher', null), h('end', T(16), 'launcher', null)] },
  // an earlier decision by someone else: not this check-in's
  { id: 'DEC-8', kind: 'decision', state: 'active', data: {}, history: [h('create', T(-30), 'controller', null)] },
];
const PROSE = 'DIR-3 (owner: keep the API stable) -> reviewed RUN-31 tide-api DONE (DLV-2) and RUN-33 charts DONE; a long paragraph of rationale nobody reads at a glance';

test('checkinFacts: the records one check-in run wrote, grouped (reviewed / ruled / alarms / dispatched / asked / landed); a check-in reviewing a check-in is not counted', () => {
  assert.deepEqual(checkinFacts('RUN-40', ITEMS), { reviewed: ['RUN-31', 'RUN-33'], ruled: ['DEC-9'], alarms: [], dispatched: ['RUN-41', 'RUN-42'], asked: ['Q-4'], landed: ['RUN-33'] });
  assert.deepEqual(checkinFacts('RUN-50', ITEMS), { reviewed: [], ruled: [], alarms: [], dispatched: [], asked: [], landed: [] });
  assert.deepEqual(checkinFacts('RUN-99', []), { reviewed: [], ruled: [], alarms: [], dispatched: [], asked: [], landed: [] });
});

test('checkinLine: one short line from the facts; "nothing to rule" when the check-in wrote nothing; long id lists are cut with +n', () => {
  assert.equal(checkinLine(checkinFacts('RUN-40', ITEMS)), 'reviewed RUN-31, RUN-33 · ruled DEC-9 · dispatched RUN-41, RUN-42 · asked Q-4 · landed RUN-33');
  assert.equal(checkinLine(checkinFacts('RUN-50', ITEMS)), 'nothing to rule');
  assert.equal(checkinLine({ reviewed: ['RUN-1', 'RUN-2', 'RUN-3', 'RUN-4', 'RUN-5'], ruled: [], dispatched: [], asked: [], landed: [] }), 'reviewed RUN-1, RUN-2, RUN-3 +2');
  assert.equal(checkinLine(null), null, 'no check-in run found: no facts line');
});

// RUN-1960 ruled an alarm of the guard and nothing else, and its row read "nothing to rule": 10 of the 24 check-ins on that page did (23 December)
test('a check-in that ruled alarms says how many, beside its decisions; an alarm it did not rule is not its work', () => {
  const grd = (n, by) => ({ id: `GRD-${n}`, kind: 'guard', state: 'closed', data: { run: 'RUN-31', cls: 'tool-spam' }, history: [h('create', T(-9), 'launcher', null), ...(by ? [h('rule', T(1), 'checkin', by, { action: 'let-run' })] : []), h('close', T(20), 'launcher', null)] });
  const said = run => checkinLine(checkinFacts(run, [...ITEMS, grd(7, 'RUN-50'), grd(8, 'RUN-50'), grd(9, 'RUN-40'), grd(10)]));
  assert.equal(said('RUN-50'), 'ruled 2 alarms');
  assert.equal(said('RUN-40'), 'reviewed RUN-31, RUN-33 · ruled DEC-9 · ruled 1 alarm · dispatched RUN-41, RUN-42 · asked Q-4 · landed RUN-33');
});
test('GET /api/home: the row of a check-in that only ruled alarms says so (the guard keeps them in a log of its own)', async () => {
  const f = await fixture();
  try {
    const rec = (e, run = null) => record(f.pa.state, e, { views: false, run }).id, ck = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin' } });
    for (const cls of ['tool-spam', 'runaway']) { const id = rec({ kind: 'guard', ev: 'create', by: 'launcher', data: { run: 'RUN-2', cls, why: 'half of what it reads is tool output' } }); rec({ kind: 'guard', ev: 'rule', id, by: 'checkin', data: { action: 'let-run', why: 'its own source files' } }, ck); }
    rec({ kind: 'run', ev: 'end', id: ck, by: 'launcher', data: { exit: 0, outcome: 'done' } });
    fs.appendFileSync(path.join(f.pa.root, 'progress.md'), `- meta ${new Date().toISOString().slice(0, 16)}Z: both alarms let run\n`);
    assert.equal((await f.get('/api/home?project=kestrel')).data.events.find(e => e.ckrun === ck).line, 'ruled 2 alarms');
  } finally { await f.done(); }
});

test('homeEvents: a check-in ledger line is matched to the check-in run that wrote it, whose own time and facts line the row carries; its full text comes from checkinFull (the expand, home-speed S1)', () => {
  const runs = ITEMS.filter(i => i.kind === 'run');
  // the check-in types the line's minute itself: RUN-40 ended at 2 and wrote 9, RUN-50 at 16 and wrote 31. A line more than an hour after every check-in is nobody's
  const ledger = [parseLedgerLine(`- meta ${T(9).slice(0, 16)}Z: ${PROSE}`), parseLedgerLine(`- meta ${T(31).slice(0, 16)}Z: idle pass; records none new`),
    parseLedgerLine(`- meta ${T(90).slice(0, 16)}Z: a pass with no run record`)];
  const ev = homeEvents({ runs, items: ITEMS, ledger }).filter(e => e.kind === 'checkin');
  assert.deepEqual(ev.map(e => [e.ts, e.ckrun, e.line]), [[T(0), 'RUN-40', 'reviewed RUN-31, RUN-33 · ruled DEC-9 · dispatched RUN-41, RUN-42 · asked Q-4 · landed RUN-33'],
    [T(15), 'RUN-50', 'nothing to rule'], [`${T(90).slice(0, 16)}Z`, null, null]]);
  assert.ok(!('headline' in ev[0]) && !('subs' in ev[0]), 'the row carries no ledger text');
  assert.deepEqual(checkinFull(ledger, ev[0].entry), [{ headline: PROSE.split('; ')[0], subs: [{ label: null, text: 'a long paragraph of rationale nobody reads at a glance' }], images: [] }], 'the expand: the entries at its time');
  assert.deepEqual(checkinFull(ledger, T(99).slice(0, 16) + 'Z'), []);
});

test('renderThread: the check-in is ONE line (never the ledger prose) that expands to the full text; the open state round-trips through a repaint; same markup on the phone', () => {
  const runs = ITEMS.filter(i => i.kind === 'run');
  const ledger = [parseLedgerLine(`- meta ${T(9).slice(0, 16)}Z: ${PROSE}`), parseLedgerLine(`- meta ${T(90).slice(0, 16)}Z: ${PROSE}`)], ev = homeEvents({ runs, items: ITEMS, ledger });
  const full = new Map(ev.filter(e => e.kind === 'checkin').map(e => [e.entry, checkinFull(ledger, e.entry)])), html = renderThread(ev, { project: 'tidewatch', full });
  assert.match(renderThread(ev, { project: 'tidewatch' }), /<div class="ck-full"><div class="txt mute small">loading \.\.\.<\/div>/, 'not loaded yet: the expand waits for its first open');
  const lis = [...html.matchAll(/<li class="ev ev-checkin[^"]*"[^>]*data-key="([^"]+)">([\s\S]*?)<\/li>/g)];
  assert.equal(lis.length, 2);
  for (const [, , li] of lis) {
    const sum = li.match(/<summary[^>]*>([\s\S]*?)<\/summary>/);
    assert.ok(sum, 'a <details> whose <summary> is the one line (tap / click expands, no script)');
    const text = sum[1].replace(/<[^>]+>/g, '');
    assert.ok(!text.includes('rationale') && !text.includes('DIR-3'), `the line is never the ledger prose: ${text}`);
    assert.match(li.slice(li.indexOf('</summary>')), /a long paragraph of rationale/, 'the full ledger text is in the expanded part');
    assert.ok(!/<details[^>]* open/.test(li), 'closed by default');
  }
  const first = lis[0][2].match(/<summary[^>]*>([\s\S]*?)<\/summary>/)[1].replace(/<[^>]+>/g, '');
  // the time is cells.mjs fmtTime (3d9472b3 / e3c98e3c): local wall time, a past day adds its date
  assert.ok(first.startsWith(`check-in RUN-40 · ${fmtTime(T(0))} · reviewed RUN-31, RUN-33 · ruled DEC-9`), first);
  assert.equal(lis[1][2].match(/<summary[^>]*>([\s\S]*?)<\/summary>/)[1].replace(/<[^>]+>/g, ''), `check-in · ${fmtTime(T(90))} · no run record`);
  // the expand survives a repaint: the client keeps the open keys and hands them back
  const key = lis[0][1], again = renderThread(ev, { project: 'tidewatch', open: new Set([key]), full });
  assert.match(again, new RegExp(`data-key="${key}"><details class="ck" data-ck="[^"]+" open>`));
  assert.ok(!new RegExp(`data-key="${lis[1][1]}"><details class="ck" data-ck="[^"]+" open>`).test(again));
  const idx = fs.readFileSync(path.join(ENGINE, 'dash', 'index.html'), 'utf8');
  // X2c: the window's thread is redrawn row by row (chatview.mjs setSide), so the keys follow each check-in's toggle, not a DOM read before a page repaint
  assert.match(idx, /#thread details\.ck\[data-ck\][\s\S]{0,120}S\.homeOpen\.add\(ck\)[\s\S]{0,60}S\.homeOpen\.delete\(ck\)/, 'a toggle keeps the open check-in keys');
  assert.match(idx, /open: S\.homeOpen, full: S\.homeFull\.get\(chatView\.project\)/, 'and every thread paint hands them back, with the loaded texts (the thread\'s project: the window\'s pick, M1b)');
  assert.match(idx, /part=checkin&ts=/, 'a first open loads the text');
  const css = dashCss();
  for (const m of css.matchAll(/@media \(max-width[^{]*\{/g)) { let i = m.index + m[0].length, depth = 1; while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++; }
    const blk = css.slice(m.index, i);
    assert.ok(!/details\.ck|ck-full/.test(blk), 'the phone uses the same check-in markup and rules'); }
});

// cw-looks B5 (LOOK icon list): the check-in row's disclosure is the right / down chevron of the window's icons, not a text triangle;
// the row is the button, its title says what a tap does
test('B5 a check-in row opens by the right / down chevron, the row titled "Show the check-in"', () => {
  const html = renderThread([{ key: 'k', ts: T(2), cat: 'checkin', kind: 'checkin', ckrun: 'RUN-40', line: 'nothing to rule' }], { project: 'tidewatch' });
  assert.ok(html.includes(`<summary class="line" title="Show the check-in">`), html);
  assert.ok(html.includes(`<span class="ckmark">${icon('right', 12)}${icon('down', 12)}</span></summary>`), 'both chevrons, the open state picks one');
  const css = dashCss();
  assert.doesNotMatch(css, /details\.ck>summary::after|content:' ▸'/, 'no text triangle');
  assert.match(css, /details\.ck\[open\]>summary \.ckmark svg:first-child\{display:none\}/);
});

test('readable-text S5: a check-in\'s line, headline and clauses carry the marks of S1 (id ranges, GRD, a home\'s lane, a sha after main) through the one renderer', () => {
  const line = parseLedgerLine(`- meta ${T(2).slice(0, 16)}Z: reviewed RUN-b-1959 (done: Q-b-138..145 answered); merged on main 0f38d14; next: GRD-b-239 on b/ci-fix`);
  const ev = homeEvents({ runs: ITEMS.filter(i => i.kind === 'run'), items: ITEMS, ledger: [line] }).filter(e => e.kind === 'checkin');
  const html = renderThread(ev, { project: 'p', prose: { p: { lanes: ['ci-fix'], homes: ['b'], repo: 'acme/norn' } }, sanitize: x => x, full: new Map([[ev[0].entry, checkinFull([line], ev[0].entry)]]) });
  const sum = html.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)[1], full = html.slice(html.indexOf('ck-full'));
  assert.match(sum, /<span class="prose pinline">reviewed <a class="rid r-run"[^>]*data-rid="RUN-31"/, 'the facts line: inline, chips');
  assert.match(full, /data-rid="Q-b-138"[\s\S]*data-rid="Q-b-145"/, 'a range is two chips');
  assert.match(full, /href="https:\/\/github\.com\/acme\/norn\/commit\/0f38d14"/, 'a sha after main links');
  assert.match(full, /data-grd="GRD-b-239"/); assert.match(full, /title="lane ci-fix of home b"/);
  assert.ok(!/<div class="prose/.test(full), 'every line of the expand is inline (a <span>)');
});

test('pickProject: the URL, else the viewer\'s last pick (if still registered), else the first project that needs you, else the first registered', () => {
  const ps = [{ name: 'alpha', needs: 0 }, { name: 'beta', needs: 2 }, { name: 'gamma', needs: 1 }];
  assert.equal(pickProject(ps, { url: 'gamma', saved: 'alpha' }), 'gamma');
  assert.equal(pickProject(ps, { saved: 'alpha' }), 'alpha');
  assert.equal(pickProject(ps, { saved: 'gone' }), 'beta', 'a stale pick falls through');
  assert.equal(pickProject(ps, { saved: 'all' }), 'beta', '"all" is not a Home project');
  assert.equal(pickProject(ps, {}), 'beta');
  assert.equal(pickProject([{ name: 'alpha' }, { name: 'beta' }], {}), 'alpha');
  assert.equal(pickProject([], { saved: 'alpha' }), null);
  assert.equal(pickProject(ps, { url: 'all' }), 'all', 'an explicit ?project=all is kept (the other tabs show all)');
  const idx = fs.readFileSync(path.join(ENGINE, 'dash', 'index.html'), 'utf8');
  assert.match(idx, /pickProject\(projects, \{ url: S\.project, saved: \(\(\) => \{ try \{ return localStorage\.getItem\('meta-project'\)/, 'the last pick is read from browser storage in a try');
  assert.match(idx, /try \{ localStorage\.setItem\('meta-project', S\.project\); \} catch/, 'a pick is saved in a try');
});

test('/api/projects carries each project\'s needs-you count (the pick order reads it)', async () => {
  const f = await fixture();
  try {
    const { projects } = (await f.get('/api/projects')).data;
    const by = Object.fromEntries(projects.map(p => [p.name, p.needs]));
    // kestrel: its open question only - the stopped unreviewed run shows in Lanes, not in the Inbox count (UI redesign 2026-11-20)
    assert.equal(by.kestrel, 1, JSON.stringify(by)); assert.equal(by.other, 1);
  } finally { await f.done(); }
});

test('controller-window L3: a chat line re-renders nothing - the stream\'s chat event goes to the conversation view; no thread repaint, no chat poke', () => {
  const idx = fs.readFileSync(path.join(ENGINE, 'dash', 'index.html'), 'utf8');
  assert.match(idx, /es\.addEventListener\('chat', m => \{ let d = \{\}; try \{ d = JSON\.parse\(m\.data\); \} catch \{\} chatView\.event\(d\); \}\);/);
  for (const gone of ['paintThread', 'chatLand', 'threadOnly', 'lineEvent', "poke('chat')"]) assert.ok(!idx.includes(gone), `${gone} is gone`);
});

test('README: the picture is the Home (a sandbox demo), "What you get" names the controller chat; no private names, no phone-reach claim', () => {
  const r = fs.readFileSync(path.join(ENGINE, '..', 'README.md'), 'utf8');
  const img = r.match(/^!\[[^\]]+\]\((docs\/img\/[^)]+)\)/m);
  assert.equal(img?.[1], 'docs/img/home.png', 'the first picture is the Home');
  assert.ok(fs.existsSync(path.join(ENGINE, '..', 'docs', 'img', 'home.png')));
  const get = r.slice(r.indexOf('## What you get'), r.indexOf('## How it works'));
  assert.match(get, /controller chat/i); assert.match(get, /approv/i, 'acts through Norn verbs with approval cards');
  assert.ok(!/phone/i.test(get.split('\n').find(l => /controller chat/i.test(l)) ?? ''), 'phone reach is not built: not claimed');
  const priv = [['hl', '3'], ['high', 'lands'], ['accre', 'tion']].map(p => p.join(''));
  for (const w of [new RegExp('\\b' + priv[0] + '\\b', 'i'), new RegExp(priv[1], 'i'), new RegExp(priv[2], 'i')]) assert.ok(!w.test(r), String(w));
});
