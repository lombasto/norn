// context-breakdown S2: the items of turn 1 (ctxitems.mjs) - every kind of PLAN 2.2 named with its source, the items of a head adding up to
// its turn 1 exactly; the store (one record per ended run, each item set once) so a second rebuild reads no transcript (the reads are
// counted on fs itself); the cells per role and launch profile. Hand-built heads and transcripts with made-up names only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record } from '../engine/lib/records.mjs';
import { HEADLESS_CORE } from '../engine/lib/harness/common.mjs';
import { itemsOf, tokensFor, inventoryOf, ITEM_KINDS, ctxStoreDir, openStore, setHash, roleItems } from '../engine/lib/ctxitems.mjs';
import { splitParts, standingRuns, standingSummary, toolsUsed } from '../engine/lib/standing.mjs';

after(cleanTmp);
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const L = o => JSON.stringify(o);

// ---------- a hand-built home: one installed plugin (otter), one synced (heronkit), a user skill and agent; a project skill ----------
function homeWith() {
  const home = mkTmp('ctxi-home-'), c = path.join(home, '.claude'), cwd = path.join(home, 'wt', 'proj');
  w(path.join(c, 'plugins', 'installed_plugins.json'), L({ version: 2, plugins: { 'otter@made-up-market': [{ scope: 'user' }] } }));
  fs.mkdirSync(path.join(c, 'plugins', 'synced', 'bucket-1', 'heronkit~g2'), { recursive: true });
  fs.mkdirSync(path.join(c, 'skills', 'kestrel-tests'), { recursive: true });
  w(path.join(c, 'agents', 'planner-x.md'), '---\nname: planner-x\n---\n');
  fs.mkdirSync(path.join(cwd, '.claude', 'skills', 'local-skill'), { recursive: true });
  return { home, cwd };
}

// ---------- one first request as Claude Code 2.1.3xx records it, with every item kind ----------
const HOOK = 'SessionStart hook additional context: ' + 'h'.repeat(300);
const ENV = '\n# Environment\nYou have been invoked in the following environment:\n' + 'e'.repeat(150) + '\n';
const MCPI = '# MCP Server Instructions\n\n## quill\n' + 'q'.repeat(200) + '\n\n## claude.ai Lantern\n' + 'l'.repeat(120) + '\n';
const SKILLS = 'The following skills are available for use with the Skill tool:\n\n- kestrel-tests: Use before running tests ' + 's'.repeat(90)
  + '\n- local-skill: A project skill ' + 'k'.repeat(40) + '\n- simplify: Review the changed code ' + 'v'.repeat(60)
  + '\n- otter:brainstorm: Think first ' + 'o'.repeat(70) + '\n- anthropic-skills:docx: Word files ' + 'd'.repeat(50) + '\n- heronkit:global-rule: Org rule ' + 'g'.repeat(30) + '\n';
const DEFERRED = '<system-reminder>\nThe following deferred tools are now available via ToolSearch:\nWebSearch\nmcp__claude_ai_Lantern__lamp_on\nmcp__plugin_otter_pond__dig\n</system-reminder>\n';
const AGENTS = '<system-reminder>\nAvailable agent types for the Agent tool:\n- Explore: Fast search ' + 'x'.repeat(60) + '\n- otter:reviewer: Reviews ' + 'r'.repeat(40) + '\n- planner-x: Plans ' + 'p'.repeat(30) + '\n</system-reminder>\n';
const STATE = '<system-reminder>\nThe following MCP servers are still connecting: heron-db, claude.ai Wren\n</system-reminder>\n';
const files = (home, cwd) => '<system-reminder>\nCodebase and user instructions are shown below.\n\n'
  + `Contents of ${path.join(cwd, 'CLAUDE.md')} (project instructions, checked into the codebase):\n\n` + 'c'.repeat(300) + '\n\n'
  + `Contents of ${path.join(path.dirname(cwd), 'CLAUDE.md')} (project instructions, checked into the codebase):\n\n` + 'u'.repeat(100) + '\n\n'
  + `Contents of ${path.join(home, '.claude', 'CLAUDE.md')} (user's private global instructions for all projects):\n\n` + 'z'.repeat(80) + '\n\n'
  + `Contents of ${path.join(home, '.claude', 'projects', 'p', 'memory', 'MEMORY.md')} (user's auto-memory, persists across conversations):\n\n` + 'm'.repeat(60) + '\n</system-reminder>\n';
const PROMPT = 'Read the brief C:/made/up/brief.md and execute it exactly.';
function head({ home, cwd }, total = 22002) {
  const system = [{ type: 'text', text: "You are Claude Code, the made-up CLI." }, { type: 'text', text: 'You are an implementer.' + 'a'.repeat(400) + '\n\n' + HEADLESS_CORE }];
  const tools = [{ name: 'Bash', description: 'b'.repeat(900), input_schema: {} }, { name: 'Read', description: 'r'.repeat(300), input_schema: {} },
    { name: 'Skill', description: 'Execute a skill', input_schema: {} }, { name: 'Agent', description: 'Launch an agent ' + 'g'.repeat(150), input_schema: {} },
    { name: 'mcp__quill__ink_write', description: 'n'.repeat(120), input_schema: {} }];
  const messages = [{ role: 'user', content: [{ type: 'text', text: files(home, cwd) }, { type: 'text', text: PROMPT }] },
    { role: 'system', content: [{ type: 'text', text: HOOK + ENV + MCPI + SKILLS + DEFERRED + AGENTS + STATE }] }];
  const hookCmd = path.join(home, '.claude', 'plugins', 'cache', 'made-up-market', 'otter', '1.0.0', 'hooks', 'start.sh');
  const attachments = [
    { type: 'hook_success', hookName: 'SessionStart:startup', hookEvent: 'SessionStart', command: hookCmd, stdout: '' },
    { type: 'hook_additional_context', hookName: 'SessionStart:startup', hookEvent: 'SessionStart', content: [HOOK] },
    { type: 'deferred_tools_delta', addedNames: ['WebSearch', 'mcp__claude_ai_Lantern__lamp_on', 'mcp__plugin_otter_pond__dig'], addedLines: ['WebSearch', 'mcp__claude_ai_Lantern__lamp_on', 'mcp__plugin_otter_pond__dig'], pendingMcpServers: ['heron-db'], needsAuthMcpServers: ['claude.ai Wren'] },
    { type: 'agent_listing_delta', addedTypes: ['Explore', 'otter:reviewer', 'planner-x'], addedLines: ['- Explore: Fast search ' + 'x'.repeat(60), '- otter:reviewer: Reviews ' + 'r'.repeat(40), '- planner-x: Plans ' + 'p'.repeat(30)] },
    { type: 'mcp_instructions_delta', addedNames: ['quill', 'claude.ai Lantern'], addedBlocks: ['## quill\n' + 'q'.repeat(200), '## claude.ai Lantern\n' + 'l'.repeat(120)] },
    { type: 'skill_listing', names: ['kestrel-tests', 'local-skill', 'simplify', 'otter:brainstorm', 'anthropic-skills:docx', 'heronkit:global-rule'], content: SKILLS }];
  return { file: null, version: '2.1.334', agent: 'made-up-implementer', model: 'claude-opus-5-5', cwd, ts: 'x', usage: { input: 2, cache_create: 12000, cache_read: total - 12002, context: total },
    shape: { system, tools }, messages, attachments };
}

test('items: every kind of PLAN 2.2 is an item with a name and a source; the items of a head add up to its turn 1 exactly; names and sizes only', () => {
  const h = homeWith(), inv = inventoryOf(h.home), set = itemsOf(head(h), { inventory: inv });
  assert.equal(set.method, 'request'); assert.equal(set.version, '2.1.334'); assert.equal(set.model, 'claude-opus-5-5');
  const kinds = new Set(set.items.map(x => x.kind));
  for (const k of ITEM_KINDS) assert.ok(kinds.has(k), `kind ${k}`);
  for (const x of set.items) { assert.ok(x.name, JSON.stringify(x)); assert.ok(x.source, `${x.kind} ${x.name} has a source`); }
  const src = (kind, name) => set.items.find(x => x.kind === kind && x.name === name)?.source;
  assert.deepEqual([src('tool', 'tool Bash'), src('tool', 'Agent'), src('MCP tool', 'mcp__quill__ink_write')], ['built-in', 'built-in', 'user']);
  assert.deepEqual([src('deferred tool', 'WebSearch'), src('deferred tool', 'mcp__claude_ai_Lantern__lamp_on'), src('deferred tool', 'mcp__plugin_otter_pond__dig')], ['built-in', 'connector (claude.ai)', 'otter@made-up-market']);
  assert.deepEqual([src('MCP server', 'quill'), src('MCP server', 'claude.ai Lantern')], ['user', 'connector (claude.ai)']);
  assert.deepEqual([src('MCP server state', 'heron-db'), src('MCP server state', 'claude.ai Wren')], ['user', 'connector (claude.ai)']);
  assert.deepEqual(['kestrel-tests', 'local-skill', 'simplify', 'otter:brainstorm', 'anthropic-skills:docx', 'heronkit:global-rule'].map(n => src('skill', n)),
    ['user', 'project', 'bundled', 'otter@made-up-market', 'account-synced', 'heronkit@synced']);
  assert.deepEqual(['Explore', 'otter:reviewer', 'planner-x'].map(n => src('agent type', n)), ['built-in', 'otter@made-up-market', 'user']);
  assert.equal(src('hook', 'SessionStart:startup'), 'otter@made-up-market', 'the hook is named by the attachment, its source from its command path');
  const fsrc = set.items.filter(x => x.kind === 'instruction file').map(x => x.source);
  assert.deepEqual(fsrc, ['this worktree', `folder above: ${path.dirname(h.cwd).replace(/\\/g, '/')}`, 'user', 'memory']);
  assert.equal(src('prompt part', 'the launch prompt'), 'norn'); assert.equal(src('prompt part', 'headless line (--append-system-prompt)'), 'norn');
  assert.equal(src('prompt part', 'agent made-up-implementer'), 'agent file'); assert.equal(src('prompt part', 'system: identity'), 'harness');
  // the lines a header names are its own items; the header keeps the rest
  const one = (kind, name) => set.items.find(x => x.kind === kind && x.name === name);
  assert.equal(one('deferred tool', 'WebSearch').chars, 'WebSearch'.length); assert.equal(one('MCP server', 'quill').chars, ('## quill\n' + 'q'.repeat(200)).length);
  assert.equal(one('agent type', 'planner-x').chars, ('- planner-x: Plans ' + 'p'.repeat(30)).length);
  assert.ok(one('prompt part', 'deferred tools header')?.chars > 0, 'the deferred list\'s own words');
  assert.equal(one('deferred tool', 'mcp__plugin_otter_pond__dig').part, 'mcp'); assert.equal(one('deferred tool', 'WebSearch').part, 'base');
  // exact: the items of the head add up to its turn 1, for any turn 1; the categories too
  for (const t of [22002, 21675, 7, 0]) assert.equal(tokensFor(set, t).reduce((n, x) => n + x.tokens, 0), t, `turn 1 = ${t}`);
  const sp = splitParts(head(h), { inventory: inv });
  assert.equal(sp.parts.reduce((n, p) => n + p.tokens, 0), 22002); assert.equal(sp.parts.flatMap(p => p.items).reduce((n, x) => n + x.tokens, 0), 22002);
  assert.ok(sp.parts.find(p => p.key === 'plugins').items.some(x => x.name === 'otter:brainstorm'));
  assert.equal(sp.parts.find(p => p.key === 'mcp').servers.quill > 0, true, 'the mcp part sums per server (Per file rows)');
  // names and sizes only: no item's text, no hook command
  const json = JSON.stringify(set);
  for (const t of ['q'.repeat(50), 'c'.repeat(50), 'h'.repeat(50), 'start.sh', 'Fast search']) assert.ok(!json.includes(t), `no text: ${t.slice(0, 12)}`);
});

test('items: no request shape (an older CLI) - the attachments are weighed, the rest is one row, the sum is still the turn 1', () => {
  const h = homeWith(), hd = { ...head(h, 9000), shape: null, messages: [] };
  const set = itemsOf(hd, { inventory: inventoryOf(h.home) });
  assert.equal(set.method, 'attachments');
  assert.ok(set.items.some(x => x.kind === 'skill' && x.name === 'otter:brainstorm' && x.source === 'otter@made-up-market'));
  assert.ok(set.items.some(x => x.kind === 'deferred tool' && x.name === 'WebSearch'));
  for (const t of [9000, 50]) assert.equal(tokensFor(set, t).reduce((n, x) => n + x.tokens, 0), t, `turn 1 = ${t} (counted past it: shared out)`);
  assert.equal(itemsOf(null), null);
});

// ---------- the store: a transcript per run; reads counted on fs itself ----------
const asst = (id, ts, cr, cc = 0, model = 'claude-opus-5-5') => L({ type: 'assistant', timestamp: ts, requestId: 'q' + id, cwd: 'C:/made/up/wt', message: { id: 'm' + id, model, usage: { input_tokens: 2, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } } });
function transcript(pdir, sid, h, { day = '2026-11-13', create = 12000, model, tool = 'Bash' } = {}) {
  const hd = head(h), ts = i => `${day}T10:0${i}:00.000Z`;
  const lines = [L({ type: 'agent-setting', agentSetting: 'made-up-implementer' }), ...hd.attachments.map(a => L({ type: 'attachment', attachment: a, timestamp: ts(0) })),
    L({ type: 'api-request-shape', version: '2.1.334', timestamp: ts(0), shape: hd.shape }), L({ type: 'api-request-blob', hash: 'b1', message: hd.messages[0] }),
    L({ type: 'api-request-blob', hash: 'b2', message: hd.messages[1] }), L({ type: 'api-request', timestamp: ts(0), version: '2.1.334', tail: ['b1', 'b2'] }),
    asst(1, ts(1), 10000, create, model), L({ type: 'assistant', timestamp: ts(2), requestId: 'q2', message: { id: 'm2', model, content: [{ type: 'tool_use', id: 'tu1', name: tool, input: { command: 'ls' } }], usage: { input_tokens: 2, cache_creation_input_tokens: 300, cache_read_input_tokens: 22000, output_tokens: 10 } } })];
  return w(path.join(pdir, 'proj-x', sid + '.jsonl'), lines.join('\n') + '\n');
}
/** count every read of a file under dir (fs.openSync + fs.readFileSync: the transcript readers' two ways in) while fn runs */
function readsUnder(dir, fn) {
  const o = fs.openSync, r = fs.readFileSync, d = path.resolve(dir).toLowerCase(), hit = f => typeof f === 'string' && path.resolve(f).toLowerCase().startsWith(d);
  let n = 0;
  fs.openSync = (f, ...a) => { if (hit(f)) n++; return o(f, ...a); };
  fs.readFileSync = (f, ...a) => { if (hit(f)) n++; return r(f, ...a); };
  try { return { out: fn(), reads: n }; } finally { fs.openSync = o; fs.readFileSync = r; }
}

test('store: one record per ended run and each item set once; a second rebuild reads 0 transcripts; a new run is the only one read', () => {
  const h = homeWith(), st = mkTmp('ctxi-st-'), pdir = path.join(path.dirname(st), 'projects-' + path.basename(st)), inv = inventoryOf(h.home);
  const start = (sid, at, data) => record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'water', session_id: sid, kind: 'worker', ...data } }, { now: () => new Date(at), run: null });
  const end = (id, at, sid) => record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', transcript: path.join(pdir, 'proj-x', sid + '.jsonl'), usage: { cache_read_input_tokens: 32000 } } }, { now: () => new Date(at), run: id });
  const r1 = start('w1', '2026-11-13T09:00:00Z', { launch_profile: 'lean' }), r2 = start('w2', '2026-11-13T09:30:00Z', { launch_profile: 'lean' });
  transcript(pdir, 'w1', h); transcript(pdir, 'w2', h, { create: 13000 });
  end(r1.id ?? r1.run ?? r1, '2026-11-13T11:00:00Z', 'w1'); end(r2.id ?? r2.run ?? r2, '2026-11-13T11:00:00Z', 'w2');
  const rebuild = () => standingRuns(st, { executors: {} }, { projectsDir: pdir, now: Date.parse('2026-11-13T12:00:00Z'), days: 7, store: openStore(st), inventory: inv });
  const a = readsUnder(pdir, rebuild);
  assert.ok(a.reads >= 2, `the first rebuild reads the transcripts (${a.reads})`);
  assert.equal(a.out.length, 2); assert.ok(a.out.every(r => r.items && r.turn1 > 0 && r.profile === 'lean' && r.model === 'claude-opus-5-5' && r.version === '2.1.334'));
  const recs = fs.readFileSync(path.join(ctxStoreDir(st), 'runs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(recs.length, 2, 'one record per ended run');
  assert.equal(recs[0].set, recs[1].set, 'the same items: one hash'); assert.equal(recs[0].set, setHash(a.out[0].items));
  assert.deepEqual(fs.readdirSync(path.join(ctxStoreDir(st), 'sets')), [`${recs[0].set}.json`], 'each distinct item set stored once');
  for (const k of ['set', 'turn1', 'role', 'profile', 'model', 'version', 'calls']) assert.ok(k in recs[0], `the record keeps ${k}`);
  assert.ok(!fs.readFileSync(path.join(ctxStoreDir(st), 'sets', `${recs[0].set}.json`), 'utf8').includes('q'.repeat(50)), 'a set holds names and sizes, no text');
  const b = readsUnder(pdir, rebuild);
  assert.equal(b.reads, 0, 'the second rebuild reads no transcript');
  assert.deepEqual(b.out.map(r => [r.turn1, r.create1, r.cache_read, r.profile]), a.out.map(r => [r.turn1, r.create1, r.cache_read, r.profile]), 'the same numbers from the records');
  assert.deepEqual(toolsUsed(b.out).worker.tools, { Bash: { calls: 2, sessions: 2 } }, 'the calls ride in the record');
  assert.deepEqual(standingSummary(b.out).items.worker, standingSummary(a.out).items.worker);
  // a new run: only its transcript is read
  const r3 = start('w3', '2026-11-13T10:30:00Z', { launch_profile: 'full' }); transcript(pdir, 'w3', h, { tool: 'Read' }); end(r3.id ?? r3.run ?? r3, '2026-11-13T11:30:00Z', 'w3');
  const c = readsUnder(pdir, rebuild), w3 = path.join(pdir, 'proj-x', 'w3.jsonl');
  assert.ok(c.reads > 0); assert.equal(readsUnder(w3, rebuild).reads, 0, 'and after it is recorded, not again');
  assert.equal(c.out.length, 3);
});

test('cells: per role and launch profile - N, the median, the range, per model; resumed runs apart and out of the median; "loaded in N of M"', () => {
  const set = (names, method = 'request') => ({ method, items: names.map(n => ({ kind: 'tool', name: n, source: 'built-in', part: 'base', chars: 100, w: 10 })) });
  const lean = set(['Bash', 'Read']), full = set(['Bash', 'Read', 'Agent', 'Skill']);
  const run = (id, profile, turn1, o = {}) => ({ id, role: 'worker', family: 'claude', profile, turn1, model: 'claude-opus-5-5', created: `2026-11-13T0${id}:00:00Z`, day: '2026-11-13', items: profile === 'full' ? full : lean, cache_read: 1, ...o });
  const runs = [run(1, 'full', 42000), run(2, null, 38000, { items: null }), run(3, 'lean', 21000), run(4, 'lean', 22000, { model: 'claude-fable-5-2' }), run(5, 'lean', 50000, { resumed: true }), run(6, 'lean', 21400)];
  const s = standingSummary(runs), cells = s.roles.find(r => r.key === 'worker').cells;
  const lc = cells.find(c => c.profile === 'lean');
  assert.deepEqual([lc.runs, lc.fresh, lc.resumed, lc.median_turn1, lc.min_turn1, lc.max_turn1, lc.newest], [4, 3, 1, 21400, 21000, 22000, true]);
  assert.deepEqual(lc.models, [{ model: 'claude-opus-5-5', n: 2, median_turn1: 21200 }, { model: 'claude-fable-5-2', n: 1, median_turn1: 22000 }]);
  assert.deepEqual(cells.map(c => [c.profile, c.runs, c.median_turn1]), [['lean', 4, 21400], ['full', 1, 42000], ['none', 1, 38000]], 'no profile recorded = none');
  const its = s.items.worker;
  assert.equal(its.runs, 5, 'M = the runs with an item set');
  assert.deepEqual(Object.fromEntries(its.items.map(x => [x.name, x.loaded_in])), { Bash: 5, Read: 5, Agent: 1, Skill: 1 });
  assert.equal(s.parts.worker.run, 6, 'the split is the newest run with items'); assert.equal(s.parts.worker.profile, 'lean');
  assert.deepEqual(roleItems([]), { runs: 0, n: 0, items: [] });
  // a Codex run: turn 1, no split
  const cx = standingSummary([{ id: 9, role: 'worker', family: 'codex', profile: null, turn1: 9000, created: 'x', day: '2026-11-13', items: null }]);
  assert.equal(cx.roles[0].key, 'worker (codex)'); assert.equal(cx.roles[0].median_turn1, 9000); assert.equal(cx.roles[0].split, 'none'); assert.equal(cx.parts['worker (codex)'], undefined);
});
