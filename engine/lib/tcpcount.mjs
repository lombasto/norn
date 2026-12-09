// CI 48411212189: a Windows shard went red on `net::ERR_NO_BUFFER_SPACE` (WSAENOBUFS on a connect to 127.0.0.1: the machine out of
// ports or socket buffers) and its log held no machine-wide socket count. On Windows each ci-suite pulse also runs `netstat -anoq -p tcp`
// and prints one `ci-suite: tcp` line from these functions. netstat's lines are `TCP <local> <foreign> <STATE> <pid>` after two header
// lines; a TIME_WAIT line carries pid 0, so the pile that uses up the 16,384 dynamic ports belongs to no process and is named by its port.
// Windows only: no sighting on Linux or macOS, so ci-suite runs no count there.

const portOf = a => Number(String(a).slice(String(a).lastIndexOf(':') + 1));
const byCount = (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
/** netstat -anoq text -> { total, states: [[state, n]] largest first, top: { pid, n } | null (no pid but 0), wait: { port, n, pid (listener) | null } | null } | null (no TCP line) */
export function tcpCount(text) {
  const rows = String(text || '').split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(m => m.length === 5 && m[0] === 'TCP' && /^\d+$/.test(m[4]));
  if (!rows.length) return null;
  const states = {}, pids = {}, waits = {}, listen = {};
  for (const [, loc, far, st, p] of rows) {
    states[st] = (states[st] ?? 0) + 1;
    if (p !== '0') pids[p] = (pids[p] ?? 0) + 1;
    if (st === 'LISTENING') listen[portOf(loc)] ??= Number(p);
    if (st === 'TIME_WAIT') for (const port of new Set([portOf(loc), portOf(far)])) waits[port] = (waits[port] ?? 0) + 1;
  }
  const top = Object.entries(pids).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0], w = Object.entries(waits).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return { total: rows.length, states: Object.entries(states).sort(byCount), top: top ? { pid: Number(top[0]), n: top[1] } : null,
    wait: w && w[1] >= 2 ? { port: Number(w[0]), n: w[1], pid: listen[w[0]] ?? null } : null };
}
/** (pid, process rows [{ pid, ppid, name }], runners [[file, runner pid]]) -> { name, file | null } | null (the pid not listed): its image and the running file whose `node --test` tree holds it */
export function holder(pid, procs, runners) {
  const by = new Map(procs.map(p => [p.pid, p])), me = by.get(pid), files = new Map([...runners].map(([f, p]) => [p, f]));
  if (!me) return null;
  for (let p = me, seen = new Set(); p && !seen.has(p.pid) && seen.size < 64; seen.add(p.pid), p = by.get(p.ppid)) if (files.has(p.pid)) return { name: me.name, file: files.get(p.pid) };
  return { name: me.name, file: null };
}
/** { t0, now, count: tcpCount result | null, who: pid -> holder result | null } -> one line: image names and repo-relative test files only, never a command line */
export function tcpLine({ t0, now, count, who }) {
  const head = `ci-suite: tcp ${((now - t0) / 60000).toFixed(1)} min: `;
  if (!count) return head + 'not listed';
  const named = (pid, n) => { const h = who(pid); return `pid ${pid}${h?.name ? ` ${h.name}` : ''}${n != null ? ` ${n}` : ''}${h?.file ? ` (${h.file})` : ''}`; };
  return head + `${count.total} (${count.states.map(([s, n]) => `${s} ${n}`).join(', ')})${count.top ? `; most: ${named(count.top.pid, count.top.n)}` : ''}`
    + (count.wait ? `; TIME_WAIT most on port ${count.wait.port}: ${count.wait.n}, ${count.wait.pid != null ? `listener ${named(count.wait.pid)}` : 'no listener'}` : '');
}
