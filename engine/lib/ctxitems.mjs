// context-breakdown S2: the ITEMS of turn 1 - one transcript head -> the flat list of what the first request carried (PLAN 2.2): each
// tool schema, each deferred tool name, each MCP server's instructions and state note, each skill, agent type, hook, instruction file and
// prompt part, with its name and its source (built-in, a plugin id, user, project, a connector, norn). The TEXT comes from the recorded
// first request (api-request-shape + blobs); the NAMES from the attachments before turn 1 (deferred_tools_delta, agent_listing_delta,
// mcp_instructions_delta, hook_*, skill_listing, instructions); the SOURCE from an inventory of this PC's plugin, skill and agent folders.
// Each item keeps its chars and its weight (tokensOf); a run's tokens per item = its measured turn 1 shared out by the weights, so the
// items of a head add up to its turn 1 exactly. No request shape (an older CLI): the attachments are weighed and the rest is one row.
// THE STORE (<state>/context-items/): one small record per ended run (its item-set hash, turn 1, role, profile, model, version and the
// numbers the Context view needs) and each distinct item set once (sets/<hash>.json), so a rebuild reads only runs it has no record of.
// S3 USE AND COST (PLAN 3.1, 3.3, 3.4): a run's record also keeps its calls by item (standing.mjs useOf: main chain, side chain and subagents)
// and the $ of carrying one standing token through its main chain; per role and launch profile (a cell) each item's loaded_in / called_in /
// calls, and the items at least half the cell's runs loaded that no run called - their tokens per run, share of turn 1 and $ per week.
// Names and sizes only: no item's text, no hook command is ever stored. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWrite } from './atomic.mjs';
import { HEADLESS_CORE } from './harness/common.mjs';
import { tokensOf } from './tokens.mjs';
import { fwd } from './config.mjs';
import { readJsonS, readdirS } from './fsnap.mjs';
import { memoryIn } from './lessons.mjs';

/** the item kinds of PLAN 2.2, in the order the page lists them */
/** where the scan keeps the last instructions view (guard-scan writes it; the doctor, `norn context`, the dash read it): here, not in guard-scan.mjs, which imports instructions.mjs -> setup.mjs (K10 cycle) */
export const insViewFile = state => path.join(state, 'instructions-view.json');

export const ITEM_KINDS = ['tool', 'MCP tool', 'deferred tool', 'MCP server', 'MCP server state', 'skill', 'agent type', 'hook', 'instruction file', 'prompt part'];
const low = s => fwd(s ?? '').toLowerCase();
const isMemory = p => /[\\/]memory[\\/]|MEMORY\.md/i.test(p);

// ---------- the inventory: where a name comes from on this PC (a missing folder or file lists nothing) ----------
/** home -> { plugins { name: id }, user { skills, agents }, project (cwd -> { skills, agents }) }: names only, read once per scan */
export function inventoryOf(home) {
  const c = path.join(home || '', '.claude'), plugins = {};
  for (const id of Object.keys(readJsonS(path.join(c, 'plugins', 'installed_plugins.json'))?.plugins || {})) plugins[id.split('@')[0]] = id;
  for (const b of readdirS(path.join(c, 'plugins', 'synced'))) if (b.isDirectory()) for (const x of readdirS(path.join(c, 'plugins', 'synced', b.name))) {
    const n = x.name.replace(/~.*$/, '');   // cfs-security~g2: the active copy of cfs-security
    if (x.isDirectory() && !plugins[n]) plugins[n] = `${n}@synced`;
  }
  const names = d => new Set(readdirS(d).map(x => x.name.replace(/\.md$/i, '')));
  const proj = new Map();
  return { home: low(home), plugins, user: { skills: names(path.join(c, 'skills')), agents: names(path.join(c, 'agents')) },
    project: cwd => { const k = low(cwd); if (!proj.has(k)) proj.set(k, cwd ? { skills: names(path.join(cwd, '.claude', 'skills')), agents: names(path.join(cwd, '.claude', 'agents')) } : { skills: new Set(), agents: new Set() }); return proj.get(k); } };
}
const NO_INV = { home: '', plugins: {}, user: { skills: new Set(), agents: new Set() }, project: () => ({ skills: new Set(), agents: new Set() }) };
const pluginSrc = (inv, p) => inv.plugins[p] ?? (p === 'anthropic-skills' ? 'account-synced' : `plugin ${p}`);
/** an MCP server name (as its instructions name it, or as mcp__<server>__ spells it) -> connector (claude.ai) | norn | a plugin id | user */
function mcpSource(server, inv = NO_INV) {
  const s = String(server ?? '');
  if (/^claude[._ ]ai[ _]/i.test(s)) return 'connector (claude.ai)';
  if (s === 'norn') return 'norn';
  const p = s.match(/^plugin[:_]([^:_]+)[:_]/);
  return p ? pluginSrc(inv, p[1]) : 'user';
}
const serverOf = n => (/^mcp__/.test(n) ? n.split('__')[1] : null);
/** kind + name (+ the head's cwd) -> its source */
export function sourceOf(kind, name, inv = NO_INV, cwd = '') {
  const n = String(name ?? ''), pre = n.includes(':') ? n.split(':')[0] : null;
  if (kind === 'tool') return 'built-in';
  if (kind === 'MCP tool') return mcpSource(serverOf(n), inv);
  if (kind === 'deferred tool') return serverOf(n) ? mcpSource(serverOf(n), inv) : 'built-in';
  if (kind === 'MCP server' || kind === 'MCP server state') return mcpSource(n, inv);
  if (kind === 'skill') return pre ? pluginSrc(inv, pre) : inv.project(cwd).skills.has(n) ? 'project' : inv.user.skills.has(n) ? 'user' : 'bundled';
  if (kind === 'agent type') return pre ? pluginSrc(inv, pre) : inv.project(cwd).agents.has(n) ? 'project' : inv.user.agents.has(n) ? 'user' : 'built-in';
  if (kind === 'instruction file') {
    const f = low(n), w = low(cwd).replace(/\/$/, '');
    if (isMemory(n)) return 'memory';
    if (w && f.startsWith(w + '/')) return 'this worktree';
    if (inv.home && f.startsWith(inv.home.replace(/\/$/, '') + '/.claude/')) return 'user';
    return `folder above: ${fwd(n).split('/').slice(0, -1).join('/')}`;
  }
  return 'harness';
}
/** a hook's command -> the plugin whose folder holds it | norn | user settings (the command itself is never kept) */
function hookSource(command, inv = NO_INV) {
  const c = fwd(command), m = c.match(/plugins\/(?:cache\/[^/]+|synced\/[^/]+|marketplaces\/[^/]+)\/([^/~]+)/);
  return m ? pluginSrc(inv, m[1]) : /norn/i.test(c) ? 'norn' : 'user settings';
}

// ---------- the request cut into segments (each one item, or a header whose named lines are carved out below) ----------
const HEADLESS_MARK = HEADLESS_CORE.slice(0, 40);
const BOUND = /^(?:<system-reminder>|[A-Za-z]+ hook additional context:|# Environment\b|# MCP Server Instructions|The following (?:skills|MCP servers|deferred tools|agents)\b)/gm;
const first = s => s.trim().split('\n')[0].slice(0, 80);
const seg = (part, kind, name, text, x = {}) => ({ part, kind, name, text, ...x });
/** a text block of one message -> segments */
function segments(text, role) {
  const cuts = new Set([0]);
  for (const m of text.matchAll(BOUND)) cuts.add(m.index);
  for (const m of text.matchAll(/<\/system-reminder>\n?/g)) cuts.add(m.index + m[0].length);
  const at = [...cuts].sort((a, b) => a - b), out = [];
  for (let i = 0; i < at.length; i++) {
    const s = text.slice(at[i], at[i + 1] ?? text.length);
    if (s.trim()) out.push(...classify(s, role));
    else if (s && out.length) out[out.length - 1].text += s;
  }
  return out;
}
/** the skills list -> one skill per `- name:` line (a plugin's `plugin:skill` goes to the plugins part), the lines before = its header */
function skillLines(s) {
  const out = [];
  for (const l of s.split('\n')) {
    const m = l.match(/^- (\S+?)(?::\s| \(|:?$)/);
    if (m) out.push(seg(m[1].includes(':') ? 'plugins' : 'skills', 'skill', m[1], l + '\n', { fixed: true }));
    else if (out.length) out[out.length - 1].text += l + '\n';
    else out.push(seg('skills', 'prompt part', 'skills list header', l + '\n'));
  }
  return out;
}
const STATE_NOTE = /still connecting|not yet connected|failed to connect|needs? auth/i;
function classify(s, role) {
  const t = s.trimStart();
  if (t.startsWith('<system-reminder>')) {
    // the memory is one of the instruction files; Claude Code sends it in a reminder of its own since 2.1.348
    const body = t.replace('<system-reminder>', ''), own = body.trimStart().startsWith('Auto-memory is shown below');
    if (own || /Codebase and user instructions are shown below/.test(t)) {
      return t.split(/(?=^Contents of .+ \()/m).map(p => {
        const m = p.match(/^Contents of (.+?) \(/);
        return m ? seg(isMemory(m[1]) ? 'memory' : 'claude_md', 'instruction file', m[1], p, { fixed: true }) : own ? seg('memory', 'prompt part', 'memory header', p) : seg('claude_md', 'prompt part', 'instructions header', p);
      });
    }
    if (/The following skills are available/.test(t)) return skillLines(s);
    if (/agent types/i.test(t)) return [seg('agents', 'prompt part', 'agent list header', s, { hdr: 'agents' })];
    if (/deferred tools/i.test(first(body) + body.slice(0, 200))) return [seg('base', 'prompt part', 'deferred tools header', s, { hdr: 'deferred' })];
    if (STATE_NOTE.test(t)) return [seg('mcp', 'prompt part', 'MCP server state notes', s, { hdr: 'state' })];
    return [seg('base', 'prompt part', 'reminder: ' + first(body), s)];
  }
  if (/^[A-Za-z]+ hook additional context:/.test(t)) return [seg('hooks', 'hook', t.split(' hook additional context:')[0], s, { hdr: 'hook' })];   // named by its event until an attachment names it
  if (/^# Environment/.test(t)) return [seg('base', 'prompt part', 'environment', s)];
  if (/^(# MCP Server Instructions|The following MCP servers)/.test(t)) return [seg('mcp', 'prompt part', 'MCP instructions header', s, { hdr: STATE_NOTE.test(first(t)) ? 'state' : 'mcp' })];
  if (/^The following skills/.test(t)) return skillLines(s);
  if (/^The following agents/.test(t)) return [seg('agents', 'prompt part', 'agent list header', s, { hdr: 'agents' })];
  if (/^The following deferred tools/.test(t)) return [seg('base', 'prompt part', 'deferred tools header', s, { hdr: 'deferred' })];
  return [role === 'user' ? seg('prompt', 'prompt part', 'the launch prompt', s, { source: 'norn' }) : seg('base', 'prompt part', first(t), s)];
}
/** cut `find` out of the first open segment `ok` accepts -> true when found; the rest keeps the header's kind and name */
function carve(segs, find, ok, item) {
  if (!find) return false;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.fixed || !ok(s)) continue;
    const k = s.text.indexOf(find);
    if (k < 0) continue;
    const rest = x => ({ ...s, text: x });
    segs.splice(i, 1, ...[rest(s.text.slice(0, k)), { part: s.part, ...item, text: find, fixed: true }, rest(s.text.slice(k + find.length))].filter(x => x.text));
    return true;
  }
  return false;
}
const DWARF_MEMORY = { part: 'dwarf_memory', kind: 'prompt part', name: 'dwarf memory', source: 'norn' };
const str = v => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(str).join('\n') : v?.text != null ? String(v.text) : '');
const partOfTool = n => (/^mcp__/.test(n) ? 'mcp' : n === 'Agent' || n === 'Task' ? 'agents' : n === 'Skill' ? 'skills' : 'base');
/** the named lines the attachments give: [{ hdr, kind, name, text, part? }] */
function attachmentLines(atts) {
  const out = [], hooks = new Map();
  for (const a of atts) if (a.type === 'hook_success' && a.hookName) hooks.set(a.hookName, a.command);
  for (const a of atts) {
    if (a.type === 'deferred_tools_delta') {
      (a.addedNames || []).forEach((n, i) => out.push({ hdr: 'deferred', kind: 'deferred tool', name: String(n), text: str(a.addedLines?.[i]) || String(n), part: serverOf(String(n)) ? 'mcp' : 'base' }));
      for (const k of ['pendingMcpServers', 'needsAuthMcpServers', 'failedMcpServers']) for (const x of a[k] || []) { const n = typeof x === 'string' ? x : x?.name ?? x?.serverName ?? ''; if (n) out.push({ hdr: 'state', kind: 'MCP server state', name: n, text: n, part: 'mcp' }); }
    } else if (a.type === 'agent_listing_delta') (a.addedTypes || []).forEach((n, i) => out.push({ hdr: 'agents', kind: 'agent type', name: String(n), text: str(a.addedLines?.[i]), part: 'agents' }));
    else if (a.type === 'mcp_instructions_delta') (a.addedNames || []).forEach((n, i) => out.push({ hdr: 'mcp', kind: 'MCP server', name: String(n), text: str(a.addedBlocks?.[i]), part: 'mcp' }));
    else if (a.type === 'hook_additional_context') out.push({ hdr: 'hook', kind: 'hook', name: a.hookName || a.hookEvent ? String(a.hookName || a.hookEvent) : null, text: str(a.content), part: 'hooks', command: hooks.get(a.hookName) });
    else if (a.type === 'skill_listing') out.push({ hdr: 'skills', listing: str(a.content) });
    else if (a.type === 'instructions') for (const f of a.files || []) out.push({ hdr: 'file', kind: 'instruction file', name: String(f.path), text: str(f.content), part: isMemory(f.path) ? 'memory' : 'claude_md' });
  }
  return out;
}

/**
 * one transcript head (standing.mjs transcriptHead) -> { method: request | attachments, version, model, items [{ kind, name, source, part,
 * chars, w }] } | null. w = the tokensOf weight; tokensFor shares a measured turn 1 out by it. o.inventory: inventoryOf(home)
 */
export function itemsOf(head, { inventory = NO_INV } = {}) {
  if (!head) return null;
  const segs = [], lines = attachmentLines(head.attachments || []);
  let method = 'request';
  if (head.shape && head.messages?.length) {
    (head.shape.system || []).forEach((b, i) => {
      const text = String(b.text ?? '');
      if (i === 0) { segs.push(seg('base', 'prompt part', 'system: identity', text, { fixed: true })); return; }
      const k = text.indexOf(HEADLESS_MARK), own = head.agent ? 'agent' : 'base', name = head.agent ? `agent ${head.agent}` : 'system prompt', src = head.agent ? 'agent file' : 'harness';
      if (k < 0) segs.push(seg(own, 'prompt part', name, text, { fixed: true, source: src }));
      else {
        if (k > 0) segs.push(seg(own, 'prompt part', name, text.slice(0, k), { fixed: true, source: src }));
        const hl = [seg('norn', 'prompt part', 'headless line (--append-system-prompt)', text.slice(k), { source: 'norn' })];
        carve(hl, memoryIn(hl[0].text), () => true, DWARF_MEMORY);   // dwarves S5b: the dwarf's memory block appended to it is its own item
        segs.push(...hl.map(s => ({ ...s, fixed: true })));
      }
    });
    // a built-in tool is named "tool <name>" (the lean suggestion matches it so), Agent / Task / Skill and an MCP tool by their own name
    const toolSeg = (n, text) => seg(partOfTool(n), /^mcp__/.test(n) ? 'MCP tool' : 'tool', /^mcp__/.test(n) || partOfTool(n) !== 'base' ? n : `tool ${n}`, text, { fixed: true });
    for (const t of head.shape.tools || []) segs.push(toolSeg(String(t.name ?? t.type ?? 'tool'), JSON.stringify(t)));
    for (const m of head.messages) for (const c of Array.isArray(m.content) ? m.content : [{ text: String(m.content ?? '') }]) {
      // DEC-b-236: a tool loaded up front rides the messages as one tool_addition block per tool: one item per tool, as the tools list
      if (c?.type === 'tool_addition' && c.tool?.definition?.name) segs.push(toolSeg(String(c.tool.definition.name), JSON.stringify(c)));
      else if (c?.type && c.type !== 'text') segs.push(seg('base', 'prompt part', c.type, JSON.stringify(c), { fixed: true }));
      else segs.push(...segments(String(c.text ?? ''), m.role));
    }
    // the names inside a header: each line the attachments name is carved out of its header (the rest stays the header's own row)
    for (const l of lines) {
      if (l.hdr === 'skills' || l.hdr === 'file') continue;
      const item = { kind: l.kind, name: l.name, part: l.part, ...(l.command ? { command: l.command } : {}) };
      if (l.hdr === 'hook') {   // the hook's text is its own segment: name it, or carve its text out of the message it sits in
        const h = segs.find(s => s.hdr === 'hook' && !s.named && s.text.includes(l.text.trim().slice(0, 200)));
        if (h) Object.assign(h, item, { name: l.name || h.name, named: true }); else carve(segs, l.text, s => !s.hdr || s.hdr === 'hook', { ...item, name: l.name || 'hook' });   // unnamed: the text's own event
      } else carve(segs, l.text, s => (l.hdr === 'agents' ? !!s.hdr : s.hdr === l.hdr), item);   // S3: the agent list can share another list's reminder (deferred tools, MCP instructions)
    }
    // dwarves S5b: on a harness with no system-prompt flag the dwarf's memory block heads the launch prompt: its own item there too
    const lp = segs.find(s => s.name === 'the launch prompt' && !s.fixed);
    if (lp) carve(segs, memoryIn(lp.text), s => s === lp, DWARF_MEMORY);
    for (const s of segs) s.w = tokensOf(s.text);
  } else {
    method = 'attachments';
    for (const l of lines) {
      if (l.hdr === 'skills') segs.push(...skillLines(l.listing));
      else if (l.hdr !== 'state') segs.push({ ...l, w: 0 });
    }
    for (const s of segs) s.w = tokensOf(s.text);
    segs.push(seg('base', 'prompt part', 'the rest (harness base, tools, environment)', '', { rest: true, w: 0 }));
  }
  const cwd = head.cwd || '', by = new Map();
  for (const s of segs) {
    const k = s.kind + '\u0000' + s.name, x = by.get(k);
    if (x) { x.chars += s.text.length; x.w += s.w; continue; }
    by.set(k, { kind: s.kind, name: s.name, source: s.kind === 'hook' ? (s.command ? hookSource(s.command, inventory) : 'user settings') : s.source ?? sourceOf(s.kind, s.name, inventory, cwd),
      part: s.part, chars: s.text.length, w: s.w, ...(s.rest ? { rest: true } : {}) });
  }
  return { method, version: head.version ?? null, model: head.model ?? null, items: [...by.values()] };
}

/** largest-remainder shares of total by weights (the parts add up to the measured total exactly) */
export function shareOut(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map(w => (total * w) / sum), out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && k < order.length; k++, left--) out[order[k][1]]++;
  return out;
}
/** an item set + a measured turn 1 -> its items with tokens, adding up to the turn 1 exactly (attachments: the weighed items as
 *  counted, the rest row takes what is left; counted past the total: shared out) */
export function tokensFor(set, total) {
  const xs = set?.items || [], t = Math.max(0, Number(total) || 0);
  let tok;
  if (set?.method === 'attachments') {
    const known = xs.reduce((n, x) => n + (x.rest ? 0 : x.w), 0);
    tok = known <= t ? xs.map(x => (x.rest ? t - known : x.w)) : shareOut(t, xs.map(x => (x.rest ? 0 : x.w)));
  } else tok = shareOut(t, xs.map(x => x.w));
  return xs.map((x, i) => ({ kind: x.kind, name: x.name, source: x.source, part: x.part, chars: x.chars, tokens: tok[i] }));
}
/** the set's hash: what it holds by name, source, place and size (two runs with the same hash loaded the same items) */
export const setHash = set => createHash('sha256').update(JSON.stringify([set.method, (set.items || []).map(x => [x.kind, x.name, x.source, x.part, x.chars, x.w, x.rest ? 1 : 0])])).digest('hex').slice(0, 20);

// ---------- the store: a record per ended run, each item set once ----------
export const ctxStoreDir = state => path.join(state, 'context-items');
/** the record format: 2 = S3 (calls by item + the cost of one standing token); 3 = S4 (DEC-b-236: one item per tool loaded up front -
 *  an older record's set holds them as one block, so its run is measured once more); 4 = the files a run got when it first read in their
 *  folder (nested), and MEMORY.md an instruction file also when it came in a reminder of its own */
export const STORE_V = 4;
/** state -> { runs: Map(run id -> record), set(hash) -> set | null, put(record, set|null) }; a read-only state keeps nothing */
export function openStore(state) {
  const dir = ctxStoreDir(state), runsFile = path.join(dir, 'runs.jsonl'), sets = new Map(), runs = new Map();
  let text = ''; try { text = fs.readFileSync(runsFile, 'utf8'); } catch { /* no record yet */ }
  // a record of another format (S2's had no calls by item) is not trusted: that run is measured again and its new record appended
  for (const l of text.split('\n')) { if (!l.trim()) continue; try { const j = JSON.parse(l); if (j?.run && j.v === STORE_V) runs.set(j.run, j); } catch { /* a torn last line: that run is measured again */ } }
  const setFile = h => path.join(dir, 'sets', `${h}.json`);
  return {
    runs,
    set(h) { if (!h) return null; if (!sets.has(h)) sets.set(h, readJsonS(setFile(h))); return sets.get(h); },
    put(rec, set) {
      runs.set(rec.run, rec);
      try {
        if (set && rec.set && !fs.existsSync(setFile(rec.set))) atomicWrite(setFile(rec.set), JSON.stringify(set), { dir: true });
        if (set && rec.set) sets.set(rec.set, set);
        fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(runsFile, JSON.stringify({ v: STORE_V, ...rec }) + '\n');
      } catch { /* a read-only state: this scan keeps it in memory only */ }
    },
  };
}

/** the runs' records or measured rows -> the Claude Code version the newest session ran on (null: none measured): what is installed here -
 *  machine.json keeps what setup found once (2.1.330, a month later the sessions ran on 2.1.357) */
export function claudeVersion(runs) {
  let last = null;
  for (const r of runs) if (r.version && r.family === 'claude' && (!last || r.created > last.created)) last = r;
  return last?.version ?? null;
}

// ---------- S3: an item's calls in a run's calls by key (standing.mjs useOf: tool:<name>, skill:<skill>, agent:<type>, mcp:<server>) ----------
// an MCP server is named "claude.ai Lantern" by its instructions and claude_ai_Lantern by mcp__<server>__: compared folded
const srvKey = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
/** an item + a run's calls by key -> its calls (0 = loaded, not called) | null: no call kind (a prompt part, an instruction file, a hook) */
export function callsOfItem(x, used) {
  const u = used || {}, k = x.kind, n = String(x.name ?? '');
  if (k === 'tool') return u['tool:' + n.replace(/^tool /, '')] || 0;
  if (k === 'MCP tool' || k === 'deferred tool') return u['tool:' + n] || 0;
  if (k === 'skill') return u['skill:' + n] || 0;
  if (k === 'agent type') return u['agent:' + n] || 0;
  if (k === 'MCP server' || k === 'MCP server state') { const s = srvKey(n); let c = 0; for (const key in u) if (key.startsWith('mcp:') && srvKey(key.slice(4)) === s) c += u[key]; return c; }
  return null;
}
/** rarely called = called in at most this share of a cell's runs: listed apart from the never-called, not counted */
export const RARE = 0.25;
const rnd = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const keyOf = x => x.kind + '\u0000' + x.name;
const byTokens = (a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name);

// ---------- per role: the union of the window's item sets, "loaded in N of M" ----------
/** one cell's ended runs -> its never / rarely lists and figures (cell) + the raw sums the role adds up (t); toks: run -> its items with tokens */
function cellUse(profile, rs, items, toks, wk) {
  const n = rs.length, never = [], rarely = [];
  for (const x of items) {
    const c = x.cells[profile];
    if (!c || c[1] === null || c[0] * 2 < n) continue;
    if (c[1] === 0) never.push({ kind: x.kind, name: x.name, source: x.source, tokens: x.tokens, loaded_in: c[0] });
    else if (c[1] <= RARE * n) rarely.push({ kind: x.kind, name: x.name, source: x.source, tokens: x.tokens, loaded_in: c[0], called_in: c[1], calls: c[2] });
  }
  const keys = new Set(never.map(keyOf)), t = { never: 0, turn1: 0, usd: 0, unit: 0, standing: 0 };
  for (const r of rs) {
    const nr = toks.get(r).reduce((k, x) => k + (keys.has(keyOf(x)) ? x.tokens : 0), 0), unit = r.unit_usd || 0;
    t.never += nr; t.turn1 += r.turn1; t.usd += nr * unit; t.unit += unit; t.standing += r.turn1 * unit;
  }
  return { t, cell: { profile, runs: n, never_tokens: Math.round(t.never / n), share: t.turn1 ? rnd(t.never / t.turn1, 4) : 0, usd_week: rnd(t.usd * wk, 2),
    rate_1k_week: rnd(t.unit * 1000 * wk, 3), standing_usd_week: rnd(t.standing * wk, 2), never: never.sort(byTokens), rarely: rarely.sort(byTokens) } };
}
/**
 * runs (measureRun rows with set + turn1, oldest first) of one role -> { runs: M, n, items, use }. items [{ kind, name, source, part, chars,
 * tokens, loaded_in, called_in, calls, cells { profile: [loaded_in, called_in, calls] } }]: every item any run of the window loaded, its tokens
 * as the newest run that loaded it measured them, biggest first; loaded_in of the M runs, called_in / calls (null: no call kind) and the cells
 * over the ENDED runs (a live run's calls are not known yet). use (PLAN 3.3, 3.4): per cell the items at least half its runs loaded and none
 * called (never) and those called in at most RARE of its runs (rarely: apart, not counted); never_tokens = the never-called tokens per run,
 * share = of turn 1, usd_week = each run's never-called tokens x its cost of one standing token, x 7 / days; rate_1k_week = $ per 1k standing
 * tokens a week; standing_usd_week = the whole turn 1's. The role: every ended run by its own cell's never-called set. nested: the files its
 * runs got after their first request (nestedOf).
 */
export function roleItems(runs, { days = 7 } = {}) {
  const withSet = runs.filter(r => r.items && Number.isFinite(r.turn1)), by = new Map(), toks = new Map(), wk = 7 / days;
  for (let i = withSet.length - 1; i >= 0; i--) {
    const r = withSet[i], xs = tokensFor(r.items, r.turn1); toks.set(r, xs);
    for (const x of xs) { const have = by.get(keyOf(x)); if (have) have.loaded_in++; else by.set(keyOf(x), { ...x, loaded_in: 1, called_in: null, calls: null, cells: {} }); }
  }
  const items = [...by.values()].sort(byTokens), cellRuns = new Map();
  for (const x of items) if (callsOfItem(x, null) !== null) { x.called_in = 0; x.calls = 0; }
  for (const r of withSet) if (r.used) { const p = r.profile || 'none'; if (!cellRuns.has(p)) cellRuns.set(p, []); cellRuns.get(p).push(r); }
  for (const [p, rs] of cellRuns) for (const r of rs) {
    const held = new Set(toks.get(r).map(keyOf));
    for (const x of items) {
      const c = callsOfItem(x, r.used), on = held.has(keyOf(x));
      if (!on && !c) continue;
      const cell = x.cells[p] ??= [0, x.called_in === null ? null : 0, x.called_in === null ? null : 0];
      if (on) cell[0]++;
      if (c) { cell[1]++; cell[2] += c; x.called_in++; x.calls += c; }
    }
  }
  const all = { runs: 0, never: 0, turn1: 0, usd: 0 }, cells = [];
  for (const [profile, rs] of cellRuns) {
    const { t, cell } = cellUse(profile, rs, items, toks, wk);
    all.runs += rs.length; all.never += t.never; all.turn1 += t.turn1; all.usd += t.usd;
    cells.push(cell);
  }
  cells.sort((a, b) => b.runs - a.runs || a.profile.localeCompare(b.profile));
  const use = { runs: all.runs, never_tokens: all.runs ? Math.round(all.never / all.runs) : 0, share: all.turn1 ? rnd(all.never / all.turn1, 4) : 0, usd_week: rnd(all.usd * wk, 2), cells,
    now: withSet.at(-1)?.profile || 'none' };
  return { runs: withSet.length, n: items.length, items, use, asked: askedOf(withSet, toks), nested: nestedOf(withSet) };
}
/** the files the runs got when they first read in their folder -> [{ name (its path), tokens (the newest run's), loaded_in }]; one a run also
 *  had in its first request is an item of it, not counted twice */
function nestedOf(runs) {
  const by = new Map(), atStart = (r, name) => r.items.items.some(x => x.kind === 'instruction file' && x.name === name);
  for (const r of runs) for (const [name, tokens] of Object.entries(r.nested || {})) if (!atStart(r, name)) by.set(name, { name, tokens, loaded_in: (by.get(name)?.loaded_in ?? 0) + 1 });
  return [...by.values()];
}

// ---------- S7 (PLAN 4.5): "asked for, not there" - a call for a name the run's first request did not carry ----------
// Judged on the MAIN chain's calls (standing.mjs useOf calls: tools, skills, subagents): a subagent loads its own tools (web-fetch's WebFetch
// is not the run's). A name is judged only against a list the run's set carries: a tool only on a set with the request shape (an older CLI's
// set holds the tool schemas as one row), a skill only on a set with at least one skill item, an agent type only on a set with at least one
// agent type item (a set without the list did not measure it, e.g. it was not in the run's head: every call would read as "not loaded").
// An MCP tool (by its server) and a ToolSearch select: are not judged here, nor an agent call of type fork (the Agent tool's own fork of the
// calling session: never in the agent list).
const ASK = [['tools', 'tool'], ['skills', 'skill'], ['subagents', 'agent type']];
const FORK = 'fork';   // the Agent tool's built-in subagent_type that forks the calling session: never in the agent list, so never "loaded"
/** the ended runs with their items -> [{ what, name, runs, calls, newest }]: each name a run's main chain called and its first request did not carry, most runs first */
function askedOf(rs, toks) {
  const by = new Map();
  for (const r of rs) {
    if (!r.used || !r.calls) continue;
    const xs = toks.get(r), held = new Set(xs.map(x => (x.kind === 'tool' ? x.name.replace(/^tool /, '') : x.name)));
    const measured = { tools: r.items?.method === 'request', skills: xs.some(x => x.kind === 'skill'), subagents: xs.some(x => x.kind === 'agent type') };
    for (const [k, what] of ASK) if (measured[k]) for (const [name, c] of Object.entries(r.calls[k] || {})) {
      if (held.has(name) || name === '(none)' || (k === 'subagents' && name === FORK)) continue;
      const key = what + '\u0000' + name, a = by.get(key) ?? by.set(key, { what, name, runs: 0, calls: 0, newest: null }).get(key);
      a.runs++; a.calls += c; if (String(r.created) > String(a.newest ?? '')) a.newest = r.created;
    }
  }
  return [...by.values()].sort((a, b) => b.runs - a.runs || b.calls - a.calls || a.name.localeCompare(b.name));
}

// ---------- S7 (PLAN 5): the flags of a role ----------
/** the advisory's marks (PLAN 5.2): never-called tokens per run, or their share of turn 1, over at least this many ended runs of the
 *  role's current launch (the newest run's profile; with sigs: its launch_sig). The words name the runs the figures are of: all of the
 *  profile's, also those before the newest launch_sig */
export const ADVISE = { runs: 20, tokens: 2000, share: 0.1 };
const kt = n => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const pct = v => `${Math.round(v * 100)} %`;
/**
 * one role's roleItems answer -> its open flags, the worst first: [{ kind, key, words, ... }]. kinds (PLAN 5): 'dropped' (4: a call for a
 * name the run did not load, red, with Undo), 'above' (3: an instruction file from a folder above the one the run works in), 'never' (2: the
 * never-called tokens at the marks of ADVISE over >= ADVISE.runs runs; fresh = the fresh runs of the current launch_sig, when known).
 */
export function flagsOf(key, it, { fresh = null } = {}) {
  if (!it?.use) return [];
  const out = [], role = key.split(' ')[0];
  for (const a of it.asked || []) out.push({ kind: 'dropped', key, what: a.what, name: a.name, runs: a.runs, calls: a.calls,
    words: `${key} runs called ${a.what} ${a.name} that was not loaded (${a.runs} run${a.runs === 1 ? '' : 's'}, ${a.calls} call${a.calls === 1 ? '' : 's'})` });
  for (const x of it.items || []) if (x.kind === 'instruction file' && String(x.source).startsWith('folder above:'))
    out.push({ kind: 'above', key, name: x.name, tokens: x.tokens, loaded_in: x.loaded_in, words: `${key} sessions load ${x.name} from a folder above the one they run in (${kt(x.tokens)} tokens)` });
  const c = (it.use.cells || []).find(x => x.profile === it.use.now), n = Math.min(c?.runs ?? 0, fresh ?? Infinity);
  if (c && n >= ADVISE.runs && (c.never_tokens >= ADVISE.tokens || c.share >= ADVISE.share))
    out.push({ kind: 'never', key, profile: c.profile, runs: c.runs, never_tokens: c.never_tokens, share: c.share, usd_week: c.usd_week,
      words: `${role === 'checkin' ? 'check-ins' : role + 's'} load ${kt(c.never_tokens)} tokens per run that ${c.runs} runs never called (${pct(c.share)} of turn 1), about $${Math.round(c.usd_week)} a week at API list prices` });
  return out;
}
/** the worst flag of a role first: a drop a run needed, then a file of another project, then by never-called tokens */
export const FLAG_RANK = { dropped: 0, above: 1, never: 2 };
/** measured.flags { key: flags } -> one line per flagged role (norn doctor): its worst flag's words, + how many more */
export function flagLines(flags) {
  return Object.values(flags || {}).filter(f => f?.length).map(f => [...f].sort((a, b) => FLAG_RANK[a.kind] - FLAG_RANK[b.kind]))
    .map(f => `${f[0].words}${f.length > 1 ? ` (+${f.length - 1} more flag${f.length > 2 ? 's' : ''})` : ''}`);
}
