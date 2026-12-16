// pr-fix-first S1: the tick's GitHub answers about the deliverables' PRs (deliverables-pr.json, by URL; written by deliverables.mjs
// latchMerged, 10-min TTL per open PR) and the one fact the queue fill reads from them every pass: the lanes whose open PR's checks
// failed (usageguard.mjs isPrFix). A leaf under deliverables.mjs and runs.mjs (records only), so the fill reads it with no gh and no git.
// work-order W6: beside it main's red CI run, from the cache file ciwatch.mjs writes (usageguard.mjs fixesMain): fixFacts is both.
import path from 'node:path';
import { fold, readEvents, recordsFile } from './records.mjs';
import { readJsonS } from './fsnap.mjs';
import { ciCacheFile, redRun } from './ciwatch.mjs';

export const prFile = stateDir => path.join(stateDir, 'deliverables-pr.json');
// no cache yet (or a torn write): no PR known; the tick's next PR pass writes it. Read through the request snapshot (fsnap.mjs): a dash GET
// primes the file on fs.promises (server.mjs primeFor), so its Lanes / Runs rows read it from memory, not a sync read on the event loop
export const readPrs = stateDir => readJsonS(prFile(stateDir)) ?? {};
// a PR's checks in one word from gh's statusCheckRollup (check runs: conclusion / status; commit statuses: state) - red (one failed,
// ciwatch.mjs RED), pending (one still running), green, or null (no checks)
const CHECK_RED = ['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ERROR'];
export const checksWord = roll => { const xs = Array.isArray(roll) ? roll : [], v = x => String(x?.conclusion || x?.state || '').toUpperCase();
  if (!xs.length) return null; if (xs.some(x => CHECK_RED.includes(v(x)))) return 'red';
  return xs.some(x => (x?.status != null && String(x.status).toUpperCase() !== 'COMPLETED') || ['PENDING', 'EXPECTED'].includes(v(x))) ? 'pending' : 'green'; };
/** { red: { <lane>: { number, url } } } - the lanes whose open / parked deliverable's last PR is OPEN with red checks */
export function redPrLanes(stateDir) {
  const prs = readPrs(stateDir), red = {};
  for (const it of Object.values(fold(readEvents(recordsFile(stateDir, 'deliverable'))).items)) {
    const lane = it.data?.lane, p = [...(it.history || [])].reverse().find(h => h.ev === 'pr')?.data, c = p?.url ? prs[p.url] : null;
    if (it.kind === 'deliverable' && lane && ['open', 'parked'].includes(it.state) && c?.state === 'OPEN' && c.checks === 'red') red[lane] = { number: p.number ?? null, url: p.url };
  }
  return { red };
}
/** main's red CI run as the last read of ci-main.json saw it ({ run, sha, at }) | null (green, or never read: no CI configured) */
export const mainRed = stateDir => { const r = redRun(readJsonS(ciCacheFile(stateDir))?.runs || []); return r ? { run: r.databaseId ?? null, sha: r.headSha ?? null, at: r.createdAt ?? null } : null; };
/** the facts the fill order reads (queueorder.mjs queueOf): { red: redPrLanes, main: mainRed } - every reader of the order passes the same */
export const fixFacts = stateDir => ({ ...redPrLanes(stateDir), main: mainRed(stateDir) });
// the files fixFacts reads: a dash GET primes them (server.mjs primeFor), so its Lanes / Runs / Home rows read both from memory, not sync
export const fixFiles = stateDir => [prFile(stateDir), ciCacheFile(stateDir)];
