// The Context page's routes (PLAN-W9 3.4, stage D6): the ONE instruction scan per project (GET /api/instructions: its summary or one
// capped part), kept here with its rebuild workers (lib/guard-scan.mjs) - Docs, the Guard and the Inbox read the same cache through
// cx.use('context') - and the setup review (POST /api/context/setup/review, /api/context/setup: one role's launch policy, its save and
// undo). The setup gaps the strip, the Overview and Add a project show (setupOf) are written here too. server.mjs loads it with every
// module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { insViewFile } from '../../lib/ctxitems.mjs';
import { storedFindings } from '../../lib/advisory.mjs';
import { RULES_FILE, AGENT_FILES } from '../../lib/adopt.mjs';
import { subdirOf } from '../../lib/monorepo.mjs';
import { existsS, prime } from '../../lib/fsnap.mjs';
import { loadProfiles, profileBudget } from '../../lib/profiles.mjs';
import { REQUIRED_CAPS } from '../../lib/policy.mjs';
import { loadRoadmap } from '../../lib/roadmap.mjs';
import { setupOf as ctxSetupOf, keepUsed, setupDecision, setupLines, withLaunch, SETUP_Q } from '../../lib/ctxsetup.mjs';
import { profileOf, launchSig, memoryOf, PROFILE_ROLES } from '../../lib/launchpolicy.mjs';
import { insSummary, insPart } from '../insparts.mjs';
import { homeOf, loadShared, readEvents, recordsFile } from '../../lib/records.mjs';

/** setupOf's builds (strip-speed.test: a repeat GET makes none) */
export const setupBuilds = { n: 0 };

export default cx => {
  // the profile helpers (capsRec, profileFor, profileNow, decNum) are cx.use('settings')'s, adopt's factsKnown cx.use('adopt')'s
  const { o, fail, st, one, rec, machine, home, settingsState, policyOf, reloadProjects, writeProject } = cx;
  // META-UX-BUILD S1: Context and Slop read ONE instruction scan per project, never run in a request: the last view
  // is served at once (from memory, else <state>/instructions-view.json, so a restart is not cold) and rebuilt by a worker thread
  // (lib/guard-scan.mjs, this server's own home + machine). A new view, or the end of a rebuild a page was shown as "refreshing",
  // reaches the page as the stream's derived event (in the sig).
  // dash-process P3 (RM-b-82): the scan runs for someone, and not back to back. Its worker (63-162 MB) was alive 68 % of the time: every
  // project ever read was due again 60 s after its last scan ended. Now a scan is due only while a page that shows it (Context, Docs,
  // the Slop page's lists: insAsk) asked in the last o.insWantMs (15 min); the Inbox, the header and the stream read the kept view
  // (insCache) and ask nothing. The next scan starts no sooner than o.insTtlMs (60 s) and 10 times the last scan's duration after that
  // worker exited (5 min for a 30 s scan), one worker at a time across projects. A project with no view yet waits only for the running one.
  const ins = new Map(), insWorkers = new Set(), insLast = { end: 0, took: 0 };   // insWorkers: the running rebuild (at most one): the close hook ends it
  /** the kept view of a project (loaded from its file once); starts nothing */
  function insCache(p) {
    let c = ins.get(p.name);
    if (!c) {
      c = { at: 0, iso: null, v: null, paras: new Map(), ages: new Map(), hash: '-', busy: false, error: null, shown: false, ends: 0, asked: 0, scans: 0 }; ins.set(p.name, c);
      let b = null; try { b = JSON.parse(fs.readFileSync(insViewFile(p.state), 'utf8')); } catch { /* no view kept yet: the first scan is cold */ }
      // doc-findings-view S2: a kept view of the old form (findings without places) is an error naming the migration, never read
      try { if (b) { storedFindings(b.v?.findings, 'instructions-view.json'); storedFindings(b.v?.rules?.advisories, 'instructions-view.json'); Object.assign(c, { v: b.v, paras: new Map(b.paras), ages: new Map(b.ages), iso: b.at, at: Date.parse(b.at), hash: b.hash }); } }
      catch (e) { c.error = 'instructions: ' + String(e.message).slice(0, 300); }
    }
    return c;
  }
  // closing: none starts after the close hook ended them
  const insDue = c => { const now = Date.now(), ttl = o.insTtlMs ?? 60000;
    return !cx.closing && !insWorkers.size && now - c.asked < (o.insWantMs ?? 900000) && now - c.at > ttl && (!c.v && !c.scans || now - insLast.end >= Math.max(ttl, 10 * insLast.took)); };
  function insStart(p, c) {
    c.busy = true; c.scans++;
    const t0 = Date.now(), fin = r => { if (!c.busy) return; c.busy = false; if (c.shown) { c.shown = false; c.ends++; }
      if (r.ok) Object.assign(c, { v: r.v, paras: new Map(r.paras), ages: new Map(r.ages), iso: r.at, at: Date.parse(r.at), hash: r.hash, error: null });
      else Object.assign(c, { at: Date.now(), error: 'instructions: ' + String(r.error).slice(0, 300) }); };
    let w;
    try { w = new Worker(new URL('../../lib/guard-scan.mjs', import.meta.url), { workerData: { project: JSON.parse(JSON.stringify(p)), machine: machine.claude ? JSON.parse(JSON.stringify(machine)) : null, budget: settingsState(p).budget, home } }); }
    catch (e) { Object.assign(insLast, { end: Date.now(), took: Date.now() - t0 }); fin({ ok: false, error: e?.message || e }); }
    // the cadence counts from the exit: the thread holds its heap past its message, to its exit
    if (w) { w.unref(); insWorkers.add(w); w.once('exit', () => { insWorkers.delete(w); Object.assign(insLast, { end: Date.now(), took: Date.now() - t0 }); }); w.once('message', fin); w.once('error', e => fin({ ok: false, error: e?.message || e })); w.once('exit', code => fin({ ok: false, error: 'worker exit ' + code })); }
  }
  /** a page that shows the scan asked: the kept view, and a rebuild started when one is due */
  function insAsk(p) { const c = insCache(p); c.asked = Date.now(); if (insDue(c)) insStart(p, c); return c; }
  const insSig = name => { const c = ins.get(name); return c ? `${c.hash}:${c.ends}${c.error ? '!' : ''}` : '-'; };
  // the first answer: the summary (no list, the lists' counts) + at / refreshing / pending; ?part= one capped list (insparts.mjs)
  function insOf(p, url) {
    const c = insAsk(p), name = url.searchParams.get('part');
    if (name !== null) { if (!c.v) throw fail(503, 'The first instruction scan of this project is still running'); return insPart(c.v, name, { role: url.searchParams.get('role') }); }
    if (c.busy) c.shown = true;   // a page shows the chip: the rebuild's end is an event even when the view did not change
    if (!c.v) return { project: p.name, pending: !c.error, refreshing: c.busy, error: c.error };
    // context-breakdown S7: + the last setup change in force (setupUndoOf: its launch_sig after, the median before, the prediction) for "Since the change"
    return { ...insSummary(c.v), at: c.iso, refreshing: c.busy, pending: false, error: c.error, setup: setupUndoOf(p) };
  }
  const rulesFile = p => path.join(p.project_dir || path.dirname(p.file), RULES_FILE);
  /** the repo's own agent rules files (CLAUDE.md, AGENTS.md ...) at its root and its subdir: every worker's own tool reads them, so they ARE rules */
  const agentPaths = p => !p.root ? [] : [...new Set(['', subdirOf(p)])].flatMap(d => AGENT_FILES.map(f => [path.join(p.root, d, f), (d ? d + '/' : '') + f]));   // [abs, shown]; primeFor stats them
  const agentFilesIn = p => agentPaths(p).filter(([abs]) => existsS(abs)).map(([, shown]) => shown);
  /** where the caps were chosen: a caps profile decision, else a cap in budget.json (Settings writes it) that is not the starter cap
   *  `norn setup` wrote unasked (the default profile's), else null - nobody chose them */
  function capsChosen(p, s, items) {
    if (items.some(cx.use('settings').capsRec)) return 'decision';
    const prof = loadProfiles().profiles.find(x => x.default), starter = prof ? profileBudget(prof, { found: cx.use('settings').foundOf(p, s) }) : {};
    return REQUIRED_CAPS.some(k => Number.isFinite(s.budget[k]) && s.budget[k] !== starter[k]) ? 'budget' : null;
  }
  // dash-speed S11g (RM-b-82): the gaps are built once per (project object, fold, settings version, roadmap fold, the rules and agent files
  // there, the gate the facts found): the walks over every item (capsChosen, profileNow) and the roadmap fold were 3-4 ms of each warm
  // /api/strip on live state. The cheap reads (the files' stats, the facts) run on every call and are the key, so a new rules file, a scan,
  // a save, a decision or a roadmap item shows in the next answer. The roadmap fold: the store's frozen log array (a new one per append),
  // a synced dir's merged fold memo - a plain read gives a new array each time, so it builds again, never stale.
  const setups = new Map();   // p.state -> { p, fold, rm, k, v }
  const rmFold = p => (homeOf(p.state) ? loadShared(p.state, 'item') : readEvents(recordsFile(p.state, 'item')));
  /** the setup gaps of one project: rules, caps chosen, the merge gate, the roadmap (a corrupt one throws: it is no "empty roadmap") */
  function setupOf(p) {
    const fold = st(p), rm = rmFold(p), facts = cx.use('adopt').factsKnown(p), s = settingsState(p), foundGate = facts?.commands?.find(c => c.id === 'test')?.cmd ?? null;
    const agentFiles = agentFilesIn(p), rulesFrom = [...((p.rules_read_whole || []).length || existsS(rulesFile(p)) ? [RULES_FILE] : []), ...agentFiles];
    const k = JSON.stringify([s.version, rulesFrom, foundGate]), e = setups.get(p.state);
    if (e?.p === p && e.fold === fold && e.rm === rm && e.k === k) return e.v;
    setupBuilds.n++;
    const view = policyOf(p), roadmap = Object.values(loadRoadmap(p.state).items).filter(i => i.state === 'open').length, caps = capsChosen(p, s, Object.values(fold.items));
    const v = { project: p.name, rules: rulesFrom.length > 0, rules_from: rulesFrom, caps_chosen: !!caps, caps_from: caps, gate: p.merge?.gate?.cmd ?? null, found_gate: foundGate,
      roadmap, agent_files: agentFiles, version: s.version, caps: Object.fromEntries(['max_claude_workers', 'max_codex', ...(view.max_agy != null ? ['max_agy'] : []), 'weekly_stop_pct'].map(k => [k, view[k] ?? null])), profile_now: cx.use('settings').profileNow(p, s) };
    setups.set(p.state, { p, fold, rm, k, v });
    return v;
  }
  // context-breakdown S6 (PLAN 4.3): Context > Review the setup - one role's review (ctxsetup setupOf; keep_used: "Keep what the runs used")
  // from the Context view's measured items, and its save on the Settings write path: the version the page saw (stale: 409, nothing written),
  // one atomic write of project.json with only policy.launch's changed keys, one "context setup" decision with the launch before and after,
  // their launch_sig, the median before and the prediction. Undo (data.undo: the decision) writes the before back while the after is in force.
  const setupRec = i => i.kind === 'decision' && i.data?.lane === 'settings' && i.data?.question === SETUP_Q;
  const launchNow = s => s.proj.policy?.launch ?? null;
  function setupUndoOf(p, s = settingsState(p)) {
    const { decNum } = cx.use('settings'), d = Object.values(st(p).items).filter(setupRec).sort((a, b) => decNum(b) - decNum(a))[0];
    return d && !d.data.undoes && JSON.stringify(d.data.to ?? null) === JSON.stringify(launchNow(s))
      ? { id: d.id, role: d.data.role, choice: d.data.choice, at: d.created, after: d.data.launch_sig?.after ?? null, median_before: d.data.median_before ?? null, predicted: d.data.predicted ?? null } : null;
  }
  function setupReview(p, data, save = false) {
    const s = settingsState(p), role = String(data.role ?? '');
    if ((save || data.version !== undefined) && data.version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the setup again.');   // the first review asks without one
    if (!PROFILE_ROLES.includes(role)) throw fail(400, `role must be one of ${PROFILE_ROLES.join(', ')}`);
    const m = insAsk(p).v?.measured; if (!m) throw fail(503, 'The first instruction scan of this project is still running');
    const part = m.items?.[role] ?? null, cells = (m.roles || []).find(r => r.key === role)?.cells ?? [], policy = s.proj.policy ?? {};
    const keep = data.keep_used === true ? keepUsed({ part, policy, role }) : null;
    if (keep?.none) return { s, none: keep };
    let r; try { r = ctxSetupOf({ part, cells, policy, role, profile: profileOf(policy, role, { claudeDir: machine.claude?.config_dir }), ticks: keep ?? data.ticks ?? null }); } catch (e) { throw fail(e.status ?? 400, e.message); }
    return { s, r, keep };
  }
  const setupAnswer = (p, { s, r, keep, none }) => (none ? { ok: true, version: s.version, none: none.none, runs: none.runs, undo: setupUndoOf(p, s) }
    : { ok: true, version: s.version, ...r, next: undefined, say: setupLines(r), why: keep?.why ?? null, undo: setupUndoOf(p, s) });
  async function setupSave(p, data) {
    if (data.undo !== undefined) {
      const s = settingsState(p), id = String(data.undo), u = setupUndoOf(p, s);
      if (data.version !== s.version) throw fail(409, 'Settings changed elsewhere. Reload and review the setup again.');
      if (u?.id !== id) throw fail(409, `${id} is not the last setup change in force: nothing to undo (a later change or an Undo came after it)`);
      const d = st(p).items[id], policy = s.proj.policy ?? {}, back = withLaunch(policy, d.data.from), role = d.data.role;
      await writeProject(p.file, JSON.stringify({ ...s.proj, policy: back }, null, 2) + '\n'); reloadProjects(true);
      const r = { role, lines: [{ text: `undo of ${id}` }], diff: { before: launchNow(s), after: d.data.from }, predict: null };
      const dec = (await rec(p, setupDecision(r, { sigBefore: launchSig(profileOf(policy, role), memoryOf(policy, role)), sigAfter: launchSig(profileOf(back, role), memoryOf(back, role)), undoes: id }))).id;
      return { ok: true, written: [p.file], decision: dec };
    }
    const v = setupReview(p, data, true);
    if (v.none) throw fail(409, v.none.none);
    const { s, r } = v, policy = s.proj.policy ?? {}, role = r.role;
    if (!r.changed) return { ok: true, written: [], decision: null, lines: [] };
    await writeProject(p.file, JSON.stringify({ ...s.proj, policy: r.next }, null, 2) + '\n'); reloadProjects(true);
    const sig = pol => launchSig(profileOf(pol, role, { claudeDir: machine.claude?.config_dir }), memoryOf(pol, role));
    const dec = (await rec(p, setupDecision(r, { sigBefore: sig(policy), sigAfter: sig(r.next) }))).id;
    return { ok: true, written: [p.file], decision: dec, lines: r.lines, predict: r.predict };
  }
  return {
    routes: {
      'GET /api/instructions': ({ url }) => insOf(one(url), url),
      'POST /api/context/setup/review': ({ data }) => { const p = cx.projectOf(data); return setupAnswer(p, setupReview(p, data)); },   // context-breakdown S6
      'POST /api/context/setup': ({ data }) => setupSave(cx.projectOf(data), data),
    },
    prime: p => prime({ stats: [(p.project_dir || p.file) && rulesFile(p), ...(p.docs || []).map(d => d.path), ...agentPaths(p).map(([abs]) => abs)] }),   // the core's GET snapshot (primeFor) asks it
    refresh: p => { const c = ins.get(p.name); if (c && insDue(c)) insStart(p, c); },   // the scan's worker while a page asks (insDue): the refresher's step
    close: () => Promise.all([...insWorkers].map(w => w.terminate())),   // its state-dir view file: once closing none starts (insCache)
    share: { ins, insCache, insAsk, insSig, setupOf, rulesFile, agentPaths },
  };
};
