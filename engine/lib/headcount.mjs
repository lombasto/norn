// header-agents (RM-a-77, DEC-a-742, DEC-a-756): the one head count of the agents at work, behind the dashboard header's agent line.
// Before it the header's numbers came from four places that counted differently (capacityOf, statusStrip's claudePool and Codex count,
// agentsSample, nothing for the other homes). Pure: the caller reads the run records, the heartbeat times, the budget, the other homes'
// copies and the process sample, and hands them in; this only counts - no fs, no process, no dashboard import. Read by the S2 wiring
// (/api/strip), S3 (the full table), S4 (each home's published caps fill homes[].caps) and S5 (the header line).
// This is the display count: the dispatch cap (runs.mjs capRuns, with hbLate and its pid rule) stays the authority for what may start.
import { capsOfRun } from './executors.mjs';
import { isLandingStage } from './usageguard.mjs';
import { mergeWorkers } from './runs.mjs';

export const KINDS = ['claude', 'merge', 'codex', 'checkin'];
const zero = () => Object.fromEntries(KINDS.map(k => [k, 0]));
/** a cap as a number, or null (unset or not an integer = no cap); homecaps.mjs publishes with it */
export const cap = v => (Number.isInteger(v) ? v : null);
const minutes = (now, at) => { const t = Date.parse(at ?? ''); return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 60e3)) : null; };
const isCodex = d => String(d?.executor ?? '').startsWith('codex') || capsOfRun(d).includes('max_codex');
const onClaude = d => capsOfRun(d).includes('max_claude_workers');
/** the kind a run's data counts as, or null (an interactive run, or one on no agent cap, is counted nowhere) */
export function kindOf(d) {
  if (!d || d.kind === 'interactive') return null;
  if (d.kind === 'checkin') return 'checkin';
  if (isCodex(d)) return 'codex';
  if (onClaude(d)) return isLandingStage(d.stage) ? 'merge' : 'claude';   // a landing stage sits in a merge slot (runs.mjs inMergeSlot)
  return null;
}
// S4a: another home's published caps (homecaps.mjs homeCaps, the caller reads it) as the numbers the table needs, else null
const capsOf = c => (c && typeof c === 'object' && !Array.isArray(c) ? { claude: cap(c.max_claude_workers), merge: cap(c.merge_workers), codex: cap(c.max_codex), at: typeof c.at === 'string' ? c.at : null } : null);
// the outside sessions: a sample gives numbers; without one the reason must be said ("not counted" with no reason is not representable)
function outsideOf(s) {
  const x = s?.sample;
  if (x) return { claude: x.claude?.other ?? 0, codex: x.codex?.other ?? 0, norn: { claude: x.claude?.norn ?? 0, codex: x.codex?.norn ?? 0 }, why: null };
  return { claude: null, codex: null, norn: null, why: typeof s?.why === 'string' && s.why ? s.why : 'not sampled yet' };
}

/**
 * { now, staleMs, budget, projects: [{ name, picked, runs, beats: { id: ms | null }, share }], homes: [{ home, name, received, runs, caps }],
 * sessions: { sample, why } } -> { at, kinds, caps, projects, total, homes, outside } (plain JSON-safe data; inputs untouched).
 * This home (DEC-a-747): a running run counts only with a fresh beat (no beat = its created time, as capacityOf). Another home: its
 * runs count by their recorded state, never a heartbeat (sync publishes none), each with its own age; the row carries the receipt's age.
 */
export function headcount({ now = Date.now(), staleMs, budget, projects = [], homes = [], sessions } = {}) {
  const total = zero();
  const rows = projects.map(p => {
    const by = zero(), queued = { claude: 0, codex: 0 };
    for (const r of p.runs ?? []) {
      const k = kindOf(r.data); if (!k) continue;
      if (r.state === 'queued') { if (k === 'codex') queued.codex++; else if (k !== 'checkin') queued.claude++; continue; }
      const beat = p.beats?.[r.id] ?? Date.parse(r.created);
      if (r.state === 'running' && now - beat <= staleMs) { by[k]++; total[k]++; }
    }
    return { project: p.name, picked: p.picked === true, by, queued, share: p.share ? { reserve: p.share.reserve ?? null, ceiling: p.share.ceiling ?? null } : null };
  });
  const away = homes.map(h => {
    const by = zero(), runs = [];
    for (const r of h.runs ?? []) {
      const k = kindOf(r.data); if (r.state !== 'running' || !k) continue;
      by[k]++; runs.push({ id: r.id, project: r.project ?? null, lane: r.data.lane ?? null, kind: k, started: r.created ?? null, age_min: minutes(now, r.created) });
    }
    return { home: h.home, name: h.name ?? null, received: h.received ?? null, age_min: minutes(now, h.received), by, runs, caps: capsOf(h.caps) };
  });
  return { at: new Date(now).toISOString(), kinds: [...KINDS], caps: { claude: cap(budget?.max_claude_workers), merge: mergeWorkers(budget), codex: cap(budget?.max_codex) },
    projects: rows, total, homes: away, outside: outsideOf(sessions) };
}
