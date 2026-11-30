// Norn's one rule for what a file is (META-SLOP-A, SPEC 9.3.3 classes): code / tests / docs / config are counted; generated,
// vendored and fixtures apart. Its own module with no slop imports, so the code index (codeindex.mjs) can read it without an
// import cycle through slop/check.mjs.
import { globToRe } from '../dlvgit.mjs';

export const CLASSES = ['code', 'tests', 'docs', 'config'];
export const APART = ['generated', 'vendored', 'fixtures'];
// first match wins: the apart classes before the counted ones
export const CLASS_RULES = [
  ['vendored', ['**/vendor/**', '**/third_party/**', '**/node_modules/**']],
  ['generated', ['**/package-lock.json', '**/*.lock', '**/*.min.js', '**/*.generated.*']],
  ['fixtures', ['tests/fixtures/**', 'tests/golden/**', '**/testdata/**', '**/__snapshots__/**', '**/snapshots/**']],
  ['tests', ['**/tests/**', '**/tests.rs', '**/*.test.*', '**/*.spec.*', '**/test_*.py', '**/*_test.py', '**/*_test.rs']],
  ['docs', ['**/*.md', '**/*.rst', '**/*.txt', 'docs/**', '**/LICENSE']],
  ['config', ['**/*.json', '**/*.toml', '**/*.yaml', '**/*.yml', '**/*.ini', '**/.gitignore', '**/.gitattributes']],
];
export const classOf = f => CLASS_RULES.find(([, globs]) => globs.some(g => globToRe(g).test(f)))?.[0] || 'code';
