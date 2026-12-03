// b86-gaps S6 (gap 5, owner Q-b-92 a): the live dashboard notices a pull that changed engine code and restarts itself on the new code.
// Once a minute: the Norn checkout's HEAD; moved past the start HEAD with files under engine/ changed and no chat turn running in any
// project = `norn dash restart` detached (dashlive.mjs dashRestart stops this pid, starts the new code; open pages reload on the new
// start mark). Once per HEAD: a new code that fails to start is not retried in a loop. A chat turn running = the next minute tries again.
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NORN_DIR = path.join(ENGINE, '..');
const META_BIN = path.join(ENGINE, 'bin', 'norn.mjs');

/** git in dir: its trimmed stdout, null on a failure (no git, not a checkout, a slow disk past 20 s) */
export const gitIn = dir => args => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  return r.status === 0 ? r.stdout.trim() : null;
};

/** One check. o: { startHead, git(args) -> stdout | null, busy() -> bool, restart(), seen (Set of HEADs settled) }. */
export function staleCheck({ startHead, git, busy, restart, seen }) {
  const now = git(['rev-parse', 'HEAD']);
  if (!now || now === startHead || seen.has(now)) return;
  const changed = git(['diff', '--name-only', startHead, now, '--', 'engine/']);
  if (changed === null) return;   // the diff failed: the next minute asks again
  if (!changed) { seen.add(now); return; }
  if (busy()) return;   // a chat answer is running: never cut it
  seen.add(now);
  restart();
}

/** The real restart: `norn dash restart`, detached and hidden (it outlives this process, which it stops). */
export function restartDash(env = process.env) {
  const c = spawn(process.execPath, [META_BIN, 'dash', 'restart'], { env, cwd: NORN_DIR, detached: true, windowsHide: true, stdio: 'ignore' });
  c.on('error', () => {});
  c.unref();
}

/** An unref'd 60 s timer around staleCheck. o: { dir, busy, env?, git?, restart?, everyMs? }; null when the start HEAD is unknown. */
export function watchStale({ dir = NORN_DIR, busy, env = process.env, git = gitIn(dir), restart = () => restartDash(env), everyMs = 60000 }) {
  const startHead = git(['rev-parse', 'HEAD']);
  if (!startHead) return null;
  const o = { startHead, git, busy, restart, seen: new Set() };
  const t = setInterval(() => { try { staleCheck(o); } catch { /* the next minute */ } }, everyMs);
  t.unref();
  return t;
}
