// `norn status|boot|fill|tick|beat|runs|sched|digest|overlap|branches|dash|remote|smoke|billing|calib|rate|notify|shot` command handlers.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { record, loadState, RecordError, homeOf, copyItems } from '../../lib/records.mjs';
import { countServer } from '../../lib/codeuse.mjs';
import { timeServer } from '../../lib/codetime.mjs';
import { inSession } from '../../lib/codetimerun.mjs';
import { migrateBudgetPriced, CACHE_READ_CALIB } from '../../lib/migrate.mjs';
import { ConfigError, loadProject, loadMachine, metaRoot, updateMachine, pickProject } from '../../lib/config.mjs';
import { fillAll, fillWords, fillLogFile } from '../../lib/fill.mjs';
import { queueOf } from '../../lib/queueorder.mjs';
import { RunError } from '../../lib/runerrors.mjs';
import { providersOf } from '../../lib/executors.mjs';
import { writeStatus, roadItems, trailingRate } from '../../lib/status.mjs';
import { setLift, endLift, readLift, liftOn, LiftError, LIFT_MIN } from '../../lib/ratelift.mjs';
import { projectStates } from '../../lib/runfacts.mjs';
import { calibChanges, CalibError } from '../../lib/calib.mjs';
import { digest, tryDigest } from '../../lib/digest.mjs';
import { projectOverlap, overlapOn, overlapText } from '../../lib/overlap.mjs';
import { refreshBranches, markRefresh, projectBranches, branchLines, deleteBranch, restoreBranch, removeWorktree, restoreWorktree, adoptBranch, dropBranch, BranchActError, branchesView, readBranches } from '../../lib/branches.mjs';
import { runClosure, unclosedWork, unclosedActs, actedOn } from '../../lib/closure.mjs';
import { renderDigest } from '../../lib/views.mjs';
import { bootText } from '../../lib/mcp.mjs';
import { tick, tickLog } from '../../lib/tick.mjs';
import { beat } from '../../lib/beat.mjs';
import { applySettings, floorChanges, merged, split, writeBudget, capsMissing, POLICY_DEFAULTS } from '../../lib/policy.mjs';
import { adapterFor, schedState, liveName, schedApply, schedJobs, realIo } from '../../lib/sched/index.mjs';
import { writeDash, clearDash, dashRestart, restartLine, DashError } from '../../lib/dashlive.mjs';
import { remoteSetup, remoteOff } from '../../lib/remote.mjs';
import { liveFile, liveNow } from '../../lib/liveusage.mjs';
import { deliverableConfig, loadDeliverables, prRows } from '../../lib/deliverables.mjs';
import { fixFacts } from '../../lib/prcache.mjs';
import { readiness } from '../../lib/runs.mjs';
import { firstReason } from '../../lib/waitwords.mjs';
import { ledgerConfig } from '../../lib/ledger.mjs';
import { leaveRunTemp } from '../../lib/scratch.mjs';
import { shot, parseShotArgs, ShotError, SHOT_USAGE } from '../../lib/shot.mjs';
import { fail } from '../../lib/clierr.mjs';
import { BILLING_MODES, BILLING_NAMES, billingChanges, billingLine, isApi, usdCap } from '../../lib/billing.mjs';
import { Usage, shapeUsage, csv, where, roadView, machineOf, projectsDirOf, spendSources, fillOutside, fillIfQueued, h1Flags, whole } from './shared.mjs';

// ---------- S5: norn status / norn tick / norn beat / norn runs / norn sched ----------
export const S5_USAGE = {
  status: 'norn status [--project <name | project.json> | --state D] [--machine F] [--budget F] [--out F]',
  fill: 'norn fill [--project <name | project.json> | --state D] [--for <verb>:<pid>]    (fill the queue of every project on this machine now, in this process, and log its starts to <state>/fill.log. status, requeue, resume and run --after start it detached and return at once, so a kill of those commands cannot reach the runs it starts)',
  tick: 'norn tick [--project <name | project.json>] [--reason R] [--at ISO] [--dry] [--machine F] [--budget F]    (no --project = every project in machine.json; --dry = FAKE claude; --at = wait until that time: the debounce tick)',
  beat: 'norn beat [--project <name | project.json>] [--machine F]    (work-order W4: what the scheduler runs every beat_min min - per project one git ls-remote of main; main moved: fetch it, latch the merged PRs, fill once. No --project = every project in machine.json)',
  runs: 'norn runs [--unreviewed] [--lane L] [--json] [--homes (+ the runs of the other homes of a synced project, read-only: their fetched copies, each "on <home>")] [--project <name | F> | --state D]  |  norn runs review RUN-n --refs X,Y --as checkin|controller  |  norn runs landed RUN-n --why W [--sha S] --as checkin|controller|owner    (a ruling: the work of the run counts as merged on main where git cannot see it - run:RUN-n:merged / :done conditions on its family are met)  |  norn runs drop RUN-n --why W [--refs X,Y] --as checkin|controller|owner    (a ruling: the ended run\'s work is given up - its closure reads dropped, the commits stay on its branch; refused on a live run and on one that ended DONE). The list\'s columns: id, state, outcome (queued: its place and what it waits for), closure state (closure.mjs), lane, stage, executor, notes; --json carries the closure object',
  overlap: 'norn overlap [--project <name | project.json>] [--state D] [--force]    (GAP-12: fetch origin (at most every 10 min; --force now) and list each running lane overlaps with the remote branches and open PRs (gh, GitHub); policy.overlap.enabled false = off)',
  branches: 'norn branches [--project P] [--state D] [--refresh] [--json] | delete <branch> | rmwt <path> | adopt <branch> [--lane L] | drop <branch> --why W [--refs X,Y] (a ruling on its tip now: its work is given up, nothing is deleted; a new commit voids it) | --unclosed [--json] (every branch / worktree whose work nothing carries and every branch more than deliverables.resolve_behind behind with unmerged work, worst first) | undo --undo <json>    (every worktree, local and origin branch of the repo: its lane, state, ahead / behind main, PR, deliverable; --refresh = scan git now (the tick does at each pass, at most every 10 min); the verbs are the dashboard row actions: only a merged branch / a clean worktree, never by itself)',
  boot: 'norn boot --role controller|checkin [--project <name | project.json> | --state D]    (usage-context S6: the norn_boot text - the role pack + the state digest - for a session off the MCP; the tick keeps the controller one in <state>/CONTROLLER.rendered.md; read-only)',
  digest: 'norn digest [--project F | --state D] [--json | --hook]    (the resume digest: what waits for an act, read from the records now; --hook = a SessionStart hook payload; read-only)',
  sched: 'norn sched show|install [--every <min>]|remove [--machine F]    (the machine scheduler, D13: the tick every scheduler.interval_min min (--every sets it, 5 to 120; over 20 on a machine with a synced project: every home needs policy.sync.heartbeat_min at least 10 min above it) and the beat every budget beat_min min, 0 = no beat; install / remove touch the real OS scheduler)',
};

const S5_FLAGS = ['role', 'for', 'project', 'state', 'machine', 'budget', 'out', 'reason', 'dry!', 'force!', 'unreviewed!', 'lane', 'json!', 'refs', 'as', 'hook!', 'homes!', 'why', 'sha', 'at', 'refresh!', 'undo', 'unclosed!', 'every'];

function s5Flags(argv) {
  const flags = {}, pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { pos.push(a); continue; }
    const s = S5_FLAGS.find(f => f.replace(/!$/, '') === a.slice(2));
    if (!s) throw new RunError(`unknown flag ${a}`);
    if (s.endsWith('!')) { flags[a.slice(2)] = true; continue; }
    if (i + 1 >= argv.length) throw new RunError(`${a} needs a value`);
    flags[a.slice(2)] = argv[++i];
  }
  return { flags, pos };
}

export function s5Cmd(argv, env, out, err, { io = realIo } = {}) {   // io: the OS scheduler that norn sched asks and changes
  const [cmd, ...rest] = argv;
  try {
    const { flags, pos } = s5Flags(rest);
    const m = machineOf(flags, env);
    // one notice of a pass, sent beside it: a failed send is said and never fails the pass. Only a batched one reads the batch hours: a bad value there stops no alert
    const tell = (proj, pass, what, { title, body }, cls = 'alert', push = false) => import('../../lib/notify.mjs').then(({ notify, batchHours }) => notify({ title, body, cls, push, machine: m.machine, state: proj.state, env, ...(cls === 'usage' ? { batchH: batchHours(proj) } : {}) }))
      .then(x => out(`${pass} ${proj.name}: notify: ${what} notice ${x.batched ? 'batched' : x.sent ? 'sent' : 'recorded'}`), e => err(`${pass} ${proj.name}: notify (${what}) failed: ${e.message}`));
    if (cmd === 'sched') {
      if (!m.machine) throw new RunError('no machine.json: run norn setup first');
      const was = m.machine.scheduler, every = flags.every === undefined ? was.interval_min : Number(flags.every);
      if (flags.every !== undefined && (pos[0] !== 'install' || !Number.isInteger(every) || every < 5 || every > 120)) throw new RunError(`--every <min> goes with sched install: a whole number from 5 to 120 (got ${pos[0] ?? 'show'} --every ${flags.every})`);
      const sc = { ...was, name: liveName(was.name, m.root), interval_min: every }, a = adapterFor(sc.kind);
      // work-order W4: every job of this install, the tick and the beat (schedJobs); show / install / remove act on each
      const jobs = schedJobs({ ...m.machine, scheduler: sc }, { node: m.machine.node, meta: m.root.replace(/\\/g, '/'), home: m.machine.home }, m.budget);
      if (pos[0] === 'show' || !pos.length) {
        for (const o of jobs) { const p = a.plan(o); for (const f of p.files) out(`=== ${f.path}\n${f.content}`); for (const c of p.install) out('$ ' + c.join(' ')); const s = schedState(a, o, io); out(`${o.job} installed: ${s.installed && !s.foreign ? 'yes' : s.foreign ? `no (task '${o.name}' belongs to the install at ${s.owner})` : 'no'}${o.interval_min ? '' : ' (every 0 min: off)'}`); }
        return 0;
      }
      // OOTB F-4: never install over / remove the task of ANOTHER install (schtasks /F would overwrite it)
      if (['install', 'remove'].includes(pos[0])) for (const o of jobs) { const s = schedState(a, o, io); if (s.foreign) throw new RunError(`task '${o.name}' belongs to the install at ${s.owner}, not this one (${o.meta}): rerun norn setup to derive this install's own task name`); }
      if (pos[0] === 'install' && !m.machine.projects.length) throw new RunError('no project registered: add a project first (norn project new --root <repo>)');
      // META-OOTB F-3: no unattended check-ins before the caps are set (unset = no limit); one line, no usage text
      const miss = pos[0] === 'install' ? capsMissing(m.budget) : [];
      if (miss.length) { err(`error: no caps set in ${m.budgetFile.replace(/\\/g, '/')} (missing ${miss.join(', ')}): run norn setup (writes the starter caps when the file is absent) or set them in the dashboard Settings (Workers & budget), then sched install again`); return 2; }
      if (['install', 'remove'].includes(pos[0])) {
        for (const o of jobs) {
          for (const l of schedApply(pos[0], a, o, sc.kind, io)) out(l);
          // machine.json follows the tick's own task: a tick that was not installed leaves the old interval, a beat that fails after it does not
          if (o.job === 'tick' && (sc.name !== was.name || every !== was.interval_min)) updateMachine(m.mf, raw => ({ scheduler: { ...raw.scheduler, name: sc.name, interval_min: every } }));
        }
        // a home with no open dashboard polls the ledger with its tick alone, and its stamp (rounded down to 5 min) reaches the others a minute or two later
        const lim = every + 10;
        if (pos[0] === 'install' && m.machine.ledger?.home_id && lim > POLICY_DEFAULTS.sync.heartbeat_min) out(`note: a tick every ${every} min: set policy.sync.heartbeat_min (Settings: Tell me: a home silent after) to ${lim} or more on every home of a synced project, or a healthy home with no open dashboard is told as silent between two of its ticks`);
        return 0;
      }
      throw new RunError(`sched needs show | install | remove (got ${pos[0]})`);
    }
    if (cmd === 'beat') {   // work-order W4: the scheduled light pass (beat.mjs); a project that does not load is said and skipped
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      const files = flags.project ? [pickProject(flags, env)] : (m.machine?.projects || []).map(p => p.config), projects = [];
      if (!files.length) throw new RunError('no project: pass --project <project.json> or register one (norn project add)');
      for (const f of files) try { projects.push(loadProject(f, { meta: m.root })); } catch (e) { err(`beat ${f}: ${e.message}`); }
      const r = beat(projects), sent = r.rows.flatMap((x, i) => (x.notices ?? []).map(n => tell(projects[i], 'beat', 'merge', n, 'merge')));
      for (const x of r.rows) out(`beat ${x.project}: ${x.act}${x.act === 'moved' ? ` ${String(x.from ?? '-').slice(0, 9)}..${x.to.slice(0, 9)}, latched ${x.latched.join(' ') || '-'}` : ''}${x.why ? ` - ${x.why}` : ''}`);
      for (const f of r.filled) out(fillWords(f, ''));
      if (r.filled.length) for (const p of projects) roadView(p.state, p, err);   // issue #87: a run the fill started shows in the roadmap view
      return Promise.all(sent).then(() => 0);
    }
    if (cmd === 'tick') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      const files = flags.project ? [pickProject(flags, env)] : (m.machine?.projects || []).map(p => p.config);
      if (!files.length) throw new RunError('no project: pass --project <project.json> or register one (norn project add)');
      if (flags.at) {   // META-CHECKIN-DIET R1: the debounce tick waits for its window (+2 s clock slack), at most an hour
        const ms = Date.parse(flags.at) + 2000 - Date.now();
        if (!Number.isFinite(ms)) throw new RunError(`--at needs an ISO time (got ${flags.at})`);
        if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(ms, 3600e3));
      }
      // usage-priced S1: a budget still on the cache-read calibration is migrated once (usd_per_pct: the stored ratio priced at its reading's window), so the
      // merge never leaves it unmeasured; a failed derivation is said every tick, the file as it was, until norn calib sets the key
      if (Object.hasOwn(m.budget, CACHE_READ_CALIB)) {
        try { for (const l of migrateBudgetPriced(m.budgetFile, spendSources(m, env))) out(`tick: ${l}`); m.budget = machineOf(flags, env).budget; }
        catch (e) { err(`tick: budget migration failed: ${e.message}`); }
      }
      let code = 0;
      const flushes = [];
      const pass = proj => {
        // NORN-WATCH S5 notice policy: a due FYI batch (oldest >= notify.batch_h) leaves on the tick too; its failure never fails the tick
        flushes.push(import('../../lib/notify.mjs').then(({ flushNotices, batchHours }) => flushNotices({ state: proj.state, batchH: batchHours(proj), machine: m.machine, env }))
          .then(x => { if (x.sent) out(`tick ${proj.name}: notify: FYI digest of ${x.count} sent`); }, e => err(`tick ${proj.name}: notify flush failed: ${e.message}`)));
        const r = tick({ project: proj, machine: { ...(m.machine || {}), claude: { ...(m.machine?.claude || {}), projects_dir: projectsDirOf(m.machine, env) } },
          budget: m.budget, budgetFile: m.budgetFile, reason: flags.reason || 'manual', dry: !!flags.dry, ledger: ledgerConfig(m.machine, { metaRoot: m.root, machineFile: m.mf }), boot: bootText, ...(env.META_HB_MS ? { hbMs: Number(env.META_HB_MS) } : {}) });
        (r.code ? err : out)(r.msg);
        if (!flags.dry) roadView(proj.state, proj, err);   // issue #87: a run the sweep ended / a fill started shows in the roadmap view
        const say = (what, n, cls, push) => flushes.push(tell(proj, 'tick', what, n, cls, push));
        if (r.notice) say(r.notice.cls === 'vendor' ? 'vendor outage' : 'login', r.notice);   // META-AUTH: once per outage
        if (r.hold_notice) say('hold', r.hold_notice);      // GAP-1: ONE per hold of all queued work (holds.mjs: hold.json notified) - the owner must act
        if (r.pause_notice) say('pause', r.pause_notice);   // RM-37: ONE per run asked to pause that reached no clean point within policy.pause.clean_min (pause.mjs)
        if (r.lost_notice) say('lost-runs', r.lost_notice); // META-CATCH S1: ONE per sweep that handled dead runs ("machine rebooted at T: n runs lost, m relaunched")
        for (const n of r.sync_notices || []) say('sync', n);     // HOME-MAIL S3: ONE per broken sync rule (sync.mjs syncAlerts: a stale heartbeat, our mail unacked there) + S2's urgent arrivals
        for (const n of r.mended_notices || []) say('log', n);     // ONE per record log a full disk or a power cut tore (records.mjs mendLogs)
        for (const n of r.stuck_notices || []) say('stuck', n);   // META-CATCH S1: ONE per new stuck flag (stuck.mjs: stuck.json noticed)
        for (const n of r.merge_notices || []) say('merge', n, 'merge');   // one per merge this pass recorded
        // META-GUARD R1: one "usage" notice per new GRD alarm - batched into the FYI digest unless policy guard.push
        for (const g of r.guard || []) say(`usage ${g.id}`, { title: `${g.run} ${g.cls}`, body: `${g.id}${g.lane ? ' ' + g.lane : ''}: ${g.why}` }, 'usage', !!r.guard_push);
        return r.code;
      };
      // each project on its own, as the beat's: one whose project.json does not load, or whose pass threw, is said and the others still get their tick
      // (it ended them all: every project after it kept an old status). The exit code tells it
      for (const f of files) {
        let proj = null, n;
        try { n = pass(proj = { ...loadProject(f, { meta: m.root }), ...(flags.project && flags.state ? { state: flags.state } : {}) }); }   // --state wins, as where()
        catch (e) {
          if (proj) tickLog(proj.state, `tick ${proj.name}: ended early: ${e.message}`);
          err(`tick ${proj?.name ?? f}: ${e instanceof ConfigError ? e.message : e.stack}`); n = e instanceof ConfigError ? 2 : 1;
        }
        code = Math.max(code, n);
      }
      return Promise.all(flushes).then(() => code);
    }
    const { project, state } = where(flags, env);
    if (cmd === 'fill') {   // outside-kills S1: the detached filler (fillOutside); nobody reads its output, so its rows also go to <state>/fill.log
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      const log = l => { out(l); try { fs.appendFileSync(fillLogFile(state), `${new Date().toISOString()} fill pid ${process.pid}${flags.for ? ' for ' + flags.for : ''}: ${l}\n`); } catch { /* the log never fails the fill */ } };
      for (const q of fillAll(state)) log(fillWords(q, path.basename(state)));
      return 0;
    }
    if (cmd === 'status') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      fillOutside(state, 'status', out);   // a slot a kill / lost run freed (META-GT12)
      const s = writeStatus({ state, project: project?.name, policy: project?.policy, providers: providersOf(project), budget: m.budget, projectsDir: projectsDirOf(m.machine, env), usageJson: m.machine?.usage || {}, ci: project?.ci,
        cacheFile: path.join(state, 'usage-cache.json'), digest: tryDigest(state, project || {}), roadmap: roadItems(state, project || {}) }, flags.out || path.join(state, 'STATUS.md'));
      out(s.line);
      return 0;
    }
    if (cmd === 'overlap') {   // GAP-12: refresh the overlap cache (a lane start spawns this; the tick refreshes too) and print it
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      if (!project) throw new RunError('overlap needs --project (the repo whose origin is compared)');
      if (!overlapOn(project.policy)) { out(`overlap ${project.name}: the overlap check is off (policy.overlap.enabled false)`); return 0; }
      const c = projectOverlap({ ...project, state }, { force: !!flags.force });
      if (!c) { out(`overlap ${project.name}: no repo to compare`); return 0; }
      if (c.fetch_error) err(`overlap ${project.name}: ${c.fetch_error}`);
      const ls = Object.values(c.lanes || {});
      if (!ls.length) out(`overlap ${project.name}: no running lane`);
      for (const l of ls) {
        if (!l.overlaps.length) out(`${l.lane}: no overlap (${l.files} changed file${l.files === 1 ? '' : 's'})`);
        for (const o of l.overlaps) out(`${l.lane}: ${overlapText(o)}: ${o.files.join(', ')}${o.n > o.files.length ? ', ...' : ''}${o.url ? ` ${o.url}` : ''}`);
      }
      return 0;
    }
    if (cmd === 'branches') {   // owner ask 2026-11-19: the branch / worktree view (branches.mjs); the verbs are the page's row actions
      if (!project) throw new RunError('branches needs --project (the repo to list)');
      const p = { ...project, state }, [verb, arg] = pos, say = x => out(flags.json ? JSON.stringify(x) : Object.entries(x).map(([k, v]) => `${k} ${v ?? '-'}`).join(' · '));
      try {
        if (verb === 'delete') return say(deleteBranch(p, arg)), 0;
        if (verb === 'rmwt') return say(removeWorktree(p, arg)), 0;
        if (verb === 'adopt') return say(adoptBranch(p, arg, { lane: flags.lane || null, by: 'owner' })), 0;
        if (verb === 'drop') return say(dropBranch(p, arg, { why: flags.why, refs: csv(flags.refs) || [], by: 'owner' })), 0;
        if (verb === 'undo') {
          let u; try { u = JSON.parse(flags.undo || ''); } catch { throw new RunError('--undo needs the JSON a delete / rmwt printed'); }
          return say(u.path ? restoreWorktree(p, u) : restoreBranch(p, u)), 0;
        }
      } catch (e) { if (e instanceof BranchActError) { err(`error: ${e.message}`); return e.code === 400 ? 2 : 1; } throw e; }
      if (verb) throw new RunError(`branches: unknown verb ${verb} (delete | rmwt | adopt | drop | undo)`);
      if (flags.unclosed) {   // run-closure S3 (SPEC 2.4): the standing check, worst first
        const st = loadState(state), v = projectBranches(p, { items: st.items });
        if (!v.at) { out(`branches ${project.name}: not scanned yet - run norn branches --refresh`); return 0; }
        const rows = unclosedWork(v, { items: st.items, behind: deliverableConfig(p).resolve_behind });
        if (flags.json) { out(JSON.stringify(rows)); return 0; }
        out(`branches ${project.name}: ${rows.length} unclosed, scanned ${v.at}`);
        for (const r of rows) out(`${r.kinds.join('+').padEnd(20)} ${r.name}  ${r.ahead == null ? '' : `+${r.ahead}/-${r.behind} `}${r.lane ? `lane ${r.lane} ` : ''}${r.run ? `last ${r.run} ` : ''}- ${r.why}${r.path ? ` (${r.path})` : ''}${r.acts.length ? ` · do: ${unclosedActs(r).join(' | ')}` : ''}`);
        return 0;
      }
      const show = () => {
        const v = projectBranches(p);
        if (flags.json) { out(JSON.stringify(v)); return 0; }
        if (!v.at) { out(`branches ${project.name}: not scanned yet - run norn branches --refresh`); return 0; }
        out(`branches ${project.name}: ${v.rows.length} rows, scanned ${v.at} · ${Object.entries(v.counts).filter(([, k]) => k).map(([k, x]) => `${x} ${k}`).join(' · ')}`);
        for (const l of branchLines(v)) out(l);
        return 0;
      };
      if (flags.refresh) markRefresh(state);   // the start mark the tick reads (branches.mjs tickBranches): the CLI writes it, not the dashboard
      // the beat starts this scan at every move of main: a merge shows in the roadmap view with it, not at the next run's end
      return flags.refresh ? refreshBranches(p).then(c => { if (c.error) err(`branches ${project.name}: ${c.error}`); roadView(state, project, err); return show(); }) : show();
    }
    if (cmd === 'boot') {   // usage-context S6: the norn_boot text for a session off the MCP (mcp.mjs bootText: no heartbeat, nothing written)
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      if (!['controller', 'checkin'].includes(flags.role)) throw new RunError('boot needs --role controller or --role checkin');
      out(bootText(state, project, flags.role, { env }).text);
      return 0;
    }
    if (cmd === 'digest') {
      if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
      if (flags.hook && (env.META_RUN_ID || env.META_ROLE === 'checkin')) return 0;   // supervised runs in the main checkout: interactive sessions only
      const d = digest(state, project || {});
      if (flags.json) out(JSON.stringify(d, null, 1));
      else if (flags.hook) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'NORN RESUME DIGEST (norn digest; act on every row):\n' + renderDigest(d) } }));
      else out(renderDigest(d).trimEnd());
      return 0;
    }
    // runs
    if (pos[0] === 'review') {
      if (pos.length !== 2) throw new RunError('runs review needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller');
      record(state, { kind: 'run', ev: 'review', id: pos[1], by, data: { refs: csv(flags.refs) || [] } });
      out(`${pos[1]} reviewed`);
      return 0;
    }
    if (pos[0] === 'landed') {   // META-AUTONOMY R1: a check-in ruling "counted merged" as a recorded fact (after.mjs honours it)
      if (pos.length !== 2) throw new RunError('runs landed needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller|owner');
      if (!flags.why) throw new RunError('runs landed needs --why (the ruling, e.g. DEC-n)');
      record(state, { kind: 'run', ev: 'landed', id: pos[1], by, data: { why: flags.why, ...(flags.sha ? { sha: flags.sha } : {}) } });
      out(`${pos[1]} landed (${flags.why})`);
      fillIfQueued(state, 'landed', out);   // work-order W3: the run:X:merged (or a successor's run:Y:done) the ruling meets starts its waiter now
      return 0;
    }
    if (pos[0] === 'drop') {   // run-closure S3: a ruling 'the work of this ended run is given up' (closure.mjs: dropped); nothing is deleted
      if (pos.length !== 2) throw new RunError('runs drop needs one RUN id');
      const by = flags.as || env.META_ROLE;
      if (!by) throw new RunError('no role: pass --as checkin|controller|owner');
      if (!flags.why) throw new RunError('runs drop needs --why (why the work is given up)');
      const r = loadState(state).items[pos[1]];
      if (r?.kind === 'run' && !['exited', 'lost', 'killed'].includes(r.state)) { err(`error: ${pos[1]} is ${r.state}: a live run's work is not given up (stop it first)`); return 2; }
      record(state, { kind: 'run', ev: 'drop', id: pos[1], by, data: { why: flags.why, refs: csv(flags.refs) || [] } });
      out(`${pos[1]} dropped (${flags.why})`);
      return 0;
    }
    if (pos.length) throw new RunError(`unexpected ${pos[0]}`);
    const st0 = loadState(state);
    const items = Object.values(st0.items).filter(i => i.kind === 'run' && (!flags.lane || i.data.lane === flags.lane)
      && (!flags.unreviewed || (['exited', 'lost', 'killed'].includes(i.state) && !i.review)));
    // RM-46 S3: --homes adds the other homes' runs from their copies (read-only: never queued here, never reviewed here); lane = this home's form (b/x)
    if (flags.homes) items.push(...copyItems(state, 'run').filter(i => !flags.lane || i.data.lane === flags.lane));
    // run-closure S3: each ended run's closure (closure.mjs) from the records and branches.json - no git here
    const facts = readBranches(state), dlvs = Object.values(loadDeliverables(state)), home = homeOf(state), cctx = { items: st0.items, facts, dlvs, pr_rows: prRows(state, dlvs), cited: actedOn(Object.values(st0.items)), home,
      rows: branchesView({ facts, items: st0.items, dlvs, project: project?.name ?? null, home: home?.id ?? null }).rows };
    const clo = Object.fromEntries(items.filter(i => !i.home).map(i => [i.id, runClosure(i, cctx)]));
    if (flags.json) out(JSON.stringify(items.map(({ history: _history, ...i }) => ({ ...i, outcome: i.end?.outcome ?? null, closure: clo[i.id] ?? null })), null, 1));
    const pos1 = Object.fromEntries(queueOf(items.filter(i => !i.home), {}, fixFacts(state)).map(q => [q.id, q]));
    // what a queued run waits for, in the lane row's words: the first unmet term of the fill's own walk. The column said "not_before -", whatever held it
    const walk = new Map(!flags.json && items.some(i => !i.home && i.state === 'queued') ? readiness(state).map(r => [r.id, r]) : []);
    const label = id => { const s = st0.items[id]?.data?.stage; return s ? `${id} (${s})` : id; }, waitsFor = i => { const f = firstReason(walk.get(i.id), { label }); return !f ? 'starting' : `${f.text}${f.more ? ` (+${f.more} more: norn ready)` : ''}`; };
    const col3 = i => pos1[i.id] ? `#${pos1[i.id].position} ${waitsFor(i)}` : i.end?.outcome ?? '-';
    if (!flags.json) for (const i of items) out(`${i.id}  ${i.state}  ${col3(i)}  ${clo[i.id]?.state ?? '-'}  ${i.data.lane ?? '-'}  ${i.data.stage ?? '-'}  ${i.data.executor ?? i.data.kind}  ${i.data.notes ?? i.data.final ?? ''}${i.home ? `  on ${i.home}` : ''}`);
    return 0;
  } catch (e) {
    if (e instanceof RunError || e instanceof ConfigError || (e instanceof RecordError && e.code === 2)) return fail(err, e.message, shapeUsage(e, S5_USAGE[cmd]));
    if (e instanceof RecordError) { err('error: ' + e.message); return e.code; }
    throw e;
  }
}

// ---------- S8: norn dash / norn smoke (long-running: they return undefined and set process.exitCode themselves) ----------
export const DASH_USAGE = 'usage: norn dash [--port N (0 = random)] [--project <project.json>]... [--open | --no-open]    (default: machine.json dash.port + registered projects; a browser opens only on a terminal or with --open)  |  norn dash --background    (the live dashboard of this install, started detached with no window unless it already answers; the way to start it from a shell)  |  norn dash restart    (the live dashboard of this install: stops ONLY its recorded pid, starts it detached on the configured port; a taken port = an error naming the holder)';

export function dashCmd(argv, env, out, err) {
  for (const e of new Set([process.env, env])) leaveRunTemp(e);   // env can be a copy (norn.mjs scopedEnv)
  if (argv[0] === 'restart') return dashRestartCmd(argv.slice(1), env, out, err);
  if (argv[0] === '--background') return dashRestartCmd(argv.slice(1), env, out, err, { keep: true });
  const o = { projects: [], open: null, port: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open') o.open = false;
    else if (a === '--open') o.open = o.open ?? true;
    else if (a === '--port' && /^\d+$/.test(argv[i + 1] || '')) o.port = Number(argv[++i]);
    else if (a === '--project' && i + 1 < argv.length) o.projects.push(argv[++i]);
    else return fail(err, 'unexpected ' + a, DASH_USAGE);
  }
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine, projects;
  try {
    machine = loadMachine(mf, { meta: root });
    projects = (o.projects.length ? o.projects : machine.projects.map(p => p.config)).map(f => loadProject(f, { home: machine.home, meta: root }));
  } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  // META-ADOPT A3: zero projects is a start, not an error - the page opens on Add a project (and re-reads machine.json when it changes)
  import('../../dash/server.mjs').then(({ createDashboard }) => {
    const d = createDashboard({ projects, machine, budgetFile: path.join(root, 'local', 'budget.json'), liveUsage: liveFile(root), metaRoot: root, env, registered: !o.projects.length });
    // RM-a-92: one code-use line per 15 minutes that served a request; code-heat S1: one code-time line per 15 minutes with busy time,
    // under the counters' rule. Neither in a profiler session (code-heat S5: the profiler alone, uncounted)
    if (!inSession()) { const use = countServer({ env }); d.server.on('request', use.hit); timeServer({ env, counted: use.counting }); }
    const bind = machine.dash?.bind || '127.0.0.1';
    d.server.on('error', e => { err('error: ' + e.message); process.exit(1); });
    const cfgPort = machine.dash?.port ?? 8737;
    d.server.listen(o.port ?? cfgPort, bind, () => {
      const url = `http://${bind}:${d.server.address().port}/`;
      // META-DASH-LIVE: the install's live dashboard (configured port, registered projects) records itself for `norn dash restart`
      if (d.server.address().port === cfgPort && !o.projects.length) {
        try {
          writeDash(root, { pid: process.pid, port: cfgPort, bind, root, started: new Date().toISOString() });
          process.on('exit', () => clearDash(root, process.pid));
          for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => process.exit(130));
        } catch (e) { err('warn: dashboard record not written: ' + e.message); }
        // b86-gaps S6 (owner Q-b-92 a): a pull that changed engine code restarts this dashboard, never while a chat turn runs
        // (busy re-reads machine.json: a project added on the page since the start counts; a read that throws = no restart that minute)
        Promise.all([import('../../lib/dashstale.mjs'), import('../../lib/chat.mjs')]).then(([{ watchStale }, { readThread, turnRunning }]) =>
          watchStale({ env, busy: () => loadMachine(mf, { meta: root }).projects.some(m => turnRunning(readThread(loadProject(m.config, { home: machine.home, meta: root }).state).items)) }), e => err('warn: no stale-code watch: ' + e.message));
      }
      out(`DASH ${url} - ${projects.length ? 'projects ' + projects.map(p => p.name).join(', ') : 'no project yet: add one on the page (or norn project new --root <repo>)'} (Ctrl+C stops)`);
      // a browser tab only for a human at a terminal, or when asked; a script / agent gets the URL alone. --no-open always wins
      if (!(o.open === null ? process.stdout.isTTY : o.open)) { if (o.open === null) out('browser: not opened (not a terminal) - pass --open to open it'); return; }
      const [c, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
      try { spawn(c, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref(); } catch { /* no browser: the URL is printed */ }
    });
  }, e => { err('error: ' + e.message); process.exitCode = 1; });
  return undefined;
}

// ---------- META-CONTROLLER C6: norn remote setup | off [--apply] (SPEC sec. 5; never installs anything, never Funnel) ----------
export const REMOTE_USAGE = 'usage: norn remote setup | off [--apply] [--host <pc>.<tailnet>.ts.net] [--login <you>]    (the same switch as Turn on / Turn off in the dashboard (the phone icon beside the cog). setup: checks for tailscale and prints each command + what it does; only --apply runs "tailscale serve --bg http://127.0.0.1:<dash.port>" and then writes machine.json dash.remote; off: prints, and with --apply sets dash.remote.enabled false, then runs "tailscale serve --https=443 off". A running dashboard takes either at once)';

export function remoteCmd(argv, env, out, err) {
  const [sub, ...rest] = argv;
  if (!['setup', 'off'].includes(sub)) return fail(err, sub ? `unknown remote subcommand ${sub}` : 'missing subcommand', REMOTE_USAGE);
  if (rest.some(a => /funnel/i.test(a))) { err('error: Tailscale Funnel puts the dashboard on the public internet - refused (a page that starts agents on this PC stays inside your own tailnet)'); return 2; }
  const o = { apply: false, host: null, login: null };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--apply') o.apply = true;
    else if (sub === 'setup' && (a === '--host' || a === '--login') && rest[i + 1]) o[a.slice(2)] = rest[++i];
    else return fail(err, 'unexpected ' + a, REMOTE_USAGE);
  }
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine;
  try { machine = loadMachine(mf, { meta: root }); } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  return sub === 'setup' ? remoteSetup({ machineFile: mf, machine, ...o, env, out }) : remoteOff({ machineFile: mf, machine, apply: o.apply, env, out });
}

// keep = `norn dash --background`: the recorded dashboard answering stays; else it starts as restart starts it (detached, hidden).
// Losing the port to another restart of this install (the dashboard restarts itself after a pull) is a success: exit 0
function dashRestartCmd(argv, env, out, err, { keep = false } = {}) {
  if (argv.length) return fail(err, 'unexpected ' + argv[0], DASH_USAGE);
  const root = metaRoot(env), mf = path.join(root, 'local', 'machine.json');
  if (!fs.existsSync(mf)) { err('error: no machine.json: run norn setup'); return 1; }
  let machine;
  try { machine = loadMachine(mf, { meta: root }); } catch (e) { if (!(e instanceof ConfigError)) throw e; err('error: ' + e.message); return 2; }
  const port = machine.dash?.port ?? 8737, bind = machine.dash?.bind || '127.0.0.1';
  dashRestart({ root, port, bind, env, keep }).then(r => {
    out(restartLine(r, { keep }));
    process.exitCode = 0;
  }, e => { err('error: ' + (e instanceof DashError ? e.message : e.stack)); process.exitCode = 1; });
  return undefined;
}

export function smokeCmd(argv, env, out, err) {
  const bad = argv.find(a => !['--keep', '--update-goldens'].includes(a));
  if (bad) return fail(err, 'unexpected ' + bad, 'norn smoke [--keep] [--update-goldens]');
  import('../../lib/smoke.mjs').then(({ smoke }) => smoke({ out, err, keep: argv.includes('--keep'), update: argv.includes('--update-goldens') }))
    .then(c => { process.exitCode = c; }, e => { err(e.stack); process.exitCode = 1; });
  return undefined;
}

// ---------- billing modes: norn billing [<mode>] [--usd-per-day N|off] (how the Claude account is paid for -> the usage guard) ----------
export const BILLING_USAGE = `usage: norn billing [${BILLING_NAMES.join(' | ')}] [--usd-per-day N | off] [--keep-caps] [--budget F] [--machine F]    (no mode = show the mode in force and the modes; a plan mode sets the weekly guard, the rate cap and the worker cap that fit the plan (--keep-caps: the billing key only); api = pay per token: no weekly guard, no calibration, an optional daily $ cap. Queued runs start under the new mode: the fill reads the budget in force.)`;

export function billingCmd(argv, env, out, err) {
  try {
    const mode = argv[0] && !argv[0].startsWith('--') ? argv[0] : undefined;
    const f = h1Flags(mode === undefined ? argv : argv.slice(1), ['usd-per-day', 'keep-caps!', 'budget', 'machine']);
    const m = machineOf({ budget: f.budget, machine: f.machine }, env), stateRoot = path.join(metaRoot(env), 'state');
    if (mode === undefined && f['usd-per-day'] === undefined) {
      out(billingLine(m.budget, null, { stateRoot, projectsDir: projectsDirOf(m.machine, env) }));
      for (const b of BILLING_MODES) out(`  ${b.name === m.budget.billing ? '*' : ' '} ${b.name.padEnd(8)} ${b.label}: ${b.summary}`);
      return 0;
    }
    const name = mode ?? m.budget.billing;
    if (!name) throw new Usage('name a mode: no billing mode is set yet', null);
    let changes;
    try { changes = billingChanges(name, { usdPerDay: f['usd-per-day'] }); } catch (e) { throw new Usage(e.message, null); }
    if (f['keep-caps']) changes = { billing: changes.billing, ...(changes.api_usd_per_day !== undefined ? { api_usd_per_day: changes.api_usd_per_day } : {}) };
    let updated;
    try { updated = applySettings(merged(m.budget, {}), floorChanges(merged(m.budget, {}), changes).changes); } catch (e) { if (e.status === 400) throw new Usage(e.message, null); throw e; }   // validated as a Settings save
    writeBudget(m.budgetFile, m.budget, updated);
    const B = { ...m.budget, ...split(updated).budget };   // GAP-2: queued runs read the budget at fill (runs.mjs liveBudget): nothing to rewrite
    out(`billing ${m.budgetFile}: ${Object.entries(changes).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    out(billingLine(B, null, { stateRoot, projectsDir: projectsDirOf(m.machine, env) }));
    if (isApi(B) && usdCap(B) === null) out('note: no daily $ cap - only the worker cap limits spend (norn billing api --usd-per-day N)');
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, BILLING_USAGE);
    throw e;
  }
}

// ---------- META-USAGE-WEEK: norn calib [--pct N] [--model <family>] [--at <ISO UTC>] [--budget F] (a usage reading -> the budget) ----------
// usage-priced S1: the weekly reading re-derives usd_per_pct (list-price $ per 1 %: the priced spend STATUS sums, accountSpend, over
// [week start, the reading) / its %). With no --pct the reading is Claude Code's own (liveusage.liveNow, the readers' one choice: under 30 min old, DEC-a-882).
// model-limits S2c: --model records a model's reading (model_calib.<family>.*); the changes and their words are engine/lib/calib.mjs.
export const CALIB_USAGE = 'usage: norn calib [--pct N (0-100)] [--model <family>] [--at <YYYY-MM-DDTHH:MMZ>, default now] [--budget F] [--machine F]    (records a weekly reading: calib_time_utc + calib_pct - the owner\'s claude.ai reading, or with no --pct Claude Code\'s live one (local/live-usage.json, under 30 min old); N >= 10 re-derives usd_per_pct, list-price $ per 1 %, from the week start; --model records that model\'s reading instead (model_calib.<family>.pct + .time_utc; a family haiku | sonnet | opus | fable, or a model name of one; needs --pct): its rate, list-price $ per 1 %, comes from the family\'s own spend at N >= 10; appends usage/CALIB.txt when it exists)';

export function calibCmd(argv, env, out, err) {
  try {
    const f = h1Flags(argv, ['pct', 'model', 'at', 'budget', 'machine']), now = Date.now();
    if (f.model !== undefined && f.pct === undefined) throw new Usage('--model goes with --pct: the live reading is the weekly one', null);
    const live = f.pct === undefined ? liveNow({ env }, now) : null;
    if (f.pct === undefined && !live) throw new Usage('--pct is required: no live reading under 30 min old (local/live-usage.json)', null);
    if (live && f.at !== undefined) throw new Usage('--at goes with --pct: the live reading carries its own time', null);
    if (!live && (!/^\d+(\.\d+)?$/.test(f.pct) || Number(f.pct) > 100)) throw new Usage(`--pct must be a number 0-100 (got ${f.pct})`, null);
    const pct = live ? live.seven_day_pct : Number(f.pct), src = live ? 'live reading' : 'owner reports';
    const at = live ? live.at_utc.slice(0, 19) + 'Z' : f.at ?? new Date(now).toISOString().slice(0, 16) + 'Z', atMs = Date.parse(at);
    if (!Number.isFinite(atMs) || atMs > now + 60000) throw new Usage(`--at must be a past UTC instant YYYY-MM-DDTHH:MMZ (got ${at})`, null);
    const m = machineOf({ budget: f.budget, machine: f.machine }, env);
    // the same sources the status sums
    const c = calibChanges({ budget: m.budget, ...spendSources(m, env) }, { pct, at, model: f.model, src, now });
    let updated;
    try { updated = applySettings(merged(m.budget, {}), floorChanges(merged(m.budget, {}), c.changes).changes); } catch (e) { if (e.status === 400) throw new Usage(e.message, null); throw e; }   // the policy rows, as the dash Settings save
    writeBudget(m.budgetFile, m.budget, updated);
    const cf = path.join(m.root, 'usage', 'CALIB.txt');
    if (fs.existsSync(cf)) {
      const txt = fs.readFileSync(cf, 'utf8'), n = Math.max(0, ...[...txt.matchAll(/^CALIBRATION (\d+) /gm)].map(x => Number(x[1]))) + 1;
      fs.appendFileSync(cf, `${txt.endsWith('\n') || !txt ? '' : '\n'}\nCALIBRATION ${n} ${at}: ${c.calib}\n`);
      out(`${cf}: CALIBRATION ${n} appended`);
    }
    out(`calib ${m.budgetFile}: ${c.lines[0]}`);
    out(c.lines[1]);
    return 0;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError || e instanceof CalibError) return fail(err, e.message, CALIB_USAGE);
    throw e;
  }
}

// ---------- rate-override S1 (RM-a-106, DEC-b-200): norn rate - the rate hold and the owner's timed lift of it (ratelift.mjs) ----------
export const RATE_USAGE = `usage: norn rate [lift [--min N (${LIFT_MIN.min}-${LIFT_MIN.max}, default ${LIFT_MIN.default})] --why W | lift --end [--why W]] [--as owner|dashboard|controller] [--project <name | project.json> | --state D] [--budget F] [--machine F]    (no argument: the trailing 2 h rate, the cap, the verdict and the lift in force. lift: Claude dispatch goes on past the rate cap until now + N min - the measured rate stays shown, the lift ends by itself, binds every project of the state root and is a decision on lane rate-lift; a controller chat quotes the owner in --why; a check-in or a call inside a run is refused, exit 3. --end: the cap holds again at once. Both rewrite every project's STATUS.md and fill the queues)`;

const hm = iso => iso.slice(0, 16) + 'Z';
// a lift moves the verdict every project reads: each project's STATUS.md and the account reading now, then one detached fill (fillAll
// walks every project of the state root) - no tick between the owner's act and the start (the fill reads the reading, not the file)
function restatus(state, m, env, out) {
  const known = new Map();   // the machine's projects by state dir: their name, policy, executors and CI line, as norn status writes them
  for (const e of m.machine?.projects ?? []) { try { const p = loadProject(e.config, { meta: m.root }); known.set(path.resolve(p.state), p); } catch { /* a config that does not load: its state still gets a STATUS, by its folder name */ } }
  for (const s of projectStates(state)) {
    const p = known.get(path.resolve(s)) ?? null;
    out(writeStatus({ state: s, project: p?.name ?? path.basename(s), policy: p?.policy, providers: providersOf(p), budget: m.budget, projectsDir: projectsDirOf(m.machine, env), usageJson: m.machine?.usage || {}, ci: p?.ci,
      cacheFile: path.join(s, 'usage-cache.json'), digest: tryDigest(s, p || {}), roadmap: roadItems(s, p || {}) }).line);
  }
  fillOutside(state, 'rate', out);
}

function showRate(state, r, rateWords, now, out) {
  const l = liftOn(readLift(state), now.getTime());
  out(`rate: ${rateWords} -> ${!r.over ? 'within cap' : l ? 'over cap, lifted' : 'OVER CAP: no new Claude dispatch'}`);
  out(l ? `lift: by ${l.by} since ${hm(l.at)} until ${hm(l.until)} (rate then ${l.rate ?? 'n/a'} %/h vs cap ${l.cap ?? 'none'}; ${l.why}) - ends by itself; end it now: norn rate lift --end` : 'lift: none (norn rate lift --why W lifts the hold for 120 min)');
}
// --end: the lift in force ends now, a decision says who ended whose lift -> true when there was one (its STATUS rewrite is the caller's)
function endRate(state, { by, run, why, now }, out) {
  const l = endLift(state, { by, run, now: now.getTime() });
  if (!l) { out('no rate hold lift in force: nothing to end'); return false; }
  const d = record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'rate-lift', question: 'end the usage rate hold lift?', choice: `ended the lift of ${l.by} (until ${hm(l.until)}) at ${hm(now.toISOString())}`,
    why: why || `ended by ${by} (norn rate lift --end)`, rate_lift: { by: l.by, at: l.at, until: l.until, rate: l.rate, cap: l.cap, why: l.why, ended: now.toISOString(), ended_by: by } } });
  out(`ENDED: the rate hold lift of ${l.by} (until ${hm(l.until)}) - the cap holds again (${d.id})`);
  return true;
}

export function rateCmd(argv, env, out, err) {
  try {
    const lift = argv[0] === 'lift', f = h1Flags(lift ? argv.slice(1) : argv, ['min', 'why', 'end!', 'as', 'project', 'state', 'budget', 'machine']);
    if (!lift && (f.min !== undefined || f.why !== undefined || f.end || f.as !== undefined)) throw new Usage('--min, --why, --end and --as go with norn rate lift', null);
    if (f.end && f.min !== undefined) throw new Usage('--end takes no --min', null);
    const { state } = where(f, env), m = machineOf(f, env), now = new Date(), by = f.as || env.META_ROLE || 'owner', run = env.META_RUN_ID || null;
    const r = trailingRate({ ...spendSources(m, env), cacheFile: path.join(state, 'usage-cache.json') }, m.budget, now), cap = Number.isFinite(r.cap) ? r.cap : null;
    if (r.api) { out('API billing: there is no rate hold to lift (no weekly limit, no rate cap; its only hold is the daily $ cap: norn billing)'); return 0; }
    const rateWords = r.measured ? `trailing 2 h ${(Math.round(r.rate * 100) / 100).toFixed(2)} %/h vs cap ${cap ?? 'none'}` : 'not measured (no usage calibration yet: norn calib)';
    if (!lift) { showRate(state, r, rateWords, now, out); return 0; }
    if (f.end) { if (endRate(state, { by, run, why: f.why, now }, out)) restatus(state, m, env, out); return 0; }
    const l = setLift(state, { by, why: f.why, min: f.min, run, rate: r.rate, cap, now });
    const d = record(state, { kind: 'decision', ev: 'create', by, data: { lane: 'rate-lift', question: 'lift the usage rate hold?',
      choice: `lifted until ${hm(l.until).slice(11)} (${(Date.parse(l.until) - now.getTime()) / 60000} min) at ${rateWords}`, why: l.why, rate_lift: { by, at: l.at, until: l.until, rate: l.rate, cap: l.cap, why: l.why } } });
    out(`LIFTED: the rate hold until ${hm(l.until)} by ${by} - Claude dispatch goes on past the cap; the rate stays shown (${rateWords}); ends by itself (${d.id})`);
    restatus(state, m, env, out);
    return 0;
  } catch (e) {
    if (e instanceof LiftError) return fail(err, e.message, e.code === 2 && RATE_USAGE, e.code);
    if (e instanceof Usage || e instanceof ConfigError || e instanceof RunError || e instanceof RecordError) return fail(err, e.message, RATE_USAGE);
    throw e;
  }
}

// ---------- H4: norn notify (owner alert; backend = machine.json notify, default none) ----------
export const NOTIFY_USAGE = 'usage: norn notify --title T --body B [--priority low|default|high|urgent] [--class ask|merge|alert|fyi] [--file F.png] [--project project.json | --state D] [--machine F]\n       norn notify --flush [--project project.json | --state D] [--machine F]    (fyi = batched into one notice per policy notify.batch_h, default 3 h; --flush sends the batch now)';

export function notifyCmd(argv, env, out, err) {
  let f;
  try {
    f = h1Flags(argv, ['title', 'body', 'priority', 'class', 'file', 'flush!', 'project', 'state', 'machine']);
    const pf = f.project || (!f.state && env.META_PROJECT) || null;
    const project = pf ? loadProject(pf, { meta: metaRoot(env) }) : null;
    const state = project ? project.state : (f.state || env.META_STATE);
    const { machine } = machineOf({ machine: f.machine }, env);
    if (f.flush && (f.title !== undefined || f.body !== undefined || f.class !== undefined || f.file !== undefined)) throw new Usage('--flush sends the pending batch only (no --title / --body / --class)', null);
    import('../../lib/notify.mjs').then(({ notify, flushNotices, batchHours }) => {
      const o = { title: f.title, body: f.body, priority: f.priority, cls: f.class, ...(f.file !== undefined ? { file: f.file } : {}), machine, state, env, batchH: batchHours(project) };
      return f.flush ? flushNotices({ ...o, force: true }).then(r => r.sent ? { ...r.result, flushed: r.count } : { none: true }) : notify(o);
    }).then(r => {
        if (r.none) out('notify: no FYI waiting');
        else if (r.batched && !r.flushed) out('notify: batched (fyi) - leaves in the next FYI digest notice');
        else out((r.sent ? `notify: sent via ${r.backend}` : 'notify: backend none (machine.json has no notify opt-in) - recorded, nothing sent') + (r.flushed ? ` (digest of ${r.flushed} FYI)` : ''));
        process.exitCode = 0; },
        e => { process.exitCode = fail(err, e.message, (e.code ?? 1) === 2 && NOTIFY_USAGE, e.code ?? 1); });
    return undefined;
  } catch (e) {
    if (e instanceof Usage || e instanceof ConfigError) return fail(err, e.message, NOTIFY_USAGE);
    throw e;
  }
}

// META-SHOT R1: the one safe headless-browser helper (engine/lib/shot.mjs)
export async function shotCmd(argv, out, err) {
  try {
    await shot({ ...parseShotArgs(argv), log: out });
    return 0;
  } catch (e) {
    if (!(e instanceof ShotError)) throw e;
    return fail(err, e.message, e.code === 2 && SHOT_USAGE, e.code);
  }
}

// W9B (PLAN-W9 3.3): the commands of this module. norn.mjs loads the folder and merges every module's table, so a new command is one
// entry here and no line of norn.mjs
export const COMMANDS = {
  status: { run: whole('status', s5Cmd), usage: S5_USAGE.status, help: [['Every day', 10, 'norn status                      write STATUS.md: runs, caps, usage']] },
  fill: { run: whole('fill', s5Cmd), usage: S5_USAGE.fill },
  tick: { run: whole('tick', s5Cmd), usage: S5_USAGE.tick, help: [['Every day', 30, 'norn tick                        one controller pass now (what the scheduler runs)']] },
  beat: { run: whole('beat', s5Cmd), usage: S5_USAGE.beat, help: [['Plumbing', 20, 'norn beat                        the scheduler\'s minute pass: main moved = fetch it, latch the merged PRs, fill']] },
  runs: { run: whole('runs', s5Cmd), usage: S5_USAGE.runs, help: [['Every day', 20, 'norn runs                        list the runs of a project (review one: norn runs review RUN-n)']] },
  sched: { run: whole('sched', s5Cmd), usage: S5_USAGE.sched, help: [['Machine', 20, 'norn sched                       show / install / remove the OS scheduler']] },
  boot: { run: whole('boot', s5Cmd), usage: S5_USAGE.boot, help: [['Every day', 105, 'norn boot                        the role pack + the state digest in one generated text (also <state>/CONTROLLER.rendered.md)']] },
  digest: { run: whole('digest', s5Cmd), usage: S5_USAGE.digest, help: [['Every day', 100, 'norn digest                      what needs attention now (read-only)']] },
  overlap: { run: whole('overlap', s5Cmd), usage: S5_USAGE.overlap },
  branches: { run: whole('branches', s5Cmd), usage: S5_USAGE.branches },
  dash: { run: dashCmd, usage: DASH_USAGE, help: [['Start here', 60, 'norn dash                        the local dashboard (127.0.0.1)']], server: true },
  remote: { run: remoteCmd, usage: REMOTE_USAGE, help: [['Machine', 30, 'norn remote                      reach the dashboard from your phone (Tailscale Serve): setup prints, --apply runs']] },
  smoke: { run: smokeCmd, usage: 'norn smoke [--keep] [--update-goldens]', help: [['Start here', 50, 'norn smoke                       end-to-end self-test in a temp clone (nothing real starts)']] },
  billing: { run: billingCmd, usage: BILLING_USAGE, help: [['Plumbing', 60, 'norn billing                     how the Claude account is paid for: a plan (weekly limit) or API billing']] },
  calib: { run: calibCmd, usage: CALIB_USAGE, help: [['Plumbing', 70, 'norn calib                       record a weekly usage reading']] },
  rate: { run: rateCmd, usage: RATE_USAGE, help: [['Every day', 75, 'norn rate                        the usage rate and its cap; lift the rate hold for a time (norn rate lift --why W)']] },
  notify: { run: notifyCmd, usage: NOTIFY_USAGE, help: [['Every day', 120, 'norn notify                      send the owner a notice']] },
  shot: { run: (a, _e, o, r) => shotCmd(a, o, r), usage: SHOT_USAGE, help: [['Start here', 70, 'norn shot <url> --out <png>      a screenshot / dashboard walk in a private, signed-out headless browser']] },
};
