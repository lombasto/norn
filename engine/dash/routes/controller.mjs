// The controller's routes (PLAN-W9 3.4, stage D8): the Home view, a thread image (GET /api/file, sent through q.send with its type), the
// chat (its tail, its POSTs; controller-window L2: its lines and live events ride the state stream through chatFeed), the check-in tap and the
// flag the Inbox's replyNow shares. The chat and check-in POSTs say `free` (outside the serial POST queue, as before); the close hook ends
// the chat processes. server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { createChat, readThread, readThreadA, threadFlushed, threadState, chatSeat, chatWalk, seatWhy, toolsWhy, breachOf, seatMark, seatAway, chatCost, chatPick, chatCommands, NORN_COMMANDS, CONTEXT_DEFAULT } from '../../lib/chat.mjs';
import { ActError, showDirs, outboxDir, secretOf } from '../../lib/chatact.mjs';
import { loadCatalogue, coordinatorModels, isCoordinatorModel } from '../../lib/models.mjs';
import { RUN_ID_RE, hhmm } from '../../lib/records.mjs';
import { requeueRunAsync } from '../../lib/requeue.mjs';
import { stopRunAsync } from '../../lib/stop.mjs';
import { realPath } from '../../lib/config.mjs';
import { dwarfOf, doerOf } from '../../lib/crew.mjs';
import { limitLines, openLimits, limitKey } from '../../lib/limitgate.mjs';
import { openedBy } from '../../lib/deliverables.mjs';
import { mergeRounds, mergeNews } from '../../lib/dlvmerge.mjs';
import { LIVE } from '../../lib/runchain.mjs';
import { lanesState, stateLine } from '../../lib/lanestate.mjs';
import { ordersInForce } from '../../lib/inforce.mjs';
import { guards } from '../../lib/guard.mjs';
import { readAuth, loginCommand } from '../../lib/authguard.mjs';
import { stopsCheckins } from '../../lib/pausemode.mjs';
import { readdirA } from '../../lib/fsnap.mjs';
import { homeEvents, checkinFull, HARNESS } from '../home.mjs';
import { chatExecutors, capsOf } from '../../lib/harness/index.mjs';
import { BUILTIN, typedExe, isCli, providerEnv } from '../../lib/executors.mjs';
import { presetExe } from '../../lib/presets.mjs';
import { parseLedgerLine } from '../ledger.mjs';
import { isNeed, needsYou } from '../terms.mjs';
const EFFORTS = ['low', 'medium', 'high', 'xhigh'], NOW_ORDER = ['running', 'starting', 'landing', 'queued'], ORDERS_MAX = 8, RULED_MAX = 6;
const free = fn => Object.assign(fn, { free: true });   // the core runs it outside the serial POST queue: a chat turn waits on no other write
const onWord = (x, ct, mark) => !!x && isCli(x) && ct === 'off' && !mark;   // any-controller S8b: a cli entry that sits on its claim of off (no mark yet)
// S10a: the gate fields of seat c (entry x) - its family's limit entry of lim (openLimits), else its family's login episode of auth (readAuth) whose
// probe has not passed (one that passed runs: its canary); in Norn's words, never the line a gate stored from a CLI. S10b: else the chat's own mark (seatMark: one
// of its turns failed with that cause), mark true. {} = nothing closes it
const limitWhy = until => `its usage limit is reached (resets ${hhmm(until)})`, loginWhy = (c, x) => `it is signed out (sign in with: ${loginCommand(c.name, x ?? undefined)})`;
const MARK_WHY = { exe: 'its program did not start', crash: 'it stopped twice with an error' };
function gateOf(p, c, x, lim, auth) {
  const lm = lim[limitKey(c.name)], au = !auth[c.family]?.ok_at && auth[c.family], m = seatMark(p, c.name);
  return lm ? { gated: true, cause: 'limit', until: lm.reset, why: limitWhy(lm.reset) }
    : au ? { gated: true, cause: 'login', why: au.cls === 'vendor' ? 'its vendor refuses calls now' : loginWhy(c, x) }
    : m ? { gated: true, cause: m.cause, until: m.until, mark: true, why: m.cause === 'limit' ? limitWhy(m.until) : m.cause === 'login' ? loginWhy(c, x) : MARK_WHY[m.cause] } : {};
}
// a done card's Undo takes back a run that is still queued or an order that still binds: null then, else what became of it. Three cards offered it for
// days on runs that had started under other ids and merged
function undoGone(u, items) {
  const id = u.run ?? u.id, i = items[id]; if (!i) return `${id} has no record`; if (i.state === (u.run ? 'queued' : 'active')) return null;
  return i.fill ? `${id} started as ${i.fill.next}` : i.withdraw?.next ? `${id} was queued again as ${i.withdraw.next}` : i.superseded_by ? `${id} was replaced by ${i.superseded_by}` : `${id} is ${i.state}`;
}

export default cx => {
  const { o, fail, one, st, runsOf, rec, viewsA, policyOf, pauseOfP, hoOf, tail, iso, machine, platform, projectOf, cliEnv } = cx;
  let checkinStarting = false;   // a check-in tap or replyNow (inbox) started one: no second for 5 s (the tick.lock shows only once the tick runs)
  // ---------- the controller chat: one thread per project (engine/lib/chat.mjs); the process is started by the first message and
  // stopped when idle. Executors, model, effort, idle minutes, raw shell and the hand-off thresholds (policy.context.controller) are
  // the Settings rows, read LIVE by the chat (chatConfig): a Settings save needs no dashboard restart.
  function chatModel(p) {
    const b = policyOf(p);
    if (!isCoordinatorModel(loadCatalogue(), b.checkin_model) || !EFFORTS.includes(b.checkin_effort)) throw fail(400, 'Invalid check-in model or effort in the machine budget');
    return b;
  }
  // RM-b-106 S1: the chat's executors (harness chatExecutors), each with its exe, its models and whether it can take the seat now (why not, in
  // plain words; S5: its cause, exe or signin; S7: tools - Norn cannot hold its own tools under rawShell, the Settings row read live: no install
  // fixes that, so it comes first). The built-in claude offers the coordinator models (its default the Settings row's) and the
  // catalogue's Claude aliases that name one (so /model fable cannot reach a model the row does not offer); a typed entry its own model. any-controller
  // S8b: a seat whose claim of off was false (breachOf) is held as none; tools 'off' = a cli entry that sits on its word (the picker says so).
  // S10a: a row the limit gate (its family entry: a model's own limit is a failed turn, S10b) or the login gate closes stays ok and is gated -
  // the walk passes it while another member is open. Both gates are read dry: the chat writes no gate and starts no probe
  function chatSeats(p, cat, model, rawShell) {
    const lim = openLimits(p.state), auth = readAuth(p.state);
    return chatExecutors(p).map(c => {
      const x = c.typed ? p.executors[c.name] : null, label = x ? c.name : HARNESS[c.family] ?? c.name, own = c.family === 'claude' && !x;
      // an unset path is the family's command on PATH (as before); a cli entry names its own (S8a: a preset-based one only when found); the fake chat runs on node
      const exe = c.family === 'fake' ? process.execPath : (x ? (isCli(x) ? presetExe(x, cliEnv) : typedExe(x, machine)) : machine[c.family]?.exe) || (x && isCli(x) ? null : c.family);
      const missing = x?.api_key_env ? providerEnv(x, cliEnv).missing : null, models = own ? coordinatorModels(cat) : [x ? x.model : BUILTIN[c.name].model].filter(Boolean);
      const ct = capsOf(c.name, x ?? undefined)?.chat_tools, mark = breachOf(p, c.name), held = toolsWhy(ct, rawShell, mark);
      const why = held ?? (!exe ? `no executable found for ${label} (set its exe in project.json)` : missing ? `its key variable ${missing} is not set` : null);
      const alias = own ? Object.fromEntries(Object.entries(cat.aliases.claude).filter(([, id]) => isCoordinatorModel(cat, id))) : {};
      // S2: its chat style goes to the page too (chatview's words for a message that waits)
      return { name: c.name, label, style: c.style, ok: !why, ...(why ? { why, cause: held ? 'tools' : exe ? 'signin' : 'exe' } : gateOf(p, c, x, lim, auth)), ...(onWord(x, ct, mark) ? { tools: 'off' } : {}), models, model: own ? model : models[0] ?? null, alias, exe };
    });
  }
  const chats = new Map();
  function chatConfig(p) {
    const b = chatModel(p), model = b.chat_model || b.checkin_model, effort = b.chat_effort || b.checkin_effort, cat = loadCatalogue();
    if (!isCoordinatorModel(cat, model) || !EFFORTS.includes(effort)) throw fail(400, 'Invalid chat model or effort in the machine budget');
    // S5 the walk (chat.mjs chatWalk): the first member of Settings › Controller executors that is a seat of this chat and can run; with no
    // seat (why) the chat is made all the same, so that a pick can seat it
    const rawShell = ['off', 'ask', 'on'].includes(b.chat_raw_shell) ? b.chat_raw_shell : 'off';   // S7: read before the seats (a seat Norn cannot hold needs on)
    const seats = chatSeats(p, cat, model, rawShell), list = b.controller_executors, { seat, skipped, why } = chatWalk(list, seats);
    return { list, executor: seat?.name ?? null, skipped, ...(why ? { why } : {}),
      exe: seat?.exe, model: seat?.model ?? null, effort,
      idleMs: o.chatIdleMs ?? (Number.isInteger(b.chat_idle_min) && b.chat_idle_min > 0 ? b.chat_idle_min * 60000 : undefined),
      rawShell, context: { ...CONTEXT_DEFAULT, ...(b.policy?.context?.controller || {}) },
      wakeCap: b.policy?.chat?.wakes_per_hour,   // E1: the Settings row, live (the chat's own p.policy is the copy it was made with)
      // what the picker / /model / /effort may choose (the seat's own models and aliases, the efforts), the usage estimate for /cost
      choices: { models: seat?.models ?? [], efforts: EFFORTS, alias: seat?.alias ?? {}, executors: seats }, perPct: b.usd_per_pct || null };
  }
  // a GET or a chat tap makes the chat (createChat takes its lease on fs.promises: a sync one blocked the loop). Two first asks share
  // one making: the second would meet the first's lease, a 409. inbox-hang S5: none starts once the dashboard is closing (close
  // awaits the makings already started, then closes every chat): one made after the close hook kept its fs.watch on the state folder,
  // which spins the loop on Windows once the folder is deleted
  const making = new Map();
  function chatOf(p) {
    if (chats.has(p.name)) return Promise.resolve(chats.get(p.name));
    if (cx.closing && !making.has(p.name)) return Promise.reject(fail(503, 'The dashboard is closing'));
    if (!making.has(p.name)) making.set(p.name, (async () => {
      chatConfig(p);   // a bad Settings value is a 400 before any chat exists
      // M1: /to reaches another project's controller through that project's own chat here (chatOf: made on demand, its own lease)
      const peers = () => Object.fromEntries(cx.projects.map(q => [q.name, async (text, s) => (await chatOf(q)).send(text, s)]));
      const c = await createChat({ project: p, config: () => chatConfig(p), spawnFn: o.chatSpawnFn, env: cliEnv, peers });
      chats.set(p.name, c);
      for (const w of waiting.get(p.name) ?? []) w.on(c);
      waiting.delete(p.name);
      return c;
    })().finally(() => making.delete(p.name)));
    return making.get(p.name);
  }
  // controller-window L2: the chat rides the page's ONE state stream (routes/stream.mjs: a source's feed), not a connection of its own (a
  // browser holds ~6 per site). A tab gets the live channel - its join snapshot first, then the pieces - and every thread line, from its own
  // subscriptions (each tab each line once). The stream makes no chat (createChat takes a lease): a tab that joins before the chat exists is
  // attached when a GET or a send makes it. -> off
  const waiting = new Map();   // project name -> the tabs' feeds waiting for its chat
  function chatFeed(p, emit) {
    const w = { off: null, gone: false, on: c => { if (w.gone) return;
      const a = c.subscribeLive(live => emit('chat', { project: p.name, live })), b = c.subscribe((line, i) => emit('chat', { project: p.name, i, line }));
      w.off = () => { a(); b(); }; } };
    if (chats.has(p.name)) w.on(chats.get(p.name)); else (waiting.get(p.name) ?? waiting.set(p.name, new Set()).get(p.name)).add(w);
    return () => { w.gone = true; w.off?.(); waiting.get(p.name)?.delete(w); };
  }
  // META-DASH-ASYNC R1: a GET's drain - the outbox is listed first; only events waiting there run the drain (S8a: on fs.promises too);
  // the thread is read into the request snapshot first (readThread is a lookup after this; S13: a chat made by this GET read it sync
  // for its pick) and again after a drain that wrote to it; home-speed S2: each read takes only the bytes appended since the last
  async function drainChatA(p) {
    const any = (await readdirA(outboxDir(p.state))).some(e => e.name.endsWith('.json'));
    await readThreadA(p.state);
    // C3: the chat profile's outbox (cards, timeouts, shown files) reaches the thread on every read too - also while no process runs
    try { const c = await chatOf(p); if (any) await c.drain(); } catch (e) { if (!e.status) throw e; /* no chat-capable executor: nothing to drain into */ }
    if (any) await readThreadA(p.state);
  }
  const actFail = e => (e instanceof ActError ? fail(e.status, e.message) : e);
  // POST /api/chat/undo: the Undo of a done card - the verb the card names, written by the dashboard for the owner (no model)
  async function chatUndo(p, line) {
    if (!Number.isInteger(line) || line < 0) throw fail(400, 'line must be the thread line of a done card');
    const items = readThread(p.state).items, l = items[line], u = l?.undo;
    if (l?.kind !== 'done' || !u) throw fail(400, `thread line ${line} is not a done card with an Undo`);
    if (items.some(x => x.kind === 'undone' && x.line === line)) throw fail(409, 'Undone already');
    const why = `undo from the chat (thread line ${line})`, { items: recs } = st(p), run = RUN_ID_RE.test(u.run);
    if (!(u.verb === 'revoke' ? /^DIR-(?:[a-z][a-z0-9]{0,15}-)?\d+$/.test(u.id) : u.verb === 'stop' ? run : u.verb === 'requeue' && run && RUN_ID_RE.test(u.from))) throw fail(400, `no undo verb ${u.verb}`);
    const gone = undoGone(u, recs); if (gone) throw fail(409, `${gone}: too late to undo`);
    if (u.verb === 'revoke') await rec(p, { kind: 'directive', ev: 'revoke', id: u.id, by: 'dashboard', data: {} });
    else if (u.verb === 'stop') await stopRunAsync({ state: p.state, locksDir: o.locksDir ?? path.join(path.dirname(path.resolve(p.state)), 'locks'), run: u.run, by: 'dashboard', intent: { kind: 'withdrawn' }, why });
    else try { await requeueRunAsync({ state: p.state, run: u.run, after: recs[u.from]?.data.after ?? [], by: 'dashboard', why }); } catch (e) { throw fail(e.code === 3 ? 409 : 400, e.message); }
    await viewsA(p);
    (await chatOf(p)).note('undone', { line, verb: u.verb, by: 'owner' });
    return { ok: true, line, verb: u.verb };
  }
  function chatStatus(p) {
    const c = chats.get(p.name);
    if (c) return c.status();
    const t = threadState(readThread(p.state).items);
    return { running: false, busy: false, segment: t.seg?.n ?? null, session_id: t.seg?.session_id ?? null };
  }
  // ---------- META-CONTROLLER C2: the Home tab (Look 3) = the thread + its side columns; reading it starts no chat process ----------
  // home-speed S1: the ledger's tail parsed once per line text (splitting each line's clauses on every answer was a tenth of its time);
  // the map keeps only the lines of the last tail, per project
  const parsed = new Map();
  async function ledgerOf(p) {
    if (!p.ledger) return [];
    const ls = await tail(p.ledger, 400), old = parsed.get(p.name), now = new Map(ls.map(l => [l, old?.get(l) ?? parseLedgerLine(l)]));
    parsed.set(p.name, now);
    return ls.map(l => now.get(l));
  }
  async function homeOf(p) {
    await drainChatA(p);
    const s = st(p), runs = runsOf(s), lines = readThread(p.state).items, seg = threadState(lines).seg;
    // a card with no created time sits in the thread at its record's last event
    const needs = (await cx.use('inbox').inbox(p)).filter(isNeed).map(n => (n.created ? n : { ...n, created: s.items[n.id]?.updated ?? null }));
    const world = cx.use('lanes').worldOf(p), merges = mergeNews(Object.values(world.dlvs).flatMap(d => mergeRounds(d, world.dlv_rows.rows[d.id]?.late)), id => s.items[id]?.data?.stage);
    const events = homeEvents({ thread: lines, runs, items: [...Object.values(s.items), ...guards(p.state)], merges, opened: openedBy(p.state), ledger: await ledgerOf(p), needs });
    const gone = Object.fromEntries(lines.flatMap((l, i) => { const w = l.kind === 'done' && l.undo ? undoGone(l.undo, s.items) : null; return w ? [[i, w]] : []; }));   // by thread line, of the whole thread: the window loads cards older than the events
    // home-speed S1: each dwarf of the thread once (its rows carry the id): name and look, as crew.mjs dwarfOf gives them
    const byId = new Map(runs.map(r => [r.id, r])), dwarves = {};
    for (const e of events) if (e.dwarf && !dwarves[e.dwarf]) dwarves[e.dwarf] = dwarfOf(byId.get(e.run));
    const m = policyOf(p), usageLine = [...lines].reverse().find(l => l.kind === 'usage' && (!seg || l.seg === seg.n));
    // C5: model / effort / raw shell as the NEXT start will use them (Settings, live); the context meter amber past no_new_step_k; the cost line
    const live = (() => { try { return chatConfig(p); } catch { return null; /* a bad Settings value: the status shows the segment's and the budget's model */ } })(), cc = m.policy?.context?.controller ?? {};
    // META-CHAT-CONTROLS R1: the chat's pick (picker, /model, /effort) over the Settings rows; both shown; the session's own commands for the "/" menu
    // S5: the seat by the hub's own rule (chatSeat: the pick, the thread's segment, the walk); its default model is its row's. The page gets the
    // rows without their exe (a machine path: the hub's config keeps it, the page has no use for it) and without the aliases (/model's)
    const pick = chatPick(lines), ex = live ? chatSeat(pick, threadState(lines), live).executor : pick?.executor ?? seg?.executor ?? null, row = live?.choices.executors.find(c => c.name === ex);
    const dm = live ? row?.model ?? null : seg?.model ?? m.checkin_model ?? null, de = live?.effort ?? seg?.effort ?? m.checkin_effort ?? null;
    // S10a: the segment in use was born of a move by Norn - the pop-over says from where and why while the chat sits there
    // S10b: for login the leaving row's own why (its sign-in command: a phone shows no option's title)
    const tk = lines.findLast(l => l.kind === 'takeover'), lw = tk?.cause === 'login' && live?.choices.executors.find(c => c.name === tk.from?.executor)?.why;
    const moved = tk?.by === 'norn' && seg?.n === tk.from?.seg + 1 ? { from: tk.from.executor, cause: tk.cause, ...(tk.until ? { until: tk.until } : {}), ...(lw ? { why: lw } : {}) } : null;
    const aw = seatAway(p), away = aw && { home: aw.home, ...(aw.back ? { back: aw.back } : {}) };   // S10c: the episode - the pop-over says the way back
    const status = { ...chatStatus(p), executor: ex, model: pick?.model ?? dm, why: live ? seatWhy(live, ex) : null, first: live?.list[0] ?? null, ...(moved ? { moved } : {}), ...(away ? { away } : {}),
      effort: pick?.effort ?? de, pick, defaults: { model: dm, effort: de }, choices: live ? { ...live.choices, executors: live.choices.executors.map(({ exe, alias, ...c }) => c) } : null, commands: chatCommands(lines), norn_commands: NORN_COMMANDS, raw_shell: live?.rawShell ?? 'off',
      ctx: usageLine?.ctx ?? null, ctx_est: !!usageLine?.est, handoff_k: cc.handoff_k ?? null, no_new_step_k: cc.no_new_step_k ?? null,
      cost: chatCost(lines, { perPct: m.usd_per_pct || null }) };
    // the Now view: its running runs' minutes, context and hand-off step from the runs page's light reader (home-speed S2: no lane rows,
    // no closure context; the whole Runs tree was a fifth of a warm answer and most of the first one)
    const nodes = await cx.use('runs').nowOf(p), today = new Date().toDateString(), byNew = (a, b) => String(b.created).localeCompare(String(a.created));
    // + what waits for its turn and what is on its way to main, in its lane's own line (the answer the strip and the Lanes page keep: nothing is computed twice). Runs alone read "no run is
    // running or queued" for 174 of the 386 min of a gated task (one project, 21 December) while its stages waited for their checks, and "queued" whatever a stage waited for
    const lanes = new Map(lanesState(world).filter(x => ['starting', 'held', 'landing'].includes(x.state)).map(x => [x.run, x]));
    // + a run that just ended HANDOFF and waits for its resume verdict (handoffOf step 'ending'): the lane is not idle, it hands off
    const now = runs.filter(r => (LIVE.includes(r.state) || lanes.has(r.id) || (r.end?.outcome === 'handoff' && !r.resume && hoOf(p, r)?.step === 'ending')) && r.data.kind !== 'checkin' && r.data.role !== 'helper')
      .map(r => { const n = nodes.get(r.id) ?? {}, l = lanes.get(r.id), at = l?.state === 'held' ? 'queued' : l?.state ?? (LIVE.includes(r.state) ? r.state : 'starting');
        return { run: r.id, lane: r.data.lane ?? null, stage: r.data.stage ?? null, ...doerOf(r), state: at, line: l ? stateLine(l) : null, ran_min: n.ran_min ?? null, ctx: n.ctx ?? null, handoff: n.handoff ?? hoOf(p, r) }; })
      .sort((a, b) => NOW_ORDER.indexOf(a.state) - NOW_ORDER.indexOf(b.state));
    const { usage, spendDayOf } = cx.use('shell'), u = usage(p, m, await spendDayOf(p, m)), items = Object.values(s.items);
    const orders = ordersInForce(items, Date.now()).filter(i => !i.data?.fixall).sort(byNew);   // the owner's own standing orders: a curation is the engine's
    const ruled = items.filter(i => i.kind === 'decision' && new Date(i.created).toDateString() === today).sort(byNew);
    const side = { now, usage: { used: u.weeklyUsed ?? null, stop: u.weeklyStopPct ?? null, models: u.models },
      checkins_paused: stopsCheckins(pauseOfP(p)), limits: limitLines(p.state),   // RM-37: Pause check-ins / Pause everything   // META-LIMIT-GATE: executors out of quota
      waiting: needs.map(n => ({ id: n.id, type: n.type, title: n.title ?? n.id, created: n.created ?? null })),
      ruled: ruled.slice(0, RULED_MAX).map(d => ({ id: d.id, text: d.data.question ? `${d.data.question}: ${d.data.choice ?? ''}` : d.data.choice ?? d.data.text ?? '', created: d.created, state: d.state })),
      ruled_more: Math.max(0, ruled.length - RULED_MAX),
      orders: orders.slice(0, ORDERS_MAX).map(d => ({ id: d.id, text: d.data.text ?? '', created: d.created })), orders_more: Math.max(0, orders.length - ORDERS_MAX) };
    return { project: p.name, now: iso(), events, gone, dwarves, needs_you: needsYou(needs), approvals: events.filter(e => e.kind === 'approval' && e.state === 'pending').length, status, side };
  }
  // GET /api/file?project=&path=: an image the dashboard draws, served only from the roots norn_show may show (chatact.showDirs: the
  // project root, its state, the briefs folder, and the worktree + NOTES folder of each of its runs and lanes; shots live beside the work
  // that made them) and never from a secret place inside one. Real paths are compared (no .. or link escapes); anything else is refused.
  const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const realOf = f => fs.promises.realpath(path.resolve(f)).catch(() => null);   // META-DASH-ASYNC R1: libuv realpath (the native form of the sync one) on the threadpool
  const typeOf = f => IMAGE[path.extname(f).slice(1).toLowerCase()];
  // show-roots R1: the roots of a fold, resolved once on fs.promises (one realpath per distinct folder): the fold is the key (an append
  // folds a NEW object), the value the PROMISE (two requests at once share one pass). Known limit: a folder that becomes a root while no
  // record is written is seen at the next fold - every root but the project root, the state and the briefs dir comes from a record
  const rootsK = new WeakMap();
  async function rootsOf(p) {
    const s = await cx.stAsync(p); let r = rootsK.get(s);
    if (!r) rootsK.set(s, r = Promise.all(showDirs(Object.values(s.items), p.state, p).map(realOf)).then(rs => [...new Set(rs.filter(Boolean))]));
    return r;
  }
  // show-roots R1: the one judge of a path the dashboard opens (this route, the Inbox's pics, the reader's path:) -> { real, f } or
  // { why }: absolute | outside | secret (chatact.secretOf, or a .git folder below the root); f: the path judged (real, or a missing file's real folder + name)
  async function pathOk(roots, raw) {
    if (typeof raw !== 'string' || !path.isAbsolute(raw) || /^[\\/]{2}/.test(raw)) return { why: 'absolute' };
    const real = await realOf(raw), f = real ?? realPath(raw);   // a missing file: its real folder + name (an 8.3 short spelling is judged, 404, not refused)
    const rels = roots.map(r => path.relative(r, f)).filter(rel => rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel));
    if (!rels.length) return { why: 'outside' };
    return secretOf(f) || rels.some(rel => rel.split(path.sep).includes('.git')) ? { why: 'secret' } : { real, f };
  }
  // pictures-view S1: a picture the dashboard may draw -> { real } or { why }: pathOk's, then image | missing | large
  async function picOk(roots, raw) {
    const ok = await pathOk(roots, raw), real = ok.real;
    if (ok.why) return ok;
    if (!typeOf(ok.f)) return { why: 'image' };
    const stat = real ? await fs.promises.stat(real).catch(() => null) : null;
    if (!stat?.isFile()) return { why: 'missing' };
    return stat.size > 32 * 1024 * 1024 ? { why: 'large' } : { real };
  }
  const PIC_FAIL = { absolute: [400, 'path must be an absolute local path'],
    outside: [403, 'Outside the folders the dashboard may show (the project root, its state, the briefs folder, and the worktrees and NOTES folders of its runs and lanes)'],
    secret: [403, 'A secret place (keys, tokens, a .git folder) is never shown'], image: [415, 'Only images (png, jpg, webp, gif)'], missing: [404, 'File not found'], large: [413, 'Image larger than 32 MB'] };
  async function fileOf(p, url) {
    const raw = url.searchParams.get('path');
    if (!raw) throw fail(400, 'path is required');
    const r = await picOk(await rootsOf(p), raw);
    if (r.why) throw Object.assign(fail(...PIC_FAIL[r.why]), { body: { why: r.why } });   // pictures-view S4: the key beside the sentence - a picture that failed to load says its reason (pics.mjs picFailWords)
    return { type: typeOf(r.real), data: await fs.promises.readFile(r.real) };
  }

  // controller-window L2: GET /api/chat/tail - the thread's last n lines (80: the page's first load) and their cursor (the first one's line
  // number); before=<cursor> gives the n before it (scroll-up). What comes after rides the state stream's chat events.
  async function chatTail(p, url) {
    const num = (k, min, max) => { const v = url.searchParams.get(k); if (v === null) return null; const x = Number(v);
      if (!Number.isInteger(x) || x < min || x > max) throw fail(400, `${k} must be a whole number from ${min} to ${max}`); return x; };
    const n = num('n', 1, 500) ?? 80, before = num('before', 0, Number.MAX_SAFE_INTEGER);
    await drainChatA(p);
    const count = readThread(p.state).count, end = Math.min(before ?? count, count), from = Math.max(0, end - n);
    return { project: p.name, cursor: from, count, lines: readThread(p.state, from).items.slice(0, end - from) };
  }
  // META-DASH-ASYNC R1: a chat POST answers once its thread lines are on disk (the thread's write queue, lib/chat.mjs)
  const chatPost = fn => free(q => fn(q, async v => { await threadFlushed(projectOf(q.data).state); return v; }));   // fn's sendT waits for them
  return {
    routes: {
      // home-speed S1: part=checkin&ts= is a check-in row's expand (its ledger text), asked on its first open
      'GET /api/home': async ({ url }) => { const p = one(url), part = url.searchParams.get('part'), ts = url.searchParams.get('ts');
        if (part === null) return homeOf(p);
        if (part !== 'checkin') throw fail(400, 'part must be checkin');
        if (!ts) throw fail(400, 'ts is required: the time of the check-in row');
        return { project: p.name, ts, entries: checkinFull(await ledgerOf(p), ts) }; },
      'GET /api/file': async ({ url, send }) => { const r = await fileOf(one(url), url); send(200, r.data, r.type); },
      'GET /api/chat/tail': ({ url }) => chatTail(one(url), url),
      'POST /api/chat/approve': chatPost(async ({ data, via }, sendT) => {   // C3: an approval card's button (Approve once / Deny), as the owner - no model in between
        if (typeof data.id !== 'string' || !['approve', 'deny'].includes(data.verdict)) throw fail(400, 'id and verdict (approve | deny) are required');
        const c = await chatOf(projectOf(data));
        try { return sendT({ ok: true, ...(await c.decide(data.id, data.verdict, { via })) }); } catch (e) { throw actFail(e); }
      }),
      'POST /api/chat/undo': chatPost(async ({ data }, sendT) => sendT(await chatUndo(projectOf(data), data.line))),
      // META-CHAT-CONTROLS R1: the picker - this chat's executor (S1) / model / effort from the next turn (null = back to the Settings row) ...
      'POST /api/chat/pick': chatPost(async ({ data }, sendT) => {
        const v = {}; for (const k of ['executor', 'model', 'effort']) if (data[k] !== undefined) { if (data[k] !== null && typeof data[k] !== 'string') throw fail(400, `${k} must be a string or null`); v[k] = data[k]; }
        const c = await chatOf(projectOf(data));
        try { return sendT({ ok: true, status: c.pick(v) }); } catch (e) { if (e.status) throw fail(e.status, e.message); throw e; }
      }),
      // ... and "make this the default": the executor in use goes first in Settings › Controller executors, its model becomes chat_model when
      // it is the built-in Claude Code (the row's choices are Claude's models), the effort chat_effort (one source of truth); the pick is cleared
      // (the hub keeps an executor pick that has not taken the seat yet: it moves the chat at its next turn)
      'POST /api/chat/default': chatPost(async ({ data }, sendT) => {
        const p = projectOf(data), c = await chatOf(p), st0 = c.status(), list = chatConfig(p).list, ex = st0.executor;
        if (!ex) throw fail(400, `${st0.why} Pick an executor first to make it the default.`);
        const changes = { ...(list[0] === ex ? {} : { controller_executors: [ex, ...list.filter(n => n !== ex)] }), ...(ex === 'claude' && !p.executors?.[ex] ? { chat_model: st0.model } : {}), chat_effort: st0.effort };
        const r = await cx.use('settings').saveSettings(p, changes, cx.settingsState(p).version);
        return sendT({ ...r, status: c.pick({ executor: null, model: null, effort: null }) });
      }),
      // controller-window L2: the owner's Stop - the running turn ends (its turn line follows), the process stays; no turn running = 409
      'POST /api/chat/interrupt': chatPost(async ({ data, via }, sendT) => {
        const c = chats.get(projectOf(data).name);
        if (!c?.interrupt({ via })) throw fail(409, 'No turn is running: nothing to stop.');
        return sendT({ ok: true, status: c.status() });
      }),
      'POST /api/chat/send': chatPost(async ({ data, via }, sendT) => {
        if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 8000) throw fail(400, 'text is required (maximum 8000 characters)');
        const c = await chatOf(projectOf(data));
        try { return sendT(await c.send(data.text, { via })); } catch (e) { if (e.status) throw fail(e.status, e.message); throw e; }   // M1: a /to answers once delivered (its Norn line then on disk)
      }),
      'POST /api/checkin': free(async ({ data }) => {
        const p = projectOf(data);
        if (stopsCheckins(pauseOfP(p))) throw fail(409, 'Check-ins are paused. Resume them first.');
        if (cx.use('runs').lockFresh(p) || checkinStarting) throw fail(409, 'A check-in is already running or starting.');
        checkinStarting = true;
        try { return await platform.tick(p); } finally { const t = setTimeout(() => { checkinStarting = false; }, 5000); t.unref(); }
      }),
    },
    close: async () => { await Promise.allSettled([...making.values()]); await Promise.all([...chats.values()].map(c => c.close())); },   // a chat still making is closed too
    share: { IMAGE, pathOk, picOk, rootsOf, PIC_FAIL, chatFeed, get checkinStarting() { return checkinStarting; }, set checkinStarting(v) { checkinStarting = v; } },   // Docs' image check; the one path judge, the roots and their refusals (the reader); the one picture judge (the Inbox's pics); the state stream's chat feed; replyNow (inbox)
  };
};
