// run-closure S1 (SPEC-run-closure 2.2): the closure of an ended run and of a lane, from the records and the cached git facts only.
// Pure: no fs, no git. The git half is branches.json's `runs` section (branches.mjs scanRuns, run by the detached refresh), keyed by
// run id: { own, on_main: none | yes | no | gone | unknown, how, took, reachable }. The run's own commits are data.base..end.head;
// a run with no recorded base (data.base) reads unknown, never green, and nothing infers one.
// The state, first match wins:
//   dirty             its worktree has uncommitted files, no live run uses it, it is the worktree's newest ended run   square, amber
//   lost              own commits exist and are on no branch (a reset, a deleted branch)                                 triangle, red
//   off-main          own commits not on main, nothing carries them, no drop ruling                                     triangle, red
//   carried           own commits not on main, something carries them (a live run on the lane / worktree, an open PR,   arrow in a ring, blue
//                     a deliverable awaiting merge, a later run whose start chains from this run's end commit)
//   waits-for-review  ended without DONE, no acted review                                                               words only
//   dropped           a drop ruling (the run event `drop`)                                                               ring, muted
//   closed            made no commit, or all own commits on main; reviewed or DONE; no dirt                              check in a ring, green
//   unknown           no start commit recorded (or no git facts for it yet): what closed would be, never green          words only
// Green needs `own` (the run's recorded range), never the branch's ahead count: a run stopped before it did anything reads
// "made no commit", work removed by a reset reads lost.
// reviewKind / actedOn: the one copy (the digest imports them).

const ENDED = ['exited', 'killed', 'lost'];
const LIVE = ['running', 'queued', 'claimed'];
const CHECK_STALE_MS = 20 * 60000;
const idNum = id => Number(/(\d+)$/.exec(String(id || ''))?.[1] ?? 0);
const key = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const MARKS = { dirty: { shape: 'square', tone: 'amber' }, lost: { shape: 'triangle', tone: 'red' }, 'off-main': { shape: 'triangle', tone: 'red' },
  carried: { shape: 'arrow-ring', tone: 'blue' }, 'waits-for-review': null, dropped: { shape: 'ring', tone: 'muted' }, closed: { shape: 'check-ring', tone: 'green' }, unknown: null };

// "acknowledged, not acted": a review whose refs are only the run itself and / or the reviewing run. S5: a DEC / DIR that names the
// run - on_runs, refs, or its text (any event; the live DECs cite runs in question / choice / why, the sec. 5 rule) = acted, whatever
// its review says (cited = actedOn(items))
export const actedOn = items => {
  const s = new Set();
  for (const i of items) {
    if (i.kind !== 'decision' && i.kind !== 'directive') continue;
    for (const d of [i.data, ...i.history.map(h => h.data)]) {
      for (const x of [...(d?.on_runs || []), ...(d?.refs || [])]) s.add(x);
      for (const m of JSON.stringify(d ?? null).matchAll(/\bRUN-(?:[a-z][a-z0-9]{0,15}-)?\d+(?!\d)/g)) s.add(m[0]);   // + a node run (META-GTP-FED)
    }
  }
  return s;
};
export const reviewKind = (r, cited = new Set()) => {
  if (cited.has(r.id)) return 'acted';
  if (!r.review) return 'none';
  const h = [...r.history].reverse().find(x => x.ev === 'review');
  const own = new Set([r.id, h?.run].filter(Boolean));
  return (r.review.refs || []).every(x => own.has(x)) ? 'empty' : 'acted';
};

const lastEv = (r, evs) => [...(r.history || [])].reverse().find(h => evs.includes(h.ev)) || null;
const isLive = (r, live) => !!r && (LIVE.includes(r.state) || !!live?.has(r.id));
// the end reason as the Runs row says it today (agents.mjs stopOf): the last end / lost / kill event
const whyOf = r => { const h = lastEv(r, ['end', 'lost', 'kill']); return h ? { ev: h.ev, by: h.by ?? null, outcome: h.data?.outcome ?? null, why: h.data?.why ?? null } : null; };

function followedOf(r, runs) {
  const nx = r.resume?.next && runs.find(x => x.id === r.resume.next);
  if (nx) return { kind: 'resumed', id: nx.id, outcome: nx.end?.outcome ?? nx.state, words: `resumed by ${nx.id} (${nx.end?.outcome ?? nx.state})` };
  const later = runs.filter(x => idNum(x.id) > idNum(r.id) && x.data?.lane && x.data.lane === r.data?.lane && x.data?.stage === r.data?.stage).sort((a, b) => idNum(a.id) - idNum(b.id))[0];
  if (later) return { kind: 'later', id: later.id, outcome: later.end?.outcome ?? later.state, words: `followed by ${later.id} (${later.end?.outcome ?? later.state})` };
  const h = lastEv(r, ['review']), ruling = (r.review?.refs || []).find(x => /^(DEC|DIR|Q)-/.test(x));
  if (ruling) return { kind: 'ruling', id: ruling, outcome: null, words: `ruled in ${ruling}${h?.run ? ` (review by ${h.run})` : ''}` };
  if (r.landed) return { kind: 'landed', id: null, outcome: null, words: `ruled landed: ${r.landed.why ?? ''}`.trim() };
  if (r.drop) return { kind: 'drop', id: null, outcome: null, words: `dropped: ${r.drop.why ?? ''}`.trim() };
  return { kind: 'nothing', id: null, outcome: null, words: 'nothing followed' };
}

function ownOf(r, facts) {
  const f = r.data?.base ? facts?.runs?.[r.id] : null;
  if (!f || f.on_main === 'unknown') return { n: null, on_main: 'unknown', how: null, took: null, reachable: null };
  return { n: f.own ?? null, on_main: f.on_main, how: f.how ?? null, took: f.took ?? null, reachable: f.reachable ?? null };
}

// what carries own commits that are not on main: a live run on the lane / worktree; an open PR; a deliverable awaiting merge; a
// later run whose start commit chains from this run's end commit (the records' base -> end.head chain: no git here)
function carrierOf(r, { runs, branch, dlvs, live }) {
  const lane = r.data?.lane, wt = key(r.data?.worktree);
  const lv = runs.filter(x => x.id !== r.id && isLive(x, live) && ((lane && x.data?.lane === lane) || (wt && key(x.data?.worktree) === wt))).sort((a, b) => idNum(b.id) - idNum(a.id))[0];
  if (lv) return { kind: 'run', id: lv.id, words: `carried by ${lv.id} (${lv.state})` };
  if (branch?.pr?.state === 'open') return { kind: 'pr', id: branch.pr.number, words: `carried by PR #${branch.pr.number} (open)` };
  const b = r.end?.branch, d = (dlvs || []).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state) && !x.merged && ((b && x.data?.branch === b) || (lane && x.data?.lane === lane)))
    .sort((a, b2) => idNum(b2.id) - idNum(a.id))[0];
  if (d) return { kind: 'deliverable', id: d.id, words: `carried by ${d.id} (awaiting merge)` };
  let head = r.end?.head, by = null;
  for (const x of runs.filter(y => idNum(y.id) > idNum(r.id) && ENDED.includes(y.state)).sort((a, b2) => idNum(a.id) - idNum(b2.id))) if (head && x.data?.base === head && x.end?.head) { by = x; head = x.end.head; }
  return by ? { kind: 'later', id: by.id, words: `carried by ${by.id}, whose end commit contains this run's` } : null;
}

/**
 * runClosure(run, { items (loadState().items, object or array), facts (branches.json), rows (branchesView rows), dlvs (deliverable records),
 * now, live (Set of live run ids, optional: a running / queued record counts as live anyway), cited (actedOn(items), optional) }) ->
 * { state, mark, words, why, reviewed, followed, own, branch, worktree, carried_by, checked_at } | null (the run has not ended).
 */
export function runClosure(run, { items = {}, facts = null, rows = [], dlvs = [], now = Date.now(), live = null, cited = null } = {}) {
  if (!run || !ENDED.includes(run.state)) return null;
  const all = Array.isArray(items) ? items : Object.values(items), runs = all.filter(i => i.kind === 'run');
  const rk = reviewKind(run, cited || actedOn(all)), rh = lastEv(run, ['review']);
  const reviewed = { kind: rk, by: rh ? rh.run ?? rh.by ?? null : null, refs: run.review?.refs || [] };
  const own = ownOf(run, facts), bname = run.end?.branch && run.end.branch !== 'HEAD' ? run.end.branch : null, row = bname ? (rows || []).find(x => x.kind === 'branch' && x.name === bname) : null;
  const branch = bname ? { name: bname, exists: !!row, ahead: row?.ahead ?? null, behind: row?.behind ?? null, last_age_ms: row?.last ? now - row.last : null, pr: row?.pr ?? null } : null;
  const wk = key(run.data?.worktree), wf = wk ? (facts?.worktrees || []).find(w => key(w.path) === wk) : null;
  const wtRuns = wk ? runs.filter(x => key(x.data?.worktree) === wk) : [];
  const liveIn = wtRuns.filter(x => isLive(x, live)).sort((a, b) => idNum(b.id) - idNum(a.id))[0] || null;
  const newestEnded = wtRuns.filter(x => ENDED.includes(x.state)).sort((a, b) => idNum(b.id) - idNum(a.id))[0];
  const worktree = wk ? { path: run.data.worktree, exists: !!wf && !wf.missing, dirty: wf?.dirty ?? null, live: liveIn?.id ?? null } : null;
  const at = Date.parse(facts?.at ?? ''), checked_at = Number.isFinite(at) ? { at: facts.at, age_ms: now - at, stale: now - at > CHECK_STALE_MS } : null;
  const offMain = own.n > 0 && own.on_main === 'no', carried_by = offMain ? carrierOf(run, { runs, branch: row, dlvs, live }) : null;
  const done = run.end?.outcome === 'done', drop = run.drop || null;
  const out = (state, words) => ({ state, mark: MARKS[state], words, why: whyOf(run), reviewed, followed: followedOf(run, runs), own, branch, worktree, carried_by, checked_at });
  if (worktree?.exists && worktree.dirty > 0 && !liveIn && newestEnded?.id === run.id) return out('dirty', `${plural(worktree.dirty, 'uncommitted file')} in ${worktree.path}, no run uses it`);
  if (own.on_main === 'gone' && own.n !== 0) return out('lost', `${own.n == null ? 'its end commit is' : plural(own.n, 'commit')} on no branch (reset or deleted)`);   // n null: the commit itself is gone
  if (offMain && !carried_by && !drop) return out('off-main', `${plural(own.n, 'commit')} not on main, nothing carries them`);
  if (offMain && carried_by) return out('carried', `${plural(own.n, 'commit')} not on main, ${carried_by.words}`);
  if (!done && rk !== 'acted') return out('waits-for-review', 'waits for review');
  if (drop) return out('dropped', `dropped: ${drop.why ?? 'no reason given'}${bname ? `, kept on branch ${bname}` : ''}`);
  if (own.on_main === 'none') return out('closed', 'made no commit');
  if (own.on_main === 'yes') return out('closed', `${plural(own.n ?? 0, 'commit')} on main${own.took?.pr ? `, taken by PR #${own.took.pr}` : own.took?.sha ? `, taken by ${own.took.sha.slice(0, 8)}` : own.how ? ` (${own.how})` : ''}`);
  return out('unknown', own.on_main === 'unknown' && !run.data?.base ? 'start commit not recorded' : 'not checked against git yet');
}

/**
 * laneClosure(lane (a LANE record or its name), { items, facts, rows, dlvs, now, live }) -> { lane, branch (its branchesView row) | null,
 * worktree, run (the closure of its newest ended run) | null, runs (each ended run's state), live (a live run id | null), ready, why }.
 * ready (archive) = branch merged or 0 ahead, no uncommitted files, every ended run closed or dropped, nothing live (SPEC 2.3).
 */
export function laneClosure(lane, ctx = {}) {
  const all = Array.isArray(ctx.items) ? ctx.items : Object.values(ctx.items || {}), runs = all.filter(i => i.kind === 'run');
  const name = typeof lane === 'string' ? lane : lane?.data?.name ?? String(lane?.id || '').replace(/^L:(?:[^/]+\/)?/, '');
  const rec = typeof lane === 'string' ? all.find(i => i.kind === 'lane' && i.data?.name === name) || null : lane;
  const mine = runs.filter(r => r.data?.lane === name).sort((a, b) => idNum(b.id) - idNum(a.id));
  const cited = ctx.cited || actedOn(all), c = { ...ctx, cited };
  const ended = mine.filter(r => ENDED.includes(r.state)), closures = ended.map(r => ({ id: r.id, ...runClosure(r, c) }));
  const liveRun = mine.find(r => isLive(r, ctx.live)) || null;
  const bname = rec?.data?.branch || ended.find(r => r.end?.branch && r.end.branch !== 'HEAD')?.end.branch || null;
  const branch = (ctx.rows || []).find(x => x.kind === 'branch' && (x.lane?.name === name || (bname && x.name === bname))) || null;
  const wt = rec?.data?.worktree || mine.find(r => r.data?.worktree)?.data.worktree || null, wf = wt ? (ctx.facts?.worktrees || []).find(w => key(w.path) === key(wt)) : null;
  const worktree = wt ? { path: wt, exists: !!wf && !wf.missing, dirty: wf?.dirty ?? null } : null;
  const why = [];
  if (branch && !(branch.merged || branch.ahead === 0)) why.push(`branch ${branch.name} is ${branch.ahead ?? '?'} ahead of main and not merged`);
  if (worktree?.exists && worktree.dirty !== 0) why.push(worktree.dirty == null ? `worktree ${wt} not checked` : `${plural(worktree.dirty, 'uncommitted file')} in ${wt}`);
  for (const x of closures) if (!['closed', 'dropped'].includes(x.state)) why.push(`${x.id} is ${x.state}`);
  if (liveRun) why.push(`${liveRun.id} is ${liveRun.state}`);
  return { lane: name, branch, worktree, run: closures[0] ? runClosure(ended[0], c) : null, runs: closures.map(x => ({ id: x.id, state: x.state })), live: liveRun?.id ?? null, ready: !why.length, why };
}
