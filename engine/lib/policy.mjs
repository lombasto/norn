// ONE HOME for every efficiency setting (OWNER a14 ADDENDUM), split per design D11: account-wide keys live in the MACHINE
// budget (local/budget.json, top level), rules live in the PROJECT policy (project.json `policy`). Settings work on the merged
// view {...budget, policy}; a key starting "policy." is project scope, every other key is machine scope (split() undoes the merge).
// Prompt files that must carry a number get a GENERATED line marked `<!-- policy:<key> -->` (rewriteMarked), never a hand copy.
// META-EXEC-S1: configured claude-compatible executors (extra.providers = their names) join the executor dropdowns; every executor has
// allowed work classes (policy.allowed_classes.<name>, the rank) and a class -> executor pairing it does not allow is refused (400).
import { PROVIDER_CLASSES, PROVIDER_CAP_DEFAULT, capKey, BUILTIN } from './executors.mjs';
import { floorOf, floorText, modelBelow, effortBelow, claudeRank, CHECKIN_FLOOR_TEXT, checkinBelow, checkinJudged } from './floor.mjs';
import { checkinBar } from './harness/index.mjs';
import { BILLING_NAMES, isApi, usdCap } from './billing.mjs';
import { SHARE_KEY, RESERVE, CEILING, sharesProblem } from './share.mjs';
import { priceOf } from './livecost.mjs';
import { BUILT_IN, modelInfo, labelOf, routingModels, defaultModel, workerModels, coordinatorModels, newestPerFamily, agyModels, modelChip } from './models.mjs';
import { atomicWrite, atomicWriteAsync } from './atomic.mjs';
const EFFORTS=['low','medium','high','xhigh'];
const OPUS=BUILTIN.claude.model,SOL=BUILTIN['codex-sol'].model,AGY=BUILTIN.agy.model,CHEAP=BUILT_IN.defaults.claude_cheap;   // the default ids: the catalogue's defaults (models.mjs)
// the model rows read the catalogue: a worker row every Claude alias and id, a coordinator row (check-in, minor check-in, chat) the
// coordinator ids (Opus, Sonnet, Fable: Q-a-112), the minimum worker model the newest id of each family
const WORKER_MODELS=workerModels(BUILT_IN),COORD_MODELS=coordinatorModels(BUILT_IN),MIN_MODELS=newestPerFamily(BUILT_IN),AGY_MODELS=agyModels(BUILT_IN);
// Q-a-112: a coordinator row offering Fable says what Fable costs against Opus, from the price table (livecost PRICES), never a typed ratio
export const FABLE_COST=(()=>{const f=priceOf('fable'),o=priceOf('opus'),lab=a=>modelInfo(BUILT_IN,a).label,by=new Map();
  for(const [k,w] of [['input','input'],['output','output'],['cache_read','cache read']]){const r=+(f[k]/o[k]).toFixed(2);by.set(r,[...(by.get(r)||[]),w]);}
  const parts=[...by].map(([r,ws],i)=>`${r===1?`the same${i?'':` as ${lab('opus')}`}`:`${r}x${i?'':` ${lab('opus')}`}`} per ${ws.join(' and ')} token`);
  return `${lab('fable')} costs ${parts.join(' and ')} (list prices).`;})();
// META-OOTB F-2: the engine ships GENERIC role agents (engine/agents/<role>.md, installed by `project new`); a project's own agent
// names come in as extra.agents (executors.mjs roleAgents: its agent files + the names its policy routes to) and replace these.
export const ROLE_AGENTS=['implementer','planner','runner'];
const rolesOf=extra=>(extra?.agents?.length?extra.agents:ROLE_AGENTS);
const executorsOf=extra=>['auto','codex-astra','codex-sol','agy',...rolesOf(extra),'fable'];   // + the project's configured typed executors (extra.providers)
const fallbacksOf=extra=>['codex-astra','codex-sol','agy',...rolesOf(extra).filter(a=>/(^|-)implementer$/.test(a)),'opus-xhigh','wait'];   // the implementer role takes fallback work
const EXECUTORS=executorsOf(),FALLBACK=fallbacksOf();
const ESCALATE=['raise effort','switch to Fable','re-scope','ask owner'];
const fail=m=>Object.assign(new Error(m),{status:400});

export const WORK_CLASSES={implementation:'Implementation',critical_implementation:'Critical-path implementation',review:'Review',diagnosis:'Diagnosis',
  planning:'Planning',chores:'Chores',passfail:'Pass/fail runs',images:'Images',docs:'Docs'};
const ex=(executor,model,effort)=>({executor,model,effort});
export const POLICY_DEFAULTS={
  agents:{max_lane_writers:1},
  delegate:{max_per_parent:4},
  ask:{max_per_day:10},
  chat:{wakes_per_hour:12},   // controller-window E1 (DEC-a-905: always): the wakes of the controller chat in any hour; past it events ride along
  fixer:{batch:40},   // META-UX-BUILD S7: the findings one fixer run (docs class) takes; a Send approves ceil(n / batch) runs (fixer.mjs)
  mail:{nudge_after_min:10,checkin_take_min:15,unacked_alert_min:30,urgent_alert_min:10},   // META-GTP-MAIL: an urgent mail not acked this long nudges the run (0 = off); HOME-MAIL S2 (DEC-a-581): a check-in takes controller mail older than this; S3: the tick tells the sender of mail another home has not acked past these
  pause:{clean_min:20,near_end_min:10},
  // test-diet S1 (owner 2026-11-21): testing inside a run (testpolicy.mjs) - light = the tests that directly cover the changed files, through
  // `norn tests run` and the machine's result cache; run_budget_min = the test wall time a run may spend (0 = none); browser ci = page tests
  // run in CI only, but for a run's one `norn tests run --page` of a page file its branch changed; full_suite deny (TEST-GOVERNANCE S1, owner Q-28). The scope hook and the Done check read it.
  tests:{mode:'light',run_budget_min:3,browser:'ci',full_suite:'deny'},   // RM-37 safe pause (pause.mjs): report a run not at a clean point after clean_min; pause half leaves a run near_end_min from its end alone
  executors:{implementation:ex('auto','',''),critical_implementation:ex('implementer',OPUS,'high'),review:ex('codex-sol',SOL,'medium'),
    diagnosis:ex('codex-sol',SOL,'medium'),planning:ex('planner',OPUS,'xhigh'),chores:ex('auto','',''),passfail:ex('auto','',''),
    images:ex('codex-sol',SOL,'medium'),docs:ex('runner',CHEAP,'medium'),
    summary:ex('runner',CHEAP,'medium')},   // code-heat S10 (owner DEC-b-199: Sonnet 5.5 medium): the area summaries' one call without tools (codesummary.mjs summaryRoute); not a work class: no Settings row, no worker floor, no allowed-classes check
  allowed_classes:{},
  critical_lanes:[],critical_effort:'high',
  fallbacks:{claude_over_guard:'codex-astra',codex_down:'implementer',fable_unavailable:'opus-xhigh'},
  // owner Q-b-35 (WORK-SIZING S3a): the role marks; a new project on the old 90/110/150 thrashed (sizing.mjs)
  context:{implementer:{no_new_step_k:270,handoff_k:300,hard_max_k:350},planner:{no_new_step_k:300,handoff_k:350,hard_max_k:400},
    runner:{no_new_step_k:120,handoff_k:150,hard_max_k:200},controller:{no_new_step_k:270,handoff_k:300,hard_max_k:350},
    checkin:{no_new_step_k:120,handoff_k:150,hard_max_k:200},   // META-CTX-ENFORCE R1: a check-in's own row (ctxlimit.mjs ctxRole)
    implementer_1m:{no_new_step_k:450,handoff_k:500,hard_max_k:560},runner_1m:{no_new_step_k:450,handoff_k:500,hard_max_k:560},
    planner_1m:{no_new_step_k:800,handoff_k:900,hard_max_k:950}},   // NORN-CTX-1M (DIR-100): the row of a run whose model has a 1M window ([1m]; ctxRole)
  sizing:{thrash_startup_pct:60,loose_pct:40,split_turns:60},   // WORK-SIZING S1 (sizing.mjs verdict): a first edit at this share of the no-new-step mark in hand-off sessions = thrashing; every peak under loose_pct of the hand-off mark = loose; usage-context S5 (DEC-a-886): a brief whose peers' p75 turns pass split_turns gets one split? line at launch and in the digest
  iteration:{round_estimate_default:2,escalation_multiplier:2,escalation_action:'raise effort',escalation_effort:'xhigh',wall_time_multiplier:2},   // escalation_effort: META-TEND P2 (owner Q3) - the effort 'raise effort' goes to
  cadence:{checkin_interval_min:15,trigger_on_exit:true},
  tick:{limit_min:15},   // tick-limit S1 (RM-a-124): past this a tick skips, at the next phase border, the phases that can wait one tick (tick.mjs CAN_WAIT); 0 = no limit
  // META-CHECKIN-DIET R1 (checkins.mjs): routine ends handled by code, the end debounce, per-lane check-in levels, the staged-merge run
  checkin:{routine:['merge_done','worker_done_stage'],debounce_min:5,auto_stage:[],none_lanes:[],on_end_lanes:[],merge_agent:'',merge_model:CHEAP,merge_effort:'medium'},
  speed_mode:{A:true,B:true,C:true,D:true},
  instructions:{stale_days:30},
  done_lanes:{archive_days:7},   // lifecycle.mjs: the tick archives a finished lane that long after its last run's end (0 = never)
  clean:{worktree_days:1},   // clean.mjs: the hourly pass removes an archived lane's worktree and temp folder this long after the archive (0 = the worktree never)
  build_prune:{idle_hours:24},   // buildprune BP2 (buildprune.mjs tickPrune): the tick removes the build_dirs of a lane idle this long (0 = never; norn lane prune still does)
  idle_lanes:{hours:6},   // lifecycle.mjs: an active lane with no run (or none ended) this long is idle - a check-in finding (start, park or archive it)
  plans:{stall_hours:24},   // stalled-plan S1 (proposals.mjs stalledPlans): an open plan stage of an active lane nobody queued this long stalls - digest sec. 16, a MAJOR wake once
  dod:{ready:'off',scope:'off',critique:'off',critique_filter:'',test_cmd:'',timeout_min:20,checklist:'refuse'},   // run-closure S5 (Q-a-118): checklist = the gate of `norn done` (off | warn | refuse: a declared checklist item with no stated NOTES line); META-DOD 1 (DIR-68): the Ready gate of norn run (off | warn | refuse) + the Done check's test runner (dod.mjs); META-DOD 2: the scope guard (off | on, scope.mjs); META-DOD 3: the plan review (off | on, critique.mjs)
  slop:{enabled:true,voice_reads_per_day:15,voice_reader:'default'},   // META-BETA-PREP (DIR-52): ONE switch for all of SloppaChoppa (slopOn); the second voice's daily cap (voice.mjs voiceRoute)
  // lane-collide S1b (SPEC 4.3): the collision door's verdict per kind (off | shadow | warn | hold | refuse), the commons, and the automatic
  // reactions (collide.mjs collidePolicy); S3: demote = an automatic class with `undone` of its last `of` actions undone goes back to a card; Settings rows come in S5
  collide:{enabled:true,kinds:{item:'warn',lead:'warn',goal:'shadow',territory:'warn',exclusive:'hold',resource:'hold',order:'hold',order_named:'warn',stale:'warn'},
    commons:['tests/**','docs/**'],narrow_files:25,recent_days:3,
    auto:{hold_exclusive:true,land_early:true,order_after:true,stale_fix:true,tell_worker:true,land_wait_min:45,remedies:[]},
    demote:{undone:2,of:10}},
  code:{card:'off',symbol:'off',warn:'off',use:true,summary:'off'},   // RM-a-57 (codecard.mjs cardGroup): the triage card's MCP tool for workers - off, or ab = every second worker run (the measurement); RM-a-64: symbol = norn_code_symbol for workers, off | on;
    // RM-a-67 (codewarn.mjs, read by norn-hook): warn = one line on a run's first edit of a risky file - off, on, or ab (every second run)
    // RM-a-92 (codeuse.mjs useHome): use = count code use, the calls of Norn's own code in real processes (never a test)
    // code-heat S11 (codecli.mjs tickSummary): summary = the tick writes the area summaries (one area at a time, at most weekly each), off | on;
    // off by default: on at one home only until RM-a-93 joins the homes' code stores (PLAN-code-heat 4.5); `norn code summary write` works either way
  overlap:{enabled:true},   // GAP-12: the overlap check of running lanes against the remote's branches and open PRs (overlap.mjs overlapOn)
  voice:{popups:'off',daily_cap:3,mood_colour:true,mood_face:true,mood_frenzy:true,mood_top:100,mood_uneasy:25,mood_angry:50,mood_furious:75},   // META-TEND P6 (DEC-264, DIR-36): SloppaChoppa's pop-ups ship OFF until the owner's 11-21 review; the badge works from day one
    // RM-b-33 S1 (DIR-b-5): the header bubble's mood colour - the open count's band; the three edges are % of mood_top (norn/orc.mjs moodBand); S2: his face per band; S3: his yell burst at the furious band (mood_frenzy)
  launch:{roles:{worker:'full',merge:'full',checkin:'full',chat:'full'},profiles:{}},
  // META-GUARD R1 (DIR-23): the live usage guard (guard.mjs) - runaway = k x the peers' median above floor_m M cache reads; over the hand-off line for N calls; tool spam (tool_result_k 36 = the ~80,000 characters its old 20 meant, counted by tokens.mjs)
  guard:{k:3,floor_m:5,min_peers:3,peer_days:14,over_handoff_turns:5,tool_result_k:36,tool_share_pct:40,tool_share_floor_m:2,mail_tool_spam:true,push:false},
  // GAP-1 (holds.mjs): ALL queued work held on one machine-level hold this long = one needs-you item, one digest row, one notice
  holds:{notice_min:60},
  // META-CATCH S1 (stuck.mjs): an item past one threshold since its last merge is STUCK - a MAJOR wake, one notice, further rounds refused until an approach review; 0 = that threshold off
  stuck:{stopped_rounds:3,runs_without_merge:8,days_without_merge:3},
  // road-hardening S3 (roadmap.mjs world): D4 idle - a present roadmap item with no evidence this many days (horizon now: idle_now_days) reads idle; a word on the row, it wakes nobody
  roadmap:{idle_days:7,idle_now_days:3},
  // META-CATCH S2 (look.mjs): a look item's brief needs a Look: line from this round on and in every brief of these stages (first word, any case)
  look:{stages:['MERGE','INSTALL'],min_round:2},
  // RM-46 S2b (multi-home SPEC 4.5): the work-claim lease - renew past renew_s, the holder fences its run past fence_s unconfirmed, an observer calls a claim stale after lease_s + stale_grace_s unchanged (claims.mjs)
  sync:{lease_s:3600,renew_s:600,fence_s:3000,stale_grace_s:300,heartbeat_min:15,tick_fetch_min:2},   // HOME-MAIL S3: a home's receipt older than heartbeat_min is an alert; the tick fetches when its own poll is older than tick_fetch_min
  // MERGE-FIRST (merge-first lane): the queue fill keeps merge_reserve slots of each cap for a queued MERGE / resolve run (runs.mjs FILL_DEFAULTS);
  // more than backlog_max finished-not-landed deliverables tell the check-in to land work before it starts new lanes (digest row 0c).
  // pr-fix-first: a run of a lane whose open PR's checks failed (the tick's PR answer, prcache.mjs redPrLanes) is landing work for the
  // fill - it ranks with the merges and may take a kept slot (usageguard.mjs isPrFix); it is no merge for the merge slot or a hand-off
  fill:{merge_reserve:1},
  // orphan-loops S1: `norn wait` (wake.mjs) ends at cap_min whatever --timeout-min says; the tick stops a shell loop calling norn whose parent is gone (derelict.mjs orphanLoops)
  wake:{cap_min:60,stop_loops:true},
  // hand-landing H1b (DIAG G1 option A): review controller = a deliverable lands only with the controller's accept at its done tip (mergecfg.mjs)
  merge:{backlog_max:3,review:'none'},
  // RM-b-69 S2 (deliverables.mjs prStuckH): a deliverable's pull request open this many hours asks the owner ONCE (reopen / park / drop); 0 = never.
  // land-waits-for-checks (mergeland.mjs autoMerge): a required check absent this many minutes after the PR's other checks concluded never reported
  pr:{stuck_h:72,auto_merge:true,check_wait_min:30},
  // dwarves S1b (owner Q-b-25, softhelp): a dwarf pinned to a lane (its Reserve) that has no run takes a run of an unreserved lane when
  // no unpinned dwarf is free (crew.mjs pickDwarf); off = a pinned dwarf only ever works its own lane. S5b (DWARVES 1.4): memory - a dwarf's
  // run loads its accepted lessons only when on (lessons.mjs memoryBlock); off until S5 has run a week
  crew:{reserved_help:true,memory:false}};   // META-STANDING-CONTEXT R1: launch profile per role (standing.mjs)   // META-STANDING-CONTEXT R1: a paragraph older than this, never confirmed = STALE

// META-OOTB F-2 + FOLLOWUP R1: the routing `project new` writes, derived in ONE place from the executors setup found AND the caps in
// force (local/budget.json; an unset cap = no limit). A Codex executor is allowed only when the Codex total and its own cap
// (max_sol / max_astra) are not 0. Every class routed to an executor that is not allowed goes to its Claude stand-in role
// (read-only analysis -> planner, the rest -> implementer); every fallback naming one becomes wait. Never a route the caps forbid.
const CODEX_CAP={'codex-sol':'max_sol','codex-astra':'max_astra'};
const capOpen=(caps,k)=>!(Number.isFinite(caps?.[k])&&caps[k]<=0);
export const allowedExecutors=(found=['claude'],caps={})=>found.filter(x=>x==='agy'?capOpen(caps,'max_agy'):!CODEX_CAP[x]||(capOpen(caps,'max_codex')&&capOpen(caps,CODEX_CAP[x])));
// META-PROFILE-BUG R1: a RETIRED executor = a Codex executor whose own cap is 0 while the Codex total is open (the owner closed that
// one on purpose, e.g. codex-astra with max_astra 0); with the Codex total at 0 Codex is simply not on yet (the starter caps).
export const retiredExecutors=(caps={})=>capOpen(caps,'max_codex')?Object.keys(CODEX_CAP).filter(x=>!capOpen(caps,CODEX_CAP[x])):[];
export const capOfExecutor=x=>CODEX_CAP[x]??null;
// a lane list of globs (* and ?), as checkin.*_lanes and the keys of launch.lanes name lanes: one matcher for both
const globRe=g=>new RegExp('^'+String(g).replace(/[.+^${}()|[\]\\]/g,'\\$&').replace(/\*/g,'.*').replace(/\?/g,'.')+'$');
export const laneMatch=(list,lane)=>lane!=null&&(list||[]).some(g=>globRe(g).test(String(lane)));
const STAND_IN_ROLE={review:'planner',diagnosis:'planner'};   // read-only classes; any other class -> implementer
const CLAUDE_SIDE=new Set(['auto','wait','opus-xhigh','fable',...ROLE_AGENTS]);
// the starter caps = the try-it profile's caps (engine/presets/profiles/try-it.json; tests/ootb-polish pins the two equal). norn setup
// writes the profile; this stays the starter routing input (starterPolicy found x caps).
export const STARTER_CAPS={max_claude_workers:1,max_codex:0,max_astra:0,max_sol:0,weekly_stop_pct:50,usage_rate_cap_pct_per_h:0.3,desired_burn_pct_per_h:0.25};
export function starterPolicy(found=['claude'],caps={}){
  const ok=new Set([...CLAUDE_SIDE,...allowedExecutors(found,caps)]);
  const executors=Object.fromEntries(Object.entries(POLICY_DEFAULTS.executors).map(([k,e])=>
    [k,ok.has(e.executor)?{...e}:ex(STAND_IN_ROLE[k]||'implementer',CHEAP,'medium')]));
  const fallbacks=Object.fromEntries(Object.entries(POLICY_DEFAULTS.fallbacks).map(([k,v])=>[k,ok.has(v)?v:'wait']));
  return {executors,fallbacks};}

const int=(min,max)=>({type:'int',min,max}),num=(min,max)=>({type:'num',min,max}),en=options=>({type:'enum',options}),bool={type:'bool'};
const S=(group,key,label,kind,help,recommended,cost,readers,extra={})=>({group,key,label,...kind,help,recommended,cost,readers,...extra});
// a row's readers: who reads the key, as `<who> (<file.mjs>)` or a plain `norn <command>` (tests/repo-greps.test.mjs: each file and each
// command is there). CHECKIN: the prompt's own text names the key; MARKED: no code acts on it, it only stands in the generated lines
const CHECKIN='the check-in prompt (CHECKIN.md)',LINE='the check-in prompt (tick.mjs policyLine)',STATUS='STATUS (status.mjs)',MARKED='the policy lines of the files in policy_targets (policy.mjs generatedLines)';
const ROUTE=['norn run --class (launchpolicy.mjs)','the class of a run that names none (workclass.mjs)','the runs Norn starts itself (critique.mjs)'];
const ctxReaders=a=>a==='controller'?['dashboard Home chat (routes/controller.mjs)','norn chat']:['the mail hook and the run supervisor (ctxlimit.mjs)',...(a==='checkin'?['the check-in prompt (tick.mjs checkinText)']:[])];
export const SETTINGS=[
  S('agents','max_claude_workers','Max Claude workers',int(0,12),'Claude worker lanes the check-in may keep alive at once.','8 overnight, 2-3 by day','Each worker burns weekly usage in parallel; more = faster stages, faster to the guard.',['norn run and the queue fill (capacity.mjs)',STATUS,LINE]),
  S('agents','merge_workers','Merge workers',int(0,4),'Claude slots on top of Max Claude workers that only a merge or resolve run may take (any project on this machine, oldest first), so finished work never waits behind lanes. The CPU gate never holds a merge in this slot; the memory gate does. A merge may also take a normal slot when one is free. 0 = no merge slot.','1','A merge slot runs one more worker at once while a merge lands (short runs).',['the queue fill (capacity.mjs)','norn ready','dashboard header (headcount.mjs)']),
  S('agents','max_codex','Max Codex total',int(0,8),'All concurrent Codex runs (codex-astra + codex-sol).','5','Codex has its own plan limits; more runs = more merge work for the controller.',['norn run and the queue fill (capacity.mjs)',STATUS,LINE]),
  S('agents','max_astra','Max codex-astra runs',int(0,8),'Runs of codex-astra (the deeper, slower Codex model) inside the Codex total.','5','Its xhigh runs are slow and heavy on the Codex plan.',['norn run and the queue fill (capacity.mjs)',STATUS,LINE]),
  S('agents','max_sol','Max codex-sol runs',int(0,8),'Runs of codex-sol (the faster, cheaper Codex model) inside the Codex total.','5','Cheap; mainly costs merge attention.',['norn run and the queue fill (capacity.mjs)',STATUS,LINE]),
  S('agents','max_agy','Max Antigravity runs',int(0,12),'Concurrent Antigravity CLI (agy) runs machine-wide.','2','Antigravity has its own Gemini quota; more runs = more merge work for the controller.',['norn run and the queue fill (capacity.mjs)',STATUS]),
  S('agents','policy.delegate.max_per_parent','Max helpers per run',int(0,8),'Read-only meta delegate helpers one worker may have running at once.','4','More = more parallel questions per worker; each helper is one executor run.',['norn delegate (exit 4 past the cap)']),
  S('agents','policy.ask.max_per_day','Max meta asks per day',int(0,100),'Questions to ENDED runs (meta ask: a read-only fork of the session, else a cold helper) per UTC day.','10','Each ask is one helper run; a fork re-reads the whole session (~150-250k tokens of cache creation).',['norn ask (exit 4 past the cap)']),
  S('agents','policy.dod.ready','Ready gate (brief Scope / Tests / Done)',en(['off','warn','refuse']),'A brief must carry three plain lines: Scope: (the paths the run may change), Tests: (the test files or a `command` that prove it), Done: (what done means). refuse: norn run refuses a brief without them (exit 6); warn: it starts and says so; off: no check. With the lines, Norn checks the run itself when it ends DONE: a clean tree, every changed path in Scope, the Tests + the merge gate run by Norn. A red check sends the run back once with the evidence; a second red is STOPPED for the check-in.','refuse','Refuse = every brief needs the three lines; the run-end check runs the brief tests and the merge gate (minutes per run).',['norn run (dod.mjs: exit 6)','the run supervisor (supervisor.mjs: the Done check)',CHECKIN]),
  S('agents','policy.dod.scope','Scope guard (what a run may touch)',en(['off','on']),'on: while a claude run works, Norn refuses its edits outside the worktree, its extra folders and its NOTES folder (and outside the brief Scope: line when there is one), force pushes, pushes to main / master (merge runs and check-ins excepted), hard resets and branch or worktree deletes outside its own worktree, gh repo edit / delete and rm -r outside the worktree. The run is told why and can carry on; each refusal shows in the run feed and the Slop list. off: none of this. Read when a run starts.','on','No cost: one quick check per tool call.',['norn run and the queue fill (engine/lib/runs.mjs scopeOfLaunch)','the scope hook (scope.mjs)']),
  S('agents','policy.dod.checklist','Checklist gate (every declared item stated before DONE)',en(['off','warn','refuse']),'A brief may declare its work items as a numbered list under the heading `## Checklist`. Before a run ends DONE, its NOTES must say one line per item under their own `## Checklist`: `N. done - <evidence>` or `N. not done - <why>`. refuse: `norn done` names the items with no line, writes no result (exit 5) and the worker adds the lines in the same session; warn: it names them and ends DONE; off: no check. An end with --outcome stopped or handoff is never held, and a brief with no `## Checklist` ends as before.','refuse','About one worker turn per run (N short lines); without it a DONE run can read "3 of 5 confirmed" and nobody can tell a skipped item from a finished one.',['norn done']),
  S('agents','policy.dod.critique','Plan review (fresh eyes before the build)',en(['off','on']),'on: when a planning run ends DONE, Norn queues ONE review run itself: the review executor of the policy table, a fresh session, read-only, given the plan (the run NOTES) and the request it answers (its brief and the directive ids in it), asked for real problems only (the filter below). The findings sit beside the plan (<plan>-CRITIQUE.md). A build run whose brief names the plan waits for the review: a clean review releases it, findings wait until the check-in has read them (it reviews the review run). off: no review.','on','One review run per plan (the review executor, read-only).',['the run supervisor and norn critique (critique.mjs)',CHECKIN]),
  S('agents','policy.dod.critique_filter','Plan review filter file',{type:'text'},'The file the review is held to (what counts as a real problem). Blank = the built-in filter: a concrete scenario on real data giving wrong output, a crash, nondeterminism, a test that passes while broken, a contract that forces a breaking change, a measurable performance bug, or over-engineering.','the project review filter file','—',['norn critique (critique.mjs: the review brief)']),
  S('agents','policy.mail.nudge_after_min','Nudge after (min)',int(0,240),'An URGENT mail (meta mail send --urgent) a running run has not acked within this many minutes stops its tree and resumes its session with the mail as the prompt. Never while the project quiet flag is set or its machine lock is held. 0 = off.','10','A nudge cuts the run at its current tool call; shorter = faster replies, more cut work.',['the run supervisor (engine/lib/supervisor.mjs nudge)']),
  S('agents','policy.mail.checkin_take_min','Check-in takes controller mail after (min)',int(1,1440),'Mail for this home controller that nobody read for this many minutes is taken by the next check-in (norn mail check --to role:controller): it acts on it within its rules and acks it. Younger mail is left for the controller.','15','Lower = a check-in answers sooner, the controller sees less of its own mail first.',['norn mail check (a check-in)','norn tick (gate.mjs)',CHECKIN]),
  S('agents','policy.mail.unacked_alert_min','Tell me: mail to another home unacked after (min)',int(1,1440),'A mail this home sent to another home that is not acked this many minutes later is one owner notice (class alert) from the tick, with the reason: not fetched there yet, there but unread, or read and not acked. Once per mail. norn sync status exits 1 while it holds.','30','Lower = earlier notices, more of them for mail that is only slow.',['norn tick (engine/lib/sync.mjs alertLimits)','norn sync status','the digest (digest.mjs)']),
  S('agents','policy.mail.urgent_alert_min','Tell me: URGENT mail to another home unacked after (min)',int(1,1440),'The same notice for an URGENT mail (norn mail send --urgent), sooner.','10','Lower = earlier notices.',['norn tick (engine/lib/sync.mjs alertLimits)','norn sync status','the digest (digest.mjs)']),
  S('agents','policy.pause.clean_min','Safe pause: report after (min)',int(1,240),'A run the owner paused (norn pause RUN-n, the Pause row action, Pause half) is mailed an urgent order to finish its step, commit and hand off. If it still runs this many minutes later, Norn sends one notice. It never kills the run: wait, mail it, or stop it.','20','Lower = earlier notices for a run in a long step.',['norn tick (pause.mjs)']),
  S('agents','policy.tests.mode','Tests in a run',en(['light','changed','off']),'Which tests a claude run (a worker, a MERGE, a check-in) runs. light: only the test files that directly cover the files it changed - its own new or changed test files, then one test per changed module (its own test, else one named after it, else one that imports it directly) - picked by code (`norn tests run --changed`; `norn tests for` with a measure). changed: every test file touching the change (the pick of ci-suite --changed). off: none - CI runs them on the pull request. Node tests in a run always go through `norn tests run`: a file another run already passed on the same content is reused, one running now is waited for. The Done check follows this too. GitHub CI runs the full suite on every PR and nightly.','light','changed = more local minutes per run (2-15 file runs); off = a red is first seen in CI.',['the scope hook (scope.mjs)','norn tests run (testscli.mjs)','the Done check (dod.mjs)']),
  S('agents','policy.tests.run_budget_min','Test time a run may spend (min)',int(0,120),'The wall time a run may spend in test commands, from its own transcript. Past it, Norn refuses its next test command and tells it to stop testing and finish (commit, NOTES, norn done); CI runs the rest. Past it only the first run of each test file the brief\'s Tests line names and one rerun of files that failed earlier in the run still pass. The Done check stays inside it too: it stops starting test files once the budget is spent and leaves the rest to CI. 0 = no budget.','3','Higher = more local testing per run; with several runs at once, every minute is CPU the others wait on.',['the scope hook (scope.mjs)','the Done check (dod.mjs)']),
  S('agents','policy.tests.browser','Browser (page) tests in a run',en(['ci','allow']),'ci: a lane run starts no browser test (a test file that imports the CDP helper or norn shot): `norn tests run` runs the other tests of the file and skips its browser ones, and a direct node --test of such a file is refused. CI runs them on every PR and nightly. One exception: `norn tests run --page FILE` runs one browser test file the run\'s own branch changed with its browser tests on, once per run, also past the test budget. allow: a run may start them (about 1 min and one browser each).','ci','allow = a browser per page test in every run, on a machine several runs share.',['the scope hook (scope.mjs)','norn tests run (testscli.mjs)']),
  S('agents','policy.tests.full_suite','Full test suite in a run',en(['deny','allow']),'deny: Norn refuses a full test suite (node engine/bin/ci-suite.mjs without --changed, node --test with no file or a folder, pytest with no test file, npm test) in every claude run - a worker, a MERGE, a check-in, a resumed run - and tells it to run the tests of the files it changed instead. The full suite runs in CI on every PR and on main after a batch lands. allow: a run may start one (a full suite took 20-47 min of a busy machine per run in the 2026-11-19 incident). Read at each tool call.','deny','allow = full suites in runs again: tens of minutes of CPU each, slower and flakier tests for every other run.',['the scope hook (scope.mjs)','norn run and the queue fill (engine/lib/runs.mjs scopeOfLaunch: the hook is on)']),
  S('agents','policy.pause.near_end_min','Pause half: skip runs this close to their end (min)',int(0,240),'Pause half never picks a run whose time budget ends within this many minutes: it is left to finish. It never picks a merge either.','10','Higher = fewer runs picked; a picked run near its end loses less if this is low.',['norn pause --half','dashboard Pause half (routes/runs.mjs)']),
  S('workers','policy.guard.k','Runaway alarm at (x the median of its peers)',num(1.5,20),'A live run whose cache reads (or turns) pass this many times the median of its peers (ended runs of the same kind + agent + effort, last 14 days, at least 3) raises a GRD alarm the check-in rules: let it run, mail it, stop it. Norn never stops a run by itself.','3','Lower = earlier alarms, more false ones; higher = a runaway burns longer unseen.',['norn guard','norn tick (guard.mjs)']),
  S('workers','policy.guard.floor_m','Runaway alarm floor (M cache reads)',num(0,1000),'No runaway alarm below this many million cache reads, whatever the ratio.','5','Lower = small runs alarm too.',['norn guard','norn tick (guard.mjs)']),
  S('workers','policy.guard.tool_share_pct','Tool-spam hint at (% of the cache reads of a run)',int(5,100),'A live run whose tool output (test logs, file reads, greps) causes this share of its cache reads (above 2M) gets a tool-spam hint; so does one tool result over 36k tokens (about 80,000 characters).','40','Lower = more hints.',['norn guard','norn tick (guard.mjs)']),
  S('workers','policy.guard.mail_tool_spam','Mail a tool-spam run its rule',bool,'On: when a run first gets a tool-spam alarm, Norn mails that run once with the rule for the kind of output that fills its context (file reads: by line range, never a whole file already read; build / test output: to a file, print the tail or the failures). Never twice for one alarm; the check-in still rules the alarm. Off: the alarm only, and the run hears of it only if the check-in mails it.','true','Off = the run keeps the habit until the check-in mails it by hand.',['norn guard','norn tick (guard.mjs)']),
  S('workers','policy.guard.push','Push usage alarms to the phone',bool,'Off: usage alarms go into the FYI digest notice (batched). On: one low-priority notice per alarm at once.','false','On = more pings.',['norn tick (notify class usage)']),
  S('agents','policy.stuck.stopped_rounds','Stuck: stopped rounds in a row',int(0,50),'A roadmap item whose rounds end STOPPED this many times in a row on one stage (its round mark aside: CI-1-r2 is CI-1; a stop on another stage starts a new row; no DONE, no merge between) is stuck: the check-in wakes with the last three stop reasons, you get one notice, and norn run refuses a further round on the item until an approach review is recorded (by you, or by a run of another executor or model). A merge resets it. 0 = off.','3','Lower = an earlier alarm, more reviews for items that would have converged.',['norn tick (stuck.mjs)','norn stuck','norn road show',CHECKIN]),
  S('agents','policy.stuck.runs_without_merge','Stuck: rounds without a merge',int(0,200),'A roadmap item that has started this many rounds since its last merge is stuck (same alarm and refusal as above). A round is a stage run with every session it hands off to. One that ended DONE with no commit (a plan) counts only beside a stopped, lost or killed round. 0 = off.','8','Lower = an earlier alarm on long items.',['norn tick (stuck.mjs)','norn stuck','norn road show',CHECKIN]),
  S('agents','policy.stuck.days_without_merge','Stuck: days without a merge',int(0,90),'A roadmap item whose first round since its last merge is this many days old, with no merge since, and a round of it started in the last that many days, is stuck (same alarm and refusal as above). One old round and nothing since is idle, not stuck. 0 = off.','3','Lower = an earlier alarm; long planned items may need a higher value.',['norn tick (stuck.mjs)','norn stuck','norn road show',CHECKIN]),
  S('agents','policy.roadmap.idle_days','Roadmap: idle after (days)',int(1,90),'A present roadmap item (started, not finished, nothing live or queued) with no evidence - no run, no deliverable - for this many days reads "idle N d" on the Roadmap page and in norn road audit (D4). A word on the row only: it wakes no check-in (that is the Stuck rows).','7','Lower = more items read idle, including ones that only wait their turn.',['dashboard Roadmap (engine/lib/roadmap.mjs)','norn road audit','norn road show']),
  S('agents','policy.roadmap.idle_now_days','Roadmap: idle after, horizon now (days)',int(1,90),'The same idle word for a present item at horizon now: no evidence for this many days.','3','Lower = more now items read idle after a short pause.',['dashboard Roadmap (engine/lib/roadmap.mjs)','norn road audit','norn road show']),
  S('workers','policy.fill.merge_reserve','Slots kept for merges',int(0,8),'While more MERGE or resolve runs are queued and could start (no condition or clock they wait on; any project on this machine) than the free merge slots (Merge workers) take, other queued runs leave this many normal slots of each worker cap free for them, so finished work lands before new work starts. Merges also start first in the queue order: a merge goes before build and plan runs of its own priority and of one priority above. A run of a lane whose open PR failed its checks fixes work already on its way to main: it goes first like a merge and may take a kept slot (it never takes a merge slot). 0 = no slot kept.','1','A kept slot may stand empty for a while when the merge waits on something else (a merge slot, its lane worktree).',['the queue fill (engine/lib/runs.mjs)','norn ready','dashboard Plan (plan.mjs)']),
  S('workers','policy.merge.backlog_max','Merge backlog before new lanes',int(0,100),'The merge backlog is the finished work not on its way to main yet: every deliverable that is DONE, not merged, not parked and has no pull request. The Lanes, Plan and Overview pages show it. Over this many, the check-in is told to land work before it starts new lanes. 0 = always land first.','3','Higher = new lanes start while more finished work waits; lower = new work waits on merges more often.',['the digest (digest.mjs)','dashboard Lanes and Overview (routes/lanes.mjs)','dashboard Plan (plan.mjs)',CHECKIN]),
  S('workers','policy.merge.review','Controller review before landing',en(['none','controller']),"none: a DONE deliverable lands when its checks pass, unless refused. Under either setting, a refusal (norn deliverables refuse DLV-n --why W) holds until acceptance at a newer DONE tip. controller: it lands only once the controller accepted the tip it reviewed (norn deliverables accept DLV-n --tip SHA); without one it waits in the merge queue, with or without a lane hold, and GitHub auto-merge stays off. A newer DONE needs a new acceptance.",'none','controller = nothing reaches main without the controller\'s accept; finished work waits for it.',['the merge queue (mergeq.mjs, mergecfg.mjs)','norn merge-land and norn tick (mergeland.mjs)']),
  S('workers','policy.pr.stuck_h','Pull request open before asking (h)',int(0,2160),"A deliverable's pull request open this many hours asks the owner: reopen, park or drop. 0 = never. A pull request closed without a merge asks at once; a younger open one is the ask itself (it waits for your review on GitHub).",'72','Lower = an earlier question on pull requests that only wait for a review.',['norn tick (deliverables.mjs askPrQuestions)','norn deliverables',CHECKIN]),
  S('workers','policy.pr.auto_merge','Merge pull requests when their checks pass',bool,"Norn asks GitHub to merge a pull request it opened as soon as its checks pass (a merge commit; never a draft). Norn waits itself until every required check of the branch rules passed on the head of the pull request, also when your account may bypass the rules, and asks only when GitHub can merge it at once: it leaves no GitHub auto-merge armed, which would merge a later push unchecked. Off = the owner merges it by hand.",'on','Off = every pull request waits for you on GitHub, however green its checks.',['norn merge-land (mergeland.mjs)','norn tick (mergeland.mjs autoMergeOpen)',CHECKIN]),
  S('workers','policy.pr.check_wait_min','Required check never reported after (min)',int(1,1440),"A required check of the branch rules that has not reported on a pull request this many minutes after its other checks concluded (a workflow skipped by a paths filter) never reported: Norn does not merge the pull request and says so on its deliverable; a person merges it.",'30','Lower = an earlier word on a check that will not come; too low takes a slow-starting check for a missing one.',['norn merge-land (mergeland.mjs)','norn tick (mergeland.mjs autoMergeOpen)']),
  S('workers','policy.crew.reserved_help','Reserved dwarves help other lanes',bool,"A dwarf pinned to a lane (norn crew pin: the lane's Reserve) that has no run of its own takes a run of a lane nobody reserved, when no unpinned dwarf is free; it never takes a run of another reserved lane. A run of its own lane that comes meanwhile waits until it is done. Off = a pinned dwarf only ever works its own lane, and a new dwarf is hired instead.",'on','Off = more dwarves hired while pinned ones sit idle; on = a reserved lane may wait for its dwarf to finish a helping run.',['norn run (runs.mjs withDwarf)']),
  S('workers','policy.crew.memory','Dwarf memory: runs read their lessons',bool,"A run of a dwarf starts with the accepted lessons of that dwarf that hold where it works (its Memory on the Dwarves page), as a short block on its headless line. Off = no run loads a lesson. Proposing and reviewing lessons go on either way: workers still propose, the check-in and you still rule, and the Context page says the block is held.",'off','On = each dwarf run carries up to 12 short lines (about 600 tokens at most) that a review let through; a wrong lesson reaches that dwarf\'s runs until it is dropped.',['norn run (runs.mjs withDwarf)']),
  S('workers','policy.holds.notice_min','Tell me when everything is held (min)',int(0,1440),'When every queued run (or every queued Claude run) has waited this long on the same machine-level hold - the usage guard (weekly usage unknown or at the stop, the hourly rate cap, the API daily cap) or a PAUSED file - Norn puts ONE item in the Inbox with the fix, one row in the check-in digest and sends one notice. It leaves by itself when the hold clears.','60','Lower = earlier word of a stall, more items for short holds (the hourly rate cap often clears within 2 h).',['norn tick (holds.mjs)','the digest (digest.mjs)','dashboard Inbox (routes/inbox.mjs)',CHECKIN]),
  S('voice','policy.slop.enabled','SloppaChoppa',bool,'On: SloppaChoppa checks a lane branch when its run ends DONE, holds its merge while a BLOCK finding is open, lists his findings in the Guard and sits in the header. Off: all of that stops for this project - no run-end check, no merge hold, no code rows in the Guard, no SloppaChoppa in the header, the Guard or a pop-up (the Guard stays a plain list with a count). Turn him back on and his findings show again from the next check; nothing recorded is lost while off.','on','Off = a lane branch merges without the slop check: leftovers (merge debris, empty catches) can reach main unseen.',['norn run, norn done and the run supervisor (supervisor.mjs: the run-end check)','norn merge-brief and the merge queue (mergeq.mjs, mergeland.mjs)','the digest (digest.mjs)','dashboard header and Slop page (routes/shell.mjs, routes/slop.mjs)']),
  S('voice','policy.slop.voice_reads_per_day','Second-voice reads per day',int(0,200),'At most this many calls of the second voice of SloppaChoppa (the model rules M1-M6, one call per run-end check) for this project per UTC day. Over it each model rule reads as a WARN "could not run: daily cap n reached" until the next day; 0 = no calls.','15','Each read is one model call on the route of the reader (by default the family of the author; Second voice: reader): higher = more quota burnt.',['norn run (slop/voice.mjs)','the run-end check (slop/runend.mjs)']),
  S('voice','policy.slop.voice_reader','Second voice: reader',{type:'text',pattern:'^(default|[a-z0-9][a-z0-9-]{0,40}( [A-Za-z0-9._:/-]{1,80})?)$'},'Who reads a branch for the second voice. default = the harness family of the author, without tools, at another model of the policy table when it names one (a Sonnet row reads an Opus branch and the reverse), else the same model: a read never goes to another vendor by default. Or an executor name, optionally a space and a model (codex-sol gpt-6.1-sol): it must be allowed to do review work (its allowed classes), else the save is refused; a family with no no-tools mode reads read-only in an empty folder.','default','A named reader of another family spends that account and sends the diff to its vendor.',['norn run (slop/voice.mjs)']),
  S('voice','policy.voice.popups','SloppaChoppa pop-ups',en(['off','on','quiet']),'He pops up bottom-right by himself only for a NEW finding at warn level or above, once per finding: on = animated, quiet = still frames, off = never (the header badge and the Guard page work either way; a click on him always calls him up).','off','On = an interruption per new finding, up to the daily cap; never while you type, never over Send.',['dashboard header (index.html)']),
  S('voice','policy.voice.daily_cap','SloppaChoppa pop-ups per day',int(0,10),'At most this many unprompted appearances a day (this browser); 0 = none.','3','Higher = more interruptions.',['dashboard header (index.html)']),
  S('voice','policy.voice.mood_colour','Header mood colour',bool,'On: the SloppaChoppa bubble in the header shows the open findings of the project (the number the Slop page counts) and turns cyan, yellow, orange, then red as they pile up, by the bands below. Off: it shows the warn-level findings new since you last opened Slop, amber (cyan when one is high).','on','Display only.',['dashboard header (norn/orc.mjs)']),
  S('voice','policy.voice.mood_face','Header mood face',bool,'On: the face of SloppaChoppa in the header (his axe on a phone) follows the same bands: calm, uneasy, angry, then furious as open findings pile up, and the name of the button says his mood. Off: his calm face at every count. The Norn look only (the classic look shows a word).','on','Display only.',['dashboard header (norn/orc.mjs)']),
  S('voice','policy.voice.mood_frenzy','Header mood: furious yelling',bool,'On, with the mood face on: when the open findings reach the red band, and each time they rise while there, his face in the header yells for about 3 seconds, then rests on the furious face. Never on reduced motion or QUIET, nor on a hidden page. Off: the furious face stays still.','on','Display only: a short burst of motion in the header.',['dashboard header (index.html)']),
  S('voice','policy.voice.mood_top','Header mood: top end (open findings)',int(4,10000),'The open count the bands are measured against: the edges below are percents of it, so changing it moves every band. At it and past it the bubble stays red.','100','Display only: lower = red sooner.',['dashboard header (norn/orc.mjs)']),
  S('voice','policy.voice.mood_uneasy','Header mood: yellow from (% of the top end)',int(1,99),'The bubble turns yellow at this percent of the top end (cyan below it). The three edges must rise.','25','Display only.',['dashboard header (norn/orc.mjs)']),
  S('voice','policy.voice.mood_angry','Header mood: orange from (% of the top end)',int(1,99),'The bubble turns orange at this percent of the top end; above the yellow edge, below the red one.','50','Display only.',['dashboard header (norn/orc.mjs)']),
  S('voice','policy.voice.mood_furious','Header mood: red from (% of the top end)',int(1,99),'The bubble turns red at this percent of the top end; above the orange edge, below 100.','75','Display only.',['dashboard header (norn/orc.mjs)']),
  S('agents','policy.instructions.stale_days','Instruction paragraph stale after (days)',int(1,365),'An instruction paragraph older than this (its stated date, else its last commit / first-seen date) and never confirmed (meta instructions confirm) is flagged STALE on the Instructions tab and in meta instructions suggest.','30','Shorter = more paragraphs to re-read or confirm; longer = old rules linger.',['norn instructions suggest','dashboard Instructions (instructions.mjs)']),
  S('agents','policy.done_lanes.archive_days','Archive a finished lane after (days)',int(0,365),'A finished lane - its work on main, ruled landed, dropped, or none made, with no open deliverable, pull request or question and no queued or running run - is archived by the tick this many days after its last run ended - recorded as an Archive by the tick with its reason; Unarchive on the Lanes page undoes it. A lane with uncommitted files or commits that are not on main is not archived. 0 = never.','7','Shorter = a tidier Lanes page; an archived lane needs an Unarchive before a new round.',['norn tick (lifecycle.mjs)','dashboard Lanes (routes/lanes.mjs)',CHECKIN]),
  S('agents','policy.idle_lanes.hours','Idle lane after (hours)',int(1,168),'An active lane with no queued or running run - none at all, or none ended for this many hours - is idle: the Lanes page says so and the check-in must start it, park it with a reason, or archive it in its next pass.','6','Shorter = the check-in is woken sooner for a lane nobody works on.',['norn tick (lifecycle.mjs)','the digest (digest.mjs)','dashboard Lanes (routes/lanes.mjs)',CHECKIN]),
  S('agents','policy.clean.worktree_days','Remove a finished lane\'s worktree after (days)',int(0,365),'A lane\'s work folder goes this many days after the lane is archived, whoever archived it - only when it has nothing uncommitted, its commits are on main, no run works in it, and it holds no ignored file that a build does not make again. One with such work stays, and the check-in digest lists it as work at risk. The branch keeps the commits. The lane\'s temp folder goes with it. norn clean shows what would go and what stays. 0 = never; the temp folder then goes after one day.','1','Shorter = the disk is freed sooner; an Unarchive after it needs a new work folder (norn lane new).',['norn tick (clean.mjs)','norn clean','norn doctor']),
  S('agents','policy.build_prune.idle_hours','Remove build folders after (hours idle)',int(0,8760),'Once an hour the tick removes the build folders a project names (project.json build_dirs) from each lane worktree whose newest run started or ended this many hours ago (a lane with no run: since it was made), with every guard of norn lane prune: never a busy or claimed lane, a link, a tracked file or the own checkout. A project that names no build_dirs is never touched. 0 = the tick removes none (norn lane prune --apply still does).','24','Shorter = the disk is freed sooner, and a lane that starts again builds from scratch.',['norn tick (buildprune.mjs)','norn doctor']),
  S('agents','policy.plans.stall_hours','Plan stage stalls after (hours)',int(1,336),'A planner run that ended DONE on an active lane proposes stages (brief-S<n>.md). When its next open stage has not been queued, ruled or launched for this many hours, and nothing is live on the lane, the digest lists it under Plans that stall and the check-in must rule it (queue, later or drop) or park the lane.','24','Shorter = the check-in is woken sooner for an approved plan nobody moves on.',['norn tick (proposals.mjs plansProbe)','the digest (digest.mjs)']),
  ...['worker','merge','checkin','chat'].map(r=>S('agents',`policy.launch.roles.${r}`,`Launch profile: ${{worker:'workers',merge:'merge runs',checkin:'check-ins',chat:'the chat'}[r]}`,en(['full','lean']),"full = today's launch (everything the user setup loads). lean = only Norn's MCP server, no user setup (plugins with their hooks, skills and agents, ~/.claude/skills and agents, the account-synced skills: Claude Code 2.1.334), no dynamic system-prompt sections, no Artifact / Workflow / ScheduleWakeup / ReportFindings tools (Claude Code flags; never --bare; calibrated 46.6k -> 20.5k turn 1). The doctor lists what lean drops that a brief or agent file names.",'full','lean cuts the standing context every turn re-reads (see NOTES / meta instructions suggest); a role that needs a skill or MCP server it drops loses it.',['norn run, norn tick and the chat (launchpolicy.mjs profileOf)'])),
  S('agents','policy.code.card','Triage card for workers (A/B)',en(['off','ab']),'ab: every second worker run by run number (the even ones) gets the MCP tool norn_code_card - a short card per file: who depends on it, what changes with it, its fixes and tests - and the odd ones are the control group; `norn code card --report` compares the finished runs of both groups (tokens, files read, done rate) once each has 15. off: no worker gets the tool.','off','ab adds one tool schema (~92 tokens) to the standing context of half the worker runs.',['norn mcp (codecard.mjs: the worker profile)']),
  S('agents','policy.code.warn','Warn on a first edit of a risky file',en(['off','on','ab']),'on: the first time a worker run edits a file that many files import, or that keeps getting fixes (the thresholds of codewarn.mjs WARN_LIMITS, from the code signals of `norn code history`), the worker sees one line, e.g. "lib/x.mjs: 41 files import this; 6 fixes in 90 days" - once per file per run; ab: only the even-numbered runs see it, the odd ones are the control group, and each run record counts the lines shown. Claude runs only (the hook channel); off: no line.','off','At most ~115 tokens per risky file a run edits.',['norn-hook (engine/hook-rs/src/main.rs)']),
  S('agents','policy.code.symbol','Symbol reads for workers',en(['off','on']),'on: every worker run gets the MCP tool norn_code_symbol - one function or class read by file::name from the code graph, with its exact lines, checked against the worktree file (never stale lines). off: no worker gets the tool.','off','on adds one tool schema (~98 tokens) to the standing context of every worker run.',['norn mcp (mcp.mjs: the worker profile)']),
  S('agents','policy.code.use','Count code use',bool,'On: every Norn process that works on a real project (the command line, the tick, the supervisors, hook calls and the dashboard server) counts the calls of the code of that project and keeps, per run, which files and functions ran and how often: file paths, function names and counts only, never an argument or the text of a record. It is kept on this computer in the state of the project (code/use) and never committed. A test or a temporary state never counts. Off: no process counts; what is kept stays.','on','A counted process runs about 10 ms longer, and a tick up to a quarter slower; so only some runs count (a command 1 in 4, a hook call 1 in 2, a tick 1 in 8; see the gate in NOTES-S1 of lane code-use).',['every Norn process (codeuse.mjs)']),
  S('agents','policy.overlap.enabled','Overlap check (upstream work on the same files)',bool,'On: when a lane starts and at each check-in, Norn fetches the project origin (at most every 10 min; offline = the last fetched refs) and lists the remote branches and open pull requests (gh, GitHub only) that change the same files as a running lane: a row in the check-in digest and a chip on the lane in Lanes. Off: no fetch, no gh call, no rows.','on','One git fetch and one gh call per 10 min per project, plus a git diff per new remote branch tip; nothing while no lane runs.',['norn run and norn tick (overlap.mjs)','norn overlap','the digest (digest.mjs)','dashboard Lanes (routes/lanes.mjs)',CHECKIN]),
  // RM-46 S2b / NORN-UI-SYNC: the work-claim lease of multi-home sync (claims.mjs reads policy.sync; Settings > Sync > Claim leases)
  S('sync','policy.sync.lease_s','Work claim lease (s)',int(300,86400),'A home renews its work claims on the ledger; another home calls a claim stale when it stays unchanged this long plus the stale grace, and the owner may then take it over.','3600','Shorter = a quiet home frees its work sooner, but a slow renewal can lose a live claim.',['engine/lib/claims.mjs (work claims, the merge leader)']),
  S('sync','policy.sync.renew_s','Renew a claim after (s)',int(60,86400),'A running lane renews its claim (and the merge leader its lead) once this long has passed since the last renewal.','600','Lower = more pushes to the ledger; higher = closer to the lease.',['norn tick (tick.mjs: the claims it renews)']),
  S('sync','policy.sync.fence_s','Stop an unconfirmed run after (s)',int(60,86400),'A home that has not confirmed its claim this long stops its run there: another home may be about to take the work. Keep it below the lease.','3000','Higher = a lost claim keeps running longer; at or over the lease two homes can work on one claim.',['engine/lib/claims.mjs (work claims, the merge leader)']),
  S('sync','policy.sync.heartbeat_min','Tell me: a home silent after (min)',int(5,1440),'Each home publishes when it last polled the ledger (rounded to 5 min). A home whose poll is older than this, as this home last fetched it, is one owner notice per silence (class alert), a digest row, and norn sync status exits 1. A home on an older Norn publishes no poll time: unknown, never an alert.','15','Lower = earlier notices; below 10 the 5-min rounding gives false ones.',['norn tick (engine/lib/sync.mjs alertLimits)','norn sync status','the digest (digest.mjs)','dashboard header (routes/shell.mjs)']),
  S('sync','policy.sync.tick_fetch_min','Tick fetches after (min)',int(1,60),'When this home has not fetched the other homes for this long (the dashboard sync loop and norn sync watch fetch every 30 s), the tick runs the fetch itself. A dead dashboard no longer leaves a home deaf.','2','Higher = fewer fetches from the tick, a home with no dashboard hears later.',['norn tick (engine/lib/sync.mjs tickFetch)','norn wait (wake.mjs)']),
  S('sync','policy.sync.stale_grace_s','Stale grace (s)',int(0,3600),'The extra time past the lease before another home calls a claim stale (on its own clock, so clock offsets between machines cancel out).','300','Higher = a slower take over of a quiet home\'s work.',['engine/lib/claims.mjs (work claims, the merge leader)']),
  S('agents','policy.wake.cap_min','Wait at most (min)',int(1,240),'norn wait (the controller\'s one wake call) ends after this many minutes whatever its --timeout-min says, so a waiter whose caller is gone cannot live on. The controller calls it again when it returns.','60','Lower = more re-arms; higher = a lost waiter lives longer.',['norn wait (engine/lib/wake.mjs)']),
  S('agents','policy.wake.stop_loops','Stop orphaned watch loops',bool,'on: the tick stops a shell loop that calls norn, whose parent is gone and that is older than 60 min (at most 5 per pass, each named in tick.log). Off: norn doctor still names them.','true','Off = a watch loop left behind by an ended session keeps running norn for ever.',['norn tick (derelict.mjs)']),
  S('agents','policy.agents.max_lane_writers','Max writers per lane',int(1,1),'One writer per worktree; meta run refuses a second.','1','Fixed at 1: two writers in one tree corrupt each other.',['no code: one writer per worktree is fixed (wtlock.mjs)'],{readonly:true}),
  ...Object.entries(WORK_CLASSES).flatMap(([k,label])=>[
    S('executors',`policy.executors.${k}.executor`,`${label}: executor`,en(EXECUTORS),`Who does ${label.toLowerCase()} work (auto = by load).`,POLICY_DEFAULTS.executors[k].executor,'A stronger executor costs more usage per task.',ROUTE),
    S('executors',`policy.executors.${k}.model`,`${label}: model`,en(routingModels(BUILT_IN)),'Model a run of this class starts on when it names no --model (blank = the executor default).',POLICY_DEFAULTS.executors[k].model||'blank (the executor default)','Opus costs several times Sonnet; gpt-6-astra several times gpt-6.1-sol.',ROUTE),
    S('executors',`policy.executors.${k}.effort`,`${label}: effort`,en(['',...EFFORTS]),'Reasoning effort a run of this class starts with when it names no --effort (blank = executor default).',POLICY_DEFAULTS.executors[k].effort||'(default)','Each effort step roughly doubles thinking tokens.',ROUTE)]),
  S('executors','policy.critical_lanes','Critical lanes',{type:'list'},'Lanes on the critical path: the check-in starts Claude work only on that path (a resume, a CI fix, a merge and a next roadmap stage are on it too). An implementer run on a lane named here counts as Critical-path implementation in the cost tables. The list changes no model and no effort.','the lanes blocking the next release','Each lane named here is one more the check-in may spend Claude usage on.',[CHECKIN,'the class of a run (workclass.mjs)']),
  S('executors','policy.critical_effort','Critical-lane effort',en(EFFORTS),'Effort for critical lanes.','high','xhigh roughly doubles a round\'s usage over high.',[MARKED]),
  S('executors','policy.fallbacks.claude_over_guard','Fallback: Claude over the weekly guard',en(FALLBACK),'Who takes Claude work once the weekly guard trips.','codex-astra','"wait" stalls lanes until reset.',[MARKED]),
  S('executors','policy.fallbacks.codex_down','Fallback: Codex down',en(FALLBACK),'Who takes Codex work when Codex is unavailable.','implementer','Moves load onto Claude weekly usage.',[MARKED]),
  S('executors','policy.fallbacks.fable_unavailable','Fallback: fable executor unavailable',en(FALLBACK),'Who takes the work routed to the fable executor when it is unavailable.','opus-xhigh','Opus xhigh is slower on genuinely hard proofs.',['norn run and the queue fill (limitgate.mjs, launchargs.mjs)',CHECKIN]),
  ...Object.keys(POLICY_DEFAULTS.context).map(a=>[a,int(30,a.endsWith('_1m')?1000:400)]).flatMap(([a,kI])=>[   // a 200k-window model cannot use more than 400k; a [1m] row up to 1000k
    S('context',`policy.context.${a}.no_new_step_k`,`${a}: no new step past (k tokens)`,kI,'Past this context the agent starts no new step.',String(POLICY_DEFAULTS.context[a].no_new_step_k),'Higher = fewer hand-offs but costlier, less reliable late turns.',ctxReaders(a)),
    S('context',`policy.context.${a}.handoff_k`,`${a}: hand-off at (k tokens)`,kI,'At this context the agent stops at a clean point and hands off (norn done --outcome handoff).',String(POLICY_DEFAULTS.context[a].handoff_k),'Higher = each turn re-reads a bigger context (cost grows per turn).',ctxReaders(a)),
    S('context',`policy.context.${a}.hard_max_k`,`${a}: hard max (k tokens)`,kI,'Never run past this context.',String(POLICY_DEFAULTS.context[a].hard_max_k),'Near the window limit quality drops and compaction may kick in.',ctxReaders(a))]),
  S('context','policy.sizing.thrash_startup_pct','Sizing: thrashing at first edit (% of no-new-step mark)',int(30,95),'The verdict of norn size on a lane stage: sessions that handed off after using this share of the no-new-step mark before their first edit are thrashing; a stage whose every peak stayed under the second share of the hand-off mark could have a lower mark.',String(POLICY_DEFAULTS.sizing.thrash_startup_pct),'Lower = a stage is called thrashing sooner; the verdict changes no mark by itself.',['norn size']),
  S('context','policy.sizing.loose_pct','Sizing: could be lower, every peak under (% of hand-off mark)',int(5,90),'A lane stage whose every session peaked under this share of the hand-off mark reads "could be lower" (norn size).',String(POLICY_DEFAULTS.sizing.loose_pct),'Display only: unused context costs nothing; a loose mark only catches a runaway late.',['norn size']),
  S('context','policy.sizing.split_turns','Sizing: split? line over (predicted turns, p75)',int(10,500),'When a brief is queued or launched, its turns are predicted from its peers (the lane\'s ended stages of the same kind, else the runs of the same agent and class): over this p75 the launch prints one split? line and the digest shows a split? row naming the peers. Never a refusal.',String(POLICY_DEFAULTS.sizing.split_turns),'Lower = more stages are flagged as worth splitting; the line changes no launch by itself.',['norn run','norn digest']),
  S('iteration','policy.iteration.round_estimate_default','Default round estimate per stage',int(1,10),'Rounds a stage is expected to take when its plan gives none.','2','Higher hides grinding stages longer.',[MARKED]),
  S('iteration','policy.iteration.escalation_multiplier','Escalate past (x round estimate)',num(1,5),'A stage past this multiple of its round estimate is escalated (rule switch D).','2','Higher = more rounds burned before escalation.',[MARKED]),
  S('iteration','policy.iteration.escalation_action','Escalation does',en(ESCALATE),'What escalation does first.','raise effort','A stronger model / higher effort costs more per round; re-scope costs planning time.',[MARKED]),
  S('iteration','policy.iteration.escalation_effort','Raise effort to',en(EFFORTS),'The effort a "raise effort" escalation runs the stage at (the named escalation step).','xhigh','xhigh costs the most per round; a measured gain should back it (REPORT 4.1).',[MARKED]),
  S('iteration','policy.iteration.wall_time_multiplier','A run counts as stalled at (x its time budget)',num(1,5),'A live run past this multiple of its time budget (norn run --budget-min) wakes the check-in once, to look at it. The run itself goes on.','2','Higher = a run that hangs is looked at later.',['norn tick (gate.mjs)']),
  S('budget','desired_burn_pct_per_h','Desired burn (%/h)',num(0,5),'Target weekly-usage burn rate the controller steers to.','0.40','Higher finishes sooner but reaches the guard before reset.',[MARKED]),
  S('budget','usage_rate_cap_pct_per_h','Rate cap (%/h)',num(0,5),'Above this rate STATUS says RATE_OK=0 and check-ins start nothing new. The owner can lift that hold for a while without changing the cap (norn rate lift --why W, 15-240 min, 2 h by default; it ends by itself).','0.43','Higher lets bursts through.',[STATUS,'the usage guard (usageguard.mjs)',LINE]),
  S('budget','billing','Billing',en(BILLING_NAMES),'How the Claude account is paid for. A plan (pro, max-5x, max-20x, ultra) has a weekly limit: the weekly guard and the rate cap apply. api = pay per token: no weekly limit, no calibration; the daily $ cap below is the only usage hold.','your plan','A plan mode on an API account holds work for a calibration that never comes; api on a plan account lets the week run out.',['the usage guard (usageguard.mjs)',STATUS,LINE,'dashboard Usage (routes/shell.mjs)']),
  S('budget','api_usd_per_day','API daily cap ($)',num(0,100000),'API billing only: no new Claude work once the Claude runs of the last 24 h cost this much (the CLI\'s own cost of each ended run). 0 = no cap.','set one','No cap = nothing stops the spend but the worker cap.',['the usage guard (billing.mjs)',LINE,'dashboard Usage (routes/shell.mjs)']),
  S('budget','weekly_stop_pct','Weekly guard (%)',num(0,100),'No new Claude worker once weekly usage reaches this.','95','Higher leaves no room for owner sessions before reset.',['the usage guard (usageguard.mjs)',LINE,'dashboard Usage (routes/shell.mjs)']),
  S('budget','reset','Weekly reset',{type:'text',pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2} local$'},'When the weekly window resets (local time).','from claude.ai usage page','—',[STATUS,'dashboard header and Spend (routes/shell.mjs, routes/spend.mjs)']),
  S('budget','calib_pct','Calibration: weekly % at calib time',num(0,100),'Real weekly % read from the usage page at the calibration time.','re-read daily','Stale calibration makes the estimate drift.',[STATUS]),
  S('budget','calib_time_utc','Calibration time (UTC)',{type:'text',pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?Z$'},'When calib_pct was read.','—','—',[STATUS]),
  // model-limits S2a (PLAN-S2 4.1): a reading per catalogue family; STATUS derives its rate from the transcripts (no stored rate)
  ...BUILT_IN.families.flatMap(f=>[
    S('budget',`model_calib.${f}.pct`,`Calibration: ${f} % at calib time`,num(0,100),`The ${f} reading the usage page shows at its calibration time (the per-model limit). STATUS turns ${f}'s own list-price spend (each token type at its model's price, as the weekly meter) into a reading; under 10 % it cannot set the rate.`,'when the usage page shows the model','Stale calibration makes the model reading drift.',[STATUS,'the usage guard (usageguard.mjs)',LINE]),
    S('budget',`model_calib.${f}.time_utc`,`Calibration time for ${f} (UTC)`,{type:'text',pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?Z$'},`When model_calib.${f}.pct was read.`,'—','—',[STATUS,'the usage guard (usageguard.mjs)',LINE])]),
  // usage-priced S1 (DEC-a-879): the weekly meter counts list-price spend per model and token type (engine/presets/prices), not cache reads
  S('budget','usd_per_pct','Calibration: list-price $ per 1 %',num(0.01,100000),'Converts the usage, priced per model and token type at list price, to weekly %. norn calib re-derives it from a reading of 10 % or more.','~$14','Wrong value skews the estimate and RATE_OK.',[STATUS,'dashboard Spend (routes/spend.mjs)']),
  S('cadence','policy.cadence.checkin_interval_min','Check-in interval (min)',int(5,120),'Repetition of the scheduled tick (norn sched); Save updates the scheduler.','15','Each check-in is one Opus turn; shorter = more usage, faster reaction.',['a Settings save (routes/settings.mjs: it sets the scheduler)','dashboard header and Inbox (routes/shell.mjs, routes/inbox.mjs)']),
  S('cadence','policy.tick.limit_min','Tick time limit (min)',int(0,120),'A tick that has run this long skips, at its next phase border, the steps that can wait one tick (the daily readings, the lane walks, the PR openings and plan starts) and names them in tick.log; the sweeps, claims, merge queue, PR auto-merge, questions, status and check-in still run. 0 = no limit.','15','Lower = more steps wait a tick on a busy machine; 0 = a long tick runs into the next schedule and the next tick exits on its lock.',['norn tick (engine/lib/tick.mjs)']),
  S('cadence','policy.cadence.trigger_on_exit','Check-in on worker / Codex exit',bool,'A finished worker or Codex run triggers a check-in at once.','on','Off = idle lanes wait for the next scheduled check-in.',['the run supervisor (supervisor.mjs)']),
  // META-CHECKIN-DIET R1: no model for a routine end; ends folded; a check-in level per lane (engine/lib/checkins.mjs)
  S('cadence','policy.checkin.routine','Routine ends handled by code',{type:'classes',options:['merge_done','worker_done_stage']},'Run ends the tick handles itself, no check-in: merge_done = a MERGE run ended DONE (its NOTES marker) is reviewed; worker_done_stage = a worker DONE with a pushed head on an auto-stage lane is reviewed; mergeq lands its work by code (a conflict, a red quick check or a slop block queues its MERGE run). Each is a run review record by the launcher with its why. STOPPED, HANDOFF, no marker, an unpushed head or a question still wake a check-in.','merge_done, worker_done_stage','Empty = every end wakes a check-in (one Opus turn each, ~0.6M cache reads).',['norn tick (engine/lib/checkins.mjs)']),
  S('cadence','policy.checkin.debounce_min','Fold run ends within (min)',int(0,60),'Run ends within this window wake ONE check-in, at the oldest new end + the window; a question, owner words, a stall or a forced tick still wake at once. 0 = every end at once.','5','Higher = fewer check-ins on busy hours; a slower reaction to an end.',['norn tick (engine/lib/checkins.mjs)']),
  S('cadence','policy.checkin.auto_stage','Auto-stage lanes (worker DONE = merge)',{type:'list',glob:true},'Lanes (globs: meta-*) whose worker DONE with a pushed head is reviewed by code (routine worker_done_stage) instead of a check-in; mergeq lands the work.','none (lanes whose every DONE is the last stage)','A lane with more stages here would be merged before its next stage is ruled.',['norn tick (engine/lib/checkins.mjs)']),
  S('cadence','policy.checkin.on_end_lanes','Check-in level on-end (lanes)',{type:'list',glob:true},'Lanes (globs) whose runs wake a check-in only when they end or pass their time budget: no wake on start or on a progress stall while they run.','long design / planning lanes','A run that hangs inside its budget is seen at its budget, not after 30 idle min.',['norn tick (engine/lib/gate.mjs)']),
  S('cadence','policy.checkin.none_lanes','Check-in level none (lanes)',{type:'list',glob:true},'Lanes (globs) whose runs never wake a check-in (merge-line-only lanes: the merge queue drives them). Forced quiet check-ins still read STATUS.','none','A STOPPED run there waits for the next forced check-in.',['norn tick (engine/lib/gate.mjs)']),
  S('cadence','policy.checkin.merge_model','Staged-merge run model',en(WORKER_MODELS),'Model of the MERGE run a failed mechanical landing queues (a conflict, a red quick check or a slop block).',CHEAP,'Opus costs ~5x Sonnet per merge run.',['norn tick (engine/lib/checkins.mjs)','the merge queue (landing.mjs)']),
  S('cadence','policy.checkin.merge_effort','Staged-merge run effort',en(EFFORTS),'Effort of that MERGE run.','medium','Higher effort per merge multiplies with merges.',['norn tick (engine/lib/checkins.mjs)','the merge queue (landing.mjs)']),
  S('cadence','policy.checkin.merge_agent','Staged-merge run agent',{type:'text',pattern:'^[A-Za-z0-9._-]{0,60}$'},'Agent of that MERGE run (blank = none).','the project runner agent','—',['norn tick (engine/lib/checkins.mjs)','the merge queue (landing.mjs)']),
  S('cadence','checkin_model','Check-in model',en(COORD_MODELS),`Model of the scheduled check-in and the dashboard Controller, when the check-in runs on Claude Code. Another executor runs its own default model; a check-in on a model that is not Claude's is marked not judged until a replay score exists (norn eval checkin). Below ${CHECKIN_FLOOR_TEXT} the settings review warns. ${FABLE_COST}`,OPUS,`Opus costs ~5x Sonnet per check-in. ${FABLE_COST}`,['norn tick (policy.mjs checkinSeat)','dashboard Home chat and norn chat, when the chat row is blank (routes/controller.mjs)']),
  // CHECKIN-V2 piece 2 (GT-3 ruling): a MINOR wake (gate.mjs wakeClass) runs this model / effort on the reduced prompt CHECKIN-MINOR.md
  S('cadence','checkin_minor_model','Minor check-in model',en(['',...COORD_MODELS]),`Model of a MINOR check-in (a forced quiet tick, a run start by another, the guard band): the reduced prompt engine/prompts/CHECKIN-MINOR.md; it escalates with MAJOR NEEDED. Empty = every tick is the full check-in. ${FABLE_COST}`,CHEAP,`Opus on minor ticks costs ~5x Sonnet for ticks that mostly act on nothing. ${FABLE_COST}`,['norn tick (engine/lib/tick.mjs)']),
  S('cadence','checkin_minor_effort','Minor check-in effort',en(EFFORTS),'Effort of a MINOR check-in.','medium','Higher effort per minor tick multiplies with their count.',['norn tick (engine/lib/tick.mjs)']),
  S('cadence','checkin_effort','Check-in effort',en(EFFORTS),`Effort of the check-in, on whichever executor of Settings › Controller chat › Controller executors runs it. Below ${CHECKIN_FLOOR_TEXT} the settings review warns.`,'medium','Higher effort per check-in multiplies with the interval.',['norn tick (policy.mjs checkinSeat)','dashboard Home chat and norn chat, when the chat row is blank (routes/controller.mjs)']),
  // META-CHECKIN-GATE: norn tick wakes the LLM check-in only on a material change (engine/lib/gate.mjs); a slow forced check-in stays
  S('cadence','checkin_gate','Check-in gate (wake on change only)',bool,'A tick (scheduled or run exit) starts the LLM check-in only when the material state changed since the last one: run starts / ends / kills / stalls, owner records, questions, ready lanes, guard band, quiet flag / pause. No change = a logged skip.','on','Off = every tick is one Opus check-in (~0.9M cache-read tokens each), about half of them with nothing to do.',['norn tick (engine/lib/gate.mjs)']),
  S('cadence','checkin_max_quiet_min','Forced check-in after (min quiet)',int(15,1440),'With the gate on, a check-in still runs once the last real one is older than this, change or not.','60','Lower = more no-change check-ins (one Opus turn each); higher = slower reaction to what the gate does not see (time-only rules).',['norn tick (engine/lib/gate.mjs)']),
  // CHECKIN-V2 piece 3: quiet backoff (Gas Town await-signal min(base * 2^idle, max)): an idle forced check-in doubles the next window up to this
  S('cadence','checkin_quiet_max_min','Quiet backoff cap (min)',int(15,1440),'A forced quiet check-in that acted on nothing doubles the next forced window (from checkin_max_quiet_min) up to this; any change resets it. At or below the forced window = no backoff.','240','Higher = fewer idle check-ins on a quiet day; slower reaction to time-only rules when nothing at all changes.',['norn tick (engine/lib/gate.mjs)']),
  // META-CONTROLLER C5 (SPEC sec. 4 + 8 C5 row): the controller chat's rows - read live by the dashboard (the next message) and the MCP server
  // (every call); no restart. A model / effort / raw-shell change restarts an idle chat process on the next message (same session, resumed).
  // RM-b-106 S5: who may hold the chat, in order (a name the project does not know is skipped by the walk: the row is the machine's)
  S('cadence','controller_executors','Controller executors',{type:'list',names:'executor',min:1,distinct:true},'Who sits in the controller\'s seats, first choice first (executor names, comma-separated). A chat with nothing said yet starts on the first one in this list that can hold the chat and whose program and key are found on this machine; a chat under way moves when you pick another executor in its window, or by itself to the first executor of this list that can run when the one it is on cannot run (out of quota, signed out, its program or key not found, its own tools not held), and back by itself, once, when the one it left can run again. The scheduled check-in runs on the first one that can run a check-in and can run now (its program found, signed in, not out of quota); a check-in that does not finish is run again at once on the executor after it in this list.','claude first','An executor of another vendor in this list gets what you type in a chat that starts on it. When a chat under way moves to it, by your pick or by itself, the hand-off and the last turns go to it too. Each move starts a fresh context. A check-in on an executor of another vendor sends it the check-in\'s prompt with the digest of the records.',['norn tick (engine/lib/tick.mjs)','dashboard Home chat (routes/controller.mjs)','norn chat']),
  S('cadence','chat_model','Chat model',en(['',...COORD_MODELS]),`Model of the controller chat. Blank = the check-in model. ${FABLE_COST}`,'(the check-in model)',`Opus costs ~5x Sonnet per turn; the chat is lazy, so an idle day costs nothing. ${FABLE_COST}`,['dashboard Home chat (routes/controller.mjs)','norn chat']),
  S('cadence','chat_effort','Chat effort',en(['',...EFFORTS]),'Effort of the controller chat. Blank = the check-in effort.','(the check-in effort)','Higher effort = more thinking tokens per turn.',['dashboard Home chat (routes/controller.mjs)','norn chat']),
  S('cadence','chat_idle_min','Chat idle stop (min)',int(1,240),'The chat process is stopped after this many idle minutes with no window of the project open - the clock runs only once the last one closes. While a window is open the process stays up, started warm with no message (no tokens). The next message after a stop resumes the session.','15','Longer saves the process start (about 1 to 4 s) on the first message after a gap with no window open; it does not keep the prompt cache warm. An idle process holds ~200-400 MB RAM.',['dashboard Home chat (routes/controller.mjs)']),
  S('cadence','chat_hold_min','Lane hold length (min)',int(5,240),'A controller act on a lane holds it this long (check-ins skip a held lane, exit 5); each act extends it.','30','Longer = check-ins stay off a lane the chat touched for longer.',['norn mcp (chat / controller profiles)']),
  S('cadence','policy.chat.wakes_per_hour','Chat wakes per hour',int(0,60),'Norn starts a controller chat turn by itself for an event that matters (his message or pick in a question thread; a run that ended, died or was not resumed, or a merge, on a lane the chat holds; a red gate on a landing; urgent mail to the controller), with or without a window open. At most this many such turns in any hour; past it the events wait and go in front of the next turn. 0 = Norn never wakes the chat.','12','Each wake is one controller turn that re-reads its context; 12 an hour around the clock is the most it can cost.',['dashboard Home chat (routes/controller.mjs)']),
  S('cadence','chat_raw_shell','Chat raw shell and file edits',en(['off','ask','on']),'Shell (Bash / PowerShell) and file-edit tools in the chat: off = refused; ask = an approval card each time; on = allowed. An executor whose own tools Norn can neither turn off nor check takes the chat only while this is on.','off','On lets the chat change files and run commands with no tap - off by default (SPEC sec. 3 tier 3).',['dashboard Home chat (routes/controller.mjs)','norn chat','norn mcp (chat profile)']),
  S('agents','claude_model','Claude worker model (default)',en(WORKER_MODELS),'Worker default when the check-in passes no model.',OPUS,'Opus costs ~5x Sonnet.',['norn run and the queue fill (models.mjs)',STATUS,CHECKIN]),
  // the worker floor (floor.mjs): no worker run below it; a worker setting below it is refused, raising it raises the ones below
  S('agents','worker_min_model','Minimum worker model',en(['',...MIN_MODELS]),'The lowest Claude model any worker run may use (merges, helpers and reviews included; check-ins and the chat keep their own model). A run asked for less is raised to it; a worker model setting below it is refused, and raising it raises the settings below it in the same save. Blank = no minimum.','(blank)','A stronger minimum costs more per run (Opus ~5x Sonnet).',['norn run and the queue fill (floor.mjs)','a Settings save (policy.mjs floorChanges)',LINE]),
  S('agents','worker_min_effort','Minimum worker effort',en(['',...EFFORTS]),'The lowest effort any Claude worker run may use; same rules as the minimum model. Blank = no minimum.','(blank)','Each effort step roughly doubles thinking tokens.',['norn run and the queue fill (floor.mjs)','a Settings save (policy.mjs floorChanges)',LINE]),
  S('agents','claude_effort','Claude worker effort (default)',en(EFFORTS),'Worker default when the check-in passes no effort.','medium','Each step up roughly doubles thinking.',['norn run and the queue fill (launchpolicy.mjs)',STATUS,CHECKIN]),
  S('agents','codex_astra_effort','codex-astra effort (default)',en(EFFORTS),'Default effort of codex-astra runs.','xhigh','xhigh is slow; medium misses hard cases.',['norn run and the queue fill (launchpolicy.mjs)',STATUS,CHECKIN]),
  S('agents','codex_sol_effort','codex-sol effort (default)',en(EFFORTS),'Default effort of codex-sol runs.','medium','—',['norn run and the queue fill (launchpolicy.mjs)',STATUS,CHECKIN]),
  S('agents','agy_model','Antigravity worker model (default)',en(AGY_MODELS),'Default model of agy runs when the check-in passes no --model.',AGY,'Gemini 4 Neon is the default; Carbon is faster and lighter.',['norn run and the queue fill (models.mjs)',STATUS]),
  S('agents','agy_effort','Antigravity worker effort (default)',en(EFFORTS),'Default effort of agy runs.','high','Higher effort uses more thinking tokens.',['norn run and the queue fill (launchpolicy.mjs)',STATUS]),
  ...['A','B','C','D'].map(k=>S('speed',`policy.speed_mode.${k}`,`Rule switch ${k}`,bool,{A:'Decide, don\'t stop (rules 7 + a + c).',B:'Determinism proofs at merges + installs only.',C:'Speed / RAM budgets measured at merges + installs.',D:'Escalate a stage past the escalation multiplier.'}[k],'on','Off = slower stages (more stops / proofs per round).',[MARKED])),
  S('speed','rules.quiet_gpu','House rule line',{type:'text'},'Shown read-only: edit the rules file line 1 by hand (owner rule, not a dial).','as written','—',['dashboard Settings (routes/settings.mjs: line 1 of the rules file)'],{readonly:true})];
// META-UX-R1 information architecture: the Settings tab's categories -> sub-categories (-> sub-sub-categories only where a
// setting family repeats per work class / role). UI placement only: a key's name, file and meaning never depend on its section.
// SECTION_RULES map every key (first match wins; `$1` = the key's captured family name) - tests/settings-ia proves no orphan.
const ROLES={implementer:'Implementer',planner:'Planner',runner:'Runner',controller:'Controller',checkin:'Check-in'};
export const SECTIONS=[
  {id:'workers',label:'Workers & budget',help:'How much runs at once and how fast the weekly usage may burn.',subs:[
    {id:'usage',label:'Weekly usage guard',help:'The guard every check-in obeys before it starts a Claude worker.'},
    {id:'calibration',label:'Usage calibration',help:'Re-read from the claude.ai usage page; STATUS turns logged tokens into weekly %.'},
    {id:'claude',label:'Claude workers',help:'Claude worker lanes alive at once (norn run refuses past the cap).'},
    {id:'capacity',label:'Capacity',help:'How the Claude worker pool is split between the projects: a reserve each project keeps while it has queued work, and a ceiling.'},
    {id:'codex',label:'Codex runs',help:'Concurrent Codex runs; codex-astra + codex-sol fit inside the total.'},
    {id:'antigravity',label:'Antigravity runs',help:'Concurrent Antigravity CLI (agy) runs.'},
    {id:'helpers',label:'Own-account executors & helpers',help:'Own-account executors (configured in project.json) and norn delegate helpers.'}]},
  {id:'executors',label:'Executors & models',help:'Who does which kind of work, with which model and effort.',subs:[
    {id:'routing',label:'Work-class routing',help:'One line per work class: executor, model, effort (blank = the executor default). A run started with the class takes the model and effort of its line; --model / --effort on the launch win.',inline:true,
      subs:Object.entries(WORK_CLASSES).map(([id,label])=>({id,label}))},
    {id:'defaults',label:'Default model & effort',help:'Launcher defaults when the check-in passes none.'},
    {id:'minimum',label:'Minimum for workers',help:'No worker run below this model and effort: lower settings are refused, lower runs are raised.'},
    {id:'critical',label:'Critical path',help:'The lanes blocking the next release: the check-in may start Claude work on them.'},
    {id:'fallbacks',label:'Fallbacks',help:'Who takes the work when an executor is unavailable or over its guard.'}]},
  {id:'agents',label:'Agents & context',help:'Context hand-off limits per agent role, rounds and escalation.',subs:[
    {id:'context',label:'Context limits (k tokens)',help:'No new step past / hand-off at / hard max. Norn tells a run when it reaches the first and the second, and ends it as a hand-off at the third.',inline:true,
      subs:[...Object.entries(ROLES).map(([id,label])=>({id,label})),{id:'sizing',label:'Sizing verdict'}]},
    {id:'rounds',label:'Rounds & escalation',help:'When a stage counts as grinding and what happens then.'}]},
  {id:'checkins',label:'Check-ins & scheduling',help:'When the scheduled check-in runs and on which model.',subs:[
    {id:'schedule',label:'Schedule',help:'Task Scheduler repetition and exit triggers.'},
    {id:'model',label:'Check-in model',help:'The model and effort of a check-in on Claude Code. Who runs it: Settings › Controller chat › Controller executors.'}]},
  {id:'chat',label:'Controller chat',help:'The controller chat on the Home tab: its executors, model, idle stop, wakes, lane holds and raw shell. Read live - no restart.',subs:[
    {id:'session',label:'Session',help:'Executors, model, effort, idle stop and the wake cap of the chat process (the next message obeys a change).'},
    {id:'acting',label:'Acting',help:'How long a chat act holds a lane, and whether shell / file edits are off, ask, or on.'}]},
  {id:'rules',label:'Rule switches',help:'Project rule switches and the house rule line.',subs:[
    {id:'switches',label:'Rule switches A-D',help:'An OFF item does not apply. No code reads them: Save writes them into the marked lines of the project\'s policy targets.'},
    {id:'house',label:'House rule line (read-only)',help:'Line 1 of the project rules file, edited by hand.'}]},
  {id:'advanced',label:'Advanced',help:'Rarely changed: executor permissions, harness wiring, fixed and dangerous values.',subs:[
    {id:'classes',label:'Allowed work classes',help:'Which classes each executor may be given; routing offers only allowed executors.'},
    {id:'harness',label:'Harness',help:'The launch profile of each role: what its runs load at start (full = everything the user setup loads; lean = only Norn\'s MCP server).'},
    {id:'danger',label:'Danger zone',help:'A wrong value here skews the usage gate or breaks the one-writer rule.',danger:true}]},
  {id:'voice',label:'Slop voice',help:'SloppaChoppa on the Slop page: his pop-ups and how often (DEC-264), and his header bubble\'s colour.',subs:[
    {id:'onoff',label:'On / off',help:'One switch for all of SloppaChoppa in this project (DIR-52); his pop-ups are the row below.'},
    {id:'popups',label:'Pop-ups',help:'Off by default until the owner review of SloppaChoppa (DIR-36).'},
    {id:'mood',label:'Header mood',help:'The colour of his header bubble and his face as open findings pile up: cyan, yellow, orange, red; calm, uneasy, angry, furious, with a short yell when the red band is reached or grows (DIR-b-5).'}]},
  // NORN-UI-SYNC: multi-home sync - a pane sub renders from the server's sync block (ui.mjs syncPane); the leases are normal rows; basic: set up from
  // the page, like Notifications
  {id:'sync',label:'Sync',basic:true,help:'Multi-home sync: this machine as one home of a project built on several machines (docs/MULTI-HOME.md).',subs:[
    {id:'machine',label:'This machine',pane:true,help:'Solo or a home, the ledger remote, the last publish and fetch, the doorbell.'},
    {id:'setup',label:'Set up / join',pane:true,help:'Make this machine the first home, or join another home\'s ledger: check, dry run, apply.'},
    {id:'duplicates',label:'Duplicates',pane:true,help:'Likely duplicate items, directives and decisions across homes: one owner card per pair.'},
    {id:'leases',label:'Claim leases',help:'How long a work claim holds on the ledger and when another home may take it over.'}]},
  {id:'notify',label:'Notifications',basic:true,help:'A phone or desktop ping when Norn needs you (machine.json notify; norn setup --notify).',info:true,subs:[
    {id:'ping',label:'Phone / desktop ping'},{id:'phone',label:'Reach Norn from your phone'}]},
  {id:'files',label:'Project & files',help:'Where each setting is stored and the generated policy lines.',info:true,subs:[
    {id:'sources',label:'Source files'},{id:'targets',label:'Policy targets'}]}];
export const SECTION_RULES=[
  [/^(billing|api_usd_per_day|desired_burn_pct_per_h|usage_rate_cap_pct_per_h|weekly_stop_pct|reset)$/,'workers/usage'],
  [/^(calib_pct|calib_time_utc|model_calib\.[a-z0-9_-]+\.(?:pct|time_utc))$/,'workers/calibration'],
  [/^(usd_per_pct|policy\.agents\.max_lane_writers)$/,'advanced/danger'],
  [/^(max_claude_workers|merge_workers|policy.fill.merge_reserve|policy.merge.(?:backlog_max|review)|policy.pr.(?:stuck_h|auto_merge|check_wait_min)|policy.crew.(?:reserved_help|memory))$/,'workers/claude'],   // MERGE-FIRST: slots kept of the worker caps; the backlog that holds new lanes; merge-slot: the merge workers; hand-landing: the controller's review before landing sits beside auto-merge
  [/^project_workers\./,'workers/capacity'],
  [/^max_(codex|astra|sol)$/,'workers/codex'],
  [/^max_agy$/,'workers/antigravity'],
  [/^(max_[a-z0-9_-]+|policy\.delegate\.max_per_parent|policy\.ask\.max_per_day)$/,'workers/helpers'],
  [/^policy\.executors\.([a-z_]+)\.(executor|model|effort)$/,'executors/routing/$1'],
  [/^(claude_model|claude_effort|codex_astra_effort|codex_sol_effort|agy_model|agy_effort)$/,'executors/defaults'],
  [/^worker_min_(model|effort)$/,'executors/minimum'],
  [/^policy\.critical_(lanes|effort)$/,'executors/critical'],
  [/^policy\.fallbacks\./,'executors/fallbacks'],
  [/^policy\.context\.([a-z]+)(?:_1m)?\.[a-z_]+$/,'agents/context/$1'],   // a [1m] row (NORN-CTX-1M) sits under its role
  [/^policy.sizing./,'agents/context/sizing'],
  [/^policy\.iteration\./,'agents/rounds'],
  [/^policy\.stuck\./,'agents/rounds'],
  [/^policy\.roadmap\./,'agents/rounds'],
  [/^policy\.mail\./,'agents/rounds'],
  [/^policy\.pause\./,'agents/rounds'],
  [/^policy\.wake\./,'agents/rounds'],
  [/^policy\.tests\./,'agents/rounds'],
  [/^policy\.dod\./,'agents/rounds'],
  [/^policy\.overlap\./,'agents/rounds'],
  [/^policy\.instructions\./,'agents/rounds'],
  [/^policy\.done_lanes\./,'agents/rounds'],
  [/^policy\.idle_lanes\./,'agents/rounds'],
  [/^policy\.clean\./,'agents/rounds'],
  [/^policy\.build_prune\./,'agents/rounds'],
  [/^policy\.plans\./,'agents/rounds'],
  [/^policy\.code\./,'agents/rounds'],   // triage-card: the worker card A/B switch
  [/^policy\.slop\./,'voice/onoff'],
  [/^policy\.voice\.mood_/,'voice/mood'],   // RM-b-33: above the voice rule (first match wins)
  [/^policy\.voice\./,'voice/popups'],
  [/^policy\.guard\./,'workers/usage'],
  [/^policy\.holds\./,'workers/usage'],
  [/^policy\.launch\./,'advanced/harness'],
  [/^policy\.cadence\./,'checkins/schedule'],
  [/^policy\.checkin\./,'checkins/schedule'],
  [/^policy\.tick\./,'checkins/schedule'],   // tick-limit S1: the tick's time limit sits beside the interval that schedules it
  [/^(checkin_gate|checkin_max_quiet_min|checkin_quiet_max_min)$/,'checkins/schedule'],
  [/^(checkin_model|checkin_effort|checkin_minor_model|checkin_minor_effort)$/,'checkins/model'],
  [/^(controller_executors|chat_(model|effort|idle_min))$/,'chat/session'],
  [/^policy\.chat\.wakes_per_hour$/,'chat/session'],   // controller-window E1: how often Norn starts a chat turn by itself sits beside the idle stop
  [/^chat_(hold_min|raw_shell)$/,'chat/acting'],
  [/^policy\.sync\./,'sync/leases'],
  [/^policy\.speed_mode\./,'rules/switches'],
  [/^rules\./,'rules/house'],
  [/^policy\.allowed_classes\./,'advanced/classes']];
/** [category, sub-category(, sub-sub-category)] of a setting row, or null (an orphan: tests/settings-ia fails). */
export function sectionOf(s){for(const [re,at] of SECTION_RULES){const m=s.key.match(re);if(m)return at.replace('$1',m[1]??'').split('/');}return null;}
const ALL_CLASSES=Object.keys(WORK_CLASSES);
// settings-models S2: the rows that name a model; each option gets its words (labelOf), a blank one what it means or resolves to
const ROUTING_MODEL=/^policy.executors.([a-z_]+).model$/,MODEL_ROW=/^(policy.executors.[a-z_]+.model|policy.checkin.merge_model|(checkin|checkin_minor|chat|claude|worker_min|agy)_model)$/;
const BLANK_WORDS={checkin_minor_model:'none: every tick is the full check-in',chat_model:'the check-in model',worker_min_model:'no minimum'};
// the blank of a routing row = what the launch of the class's executor takes (models.mjs defaultModel, the function launchParts calls)
function modelWords(s,f,value,extra){const cat=extra.catalogue??BUILT_IN,m=s.key.match(ROUTING_MODEL);
  const options=value&&typeof value==='string'&&!s.options.includes(value)?[...s.options,value]:s.options;   // a value in force the catalogue does not know stays selectable
  const labels=Object.fromEntries(options.map(o=>[o,o?labelOf(cat,o):BLANK_WORDS[s.key]]).filter(([,w])=>w)),chip=modelChip(cat,value);   // S5: the saved value's one chip (not offered / newer)
  if(!m)return {options,labels,chip};
  const ex=f.policy.executors?.[m[1]]?.executor,d=defaultModel(ex,{project:extra.project,budget:f,cat});
  return {options,labels,chip,resolves:{model:d.model??'',label:d.model?modelInfo(cat,d.model).label:'its own',from:d.from}};}
/** Work classes executor `name` may do: policy.allowed_classes.<name>, else a configured typed executor -> chores + passfail, else all. */
export function allowedClasses(policy,name,providers=[]){
  if(name==='auto')return ALL_CLASSES;
  const a=policy?.allowed_classes?.[name];if(Array.isArray(a))return a;
  return providers.includes(name)?[...PROVIDER_CLASSES]:ALL_CLASSES;}
const rankNames=(providers,extra)=>{const ex=executorsOf(extra);return [...ex.filter(e=>e!=='auto'),...providers.filter(p=>!ex.includes(p))];};
// SETTINGS + the per-project dynamic part: the project's role agents and provider names in the executor dropdowns, its implementer
// in the fallback dropdowns, one allowed-classes row per executor
export function settingsFor(extra={}){const pv=extra.providers||[],ex=executorsOf(extra),fb=fallbacksOf(extra),cat=extra.catalogue??BUILT_IN;
  const base=SETTINGS.map(s=>s.group==='executors'&&s.key.endsWith('.executor')?{...s,options:[...ex,...pv.filter(p=>!ex.includes(p))]}
    :ROUTING_MODEL.test(s.key)?{...s,options:routingModels(cat)}   // settings-models S2: every catalogue alias and id
    :s.key==='agy_model'?{...s,options:agyModels(cat)}
    :s.key.startsWith('policy.fallbacks.')?{...s,options:fb}:s);
  const at=base.map(s=>s.group).lastIndexOf('agents')+1;
  return [...base.slice(0,at),...capRows(pv,extra.caps),...shareRows(extra.projects),...base.slice(at),...rankRows(pv,extra)];}
// fair-slots item 8: one reserve + one ceiling row per registered project (extra.projects: their names) - machine budget project_workers;
// nullable: null = unset (reserve 0, ceiling = the machine cap), so an Undo can take a key back to unset
const shareRows=(ps=[])=>ps.flatMap(p=>[
  S('agents',`${SHARE_KEY}.${p}.${RESERVE}`,`${p}: reserved Claude workers`,int(0,12),`Claude worker slots kept free for ${p} while it has queued work; lent to the other projects while it has none. The reserves of all projects fit inside Max Claude workers.`,'0','A reserved slot can sit idle for a moment while the project queues its next run.',['the queue fill (runs.mjs)'],{nullable:true}),
  S('agents',`${SHARE_KEY}.${p}.${CEILING}`,`${p}: most Claude workers`,int(0,12),`The most Claude workers ${p} may run at once; unset = Max Claude workers.`,'unset','A low ceiling leaves slots free for the other projects even when they are idle.',['the queue fill (runs.mjs)','norn run (exit 4 past it)'],{nullable:true})]);
// metaexec X1: one cap row per configured typed executor = the machine budget key norn run enforces (max_<name>; unset = the
// entry's cap, else 1 - extra.caps)
const capOf=(caps,n)=>caps?.[n]??PROVIDER_CAP_DEFAULT;
const capRows=(pv,caps)=>pv.map(n=>[n,capKey(n)]).filter(([,k])=>!SETTINGS.some(s=>s.key===k)).map(([n,k])=>S('agents',k,`Max ${n} runs`,int(0,12),
  `Concurrent ${n} runs machine-wide (own-account executor, lane runs + norn delegate helpers); unset = ${capOf(caps,n)}.`,String(capOf(caps,n)),'Its own account\'s rate limits; more = more parallel provider runs.',['norn run (exit 4 past the cap)']));
const isCapRow=(k,pv)=>pv.some(n=>capKey(n)===k)&&!SETTINGS.some(s=>s.key===k);
const rankRows=(pv,extra)=>rankNames(pv,extra).map(n=>S('ranks',`policy.allowed_classes.${n}`,`${n}: allowed work classes`,{type:'classes',options:ALL_CLASSES},
  `Work classes ${n} may be given (comma list; hover the field for the names). Class dropdowns offer only allowed executors.`,
  pv.includes(n)?'chores, passfail':'all','Wider = cheaper executors take harder work; a class -> executor pairing outside this list is refused.',['norn delegate (delegate.mjs)','norn mcp (mcp.mjs: a dispatch by class)','the second voice (slop/voice.mjs)','a Settings save (policy.mjs)']));
export const MACHINE_DEFAULTS={desired_burn_pct_per_h:0.4,merge_workers:1,controller_executors:['claude'],chat_idle_min:15,chat_hold_min:30,chat_raw_shell:'off',checkin_gate:true,checkin_max_quiet_min:60,checkin_quiet_max_min:240,checkin_minor_model:CHEAP,checkin_minor_effort:'medium',
  beat_min:1};   // work-order W4 (owner question 2, option 1): the beat's cadence, min (sched/index.mjs schedJobs; 0 = no beat, the tick alone)
// META-OOTB F-3: the starter caps `norn setup` writes when local/budget.json is absent = the default profile's budget
// (META-OOTB-POLISH F-6: engine/presets/profiles/try-it.json, engine/lib/profiles.mjs)
// the caps the scheduler needs before it may start check-ins unattended (`norn sched install` refuses while one is unset)
export const REQUIRED_CAPS=['max_claude_workers','max_codex','weekly_stop_pct','usage_rate_cap_pct_per_h'];
// API billing (billing.mjs) has no weekly limit: its weekly guard and rate cap are not needed
export const API_FREE_CAPS=['weekly_stop_pct','usage_rate_cap_pct_per_h'];
export const capsMissing=b=>REQUIRED_CAPS.filter(k=>!Number.isFinite(b?.[k])&&!(isApi(b)&&API_FREE_CAPS.includes(k)));
// a cap as text: an unset cap is no limit (capacity.mjs capFull) and says so - never an empty string
export const capText=v=>(v===undefined||v===null||v===''?'unset (no limit)':String(v));
// META-OOTB-POLISH F-6: the Settings keys a newcomer decides first (the Settings "basic" view): caps, weekly stop, check-in model /
// effort, check-in interval
export const BASIC_KEYS=['billing','max_claude_workers','max_codex','weekly_stop_pct','usage_rate_cap_pct_per_h','checkin_model','checkin_effort','policy.cadence.checkin_interval_min'];
export const scopeOf=k=>k.startsWith('rules.')?'file':k.startsWith('policy.')?'project':'machine';
// merged view <-> the two files: budget = machine keys only, policy = the project policy object
export const merged=(budget,policy)=>({...budget,policy:policy??{}});
export function split(m){const {policy,...budget}=m;return {budget,policy};}
// the ONE writer of the machine budget (dash Settings save, norn calib): `updated` = applySettings' validated merged view; its machine part
// goes over the file's budget (keys no setting names are kept). false = nothing changed, nothing written.
export function writeBudget(file,budget,updated){const next=split(updated).budget;if(JSON.stringify(next)===JSON.stringify(budget))return false;
  atomicWrite(file,JSON.stringify({...budget,...next},null,2)+'\n',{dir:true});return true;}
// the dash server's (META-DASH-ASYNC R1: a sync write blocks the event loop)
export async function writeBudgetAsync(file,budget,updated){const next=split(updated).budget;if(JSON.stringify(next)===JSON.stringify(budget))return false;
  await atomicWriteAsync(file,JSON.stringify({...budget,...next},null,2)+'\n',{dir:true});return true;}

const parts=k=>k.split('.');
export function getPath(o,k){let x=o;for(const p of parts(k)){if(x===null||typeof x!=='object')return undefined;x=x[p];}return x;}
function setPath(o,k,v){const ps=parts(k);let x=o;for(const p of ps.slice(0,-1)){if(x[p]===null||typeof x[p]!=='object'||Array.isArray(x[p]))x[p]={};x=x[p];}x[ps.at(-1)]=v;}
function merge(d,v){if(d===null||typeof d!=='object'||Array.isArray(d))return v===undefined?structuredClone(d):v;const o={...structuredClone(d)};for(const [k,x] of Object.entries(v??{}))o[k]=merge(d[k],x);return o;}
// META-BETA-PREP (DIR-52): the old hidden policy.slop.run_end folds into policy.slop.enabled on every read (an explicit enabled wins);
// a Settings save writes the folded policy, so run_end leaves project.json. slopOn = the ONE reader of the switch.
const foldSlop=pol=>{const s=pol?.slop;if(!s||typeof s!=='object'||!('run_end' in s))return pol;const {run_end,...rest}=s;return {...pol,slop:{enabled:run_end!==false,...rest}};};
// pr-ask S4 (DEC-a-706): the ONE reader of policy.pr.auto_merge (merge-land, the tick); missing = the default (on)
// dwarves S1b (owner Q-b-25): the ONE reader of policy.crew.reserved_help (runs.mjs withDwarf); missing = the default (on)
export const reservedHelpOn=pol=>(pol?.crew?.reserved_help??POLICY_DEFAULTS.crew.reserved_help)!==false;
// dwarves S5b: the ONE reader of policy.crew.memory (runs.mjs withDwarf); off unless set to true - a lesson reaches a run only when the owner chose it
export const crewMemoryOn=pol=>(pol?.crew?.memory??POLICY_DEFAULTS.crew.memory)===true;
export const autoMergeOn=pol=>(pol?.pr?.auto_merge??POLICY_DEFAULTS.pr.auto_merge)!==false;
// land-waits-for-checks: the ONE reader of policy.pr.check_wait_min (mergeland.mjs autoMerge); missing or not a whole number >= 1 = the default
export const checkWaitMin=pol=>{const n=pol?.pr?.check_wait_min;return Number.isInteger(n)&&n>=1?n:POLICY_DEFAULTS.pr.check_wait_min;};
export const mergeReview=pol=>pol?.merge?.review==='controller'?'controller':'none';   // hand-landing H1b: policy.merge.review (Settings validates it)
export const slopOn=pol=>foldSlop(pol)?.slop?.enabled!==false;
export function withDefaults(b){return {...MACHINE_DEFAULTS,...b,policy:merge(POLICY_DEFAULTS,foldSlop(b.policy))};}
/** RM-46 S2b: policy.sync with its defaults (the lease numbers live here, never in claims.mjs) */
export const syncPolicy=pol=>withDefaults({policy:pol||{}}).policy.sync;

export function settingsView(b,extra={}){const f=withDefaults(b),pv=extra.providers||[];
  // the machinery default = the value the same key takes with no budget / policy entry (UI marker only; never written)
  const dflt=extra.noDefaults?{}:Object.fromEntries(settingsView({},{...extra,noDefaults:true}).filter(s=>s.scope!=='file').map(s=>[s.key,s.value]));
  return settingsFor(extra).map(s=>{const scope=scopeOf(s.key);const value=s.key.startsWith('policy.allowed_classes.')?allowedClasses(f.policy,s.key.slice(23),pv)
      :isCapRow(s.key,pv)?(getPath(f,s.key)??capOf(extra.caps,s.key.slice(4)))
      :s.key==='rules.quiet_gpu'?(extra.quietRule??'(see file)'):getPath(f,s.key);
    const m=s.key.match(/^policy\.executors\.([a-z_]+)\.executor$/);
    const fl=floorOf(f),wk=fl&&workerKind(s.key);   // the worker floor: options below it are not offered (the value in force stays shown)
    const opts=m?{options:s.options.filter(o=>o===value||allowedClasses(f.policy,o,pv).includes(m[1]))}
      :wk?{options:s.options.filter(o=>o===value||!(wk==='model'?modelBelow(o,fl.model):effortBelow(o,fl.effort)))}:{};
    if(MODEL_ROW.test(s.key))Object.assign(opts,modelWords({...s,...opts},f,value,extra));
    else if(/^policy\.executors\.[a-z_]+\.effort$/.test(s.key))opts.labels={'':'the executor default'};   // the routing line's blank effort says what it means
    const dv=dflt[s.key],modified=dv!==undefined&&value!==undefined&&JSON.stringify(dv)!==JSON.stringify(value);
    return {...s,...opts,scope,value,section:sectionOf(s),default:dv,modified,basic:BASIC_KEYS.includes(s.key)||s.key.startsWith(SHARE_KEY+'.'),   // fair-slots 8a: every project's share on the Basic screen
    home:scope==='file'?(extra.quietFile??'(rules file)'):scope==='project'?'project.json '+s.key:'machine budget.json '+s.key};});}

function check(s,v){
  if(v===null&&s.nullable)return;   // a share row back to unset (the Capacity Undo restores a key the save had added)
  if(s.readonly&&s.type!=='int')throw fail(`${s.key} is read-only`);
  if(s.type==='int'||s.type==='num'){if(typeof v!=='number'||!Number.isFinite(v)||(s.type==='int'&&!Number.isInteger(v))||v<s.min||v>s.max)throw fail(`${s.key} must be ${s.type==='int'?'an integer':'a number'} ${s.min}-${s.max}`);}
  else if(s.type==='bool'){if(typeof v!=='boolean')throw fail(`${s.key} must be true or false`);}
  else if(s.type==='enum'){if(!s.options.includes(v))throw fail(`${s.key} must be one of ${s.options.map(o=>o||'(blank)').join(', ')}`);}
  else if(s.type==='classes'){if(!Array.isArray(v)||v.some(x=>!s.options.includes(x))||new Set(v).size!==v.length)throw fail(`${s.key} must be a list of distinct work classes (${s.options.join(', ')})`);}
  else if(s.type==='list'){const re=s.glob?/^[a-z0-9*][a-z0-9*-]{0,40}$/:/^[a-z0-9][a-z0-9-]{0,40}$/,bad=Array.isArray(v)?v.findIndex(x=>typeof x!=='string'||!re.test(x)):-1;
    if(!Array.isArray(v)||(bad>=0&&!s.names))throw fail(`${s.key} must be a list of ${s.names??'lane'} names${s.glob?' (globs: meta-*)':''}`);
    // S5: a row of executor names says which name is wrong and which rule it breaks
    if(bad>=0)throw fail(`${s.key}: ${JSON.stringify(v[bad])} is no ${s.names} name (lower-case letters, digits and -, a letter or digit first)`);
    if(v.length<(s.min??0))throw fail(`${s.key} must hold at least one ${s.names??'lane'} name`);
    if(s.distinct&&new Set(v).size!==v.length)throw fail(`${s.key} names ${v.find((x,i)=>v.indexOf(x)!==i)} twice: no name twice`);}
  else if(s.type==='text'){if(typeof v!=='string'||(s.pattern&&!new RegExp(s.pattern).test(v)))throw fail(`${s.key} has an invalid format`);}
}
// META-PROFILE-BUG R1: what a save writes = the raw {...budget, policy} with ONLY the changed keys set (value as validated in `updated`,
// skipped when it equals the value in force): defaults are never written out over the project's own values.
export function onlyChanged(b,changes,updated){const f=withDefaults(b),out={...structuredClone(b),policy:structuredClone(foldSlop(b.policy)??{})};
  for(const k of Object.keys(changes)){const v=getPath(updated,k);if(JSON.stringify(getPath(f,k))===JSON.stringify(v))continue;setPath(out,k,v);}
  return out;}
// Returns the new merged {...budget, policy} object (input untouched); 400 on unknown key, bad value or broken cross-field rule.
// The worker floor: a worker setting this save sets below the floor in force after it is refused (the keys it leaves alone are raised by
// floorChanges, which every save path runs first; a key left below by a caller that did not is raised at launch anyway).
export function applySettings(b,changes,extra={}){const out=applySettingsRaw(b,changes,extra);
  const low=belowFloor(out).filter(r=>Object.hasOwn(changes,r.key));
  if(low.length)throw fail(`${low.map(r=>`${r.key} = ${r.value}`).join(', ')}: below the worker minimum (${floorText(floorOf(out))}) - pick ${low.length>1?'values':'a value'} at or above it, or lower worker_min_model / worker_min_effort first`);
  return out;}
function applySettingsRaw(b,changes,extra={}){const all=settingsFor(extra),pv=extra.providers||[];
  if(changes===null||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length)throw fail('changes must be a non-empty object');
  const out=structuredClone(b);out.policy=merge(POLICY_DEFAULTS,foldSlop(out.policy));
  for(const [k,v] of Object.entries(changes)){const s=all.find(x=>x.key===k);if(!s)throw fail('Unknown setting '+k);check(s,v);setPath(out,k,v);}
  if(out.max_astra>out.max_codex||out.max_sol>out.max_codex)throw fail('Astra and Sol caps must fit inside the Codex total');
  {const sp=sharesProblem(out);if(sp)throw fail(`Capacity: ${sp}`);}
  for(const [k,e] of Object.entries(out.policy.executors)){const ok=allowedClasses(out.policy,e.executor,pv);   // allowed_classes govern the work classes; the summary row is one call without tools (codesummary.mjs)
    if(Object.hasOwn(WORK_CLASSES,k)&&!ok.includes(k))throw fail(`${e.executor} is not allowed to do ${(WORK_CLASSES[k]??k).toLowerCase()} work (its allowed classes: ${ok.join(', ')||'none'}) - pick another executor or widen ${e.executor}'s allowed classes first`);}
  {const rd=String(out.policy.slop?.voice_reader??'default').split(' ')[0];   // the second voice's named reader: a known executor allowed to do review (voice.mjs voiceRoute never routes another)
    if(rd!=='default'){if(![...rankNames(pv,extra),...Object.keys(BUILTIN)].includes(rd))throw fail(`policy.slop.voice_reader: ${rd} is not an executor of this project`);
      const ok=allowedClasses(out.policy,rd,pv);if(!ok.includes('review'))throw fail(`policy.slop.voice_reader: ${rd} is not allowed to do review work (its allowed classes: ${ok.join(', ')||'none'}) - pick another reader or widen ${rd}'s allowed classes first`);}}
  {const v=out.policy.voice;if(!(v.mood_uneasy<v.mood_angry&&v.mood_angry<v.mood_furious))throw fail(`policy.voice: the mood edges must rise (yellow ${v.mood_uneasy} < orange ${v.mood_angry} < red ${v.mood_furious}, % of the top end)`);}   // RM-b-33: moodBand counts edges reached
  for(const [a,c] of Object.entries(out.policy.context))if(!(c.no_new_step_k<=c.handoff_k&&c.handoff_k<=c.hard_max_k))throw fail(`context.${a}: no-new-step <= hand-off <= hard max`);
  return out;
}
// ---------- the worker floor (floor.mjs) in Settings ----------
const WORKER_MODEL_KEYS=/^(claude_model|policy\.checkin\.merge_model|policy\.executors\.[a-z_]+\.model)$/;
const WORKER_EFFORT_KEYS=/^(claude_effort|policy\.checkin\.merge_effort|policy\.executors\.[a-z_]+\.effort|policy\.critical_effort|policy\.iteration\.escalation_effort)$/;
/** 'model' | 'effort' when setting `key` chooses a worker model / effort the floor binds, else null */
export const workerKind=key=>WORKER_MODEL_KEYS.test(key)?'model':WORKER_EFFORT_KEYS.test(key)?'effort':null;
/** the worker settings of merged view `m` (withDefaults applied) below its floor: [{ key, kind, value, to }] */
export function belowFloor(m){const f=floorOf(m);if(!f)return [];const v=withDefaults(m),out=[],p=v.policy;
  const model=(key,val)=>{if(f.model&&modelBelow(val,f.model))out.push({key,kind:'model',value:val,to:f.model});};
  // an effort counts only where the model is a Claude one (or blank on a Claude-side executor): a codex effort is not Claude's scale
  const effort=(key,val,mod,exr)=>{const claude=mod?!!claudeRank(mod):!exr||CLAUDE_SIDE.has(exr)||!/^codex-|^gpt|^agy$|^gemini-/.test(String(exr));
    if(claude&&f.effort&&effortBelow(val,f.effort))out.push({key,kind:'effort',value:val,to:f.effort});};
  model('claude_model',v.claude_model);effort('claude_effort',v.claude_effort,v.claude_model);
  model('policy.checkin.merge_model',p.checkin.merge_model);effort('policy.checkin.merge_effort',p.checkin.merge_effort,p.checkin.merge_model);
  for(const [k,e] of Object.entries(p.executors).filter(([c])=>Object.hasOwn(WORK_CLASSES,c))){model(`policy.executors.${k}.model`,e.model);effort(`policy.executors.${k}.effort`,e.effort,e.model,e.executor);}
  effort('policy.critical_effort',p.critical_effort);effort('policy.iteration.escalation_effort',p.iteration.escalation_effort);
  return out;}
/** the check-in settings of merged view `m` below CHECKIN_FLOOR (floor.mjs checkinBelow): [{ key, kind, value, to, text }] */
export function checkinBelowFloor(m){const v=withDefaults(m),text=`below ${CHECKIN_FLOOR_TEXT}: a check-in decides and delegates on its own`;
  return checkinBelow({model:v.checkin_model,effort:v.checkin_effort}).map(r=>({key:'checkin_'+r.kind,...r,text}));}
// RM-b-106 S12: the model / effort a list member's check-in runs on - the one rule the tick's walk and Settings read (minor = a minor tick)
export const checkinSeat=(name,B={},minor=false)=>({model:name!=='claude'?BUILTIN[name].model:minor?B.checkin_minor_model??MACHINE_DEFAULTS.checkin_minor_model:B.checkin_model||BUILTIN.claude.model,
  effort:minor?B.checkin_minor_effort||MACHINE_DEFAULTS.checkin_minor_effort:B.checkin_effort||'medium'});
/** Q-b-184 a: each member of Controller executors that could sit for a check-in (checkinBar) on a model nobody judged (floor.mjs
 *  checkinJudged 'none'), in the list's order: [{ executor, model, text }]. A warning (the Settings notice, the review's flag), never a refusal. */
export function checkinNotJudged(m,{scores,executors}={}){const v=withDefaults(m);
  return v.controller_executors.filter(n=>!checkinBar(n,executors?.[n])).map(n=>({executor:n,model:checkinSeat(n,v).model})).filter(s=>checkinJudged(s,scores)==='none')
    .map(s=>({...s,text:`${s.executor} runs a check-in on ${s.model}: not judged (no replay score; the check-in floor ranks Claude models only). The save is not refused; its decisions are marked "not judged" until a replay score exists (norn eval checkin)`}));}
/**
 * The changes of a Settings save with the floor's raises added: every worker setting the save leaves below the floor in force after it
 * (a new or raised floor) is raised to the floor, unless the save sets that key itself (then applySettings refuses it, naming it).
 * -> { changes (the input + the raises), raised: [{ key, from, to }] }
 */
export function floorChanges(b,changes,extra={}){
  let trial;try{trial=applySettingsRaw(b,changes,extra);}catch{return {changes,raised:[]};}   // a bad change: applySettings says why
  const raised=belowFloor(trial).filter(r=>!Object.hasOwn(changes,r.key)).map(r=>({key:r.key,from:r.value,to:r.to}));
  return {changes:{...changes,...Object.fromEntries(raised.map(r=>[r.key,r.to]))},raised};}

const onoff=v=>v?'on':'OFF';
const t1m=r=>` (a [1m] run: ~${r.no_new_step_k}k / ${r.handoff_k}k)`;   // NORN-CTX-1M: an agent file names both tiers (no new step / hand-off)
export function generatedLines(b,extra={}){const f=withDefaults(b),p=f.policy,c=p.context,it=p.iteration,pv=extra.providers||[];
  const narrow=rankNames(pv,extra).map(n=>[n,allowedClasses(p,n,pv)]).filter(([,a])=>a.length!==ALL_CLASSES.length||!ALL_CLASSES.every(x=>a.includes(x)));
  const ranks=` Allowed classes: ${narrow.map(([n,a])=>`${n} ${a.join('+')||'none'}`).join('; ')}${narrow.length?'; others all':'all executors all'}.`;
  const exs=Object.entries(p.executors).map(([k,e])=>`${k} -> ${[e.executor,e.model,e.effort].filter(Boolean).join(' ')}`).join('; ');
  return {
    'context.implementer':`HANDOFF: start NO new step past ~${c.implementer.no_new_step_k}k; at ~${c.implementer.handoff_k}k${t1m(c.implementer_1m)} (even mid-wait) stop at a clean point (work committed), hand off: \`norn done --outcome handoff --handoff-file F\``,
    'context.planner':`HANDOFF (OWNER 2026-10-29): start NO new step (probe, bake, investigation) past ~${c.planner.no_new_step_k}k${t1m(c.planner_1m)}. Past ${c.planner.no_new_step_k}k you MAY run to ~${c.planner.handoff_k}k to FINISH`,
    'context.runner':`- Long runs via run_in_background; read log tails, never whole logs. HANDOFF at ~${c.runner.handoff_k}k${t1m(c.runner_1m)}: clean point, then \`norn done --outcome handoff --handoff-file F\`.`,
    'context.controller':`Controller hand-off: start no new step past ~${c.controller.no_new_step_k}k; hand off at ~${c.controller.handoff_k}k; never past ~${c.controller.hard_max_k}k.`,
    'iteration':`D. Controller: a stage past ~${it.escalation_multiplier}x its round estimate is escalated (first: ${it.escalation_action}${it.escalation_action==='raise effort'?` to ${it.escalation_effort}`:''}; Opus xhigh / Fable) or re-scoped, never left to grind.`,
    'speed_mode':`SPEED MODE switches (dashboard Settings): A ${onoff(p.speed_mode.A)}, B ${onoff(p.speed_mode.B)}, C ${onoff(p.speed_mode.C)}, D ${onoff(p.speed_mode.D)} - an OFF item does not apply.`,
    'executors':`POLICY (dashboard Settings, project policy.executors; wins over the table): ${exs}. Critical lanes [${p.critical_lanes.join(', ')}] at ${p.critical_effort}. Own-account executors on: ${(extra.enabled||[]).join(', ')||'none'}.${ranks}${floorOf(f)?` Worker minimum: ${floorText(floorOf(f))} (lower routes are raised at launch).`:''}`,
    'checkin':`POLICY (generated from the machine budget + project policy on Save): caps ${capText(f.max_claude_workers)} Claude / ${capText(f.max_codex)} Codex (${capText(f.max_astra)} Astra, ${capText(f.max_sol)} Sol)${f.max_agy!=null?` / ${capText(f.max_agy)} Antigravity`:''}, 1 writer per lane; ${isApi(f)?`API billing: no weekly limit, ${usdCap(f)===null?'no daily $ cap':`daily cap $${usdCap(f)}`}`:`weekly guard ${capText(f.weekly_stop_pct)} %`}, desired burn ${f.desired_burn_pct_per_h} %/h (cap ${capText(f.usage_rate_cap_pct_per_h)}); default round estimate ${it.round_estimate_default}, escalate past ${it.escalation_multiplier}x (${it.escalation_action}); a run past ${it.wall_time_multiplier}x its time budget wakes a check-in; critical lanes [${p.critical_lanes.join(', ')}] at ${p.critical_effort}; fallbacks: Claude over guard -> ${p.fallbacks.claude_over_guard}, Codex down -> ${p.fallbacks.codex_down}, Fable unavailable -> ${p.fallbacks.fable_unavailable}; own-account executors on: ${(extra.enabled||[]).join(", ")||"none"}; SPEED MODE A ${onoff(p.speed_mode.A)} B ${onoff(p.speed_mode.B)} C ${onoff(p.speed_mode.C)} D ${onoff(p.speed_mode.D)}.`};
}
const MARK=/<!-- policy:([a-z_.]+) -->\s*$/;
export function rewriteMarked(text,lines){const eol=text.includes('\r\n')?'\r\n':'\n',changed=[],unknown=[];
  const out=text.split(eol).map(l=>{const m=l.match(MARK);if(!m)return l;const g=lines[m[1]];if(g===undefined){unknown.push(m[1]);return l;}
    const n=`${g} <!-- policy:${m[1]} -->`;if(n!==l)changed.push(m[1]);return n;});
  return {text:out.join(eol),changed,unknown};}
/** Executors (not 'auto') allowed to do work class `cls` - for code that picks a helper by class (e.g. a future `norn delegate`). */
export function executorsFor(policy,cls,providers=[],agents){return rankNames(providers,{agents}).filter(n=>allowedClasses(policy,n,providers).includes(cls));}
