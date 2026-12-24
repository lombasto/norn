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
import { itemsOf, tokensFor, inventoryOf, ITEM_KINDS, ctxStoreDir, openStore, setHash, roleItems, flagsOf, flagLines, ADVISE, claudeVersion } from '../engine/lib/ctxitems.mjs';
import { measuredStanding } from '../engine/lib/instructions.mjs';
import { splitParts, standingRuns, standingSummary, toolsUsed } from '../engine/lib/standing.mjs';
import { memoryBlock } from '../engine/lib/lessons.mjs';
import { tokensOf } from '../engine/lib/tokens.mjs';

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

test('items: the memory is an instruction file also in a reminder of its own (as Claude Code sends it since 2.1.348)', () => {
  const h = homeWith(), hd = head(h), c = hd.messages[0].content, all = c[0].text, at = all.indexOf(`Contents of ${path.join(h.home, '.claude', 'projects')}`), inventory = inventoryOf(h.home);
  c.splice(0, 1, { type: 'text', text: all.slice(0, at) + '</system-reminder>\n' }, { type: 'text', text: '<system-reminder>\nAuto-memory is shown below.\n\n' + all.slice(at) });
  const set = itemsOf(hd, { inventory }), was = itemsOf(head(h), { inventory }), files = s => s.items.filter(x => x.kind === 'instruction file').map(x => [x.name, x.source, x.part]);
  assert.deepEqual(files(set), files(was), 'the same four files, wherever the memory rides');
  assert.deepEqual(set.items.filter(x => x.part === 'memory').map(x => [x.kind, path.basename(x.name)]), [['prompt part', 'memory header'], ['instruction file', 'MEMORY.md']]);
  assert.ok(!set.items.some(x => /Auto-memory/.test(x.name)), 'not a reminder of the harness');
  assert.equal(tokensFor(set, 22002).reduce((n, x) => n + x.tokens, 0), 22002);
});

test('items: the agent types are items when their list shares one reminder with the deferred tools (as Claude Code 2.1.3xx sends it)', () => {
  const h = homeWith(), hd = head(h), sys = hd.messages[1].content[0];
  sys.text = sys.text.replace(DEFERRED + AGENTS, DEFERRED.replace('</system-reminder>\n', '') + AGENTS.replace('<system-reminder>\n', ''));
  const set = itemsOf(hd, { inventory: inventoryOf(h.home) }), one = n => set.items.find(x => x.kind === 'agent type' && x.name === n);
  assert.deepEqual(['Explore', 'otter:reviewer', 'planner-x'].map(n => one(n)?.chars), ['- Explore: Fast search ' + 'x'.repeat(60), '- otter:reviewer: Reviews ' + 'r'.repeat(40), '- planner-x: Plans ' + 'p'.repeat(30)].map(t => t.length));
  assert.equal(one('otter:reviewer').part, 'agents');
  assert.equal(tokensFor(set, 22002).reduce((n, x) => n + x.tokens, 0), 22002);
});

// DEC-b-236: the tools loaded up front (Claude Code 2.1.334: one tool_addition block per tool in the system message) are one item per tool
test('items: each tool loaded up front is its own item (DEC-b-236); the items still add up to turn 1', () => {
  const h = homeWith(), hd = head(h), add = (name, n) => ({ type: 'tool_addition', tool: { type: 'tool_definition', definition: { name, description: 'd'.repeat(n), input_schema: {} } } });
  hd.messages[1].content.push(add('mcp__claude_ai_Lantern__lamp_off', 300), add('mcp__claude_ai_Lantern__lamp_dim', 500), add('NotebookEdit', 200));
  const set = itemsOf(hd, { inventory: inventoryOf(h.home) }), one = n => set.items.find(x => x.name === n);
  assert.deepEqual(['mcp__claude_ai_Lantern__lamp_off', 'mcp__claude_ai_Lantern__lamp_dim', 'tool NotebookEdit'].map(n => [one(n)?.kind, one(n)?.part]), [['MCP tool', 'mcp'], ['MCP tool', 'mcp'], ['tool', 'base']]);
  assert.equal(one('mcp__claude_ai_Lantern__lamp_dim').chars, JSON.stringify(add('mcp__claude_ai_Lantern__lamp_dim', 500)).length);
  assert.ok(!set.items.some(x => x.name === 'tool_addition'), 'no block row');
  for (const t of [22002, 21675]) assert.equal(tokensFor(set, t).reduce((n, x) => n + x.tokens, 0), t, `turn 1 = ${t}`);
});

// dwarves S5b (DWARVES 1.4): a dwarf's memory block (lessons.mjs memoryBlock) is its own item, "dwarf memory" in its own part - carved out of the
// headless line where the harness appends it (claude), out of the launch prompt's head elsewhere; names and sizes only, the sum still turn 1
test('items: a dwarf\'s memory block is the "dwarf memory" item of its own part, out of the headless line or the prompt\'s head', () => {
  const dw = { name: 'Brakdun Stonebeard', memory: { lessons: [{ n: 1, text: 'run one test file with norn tests run', where: 'any', state: 'accepted', since: 't' }, { n: 2, text: 'read by line range', where: 'any', state: 'accepted', since: 'u' }] } };
  const block = memoryBlock(dw, { project: 'p', lane: 'l' }), h = homeWith();
  const sys = hd => hd.shape.system[1];
  const a = head(h); sys(a).text += '\n\n' + block;
  const set = itemsOf(a, { inventory: inventoryOf(h.home) }), one = (s, n) => s.items.find(x => x.name === n);
  assert.deepEqual([one(set, 'dwarf memory')?.kind, one(set, 'dwarf memory')?.part, one(set, 'dwarf memory')?.source, one(set, 'dwarf memory')?.chars], ['prompt part', 'dwarf_memory', 'norn', block.length]);
  assert.equal(one(set, 'headless line (--append-system-prompt)').chars, HEADLESS_CORE.length + 2, 'the headless line keeps its own words');
  assert.equal(tokensFor(set, 22002).reduce((n, x) => n + x.tokens, 0), 22002);
  const b = head(h); b.messages[0].content[1].text = `${block}\n\n${PROMPT}`;
  const pset = itemsOf(b, { inventory: inventoryOf(h.home) });
  assert.equal(one(pset, 'dwarf memory')?.chars, block.length, 'a harness with no system-prompt flag: the head of the prompt');
  assert.equal(one(pset, 'the launch prompt').chars, PROMPT.length + 2);
  assert.ok(!JSON.stringify(set).includes('read by line range'), 'no lesson text is stored');
  assert.equal(one(itemsOf(head(h), { inventory: inventoryOf(h.home) }), 'dwarf memory'), undefined, 'no block: no item');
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
  assert.equal(measuredStanding({ state: st }, { machine: { claude: { projects_dir: pdir } }, home: h.home, now: Date.parse('2026-11-13T12:00:00Z') }).claude_version, '2.1.334', 'the version of the sessions rides in the summary');
  // 30 days back to the minute is 13 November 09:15: two of its three runs, and their median was the base of "check-in load since"
  const trend = now => measuredStanding({ state: st }, { machine: { claude: { projects_dir: pdir } }, home: h.home, now: Date.parse(now) }).trend.rows.map(r => [r.day, r.runs]);
  assert.deepEqual([trend('2026-12-12T09:15:00Z'), trend('2026-12-13T09:15:00Z')], [[['2026-11-13', 3]], []], 'the trend holds whole days: today and the 29 before it');
});

test('claudeVersion: the version the newest Claude session ran on, from the rows or the records', () => {
  const r = (created, version, family = 'claude') => ({ created, version, family });
  assert.equal(claudeVersion([r('2026-12-23T23:05:00Z', '2.1.357'), r('2026-11-24T09:00:00Z', '2.1.330'), r('2026-12-24T01:00:00Z', null), r('2026-12-24T02:00:00Z', '1.0.9', 'codex')]), '2.1.357');
  assert.equal(claudeVersion([]), null);
});

// Claude Code writes a folder's CLAUDE.md into the session when it first reads there: a nested_memory entry after the first request
test('nested loads: a CLAUDE.md a run got when it first read in its folder is a load of that run - once, in its own chain, a live run too - and rides in its record', () => {
  const h = homeWith(), st = mkTmp('ctxi-nest-'), pdir = path.join(path.dirname(st), 'projects-' + path.basename(st)), inv = inventoryOf(h.home);
  const NEST = path.join(h.cwd, 'web', 'CLAUDE.md'), TEXT = '# Web\n' + 'w'.repeat(400);
  const got = (f, at, o = {}) => L({ type: 'attachment', isSidechain: false, timestamp: `2026-11-13T${at}:00.000Z`, attachment: { type: 'nested_memory', path: f, content: { path: f, type: 'Project', content: TEXT }, displayPath: 'CLAUDE.md' }, ...o }) + '\n';
  const run = (sid, at, lines, ended = true) => { const f = transcript(pdir, sid, h); fs.appendFileSync(f, lines.join(''));
    const r = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'water', session_id: sid, kind: 'worker', launch_profile: 'lean' } }, { now: () => new Date(at), run: null });
    if (ended) record(st, { kind: 'run', ev: 'end', id: r.id, by: 'launcher', data: { exit: 0, outcome: 'done', transcript: f, usage: { cache_read_input_tokens: 32000 } } }, { now: () => new Date('2026-11-13T11:00:00Z'), run: r.id });
    return r.id; };
  const a = run('n1', '2026-11-13T09:00:00Z', [got(NEST, '10:03'), got(NEST, '10:30')]);   // sent again after a compaction: one load
  run('n2', '2026-11-13T09:01:00Z', [got(NEST, '10:03', { isSidechain: true }), got(path.join(h.cwd, 'CLAUDE.md'), '10:04')]);   // a subagent's own; one it had from the start
  run('n3', '2026-11-13T09:02:00Z', [got(path.join(h.cwd, 'api', 'CLAUDE.md'), '10:02', { isSidechain: true }), got(NEST, '10:03')], false);   // live: from the tail of its scan
  const rebuild = () => standingRuns(st, { executors: {} }, { projectsDir: pdir, now: Date.parse('2026-11-13T12:00:00Z'), days: 7, store: openStore(st), inventory: inv });
  const its = standingSummary(rebuild()).items.worker;
  assert.deepEqual([its.runs, its.nested], [3, [{ name: NEST, tokens: tokensOf(TEXT), loaded_in: 2 }]]);
  assert.ok(!its.items.some(x => x.name === NEST), 'no item of the first request');
  const recs = fs.readFileSync(path.join(ctxStoreDir(st), 'runs.jsonl'), 'utf8');
  assert.deepEqual(recs.trim().split('\n').map(l => JSON.parse(l)).find(r => r.run === a).nested, { [NEST]: tokensOf(TEXT) }, 'path and size'); assert.ok(!recs.includes('wwww'), 'no text');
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
  assert.deepEqual([roleItems([]).runs, roleItems([]).n, roleItems([]).items], [0, 0, []]);
  // a Codex run: turn 1, no split
  const cx = standingSummary([{ id: 9, role: 'worker', family: 'codex', profile: null, turn1: 9000, created: 'x', day: '2026-11-13', items: null }]);
  assert.equal(cx.roles[0].key, 'worker (codex)'); assert.equal(cx.roles[0].median_turn1, 9000); assert.equal(cx.roles[0].split, 'none'); assert.equal(cx.parts['worker (codex)'], undefined);
});

// ---------- S3: use and cost (PLAN 3.1, 3.3, 3.4) ----------
// A hand-built window of one role, 14 days: a lean cell of 4 ended runs (+ 1 live: loaded, its calls unknown) and a full cell of 2. Each
// set's weights add up to its turn 1, so an item's tokens = its weight. The table below is worked out by hand from these numbers.
const item = (kind, name, w, source = 'built-in', part = 'base') => ({ kind, name, source, part, chars: w * 4, w });
const LEAN = [item('tool', 'tool Bash', 4000), item('tool', 'tool PowerShell', 3000), item('tool', 'Skill', 1000, 'built-in', 'skills'), item('skill', 'heron-notes', 500, 'user', 'skills'),
  item('agent type', 'Explore', 500, 'built-in', 'agents'), item('deferred tool', 'Monitor', 100), item('MCP server', 'claude.ai Lantern', 900, 'connector (claude.ai)', 'mcp'),
  item('instruction file', 'C:/made/up/CLAUDE.md', 2000, 'this worktree', 'claude_md'), item('prompt part', 'system prompt', 8000, 'harness')];   // 20,000
const FULL = [...LEAN, item('tool', 'Agent', 5000, 'built-in', 'agents'), item('skill', 'otter:brainstorm', 3000, 'otter@made-up-market', 'plugins'), item('MCP server state', 'heron-db', 1000, 'user', 'mcp'),
  item('hook', 'SessionStart:startup', 1000, 'otter@made-up-market', 'hooks'), item('MCP tool', 'mcp__quill__ink', 10000, 'user', 'mcp')];   // 40,000
const useRun = (id, profile, used, unit_usd, o = {}) => ({ id, role: 'worker', family: 'claude', profile, turn1: profile === 'full' ? 40000 : 20000, model: 'claude-opus-5-5', created: `2026-11-1${id}T08:00:00Z`, day: `2026-11-1${id}`,
  items: { method: 'request', items: profile === 'full' ? FULL : LEAN }, used, unit_usd, cache_read: 1, ...o });
const USE_RUNS = [
  useRun(1, 'lean', { 'tool:Bash': 10, 'tool:PowerShell': 2, 'tool:ToolSearch': 1, 'tool:Monitor': 2 }, 0.001),
  useRun(2, 'lean', { 'tool:Bash': 5 }, 0.002),
  useRun(3, 'full', { 'tool:Bash': 3, 'tool:Agent': 1, 'agent:Explore': 1 }, 0.0005),
  useRun(4, 'lean', { 'tool:Bash': 7 }, 0.003),
  useRun(5, 'full', { 'tool:Bash': 4, 'tool:Skill': 2, 'skill:otter:brainstorm': 2 }, 0.0015),
  useRun(6, 'lean', { 'tool:Bash': 1, 'mcp:claude_ai_Lantern': 3 }, 0.004),
  useRun(7, 'lean', null, null, { live: true })];
// lean (4 ended runs, 20,000 each): never called = Skill 1,000 + Explore 500 + heron-notes 500 = 2,000 per run = 10 % of turn 1;
//   rarely (called in 1 of 4) = PowerShell (2 calls), claude.ai Lantern (3), Monitor (2); Bash 4 of 4; the file and the prompt part are no call kind.
//   $ per week (14 days -> x 0.5): 2,000 x (0.001 + 0.002 + 0.003 + 0.004) x 0.5 = 10.00; per 1k standing tokens 0.01 x 1000 x 0.5 = 5.000; standing 20,000 x 0.01 x 0.5 = 100.00
// full (2 runs, 40,000 each): never = mcp__quill__ink 10,000 + PowerShell 3,000 + heron-db 1,000 + Lantern 900 + heron-notes 500 + Monitor 100 = 15,500 = 38.75 %;
//   Agent, Explore, Skill, otter:brainstorm called in 1 of 2 (50 %: not rare); the hook is no call kind.
//   $ per week 15,500 x 0.002 x 0.5 = 15.50; per 1k 0.002 x 1000 x 0.5 = 1.000; standing 40,000 x 0.002 x 0.5 = 40.00
// the role: 6 runs, (4 x 2,000 + 2 x 15,500) / 6 = 6,500 per run, 39,000 / 160,000 = 24.375 % of turn 1 (0.2438), 10.00 + 15.50 = 25.50 a week
test('use: a hand-built window - per cell and item loaded_in / called_in / calls; per cell and role the never-called tokens, share and $ per week; rarely called apart', () => {
  const r = roleItems(USE_RUNS, { days: 14 }), by = n => r.items.find(x => x.name === n);
  assert.equal(r.runs, 7, 'M = every run with an item set (the live one too)');
  assert.deepEqual([by('tool Bash').loaded_in, by('tool Bash').called_in, by('tool Bash').calls], [7, 6, 30]);
  assert.deepEqual(by('tool Bash').cells, { lean: [4, 4, 23], full: [2, 2, 7] }, 'per cell: [loaded_in, called_in, calls] over its ended runs');
  assert.deepEqual(by('claude.ai Lantern').cells, { lean: [4, 1, 3], full: [2, 0, 0] }, 'an MCP server is called by mcp__<server>__ (claude.ai Lantern = claude_ai_Lantern)');
  assert.deepEqual(by('Monitor').cells, { lean: [4, 1, 2], full: [2, 0, 0] }, 'a deferred tool by its name');
  assert.deepEqual(by('otter:brainstorm').cells, { full: [2, 1, 2] }); assert.deepEqual(by('Explore').cells, { lean: [4, 0, 0], full: [2, 1, 1] });
  assert.deepEqual(by('heron-db').cells, { full: [2, 0, 0] }, 'an MCP server state note by its server');
  assert.deepEqual([by('system prompt').called_in, by('system prompt').calls, by('SessionStart:startup').called_in], [null, null, null], 'no call kind: no calls');
  const u = r.use, cell = p => u.cells.find(c => c.profile === p), names = xs => xs.map(x => x.name);
  const lean = cell('lean'), full = cell('full');
  assert.deepEqual([lean.runs, lean.never_tokens, lean.share, lean.usd_week, lean.rate_1k_week, lean.standing_usd_week], [4, 2000, 0.1, 10, 5, 100]);
  assert.deepEqual(names(lean.never), ['Skill', 'Explore', 'heron-notes']);
  assert.deepEqual(lean.never[0], { kind: 'tool', name: 'Skill', source: 'built-in', tokens: 1000, loaded_in: 4 });
  assert.deepEqual(lean.rarely.map(x => [x.name, x.tokens, x.called_in, x.calls]), [['tool PowerShell', 3000, 1, 2], ['claude.ai Lantern', 900, 1, 3], ['Monitor', 100, 1, 2]], 'rarely called: listed apart, not counted');
  assert.deepEqual([full.runs, full.never_tokens, full.share, full.usd_week, full.rate_1k_week, full.standing_usd_week], [2, 15500, 0.3875, 15.5, 1, 40]);
  assert.deepEqual(names(full.never), ['mcp__quill__ink', 'tool PowerShell', 'heron-db', 'claude.ai Lantern', 'heron-notes', 'Monitor']);
  assert.deepEqual(full.rarely, []);
  assert.deepEqual([u.runs, u.never_tokens, u.share, u.usd_week], [6, 6500, 0.2438, 25.5], 'the role: every ended run by its own cell\'s never-called set');
  // the summary carries the role's figures (no list), the items part the lists
  const s = standingSummary(USE_RUNS, { days: 14 }), w = s.roles.find(x => x.key === 'worker');
  assert.deepEqual(w.never, { runs: 6, never_tokens: 6500, share: 0.2438, usd_week: 25.5 });
  assert.deepEqual(s.items.worker.use, u);
  assert.deepEqual(roleItems([]).use, { runs: 0, never_tokens: 0, share: 0, usd_week: 0, cells: [], now: 'none' });
  assert.equal(u.now, 'lean', 'the current launch = the profile of the newest run');
});

test('use: a run\'s calls by item (main chain, its side chain and its subagents; select: counts for the deferred tool) and the cost of one standing token ride in its record', () => {
  const h = homeWith(), st = mkTmp('ctxi-use-'), pdir = path.join(path.dirname(st), 'projects-' + path.basename(st)), inv = inventoryOf(h.home);
  const r1 = record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'water', session_id: 'u1', kind: 'worker', launch_profile: 'lean' } }, { now: () => new Date('2026-11-13T09:00:00Z'), run: null });
  const f = transcript(pdir, 'u1', h), tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
  fs.appendFileSync(f, [
    L({ type: 'assistant', timestamp: '2026-11-13T10:05:00.000Z', requestId: 'q3', message: { id: 'm3', model: 'claude-opus-5-5', content: [tu('t3', 'ToolSearch', { query: 'select:Monitor,TaskStop' }), tu('t4', 'Skill', { skill: 'otter:brainstorm' }),
      tu('t5', 'Agent', { subagent_type: 'Explore', prompt: 'x' }), tu('t6', 'mcp__claude_ai_Lantern__lamp_on', {}), tu('t7', 'ToolSearch', { query: 'lamp' })],
      usage: { input_tokens: 0, cache_creation_input_tokens: 100, cache_read_input_tokens: 22002, output_tokens: 10, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 0 } } } }),
    L({ type: 'assistant', timestamp: '2026-11-13T10:06:00.000Z', isSidechain: true, requestId: 'q4', message: { id: 'm4', model: 'claude-opus-5-5', content: [tu('t8', 'Grep', { pattern: 'p' })], usage: { input_tokens: 5, cache_read_input_tokens: 900000, output_tokens: 1 } } }),
    L({ type: 'assistant', timestamp: '2026-11-13T10:07:00.000Z', requestId: 'q5', message: { id: 'm5', model: '<synthetic>', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } })].join('\n') + '\n');
  w(path.join(pdir, 'proj-x', 'u1', 'subagents', 'agent-a1.jsonl'), [
    L({ type: 'assistant', timestamp: '2026-11-13T10:05:30.000Z', isSidechain: true, requestId: 's1', message: { id: 'n1', model: 'claude-haiku-5-5', content: [tu('s1', 'WebFetch', { url: 'u' }), tu('s2', 'WebFetch', { url: 'v' })], usage: { input_tokens: 9, output_tokens: 1 } } }),
    L({ type: 'assistant', timestamp: '2026-11-13T10:05:40.000Z', isSidechain: true, requestId: 's2', message: { id: 'n2', model: 'claude-haiku-5-5', content: [tu('s3', 'Bash', { command: 'ls' })], usage: { input_tokens: 9, output_tokens: 1 } } })].join('\n') + '\n');
  const id = r1.id ?? r1.run ?? r1;
  record(st, { kind: 'run', ev: 'end', id, by: 'launcher', data: { exit: 0, outcome: 'done', transcript: f, usage: { cache_read_input_tokens: 54002 } } }, { now: () => new Date('2026-11-13T11:00:00Z'), run: id });
  const rebuild = () => standingRuns(st, { executors: {} }, { projectsDir: pdir, now: Date.parse('2026-11-13T12:00:00Z'), days: 7, store: openStore(st), inventory: inv });
  const [a] = rebuild();
  assert.deepEqual(a.used, { 'tool:Bash': 2, 'tool:ToolSearch': 2, 'tool:Monitor': 1, 'tool:TaskStop': 1, 'tool:Skill': 1, 'skill:otter:brainstorm': 1, 'tool:Agent': 1, 'agent:Explore': 1,
    'tool:mcp__claude_ai_Lantern__lamp_on': 1, 'mcp:claude_ai_Lantern': 1, 'tool:Grep': 1, 'tool:WebFetch': 2 }, 'main chain + side chain + subagent file');
  assert.deepEqual(a.calls.tools, { Bash: 1, ToolSearch: 2, Skill: 1, Agent: 1 }, 'the main-chain calls (toolsUsed) are unchanged');
  // one standing token (P = 22,002) through the main chain's 3 priced calls at Opus 5.5 ($/M: read 0.2, input 4; write 1 h x2, 5 m x1.25):
  // m1 10,000 read + 12,002 written (1 h) = 2,000 + 96,016; m2 22,000 read + 2 written (1 h) = 4,400 + 16; m3 22,002 read = 4,400.4 -> 106,832.4 / 1e6 / 22,002
  // (the side chain's and the subagent's calls carry their own context; the synthetic message is no API call)
  assert.ok(Math.abs(a.unit_usd * 22002 - 0.1068324) < 1e-9, `unit ${a.unit_usd * 22002}`);
  const recs = fs.readFileSync(path.join(ctxStoreDir(st), 'runs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(recs.at(-1).used, a.used); assert.equal(recs.at(-1).unit_usd, a.unit_usd);
  const b = readsUnder(pdir, rebuild);
  assert.equal(b.reads, 0, 'a rebuild reads no transcript: calls and cost come from the record');
  assert.deepEqual([b.out[0].used, b.out[0].unit_usd], [a.used, a.unit_usd]);
  const its = standingSummary(b.out).items.worker.items, x = (k, n) => its.find(i => i.kind === k && i.name === n);
  assert.deepEqual([x('skill', 'otter:brainstorm').called_in, x('agent type', 'Explore').calls, x('MCP server', 'claude.ai Lantern').calls, x('deferred tool', 'mcp__claude_ai_Lantern__lamp_on').calls], [1, 1, 1, 1]);
  assert.deepEqual([x('tool', 'tool Read').called_in, x('tool', 'tool Bash').calls], [0, 2]);
  // a record of the store's older format (no calls by item) is measured again, once
  const old = path.join(ctxStoreDir(st), 'runs.jsonl'), lines = fs.readFileSync(old, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  fs.writeFileSync(old, lines.map(({ v: _v, used: _u, unit_usd: _c, ...rest }) => JSON.stringify(rest)).join('\n') + '\n');
  assert.ok(readsUnder(pdir, rebuild).reads > 0, 'an older record is not trusted'); assert.equal(readsUnder(pdir, rebuild).reads, 0, 'its new record is');
});

// ---------- S7: the flags (PLAN 5) and "asked for, not there" (PLAN 4.5) ----------
// n ended lean runs of the LEAN set (20,000 each; never called: Skill 1,000 + Explore 500 + heron-notes 500 = 2,000 per run = 10 %: both marks
// exactly); called = the main chain's calls (useOf calls) of each run
const flagRuns = (n, { calls = { tools: { Bash: 2 } }, items = LEAN, method = 'request' } = {}) => Array.from({ length: n }, (_, i) => ({ id: 'f' + i, role: 'worker', family: 'claude', profile: 'lean', turn1: 20000,
  created: `2026-11-${String(10 + (i % 9)).padStart(2, '0')}T08:${String(i).padStart(2, '0')}:00Z`, day: '2026-11-10', items: { method, items }, used: { 'tool:Bash': 2, 'tool:PowerShell': 1, 'tool:Monitor': 1, 'mcp:claude_ai_Lantern': 1 }, calls, unit_usd: 0.001 }));
test('flags: "loaded, never called" fires at 2,000 tokens per run or 10 % of turn 1 over >= 20 runs of the current launch, and not under 20 runs', () => {
  assert.deepEqual(ADVISE, { runs: 20, tokens: 2000, share: 0.1 });
  const at = flagsOf('worker', roleItems(flagRuns(20), { days: 14 }));
  assert.deepEqual(at.map(x => [x.kind, x.runs, x.never_tokens, x.share]), [['never', 20, 2000, 0.1]], 'both marks met exactly: it fires');
  assert.equal(at[0].words, 'workers load 2.0k tokens per run that 20 runs never called (10 % of turn 1), about $20 a week at API list prices');
  // 113 runs on the newest launch stood beside tokens, share and $ of 178 runs
  const later = flagsOf('worker', roleItems(flagRuns(30), { days: 14 }), { fresh: 25 });
  assert.deepEqual(later.map(x => [x.runs, x.words]), [[30, 'workers load 2.0k tokens per run that 30 runs never called (10 % of turn 1), about $30 a week at API list prices']], 'the runs the figures are of');
  assert.deepEqual(flagsOf('worker', roleItems(flagRuns(19), { days: 14 })), [], 'under 20 runs: nothing');
  assert.deepEqual(flagsOf('worker', roleItems(flagRuns(30), { days: 14 }), { fresh: 19 }), [], 'under 20 fresh runs of the current launch_sig: nothing');
  // heron-notes called in every run: 1,500 per run = 7.5 %: under both marks
  assert.deepEqual(flagsOf('worker', roleItems(flagRuns(25).map(r => ({ ...r, used: { ...r.used, 'skill:heron-notes': 1 } })), { days: 14 })), []);
  // the share mark alone: a 12,000-token set with the same 1,500 never-called = 12.5 %
  const small = [item('tool', 'tool Bash', 10500), item('tool', 'Skill', 1000, 'built-in', 'skills'), item('agent type', 'Explore', 500, 'built-in', 'agents')];
  const sh = flagsOf('checkin', roleItems(flagRuns(20, { items: small }).map(r => ({ ...r, role: 'checkin', turn1: 12000 })), { days: 14 }));
  assert.deepEqual(sh.map(x => [x.kind, x.never_tokens, x.share]), [['never', 1500, 0.125]]); assert.match(sh[0].words, /^check-ins load 1\.5k tokens per run that 20 runs never called/);
  assert.deepEqual(flagsOf('worker', null), []);
});

test('flags: "asked for, not there" - a main-chain call for a name the run did not load; a file from a folder above; the worst first', () => {
  const runs = flagRuns(3, { calls: { tools: { Bash: 1, WebFetch: 2 }, skills: { ghost: 1 }, subagents: { '(none)': 1, Explore: 1 } } });
  runs.push(...flagRuns(1, { method: 'attachments', calls: { tools: { Ghost: 1 } } }).map(r => ({ ...r, id: 'old' })));
  // the Agent tool loaded, called with subagent_type fork: the tool's own fork of the calling session, never in the agent list
  runs.push(...flagRuns(1, { items: [...LEAN, item('tool', 'Agent', 5000, 'built-in', 'agents')], calls: { tools: { Agent: 1 }, subagents: { fork: 1 } } }).map(r => ({ ...r, id: 'fk' })));
  // a set that did not measure the list: the Agent tool loaded but no agent type item, the Skill tool loaded but no skill item
  runs.push(...flagRuns(1, { items: [...LEAN.filter(x => x.kind !== 'agent type'), item('tool', 'Agent', 5000, 'built-in', 'agents')], calls: { tools: { Agent: 1 }, subagents: { 'general-purpose': 2 } } }).map(r => ({ ...r, id: 'na' })));
  runs.push(...flagRuns(1, { items: LEAN.filter(x => x.kind !== 'skill'), calls: { tools: { Skill: 1 }, skills: { 'wren-notes': 1 } } }).map(r => ({ ...r, id: 'ns' })));
  const it = roleItems(runs, { days: 14 });
  assert.ok(!it.asked.some(a => a.name === 'fork'), 'an agent call of type fork is not judged');
  assert.ok(!it.asked.some(a => a.name === 'general-purpose' || a.name === 'wren-notes'), 'a run whose set holds no agent list / no skill list did not measure it: its calls are not judged');
  assert.deepEqual(it.asked, [{ what: 'tool', name: 'WebFetch', runs: 3, calls: 6, newest: runs[2].created }, { what: 'skill', name: 'ghost', runs: 3, calls: 3, newest: runs[2].created }],
    'Explore was loaded; an agent call with no type is the default one; a tool on a set without the request shape is not judged');
  const above = [...LEAN.filter(x => x.kind !== 'instruction file'), item('instruction file', 'C:/w/repo/CLAUDE.md', 2000, 'folder above: C:/w/repo', 'claude_md')];
  const f = flagsOf('worker', roleItems([...flagRuns(2, { items: above }), ...runs], { days: 14 }));
  assert.deepEqual(f.map(x => [x.kind, x.name]), [['dropped', 'WebFetch'], ['dropped', 'ghost'], ['above', 'C:/w/repo/CLAUDE.md']], 'under 20 runs: no never-called flag');
  assert.ok(!f.some(x => x.kind === 'dropped' && x.name === 'fork'), 'no dropped flag for fork');
  assert.ok(!f.some(x => x.kind === 'dropped' && (x.name === 'general-purpose' || x.name === 'wren-notes')), 'no dropped flag for a list the run did not measure');
  assert.equal(f[0].words, 'worker runs called tool WebFetch that was not loaded (3 runs, 6 calls)');
  assert.equal(f[2].words, 'worker sessions load C:/w/repo/CLAUDE.md from a folder above the one they run in (2.0k tokens)', 'a worktree can lie in another checkout: that is not above the project');
  assert.ok(!JSON.stringify(f).includes('uuu'), 'names and sizes only');
  // norn doctor: one line per flagged role, its worst flag first
  assert.deepEqual(flagLines({ worker: [f[2], f[0], f[1]], merge: [] }), [`${f[0].words} (+2 more flags)`]);
});
