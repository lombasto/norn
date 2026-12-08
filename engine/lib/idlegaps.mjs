// cache-warm S1 (RM-a-118): what an idle gap costs an interactive session, from its CLI session log - `norn usage --idle`.
// The proof the keep-warm rule is judged by (PLAN 5.6): read it before the rule is on and again after. It is the plan's measurement
// script (state/norn/notes/cache-warm/scripts/gaps.mjs) made a module, and on the 7 controller logs it must give that script's numbers.
// One API call = one assistant message id of the main thread (side chains skipped). Its time = the CLI's `api-request` line for it
// when the log has one (CLI 2.1.33x), else its first transcript line: the cache lifetime runs from a request's START, so the gap is
// start to start. context = input + cache read + cache write; COLD = the write is over half the context. A call right after a
// compaction, a model change or an effort change rewrites the cache for that reason, not the gap: counted apart, never as cold.
// What woke a call = the last user line before it: owner | event (a task notification) | timer (a scheduled fire or /loop) | peer |
// tool (mid-turn) | other. Money = list $ from the price table given (engine/presets/prices/claude.json), never a plan's meter.
import fs from 'node:fs';
import path from 'node:path';
import { PRICES } from './livecost.mjs';

export const PING_MIN = 50;   // a ping slot: ten minutes inside the measured 1 h lifetime (a turn can end late; the clock runs from its start)
export const CAP = 4;         // pings in a row: the replay's best with tails (PLAN 2.3), owner question 1 decided on it
const KS = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 48, Infinity], KTH = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 24];
const BUCKETS = [[0, 5], [5, 15], [15, 55], [55, 65], [65, 120], [120, 480], [480, Infinity]];
const cold = c => c.share > 0.5;   // the call wrote over half its context: the cache had expired
const n0 = v => +v || 0;   // a usage field absent or null counts 0

/** the price row of a model in the table given: the longest id prefix, then an alias, then the table's default */
export function rowOf(prices, model) {
  const id = String(model ?? '').toLowerCase().replace(/\[.*\]$/, '').trim(), ks = Object.keys(prices.models).sort((a, b) => b.length - a.length);
  return prices.models[ks.find(k => id.startsWith(k)) ?? prices.aliases?.[id] ?? prices.default];
}

/** a session log's text -> { calls: [{ t, model, wake, reason, read, write, w5, input, out, ctx, share, gap, prevCtx }], owners, version, norn } */
export function callsOf(text) {
  const calls = [], byId = new Map();
  let wake = 'other', reqTs = null, effort = null, reason = null, owners = 0, version = null, norn = 0;
  for (const row of String(text).split('\n')) {
    if (row.length < 20) continue;
    let j; try { j = JSON.parse(row); } catch { continue; }   // a torn last line (the CLI still writing it): the next reading has it
    if (j.isSidechain) continue;
    if (j.version) version = j.version;
    if (j.type === 'api-request') { if (j.querySource === 'repl_main_thread' || j.querySource === 'sdk') { reqTs = j.timestamp; const e = j.params?.output_config?.effort ?? null; if (effort && e && e !== effort) reason = 'effort'; if (e) effort = e; } continue; }
    if (j.type === 'system' && j.subtype === 'compact_boundary') { reason = 'compact'; continue; }
    if (j.type === 'system' && j.subtype === 'scheduled_task_fire') { wake = 'timer'; continue; }
    const m = j.message;
    if (j.type === 'user' && m) {
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content || []);
      if (blocks.some(b => b?.type === 'tool_result')) { wake = 'tool'; continue; }
      const tx = blocks.filter(b => b?.type === 'text').map(b => b.text).join('\n'), kind = j.origin?.kind;
      if (kind === 'human') { wake = 'owner'; owners++; }
      else if (kind === 'task-notification' || tx.startsWith('<task-notification>')) wake = 'event';
      else if (kind === 'peer') wake = 'peer';
      else if (/^This session is being continued/.test(tx)) reason = 'compact';
      else if (/^<command-(message|name)>\/?loop</.test(tx)) wake = 'timer';   // a /loop fire: the session's own self-paced wake
      else if (j.isMeta || /^<(system-reminder|local-command|command-name|command-message|bash-input|bash-stdout)/.test(tx)) { /* a rider, not a wake */ }
      else if (!kind && tx.trim()) { wake = 'owner'; owners++; }   // Claude Code's transcript format, not Norn's: its lines from before the CLI wrote `origin` stay as written; plain text is the owner's
      continue;
    }
    if (j.type !== 'assistant' || !m?.usage || m.model === '<synthetic>') continue;
    for (const b of Array.isArray(m.content) ? m.content : []) if (b?.type === 'tool_use' && /\bnorn(\.mjs|\.cmd)?["']?\s/.test(String(b.input?.command ?? ''))) norn++;   // the mark of a controller session
    const id = m.id || j.uuid;
    let c = byId.get(id);
    if (!c) {   // one call is several transcript lines (one per content block): the first opens it, the rest only raise its usage
      c = { t: Date.parse(reqTs ?? j.timestamp), model: m.model, wake, reason, read: 0, write: 0, w5: 0, input: 0, out: 0 };
      byId.set(id, c); calls.push(c);
      reqTs = null; reason = null; wake = 'tool';   // until another user line says otherwise, the next call continues this turn
    }
    const u = m.usage;
    c.read = Math.max(c.read, n0(u.cache_read_input_tokens)); c.write = Math.max(c.write, n0(u.cache_creation_input_tokens));
    c.w5 = Math.max(c.w5, n0(u.cache_creation?.ephemeral_5m_input_tokens)); c.input = Math.max(c.input, n0(u.input_tokens)); c.out = Math.max(c.out, n0(u.output_tokens));
  }
  calls.sort((a, b) => a.t - b.t);
  let prev = null;
  for (const c of calls) {
    c.ctx = c.input + c.read + c.write; c.share = c.ctx ? c.write / c.ctx : 0;
    c.gap = prev ? (c.t - prev.t) / 60000 : null;
    if (prev && prev.model !== c.model && !c.reason) c.reason = 'model';
    c.prevCtx = prev ? prev.ctx + prev.out : null;   // what a ping in the gap would have read
    prev = c;
  }
  return { calls, owners, version, norn };
}

/** a session id or its prefix -> its log under projects_dir/<any>/ (the first folder that has it), or null */
export function findSession(projectsDir, sid) {
  if (!projectsDir || !sid || /[\\/]/.test(sid)) return null;
  const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };   // a folder gone or unreadable holds no log: the search goes on
  for (const d of ls(projectsDir).filter(x => x.isDirectory())) { const hit = ls(path.join(projectsDir, d.name)).find(x => x.name.startsWith(sid) && x.name.endsWith('.jsonl')); if (hit) return path.join(projectsDir, d.name, hit.name); }
  return null;
}

/** the replay at K pings in a row: over the idle gaps (he came back) and the tails (nobody did), alone and with a hand-off at the cap */
function replayAt(K, idle, ss, { prices, now, pingMin, fresh, pingOut, handOut, wUsd, avoidOf }) {
  const W1 = prices.cache_write_1h_x;
  let pings = 0, pingUsd = 0, saved = 0, coldLeft = 0, hand = 0, handNet = 0, tailPings = 0, tailUsd = 0, tailHand = 0;
  for (const c of idle) {
    const p = rowOf(prices, c.model), slots = Math.floor(c.gap / pingMin), k = Math.min(K, slots), ctx = c.prevCtx ?? c.ctx;
    pings += k; pingUsd += k * (ctx * p.cache_read + pingOut * p.output) / 1e6;
    if (cold(c) && slots <= K) saved += avoidOf(c); else if (cold(c)) coldLeft++;   // kept: the last ping was under one slot before the return
    if (slots > K) {   // past the cap: one warm hand-off turn; a cold return then writes a fresh session, not its whole context
      hand++; const handUsd = (ctx * p.cache_read + handOut * p.output) / 1e6;
      handNet += cold(c) ? wUsd(c) - Math.min(fresh, c.ctx) * W1 * p.input / 1e6 - handUsd : -handUsd;
    }
  }
  for (const s of ss) {
    const last = s.calls.at(-1), slots = Math.floor((now - last.t) / 60000 / pingMin), p = rowOf(prices, last.model), read = (last.ctx + last.out) * p.cache_read;
    tailPings += Math.min(K, slots); tailUsd += Math.min(K, slots) * (read + pingOut * p.output) / 1e6;
    if (slots > K) tailHand += (read + handOut * p.output) / 1e6;   // the tail's hand-off turn, written for nobody
  }
  const net = saved - pingUsd;
  return { K, pings, coldLeft, pingUsd, saved, net, tailPings, tailUsd, netTails: net - tailUsd, hand, handNet: net + handNet, handNetTails: net + handNet - tailUsd - tailHand };
}

/**
 * sessions [{ sid, text }] -> the report: A the sessions, B the cold table per gap bucket, C the lifetime the writes were marked
 * with, D the replay of a capped ping (one every pingMin idle minutes, at most K in a row; a ping = a read of the context + pingOut
 * output tokens). Tails: after a session's last call to `now`, the pings nobody came back for. `+ hand-off`: past the cap one more
 * warm turn writes a hand-off (handOut tokens) and the return writes a fresh session (fresh tokens), not the whole context.
 */
export function idleReport(sessions, { prices = PRICES, now = Date.now(), since = 0, cap = CAP, pingMin = PING_MIN, ttl = 60, fresh = 60000, pingOut = 150, handOut = 1500 } = {}) {
  const W1 = prices.cache_write_1h_x, W5 = prices.cache_write_5m_x, all = [], ss = [];
  for (const s of sessions) {
    const { calls, owners, version, norn } = callsOf(s.text), cs = calls.filter(c => c.t >= since);
    if (!cs.length) continue;
    ss.push({ sid: s.sid.slice(0, 8), calls: cs, owners, version, norn });
    for (const c of cs) all.push(c);
  }
  const wUsd = c => (c.w5 * W5 + (c.write - c.w5) * W1) * rowOf(prices, c.model).input / 1e6;   // what the write cost
  const avoidOf = c => wUsd(c) - c.write * rowOf(prices, c.model).cache_read / 1e6;              // a write over what a read of it costs
  const med = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const gapCalls = all.filter(c => c.gap !== null && !c.reason), cnt = (a, k) => a.filter(c => c.wake === k).length;
  const A = ss.map(s => { const models = {}; for (const c of s.calls) models[c.model] = (models[c.model] || 0) + 1;
    return { sid: s.sid, from: s.calls[0].t, to: s.calls.at(-1).t, calls: s.calls.length, owners: s.owners, norn: s.norn, version: s.version, models,
      woken: { owner: cnt(s.calls, 'owner'), event: cnt(s.calls, 'event'), timer: cnt(s.calls, 'timer'), peer: cnt(s.calls, 'peer') }, peak: Math.max(...s.calls.map(c => c.ctx)) }; });
  const B = BUCKETS.map(([lo, hi]) => {
    const cs = gapCalls.filter(c => c.gap >= lo && c.gap < hi), co = cs.filter(cold);
    return { lo, hi, calls: cs.length, cold: co.length, coldBy: { owner: cnt(co, 'owner'), event: cnt(co, 'event'), timer: cnt(co, 'timer'), other: co.length - cnt(co, 'owner') - cnt(co, 'event') - cnt(co, 'timer') },
      medCtx: med(cs.map(c => c.ctx)), read: cs.reduce((s, c) => s + c.read, 0), write: cs.reduce((s, c) => s + c.write, 0),
      writeUsd: cs.reduce((s, c) => s + wUsd(c), 0), asReadUsd: cs.reduce((s, c) => s + c.write * rowOf(prices, c.model).cache_read / 1e6, 0),
      avoidUsd: co.reduce((s, c) => s + avoidOf(c), 0) };   // the cold calls only: a warm call's write is the turn's own growth
  });
  const reasons = {};
  for (const c of all.filter(c => c.reason)) { const r = reasons[c.reason] ??= { calls: 0, write: 0, usd: 0 }; r.calls++; r.write += c.write; r.usd += wUsd(c); }
  const first = ss.map(s => s.calls[0]).filter(c => c.ctx);
  const w5 = all.reduce((s, c) => s + c.w5, 0), written = all.reduce((s, c) => s + c.write, 0);
  const edge = gapCalls.filter(c => c.gap >= 5 && c.gap < 55), over = gapCalls.filter(c => c.gap >= 65);
  const C = { written, w5, edge: edge.length, edgeCold: edge.filter(cold).length, over: over.length, overCold: over.filter(cold).length };
  const idle = gapCalls.filter(c => c.gap >= pingMin);
  const D = KS.map(K => replayAt(K, idle, ss, { prices, now, pingMin, fresh, pingOut, handOut, wUsd, avoidOf }));
  const kth = KTH.map(k => ({ k, reach: idle.filter(c => Math.floor(c.gap / pingMin) >= k).length, kept: idle.filter(c => Math.floor(c.gap / pingMin) === k && cold(c)).length }));
  const total = all.reduce((s, c) => { const p = rowOf(prices, c.model); return s + (c.input * p.input + c.read * p.cache_read + c.out * p.output) / 1e6 + wUsd(c); }, 0);
  return { sessions: A, calls: all.length, buckets: B, reasons, first: { n: first.length, medCtx: med(first.map(c => c.ctx)), medRead: med(first.map(c => c.read)) },
    lifetime: C, replay: D, kth, total, idle: idle.length, idleCold: idle.filter(cold).length, avoidUsd: B.filter(b => b.lo >= 55).reduce((s, b) => s + b.avoidUsd, 0),
    opts: { cap, pingMin, ttl, pingOut, handOut, fresh, now } };
}

const Mt = v => (v / 1e6).toFixed(2), usd = v => '$' + v.toFixed(2), kt = v => Math.round(v / 1000) + 'k', iso = t => new Date(t).toISOString().slice(0, 16);
const bname = ({ lo, hi }) => (hi === Infinity ? `${lo / 60} h and more` : hi <= 120 ? `${lo} to ${hi} min` : `${lo / 60} to ${hi / 60} h`);
const pct = (a, b) => (b ? (a / b * 100).toFixed(1) : '0');

/** the report -> the text `norn usage --idle` prints (the layout of the plan's evidence, so a reading compares line by line) */
export function formatIdle(r) {
  const o = r.opts, L = [`# norn usage --idle: ${r.sessions.length} sessions, ${r.calls} API calls of the main thread`, '', '## A. The sessions',
    'session   from (Z)          to (Z)            calls  owner msgs  shell lines running norn  woken by owner/event/timer/peer  models (calls)  peak ctx  CLI'];
  for (const s of r.sessions) L.push(`${s.sid}  ${iso(s.from)}  ${iso(s.to)}  ${String(s.calls).padStart(5)}  ${String(s.owners).padStart(5)}  ${String(s.norn).padStart(6)}               ${s.woken.owner}/${s.woken.event}/${s.woken.timer}/${s.woken.peer}   ${Object.entries(s.models).map(([k, v]) => `${String(k).replace('claude-', '')} ${v}`).join(', ')}  ${kt(s.peak)}  ${s.version}`);
  L.push('', '## B. Cache read and write of the first call after a gap (calls after a compaction, a model or an effort change left out)',
    'gap (start to start)  calls   cold  cold woken by owner/event/timer/other  median ctx  read Mtok  written Mtok  write share  list $ of the writes  $ had they been reads  avoidable $');
  for (const b of r.buckets) L.push(`${bname(b).padEnd(20)}  ${String(b.calls).padStart(5)}  ${String(b.cold).padStart(5)}  ${`${b.coldBy.owner}/${b.coldBy.event}/${b.coldBy.timer}/${b.coldBy.other}`.padEnd(14)}  ${kt(b.medCtx).padStart(6)}  ${Mt(b.read).padStart(8)}  ${Mt(b.write).padStart(8)}  ${(b.read + b.write ? pct(b.write, b.read + b.write) : '0').padStart(5)} %  ${usd(b.writeUsd).padStart(9)}  ${usd(b.asReadUsd).padStart(8)}  ${usd(b.avoidUsd).padStart(9)}`);
  L.push('rewrites for another reason: ' + (Object.entries(r.reasons).map(([k, x]) => `${k} ${x.calls} calls, ${Mt(x.write)} Mtok written, ${usd(x.usd)}`).join('; ') || 'none'),
    `first call of a session: median context ${kt(r.first.medCtx)} (n=${r.first.n}), of it read from a cache another session wrote: median ${kt(r.first.medRead)}`);
  const C = r.lifetime;
  L.push('', '## C. The lifetime the cache writes were marked with', `written ${Mt(C.written)} Mtok: 1 h ${Mt(C.written - C.w5)} Mtok (${C.written ? pct(C.written - C.w5, C.written) : 0} %), 5 min ${Mt(C.w5)} Mtok`,
    `gap 5 to 55 min: ${C.edge} calls, ${C.edgeCold} cold (${C.edge ? (C.edgeCold / C.edge * 100).toFixed(0) : 0} %); gap 65 min and more: ${C.over} calls, ${C.overCold} cold (${C.over ? (C.overCold / C.over * 100).toFixed(0) : 0} %)`);
  L.push('', `## D. The policy replay: a ping every ${o.pingMin} min of idleness, at most K in a row (lifetime ${o.ttl} min; ping = a read of the context + ${o.pingOut} output tokens; * = the cap, ${o.cap})`,
    `Gaps = between two calls of one session (he came back). Tails = after a session's last call to ${iso(o.now)}Z: K pings nobody came back for, were the session left open.`,
    'K     pings in gaps  cold returns left  ping $   saved $   net $ (gaps)  | tail pings  tail $  net $ with tails | + hand-off at the cap: hand-offs  net $ (gaps)  net $ with tails');
  for (const d of r.replay) L.push(`${((d.K === Infinity ? 'all' : String(d.K)) + (d.K === o.cap ? '*' : '')).padEnd(4)}  ${String(d.pings).padStart(9)}  ${String(d.coldLeft).padStart(9)}        ${usd(d.pingUsd).padStart(8)}  ${usd(d.saved).padStart(8)}  ${usd(d.net).padStart(8)}  |  ${String(d.tailPings).padStart(6)}  ${usd(d.tailUsd).padStart(8)}  ${usd(d.netTails).padStart(8)}  |  ${String(d.hand).padStart(5)}  ${usd(d.handNet).padStart(9)}  ${usd(d.handNetTails).padStart(9)}`);
  L.push('', 'The k-th ping of a gap: gaps that reach it -> returns it keeps warm (he came back before ping k+1)', ...r.kth.map(x => `k=${String(x.k).padEnd(3)} ${String(x.reach).padStart(3)} -> ${x.kept}`),
    `list $ of every call of these sessions (input, read, write, output): ${usd(r.total)}`,
    `idle gaps of ${o.pingMin} min and more: ${r.idle}; cold among them: ${r.idleCold}; avoidable list $ of all cold returns after 55 min and more: ${usd(r.avoidUsd)}`);
  return L.join('\n');
}
