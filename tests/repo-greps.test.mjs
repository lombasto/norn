// pick-lists S2 (RM-b-73, TRIAGE-P6 4): the content greps - rows that read the text of every file under engine/ (and docs/, the
// top-level docs) and assert a retired name or field is gone, or a key has a reader. Any edit anywhere can turn one red, so no import
// or listing pick sees its cause: in their old files a PR ran them only when it touched what that file imported, and a red one reached
// main first. Here every pick takes them (`// reads: **`, as lint and layout). Each row was measured far under 2 s (24-110 ms);
// a slower one stays in its own file. Moved as they were: the same walk, regex and message.
// reads: **
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), ENGINE = path.join(REPO, 'engine');

// from tests/dash-shell-1123.test.mjs (X2c): no file of the engine, the docs or the top-level docs names the retired page or links to it
test('X2c grep: engine/, docs/ and *.md name no tab=controller, Controller page, Controller tab, data-tab="controller"', () => {
  const ROOT = path.dirname(ENGINE), bad = /tab=controller|Controller page|Controller tab|data-tab="controller"/, hits = [];
  const scan = p => fs.readFileSync(p, 'utf8').split(/\r?\n/).forEach((l, i) => { if (bad.test(l)) hits.push(`${path.relative(ROOT, p)}:${i + 1}`); });
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(mjs|js|html|css|md|json)$/.test(e.name)) scan(p); } };
  walk(ENGINE); walk(path.join(ROOT, 'docs')); for (const f of fs.readdirSync(ROOT)) if (f.endsWith('.md')) scan(path.join(ROOT, f));
  assert.deepEqual(hits, []);
});

// from tests/norn-var.test.mjs (RM-9, Q-39): the engine-root variable's old name `meta` is gone from every shipped text
test('every shipped template, prompt and doc uses {{norn}} / ${norn}, never meta', () => {
  const OLD = /\$\{meta\}|\{\{meta\}\}/, files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['node_modules', '.git', 'state', 'local'].includes(e.name)) walk(p); } else if (/\.(md|txt|json)$/.test(e.name)) files.push(p); } };
  for (const d of ['engine', 'projects', 'docs']) if (fs.existsSync(path.join(REPO, d))) walk(path.join(REPO, d));
  for (const f of fs.readdirSync(REPO)) if (/\.md$/.test(f)) files.push(path.join(REPO, f));
  assert.deepEqual(files.filter(f => OLD.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f)), []);
});

// from tests/rustbin.test.mjs (setup and run start never build the cov variant): its in-process half stays there
test('only `norn code use rust build` asks for the cov build: no other engine module passes cov: true', () => {
  const mjs = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? mjs(path.join(d, e.name)) : e.name.endsWith('.mjs') ? [path.join(d, e.name)] : []);
  const askers = mjs(ENGINE).filter(f => /\bcov: true\b/.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(ENGINE, f).split(path.sep).join('/'));
  assert.deepEqual(askers, ['lib/codeusecli.mjs'], 'setup, smoke, the supervisor and the Done check never pass cov');
});

// from tests/slop-measure.test.mjs (RM-42 S2 row 3)
test('RM-42 S2 row 3: no engine code reads the old one-count field of a landing point', () => {
  const hits = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(mjs|js|json)$/.test(e.name) && fs.readFileSync(f, 'utf8').includes('over' + '_cap')) hits.push(path.relative(ENGINE, f)); } };
  walk(ENGINE);
  assert.deepEqual(hits, []);
});

// from tests/dash-bench.test.mjs (row 5): its decayOf half stays there
test('budgets.json decay has a reader in engine code: an engine module reads decay.pct / days / min_days', () => {
  const engine = fs.readdirSync(ENGINE, { recursive: true }).filter(f => f.endsWith('.mjs')).filter(f => /\bdecay\.(pct|days|min_days)\b/.test(fs.readFileSync(path.join(ENGINE, f), 'utf8')));
  assert.ok(engine.length >= 1, 'an engine module reads budgets.json decay');
});
