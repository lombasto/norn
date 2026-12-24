// META-UX-BUILD S3 (REPORT s.2, "Docs = the one reader"): the Docs file list = the project's own docs (project.json "docs") + every
// file the instruction scan finds, grouped by who loads it; each group capped (subviews.mjs capList) with its full count. A file is
// its own part (GET /api/docs?part=file&file=<key>, through ui.mjs loadParts); each scan finding sits beside its paragraph / line.
// The list and the findings come from the ONE instruction scan (server insCache); nothing here reads a file. Pure: the browser loads it.
import { capList, SUB_CAP } from './subviews.mjs';
import { LIVE } from '../lib/runchain.mjs';

/** [id, label] in the order the list shows them: who loads the file. doc-findings-view H3 (PLAN-HOMES s.3): the list is a tree by home -
 * the three homes first (every run, in a folder, on demand), then the existing groups */
export const DOC_GROUPS = [['session', 'Every run loads, by CLI'], ['on-read', 'In a folder: a run gets it when it reads there'], ['on-demand', 'On demand: notes and files a run opens'],
  ['checkin', 'Check-ins read'], ['chat', 'The chat reads'], ['role', 'Roles load'], ['memory', 'Memory · the index and its topic files'], ['skills', 'Skills'], ['source', 'Sources (they generate files above)'],
  ['project', 'Project docs']];
const fwd = s => String(s ?? '').replace(/\\/g, '/').toLowerCase();
/** a project doc's key (its index in project.json "docs"); a scan file's key is its row id */
export const docKey = i => `doc-${i}`;

/** the group of one scan row: memory + its topic files, skills + their sources, else its load class */
export function groupOf(r) {
  if (r.kind === 'memory' || r.kind === 'memory-topic') return 'memory';
  if (r.kind === 'skill' || r.kind === 'skill-source') return 'skills';
  return DOC_GROUPS.some(([k]) => k === r.load) ? r.load : 'on-demand';
}
/** every file's findings -> Map(path, lower case -> [finding]): the checks' and the rule ledger's, each once, on every file it has a place in (a rule copy's
 *  file lists the finding too). The reader shows a file's, the list and Context > Per file count them: one set, so all say one number */
export function findingsPerFile(v) {
  const m = new Map(), seen = new Set();
  for (const f of [...(v?.findings || []), ...(v?.rules?.advisories || [])].filter(f => !seen.has(f.id) && seen.add(f.id)))
    for (const at of new Set((f.places || []).filter(p => p.file).map(p => fwd(p.file)))) { if (!m.has(at)) m.set(at, []); m.get(at).push(f); }
  return m;
}
/** the count per file of the same set -> (a scan row or a project doc) => n */
export const findingCount = v => { const m = findingsPerFile(v); return r => m.get(fwd(r.path))?.length ?? 0; };
// H3: a list row - its age (days since its last change), its rules (the ledger's homes in it); an in-a-folder file its folder, a note its
// index line's "when", a memory topic how many index lines link it
const ageOf = (r, now) => (r.changed ? Math.max(0, Math.floor((now - Date.parse(r.changed)) / 86400000)) : null);
const fileRow = (r, { now, rules, linked, findings }) => ({ key: r.id, name: r.name, note: note(r), path: r.path, tokens: r.tokens ?? null, findings, exists: !!r.exists, age_days: ageOf(r, now), rules,
  ...(r.load === 'on-read' ? { folder: fwd(r.folder ?? '').replace(/\/$/, '') || '.' } : {}), ...(r.index?.when ? { when: r.index.when.slice(0, 120) } : {}), ...(r.kind === 'memory-topic' ? { linked: linked.get(r.id) ?? 0 } : {}) });
// the note beside a name: what its group's heading leaves open - the CLIs of a file a run gets by itself, the one kind of check-in that reads a prompt
const byCli = r => ['session', 'on-read'].includes(groupOf(r)) || ((r.harness || []).length === 1 && r.harness[0] !== 'claude');
const note = r => [r.where === 'home' ? 'user' : '', r.role ? `role ${r.role}` : '', r.load === 'checkin' && tickOf(r) ? `${tickOf(r)}check-ins` : '', alsoOpened(r), byCli(r) ? (r.harness || []).map(cliWord).join(', ') : ''].filter(Boolean).join(', ');

/**
 * docsList({ v (the instruction view or null while the first scan runs), docs (project docs [{ i, tab, path, exists }]), limit })
 * -> { files (every file), groups: [{ id, label, n, rows: [{ key, name, note, path, tokens, findings, exists, linked? }] }] (capped,
 * empty groups left out), memory (the gauge numbers, no topic list) }. A project doc the scan also lists shows once, in its load group.
 */
export function docsList({ v = null, docs = [], limit = SUB_CAP, now = Date.now() } = {}) {
  const scanned = new Set((v?.rows || []).map(r => fwd(r.path)));
  const found = findingCount(v);
  const linked = new Map((v?.memory_map?.topics || []).map(t => [t.id, t.linked]));
  const all = new Map(DOC_GROUPS.map(([k]) => [k, []])), nRules = rulesPerRow(v);
  for (const r of v?.rows || []) all.get(groupOf(r)).push(fileRow(r, { now, rules: nRules.get(r.id) || 0, linked, findings: found(r) }));
  for (const x of filesAbove(v).values()) all.get('session').push({ key: `path:${x.path}`, name: baseOf(x.path), note: `from ${baseOf(x.path.slice(0, x.path.lastIndexOf('/')))}, a folder above the work folders, not this project's: ${x.got.join(', ')} got it in ${v.measured.window_days} days`,
    path: x.path, tokens: x.tokens, findings: 0, exists: true, age_days: null, rules: 0 });
  for (const d of docs) if (!scanned.has(fwd(d.path))) all.get('project').push({ key: docKey(d.i), name: d.tab, note: '', path: d.path, tokens: null, findings: found(d), exists: !!d.exists, age_days: null, rules: 0 });
  const mem = all.get('memory'); mem.sort((a, b) => (a.linked === undefined ? -1 : b.linked === undefined ? 1 : 0));   // the index first
  all.get('on-read').sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));   // under their folder, one indent level (the page heads each folder once)
  const groups = DOC_GROUPS.filter(([k]) => all.get(k).length).map(([id, label]) => ({ id, label, ...capList(all.get(id), limit) }));
  const m = v?.memory_map;
  return { files: [...all.values()].reduce((n, xs) => n + xs.length, 0), groups, summary: docsSummary(v),
    memory: m ? { lines: m.lines, kb: m.kb, max_lines: m.max_lines, max_kb: m.max_kb, topics: (m.topics || []).length, orphans: (m.orphans || []).length, broken: (m.broken || []).length } : null };
}

/** measured role keys (ctxitems roleItems) in words */
export const ROLE_LABEL = { worker: 'workers', merge: 'merge runs', checkin: 'check-ins', chat: 'chat' };
/** the instruction files the project's runs started with that are no row of its scan: a CLI also reads the CLAUDE.md of every folder above the work folder, and a lane's
 *  worktree can lie in another repository's checkout. From the measured runs (ctxitems sourceOf) -> Map(path, lower case -> { path, tokens, got ["K of N <role>"] }) */
export function filesAbove(v) {
  const own = new Set((v?.rows || []).map(r => fwd(r.path))), m = new Map();
  for (const [role, it] of Object.entries(v?.measured?.items || {})) for (const x of it.items || []) {
    const k = fwd(x.name);
    if (x.kind !== 'instruction file' || !String(x.source).startsWith('folder above:') || own.has(k)) continue;
    if (!m.has(k)) m.set(k, { path: x.name.replace(/\\/g, '/'), tokens: x.tokens ?? null, got: [] });
    m.get(k).got.push(`${x.loaded_in} of ${it.runs} ${role.replace(/^\w+/, w => ROLE_LABEL[w] ?? w)}`);
  }
  return m;
}

/** the first file a wide screen opens when the URL names none: the first one of the project's own that exists */
export const firstDoc = list => list.groups.flatMap(g => g.rows).find(r => r.exists && !r.key.startsWith('path:'))?.key ?? null;

// doc-findings-view H3 (PLAN-HOMES s.3, "The one view"): Docs is one subviewPage - Files (the list above as a tree by home + the reader),
// Rules (every rule of the ledger once, full width) and Guarantors (every check that backs a rule, once). Rules and Guarantors are parts of
// /api/docs (part=rules, part=guarantors), cut here from the stored scan (v.rules = lib/rules.mjs ruleLedger): no file, no log, no process.
// DEC-b-303 (decided here): an unregistered rule (no register row) has no guarantor - it counts as unchecked; what the scan finds that
// enforces it is shown beside it as "found, not registered", never as its guarantor. Breaks in 30 days are H5's join: null = "not measured".
/** [id, label]: the three views (a fourth slot stays free) */
export const DOCS_SUBS = [['files', 'Files'], ['rules', 'Rules'], ['guarantors', 'Guarantors']];
/** [id, label]: the Rules filter chips (&show=) */
export const RULE_SHOW = [['all', 'all'], ['unchecked', 'unchecked'], ['broken', 'broken lately'], ['costly', 'costly'], ['cold', 'cold']];
export const RULES_CAP = 300, COSTLY_N = 20, BACKS_CAP = 20;
const live = v => (v?.rules?.rules || []).filter(r => r.state !== 'retired');
// broken is measured once any rule carries the breaks join's number (a hook or slop guarantor leaves a record); none: null, not 0
const brokenOf = (rs, n) => (rs.some(r => Number.isFinite(r.breaks)) ? n : null);
// unchecked is known once the project has a register: without one nothing says which check backs which rule, and a hook may well hold one: null, not every rule
const uncheckedOf = (rs, n) => (!rs.length || rs.some(r => r.register || r.unregistered) ? n : null);
/** row id -> the live rules with a home in it */
export function rulesPerRow(v) {
  const n = new Map();
  for (const r of live(v)) for (const id of new Set((r.homes || [r.home]).map(h => h?.row).filter(Boolean))) n.set(id, (n.get(id) || 0) + 1);
  return n;
}
const tokensOf = t => Math.ceil(String(t ?? '').length / 4);
/** the tokens of instruction files (the CLAUDE.md chain + the memory) in the first request of the newest measured worker session; null = none measured.
 *  The scan's own files give no such number: AGENTS.md is for Codex, CLAUDE.md for Claude, the memory for check-ins and the chat, so no run loads their sum */
const workerFiles = v => { const ps = v.measured?.parts?.worker?.parts; return ps ? ps.filter(p => p.key === 'claude_md' || p.key === 'memory').reduce((n, p) => n + (p.tokens || 0), 0) : null; };
/** the summary numbers of the page: workerFiles, rules, rules with no guarantor that is on (null: no register), rules broken in 30 days (the
 *  ledger's breaks join; null while no rule's guarantor leaves a record) */
export function docsSummary(v) {
  if (!v) return null;
  const rs = live(v);
  return { worker_files: workerFiles(v), rules: rs.length,
    unchecked: uncheckedOf(rs, rs.filter(r => !r.register?.on).length), broken: brokenOf(rs, rs.filter(r => r.breaks > 0).length) };
}
/** where an in-a-folder file waits for a run: its folder, or the paths a .claude/rules file names */
const waitsIn = r => (r.folder ? `${fwd(r.folder).replace(/\/$/, '')}/` : (r.loads || []).flatMap(s => s.paths || []).join(', ') || './');
const CLI_WORD = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', gemini: 'Gemini' }, cliWord = f => CLI_WORD[f] ?? f;   // an own-account executor: its id
// "full " / "minor " when only that kind of check-in loads the file, else ''
const tickOf = r => { const ts = new Set((r.loads || []).filter(s => s.class === 'checkin').map(s => s.tick)); return ts.size === 1 ? { major: 'full ', minor: 'minor ' }[[...ts][0]] ?? '' : ''; };
/** who loads a file by itself, in words, from its load specs (instructions.mjs): AGENTS.md is no file of a Claude run, CHECKIN.md none of a minor check-in */
export function whoLoads(r) {
  const ss = (r.loads || []).filter(s => s.class === r.load), all = f => ss.length > 0 && ss.every(f);
  const cli = all(s => s.families?.length) ? `${[...new Set(ss.flatMap(s => s.families))].map(cliWord).join(' or ')} ` : '';
  if (r.load === 'checkin') return `every ${tickOf(r)}check-in`;
  if (r.load === 'on-read') return `every ${cli}run that reads in ${waitsIn(r)}`;
  return `every ${r.load === 'chat' ? 'chat ' : cli}${r.load === 'role' ? `${r.role ?? 'role'} ` : ''}session${all(s => s.memory) ? ` with memory on${r.chat_elsewhere ? ' except the chat' : ''}` : ''}${all(s => s.part === 'description') ? ' (its description)' : ''}`;
}
/** beside a file the check-ins load: the worker runs that opened it ('' = none). A brief names the project's rules, so the check-ins are not all who get them */
export const alsoOpened = r => (r.load === 'checkin' && r.worker_opens ? `opened by ${r.worker_opens.n} worker run${r.worker_opens.n === 1 ? '' : 's'} in ${r.worker_opens.days} d` : '');
/** a file's measured loads in words, from the row's record (instructions.mjs measuredClass) */
export const gotIt = n => `${n.loaded} of ${n.runs} runs got it in ${n.days} days`;
// how a rule reaches a run, in words, from its home file's load class (an in-a-folder file: its folder and, once measured, K of N runs; a
// source: the files it generates)
const DELIVER = { 'on-demand': 'on demand: may not be read', chat: 'the chat' };
function deliverOf(h, row, byId) {
  if (row?.load === 'source') return [...new Set((row.feeds || []).map(id => deliverOf(h, byId.get(id), byId)))].join(', ') || 'no run loads its file';
  if (!row) return String(h?.path ?? '').startsWith('records:') ? 'a record: on demand' : 'no run loads its file';
  if (row.load === 'on-read') return `when working in ${waitsIn(row)}${row.record ? ` (${gotIt(row.record)})` : ''}`;
  if (row.load === 'role') return `${row.role ?? 'a role'}'s runs`;
  return ['session', 'checkin'].includes(row.load) ? [whoLoads(row), alsoOpened(row)].filter(Boolean).join('; ') : DELIVER[row.load] ?? row.load ?? 'not loaded';
}
// cold: the home line's section names paths and none was touched in the window (the scan's S4 measures); null = not measurable
function coldOf(h, row) {
  const ss = row?.measures?.sections; if (!ss?.length || !h?.line) return null;
  const s = ss.filter(x => x[0] <= h.line).at(-1); return !s || s[3] === null || s[3] === undefined ? null : s[3] === 1;
}
const baseOf = p => String(p ?? '').replace(/\\/g, '/').split('/').at(-1);
// a rule's guarantor in one word: on when one of its checks is, else the state nearest to it that one of them has
const ruleState = ids => ['on', 'watch', 'off', 'gone'].find(s => ids.some(i => guarantorState(i) === s));
// a register row's guarantor (g); needs = the kind of check it names with no check yet (it read "hook · off", as if a hook were switched off)
const guarOf = reg => (reg?.ids?.length ? { g: { kind: reg.guarantor.kind, ids: reg.ids.map(i => i.id), state: ruleState(reg.ids) } } : reg?.guarantor?.kind ? { needs: reg.guarantor.kind } : reg ? { propose: true } : {});
/** one ledger rule -> its Rules row (compact: 300 of them stay under the `other` budget's 100 kB, so a field at its default is left out -
 * g / found / tokens_day / cold null, breaks not measured (a measured 0 is said), would (seen by a check in watch) 0, said 0, homes 1). H6c:
 * propose = a register row with no guarantor (the one row `norn register propose` takes: an unregistered R- rule has no row to propose for) */
function ruleRow(r, byId) {
  const h = r.home || {}, row = h.row ? byId.get(h.row) : null, rec = String(h.path ?? '').startsWith('records:'), e = r.enforcement || {};
  const t = String(r.text ?? ''), reg = r.register, homes = (r.homes || []).length || 1, cold = coldOf(h, row);
  return { id: r.id, text: t.length > 160 ? t.slice(0, 157) + '...' : t, home: { key: h.row ?? (h.path && !rec ? `path:${h.path}` : null), name: rec ? h.path.slice(8) : baseOf(h.path), line: h.line ?? null },
    deliver: deliverOf(h, row, byId), ...guarOf(reg),
    ...(!reg && e.kind && e.kind !== 'prose' ? { found: `${e.kind}${e.target ? ` ${String(e.target).slice(0, 60)}` : ''}` } : {}),
    ...(row && Number.isFinite(row.loads_day) ? { tokens_day: Math.round(tokensOf(r.text) * row.loads_day) } : {}), ...(homes > 1 ? { homes } : {}), ...(r.repeats ? { said: r.repeats } : {}), ...(cold === null ? {} : { cold }), ...(Number.isFinite(r.breaks) ? { breaks: r.breaks } : {}), ...(r.would ? { would: r.would } : {}) };
}
const costlyIds = rs => new Set(rs.filter(r => r.tokens_day > 0).sort((a, b) => b.tokens_day - a.tokens_day).slice(0, COSTLY_N).map(r => r.id));
/** the rows of one filter chip: unchecked (no guarantor that is on), broken lately (a break in 30 days, the ledger's breaks join), costly (the COSTLY_N most tokens
 * per day), cold (its section cold); all = every row */
export function showRules(rows, show) {
  if (show === 'unchecked') return rows.filter(r => r.g?.state !== 'on');
  if (show === 'broken') return rows.filter(r => r.breaks > 0);
  if (show === 'costly') { const c = costlyIds(rows); return rows.filter(r => c.has(r.id)).sort((a, b) => b.tokens_day - a.tokens_day); }
  if (show === 'cold') return rows.filter(r => r.cold === true);
  return rows;
}
/** GET /api/docs?part=rules: { rules: [row] (each rule once; broken first, then unchecked, then most tokens per day; capped at RULES_CAP),
 *  n (the full count), counts: { <show>: n | null (not measured; unchecked: no register) } over every rule } */
const brokenFirst = (a, b) => (b.breaks ?? 0) - (a.breaks ?? 0), uncheckedFirst = (a, b) => (a.g?.state === 'on') - (b.g?.state === 'on'), costlyFirst = (a, b) => (b.tokens_day ?? -1) - (a.tokens_day ?? -1);
const ruleOrder = (a, b) => brokenFirst(a, b) || uncheckedFirst(a, b) || costlyFirst(a, b) || a.id.localeCompare(b.id);
export function rulesPart(v, { cap = RULES_CAP } = {}) {
  const byId = new Map((v?.rows || []).map(r => [r.id, r])), seen = new Set();
  const rows = live(v).filter(r => !seen.has(r.id) && seen.add(r.id)).map(r => ruleRow(r, byId)).sort(ruleOrder);
  const known = { broken: brokenOf, unchecked: uncheckedOf }, counts = Object.fromEntries(RULE_SHOW.map(([k]) => { const n = showRules(rows, k).length; return [k, known[k] ? known[k](live(v), n) : n]; }));
  return { rules: rows.slice(0, cap), n: rows.length, counts };
}
// a guarantor's kind -> what it stops and who it binds (PLAN-HOMES s.4); a hook's own words come from lib/scope.mjs HOOK_RULES or a PH- rule file's explain (o.what)
const G_WHAT = { hook: 'the scope hook refuses the act and tells the run why', slop: "a new finding holds the lane's merge", test: 'CI fails the push when the test fails', ci: 'the CI job fails the push' };
const G_BINDS = { hook: "Norn's claude write runs", slop: "Norn's lanes (a hand-made PR where the repo runs norn slop check --ci)", test: 'everyone, after a push', ci: 'everyone, after a push' };
/** H4b: a check's state from its register ids (rules.mjs guarantorOf): gone, watch (a PH- rule in mode watch: off, still recording), on, off */
export const guarantorState = x => (x.gone ? 'gone' : x.mode === 'watch' ? 'watch' : x.on ? 'on' : 'off');
// the switch a row offers (POST /api/guarantor): a PH- rule on <-> watch, a built-in hook on <-> off, a slop rule on <-> watch (slop-rules-ui
// S2: shadow keeps it reporting; off and a level are Slop > Rules'); none for a gone one or a hook id with no switch of its own (o.fixed:
// the server's list from scope.mjs HOOK_RULES)
const switchTo = (x, fixed) => (!['hook', 'slop'].includes(x.kind) || x.state === 'gone' || x.unexplained || fixed.includes(x.id) ? null : x.kind === 'slop' ? (x.state === 'on' ? 'watch' : 'on') : /^PH-/.test(x.id) ? (x.state === 'watch' ? 'on' : 'watch') : x.state === 'on' ? 'off' : 'on');
// one register id of a rule onto its check's row: on / gone if any id says so, a PH- id's mode, a slop rule's level below BLOCK or the languages it only watches, the rule among those it backs
const backs = (x, i, rule) => { x.on ||= !!i.on; x.gone ||= !!i.gone; if (i.mode) x.mode = i.mode; if (i.level) x.level = i.level; if (i.watch_in) x.watch_in = i.watch_in; x.n++; if (x.rules.length < BACKS_CAP) x.rules.push(rule); };
// what a check stops now: one in watch, off or gone stops nothing ("a new finding holds the lane's merge" stood beside "watch"), so its words say
// what it does when on; the register does not carry the level of a slop rule that is off, so its row says no more
const stopsOf = x => {
  const w = x.level ? `a new finding is reported and holds no merge (level ${x.level})` : x.what + (x.watch_in ? ` (in ${x.watch_in.join(', ')} files it is only reported)` : '');
  if (x.state === 'gone') return 'nothing: the check is gone';
  if (x.state === 'on') return x.level ? `nothing: ${w}` : w;
  return x.state === 'off' && x.kind === 'slop' ? 'nothing while off' : `nothing while ${x.state === 'watch' ? 'in watch' : 'off'}; when on: ${w}`;
};
/** GET /api/docs?part=guarantors: { guarantors: [{ kind, id, what, binds, on, gone, mode?, state (guarantorState), to (the switch: null =
 *  none), rules (ids, BACKS_CAP), n, stopped / would (what it stopped and would have stopped in 30 days, a slop rule's breaks and a watching
 *  one's findings; null: it leaves no record), last (the newest of them), unexplained? }] (each check once; a check no rule explains - the
 *  enforcement-unexplained advisory - is a row with that mark) }. o: { what (a hook id's words: HOOK_RULES' what, a PH- file's explain), fired (homes.mjs firedOf), fixed (hook ids
 *  with no switch) } */
export function guarantorsPart(v, { what = {}, fired = new Map(), fixed = [] } = {}) {
  const m = new Map();
  const at = (kind, id, x = {}) => { const k = `${kind}:${id}`; if (!m.has(k)) m.set(k, { kind, id, what: (kind === 'hook' && what[id]) || G_WHAT[kind] || kind, binds: G_BINDS[kind] ?? '', on: false, gone: false, rules: [], n: 0, ...x }); return m.get(k); };
  for (const r of live(v)) if (r.register?.guarantor?.kind) for (const i of r.register.ids || []) backs(at(r.register.guarantor.kind, i.id), i, r.id);
  for (const a of v?.rules?.advisories || []) if (a.key === 'enforcement-unexplained' && a.subject) at(a.surface, a.subject, { unexplained: true, on: true });
  for (const x of m.values()) { x.state = guarantorState(x); x.to = switchTo(x, fixed); x.what = stopsOf(x);
    const es = ['hook', 'slop'].includes(x.kind) ? fired.get(x.id) ?? [] : null;
    Object.assign(x, { stopped: es && es.filter(e => !e.would).length, would: es && es.filter(e => e.would).length, last: es?.map(e => e.at).sort().at(-1) ?? null }); }
  return { guarantors: [...m.values()].sort((a, b) => b.n - a.n || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)) };
}
/** H6c: where each register row's guarantor proposal is, for its Docs > Rules row -> { <row>: { state, run?, id?, why? } }. runs: the propose
 * runs [{ id, state, end, at, job (its job file: row, checked) }], cards: the kept proposals. A kept card wins (state card, id = its guarantor);
 * else the row's newest run: queued / running (in flight), checking (ended, its answer not checked yet: the tick's `norn fix keep` does it),
 * or checked with no card (failed / not checkable, its why: the act is offered again). A run checked as a card whose card is gone (installed:
 * the row has its guarantor; discarded) says nothing, so the act comes back on a discarded one */
export function proposeStates(runs = [], cards = []) {
  const out = {}, seen = new Set();
  for (const a of cards) if (a?.state === 'card' && a.row?.id) { out[a.row.id] = { state: 'card', id: a.rule?.id ?? null }; seen.add(a.row.id); }
  for (const r of [...runs].sort((a, b) => String(b.at).localeCompare(String(a.at)))) {
    const row = r.job?.row?.id, c = r.job?.checked;
    if (!row || seen.has(row) || ['filled', 'withdrawn'].includes(r.state)) continue;   // a filled queued run lives on as the run that took its brief
    seen.add(row); const x = runState(r, c); if (x) out[row] = x;
  }
  return out;
}
const runState = (r, c) => (LIVE.includes(r.state) && !r.end ? { state: r.state, run: r.id } : !c ? { state: 'checking', run: r.id }
  : c.state === 'card' ? null : { state: c.state, run: r.id, ...(c.why ? { why: String(c.why).slice(0, 200) } : {}) });

/** the findings of one file by line (both reader modes): at = Map line -> findings (a finding's marker sits on the first line of each of its
 * places in this file: two copies of a rule in one file are two lines), lit = Map line -> findings over EVERY line of their places here
 * (line..end: what a hover or a pin lights, S3), + the whole-file ones (no place with a line here, or past the end). file = the file's path */
export function findingsByLine(findings = [], lines = Infinity, file = '') {
  const at = new Map(), lit = new Map(), whole = [], me = fwd(file), put = (m, L, f) => { if (!m.has(L)) m.set(L, []); if (!m.get(L).includes(f)) m.get(L).push(f); };
  for (const f of findings) {
    const ps = f.places.filter(p => p.file && fwd(p.file) === me && p.line >= 1 && p.line <= lines);
    for (const p of ps) { put(at, p.line, f); for (let L = p.line; L <= Math.min(p.end ?? p.line, lines); L++) put(lit, L, f); }
    if (!ps.length) whole.push(f);
  }
  return { at, lit, whole };
}

// doc-findings-view S1 (PLAN.md sec. 2): the Rendered reader is cut into LINE UNITS that cover every line of the file once, in order: a
// heading, a paragraph, one list item (its depth kept, its indent stripped: a nested item rendered alone with 4 spaces would be a code
// block), a table (its separator line too), a quote, a rule, a run of blank lines, and a fenced block as three units (its two marker
// lines each a row, the body one code unit); frontmatter is a fenced block. Cut here, in the browser, so the file part pays 0 bytes.
const RE = { fence: /^([ \t]*)(`{3,}|~{3,})(.*)$/, head: /^ {0,3}#{1,6}(?:[ \t]|$)/, rule: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  item: /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/, quote: /^ {0,3}>/, tsep: /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/ };
const indentOf = l => l.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
const blank = l => !l.trim();
/** a file's lines as the reader numbers them: a final newline ends the last line, it opens no empty one */
export const fileLines = text => { const ls = String(text ?? '').split(/\r?\n/); if (ls.length > 1 && ls.at(-1) === '') ls.pop(); return ls; };

/** lines -> [{ kind (blank | heading | para | item | quote | table | rule | mark | code), line, end, depth, lang?, indent? }] in file order */
export function lineUnits(lines) {
  const out = [], n = lines.length, open = [];   // open: the marker indents of the list items above
  const depth = (k, item) => { if (!k && !item) open.length = 0; while (open.length && open.at(-1) >= k) open.pop(); const d = open.length; if (item) open.push(k); return d; };
  const table = i => i + 1 < n && lines[i].includes('|') && lines[i + 1].includes('-') && RE.tsep.test(lines[i + 1]);
  const starts = i => RE.fence.test(lines[i]) || RE.head.test(lines[i]) || RE.rule.test(lines[i]) || RE.item.test(lines[i]) || RE.quote.test(lines[i]) || table(i);
  const put = (kind, a, b, x = {}) => out.push({ kind, line: a + 1, end: b + 1, depth: 0, ...x });
  const fenced = (a, close, lang, indent, d) => {   // marker, body, marker: the close is the first line that ends it, else the file's end
    let j = a + 1; while (j < n && !close(lines[j])) j++;
    put('mark', a, a, { depth: d }); if (j > a + 1) put('code', a + 1, j - 1, { depth: d, lang, indent }); if (j < n) put('mark', j, j, { depth: d });
    return j + 1;
  };
  let i = 0;
  if (n > 1 && lines[0].trimEnd() === '---' && lines.slice(1).some(l => /^(?:---|\.\.\.)[ \t]*$/.test(l))) i = fenced(0, l => /^(?:---|\.\.\.)[ \t]*$/.test(l), 'yaml', 0, 0);
  while (i < n) {
    const l = lines[i], k = indentOf(l), f = l.match(RE.fence);
    let j = i + 1;
    if (blank(l)) { while (j < n && blank(lines[j])) j++; put('blank', i, j - 1); i = j; continue; }
    if (f) { const c = f[2][0], len = f[2].length; i = fenced(i, x => new RegExp(`^[ \t]*${c === '`' ? '`' : '~'}{${len},}[ \t]*$`).test(x), f[3].trim().split(/\s+/)[0] || '', k, depth(k, false)); continue; }
    if (RE.head.test(l) || RE.rule.test(l)) { put(RE.head.test(l) ? 'heading' : 'rule', i, i, { depth: depth(k, false) }); i = j; continue; }
    if (table(i)) { j = i + 2; while (j < n && !blank(lines[j]) && lines[j].includes('|')) j++; put('table', i, j - 1, { depth: depth(k, false) }); i = j; continue; }
    if (RE.quote.test(l)) { while (j < n && RE.quote.test(lines[j])) j++; put('quote', i, j - 1, { depth: depth(k, false) }); i = j; continue; }
    if (k >= 4 && !open.length) { while (j < n && !blank(lines[j]) && indentOf(lines[j]) >= 4) j++; put('code', i, j - 1, { lang: '', indent: 4 }); i = j; continue; }   // an indented code block
    const item = RE.item.test(l);
    while (j < n && !blank(lines[j]) && !starts(j)) j++;
    put(item ? 'item' : 'para', i, j - 1, { depth: depth(k, item) }); i = j;
  }
  return out;
}

/** the units whose text goes through the Markdown parser (a marker line and a blank run are drawn as they are) */
export const PARSED = new Set(['heading', 'para', 'item', 'quote', 'table', 'rule', 'code']);
const strip = (l, k) => { let c = 0, x = 0; while (x < l.length && c < k && (l[x] === ' ' || l[x] === '\t')) { c += l[x] === '\t' ? 4 : 1; x++; } return l.slice(x); };
/** one unit's Markdown, rendered by itself: its first line's indent stripped (an ordered item keeps its own number); a code body in a fence
 * longer than any backtick run inside it */
export function unitSource(u, lines) {
  const ls = lines.slice(u.line - 1, u.end);
  if (u.kind !== 'code') { const k = indentOf(ls[0]); return ls.map(l => strip(l, k)).join('\n'); }
  const body = ls.map(l => strip(l, u.indent ?? 0)), fence = '`'.repeat(Math.max(3, ...body.flatMap(l => [...l.matchAll(/`+/g)].map(m => m[0].length + 1))));
  return `${fence}${u.lang ?? ''}\n${body.join('\n')}\n${fence}`;
}

/** run-length ages ([[age_days | null, count], ...], the scan's lineAges) -> one age per line */
export const expandAges = runs => (runs || []).flatMap(([a, k]) => Array(k).fill(a));

// doc-findings-view S3 (PLAN.md sec. 2 "Hover, focus, tap"): a finding's colour when its lines are lit - high = --bad-bg, medium =
// --warn-bg, the rest --soft (the bar's colour in context.css follows the same word)
export const litOf = x => ({ high: 'bad', medium: 'warn' })[x?.severity] ?? 'soft';
const LIT = ['lit', 'lit-bad', 'lit-warn', 'lit-soft'];
/** hover / focus on a finding lights every element of the open file that carries it (data-f: the ids on a row or a gutter line) with lit +
 * lit-<colour>; id null only clears. Lit by hand in the page, not drawn: a hover repaints nothing. A pin is drawn (pin, pages/docs.mjs).
 * -> the elements lit */
export function lightFind(root, id, lit = 'soft') {
  for (const el of root.querySelectorAll('.lit')) el.classList.remove(...LIT);
  if (!id) return 0;
  let n = 0; for (const el of root.querySelectorAll('[data-f]')) if (el.dataset.f.split(' ').includes(id)) { el.classList.add('lit', `lit-${LIT.includes(`lit-${lit}`) ? lit : 'soft'}`); n++; }
  return n;
}
