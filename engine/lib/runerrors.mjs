// Launch decisions and shared errors for the launcher, stop parser and worktree locks. Only text goes to records; run --json carries the reason.
const KINDS = Object.freeze({
  after: 'A prerequisite is unmet or needs a ruling.',
  clock: 'The earliest start time has not arrived.',
  spec: 'The queue spec is unreadable or missing.',
  launch: 'Launch preparation or start failed.',
  leader: 'This home has no confirmed merge leadership.',
  pause: 'A pause holds starts.',
  usage: 'The account usage guard holds the run.',
  limit: 'An executor limit has not reset.',
  growth: 'Main is over its weekly growth limit and the run would add code.',
  cap: 'A worker cap is exhausted or reserved for merges.',
  'cap-order': 'An older run has precedence on a shared cap.',
  tree: 'A writer holds a required worktree.',
  'merge-slot': 'The repository has no free merge slot.',
  'merge-stage': 'A writer prevents a rebase merge.',
  dwarf: 'The crew store or a pinned dwarf is unavailable.',
  claim: 'A work claim prevents dispatch.',
  collide: 'Another lane conflicts with this run.',
  share: 'A project ceiling, reserve or fair turn prevents dispatch.',
  resources: 'Free memory or CPU headroom is insufficient.',
  auth: 'The harness needs sign-in or a probe.',
  refused: 'A guard refused the operation without a more specific gate.',
});
export function reason(kind, text, resource, retry = true) {
  if (!Object.hasOwn(KINDS, kind)) throw new TypeError(`unknown run reason: ${kind}`);
  return { kind, retry, ...(resource == null ? {} : { resource }), text };
}
export class RunRefused extends Error {
  constructor(msg, code, why = reason('refused', msg)) { super(msg); this.code = code; this.reason = why; }
  static from(why, code) { return new RunRefused(why.text, code, why); }
}
export class RunError extends Error { constructor(msg, code = 2) { super(msg); this.code = code; } }
