// META-PRACTICE-P1: instructions coverage (memory folder, CLAUDE.local.md, .claude/rules, imports), the free static checks 1-19 +
// 21-23 (REPORT sec. 3.2; no model call), the home checks 24-28 (doc-findings-view H2, PLAN-HOMES s.5 row 3), the per-role "memory off" launch key, and the Instructions tab's findings + summary.
// Sandbox only: a fixture repo (git), a fixture home with a fixture memory folder, a fixture state.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { discover, matches, instructionsView, formatInstructions, sessionsOn, harnessRows } from '../engine/lib/instructions.mjs';
import { staticChecks, CHECKS, memoryDir } from '../engine/lib/instrchecks.mjs';
import { memoryOf, MEMORY_DEFAULT, memoryEnv, launchParts } from '../engine/lib/launchpolicy.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { insPart } from '../engine/dash/insparts.mjs';
import { whoLoads } from '../engine/lib/instrwords.mjs';
import { MORE } from '../engine/dash/shell.mjs';
import { record } from '../engine/lib/records.mjs';
import { TIERS } from '../engine/lib/advisory.mjs';

process.env.TZ = 'UTC';   // the managed line says local time: pin the zone these expectations are written in
after(cleanTmp);
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const fwd = p => p.replace(/\\/g, '/');
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', windowsHide: true });
const RULE = 'every lane writes only its own notes file and ends it with exactly one end marker';

function fx({ claudeOnly = false } = {}) {
  const state = mkTmp('meta-ichk-'), base = path.dirname(path.dirname(state)), repo = path.join(base, 'repo'), home = path.join(base, 'home');
  git(base, 'init', '-q', repo); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  if (claudeOnly) w(path.join(repo, 'CLAUDE.md'), '# Claude only\nRun the tests.\n');
  else {
    w(path.join(repo, 'CLAUDE.md'), '@AGENTS.md\n@docs/i1.md\n@missing.md\nClaude-only line.\n');
    w(path.join(repo, 'AGENTS.md'), ['# Agents', 'Never push to main.', 'You MUST test. NEVER skip. ALWAYS lint. CRITICAL: MUST stop.',
      'Think step by step before you answer.', 'On 2026-01-02 the tool was renamed.', 'Work only in lane old-lane-7.', 'Use claude-3-opus for reviews, Fable 5.2 or opus 5.5 for plans.',
      'See `rules/OLD.md` for the rules.', `Rule: ${RULE}.`, ''].join('\n'));
    w(path.join(repo, 'rules', 'OLD.md'), 'Moved: rules/NEW.md\n');
    w(path.join(repo, 'rules', 'NEW.md'), '# New\n');
    for (let i = 1; i <= 5; i++) w(path.join(repo, 'docs', `i${i}.md`), `# i${i}\n@${i < 5 ? `i${i + 1}` : 'i1'}.md\n`);   // a 5-hop chain + a cycle
    w(path.join(repo, 'sub', 'AGENTS.md'), '# sub\n' + 'x'.repeat(33 * 1024) + '\n');
    w(path.join(repo, 'sub', 'CLAUDE.md'), '# sub claude\nTwin.\n');
    w(path.join(repo, '.claude', 'rules', 'bad.md'), '---\npaths: [unclosed\n---\nBad.\n');
    w(path.join(repo, '.claude', 'rules', 'always.md'), 'No frontmatter.\n');
    w(path.join(repo, '.claude', 'rules', 'zero.md'), '---\npaths:\n  - "nomatch/**/*.zz"\n---\nZero.\n');
    w(path.join(repo, '.claude', 'rules', 'ok.md'), '---\npaths:\n  - "docs/**/*.md"\n---\nDocs rule.\n');
    w(path.join(repo, '.claude', 'agents', 'rev.md'), '---\nname: rev\ndescription: reviews\nmodel: sonnet\neffort: low\n---\nReview.\n');
    w(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node hooks/gone.mjs' }] }],
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'prompt', prompt: 'SECRET-VALUE' }] }] } }, null, 1));
  }
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'init');
  if (!claudeOnly) { git(repo, 'worktree', 'add', '-q', path.join(base, 'wt'), '-b', 'wt'); w(path.join(repo, 'CLAUDE.local.md'), '# mine\n'); }   // in 1 of 2 worktrees
  const mem = path.join(home, '.claude', 'projects', fwd(repo).replace(/[^A-Za-z0-9]/g, '-'), 'memory');
  if (!claudeOnly) {
    w(path.join(mem, 'MEMORY.md'), ['## Rules', '- [ok](ok.md) — a pointer', '- [gone](gone.md) — missing', '- [Norn resumed 11-11](norn-paused-2026-11-09.md) — names drift',
      '- [long](ok.md) — ' + 'rule text '.repeat(20), '- bad dash â€” here', `- [dup](ok.md) — ${RULE}`, ...Array.from({ length: 200 }, (_, i) => `- note ${i}`), ''].join('\n'));
    w(path.join(mem, 'ok.md'), '---\nname: ok\ntype: feedback\nmodified: 2026-11-01\n---\nOk.\n');
    w(path.join(mem, 'norn-paused-2026-11-09.md'), '---\ntype: project\n---\nPaused.\n');
    w(path.join(mem, 'orphan.md'), 'No frontmatter.\n');
  }
  const items = { 'L-1': { id: 'L-1', kind: 'lane', state: 'done', data: { name: 'old-lane-7' } } };
  const p = { name: 'kestrel', root: fwd(repo), state, project_dir: path.join(base, 'proj'), policy: { executors: { rev: { model: 'claude-opus-5-5', effort: 'high' } } } };
  return { p, repo, home, mem, state, items, base };
}
const by = (fs2, n) => fs2.filter(f => f.check === n);

test('coverage: the memory folder, CLAUDE.local.md, .claude/rules and imports (cycle-safe) are rows, each with its load', () => {
  const { p, home, mem, repo } = fx();
  assert.equal(fwd(memoryDir(p.root, path.join(home, '.claude'))).toLowerCase(), fwd(mem).toLowerCase());
  const rows = discover(p, { home, git: false }), at = n => rows.find(r => fwd(r.path).toLowerCase().endsWith(n.toLowerCase()));
  const idx = at('memory/MEMORY.md');
  assert.ok(idx && idx.kind === 'memory' && idx.load === 'session' && idx.loads.some(s => s.memory));
  assert.equal(at('memory/orphan.md').kind, 'memory-topic');
  assert.equal(at('memory/orphan.md').load, 'on-demand');
  assert.equal(at('/CLAUDE.local.md').load, 'session');
  assert.equal(at('rules/always.md').load, 'session');
  assert.equal(at('rules/ok.md').load, 'on-read', 'a rule with paths: delivered when a matching file is read'); assert.equal(at('sub/CLAUDE.md').load, 'on-read');
  assert.equal(at('rules/bad.md').load, 'session', 'a frontmatter that does not parse loads always');
  assert.equal(rows.filter(r => /docs\/i1\.md$/i.test(r.path)).length, 1, 'the import cycle adds each file once');
  assert.equal(at('docs/i5.md').import_depth, 5);
  assert.ok(fs.existsSync(path.join(repo, 'AGENTS.md')));
});

test('memory off per role: default per REPORT 5.5, a policy key overrides; a worker session does not load the memory rows', () => {
  assert.deepEqual(MEMORY_DEFAULT, { worker: 'off', merge: 'off', checkin: 'on', chat: 'on' });
  assert.equal(memoryOf({}, 'worker'), 'off');
  assert.equal(memoryOf({ launch: { memory: { worker: 'on' } } }, 'worker'), 'on');
  assert.equal(memoryOf({}, 'checkin'), 'on');
  assert.equal(memoryEnv({ A: '1' }, 'off').CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');
  assert.equal(memoryEnv({ A: '1' }, 'on').CLAUDE_CODE_DISABLE_AUTO_MEMORY, null, 'on clears a switch inherited from the launching process');
  assert.equal(memoryEnv({ A: '1' }, 'on').A, '1');
  const sp = { class: 'session', families: ['claude'], memory: true };
  assert.equal(matches(sp, { kind: 'worker', family: 'claude', executor: 'claude', memory: false }), false);
  assert.equal(matches(sp, { kind: 'checkin', family: 'claude', executor: 'claude', memory: true }), true);
  const { p, state } = fx({ claudeOnly: true });
  record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', memory: 'off' } });
  assert.equal(sessionsOn(state, p)[0].memory, false);
});

// MAIL-a-680: the headless CLI stopped a run's background subagent 10 min after its last turn and the run ended with no result
test('the launch env waits on a background subagent with no ceiling, for every role (worker, merge, check-in: memoryEnv)', () => {
  for (const mem of ['on', 'off']) assert.equal(memoryEnv({ A: '1' }, mem).CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS, '0', mem);
  for (const lane of ['feat-x', 'merge-x']) assert.equal(launchParts({ project: {}, executor: 'claude', lane }).env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS, '0', lane);
});

test('memory checks 1-6: limit, encoding, long entries, pointers + names, frontmatter, a rule restated from a repo file', () => {
  const { p, home, mem, items } = fx();
  w(path.join(mem, 'points.md'), `---\ntype: project\nmodified: 2026-11-01\n---\nNotes files: see AGENTS.md, "${RULE}".\n`);   // the pointer check 6 asks for
  const f = staticChecks(discover(p, { home, git: false }), { project: p, home, items });
  for (const x of f) { assert.ok(CHECKS[x.check], `check ${x.check} known`); assert.ok(['high', 'medium', 'low', 'count'].includes(x.severity)); assert.ok(x.fix.action && x.places[0].file && x.places[0].line >= 1);
    assert.match(x.id, /^A-[0-9a-f]{10}$/, 'META-TEND DEC-278: each finding is one advisory record'); assert.equal(x.phase, 'P1'); assert.ok(TIERS.includes(x.fix.tier) && x.why && x.source); }
  assert.equal(by(f, 1)[0].severity, 'high');
  assert.ok(by(f, 2).some(x => /MEMORY\.md$/.test(x.places[0].file) && x.places[0].line === 6));
  assert.ok(by(f, 3).some(x => x.places[0].line === 5));
  assert.ok(by(f, 4).some(x => /gone\.md/.test(x.why) && x.severity === 'high'));
  assert.ok(by(f, 4).some(x => /11-11/.test(x.why)), 'title and file name disagree');
  assert.ok(by(f, 4).some(x => /orphan\.md/.test(x.why)), 'a topic file in no index');
  assert.ok(by(f, 5).some(x => /orphan\.md|norn-paused/.test(x.why)));
  // listed under both files: "AGENTS.md L9 restates AGENTS.md:9" named no memory file
  assert.deepEqual(by(f, 6).map(x => [x.places[0].line, x.why.split(' (')[0]]), [[7, 'MEMORY.md:7 restates AGENTS.md:9']]);
});

// "2 topic file(s) lack type or modified" named two files that have both: Claude Code writes them one level down, under metadata:
test('memory check 5: a topic file holds its type and modified at the top or under metadata:, and counts as feedback either way', () => {
  const { p, home, mem, items } = fx();
  w(path.join(mem, 'nested.md'), '---\nname: nested\ndescription: "Short: one rule"\nmetadata: \n  node_type: memory\n  type: feedback\n  modified: 2026-11-17T19:17:29.080Z\n---\nNested.\n');
  assert.deepEqual(by(staticChecks(discover(p, { home, git: false }), { project: p, home, items }), 5).map(x => x.why),
    ['2 topic file(s) lack `type` or `modified`: norn-paused-2026-11-09.md, orphan.md', '2 feedback topic file(s) of 4']);
});

test('file checks 7-13: CLAUDE.local.md, rules, imports, the Codex 32 KiB chain, twins, Claude-only root, Moved: stubs', () => {
  const { p, home, items } = fx();
  const f = staticChecks(discover(p, { home, git: false }), { project: p, home, items });
  assert.ok(by(f, 7).some(x => /not git-ignored/.test(x.why)));
  assert.ok(by(f, 7).some(x => /1 of 2 worktrees/.test(x.why)));
  assert.ok(by(f, 8).some(x => /bad\.md$/.test(x.places[0].file) && /does not parse/.test(x.why)));
  assert.ok(by(f, 8).some(x => /zero\.md$/.test(x.places[0].file) && /0 files/.test(x.why)));
  assert.ok(by(f, 8).some(x => /always\.md$/.test(x.places[0].file) && x.severity === 'count'));
  assert.ok(!by(f, 8).some(x => /ok\.md$/.test(x.places[0].file)));
  assert.ok(by(f, 9).some(x => /missing\.md/.test(x.why) && x.severity === 'high'));
  assert.ok(by(f, 9).some(x => /hops/.test(x.why)));
  assert.ok(by(f, 10).some(x => /sub\/AGENTS\.md$/.test(fwd(x.places[0].file)) && x.severity === 'high'));
  assert.ok(by(f, 11).some(x => /sub/.test(fwd(x.places[0].file))));
  assert.ok(!by(f, 11).some(x => fwd(x.places[0].file) === `${p.root}/CLAUDE.md`), 'the root CLAUDE.md imports AGENTS.md: no twin');
  assert.ok(by(f, 13).some(x => /rules\/NEW\.md/.test(x.fix.action) && x.severity === 'high'));
  const c = fx({ claudeOnly: true });
  assert.deepEqual(by(staticChecks(discover(c.p, { home: c.home, git: false }), { project: c.p, home: c.home, items: {} }), 12).map(x => x.fix.action), ['move the shared rules to an AGENTS.md that git holds; CLAUDE.md = `@AGENTS.md`']);   // one git does not hold reaches no lane worktree (check 11)
});

// AGENTS.md was ignored by git and missing in 55 of 105 lane worktrees; "make CLAUDE.md `@AGENTS.md`" would have left those, CI and every other clone with no rules
test('checks 6 and 11: of a CLAUDE.md in git and an AGENTS.md that is not, the second is the one to go (or to put in git first), and a memory line is to point to the first; both in git: the import', () => {
  const { p, repo, home, mem } = fx({ claudeOnly: true }), said = () => { const f = staticChecks(discover(p, { home, git: false }), { project: p, home }); return [...by(f, 11), ...by(f, 6)].map(x => [x.id, x.why.replace(/ \(.*\)/, ''), x.fix.action]); };
  for (const n of ['AGENTS.md', 'CLAUDE.md']) w(path.join(repo, n), `# ${n}\nRule: ${RULE}.\n`);
  w(path.join(repo, '.gitignore'), '/AGENTS.md\n'); w(path.join(mem, 'MEMORY.md'), `- Notes: ${RULE}\n`); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'rules');
  const [[id, ...twin], [, ...line]] = said(), two = 'CLAUDE.md beside AGENTS.md, both hand-written, no import: two sources';
  assert.deepEqual(twin, [`${two}. AGENTS.md is not in git: a new lane worktree, CI and other clones do not get it`, 'give CLAUDE.md each rule that only AGENTS.md has and that still applies; then delete AGENTS.md by hand, or put it in git']);
  assert.deepEqual(line, ['MEMORY.md:1 restates CLAUDE.md:2', 'keep the rule in CLAUDE.md; let the memory line point to it']);
  git(repo, 'add', '-f', 'AGENTS.md');
  assert.deepEqual(said(), [[id, two, 'make CLAUDE.md `@AGENTS.md` plus Claude-only lines'], [said()[1][0], 'MEMORY.md:1 restates AGENTS.md:2', 'keep the rule in AGENTS.md; let the memory line point to it']]);
  git(repo, 'rm', '-q', '--cached', 'AGENTS.md'); w(path.join(repo, 'CLAUDE.md'), '# CLAUDE.md\n'); w(path.join(repo, 'CLAUDE.local.md'), 'Mine.\n');
  assert.deepEqual(said()[1].slice(1), ['MEMORY.md:1 restates AGENTS.md:2', 'git does not hold AGENTS.md: put the rule in a file that it holds; let the memory line point to that']);
  const f = () => staticChecks(discover(p, { home, git: false }), { project: p, home });
  assert.equal(by(f(), 7).find(x => /shadows AGENTS\.md/.test(x.why)).fix.action, 'move shared lines into a file that git holds (it does not hold AGENTS.md); keep only personal ones here');
  // a CLAUDE.md in git that only imports the file git does not hold: no other checkout has a rule at all
  w(path.join(repo, 'CLAUDE.md'), '@AGENTS.md\n'); w(path.join(repo, 'CLAUDE.local.md'), '@AGENTS.md\n');
  assert.deepEqual(by(f(), 9).filter(x => x.severity !== 'count').map(x => [path.basename(x.places[0].file), x.severity, x.why, x.fix.action]),
    [['CLAUDE.md', 'medium', 'imports @AGENTS.md, which git does not hold: a new lane worktree, CI and other clones load nothing from this line', 'put AGENTS.md in git, or move its rules that still apply into CLAUDE.md']]);
  // a CLAUDE.local.md is private: "put it in git" was the advice here, and check 7 asked to take it out again (25 December)
  w(path.join(repo, 'CLAUDE.md'), '@CLAUDE.local.md\n\nBe short.\n'); w(path.join(repo, '.gitignore'), '/AGENTS.md\nCLAUDE.local.md\n');
  assert.deepEqual(by(f(), 9).filter(x => x.severity !== 'count').map(x => x.fix.action), ['move the rules that all need into CLAUDE.md and delete this line: Claude Code loads CLAUDE.local.md by itself']);
  fs.rmSync(path.join(repo, 'CLAUDE.local.md')); w(path.join(repo, 'CLAUDE.md'), '# CLAUDE.md\n');
  fs.rmSync(path.join(repo, 'AGENTS.md'));   // the advice followed: check 12 asked for the file back, in a project whose git ignores it
  assert.deepEqual([...by(f(), 11), ...by(f(), 12)], []);
  w(path.join(repo, '.gitignore'), ''); assert.equal(by(f(), 12).length, 1);
});

// "Run only the covering tests, see CLAUDE.md" is a copy with a pointer behind it, and was passed over; a pointer by its whole path or as a link was called a copy
test('check 6 reads what a memory line says itself: the heading a pointer quotes is no copy, however it names the file; the rule in the line\'s own words is one, also with "see <file>" behind it', () => {
  const { p, repo, home, mem } = fx(), at = `${fwd(repo)}/AGENTS.md`, copies = p1 => by(staticChecks(discover(p, { home, git: false }), { project: p, home }), 6).filter(x => fwd(x.places[0].file).endsWith('/points.md')).map(x => x.places[0].line - p1);
  const lines = [`Notes: see AGENTS.md, "${RULE}".`, `Notes: see ${at}, "${RULE}".`, `Notes: see \`${at.replace(/\//g, '\\')}\`, "${RULE}".`, `Notes: see [AGENTS.md](${at}), "${RULE}".`, `Notes: see [${RULE}](AGENTS.md).`, `You must know this: see AGENTS.md, "${RULE}".`,
    `${RULE}, see AGENTS.md.`, `The owner: "${RULE}".`, `The owner: "${RULE}", see other.md.`];
  w(path.join(mem, 'points.md'), ['---', 'type: project', 'modified: 2026-11-01', '---', ...lines, ''].join('\n'));
  assert.deepEqual(copies(4), [7, 8, 9]);
});

test('prose checks 14-19 and agents / hooks / harness checks 21-23 (keys only, never a hook value)', () => {
  const { p, home, items } = fx();
  const f = staticChecks(discover(p, { home, git: false }), { project: p, home, items, harness: [{ family: 'claude', label: 'Claude Code', verified: { version: '2.1.314', date: '2026-11-13' } }, { family: 'codex', label: 'Codex' }], versions: { claude: '2.1.400' } });
  const ag = x => /AGENTS\.md$/.test(x.places[0].file) && !/sub/.test(fwd(x.places[0].file));
  assert.ok(by(f, 14).some(ag));
  assert.ok(by(f, 15).some(x => ag(x) && x.places[0].line === 4));
  assert.ok(by(f, 16).some(ag));
  assert.ok(by(f, 17).some(x => ag(x) && x.places[0].line === 6));
  assert.ok(by(f, 18).some(x => ag(x) && x.places[0].line === 7 && /claude-3-opus/.test(x.why)));
  assert.ok(!by(f, 18).some(x => /Fable 5\.2|opus 5\.5/.test(x.why)), 'a catalogue label in prose is its model (models.mjs modelInfo)');
  assert.ok(by(f, 19).some(ag));
  assert.ok(by(f, 21).some(x => /rev\.md$/.test(x.places[0].file) && /model/.test(x.why)));
  assert.ok(by(f, 22).some(x => /Stop/.test(x.why) && x.severity === 'high'));
  assert.ok(by(f, 22).some(x => /PreToolUse/.test(x.why) && /prompt/.test(x.why)));
  assert.ok(!JSON.stringify(f).includes('SECRET-VALUE') && !JSON.stringify(f).includes('gone.mjs'));
  assert.ok(by(f, 23).some(x => /Codex/.test(x.why)));
  assert.ok(by(f, 23).some(x => /2\.1\.400/.test(x.why) && x.severity === 'medium'));
  assert.ok(!by(f, 23).some(ag), 'a harness finding never sits on a project file (bug 3)');
  assert.ok(!f.some(x => x.check === 20), 'check 20 is P5');
});

// the worked example in prompts/CHECKIN.md stood among "3 history lines", and its three lane names were to be deleted: another project has closed lanes of those names
test('checks 16 and 17 leave out an indented example under a list item, but no nested list; the count says what it counts', () => {
  const { p, repo, home, items } = fx();
  w(path.join(repo, 'AGENTS.md'), ['# Agents', '- Write ids bare (RUN-146). Example:', '', '      RUN-146 measured old-lane-7.', '      - old-lane-7: 2.4 s on 2026-01-02', '', '      Briefs: `notes/old-lane-7/`',
    '  An open question is no longer asked twice.', '', '  - after a blank line, but no example: old-lane-7', ''].join('\n'));
  const f = staticChecks(discover(p, { home, git: false }), { project: p, home, items }), at = n => by(f, n).filter(x => fwd(x.places[0].file).endsWith('/repo/AGENTS.md')).map(x => [x.places.map(y => y.line), x.why]);
  assert.deepEqual(at(16), [[[2, 8], '2 line(s) with a date, a run id, "was X" or "no longer" in an always-loaded file']]);
  assert.deepEqual(at(17), [[[10], 'names lane old-lane-7, which the records show closed']]);
});

// "delete the line, or move it to the lane's notes" stood for 27 days at a rule in force (wait for the background task you started): all it had of the closed lane was the case it came from, in brackets
test('check 17: a closed lane named in brackets is where a rule comes from, no finding, also where the bracket goes over the line; at a line that names one outside, neither way gives up a rule', () => {
  const { p, repo, home, items } = fx();
  w(path.join(repo, 'AGENTS.md'), ['# Agents', '- Wait for a task you started: its run ends with no result (old-lane-7 RUN-296 (the second), 2026-11-19). Record the result.', '- Never leave a lock behind (one held the merges for an hour,',
    '  old-lane-7 RUN-9), and say who holds it.', '- Rebase on old-lane-7 first (it is long).', '- Merge in two steps: a) old-lane-7, b) the rest.', '- Say it once (it was told', '  to old-lane-7 and', '  its merge run), then stop.', '- A bracket that nobody closes (as here', '- hides no line after it: old-lane-7.', ''].join('\n'));
  const xs = by(staticChecks(discover(p, { home, git: false }), { project: p, home, items }), 17).filter(x => fwd(x.places[0].file).endsWith('/repo/AGENTS.md'));
  assert.deepEqual(xs.map(x => [x.places[0].line, x.fix.action, x.fix.ways]), [5, 6, 11].map(n => [n, "take the lane's name out, or move the line to the lane's notes if it is only about that lane", ["Take the lane's name out", 'Move it: it is only about that lane']]));
});

// "13 never line(s): bind the rule with a hook" counted a line that only says where the rule stands
test('check 19 counts no line whose only "never" is the heading a pointer quotes', () => {
  const { p, repo, home } = fx();
  w(path.join(repo, 'AGENTS.md'), ['# Agents', '- Settings folders when testing: see sub/CLAUDE.md, "Never read or write the real settings folders".', '- Never touch them by hand: see sub/CLAUDE.md, "Settings folders".', '- The owner said "never do that again".', ''].join('\n'));
  assert.deepEqual(by(staticChecks(discover(p, { home, git: false }), { project: p, home }), 19).find(x => fwd(x.places[0].file).endsWith('/repo/AGENTS.md')).places.map(x => x.line), [3, 4]);
});

test('home checks 24-28 (H2): a rule in a note, a note no index names, an @-imported note, a misplaced nested rule, nested delivery not measured', () => {
  const root = mkTmp('meta-homechk-'), state = mkTmp('meta-homechk-state-'), home = mkTmp('meta-homechk-home-');
  w(path.join(root, 'CLAUDE.md'), '# Root\n@docs/agents/c.md\n\n- `docs/agents/a.md`: read it before you touch the queue.\n');
  w(path.join(root, 'docs', 'agents', 'a.md'), '# A\nThe queue keeps one file per lane.\nYou must run the queue tests first.\n');
  w(path.join(root, 'docs', 'agents', 'b.md'), '# B\nBackground only.\n');
  w(path.join(root, 'docs', 'agents', 'c.md'), '# C\nImported.\n');
  w(path.join(root, 'web', 'CLAUDE.md'), '# Web\nNever edit `engine/lib/x.mjs` by hand.\nNever reformat `web/app.js` in a fix.\nNever touch `gone/none.mjs`.\n');
  w(path.join(root, 'engine', 'lib', 'x.mjs'), '// x\n'); w(path.join(root, 'web', 'app.js'), '// app\n');
  const p = { name: 'h', root: fwd(root), state }, f = staticChecks(discover(p, { home, git: false }), { project: p, home });
  const one = (n, re) => { const xs = by(f, n).filter(x => !re || re.test(x.places[0].file)); assert.equal(xs.length, 1, `check ${n}`); return xs[0]; };
  for (const n of [24, 25, 26, 27, 28]) assert.ok(CHECKS[n].title.includes(['rule-in-note', 'note-no-index', 'note-imported', 'nested-misplaced', 'nested-not-delivered'][n - 24]), `check ${n} carries its plan name`);
  const rin = one(24);
  assert.match(rin.places[0].file, /docs\/agents\/a\.md$/); assert.equal(rin.places[0].line, 3); assert.match(rin.fix.action, /move the rule/);
  assert.match(one(25).places[0].file, /docs\/agents\/b\.md$/);
  const imp = one(26);
  assert.match(imp.places[0].file, /\/CLAUDE\.md$/); assert.equal(imp.places[0].line, 2); assert.match(imp.places[1].file, /docs\/agents\/c\.md$/, 'the note is the second place');
  assert.ok(!by(f, 25).some(x => /c\.md$/.test(x.places[0].file)), 'an imported note is check 26, not also 25');
  const mis = one(27);
  assert.match(mis.places[0].file, /web\/CLAUDE\.md$/); assert.equal(mis.places[0].line, 2, 'only the line that names a path outside web/; a path inside or one that exists nowhere is no finding');
  const nd = one(28, /web\/CLAUDE\.md$/);
  assert.equal(nd.severity, 'count'); assert.equal(nd.why, 'not measured: no record says which runs changed files in web/');
  // the load record counts the runs that got the file; the finding is the same one when the count moves
  const seen = n => { const rows = discover(p, { home, git: false }); rows.find(r => /web\/CLAUDE\.md$/.test(r.path)).record = { loaded: n, runs: 30, days: 7 }; return staticChecks(rows, { project: p, home }).find(x => x.check === 28 && /web\/CLAUDE\.md$/.test(x.places[0].file)); };
  assert.equal(seen(12).why, 'not measured: 12 of 30 runs got CLAUDE.md in 7 days, but no record says which runs changed files in web/'); assert.equal(seen(12).id, nd.id); assert.equal(seen(13).id, nd.id);
});

test('check 23 sits on the adapter that holds the rules, at its family line (bug 3: it sat on AGENTS.md L1)', () => {
  const { p, home, items } = fx();
  const f = staticChecks(discover(p, { home, git: false }), { project: p, home, items, harness: harnessRows().map(h => ({ ...h, verified: null })) });
  const gem = by(f, 23).find(x => /Gemini/.test(x.why));
  assert.match(gem.places[0].file, /engine\/lib\/harness\/cli\.mjs$/); assert.match(gem.fix.action, /in cli\.mjs/);
  const line = fs.readFileSync(gem.places[0].file, 'utf8').split(/\r?\n/)[gem.places[0].line - 1];
  assert.match(line, /family: 'gemini'/);
  assert.match(by(f, 23).find(x => /Claude Code/.test(x.why)).places[0].file, /harness\/claude\.mjs$/);
});

test('Context (the checks page, Per file) shows findings in place (severity chips, counts, fix) and the managed line: how many of the findings before the last change are gone, and since when', () => {
  const { p, home, repo } = fx();
  const scan = at => instructionsView(p, { home, git: false, standing: null, remember: true, now: Date.parse(at) }), v = scan('2026-11-14T10:00:00Z');
  assert.ok(v.findings.length > 10 && v.managed.files === v.rows.length);
  assert.equal(v.managed.memory.worker, 'off');
  const { rows } = insPart(v, 'files'), html = ['role', 'file', 'growing', 'checkins', 'checks'].map(sub => renderTab('context', { ...v, rows, sub, limit: 1000 }, {})).join('');   // META-UX-BUILD S4: the checks page + Per file
  assert.match(html, /id="ins-managed"/);
  assert.match(html, /files scanned/); assert.doesNotMatch(html, /fixed since/, 'the first scan has nothing to compare with');
  assert.match(html, /memory loaded by/);
  assert.match(html, /chip bad">high/);
  assert.match(html, /id="ins-findings"/);
  // DEC-273: one row per file x check (count + the check's title), its lines in an expandable list - not one row per line
  const groups = new Set(v.findings.flatMap(f => f.places.filter(q => q.file).map(q => `${q.file}|${f.check}`)));   // listed under every file it has a place in
  assert.equal((html.match(/class="insgroup/g) || []).length, groups.size);
  assert.ok(groups.size < v.findings.length, 'the toy has a check with several lines in one file');
  assert.match(html, /<details class="insgroup[^"]*"><summary>[\s\S]*?C\d+[\s\S]*?<\/summary>/);
  assert.ok(v.findings.every(f => f.surface), 'each finding carries its check title');
  assert.ok(html.includes(`Checks 1-${Math.max(...Object.keys(CHECKS).map(Number), 20)} (free, no model call). Read-only: a finding names the fix, nothing is edited.`), 'the card names every check that runs, 20 (never read) too');
  // each file row names its open findings (a chip)
  const r1 = rows.find(r => r.findings > 0);
  assert.match(html, new RegExp(`id="ins-row-${r1.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[\\s\\S]*?${r1.findings} finding`));
  assert.ok(html.includes(v.findings[0].fix.action.slice(0, 20).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')));
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Agents\nRun the tests.\n');
  const v2 = scan('2026-11-20T10:00:00Z'), v3 = scan('2026-12-01T10:00:00Z');   // v3: nothing changed since v2
  assert.ok(v2.managed.fixed > 0 && v2.managed.open < v.managed.open);
  // "2 fixed since the last scan (2026-12-08 18:11Z)" stood on a page whose last scan was minutes old: the time is that of the findings compared with
  for (const x of [v2, v3]) {
    assert.match(renderTab('context', { ...x, sub: 'checks' }, {}), new RegExp(` · ${x.managed.fixed} fixed since (?:2026-)?11-14 10:00 · memory loaded by `));
    assert.match(formatInstructions(x), new RegExp(`findings open, ${x.managed.fixed} fixed since 14 Nov 10:00; memory: `));
  }
});

// "memory loaded by check-ins, chat": the chat works in the project's state folder, which lay in another repository's checkout, and all its sessions held that one's index
test('the managed line names the chat among those that load the project\'s memory only where its work folder, the state, is in the project\'s own repository', () => {
  const { p, home, repo, mem } = fx(), said = state => { fs.mkdirSync(state, { recursive: true }); const v = instructionsView({ ...p, state }, { home, git: false, standing: null, ages: false });
    return [renderTab('context', { ...v, sub: 'checks' }, {}).match(/memory loaded by ([^]*?)<div/)[1].replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").trim(), formatInstructions(v).match(/; memory: (.*)/)[1], v.rows.filter(r => r.kind === 'memory').map(r => [whoLoads(r), !!r.some_roles].join('; some roles: '))[0]]; };
  assert.deepEqual(said(path.join(repo, 'state', 'kestrel')), ['check-ins, chat (off: workers, merge runs)', 'worker off, merge off, checkin on, chat on', 'every Claude session with memory on; some roles: true']);
  const other = ['check-ins (off: workers, merge runs; not the chat: it works in another folder)', 'worker off, merge off, checkin on, chat on (in another folder)', 'every Claude session with memory on except the chat; some roles: true'];
  assert.deepEqual(said(p.state), other);
  fs.rmSync(mem, { recursive: true }); assert.deepEqual(said(p.state), [...other.slice(0, 2), undefined], 'a project with no memory yet: the chat would not get it either');
});

// an empty MEMORY.md took the findings on the topic files beside it along: no session can find those, and nothing said so
test('an empty MEMORY.md is listed, with its findings, while topic files stand beside it; alone it is in no list', () => {
  const { p, home, mem } = fx(); w(path.join(mem, 'MEMORY.md'), '');
  const rows = () => discover(p, { home, git: false }), listed = () => rows().filter(r => /^memory/.test(r.kind)).map(r => r.name).sort();
  assert.deepEqual(listed(), ['MEMORY.md', 'norn-paused-2026-11-09.md', 'ok.md', 'orphan.md']);
  assert.deepEqual(by(staticChecks(rows(), { project: p, home }), 4).map(x => x.why), ['norn-paused-2026-11-09.md', 'ok.md', 'orphan.md'].map(n => `topic file ${n} is in no index`));
  for (const n of listed().slice(1)) fs.rmSync(path.join(mem, n)); assert.deepEqual(listed(), []);
});

// the pages said "every full check-in; opened by 362 worker runs in 30 d" and "with memory on except the chat", the command "check-ins" and "every session"
test('norn instructions says who loads a file in the words of the pages, and which worker runs opened it', () => {
  const { p, home } = fx(); w(path.join(p.project_dir, 'rules', 'RULES.md'), '# Rules\n');
  const v = instructionsView({ ...p, rules_read_whole: [path.join(p.project_dir, 'rules', 'RULES.md')] }, { home, git: false, standing: null, ages: false }), line = re => formatInstructions(v).split('\n').find(l => re.test(l)).replace(/ {2,}/g, '|').split('|');
  v.rows.find(r => r.name === 'RULES.md').worker_opens = { n: 362, days: 30 };
  assert.equal(line(/MEMORY\.md$/)[0], 'every Claude session with memory on except the chat');
  const rules = line(/RULES\.md/); assert.deepEqual([rules[0], rules.at(-1).split('/').at(-1)], ['every full check-in', 'RULES.md (opened by 362 worker runs in 30 d)']);
});

// META-TEND P1-VISUAL (REPORT 5.3 views 2, 3, 5): the shared stack / bars widgets and the three pictures on real view data
test('the shared widgets (widgets.mjs, one set): stack = one bar of parts + a plain-word legend; bars = one labelled bar per row', async () => {
  const { stack, bars } = await import('../engine/dash/widgets.mjs');
  const s = stack([{ key: 'base', label: 'harness base', value: 300 }, { key: 'memory', label: 'memory <index>', value: 100 }, { key: 'skills', label: 'empty', value: 0 }], { fmt: n => `~${n}` });
  assert.match(s, /role="img" aria-label="harness base ~300, memory &lt;index&gt; ~100"/);
  assert.match(s, /class="insseg seg-base" style="width:75\.00%"/);
  assert.match(s, /class="insseg seg-memory" style="width:25\.00%"/);
  assert.doesNotMatch(s, /empty/, 'a zero part is left out of bar and legend');
  assert.match(s, /class="small inslegend"[\s\S]*harness base ~300/);
  const b = bars([{ label: 'lines', value: 105, cls: 'over' }, { label: 'size', value: 20, cls: 'st-fresh' }], { fmt: v => `${v} %`, max: 100 });
  assert.equal((b.match(/<li>/g) || []).length, 2);
  assert.match(b, /class="bar over"><i style="width:100\.0%"/, 'over the max = full, coloured');
  assert.match(b, /class="bar st-fresh"><i style="width:20\.0%"/);
  assert.match(b, /105 %/);
});

test('Context sits in Health beside Usage; the tab draws what one session loads, the file map and the memory map', () => {
  const { p, home, mem } = fx();
  // one main-tree session read ok.md through the Read tool (last opened); a worktree session mentioning orphan.md in prose does not count
  const proj = path.dirname(mem);
  w(path.join(proj, 's1.jsonl'), JSON.stringify({ type: 'assistant', timestamp: '2026-11-10T08:00:00Z', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: path.join(mem, 'ok.md') } }] } }) + '\n'
    + JSON.stringify({ type: 'user', timestamp: '2026-11-10T08:01:00Z', message: { content: 'see memory/orphan.md' } }) + '\n');
  const standing = { window_days: 7, roles: [], days: [], method: 'm', parts: {
    worker: { run: 'RUN-1', method: 'request', total: 1000, parts: [{ key: 'base', label: 'harness base prompt + tool schemas', ours: false, tokens: 700 }, { key: 'claude_md', label: 'CLAUDE.md / AGENTS.md chain', ours: true, tokens: 300 }, { key: 'memory', label: 'memory index', ours: true, tokens: 0 }] },
    chat: { run: 'chat', method: 'request', total: 2000, parts: [{ key: 'base', label: 'harness base prompt + tool schemas', ours: false, tokens: 1500 }, { key: 'memory', label: 'memory index', ours: true, tokens: 500 }] } } };
  const v = instructionsView(p, { home, git: false, standing, now: Date.parse('2026-11-14T12:00:00Z') });
  assert.deepEqual(MORE.find(g => g[0] === 'Health')[1], ['spend', 'slop', 'tests', 'code', 'context'], 'Context in Health beside Spend, Slop, Tests and Code (UX review 2)');
  assert.ok(!MORE.find(g => g[0] === 'History')[1].includes('context'));
  // file map data: every file a session's start loads has its loads per day, a file a run opens or gets later none without a record; one state of four
  assert.ok(v.rows.every(r => (typeof r.loads_day === 'number') === !['on-read', 'on-demand'].includes(r.load) && ['fresh', 'stale', 'conflict', 'generated-stale'].includes(r.map_state)));
  assert.equal(v.rows.find(r => r.name === 'AGENTS.md' && /repo\/AGENTS\.md$/.test(r.path)).map_state, 'conflict', 'a memory line restates it (check 6)');
  // memory map: index -> topics, broken links, entries in no index, the gauge, last opened / changed
  const m = v.memory_map;
  assert.ok(m && m.lines > 200 && m.max_lines === 200 && m.max_kb === 25);
  assert.deepEqual(m.broken.map(x => x.file), ['gone.md']);
  assert.deepEqual(m.orphans.map(x => x.name), ['orphan.md']);
  const ok = m.topics.find(t => t.name === 'ok.md');
  assert.ok(ok.linked >= 1 && ok.opened === '2026-11-10T08:00:00Z');
  assert.equal(m.topics.find(t => t.name === 'orphan.md').opened, null, 'a prose mention is not an open');
  const html = ['role', 'file', 'growing', 'checkins', 'checks'].map(sub => renderTab('context', { ...v, sub, limit: 1000 }, {})).join('');   // META-UX-BUILD S4: every Context view; nothing removed, only moved
  // view 2: one stacked bar per role, the memory switch per role
  assert.match(html, /id="ins-loads"/);
  assert.match(html, /controller \/ chat[\s\S]*?memory on[\s\S]*?class="wstack"/);
  assert.match(html, /workers[\s\S]*?memory off/);
  assert.match(html, /merge runs[\s\S]*?no session measured/);
  // view 3: blocks grouped by load class, coloured by state, a click opens the file
  assert.match(html, /id="ins-filemap"/);
  for (const g of ['every run', 'in a folder', 'on demand', 'per role']) assert.ok(html.includes(g), g);   // H2: the groups name the homes
  assert.match(html, /class="fmblk st-conflict"[^>]*data-ins="/);
  // view 5: the memory map
  assert.match(html, /id="ins-memory"/);
  assert.match(html, /200 lines/); assert.match(html, /25 KB/);
  assert.match(html, /gone\.md[\s\S]*?missing/);
  assert.match(html, /orphan\.md/);
  assert.match(renderTab('context', { ...v, memory_map: null, sub: 'checks' }, {}), /id="ins-memory"[\s\S]*?No MEMORY\.md for this repo/, 'no memory folder: said, not hidden');
  // the opened file shows its own findings
  const agents = v.rows.find(r => r.name === 'AGENTS.md' && /repo\/AGENTS\.md$/.test(r.path));
  const own = v.findings.filter(x => x.places.some(p => p.file === agents.path));   // the file part sends its own findings (server docFile)
  const open = renderTab('docs', { groups: [], files: 0, file: agents.id, doc: { ...agents, text: '# Agents', findings: own } }, {});   // META-UX-BUILD S3: the Docs reader
  assert.ok(own.length); assert.match(open, /id="doc-file-findings"[\s\S]*?restates|id="doc-file-findings"[\s\S]*?C\d+/);
});
