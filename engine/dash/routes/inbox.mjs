// The inbox's routes (PLAN-W9 3.4, stage D4; X2e: read by the controller window's inbox panel): its rows (GET /api/inbox: the setup, hold, speed, context, hand-edit, login,
// question, enforce, audit, fixer and Resolved rows), the prose renderer's keys - their one source, every page reads them as ctx.prose
// (readable-text S7) - and what a page's chips name (GET /api/prose, POST /api/prose/resolve: readable-text S2), the agents' mails (GET /api/mail:
// readable-text S8; X2d: the Records page's Mail kind), the owner's answer in a thread and the check-in
// that replies at once (replyNow), a directive, the first task, the taps on a draft (POST /api/audit: an audit hunk, POST /api/fixresult: a curated
// file), and the hand-edit card's take back / keep and its diff (regions.mjs
// files those two under lanes; the inbox panel's card is their caller). The world's needs by lane (laneNeeds, lanes.mjs worldOf) are written
// here. server.mjs loads it with every module of the folder; the core and the other pages take its share through cx.use('inbox'). The
// check-in flag is the controller's (/api/checkin is): read and set through cx.use('controller'). It imports neither server.mjs nor
// another route module.
import fs from 'node:fs';
import path from 'node:path';
import { recordsFile, RecordError, homeOf as homeIdOf, laneNameIn, laneHere, holdOnLane, holdWho, readEventsAsync, fold } from '../../lib/records.mjs';
import { idNum } from '../../lib/nid.mjs';
import { listMail } from '../../lib/mail.mjs';
import { heldEntry } from '../../lib/livestate.mjs';
import { possibleAnswers } from '../../lib/qreconcile.mjs';
import { messagesOf, seenOf, rulingOf, unanswered, pickOf, closingOf } from '../../lib/qthread.mjs';
import { hbPath, STALE_MS } from '../../lib/heartbeat.mjs';
import { githubRepo } from '../../lib/overlap.mjs';
import { tailA } from '../../lib/agents.mjs';
import { workInit, onWork } from '../../lib/progress.mjs';
import { loginHolds } from '../../lib/authguard.mjs';
import { gateFile, ticksCome } from '../../lib/gate.mjs';
import { newLaneAsync, LaneError } from '../../lib/lanenew.mjs';
import { proposalOf } from '../../lib/adopt.mjs';
import { readHoldAsync, holdItem, noticeMin } from '../../lib/holds.mjs';
import { handEdits, takeBack, keepEdit, handEditDiff } from '../../lib/handedits.mjs';
import { existsA, existsS, prime, readdirA } from '../../lib/fsnap.mjs';
import { answererOf } from '../home.mjs';
import { imagePaths } from '../../lib/pictext.mjs';
import { isNeed, needsYou } from '../terms.mjs';
import { docKey } from '../docparts.mjs';
import { repoFile } from '../../lib/testtimes.mjs';
import { projectHome } from '../../lib/monorepo.mjs';
import { enforceCardsAsync } from '../../lib/rules.mjs';
import { auditsView, auditInputs, acceptText } from '../../lib/audit.mjs';
import { placeText } from '../../lib/advisory.mjs';
import { dupOf, dupMessage } from '../../lib/dupdirs.mjs';
import { fixCards, fixInputs, verdictText } from '../../lib/fixer.mjs';
import { stopsCheckins } from '../../lib/pausemode.mjs';
import { FLAG_RANK } from '../../lib/ctxitems.mjs';
import { breachWords } from '../../lib/speedfix.mjs';
import { leadOf } from '../speedwatch.mjs';
import { unshaped, shapeWaits, UNSHAPED_WORDS } from '../../lib/runasks.mjs';
import { asksOwner } from '../../lib/qshown.mjs';

export default cx => {
  // the factory runs before the core's stores and timers exist: it sets up its own maps only; the speed watch and the check-in flag are
  // read on cx at the call (declared further down / reassigned), and the other pages (context, docs, shell) asked there too
  const { fail, kid, pick, one, st, stAsync, runsOf, policyOf, pauseOfP, pausedFiles, foreign, firstP, platform, pview, viewsA, rec, readA, str, FIRST_LANE } = cx;
  // The Inbox holds only what the owner must answer (a resolved Q is for information); its one count is terms.mjs needsYou, so Overview,
  // Inbox, Home and the project picker agree. A failing Inbox fails the route: "nothing needs you" would hide the very thing broken.
  // inbox-live S2: what answererOf (home.mjs) needs to say who answers a waiting Inbox message - the run records, a running
  // check-in's heartbeat time (the .hb file, as the Runs page) and its last tool (its transcript's open call: the progress tail, cached),
  // when the next check-in is due (the last tick or check-in + the scheduler's interval: a waiting message wakes the next tick; none while they are paused, nor where no scheduler ticks) and the reason none runs (a pause that stops check-ins, else
  // the skip of a tick newer than the message - the tick's own words). Every part it cannot read is null.
  const lazy = fn => { let v; return () => (v ??= fn()); };
  async function answerParts(p, s) {
    const runs = runsOf(s), ck = runs.filter(r => r.data?.kind === 'checkin'), live = ck.filter(r => r.state === 'running').at(-1);
    let beat = null, doing = null, due = null, why = null, last = null;
    if (live) {
      beat = await fs.promises.stat(hbPath(p.state, live.id)).then(x => new Date(x.mtimeMs).toISOString(), () => null);
      try { const f = await cx.use('runs').transcriptOf(live), w = f ? (await tailA(f, pview(f), workInit, onWork))?.c : null, o = w ? Object.values(w.open).at(-1) : null;
        doing = o ? `running ${o.name}` : w?.last ? 'thinking' : null; } catch { doing = null; }
    } else {
      const g = await readA(gateFile(p.state), '').then(x => { try { return JSON.parse(x); } catch { return null; } }), pz = pauseOfP(p);
      const every = await cx.tickMin(), t0 = [g?.last?.ts, ck.at(-1)?.created].map(x => Date.parse(x ?? '')).filter(Number.isFinite);
      if (stopsCheckins(pz)) why = pz.mode === 'all' ? 'everything is paused' : 'check-ins are paused';   // and none is due
      else { if (ticksCome(g, every) && t0.length) due = new Date(Math.max(...t0) + every * 60000).toISOString(); if (g?.last?.verdict === 'skip') last = g.last; }
    }
    return { runs, beat: () => beat, doing: () => doing, due, why, last };
  }
  const RESOLVED_MAX = 20;   // the Resolved view's newest answered / applied Qs per project
  // dash-speed S2: ONE Inbox row while any speed breach is open, over now or not (speedwatch.mjs): the leading breach (leadOf), the
  // others listed in it - one row per budget filled the Inbox badge with 19 rows the owner could not act on; machine-wide, so on the
  // first project's Inbox only. perf-decay
  // D1: an open breach whose value has come down says the value now and its worst (memory said 494 MB while the process held 165 MB).
  // perf-decay D2: the row is a need with two acts while no speed-fix lane works on it (ask): "Queue a fix lane" when a breach names a
  // cause and none is live (can_fix: the cause's words, the lane's stage), "Waive 7 days" on the title's breach; else it says why no lane
  async function speedRows(p) {
    if (p !== firstP()) return [];
    await cx.speed.ready;
    const bs = cx.speed.breaches(), w = leadOf(bs);
    if (!w) return [];
    const f = await cx.use('speed').fixView(p), others = bs.filter(b => b.budget !== w.budget), n = others.length, over = others.filter(b => b.over_now).length;
    return [{ type: 'speed', id: 'speed', project: p.name, budget: w.budget, route: w.route, value: w.value, worst: w.worst, limit: w.limit, unit: w.unit, since: w.since, created: w.since,
      title: breachWords(w), measured_at: w.run ?? null, more: n ? ` and ${n} more${over === n ? '' : over ? `, ${over} of them` : ', not'} over now` : '',
      others: others.map(b => ({ words: breachWords(b), measured_at: b.run ?? null })),
      ask: !f.live, can_fix: f.can_fix, fix: f.live, target: f.target, cause: f.cause, why: f.why, last: f.last, refused: f.refused }];
  }
  // context-breakdown S7 (PLAN 5): ONE information row per project while a role of its Context view has an open flag - the worst in the
  // title, the others folded, a link to the tab. From the view this process keeps (the scan's; never a scan, a file or a transcript here):
  // before the project's first scan since start, no row. It asks nothing (terms.mjs isNeed: no need, no badge), like the speed row.
  function contextRows(p) {
    const c = cx.use('context').ins.get(p.name), fl = Object.values(c?.v?.measured?.flags || {}).flat().sort((a, b) => FLAG_RANK[a.kind] - FLAG_RANK[b.kind] || (b.never_tokens ?? 0) - (a.never_tokens ?? 0));
    return fl.length ? [{ type: 'context', id: 'context-' + p.name, project: p.name, kind: fl[0].kind, title: `${p.name}: ${fl[0].words}`, others: fl.slice(1).map(x => x.words), created: c.iso }] : [];
  }
  // dash-speed S11f (RM-b-82): the Inbox's pieces kept, not its answer (its reply and hold lines read the clock). inbox(p) feeds the strip,
  // Lanes, Home, the project picker and the Inbox: about 40 ms of each warm answer on live state. A card set is built again only when
  // the records it reads (key: audit.mjs auditInputs, fixer.mjs fixInputs) or the stat of a file it read changed. The stats come before
  // the reads, which are made here and not taken from the request's snapshot (primed before the stats): a write between them leaves a
  // newer text under an older stat, and the next call builds again. A file first read inside a build (a hunk's target file) is in the
  // next call's stats, so a new card set costs one more build.
  const kept = new Map();   // piece + project state -> { k, v, more: the files the build read past its own list }
  async function keep(id, key, files, build) {
    const e = kept.get(id), all = [...new Set([...files, ...(e?.more ?? [])])], k = `${key}\n${(await Promise.all(all.map(cx.statSig))).join('|')}`;
    if (e?.k === k) return e.v;
    const texts = new Map(await Promise.all(all.map(async f => [f, await fs.promises.readFile(f, 'utf8').then(t => t.replace(/^\uFEFF/, ''), () => null)]))), seen = new Set();
    const v = build(f => { seen.add(f); if (texts.has(f)) return texts.get(f);
      try { return fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; /* missing or unreadable: the card says the file is not there (fixer.mjs hunkMisfit), as before */ } });
    kept.set(id, { k, v, more: [...seen].filter(f => !files.includes(f)) });
    return v;
  }
  // the drafts that wait for the owner's tap: the audit's hunks, the curated files. The rows and the taps read the same two sets
  const auditCards = (p, items) => { const a = auditInputs(items); return keep(`audit ${p.state}`, `${p.root}\n${a.key}`, a.notes, read => auditsView(p, items, { readNotes: read }).cards); };
  const curateCards = (p, items) => { const c = fixInputs(items); return keep(`fix ${p.state}`, `${p.root}\n${c.key}`, c.notes, read => fixCards(items, { root: p.root, readNotes: f => read(f) ?? '', readFile: read })); };
  // the fold's items -> possibleAnswers by Q, and the questions the Inbox lists: pure on the fold (a write folds a new object); the walk over
  // every item was 4 ms of each call on live state. held: a closed thread whose closing reply waits for the owner's seen (qthread.mjs
  // closingOf); resolved: the newest answered / applied, not held
  const answersK = new WeakMap(), questionsK = new WeakMap();
  const questionsOf = items => questionsK.get(items) ?? questionsK.set(items, (qs => { const held = qs.filter(q => closingOf(q));
    return { open: qs.filter(q => q.state === 'open'), held, resolved: qs.filter(q => ['answered', 'applied'].includes(q.state) && !held.includes(q)).sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, RESOLVED_MAX) }; })(Object.values(items).filter(i => i.kind === 'question'))).get(items);
  // pictures-view S1: the pictures a text or an option names, judged by the one judge (routes/controller.mjs picOk, GET /api/file's own):
  // shown = the real paths the page loads through /api/file; out = the base name and why of each refused one (its path never reaches the page)
  async function picsOf(roots, paths) {
    const r = await Promise.all(paths.map(x => cx.use('controller').picOk(roots, x)));
    return { shown: r.filter(x => x.real).map(x => x.real.split('\\').join('/')), out: r.flatMap((x, i) => (x.why ? [{ name: String(paths[i]).split(/[\\/]/).pop(), why: x.why }] : [])) };
  }
  // a question row's pictures: its body's (the row's pics), each thread message's with text, each option's (the record's images: norn_order
  // attach writes them; then, S5, the paths its text and cost name, once each); one naming none carries no pics. roots: read once per answer, and only when something names a picture
  async function qPics(q, roots) {
    const own = async paths => (paths.length ? { pics: await picsOf(await roots(), paths) } : {});
    return { ...await own(imagePaths(q.data.body)), thread: await Promise.all(messagesOf(q).map(async m => ({ ...m, ...(m.text ? await own(imagePaths(m.text)) : {}) }))),
      options: await Promise.all((q.data.options ?? []).map(async ({ images, ...o }) => ({ ...o, ...await own([...new Set([...(Array.isArray(images) ? images : []), ...imagePaths(o.text), ...imagePaths(o.cost)])]) }))) };
  }
  const laneNeeds = new Map();   // p.name -> { lane: [ids] }: the Inbox's rows that name a lane, as inbox(p) last left them (lanes.mjs worldOf's needs)
  async function inbox(p) {
    const s = await stAsync(p), qs = questionsOf(s.items), out = [], home = homeIdOf(p.state), laneOf = i => laneHere(i, home, s.items);
    // META-ADOPT A3: ONE needs-you row while a drafted setup has parts to review (not one per missing thing)
    if (await existsA(recordsFile(p.state, 'proposal'))) {   // its own file (adopt.jsonl): not in the loadState fold
      const P = proposalOf(p.state);
      if (P?.state === 'open' && P.draft && P.undecided.length)
        out.push({ type: 'setup', id: P.id, project: p.name, title: `Review the draft setup (${P.undecided.length} part${P.undecided.length === 1 ? '' : 's'})`, created: P.created });
    }
    // one row while all queued work has waited on one machine-level hold past policy.holds.notice_min (gone with the tick's hold.json)
    { const m = policyOf(p), h = holdItem(await readHoldAsync(p.state),{ min: noticeMin(m.policy), reading: cx.use('shell').readingOf(p, m), project: p.name });
      if (h) out.push(h); }
    out.push(...await speedRows(p), ...contextRows(p));
    // GAP-8 (handedits.mjs): a generated file edited by hand is no longer regenerated - one row each (take it back / keep mine)
    for (const e of await handEdits(p.state)) if (!e.kept) out.push({ type: 'handedit', id: 'edit-' + path.basename(e.file), project: p.name, file: e.file.replace(/\\/g, '/'), created: e.edited, generated: e.generated,
      verdict: e.verdict, recommend: e.recommend, why: e.why, lines: e.lines, diff: e.diff,   // RM-35: what changed and who probably did it
      title: `${path.basename(e.file)} changed outside Norn: Norn has stopped updating it` });
    // OOTB-R2 N-5: runs held for a login that is down = ONE needs-you row per harness, carrying the command the human runs
    for (const h of loginHolds(p.state, runsOf(s), { entryOf: x => p.executors?.[x] }))
      out.push({ type: 'login', id: 'login-' + h.harness, project: p.name, harness: h.harness, cls: h.cls, command: h.command, runs: h.runs, line: h.line, created: h.since,
        title: h.title });   // META-AUTH-VENDOR: a vendor hold names the incident and says no login is needed
    const ans = lazy(() => answerParts(p, s)), roots = lazy(() => cx.use('controller').rootsOf(p));   // pictures-view S1: roots once per answer (show-roots R1: once per fold, async)   // inbox-live S2: read once per project, and only when a message waits
    const pa = answersK.get(s.items) ?? answersK.set(s.items, new Map(possibleAnswers(s.items, laneOf).map(x => [x.q, x]))).get(s.items);   // META-Q-RECONCILE R1: the hint "already answered in DEC-m"
    // held-reply S1 (DIR-b-39): a check-in skips a held lane - the line under its question's waiting words names the holder instead
    const holdOnQ = q => { const h = holdOnLane(s.items, q, Date.now(), home); return h && { who: holdWho(h), until: h.until, why: h.why }; };
    // INBOX-REPLIES: + the source the options came from, the thread (owner messages, controller replies, revisions), the ruling to confirm;
    // inbox-thread S3: a seen mark is no message - it reaches the page in the line under the thread (reply.seen: who saw it, when)
    // AS4 (RM-b-122): a run's ruling with no options is the controller's to shape first (runasks.mjs shapeWaits): no row, so no count
    // either (needsYou, the lanes' needs); past UNSHAPED_MAX_MS it is listed as it is, its head saying so
    for (const q of qs.open) { if (shapeWaits(q) || !asksOwner(s, q)) continue; const w = unanswered(q); out.push({ type: 'question', id: q.id, project: p.name, lane: laneOf(q), ...foreign(p, s, q.id), title: q.data.title, body: q.data.body ?? null, recommend: q.data.recommend ?? null, recommend_none: q.data.recommend_none ?? null, class: q.data.class ?? null, created: q.created,
      origin: q.data.origin ?? null, ...(unshaped(q) ? { unshaped: UNSHAPED_WORDS } : {}), ...await qPics(q, roots), waiting: w.length, reply: w.length ? await ans().then(a => answererOf({ ...a, since: w[0].ts, seen: seenOf(q), why: a.why ?? (a.last && a.last.ts >= w[0].ts ? a.last.why ?? null : null), hold: holdOnQ(q) })) : null, proposal: rulingOf(q),
      ...(pa.has(q.id) ? { answered_by: { id: pa.get(q.id).dec, words: pa.get(q.id).words, why: pa.get(q.id).why } } : {}) }); }
    // inbox-thread S7 (the kept closed thread): a Q closed after the owner wrote in it, whose closing reply he has not seen (qthread.mjs
    // closingOf), stays a question here - resolved, with its answer and that reply - until his "Got it" (/api/answer seen); it needs him
    // like any question (terms.mjs isNeed: one count), and it is not also under Resolved
    for (const q of qs.held) out.push({ type: 'question', resolved: true, id: q.id, project: p.name, lane: laneOf(q), ...foreign(p, s, q.id), title: q.data.title, body: q.data.body ?? null,
      state: q.state, recommend: q.data.recommend ?? null, origin: q.data.origin ?? null, created: q.created, updated: q.updated, answer: q.answer,
      ...await qPics(q, roots), closing: closingOf(q), waiting: 0, reply: null, proposal: null });
    // META-TEND P3: the repeat detector's approval cards (one per cluster, ranked): approve = a directive the check-in turns into a brief
    for (const c of await enforceCardsAsync(p.state, s.items)) out.push({ type: 'enforce', id: c.id, project: p.name, title: c.why, card: c, approve: c.approve, asked: c.asked, created: null });
    // META-TEND P5: the vendor audit's hunks - one card each (accept = a decision + a directive: the check-in applies it; decline = a decision)
    for (const c of await auditCards(p, s.items)) out.push({ type: 'audit', id: c.id, project: p.name, title: c.why, card: c, created: null });
    // a curation's result: one card per run (each file's whole change; Apply all / Skip this file / Discard)
    for (const c of await curateCards(p, s.items)) out.push({ type: 'fixresult', id: c.run, project: p.name, title: `Curation of ${c.curate}: ${c.n} hunk(s) in ${c.files.length} file(s)`, card: c, created: c.created });
    // answered here, its home has not written it yet (qshown.mjs): it asks nobody any more, so it stands first among the resolved ones and says what it waits for. In the open list it read
    // "open" and counted as a question that needs the owner, who had just answered it
    for (const q of qs.open.filter(q => !asksOwner(s, q))) { const e = s.pending[q.id].findLast(x => x.ev === 'answer');
      out.push({ type: 'resolved', id: q.id, project: p.name, lane: laneOf(q), ...foreign(p, s, q.id), title: q.data.title, state: 'answered', origin: q.data.origin ?? null, answer: e.data, ...await qPics(q, roots), updated: e.ts }); }
    // INBOX-REPLIES: the Resolved view - answered / applied Qs, newest first, each with its thread kept (for information: never a need)
    for (const q of qs.resolved)
      out.push({ type: 'resolved', id: q.id, project: p.name, lane: laneOf(q), title: q.data.title, state: q.state, origin: q.data.origin ?? null, answer: q.answer, ...await qPics(q, roots), updated: q.updated });
    // the world's needs (worldOf): the rows that need the owner, by the lane they name - a lane with one is in Needs you
    const needs = {}; for (const i of out) if (i.lane && isNeed(i)) (needs[i.lane] ??= []).push(i.id);
    laneNeeds.set(p.name, needs);
    return out;
  }
  // RM-30 S1: the project's GitHub repo for the prose renderer's PR / commit links; the origin is read once per root, by the refresher
  // (a GET before its answer links nothing)
  const repoOf = new Map();
  const repoSlug = p => repoOf.get(p.root) ?? null;
  const repoRead = p => { if (!repoOf.has(p.root)) repoOf.set(p.root, kid('git', ['-C', p.root || '.', 'remote', 'get-url', 'origin'], { timeout: 5000 }).then(out => githubRepo(String(out).trim()), () => null)); };
  // readable-text S2 (GET /api/prose): the keys alone - the lane names, the homes (this one and every home an id of the records names: "b/ci-fix"
  // and "home b" are marked for a known home only) and the repo; from the fold and the refresher's origin, so no process start and no log read
  const HOME_IN = /^[A-Z]+-([a-z][a-z0-9]{0,15})-\d+$/;
  async function keysOf(p) {
    const home = homeIdOf(p.state)?.id, items = (await stAsync(p)).items, lanes = Object.values(items).filter(i => i.kind === 'lane').map(i => laneNameIn(i.id, home));
    return { lanes, homes: [...new Set([home, ...Object.keys(items).map(id => HOME_IN.exec(id)?.[1])].filter(Boolean))].sort(), repo: await repoSlug(p) };
  }
  // paths as written -> { path: Docs key } for those the Docs reader holds (a scan row or a project doc; a bare name only when one such file has it)
  function docsOf(p, want) {
    const docs = {}; if (!want.length) return docs;
    const { insCache } = cx.use('context'), { docsList, fwdLow } = cx.use('docs');   // the scan's files (the kept view: no ask, dash-process P3) and the project's docs
    const rows = [...(insCache(p).v?.rows || []).filter(r => r.exists).map(r => ({ key: r.id, path: r.path })), ...docsList(p).filter(d => d.exists).map(d => ({ key: docKey(d.i), path: d.path }))];
    const byPath = new Map(rows.map(r => [fwdLow(r.path), r.key])), byName = new Map();
    for (const r of rows) { const b = path.posix.basename(fwdLow(r.path)); byName.set(b, byName.has(b) ? null : r.key); }   // a name two files share opens neither
    for (const w of want) { const k = /[\\/]/.test(w) ? byPath.get(fwdLow(path.resolve(p.root || '.', w))) : byName.get(w.toLowerCase()); if (k) docs[w] = k; }
    return docs;
  }
  // readable-text S2 (POST /api/prose/resolve): what a page drew and had no key for. A path: its Docs key as above, else a file of the repo as
  // { code: repo-relative path } (what Code's &file= and /api/source take; testtimes.repoFile: nothing outside the repo or under .git), else
  // (S7) a bare name the one file of the Code page's index that carries it (cx.use('code').fileByName), else null - it stays a copy chip.
  // A GRD id: the run it was raised on, else null.
  async function resolve(p, paths, grd) {
    const docs = docsOf(p, paths), repo = p.root ? projectHome(p) : null, root = repo && await fs.promises.realpath(repo).catch(() => null);
    const items = grd.length ? fold(await readEventsAsync(recordsFile(p.state, 'guard'))).items : {};   // guard.jsonl: its own file, not in the loadState fold
    const code = w => { const rel = path.isAbsolute(w) || /^[a-z]:[\\/]/i.test(w) ? path.relative(root, w) : w, real = repoFile(root, rel); return real ? { code: path.relative(root, real).split(path.sep).join('/') } : null; };
    const named = root && paths.some(w => !/[\\/]/.test(w)) ? await cx.use('code').fileByName(p) : null, byName = w => (named?.get(w) ? code(named.get(w)) : null);
    return { paths: Object.fromEntries(paths.map(w => [w, docs[w] ? { doc: docs[w] } : root ? code(w) ?? byName(w) : null])),
      grd: Object.fromEntries(grd.map(id => [id, (items[id]?.kind === 'guard' && items[id].data?.run) || null])) };
  }
  const listOf = (data, k, re) => { const v = data[k] ?? [];
    if (!Array.isArray(v) || v.length > 200 || v.some(x => typeof x !== 'string' || !re.test(x))) throw fail(400, `${k} must be a list of at most 200 ${k === 'grd' ? 'GRD ids' : 'paths'}`);
    return [...new Set(v)]; };
  // readable-text S8 (DEC-b-391): the agents' mail, read-only - X2d: the Records page's Mail kind (pages/ledger.mjs recordsLoad), read only
  // while Mail is on; the Inbox's answer carries none. The logs are the store's (server.mjs logsOf holds every records file);
  // what no store holds is primed on fs.promises first, as loadStateAsync does - home.json too: listMail asks for the home once per mail
  // (205 ms on 1,425 mails read from disk, 18 ms primed). Newest first by creation (ids of two homes do not sort by time).
  const MAIL_LIMIT = 50, MAIL_MAX = 500, MAIL_ID = /^MAIL-(?:[a-z][a-z0-9]{0,15}-)?\d+$/;
  async function mailPrimed(p) {
    const hs = (await readdirA(path.join(p.state, 'homes'))).filter(d => d.isDirectory()).map(d => path.join(p.state, 'homes', d.name));
    await prime({ files: [recordsFile(p.state, 'mail'), path.join(p.state, 'relay.jsonl'), path.join(p.state, 'home.json'), ...hs.flatMap(d => [path.join(d, 'mail.jsonl'), path.join(d, 'relay.jsonl'), path.join(d, 'seen.json')])].filter(x => !heldEntry(x)) });
  }
  const mailRows = async p => { await mailPrimed(p);
    return listMail(p.state).map(m => ({ id: m.id, project: p.name, from: m.from, to: m.to, subject: m.subject, state: m.state, urgent: m.urgent, created: m.created, body: m.body, where: m.where })); };
  // INBOX-REPLIES: start the check-in that replies in a Q's thread now; a running one (or a pause) leaves it to the next tick
  async function replyNow(p) {
    if (pausedFiles(p).some(existsS)) return 'paused';
    if (cx.use('runs').lockFresh(p) || cx.use('controller').checkinStarting) return 'next';
    cx.use('controller').checkinStarting = true;   // its share's setter: the one flag /api/checkin reads too
    try { await platform.tick(p); return 'started'; } catch { return 'next'; /* the tick did not start: the next scheduled check-in replies */ } finally { const t = setTimeout(() => { cx.use('controller').checkinStarting = false; }, 5000); t.unref(); }
  }
  return {
    routes: {
      'GET /api/inbox': async ({ url }) => { const items = (await Promise.all(pick(url, { all: true }).map(inbox))).flat();
        return { items, needs_you: needsYou(items), stale_ms: STALE_MS }; },   // stale_ms: the Runs page's stale mark, for the Inbox's stall line
      // the named mail (id: a MAIL chip followed) is listed past the limit, so the page can show it
      'GET /api/mail': async ({ url }) => { const ps = pick(url, { all: true }), q = url.searchParams, limit = q.has('limit') ? Number(q.get('limit')) : MAIL_LIMIT, id = q.get('id');
        if (!Number.isInteger(limit) || limit < 1 || limit > MAIL_MAX) throw fail(400, `limit must be a whole number from 1 to ${MAIL_MAX}`);
        if (id !== null && !MAIL_ID.test(id)) throw fail(400, 'id must be a MAIL-n');
        const all = (await Promise.all(ps.map(mailRows))).flat().sort((a, b) => String(b.created).localeCompare(String(a.created)) || idNum(b.id) - idNum(a.id)), mails = all.slice(0, limit);
        const named = id && !mails.some(m => m.id === id) ? all.find(m => m.id === id) : null;
        return { mails: named ? [...mails, named] : mails, n: all.length, limit, max: MAIL_MAX }; },
      'GET /api/prose': async ({ url }) => keysOf(one(url)),
      'POST /api/prose/resolve': async ({ data }) => resolve(cx.projectOf(data), listOf(data, 'paths', /^[^\0]{1,1000}$/), listOf(data, 'grd', /^GRD-(?:[a-z][a-z0-9]{0,15}-)?\d+$/)),
      'GET /api/handedit/diff': async ({ url }) => {   // RM-35: last written by Norn vs now, for the diff viewer
        try { return await handEditDiff(one(url).state, url.searchParams.get('file') || ''); } catch (e) { if (e.code === 409) throw fail(409, e.message); throw e; }
      },
      'POST /api/answer': async ({ data }) => { const p = cx.projectOf(data);
        if (data.from !== undefined) {   // META-Q-RECONCILE R1: "already answered in DEC-m" - the owner words the DEC recorded
          if (typeof data.from !== 'string' || !/^DEC-(?:[a-z][a-z0-9]{0,15}-)?\d+$/.test(data.from)) throw fail(400, 'from must be a DEC-n');
          return rec(p, { kind: 'question', ev: 'answer', id: String(data.id), by: 'dashboard', data: { from: data.from } });
        }
        const id = String(data.id), q = st(p).items[id];
        if (data.seen !== undefined) {   // inbox-thread S7: "Got it" - the owner read the reply that closed his thread (his seen on it: records.mjs)
          const C = closingOf(q);
          if (!C || C.seq !== data.seen) throw fail(409, `${id} has no such unread closing reply any more (you saw it, or a newer reply came). Reload.`);
          return rec(p, { kind: 'question', ev: 'seen', id, by: 'dashboard', data: { seq: C.seq } });
        }
        if (data.ruling !== undefined) {   // INBOX-REPLIES: the owner's one tap on the ruling the controller proposed from their words
          const P = rulingOf(q);
          if (!P || P.seq !== data.ruling) throw fail(409, `${id} has no such proposed ruling any more (a newer message or reply). Reload.`);
          return rec(p, { kind: 'question', ev: 'answer', id, by: 'dashboard', data: { text: `Rule: ${P.key ? `(${P.key}) ` : ''}${P.text} - yes`, via: 'dashboard', ruling: P.seq, ...(P.key ? { choice: P.key } : {}) } });
        }
        const text = str(data.text, 'Answer', 4000);
        if (data.choice !== undefined && typeof data.choice !== 'string') throw fail(400, 'choice must be a string');
        // INBOX-REPLIES: typed words are a message to the controller, not a ruling - unless they are a bare option key ("b", "(b)").
        // The message goes in the Q's thread (it stays open) and a check-in starts at once to reply, so the owner does not wait a tick.
        const choice = data.choice || (q?.kind === 'question' ? pickOf(text, q.data.options) : null);
        if (choice) {
          const r = await rec(p, { kind: 'question', ev: 'answer', id, by: 'dashboard', data: { text, via: 'dashboard', choice } });
          try { await platform.tick(p); } catch { /* the scheduled tick applies it then */ }   // item 8 (MAIL-9 d): an answer starts a tick at once
          return r;
        }
        const r = await rec(p, { kind: 'question', ev: 'say', id, by: 'dashboard', data: { text, via: 'dashboard' } });
        return { ...r, said: true, reply: await replyNow(p) };
      },
      // META-TEND P5: an audit hunk card's tap - accept (a decision + the directive the check-in applies) or decline (a decision)
      'POST /api/audit': async ({ data }) => { const p = cx.projectOf(data);
        if (!['accept', 'decline'].includes(data.verdict)) throw fail(400, 'verdict must be accept or decline');
        const c = (await auditCards(p, st(p).items)).find(x => x.id === data.id);
        if (!c) throw fail(409, 'That hunk is no longer open (decided already). Reload.');
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'audit', advisory: c.id, question: `audit hunk ${c.id} (${c.run}): ${placeText(c.places[0])}`,
          choice: data.verdict === 'accept' ? 'accepted: apply the hunk' : 'declined: keep the text', why: c.why } });
        const d = data.verdict === 'accept' ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: acceptText(c).slice(0, 4000), via: 'dashboard' } }) : null;
        return { ...r, directive: d?.id ?? null };
      },
      // a curated file's card: Apply all (less the skipped files) or Discard = ONE decision, with Apply also ONE directive (as an accepted audit hunk). Either way its order is done
      'POST /api/fixresult': async ({ data }) => { const p = cx.projectOf(data), { items } = st(p);
        if (!['apply', 'discard'].includes(data.choice)) throw fail(400, 'choice must be apply or discard');
        const c = (await curateCards(p, items)).find(x => x.run === String(data.run));
        if (!c) throw fail(409, 'That result is decided already. Reload.');
        if (data.choice === 'apply' && c.state !== 'ready') throw fail(409, 'The run drafted nothing that applies: there is nothing to apply.');
        const skip = (Array.isArray(data.skip) ? data.skip.map(String) : []).filter(x => c.files.some(f => f.file === x));
        const n = c.files.filter(f => !skip.includes(f.file)).reduce((a, f) => a + f.n, 0), choice = data.choice === 'apply' && n ? 'apply' : 'discard';
        const r = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: 'fixall-result', directive: c.directive, run: c.run, choice, skipped_files: skip,
          question: `Curation of ${c.curate} (${c.run}, ${c.directive}): ${c.n} hunk(s) in ${c.files.length} file(s)`,
          why: choice === 'apply' ? `The owner applies ${n} hunk(s)${skip.length ? `; skipped: ${skip.join(', ')}` : ''}.` : c.state === 'declined' ? `The run changed nothing: ${c.why}`.slice(0, 600) : 'The owner discards the draft: nothing changes.' } });
        const text = verdictText(c, { choice, skip }), d = text ? await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text: text.slice(0, 4000), via: 'dashboard' } }) : null;
        if (items[c.directive].state === 'active') await rec(p, { kind: 'directive', ev: 'done', id: c.directive, by: 'dashboard', data: { refs: [r.id] } });
        return { ...r, directive: d?.id ?? null };
      },
      'POST /api/first-task': async ({ data }) => { const p = cx.projectOf(data);   // META-OOTB F-1: the owner's first task = a directive + lane `first` + its worktree / branch / brief
        const text = str(data.text, 'Task', 4000);
        try { const r = await newLaneAsync(p, { name: data.lane === undefined ? FIRST_LANE : String(data.lane), task: text, by: 'dashboard' }); await viewsA(p); return { ok: true, ...r }; }
        catch (e) { if (e instanceof LaneError) throw fail(e.code === 1 ? 500 : 400, e.message); if (e instanceof RecordError) throw fail(409, e.message); throw e; }
      },
      // gap #5: a restatement of an active directive = 409 carrying the match (dup: the page says it in plain words and offers Open DIR-n /
      // Replace it with this wording); new: true creates it anyway, replace: DIR-n creates it and supersedes DIR-n by it (both recorded).
      // card: the repeat detector's card this approves (rules.mjs askedBy closes the card on it)
      'POST /api/directive': async ({ data }) => { const p = cx.projectOf(data);
        const text = str(data.text, 'Directive', 4000), dup = dupOf(st(p).items, text), card = /^A-[0-9a-f]{10}$/.test(data.card ?? '') ? data.card : null;
        const replace = data.replace == null ? null : String(data.replace), old = replace ? st(p).items[replace] : null;
        if (replace && !(old?.kind === 'directive' && old.state === 'active')) throw fail(400, `${replace} is not an active directive`);
        if (dup && data.new !== true && !replace) throw Object.assign(fail(409, dupMessage(dup, 'new: true')), { body: { dup: { id: dup.id, line: dup.line, why: dup.why } } });
        const r = await rec(p, { kind: 'directive', ev: 'create', by: 'dashboard', data: { text, via: 'dashboard', ...(card ? { card } : {}), ...(dup && dup.id !== replace ? { distinct_from: [dup.id] } : {}) } });
        if (replace) await rec(p, { kind: 'directive', ev: 'supersede', id: replace, by: 'dashboard', data: { by: r.id, why: 'restated: replaced by this wording from the dashboard' } });
        return { ...r, ...(replace ? { superseded: replace } : {}) };
      },
      'POST /api/handedit': async ({ data }) => { const p = cx.projectOf(data);   // GAP-8: "Let Norn take it back" (a .bak of the hand text, then the views rewritten) or "Keep my version"
        if (!['takeback', 'keep'].includes(data.choice)) throw fail(400, 'choice must be takeback or keep');
        if (typeof data.file !== 'string' || !data.file) throw fail(400, 'file is required');
        try {
          if (data.choice === 'keep') return { ok: true, ...(await keepEdit(p.state, data.file)) };
          const r = await takeBack(p.state, data.file), v = await viewsA(p);
          return { ok: true, ...r, regenerated: v.written.some(f => path.resolve(f) === path.resolve(r.file)) };
        } catch (e) { if (e.code === 409) throw fail(409, e.message); throw e; }
      },
    },
    refresh: p => repoRead(p),   // the origin read once per root (a git child): the refresher's step, at the place it had in the core's list
    share: { inbox, lazy, laneNeeds },
  };
};
