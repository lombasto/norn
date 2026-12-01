// Norn's one rule for what a file is (META-SLOP-A, SPEC 9.3.3 classes): code / tests / docs / config are counted; generated,
// vendored and fixtures apart. Its own module with no slop imports, so the code index (codeindex.mjs) can read it without an
// import cycle through slop/check.mjs.
import { globToRe } from '../dlvgit.mjs';

export const CLASSES = ['code', 'tests', 'docs', 'config'];
export const APART = ['generated', 'vendored', 'fixtures'];
// first match wins: the apart classes before the counted ones
export const CLASS_RULES = [
  ['vendored', ['**/vendor/**', '**/third_party/**', '**/node_modules/**']],
  // the packs `norn gen` writes (<state>/packs/<role>.<family>.md: the files a K14 finding names) are generated too
  ['generated', ['**/package-lock.json', '**/*.lock', '**/*.min.js', '**/*.generated.*', '**/packs/*.*.md']],
  ['fixtures', ['tests/fixtures/**', 'tests/golden/**', '**/testdata/**', '**/__snapshots__/**', '**/snapshots/**']],
  ['tests', ['**/tests/**', '**/tests.rs', '**/*.test.*', '**/*.spec.*', '**/test_*.py', '**/*_test.py', '**/*_test.rs']],
  ['docs', ['**/*.md', '**/*.rst', '**/*.txt', 'docs/**', '**/LICENSE']],
  ['config', ['**/*.json', '**/*.toml', '**/*.yaml', '**/*.yml', '**/*.ini', '**/.gitignore', '**/.gitattributes']],
];
export const classOf = f => CLASS_RULES.find(([, globs]) => globs.some(g => globToRe(g).test(f)))?.[0] || 'code';
/**
 * RM-27 S2: where a finding's file comes from, for the reader fixing it: 'generated' (fix the generator or its input, not the file),
 * 'fixture' (test data, wrong on purpose) or null. The one answer, from classOf; projectDir reads an absolute path inside it from there.
 */
export function originOf(file, projectDir = null) {
  const f = String(file).replace(/\\/g, '/'), d = projectDir && String(projectDir).replace(/\\/g, '/').replace(/\/$/, '') + '/';
  return { generated: 'generated', fixtures: 'fixture' }[classOf(d && f.toLowerCase().startsWith(d.toLowerCase()) ? f.slice(d.length) : f)] || null;
}
