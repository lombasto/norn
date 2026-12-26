// META-SLOP-A (DIR-27; SPEC 9.3.3 classes; REVIEW-FABLE L1 / L2): lines of code by git alone - non-blank lines of text files
// (git grep -I -c), no new tool. Classes code / tests / docs / config; generated, vendored and fixtures are counted apart and
// never in the totals. Per area (folder depth 2) and per language; one point per day along main's first-parent line; churn per
// landing (git diff --numstat from its first parent) and the "big landing" flag (over BIG_LANDING changed code lines).
import { gitRun, blobs } from './check.mjs';
import { CLASSES, APART, classOf } from './classes.mjs';
import { testRegions } from './lang/rs.mjs';
import { localDay, localMidnight } from '../clock.mjs';

export const BIG_LANDING = 1500;
const LANG = { mjs: 'JavaScript', js: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', py: 'Python', rs: 'Rust', md: 'Markdown', json: 'JSON', html: 'HTML',
  css: 'CSS', ps1: 'PowerShell', cs: 'C#', sh: 'Shell', toml: 'TOML', yml: 'YAML', yaml: 'YAML', txt: 'Text', wgsl: 'WGSL' };
export const langOf = f => { const m = /\.([^./]+)$/.exec(f); return m ? LANG[m[1].toLowerCase()] || m[1].toLowerCase() : '(none)'; };
export const areaOf = f => { const d = f.split('/').slice(0, -1); return d.length ? d.slice(0, 2).join('/') : '.'; };
const add = (o, k, n) => { o[k] = (o[k] || 0) + n; };

/** non-blank line counts of every text file at a revision: [[path, n]] (one git grep) */
export function countAt(repo, rev) {
  const out = gitRun(repo, ['grep', '-I', '-c', '-v', '-e', '^[[:space:]]*$', rev, '--'], { ok: [0, 1] });
  return out.split('\n').filter(Boolean).map(l => { const m = /^[^:]+:(.+):(\d+)$/.exec(l); return [m[1], Number(m[2])]; });
}
/** S3: the non-blank #[cfg(test)] lines of each Rust file at a revision -> Map(path -> n; Infinity: a `#[cfg(test)] mod x;` file, all tests) */
function rustTests(repo, rev) {
  const files = gitRun(repo, ['grep', '-l', '-F', '-e', '#[cfg(test)]', rev, '--', '*.rs'], { ok: [0, 1] }).split('\n').filter(Boolean).map(l => l.slice(rev.length + 1)), out = new Map();
  if (!files.length) return out;
  const tree = new Set(gitRun(repo, ['ls-tree', '-r', '--name-only', rev]).split('\n')), at = { has: f => tree.has(f) };
  blobs(repo, files.map(f => `${rev}:./${f}`)).forEach((text, k) => {
    const { lines, mods } = testRegions(files[k], text || '', at), all = (text || '').split('\n');
    out.set(files[k], [...lines].filter(l => /\S/.test(all[l - 1] || '')).length);
    for (const m of mods) out.set(m, Infinity);
  });
  return out;
}
/** one snapshot: { totals, apart, areas: { area: { class: n } }, languages: { lang: { class: n } } } */
export function snapshot(repo, rev) {
  const s = { totals: Object.fromEntries(CLASSES.map(c => [c, 0])), apart: Object.fromEntries(APART.map(c => [c, 0])), areas: {}, languages: {} }, rt = rustTests(repo, rev);
  const put = (f, c, n) => { s.totals[c] += n; add(s.areas[areaOf(f)] ||= {}, c, n); add(s.languages[langOf(f)] ||= {}, c, n); };
  for (const [f, n] of countAt(repo, rev)) {
    const c = classOf(f), t = c === 'code' ? Math.min(n, rt.get(f) || 0) : 0;
    if (APART.includes(c)) { s.apart[c] += n; continue; }
    if (n - t) put(f, c, n - t);
    if (t) put(f, 'tests', t);
  }
  return s;
}
/** main's ref: the remote's first (fresher), else the local branch */
export function mainRef(repo, { main = 'main', remote = 'origin' } = {}) {
  for (const ref of [`refs/remotes/${remote}/${main}`, `refs/heads/${main}`]) if (gitRun(repo, ['rev-parse', '--verify', '--quiet', ref], { ok: [0, 1] }).trim()) return ref;
  throw new Error(`no ${main} branch (local or ${remote}/${main}) in ${repo}`);
}

/** churn of each first-parent commit since a day: [{ sha, day, subject, added: { class: n }, deleted, code_changed, big }].
 * repo = a folder below the top (a monorepo project's subdir): only the changes inside it count, paths relative to it, and a commit
 * that changes nothing there is another project's landing (left out). */
export function landings(repo, ref, since) {
  const below = gitRun(repo, ['rev-parse', '--show-prefix']).trim() !== '';
  // ONE git log for every landing: each commit is \x01<header>\0\n<numstat>\0<numstat>\0...,
  // a merge diffed against its first parent, the root commit against the empty tree (log.showRoot)
  const log = gitRun(repo, ['-c', 'log.showRoot=true', 'log', '--first-parent', '--diff-merges=first-parent', '--numstat', '-z', '--no-renames', '--relative', '--format=%x01%H%x09%cI%x09%s', `--since=${new Date(localMidnight(`${since} 00:00`)).toISOString()}`, ref]).split('\x01').filter(Boolean);
  return log.map(chunk => {
    const cut = chunk.indexOf('\0'), [sha, at, subject] = (cut < 0 ? chunk : chunk.slice(0, cut)).split('\t');
    const added = {}, deleted = {};
    const ns = cut < 0 ? [] : chunk.slice(cut + 1).replace(/^\n/, '').split('\0').filter(Boolean);
    if (below && !ns.length) return null;
    for (const x of ns) {
      const [a, d, f] = x.split('\t');
      if (a === '-') continue;   // binary
      const c = classOf(f);
      add(added, c, Number(a)); add(deleted, c, Number(d));
    }
    const code_changed = (added.code || 0) + (deleted.code || 0);
    return { sha, day: localDay(at), subject, added, deleted, code_changed, big: code_changed > BIG_LANDING };
  }).filter(Boolean);
}

/** the code main gained in the last 7 calendar days, today and the six before (growth.mjs): { tip, day, since, net, landings: [{ sha, day, subject, net }] }, newest first */
export function weekGrowth(repo, { main, remote, now = Date.now() } = {}) {
  const ref = mainRef(repo, { main, remote }), since = localDay(localMidnight(now, -6)), tip = gitRun(repo, ['rev-parse', ref]).trim();
  const ls = landings(repo, tip, since).map(l => ({ sha: l.sha, day: l.day, subject: l.subject, net: (l.added.code || 0) - (l.deleted.code || 0) }));
  return { tip, day: localDay(now), since, net: ls.reduce((n, l) => n + l.net, 0), landings: ls };
}

/**
 * repo = the repo's top level, or a monorepo project's folder in it: git grep then counts only that folder (paths relative to it)
 * and the landings only its changes.
 * locReport(repo, { since (YYYY-MM-DD; default the first commit's day), until (default today), ref (default main) }) ->
 * { ref, head, ...snapshot(head), series: [{ day, sha, totals, areas }], landings }
 */
export function locReport(repo, { since = null, until = null, ref = null } = {}) {
  ref ||= mainRef(repo);
  const log = gitRun(repo, ['log', '--first-parent', '--format=%H %cI', ref]).split('\n').filter(Boolean).map(l => { const [sha, at] = l.split(' '); return { sha, t: Date.parse(at) }; });
  const first = localDay(log[log.length - 1].t), last = until || localDay(Date.now());
  since ||= first;
  const series = [], snaps = new Map();
  for (let d = since, end; d <= last; d = localDay(end)) {
    end = localMidnight(`${d} 00:00`, 1);
    const at = log.find(c => c.t < end);   // the last commit of the day (newest first)
    if (!at) continue;
    if (!snaps.has(at.sha)) snaps.set(at.sha, snapshot(repo, at.sha));
    const s = snaps.get(at.sha);
    series.push({ day: d, sha: at.sha, totals: s.totals, areas: s.areas });
  }
  const head = log[0].sha;
  return { ref, head, ...(snaps.get(head) || snapshot(repo, head)), series, landings: landings(repo, ref, since) };
}

/** what every "7 d" of the daily report compares with: the series' point nearest to seven days before now. A past day's point is taken at that day's END, so in a day's first
 *  minutes it is the eighth day back, late in it the seventh; a younger repo: its first day; null: no day before today */
export function weekAgo(series, now) {
  const off = p => Math.abs(localMidnight(`${p.day} 00:00`, 1) - (now - 7 * 864e5)), past = series.filter(p => p.day < localDay(now));
  return past.reduce((a, p) => (off(p) < off(a) ? p : a), past[0]) ?? null;
}
export const againstWords = then => (then ? `the change is against the end of ${then.day}` : 'nothing earlier to compare with');

export const num = n => n.toLocaleString('en-US');
/** "+1,204 (+6.0 %)": the absolute change always beside the percentage */
export const delta = (now, then) => `${now - then >= 0 ? '+' : ''}${num(now - then)}${then ? ` (${now - then >= 0 ? '+' : ''}${(100 * (now - then) / then).toFixed(1)} %)` : ''}`;
export function formatLoc(r) {
  const L = [`lines of code (non-blank, git) at ${r.ref} ${r.head.slice(0, 7)}: ${CLASSES.map(c => `${c} ${num(r.totals[c])}`).join(', ')}; apart: ${APART.map(c => `${c} ${num(r.apart[c])}`).join(', ')}`];
  L.push('', 'area                      ' + CLASSES.map(c => c.padStart(8)).join(''));
  for (const [a, v] of Object.entries(r.areas).sort((x, y) => (y[1].code || 0) - (x[1].code || 0))) L.push(a.padEnd(26) + CLASSES.map(c => num(v[c] || 0).padStart(8)).join(''));
  L.push('', 'language                  ' + CLASSES.map(c => c.padStart(8)).join(''));
  for (const [a, v] of Object.entries(r.languages).sort((x, y) => (y[1].code || 0) - (x[1].code || 0))) L.push(a.padEnd(26) + CLASSES.map(c => num(v[c] || 0).padStart(8)).join(''));
  L.push('', 'day         code    tests');
  for (const p of r.series) L.push(`${p.day} ${num(p.totals.code).padStart(7)} ${num(p.totals.tests).padStart(8)}`);
  const big = r.landings.filter(l => l.big);
  L.push('', `landings since ${r.series[0]?.day ?? '-'}: ${r.landings.length}; big (> ${num(BIG_LANDING)} changed code lines): ${big.length}`);
  for (const l of big) L.push(`  ${l.day} ${l.sha.slice(0, 7)} +${num(l.added.code || 0)} -${num(l.deleted.code || 0)} ${l.subject.slice(0, 80)}`);
  return L.join('\n');
}
