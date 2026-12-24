// META-CONTROLLER C3 (SPEC sec. 3 + 8 C3 row): the chat ACTS - the MCP `chat` profile (controller tools + norn_show, norn_cli,
// norn_approve), the tiers (0 read / 1 act / 2 your tap / 3 off), approval cards with a timeout (deny + notify), the verbatim guard,
// Undo where the verb has one, and the C2 finding (send() left an orphan owner line when start threw). No real claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { handle, context, TOOLS, refusal } from '../engine/lib/mcp.mjs';
import { tierOf, promptTier, cliPlan, gitPlan, GIT_VERBS, drain, emit, approvalsDir, outboxDir, readVerdict, threadFile, decide, chatDir, showRoots, chatReadSettings, chatTools, READ_LINES, READ_CHARS, READ_BYTES, SEARCH_FILE_BYTES, HIT_CHARS } from '../engine/lib/chatact.mjs';
import { createChat, readThread, newsBlock } from '../engine/lib/chat.mjs';
import { sendMail, checkMail, loadMail } from '../engine/lib/mail.mjs';
import { homeEvents, renderThread } from '../engine/dash/home.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { fixture } from './helpers/dash-fixture.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fwd } from '../engine/lib/config.mjs';

const own = (state, ...texts) => {
  fs.mkdirSync(path.dirname(threadFile(state)), { recursive: true });
  for (const text of texts) fs.appendFileSync(threadFile(state), JSON.stringify({ ts: new Date().toISOString(), seg: 1, kind: 'owner', text }) + '\n');
};
const ctxOf = (state, o = {}) => context({ state, project: o.project ?? null, profile: 'chat', client: 'chat', env: {}, cli: o.cli ?? (() => 0),
  approvalMs: o.ms ?? 60000, pollMs: 10, notifyFn: o.notifyFn ?? (() => {}) });
let n = 0;
const call = async (ctx, name, a = {}) => (await handle({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: a } }, ctx)).result;
const txt = r => r.content.map(c => c.text).join('\n');
const names = (profile) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { profile }).result.tools.map(t => t.name);
const until = async (pred, ms = 5000) => { const t = Date.now(); for (;;) { const v = await pred(); if (v) return v; if (Date.now() - t > ms) throw new Error('timeout'); await new Promise(r => setTimeout(r, 10)); } };
const fakeCli = calls => (argv, env, out) => { calls.push({ argv, role: env.META_ROLE }); if (argv[0] === 'run') out('QUEUED RUN-7 lane x fake m e position 1 (cap)'); return 0; };

test('C3 role and tier table: profile chat = controller tools + norn_show, norn_cli, norn_approve; the tiers of SPEC sec. 3', async () => {
  const ctl = names('controller'), chat = names('chat');
  // lane-collide S2a: the chat applies a collide remedy through norn_cli (its tier is the case's cell), not norn_collide
  assert.deepEqual([...chat].sort(), [...ctl.filter(n => n !== 'norn_collide'), 'norn_show', 'norn_cli', 'norn_approve', 'norn_git', 'norn_remind', 'norn_order', 'norn_read', 'norn_search'].sort());
  assert.ok(ctl.length <= 16 && !ctl.includes('norn_cli'), 'the controller profile stays as it is');
  assert.match(refusal('chat', { META_RUN_ID: 'RUN-1' }), /refused/); assert.match(refusal('chat', { META_ROLE: 'checkin' }), /refused/); assert.equal(refusal('chat', {}), null);
  const cli = args => ['norn_cli', { args }];
  const TABLE = [
    [0, 'norn_boot', { role: 'controller' }], [0, 'norn_status', {}], [0, 'norn_inbox', {}], [0, 'norn_records', {}], [0, 'norn_run_show', { run: 'RUN-1' }],
    [0, 'norn_status', { view: 'ledger' }], [0, 'norn_show', { path: '/x.png' }], [0, 'norn_settings', { get: ['a'] }], [0, 'norn_settings', { set: { key: 'a', value: 1 }, dry_run: true }],
    [0, ...cli(['rec', 'list'])], [0, ...cli(['mergeq', '--json'])], [0, ...cli(['deliverables', '--due'])],
    [1, 'norn_run', { lane: 'x', brief: 'b' }], [1, 'norn_stop', { run: 'RUN-1', intent: 'withdrawn', why: 'w' }], [1, 'norn_decision_add', {}], [1, 'norn_question_add', {}],
    [1, 'norn_record_event', {}], [1, 'norn_answer', {}], [1, 'norn_directive', {}], [1, 'norn_tick', {}], [1, 'norn_order', { kind: 'pictures' }],
    [1, ...cli(['run', '--queue', '--lane', 'x'])], [1, ...cli(['requeue', 'RUN-1', '--after', 'none', '--why', 'w'])], [1, ...cli(['mail', 'send', '--to', 'role:checkin'])],
    [1, ...cli(['notify', '--title', 't'])], [1, ...cli(['lane', 'new', 'x'])], [1, ...cli(['rec', 'add', 'decision'])], [1, ...cli(['mergeq', '--update'])],
    [1, ...cli(['deliverables', 'resolve', 'DLV-1'])],
    [2, 'norn_pause', { mode: 'all' }], [0, 'norn_pause', { half: true }], [2, 'norn_settings', { set: { key: 'a', value: 1 } }], [2, ...cli(['mergeq', '--run'])],
    [3, 'meta_shell', {}],
  ];
  for (const [tier, tool, a] of TABLE) assert.equal(tierOf(tool, a), tier, `${tool} ${JSON.stringify(a)}`);
  assert.deepEqual([promptTier('Bash'), promptTier('Write'), promptTier('Read'), promptTier('mcp__norn__norn_run'), promptTier('WebFetch')].map(x => [x.tier, x.decide]),
    [[3, 'deny'], [3, 'deny'], [0, 'allow'], [1, 'allow'], [2, 'ask']]);
  // tier 1 runs unattended, stamped via chat
  const s = mkTmp('meta-c3-'), r = await call(ctxOf(s), 'norn_decision_add', { lane: 'x', question: 'q', choice: 'c', why: 'w' });
  assert.ok(!r.isError, txt(r));
  const dec = Object.values(loadState(s).items).find(i => i.kind === 'decision');
  assert.deepEqual([dec.history[0].by, dec.data.via], ['controller', 'chat:chat']);
  assert.ok(!fs.existsSync(approvalsDir(s)), 'no card for a tier-1 act');
});

test('C3 the verbatim guard: a paraphrased directive is refused; the owner\'s own words are recorded (directive, lane --task) with Undo = revoke', async () => {
  const s = mkTmp('meta-c3-'), calls = [], ctx = ctxOf(s, { cli: fakeCli(calls) });
  own(s, 'Hi. From now on, no merges to main on Fridays.');
  fs.appendFileSync(threadFile(s), JSON.stringify({ kind: 'text', text: 'always merge on Fridays' }) + '\n');
  const para = await call(ctx, 'norn_directive', { text: 'Do not merge to main on Fridays' });
  assert.ok(para.isError); assert.match(txt(para), /verbatim|own words/);
  assert.ok((await call(ctx, 'norn_directive', { text: 'always merge on Fridays' })).isError, 'the controller\'s own words are not the owner\'s');
  assert.ok((await call(ctx, 'norn_cli', { args: ['lane', 'new', 'water', '--task', 'make the water nicer'] })).isError);
  assert.equal(calls.length, 0, 'nothing ran');
  assert.equal(Object.values(loadState(s).items).filter(i => i.kind === 'directive').length, 0);
  const ok = await call(ctx, 'norn_directive', { text: 'no merges to main on fridays' });
  assert.ok(!ok.isError, txt(ok));
  const dir = Object.values(loadState(s).items).find(i => i.kind === 'directive');
  assert.deepEqual([dir.history[0].by, dir.data.via, dir.data.text], ['owner', 'chat:chat', 'no merges to main on fridays']);
  const done = (await drain(s)).find(e => e.kind === 'done');
  assert.deepEqual(done.undo, { verb: 'revoke', id: dir.id });
});

test('C3 an owner answer given in the chat closes its question in the same call (norn_answer = norn rec answer, verbatim)', async () => {
  const s = mkTmp('meta-c3-'), ctx = ctxOf(s);
  const q = record(s, { kind: 'question', ev: 'create', by: 'controller', data: { title: 'which relief?', lane: 'gen', options: [{ key: 'a', text: 'wait' }, { key: 'b', text: 'go' }] } }).id;
  own(s, `${q}: b - go, it's cheap`);
  assert.ok((await call(ctx, 'norn_answer', { q, text: 'go with b', choice: 'b' })).isError, 'a paraphrase is refused');
  assert.equal(loadState(s).items[q].state, 'open');
  const r = await call(ctx, 'norn_answer', { q, text: "b - go, it's cheap", choice: 'b' });
  assert.ok(!r.isError, txt(r));
  const it = loadState(s).items[q], ans = it.history.at(-1);
  assert.deepEqual([it.state, ans.ev, ans.by, ans.data.via, ans.data.choice], ['answered', 'answer', 'owner', 'chat:chat', 'b']);
});

test('C3 norn_cli: a non-listed subcommand is refused (nothing runs); a listed one runs with role + project injected, never a shell', async () => {
  const s = mkTmp('meta-c3-'), calls = [], ctx = ctxOf(s, { cli: fakeCli(calls) });
  for (const args of [['setup'], ['stop', 'RUN-1'], ['run', '--lane', 'x', '--brief', 'b'], ['rec', 'answer', 'Q-1', '--text', 'x'], ['rec', 'add', 'directive', '--text', 'x'],
    ['rec', 'reopen', 'Q-1'], ['mail', 'check'], ['mail', 'send', '--as', 'owner', '--to', 'role:checkin'], ['rec', 'list', '--state', '/elsewhere'], ['lane', 'new', 'x', '--project=/p'],
    ['deliverables', 'wipe'], 'rec list', []]) {
    const r = await call(ctx, 'norn_cli', { args });
    assert.ok(r.isError, JSON.stringify(args)); assert.match(txt(r), /not on the chat's list|set by Norn|use norn_|argument list|schema|must be/, JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
  assert.throws(() => cliPlan(['bash', '-c', 'rm -rf /']), /not on the chat's list/);
  const r = await call(ctx, 'norn_cli', { args: ['mail', 'send', '--to', 'role:checkin', '--subject', 's', '--body', 'b'] });
  assert.ok(!r.isError, txt(r));
  assert.deepEqual(calls[0], { argv: ['mail', 'send', '--to', 'role:checkin', '--subject', 's', '--body', 'b', '--state', s], role: 'controller' });
  own(s, 'new lane water: make the water nicer');
  await call(ctx, 'norn_cli', { args: ['lane', 'new', 'water', '--task', 'make the water nicer'] });
  assert.deepEqual(calls[1].argv, ['lane', 'new', 'water', '--task', 'make the water nicer', '--as', 'controller', '--state', s]);
  const q = await call(ctx, 'norn_cli', { args: ['run', '--queue', '--executor', 'fake', '--lane', 'x', '--brief', 'b'] });
  assert.ok(calls[2].argv.includes('--via') && calls[2].argv[calls[2].argv.indexOf('--via') + 1] === 'chat:chat');
  assert.match(txt(q), /QUEUED RUN-7/);
  assert.deepEqual((await drain(s)).find(e => e.kind === 'done' && e.undo?.verb === 'stop').undo, { verb: 'stop', run: 'RUN-7' }, 'a queued run: Undo = stop (withdraw)');
});

test('NEWS gives a working norn_cli ack for one delivered controller message only', async () => {
  const s = mkTmp('meta-chat-mail-'), ctx = ctxOf(s);
  const send = (by, to) => sendMail(s, { by, to, subject: 'review', body: 'ready' }).id;
  const mine = send('checkin', 'role:controller'), other = send('controller', 'role:checkin');
  checkMail(s, { by: 'checkin', to: 'role:checkin', via: 'cli' });
  const { text } = await newsBlock(s), queued = send('checkin', 'role:controller');
  const args = JSON.parse(text.match(/call norn_cli with (.+)/)[1]).args;
  assert.deepEqual(args, ['mail', 'ack', mine]);
  assert.match(TOOLS.find(t => t.name === 'norn_cli').description, /mail ack/);
  for (const ids of [[mine, other], [other], [queued]]) assert.ok((await call(ctx, 'norn_cli', { args: ['mail', 'ack', ...ids] })).isError);
  const r = await call(ctx, 'norn_cli', { args });
  assert.ok(!r.isError, txt(r));
  const box = loadMail(s), ack = box[mine].history.at(-1);
  assert.deepEqual([box[mine].state, ack.by, ack.data.via], ['acked', 'controller', 'chat:chat']);
  assert.deepEqual([box[other].state, box[queued].state], ['delivered', 'queued']);
});

test('chat carry card names the hand-off and waits for the CLI refusal after the tap', async () => {
  const s = mkTmp('meta-carry-card-', 'p'), calls = [];
  const ctx = ctxOf(s, { project: { name: 'p', state: s, file: 'p.json' }, cli: async (argv, env, out, err) => {
    calls.push(argv); await Promise.resolve(); err('a chat turn is running'); return 2;
  } });
  const chat = await createChat({ project: ctx.project, executor: 'fake' });
  try {
    const args = ['chat', 'carry', '--file', 'hand.md'], pending = call(ctx, 'norn_cli', { args });
    const card = await until(async () => { await chat.drain(); return readThread(s).items.find(l => l.kind === 'approval'); });
    assert.deepEqual(calls, []);
    await chat.decide(card.id, 'approve');
    const r = await pending;
    assert.match(card.text, /hand-off/);
    assert.deepEqual(calls, [[...args, '--project', 'p.json']]);
    assert.ok(r.isError); assert.match(txt(r), /turn is running/);
  } finally { await chat.close(); }
});

test('C3 approval card round trip on a fixture thread: tier 2 waits for the tap; Approve once runs it, Deny refuses it; the thread shows card + verdict', async () => {
  const s = mkTmp('meta-c3-', 'p'), ctx = ctxOf(s), chat = await createChat({ project: { name: 'p', state: s }, executor: 'fake', model: 'm', effort: 'e' });
  own(s, 'pause the project please');
  const p1 = call(ctx, 'norn_pause', { mode: 'all' });
  const card = await until(async () => { await chat.drain(); return readThread(s).items.find(l => l.kind === 'approval'); });
  assert.equal(fs.existsSync(path.join(s, 'PAUSED')), false, 'nothing happens before the tap');
  assert.match(card.title, /pause/i); assert.equal(card.timeout_min, 1);
  let ev = homeEvents({ thread: readThread(s).items }).find(e => e.kind === 'approval');
  assert.deepEqual([ev.id, ev.state, ev.cat], [card.id, 'pending', 'needs']);
  const html = renderThread([ev], { project: 'p' });
  assert.match(html, new RegExp(`data-act="approve" data-id="${card.id}" data-verdict="approve"`)); assert.match(html, /data-verdict="deny"/); assert.doesNotMatch(html, /disabled/);
  assert.match(html, /<b class="ttl"><span class="prose pinline">[^<]*pause/i, 'readable-text S5: the title and text of the card through the one renderer, inline');
  await chat.decide(card.id, 'approve');
  const r1 = await p1;
  assert.ok(!r1.isError, txt(r1)); assert.equal(fs.existsSync(path.join(s, 'PAUSED')), true);
  await assert.rejects(chat.decide(card.id, 'deny'), e => e.status === 409);
  await chat.drain();
  ev = homeEvents({ thread: readThread(s).items }).find(e => e.kind === 'approval');
  assert.deepEqual([ev.state, ev.cat], ['approved', 'chat']); assert.doesNotMatch(renderThread([ev], { project: 'p' }), /data-act="approve"/);
  // Deny: refused, nothing written
  const p2 = call(ctx, 'norn_pause', { resume: 'all' });
  const c2 = await until(async () => { await chat.drain(); return readThread(s).items.filter(l => l.kind === 'approval')[1]; });
  await chat.decide(c2.id, 'deny');
  const r2 = await p2;
  assert.ok(r2.isError); assert.match(txt(r2), /denied by the owner/); assert.equal(fs.existsSync(path.join(s, 'PAUSED')), true);
  assert.equal(homeEvents({ thread: readThread(s).items }).filter(e => e.kind === 'approval')[1].state, 'denied');
});

// a card says what its command does: the merge queue's words once stood on the cards of deploy --run and instructions apply too
test('C3 every norn command that waits for a tap names its own act on the card', async () => {
  const s = mkTmp('meta-c3-'), ctx = ctxOf(s, { ms: 40 });
  const says = { 'mergeq --run': /pass of the merge queue/, 'deploy --run': /deploy command/, 'instructions apply S-1': /instruction file/, 'collide allow x': /collision remedy/ };
  for (const c of Object.keys(says)) { assert.equal(tierOf('norn_cli', { args: c.split(' ') }), 2, c); await call(ctx, 'norn_cli', { args: c.split(' ') }); }
  const cards = (await drain(s)).filter(e => e.kind === 'approval');
  assert.deepEqual(cards.map(e => e.command), Object.keys(says).map(c => 'norn ' + c));
  for (const [i, re] of Object.values(says).entries()) assert.match(cards[i].text, re, cards[i].command);
});

test('C3 timeout = deny + notify: no tap in time denies, pings the owner once, and a late tap is refused', async () => {
  const s = mkTmp('meta-c3-'), pings = [], ctx = ctxOf(s, { ms: 80, notifyFn: x => pings.push(x) });
  const r = await call(ctx, 'norn_pause', { mode: 'all' });
  assert.ok(r.isError); assert.match(txt(r), /no tap|timeout/i);
  assert.equal(fs.existsSync(path.join(s, 'PAUSED')), false);
  assert.equal(pings.length, 1); assert.match(pings[0].title, /denied/);
  const evs = await drain(s), id = evs.find(e => e.kind === 'approval').id;
  assert.deepEqual(evs.filter(e => e.kind === 'verdict').map(e => [e.id, e.verdict, e.why]), [[id, 'deny', 'timeout']]);
  assert.equal((await readVerdict(s, id)).why, 'timeout');
  const chat = await createChat({ project: { name: 'p', state: s }, executor: 'fake', model: 'm', effort: 'e' });
  await assert.rejects(chat.decide(id, 'approve'), e => e.status === 409);
});

test('C3 norn_approve (--permission-prompt-tool): Norn tools and read-only files pass, raw shell is off, anything else is a card only the owner answers', async () => {
  const s = mkTmp('meta-c3-', 'p'), ctx = ctxOf(s), chat = await createChat({ project: { name: 'p', state: s }, executor: 'fake', model: 'm', effort: 'e' });
  const decision = r => JSON.parse(txt(r));
  const first = await call(ctx, 'norn_approve', { tool_name: 'mcp__norn__norn_status', input: { view: 'plan' } });
  // live (claude 2.1.314): "Permission prompt tool returned an invalid result. Expected a single text block param" - content only
  assert.deepEqual(Object.keys(first), ['content']); assert.deepEqual(first.content.map(c => c.type), ['text']);
  assert.deepEqual(decision(first), { behavior: 'allow', updatedInput: { view: 'plan' } });
  assert.deepEqual(decision(await call(ctx, 'norn_approve', { tool_name: 'Read', input: { file_path: path.join(s, 'a') } })).behavior, 'allow', 'a read inside the roots (S2: its state)');
  const sh = decision(await call(ctx, 'norn_approve', { tool_name: 'Bash', input: { command: 'rm -rf /' } }));
  assert.equal(sh.behavior, 'deny'); assert.match(sh.message, /off/);
  const p = call(ctx, 'norn_approve', { tool_name: 'WebFetch', input: { url: 'https://x.test', verdict: 'approve' }, tool_use_id: 'toolu_1' });
  const card = await until(async () => { await chat.drain(); return readThread(s).items.find(l => l.kind === 'approval'); });
  assert.match(card.title, /WebFetch/);
  await chat.decide(card.id, 'approve');
  assert.deepEqual(decision(await p), { behavior: 'allow', updatedInput: { url: 'https://x.test', verdict: 'approve' } });
});

test('C3 send(): a start that throws leaves no orphan owner line (C2 finding)', async () => {
  const s = mkTmp('meta-c3-', 'p');
  const chat = await createChat({ project: { name: 'p', state: s }, executor: 'fake', model: 'm', effort: 'e', spawnFn: () => { throw new Error('spawn EPERM'); } });
  assert.throws(() => chat.send('hello'), /EPERM/);
  assert.equal(readThread(s).items.filter(l => l.kind === 'owner').length, 0);
});

test('C3 golden: the claude chat command names norn_approve as its permission prompt tool and the MCP profile is chat', () => {
  const c = adapterFor('claude'), cmd = c.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', mcp: { name: 'norn', command: 'node', args: ['meta', 'mcp', '--profile', 'chat'] }, cwd: '/c', readGuard: chatReadSettings(), tools: chatTools() });
  assert.equal(cmd.args[cmd.args.indexOf('--permission-prompt-tool') + 1], 'mcp__norn__norn_approve');
  assert.ok(Number(cmd.env.MCP_TOOL_TIMEOUT) > 30 * 60000, 'a tool call may wait out the 30 min tap');
  assert.equal(c.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', cwd: '/c', readGuard: chatReadSettings(), tools: chatTools() }).args.includes('--permission-prompt-tool'), false, 'no MCP, no prompt tool');
});

test('C3 endpoints: POST /api/chat/approve and /api/chat/undo - token-guarded buttons, no model in between; a second tap / undo is 409', async () => {
  const f = await fixture();
  try {
    const s = f.pa.state, P = f.pa.name, ctx = ctxOf(s);
    own(s, 'keep the night quiet');
    const pending = call(ctx, 'norn_pause', { mode: 'all' });
    const id = await until(() => fs.existsSync(approvalsDir(s)) && fs.readdirSync(approvalsDir(s)).find(x => /^AP-[0-9a-f]{8}\.json$/.test(x))?.slice(0, 11));
    assert.equal((await f.post('/api/chat/approve', { project: P, id, verdict: 'approve' }, { 'x-dash-token': 'wrong' })).status, 403);
    assert.equal((await f.post('/api/chat/approve', { project: P, id: 'AP-00000000', verdict: 'approve' })).status, 404);
    assert.equal((await f.post('/api/chat/approve', { project: P, id, verdict: 'maybe' })).status, 400);
    assert.equal((await f.post('/api/chat/approve', { project: P, id, verdict: 'approve' })).status, 200);
    assert.ok(!(await pending).isError);
    assert.equal((await f.post('/api/chat/approve', { project: P, id, verdict: 'deny' })).status, 409);
    // Undo of a saved directive = revoke, written by the button
    assert.ok(!(await call(ctx, 'norn_directive', { text: 'keep the night quiet' })).isError);
    const home = (await f.get(`/api/home?project=${P}`)).data;
    const done = home.events.find(e => e.kind === 'done' && e.undo?.verb === 'revoke');
    assert.ok(done && Number.isInteger(done.line), JSON.stringify(home.events.map(e => e.kind)));
    assert.ok(home.events.some(e => e.kind === 'approval' && e.state === 'approved'));
    assert.equal((await f.post('/api/chat/undo', { project: P, line: done.line }, { 'x-dash-token': 'wrong' })).status, 403);
    assert.equal((await f.post('/api/chat/undo', { project: P, line: 0 })).status, 400, 'not a done card');
    { const u = await f.post('/api/chat/undo', { project: P, line: done.line }); assert.equal(u.status, 200, JSON.stringify(u.data)); }
    assert.equal(loadState(s).items[done.undo.id].state, 'revoked');
    assert.equal((await f.post('/api/chat/undo', { project: P, line: done.line })).status, 409);
    const after = (await f.get(`/api/home?project=${P}`)).data.events.find(e => e.line === done.line);
    assert.equal(after.undone, true);
  } finally { await f.done(); }
});

// three cards of queued runs offered Undo for days: the runs had started under other ids and merged, and a tap could only be refused
test('a done card\'s Undo: GET /api/home says what became of each run or order it can no longer take back, and a tap is refused in the same words', async () => {
  const f = await fixture();
  try {
    const s = f.pa.state, P = f.pa.name, R = e => record(s, e, { views: false }).id, run = ev => R({ kind: 'run', ev, by: 'launcher', data: { kind: 'worker', executor: 'fake', lane: 'x' } });
    const order = () => R({ kind: 'directive', ev: 'create', by: 'owner', data: { text: 'small commits', via: 'chat' } }), [q1, q2, q3, q4] = Array.from({ length: 4 }, () => run('queue')), [d1, d2, d3] = [order(), order(), order()];
    for (const undo of [q1, q2, q3, q4].map(id => ({ verb: 'stop', run: id })).concat([d1, d2, d3].map(id => ({ verb: 'revoke', id })), { verb: 'requeue', run: q4, from: q2 })) emit(s, { kind: 'done', title: undo.from ?? undo.run ?? undo.id, lines: [], undo });
    const home = async () => (await f.get(`/api/home?project=${P}`)).data, first = await home(), line = id => first.events.find(e => e.kind === 'done' && e.title === id && !e.undo.from).line, again = first.events.find(e => e.undo?.from).line;
    assert.deepEqual(first.gone, {}, 'each run is queued and each order binds: every Undo works');
    const next = run('start'); R({ kind: 'run', ev: 'fill', id: q1, by: 'launcher', data: { next } }); R({ kind: 'run', ev: 'withdraw', id: q2, by: 'controller', data: { why: 'new conditions', intent: { kind: 'superseded', run: q4 }, next: q4 } });
    R({ kind: 'run', ev: 'withdraw', id: q3, by: 'controller', data: { why: 'not needed', intent: { kind: 'withdrawn' } } }); R({ kind: 'directive', ev: 'revoke', id: d1, by: 'owner', data: {} }); R({ kind: 'directive', ev: 'supersede', id: d2, by: 'owner', data: { by: d3, why: 'said again' } });
    const said = [[q1, `${q1} started as ${next}`], [q2, `${q2} was queued again as ${q4}`], [q3, `${q3} is withdrawn`], [d1, `${d1} is revoked`], [d2, `${d2} was replaced by ${d3}`]];
    assert.deepEqual((await home()).gone, Object.fromEntries(said.map(([id, w]) => [line(id), w])), 'q4 waits still, d3 binds still');
    for (const [id, w] of said) { const u = await f.post('/api/chat/undo', { project: P, line: line(id) }); assert.deepEqual([u.status, u.data.error], [409, `${w}: too late to undo`]); }
    const back = await f.post('/api/chat/undo', { project: P, line: again }); assert.match(back.data.error, new RegExp(`^${q4}: its queue spec is missing`), 'q4 waits still: its re-queue is tried (this one was planted without a spec)');
  } finally { await f.done(); }
});

// lane-collide S2a (SPEC 4A.4 MCP): collide in the chat's list - reading verbs tier 0; a remedy in the check-in's column, undo and ask tier 1
// (applied as the controller); a remedy in the controller's or the owner's column tier 2, applied as the owner after the tap
test('chat: norn collide by tier - the cell of the case decides; the tap is the owner’s, so the argv says --as owner', () => {
  const s = mkTmp('meta-chat-col-');
  const open = (kind, grade) => record(s, { kind: 'collision', ev: 'open', by: 'launcher', data: { key: `${kind}:a+b`, kind, grade, verdict: 'warn', door: 'run', a: { lane: 'a' }, b: { lane: 'b' }, files: [], files_n: 0, why: 'synthetic', pair: 'a+b' } }).id;
  const cov = open('territory', 'covers'), ex = open('territory', 'exclusive'), lead = open('lead', null);
  const o = { state: s }, plan = args => cliPlan(['collide', ...args, '--why', 'w'], o);
  assert.deepEqual(['plan', 'list', 'show'].map(v => cliPlan(['collide', v], o).tier), [0, 0, 0]);
  assert.deepEqual([plan(['narrow', cov]), plan(['wait', ex]), plan(['undo', ex]), plan(['ask', lead, '--want', 'part'])].map(p => [p.tier, p.argv.at(-1)]), [[1, 'controller'], [1, 'controller'], [1, 'controller'], [1, 'controller']]);
  assert.deepEqual([plan(['narrow', ex]), plan(['part', lead]), plan(['allow', 'a', 'b'])].map(p => [p.tier, p.argv.at(-1)]), [[2, 'owner'], [2, 'owner'], [2, 'owner']]);
  assert.equal(cliPlan(['collide', 'narrow', ex, '--why', 'w'], { state: s, policy: { apply_by: { exclusive: { narrow: 'checkin' } } } }).tier, 1, 'apply_by lowers the cell');
  assert.equal(tierOf('norn_cli', { args: ['collide', 'narrow', cov, '--why', 'w'] }, o), 1);
  assert.throws(() => cliPlan(['collide', 'fold', cov], o), /not on the chat's list/);
});

// controller-window S0 (PLAN sec. 4 "Never reachable from a chat"): the read tools are judged by real path; fake secrets only
const secretTree = () => {
  const s = mkTmp('meta-s0-', 'p'), root = path.join(path.dirname(path.dirname(s)), 'repo'), put = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  put('src/a.txt', `one\n${NEEDLE} in a clean file\nthree\n`); put('clean/b.txt', `${NEEDLE} again\n`);
  for (const x of Object.keys(SECRETS)) put(x, `FAKE=${NEEDLE}`);   // S7: a needle in every secret file - a search for it must hit the clean ones only
  return { s, root, f: x => path.join(root, x) };
};
// S7: ONE list of the secret files (the S0 rows and the S7 rows): each with the kind its refusal names
const SECRETS = { 'local/budget.json': /a local\/ folder/, 'app/.env': /a \.env file/, 'home/.ssh/config': /an ssh folder/, 'keys/id_ed25519': /an ssh private key/,
  'home/.claude/.credentials.json': /a harness's credential file/, 'home/.codex/auth.json': /a harness's credential file/,
  // chat-read-guard S2 (DEC-b-717): the token files - a name with a parent counts below that folder only
  'home/.git-credentials': /a git credential store/, 'home/.netrc': /a netrc login file/, 'home/_netrc': /a netrc login file/, 'home/.npmrc': /an npm config/,
  'home/.pypirc': /a PyPI config/, 'home/.config/gh/hosts.yml': /the GitHub CLI's login file/, 'home/.aws/credentials': /an AWS credential file/,
  'keys/server.pem': /a key file/, 'keys/tls.key': /a key file/, 'proj/.git/config': /a git repository's config/ };
const NEEDLE = 'needle-s7-fake-secret';
const ask = async (ctx, tool_name, input) => JSON.parse(txt(await call(ctx, 'norn_approve', { tool_name, input })));

test('S0 a Read of a file in a local folder from the chat is denied and says why', async () => {
  const { s, f } = secretTree(), d = await ask(ctxOf(s), 'Read', { file_path: f('local/budget.json') });
  assert.equal(d.behavior, 'deny'); assert.match(d.message, /local/); assert.match(d.message, /never reachable from a chat/);
  for (const x of Object.keys(SECRETS)) assert.equal((await ask(ctxOf(s), 'Read', { file_path: f(x) })).behavior, 'deny', x);
  // links resolved: a junction named innocently into the local folder is the local folder
  fs.symlinkSync(f('local'), f('src/inner'), 'junction');
  assert.equal((await ask(ctxOf(s), 'Read', { file_path: f('src/inner/budget.json') })).behavior, 'deny', 'a link into local/');
});

test('S0 a Grep whose path is a local folder is denied; a Grep or Glob over a parent that reaches a secret is denied too', async () => {
  const { s, f, root } = secretTree(), ctx = ctxOf(s);
  const g = await ask(ctx, 'Grep', { pattern: 'fake', path: f('local') });
  assert.equal(g.behavior, 'deny'); assert.match(g.message, /local/);
  assert.equal((await ask(ctx, 'Grep', { pattern: 'x', path: root })).behavior, 'deny', 'the repo root holds local/ and .env');
  assert.equal((await ask(ctx, 'Glob', { pattern: '**/*', path: f('home') })).behavior, 'deny', 'home holds .ssh and credentials');
  assert.equal((await ask(ctx, 'Glob', { pattern: 'local/*.json', path: root })).behavior, 'deny');
  assert.equal((await ask(ctx, 'Glob', { pattern: '../local/*', path: f('clean') })).behavior, 'deny', 'a pattern that climbs out');
  fs.symlinkSync(f('local'), f('clean/inner'), 'junction');
  assert.equal((await ask(ctx, 'Grep', { pattern: 'x', path: f('clean') })).behavior, 'deny', 'a link inside the tree into local/');
});

test('S0 a Read inside the project is allowed (the input passes through)', async () => {
  const { s, f, root } = secretTree(), ctx = ctxOf(s, { project: { name: 'p', root } });
  assert.deepEqual(await ask(ctx, 'Read', { file_path: f('src/a.txt'), limit: 5 }), { behavior: 'allow', updatedInput: { file_path: f('src/a.txt'), limit: 5 } });
  assert.equal((await ask(ctx, 'Grep', { pattern: 'x', path: f('src') })).behavior, 'allow');
  assert.equal((await ask(ctx, 'Glob', { pattern: '**/*.txt', path: f('src') })).behavior, 'allow');
});

// chat-read-guard S2 (DEC-b-717): a file name is compared without case; the folder name local stays exact (a folder LOCAL is not Norn's)
test('chat-read-guard S2 (b): .ENV, ID_RSA and .Git/Config are refused with their words; a folder LOCAL and a name away from its folder are not', async () => {
  const { s, f, root } = secretTree(), ctx = ctxOf(s, { project: { name: 'p', root } }), put = x => { fs.mkdirSync(path.dirname(f(x)), { recursive: true }); fs.writeFileSync(f(x), 'FAKE=1'); };
  for (const [x, kind] of Object.entries({ 'case/.ENV': /a \.env file/, 'case/ID_RSA': /an ssh private key/, 'case/.Git/Config': /a git repository's config/ })) {
    put(x); const d = await ask(ctx, 'Read', { file_path: f(x) }); assert.equal(d.behavior, 'deny', x); assert.match(d.message, kind, x);
  }
  for (const x of ['up/LOCAL/x.json', 'plain/hosts.yml', 'plain/credentials', 'plain/config', 'plain/key.txt']) { put(x); assert.equal((await ask(ctx, 'Read', { file_path: f(x) })).behavior, 'allow', x); }
});

// chat-read-guard S2 (option c): the chat's own read tools are held to the Norn tool roots (showRoots); a read outside them is the owner's tap
test('chat-read-guard S2 (c): a read outside the roots asks the owner (tier 2, a card); inside it is allowed; a secret outside is denied with no card', async () => {
  const { s, f, root } = secretTree(), ctx = ctxOf(s, { project: { name: 'p', root } }), out = mkTmp('meta-s2-out-'), roots = showRoots(s, { root }), cwd = chatDir(s), o = x => path.join(out, x), npmrc = path.join(mkTmp('meta-s2-sec-'), '.npmrc');
  fs.writeFileSync(o('o.txt'), 'x'); fs.writeFileSync(npmrc, 'FAKE=1');
  assert.deepEqual(promptTier('Read', 'off', { file_path: f('src/a.txt') }, cwd, roots), { tier: 0, decide: 'allow' });
  assert.equal(promptTier('Grep', 'off', { pattern: 'x', path: root }, cwd, roots).decide, 'deny', 'the root holds secrets: still refused');
  for (const [tool, input] of [['Read', { file_path: o('o.txt') }], ['Grep', { pattern: 'x', path: out }], ['Glob', { pattern: `${fwd(out)}/*.txt` }], ['LS', { path: out }]]) {
    const t = promptTier(tool, 'off', input, cwd, roots); assert.deepEqual([t.tier, t.decide], [2, 'ask'], tool); assert.match(t.why, /outside the roots/, tool);
  }
  const sec = promptTier('Read', 'off', { file_path: npmrc }, cwd, roots); assert.deepEqual([sec.tier, sec.decide], [3, 'deny']);
  const d = await ask(ctx, 'Read', { file_path: npmrc }); assert.equal(d.behavior, 'deny'); assert.match(d.message, /an npm config/);
  assert.ok(!fs.existsSync(approvalsDir(s)), 'a secret outside the roots: no card');
  const p = ask(ctx, 'Read', { file_path: o('o.txt') });
  const id = await until(() => { try { return fs.readdirSync(approvalsDir(s)).find(x => /^AP-[0-9a-f]{8}\.json$/.test(x)); } catch { return null; /* no approvals folder yet */ } });
  const card = JSON.parse(fs.readFileSync(path.join(approvalsDir(s), id), 'utf8')); assert.match(card.title, /Read/); assert.match(card.text, /outside the roots/);
  await decide(s, card.id, 'approve');
  assert.deepEqual(await p, { behavior: 'allow', updatedInput: { file_path: o('o.txt') } });
});

test('chat-read-guard S1: norn_show of a secret place inside a root is refused with the S0 words, no show event; a clean file is shown', async () => {
  const { s, f, root } = secretTree(), ctx = ctxOf(s, { project: { name: 'p', root } }), shows = () => (fs.existsSync(outboxDir(s)) ? fs.readdirSync(outboxDir(s)).filter(x => /"show"/.test(fs.readFileSync(path.join(outboxDir(s), x), 'utf8'))).length : 0);
  for (const x of ['local/budget.json', 'app/.env']) { const r = await call(ctx, 'norn_show', { path: f(x) }); assert.ok(r.isError, x); assert.match(txt(r), /never reachable from a chat/); }
  assert.equal(shows(), 0, 'no show event holds a secret excerpt');
  const ok = await call(ctx, 'norn_show', { path: f('src/a.txt') }); assert.ok(!ok.isError, txt(ok)); assert.equal(shows(), 1);
});

test('S0 a Settings change of chat_raw_shell from the chat is refused outright, not behind a card', async () => {
  const s = mkTmp('meta-s0-', 'p');
  for (const value of ['on', 'ask']) {
    const r = await call(ctxOf(s), 'norn_settings', { set: { key: 'chat_raw_shell', value } });
    assert.ok(r.isError); assert.match(txt(r), /chat_raw_shell/); assert.match(txt(r), /not the chat's to change/);
  }
  assert.ok(!fs.existsSync(approvalsDir(s)), 'no card');
  assert.equal(tierOf('norn_settings', { set: { key: 'policy.pr.auto_merge', value: true } }), 3);
  assert.equal(tierOf('norn_settings', { get: ['chat_raw_shell'] }), 0, 'reading it stays allowed');
});

// controller-window H5 (PLAN sec. 4 "git read", 500 hand-session lines): a read-only git tool and the usage / guard / size readings
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
const gitRepo = (dir, msg) => { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '.'); git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg); return dir; };

test("H5 usage, guard and size are tier 0 on the chat's allow-list; norn_git is tier 0; a guard ruling is not a reading", () => {
  const cli = args => tierOf('norn_cli', { args });
  for (const args of [['usage'], ['usage', '--week', '--json'], ['guard'], ['guard', '--json'], ['guard', 'sources', 'RUN-1'], ['size', '--lane', 'x'], ['size', 'RUN-1']]) assert.equal(cli(args), 0, args.join(' '));
  for (const args of [['guard', 'watch'], ['guard', 'rule', 'GRD-1', '--action', 'stop', '--why', 'w']]) assert.throws(() => cliPlan(args), /not on the chat's list/, args.join(' '));
  assert.throws(() => cliPlan(['usage', '--budget', 'x']), /set by Norn/);
  assert.equal(tierOf('norn_git', { repo: '/r', args: ['log'] }), 0);
});

test('H5 norn_git push is refused with the list of read verbs; a write flag or a branch change is refused too (nothing runs)', async () => {
  const s = mkTmp('meta-h5-', 'p'), wt = gitRepo(path.join(path.dirname(path.dirname(s)), 'wt'), 'first');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water', worktree: wt } });
  const ctx = ctxOf(s);
  const r = await call(ctx, 'norn_git', { repo: wt, args: ['push', 'origin', 'main'] });
  assert.ok(r.isError); assert.match(txt(r), /push/); for (const v of GIT_VERBS) assert.ok(txt(r).includes(v), `names ${v}`);
  for (const args of [['diff', '--output=x.txt'], ['log', '--out=x.txt'], ['diff', '--no-index', 'a', 'b'], ['branch', 'x'], ['branch', '--list', '-D', 'main'], ['branch', '--del', 'main'],
    ['commit', '-m', 'x'], ['-c', 'core.pager=x', 'log'], ['log', '-O/etc/order']]) {
    const x = await call(ctx, 'norn_git', { repo: wt, args });
    assert.ok(x.isError, JSON.stringify(args));
  }
  assert.throws(() => gitPlan('log'), /argument list/);
  assert.equal(git(wt, 'branch', '--list').stdout.trim(), '* main', 'no branch made or deleted');
  assert.ok(!fs.existsSync(path.join(wt, 'x.txt')), 'no file written');
});

test('H5 norn_git: a repository outside the roots is refused, a link into one is judged by its real path', async () => {
  const s = mkTmp('meta-h5-', 'p'), base = path.dirname(path.dirname(s)), out = gitRepo(path.join(base, 'elsewhere'), 'secret history');
  const r = await call(ctxOf(s), 'norn_git', { repo: out, args: ['log', '--oneline'] });
  assert.ok(r.isError); assert.match(txt(r), /outside the roots/); assert.doesNotMatch(txt(r), /secret history/);
  const wt = gitRepo(path.join(base, 'wt'), 'lane work');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water', worktree: wt } });
  fs.symlinkSync(out, path.join(wt, 'inner'), 'junction');
  const l = await call(ctxOf(s), 'norn_git', { repo: path.join(wt, 'inner'), args: ['log', '--oneline'] });
  assert.ok(l.isError, 'the link resolves outside the roots'); assert.match(txt(l), /outside the roots/); assert.doesNotMatch(txt(l), /secret history/);
});

test('H5 norn_git log on a lane worktree answers; a long answer says it was cut', async () => {
  const s = mkTmp('meta-h5-', 'p'), wt = gitRepo(path.join(path.dirname(path.dirname(s)), 'wt'), 'lane work one');
  record(s, { kind: 'lane', ev: 'create', by: 'controller', data: { name: 'water', worktree: wt } });
  const r = await call(ctxOf(s), 'norn_git', { repo: wt, args: ['log', '--oneline'] });
  assert.ok(!r.isError, txt(r)); assert.match(txt(r), /lane work one/);
  assert.ok(!fs.existsSync(approvalsDir(s)), 'tier 0: no card');
  const sub = path.join(wt, 'sub'); fs.mkdirSync(sub);
  assert.match(txt(await call(ctxOf(s), 'norn_git', { repo: sub, args: ['branch', '--list'] })), /main/, 'a folder inside the worktree is its repository');
  fs.writeFileSync(path.join(wt, 'big.txt'), 'x'.repeat(200000)); git(wt, 'add', '.'); git(wt, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'big');
  const big = await call(ctxOf(s), 'norn_git', { repo: wt, args: ['show', 'HEAD'] });
  assert.ok(!big.isError, txt(big)); assert.match(txt(big), /cut/); assert.ok(txt(big).length < 100000);
});

// controller-window H4 (PLAN sec. 4 "Settings files": a usage reading and the burn-read reset were shell edits of budget.json by hand)
test('H4 a usage reading is recorded in his numbers and refused when they are not in his message', async () => {
  const s = mkTmp('meta-h4-'), calls = [], ctx = ctxOf(s, { cli: fakeCli(calls) });
  own(s, 'claude.ai says 42 % for the week now; opus reads 61.5%');
  for (const args of [['calib', '--pct', '40'], ['calib', '--pct', '4'], ['calib', '--pct', '61'], ['calib', '--pct', '61.5', '--model', 'sonnet'],
    ['calib', '--pct', '42', '--at', '2026-12-07T10:00Z'], ['calib', '--model', 'opus'], ['calib', '--pct', '42', '--budget', 'b.json']]) {
    const r = await call(ctx, 'norn_cli', { args });
    assert.ok(r.isError, JSON.stringify(args)); assert.match(txt(r), /his numbers|own words|set by Norn|calib alone/, JSON.stringify(args));
  }
  assert.equal(calls.length, 0, 'nothing ran');
  assert.ok(!fs.existsSync(approvalsDir(s)), 'a reading not in his words is refused, not put on a card');
  assert.equal(tierOf('norn_cli', { args: ['calib', '--pct', '42'] }), 1);
  const r = await call(ctx, 'norn_cli', { args: ['calib', '--pct', '42'] });
  assert.ok(!r.isError, txt(r));
  assert.deepEqual(calls[0], { argv: ['calib', '--pct', '42'], role: 'controller' }, "the machine's budget: no --state or --project added");
  const m = await call(ctx, 'norn_cli', { args: ['calib', '--pct', '61.5', '--model', 'opus'] });
  assert.ok(!m.isError, txt(m)); assert.deepEqual(calls[1].argv, ['calib', '--pct', '61.5', '--model', 'opus']);
  assert.ok(!fs.existsSync(approvalsDir(s)), 'tier 1: no card');
});

test('H4 the burn-read reset is a card: norn calib alone (the live reading becomes the anchor) waits for his tap', async () => {
  const s = mkTmp('meta-h4-'), calls = [], ctx = ctxOf(s, { cli: fakeCli(calls) });
  assert.equal(tierOf('norn_cli', { args: ['calib'] }), 2);
  const p = call(ctx, 'norn_cli', { args: ['calib'] });
  const f = await until(() => { try { return fs.readdirSync(approvalsDir(s)).find(x => /^AP-[0-9a-f]{8}\.json$/.test(x)); } catch { return null; /* no approvals folder yet: no card so far, until asks again */ } });
  const card = JSON.parse(fs.readFileSync(path.join(approvalsDir(s), f), 'utf8'));
  assert.match(card.title, /burn read/i); assert.match(card.text, /live reading/); assert.equal(card.command, 'norn calib');
  assert.equal(calls.length, 0, 'nothing before the tap');
  await decide(s, card.id, 'approve');
  const r = await p;
  assert.ok(!r.isError, txt(r)); assert.deepEqual(calls[0].argv, ['calib']);
});

// ---------- any-controller S7: norn_read and norn_search - a chat whose own tools are off reads through Norn (one path check, secretTree's fake secrets) ----------
const WIN = process.platform === 'win32';
const rooted = () => { const t = secretTree(); return { ...t, ctx: ctxOf(t.s, { project: { name: 'p', root: t.root } }) }; };
const outside = s => { const d = path.join(path.dirname(path.dirname(s)), 'elsewhere'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'o.txt'), `${NEEDLE} outside`); return d; };
const realFwd = p => fs.realpathSync.native(p).replace(/\\/g, '/');
const search = (ctx, a) => call(ctx, 'norn_search', a);
const hitsOf = r => r.structuredContent.hits;

test('S7 (a) norn_read and norn_search are tier 0 and in the chat profile only', () => {
  for (const t of ['norn_read', 'norn_search']) { assert.equal(tierOf(t, {}), 0, t); for (const p of ['controller', 'checkin', 'worker']) assert.ok(!names(p).includes(t), `${t} is not in ${p}`); }
});

test('S7 (b) norn_read of a clean file: a window by from and lines, numbered, the real path and the line total in data', async () => {
  const { ctx, f } = rooted(); fs.writeFileSync(f('clean/ten.txt'), Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n');
  const r = await call(ctx, 'norn_read', { path: f('clean/ten.txt'), from: 3, lines: 2 });
  assert.ok(!r.isError, txt(r)); assert.match(txt(r), /^3\tline 3\n4\tline 4\n/); assert.doesNotMatch(txt(r), /line 2\b|line 5/); assert.match(txt(r), /from 5/);
  const d = r.structuredContent; assert.deepEqual([d.path, d.from, d.to, d.total], [realFwd(f('clean/ten.txt')), 3, 4, 10]);
  assert.match(txt(await call(ctx, 'norn_read', { path: f('clean/ten.txt') })), /^1\tline 1\n[\s\S]*10\tline 10/);
});

test('S7 (c) a path that climbs out, lies elsewhere, is relative, drive-relative, UNC or a device spelling is refused for both tools, with no content', async () => {
  const { s, ctx, f } = rooted(), out = outside(s);
  const files = [`${f('src')}/../../elsewhere/o.txt`, path.join(out, 'o.txt'), 'src/a.txt', '\\\\server\\share\\o.txt', '//server/share/o.txt', ...(WIN ? ['C:src\\a.txt', `\\\\?\\${path.join(out, 'o.txt')}`, '\\\\.\\NUL'] : [])];
  const dirs = [`${f('src')}/../../elsewhere`, out, 'src', '\\\\server\\share', '//server/share', ...(WIN ? ['C:src', `\\\\?\\${out}`, '\\\\.\\NUL'] : [])];
  for (const p of files) { const r = await call(ctx, 'norn_read', { path: p }); assert.ok(r.isError, p); assert.ok(!txt(r).includes(NEEDLE), p); }
  for (const p of dirs) { const r = await search(ctx, { path: p, text: NEEDLE }); assert.ok(r.isError, p); assert.ok(!txt(r).includes(`${NEEDLE} `), p); }
  assert.match(txt(await call(ctx, 'norn_read', { path: path.join(out, 'o.txt') })), /outside the roots/);
  assert.match(txt(await call(ctx, 'norn_read', { path: '//server/share/o.txt' })), /absolute local path/);
});

test('S7 (d) junctions inside the root to a folder outside the roots and into local/: norn_read through each is refused; a search counts two links and reads behind neither', async () => {
  const { s, ctx, f, root } = rooted(), out = outside(s);
  fs.symlinkSync(out, f('src/out'), 'junction'); fs.symlinkSync(f('local'), f('src/inner'), 'junction');
  const a = await call(ctx, 'norn_read', { path: f('src/out/o.txt') }), b = await call(ctx, 'norn_read', { path: f('src/inner/budget.json') });
  assert.ok(a.isError); assert.match(txt(a), /outside the roots/); assert.ok(b.isError); assert.match(txt(b), /a local\/ folder/); assert.match(txt(b), /never reachable from a chat/);
  for (const r of [a, b]) assert.ok(!txt(r).includes(NEEDLE));
  const q = await search(ctx, { path: root, text: NEEDLE });
  assert.ok(!q.isError, txt(q)); assert.doesNotMatch(txt(q), /outside|src\/out|src\/inner/); assert.equal(q.structuredContent.passed.links, 2); assert.match(txt(q), /2 links/);
  assert.ok((await search(ctx, { path: f('src/inner'), text: NEEDLE })).isError, 'its folder is judged by its real path');
});

test('S7 (e) one list of the secret files: norn_approve denies a Read, norn_read names the kind, a search for the needle hits the clean files only and counts the secret places', async () => {
  const { ctx, f, root } = rooted();
  for (const [x, kind] of Object.entries(SECRETS)) {
    assert.equal((await ask(ctx, 'Read', { file_path: f(x) })).behavior, 'deny', x);
    const r = await call(ctx, 'norn_read', { path: f(x) });
    assert.ok(r.isError, x); assert.match(txt(r), kind); assert.match(txt(r), /never reachable from a chat/); assert.ok(!txt(r).includes(NEEDLE), x);
  }
  const q = await search(ctx, { path: root, text: NEEDLE });
  assert.ok(!q.isError, txt(q)); assert.deepEqual(hitsOf(q).map(h => h.split(':')[0]), ['clean/b.txt', 'src/a.txt']);
  const placed = Object.keys(SECRETS).filter(x => !x.includes('.git/')).length;   // the search never walks a .git folder (S7 (i)): its config is not met there
  assert.equal(q.structuredContent.passed.secret, placed); assert.match(txt(q), new RegExp(`${placed} secret places`));
  assert.match(txt(await search(ctx, { text: NEEDLE })), /src\/a\.txt:2: /, 'the default folder is the project root');
});

test('S7 (f) Windows: another case, the stream spelling, a trailing dot or space and the 8.3 short name reach no secret content', { skip: !WIN && 'Windows only' }, async t => {
  const { ctx, f, root } = rooted();
  for (const x of ['LOCAL\\BUDGET.JSON', 'APP\\.ENV']) { const r = await call(ctx, 'norn_read', { path: `${root}\\${x}` }); assert.ok(r.isError, x); assert.match(txt(r), /never reachable from a chat/, x); }
  for (const x of ['app\\.env::$DATA', 'app\\.env.', 'app\\.env ']) { const r = await call(ctx, 'norn_read', { path: `${root}\\${x}` }); assert.ok(r.isError, x); assert.ok(!txt(r).includes(NEEDLE), x); }
  // a named stream of a secret file is a part of that file (.env:Zone.Identifier): judged by the file's own name, on every route
  let streams = true; try { fs.writeFileSync(`${f('app/.env')}:probe`, `FAKE=${NEEDLE}`); } catch { streams = false; t.diagnostic('this volume has no named streams: the stream spelling is not tried'); }
  if (streams) for (const x of ['app\\.env:probe', 'app\\.env:probe:$DATA']) {
    const r = await call(ctx, 'norn_read', { path: `${root}\\${x}` }); assert.ok(r.isError, x); assert.match(txt(r), /a \.env file/, x); assert.ok(!txt(r).includes(NEEDLE), x);
    assert.equal((await ask(ctx, 'Read', { file_path: `${root}\\${x}` })).behavior, 'deny', x);
  }
  const cred = f('home/.claude/.credentials.json'), short = spawnSync('cmd', ['/d', '/c', `for %I in ("${cred}") do @echo %~sI`], { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true }).stdout.trim();
  if (!short || short.toLowerCase() === cred.toLowerCase()) return t.diagnostic('this volume gives no 8.3 short name: the short spelling is not tried');
  const r = await call(ctx, 'norn_read', { path: short }); assert.ok(r.isError, short); assert.match(txt(r), /credential file/); assert.ok(!txt(r).includes(NEEDLE));
});

test('S7 (g) norn_read bounds: the default window names the next line, a long line is clipped, the answer stays under its cap; binary, too big and a folder are refused', async () => {
  const { ctx, f } = rooted();
  fs.writeFileSync(f('clean/long.txt'), Array.from({ length: 5000 }, (_, i) => `l${i + 1}`).join('\n'));
  const a = await call(ctx, 'norn_read', { path: f('clean/long.txt') });
  assert.ok(!a.isError, txt(a)); assert.deepEqual([a.structuredContent.to, a.structuredContent.total], [READ_LINES, 5000]); assert.match(txt(a), new RegExp(`from ${READ_LINES + 1}`));
  fs.writeFileSync(f('clean/wide.txt'), 'w'.repeat(300000) + '\nnext\n');
  const w = await call(ctx, 'norn_read', { path: f('clean/wide.txt') });
  assert.ok(!w.isError, txt(w)); assert.match(txt(w), /clipped/); assert.match(txt(w), /2\tnext/); assert.ok(txt(w).length < 3000);
  fs.writeFileSync(f('clean/fat.txt'), Array.from({ length: 2000 }, () => 'f'.repeat(1999)).join('\n'));
  const fat = await call(ctx, 'norn_read', { path: f('clean/fat.txt'), lines: 2000 });
  assert.ok(!fat.isError); assert.ok(txt(fat).length <= READ_CHARS + 200, String(txt(fat).length)); assert.match(txt(fat), /from \d+/);
  fs.writeFileSync(f('clean/bin.dat'), Buffer.from([65, 0, 66])); fs.writeFileSync(f('clean/big.txt'), Buffer.alloc(READ_BYTES + 1, 97));
  const words = [];
  for (const [p, re] of [[f('clean/bin.dat'), /binary/], [f('clean/big.txt'), /over the .* cap/], [f('clean'), /not a regular file/]]) { const r = await call(ctx, 'norn_read', { path: p }); assert.ok(r.isError, p); assert.match(txt(r), re); words.push(txt(r)); }
  assert.equal(new Set(words).size, 3);
});

test('S7 (h) norn_search by glob: forward slashes, nothing of a secret place; a glob that climbs out, is absolute, names a drive, is too long or too wild is refused', async () => {
  const { ctx, root } = rooted();
  const r = await search(ctx, { path: root, glob: '**/*.txt' });
  assert.ok(!r.isError, txt(r)); assert.deepEqual(hitsOf(r), ['clean/b.txt', 'src/a.txt']); assert.ok(txt(r).startsWith(realFwd(root)), 'the folder once, first');
  for (const [glob, re] of [['../*.txt', /\.\./], ['/etc/*', /absolute/], ['C:/x/*', /drive/], ['C:x*', /drive/], ['a'.repeat(201), /200 characters/], ['*/*/*/*', /wildcards/]]) {
    const x = await search(ctx, { path: root, glob }); assert.ok(x.isError, glob); assert.match(txt(x), re, glob);
  }
  assert.ok((await search(ctx, { path: root })).isError, 'one of glob and text');
});

test('S7 (i) norn_search by text: path:line: text, ignore_case, max cuts and says so, a long hit is clipped; binary and big files passed over; nothing under .git or node_modules', async () => {
  const { ctx, f, root } = rooted(), put = (x, t) => { fs.mkdirSync(path.dirname(f(x)), { recursive: true }); fs.writeFileSync(f(x), t); };
  put('clean/up.txt', `nothing\nXX ${NEEDLE.toUpperCase()} YY\n`); put('clean/wide.txt', 'z'.repeat(400) + NEEDLE + '\n');
  put('clean/bin.dat', Buffer.concat([Buffer.from(NEEDLE), Buffer.from([0])])); put('clean/big.txt', NEEDLE + 'b'.repeat(SEARCH_FILE_BYTES));
  put('.git/x.txt', NEEDLE); put('node_modules/m/x.txt', NEEDLE);
  const r = await search(ctx, { path: root, text: NEEDLE });
  assert.ok(!r.isError, txt(r)); assert.match(txt(r), /\nclean\/b\.txt:1: needle-s7-fake-secret again\n/);
  assert.deepEqual(hitsOf(r).map(h => h.split(':')[0]), ['clean/b.txt', 'clean/wide.txt', 'src/a.txt']);
  const wide = hitsOf(r)[1]; assert.ok(wide.length <= 'clean/wide.txt:1: '.length + HIT_CHARS + 40, wide); assert.match(wide, /clipped/);
  assert.match(txt(r), /1 file over 1 MiB/); assert.match(txt(r), /1 binary file/); assert.doesNotMatch(txt(r), /\.git\/|node_modules/);
  assert.ok(hitsOf(await search(ctx, { path: root, text: NEEDLE, ignore_case: true })).some(h => h.startsWith('clean/up.txt:2: ')));
  const two = await search(ctx, { path: root, text: NEEDLE, max: 2 }); assert.equal(hitsOf(two).length, 2); assert.match(txt(two), /cut at 2 hits/);
});

test('S7 (j) the work bound: a deadline of 0 cuts at once; the entry cap cuts a tree of 50 files; a text is plain text, never a regular expression', async () => {
  const { ctx, f, root } = rooted();
  ctx.searchMs = 0; const z = await search(ctx, { path: root, text: NEEDLE });
  assert.ok(!z.isError, txt(z)); assert.deepEqual(hitsOf(z), []); assert.match(txt(z), /cut: .*5 s|cut: .*time|longer than/);
  delete ctx.searchMs; fs.mkdirSync(f('many')); for (let i = 0; i < 50; i++) fs.writeFileSync(f(`many/m${i}.txt`), 'm');
  ctx.searchEntries = 5; const e = await search(ctx, { path: f('many'), glob: '*' });
  assert.ok(!e.isError, txt(e)); assert.match(txt(e), /cut: .*entries/); assert.ok(hitsOf(e).length <= 5);
  delete ctx.searchEntries; fs.writeFileSync(f('clean/re.txt'), `${'a'.repeat(40)}!\nliteral (a+)+$ here\n`);
  assert.deepEqual(hitsOf(await search(ctx, { path: root, text: '(a+)+$' })), ['clean/re.txt:2: literal (a+)+$ here']);
});
