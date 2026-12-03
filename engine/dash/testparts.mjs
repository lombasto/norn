// TESTS-RUNTIME (owner ask 2026-11-19): the Tests tab's sub-views and its code viewer - pure, the same module in the browser
// (/testparts.mjs) and in node --test. The viewer highlights a test file with the vendored, pinned highlight.js (vendor/VENDOR.md),
// numbers every line and marks the test's own line; it only shows text the server let through its repo guard (lib/testtimes.repoFile).
import hljs from './vendor/highlight.min.js';
import { esc } from './docs.mjs';

/** the Tests tab's sub-views [id, label] (subviews.mjs: 3-4; the governance views are part of Costs and health, the charts over time of
 *  Suite; test-diet S1: Run time = a run's wall time vs its test time, the cache's savings, policy.tests) */
export const TESTS_SUBS = [['suite', 'Suite'], ['costs', 'Costs and health'], ['impact', 'Impact'], ['runtime', 'Run time']];
const MAX_HL = 400000;   // a file above this many characters is shown unhighlighted
const LANG = { mjs: 'javascript', cjs: 'javascript', js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', json: 'json',
  rs: 'rust', go: 'go', cs: 'csharp', java: 'java', rb: 'ruby', sh: 'bash', ps1: 'powershell', md: 'markdown', yml: 'yaml', yaml: 'yaml', toml: 'ini', c: 'c', h: 'c', cpp: 'cpp' };
/** a file's highlight.js language (null = plain text) */
export const langOf = file => { const l = LANG[String(file ?? '').split('.').pop().toLowerCase()]; return l && hljs.getLanguage(l) ? l : null; };
/** highlighted HTML split into lines: a token spanning lines (a block comment, a docstring) is closed at each line end and reopened on
 *  the next, so every line is balanced HTML on its own -> [html of line 1, ...] */
export function hlLines(text, lang) {
  const src = String(text ?? '');
  if (!lang || src.length > MAX_HL) return src.split(/\r?\n/).map(esc);
  const html = hljs.highlight(src.replace(/\r\n/g, '\n'), { language: lang, ignoreIllegals: true }).value, open = [];
  return html.split('\n').map(l => {
    const head = open.join('');
    for (const m of l.matchAll(/<span[^>]*>|<\/span>/g)) { if (m[0] === '</span>') open.pop(); else open.push(m[0]); }
    return head + l + '</span>'.repeat(open.length);
  });
}
/** RM-a-92 S7: a line's count in the window -> its bar's width in % of the cell: 8 + 92 * ln(1 + n) / ln(1 + max), so the max is 100 %,
 *  a count of 1 beside a max of a million still about 12 % (seen), and a larger count never shorter */
const barW = (n, max) => Math.round((8 + 92 * Math.log1p(n) / Math.log1p(Math.max(max, n))) * 10) / 10;
/** a line's use cell: a count above 0 a bar (its number in the label, shown on hover and on a tap: the cell takes the focus), 0 the
 *  never-ran mark (the map's never-ran fill and a sign), undefined (no entry: it runs at load, or it is not code) an empty cell */
const useCell = (n, max) => n === undefined ? '<td class="cu"></td>'
  : n === 0 ? '<td class="cu"><i class="cu0" tabindex="0" role="img" aria-label="never ran" title="never ran">∅</i></td>'
  : `<td class="cu" tabindex="0" aria-label="${n} call${n === 1 ? '' : 's'}" title="${n.toLocaleString('en-US')} call${n === 1 ? '' : 's'}"><i class="cub" style="width:${barW(n, max)}%"></i><b class="cun">${n.toLocaleString('en-US')}</b></td>`;
/** the viewer's body: every line numbered (#srcl-N), the test's line marked (.focus, data-focus); with use (useFile's FileLines) measured
 *  and not stale, a use cell beside each number - use.lines is spread over the lines once (one pass), as the server gave it -> HTML */
export function codeView({ file, text, line = null, use = null }) {
  const lines = hlLines(text, langOf(file)), L = Number(line) || null, on = !!(use?.measured && !use.stale), per = on ? new Array(lines.length + 1) : null;
  if (on) for (const [a, b, n] of use.lines) for (let i = Math.max(1, a); i <= Math.min(b, lines.length); i++) per[i] = n;
  return `<div class="codeview" id="srcview-code"><table><tbody>${lines.map((h, i) => `<tr id="srcl-${i + 1}"${L === i + 1 ? ' class="focus" data-focus="1"' : ''}><td class="ln mute">${i + 1}</td>${on ? useCell(per[i + 1], use.max) : ''}<td class="lt"><code class="hljs">${h || ' '}</code></td></tr>`).join('')}</tbody></table></div>`;
}
/** RM-a-92 S7: what the Code view's use cells are (use given: measured, changed since it was counted, or not measured) -> HTML | '' */
const useWords = use => !use ? '' : `<span class="small mute" id="srcview-use">${!use.measured ? `not measured: ${esc(use.why)}`
  : use.stale ? 'changed since it was counted: line counts start again'
  : `use in the last 7 days · ${use.runs.toLocaleString('en-US')} run${use.runs === 1 ? '' : 's'}${use.since ? ` · counted since ${esc(use.since.slice(0, 10))}` : ''}`}</span>`;
/** RM-a-92 S8: the viewer's views [id, label] - Code (the file), History (its commits, srchistory.mjs), Blame (a commit per group of lines) */
export const SRC_VIEWS = [['code', 'Code'], ['history', 'History'], ['blame', 'Blame']];
/** the viewer's head: the file, the line, read-only, the three views (the open one pressed and bold); in the Code view, what its use cells are */
export const codeHead = ({ file, lines, line = null, view = 'code', use = null }) => `<b class="small mono" style="overflow-wrap:anywhere">${esc(file)}</b><span class="small mute">${line ? `line ${esc(line)} · ` : ''}${esc(lines)} lines · read-only</span>`
  + `<div class="subnav srcviews" role="group" aria-label="Code viewer views">${SRC_VIEWS.map(([k, label]) => `<button type="button" data-act="src-view" data-view="${k}" aria-pressed="${k === view}"${k === view ? ' class="strong"' : ''}>${label}</button>`).join('')}</div>${view === 'code' ? useWords(use) : ''}`;
/**
 * SPEC dash-owner-1123 s.1.2: a file / case table that is a list of cards at 390 px (css/tests.css .ftable: each cell says its label).
 * rows: objects; cols: [{ key, label, num (right-aligned), title (the header's tooltip), html (row -> HTML; else the escaped row[key]) }]; o.sort = { key (the sorted
 * column), act (each header a button: data-act + data-sort) } | null; o.act = a row's action (data-act, data-id = row.id ?? row.file) -> HTML
 */
export function fileTable(rows, cols, { sort = null, act = '', id = '' } = {}) {
  const th = c => `<th${c.num ? ' class="num"' : ''}${c.title ? ` title="${esc(c.title)}"` : ''}${sort?.key === c.key ? ' aria-sort="descending"' : ''}>${sort?.act ? `<button class="lnk" data-act="${esc(sort.act)}" data-sort="${esc(c.key)}">${esc(c.label)}</button>` : esc(c.label)}</th>`;
  const tr = r => `<tr${act ? ` data-act="${esc(act)}" data-id="${esc(r.id ?? r.file)}" tabindex="0"` : ''}>${cols.map(c => `<td data-label="${esc(c.label)}"${c.num ? ' class="num"' : ''}>${c.html ? c.html(r) : esc(r[c.key] ?? '')}</td>`).join('')}</tr>`;
  return `<table class="ftable"${id ? ` id="${esc(id)}"` : ''}><thead><tr>${cols.map(th).join('')}</tr></thead><tbody>${rows.map(tr).join('')}</tbody></table>`;
}
