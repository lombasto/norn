// land-waits-for-checks: a fake gh's answers to the two reads Norn makes before it asks GitHub to merge a PR (mergeland.mjs autoMerge):
// `gh pr view <url> --json headRefOid,baseRefName,statusCheckRollup` and `gh api repos/<slug>/rules/branches/<base>`. Any other call: null
// (the fake answers it). Default: the branch rules require no check, so the merge is asked as before the wait. No network.
export const HEAD = 'c'.repeat(40);
/** checksAnswer(args, { head, base, required: [contexts], rollup: [statusCheckRollup entries] }) -> { code, out, err } | null */
export function checksAnswer(args, { head = HEAD, base = 'main', required = [], rollup = [] } = {}) {
  if (args[0] === 'pr' && args[1] === 'view') return { code: 0, out: JSON.stringify({ headRefOid: head, baseRefName: base, statusCheckRollup: rollup }), err: '' };
  if (args[0] === 'api' && /^repos\/[^/]+\/[^/]+\/rules\/branches\//.test(args[1])) return { code: 0, out: JSON.stringify(required.length ? [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: required.map(context => ({ context })) } }] : []), err: '' };
  return null;
}
/** a check run of the rollup: status COMPLETED with its conclusion, else the status (IN_PROGRESS, QUEUED) */
export const run = (name, conclusion, status = conclusion ? 'COMPLETED' : 'IN_PROGRESS') => ({ __typename: 'CheckRun', name, status, conclusion: conclusion || '', workflowName: 'ci' });
