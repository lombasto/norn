// The warnings that other pages show in place, gathered once for the header (routes/slop.mjs, part=header). Every page owns its own list
// (Context > checks, Tests, Spend > advice); here is only what the header, a run's row and a class of work need from them:
//   warn   { tests, context }: has that page a warning open (the Health colours, ui.mjs healthStates); null = not known
//   chips  [{ run | cls, severity, why }]: a finding that holds a run's branch, a call the scope hook refused a run, a model advice card
// Pure: the server hands in the views it has built already. Node built-ins only.
import { LIVE } from './runchain.mjs';

const WARNS = a => a.severity === 'high' || a.severity === 'medium', WHY = 300;
const refusalWords = r => `${r.watch ? 'would have stopped' : 'refused'} ${r.tool}${r.rule ? ` (${r.rule})` : ''}: ${r.why}`;   // a rule in watch let the call pass

/** ins = instructionsView, tests = testsView (each null: not known), advice = adviceOf's answer, holds = openHolds (slop/host.mjs), refusals = openRefusals */
export function pageChips({ ins = null, tests = null, advice = null, holds = [], refusals = [] } = {}) {
  const chips = [...holds.flatMap(h => h.blocks.map(b => ({ run: h.run, severity: 'high', why: `${b.rule}: ${b.msg}` }))),
    ...refusals.map(r => ({ run: r.run, severity: 'medium', why: refusalWords(r) })),
    ...(advice?.cards ?? []).filter(c => !c.decided).map(c => ({ cls: c.id, severity: c.severity, why: c.title }))].map(c => ({ ...c, why: c.why.slice(0, WHY) }));
  return { warn: { tests: tests && (tests.advisories?.list ?? []).some(WARNS), context: ins && [...ins.findings, ...(ins.rules?.advisories ?? [])].some(WARNS) },
    chips: [...new Map(chips.map(c => [JSON.stringify(c), c])).values()] };   // the same call refused five times is one chip
}

// owner 11-24: a refusal asks for a decision (widen the Scope and resume, or leave it) that can change something only while its run may
// still work, or while it is its lane's last run and that work has not landed. A lane that moved on (a later run), landed (merged,
// shipped) or was archived and a withdrawn run leave history: the run's drawer keeps it (scope.mjs refusalFeed), the chips do not.
// A refusal of a run this state does not hold stays open: nothing says it can no longer matter. A lost run may still work: the sweep
// records `lost` for a beat that came late (`alive` follows), or Norn relaunches it.
const MAY_WORK = [...LIVE, 'lost'], NOT_RUN = ['withdrawn', 'filled'], runNo = id => Number(String(id).match(/(\d+)$/)?.[1] ?? 0);
const later = (a, b) => String(a.created).localeCompare(String(b.created)) || runNo(a.id) - runNo(b.id);
/** openRefusals(refusals, runs (run items), { landed (lane, run) -> bool: its work is on main, or it is archived }) -> the refusals still open (pure) */
export function openRefusals(refusals, runs, { landed = () => false } = {}) {
  const by = new Map(runs.map(r => [r.id, r])), last = new Map();
  for (const r of runs) { const l = r.data?.lane; if (l && !NOT_RUN.includes(r.state) && (!last.has(l) || later(r, last.get(l)) > 0)) last.set(l, r); }
  return refusals.filter(x => { const r = by.get(x.run), l = r?.data?.lane; return !r || MAY_WORK.includes(r.state) || (!!l && last.get(l) === r && !landed(l, r)); });
}
