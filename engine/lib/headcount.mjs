// header-agents (RM-a-77 / RM-a-82, DEC-a-742, DEC-a-756): the one head count of the agents at work, behind the dashboard header's agent
// line. Before it the header's numbers came from four places that counted differently (capacityOf, statusStrip's claudePool and Codex
// count, agentsSample, nothing for the other homes). Pure: the caller reads the run records, the heartbeat times, the budget, the pauses,
// the other homes' copies and receipts and the process sample, and hands them in; this only counts - no fs, no process, no dashboard
// import. Its answer is /api/strip's `headcount` as it stands (SPEC-header-agents section 9): S3's table and S5's header line read it.
// This is the display count: the dispatch cap (runs.mjs capRuns, with hbLate and its pid rule) stays the authority for what may start.
import { capsOfRun, capKey, runHarness } from './executors.mjs';
import { isLandingStage } from './usageguard.mjs';
import { mergeWorkers } from './runs.mjs';
import { MODE_NAMES, holdsStarts } from './pausemode.mjs';

/** a cap as a number, or null (unset or not an integer = no cap); homecaps.mjs publishes with it */
export const cap = v => (Number.isInteger(v) ? v : null);
const AGENT = ['workers', 'merge', 'codex', 'own'];   // the kinds that are an agent doing work: a project's "running" is their sum
const zero = () => Object.fromEntries(AGENT.map(k => [k, 0]));
const time = at => (typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null);
const isCodex = d => runHarness(d) === 'codex' || capsOfRun(d).includes('max_codex');
const onClaude = d => capsOfRun(d).includes('max_claude_workers');
// the budget's cap keys that are no executor of their own: the two pools and the built-in executors' sub-caps (max_sol, max_astra)
const POOL_KEYS = new Set(['max_claude_workers', 'max_codex', 'max_sol', 'max_astra']);
/**
 * the kind a run's data counts as: 'chat' (the Controller session), 'checkin', 'codex', 'merge' (a landing stage sits in a merge slot,
 * runs.mjs inMergeSlot), 'workers' (the Claude worker cap), 'own' (any other executor: its own account, its own cap max_<name>), or
 * null (no executor: on no cap). A helper counts as its kind (it holds that slot); rows tell it apart by data.role.
 */
export function kindOf(d) {
  if (!d) return null;
  if (d.kind === 'interactive') return 'chat';
  if (d.kind === 'checkin') return 'checkin';
  if (isCodex(d)) return 'codex';
  if (onClaude(d)) return isLandingStage(d.stage) ? 'merge' : 'workers';
  return d.executor ? 'own' : null;
}
const queues = k => AGENT.includes(k);   // a queued check-in or chat is no queued agent
// another home's published caps (homecaps.mjs effectiveCaps, one per synced project; the caller reads its copies) as the numbers the
// table needs, else null: the machine caps are the newest file's (a budget changed since wrote that one last)
const obj = c => c && typeof c === 'object' && !Array.isArray(c);
const capsOf = c => (obj(c) ? { claude: cap(c.max_claude_workers), merge: cap(c.merge_workers), codex: cap(c.max_codex), at: time(c.at) } : null);
const newest = by => (obj(by) ? Object.values(by).filter(obj).reduce((a, c) => (!a || Date.parse(c.at ?? '') > Date.parse(a.at ?? '') ? c : a), null) : null);
// header-agents S8: a synced project's max there - its own ceiling, else that home's machine cap; no caps file for it = no max
const maxOf = c => (obj(c) ? cap(c.ceiling) ?? cap(c.max_claude_workers) : null);
// header-agents S9: its role for the home's panel (mock C) - a helper by its data.role, a landing stage is merge, else a worker
const laneOf = (r, k) => ({ lane: r.data?.lane ?? null, stage: r.data?.stage ?? null, role: r.data?.role ?? (k === 'merge' ? 'merge' : 'worker'), state: r.state, at: time(r.created) });
const atWork = (a, b) => (a.state === b.state ? String(a.at).localeCompare(String(b.at)) : a.state === 'running' ? -1 : 1);
// the outside sessions: a sample gives the two counts; without one the reason must be said ("not counted" with no reason is not
// representable). A reason wins over an older sample: after a failed listing the last numbers are not passed off as now. No sample time
// (dash-speed S11): it was new each minute, so /api/strip never repeated as 304; the page says its own clock at the answer.
function outsideOf(s) {
  const x = s?.sample, why = typeof s?.why === 'string' && s.why ? s.why : null;
  return x && !why ? { claude: x.claude?.other ?? 0, codex: x.codex?.other ?? 0, ...(x.agy?.other ? { agy: x.agy.other } : {}) } : { unknown: why ?? 'not sampled yet' };
}

/**
 * { now, staleMs, budget, projects: [{ name, runs, executors (optional: the own executors its other runs name - strip-speed S1: the dashboard
 * hands in only the runs at work, queued or running, and names the own executors of the rest, each listed at 0), beats: { id: ms | null }, share: { reserve, ceiling } | null, pause (its effective pause
 * mode: checkins | queue | all, or null; queue and all hold its queued runs), synced (it has a home.json), deploy (deploy.mjs deployFact: its newest finished deploy, null / absent = nothing to say) }], homes: [{ home, name, polled_at (its receipt's), heartbeat_min (the limit), projects
 * (the synced projects' names), runs (its copies, each with .project), caps ({ project: its caps.json copy }) }], sync: { fetch_error }, sessions: { sample
 * (agentprocs.mjs agentSessions), why }, me: { home, name } (this home, when synced) } -> { me, norn, homes, unsynced, outside } (plain JSON-safe data; inputs untouched; no clock:
 * dash-speed S11 - a stamp here made every /api/strip answer new, so it never repeated as 304; the page ages a home by its own clock).
 * This home (DEC-a-747): a running run counts only with a fresh beat (no beat = its created time, as capacityOf). Another home: its
 * runs count by their recorded state, never a heartbeat (sync publishes none); the row's polled_at says how old the numbers are, and
 * stale = that heartbeat older than the limit, or the last fetch failed (an unknown heartbeat - an older Norn there - is not stale).
 */
function countProject(p, { now, staleMs, total, own }) {
  const by = { ...zero(), checkin: 0, chat: 0 }, byModel = new Map(); let queued = 0, helpers = 0;
  for (const x of p.executors ?? []) if (!own.has(x)) own.set(x, 0);
  for (const r of p.runs ?? []) {
    const k = kindOf(r.data); if (!k) continue;
    if (k === 'own' && !own.has(r.data.executor)) own.set(r.data.executor, 0);
    if (r.state === 'queued') { if (queues(k)) queued++; continue; }
    if (r.state !== 'running' || now - (p.beats?.[r.id] ?? Date.parse(r.created)) > staleMs) continue;
    by[k]++; if (r.data.role === 'helper') helpers++;
    if (k in total) total[k]++;
    if (k === 'own') own.set(r.data.executor, own.get(r.data.executor) + 1);
    if (!AGENT.includes(k)) continue;
    const ex = r.data.executor || 'claude', mod = r.data.model ?? null, mk = `${ex}\0${mod ?? ''}`;
    (byModel.get(mk) ?? byModel.set(mk, { executor: ex, model: mod, n: 0 }).get(mk)).n++;
  }
  const models = [...byModel.values()].sort((a, b) => a.executor.localeCompare(b.executor) || String(a.model ?? '').localeCompare(String(b.model ?? '')));
  const pause = MODE_NAMES.includes(p.pause) ? p.pause : null;   // S5: the header marks a paused project whatever its queue holds
  return { project: p.name, workers: by.workers, merge: by.merge, codex: by.codex, own: by.own, queued, held: holdsStarts({ mode: pause }) ? queued : 0, pause,
    reserve: p.share?.reserve ?? null, ceiling: p.share?.ceiling ?? null, checkin: by.checkin, chat: by.chat, helpers, models };
}

// controller-window H2: the newest finished deploy (deploy.mjs deployFact) rides on the row, only for a project with the step
const withDeploy = (r, p) => (p.deploy ? { ...r, deploy: p.deploy } : r);

export function headcount({ now = Date.now(), staleMs, budget, projects = [], homes = [], sync, sessions, me } = {}) {
  const total = zero(), own = new Map(Object.keys(budget ?? {}).filter(k => k.startsWith('max_') && !POOL_KEYS.has(k) && Number.isInteger(budget[k])).map(k => [k.slice(4), 0]));
  const rows = projects.map(p => withDeploy(countProject(p, { now, staleMs, total, own }), p));
  const sum = k => rows.reduce((a, r) => a + r[k], 0), fetched = { fetch_error: typeof sync?.fetch_error === 'string' && sync.fetch_error ? sync.fetch_error : null };   // no fetch time (S11: a clock, new on every fetch; nothing in the strip reads it)
  const away = homes.map(h => {
    const caps = obj(h.caps) ? h.caps : {}, row = n => ({ project: n, running: zero(), queued: 0, max: maxOf(caps[n]), runs: [] });
    const running = zero(), per = new Map((h.projects ?? []).map(n => [n, row(n)])); let queued = 0;
    for (const r of h.runs ?? []) {
      const k = kindOf(r.data); if (!queues(k) || (r.state !== 'running' && r.state !== 'queued')) continue;
      const name = r.project ?? null; if (!per.has(name)) per.set(name, row(name));
      const p = per.get(name); p.runs.push(laneOf(r, k));
      if (r.state === 'queued') { queued++; p.queued++; } else { running[k]++; p.running[k]++; }
    }
    for (const p of per.values()) p.runs.sort(atWork);
    const polled = time(h.polled_at), late = polled !== null && Number.isFinite(h.heartbeat_min) && now - Date.parse(polled) > h.heartbeat_min * 60e3;
    return { home: h.home, name: h.name ?? null, running, queued, by_project: [...per.values()].sort((a, b) => String(a.project).localeCompare(String(b.project))),
      polled_at: polled, ...fetched, stale: late || fetched.fetch_error !== null, caps: capsOf(newest(h.caps)) };
  });
  return { me: me?.home ? { home: me.home, name: me.name ?? null } : null,
    norn: { workers: { n: total.workers, cap: cap(budget?.max_claude_workers) }, merge: { n: total.merge, cap: mergeWorkers(budget) }, codex: { n: total.codex, cap: cap(budget?.max_codex) },
      own: [...own].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => ({ name, n, cap: cap(budget?.[capKey(name)]) })), queued: sum('queued'), held: sum('held'), projects: rows },
    homes: away, unsynced: projects.filter(p => !p.synced).map(p => p.name), outside: outsideOf(sessions) };
}
