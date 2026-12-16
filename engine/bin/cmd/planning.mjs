// `norn road|stuck|collide|asks|proposal` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { inScope } from '../../lib/ready.mjs';
import { record, loadState, RecordError, homeOf, laneIdIn } from '../../lib/records.mjs';
import { NID, idNum } from '../../lib/nid.mjs';
import { sha } from '../../lib/views.mjs';
import { ConfigError, fwd } from '../../lib/config.mjs';
import { fillOrder } from '../../lib/queueorder.mjs';
import { hbPath, STALE_MS } from '../../lib/heartbeat.mjs';
import { RunRefused, RunError } from '../../lib/runerrors.mjs';
import { loadRoadmap, hereLinks, setCaveat, setLink, buildTree, renderTree, renderItem, renderAudit, auditOf, itemsOf, findNode, checkLinks, linkForm, planEvents, refTerm, writeRoadmapView, roadmapViewPath, RoadmapError, world, reach, declaredStage } from '../../lib/roadmap.mjs';
import { readStuck, reviewBrief, replayLines } from '../../lib/stuck.mjs';
import { COL_ID_RE, collisions, staleCaveats, hitLines, ahead, otherOf, UNREADABLE, applyRefusal, applyNeed, needsDecision, menuOf, REMEDIES, partRefusal, narrowScope, takenBy, namesDropped, collidePolicy, pairKey, foldRefusal, replayPairs, replayLine, collideReport, reportLines } from '../../lib/collide.mjs';
import { gatherIntents, briefIntent, casesOf, actionsOf, caseAction, caseView, historySides } from '../../lib/intents.mjs';
import { landOutcome } from '../../lib/landing.mjs';
import { proposalsOf, openStage, queueArgv, laterItem, pickDecision, renderProposals, PICKS } from '../../lib/proposals.mjs';
import { scanAsks } from '../../lib/runasks.mjs';
import { importLegacy, renderImport } from '../../lib/adopt.mjs';
import { runsTotal, homeSessions } from '../../lib/cost.mjs';
import { deliverableConfig } from '../../lib/deliverables.mjs';
import { foldFacts, applyFold, undoFold, lanePolicy } from '../../lib/lifecycle.mjs';
import { lanesState, laneWorld, roadmapLeft } from '../../lib/lanestate.mjs';
import { plannedRows } from '../../lib/planned.mjs';
import { fail } from '../../lib/clierr.mjs';
import { PauseError, pauseRun } from '../../lib/pause.mjs';
import { shapeUsage, where, fillIfQueued } from './shared.mjs';
import { runCmd } from './run.mjs';

export const STUCK_USAGE = 'norn stuck [--json] (the open flags) | brief RM-n [--out F] (the generated approach-review brief) | --replay [RM-n] (when each threshold would have fired, from this state)    [--project F | --state D]';

export function stuckCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (['json', 'replay'].includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'out'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const P = project || {}, R = hereLinks(loadRoadmap(state), homeOf(state));   // S3a F1: the tree's reading (another home's lane links in this home's names)
    const nodes = id => { const xs = Object.values(R.items).filter(n => n.kind === 'item' && (!id || n.id === id)); if (id && !xs.length) throw new RunError(`${id} does not exist`); return xs; };
    if (flags.replay) {
      if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
      const W = world({ stateDir: state, project: P });
      out(replayLines(nodes(pos[0]), W, W.stuck, reach).join('\n'));
      return 0;
    }
    if (pos[0] === 'brief') {
      if (!pos[1]) throw new RunError('brief needs RM-n');
      const n = findNode(buildTree({ stateDir: state, project: P }), pos[1]);
      if (!n || n.kind !== 'item') throw new RunError(`${pos[1]} is not a roadmap item`);
      const W = world({ stateDir: state, project: P });   // S3b: the item's earlier reviews in full, from the records the tree folded them from
      const text = reviewBrief(pos[1], n, reach(R.items[pos[1]], W).runs, (n.reviews || []).map(r => W.items[r.id]).filter(Boolean));
      if (flags.out) { fs.writeFileSync(flags.out, text + '\n'); out(`wrote ${flags.out}`); } else out(text);
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const f = readStuck(state);
    out(flags.json ? JSON.stringify(f, null, 1) : Object.entries(f).map(([id, x]) => `${id} stuck since ${x.ts.slice(0, 16)}Z: ${x.why.join(', ')} (${x.words})`).join('\n') || 'no stuck item');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, STUCK_USAGE);
    throw e;
  }
}

// ---------- lane-collide S1a: norn collide plan (collide.mjs judges the intents intents.mjs gathers; read-only) ----------
export const COLLIDE_USAGE = 'norn collide plan [--lane L --brief F [--item RM-n] [--stage NAME] [--role helper]] [--json]    [--project F | --state D]    (read-only: what a run would meet now, or every pair of open lanes, the stale caveats and the free items; SloppaChoppa\'s pick per collision; starts and writes nothing)'
  + ' | list [--all] [--for checkin|controller|owner] [--json] | show COL-n [--json] | allow (COL-n | <lane a> <lane b>) [--kind K] | wait COL-n | narrow COL-n [--scope "<globs>"] | part COL-n [--of <lead lane>] | fold COL-n --into <kept lane> [--pause]'
  + ' | ask COL-n --want part|narrow|fold|wait|allow | undo COL-n [--action N] | replay [--since D] [--json] | report [--since D] [--json]    (every write: --as checkin|controller|owner|dashboard --why W; who may apply what: SPEC 4A.3, policy.collide.apply_by)';

export function collideCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (k === 'json' || k === 'all' || k === 'pause') { flags[k] = true; continue; }
      if (!['project', 'state', 'lane', 'brief', 'item', 'stage', 'role', 'as', 'why', 'kind', 'action', 'scope', 'of', 'want', 'for', 'into', 'since'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    if (['list', 'show', 'allow', 'undo', 'wait', 'narrow', 'part', 'ask', 'fold'].includes(pos[0])) return collideCase(pos, flags, env, out);
    if (['replay', 'report'].includes(pos[0])) return collideHistory(pos, flags, env, out);
    if (pos[0] !== 'plan') throw new RunError(`${pos[0] ? `unknown verb ${pos[0]}` : 'collide needs a verb'} (plan, list, show, allow, wait, narrow, part, ask, fold, undo, replay, report)`);
    if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
    if (!!flags.lane !== !!flags.brief) throw new RunError('--lane and --brief go together');
    const { project, state } = where(flags, env), P = project || {}, cfg = deliverableConfig(P), now = Date.now(), home = homeOf(state)?.id ?? null;
    const g = gatherIntents({ state, repo: P.root, main: cfg.main, remote: cfg.remote, now, home, order: fillOrder(state) }), ctx = { policy: P.policy?.collide, tracked: g.tracked, items: loadRoadmap(state).items };
    // work-order W1: one intent per run, so a lane may hold several; the counts name the lanes
    const lanesN = new Set(g.intents.map(x => x.lane)).size, lanesW = `${lanesN} open lane${lanesN === 1 ? '' : 's'}`;
    const note = x => (x.role === 'work' && x.scope === null ? [`note: ${UNREADABLE.replace(':', ` (${x.scope_why}):`)}`] : []);
    if (flags.lane) {
      const me = briefIntent({ lane: flags.lane, brief: flags.brief, item: flags.item, stage: flags.stage, role: flags.role, now, home }, g, { repo: P.root });
      const hits = collisions(me, g.intents, ctx), notes = note(me);
      if (flags.json) { out(JSON.stringify({ me, hits, notes }, null, 1)); return 0; }
      out(`lane ${me.lane}${me.stage ? `, stage ${me.stage}` : ''}: items ${me.items.join(' ') || '-'}; Scope ${me.scope === null ? '(not readable)' : me.scope.join(' ') || 'none'}`);
      if (!hits.length) out(`no collision: ${lanesW} checked`);
      for (const h of hits) out(hitLines(h, me).join('\n'));
      for (const n of notes) out(n);
      return 0;
    }
    // every pair of open runs once, from the later side (a tie: the later lane name); the caveats that name a dead run; the free items
    const pairs = g.intents.flatMap(x => collisions(x, g.intents, ctx).filter(h => { const o = otherOf(g.intents, h); return ahead(o, x) || (!ahead(x, o) && x.lane > o.lane); })
      .map(h => ({ lane: x.lane, run: x.run ?? null, stage: x.stage ?? null, ...h, me: x })));
    const openDlvRuns = new Set(Object.values(g.dlvs).filter(x => x.kind === 'deliverable' && ['open', 'parked'].includes(x.state)).flatMap(x => (x.history || []).map(e => e.data?.run).filter(Boolean)));
    const hbAge = id => { try { return now - fs.statSync(hbPath(state, id)).mtimeMs; } catch { return null; } };   // missing heartbeat file: treated as no live heartbeat
    const stale = staleCaveats(ctx.items, { runs: g.runs, hbAge, openDlvRuns, staleMs: STALE_MS }, ctx.policy);
    const held = new Set(g.intents.flatMap(x => x.items)), free = itemsOf(buildTree({ stateDir: state, project: P, now })).filter(n => n.phase !== 'past' && !n.live?.length && !n.queued?.length && !held.has(n.id));
    if (flags.json) { out(JSON.stringify({ intents: g.intents, hits: pairs.map(({ me: _m, ...h }) => h), stale, free: free.map(n => ({ id: n.id, title: n.title })) }, null, 1)); return 0; }
    const by = s => g.intents.filter(x => x.state === s).length, counts = ['running', 'queued', 'unlanded'].map(s => by(s) && `${by(s)} ${s}`).filter(Boolean);
    out(`collide plan ${P.name ?? path.basename(state)}: ${lanesW}${counts.length ? ` (${counts.join(', ')})` : ''}`);
    if (!pairs.length) out('no collision between open lanes');
    for (const h of pairs) out(hitLines(h, h.me, { stage: true }).map((l, i) => (i ? `  ${l}` : `${h.lane}${h.stage ? ` ${h.stage}` : ''}: ${l}`)).join('\n'));
    for (const h of stale) out(hitLines(h).join('\n'));
    for (const n of g.intents.filter(x => note(x).length)) out(`${n.lane}: ${note(n)[0]}`);
    for (const n of free) out(`Free: ${n.id} ${n.title}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, COLLIDE_USAGE);
    if (e instanceof RunRefused || e instanceof RecordError) { err('norn collide: refused - ' + e.message); return e.code ?? 3; }
    throw e;
  }
}

// lane-collide S3 (SPEC 4A.6): replay - the merged work since D whose pairs collided (the baseline: no reaction); report - the cases since D
// counted per kind and reaction, the weekly targets and that baseline. Read-only; since defaults to 14 days back.
function collideHistory(pos, flags, env, out) {
  if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
  const since = flags.since ? Date.parse(flags.since) : Date.now() - 14 * 864e5;
  if (!Number.isFinite(since)) throw new RunError(`--since takes a date (${flags.since})`);
  const { project, state } = where(flags, env), P = project || {}, cfg = deliverableConfig(P), repo = cfg.repo || P.root, cases = casesOf(state);
  const runs = loadState(state).items, sessions = homeSessions(state), sides = historySides(state, repo, { since, main: cfg.main, remote: cfg.remote }).map(x => {
    const l = landOutcome(state, x.dlv), t = runsTotal(l.queued.map(id => runs[id]).filter(Boolean), { sessions });
    return { ...x, conflict: l.merge === 'conflict', resolve_tokens: t.tokens };
  });
  const pairs = replayPairs(sides, { cases, policy: P.policy }).map(x => ({ ...x, resolve_tokens: sides.find(s => s.dlv === x.b.dlv)?.resolve_tokens ?? 0 }));
  if (pos[0] === 'replay') {
    if (flags.json) { out(JSON.stringify({ since: new Date(since).toISOString(), pairs }, null, 1)); return 0; }
    if (!pairs.length) out(`no pair of merged work collided since ${new Date(since).toISOString().slice(0, 10)}`);
    for (const x of pairs) out(replayLine(x));
    return 0;
  }
  const rep = collideReport(cases, { since, baseline: pairs });
  if (flags.json) { out(JSON.stringify(rep, null, 1)); return 0; }
  for (const l of reportLines(rep)) out(l);
  return 0;
}

// lane-collide S1b: the cases (COL-n) - list, show, and the two writes of S1b: allow (the pair ruling that releases a hold; SPEC 4A.3 says
// who may) and undo (a hold, an after or a told is nobody's choice - it ends by itself, or by an allow). S2a: wait, narrow, part, ask,
// each checked against policy.collide.apply_by, and their undo; S2b: fold (lifecycle.mjs does its steps). A worker run applies nothing (META_RUN_ID set and no check-in /
// controller role), as in round 1.
const caseLine = c => { const a = actionsOf(c), d = c.data; return `${c.id} ${c.state} ${d.kind}${d.grade ? ` (${d.grade})` : ''} ${d.verdict} ${d.a?.lane ?? '?'} > ${d.b?.lane ?? '?'} door ${d.door ?? '-'}${a.length ? ` - ${a.map(x => x.action + (x.undone ? ' (undone)' : '')).join(', ')}` : ''}`; };

const STRICTEST = { territory: 'exclusive' };   // an allow of a whole kind with no case behind it is judged at the kind's strictest grade

function collideCase(pos, flags, env, out) {
  const { state } = where(flags, env), cases = casesOf(state), [verb, ...args] = pos;
  const json = caseView;
  if (verb === 'list') {
    if (flags.for && !['checkin', 'controller', 'owner'].includes(flags.for)) throw new RunError('--for takes checkin, controller or owner');
    // --for R: the cases marked for R by their last live ask; a case nobody asked about is the check-in's (it walks the open cases)
    const asked = c => actionsOf(c).filter(a => a.action === 'ask' && !a.undone).at(-1)?.args?.role ?? 'checkin';
    const xs = Object.values(cases).filter(c => (flags.all || c.state === 'open') && (!flags.for || asked(c) === flags.for)).sort((a, b) => idNum(a.id) - idNum(b.id));
    if (flags.json) { out(JSON.stringify(xs.map(json), null, 1)); return 0; }
    if (!xs.length) out(flags.all ? 'no collision case' : 'no open collision case');
    for (const c of xs) out(caseLine(c));
    return 0;
  }
  const col = COL_ID_RE.test(args[0] ?? '') ? cases[args[0]] : null;
  if (/^COL-/.test(args[0] ?? '') && !col) throw new RunError(`no case ${args[0]}`);
  if (verb === 'show') {
    if (!col) throw new RunError('show needs COL-n');
    if (flags.json) { out(JSON.stringify(json(col), null, 1)); return 0; }
    out(caseLine(col));
    out(`  ${col.data.why}`);
    if (col.data.files?.length) out(`  files (${col.data.files_n}): ${col.data.files.join(' ')}`);
    if (col.data.recommended) out(`  SloppaChoppa: ${col.data.recommended.remedy} (${col.data.recommended.why})`);
    actionsOf(col).forEach((a, i) => out(`  ${i + 1}. ${a.at} ${a.action} by ${a.by}${a.auto ? ' (auto)' : ''}${a.undone ? ' - undone' : ''}${a.args ? ` ${JSON.stringify(a.args)}` : ''}${a.why ? ` - ${a.why}` : ''}`));
    return 0;
  }
  if (env.META_RUN_ID && !['checkin', 'controller'].includes(env.META_ROLE)) throw new RunRefused(`a worker run applies no remedy (run ${env.META_RUN_ID}): name the collision in NOTES`, 3);
  if (!flags.as) throw new RunError(`${verb} needs --as checkin|controller|owner|dashboard`);
  if (!flags.why) throw new RunError(`${verb} needs --why`);
  const { project } = where(flags, env), pol = project?.policy?.collide, refuse = why => { if (why) throw new RunRefused(why, 3); };
  // work-order W3: a remedy or an undo changes what the fill walk holds: it is judged now, so a released run starts with no tick
  const filled = rc => { if (rc === 0) fillIfQueued(state, `collide-${verb}`, out); return rc; };
  if (verb === 'undo') return filled(collideUndo(state, col, flags, pol, out));
  if (verb === 'allow') {
    if (!col && args.length !== 2) throw new RunError('allow needs COL-n or two lane names');
    const kinds = flags.kind ? [flags.kind] : col ? [col.data.kind] : [], pair = col ? col.data.pair ?? pairKey(col.data.a.lane, col.data.b.lane) : pairKey(args[0], args[1]);
    const open = Object.values(cases).filter(c => c.state === 'open' && (c.data.pair ?? pairKey(c.data.a?.lane, c.data.b?.lane)) === pair);
    const need = [...(col ? [col] : open).filter(c => !kinds.length || kinds.includes(c.data.kind)).map(c => [c.data.kind, c.data.grade]),
      ...(col ? [] : (kinds.length ? kinds : ['item', 'territory', 'order']).map(k => [k, STRICTEST[k] ?? null]))];
    refuse(need.map(([k, g]) => applyRefusal(flags.as, 'allow', k, g, pol)).find(Boolean));
    const id = col?.id ?? open[0]?.id ?? record(state, { kind: 'collision', ev: 'open', by: flags.as, data: { key: `ruling:${pair}`, kind: 'any', grade: null, verdict: 'allow', door: 'cli',
      a: { lane: args[0] }, b: { lane: args[1] }, files: [], files_n: 0, why: flags.why, pair } }).id;
    const dec = need.some(([k, g]) => needsDecision('allow', k, g, pol)) ? remedyDecision(state, casesOf(state)[id], 'allow', flags) : null;
    caseAction(state, id, 'allow', { by: flags.as, auto: false, args: { pair, kinds, ...(dec ? { dec } : {}) }, why: flags.why });
    out(`${id}: allow ${pair}${kinds.length ? ` for ${kinds.join(', ')}` : ' for every kind'} - the pair is no longer held${dec ? ` (${dec})` : ''}`);
    return filled(0);
  }
  // S2a (SPEC 4A.4): wait, narrow, part, ask - on an open case; the role is checked against policy.collide.apply_by before anything is read
  if (!col) throw new RunError(`${verb} needs COL-n`);
  if (col.state !== 'open') throw new RunRefused(`${col.id} is ${col.state}: its cause is gone`, 3);
  const d = col.data, A = d.a.lane, B = d.b.lane;
  if (verb === 'ask') return collideAsk(state, col, flags, pol, out);
  if (verb === 'fold') return filled(collideFold(state, col, flags, project, out));
  refuse(applyRefusal(flags.as, verb, d.kind, d.grade, pol));
  const cfg = deliverableConfig(project || {}), g = gatherIntents({ state, repo: project?.root, main: cfg.main, remote: cfg.remote, now: Date.now(), home: homeOf(state)?.id ?? null });
  // work-order W1: a lane may hold several intents (one per run): a case side is its run's (a re-queue: its family's), a DONE side its
  // deliverable's, a side that names only its lane (a new start, a ruling opened by the CLI, an other side the door did not know) the lane's
  // newest queued or running run, else its newest unlanded work; --of names a lane
  const newest = lane => { const of = g.intents.filter(x => x.lane === lane); return of.filter(x => ['queued', 'running'].includes(x.state)).at(-1) ?? of.filter(x => x.state === 'unlanded').at(-1); };
  const sideOf = s => (s.dlv && g.intents.find(x => x.dlv === s.dlv)) || (s.run ? g.intents.find(x => x.family?.includes(s.run)) : s.dlv ? undefined : newest(s.lane));
  const a = verb === 'part' && flags.of ? newest(flags.of) : sideOf(d.a), b = sideOf(d.b);
  let act, said;
  if (verb === 'wait') {
    if (!a) refuse(`lane ${A} has no open work (merged or ended): there is nothing to wait for`);
    const bb = b ?? { lane: B, state: 'new', since: Date.now() };
    refuse(!ahead(a, bb) && `lane ${A} (${a.state}) is not ahead of lane ${B} (${bb.state}): first come - a wait holds only the later side, never a running run`);
    act = { pair: pairKey(A, B), kinds: d.kind === 'any' ? [] : [d.kind], waiter: B, holder: A };
    said = `wait - lane ${B} waits for lane ${A}'s work${a.dlv ? ` (${a.dlv})` : ''}: its queued run stays queued, a new start is queued; the wait ends when that work merges`;
  }
  if (verb === 'narrow') { act = narrowBrief(col, flags, { a, b, g, pol, refuse }); said = `narrow - ${fwd(act.brief)}: Scope ${act.scope.join(' ')} (left out: ${act.dropped.join(' ')}${act.dropped_n > act.dropped.length ? ' ...' : ''})`; }
  if (verb === 'part') {
    const lead = flags.of ?? A;
    if (!b) refuse(`lane ${B} has no open work to declare a part`);
    refuse(partRefusal(b, a ?? { lane: lead, touched: [], exclusive: [] }, pol));
    const item = d.item ?? a?.items?.[0] ?? null, it = item ? loadRoadmap(state).items[item] : null, linked = !!it && it.state === 'open' && !it.links.includes(`lane:${B}`);
    if (linked) setLink(state, item, `lane:${B}`, true, flags.as);
    act = { pair: pairKey(B, lead), lane: B, of: lead, item, linked };
    said = `part - lane ${B} is a declared part of lane ${lead}'s item${item ? ` ${item}${linked ? ` (linked lane:${B})` : ''}` : ''}; both run`;
  }
  const dec = needsDecision(verb, d.kind, d.grade, pol) ? remedyDecision(state, col, verb, flags) : null;
  caseAction(state, col.id, verb, { by: flags.as, auto: false, args: { ...act, ...(dec ? { dec } : {}) }, why: flags.why });
  out(`${col.id}: ${said}${dec ? ` (${dec})` : ''}`);
  return filled(0);
}

// S2b (SPEC 4A.4 fold): keep one lane of the case, fold the other into it. Behind a live run on the folded lane the fold is pending (that run is
// never stopped; --pause sends it the pause order) and the tick applies it when the run ends; else lifecycle.mjs applyFold does steps 1 to 5 now
function collideFold(state, col, flags, project, out) {
  const d = col.data, into = flags.into, lane = into === d.a.lane ? d.b.lane : into === d.b.lane ? d.a.lane : null;
  if (!lane) throw new RunError(`fold needs --into ${d.a.lane} or ${d.b.lane} (the lane kept)`);
  const cfg = deliverableConfig(project || {}), f = foldFacts(state, { lane, into, repo: cfg.repo || project?.root || null, main: cfg.main, remote: cfg.remote });
  const pol = project?.policy?.collide, why = foldRefusal({ role: flags.as, kind: d.kind, grade: d.grade, lane, into, homes: [d.a.home, d.b.home], leads: f.leads, commits: f.commits.length, live: f.live, keepArchived: f.keepArchived, col: col.id, policy: pol });
  if (why) throw new RunRefused(why, 3);
  if (flags.pause && !['controller', 'owner', 'dashboard'].includes(flags.as)) throw new RunRefused("--pause is the controller's or the owner's (pause.mjs PAUSERS)", 3);
  if (flags.pause && !f.live) throw new RunError(`--pause: lane ${lane} has no live run`);
  const dec = flags.as !== 'checkin' && needsDecision('fold', d.kind, d.grade, pol) ? remedyDecision(state, col, 'fold', flags) : null;
  if (f.live) {
    let mail = null;
    if (flags.pause) try { mail = pauseRun(state, { run: f.live, by: flags.as, why: `folded into ${into} (${col.id})` }).mail; } catch (e) { if (e instanceof PauseError) throw new RunRefused(e.message, 3); throw e; }
    caseAction(state, col.id, 'fold', { by: flags.as, auto: false, args: { lane, into, pending: f.live, ...(mail ? { paused: mail } : {}), ...(dec ? { dec } : {}) }, why: flags.why });
    out(`${col.id}: fold - pending: ${f.live} runs on lane ${lane} (a live run is never stopped); lane ${lane} is folded into lane ${into} when it ends${mail ? ` - pause order sent (${mail})` : ''}${dec ? ` (${dec})` : ''}`);
    return 0;
  }
  const a = applyFold(state, { col: col.id, by: flags.as, why: flags.why, facts: f });
  caseAction(state, col.id, 'fold', { by: flags.as, auto: false, args: { ...a, ...(dec ? { dec } : {}) }, why: flags.why });
  out(`${col.id}: fold - lane ${lane} is folded into lane ${into}: ${a.file} (${a.sources.length} source${a.sources.length === 1 ? '' : 's'}, sha256 checked); ${a.moved.length} queued run${a.moved.length === 1 ? '' : 's'} moved${a.moved.length ? ` (${a.moved.map(m => `${m.from} -> ${m.to}`).join(', ')})` : ''}; lane ${lane} ${a.lane_after ?? a.lane_before}${a.commits_n ? `; ${a.commits_n} commit${a.commits_n === 1 ? '' : 's'} on ${a.branch} for lane ${into} to merge` : ''}${dec ? ` (${dec})` : ''}`);
  return 0;
}

// SPEC 4A.3: a remedy in the controller's or the owner's column is a recorded decision, linked to its case
const remedyDecision = (state, col, remedy, flags) => record(state, { kind: 'decision', ev: 'create', by: flags.as,
  data: { lane: col.data.b?.lane ?? '-', question: `${col.id} ${col.data.kind}${col.data.grade ? ` (${col.data.grade})` : ''}: which remedy?`, choice: remedy, why: flags.why, col: col.id } }).id;

const SCOPE_LINE = /^\s*(?:[-*]\s+)?Scope:/, READY_LINE = /^\s*(?:[-*]\s+)?(Scope|Tests|Done|Exclusive):/;

/** SPEC 4A.4 narrow: B's brief gets the narrowed Scope line and the Narrowed line under its Ready lines -> the action's args (the old line
 *  and both sha256 kept for the undo). Refused for a running run, an empty or too long result, or a dropped file the Tests / Done line names */
function narrowBrief(col, flags, { a, b, g, pol, refuse }) {
  const A = col.data.a.lane, B = col.data.b.lane, running = Object.values(g.runs).find(r => r.kind === 'run' && r.state === 'running' && r.data?.lane === B);
  refuse(running && `lane ${B}'s run ${running.id} is running: the run-end Scope check would judge it against a changed contract - wait instead`);
  if (!b?.brief || b.brief === '-' || !fs.existsSync(b.brief)) refuse(`lane ${B} has no queued run with a brief file to narrow`);
  if (!a) refuse(`lane ${A} has no open work (merged or ended): there is nothing to narrow around`);
  if (!b.scope?.length) refuse(`lane ${B}'s Scope is not readable${b.scope_why ? ` (${b.scope_why})` : ''}: give the brief a Scope first`);
  const taken = takenBy(a, g.tracked, pol), max = collidePolicy({ collide: pol }).narrow_files;
  let scope, dropped;
  if (flags.scope) { scope = flags.scope.split(/[\s,]+/).filter(Boolean); dropped = taken.filter(f => inScope(f, b.scope) && !inScope(f, scope)); }
  else {
    ({ scope, dropped } = narrowScope(b.scope, taken, g.tracked));
    refuse(!dropped.length && `lane ${B}'s Scope covers none of lane ${A}'s files: nothing to narrow`);
    refuse((!scope.length || scope.length > max) && `the narrowed Scope has ${scope.length} entries (${scope.length ? `more than narrow_files ${max}` : 'nothing is left'}): give --scope "<globs>"`);
  }
  const named = namesDropped(b, dropped);
  refuse(named.length && `lane ${B}'s Tests: or Done: line names ${named.slice(0, 6).join(' ')}, which lane ${A} holds: a narrowed Scope would make the task impossible - wait instead`);
  const text = fs.readFileSync(b.brief, 'utf8'), lines = text.split(/\r?\n/), at = lines.findIndex(l => SCOPE_LINE.test(l));
  const last = Math.max(...['Scope', 'Tests', 'Done', 'Exclusive'].map(k => lines.findIndex(l => l.match(READY_LINE)?.[1] === k)));
  const before = lines[at], after = `${before.match(SCOPE_LINE)[0]} ${scope.join(' ')}`;
  const note = `Narrowed (${col.id}): ${dropped.slice(0, 8).join(' ')}${dropped.length > 8 ? ` (+${dropped.length - 8})` : ''} are lane ${A}'s until ${a.dlv ?? 'its work'} merges. If the task needs them, end stopped and name them; do not work around it.`;
  lines[at] = after;
  lines.splice(last + 1, 0, note);
  const next = lines.join(text.includes('\r\n') ? '\r\n' : '\n');
  fs.writeFileSync(b.brief, next);
  return { brief: b.brief, before, after, note, scope, dropped: dropped.slice(0, 20), dropped_n: dropped.length, sha256_before: sha(text), sha256: sha(next) };
}

// SPEC 4A.3 "nothing sits": the case handed to the role that may apply the remedy; for the owner one question (owner_only), one option per
// remedy on the kind's menu, SloppaChoppa's pick recommended - never a second for the same case
const OPTION = { part: 'Make it a part: both run, the Scopes kept apart', narrow: 'Narrow the later Scope: both run', fold: 'Fold it into the lane ahead: one branch',
  wait: 'Wait until the lane ahead lands', allow: 'Allow: both go on as they are' };

function collideAsk(state, col, flags, pol, out) {
  const d = col.data, want = flags.want;
  if (!REMEDIES.includes(want)) throw new RunError(`ask needs --want ${REMEDIES.join('|')}`);
  const need = applyNeed(want, d.kind, d.grade, pol);
  if (!need) throw new RunRefused(`${want} is not on the menu for ${d.kind} (${menuOf(d.kind, d.grade, pol).join(', ')})`, 3);
  if (!applyRefusal(flags.as, want, d.kind, d.grade, pol)) throw new RunRefused(`a ${flags.as} may apply ${want} itself: norn collide ${want} ${col.id} --why W`, 3);
  let q = null;
  if (need === 'owner') {
    const was = Object.values(loadState(state).items).find(i => i.kind === 'question' && i.state === 'open' && i.data.col === col.id);
    const keys = menuOf(d.kind, d.grade, pol), pick = d.recommended?.remedy;
    q = was?.id ?? record(state, { kind: 'question', ev: 'create', by: flags.as, data: { title: `${col.id} ${d.kind}: lanes ${d.a.lane} and ${d.b.lane}`.slice(0, 120), lane: d.b.lane,
      body: `${d.why}\n\n${flags.why}`, options: keys.map(k => ({ key: k, text: OPTION[k] })), ...(keys.includes(pick) ? { recommend: { key: pick, from: 'SloppaChoppa' } } : {}), owner_only: true, col: col.id } }).id;
  }
  caseAction(state, col.id, 'ask', { by: flags.as, auto: false, args: { want, role: need, ...(q ? { q } : {}) }, why: flags.why });
  out(`${col.id}: asked the ${need} for ${want}${q ? ` (${q})` : ''}`);
  return 0;
}

// SPEC 4A.4 undo: the named (default: the last) action of a case reversed from its stored before, and the undo recorded
function collideUndo(state, col, flags, pol, out) {
  if (!col) throw new RunError('undo needs COL-n');
  const acts = actionsOf(col), a = flags.action ? acts[Number(flags.action) - 1] : acts.filter(x => !x.undone).at(-1), n = acts.indexOf(a) + 1;
  if (!a) throw new RunError(`${col.id} has no action${flags.action ? ` ${flags.action}` : ''} to undo`);
  if (a.undone) throw new RunRefused(`${col.id} action ${n} (${a.action}) is already undone`, 3);
  const undone = () => record(state, { kind: 'collision', ev: 'undo', id: col.id, by: flags.as, data: { action: a.i, why: flags.why } });
  if (a.action === 'caveat') {   // S1c: the stale fact comes off - only while the caveat is still the text Norn wrote
    const now = loadRoadmap(state).items[a.args.item]?.caveat?.text ?? null;
    if (now !== a.args.after) throw new RunRefused(`${a.args.item}'s caveat changed since Norn noted ${a.args.run}'s end: it stays as it is`, 3);
    setCaveat(state, a.args.item, a.args.before, flags.as);
    undone();
    out(`${col.id}: ${a.args.item}'s caveat is back to its old text - the tick does not note it again`);
    return 0;
  }
  if (a.action === 'fold') {   // S2b: an applied fold reversed (a pending one with it); a pending one not applied yet is only withdrawn
    const F = x => ({ ...x.args, i: x.i, undone: x.undone }), done = a.args?.pending && acts.find(x => x.action === 'fold' && x.args?.pending_of === a.i && !x.undone);
    const t = F(done || a), n2 = acts.indexOf(done || a) + 1;
    if (flags.as === 'checkin' && (t.commits_n || t.pending)) throw new RunRefused(`${col.id} action ${n2}: a check-in undoes only an empty fold - the controller's (norn collide ask ${col.id} --want fold)`, 3);
    const said = t.pending ? [] : undoFold(state, t, { col: col.id, by: flags.as });
    for (const i of [t.i, ...(Number.isInteger(t.pending_of) ? [t.pending_of] : [])]) record(state, { kind: 'collision', ev: 'undo', id: col.id, by: flags.as, data: { action: i, why: flags.why } });
    out(`${col.id}: ${t.pending ? `the pending fold of lane ${t.lane} is withdrawn` : `the fold is undone - lane ${t.lane} is back`}${said.length ? `; ${said.join('; ')}` : ''}`);
    return 0;
  }
  if (a.action === 'ring') {   // work-order W2: the ring release undone puts the wait back; the walk never releases that wait again
    const r = applyRefusal(flags.as, 'wait', col.data.kind, col.data.grade, pol); if (r) throw new RunRefused(r, 3);
    // one release is a ring action on each case of the run's holds on that lane (runs.mjs ringCheck): a live one left on another case frees it still
    const same = Object.values(casesOf(state)).flatMap(c => actionsOf(c).filter(x => x.action === 'ring' && !x.undone && x.args?.run === a.args.run && x.args?.lane === a.args.lane).map(x => [c.id, x.i]));
    for (const [id, i] of same) record(state, { kind: 'collision', ev: 'undo', id, by: flags.as, data: { action: i, why: flags.why } });
    out(`${col.id}: the ring release of ${a.args.run} is undone - it waits for lane ${a.args.lane} again from the next fill`);
    return 0;
  }
  if (!['allow', 'wait', 'narrow', 'part', 'ask'].includes(a.action)) throw new RunRefused(`${col.id} action ${n} (${a.action}) has no undo: ${a.action === 'told' ? 'it was information' : 'a hold ends by itself when the holder lands, or by norn collide allow'}`, 3);
  if (a.action !== 'ask') { const r = applyRefusal(flags.as, a.action, col.data.kind, col.data.grade, pol); if (r) throw new RunRefused(r, 3); }
  if (a.action === 'narrow') {   // only while the Scope line is the one narrow wrote and no run started from the brief since
    const text = fs.existsSync(a.args.brief) ? fs.readFileSync(a.args.brief, 'utf8') : '', lines = text.split(/\r?\n/), at = lines.findIndex(l => SCOPE_LINE.test(l));
    if (lines[at] !== a.args.after) throw new RunRefused(`${fwd(a.args.brief)}'s Scope line changed since the narrow: it stays as it is`, 3);
    const same = f => !!f && path.resolve(f).toLowerCase() === path.resolve(a.args.brief).toLowerCase();
    const ran = Object.values(loadState(state).items).find(r => r.kind === 'run' && same(r.data?.brief) && r.history.some(h => h.ev === 'start' && h.ts >= a.at));   // ts are whole seconds: a start in the narrow's second counts
    if (ran) throw new RunRefused(`${ran.id} started from the narrowed brief: it ran under that Scope, so the brief stays as it is`, 3);
    lines[at] = a.args.before;
    const k = lines.indexOf(a.args.note);
    if (k >= 0) lines.splice(k, 1);
    fs.writeFileSync(a.args.brief, lines.join(text.includes('\r\n') ? '\r\n' : '\n'));
  }
  if (a.action === 'part' && a.args.linked && loadRoadmap(state).items[a.args.item]?.links.includes(`lane:${a.args.lane}`)) setLink(state, a.args.item, `lane:${a.args.lane}`, false, flags.as);
  if (a.action === 'ask' && a.args.q && loadState(state).items[a.args.q]?.state === 'open') record(state, { kind: 'question', ev: 'withdraw', id: a.args.q, by: flags.as, data: { why: flags.why } });
  undone();
  out(`${col.id}: ${{ allow: `allow ${a.args?.pair} withdrawn - the judge holds the pair again`, wait: `wait withdrawn - lane ${a.args.waiter} is no longer held for lane ${a.args.holder}`,
    narrow: `${fwd(a.args.brief)}: the old Scope line is back`, part: `lane ${a.args.lane} is no longer a part of lane ${a.args.of}'s item${a.args.linked ? ` (lane:${a.args.lane} unlinked from ${a.args.item})` : ''}`,
    ask: `the ask for ${a.args.want} is withdrawn${a.args.q ? ` (${a.args.q})` : ''}` }[a.action]}`);
  return 0;
}

// lane-outputs item 9 (runasks.mjs): a run's end posts its notes' owner asks by itself; this posts them for runs that ended before
// (the sweep starts its clock when it first runs) - one question per ask, an ask already asked (same lane + title) skipped
export const ASKS_USAGE = 'norn asks scan (--lane L | --run RUN-n) [--dry] [--as checkin|controller]    [--project F | --state D]';

export function asksCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (k === 'dry') { flags.dry = true; continue; }
      if (!['project', 'state', 'as', 'lane', 'run'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    if (pos[0] !== 'scan' || pos.length > 1) throw new RunError(pos.length ? `unknown subcommand ${pos[0]}` : 'a subcommand is required');
    if (!flags.lane === !flags.run) throw new RunError('pass one of --lane L or --run RUN-n');
    const { state } = where(flags, env);
    const xs = scanAsks(state, { lane: flags.lane ?? null, run: flags.run ?? null, dry: !!flags.dry, by: flags.as || env.META_ROLE || 'checkin' });
    for (const x of xs) for (const q of x.posted) out(`${x.run} ${q.id ?? (flags.dry ? 'would ask' : 'REFUSED')}: ${q.title}${q.refused ? ` (${q.refused})` : ''}`);
    if (!xs.length) out('nothing new to ask');
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, ASKS_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// RM-28 S1 (proposals.mjs): a planner run's DONE = a proposal; the tick queues its stages in turn (tickProposals). rule steers one stage:
// queue (launch its brief now, --item = the planner's roadmap item) / later (a child roadmap item, horizon next) / drop - each ONE decision.
export const PROPOSAL_USAGE = 'norn proposal [list] [--json] [--all (also the decided ones)] | rule RUN-n S<k> queue|later|drop [--as owner|dashboard|checkin]    [--project F | --state D]';

export function proposalCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = a.slice(2);
      if (['json', 'all'].includes(k)) { flags[k] = true; continue; }
      if (!['project', 'state', 'as'].includes(k)) throw new RunError(`unknown flag ${a}`);
      flags[k] = argv[++i];
    }
    const { state } = where(flags, env);
    const props = o => proposalsOf(loadState(state).items, loadRoadmap(state), o);
    if (!pos.length || pos[0] === 'list') {
      if (pos.length > 1) throw new RunError(`unexpected ${pos[1]}`);
      const xs = props({ all: !!flags.all });
      out(flags.json ? JSON.stringify(xs, null, 1) : renderProposals(xs));
      return 0;
    }
    if (pos[0] !== 'rule') throw new RunError(`unknown subcommand ${pos[0]}`);
    const [, run, key, pick] = pos;
    if (!run || !key || !PICKS.includes(pick) || pos.length > 4) throw new RunError('rule needs RUN-n S<k> queue|later|drop');
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role>');
    const { p, s, why } = openStage(props({ all: true }), run, key);
    if (why) throw new RunError(why);
    let ref = null;
    if (pick === 'queue') {   // the normal launcher: Ready lines, --item, the queue's caps and slots; its refusal is the answer
      const lines = [], loc = [...(flags.project ? ['--project', flags.project] : []), ...(flags.state ? ['--state', flags.state] : [])];
      const code = runCmd([...queueArgv(p, s), ...loc], env, l => lines.push(l), l => lines.push(l));
      const m = lines.join('\n').match(new RegExp(`\\b(?:QUEUED|STARTED) (${NID('RUN')})`));
      if (code !== 0 || !m) { for (const l of lines) err(l); throw new RunError(`${run} ${s.key}: the launch was refused (exit ${code}); nothing recorded`); }
      ref = m[1];
      for (const l of lines) out(l);
    }
    if (pick === 'later') {
      if (!p.item) throw new RunError(`${run} belongs to no open roadmap item (none links run:${run} or lane:${p.lane}): link one (norn road link RM-n run:${run}), or queue / drop`);
      ref = record(state, laterItem(p, s, by), { views: false }).id;
      out(`${ref} ${p.lane} ${s.key} under ${p.item}, horizon next`);
    }
    const d = record(state, pickDecision(p, s, pick, by, ref));
    out(`${d.id} ${run} ${s.key}: ${pick}${ref ? ` -> ${ref}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError) return fail(err, e.message, PROPOSAL_USAGE);
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

export const ROAD_USAGE = 'norn road show [RM-n] [--json] | list [--json] | next [--json] (the planned work in start order, the first startable marked) | audit [--json] (exit 1 while Unplaced is not empty) | add --title T (--theme RM-n | --kind theme) [--from DIR-n] [--after RM-n | --first] '
  + '[--horizon now|next|later] [--note N] [--links kind:id,..] [--stages "S1 a;<lane>/S2 b"] | edit RM-n [--title T] [--note N] [--horizon now|next|later|none] [--stages "a;<lane>/b"] [--caveat C|none] [--proof look|none] [--views "a,b"] '
  + '| verdict RM-n pass|fail --image <sheet> (a look item: the picture verdict the merge queue waits for) | move RM-n [--theme RM-n] [--after RM-n | --first] [--ref DEC-n|DIR-n] | link RM-n kind:id.. | unlink RM-n kind:id.. | drop RM-n --why W --ref DEC-n|DIR-n | reopen RM-n --why W '
  + '| apply plan.json | import --legacy FILE [--sections 1,2,..|title,..] [--out plan.json] [--json] (a dry run: the plan of a hand-kept catalogue for review; exit 1 = no row placed)    [--project F | --state D] [--as role]    (links: dir: dec: q: lane: run: dlv: ep: branch: sha: doc:)';

const ROAD_FLAGS = ['project', 'state', 'as', 'title', 'kind', 'theme', 'from', 'after', 'first!', 'horizon', 'note', 'links', 'stages', 'caveat', 'ref', 'why', 'json!', 'legacy', 'sections', 'out', 'proof', 'views', 'image'];

// lanes-planned S5 (notes/lanes-planned/PLAN.md 5.3): the one start order, read where a check-in reads it (CHECKIN.md 2i): the rows
// of plannedRows (engine/lib/planned.mjs), the one rule every reader of the planned work shares, so none disagrees on what starts first
function roadNext(state, P, flags, tree, out) {
  if (!Object.keys(loadRoadmap(state).items).length) { out(flags.json ? '[]' : 'no roadmap: nothing planned (norn road add starts one)'); return 0; }
  const xs = itemsOf(tree()), here = homeOf(state)?.id ?? null;
  const lanes = lanesState(laneWorld(state, { policy: lanePolicy(P.policy), roadmap: roadmapLeft(xs, here) }), { all: true });
  const rows = plannedRows(xs, { lanes, here });
  if (flags.json) { out(JSON.stringify(rows, null, 1)); return 0; }
  if (!rows.length) { out('no planned work: every open item with work left is queued or running'); return 0; }
  const cells = rows.map(r => [`${r.next ? '>' : ' '} ${r.place}`, r.horizon ?? 'none', r.item, r.stage ? `${r.stage} (${r.left} left)` : '-', r.reason]);
  // the columns line up; a long reason (a waits: with its whole why) is not padded to, so one row never widens every other
  const w = cells[0].map((_, k) => Math.min(k === 4 ? 40 : Infinity, Math.max(...cells.map(c => c[k].length))));
  rows.forEach((r, n) => out([...cells[n].map((c, k) => c.padEnd(w[k])), r.title].join('  ')));
  return 0;
}

export function roadCmd(argv, env, out, err) {
  try {
    const flags = {}, pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (!a.startsWith('--')) { pos.push(a); continue; }
      const k = ROAD_FLAGS.find(x => x.replace(/!$/, '') === a.slice(2));
      if (!k) throw new RunError(`unknown flag ${a}`);
      if (k.endsWith('!')) { flags[a.slice(2)] = true; continue; }
      if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    }
    const { project, state } = where(flags, env);
    const P = project || {};
    const [sub, id, ...more] = pos;
    const tree = () => buildTree({ stateDir: state, project: P });
    const view = tr => {
      const p = roadmapViewPath(state, P);
      if (writeRoadmapView(state, tr || tree(), p) === 'refused') err(`warning: ${p} was edited by hand - not rewritten (the roadmap view refuses hand edits; edit with norn road)`);
    };
    // META-ROADMAP S4 (SPEC sec. 5): a hand-kept catalogue -> a plan for review; nothing is recorded (apply it with norn road apply)
    if (sub === 'import') {
      if (!flags.legacy) throw new RunError('import needs --legacy <file> (a hand-kept catalogue: the rows of its Status-column tables)');
      if (id) throw new RunError(`unexpected ${id}`);
      const plan = importLegacy(state, { project: P, file: flags.legacy, sections: (flags.sections || '').split(',').map(x => x.trim()).filter(Boolean) });
      if (flags.out) fs.writeFileSync(flags.out, JSON.stringify(plan, null, 1) + '\n');
      out(flags.json ? JSON.stringify(plan, null, 1) : renderImport(plan) + (flags.out ? `\n\nplan: ${flags.out} - review it, then: norn road apply ${flags.out} --as migration` : ''));
      return plan.count ? 0 : 1;
    }
    if (sub === 'next') { if (id) throw new RunError(`unexpected ${id}`); return roadNext(state, P, flags, tree, out); }
    if (['show', 'list', 'audit'].includes(sub)) {
      if (sub !== 'show' && id) throw new RunError(`unexpected ${id}`);
      const tr = tree();
      if (sub === 'show' && id) {
        const n = findNode(tr, id);
        if (!n) throw new RunError(`${id} does not exist`);
        out(flags.json ? JSON.stringify(n, null, 1) : renderItem(n).join('\n'));
        return 0;
      }
      if (sub === 'show') { out(flags.json ? JSON.stringify(tr, null, 1) : renderTree(tr)); return 0; }
      if (sub === 'list') {
        const xs = itemsOf(tr);
        if (flags.json) out(JSON.stringify(xs.map(({ children: _children, ...n }) => n), null, 1));
        else for (const n of xs) out(`${n.id}  ${n.status}  ${n.phase}  ${n.progress.done}/${n.progress.total}  ${n.title}`);
        return 0;
      }
      view(tr);   // audit: each major tick refreshes the generated view with the derived status
      out(flags.json ? JSON.stringify(auditOf(tr), null, 1) : renderAudit(tr));
      return tr.unplaced.length ? 1 : 0;
    }
    const W = ['add', 'edit', 'move', 'link', 'unlink', 'drop', 'reopen', 'apply', 'verdict'];
    if (!W.includes(sub)) throw new RunError(sub ? `unknown subcommand ${sub}` : 'missing subcommand');
    const by = flags.as || env.META_ROLE;
    if (!by) throw new RunError('no role: pass --as <role> or set META_ROLE');
    const list = v => (v ? v.split(',').map(x => x.trim()).filter(Boolean) : []);
    // road-match S1: two rows of one lane (or of none) with one stage word could not tell which run carries which: name each row's lane
    const stages = v => { const xs = v.split(';').map(x => x.trim()).filter(Boolean), seen = new Set(), h = homeOf(state)?.id;
      for (const d of xs.map(declaredStage)) { const k = `${d.lane ? laneIdIn(d.lane, h) : ''} ${d.word}`;
        if (seen.has(k)) throw new RunError(`--stages: two rows ${d.lane ? `of lane ${d.lane} ` : 'with no lane '}start ${d.word}: name each row's lane, <lane>/<stage> <words>`);
        seen.add(k); }
      return xs; };
    const none = v => (v === 'none' ? null : v);
    const put = (ev, rid, data) => record(state, { kind: 'item', ev, id: rid, by, data }, { views: false });
    if (sub === 'apply') {
      if (!id) throw new RunError('apply needs a plan.json');
      if (more.length) throw new RunError(`unexpected ${more[0]}`);
      let plan;
      try { plan = JSON.parse(fs.readFileSync(id, 'utf8')); } catch (e) { throw new RunError(`${id}: ${e.message}`); }
      const { events, links, counts } = planEvents(plan, by);
      checkLinks(state, links, { project: P });
      const home = homeOf(state);   // ROAD-LINK-FORM: a plan's creates are this home's new items, so each lane link is stored in its one form
      for (const e of events) if (e.data.links) e.data.links = e.data.links.map(t => linkForm(t, null, home));
      record(state, events, { views: false });
      out(`applied ${counts.theme + counts.item} nodes (${counts.theme} theme${counts.theme === 1 ? '' : 's'}, ${counts.item} item${counts.item === 1 ? '' : 's'})`);
      view();
      return 0;
    }
    if (sub === 'add') {
      if (id) throw new RunError(`unexpected ${id}`);
      const links = list(flags.links);
      let title = flags.title;
      if (flags.from) {
        const d = loadState(state).items[flags.from];
        if (!d || d.kind !== 'directive') throw new RunError(`--from ${flags.from}: no such directive`);
        title ||= String(d.data.text).replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!links.includes('dir:' + flags.from)) links.unshift('dir:' + flags.from);
      }
      const data = { title, kind: flags.kind || 'item', ...(flags.theme ? { parent: flags.theme } : {}), ...(flags.first ? { after: null } : flags.after ? { after: flags.after } : {}),
        ...(flags.horizon ? { horizon: none(flags.horizon) } : {}), ...(flags.note ? { note: flags.note } : {}), links, ...(flags.stages ? { stages: stages(flags.stages) } : {}) };
      data.links = checkLinks(state, links, { project: P });   // ROAD-LINK-FORM: the stored form (lane:<this home>/x = lane:x)
      out(put('create', undefined, data).id);
      view();
      return 0;
    }
    if (!id) throw new RunError(`${sub} needs an RM-n`);
    if (sub === 'verdict') {   // META-CATCH S2: the look verdict (pass | fail + the image looked at); Norn checks the image exists, never what it shows
      if (more.length !== 1 || !['pass', 'fail'].includes(more[0])) throw new RunError('verdict needs pass or fail: norn road verdict RM-n pass|fail --image <sheet>');
      if (!flags.image) throw new RunError('verdict needs --image <the sheet looked at>');
      if (!fs.existsSync(flags.image)) throw new RunError(`--image ${flags.image}: no such file`);
      put('verdict', id, { verdict: more[0], image: path.resolve(flags.image).replace(/\\/g, '/') });
      out(`${id} verdict ${more[0]}`);
      return 0;
    }
    if (sub === 'link' || sub === 'unlink') {
      const terms = [...more, ...list(flags.links)];
      // ROAD-LINK-FORM: link and unlink store / match the one form on this item (its home's typing; another home's lane keeps its prefix)
      put(sub, id, { links: sub === 'link' ? checkLinks(state, terms, { project: P, item: id }) : terms.map(t => linkForm(t, id, homeOf(state))) });
    } else {
      if (more.length) throw new RunError(`unexpected ${more[0]}`);
      if (sub === 'edit') {
        const data = {};
        for (const k of ['title', 'note']) if (flags[k] !== undefined) data[k] = flags[k];
        if (flags.horizon !== undefined) data.horizon = none(flags.horizon);
        if (flags.caveat !== undefined) data.caveat = none(flags.caveat);
        if (flags.stages !== undefined) data.stages = stages(flags.stages);
        if (flags.proof !== undefined) data.proof = none(flags.proof);   // META-CATCH S2: none clears the views with it
        if (flags.views !== undefined) data.views = list(flags.views);
        put('edit', id, data);
      }
      if (sub === 'move') {
        put('move', id, { ...(flags.theme ? { parent: flags.theme } : {}), ...(flags.first ? { after: null } : flags.after ? { after: flags.after } : {}), ...(flags.ref ? { ref: flags.ref } : {}) });
      }
      if (sub === 'drop') { if (flags.ref) checkLinks(state, refTerm(flags.ref), { project: P }); put('drop', id, { why: flags.why, ...(flags.ref ? { ref: flags.ref } : {}) }); }
      if (sub === 'reopen') put('reopen', id, { why: flags.why });
    }
    out(`${id} ${sub}`);
    view();
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof RoadmapError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, ROAD_USAGE));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  stuck: { run: stuckCmd, usage: STUCK_USAGE, help: [['Plan and land work', 40, 'norn stuck                       stuck roadmap items: the flags, the approach-review brief, --replay']] },
  collide: { run: collideCmd, usage: COLLIDE_USAGE, help: [['Plan and land work', 50, 'norn collide                     lane collisions: what a run would meet now, and SloppaChoppa\'s pick (plan)']] },
  asks: { run: asksCmd, usage: ASKS_USAGE, help: [['Plan and land work', 70, 'norn asks                        post the rulings a lane\'s notes ask of the owner as Inbox questions (the run end does it by itself)']] },
  proposal: { run: proposalCmd, usage: PROPOSAL_USAGE, help: [['Plan and land work', 60, 'norn proposal                    finished planner runs and their stages (the tick queues each in turn); rule one stage queue / later / drop']] },
  road: { run: roadCmd, usage: ROAD_USAGE, help: [['Plan and land work', 30, 'norn road                        the roadmap: themes, items, derived status, audit']] },
};
