// answer-pending (RM-a-88): the one rule for how a question reads on this home. A question answered here whose primary is another home
// stays `open` in the fold until that home commits it (SPEC 3.8); the fold's own-home `waits` / `refusals` (records.mjs foldHomes) say
// it is answered here and waiting, or that its home refused the answer (open again). Every surface words it through qShown; none keeps
// a copy of the rule. Pure functions of the view: no reads, no clock (the caller formats the time; the CLI prints the ISO ts).

/** qShown(view, question, { time }) -> { key: 'waiting' | 'refused' | <state>, list: 'open' | 'resolved' (where it sits on this home),
 * home?, choice?, ts?, seq?, why?, short (a state column / chip), long (a line of its own) } */
export function qShown(v, q, { time = ts => ts } = {}) {
  const w = q.state === 'open' ? v?.waits?.[q.id] : null, r = q.state === 'open' && !w ? v?.refusals?.[q.id] : null;
  if (w) {
    const c = w.choice ? ` (${w.choice})` : '';
    return { key: 'waiting', list: 'resolved', home: w.home, choice: w.choice, ts: w.ts, seq: w.seq,
      short: `answered here${c}, waiting for home ${w.home}`, long: `answered here ${time(w.ts)}${w.choice ? `: (${w.choice})` : ''}; waiting for home ${w.home}` };
  }
  if (r) return { key: 'refused', list: 'open', home: r.home, why: r.why, ts: r.ts, short: `open again: home ${r.home} refused the answer`, long: `open again: ${r.why}` };
  return { key: q.state, list: q.state === 'open' ? 'open' : 'resolved', short: q.state, long: q.state };
}
/** an open question the owner still has to answer here: not one answered here and waiting for its home */
export const asksOwner = (v, q) => q.state === 'open' && qShown(v, q).key !== 'waiting';
