// The Code page (SPEC dash-owner-1123 s.7; unwired: the SHELL lane adds the tab, /api/code and /api/source): every tracked text file of
// the project from `norn code history` (lib/codeindex.mjs), a summary of at most 4 numbers and four sub-views, each its own part of /api/code:
//   Files    - the rank check line (do the rankings of 90 days ago predict the fixes since), then testparts fileTable: lines, the 26-week growth sparkline + delta, churn 90 d, fan-in, importance, fixes 365 d, fix first (the code
//              signals, lib/codesignals.mjs); sorts and a folder filter. A row opens the file drawer (#code-file, &file=): what it is for (its header
//              comment, what it owns, who imports it: code-heat S9), its growth chart, the files that change with it, its time (code-heat S3), its last fixes, its last commits and the code viewer (/api/source).
//   Growth   - lines per top-level area over 26 weeks, files deleted since included (widgets timeChart), the areas' size now (files, lines, ~tokens, tests %, windows)
//              and the 10 fastest-growing files
// Tokens (lane code-tokens S2): the summary's ~tokens in 1M / 200k windows, a tokens column and sort, the folder filter's total line, the
// drawer's "to read whole" against a worker's hand-off line; all the server's numbers (no count of raw text here), always with "~".
//   Heat     - where should I look: where the time goes (code-heat S3: the top functions of the code time store), the ranked readings
//              (code-heat S7: rank.json, coderank.mjs: risk / split / delete / tangled with their proof, a filter chip per reading), the
//              profiler sessions (codetimestore.mjs sessionsAt), then widgets outliers() over size, growth and churn (Tukey fences)
//   Map      - the import-graph map (lib/codemapgraph.mjs, no model) in an iframe sandboxed to scripts only on GET /code-map/ (its own
//              CSP); none drawn: the not-built text, no iframe; an n/a graph: the reason. Under it a card per area: what it is for, as a
//              model wrote it from the headers (code-heat S11, lib/codesummary.mjs), each sentence's sources opening the file drawer.
// No index yet: the parts say what writes it, never a number. Click handlers are data-act names (SHELL wires them).
import { esc, fin, int, chip, fmtTime, fmtDate, filterChips, nextTick } from '../cells.mjs';
import { timeChart, outliers } from '../widgets.mjs';
import { pickSub, subviewPage } from '../subviews.mjs';
import { fileTable, codeView, codeHead } from '../testparts.mjs';

export const CODE_SUBS = [['files', 'Files'], ['growth', 'Growth'], ['heat', 'Heat'], ['map', 'Map']];
export const CODE_CAP = 40;
const SORTS = [['importance', 'importance'], ['fix_first', 'fix first'], ['lines', 'lines'], ['tokens', 'tokens'], ['growth', 'growth'], ['churn', 'churn'], ['fan_in', 'fan-in'], ['file', 'file']];
const notYet = (what, d) => `<p class="small mute" style="padding:0 12px"><span class="chip idle">not built yet</span> ${esc(what)} <span class="mute">(\`norn code history\` writes it; ${nextTick(d.project)} starts it)</span></p>`;
const SPARK = '▁▂▃▄▅▆▇█';
const spark = xs => { const lo = Math.min(...xs), hi = Math.max(...xs); return xs.map(v => SPARK[hi > lo ? Math.min(7, Math.floor(8 * (v - lo) / (hi - lo))) : 0]).join(''); };
const signed = n => (n > 0 ? `+${int(n)}` : int(n));
const deltaText = r => (fin(r.pct) ? `${r.pct > 0 ? '+' : ''}${r.pct} %` : `${signed(r.delta)} lines`);
const fileBtn = f => `<span class="mono small">${esc(f)}</span>`;
// fan-in the graph has no number for: n/a, its reason as the title (not a graph language, norn-code not built, ...)
const naFan = r => `<span class="mute"${r.fan_in_why ? ` title="${esc(r.fan_in_why)}"` : ''}>n/a</span>`;
const base = f => String(f).split('/').at(-1);
const NA = '<span class="mute">n/a</span>';
// a token number always carries ~ (an estimate: lib/tokens.mjs); windows: a total against what a model holds
const tk = n => (!fin(n) ? '-' : n >= 1e6 ? `~${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `~${(n / 1000).toFixed(1)}k` : `~${n}`);
const xw = w => (w < 10 ? w.toFixed(1) : int(w));
const TOK_NOT_YET = 'not built yet';
// code time (microseconds): a tenth of a ms under a second, whole ms above it; seconds for a kind's busy and idle
const ms = us => `${us < 1e6 ? (us / 1000).toFixed(1) : int(Math.round(us / 1000))} ms`, sec = us => `${(us / 1e6).toFixed(1)} s`;
// code-heat S13: a kind fed by `norn code time add` with no rate holds sample counts (its unit 'samples'), never ms or s
const amount = (v, unit, time = ms) => (unit === 'samples' ? `${int(Math.round(v))} samples` : time(v));
// a kind of which one run in N is timed (its `every`) holds the timed runs' times N: an estimate of all runs, ~ as on a token number
const est = us => `~${ms(us)}`;

function codeNumbers(d) {
  const t = d.total;
  if (!t) return [];
  const tok = fin(t.tokens) ? { n: tk(t.tokens), label: `tokens · ${xw(t.w1m)} x a 1M window · ${xw(t.w200k)} x 200k` } : { n: TOK_NOT_YET, label: 'tokens (`norn code history` counts them)' };
  return [{ n: int(t.lines), label: 'lines' }, tok, { n: signed(t.net_30d), label: 'lines in 30 days, net' }, { n: t.hotspot ? base(t.hotspot) : '-', label: 'top hotspot' }];
}

// ---- Files ----
const COLS = [{ key: 'file', label: 'file', html: r => fileBtn(r.file) }, { key: 'lines', label: 'lines', num: true, html: r => int(r.lines) }, { key: 'tokens', label: 'tokens', num: true, html: r => (fin(r.tokens) ? tk(r.tokens) : NA) },
  { key: 'growth', label: '26 w', num: true, html: r => `<span class="mono cspark" aria-hidden="true">${spark(r.growth)}</span> ${esc(deltaText(r))}` },
  { key: 'churn', label: 'churn 90 d', num: true, html: r => int(r.churn_90d) }, { key: 'fan_in', label: 'fan-in', num: true, html: r => (fin(r.fan_in) ? int(r.fan_in) : naFan(r)) },
  { key: 'importance', label: 'importance', num: true, html: r => int(r.importance) },
  { key: 'fixes', label: 'fixes 365 d', num: true, html: r => (fin(r.fixes_365d) ? int(r.fixes_365d) : NA) }, { key: 'fix_first', label: 'fix first', num: true, html: r => (fin(r.fix_first) ? int(r.fix_first) : NA) }];
const fixRank = x => (!x ? ' (not built yet: `norn code history`)' : x.status === 'measured' ? '' : ` (n/a: ${esc(x.reason)})`);
// the rank check (RM-a-70): does each ranking's top 20 of 90 days ago predict the fixes since? the server words it (codesignals checkLine)
const checkRow = cs => (cs?.length ? `<p class="small" id="code-check">rank check: ${cs.map(c => esc(c.line)).join(' · ')}</p>` : '');
// the size of what the folder filter matched (lib/codeindex.mjs sizeOf): an index without tokens says not built yet
const sizeWords = s => `${int(s.files)} files · ${int(s.lines)} lines · ${fin(s.tokens) ? `${tk(s.tokens)} tokens · ${int(s.per_line)} tokens a line · tests ${int(s.tests_pct)} % · ${xw(s.w1m)} x a 1M window, ${xw(s.w200k)} x 200k` : `tokens ${TOK_NOT_YET}`}`;
const sizeRow = s => (s ? `<p class="small" id="code-size">${esc(sizeWords(s))}</p>` : '');
function codeFiles(d, { now } = {}) {
  const l = d.list;
  if (!l) return `<div class="card" id="code-files">${notYet('the file index', d)}</div>`;
  const sorts = filterChips('sort', SORTS.map(([k, text]) => ({ act: 'code-sort', data: { sort: k }, on: l.sort === k, text })));
  const folder = `<select id="code-folder" data-act="code-folder" aria-label="folder"><option value=""${l.folder ? '' : ' selected'}>all</option>${l.folders.map(([f, n]) => `<option value="${esc(f)}"${l.folder === f ? ' selected' : ''}>${esc(f)} (${int(n)})</option>`).join('')}</select>`;
  const more = l.matched > l.shown ? ` · <button class="lnk" data-act="code-more" data-limit="${l.shown + CODE_CAP}">show more</button>` : '';
  return `<div class="tablecard" id="code-files"><h3>Every file <span class="mute small">${int(l.matched)}${l.folder ? ` in ${esc(l.folder)}/` : ''} · index at ${esc(d.index?.sha ?? '?')}, ${fmtTime(d.index?.at, now)} · importance = the Borda rank of fan-in and churn; fix first = of churn, fan-in and fixes${fixRank(l.fixes)}</span></h3>
    <div class="tbar">${folder}${sorts}</div>
    ${sizeRow(l.size)}${checkRow(l.checks)}
    ${l.rows.length ? fileTable(l.rows, COLS, { sort: { key: l.sort }, act: 'code-file', id: 'code-rows' }) : '<p class="small mute" style="padding:0 12px">no file in this folder</p>'}
    <p class="small mute" style="padding:0 12px" id="code-shown">showing ${int(l.shown)} of ${int(l.matched)}${more}</p></div>`;
}

// ---- the file drawer ----
// its tokens, and to read it whole (the Read tool's line numbers too) against a worker's hand-off line (policy.context): the server's numbers
const tokFacts = f => (!fin(f.tokens) ? `tokens ${TOK_NOT_YET}` : `${tk(f.tokens)} tokens · ${int(f.per_line)} a line${fin(f.read_tokens) ? ` · ${tk(f.read_tokens)} to read whole (${int(f.read_pct)} % of a worker's hand-off line, ${int(f.handoff / 1000)}k)` : ''}`);
// code-heat S3: the file's time (codetimestore.mjs timeFile, d.file_time): its totals, its functions (most self first) and its hottest lines
// with their text from the source the drawer loads; a file changed since its profiles keeps its totals only; not measured: the reason.
// The totals are of every version of the file in the window, the list of the one on disk: when that holds less, the block says how much
// (2026-12-24: 64 ms of tick.mjs' 55,757 ms)
const TIME_TOP = 8, cut = t => (t.length > 80 ? `${t.slice(0, 80)}…` : t);
function timeBlock(t, text) {
  if (!t?.measured) return `<p class="small mute" id="code-file-time">not measured${t?.why ? `: ${esc(t.why)}` : ''}</p>`;
  const counts = Object.entries(t.samples).map(([k, n]) => `${esc(k)}: ${amount(n, 'samples')} self (no sampling rate given: counts, not time)`);   // timeFile keeps them out of the time
  const time = t.estimated ? est : ms;
  const sum = `<p class="small" id="code-file-time">${[t.kinds.length ? `self ${time(t.self_us)} · total ${time(t.total_us)} in the last 7 days (${esc(t.kinds.join(', '))})${t.estimated ? ', estimated: not every run is timed' : ''}` : '', ...counts].filter(Boolean).join(' · ')}${t.stale ? ' · the file changed since it was measured: totals only' : ''}</p>`;
  if (t.stale) return sum;
  const src = String(text ?? '').split('\n'), fns = t.fns.slice(0, TIME_TOP), lines = t.lines.slice(0, TIME_TOP), held = t.fns.reduce((n, f) => n + f[3], 0);
  const part = held < t.self_us ? `<p class="small mute" id="code-file-time-now">functions and lines below: the file as it is now, ${time(held)} of the self time; other versions of it ran the rest</p>` : '';
  return sum + part + (fns.length ? `<ul class="tlist" id="code-file-time-fns">${fns.map(([name, line, , self, total]) => `<li><span class="mono small">${esc(name)}</span> <span class="small mute">line ${int(line)} · ${time(self)} self · ${time(total)} total</span></li>`).join('')}</ul>` : '')
    + (lines.length ? `<ul class="tlist" id="code-file-time-lines">${lines.map(([line, us]) => `<li><span class="mono small">${int(line)}</span> <span class="small mute">${time(us)}</span>${src[line - 1] ? ` <code>${esc(cut(src[line - 1].trim()))}</code>` : ''}</li>`).join('')}</ul>` : '');
}
// code-heat S9 (PLAN-code-heat 4.1): what the file is for (codemeaning.mjs meaningOf, d.file_meaning): its own header comment (12 lines,
// then "show all"), the source line to check it by, what it owns and the areas that import it; no header is said, never filled in
const MEANING_SHOWN = 12, wrapAny = 'style="overflow-wrap:anywhere"';
function meaningBlock(m) {
  if (!m) return '<p class="small mute" id="code-file-meaning">not read (no repo folder)</p>';
  const L = m.header ? m.header.text.split('\n') : [], br = ls => ls.map(esc).join('<br>');
  const head = !m.header ? '<p class="small mute" id="code-file-meaning">this file has no header comment</p>'
    : `<p class="small" id="code-file-meaning" ${wrapAny}>${br(L.slice(0, MEANING_SHOWN))}</p>${L.length > MEANING_SHOWN ? `<details><summary class="small">show all (${int(L.length)} lines)</summary><p class="small" ${wrapAny}>${br(L.slice(MEANING_SHOWN))}</p></details>` : ''}`
      + `<p class="small mute mono" id="code-file-meaning-src" ${wrapAny}>${esc(m.source)}</p>`;
  const owns = m.owns === null ? esc(m.owns_why) : m.owns.length ? m.owns.map(n => `<span class="mono">${esc(n)}</span>`).join(', ') : 'no exported name';
  const called = m.called_by === null ? esc(m.called_why) : m.called_by.length ? m.called_by.map(x => `<span class="mono">${esc(x.area)}</span> (${int(x.files)} file${x.files === 1 ? '' : 's'})`).join(', ') : 'no file imports it';
  return `${head}<p class="small" id="code-file-owns" ${wrapAny}>Owns: ${owns}</p><p class="small" id="code-file-called" ${wrapAny}>Called by: ${called}</p>`;
}
function codeFile(d) {
  if (!d.file_id) return '';
  const f = d.file, s = d.source, x = '<button class="ghost cclose" data-act="code-file-close" aria-label="Close" title="Close (Esc)">&times;</button>';
  const shell = (head, body) => `<aside id="code-file" class="drawer cfile" aria-label="File detail"><div class="dh"><div class="cfhead">${head}</div><span class="spacer"></span>${x}</div>${body}</aside>`;
  if (!f) return shell(`<b class="small mono">${esc(d.file_id)}</b>`, '<p class="small mute">not in the index (new, removed, or the index is older than it)</p>');
  const facts = `<div class="small">${esc(f.lang)} · born ${esc(f.born ?? '-')} · ${int(f.commits_90d)} commits and ${int(f.churn_90d)} lines churned in 90 days${fin(f.rel_churn) ? ` (${f.rel_churn} per line)` : ''} · fan-in ${fin(f.fan_in) ? int(f.fan_in) : naFan(f)} · importance ${int(f.importance)} · fix first ${fin(f.fix_first) ? int(f.fix_first) : 'n/a'} · ${esc(tokFacts(f))}</div>`;
  const chart = timeChart([{ key: 'lines', label: 'lines', points: f.growth.map((y, i) => ({ x: f.days[i], y })) }], { days: f.days, fmt: int, unit: 'lines', id: 'code-file-growth', title: 'lines per week' });
  const together = !f.signals ? '<p class="small mute" id="code-file-partners">not built yet (`norn code history` writes the signals)</p>'
    : f.partners.length ? `<ul class="tlist" id="code-file-partners">${f.partners.map(p => `<li><span class="mono small">${esc(p.file)}</span> <span class="small mute">${int(p.shared)} shared landings · ${Math.round(100 * p.share)} % of this file's · it has ${int(p.landings)}</span></li>`).join('')}</ul>`
    : '<p class="small mute" id="code-file-partners">no file over the thresholds</p>';
  const fixes = !f.signals ? '<p class="small mute" id="code-file-fixes">not built yet</p>' : f.fixes_na ? `<p class="small mute" id="code-file-fixes">n/a: ${esc(f.fixes_na)}</p>`
    : f.fixes.last.length ? `<p class="small">${int(f.fixes.n_90d)} in 90 days, ${int(f.fixes.n_365d)} in 365 days</p><ul class="tlist" id="code-file-fixes">${f.fixes.last.map(c => `<li><span class="mono small">${esc(c.sha.slice(0, 8))}</span> <span class="small mute">${esc(c.day)}</span> ${esc(c.subject)}</li>`).join('')}</ul>`
    : '<p class="small mute" id="code-file-fixes">no fix landing in 365 days</p>';
  const commits = (f.last || []).length ? `<ul class="tlist" id="code-file-commits">${f.last.map(c => `<li><span class="mono small">${esc(c.sha.slice(0, 8))}</span> <span class="small mute">${esc(c.day)}</span> ${esc(c.subject)} <span class="mono small">+${int(c.added)} -${int(c.deleted)}</span></li>`).join('')}</ul>`
    : '<p class="small mute" id="code-file-commits">no commit in the first-parent history</p>';
  const time = timeBlock(d.file_time, s?.text);
  const src = !s ? '<p class="small mute">loading ...</p>' : s.error ? `<p class="small">${chip('bad', 'cannot show')} ${esc(s.error)}</p>` : codeView({ file: f.file, text: s.text });
  return shell(codeHead({ file: f.file, lines: int(f.lines) }), `<h4>What it is for</h4>${meaningBlock(d.file_meaning)}${facts}${chart}<h4>Changes together with</h4>${together}<h4>Time</h4>${time}<h4>Last fixes</h4>${fixes}<h4>Last commits</h4>${commits}<h4>Source</h4>${src}`);
}

// ---- Growth ----
const FAST_COLS = [{ key: 'file', label: 'file', html: r => fileBtn(r.file) }, { key: 'delta', label: '26 w', num: true, html: r => `${esc(signed(r.delta))} <span class="mute">${esc(deltaText(r))}</span>` },
  { key: 'lines', label: 'lines', num: true, html: r => int(r.lines) }];
const tokCell = k => r => (fin(r.tokens) ? esc(k(r)) : NA);
const AREA_COLS = [{ key: 'area', label: 'area', html: r => `<span class="mono small">${esc(r.area)}</span>` }, { key: 'files', label: 'files', num: true, html: r => int(r.files) },
  { key: 'lines', label: 'lines', num: true, html: r => int(r.lines) }, { key: 'tokens', label: 'tokens', num: true, html: tokCell(r => tk(r.tokens)) },
  { key: 'per_line', label: 'tokens a line', num: true, html: tokCell(r => int(r.per_line)) }, { key: 'tests_pct', label: 'tests', num: true, html: tokCell(r => `${int(r.tests_pct)} %`) },
  { key: 'w1m', label: 'x a 1M window', num: true, html: tokCell(r => xw(r.w1m)) }];
function codeGrowth(d) {
  if (!d.days) return `<div class="card" id="code-growth">${notYet('the growth over time', d)}</div>`;
  const fast = d.fastest || [], sizes = d.sizes || [];
  const areaTable = !sizes.length ? '' : `<div class="tablecard" id="code-areas"><h3>Per area <span class="mute small">the chart's areas now${fin(sizes[0].tokens) ? '' : ` · tokens ${TOK_NOT_YET} (\`norn code history\` counts them)`}</span></h3>${fileTable(sizes, AREA_COLS, { id: 'code-area-rows' })}</div>`;
  return `<div class="card" id="code-growth">${timeChart(d.areas || [], { days: d.days, fmt: int, unit: 'lines', id: 'code-growth', title: 'lines per top-level area, per week' })}</div>${areaTable}
    <div class="tablecard" id="code-fastest"><h3>Fastest growing <span class="mute small">lines grown over 26 weeks, net</span></h3>${fast.length ? fileTable(fast, FAST_COLS, { act: 'code-file', id: 'code-fast-rows' }) : '<p class="small mute" style="padding:0 12px">no file grew</p>'}</div>`;
}

// ---- Heat ----
// code-heat S3 (PLAN-code-heat 1.6): "Where the time goes" heads the view: the top functions by self time of the last 7 days' profiles
// (codetimestore.mjs timeTop, through codeAt); no store is words, never a zero. A share is over its own kind's busy time, and a function
// that several kinds run has a row in each: the process column says which. The window's days are whole UTC days, and in the evening west
// of Greenwich its last one is the reader's tomorrow: the line names none of them.
const TIME_COLS = [{ key: 'name', label: 'function', html: r => fileBtn(r.name) }, { key: 'file', label: 'file', html: r => fileBtn(`${r.file}:${r.line}`) }, { key: 'kind', label: 'process', html: r => esc(r.kind) },
  { key: 'self', label: 'self', num: true, html: r => amount(r.self_us, r.unit, r.time) }, { key: 'total', label: 'total', num: true, html: r => amount(r.total_us, r.unit, r.time) },
  { key: 'share', label: 'share of busy', num: true, html: r => (fin(r.share) ? `${(100 * r.share).toFixed(1)} %` : NA) }];
function kindWords([k, K]) {
  const n = `${int(K.profiles)} profile${K.profiles === 1 ? '' : 's'}`, busy = `${sec(K.busy_us)} against idle ${sec(K.idle_us)}`, counters = K.counted ? 'while the call counters are on' : 'with the call counters off';
  if (K.unit === 'samples') return `${k}: ${n}, busy ${amount(K.busy_us, K.unit)} (no sampling rate given: shares only)`;
  return K.every > 1 ? `${k}: busy about ${busy} in all runs, estimated from ${n} (one run in ${K.every}) taken ${counters}` : `${k}: ${n}, busy ${busy}, measured ${counters}`;
}
function codeTime(t, now) {
  if (!t) return '<div class="card" id="code-heat-time"><p class="small mute" style="padding:0 12px">Where the time goes: not measured yet (`norn code time`)</p></div>';
  const head = `${Object.entries(t.kinds).map(kindWords).join('; ')} · the last ${int(t.window.days)} days, as of ${fmtTime(t.as_of, now)}${Object.values(t.kinds).some(K => K.every > 1) ? ' · ~ = estimated for all runs' : ''} · share = self time over that process's busy time`;
  return `<div class="tablecard" id="code-heat-time"><h3>Where the time goes <span class="mute small">${esc(head)}</span></h3>${t.fns.length ? fileTable(t.fns.map(r => ({ ...r, unit: t.kinds[r.kind].unit, time: t.kinds[r.kind].every > 1 ? est : ms })), TIME_COLS, { act: 'code-file', id: 'code-heat-time-rows' }) : '<p class="small mute" style="padding:0 12px">no function of the project measured</p>'}</div>`;
}
// code-heat S7 (PLAN-code-heat 3.4): the stored rank's rows with a reading (codeAt cuts the rest), one row per file; "not measured" is
// words in a mute chip (it wraps on a phone), never a 0 or an empty cell. The proof: split's hot functions, tangled's unexplained partners.
const READ_CLS = { risk: 'bad', split: 'warn', delete: 'open', tangled: 'prov' }, READINGS = Object.keys(READ_CLS);
const notMeasured = why => `<span class="chip idle" style="white-space:normal">not measured${why ? `: ${esc(why)}` : ''}</span>`;
const useWords = r => (r.use ? `called in ${int(r.use.called_in)} of ${int(r.use.runs)} runs` : notMeasured(r.why));
const proof = r => [r.readings.includes('split') && r.hot_fns.length ? `hot: ${r.hot_fns.map(([n, l]) => `${fileBtn(n)}:${int(l)}`).join(', ')}` : '',
  r.readings.includes('tangled') && r.unexplained.length ? `changes with, no import: ${r.unexplained.map(fileBtn).join(', ')}` : ''].filter(Boolean).join('<br>') || '<span class="mute">-</span>';
const RANK_COLS = [{ key: 'file', label: 'file', html: r => `${fileBtn(r.file)} ${r.readings.map(k => chip(READ_CLS[k], k)).join(' ')}` }, { key: 'lines', label: 'lines', num: true, html: r => int(r.lines) },
  { key: 'use', label: 'use', html: useWords }, { key: 'fixes', label: 'fixes 90 d', num: true, html: r => (r.change?.fixes ? int(r.change.fixes.n_90d) : notMeasured()) }, { key: 'proof', label: 'proof', html: proof }];
// the title line: what was measured (runs and times of the last 7 days, as on the map; the date is the store's first day, which it keeps in UTC), and the files not measured with the reasons (most first, as rank.json keeps them)
function rankWords(R, now) {
  const m = R.measured, runs = m.use ? Object.values(m.use.runs).reduce((a, b) => a + b, 0) : 0, why = Object.entries(m.why).map(([w, n]) => `${int(n)} ${w}`).join(', ');
  return [`${int(m.files)} files measured at ${R.commit}, as of ${fmtTime(R.as_of, now)}`, m.use ? `use of the last 7 days (${int(runs)} runs; counted since ${m.use.since} UTC)` : 'use: not measured',
    m.time ? `time of the last 7 days (counted since ${m.time.since} UTC)` : 'time: not measured', `${int(m.not_measured)} files not measured${why ? ` (${why})` : ''}`].join(' · ');
}
function codeRank(d, now) {
  const R = d.rank;
  if (!R) return `<div class="card" id="code-heat-rank"><p class="small mute" style="padding:0 12px"><span class="chip idle">not built yet</span> the ranked readings <span class="mute">(\`norn code rank --write\`; once the index is there, ${nextTick(d.project)} starts it)</span></p></div>`;
  const on = READINGS.includes(d.reading) ? d.reading : null, hit = on ? R.rows.filter(r => r.readings.includes(on)) : R.rows, shown = hit.slice(0, d.limit || CODE_CAP);
  const chips = filterChips('reading', [{ act: 'code-reading', data: { reading: '' }, on: !on, text: 'all', n: R.rows.length }, ...READINGS.map(k => ({ act: 'code-reading', data: { reading: k }, on: on === k, text: k, n: R.rows.filter(r => r.readings.includes(k)).length }))]);
  const more = hit.length > shown.length ? ` · <button class="lnk" data-act="code-more" data-limit="${shown.length + CODE_CAP}">show more</button>` : '';
  return `<div class="tablecard" id="code-heat-rank"><h3>Ranked <span class="mute small">${esc(rankWords(R, now))} · docs/code-rank.md</span></h3><div class="tbar">${chips}</div>
    ${shown.length ? fileTable(shown, RANK_COLS, { act: 'code-file', id: 'code-heat-rank-rows' }) : '<p class="small mute" style="padding:0 12px">no file has this reading</p>'}
    <p class="small mute" style="padding:0 12px">showing ${int(shown.length)} of ${int(hit.length)}${more}</p></div>`;
}
// code-heat S7: the profiler sessions a person started (`norn code time run`, codetimestore.mjs sessionsAt), newest first; no such part: not drawn
const sessCols = now => [{ key: 'at', label: 'date', html: r => fmtTime(r.at, now) }, { key: 'cmd', label: 'command', html: r => fileBtn(r.cmd) },
  { key: 'seconds', label: 'seconds', num: true, html: r => `${int(Math.round(r.seconds))} s` },
  { key: 'top', label: 'top function', html: r => (r.top ? `${fileBtn(r.top[1])} <span class="small mute">${esc(`${r.top[0]}:${r.top[2]}`)} · ${ms(r.top[3])} self</span>` : '<span class="mute">none</span>') },
  { key: 'file', label: 'profile', html: r => fileBtn(r.file) }];
const codeSessions = (ss, now) => (!ss ? '' : `<div class="tablecard" id="code-heat-sessions"><h3>Sessions <span class="mute small">the profiles of norn code time run, newest first</span></h3>${ss.length ? fileTable(ss, sessCols(now), { id: 'code-heat-sessions-rows' })
  : '<p class="small mute" style="padding:0 12px">none yet (<span class="mono">norn code time run --seconds 30 -- dash</span>)</p>'}</div>`);
const OUT = [['size', 'Biggest', 'lines now'], ['growth', 'Fastest growing', 'lines grown over 26 weeks, net'], ['churn', 'Most churned', 'lines added + deleted in 90 days']];
function codeHeat(d, { now } = {}) {
  const head = codeTime(d.time, now) + codeRank(d, now) + codeSessions(d.sessions, now);
  if (!d.index) return `${head}<div class="card" id="code-heat-index">${notYet('the outlier lists', d)}</div>`;
  return head + OUT.map(([k, title, what]) => `<div class="tablecard" id="code-heat-${k}"><h3>${esc(title)} <span class="mute small">${esc(what)} · past the fence = an outlier (Q3 + 1.5 IQR)</span></h3>
    ${outliers(d[k] || [], { fmt: int, unit: 'lines', top: 10, id: `code-heat-${k}-chart`, act: 'code-file' }) || '<p class="small mute" style="padding:0 12px">no file</p>'}</div>`).join('');
}

// ---- Map: the import-graph map (lib/codemapgraph.mjs, no model) on its own route (own CSP), framed with scripts only: an opaque origin,
// no dashboard cookie or API ----
// the frame follows the dashboard's theme: index.html puts the class light or dark on <html> (neither: the system's); node renders 'system'
const mapTheme = () => (typeof document === 'undefined' ? 'system' : ['light', 'dark'].find(t => document.documentElement.classList.contains(t)) ?? 'system');
function codeMap(d, { now } = {}) {
  const g = d.map;
  if (!g) return `<div class="card" id="code-map"><p class="small mute" style="padding:0 12px"><span class="chip idle">not built yet</span> the import-graph map <span class="mute">(\`norn code history\` or \`norn code map\` draws it from the code graph; ${nextTick(d.project)} starts it)</span></p></div>${areaCards(d)}`;
  if (!g.sha) return `<div class="card" id="code-map"><p class="small mute" style="padding:0 12px">import-graph map: n/a: ${esc(g.na)}</p></div>${areaCards(d)}`;
  return `<div class="card" id="code-map"><p class="small mute" style="padding:0 12px">import-graph map at <span class="mono">${esc(g.sha)}</span>, ${fmtTime(g.at, now)} · ${int(g.files)} files in ${int(g.areas)} areas · drawn from the code graph, no model · a square = a file, coloured by its real use${g.use?.where ? ` on ${esc(g.use.where)}` : ''} · click one: what depends on it</p>
    <iframe id="code-map-frame" class="cmap" sandbox="allow-scripts" src="/code-map/?project=${esc(encodeURIComponent(d.project))}&amp;theme=${mapTheme()}" title="Code map (import graph)" loading="lazy" referrerpolicy="no-referrer"></iframe></div>${areaCards(d)}`;
}
// code-heat S11 (PLAN-code-heat 4.5-4.7): under the map's frame a card per area (codesummary.mjs readAreas, largest first): the model's text
// with each sentence's sources as links into the file drawer, then one line that says how old the text is and what it rests on. A stale text
// stays readable, marked; a pinned one is a person's. d.areas null: no inputs read yet; d.summary_switch: policy.code.summary. RM-a-93 S3:
// a text another home wrote (a.home, its copy read at this hash) says which home
const PART_WORD = { for: 'For', owns: 'Owns', callers: 'Called by' };
const srcLink = ([f, a, b]) => `<button type="button" class="lnk mono small csrc" data-act="code-file" data-id="${esc(f)}">${esc(`${f}:${a}-${b}`)}</button>`;
function areaCard(a, on) {
  const pin = a.pinned, said = pin ? `<p class="small cstext">${esc(pin.text)}</p>`
    : (a.sentences || []).map(s => `<p class="small cstext"><b>${esc(PART_WORD[s.part] ?? s.part)}</b> ${esc(s.text)} ${s.sources.map(srcLink).join(' ')}</p>`).join('');
  const at = a.home ? ` at home ${esc(a.home)}` : '';
  const line = a.state === 'fresh' ? `written ${fmtDate(a.at)} at <span class="mono">${esc(String(a.commit ?? '?').slice(0, 12))}</span> by ${esc(a.model ?? '?')}${at}`
    : a.state === 'stale' ? `${chip('warn', 'stale')} written before the last changes: ${fin(a.changed) ? int(a.changed) : 'some'} files' headers or exports changed since ${fmtDate(a.at)}`
      : a.state === 'missing' ? `not written yet · <span class="mono">norn code summary write ${esc(a.id)}</span>${on ? '' : ' · summaries are off (policy.code.summary)'}`
        : `written by a person on ${fmtDate(pin?.at)}${at}${a.state === 'pinned-stale' ? ` · ${chip('warn', 'changed')} the area changed since: check it` : ''}`;
  const fix = !pin && a.sentences?.length ? `<p class="small mute">wrong? fix the header it cites, or <span class="mono">norn code summary pin ${esc(a.id)} --file &lt;f&gt;</span></p>` : '';
  return `<div class="card csum" data-area="${esc(a.id)}"><h3><span class="mono">${esc(a.id)}</span> <span class="mute small">${int(a.files)} files · ${int(a.lines)} lines</span></h3>${said}<p class="small mute">${line}</p>${fix}</div>`;
}
function areaCards(d) {
  const head = '<h3>What each area is for <span class="mute small">a model\'s summary per area, from the headers, exports and importers of its files, never their code; every sentence checked against the lines it cites</span></h3>';
  if (d.areas_error) return `<div class="card" id="code-summaries">${head}<p class="small">${chip('bad', 'cannot read')} ${esc(d.areas_error)}</p></div>`;
  if (!d.areas) return `<div class="card" id="code-summaries">${head}<p class="small mute"><span class="chip idle">not read yet</span> the areas' inputs <span class="mute">(\`norn code summary\` reads them${d.summary_switch === 'on' ? `; ${nextTick(d.project)} starts it` : ''})</span></p></div>`;
  const rows = [...d.areas].sort((x, y) => (y.lines ?? 0) - (x.lines ?? 0) || (x.id < y.id ? -1 : 1));
  return `<div id="code-summaries">${head}${rows.length ? rows.map(a => areaCard(a, d.summary_switch === 'on')).join('') : '<p class="small mute">no area with code</p>'}</div>`;
}

// RM-a-92 S6 (PLAN-code-use 5.4): the map's frame is sandboxed; it only asks the page to open the viewer. The page acts on a message
// only when it comes from the map's own frame window and has exactly the shape { norn: 'code-map', act: 'open', view, file }.
const MAP_VIEWS = new Set(['code', 'history', 'blame']), MAP_KEYS = ['act', 'file', 'norn', 'view'];
/** a message event, the map frame's window -> { file, view } | null (the server still guards the path) */
export function mapMessage(e, frameWindow) {
  const d = e?.data;
  if (!frameWindow || e.source !== frameWindow || !d || typeof d !== 'object' || Array.isArray(d)) return null;
  if (Object.keys(d).sort().join() !== MAP_KEYS.join() || d.norn !== 'code-map' || d.act !== 'open' || !MAP_VIEWS.has(d.view)) return null;
  if (typeof d.file !== 'string' || !d.file || d.file.length > 1024 || d.file.includes('\0')) return null;
  return { file: d.file, view: d.view };
}

const CODE_PART = { files: codeFiles, growth: codeGrowth, heat: codeHeat, map: codeMap };
/** the Code page: d = codeLoad's answer (the summary + the open view's part + the open file), ctx: { now } */
export function code(d, ctx = {}) {
  const lead = d.index ? '' : `<div class="banner" id="code-scope">No code index yet. <span class="mono">norn code history</span> builds it from git; ${nextTick(d.project)} starts it.</div>`;
  return subviewPage('code', { title: 'Code', lead, numbers: codeNumbers(d), views: CODE_SUBS, active: d.sub, loading: d.parts_loading, body: d.parts_loading ? '' : CODE_PART[d.sub](d, ctx) + codeFile(d) });
}
/** the page's data: the summary, the open view's part (Files: its cap, sort and folder) and the open file (ctx.file, the URL's &file=):
 *  its part (its time as file_time, what it is for as file_meaning) and its text (/api/source; a refusal becomes source.error) */
export async function codeLoad(project, get, ctx = {}) {
  const q = `project=${encodeURIComponent(project)}`, sub = pickSub(CODE_SUBS, ctx.sub), limit = ctx.limit || CODE_CAP, f = ctx.file ? encodeURIComponent(ctx.file) : null;
  const list = sub === 'files' ? `&limit=${limit}&sort=${encodeURIComponent(ctx.sort || 'importance')}${ctx.folder ? `&folder=${encodeURIComponent(ctx.folder)}` : ''}` : '';
  const [d, part, one, source] = await Promise.all([get(`/api/code?${q}`), get(`/api/code?${q}&part=${sub}${list}`), f ? get(`/api/code?${q}&part=file&file=${f}`) : null,
    f ? Promise.resolve(get(`/api/source?${q}&file=${f}`)).catch(e => ({ error: String(e?.message ?? e) })) : null]);
  return { ...d, ...part, sub, limit, reading: ctx.reading || null, ...(f ? { file_id: ctx.file, file: one?.file ?? null, file_time: one?.time ?? null, file_meaning: one?.meaning ?? null, source } : {}) };
}
