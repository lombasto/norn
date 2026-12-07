// subfeed SUB1 (RM-b-97, DIR-a-120): a run's subagents read as part of the run. A Claude Code session that delegates writes each
// subagent's records to <sid>/subagents/agent-<id>.jsonl and never to its own transcript: while it waits on a foreground one its own
// file is silent, so every reader of the main transcript alone saw a stalled, idle run (owner: "make it report the true status - it
// delegated to subagents and is waiting on them"). The readers that count the subagents in, all on fs.promises (the dash asks them):
//   subListA    the subagents of a main transcript from their meta files and file times - nothing parsed (the feed head asks each poll)
//   subWorkA    each with the fold of its own transcript: progress.mjs runProgress's `subs` (its moves and tests are the run's own)
//   teamSpeedA  the run's speed (speed.mjs speedOf) over its own model requests and its subagents', each request counted once
//   subRows     the list a page shows: name, description, state, last output
// One fold per file: speed.mjs onSpeed, which folds the tool calls through progress.mjs onWork (its `work` is the progress fold), read
// by agents.mjs tailA under this module's cache key (the byte-offset cache: only appended lines are parsed again).
import path from 'node:path';
import { tailA, subDir, subNames, subFacts, subState, endedAt } from './agents.mjs';
import { readdirA, readTextA, statA } from './fsnap.mjs';
import { findTranscriptA } from './harness/claude.mjs';
import { speedInit, onSpeed, speedOf } from './speed.mjs';

const KEY = '\u0000team:', ROLL_MS = 10 * 60000;   // ROLL_MS: a live run's rolling window, as speed.mjs measures a run
const foldA = async (file, cache) => (await tailA(file, { get: () => cache.get(KEY + file), set: (_f, v) => cache.set(KEY + file, v) }, speedInit, onSpeed))?.c ?? null;

/** the subagents of a main transcript: [{ ...subFacts (agents.mjs), file, mtime: its transcript's last write (ms) | null }] */
export async function subListA(mainFile) {
  const dir = subDir(mainFile), names = subNames(await readdirA(dir));
  return Promise.all(names.map(async n => {
    const id = n.slice('agent-'.length, -'.jsonl'.length), file = path.join(dir, n);
    // a meta file caught half written parses as nothing: the subagent reads unfinished until the next read
    const [meta, st] = await Promise.all([readTextA(path.join(dir, `agent-${id}.meta.json`)).then(t => JSON.parse(t ?? '{}')).catch(() => ({})), statA(file)]);
    return { ...subFacts(id, meta), file, mtime: st?.mtimeMs ?? null };
  }));
}
/** subagent `id` of a main transcript | null: the id is only ever matched against the folder's own listing, never joined into a path */
export const subOneA = async (mainFile, id) => (await subListA(mainFile)).find(s => s.id === id) ?? null;
/** each subagent with its folds: work (progress.mjs: runProgress's `subs`), speed (teamFold), first / last = its first / newest record */
export async function subWorkA(mainFile, cache = new Map()) {
  return Promise.all((await subListA(mainFile)).map(async s => { const c = await foldA(s.file, cache) ?? speedInit(); return { ...s, first: c.work.first, last: c.work.last, work: c.work, speed: c }; }));
}
/** the rows a page lists: [{ id, name, description, state: running | finished | ended (agents.mjs subState), last: ISO of its last write | null }] */
export const subRows = (subs, runLive) => subs.map(s => ({ id: s.id, name: s.agentType ?? 'subagent', description: s.description, state: subState(s.finished, runLive), last: s.mtime ? new Date(s.mtime).toISOString() : null }));

/**
 * the speed folds of a run's main transcript and of its subagents as one. A model request counts once, by its message id + request id
 * (a line that sits in two files is one request); the tool calls are all of them: speedOf takes the union of their time, so a
 * subagent's work inside the main's open Agent call is model / tool / test time of the run, never a second hour of it
 */
export function teamFold(folds) {
  const xs = folds.filter(Boolean), msgs = new Map();
  for (const c of xs) for (const [k, v] of c.msgs) if (!msgs.has(k) || v.out > msgs.get(k).out) msgs.set(k, v);
  return { msgs, bins: xs.flatMap(c => c.bins), work: { calls: xs.flatMap(c => c.work.calls), open: Object.assign({}, ...xs.map(c => c.work.open)) } };
}
/** run r's speed with its subagents counted in: speedOf over teamFold for the whole run, + last10 (its last 10 min) while it runs |
 * null (no Claude transcript). o: { projectsDir, cache (Map), now } */
export async function teamSpeedA(r, { projectsDir, cache = new Map(), now = Date.now() } = {}) {
  const f = r.end?.transcript || r.data?.transcript || await findTranscriptA(projectsDir, r.data?.session_id), main = f ? await foldA(f, cache) : null;
  if (!main) return null;
  const c = teamFold([main, ...(await subWorkA(f, cache)).map(s => s.speed)]), from = Date.parse(r.created), to = r.state === 'running' ? now : Date.parse(endedAt(r) ?? '') || now, all = speedOf(c, { from, to });
  return r.state === 'running' ? { ...all, last10: speedOf(c, { from: Math.max(from, now - ROLL_MS), to: now }) } : all;
}
