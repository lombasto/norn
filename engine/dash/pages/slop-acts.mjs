// The Slop page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// The To fix chips (Open / Ready) = S.slopKind, kept in the URL (&kind=ready) so Back, a reload and a shared link land on it; a
// repaint of what is already fetched (the filter is in slop.mjs slopFix, no new part). slop-rule (slop-rules-ui S2): a rule's Change on
// Slop > Rules asks the owner's why (none: nothing sent), then POST /api/guarantor - one decision, then overrides.json - and fetches the part again.
// slop-store (S3): Record as found, Accept a hand edit, Undo a change - the same why, POST /api/slop/rules (found | accept | undo), the part again.
export const acts = {
  'slop-rule': (b, { S, post, err, render }) => { const { id, from, was, to, level } = b.dataset;
    const why = prompt(`${id}: ${level ? `${was} to ${level}` : `${from} to ${to}`} on this machine. Your reason (it goes in the decision)`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/guarantor', { project: S.project, id, from, was, to, ...(level ? { level } : {}), why }).then(() => { delete S.parts.slop; render(); }, e => { b.disabled = false; err(e.message); }); },
  'slop-store': (b, { S, post, err, render }) => { const { store, file, id, dec } = b.dataset;
    const why = prompt(store === 'found' ? 'Record the rule files as they are now (one decision). Your reason' : store === 'accept' ? `${file} was edited outside Norn: accept the edit (one decision). Your reason` : `${id}: undo ${dec} on this machine (a new decision). Your reason`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/slop/rules', { project: S.project, act: store, ...(file ? { file } : {}), ...(id ? { id, dec } : {}), why }).then(() => { delete S.parts.slop; render(); }, e => { b.disabled = false; err(e.message); }); },
  'slop-kind': (b, { S, render, tabUrl }) => { S.slopKind = b.dataset.kind === 'ready' ? 'ready' : null; history.replaceState(null, '', tabUrl()); render(); },
};
