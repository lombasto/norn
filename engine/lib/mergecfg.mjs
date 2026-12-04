// A project's merge settings (project.json `merge` over the defaults): their own module, below mergeq.mjs and mergeland.mjs, so
// merge-land can read them without importing the merge queue (mergeq -> landing -> mergeland -> mergeq was a K10 cycle).
import { deliverableConfig } from './deliverables.mjs';
import { fwd } from './dlvmerge.mjs';
import { subdirOf } from './monorepo.mjs';
import { mergeReview } from './policy.mjs';

const MQ_DEFAULTS = { batch_max: 4 };

/** project.json `merge` over the defaults: { gate {cmd, timeout_min, fast, dir (the folder it runs in), env (its variables: every gate gets them -
 *  the batch, the landing's declared gate, the Done check)} | null, batch_max, scratch (the batch worktree), ui (path globs),
 *  review (hand-landing H1b: policy.merge.review - none | controller, the Settings key; deliverables.mjs verdictHold) } */
// a monorepo project (project.subdir): the gate runs from that folder (gate.dir, unless set) and the scratch is the project's own
export function mergeConfig(project = {}) {
  const m = project.merge || {}, d = deliverableConfig(project), sub = subdirOf(project);
  const gate = m.gate ? { ...m.gate, ...(m.gate.dir === undefined && sub ? { dir: sub } : {}) } : null;
  return { ...MQ_DEFAULTS, ...m, gate, ui: m.ui || [], scratch: fwd(m.scratch || (sub ? `${d.repo}-mq-${project.name}` : `${d.repo}-mq`)), repo: d.repo, main: d.main, remote: d.remote, native: d.native, review: mergeReview(project.policy) };
}
