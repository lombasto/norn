// code-heat S10 (PLAN-code-heat 4.2-4.7, docs/code-summary.md): a written summary per map area (codemapgraph.mjs areaOf), by a model, from a
// small input. areaInput (pure) gives per file of the area (its tests left out) the header comment with its lines (codemeaning.mjs headerOf),
// its exported names and the areas that import it, then the areas the area imports: never a body, never a number that moves with an
// ordinary edit, so its sha1 (the hash) moves only with a header, an export, a file or an importing area. writeSummary makes ONE call
// without tools through the second voice's route and launcher (slop/voice.mjs voiceRoute, askVoice) at the policy table's `summary` class,
// then checks every sentence's [path:from-to] against the headers it was shown: a sentence with no source or a bad one is dropped, fewer
// than two checked sentences store nothing. The one store <state>/code/summaries.json, the one reader readSummaries. A person's pinned text
// is never overwritten. RM-a-93 S3: one home writes, both read: the reader fills an area this home has no entry for from another home's
// copy (the sync fetch's homes/<h>/code/summaries.json) written at this very input hash. S11: every `norn code summary` run that reads
// the facts stores each area's input hash, files, lines and per-file header hashes (<state>/code/summary-inputs.json), so the page (readAreas) and the tick (nextArea, codecli.mjs tickSummary, behind
// policy.code.summary) know what is missing or stale without the graph; a refused write is kept in summary-tried.json so the tick waits.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { atomicWriteAsync } from './atomic.mjs';
import { withDefaults } from './policy.mjs';
import { tokensOf } from './tokens.mjs';
import { areaOf, areaTableAt } from './codemapgraph.mjs';
import { headerOf, langOf, topNames } from './codemeaning.mjs';
import { graphAt, symbols, FAN_KINDS, LANGS } from './codegraph.mjs';
import { classOf } from './slop/classes.mjs';
import { voiceRoute, askVoice } from './slop/voice.mjs';
import { classExecutor } from './critique.mjs';
import { projectHome } from './monorepo.mjs';
import { readJsonS } from './fsnap.mjs';
import { HOME_RE } from './records.mjs';
import { loadMachine, metaRoot } from './config.mjs';
import { num } from './slop/loc.mjs';
import { localDay } from './clock.mjs';

export const SUMMARY = Object.freeze({ v: 1, head_chars: 600, max_words: 120, max_exports: 12, every_days: 7, max_input_tokens: 90000 });
const CUTS = [SUMMARY.head_chars, 300, 150], PARTS = { for: 'What it is for', owns: 'What it owns', callers: 'What calls into it' };
export const SUMMARY_USAGE = 'usage: norn code summary [<area>] | input <area> | write <area> [--force] | pin <area> (--file F | --text T) | unpin <area>   '
  + '[--project P | --state D] [--repo DIR] [--json]   (summary = <state>/code/summaries.json: per map area a text of at most 120 words by the policy\'s '
  + 'summary class, from the headers, exports and importers of its files, every sentence checked against its header lines; input = what would be sent '
  + 'and its tokens, no model; write = one call when missing or stale (--force: also when fresh); pin = a person\'s text, never overwritten; docs/code-summary.md)';
export const summaryFile = state => path.join(state, 'code', 'summaries.json');
export const inputsFile = state => path.join(state, 'code', 'summary-inputs.json');   // per area { hash, files, lines, heads } at a commit: what the page and the tick read
export const triedFile = state => path.join(state, 'code', 'summary-tried.json');   // per area { at, why } of its last refused write: the tick waits every_days

const NOT_CODE = new Set(['tests', 'fixtures', 'vendored', 'generated']), isCode = f => !NOT_CODE.has(classOf(f));   // a test, its fixtures and others' code are not the area's
// the graph's first-party source files, project-relative
const sourcesOf = g => { const pre = g.prefix || ''; return [...g.files].filter(([f, r]) => f.startsWith(pre) && LANGS.includes(r.lang) && !r.excluded).map(([f]) => f.slice(pre.length)); };
/** the areas that get a summary: the map's areas (table: the area table's rows) of the graph's non-test source files, sorted (a test area gets none) */
export const summaryAreas = (g, table) => [...new Set(sourcesOf(g).filter(isCode).map(f => areaOf(f, table)))].sort();

/**
 * One area's input, pure: graph (codegraph.mjs Graph), table (its area table's rows), index (codeindex.mjs index | null: its lines order the files), read: { text(file) ->
 * string | null, defs(file) -> Def[] | null } (project-relative paths), cap: the token cap (SUMMARY.max_input_tokens) -> { area, files: n,
 * text, hash, sources: Map<file, { from, to }> (the header lines shown), cut (the header characters it fit at), tokens, over (still over
 * the cap at the last cut) }. Files: largest first by a size band (a doubling), so a body edit reorders nothing unless it doubles a file.
 */
export function areaInput({ graph, table, index, area, read, cap = SUMMARY.max_input_tokens }) {
  const pre = graph.prefix || '', kinds = new Set(FAN_KINDS), all = new Set(sourcesOf(graph)), lines = new Map((index?.files || []).map(x => [x.file, x.lines]));
  const mine = [...all].filter(f => areaOf(f, table) === area && isCode(f)), callers = new Map(mine.map(f => [f, new Set()])), imports = new Set();
  for (const e of graph.edges) {
    if (!kinds.has(e.kind) || !e.from?.startsWith(pre) || !e.to?.startsWith(pre)) continue;
    const a = e.from.slice(pre.length), b = e.to.slice(pre.length);
    if (!all.has(a) || !all.has(b) || !isCode(a)) continue;   // a test importing a file is not a caller
    const A = areaOf(a, table), B = areaOf(b, table);
    if (A === area && B !== area && isCode(b)) imports.add(B);
    if (B === area && A !== area && callers.has(b)) callers.get(b).add(A);
  }
  const rows = mine.map(f => { const t = read.text(f), n = lines.get(f) ?? (t === null ? 0 : t.split('\n').length); return { f, n, band: Math.floor(Math.log2(Math.max(1, n))), head: t === null ? null : headerOf(t, langOf(f)), names: topNames(read.defs(f) || []) }; })
    .sort((x, y) => y.band - x.band || (x.f < y.f ? -1 : 1));
  // per file the hash of its header and its exported names (any cut): a stale card counts the files whose hash moved
  const heads = Object.fromEntries(rows.map(r => [r.f, crypto.createHash('sha1').update(`${r.head?.text ?? ''}\n${r.names.join(',')}`).digest('hex').slice(0, 16)])), size = rows.reduce((a, r) => a + r.n, 0);
  const build = c => {
    const sources = new Map(), body = rows.map(({ f, head, names }) => {
      let h = '(no header comment)';
      if (head) {
        const t = head.text.length > c ? head.text.slice(0, c).replace(/\s+\S*$/, '') + ' ...' : head.text;
        const s = { from: head.from, to: Math.min(head.to, head.from + t.split('\n').length - 1) }; sources.set(f, s); h = `header lines ${s.from}-${s.to}:\n${t}`;
      }
      const ex = names.length ? names.slice(0, SUMMARY.max_exports).join(', ') + (names.length > SUMMARY.max_exports ? ` (and ${names.length - SUMMARY.max_exports} more)` : '') : 'none';
      return `== ${f}\n${h}\nexports: ${ex}\nimported by areas: ${[...callers.get(f)].sort().join(', ') || 'none outside this area'}`;
    });
    const text = `Area ${area}: ${mine.length} files (tests left out)\nThe area imports from the areas: ${[...imports].sort().join(', ') || 'none'}\n\n${body.join('\n\n')}\n`;
    return { area, files: mine.length, lines: size, heads, text, hash: crypto.createHash('sha1').update(text).digest('hex'), sources, cut: c, tokens: tokensOf(text) };
  };
  let x;
  for (const c of CUTS) { x = build(c); if (x.tokens <= cap) return { ...x, over: false }; }
  return { ...x, over: true };
}

// git cat-file --batch: the files' text at commit in one process -> Map<repo path, text> | null (git did not start, or was cut off at its
// limit: what it had written by then would read as files with no header)
function blobs(root, commit, files) {
  const r = spawnSync('git', ['-C', root, 'cat-file', '--batch'], { input: files.map(f => `${commit}:${f}`).join('\n') + '\n', maxBuffer: 1 << 30, windowsHide: true, timeout: 60000 });
  if (r.error) return null;
  const out = new Map(), b = r.stdout;
  let i = 0;
  for (const f of files) {
    const nl = b.indexOf(10, i); if (nl < 0) break;
    const head = b.subarray(i, nl).toString('utf8').split(' '); i = nl + 1;
    if (head[1] !== 'blob') continue;   // missing: no text
    const n = Number(head[2]); out.set(f, b.subarray(i, i + n).toString('utf8')); i += n + 1;
  }
  return out;
}
/** the facts an input is built from, read once: the graph at HEAD, its area table, the index, the files' text at the graph's commit and their
 *  defs (one norn-code run) -> { graph, table (the rows), index, read, commit } | { ok: false, why } */
export function loadFacts({ state, repo }) {
  const graph = graphAt({ state, repo });
  if (!graph.ok) return graph;
  const t = areaTableAt(graph);
  if (!t.ok) return { ok: false, why: `the area table: ${t.why}` };
  const pre = graph.prefix || '', commit = graph.stamp.commit, files = sourcesOf(graph).map(f => pre + f);
  const s = files.length ? symbols({ state, repo, files, at: commit }) : { files: {} };
  if (s.ok === false) return { ok: false, why: `the exported names could not be read: ${s.why}` };
  const text = blobs(graph.root, commit, files);
  if (!text) return { ok: false, why: `git did not give the files' text at ${commit.slice(0, 12)}` };
  return { graph, table: t.rows, index: readJsonS(path.join(state, 'code', 'index.json')), commit, read: { text: f => text.get(pre + f) ?? null, defs: f => s.files[pre + f]?.defs ?? null } };
}

/** the prompt of one area: the rules, then the input */
export function summaryPrompt(x) {
  return [`You write a short summary of one area of a code base, for a person who has not read it. Below is all you may use: per file of the area`,
    `its header comment (written by the file's author) with its line numbers, the names it exports and the areas that import it; then the areas`,
    `this area imports. You see no code.`, '',
    `Write at most ${SUMMARY.max_words} words in three parts, one sentence a line, each line starting with its part's word:`,
    `for: what the area is for`, `owns: what it owns (its main parts and the names that matter)`, `callers: what calls into it and why`, '',
    `Every sentence ends with its sources as [path:from-to] (more than one: [a:1-3] [b:2-2]). A source must be lines of a header shown below, of a`,
    `file of this area. A sentence with no source, or a source outside those lines, is thrown away. Outside the sources write no number (no count,`,
    `size or date), no praise, plain words. Write nothing else: no heading, no list marks, no preamble.`, '', '---', x.text].join('\n');
}

/** a reply against the sources it was shown -> { sentences: [{ part, text, sources: [[file, from, to]] }], dropped } */
export function checkReply(reply, sources) {
  const sentences = []; let dropped = 0;
  for (const raw of String(reply ?? '').split(/\r?\n/)) {
    const l = raw.trim().replace(/^[-*]\s+/, '');
    if (!l) continue;
    const m = /^(for|owns|callers)\s*:\s*(.+)$/i.exec(l), body = m?.[2] ?? '', groups = [...body.matchAll(/\[([^\]]*)\]/g)];
    if (!m || !groups.length || !/\]\s*\.?\s*$/.test(body)) { dropped++; continue; }
    const src = groups.flatMap(g => g[1].split(/[;,]/).map(s => s.trim()).filter(Boolean)).map(s => /^(.+?):(\d+)(?:-(\d+))?$/.exec(s));
    const ok = src.length && src.every(s => { const h = s && sources.get(s[1].replace(/\\/g, '/')), from = s && Number(s[2]), to = s && Number(s[3] ?? s[2]); return h && from <= to && from >= h.from && to <= h.to; });
    if (!ok) { dropped++; continue; }
    let text = body.replace(/\s*\[[^\]]*\]/g, '').replace(/\s+([.,;:])/g, '$1').trim();
    if (!/[.!?]$/.test(text)) text += '.';
    sentences.push({ part: m[1].toLowerCase(), text, sources: src.map(s => [s[1].replace(/\\/g, '/'), Number(s[2]), Number(s[3] ?? s[2])]) });
  }
  return { sentences, dropped };
}
// the stored text: the three parts, each sentence followed by its sources
const textOf = sentences => Object.entries(PARTS).map(([k, label]) => { const s = sentences.filter(x => x.part === k); return s.length ? `${label}: ${s.map(x => `${x.text} [${x.sources.map(([f, a, b]) => `${f}:${a}-${b}`).join('; ')}]`).join(' ')}` : null; }).filter(Boolean).join('\n');

const empty = () => ({ v: SUMMARY.v, areas: {} });
async function readStore(state) {
  let t; try { t = await fs.promises.readFile(summaryFile(state), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty(); throw e; }   // none yet: empty; unreadable: said, never overwritten
  const j = JSON.parse(t);   // a broken file throws: a write must not replace what it cannot read
  return j?.v === SUMMARY.v && j.areas && typeof j.areas === 'object' ? j : empty();   // another version: written again, not read
}
const saveStore = (state, st) => atomicWriteAsync(summaryFile(state), JSON.stringify(st, null, 1), { dir: true });

/** a stored entry against its input's hash now -> 'missing' | 'fresh' | 'stale' | 'pinned' | 'pinned-stale' (readSummaries' states) */
export const stateOf = (e, h) => !e || (!e.text && !e.pinned) ? 'missing' : e.pinned ? (e.pinned.hash === h ? 'pinned' : 'pinned-stale') : e.hash === h ? 'fresh' : 'stale';
// RM-a-93 S3: the other homes' stores as the sync fetch copied them (<state>/homes/<h>/code/summaries.json; the home with the switch off
// publishes none), in home order. Read only: a write, the tick and nextArea read this home's own store.
async function copiesOf(state) {
  const hs = (await fs.promises.readdir(path.join(state, 'homes'), { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; }))
    .filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name).sort();
  return Promise.all(hs.map(async h => ({ h, st: await readStore(path.join(state, 'homes', h)) })));
}
/**
 * The one reader: hashes (Map<area, the hash of its input now>) -> { [area]: { state, home, ...stored } } for those areas. state: 'missing'
 * (nothing written), 'fresh' / 'stale' (the stored hash is / is not the input's), 'pinned' / 'pinned-stale' (a person's text, written at
 * this hash / before the area changed). home: null (this home's store) or the home whose copy gave it: one home writes and both read, so an
 * area this home has no entry for takes another home's entry written at this very hash (same commit, same headers); this home's own wins.
 */
export async function readSummaries(state, hashes) {
  const st = await readStore(state), copies = await copiesOf(state), out = {};
  for (const [area, h] of hashes) {
    const e = st.areas[area], s = stateOf(e, h);
    if (s !== 'missing') { out[area] = { ...e, state: s, home: null }; continue; }
    const c = copies.map(({ h: home, st: o }) => ({ home, e: o.areas[area], s: stateOf(o.areas[area], h) })).find(x => x.s === 'fresh' || x.s === 'pinned');
    out[area] = c ? { ...c.e, state: c.s, home: c.home } : { state: s };
  }
  return out;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0), byLines = (a, b) => (b.lines ?? 0) - (a.lines ?? 0) || cmp(a.id, b.id);
async function readInputs(state) { const j = await fs.promises.readFile(inputsFile(state), 'utf8').then(JSON.parse, () => null); return j?.v === SUMMARY.v && j.areas ? j : null; }   // none, broken or another version: not read yet
/** every area's input of these facts (loadFacts') -> <state>/code/summary-inputs.json { v, commit, at, areas: { [area]: { hash, files, lines, heads } } } */
export async function saveInputs(state, F, now = Date.now()) {
  const areas = Object.fromEntries(summaryAreas(F.graph, F.table).map(a => { const x = areaInput({ graph: F.graph, table: F.table, index: F.index, area: a, read: F.read, cap: F.cap ?? SUMMARY.max_input_tokens }); return [a, { hash: x.hash, files: x.files, lines: x.lines, heads: x.heads }]; }));
  await fs.promises.mkdir(path.dirname(inputsFile(state)), { recursive: true });
  await atomicWriteAsync(inputsFile(state), JSON.stringify({ v: SUMMARY.v, commit: F.commit ?? F.graph.stamp?.commit ?? null, at: new Date(now).toISOString(), areas }, null, 1));
}
/**
 * The Map's cards (code-heat S11): per area of the stored inputs { id, files, lines, state, at, commit, model, text, sentences, pinned, home
 * (readSummaries': null, or the home whose copy wrote it),
 * changed (the files whose header or exports moved since the text was written, added and removed ones too: 0 when fresh; null when
 * missing or written before S11 kept them) }, largest first | null (no inputs read yet: `norn code summary` reads them). A broken
 * summaries.json throws (readSummaries).
 */
export async function readAreas(state) {
  const ins = await readInputs(state);
  if (!ins) return null;
  const read = await readSummaries(state, new Map(Object.entries(ins.areas).map(([a, x]) => [a, x.hash])));
  const moved = (was, now) => (was ? [...new Set([...Object.keys(was), ...Object.keys(now || {})])].filter(f => was[f] !== now?.[f]).length : null);
  return Object.entries(ins.areas).map(([id, x]) => { const e = read[id]; return { id, files: x.files, lines: x.lines ?? null, state: e.state, at: e.at ?? null, commit: e.commit ?? null, model: e.model ?? null, text: e.text ?? null, sentences: e.sentences ?? [], pinned: e.pinned ?? null, home: e.home ?? null, changed: e.state === 'missing' ? null : moved(e.heads, x.heads) }; }).sort(byLines);
}
/**
 * The tick's pick (pure): inputs (summary-inputs.json), store (summaries.json), tried (summary-tried.json), now -> the area to write | null:
 * the largest missing area, else the stale one whose text is the oldest and at least every_days old; never a pinned one, never one whose
 * write was refused in the last every_days.
 */
export function nextArea({ inputs, store, tried, now }) {
  const st = store?.v === SUMMARY.v ? store.areas || {} : {}, wait = SUMMARY.every_days * day, ms = t => Date.parse(t ?? '') || 0;
  const rows = Object.entries(inputs?.v === SUMMARY.v ? inputs.areas || {} : {}).filter(([a]) => !(tried?.[a] && now - ms(tried[a].at) < wait)).map(([id, x]) => ({ id, lines: x.lines, e: st[id], s: stateOf(st[id], x.hash) }));
  const miss = rows.filter(r => r.s === 'missing').sort(byLines)[0];
  if (miss) return miss.id;
  return rows.filter(r => r.s === 'stale' && now - ms(r.e.at) >= wait).sort((a, b) => ms(a.e.at) - ms(b.e.at) || cmp(a.id, b.id))[0]?.id ?? null;
}
async function markTried(state, area, why, now) {   // null why: written, the mark goes
  let t; try { t = JSON.parse(await fs.promises.readFile(triedFile(state), 'utf8')); } catch { t = {}; /* none or broken: a fresh list of marks (they only delay the tick) */ }
  if (why) t[area] = { at: new Date(now).toISOString(), why }; else if (t[area]) delete t[area]; else return;
  await atomicWriteAsync(triedFile(state), JSON.stringify(t, null, 1), { dir: true });
}

/** the route of a summary: the second voice's (voiceRoute), at the policy table's `summary` class in place of its first (review) row */
export function summaryRoute({ project, machine = null, env = process.env }) {
  const pol = project?.policy || {}, row = withDefaults({ policy: pol }).policy.executors.summary;
  return voiceRoute({ project: { ...project, policy: { ...pol, executors: { ...pol.executors, review: row }, slop: { ...pol.slop, voice_reader: 'default' } } }, machine, author: classExecutor(project, 'summary').executor, env });
}

/**
 * Write one area's summary: { project, state, repo, area, force, facts (loadFacts' answer; tests hand in their own, with `cap`), ask
 * (route, prompt) -> reply (askVoice by default), route, machine, now } -> { status: 'written' | 'fresh' | 'pinned' | 'refused', why, ... }.
 * Fresh (the stored hash is the input's) and pinned spend nothing; an input over the cap at the last cut is refused before any call.
 */
export async function writeSummary({ project, state, repo, area, force = false, facts = null, ask = null, route = null, machine = null, now = Date.now() }) {
  const F = facts ?? loadFacts({ state, repo });
  if (F.ok === false) return { status: 'refused', why: F.why };
  if (!summaryAreas(F.graph, F.table).includes(area)) return { status: 'refused', why: `${area} is not an area of the map (norn code summary lists them)` };
  const x = areaInput({ graph: F.graph, table: F.table, index: F.index, area, read: F.read, cap: F.cap ?? SUMMARY.max_input_tokens }), st = await readStore(state), had = st.areas[area];
  if (had?.pinned) return { status: 'pinned', why: `pinned by ${had.pinned.by} on ${localDay(had.pinned.at)}: never overwritten (norn code summary unpin ${area} gives it back)` };
  if (!force && had?.text && had.hash === x.hash) return { status: 'fresh', why: `written ${localDay(had.at)} from this same input: nothing spent (--force rewrites)` };
  const refuse = async o => { await markTried(state, area, o.why, now); return { status: 'refused', ...o }; };
  if (x.over) return refuse({ why: `the input is ${num(x.tokens)} tokens, over the cap of ${num(F.cap ?? SUMMARY.max_input_tokens)} even with headers cut at ${x.cut} characters: nothing sent` });
  const r = route ?? summaryRoute({ project, machine });
  if (!r) return refuse({ why: 'no route can make the call (policy.executors.summary: a model of a family with a no-tools mode)' });
  const prompt = summaryPrompt(x), reply = await (ask ?? (async (rt, p) => askVoice(rt, p)))(r, prompt), c = checkReply(reply, x.sources), tokens = { in: tokensOf(prompt), out: tokensOf(reply ?? '') };
  if (c.sentences.length < 2) return refuse({ why: `${c.sentences.length} checked sentence${c.sentences.length === 1 ? '' : 's'}, ${c.dropped} dropped: fewer than 2, nothing stored`, dropped: c.dropped, tokens });
  st.areas[area] = { hash: x.hash, at: new Date(now).toISOString(), commit: F.commit ?? F.graph.stamp?.commit ?? null, model: r.model, effort: r.effort ?? null, cut: x.cut,
    text: textOf(c.sentences), sentences: c.sentences.map(({ text, sources, part }) => ({ part, text, sources })), dropped: c.dropped, tokens, pinned: null, heads: x.heads };
  await saveStore(state, st); await markTried(state, area, null, now);
  return { status: 'written', why: `${c.sentences.length} sentences kept, ${c.dropped} dropped`, dropped: c.dropped, tokens, cut: x.cut };
}

const day = 864e5;
const machineOf = () => { const meta = metaRoot(), mf = path.join(meta, 'local', 'machine.json'); try { return fs.existsSync(mf) ? loadMachine(mf, { meta }) : null; } catch { return null; /* a broken machine.json: no exe path, the adapter's own default exe is tried */ } };
/** `norn code summary ...`; o: { out, err, where(flags) -> { project, state }, facts, ask, now, by } (tests hand in facts, ask and by) -> exit code */
export async function summaryCmd(argv, { out, err, where, facts = null, ask = null, now = Date.now(), by = null }) {
  const f = { _: [] }; let w;
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--json' || a === '--force') f[a.slice(2)] = true;
      else if (['--project', '--state', '--repo', '--file', '--text'].includes(a)) { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); f[a.slice(2)] = argv[++i]; }
      else if (a.startsWith('--')) throw new Error(`unexpected ${a}`);
      else f._.push(a);
    }
    f.verb = ['input', 'write', 'pin', 'unpin'].includes(f._[0]) ? f._.shift() : 'list';
    if (f._.length > 1 || (f.verb !== 'list' && f._.length !== 1)) throw new Error(f.verb === 'list' ? 'summary takes one area at most' : `${f.verb} needs one area`);
    if (f.verb === 'pin' && !f.file === !f.text) throw new Error('pin needs --file F or --text T');
    if (f.force && f.verb !== 'write') throw new Error('--force goes with write');
    w = where(f);
  } catch (e) { err('error: ' + e.message); err(SUMMARY_USAGE); return 2; }
  const repo = f.repo || (w.project?.root ? projectHome(w.project) : process.cwd()), area = f._[0]?.replace(/\\/g, '/').replace(/\/$/, '');
  const F = facts ?? loadFacts({ state: w.state, repo });
  if (F.ok !== false) await saveInputs(w.state, F, now);   // S11: what the page and the tick read, from the same facts
  if (f.verb === 'write') {
    const r = await writeSummary({ project: w.project, state: w.state, repo, area, force: f.force, facts: F, ask, machine: facts ? null : machineOf(), now });
    out(f.json ? JSON.stringify({ area, ...r }) : `code summary write ${area}: ${r.status} (${r.why})${r.tokens ? `; tokens ${num(r.tokens.in)} in, ${num(r.tokens.out)} out` : ''}`);
    return r.status === 'refused' ? 1 : 0;
  }
  if (F.ok === false) { err(`error: code summary: ${F.why}`); return 1; }
  const areas = summaryAreas(F.graph, F.table);
  if (area && !areas.includes(area)) { err(`error: code summary: ${area} is not an area of the map (areas: ${areas.join(', ')})`); return 1; }
  const inputOf = a => areaInput({ graph: F.graph, table: F.table, index: F.index, area: a, read: F.read, cap: F.cap ?? SUMMARY.max_input_tokens });
  if (f.verb === 'input') {
    const x = inputOf(area);
    out(f.json ? JSON.stringify({ ...x, sources: Object.fromEntries(x.sources) }) : `${x.text}\n-- ${num(x.tokens)} tokens, headers cut at ${x.cut} characters, hash ${x.hash.slice(0, 12)}${x.over ? `: OVER the cap of ${num(SUMMARY.max_input_tokens)}, a write is refused` : ''}`);
    return 0;
  }
  if (f.verb === 'pin' || f.verb === 'unpin') {
    const st = await readStore(w.state), e = st.areas[area];
    if (f.verb === 'unpin') {
      if (!e?.pinned) { out(`code summary unpin ${area}: not pinned`); return 0; }
      if (e.text) e.pinned = null; else delete st.areas[area];
    } else {
      let text; try { text = (f.text ?? fs.readFileSync(f.file, 'utf8')).trim(); } catch (x) { err(`error: code summary pin: ${x.message}`); return 1; }
      if (!text) { err('error: code summary pin: the text is empty'); return 1; }
      const pinned = { text, by: by ?? (process.env.META_RUN_ID || os.userInfo().username), at: new Date(now).toISOString(), hash: inputOf(area).hash };
      st.areas[area] = e ? { ...e, pinned } : { hash: null, at: null, commit: null, model: null, effort: null, cut: null, text: null, sentences: [], dropped: 0, tokens: null, pinned };
    }
    await saveStore(w.state, st);
    out(`code summary ${f.verb} ${area}: done -> ${summaryFile(w.state)}`);
    return 0;
  }
  const shown = area ? [area] : areas, read = await readSummaries(w.state, new Map(shown.map(a => [a, inputOf(a).hash])));
  const rows = shown.map(a => { const e = read[a]; return { area: a, state: e.state, at: e.at ?? null, age_d: e.at ? Math.floor((now - Date.parse(e.at)) / day) : null, commit: e.commit ?? null, model: e.model ?? null, tokens: e.tokens ?? null, cut: e.cut ?? null, dropped: e.dropped ?? null, text: e.pinned?.text ?? e.text ?? null, pinned: e.pinned ?? null, home: e.home ?? null }; });
  if (f.json) { out(JSON.stringify(rows)); return 0; }
  const spent = rows.reduce((s, r) => ({ in: s.in + (r.tokens?.in ?? 0), out: s.out + (r.tokens?.out ?? 0) }), { in: 0, out: 0 });
  const at = r => (r.home ? ` at home ${r.home}` : '');   // another home's copy (readSummaries)
  const line = r => r.state === 'missing' ? `${r.area}  missing: not written yet (norn code summary write ${r.area})`
    : r.state.startsWith('pinned') ? `${r.area}  ${r.state}: written by ${r.pinned.by} on ${localDay(r.pinned.at)}${at(r)}${r.state === 'pinned-stale' ? ': the area changed since, check it' : ''}`
    : `${r.area}  ${r.state}: written ${localDay(r.at)} (${r.age_d} d ago) at ${String(r.commit).slice(0, 12)} by ${r.model}${at(r)}, headers cut at ${r.cut}, ${r.dropped} dropped; tokens ${num(r.tokens.in)} in, ${num(r.tokens.out)} out${r.state === 'stale' ? ': written before the last changes to its headers, exports or files' : ''}`;
  out([`code summary: ${rows.length} area${rows.length === 1 ? '' : 's'}, tokens spent on the stored texts ${num(spent.in)} in, ${num(spent.out)} out`, ...rows.map(line), ...(area && rows[0].text ? ['', rows[0].text] : [])].join('\n'));
  return 0;
}
