// Render-on-change scheduling and the motion policy (DEC-683, CONCEPTS "Kept rules"): the dash costs ~nothing when nothing
// changes. No free-running timer or requestAnimationFrame loop: a frame / refetch happens only after a poke (a stream event,
// a click), coalesced; a hidden tab defers it until visible (one catch-up render); QUIET holds a static frame; the user's
// prefers-reduced-motion means no travel / motes. Pure (timers and visibility are injected) so node tests drive it. dash-speed S14:
// the page's two transitions (a new row, a tab switch) and the rule for which rows are new, at the end.

// may anything move? (the root gets class "motion" only when this is true; every animation in norn.css is scoped under it)
export const motionAllowed = ({ quiet = false, reduced = false, hidden = false } = {}) => !quiet && !reduced && !hidden;

/**
 * createScheduler({ render, hidden, coalesceMs = 120, setTimer, clearTimer }) -> { poke(reason), visible(), drop(), stats() }
 * render: async () => void (one refetch + paint); hidden: () => bool. poke() during a render queues exactly one more. drop(): a direct
 * render (a click) refetches everything after the waiting pokes arrived, so they are covered: no second strip / page fetch behind it.
 */
export function createScheduler({ render, hidden = () => false, coalesceMs = 120, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null, busy = false, again = false, deferred = false, renders = 0;
  const reasons = new Set();
  async function run() {
    timer = null;
    if (hidden()) { deferred = true; return; }
    if (busy) { again = true; return; }
    busy = true; renders++; const why = [...reasons]; reasons.clear();
    try { await render(why); } finally {
      busy = false;
      if (again) { again = false; poke('again'); }
    }
  }
  function poke(reason = 'change') {
    reasons.add(reason);
    if (hidden()) { deferred = true; return; }
    if (timer !== null) return;
    timer = setTimer(run, coalesceMs);
  }
  // the tab became visible: render once if anything arrived while hidden
  function visible() { if (deferred) { deferred = false; poke('visible'); } }
  function drop() { if (timer !== null) { clearTimer(timer); timer = null; } reasons.clear(); }
  return { poke, visible, drop, stats: () => ({ renders, pending: timer !== null || deferred, busy }) };
}

// ---- dash-speed S14 (DIR-b-37 "not as fluid or animated as the harness"): two short transitions, each with a purpose. A row new to a
// list fades in (ENTER_MS), so the eye finds what just landed; a tab switch fades its new paint in (SWAP_MS), never the old data out
// first. Both run on the Web Animations API after the paint is in the DOM: the first frame already shows the row or page (nothing waits
// on them, and no sheet holds an animation). Only under the root's "motion" class (motionAllowed: not reduced motion, not QUIET, shown).
// The Norn look has no translucency (norn.css palette lock), so there a row or page is revealed in 3 hard steps instead of a fade.
export const ENTER_MS = 150, SWAP_MS = 120;
/** kind 'enter' (a row) | 'swap' (a tab's page) -> [keyframes, options] for el.animate; norn: the Norn look's stepped reveal */
export function fx(kind, norn = false) {
  const ms = kind === 'swap' ? SWAP_MS : ENTER_MS;
  if (norn) return [[{ clipPath: kind === 'swap' ? 'inset(0 0 66% 0)' : 'inset(0 66% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: ms, easing: 'steps(3, start)' }];
  return [[{ opacity: kind === 'swap' ? 0.35 : 0.2 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' }];
}
/** the keys new to a list (cur, in order) that were not on the page before (a Set); none when there was no "before" (another tab or
 *  project was shown: the swap covers it) or when more than max are new (a filter or a view changed the list: no row is news) */
export function freshOf(before, cur, max = 8) {
  if (!before) return [];
  const out = cur.filter(k => !before.has(k));
  return out.length > max ? [] : out;
}
// the rows a list is made of: a key per row (an id, a thread line's data-key)
export const ROWS = 'li[id], li[data-key], tr[id], article[id]';
export const rowKey = el => el.id || el.dataset?.key || '';
/** play kind on els when root may move (root: the page's <html>, injected for tests) -> how many were played */
export function play(els, kind, root = globalThis.document?.documentElement) {
  if (!root?.classList.contains('motion')) return 0;
  const [k, o] = fx(kind, root.classList.contains('norn')); let n = 0;
  for (const el of els) if (el?.animate) { el.animate(k, o); n++; }
  return n;
}
/** the rows under host new since `before` (rowKeys of the same list, taken before the change) fade in; -> the rows played */
export const rowKeys = host => new Set([...(host?.querySelectorAll(ROWS) ?? [])].map(rowKey).filter(Boolean));
export function enterNew(host, before, root) {
  if (!host) return 0;
  const els = [...host.querySelectorAll(ROWS)], keys = new Set(freshOf(before, els.map(rowKey).filter(Boolean)));
  return keys.size ? play(els.filter(e => keys.has(rowKey(e))), 'enter', root) : 0;
}
