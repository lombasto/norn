// The Records and Ledger pages' handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// A chip flips its view (pages/ledger.mjs recView / ledgerView, kept through stream repaints) and the page renders again; an id opens
// the record in the dashboard's drawer (#srcview, the code viewer's: the head and body are the record's). A row is the list's part only
// (S10a): the drawer asks GET /api/record for the whole record and its weight, the head painted from the row meanwhile.
import DOMPurify from '/vendor/purify.es.mjs';
import { recView, ledgerView, recordHead, renderRecord } from './ledger.mjs';
import { proseKeys } from './inbox-acts.mjs';
const flip = (set, k) => { if (set.has(k)) set.delete(k); else set.add(k); };
const V = f => (b, { render }) => { f(b.dataset.show ?? ''); render(); };
// records-speed S1: a Records filter refetches (the server filters and pages: pages/ledger.mjs recordsLoad) from its first page;
// "Show older" adds the next page
const R = f => V(k => { f(k); recView.pages = 1; });
export const acts = {
  'rec-kind': R(k => flip(recView.kinds, k)),
  'rec-state': R(k => flip(recView.states, k)),
  'rec-age': R(k => { recView.age = k; }),
  'rec-lane': R(k => { recView.lane = k; }),
  'rec-sort': R(k => { recView.sort = k; }),
  'rec-more': V(() => { recView.pages++; }),
  'ledger-kind': V(k => flip(ledgerView.kinds, k)),
  'rec-open': (b, c) => {
    const { S, $, get } = c, d = S.last || {}, id = b.dataset.id, r = [...(d.directives || []), ...(d.decisions || [])].find(x => x.id === id);
    $('#dlv').hidden = true; $('#rmed').hidden = true; $('#srcview').hidden = false;
    $('#srcview-head').innerHTML = r ? DOMPurify.sanitize(recordHead(r)) : '';
    $('#srcview-body').innerHTML = '<p class="small mute">loading ...</p>';
    S.recOpen = id;   // a later tap wins: an earlier answer landing after it paints nothing
    // readable-text S7: the drawer's texts get the page's keys (ctx.prose), as the rows do
    const paint = x => { if (S.recOpen === id) $('#srcview-body').innerHTML = DOMPurify.sanitize(renderRecord(x, d, { project: S.project, now: Date.now(), prose: proseKeys(c) })); };
    get(`/api/record?project=${encodeURIComponent(d.project ?? S.project)}&id=${encodeURIComponent(id)}`).then(v => paint(v.record), () => paint(null));
  },
};
