// META-QUEUE-SPEC R1 (RUN-819 / RUN-814: a queued run kept the launch spec of its queue time - a policy change made while it waited never
// reached its launch): the policy-derived parts of a launch spec, resolved in ONE place - by `norn run` at dispatch and again by the
// queue fill at start (runs.mjs fillPass) from the CURRENT project.json + budget.json. What the dispatcher gave explicitly (--model,
// --effort, --agent, --class) stays as given. settings-models S8 (Q-a-113): a launch with a work class and no --model / --effort takes
// the class's routing row (policy.executors.<class>: rowFor), at dispatch and again at fill.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadProject } from './config.mjs';
import { withDefaults, merged, laneMatch, WORK_CLASSES } from './policy.mjs';
import { isTyped, agentFiles, executorInfo, typedExe } from './executors.mjs';
import { presetExe } from './presets.mjs';
import { isLandingStage } from './usageguard.mjs';
import { defaultModel, modelInfo, codexModels, BUILT_IN } from './models.mjs';
import { frontOf } from './instrchecks.mjs';
import { readJsonS as readJson } from './fsnap.mjs';

// ---------- lean launch profiles (policy.launch: { roles: { worker | merge | checkin | chat: name }, profiles: { name: overrides } }) ----------
// harness-agnostic switches; each adapter maps them to its flags (profileArgs) or states a gap (profileGap)
//   mcp: 'all' (default) | 'norn' (only Norn's own server) | 'none';  user_setup: false = the user setup not loaded (plugins with their
//   hooks, skills and agents, ~/.claude/skills and agents, the account-synced skills, the organisation's plugins: Claude Code 2.1.334,
//   context-breakdown probe P4; on 2.1.314 ~/.claude/skills still loaded);  skills: false = no skills;  dynamic_prompt: false = cwd / git status out of the system
//   prompt (cache reuse across runs);  tools / disallowed_tools: [names].  Never bare (it never reads the OAuth login).
// lean = the calibration's best (NOTES, 2026-11-13, haiku, Claude Code 2.1.314: 46.6k -> 20.5k turn 1): skills KEPT - switching them off
// grows the Artifact / Workflow tool schemas by ~10k (48.1k) - and the harness tools no Norn role uses dropped.
export const LEAN_DROP_TOOLS = ['Artifact', 'Workflow', 'ScheduleWakeup', 'ReportFindings'];
export const PROFILE_DEFAULTS = {
  full: {},
  lean: { mcp: 'norn', user_setup: false, dynamic_prompt: false, disallowed_tools: LEAN_DROP_TOOLS },
};
export const PROFILE_ROLES = ['worker', 'merge', 'checkin', 'chat'];
// proc-hygiene (4, census 2026-11-19: 8 ansys-mechanical-mcp + ~32 python + agentmemory for 6 workers that never use them): a worker
// or merge loads no MCP server of the owner's own setup unless the project or lane names it (mcpServersOf). DEC-30 (owner Q-45 / DEC-21):
// only under a lean or named profile - the full profile stays byte-same with a launch without one. A profile that sets mcp itself
// ('all' included) wins; a check-in or the chat keeps the profile's default.
const STRICT_MCP_ROLES = ['worker', 'merge'];
// context-breakdown S4 (PLAN 4.2): switches finer than a profile, each a harness-agnostic key the adapter maps (claude.mjs profileArgs /
// profileSettings; the others' profileGap). policy.launch.items.<role>: tools_off, agent_types_off, skills (false), skills_off, plugins
// (the only plugins the role loads), agents (user agents passed inline); claude_md_excludes: every role; lanes.<glob>: what a lane's runs
// get in addition (mcp_servers, plugins, skills, tools, agents), as the brief's Needs: line (PLAN 4.4). An addition wins over an off-list.
// A project without these keys gets the profile of before them, key for key (the golden test in tests/launch-args.test.mjs).
const uniq = a => [...new Set(a.map(String))];
const NEED_KINDS = { plugin: 'plugins', skill: 'skills', agent: 'agents', tool: 'tools', mcp: 'mcp' };
/** the brief's `Needs: plugin <id>, skill <name>, agent <name>, tool <name>, mcp <server>` line -> { plugins, skills, agents, tools, mcp, bad? } or null (no line) */
export function needsOf(text) {
  const m = String(text ?? '').match(/^\s*(?:[-*]\s+)?Needs:[ \t]*(.*?)\s*$/m);
  if (!m) return null;
  const out = { plugins: [], skills: [], agents: [], tools: [], mcp: [] }, bad = [];
  for (const part of m[1].split(',').map(s => s.trim()).filter(s => s && !/^none$/i.test(s))) {
    const [kind, name, ...rest] = part.replace(/`/g, '').split(/\s+/), k = NEED_KINDS[String(kind).toLowerCase()];
    if (k && name && !rest.length) out[k].push(name); else bad.push(part);
  }
  return bad.length ? { ...out, bad } : out;
}
/** needsOf of a brief file (none, '-' or unreadable: null) */
export const briefNeeds = brief => { if (!brief || brief === '-') return null; try { return needsOf(fs.readFileSync(brief, 'utf8')); } catch { return null; } };   // no brief file to read: no Needs: (the brief's own check refuses a missing one)
/** what policy.launch.lanes (every glob matching the lane) and the brief's Needs: add to a lane's runs -> { plugins, skills, tools, agents } */
function addsOf(L, lane, needs) {
  const hit = Object.entries(L.lanes || {}).filter(([g]) => laneMatch([g], lane)).map(([, v]) => v || {});
  return Object.fromEntries(['plugins', 'skills', 'tools', 'agents'].map(k => [k, uniq([...hit.flatMap(v => v[k] || []), ...(needs?.[k] || [])])]));
}
/**
 * The organisation's synced plugins of this PC (id <name>@synced; Claude Code 2.1.335: not in installed_plugins.json). Each bucket is a
 * folder of <cfg>/plugins/synced with a manifest.json { plugins: [{ name, installationPreference }], staleDirs } and one folder per copy,
 * <name> or <name>~g<N>; a staleDirs folder is an old copy Claude Code does not load, of the others the highest ~g<N> is the live one.
 * -> [{ name, dir (forward slashes), required }] ([] without a readable manifest)
 */
export function syncedPlugins(cfg) {
  const root = path.join(cfg, 'plugins', 'synced'), dirsOf = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; } };   // no synced folder (no organisation plugins on this PC) or an unreadable one: no copies, the plugin is reported missing
  const out = [];
  for (const b of dirsOf(root).map(n => path.join(root, n))) {   // a file beside the buckets (.bucket-...) is no bucket: dirsOf lists folders only
    const m = readJson(path.join(b, 'manifest.json')); if (!Array.isArray(m?.plugins)) continue;
    const stale = m.staleDirs || [], copies = dirsOf(b).filter(d => !stale.includes(d));
    for (const pl of m.plugins) {
      const gen = d => (d === pl.name ? 0 : d.startsWith(`${pl.name}~g`) && /^\d+$/.test(d.slice(pl.name.length + 2)) ? Number(d.slice(pl.name.length + 2)) : -1);
      const best = copies.filter(d => gen(d) >= 0).sort((x, y) => gen(y) - gen(x))[0];
      if (best) out.push({ name: pl.name, dir: path.join(b, best).replace(/\\/g, '/'), required: pl.installationPreference === 'required' });
    }
  }
  return out;
}
const SYNCED_WHY = 'required by the organisation: enabledPlugins does not switch it off (Claude Code 2.1.335); it goes only with the whole user setup (user_setup: false)';
/**
 * The plugins and user agents of a profile made concrete on this PC (claudeDir: the Claude config dir). Without the user setup each
 * plugin rides --plugin-dir <install path> (plugins/installed_plugins.json; an <name>@synced one: its synced folder, syncedPlugins) and
 * each user agent inline (agentDef); with it, `plugins` (the only ones the role loads) turns every other user-enabled plugin off and an
 * added one on (enabledPlugins) - a synced plugin loads anyway and enabledPlugins does not reach it, so a listed one needs nothing and a
 * required one left out is a no_switch entry. Not on this PC: plugins_missing / agents_missing, never guessed.
 */
function onThisPc(p, claudeDir) {
  const ids = p.plugins || p.plugins_add || [], names = p.agents_add || [];
  if (!ids.length && !Array.isArray(p.plugins) && !names.length) return p;
  const out = { ...p }, cfg = claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), isSynced = id => String(id).endsWith('@synced');
  const only = Array.isArray(p.plugins) && p.user_setup !== false, synced = only || ids.some(isSynced) ? syncedPlugins(cfg) : [], syncDir = id => synced.find(s => `${s.name}@synced` === id)?.dir;
  const installed = readJson(path.join(cfg, 'plugins', 'installed_plugins.json'))?.plugins || {}, missing = ids.filter(id => !(isSynced(id) ? syncDir(id) : installed[id]?.[0]?.installPath));
  if (p.user_setup === false) { const dirs = ids.filter(id => !missing.includes(id)).map(id => syncDir(id) || installed[id][0].installPath.replace(/\\/g, '/')); if (dirs.length) out.plugin_dirs = dirs; }
  else {
    const kept = only ? synced.filter(s => s.required && !ids.includes(`${s.name}@synced`)).map(s => `${s.name}@synced`) : [];
    if (kept.length) out.no_switch = [...(p.no_switch || []), ...kept.map(name => ({ key: 'plugins', name, why: SYNCED_WHY }))];
    const on = Object.entries(readJson(path.join(cfg, 'settings.json'))?.enabledPlugins || {}).filter(([, v]) => v).map(([k]) => k);
    const en = { ...(Array.isArray(p.plugins) ? Object.fromEntries(on.filter(id => !ids.includes(id) && !kept.includes(id)).map(id => [id, false])) : {}),
      ...Object.fromEntries(ids.filter(id => !missing.includes(id) && !on.includes(id) && !isSynced(id)).map(id => [id, true])) };
    if (Object.keys(en).length) out.plugins_enabled = en;
  }
  if (missing.length) out.plugins_missing = missing;
  if (names.length && p.user_setup === false) {
    const defs = names.map(n => [n, agentDef(path.join(cfg, 'agents', `${n}.md`))]), gone = defs.filter(([, d]) => !d).map(([n]) => n);
    if (defs.length > gone.length) out.agents = { ...(p.agents || {}), ...Object.fromEntries(defs.filter(([, d]) => d)) };
    if (gone.length) out.agents_missing = gone;
  }
  return out;
}
/**
 * The launch profile of a role under a project's policy: { name, ...switches } ("full" = today's launch; lean / named: strict MCP for
 * workers). In order: the profile's defaults, the project's override of it, the role's items, what the lane adds (policy.launch.lanes,
 * o.needs: the brief's Needs:). o: { lane, needs, claudeDir (plugins / user agents are read there; default the user's config dir) }
 */
export function profileOf(policy, role, { lane, needs, claudeDir } = {}) {
  const L = policy?.launch || {}, name = L.roles?.[role] ?? L.default ?? 'full';
  const p = { name, ...(name !== 'full' && STRICT_MCP_ROLES.includes(role) ? { mcp: 'none' } : {}), ...(PROFILE_DEFAULTS[name] || {}), ...(L.profiles?.[name] || {}) };
  const it = L.items?.[role] || {}, add = addsOf(L, lane, needs), minus = (a, b) => uniq(a || []).filter(x => !b.includes(x));
  if (it.tools_off?.length || add.tools.length) {
    const off = minus([...(p.disallowed_tools || []), ...(it.tools_off || [])], add.tools);
    if (off.length) p.disallowed_tools = off; else delete p.disallowed_tools;
  }
  if (add.tools.length && Array.isArray(p.tools)) p.tools = uniq([...p.tools, ...add.tools]);
  const types = minus(it.agent_types_off, add.agents); if (types.length) p.agent_types_off = types;
  if (it.skills === false) p.skills = false;
  if (add.skills.length && p.skills === false) delete p.skills;   // a skill the lane needs brings the skills back
  // skillOverrides switches an own or account-synced (anthropic-skills:) skill, never a plugin's <plugin>:<skill> (Claude Code 2.1.335):
  // such a name is shown as no_switch (norn doctor), never passed as a switch that does nothing
  const sk = minus(it.skills_off, add.skills), plugSk = sk.filter(n => n.includes(':') && !n.startsWith('anthropic-skills:')), skOff = sk.filter(n => !plugSk.includes(n));
  if (skOff.length) p.skills_off = skOff;
  if (plugSk.length) p.no_switch = plugSk.map(name => ({ key: 'skills_off', name, why: `a plugin's skill goes only with its plugin (skillOverrides does not reach it): policy.launch.items.${role}.plugins is the switch` }));
  if (Array.isArray(it.plugins)) p.plugins = uniq([...it.plugins, ...add.plugins]); else if (add.plugins.length) p.plugins_add = add.plugins;
  const ag = uniq([...(it.agents || []), ...add.agents]); if (ag.length) p.agents_add = ag;
  if (L.claude_md_excludes?.length) p.claude_md_excludes = uniq(L.claude_md_excludes);
  const asked = needs && Object.fromEntries(Object.entries(needs).filter(([k, v]) => k !== 'bad' && v.length));
  if (asked && Object.keys(asked).length) p.needs = asked;   // the run record's launch_needs
  return onThisPc(p, claudeDir);
}
/** the MCP servers a lane's run may load, by name: policy.launch.mcp_servers (every lane) + launch.lanes.<lane glob>.mcp_servers */
export function mcpServersOf(policy, lane) {
  const L = policy?.launch || {};
  const byLane = Object.entries(L.lanes || {}).filter(([g]) => laneMatch([g], lane)).flatMap(([, v]) => v?.mcp_servers || []);
  return [...new Set([...(L.mcp_servers || []), ...byLane].map(String))];
}
/** null = the brief's Needs: may launch, else the refusal. An MCP server starts processes on this PC: a worker loads one only when the
 *  project or its lane names it (proc-hygiene 4, DEC-30), so a Needs: mcp the policy does not cover is refused before the run starts. */
export function needsRefusal(needs, policy, lane) {
  if (needs?.bad?.length) return `Needs: ${needs.bad.join(', ')}: want <kind> <name>, kinds plugin | skill | agent | tool | mcp`;
  const ok = mcpServersOf(policy, lane), no = (needs?.mcp || []).filter(m => !ok.includes(m));
  return no.length ? `Needs: mcp ${no.join(', ')}: the policy names no such MCP server for lane ${lane} (an MCP server starts processes on this PC) - `
    + `allow it with policy.launch.lanes ${JSON.stringify({ [lane]: { mcp_servers: no } })} in project.json` : null;
}
/** launch_sig: a short hash of a launch's resolved switches (the profile and the memory switch; MCP servers and inline agents by name):
 *  the runs of one signature launched alike (PLAN 4.5 "since the change") */
export function launchSig(profile, memory) {
  const { needs, no_switch: noSwitch, mcp_servers: mcp, agents, ...p } = profile || {};   // needs / no_switch pass no flag: same flags, same signature
  const canon = v => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v);
  const s = canon({ ...p, name: p.name || 'full', memory: memory === 'off' ? 'off' : 'on', ...(mcp ? { mcp_servers: Object.keys(mcp) } : {}), ...(agents ? { agents: Object.keys(agents) } : {}) });
  return crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex').slice(0, 10);
}
/** each named server's definition from the owner's Claude config (<config dir>/.claude.json or the one beside it, then the worktree's
 *  .mcp.json) -> { found: { name: def }, missing: [names] } */
export function mcpDefs(names, { claudeDir, worktree } = {}) {
  const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8'))?.mcpServers || {}; } catch { return {}; } };
  const pools = [claudeDir && path.join(claudeDir, '.claude.json'), claudeDir && path.join(path.dirname(claudeDir), '.claude.json'), worktree && path.join(worktree, '.mcp.json')].filter(Boolean).map(read);
  const found = {}, missing = [];
  for (const n of names) { const d = pools.find(p => p[n])?.[n]; if (d) found[n] = d; else missing.push(n); }
  return { found, missing };
}
// META-PRACTICE-P1 (Q1 = yes, DIR-49): the auto-memory folder per role, a launch key apart from the profile (the profile stays
// byte-same). Default per REPORT sec. 5.5: workers + merges off (their rules live in versioned files; Claude Code does the same for its
// subagents, and it keeps workers out of the controller's notebook); check-ins + the chat on. policy.launch.memory.<role> = on | off.
export const MEMORY_DEFAULT = { worker: 'off', merge: 'off', checkin: 'on', chat: 'on' };
export const memoryOf = (policy, role) => (policy?.launch?.memory?.[role] ?? MEMORY_DEFAULT[role] ?? 'on') === 'off' ? 'off' : 'on';
/** the launch env with auto memory off (Claude Code's documented switch); on = the switch deleted (null: supervisor.mjs) - a launch from
 *  a memory-off session inherits it otherwise (META-QUEUE-SPEC R1, live: an "on" run under a worker loaded 0 memory tokens).
 *  MAIL-a-680: the headless CLI stops a run's background subagents 10 min after its last turn and exits with no result, losing the
 *  subagent's work; 0 = wait as long as they run (the run's time limit and Norn's context guard still bound it). Every role's launch
 *  env passes here (launchParts: worker + merge; tick.mjs: the check-in); another executor ignores a CLAUDE_CODE_ key. */
export const memoryEnv = (env, mem) => ({ ...(env || {}), CLAUDE_CODE_DISABLE_AUTO_MEMORY: mem === 'off' ? '1' : null, CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' });
/** A resolve is landing work like MERGE. The lane selects additions, never the role. */
export const roleOfSpec = o => (o.kind === 'checkin' ? 'checkin' : isLandingStage(o.stage) ? 'merge' : 'worker');

/** an agent file (frontmatter + body) -> the --agents definition { description, prompt, tools?, model? } (Claude Code), or null */
export function agentDef(file) {
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const { end, meta: fm, body } = frontOf(t), tools = typeof fm.tools === 'string' ? fm.tools.split(/\s*,\s*/).filter(Boolean) : fm.tools;
  if (!end) return null;
  return { description: fm.description || fm.name || path.basename(file, '.md'), prompt: body, ...(tools?.length ? { tools } : {}), ...(fm.model ? { model: fm.model } : {}) };
}
/**
 * A profile without the user setup (user_setup: false) also loses the user-level agents (~/.claude/agents; calibration: "--agent not
 * found"). The run's agent from the user config dir is then passed inline (profile.agents -> --agents); a project agent
 * (<worktree>/.claude/agents) still loads with the project source. o: { claudeDir, worktree } -> the profile (+ agents)
 */
export function inlineAgent(profile, agent, { claudeDir, worktree } = {}) {
  if (!profile || profile.user_setup !== false || !agent) return profile;
  if (worktree && fs.existsSync(path.join(worktree, '.claude', 'agents', `${agent}.md`))) return profile;
  const def = claudeDir ? agentDef(path.join(claudeDir, 'agents', `${agent}.md`)) : null;
  return def ? { ...profile, agents: { ...(profile.agents || {}), [agent]: def } } : profile;
}

/**
 * The Claude agents a run may name with --agent: the user's (<claudeDir>/agents), the worktree's (.claude/agents) and the project's own
 * (install.agents). -> sorted names. A plugin agent (plugin:name) is not listed here and is never refused (Claude Code resolves it).
 */
export const knownAgents = ({ claudeDir, worktree, project } = {}) =>
  [...new Set([claudeDir && path.join(claudeDir, 'agents'), worktree && path.join(worktree, '.claude', 'agents'), project?.install?.agents].flatMap(agentFiles))].sort();
/** null = agent ok (none, a plugin agent, or a known one); else the refusal text. A Claude run on an unknown agent used to start and
 *  crash at once ("--agent 'worker' not found"): it is refused before it starts, naming the agents there are. */
export function agentRefusal(agent, o = {}) {
  if (!agent || String(agent).includes(':')) return null;
  const names = knownAgents(o);
  return names.includes(agent) ? null : `--agent ${agent}: no such agent (known: ${names.join(', ') || 'none'}; or leave --agent out)`;
}

// settings-models S8: the routing row of a launch. The row is taken only by an executor of its model family: a Claude row never
// reaches a Codex executor, a Codex row never the Claude one (a codex executor takes its own model line only: models.mjs codexModels).
// A row with a blank model belongs to the family of the executor it names (auto = any; a role agent runs as a Claude worker). The fake
// and the typed executors bring their own model and effort: no row. A model the built-in list does not know fits no executor.
const HARNESS = { claude: 'claude', 'codex-sol': 'codex', 'codex-astra': 'codex', agy: 'agy' };
/** the row a launch of `executor` with work class `cls` takes a blank --model / --effort from: { model, effort } ('' = a blank cell), or null */
export function rowFor(pol, cls, executor, project) {
  const h = HARNESS[executor], e = cls && Object.hasOwn(WORK_CLASSES, cls) ? pol?.executors?.[cls] : null;
  if (!h || !e) return null;
  const named = !e.executor || e.executor === 'auto' ? h : HARNESS[e.executor] ?? (isTyped(project?.executors?.[e.executor] || {}) ? null : 'claude');
  const fits = e.model ? (h === 'claude' ? modelInfo(BUILT_IN, e.model).harness === 'claude' : h === 'agy' ? modelInfo(BUILT_IN, e.model).harness === 'agy' : codexModels(BUILT_IN, executor).includes(e.model)) : named === h;
  return fits ? { model: e.model || '', effort: e.effort || '' } : null;
}

/** the parts the fill resolves again, in record order (profile: with the role's items, the lane's additions and the brief's Needs:) */
export const FILL_PARTS = ['memory', 'profile', 'model', 'effort', 'agent', 'class'];
/** the flags that win over the policy (flag name -> spec key) */
const EXPLICIT = { model: 'model', effort: 'effort', agent: 'agent', class: 'cls' };

/**
 * The policy-derived launch parts of executor `executor` on `lane` under project `project` (loadProject) + `budget` (budget.json),
 * explicit = { model?, effort?, agent?, class? } (the command line), brief = the brief file (its Needs: line). -> { profile, memory, env, model,
 * effort, agent, cls, fromRow, workPolicy, provider, refusal (the brief's Needs: refused: needsRefusal; null = none) }
 * model / effort: the flag, else the class's routing row (rowFor), else the executor's own, else the default. fromRow = { class, parts }
 * names what the row gave (undefined = nothing: the start record's from_row).
 */
export function launchParts({ project, budget = {}, executor, lane, stage, kind, explicit = {}, claudeDir, worktree, brief }) {
  const xc = project?.executors?.[executor] || {};
  const pol = withDefaults(merged(budget, project?.policy)).policy;   // META-TEND P2: the class table the launcher stamps from (workclass.mjs)
  // a typed executor (claude-compatible / openai-compatible / cli): data only; its model / effort / exe come from the entry
  const prov = isTyped(xc) ? xc : undefined;
  // settings-models S2: a blank model resolves in models.mjs defaultModel (the Settings rows show the same); the effort defaults stay here
  const defEffort = { claude: budget.claude_effort || 'medium', 'codex-sol': budget.codex_sol_effort || 'medium', 'codex-astra': budget.codex_astra_effort || 'medium', agy: budget.agy_effort || 'high', fake: '-' }[executor]
    ?? (prov ? prov.effort || 'medium' : undefined);
  const role = roleOfSpec({ stage, kind }), agent = explicit.agent || xc.agent, memory = memoryOf(project?.policy, role);
  const needs = briefNeeds(brief);
  let profile = profileOf(project?.policy, role, { lane, needs, claudeDir });
  const names = profile.mcp === 'all' ? [] : mcpServersOf(project?.policy, lane);   // proc-hygiene (4): the named servers ride strict
  if (names.length) { const { found, missing } = mcpDefs(names, { claudeDir, worktree }); profile = { ...profile, mcp_servers: found, ...(missing.length ? { mcp_missing: missing } : {}) }; }
  const row = rowFor(pol, explicit.class, executor, project) || {}, rowParts = ['model', 'effort'].filter(k => !explicit[k] && row[k]);
  return {
    profile: inlineAgent(profile, agent, { claudeDir, worktree }),   // META-STANDING-CONTEXT R1: policy.launch (full = today's launch)
    memory, env: memoryEnv(xc.env, memory),   // META-PRACTICE-P1: auto memory per role
    agent, model: explicit.model || row.model || xc.model || defaultModel(executor, { project, budget }).model, effort: explicit.effort || row.effort || xc.effort || defEffort, cls: explicit.class,
    fromRow: rowParts.length ? { class: explicit.class, parts: rowParts } : undefined,   // always a key: a fill overwrites the queue-time source
    workPolicy: { executors: pol.executors, critical_lanes: pol.critical_lanes }, provider: prov,
    refusal: xc.enabled === false ? `executor ${executor} is disabled in ${project.name}'s project.json` : needsRefusal(needs, project?.policy, lane)
      || (executorInfo(executor, prov)?.harness === 'claude' ? agentRefusal(agent, { claudeDir, worktree, project }) : null),
  };
}

// A CLI entry owns its executable and arguments together. Account harnesses use the machine's executable.
export function launchExe(executor, provider, machine, env) {
  if (!provider?.preset) return provider ? typedExe(provider, machine) : machine?.[executorInfo(executor)?.harness]?.exe;
  const exe = presetExe(provider, env);
  if (!exe) throw new Error(`executor ${executor}: preset ${provider.preset}: exe ${provider.exe} is not detected (not on PATH) - install it or set executors.${executor}.exe`);
  return exe;
}

/** what a queued spec keeps to resolve its parts again at fill: the files read + the explicit flags (undefined = none given) */
export const refillOf = ({ projectFile, budgetFile, meta, explicit, claudeDir }) => (projectFile
  ? { project_file: projectFile, budget_file: budgetFile, meta, claude_dir: claudeDir, explicit: Object.fromEntries(Object.entries(explicit).filter(([, v]) => v !== undefined)) }
  : undefined);

/**
 * At fill: spec with its policy-derived parts from the CURRENT project.json + budget (spec.refill), and the record of it
 * { from [files], parts [FILL_PARTS], explicit [flags kept] }. No refill (a spec not from `norn run --project`) = unchanged, at_fill null.
 * spec.budget is already the budget in force now (runs.mjs liveBudget: GAP-2), so the worker floor startRun raises the refilled
 * model / effort to is the live one too. A project.json that no longer loads throws (the caller keeps the run queued).
 */
export function resolveAtFill(spec) {
  const r = spec.refill;
  if (!r) return { spec, at_fill: null };
  const project = loadProject(r.project_file, r.meta ? { meta: r.meta } : {});
  const p = launchParts({ project, budget: spec.budget || {}, executor: spec.executor, lane: spec.lane, stage: spec.stage, kind: spec.kind, explicit: r.explicit || {}, claudeDir: r.claude_dir, worktree: spec.worktree, brief: spec.brief });
  const { provider, refusal, ...parts } = p;
  if (refusal) throw new Error(refusal);
  if (spec.provider && !provider) throw new Error(`executor ${spec.executor} is no longer a typed executor in ${project.file}`);
  if (executorInfo(spec.executor, spec.provider)?.harness !== executorInfo(spec.executor, provider)?.harness) throw new Error(`executor ${spec.executor} changed harness in ${project.file}`);
  const exe = provider?.type === 'cli' ? launchExe(spec.executor, provider) : spec.exe;
  const bf = spec.budget_file;
  const { floor: _floor, limitFallback: _fallback, ...base } = spec;   // the walk applies today's floor and fallback
  return {
    spec: { ...base, ...parts, exe, provider },
    at_fill: { from: [project.file, ...(bf && fs.existsSync(bf) ? [bf.replace(/\\/g, '/')] : [])], parts: FILL_PARTS,
      explicit: Object.keys(EXPLICIT).filter(k => r.explicit?.[k] !== undefined) },
  };
}
