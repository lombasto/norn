// ci-shards S1: the CI suite in parallel shards. ci-suite --shard K/N runs a time-balanced share of the files it picked (planShards: the
// per-OS times table tests/ci-times/<platform>.json, a copy of a main run's ci-times-<os> artifact); every shard writes a report (its
// --json) and the join (ci-suite --join GLOB --shards N) fails when a shard is missing or a picked file ran in no shard or in two, then
// judges every shard's reds against KNOWN-REDS in one place. Pure: the runner is engine/bin/ci-suite.mjs.
import { judge } from './cisuite.mjs';

// a pull request's pick of more than PR_SHARD_FILES test files runs in PR_SHARDS shards (pr.yml): a hub change picks 300+ files (~12 min
// in one job), a small pick runs in ~1 min where a shard's own start (checkout, node, the Rust cache) would be the larger cost
export const PR_SHARD_FILES = 60, PR_SHARDS = 3;
/** the shard count of a pull request's pick of `files` test files */
export const prShards = files => files > PR_SHARD_FILES ? PR_SHARDS : 1;

/** "K/N" -> { k, n } (1 <= k <= n), else null */
export function parseShard(s) {
  const m = /^(\d+)\/(\d+)$/.exec(String(s ?? '')), k = m && Number(m[1]), n = m && Number(m[2]);
  return m && k >= 1 && k <= n ? { k, n } : null;
}

/** a ci-times JSON (ci-suite --json: { files: [{ file, wall_ms }] }) -> { file: wall_ms } */
export const timesOf = j => Object.fromEntries((j?.files ?? []).filter(r => r?.file && Number(r.wall_ms) >= 0).map(r => [r.file, Number(r.wall_ms)]));

/**
 * files, times { file: ms }, n -> { shards: [{ files (sorted), ms }], mean }. Longest first onto the least-loaded shard (ties: the file name,
 * the lower shard), so every shard computes the same plan from the same inputs. A file with no time (new since the table) weighs the mean
 * of the timed ones (1 when none is timed: an even split by count).
 */
export function planShards(files, times, n) {
  const known = files.filter(f => times[f] != null), mean = known.length ? known.reduce((s, f) => s + times[f], 0) / known.length : 1;
  const w = f => times[f] ?? mean, shards = Array.from({ length: n }, () => ({ files: [], ms: 0 }));
  for (const f of [...files].sort((a, b) => w(b) - w(a) || a.localeCompare(b))) {
    const s = shards.reduce((a, b) => b.ms < a.ms ? b : a);
    s.files.push(f); s.ms += w(f);
  }
  for (const s of shards) { s.files.sort(); s.ms = Math.round(s.ms); }
  return { shards, mean: Math.round(mean) };
}

// joinShards' two checks, each pushing its findings onto errors. shardsPresent: one report per shard 1..n -> those reports, by shard
const shardsPresent = (reports, n, errors) => {
  const byK = new Map();
  for (const r of reports) {
    if (r?.shard?.n !== n) errors.push(`a report of shard ${r?.shard?.k ?? '?'}/${r?.shard?.n ?? '?'}, not of ${n} shards`);
    else if (byK.has(r.shard.k)) errors.push(`shard ${r.shard.k}/${n} reported twice`);
    else byK.set(r.shard.k, r);
  }
  for (let k = 1; k <= n; k++) if (!byK.has(k)) errors.push(`shard ${k}/${n} missing (no report: it did not run, or stopped before its end)`);
  return [...byK.values()].sort((a, b) => a.shard.k - b.shard.k);
};
// coverage: every shard picked the same files, and each of them ran in exactly one shard (none unpicked)
const coverage = (rs, n, errors) => {
  const picked = rs[0]?.picked ?? [], key = JSON.stringify(picked), ran = new Map();
  for (const r of rs) if (JSON.stringify(r.picked) !== key) errors.push(`shard ${r.shard.k}/${n} picked another file list (${r.picked?.length} files, shard ${rs[0].shard.k}: ${picked.length})`);
  for (const r of rs) for (const { file } of r.files ?? []) ran.set(file, [...ran.get(file) ?? [], r.shard.k]);
  for (const f of picked) { const ks = ran.get(f) ?? []; if (ks.length !== 1) errors.push(ks.length ? `${f} ran in shards ${ks.join(', ')}` : `${f} ran in no shard`); }
  const pickedSet = new Set(picked);
  for (const f of ran.keys()) if (!pickedSet.has(f)) errors.push(`${f} ran in shard ${ran.get(f).join(', ')} but was not picked`);
};

/**
 * The join of one run's shard reports (ci-suite --shard K/N --json: { shard: { k, n }, picked, files: [{ file }], fails, leaks, hangs,
 * quiet, exit, wall_ms }) against n shards and the KNOWN-REDS list -> { ok, errors, listed, fresh, fixed, leaks, hangs, slowest }.
 * errors: a shard missing or reported twice, a report of another N, a shard that picked another file list, a picked file that ran in no
 * shard or in two, a file run that was not picked, a shard that exited non-zero. The reds are judged over the union (one KNOWN-REDS read).
 */
export function joinShards(reports, n, known) {
  const errors = [], rs = shardsPresent(reports, n, errors);
  coverage(rs, n, errors);
  for (const r of rs) if (r.exit !== 0) errors.push(`shard ${r.shard.k}/${n} exited ${r.exit}`);
  for (const r of rs) for (const f of r.quiet ?? []) errors.push(`${f} (shard ${r.shard.k}/${n}) exited non-zero with no red reported`);
  const at = (r, x) => ({ ...x, shard: r.shard.k }), j = judge(rs.flatMap(r => (r.fails ?? []).map(x => at(r, x))), known);
  const leaks = rs.flatMap(r => (r.leaks ?? []).map(x => at(r, x))), hangs = rs.flatMap(r => (r.hangs ?? []).map(x => at(r, x)));
  const slowest = rs.reduce((a, b) => !a || b.wall_ms > a.wall_ms ? b : a, null);
  return { ok: !errors.length && j.ok && !leaks.length && !hangs.length, errors, listed: j.listed, fresh: j.fresh, fixed: j.fixed, leaks, hangs,
    slowest: slowest && { k: slowest.shard.k, wall_ms: slowest.wall_ms, files: slowest.files?.length ?? 0 } };
}
