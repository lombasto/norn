// A stand-in for pytest in tests/dod-gate.test.mjs: prints PYTEST_ADDOPTS as it got it, copies argv[2] (a recorded junit.xml, or a
// garbage file) to the --junitxml path PYTEST_ADDOPTS names, and exits argv[3]. No argv[2] (or ''): it writes no junit, as a gate that
// is not pytest.
import fs from 'node:fs';

const a = process.env.PYTEST_ADDOPTS;
console.log(`addopts=${a === undefined ? '(unset)' : a}`);
const m = /--junitxml=(?:"([^"]*)"|(\S+))/.exec(a ?? '');
if (m && process.argv[2]) fs.copyFileSync(process.argv[2], m[1] ?? m[2]);
process.exit(Number(process.argv[3] ?? 0));
