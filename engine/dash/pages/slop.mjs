// The Slop page: how fast the project's code grows, and what makes it smaller again. Its three views (subviews.mjs) are the parts of
// GET /api/slop (routes/slop.mjs; lib/slop/view.mjs makes the first two):
//   Growth  the code main gained in 7 days against the weekly limit, what moved it, the runs that wait for room, week by week, the functions over a cap
//   Chops   the one piece of old slop that goes next, with Start and Skip, and what became of the ones before
//   Rules   the rule ledger, the rule table with its switches, the linters
// It lists no findings: one of new code is its author's (`norn done` refuses until it is fixed or answered), and old slop goes one chop at a time.
// readable-text S6: a text of a run or a rule goes through the one inline renderer with the page's keys (px = pageProse), every id chip is idChip.
import { esc, int, plural, chip, goAttrs, fmtDate, nextTick } from '../cells.mjs';
import { bars, stack, lines, meter } from '../widgets.mjs';
import { subviewPage } from '../subviews.mjs';
import { idChip, pageProse, proseLine } from '../prose.mjs';

export const SLOP_SUBS = [['growth', 'Growth'], ['chops', 'Chops'], ['rules', 'Rules']];
const shortPath = p => String(p).replace(/\\/g, '/').split('/').slice(-2).join('/');
const help = (id, about, text) => `<details class="lhelp" id="${id}"><summary aria-label="${about}">?</summary><div class="small">${text}</div></details>`;
const settingBtn = (key, words) => `<button type="button" class="lnk" data-act="open-setting" data-setting="policy.slop.${key}">${esc(words)}</button>`;

// ---------- Growth ----------
const GROWTH_HELP = help('slop-growth-help', 'About this number', 'Added minus deleted lines of the code that main gained in the last 7 days, whoever merged them. Tests, docs and config do not count. Over the limit a queued run that would add new code waits; a repair, a chop and work that has begun go on. Removing code makes room, and so does time.');
const signed = n => `${n > 0 ? '+' : ''}${int(n)}`, md = day => day.slice(5);
/** GitHub's merge subject says the pull request and its branch: "#993 rework/files-table" */
const landing = subject => subject.replace(/^Merge pull request (#\d+) from [^/\s]+\//, '$1 ');
function heldList(G, px) {
  if (!G.held) return '<p class="small mute">Which runs wait is not known yet: the queue is being read.</p>';
  return G.held.length ? `<h3>${plural(G.held.length, 'run')} waiting for room</h3><ul class="srows" id="slop-held">${G.held.map(r => `<li>${idChip(r.id, px)} ${esc(r.label)}</li>`).join('')}</ul>` : '<p class="small mute">No queued run waits for it now.</p>';
}
function growthCard(G, px) {
  const { limit, net } = G, head = sub => `<h2>Code growth <span class="mute small">${sub}</span> ${GROWTH_HELP}</h2>`;
  if (net === null) return `<section class="card" id="slop-growth-card">${head('')}<p class="small">Main is not counted yet: ${nextTick(px.project)} does it.</p></section>`;
  const over = limit && net > limit;
  const room = !limit ? `<p class="small">No limit is set, so nothing holds new code back. ${settingBtn('growth_per_week', 'Set a limit')}</p>`
    : `${meter(Math.max(0, net), Math.max(limit, net), limit, over ? 'over' : '')}${over ? `<p class="small">New code waits until there is room. Repairs, chops and work that has begun go on.</p>${heldList(G, px)}` : ''}`;
  return `<section class="card" id="slop-growth-card">${head(`lines of code main gained, ${md(G.since)} to ${md(G.day)}`)}
    <p class="snet"><b class="big mono">${signed(net)}</b>${limit ? ` <span class="mute">of ${int(limit)}</span> ${over ? chip('bad', `${int(net - limit)} over the limit`) : chip('ok', `room for ${int(limit - net)}`)} ${settingBtn('growth_per_week', 'change the limit')}` : ''}</p>${room}
    ${G.moved.length ? `<h3>What moved it most <span class="mute small">${plural(G.n, 'landing')} in all</span></h3><ol class="smoved" id="slop-moved">${G.moved.map(l => `<li><b class="mono">${signed(l.net)}</b><span>${esc(landing(l.subject))}</span><span class="small mute">${md(l.day)}</span></li>`).join('')}</ol>` : '<p class="small mute">No landing changed the code in these days.</p>'}</section>`;
}
const weeksCard = ({ limit, weeks }) => (weeks.length < 2 ? '' : `<section class="card" id="slop-weeks-card"><h2>Week by week <span class="mute small">lines of code main gained${limit ? ' · the mark is the limit' : ''}</span></h2>${bars([...weeks].reverse().map(w => ({ label: `${md(w.from)} to ${md(w.to)}`, value: w.net, cls: limit && w.net > limit ? 'over' : '' })),
  { fmt: n => `${signed(n)}${limit && n > limit ? ' · over' : ''}`, max: Math.max(limit, ...weeks.map(w => w.net)), mark: limit || null, id: 'slop-weeks' })}</section>`);

// RM-42 S2: the structure chart (lib/slop/view.mjs structureOf: the daily's series) - functions over a cap per day, one line per cap,
// and the last day's numbers under it. It shows numbers only: nothing holds a merge by them.
const STRUCT_HELP = '<details class="lhelp" id="slop-structure-help"><summary aria-label="About this chart">?</summary><div class="small">Once a day the daily report measures every JavaScript code file: the functions over a cap (complexity 20, lines 80 of its own code, depth 4, params 6), their summed excess over the caps and the files over 1,500 code lines. A day it missed is filled from git. Numbers only: nothing holds a merge by them.</div></details>';
/** the count is named: the Tests page has a ratio of the same name over every line of the files */
const perCode = v => `${esc(v.toFixed(2))} (non-blank lines)`;
/** the card's line when there is no series to draw */
const noStructure = S => (!S ? 'No point yet: the next daily report stores one.' : S.error ? `The series could not be read: ${esc(S.error)}`
  : `Not measured: this counts the functions of JavaScript code files, and this project has none.${S.tests_per_code === null ? '' : ` Test lines per code line on ${esc(S.day)}: ${perCode(S.tests_per_code)}.`}`);
function structureCard(S) {
  const head = sub => `<h2>Structure over time <span class="mute small">${sub}</span> ${STRUCT_HELP}</h2>`;
  if (!S || S.error || S.none) return `<section class="card" id="slop-structure-card">${head('')}<p class="small mute">${noStructure(S)}</p></section>`;
  const l = S.last, files = l.files_over.length ? l.files_over.map(f => `<span class="mono">${esc(shortPath(f.file))}</span> ${int(f.lines)}`).join(', ') : 'none';
  return `<section class="card" id="slop-structure-card">${head(`functions over a cap, per day · since ${esc(S.days[0])}`)}
    ${S.days.length > 1 ? lines(S.series, { days: S.days, id: 'slop-structure', title: 'functions over a cap, per day', unit: 'functions' }) : ''}
    <p class="small sstruct" id="slop-structure-now">${esc(l.day)}: ${int(l.over_any)} of ${int(l.functions)} functions over a cap · summed excess ${int(l.excess)} · files over 1,500 code lines: ${files}${l.tests_per_code === null ? '' : ` · test lines per code line ${perCode(l.tests_per_code)}`}</p></section>`;
}

// ---------- Chops ----------
const chopHelp = days => help('slop-chop-help', 'About chops', `A chop is one run that takes one piece of old slop out, with the whole codebase in view: code that never runs, the same job in many places, or a file that keeps needing fixes. Norn picks it by code, which is a hint only: the run checks it first, and "kept", with the reason, is a good end. A chop lands only when its tests pass and it leaves less code. You are asked only when it would take a feature away. A piece started or skipped is not picked again for ${int(days)} days.`);
/** an act under way, on its button: from the tap on (slop-acts.mjs), then on every paint until it has ended (acting) */
export const CHOP_DOING = { find: 'looking ...', start: 'starting ...', skip: 'skipping ...' };
function nextChop({ looked, wait, busy, acting, week, quiet_days: days }, px) {
  const t = looked?.target, blind = looked?.why?.length ? `<p class="small mute">Not looked at: ${looked.why.map(w => proseLine(w, px)).join(' · ')}</p>` : '';
  const chopBtn = (act, words, on, cls = '') => `<button type="button" class="${cls}" data-act="slop-chop" data-do="${act}"${on ? ` data-target="${esc(on.key)}"` : ''}${acting ? ' disabled' : ''}>${act === acting ? CHOP_DOING[act] : words}</button>`;
  const body = !looked ? `<p class="small">Norn has not looked for one yet: the next daily report does.</p><div class="sacts">${chopBtn('find', 'Look now')}</div>`
    : !t ? `<p class="small">${chip('ok', 'none found')} at the look of ${fmtDate(looked.at)}.</p><div class="sacts">${chopBtn('find', 'Look again')}</div>`
    : `<p id="slop-target">${chip('open', t.label)} ${proseLine(t.words, px)}</p>${looked.refused ? `<p class="small">${chip('warn', 'not started')} ${proseLine(looked.refused, px)}</p>` : ''}
    <p class="small mute">${wait ? `It waits: ${esc(wait)}.` : 'It starts by itself with the next daily report.'}</p>
    <div class="sacts">${busy ? '' : chopBtn('start', 'Start now', t, 'primary')} ${chopBtn('skip', 'Skip', t)} ${chopBtn('find', 'Look again', null, 'ghost')}</div>`;
  return `<section class="card" id="slop-chop-card"><h2>Next chop <span class="mute small">${week ? `up to ${int(week)} in 7 days start by themselves` : 'none starts by itself'}</span> ${chopHelp(days)}</h2>${body}${blind}<p class="small">${settingBtn('chops_per_week', 'Change how many start by themselves')}</p></section>`;
}
const tookOut = net => (net === null ? '' : net < 0 ? chip('ok', `${int(-net)} lines of code out`) : chip('warn', `${signed(net)} lines of code`));
const chopRow = (s, px) => `<li><div>${proseLine(s.words, px)} ${tookOut(s.net)}</div>
  <div class="small mute">${esc(s.label)} · started ${fmtDate(s.at)}${s.by === 'tick' ? '' : ` by ${esc(s.by)}`} · ${idChip(`L:${s.lane}`, px, { label: s.lane })} ${idChip(s.run, px)}${s.line ? ` · ${esc(s.line)}` : ''}</div>${s.said ? `<div class="small">${proseLine(s.said, px)}</div>` : ''}</li>`;
const chopsBefore = ({ started, skipped }, px) => (!started.length && !skipped.length ? '' : `<section class="card" id="slop-chops-card"><h2>Chops so far <span class="mute small">${int(started.length)} started · ${int(skipped.length)} skipped</span></h2>
  ${started.length ? `<ul class="srows" id="slop-chops">${started.map(s => chopRow(s, px)).join('')}</ul>` : ''}${skipped.length ? `<details class="small" id="slop-skipped"><summary>Skipped (${int(skipped.length)})</summary><ul class="srows">${skipped.map(s => `<li><div>${proseLine(s.words, px)}</div><div class="mute">${esc(s.label)} · skipped ${fmtDate(s.at)} by ${esc(s.by)}: ${proseLine(s.why, px)}</div></li>`).join('')}</ul></details>` : ''}</section>`);

// ---------- Rules ----------
// slop-rules-ui S1 (RM-39): the rule table - every rule of the project, an off one too: its level built-in / here / on the PR job (a patch
// or a P- rule holds on this machine only), what overrides.json changes, its new findings in 30 days and the waivers in force. A model
// row says what the authors did with its findings (host.mjs handedOf). S2: each row's Change is the switch (data-act
// slop-rule: POST /api/guarantor with the owner's why) - on / watch / off and the level; the server writes one decision, then overrides.json.
const RULES_HELP = '<details class="lhelp" id="slop-rules-help"><summary aria-label="About the rule table">?</summary><div class="small">Every rule of this project, an off one too. Its level is the one its findings get; brackets name the kinds of finding with another level, and the languages in whose files it only watches. A rule that is on and fails while it runs holds the merge whatever its level; a model rule does not, a growth rule only at BLOCK. Change sets a rule here: on, watch (it reports, never holds) or off, and its level, which is then the level of every finding of the rule; each change asks your reason and is a decision. History lists those decisions per rule; Undo puts a change back, as a new decision. A rule file edited outside Norn says so on its rows until you Accept the edit. Here means this machine: a change and a project rule (P-) hold only here; the PR job runs the built-in files, or the project\'s slop-rules.json at main where it has one, another home its own copy. A finding of a model rule goes to the run that wrote the code, which fixes it or answers it; the row counts both: many answers and few fixes say the rule is often wrong.</div></details>';
const RULE_STATE = { on: 'ok', watch: 'idle', off: 'parked' };
const RULE_LEVELS = ['BLOCK', 'WARN', 'TREND', 'LIST'];   // lib/slop/check.mjs LEVELS (a page module loads no node code)
// a row's Change: the other two states, then each level some finding of the rule does not have (its state kept), and from a level set here back to a file with more than one; data-from / data-was are what the row shows (stale: 409)
const ruleSet = r => { const btn = (to, label, level) => `<button class="lnk small" data-act="slop-rule" data-id="${esc(r.id)}" data-from="${esc(r.state)}" data-was="${esc(r.level)}" data-to="${esc(to)}"${level ? ` data-level="${esc(level)}"` : ''}>${esc(label)}</button>`;
  return `<details class="srule-set small"><summary>Change</summary>${['on', 'watch', 'off'].filter(s => s !== r.state).map(s => btn(s, s === 'on' ? 'switch on' : s === 'watch' ? 'watch only' : 'switch off')).join(' ')} · ${RULE_LEVELS.filter(l => RULE_LEVELS.some(x => x !== l && r.level.includes(x))).map(l => btn(r.state, l, l)).join(' ')}${r.patch.includes('level') && !RULE_LEVELS.includes(r.base) ? ' ' + btn(r.state, "the file's own levels", 'none') : ''}</details>`; };
// S3 (lib/slop/rulestore.mjs): a rule file edited by hand says so on its rows with the day (Accept: one decision with the difference); a
// row opens its history - each decision in order, who, before -> after, why - with Undo on a change (data-act slop-store, POST
// /api/slop/rules); before the first run one Record as found. F = the part's files (storeView)
const storeBtn = (label, a) => `<button class="lnk small" data-act="slop-store"${Object.entries(a).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}>${esc(label)}</button>`;
const HIST_WHAT = { found: 'as found', change: 'changed', undo: 'undone', accept: 'hand edit accepted', install: 'installed' };
const ruleEdited = (r, F) => { const e = F?.edited?.[r.id]; return e ? ` <span class="srule-edit">${chip('warn', `edited by hand${e.at ? ` ${fmtDate(e.at)}` : ''}`)} ${storeBtn('Accept', { store: 'accept', file: e.file })}</span>` : ''; };
function ruleHist(r, F) {
  const h = F?.history?.[r.id];
  if (!h?.length) return '';
  const li = e => `<li><span class="mono">${esc(e.dec)}</span> ${fmtDate(e.at)} · ${esc(e.by)} · ${esc(HIST_WHAT[e.what] ?? e.what)}${e.cite ? ` · made by <span class="mono">${esc(e.cite)}</span>` : ''}: <span class="mono">${esc(e.from)}</span> → <span class="mono">${esc(e.to)}</span>${e.why ? ` <span class="mute">${esc(e.why)}</span>` : ''}${e.undo ? ' ' + storeBtn('Undo', { store: 'undo', id: r.id, dec: e.dec }) : ''}</li>`;
  return `<details class="srule-hist small" id="slop-hist-${esc(r.id)}"><summary>History (${int(h.length)})${F.made?.[r.id] ? ` · made by ${esc(F.made[r.id])}` : ''}</summary><ol>${h.map(li).join('')}</ol></details>`;
}
// the store's line above the table: Record as found before the first run; a hand edit with no row of its own (a P- file removed)
function storeLine(rows, F) {
  if (!F) return '';
  if (!F.recorded) return `<p class="small" id="slop-store">The rule files have no history yet on this machine. ${storeBtn('Record as found', { store: 'found' })} <span class="mute">(one decision; after it a hand edit shows here)</span></p>`;
  const ids = new Set(rows.map(r => r.id)), loose = (F.notices || []).filter(n => !n.rules.some(id => ids.has(id)));
  return loose.length ? `<p class="small" id="slop-store">${loose.map(n => `${chip('warn', `${n.file} edited by hand${n.at ? ` ${fmtDate(n.at)}` : ' (removed)'}`)} ${storeBtn('Accept', { store: 'accept', file: n.file })}`).join(' ')}</p>` : '';
}
const came = h => `${int(h.n)} to the author: ${int(h.fixed)} fixed, ${int(h.answered)} answered${h.open ? `, ${int(h.open)} open` : ''}`;
function rulesTable(rows = [], F = null) {
  if (!rows.length) return '';
  const own = rows.filter(r => r.source === 'project').length, patched = rows.filter(r => r.patch.length).length;
  const row = r => `<tr id="slop-rule-${esc(r.id)}"${r.patch.length ? ' class="patched"' : ''}><td><b class="mono">${esc(r.id)}</b> ${esc(r.title)} <span class="small mute">${esc(r.kind)} · ${esc(r.source)}</span></td>
    <td>${chip(RULE_STATE[r.state], r.here)}${r.levels === r.here ? '' : ` <span class="small">${esc(r.levels)}</span>`}${r.patch.length ? ' ' + chip('warn', `patch: ${r.patch.join(', ')}`) : ''}${ruleEdited(r, F)}${ruleSet(r)}${ruleHist(r, F)}</td>
    <td class="small">${int(r.found)} new in 30 d${r.waivers ? ` · ${plural(r.waivers, 'waiver')}` : ''}${r.handed ? ` · ${came(r.handed)}` : ''}</td></tr>`;
  return `<section class="card" id="slop-rules-card"><h2>The rules <span class="mute small">${plural(rows.length, 'rule')} · ${int(rows.length - own)} built-in, ${int(own)} project · ${int(patched)} patched</span> ${RULES_HELP}</h2>${storeLine(rows, F)}<div class="tablecard"><table id="slop-ruletable" class="srules"><thead><tr><th>Rule</th><th>Level</th><th>30 days</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div></section>`;
}
// NORN-DASH-1123 item 8: the Linters section of the Rules view (lib/slop/linters.mjs) - per tool its pinned version, lock and the rules that
// run it, its own rules by level ('*' = every other rule), the open findings per rule and the could-not-run findings with their why
const LINT_LV = { BLOCK: 'bad', WARN: 'warn', TREND: 'idle', LIST: 'idle', shadow: 'idle' };
const lintNames = xs => xs.map(x => (x === '*' ? '<i>every other rule (*)</i>' : `<span class="mono">${esc(x)}</span>`)).join(' ');
function lintersCard(L, px) {
  if (!L?.tools?.length) return '';
  const tool = t => `<li class="lint-tool" id="slop-lint-${esc(t.tool)}"><div><b>${esc(t.tool)} ${esc(t.version ?? 'not pinned')}</b> <span class="small mute">(tools/${esc(t.set)}${t.lock ? `, lock ${esc(t.lock.slice(0, 8))}` : ''} · ${t.rules.length === 1 ? 'rule' : 'rules'} ${esc(t.rules.join(', ') || 'none')})</span>
    <span class="small">${chip(t.open.n ? 'warn' : 'ok', `${int(t.open.n)} open`)} ${chip(t.could_not_run.length ? 'bad' : 'ok', `could not run: ${int(t.could_not_run.length)}`)}</span></div>
    <dl class="lint-levels small">${Object.entries(t.levels).filter(([, xs]) => xs.length).map(([lv, xs]) => `<dt>${chip(LINT_LV[lv], lv)}</dt><dd>${lintNames(xs)} <span class="mute">(${int(xs.length)})</span></dd>`).join('')}</dl>
    ${t.open.n ? `<div class="small">${Object.entries(t.open.by).map(([r, n]) => `<span class="mono">${esc(r)}</span> × ${int(n)}`).join(' · ')}</div>` : ''}
    ${t.could_not_run.length ? `<ul class="small lint-cnr">${t.could_not_run.map(c => `<li>${chip('bad', 'could not run')} <span class="mono">${esc(c.rule)}</span>${c.branch ? ` on ${esc(c.branch)}` : ''}: ${proseLine(c.why, px)}</li>`).join('')}</ul>` : ''}</li>`;
  return `<section class="card" id="slop-linters"><h2>Linters <span class="mute small">the pinned tools the rules run, by level</span></h2><ul class="lint-tools">${L.tools.map(tool).join('')}</ul></section>`;
}
const ledgerCard = L => `<section class="card" id="slop-ledger-card"><h2>The rule ledger <span class="mute small">every must / never rule by how it is enforced</span></h2>${L ? `${stack([['prose', 'prose only'], ['repeated', 'repeated'], ['enforced', 'enforced'], ['retired', 'retired']].map(([key, label]) => ({ key: 'rl-' + key, label, value: L[key] ?? 0 })), { id: 'slop-ledger' })}
  <div class="small">${chip(L.prose ? 'warn' : 'ok', `${L.prose ?? 0} prose only`)} rules that no hook, test or gate enforces · <button class="lnk" id="slop-docs-rules" ${goAttrs({ tab: 'docs', sub: 'rules' })}>every rule (Docs › Rules)</button> · <button class="lnk" ${goAttrs({ tab: 'context', sub: 'checks' })}>the file checks, audits and said-again cards (Context › checks)</button></div>` : '<p class="small mute">The rule ledger is not scanned yet.</p>'}</section>`;

const OFF = `<section class="card" id="slop-off"><p>SloppaChoppa is off for this project: its code is not checked or counted, nothing waits for room and no chop starts. ${settingBtn('enabled', 'Switch it on in Settings')}</p></section>`;
const VIEWS = {
  growth: (G, px) => growthCard(G, px) + (G.net === null ? '' : weeksCard(G)) + structureCard(G.structure),
  chops: (C, px) => nextChop(C, px) + chopsBefore(C, px),
  rules: (R, px) => ledgerCard(R.ledger) + rulesTable(R.table, R.files) + lintersCard(R.linters, px),
};
/** d = { project, slop (SloppaChoppa on for it), sub, [sub]: its part } */
export const slopPage = (d, ctx) => subviewPage('slop', { title: 'Slop', views: SLOP_SUBS, active: d.sub, body: !d.slop && d.sub !== 'rules' ? OFF : VIEWS[d.sub](d[d.sub], pageProse(ctx, d.project)) });
