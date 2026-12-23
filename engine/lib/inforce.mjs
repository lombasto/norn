// Which of the owner's orders (directives) still bind. A record leaves the state `active` only when somebody writes done, supersede or revoke, and
// nobody does so for an order that ends by itself: one with an expiry that has passed, or one given to lanes (scope) that are all archived. On
// 2026-12-22 that was 38 of one project's 56 active orders, and every check-in read all 56 as binding. Such an order is over: no reader that
// tells an agent or the owner what binds lists it. The record stays `active`, so done / supersede / revoke still take it, and an order of a lane
// that is opened again binds again. Pure, no imports: views.mjs and dupdirs.mjs read it too.

const bareLane = s => String(s).replace(/^L:/, '').split('/').pop();   // a scope names a lane with or without its home

/** the active orders that are over at `now` (ms), of the folded items ({ id: item } or a list) -> Map id -> why, in words */
export function ordersOver(items, now) {
  const all = Object.values(items || {}), open = new Map(), out = new Map();   // open: a lane's name -> a lane of that name, of any home, is not archived
  for (const i of all) if (i.kind === 'lane') { const n = bareLane(i.id); open.set(n, open.get(n) || i.state !== 'archived'); }
  for (const d of all) if (d.kind === 'directive' && d.state === 'active') {
    const { expires_utc: end, scope } = d.data ?? {};
    if (end && Date.parse(end) <= now) out.set(d.id, `ran out ${String(end).slice(0, 10)}`);
    else if (scope?.length && scope.every(s => open.get(bareLane(s)) === false)) out.set(d.id, scope.length === 1 ? `its lane ${bareLane(scope[0])} is archived` : 'its lanes are archived');
  }
  return out;
}
/** the orders that bind at `now` (ms), of the folded items, in their order */
export const ordersInForce = (items, now) => { const over = ordersOver(items, now); return Object.values(items || {}).filter(i => i?.kind === 'directive' && i.state === 'active' && !over.has(i.id)); };
