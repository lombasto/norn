// The dashboard's child processes (its CLI and git children: the refresher's, a route's, the sync loop's): run() starts one and gives
// its stdout, endKid() ends one. server.mjs wraps run() as `kid` (none starts once closing, each under its project file's gate) and
// its close() ends every child still in `kids` through endKid.
// dash-close-kids S1 (RM-b-107): a killed child is done at its `exit`, not at its `close`. A grandchild that holds its stdio keeps `close`
// away for as long as it lives (on Windows the Git\cmd wrapper's inner git.exe, left suspended when the wrapper is killed ~100-150 ms
// after its spawn), and close() waited on it with no bound. At `exit` its three streams are destroyed: that brings `close` (measured),
// so kids empties and the loop holds no pipe of it. A git child on Windows younger than KID_YOUNG_MS runs to that age or its own end
// first (git's reads end in ~0.3 s): killed in that window, the wrapper leaves its git.exe suspended for good. Only git: the node
// children (the refresher's CLIs) have no wrapper, and a wait for them added ~0.45 s to every fixture's close (NOTES-S1 of the lane)
import path from 'node:path';
import { spawn } from 'node:child_process';

const fail = (status, message) => Object.assign(new Error(message), { status });
// CI-49230098898: ended marks every child endKid ended: its pipes may be cut before its stdout was read, so its exit code says nothing
const KID_YOUNG_MS = 500, born = new WeakMap(), ended = new WeakSet(), wrapped = c => process.platform === 'win32' && /^git(\.exe)?$/i.test(path.basename(c.spawnfile));
/** end child c (sig: its kill signal) -> resolves at its close, which its exit brings; a child that never spawned has nothing to end */
export const endKid = (c, sig) => new Promise(r => { if (!c.pid) return r(); ended.add(c); c.once('close', r);
  const cut = () => { for (const s of [c.stdin, c.stdout, c.stderr]) s?.destroy(); };
  if (c.exitCode !== null || c.signalCode !== null) return cut();
  c.once('exit', cut); const young = wrapped(c) ? KID_YOUNG_MS - (Date.now() - born.get(c)) : 0;
  if (young <= 0) return c.kill(sig);
  const t = setTimeout(() => c.kill(sig), young); c.once('exit', () => clearTimeout(t)); });
/** start exe with args (input: its stdin; kids: the set it stands in until its close) -> its stdout; rejects 504 past timeout, 503 when
 *  close() ended it (whatever its exit code: endKid may have cut its stdout unread), 502 on another exit code */
export function run(exe, args, { input, timeout = 25000, kids, ...o } = {}) {
  return new Promise((resolve, reject) => {
    let child, stdout = '', stderr = '', settled = false;
    const finish = (e, v) => { if (settled) return; settled = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => { if (child) endKid(child, 'SIGKILL'); finish(fail(504, 'Child process timed out')); }, timeout);
    try { child = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...o }); } catch (e) { finish(e); return; }
    born.set(child, Date.now()); kids?.add(child); child.on('close', () => kids?.delete(child));
    child.stdout.on('data', b => { stdout += b.toString('utf8'); });
    child.stderr.on('data', b => { stderr = (stderr + b.toString('utf8')).slice(-16000); });
    child.on('error', finish); child.stdin.on('error', () => {});
    // ended and not timed out: only close() ends a child (the timeout settled 504 before its endKid)
    child.on('close', code => (ended.has(child) ? finish(fail(503, 'The dashboard closed: its child was killed')) : code === 0 ? finish(null, stdout) : finish(fail(502, `Process exited ${code}: ${stderr.slice(-1000) || stdout.slice(-1000)}`))));
    child.stdin.end(input ?? '');
  });
}
