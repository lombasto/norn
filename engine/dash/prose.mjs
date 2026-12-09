// Norn prose (RM-30 S1): ONE renderer for the text Norn and its agents write (question bodies, options and their costs, answers, card
// reasons), so a body reads as structure, not a jumble. Built on the Docs tab's markdown stack (docs.mjs: the vendored, pinned marked
// + its safe renderer; the browser adds DOMPurify through ctx.sanitize) - no second markdown stack. Pure, no DOM: the same module runs
// in the browser (/prose.mjs) and in node --test.
//
// API (small on purpose: RM-30 S2, RM-27 and RM-28 render through it):
//   renderProse(text, ctx?) -> safe HTML, one <div class="prose"> (one <span> with ctx.inline). text = plain text or markdown; \r\n is normalised and a single line
//     break is kept. ctx (every key optional):
//       project   the project the text belongs to (chips carry it: data-project)
//       lanes     [lane name]: bare known lane names become lane chips (a plain-word name only right after "lane")
//       homes     [home name]: "b/ci-fix" (a known home / a known lane) is that home's lane chip; "home b" an agent mark
//       repo      'owner/name' on GitHub: PR #n, commit shas and CI-n (an Actions run) link there
//       sanitize  html -> html (the browser's DOMPurify), run last
//       clamp     true: long text shows a 3-line preview + "more" on the phone; key = a stable id so "more" survives a re-render
//       inline    true: one <span class="prose pinline"> for text inside a line (a reason after a chip, in a <p> or <li>): inline
//                 markdown only (no lists or paragraphs; a line break is a <br>), never clamped
//   idChip(id, ctx, { label, title, cls }?) -> the id chip every page draws beside a text (readable-text S6: no page builds the anchor)
//   pageProse(ctx, project?) -> a page's keys for a project's texts (ctx.prose[project], GET /api/prose); proseLine(text, keys) -> renderProse inline
//   pathsIn(text) -> [path as written, its :line cut off]: the file paths renderProse shows as path chips (what the page asks POST /api/prose/resolve about)
//   pathOpen(path, { code } | { doc }, project), alarmOpen(GRD id, run, project, label) -> the button a resolved chip becomes (readable-text
//     S2: a chip no key opens names itself, .ppath[data-path] / .r-grd[data-grd]; the page asks POST /api/prose/resolve once and swaps it in)
// What it marks, never inside code, links or paths: RUN- Q- DEC- DIR- DLV- RM- WVR- MAIL- GRD- ids, L:lane and L:home/lane as chips
// (data-rid / data-dlv: the page opens each where it lives; a MAIL opens on Records (open-mail); WVR / GRD are titled with their command, a GRD opens its run once resolved), "Q-b-1..5" / "GRD-b-1/2" as
// two chips, CI-n; DONE STOPPED HANDOFF KILLED LOST right after a run chip as its outcome chip; role:x@home and "home b" as a quiet mark
// that opens nothing (DEC-b-346); PR #n; a commit sha next to a git word (main, head, red too) or alone in backticks; file paths
// (absolute Windows / POSIX, relative with a separator and an extension, a bare name with a known extension), a :line or :from-to kept
// in the chip as data-line: the tail shown, the full path in the title and a copy button; measurements (a number with a unit), "a -> b"
// pairs, ranges "0.6-1.9 s", "4 > 3" as one comparison, n^2 as a superscript, >= <= != ~ x as ≥ ≤ ≠ ≈ ×, !== === as written in
// monospace; $...$ formulas monospace with the same symbols and powers (no TeX engine: the records hold no TeX, readable-text PLAN).
// A block text (not ctx.inline) is drawn broken where its writer broke it (readable-text S3): a paragraph's top-level points (1) (2) /
// 1) 2) / (a) (b) as its lead and a list, a paragraph over 400 characters with 3+ top-level "; " clauses one clause to a line, a
// capitalised label of at most three words and a colon at a line's or sentence's start bold. Markers, semicolons and words all stay.
import { Marked } from './vendor/marked.esm.js';
import { safeRenderer, esc } from './docs.mjs';
import { splitClauses, splitPoints } from './ledger.mjs';   // the one splitter of a record's text (the Ledger and Records split with it too)
import { NID } from '../lib/nid.mjs';
import { icon } from './icons.mjs';   // cw-looks B5 (LOOK icon list): the path chip's copy button   // the browser gets it at /lib/nid.mjs (server.mjs)

const MAX_PROSE = 200000;      // text above this many characters is shown as plain escaped text
const CLAMP_CHARS = 280, CLAMP_LINES = 3;

// ---- placeholders: code-span paths / shas, paths and $math$ are cut out before marked (it would eat a backslash or an underscore)
// and put back after; a placeholder is private-use characters only (no digit, no word character), so no later pattern touches it
const P0 = '\uE000', P1 = '\uE001', PBASE = 0xE100, PMAX = 0x17FF;
const PH_RE = /\uE000([\uE100-\uF8FF])\uE001/g;
const STRIP_PH = /[\uE000-\uF8FF]/g;   // the whole private-use range: no text can forge a placeholder

// ---- file paths
const SEG = String.raw`(?:[^\s\\/:*?"<>|()\[\]{}'\x60,;\uE000\uE001]|(?<=-)>)+`;   // "->" may sit inside a POSIX / relative name
const BARE_EXT = 'md|mjs|cjs|js|ts|tsx|jsx|json|jsonl|py|ipynb|txt|html|css|yml|yaml|toml|sh|ps1|cs|log|csv|xml|pdf|png|svg|ini|cfg';
const LINE = String.raw`(?::\d+(?:-\d+)?)?`;   // ui.mjs:40, ui.mjs:40-44: the line rides in the chip (data-line), not in the path
const PATH_SRC = [
  String.raw`(?<![\w.\\/-])[A-Za-z]:[\\/](?:${SEG}[\\/])*(?:${SEG}[\\/]?)?${LINE}`,                        // C:\x\y.md, C:/x/y/
  String.raw`(?<![\w.:\\/~-])(?:~\/|\/(?=${SEG}\/))(?:${SEG}\/)*${SEG}\/?${LINE}`,                          // /a/b, ~/x (a lone /x is not a path)
  String.raw`(?<![\w.:\\/@-])(?:\.{1,2}[\\/])?(?:${SEG}[\\/])+${SEG}\.[A-Za-z0-9]{1,8}(?![\w\\/])${LINE}`,  // engine/dash/ui.mjs, .\x\y.ps1
  String.raw`(?<![\w.:\\/@-])[A-Za-z_][\w.-]*\.(?:${BARE_EXT})(?![\w\\/-]|\.\d)${LINE}`,                    // CHECKIN.md; not the rule id K21.js.0
].join('|');
const pathRe = () => new RegExp(PATH_SRC, 'g');
const WHOLE_PATH = new RegExp(`^(?:${PATH_SRC})$`);
const SHA_ONLY = /^(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}$/;
const trimTail = p => { const m = p.match(/[.:]+$/); return m ? [p.slice(0, -m[0].length), m[0]] : [p, '']; };
const splitLine = p => { const m = p.match(/:(\d+(?:-\d+)?)$/); return m ? [p.slice(0, m.index), m[1]] : [p, null]; };   // [path, line]

/** the file paths renderProse shows as path chips, as written (outside fenced code; a code span counts when it is one whole path) */
export function pathsIn(text) {
  const out = new Set();
  walk(clean(text), {
    code: inner => { const t = inner.trim(); if (WHOLE_PATH.test(t)) out.add(splitLine(t)[0]); },
    text: s => { for (const m of s.matchAll(pathRe())) { const [p] = trimTail(m[0]); if (p) out.add(splitLine(p)[0]); } },
  });
  return [...out];
}
const clean = t => String(t ?? '').replace(/\r\n?/g, '\n').replace(STRIP_PH, '');

// the text outside fenced code blocks, split into code spans (cb.code(inner, raw)) and the rest (cb.text(s)); returns the joined results
function walk(src, cb) {
  const out = []; let fence = null, plain = [];
  const flush = () => { if (plain.length) { out.push(spans(plain.join('\n'), cb)); plain = []; } };
  for (const line of src.split('\n')) {
    const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) { out.push(line); if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.trim().slice(f[1].length).trim()) fence = null; continue; }
    if (f) { flush(); fence = f[1]; out.push(line); continue; }
    if (!line.trim()) { flush(); out.push(line); continue; }   // a blank line ends a code span's reach (markdown: one paragraph)
    plain.push(line);
  }
  flush();
  return out.join('\n');
}
function spans(s, cb) {
  let out = '', i = 0;
  while (i < s.length) {
    const bt = s.indexOf('`', i);
    out += cb.text(bt < 0 ? s.slice(i) : s.slice(i, bt)) ?? '';
    if (bt < 0) break;
    let n = 1; while (s[bt + n] === '`') n++;
    const run = '`'.repeat(n);
    let close = bt + n;
    for (;;) { close = s.indexOf(run, close); if (close < 0 || s[close + n] !== '`') break; while (s[close] === '`') close++; }
    if (close < 0) { out += run; i = bt + n; continue; }
    const raw = s.slice(bt, close + n);
    out += cb.code(s.slice(bt + n, close), raw) ?? raw;
    i = close + n;
  }
  return out;
}

// ---- chips
const RID_PAGE = new Set(['RUN', 'Q', 'DEC', 'DIR', 'RM', 'L']);   // the page opens these where they live (index.html data-rid)
const pj = ctx => ctx.project ? ` data-project="${esc(ctx.project)}"` : '';
/** an id as the dashboard's chip (readable-text S6: every page draws its chips here, none builds the anchor): RUN Q DEC DIR RM L: jump
 *  where they live (data-rid), DLV opens its drawer, MAIL Records with Mail on, WVR / GRD are titled with their command; label / title / an extra class optional */
export function idChip(id, ctx = {}, { label = id, title = null, cls: more = '' } = {}) {
  const k = id.split(/[-:]/)[0], cls = `rid r-${k.toLowerCase()}${more ? ' ' + more : ''}`;
  if (RID_PAGE.has(k)) return `<a class="${cls}" href="#" data-rid="${esc(id)}"${pj(ctx)}${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</a>`;
  if (k === 'DLV') return `<a class="${cls}" href="#" data-dlv="${esc(id)}"${pj(ctx)}>${esc(label)}</a>`;
  // readable-text S8, X2d: a mail opens on Records with Mail on, which loads on demand - an act (pages/ledger-acts.mjs open-mail), not the jump
  if (k === 'MAIL') return `<button type="button" class="${cls}" data-act="open-mail" data-mail="${esc(id)}"${pj(ctx)} title="${esc(`${id}: open it in Records`)}">${esc(label)}</button>`;
  // WVR: no page opens it; a GRD names itself for the page to ask which run raised it (alarmOpen)
  return `<span class="${cls}"${k === 'GRD' ? ` data-grd="${esc(id)}"${pj(ctx)}` : ''} title="${esc(`norn rec show ${id}`)}">${esc(label)}</span>`;
}
const OUTCOME = 'DONE|STOPPED|HANDOFF|KILLED|LOST';   // a run's outcome words: the chip classes of base.css (.chip.done ...)
const gh = (ctx, tail) => /^[\w.-]+\/[\w.-]+$/.test(ctx.repo || '') ? `https://github.com/${ctx.repo}/${tail}` : null;
const ext = (href, cls, label, title) => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</a>`;
function prChip(n, label, ctx) { const u = gh(ctx, `pull/${n}`); return u ? ext(u, 'rid r-pr', label, null) : `<span class="rid r-pr">${esc(label)}</span>`; }
function shaChip(sha, ctx) { const u = gh(ctx, `commit/${sha}`); return u ? ext(u, 'rid r-sha', sha.slice(0, 7), sha) : `<span class="rid r-sha" title="${esc(sha)}">${esc(sha.slice(0, 7))}</span>`; }
/** the meaningful tail of a path: its last two parts (a short path whole) */
export function shortPath(p) {
  const parts = String(p).split(/[\\/]+/).filter(Boolean);
  return parts.length <= 2 ? String(p) : `…/${parts.slice(-2).join('/')}`;
}
// readable-text R2: a path broke at its "-" and its copy icon wrapped alone; each "/" part is one box (base.css .ps), so it breaks only
// after a "/" (inside a part only when that part is wider than the line). Chrome takes a break's white-space from the element that ends
// before it: the parts before the last wrap (.pw), the chip (.pp nowrap) ends on the last part, so nothing breaks between it and the icon.
// R3b: a part of 3 characters or fewer ("…/", "a/", "x.c") rides with its neighbour - a stub alone ended a line ("Source: …/")
const pathParts = s => {
  const a = s.split(/(?<=\/)/).reduce((o, x, i, all) => (o.length && (o.at(-1).length <= 3 || x.length <= 3 && i === all.length - 1) ? o.push(o.pop() + x) : o.push(x), o), []).map(x => `<span class="ps">${esc(x)}</span>`);
  return (a.length > 1 ? `<span class="pw">${a.slice(0, -1).join('')}</span>` : '') + a.at(-1);
};
/** a path chip's opener once the server resolved it (POST /api/prose/resolve): { code: repo-relative path } opens Code at
 *  its line, { doc: Docs key } the Docs reader -> the button that stands where the plain path was (the page swaps it in: inbox-acts.mjs) */
export function pathOpen(p, hit, project) {
  const [file, line] = splitLine(p), short = shortPath(file) + (line ? `:${line}` : ''), at = `${line ? ` data-line="${line}"` : ''}${project ? ` data-project="${esc(project)}"` : ''}`;
  const [act, where] = hit.code ? [`open-file" data-file="${esc(hit.code)}`, 'Code'] : [`open-doc" data-doc="${esc(hit.doc)}`, 'Docs'];
  return `<button type="button" class="pp lnk" data-act="${act}"${at} title="${esc(`${p} - open in ${where}`)}">${pathParts(short)}</button>`;
}
// a path names itself and its project (data-path): the page asks the server about it once a session and swaps the opener in
function pathChip(p, ctx) {
  const [file, line] = splitLine(p), short = shortPath(file) + (line ? `:${line}` : '');
  return `<span class="ppath" data-path="${esc(file)}"${pj(ctx)}${line ? ` data-line="${line}"` : ''}><code class="pp" title="${esc(p)}">${pathParts(short)}</code><button type="button" class="pcopy" data-act="copy-path" data-copy="${esc(p)}" title="Copy the path" aria-label="Copy the path">${icon('copy')}</button></span>`;
}
/** a GRD chip whose alarm the server found (POST /api/prose/resolve): a button that opens the run it was raised on, on its Summary */
export const alarmOpen = (id, run, project, label = id) => `<button type="button" class="rid r-grd" data-act="open-alarm" data-run="${esc(run)}"${project ? ` data-project="${esc(project)}"` : ''} title="${esc(`${id}: open ${run}, where its alarm card is`)}">${esc(label)}</button>`;

// ---- measurements and math symbols (on plain text; the result is HTML)
const UNIT = String.raw`(?:%\/h|%|ms|secs?|seconds?|s|mins?|minutes?|hrs?|hours?|h|days?|d|[kKMG]?B|k tokens|M tokens|tokens|tok|k|M)`;
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?`;   // a comma only as a thousands mark: "31->0, next" ends at the 0
const PRE = String.raw`(?:>=|<=|!=|[<>≤≥≠~≈])\s?`;
const CN = String.raw`\$?${NUM}(?:\s?${UNIT}(?![\w%]))?`;   // a side of a comparison: "27x >=1 s" counts stalls, it compares nothing
const CV = String.raw`\$?${NUM}(?:\s?${UNIT}(?![\w%])|[x×](?!\w))?`;   // 3x = three times (attached; "2 x 3" is the operator)
const VAL = String.raw`(?:${PRE})?${CV}`;
const CMP = String.raw`!==|===|>=|<=|!=|[<>≤≥≠]`;
const SYM = { '>=': '≥', '<=': '≤', '!=': '≠', '~': '≈' };
const sym = s => s.replace(/>=|<=|!=|~/g, m => SYM[m]).replace(/(\d)\s?x$/, '$1×');
const val = (s, cls = 'pv') => `<span class="${cls}">${esc(sym(s.trim()).replace(/(\d)\s(?=[A-Za-z%$])/, '$1 '))}</span>`;
// a strict (in)equality is code, kept as written in monospace (no "≠=", F1); the others typeset
const opHtml = o => o.length === 3 ? `<span class="pop pmono">${o}</span>` : `<span class="pop">${esc(SYM[o] ?? o)}</span>`;
const POW = String.raw`(?<![\w^.])(?:[A-Za-z]|\d+)\^(?:\d{1,3}|[A-Za-z])(?![\w^])`;   // n^2, 2^10; a single letter or a number as the base
const powHtml = s => { const [b, e] = s.split('^'); return `${esc(b)}<sup>${esc(e)}</sup>`; };
// inside $...$: the same symbols and powers as plain text within the monospace (no spans in a formula)
const mathHtml = f => f.split(new RegExp(`(!==|===|>=|<=|!=|${POW})`)).map((s, i) => i % 2 ? (s.includes('^') ? powHtml(s) : esc(SYM[s] ?? s)) : esc(s)).join('');
const GIT_WORD = String.raw`commits?|sha|merged?|merge commit|cherry-picked|reverted|reverts?|landed|pushed|rebased|HEAD|head|tip|main|red|at|git`;
const IDS = NID('(?:RUN|Q|DEC|DIR|DLV|RM|WVR|MAIL|GRD)');   // RUN-b-1703 too: a home's ids
const laneRes = (lanes = [], homes = []) => {
  const q = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), named = [...new Set(lanes.filter(l => /^[A-Za-z0-9][\w.-]*$/.test(String(l))))].sort((a, b) => b.length - a.length), hs = homes.filter(h => /^[a-z][a-z0-9]{0,15}$/.test(String(h)));
  const odd = named.filter(l => /[-_.\d]/.test(l)), plain = named.filter(l => !/[-_.\d]/.test(l)), hq = hs.map(q).join('|');
  return { odd: odd.length ? `(?<![\\w.:/\\\\-])(?:${odd.map(q).join('|')})(?![\\w-]|\\.\\w)` : null, plain: plain.length ? `(?<=\\blanes? )(?:${plain.map(q).join('|')})\\b` : null,
    home: hs.length && named.length ? `(?<![\\w.:/\\\\-])(?<hh>${hq})\\/(?<hn>[A-Za-z0-9][\\w.-]*[A-Za-z0-9])(?![\\w/\\\\-]|\\.\\w)` : null,   // b/ci-fix: home b's lane ci-fix, when ci-fix is known (re.lanes:
    // the lane names listed a second time made the grammar too big to run fast)
    who: hs.length ? `\\b[Hh]ome (?<wh2>${hq})\\b(?![-/])` : null };
};
// one pass, leftmost match wins: ids (with a range, or a run's outcome after it), CI-n, L:lane, PR #n, git word + sha, before -> after, a
// comparison, range, a power, value, a home's lane, a bare known lane, an agent, x between numbers, operators, a word arrow
// built once per set of lanes and homes: a page renders hundreds of texts with the same keys, and compiling the grammar cost more
// than matching it (matchAll copies the regex, so one shared instance is safe)
let reKey = null, reLast = null;
function inlineRe(ctx) {
  const key = `${(ctx.lanes || []).join('\n')}\n|${(ctx.homes || []).join('\n')}`;
  if (key !== reKey) { reKey = key; reLast = buildRe(ctx); }
  return reLast;
}
function buildRe(ctx) {
  const L = laneRes(ctx.lanes, ctx.homes);
  const alts = [
    `(?<ph>${P0}[-]${P1})`,   // a chip cut out before markdown (a path, a sha, math): matched so an opening bracket can hold it (R3b)
    String.raw`(?<id>\b${IDS})(?:(?<isep>\.\.|\/)(?<idm>\d+(?:\/\d+)*)\b|\b(?:(?<osp> )(?<out>${OUTCOME})\b)?)`,   // Q-b-1..5, GRD-b-1/2; RUN-b-9 DONE
    String.raw`(?<ci>\bCI-(?<cin>\d{6,})\b)`,
    String.raw`(?<lane>\bL:(?:[a-z][a-z0-9]{0,15}\/)?[A-Za-z0-9][\w.-]*\w)`,
    String.raw`(?<pr>\bPR ?#(?<prn>\d+)\b)`,
    String.raw`(?<gw>\b(?:${GIT_WORD})\b:?\s(?:(?:at|as|is|to|on|=)\s)?)(?<sha>(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40})\b`,
    String.raw`(?<![\w.])(?<a>${VAL})(?<arr>\s*(?:->|→)\s*)(?<b>${VAL})`,
    String.raw`(?<![\w.])(?<ca>${CN})\s?(?<cop>${CMP})\s?(?<cb>${CN})(?![\w×])`,
    String.raw`(?<![\w.$-])(?<range>${NUM}\s?[-–]\s?${NUM}\s?${UNIT})(?![\w%-])`,
    `(?<pw>${POW})`,
    String.raw`(?<![\w.])(?<v>(?:${PRE})?\$?${NUM}(?:\s?${UNIT}(?![\w%])|[x×](?!\w))|\$${NUM}(?![\w.])|${PRE}${NUM}(?!\w))`,   // ">= 75": a bound makes a bare number a value
    L.home ? `(?<hl>${L.home})` : null, L.odd ? `(?<bl>${L.odd})` : null, L.plain ? `(?<pl>${L.plain})` : null,
    String.raw`(?<who>\brole:(?<wr>[a-z][\w-]*)(?:@(?<wh>[a-z][a-z0-9]{0,15}))?(?![\w@-])${L.who ? `|${L.who}` : ''})`,
    String.raw`(?<=\d\s?)(?<times>x)(?=\s?\d)`,
    String.raw`(?<op>!==|===|>=|<=|!=)`,
    String.raw`(?<=\S\s)(?<warr>->)(?=\s\S)`,
  ].filter(Boolean);
  return Object.assign(new RegExp(alts.join('|'), 'g'), { lanes: new Set(ctx.lanes || []) });
}
// R3b: Chrome breaks before an inline-block chip even right after a "(", which left the bracket alone at a line's end. An opening
// bracket or quote at a word's start and the chip after it are one nowrap span (.pnb); "f(Q-1)" is no opening bracket
const CHIPS = new Set(['ph', 'isep', 'id', 'ci', 'lane', 'pr', 'hl', 'bl', 'pl']);
function inline(text, ctx, re) {
  let out = '', i = 0;
  for (const m of text.matchAll(re)) {
    const g = m.groups, mark = MARKS.find(([k]) => g[k]), html = mark ? mark[1](g, ctx, re) : esc(m[0]);
    const o = CHIPS.has(mark?.[0]) && m.index > i && '(["'.includes(text[m.index - 1]) && (m.index < 2 || /\s/.test(text[m.index - 2])) ? 1 : 0;
    out += esc(text.slice(i, m.index - o)) + (o ? `<span class="pnb">${esc(text[m.index - 1])}${html}</span>` : html); i = m.index + m[0].length;
  }
  return out + esc(text.slice(i));
}
// the grammar's named group -> its mark, in order (a range sets id too: isep first). A table, not one long ternary: each mark reads alone
const outcome = g => (!g.out ? '' : g.id.startsWith('RUN-') ? ` <span class="chip ${g.out.toLowerCase()}">${g.out}</span>` : esc(g.osp + g.out));
const MARKS = [
  ['ph', g => g.ph],   // back() puts the chip in
  ['isep', (g, ctx) => idRange(g, ctx)],
  ['id', (g, ctx) => idChip(g.id, ctx) + outcome(g)],
  ['ci', (g, ctx) => ciChip(g.cin, g.ci, ctx)],
  ['lane', (g, ctx) => idChip(g.lane, ctx)],
  ['pr', (g, ctx) => prChip(g.prn, g.pr, ctx)],
  ['sha', (g, ctx) => esc(g.gw) + shaChip(g.sha, ctx)],
  ['a', g => `<span class="pba" title="before → after">${val(g.a)}<span class="parr">→</span>${val(g.b)}</span>`],
  ['ca', g => `<span class="pv pcmp">${val(g.ca)}${opHtml(g.cop)}${val(g.cb)}</span>`],
  ['range', g => val(g.range.replace(/\s?[-–]\s?/, '–'), 'pv prange')],
  ['pw', g => `<span class="ppow">${powHtml(g.pw)}</span>`],
  ['v', g => val(g.v)],
  ['hl', (g, ctx, re) => (re.lanes.has(g.hn) ? idChip(`L:${g.hh}/${g.hn}`, ctx, { label: g.hl, title: `lane ${g.hn} of home ${g.hh}` }) : esc(g.hl))],
  ['bl', (g, ctx) => idChip(`L:${g.bl}`, ctx, { label: g.bl })],
  ['pl', (g, ctx) => idChip(`L:${g.pl}`, ctx, { label: g.pl })],
  ['who', g => `<span class="pwho" title="${esc(g.wr ? `the ${g.wr} role${g.wh ? ` of home ${g.wh}` : ''}` : `home ${g.wh2}`)}">${esc(g.who)}</span>`],
  ['times', () => '<span class="pop">×</span>'],
  ['op', g => opHtml(g.op)],
  ['warr', () => '<span class="parr">→</span>'],
];
// Q-b-138..145, GRD-b-237/238, DLV-1/2/3: a chip per number, each the first's prefix + its number. A second number not above the first
// makes no range ("RUN-b-12/3" may be a count); past it a list may go back (the records write "RM-44/45/47/19")
function idRange(g, ctx) {
  const pre = g.id.replace(/\d+$/, ''), ns = g.idm.split('/');
  if (+ns[0] <= +g.id.slice(pre.length)) return idChip(g.id, ctx) + esc(g.isep + g.idm);
  return idChip(g.id, ctx) + ns.map((n, i) => esc(i ? '/' : g.isep) + idChip(pre + n, ctx, { label: n })).join('');
}
function ciChip(n, label, ctx) { const u = gh(ctx, `actions/runs/${n}`); return u ? ext(u, 'rid r-ci', label, null) : `<span class="rid r-ci">${esc(label)}</span>`; }
// ---- a wall broken where its writer broke it (S3): display only - a copy of the drawn text reads the words as written, in order
const WALL = 400;   // a paragraph longer than this, in source characters, is drawn a clause to a line (75 % of directives are such walls)
const LAB = String.raw`[A-Z][A-Za-z-]*(?: [A-Za-z][A-Za-z-]*){0,2}:(?=\s|$)`;   // Fix:, Open:, Next:, Source:, Seen on solve-shack:; no digit (DEC-b-1:, a date)
const LAB_MID = new RegExp(String.raw`([.!?]\s+)(${LAB})`, 'g');   // after a sentence's end (a forward match, not a lookbehind tried at every place)
const LAB_LINE = new RegExp(String.raw`^(\s*(?:(?:\((?:\d{1,2}|[a-z])\)|\d{1,2}\))\s+)?)(${LAB})`);   // a line's start, past its point marker
function labelled(text, line, ctx, re) {
  if (!text.includes(':')) return inline(text, ctx, re);
  let out = '', i = 0;
  for (const m of [...(line ? [text.match(LAB_LINE)].filter(Boolean) : []), ...text.matchAll(LAB_MID)]) {
    const at = m.index + m[1].length; if (at < i) continue;
    out += inline(text.slice(i, at), ctx, re) + `<b class="plab">${esc(m[2])}</b>`; i = at + m[2].length;
  }
  return out + inline(text.slice(i), ctx, re);
}
const unesc = s => s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" }[e]));

/** a page's keys for a project's texts: what GET /api/prose gave the page for it (ctx.prose[project]), the project and the page's sanitize */
export const pageProse = (ctx = {}, project = ctx.project) => ({ ...(ctx.prose?.[project] || {}), project, sanitize: ctx.sanitize });
/** a text inside a line (a finding's why, a reason after a chip) with those keys: renderProse inline */
export const proseLine = (text, px) => renderProse(text, { ...px, inline: true });

/** text (plain or markdown) -> safe HTML: <div class="prose"> (see the header for ctx) */
export function renderProse(text, ctx = {}) {
  const src = clean(text);
  if (!src.trim()) return '';
  if (src.length > MAX_PROSE) return ctx.inline ? `<span class="prose pinline">${esc(src)}</span>` : `<div class="prose"><pre class="code">${esc(src)}</pre></div>`;
  const store = [];
  const put = (raw, html) => { if (store.length > PMAX) return null; store.push({ raw, html }); return P0 + String.fromCharCode(PBASE + store.length - 1) + P1; };
  const MATH = /(?<![\w$\\])\$(?=[^\s$\d])([^$\n]{1,120}?[^\s$\\])\$(?![\w$])/g;
  const cut = walk(src, {
    code: (inner, raw) => { const t = inner.trim(); return WHOLE_PATH.test(t) ? put(raw, pathChip(t, ctx)) : SHA_ONLY.test(t) ? put(raw, shaChip(t, ctx)) : raw; },
    text: s => s.replace(MATH, (all, f) => /[A-Za-z=^_\\+*/]/.test(f) ? put(all, `<code class="pmath">${mathHtml(f)}</code>`) ?? all : all)
      .replace(pathRe(), all => { const [p, tail] = trimTail(all); return (p ? put(p, pathChip(p, ctx)) ?? p : '') + tail; }),
  });
  const md = new Marked({ gfm: true, breaks: true });
  const rawLen = s => s.replace(PH_RE, (_, c) => store[c.charCodeAt(0) - PBASE]?.raw ?? '').length;   // a cut-out path counts as written
  let extra = 0;   // the lines S3's breaks add: a short text drawn as 4+ lines clamps too
  md.use({ renderer: { ...safeRenderer, heading({ tokens }) { return `<p class="ph"><b>${this.parser.parseInline(tokens)}</b></p>\n`; },
    // S3: a paragraph's points are its lead and a list (markers as written); a wall of clauses one to a line, each keeping its "; "
    paragraph({ text, tokens }) {
      const one = s => this.parser.parseInline(md.Lexer.lexInline(s, md.defaults));
      // per line the writer wrote (their own breaks stand); a split that would cut a "quotation" leaves its line whole (hand check)
      const para = (s, toks) => {
        const ls = s.split('\n'), cut = ls.map(l => { const cl = rawLen(l) > WALL ? splitClauses(l) : []; return cl.length >= 3 && cl.every(c => c.split('"').length % 2 === 1) ? cl : null; });
        if (!cut.some(Boolean)) return `<p>${toks ? this.parser.parseInline(toks) : one(s)}</p>\n`;
        extra += cut.reduce((n, cl) => n + (cl ? cl.length - 1 : 0), 0);
        return `<p class="plines">${ls.map((l, i) => (cut[i] ? cut[i].map((c, k) => one(k < cut[i].length - 1 ? `${c};` : c)).join('<br>') : one(l))).join('<br>')}</p>\n`;
      };
      const { pre, items } = splitPoints(text);
      if (!items.length) return para(text, tokens);
      extra += items.length - (pre ? 0 : 1);
      return `${pre ? para(pre) : ''}<ol class="ppts">${items.map(t => `<li>${one(t)}</li>`).join('')}</ol>\n`;
    } } });
  const back = (s, html) => s.replace(PH_RE, (_, c) => { const x = store[c.charCodeAt(0) - PBASE]; return x ? (html ? x.html : esc(x.raw)) : ''; });
  const re = inlineRe(ctx);
  let skip = 0, line = false;   // line: the next text opens a line (after <p>, <li>, <br>), where a label is bold
  let html = (ctx.inline ? md.parseInline(cut) : md.parse(cut)).split(/(<[^>]+>)/).map(part => {
    if (part.startsWith('<')) { const m = part.match(/^<(\/?)(a|code|pre)\b/i); if (m) skip += m[1] ? -1 : 1; line = !ctx.inline && /^<(?:p|li|br)\b/i.test(part); return back(part, false); }
    if (!part) return part;
    const at = line; line = false;
    return skip > 0 ? back(part, false) : back(ctx.inline ? inline(unesc(part), ctx, re) : labelled(unesc(part), at, ctx, re), true);
  }).join('');
  if (ctx.inline) { html = `<span class="prose pinline">${html}</span>`; return ctx.sanitize ? ctx.sanitize(html) : html; }
  const long = ctx.clamp && (src.length > CLAMP_CHARS || src.split('\n').filter(l => l.trim()).length + extra > CLAMP_LINES);
  html = `<div class="prose${long ? ' pclamp' : ''}"${long && ctx.key ? ` data-key="${esc(ctx.key)}"` : ''}>${html}</div>${long ? '<button type="button" class="ghost pmore" data-act="prose-more" aria-expanded="false">more</button>' : ''}`;
  return ctx.sanitize ? ctx.sanitize(html) : html;
}
