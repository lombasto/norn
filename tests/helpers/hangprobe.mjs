// inbox-hang S2 (CI 48208355532: inbox-live's own test process, with no child alive, sat to the 600 s cap after its rows): the process
// says what holds it, to the file ci-suite gives it per file in NORN_HANG_PROBE (unset: this does nothing). ci-suite reads it at the cap
// into the HANG line. Two cases, as one cannot see the other:
// - the loop is still held after the rows: an unref'd timer armed in the file's root `after` fires PROBE_MS later (never, if the process
//   ends first) and writes the ref'd resources, the handles with what they are, the live Workers, then from a node report the active
//   referenced libuv handles and each Worker's JavaScript stack (a report waits on every Worker: the cheap part is written first);
// - the loop ended and the exit joins a thread (a Worker blocked in a sync read; measured on node 26: one in Atomics.wait or a busy
//   loop is terminated, it holds nothing): the 'exit' handler appends the live Workers, synchronously.
// Every absolute path is cut to its last two parts (ci-suite's cmdHead rule): no home path or user name in a CI log.
import { liveWorkers } from './workers.mjs';   // first: it lists every Worker made after it
import fs from 'node:fs';
import { after } from 'node:test';

const out = process.env.NORN_HANG_PROBE, PROBE_MS = 5000;
const cut = s => String(s).replace(/(?<![\w.\\/:])(?:file:\/\/\/?)?(?:[A-Za-z]:)?[\\/][^\s"'()]*/g, p => p.replace(/^file:\/+/, '').split(/[\\/]+/).filter(Boolean).slice(-2).join('/'));
const say = s => { try { fs.appendFileSync(out, cut(s) + '\n'); } catch { /* a probe that cannot write must not fail the file */ } };
const ep = e => e ? `${e.ip4 ?? e.ip6 ?? e.host ?? '?'}:${e.port}` : '?';   // the address, not a resolved host name (that may name the machine)
// one handle from process._getActiveHandles(), said as what it is (the file's own stdio is not a holder)
const handle = h => h.spawnargs ? `a child pid ${h.pid}: ${h.spawnargs.join(' ').slice(0, 160)}` : h.listening != null && h.address?.() ? `a listening server on ${typeof h.address() === 'string' ? h.address() : `${h.address().address}:${h.address().port}`}`
  : h.remotePort ? `a socket ${h.localAddress}:${h.localPort} -> ${h.remoteAddress}:${h.remotePort}` : h._idleTimeout != null ? `a timer of ${h._idleTimeout} ms` : `a ${h.constructor?.name ?? typeof h}`;
const loopHeld = () => {
  const own = new Set([process.stdin, process.stdout, process.stderr]), w = liveWorkers();
  say(`${PROBE_MS / 1000} s after the rows the loop was still held: resources [${process.getActiveResourcesInfo().join(', ')}]; handles: ${process._getActiveHandles().filter(h => !own.has(h)).map(handle).join('; ') || 'none'}; ${w.length ? w.join('; ') : 'no worker alive'}`);
  const r = process.report.getReport(), uv = (r.libuv ?? []).filter(x => x.type !== 'loop' && x.is_active && x.is_referenced);
  say(`report: active referenced libuv handles: ${uv.map(x => `${x.type}${x.localEndpoint ? ` ${ep(x.localEndpoint)}` : ''}${x.remoteEndpoint ? ` -> ${ep(x.remoteEndpoint)}` : ''}${x.firesInMsFromNow != null ? ` in ${x.firesInMsFromNow} ms` : ''}${x.filename ? ` ${x.filename}` : ''}${x.fd != null ? ` fd ${x.fd}` : ''}`).join('; ') || 'none'}; worker stacks: ${(r.workers ?? []).map(x => (x.javascriptStack?.stack ?? []).slice(0, 4).join(' < ')).join(' | ') || 'none'}`);
};
if (out) {
  after(() => { setTimeout(loopHeld, PROBE_MS).unref(); });
  process.on('exit', () => { const w = liveWorkers(); say(`at the exit: ${w.length ? `${w.length} worker(s) alive, node joins each: ${w.join('; ')}` : 'no worker alive'}`); });
}
