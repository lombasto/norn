// The ONE way to replace a file: the text goes into a temp file beside it, which is then renamed onto it, so a reader finds the old file
// whole or the new one, never half of one. On Windows a rename onto a file another process has open (a dashboard's read, a second writer,
// a backup or virus scan) fails EPERM / EACCES / EBUSY for a moment: it is tried again every 25 ms (graceful-fs's practice), then thrown
// with the temp file removed (CI-47768668803: Settings save 500 EPERM). Written as a bare rename, a file held for a moment ended the
// whole tick or lost the write. A leaf module (node only), so every module of the engine can import it.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const SHARING = ['EPERM', 'EACCES', 'EBUSY'];
// the writer's pid is in the name, so a leftover is told from a write under way; the random part keeps two async writes of one process apart
const tmpOf = f => `${f}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
const drop = f => { try { fs.unlinkSync(f); } catch { /* the temp file is gone already: the caller throws the write's own error */ } };
const dropA = f => fs.promises.unlink(f).catch(() => { /* as drop */ });

/** rename t onto f, tried again while another process holds f. keep: t is real data, no temp file (relocate's move of an install folder or a
 *  worktree): a failed rename leaves it in place */
export function renameRetry(t, f, { tries = 40, keep = false } = {}) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(t, f); } catch (e) { if (!SHARING.includes(e.code) || i >= tries) { if (!keep) drop(t); throw e; } }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
}
/** its twin for the dashboard's event loop: the same tries, on a timer */
async function renameRetryAsync(t, f, { tries = 40 } = {}) {
  for (let i = 0; ; i++) {
    try { return await fs.promises.rename(t, f); } catch (e) { if (!SHARING.includes(e.code) || i >= tries) { await dropA(t); throw e; } }
    await new Promise(r => setTimeout(r, 25));
  }
}

/** f = the text (or bytes), whole or not at all. dir: its folder is made when missing */
export function atomicWrite(f, text, { dir = false } = {}) {
  if (dir) fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = tmpOf(f);
  try { fs.writeFileSync(t, text); } catch (e) { drop(t); throw e; }
  renameRetry(t, f);
}
/** f = an object as JSON a person can read too, its folder made when missing */
export const writeJson = (f, o) => atomicWrite(f, JSON.stringify(o, null, 1) + '\n', { dir: true });
/** atomicWrite's twin on fs.promises (META-DASH-ASYNC R1: a sync write blocks every request behind it) */
export async function atomicWriteAsync(f, text, { dir = false } = {}) {
  if (dir) await fs.promises.mkdir(path.dirname(f), { recursive: true });
  const t = tmpOf(f);
  try { await fs.promises.writeFile(t, text); } catch (e) { await dropA(t); throw e; }
  await renameRetryAsync(t, f);
}
