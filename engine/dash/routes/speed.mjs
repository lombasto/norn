// The server's own timings (dash-latency, dash-speed S2; W9D10 moved their routes off server.mjs): GET /api/speed (every budget with its
// value, the open breaches), GET /api/timing (the slow requests and loop stalls of the ring, the file they go to) and the test-only
// GET /api/test/block (a loop block: o.testBlockMs caps it; unset, it is no route). The speedwatch and the timing ring run in the core:
// every request passes through them, and close() stops them after the children; the ring's log (timingLog) is declared here, for
// server.mjs's line cap. None reads project state: no snapshot is primed.
// perf-decay D5: POST /api/speed/paint, the page's click-to-paint of one tab switch, judged per tab by the watcher (`paint <tab>`).
// perf-decay D2 (filed S3, DEC-b-183): the urge. On the first project (the one whose Inbox shows the breach), the refresher's step queues
// ONE speed-fix lane for the worst open breach that names a cause (lib/speedfix.mjs), P2, never a second while one is live, each breach
// once (a lane that ended with the budget still over waits for the owner's tap, not for a loop of runs); AUTO_QUEUE is its one switch.
// POST /api/speed/fix is the Inbox's "Queue a fix lane", POST /api/speed/waive its "Waive 7 days" (a waive row and a decision record).
// The lane is made and its run queued through the CLI (`norn lane new`, `norn run --queue`: the same checks as a hand queue);
// o.speedFixCli is a test's CLI (the real one would queue a real run).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandLate } from '../../lib/config.mjs';
import { SPEED_FIX_LANE, AUTO_QUEUE, WAIVE_DAYS, causeOf, stageOf, fixRuns, scopeOf, briefText, breachWords } from '../../lib/speedfix.mjs';

const ROUTES_DIR = path.dirname(fileURLToPath(import.meta.url)), D = 864e5;
const ratio = b => (b.limit ? b.value / b.limit : b.value > 0 ? Infinity : 0);
/** dash-latency's timing log, the core's (server.mjs): the rings of the last 100 slow requests and stalls (recent: the last 50 requests,
 *  a stall names them), and file() (null before listen: the ring only, A-21). PR #646 CI (windows): a row is held in memory and appended
 *  on the dashboard's minute (everyMs: o.speedEvalMs, the watcher's clock; 0 = a test drives it: at close only) and at close, never on the
 *  request that noticed it: a stall of a loaded runner's own is read at the next request's check, so a per-row append made the log file in
 *  the middle of a free POST /api/speed/paint (and one append per row under load). A failed append: the ring keeps each row, /api/timing
 *  says the file missed it. -> { slow, stalls, recent, lost, error, note(kind, row), flush(), close() } */
export function timingLog(file, everyMs) {
  const t = { slow: [], stalls: [], recent: [], pending: [], writes: Promise.resolve(), lost: 0, error: null };
  t.note = (k, e) => { const a = t[k]; a.push(e); if (a.length > 100) a.shift(); t.pending.push(JSON.stringify({ kind: k, ...e })); };
  t.flush = () => { const rows = t.pending.splice(0), f = file(); if (!rows.length || !f) return t.writes;
    return (t.writes = t.writes.then(() => fs.promises.appendFile(f, rows.join('\n') + '\n')).catch(x => { t.lost += rows.length; t.error = String(x.message).slice(0, 200); })); };
  const timer = everyMs === 0 ? null : setInterval(t.flush, everyMs ?? 60000); timer?.unref();
  t.close = () => { clearInterval(timer); return t.flush(); };
  return t;
}
export default cx => {
  const { o, fail, firstP, stAsync, rec, metaCli, cliFail } = cx, bare = fn => Object.assign(fn, { stateless: true });
  // the route modules' texts, read once (the brief's Scope: the module that declares a route); off the request path, in the urge only
  let routeTexts = null;
  const routeFiles = async () => (routeTexts ??= new Map(await Promise.all((await fs.promises.readdir(ROUTES_DIR)).filter(f => f.endsWith('.mjs'))
    .map(async f => [`engine/dash/routes/${f}`, await fs.promises.readFile(path.join(ROUTES_DIR, f), 'utf8')]))));
  // only the machine's own dashboard queues (server.mjs registers it: o.metaRoot, not registered: false); a second one over the same
  // state (dash-prof, the bench's, a test's without a CLI of its own) never does: two would race to queue, a test would start a real CLI
  const queueCli = o.speedFixCli ?? (o.metaRoot && o.registered !== false ? metaCli : null);
  let asking = false;   // a queue in flight (its run is not recorded yet): a second tap or refresher turn waits for it
  const refused = new Map();   // stage -> the CLI's refusal: the auto-queue does not ask again; the owner's tap does
  /** the urge's view for project p: the open breaches worst first, the one a lane would fix (the worst that names a cause) and why none
   *  would. -> { live: { id, state } | null, target: { breach, cause, stage } | null, why, runs } */
  async function fixOf(p) {
    await cx.speed.ready;
    const runs = fixRuns((await stAsync(p)).items), live = runs.live ? { id: runs.live.id, state: runs.live.state } : null, bs = cx.speed.breaches().sort((a, b) => ratio(b) - ratio(a));
    if (!bs.length) { const s = cx.speed.starved(); return { live, target: null, runs, why: `no breach is open${s.n ? `; ${s.n} starved late ticks in ${s.h} h are the machine's other work, not Norn's code: no lane` : ''}` }; }
    const cs = cx.speed.causes(), judged = bs.map(b => ({ breach: b, ...causeOf(b, cs) })), hit = judged.find(x => x.cause);
    return { live, runs, target: hit ? { breach: hit.breach, cause: hit.cause, stage: stageOf(hit.breach) } : null, why: hit ? null : judged[0].why, judged };
  }
  /** queue the lane for f.target (by: dashboard for a tap, the auto-queue's own words in its brief) -> { run } or throws fail(409 | 4xx) */
  async function queue(p, f) {
    if (f.live) throw fail(409, `${SPEED_FIX_LANE} ${f.live.id} is ${f.live.state}: one fix lane at a time`);
    if (!f.target) throw fail(409, f.why);
    if (asking) throw fail(409, 'a speed-fix lane is being queued: one fix lane at a time');
    if (!queueCli) throw fail(409, "this dashboard is not the machine's own (norn dash): it queues no lane");
    asking = true;
    try {
      // `norn lane new` takes --project only (its project selects the state); `norn run --queue` takes both
      const { breach: b, cause, stage } = f.target, cli = queueCli, loc = ['--project', p.file, '--state', p.state];
      const notes = p.lane_defaults?.notes ? path.resolve(expandLate(p.lane_defaults.notes, { lane: SPEED_FIX_LANE })).replace(/\\/g, '/') : null;
      const brief = path.join(path.resolve(p.briefs_dir || path.join(p.state, 'briefs')), `${SPEED_FIX_LANE}-${stage}-brief.md`);
      const others = cx.speed.breaches().filter(x => x.budget !== b.budget).map(breachWords);
      await fs.promises.mkdir(path.dirname(brief), { recursive: true });
      await fs.promises.writeFile(brief, briefText(b, cause, { stage, scope: scopeOf(cause, await routeFiles()), others, project: p.name, notes, root: cx.metaRootDir ? cx.fwdP(cx.metaRootDir) : null }));
      const l = await cli(['lane', 'new', SPEED_FIX_LANE, '--project', p.file, '--as', 'dashboard']);
      if (l.code) { refused.set(stage, cliFail(l).message); throw cliFail(l); }
      const r = await cli(['run', '--queue', '--executor', p.executors?.claude || !p.executors ? 'claude' : Object.keys(p.executors)[0], '--lane', SPEED_FIX_LANE, '--stage', stage, '--brief', brief, '--priority', 'P2', ...loc, '--as', 'dashboard']);
      const m = r.code ? null : /\b(?:QUEUED|STARTED) (RUN-[\w-]+)/.exec(r.out);
      if (!m) { const e = r.code ? cliFail(r) : fail(502, `norn run --queue named no run: ${r.out.slice(0, 200)}`); refused.set(stage, e.message); throw e; }
      refused.delete(stage); await cx.pollStore(p).catch(() => { /* the next poll reads it */ });
      return { ok: true, run: m[1], stage, budget: b.budget, brief: brief.replace(/\\/g, '/') };
    } finally { asking = false; }
  }
  // the refresher's step: the auto-queue (AUTO_QUEUE), on the first project, for a breach whose stage was never queued nor refused
  async function urge(p) {
    if (!AUTO_QUEUE || !queueCli || asking || p !== firstP() || !cx.speed.breaches().length) return;
    const f = await fixOf(p);
    if (f.live || !f.target || f.runs.stages.has(f.target.stage) || refused.has(f.target.stage)) return;
    await queue(p, f).catch(() => { /* refused: kept in `refused`, the Inbox row and GET /api/speed say it */ });
  }
  /** the Inbox row's part (routes/inbox.mjs speedRows) and GET /api/speed's `fix` */
  async function fixView(p) {
    const f = await fixOf(p), t = f.target, last = t ? f.runs.stages.get(t.stage) : null;
    return { lane: SPEED_FIX_LANE, auto: AUTO_QUEUE, live: f.live, target: t ? t.breach.budget : null, stage: t?.stage ?? null, cause: t ? causeWords(t.cause) : null,
      last: last && !f.live ? { id: last.id, state: last.state } : null, refused: t ? refused.get(t.stage) ?? null : null, why: f.why, can_fix: !f.live && !!t };
  }
  const causeWords = c => (c.kind === 'stall' ? `own loop stalls in ${[...c.steps, ...c.requests].slice(0, 3).join(', ')}` : c.kind === 'decay' ? `the daily bench: ${c.route} decayed` : `the answers of ${c.route}`);
  return {
    share: { fixView },
    refresh: p => urge(p),
    routes: {
      'GET /api/speed': bare(async () => { await cx.speed.ready; return { ...cx.speed.view(), fix: firstP() ? await fixView(firstP()) : null }; }),
      'GET /api/timing': bare(() => cx.timingView()),
      'GET /api/test/block': bare(({ url }) => { if (!o.testBlockMs) throw fail(404, 'Not found');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(Number(url.searchParams.get('ms')) || 0, o.testBlockMs)); return { ok: true }; }),
      // free: a paint row waits on no write (in the serial queue a slow write would add its wait to the next switch's own measure); the
      // watcher keeps it in memory, so no file is written per switch. The tab is an id word: the page's, never a path or a label
      'POST /api/speed/paint': Object.assign(({ data }) => { const { tab, ms } = data ?? {};
        if (typeof tab !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(tab) || typeof ms !== 'number' || !(ms >= 0 && ms <= 600000)) throw fail(400, 'A paint row is { tab, ms }: the tab id and the ms from the click to its paint');
        return { kept: cx.speed.paint(tab, Math.round(ms)) }; }, { free: true }),
      // "Queue a fix lane": free, as the adopt scan and the guarantor proposal (the CLI child waits on no write of this server); `asking`
      // and the live run keep it to one lane however many taps come
      'POST /api/speed/fix': Object.assign(async ({ data }) => { const p = cx.projectOf(data); if (p !== firstP()) throw fail(409, `the speed breaches are on ${firstP().name}'s Inbox`);
        return queue(p, await fixOf(p)); }, { free: true }),
      // "Waive 7 days": a decision record (the owner's call, with its why) and the watcher's waive row naming it
      'POST /api/speed/waive': async ({ data }) => { const p = cx.projectOf(data), budget = String(data?.budget ?? ''); await cx.speed.ready;
        const b = cx.speed.breaches().find(x => x.budget === budget);
        if (!b) throw fail(404, `no open speed breach ${budget || '(none named)'}: reload the Inbox`);
        const until = new Date((o.speedClock ?? Date.now)() + WAIVE_DAYS * D).toISOString(), why = String(data?.why ?? '').slice(0, 600) || 'waived from the Inbox';
        const d = await rec(p, { kind: 'decision', ev: 'create', by: 'dashboard', data: { lane: SPEED_FIX_LANE, question: `the dashboard speed breach ${breachWords(b)}`, choice: `waive ${WAIVE_DAYS} days, until ${until}`, why } });
        cx.speed.waive(budget, { until, by: 'dashboard', dec: d.id, why });
        return { ok: true, budget, until, decision: d.id }; },
    },
  };
};
