// META-TEND P3 (REPORT s.5.0, s.3.6, s.5.3 view 6): the rule ledger. Every "must" / "never" line of the instruction files (repo files,
// rules folders, skills, agents, prompts, memory) and of the active owner directives is a rule with an id, ONE declared home (other
// copies = a "several homes" finding), its enforcement (hook, deny rule, test, lint, gate, or prose only - by choice when the line
// says `<!-- prose-only -->`) linked to the real file, and when that enforcement last fired where a record of it exists (CI runs, the
// slop / tests check reports; null = unknown, said plainly). The repeat detector clusters the same correction said 2-3+ times
// (directives the owner still means, once per supersede chain, none Norn wrote; overruled decisions; feedback memories) into ONE ranked
// approval card with a drafted enforcement, or, when they are near copies of one directive, a card to fold them; Norn never installs
// a hook, test or gate itself. Drift: a rule that says it is enforced and nothing names by what, a policy-generated line the policy now
// contradicts, a line marked as the policy's that the policy does not write, a rule pointing at a path that is gone. State per rule:
// prose -> repeated (n) -> enforced -> retired (gone from the files since a remembered scan: <state>/instructions/rules.json, a cache,
// not a record). Every finding is an advisory record.
// doc-findings-view H1 (PLAN-HOMES s.2): the project's rule register is the one index. A rule is a register row (its id, its
// guarantor: enforced when the guarantor is on, read from its own switch) or a must / never line no row covers (unregistered: its
// found enforcement shown as found, not registered). The register's drift is advisory records with places: rule-unregistered (a
// sentence of a source with no row), row-rotten (the quote is gone; an edited sentence carries its drafted new quote), guarantor-gone
// (an id that resolves to nothing), guarantor-found (the scan finds an enforcement the row does not name). Pure text / file reads.
// doc-findings-view H5 (PLAN-HOMES s.5): the breaks join - each rule whose guarantor leaves a record gets its breaks in 30 days and the
// last run (slop/homes.mjs joinBreaks over the scope refusals and the stored slop checks), hard (its home line sits in a hard-stop / safety
// section: it never moves), and the ledger's folders (the files tracked under each folder a rule's paths share) for homes.mjs recommend.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { advisory, placeOf } from './advisory.mjs';
import { atomicWrite } from './atomic.mjs';
import { frontOf, proseLines, pointsTo, looseIn } from './instrchecks.mjs';
import { generatedLines, merged, policyMark } from './policy.mjs';
import { executorExtra } from './executors.mjs';
import { readText, readTextA } from './fsnap.mjs';
import { dupMatch, machineMade, APPROVAL_RE } from './dupdirs.mjs';
import { NID } from './nid.mjs';
import { ordersInForce } from './inforce.mjs';
import { loadRegister, registerFile, sourceFiles, filesUnder, sentences, covers, rowLine, follow, draftQuote, uncovered, suiteFile } from './slop/register.mjs';
import { effectiveRules, loadRules, overridePlan } from './slop/check.mjs';
import { kindLevels, watchedIn } from './slop/kinds.mjs';
import { HOOK_RULES, hookRules, scopeOnFor, hookRulesDir, compileHookRule, refusals } from './scope.mjs';
import { breakChecks } from './slop/host.mjs';
import { joinBreaks, HARD_RE, namedOf, folderOf } from './slop/homes.mjs';

const fwd = p => String(p).replace(/\\/g, '/');
const lc = p => (process.platform === 'win32' ? fwd(p).toLowerCase() : fwd(p));
// a missing file is none; a corrupt one throws (rules.json read as none would be written over, the retired list lost)
const readJson = f => { const t = readText(f); return t === null ? null : JSON.parse(t); };
const sha = s => createHash('sha1').update(s).digest('hex');
const RULE_RE = /\b(?:must|never)\b/i;
const PROSE_RE = /<!--\s*prose-only\s*-->/i;
const CLAIM_RE = /\b(?:enforced|a hook|the hook|hooks? (?:blocks?|stops?|refuses?)|deny rule|pre-commit|commit-msg)\b/i;
const REPEAT_RE = /\b(?:again|still|already|twice|i said|i told|once more|repeat(?:ed|edly)?)\b/i;
const STOP = new Set('the and for with that this from into onto your their there them they have has had are was were will would should could than then when what which while been being only also each every never must always not dont does done just more most less such some same other over under about after before very like into here where make made using used use can its our out per via any all one two'.split(' '));
const words = s => String(s).toLowerCase().match(/[a-z0-9]+/g) || [];
const content = s => new Set(words(s).filter(x => x.length >= 4 && !STOP.has(x)).map(x => x.replace(/(?:ing|ed|es|s)$/, '')));
const jac = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return { n, j: n / ((a.size + b.size - n) || 1) }; };
const clean = l => l.replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim();
// the declared home: the root instruction files first, then rules, prompts, skills / agents, user files, memory, directives last
const HOME_RANK = { repo: 0, import: 1, rule: 2, rules: 2, checkin_extra: 3, prompt: 3, agent: 4, skill: 4, user: 5, memory: 6, 'memory-topic': 7, directive: 8 };
const rank = h => (HOME_RANK[h.kind] ?? (String(h.kind).endsWith('-source') ? 3 : 5));
const LOOSE_RANK = 4.5;   // a file of the checkout that its git does not hold: after all it holds, before the user's own files
export const STATES = ['prose', 'repeated', 'enforced', 'retired'];
const SOURCE = 'REPORT meta-practice s.5.0 (the rule ledger)', REG_SOURCE = 'PLAN-HOMES s.2 (the register is the one index)';
// a repeat cluster names a rule line ("it is line N of F, and still broken") only at this content-word Jaccard or above (and >= 3
// shared words): below it the best line shares a few common words, not the correction (the data: the repeat-detect lane notes)
export const RULE_MATCH_J = 0.15;

// what a relay writes in front of the owner's words: "Owner 2026-12-01 ~11:55 CST, chat with the directing session, verbatim: ", "The owner, 2026-11-30, in the Norn chat: "
const RELAYED = /\b(?:[Tt]he )?[Oo]wner\b[^"'“:.]{0,20}?(?:\d{1,4}-\d\d|\d{1,2} [A-Z][a-z]{2})(?:[^"'“:.]|[:.](?=\S)){0,160}:\s/g;

/** the rule lines of the hand-written rows + active directives: [{ path, row, kind, line, raw, text, said? }] (said: a directive's text without the relay's headers) */
export function ruleLines(rows, items = {}) {
  const out = [];
  for (const r of rows.filter(x => x.exists !== false && !x.generated && x.chars <= 2_000_000 && /\.(md|txt)$/i.test(x.path))) {
    const t = readText(r.path);
    if (t == null) continue;
    const skip = r.kind === 'memory-topic' || r.kind === 'agent' || r.kind === 'rule' ? frontOf(t).end : 0;
    for (const { n, text: l } of proseLines(t)) {
      if (n <= skip || /^\s*#/.test(l) || !(RULE_RE.test(l) || policyMark(l))) continue;
      // a long line (a status paragraph, a memory note) holds its rule in a sentence: each must / never sentence is a rule
      const parts = l.length > 300 && !policyMark(l) ? l.split(/(?<=[.!?;])\s+/).filter(x => RULE_RE.test(x)) : [l];
      for (const x of parts) out.push({ path: fwd(r.path), row: r.id ?? null, kind: r.kind, line: n, raw: x, text: clean(x) });
    }
  }
  for (const d of ordersInForce(items, Date.now()).filter(i => RULE_RE.test(i.data?.text || ''))) { const t = clean(d.data.text);
    out.push({ path: `records:${d.id}`, row: null, kind: 'directive', line: null, raw: d.data.text, text: t.slice(0, 400), said: t.replace(RELAYED, '').slice(0, 400) }); }
  return out.filter(x => x.text.length >= 8);
}

const runs = t => { const ws = words(t); return new Set(ws.slice(5).map((_, k) => ws.slice(k, k + 6).join(' '))); };
const alike = (a, b) => a.size >= 4 && b.size >= 4 && jac(a, b).j >= 0.7;
/** the same rule in several lines: a shared 6-word run, or >= 70 % of the content words (>= 4 each) -> groups of line indexes. A directive counts by what the owner said:
 *  four different orders were "the same rule in 4 places" by the header they were relayed with */
function groups(lines) {
  const parent = lines.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i]))), join = (a, b) => { parent[find(a)] = find(b); };
  const sh = new Map(), said = lines.map(l => l.said ?? l.text), cs = said.map(content);
  said.forEach((t, i) => { for (const key of runs(t)) { if (sh.has(key)) join(i, sh.get(key)); else sh.set(key, i); } });
  const byWord = new Map();
  cs.forEach((c, i) => { if (c.size >= 4) for (const x of c) { if (!byWord.has(x)) byWord.set(x, []); byWord.get(x).push(i); } });
  cs.forEach((c, i) => { if (c.size < 4) return; const seen = new Set(); for (const x of c) for (const k of byWord.get(x)) if (k > i && !seen.has(k)) { seen.add(k); if (find(k) !== find(i) && alike(c, cs[k])) join(i, k); } });
  const g = new Map();
  lines.forEach((_, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(i); });
  return [...g.values()];
}

// ---------- what can enforce a rule ----------
const LINT_TOOLS = ['clippy', 'eslint', 'ruff', 'markdownlint', 'rustfmt', 'prettier', 'fmt --check'];
/** { hooks, deny, githooks, tests, ci (workflow text), gates } of a project (hook / deny values are matched, never shown) */
export function enforcers(p, { home = '', files = null } = {}) {
  const root = p.root, out = { hooks: [], deny: [], githooks: [], tests: [], ci: '', gates: [] };
  for (const f of [root && path.join(root, '.claude', 'settings.json'), root && path.join(root, '.claude', 'settings.local.json'), home && path.join(home, '.claude', 'settings.json')].filter(Boolean)) {
    const j = readJson(f); if (!j) continue;
    for (const [ev, gs] of Object.entries(j.hooks || {})) (Array.isArray(gs) ? gs : []).forEach(g => (g?.hooks || []).forEach(h => { if (h?.command) out.hooks.push({ kind: 'hook', name: `${ev} hook`, match: String(h.command).toLowerCase(), path: fwd(f) }); }));
    for (const d of j.permissions?.deny || []) { const inner = String(d).replace(/^\w+\((.*)\)$/, '$1').replace(/:?\*+$/, '').trim(); if (inner.length >= 3) out.deny.push({ kind: 'deny', name: `deny ${d}`, match: inner.toLowerCase(), path: fwd(f) }); }
  }
  for (const d of [root && path.join(root, '.githooks'), root && path.join(root, '.git', 'hooks')].filter(Boolean)) {
    let es = []; try { es = fs.readdirSync(d); } catch { /* no hooks folder: nothing enforced from it */ }
    for (const n of es.filter(n => !n.endsWith('.sample'))) out.githooks.push({ kind: 'git-hook', name: `git ${n} hook`, match: n.toLowerCase(), path: fwd(path.join(d, n)) });
  }
  const ls = files ?? [];
  out.tests = ls.filter(suiteFile).map(f => ({ kind: 'test', name: f, match: f.toLowerCase(), base: path.posix.basename(f).toLowerCase(), path: fwd(path.join(root, f)) }));
  out.ci = ls.filter(f => /^\.github\/workflows\/.+\.ya?ml$/.test(f)).map(f => readText(path.join(root, f)) || '').join('\n').toLowerCase();
  // Norn's own gates: a record of each run exists in the state
  const st = p.state;
  out.gates.push({ kind: 'gate', name: 'norn slop check', re: /\bslop[- ]check\b|\bnorn slop\b/i, path: st ? fwd(path.join(st, 'slop', 'report.json')) : null, fired: () => { const j = st && readJson(path.join(st, 'slop', 'report.json')); return j?.at ? { at: j.at, what: 'the daily slop check' } : null; } });
  out.gates.push({ kind: 'gate', name: 'norn tests check', re: /\btests check\b/i, path: st ? fwd(path.join(st, 'tests', 'advisories.json')) : null, fired: () => { const j = st && readJson(path.join(st, 'tests', 'advisories.json')); return j?.at && j.suite !== false ? { at: j.at, what: 'the last merge tests check' } : null; } });
  // the lock every start takes (a second writer is refused, exit 3); a refusal leaves no record, so when it last stopped one is not known
  out.gates.push({ kind: 'gate', name: 'norn run: one writer per worktree', re: /\bone writer per (?:work)?tree\b/i, path: fwd(path.join(import.meta.dirname, 'wtlock.mjs')), fired: () => null });
  return out;
}
/** the newest finished CI run of main (<state>/ci-main.json) -> { at, what } | null */
function ciFired(state) {
  const j = state && readJson(path.join(state, 'ci-main.json'));
  const r = (j?.runs || []).filter(x => x.status === 'completed' && x.createdAt).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  return r ? { at: r.createdAt, what: `the suite in CI: ${r.conclusion}` } : null;
}
/** a rule's text -> its enforcement { kind, target, path, by_choice?, policy? } and fired { at, what } | null; gens = the policy's generated lines */
function enforcementOf(lines, E, p, gens) {
  const raws = lines.map(l => l.raw), low = raws.join('\n').toLowerCase(), ticks = [...low.matchAll(/`([^`\n]{3,})`/g)].map(m => m[1].trim());
  // only a marker the policy writes: a rule file may still hold a line whose marker is gone, and no Save updates that one
  const mark = raws.map(policyMark).find(k => k && Object.hasOwn(gens, k));
  if (mark) return { e: { kind: 'gate', target: `policy ${mark}`, path: p.project_dir ? fwd(path.join(p.project_dir, 'project.json')) : null, policy: mark }, fired: null };
  const deny = E.deny.find(d => low.includes(d.match));
  if (deny) return { e: { kind: 'deny', target: deny.name, path: deny.path }, fired: null };
  const hook = E.hooks.find(h => ticks.some(t => t.length >= 6 && /[./]/.test(t) && h.match.includes(t)) || (h.match.match(/[\w.-]+\.(?:mjs|js|cjs|ps1|sh|py)\b/g) || []).some(s => low.includes(s)));
  if (hook) return { e: { kind: 'hook', target: hook.name, path: hook.path }, fired: null };
  const gh = E.githooks.find(h => new RegExp(`\\b${h.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low));
  if (gh) return { e: { kind: 'git-hook', target: gh.name, path: gh.path }, fired: null };
  const t = E.tests.find(x => ticks.some(k => k.replace(/\\/g, '/').endsWith(x.match) || (x.base.length >= 8 && k.endsWith(x.base))));
  if (t) return { e: { kind: 'test', target: t.name, path: t.path }, fired: ciFired(p.state) };
  const lint = LINT_TOOLS.find(x => low.includes(x) && E.ci.includes(x));
  if (lint) return { e: { kind: 'lint', target: `${lint} in CI`, path: p.root ? fwd(path.join(p.root, '.github', 'workflows')) : null }, fired: ciFired(p.state) };
  const g = E.gates.find(x => x.re.test(low));
  if (g) return { e: { kind: 'gate', target: g.name, path: g.path }, fired: g.fired() };
  return { e: { kind: 'prose', target: null, path: null, ...(raws.some(r => PROSE_RE.test(r)) ? { by_choice: true } : {}) }, fired: null };
}

// ---------- the repeat detector (REPORT 3.6) ----------
/**
 * texts [{ id, text, date? }] -> clusters [{ members, terms, repeat_words }] ranked (size, then repeat words): two texts join when they
 * share >= 3 content words and >= 30 % of them; a cluster counts at 3 members, or at 2 when one of them says again / still / I said.
 */
export function repeats(texts) {
  const cs = texts.map(t => content(t.text)), parent = texts.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < texts.length; i++) for (let k = i + 1; k < texts.length; k++) { const s = jac(cs[i], cs[k]); if (s.n >= 3 && s.j >= 0.3) parent[find(i)] = find(k); }
  const g = new Map();
  texts.forEach((t, i) => { const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(i); });
  return [...g.values()].map(ix => {
    const members = ix.map(i => texts[i]), rep = members.filter(m => REPEAT_RE.test(m.text)).length;
    const count = new Map(); for (const i of ix) for (const x of cs[i]) count.set(x, (count.get(x) || 0) + 1);
    return { members, repeat_words: rep, terms: new Set([...count].filter(([, n]) => n >= Math.min(2, ix.length)).map(([x]) => x)) };
  }).filter(c => c.members.length >= 3 || (c.members.length >= 2 && c.repeat_words > 0))
    .sort((a, b) => b.members.length - a.members.length || b.repeat_words - a.repeat_words);
}
const LEAD_ID = new RegExp(`^(${NID('[A-Z]+')}):`), ONE_ID = new RegExp(`^${NID('[A-Z]+')}$`);   // the id a card's item starts with; one id of an approval's list
// what the owner still means, once: a revoked or expired directive is no longer the owner's wish (an enforcement drafted from it would outlive
// it), and a directive superseded by a newer DIR is an older wording of that DIR, which stands for the chain (done = carried out, still said)
const stillMeant = (i, now) => i.state !== 'revoked' && !(i.data.expires_utc && Date.parse(i.data.expires_utc) <= now) && !/^DIR-/.test(i.superseded_by || '');
/** a cluster that is one directive written again: every member a directive, each older one a restatement of the newest by dupdirs'
 * measure (dupMatch: >= MIN_SHARED words and word overlap >= JACCARD_ALONE, lower when it names the other or the same RM) -> the newest, else null */
function sameDirective(members) {
  if (!members.every(m => /^DIR-/.test(m.id))) return null;
  const num = m => Number(m.id.match(/(\d+)$/)[1]), newest = members.reduce((a, b) => (num(b) > num(a) ? b : a));
  return members.every(m => m === newest || dupMatch(newest.text, { id: m.id, text: m.text })) ? newest : null;
}
/** the corrections: owner directives, overruled decisions (the overrule text), feedback memory files */
function corrections(items, rows, now) {
  const out = [];
  for (const i of Object.values(items)) {
    if (i.kind === 'directive' && i.data?.text && !machineMade(i) && stillMeant(i, now)) out.push({ id: i.id, text: String(i.data.text).slice(0, 600), date: i.created });
    if (i.kind === 'decision' && i.state === 'overruled') { const h = [...(i.history || [])].reverse().find(x => x.ev === 'overrule'); out.push({ id: i.id, text: `${i.data?.question || ''} ${h?.data?.text || ''}`.slice(0, 600), date: h?.ts || i.updated }); }
  }
  for (const r of rows.filter(x => x.kind === 'memory-topic' && x.exists !== false)) {
    const t = readText(r.path) || '', f = frontOf(t);
    if (f.meta.type === 'feedback') out.push({ id: path.basename(r.path), text: t.split(/\r?\n/).slice(f.end).join(' ').slice(0, 600), date: f.meta.modified || null, path: fwd(r.path), row: r.id });
  }
  return out;
}
// the mechanism, in REPORT 3.6's order (a Norn gate first: it binds every executor; a deny rule for a command; else a test)
const COMMIT_RE = /\b(?:commit|trailer|attribution|co-authored|push|force-push)\b/i;
function draft(text, root) {
  if (COMMIT_RE.test(text)) return { mech: 'a Norn merge gate', patch: [`# merge gate step (the check-in's merge brief, before the merge commit): fail on the corrected commit text`,
    `git -C "${root || '<repo>'}" log --format=%B "$BASE..$HEAD" | grep -qiE 'co-authored-by|generated with' && { echo "merge gate: attribution trailer in a commit"; exit 1; } || true`].join('\n') };
  const cmd = text.match(/`((?:uv|cargo|git|npm|pip|python|sleep|rm|norn)\b[^`]{0,40})`/i)?.[1];
  if (cmd) return { mech: 'a Claude deny rule', patch: JSON.stringify({ permissions: { deny: [`Bash(${cmd.trim()}:*)`] } }, null, 1) + '\n(.claude/settings.json of the repo; Claude only - other executors need a gate)' };
  return { mech: 'a repo test', patch: [`test('rule: ${clean(text).slice(0, 80).replace(/'/g, "\\'")}', () => {`, `  // assert the corrected behaviour on the real code path (the brief names the file + the red case)`, '});'].join('\n') };
}

/** one repeat cluster -> its card; marks the rule line it names (repeats, state, cluster). A believed match with a rule line = written,
 * and still broken; a cluster of near copies of one directive is that directive written again: its card asks to fold them, not for a rule */
function repeatCard(c, rules, rc, p, items) {
  let best = null;
  rules.forEach((r, i) => { if (r.home.kind === 'directive') return; const s = jac(c.terms, rc[i]); if (s.n >= 3 && (!best || s.j > best.j)) best = { r, ...s }; });
  const fold = sameDirective(c.members), r = !fold && best?.j >= RULE_MATCH_J ? best.r : null, n = c.members.length, ids = c.members.map(m => m.id);
  if (r) { r.repeats = Math.max(r.repeats, n); if (r.state === 'prose') r.state = 'repeated'; }
  const text = [r?.text, ...c.members.map(m => m.text)].filter(Boolean).join(' '), d = draft(text, p.root), said = `said ${n} times (${ids.slice(0, 6).join(', ')}${n > 6 ? ', ...' : ''})`;
  const olds = fold && c.members.filter(m => m !== fold);
  const a = advisory({ phase: 'P3', check: '3.6', key: 'rule-repeated', severity: r ? 'medium' : 'low', surface: 'repeated correction', subject: [...ids].sort()[0],
    places: [...(r ? [placeOf(r.home.path, r.home.line, null, 'rule')] : []), ...c.members.map(m => (m.path ? placeOf(m.path, null, null, 'correction') : { record: m.id, note: 'correction' }))],
    why: fold ? `the same directive ${said}: each older one restates ${fold.id}. Fold them into ${fold.id} (supersede the older by it)?`
      : `${said}; ${r ? `it is line ${r.home.line ?? '-'} of ${path.posix.basename(r.home.path)}, and still broken` : 'no rule line says it yet'}. Make it ${d.mech}?`,
    source: 'REPORT meta-practice s.3.6', items: c.members.map(m => ({ text: `${m.id}: ${clean(m.text).slice(0, 160)}` })),
    fix: fold ? { tier: 'card', action: `approve = a directive asks the check-in to supersede the older by ${fold.id}; one directive stays`, patch: olds.map(m => `norn rec supersede ${m.id} --by ${fold.id} --why "restated"`).join('\n'), kind: 'call', ways: [`Fold into ${fold.id}`, 'Keep them apart'] }
      : { tier: 'card', action: `approve = a directive asks the check-in for a task brief that adds ${d.mech}; Norn installs nothing`, patch: d.patch, kind: 'call', ways: ['Make it enforced', 'Leave it as prose'] } });
  if (fold) a.fold = fold.id;
  if (best) a.match = { rule: best.r.id, n: best.n, j: +best.j.toFixed(3) };   // the best rule line, named in the card only at >= RULE_MATCH_J
  if (r) { r.cluster = a.id; a.rule = r.id; }
  a.approve = approvalText(a); a.asked = askedBy(a, items);
  return a;
}

/** was this absolute path ever tracked in its git repo (any branch)? -> bool; asked from its nearest existing folder, cached. --full-history:
 * the default history simplification drops a merged-in side (a subtree import) where the file lived (git-log "History Simplification") */
const trackedSeen = new Map();
export function onceTracked(abs) {
  const f = fwd(abs);
  if (trackedSeen.has(f)) return trackedSeen.get(f);
  let d = path.dirname(f);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  const r = spawnSync('git', ['-C', d, 'log', '--all', '--full-history', '-1', '--format=%H', '--', f], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  const yes = r.status === 0 && !!r.stdout.trim();
  trackedSeen.set(f, yes);
  return yes;
}

// ---------- the register (H1) ----------
/** a row's guarantor -> { on, ids: [{ id, on, gone, mode?, level? }], path } read from each guarantor's own switch: a slop rule enabled and not
 * shadow, a built-in hook rule (scope.mjs HOOK_RULES) on by its policy, a project hook rule (PH-, scope.mjs hookRules) by its mode (watch =
 * off; a path or content one also needs the scope guard on: only then does the hook see Edit / Write), a test or CI file tracked in the
 * repo. No guarantor or no ids: off. A hook rule file that does not load: off, not gone (the scope hook refuses naming it) */
function guarantorOf(g, { p, files, slop }) {
  if (!g?.ids.length) return { on: false, ids: [], path: null };
  const tracked = new Set(files);
  let own = null;
  // a rule file that does not load: its rules read off, not gone (the scope hook refuses naming the file; the ledger still shows)
  const ph = () => { if (!own) { try { own = new Map(hookRules(p.project_dir).map(r => [r.id, r])); } catch { own = 'bad'; /* see above: off, not gone */ } } return own; };
  const ids = g.ids.map(id => {
    if (g.kind === 'slop') { const r = slop.on.get(id), ks = r ? kindLevels(r) : []; return { id, on: !!r && !r.shadow, gone: !r && !slop.known.has(id), ...(r?.shadow ? { mode: 'watch' } : {}), ...(r && !ks.some(k => k.level === 'BLOCK' && !k.shadow) ? { level: ks[0].level } : {}), ...(r && watchedIn(r) ? { watch_in: watchedIn(r) } : {}) }; }   // a shadow rule reports, never holds: watch; one with no finding at BLOCK holds nothing either: its level
    if (g.kind === 'hook' && /^PH-/.test(id)) {
      const m = ph(), r = m === 'bad' ? null : m.get(id);
      return r ? { id, on: r.mode === 'on' && (r.on === 'command' || scopeOnFor(p.policy, p)), gone: false, mode: r.mode } : { id, on: false, gone: m !== 'bad' };
    }
    if (g.kind === 'hook') { const h = HOOK_RULES[id]; return { id, on: !!h && h.on(p.policy, p), gone: !h }; }
    return { id, on: tracked.has(id), gone: !tracked.has(id) };
  });
  const f = g.kind === 'test' || g.kind === 'ci' ? g.ids.find(x => tracked.has(x)) : null;
  return { on: ids.some(x => x.on), ids, path: f && p.root ? fwd(path.join(p.root, f)) : null };
}
// doc-findings-view H4b (PLAN-HOMES s.4 "The switch"): a hook guarantor's states. A PH- rule switches on <-> watch (off is watch: it keeps
// recording what it would have stopped), a built-in id on <-> off by its policy switch (scope.mjs HOOK_RULES[id].policy). The decision
// it takes is records.mjs's (data.guarantor: only the owner switches one off, DEC-b-228)
/** the switch of one hook guarantor, read now and written by no one here -> { id, from, to, file + text (a PH- rule: its file with the new
 *  mode) | key + value (a built-in: the Settings change) }. Throws, naming the id: no such guarantor, no switch of its own, a state it does
 *  not take, a rule file that does not load; err.stale: o.from (the state the page showed) is not the state now, or it is in `to` already.
 *  The caller writes the decision first, then the one file */
const stale = (id, now, from, to) => { if (from !== undefined && from !== now) throw Object.assign(new Error(`${id} is ${now} now, not ${from}: reload the Guarantors view`), { stale: true }); if (now === to) throw Object.assign(new Error(`${id} is ${to} already`), { stale: true }); };
export function guarantorSwitch(p, id, to, { from, was, level, exclude } = {}) {
  if (/^PH-[\w-]+$/.test(id)) {
    const f = path.join(hookRulesDir(p.project_dir), `${id}.json`), t = readText(f);
    if (t === null) throw new Error(`no hook guarantor ${id}: no rule file ${fwd(f)}`);
    let j; try { j = JSON.parse(t); compileHookRule(j, id); } catch (e) { throw new Error(`${id}: ${fwd(f)} does not load (${e.message}): fix the file before switching it`, { cause: e }); }
    if (to !== 'on' && to !== 'watch') throw new Error(`${id} is a project hook rule: it switches on or watch (off is watch: it keeps recording what it would have stopped)`);
    stale(id, j.mode, from, to);
    return { id, from: j.mode, to, file: f, text: JSON.stringify({ ...j, mode: to }, null, 2) + '\n' };
  }
  const h = Object.hasOwn(HOOK_RULES, id) ? HOOK_RULES[id] : null;
  if (!h && !/^H-/.test(id)) return slopSwitch(p, id, to, { from, was, level, exclude });
  if (!h) throw new Error(`no hook guarantor ${id}: a built-in id of scope.mjs HOOK_RULES or a project rule file PH-<name>.json`);
  if (!h.policy) throw new Error(`${id} has no switch of its own: ${id === 'H-tests-direct' ? 'it reads every policy.tests row (Settings)' : 'it is always on (the guard fails closed without it)'}`);
  if (to !== 'on' && to !== 'off') throw new Error(`${id} is a built-in hook rule: it switches on or off (its policy ${h.policy.key})`);
  const now = h.on(p.policy, p) ? 'on' : 'off';
  stale(id, now, from, to);
  return { id, from: now, to, key: h.policy.key, value: h.policy[to] };
}
// slop-rules-ui S2 (RM-39): a slop rule on the same switch - on / watch (shadow) / off, a level, its exclude - written by check.mjs
// overridePlan, the one writer of overrides.json. o.from / o.was: the state and level the page showed (stale = 409). The decision it takes
// is records.mjs's data.slop_rule (only the owner or the controller loosens one); { slop } holds it, the caller writes it first, then
// file and (S4) copy, the project's published slop-rules.json
function slopSwitch(p, id, to, { from, was, level, exclude }) {
  const s = overridePlan(p.project_dir, id, { state: to, ...(level !== undefined ? { level } : {}), ...(exclude !== undefined ? { params: { exclude } } : {}) }, { seen: { ...(from !== undefined ? { state: from } : {}), ...(was !== undefined ? { level: was } : {}) } });
  if (s.same) throw Object.assign(new Error(`${id} is ${s.now} already`), { stale: true });
  return { id, from: s.from.state, to: s.to.state, file: s.file, text: s.after, copy: s.copy?.changed ? s.copy : null, choice: `${s.was} -> ${s.now}`, slop: { id, from: s.from, to: s.to, before: s.before, after: s.after } };
}
/** the slop rules of a project: on (enabled, by id) and known (every id, a disabled one too) */
function slopRules(projectDir) {
  const on = new Map(effectiveRules({ projectDir }).map(r => [r.id, r])), known = new Set([...loadRules().map(r => r.id), ...on.keys()]);
  const own = projectDir ? path.join(projectDir, 'rules', 'slop') : null;
  try { for (const f of own ? fs.readdirSync(own) : []) if (/^P-.*\.json$/.test(f)) known.add(f.slice(0, -5)); } catch { /* no rules folder: the built-ins only */ }
  return { on, known };
}
/**
 * the register of a project over the working tree -> null (none) | { error } (it does not load: the old form names its migration) |
 * { reg, rows: [{ w, abs, s (its sentence) | null, moved }], texts: { source: { abs, text } }, regFile, regLine(id) }. A row whose
 * quote moved to another source is placed there (norn register follow writes it); a rotten row has s null.
 */
function registerScan(p, files) {
  if (!p.project_dir) return null;
  let reg;
  try { reg = loadRegister(p.project_dir); } catch (e) { return { error: String(e.message).split('\n')[0].slice(0, 240) }; }
  if (!reg) return null;
  const fl = sourceFiles(reg, { repo: files, project: filesUnder(p.project_dir) }), texts = {};
  for (const f of fl.repo) texts[f] = { abs: fwd(path.join(p.root, f)), text: readText(path.join(p.root, f)) };
  for (const f of fl.project) if (!texts[f]) texts[f] = { abs: fwd(path.join(p.project_dir, f)), text: readText(path.join(p.project_dir, f)) };
  const plain = Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.text])), to = new Map(follow(reg, plain).map(m => [m.id, m.to]));
  const rows = reg.rows.map(w => { const src = to.get(w.id) || w.source, x = texts[src]; return { w, src, abs: x?.abs ?? fwd(path.join(p.root || '', w.source)), s: rowLine(w, x?.text), moved: to.has(w.id) }; });
  const regFile = fwd(registerFile(p.project_dir)), raw = (readText(regFile) || '').split(/\r?\n/);
  return { reg, rows, texts, regFile, regLine: id => { const i = raw.findIndex(l => l.includes(`"${id}"`)); return i < 0 ? null : i + 1; } };
}
/** a ledger line a register row covers -> that row entry | null: a sentence of the line the row's quote covers, in the row's file */
const rowFor = (R, l) => R?.rows?.find(x => x.s && lc(x.abs) === lc(l.path) && sentences(l.raw).some(s => covers(x.w.text, s.text))) || null;
const proseFor = (R, l) => !!R?.reg && Object.entries(R.reg.prose).some(([src, qs]) => R.texts[src] && lc(R.texts[src].abs) === lc(l.path) && sentences(l.raw).some(s => qs.some(q => covers(q, s.text))));

// ---------- the ledger ----------
/**
 * rows (instructions discover, with ids) -> { rules, counts, advisories, cards, folders (H5: { F: files tracked under F }) }. o: { project, budget (the machine's), items, hints (lint: missing-path /
 * unknown-command), home, files (git ls-files of the repo, relative), remember (store the ids for "retired"), now, tracked (a path ->
 * was it ever in git history; default onceTracked), loose (instrchecks.mjs looseIn: a file its git does not hold) }. Its bound (not in the stored view): boundLines
 */
export function ruleLedger(rows, { project: p = {}, budget = {}, items = {}, hints = [], home = '', files = [], remember = false, now = Date.now(), tracked = onceTracked, loose = looseIn(p) } = {}) {
  const E = enforcers(p, { home, files }), iso = new Date(now).toISOString(), R = registerScan(p, files);
  const lines = ruleLines(rows, items).filter(l => rowFor(R, l) || !proseFor(R, l));
  const rules = [], adv = [], taken = new Set();
  let slop = null;
  const gOf = w => guarantorOf(w.guarantor, { p, files, slop: w.guarantor?.kind === 'slop' ? (slop ??= slopRules(p.project_dir)) : null });
  const insRow = abs => rows.find(r => lc(r.path) === lc(abs))?.id ?? null;
  const regRule = (x, g, found) => ({ register: { class: x.w.class, guarantor: x.w.guarantor ?? null, how: x.w.how ?? null, on: g.on, ids: g.ids }, ...(found && found.kind !== 'prose' ? { found } : {}) });
  const gEnf = (x, g) => ({ kind: x.w.guarantor?.kind ?? 'prose', target: x.w.guarantor?.ids.join(', ') || null, path: g.path, guarantor: true });
  const gens = generatedLines(merged(budget, p.policy), executorExtra(p));   // as a Save of Settings writes them
  const order = l => (loose(l.path) ? LOOSE_RANK : rank(l));
  for (const ix of groups(lines)) {
    const all = ix.map(i => lines[i]).sort((a, b) => order(a) - order(b) || a.path.length - b.path.length || (a.line ?? 0) - (b.line ?? 0));
    // a group a register row covers is that row's rule (its id, its home first, its guarantor); else an unregistered rule (R-<hash>)
    const x = R?.rows ? all.map(l => rowFor(R, l)).find(r => r && !taken.has(r.w.id)) : null;
    if (x) { taken.add(x.w.id); const i = all.findIndex(l => rowFor(R, l) === x); all.unshift(...all.splice(i, 1)); }
    // a line that only points to where another one says the rule is no place of it, and no home (a register row's own line stays its home)
    const says = all.filter((l, i) => (x && !i) || !all.some(o => o !== l && pointsTo(l.text, o.path))), ls = says.length ? says : all;
    const home0 = ls[0], found = enforcementOf(ls, E, p, gens), g = x ? gOf(x.w) : null, { e, fired } = x ? { e: gEnf(x, g), fired: null } : found;
    const homes = [...new Map(ls.map(l => [lc(l.path), l])).values()].map(l => ({ path: l.path, line: l.line, row: l.row, kind: l.kind }));
    // a policy-marked placeholder line ({{policy}}) shows the line the policy generates
    const id = x ? x.w.id : 'R-' + sha(words(home0.text).join(' ')).slice(0, 8), shown = e.policy && !/[a-z]{3}/i.test(home0.text.replace(/\{\{[^}]*\}\}/g, '')) ? gens[e.policy] : home0.text;
    rules.push({ id, text: shown.length > 300 ? shown.slice(0, 297) + '...' : shown, home: homes[0], homes, enforcement: e, fired, repeats: 0, cluster: null,
      state: (x ? g.on : e.kind !== 'prose') ? 'enforced' : 'prose', ...(x ? regRule(x, g, found.e) : R?.reg ? { unregistered: true } : {}) });
    if (x && !x.w.guarantor?.ids.length && found.e.kind !== 'prose') adv.push(advisory({ phase: 'P3', check: 'H1', key: 'guarantor-found', severity: 'low', surface: 'register row', subject: x.w.id,
      places: [placeOf(home0.path, home0.line, null, 'rule'), placeOf(R.regFile, R.regLine(x.w.id), null, 'row')],
      why: `${x.w.id} names no guarantor, but the scan finds ${found.e.kind} ${found.e.target || ''}: "${home0.text.slice(0, 100)}"`.replace(/ +:/, ':'), source: REG_SOURCE,
      fix: { tier: 'card', action: `name it as the row's guarantor in register.json, or say in the row's how why it is not one`, kind: 'call', ways: ['Name it the guarantor', 'Not a guarantor'] } }));
    const name = f => (f.startsWith('records:') ? f.slice(8) : path.posix.basename(f));
    // a line marked with a key the policy writes no line for (its settings are gone, or the key is mistyped): one to take out, so no home is picked for it
    const dead = ls.filter(l => { const k = policyMark(l.raw); return k && !Object.hasOwn(gens, k); });
    if (dead.length) adv.push(advisory({ phase: 'P3', check: '5.0-3', key: 'rule-drift-marker', severity: 'medium', surface: 'policy line', subject: id, places: dead.map(l => placeOf(l.path, l.line)),
      why: `marked policy:${policyMark(dead[0].raw)}, but the policy writes no such line, so no Save updates it: "${dead[0].text.slice(0, 120)}"`.slice(0, 300), source: SOURCE + ', hole 3; policy.mjs generatedLines',
      fix: { tier: 'card', action: 'delete the line, or keep it as a line by hand without the marker', kind: 'call', ways: ['Delete the line', 'Keep it without the marker'] } }));
    // the finding names every line of the rule, home first: two copies in one file are two places (homes folds them per file, the finding does not)
    if (homes.length > 1 && !e.policy && !dead.length) adv.push(advisory({ phase: 'P3', check: '5.0-5', key: 'rule-several-homes', severity: 'medium', surface: 'rule', subject: id,
      places: ls.map((l, i) => placeOf(l.path, l.line, null, i ? 'copy' : 'home')),
      why: `the same rule in ${ls.length} places, home ${name(home0.path)}:${home0.line ?? '-'}: "${home0.text.slice(0, 120)}"`, source: SOURCE + ', hole 5', fix: { tier: 'card', action: `${loose(homes[0].path) ? `git does not hold ${name(homes[0].path)}: put the rule in a file that it holds` : `keep it in ${name(homes[0].path)}`}; replace each copy by a one-line pointer`, kind: 'drafts' } }));
    for (const l of ls) {
      if (e.kind === 'prose' && !e.guarantor && CLAIM_RE.test(l.raw) && l.line) adv.push(advisory({ phase: 'P3', check: '5.0-3', key: 'rule-drift-claim', severity: 'medium', surface: 'rule', places: [placeOf(l.path, l.line)],
        why: `says it is enforced, but no register row names by what, and the scan found no hook, deny rule, test or gate for it: "${l.text.slice(0, 120)}"`, source: SOURCE + ', hole 3', fix: { tier: 'card', action: 'name what enforces it (a register row, or the check in the line), or drop the claim', kind: 'call', ways: ['Name what enforces it', 'Drop the claim'] } }));
      const k = policyMark(l.raw);
      // the context lines alone: the checkin and executors lines also follow the machine's budget and accounts, so one that differs contradicts no policy
      if (k?.startsWith('context.') && gens[k] && clean(l.raw) !== clean(gens[k])) adv.push(advisory({ phase: 'P3', check: '5.0-3', key: 'rule-drift-policy', severity: 'medium', surface: 'policy line', places: [placeOf(l.path, l.line)],
        why: `the line says "${clean(l.raw).slice(0, 110)}" but the policy ${k} says otherwise`, source: SOURCE + ', hole 3; policy.mjs generatedLines', fix: { tier: 'card', action: 'Save the policy in Settings (it rewrites every marked line)', patch: `${gens[k]} <!-- policy:${k} -->`, kind: 'ready' } }));
    }
  }
  // H1: the rows no must / never line holds (a row is a rule all the same), then the register's drift
  if (R?.error) adv.push(advisory({ phase: 'P3', check: 'H1', key: 'register-unreadable', severity: 'medium', surface: 'register', places: [placeOf(fwd(registerFile(p.project_dir)))],
    why: R.error, source: REG_SOURCE, fix: { tier: 'card', action: /norn migrate --register/.test(R.error) ? 'run norn migrate --register --project <name>' : 'fix register.json', kind: 'drafts' } }));
  for (const x of (R?.rows || []).filter(r => !taken.has(r.w.id))) {
    const g = gOf(x.w), home = { path: x.abs, line: x.s?.line ?? null, row: insRow(x.abs), kind: 'register' }, t = x.s?.text || x.w.text;
    rules.push({ id: x.w.id, text: t.length > 300 ? t.slice(0, 297) + '...' : t, home, homes: [home], enforcement: gEnf(x, g), fired: null, repeats: 0, cluster: null, state: g.on ? 'enforced' : 'prose', ...regRule(x, g, null) });
  }
  for (const x of R?.rows || []) {
    for (const i of gOf(x.w).ids.filter(i => i.gone)) adv.push(advisory({ phase: 'P3', check: 'H1', key: 'guarantor-gone', severity: 'medium', surface: 'register row', subject: `${x.w.id} ${i.id}`,
      places: [placeOf(R.regFile, R.regLine(x.w.id), null, 'row'), ...(x.s ? [placeOf(x.abs, x.s.line, null, 'rule')] : [])],
      why: `${x.w.id} names its ${x.w.guarantor.kind} guarantor ${i.id}, which resolves to nothing`, source: REG_SOURCE,
      fix: { tier: 'card', action: `point the row at the ${x.w.guarantor.kind} check that stops it now, or drop the id`, kind: 'call', ways: ['Point it at the new check', 'Drop the id'] } }));
    if (x.s) continue;
    const d = draftQuote(x.w.text, R.texts[x.w.source]?.text);
    adv.push(advisory({ phase: 'P3', check: 'H1', key: 'row-rotten', severity: 'medium', surface: 'register row', subject: x.w.id,
      places: [placeOf(R.regFile, R.regLine(x.w.id), null, 'row'), ...(d ? [placeOf(x.abs, d.line, null, 'edited')] : [])],
      why: `${x.w.id}: its quote is no longer in ${x.w.source}${d ? ` (edited? line ${d.line})` : ''}: "${x.w.text.slice(0, 120)}"`, source: REG_SOURCE,
      fix: d ? { tier: 'tap', action: `quote the edited sentence in ${x.w.id}`, patch: JSON.stringify({ id: x.w.id, text: d.text }), kind: 'ready' }
        : { tier: 'card', action: 'quote the rule where it is now, or drop the row', kind: 'call', ways: ['Quote it again', 'Drop the row'] } }));
  }
  for (const [src, { abs, text }] of Object.entries(R?.texts || {})) for (const s of text == null ? [] : uncovered(R.reg, src, text))
    if (!R.rows.some(x => x.moved && x.src === src && covers(x.w.text, s.text))) adv.push(advisory({ phase: 'P3', check: 'H1', key: 'rule-unregistered', severity: 'low', surface: 'rule', subject: `${src} ${s.text.slice(0, 200)}`,
      places: [placeOf(abs, s.line)], why: `a sentence of ${src} no register row covers: "${s.text.slice(0, 160)}"`, source: REG_SOURCE,
      fix: { tier: 'card', action: 'add a row (its class and guarantor), or quote it in the prose list if it states no rule', kind: 'call', ways: ['Add a row', 'It is prose'] } }));
  // H5: the breaks join, a hard stop's mark (the heading above its home line), the folders the rules' paths share
  joinBreaks(rules, { refusals: p.state ? refusals(p.state) : [], checks: p.state ? breakChecks(p.state) : [], now }).forEach((r, i) => { rules[i] = r; });
  const heads = new Map(), headOf = h => { const k = lc(h.path); if (!heads.has(k)) heads.set(k, (readText(h.path) ?? '').split(/\r?\n/)); return heads.get(k).slice(0, h.line).reverse().find(l => /^#{1,6}\s/.test(l)) ?? ''; };
  for (const r of rules) if (r.home?.line && !String(r.home.path).startsWith('records:') && HARD_RE.test(headOf(r.home))) r.hard = true;
  const folders = {};
  for (const r of rules) { const n = namedOf(r.text), f = n.paths.length && !n.commands.length ? folderOf(n.paths) : ''; if (f && !(f in folders)) folders[f] = files.filter(x => lc(x).startsWith(lc(f) + '/')).length; }
  // hole 4: a rule line pointing at a path / command that is gone (the lint's hints, on rule lines only). "Gone" = git history says the
  // path was tracked once and is deleted now; a path git never had (a runtime flag file, a typo) is its own, lower kind.
  const at = new Map(lines.filter(l => l.line).map(l => [`${lc(l.path)}:${l.line}`, l]));
  for (const h of hints.filter(x => ['missing-path', 'unknown-command'].includes(x.kind))) {
    const l = at.get(`${lc(h.places[0].file)}:${h.places[0].line}`);
    if (l && h.kind === 'missing-path' && !(h.cands || []).some(tracked)) adv.push(advisory({ phase: 'P3', check: '5.0-4', key: 'rule-path-unknown', severity: 'low', surface: 'rule', places: [placeOf(l.path, l.line)], subject: h.text,
      why: `a rule names a path git never had (a runtime file or a typo): ${h.text}`, source: SOURCE + ', hole 4', fix: { tier: 'card', action: 'fix the typo; a file made only at run time is fine - say so in the line', kind: 'drafts' } }));
    else if (l) adv.push(advisory({ phase: 'P3', check: '5.0-4', key: 'rule-drift-path', severity: 'medium', surface: 'rule', places: [placeOf(l.path, l.line)], subject: h.text,
      why: `a rule points at code that is gone: ${h.text}`, source: SOURCE + ', hole 4', fix: { tier: 'card', action: 'point the rule at the code that replaced it, or retire the rule', kind: 'call', ways: ['Point it at the new code', 'Retire the rule'] } }));
  }
  // hole 2: a hook / deny rule / git hook no rule line explains
  const all = lines.map(l => l.raw.toLowerCase()).join('\n');
  for (const x of [...E.deny, ...E.githooks, ...E.hooks]) {
    const used = rules.some(r => r.enforcement.target === x.name && r.enforcement.path === x.path) || (x.kind !== 'deny' && all.includes(x.match));
    if (!used) adv.push(advisory({ phase: 'P3', check: '5.0-2', key: 'enforcement-unexplained', severity: 'low', surface: x.kind, places: x.path ? [placeOf(x.path)] : [], subject: x.name,
      why: `${x.kind === 'hook' ? x.name : x.name} has no rule line that says why`, source: SOURCE + ', hole 2', fix: { tier: 'card', action: 'add the rule it enforces (one line, its home file), or remove it', kind: 'call', ways: ['Write the rule line', 'Remove it'] } }));
  }
  // hole 6: repeated corrections -> one card per cluster, ranked
  const rc = rules.map(r => content(r.text));
  const cards = repeats(corrections(items, rows, now)).map(c => repeatCard(c, rules, rc, p, items));
  // retired: in the last remembered scan, gone now (<state>/instructions/rules.json, a cache)
  const file = p.state ? path.join(p.state, 'instructions', 'rules.json') : null, last = file ? readJson(file) : null;
  // an unregistered rule's id is R-<hash> and becomes its row's id once a register row covers it (both live forms): a rule of the
  // last scan whose text still stands was registered since, not retired. rules.json is a cache this scan rewrites
  const ids = new Set(rules.map(r => r.id)), texts = new Set(rules.map(r => r.text)), retired = { ...(last?.retired || {}) };
  for (const [id, r] of Object.entries(last?.rules || {})) if (!ids.has(id) && !texts.has(r.text) && !retired[id]) retired[id] = { ...r, retired_at: iso };
  for (const id of ids) delete retired[id];
  for (const [id, r] of Object.entries(retired)) rules.push({ id, text: r.text, home: r.home, homes: [r.home], enforcement: r.enforcement || { kind: 'prose', target: null, path: null }, fired: null, repeats: 0, cluster: null, state: 'retired', retired_at: r.retired_at });
  if (remember && file) {
    const keep = Object.fromEntries(rules.filter(r => r.state !== 'retired').map(r => [r.id, { text: r.text, home: r.home, enforcement: r.enforcement, first_seen: last?.rules?.[r.id]?.first_seen || iso }]));
    try { atomicWrite(file, JSON.stringify({ at: iso, rules: keep, retired, cards }), { dir: true }); } catch { /* a read-only state: the ledger still shows, retired waits for a writable scan */ }
  }
  const counts = Object.fromEntries(STATES.map(s => [s, rules.filter(r => r.state === s).length]));
  return Object.defineProperty({ rules, counts, advisories: adv, cards, folders }, 'bound', { value: boundLines(lines, (R?.rows || []).filter(x => x.s && gOf(x.w).on).map(x => x.w.text)), enumerable: false });
}
/** the lines ("<path>:<line>") whose every "never" sentence is one of quotes, the rules a register row binds to a check that is on, or the same rule in other words: check 19 asks for nothing there */
function boundLines(lines, quotes) {
  const same = (q, s) => { const own = runs(s); return covers(q, s) || [...runs(q)].some(k => own.has(k)) || alike(content(q), content(s)); }, ok = new Set(), open = new Set();
  for (const l of lines) for (const s of sentences(l.raw).filter(x => /\bnever\b/i.test(x.text))) (quotes.some(q => same(q, s.text)) ? ok : open).add(`${lc(l.path)}:${l.line}`);
  return new Set([...ok].filter(k => !open.has(k)));
}
/**
 * the directive that asked for a card (its approval) -> { id, state, at } or null. A card's id is a hash of its cluster's first
 * correction and rule line, so it moves when the cluster grows or the line moves; the approval still counts when the directive records
 * the card (data.card), cites its id, or is an "Enforce / Fold (advisory A-...)" approval naming the same corrections (more than half of the
 * ids it lists are in the card, at least 2). Newest first, an active directive before any other.
 */
export function askedBy(card, items = {}) {
  const mine = new Set((card.items || []).map(x => String(x.text).match(LEAD_ID)?.[1]).filter(Boolean));
  const hit = d => {
    const t = String(d.data?.text || '');
    if (d.data?.card === card.id || t.includes(card.id)) return true;
    const said = APPROVAL_RE.test(t) ? t.match(/said \d+ times \(([^)]*)\)/)?.[1] : null;
    const ids = said ? said.split(/,\s*/).filter(x => ONE_ID.test(x)) : [], n = ids.filter(x => mine.has(x)).length;
    return n >= 2 && n * 2 > ids.length;
  };
  const ds = Object.values(items).filter(i => i.kind === 'directive' && hit(i))
    .sort((a, b) => (b.state === 'active') - (a.state === 'active') || String(b.created).localeCompare(String(a.created)));
  return ds.length ? { id: ds[0].id, state: ds[0].state, at: ds[0].created ?? null } : null;
}
/** the approval cards of the last remembered scan, each with asked (askedBy); open = not asked yet */
export function enforceCards(state, items = {}) {
  return cardsOf(state ? readJson(rulesJson(state)) : null, items);
}
/** the open ones (the CLI's audit view) */
export const openCards = (state, items = {}) => enforceCards(state, items).filter(c => !c.asked);
const rulesJson = state => path.join(state, 'instructions', 'rules.json');
const cardsOf = (j, items) => (j?.cards || []).map(c => ({ ...c, asked: askedBy(c, items) }));
/** enforceCards on fs.promises (the dash Inbox) */
export async function enforceCardsAsync(state, items = {}) {
  const t = state ? await readTextA(rulesJson(state)) : null;
  return cardsOf(t === null ? null : JSON.parse(t), items);
}
/** the directive an approval writes: the check-in turns it into a task brief (Norn installs nothing itself) */
export const approvalText = c => (c.fold ? `Fold (advisory ${c.id}, the repeat detector): ${c.why} Draft: ${String(c.fix.patch).slice(0, 1500)} - run these supersedes; no brief needed.`
  : `Enforce (advisory ${c.id}, the repeat detector): ${c.why} Draft: ${String(c.fix?.patch || '').slice(0, 1500)} - write a task brief that adds it, red-first, and retire the prose line once it lands.`);
/** per row id: { total, prose, repeated, enforced } (the chips on the Instructions rows; a rule counts on every row it sits in) */
export function rowCounts(rules) {
  const m = new Map();
  for (const r of rules.filter(x => x.state !== 'retired')) for (const h of r.homes) if (h.row) {
    const c = m.get(h.row) || { total: 0, prose: 0, repeated: 0, enforced: 0 }; c.total++; c[r.state]++; m.set(h.row, c);
  }
  return m;
}
