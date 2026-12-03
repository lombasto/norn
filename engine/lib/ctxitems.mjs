// context-breakdown S2: the ITEMS of turn 1 - one transcript head -> the flat list of what the first request carried (PLAN 2.2): each
// tool schema, each deferred tool name, each MCP server's instructions and state note, each skill, agent type, hook, instruction file and
// prompt part, with its name and its source (built-in, a plugin id, user, project, a connector, norn). The TEXT comes from the recorded
// first request (api-request-shape + blobs); the NAMES from the attachments before turn 1 (deferred_tools_delta, agent_listing_delta,
// mcp_instructions_delta, hook_*, skill_listing, instructions); the SOURCE from an inventory of this PC's plugin, skill and agent folders.
// Each item keeps its chars and its weight (tokensOf); a run's tokens per item = its measured turn 1 shared out by the weights, so the
// items of a head add up to its turn 1 exactly. No request shape (an older CLI): the attachments are weighed and the rest is one row.
// THE STORE (<state>/context-items/): one small record per ended run (its item-set hash, turn 1, role, profile, model, version and the
// numbers the Context view needs) and each distinct item set once (sets/<hash>.json), so a rebuild reads only runs it has no record of.
// Names and sizes only: no item's text, no hook command is ever stored. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { HEADLESS_CORE } from './harness/common.mjs';
import { tokensOf } from './tokens.mjs';

/** the item kinds of PLAN 2.2, in the order the page lists them */
export const ITEM_KINDS = ['tool', 'MCP tool', 'deferred tool', 'MCP server', 'MCP server state', 'skill', 'agent type', 'hook', 'instruction file', 'prompt part'];
const fwd = s => String(s ?? '').replace(/\\/g, '/');
const low = s => fwd(s).toLowerCase();
const isMemory = p => /[\\/]memory[\\/]|MEMORY\.md/i.test(p);

// ---------- the inventory: where a name comes from on this PC ----------
const dirNames = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
/** home -> { plugins { name: id }, user { skills, agents }, project (cwd -> { skills, agents }) }: names only, read once per scan */
export function inventoryOf(home) {
  const c = path.join(home || '', '.claude'), plugins = {};
  for (const id of Object.keys(readJson(path.join(c, 'plugins', 'installed_plugins.json'))?.plugins || {})) plugins[id.split('@')[0]] = id;
  for (const b of dirNames(path.join(c, 'plugins', 'synced'))) if (b.isDirectory()) for (const x of dirNames(path.join(c, 'plugins', 'synced', b.name))) {
    const n = x.name.replace(/~.*$/, '');   // cfs-security~g2: the active copy of cfs-security
    if (x.isDirectory() && !plugins[n]) plugins[n] = `${n}@synced`;
  }
  const names = d => new Set(dirNames(d).map(x => x.name.replace(/\.md$/i, '')));
  const proj = new Map();
  return { home: low(home), plugins, user: { skills: names(path.join(c, 'skills')), agents: names(path.join(c, 'agents')) },
    project: cwd => { const k = low(cwd); if (!proj.has(k)) proj.set(k, cwd ? { skills: names(path.join(cwd, '.claude', 'skills')), agents: names(path.join(cwd, '.claude', 'agents')) } : { skills: new Set(), agents: new Set() }); return proj.get(k); } };
}
const NO_INV = { home: '', plugins: {}, user: { skills: new Set(), agents: new Set() }, project: () => ({ skills: new Set(), agents: new Set() }) };
const pluginSrc = (inv, p) => inv.plugins[p] ?? (p === 'anthropic-skills' ? 'account-synced' : `plugin ${p}`);
/** an MCP server name (as its instructions name it, or as mcp__<server>__ spells it) -> connector (claude.ai) | norn | a plugin id | user */
export function mcpSource(server, inv = NO_INV) {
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
export function hookSource(command, inv = NO_INV) {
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
    const body = t.replace('<system-reminder>', '');
    if (/Codebase and user instructions are shown below/.test(t)) {
      return t.split(/(?=^Contents of .+ \()/m).map(p => {
        const m = p.match(/^Contents of (.+?) \(/);
        return m ? seg(isMemory(m[1]) ? 'memory' : 'claude_md', 'instruction file', m[1], p, { fixed: true }) : seg('claude_md', 'prompt part', 'instructions header', p);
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
      else { if (k > 0) segs.push(seg(own, 'prompt part', name, text.slice(0, k), { fixed: true, source: src })); segs.push(seg('norn', 'prompt part', 'headless line (--append-system-prompt)', text.slice(k), { fixed: true, source: 'norn' })); }
    });
    // a built-in tool is named "tool <name>" (the lean suggestion matches it so), Agent / Task / Skill and an MCP tool by their own name
    for (const t of head.shape.tools || []) { const n = String(t.name ?? t.type ?? 'tool'), own = /^mcp__/.test(n) || partOfTool(n) !== 'base'; segs.push(seg(partOfTool(n), /^mcp__/.test(n) ? 'MCP tool' : 'tool', own ? n : `tool ${n}`, JSON.stringify(t), { fixed: true })); }
    for (const m of head.messages) for (const c of Array.isArray(m.content) ? m.content : [{ text: String(m.content ?? '') }]) {
      if (c?.type && c.type !== 'text') segs.push(seg('base', 'prompt part', c.type, JSON.stringify(c), { fixed: true }));
      else segs.push(...segments(String(c.text ?? ''), m.role));
    }
    // the names inside a header: each line the attachments name is carved out of its header (the rest stays the header's own row)
    for (const l of lines) {
      if (l.hdr === 'skills' || l.hdr === 'file') continue;
      const item = { kind: l.kind, name: l.name, part: l.part, ...(l.command ? { command: l.command } : {}) };
      if (l.hdr === 'hook') {   // the hook's text is its own segment: name it, or carve its text out of the message it sits in
        const h = segs.find(s => s.hdr === 'hook' && !s.named && s.text.includes(l.text.trim().slice(0, 200)));
        if (h) Object.assign(h, item, { name: l.name || h.name, named: true }); else carve(segs, l.text, s => !s.hdr || s.hdr === 'hook', { ...item, name: l.name || 'hook' });   // unnamed: the text's own event
      } else carve(segs, l.text, s => s.hdr === l.hdr, item);
    }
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
/** state -> { runs: Map(run id -> record), set(hash) -> set | null, put(record, set|null) }; a read-only state keeps nothing */
export function openStore(state) {
  const dir = ctxStoreDir(state), runsFile = path.join(dir, 'runs.jsonl'), sets = new Map(), runs = new Map();
  let text = ''; try { text = fs.readFileSync(runsFile, 'utf8'); } catch { /* no record yet */ }
  for (const l of text.split('\n')) { if (!l.trim()) continue; try { const j = JSON.parse(l); if (j?.run) runs.set(j.run, j); } catch { /* a torn last line: that run is measured again */ } }
  const setFile = h => path.join(dir, 'sets', `${h}.json`);
  return {
    runs,
    set(h) { if (!h) return null; if (!sets.has(h)) sets.set(h, readJson(setFile(h))); return sets.get(h); },
    put(rec, set) {
      runs.set(rec.run, rec);
      try {
        if (set && rec.set && !fs.existsSync(setFile(rec.set))) {
          fs.mkdirSync(path.dirname(setFile(rec.set)), { recursive: true });
          const tmp = `${setFile(rec.set)}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(set)); fs.renameSync(tmp, setFile(rec.set));
        }
        if (set && rec.set) sets.set(rec.set, set);
        fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(runsFile, JSON.stringify(rec) + '\n');
      } catch { /* a read-only state: this scan keeps it in memory only */ }
    },
  };
}

// ---------- per role: the union of the window's item sets, "loaded in N of M" ----------
/** runs (measureRun rows with set + turn1, oldest first) of one role -> { runs: M, n, items [{ kind, name, source, part, chars, tokens, loaded_in }] }:
 *  every item any run of the window loaded, its tokens as the newest run that loaded it measured them, biggest first */
export function roleItems(runs) {
  const withSet = runs.filter(r => r.items && Number.isFinite(r.turn1)), by = new Map();
  for (let i = withSet.length - 1; i >= 0; i--) {
    const r = withSet[i];
    for (const x of tokensFor(r.items, r.turn1)) {
      const k = x.kind + '\u0000' + x.name, have = by.get(k);
      if (have) have.loaded_in++; else by.set(k, { ...x, loaded_in: 1 });
    }
  }
  const items = [...by.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  return { runs: withSet.length, n: items.length, items };
}
