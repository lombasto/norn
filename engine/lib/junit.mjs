// RM-b-20 S3: the one pytest reader. A gate or Done-check job that runs pytest through runGate (mergeq.mjs) writes a junit xml
// (xunit1: each case carries `file`) to a temp folder through PYTEST_ADDOPTS; this turns it into the machine case log's rows
// (testcache.mjs appendCases), keyed like the pytest ids of cases.json (testimpact.mjs scanPytest): <file>::<class chain>::<name>.
// One row per id: a parametrized test's rows (name `test_x[p1]`, `test_x[p2]`) are summed, ok only when every one passed - cases.json
// knows the function, not its params. A skipped case (an xfail too: pytest writes it as <skipped>) gives no row. Text only: no pytest.
const fwd = p => String(p).replace(/\\/g, '/');
const unxml = s => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
const attrs = s => Object.fromEntries([...String(s).matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map(m => [m[1], unxml(m[2])]));
/** the module path of a test file ('tests/test_a.py' -> 'tests.test_a'): how pytest's junit writes the classname's start */
const modOf = file => file.replace(/\.py$/, '').split('/').join('.');

/**
 * junit xml text -> [{ id, file, ms, ok }], one row per pytest id. rebase: the folder pytest ran in, relative to the project folder
 * ('' = the project folder itself); it prefixes `file`, which pytest writes relative to its rootdir. Bad or empty text -> [].
 */
export function readJunit(text, { rebase = '' } = {}) {
  const pre = fwd(rebase).replace(/^\.(\/|$)/, '').replace(/\/+$/, ''), by = new Map();
  for (const m of String(text ?? '').matchAll(/<testcase\b((?:[^>"]|"[^"]*")*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const a = attrs(m[1]), body = m[3] ?? '';
    if (!a.file || !a.name || /<skipped\b/.test(body)) continue;   // xunit2 has no file: not a row (runGate asks for xunit1)
    const file = fwd(a.file).replace(/^\.\//, ''), mod = modOf(file), cls = a.classname ?? '';
    const chain = cls === mod ? [] : cls.startsWith(`${mod}.`) ? cls.slice(mod.length + 1).split('.') : cls.split('.').slice(mod.split('.').length);
    const f = pre ? `${pre}/${file}` : file, id = [f, ...chain, a.name.replace(/\[[\s\S]*$/, '')].join('::');
    const ms = 1000 * Number(a.time || 0), ok = !/<(failure|error)\b/.test(body), r = by.get(id);
    if (!Number.isFinite(ms)) continue;
    if (r) { r.ms += ms; r.ok &&= ok; } else by.set(id, { id, file: f, ms, ok });
  }
  return [...by.values()].map(r => ({ ...r, ms: Math.round(r.ms * 10) / 10 }));
}
