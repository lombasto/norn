// context-breakdown S6 (PLAN 4.3): "Review the setup" of one role, pure - the role's measured items (ctxitems roleItems: tokens, loaded_in,
// called_in), its cells (standing cellsOf: the median turn 1 per launch profile), the project's policy and the role's resolved profile
// (launchpolicy profileOf: its no_switch) + the ticks -> each item's switch or why it has none, the policy.launch keys the ticks change
// (only those), the change in words, the predicted turn 1 as a range and the $ per week. "Keep what the runs used" (keepUsed) turns the
// window's calls into ticks: nothing any run called is dropped, under MIN_RUNS ended runs it proposes nothing. The dashboard's two routes
// (server.mjs /api/context/setup[/review]) and `norn context setup` both answer from here, so the page and the command print the same
// numbers. Names and sizes only: no item's text. Norn applies nothing by itself: a caller writes `next` when the owner (or his
// controller, by the command) saves.
import { PROFILE_DEFAULTS } from './launchpolicy.mjs';

/** "Keep what the runs used" needs this many ended runs of the role (PLAN 4.3.3) */
export const MIN_RUNS = 20;
/** an item under this many tokens is never worth a line of policy (13 never-called deferred tool names are 120 tokens together) */
export const SMALL = 100;
/** the predicted turn 1: +-10 % of the change (PLAN 4.3.4, the per-item error of NOTES sec. 3) */
export const SPREAD = 0.1;
/** denying the web-fetch agent type saves 629 net: the WebFetch tool comes back (NOTES S5, A1..A4, Claude Code 2.1.335); denying the
 *  whole Agent tool brings it back as well. What comes back = the web-fetch listing's own tokens less this net. */
export const WEBFETCH_NET = 629;
const PROFILES = ['full', 'lean'];
// the sources the user setup brings (ctxitems sourceOf / hookSource): lean (user_setup false) drops them all; a plugin id (<name>@<market>)
// and a user agent can be kept under lean by name (items.<role>.plugins: --plugin-dir; items.<role>.agents: inline --agents)
const USER_SRC = new Set(['user', 'account-synced', 'connector (claude.ai)', 'user settings']);
const isPluginId = s => /^[^\s@]+@[^\s@]+$/.test(String(s ?? ''));
const fromUserSetup = x => USER_SRC.has(x.source) || isPluginId(x.source) || String(x.source).startsWith('plugin ');
// under lean an item of the user setup goes with it, except a plugin and a user agent (kept by name) and an instruction file (excluded by path)
const userSetupOnly = x => fromUserSetup(x) && x.kind !== 'plugin' && x.kind !== 'instruction file' && !(x.kind === 'agent type' && x.source === 'user');
const toolName = x => String(x.name).replace(/^tool /, '');
const isMcp = x => /^MCP /.test(x.kind) || (x.kind === 'deferred tool' && /^mcp__/.test(x.name));
const called = x => (x.called_in || 0) > 0;
export const itemId = x => `${x.kind}:${x.name}`;
const uniq = a => [...new Set(a)];
const sorted = a => uniq(a).sort();
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// the paths one exclude writes: the file and the other instruction-file name beside it, as Claude Code loads the AGENTS.md beside an
// excluded CLAUDE.md in its place (measured on 2.1.337); the path's own separators kept, its own path first
const SIBLING = { 'claude.md': 'AGENTS.md', 'agents.md': 'CLAUDE.md' };
const excludePaths = p => { const m = /^(.*[\\/])?([^\\/]+)$/.exec(String(p)), sib = m && SIBLING[m[2].toLowerCase()]; return sib ? [p, `${m[1] || ''}${sib}`] : [p]; };

/**
 * an item -> { key, value } (its switch: an off-list of items.<role>, skills false, plugins, claude_md_excludes) | { why } (no switch of its
 * own). plugin: a plugin group row (kind 'plugin', name = its id). o: { lean } (the profile after the change)
 */
export function switchOf(x, { lean = false } = {}) {
  const k = x.kind, n = String(x.name), src = String(x.source ?? '');
  if (k === 'plugin') return lean || !n.endsWith('@synced') ? { key: 'plugins', value: n }
    : { why: 'an organisation plugin under the user setup: enabledPlugins does not reach it (Claude Code 2.1.335); it goes only with the whole user setup (lean)' };
  if (src.startsWith('plugin ')) return { why: `its plugin ${src.slice(7)} is not installed on this PC: nothing to switch` };
  if (isPluginId(src) && k !== 'instruction file') return { why: `goes with its plugin ${src} (one item of a plugin has no switch of its own)` };
  if (isMcp(x)) return { why: src === 'norn' ? "Norn's own MCP server: every run needs it" : 'an MCP server goes with the profile (lean: Norn\'s own only) or policy.launch.mcp_servers, not one role\'s items' };
  if (k === 'tool') return toolName(x) === 'Skill' ? { key: 'skills', value: false } : { key: 'tools_off', value: toolName(x) };
  if (k === 'deferred tool') return { key: 'tools_off', value: n };
  if (k === 'skill') return { key: 'skills_off', value: n };
  if (k === 'agent type') return { key: 'agent_types_off', value: n };
  if (k === 'instruction file') return src.startsWith('folder above:') ? { key: 'claude_md_excludes', value: n } : { why: src === 'this worktree' ? "the project's own instruction file" : src === 'memory' ? 'memory: the launch switch policy.launch.memory' : 'goes with the user setup (lean)' };
  if (k === 'hook') return { why: 'a hook has no switch of its own: it goes with its plugin or the user setup' };
  return { why: 'a part of the prompt the harness or Norn writes' };
}

/** the role's measured items + its plugin groups (one row per plugin id: the sum of its items' tokens, called when any of them was) */
function rowsOf(items) {
  const xs = (items || []).filter(x => !x.rest), plugins = new Map();
  for (const x of xs) if (isPluginId(x.source)) {
    const g = plugins.get(x.source) || { kind: 'plugin', name: x.source, source: x.source, tokens: 0, loaded_in: 0, called_in: 0, calls: 0, parts: {} };
    g.tokens += x.tokens || 0; g.loaded_in = Math.max(g.loaded_in, x.loaded_in || 0); g.called_in = Math.max(g.called_in, x.called_in || 0); g.calls += x.calls || 0;
    g.parts[x.kind] = (g.parts[x.kind] || 0) + 1; plugins.set(x.source, g);
  }
  return [...plugins.values(), ...xs];
}
const launchOf = pol => pol?.launch || {};
const profileName = (pol, role) => launchOf(pol).roles?.[role] ?? launchOf(pol).default ?? 'full';
const leanTools = pol => launchOf(pol).profiles?.lean?.disallowed_tools ?? PROFILE_DEFAULTS.lean.disallowed_tools;
/** under lean: does this item still load? (a plugin or user agent only when the role names it) */
function leanKeeps(x, pol, it) {
  if (x.kind === 'plugin') return (it.plugins || []).includes(x.name);
  if (isPluginId(x.source)) return (it.plugins || []).includes(x.source);
  if (x.kind === 'agent type' && x.source === 'user') return (it.agents || []).includes(x.name);
  if (isMcp(x)) return x.source === 'norn' || (launchOf(pol).mcp_servers || []).some(s => String(x.name).includes(s));
  if (x.kind === 'tool' && leanTools(pol).includes(toolName(x))) return false;
  return !fromUserSetup(x);
}
/** the ticks the policy gives now: { profile, drop: [item ids switched off now] } */
export function ticksNow({ items, policy, role }) {
  const it = launchOf(policy).items?.[role] || {}, ex = launchOf(policy).claude_md_excludes || [], lean = profileName(policy, role) === 'lean';
  const off = x => { const s = switchOf(x, { lean }); if (!s.key) return false;
    if (s.key === 'plugins') return lean ? !(it.plugins || []).includes(x.name) : Array.isArray(it.plugins) && !it.plugins.includes(x.name);
    if (lean && x.kind === 'agent type' && x.source === 'user') return !(it.agents || []).includes(x.name);   // lean passes a user agent only by name
    if (s.key === 'skills') return it.skills === false;
    if (s.key === 'claude_md_excludes') return ex.includes(s.value);
    return (it[s.key] || []).includes(s.value); };
  return { profile: profileName(policy, role), drop: rowsOf(items).filter(off).map(itemId) };
}

/**
 * "Keep what the runs used" (PLAN 4.3.3): lean, unless lean would drop an item a run called (then full, and the items named); every item
 * any run of the role called in the window stays; every other item with a switch and at least SMALL tokens goes; an instruction file from
 * another project's folder is excluded, with the other instruction-file name beside it (excludePaths). Under MIN_RUNS ended runs: { none } and the count, no ticks.
 */
export function keepUsed({ part, policy, role }) {
  const runs = part?.use?.runs ?? 0;
  if (runs < MIN_RUNS) return { none: `${runs} of ${MIN_RUNS} runs of the role measured: "Keep what the runs used" needs ${MIN_RUNS}`, runs };
  const rows = rowsOf(part.items), it = launchOf(policy).items?.[role] || {};
  // under lean a called plugin and a called user agent are kept by name; any other called item of the user setup keeps the role on full
  const keepIt = { ...it, plugins: uniq([...(it.plugins || []), ...rows.filter(x => x.kind === 'plugin' && called(x)).map(x => x.name)]), agents: uniq([...(it.agents || []), ...rows.filter(x => x.kind === 'agent type' && x.source === 'user' && called(x)).map(x => x.name)]) };
  const block = rows.filter(x => called(x) && !leanKeeps(x, policy, keepIt));
  const profile = block.length ? 'full' : 'lean', lean = profile === 'lean';
  const drop = rows.filter(x => {
    if (called(x)) return false;
    const s = switchOf(x, { lean }); if (!s.key) return false;
    if (s.key === 'claude_md_excludes') return true;
    if (lean && (x.kind === 'plugin' || (x.kind === 'agent type' && x.source === 'user'))) return true;   // lean loads a plugin or a user agent only by name: an uncalled one stays out
    if (lean && !leanKeeps(x, policy, keepIt)) return false;   // lean drops it already: no line of policy
    return (x.tokens || 0) >= SMALL;
  }).map(itemId);
  return { profile, drop, runs, ...(block.length ? { why: `lean would drop ${block.length} item(s) a run called: ${block.slice(0, 8).map(x => `${x.name} (${x.called_in} of ${runs} runs)`).join(', ')}${block.length > 8 ? ', ...' : ''}` } : {}) };
}

/** the policy with the ticks applied: only policy.launch.roles.<role>, .items.<role> and .claude_md_excludes change. Off-lists keep the names
 *  the window did not measure (an item switched off before is not loaded, so not in the window) */
function applyTicks(policy, role, rows, ticks, lean) {
  const L = launchOf(policy), it = { ...(L.items?.[role] || {}) }, drop = new Set(ticks.drop || []), on = x => !drop.has(itemId(x));
  const lists = { tools_off: [...(it.tools_off || [])], skills_off: [...(it.skills_off || [])], agent_types_off: [...(it.agent_types_off || [])] }, ex = [...(L.claude_md_excludes || [])];
  let plugins = Array.isArray(it.plugins) ? [...it.plugins] : null, skills = it.skills;
  const agents = new Set(it.agents || []);
  for (const x of rows) {
    const s = switchOf(x, { lean });
    if (lean && userSetupOnly(x)) continue;   // lean drops it with the user setup: no line of policy
    if (x.kind === 'agent type' && x.source === 'user' && lean) { if (on(x)) agents.add(x.name); else agents.delete(x.name); continue; }
    if (!s.key) continue;
    if (s.key === 'plugins') { const kept = new Set(plugins || []); if (on(x)) kept.add(x.name); else kept.delete(x.name); plugins = [...kept]; continue; }
    if (s.key === 'skills') { skills = on(x) ? undefined : false; continue; }
    if (s.key === 'claude_md_excludes') { for (const p of excludePaths(s.value)) { const i = ex.indexOf(p); if (on(x) && i >= 0) ex.splice(i, 1); else if (!on(x) && i < 0) ex.push(p); } continue; }
    if (lean && x.kind === 'tool' && leanTools(policy).includes(s.value)) continue;   // lean's own drop: not an item line
    const l = lists[s.key], i = l.indexOf(s.value); if (on(x) && i >= 0) l.splice(i, 1); else if (!on(x) && i < 0) l.push(s.value);
  }
  const next = { ...it };
  const keep = (k, v) => (it[k] && same([...it[k]].sort(), sorted(v)) ? it[k] : sorted(v));   // an unchanged list keeps its order: no change, no line
  for (const [k, v] of Object.entries(lists)) if (v.length) next[k] = keep(k, v); else delete next[k];
  if (skills === false) next.skills = false; else delete next.skills;
  // a plugins list is written when it says something: under lean the ones kept by name, under full the only ones loaded (once one is off)
  const pl = plugins && sorted(plugins), anyOff = rows.some(x => x.kind === 'plugin' && !on(x));
  if (pl && (lean ? pl.length : anyOff || Array.isArray(it.plugins))) next.plugins = keep('plugins', pl); else delete next.plugins;
  if (agents.size) next.agents = keep('agents', [...agents]); else delete next.agents;
  const items = { ...(L.items || {}) }; if (Object.keys(next).length) items[role] = next; else delete items[role];
  const out = { ...L, roles: { ...(L.roles || {}), [role]: ticks.profile } };
  if (Object.keys(items).length) out.items = items; else delete out.items;
  if (ex.length) out.claude_md_excludes = ex; else delete out.claude_md_excludes;
  if (!L.roles?.[role] && ticks.profile === profileName(policy, role)) { delete out.roles[role]; if (!Object.keys(out.roles).length && !L.roles) delete out.roles; }
  return withLaunch(policy, policy?.launch || Object.keys(out).length ? out : undefined);
}
const ROLE_WORD = { worker: 'workers', merge: 'merge runs', checkin: 'check-ins', chat: 'the chat' };
const listWord = v => (Array.isArray(v) ? v.join(', ') || '(none)' : v === undefined || v === null ? 'unset' : String(v));
const getKey = (pol, k) => k.split('.').slice(1).reduce((x, p) => (x && typeof x === 'object' ? x[p] : undefined), pol);   // 'policy.launch...' in a policy
/** the changed keys in words, as the Settings review gives them ("<label>: from -> to"), + what each list gains and loses */
function wordsOf(before, after, role) {
  const keys = [[`policy.launch.roles.${role}`, `Launch profile of ${ROLE_WORD[role] ?? role}`], ...['tools_off', 'agent_types_off', 'skills', 'skills_off', 'plugins', 'agents'].map(k => [`policy.launch.items.${role}.${k}`, `${ROLE_WORD[role] ?? role}: ${k.replace(/_/g, ' ')}`]),
    ['policy.launch.claude_md_excludes', 'Instruction files excluded (every role)']];
  return keys.filter(([k]) => !same(getKey(before, k), getKey(after, k))).map(([k, label]) => {
    const a = getKey(before, k), b = getKey(after, k);
    const plus = Array.isArray(b) ? b.filter(v => !(a || []).includes(v)) : [], minus = Array.isArray(a) ? a.filter(v => !(b || []).includes(v)) : [];
    const delta = Array.isArray(a) || Array.isArray(b) ? ` (${[plus.length ? `+ ${plus.join(', ')}` : '', minus.length ? `- ${minus.join(', ')}` : ''].filter(Boolean).join('; ')})` : '';
    return { key: k, label, from: a ?? null, to: b ?? null, text: `${label}: ${listWord(a)} -> ${listWord(b)}${delta}` };
  });
}
/** rows + ticks -> { next (the policy), marks: Map(item id -> { gone, by }) }: by = what the item goes with (its plugin, the Agent or the
 *  Skill tool, lean's user setup) */
function marksOf(rows, policy, role, t) {
  const lean = t.profile === 'lean', next = applyTicks(policy, role, rows, t, lean), it = next.launch?.items?.[role] || {}, drop = new Set(t.drop || []);
  const agentOff = drop.has('tool:Agent'), skillOff = drop.has('tool:Skill'), marks = new Map();
  for (const x of rows) {
    const plug = isPluginId(x.source) && x.kind !== 'plugin', userGone = lean && !leanKeeps(x, policy, it);
    const by = plug ? `plugin ${x.source}` : x.kind === 'agent type' && agentOff ? 'the Agent tool' : x.kind === 'skill' && skillOff ? 'the Skill tool' : userGone && userSetupOnly(x) ? 'lean (the user setup)' : null;
    const gone = drop.has(itemId(x)) || userGone || (plug ? !lean && drop.has(`plugin:${x.source}`) : by === 'the Agent tool' || by === 'the Skill tool');
    marks.set(itemId(x), { gone, by });
  }
  return { next, marks };
}

/**
 * The review of one role's setup. o: { part (the role's items part: { runs, items, use }), cells (the role's cells: median turn 1 per
 * profile), policy (project.json's policy), role, profile (profileOf now: its no_switch), ticks ({ profile, drop: [item ids] }; none = the
 * policy as it is) } -> { role, runs, profile { now, next, options [{ name, turn1, measured }] }, rows [{ id, kind, name, source, tokens,
 * loaded_in, called_in, calls, switch | why, tick, by (what it goes with) }], lines (the change in words), diff { before, after }
 * (policy.launch), next (the policy to write), predict { median, profile, lo, hi, mid, saved, back, wide } | null, usd_week, no_switch }.
 * The prediction (PLAN 4.3.4): the median of the cell it starts from (the profile after when measured, else the profile now) less the
 * tokens of what goes that its median run holds (loaded in at least half its runs; an item without per-cell counts in full) plus what
 * comes back (an item switched on again; WebFetch when web-fetch, held so, or Agent goes); +-SPREAD of the change, and a skill dropped under the
 * user setup may save 0 (its list is over its budget there: NOTES S5 K4..K8), so the range reaches its full tokens for it
 */
export function setupOf({ part, cells = [], policy = {}, role, profile = {}, ticks = null }) {
  const rows = rowsOf(part?.items), now = profileName(policy, role), cur = ticksNow({ items: part?.items, policy, role }), t = ticks || cur;
  if (!PROFILES.includes(t.profile)) throw Object.assign(new Error(`profile must be ${PROFILES.join(' or ')}`), { status: 400 });
  const lean = t.profile === 'lean', { next, marks } = marksOf(rows, policy, role, t);
  const out = rows.map(x => { const s = switchOf(x, { lean }), m = marks.get(itemId(x));
    return { id: itemId(x), kind: x.kind, name: x.name, source: x.source, tokens: x.tokens || 0, loaded_in: x.loaded_in ?? null, called_in: x.called_in ?? null, calls: x.calls ?? null,
      ...(x.parts ? { parts: x.parts } : {}), ...(s.key ? { switch: s.key } : { why: s.why }), tick: m.gone ? 'dropped' : 'kept', ...(m.by ? { by: m.by } : {}) }; });
  const cellOf = n => cells.find(c => c.profile === n && c.median_turn1 != null), r0 = v => Math.round(v), sum = xs => xs.reduce((n, x) => n + (x.tokens || 0), 0);
  // the turn 1 of a set of ticks from a cell: its median less what goes against the ticks the cell ran under, plus what comes back
  const turn1 = (tt, cell) => {
    const from = marksOf(rows, policy, role, { profile: cell.profile, drop: cur.drop }).marks, to = tt === t ? marks : marksOf(rows, policy, role, tt).marks;
    const goneIn = (m, x) => m.get(itemId(x)).gone, flat = rows.filter(x => x.kind !== 'plugin');
    // a row that goes moves the median only when the cell's median run holds it: loaded in at least half the cell's ended runs (ctxitems
    // cellUse's rule); no cells on the row or no run count for the cell: nothing is known per cell, so it counts in full. A row with cells
    // but no entry for this profile loaded in none of the cell's runs. What comes back is not loaded in the cell now: it counts in full
    const n = (part?.use?.cells || []).find(c => c.profile === cell.profile)?.runs, held = x => !x.cells || !n || (x.cells[cell.profile]?.[0] ?? 0) * 2 >= n;
    const goes = flat.filter(x => goneIn(to, x) && !goneIn(from, x) && held(x)), comes = flat.filter(x => !goneIn(to, x) && goneIn(from, x));
    const skill = tt.profile === 'lean' ? 0 : sum(goes.filter(x => x.kind === 'skill')), all = sum(goes) - sum(comes), other = all - skill, med = cell.median_turn1;
    const wf = flat.find(x => x.kind === 'agent type' && x.name === 'web-fetch'), back = wf && goes.includes(wf) && !to.get(itemId(wf)).by?.startsWith('plugin') ? Math.max(0, (wf.tokens || 0) - WEBFETCH_NET) : 0;
    const a = med - (1 + SPREAD) * all + back, b = med - (1 - SPREAD) * other + back;   // b: every skill saves 0 (over its budget)
    return { median: med, profile: cell.profile, lo: r0(Math.min(a, b)), hi: r0(Math.max(a, b)), mid: r0(med - all + back), saved: all - back, back, wide: skill > 0 };
  };
  // from the profile after when it is measured; from the profile now, except lean -> full (what full adds is not in lean's runs)
  const base = cellOf(t.profile) || (now === 'lean' && t.profile === 'full' ? null : cellOf(now));
  const predict = base ? { ...turn1(t, base), measured_after: cellOf(t.profile)?.median_turn1 ?? null } : null;
  const rate = (part?.use?.cells || []).find(c => c.profile === (base?.profile ?? now))?.rate_1k_week ?? 0;
  const noSwitch = [...out.filter(r => r.why && !r.by && r.tick === 'kept').map(r => ({ name: r.name, why: r.why })), ...(profile.no_switch || []).map(n => ({ name: n.name, why: n.why }))];
  const opts = PROFILES.map(n => ({ name: n, measured: !!cellOf(n), turn1: n === t.profile ? predict?.mid ?? null : cellOf(n)?.median_turn1 ?? (n === 'lean' && cellOf(now) ? turn1({ profile: n, drop: cur.drop }, cellOf(now)).mid : null) }));
  const lines = wordsOf(policy, next, role);
  return { role, runs: part?.use?.runs ?? 0, profile: { now, next: t.profile, options: opts }, rows: out, ticks: t, lines, diff: { before: policy?.launch ?? null, after: next.launch ?? null }, next, changed: lines.length > 0,
    predict, usd_week: predict ? Math.round((predict.saved / 1000) * rate * 100) / 100 : 0, no_switch: noSwitch };
}

/** the CLI's lines of a review (norn context setup): the same numbers the page's preview shows */
export function setupLines(r) {
  const tk = n => (n == null ? '-' : String(Math.round(n)));
  const p = r.predict, out = [`role ${r.role}: ${r.runs} runs measured · profile ${r.profile.now} -> ${r.profile.next}`];
  out.push(p ? `turn 1: median ${tk(p.median)} (${p.profile}) -> predicted ${tk(p.lo)}-${tk(p.hi)} (saves ${tk(p.saved)}${p.back ? `, WebFetch back ${tk(p.back)}` : ''}${p.wide ? ', skills over budget may save 0' : ''}) · $${r.usd_week.toFixed(2)} / week`
    : 'turn 1: no prediction (the profile after is not measured for this role)');
  for (const l of r.lines) out.push(`  ${l.text}`);
  if (!r.lines.length) out.push('  no change');
  const drops = r.rows.filter(x => x.tick === 'dropped' && x.kind !== 'plugin');
  if (drops.length) out.push(`dropped ${drops.length}: ${drops.map(x => `${x.name} ${tk(x.tokens)}`).join(', ')}`);
  if (r.no_switch.length) out.push(`no switch ${r.no_switch.length}: ${r.no_switch.map(x => `${x.name} (${x.why})`).join('; ')}`);
  return out;
}
/** the decision record of a save (PLAN 4.5): the launch before and after, their launch_sig, the median before and the prediction */
export function setupDecision(r, { sigBefore, sigAfter, undoes = null, by = 'dashboard' }) {
  return { kind: 'decision', ev: 'create', by, data: { lane: 'settings', question: SETUP_Q, choice: `${r.role}: ${r.lines.map(l => l.text).join('; ') || 'no change'}`.slice(0, 600),
    why: undoes ? `Undo of ${undoes} from Context > Review the setup` : `saved from Context > Review the setup (${by})`, role: r.role, from: r.diff.before, to: r.diff.after,
    launch_sig: { before: sigBefore, after: sigAfter }, median_before: r.predict?.median ?? null, predicted: r.predict ? { lo: r.predict.lo, hi: r.predict.hi, mid: r.predict.mid } : null, ...(undoes ? { undoes } : {}) } };
}
export const SETUP_Q = 'context setup';
/** the policy with policy.launch set back to `launch` (an Undo: the before as recorded; undefined = the key was absent) */
export const withLaunch = (policy, launch) => { const { launch: _, ...rest } = policy || {}; return launch === undefined || launch === null ? rest : { ...rest, launch }; };
