// The Tests tab's file helpers: which suite a folder holds, the answer of `norn tests for` over impact.json (source file -> the test
// files that cover it) and the code viewer's path guard, and classify (source vs test), and the project's python for a pytest command.
// testpolicy.mjs reads times.json and impact.json for its picks. Node built-ins and the monorepo leaf only.
import fs from 'node:fs';
import path from 'node:path';
import { projectHome, inDir } from './monorepo.mjs';

const fwd = s => String(s).split('\\').join('/');
export const TIMES_FILE = 'times.json', IMPACT_FILE = 'impact.json';

// ---------- which suite a folder holds ----------
/** 'node:test' (tests/*.test.mjs) | 'pytest' (tests/**\/test_*.py or *_test.py, two levels deep) | null (neither) */
export function suiteKind(dir) {
  const ls = d => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
  const top = ls(path.join(dir, 'tests'));
  if (top.some(e => e.isFile() && e.name.endsWith('.test.mjs'))) return 'node:test';
  const py = n => /^test_.*\.py$|_test\.py$/.test(n);
  if (top.some(e => e.isFile() && py(e.name)) || top.some(e => e.isDirectory() && ls(path.join(dir, 'tests', e.name)).some(x => x.isFile() && py(x.name)))) return 'pytest';
  return null;
}

// ---------- the project's python (RM-b-20 S4: the pytest group commands; no project.json field, DEC-b-138) ----------
const PY = /^(python(\d+(\.\d+)?)?|py)(\.exe)?$/i;
/** the first word of a command line (quoted or not) */
const firstWord = cmd => { const m = String(cmd ?? '').trim().match(/^"([^"]+)"|^'([^']+)'|^(\S+)/); return m ? m[1] ?? m[2] ?? m[3] : null; };
/** the project's interpreter -> { python, from }: merge.gate.cmd's first word when it is a python (a relative path from the gate's
 *  folder; runGate drops VIRTUAL_ENV, so only a named one counts), else <project folder>/.venv's, else the PATH's `python` */
export function pythonOf(project) {
  const gate = project?.merge?.gate, w = firstWord(gate?.cmd), home = project?.root ? projectHome(project) : null;
  if (w && PY.test(w.split(/[\\/]/).pop())) {
    const rel = /[\\/]/.test(w) && !path.isAbsolute(w) && !/^[a-z]:/i.test(w) && home;
    return { python: rel ? fwd(path.join(gate.dir !== undefined ? inDir(path.resolve(project.root), gate.dir) : home, w)) : w, from: 'merge.gate.cmd' };
  }
  if (home) for (const v of ['.venv/Scripts/python.exe', '.venv/bin/python']) if (fs.existsSync(path.join(home, v))) return { python: fwd(path.join(home, v)), from: `${home}/.venv` };
  return { python: 'python', from: 'PATH' };
}

// ---------- test impact: which test files cover a source file ----------
/** what the map says of a file it holds with no test: it is read from the imports, so it can miss a test that starts the file as a program:
 *  "not covered" would say more than it knows (pages/tests.mjs has the same words) */
export const NO_TEST = 'no test found that imports';
/** the answer of `norn tests for <files>`: per asked file the test files covering it (a test file asked for is itself); known = the map holds
 *  it, with a test or with none found (uncovered) -> { rows: [{ file, tests, known }], tests: [the union] } */
export function testsFor(impact, files) {
  const src = impact?.sources ?? {}, testFiles = new Set(Object.values(src).flat()), none = impact?.uncovered ?? [];
  const rows = files.map(fwd).map(f => (testFiles.has(f) ? { file: f, tests: [f], known: true } : { file: f, tests: src[f] ?? [], known: f in src || none.includes(f) }));
  return { rows, tests: [...new Set(rows.flatMap(r => r.tests))].sort() };
}

// ---------- source vs test: the Tests tab's history and a resolve brief's Tests line ----------
const CODE_EXT = /\.(mjs|cjs|js|jsx|ts|tsx|py|rs|go|cs|java|kt|c|cc|cpp|h|hpp|swift|rb)$/i;
const SKIP = /(^|\/)(node_modules|vendor|third_party|dist|build|target|\.venv)\//i;
const TEST_PATH = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(py|go|rs)$/i;
/** 'test' | 'code' | null (not source) */
export function classify(p) {
  const f = fwd(p);
  if (!CODE_EXT.test(f) || SKIP.test(f)) return null;
  return TEST_PATH.test(f) ? 'test' : 'code';
}

// ---------- the code viewer's path guard ----------
/** a test's file for the viewer: only a file inside the project repo (repo-relative path; no absolute path, no '..' out, no link out,
 *  nothing under .git) -> its real absolute path | null */
export function repoFile(repo, rel) {
  const r = String(rel ?? '').replace(/\\/g, '/'); // a backslash is a separator on every host (POSIX would read `tests\a` as one name)
  if (!r || r.includes('\0') || path.isAbsolute(r) || /^[a-z]:/i.test(r) || /^[\\/]/.test(r)) return null;
  let root, real;
  try { root = fs.realpathSync.native(path.resolve(repo)); real = fs.realpathSync.native(path.resolve(root, r)); } catch { return null; }
  const back = path.relative(root, real);
  if (!back || back.startsWith('..') || path.isAbsolute(back) || back.split(/[\\/]/).includes('.git')) return null;
  return fs.statSync(real).isFile() ? real : null;
}
