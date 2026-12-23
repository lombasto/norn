// The pinned tool sets of the slop rules: their locks in the repo (tools/<set>/), and the short hash of a lock that names its install in Norn's cache
// (<state root>/tools/<set>/<hash>, tools.mjs). A leaf: the clean-up of old installs (cleanstores.mjs) reads it without the checkers.
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const TOOL_SETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'tools');
/** the first 12 of a lock file's sha256 */
export const lockHash = lock => crypto.createHash('sha256').update(lock).digest('hex').slice(0, 12);
