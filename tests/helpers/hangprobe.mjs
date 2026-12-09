// inbox-hang S2 (CI 48208355532: inbox-live's own test process, with no child alive, sat to the 600 s cap after its rows): the process
// says what holds it, to the file ci-suite gives it per file in NORN_HANG_PROBE (unset: this does nothing). ci-suite reads it at the cap
// into the HANG line. The cases, as one cannot see the other:
// - the loop still runs after the rows: unref'd timers armed in the file's root `after` fire 5, 60 and 300 s later (never, if the process
//   ends first). Each sample writes, the cheap part first: the ref'd resources, the handles with what they are (a stdio stream as itself),
//   the live Workers, the `beforeExit` count, the loop's idle / active ms since the rows; then from a node report libuv's own `loop` row
//   and every libuv handle active or referenced, grouped with both flags (node's unref'd async / check / prepare are the baseline; a
//   closing handle holds the loop, is in no node list and shows here inactive, ref'd), and each Worker's JS stack (a report waits on them);
// - the loop never idles though nothing ref'd is left: read as `idle 0 ms` with `beforeExit 0` and the holder in the libuv list as
//   `active unref` (CI 48390129123: `fs_event state/kestrel active unref`, a folder watcher on a deleted folder: engine/lib/watchdir.mjs);
// - the loop drains and a `beforeExit` handler starts it again (S3): any one sample can look empty, so every `beforeExit` is counted and
//   the first three and each hundredth are written with their time;
// - the loop ended and the exit joins a thread (a Worker blocked in a sync read; measured on node 26: one in Atomics.wait or a busy
//   loop is terminated, it holds nothing): the 'exit' handler appends the live Workers, synchronously.
// It changes nothing it reports on: it never reads process.stdin / stdout / stderr (node makes each stream, a PipeWrap, on its first
// read: S2's probe made the three it then listed); a stream that exists is known by its `fd` 0-2 among the handles.
// Every absolute path is cut to its last two parts (ci-suite's cmdHead rule): no home path or user name in a CI log.
import { liveWorkers } from './workers.mjs';   // first: it lists every Worker made after it
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { after } from 'node:test';

const out = process.env.NORN_HANG_PROBE, SAMPLES_S = [5, 60, 300], STDIO = ['stdin', 'stdout', 'stderr'];
let rowsAt = 0, elu0 = null, exits = 0;
const cut = s => String(s).replace(/(?<![\w.\\/:])(?:file:\/\/\/?)?(?:[A-Za-z]:)?[\\/][^\s"'()]*/g, p => p.replace(/^file:\/+/, '').split(/[\\/]+/).filter(Boolean).slice(-2).join('/'));
const say = s => { try { fs.appendFileSync(out, cut(s) + '\n'); } catch { /* a probe that cannot write must not fail the file */ } };
const since = () => rowsAt ? `${((performance.now() - rowsAt) / 1000).toFixed(1)} s` : 'before the rows ended';
const ep = e => e ? `${e.ip4 ?? e.ip6 ?? e.host ?? '?'}:${e.port}` : '?';   // the address, not a resolved host name (that may name the machine)
// one handle from process._getActiveHandles(), said as what it is; a stdio stream by its fd (node sets it on the three it makes), stdin
// with whether it reads (a reading stdin holds the loop, a paused one does not)
const handle = h => Number.isInteger(h.fd) && h.fd >= 0 && h.fd <= 2 && h._handle ? `${STDIO[h.fd]}${h.fd === 0 ? (h._handle.reading ? ' reading' : ' not reading') : ''}`
  : h.spawnargs ? `a child pid ${h.pid}: ${h.spawnargs.join(' ').slice(0, 160)}` : h.listening != null && h.address?.() ? `a listening server on ${typeof h.address() === 'string' ? h.address() : `${h.address().address}:${h.address().port}`}`
  : h.remotePort ? `a socket ${h.localAddress}:${h.localPort} -> ${h.remoteAddress}:${h.remotePort}` : h._idleTimeout != null ? `a timer of ${h._idleTimeout} ms` : `a ${h.constructor?.name ?? typeof h}`;
const uvName = x => `${x.type}${x.localEndpoint ? ` ${ep(x.localEndpoint)}` : ''}${x.remoteEndpoint ? ` -> ${ep(x.remoteEndpoint)}` : ''}${x.firesInMsFromNow != null ? ` in ${x.firesInMsFromNow} ms` : ''}${x.filename ? ` ${x.filename}` : ''}${x.fd != null ? ` fd ${x.fd}` : ''} ${x.is_active ? 'active' : 'inactive'} ${x.is_referenced ? 'ref' : 'unref'}`;
const sample = () => {
  const res = process.getActiveResourcesInfo(), hs = process._getActiveHandles(), w = liveWorkers(), t = since(), u = elu0 ? performance.eventLoopUtilization(elu0) : null;
  say(`${t} after the rows the loop was still held: resources [${res.join(', ')}]; handles: ${hs.map(handle).join('; ') || 'none'}; ${w.length ? w.join('; ') : 'no worker alive'}; beforeExit ${exits}; loop since the rows: ${u ? `idle ${Math.round(u.idle)} ms, active ${Math.round(u.active)} ms` : '?'}`);
  const r = process.report.getReport(), loop = (r.libuv ?? []).find(x => x.type === 'loop'), n = new Map();
  for (const x of (r.libuv ?? []).filter(x => x.type !== 'loop' && (x.is_active || x.is_referenced))) n.set(uvName(x), (n.get(uvName(x)) ?? 0) + 1);
  say(`${t} report: loop is_active ${loop?.is_active ?? '?'}; libuv handles: ${[...n].map(([k, c]) => c > 1 ? `${k} x${c}` : k).join('; ') || 'none'}; worker stacks: ${(r.workers ?? []).map(x => (x.javascriptStack?.stack ?? []).slice(0, 4).join(' < ')).join(' | ') || 'none'}`);
};
if (out) {
  after(() => { rowsAt = performance.now(); elu0 = performance.eventLoopUtilization(); for (const s of SAMPLES_S) setTimeout(sample, s * 1000).unref(); });
  process.on('beforeExit', () => { exits++; if (exits <= 3 || exits % 100 === 0) say(`beforeExit ${exits} at ${since()}`); });
  process.on('exit', () => { const w = liveWorkers(); say(`at the exit: ${w.length ? `${w.length} worker(s) alive, node joins each: ${w.join('; ')}` : 'no worker alive'}`); });
}
