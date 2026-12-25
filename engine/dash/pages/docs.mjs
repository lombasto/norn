// The Docs page (moved from ui.mjs, ui-context-docs): the one reader - the side list of the instruction files the scan finds and the project's
// own docs (docparts.mjs), and the open file Rendered or Source with its paragraph strip and its findings. ui.mjs keeps the dispatch line.
import { renderMarkdown, renderUnits } from '../docs.mjs';
import { esc, fin, int, plural, chip, fmtTime, fmtDate, goAttrs, filterChips } from '../cells.mjs';
import { subMore, subviewPage } from '../subviews.mjs';
import { findingsByLine, fileLines, lineUnits, unitSource, PARSED, expandAges, litOf, DOCS_SUBS, RULE_SHOW, showRules } from '../docparts.mjs';
import { whoLoads, gotIt, loadWord, dayScope } from '../../lib/instrwords.mjs';
import { LIVE } from '../../lib/runchain.mjs';
import { tk, INS_CHIP, memGauge, scopeLine } from './context.mjs';
import { SEV_CHIP, baseName } from '../cards.mjs';
import { idChip, pageProse, proseLine } from '../prose.mjs';

// META-UX-BUILD S3 (REPORT s.2): Docs = the one reader. doc-findings-view H3 (PLAN-HOMES s.3): one subviewPage, three views (&sub=):
// Files = the side list of the instruction files the scan finds + the project's own docs as a tree by home (docparts.mjs; each group capped, "show
// more"; in a folder: each folder once, its files one indent under it) and the open file Rendered or Source; Rules = every rule once
// (part=rules); Guarantors = every check that backs a rule once (part=guarantors). The summary numbers sit once under the view switch.
// A wide screen shows list + reader; a phone shows the list, a tap opens the reader with Back (index.html: the file is in the URL, &doc=).
const NOT_MEASURED = 'not measured';
// a project without a register, or with one that does not load: its rules have checks that nothing ties to them, so the page says that and not "none" (summary.unchecked null)
const noRegister = d => d.summary?.unchecked === null;
const NO_REGISTER = d => (d.summary?.register_broken ? 'the register does not load: which check backs which rule is not known' : 'no register says yet which check backs which rule');
function docsNumbers(s) {
  if (!s) return [];
  return [{ n: fin(s.worker_files) ? tk(s.worker_files) : NOT_MEASURED, label: 'tokens of instruction files a worker starts with' }, { n: int(s.rules), label: 'rules' },
    s.unchecked === null ? { n: 'not known', label: `which check backs which rule: ${s.register_broken ? 'the register does not load' : 'no register says it yet'}` } : { n: int(s.unchecked), label: 'rules with no guarantor that is on', cls: s.unchecked ? 'warn' : '' },
    { n: s.broken === null || s.broken === undefined ? NOT_MEASURED : int(s.broken), label: 'rules broken in 30 days' }];
}
const docsWait = d => (d.pending ? `<div class="small" id="docs-pending" style="margin:0 0 6px">${chip('run', 'refreshing')} <span class="mute">the first scan of the instruction files is running: they join this list when it lands</span></div>`
  : d.error ? `<div class="small" style="margin:0 0 6px">${chip('bad', 'scan failed')} <span class="mute">${esc(d.error)}</span></div>` : '');
const viewCount = (d, k) => (k === 'files' ? d.files : k === 'rules' ? d.summary?.rules : undefined);
export function docs(d, ctx) {
  const now = ctx.now ?? Date.now(), sub = DOCS_SUBS.some(([k]) => k === d.sub) ? d.sub : 'files';
  const body = sub === 'rules' ? docsRules(d, ctx.docShow) : sub === 'guarantors' ? docsGuarantors(d, now) : docsFiles(d, { ...ctx, now });
  return subviewPage('docs', { title: 'Docs', lead: docsWait(d), numbers: docsNumbers(d.summary), views: DOCS_SUBS.map(([k, label]) => [k, label, viewCount(d, k)]), active: sub, body });
}
// Files: the tree by home - a group per home, an in-a-folder file under its folder's line (one indent level); a row shows tokens, age, its
// rules and its findings; a note its index line's "when"
const AGE_WORD = a => (a === null || a === undefined ? '' : a < 7 ? 'under 7 d' : a < 30 ? '7-30 d' : 'over 30 d');
function docsFiles(d, ctx) {
  const sel = d.doc?.key ?? d.file;
  const row = r => `<li${r.folder ? ' class="dind"' : ''}><button class="docfile${r.key === sel ? ' sel' : ''}" id="docf-${esc(r.key)}" data-act="doc-open" data-docfile="${esc(r.key)}" aria-current="${r.key === sel}" title="${esc(r.path)}"${r.exists ? '' : ' disabled'}>
    <span class="dfname">${esc(r.name)}${r.note ? ` <span class="mute small">(${esc(r.note)})</span>` : ''}${r.linked === 0 ? ` ${chip('warn', 'in no index')}` : ''}${r.exists ? '' : ` ${chip('bad', 'missing')}`}${r.when ? `<span class="small mute dfwhen">when: ${esc(r.when)}</span>` : ''}</span>
    ${r.rules ? `<span class="mute small dfrules">${int(r.rules)} rule${r.rules === 1 ? '' : 's'}</span>` : ''}${r.findings ? `<span class="gchip" title="${esc(`${r.findings} finding${r.findings === 1 ? '' : 's'} on this file`)}">${chip('warn', `${int(r.findings)} finding${r.findings === 1 ? '' : 's'}`)}</span>` : ''}<span class="mute small dftk"${r.age_days === null || r.age_days === undefined ? '' : ` title="${esc(`changed ${r.age_days} d ago`)}"`}>${r.tokens === null || r.tokens === undefined ? '' : tk(r.tokens)}${AGE_WORD(r.age_days) ? ` · ${AGE_WORD(r.age_days)}` : ''}</span></button></li>`;
  const rows = g => g.rows.map((r, i) => `${r.folder && r.folder !== g.rows[i - 1]?.folder ? `<li class="docfold small mono">${esc(r.folder)}/</li>` : ''}${row(r)}`).join('');
  const grp = g => `<div class="docgrp" id="docs-g-${esc(g.id)}"><h4 class="small"><span>${esc(g.label)}</span><span class="mute">${int(g.n)}</span></h4>${g.id === 'memory' && d.memory ? memGauge(d.memory, 'docs-memory') : ''}
    <ul>${rows(g)}</ul>${subMore(g.rows.length, g.n)}</div>`;
  const list = `<div class="card doclist" id="docs-list" role="navigation" aria-label="Files">${(d.groups || []).map(grp).join('') || '<p class="small mute">no files yet</p>'}</div>`;
  const reader = !d.file ? '<p class="small mute" id="docs-none">Pick a file on the left.</p>' : d.parts_loading ? `<p class="small mute" id="docs-loading">${chip('idle', 'loading')} the file ...</p>` : d.doc ? docReader(d.doc, ctx, d) : '';
  return `<div class="small mute" id="docs-files-lead">the instruction files the scan finds${(d.groups || []).some(g => g.id === 'project') ? ", and the project's own docs" : ''} · ${plural(d.files ?? 0, 'file')}${d.above ? `, and ${int(d.above)} from ${d.above === 1 ? 'a folder' : 'folders'} above` : ''} · by home: every run, in a folder, on demand, then the rest</div>
   <div class="docsplit${d.picked ? ' picked' : ''}" id="docs-split">${list}<section class="docread" id="docs-reader">${reader}</section></div>`;
}
// Rules: every rule once (docparts rulesPart; broken first, then unchecked, then most tokens per day). Its home is a chip that opens the
// reader at the line (the Files view, &doc= + &line=: the line drawn in focus); delivery in words; its guarantor or none (DEC-b-303: an
// unregistered rule is unchecked, its found enforcement shown as found, not registered). At 390 px the table is stacked rows (context.css).
// broken by state: null = no rule's guarantor leaves a record (not measured), 0 = measured and none broke
const SHOW_EMPTY = { unchecked: (c, d) => (c.unchecked === null ? NO_REGISTER(d) : 'every rule has a guarantor that is on'), broken: c => (c.broken === null || c.broken === undefined ? 'not measured: no rule has a hook or slop guarantor that leaves a record' : 'no rule broke in 30 days'), costly: 'no rule costs tokens per day yet (no file loads measured)', cold: 'no rule sits in a cold section' };
// H6c: a register row with no guarantor offers "Propose a guarantor" (data-act rule-propose: POST /api/docs/propose, ONE read-only run); once
// asked, the row shows where its proposal is (d.proposals, docparts proposeStates): its run queued / running, its answer being checked, the
// card to decide on Guarantors, or the last answer that kept none (the act again). One proposal at a time: while one is in flight the act on
// another row is shown disabled, naming that run
const PROPOSE_WORDS = { queued: 'queued', running: 'running', checking: 'ended: its answer is checked on the next tick' };
function proposeCell(r, x, live) {
  if (x?.state === 'card') return ` <button class="lnk small dprop-go" ${goAttrs({ tab: 'docs', sub: 'guarantors' })} title="the proposal's card: install it or discard it">proposed ${esc(x.id ?? '')}: decide on Guarantors</button>`;
  if (x && PROPOSE_WORDS[x.state]) return ` <span class="small dprop-run">${chip(x.state === 'checking' ? 'idle' : 'running', `proposing · ${x.run}`)} ${esc(PROPOSE_WORDS[x.state])}</span>`;
  const last = x ? ` <span class="small mute">last proposal ${esc(x.run)}: ${esc(x.state)}${x.why ? ` (${esc(x.why)})` : ''}</span>` : '';
  return ` <button class="lnk small" data-act="rule-propose" data-id="${esc(r.id)}"${live ? ` disabled title="${esc(`${live} is proposing for another rule: one proposal at a time`)}"` : ' title="one read-only run proposes a check for this rule; its card comes on Guarantors and nothing is installed before you decide"'}>Propose a guarantor</button>${last}`;
}
const NEEDS = { hook: 'a hook', slop: 'a slop rule', test: 'a test', ci: 'a CI job' };
function guarCell(r, d = {}) {
  if (r.g) return `${chip(r.g.state === 'on' ? 'ok' : 'warn', `${r.g.kind} · ${r.g.state}`)} <span class="small mono">${esc(r.g.ids.join(', '))}</span>`;
  return `${d.unknown ? chip('idle', 'not known') : chip('warn', 'none')}${r.needs ? ` <span class="small mute" title="the register names the kind of check, and no check yet">needs ${NEEDS[r.needs]}</span>` : ''}${r.found ? ` <span class="small mute" title="the scan finds it; no register row names it">found, not registered: ${esc(r.found)}</span>` : ''}${r.propose ? proposeCell(r, d.proposals?.[r.id], d.live) : ''}`;
}
const homeChip = r => (r.home.key ? `<button class="lnk dhome" ${goAttrs({ tab: 'docs', ins: r.home.key, line: r.home.line })} title="open it in the reader at its line">${chip('idle', `${r.home.name}${r.home.line ? `:${r.home.line}` : ''}`)}</button>`
  : chip('idle', r.home.name || 'no home'));
// what a rule's checks stopped, and what one in watch saw: it stops nothing, so 9 of one rule's 16 breaches were in no count
const breaksOf = r => (r.breaks === null || r.breaks === undefined ? NOT_MEASURED : [(r.breaks || !r.would) && int(r.breaks), r.would && `${int(r.would)} seen in watch`].filter(Boolean).join(' + '));
const ruleTr = d => r => `<tr class="drule" id="drule-${esc(r.id)}"><td class="drtext"><span class="small mono mute">${esc(r.id)}</span> ${esc(r.text)}${r.said ? ` ${chip('bad', `said again ${r.said}x`)}` : ''}${r.homes > 1 ? ` ${chip('warn', `in ${r.homes} places`)}` : ''}${r.cold ? ` ${chip('warn', 'cold')}` : ''}</td>
  <td data-k="home">${homeChip(r)}</td><td class="small" data-k="delivered">${esc(r.deliver)}</td><td data-k="guarantor">${guarCell(r, d)}</td>
  <td class="small mute" data-k="breaks 30 d">${breaksOf(r)}</td><td class="num" data-k="tokens / day">${r.tokens_day === null || r.tokens_day === undefined ? '-' : tk(r.tokens_day)}${scopeLine(r.scope)}</td></tr>`;
function docsRules(d, want) {
  const P = d.rules;
  if (!P) return `<p class="small mute" id="docs-rules-none">${d.pending ? 'the first scan is running: the rules come with it' : 'The rule ledger is not scanned yet.'}</p>`;
  const show = RULE_SHOW.some(([k]) => k === want) ? want : 'all', uncounted = P.counts[show] === null, xs = uncounted ? [] : showRules(P.rules, show);
  const live = Object.values(d.proposals || {}).find(x => LIVE.includes(x.state))?.run ?? null;   // H6c: the one proposal in flight
  const chips = filterChips('Show rules', RULE_SHOW.map(([k, w]) => ({ act: 'docs-show', data: { show: k }, text: w, n: P.counts[k] ?? undefined, on: k === show, title: P.counts[k] !== null ? undefined : k === 'unchecked' ? NO_REGISTER(d) : NOT_MEASURED })));
  return `${draftCard(d.draft)}<div class="filters" id="docs-rule-show">${chips}</div>
   <div class="tablecard" id="docs-rules"><h3>Rules <span class="mute small">every rule once · its home opens the reader at its line${uncounted ? '' : ` · ${show === 'all' ? `${int(P.n)} rules` : `${int(xs.length)} ${esc(RULE_SHOW.find(([k]) => k === show)[1])}`}`}</span></h3>
   ${xs.length ? `<div class="inswrap"><table class="instab drules" id="docs-rules-table"><thead><tr><th>rule</th><th>home</th><th>delivered</th><th>guarantor</th><th>breaks 30 d</th><th>tokens / day</th></tr></thead><tbody>${xs.map(ruleTr({ proposals: d.proposals, live, unknown: noRegister(d) })).join('')}</tbody></table></div>`
    : `<p class="small mute" style="padding:0 12px" id="docs-rules-empty">${esc((typeof SHOW_EMPTY[show] === 'function' ? SHOW_EMPTY[show](P.counts, d) : SHOW_EMPTY[show]) ?? 'no rule')}</p>`}
   ${P.n > P.rules.length ? `<p class="small mute" style="padding:0 12px">showing ${int(P.rules.length)} of ${int(P.n)} rules</p>` : ''}</div>`;
}
// Guarantors: every check that backs a rule, once - what it stops, who it binds, its state (on / watch / off / gone), the rules it backs, what
// it stopped (a watching hook: would have stopped) or a slop rule's breaks, as Rules counts them, and its findings in watch, in 30 days
// and when last; a test or a CI job leaves no record: not measured. A check no rule explains is a row with that mark. H4b: its switch (data-act
// guarantor-switch: POST /api/guarantor, the owner's why asked first); off is watch for a PH- rule, so it keeps measuring.
const G_CHIP = { on: 'ok', watch: 'warn', off: 'idle', gone: 'bad' };
const G_NONE = 'none in 30 days';
const stoppedOf = g => { const said = g.kind === 'slop' ? [g.stopped && plural(g.stopped, 'break'), g.would && `${plural(g.would, 'finding')} in watch`] : [g.stopped && `stopped ${int(g.stopped)}`, g.would && `would have stopped ${int(g.would)}`];
  return said.some(Boolean) ? `${said.filter(Boolean).join(', ')} in 30 days` : `<span class="mute">${g.stopped === null ? NOT_MEASURED : G_NONE}</span>`; };
const SWITCH_THEN = { watch: '; it keeps recording what it would have stopped', off: '; off, it records nothing' };
const switchOf = g => (g.to ? ` <button class="lnk small" data-act="guarantor-switch" data-id="${esc(g.id)}" data-from="${esc(g.state)}" data-to="${esc(g.to)}" title="${esc(`switch ${g.id} ${g.to}: one file and one decision with your why${SWITCH_THEN[g.to] ?? ''}`)}">${g.to === 'on' ? 'switch on' : `switch to ${esc(g.to)}`}</button>` : '');
// doc-findings-view H6 (PLAN-HOMES s.4): a checked guarantor proposal is ONE card above the table - the rule, the guarantor in plain words,
// its fixture result, "would have stopped N of the last 50 merges" (a slop rule), Install off (watch) / Install on (only an exact-match hard
// stop, Q1 = A) / Discard. Its buttons are the switch's (data-act guarantor-switch, from proposed): the owner's why, one decision, the rule
// file and the row's link written by the server. The register draft's card (Rules) is the same: Apply / Discard (id register, from drafted).
const ACT_WORD = { watch: 'Install off (watch)', on: 'Install on', discard: 'Discard', apply: 'Apply' };
const actBtn = (id, from, to) => `<button class="${to === 'discard' ? 'lnk small' : 'btn small'}" data-act="guarantor-switch" data-id="${esc(id)}" data-from="${from}" data-to="${to}">${ACT_WORD[to]}</button>`;
const proposalCard = c => `<div class="card dprop" id="dprop-${esc(c.id)}"><h3>Proposed guarantor <span class="mono small">${esc(c.id)}</span> <span class="mute small">for ${esc(c.row)}</span></h3>
  <p class="small">"${esc(c.quote)}"</p><p class="small">${esc(c.what)}</p><p class="small mute">fixture: ${esc(c.fixture)}${c.would ? ` · ${esc(c.would)}` : ''}</p>
  <div class="row">${c.actions.map(a => actBtn(c.id, 'proposed', a)).join(' ')}</div></div>`;
function draftCard(r) {
  if (!r) return '';
  const tr = w => `<li class="small"><span class="mono">${esc(w.id)}</span> · ${esc(w.class)}${w.guarantor ? ` · ${esc(w.guarantor.kind)} ${esc(w.guarantor.ids.join(', '))}` : ''} · ${esc(w.source)}: "${esc(w.text)}"</li>`;
  // the draft is a photo of the files it quotes: what they no longer say is not in its counts, and Apply leaves it out (fixer.mjs draftNow)
  const now = (n, of, w) => `${int(n)} of its ${int(of)} ${w}`, any = r.rows + r.prose > 0, changed = r.rows < r.of.rows || r.prose < r.of.prose;
  return `<div class="card dprop" id="docs-reg-draft"><h3>Register draft <span class="mute small">${fmtDate(r.at)} · ${int(r.rows)} new rows · ${int(r.prose)} prose sentences${r.dropped.length ? ` · ${int(r.dropped.length)} dropped by the check` : ''}</span></h3>
  <ul>${r.sample.map(tr).join('')}</ul>${r.dropped.length ? `<p class="small mute">dropped: ${esc(r.dropped.slice(0, 5).map(x => `${x.id} (${x.why})`).join('; '))}</p>` : ''}
  ${changed ? `<p class="small">What it quotes has changed since: ${now(r.rows, r.of.rows, 'rows')} and ${now(r.prose, r.of.prose, 'prose sentences')} still stand. ${any ? 'Apply adds only those.' : 'Nothing is left to apply.'}</p>` : ''}
  <p class="small mute">Apply adds the rows to the project's register (Norn's file); nothing in the repository changes.</p><div class="row">${any ? `${actBtn('register', 'drafted', 'apply')} ` : ''}${actBtn('register', 'drafted', 'discard')}</div></div>`;
}
function docsGuarantors(d, now) {
  const G = d.guarantors;
  if (!G) return `<p class="small mute" id="docs-guar-none">${d.pending ? 'the first scan is running: the guarantors come with it' : 'The rule ledger is not scanned yet.'}</p>`;
  const tr = g => `<tr class="dguar" id="dguar-${esc(`${g.kind}-${g.id}`)}"><td><b>${esc(g.kind)}</b> <span class="mono small">${esc(g.id)}</span>${g.unexplained ? ` ${chip('warn', 'no rule explains it')}` : ''}</td>
    <td class="small" data-k="stops">${esc(g.what)}</td><td class="small" data-k="binds">${esc(g.binds)}</td><td data-k="state">${chip(G_CHIP[g.state] ?? 'idle', g.state)}${switchOf(g)}</td>
    <td class="small" data-k="backs">${g.n ? `<b>${int(g.n)}</b> ${esc(g.rules.join(', '))}${g.n > g.rules.length ? ' ...' : ''}` : '<span class="mute">none</span>'}</td><td class="small" data-k="stopped">${stoppedOf(g)}</td><td class="small mute" data-k="last fired">${g.last ? esc(fmtTime(g.last, now)) : g.stopped === null ? NOT_MEASURED : G_NONE}</td></tr>`;
  return `${(d.proposals || []).map(proposalCard).join('')}<div class="tablecard" id="docs-guarantors"><h3>Guarantors <span class="mute small">every check that backs a rule, once · ${noRegister(d) ? NO_REGISTER(d) : `${int(G.length)} checks`}</span></h3>
   ${G.length ? `<div class="inswrap"><table class="instab drules" id="docs-guar-table"><thead><tr><th>check</th><th>stops</th><th>binds</th><th>state</th><th>rules it backs</th><th>stopped, 30 d</th><th>last fired</th></tr></thead><tbody>${G.map(tr).join('')}</tbody></table></div>`
    : noRegister(d) ? '' : '<p class="small mute" style="padding:0 12px">no register row names a guarantor yet</p>'}</div>`;
}

// META-TEND P5 (REPORT 5.3 view 4): per file - a strip of its paragraphs (width = tokens) coloured by age, with read and cite marks.
// A file the harness loads by itself (every session, a check-in, the chat, a role, a run that reads in its folder) is read whole on every
// load, so each of its paragraphs is read: its loads per day say how often (bug 4: such a file said "read 0x" on every line - a tool read
// is the only read counted)
const AGE_BANDS = [[7, 'age-new', 'under 7 d'], [30, 'age-mid', '7-30 d'], [Infinity, 'age-old', 'over 30 d']];
const NO_LOADS = 'loads a day not measured';
const autoLoaded = f => !!f.load && !['on-demand', 'source'].includes(f.load) && !(f.load === 'session' && f.standing_tokens < f.tokens);
function insStrip(f) {
  if (!f.paras?.length) return '';
  const tot = f.paras.reduce((n, p) => n + Math.max(1, p.tokens), 0), ev = f.evidence, auto = autoLoaded(f), lpd = fin(f.loads_day) ? `~${f.loads_day} loads a day` : NO_LOADS;
  const readWords = p => (auto ? `loaded by ${whoLoads(f)} (${lpd})${p.read ? ` · opened by a tool ${p.read}x` : ''}` : `read ${p.read ?? 0}x`);
  const segs = f.paras.map(p => {
    const cls = p.age_days === null || p.age_days === undefined ? 'age-unk' : AGE_BANDS.find(([d]) => p.age_days < d)[1], cited = p.cited || [];
    return `<a class="psg ${cls}${p.stale ? ' stale' : ''}" href="#docl-${esc(p.line)}" style="flex-basis:${(100 * Math.max(1, p.tokens) / tot).toFixed(2)}%" title="${esc(`L${p.line}-${p.end} · ${p.age_days ?? '?'} d · ~${p.tokens} tokens · ${readWords(p)}${cited.length ? ` · cited by ${cited.join(', ')}` : ''}${p.stale ? ' · STALE' : ''}`)}">${auto || p.read ? '<i class="pread"></i>' : ''}${cited.length ? '<i class="pcite"></i>' : ''}</a>`;
  }).join('');
  const cites = [...new Set((ev?.cites || []).map(c => c.id))], cite = cites.length ? `cited by ${cites.join(', ')}` : 'cited by no decision';
  const said = auto ? `loaded whole by ${whoLoads(f)}: ${lpd}${ev?.reads ? ` · opened by a tool ${int(ev.reads)}x in ${int(f.read_days ?? 30)} days` : ''} · ${cite}`
    : ev ? `read ${int(ev.reads)}x in ${int(f.read_days ?? 30)} days${ev.last ? ` (last ${fmtTime(ev.last)})` : ''} · ${cite}` : 'no read evidence';
  return `<div id="ins-strip" class="small" style="margin:0 0 8px"><div class="pstrip" role="img" aria-label="${esc(`${f.paras.length} paragraphs by age; ${said}`)}">${segs}</div>
    <div class="stklegend">${AGE_BANDS.map(([, c, w]) => `<span><i class="stkdot ${c}"></i>${esc(w)}</span>`).join('')}<span><i class="pread inl"></i>read</span><span><i class="pcite inl"></i>cited (its line)</span><b>${esc(said)}</b></div></div>`;
}

// the Docs reader (META-UX-BUILD S3; UI redesign 2026-11-20): head (name, load, size, path) + Rendered / Source; the paragraph strip;
// findings about the whole file on top. Line numbers sit in a left gutter as in an editor, and a line's findings are ONE gutter marker -
// a tap opens its popover (each finding by its rule's plain name, what it found, the fix, and where Norn can act the button that sends
// it to the fixer: data-act doc-fix, POST /api/fixall { id, way? }). ctx.sanitize = DOMPurify.
// doc-findings-view S1 (PLAN.md sec. 2): EVERY line has its number, once, in both modes. Rendered = the file's line units (docparts.mjs
// lineUnits), each rendered by itself in one parse (docs.mjs renderUnits), its gutter cell listing every number it holds; Source = one
// row per line. A number's colour edge is its own line's age (f.ages, the scan's runs); the gutter cells of a section share a band that
// alternates at each heading (f.sections), the heading's number bold.
const FIXABLE = ['ready', 'drafts', 'call'];
const fixBtns = x => (!x.id || !FIXABLE.includes(x.fix?.kind) || x.fix?.tier === 'flag' ? ''
  : `<div class="dfix">${x.fix.kind === 'call' ? (x.fix.ways || []).map(w => `<button data-act="doc-fix" data-id="${esc(x.id)}" data-way="${esc(w)}" title="send it to the fixer this way">${esc(w)}</button>`).join(' ')
    : `<button class="primary" data-act="doc-fix" data-id="${esc(x.id)}" title="a fixer run drafts the change; you apply it from its card">Send to the fixer</button>`}</div>`);
// doc-findings-view S2 + S3: a finding names every place as a chip (me: the file's path, lower-cased): L19 (a line here: pins it and scrolls
// there), RULES.md:7 (another file: opens it in Docs with the same finding pinned, index.html goTo), DIR-43 (a record: opens the record,
// ridGo). The same places, in order, are the pinned bar's jump list. readable-text S6: a record place is prose.mjs's idChip, and a finding's
// why and fix go through the inline renderer with the page's keys (by.px).
const low = p => String(p ?? '').replace(/\\/g, '/').toLowerCase();
const mineOf = me => p => !!p.file && low(p.file) === me;
const stops = x => [...new Map((x.places || []).filter(p => p.record || p.file).map(p => [p.record ? `r:${p.record}` : `${low(p.file)}:${p.line ?? ''}`, p])).values()];
const placeLabel = (p, me) => p.record ?? (mineOf(me)(p) ? (p.line ? `L${p.line}` : 'whole file') : `${baseName(String(p.file).replace(/\\/g, '/'))}${p.line ? ':' + p.line : ''}`);
const placeLink = (p, x, by, label = placeLabel(p, by.me), cls = 'dplace') => { if (p.record) return idChip(p.record, by.px, { label, title: p.record, cls });
  const me = by.me, t = esc(label), title = esc(`${p.file}${p.line ? ':' + p.line : ''}`);
  if (mineOf(me)(p)) return `<button class="lnk ${cls}" data-act="doc-place" data-pin="${esc(x.id)}"${p.line ? ` data-line="${esc(p.line)}"` : ''} title="${title}">${t}</button>`;
  return `<button class="lnk ${cls}" ${goAttrs({ tab: 'docs', ins: `path:${p.file}`, line: p.line, finding: x.id })} title="${title}">${t}</button>`; };
// a finding: its name pins it (data-act doc-pin; a second tap unpins); hovering or tabbing into it lights its lines (data-find, data-lit:
// index.html calls docparts lightFind)
const docFind = by => x => { const on = !!x.id && by.pf?.id === x.id, name = `${chip(SEV_CHIP[x.severity] ?? 'idle', x.severity ?? 'note')} <b>${esc(x.surface ?? 'finding')}</b>`;
  return `<div class="insfind dfind${on ? ' pinned' : ''}"${x.id ? ` data-find="${esc(x.id)}" data-lit="${litOf(x)}"` : ''}>${x.id ? `<button class="lnk dpin" data-act="doc-pin" data-pin="${esc(x.id)}" aria-pressed="${on}" title="${on ? 'pinned: tap to unpin' : 'pin it: its lines stay lit and the bar walks its places'}">${name}</button>` : name}${x.check ? ` <span class="small mute">check ${esc(x.check)}</span>` : ''}
  <div class="dplaces small">${stops(x).map(p => placeLink(p, x, by)).join(' ')}</div><div>${proseLine(x.why, by.px)}</div>${x.fix?.action ? `<div class="small"><span class="mute">Fix:</span> ${proseLine(x.fix.action, by.px)}</div>` : ''}${fixBtns(x)}</div>`; };
const SEV_RANK = ['high', 'medium', 'low', 'count'];
const sevRank = x => { const i = SEV_RANK.indexOf(x.severity); return i < 0 ? SEV_RANK.length : i; };
// a gutter marker: the worst severity's colour + the count; its popover lists the findings (a <details>: no script, Esc / a second tap
// closes). S3: an open one is drawn open (by.pop: its line, index.html reads it off the page before a repaint), so a repaint keeps it
const gutMark = (xs, ln, by) => { if (!xs?.length) return ''; const top = SEV_RANK.find(s => xs.some(x => x.severity === s)) ?? 'low';
  return `<details class="dmark" data-pop="${ln}"${by.pop === ln ? ' open' : ''}><summary class="chip ${SEV_CHIP[top] ?? 'idle'}" aria-label="${esc(`${xs.length} finding${xs.length === 1 ? '' : 's'} on line ${ln}`)}">${xs.length}</summary><div class="dpop" role="dialog" aria-label="${esc(`Findings on line ${ln}`)}">${xs.map(docFind(by)).join('')}</div></details>`; };
// doc-findings-view S3: the lit state of a row and a gutter line. data-f = the ids of the findings over it (lightFind's hook); the pinned
// one is drawn lit (pin pin-<colour>), so a repaint keeps it
const fAttr = xs => (xs?.length ? ` data-f="${esc(xs.map(x => x.id).join(' '))}"` : '');
const pinCls = (xs, pf) => (pf && xs?.includes(pf) ? ` pin pin-${litOf(pf)}` : '');
/** the pinned bar: one line that stays in view - the finding's name, "place k of N" (k: the place at the URL's line, else its first here),
 * previous / next along its places (wrapping), close */
function pinBar(pf, by, L) {
  const P = stops(pf), N = P.length, mine = mineOf(by.me);
  let k = P.findIndex(p => mine(p) && L && p.line === L); if (k < 0) k = Math.max(0, P.findIndex(mine));
  const step = (d, w) => (N > 1 ? placeLink(P[(k + d + N) % N], pf, by, w, 'dstep') : '');
  return `<div class="dpinbar pin-${litOf(pf)}" id="doc-pinbar" role="status"><b class="dpname">${esc(pf.surface ?? 'finding')}</b> <span class="small">${N ? `place ${k + 1} of ${N}` : 'no place'}</span>${N ? ` <span class="small mute">${esc(placeLabel(P[k], by.me))}</span>` : ''}
    <span class="dpsteps">${step(-1, '‹ previous')}${step(1, 'next ›')}<button class="dstep" data-act="doc-unpin" title="close: unpin it" aria-label="${esc(`unpin ${pf.surface ?? 'the finding'}`)}">×</button></span></div>`;
}
// the gutter number's age colour (g-prefixed: base.css .age-* paint a background)
const ageCls = a => `g${a === null || a === undefined ? 'age-unk' : AGE_BANDS.find(([d]) => a < d)[1]}`;
/** the line facts both modes draw: ages (one per line), the section band of each line (0 / 1, -1 = none) and the heading lines */
function lineFacts(f, n) {
  const ages = expandAges(f.ages), band = new Int8Array(n).fill(-1), heads = new Set();
  (f.sections || []).forEach((s, k) => { if (s.depth) heads.add(s.line); for (let i = s.line; i <= Math.min(s.end, n); i++) band[i - 1] = k % 2; });
  return { ages, band, heads };
}
// one line's number: its marker, the number (age edge, bold on a heading), its own age in the title
const lineNum = (n, lf, by, id) => `${gutMark(by.at.get(n), n, by)}<span class="dln ${ageCls(lf.ages[n - 1])}${lf.heads.has(n) ? ' dhead' : ''}"${id ? ` id="docl-${n}"` : ''} title="${esc(`line ${n}${lf.ages[n - 1] === null || lf.ages[n - 1] === undefined ? '' : ` · ${lf.ages[n - 1]} d old`}`)}">${n}</span>`;
const bandCls = (lf, n) => (lf.band[n - 1] < 0 ? '' : ` band${lf.band[n - 1]}`);
// Source: one row per line, the same gutter cell; a row over a finding's lines carries its ids (data-f), the pinned one drawn lit
const srcBody = (lines, lf, by, foc) => `<div class="card docsrc" id="doc-src"><table><tbody>${lines.map((t, i) => { const xs = by.lit.get(i + 1);
  return `<tr id="docl-${i + 1}" class="${pinCls(xs, by.pf).trim()}${foc(i + 1, i + 1)}"${fAttr(xs)}><td class="ln mute${bandCls(lf, i + 1)}">${lineNum(i + 1, lf, by, false)}</td><td class="lt"><code>${esc(t)}</code></td></tr>`; }).join('')}</tbody></table></div>`;
/** Rendered: the line units, one parse for all (renderUnits); a unit's row and each of its gutter lines carry the findings over them */
function unitsBody(lines, lf, by, foc, sanitize) {
  const units = lineUnits(lines), parsed = units.filter(u => PARSED.has(u.kind)), r = renderUnits(parsed.map(u => unitSource(u, lines)), { sanitize });
  const html = new Map(parsed.map((u, i) => [u, r.html[i]])), span = u => Array.from({ length: u.end - u.line + 1 }, (_, i) => u.line + i);
  const cell = u => span(u).map(n => { const xs = by.lit.get(n); return `<span class="dl${pinCls(xs, by.pf)}"${fAttr(xs)}>${lineNum(n, lf, by, true)}</span>`; }).join('');
  const txt = u => (u.kind === 'mark' ? `<code class="dfence">${esc(lines[u.line - 1].trim())}</code>` : u.kind === 'blank' ? '' : html.get(u));
  return `<article class="card md gutter" id="doc-body">${units.map(u => { const xs = [...new Set(span(u).flatMap(n => by.lit.get(n) || []))];
    return `<div class="dunit k-${u.kind}${u.depth ? ` dd${Math.min(u.depth, 6)}` : ''}${pinCls(xs, by.pf)}${foc(u.line, u.end)}"${fAttr(xs)}><div class="dgut${bandCls(lf, u.line)}">${cell(u)}</div><div class="dtext">${txt(u)}</div></div>`; }).join('')}</article>`;
}
// S4 (PLAN 4 "Curation"): Contents is the section table - each section (a link to its first line, in both modes) with its tokens, its
// share of the file, its age (its youngest line), its findings (those with a line in it) and the cold mark. The figures are the scan's
// (f.measures, matched by line: a section the scan has not measured yet shows its title only). Cold = it names a path, and no commit on
// main and no run's read or edit touched one in the window; a section that names no path cannot be judged and says so.
function sectTable(f, lines, by) {
  const ss = f.sections || [], ms = f.measures, m = new Map((ms?.sections || []).map(x => [x[0], x]));
  if (!ss.length) return '<span class="small mute">no headings</span>';
  const tot = ss.reduce((n, s) => n + (m.get(s.line)?.[1] || 0), 0), win = ms ? `${int(ms.days)} days${ms.transcripts ? ` (the transcripts cover ${int(ms.covered_days)})` : ' (no transcripts: commits only)'}` : '';
  const coldWhy = `no commit on main and no run read or edited a path it names in ${win}`;
  const li = s => {
    const x = m.get(s.line), t = s.depth ? String(lines[s.line - 1] ?? '').replace(/^\s*#+\s*/, '').replace(/\s*#+\s*$/, '') : 'before the first heading';
    const nf = new Set(Array.from({ length: Math.max(0, Math.min(s.end, lines.length) - s.line + 1) }, (_, i) => by.lit.get(s.line + i) || []).flat()).size;
    const facts = x ? [tk(x[1]), tot ? `${Math.round((100 * x[1]) / tot)}%` : '', x[2] === null ? '' : `${int(x[2])} d`].filter(Boolean).join(' · ') : '';
    const mark = !x ? '' : x[3] === 1 ? ` <span title="${esc(coldWhy)}">${chip('warn', 'cold')}</span>` : x[3] === null ? ' <span class="dsecnm" title="it names no path: no commit or run can show it is used">not measurable</span>' : '';
    return `<li class="dsec"><a class="toc${Math.min(s.depth || 1, 3)}" href="#docl-${s.line}">${esc(t || '(untitled)')}</a><span class="dsecm small mute">${facts}${nf ? `${facts ? ' · ' : ''}<b>${int(nf)} finding${nf === 1 ? '' : 's'}</b>` : ''}${mark}</span></li>`;
  };
  return `<ol class="dsects">${ss.map(li).join('')}</ol>${ms ? `<div class="small mute dsecwin">tokens · share · age · findings; cold: ${esc(coldWhy)}</div>` : ''}`;
}
// S3: the side column starts with the findings that have a line here (worst first; a phone shows it above the text), then Contents
function sideCol(lined, by, contents) {
  const finds = lined.length ? `<div class="dfinds" id="doc-finds" role="list" aria-label="Findings on this file"><b class="small">Findings · ${int(lined.length)}</b>${lined.map(docFind(by)).join('')}</div>` : '';
  return `<div class="doctoc" id="doc-side">${finds}<nav class="dtoc" id="doc-toc" aria-label="Contents"><b class="small">Contents</b>${contents}</nav></div>`;
}
// the head's load class; a nested CLAUDE.md says how many runs got it (the load record; a scan kept from before an update can lack it)
function loadChip(f) {
  if (!f.load) return '';
  const c = chip(INS_CHIP[f.load] ?? 'idle', loadWord(f));
  return f.class_from === 'measured' && f.record ? ` <span id="doc-class" title="${esc(`${gotIt(f.record)} (the load record)`)}">${c}</span>` : ` ${c}`;
}
// the head line's load figures: loads and tokens per day - measured (context-breakdown's load record: the window's runs) or, for a file the
// record cannot see (a check-in's rules, a role file), its load class x the sessions of the last 7 days
function loadFacts(f) {
  if (!fin(f.loads_day)) return f.load === 'on-read' ? ` · <span id="doc-loads">${NO_LOADS}</span>` : '';
  const n = f.record, how = n ? `measured: loaded by ${n.loaded} of ${n.runs} runs in ${n.days} days (the load record)` : `estimated: ${f.via ? 'the loads of the files it generates, over' : 'its load class x the sessions of'} the last 7 days`;
  return ` · <span id="doc-loads" title="${esc(how)}">${esc(String(f.loads_day))} loads a day${dayScope(f)} · ${tk(f.tokens_day ?? 0)} tokens a day${n ? '' : ' (est.)'}</span>`;
}
// doc-findings-view S5 (PLAN 4 "Curation", Q3 A): "Curate this file" - a markdown file of the scan or a project doc; it sends ONE read-only
// fixer run (POST /api/fixall { curate }) whose one result card is the file's whole diff. The owner's home files, Norn's prompts and its role
// files (lib/fixer.mjs curateGuard) are offered too, and say so: the tap on this button is his own tap (tap: true), never a tick for him.
function curateBtn(f, lang) {
  if (lang || f.image || !f.sections || (!f.id && !/^doc-\d+$/.test(f.key ?? ''))) return '';
  const own = f.machine_only ? 'your own home file' : f.norn_file ? "one of Norn's prompts" : f.generated ? 'a role file Norn generates' : null;
  const title = `a read-only fixer run drafts this file's whole change by your rulings; you apply or discard its one card in Slop${own ? ` (${own}: sent only on this tap)` : ''}`;
  return `<button class="ghost" id="doc-curate" data-act="doc-curate" data-file="${esc(f.key ?? '')}"${own ? ' data-tap="1"' : ''} title="${esc(title)}">Curate this file${own ? ` <span class="small mute">(${esc(own)})</span>` : ''}</button>`;
}
// a JSON file, or a source file a run touched (f.code: its language, RM-36), is one code block; the fence outruns any ``` inside it
function docReader(f, ctx, d = {}) {
  const lang = /\.json$/i.test(f.path) ? 'json' : f.code ?? null, text = f.text ?? '', lines = fileLines(text);
  const findings = f.findings || [], L = d.line, foc = (a, b) => (L && a <= L && L <= b ? ' focus" data-focus="1' : '');
  const pf = (ctx.find && findings.find(x => x.id === ctx.find)) || null, me = low(f.path);
  const by = { ...findingsByLine(findings, lines.length, me), me, pf, pop: ctx.pop ?? null, px: pageProse(ctx, d.project) }, whole = by.whole, lf = lineFacts(f, lines.length);
  let body;
  if (d.src) body = srcBody(lines, lf, by, foc);
  else if (lang) {   // a code file: one highlighted block, the whole-file findings on top
    const fence = '`'.repeat([...text.matchAll(/`{3,}/g)].reduce((n, m) => Math.max(n, m[0].length + 1), 3)), r = renderMarkdown(`${fence}${lang}\n${text}\n${fence}`,{ sanitize: ctx.sanitize });
    body = `<article class="card md" id="doc-body">${r.html}</article>`;
  } else body = unitsBody(lines, lf, by, foc, ctx.sanitize);
  const load = loadChip(f), n = f.lines ?? lines.length;
  const on = v => (v === 'src') === !!d.src;
  const btn = (v, label) => `<button data-act="doc-view" data-view="${v}" aria-pressed="${on(v)}" class="${on(v) ? 'strong' : ''}">${label}</button>`;
  const lined = findings.filter(x => !whole.includes(x)).sort((a, b) => sevRank(a) - sevRank(b));
  return `<div class="dochd" id="doc-head"><button class="docback" data-act="doc-back">&larr; Back</button> <b class="dfname">${esc(f.name ?? f.tab)}</b>${load}
    <span class="small mute">${f.tokens ? `${tk(f.tokens)} tokens · ` : ''}${int(n)} line${n === 1 ? '' : 's'}${loadFacts(f)}${f.changed ? ` · changed ${esc(fmtTime(f.changed, ctx.now))}` : ''} · <span class="inspath">${esc(f.path)}</span></span>${curateBtn(f, lang)}</div>
   <div class="filters" id="docs-mode">${btn('md', 'Rendered')}${btn('src', 'Source')}<span class="small mute">${findings.length ? `${int(findings.length)} finding${findings.length === 1 ? '' : 's'}: hover one to light its lines, tap its name to pin it` : 'no findings on this file'}</span></div>
   ${pf ? pinBar(pf, by, L) : ''}${insStrip(f)}${whole.length ? `<div class="card small" id="doc-file-findings"><b>About the whole file</b>${whole.map(docFind(by)).join('')}</div>` : ''}
   <div class="docwrap">${sideCol(lined, by, sectTable(f, lines, by))}${body}</div>`;
}
