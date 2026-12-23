// Trigger results and readiness labels shared by the queue walk and its views. No records I/O here.
export const condText = c => `${c.kind}:${c.id}:${c.state}`;
/** META-GTP-DAG piece 3: the words `norn ready`, META-QUEUE.md and digest sec. 2 print for a row of the fill walk (runs.mjs readiness) */
export const readyWords = r => (r.ready ? 'ready' : `blocked: ${r.terms.join('; ')}`);

/** { met: all met, gone: [why] , conds: [{cond, met, gone}] } for the after list of the queued run self (its id: after.mjs makeEval) */
export function evalAll(after = [], ev, self = null) {
  const conds = after.map(c => ({ cond: condText(c), ...ev(c, self) }));
  return { met: conds.every(c => c.met), gone: conds.filter(c => c.gone).map(c => `${c.cond}: ${c.gone}`), conds };
}
