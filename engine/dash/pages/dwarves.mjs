// The Dwarves page (DWARVES S4, 3.1-3.2, 2.4; under History): the crew of named workers. Three views on subviewPage - Crew (a card per
// active dwarf: icon, name, working / free, its pin, G, AVG, $ for 7 days), Box scores (the league table: one row per dwarf and one per
// config, each + stat with its range, grey under its gate or when no run recorded it, and the plain words), Retired (the hall: the full
// figure with crossed tools over it, the why, Recall). &dwarf=<id> is its dossier: the identity card (the figure at 4x, 3x on a phone,
// the config of its last run, hired / runs / state / pin, the acts), 4 numbers, then three views on subviewPage: Career, Box score and
// (S5) Memory - its lessons with where / from / by / at, pending ones highlighted with Accept / Reject, the history counts, Reset memory
// and Restore; S5b: Edit on a pending or loaded lesson (its text, where and fault kind) and, for a lesson tied to a fault kind, the line
// "since this lesson: n repeats in m runs"; S4b: the owner's config on the card (role limit, model / effort override marked, the prompt
// additions in full) and its Config act (a fold-out form: Save config, Restore config) beside the others - no new view. Pure: the data is GET /api/dwarves (routes/dwarves.mjs); the acts are dwarves-acts.mjs.
import { esc, fin, chip, fmtDate, fmtTime, dwarfName, noCost } from '../cells.mjs';
import { pickSub, subviewPage, subMore } from '../subviews.mjs';
import { iconSvg, figureSvg } from '../norn/dwarf.mjs';

export const DWARVES_SUBS = [['crew', 'Crew'], ['box', 'Box scores'], ['retired', 'Retired']];
export const DOSSIER_SUBS = [['career', 'Career'], ['box', 'Box score'], ['memory', 'Memory']];
const avgOf = a => (fin(a) ? a.toFixed(3).replace(/^0/, '') : '-');
const usd = v => (fin(v) ? `$${v.toFixed(2)}` : '-'), days7 = out => `7 days${out ? ` · ${noCost(out)}` : ''}`;   // out: the runs a $ leaves out
const nameLink = c => dwarfName({ id: c.id, name: c.name }).trim();   // the name chip (cells.mjs): a link to the dossier, no tile - a card draws its own icon
const busyWords = b => `working <span class="id">${esc(b.run)}</span> ${esc(b.project)} / ${esc(b.lane ?? '-')}`;
const stateWords = c => (c.state === 'retired' ? `retired <span class="mute">${esc(fmtDate(c.retired))}</span>${c.why ? ` · ${esc(c.why)}` : ''}` : c.busy ? busyWords(c.busy) : chip('idle', 'free'));

// ---------- Crew ----------
const crewCard = c => `<article class="dwcard">${c.look ? `<span class="dwarf-tile dwbig" aria-hidden="true">${iconSvg(c.look)}</span>` : ''}<div class="dwcard-body"><div>${nameLink(c)}</div>
  <div class="small">${stateWords(c)}</div>${c.pins.length ? `<div class="small mute">pinned ${esc(c.pins.join(', '))}</div>` : ''}
  <div class="dwnums small"><span><b>${esc(c.G)}</b> G</span><span><b>${esc(avgOf(c.avg))}</b> AVG</span><span><b>${esc(usd(c.usd7))}</b> ${days7(c.no_cost7)}</span></div></div></article>`;
const crewPart = d => (d.crew.length ? `<div class="dwcards">${d.crew.map(crewCard).join('')}</div>` : '<p class="mute">no dwarf hired yet: the first worker run hires one</p>');

// ---------- Box scores (2.4) ----------
// configs: the By config table is there too (runstats.mjs groupStats: a config is compared with the runs of the others, a dwarf with runs of its own config)
const boxWords = configs => `<p class="small mute dwwords">Each + number compares a dwarf with what the crew does on runs like its own: same role, model and effort, same kind of work, same brief size, same number of files in scope, first run or a resume. ${configs ? "In the By config table a model and effort is compared with the crew's runs on all the others. " : ''}100 is the crew; above 100 is better. A number shows only after 10 runs (per-line ERR+ after 2,000 changed lines, RED+ after 10 landings); the range in brackets is how sure it is, and "better" or "worse" shows only when it leaves out 100. Grey cells are under that gate or not recorded: a run that lacks a fact is left out, never counted as 0. Crashes, stopped and lost runs and questions are counts, never a + number. Instruction-following that no check encodes is not measured.</p>`;
const statCell = (x, label) => `<td class="${x.shown ? (x.verdict === 'better' || x.verdict === 'worse' ? x.verdict : '') : 'gate'}" data-label="${esc(label)}">${esc(x.words)}</td>`;
const boxTable = (rows, labels, head, name) => `<table class="dwbox"><thead><tr><th>${esc(head)}</th><th>G</th><th>AVG</th>${labels.map(([, l]) => `<th>${esc(l)}</th>`).join('')}<th>RW</th><th>Q</th><th>crash · stopped · lost</th></tr></thead><tbody>${rows.map(g =>
  `<tr class="dwrow"><td class="dwname" data-label="${esc(head)}">${name(g)}</td><td data-label="G">${esc(g.G)}</td><td data-label="AVG">${esc(avgOf(g.avg))}</td>${labels.map(([k, l]) => statCell(g.stats[k], l)).join('')}`
  + `<td data-label="RW">${esc(g.rw)}</td><td data-label="Q">${esc(g.q)}</td><td data-label="crash · stopped · lost">${esc(g.crash)} · ${esc(g.stopped)} · ${esc(g.lost)}</td></tr>`).join('')}</tbody></table>`;
const boxPart = d => { const b = d.box;
  if (!b.runs) return '<p class="mute">no ended worker run yet: the box scores fill as the crew works</p>';
  return `<h3>By dwarf</h3>${boxTable(b.dwarves, b.labels, 'dwarf', g => nameLink({ id: g.id, name: g.group }))}<h3>By config</h3>${b.one_config ? '<p class="small" id="dwbox-one">All active dwarves share one config, so the config row is the real comparison and the per-dwarf rows are colour.</p>' : ''}${boxTable(b.configs, b.labels, 'config', g => `<span class="mono">${esc(g.group)}</span>`)}${boxWords(true)}`; };

// ---------- Retired ----------
const retiredCard = c => `<article class="dwcard dwretired">${c.look ? `<span class="dwfig-s">${figureSvg(c.look)}</span>` : ''}<div class="dwcard-body"><div>${nameLink(c)}</div>
  <div class="small">${stateWords(c)}</div><div class="dwnums small"><span><b>${esc(c.G)}</b> G</span><span><b>${esc(avgOf(c.avg))}</b> AVG</span></div>
  <div class="acts"><button type="button" class="ghost" data-act="dwarf-act" data-do="recall" data-dwarf="${esc(c.id)}" data-name="${esc(c.name)}">Recall</button></div></div></article>`;
const retiredPart = d => (d.retired.length ? `<div class="dwcards">${d.retired.map(retiredCard).join('')}</div>` : '<p class="mute">nobody retired: a retired dwarf keeps its look and career here, and Recall brings it back</p>');

const PART = { crew: crewPart, box: boxPart, retired: retiredPart };

// ---------- the dossier (3.2) ----------
const actBtn = (x, k, word, cls = '', n = null) => `<button type="button"${cls ? ` class="${cls}"` : ''} data-act="dwarf-act" data-do="${k}" data-dwarf="${esc(x.id)}" data-name="${esc(x.name)}"${n === null ? '' : ` data-n="${esc(n)}"`}>${esc(word)}</button>`;
function dossierActs(x) {
  if (x.state === 'retired') return `<div class="acts">${actBtn(x, 'recall', 'Recall')}</div>`;
  const free = (x.lanes || []).filter(l => !x.pins.includes(l)), layers = Object.entries(x.layers || {});
  const pin = free.length ? `<span class="dwact"><select id="dwarf-pin-lane" aria-label="Lane to pin ${esc(x.name)} to">${free.map(l => `<option>${esc(l)}</option>`).join('')}</select>${actBtn(x, 'pin', 'Pin')}</span>` : '';
  const pick = layers.length ? `<span class="dwact"><select id="dwarf-pick-layer" aria-label="One layer of the look">${layers.map(([l, os]) => `<optgroup label="${esc(l)}">${os.map(o => `<option value="${esc(`${l}=${o}`)}"${x.look?.[l] === o ? ' disabled' : ''}>${esc(`${l}: ${o}`)}</option>`).join('')}</optgroup>`).join('')}</select>${actBtn(x, 'pick', 'Pick')}</span>` : '';
  return `<div class="acts">${pin}${x.pins.length ? actBtn(x, 'unpin', 'Unpin', 'ghost') : ''}${actBtn(x, 'fork', 'Fork', 'ghost')}</div>
  <div class="acts"><span class="small mute">Look</span>${actBtn(x, 'reroll', 'Re-roll')}${pick}${x.prev_look ? actBtn(x, 'back', 'Back', 'ghost') : ''}</div>
  ${configForm(x)}
  <div class="acts"><span class="dwact"><input type="text" id="dwarf-why" aria-label="Why retire" placeholder="why (Retire needs one)" maxlength="600">${actBtn(x, 'retire', 'Retire', 'ghost')}</span></div>`;
}
// ---------- the config (S4b, 1.5): what the owner set on this dwarf - an override says so, the prompt additions show whole (400 at most) ----------
const OVERRIDE = chip('warn', 'override');
const configLine = c => {
  const parts = [c.roles && `roles ${c.roles.map(r => `<b>${esc(r)}</b>`).join(', ')}`, c.model && `model <b>${esc(c.model)}</b> ${OVERRIDE}`, c.effort && `effort <b>${esc(c.effort)}</b> ${OVERRIDE}`,
    c.prompt && `prompt additions <q>${esc(c.prompt)}</q>`].filter(Boolean);
  return parts.length ? `<div class="small dwconfline" id="dw-config">owner config: ${parts.join(' · ')}</div>` : '<div class="small mute" id="dw-config">owner config: no role limit, no override, no prompt additions</div>';
};
// the form sends the whole config (a blank part clears it); no role ticked = any role; the override is used only where no brief or flag fixed the model
const configForm = x => { const c = x.owner_config || {};
  return `<details class="dwconfig"><summary>Config</summary><div class="acts dwmemin">
  <span id="dwarf-config-roles" class="dwact" role="group" aria-label="Role limit: none ticked takes any role">${(x.config_roles || []).map(r => `<label class="small"><input type="checkbox" class="dwarf-config-role" value="${esc(r)}"${c.roles?.includes(r) ? ' checked' : ''}> ${esc(r)}</label>`).join('')}</span>
  <input type="text" id="dwarf-config-model" aria-label="Model override (blank: none)" placeholder="model override, e.g. opus" maxlength="80" value="${esc(c.model ?? '')}">
  <select id="dwarf-config-effort" aria-label="Effort override"><option value="">no override</option>${(x.config_efforts || []).map(e => `<option value="${esc(e)}"${c.effort === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>
  <textarea id="dwarf-config-prompt" aria-label="Prompt additions, at most 400 characters" maxlength="400" rows="3" placeholder="prompt additions (at most 400 characters)">${esc(c.prompt ?? '')}</textarea>
  ${actBtn(x, 'config', 'Save config')}${x.config_back ? actBtn(x, 'config-restore', 'Restore config', 'ghost') : ''}</div></details>`; };
const careerPart = c => `<section id="dw-career"><h3>Career</h3>${c.places.length ? `<ul class="dwplaces small">${c.places.map(p => `<li>${esc(p.project)} / ${esc(p.lane ?? '-')} <b>${esc(p.n)}</b></li>`).join('')}</ul>` : ''}
  ${c.rows.length ? `<table class="dwcareer"><thead><tr><th>run</th><th>lane / stage</th><th>outcome</th><th>$</th><th>landed</th><th>started</th></tr></thead><tbody>${c.rows.map(r => `<tr><td data-label="run"><span class="link mono" role="button" tabindex="0" data-feed="${esc(r.id)}" data-project="${esc(r.project)}">${esc(r.id)}</span></td>`
    + `<td data-label="lane / stage">${esc(r.project)} / ${esc(r.lane ?? '-')}${r.stage ? ` · ${esc(r.stage)}` : ''}</td><td data-label="outcome">${r.outcome ? chip(r.outcome, r.outcome) : '<span class="mute">not recorded</span>'}</td>`
    + `<td data-label="$">${esc(usd(r.usd))}</td><td data-label="landed">${r.landed ? chip('ok', 'landed') : '<span class="mute">-</span>'}</td><td data-label="started">${esc(fmtTime(r.at))}</td></tr>`).join('')}</tbody></table>${subMore(c.rows.length, c.n)}` : '<p class="mute">no ended run yet</p>'}</section>`;
// ---------- Memory (S5, DWARVES 1.4): the lessons a run of this dwarf reads, the ones waiting for a ruling, the archived ones ----------
const LESSON_CHIP = { pending: ['warn', 'pending'], accepted: ['ok', 'accepted'], promoted: ['ok', 'to the docs'], archived: ['idle', 'archived'] };
// the buttons of one lesson by its state: a pending one is ruled, a loaded one goes to the docs or is dropped, an archived one comes back
const lessonActs = (x, l) => ({ pending: [['accept', 'Accept', ''], ['reject', 'Reject', 'ghost']], accepted: [['promote', 'To the docs', 'ghost'], ['drop', 'Drop', 'ghost']],
  promoted: [['accept', 'Keep personal', 'ghost'], ['drop', 'Drop', 'ghost']], archived: [['lesson-restore', 'Restore', 'ghost']] }[l.state] || []).map(([k, w, c]) => actBtn(x, k, w, c, l.n)).join('');
// S5b Edit: a pending or loaded lesson's text, where and fault kind in boxes of its own (ids by its number), saved as one crew event + a DEC
// with Undo (dwarves-acts.mjs reads the boxes); folded shut so the list stays short
const EDITABLE = ['pending', 'accepted', 'promoted'];
const many = (n, w) => `${esc(n)} ${w}${n === 1 ? '' : 's'}`;
// "since this lesson" (DWARVES 1.4): the route's count (lessons.mjs sinceLesson) of the dwarf's runs after the accept that hit its fault kind
const sinceWords = s => `since this lesson: ${many(s.repeats, 'repeat')} in ${many(s.runs, 'run')}`;
const lessonEdit = (x, l) => (!EDITABLE.includes(l.state) ? '' : `<details class="dwedit"><summary>Edit</summary><div class="acts dwmemin">
  <input type="text" id="dwarf-edit-text-${esc(l.n)}" aria-label="The lesson's text" maxlength="200" value="${esc(l.text)}"><input type="text" id="dwarf-edit-where-${esc(l.n)}" aria-label="Where it holds: any, project:name or lane:project/lane" maxlength="200" value="${esc(l.where)}">
  <select id="dwarf-edit-fault-${esc(l.n)}" aria-label="The fault kind it is tied to"><option value="">no fault kind</option>${Object.entries(x.memory.faults || {}).map(([k, w]) => `<option value="${esc(k)}"${l.fault === k ? ' selected' : ''}>${esc(w)}</option>`).join('')}</select>${actBtn(x, 'edit', 'Save', '', l.n)}</div></details>`);
const lessonRow = (x, l) => `<li class="dwlesson${l.state === 'pending' ? ' dwpending' : ''}" data-state="${esc(l.state)}"><div class="dwltext">${esc(l.text)}</div>
  <div class="small dwlmeta">${chip(...LESSON_CHIP[l.state])}<span class="mute">where</span> <b>${esc(l.where)}</b><span class="mute">from</span> <span class="id">${esc(l.from ?? '-')}</span>${l.of ? ` <span class="mute">copied from</span> ${esc(l.of)}` : ''}${l.by ? ` <span class="mute">by</span> ${esc(l.by)} <span class="mute">${esc(fmtTime(l.at))}</span>` : ''}${l.doc ? ` <span class="mute">doc</span> <span class="mono">${esc(l.doc)}</span>` : ''}${l.fault ? ` <span class="mute">fault</span> ${esc(x.memory.faults?.[l.fault] ?? l.fault)}` : ''}</div>
  ${l.since ? `<div class="small"><span class="dwsince">${sinceWords(l.since)}</span></div>` : ''}${x.state === 'retired' ? '' : `<div class="acts">${lessonActs(x, l)}</div>${lessonEdit(x, l)}`}</li>`;
function memoryPart(x) {
  const m = x.memory, c = m.counts, pending = m.lessons.filter(l => l.state === 'pending'), rest = m.lessons.filter(l => l.state !== 'pending');
  const counts = `<p class="small" id="dw-mem-counts">${esc(m.loaded)} of ${esc(m.cap)} lessons loaded · history: ${esc(c.accepted)} accepted, ${esc(c.rejected)} rejected, ${esc(c.docs)} moved to the project docs${c.archived ? `, ${esc(c.archived)} archived` : ''}</p>`;
  const inputs = x.state === 'retired' ? '' : `<div class="acts dwmemin"><input type="text" id="dwarf-lesson-why" aria-label="Why (Reject needs one)" placeholder="why (Reject needs one)" maxlength="600"><input type="text" id="dwarf-lesson-doc" aria-label="The project doc for To the docs" placeholder="doc for To the docs, e.g. docs/TESTING.md" maxlength="400"></div>`;
  const list = ls => `<ul class="dwlessons">${ls.map(l => lessonRow(x, l)).join('')}</ul>`;
  const acts = x.state === 'retired' ? '' : `<div class="acts">${m.loaded || pending.length ? actBtn(x, 'reset', 'Reset memory', 'ghost') : ''}${m.snapshot ? actBtn(x, 'restore', `Restore (${m.snapshot.n} from ${fmtDate(m.snapshot.at)})`, 'ghost') : ''}</div>`;
  const none = '<p class="mute">no lesson yet: a worker run proposes one with norn dwarf lesson, and the check-in\'s review rules it before any run reads it</p>';
  return `<section id="dw-memory">${counts}${pending.length ? `<h3>Waiting for a ruling</h3>${inputs}${list(pending)}` : ''}${rest.length ? `<h3>Lessons</h3>${pending.length ? '' : inputs}${list(rest)}` : ''}${m.lessons.length ? '' : none}${acts}</section>`;
}
function dossier(x, d) {
  const cfg = x.config ? `${esc(x.config.role)} · ${esc(x.config.model ?? '-')} · effort ${esc(x.config.effort ?? '-')}` : '<span class="mute">no ended run yet: its config shows after the first</span>';
  const n = x.numbers, numbers = [{ n: n.runs, label: 'runs' }, { n: n.landed, label: 'landed' }, { n: usd(x.usd7), label: `$ ${days7(x.no_cost7)}` },
    n.best ? { n: n.best.index, label: `${n.best.label} (${n.best.n} runs)` } : { n: '-', label: 'no + number yet' }];
  const back = `<p class="small dwback"><button type="button" class="lnk" data-act="dwarf-close" title="Back to the crew">Dwarves</button>${x.of ? ` · apprentice of ${nameLink(x.of)}` : ''}</p>`;
  const id = `<section class="card dwid"><div class="dwfig">${x.look ? figureSvg(x.look, x.name) : ''}</div><div class="dwwho">
  <div>${x.look ? `<span class="dwarf-tile" aria-hidden="true">${iconSvg(x.look)}</span>` : ''}<b>${esc(x.name)}</b> ${chip(x.state === 'retired' ? 'idle' : 'ok', x.state)}</div>
  <div class="small">${cfg}</div>
  ${configLine(x.owner_config || {})}
  <div class="small">hired <span class="mute">${esc(fmtDate(x.hired))}</span> · ${esc(n.runs)} run${n.runs === 1 ? '' : 's'} · ${stateWords(x)}</div>
  <div class="small">${x.pins.length ? `pinned to ${x.pins.map(l => `<b>${esc(l)}</b>`).join(', ')}: takes only these lanes' runs` : '<span class="mute">not pinned</span>'}</div>
  ${dossierActs(x)}</div></section>`;
  const sub = pickSub(DOSSIER_SUBS, d.sub), body = { career: () => careerPart(x.career), memory: () => memoryPart(x),
    box: () => `<section id="dw-box"><h3>Box score</h3>${x.box ? boxTable([x.box], d.box.labels, 'dwarf', () => esc(x.name)) + boxWords(false) : '<p class="mute">no ended run yet</p>'}</section>` }[sub]();
  const views = DOSSIER_SUBS.map(([k, l]) => [k, l, k === 'career' ? x.career.n : k === 'memory' ? x.memory.loaded : null]);
  return subviewPage('dwarves', { title: x.name, lead: back + id, numbers, views, active: sub, body });
}

/** the Dwarves page: d = dwarvesLoad's answer (GET /api/dwarves + the view); with d.dossier, that dwarf's dossier */
export function dwarves(d, ctx = {}) {
  if (d.dossier) return dossier(d.dossier, d, ctx);
  const sub = pickSub(DWARVES_SUBS, d.sub), working = d.crew.filter(c => c.busy).length, all = k => d.crew.reduce((a, c) => a + (c[k] || 0), 0);
  const numbers = [{ n: d.crew.length, label: 'active' }, { n: working, label: 'working' }, { n: d.box.runs, label: 'ended runs' }, { n: usd(all('usd7')), label: `$ ${days7(all('no_cost7'))}` }];
  const views = DWARVES_SUBS.map(([k, l]) => [k, l, k === 'crew' ? d.crew.length : k === 'retired' ? d.retired.length : null]);
  return subviewPage('dwarves', { title: 'Dwarves', numbers, views, active: sub, body: PART[sub](d, ctx) });
}
/** the page's data: the crew, the box scores and the retired; ctx.dwarf (the URL's &dwarf=) adds its dossier, ctx.limit its Career's length */
export async function dwarvesLoad(project, get, ctx = {}) {
  const d = await get(`/api/dwarves?project=${encodeURIComponent(project)}${ctx.dwarf ? `&dwarf=${encodeURIComponent(ctx.dwarf)}` : ''}${ctx.limit ? `&limit=${ctx.limit}` : ''}`);
  return { ...d, sub: pickSub(ctx.dwarf ? DOSSIER_SUBS : DWARVES_SUBS, ctx.sub) };
}
