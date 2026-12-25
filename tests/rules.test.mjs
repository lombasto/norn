// META-TEND P3: the rule ledger (every must / never rule, ONE declared home, what enforces it, when it last fired), the repeat
// detector (REPORT 3.6: the same correction 2-3+ times -> one approval card with a drafted enforcement), drift (rule vs its hook /
// test / policy line; a rule pointing at code that is gone) and the ladder (REPORT 5.3 view 6) + the counts on the Instructions rows.
// Sandbox only: a fixture repo (git), a fixture home, a fixture state.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { instructionsView } from '../engine/lib/instructions.mjs';
import { repeats, onceTracked } from '../engine/lib/rules.mjs';
import { SEVERITIES, TIERS } from '../engine/lib/advisory.mjs';
import { guardRows } from '../engine/lib/guardview.mjs';
import { renderTab } from '../engine/dash/ui.mjs';
import { rulesPart, docsList, guarantorsPart } from '../engine/dash/docparts.mjs';
import { insPart } from '../engine/dash/insparts.mjs';
import { record } from '../engine/lib/records.mjs';
import { memoryDir } from '../engine/lib/instrchecks.mjs';

after(cleanTmp);
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const fwd = p => p.replace(/\\/g, '/');
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8', windowsHide: true });
const TRAILER = 'Never add attribution trailers to a commit message';

function fx() {
  const state = mkTmp('meta-rules-'), base = path.dirname(path.dirname(state)), repo = path.join(base, 'repo'), home = path.join(base, 'home');
  git(base, 'init', '-q', repo); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  w(path.join(repo, 'AGENTS.md'), ['# Agents',
    `- ${TRAILER}.`,                                                    // 2: prose only, also in rules/common.md (several homes), said again x3
    '- Never run `uv sync` in the main tree.',                         // 3: a deny rule enforces it
    '- You must keep `tests/lean.test.mjs` green before a merge.',     // 4: a test enforces it; CI ran it
    '- Never push to main. <!-- prose-only -->',                       // 5: prose only, by choice
    '- A hook blocks this: never edit the generated views by hand.',   // 6: says a hook, none found (drift)
    '- You must read `docs/gone.md` first.',                           // 7: points at a file that is gone (drift)
    '- You must run the slop check before a merge.',                   // 8: a Norn gate (slop) enforces it; fired at report.json
    '- Never start a long run while `${root}/.superpowers/QUIET` is on.', // 9: a runtime flag file, never tracked (path not found, low)
    ''].join('\n'));
  w(path.join(repo, 'CLAUDE.md'), '@AGENTS.md\n');
  w(path.join(repo, 'rules', 'common.md'), [`${TRAILER}, ever.`, 'Controller hand-off: start no new step past ~270k; hand off at ~300k; never past ~350k. <!-- policy:context.controller -->',
    'SPEED MODE switches (dashboard Settings): A on, B on, C on, D on - an OFF item does not apply. <!-- policy:speed_mode -->', ''].join('\n'));   // the last: a marker the policy no longer writes
  w(path.join(repo, 'tests', 'lean.test.mjs'), '// a test\n');
  w(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ permissions: { deny: ['Bash(uv sync:*)', 'Bash(rm -rf /:*)'] } }, null, 1));
  w(path.join(repo, 'docs', 'gone.md'), '# once here\n');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'init');
  git(repo, 'rm', '-q', 'docs/gone.md'); git(repo, 'commit', '-qm', 'drop docs/gone.md');                    // once tracked, now deleted = gone
  w(path.join(state, 'ci-main.json'), JSON.stringify({ ts: 1, runs: [{ conclusion: 'success', createdAt: '2026-11-13T10:00:00Z', status: 'completed' }, { conclusion: 'failure', createdAt: '2026-11-12T10:00:00Z', status: 'completed' }] }));
  w(path.join(state, 'slop', 'report.json'), JSON.stringify({ day: '2026-11-14', at: '2026-11-14T02:02:32.422Z' }));
  const said = ['no attribution trailers on commits, I said this already', 'again: commits carry no attribution trailers', 'still seeing attribution trailers on commit messages - never add them'];
  said.forEach(t => record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: t, via: 'chat' } }));
  record(state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'ship the island before the beam lane', via: 'chat' } });
  const p = { name: 'kestrel', root: fwd(repo), state, project_dir: path.join(base, 'proj'), rules_read_whole: [path.join(repo, 'rules', 'common.md')], policy: { context: { controller: { no_new_step_k: 90, handoff_k: 110, hard_max_k: 150 } } } };
  return { p, repo, home, state };
}
const view = (f, o = {}) => instructionsView(f.p, { home: f.home, git: false, standing: null, ...o });

test('the rule ledger: one home per rule, its enforcement linked to the real file, when it last fired, unknown said plainly', () => {
  const f = fx(), v = view(f);
  const L = v.rules, at = s => L.rules.find(r => r.text.includes(s));
  assert.ok(L.rules.every(r => /^R-[0-9a-f]{8}$/.test(r.id) && r.home?.path && ['prose', 'repeated', 'enforced', 'retired'].includes(r.state)));
  const tr = at('attribution trailers');
  assert.equal(tr.homes.length, 2, 'the same rule in AGENTS.md and rules/common.md');
  assert.match(tr.home.path, /AGENTS\.md$/, 'the declared home is the root instruction file');
  assert.equal(tr.enforcement.kind, 'prose');
  const uv = at('uv sync');
  assert.equal(uv.enforcement.kind, 'deny');
  assert.match(uv.enforcement.path, /settings\.json$/);
  assert.equal(uv.fired, null, 'no deny log exists: unknown, never guessed');
  assert.equal(uv.state, 'enforced');
  const t = at('lean.test.mjs');
  assert.equal(t.enforcement.kind, 'test');
  assert.match(t.enforcement.path, /tests\/lean\.test\.mjs$/);
  assert.equal(t.fired.at, '2026-11-13T10:00:00Z');
  assert.match(t.fired.what, /CI/);
  const sl = at('slop check');
  assert.equal(sl.enforcement.kind, 'gate');
  assert.equal(sl.fired.at, '2026-11-14T02:02:32.422Z');
  const pm = at('Never push to main');
  assert.equal(pm.enforcement.kind, 'prose');
  assert.equal(pm.enforcement.by_choice, true);
  assert.ok(!pm.text.includes('<!--'), 'the marker is not shown');
  assert.equal(at('Controller hand-off').enforcement.kind, 'gate', 'a policy-generated line is enforced by the policy');
  assert.equal(at('SPEED MODE').enforcement.kind, 'prose', 'a line whose marker the policy no longer writes is a line by hand');
  assert.equal(L.counts.enforced, L.rules.filter(r => r.state === 'enforced').length);
  // every finding is one advisory record
  for (const a of v.rules.advisories) { assert.match(a.id, /^A-[0-9a-f]{10}$/); assert.equal(a.phase, 'P3'); assert.ok(SEVERITIES.includes(a.severity) && TIERS.includes(a.fix.tier)); }
  const keys = v.rules.advisories.map(a => a.key);
  assert.ok(keys.includes('rule-several-homes'), 'hole 5');
  assert.ok(v.rules.advisories.some(a => a.key === 'enforcement-unexplained' && /rm -rf/.test(a.why)), 'hole 2: a deny rule no rule line explains');
  assert.ok(!v.rules.advisories.some(a => a.key === 'enforcement-unexplained' && /uv sync/.test(a.why)));
});

// one of "3 enforced" rules was a part of a sentence on a font folder: "found, not registered: test tests/conftest.py", and no test is in that file
test('a rule is enforced by the test file it names, not by a conftest.py or a helper beside the tests: no suite runs those', () => {
  const f = fx(), md = path.join(f.repo, 'AGENTS.md'), names = { 'The font folder must be set before a window opens': 'tests/conftest.py', 'Every clock must be a fake one': 'tests/helpers/testkit.mjs',
    'A painted label must fit its box': 'tests/test_paint.py', 'Colours must come from the palette': 'src/paint.test.ts', 'A redraw must never move the camera': 'crates/a/src/paint_test.rs' };
  for (const n of Object.values(names)) w(path.join(f.repo, n), 'x\n');
  w(md, fs.readFileSync(md, 'utf8') + Object.entries(names).map(([t, n]) => `- ${t}: \`${n.replace(/\//g, '\\')}\`.\n`).join(''));
  git(f.repo, 'add', '-A'); git(f.repo, 'commit', '-qm', 'paint');
  const v = view(f), rows = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: rulesPart(v) }, {}).split('<tr class="drule"');
  const said = t => rows.find(x => x.includes(t)).match(/data-k="guarantor">([^]*?)<\/td>/)[1].replace(/<[^>]+>/g, '');
  assert.deepEqual(Object.keys(names).map(said), ['not known', 'not known', ...Object.values(names).slice(2).map(n => `not known found, not registered: test ${n}`)]);
});

// two and four different orders stood on the Slop page as "the same rule in 2 / 4 places", with the fix "keep it in <the first>; replace each copy by a pointer": all they shared was the
// relay's header in front of the owner's words
test('the same rule in several places: an order is compared by the owner\'s words, not by the header it was relayed with; a true copy is still found, between two orders and in a file', () => {
  const f = fx(), order = text => record(f.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text, via: 'chat' } }).id, relay = at => `Owner 2026-12-01 ~${at} CST, chat with the directing session on home b, verbatim: `;
  const own = [order(`The options come with the question. ${relay('11:55')}"I must be able to pick one, there were none"`), order(`A typed reply never waits for a check-in. ${relay('12:40')}"i wrote to the controller and nothing came back"`),
    order(`The owner, 2026-11-30, in the Norn chat: a send must feel taken at once`), order(`The owner, 2026-11-30, in the Norn chat: the usage readings must match the account`)];
  const twice = [order(`${relay('13:10')}"Never draw a chart without the unit on its axis"`), order('The owner, 2026-11-30, in the Norn chat: never draw a chart without the unit on its axis')], copy = order(`${relay('14:20')}"never run uv sync in the main tree"`);
  const L = view(f).rules, places = L.advisories.filter(a => a.key === 'rule-several-homes').map(a => a.places.map(p => p.record ?? `${path.basename(p.file)}:${p.line}`));
  assert.deepEqual(places.filter(ps => ps.some(p => [...own, ...twice, copy].includes(p))), [['AGENTS.md:3', copy], twice]);
  assert.deepEqual(own.map(id => L.rules.find(r => r.home.path === `records:${id}`)?.homes.length), [1, 1, 1, 1], 'four orders, four rules');
});

// a rules file held the one-line pointer that the fix asks for, and the row stood on: "the same rule in 2 places, home CLAUDE.md:29"
test('a line that only points to the rule (see <file>, "<its heading>") is the fix, not a second place, and the file it names is the home; a line that says the rule again beside its pointer is a copy', () => {
  const f = fx(), md = path.join(f.repo, 'AGENTS.md'), common = f.p.rules_read_whole[0], add = (file, ...ls) => fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + ls.map(l => `- ${l}\n`).join(''));
  add(md, 'Never read or write the real settings folders when testing.', 'Fixtures: see `rules/common.md`, "Never make a fixture folder by hand in a test".', 'Never write a password into a log or a report.');
  add(common, 'Settings folders when testing or launching: see repo/AGENTS.md, "Never read or write the real settings folders".', 'Never make a fixture folder by hand in a test: the helper removes it.', 'Passwords (see AGENTS.md, "Passwords"): never write a password into a log or a report.');
  const L = view(f).rules, at = p => `${path.basename(p.path ?? p.file)}:${p.line}`, homes = s => L.rules.filter(r => r.text.includes(s)).map(r => r.homes.map(at));
  assert.deepEqual([homes('real settings folders'), homes('fixture folder by hand'), homes('into a log')], [[['AGENTS.md:10']], [['common.md:5']], [['AGENTS.md:12', 'common.md:6']]]);
  assert.deepEqual(L.advisories.filter(a => a.key === 'rule-several-homes').map(a => a.places.map(at)).filter(ps => ps.some(p => /AGENTS\.md:1[012]|common\.md:[456]/.test(p))), [['AGENTS.md:12', 'common.md:6']]);
});

test('drift: a rule that says a hook with none found, a policy line the policy contradicts, a marked line the policy does not write, a rule pointing at a file that is gone', () => {
  const f = fx(), v = view(f), d = v.rules.advisories.filter(a => a.key.startsWith('rule-drift'));
  assert.ok(d.some(a => a.key === 'rule-drift-claim' && a.places[0].line === 6 && /hook/.test(a.why)), 'hole 3: says a hook blocks it, none exists');
  assert.deepEqual(d.filter(a => a.key === 'rule-drift-policy').map(a => a.fix.patch), ['Controller hand-off: start no new step past ~90k; hand off at ~110k; never past ~150k. <!-- policy:context.controller -->'], 'the line says 300k, the policy says 110k; no drift where the policy writes no line');
  assert.ok(d.some(a => a.key === 'rule-drift-path' && a.places[0].line === 7 && /docs\/gone\.md/.test(a.why)), 'hole 4: points at code that is gone');
  // the speed_mode line: its settings are gone, so no Save updates it. In two files it is still one line to take out, not a rule to keep in one home
  const dead = x => x.rules.advisories.filter(a => /SPEED MODE/.test(a.why)).map(a => [a.key, a.fix.ways, a.places.map(p => `${path.basename(p.file)}:${p.line}`)]);
  assert.deepEqual(dead(v), [['rule-drift-marker', ['Delete the line', 'Keep it without the marker'], ['common.md:3']]]);
  const more = w(path.join(f.repo, 'rules', 'more.md'), fs.readFileSync(path.join(f.repo, 'rules', 'common.md'), 'utf8').split('\n')[2] + '\n');
  f.p.rules_read_whole.push(more);
  assert.deepEqual(dead(view(f)), [['rule-drift-marker', ['Delete the line', 'Keep it without the marker'], ['common.md:3', 'more.md:1']]], 'the file git holds first');
});

test('a line that says it is enforced: the writer lock of a worktree is known as what enforces it; a claim the scan finds nothing for says that nothing names it, not that nothing exists', () => {
  const f = fx();
  fs.appendFileSync(path.join(f.repo, 'AGENTS.md'), '- ONE writer per worktree is enforced by "norn run"; never bypass it.\n');   // 10
  const v = view(f), claims = v.rules.advisories.filter(a => a.key === 'rule-drift-claim');
  assert.deepEqual(claims.map(a => a.places[0].line), [6]);
  assert.match(claims[0].why, /^says it is enforced, but no register row names by what, and the scan found no hook, deny rule, test or gate for it: "A hook blocks this/);
  assert.deepEqual(guardRows({ ins: v }).filter(r => r.batch === 'rule-drift-claim|call').map(r => [r.title, r.ways]), [['Says it is enforced, nothing names by what', ['Name what enforces it', 'Drop the claim']]]);
  const r = v.rules.rules.find(x => /ONE writer/.test(x.text));
  assert.deepEqual([r.state, r.enforcement.kind, r.enforcement.target, path.basename(r.enforcement.path), r.fired], ['enforced', 'gate', 'norn run: one writer per worktree', 'wtlock.mjs', null]);
});

test('hole 4 asks git history: a path once tracked and deleted is gone (medium); a path never tracked is "path not found" (low, its own key + label)', () => {
  const f = fx(), v = view(f), adv = v.rules.advisories;
  const gone = adv.find(a => a.key === 'rule-drift-path' && /docs\/gone\.md/.test(a.why));
  assert.equal(gone?.severity, 'medium', 'docs/gone.md was committed, then deleted: gone');
  assert.ok(!adv.some(a => a.key === 'rule-drift-path' && /QUIET/.test(a.why)), 'a never-tracked runtime file is not "code that is gone"');
  const nf = adv.find(a => a.key === 'rule-path-unknown' && a.places[0].line === 9);
  assert.ok(nf, 'the never-tracked path is its own kind');
  assert.equal(nf.severity, 'low', 'lower than gone: it never warns');
  assert.match(nf.why, /QUIET/);
  // doc-findings-view H3: the ladder that labelled them is gone; they are Slop rows and the reader's findings on their file
});

// the check-in prompt's line {{policy}} shows what the policy writes there: the caps are the machine's, the accounts that are on the project's
test('a {{policy}} placeholder shows the line in force: the caps of the machine budget and the accounts that are on; "unset" only for a cap no budget sets', () => {
  const f = fx(); f.p.rules_read_whole.push(w(path.join(f.repo, 'rules', 'checkin.md'), '- {{policy}} <!-- policy:checkin -->\n'));
  Object.assign(f.p, { executors: { ox: { type: 'cli' }, elk: { type: 'cli', enabled: false } }, policy: { ...f.p.policy, fallbacks: { fable_unavailable: 'wait' } } });   // short names: a rule's text is cut at 300 characters
  const line = budget => view(f, { budget }).rules.rules.find(r => r.enforcement.policy === 'checkin')?.text;
  assert.equal(line({ max_claude_workers: 7, max_codex: 0, max_astra: 0, max_sol: 0, weekly_stop_pct: 80, usage_rate_cap_pct_per_h: 1 }),
    'POLICY (generated from the machine budget + project policy on Save): caps 7 Claude / 0 Codex (0 Astra, 0 Sol), 1 writer per lane; weekly guard 80 %, rate cap 1 %/h; a run past 2x its time budget wakes a check-in; critical lanes []; fallback: Fable unavailable -> wait; own-account executors on: ox.');
  assert.match(line({ max_claude_workers: 7 }), /caps 7 Claude \/ unset \(no limit\) Codex/);
});

test('onceTracked: a file that lived only on a merged-in side branch counts (full history, not the simplified one); a never-tracked path does not', () => {
  const base = mkTmp('meta-rules-hist-'), repo = path.join(base, 'r');
  git(base, 'init', '-q', '-b', 'main', repo); git(repo, 'config', 'user.email', 't@t'); git(repo, 'config', 'user.name', 't');
  w(path.join(repo, 'a.txt'), 'a\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'a');
  git(repo, 'switch', '-q', '-c', 'side'); w(path.join(repo, 'old', 'x.md'), 'x\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'add x');
  git(repo, 'rm', '-q', 'old/x.md'); git(repo, 'commit', '-qm', 'drop x');
  git(repo, 'switch', '-q', 'main'); git(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');   // the merge is TREESAME to main
  git(repo, 'branch', '-q', '-D', 'side');                                                               // only reachable through the merge
  assert.equal(onceTracked(fwd(path.join(repo, 'old', 'x.md'))), true, 'tracked once, on the merged side');
  assert.equal(onceTracked(fwd(path.join(repo, '.superpowers', 'QUIET'))), false, 'never tracked');
});

test('the repeat detector: the same correction 3 times -> one ranked approval card with a drafted enforcement; nothing installed', () => {
  const f = fx(), before = fs.readFileSync(path.join(f.repo, '.claude', 'settings.json'), 'utf8');
  const v = view(f), cards = v.rules.cards;
  assert.equal(cards.length, 1, 'one card per cluster; the lone directive is no cluster');
  const c = cards[0];
  assert.equal(c.key, 'rule-repeated');
  assert.equal(c.items.length, 3);
  assert.match(c.why, /3 times/);
  assert.match(c.why, /AGENTS\.md/, 'written, and still broken: it names the line');
  assert.equal(c.fix.tier, 'card');
  assert.match(c.fix.patch, /co-authored-by/i, 'a commit-message rule gets a merge-gate draft');
  assert.equal(c.severity, 'medium');
  const tr = v.rules.rules.find(r => r.text.includes('attribution trailers'));
  assert.equal(tr.state, 'repeated');
  assert.equal(tr.repeats, 3);
  assert.equal(fs.readFileSync(path.join(f.repo, '.claude', 'settings.json'), 'utf8'), before, 'Norn never installs a hook by itself');
  // ranked: a bigger cluster first; unrelated texts never cluster
  const r = repeats([{ id: 'a', text: 'never sleep in the foreground of a worker shell' }, { id: 'b', text: 'again a worker used sleep in the foreground shell' },
    { id: 'c', text: 'commits carry attribution trailers again' }, { id: 'd', text: 'no attribution trailers on commits' }, { id: 'e', text: 'I said: no attribution trailers in commits' },
    { id: 'f', text: 'bake the trees once at load' }]);
  assert.deepEqual(r.map(x => x.members.map(m => m.id).sort()), [['c', 'd', 'e'], ['a', 'b']]);
});

test('retired: a rule gone from the files since the last remembered scan', () => {
  const f = fx();
  view(f, { remember: true });
  fs.writeFileSync(path.join(f.repo, 'AGENTS.md'), fs.readFileSync(path.join(f.repo, 'AGENTS.md'), 'utf8').replace(/^- Never push to main.*\n/m, ''));
  const v = view(f, { remember: true });
  const gone = v.rules.rules.find(r => r.text.includes('Never push to main'));
  assert.equal(gone.state, 'retired');
  assert.ok(gone.retired_at);
});

// doc-findings-view H3: the ladder left Context; Docs > Rules shows every rule once, its home a chip that opens the reader at the line
test('Docs > Rules: every rule once, its home opens the reader at its line; the checks page keeps the repeats cards; chips on the rows', () => {
  const f = fx(), v = view(f), html = ['role', 'file', 'growing', 'checkins', 'checks'].map(sub => renderTab('context', { ...v, ...insPart(v, 'repeats'), sub, limit: 1000 }, {})).join('');
  assert.doesNotMatch(html, /id="ins-ladder"/, 'no ladder on Context');
  assert.match(html, /id="ins-repeats"[\s\S]*3 times[\s\S]*data-act="adv-approve"/);
  const P = rulesPart(v);
  assert.equal(P.n, v.rules.rules.filter(r => r.state !== 'retired').length); assert.equal(new Set(P.rules.map(r => r.id)).size, P.rules.length, 'each rule once');
  const uv = v.rules.rules.find(r => r.text.includes('uv sync'));
  const docs = renderTab('docs', { ...docsList({ v }), sub: 'rules', rules: P }, {});
  assert.match(docs, new RegExp(`data-goins="${uv.home.row}" data-goline="3"`), 'the home chip opens the reader at the line');
  const agents = v.rows.find(r => /AGENTS\.md$/.test(r.path));
  assert.ok(agents.rules.total >= 7 && agents.rules.prose >= 1);
  assert.match(html, new RegExp(`id="ins-row-${agents.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[\\s\\S]*?${agents.rules.total} rules`));
});

// "in Slop" beside a file's findings opens one of them; the scan named only a finding of the checks, so a file with none of those had no row to open
test('a file that only the rule ledger has a finding on: Context counts it, and "in Slop" opens it', () => {
  const f = fx(), solo = fwd(w(path.join(f.repo, '.claude', 'rules', 'solo.md'), `---\npaths: ["tests/**"]\n---\n- ${TRAILER}.\n`)).toLowerCase(), v = view(f);
  const on = xs => xs.filter(a => a.places.some(p => fwd(p.file ?? '').toLowerCase() === solo)).map(a => a.id), r = insPart(v, 'files').rows.find(x => fwd(x.path).toLowerCase() === solo);
  assert.equal(on(v.rules.advisories).length, 1); assert.deepEqual([on(v.findings), r.findings, r.slop.finding], [[], 1, on(v.rules.advisories)[0]]);
});

test('L-19: a corrupt rules.json throws and is not written back (the retired list is kept); a missing one is the first scan', () => {
  const f = fx(), file = path.join(f.state, 'instructions', 'rules.json');
  view(f, { remember: true });
  assert.ok(fs.existsSync(file), 'a remembered scan keeps its rules');
  fs.writeFileSync(file, '{ torn');
  assert.throws(() => view(f, { remember: true }), SyntaxError);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ torn', 'never overwritten after a failed read');
});

// doc-findings-view H1: the ledger reads the register (PLAN-HOMES s.2): a rule is a row or an unregistered line; drift as advisories with places
function withRegister(rows, extra = '') {
  const f = fx();
  w(path.join(f.repo, 'AGENTS.md'), fs.readFileSync(path.join(f.repo, 'AGENTS.md'), 'utf8') + extra);
  w(path.join(f.repo, 'tests', 'CLAUDE.md'), '# Tests\n\n- Never sleep in a test helper; wait on the event.\n');
  git(f.repo, 'add', '-A'); git(f.repo, 'commit', '-qm', 'more rules');
  w(path.join(f.p.project_dir, 'rules', 'slop', 'register.json'), JSON.stringify({ sources: { repo: ['AGENTS.md', '**/CLAUDE.md'], project: [] }, prose: {}, rows }));
  return f;
}
const ROWS = [
  { id: 'D-lean', source: 'AGENTS.md', text: 'You must keep `tests/lean.test.mjs` green before a merge.', class: 'mechanical', guarantor: { kind: 'test', ids: ['tests/lean.test.mjs'] } },
  { id: 'D-direct', source: 'AGENTS.md', text: 'Tests go through norn tests run, one file at a time.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['H-tests-direct'] } },
  { id: 'D-why', source: 'AGENTS.md', text: 'Always say which test failed and why.', class: 'voice' },
  { id: 'D-sleep', source: 'AGENTS.md', text: 'Never sleep in a test helper; wait on the event.', class: 'mechanical', guarantor: { kind: 'slop', ids: ['K999'] } },
  { id: 'D-uv', source: 'AGENTS.md', text: 'Never run `uv sync` in the main tree.', class: 'unchecked' },
];
const EXTRA = '- Tests go through norn tests run, one file at a time.\n- Always say which test broke and why.\n';

test('H1 the ledger reads the register: a row is a rule (its id; one with no must / never word too); a row naming H-tests-direct reads enforced; an unregistered line', () => {
  const f = withRegister(ROWS, EXTRA), L = view(f).rules, at = id => L.rules.find(r => r.id === id);
  const lean = at('D-lean');
  assert.equal(lean.state, 'enforced', 'its test guarantor is a tracked test file: on');
  assert.deepEqual([lean.enforcement.kind, lean.enforcement.target, lean.enforcement.guarantor], ['test', 'tests/lean.test.mjs', true]);
  assert.match(lean.home.path, /AGENTS\.md$/);
  const direct = at('D-direct');
  assert.ok(direct, 'a row with no must / never word is a rule all the same');
  assert.equal(direct.state, 'enforced', 'H-tests-direct is on under the default policy.tests');
  assert.equal(direct.enforcement.kind, 'hook');
  assert.equal(direct.home.line, 10);
  assert.equal(at('D-why').state, 'prose', 'no guarantor: not enforced');
  const uv = at('D-uv');
  assert.equal(uv.state, 'prose', 'a row is enforced only by its guarantor');
  assert.equal(uv.found.kind, 'deny', 'the scan\'s own find is kept beside it');
  // an unregistered line: a must / never line no row covers keeps its R- id and its found enforcement, marked unregistered
  const slop = L.rules.find(r => r.text.includes('slop check'));
  assert.match(slop.id, /^R-[0-9a-f]{8}$/);
  assert.equal(slop.unregistered, true);
  assert.equal(slop.enforcement.kind, 'gate');
  const un = L.advisories.filter(a => a.key === 'rule-unregistered');
  assert.ok(un.some(a => /slop check before a merge/.test(a.why) && /AGENTS\.md$/.test(a.places[0].file) && a.places[0].line === 8), 'a source sentence with no row is a finding with its place');
  assert.ok(!un.some(a => /lean\.test/.test(a.why)), 'a covered sentence is none');
  const found = L.advisories.find(a => a.key === 'guarantor-found');
  assert.match(found?.why || '', /^D-uv names no guarantor, but the scan finds deny/, 'the scan finds a deny rule the row does not name');
  assert.deepEqual(found.places.map(p => p.note), ['rule', 'row']);
  assert.match(found.places[1].file, /rules\/slop\/register\.json$/);
});

// M2, a model rule at level WARN, was said to hold the lane's merge; LR (WARN in its file, every clippy diagnostic BLOCK) to hold nothing
test('a slop guarantor below BLOCK carries its level, and Docs > Guarantors says that its finding holds no merge', () => {
  const L = view(withRegister([{ ...ROWS[0], guarantor: { kind: 'slop', ids: ['K16', 'K2', 'LR', 'M2'] } }])).rules;
  assert.deepEqual(L.rules.find(r => r.id === 'D-lean').register.ids, [{ id: 'K16', on: true, gone: false }, { id: 'K2', on: true, gone: false, watch_in: ['py', 'rs', 'ts'] }, { id: 'LR', on: true, gone: false }, { id: 'M2', on: true, gone: false, level: 'WARN' }]);
  assert.deepEqual(guarantorsPart({ rules: L }).guarantors.map(g => [g.id, g.what]), [['K16', "a new finding holds the lane's merge"], ['K2', "a new finding holds the lane's merge (in py, rs, ts files it is only reported)"], ['LR', "a new finding holds the lane's merge"], ['M2', 'nothing: a new finding is reported and holds no merge (level WARN)']]);
});

test('H1 drift: a moved sentence is followed (no finding), an edited one is row-rotten with the drafted quote, an id that resolves to nothing is guarantor-gone', () => {
  const f = withRegister(ROWS, EXTRA), L = view(f).rules, keys = k => L.advisories.filter(a => a.key === k);
  const sleep = L.rules.find(r => r.id === 'D-sleep');
  assert.match(sleep.home.path, /tests\/CLAUDE\.md$/, 'the moved sentence is followed to its new file');
  assert.ok(!keys('row-rotten').some(a => /^D-sleep/.test(a.why)));
  assert.ok(!keys('rule-unregistered').some(a => /sleep in a test helper/.test(a.why)), 'the moved sentence is its row\'s, not unregistered');
  const rot = keys('row-rotten');
  assert.deepEqual(rot.map(a => a.why.split(':')[0]), ['D-why']);
  assert.equal(rot[0].fix.tier, 'tap');
  assert.deepEqual(JSON.parse(rot[0].fix.patch), { id: 'D-why', text: 'Always say which test broke and why.' });
  assert.equal(rot[0].places[1].line, 11);
  const gone = keys('guarantor-gone');
  assert.deepEqual(gone.map(a => a.why), ['D-sleep names its slop guarantor K999, which resolves to nothing']);
  assert.ok(gone[0].places[0].line > 0, 'the row\'s line in register.json');
});

test('H1: a rule whose id became its row\'s id is not retired', () => {
  const f = withRegister([], EXTRA);
  view(f, { remember: true });
  w(path.join(f.p.project_dir, 'rules', 'slop', 'register.json'), JSON.stringify({ sources: { repo: ['AGENTS.md'], project: [] }, prose: {}, rows: [ROWS[4]] }));
  const L = view(f, { remember: true }).rules;
  assert.ok(L.rules.some(r => r.id === 'D-uv' && r.state !== 'retired'));
  assert.ok(!L.rules.some(r => r.state === 'retired' && r.text.includes('uv sync')), 'the R- id of the same line is not retired');
});

test('H1: a register of the old form is a finding naming norn migrate --register; the ledger still shows every rule unregistered', () => {
  const f = withRegister([{ id: 'D-old', source: 'AGENTS.md', text: 'Never run `uv sync` in the main tree.', class: 'mechanical', home: 'hook' }]), L = view(f).rules;
  const a = L.advisories.find(x => x.key === 'register-unreadable');
  assert.match(a?.why || '', /D-old: the old form .*norn migrate --register/);
  assert.ok(!L.rules.some(r => r.id === 'D-old'), 'no fallback read of the old row');
  assert.equal(L.rules.find(r => r.text.includes('uv sync')).enforcement.kind, 'deny');
});

// doc-findings-view H4a: a hook guarantor is a scope.mjs HOOK_RULES id (on by its policy switch) or a project hook rule PH- (on by its mode)
test('H4a: a row naming a project hook rule (PH-) reads enforced while its file says mode on; watch reads off; no file is guarantor-gone; a torn file is off, not gone', () => {
  const rule = mode => JSON.stringify({ id: 'PH-no-stash', on: 'command', mode, rule: 'D-stash', program: 'git', args: '^stash( |$)', needles: ['stash'], say: 'no git stash', explain: 'x',
    fixture: { hit: [{ tool_name: 'Bash', tool_input: { command: 'git stash' } }], miss: [{ tool_name: 'Bash', tool_input: { command: 'git status' } }] } });
  const row = { id: 'D-stash', source: 'AGENTS.md', text: 'Never use git stash in a run.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['PH-no-stash'] } };
  const f = withRegister([row], '- Never use git stash in a run.\n'), file = path.join(f.p.project_dir, 'rules', 'hooks', 'PH-no-stash.json');
  const at = () => { const L = view(f).rules; return { r: L.rules.find(x => x.id === 'D-stash'), gone: L.advisories.filter(a => a.key === 'guarantor-gone').map(a => a.why) }; };
  let v = at();
  assert.equal(v.r.state, 'prose');
  assert.deepEqual(v.gone, ['D-stash names its hook guarantor PH-no-stash, which resolves to nothing']);
  w(file, rule('on'));
  v = at();
  assert.equal(v.r.state, 'enforced');
  assert.deepEqual(v.r.register.ids, [{ id: 'PH-no-stash', on: true, gone: false, mode: 'on' }]);
  assert.deepEqual(v.gone, []);
  w(file, rule('watch'));
  v = at();
  assert.equal(v.r.state, 'prose', 'watch is off: it records, it does not stop');
  assert.deepEqual(v.r.register.ids, [{ id: 'PH-no-stash', on: false, gone: false, mode: 'watch' }]);
  w(file, '{ torn');
  v = at();
  assert.deepEqual([v.r.state, v.r.register.ids, v.gone], ['prose', [{ id: 'PH-no-stash', on: false, gone: false }], []]);
});

test('a rule held by the scope guard reads enforced in a project in a subfolder of its repository until the policy says off; in one of a whole repository from the day it says on', () => {
  const PATHS = { id: 'PH-no-lock', on: 'path', mode: 'on', rule: 'D-rm', paths: ['**/*.lock'], needles: ['.lock'], say: 'no lock file by hand', explain: 'x',
    fixture: { hit: [{ tool_name: 'Edit', tool_input: { file_path: 'a/b.lock' } }], miss: [{ tool_name: 'Edit', tool_input: { file_path: 'a/b.mjs' } }] } };
  const f = withRegister([{ id: 'D-rm', source: 'app/CLAUDE.md', text: 'Never delete a folder outside your worktree.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['H-rm-outside', 'PH-no-lock'] } }]);
  w(path.join(f.repo, 'app', 'CLAUDE.md'), '- Never delete a folder outside your worktree.\n'); git(f.repo, 'add', '-A'); git(f.repo, 'commit', '-qm', 'the app folder');
  w(path.join(f.p.project_dir, 'rules', 'hooks', 'PH-no-lock.json'), JSON.stringify(PATHS));
  const at = (subdir, dod) => { Object.assign(f.p, { subdir, policy: dod ? { dod } : {} }); const r = view(f).rules.rules.find(x => x.id === 'D-rm'); return [r.state, ...r.register.ids.map(i => i.on)]; };
  assert.deepEqual(at('app'), ['enforced', true, true]); assert.deepEqual(at('app', { scope: 'off' }), ['prose', false, false]);
  assert.deepEqual(at(undefined), ['prose', false, false]); assert.deepEqual(at(undefined, { scope: 'on' }), ['enforced', true, true]);
});

// "2 never line(s) name no hook, deny rule, test or gate: bind the rule" stood at two lines that the register had bound for weeks, one to a hook that had stopped 8 commands
test('check 19 leaves out a "never" line that a register row binds to a check that is on, and its copy in another file; it counts one whose check only watches, and a line, long or short, with another "never" that nothing holds', () => {
  const g = ids => ({ class: 'mechanical', guarantor: { kind: 'hook', ids } }), rows = [{ id: 'D-stash', source: 'AGENTS.md', text: 'Never use git stash in a run.', ...g(['PH-no-stash']) }, { id: 'D-tag', source: 'AGENTS.md', text: 'Never push a tag from a lane.', ...g(['H-tests-direct']) }];
  const f = withRegister(rows, `- Never use git stash in a run.\n- Never push a tag from a lane. ${'The reason stands in the notes of that day. '.repeat(8)}Never skip a failing test to get to green.\n- Never use git stash in a run. Never leave a run without its end mark.\n- Here as well: never use git stash in a run.\n`), common = f.p.rules_read_whole[0];
  fs.writeFileSync(common, `${fs.readFileSync(common, 'utf8')}- On the merge host too, never use git stash in a run.\n`);
  const counted = mode => { w(path.join(f.p.project_dir, 'rules', 'hooks', 'PH-no-stash.json'), JSON.stringify({ id: 'PH-no-stash', on: 'command', mode, rule: 'D-stash', program: 'git', args: '^stash( |$)', needles: ['stash'], say: 'no git stash', explain: 'x',
    fixture: { hit: [{ tool_name: 'Bash', tool_input: { command: 'git stash' } }], miss: [{ tool_name: 'Bash', tool_input: { command: 'git status' } }] } }));
    return Object.fromEntries(view(f).findings.filter(x => x.check === 19).map(x => [path.basename(x.places[0].file), x.places.map(q => q.line)]).filter(([n]) => ['AGENTS.md', 'common.md'].includes(n))); };
  assert.deepEqual(counted('on'), { 'AGENTS.md': [2, 5, 9, 11, 12], 'common.md': [1, 2] });
  assert.deepEqual(counted('watch'), { 'AGENTS.md': [2, 5, 9, 10, 11, 12, 13], 'common.md': [1, 2, 4] });
});

// "keep it in AGENTS.md; replace each copy by a one-line pointer" stood beside "delete AGENTS.md": git did not hold the file, so no lane worktree and no other clone had it
test('a rule stands at home in a file that git holds: an AGENTS.md on this computer alone comes after those; where only it and the memory have the rule, the advice is a file that git holds', () => {
  const f = fx(), agents = path.join(f.repo, 'AGENTS.md'), claude = path.join(f.repo, 'CLAUDE.md'), text = fs.readFileSync(agents, 'utf8');
  const at = () => { const L = view(f).rules, r = L.rules.find(x => x.text.includes('attribution trailers')), a = L.advisories.find(x => x.key === 'rule-several-homes' && x.why.includes('attribution trailers'));
    return [r.homes.map(h => `${path.basename(h.path)}:${h.line}`), a.fix.action]; };
  w(claude, `# Claude\n\nSome words.\n\n- ${TRAILER}.\n`);
  assert.deepEqual(at(), [['AGENTS.md:2', 'CLAUDE.md:5', 'common.md:1'], 'keep it in AGENTS.md; replace each copy by a one-line pointer']);
  w(path.join(f.repo, '.gitignore'), '/AGENTS.md\n'); git(f.repo, 'rm', '-q', '--cached', 'AGENTS.md'); git(f.repo, 'add', '-A');
  assert.deepEqual(at(), [['CLAUDE.md:5', 'common.md:1', 'AGENTS.md:2'], 'keep it in CLAUDE.md; replace each copy by a one-line pointer']);
  w(claude, '# Claude\n'); w(f.p.rules_read_whole[0], 'Nothing.\n'); w(path.join(memoryDir(f.p.root, path.join(f.home, '.claude')), 'MEMORY.md'), `- ${TRAILER}, ever.\n`);
  assert.deepEqual(at(), [['AGENTS.md:2', 'MEMORY.md:1'], 'git does not hold AGENTS.md: put the rule in a file that it holds; replace each copy by a one-line pointer']);
  assert.equal(fs.readFileSync(agents, 'utf8'), text);
});

test('H5 the breaks join: a hook rule\'s refusals in 30 days are its breaks (watch: would) with the last run; Docs > Rules counts it broken; a prose rule is not measured; a hard stop is marked', () => {
  const row = { id: 'D-stash', source: 'AGENTS.md', text: 'Never use git stash in a run.', class: 'mechanical', guarantor: { kind: 'hook', ids: ['PH-no-stash'] } };
  const f = withRegister([row], '- Never use git stash in a run.\n\n## Hard stops\n\n- Never delete the owner\'s state folder.\n');
  const now = Date.now(), at = d => new Date(now - d * 864e5).toISOString();
  w(path.join(f.state, 'scope', 'refusals.jsonl'), [{ at: at(1), run: 'RUN-b-2', rule: 'PH-no-stash', why: 'no git stash' }, { at: at(3), run: 'RUN-b-1', rule: 'PH-no-stash', why: 'no git stash' },
    { at: at(2), run: 'RUN-b-3', rule: 'PH-no-stash', why: 'no git stash', watch: true }, { at: at(45), run: 'RUN-b-0', rule: 'PH-no-stash', why: 'old' }].map(x => JSON.stringify(x)).join('\n') + '\n');
  const v = view(f), r = v.rules.rules.find(x => x.id === 'D-stash');
  assert.deepEqual([r.breaks, r.would, r.last, r.broke], [2, 1, { run: 'RUN-b-2', at: at(1) }, ['RUN-b-2', 'RUN-b-1']]);
  const prose = v.rules.rules.find(x => /trailers/.test(x.text));
  assert.ok(!('breaks' in prose), 'a rule with no guarantor that leaves a record: not measured');
  assert.equal(v.rules.rules.find(x => /state folder/.test(x.text)).hard, true, 'a rule under a Hard stops heading');
  assert.ok(!v.rules.rules.find(x => /git stash/.test(x.text)).hard);
  const P = rulesPart(v);
  assert.equal(P.counts.broken, 1, 'counts.broken is measured now');
  assert.equal(P.rules[0].id, 'D-stash', 'broken first');
  assert.equal(P.rules[0].breaks, 2);
  assert.ok(typeof v.rules.folders === 'object');
});

test('breaks 30 d of a slop rule: what its check stopped - a block that came to main as it was is none (a waiver let it in, or the check was wrong); one fixed, one still open and one of a dropped lane are', () => {
  const row = { id: 'D-commands', source: 'AGENTS.md', text: 'Never name a command that does not exist.', class: 'mechanical', guarantor: { kind: 'slop', ids: ['K9'] } };
  const f = withRegister([row], '- Never name a command that does not exist.\n'), at = d => new Date(Date.now() - d * 864e5).toISOString();
  const check = (d, run, branch, lane, ...fps) => JSON.stringify({ branch, lane, run, at: at(d), findings: fps.map(fp => ({ rule: 'K9', level: 'BLOCK', file: 'docs/a.md', line: 1, fp, new: true })) });
  w(path.join(f.state, 'slop', 'checks.jsonl'), [check(9, 'RUN-1', 'feat/landed', 'landed', 'fixed', 'in-1', 'in-2'), check(8, 'RUN-2', 'feat/landed', 'landed', 'in-1', 'in-2'),
    check(7, 'RUN-3', 'feat/dropped', 'dropped', 'never-in'), check(6, 'RUN-4', 'feat/open', 'open', 'open')].join('\n') + '\n');
  w(path.join(f.state, 'branches.json'), JSON.stringify({ at: at(1), refs: [{ name: 'feat/landed', merged: true }, { name: 'feat/dropped', merged: false }, { name: 'feat/open', merged: false }] }));
  for (const n of ['landed', 'dropped', 'open']) record(f.state, { kind: 'lane', ev: 'create', by: 'controller', data: { name: n } });
  for (const n of ['landed', 'dropped']) record(f.state, { kind: 'lane', ev: 'archive', id: `L:${n}`, by: 'owner', data: { why: 'over', override: 'a test' } });
  const r = view(f).rules.rules.find(x => x.id === 'D-commands');
  assert.deepEqual([r.breaks, r.broke], [3, ['RUN-4', 'RUN-3', 'RUN-1']]);
});
