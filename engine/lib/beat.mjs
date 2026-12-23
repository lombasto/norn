// `norn beat` (work-order W4, PLAN-work-order 5.2 item 3): the light pass the scheduler runs every machine budget `beat_min` minutes
// beside the tick (sched/index.mjs schedJobs). Per project: one `git ls-remote` of its main branch; only when main's sha differs
// from the one the last beat kept (<state>/beat.json) does it fetch main, latch the merged PRs (latchMerged fresh: past the PR cache,
// whose 10 min would hide the merge that moved main), start the branch scan (detached) and, once for the machine, fill. Nothing else: the
// tick keeps the upkeep. A merge is then acted on about a minute after it lands instead of at the next tick (6 to 7 min of upkeep every
// 15 min). The scan: the tick starts its own before it merges, so branches.json - the Runs page, the roadmap, the digest, closure - learned
// of every merge a tick late (15 min at the median, 32 at most: 228 merges, 15 to 22 December). The beat never takes
// the tick lock (the fill has its own queue lock), so a long tick does not hold it; Pause everything stops it like the tick.
// beat.json also counts the beats and their CPU ms: the W4 kill number (over 2 % of one core: move the probe into the supervisor heartbeat).
import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite } from './atomic.mjs';
import { fillAll, fillWords } from './fill.mjs';
import { spawnRefresh } from './branches.mjs';
import { latchMerged, mergeNotices, deliverableConfig } from './deliverables.mjs';
import { makeGh } from './mergeland.mjs';
import { makeGit } from './dlvgit.mjs';
import { pauseFiles, readPause, stopsTick } from './pausemode.mjs';
import { tickLog } from './tick.mjs';

export const beatFile = state => path.join(state, 'beat.json');
export const readBeat = state => { try { return JSON.parse(fs.readFileSync(beatFile(state), 'utf8')); } catch { return {}; /* no beat.json yet (the first beat) or a torn one: this beat reads main as moved and writes a whole file */ } };
const writeBeat = (state, b) => atomicWrite(beatFile(state), JSON.stringify(b));
const short = s => (s ? s.slice(0, 9) : '-');
// the beat's own git: stdout, or null when git failed (offline, no origin) - a failed probe is a quiet beat, the tick still runs
const realGit = () => { const g = makeGit(); return (repo, args) => g(repo, args, { allowFail: true }); };
const cpuMs = c => Math.round((c.user + c.system) / 1000);

// one project: paused -> nothing; main's sha as the remote has it (deliverables.main / remote of project.json, as the merge checks read them); moved ->
// fetch main into its remote-tracking ref (`after dlv` and the merge checks read it), latch, scan. The sha is kept only once fetched and latched: a failed
// pass is tried again.
function probe(p, row, { git, gh, spawnFn }) {
  if (stopsTick(readPause(pauseFiles(p.state)))) { row.act = 'paused'; return; }
  const { main, remote } = deliverableConfig(p);
  const c0 = process.cpuUsage(), b = readBeat(p.state), sha = String(git(p.root, ['ls-remote', remote, `refs/heads/${main}`]) ?? '').split(/\s/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha)) row.act = 'offline';
  else if (sha !== b.sha) {
    Object.assign(row, { act: 'moved', from: b.sha ?? null, to: sha });
    if (git(p.root, ['fetch', '--quiet', remote, `+refs/heads/${main}:refs/remotes/${remote}/${main}`]) === null) Object.assign(row, { act: 'offline', why: `git fetch ${remote} ${main} failed` });
    else {
      const changes = latchMerged(p.state, { project: p, gh, fresh: true });
      for (const c of changes) if (['refused', 'error', 'question not asked'].includes(c.ev)) tickLog(p.state, `beat ${p.name}: ${c.dlv} ${c.ev} - ${c.why}`);
      row.latched = changes.filter(x => x.ev === 'merged').map(x => x.dlv);
      row.notices = mergeNotices(p.state, changes);
      if (p.file) row.scan = spawnRefresh(p, p.state, { spawnFn });
    }
  }
  writeBeat(p.state, { ...b, ...(row.act === 'moved' ? { sha, moved_at: new Date().toISOString() } : {}), since: b.since ?? new Date().toISOString(), beats: (b.beats ?? 0) + 1, cpu_ms: (b.cpu_ms ?? 0) + cpuMs(process.cpuUsage(c0)) });
}

/**
 * beat(projects [{ name, root, state, file, views? }], { git ((repo, args) -> stdout | null), gh, fill ((state) -> fillAll rows), spawnFn (the scan's) }) ->
 * { rows: [{ project, act: paused | unchanged | moved | offline | error, from?, to?, latched?, notices? (deliverables.mjs mergeNotices: the caller sends them), scan?, why? }], filled: fillAll rows }
 */
export function beat(projects, { git = realGit(), gh = makeGh(), fill = s => fillAll(s), spawnFn } = {}) {
  const rows = projects.map(p => ({ project: p.name, act: 'unchanged' }));
  for (const [i, p] of projects.entries()) try { probe(p, rows[i], { git, gh, spawnFn }); } catch (e) { Object.assign(rows[i], { act: 'error', why: e.message }); tickLog(p.state, `beat ${p.name}: ${e.message}`); }
  const moved = projects.flatMap((p, i) => (rows[i].act === 'moved' ? [{ p, row: rows[i] }] : []));
  if (!moved.length) return { rows, filled: [] };
  const own = moved[0].p.state, c0 = process.cpuUsage();
  let filled;   // one fill: fillAll walks every project of this machine; a failed fill is a row, as the tick logs it
  try { filled = fill(own); } catch (e) { filled = [{ project: path.basename(own), error: e.message }]; }
  try { const b = readBeat(own); writeBeat(own, { ...b, cpu_ms: (b.cpu_ms ?? 0) + cpuMs(process.cpuUsage(c0)) }); } catch (e) { tickLog(own, `beat: cpu count not kept: ${e.message}`); }
  for (const [i, { p, row }] of moved.entries())
    tickLog(p.state, `beat ${p.name}: main ${short(row.from)}..${short(row.to)}: latched ${row.latched.join(' ') || '-'}${i ? '' : `; ${filled.map(f => fillWords(f, path.basename(own))).join('; ') || 'nothing started'}`}`);
  return { rows, filled };
}
