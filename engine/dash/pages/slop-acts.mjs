// The Slop page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// The To fix chips (Open / Ready) = S.slopKind, kept in the URL (&kind=ready) so Back, a reload and a shared link land on it; a
// repaint of what is already fetched (the filter is in slop.mjs slopFix, no new part). slop-rule (slop-rules-ui S2): a rule's Change on
// Slop > Rules asks the owner's why (none: nothing sent), then POST /api/guarantor - one decision, then overrides.json - and fetches the part again.
// slop-store (S3): Record as found, Accept a hand edit, Undo a change - the same why, POST /api/slop/rules (found | accept | undo), the part again.
import { confirmAct } from '../confirm.mjs';
export const acts = {
  'fixall-open': (b, { S, render }) => { S.fixall = { keys: null, picks: {} }; window.scrollTo(0, 0); render(); },
  'fixall-close': (b, { S, render }) => { S.fixall = null; render(); },
  'fx-way': ({ dataset: d }, { S, fxCount }) => { const f = S.fixall; if (!f || f.sent) return; if (f.picks[d.key] === d.way) delete f.picks[d.key]; else f.picks[d.key] = d.way;
    document.querySelectorAll('#fixall [data-act=fx-way]').forEach(x => x.setAttribute('aria-pressed', String(f.picks[x.dataset.key] === x.dataset.way))); fxCount(); },
  'fixall-send': (b, { S, act, post, fxKeys }) => { const f = S.fixall; if (!f || f.sent) return; fxKeys(); b.disabled = true;
    return act(async () => { f.sent = await post('/api/fixall', { project: S.project, sig: b.dataset.sig, keys: [...f.keys], picks: f.picks }); }).finally(() => { if (!f.sent) b.disabled = false; }); },
  'slop-rate': (b, { S, act, post }) => { const d = b.dataset; b.disabled = true; act(() => post('/api/slop/rate', { project: S.project, fp: d.fp, up: d.up === '1' })); },
  'slop-batch': ({ dataset: d }, { S, render }) => { S.batch = d.batch || null; S.subLimit = null; render(); },
  'fx-skip': ({ dataset: d }, { S, fxPaint }) => { const k = (S.fxSkip ??= {})[d.run] ??= new Set(); if (k.has(d.file)) k.delete(d.file); else k.add(d.file); fxPaint(); },
  'fixresult': ({ dataset: d }, { S, act, post }) => { if (d.declined === '1' || confirmAct({ does: d.choice === 'discard' ? `Discard the fix from ${d.run}: its changes are thrown away and nothing is applied.` : 'Apply these changes: Norn records a decision and a directive that ask the next check-in to make them. Norn edits no file itself.', undo: d.choice === 'discard' ? null : 'Revoke the directive on the Records page' })) return act(() => post('/api/fixresult', { project: d.project, run: d.run, choice: d.choice, skip: [...(S.fxSkip?.[d.run] || [])] })); },
  'fixdecline': ({ dataset: d }, { $, act, post, err }) => { const scope = d.verdict === 'rescope' ? ($(`#gscope-${CSS.escape(d.id)}`)?.value ?? '').trim() : null;
    if (d.verdict === 'rescope' && !scope) { err('Type the new fix first (for example: trim it in place).'); return; }
    act(() => post('/api/fixdecline', { project: d.project, id: d.id, verdict: d.verdict, ...(scope ? { scope } : {}) })); },
  'fixall-rest': ({ dataset: d }, { act, post }) => act(() => post('/api/fixall', { project: d.project, rest: d.dir })),
  'slop-rule': (b, { S, post, err, render }) => { const { id, from, was, to, level } = b.dataset;
    const why = prompt(`${id}: ${level ? `${was} to ${level === 'none' ? "the rule file's own levels" : level}` : `${from} to ${to}`} on this machine. Your reason (it goes in the decision)`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/guarantor', { project: S.project, id, from, was, to, ...(level ? { level } : {}), why }).then(() => { delete S.parts.slop; render(); }, e => { b.disabled = false; err(e.message); }); },
  'slop-store': (b, { S, post, err, render }) => { const { store, file, id, dec } = b.dataset;
    const why = prompt(store === 'found' ? 'Record the rule files as they are now (one decision). Your reason' : store === 'accept' ? `${file} was edited outside Norn: accept the edit (one decision). Your reason` : `${id}: undo ${dec} on this machine (a new decision). Your reason`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/slop/rules', { project: S.project, act: store, ...(file ? { file } : {}), ...(id ? { id, dec } : {}), why }).then(() => { delete S.parts.slop; render(); }, e => { b.disabled = false; err(e.message); }); },
  'slop-kind': (b, { S, render, tabUrl }) => { S.slopKind = b.dataset.kind === 'ready' ? 'ready' : null; history.replaceState(null, '', tabUrl()); render(); },
};
