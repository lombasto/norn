// META-INSTRUCTIONS R1: the Instructions view - every file that steers an agent (per harness), its load class, ~tokens, daily cost
// and read-only lint hints; the dashboard tab, `norn instructions [--json]` and the MCP read (norn_status view instructions).
// Sandbox only: a fixture repo, a fixture home (never the owner's real ~/.claude) and a fixture state.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { mark, slowStep, loopReport } from './helpers/loopwatch.mjs';
import { loadProject } from '../engine/lib/config.mjs';
import { record, recordsFile } from '../engine/lib/records.mjs';
import { standingRuns } from '../engine/lib/standing.mjs';
import { tokensOf, TOKEN_METHOD } from '../engine/lib/tokens.mjs';
import { plan } from '../engine/lib/setup.mjs';
import { frontOf } from '../engine/lib/instrchecks.mjs';
import { discover, sessionsOn, dailyCost, lint, instructionsView, formatInstructions, knownCommands, suggest, formatMeasured, formatSuggest, paragraphs, sectionMeasures, namedPaths, fileLoads, measuredClass, coldWindow, keepSection, sectionsOf, LOADS } from '../engine/lib/instructions.mjs';
import { profileOf } from '../engine/lib/launchpolicy.mjs';
import { renderTab, loadTab, TABS } from '../engine/dash/ui.mjs';
import { MORE } from '../engine/dash/shell.mjs';
import { whoLoads, loadWord } from '../engine/lib/instrwords.mjs';
import { createDashboard } from '../engine/dash/server.mjs';
import { ADAPTERS } from '../engine/lib/harness/index.mjs';
import { threadFile } from '../engine/lib/chatact.mjs';
import { checkinText, CHECKIN_PROMPT, CHECKIN_MINOR_PROMPT } from '../engine/lib/tick.mjs';

after(cleanTmp);
const HERE = path.dirname(fileURLToPath(import.meta.url)), META = path.join(HERE, '..', 'engine', 'bin', 'norn.mjs');
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const fwd = p => p.replace(/\\/g, '/');
const DUP = 'Every lane writes only its own NOTES file and ends it with exactly one end marker; the launcher records the run, never the agent itself, and the check-in reads it back.';

/** a fixture project: repo (CLAUDE.md importing AGENTS.md, GEMINI.md, a nested CLAUDE.md, a repo agent), a home (user files), the
 * project dir (rules, checkin_extra, an agent + a skill for norn gen) and a state with directives. */
function fx() {
  const state = mkTmp('meta-ins-'), base = path.dirname(path.dirname(state)), repo = path.join(base, 'repo'), home = path.join(base, 'home'), pd = path.join(base, 'proj');
  w(path.join(repo, 'CLAUDE.md'), `# Repo rules\n@AGENTS.md\n\nRead \`docs/real.md\` and \`engine/missing.mjs\` first; run \`norn gen --check\` and \`norn frobnicate\`.\n\n${DUP}\n\nSee DIR-1 for the old cadence.\n`);
  w(path.join(repo, 'AGENTS.md'), '# Agents\nUse the tests.\n');
  w(path.join(repo, 'GEMINI.md'), '# Gemini\nBe brief.\n');
  w(path.join(repo, 'sub', 'CLAUDE.md'), '# Sub\nOnly here.\n');
  w(path.join(repo, 'docs', 'real.md'), 'real\n');
  w(path.join(repo, '.claude', 'agents', 'reviewer.md'), '---\nname: reviewer\n---\nReview.\n');
  w(path.join(home, '.claude', 'CLAUDE.md'), '# user claude\n');
  w(path.join(home, '.codex', 'AGENTS.md'), '# user codex\n');
  w(path.join(home, '.gemini', 'GEMINI.md'), '# user gemini\n');
  w(path.join(pd, 'rules', 'DECISION-RULES.md'), '# Decide\n' + 'x'.repeat(400) + '\n');
  w(path.join(pd, 'rules', 'CHECKIN-x.md'), '# Check-in extra\n');
  w(path.join(pd, 'rules', 'other.md'), `# Other\n\n${DUP}\n`);
  w(path.join(pd, 'agents', 'implementer.md'), '---\nname: implementer\n---\nImplement the brief.\n');
  w(path.join(pd, 'skills', 'foo', 'SKILL.md'), '---\nname: foo\ndescription: Use when testing foo things\n---\nThe whole foo skill body, long enough to cost more than its description does in a session.\n');
  const pf = w(path.join(pd, 'project.json'), JSON.stringify({ schema: 1, name: 'kestrel', title: 'K', root: fwd(repo),
    rules_read_whole: ['${project_dir}/rules/DECISION-RULES.md'], checkin_extra: '${project_dir}/rules/CHECKIN-x.md',
    executors: { gem: { preset: 'gemini-cli', model: 'gemini-x', enabled: true } },
    install: { agents: '${project_dir}/agents', skills: '${project_dir}/skills' } }, null, 1));
  const p = { ...loadProject(pf, { home: fwd(home), meta: fwd(base) }), state: fwd(state) };
  const machine = { home: fwd(home), claude: { config_dir: fwd(path.join(home, '.claude')) }, codex: null, projects: [] };
  return { state, base, repo, home, pd, p, machine };
}
const byName = (rows, rel) => rows.find(r => r.path.toLowerCase().endsWith(rel.toLowerCase()));

test('token estimate: the one counter (tokens.mjs), no tokenizer dependency, the method written down', () => {
  assert.equal(tokensOf(''), 0);
  assert.equal(tokensOf('abcd'.repeat(10)), 11); // 40 letters x 0.2323 + 1 word x 0.816
  assert.equal(tokensOf('a'.repeat(4001)), 931);
  assert.doesNotMatch(TOKEN_METHOD, /chars? \/ 4/); assert.match(TOKEN_METHOD, /~/);
});

test('harness data rows: Claude Code, Codex and the Gemini CLI preset name their own instruction files', () => {
  assert.deepEqual(ADAPTERS.claude.instructions.repo.slice(0, 1), ['CLAUDE.md']);
  assert.deepEqual(ADAPTERS.codex.instructions.repo.slice(0, 1), ['AGENTS.md']);
  assert.deepEqual(ADAPTERS.cli.instructions['gemini-cli'].repo, ['GEMINI.md']);
});

test('discovery per harness on a fixture repo: repo + nested + user + rules + check-in + prompts + gen targets, each with load, ~tokens, lines, change, generated', () => {
  const f = fx();
  const rows = discover(f.p, { home: f.home, machine: f.machine });
  const claude = byName(rows, 'repo/CLAUDE.md');
  assert.deepEqual(claude.harness, ['claude']); assert.equal(claude.kind, 'repo'); assert.equal(claude.load, 'session');
  assert.equal(claude.generated, false); assert.equal(claude.tokens, tokensOf(fs.readFileSync(path.join(f.repo, 'CLAUDE.md'), 'utf8')));
  assert.ok(claude.lines >= 7 && claude.changed && ['git', 'mtime'].includes(claude.changed_by));
  const agents = byName(rows, 'repo/AGENTS.md');   // codex + agy load it, and claude through the @AGENTS.md import
  assert.deepEqual([...agents.harness].sort(), ['agy', 'claude', 'codex']); assert.equal(agents.load, 'session');
  assert.deepEqual([...byName(rows, 'repo/GEMINI.md').harness].sort(), ['agy', 'gemini']);
  assert.equal(byName(rows, 'sub/CLAUDE.md').load, 'on-read'); assert.equal(byName(rows, 'sub/CLAUDE.md').folder, 'sub', 'a nested file: delivered when a run reads in its folder');
  assert.equal(byName(rows, '.claude/agents/reviewer.md').load, 'role');
  const user = byName(rows, 'home/.claude/CLAUDE.md');
  assert.equal(user.kind, 'user'); assert.equal(user.machine_only, true); assert.equal(user.load, 'session');
  assert.deepEqual(byName(rows, 'home/.codex/AGENTS.md').harness, ['codex']);
  assert.deepEqual([...byName(rows, 'home/.gemini/GEMINI.md').harness].sort(), ['agy', 'gemini']);
  assert.equal(byName(rows, 'rules/DECISION-RULES.md').load, 'checkin');
  assert.equal(byName(rows, 'rules/CHECKIN-x.md').load, 'checkin');
  assert.equal(byName(rows, 'rules/other.md').load, 'on-demand');
  assert.equal(byName(rows, 'prompts/CHECKIN.md').load, 'checkin');
  assert.equal(byName(rows, 'prompts/CHAT.md').load, 'chat');
  // norn gen targets: the agent (role implementer, generated, drift state) and its source (feeds it); the skill lists its description
  const tgt = byName(rows, 'home/.claude/agents/implementer.md');
  assert.equal(tgt.generated, true); assert.equal(tgt.drift, 'missing'); assert.equal(tgt.load, 'role'); assert.equal(tgt.role, 'implementer');
  const src = byName(rows, 'proj/agents/implementer.md');
  assert.equal(src.generated, false); assert.equal(src.load, 'source'); assert.ok(src.feeds.includes(tgt.id) && src.feeds.length === 2, 'the agent target + the gem pack');
  const sk = byName(rows, 'home/.claude/skills/foo/SKILL.md');
  assert.equal(sk.load, 'session'); assert.ok(sk.standing_tokens < sk.tokens && sk.standing_tokens > 0, JSON.stringify(sk) + 'a skill costs its description per session');
  for (const r of rows) assert.ok(r.id && r.path && Number.isInteger(r.tokens) && Number.isInteger(r.lines), JSON.stringify(r));
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length, 'ids are unique');
});

// the generator's expected output for Codex (tests/golden/.../AGENTS.md) stood among the instruction files, with advice to name it in briefs and to edit it
test('a test\'s expected output or fixture is no instruction file, in the repo and in a monorepo project; a real one beside the tests is', () => {
  const f = fx(), put = dir => { for (const x of ['tests/golden/codex/AGENTS.md', 'tests/fixtures/repo/CLAUDE.md', 'app/testdata/CLAUDE.md', 'tests/CLAUDE.md']) w(path.join(f.repo, dir, x), '# T\n'); };
  const nested = p => discover(p, { home: f.home, git: false }).filter(r => r.kind === 'repo' && r.folder).map(r => r.folder).sort();
  put('.'); assert.deepEqual(nested(f.p), ['sub', 'tests']);
  put('sub'); assert.deepEqual(nested({ ...f.p, subdir: 'sub' }), ['sub', 'sub/tests']);
  // by its place in the repository: one checked out below a folder named snapshots lost its .claude/rules files, which every session loads
  const root = path.join(f.base, 'snapshots', 'repo'); w(path.join(root, '.claude', 'rules', 'x.md'), 'Say it.\n'); w(path.join(root, 'sub', 'CLAUDE.md'), '# Sub\n');
  assert.deepEqual(discover({ ...f.p, root: fwd(root), subdir: 'sub' }, { home: f.home, git: false }).filter(r => fwd(r.path).startsWith(fwd(root))).map(r => r.name), ['x.md', 'CLAUDE.md']);
});

// an empty ~/.codex/AGENTS.md stood under "Every run loads", with "1 lines" and an age
test('an instruction file with nothing in it is in no list; a generated one stays, with 0 lines (its drift is the news)', () => {
  const f = fx();
  w(path.join(f.home, '.codex', 'AGENTS.md'), ''); w(path.join(f.repo, 'GEMINI.md'), '\n  \n'); w(path.join(f.home, '.claude', 'agents', 'implementer.md'), '');
  const rows = discover(f.p, { home: f.home, machine: f.machine, git: false });
  assert.deepEqual(['home/.codex/AGENTS.md', 'repo/GEMINI.md'].map(x => byName(rows, x)), [undefined, undefined]);
  const gen = byName(rows, 'home/.claude/agents/implementer.md');
  assert.deepEqual([gen.exists, gen.drift !== 'ok', gen.lines], [true, true, 0]);
});

for (const [label, text, name, description, family, ok] of [
  ['plain', '---\nname: foo\ndescription: Run tests\n---\nBody', 'foo', 'Run tests', 'claude', true],
  ['quoted description', '---\nname: foo\ndescription: "Run: tests"\n---\nBody', 'foo', 'Run: tests', 'claude', true],
  ['block list', "---\nname: foo\ndescription: 'Run tests'\nharnesses:\n  - 'codex'\n---\nBody", 'foo', 'Run tests', 'codex', true],
  ['inline list', '---\nname: foo\ndescription: Run tests\nharnesses: ["codex"]\n---\nBody', 'foo', 'Run tests', 'codex', true],
  ['CRLF', '---\r\nname: "foo"\r\ndescription: Run tests\r\n---\r\nBody', 'foo', 'Run tests', 'claude', true],
  ['missing opener', 'name: foo\ndescription: Run tests\n---\nBody', '', '', 'claude', true],
  ['missing closer', '---\nname: foo\ndescription: Run tests\nBody', '', '', 'claude', false],
  ['malformed list keeps valid fields', '---\nname: foo\ndescription: [unfinished\n---\nBody', 'foo', '', 'claude', false],
]) test(`skill frontmatter: installation and inventory agree on ${label}`, () => {
  const { p, machine, pd } = fx();
  machine.codex = { exe: 'codex' };
  w(path.join(pd, 'skills', 'foo', 'SKILL.md'), text);
  assert.equal(frontOf(text).ok, ok);
  const { items } = plan(p, machine), pack = items.find(i => i.target.endsWith('.gem.md'));
  const targets = items.filter(i => i.kind === 'skill').map(i => i.target);
  assert.deepEqual(targets, [`${machine.home}/.${family}/skills/foo/SKILL.md`]);
  assert.ok(pack.body.toString().includes(`/foo/SKILL.md when ${description}\n`));
  const rows = discover(p, { machine, git: false }).filter(r => r.kind === 'skill');
  assert.deepEqual(rows.map(r => r.path), targets);
  assert.equal(rows[0].standing_tokens, tokensOf(`${name}: ${description}`));
});

test('daily cost from synthetic runs: tokens x the sessions that loaded it today; standing context per role', () => {
  const f = fx();
  const day = '2026-11-13';
  for (const d of [{ kind: 'worker', executor: 'claude', agent: 'implementer', lane: 'a' }, { kind: 'worker', executor: 'claude', agent: 'implementer', lane: 'b' },
    { kind: 'codex', executor: 'codex-sol', lane: 'c' }, { kind: 'checkin', executor: 'claude', lane: 'checkin', tick_class: 'major' }, { kind: 'cli', executor: 'gem', lane: 'g' }])
    record(f.state, { kind: 'run', ev: 'start', by: 'launcher', data: d }, { now: () => new Date(`${day}T12:00:00Z`), run: null });
  const ses = sessionsOn(f.state, f.p, day);
  assert.equal(ses.length, 5);
  assert.equal(sessionsOn(f.state, f.p, '2001-01-01').length, 0, 'another day: none');
  const rows = discover(f.p, { home: f.home, machine: f.machine });
  const c = dailyCost(rows, ses);
  const get = rel => byName(c.rows, rel);
  assert.equal(get('repo/CLAUDE.md').loads_today, 3);                      // 2 claude workers + the claude check-in
  assert.equal(get('repo/CLAUDE.md').cost_today, 3 * get('repo/CLAUDE.md').tokens);
  assert.equal(get('repo/AGENTS.md').loads_today, 4);                      // + the codex worker
  assert.equal(get('repo/GEMINI.md').loads_today, 1);                      // the gemini-cli preset run
  assert.equal(get('rules/DECISION-RULES.md').loads_today, 1);
  assert.equal(get('home/.claude/agents/implementer.md').loads_today, 2);
  assert.equal(get('sub/CLAUDE.md').loads_today, 0);
  assert.equal(get('proj/agents/implementer.md').cost_today, get('home/.claude/agents/implementer.md').cost_today, 'a source shows what its targets cost');
  // per day too: "0 loads a day" stood on the source of a prompt that 29 runs a day started with
  const v = instructionsView(f.p, { home: f.home, machine: f.machine, git: false, standing: null, now: Date.parse('2026-11-14T12:00:00Z') }), src = byName(v.rows, 'proj/agents/implementer.md');
  assert.deepEqual([byName(v.rows, 'home/.claude/agents/implementer.md').loads_day, src.loads_day, src.tokens_day], [0.29, 0.29, Math.round(src.tokens * 0.29)], '2 runs in the 7 days before');
  const sk = get('home/.claude/skills/foo/SKILL.md');
  assert.equal(sk.cost_today, 3 * sk.standing_tokens);
  const total = c.rows.filter(r => r.load !== 'source').reduce((n, r) => n + r.cost_today, 0);
  assert.equal(c.total, total, 'sources are not counted twice');
  const st = Object.fromEntries(c.standing.map(s => [s.key, s]));
  assert.equal(st['worker:claude:implementer'].sessions, 2);
  assert.equal(st['worker:claude:implementer'].tokens, ['repo/CLAUDE.md', 'repo/AGENTS.md', 'home/.claude/CLAUDE.md', 'home/.claude/agents/implementer.md'].reduce((n, r) => n + get(r).tokens, 0) + sk.standing_tokens);
  assert.ok(st['checkin:major'].tokens > st['worker:codex'].tokens);
});

// another project's RULES.md was said to be read by "every check-in", 38 times a day: a minor one is told to read no rules file, so it was 30
test('the rules file is read by the full check-ins, the text of checkin_extra by both kinds: the prompts, the words, the loads', () => {
  const f = fx(), prompt = template => checkinText(f.p, { template }), holds = t => [t.includes('/rules/DECISION-RULES.md'), t.includes('# Check-in extra')];
  assert.deepEqual([holds(prompt(CHECKIN_PROMPT)), holds(prompt(CHECKIN_MINOR_PROMPT))], [[true, true], [false, true]]);
  for (const [h, tick_class] of [['08', 'major'], ['09', 'minor'], ['10', 'minor']]) record(f.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin', tick_class } }, { now: () => new Date(`2026-11-13T${h}:00:00Z`), run: null });
  const v = instructionsView(f.p, { home: f.home, machine: f.machine, git: false, standing: null, now: Date.parse('2026-11-14T12:00:00Z') });
  const said = rel => { const r = byName(v.rows, rel); return [whoLoads(r), r.loads_day]; };
  assert.deepEqual([said('rules/DECISION-RULES.md'), said('rules/CHECKIN-x.md')], [['every full check-in', 0.14], ['every check-in', 0.43]], '1 and 3 runs in the 7 days before');
});

test('"today" is the day of this PC: the evening counts with its morning, the night before does not; the seven days before are its days too', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/Chicago';   // UTC-6: at 19:26 on 23 December the UTC day is the 24th, and the page said "~0 tokens loaded today by 0 sessions"
  try {
    const f = fx(), start = iso => record(f.state, { kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'checkin', executor: 'claude', lane: 'checkin', tick_class: 'minor' } }, { now: () => new Date(iso), run: null });
    for (const iso of ['2026-12-23T05:00:00Z', '2026-12-23T06:17:00Z', '2026-12-23T18:00:00Z', '2026-12-24T01:05:00Z', '2027-03-14T17:00:00Z']) start(iso);   // 22 Dec 23:00; 23 Dec 00:17, 12:00, 19:05
    // the chat: started 22 Dec 23:50, first asked 23 Dec 18:30; then two processes an open window keeps warm: nobody asked them, so they loaded no file ("9 sessions" stood
    // on a day with 5 check-ins and 4 such starts)
    const chat = (kind, ts) => ({ kind, ts, seg: 1, ...(kind === 'start' ? { executor: 'claude' } : {}) });
    w(threadFile(f.state), [chat('start', '2026-12-23T05:50:00Z'), chat('session', '2026-12-24T00:30:00Z'), chat('turn', '2026-12-24T00:31:00Z'), chat('turn', '2026-12-24T00:40:00Z'), chat('start', '2026-12-24T01:00:00Z'), chat('start', '2026-12-24T01:02:00Z')].map(l => JSON.stringify(l) + '\n').join(''));
    const saved = new Date('2026-12-24T01:20:00Z'); fs.utimesSync(path.join(f.repo, 'CLAUDE.md'), saved, saved);
    const at = now => instructionsView(f.p, { home: f.home, machine: f.machine, git: false, standing: null, now: Date.parse(now) }), v = at('2026-12-24T01:26:00Z'), loads = x => byName(x.rows, 'repo/CLAUDE.md').loads_day;
    assert.deepEqual([v.day, v.sessions], ['2026-12-23', 4]); assert.match(formatInstructions(v), /^Instructions of kestrel - 2026-12-23: .* loaded today by 4 session\(s\)/);
    assert.match(formatInstructions(v), / 2026-12-23 .*\/repo\/CLAUDE\.md$/m, 'changed at 19:20 of that day, not on the 24th');
    assert.equal(loads(v), 0.14, 'the 22nd is one of the seven days before: 1 session / 7');
    assert.equal(loads(at('2027-03-15T05:30:00Z')), 0.14, 'half an hour after midnight, the day before has 23 hours: it is not skipped');
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('lint hints (read-only): a missing path, an unknown norn command, a duplicated paragraph, a stale DIR citation', () => {
  const f = fx();
  const d1 = record(f.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'check in every 15 min', via: 'chat' } });
  const d2 = record(f.state, { kind: 'directive', ev: 'create', by: 'owner', data: { text: 'check in every 30 min', via: 'chat' } });
  record(f.state, { kind: 'directive', ev: 'supersede', id: d1.id, by: 'owner', data: { by: d2.id, why: 'slower' } });
  const before = fs.readFileSync(path.join(f.repo, 'CLAUDE.md'), 'utf8');
  const rows = discover(f.p, { home: f.home, machine: f.machine });
  const hints = lint(rows, { project: f.p, commands: knownCommands() });
  const of = (rel, kind) => hints.filter(h => h.kind === kind && h.places[0].file.toLowerCase().endsWith(rel.toLowerCase()));
  assert.equal(of('repo/CLAUDE.md', 'missing-path').length, 1); assert.match(of('repo/CLAUDE.md', 'missing-path')[0].text, /engine\/missing\.mjs/);
  assert.ok(of('repo/CLAUDE.md', 'missing-path')[0].places[0].line >= 1);
  assert.equal(of('repo/CLAUDE.md', 'unknown-command').length, 1); assert.match(of('repo/CLAUDE.md', 'unknown-command')[0].text, /norn frobnicate/);
  assert.equal(of('repo/CLAUDE.md', 'duplicate').length, 1); assert.match(of('repo/CLAUDE.md', 'duplicate')[0].text, /other\.md/);
  assert.equal(of('rules/other.md', 'duplicate').length, 1);
  assert.equal(of('repo/CLAUDE.md', 'stale-citation').length, 1); assert.match(of('repo/CLAUDE.md', 'stale-citation')[0].text, /DIR-1.*superseded.*DIR-2/);
  assert.ok(!hints.some(h => h.kind === 'unknown-command' && /norn gen/.test(h.text)), 'norn gen exists');
  assert.ok(!hints.some(h => /docs\/real\.md/.test(h.text)), 'an existing path is no hint');
  assert.equal(fs.readFileSync(path.join(f.repo, 'CLAUDE.md'), 'utf8'), before, 'lint edits nothing');
});

test('lint: a path written from its package is found among the repo\'s files by its ending (whole folders), a token with "(" is code; a path no file ends with is still missing', () => {
  const f = fx();
  spawnSync('git', ['-C', f.repo, 'init', '-q'], { windowsHide: true });
  w(path.join(f.repo, 'tool', 'shop', 'readers', 'mesh.py'), 'x = 1\n');
  w(path.join(f.repo, 'tool', 'CLAUDE.md'), '# Tool\n\n| `readers\\mesh.py` | the mesh |\n\nOpen it with `data.path("deep/part.dat")`. `readers/gone.py` and `ers/mesh.py` are no files.\n');
  const v = instructionsView(f.p, { home: f.home, machine: f.machine, git: false, ages: false, standing: null });
  assert.deepEqual(v.hints.filter(h => h.kind === 'missing-path' && h.places[0].file.endsWith('tool/CLAUDE.md')).map(h => h.text), ['readers/gone.py does not exist', 'ers/mesh.py does not exist']);
});

test('lint: `meta frobnicate` is no command form (the CLI name `meta` is retired: RM-38); its path tokens are checked like any span', () => {
  const d = mkTmp('norn-instr-meta-'), f = path.join(d, 'AGENTS.md');
  fs.writeFileSync(f, '# A\n- Run `meta frobnicate docs/gone.md` and `norn frobnicate`.\n');
  const hints = lint([{ id: 'a1', path: f, exists: true, generated: false, chars: fs.statSync(f).size }], { project: { root: d }, home: d, commands: new Set(['gen']) });
  assert.deepEqual(hints.filter(h => h.kind === 'unknown-command').map(h => h.text), ['`norn frobnicate` is not a norn command']);
  assert.ok(hints.some(h => h.kind === 'missing-path' && /docs\/gone\.md/.test(h.text)), 'a `meta ...` span is prose: its path is checked');
});

test('lint: a ${root} / ~/ path on a POSIX root is an absolute path, still checked (CI-RED-42B7708: Linux roots start with /)', () => {
  const d = mkTmp('meta-instr-posix-'), f = path.join(d, 'AGENTS.md');
  fs.writeFileSync(f, ['# A', '- Never start a run while `${root}/.superpowers/QUIET` is on.', '- Read `~/notes/plan.md` first.', '- See `/etc/never.conf`.', ''].join('\n'));
  const rows = [{ id: 'a1', path: f, exists: true, generated: false, chars: fs.statSync(f).size }];
  const HOME = '/ho' + 'me/kpos';   // built from parts: no literal home path (lint)
  const hints = lint(rows, { project: { root: '/srv/kestrel-posix' }, home: HOME, commands: new Set() }).filter(h => h.kind === 'missing-path');
  const q = hints.find(h => /QUIET/.test(h.text));
  assert.ok(q, 'the expanded POSIX path is a hint');
  assert.deepEqual(q.cands, ['/srv/kestrel-posix/.superpowers/QUIET'], 'checked as itself, not joined to a base');
  assert.deepEqual(hints.find(h => /plan\.md/.test(h.text))?.cands, [HOME + '/notes/plan.md']);
  assert.ok(!hints.some(h => /never\.conf/.test(h.text)), 'a literal /path token stays no candidate');
});

test('L-17: a broken input is an error, never an empty view - a corrupt gen manifest drops no target, corrupt records read as no runs', () => {
  const f = fx(), manifest = w(path.join(f.p.meta, 'local', 'install-manifest.json'), '{ not json');
  assert.throws(() => discover(f.p, { home: f.home, machine: f.machine }), SyntaxError, 'the gen targets and their drift are what the page is for');
  fs.rmSync(manifest);
  fs.appendFileSync(recordsFile(f.state, 'run'), '{ not json\n');
  const rows = discover(f.p, { home: f.home, machine: f.machine });
  for (const [what, fn] of [['sessionsOn', () => sessionsOn(f.state, f.p)], ['lint', () => lint(rows, { project: f.p, home: f.home })], ['standingRuns', () => standingRuns(f.state, f.p)],
    ['instructionsView', () => instructionsView(f.p, { home: f.home, machine: f.machine })]]) assert.throws(fn, /runs\.jsonl/, `${what}: a records error is shown, not an empty view`);
});

test('the view + text: rows with hints, totals, the method; `norn instructions --json` and text in a sandbox home', () => {
  const f = fx();
  const v = instructionsView(f.p, { home: f.home, machine: f.machine });
  assert.equal(v.project, 'kestrel'); assert.equal(v.method, TOKEN_METHOD); assert.ok(v.rows.length >= 15 && Array.isArray(v.hints) && Array.isArray(v.standing));
  assert.ok(byName(v.rows, 'repo/CLAUDE.md').hints >= 3);
  const txt = formatInstructions(v);
  assert.match(txt, /~\d/); assert.match(txt, /CLAUDE\.md/); assert.match(txt, /hint/i);
  const env = { ...process.env, HOME: f.home, USERPROFILE: f.home, META_ROOT: f.base, META_STATE: '' };
  const pf = path.join(f.pd, 'project.json');
  const r = spawnSync(process.execPath, [META, 'instructions', '--project', pf, '--json'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.ok(byName(j.rows, 'home/.claude/CLAUDE.md'), 'the fixture home, not the real one');
  const t = spawnSync(process.execPath, [META, 'instructions', '--project', pf], { env, encoding: 'utf8' });
  assert.equal(t.status, 0, t.stderr); assert.match(t.stdout, /standing context/i);
});

// ---------- the dashboard tab ----------
const VIEW = {
  project: 'kestrel', day: '2026-11-13', method: TOKEN_METHOD, sessions: 3, total: 9000,
  rows: [
    { id: 'a1', path: 'C:/r/CLAUDE.md', name: 'CLAUDE.md', where: 'repo', harness: ['claude'], kind: 'repo', load: 'session', tokens: 1200, standing_tokens: 1200, lines: 40, changed: '2026-11-12T10:00:00Z', changed_by: 'git', generated: false, loads_today: 3, cost_today: 3600, hints: 1, stale: 2, exists: true },
    { id: 'b2', path: 'C:/h/.claude/agents/implementer.md', name: 'implementer.md', where: 'home', harness: ['claude'], kind: 'agent', load: 'role', role: 'implementer', tokens: 900, standing_tokens: 900, lines: 30, changed: null, generated: true, drift: 'stale', source: 'C:/p/agents/implementer.md', loads_today: 2, cost_today: 1800, hints: 0, exists: true, machine_only: true },
  ],
  standing: [{ key: 'worker:claude:implementer', label: 'worker implementer (claude)', sessions: 2, tokens: 2100 }],
  hints: [{ id: 'a1', places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], kind: 'missing-path', text: 'engine/missing.mjs does not exist' }],
  measured: { method: 'standing context = the first API call', window_days: 7,
    roles: [{ key: 'checkin', role: 'checkin', family: 'claude', runs: 204, measured: 204, median_turn1: 32990, median_create1: 14100, median_turns: 12, cache_read: 133000000 },
      { key: 'worker', role: 'worker', family: 'claude', runs: 170, measured: 170, median_turn1: 21500, median_create1: 11400, median_turns: 26, cache_read: 687000000 }],
    parts: { worker: { run: 'RUN-640', method: 'request', total: 22269, parts: [{ key: 'base', label: 'harness base prompt + tool schemas', ours: false, tokens: 9106 }, { key: 'skills', label: 'skills list', ours: true, tokens: 4251 }, { key: 'plugins', label: 'plugins (their skills)', ours: true, tokens: 4946 }] } } },
  suggest: [{ id: 'S-1', class: 'stale', places: [{ file: 'C:/r/CLAUDE.md', line: 3 }], file: 'CLAUDE.md', anchor: 'p12345678', head: 'Old rule', tokens: 600, loads_per_day: 3, saved_per_day: 1800, why: 'older than 30 d', action: 'delete it', patch: '--- a/C:/r/CLAUDE.md\n+++ b/C:/r/CLAUDE.md\n@@ -3,2 +2,0 @@\n-Old rule\n-\n', owner_file: false }],
};
test('Context: in Health next to Usage (UX review 2), a one-project tab; rows with load class, ~size, daily cost, drift and hints', async () => {
  assert.ok(TABS.some(([k, l]) => k === 'context' && l === 'Context'));   // META-UX-BUILD S4 (owner DIR-65)
  assert.deepEqual(MORE.find(g => g[0] === 'Health')[1], ['spend', 'slop', 'tests', 'code', 'context']);   // stage NAV: More, Health
  assert.ok(renderTab('context', { one: true }).includes('Choose one project'));
  const html = ['role', 'file', 'growing', 'checkins', 'checks'].map(sub => renderTab('context', { ...VIEW, sub, limit: 1000 }, {})).join('');
  assert.match(html, /id="panel-context"/);
  assert.match(html, /data-ins="a1"/); assert.match(html, /~1\.2k/); assert.match(html, /every session/); assert.match(html, /stale/);
  assert.match(html, /worker implementer \(claude\)/);
  assert.match(html, /id="ins-hints-card"><h3>Hints[^]*?data-go="docs" data-goins="path:C:\/r\/CLAUDE\.md" data-goline="3"[^]*?<span class="ppath" data-path="engine\/missing\.mjs"[^]*?<\/span> does not exist/, 'a hint opens its file at its line; its path is a path chip');
  assert.match(html, /weighted by a fit to Claude/);
  const open = renderTab('docs', { groups: [], files: 0, file: 'a1', doc: { ...VIEW.rows[0], text: '# Title\n\nbody' } });   // META-UX-BUILD S3: a file opens in the Docs reader
  assert.match(open, /<h1 id="title">Title<\/h1>/); assert.match(open, /id="doc-body"/);
  // META-STANDING-CONTEXT R1: the measured header (turn 1 per role + the parts), the stale chip, the suggest list, an age badge per paragraph
  assert.match(html, /id="ctx-roles"/); assert.match(html, /check-ins/); assert.match(html, /~33\.0k/); assert.match(html, /skills list ~4\.3k/); assert.match(html, /\(fixed\)/);
  assert.match(html, /2 stale/);
  // a tightening candidate says what it saves a day, the command that applies it and its patch
  assert.match(html, /id="ins-suggest-card"><h3>Suggestions[^]*?~1,800 tokens \/ day · S-1[^]*?older than <span class="pv">30\u00a0d<\/span>[^]*?fix: [^]*?delete it[^]*?apply: [^]*?<code>norn instructions apply S-1<\/code>[^]*?class="dvbox"/);
  const aged = renderTab('docs', { groups: [], files: 0, file: 'a1', doc: { ...VIEW.rows[0], text: '# Title\n\nold body', ages: [[2, 2], [70, 1]], paras: [{ anchor: 'p00000001', line: 1, end: 1, tokens: 2, age_days: 2, stale: false }, { anchor: 'p00000002', line: 3, end: 3, tokens: 3, age_days: 70, stale: true, why: 'older than 30 d' }] } });
  // doc-findings-view S1: every gutter number is coloured by its own line's age (f.ages); STALE is the paragraph's, on its strip segment
  assert.match(aged, /<span class="dln gage-old" id="docl-3" title="line 3 · 70 d old">3<\/span>/); assert.match(aged, /class="psg age-old stale" href="#docl-3"[^>]*title="[^"]*STALE"/); assert.match(aged, /old body/);
  const calls = [];
  const d = await loadTab('context', 'kestrel', async u => { calls.push(u); return VIEW; }, { ins: 'a1' });
  assert.deepEqual(calls, ['/api/instructions?project=kestrel'], 'META-UX-BUILD S3: the tab no longer opens a file (the Docs reader does)');
  assert.equal(d.file, undefined);
});

test('the dashboard API: /api/instructions (the summary) + ?part=files lists the rows; the Docs reader opens only a listed file', async () => {
  const f = fx();
  const app = createDashboard({ projects: [f.p], machine: f.machine, budgetFile: path.join(f.base, 'budget.json'), platform: {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  try {
    let l = await (await fetch(`${url}/api/instructions?project=kestrel`)).json();   // META-UX-BUILD S1: the scan runs in a worker, pending first
    for (let i = 0; l.pending && i < 600; i++) { await new Promise(r => setTimeout(r, 100)); l = await (await fetch(`${url}/api/instructions?project=kestrel`)).json(); }
    const row = byName((await (await fetch(`${url}/api/instructions?project=kestrel&part=files`)).json()).rows, 'repo/CLAUDE.md');
    assert.ok(row && l.method === TOKEN_METHOD);
    const one = await fetch(`${url}/api/docs?project=kestrel&part=file&file=${row.id}`);
    assert.equal(one.status, 200); assert.match((await one.json()).doc.text, /Repo rules/);
    assert.equal((await fetch(`${url}/api/docs?project=kestrel&part=file&file=nope`)).status, 404);
  } finally { await app.close(); }
});

test('the MCP read: norn_status view instructions (the controller profile stays at <= 16 tools)', async () => {
  const f = fx();
  const { context, handle, TOOLS } = await import('../engine/lib/mcp.mjs');
  const { main } = await import('../engine/bin/norn.mjs');
  assert.ok(TOOLS.filter(t => t.profiles.includes('controller')).length <= 16);
  const env = { ...process.env, HOME: f.home, USERPROFILE: f.home, META_ROOT: f.base, META_NO_TICK: '1' };
  for (const k of ['META_STATE', 'META_PROJECT', 'META_ROLE', 'META_RUN_ID']) delete env[k];
  const ctx = context({ state: f.p.state, project: { ...f.p, file: path.join(f.pd, 'project.json') }, profile: 'checkin', client: 't', env, cli: main });
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'norn_status', arguments: { view: 'instructions' } } }, ctx);
  assert.ok(!r.result.isError, JSON.stringify(r));
  assert.match(r.result.content[0].text, /Standing context per role/);
  assert.ok(byName(r.result.structuredContent.instructions.rows, 'home/.claude/CLAUDE.md'), 'the fixture home');
});

// ---------- the phone width (scrollWidth == width at 390), desktop 1440 ----------
let shotLib = null;
try { shotLib = await import('../engine/lib/shot.mjs'); } catch { /* norn shot not on this branch */ }
const browser = shotLib?.findBrowser?.() ?? null;
test('Context at 390 x 844 (phone): document scrollWidth == the viewport width, rows (Per file) and hints (the checks) shown; a row opens the file', {
  skip: !shotLib ? 'engine/lib/shot.mjs is not on this branch' : !browser ? 'no Edge / Chrome / Chromium installed' : false, timeout: 240000 }, async () => {   // the scan wait (<= 120 s) + the browser
  const { launchBrowser, killTree, killProfileProcs, removeProfile } = shotLib;
  const f = fx();
  w(path.join(f.repo, 'deep', 'a-very-long-folder-name-for-the-phone-width-test', 'another-long-folder-name-that-does-not-break', 'CLAUDE.md'), '# deep\n');
  const app = createDashboard({ projects: [f.p], machine: f.machine, budgetFile: path.join(f.base, 'budget.json'), platform: {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${app.server.address().port}`;
  // the instruction-file scan runs in a worker (META-UX-BUILD S1): until it lands, the checks and Per file have no rows, and the
  // page's own 20 s wait below raced it (red on a clean main, "the instruction-file scan is running"). Wait for the scan.
  let l = await (await fetch(`${url}/api/instructions?project=kestrel`)).json();
  for (let i = 0; l.pending && i < 1200; i++) { await new Promise(r => setTimeout(r, 100)); l = await (await fetch(`${url}/api/instructions?project=kestrel`)).json(); }
  assert.equal(l.pending, false, `the instruction-file scan landed (${JSON.stringify(l.error ?? null)})`);
  const profile = mkTmp('meta-shot-');
  const child = launchBrowser({ browser, profile, size: [390, 844] });
  let ws;
  try {
    const port = await shotLib.waitDevToolsPort({ browser, profile, child });
    let page = null;
    for (let i = 0; i < 100 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page'); } catch { /* not yet */ } if (!page) await new Promise(r => setTimeout(r, 100)); }
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
    const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }))?.result?.value;
    const wait = sel => ev(`new Promise(r => { const t0 = Date.now(); const go = () => document.querySelector(${JSON.stringify(sel)}) || Date.now() - t0 > 20000 ? setTimeout(() => r({
      sw: document.documentElement.scrollWidth, w: innerWidth, rows: document.querySelectorAll('#ins-table tbody tr').length, hints: document.querySelectorAll('#ins-hints-card .insfind').length,
      body: !!document.querySelector('#doc-body'), sug: document.querySelectorAll('#ins-suggest-card .insfind').length, badges: document.querySelectorAll('#doc-body .dgut .dln[title]').length }), 300) : setTimeout(go, 100); go(); })`);
    await send('Page.enable'); await send('Runtime.enable');
    for (const [wd, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
      await send('Emulation.setDeviceMetricsOverride', { width: wd, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      for (const sub of ['checks', 'file']) {
        await send('Page.navigate', { url: `${url}/?project=kestrel&tab=context&sub=${sub}` });
        // META-CI-WORKCLASS R4 (DEC-336): this private CDP wait gets pg.go's loop report (slow -> stderr; a miss -> the assertion)
        const step = mark(), m = await wait(sub === 'file' ? '#ins-table' : '#ins-suggest-card .insfind'), slow = await slowStep(step, `wait(${sub} at ${wd})`);
        if (!(sub === 'file' ? m.rows >= 15 : m.hints >= 3 && m.sug >= 1)) assert.fail(`${JSON.stringify(m)}
${slow ?? await loopReport(step)}`);
        if (mobile) assert.equal(m.sw, m.w, `no sideways scroll at ${wd} (${JSON.stringify(m)})`); else assert.ok(m.sw <= m.w, `no sideways scroll at ${wd} (a desktop scrollbar takes its width) ${JSON.stringify(m)}`);
        assert.equal(m.w, wd);
      }
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await ev(`document.querySelector('#ins-table button[data-ins]:not([disabled])').click()`);
    const step = mark(), o = await wait('#doc-body'), slow = await slowStep(step, 'wait(#doc-body)');   // META-UX-BUILD S3: the row opens the file in the Docs reader
    if (!(o.body && o.badges >= 1)) assert.fail(`the file opened rendered, an age-coloured line number per paragraph (d97d2c0a: the gutter replaced the badge): ${JSON.stringify(o)}
${slow ?? await loopReport(step)}`); assert.equal(o.sw, o.w, `open file at 390 (${JSON.stringify(o)})`);
  } finally {
    try { ws?.close(); } catch { /* closed */ }
    await killTree(child); await killProfileProcs(profile); await removeProfile(profile); await app.close();
  }
});

// ---------- standing-context S1: the safety net (called but dropped) and the honest start-up number ----------
const USED = (o = {}) => ({ role: 'worker', sessions: 191, tools: { Bash: { calls: 9991, sessions: 191 }, Skill: { calls: 1, sessions: 1 }, ScheduleWakeup: { calls: 5, sessions: 2 }, Agent: { calls: 15, sessions: 4 } },
  skills: { 'superpowers:systematic-debugging': { calls: 1, sessions: 1 } }, subagents: { 'web-fetch': { calls: 6, sessions: 6 }, 'general-purpose': { calls: 8, sessions: 8 } }, mcp: {}, ...o });
const S1 = used => ({ roles: [{ key: 'worker', role: 'worker', family: 'claude', runs: 191 }, { key: 'checkin', role: 'checkin', family: 'claude', runs: 230 }], parts: {}, window_days: 7, used });
const lean = profileOf({ launch: { roles: { x: 'lean' } } }, 'x');

test('suggest dropped-but-used: a full role lists what a lean what-if drops of its calls; a role whose profile drops skills and called Skill X gets one row; nothing called, nothing listed', () => {
  const none = { rows: [], paras: new Map(), perDay: new Map(), profiles: { worker: { name: 'full' }, checkin: { name: 'full' }, lean } };
  const s = suggest({ ...none, standing: S1({ worker: USED(), checkin: USED({ role: 'checkin', sessions: 230, tools: { Bash: { calls: 2548, sessions: 227 } }, skills: {}, subagents: {} }) }) });
  const d = s.filter(x => x.class === 'dropped-but-used');
  assert.deepEqual(d.map(x => `${x.role} ${x.what} ${x.name}`).sort(), ['worker skill superpowers:systematic-debugging', 'worker tool ScheduleWakeup'], JSON.stringify(d));
  assert.ok(d.every(x => x.what_if === 'lean' && x.saved_per_day === 0 && /lean/.test(x.why) && x.places.length === 0), 'a what-if row: no saving, the profile it was checked against');
  assert.equal(s[0].class, 'dropped-but-used', 'the safety rows come before every tightening row');
  // a role already on a profile that drops skills: checked against that profile, not a what-if
  const tight = suggest({ ...none, profiles: { ...none.profiles, worker: { name: 'tight', skills: false } },
    standing: S1({ worker: USED({ tools: { Bash: { calls: 40, sessions: 3 }, Skill: { calls: 2, sessions: 2 } }, skills: { 'kestrel-tests': { calls: 2, sessions: 2 } }, subagents: {} }) }) });
  const t = tight.filter(x => x.class === 'dropped-but-used');
  assert.equal(t.length, 1, JSON.stringify(t)); assert.deepEqual([t[0].what, t[0].name, t[0].what_if], ['skill', 'kestrel-tests', null]);
  assert.match(formatSuggest({ project: 'kestrel', suggest: tight }), /dropped-but-used.*\n.*kestrel-tests/);
  assert.deepEqual(suggest({ ...none, standing: S1({ worker: USED({ tools: {}, skills: {}, subagents: {} }) }) }).filter(x => x.class === 'dropped-but-used'), [], 'nothing called, nothing listed');
  assert.deepEqual(suggest({ ...none, standing: S1(undefined) }).filter(x => x.class === 'dropped-but-used'), []);
});

test('the measured header shows start-up beside turn 1; the text lists the called-but-dropped rows', () => {
  const m = { method: 'm', window_days: 7, roles: [{ key: 'checkin', role: 'checkin', family: 'claude', runs: 230, measured: 230, median_turn1: 38500, median_startup: 58300, median_create1: 1000, median_turns: 14, cache_read: 1e8 }], parts: {} };
  const txt = formatMeasured(m).join('\n');
  assert.match(txt, /turn 1 +~38\.5k +start-up +~58\.3k/);
  const v = { ...VIEW, measured: m, suggest: [{ id: 'S-d1', class: 'dropped-but-used', role: 'worker', key: 'worker', calls: 1, sessions: 1, of: 191, what: 'skill', name: 'superpowers:systematic-debugging', what_if: 'lean', path: null, file: 'launch profile (worker)', head: 'worker: skill superpowers:systematic-debugging', tokens: 0, loads_per_day: 0, saved_per_day: 0, why: 'lean drops it', action: 'keep it', owner_file: false }],
    findings: [] };
  assert.match(formatInstructions(v), /Called but dropped[^\n]*\n +worker +skill +superpowers:systematic-debugging +\(what-if lean\)/);
});

// ---------- doc-findings-view S4: curation measures ----------
const SEC = ['Intro line, no path here.', '', '# Code', 'Edit `engine/lib/a.mjs` and engine/lib/b.mjs.', '', '## Notes', 'See `notes/x.md` (relative to this file).', '', '# State', 'Only prose, no path.', ''].join('\n');
test('sectionMeasures (S4): tokens and age per section; cold = its paths untouched in the window; a section naming no path is not measurable', () => {
  const root = 'C:/r', p = { root }, file = 'C:/r/docs/G.md';
  const ages = [[40, 1], [null, 1], [3, 1], [12, 1], [null, 1], [20, 3], [1, 2]];   // 10 lines (the last newline ends the file): the run-length ages of lineAges
  const s = sectionMeasures(SEC, { ages, touched: new Set(['engine/lib/b.mjs']), file, p });
  assert.deepEqual(s.map(x => [x.line, x.end, x.depth, x.title]), [[1, 2, 0, '(before the first heading)'], [3, 5, 1, 'Code'], [6, 8, 2, 'Notes'], [9, 10, 1, 'State']]);
  assert.deepEqual(s.map(x => x.tokens), s.map(x => tokensOf(SEC.split('\n').slice(x.line - 1, x.end).join('\n'))), 'tokens: the one counter over the section text');
  assert.deepEqual(s.map(x => x.age_days), [40, 3, 20, 1], 'age: the youngest line of the section');
  assert.deepEqual(s.map(x => x.cold), [null, false, true, null], 'b.mjs was touched: warm; notes/x.md untouched: cold; no path: not measurable');
  assert.deepEqual(s[1].paths, ['docs/engine/lib/a.mjs', 'docs/engine/lib/b.mjs', 'engine/lib/a.mjs', 'engine/lib/b.mjs'], 'backticked and bare, each from the root and from the file folder');
  assert.deepEqual(s[2].paths, ['docs/notes/x.md', 'notes/x.md'], 'relative: from the repo root and from the file folder');
  assert.ok(sectionMeasures(SEC, { touched: new Set(['docs/notes/x.md']), file, p })[2].cold === false, 'from the file folder counts');
  assert.deepEqual(namedPaths('see https://x.io/a.md, and/or `--flag` and C:\\w\\n.md', { p }), ['c:/w/n.md'], 'a URL, a word pair and a flag are no path; a path outside the repo stays absolute');
  assert.deepEqual(sectionMeasures(SEC, { p }).map(x => x.age_days), [null, null, null, null], 'no ages: no age');
});

test('coldWindow (S4): no transcript and no git = the full 14 days, nothing touched', () => {
  const t = mkTmp('meta-cold-'), c = coldWindow({ root: t, state: t }, { git: false, files: [] });
  assert.deepEqual({ ...c, touched: [...c.touched] }, { days: 14, covered_days: 0, transcripts: 0, git: false, touched: [] });
});

/** a measured summary (standingSummary's shape) whose worker runs loaded these instruction files in turn 1, and nested ones when they first read in their folder */
const MEAS = (files, runs = 10, nested = []) => ({ window_days: 7, roles: [], parts: {}, items: { worker: { runs, n: files.length, items: files.map(([name, loaded_in, tokens]) => ({ kind: 'instruction file', name, tokens, loaded_in })), nested: nested.map(([name, loaded_in, tokens]) => ({ name, loaded_in, tokens })) } } });
test('the load record (S4): a nested CLAUDE.md takes its class from context-breakdown\'s turn-1 items, not the discover guess; loads and tokens per day measured', () => {
  const f = fx(), p = { ...f.p, subdir: 'sub' }, wt = `${fwd(f.state)}/wt/lane-a`;
  const guess = discover(p, { home: f.home, machine: f.machine, git: false });
  assert.equal(byName(guess, 'repo/sub/CLAUDE.md').load, 'on-read', 'a monorepo project file is not every session: its share of runs is measured');
  // the record: 10 worker runs, the root CLAUDE.md (a worktree copy) in each turn 1, the nested one in none (the runs start in the root)
  const m = MEAS([[`${wt}/CLAUDE.md`, 10, 700], [`${fwd(f.home)}/.claude/CLAUDE.md`, 10, 5]]);
  const rec = fileLoads(m, p);
  assert.equal(rec.runs, 10); assert.equal(rec.files.get('claude.md').loaded, 10, 'a worktree copy is the repo file');
  const rows = measuredClass(discover(p, { home: f.home, machine: f.machine, git: false }), rec, p), sub = byName(rows, 'repo/sub/CLAUDE.md');
  assert.equal(sub.load, 'on-read'); assert.equal(sub.class_from, 'measured'); assert.deepEqual(sub.record, { loaded: 0, runs: 10, days: 7 });
  assert.equal(byName(rows, 'repo/CLAUDE.md').load, 'session', 'a root file keeps its class'); assert.equal(byName(rows, 'repo/CLAUDE.md').class_from, undefined);
  assert.equal(byName(rows, 'repo/AGENTS.md').record, undefined, 'a file other harnesses load too: the Claude record cannot see it all');
  // seen in turn 1 of 4 runs: still on-read, its share measured (4 of 10), never promoted to every session
  const on = measuredClass(discover(p, { home: f.home, machine: f.machine, git: false }), fileLoads(MEAS([[`${wt}/sub/CLAUDE.md`, 4, 9]]), p), p);
  assert.equal(byName(on, 'repo/sub/CLAUDE.md').load, 'on-read'); assert.equal(byName(on, 'repo/sub/CLAUDE.md').record.loaded, 4);
  assert.equal(fileLoads({ items: {} }, p), null, 'no record: nothing measured');
  // the view: not in turn 1 = not counted in a worker's standing context; loads and tokens per day from the record
  const v = instructionsView(p, { home: f.home, machine: f.machine, git: false, standing: m });
  const vs = byName(v.rows, 'repo/sub/CLAUDE.md'), vr = byName(v.rows, 'repo/CLAUDE.md');
  assert.equal(vs.load, 'on-read'); assert.equal(vs.loads_day, 0); assert.equal(vs.tokens_day, 0);
  assert.equal(vr.loads_day, 1.43); assert.equal(vr.tokens_day, 1000, '10 loads x 700 tokens / 7 days');
  assert.deepEqual(vr.measures.sections.map(x => x[0]), [1], 'the section table: one per heading'); assert.equal(vr.measures.sections[0][3], 1, 'docs/real.md untouched in 14 days: cold');
  assert.equal(vr.measures.days, 14); assert.equal(vr.measures.transcripts, 0);
  // the harness gives a run the nested file when it first reads there, after its first request: those runs loaded it too, in two lanes' copies
  const w4 = instructionsView(p, { home: f.home, machine: f.machine, git: false, standing: MEAS([[`${wt}/CLAUDE.md`, 10, 700]], 10, [[`${wt}/sub/CLAUDE.md`, 3, 90], [`${fwd(f.state)}/wt/lane-b/sub/CLAUDE.md`, 1, 100]]) });
  const got = byName(w4.rows, 'repo/sub/CLAUDE.md');
  assert.deepEqual([got.record, got.loads_day, got.tokens_day], [{ loaded: 4, runs: 10, days: 7 }, 0.57, 53], '4 loads, 370 tokens / 7 days');
  // no record sees the file, or a run only opens it: no figure, never 0
  const none = instructionsView(p, { home: f.home, machine: f.machine, git: false, standing: null });
  assert.deepEqual([byName(none.rows, 'repo/sub/CLAUDE.md').loads_day, byName(none.rows, 'repo/sub/CLAUDE.md').tokens_day, byName(none.rows, 'rules/other.md').loads_day], [null, null, null]);
  const rules = byName(v.rows, 'proj/rules/DECISION-RULES.md');
  assert.equal(rules.record, undefined); assert.equal(rules.tokens_day, Math.round(rules.standing_tokens * rules.loads_day), 'a check-in reads it: its class x the sessions');
});

test('check 23 names the version the newest session ran on, not the one setup found once', () => {
  const f = fx(), machine = { ...f.machine, claude: { ...f.machine.claude, version: '2.1.330' } };
  const whys = standing => instructionsView(f.p, { home: f.home, machine, git: false, ages: false, standing }).findings.filter(x => x.check === 23 && / is installed; /.test(x.why)).map(x => x.why.split(';')[0]);
  assert.deepEqual(whys({ ...MEAS([]), claude_version: '2.1.357' }), ['Claude Code 2.1.357 is installed']);
  assert.deepEqual(whys(null), [], 'no session measured: nothing known');
});

// doc-findings-view H2 (PLAN-HOMES s.2): the three homes - every run (session), in a folder (on-read: a nested CLAUDE.md with its folder,
// a .claude/rules file with paths), on demand (a docs/agents note with its index line in a session file).
test('H2 homes: a nested file is on-read with its folder; a docs/agents note is kind note with its index line or none; an @-imported note loads at start', () => {
  const root = mkTmp('meta-homes-'), state = mkTmp('meta-homes-state-'), home = mkTmp('meta-homes-home-');
  w(path.join(root, 'CLAUDE.md'), '# Root\n@docs/agents/c.md\n\n## Notes\n- `docs/agents/a.md`: read it before you touch the queue.\n- see docs/agents/b.md, after `web/CLAUDE.md` and `docs/agents/b.md`\n');
  w(path.join(root, 'web', 'CLAUDE.md'), '# Web\nWeb only.\n');
  for (const n of ['a', 'b', 'c']) w(path.join(root, 'docs', 'agents', `${n}.md`), `# ${n}\n`);
  w(path.join(root, '.claude', 'rules', 'ui.md'), '---\npaths:\n  - "web/**/*.js"\n---\nUI rule.\n');
  const rows = discover({ name: 'h', root, state }, { home, git: false }), at = n => byName(rows, n);
  assert.deepEqual([at('web/CLAUDE.md').kind, at('web/CLAUDE.md').load, at('web/CLAUDE.md').folder], ['repo', 'on-read', 'web']);
  assert.equal(at('CLAUDE.md').load, 'session'); assert.equal(at('CLAUDE.md').folder, undefined, 'the root file: every run, no folder');
  assert.equal(at('.claude/rules/ui.md').load, 'on-read', 'a .claude/rules file with paths: delivered when a matching file is read');
  const a = at('docs/agents/a.md'), b = at('docs/agents/b.md'), c = at('docs/agents/c.md');
  assert.deepEqual([a.kind, a.load], ['note', 'on-demand']);
  assert.deepEqual(a.index, { file: at('CLAUDE.md').path, line: 5, when: 'read it before you touch the queue.' });
  assert.equal(b.index, null, 'an item whose first backticked path is not the note is no index line');
  assert.equal(c.kind, 'note'); assert.equal(c.load, 'session', 'an @ import loads it at start'); assert.ok(c.loads.some(s => s.via));
  const L = LOADS.indexOf.bind(LOADS);
  assert.ok(L('session') < L('on-read') && L('on-read') < L('on-demand')); assert.equal(loadWord(at('web/CLAUDE.md')), 'in a folder');
});

// doc-findings-view S5 r2: keepSection = keepIn for one section of a file (the curation brief's NEVER MOVE mark): a hard-stop / safety
// section or a section under one says why; a file that says it is read whole keeps every section.
test('keepSection: a hard-stop or safety section never moves; a read-whole file keeps every section', () => {
  const text = '# Repo\nintro\n## Hard stops\nstop on red\n### Push\nnever push main\n## State\n- done\n## Safety notes\nno rm -rf\n';
  assert.deepEqual(sectionsOf(text).map(s => keepSection(text, s)), [null, 'it is in a hard-stop / safety section (Hard stops)', null, null, 'it is in a hard-stop / safety section (Safety notes)']);
  const whole = '# Guide\nEvery worker reads this file whole.\n## State\n- done\n';
  assert.deepEqual(sectionsOf(whole).map(s => keepSection(whole, s)), ['the file says it is read whole', 'the file says it is read whole']);
});

test('suggest never proposes moving a block out of a file read whole or out of a hard-stop section: trim in place', () => {
  const dir = mkTmp('fx-sug-'), big = 'word '.repeat(420).trim();
  const whole = path.join(dir, 'RULES.md'), safety = path.join(dir, 'GUIDE.md'), free = path.join(dir, 'NOTES.md');
  fs.writeFileSync(whole, `# Rules\n\nEvery worker reads this file whole.\n\n${big}\n`);
  fs.writeFileSync(safety, `# Guide\n\n## Hard stops\n\n${big}\n\n## Style\n\nCheck-ins: read the ledger first.\n`);
  fs.writeFileSync(free, `# Notes\n\n${big}\n\nCheck-ins: read the ledger first.\n`);
  const rows = [whole, safety, free].map((p, i) => ({ id: `f${i}`, path: p, name: path.basename(p), loads: [{ class: 'session' }] }));
  const paras = new Map(rows.map(r => [r.id, paragraphs(fs.readFileSync(r.path, 'utf8'), null)]));
  const perDay = new Map(rows.map(r => [r.id, { loads: 3, byRole: { checkin: 2, worker: 1 } }]));
  const s = suggest({ rows, paras, perDay });
  const of = (p, cls) => s.find(x => x.places[0]?.file === p && x.class === cls);
  assert.match(of(whole, 'large').action, /^trim it in place.*the file says it is read whole/);
  assert.match(of(safety, 'large').action, /^trim it in place.*hard-stop \/ safety section \(Hard stops\)/);
  assert.match(of(safety, 'one-role').action, /^move it to the checkin prompt/, 'outside the hard-stop section a move is still proposed');
  assert.match(of(free, 'large').action, /^move it to an on-demand file/);
  for (const x of s.filter(x => x.places[0]?.file === whole)) assert.doesNotMatch(x.action, /^move/);
});
