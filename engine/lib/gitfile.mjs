// RM-a-92 code-use S8: a repo file's history and blame for the dashboard's code viewer (GET /api/source/history, /api/source/blame).
// git only through execFile with a time limit, never a sync call (a slow git must not stall the dashboard); answers are kept per repo,
// file and HEAD (HEAD read from .git by fs.promises, so a repeat at the same HEAD starts no git process); blame's key also holds a hash
// of the file's text, and blame runs on that same text (--contents -): an uncommitted edit never gets the old attribution.
// sourceFile is the viewer's guard (testtimes.repoFile's rules + /api/source's size and text checks) without its sync calls.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';

export const GITFILE = { max_commits: 200, max_bytes: 2 * 1024 * 1024, timeout_ms: 10000, cache: 50, renames: 5 };
/** how git is started: the program and the arguments before git's own (a test's fake git), and how many processes were started */
export const GITRUN = { cmd: 'git', pre: [], started: 0 };
const HEX40 = /^[0-9a-f]{40}$/;
/** a refusal with its HTTP status (the dashboard answers e.status with e.message) */
export class GitFileError extends Error { constructor(status, message) { super(message); this.status = status; } }

/** git in cwd -> stdout (a Buffer cut at o.cut bytes: { out, cut: true } when longer); over its time: 504; not a repository: 404; any other failure: 504 with git's reason */
function run(cwd, args, { input = null, cut = 0 } = {}) {
  GITRUN.started++;
  return new Promise((ok, no) => {
    const ch = execFile(GITRUN.cmd, [...GITRUN.pre, '-C', cwd, '-c', 'core.quotepath=false', ...args], { timeout: GITFILE.timeout_ms, windowsHide: true, encoding: 'buffer', maxBuffer: cut ? cut + 1 : 256 << 20 }, (e, out, er) => {
      if (e?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && cut) return ok({ out: out.subarray(0, cut), cut: true });
      if (e?.killed || e?.signal) return no(new GitFileError(504, `git ${args[0]} ran over its time limit of ${GITFILE.timeout_ms / 1000} s`));
      if (e) { const why = String(er || e.message).trim().split('\n')[0].slice(0, 300); return no(new GitFileError(/not a git repository/i.test(why) ? 404 : 504, `git ${args[0]} failed: ${why}`)); }
      ok({ out, cut: false });
    });
    if (input != null) ch.stdin.end(input); else ch.stdin?.end();
  });
}

// ---------- HEAD without git ----------
const readT = f => fs.promises.readFile(f, 'utf8').then(t => t.trim(), () => null);
/** the git folder above repo: { top (the work tree), dir (its git dir), common (the shared one: refs, packed-refs) } | null */
async function gitDirOf(repo) {
  for (let d = path.resolve(repo); ; d = path.dirname(d)) {
    const g = path.join(d, '.git'), st = await fs.promises.stat(g).catch(() => null);
    if (st?.isDirectory()) return { top: d, dir: g, common: g };
    if (st?.isFile()) { const m = /^gitdir:\s*(.+)$/m.exec(await readT(g) ?? ''); if (m) { const dir = path.resolve(d, m[1]), c = await readT(path.join(dir, 'commondir')); return { top: d, dir, common: c ? path.resolve(dir, c) : dir }; } }
    if (path.dirname(d) === d) return null;
  }
}
/** the commit HEAD names (a ref followed through loose refs and packed-refs) | null (an unborn branch) */
async function headOf(g) {
  let h = await readT(path.join(g.dir, 'HEAD'));
  for (let i = 0; h?.startsWith('ref:') && i < 5; i++) {
    const ref = h.slice(4).trim();
    h = await readT(path.join(g.dir, ref)) ?? await readT(path.join(g.common, ref));
    if (h == null) { const packed = await readT(path.join(g.common, 'packed-refs')) ?? ''; h = packed.split('\n').find(l => l.endsWith(' ' + ref))?.slice(0, 40) ?? null; }
  }
  return h && HEX40.test(h) ? h : null;
}

// ---------- the cache: the last GITFILE.cache answers, by repo, file, HEAD (and blame's text hash) ----------
const CACHE = new Map();
async function kept(key, make) {
  if (CACHE.has(key)) { const v = CACHE.get(key); CACHE.delete(key); CACHE.set(key, v); return v; }
  const v = await make();
  CACHE.set(key, v); while (CACHE.size > GITFILE.cache) CACHE.delete(CACHE.keys().next().value);
  return v;
}
/** repo -> { g, head, prefix (repo inside its work tree, with a slash) }; no git folder: 404 */
async function where(repo) {
  const g = await gitDirOf(repo); if (!g) throw new GitFileError(404, 'This project\'s folder is not a git repository');
  const rel = path.relative(g.top, path.resolve(repo)).split(path.sep).join('/');
  return { g, head: await headOf(g), prefix: rel ? rel + '/' : '' };
}
const fwd = f => String(f).split('\\').join('/');
const keyOf = (...a) => JSON.stringify(a);

// ---------- history ----------
/** a -z diff's tokens (--raw, then --numstat) -> [{ status, from, to, added, removed }] (paths as git gave them: top-relative) */
function diffsOf(t) {
  const out = [], by = new Map();
  for (let i = 0; i < t.length; i++) {
    if (t[i].startsWith(':')) { const status = t[i].split(' ').at(-1), two = /^[RC]/.test(status), d = { status, from: t[i + 1], to: t[two ? i + 2 : i + 1], added: null, removed: null };
      out.push(d); by.set(d.to, d); i += two ? 2 : 1; continue; }
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(t[i]); if (!m) continue;
    const to = m[3] || t[i + 2], d = by.get(to); if (!m[3]) i += 2;
    if (d) { d.added = m[1] === '-' ? null : +m[1]; d.removed = m[2] === '-' ? null : +m[2]; }
  }
  return out;
}
/** git's -z log of FORMAT with --raw --numstat -> [{ hash, short, date, author, subject, parents, d (the first diff | undefined: a merge) }] */
const FORMAT = '--format=%x1e%H%x1f%h%x1f%aI%x1f%an%x1f%s%x1f%P';
const recsOf = out => out.toString('utf8').split('\x1e').slice(1).map(rec => {
  const z = rec.indexOf('\0'), [hash, short, date, author, subject, parents] = (z < 0 ? rec : rec.slice(0, z)).split('\x1f');
  return { hash, short, date: new Date(date).toISOString(), author, subject, parents: parents ? parents.split(' ') : [], d: diffsOf(z < 0 ? [] : rec.slice(z + 1).replace(/^\n/, '').split('\0'))[0] };
});
/** the file's commits, newest first, following renames (Commit.path the file's name in that commit, repo-relative), and per commit the
 *  name it had before (from, for the commit's change). source-speed S1: not `git log --follow`, which walks every side of every merge
 *  (no history simplification: 4.5 s on a 4,200-commit repo of PR merges for a file of 3 commits, against 0.5 s for the plain path walk,
 *  as `git log -- file` lists it): a path walk, and only at the commit that added the path (its walk reached the start; not a root
 *  commit) one `git show` asks whether the add was a rename; one was: the walk goes on from that commit's parent under the name it had
 *  there (at most GITFILE.renames of them) */
async function commitsOf(repo, file) {
  const w = await where(repo), f = fwd(file);
  return kept(keyOf('log', path.resolve(repo), f, w.head), async () => {
    const strip = p => p.startsWith(w.prefix) ? p.slice(w.prefix.length) : p, all = [], max = GITFILE.max_commits + 1;
    let at = 'HEAD', name = w.prefix + f;   // where the walk goes on and the file's name there (top-relative): a rename moves both back
    for (let hop = 0; hop <= GITFILE.renames && all.length < max; hop++) {
      const n = max - all.length, { out } = await run(repo, ['log', '--no-merges', '-z', '--raw', '--numstat', `-n${n}`, FORMAT, at, '--', `:(top,literal)${name}`]);
      const rs = recsOf(out);
      for (const r of rs) all.push({ c: { hash: r.hash, short: r.short, date: r.date, author: r.author, subject: r.subject, added: r.d?.added ?? null, removed: r.d?.removed ?? null, path: strip(name) }, from: strip(name) });
      const last = rs.at(-1);
      if (rs.length === n || last?.d?.status !== 'A' || !last.parents.length) break;   // cut at max, or the path's start is no add with a parent: no rename
      const mv = diffsOf((await run(repo, ['show', '-z', '--raw', '--numstat', '-M', '--format=', '--diff-merges=first-parent', last.hash])).out.toString('utf8').replace(/^\n/, '').split('\0'))
        .find(d => /^R/.test(d.status) && d.to === name);
      if (!mv) break;
      Object.assign(all.at(-1), { from: strip(mv.from) }); Object.assign(all.at(-1).c, { added: mv.added, removed: mv.removed });
      at = `${last.hash}^`; name = mv.from;
    }
    return { head: w.head, list: all.slice(0, GITFILE.max_commits), truncated: all.length > GITFILE.max_commits };
  });
}
export async function fileHistory(repo, file) {
  const h = await commitsOf(repo, file);
  return { head: h.head, commits: h.list.map(x => x.c), truncated: h.truncated };
}

/** one commit's unified change to the file (a rename: both names), cut at GITFILE.max_bytes; not 40 hex: 400; not in the file's history: 404 */
export async function fileCommit(repo, file, hash) {
  const hx = String(hash ?? '').toLowerCase();
  if (!HEX40.test(hx)) throw new GitFileError(400, 'A commit is 40 hex digits');
  const h = await commitsOf(repo, file), x = h.list.find(e => e.c.hash === hx);
  if (!x) throw new GitFileError(404, `Commit ${hx.slice(0, 7)} did not change ${fwd(file)}`);
  return kept(keyOf('show', path.resolve(repo), fwd(file), h.head, hx), async () => {
    const paths = [...new Set([x.from, x.c.path])];
    const r = await run(repo, ['show', '--format=', '--no-color', '--no-ext-diff', '-M', '--diff-merges=first-parent', hx, '--', ...paths], { cut: GITFILE.max_bytes });
    return { commit: x.c, diff: r.out.toString('utf8'), truncated: r.cut };
  });
}

// ---------- blame ----------
/** the file's lines grouped by the commit that last changed them (consecutive lines of one commit: one group), of its current text */
export async function fileBlame(repo, file) {
  const w = await where(repo), { file: f, text } = await sourceFile(repo, file);
  const sum = createHash('sha1').update(text).digest('hex');
  return kept(keyOf('blame', path.resolve(repo), f, w.head, sum), async () => {
    const { out } = await run(repo, ['blame', '--porcelain', '--contents', '-', '--', f], { input: text });
    const info = new Map(), groups = [];
    let cur = null, lines = 0;
    for (const l of out.toString('utf8').split('\n')) {
      const hd = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l);
      if (hd) { cur = hd[1]; if (!info.has(cur)) info.set(cur, {}); const n = +hd[2], g = groups.at(-1); lines = Math.max(lines, n);
        if (g && g.hash === cur && g.to === n - 1) g.to = n; else groups.push({ from: n, to: n, hash: cur }); continue; }
      if (!cur || l.startsWith('\t')) continue;
      const sp = l.indexOf(' '), k = sp < 0 ? l : l.slice(0, sp), v = sp < 0 ? '' : l.slice(sp + 1), i = info.get(cur);
      if (k === 'author') i.author = v; else if (k === 'author-time') i.date = new Date(+v * 1000).toISOString(); else if (k === 'summary') i.subject = v;
    }
    return { head: w.head, lines, groups: groups.map(g => { const i = info.get(g.hash); return { ...g, short: g.hash.slice(0, 7), author: i.author ?? '', date: i.date ?? null, subject: i.subject ?? '' }; }) };
  });
}

// ---------- the guard ----------
/** a repo file for the viewer: repo-relative, inside the repo (no absolute path, no .. or link out, nothing under .git) -> 403; over 2 MB
 *  -> 413; not text -> 415; else { real, file (forward slashes), text } - testtimes.repoFile's rules with fs.promises */
export async function sourceFile(repo, rel) {
  const r = fwd(rel ?? ''), no = () => new GitFileError(403, 'Only a file inside the project repository opens here');
  if (!r || r.includes('\0') || path.isAbsolute(r) || /^[a-z]:/i.test(r) || /^[\\/]/.test(r)) throw no();
  let root, real;
  try { root = await fs.promises.realpath(path.resolve(repo)); real = await fs.promises.realpath(path.resolve(root, r)); } catch { throw no(); }
  const back = path.relative(root, real);
  if (!back || back.startsWith('..') || path.isAbsolute(back) || back.split(/[\\/]/).includes('.git')) throw no();
  const st = await fs.promises.stat(real);
  if (!st.isFile()) throw no();
  if (st.size > GITFILE.max_bytes) throw new GitFileError(413, 'File larger than 2 MB');
  const text = await fs.promises.readFile(real, 'utf8');
  if (text.includes('\0')) throw new GitFileError(415, 'Not a text file');
  return { real, file: r, text };
}
