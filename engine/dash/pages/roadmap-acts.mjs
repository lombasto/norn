// Roadmap controls share one filter state. The drawer submits the operation named by its button.
import { rmScopeNext } from './roadmap.mjs';
export const acts = {
  'rm-project': (b, c) => c.choose(b.dataset.rmProject),
  'rm-scope': (b, { S, rmSet }) => rmSet({ ...S.rm, scope: rmScopeNext(S.rm.scope ?? null, b.dataset.rmScope), item: null }),
  'rm-view': (b, { S, rmSet }) => { rmSet({ ...S.rm, view: b.dataset.rmView });
    try { localStorage.setItem('meta-rmview', b.dataset.rmView); } catch { /* Storage unavailable: keep the view for this page. */ } },
  'rm-clear': (b, { S, rmSet }) => rmSet({ view: S.rm.view }),
  'rm-toggle': (b, { S, rmSet }) => { const k = b.dataset.rmfSet; rmSet({ ...S.rm, [k]: !S.rm[k], item: null }); },
  'rm-jump': b => { const el = document.getElementById(b.dataset.rmJump); if (el) { el.open = true; el.scrollIntoView({ block: 'start' }); } },
  'rm-edit': (b, c, e) => { e.preventDefault(); return c.openRmEd(b.dataset.rmEdit); },
  'rm-submit': (b, c) => c.submitRmEd(b),
};
