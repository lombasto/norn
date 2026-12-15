// cron fallback (D13, Linux without a systemd user manager): one crontab line tagged "# norn:<name>"; foreign lines are kept.
import { jobArgv, realIo, ownerOf } from './common.mjs';

const sh = s => (/^[\w@%+=:,./-]+$/.test(s) ? String(s) : "'" + String(s).split("'").join("'\\''") + "'");
export function line(o) {
  const n = o.interval_min;
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`cron interval must be a positive whole number of minutes (got ${n})`);
  // Steps reset at the hour/day. For other cadences test the Unix minute before starting Node; cron treats unescaped % as stdin.
  const when = n < 60 && 60 % n === 0 ? `*/${n} * * * *` : n < 1440 && n % 60 === 0 && 1440 % n === 0 ? `0 */${n / 60} * * *`
    : `* * * * * [ "$(expr "$(date +\\%s)" / 60 \\% ${n})" = 0 ] &&`;
  return `${when} cd ${sh(o.meta)} && ${jobArgv(o).map(sh).join(' ')} >/dev/null 2>&1 # norn:${o.name}`;
}
const ours = (l, n) => { const t = l.trimEnd(); return t.endsWith(` # norn:${n}`); };
const removal = () => ({ files: [], install: [], remove: [['crontab', '-l'], ['crontab', '-']] });
export function plan(o) {
  if (o.interval_min === 0) return removal();
  return { ...removal(), files: [{ path: 'crontab', content: line(o) + '\n' }], install: [['crontab', '-l'], ['crontab', '-']] };
}
// `crontab -` replaces the entire table. Exit 1 alone can also mean permission denied.
function readTab(io) {
  const r = io.run('crontab', ['-l']), err = String(r.stderr || '').trim();
  if (!r.error && !r.signal) {
    if (r.status === 0 && typeof r.stdout === 'string') return r.stdout;
    if (r.status === 1 && !r.stdout && /^(?:crontab: )?no crontab for \S+$/.test(err)) return '';
  }
  throw new Error(`crontab -l failed: ${r.error?.message || err || r.signal || `exit ${r.status}`}; crontab not changed`);
}
function edit(o, io, p) {
  const cur = readTab(io), keep = cur.split(/(?<=\n)/).filter(l => !ours(l, o.name)).join('');
  const add = p.files[0]?.content;
  if (!add && keep === cur) return null;
  const next = add ? keep + (keep && !keep.endsWith('\n') ? '\n' : '') + add : keep;
  const r = io.run('crontab', ['-'], next);
  if (r.status !== 0) throw new Error(`crontab - -> exit ${r.status}: ${String(r.stderr || '').trim()}`);
  return p;
}
function installed(o, io = realIo) {
  const cur = io.run('crontab', ['-l']);
  return cur.status === 0 && String(cur.stdout || '').split('\n').some(l => ours(l, o.name));
}
// OOTB F-4: the install dir this name's line runs (its `cd <dir> &&`), or null
function owner(o, io = realIo) {
  const cur = io.run('crontab', ['-l']);
  return cur.status === 0 ? ownerOf(String(cur.stdout || '').split('\n').find(l => ours(l, o.name)) || '') : null;
}
export default { plan, installed, owner, install: (o, io = realIo) => edit(o, io, plan(o)), remove: (o, io = realIo) => edit(o, io, removal()) };
