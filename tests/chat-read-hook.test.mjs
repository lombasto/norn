// chat-read-guard S1 (controller-window S0, "Never reachable from a chat"): the chat's read refusal runs on EVERY call of the CLI's
// read tools - a PreToolUse hook in the chat's one --settings JSON runs `norn read-guard` (readRefusal), inside the working folders
// too, where the CLI asks no leave and norn_approve never sees the call. One rule, two routes: the hook and the permission prompt
// give the same refusal. No real CLI; every secret is a fake in the test's own temp folder.
// reads: engine/bin/cmd/run.mjs, engine/lib/chatact.mjs, engine/lib/scope.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { adapterFor } from '../engine/lib/harness/index.mjs';
import { FILE_RO, chatReadSettings, chatTools } from '../engine/lib/chatact.mjs';
import { handle, context } from '../engine/lib/mcp.mjs';
import { mkTmp } from './helpers/tmp.mjs';

const MCP = { name: 'norn', command: '/x/node', args: ['/m/norn.mjs', 'mcp', '--profile', 'chat'] };
const CHAT_O = { exe: '/x/claude', model: 'm', effort: 'high', session_id: '11111111-2222-4333-8444-555555555555', mcp: MCP, system: 'ROLE', cwd: '/s/chat', addDirs: ['/r/root'], readGuard: chatReadSettings(), tools: chatTools() };
const settingsOf = c => { const i = c.args.flatMap((a, k) => (a === '--settings' ? [k] : [])); assert.equal(i.length, 1, 'exactly one --settings'); return JSON.parse(c.args[i[0] + 1]); };
const entryOf = o => settingsOf(adapterFor('claude').chatCommand({ style: 'stream', ...CHAT_O, ...o })).hooks.PreToolUse[0].hooks[0];

test('(a) the chat command holds one --settings with ONE PreToolUse group: the read tools of FILE_RO, an exec-form entry that fails closed', () => {
  const caps = adapterFor('claude').caps.chat;
  for (const o of [{}, { rawShell: 'ask' }, { rawShell: 'on' }, { resume: true }, { mcp: null }, { style: caps }]) {
    const s = settingsOf(adapterFor('claude').chatCommand({ style: 'stream', ...CHAT_O, ...o })), g = s.hooks.PreToolUse;
    assert.equal(g.length, 1, JSON.stringify(o)); assert.deepEqual(g[0].matcher.split('|').sort(), [...FILE_RO].sort());
    assert.equal(g[0].hooks.length, 1); const e = g[0].hooks[0];
    assert.equal(e.type, 'command'); assert.equal(e.onFailure, 'block'); assert.ok(e.timeout > 0); assert.ok(Array.isArray(e.args) && e.args.length, 'an args list, no shell string');
    assert.ok(!/[\\]/.test(e.command + e.args.join(' ')), 'forward slashes');
  }
  const s = settingsOf(adapterFor('claude').chatCommand({ ...CHAT_O, profile: { name: 'lean', skills_off: ['x'] } }));
  assert.deepEqual(s.skillOverrides, { x: 'off' }); assert.equal(s.hooks.PreToolUse.length, 1, 'one JSON holds both');
  assert.throws(() => adapterFor('claude').chatCommand({ ...CHAT_O, readGuard: undefined }), /read hook/, 'no chat starts without it');
});

// the tree of chat-act.test.mjs secretTree (S0): fake secrets only
const secretTree = () => {
  const s = mkTmp('meta-rg-', 'p'), root = path.join(path.dirname(path.dirname(s)), 'repo'), put = (f, t = 'x') => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t); };
  put('src/a.txt'); put('clean/b.txt'); for (const x of SECRETS) put(x, 'FAKE=1');
  return { s, root, f: x => path.join(root, x), put };
};
// S2 (DEC-b-717): the token files beside the S0 ones
const SECRETS = ['app/.env', 'local/budget.json', 'home/.ssh/config', 'keys/id_ed25519', 'home/.claude/.credentials.json', 'home/.codex/auth.json', 'home/.git-credentials', 'home/.netrc',
  'home/_netrc', 'home/.npmrc', 'home/.pypirc', 'home/.config/gh/hosts.yml', 'home/.aws/credentials', 'keys/server.pem', 'keys/tls.key', 'proj/.git/config'];
// the hook program started as the entry says (its command and args), away from this machine's state; stdin: the payload
const hook = (stdin, envRoot) => {
  const e = entryOf({}), env = { ...process.env, META_ROOT: envRoot }; for (const k of ['META_STATE', 'META_PROJECT', 'META_RUN_ID', 'META_ROLE', 'META_RUN_STATE']) delete env[k];
  const r = spawnSync(e.command, e.args, { input: typeof stdin === 'string' ? stdin : JSON.stringify(stdin), encoding: 'utf8', env, windowsHide: true, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr); return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
};
// S2: a clean read is handed to the CLI's permission prompt (norn_approve), which holds it to the Norn tool roots
const asked = o => { assert.equal(o?.hookEventName, 'PreToolUse'); assert.equal(o.permissionDecision, 'ask'); assert.match(o.permissionDecisionReason, /norn_approve/); };
const denied = (o, re) => { assert.equal(o?.hookEventName, 'PreToolUse'); assert.equal(o.permissionDecision, 'deny'); if (re) assert.match(o.permissionDecisionReason, re); return o.permissionDecisionReason; };

test('(b) the hook program refuses a read of a secret place (inside cwd too, relative, through a link, a search over it) and passes a clean one', () => {
  const { root, f } = secretTree(), envRoot = mkTmp('meta-rg-root-'), run = (tool_name, tool_input, cwd = root) => hook({ tool_name, tool_input, cwd, session_id: 's', hook_event_name: 'PreToolUse' }, envRoot);
  const env = denied(run('Read', { file_path: f('app/.env') }), /a \.env file/); assert.match(env, /never reachable from a chat/);
  for (const x of SECRETS) denied(run('Read', { file_path: f(x) }), null);
  denied(run('Read', { file_path: '.env' }, f('app')), /a \.env file/);
  fs.mkdirSync(f('link')); fs.symlinkSync(f('local'), f('link/inner'), 'junction');
  denied(run('Read', { file_path: f('link/inner/budget.json') }), /local/);
  denied(run('Grep', { pattern: 'x', path: root }), null); denied(run('Glob', { pattern: 'local/*.json' }), /local/);
  asked(run('Read', { file_path: f('src/a.txt') })); asked(run('Grep', { pattern: 'x', path: f('src') })); asked(run('Glob', { pattern: '**/*.txt', path: f('src') }));
  denied(hook('not json', envRoot), /could not read the call/); denied(hook({ tool_input: { file_path: f('src/a.txt') }, cwd: root }, envRoot), /could not read the call/);
  assert.equal(run('mcp__norn__norn_status', {}), null, 'a tool outside FILE_RO is not this check\'s');
});

test('(c) one rule, two routes: the hook and norn_approve refuse each secret file with the same reason', async () => {
  const { s, root, f } = secretTree(), envRoot = mkTmp('meta-rg-root-');
  const ctx = context({ state: s, project: null, profile: 'chat', client: 'chat', env: {}, cli: () => 0, approvalMs: 60000, pollMs: 10, notifyFn: () => {} });
  let n = 0;
  for (const x of SECRETS) {
    const input = { file_path: f(x) }, why = denied(hook({ tool_name: 'Read', tool_input: input, cwd: root }, envRoot), null);
    const d = JSON.parse((await handle({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name: 'norn_approve', arguments: { tool_name: 'Read', input } } }, ctx)).result.content[0].text);
    assert.deepEqual(d, { behavior: 'deny', message: why }, x);
  }
});

test('(d) S2 the case rule in the hook: .ENV, ID_RSA and .Git/Config are refused; a folder LOCAL is not Norn\'s local/ (asked, as any clean read)', () => {
  const { root, f, put } = secretTree(), envRoot = mkTmp('meta-rg-root-'), run = x => hook({ tool_name: 'Read', tool_input: { file_path: f(x) }, cwd: root }, envRoot);
  for (const [x, re] of [['case/.ENV', /a \.env file/], ['case/ID_RSA', /an ssh private key/], ['case/.Git/Config', /a git repository's config/]]) { put(x); denied(run(x), re); }
  put('up/LOCAL/x.json'); asked(run('up/LOCAL/x.json'));
});
