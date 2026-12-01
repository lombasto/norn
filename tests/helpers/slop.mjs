// DEC-a-810: no test installs a tool from the network. A slop check that runs the real tools fetches ESLint / ast-grep (npm ci) and the
// secrets scanner (a GitHub download) into an empty META_ROOT's tool cache; on CI that download decided three tests (PR #331, #337,
// #351), each switching it off its own way. This is the one way: a fixture about slop but not about its tools calls noToolRules on
// its project folder (a check in another process reads it), or passes NO_TOOL as the in-process tool runner; a fixture not about slop
// sets policy.slop.enabled false. The rule list is computed (a rule whose tool or scanner is installed), so a new one is covered too.
import fs from 'node:fs';
import path from 'node:path';
import { loadRules } from '../../engine/lib/slop/check.mjs';
import { TOOLS, SCANNERS } from '../../engine/lib/slop/tools.mjs';

const EMPTY_SARIF = JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name: 'gitleaks' } }, results: [] }] });
/** the in-process tool runner that finds nothing: ESLint and ast-grep an empty JSON list, the secrets scan an empty SARIF 2.1.0 log */
export const NO_TOOL = rule => (rule.kind === 'command' ? null : rule.tool === 'sarif' ? EMPTY_SARIF : '[]');

/** switch every built-in rule whose tool is installed off in <pdir>/rules/slop/overrides.json (merged into one already there); returns pdir */
export function noToolRules(pdir) {
  const f = path.join(pdir, 'rules', 'slop', 'overrides.json'), cur = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  for (const r of loadRules().filter(r => SCANNERS[r.scan] || TOOLS[r.tool])) cur[r.id] = { ...cur[r.id], enabled: false };
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(cur, null, 2) + '\n');
  return pdir;
}
