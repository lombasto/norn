// RM-a-92 code-use S8: the code viewer's History and Blame views - pure, the same module in the browser (/srchistory.mjs) and in
// node --test, drawn from GET /api/source/history and /api/source/blame (lib/gitfile.mjs). History: a row per commit (date, subject,
// author, short hash, lines added and removed) that opens the commit's change to the file (diffview.mjs, the dashboard's one diff
// renderer) with a way back; Blame: the file's lines as in the Code view with one margin entry per group of lines (as on GitHub) that
// opens its commit in History. Rows and entries wrap or shorten: nothing scrolls sideways at 390 px.
import { esc } from './docs.mjs';
import { hlLines, langOf } from './testparts.mjs';
import { parsePatch, renderDiff } from './diffview.mjs';

const day = d => esc(String(d ?? '').slice(0, 10));
const UNCOMMITTED = /^0{40}$/;
/** lines added and removed, signed (a binary file: no count) -> HTML */
const stat = c => c.added == null ? '<span class="small mute">binary</span>' : `<span class="srch-add">+${c.added}</span> <span class="srch-del">−${c.removed}</span>`;

/** History: one row per commit, newest first; a row opens its change (data-act="src-commit") -> HTML */
export function historyView({ file, commits = [], truncated = false }) {
  if (!commits.length) return `<div class="srch" id="srcview-history"><p class="small mute">No commit has changed ${esc(file)} yet.</p></div>`;
  const row = c => `<li><button type="button" class="srch-row" data-act="src-commit" data-hash="${esc(c.hash)}"><span class="srch-subj">${esc(c.subject)}</span>`
    + `<span class="small mute srch-meta"><span>${day(c.date)}</span> · <span>${esc(c.author)}</span> · <code>${esc(c.short)}</code> · ${stat(c)}${c.path !== file ? ` · <span class="srch-path">as ${esc(c.path)}</span>` : ''}</span></button></li>`;
  return `<div class="srch" id="srcview-history"><p class="small mute">${commits.length} commit${commits.length === 1 ? '' : 's'}, newest first${truncated ? ` · only the latest ${commits.length}: older ones are not listed` : ''}</p><ol class="srch-list">${commits.map(row).join('')}</ol></div>`;
}

/** one commit's change to the file: the way back to the list, the commit, its unified diff (from its first hunk on) -> HTML */
export function commitView({ file, commit: c, diff = '', truncated = false }) {
  const at = String(diff).search(/^@@ /m), ops = at < 0 ? [] : parsePatch(String(diff).slice(at)).ops;
  return `<div class="srch" id="srcview-commit"><button type="button" class="lnk srch-back" data-act="src-view" data-view="history">← all commits of this file</button>`
    + `<p class="srch-subj">${esc(c.subject)}</p><p class="small mute srch-meta"><span>${day(c.date)}</span> · <span>${esc(c.author)}</span> · <code>${esc(c.short)}</code> · ${stat(c)}${c.path !== file ? ` · <span class="srch-path">as ${esc(c.path)}</span>` : ''}</p>`
    + renderDiff(ops, { ctx: 3, empty: 'no line changed here (a rename or a binary file)' })
    + (truncated ? '<p class="small mute">The change is longer than 2 MB: cut here.</p>' : '') + '</div>';
}

/** a group's margin entry: short hash, author, date, subject; a button opening the commit in History (not committed yet: no button) */
const entry = g => UNCOMMITTED.test(g.hash) ? '<span class="bl-e small mute">not committed yet</span>'
  : `<button type="button" class="bl-e" data-act="src-commit" data-hash="${esc(g.hash)}" title="${esc(`${g.short} · ${g.author} · ${String(g.date ?? '').slice(0, 10)} · ${g.subject}`)}"><span class="bl-top"><code>${esc(g.short)}</code> <span class="mute">${day(g.date)}</span></span><span class="bl-who mute">${esc(g.author)}</span><span class="bl-subj">${esc(g.subject)}</span></button>`;

/** Blame: the file's lines numbered and highlighted as in the Code view (#srcl-N), a margin cell per group spanning its lines -> HTML */
export function blameView({ file, text, groups = [] }) {
  const lines = hlLines(text, langOf(file)), at = new Map(groups.map(g => [g.from, g])), inG = new Set();
  for (const g of groups) for (let i = g.from + 1; i <= g.to; i++) inG.add(i);
  const margin = n => at.has(n) ? `<td class="bl" rowspan="${at.get(n).to - n + 1}">${entry(at.get(n))}</td>` : inG.has(n) ? '' : '<td class="bl"></td>';
  return `<div class="codeview blame" id="srcview-blame"><table><tbody>${lines.map((h, i) => `<tr id="srcl-${i + 1}"${at.has(i + 1) ? ' class="bl-first"' : ''}>${margin(i + 1)}<td class="ln mute">${i + 1}</td><td class="lt"><code class="hljs">${h || ' '}</code></td></tr>`).join('')}</tbody></table></div>`;
}
