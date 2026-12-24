// doc-findings-view H5 (PLAN-HOMES s.5): SloppaChoppa recommends. Pure: the measurements of a scan in, advisory findings out, each with
// its places and a fix, plus the tokens each rule costs where it lives. Computed here: rule-home-folder (a rule whose paths and breaks all
// lie in one big folder moves to that folder's CLAUDE.md), note-on-demand (a large or cold block with no rule moves to docs/agents/),
// nested-not-delivered (runs that changed files in F without loading F/CLAUDE.md), rule-guarantor, guarantor-ready, guarantor-noisy.
// rule-in-note, note-no-index, note-imported, nested-misplaced (and nested-not-delivered while the per-run record is missing) are the
// scan's home checks 24-28 (instrchecks.mjs): recommend() lists those records by their plan name beside its own, so Docs > Rules and the
// daily report's "Rule register" section read one function and cannot disagree. joinBreaks puts each rule's breaks on it (the ledger's
// breaks join). A number with no record behind it is "not measured", never a guess.
import { advisory, placeOf } from '../advisory.mjs';

export const HOME_FINDINGS = ['rule-home-folder', 'note-on-demand', 'rule-in-note', 'note-no-index', 'note-imported', 'nested-misplaced', 'nested-not-delivered', 'rule-guarantor', 'guarantor-ready', 'guarantor-noisy'];
// s.5's thresholds: a folder earns its own CLAUDE.md at 20 files and 3 rules (or 150 tokens of them); a block is large at 400 tokens
// (instructions.mjs LARGE_TOKENS); breaks count over 30 days; a watching guarantor is ready after 14 days; noisy at half its findings waived
export const HOME_MIN = { files: 20, rules: 3, tokens: 150 }, LARGE = 400, BREAK_DAYS = 30, READY_DAYS = 14, NOISY = 0.5, BROKE_CAP = 12;
// a hard-stop or safety section never moves (instructions.mjs keepIn says the same of the curation run's blocks)
export const HARD_RE = /\bhard[\s-]?stops?\b|\bsafety\b/i;
const CHECK_KEY = { 24: 'rule-in-note', 25: 'note-no-index', 26: 'note-imported', 27: 'nested-misplaced', 28: 'nested-not-delivered' };
const SOURCE = 'PLAN-HOMES s.5 (SloppaChoppa recommends)', DAY = 864e5;
const fwd = p => String(p ?? '').replace(/\\/g, '/'), lc = p => fwd(p).toLowerCase();
const tokensOf = t => Math.ceil(String(t ?? '').length / 4);
const live = rules => (rules || []).filter(r => r.state !== 'retired');
const under = (f, F) => lc(f).startsWith(lc(F).replace(/\/?$/, '/'));
const PATH_RE = /^[\w.@-]+(?:\/[\w.*@<>-]+)+\/?$|^[\w-]+\.(?:mjs|js|cjs|ts|py|rs|md|json|toml|ya?ml|ps1|sh)$/;

/** a rule's text -> { paths (the repo paths it names in backticks), commands (a backticked command: a word, a space, more), code (any other backticked token) } */
export function namedOf(text) {
  const ticks = [...String(text ?? '').matchAll(/`([^`\n]+)`/g)].map(m => m[1].trim()), out = { paths: [], commands: [], code: [] };
  for (const t of ticks) (PATH_RE.test(t) ? out.paths : /^[a-z][\w.-]*\s+\S/.test(t) ? out.commands : out.code).push(t);
  return out;
}
/** the deepest folder every path lies under ('' = they lie in two top folders, or at the root) */
export function folderOf(paths) {
  const dirs = paths.map(p => fwd(p).replace(/\/$/, '/x').split('/').slice(0, -1));
  if (!dirs.length) return '';
  let n = 0;
  while (dirs.every(d => d.length > n && lc(d[n]) === lc(dirs[0][n]) && !/[*<>]/.test(d[n]))) n++;
  return dirs[0].slice(0, n).join('/');
}

/** the stored checks' new findings since a time, one per fingerprint -> [{ id (its guarantor's), run, at, would (a shadow finding), f }] (unrun: the slop rule could not run, it found nothing) */
export function newFindings(checks, since) {
  const fps = new Set();
  return checks.filter(c => Date.parse(c?.at) >= since).flatMap(c => (c.findings || []).filter(f => f.new !== false && !f.unrun && f.rule && !fps.has(f.fp) && fps.add(f.fp))
    .map(f => ({ id: String(f.rule).split('/')[0], run: c.run ?? c.branch ?? null, at: c.at, would: !!f.shadow, f })));
}
/** what the records of the last BREAK_DAYS days hold for each guarantor -> Map(id -> [{ run, at, would }]): the one reading of the breaks join and of Docs > Guarantors */
export function firedOf({ refusals = [], checks = [], now = Date.now() } = {}) {
  const since = now - BREAK_DAYS * DAY, hooks = refusals.filter(r => r?.rule && Date.parse(r.at) >= since).map(r => ({ id: r.rule, run: r.run ?? null, at: r.at, would: !!r.watch }));
  return Map.groupBy([...hooks, ...newFindings(checks, since)], e => e.id);
}

/**
 * the breaks join: ledger rules + the records -> the same rules, each whose guarantor leaves a record (a hook: scope refusals; slop: the
 * findings of host.mjs breakChecks, one per fingerprint) with breaks (stopped in BREAK_DAYS days), would (a watch hook / shadow slop finding: would have
 * stopped), last { run, at } (the newest break) and broke (its runs, capped). A rule no record can speak for (no such guarantor, or every
 * check of it off or gone and nothing kept from before) keeps no breaks: not measured.
 */
export function joinBreaks(rules, records = {}) {
  const ev = firedOf(records);
  return rules.map(r => {
    const g = r.register?.guarantor;
    if (!g?.ids?.length || !['hook', 'slop'].includes(g.kind)) return r;
    const es = g.ids.flatMap(id => ev.get(id) || []), hits = es.filter(e => !e.would).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!es.length && !r.register.on && !(r.register.ids || []).some(i => i.mode === 'watch')) return r;
    return { ...r, breaks: hits.length, would: es.length - hits.length, ...(hits.length ? { last: { run: hits[0].run, at: hits[0].at }, broke: [...new Set(hits.map(e => e.run).filter(Boolean))].slice(0, BROKE_CAP) } : {}) };
  });
}

/** the guarantor kind of a rule's text, picked by code (what it names in backticks) -> command | path | content | slop | null (it names
 *  nothing a check can match: a behaviour, a test brief, never a rule file). The ONE decider: s.5's rule-guarantor finding and the
 *  proposal's brief (fixer.mjs guarantorBrief) both read it, so the kind the finding promises is the kind the run is asked for */
export function guarantorKind(text) {
  const n = namedOf(text), t = String(text ?? '');
  if (n.commands.length) return 'command';
  if (n.paths.length && /\b(?:edit|change|touch|modify|write|delete)\b/i.test(t)) return 'path';
  if (n.code.length && /\b(?:writes?|written|calls?|uses?|scripts?)\b/i.test(t) && !/\b(?:imports?|diff|commit|merge)\b/i.test(t)) return 'content';
  return n.code.length || n.paths.length ? 'slop' : null;
}
const KIND_SAY = { command: 'a hook on the command', path: 'a hook on the path', content: 'a hook on the text a run writes', slop: 'a slop rule' };
const proposedKind = r => KIND_SAY[guarantorKind(r.text)] ?? 'a test (a lane brief)';
const homePlace = (r, note) => placeOf(r.home?.path ?? '', r.home?.line ?? null, null, note);
// a finding of s.5: its key is its name (home), and the rule it is about rides on it (rule: the Rules row it shows on)
const rec = (o, home, rule) => ({ ...advisory({ phase: 'P3', check: 'H5', source: SOURCE, ...o, key: home }), home, ...(rule ? { rule } : {}) });

/** the tokens a rule costs per run where it lives (s.5's last paragraph): root = its tokens every run; nested = x the measured share of runs
 *  that loaded the file (row.record); on demand = x its reads per day (row.reads_day) -> { load, tokens, per_run | null (not measured), per_day? } */
function costOf(r, row) {
  const tokens = tokensOf(r.text), load = row?.load ?? null;
  if (load === 'session') return { load, tokens, per_run: tokens };
  if (load === 'on-read') return { load, tokens, per_run: row.record?.runs ? Math.round(tokens * row.record.loaded / row.record.runs) : null };
  if (load === 'on-demand') return { load, tokens, per_run: null, per_day: Number.isFinite(row.reads_day) ? Math.round(tokens * row.reads_day) : null };
  return { load, tokens, per_run: null };
}

/**
 * m: { rules (ledger rules, after joinBreaks; r.hard: its home line sits in a hard-stop / safety section), rows (the view's rows: load,
 * folder, record, measures.sections [[line, tokens, age, cold]]), checks (the scan's findings: its home checks 24-28 are taken as they
 * are), folders ({ F: files tracked under F }), runs (the per-run record [{ run, files: changed, loaded: instruction files }] | null =
 * not measured), guarantors ({ id: { off_since, fixture: 'green' | 'red', replay: bool (inside PROVE), findings, waived } } - an id with no
 * entry is not measured), days (the window of runs), now }
 * -> { findings: [advisory, each with home = its s.5 name], costs: { rule id: costOf }, unmeasured: [the s.5 names no record could speak for] }
 */
export function recommend({ rules = [], rows = [], checks = [], folders = {}, runs = null, guarantors = {}, days = BREAK_DAYS, now = Date.now() } = {}) {
  const rs = live(rules), byId = new Map(rows.map(x => [x.id, x])), byPath = new Map(rows.map(x => [lc(x.path), x])), out = [], unmeasured = new Set();
  const rowOf = r => byId.get(r.home?.row) ?? byPath.get(lc(r.home?.path)) ?? null, named = new Map(rs.map(r => [r.id, namedOf(r.text)]));
  const F = new Map(rs.map(r => { const n = named.get(r.id); return [r.id, n.paths.length && !n.commands.length ? folderOf(n.paths) : '']; }));
  const costs = Object.fromEntries(rs.map(r => [r.id, costOf(r, rowOf(r))]));
  for (const a of checks) if (CHECK_KEY[a.check]) out.push({ ...a, home: CHECK_KEY[a.check] });
  // rule-home-folder: one folder holds every path it names and every run that broke it; the folder is big and holds 3 such rules
  for (const r of rs) {
    const f = F.get(r.id), row = rowOf(r);
    if (!f || r.hard || (row?.load === 'on-read' && lc(row.folder ?? '').replace(/\/$/, '') === lc(f))) continue;
    const peers = rs.filter(x => F.get(x.id) && under(F.get(x.id) + '/', f)), files = folders[f];
    if (!Number.isFinite(files) || files < HOME_MIN.files || (peers.length < HOME_MIN.rules && peers.reduce((n, x) => n + tokensOf(x.text), 0) < HOME_MIN.tokens)) continue;
    if (!runs) { unmeasured.add('rule-home-folder'); continue; }
    const by = new Map(runs.map(x => [x.run, x])), broke = (r.broke || []).map(id => by.get(id)).filter(Boolean);
    if (!broke.every(x => (x.files || []).every(p => under(p, f)))) continue;
    const k = runs.filter(x => (x.files || []).some(p => under(p, f))).length, t = Math.round(tokensOf(r.text) * (runs.length - k) / Math.max(1, days));
    out.push(rec({ severity: 'low', surface: 'rule home', subject: r.id, places: [homePlace(r, 'rule')], why: `every path ${r.id} names lies under ${f}/ (${files} files, ${peers.length} such rules): ${k} of ${runs.length} runs worked in ${f}: saves ${t} tokens a day`,
      fix: { tier: 'card', action: `move it to ${f}/CLAUDE.md`, kind: 'drafts' } }, 'rule-home-folder', r.id));
  }
  // note-on-demand: a section of a session / on-read file with no rule line in it, large or cold
  const ruleAt = new Map();
  for (const h of rs.flatMap(r => r.homes || [r.home])) if (h?.line) { const k = lc(h.path); if (!ruleAt.has(k)) ruleAt.set(k, []); ruleAt.get(k).push(h.line); }
  for (const row of rows.filter(x => ['session', 'on-read'].includes(x.load) && x.exists !== false && x.kind !== 'note')) {
    const ss = row.measures?.sections || [];
    ss.forEach(([line, tokens, , cold], i) => {
      const end = (ss[i + 1]?.[0] ?? Infinity) - 1, hasRule = (ruleAt.get(lc(row.path)) || []).some(n => n >= line && n <= end);
      if (hasRule || !(tokens >= LARGE || cold === 1)) return;
      out.push(rec({ severity: 'low', surface: 'note block', subject: `${lc(row.path)}:${line}`, places: [placeOf(row.path, line, Number.isFinite(end) ? end : null)],
        why: `a ${tokens >= LARGE ? `large (${tokens} tokens)` : 'cold'} block with no rule in a file ${row.load === 'session' ? 'every run loads' : `every run in ${fwd(row.folder ?? '')} loads`}`,
        fix: { tier: 'card', action: 'move it to docs/agents/<topic>.md and leave one index line (the note path in backticks, then when to read it)', kind: 'drafts' } }, 'note-on-demand'));
    });
  }
  // nested-not-delivered: runs that changed files in F without loading F/CLAUDE.md (the per-run record)
  for (const row of rows.filter(x => x.load === 'on-read' && x.folder)) {
    if (!runs) { unmeasured.add('nested-not-delivered'); continue; }
    // a loaded file is named repo-relative (engine/CLAUDE.md) or absolute
    const f = fwd(row.folder).replace(/\/$/, ''), rel = lc(`${f}/${fwd(row.path).split('/').at(-1)}`), hit = p => [rel, lc(row.path)].includes(lc(p).replace(/^\.\//, ''));
    const miss = runs.filter(x => (x.files || []).some(p => under(p, f)) && !(x.loaded || []).some(hit));
    if (miss.length) out.push(rec({ severity: 'medium', surface: 'nested file', subject: lc(row.path), places: [placeOf(row.path, 1)],
      why: `${miss.length} of ${runs.length} runs changed files in ${f}/ without loading ${f}/CLAUDE.md (${miss.slice(0, 3).map(x => x.run).join(', ')})`,
      fix: { tier: 'card', action: `name ${f}/CLAUDE.md in the briefs whose Scope is ${f}/`, kind: 'drafts' } }, 'nested-not-delivered'));
  }
  for (const r of rs) {
    const g = r.register?.guarantor, ids = g?.ids || [];
    // rule-guarantor: no guarantor on, and it broke / would have / was said twice / is a hard stop
    if (!r.register?.on) {
      const why = [r.breaks > 0 && `broke ${r.breaks} times in ${BREAK_DAYS} days`, r.would > 0 && `a watch would have stopped ${r.would}`, r.repeats >= 2 && `said ${r.repeats} times`, r.hard && 'a hard stop'].filter(Boolean);
      if (why.length) out.push(rec({ severity: 'medium', surface: 'rule', subject: r.id, places: [homePlace(r, 'rule')], why: `${r.id} has no guarantor on and ${why.join(', ')}: "${String(r.text).slice(0, 120)}"`,
        fix: { tier: 'card', action: `propose ${proposedKind(r)} as its guarantor`, kind: 'drafts' } }, 'rule-guarantor', r.id));
    }
    const ms = ids.map(id => [id, guarantors[id]]);
    if (ids.length && ms.some(([, x]) => !x)) unmeasured.add(r.register?.on ? 'guarantor-noisy' : 'guarantor-ready');
    // guarantor-ready: off 14 days with a would-have, its fixture green, its replay inside the budget
    if (!r.register?.on) for (const [id, x] of ms) if (x && r.would > 0 && x.off_since && now - Date.parse(x.off_since) >= READY_DAYS * DAY && x.fixture === 'green' && x.replay === true)
      out.push(rec({ severity: 'low', surface: 'guarantor', subject: `${r.id} ${id}`, places: [homePlace(r, 'rule')], why: `${id} has watched ${r.id} for ${Math.floor((now - Date.parse(x.off_since)) / DAY)} days: it would have stopped ${r.would}, its fixture is green, its replay inside the budget`,
        fix: { tier: 'card', action: `turn ${id} on`, kind: 'call', ways: ['Turn it on', 'Keep watching'] } }, 'guarantor-ready', r.id));
    // guarantor-noisy: on, and half or more of its findings waived or rated wrong
    if (r.register?.on) for (const [id, x] of ms) if (x?.findings > 0 && x.waived / x.findings >= NOISY)
      out.push(rec({ severity: 'medium', surface: 'guarantor', subject: `${r.id} ${id}`, places: [homePlace(r, 'rule')], why: `${id} is on for ${r.id}, and ${x.waived} of its ${x.findings} findings were waived or rated wrong`,
        fix: { tier: 'card', action: `put ${id} back to watch, or fix its data`, kind: 'call', ways: ['Back to watch', 'Fix its data'] } }, 'guarantor-noisy', r.id));
  }
  return { findings: out, costs, unmeasured: HOME_FINDINGS.filter(k => unmeasured.has(k)) };
}

/** the kept instructions view (the scan's v) -> recommend's measurements: the page and the daily report both start here */
export const homesOfView = (v, o = {}) => ({ rules: v?.rules?.rules || [], rows: v?.rows || [], checks: v?.findings || [], folders: v?.rules?.folders || {}, ...o });

const at = p => (p?.file ? `\`${fwd(p.file).split('/').slice(-2).join('/')}${p.line ? ':' + p.line : ''}\`` : p?.record ?? '');
/** recommend's result (+ at: the view's time) | null (no kept view) | { error } -> the daily report's lines (inside its "Rule register"
 *  section): each finding by its s.5 name, the tokens per home, what is not measured */
export function renderHomes(h) {
  if (!h) return ['### Recommendations: not measured (no kept instructions view: the dashboard\'s scan writes it)', ''];
  if (h.error) return [`### Recommendations: ${h.error}`, ''];
  const tiers = { session: 'every run', 'on-read': 'nested', 'on-demand': 'on demand' }, sum = {};
  for (const c of Object.values(h.costs)) if (tiers[c.load]) { const s = sum[c.load] ??= { n: 0, t: 0, open: false }; s.n++; if (c.per_run === null) s.open = true; else s.t += c.per_run; }
  const L = [`### Recommendations: ${h.findings.length}${h.at ? ` (the scan of ${h.at})` : ''}`, '', ...h.findings.map(a => `- ${a.home}: ${a.why.slice(0, 200)} -> ${a.fix.action} ${at(a.places[0])}`.trimEnd())];
  L.push('', `Rule tokens per run: ${Object.entries(tiers).map(([k, w]) => `${w} ${!sum[k] ? 0 : sum[k].open ? 'not measured' : sum[k].t} (${sum[k]?.n ?? 0} rules)`).join('; ')}.`);
  if (h.unmeasured.length) L.push(`Not measured: ${h.unmeasured.join(', ')} (no record to read: the per-run record or the guarantor's watch numbers).`);
  return [...L, ''];
}
