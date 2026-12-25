// lane-state guard (S2a, grown in S2b, S3a and S3b): engine/lib/lanestate.mjs is the ONE answer to "what is this lane doing, why, who moves it next". The older
// readers it replaced (lanes.mjs lanesView / landState, laneout.mjs laneNext / laneNow, closure.mjs laneSays, the dashboard's own
// derivations) were deleted with no alias and no fallback; this reads the engine sources as text (no import of them, so a module that
// does not load still gets checked) and fails when a dead name is defined, exported or imported again. Each name is dead only where the
// table says: records.mjs exports another holdOf, dlvmerge.mjs another landedOf, landing.mjs and lanestate.mjs keep private LAND_WORDS /
// RULING, closure.mjs unclosedWork a local lastRun, pages/runs.mjs and activity.mjs their own nowLine.
// S2b: the row's fact cells (its work mark and words, its progress line, the PR track, the card's last and next) are printed from the
// state's facts, so the readers that fed them are dead too: lanes.mjs prStep and the row's `before`, progress.mjs laneSteps, the page's
// laneWork and its reads of the row fields closure / dlv / before / path / card and of a run's own progress line, the server's steps
// and lane closure per row, purpose.mjs laneOutput's landing word. lanenew.mjs keeps its own laneSteps (the steps that make a lane),
// pages/runs.mjs the closure cell of a run.
// S3a: the tick, the digest's lane rows, the archive guard and tickPaths' dropped check act on the state, so the second answers to "may
// this lane be archived" are dead: lifecycle.mjs laneRules with its hooks and words, closure.mjs laneClosure / awayClosure and their
// fields, the guard's and tickPaths' own asks of dlvmerge.mjs. lanePathsFile, laneRulesFile and laneBranchNames moved to lanestate.mjs:
// no module imports them from lifecycle.mjs.
// S3b: the claim release (tick.mjs freeWhy), the controller's to-do (mcp.mjs controllerTodo) and the CLI's list of another home's
// landed lanes read the state too, so the records' own "is this lane shipped" is dead in every engine file, comments included:
// dlvmerge.mjs laneShipped / laneDropped, lifecycle.mjs laneHooks / laneShippedIn / othersShipped / laneAsksOwner. tick.mjs reads
// lane-paths.json no more (its newest-run guard cited the path's run).
// S4a: a run's own facts stay its own. The pace counts the run and the runs it resumes (progress.mjs sessionsOf), so the lane + stage
// rule and its STANDING kinds are dead; the Runs page's time is the run's own start to now, so the divider where a resumed session
// began (pages/runs.mjs cutsOf, ageBar's cuts, the css class ab-cut) is dead; a run chain bead says link / of / round, so its `cont`
// field is dead (the css class `cont` that joins a bead stays: the page sets it from link and of). The css files are read too.
// S4b (RM-a-134): a stop says its intent, so the lane line can say what is meant by it. Every engine line that writes a run's kill,
// withdraw, pause or lost carries `intent` - but the sweep's lost, which carries a `cause`: a death it found is nobody's stop. The
// free-text-only stop is dead with its filler "no reason given: <by> ran norn stop RUN-n".
// S5: the dashboard's other surfaces read the lane's row, so their own answers are dead: /api/overview's made-up line "Running" on a
// row, the strip's count of the lane records that say parked and its own list of the lanes that run (lanesRunning), a lane's state
// worked out beside the kept rows (laneSnap in any dash file, a laneState call in the server). And a run stopped from outside says
// its stop's intent on its Runs row: a node's stop is never the bare end event alone (stop: stopOf(...)), its chip never "killed".
// S6 (CHECK-C3 section 6): every reader gets the PR rows from one builder (deliverables.mjs prRows), so the server's own rule for them
// (its rows from the deliverables child's view) is dead, and so is a delivery fact stamped with the time the rows were rebuilt
// (dlv_rows.at) and the second "not read" phrase. The Lanes row's landing chip said a merge was queued or running beside the state line
// that says it: laneKind, laneType's `now` and the css class lane-kind are dead (no alias: the type chip stays the type).
// Every row reads the text of every engine/lib, bin and dash file (FILES, built once), so an edit anywhere can turn one red: every
// pick takes this file (RM-b-73, beside tests/repo-greps.test.mjs).
// reads: **
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..'), ENGINE = path.join(ROOT, 'engine');
const rel = f => path.relative(ROOT, f).replace(/\\/g, '/');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.(?:mjs|css)$/.test(e.name) ? [path.join(d, e.name)] : []));
const FILES = ['lib', 'bin', 'dash'].flatMap(d => walk(path.join(ENGINE, d))).map(f => ({ file: rel(f), abs: f, src: fs.readFileSync(f, 'utf8') }));
const src = f => FILES.find(x => x.file === f)?.src ?? assert.fail(`${f} is gone: move its row of the table`);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// [module, dead names]: a string name may not be defined (function / const / let / var, exported or not) in the module, nor imported
// from it by any engine file; a RegExp may not match the module's text (a module ending in / = every file under it)
const DEAD = [
  ['engine/lib/lanes.mjs', ['lanesView', 'landState', 'LAND_WORDS', 'boardOf', 'STOPPED_DAYS', 'runText', 'prStep', /\bbefore:/, /\bisLanded\b/, /\bcont\s*:/]],
  ['engine/lib/laneout.mjs', ['laneNext', 'laneNow', 'NEXT_STATES', 'lastRun']],
  ['engine/lib/closure.mjs', ['laneSays', 'saysLine', 'holdOf', 'landedOf', 'landedWords', 'WHO', 'SLOT_CODES', 'RULING', 'linksLane', 'ROAD_DONE', 'laneClosure', 'awayClosure', /\bnothing_lost\b/, /\bonly_review\b/, /\bcell_state\b/]],
  ['engine/lib/lifecycle.mjs', ['laneRules', 'closureHook', 'closureCtxOf', 'pathWords', 'OFF_MAIN_H', 'lanePathsFile', 'laneRulesFile', 'laneBranchNames']],
  // the archive guard and tickPaths' dropped check ask lanestate.mjs (archiveHeld, workByRecords), the digest's rows are lanesToActOn's
  ['engine/lib/records.mjs', [/\blaneShipped\b/, /\blaneDropped\b/, /\bisAncestor\b/]],
  ['engine/lib/lanepaths.mjs', [/\blaneShipped\b/, /\blaneDropped\b/]],
  ['engine/lib/digest.mjs', ['offMain', /\blaneRules\b/]],
  ['engine/', [/\b(?:laneHooks|laneAsksOwner|laneShippedIn|othersShipped|laneShipped|laneDropped)\b/]],
  ['engine/lib/tick.mjs', [/\blanePathsFile\b/, /lane-paths\.json/]],
  ['engine/lib/progress.mjs', ['laneSteps', 'STANDING']],
  // S4a: the bead's field `cont` (lanes.mjs above: never written; here: never read - the page's class string ' cont' is no field)
  ['engine/dash/pages/', [/\.cont\b/]],
  ['engine/dash/pages/runs.mjs', ['cutsOf', /'bad',\s*'killed'/]],   // S5: a stop from outside reads "stopped" with its intent
  ['engine/dash/widgets.mjs', [/\bcuts\b/]],
  ['engine/lib/purpose.mjs', [/no PR yet/]],   // laneOutput says the kind and the link, never where the work is
  ['engine/dash/server.mjs', ['saysOf', 'saysCtx', 'laneReadyOf', 'withNow', 'shippedOf', 'openPrs', /\bfunction\s+lanes\s*\(/, 'stepsOf', 'stepsMemo', 'closOf', 'closMemo', /\blaneClosure\b/, /\bl\.steps\b/,
    // S5: the Overview's row, the strip's counts, /api/lane and a run node's stop (stopSaid: the intent of runchain.mjs stopOf's event)
    /\bline:\s*'Running'/, /kind === 'lane' && \w+\.state === 'parked'/, 'lanesRunning', /\blaneState\(/, /\bstop: stopOf\(/,
    // S6: the server's own PR rows (deliverables.mjs prRows builds them for every reader)
    /dl\.val\.rows\.filter\(r => r\.pr\)/]],
  // the pause view keeps its own `says` (a pause mode's words): only a lane row's is dead. S5: no dash file builds a lane's snap. S6: the landing chip's class
  ['engine/dash/', [/\b(?:l|lane|row)\.says\b/, /\blane_ready\b/, /\bab-cut\b/, /\blaneSnap\b/, /\blane-kind\b/]],
  ['engine/dash/pages/lanes.mjs', ['nowLine', 'nextLine', /\bsays\.line\b/, /\bsays\.archive\b/, 'laneWork', 'AT_RISK', /\bl\.(?:closure|dlv|before|path|card)\b/, /\blast_step\b/, /\bd\.last\b/, /\bg\??\.line\b/, /\bclosureCell\b/, 'laneKind', /\blane_type\??\.now\b/]],
  ['engine/dash/cells.mjs', ['landChip', 'LAND_CHIP', /no stage finished yet/]],
  // S6: a delivery fact is as old as GitHub's answer, never the rows' rebuild; an unanswered PR has one phrase, "not read"
  ['engine/lib/lanestate.mjs', [/\bdlv_rows\??\.at\b/, /no answer from GitHub for it yet/]],
];
const defines = (text, name) => new RegExp(`(?:^|[\\s;(])(?:export\\s+)?(?:async\\s+)?(?:function\\s*\\*?\\s*|const\\s+|let\\s+|var\\s+)${esc(name)}\\b`, 'm').test(text)
  || new RegExp(`\\bexport\\s*\\{[^}]*\\b${esc(name)}\\b[^}]*\\}`).test(text);
// the names a file imports from the module (import { a, b as c } from '<a path that resolves to it>')
const importsFrom = (x, mod) => [...x.src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)]
  .filter(m => m[2].startsWith('.') && rel(path.resolve(path.dirname(x.abs), m[2])) === mod).flatMap(m => m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean));

for (const [mod, dead] of DEAD) {
  test(`lane-state guard: no dead name lives again in ${mod}`, () => {
    const files = mod.endsWith('/') ? FILES.filter(x => x.file.startsWith(mod)) : [{ file: mod, src: src(mod) }];
    const bad = [];
    for (const d of dead) {
      if (d instanceof RegExp) { for (const x of files) if (d.test(x.src)) bad.push(`${x.file} matches ${d}`); continue; }
      if (defines(files[0].src, d)) bad.push(`${mod} defines ${d}`);
      for (const x of FILES) if (importsFrom(x, mod).includes(d)) bad.push(`${x.file} imports ${d} from ${mod}`);
    }
    assert.deepEqual(bad, [], 'a lane state is lanestate.mjs laneState / lanesState / stateLine: read it, never a second copy');
  });
}

// S6: what a lane does now is its state line's alone - laneType answers its type and the signal for it, nothing about a merge in flight
test('lane-state guard: laneType\'s answer has no now, also for a lane whose merge is queued', async () => {
  const { laneType } = await import('../engine/lib/purpose.mjs');
  const run = (id, state, stage) => ({ id, kind: 'run', state, created: '2026-12-03T10:00:00Z', updated: '2026-12-03T10:00:00Z', data: { lane: 'x', stage }, history: [{ ev: 'start', ts: '2026-12-03T10:00:00Z', data: { lane: 'x', stage } }] });
  assert.deepEqual(Object.keys(laneType('x', { items: { 'RUN-1': run('RUN-1', 'exited', 'S1'), 'RUN-2': run('RUN-2', 'queued', 'MERGE') } })).sort(), ['signal', 'type']);
});

// the lane* exports of engine/lib besides lanestate.mjs, as they stand after S3b: each answers something else (a lane's id or name,
// its paths, its temp folder, its runs, its asks, its rules, its pins). A new lane* export that answers "what state is this lane in" belongs in
// lanestate.mjs, not here; one that answers something else is added to this list.
const LANE_EXPORTS = {
  'adopt.mjs': ['laneNameOf'], 'checkins.mjs': ['laneLevel'], 'cleanwt.mjs': ['laneTempRows'], 'collide.mjs': ['laneAlive'], 'crew.mjs': ['lanePins', 'lanePinsAsync'],
  'intents.mjs': ['laneItems'], 'landing.mjs': ['laneHolds'], 'laneindex.mjs': ['laneIndex'],
  'lanenew.mjs': ['laneBranch', 'laneBranchPrefix', 'lanePaths', 'laneSteps'], 'laneout.mjs': ['laneAsks', 'lanePlan', 'lanePrs', 'laneRuns'], 'lanes.mjs': ['laneRows'],
  'launchargs.mjs': ['laneNames'], 'lifecycle.mjs': ['lanePolicy', 'lanesProbe', 'lanesToActOn'],
  'overlap.mjs': ['laneConflicts'], 'policy.mjs': ['laneMatch'], 'progress.mjs': ['laneStages'], 'purpose.mjs': ['laneBriefFiles', 'laneDriver', 'laneOutput', 'laneType'],
  'records.mjs': ['laneAddrIn', 'laneHere', 'laneId', 'laneIdIn', 'laneName', 'laneNameIn'], 'roadmap.mjs': ['laneFit'], 'runs.mjs': ['laneWriter'],
  'savings.mjs': ['laneLine'], 'scratch.mjs': ['lanesHome', 'lanesTemp'],
};
test('lane-state guard: no engine/lib module but lanestate.mjs grows a new lane* export', () => {
  const extra = [];
  for (const x of FILES.filter(f => f.file.startsWith('engine/lib/') && f.file !== 'engine/lib/lanestate.mjs')) {
    const mine = LANE_EXPORTS[x.file.slice('engine/lib/'.length)] ?? [];
    for (const m of x.src.matchAll(/^export\s+(?:async\s+)?(?:function\s*\*?\s*|const\s+|let\s+)(lane\w*)/gm)) if (!mine.includes(m[1])) extra.push(`${x.file}: ${m[1]}`);
  }
  assert.deepEqual(extra, [], 'a lane* export that says what state a lane is in belongs in lanestate.mjs; any other goes in LANE_EXPORTS');
});

// S4b: the writers of an event that stops a run, found by the event they write (a question's withdraw is another record). A new one
// with no intent would read "stopped by x: why (no intent recorded)" on its lane from its first day
test('lane-state guard: every engine write of a run\'s kill, withdraw, pause or lost carries its intent; the sweep\'s lost carries a cause instead', () => {
  const STOP = /ev: '(?:kill|pause|lost)'|kind: 'run', ev: 'withdraw'/, writes = FILES.flatMap(x => x.src.split('\n').map((l, i) => ({ file: x.file, at: `${x.file}:${i + 1}`, l })).filter(w => STOP.test(w.l)));
  const bare = writes.filter(w => !/\bintent\b/.test(w.l)), sweep = bare.filter(w => /\bcause\b/.test(w.l));
  assert.deepEqual(bare.filter(w => !sweep.includes(w)).map(w => w.at), [], 'a stop says what is meant by it: give the write one of stopintent.mjs STOP_INTENTS (stopIntent checks it)');
  assert.deepEqual(sweep.map(w => w.file), ['engine/lib/lost.mjs'], 'one write has no intent: the lost of a death the sweep found (lost.mjs sweepLost)');
  for (const m of ['engine/lib/fill.mjs', 'engine/lib/requeue.mjs', 'engine/lib/stop.mjs', 'engine/lib/pause.mjs', 'engine/lib/tick.mjs', 'engine/lib/landing.mjs', 'engine/lib/lifecycle.mjs']) assert.ok(writes.some(w => w.file === m && /\bintent\b/.test(w.l)), `the pattern still finds the write in ${m}`);
  assert.deepEqual(FILES.filter(x => /no reason given:/.test(x.src)).map(x => x.file), [], 'the stop with no intent is refused, never filled in');
});
