// The Context and Docs pages' handlers: data-act -> fn(el, c), dispatched by index.html's one registry (pages/*-acts.mjs `acts`).
// ctx-show: Per file's filter chips pick the group (pages/context.mjs ctxView) - the map and the table repaint from the same rows.
// ctx-setup*: context-breakdown S6 (PLAN 4.3) - "Review the setup" of one role (ctxView.setup): open asks the review of the policy in force,
// a tick or the profile asks it again with the new ticks, "Keep what the runs used" asks with keep_used, Save sends the ticks with the
// version of the last review (stale: 409, nothing written), Undo the decision it names. Every answer repaints the dialog. The ticks a
// tick, the profile or Save send are the ticks of the review on display (its answer's ticks), never rebuilt from the rows: a row that goes
// with something else (the Skill / Agent tool) is ticked on its own by "Keep what the runs used", so Save writes what the preview showed.
// doc-fix: a Docs gutter popover's button sends that one finding to the fixer (POST /api/fixall { id, way? }: the Fix all sheet's
// decision + directive); the popover then says what was sent - the fixer's card is where its change is applied.
// doc-curate: the reader head's "Curate this file" sends the file's curation (POST /api/fixall { curate, tap? }: ONE decision + directive,
// one read-only fixer run); tap only from a home file / Norn prompt / role file, whose button carries data-tap (doc-findings-view S5).
// guarantor-switch: Docs > Guarantors' switch asks the owner's why (none: nothing sent), then POST /api/guarantor { id, from, to, why }
// (one file + one decision; a stale from is 409, a refusal shown by its message); on 200 the Docs part is dropped so the view is fetched
// again with the new state (the server asks its scan again too).
// rule-propose: Docs > Rules' "Propose a guarantor" (H6c) POSTs /api/docs/propose { row }: no why asked (it decides nothing: one read-only
// run drafts a proposal, nothing is installed before its card's Install); on 200 the Docs part is dropped so the row comes back with its
// run; a refusal (one proposal at a time, a row with a guarantor) shown by its message.
import { ctxView } from './context.mjs';
import { esc, nextTick } from '../cells.mjs';
// the switch's question in the card's own words: a proposal card installs or discards (H6b), the register draft applies or discards; only a
// guarantor row that has a state reads "Switch <id> <from> -> <to>"
const switchWords = (id, from, to) => (from === 'proposed' ? (to === 'discard' ? `Discard the proposed guarantor ${id}` : `Install ${id} ${to === 'on' ? 'on' : 'off (watch)'}`)
  : from === 'drafted' ? `${to === 'apply' ? 'Apply' : 'Discard'} the register draft` : `Switch ${id} ${from} -> ${to}`);
const ticksOf = u =>({ profile: u.r.ticks.profile, drop: [...u.r.ticks.drop] });
function review({ S, post, render, err }, body, note = null) {
  const u = ctxView.setup; u.busy = true; render();
  return post('/api/context/setup/review', { project: S.project, role: u.role, ...(u.r?.version ? { version: u.r.version } : {}), ...body })
    .then(r => { Object.assign(u, { r, busy: false, note }); render(); }, e => { u.busy = false; render(); err(e.message); });
}
export const acts = {
  'ctx-show': (b, { S, render }) => { ctxView.show = b.dataset.show; S.subLimit = null; render(); },
  'ctx-setup': (b, c) => { ctxView.setup = { role: b.dataset.role, r: null, busy: false }; review(c, {}); },
  'ctx-setup-close': (b, { render }) => { ctxView.setup = null; render(); },
  'ctx-setup-review': (b, c) => review(c, {}),
  'ctx-setup-keep': (b, c) => review(c, { keep_used: true }),
  'ctx-setup-profile': (b, c) => { const t = ticksOf(ctxView.setup); review(c, { ticks: { ...t, profile: b.dataset.profile } }); },
  'ctx-setup-tick': (b, c) => { const t = ticksOf(ctxView.setup), id = b.dataset.id;
    review(c, { ticks: { ...t, drop: b.checked ? t.drop.filter(x => x !== id) : [...t.drop, id] } }); },
  'ctx-setup-save': (b, c) => { const u = ctxView.setup; u.busy = true; c.render();
    c.post('/api/context/setup', { project: c.S.project, role: u.role, version: u.r.version, ticks: ticksOf(u) })
      .then(r => { u.r.version = null; return review(c, {}, r.decision ? `saved: ${r.decision}` : 'nothing to save'); }, e => { u.busy = false; c.render(); c.err(e.message); }); },
  'ctx-setup-undo': (b, c) => { const u = ctxView.setup; u.busy = true; c.render();
    c.post('/api/context/setup', { project: c.S.project, undo: b.dataset.id, version: u.r.version })
      .then(r => { u.r.version = null; return review(c, {}, `undone: ${r.decision}`); }, e => { u.busy = false; c.render(); c.err(e.message); }); },
  // context-breakdown S7: Undo from a role's row (a flag or Since the change): the settings version of a fresh review, then the undo
  'ctx-since-undo': (b, c) => { b.disabled = true;
    c.post('/api/context/setup/review', { project: c.S.project, role: b.dataset.role })
      .then(r => c.post('/api/context/setup', { project: c.S.project, undo: b.dataset.id, version: r.version }))
      .then(() => c.render(), e => { b.disabled = false; c.err(e.message); }); },
  'doc-fix': (b, { S, post, err }) => { const box = b.closest('.dfix'); b.disabled = true;
    post('/api/fixall', { project: S.project, id: b.dataset.id, ...(b.dataset.way ? { way: b.dataset.way } : {}) })
      .then(r => { if (box) box.innerHTML = `<span class="chip ok">sent</span> <span class="small">${esc(r.id)} + ${esc(r.directive)}${r.again ? ' (sent already)' : ''}: ${nextTick(S.project)} starts the fixer; apply its change from the fixer's card in Slop</span>`; },
        e => { b.disabled = false; err(e.message); }); },
  'doc-curate': (b, { S, post, err }) => { b.disabled = true;
    post('/api/fixall', { project: S.project, curate: b.dataset.file, ...(b.dataset.tap ? { tap: true } : {}) })
      .then(r => { b.outerHTML = `<span class="chip ok">sent</span> <span class="small">${esc(r.id)} + ${esc(r.directive)}${r.again ? ' (sent already)' : ''}: one read-only fixer run; apply or discard its card in Slop</span>`; },
        e => { b.disabled = false; err(e.message); }); },
  'guarantor-switch': (b, { S, post, err, render }) => { const { id, from, to } = b.dataset;
    const why = prompt(`${switchWords(id, from, to)}: your reason (it goes in the decision)`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/guarantor', { project: S.project, id, from, to, why }).then(() => { delete S.parts.docs; render(); }, e => { b.disabled = false; err(e.message); }); },
  'rule-propose': (b, { S, post, err, render }) => { b.disabled = true;
    return post('/api/docs/propose', { project: S.project, row: b.dataset.id }).then(() => { delete S.parts.docs; render(); }, e => { b.disabled = false; err(e.message); }); },
};
