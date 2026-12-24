// META-CONTROLLER C2 (SPEC sec. 8 + 10, owner Q-25 = Look 3 "Thread home"): the Norn group's Home tab = the thread. Pure parts
// (the thread assembly, the renderers) on a fixture thread; the server parts (/api/home, /api/file with allow-listed roots) on the
// dashboard fixture; the phone width (390 CSS px: document scrollWidth == viewport width) in a real headless browser when the
// norn shot launcher (engine/lib/shot.mjs) and a browser are present.
// lists: engine/dash/**
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { homeEvents, renderThread, threadRow, checkinBody, HOME_FILTERS, chatHead, sendingRow, slashMenu, qOpts, answerBtn, retryBtn, reloadBtn } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
import { icon } from '../engine/dash/icons.mjs';
import { TABS } from '../engine/dash/ui.mjs';
import { BAR, renderBar } from '../engine/dash/shell.mjs';
import { record } from '../engine/lib/records.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { renderProse } from '../engine/dash/prose.mjs';
import { inboxPanel } from '../engine/dash/pages/inbox.mjs';
import { fileUrl } from '../engine/dash/pics.mjs';
import { mergeRounds, mergeNews } from '../engine/lib/dlvmerge.mjs';
import { PIC_WHY } from '../engine/lib/pictext.mjs';
import { qRows } from '../engine/dash/chatview.mjs';
import { SERVED } from '../engine/lib/dashserved.mjs';

const T = m => new Date(Date.parse('2026-11-13T00:00:00.000Z') + m * 60000).toISOString();
const SHOT = 'C:/rev/meta/shots/plan-desktop-dark.png';
// a fixture thread: every card kind the surface draws; approval / done (action) cards exist only here until C3 gives them verbs
const FIX = [
  { key: 'k1', ts: T(1), cat: 'checkin', kind: 'checkin', headline: 'reviewed RUN-401', subs: [{ label: 'skipped', text: 'meta-ledger (held by chat)' }] },
  { key: 'c1', ts: T(2), cat: 'chat', kind: 'you', text: 'stop RUN-399 <script>x</script>\nre-queue it' },
  { key: 'c2', ts: T(3), cat: 'chat', kind: 'tool', id: 't1', name: 'norn_boot', arg: '', since: Date.parse(T(3)), ms: 900, done: true, error: false },
  { key: 'c3', ts: T(4), cat: 'chat', kind: 'controller', text: `Done. Shots: ${SHOT}`, images: [SHOT] },
  { key: 'r1', ts: T(5), cat: 'run', kind: 'run-start', run: 'RUN-413', lane: 'meta-ledger', stage: 'R2', executor: 'claude', model: 'claude-opus-5-5', effort: 'high' },
  { key: 'r2', ts: T(6), cat: 'run', kind: 'run-end', run: 'RUN-399', lane: 'meta-notify', outcome: 'stopped', why: 'stalled 40 min', images: [] },
  { key: 'm1', ts: T(7), cat: 'merge', kind: 'merged', dlv: 'DLV-9', lane: 'meta-ledger', stages: ['R1', 'R2'], pr: 41 },
  { key: 'q1', ts: T(8), cat: 'needs', kind: 'question', id: 'Q-17', project: 'kestrel', title: 'Plan tab: where does the forecast sit?', lane: 'meta-plan',
    options: [{ key: 'a', text: 'top strip' }, { key: 'b', text: 'own card' }], recommend: { key: 'a', why: 'one glance' } },
  { key: 'a1', ts: T(9), cat: 'needs', kind: 'approval', title: 'Force-push needs you', text: 'RUN-413 will rebase the branch.', command: 'git push --force-with-lease origin feat/x', timeout_min: 30 },
  { key: 'd1', ts: T(10), cat: 'chat', kind: 'done', title: 'Stopped RUN-399 · queued RUN-413', lines: ['RUN-399 killed (whole tree)'], hold: 'meta-ledger', until: T(40) },
];

test('C2 homeEvents: the chat thread, check-in ledger lines, run starts / ends, merges and needs-you rows in ONE time-ordered thread', () => {
  const thread = [
    { ts: T(0), seg: 1, kind: 'segment', n: 1, why: 'first' }, { ts: T(0), seg: 1, kind: 'owner', text: 'hello' },
    { ts: T(0.1), seg: 1, kind: 'start', resume: false }, { ts: T(0.2), seg: 1, kind: 'session', session_id: 's' },
    { ts: T(0.3), seg: 1, kind: 'tool', name: 'mcp__norn__norn_boot' }, { ts: T(0.4), seg: 1, kind: 'result', text: 'ok' },
    { ts: T(0.5), seg: 1, kind: 'tool', name: 'mcp__norn__norn_status' }, { ts: T(0.6), seg: 1, kind: 'usage', ctx: 62000 },
    { ts: T(0.7), seg: 1, kind: 'text', text: `See ${SHOT} and D:/x/y.txt` }, { ts: T(0.8), seg: 1, kind: 'turn', ok: true, cost_usd: 0.1 },
    { ts: T(20), seg: 1, kind: 'stop', why: 'idle', code: 0 },
  ];
  const runs = [
    { id: 'RUN-5', kind: 'run', created: T(1), state: 'exited', data: { kind: 'worker', lane: 'gen', stage: 'R1', executor: 'claude', model: 'claude-opus-5-5', effort: 'high' },
      history: [{ ev: 'start', ts: T(1) }, { ev: 'end', ts: T(9), data: { outcome: 'done', summary: `shots ${SHOT}` } }] },
    { id: 'RUN-6', kind: 'run', created: T(2), state: 'running', data: { kind: 'checkin', lane: null }, history: [{ ev: 'start', ts: T(2) }] },
    { id: 'RUN-7', kind: 'run', created: T(3), state: 'running', data: { kind: 'worker', role: 'helper', parent: 'RUN-5' }, history: [{ ev: 'start', ts: T(3) }] },
    { id: 'RUN-8', kind: 'run', created: T(4), state: 'exited', data: { kind: 'worker', lane: 'mq', stage: 'MERGE' }, history: [{ ev: 'start', ts: T(4) }, { ev: 'end', ts: T(5), data: { outcome: 'done' } }] },
    // a queue entry never started, whatever became of it; a run killed from outside has no `end` event and still ended
    { id: 'RUN-9', kind: 'run', created: T(5.1), state: 'filled', data: { kind: 'worker', lane: 'gen', stage: 'R2' }, history: [{ ev: 'queue', ts: T(5.1) }, { ev: 'fill', ts: T(5.2), data: { next: 'RUN-10' } }] },
    { id: 'RUN-10', kind: 'run', created: T(5.2), state: 'killed', data: { kind: 'worker', lane: 'gen', stage: 'R2' }, history: [{ ev: 'start', ts: T(5.2) }, { ev: 'kill', ts: T(5.5), data: { why: 'superseded' } }] },
  ];
  const ledger = [{ kind: 'check-in', ts: T(6), headline: 'reviewed RUN-5', subs: [] }, { kind: 'other', ts: null, headline: '# heading', subs: [] },
    { kind: 'minor', ts: T(7), headline: 'nothing new', subs: [] }];
  // DLV-1: RUN-5's work, its PR opened by RUN-8 at 5 and merged at 11
  const merges = mergeNews(mergeRounds({ id: 'DLV-1', data: { lane: 'gen' }, history: [{ seq: 1, ev: 'create', ts: T(3.5), data: { run: 'RUN-5' } }, { seq: 2, ev: 'pr', ts: T(4.9), data: { number: 41, run: 'RUN-8' } },
    { seq: 3, ev: 'merged', ts: T(12), data: { how: 'pr', pr: 41, url: 'https://github.com/o/r/pull/41', merged_at: T(11) } }] }), id => runs.find(r => r.id === id)?.data.stage);
  const needs = [{ type: 'question', id: 'Q-1', title: 'pick', created: T(8), options: [] }];
  const ev = homeEvents({ thread, runs, merges, opened: new Map([['RUN-8', 41]]), ledger, needs });
  assert.deepEqual(ev.map(e => [e.cat, e.kind]), [
    ['chat', 'segment'], ['chat', 'you'], ['chat', 'tool'], ['chat', 'tool'], ['chat', 'controller'], ['run', 'run-start'], ['checkin', 'checkin'], ['run', 'run-start'], ['run', 'run-end'],
    ['run', 'run-start'], ['run', 'run-end'], ['needs', 'question'], ['run', 'run-end'], ['merge', 'merged'], ['chat', 'stop']]);
  // the one merge row is the recorded merge, at GitHub's time; the MERGE run that ended six minutes before it only opened the PR
  assert.deepEqual(ev.filter(e => e.cat === 'merge'), [{ key: 'mDLV-1#1', ts: T(11), cat: 'merge', kind: 'merged', dlv: 'DLV-1', lane: 'gen', stages: ['R1'], pr: 41 }]);
  assert.equal(ev.find(e => e.kind === 'run-end' && e.run === 'RUN-8').pr, 41, 'the MERGE run says which PR it opened');
  assert.deepEqual([ev[2].name, ev[3].name], ['norn_boot', 'norn_status'], 'controller-window L3: one row per tool, the MCP prefix dropped');
  assert.deepEqual([ev[2].done, ev[3].done], [true, true], 'the turn\'s end closes a tool left without a result');
  assert.deepEqual(ev[4].images, [SHOT], 'images named in the controller text (not the .txt)');
  assert.deepEqual(ev.find(e => e.kind === 'run-end' && e.run === 'RUN-5').images, [SHOT], 'a run marker line carries its shots');
  assert.deepEqual(ev.filter(e => ['RUN-9', 'RUN-10'].includes(e.run)).map(e => [e.run, e.kind, e.outcome ?? null, e.why ?? null]), [['RUN-10', 'run-start', null, null], ['RUN-10', 'run-end', 'killed', 'superseded']], 'the entry has no line, the killed run ends');
  assert.ok(!ev.some(e => e.run === 'RUN-6' || e.run === 'RUN-7'), 'check-in runs (the ledger line says it) and helpers are not thread items');
  assert.ok(!ev.some(e => e.kind === 'answered'), 'only what needs you now');
  assert.equal(new Set(ev.map(e => e.key)).size, ev.length, 'a unique key per item');
  assert.equal(homeEvents({ thread, runs, ledger, needs, count: 3 }).length, 3, 'the newest count items');
  assert.equal(fileUrl('kestrel', SHOT), `/api/file?project=kestrel&path=${encodeURIComponent(SHOT)}`);
});

test('homeEvents: a run the sweep closed 40 min after it was lost stands in the thread where it stopped, with what its end says; a lost check-in claims no later ledger line', () => {
  const late = (id, kind, from, lost, end) => ({ id, kind: 'run', created: T(from), state: 'exited', data: { kind, lane: 'gen', stage: 'R1' }, end: { outcome: 'crash', outcome_source: 'sweep' },
    history: [{ ev: 'start', ts: T(from) }, { ev: 'lost', ts: T(lost), data: { why: 'no heartbeat' } }, { ev: 'end', ts: T(end), data: { outcome: 'crash', why: 'lost: no heartbeat' } }] });
  const other = { id: 'RUN-3', kind: 'run', created: T(1.5), state: 'running', data: { kind: 'checkin' }, history: [{ ev: 'start', ts: T(1.5) }] };
  const ev = homeEvents({ runs: [late('RUN-1', 'worker', 1, 5, 45), late('RUN-2', 'checkin', 2, 6, 46), other], ledger: [{ kind: 'check-in', ts: T(30), headline: 'x', subs: [] }], needs: [{ type: 'question', id: 'Q-1', title: 'pick', created: T(8), options: [] }] });
  assert.deepEqual(ev.map(e => [e.kind, e.ts]), [['run-start', T(1)], ['checkin', T(1.5)], ['run-end', T(5)], ['question', T(8)]]);
  assert.deepEqual([ev[2].outcome, ev[2].why, ev[1].ckrun], ['crash', 'lost: no heartbeat', 'RUN-3']);
});

test('C2 renderThread on a fixture thread: every card kind, escaped text, shots through /api/file, filters hide by category, action cards disabled until C3', () => {
  const html = renderThread(FIX, { project: 'kestrel', now: Date.parse(T(60)) });
  for (const k of ['checkin', 'you', 'tool', 'controller', 'run-start', 'run-end', 'question', 'approval', 'done']) assert.match(html, new RegExp(`class="ev ev-${k}`), k);
  assert.ok(!html.includes('<script>x'), 'owner text escaped'); assert.match(html, /&lt;script&gt;x/);
  assert.ok(html.includes(`<figure class="pic"><button type="button" class="picopen" data-act="pic-open" data-pic="${SHOT}" data-group="row:c3" aria-label="Open plan-desktop-dark.png large"><img src="${fileUrl('kestrel', SHOT).replace(/&/g, '&amp;')}"`), 'the shot inline through /api/file, a tap opens the viewer (pics.mjs picStrip)');
  assert.match(html, /plan-desktop-dark\.png/);
  assert.match(html, /<div class="opt rec" data-key="a" role="radio"[^>]*data-id="Q-17"/, 'a question card\'s options are the panel\'s radio rows, the recommended one marked');
  assert.match(html, /data-act="answer" data-project="kestrel" data-id="Q-17"/, 'its one Answer is the existing answer verb');
  const appr = html.slice(html.indexOf('ev-approval'), html.indexOf('ev-done'));
  assert.match(appr, /Approve once<\/button>/); assert.match(appr, /Deny<\/button>/);
  for (const b of appr.match(/<button[^>]*>/g)) assert.match(b, /disabled/, 'approval verbs come in C3');
  assert.match(html.slice(html.indexOf('ev-done')), /<button[^>]*disabled[^>]*><svg[^>]*>.*?<\/svg>Undo/);
  assert.match(html, /RUN-413/); assert.match(html, /opus/); assert.match(html, /class="rout bad">stopped</); assert.ok(html.includes(icon('merge', 12)), 'a merge by its icon');
  // filters: the items of other categories carry hidden
  const only = (f, cat) => { const h = renderThread(FIX, { project: 'kestrel', filter: f }); const lis = [...h.matchAll(/<li class="ev [^"]*" data-cat="(\w+)"( hidden)?/g)];
    assert.equal(lis.length, FIX.length); for (const [, c, hid] of lis) assert.equal(!hid, f === 'all' || c === cat, `${f}: ${c}`); };
  only('all'); only('talk', 'chat'); only('needs', 'needs'); only('checkin', 'checkin'); only('run', 'run'); only('merge', 'merge');
  assert.deepEqual(HOME_FILTERS.map(f => f[1]), ['everything', 'you + controller', 'needs you', 'check-ins', 'runs', 'merges']);
  assert.match(renderThread([], { project: 'kestrel' }), /class="thread-empty/);
});

// the ping goes out only with notifications on (Settings says which are sent): with them off, three approvals ran out and nothing reached the owner
test('a waiting approval card says how long it waits and that it denies then, and promises no ping', () => {
  const h = renderThread([{ key: 'a2', ts: T(1), cat: 'needs', kind: 'approval', id: 'A-1', state: 'pending', title: 't', text: 'x', timeout_min: 30 }], { project: 'p' });
  assert.equal(/<span class="mute">(waits[^<]*)<\/span>/.exec(h)?.[1], 'waits 30 min, then denies');
});

// cw-scroll B12 (RM-b-99): the thread's and the panel's buttons that were words only carry one icon before their words, live and disabled
test('B12 the act buttons each lead with an <svg: Approve once and Deny (live, disabled), Undo (live, disabled), Got it, retryBtn, reloadBtn', () => {
  const svgThen = (h, w) => assert.match(h, new RegExp(`<button[^>]*><svg[^>]*>(?:(?!</svg>).)*</svg>${w.replace(/[()]/g, '\\$&')}</button>`), w);
  const live = renderThread([{ key: 'a2', ts: T(1), cat: 'needs', kind: 'approval', id: 'A-1', state: 'pending', title: 't', text: 'x' }, { key: 'd2', ts: T(2), cat: 'chat', kind: 'done', title: 'd', lines: [], undo: { verb: 'revoke' }, line: 4 },
    { key: 'q2', ts: T(3), cat: 'needs', kind: 'question', resolved: true, id: 'Q-2', project: 'p', title: 'q', closing: { seq: 5, who: 'controller', text: 'r' } }], { project: 'p' });
  const off = renderThread([{ key: 'a3', ts: T(1), cat: 'needs', kind: 'approval', title: 't', text: 'x' }, { key: 'd3', ts: T(2), cat: 'chat', kind: 'done', title: 'd', lines: [] }], { project: 'p' });
  for (const h of [live, off]) { for (const w of ['Approve once', 'Deny', 'Undo']) svgThen(h, w); }
  assert.match(live, /data-act="approve"[^>]*><svg/, 'live'); assert.match(off, /<button class="approve" disabled[^>]*><svg/, 'disabled: the same icon');
  assert.match(live, /data-act="undo"[^>]*><svg/); assert.match(off, /<button disabled[^>]*><svg/);
  svgThen(live, 'Got it'); assert.match(live, /data-act="got-it" data-project="p" data-id="Q-2" data-seen="5"><svg/, 'its data kept');
  for (const [b, w] of [[retryBtn('x'), 'Retry'], [reloadBtn, 'Reload (your text is kept)']]) { assert.equal((b.match(/<svg /g) || []).length, 1, w); svgThen(b, w); }
  assert.notEqual(reloadBtn.match(/<svg[^]*<\/svg>/)[0], retryBtn('x').match(/<svg[^]*<\/svg>/)[0], 'Reload is not the Retry icon');
});

// "DONE RUN-2029 queued ... position 1" with an Undo and no time stood for a run that had started three hours later and merged that day
test('a done card has its time, and its Undo goes once its run started: the card says as what', () => {
  const e = { key: 'c4', ts: T(2), cat: 'chat', kind: 'done', title: 'RUN-2029 queued', lines: ['QUEUED RUN-2029 lane x position 1'], undo: { verb: 'stop', run: 'RUN-2029' }, line: 4 };
  const card = ctx => threadRow(e, { project: 'p', ...ctx }), words = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.equal(words(card()), `DONE RUN-2029 queued ${fmtTime(T(2))} QUEUED RUN-2029 lane x position 1 Undo`); assert.match(card(), /data-act="undo" data-line="4"/);
  const over = card({ gone: { 4: 'RUN-2029 started as RUN-2046' } });
  assert.equal(words(over), `DONE RUN-2029 queued ${fmtTime(T(2))} QUEUED RUN-2029 lane x position 1 RUN-2029 started as RUN-2046`); assert.doesNotMatch(over, /<button/); assert.match(over, /data-rid="RUN-2046"/, 'the run opens from there');
});

// controller-window E1b: a wake's lines in the thread - his words it carried (qsay, on that question) and one thin "Norn told the controller" row
test('E1b a wake draws his thread words on their question and one thin row "Norn told the controller: ..." (cat chat, kind norn-event)', () => {
  const ev = homeEvents({ thread: [
    { ts: T(1), seg: 1, kind: 'qsay', q: 'Q-1', seq: 4, text: 'need more than 3-4 <types>' },
    { ts: T(1), seg: 1, kind: 'event', text: 'Norn told the controller: Q-1 thread: the owner wrote (#4): "need more than 3-4 <types>"', woke: true }] });
  assert.deepEqual(ev.map(e => [e.cat, e.kind]), [['chat', 'qsay'], ['chat', 'norn-event']]);
  const html = renderThread(ev, { project: 'kestrel' }), rows = html.match(/<li class="ev [^"]*"/g);
  assert.deepEqual(rows, ['<li class="ev ev-qsay"', '<li class="ev ev-norn-event ev-line"'], 'his words a plain row, the event one thin line');
  assert.match(html, /you · in the thread of <a href="#" class="id" data-rid="Q-1">Q-1<\/a>/); assert.match(html, /need more than 3-4 &lt;types&gt;/);
  assert.match(html, /<span class="line">(?:<span [^>]*>)?Norn told the controller: /);
  assert.ok(!html.includes('<types>'), 'escaped');
});

// readable-text S5: every text of the thread goes through the one renderer (prose.mjs) with the page's keys (ctx.prose), as the Inbox's do
const KEYS = { lanes: ['ci-fix', 'mail-hook'], homes: ['b'], repo: 'acme/norn' }, PCX = { project: 'p', prose: { p: KEYS }, sanitize: h => h };
const Q46 = '- The PostToolUse hook `norn mail check --inject` ran 12,379 times in 11-16..19. It printed something only 112 times.\n'
  + '- Each run costs 0.72 CPU-s and about 1 s of wall time while the agent waits. That adds up to about 3.2 h of agent wall time.\n\nSource: state/norn/notes/overhead-audit/OVERHEAD.md (RUN-b-315, DIR-b-17).';
const QQ = { type: 'question', id: 'Q-b-46', project: 'p', title: 'Mail delivery: stop starting node after every tool call?', lane: 'mail-hook', body: Q46, created: T(1),
  options: [{ key: 'a', text: 'drop the hook (RUN-b-315, engine/lib/mail.mjs)' }, { key: 'b', text: 'keep it' }], recommend: { key: 'a', why: 'cheap' } };

test('readable-text S5: home.mjs keeps no linker of its own - no inline, no RIDS; it imports the one renderer', () => {
  const src = fs.readFileSync(new URL('../engine/dash/home.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bconst inline\b|\bRIDS\b/); assert.match(src, /import \{[^}]*\brenderProse\b[^}]*\} from '\.\/prose\.mjs'/);
});

test('readable-text S5: the question card\'s body equals the inbox panel\'s rendering of it (list, code span, values); its options too', () => {
  const want = renderProse(Q46, { ...KEYS, project: 'p', sanitize: PCX.sanitize, clamp: true, key: 'p:Q-b-46' });
  assert.match(want, /<ul>[\s\S]*<code>norn mail check --inject<\/code>[\s\S]*class="pv"[\s\S]*data-rid="RUN-b-315"/);
  assert.ok(inboxPanel('needs', { items: [QQ], prose: { p: KEYS } }, { ...PCX, now: Date.parse(T(60)), projects: [] }).includes(want), 'the inbox panel draws the body so');
  const html = renderThread(homeEvents({ needs: [QQ] }), PCX);
  assert.ok(html.includes(want), 'the Controller card draws the same body');
  const titles = html.match(/<div class="otitle">[\s\S]*?<\/div>/g);
  assert.equal(titles.length, 2); assert.match(titles[0], /RUN-b-315/, 'an option\'s words as the panel draws them (cw-looks B5: one component)');
});

// readable-text R1 (LOOK: option (c) showed its backticks): an option's text is drawn through the renderer, its code a <code>; the
// option is a row with no answer button of its own (B5), so no <button> holds a link; data-text stays the plain text
test('readable-text R1: a question option with a code span renders <code>, no backtick; data-text stays the plain text', () => {
  const t = 'park it with the owner\'s reason: `norn deliverables park DLV-b-27 --why "<reason>"`; it comes back after 7 d';
  const q = { ...QQ, id: 'Q-b-48', options: [{ key: 'c', text: t }, { key: 'd', text: 'keep it' }], recommend: { key: 'c', why: 'w' } };
  const html = renderThread(homeEvents({ needs: [q] }), PCX), opt = html.match(/<div class="opt[^"]*" data-key="c"[\s\S]*?<div class="otitle">[\s\S]*?<\/div>/)[0];
  assert.match(opt, /<code>norn deliverables park DLV-b-27 --why &quot;&lt;reason&gt;&quot;<\/code>/); assert.match(opt, /<span class="pv">7.d<\/span>/);
  assert.doesNotMatch(opt.replace(/data-text="[^"]*"/, ''), /`/, 'the option holds no backtick');
  assert.ok(opt.includes(`data-text="(c) park it with the owner&#39;s reason: \`norn deliverables park DLV-b-27 --why &quot;&lt;reason&gt;&quot;\`; it comes back after 7 d"`), 'data-text = the plain text');
  for (const b of html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g)) assert.doesNotMatch(b.slice(b.indexOf('>') + 1), /<a\b|<button/, 'no button holds a link or a button');
});

// no-shim S3c (RM-38): the controller card's options read an option's key and text only, as the Inbox does (B5: they are its rows)
test('an option { k, t } renders no key on the controller card; { key, text } renders as today', () => {
  const q = { key: 'q9', ts: T(8), cat: 'needs', kind: 'question', id: 'Q-9', project: 'kestrel', title: 't', lane: 'l', options: [{ k: 'x', t: 'short door' }], recommend: { k: 'x', why: 'w' } };
  const old = renderThread([q], { project: 'kestrel' }).match(/<div class="opts"[\s\S]*<div class="qanswer">/)[0];
  for (const x of ['data-key="x"', '<b class="okey">x</b>', 'short door', 'recommended', 'opt rec']) assert.ok(!old.includes(x), `the short spelling draws no ${x}`);
  const now = renderThread([FIX.find(e => e.key === 'q1')], { project: 'kestrel' });
  assert.match(now, /<div class="opt rec" data-key="a" role="radio"[^>]*data-text="\(a\) top strip"><div class="ohead"><b class="okey">a<\/b>[\s\S]*top strip[\s\S]*recommended/); assert.match(now, /data-key="b"[\s\S]*<b class="okey">b<\/b>[\s\S]*own card/);
});

test('readable-text S5: a controller message draws its list, table and fenced code; the owner\'s message keeps its line breaks; a run\'s why carries the marks inline', () => {
  const ev = [{ key: 'c1', ts: T(1), cat: 'chat', kind: 'you', text: 'stop RUN-399\nre-queue it' },
    { key: 'c2', ts: T(2), cat: 'chat', kind: 'controller', images: [], text: 'Done:\n\n- RUN-b-705 DONE\n- `fed.mjs` meter 26.0 -> 26.3\n\n| lane | state |\n|---|---|\n| ci-fix | red |\n\n```\nnorn tests run tests/x.test.mjs\n```' },
    { key: 'r1', ts: T(3), cat: 'run', kind: 'run-end', run: 'RUN-9', outcome: 'stopped', why: 'red at tests/x.test.mjs:82 (2 !== 1); b/ci-fix owns it', images: [] }];
  const html = renderThread(ev, PCX), li = k => html.split('<li class="ev ').find(x => new RegExp(`^ev-${k}[ "]`).test(x));   // a card holds lists of its own: cut at the next card
  assert.match(li('you'), /<div class="bubble txt"><div class="prose"><p>stop <a class="rid r-run"[^>]*data-rid="RUN-399"[^>]*>RUN-399<\/a><br>re-queue it<\/p>/);
  const c = li('controller');
  assert.match(c, /<div class="msg txt"><div class="prose">/); assert.match(c, /<ul>\s*<li>/); assert.match(c, /<table>[\s\S]*<td>[\s\S]*ci-fix/); assert.match(c, /<pre class="code"><code[^>]*>norn tests run/);
  assert.match(c, /data-rid="RUN-b-705"[^>]*>RUN-b-705<\/a> <span class="chip done">DONE<\/span>/); assert.match(c, /class="pba"/);
  const w = li('run-end').match(/<span class="rnote"><span class="rout bad">stopped<\/span> ([\s\S]*)<\/span><span class="rtime">/)[1];   // cw-looks B5: on the run's one line
  assert.match(w, /^<span class="prose pinline">/); assert.match(w, /data-line="82"/); assert.match(w, /title="lane ci-fix of home b"/); assert.match(w, /<span class="pop pmono">!==<\/span>/);
});

const HOME = {
  project: 'kestrel', now: T(60), events: FIX, needs_you: 2,
  status: { running: false, busy: false, segment: 1, executor: 'claude', model: 'claude-opus-5-5', effort: 'medium', ctx: 62000, handoff_k: 110 },
  side: { now: [{ run: 'RUN-411', lane: 'meta-autonomy', state: 'running', ran_min: 38, ctx: 71000 }, { run: 'RUN-413', lane: 'meta-ledger', state: 'queued' }],
    usage: { used: 38, stop: 95 }, paused: false,
    waiting: [{ id: 'Q-17', type: 'question', title: 'Plan tab forecast', created: T(0) }],
    ruled: [{ id: 'DEC-112', text: 'autonomy R1 first' }], orders: [{ id: 'DIR-15', text: 'no merges 23-07', created: T(0) }] },
};

test('X2c home.mjs draws no page (DEC-a-903): no renderHome, no side columns; the window draws the chat head, the inbox panel the Now and Orders rows', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'home.mjs'), 'utf8');
  for (const bit of ['renderHome', 'home-l', 'home-r', 'home-c', 'chat-slot', 'chat-text', 'chat-state', 'home-filter', 'Held by this chat', 'Usage this week']) assert.ok(!src.includes(bit), `no ${bit}`);
  const text = chatHead(HOME.status).replace(/<[^>]+>/g, '');
  assert.match(text, /Claude Code · opus · medium/); assert.match(text, /62k \/ 110k/);
  assert.match(chatHead(HOME.status), /<span class="heff"> · medium<\/span>[\s\S]*<span class="hlim"> \/ 110k<\/span>/, 'effort and the hand-off limit can drop on a phone');
  const now = inboxPanel('now', HOME.side, { project: 'kestrel' }), orders = inboxPanel('orders', HOME.side, { project: 'kestrel' });
  assert.match(now, />Now<[\s\S]*RUN-411/); assert.match(orders, /data-rid="DEC-112"[\s\S]*data-rid="DIR-15"/);
});

test('X2c + X2e nav: the bar is Lanes, Runs and More - the controller and its inbox live in the window (UI redesign 2026-11-20; Lanes the landing; the same bar on desktop and phone)', () => {
  assert.ok(!TABS.some(t => t[0] === 'controller' || t[0] === 'inbox')); assert.deepEqual(BAR[0], ['lanes', 'Lanes']);
  const bar = renderBar('lanes', { project: 'kestrel', needs: 2 });
  assert.match(bar, /data-tab="lanes" aria-current="page"/); assert.doesNotMatch(bar, /need you/, 'the needs count is the window\'s bar\'s'); assert.match(bar, /data-act="more"/);
});

test('C2 /api/home on the fixture state: the thread file, runs, needs, the side columns and the chat status (no process started)', async () => {
  const f = await fixture();
  try {
    fs.mkdirSync(path.dirname(threadFile(f.pa.state)), { recursive: true });
    fs.writeFileSync(threadFile(f.pa.state), [{ ts: T(0), seg: 1, kind: 'segment', n: 1, why: 'first', executor: 'claude' }, { ts: T(0), seg: 1, kind: 'owner', text: 'hi' },
      { ts: T(1), seg: 1, kind: 'usage', ctx: 62000 }, { ts: T(1), seg: 1, kind: 'text', text: 'hello' }].map(l => JSON.stringify(l)).join('\n') + '\n');
    fs.appendFileSync(path.join(f.pa.root, 'progress.md'), `- meta ${new Date().toISOString().slice(0, 19)}Z: reviewed RUN-1; next idle\n`);
    record(f.pa.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'gen', question: 'which', choice: 'a', why: 'cheap' } });
    const r = await f.get('/api/home?project=kestrel');
    assert.equal(r.status, 200);
    const d = r.data, kinds = d.events.map(e => e.kind);
    assert.ok(kinds.includes('you') && kinds.includes('controller') && kinds.includes('question') && kinds.includes('run-end') && kinds.includes('checkin'), kinds.join());
    assert.equal(d.needs_you, d.events.filter(e => e.cat === 'needs' && e.kind !== 'approval').length); assert.equal(d.approvals, 0);   // UX review 4: the Inbox's count (terms.mjs needsYou); approvals beside it
    assert.ok(!d.events.some(e => e.kind === 'unreviewed'), 'an unreviewed run is no needs-you row (Lanes shows it)');
    assert.equal(d.status.running, false); assert.equal(d.status.ctx, 62000); assert.equal(d.status.handoff_k, 300); assert.equal(d.status.executor, 'claude');
    assert.ok(d.side.now.some(n => n.run === 'RUN-2' && n.state === 'running'));
    assert.ok(d.side.waiting.some(w => w.id === 'Q-1')); assert.ok(d.side.orders.some(o => o.text === 'keep going'));
    assert.ok(d.side.ruled.some(x => /which/.test(x.text)), 'a decision made today'); assert.equal(d.side.ruled_more, 0, 'every ruling of today is listed');
    // 124 rulings on one day, 6 rows and no word of the others
    for (let n = 0; n < 8; n++) record(f.pa.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'gen', question: `which ${n}`, choice: 'a', why: 'cheap' } });
    const later = (await f.get('/api/home?project=kestrel')).data;
    assert.deepEqual([later.side.ruled.length, later.side.ruled_more], [6, d.side.ruled.length + 8 - 6], 'the newest six, and how many more');
    assert.ok(inboxPanel('orders', later.side, { project: 'kestrel' }).includes(`>${later.side.ruled_more} more today: the Records page lists them</div>`));
    assert.equal(later.status.running, false, 'reading the home starts no chat');
    assert.equal((await f.get('/api/home?project=all')).status, 400, 'one project');
  } finally { await f.done(); }
});

// 21 December, one project: "no run is running or queued" stood in the Now view for 174 of the 386 min of a gated task, while its finished stages waited for their checks
test('/api/home: the Now view has the lane whose work is on its way to main, in its lane\'s line', async () => {
  const f = await fixture();
  try {
    const S = f.pa.state, rec = e => record(S, e, { views: false }), tip = 'a'.repeat(40), url = 'https://github.com/o/r/pull/12';
    rec({ kind: 'lane', ev: 'create', by: 'controller', data: { name: 'late' } });
    const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', model: 'opus', lane: 'late', stage: 'S4', worktree: 'wt/late' } }).id;
    rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { exit: 0, outcome: 'done', head: tip } });
    const dlv = rec({ kind: 'deliverable', ev: 'create', by: 'launcher', data: { repo: f.pa.root, branch: 'norn/late', tip, lane: 'late', run } }).id;
    rec({ kind: 'deliverable', ev: 'pr', id: dlv, by: 'launcher', data: { url, number: 12 } });
    const now = async () => (await f.get('/api/home?project=kestrel')).data.side.now, mine = rows => rows.find(n => n.run === run);
    const row = mine(await now());
    assert.deepEqual([row.lane, row.stage, row.state], ['late', 'S4', 'landing']); assert.match(row.line, new RegExp(`^${run} done \\(S4\\): PR #12\\b`));
    assert.equal((await now()).find(n => n.run === 'RUN-2').line, null, 'a running run needs no line');
    rec({ kind: 'deliverable', ev: 'merged', id: dlv, by: 'launcher', data: { how: 'pr', pr: 12, url, tip, merged_at: new Date().toISOString() } });
    assert.equal(mine(await now()), undefined, 'merged: gone from Now');
  } finally { await f.done(); }
});

test('C2 /api/file: images inside the allow-listed roots (project root, state, run worktrees and NOTES folders) only; a path outside is refused', async () => {
  const f = await fixture();
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  try {
    const inState = path.join(f.pa.state, 'shots', 'a.png'), inRoot = path.join(f.pa.root, 'b.png'), outside = path.join(f.root, 'outside', 'c.png');
    const wt = path.join(f.root, 'wt-gen'), notesDir = path.join(f.root, 'reviews');
    for (const x of [inState, inRoot, outside, path.join(wt, 'd.png'), path.join(notesDir, 'shots', 'e.png')]) { fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, png); }
    fs.writeFileSync(path.join(f.pa.root, 'secret.txt'), 'no');
    record(f.pa.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'gen', worktree: wt.replace(/\\/g, '/'), notes: path.join(notesDir, 'NOTES.md') } });
    const get = async (p, project = 'kestrel') => fetch(`${f.url}/api/file?project=${project}&path=${encodeURIComponent(p)}`);
    for (const ok of [inState, inRoot, path.join(wt, 'd.png'), path.join(notesDir, 'shots', 'e.png'), inState.replace(/\\/g, '/')]) {
      const r = await get(ok); assert.equal(r.status, 200, ok); assert.equal(r.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
    }
    const refused = async (p, code, project) => { const r = await get(p, project); assert.equal(r.status, code, p); assert.ok(!(r.headers.get('content-type') || '').startsWith('image/')); };
    await refused(outside, 403);
    await refused(path.join(f.pa.state, '..', '..', 'outside', 'c.png'), 403);   // .. out of the state dir
    await refused(f.pa.root + '-evil/b.png', 403);                              // a sibling whose name starts like the root
    await refused('outside/c.png', 400);                                        // relative
    await refused(path.join(f.pa.root, 'secret.txt'), 415);                     // inside a root, not an image
    await refused(path.join(f.pa.root, 'missing.png'), 404);
    await refused(inState, 400, 'all');
    assert.equal((await fetch(`${f.url}/api/file?project=kestrel`)).status, 400, 'no path');
  } finally { await f.done(); }
});

// pictures-view S1 (picOk): a secret place inside a served root is refused, and the words name no folder
test('S1a /api/file: a png under the root\'s local/, .git/ or an ssh folder is refused (403), the words naming no folder path', async () => {
  const f = await fixture();
  try {
    const fwd = x => x.split('\\').join('/');
    for (const x of [path.join(f.pa.root, 'local', 'a.png'), path.join(f.pa.root, '.git', 'b.png'), path.join(f.pa.root, 'keys', '.ssh', 'c.png')]) {
      fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, Buffer.from('89504e470d0a1a0a', 'hex'));
      const r = await fetch(`${f.url}/api/file?project=kestrel&path=${encodeURIComponent(x)}`), body = await r.text();
      assert.equal(r.status, 403, x);
      for (const dir of [f.root, f.pa.root, path.dirname(x)].flatMap(d => [d, fwd(d), JSON.stringify(d).slice(1, -1)])) assert.ok(!body.includes(dir), `no folder path in the words: ${body}`);
    }
  } finally { await f.done(); }
});

test('S1b /api/file: the 403 for a png outside every root names the briefs folder and the lanes\' folders; 400, 415, 404, 413 as before', async () => {
  const f = await fixture();
  try {
    const out = path.join(f.root, 'outside', 'c.png'), big = path.join(f.pa.root, 'big.png');
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, 'x'); fs.writeFileSync(f.pa.root + '/t.txt', 'x');
    fs.writeFileSync(big, ''); fs.truncateSync(big, 32 * 1024 * 1024 + 1);
    const get = p => fetch(`${f.url}/api/file?project=kestrel&path=${encodeURIComponent(p)}`);
    const r = await get(out), words = (await r.json()).error;
    assert.equal(r.status, 403); assert.match(words, /briefs folder/); assert.match(words, /lanes/);
    for (const [p, code] of [['outside/c.png', 400], [path.join(f.pa.root, 't.txt'), 415], [path.join(f.pa.root, 'gone.png'), 404], [big, 413]]) assert.equal((await get(p)).status, code, p);
  } finally { await f.done(); }
});

// pictures-view S4: a refusal names its reason by key (the page's picFailWords reads it, never the sentence); status and words as before
test('S4h /api/file: the JSON of a refusal carries why - outside, secret, missing, image - beside its status and sentence', async () => {
  const f = await fixture();
  try {
    const out = path.join(f.root, 'outside', 'c.png'), sec = path.join(f.pa.root, 'local', 's.png');
    for (const x of [out, sec]) { fs.mkdirSync(path.dirname(x), { recursive: true }); fs.writeFileSync(x, 'x'); } fs.writeFileSync(path.join(f.pa.root, 't.txt'), 'x');
    for (const [p, why, code, words] of [[out, 'outside', 403, /briefs folder/], [sec, 'secret', 403, /never shown/], [path.join(f.pa.root, 'gone.png'), 'missing', 404, /^File not found$/], [path.join(f.pa.root, 't.txt'), 'image', 415, /^Only images/]]) {
      const r = await fetch(`${f.url}/api/file?project=kestrel&path=${encodeURIComponent(p)}`), b = await r.json();
      assert.equal(r.status, code, why); assert.equal(b.why, why); assert.match(b.error, words, why);
    }
  } finally { await f.done(); }
});

// ---------- the phone width (SPEC row: scrollWidth == width at 390) ----------

// CI-RED-44384DB (windows): this test drove its own CDP socket with unbounded waits (the load event, the ready poll, every reply), so a
// stalled step ran into the 120 s test timeout without a word and the finally (browser + server close) never ran - the file hung to
// the 600 s cap. The shared openPage: every wait bounded, a timeout fails naming the page's state, pg.close in the finally.
import { openPage, skipWhy } from './helpers/cdp.mjs';
test('X2c a boot on any page paints the window with the conversation: ?tab=controller opens Lanes and the window (docked on a desktop, the bar above the page bar at 390 x 844, both grounds, no sideways scroll)', {
  skip: skipWhy, timeout: 120000 }, async () => {
  const f = await fixture(), pg = await openPage([1440, 900]);
  try {
    fs.mkdirSync(path.dirname(threadFile(f.pa.state)), { recursive: true });
    const long = 'x'.repeat(300), cmd = 'git push --force-with-lease origin feat/dash-phone-header-and-a-very-long-branch-name-that-does-not-break';
    // readable-text S5: a fenced code block of 200 characters a line wraps inside the message
    const fence = '```\n' + `${'y'.repeat(200)}\n${'z'.repeat(199)};\n` + '```';
    fs.writeFileSync(threadFile(f.pa.state), [{ ts: T(0), seg: 1, kind: 'owner', text: `look at ${long}` }, { ts: T(1), seg: 1, kind: 'text', text: `run \`${cmd}\` ${long} C:/nowhere/a-very-long-shot-name-for-the-phone-test.png` },
      { ts: T(2), seg: 1, kind: 'text', text: `the run:\n\n${fence}` }]
      .map(l => JSON.stringify(l)).join('\n') + '\n');
    const READ = `({ error: document.querySelector('#error')?.textContent || null, sw: document.documentElement.scrollWidth, w: innerWidth, mode: document.querySelector('#cwin')?.dataset.mode,
      shown: !!document.querySelector('#cwin') && !document.querySelector('#cwin').hidden, ev: document.querySelectorAll('#cwin #thread .ev').length, bar: getComputedStyle(document.querySelector('#tabs')).position,
      ids: [...document.querySelectorAll('#tabs > a, #tabs > button')].map(x => x.id).join(','), above: (document.querySelector('#cwin .cw-bar')?.getBoundingClientRect().bottom ?? 1e9) <= document.querySelector('#tabs').getBoundingClientRect().top })`;
    const measure = async (w, h, ground, mobile) => {
      await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await pg.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: ground }] });
      const ready = await pg.go(`${f.url}/?project=kestrel&tab=controller&theme=${ground}`);   // no page of that id: the router's unknown-tab rule
      await pg.until(`document.querySelectorAll('#cwin #thread .ev').length >= 3`, 30000).catch(() => null);
      return { ready, ...await pg.ev(READ) };
    };
    const d = await measure(1440, 900, 'dark', false);
    assert.equal(d.ready, 'lanes', `?tab=controller opens Lanes (${JSON.stringify(d)})`); assert.ok(d.shown, 'and the window'); assert.equal(d.mode, 'docked', `the first open on a desktop is docked (Q-a-150): ${JSON.stringify(d)}`);
    assert.ok(d.ev >= 3, `the conversation's rows in the window (${JSON.stringify(d)})`); assert.ok(d.sw <= d.w, `no sideways scroll at 1440: ${JSON.stringify(d)}`); assert.equal(d.bar, 'static', 'the page bar under the header');
    for (const ground of ['dark', 'light']) {
      const m = await measure(390, 844, ground, true);
      assert.equal(m.ready, 'lanes', `${ground}: Lanes (${JSON.stringify(m)})`); assert.ok(m.ev >= 3, `${ground}: the conversation's rows in the window (${JSON.stringify(m)})`);
      assert.equal(m.ids, 'tab-lanes,tab-runs,tab-more', `${ground}: the phone bar`); assert.equal(m.bar, 'fixed', 'the page bar at the bottom');
      assert.equal(m.sw, m.w, `${ground}: no sideways scroll at 390 (${JSON.stringify(m)})`); assert.equal(m.w, 390);
      if (m.mode === 'minimized') assert.ok(m.above, `${ground}: the window's bar above the page bar (${JSON.stringify(m)})`);
      await pg.ev(`document.querySelector('#cwin').dataset.mode === 'minimized' ? (document.querySelector('#cwin .cw-bar').click(), true) : true`);
      const o = await pg.ev(READ); assert.equal(o.mode, 'sheet', `${ground}: open on a phone it is the sheet`); assert.equal(o.sw, o.w, `${ground}: the open sheet does not scroll sideways (${JSON.stringify(o)})`);
      await pg.ev(`document.querySelector('#cwin [data-cw=minimized]').click(), true`);
    }
  } finally { await pg.close(); await f.done(); }
});

// X2b (X2-PLAN 3, RM-a-104): the chat's head - picker, context bar, raw-shell note, cost line, foot line - is ONE function, chatHead; the
// controller window draws it under its "..." (cwindow.mjs): no second copy of the markup. X2c: the window is its one caller, so its selects
// have one name (pick-model, pick-effort)
test('X2b one picker markup: the window\'s head is chatHead', () => {
  const st = { ...HOME.status, choices: { models: ['claude-opus-5-5', 'claude-sonnet-5-5'], efforts: ['low', 'medium'] }, raw_shell: 'ask', cost: { turns: 2, tokens: 4000, usd: 0.01, weekly_pct: null } };
  assert.match(chatHead(st, { pickOpen: true }), /^<div class="chead"><details class="hpick" open>/); assert.equal(chatHead(st).split('<details class="hpick"').length, 2, 'one picker');
  const head = chatHead(st);
  for (const [what, re] of [['the picker', /<details class="hpick"[\s\S]*<select id="pick-model"[\s\S]*data-act="chat-pick"/], ['the context bar', /class="hctx"/], ['the raw-shell note', /class="hnote link" data-act="open-setting" data-setting="chat_raw_shell"/],
    ['the cost line', /class="hcost[^"]*"[^>]*>chat today 4\.0k tokens · 2 turns/], ['the foot line', /class="hfoot[^"]*">An instruction becomes a DIRECTIVE/]]) assert.match(head, re, what);
  const src = f => fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', f), 'utf8');
  assert.equal(src('home.mjs').split('<details class="hpick"').length, 2, 'home.mjs writes the picker once (in chatHead)'); assert.match(src('home.mjs'), /export function chatHead\(st = \{\}, ctx = \{\}\)/);
  assert.match(src('cwindow.mjs'), /import \{[^}]*\bchatHead\b[^}]*\} from '\.\/home\.mjs'/, 'the window imports it');
  for (const bit of ['<details', 'class="hctx', 'class="hcost', 'class="hfoot', 'class="hnote', '<select']) assert.ok(!src('cwindow.mjs').includes(bit), `no ${bit} markup of the window's own`);
});

// cw-looks B4 (LOOK F12, F18, F25): the refused send's one act is a Retry with its icon; the "/" menu is one plain list (a listbox: a
// command, its description on a second line, the first row active, the active one by number); the chat head's raw-shell note is a link
// with the shield, and the picker's three buttons carry their icons
test('B4 the refused row\'s Retry, the "/" list, the head\'s note and the picker\'s buttons', () => {
  const row = sendingRow('queue it', { msg: 'no chat harness', stale: false });
  assert.ok(row.includes(`<button class="ghost retry" data-act="chat-retry">${icon('retry')}Retry</button>`), `Retry: the retry icon and its word: ${row}`);
  const st = { norn_commands: { model: 'the chat model', help: 'what each command does' }, commands: ['context'] }, menu = slashMenu('/', st);
  assert.equal(menu.split('role="listbox"').length, 2, 'one list'); assert.doesNotMatch(menu, /<li>/, 'a row is no box of its own: each li is presentation');
  const opts = [...menu.matchAll(/<li role="none"><button type="button" role="option" id="(slash-o\d)" aria-selected="(true|false)" data-act="slash" data-slash="([^"]+)"><b>[^<]+<\/b><span class="sdesc">([^<]*)<\/span><\/button><\/li>/g)].map(m => [m[1], m[2], m[3], m[4]]);
  assert.deepEqual(opts, [['slash-o0', 'true', '/model', 'the chat model'], ['slash-o1', 'false', '/help', 'what each command does'], ['slash-o2', 'false', '/context', 'this session · passed to the CLI']], menu);
  assert.match(slashMenu('/', st, 2), /id="slash-o2" aria-selected="true"/, 'the active row by number'); assert.match(slashMenu('/', st, -1), /id="slash-o2" aria-selected="true"/, 'up from the first: the last');
  let none; assert.doesNotThrow(() => { none = slashMenu('/', null); }, 'no state yet (the window before its first feed): no TypeError');
  assert.doesNotMatch(none, /role="option"/); assert.match(none, /listed once the chat has started/, 'it says what it cannot list yet');
  const head = chatHead({ executor: 'claude', model: 'claude-opus-5-5', effort: 'medium', choices: { models: ['claude-opus-5-5'], efforts: ['medium'] }, pick: { model: 'claude-opus-5-5', effort: 'medium' }, defaults: {} });
  assert.match(head, /<button type="button" class="hnote link" data-act="open-setting" data-setting="chat_raw_shell" title="[^"]*">/, 'the note: a link'); assert.ok(head.includes(`${icon('shield', 14)}Norn tools only`), 'with the shield');
  for (const [act, ic, w] of [['chat-pick', 'tick', 'Use from the next turn'], ['chat-default', 'pin', 'Make this the default'], ['open-setting" data-setting="chat_raw_shell', 'gear', 'open that setting']])
    assert.ok(head.includes(`data-act="${act}">${icon(ic)}${w}</button>`), `${w}: the ${ic} icon`);
  assert.equal(head.split('class="primary"').length, 2, 'Use from the next turn is the head\'s one primary');
  assert.match(head, /<div class="small hshell">[^<]*<\/div><div class="acts"><button type="button" class="ghost" data-act="open-setting"/, 'B6: "open that setting" on its own row under the paragraph, not hung at its end');
  const base = fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', 'css', 'base.css'), 'utf8');
  assert.match(base, /\.hnote\{[^}]*border:0/, 'no box round the note'); assert.match(base, /\.hfoot\{[^}]*white-space:normal/, 'the last sentence wraps, never cut');
});

// cw-looks B5 (RM-b-99, LOOK F9 F10 F26, owner choice 9): the thread's rows. A run or merge row is ONE quiet line - its icon, its id (the
// run's, the merged deliverable's), the worker, lane and stage, the time at the right end - in "everything" and under "runs" alike (no second look); a question draws the
// inbox card's option rows (one function) and its one Answer; only a row that needs the owner keeps a band
const rowOf = (html, key) => html.match(new RegExp(`<li class="ev [^"]*"[^>]*data-key="${key}">[\\s\\S]*?</li>`))?.[0] ?? '';
const dashSrc = f => fs.readFileSync(path.join(import.meta.dirname, '..', 'engine', 'dash', f), 'utf8');
test('B5 a run or merge row is ONE line: its icon, the id, the worker and lane, the time at the right end; no pixel tag, the same under "runs"', () => {
  const ev = [...FIX.filter(e => e.cat === 'run' || e.cat === 'merge'), { key: 'r3', ts: T(7.2), cat: 'run', kind: 'run-end', run: 'RUN-413', lane: 'meta-ledger', outcome: 'done', why: null, images: [] },
    { key: 'r4', ts: T(7.5), cat: 'run', kind: 'run-start', run: 'RUN-421', lane: 'mq', stage: 'MERGE', dwarf: 'D1' },
    { key: 'r5', ts: T(7.6), cat: 'run', kind: 'run-end', run: 'RUN-421', lane: 'mq', stage: 'MERGE', outcome: 'done', why: null, pr: 41, images: [] }];
  const at = k => fmtTime(ev.find(e => e.key === k).ts), cx = f => ({ project: 'kestrel', filter: f, dwarves: { D1: { id: 'D1', name: 'Vondrak Torchgrip' } } });
  const all = renderThread(ev, cx('all'));
  // B6 (controller's look at B5): a started run's mark is the filled dot of the head's state in the running colour (play read as a disclosure arrow)
  for (const [k, ic] of [['r1', 'dot'], ['r2', 'stop'], ['r3', 'done'], ['m1', 'merge'], ['r4', 'dot'], ['r5', 'done']]) {
    const row = rowOf(all, k), lead = /<div class="runline" title="([^"]+)">/.exec(row), first = ic === 'dot' ? '<i class="rdot" aria-hidden="true"></i>' : icon(ic, 12);
    assert.equal(row.split('class="runline"').length, 2, `${k}: one line ${row}`);
    assert.ok(lead && row.slice(lead.index + lead[0].length).startsWith(first), `${k}: the ${ic} mark first ${row}`);
    assert.match(row, new RegExp(`<span class="rtime">${at(k)}</span></div>`), `${k}: the time at the right end of the line`);
    assert.doesNotMatch(row, /class="tag|<div class="txt|ev-card/, `${k}: no pixel tag, no second line, no card`);
    const cat = ev.find(e => e.key === k).cat;
    assert.equal(row, rowOf(renderThread(ev, cx(cat)), k), `${k}: the "${cat}s" filter shows the same line`);
  }
  assert.match(rowOf(all, 'r1'), /data-rid="RUN-413"[\s\S]*<b>meta-ledger<\/b>/); assert.doesNotMatch(rowOf(all, 'r1'), /<svg/, 'no play triangle before a row that opens nothing');
  // B6: a cut line keeps its whole words in its title (hover); on a phone the note wraps instead of being cut
  assert.match(rowOf(all, 'r1'), /class="runline" title="RUN-413 · meta-ledger · R2 · claude · opus · high · [^"]+"/, 'the started run\'s whole words');
  assert.match(rowOf(all, 'r2'), /class="runline" title="[^"]*stopped [^"]*stalled[^"]*"/, 'the end\'s outcome and why, whole'); assert.match(rowOf(all, 'r4'), /Vondrak Torchgrip/, 'the worker');
  assert.match(rowOf(all, 'r2'), /<span class="rnote"><span class="rout bad">stopped<\/span> [^]*stalled [^]*40.min/, 'an end says its outcome and why on the line');
  // the merge names its deliverable (the drawer), its lane, the stages that reached main and the PR; the MERGE run says what it did
  assert.match(rowOf(all, 'm1'), /<a href="#" class="id" data-dlv="DLV-9" data-project="kestrel">DLV-9<\/a> <b>meta-ledger<\/b> · R1, R2<span class="rnote"><span class="rout ok">merged<\/span>[^]* as [^]*PR #41/);
  assert.match(rowOf(all, 'm1'), /title="DLV-9 · meta-ledger · R1, R2 · merged as PR #41 · [^"]+"/); assert.doesNotMatch(rowOf(all, 'm1'), /data-rid/);
  assert.match(rowOf(all, 'r5'), / · MERGE<span class="rnote"><span class="rout ok">done<\/span>[^]*>opened [^]*PR #41/); assert.match(rowOf(all, 'r5'), /title="RUN-421 · mq · MERGE · done opened PR #41 · /);
  const css = dashSrc('css/base.css');
  assert.match(css, /\.ev-runline\{[^}]*\}/); assert.match(css, /\.runline\{[^}]*white-space:nowrap/); assert.match(css, /\.runline \.rnote\{[^}]*text-overflow:ellipsis/);
  assert.match(css, /\.runline \.rdot\{[^}]*background:var\(--accent\);box-shadow:0 0 0 2px var\(--accent-bg\)/, 'B7: the dot is the window head\'s busy mark');
  assert.match(css, /\.runline \.rnote\{[^}]*min-width:4\.5em/, 'how the run ended keeps its room in a narrow window'); assert.match(css, /\.runline>\.aname\{flex-shrink:9999;min-width:18px\}/, 'the worker\'s name gives way before the lane\'s');
  // a path in the note: its box is at most the line less 3em, so beside a long stage name it had no width and its name broke after every letter
  assert.match(css, /@media \(min-width:701px\)\{\.runline \.ppath \.pp\{max-width:none\}\.runline \.ppath :is\(\.pw,\.ps\)\{white-space:inherit\}\}/, 'a path in the note stays in the one line and is cut with it');
  assert.match(css.slice(css.lastIndexOf('@media (max-width:700px)')), /\.runline \.rnote\{flex-basis:\d+em;[^}]*white-space:normal/, 'a phone wraps the note, on a line of its own when little room is left beside the names');
  assert.doesNotMatch(css, /data-cat=run\]|data-cat=merge\]|\.chatview \.tag-run|\.chatview \.tag-merge/, 'no card look of a run row is kept');
  assert.match(css, /\.ev-card\[data-cat=needs\]\{border-left-color:var\(--bad\)\}/, 'what needs the owner keeps its band');
});

test('B5 a question in the thread draws the panel card\'s option rows (one function) and ONE Answer; "answer in your words" with the pencil, "open" with go', () => {
  const html = renderThread(homeEvents({ needs: [QQ] }), PCX), panel = inboxPanel('needs', { items: [QQ], prose: { p: KEYS } }, { ...PCX, now: Date.parse(T(60)), projects: [] });
  const px = { ...KEYS, project: 'p', sanitize: PCX.sanitize }, opts = qOpts(QQ, px, true);
  assert.match(opts, /role="radiogroup"[^]*role="radio"[^]*<b class="okey">a<\/b>[^]*recommended/); assert.ok(opts.includes(icon('star', 12)), 'the star');
  assert.ok(html.includes(opts), 'the thread draws the option rows'); assert.ok(panel.includes(opts), 'the panel draws the same');
  assert.ok(html.includes(answerBtn(QQ)) && panel.includes(answerBtn(QQ)), 'one Answer, the same act in both places');
  assert.equal(html.split('data-act="answer"').length, 2, 'ONE Answer'); assert.doesNotMatch(html, /data-choice=/, 'no word buttons');
  assert.match(html, /<div class="q tq">[^]*role="radiogroup"[^]*<div class="qanswer">/, 'the page\'s pick finds the options and the Answer in one .q');
  assert.ok(html.includes(`<button class="ghost" data-act="cw-panel" data-id="Q-b-46">${icon('pencil', 14)}answer in your words</button>`));
  const other = renderThread([{ key: 'h', ts: T(1), cat: 'needs', kind: 'hold', title: 'held' }, { ...FIX.find(e => e.key === 'q1'), key: 'q2', resolved: true, closing: { who: 'controller', text: 'ok', seq: 3 } }], { project: 'kestrel' });
  assert.equal(other.split(`${icon('go', 14)}open</button>`).length, 3, '"open" with go');
  assert.doesNotMatch(dashSrc('pages/inbox.mjs'), /function optCard|const optPics|class="primary" data-act="answer"/, 'the panel keeps no copy');
});

test('B5 a path chip\'s copy button holds the copy icon, 24 x 24 at least, "Copy the path" as its title and label', () => {
  const html = renderThread([{ key: 'c', ts: T(1), cat: 'chat', kind: 'controller', text: 'see engine/dash/home.mjs', images: [] }], PCX);
  assert.ok(html.includes(`title="Copy the path" aria-label="Copy the path">${icon('copy')}</button>`), html);
  assert.match(dashSrc('css/base.css'), /\.pcopy\{[^}]*min-width:24px;min-height:24px/);
});

// pictures-view S2: every picture of the conversation is drawn by the one strip (pics.mjs picStrip)
const strips = h => (h.match(/<div class="pics">/g) || []).length;
test('S2g the chat\'s question row draws its body\'s strip after the .txt; a thread message\'s pics ride its qRows row and are drawn', () => {
  const pics = { shown: ['C:/k/shots/q.png'], out: [{ name: 'x.png', why: 'missing' }] };
  const q = { key: 'q9', ts: T(1), cat: 'needs', kind: 'question', id: 'Q-9', project: 'kestrel', title: 'which?', body: 'see C:/k/shots/q.png', pics, options: [],
    thread: [{ seq: 4, ts: T(2), ev: 'reply', who: 'checkin', text: 'like C:/k/shots/t.png', pics: { shown: ['C:/k/shots/t.png'], out: [] } }, { seq: 5, ts: T(3), ev: 'say', who: 'owner', text: 'ok' }] };
  const h = threadRow(q, { project: 'kestrel' }), t = h.indexOf('<div class="txt">'), s = h.indexOf('<div class="pics">');
  assert.ok(t >= 0 && s > t && !h.slice(t, s).includes('class="q tq"'), 'the strip after the body, before the options'); assert.match(h, /q\.png/); assert.ok(h.includes(`not shown: ${PIC_WHY.missing}`));
  const [r, plain] = qRows(q);
  assert.deepEqual(r.pics, q.thread[0].pics); assert.ok(!('images' in r) && !('images' in plain) && !('pics' in plain), JSON.stringify([r, plain]));
  const rh = threadRow(r, { project: 'kestrel' }); assert.equal(strips(rh), 1); assert.match(rh, /<\/div><div class="pics"><figure class="pic"><button [^>]*><img src="\/api\/file\?[^"]*t\.png"/);
});

test('S2h a controller line, a run\'s end line, a check-in\'s expand and a norn_show line each draw the strip, a tap opens the viewer', () => {
  const ev = [FIX[3], { ...FIX[5], key: 'r9', images: [SHOT] }, { key: 's1', ts: T(11), cat: 'chat', kind: 'show', path: SHOT, caption: 'look', images: [SHOT] }];
  for (const e of ev) { const h = threadRow(e, { project: 'kestrel' }); assert.equal(strips(h), 1, e.kind); assert.match(h, /<figure class="pic"><button type="button" class="picopen" [^>]*><img src="\/api\/file\?/, e.kind); }
  const ck = checkinBody([{ headline: 'see', subs: [], images: [SHOT] }], { project: 'kestrel' }, 'row:k1');
  assert.equal(strips(ck), 1); assert.match(ck, /<figure class="pic"><button [^>]*data-group="row:k1"[^>]*><img src="\/api\/file\?/);
});

test('S2i no file under engine/dash keeps the old strips: shots(, optPics(, class="shots / "shot", a .shot rule', () => {
  const dash = path.join(import.meta.dirname, '..', 'engine', 'dash'), files = fs.readdirSync(dash, { recursive: true }).filter(x => /\.(mjs|css|html)$/.test(x));
  for (const x of files) { const s = fs.readFileSync(path.join(dash, x), 'utf8');
    for (const re of [/class="shots/, /class="shot"/, /\bshots\(/, /\boptPics\(/]) assert.ok(!re.test(s), `${x}: ${re}`);
    if (x.endsWith('.css')) assert.ok(!/\.shots?\b/.test(s), `${x}: a .shot rule`); }
});

// pictures-view S3 (RM-b-112): a tap on a picture opens the viewer (picview.mjs) on its group - the pictures it steps through. The chat names
// it: a question card cq:<id>, a line row:<its key>, so two lines never share a group
const groups = h => [...h.matchAll(/class="picopen" data-act="pic-open" data-pic="[^"]*" data-group="([^"]*)"/g)].map(m => m[1]);
test('S3k the chat: a question card\'s pictures carry cq:<id>, a line\'s row:<its key>; two lines never share a group', () => {
  const P = n => ({ shown: [`C:/k/shots/${n}.png`], out: [] });
  const q = { key: 'q9', ts: T(1), cat: 'needs', kind: 'question', id: 'Q-9', project: 'kestrel', title: 'which?', body: 'see', pics: P('b'), options: [{ key: 'a', text: 'soft', pics: P('o') }, { key: 'b', text: 'hard' }] };
  assert.deepEqual(groups(threadRow(q, { project: 'kestrel' })), ['cq:Q-9', 'cq:Q-9'], 'the body\'s and the option\'s');
  const lines = [{ ...FIX[3], key: 'c3' }, { ...FIX[3], key: 'c8' }, { key: 'q:Q-9:4', ts: T(2), cat: 'chat', kind: 'qsay', q: 'Q-9', text: 'and', pics: P('s') }, { key: 's1', ts: T(11), cat: 'chat', kind: 'show', path: SHOT, images: [SHOT] }];
  assert.deepEqual(lines.map(e => groups(threadRow(e, { project: 'kestrel' }))), [['row:c3'], ['row:c8'], ['row:q:Q-9:4'], ['row:s1']]);
});

test('S3l no picture leaves the page: no new-tab link beside a picture but the viewer\'s own, no link option left; the viewer is served', () => {
  const dash = path.join(import.meta.dirname, '..', 'engine', 'dash'), files = fs.readdirSync(dash, { recursive: true }).filter(x => /\.(mjs|html)$/.test(x) && !x.includes('vendor'));
  for (const x of files) { const s = fs.readFileSync(path.join(dash, x), 'utf8');
    assert.ok(!s.includes('Open full size'), `${x}: the old new-tab link`); assert.ok(!/picStrip\([^\n]*\blink:/.test(s), `${x}: a link option in a picStrip call`); }
  assert.ok(!dashSrc('pics.mjs').includes('target='), 'the strip opens no tab'); assert.ok(dashSrc('picview.mjs').includes('target="_blank"'), 'the viewer\'s link is the one');
  assert.ok(SERVED.root.includes('picview.mjs'), 'served to the page');
});

test('S4j no rule masks the page behind the viewer; a figure is as wide as its picture (the long name wraps)', () => {
  const css = dashSrc('css/base.css');   // the viewer's wheel and keys keep the page still (picview.mjs): no mask on html, no gutter (ui.test.mjs)
  assert.doesNotMatch(css, /html:has\(#picview/, 'no rule on html'); assert.doesNotMatch(css, /scrollbar-gutter/, 'no gutter');
  assert.match(css, /\.pic figcaption\{[^}]*contain:inline-size/, 'the caption sets no width'); assert.doesNotMatch(css, /\.pic\{[^}]*min-content/, 'no min-content: the img\'s max-width:100% would count 0');
});
