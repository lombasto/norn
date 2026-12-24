// META-STANDING-CONTEXT R1: the standing context every session pays for - measured from the transcripts (turn-1 context, cache
// create, cache reads, turns; per role and per day), split into its parts (harness base, CLAUDE.md chain, memory, hooks, skills,
// agents, MCP, plugins) and the lean launch profiles (policy data -> adapter flags, never --bare). Synthetic transcripts only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record } from '../engine/lib/records.mjs';
import { transcriptHead, splitParts, measureRun, roleOfRun, standingRuns, standingSummary, PARTS, STANDING_METHOD,
  profileDrops, toolsUsed, droppedButUsed, keptMcp, toolKey } from '../engine/lib/standing.mjs';
import { profileOf, PROFILE_DEFAULTS } from '../engine/lib/launchpolicy.mjs';
import { ADAPTERS } from '../engine/lib/harness/index.mjs';
import { chatReadSettings, chatTools } from '../engine/lib/chatact.mjs';
import { buildCommand } from '../engine/lib/runs.mjs';

after(cleanTmp);
const w = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const L = o => JSON.stringify(o);

// the parts of one first request, as Claude Code 2.1.3xx records it (api-request-shape + api-request-blob + api-request)
const HOOK = 'SessionStart hook additional context: <EXTREMELY_IMPORTANT>' + 'h'.repeat(400) + '</EXTREMELY_IMPORTANT>';
const ENV = '\n# Environment\nYou have been invoked in the following environment: \n - Primary working directory: C:/x\n' + 'e'.repeat(200);
const MCP = '\nThe following MCP servers have provided instructions for how to use their tools and resources:\n\n## claude.ai Docs\n' + 'm'.repeat(300);
const SKILLS = '\nThe following skills are available for use with the Skill tool:\n\n- kestrel-tests: Use before running any test' + 's'.repeat(300)
  + '\n- superpowers:brainstorming: You MUST use this before any creative work' + 'p'.repeat(200) + '\n';
const CLAUDEMD = '<system-reminder>\nCodebase and user instructions are shown below.\n\nContents of C:\\r\\CLAUDE.md (project instructions, checked into the codebase):\n\n'
  + 'c'.repeat(500) + '\n\nContents of C:\\' + 'Users\\o\\.claude\\projects\\x\\memory\\MEMORY.md (user\'s auto-memory, persists across conversations):\n\n' + 'y'.repeat(100) + '\n</system-reminder>\n';
const CTX = '<system-reminder>\nAs you answer the user\'s questions, you can use the following context:\n# userEmail\n' + 'u'.repeat(60) + '\n</system-reminder>\n';
const PROMPT = 'Read the brief C:/b/brief.md and execute it exactly.';
const HEADLESS = 'You run headless: nobody answers questions and your process ends with your turn.';
function firstRequest({ agent = 'kestrel-implementer', ts = '2026-11-13T10:00:00.000Z' } = {}) {
  const system = [{ type: 'text', text: "You are Claude Code, Anthropic's official CLI for Claude." }, { type: 'text', text: 'You are an implementer.' + 'a'.repeat(600) + '\n\n' + HEADLESS }];
  const tools = [{ name: 'Bash', description: 'b'.repeat(1000), input_schema: {} }, { name: 'Read', description: 'r'.repeat(400), input_schema: {} },
    { name: 'Skill', description: 'Execute a skill', input_schema: {} }, { name: 'Agent', description: 'Available agent types: kestrel-runner ...' + 'g'.repeat(200), input_schema: {} },
    { name: 'mcp__norn__norn_status', description: 'n'.repeat(150), input_schema: {} }];
  const u = { role: 'user', content: [{ type: 'text', text: CLAUDEMD }, { type: 'text', text: CTX }, { type: 'text', text: PROMPT }] };
  const s = { role: 'system', content: [{ type: 'text', text: HOOK + ENV + MCP + SKILLS }] };
  return [...(agent ? [L({ type: 'agent-setting', agentSetting: agent, sessionId: 's1' })] : []),
    L({ type: 'attachment', attachment: { type: 'hook_additional_context', content: [HOOK] }, timestamp: ts }),
    L({ type: 'api-request-shape', version: '2.1.314', timestamp: ts, shape: { system, tools } }),
    L({ type: 'api-request-blob', hash: 'h1', message: u }), L({ type: 'api-request-blob', hash: 'h2', message: s }),
    L({ type: 'api-request', timestamp: ts, version: '2.1.314', tail: ['h1', 'h2'] })];
}
const asst = (id, ts, cr, cc = 0, input = 2) => L({ type: 'assistant', timestamp: ts, requestId: 'q' + id, message: { id: 'm' + id, model: 'claude-opus-5-5', usage: { input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } } });

function transcriptFile(dir, sid, { agent, day = '2026-11-13', cr = [10000, 22000, 23000], create = 12000 } = {}) {
  const ts = i => `${day}T10:0${i}:00.000Z`;
  const lines = [...firstRequest({ agent, ts: ts(0) }), asst(1, ts(1), cr[0], create)];
  for (let i = 1; i < cr.length; i++) lines.push(asst(i + 1, ts(i + 1), cr[i], 300));
  if (cr.length > 1) lines.push(asst(2, ts(2), cr[1], 300));   // the CLI writes one message in several lines: counted once (message id + request id)
  return w(path.join(dir, 'proj-x', sid + '.jsonl'), lines.join('\n') + '\n');
}

test('measure: turn-1 context, its cache create, total cache reads and turns of one run - each API message once, a resumed run from its own start', () => {
  const st = mkTmp('meta-sc-'), pdir = path.join(path.dirname(st), 'projects');
  const f = transcriptFile(pdir, 'sid-1');
  const h = transcriptHead(f);
  assert.equal(h.version, '2.1.314'); assert.equal(h.agent, 'kestrel-implementer');
  assert.deepEqual(h.usage, { input: 2, cache_create: 12000, cache_read: 10000, context: 22002 });
  const live = measureRun({ id: 'RUN-1', state: 'running', created: '2026-11-13T09:59:59Z', updated: 'x', data: { kind: 'worker', executor: 'claude', session_id: 'sid-1', lane: 'water' } }, { projectsDir: pdir });
  assert.equal(live.turn1, 22002); assert.equal(live.create1, 12000);
  assert.equal(live.cache_read, 10000 + 22000 + 23000, 'the duplicated message line is counted once');
  assert.equal(live.turns, 3); assert.equal(live.role, 'worker'); assert.equal(live.day, '2026-11-13'); assert.equal(live.src, 'transcript');
  // an ended run: the CLI final's usage (= the transcript sum of that process) and its num_turns
  const fin = w(path.join(st, 'final.json'), L({ num_turns: 7, usage: { cache_read_input_tokens: 99999 } }));
  const ended = measureRun({ id: 'RUN-2', state: 'exited', created: '2026-11-13T09:59:59Z', updated: 'y', data: { kind: 'worker', executor: 'claude', session_id: 'sid-1', final: fin, lane: 'mq', stage: 'MERGE' },
    end: { usage: { cache_read_input_tokens: 99999, cache_creation_input_tokens: 5 }, transcript: f } }, { projectsDir: pdir });
  assert.equal(ended.cache_read, 99999); assert.equal(ended.turns, 7); assert.equal(ended.turn1, 22002); assert.equal(ended.role, 'merge'); assert.equal(ended.src, 'end');
  // a resume of the same session: its turn 1 is the first API call at / after its own start
  const resumed = measureRun({ id: 'RUN-3', state: 'running', created: '2026-11-13T10:01:30Z', updated: 'z', data: { kind: 'worker', executor: 'claude', session_id: 'sid-1' } }, { projectsDir: pdir });
  assert.equal(resumed.turn1, 2 + 300 + 22000);
  assert.equal(roleOfRun({ data: { kind: 'checkin' } }), 'checkin'); assert.equal(roleOfRun({ data: { kind: 'worker', lane: 'door-32' } }), 'worker');
  assert.equal(roleOfRun({ data: { kind: 'worker', lane: 'water' } }), 'worker');
});

test('an ended run keeps its stored measurements but not a role inferred from its lane', () => {
  const run = { id: 'RUN-1', state: 'exited', data: { kind: 'worker', lane: 'merge-policy', stage: 'S1' } };
  const store = { runs: new Map([[run.id, { role: 'merge', turn1: 1234 }]]), set: () => null };
  const m = measureRun(run, { store });
  assert.deepEqual([m.role, m.turn1], ['worker', 1234]);
});

test('explain: the standing context split into its parts from the first request, ~tokens shared out by tokensOf of the measured turn 1', () => {
  const st = mkTmp('meta-sc-'), f = transcriptFile(path.join(path.dirname(st), 'projects'), 'sid-2');
  const h = transcriptHead(f), s = splitParts(h);
  const by = Object.fromEntries(s.parts.map(p => [p.key, p]));
  for (const k of ['base', 'agent', 'norn', 'claude_md', 'memory', 'hooks', 'skills', 'plugins', 'agents', 'mcp', 'prompt']) assert.ok(by[k]?.chars > 0, `part ${k}: ${JSON.stringify(by[k])}`);
  assert.equal(by.base.ours, false, 'the harness base prompt + tool schemas: shown, not ours to trim');
  assert.ok(by.skills.items.some(i => i.name === 'kestrel-tests')); assert.ok(by.plugins.items.some(i => i.name === 'superpowers:brainstorming'));
  assert.ok(by.memory.items.some(i => /MEMORY\.md$/.test(i.name))); assert.ok(by.claude_md.items.some(i => /CLAUDE\.md$/.test(i.name)));
  assert.ok(by.mcp.items.some(i => i.name === 'mcp__norn__norn_status'));
  // context-breakdown S2: the split is built on the items (ctxitems.mjs): each carries its kind and source, and the mcp part sums per server
  assert.deepEqual(['tool Bash', 'mcp__norn__norn_status', 'kestrel-tests', 'SessionStart'].map(n => s.parts.flatMap(p => p.items).find(i => i.name === n)).map(i => [i.kind, i.source]),
    [['tool', 'built-in'], ['MCP tool', 'norn'], ['skill', 'bundled'], ['hook', 'user settings']]);
  assert.ok(by.mcp.servers.norn > 0);
  assert.equal(s.parts.reduce((n, p) => n + p.tokens, 0), 22002, 'the parts add up to the measured turn 1 (rounding aside)');
  assert.equal(s.method, 'request'); assert.match(STANDING_METHOD, /first API call/); assert.ok(PARTS.every(p => p.key && p.label));
  // no request shape (an older CLI): the parts from the attachments, the rest is the harness base
  const old = w(path.join(path.dirname(st), 'old.jsonl'), [L({ type: 'attachment', attachment: { type: 'skill_listing', content: '- a: b\n- p:q: r\n' } }),
    L({ type: 'attachment', attachment: { type: 'hook_additional_context', content: ['x'.repeat(400)] } }), asst(1, '2026-11-13T10:00:00Z', 1000, 1000)].join('\n') + '\n');
  const o = splitParts(transcriptHead(old));
  assert.equal(o.method, 'attachments'); assert.ok(o.parts.find(p => p.key === 'hooks').tokens === 94, 'tokensOf of 400 x');
  assert.equal(o.parts.reduce((n, p) => n + p.tokens, 0), 2002);
});

test('a run belongs to the day of this PC it started on: 19:05 in UTC-6 is not the next day of the growth chart', () => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try { assert.equal(measureRun({ id: 'RUN-1', state: 'ended', created: '2026-12-24T01:05:00Z', updated: 'x', data: { kind: 'checkin' } }).day, '2026-12-23'); }
  finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('per role and per day: median standing context, cache create, the day\'s cache-read total (runs.jsonl + the chat\'s segments; codex rows from the rollout)', () => {
  const st = mkTmp('meta-sc-'), base = path.dirname(st), pdir = path.join(base, 'projects'), cdir = path.join(base, 'codex');
  transcriptFile(pdir, 'w1', { cr: [10000, 20000] }); transcriptFile(pdir, 'w2', { cr: [14000, 20000], create: 8000 }); transcriptFile(pdir, 'c1', { agent: null, cr: [30000], day: '2026-11-12' });
  transcriptFile(pdir, 'chat1', { agent: null, cr: [40000, 41000] });
  w(path.join(cdir, '2026', '11', '13', 'rollout-2026-11-13T10-00-00-cx1.jsonl'), [L({ type: 'event_msg', timestamp: '2026-11-13T10:00:01Z', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 9000, cached_input_tokens: 2000, total_tokens: 9100 }, total_token_usage: { input_tokens: 9000, cached_input_tokens: 2000, total_tokens: 9100 } } } }),
    L({ type: 'event_msg', timestamp: '2026-11-13T10:00:05Z', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 9500, cached_input_tokens: 9000 }, total_token_usage: { input_tokens: 18500, cached_input_tokens: 11000, total_tokens: 18700 } } } })].join('\n') + '\n');
  const start = (sid, at, data) => record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'water', session_id: sid, ...data } }, { now: () => new Date(at), run: null });
  start('w1', '2026-11-13T09:00:00Z', { kind: 'worker' }); start('w2', '2026-11-13T09:30:00Z', { kind: 'worker', dwarf: 'brakdun', dwarf_memory: { on: false } }); start('c1', '2026-11-12T09:00:00Z', { kind: 'checkin', lane: 'checkin' });
  start('cx1', '2026-11-13T09:00:00Z', { kind: 'codex', executor: 'codex-sol' });
  w(path.join(st, 'chat', 'thread.jsonl'), L({ kind: 'segment', ts: '2026-11-13T09:00:00Z', n: 1, session_id: 'chat1', why: 'first' }) + '\n');
  const runs = standingRuns(st, { executors: {} }, { projectsDir: pdir, codexDir: cdir, now: Date.parse('2026-11-13T12:00:00Z'), days: 7 });
  assert.equal(runs.length, 5);
  const cx = runs.find(r => r.family === 'codex');
  assert.deepEqual([cx.turn1, cx.cache_read, cx.turns], [9000, 11000, 2]);
  const s = standingSummary(runs);
  const role = k => s.roles.find(r => r.key === k);
  assert.equal(role('worker').runs, 2); assert.equal(role('worker').median_turn1, 22002);
  assert.equal(role('worker').median_create1, (12000 + 8000) / 2);
  assert.equal(role('checkin').runs, 1); assert.equal(role('chat').runs, 1); assert.equal(role('worker (codex)').median_turn1, 9000);
  const d13 = s.days.filter(d => d.day === '2026-11-13'), w13 = d13.find(d => d.role === 'worker');
  assert.equal(w13.cache_read, 30000 + 34000); assert.equal(s.days.find(d => d.day === '2026-11-12' && d.role === 'checkin').cache_read, 30000);
  assert.ok(s.parts.worker?.parts?.length > 5, 'the latest worker run with a request shape explains the split');
  // dwarves S5b: the run's start says what its dwarf memory was (the switch off, or the lessons and characters loaded); the role's part carries it
  assert.deepEqual(s.parts.worker.dwarf_memory, { on: false }, 'the newest worker run: its dwarf memory was held by the switch');
  assert.deepEqual(runs.filter(r => r.role === 'worker' && r.family === 'claude').map(r => r.dwarf_memory), [null, { on: false }], 'a run with no dwarf: none');
  const keys = PARTS.map(x => x.key);
  assert.equal(keys.indexOf('dwarf_memory'), keys.indexOf('norn') + 1, 'the dwarf memory is its own part, next to the headless line'); assert.equal(PARTS[keys.indexOf('dwarf_memory')].label, 'dwarf memory');
  assert.equal(s.method, STANDING_METHOD);
});

// ---------- lean launch profiles: data in policy, flags in the adapters ----------
test('profiles: "full" (default) adds no flag - the command stays byte-same, workers included (DEC-30); a lean / named profile gives a worker strict MCP; "lean" maps to the adapter\'s flags and never --bare', () => {
  assert.deepEqual(profileOf({}, 'checkin'), { name: 'full', ...PROFILE_DEFAULTS.full });
  assert.deepEqual(profileOf({}, 'worker'), { name: 'full', ...PROFILE_DEFAULTS.full }, 'DEC-30: full stays byte-same for a worker too');
  const named = { launch: { roles: { worker: 'tight', merge: 'tight', checkin: 'tight' } } };
  assert.deepEqual(profileOf(named, 'worker'), { name: 'tight', mcp: 'none' }, 'proc-hygiene (4): under a named profile a worker loads no MCP server of the owner\'s setup');
  assert.deepEqual(profileOf(named, 'merge').mcp, 'none'); assert.equal(profileOf(named, 'checkin').mcp, undefined, 'a check-in keeps the profile\'s default');
  assert.deepEqual(profileOf({ launch: { ...named.launch, profiles: { tight: { mcp: 'all' } } } }, 'worker').mcp, 'all', 'a profile that sets mcp wins');
  const pol = { launch: { roles: { worker: 'lean' }, profiles: { lean: { skills: true } } } };
  const lean = profileOf(pol, 'worker');
  assert.equal(lean.name, 'lean'); assert.equal(lean.skills, true, 'a project override keeps the skills'); assert.equal(profileOf(pol, 'checkin').name, 'full');
  const C = ADAPTERS.claude;
  assert.deepEqual(C.profileArgs(profileOf({}, 'checkin')), []);
  assert.deepEqual(C.profileArgs(profileOf({}, 'worker')), []);
  assert.deepEqual(C.profileArgs(profileOf(named, 'worker')), ['--strict-mcp-config']);
  const all = C.profileArgs({ name: 'lean', ...PROFILE_DEFAULTS.lean });
  assert.deepEqual(all, ['--strict-mcp-config', '--setting-sources', 'project,local', '--exclude-dynamic-system-prompt-sections', '--disallowedTools', 'Artifact,Workflow,ScheduleWakeup,ReportFindings'],
    'lean = the calibration (NOTES): skills kept, the unused harness tools dropped');
  assert.ok(C.profileArgs({ name: 'x', skills: false }).includes('--disable-slash-commands'));
  assert.ok(!all.includes('--bare'));
  assert.ok(!C.profileArgs(lean).includes('--disable-slash-commands'));
  assert.ok(C.profileArgs({ name: 'x', tools: ['Read', 'Edit'], disallowed_tools: ['WebFetch'] }).join(' ').includes('--tools Read,Edit --disallowedTools WebFetch'));
  assert.throws(() => C.profileArgs({ name: 'x', bare: true }), /never --bare/);
  // codex / cli: no profile flags known - a stated gap, the command unchanged
  assert.deepEqual(ADAPTERS.codex.profileArgs({ name: 'lean', ...PROFILE_DEFAULTS.lean }), []);
  assert.match(ADAPTERS.codex.profileGap, /no/i);
  const spec = { executor: 'claude', exe: 'claude', lane: 'l', model: 'm', effort: 'e', session_id: 's', worktree: 'C:/w', brief: 'C:/b.md', notes: 'C:/n.md' };
  const a = buildCommand(spec).args, b = buildCommand({ ...spec, profile: profileOf({}, 'checkin') }).args;
  assert.deepEqual(a, b, 'full = today\'s launch');
  assert.deepEqual(buildCommand({ ...spec, profile: profileOf({}, 'worker') }).args, a, 'a full worker: today\'s launch (DEC-30)');
  assert.deepEqual(buildCommand({ ...spec, profile: profileOf(named, 'worker') }).args, [...a, '--strict-mcp-config'], 'a named-profile worker: today\'s launch + strict MCP');
  const l = buildCommand({ ...spec, profile: { name: 'lean', ...PROFILE_DEFAULTS.lean }, mcp: { name: 'norn', command: 'node', args: [] } }).args;
  assert.equal(l.filter(x => x === '--strict-mcp-config').length, 1); assert.ok(l.includes('--exclude-dynamic-system-prompt-sections'));
  const ro = buildCommand({ ...spec, readonly: true, profile: { name: 'lean', ...PROFILE_DEFAULTS.lean } }).args;
  assert.equal(ro.filter(x => x === '--disallowedTools').length, 1, 'one --disallowedTools list');
  assert.match(ro[ro.indexOf('--disallowedTools') + 1], /^Bash,.*Artifact,Workflow/);
  const chat = ADAPTERS.claude.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', readGuard: chatReadSettings(), tools: chatTools(), profile: { name: 'lean', ...PROFILE_DEFAULTS.lean } }).args;
  assert.equal(chat.filter(x => x === '--disallowedTools').length, 1); assert.equal(chat.filter(x => x === '--strict-mcp-config').length, 1);
  assert.deepEqual(ADAPTERS.claude.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', readGuard: chatReadSettings(), tools: chatTools(), profile: { name: 'full' } }).args, ADAPTERS.claude.chatCommand({ exe: 'claude', model: 'm', effort: 'e', session_id: 's', readGuard: chatReadSettings(), tools: chatTools() }).args);
});

// proc-hygiene (4): every worker loaded the owner's Ansys / agentmemory MCP servers. Strict under a lean / named profile (DEC-30: full
// stays byte-same); a server the project or lane names comes from the owner's config into the one --mcp-config, beside Norn's own
test('worker MCP: none under a named profile; launch.mcp_servers + lanes.<glob>.mcp_servers name the servers, read from the owner\'s .claude.json / the worktree\'s .mcp.json', async () => {
  const { launchParts, mcpServersOf } = await import('../engine/lib/launchpolicy.mjs');
  const t = mkTmp('meta-mcp-'), claudeDir = path.join(t, '.claude'), wt = path.join(t, 'wt');
  fs.mkdirSync(claudeDir, { recursive: true }); fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(t, '.claude.json'), JSON.stringify({ mcpServers: { ansys: { command: 'ansys.exe', args: [] }, memory: { command: 'npx', args: ['m'] } } }));
  fs.writeFileSync(path.join(wt, '.mcp.json'), JSON.stringify({ mcpServers: { local: { command: 'l', args: [] } } }));
  const policy = { launch: { roles: { worker: 'tight' }, mcp_servers: ['local'], lanes: { 'fea-*': { mcp_servers: ['ansys', 'gone'] } } } };
  assert.deepEqual(mcpServersOf(policy, 'fea-1'), ['local', 'ansys', 'gone']);
  assert.deepEqual(mcpServersOf(policy, 'docs'), ['local']);
  assert.deepEqual(mcpServersOf({}, 'x'), []);
  const p = launchParts({ project: { policy }, executor: 'claude', lane: 'fea-1', claudeDir, worktree: wt }).profile;
  assert.equal(p.mcp, 'none');
  assert.deepEqual(Object.keys(p.mcp_servers), ['local', 'ansys']); assert.deepEqual(p.mcp_missing, ['gone']);
  const spec = { executor: 'claude', exe: 'claude', lane: 'fea-1', model: 'm', effort: 'e', session_id: 's', worktree: wt, brief: 'C:/b.md', notes: 'C:/n.md' };
  const args = buildCommand({ ...spec, profile: p, mcp: { name: 'norn', command: 'node', args: ['n'] } }).args;
  assert.equal(args.filter(x => x === '--mcp-config').length, 1); assert.equal(args.filter(x => x === '--strict-mcp-config').length, 1);
  assert.deepEqual(Object.keys(JSON.parse(args[args.indexOf('--mcp-config') + 1]).mcpServers), ['local', 'ansys', 'norn']);
  const none = buildCommand({ ...spec, profile: launchParts({ project: { policy: { launch: { roles: { worker: 'tight' } } } }, executor: 'claude', lane: 'x', claudeDir, worktree: wt }).profile }).args;
  assert.ok(none.includes('--strict-mcp-config') && !none.includes('--mcp-config'), 'no server named: strict, none loaded');
  const full = buildCommand({ ...spec, profile: launchParts({ project: {}, executor: 'claude', lane: 'x', claudeDir, worktree: wt }).profile }).args;
  assert.ok(!full.includes('--strict-mcp-config') && !full.includes('--mcp-config'), 'DEC-30: no profile, no server named = today\'s launch');
});

test('profile drops: a lean profile that drops the skills / user setup a brief or agent file names is a doctor row', () => {
  const st = mkTmp('meta-sc-'), base = path.dirname(st);
  const agent = w(path.join(base, 'agents', 'kestrel-implementer.md'), '---\nname: kestrel-implementer\n---\nCovering tests only (skill kestrel-tests). Use mcp__claude_ai_Docs when asked; show it as an Artifact.\n');
  const drops = profileDrops({ name: 'lean', ...PROFILE_DEFAULTS.lean, skills: false }, { role: 'worker', files: [agent], skills: ['kestrel-tests', 'kestrel-capture'] });
  assert.ok(drops.some(d => d.what === 'skill' && d.name === 'kestrel-tests' && d.file === agent), JSON.stringify(drops));
  assert.ok(drops.some(d => d.what === 'mcp')); assert.ok(drops.some(d => d.what === 'tool' && d.name === 'Artifact'));
  assert.ok(!profileDrops({ name: 'lean', ...PROFILE_DEFAULTS.lean }, { role: 'worker', files: [agent], skills: ['kestrel-tests'] }).some(d => d.what === 'skill'), 'lean keeps the skills');
  assert.deepEqual(profileDrops({ name: 'full', ...PROFILE_DEFAULTS.full }, { role: 'worker', files: [agent], skills: ['kestrel-tests'] }), []);
});

test('norn doctor rows: a project whose worker profile is lean names the skills and MCP servers its agent files / briefs need', async () => {
  const { profileDoctorLines } = await import('../engine/lib/standing.mjs');
  const st = mkTmp('meta-sc-'), base = path.dirname(st), home = path.join(base, 'home');
  w(path.join(base, 'p', 'agents', 'kestrel-implementer.md'), 'Covering tests only (skill kestrel-tests).\n');
  w(path.join(base, 'p', 'skills', 'kestrel-tests', 'SKILL.md'), '---\nname: kestrel-tests\n---\n');
  w(path.join(base, 'briefs', 'task-x.md'), 'Use mcp__claude_ai_Docs__create.\n');
  const p = { name: 'kestrel', install: { agents: path.join(base, 'p', 'agents'), skills: path.join(base, 'p', 'skills') }, briefs_dir: path.join(base, 'briefs'), policy: {} };
  assert.deepEqual(profileDoctorLines(p, { home }), [], 'full (default): nothing dropped');
  const lines = profileDoctorLines({ ...p, policy: { launch: { roles: { worker: 'lean' }, profiles: { lean: { skills: false } } } } }, { home });
  assert.ok(lines.some(l => /kestrel-tests/.test(l) && /kestrel-implementer\.md/.test(l)), lines.join('\n'));
  assert.ok(lines.some(l => /mcp__claude_ai_Docs/.test(l) && /task-x\.md/.test(l)), lines.join('\n'));
  // a switch without effect (a plugin's skill in skills_off) is named for a full role too: its items apply
  const ns = profileDoctorLines({ ...p, policy: { launch: { items: { merge: { skills_off: ['otter:brainstorm'] } } } } }, { home });
  assert.ok(ns.some(l => l.startsWith('kestrel: no switch: role merge skills_off otter:brainstorm - ')), ns.join('\n'));
});

test('lean without the user setup: a user-level agent goes inline (--agents), a project agent stays on its own; full is untouched', async () => {
  const { inlineAgent, agentDef } = await import('../engine/lib/launchpolicy.mjs');
  const st = mkTmp('meta-sc-'), base = path.dirname(st), cfg = path.join(base, 'home', '.claude'), wt = path.join(base, 'wt');
  w(path.join(cfg, 'agents', 'kestrel-runner.md'), '---\nname: kestrel-runner\ndescription: Cheap mechanical work\nmodel: sonnet\ntools: Bash, Read, Skill\n---\n\nYou are a runner.\n');
  w(path.join(wt, '.claude', 'agents', 'local-one.md'), '---\nname: local-one\n---\nx\n');
  assert.deepEqual(agentDef(path.join(cfg, 'agents', 'kestrel-runner.md')), { description: 'Cheap mechanical work', prompt: '\nYou are a runner.\n', tools: ['Bash', 'Read', 'Skill'], model: 'sonnet' });
  const lean = { name: 'lean', ...PROFILE_DEFAULTS.lean };
  const p = inlineAgent(lean, 'kestrel-runner', { claudeDir: cfg, worktree: wt });
  assert.equal(p.agents['kestrel-runner'].prompt, '\nYou are a runner.\n');
  const args = ADAPTERS.claude.profileArgs(p), i = args.indexOf('--agents');
  assert.ok(i > 0 && JSON.parse(args[i + 1])['kestrel-runner'].tools.includes('Skill'));
  assert.equal(inlineAgent(lean, 'local-one', { claudeDir: cfg, worktree: wt }).agents, undefined, 'a project agent loads with the project source');
  assert.equal(inlineAgent({ name: 'full' }, 'kestrel-runner', { claudeDir: cfg }).agents, undefined);
  const spec = { executor: 'claude', exe: 'claude', lane: 'l', model: 'm', effort: 'e', session_id: 's', worktree: wt, brief: 'C:/b.md', notes: 'C:/n.md', agent: 'kestrel-runner' };
  const a = buildCommand({ ...spec, profile: p }).args;
  assert.ok(a.includes('--agent') && a.includes('--agents'));
});

// ---------- standing-context S1: what each role really calls (the safety net under every cut) and the start-up context ----------
// one API message that calls tools: its usage (the request's context) + its tool_use blocks; sidechain = a subagent's own call
const call = (id, ts, { cr = 0, cc = 0, input = 2 } = {}, uses = [], extra = {}) => L({ type: 'assistant', timestamp: ts, requestId: 'q' + id, ...extra,
  message: { id: 'm' + id, model: 'claude-opus-5-5', content: uses.map(([name, inp], i) => ({ type: 'tool_use', id: `tu-${id}-${i}`, name, input: inp })),
    usage: { input_tokens: input, cache_creation_input_tokens: cc, cache_read_input_tokens: cr, output_tokens: 10 } } });
const result = (id, text) => L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
function callsFile(dir, sid, msgs, { day = '2026-11-13' } = {}) {
  const ts = i => `${day}T10:${String(i).padStart(2, '0')}:00.000Z`;
  return w(path.join(dir, 'proj-x', sid + '.jsonl'), [...firstRequest({ agent: null, ts: ts(0) }), ...msgs.map((m, i) => m(ts(i + 1)))].join('\n') + '\n');
}

// usage-context S2: shell output keyed by class (file read, search, test runner, build, git, norn, other) - the class of a result's producer
test('a sed -n result is keyed file read, a cargo build is build', () => {
  const sh = (command, name = 'Bash') => toolKey(name, { command });
  assert.equal(sh("sed -n '120,240p' engine/lib/standing.mjs"), 'file read');
  assert.equal(sh('cargo build --release 2>&1 | tail -40'), 'build');
  assert.equal(sh('cd wt && cat src/a.rs | head -50'), 'file read', 'cd is no producer; head after a pipe only cuts the file it gets');
  assert.equal(sh('tail -n 80 build.log'), 'file read');
  assert.equal(sh('Get-Content engine/lib/guard.mjs -TotalCount 40', 'PowerShell'), 'file read');
  assert.equal(sh('grep -rn "toolKey" engine | head'), 'search');
  assert.equal(sh('Get-ChildItem -Recurse src | Select-String "a|b"', 'PowerShell'), 'search', 'a listing piped into a search is a search; the quoted | is no pipe');
  assert.equal(sh('git grep -n toolKey'), 'search');
  assert.equal(sh('cargo test -p core 2>&1 | tail -30'), 'test runner', 'as now');
  assert.equal(sh('norn tests run tests/guard.test.mjs'), 'test runner');
  assert.equal(sh('npm run build'), 'build');
  assert.equal(sh('git log --oneline -5 && git diff --stat'), 'git');
  assert.equal(sh('node engine/bin/norn.mjs guard sources RUN-4'), 'norn');
  assert.equal(sh('meta guard sources RUN-4'), 'other', 'no-shim S3b: the retired name `meta` is no Norn call');
  assert.equal(sh('node engine/bin/meta.mjs guard sources RUN-4'), 'other');
  assert.equal(sh('git log -3 && sed -n 1,80p a.mjs'), 'file read', 'the bulkier kind of two commands wins');
  assert.equal(sh('bash -c "sed -n 1,9p a.txt"'), 'file read', 'a shell -c is read inside');
  assert.equal(sh('ls -la && echo done'), 'other');
  assert.equal(toolKey('Read', { file_path: 'a' }), 'Read');
  assert.equal(toolKey('mcp__norn__norn_status', {}), 'MCP');
});

test('toolsUsed: the tools, skills, subagents and MCP servers each role called (calls / sessions), its own chain only; nothing called, nothing listed', () => {
  const st = mkTmp('meta-sc-'), pdir = path.join(path.dirname(st), 'projects');
  callsFile(pdir, 'w1', [ts => call(1, ts, { cr: 9000 }, [['Bash', { command: 'git status' }], ['Skill', { skill: 'superpowers:systematic-debugging' }]]),
    ts => call(2, ts, { cr: 9500 }, [['Agent', { subagent_type: 'web-fetch', prompt: 'x' }], ['ScheduleWakeup', { delaySeconds: 60 }], ['mcp__claude_ai_Docs__search', { q: 'x' }]]),
    ts => call(3, ts, { cr: 9600 }, [['Glob', { pattern: '*' }]], { isSidechain: true })]);
  callsFile(pdir, 'w2', [ts => call(1, ts, { cr: 9000 }, [['Bash', { command: 'ls' }]]), ts => call(2, ts, { cr: 9100 }, [['Bash', { command: 'ls -la' }]])]);
  callsFile(pdir, 'c1', [ts => call(1, ts, { cr: 9000 }, [['Read', { file_path: 'C:/s/CHECKIN.rendered.md' }]])]);
  const start = (sid, at, data) => record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', lane: 'water', session_id: sid, ...data } }, { now: () => new Date(at), run: null });
  start('w1', '2026-11-13T09:00:00Z', { kind: 'worker' }); start('w2', '2026-11-13T09:30:00Z', { kind: 'worker', dwarf: 'brakdun', dwarf_memory: { on: false } }); start('c1', '2026-11-13T09:40:00Z', { kind: 'checkin', lane: 'checkin' });
  const runs = standingRuns(st, { executors: {} }, { projectsDir: pdir, now: Date.parse('2026-11-13T12:00:00Z'), days: 7 });
  const u = toolsUsed(runs);
  assert.deepEqual(Object.keys(u).sort(), ['checkin', 'worker']);
  assert.equal(u.worker.sessions, 2); assert.equal(u.worker.role, 'worker');
  assert.deepEqual(u.worker.tools, { Bash: { calls: 3, sessions: 2 }, Skill: { calls: 1, sessions: 1 }, Agent: { calls: 1, sessions: 1 }, ScheduleWakeup: { calls: 1, sessions: 1 } },
    'a subagent\'s own tool use (sidechain) is not the role\'s; an MCP tool counts under its server');
  assert.deepEqual(u.worker.skills, { 'superpowers:systematic-debugging': { calls: 1, sessions: 1 } });
  assert.deepEqual(u.worker.subagents, { 'web-fetch': { calls: 1, sessions: 1 } });
  assert.deepEqual(u.worker.mcp, { claude_ai_Docs: { calls: 1, sessions: 1 } });
  assert.deepEqual(u.checkin.tools, { Read: { calls: 1, sessions: 1 } }); assert.deepEqual([u.checkin.skills, u.checkin.subagents, u.checkin.mcp], [{}, {}, {}]);
  assert.deepEqual(toolsUsed([]), {}, 'nothing called, nothing listed');
  // what a lean what-if drops of it: the denied tool, the plugin skill (no user setup), the claude.ai server (strict MCP); web-fetch is built in
  const lean = profileOf({ launch: { roles: { worker: 'lean' } } }, 'worker');
  const d = droppedButUsed(lean, u.worker);
  assert.deepEqual(d.map(x => `${x.what} ${x.name}`).sort(), ['mcp claude_ai_Docs', 'skill superpowers:systematic-debugging', 'tool ScheduleWakeup']);
  assert.match(d.find(x => x.name === 'ScheduleWakeup').why, /lean.*ScheduleWakeup.*1 of 2 sessions/);
  assert.deepEqual(droppedButUsed(lean, u.worker, { keepMcp: ['claude_ai_Docs'] }).map(x => x.name).sort(), ['ScheduleWakeup', 'superpowers:systematic-debugging'], 'a server the policy names stays');
  assert.ok(droppedButUsed(lean, u.worker, { userAgents: ['web-fetch'] }).some(x => x.what === 'subagent' && x.name === 'web-fetch'), 'a user-level agent goes with the user setup');
  assert.deepEqual(droppedButUsed(profileOf({}, 'worker'), u.worker), [], 'full drops nothing');
  assert.deepEqual(droppedButUsed({ name: 'tight', tools: ['Bash', 'Read'] }, u.worker).filter(x => x.what === 'tool').map(x => x.name).sort(), ['Agent', 'ScheduleWakeup', 'Skill'], 'an allow list drops every tool not on it');
});

test('dropped-but-used: a role whose transcripts called Skill X and whose profile drops skills gets one row; nothing called, nothing listed', () => {
  const used = { role: 'worker', sessions: 3, tools: { Bash: { calls: 40, sessions: 3 }, Skill: { calls: 2, sessions: 2 } }, skills: { 'kestrel-tests': { calls: 2, sessions: 2 } }, subagents: {}, mcp: {} };
  const d = droppedButUsed({ name: 'tight', skills: false }, used);
  assert.equal(d.length, 1, JSON.stringify(d));
  assert.deepEqual([d[0].what, d[0].name, d[0].calls, d[0].sessions], ['skill', 'kestrel-tests', 2, 2]);
  assert.match(d[0].why, /tight.*kestrel-tests.*skills: false/);
  assert.deepEqual(droppedButUsed({ name: 'tight', skills: false }, { role: 'worker', sessions: 3, tools: { Bash: { calls: 40, sessions: 3 } }, skills: {}, subagents: {}, mcp: {} }), []);
  assert.deepEqual(droppedButUsed({ name: 'tight', skills: false }, undefined), [], 'a role with no measured session: nothing listed');
});

// "lean drops the subagent implementer" stood over three calls that ran, on lean, in sessions of that very agent: a launch without the user setup gets the
// run's own agent inline (launchpolicy.mjs inlineAgent)
test('dropped-but-used: a run may call its own agent type without the user setup, no other user-level one; an agent type switched off is off for its own runs too', () => {
  const run = (agent, subagents) => ({ role: 'worker', family: 'claude', agent, calls: { tools: {}, skills: {}, subagents, mcp: {} } }), lean = profileOf({ launch: { roles: { worker: 'lean' } } }, 'worker');
  const said = (pr, ...runs) => droppedButUsed(pr, toolsUsed(runs).worker, { userAgents: ['implementer', 'runner'] }).map(x => x.why);
  const own = [run('implementer', { implementer: 2 }), run('implementer', { implementer: 1 })], cross = run('runner', { implementer: 5 });
  assert.deepEqual(said(lean, ...own), []);
  assert.deepEqual(said(lean, ...own, cross), ['lean drops the subagent implementer (a user-level agent; user_setup: false) - role worker called it 5x in 1 of 3 sessions']);
  assert.deepEqual(said({ name: 'tight', agent_types_off: ['implementer'] }, ...own, cross), ['tight drops the subagent implementer (agent_types_off) - role worker called it 8x in 3 of 3 sessions']);
});

test('start-up = turn 1 + the role\'s mandatory reads: the context of the first call after the prompt file (a check-in: + the rules read whole) is read', () => {
  const st = mkTmp('meta-sc-'), base = path.dirname(st), pdir = path.join(base, 'projects');
  const ck = path.join(st, 'CHECKIN.rendered.md'), rules = path.join(base, 'rules', 'RULES.md');
  // turn 1 = 2 + 12000 + 10000; turn 2 reads the rendered prompt; turn 3 = turn 2's context + that read
  callsFile(pdir, 'ck1', [ts => call(1, ts, { cr: 10000, cc: 12000 }, [['Read', { file_path: ck.replace(/\\/g, '/') }]]), () => result('tu-1-0', 'x'.repeat(4000)),
    ts => call(2, ts, { cr: 22000, cc: 19800 }, [['Bash', { command: 'node norn.mjs status' }]]), ts => call(3, ts, { cr: 41800, cc: 500 }, [])]);
  const t0 = '2026-11-13T09:59:00Z', ckRun = (sid, extra = {}) => ({ id: 'RUN-' + sid, state: 'exited', created: t0, updated: 'u', data: { kind: 'checkin', lane: 'checkin', executor: 'claude', session_id: sid, brief: ck, ...extra } });
  const m = measureRun(ckRun('ck1'), { projectsDir: pdir });
  assert.equal(m.turn1, 22002); assert.equal(m.startup, 2 + 22000 + 19800, 'the first call after CHECKIN.rendered.md is read');
  // the rules a check-in reads whole are mandatory too (read by Bash here): start-up is after the last of them
  callsFile(pdir, 'ck2', [ts => call(1, ts, { cr: 10000, cc: 12000 }, [['Read', { file_path: ck }]]), ts => call(2, ts, { cr: 22000, cc: 19800 }, [['Bash', { command: `cat "${rules.replace(/\\/g, '/')}"` }]]),
    ts => call(3, ts, { cr: 41800, cc: 6000 }, [['Write', { file_path: 'C:/s/x.md' }]]), ts => call(4, ts, { cr: 47800, cc: 100 }, [['Read', { file_path: rules }]]), ts => call(5, ts, { cr: 60000 }, [])]);
  const m2 = measureRun(ckRun('ck2'), { projectsDir: pdir, project: { rules_read_whole: [rules] } });
  assert.equal(m2.startup, 2 + 41800 + 6000, 'after the last mandatory read; a re-read later is work, not start-up');
  assert.equal(measureRun(ckRun('ck2'), { projectsDir: pdir }).startup, 2 + 22000 + 19800, 'no rules read whole: the prompt file alone');
  // a worker that never reads its brief: start-up = turn 1
  callsFile(pdir, 'w9', [ts => call(1, ts, { cr: 10000, cc: 12000 }, [['Bash', { command: 'git log' }]]), ts => call(2, ts, { cr: 30000 }, [])]);
  assert.equal(measureRun({ ...ckRun('w9', { kind: 'worker', lane: 'water', brief: path.join(base, 'brief.md') }) }, { projectsDir: pdir }).startup, 22002);
  const s = standingSummary([m, m2]);
  assert.equal(s.roles.find(r => r.key === 'checkin').median_startup, ((2 + 22000 + 19800) + (2 + 41800 + 6000)) / 2);
});

test('norn doctor: a role whose profile drops a tool / skill its own runs called gets a "called but dropped" row; a full role is not read', async () => {
  const { profileDoctorLines } = await import('../engine/lib/standing.mjs');
  const st = mkTmp('meta-sc-'), base = path.dirname(st), home = path.join(base, 'home'), pdir = path.join(base, 'projects'), day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  callsFile(pdir, 'w1', [ts => call(1, ts, { cr: 9000 }, [['ScheduleWakeup', { delaySeconds: 60 }], ['Skill', { skill: 'superpowers:brainstorming' }]])], { day });
  record(st, { kind: 'run', ev: 'start', by: 'launcher', data: { executor: 'claude', kind: 'worker', lane: 'water', session_id: 'w1' } }, { now: () => new Date(`${day}T09:00:00Z`), run: null });
  const p = { name: 'kestrel', state: st, policy: {} };
  assert.deepEqual(profileDoctorLines(p, { home, projectsDir: pdir }), [], 'full: nothing dropped, nothing read');
  const lines = profileDoctorLines({ ...p, policy: { launch: { roles: { worker: 'lean' } } } }, { home, projectsDir: pdir });
  assert.ok(lines.some(l => /^kestrel: called but dropped: .*ScheduleWakeup.*role worker/.test(l)), lines.join('\n'));
  assert.ok(lines.some(l => /called but dropped: .*superpowers:brainstorming/.test(l)), lines.join('\n'));
});

// context-breakdown S4: the new keys in what a profile drops (made-up names); lean also drops the user's own skills (Claude Code 2.1.334, P4)
test('dropped but used: tools_off, agent_types_off, skills_off, a plugins list and the user skills under lean; keptMcp reads lanes.<glob>', () => {
  const used = { role: 'worker', sessions: 4, tools: { PowerShell: { calls: 3, sessions: 2 } }, skills: { 'kestrel-local': { calls: 1, sessions: 1 }, dataviz: { calls: 1, sessions: 1 }, 'otter:brainstorm': { calls: 2, sessions: 1 }, 'heron:x': { calls: 1, sessions: 1 } },
    subagents: { Plan: { calls: 1, sessions: 1 }, 'otter:rev': { calls: 1, sessions: 1 } }, mcp: { plugin_otter_pond: { calls: 1, sessions: 1 }, plugin_heron_db: { calls: 1, sessions: 1 } } };
  const full = profileOf({ launch: { items: { worker: { tools_off: ['PowerShell'], agent_types_off: ['Plan'], skills_off: ['dataviz'], plugins: ['heron@marsh'] } } } }, 'worker', { claudeDir: mkTmp('meta-sc-cfg-') });
  const d = droppedButUsed(full, used), why = n => d.find(x => x.name === n)?.why;
  assert.deepEqual(d.map(x => `${x.what} ${x.name}`).sort(), ['mcp plugin_otter_pond', 'skill dataviz', 'skill otter:brainstorm', 'subagent Plan', 'subagent otter:rev', 'tool PowerShell']);
  assert.match(why('dataviz'), /skills_off/); assert.match(why('Plan'), /agent_types_off/); assert.match(why('otter:brainstorm'), /not in the role's plugins/);
  const lean = profileOf({ launch: { roles: { worker: 'lean' } } }, 'worker');
  assert.match(droppedButUsed(lean, used, { userSkills: ['kestrel-local'] }).find(x => x.name === 'kestrel-local').why, /a user-level skill; user_setup: false/);
  assert.ok(!droppedButUsed(lean, used).some(x => x.name === 'kestrel-local'), 'not a user skill: kept');
  const st = mkTmp('meta-sc-ud-'), f = w(path.join(st, 'brief.md'), 'Use the kestrel-local skill and dataviz.\n');
  assert.deepEqual(profileDrops(lean, { role: 'worker', files: [f], skills: ['kestrel-local'], userSkills: ['kestrel-local'] }).map(x => x.name), ['kestrel-local']);
  assert.match(profileDrops({ name: 'full', skills_off: ['dataviz'] }, { role: 'worker', files: [f], skills: ['dataviz'] })[0].why, /skills_off/);
  assert.deepEqual(keptMcp({ launch: { mcp_servers: ['a'], lanes: { 'fea-*': { mcp_servers: ['ansys'] }, docs: { plugins: ['x@y'] } } } }), ['a', 'ansys']);
});

// savings S1 (RM-b-23): savings.mjs prices each call from this trace, so the row names its model and its 5-min write, and a message the CLI
// streams as several lines counts the line with the most output (its final usage), at the first line's time
test('a trace row carries the model and the 5-min write as fields 6 and 7; a later line of the same message with larger output updates the row', async () => {
  const { transcriptTrace } = await import('../engine/lib/standing.mjs');
  const dir = mkTmp('meta-standing-trace-'), t0 = Date.parse('2026-11-20T10:00:00Z'), iso = s => new Date(t0 + s * 1000).toISOString();
  const a = (id, s, u, model = 'claude-opus-5-5') => L({ type: 'assistant', timestamp: iso(s), requestId: 'req_' + id, message: { id: 'msg_' + id, model, role: 'assistant', content: [{ type: 'text', text: 'x' }], usage: u } });
  const f = w(path.join(dir, 's.jsonl'), [
    a(1, 1, { input_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000, cache_creation: { ephemeral_5m_input_tokens: 9500, ephemeral_1h_input_tokens: 0 }, output_tokens: 5 }),
    a(1, 2, { input_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000, cache_creation: { ephemeral_5m_input_tokens: 9500, ephemeral_1h_input_tokens: 0 }, output_tokens: 700 }),
    a(1, 3, { input_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000, output_tokens: 20 }),
    a(2, 4, { input_tokens: 0, output_tokens: 0 }, '<synthetic>'),
    a(3, 5, { input_tokens: 1, cache_read_input_tokens: 9000, cache_creation_input_tokens: 800, cache_creation: { ephemeral_5m_input_tokens: 300 }, output_tokens: 40 }, 'claude-sonnet-5-5')].join('\n') + '\n');
  const t = transcriptTrace(f);
  assert.deepEqual(t.e, [[t0 + 1000, 0, 3, 9000, 700, 'claude-opus-5-5', 9000], [t0 + 5000, 9000, 1, 800, 40, 'claude-sonnet-5-5', 300]], 'the 5-min part is capped at the write; the synthetic message is no call');
  assert.equal(t.reqs.length, 2);
});
