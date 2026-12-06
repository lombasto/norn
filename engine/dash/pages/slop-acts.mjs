// The Slop page's handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// The To fix chips (Open / Ready) = S.slopKind, kept in the URL (&kind=ready) so Back, a reload and a shared link land on it; a
// repaint of what is already fetched (the filter is in slop.mjs slopFix, no new part). slop-rule (slop-rules-ui S2): a rule's Change on
// Slop > Rules asks the owner's why (none: nothing sent), then POST /api/guarantor - one decision, then overrides.json - and fetches the part again.
export const acts = {
  'slop-rule': (b, { S, post, err, render }) => { const { id, from, was, to, level } = b.dataset;
    const why = prompt(`${id}: ${level ? `${was} to ${level}` : `${from} to ${to}`} on this machine. Your reason (it goes in the decision)`)?.trim(); if (!why) return;
    b.disabled = true;
    return post('/api/guarantor', { project: S.project, id, from, was, to, ...(level ? { level } : {}), why }).then(() => { delete S.parts.slop; render(); }, e => { b.disabled = false; err(e.message); }); },
  'slop-kind': (b, { S, render, tabUrl }) => { S.slopKind = b.dataset.kind === 'ready' ? 'ready' : null; history.replaceState(null, '', tabUrl()); render(); },
};
