// reads-headers S1 (DEC-a-803): a test that starts the CLI or the dashboard server imports nothing of what that process runs, so it
// declares the code it drives with a `// reads:` header (engine/lib/cisuite.mjs readsOf), or no pick sees a change of it (PR #332).
// The guard: (a) every header glob matches a tracked file, (b) no header names a hub (one hub would put every such test into every
// worker pick), (c) every process-starting test has a header, reaches the entry it starts through its own imports, or is on UNDECIDED
// with its reason, (d) UNDECIDED only shrinks: no entry names a file that now has a header or is gone, (e) every `// loads:` glob of a
// module (a folder loader, PLAN-W9 3.2) matches a tracked file, (f) every `// lists:` glob matches a tracked file, (g) a test whose code
// lists a repo folder has a `// lists:` or `// reads:` header that covers it, or is on LISTS_UNDECLARED with its reason (pick-lists S1).
// Pure: reads the tracked files.
// reads: tests/*.test.mjs, tests/e2e/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readsOf, loadsOf, listsOf, importsOf } from '../engine/lib/cisuite.mjs';
import { globToRe } from '../engine/lib/dlvgit.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tracked = execFileSync('git', ['-C', REPO, 'ls-files'], { encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean);
const read = f => { try { return fs.readFileSync(path.join(REPO, f), 'utf8'); } catch { return null; } };
const tests = tracked.filter(f => /^tests\/.*\.test\.mjs$/.test(f));
// rule 4 of DEC-a-803: files most lanes change; a header naming one makes its test a close pick of nearly every run
const HUBS = ['engine/bin/norn.mjs', 'engine/dash/server.mjs', 'engine/lib/runs.mjs', 'engine/lib/records.mjs', 'engine/lib/policy.mjs', 'engine/lib/paths.mjs',
  'engine/lib/tick.mjs'];
const hubGlob = g => g === 'engine/lib/**' || g.startsWith('tests/helpers/') || HUBS.some(h => globToRe(g).test(h));
// the whole-tree checks (every tracked file is what they read: a literal-path lint, the clone layout, the content greps) are picked by every change by design
const WHOLE_TREE = new Set(['tests/lint.test.mjs', 'tests/layout.test.mjs', 'tests/repo-greps.test.mjs']);
// a glob of a file the test asserts stays absent: it matches nothing on purpose, and picks the test the day the file is added
const ABSENT = new Set(['tests/slop-pr.test.mjs: .github/workflows/slop.yml']);
const ENTRIES = ['engine/bin/norn.mjs', 'engine/dash/server.mjs'];
// a heuristic (state/norn/notes/pr-pick/cli-tests.mjs): the file names an entry and something that starts a process
const SPAWNS = /spawn|execFile|fork\(|exec\(|startServer|helpers\/(cli|dash-fixture|norn)/;
const mods = new Map(), imps = f => { if (!mods.has(f)) { const x = read(f); mods.set(f, x == null ? [] : importsOf(f, x, () => tracked)); } return mods.get(f); };
const reach = t => { const seen = new Set(), todo = imps(t).slice(); while (todo.length) { const f = todo.pop(); if (!seen.has(f)) { seen.add(f); todo.push(...imps(f)); } } return seen; };

// the process-starting tests with no header: "reached by stem / graph" = another pick rule sees what its commands run (the stem rule or
// its own imports) once the hubs are left out; the rest say why no header was written. The list only shrinks (d).
const UNDECIDED = new Map([
  ['tests/launch-args.test.mjs', 'held by a/settings-models at the sweep'],
  ['tests/adopt-dash.test.mjs', 'reached by stem / graph: setup, project new, the /api/adopt routes (server.mjs, dash/adopt.mjs, adopt.mjs imported)'],
  ['tests/adopt-read.test.mjs', 'reached by stem / graph: adopt draft, road show (adopt.mjs stem, roadmap.mjs imported)'],
  ['tests/adopt.test.mjs', 'reached by stem / graph: adopt, road import (adopt.mjs stem, roadmap.mjs imported)'],
  ['tests/ask.test.mjs', 'reached by stem / graph: ask (ask.mjs stem)'],
  ['tests/autonomy.test.mjs', 'reached by stem / graph: run, stop, requeue, runs landed, plan (runs.mjs hub; after.mjs, plan.mjs imported)'],
  ['tests/billing.test.mjs', 'reached by stem / graph: billing (billing.mjs stem)'],
  ['tests/chat.test.mjs', 'reached by stem / graph: no CLI start: the chat routes in process (chat.mjs stem)'],
  ['tests/closure-cli.test.mjs', 'reached by stem / graph: runs, branches --refresh/drop (closure.mjs stem, branches.mjs reached)'],
  ['tests/codeindex.test.mjs', 'reached by stem / graph: code history (codecli.mjs imported)'],
  ['tests/collide-door.test.mjs', 'reached by stem / graph: collide allow, merge-brief, run (collide.mjs stem, mergebrief.mjs reached)'],
  ['tests/collide-fold.test.mjs', 'reached by stem / graph: collide fold (collide.mjs stem)'],
  ['tests/collide-outcome.test.mjs', 'reached by stem / graph: collide replay/report (collide.mjs stem)'],
  ['tests/collide-plan.test.mjs', 'reached by stem / graph: collide plan (collide.mjs stem)'],
  ['tests/collide-records.test.mjs', 'reached by stem / graph: collide (collide.mjs stem)'],
  ['tests/collide-remedy.test.mjs', 'reached by stem / graph: collide ask/part (collide.mjs stem)'],
  ['tests/collide-stale.test.mjs', 'reached by stem / graph: collide undo (collide.mjs stem)'],
  ['tests/crew.test.mjs', 'reached by stem / graph: crew (crew.mjs stem)'],
  ['tests/critique.test.mjs', 'reached by stem / graph: critique, run (critique.mjs stem)'],
  ['tests/ctx-enforce.test.mjs', 'reached by stem / graph: mail check --inject (mail.mjs, ctxlimit.mjs imported)'],
  ['tests/dag.test.mjs', 'reached by stem / graph: ready, run (after.mjs imported; runs.mjs hub)'],
  ['tests/dash-live.test.mjs', 'reached by stem / graph: dash, dash restart, doctors dashboard row (dashlive.mjs imported)'],
  ['tests/declinks.test.mjs', 'reached by stem / graph: code why/links, rec add (declinks.mjs stem, codecli.mjs imported)'],
  ['tests/delegate.test.mjs', 'reached by stem / graph: delegate ask/start/wait (delegate.mjs stem)'],
  ['tests/dod.test.mjs', 'reached by stem / graph: run --wait with the DoD gate (dod.mjs stem)'],
  ['tests/done-checklist.test.mjs', 'reached by stem / graph: done (progress.mjs imported, result.mjs reached; the slop part skips without a worktree)'],
  ['tests/dupdirs.test.mjs', 'reached by stem / graph: rec add directive (dupdirs.mjs stem)'],
  ['tests/e2e/loop.test.mjs', 'reached by stem / graph: run, done, merge-brief (deliverables.mjs imported, mergebrief.mjs and result.mjs reached; runs.mjs hub)'],
  ['tests/eval-checkin.test.mjs', 'reached by stem / graph: eval checkin (eval/cli.mjs imported)'],
  ['tests/executors.test.mjs', 'reached by stem / graph: run, delegate (executors.mjs stem)'],
  ['tests/gen.test.mjs', 'reached by stem / graph: gen --check, setup (setup.mjs imported)'],
  ['tests/harness.test.mjs', 'reached by stem / graph: harness install, mcp (harness.mjs stem)'],
  ['tests/instructions-age.test.mjs', 'reached by stem / graph: instructions confirm/suggest (instructions.mjs stem)'],
  ['tests/leader.test.mjs', 'reached by stem / graph: tick leader (tick.mjs hub; mergeq.mjs, mergeland.mjs imported)'],
  ['tests/ledger.test.mjs', 'reached by stem / graph: ledger status/log/restore (ledger.mjs stem)'],
  ['tests/look.test.mjs', 'reached by stem / graph: done --look, road edit/verdict (look.mjs stem; result.mjs, roadmap.mjs imported)'],
  ['tests/mail-homes.test.mjs', 'reached by stem / graph: mail list/check (mail.mjs stem)'],
  ['tests/merge-first.test.mjs', 'reached by stem / graph: requeue (runs.mjs hub; after.mjs imported)'],
  ['tests/merge-marker.test.mjs', 'reached by stem / graph: run, done (mergebrief.mjs imported; runs.mjs hub)'],
  ['tests/migrate.test.mjs', 'reached by stem / graph: migrate (migrate.mjs stem)'],
  ['tests/monorepo.test.mjs', 'reached by stem / graph: setup, project new --subdir (monorepo.mjs stem)'],
  ['tests/norn-golive.test.mjs', 'reached by stem / graph: tick, digest (tick.mjs hub; gate.mjs, watch.mjs imported)'],
  ['tests/norn-project.test.mjs', 'reached by stem / graph: status, tick, merge-brief (status.mjs, mergebrief.mjs imported; tick.mjs hub)'],
  ['tests/notify-batch.test.mjs', 'reached by stem / graph: notify --flush (notify.mjs stem)'],
  ['tests/notify-setup.test.mjs', 'reached by stem / graph: setup --notify (notify.mjs stem)'],
  ['tests/notify.test.mjs', 'reached by stem / graph: notify (notify.mjs stem)'],
  ['tests/ootb-r2.test.mjs', 'reached by stem / graph: setup, project new, init, road, rec, the strip and Inbox routes (server.mjs imported reaches setup.mjs, adopt.mjs, roadmap.mjs)'],
  ['tests/ootb.test.mjs', 'reached by stem / graph: help, setup, doctor, dash, status, rec (setup.mjs, status.mjs imported; usage lines in norn.mjs, a hub)'],
  ['tests/overlap.test.mjs', 'reached by stem / graph: overlap (overlap.mjs stem)'],
  ['tests/pause.test.mjs', 'reached by stem / graph: pause, resume (pause.mjs stem)'],
  ['tests/plan.test.mjs', 'reached by stem / graph: plan (plan.mjs stem)'],
  ['tests/probe.test.mjs', 'reached by stem / graph: doctor --probe (probe.mjs stem)'],
  ['tests/project-new.test.mjs', 'reached by stem / graph: setup, project new (server.mjs and profiles.mjs imported, setup.mjs reached)'],
  ['tests/project-remove.test.mjs', 'reached by stem / graph: project list/remove, sched (setup.mjs, sched/index.mjs imported)'],
  ['tests/proposals.test.mjs', 'reached by stem / graph: proposal (proposals.mjs stem)'],
  ['tests/q-reconcile.test.mjs', 'reached by stem / graph: rec add decision --answers (qreconcile.mjs imported)'],
  ['tests/queue-after.test.mjs', 'reached by stem / graph: run --after (after.mjs imported; runs.mjs hub)'],
  ['tests/queue-spec.test.mjs', 'reached by stem / graph: run --queue (runs.mjs hub)'],
  ['tests/queue.test.mjs', 'reached by stem / graph: run --queue, done, stop, status (runs.mjs hub; status.mjs reached)'],
  ['tests/rec-paths.test.mjs', 'reached by stem / graph: rec add decision/directive (declinks.mjs imported)'],
  ['tests/reconcile.test.mjs', 'reached by stem / graph: sync reconcile (reconcile.mjs stem)'],
  ['tests/remote.test.mjs', 'reached by stem / graph: remote (remote.mjs stem)'],
  ['tests/roadmap-edit.test.mjs', 'reached by stem / graph: rec, run (roadmap.mjs stem)'],
  ['tests/roadmap-fresh.test.mjs', 'reached by stem / graph: run (roadmap.mjs stem)'],
  ['tests/roadmap-links.test.mjs', 'reached by stem / graph: road add (roadmap.mjs stem)'],
  ['tests/roadmap.test.mjs', 'reached by stem / graph: road (roadmap.mjs stem)'],
  ['tests/run-result.test.mjs', 'reached by stem / graph: run, done (result.mjs imported; runs.mjs hub)'],
  ['tests/runs.test.mjs', 'reached by stem / graph: run, stop, done, hook session (runs.mjs stem, a hub)'],
  ['tests/scope.test.mjs', 'reached by stem / graph: scope check (scope.mjs stem)'],
  ['tests/setup-keeps-keys.test.mjs', 'reached by stem / graph: setup, project add/remove (setup.mjs stem)'],
  ['tests/setup.test.mjs', 'reached by stem / graph: setup, doctor, project (setup.mjs stem)'],
  ['tests/shot.test.mjs', 'reached by stem / graph: shot (shot.mjs stem)'],
  ['tests/slop-fix.test.mjs', 'reached by stem / graph: slop fix (slop/** imported)'],
  ['tests/slop-gate.test.mjs', 'reached by stem / graph: slop check, merge-brief (slop/**, mergebrief.mjs reached)'],
  ['tests/slop-lint.test.mjs', 'reached by stem / graph: slop check (slop/** imported)'],
  ['tests/slop-meter.test.mjs', 'reached by stem / graph: the Slop page routes in process (slop/meter.mjs, pages/slop.mjs imported)'],
  ['tests/slop-off.test.mjs', 'reached by stem / graph: slop check, merge-brief, the guard route (slop/** reached)'],
  ['tests/slop-secrets.test.mjs', 'reached by stem / graph: slop check --ci (slop/** imported)'],
  ['tests/slop.test.mjs', 'reached by stem / graph: slop check, rec add waiver, merge-brief (slop/** imported)'],
  ['tests/speed.test.mjs', 'reached by stem / graph: speed, dash (speed.mjs stem)'],
  ['tests/status.test.mjs', 'reached by stem / graph: status, tick (status.mjs stem)'],
  ['tests/stuck.test.mjs', 'reached by stem / graph: run, done (stuck.mjs stem)'],
  ['tests/supervisor.test.mjs', 'reached by stem / graph: hook, the supervisors run end (runs.mjs hub; jobguard.mjs, gate.mjs imported)'],
  ['tests/sync.test.mjs', 'reached by stem / graph: sync publish/fetch/status (sync.mjs stem)'],
  ['tests/syncloop.test.mjs', 'reached by stem / graph: sync watch/ring (sync.mjs imported)'],
  ['tests/testindex.test.mjs', 'reached by stem / graph: tests index (testindex.mjs stem, testscli.mjs imported)'],
  ['tests/testtimes.test.mjs', 'reached by stem / graph: tests times (testtimes.mjs stem, testscli.mjs imported)'],
  ['tests/tokencheck.test.mjs', 'reached by stem / graph: tokens check (tokencheck.mjs stem)'],
  ['tests/wait-helper.test.mjs', 'reached by stem / graph: run --wait (runs.mjs hub; procs.mjs imported)'],
]);

test('every `// reads:` glob of a test file matches a tracked file (no dead glob)', () => {
  const dead = tests.flatMap(t => readsOf(read(t)).filter(g => !tracked.some(f => globToRe(g).test(f))).map(g => `${t}: ${g}`)).filter(d => !ABSENT.has(d));
  assert.deepEqual(dead, []);
});

// W9A (PLAN-W9 3.2): a loader's `// loads:` glob that matches nothing makes its folder's modules invisible to every pick and key, silently
const deadLoads = (mods, rd) => mods.flatMap(m => loadsOf(rd(m)).filter(g => !tracked.some(f => globToRe(g).test(f))).map(g => `${m}: ${g}`));
test('every `// loads:` glob of a module matches a tracked file (no dead glob); the fixtures\' globs are relative to their own folder', () => {
  assert.deepEqual(deadLoads(tracked.filter(f => /\.[cm]?js$/.test(f) && !f.startsWith('tests/fixtures/')), read), []);
  const fake = { 'engine/x.mjs': '// loads: engine/nowhere/*.mjs\n', 'engine/y.mjs': '// loads: engine/lib/cisuite.mjs\n' };
  assert.deepEqual(deadLoads(Object.keys(fake), f => fake[f]), ['engine/x.mjs: engine/nowhere/*.mjs'], 'the check sees a dead glob');
});

test('no `// reads:` header names a hub (DEC-a-803 rule 4)', () => {
  assert.deepEqual(tests.filter(t => !WHOLE_TREE.has(t)).flatMap(t => readsOf(read(t)).filter(hubGlob).map(g => `${t}: ${g}`)), []);
  for (const g of ['engine/bin/norn.mjs', 'engine/lib/**', 'tests/helpers/**', 'engine/lib/*.mjs', 'engine/dash/*.mjs']) assert.ok(hubGlob(g), g);
  for (const g of ['engine/lib/slop/**', 'engine/lib/mail.mjs', 'SETUP.md']) assert.ok(!hubGlob(g), g);
});

test('every test that starts the CLI or the dashboard server has a header, reaches the entry through its imports, or is UNDECIDED', () => {
  const bare = [];
  for (const t of tests) {
    const x = read(t), ents = ENTRIES.filter(e => x.includes(path.basename(e)));
    if (!ents.length || !SPAWNS.test(x) || readsOf(x).length || UNDECIDED.has(t)) continue;
    const r = reach(t);
    if (!ents.every(e => r.has(e))) bare.push(t);
  }
  assert.deepEqual(bare, [], 'give each a `// reads:` header naming the engine code its commands drive, or list it with its reason');
});

test('UNDECIDED only shrinks: no entry names a file that has a header or is gone, and each says why', () => {
  for (const [t, why] of UNDECIDED) {
    const x = read(t);
    assert.ok(x != null && tests.includes(t), `${t} is gone: drop it from UNDECIDED`);
    assert.deepEqual(readsOf(x), [], `${t} has a header now: drop it from UNDECIDED`);
    assert.ok(why.trim(), `${t}: a reason`);
  }
});

// pick-lists S1 (RM-b-73): a test that checks a listing of a repo folder turns red when a file is added there, and no import or `// reads:`
// header of an unrelated file says so (PRs #748, #756: tests/codemapgraph.test.mjs). listedDirs finds such listings in a test's code, by
// shape: a readdirSync( or `ls-files` call (or a call of a local walker that runs readdirSync) on a path built from import.meta or from a
// const built from it, resolved through its string literals to a repo-relative folder ('' = the whole repo). A listing of tests/fixtures
// is left out: the fixture rule picks its test (cisuite.mjs).
const STR = /'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`$\\\n]*)`/g, lits = s => [...s.matchAll(STR)].map(m => m[1] ?? m[2] ?? m[3]);
const exprAt = (s, i, stop) => { let d = 0; for (let j = i; j < s.length; j++) { if ('([{'.includes(s[j])) d++; else if (')]}'.includes(s[j]) && --d < 0) return s.slice(i, j); else if (!d && stop && ',;'.includes(s[j])) return s.slice(i, j); } return s.slice(i); };
const walkTo = (from, parts) => { const p = from ? from.split('/') : []; for (const x of parts.flatMap(s => s.split('/'))) { if (x === '..') p.pop(); else if (x && x !== '.') p.push(x); } return p.join('/'); };
// the repo-path names a test takes from a helper (tests/helpers/dash-fixture.mjs ENGINE, codeuse-fixture.mjs REPO)
const HELPER_ROOTS = { ENGINE: 'engine', REPO: '' };
function listedDirs(text) {
  const src = String(text), roots = new Map(), out = new Set(), walkers = new Set();
  for (const m of src.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'\.\/helpers\/[^']+'/gm)) for (const n of m[1].split(',').map(x => x.trim())) if (n in HELPER_ROOTS) roots.set(n, HELPER_ROOTS[n]);
  const rootOf = e => {
    if (!/^\s*(?:path\.(?:join|resolve|dirname)\(|new URL\(|fileURLToPath\(|import\.meta\.(?:dirname|url)\s*$|[A-Za-z_]\w*\s*$)/.test(e)) return null;
    const id = [...e.matchAll(/import\.meta\.(?:dirname|url)|\b[A-Za-z_]\w*\b/g)].map(m => m[0]).find(x => x.startsWith('import.meta') || roots.has(x));
    if (!id) return null;
    const base = id.startsWith('import.meta') ? 'tests' : new RegExp(String.raw`path\.dirname\(\s*${id}\s*\)`).test(e) ? walkTo(roots.get(id), ['..']) : roots.get(id);
    return walkTo(base, lits(e).filter(x => !/[\s:*]/.test(x)));
  };
  for (let k = 0; k < 3; k++) for (const m of src.matchAll(/\b(?:const|let)\s+|,\s*(?=[A-Za-z_]\w*\s*=[^=>])/g)) {
    const rest = src.slice(m.index + m[0].length), d = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(rest);
    if (!d || roots.has(d[1]) || /^\s*(?:\([^)]*\)|\w+)\s*=>/.test(rest.slice(d[0].length))) continue;
    const r = rootOf(exprAt(rest, d[0].length, true));
    if (r != null) roots.set(d[1], r);
  }
  for (const m of src.matchAll(/readdirSync\s*\(/g)) {
    const r = rootOf(exprAt(src, m.index + m[0].length).split(/,\s*\{/)[0]);
    if (r != null) { out.add(r); continue; }
    const w = /(?:function\s+|\b)([A-Za-z_]\w*)\s*(?:=\s*(?:\([^)]*\)|\w+)\s*=>|\()/.exec(src.slice(src.lastIndexOf('\n', m.index) + 1, m.index));
    if (w && !['for', 'if', 'filter', 'map', 'flatMap', 'join', 'existsSync'].includes(w[1])) walkers.add(w[1]);
  }
  for (const w of walkers) for (const m of src.matchAll(new RegExp(String.raw`\b${w}\(`, 'g'))) { const r = rootOf(exprAt(src, m.index + m[0].length)); if (r != null) out.add(r); }
  for (const m of src.matchAll(/['"]ls-files['"]/g)) {
    const line = src.slice(src.lastIndexOf('\n', m.index) + 1, src.indexOf('\n', m.index) + 1 || src.length);
    if (!/import\.meta/.test(line) && ![...roots.keys()].some(k => new RegExp(String.raw`\b${k}\b`).test(line))) continue;
    const ds = lits(src.slice(m.index + m[0].length, src.indexOf(']', m.index))).filter(x => x && !x.startsWith('-'));
    for (const d of ds.length ? ds : ['']) out.add(d);
  }
  return [...out].filter(d => !d.startsWith('tests/fixtures') && !d.startsWith('..')).sort();
}
// the tests that list a repo folder with no header that covers it, each with why. A content grep scans the files' text: any edit can
// turn it red, so a listing header is not its fix; one measured under 2 s moves to tests/repo-greps.test.mjs, which every pick takes.
const LISTS_UNDECLARED = new Map([
  ['tests/dash-shell-1123.test.mjs', 'content grep of engine/dash for a text Close button: moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/slop-gate.test.mjs', 'content grep: owner choice, TRIAGE-P5'],
  ['tests/lane-state-guard.test.mjs', 'content grep of engine/lib, bin, dash (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/liveusage.test.mjs', 'content grep of engine/** for readLive importers (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/status.test.mjs', 'content grep of engine/** for fed-cache.json (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/tree-kill.test.mjs', 'content grep of engine/** and tests/helpers for taskkill /T (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/tmpdir-guard.test.mjs', 'content grep of tests/** for os.tmpdir state dirs (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/lanes-page.test.mjs', 'content grep of engine/dash for a three.js import (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/dash-colours.test.mjs', 'content of every engine/dash/css sheet and page module (found by this check): moves to tests/repo-greps.test.mjs once measured under 2 s (pick-lists S3)'],
  ['tests/models.test.mjs', 'reads every engine/presets/profiles file (found by this check): its header is outside pick-lists S1 scope, a follow-up'],
  ['tests/testpolicy.test.mjs', 'asserts named picks only: a new tests/ file cannot turn it red'],
  ['tests/reads-headers.test.mjs', 'its listedDirs rows are made-up test code; its tracked listing is the whole repo, read by its // reads: tests/*.test.mjs'],
  ['tests/pr-pick.test.mjs', 'asserts named picks only: a new tests/ file cannot turn it red'],
  ['tests/cli-help.test.mjs', 'reached by stem / graph: the closure of what norn loads, through its own imports'],
]);
const covers = (globs, dir) => tracked.some(f => (!dir || f.startsWith(dir + '/')) && globs.some(g => globToRe(g).test(f)));

test('listedDirs: the folder a readdirSync or ls-files call lists, through a const built from import.meta, a helper root and a local walker', () => {
  const t = x => listedDirs(x);
  assert.deepEqual(t("const ROOT = path.resolve(import.meta.dirname, '..');\nconst P = path.join(ROOT, 'engine', 'dash', 'pages'), x = fs.readdirSync(P).filter(f => f.endsWith('.mjs'));"), ['engine/dash/pages']);
  assert.deepEqual(t("const repo = path.resolve(import.meta.dirname, '..');\nexecFileSync('git', ['-C', repo, 'ls-files', '-z', 'engine/lib', 'engine/dash']);"), ['engine/dash', 'engine/lib']);
  assert.deepEqual(t("import { fixture, ENGINE } from './helpers/dash-fixture.mjs';\nconst walk = d => { for (const e of fs.readdirSync(d)) walk(e); };\nwalk(ENGINE);"), ['engine']);
  assert.deepEqual(t("const P = new URL('../engine/presets/', import.meta.url);\nfs.readdirSync(new URL('profiles/', P));"), ['engine/presets/profiles'], 'a URL relative to a root');
  for (const x of ["const d = mkTmp('x-');\nfs.readdirSync(d);", "const FIX = path.join(import.meta.dirname, 'fixtures', 'a');\nfs.readdirSync(FIX);", "execFileSync('git', ['-C', tmp, 'ls-files']);"]) assert.deepEqual(t(x), [], x);
});

test('every `// lists:` glob of a test file matches a tracked file (no dead glob)', () => {
  assert.deepEqual(tests.flatMap(t => listsOf(read(t)).filter(g => !tracked.some(f => globToRe(g).test(f))).map(g => `${t}: ${g}`)), []);
});

test('a test whose code lists a repo folder has a // lists: or // reads: header that covers it, or is on LISTS_UNDECLARED with its reason', () => {
  const bare = tests.filter(t => !WHOLE_TREE.has(t) && !LISTS_UNDECLARED.has(t)).flatMap(t => { const x = read(t), h = [...listsOf(x), ...readsOf(x)]; return listedDirs(x).filter(d => !covers(h, d)).map(d => `${t}: ${d || '(the repo)'}`); });
  assert.deepEqual(bare, [], 'give each a `// lists:` header for the folder its listing reads (a file added there changes what it asserts), or list it with its reason');
  for (const [t, why] of LISTS_UNDECLARED) { assert.ok(tests.includes(t), `${t} is gone: drop it from LISTS_UNDECLARED`); assert.ok(why.trim(), `${t}: a reason`); }
});
