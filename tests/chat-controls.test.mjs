// META-CHAT-CONTROLS R1 (owner DIR-58): the Home chat - a filter that holds across live updates and an empty view that says so;
// a model / effort picker and Claude-Code-like slash commands in the chat box; the raw-shell line in plain words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { record } from '../engine/lib/records.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { openPage, skipWhy } from './helpers/cdp.mjs';

// CI 44335427788 (ubuntu, HANG RED): openPage threw (no DevTools port in 30 s) before the try, so the server made before it
// stayed open and held the file to the 600 s cap. openPage runs inside the try; the finally closes what was made.
test('R1 the browser: a filter of the controller window stays pressed and applied across a live re-render', { skip: skipWhy, timeout: 120000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    await pg.until('!!document.querySelector("#cwin [data-cwf=talk]")');
    await pg.ev('document.querySelector("#cwin [data-cwf=talk]").click()');
    const pressed = 'document.querySelector("#cwin [data-cwf][aria-pressed=true]")?.dataset.cwf';
    assert.equal(await pg.ev(pressed), 'talk', 'pressed after the click');
    // X2c: the live re-render is the window's own (its feed read again on the record, chatview setSide), not the page's: Lanes reads the
    // same after a record and its paint is skipped. A new question adds a needs-you row, which the pressed filter must hide
    const q = record(f.pa.state, { kind: 'question', ev: 'create', by: 'checkin', data: { title: 'a live change', lane: 'gen', options: [{ key: 'a', text: 'yes' }, { key: 'b', text: 'no' }] } }).id;
    const row = `document.querySelector('#cwin #thread li[data-key="n${q}"]')`;
    assert.ok(await pg.until(`!!${row}`, 30000), 'the window re-rendered live: the row of the question came');
    assert.equal(await pg.ev(pressed), 'talk', 'still pressed after the live re-render');
    assert.equal(await pg.ev(`${row}.hidden`), true, 'and applied: the new needs-you row is hidden under "you + controller"');
  } finally { await pg?.close(); await f.done(); }
});

// ---------- the chat engine: the picker (a pick line) and the slash commands (engine/lib/chat.mjs) ----------
import fs from 'node:fs';
import path from 'node:path';
import { createChat, readThread, chatPick, chatCommands, NORN_COMMANDS } from '../engine/lib/chat.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const CHOICES = { models: ['fake-m', 'fake-s'], efforts: ['low', 'medium', 'high'], alias: { s: 'fake-s' } };
const proj = () => { const state = mkTmp('meta-chatc-', 'p'), root = path.join(path.dirname(path.dirname(state)), 'root'); fs.mkdirSync(root, { recursive: true }); return { name: 'p', state, root }; };
const fakeChat = (p, o = {}) => createChat({ project: p, executor: 'fake', model: 'fake-m', effort: 'high', idleMs: 60000, choices: CHOICES, ...o });
const next = (chat, pred, ms = 15000) => new Promise((res, rej) => {
  const t = setTimeout(() => { off(); rej(new Error('timeout waiting for a chat event')); }, ms);
  const off = chat.subscribe(l => { if (pred(l)) { clearTimeout(t); off(); res(l); } });
});
const turnEnd = chat => next(chat, l => l.kind === 'turn');
const lines = p => readThread(p.state).items;
const said = p => lines(p).filter(l => l.kind === 'norn').map(l => l.text);

test('R1 /model and /effort: a pick line, the next turn runs with it (same session, resumed), status shows pick + Settings default; default clears it', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    let t = turnEnd(chat); chat.send('hello'); await t;
    const r = chat.send('/model s');
    assert.equal(r.command, 'model'); assert.equal(r.sent, false, 'a Norn command is never sent to the model');
    chat.send('/effort low');
    assert.deepEqual(chatPick(lines(p)), { executor: null, model: 'fake-s', effort: 'low' });
    const st = chat.status();
    assert.equal(st.model, 'fake-s'); assert.equal(st.effort, 'low'); assert.deepEqual(st.defaults, { model: 'fake-m', effort: 'high' }); assert.deepEqual(st.pick, { executor: null, model: 'fake-s', effort: 'low' });
    t = turnEnd(chat); chat.send('again'); await t;
    const starts = lines(p).filter(l => l.kind === 'start');
    assert.equal(starts.length, 2, 'the idle process started with the old model is replaced'); assert.equal(starts[1].model, 'fake-s'); assert.equal(starts[1].effort, 'low'); assert.equal(starts[1].resume, true, 'same session');
    assert.equal(lines(p).filter(l => l.kind === 'segment').length, 1, 'the CLI resumes a session under another model: no new segment');
    assert.ok(lines(p).filter(l => l.kind === 'text').at(-1).text.includes('turn 2'), 'the conversation goes on');
    chat.send('/model default'); chat.send('/effort default');
    assert.equal(chatPick(lines(p)), null); assert.equal(chat.status().model, 'fake-m');
    chat.send('/model nope');
    assert.match(said(p).at(-1), /nope is not a model of this chat.*fake-m.*fake-s/);
    chat.send('/model');
    assert.match(said(p).at(-1), /model in use: fake-m \(the Settings default\)/);
    assert.ok(lines(p).filter(l => l.kind === 'owner').every(l => l.text.startsWith('/') ? l.cmd : true), 'a typed command is an owner line marked cmd');
  } finally { await chat.close(); }
});

test('a message folded into a running turn (one result for two sends) does not stall the chat: a Settings change still restarts it and the next message is answered', async () => {
  let shell = 'off';
  const p = proj(), chat = await fakeChat(p, { config: () => ({ rawShell: shell }) });
  try {
    const tool = next(chat, l => l.kind === 'tool'); let t = turnEnd(chat); chat.send('!slowtool 300'); await tool; chat.send('steer');   // W3: taken at the tool step
    assert.equal(chat.status().busy, true); assert.ok(Number.isFinite(chat.status().since), 'the state line has its clock');
    shell = 'on';   // the owner turns on raw shell mid-turn: it applies once the turn (and the folded message) is done
    await t;
    assert.equal(chat.status().busy, false, 'the folded message is owed nothing at the result');
    const r = chat.send('go on');
    assert.equal(r.queued, true, 'held in Norn until the restart'); assert.equal(chat.status().queued, 1);
    const end = await next(chat, l => l.kind === 'turn');
    assert.ok(end.ok);
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard go on/);
    assert.equal(lines(p).filter(l => l.kind === 'stop' && l.why === 'settings').length, 1, 'restarted once for the new setting');
  } finally { await chat.close(); }
});

test('R1 /clear = a new segment (fresh session, the records stay); /compact = the Norn hand-off; /cost and /help answer from Norn without a model turn', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    let t = turnEnd(chat); chat.send('hello'); await t;
    const done = next(chat, l => l.kind === 'handoff' && l.phase === 'done');
    chat.send('/compact');
    await done;
    assert.equal(lines(p).filter(l => l.kind === 'segment').at(-1).why, 'handoff', '/compact hands off to a new segment');
    t = turnEnd(chat); chat.send('after'); await t;
    const segs = () => lines(p).filter(l => l.kind === 'segment');
    const n = segs().length, c = next(chat, l => l.kind === 'segment');
    chat.send('/clear');
    await c;
    assert.equal(segs().length, n + 1); assert.equal(segs().at(-1).why, 'clear'); assert.notEqual(segs().at(-1).session_id, segs().at(-2).session_id);
    t = turnEnd(chat); chat.send('fresh'); await t;
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /heard fresh \(turn 1; first: fresh\)/, 'a cleared chat starts a fresh conversation');
    const turns = lines(p).filter(l => l.kind === 'turn').length;
    chat.send('/cost'); chat.send('/usage'); chat.send('/help');
    assert.equal(lines(p).filter(l => l.kind === 'turn').length, turns, 'no model turn for /cost /usage /help');
    assert.match(said(p).at(-3), /chat today: \d+(\.\d)?k tokens · \d+ turns/); assert.equal(said(p).at(-2), said(p).at(-3));
    assert.match(said(p).at(-3), /workers and check-ins: the Spend page\.$/, 'the page that has them');
    for (const k of Object.keys(NORN_COMMANDS)) assert.ok(said(p).at(-1).includes('/' + k), `/help names /${k}`);
  } finally { await chat.close(); }
});

test('R1 pass-through: a command the session lists (its init slash_commands) goes to the CLI verbatim; one it does not is refused in plain words, never sent', async () => {
  const p = proj(), chat = await fakeChat(p);
  try {
    chat.send('/norn-ping');
    assert.match(said(p).at(-1), /not known yet.*starts/, 'before the first session Norn cannot know the commands: says so, sends nothing');
    assert.equal(lines(p).filter(l => l.kind === 'turn').length, 0);
    let t = turnEnd(chat); chat.send('hello'); await t;
    assert.ok(chatCommands(lines(p)).includes('norn-ping'), 'the session init lists its commands');
    t = turnEnd(chat); const r = chat.send('/norn-ping now'); await t;
    assert.equal(r.sent, true);
    assert.match(lines(p).filter(l => l.kind === 'text').at(-1).text, /^heard \/norn-ping now \(/, 'verbatim: no news block in front of a command');
    const turns = lines(p).filter(l => l.kind === 'turn').length;
    chat.send('/nosuch');
    assert.match(said(p).at(-1), /\/nosuch is not a command of this chat.*Not sent/);
    assert.equal(lines(p).filter(l => l.kind === 'turn').length, turns);
    chat.send('/ not a command, a path');
    assert.equal(lines(p).filter(l => l.kind === 'owner').at(-1).cmd, undefined, 'a slash followed by a space is text');
  } finally { await chat.close(); }
});

// ---------- the server: POST /api/chat/pick (this chat), POST /api/chat/default (= the Settings rows), the Home status ----------
test('R1 server: a pick shows on /api/home as in use (with the Settings default beside it); make default writes the chat_model / chat_effort rows and clears the pick', async () => {
  const f = await fixture();
  try {
    let h = (await f.get('/api/home?project=kestrel')).data.status;
    const def = h.model;
    assert.equal(h.pick, null); assert.deepEqual(h.defaults, { model: def, effort: h.effort });
    let r = await f.post('/api/chat/pick', { project: 'kestrel', model: 'claude-sonnet-5-5', effort: 'low' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h = (await f.get('/api/home?project=kestrel')).data.status;
    assert.equal(h.model, 'claude-sonnet-5-5'); assert.equal(h.effort, 'low'); assert.deepEqual(h.pick, { executor: null, model: 'claude-sonnet-5-5', effort: 'low' }); assert.equal(h.defaults.model, def);
    assert.equal((await f.post('/api/chat/pick', { project: 'kestrel', model: 'gpt-x' })).status, 400, 'a model the chat cannot run is a 400');
    // S1: a pick may name an executor - one of the chat's choices (codex-sol has no chat: refused, with the choices named)
    assert.deepEqual(h.choices.executors.map(c => c.name), ['claude']);
    r = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'codex-sol' });
    assert.equal(r.status, 400); assert.match(JSON.stringify(r.data), /codex-sol is not an executor of this chat/);
    r = await f.post('/api/chat/pick', { project: 'kestrel', executor: 'claude' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.status.pick.executor, 'claude'); assert.equal(r.data.status.model, 'claude-sonnet-5-5', 'the same executor keeps the model pick');
    r = await f.post('/api/chat/default', { project: 'kestrel' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    h = (await f.get('/api/home?project=kestrel')).data.status;
    assert.equal(h.pick, null, 'the default is the Settings row now: one source of truth');
    assert.equal(h.model, 'claude-sonnet-5-5'); assert.equal(h.effort, 'low'); assert.deepEqual(h.defaults, { model: 'claude-sonnet-5-5', effort: 'low' });
    const b = JSON.parse(fs.readFileSync(f.budgetFile, 'utf8'));
    assert.equal(b.chat_model, 'claude-sonnet-5-5', 'the Settings row is written'); assert.equal(b.chat_effort, 'low');
    r = await f.post('/api/chat/send', { project: 'kestrel', text: '/model' });
    assert.equal(r.status, 200); assert.equal(r.data.sent, false); assert.match(r.data.text, /model in use: claude-sonnet-5-5 \(the Settings default\).*opus/);
  } finally { await f.done(); }
});

// ---------- the Home renderers (engine/dash/home.mjs) ----------
import { homeEvents, renderThread, chatHead, slashMenu, shellLine } from '../engine/dash/home.mjs';
import { fmtTime } from '../engine/dash/cells.mjs';
const TS = '2026-11-14T10:00:00.000Z';
const RUNEV = [{ key: 'r1', ts: TS, cat: 'run', kind: 'run-start', run: 'RUN-1', lane: 'x' }];
test('R1 an empty filter says so: "you + controller" explains this chat (separate from a VS Code / terminal session, type below); other filters name what is missing', () => {
  const talk = renderThread(RUNEV, { filter: 'talk', project: 'norn' });
  assert.match(talk, /<li class="thread-empty[^"]*"[^>]*>/);
  assert.match(talk, /Norn's own controller chat for norn/); assert.match(talk, /separate from any Claude Code session.*VS Code.*terminal/); assert.match(talk, /type below to start/i);
  assert.match(renderThread(RUNEV, { filter: 'merge' }), /thread-empty[^>]*>No merges in the thread yet/);
  assert.doesNotMatch(renderThread(RUNEV, { filter: 'run' }), /thread-empty/, 'a filter with items shows them, no empty state');
  assert.doesNotMatch(renderThread(RUNEV, { filter: 'all' }), /thread-empty/);
});
test("R1 Norn's command answers and typed commands render in the thread; the pick line is no event", () => {
  const ev = homeEvents({ thread: [{ ts: TS, seg: 1, kind: 'owner', text: '/help', cmd: 'help' }, { ts: TS, seg: 1, kind: 'norn', text: 'Norn chat commands:\n/model - x', cmd: 'help' }, { ts: TS, seg: 1, kind: 'pick', model: 'a', effort: null }] });
  assert.deepEqual(ev.map(e => e.kind), ['you', 'norn']);
  const html = renderThread(ev, {});
  assert.match(html, /class="ev ev-norn"/); assert.ok(html.includes(`<div class="who">norn · ${fmtTime(TS)}</div>`), 'the who line: norn + the local time (cells.mjs fmtTime: a past day says its date)'); assert.match(html, /Norn chat commands:/);
});
const STATUS = { executor: 'claude', first: 'claude', model: 'claude-sonnet-5-5', effort: 'low', pick: { model: 'claude-sonnet-5-5', effort: 'low' }, defaults: { model: 'claude-opus-5-5', effort: 'medium' },
  choices: { models: ['claude-opus-5-5', 'claude-sonnet-5-5'], efforts: ['low', 'medium', 'high', 'xhigh'], executors: [{ name: 'claude', label: 'Claude Code', ok: true, models: ['claude-opus-5-5', 'claude-sonnet-5-5'], model: 'claude-opus-5-5' },
    { name: 'other', label: 'other', ok: false, why: 'its key variable NORN_TEST_KEY is not set', models: ['other-model'], model: 'other-model' }, { name: 'third', label: 'third', ok: true, models: ['third-model'], model: 'third-model' }] }, raw_shell: 'off', commands: ['clear', 'norn-ping'],
  norn_commands: { model: 'the chat model', help: 'this list' } };
test('R1 the picker on the chat bar: what is in use vs the Settings default, model + effort selects, apply, make default; the shell line in plain words opens its Settings row', () => {
  const html = chatHead(STATUS);
  assert.match(html, /<details class="hpick"/);
  assert.match(html, /<summary[^>]*>[\s\S]*Claude Code · sonnet[\s\S]*low/);
  // S1: the executor select in front of the model select; a choice that cannot take the seat is disabled, its reason the title
  assert.match(html, /<select id="pick-executor"[\s\S]*<option value="claude" selected>Claude Code<\/option>[\s\S]*<select id="pick-model"/);
  assert.match(html, /<option value="other" disabled title="its key variable NORN_TEST_KEY is not set">other<\/option>/);
  const third = chatHead({ ...STATUS, executor: 'third', model: 'third-model', pick: { executor: 'third', model: null, effort: null } });
  assert.match(third, /<summary[^>]*>[\s\S]*third · third/, "the chip: a typed executor's own name");
  assert.match(third, /<select id="pick-model"><option value="third-model" selected>/, "the model select: the picked executor's models");
  assert.match(html, /<select id="pick-model"[\s\S]*<option value="claude-sonnet-5-5" selected>/); assert.match(html, /<select id="pick-effort"[\s\S]*<option value="low" selected>/);
  assert.match(html, /data-act="chat-pick"/); assert.match(html, /data-act="chat-default"(?![^>]*disabled)/, 'a pick can become the default');
  assert.match(html, /picked for this chat[\s\S]*Settings default: opus · medium/);
  assert.doesNotMatch(html, /acts through Norn verbs/, 'the old jargon line is gone');
  assert.match(html, /data-act="open-setting" data-setting="chat_raw_shell"[^>]*><svg[^]*?<\/svg>[^<]*no shell, no file edits/);
  assert.match(html, /hpick[\s\S]*cannot run shell commands or edit files[\s\S]*paired phone/, 'the picker area says it in full');
  // RM-b-106 S3: a new executor takes over from a hand-off - the picker says what goes to it (another vendor may be on the other end)
  assert.match(html, /A new model or effort keeps the conversation\. A new executor takes over from a hand-off: the open threads and the last turns go to it\. When the executor in use cannot run, the chat moves by itself to the first executor of Settings › Controller executors that can run, and goes back by itself, once, when the one it left can run again\. In the box: \/model, \/effort - and \/ for every command\./);
  assert.doesNotMatch(html, /conversation goes on under/, 'the old sentence is gone');
  assert.doesNotMatch(html, /starts a fresh session/, "S1's sentence is gone");
  const def = chatHead({ ...STATUS, pick: null, model: 'claude-opus-5-5', effort: 'medium' });
  assert.match(def, /data-act="chat-default"[^>]*disabled/); assert.match(def, /the Settings default/);
  assert.match(shellLine('ask').long, /only after you approve each one/); assert.match(shellLine('on').long, /with no tap/);
});
// RM-b-106 S4: a CLI that reports no tokens - the cost line says so (by the seat's label), the bar marks Norn's estimate; a cold seat's picker says it keeps no session
test('S4 the cost line for turns with no token count, the estimated context bar, the picker sentence of a cold seat', () => {
  const cost = c => chatHead({ ...STATUS, cost: { usd: 0, weekly_pct: null, ...c } }).replace(/<[^>]+>/g, '');
  assert.match(cost({ turns: 2, tokens: 4000, unreported: 0 }), /chat today 4\.0k tokens · 2 turns(?! ·)/, 'all with a usage: as before');
  assert.match(cost({ turns: 2, tokens: 0, unreported: 2 }), /chat today: 2 turns · tokens not reported by Claude Code/);
  assert.doesNotMatch(cost({ turns: 2, tokens: 0, unreported: 2 }), /0\.0k tokens/);
  assert.match(cost({ turns: 3, tokens: 4000, unreported: 1 }), /chat today 4\.0k tokens · 3 turns · 1 without a token count/);
  const bar = est => chatHead({ ...STATUS, ctx: 5000, ctx_est: est, handoff_k: 110 });
  assert.match(bar(true), /class="hctx"[^>]*title="[^"]*Norn estimated it[^"]*reports no tokens[^"]*">[\s\S]*~5k/);
  assert.doesNotMatch(bar(false), /~5k|Norn estimated/);
  const seats = [...STATUS.choices.executors, { name: 'cold', label: 'Cold', ok: true, style: 'cold', models: ['cold-model'], model: 'cold-model' }];
  assert.match(chatHead({ ...STATUS, executor: 'cold', model: 'cold-model', choices: { ...STATUS.choices, executors: seats } }), /Cold keeps no session: every message is a fresh run that Norn gives the last turns\./);
  assert.doesNotMatch(chatHead(STATUS), /keeps no session/);
});
// any-controller S8b: a cli entry that says its own tools are off - the picker says the seat rests on its word (the seat row's tools)
test("S8b (u) the picker sentence of a claim of off: a row with tools off says it; a stream row and a cold row do not", () => {
  const seats = [...STATUS.choices.executors, { name: 'offcli', label: 'Offcli', ok: true, style: 'turns', tools: 'off', models: ['m'], model: 'm' }, { name: 'cold', label: 'Cold', ok: true, style: 'cold', models: ['m'], model: 'm' }];
  const head = ex => chatHead({ ...STATUS, executor: ex, model: 'm', choices: { ...STATUS.choices, executors: seats } }).replace(/<[^>]+>/g, '');
  assert.ok(head('offcli').includes('Offcli says its own tools are off. Norn cannot check that: it watches the tool calls Offcli prints and ends the turn at the first one that is not a Norn tool.'), head('offcli'));
  for (const ex of ['claude', 'cold']) assert.doesNotMatch(head(ex), /says its own tools are off/, ex);
});
test('R1 the "/" menu: Norn\'s commands first (with what they do), then the session\'s own; filtered by what is typed; none past a space', () => {
  const all = slashMenu('/', STATUS);
  assert.match(all, /data-slash="\/model"[\s\S]*the chat model[\s\S]*data-slash="\/help"[\s\S]*data-slash="\/clear"[\s\S]*data-slash="\/norn-ping"/);
  assert.match(slashMenu('/no', STATUS), /norn-ping/); assert.doesNotMatch(slashMenu('/no', STATUS), /\/model/);
  assert.equal(slashMenu('/model x', STATUS), ''); assert.equal(slashMenu('hello', STATUS), '');
  assert.match(slashMenu('/', { ...STATUS, commands: null }), /listed once the chat has started/);
});

// ---------- the browser: the filter across a reload, the "/" menu, the picker, the shell line's tap ----------
test('R1 the browser: the window\'s filter survives a reload; the empty "you + controller" view; "/" opens the menu; the picker applies a model; the shell line opens its Settings row', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage();
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    await pg.until('!!document.querySelector("#cwin [data-cwf=talk]")');
    await pg.ev('document.querySelector("#cwin [data-cwf=talk]").click()');
    assert.match(await pg.until('document.querySelector("#cwin #thread .thread-empty")?.textContent'), /separate from any Claude Code session/, 'the empty chat view says what it is');
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.equal(await pg.until('document.querySelector("#cwin [data-cwf][aria-pressed=true]")?.dataset.cwf'), 'talk', 'a reload keeps the filter (kept per device with the mode)');
    // the "/" menu under the window's box. CI-49730195903: a "/" typed before the reloaded page's first feed shows only the "listed once the chat has started" line (cwindow.mjs slash() redraws it when the feed comes), so the read waits for the feed's /help row, not for any text
    await pg.ev('(() => { const t = document.querySelector("#cw-text"); t.focus(); t.value = "/"; t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    const menu = await pg.until('!document.querySelector("#cw-slash").hidden && !!document.querySelector("#cw-slash [data-slash=\'/help\']") && document.querySelector("#cw-slash").textContent');
    assert.match(menu, /\/model[\s\S]*\/effort[\s\S]*\/clear[\s\S]*\/help/);
    await pg.ev('document.querySelector("#cw-slash [data-slash=\'/effort\']").click()');
    assert.equal(await pg.ev('document.querySelector("#cw-text").value'), '/effort ');
    // the picker under the "...": open, choose sonnet, apply -> the chip says sonnet, the picker stays open across the redraw
    await pg.ev('document.querySelector("#cwin [data-cwp=more]").click()');
    await pg.until('!!document.querySelector("#cwin details.hpick")', 20000);
    await pg.ev('document.querySelector("#cwin details.hpick").open = true');
    await pg.ev('(() => { const s = document.querySelector("#pick-model"); s.value = "claude-sonnet-5-5"; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
    await pg.ev('document.querySelector("#cwin [data-act=chat-pick]").click()');
    assert.match(await pg.until('(t => t.includes("sonnet") && t)(document.querySelector("#cwin .hpick summary").textContent)', 20000), /sonnet/, 'the chip shows the picked model');
    assert.equal(await pg.ev('document.querySelector("#cwin details.hpick").open'), true, 'the picker stays open across the redraw');
    assert.equal(await pg.ev('document.querySelector("#cwin [data-act=chat-default]").disabled'), false);
    // the shell line opens the Settings row
    await pg.ev('document.querySelector("#cwin button.hnote[data-act=open-setting]").click()');
    assert.equal(await pg.until('document.body.dataset.ready === "settings" && document.body.dataset.ready'), 'settings');
    assert.equal(await pg.until('(e => e && e.offsetParent !== null)(document.querySelector("#set-chat_raw_shell"))'), true, 'the chat_raw_shell row is shown');
  } finally { await pg?.close(); await f.done(); }
});

import { adapterFor } from '../engine/lib/harness/index.mjs';
test("R1 a passed-through local command's reply (the CLI's synthetic assistant line, all-zero usage) is no context reading", () => {
  const evs = adapterFor('claude').chatEvents(JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: '## Context Usage' }],
    usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 } } }));
  assert.deepEqual(evs.map(e => e.kind), ['text'], 'text yes, a 0-token usage no (it would reset the context meter to 0k)');
  const init = adapterFor('claude').chatEvents(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's', slash_commands: ['context', 'norn-ping'] }));
  assert.deepEqual(init[0].commands, ['context', 'norn-ping']);
});

// a stalled page's timeout must say why (its step, dataset, console errors, rejections, pending fetches), never a bare undefined
import http from 'node:http';
test('R2 a stalled page: go() and until() fail naming the step, the pending fetch, the console error and the unhandled rejection', { skip: skipWhy, timeout: 60000 }, async () => {
  const html = `<!doctype html><body><script type="module">document.body.dataset.step = 'boot'; console.error('toy-boom');
    Promise.reject(new Error('toy-rejected')); document.body.dataset.step = 'fetch'; await fetch('/api/never'); document.body.dataset.ready = 'home';</script></body>`;
  const srv = http.createServer((q, r) => { if (q.url === '/api/never') return; r.writeHead(200, { 'content-type': 'text/html' }); r.end(html); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  let pg;
  try {
    pg = await openPage();
    await assert.rejects(pg.go(`http://127.0.0.1:${srv.address().port}/`, 1500), e => {
      assert.match(e.message, /body\.dataset\.ready.*1500 ms/); assert.match(e.message, /readyState[^\n]*complete/); assert.match(e.message, /"step":"fetch"/);
      assert.match(e.message, /pending[^\n]*\/api\/never[^\n]*\d+ ms/); assert.match(e.message, /toy-boom/); assert.match(e.message, /toy-rejected/);
      return true;
    });
    await assert.rejects(pg.until('document.body.dataset.ready', 500), /until\(document\.body\.dataset\.ready\) still falsy after 500 ms[\s\S]*"step":"fetch"/);
  } finally { await pg?.close(); srv.closeAllConnections(); await new Promise(r => srv.close(r)); }
});

// X2b (X2-PLAN 3, RM-a-104): every control of the chat's head is reachable in the window - its "..." opens
// chatHead; the picker applies a model from Lanes; at 390 px the sheet's head wraps (no sideways scroll)
test('X2b the browser: on Lanes the window\'s "..." opens the picker, the context and the cost; Use from the next turn applies a model; at 390 px no sideways scroll', { skip: skipWhy, timeout: 180000 }, async () => {
  const f = await fixture(); let pg;
  try {
    pg = await openPage([1440, 900]);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    await pg.ev(`localStorage.setItem('meta-cw', JSON.stringify({ mode: 'floating', open: 'floating' })), true`);
    await pg.go(`${f.url}/?project=kestrel&tab=lanes`);
    assert.ok(await pg.until(`document.body.dataset.ready === 'lanes' && document.getElementById('cwin')?.dataset.mode === 'floating'`, 90000), 'Lanes painted with the window open');
    await pg.ev(`document.querySelector('#cwin [data-cwp="more"]').click(), true`);
    assert.ok(await pg.until(`!!document.querySelector('#cwin .cw-chead:not([hidden]) #pick-model')`, 20000), 'the "..." shows the picker with the window\'s ids');
    assert.match(await pg.ev(`document.querySelector('#cwin .cw-chead').textContent`), /DIRECTIVE in your words/, 'the foot line');
    await pg.ev(`document.querySelector('#cwin details.hpick').open = true`);
    await pg.ev(`(() => { const s = document.querySelector('#pick-model'); s.value = 'claude-sonnet-5-5'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await pg.ev(`document.querySelector('#cwin [data-act=chat-pick]').click()`);
    assert.match(await pg.until(`(t => t.includes('sonnet') && t)(document.querySelector('#cwin .hpick summary').textContent)`, 20000), /sonnet/, 'the window\'s chip shows the picked model');
    assert.equal(await pg.ev(`document.querySelector('#cwin details.hpick').open`), true, 'the picker stays open across the redraw');
    assert.equal(await pg.ev(`document.querySelector('#cwin [data-act=chat-default]').disabled`), false, 'a pick can become the default');
    await pg.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    assert.ok(await pg.until(`document.getElementById('cwin').dataset.mode === 'sheet'`, 10000), 'the sheet at 390 px');
    assert.ok(await pg.until(`!document.querySelector('#cwin .cw-chead').hidden && document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('#cwin .chead').scrollWidth <= document.querySelector('#cwin .chead').clientWidth + 1`, 10000),
      `under the Chat tab, no sideways scroll: ${await pg.ev(`JSON.stringify({ doc: document.documentElement.scrollWidth, vw: innerWidth, head: document.querySelector('#cwin .chead')?.scrollWidth })`)}`);
  } finally { await pg?.close(); await f.done(); }
});
