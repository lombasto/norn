// The Slop page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// slop-chop: look for the next chop, start it (confirmed) or skip it (the owner's why), POST /api/slop/chop. slop-rule (slop-rules-ui S2): a
// rule's Change on Slop > Rules asks the owner's why (none: nothing sent), then POST /api/guarantor - one decision, then overrides.json.
// slop-store (S3): Record as found, Accept a hand edit, Undo a change - the same why, POST /api/slop/rules (found | accept | undo). After
// each the page is read again.
import { confirmAct } from '../confirm.mjs';
import { CHOP_DOING } from './slop.mjs';
// the button waits for its answer (a start makes a lane and its worktree first): off meanwhile, on again when it was refused. A refusal reads the page again
// first, as what was tapped may not be the next one any more, then says why
const send = (b, { post, err, render }, url, body, busy = null) => { const words = b.textContent; b.disabled = true; if (busy) b.textContent = busy;
  return post(url, body).then(() => { err(''); return render(); }, async e => { b.disabled = false; b.textContent = words; await render(); err(e.message); }); };
export const acts = {
  'slop-chop': (b, c) => { const { do: act, target } = b.dataset;
    if (act === 'start' && !confirmAct({ does: 'Start this chop now: Norn makes a lane for it and queues one run. The cut lands only when its tests pass and it leaves less code.', undo: 'Stop in its run on the Runs page, once it runs' })) return;
    const why = act === 'skip' ? prompt('Skip this one: why does it stay? (it is kept with the target)')?.trim() : null; if (act === 'skip' && !why) return;
    return send(b, c, '/api/slop/chop', { project: c.S.project, act, ...(target ? { target } : {}), ...(why ? { why } : {}) }, CHOP_DOING[act]); },
  'slop-rule': (b, c) => { const { id, from, was, to, level } = b.dataset;
    const why = prompt(`${id}: ${level ? `${was} to ${level === 'none' ? "the rule file's own levels" : level}` : `${from} to ${to}`} on this machine. Your reason (it goes in the decision)`)?.trim(); if (!why) return;
    return send(b, c, '/api/guarantor', { project: c.S.project, id, from, was, to, ...(level ? { level } : {}), why }); },
  'slop-store': (b, c) => { const { store, file, id, dec } = b.dataset;
    const why = prompt(store === 'found' ? 'Record the rule files as they are now (one decision). Your reason' : store === 'accept' ? `${file} was edited outside Norn: accept the edit (one decision). Your reason` : `${id}: undo ${dec} on this machine (a new decision). Your reason`)?.trim(); if (!why) return;
    return send(b, c, '/api/slop/rules', { project: c.S.project, act: store, ...(file ? { file } : {}), ...(id ? { id, dec } : {}), why }); },
};
