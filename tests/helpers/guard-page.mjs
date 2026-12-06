// guard-speed S2b (RM-b-82): GET /api/guard always takes a part - there is no full view to read. A test reads the Guard the way its
// pages do: the header part (the rows and counts the header, Runs and Settings read), the summary, one sub-view's part, one row whole
// through To fix's &finding=; the Slop page = the summary + each sub-view's part rendered, as loadTab / loadParts draw it.
import { GUARD_SUBS } from '../../engine/dash/guardparts.mjs';
import { renderTab } from '../../engine/dash/ui.mjs';

/** one part's answer (`part` may carry its args: `fix&finding=S-1`); a refused part throws with its status and error */
export async function guardGet(f, part, q = 'project=kestrel') {
  const r = await f.get(`/api/guard?${q}&part=${part}`);
  if (r.status !== 200) throw new Error(`/api/guard ${part}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
/** one row whole (its explain, places, fix words): To fix with that row's batch open; null = not open */
export const guardRow = async (f, id, q) => (await guardGet(f, `fix&finding=${encodeURIComponent(id)}`, q)).fix.batches.flatMap(b => b.rows).find(r => r.id === id) ?? null;
/** the Slop page's html: every sub-view, each from the summary and its own part */
export async function guardPage(f, ctx = { project: 'kestrel' }) {
  const q = `project=${encodeURIComponent(ctx.project)}`, s = await guardGet(f, 'summary', q), parts = await Promise.all(GUARD_SUBS.map(([sub]) => guardGet(f, sub, q)));
  return GUARD_SUBS.map(([sub], i) => renderTab('slop', { ...s, sub, limit: 40, ...parts[i], parts_loading: false }, ctx)).join('');
}
