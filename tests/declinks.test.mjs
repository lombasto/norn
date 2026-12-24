// RM-a-58 decision-links: lib/declinks.mjs over a synthetic repo + records - each in-force DEC / active DIR linked to the paths it governs
// from stated paths (--paths), else the files its named runs changed (--on-runs), else its lane's landings on main within the window;
// stale: a governed path changed on main after it by a commit that is not its own source, and it is no ruling about a run whose lane landed since;
// a lane's landing is read from its branch in every form a branch has (home, project, both); `norn code why` lists a file's records
// (newest first, capped); the digest lists decisions gone stale in its window. Sandbox only (mkTmp), synthetic names.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkTmp, cleanTmp } from './helpers/tmp.mjs';
import { record } from '../engine/lib/records.mjs';
import { buildLinks, refreshLinks, readLinks, whyOf, staleRows, linksSummary, LINKS } from '../engine/lib/declinks.mjs';
import { codeCmd, tickCode } from '../engine/lib/codecli.mjs';
import { digest, WINDOW_H } from '../engine/lib/digest.mjs';
import { renderDigest } from '../engine/lib/views.mjs';

test.after(cleanTmp);
const T = s => `2026-11-${s}:00Z`, ms = s => Date.parse(T(s));
const NORN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine', 'bin', 'norn.mjs');

function world() {
  const d = mkTmp('meta-declinks-'), repo = path.join(d, 'repo'), state = path.join(d, 'state', 'kestrel');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(state, { recursive: true });
  const w = (f, t) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); };
  const g = (args, at) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, ...(at ? { GIT_AUTHOR_DATE: T(at), GIT_COMMITTER_DATE: T(at) } : {}) } }).trim();
  const commit = (files, msg, at) => { for (const [f, t] of Object.entries(files)) w(f, t); g(['add', '-A']); g(['commit', '-q', '-m', msg], at); return g(['rev-parse', 'HEAD']); };
  const land = (branch, n, at) => { g(['checkout', '-q', 'main']); g(['merge', '-q', '--no-ff', '-m', `Merge pull request #${n} from octo/${branch}`, branch], at); return g(['rev-parse', 'HEAD']); };
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']); g(['config', 'core.autocrlf', 'false']);
  commit({ 'engine/a.mjs': 'a\n', 'engine/b.mjs': 'b\n', 'docs/x.md': 'x\n', 'engine/c.mjs': 'c\n' }, 'base', '01T10:00');
  g(['checkout', '-q', '-b', 'norn/b/alpha']);
  const tip = commit({ 'engine/a.mjs': 'a2\n' }, 'feat: alpha', '02T10:00');
  const alpha = land('norn/b/alpha', 1, '03T10:00');
  g(['checkout', '-q', '-b', 'norn/kestrel-ui/beta']); commit({ 'engine/b.mjs': 'b2\n' }, 'feat: beta', '04T10:00');
  const beta = land('norn/kestrel-ui/beta', 2, '04T12:00');
  const hotfix = commit({ 'engine/a.mjs': 'a3\n' }, 'fix: hot', '06T10:00');
  g(['checkout', '-q', '-b', 'norn/b/kestrel-ui/delta']); commit({ 'docs/x.md': 'x2\n' }, 'docs: delta', '07T09:00');
  const delta = land('norn/b/kestrel-ui/delta', 3, '07T10:00');
  const at = s => () => new Date(T(s)), rec = (ev, s) => record(state, ev, { now: at(s), views: false });
  const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'alpha' } }, '02T09:00').id;
  rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0, branch: 'norn/b/alpha', head: tip } }, '02T11:00');
  const dec = (s, data) => rec({ kind: 'decision', ev: 'create', by: 'controller', data: { question: 'q?', choice: 'c', why: 'w', ...data } }, s).id;
  const ids = {
    runs: dec('02T12:00', { lane: 'alpha', question: 'alpha shape?', on_runs: [run] }),
    landing: dec('04T13:00', { lane: 'beta', question: 'beta shape?' }),
    after: dec('04T14:00', { lane: 'alpha', question: 'alpha bound?', on_runs: [run] }),
    dir: rec({ kind: 'directive', ev: 'create', by: 'owner', data: { text: 'beta stays small', via: 'chat', scope: ['beta'] } }, '05T09:00').id,
    stated: dec('05T10:00', { lane: 'alpha', question: 'docs rule?', paths: ['docs/x.md'], on_runs: [run] }),
    none: dec('05T11:00', { lane: 'gamma' }),
    gone: dec('05T12:00', { lane: 'beta' }),
    missing: dec('05T13:00', { lane: 'gamma', on_runs: ['RUN-99'] }),
  };
  rec({ kind: 'decision', ev: 'overrule', id: ids.gone, by: 'owner', data: { text: 'no' } }, '05T14:00');
  return { repo, state, g, commit, ids, run, sha: { tip, alpha, beta, hotfix, delta } };
}
const byId = ix => Object.fromEntries(ix.records.map(r => [r.id, r]));

test('each link names its source: stated paths win, else the named runs\' files, else the lane\'s landings in the window', () => {
  const W = world(), ix = buildLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') }), r = byId(ix);
  assert.equal(ix.sha, W.sha.delta.slice(0, 12)); assert.equal(ix.main, 'main');
  const of = id => [r[id].source, r[id].from, r[id].links.map(l => l.path)];
  assert.deepEqual(of(W.ids.runs), ['runs', [W.run], ['engine/a.mjs']]);
  assert.deepEqual(of(W.ids.landing), ['landings', [W.sha.beta.slice(0, 12)], ['engine/b.mjs']], 'a branch norn/<project>/<lane>');
  assert.deepEqual(of(W.ids.dir), ['landings', [W.sha.beta.slice(0, 12)], ['engine/b.mjs']], 'a directive: the landings of its scope lanes');
  assert.deepEqual(of(W.ids.stated), ['stated', [], ['docs/x.md']], 'stated wins over --on-runs');
  assert.deepEqual(Object.keys(r[W.ids.landing].links[0]), ['path', 'stale'], 'the source and what it came from stand once, on the record');
  assert.deepEqual(r[W.ids.none].links, []); assert.match(r[W.ids.none].na.join(' '), /gamma: no landing/);
  assert.match(r[W.ids.missing].na.join(' '), /RUN-99: no such run/);
  assert.equal(r[W.ids.gone], undefined, 'an overruled decision governs nothing');
  assert.deepEqual(linksSummary(ix), { records: 7, linked: 5, by_source: { stated: 1, runs: 2, landings: 2 }, unlinked: 2, links: 5 });
});

test('stale: a governed path changed on main after the record, by a commit that is not its own source; the record itself is never written', () => {
  const W = world(), before = fs.readFileSync(path.join(W.state, 'records.jsonl'), 'utf8'), r = byId(buildLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') }));
  assert.deepEqual(r[W.ids.after].links[0].stale, { sha: W.sha.hotfix.slice(0, 12), at: T('06T10:00') });
  assert.equal(r[W.ids.after].stale_at, T('06T10:00')); assert.equal(r[W.ids.after].landed, null, 'its lane landed before it, not after');
  assert.equal(r[W.ids.landing].links[0].stale, null, 'its own landing is its source, not a change');
  assert.deepEqual(r[W.ids.stated].links[0].stale, { sha: W.sha.delta.slice(0, 12), at: T('07T10:00') });
  assert.equal(fs.readFileSync(path.join(W.state, 'records.jsonl'), 'utf8'), before, 'records are append-only: the index never writes them');
});

test('the merge that landed a named run is its source, not a change, also when the branch made one more commit first', () => {
  const W = world(), rec = (ev, s) => record(W.state, ev, { now: () => new Date(T(s)), views: false }).id;
  W.g(['checkout', '-q', '-b', 'norn/b/eta']); const head = W.commit({ 'engine/c.mjs': 'c2\n' }, 'feat: eta', '08T10:00'); W.commit({ 'docs/eta.md': 'e\n' }, 'docs: eta goes on', '08T11:00');
  W.g(['checkout', '-q', 'main']); W.g(['merge', '-q', '--no-ff', '-m', 'Merge pull request #4 from octo/norn/b/eta', 'norn/b/eta'], '08T12:00');
  const run = rec({ kind: 'run', ev: 'start', by: 'launcher', data: { kind: 'worker', executor: 'claude', lane: 'eta' } }, '08T09:00');
  rec({ kind: 'run', ev: 'end', id: run, by: 'launcher', data: { outcome: 'done', exit: 0, branch: 'norn/b/eta', head } }, '08T10:30');
  const id = rec({ kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'review', question: 'c shape?', choice: 'c', why: 'w', on_runs: [run] } }, '08T10:40');   // another lane's ruling: only the run says where it landed
  const r = byId(buildLinks({ state: W.state, repo: W.repo, now: ms('09T00:00') }))[id];
  assert.deepEqual([r.source, r.landed, r.links], ['runs', null, [{ path: 'engine/c.mjs', stale: null }]]);
});

test('a ruling about a run is over once its lane landed after it: never stale, whoever changes the file next; before that it goes stale like any other', () => {
  const W = world(), dec = (s, data) => record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { choice: 'yes', why: 'w', ...data } }, { now: () => new Date(T(s)), views: false }).id;
  const named = dec('03T09:00', { lane: 'alpha', question: `${W.run}: does it land?`, paths: ['engine/a.mjs'] }), built = dec('03T09:00', { lane: 'alpha', question: 'one table or two?', paths: ['engine/a.mjs'] });
  const waits = dec('05T09:00', { lane: 'epsilon', question: 'RUN-b-41: accepted as built?', paths: ['engine/a.mjs'] }), now = ms('08T00:00');
  const ix = buildLinks({ state: W.state, repo: W.repo, now }), r = byId(ix), alpha = W.sha.alpha.slice(0, 12), hot = W.sha.hotfix.slice(0, 12);
  assert.deepEqual([W.ids.runs, named].map(id => [r[id].landed, r[id].stale_at]), [[alpha, null], [alpha, null]], 'by --on-runs, by the run its question names');
  assert.deepEqual([r[built].landed, r[built].links[0].stale.sha], [null, hot], 'a ruling on how something is built stands after the landing');
  assert.deepEqual([r[waits].landed, r[waits].links[0].stale.sha], [null, hot], 'its lane has not landed: the file moved under what it judged');
  assert.deepEqual(whyOf(ix, 'engine/a.mjs', now).rows.map(x => [x.id, x.status]), [[waits, 'stale'], [W.ids.after, 'stale'], [built, 'stale'], [named, 'landed'], [W.ids.runs, 'landed']]);
});

test('a landing outside the window is no source: a lane landing 8 days later links nothing to an older decision', () => {
  const W = world();
  const late = record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'beta', question: 'q', choice: 'c', why: 'w' } }, { now: () => new Date(ms('04T12:00') + (LINKS.landing_before_h + 1) * 3600e3), views: false }).id;
  assert.deepEqual(byId(buildLinks({ state: W.state, repo: W.repo, now: ms('09T00:00') }))[late].links, []);
});

test('whyOf: a file\'s governing records newest first, with age, source and stale; capped at ten', () => {
  const W = world(), now = ms('08T00:00'), ix = buildLinks({ state: W.state, repo: W.repo, now });
  assert.deepEqual(whyOf(ix, 'engine/b.mjs', now).rows.map(x => [x.id, x.source, x.inferred, x.stale]), [[W.ids.dir, 'landings', true, null], [W.ids.landing, 'landings', true, null]]);
  const a = whyOf(ix, './engine/a.mjs', now).rows[0];
  assert.equal(a.id, W.ids.after); assert.equal(a.title, 'alpha bound? -> c'); assert.equal(a.age_d, 3.4); assert.equal(a.stale.sha, W.sha.hotfix.slice(0, 12)); assert.deepEqual(a.from, [W.run]);
  for (let i = 0; i < 12; i++) record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'z', question: `q${i}`, choice: 'c', why: 'w', paths: ['engine/c.mjs'] } }, { now: () => new Date(ms('07T00:00') + i * 60e3), views: false });
  const c = whyOf(buildLinks({ state: W.state, repo: W.repo, now }), 'engine/c.mjs', now);
  assert.equal(c.rows.length, LINKS.why_cap); assert.equal(c.matched, 12); assert.equal(c.rows[0].title, 'q11 -> c', 'newest first');
});

test('refreshLinks writes <state>/code/declinks.json and rebuilds only when main or the records moved', () => {
  const W = world(), now = ms('08T00:00');
  const a = refreshLinks({ state: W.state, repo: W.repo, now }); assert.equal(a.built, true);
  assert.equal(readLinks(W.state).sha, W.sha.delta.slice(0, 12));
  assert.equal(refreshLinks({ state: W.state, repo: W.repo, now }).built, false, 'nothing moved');
  W.commit({ 'engine/c.mjs': 'c2\n' }, 'chore: c', '08T01:00');
  assert.equal(refreshLinks({ state: W.state, repo: W.repo, now }).built, true, 'main moved');
  record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'z', question: 'q', choice: 'c', why: 'w', paths: ['engine/c.mjs'] } }, { now: () => new Date(now), views: false });
  assert.equal(refreshLinks({ state: W.state, repo: W.repo, now }).built, true, 'a new decision');
});

test('staleRows: decisions gone stale in the digest window, newest first, capped; the digest shows them from the stored index', () => {
  const W = world(), ix = buildLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') });
  const ids = (at, o) => { const s = staleRows(ix, ms(at), { window_h: WINDOW_H, ...o }); return [s.rows.map(x => x.id), s.more]; };
  assert.deepEqual(ids('08T00:00'), [[W.ids.stated, W.ids.after], 0]);
  assert.deepEqual(ids('09T12:00'), [[W.ids.stated], 0], '06T10 is past the 72 h window at 09T12');
  assert.deepEqual(ids('08T00:00', { cap: 1 }), [[W.ids.stated], 1], 'what the cap leaves out is counted');
  assert.deepEqual(Object.keys(staleRows(ix, ms('08T00:00'), { window_h: WINDOW_H }).rows[0]).sort(), ['age_h', 'id', 'lane', 'path', 'sha', 'stale_at', 'title']);
  assert.equal(digest(W.state, {}, { now: ms('08T00:00'), dlv: [] }).sections.stale_decisions, undefined, 'no stored index: no section');
  refreshLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') });
  const head = () => { const d = digest(W.state, {}, { now: ms('08T00:00'), dlv: [] }); return [d.sections.stale_decisions.length, renderDigest(d).split('\n').find(l => l.startsWith('### 15 '))]; };
  assert.deepEqual(digest(W.state, {}, { now: ms('08T00:00'), dlv: [] }).sections.stale_decisions.map(x => x.id), [W.ids.stated, W.ids.after]);
  assert.deepEqual(head(), [2, '### 15 Decisions gone stale in the last 72 h (a governed path changed on main since) (2)']);
  for (let i = 0; i < LINKS.digest_cap; i++) record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'z', question: `q${i}`, choice: 'c', why: 'w', paths: ['engine/a.mjs'] } }, { now: () => new Date(ms('05T00:00') + i * 60e3), views: false });
  refreshLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') });
  assert.deepEqual(head(), [10, '### 15 Decisions gone stale in the last 72 h (a governed path changed on main since), newest of 12 (10)'], 'a cut list says how many there are');
});

test('norn code why <file> [--json] and norn code links: the CLI over the index', async () => {
  const W = world(), outs = [], errs = [], o = { out: s => outs.push(s), err: s => errs.push(s), where: () => ({ project: null, state: W.state }), now: ms('08T00:00') };
  assert.equal(await codeCmd(['why', 'engine/a.mjs', '--repo', W.repo, '--json'], o), 0, errs.join('\n'));
  const j = JSON.parse(outs.pop());
  assert.equal(j.file, 'engine/a.mjs'); assert.equal(j.sha, W.sha.delta.slice(0, 12)); assert.deepEqual(j.rows.map(x => x.id), [W.ids.after, W.ids.runs]);
  assert.equal(await codeCmd(['why', 'engine/b.mjs', '--repo', W.repo], o), 0);
  assert.match(outs.pop(), new RegExp(`^code why engine/b\\.mjs: 2 records at ${W.sha.delta.slice(0, 12)}`));
  assert.equal(await codeCmd(['links', '--repo', W.repo, '--json'], o), 0);
  assert.deepEqual(JSON.parse(outs.pop()).by_source, { stated: 1, runs: 2, landings: 2 });
  assert.equal(await codeCmd(['why', '--repo', W.repo], o), 2, 'why needs a file'); assert.match(errs.join('\n'), /why needs a file/);
});

test('tickCode starts `norn code links` when the stored index is behind main or the records, not again within 10 min, not once fresh', () => {
  const W = world(), calls = [], spawnFn = (exe, args) => { calls.push(args); return { pid: 7 }; }, p = { file: path.join(W.repo, 'kestrel.json'), root: W.repo };
  for (const f of ['index.json']) { fs.mkdirSync(path.join(W.state, 'code'), { recursive: true }); fs.writeFileSync(path.join(W.state, 'code', f), JSON.stringify({ sha: W.sha.delta.slice(0, 12), files: [] })); }
  fs.mkdirSync(path.join(W.state, 'code', 'map'), { recursive: true });
  const links = () => calls.filter(a => a[2] === 'links');
  tickCode(p, W.state, { metaCmd: 'norn.mjs', spawnFn, now: ms('08T00:00') });
  assert.deepEqual(links(), [['norn.mjs', 'code', 'links', '--project', p.file, '--state', W.state]]);
  tickCode(p, W.state, { metaCmd: 'norn.mjs', spawnFn, now: ms('08T00:05') }); assert.equal(links().length, 1, 'one started 5 min ago');
  refreshLinks({ state: W.state, repo: W.repo, now: ms('08T00:00') });
  tickCode(p, W.state, { metaCmd: 'norn.mjs', spawnFn, now: ms('08T01:00') }); assert.equal(links().length, 1, 'the index is fresh');
});

test('--paths on rec add decision / directive: stored as repo-relative paths; an absolute or .. path is refused', () => {
  const W = world(), cli = (role, ...a) => { const env = { ...process.env, META_STATE: W.state, META_ROLE: role }; delete env.META_RUN_ID; delete env.META_PROJECT;
    const r = spawnSync(process.execPath, [NORN, 'rec', 'add', ...a], { env, encoding: 'utf8' }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
  const d = cli('controller', 'decision', '--lane', 'z', '--question', 'q', '--choice', 'c', '--why', 'w', '--paths', 'engine\\a.mjs, ./docs/x.md');
  assert.equal(d.code, 0, d.err);
  const dir = cli('owner', 'directive', '--text', 'keep docs short', '--via', 'chat', '--paths', 'docs/x.md', '--new');
  assert.equal(dir.code, 0, dir.err);
  const last = id => fs.readFileSync(path.join(W.state, 'records.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).find(e => e.id === id && e.ev === 'create').data.paths;
  assert.deepEqual(last(d.out), ['engine/a.mjs', 'docs/x.md']); assert.deepEqual(last(dir.out), ['docs/x.md']);
  for (const bad of ['/etc/x', 'C:/x', '../x', 'a/../../x']) assert.throws(() => record(W.state, { kind: 'decision', ev: 'create', by: 'controller', data: { lane: 'z', question: 'q', choice: 'c', why: 'w', paths: [bad] } }, { views: false }), /paths/, bad);
});

test('stale counts only the measured sources (LINKS.stale_sources: stated, runs): a landings link is never stale, never a digest row', () => {
  const W = world(); W.commit({ 'engine/b.mjs': 'b3\n' }, 'fix: b elsewhere', '07T12:00');
  const now = ms('08T00:00'), ix = buildLinks({ state: W.state, repo: W.repo, now }), r = byId(ix);
  assert.deepEqual(LINKS.stale_sources, ['stated', 'runs']);
  for (const id of [W.ids.landing, W.ids.dir]) { assert.equal(r[id].source, 'landings'); assert.equal(r[id].links[0].stale, null, id); assert.equal(r[id].stale_at, null, id); }
  assert.equal(r[W.ids.after].stale_at, T('06T10:00'), 'a runs link still goes stale');
  assert.deepEqual(staleRows(ix, now, { window_h: WINDOW_H }).rows.map(x => x.id), [W.ids.stated, W.ids.after], 'the landings decision changed at 07T12 is no row');
  assert.deepEqual(whyOf(ix, 'engine/b.mjs', now).rows.map(x => [x.id, x.status]), [[W.ids.dir, 'inferred'], [W.ids.landing, 'inferred']], 'why still lists landings links, as inferred');
  assert.deepEqual(whyOf(ix, 'engine/a.mjs', now).rows.map(x => x.status), ['stale', 'landed']);
  assert.deepEqual(whyOf(ix, 'docs/x.md', now).rows.map(x => [x.id, x.status]), [[W.ids.stated, 'stale']]);
});

test('an index stored before the stale sources or the index\'s form were what they are now is rebuilt, though main and the records did not move', () => {
  const W = world(), now = ms('08T00:00'), first = refreshLinks({ state: W.state, repo: W.repo, now }).ix;
  for (const key of ['stale_sources', 'form']) {
    const f = path.join(W.state, 'code', 'declinks.json'), ix = JSON.parse(fs.readFileSync(f, 'utf8')); delete ix[key]; fs.writeFileSync(f, JSON.stringify(ix));
    assert.equal(refreshLinks({ state: W.state, repo: W.repo, now }).built, true, key);
    assert.deepEqual(readLinks(W.state)[key], first[key]);
  }
});

test('norn code why prints a landings row as inferred, the others as STALE / current; --json carries it as status', async () => {
  const W = world(), outs = [], errs = [], o = { out: s => outs.push(s), err: s => errs.push(s), where: () => ({ project: null, state: W.state }), now: ms('08T00:00') };
  assert.equal(await codeCmd(['why', 'engine/b.mjs', '--repo', W.repo], o), 0, errs.join('\n'));
  const rows = outs.pop().split('\n').slice(1);
  assert.equal(rows.length, 2); for (const l of rows) assert.match(l, /\blandings \(\w+\)  inferred  /);
  assert.equal(await codeCmd(['why', 'engine/a.mjs', '--repo', W.repo], o), 0);
  const [, late, first] = outs.pop().split('\n'); assert.match(late, /\bruns \(\S+\) {2}STALE: changed in /); assert.match(first, new RegExp(`\\bruns \\(\\S+\\)  landed in ${W.sha.alpha.slice(0, 12)}  `));
  assert.equal(await codeCmd(['why', 'engine/b.mjs', '--repo', W.repo, '--json'], o), 0);
  assert.deepEqual(JSON.parse(outs.pop()).rows.map(x => x.status), ['inferred', 'inferred']);
  assert.equal(await codeCmd(['links', '--repo', W.repo], o), 0); assert.match(outs.pop(), /^code links: 5 of 7 records linked \(stated 1, runs 2, landings 2\)/);
});
