// The Records and Ledger pages' handlers: data-act -> fn(el, c), dispatched by index.html's one registry (see pages/lanes-acts.mjs for c).
// A chip flips its view (pages/ledger.mjs recView / ledgerView, kept through stream repaints) and the page renders again; an id opens
// the record in the dashboard's drawer (#srcview, the code viewer's: the head and body are the record's, through the page's sanitizer c.sanitize). A row is the list's part only
// (S10a): the drawer asks GET /api/record for the whole record and its weight, the head painted from the row meanwhile.
// X2d: a MAIL chip in any text (prose.mjs open-mail) and a typed MAIL (index.html gotoOpen) open Records with Mail on, that mail the page's place.
import { confirmAct } from '../confirm.mjs';
import { recView, ledgerView, recordHead, renderRecord } from './ledger.mjs';
import { proseKeys } from './inbox-acts.mjs';
const flip = (set, k) => { if (set.has(k)) set.delete(k); else set.add(k); };
const V = f => (b, { render }) => { f(b.dataset.show ?? ''); render(); };
/** a mail opened: Records, in the chip's project, with Mail on and the mail as the page's place (rec-<id>: marked and scrolled to after the
 *  paint; not the search filter, the records stay listed); recordsLoad asks for it by id, so it is there past the limit. A new history entry: Back returns */
export function mailGo(c, id, project) {
  const S = c.S; if (project && S.project !== project) { S.project = project; c.openStream(); }
  recView.kinds.add('mail'); S.tab = 'records'; S.sub = null; S.place = { tab: 'records', id }; S.placeGo = true; history.pushState(null, '', c.tabUrl()); c.render();
}
export const acts = {
  'revoke': ({ dataset: d }, { act, post }) => { if (confirmAct({ does: `Revoke ${d.id}: the check-in no longer reads it.` })) return act(() => post('/api/directive/revoke', { project: d.project, id: d.id })); },
  'overrule': ({ dataset: d }, { act, post }) => { const t = prompt(`Overrule ${d.id}: what instead?`); if (t) act(() => post('/api/decision/overrule', { project: d.project, id: d.id, text: t })); },
  directive: (b, { dirSend }) => { const t = prompt('New directive (binds the check-in):'); if (t) dirSend({ project: b.dataset.project, text: t }); },
  'dup-close': (b, { S, paintDup }) => { S.dupAsk = null; paintDup(); },
  'dup-replace': (b, { S, dirSend }) => { if (S.dupAsk) return dirSend(S.dupAsk, { replace: b.dataset.id }); },
  'dup-new': (b, { S, dirSend }) => { if (S.dupAsk) return dirSend(S.dupAsk, { new: true }); },
  'directive-retry': ({ dataset: d }, { dirOut, dirSend }) => { const x = dirOut.get(Number(d.k)); if (x?.state !== 'failed') return; const t = prompt('New directive (binds the check-in):', x.text); if (t) dirSend({ ...x, text: t }); },
  'dup-open': ({ dataset: d }, { S, paintDup, render }) => { S.dupAsk = null; paintDup(); S.tab = 'records'; S.find = d.id; S.jump = 'rec-' + d.id; history.replaceState(null, '', `?project=${encodeURIComponent(S.project)}&tab=records`); render(); },
  'rec-kind': V(k => flip(recView.kinds, k)),
  'rec-state': V(k => flip(recView.states, k)),
  'rec-age': V(k => { recView.age = k; }),
  'rec-lane': V(k => { recView.lane = k; }),
  'rec-sort': V(k => { recView.sort = k; }),
  'open-mail': (b, c) => mailGo(c, b.dataset.mail, b.dataset.project),
  'rec-open': (b, c) => {
    const { S, $, get, sanitize } = c, d = S.last || {}, id = b.dataset.id, r = [...(d.directives || []), ...(d.decisions || [])].find(x => x.id === id);
    $('#dlv').hidden = true; $('#rmed').hidden = true; $('#srcview').hidden = false;
    $('#srcview-head').innerHTML = r ? sanitize(recordHead(r)) : '';
    $('#srcview-body').innerHTML = '<p class="small mute">loading ...</p>';
    S.recOpen = id;   // a later tap wins: an earlier answer landing after it paints nothing
    // readable-text S7: the drawer's texts get the page's keys (ctx.prose), as the rows do
    const paint = x => { if (S.recOpen === id) $('#srcview-body').innerHTML = sanitize(renderRecord(x, d, { project: S.project, now: Date.now(), prose: proseKeys(c) })); };
    get(`/api/record?project=${encodeURIComponent(d.project ?? S.project)}&id=${encodeURIComponent(id)}`).then(v => paint(v.record), () => paint(null));
  },
};

export const ledgerActs = {
  'ledger-kind': V(k => flip(ledgerView.kinds, k)),
  'ledger-more': (b, { S, render }) => { S.ledgerN += 100; render(); },
  'claim-take': ({ dataset: d }, { act, post }) => { if (confirmAct({ does: `Take over ${d.lane}: its home stops the run at its next renew, and this home claims the lane.` })) return act(() => post('/api/claim/take', { project: d.project, lane: d.lane })); },
};
