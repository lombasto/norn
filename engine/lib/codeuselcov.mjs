// RM-a-92 code-use S9: an LCOV tracefile (cargo llvm-cov --lcov, coverage lcov, c8 --reporter=lcov) read into the hand-over line's
// `files` (docs/code-use.md, unit "line"), so a project Norn cannot count itself feeds its own use (`norn code use add`, codeusecli.mjs).
// Pure. Only SF, FN, FNDA and DA are read; everything else (TN, checksums, branches, totals) is dropped: the store keeps paths, function
// names and counts only. A file listed with no hit is kept, its functions at 0: it was measured and never ran.
import path from 'node:path';

const slash = s => s.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase() + ':');
const isAbs = s => s.startsWith('/') || /^[a-z]:\//.test(s);

/** an SF path -> relative to root with `/` | null (outside root, or root itself) */
function relOf(root, sf) {
  const R = slash(root).replace(/\/+$/, ''), q = slash(sf), a = path.posix.normalize(isAbs(q) ? q : `${R}/${q}`);
  const inside = process.platform === 'win32' ? a.toLowerCase().startsWith(R.toLowerCase() + '/') : a.startsWith(R + '/');
  return inside && a.length > R.length + 1 ? a.slice(R.length + 1) : null;
}

/** RM-a-95 S4: llvm-cov export names a crate's files by the folder it was built in, and a Norn part's cov variant is shared by every
 *  checkout with the same sources (rustbin.mjs binOf), so that folder may be another worktree's. The folder whose `<dir>/src/main.rs`
 *  the text names is the crate's: every SF under it is renamed `<to>/<rest>` (relative to the repo); the rest (the cargo registry,
 *  std) is left as it is, for parseLcov to leave out. No such main.rs: the text unchanged */
export function rebaseCrate(text, { dir, to }) {
  const sf = l => (l.startsWith('SF:') ? slash(l.slice(3).trim()) : null), tail = `/${dir}/src/main.rs`;
  const main = text.split('\n').map(sf).find(p => p?.endsWith(tail));
  if (!main) return text;
  const from = main.slice(0, -'src/main.rs'.length);
  return text.split('\n').map(l => { const p = sf(l); return p?.startsWith(from) ? `SF:${to}/${p.slice(from.length)}` : l; }).join('\n');
}

/** text: the tracefile; root: the repo root -> { files: { [path]: { f: [[name, line, count]], b: [[line, line, count]] } }, outside: [path], records (SF records read) } */
export function parseLcov(text, { root }) {
  const acc = new Map(), outside = new Set();   // path -> { fn: Map<name, [line, count]>, da: Map<line, count> }
  let cur = null, records = 0;
  const num = s => { const n = Number(s); return Number.isFinite(n) && n > 0 ? n : 0; };
  for (const raw of text.split('\n')) {
    const l = raw.trimEnd(), c = l.indexOf(':'), tag = c < 0 ? l : l.slice(0, c), v = l.slice(c + 1);
    if (tag === 'end_of_record') { cur = null; continue; }
    if (tag === 'SF') {
      records++;
      const p = relOf(root, v.trim());
      if (p === null) { outside.add(v.trim().replace(/\\/g, '/')); cur = null; continue; }
      if (!acc.has(p)) acc.set(p, { fn: new Map(), da: new Map() });
      cur = acc.get(p); continue;
    }
    if (!cur) continue;
    let m;
    if (tag === 'FN' && (m = /^(\d+)(?:,(\d+))?,(.+)$/.exec(v))) { const e = cur.fn.get(m[3]); if (e) e[0] = Number(m[1]); else cur.fn.set(m[3], [Number(m[1]), 0]); }
    else if (tag === 'FNDA' && (m = /^([^,]+),(.+)$/.exec(v))) { const e = cur.fn.get(m[2]); if (e) e[1] += num(m[1]); }   // a count for a function no FN named has no line: dropped (its lines still count through DA)
    else if (tag === 'DA' && (m = /^(\d+),([^,]+)/.exec(v))) { const n = Number(m[1]); if (n > 0) cur.da.set(n, (cur.da.get(n) || 0) + num(m[2])); }
  }
  const files = {};
  for (const [p, x] of acc) files[p] = {
    f: [...x.fn].map(([name, [line, n]]) => [name, line, n]).sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)),
    b: [...x.da].sort((a, b) => a[0] - b[0]).map(([line, n]) => [line, line, n]),
  };
  return { files, outside: [...outside], records };
}
