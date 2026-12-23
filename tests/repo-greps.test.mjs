// pick-lists S2 and S3 (RM-b-73, TRIAGE-P6 4, TRIAGE-P7 10): the content greps - rows that read the text of every file under engine/
// (or engine/dash, tests/helpers, docs/, the top-level docs) and assert a retired name or call is gone, or a key has a reader. Any edit
// anywhere can turn one red, so no import or listing pick sees its cause: in their old files a PR ran them only when it touched what
// that file imported, and a red one reached main first. Here every pick takes them (`// reads: **`, as lint and layout). Each row was
// measured far under 2 s (S2 24-110 ms, S3 20-140 ms); a slower one stays in its own file. Moved as they were: the same walk, regex
// and message. lane-state-guard and tmpdir-guard read their walk once for every row, so they are whole-tree files of their own.
// reads: **
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { importsOf } from '../engine/lib/cisuite.mjs';
import { settingsFor } from '../engine/lib/policy.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), ENGINE = path.join(REPO, 'engine');
const imports = f => importsOf(f, fs.readFileSync(path.join(REPO, f), 'utf8'));
const launcher = 'engine/lib/runs.mjs';
const fill = 'engine/lib/fill.mjs';

test('readers of stop syntax, run errors, CPU, beats and locks do not import the launcher', () => {
  const readers = ['engine/lib/mcp.mjs', 'engine/lib/lanestate.mjs', 'engine/dash/routes/inbox.mjs', 'engine/dash/routes/settings.mjs',
    'engine/lib/branches.mjs', 'engine/lib/status.mjs', 'engine/lib/headcount.mjs', 'engine/lib/homecaps.mjs',
    'engine/lib/runstats.mjs', 'engine/dash/routes/shell.mjs', 'tests/heartbeat.test.mjs',
    'engine/lib/agents.mjs', 'engine/lib/deliverables.mjs', 'engine/lib/lanes.mjs', 'engine/lib/beat.mjs', 'engine/dash/routes/runs.mjs',
    'engine/bin/cmd/planning.mjs', 'engine/bin/cmd/shared.mjs', 'tests/collide.test.mjs',
    'engine/lib/kills.mjs', 'engine/dash/routes/controller.mjs', 'tests/deadruns.test.mjs', 'tests/tree-kill.test.mjs',
    'tests/kill-receipts.test.mjs', 'tests/overview-truth.test.mjs',
    'engine/dash/server.mjs', 'engine/dash/routes/lanes.mjs', 'engine/bin/cmd/deploy.mjs', 'engine/bin/cmd/setup.mjs', 'engine/bin/cmd/sync.mjs',
    'tests/helpers/lane-fixture.mjs', 'tests/helpers/wait.mjs', 'tests/buildprune.test.mjs', 'tests/headcount.test.mjs', 'tests/inbox-live.test.mjs',
    'tests/status.test.mjs', 'tests/speed.test.mjs', 'tests/landing-lock.test.mjs', 'tests/tmpdir-guard.test.mjs', 'tests/mergeq-batch.test.mjs'];
  assert.deepEqual(readers.filter(f => imports(f).includes(launcher)), []);
});

function cannotReach(roots, target) {
  const seen = new Set(roots);
  for (const file of seen) for (const dep of imports(file)) {
    assert.notEqual(dep, target, `${file} imports ${target}`);
    seen.add(dep);
  }
}

test('the lost sweep, stop and launcher dependencies cannot reach the launcher', () => {
  cannotReach(['engine/lib/lost.mjs', 'engine/lib/stop.mjs', 'engine/lib/queueorder.mjs',
    'engine/lib/capacity.mjs', 'engine/lib/startupcrash.mjs', ...imports(launcher)], launcher);
});

test('the fill imports the launcher but the launcher cannot reach the fill', () => {
  assert.ok(imports(fill).includes(launcher));
  cannotReach([launcher], fill);
});

test('only the fill imports startResolved and walkQueue from the launcher', () => {
  const files = fs.readdirSync(ENGINE, { recursive: true }).filter(f => f.endsWith('.mjs')).map(f => `engine/${f.split(path.sep).join('/')}`);
  const readers = files.filter(f => imports(f).includes(launcher));
  for (const name of ['startResolved', 'walkQueue']) {
    const named = new RegExp(String.raw`import\s*\{[^}]*\b${name}\b[^}]*\}\s*from\s*['"][^'"]*runs\.mjs['"]`);
    assert.deepEqual(readers.filter(f => named.test(fs.readFileSync(path.join(REPO, f), 'utf8'))), [fill], name);
  }
});

test('queue, claims and landing decisions never match display words', () => {
  const old = /leaderGone|\/\^MERGE: merge leader is |CAPACITY_TERM|\.includes\(\s*['"]fill\.merge_reserve['"]/;
  const value = String.raw`\b(?:(?:text|why|message)\b|terms\s*(?:\??\.\s*)?(?:\[[^\]]+\]|\w+\([^)]*\)))`;
  const match = String.raw`\??\.\s*(?:test|includes|startsWith|match)\s*\(`;
  const words = new RegExp(String.raw`${value}\s*${match}|${match}\s*(?:\w+\??\.)*${value}`);
  const member = new RegExp(String.raw`\bterms\??\.\w+\(\s*\(?(\w+)\)?\s*=>[^;]*(?:\b\1\s*${match}|${match}\s*\1\b)`);
  const child = new RegExp(String.raw`(?:String\(\s*)?\b\w+\??\.(?:out|stdout)\s*\)?\s*${match}`);
  const hits = [];
  for (const file of ['runs.mjs', 'lost.mjs', 'runrecords.mjs', 'relaunch.mjs', 'stop.mjs', 'runio.mjs', 'requeue.mjs', 'queueorder.mjs', 'fill.mjs', 'capacity.mjs', 'startupcrash.mjs', 'claims.mjs', 'landing.mjs', 'mergeland.mjs']) {
    const lines = fs.readFileSync(path.join(ENGINE, 'lib', file), 'utf8').split('\n');
    lines.forEach((line, i) => { if (old.test(line) || words.test(line) || member.test(line) || (file === 'landing.mjs' && child.test(line))) hits.push(`${file}:${i + 1}: ${line.trim()}`); });
  }
  assert.deepEqual(hits, []);
});

// from tests/dash-shell-1123.test.mjs (X2c): no file of the engine, the docs or the top-level docs names the retired page or links to it
test('X2c grep: engine/, docs/ and *.md name no tab=controller, Controller page, Controller tab, data-tab="controller"', () => {
  const ROOT = path.dirname(ENGINE), bad = /tab=controller|Controller page|Controller tab|data-tab="controller"/, hits = [];
  const scan = p => fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l, i) => { if (bad.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(mjs|js|html|css|md|json)$/.test(e.name)) scan(p); } };
  walk(ENGINE); walk(path.join(ROOT, 'docs')); for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.md')) scan(path.join(ROOT, f));
  assert.deepEqual(hits, []);
});

// X2e (X2-PLAN 1, DEC-a-903): the Inbox page is gone - no file of the engine, the docs or the top-level docs links to it or names it. The
// word Inbox stays: it is the controller window's panel (the head's button, the phone sheet's tab: cwindow.mjs tabBtns, the one id hit)
test('X2e grep: engine/, docs/ and *.md hold no Inbox page link or name (tab=inbox, data-tab=inbox, the tab id, Inbox page, its view and act)', () => {
  const ROOT = path.dirname(ENGINE), hits = [];
  const bad = /tab=inbox|data-tab="?inbox|tab === 'inbox'|\['inbox', 'Inbox'\]|Inbox page|Inbox tab|tab-inbox|PAGE_HAS|inboxView|INBOX_SHOW|inbox-show/, ok = /\['chat', 'Chat'\], \['inbox', 'Inbox'\]|sheet's Inbox tab/;
  const scan = p => fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l, i) => { if (bad.test(l) && !ok.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(mjs|js|html|css|md|json)$/.test(e.name)) scan(p); } };
  walk(ENGINE); walk(path.join(ROOT, 'docs')); for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.md')) scan(path.join(ROOT, f));
  assert.deepEqual(hits, []);
});

// from tests/norn-var.test.mjs (RM-9, Q-39): the engine-root variable's old name `meta` is gone from every shipped text
test('every shipped template, prompt and doc uses {{norn}} / ${norn}, never meta', () => {
  const OLD = /\$\{meta\}|\{\{meta\}\}/, files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['node_modules', '.git', 'state', 'local'].includes(e.name)) walk(p); } else if (/\.(md|txt|json)$/.test(e.name)) files.push(p); } };
  for (const d of ['engine', 'projects', 'docs']) if (fs.existsSync(path.join(REPO, d))) walk(path.join(REPO, d));
  for (const f of fs.readdirSync(REPO)) if (/\.md$/.test(f)) files.push(path.join(REPO, f));
  assert.deepEqual(files.filter(f => OLD.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f)), []);
});

// from tests/rustbin.test.mjs (setup and run start never build the cov variant): its in-process half stays there
test('only `norn code use rust build` asks for the cov build: no other engine module passes cov: true', () => {
  const mjs = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? mjs(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []);
  const askers = mjs(ENGINE).filter(f => /\bcov: true\b/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(ENGINE, f).split(path.sep).join('/'));
  assert.deepEqual(askers, ['lib/codeusecli.mjs'], 'setup, smoke, the supervisor and the Done check never pass cov');
});

// from tests/slop-measure.test.mjs (RM-42 S2 row 3)
test('RM-42 S2 row 3: no engine code reads the old one-count field of a landing point', () => {
  const hits = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(mjs|js|json)$/.test(e.name) && fs.readFileSync(f, 'utf8').includes('over' + '_cap')) hits.push(path.relative(ENGINE, f)); } };
  walk(ENGINE);
  assert.deepEqual(hits, []);
});

// from tests/dash-bench.test.mjs (row 5): its decayOf half stays there
test('budgets.json decay has a reader in engine code: an engine module reads decay.pct / days / min_days', () => {
  const engine = fs.readdirSync(ENGINE, { recursive: true }).filter(f => f.endsWith('.mjs')).filter(f => /\bdecay\.(pct|days|min_days)\b/.test(fs.readFileSync(path.join(ENGINE, f), 'utf8')));
  assert.ok(engine.length >= 1, 'an engine module reads budgets.json decay');
});

// the Settings page shows a row's readers as "Read by": 13 of them named scripts gone for months, 28 a skill nobody ships, 24 an agent file
// nobody has. What an entry names is there: a file is tracked and outside tests/, a `norn <command>` is one Norn has; one of the two is named
test('Settings readers: each file a row names is tracked outside tests/, each norn command it names is there', () => {
  const tracked = execFileSync('git', ['-C', REPO, 'ls-files', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).split('\0').filter(f => f && !f.startsWith('tests/'));
  const CMD = path.join(ENGINE, 'bin', 'cmd'), src = fs.readdirSync(CMD).map(f => fs.readFileSync(path.join(CMD, f), 'utf8')).join('\n');
  const commands = new Set([...src.matchAll(/^\s*'?([a-z-]+)'?: \{ run:/gm)].map(m => m[1])), rows = settingsFor({ providers: ['glm'], projects: ['demo'] }), bad = [];
  for (const s of rows) for (const r of s.readers) {
    const files = r.match(/[\w/-]+\.[a-z]\w*/g) ?? [], named = [...r.matchAll(/\bnorn ([a-z-]+)/g)].map(m => m[1]);
    const gone = [...files.filter(f => !tracked.some(t => t === f || t.endsWith('/' + f))), ...named.filter(c => !commands.has(c)).map(c => 'norn ' + c)];
    if (gone.length || !files.length && !named.length) bad.push(`${s.key}: ${r}: ${gone.length ? 'not there: ' + gone.join(', ') : 'names no file and no command'}`);
  }
  assert.ok(rows.length > 100 && commands.size > 50, 'the rows and the commands were read');
  assert.deepEqual(bad, []);
});

// from tests/dash-shell-1123.test.mjs: every drawer closes with the icon button
test('no text "Close" button is left in engine/dash: every drawer closes with closeBtn (the icon)', () => {
  const DASH = path.join(ENGINE, 'dash'), files = fs.readdirSync(DASH, { recursive: true }).filter(x => /\.(mjs|html)$/.test(x) && !String(x).startsWith('vendor'));
  const hits = files.flatMap(x => (fs.readFileSync(path.join(DASH, x), 'utf8').match(/<button[^>]*>\s*Close\s*<\/button>/g) || []).map(m => `${x}: ${m}`));
  assert.deepEqual(hits, []);
  const html = fs.readFileSync(path.join(DASH, 'index.html'), 'utf8');
  for (const id of ['srcview-close', 'dlv-close', 'rmed-close', 'dvpip-close']) assert.match(html, new RegExp(`data-close="id=&quot;${id}&quot;"`), id);
  assert.match(html, /closeBtn\(/);
  assert.match(fs.readFileSync(path.join(DASH, 'pages', 'spend.mjs'), 'utf8'), /closeBtn\(/);
});

// from tests/liveusage.test.mjs (model-limits S3c): liveNow is the readers' one choice
test('readLive: no engine module but liveusage.mjs imports it (the readers take liveNow / liveOf)', () => {
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []);
  const users = walk(ENGINE).filter(f => path.basename(f) !== 'liveusage.mjs' && /import\s*\{[^}]*\breadLive\b[^}]*\}\s*from\s*'[^']*liveusage\.mjs'/.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(users.map(f => path.relative(ENGINE, f)), []);
});

// from tests/status.test.mjs (no-shim S3a, RM-38): the federation went, so nothing writes <state>/fed-cache.json or <state>/node.json
test('no engine file reads fed-cache.json or node.json (the files nothing writes since the federation went)', () => {
  const hits = [];
  for (const rel of fs.readdirSync(ENGINE, { recursive: true })) {
    const p = path.join(ENGINE, rel);
    if (fs.statSync(p).isFile() && /fed-cache\.json|\bnode\.json/.test(fs.readFileSync(p, 'utf8'))) hits.push(rel);
  }
  assert.deepEqual(hits, []);
});

// from tests/tree-kill.test.mjs (RM-a-90): taskkill /T ends a reused pid's false children too
test('no tree kill in engine/ or tests/ spawns taskkill with /T: every one goes through the one walk (killtree.mjs), but the outside kill a test is about', () => {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (/\.(mjs|js|cjs)$/.test(e.name)) files.push(f); } };
  walk(ENGINE); walk(path.join(REPO, 'tests'));
  const hit = files.filter(f => /taskkill(\.exe)?['"]\s*,\s*\[[^\]]*['"][/-]T['"]/i.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f).split(path.sep).join('/'));
  assert.deepEqual(hit, ['tests/outside-kills.test.mjs']);   // the shell it started itself, while node still holds it
});

// from tests/lanes-page.test.mjs (Stage LANES): its no-timer half stays there
test('nothing under engine/dash imports three.js; no three.js file is vendored', () => {
  const DASH = path.join(ENGINE, 'dash'), walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const src = walk(DASH).filter(f => /\.(mjs|js|html)$/.test(f));
  for (const f of src) assert.ok(!/from\s+['"][^'"]*three[^'"]*['"]|import\(['"][^'"]*three/.test(fs.readFileSync(f, 'utf8')), `${path.relative(DASH, f)} imports three.js`);
  assert.ok(!walk(path.join(DASH, 'vendor')).some(f => /three/i.test(path.basename(f))), 'no three.js file is vendored');
});

// from tests/dash-colours.test.mjs (D-28): CSS that silently does nothing - a var() nothing sets (page code sets some inline), a bare
// rule a later page re-declares for the whole dashboard, a phone rule a later sheet always resets
test('D-28: every var() a classic sheet reads without a fallback is set somewhere; one bare .tag; no phone rule reset by a later sheet', () => {
  const D = path.join(ENGINE, 'dash'), norn = fs.readFileSync(path.join(D, 'norn', 'norn.css'), 'utf8');
  const classic = fs.readdirSync(path.join(D, 'css')).map(f => fs.readFileSync(path.join(D, 'css', f), 'utf8')).join('\n'), all = `${classic}\n${norn}`.replace(/\/\*[\s\S]*?\*\//g, '');
  const pageCode = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.name === 'vendor' ? [] : e.isDirectory() ? pageCode(path.join(dir, e.name)) : /\.(mjs|html)$/.test(e.name) ? [fs.readFileSync(path.join(dir, e.name), 'utf8')] : []);
  const set = new Set([...[all, ...pageCode(D)].join('\n').matchAll(/(--[\w-]+)\s*:|setProperty\('(--[\w-]+)'/g)].map(m => m[1] ?? m[2]));
  assert.deepEqual([...new Set([...classic.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]))].filter(v => !set.has(v)), [], 'undefined custom properties');
  assert.equal([...all.matchAll(/(?:^|[}\n])\s*\.tag\s*\{/g)].length, 1, 'a second bare .tag re-styles every tag'); assert.match(all, /\.chatview \.tag\s*\{/, 'the thread tag is scoped (X2c: the thread lives in the window, chatview.mjs)');
  assert.doesNotMatch(all, /\.docsrc tr td:last-child\{grid-column/, 'set in base.css only to be reset in context.css');
});

// stat-dirty S2 (TRIAGE-P8 1): a size-only ` M` (line ends turned back after a commit: RUN-b-2687) is no uncommitted work, so a new
// reader of `git status --porcelain` cannot forget gitfacts' rule (sizeOnly, dirtyLines, dirtyLinesAsync): it calls it, or it is named
// here with why it judges no worktree dirty on that line
test('stat-dirty: every `status --porcelain` under engine/lib passes its lines through gitfacts\' size-only rule, or is named here with its reason', () => {
  const NAMED = {
    'engine/lib/relocate.mjs': 'reads only that git status runs in the moved worktree (its exit code), never whether it is dirty',
    'engine/lib/slop/sweep.mjs': 'a list only (nothing deleted): a worktree with changes is listed at risk, never as dead - the safe side, and `git add` clears it',
    'engine/lib/synccut.mjs': 'refuses to rename the branch of a worktree that is not clean: the safe side, and `git add` clears it',
  };
  const grep = (...a) => execFileSync('git', ['-C', REPO, 'grep', '-l', ...a, '--', 'engine/lib'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).split('\n').filter(Boolean);
  const onRule = new Set(grep('-E', '\\b(sizeOnly|dirtyLines|dirtyLinesAsync)\\('));
  assert.deepEqual(grep('-F', "'status', '--porcelain").filter(f => !onRule.has(f)), Object.keys(NAMED));
});

// a bare "write a temp file, rename it" loses the write when a backup or a dashboard read holds the file for a moment, and once ended three
// whole ticks at STATUS.md (Dec 2026): a file is replaced by atomicWrite, or the rename is named here with what it is instead
test('atomic write: no module under engine/ renames a file by itself, but the ones named here with their reason', () => {
  const NAMED = {
    'engine/lib/atomic.mjs': 'the one home of it',
    'engine/lib/bounded.mjs': 'a compiled helper: a racer that put one there first is as good',
    'engine/lib/codetimestore.mjs': 'a claim: whoever moves the file first owns it',
    'engine/lib/codeusecli.mjs': 'a claim, and its way back',
    'engine/lib/codeusestore.mjs': 'a claim',
    'engine/lib/heartbeat.mjs': 'a beat is worth no wait: a refused rename touches the file, the next beat writes it',
    'engine/lib/ledger.mjs': 'a git object under its own hash: one that is there already is the same bytes',
    'engine/lib/notify.mjs': 'a claim: one sender takes the batch',
    'engine/lib/rustbin.mjs': 'a built program under its own hash: a copy in use counts as stored',
    'engine/lib/slop/tools.mjs': 'an installed tool folder: another check that put it there first is as good',
    'engine/lib/views.mjs': 'the generated views: a target an editor holds is set aside, not waited for alone',
  };
  const out = execFileSync('git', ['-C', REPO, 'grep', '-lE', '\\b(fs|fp|promises)\\.rename(Sync)?\\b', '--', 'engine/*.mjs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  assert.deepEqual(out.split('\n').filter(Boolean), Object.keys(NAMED));
});

// a git that hangs (a lock, a credential prompt, a network path) holds whoever started it: 15 places had no limit (Dec 2026), one run by every
// tick, one by every run end's check. bounded.mjs refuses a call without one; a start beside it carries its own, or its file is named here
test('git starts: every direct start of git under engine/ carries a time limit, but the ones in the files named here with their reason', () => {
  const NAMED = {
    'engine/bin/ci-suite.mjs': 'a test run\'s own pick: its CI job, or the person at the prompt, ends it',
    'engine/lib/dashbench.mjs': 'the daily bench on a temp repo it made, in a process of its own that nothing waits for',
    'engine/lib/smoke.mjs': 'the install check on temp clones, run by hand or in CI: a clone takes as long as it takes',
  };
  // the call's text up to the bracket that closes it, a bracket inside a string left out
  const callAt = (t, i) => { let d = 0, q = null, j = t.indexOf('(', i); for (; j < t.length; j++) { const c = t[j]; if (q) { if (c === '\\') j++; else if (c === q) q = null; } else if ('\'"`'.includes(c)) q = c; else if ('([{'.includes(c)) d++; else if (')]}'.includes(c) && --d === 0) break; } return t.slice(i, j + 1); };
  // a start under a name of its own (`git('git', [...])` of a promisified execFile, a local run) is one too: the array beside it says so
  const START = /\b(?:(?:spawn|execFile)(?:Sync)?\('git'|\w+\('git',\s*\[)/g, bare = new Set(); let n = 0;
  for (const f of execFileSync('git', ['-C', REPO, 'grep', '-lE', "\\b((spawn|execFile)(Sync)?\\('git'|[A-Za-z0-9_]+\\('git', *\\[)", '--', 'engine/*.mjs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).split('\n').filter(Boolean)) {
    const t = fs.readFileSync(path.join(REPO, f), 'utf8');
    for (const m of t.matchAll(START)) { n++; if (!/\btimeout\b/.test(callAt(t, m.index))) bare.add(f); }
  }
  assert.ok(n > 40, `the starts were read (${n})`);
  assert.deepEqual([...bare], Object.keys(NAMED));
});

// filler-pid S1 (TRIAGE-P13 7b): CI 48405479608 read a requested filler dead, then alive one wait later - Windows had given its freed
// pid to another process. A filler is kept as a process (pid + start time) by the one keeper, so no rig reads the bare pid itself.
test('no test keeps a requested filler by its pid alone: only tests/helpers/fillers.mjs reads the pid out of \'norn fill pid N\'', () => {
  const needle = 'norn fill pid ' + '(\\d+)', files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f); } else if (e.name.endsWith('.mjs')) files.push(f); } };
  walk(path.join(REPO, 'tests'));
  const hit = files.filter(f => fs.readFileSync(f, 'utf8').includes(needle)).map(f => path.relative(REPO, f).split(path.sep).join('/'));
  assert.deepEqual(hit, ['tests/helpers/fillers.mjs']);
});

// the clean-up tells a folder Norn made in its temp folder by mkdtemp's naming, a dash and six characters (cleanstores.mjs tempRows): one without the dash would stay for good
test('temp folders: the prefix given to mkTmp or mkScratch ends in a dash', () => {
  const files = execFileSync('git', ['-C', REPO, 'grep', '-lE', 'mk(Tmp|Scratch)\\(', '--', '*.mjs'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).split('\n').filter(Boolean);
  const bad = files.flatMap(f => [...fs.readFileSync(path.join(REPO, f), 'utf8').matchAll(/\bmk(?:Tmp|Scratch)\((['"`])([^'"`]*)\1/g)].filter(m => !m[2].endsWith('-')).map(m => `${f}: ${m[2]}`));
  assert.deepEqual(bad, []);
});
