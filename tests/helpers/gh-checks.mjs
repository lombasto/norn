// land-waits-for-checks: a fake gh's answers to the two reads Norn makes before it asks GitHub to merge a PR (mergeland.mjs autoMerge):
// `gh api graphql` (the PR's head, base, merge state and the rollup of its last commit with that commit's sha) and
// `gh api repos/<slug>/rules/branches/<base>`. Any other call: null (the fake answers it). Default: the branch rules require no check and
// GitHub can merge the PR now (CLEAN), the rollup is of the head, so the merge is asked as before the wait. No network.
export const HEAD = 'c'.repeat(40);
/** checksAnswer(args, { head, base, required: [contexts], rollup: [rollup entries], rollupOf (the rollup's commit; default the head), mergeState }) -> { code, out, err } | null */
export function checksAnswer(args, { head = HEAD, base = 'main', required = [], rollup = [], rollupOf = head, mergeState = 'CLEAN' } = {}) {
  if (args[0] === 'api' && args[1] === 'graphql') return { code: 0, out: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: head, baseRefName: base, mergeStateStatus: mergeState, commits: { nodes: [{ commit: { oid: rollupOf, statusCheckRollup: rollup.length ? { contexts: { nodes: rollup } } : null } }] } } } } }), err: '' };
  if (args[0] === 'api' && /^repos\/[^/]+\/[^/]+\/rules\/branches\//.test(args[1])) return { code: 0, out: JSON.stringify(required.length ? [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: required.map(context => ({ context })) } }] : []), err: '' };
  return null;
}
/** a check run of the rollup: status COMPLETED with its conclusion, else the status (IN_PROGRESS, QUEUED) */
export const run = (name, conclusion, status = conclusion ? 'COMPLETED' : 'IN_PROGRESS') => ({ __typename: 'CheckRun', name, status, conclusion: conclusion || null });
