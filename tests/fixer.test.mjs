// The drafts a read-only run writes for the owner's rules, each applied from ONE card (doc-findings-view H6, PLAN-HOMES s.7): a guarantor for one
// register row (its brief, the answer checked by code, the card on Docs > Guarantors, its install in the project folder) and the rule register
// itself (its rows drafted in batches, ONE card on Docs > Rules). The run that curates a file: curate.test. Sandbox only (temp dirs, no live state).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { guarantorBrief, guarantorAnswer, proposalCard, keepProposal, proposalCards, installGuarantor, registerDraft, registerBrief, registerAnswer, applyRegisterDraft, registerDraftCard, keepRegisterDraft,
  jobFile, floorPick, unkept, tickFix } from '../engine/lib/fixer.mjs';
import { guarantorKind } from '../engine/lib/slop/homes.mjs';
import { compileHookRule, hookRules, hookRulesDir, refusalsFile } from '../engine/lib/scope.mjs';
import { loadRegister, registerFile } from '../engine/lib/slop/register.mjs';
import { record, loadState } from '../engine/lib/records.mjs';
import { execFileSync } from 'node:child_process';
import { main } from '../engine/bin/norn.mjs';
import { mkTmp } from './helpers/tmp.mjs';
import { fastRepo } from './helpers/git-fast.mjs';
import { fixture } from './helpers/dash-fixture.mjs';

const tmp = p => mkTmp(p), itemIds = brief => [...brief.matchAll(/^- id: (\S+)/gm)].map(m => m[1]);
const STASH_ROW = { id: 'D-no-stash', source: 'CLAUDE.md', heading: 'Git', class: 'mechanical', text: 'Never use `git stash`: its list is shared by every worktree of this repo.' };
const bashCall = command => ({ tool_name: 'Bash', tool_input: { command } });
const STASH_RULE = { id: 'PH-no-stash', on: 'command', program: 'git', args: '^((-C|-c)\\s+\\S+\\s+|-\\S+\\s+)*stash(\\s|$)', needles: ['stash'], rule: 'D-no-stash', say: 'git stash is refused (CLAUDE.md, Git): commit on your branch instead',
  explain: 'every stash subcommand hits, its read-only list and show too: the sentence has no read-only exception',
  fixture: { hit: [bashCall('git stash'), bashCall('bash -c "git stash push -m x"'), bashCall('git -C . stash list')], miss: [bashCall('git log --grep stash'), bashCall('git status')] } };
const jsonAnswer = j => `Here it is.\n\n\`\`\`json\n${JSON.stringify(j, null, 2)}\n\`\`\`\n`;
const skip = (o, k) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k));
// a slop row and its pattern rule in the form the brief asks: a line start is (?<=^|\n), since ^ is the file's start (check.mjs patterns: flag g only)
const SLOP_ROW = { id: 'D-no-pyautogui', source: 'CLAUDE.md', class: 'mechanical', text: 'No `pyautogui` import in the repository.' };
const SLOP_RULE = { id: 'P-no-pyautogui', level: 'BLOCK', kind: 'pattern', title: 'pyautogui imported', patterns: ['(?<=^|\\n)\\s*(?:import|from)\\s+pyautogui\\b'], rule: 'D-no-pyautogui',
  explain: { what: 'a pyautogui import', why: 'CLAUDE.md: no pyautogui import', fix: 'drive the app through its test hooks' }, fixture: { hit: { head: { 'a.py': 'import pyautogui\n' } }, miss: { head: { 'a.py': '# pyautogui is not used\n' } } } };

test('H6: the guarantor brief - read-only, Ready lines, the row, its breaks, the kind picked by code, the schema in the loader\'s own words, the fixture asked', () => {
  const b = guarantorBrief({ project: 'kestrel', row: STASH_ROW, breaks: [{ run: 'RUN-7', at: '2026-12-01T10:00:00Z', tool: 'Bash', target: 'git stash list' }], floor: { model: 'claude-opus-5-5', effort: '' } });
  for (const l of [/^Scope: none$/m, /^Tests: none$/m, /^Builds on: none$/m, /^Done: your FINAL message is the answer/m, /READ-ONLY: write no file/, /worker floor \(claude-opus-5-5 or a stronger Claude model\)/]) assert.match(b, l);
  assert.match(b, /- id: D-no-stash\n {2}source: CLAUDE\.md \(heading "Git"\)\n {2}class: mechanical/);
  assert.match(b, /RUN-7 2026-12-01T10:00Z: Bash `git stash list` \(refused\)/, 'its breaks are the fixture\'s real cases');
  assert.match(b, /## The kind: a hook rule on a command \(on: command\)/, 'the kind is picked by code and stated');
  for (const k of ['say', 'needles', 'fixture', 'program', 'explain']) {
    let m = null; try { compileHookRule({ ...skip(STASH_RULE, k), mode: 'on' }, 'PH-no-stash'); } catch (e) { m = e.message; }
    assert.ok(m && b.includes(m), `the schema line of ${k} is compileHookRule's own message: ${m}`);
  }
  assert.doesNotMatch(b, /- `mode`:/, 'no mode in the answer: Install sets it'); assert.match(b, /No `mode`: Install sets it/);
  for (const l of [/bash -c/, /cmd \/c/, /env X=1/, /git -C <dir>/, /PowerShell/, /read-only form/, /<program> log --grep <word>/, /names the rule's home \(file and heading\)/, /No home path, user name or email/, /run the act the rule forbids "to see"/, /not checkable: <why>/]) assert.match(b, l);
  assert.equal(guarantorKind('Run tests only through the test runner, never by hand.'), null, 'a behaviour names nothing a check matches: not checkable');
  assert.equal(guarantorKind('No `pyautogui` import in the repository.'), 'slop');
});

test('H6: a draft whose fixture fails never becomes a card; a passing one is ONE card (Install on only for an exact-match hard stop, Q1)', () => {
  const state = mkTmp('h6-prop-'), row = STASH_ROW;
  const wrongHit = guarantorAnswer(jsonAnswer({ ...STASH_RULE, fixture: { ...STASH_RULE.fixture, hit: [...STASH_RULE.fixture.hit, bashCall('git status --short')] } }), { row });
  assert.deepEqual([wrongHit.state, proposalCard(wrongHit), keepProposal(state, wrongHit)], ['failed', null, null], 'failed: no card, nothing kept');
  assert.match(wrongHit.why, /^PH-no-stash: the fixture fails: hit .*git status --short.* does not hit/, 'installHookRule\'s message: the first wrong hit');
  const wrongMiss = guarantorAnswer(jsonAnswer({ ...STASH_RULE, fixture: { ...STASH_RULE.fixture, miss: [bashCall('git stash show -p')] } }), { row });
  assert.match(wrongMiss.why, /the fixture fails: miss .*git stash show -p.* hits/, 'then the first wrong miss');
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, mode: 'on' }), { row }).why, /names a mode/);
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, say: 'see ' + ['C:', 'Users', 'someone', 'CLAUDE.md'].join('/') }), { row }).why, /home path, user name or email/);
  assert.match(guarantorAnswer(jsonAnswer(skip(STASH_RULE, 'needles')), { row }).why, /needles must be/);
  assert.match(guarantorAnswer(jsonAnswer({ ...STASH_RULE, on: 'path', paths: ['x/**'] }), { row }).why, /the kind is command/);
  assert.match(guarantorAnswer(jsonAnswer(STASH_RULE) + jsonAnswer(STASH_RULE), { row }).why, /not ONE fenced JSON block \(2\)/);
  const nc = guarantorAnswer('not checkable: it is about what the program does at run time', { row: { ...row, text: 'The app never opens a window in tests.' } });
  assert.deepEqual([nc.state, nc.why], ['not-checkable', 'it is about what the program does at run time']);
  const ok = guarantorAnswer(jsonAnswer(STASH_RULE), { row });
  assert.equal(ok.state, 'card', ok.why);
  assert.deepEqual(proposalCard(ok).actions, ['watch', 'discard'], 'not a hard stop: it starts in watch');
  assert.match(proposalCard(ok).fixture, /3 hit\(s\) hit, 2 miss\(es\) miss/);
  const hard = guarantorAnswer(jsonAnswer(STASH_RULE), { row: { ...row, heading: 'Hard stops' } });
  assert.deepEqual(proposalCard(hard).actions, ['watch', 'on', 'discard'], 'an exact-match hard stop may go on at once (Q1 = A)');
  assert.ok(keepProposal(state, ok)); assert.deepEqual(proposalCards(state).map(c => [c.row, c.id]), [['D-no-stash', 'PH-no-stash']], 'ONE card');
  // a slop rule: its fixture as the check runs it, then the replay of the last 50 merges; unreplayed it is no card
  const srow = SLOP_ROW, P = SLOP_RULE;
  assert.match(guarantorAnswer(jsonAnswer({ ...P, fixture: { ...P.fixture, miss: { head: { 'a.py': 'from pyautogui import x\n' } } } }), { row: srow, replay: () => [] }).why, /P-no-pyautogui: the fixture fails: miss a\.py finds line 1/);
  assert.match(guarantorAnswer(jsonAnswer(P), { row: srow }).why, /no replay of the last 50 merges ran/);
  const s = guarantorAnswer(jsonAnswer(P), { row: srow, replay: r => (assert.equal(r.id, 'P-no-pyautogui'), [{ old: ['a.py:1'] }, { old: [] }, { old: [] }]) });
  assert.deepEqual([s.state, proposalCard(s).would, proposalCard(s).actions], ['card', 'would have stopped 1 of the last 3 merges', ['watch', 'discard']]);
});

test('H6: install writes the rule file and the row\'s link in the project folder, nothing in the repo', () => {
  const proj = mkTmp('h6-proj-'), repo = mkTmp('h6-repo-'), regF = path.join(proj, 'rules', 'slop', 'register.json');
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), '# Git\n\nNever use `git stash`: its list is shared by every worktree of this repo.\n');
  fs.mkdirSync(path.dirname(regF), { recursive: true });
  fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-no-stash', source: 'CLAUDE.md', text: STASH_ROW.text, class: 'mechanical' }] }));
  const snap = d => fs.readdirSync(d, { recursive: true }).sort().map(f => [f, fs.statSync(path.join(d, f)).isFile() ? fs.readFileSync(path.join(d, f), 'utf8') : '/']);
  const before = snap(repo), a = guarantorAnswer(jsonAnswer(STASH_RULE), { row: STASH_ROW });
  assert.throws(() => installGuarantor(proj, a, { mode: 'on' }), /starts in watch: only an exact-match hard stop/);
  assert.throws(() => installGuarantor(proj, wrongOf(a)), /the fixture fails/, 'Install checks again: a tampered proposal is refused');
  const r = installGuarantor(proj, a, { mode: 'watch' });
  assert.deepEqual([r.id, r.kind, r.mode], ['PH-no-stash', 'hook', 'watch']);
  const rf = JSON.parse(fs.readFileSync(path.join(hookRulesDir(proj), 'PH-no-stash.json'), 'utf8'));
  assert.deepEqual([rf.mode, rf.rule], ['watch', 'D-no-stash'], 'the rule file, in watch');
  assert.deepEqual(hookRules(proj).map(x => [x.id, x.mode]), [['PH-no-stash', 'watch']], 'the hook loads it');
  assert.deepEqual(loadRegister(proj).rows[0].guarantor, { kind: 'hook', ids: ['PH-no-stash'] }, 'the row\'s link');
  assert.ok(r.written.every(f => f.startsWith(proj.split(path.sep).join('/'))), `every file written is in the project folder: ${r.written.join(', ')}`);
  assert.deepEqual(snap(repo), before, 'nothing in the repo');
  assert.throws(() => installGuarantor(proj, { ...a, row: { ...a.row, id: 'D-gone' } }), /no register row D-gone/);
});
function wrongOf(a) { return { ...a, rule: { ...a.rule, fixture: { ...a.rule.fixture, miss: [bashCall('git stash')] } } }; }

test('H6: the register draft - found links by code, the rest briefed in batches per file, every quote checked, rows only added, ONE Apply in the project folder', () => {
  const proj = mkTmp('h6-reg-'), repo = mkTmp('h6-regrepo-');
  const claude = ['# Rules', '', 'Run tests only through `norn tests run`, never with node --test.', '', 'Never use `git stash` in any worktree.', '', 'This file was split on 3 December 2026.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), claude);
  const regF = path.join(proj, 'rules', 'slop', 'register.json'); fs.mkdirSync(path.dirname(regF), { recursive: true });
  fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-never-use-git-stash', source: 'CLAUDE.md', text: 'Never use `git stash` in any worktree.', class: 'mechanical' }] }));
  const known = { hook: ['H-tests-direct', 'PH-no-stash'], slop: ['K16'], test: [], ci: [] }, reg = loadRegister(proj);
  const rules = [{ id: 'R-1', unregistered: true, home: { path: path.join(repo, 'CLAUDE.md'), line: 3 }, enforcement: { kind: 'hook', target: 'H-tests-direct' } }];
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: claude }], reg, rules, known, batch: 1 });
  assert.deepEqual(d.filled.map(w => [w.text.slice(0, 20), w.guarantor]), [['Run tests only throu', { kind: 'hook', ids: ['H-tests-direct'] }]], 'the found link is filled by code');
  assert.deepEqual(d.items.map(x => [x.id, x.line, x.hard]), [['S-1', 7, false], ['S-2', 11, true]], 'the rest: uncovered sentences only (a covered one has its row)');
  assert.equal(d.runs, 2, 'at most `batch` sentences a run, one file a run');
  const b = registerBrief({ project: 'kestrel', items: d.batches[1], known, taken: d.taken, run: 2, runs: d.runs });
  assert.deepEqual(itemIds(b), ['S-2']);
  for (const l of [/^Scope: none$/m, /^Tests: none$/m, /^Builds on: none$/m, /READ-ONLY/, /The draft is 2 run\(s\); the owner's Send approves all 2, never more/, /hard stop: always a rule/, /- hook: H-tests-direct, PH-no-stash/, /Never invent one/, /not one of: D-never-use-git-stash/, /file: CLAUDE\.md:11/, /never a file of the repo/]) assert.match(b, l);
  const answer = ['- S-1: prose', '- S-2: prose'].join('\n');
  const a = registerAnswer(answer, { items: d.items, filled: d.filled, taken: d.taken, texts: { 'CLAUDE.md': claude }, known });
  assert.deepEqual(a.prose, { 'CLAUDE.md': ['This file was split on 3 December 2026.'] }, 'a dated note is prose');
  assert.deepEqual(a.rows.map(w => [w.class, w.text.slice(0, 16)]), [['mechanical', 'Run tests only t'], ['unchecked', 'Never edit the u']], 'a hard stop answered prose stays a rule');
  const bad = registerAnswer(['- S-1: rule D-never-use-git-stash proxy how: x', '- S-2: rule D-uplinkhub mechanical hook PH-made-up how: a hook'].join('\n'), { items: d.items, filled: [], taken: d.taken, texts: { 'CLAUDE.md': claude.replace('Never edit the uplinkhub', 'Do not edit the uplinkhub') }, known });
  assert.deepEqual(bad.dropped.map(x => x.id + ': ' + x.why), ['S-1: the id D-never-use-git-stash is taken', 'S-2: the quote is not in CLAUDE.md now'], 'a taken id and a quote that is gone are dropped by name');
  const inv = registerAnswer('- S-2: rule D-uplinkhub mechanical hook PH-made-up how: a hook', { items: d.items.slice(1), texts: { 'CLAUDE.md': claude }, known });
  assert.deepEqual([inv.rows[0].guarantor, inv.dropped[0].why], [undefined, 'guarantor PH-made-up is not a listed id: the row keeps no guarantor'], 'an invented id is never a guarantor');
  const before = fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8'), out = applyRegisterDraft(proj, a), after = loadRegister(proj);
  assert.deepEqual([out.added, out.prose], [2, 1]);
  assert.deepEqual(after.rows.map(w => w.id), ['D-never-use-git-stash', a.rows[0].id, a.rows[1].id], 'rows only added; the old row as it was');
  assert.ok(a.rows.every(w => /^D-[\w-]+$/.test(w.id)));
  assert.equal(fs.readFileSync(path.join(repo, 'CLAUDE.md'), 'utf8'), before, 'nothing in the repo');
  assert.throws(() => applyRegisterDraft(proj, a), /has D-.* already: a draft only adds rows/);
});

test('H6e: the ledger is line-grained, the draft sentence-grained - a ledger rule fills a row only for the one sentence that starts on its line', () => {
  const repo = mkTmp('h6e-reg-'), known = { hook: [], slop: [], test: ['tests/test_plots.py'], ci: [] };
  const doc = ['# Plots', '', 'Ranges are tested. Code-made ranges never draw cheap. Also fixed: x now calls y.', '', 'Plot ranges never jump on a redraw.', ''].join('\n');
  const rules = [3, 5].map((line, i) => ({ id: `R-${i}`, unregistered: true, home: { path: path.join(repo, 'CLAUDE.md'), line }, enforcement: { kind: 'test', target: 'tests/test_plots.py' } }));
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: doc }], rules, known });
  assert.deepEqual(d.filled.map(w => [w.text, w.guarantor]), [['Plot ranges never jump on a redraw.', { kind: 'test', ids: ['tests/test_plots.py'] }]], 'a line with one sentence fills from the ledger as before');
  assert.deepEqual(d.items.map(x => [x.line, x.text]), [[3, 'Ranges are tested.'], [3, 'Code-made ranges never draw cheap.'], [3, 'Also fixed: x now calls y.']], 'three sentences on the ledger line: none takes its guarantor, the run classes them');
});

test('the register draft fills a row with the test its sentence names; one that names a conftest.py goes to the run, which says how it guards or that it does not', () => {
  const known = { hook: [], slop: [], test: ['tests/conftest.py', 'tests/test_plots.py'], ci: [] };
  const d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: 'Fonts come from `tests/conftest.py`.\n\nPlots are held by `tests/test_plots.py`.\n' }], known });
  assert.deepEqual([d.filled.map(w => w.how), d.items.map(x => x.text)], [['found by the scan: test tests/test_plots.py'], ['Fonts come from `tests/conftest.py`.']]);
});

// ---------- doc-findings-view H6b: the launcher - `norn register draft | propose <row>` start the read-only run on the fixer's queue path;
// its end is `norn fix keep RUN-n` (the tick spawns it once): the answer checked by code, ONE card kept; the run held to the worker floor ----------
const H6B_CLAUDE = ['# Rules', '', 'Run tests only through `norn tests run`, never with node --test.', '', 'Never use `git stash` in any worktree.', '', 'This file was split on 3 December 2026.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
const H6B_ROW = 'D-never-use-git-stash';
function h6world({ budget = { max_claude_workers: 0 }, guarantor = null, claude = false, doc = H6B_CLAUDE, rows = [], history = null } = {}) {
  const root = tmp('h6b-'), state = path.join(root, 'state'), repo = path.join(root, 'repo'), pdir = path.join(root, 'proj'), fwd = s => s.split(path.sep).join('/');
  const [top, hard] = history ? [] : doc.split(/(?=## Hard stops)/);   // two register sources: a draft has one run a file here
  fs.mkdirSync(repo, { recursive: true });
  if (history) fastRepo(repo, history, { autocrlf: false });   // a history with merges: a slop rule's replay reads them
  else { fs.writeFileSync(path.join(repo, 'CLAUDE.md'), top); if (hard) fs.writeFileSync(path.join(repo, 'RULES.md'), hard); for (const a of [['init', '-q'], ['add', '.']]) execFileSync('git', a, { cwd: repo, windowsHide: true, stdio: 'ignore' }); }   // the register's repo sources are the tracked files
  const pf = path.join(pdir, 'kestrel.json'), bf = path.join(root, 'budget.json');
  fs.mkdirSync(path.dirname(registerFile(pdir)), { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo), policy: { lanes: {}, executors: { docs: { executor: 'fake', model: 'm', effort: 'low' } } } }));
  fs.writeFileSync(bf, JSON.stringify(budget));
  if (claude) {   // a run on claude needs its exe in machine.json (the cap holds it queued: nothing is spawned)
    fs.mkdirSync(path.join(root, 'local'), { recursive: true });
    fs.writeFileSync(path.join(root, 'local', 'machine.json'), JSON.stringify({ schema: 1, home: fwd(root), claude: { exe: fwd(process.execPath), config_dir: fwd(path.join(root, '.claude')), projects_dir: fwd(path.join(root, '.claude', 'projects')) }, node: fwd(process.execPath), scheduler: { kind: 'cron', name: 'meta', interval_min: 5 }, dash: { port: 0, bind: '127.0.0.1' }, projects: [] }));
  }
  fs.writeFileSync(registerFile(pdir), JSON.stringify({ sources: { repo: ['CLAUDE.md', ...(hard ? ['RULES.md'] : [])] }, rows: [{ id: H6B_ROW, source: 'CLAUDE.md', text: 'Never use `git stash` in any worktree.', class: 'mechanical', ...(guarantor ? { guarantor } : {}) }, ...rows] }));
  const o = [], e = [], run = argv => main([...argv, '--project', pf, '--state', state, '--budget', bf], { META_ROOT: root, META_ROLE: 'owner', META_NO_TICK: '1' }, s => o.push(s), s => e.push(s));
  const files = re => { try { return fs.readdirSync(path.join(state, 'fixer')).filter(f => re.test(f)).sort().map(f => path.join(state, 'fixer', f)); } catch { return []; /* no fixer folder yet: nothing launched, no file */ } };
  const queued = () => Object.values(loadState(state).items).filter(i => i.kind === 'run' && i.state === 'queued');
  // the queue fills a queued run as a new run with the same brief; here the queued one is withdrawn and its run recorded started + ended
  const end = (brief, answer) => {
    for (const q of queued()) record(state, { kind: 'run', ev: 'withdraw', id: q.id, by: 'owner', data: { why: 'the test runs it' } });
    const notes = brief.replace(/\.brief\.md$/, '.md'); fs.writeFileSync(notes, answer);
    const r = record(state, { kind: 'run', ev: 'start', by: 'launcher', data: { lane: 'fixall', stage: path.basename(brief).startsWith('G-') ? 'guarantor' : 'register', kind: 'audit', executor: 'fake', brief, notes } });
    record(state, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { outcome: 'done', exit: 0 } });
    return r.id;
  };
  return { root, state, repo, pdir, pf, project: { state, root: repo, project_dir: pdir }, o, e, run, files, queued, end };
}

test('H6b: norn register draft starts ONE read-only register run on the fixer\'s queue path - a generated brief per batch, a job file, lane fixall stage register; a second start waits', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /QUEUED RUN-\d+ register draft of kestrel: run 1 of 2, 2 sentence\(s\) of CLAUDE\.md, read-only, docs class \(fake m low\)/);
  const briefs = w.files(/^register-.*\.brief\.md$/);
  assert.equal(briefs.length, 1, 'one run at a time: the next batch starts at this one\'s end');
  const b = fs.readFileSync(briefs[0], 'utf8');
  assert.deepEqual(itemIds(b), ['S-1', 'S-2']);
  for (const l of [/^Scope: none$/m, /worker floor \(none\)/, /not one of: D-never-use-git-stash/, /- hook: .*H-tests-direct/]) assert.match(b, l);
  const job = JSON.parse(fs.readFileSync(jobFile(briefs[0]), 'utf8'));
  assert.deepEqual([job.kind, job.batch], ['register', 0]);
  const q = w.queued();
  assert.deepEqual(q.map(r => [r.data.lane, r.data.stage, r.data.kind]), [['fixall', 'register', 'audit']]);
  assert.equal(w.run(['register', 'draft', '--queue']), 2);
  assert.match(w.e.join('\n'), /register run RUN-\d+ is queued \(one at a time\)/);
  assert.equal(w.files(/^register-.*\.brief\.md$/).length, 1, 'the refused start wrote no brief');
});

test('H6b: a register run\'s end is `norn fix keep RUN-n` (the tick spawns it once): the answer joins the draft, the next batch starts, the last checks all and keeps ONE draft card', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const r1 = w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: rule D-tests-runner mechanical hook H-tests-direct how: the test hook refuses node --test\n- S-2: prose\n');
  const calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 1 }; }, tick = (now = Date.now()) => tickFix({ file: w.pf }, w.state, { metaCmd: 'norn.mjs', items: loadState(w.state).items, spawnFn, now });
  assert.equal(tick().length, 1);
  assert.deepEqual(calls[0], ['norn.mjs', 'fix', 'keep', r1, '--project', w.pf, '--state', w.state]);
  assert.equal(tick().length, 0, 'the stamp: no second spawn within 5 minutes');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r1]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r1}: register draft run 1 of 2 answered\\nQUEUED RUN-\\d+ register draft of kestrel: run 2 of 2, 1 sentence\\(s\\) of RULES\\.md`));
  assert.equal(registerDraftCard(w.project), null, 'no card before the last batch');
  assert.equal(tick(Date.now() + 6 * 60000).length, 0, 'a checked run is not kept again');
  const r2 = w.end(w.files(/^register-.*-2\.brief\.md$/)[0], '- S-3: prose\n');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r2]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /register draft checked: 2 row\(s\), 1 prose, 0 dropped: ONE card on Docs > Rules/);
  const c = registerDraftCard(w.project);
  assert.deepEqual([c.rows, c.prose], [2, 1]);
  assert.deepEqual(c.sample.map(x => [x.id, x.class, x.guarantor]), [['D-tests-runner', 'mechanical', { kind: 'hook', ids: ['H-tests-direct'] }], [c.sample[1].id, 'unchecked', null]], 'a hard stop answered prose stays a rule');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r2]), 0);
  assert.match(w.o.join('\n'), new RegExp(`${r2}: already checked`));
});

// H6f (DEC-b-377): between a batch's end and its keep no run is in flight, so the open draft file itself holds a second start
test('H6f: a second register draft is refused while the first is open (its run ended, not kept: fewer answers than batches), naming the open draft and n of m answered', () => {
  const w = h6world();
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: prose\n- S-2: prose\n');
  assert.equal(w.queued().length, 0, 'no run in flight: the in-flight check alone lets a second start through');
  const open = path.basename(w.files(/^register-.*\.draft\.json$/)[0]);
  assert.equal(w.run(['register', 'draft', '--queue']), 2);
  assert.match(w.e.join('\n'), new RegExp(`register draft of kestrel: draft ${open.replace(/\./g, '\\.')} is open \\(0 of 2 answered\\)`));
  assert.equal(w.files(/^register-.*\.draft\.json$/).length, 1, 'the refused start wrote no draft');
});

test('H6f: norn register draft --drop marks the open draft dropped - its keep chains no next batch and keeps no card; a new draft then starts', () => {
  const w = h6world(), drafts = () => w.files(/^register-.*\.draft\.json$/);
  assert.equal(w.run(['register', 'draft', '--drop']), 2);
  assert.match(w.e.join('\n'), /register draft of kestrel: no open draft to drop/);
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const r1 = w.end(w.files(/^register-.*-1\.brief\.md$/)[0], '- S-1: prose\n- S-2: prose\n'), f1 = drafts()[0];
  w.o.length = 0;
  assert.equal(w.run(['register', 'draft', '--drop']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`register draft of kestrel: dropped ${path.basename(f1).replace(/\./g, '\\.')} \\(0 of 2 answered\\)`));
  assert.ok(JSON.parse(fs.readFileSync(f1, 'utf8')).dropped, 'the draft file records the drop');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r1]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r1}: register draft run 1 of 2 answered; the draft was dropped: no next batch, no card`));
  assert.deepEqual([w.queued().length, w.files(/^register-.*-2\.brief\.md$/).length, registerDraftCard(w.project)], [0, 0, null]);
  // the last batch of a draft dropped after its run ended: no card either
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  const f2 = drafts().find(f => f !== f1), b = s => w.files(new RegExp(`^${path.basename(f2, '.draft.json')}-${s}\\.brief\\.md$`))[0];
  assert.equal(w.run(['fix', 'keep', w.end(b(1), '- S-1: prose\n- S-2: prose\n')]), 0, w.e.join('\n'));
  const r2 = w.end(b(2), '- S-3: prose\n');
  assert.equal(w.run(['register', 'draft', '--drop']), 0, w.e.join('\n'));
  assert.equal(w.run(['fix', 'keep', r2]), 0, w.e.join('\n'));
  assert.equal(registerDraftCard(w.project), null, 'a dropped draft keeps no card');
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
});

test('H6b: norn register propose <row> starts the guarantor run of ONE register row (its place, its breaks); its end keeps ONE card, a failing answer none', () => {
  const w = h6world({ guarantor: { kind: 'hook', ids: ['PH-no-stash'] } });
  fs.mkdirSync(path.dirname(refusalsFile(w.state)), { recursive: true });
  fs.writeFileSync(refusalsFile(w.state), JSON.stringify({ at: new Date().toISOString(), run: 'RUN-7', tool: 'Bash', target: 'git stash list', rule: 'PH-no-stash', why: 'w', watch: true }) + '\n');
  assert.equal(w.run(['register', 'propose', 'D-gone', '--queue']), 2);
  assert.match(w.e.join('\n'), /no register row D-gone/);
  assert.equal(w.run(['register', 'propose', H6B_ROW, '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`QUEUED RUN-\\d+ guarantor proposal of ${H6B_ROW}: a hook rule on a command \\(on: command\\), read-only, docs class \\(fake m low\\)`));
  const brief = w.files(new RegExp(`^G-${H6B_ROW}-.*\\.brief\\.md$`))[0], b = fs.readFileSync(brief, 'utf8');
  for (const l of [new RegExp(`# Guarantor proposal - kestrel, rule ${H6B_ROW}`), /places: CLAUDE\.md:5/, /RUN-7 .*Bash `git stash list` \(watch: would have stopped\)/]) assert.match(b, l);
  const rule = { ...STASH_RULE, rule: H6B_ROW };
  const bad = w.end(brief, jsonAnswer({ ...rule, fixture: { ...rule.fixture, hit: [...rule.fixture.hit, bashCall('git status --short')] } }));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', bad]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${bad}: guarantor proposal of ${H6B_ROW} failed: PH-no-stash: the fixture fails: hit .*git status --short`));
  assert.deepEqual(proposalCards(w.state), [], 'a failing answer is no card');
  assert.equal(w.run(['register', 'propose', H6B_ROW, '--queue']), 0, w.e.join('\n'));
  const brief2 = w.files(new RegExp(`^G-${H6B_ROW}-.*\\.brief\\.md$`)).find(f => f !== brief), ok = w.end(brief2, jsonAnswer(rule));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', ok]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${ok}: guarantor proposal PH-no-stash of ${H6B_ROW}: ONE card on Docs > Guarantors`));
  assert.deepEqual(proposalCards(w.state).map(c => [c.row, c.id, c.actions]), [[H6B_ROW, 'PH-no-stash', ['watch', 'discard']]]);
});

test('H6b: the run is raised to the worker floor whatever the docs class routes - a lower Claude model raised, another family on claude at the floor; the brief says the same floor', () => {
  const f = { model: 'claude-opus-5-5', effort: 'high' };
  assert.deepEqual(floorPick({ executor: 'codex', model: 'gpt-5' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'high' }, 'a family the floor cannot rank runs on claude at the floor');
  assert.deepEqual(floorPick({ executor: 'claude', model: 'claude-haiku-5-5', effort: 'low' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual(floorPick({ executor: 'claude', model: 'claude-opus-5-5', effort: 'xhigh' }, f), { executor: 'claude', model: 'claude-opus-5-5', effort: 'xhigh' }, 'at or above the floor: as routed');
  assert.deepEqual(floorPick({ executor: 'fake', model: 'm' }, null), { executor: 'fake', model: 'm' }, 'no floor: as routed');
  const w = h6world({ budget: { max_claude_workers: 0, worker_min_model: 'claude-opus-5-5', worker_min_effort: 'high' }, claude: true });
  assert.equal(w.run(['register', 'draft', '--queue']), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), /docs class \(claude claude-opus-5-5 high\)/);
  assert.match(fs.readFileSync(w.files(/^register-.*\.brief\.md$/)[0], 'utf8'), /worker floor \(claude-opus-5-5 or a stronger Claude model, effort high or higher\)/);
});

test('H6b: the switch asks in the card\'s words - Install off (watch) / on and Discard for a proposal, Apply / Discard for the register draft, Switch a -> b for a guarantor row', async () => {
  const { acts } = await import('../engine/dash/pages/context-acts.mjs');
  const asked = [], sent = [], was = globalThis.prompt, c = { S: { project: 'kestrel', parts: {} }, post: async (u, b) => { sent.push(b); return {}; }, err: () => {}, render: () => {} };
  globalThis.prompt = q => { asked.push(q); return 'why'; };
  try {
    for (const [id, from, to] of [['PH-no-stash', 'proposed', 'watch'], ['PH-no-stash', 'proposed', 'on'], ['PH-no-stash', 'proposed', 'discard'], ['register', 'drafted', 'apply'], ['register', 'drafted', 'discard'], ['PH-no-stash', 'watch', 'on']]) await acts['guarantor-switch']({ dataset: { id, from, to }, disabled: false }, c);
  } finally { globalThis.prompt = was; }
  assert.deepEqual(asked.map(q => q.replace(/: your reason.*$/, '')), ['Install PH-no-stash off (watch)', 'Install PH-no-stash on', 'Discard the proposed guarantor PH-no-stash', 'Apply the register draft', 'Discard the register draft', 'Switch PH-no-stash watch -> on']);
  assert.deepEqual(sent.map(b => [b.from, b.to]), [['proposed', 'watch'], ['proposed', 'on'], ['proposed', 'discard'], ['drafted', 'apply'], ['drafted', 'discard'], ['watch', 'on']], 'the route gets the same from / to');
});

// ---------- doc-findings-view H6-FIX (NOTES `## H6-CHECK` points 2, 4, 7, 12): the answer side and the slop brief, before the first real run ----------
test('H6-FIX: a rule line that does not parse is dropped by name (C10); `none` (C3) and ids with ", " (C4) are read; the made row only for a hard stop answered prose', () => {
  const doc = ['# Rules', '', 'Never use `git stash` in any worktree.', '', 'Prefer short commits.', '', 'Keep the docs plain.', '', '## Hard stops', '', 'Never edit the uplinkhub folder by hand.', ''].join('\n');
  const known = { hook: ['H-tests-direct', 'PH-no-stash'], slop: [], test: [], ci: [] }, d = registerDraft({ files: [{ source: 'CLAUDE.md', side: 'repo', text: doc }], known });
  const S = Object.fromEntries(d.items.map(x => [x.text.split(' ').slice(0, 2).join(' '), x.id])), sid = k => S[k] ?? assert.fail(`no item for ${k}: ${JSON.stringify(S)}`);
  const b = registerBrief({ project: 'kestrel', items: d.items, known, taken: d.taken });
  for (const l of [/no guarantor: leave that part out/, /read the lines around it/]) assert.match(b, l);
  const answer = [`- ${sid('Never use')}: rule D-no-stash mechanical hook PH-no-stash, H-tests-direct how: two hooks`, `- ${sid('Prefer short')}: rule D-short-commits voice none how: a reader judges it`,
    `- ${sid('Keep the')}: rule mechanical hook PH-no-stash how: the hook`, `- ${sid('Never edit')}: prose`].join('\n');
  const a = registerAnswer(answer, { items: d.items, taken: d.taken, texts: { 'CLAUDE.md': doc }, known });
  assert.deepEqual(a.rows.map(w => [w.id, w.class, w.guarantor ?? null, w.how]), [['D-no-stash', 'mechanical', { kind: 'hook', ids: ['PH-no-stash', 'H-tests-direct'] }, 'two hooks'],
    ['D-short-commits', 'voice', null, 'a reader judges it'], [a.rows[2].id, 'unchecked', null, 'a hard stop: always a rule (the run said prose)']]);
  assert.deepEqual(a.dropped, [{ id: sid('Keep the'), why: 'the rule line does not parse: "mechanical hook PH-no-stash how: the hook"' }], 'the run\'s class is never replaced by a made row');
  const hardBad = registerAnswer(`- ${sid('Never edit')}: rule uplinkhub hard`, { items: d.items.filter(x => x.hard), texts: { 'CLAUDE.md': doc }, known });
  assert.deepEqual([hardBad.rows, hardBad.dropped.map(x => x.why)], [[], ['the rule line does not parse: "uplinkhub hard"']], 'a hard stop whose rule line does not parse is dropped by name too');
});

test('H6-FIX: a slop pattern that does not compile is a failed answer, never a throw; a ^ pattern that fires on line 1 only fails its fixture; the card counts the merges it could not run on', () => {
  let bad; assert.doesNotThrow(() => { bad = guarantorAnswer(jsonAnswer({ ...SLOP_RULE, patterns: ['import pyautogui('] }), { row: SLOP_ROW, replay: () => [] }); });
  assert.deepEqual([bad.state, proposalCard(bad)], ['failed', null]);
  assert.match(bad.why, /^P-no-pyautogui: the fixture fails: it could not run \(Invalid regular expression/);
  const anchored = guarantorAnswer(jsonAnswer({ ...SLOP_RULE, patterns: ['^\\s*(?:import|from)\\s+pyautogui\\b'] }), { row: SLOP_ROW, replay: () => [] });
  assert.deepEqual([anchored.state, anchored.why], ['failed', 'P-no-pyautogui: the fixture fails: hit a.py finds nothing'], 'every hit is checked with a line before it: ^ is the file\'s start');
  const ok = guarantorAnswer(jsonAnswer(SLOP_RULE), { row: SLOP_ROW, replay: () => [{ old: ['a.py:2'], unrun: [] }, { old: [], unrun: ['P-no-pyautogui could not run'] }, { old: [], unrun: [] }] });
  assert.equal(proposalCard(ok).would, 'would have stopped 1 of the last 3 merges (it could not run on 1)');
  // the slop brief: the slop lines, none of the command rule's; "none recorded" only where breaks were measured
  const g = guarantorBrief({ project: 'kestrel', row: SLOP_ROW, floor: null });
  for (const l of [/## Its breaks in the last 30 days \(not measured\)/, /`\^` is the file's start/, /\(\?<=\^\|\\n\)/, /`files` and `exclude` do not apply to the fixture/, /`explain\.why` names the rule's home \(file and heading\)/, /no URL/,
    /If this kind cannot express the rule, answer "not checkable: <the kind that could>"/]) assert.match(g, l);
  for (const l of [/bash -c/, /read-only form/, /<program> log --grep/, /`say` names/, /none recorded/]) assert.doesNotMatch(g, l);
  assert.match(guarantorBrief({ project: 'kestrel', row: SLOP_ROW, breaks: [] }), /\(0\)[^\n]*\n {2}- none recorded/);
  assert.match(guarantorBrief({ project: 'kestrel', row: SLOP_ROW, breaks: [{ run: 'RUN-5', at: '2026-12-01T10:00:00Z', target: 'b.py:2 import pyautogui', found: true }] }), /RUN-5 2026-12-01T10:00Z: `b\.py:2 import pyautogui` \(a slop finding\)/);
});

const PY_ROW = { id: SLOP_ROW.id, source: 'CLAUDE.md', text: SLOP_ROW.text, class: 'mechanical' }, PY_DOC = H6B_CLAUDE.replace('## Hard stops', `${SLOP_ROW.text}\n\n## Hard stops`);
test('H6-FIX: a slop proposal through `norn fix keep` - its breaks are the row\'s slop findings, keep replays the rule over the repo\'s merges and keeps ONE card', () => {
  const py = 'import os\nimport pyautogui\n';
  const w = h6world({ rows: [{ ...PY_ROW, guarantor: { kind: 'slop', ids: ['K-pyautogui'] } }], history: [{ ref: 'main', msg: 'base', files: { 'CLAUDE.md': PY_DOC } },
    { ref: 'feat/x', from: 0, msg: 'x', files: { 'a.py': py } }, { ref: 'main', from: 0, merge: [1], msg: 'merge x', files: { 'a.py': py } }] });
  fs.mkdirSync(path.join(w.state, 'slop'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'slop', 'checks.jsonl'), JSON.stringify({ branch: 'norn/b/x', run: 'RUN-5', at: new Date().toISOString(), findings: [{ rule: 'K-pyautogui', file: 'b.py', line: 2, snippet: 'import pyautogui', fp: 'f1', new: true }, { rule: 'K-other', file: 'c.py', line: 1, snippet: 'x', fp: 'f2', new: true }, { rule: 'K-pyautogui', file: '*', line: 0, snippet: 'could-not-run', fp: 'f3', new: true, unrun: true }] }) + '\n');
  assert.equal(w.run(['register', 'propose', PY_ROW.id, '--queue']), 0, w.e.join('\n'));
  const brief = w.files(/^G-D-no-pyautogui-.*\.brief\.md$/)[0], b = fs.readFileSync(brief, 'utf8');
  for (const l of [/## Its breaks in the last 30 days \(1\)/, /RUN-5 .*`b\.py:2 import pyautogui` \(a slop finding\)/, /## The kind: a slop pattern rule/]) assert.match(b, l);
  const r = w.end(brief, jsonAnswer(SLOP_RULE));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 0, w.e.join('\n'));
  assert.match(w.o.join('\n'), new RegExp(`${r}: guarantor proposal P-no-pyautogui of D-no-pyautogui: ONE card on Docs > Guarantors \\(would have stopped 1 of the last 1 merges\\)`));
  assert.deepEqual(proposalCards(w.state).map(c => [c.row, c.id, c.would]), [['D-no-pyautogui', 'P-no-pyautogui', 'would have stopped 1 of the last 1 merges']]);
});

test('H6-FIX: a check that throws in `norn fix keep` marks the job failed, so the tick never spawns keep for it again; a row with no guarantor has its breaks not measured', () => {
  const w = h6world({ rows: [PY_ROW], doc: PY_DOC });   // a repo with no commit: the replay's git log throws
  assert.equal(w.run(['register', 'propose', PY_ROW.id, '--queue']), 0, w.e.join('\n'));
  const brief = w.files(/^G-D-no-pyautogui-.*\.brief\.md$/)[0];
  assert.match(fs.readFileSync(brief, 'utf8'), /## Its breaks in the last 30 days \(not measured\)\n {2}- not measured: the row has no hook or slop guarantor/);
  const r = w.end(brief, jsonAnswer(SLOP_RULE));
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 1);
  assert.match(w.o.join('\n'), new RegExp(`${r}: guarantor proposal of D-no-pyautogui: the check threw: git log`));
  assert.deepEqual([JSON.parse(fs.readFileSync(jobFile(brief), 'utf8')).checked.state, proposalCards(w.state)], ['failed', []]);
  assert.deepEqual(unkept(loadState(w.state).items), [], 'checked: the tick spawns no second keep');
  w.o.length = 0;
  assert.equal(w.run(['fix', 'keep', r]), 0);
  assert.match(w.o.join('\n'), /already checked .*: failed\)/);
});

// slop-rules-ui S2 row 6: one writer of overrides.json - Install of a slop proposal and the switch route go through check.mjs overridePlan
test('S2: installGuarantor and the switch route leave the same bytes in overrides.json for the same change (one writer)', async () => {
  const seed = dir => { const d = path.join(dir, 'rules', 'slop'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'overrides.json'), '{"K16":{"level":"WARN"}}');
    fs.writeFileSync(registerFile(dir), JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [SLOP_ROW] })); return path.join(d, 'overrides.json'); };
  const a = guarantorAnswer(jsonAnswer(SLOP_RULE), { row: SLOP_ROW, replay: () => [] });
  assert.equal(a.state, 'card', a.why);
  const proj = mkTmp('s2-one-writer-'), of = seed(proj);
  installGuarantor(proj, a, { mode: 'watch' });
  const viaInstall = fs.readFileSync(of, 'utf8');
  assert.deepEqual(JSON.parse(viaInstall), { K16: { level: 'WARN' }, 'P-no-pyautogui': { shadow: true } });
  const f = await fixture();
  try {
    const of2 = seed(f.pa.project_dir);
    installGuarantor(f.pa.project_dir, { ...a, on_ok: true }, { mode: 'on' });
    assert.equal(JSON.parse(fs.readFileSync(of2, 'utf8'))['P-no-pyautogui'], undefined, 'on is the rule file\'s own state: no patch entry');
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'P-no-pyautogui', from: 'on', to: 'watch', why: 'watch it first' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(fs.readFileSync(of2, 'utf8'), viaInstall, 'the same bytes');
  } finally { await f.done(); }
});

// doc-findings-view H6 (PLAN-HOMES s.4): a checked proposal is ONE card on Docs > Guarantors; its buttons ride on the switch route (from
// proposed): Install on is refused unless Q1 allows it, Install off writes the rule file (watch) and the row's link in the project folder
// with ONE decision, nothing in the repo; the card ends. The register draft's card (Docs > Rules) applies the same way (id register, from drafted).
test('H6: install from the proposal card - the rule file and the row\'s link in the project folder, one decision, nothing in the repo; the register draft applies as ONE card', { timeout: 240000 }, async () => {
  const f = await fixture();
  try {
    const bash = command => ({ tool_name: 'Bash', tool_input: { command } }), row = { id: 'D-no-stash', source: 'CLAUDE.md', class: 'mechanical', text: 'Never use `git stash` in a worktree.' };
    const rule = { id: 'PH-no-stash', on: 'command', program: 'git', args: '^stash( |$)', needles: ['stash'], rule: 'D-no-stash', say: 'git stash is refused (CLAUDE.md, Git): commit on your branch', explain: 'every stash subcommand hits',
      fixture: { hit: [bash('git stash'), bash('bash -c "git stash pop"')], miss: [bash('git log --grep stash')] } };
    const regF = path.join(f.pa.project_dir, 'rules', 'slop', 'register.json'); fs.mkdirSync(path.dirname(regF), { recursive: true });
    fs.writeFileSync(regF, JSON.stringify({ sources: { repo: ['CLAUDE.md'] }, rows: [{ id: 'D-no-stash', source: 'CLAUDE.md', text: row.text, class: 'mechanical' }] }));
    const a = guarantorAnswer('```json\n' + JSON.stringify(rule) + '\n```', { row });
    assert.equal(a.state, 'card', a.why); keepProposal(f.pa.state, a);
    fs.writeFileSync(path.join(f.pa.root, 'CLAUDE.md'), 'Run tests through the runner only.\n\nThis file was split in two.\n');
    const snap = d => fs.readdirSync(d, { recursive: true }).filter(x => !x.split(path.sep).includes('.git')).sort().map(x => [x, fs.statSync(path.join(d, x)).mtimeMs]);
    const before = snap(f.pa.root), decs = () => Object.values(loadState(f.pa.state).items).filter(i => i.kind === 'decision' && ['guarantors', 'register'].includes(i.data?.lane));
    const g = (await f.get('/api/docs?project=kestrel&part=guarantors')).data;
    assert.deepEqual(g.proposals.map(c => [c.id, c.row, c.actions]), [['PH-no-stash', 'D-no-stash', ['watch', 'discard']]], 'ONE card, Install on not offered (not a hard stop)');
    const on = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'proposed', to: 'on', why: 'now' });
    assert.equal(on.status, 400); assert.match(on.data.error, /starts in watch/); assert.equal(decs().length, 0, 'refused: no decision');
    const r = await f.post('/api/guarantor', { project: 'kestrel', id: 'PH-no-stash', from: 'proposed', to: 'watch', why: 'watch it two weeks' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(JSON.parse(fs.readFileSync(path.join(hookRulesDir(f.pa.project_dir), 'PH-no-stash.json'), 'utf8')).mode, 'watch', 'the rule file, in watch');
    assert.deepEqual(JSON.parse(fs.readFileSync(regF, 'utf8')).rows[0].guarantor, { kind: 'hook', ids: ['PH-no-stash'] }, 'the row\'s link');
    assert.deepEqual(decs().map(d => d.data.proposal), [{ id: 'PH-no-stash', row: 'D-no-stash', to: 'watch' }], 'ONE decision');
    assert.ok(r.data.written.every(x => x.startsWith(f.pa.project_dir.split(path.sep).join('/'))), r.data.written.join(', '));
    assert.deepEqual(snap(f.pa.root), before, 'nothing in the repo');
    assert.deepEqual((await f.get('/api/docs?project=kestrel&part=guarantors')).data.proposals, [], 'the card ended');
    // the register draft: ONE card on Rules, Apply adds its rows to the project's register. It waits while its file goes on: a sentence that is gone is neither offered nor added
    const drafted = (id, text) => ({ id, source: 'CLAUDE.md', side: 'repo', text, class: 'unchecked', how: 'nothing checks the words' });
    keepRegisterDraft(f.pa.state, { rows: [drafted('D-old-suite', 'Never start the old suite by hand.'), drafted('D-tests-runner', 'Run tests through the runner only.')], prose: { 'CLAUDE.md': ['The old suite took an hour.', 'This file was split in two.'] }, dropped: [], sides: { 'CLAUDE.md': 'repo' } });
    const card = (await f.get('/api/docs?project=kestrel&part=rules')).data.draft;
    assert.deepEqual([card.rows, card.prose, card.of, card.sample.map(x => x.id)], [1, 1, { rows: 2, prose: 2 }, ['D-tests-runner']]);
    const ap = await f.post('/api/guarantor', { project: 'kestrel', id: 'register', from: 'drafted', to: 'apply', why: 'the rows read right' });
    assert.equal(ap.status, 200, JSON.stringify(ap.data)); assert.equal(ap.data.added, 1);
    const reg = JSON.parse(fs.readFileSync(regF, 'utf8'));
    assert.deepEqual([reg.rows.map(w => w.id), reg.prose], [['D-no-stash', 'D-tests-runner'], { 'CLAUDE.md': ['This file was split in two.'] }], 'rows only added');
    assert.deepEqual(decs().at(-1).data.rows, ['D-tests-runner'], 'the decision names the rows that were added');
    assert.equal((await f.get('/api/docs?project=kestrel&part=rules')).data.draft, null, 'the card ended');
    assert.deepEqual(snap(f.pa.root), before, 'still nothing in the repo');
  } finally { await f.done(); }
});
