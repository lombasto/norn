// The Dwarves page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c). A dwarf
// name chip anywhere (cells.mjs dwarfName, an <a data-dwarf>) opens its dossier in the page (dwarfOpen: pushed, so Back returns). An act
// posts to /api/dwarves/act; its result line (index.html act / doneShow) says what the server did and offers Undo, which posts the act's
// DEC to /api/dwarves/undo - the inverse needs that id, known only from the answer, so the line's `by` is filled in from it. A lesson's
// button (the Memory view) carries its number; Reject takes the why box, To the docs the doc box; Reset memory asks first (Restore undoes it).
// S5b: a lesson's Save (its Edit) sends that lesson's own text, where and fault kind boxes. S4b: Save config sends the whole Config form
// (the ticked roles, model, effort, prompt additions); Restore config the one before.
import { confirmAct } from '../confirm.mjs';

/** open a dwarf's dossier (id), or the crew (null) */
export const dwarfOpen = ({ S, tabUrl, render }, id) => { S.tab = 'dwarves'; S.dwarf = id; S.sub = null; S.subLimit = null; history.pushState(null, '', tabUrl()); render(); };
// the project whose records take the act's DEC: the page's, or the one the crew answer named when the page shows every project
const where = S => (S.project === 'all' ? S.last?.project : S.project);
// the result line of an act that answered { dec, what }: its words, and Undo unless it was an undo itself
const answered = (by, r, undo) => { if (by) { by.what = r.what; by.undo = undo ? null : { act: 'dwarf-undo', word: 'Undo', dec: r.dec }; } };
// the boxes an act's body reads, by its do (a lesson's Edit: the boxes of that lesson's number)
const BOXES = {
  pin: $ => ({ lane: $('#dwarf-pin-lane')?.value }),
  pick: $ => ({ pick: $('#dwarf-pick-layer')?.value }),
  config: $ => ({ roles: [...document.querySelectorAll('.dwarf-config-role:checked')].map(i => i.value), model: $('#dwarf-config-model')?.value ?? '',
    effort: $('#dwarf-config-effort')?.value ?? '', prompt: $('#dwarf-config-prompt')?.value ?? '' }),
  edit: ($, n) => ({ text: $(`#dwarf-edit-text-${n}`)?.value, where: $(`#dwarf-edit-where-${n}`)?.value, fault: $(`#dwarf-edit-fault-${n}`)?.value ?? '' }),
};
export const acts = {
  'dwarf-close': (b, c) => dwarfOpen(c, null),
  'dwarf-act': (b, c) => {
    const { S, $ } = c, d = b.dataset, by = S.by, body = { project: where(S), id: d.dwarf, do: d.do };
    if (d.n) { body.n = Number(d.n); body.why = $('#dwarf-lesson-why')?.value.trim() || undefined; }
    Object.assign(body, BOXES[d.do]?.($, d.n));
    if (d.do === 'reject' && !body.why) { c.err('Reject needs a why: write it in the why box above the lessons.'); return; }
    if (d.do === 'promote') { body.doc = $('#dwarf-lesson-doc')?.value.trim(); if (!body.doc) { c.err('To the docs needs the doc: write its path in the doc box above the lessons.'); return; } }
    if (d.do === 'reset' && !confirmAct({ does: `Reset ${d.name}'s memory: every lesson is archived as one snapshot and pending ones are rejected; its next run starts with none.`, undo: 'Undo on the result line, or Restore on the Memory view' })) return;
    if (d.do === 'retire') {
      body.why = $('#dwarf-why')?.value.trim();
      if (!body.why) { c.err('Retire needs a why: write it in the box beside the button.'); return; }
      if (!confirmAct({ does: `Retire ${d.name}: it takes no new runs (a running run finishes) and its pins go. Its look and career stay under Retired.`, undo: 'Undo on the result line, or Recall under Retired' })) return;
    }
    c.act(async () => answered(by, await c.post('/api/dwarves/act', body), false));
  },
  'dwarf-undo': (b, c) => { const by = c.S.by; c.act(async () => answered(by, await c.post('/api/dwarves/undo', { project: where(c.S), dec: b.dataset.dec }), true)); },
};
