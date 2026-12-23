// Deliverables (the Norn project's design/DELIVERABLES-SPEC.md): follow every lane's finished work to main and to an install.
// Records: kind `deliverable` (DLV-n) in deliverables.jsonl (records.mjs). State DONE -> MERGED -> INSTALLED is derived here (dlvMerged:
// the latched `merged` event, git, the content check) and from the newest install receipt (project.json `deliverables.receipts`).
// DLV-MERGED-TRUTH: the tick (latchMerged) asks GitHub about each recorded PR and latches a MERGED answer covering the DONE tip, so
// a rebased landing or a deleted branch never turns merged work back into DONE; what cannot be decided asks the owner for one ruling.
// A deliverable comes from a run's end (onRunDone: the run ended DONE with commits off main) or, for a lane committed by hand that no
// run delivered, from the merge step (handDeliverable, called by norn merge-land): work landed another way gets its record at the merge.
// work-order W7: land in order - a DONE tip is merged in memory against the DONE work of other lanes not merged (landCheck); a conflict
// makes the deliverable land after that work (an automatic after in its done record, liveAfters / afterHold: the merge queue skips it).
import fs from 'node:fs';
import path from 'node:path';
import { fold, readEvents, recordsFile, loadState, loadShared, record, RecordError, HELD_EXIT, withLock } from './records.mjs';
import { idNum } from './nid.mjs';
import { makeGit, isAncestor, refTip, branchWorktree } from './dlvgit.mjs';
import { pathKey } from './config.mjs';
import { atomicWrite } from './atomic.mjs';
import { autoMergeOn, POLICY_DEFAULTS } from './policy.mjs';
import { sameRepo, repoScanner, judge, mergeLatch, revertOf, stateWord, lastEv, fwd, doneTipOf, verdictOf, answerOf, mergeRounds, mergeNews, mergeWords, openedPrs, prWaits, rerunOf } from './dlvmerge.mjs';
import { memo } from './livestate.mjs';
import { whyNotMerged } from './dlvwhy.mjs';
import { loadMqWhy, loadFillWhy } from './mqwhy.mjs';
import { queueOf } from './queueorder.mjs';
import { prFile, readPrs, checksWord, fixFacts } from './prcache.mjs';
import { readJsonS } from './fsnap.mjs';
import { lines, scratchObjects } from './gitfacts.mjs';
import { testsFor, classify, IMPACT_FILE } from './testtimes.mjs';
import { LIVE, endAt } from './runchain.mjs';

export const DEFAULTS = { main: 'main', remote: 'origin', branches: ['feat/*', 'fix/*'], native: null, receipts: [],
  receipt_keys: ['main_merge', 'main_pins_changelog', 'source_head'], receipt_re: '\\bmain\\s+([0-9a-f]{7,40})\\b',
  target: 'install', ask_after_h: 24, park_days: 7, resolve_behind: 100 };
const DAY = 864e5;
// RM-b-69 S2: the hours a deliverable's PR may stay open before the owner is asked (project policy.pr.stuck_h, a Settings row); 0 = never
export const PR_STUCK_H = POLICY_DEFAULTS.pr.stuck_h;
export const prStuckH = pol => { const n = pol?.pr?.stuck_h; return typeof n === 'number' && n >= 0 ? n : PR_STUCK_H; };

// project.json `deliverables` over the defaults; repo defaults to the project root
export function deliverableConfig(project = {}) {
  const d = project.deliverables || {};
  const c = { ...DEFAULTS, ...d, repo: fwd(d.repo || project.root || '') };
  return { ...c, target: c.target === 'install' && !(c.receipts || []).length ? 'main' : c.target };   // no install receipts: nothing can ever read "installed", so main is the target
}

export const loadDeliverables = stateDir => {
  const items = fold(readEvents(recordsFile(stateDir, 'deliverable'))).items;
  return Object.fromEntries(Object.entries(items).filter(([, i]) => i.kind === 'deliverable'));
};
/** every round of a project's deliverables (dlvmerge.mjs mergeRounds): what norn runstats, norn cv, norn usage, the Dwarves and the Spend page count as merged. The same array until the log grows
 *  under the dashboard's store */
export const mergeRoundsOf = stateDir => memo(`rounds ${path.resolve(stateDir)}`, () => Object.values(loadDeliverables(stateDir)).flatMap(mergeRounds));
/** dlvmerge.mjs openedPrs of a project's deliverables, kept as mergeRoundsOf is */
export const openedBy = stateDir => memo(`opened ${path.resolve(stateDir)}`, () => openedPrs(Object.values(loadDeliverables(stateDir))));

// ---------- install receipts: the newest file matching the configured globs ----------
function expandGlob(pattern) {
  const parts = fwd(pattern).split('/');
  let bases = [parts[0] === '' ? '/' : parts[0] + (parts[0].endsWith(':') ? '/' : '')];
  for (const seg of parts.slice(1)) {
    const next = [];
    if (!/[*?]/.test(seg)) { for (const b of bases) next.push(path.join(b, seg)); }
    else {
      const re = new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
      for (const b of bases) { try { for (const n of fs.readdirSync(b)) if (re.test(n)) next.push(path.join(b, n)); } catch { /* missing dir */ } }
    }
    bases = next;
  }
  return bases.filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}
export function lastInstall(cfg) {
  const files = [...new Set((cfg.receipts || []).flatMap(expandGlob))].map(f => ({ f, t: fs.statSync(f).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!files.length) return null;
  const { f, t } = files[0];
  const text = fs.readFileSync(f, 'utf8').replace(/^﻿/, '');
  let commits = [];
  if (/\.json$/i.test(f)) {
    try {
      const j = JSON.parse(text);
      commits = cfg.receipt_keys.map(k => j[k]).filter(v => typeof v === 'string').map(v => v.match(/\b[0-9a-f]{7,40}\b/)?.[0]).filter(Boolean);
    } catch { commits = []; }
  } else {
    const m = text.match(new RegExp(cfg.receipt_re));
    if (m) commits = [m[1]];
  }
  return { file: fwd(f), mtime: new Date(t).toISOString(), commits };
}

// ---------- git cache (one file per state dir; rewritten only when it changed) ----------
const cacheFile = stateDir => path.join(stateDir, 'deliverables-cache.json');
function readCache(stateDir) {
  try { return JSON.parse(fs.readFileSync(cacheFile(stateDir), 'utf8')); } catch { return {}; }
}
function writeCache(stateDir, cache, before) {
  const s = JSON.stringify(cache);
  if (s !== before) try { atomicWrite(cacheFile(stateDir), s); } catch { /* the answers are asked again next time */ }
}



// lane-outputs item 6: every PR a deliverable had (fix rounds, ci-fix: several 'pr' events), newest first, with its state open | approved
// | merged | closed | ended and its merge date, from the tick's GitHub answers (latchMerged, deliverables-pr.json). No answer: a PR a
// `merged` event names, or the last PR of a landed deliverable (merged, or superseded: LANE-TRUTH, rm26's PR #28 read 'awaiting your
// approval' long after it merged) reads merged (no date); a PR with a later one of the same branch has ended, merged or closed (ten read "open"
// for good, 22 December); only the last one is open.
const prWord = c => c.state === 'MERGED' ? 'merged' : c.state === 'CLOSED' ? 'closed' : c.review === 'APPROVED' ? 'approved' : 'open';
function prsOf(it, merged, prs, tries) {
  const evs = it.history.filter(h => h.ev === 'pr' && h.data?.url).reverse(), named = new Set(it.history.filter(h => h.ev === 'merged').map(h => h.data?.url)), seen = new Set(), out = [];
  for (const [i, h] of evs.entries()) {
    const url = h.data.url;
    if (seen.has(url)) continue;
    seen.add(url);
    const c = prs[url];
    out.push({ url, number: h.data.number ?? null, run: h.data.run ?? null, opened: h.ts, state: c ? prWord(c) : named.has(url) || (merged && i === 0) ? 'merged' : i ? 'ended' : 'open', merged_at: c?.merged_at ?? null, closed_at: c?.closed_at ?? null, ...autoOf(c, tries[url]) });
  }
  return out;
}
// pr-ask S4 (DEC-a-706): GitHub auto-merge of a PR - draft (GitHub's answer), auto (on: GitHub's answer, or Norn's later ask that GitHub
// took), refused (Norn's last ask, in GitHub's words, unless GitHub says it is on). c = the cached answer, t = Norn's last ask (AUTO_FILE).
// look-pr S4: held (a try Norn wrote held: the controller's or the look verdict holds it, mergeland.mjs holdAutoMerge) is no refusal -
// GitHub was never asked: held = the hold's why, refused null. wait: what Norn itself waits for before it asks. Both are of the head they were
// asked for, and of the checks they were asked over: a fix run's push, or a failed check run again (rerunOf), leaves its "concluded FAILURE" behind before the tick asks again
const autoOf = (c, t) => { const fresh = !!t && !(Date.parse(c?.at) >= Date.parse(t.at)), auto = fresh ? !!t.on : !!c?.auto, off = !auto && !!t && !t.on, here = off && !t.held && !(t.head && c?.head && t.head !== c.head) && !rerunOf(c, t);
  return { draft: !!c?.draft, auto, held: off && t.held ? t.why : null, refused: (here && t.why) || null, wait: (here && t.wait) || null }; };
// a PR that ended before t: GitHub's merged / closed answer (deliverables-pr.json), or the `merged` event the tick latched for it
const prEnded = (it, url, prs, t) => { const c = prs[url], end = c?.state === 'MERGED' ? c.merged_at : c?.state === 'CLOSED' ? c.closed_at : null;
  return Date.parse(end) < t || it.history.some(h => h.ev === 'merged' && h.data?.url === url && Date.parse(h.data.merged_at || h.ts) < t); };
const doneUtcOf = it => { const e = lastEv(it, ['done']); return e?.data?.done_utc || e?.ts || it.data.done_utc || it.created; };
// the PR a deliverable's row answers for: its last PR, unless it merged or closed before the last DONE (land-reuse, DEC-b-56: an earlier
// round's, ci-fix - in prs, not the row's pr, so the queue lands the new round and why_not claims no open PR); its state from the
// tick's GitHub answer (RM-b-69 S2; no answer yet: open) -> { pr, c: that answer | undefined } | null
function lastPr(it, prs, tries) {
  const e = lastEv(it, ['pr']), url = e?.data?.url;
  if (!url || prEnded(it, url, prs, Date.parse(doneUtcOf(it)))) return null;
  const c = prs[url];
  // A merged PR that did not deliver this DONE belongs in history only. It must not stand in the way of the next PR.
  if (c?.state === 'MERGED' && mergeLatch(it)?.merged?.data?.url !== url) return null;
  return { pr: { url, number: e.data.number ?? null, state: c ? prWord(c) : 'open', since: e.ts, checks: c?.checks ?? null, at: c?.at ?? null, ...autoOf(c, tries[url]) }, c };
}
/** lane-state S6: GitHub's answer for each deliverable's PR from the state dir's files alone (deliverables-pr.json, the auto-merge asks;
 *  no git, no gh) - what every lane reader hands laneState, the dashboard's worldOf as much as STATUS.md -> { <dlv id>: { number,
 *  state open | approved | merged | closed, auto, draft, held, refused, wait (autoOf), checks (prcache.mjs checksWord), at: when GitHub gave that answer } }. A PR GitHub has not answered for has
 *  no row: the lane line says "not read", never the rows' 'open' guess. One rule with deliverablesView's pr (lastPr).
 *  late: { <url>: merge time } - the PRs GitHub merged that no `merged` event names. The latch is for the newest DONE alone (latchMerged), so a PR that merged once the next stage had
 *  ended has none: PR #977's run read "PR #978: checks running" for 49 min after its own merge (17 December) */
export function prRows(stateDir, items = loadDeliverables(stateDir)) {
  const prs = readPrs(stateDir), tries = readAutoTries(stateDir), out = {};
  for (const it of Object.values(items)) {
    const l = lastPr(it, prs, tries), of = ev => it.history.filter(h => h.ev === ev).map(h => h.data?.url), named = of('merged'), late = of('pr').filter(u => prs[u]?.state === 'MERGED' && !named.includes(u));
    if (l?.c) { const { url, since, ...pr } = l.pr; out[it.id] = pr; }
    if (late.length) (out[it.id] ??= {}).late = Object.fromEntries(late.map(u => [u, prs[u].merged_at]));
  }
  return out;
}

/**
 * One row per deliverable. opts: { stateDir, project, now (ms), git (makeGit()), questions (records items, default loaded) }
 * Row: id, record_state open|parked, state done|merged|installed|unknown (cannot tell), state_word, subject (the tip's), merged_how pr|git|equivalent|ruling,
 * merge_commit, merged_at, merge_pr, merge_latched, unknown_why, ruling (the open Q-n asking the owner), target, at_target, repo, branch, lane, run, delivers, tip,
 * done_utc, days, behind, ahead, native, native_files, done_tip, verdict (dlvmerge.mjs verdictOf: current accept or outstanding refusal) | null, park {why, days, expired} | null, superseded {by, why, at} / dropped {why, by, at} (terminal), asked (Q-n since the last park / unpark / pr) | null,
 * due (no held PR: DONE past ask_after_h; a held PR: closed without a merge, or stuck),
 * why_not (OVERVIEW-TRUTH 2, dlvwhy.mjs whyNotMerged: a DONE row's reason it is not merged, { kind, text, warn, run?, url? }) | null,
 * pr (the last PR not ended before the last DONE: url, number, state open | approved | closed, since, stuck) | null, prs (every PR, newest first: url, number, run, opened, state, merged_at, closed_at; prsOf),
 * merges (every latched merge's time, every round's: mergeTimes - the stuck clock counts a reused deliverable's past merges after a newer DONE).
 * refresh (git-perf S1; `norn branches --refresh`): ask the slow landing rules again for the tips whose answer predates main's last move.
 */
/** land-reuse (DEC-b-56): the times of a deliverable's latched `merged` events, every round's (a newer DONE ends the latch, not the merge) */
export const mergeTimes = it => it.history.filter(h => h.ev === 'merged').map(h => h.data?.merged_at || h.ts);
/** how many pieces of work reached main since t (ms), as the records have it: every latched merge of a deliverable, and a run ruled landed (norn runs
 *  landed) that no deliverable answers for. A merge the queue or GitHub made is no run of Norn's: counting MERGE runs said "0 landed today" on days of 33 */
export const landedSince = (dlvs, runs, t) => dlvs.reduce((n, it) => n + mergeTimes(it).filter(x => Date.parse(x) >= t).length, 0)
  + runs.filter(r => r.landed && Date.parse(lastEv(r, ['landed'])?.ts) >= t && !answerOf(r, dlvs)).length;
/** what a verdict keeps off main -> { kind: refused | review, tip, why } | null. row: { id, done_tip, verdict } (a view row, or verdictRow of a
 *  record); review: policy.merge.review (mergeConfig's cfg.review) - controller = no landing without an accept at the done tip */
export function verdictHold(row, review = 'none') {
  if (!row) return null;
  const v = row.verdict, s7 = s => String(s || '-').slice(0, 7);
  const accept = `norn deliverables accept ${row.id} --tip ${row.done_tip || '<sha>'}`;
  if (v?.ev === 'refuse') {
    const next = row.done_tip && row.done_tip !== v.tip ? accept : `needs a newer DONE, then norn deliverables accept ${row.id} --tip <new DONE tip>`;
    return { kind: 'refused', tip: v.tip, why: `refused by the ${v.by === 'controller' ? 'controller' : 'owner'} at ${s7(v.tip)}: ${v.why}; ${next}` };
  }
  if (review === 'controller' && v?.ev !== 'accept') return { kind: 'review', tip: row.done_tip ?? null, why: `waits for the controller's verdict at ${s7(row.done_tip)} (merge.review = controller): ${accept} or refuse ${row.id} --why W` };
  return null;
}
export const verdictRow = it => ({ id: it.id, done_tip: doneTipOf(it), verdict: verdictOf(it) });
// controller-window H1 (D8, PR #584): a drop ruling ends work for good, yet a later DONE on the same branch (DLV-b-206: a notes-only run after a MERGE
// run merged main into the stale branch) made a new row whose tip still held DLV-b-140's dropped commits, and the queue landed them. A row whose tip
// holds a dropped deliverable's done tip, not on main, waits: the lane starts again from main, or the drop is reopened. Only branches with a drop pay git.
// H1b: here, not in mergeq.mjs, as a home that only opens PRs holds the same rows (mergeland.mjs followerPrs; it cannot import mergeq: a cycle through landing.mjs).
/** droppedIn(dlvs: deliverable records, cfg: mergeConfig's { repo, main, remote }, git) -> (row: { id, branch, repo?, tip | done_tip }) -> why | null */
export function droppedIn(dlvs, cfg, git = makeGit()) {
  const gone = dlvs.filter(d => d.state === 'dropped' && doneTipOf(d));
  if (!gone.length) return () => null;
  let main;
  const anc = (a, b) => a === b || isAncestor(cfg.repo, a, b, git);
  return r => {
    const tip = r.tip || r.done_tip, d = tip && gone.find(x => {
      if (x.id === r.id || x.data.branch !== r.branch || !sameRepo(x.data.repo, r.repo || cfg.repo) || !anc(doneTipOf(x), tip)) return false;
      if (main === undefined) main = refTip(cfg.repo, cfg.main, { remote: cfg.remote, git });
      return !main || !anc(doneTipOf(x), main);
    });
    return d ? `holds ${d.id}'s dropped work at ${doneTipOf(d).slice(0, 7)} (${lastEv(d, ['drop'])?.data?.why ?? 'dropped'}): start the lane again from ${cfg.main}, or reopen ${d.id}` : null;
  };
}
export function deliverablesView({ stateDir, project = {}, now = Date.now(), git = makeGit(), questions = null, refresh = false } = {}) {
  const t0 = Date.now();
  const cfg = deliverableConfig(project), stuckH = prStuckH(project.policy);
  const items = Object.values(loadDeliverables(stateDir));
  const cache = readCache(stateDir), before = JSON.stringify(cache), prCache = readPrs(stateDir), tries = readAutoTries(stateDir);
  const install = lastInstall(cfg);
  const scanner = repoScanner({ cfg, cache, git, install });
  const qs = questions || Object.values(loadShared(stateDir, 'question').items).filter(i => i.kind === 'question');
  const rulingOf = id => qs.find(q => q.data?.deliverable === id && q.data?.ruling && q.state === 'open')?.id ?? null;   // the open 'cannot tell' ruling
  scanner.prime(items);
  const later = items.map(it => {
    const d = it.data, lastDone = lastEv(it, ['done']);
    const doneUtc = doneUtcOf(it);
    const { done_tip: tipAtDone, verdict } = verdictRow(it);
    const target = d.target || (sameRepo(d.repo, cfg.repo) ? cfg.target : 'main');
    const sc = scanner.get(d.repo);
    const j = judge(it, sc, { cfg, git, refresh }), g = j.g, m = j.merge;   // DLV-MERGED-TRUTH: the one rule
    sc.tips.push(...[g.tip, tipAtDone].filter(Boolean));   // road-hang S1: the DONE tip too - its ownsWork answers stay cached
    const state = m ? (j.installed && target === 'install' ? 'installed' : 'merged') : j.unknown ? 'unknown' : 'done';
    const reverted = revertOf(it);   // road-hardening S1: merged, then reverted on main - state done (judge)
    const at_target = target === 'main' ? state === 'merged' || state === 'installed' : state === 'installed';
    const parkEv = it.state === 'parked' ? lastEv(it, ['park']) : null;
    // META-GTP-MERGEQ piece 0: superseded = terminal (the work landed another way): at its target, never due / resolved / rehearsed
    const supEv = it.state === 'superseded' ? lastEv(it, ['supersede']) : null;
    // RM-b-69: dropped = terminal too, but ENDED, not landed: at its end (out of the default list), never due / resolved / rehearsed / merged
    const dropEv = it.state === 'dropped' ? lastEv(it, ['drop']) : null, dropped = dropEv ? { why: dropEv.data.why, by: dropEv.by, at: dropEv.ts } : null, ended = !!(supEv || dropEv);
    // the PR norn merge-land opened (lastPr), since = merge-land's record of it, stuck = open past policy.pr.stuck_h. Of a landed deliverable a PR GitHub
    // was never asked about merged with it (prsOf's rule), and an ended one waits for no PR: 43 rows read "merged ... PR open (stuck)", 22 December
    const lp = lastPr(it, prCache, tries)?.pr, landed = !!(m || supEv);
    const pr = lp ? { ...lp, state: landed && !lp.at ? 'merged' : lp.state, stuck: !landed && !ended && ['open', 'approved'].includes(lp.state) && stuckH > 0 && now - Date.parse(lp.since) > stuckH * 3600e3 } : null;
    const superseded = supEv ? { by: supEv.data.by, why: supEv.data.why, at: supEv.ts } : null;
    const park = parkEv ? { why: parkEv.data.why, by: parkEv.by, at: parkEv.ts, days: +((now - Date.parse(parkEv.ts)) / DAY).toFixed(1),
      expired: now - Date.parse(parkEv.ts) > cfg.park_days * DAY } : null;
    const since = Date.parse((lastEv(it, ['park', 'unpark', 'pr']) || it.history[0]).ts);   // RM-b-69 S2: a new PR starts a new ask cycle
    // OVERVIEW-TRUTH (1): a landed row asks nothing - its question is withdrawn by the tick (closeLandedQuestions), never shown as 'asked'
    const asked = m ? null : qs.filter(q => q.data?.deliverable === it.id && !q.data?.ruling && Date.parse(q.created) >= since).sort((a, b) => Date.parse(b.created) - Date.parse(a.created))[0]?.id ?? null;
    const days = +((now - Date.parse(doneUtc)) / DAY).toFixed(1);
    // RM-b-69 S2: a held PR (not merged) is the ask while it is open and young; closed without a merge, or stuck, it is due at once
    const held = pr && pr.state !== 'merged';
    const due = !ended && state === 'done' && (held ? pr.state === 'closed' || pr.stuck : now - Date.parse(doneUtc) > cfg.ask_after_h * 3600e3) && (!park || park.expired) && !asked;
    // META-DLV-R2: the merge rehearsal of a DONE tip onto main, and the resolve flag (conflict, or more than resolve_behind behind)
    const rehearses = !ended && state === 'done' && sc.s && g.tip;
    if (rehearses) sc.want.push(g.tip);
    return () => {   // the rehearsals of every row first, batched per repo (ENGINE-GIT, DEC-88: one merge-tree per repo)
    const rehearsal = rehearses ? sc.s.rehearse(g.tip) : null;
    const resolve = state !== 'done' || ended ? null : rehearsal && !rehearsal.clean ? { why: `conflict: ${rehearsal.files.join(', ')}` }
      : Number.isFinite(g.behind) && g.behind > cfg.resolve_behind ? { why: `${g.behind} behind main (> ${cfg.resolve_behind})` } : null;
    return { id: it.id, record_state: it.state, state, target, at_target: at_target || ended, repo: fwd(d.repo), branch: d.branch, lane: d.lane ?? null, run: lastDone?.data?.run || d.run || null,
      delivers: deliversOf(it) ?? g.subject ?? '', subject: g.subject ?? null, tip: g.tip, done_tip: tipAtDone, verdict, branch_exists: g.exists ?? null, done_utc: doneUtc, days, behind: g.behind, ahead: g.ahead,
      native: g.native, native_files: g.native_files, pr, prs: prsOf(it, state === 'merged' || state === 'installed' || !!superseded, prCache, tries), merges: mergeTimes(it), park, asked, due, rehearsal, resolve, ...(superseded ? { superseded } : {}), ...(dropped ? { dropped } : {}),
      merged_how: m?.how ?? null, merge_commit: m?.merge_commit ?? null, merged_at: m?.merged_at ?? null, merge_pr: m?.pr ?? null, merge_latched: !!m?.latched,
      unknown_why: j.unknown, ruling: rulingOf(it.id), after: afterOf(it), ...(reverted ? { reverted } : {}) };
    };
  });
  for (const sc of scanner.scans()) if (sc.s && sc.want.length) sc.s.rehearseMany(sc.want);
  const st = (() => { try { return loadState(stateDir); } catch { return { items: {} }; } })(), queue = queueOf(Object.values(st.items), {}, fixFacts(stateDir));   // an unreadable state: no runs, so no queue positions in the why words (the deliverables still list)
  const readNotes = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
  const mq = loadMqWhy(stateDir), fill = loadFillWhy(stateDir);   // land-push: the merge queue's skip of each branch; merge-slot: why each queued merge waits
  const rows = liveAfters(later.map(f => f())).map(r => ({ ...r, state_word: stateWord(r), why_not: whyNotMerged(r, { items: st.items, queue, readNotes, mq, fill, merges: autoMergeOn(project.policy) }) }));
  scanner.finish();
  writeCache(stateDir, cache, before);
  rows.sort((a, b) => b.days - a.days);
  // road-hardening S2: each scanned repo's main sha (the for-each-ref above read it), for the tick's revert scan (latchMerged)
  const mains = [...scanner.scans()].filter(x => x.s?.mainSha).map(x => ({ repo: x.repo, sha: x.s.mainSha }));
  return { rows, install, mains, git: { calls: git.calls, ms: Date.now() - t0 } };
}

// ---------- backfill (DELIVERABLES-SPEC 2) + the launcher's record at a DONE exit ----------
const NOT_DELIVERING = ['checkin', 'talk', 'interactive', 'fake', 'audit'];
// a resume (--parent RUN-n: the lane's first run handed off) delivers like any worker - its DONE is often the lane's only one; a
// helper (role helper, under a parent) never does. A parent alone used to exclude the run, so a lane finished by a resume never
// reached the merge queue.
const isDeliveringRun = r => r?.kind === 'run' && r.end?.outcome === 'done' && !NOT_DELIVERING.includes(r.data?.kind) && r.data?.role !== 'helper';
const isMainBranch = b => !b || b === 'HEAD' || b === 'main' || b === 'master';
const endTs = r => endAt(r) ?? r.updated;
const runNum = id => Number(String(id).replace(/\D/g, ''));
function heading(file) {
  if (!file) return null;
  try {
    const m = fs.readFileSync(file, 'utf8').match(/^#\s+(.+)$/m);
    return m ? m[1].trim().slice(0, 160) : null;
  } catch { return null; }
}
// `git worktree list` of the project repo (one call) + per-path fallback for worktrees of other repos
function worktrees(repo, git) {
  const map = new Map();
  const out = git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true }) || '';
  let cur = null;
  for (const l of out.split('\n')) {
    if (l.startsWith('worktree ')) cur = pathKey(l.slice(9));
    else if (l.startsWith('branch ') && cur) map.set(cur, { repo: fwd(repo), branch: l.slice(7).replace(/^refs\/heads\//, '') });
  }
  const seen = new Map();
  return wt => {
    if (!wt) return null;
    const k = pathKey(wt);
    if (map.has(k)) return map.get(k);
    if (seen.has(k)) return seen.get(k);
    let r = null;
    if (fs.existsSync(wt)) {
      const o = git(wt, ['rev-parse', '--abbrev-ref', 'HEAD', '--git-common-dir'], { allowFail: true });
      if (o) {
        const [branch, common] = o.trim().split(/\r?\n/);
        const abs = path.resolve(wt, common);
        r = { repo: fwd(path.basename(abs) === '.git' ? path.dirname(abs) : abs), branch };
      }
    }
    seen.set(k, r);
    return r;
  };
}
// live: not ended without a later round (RM-b-69: a later DONE on a dropped - S3: or superseded - branch is new work, a fresh deliverable;
// those two refuse a `done`, and the supervisor's "deliverable not recorded" lost the work). pr-title S1: merge-land (openPrs) reads the live one too
export const findDlv = (items, repo, branch, { live = false } = {}) => Object.values(items).find(i => !(live && ['dropped', 'superseded'].includes(i.state)) && sameRepo(i.data.repo, repo) && i.data.branch === branch) || null;

/** Dry run: { rows [{ repo, branch, tip, evidence RUN-n | null (a DONE run; a lane's NOTES are never evidence: gap #3), run, lane, delivers, done_utc, days, behind, ahead, native, action }], scanned, merged, install, git } */
export function backfillPlan({ stateDir, project = {}, now = Date.now(), git = makeGit() } = {}) {
  const t0 = Date.now();
  const cfg = deliverableConfig(project);
  const cache = readCache(stateDir), before = JSON.stringify(cache);
  const install = lastInstall(cfg);
  const scanner = repoScanner({ cfg, cache, git, install });
  const st = loadState(stateDir);
  const existing = loadDeliverables(stateDir);
  const cand = new Map();
  const key = (repo, b) => pathKey(repo) + '|' + b;
  const own = scanner.get(cfg.repo);
  if (own.s) for (const b of own.s.branches(cfg.branches)) cand.set(key(cfg.repo, b), { repo: cfg.repo, branch: b });
  const wtOf = worktrees(cfg.repo, git);
  for (const r of Object.values(st.items).filter(isDeliveringRun).sort((a, b) => runNum(a.id) - runNum(b.id))) {
    const w = wtOf(r.data.worktree);
    if (!w || isMainBranch(w.branch) || w.branch === cfg.main) continue;
    const k = key(w.repo, w.branch);
    cand.set(k, { ...(cand.get(k) || { repo: w.repo, branch: w.branch }), run: r.id, lane: r.data.lane ?? null, done_utc: endTs(r), brief: r.data.brief, notes: r.data.notes });
  }
  let merged = 0;
  const rows = [];
  for (const c of cand.values()) {
    const sc = scanner.get(c.repo);
    if (!sc.s) continue;
    const i = sc.s.info(c.branch);
    if (!i.tip) continue;
    sc.tips.push(i.tip);
    if (i.merged) { merged++; continue; }
    const evidence = c.run || null, notes = c.notes || null, lane = c.lane ?? null;
    let done = c.done_utc || null;
    done ||= i.ref_date ? new Date(i.ref_date).toISOString() : null;
    const ex = findDlv(existing, c.repo, c.branch);
    rows.push({ repo: fwd(c.repo), branch: c.branch, tip: i.tip, evidence, run: c.run || null, lane, notes, delivers: heading(c.brief) || heading(notes) || i.subject || '',
      done_utc: done, days: done ? +((now - Date.parse(done)) / DAY).toFixed(1) : null, behind: i.behind, ahead: i.ahead, native: i.native, native_files: i.native_files,
      action: ex ? `exists ${ex.id}` : evidence ? 'create' : 'skip: no DONE evidence' });
  }
  scanner.finish();
  writeCache(stateDir, cache, before);
  rows.sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  return { rows, scanned: cand.size, merged, install, git: { calls: git.calls, ms: Date.now() - t0 } };
}

/** --apply: create the `create` rows (all: the no-evidence rows too; only: exactly these branches). Returns [{ id, branch }]. */
export function applyBackfill(stateDir, plan, { by = 'controller', all = false, only = null, now } = {}) {
  const made = [];
  for (const r of plan.rows) {
    if (r.action.startsWith('exists')) continue;
    if (only ? !only.includes(r.branch) : !(r.action === 'create' || (all && r.action.startsWith('skip: no DONE')))) continue;
    const data = Object.fromEntries(Object.entries({ repo: r.repo, branch: r.branch, tip: r.tip, lane: r.lane, run: r.run, delivers: r.delivers || r.branch, done_utc: r.done_utc, source: 'backfill' })
      .filter(([, v]) => v !== null && v !== undefined && v !== ''));
    const e = record(stateDir, { kind: 'deliverable', ev: 'create', by, data }, { views: false, ...(now ? { now } : {}) });
    made.push({ id: e.id, branch: r.branch });
  }
  return made;
}

const pad = (s, n) => { s = String(s ?? '-'); return s.length > n ? s.slice(0, n - 1) + '~' : s.padEnd(n); };
export function formatBackfill(plan) {
  const head = `${pad('branch', 34)} ${pad('evidence', 9)} ${pad('days', 6)} ${pad('behind', 6)} ${pad('ahead', 5)} ${pad('native', 6)} ${pad('action', 24)} delivers`;
  const lines = plan.rows.map(r => `${pad(r.branch, 34)} ${pad(r.evidence, 9)} ${pad(r.days, 6)} ${pad(r.behind, 6)} ${pad(r.ahead, 5)} ${pad(r.native === null ? '?' : r.native ? 'yes' : 'no', 6)} ${pad(r.action, 24)} ${pad(r.delivers, 70).trimEnd()}`);
  return [head, ...lines, `${plan.rows.length} not on main (${plan.rows.filter(r => r.action === 'create').length} to create, ${plan.rows.filter(r => r.action.startsWith('skip')).length} without DONE evidence, ${plan.rows.filter(r => r.action.startsWith('exists')).length} already tracked); ${plan.merged} already on main; ${plan.scanned} scanned; git ${plan.git.calls} calls ${plan.git.ms} ms`].join('\n');
}

// DLV-b-109 (home b, 2026-11-27): read-only planner runs ended DONE on fresh lane worktrees; each HEAD was the commit its worktree was made
// from, so its deliverable latched merged and the parked lanes archived as shipped. A HEAD on main (the local ref or its remote-tracking
// ref, as dlvgit workOnMain reads main: home b makes worktrees from a fetched origin/main) holds no commit main lacks: nothing delivered.
// Sappers fault 7 (MAIL-a-357): a STOPPED run's red commits landed because a notes-only planner then ended DONE on the lane. What may
// land is the work of the lane's newest COMMITTING run, and only when that run ended DONE with its Done check not red (a red one ends
// STOPPED; policy.dod.ready off runs none). A run commits when its end.head differs from the head before its resume chain (resume_of:
// a hand-off and its resume are one piece of work) - the end.head of the lane's last earlier run. Commits past the tip by no run (the
// merge queue's main syncs) are not a run's.
// landable S1 (RM-a-86, RM-a-115): a stopped committing run's tip was stuck even after the work was finished by the book - lane-words' no-commit
// DONE close-out started at that tip, and DEC-a-778 counted inbox-live's stopped S3 done at its tip (home a worked round it, DEC-a-787). So the
// tip also lands (1) with a later DONE run of the lane (Done check not red) whose start head (data.base) IS the tip: it began from that work
// and closed it out, so it is the deliverable's run - a DONE run started elsewhere (a commit came after it) or with no recorded start changes
// nothing; (2) on a ruling: an in-force decision on the committing run and whose choice counts that tip done ("done at <sha>": the decision
// has no structured verdict field, the sha pins the ruling to the tip it saw). On the run: the decision names it in its data.on_runs (`norn rec
// decision --on-runs`), or the run's review cites the decision (DEC-a-778) - the run or any hand-off it resumes, one piece of work.
// runs: the lane's work runs (no MERGE / resolve), decisions: the decision records -> { run, tip, ruling? } | { why }
const doneRun = r => r.end?.outcome === 'done' && r.end.dod?.ok !== false;
// the first run of r's resume chain (resume_of: a hand-off and its resume are one piece of work); byId: run id -> run
const chainRoot = (byId, r) => { let x = r; for (let i = 0; i < 50 && byId[x.data?.resume_of]; i++) x = byId[x.data.resume_of]; return x; };
const rulesDoneAt = (d, tip) => [...String(d.data?.choice ?? '').matchAll(/(?<!\bnot )\bdone at ([0-9a-f]{7,40})\b/gi)].some(m => tip.startsWith(m[1].toLowerCase()));
export function landableRun(runs, decisions = []) {
  const ended = runs.filter(r => r.end?.head).sort((a, b) => idNum(a.id) - idNum(b.id)), byId = Object.fromEntries(runs.map(r => [r.id, r]));
  const root = r => chainRoot(byId, r);
  const headBefore = r => ended.filter(x => idNum(x.id) < idNum(r.id)).at(-1)?.end.head ?? null;
  // controller-window H1b (D8b, PR #584): and only when it ended off its own start - a MERGE run (not a work run) between two work runs moved
  // the head, so a no-commit DONE started at that merge read as committing and landed the branch it never touched
  const last = ended.findLast(r => r.end.head !== headBefore(root(r)) && r.end.head !== root(r).data?.base);
  if (!last) return { why: 'no run of the lane committed' };
  const tip = last.end.head;
  if (doneRun(last)) return { run: last, tip };
  const closer = ended.find(r => idNum(r.id) > idNum(last.id) && doneRun(r) && r.data?.base === tip);
  if (closer) return { run: closer, tip };
  const work = []; for (let x = last, i = 0; x && i < 50; x = byId[x.data?.resume_of], i++) work.push(x);   // last and the hand-offs it resumes
  const onWork = d => work.some(x => (d.data?.on_runs || []).includes(x.id) || (x.review?.refs || []).includes(d.id));
  const ruling = decisions.find(d => d.kind === 'decision' && d.state === 'in-force' && onWork(d) && rulesDoneAt(d, tip));
  if (ruling) return { run: last, tip, ruling: ruling.id };
  return { why: `its commits at ${tip.slice(0, 7)} are ${last.id}'s, which ended ${last.end.outcome ?? last.state}${last.end.dod?.ok === false ? ' with its Done check red' : ''}: no later DONE run started at that tip, no ruling counts it done` };
}

// main = DEFAULTS.main, the name judge uses when it has no project (onRunDone gets none); a repo without either ref creates the deliverable as before.
const nothingOffMain = (wt, tip, git, main = DEFAULTS.main) => [main, `refs/remotes/${DEFAULTS.remote}/${main}`].some(b => isAncestor(wt, tip, b, git));
// the branch a run's worktree holds: { branch, tip, repo } | null (no worktree, or git cannot read it)
function wtBranch(wt, git) {
  if (!wt || !fs.existsSync(wt)) return null;
  // two calls: --abbrev-ref is sticky in one rev-parse, so a trailing HEAD there prints the branch name, not the sha
  const o = git(wt, ['rev-parse', '--abbrev-ref', 'HEAD', '--git-common-dir'], { allowFail: true });
  const tip = o && git(wt, ['rev-parse', 'HEAD'], { allowFail: true })?.trim();
  if (!o || !tip) return null;
  const [branch, common] = o.trim().split(/\r?\n/), abs = path.resolve(wt, common);
  return { branch, tip, repo: fwd(path.basename(abs) === '.git' ? path.dirname(abs) : abs) };
}
/** The launcher, after a run's `end` with outcome done: create the branch's deliverable, or append `done` to the existing one. */
export function onRunDone(stateDir, runId, { now, git = makeGit() } = {}) {
  const items = loadState(stateDir).items, r = items[runId];
  return isDeliveringRun(r) ? writeDone(stateDir, items, r, wtBranch(r.data.worktree, git), { now, git }) : null;
}
// ruling-lands S1 (RM-a-86): the owner's ruling alone carries a lane - a stopped run whose tip a decision counts done (landableRun's ruling)
// takes the path to main with no CLOSE or MERGE run after it, so its deliverable needs the `done` at that tip a DONE end would have written.
// The run stays stopped on its record: the ruling makes its work landable, it does not rewrite the run.
/** The tick, for a ruled lane (lanepaths.mjs pathGate): the deliverable's `done` at the ruled tip { run, tip, ruling: DEC-n }, once - none
 *  while the worktree's HEAD is not that tip, or when the deliverable's newest `done` is already at it. -> the event | null */
export function onRuledDone(stateDir, runId, { tip, ruling, now, git = makeGit() } = {}) {
  const items = loadState(stateDir).items, r = items[runId], info = wtBranch(r?.data?.worktree, git);
  return info?.tip === tip ? writeDone(stateDir, items, r, info, { ruling, now, git }) : null;
}
// Serialize the only automatic DONE writer with the evidence recheck and append. Never hold this lock across Git or GitHub.
const withDoneLock = (state, fn) => withLock(path.join(state, 'deliverables-generation.lock'), fn);
// the one writer of a run's `done` (onRunDone, onRuledDone): info, the branch its worktree holds; ruling, the decision that counts it done
function writeDone(stateDir, items, r, info, { ruling = null, now, git }) {
  if (!info || isMainBranch(info.branch) || nothingOffMain(r.data.worktree, info.tip, git)) return null;
  const opts = { views: false, ...(now ? { now } : {}) };
  const done_utc = endTs(r);
  const dlvs = loadDeliverables(stateDir), ex = findDlv(dlvs, info.repo, info.branch, { live: true });
  if (ruling && ex && doneTipOf(ex) === info.tip) return null;   // the tick asks every pass: one `done` per ruled tip
  // controller-window H1b (D8c, PR #584): a DONE that made no commit (HEAD still at its chain's start) on a branch whose deliverable was dropped
  // delivers nothing - DLV-b-206 was a notes-only run there, and the queue landed the dropped commits under it
  if (!ex && info.tip === chainRoot(items, r).data?.base && Object.values(dlvs).some(d => d.state === 'dropped' && sameRepo(d.data.repo, info.repo) && d.data.branch === info.branch)) return null;
  // lane-state S4a (header-agents): a lane's branch keeps one deliverable across its stages, so each `done` carries its own stage's title
  // (its brief's heading) and the landing PR is titled by the newest (deliversOf) - never by the stage that created the record
  const delivers = heading(r.data.brief) || heading(r.data.notes) || info.branch;
  const after = landAfter(stateDir, r.data.lane, r.data.worktree, info.tip, git);
  if (ex) return withDoneLock(stateDir, () => record(stateDir, { kind: 'deliverable', ev: 'done', id: ex.id, by: 'launcher', data: { run: r.id, tip: info.tip, done_utc, delivers, after, ...(ruling ? { ruling } : {}) } }, opts));
  return record(stateDir, { kind: 'deliverable', ev: 'create', by: 'launcher', data: dlvData({ ...info, lane: r.data.lane, run: r.id, delivers, done_utc, source: 'run', after, ruling }) }, opts);
}
/** what a deliverable delivers now: the title its newest `done` carries (that stage's brief heading), else the one it was created with | null */
export const deliversOf = it => it?.history?.findLast(h => h.ev === 'done' && h.data?.delivers)?.data.delivers ?? it?.data?.delivers ?? null;
/** The data of a new deliverable (ev create), the one builder of writeDone and handDeliverable: empty fields are left out. */
const dlvData = ({ repo, branch, tip, lane, run, delivers, done_utc, source, after, ruling }) => Object.fromEntries(Object.entries({ repo, branch, tip, lane, run, delivers, done_utc, source, after, ruling }).filter(([, v]) => v));

// ---------- work-order W7 (PLAN 5.4 item 1): land in order ----------
// 39 of 171 territory cases of the week of 28 Nov closed `merge: conflict`: two branches on one file raced to main and the second met
// the first at its landing, after both workers had gone (a resolve run, or a hand merge). Now a DONE tip is merged in memory (git
// merge-tree, no checkout) against main and against the DONE work of other lanes not merged yet. Main: the worker merges it itself at
// `norn done` (dod.mjs landGate). Work ahead: the deliverable lands after it, so the second merge meets the first on main, in order.
const trackRef = (main = DEFAULTS.main, remote = DEFAULTS.remote) => `refs/remotes/${remote}/${main}`;
/** the automatic after a deliverable's last DONE recorded: [{ dlv, lane, files }] (what it lands after while that work is not merged) */
export const afterOf = it => lastEv(it, ['done', 'create'])?.data?.after ?? [];
/** the DONE work of other lanes not merged that a DONE of `lane` now lands after -> [{ dlv, lane, tip }]: open (a parked, dropped or
 *  superseded one lands nothing soon), no merge latched since its last DONE, its tip not on main, no outstanding refusal, and not itself
 *  after this lane (one order: a later round of the earlier lane never waits for the lane that waits for it) */
export function aheadOf(stateDir, lane, { items = loadDeliverables(stateDir), cwd = null, git = makeGit(), ref = trackRef() } = {}) {
  return Object.values(items).filter(it => it.state === 'open' && it.data?.lane && it.data.lane !== lane && lastEv(it, ['merged', 'done'])?.ev !== 'merged'
    && verdictOf(it)?.ev !== 'refuse' && !afterOf(it).some(a => a.lane === lane)).map(it => ({ dlv: it.id, lane: it.data.lane, tip: doneTipOf(it) }))
    .filter(o => o.tip && !(cwd && isAncestor(cwd, o.tip, ref, git)));
}
/** a tip merged in memory against main and against each piece of work ahead -> { main: [files] (its conflicts; [] clean; null: git gave no
 *  answer), after: [{ dlv, lane, files }] }. Only work that shares a changed file is merged, and its conflict counts on the files both sides
 *  changed since main: a file only main changed is main's conflict (the worker's to merge), not a reason to wait for the other lane */
export function landCheck(cwd, tip, { git = makeGit(), ref = trackRef(), ahead = [] } = {}) {
  const s = scratchObjects(cwd);
  const merge = (a, b) => { const r = git(cwd, ['merge-tree', '--write-tree', '--name-only', '--no-messages', a, b], { status: true, allowFail: true, env: s.env }); return r?.code === 0 ? [] : r?.code === 1 ? [...new Set(lines(r.out).slice(1))] : null; };
  const own = t => new Set(lines(git(cwd, ['diff', '--name-only', '--no-renames', `${ref}...${t}`], { allowFail: true })));
  try {
    const mine = own(tip), after = [];
    for (const o of ahead) {
      const theirs = own(o.tip), shared = [...mine].filter(f => theirs.has(f));
      const files = shared.length ? (merge(tip, o.tip) || []).filter(f => mine.has(f) && theirs.has(f)) : [];
      if (files.length) after.push({ dlv: o.dlv, lane: o.lane, files: files.sort() });
    }
    return { main: merge(ref, tip), after };
  } finally { s.done(); }
}
/** onRunDone's automatic after of a lane's new DONE tip | undefined (none, or git could not tell: a deliverable is never lost to this check) */
function landAfter(stateDir, lane, cwd, tip, git) {
  try { const a = landCheck(cwd, tip, { git, ahead: aheadOf(stateDir, lane, { cwd, git }) }).after; return a.length ? a : undefined; }
  catch { return undefined; /* git failed (a worktree gone, a bad ref): the deliverable is recorded with no after and lands as before W7 */ }
}
/** the view rows with each automatic after cut to the work it still waits for -> rows: the earlier row still open and DONE (not merged,
 *  parked, dropped, superseded or refused). Level-triggered like a queued run's after: (after.mjs): the earlier work dropped or merged, the
 *  after goes with no record. Two rows that name each other (DONE rounds that each found the other ahead) hold neither: never two stuck */
export function liveAfters(rows) {
  const by = new Map(rows.map(r => [r.id, r]));
  const holds = (r, a) => { const o = by.get(a.dlv); return !!o && o.record_state === 'open' && o.state === 'done' && !o.superseded && !o.dropped && o.verdict?.ev !== 'refuse' && !(o.after || []).some(x => x.dlv === r.id); };
  return rows.map(r => ({ ...r, after: (r.after || []).filter(a => holds(r, a)) }));
}
/** what an automatic after keeps off main -> { kind: 'after', why } | null (a view row cut by liveAfters) */
export const afterHold = row => row?.after?.length ? { kind: 'after', why: `lands after ${row.after.map(a => `${a.dlv} (lane ${a.lane}): ${a.files.slice(0, 4).join(', ')}${a.files.length > 4 ? ` (+${a.files.length - 4})` : ''}`).join('; ')} - their tips conflict (git merge-tree): the automatic after of its DONE` } : null;
/**
 * hand-landed S1 (DIR-b-35): norn merge-land, for a lane branch with no live deliverable - a lane committed by hand, which no run's end
 * delivered. When a lane record of this home names the branch, create its deliverable (source hand, no run) so the lane's row says what
 * landed; a branch no lane names gets none. delivers = the heading of the lane's brief (its newest run's, else <briefsDir>/<lane>.md) or
 * notes, else title (the PR's), else the branch. -> the folded deliverable | null
 */
export function handDeliverable(stateDir, { repo, branch, tip, title = null, briefsDir = path.join(stateDir, 'briefs'), now } = {}) {
  const items = Object.values(loadState(stateDir).items), lane = items.filter(i => i.kind === 'lane' && i.data?.branch === branch && i.data?.name).at(-1);
  if (!lane) return null;
  const name = lane.data.name, run = items.filter(i => i.kind === 'run' && i.data?.lane === name).sort((a, b) => runNum(a.id) - runNum(b.id)).at(-1);
  const delivers = heading(run?.data.brief) || heading(path.join(briefsDir, `${name}.md`)) || heading(run?.data.notes) || heading(lane.data.notes) || title || branch;
  const e = record(stateDir, { kind: 'deliverable', ev: 'create', by: 'launcher', data: dlvData({ repo: fwd(repo), branch, tip, lane: name, delivers, done_utc: (now ? now() : new Date()).toISOString(), source: 'hand' }) }, { views: false, ...(now ? { now } : {}) });
  return loadDeliverables(stateDir)[e.id] || null;
}

// the merge rehearsal in a few words (META-DLV-R2): clean | conflict: a, b, c +n | '' (none: merged, or git failed)
// MERGE-FIRST (4): the merge backlog = the finished work not on its way to main yet - DONE, not merged, open (not parked, not
// superseded) and no PR opened. The Lanes, Plan and Overview pages show it; over policy.merge.backlog_max the digest tells the check-in
// to land work before it starts new lanes (digest row 0c).
/** -> { n, oldest_h, ids, max, over (n > max), text ("done, not merged: 4 (oldest 13h)": the one count every page shows) }; max = backlogMax(policy) */
export function mergeBacklog(rows = [], { now = Date.now(), max = POLICY_DEFAULTS.merge.backlog_max } = {}) {
  const b = rows.filter(r => !isLanded(r) && r.state === 'done' && r.record_state === 'open' && !r.pr);
  const oldest = Math.min(...b.map(r => Date.parse(r.done_utc)).filter(Number.isFinite));
  const oldest_h = Number.isFinite(oldest) ? +Math.max(0, (now - oldest) / 3600e3).toFixed(1) : null;
  return { n: b.length, oldest_h, ids: b.map(r => r.id), max, over: b.length > max,
    text: `done, not merged: ${b.length}${b.length && oldest_h !== null ? ` (oldest ${oldest_h < 1 ? '<1' : Math.round(oldest_h)}h)` : ''}` };
}
export const backlogMax = policy => policy?.merge?.backlog_max ?? POLICY_DEFAULTS.merge.backlog_max;
export const rehearsalWord = r => !r.rehearsal ? '' : r.rehearsal.clean ? 'clean'
  : `conflict: ${r.rehearsal.files.slice(0, 3).join(', ')}${r.rehearsal.files.length > 3 ? ` +${r.rehearsal.files.length - 3}` : ''}`;
/** RM-b-69 S2: a row's PR in words: PR #n | PR #n closed | PR #n open (stuck); pr-ask S4: + draft | auto-merge on | auto-merge refused (<words>);
 *  look-pr S4: + auto-merge held (<the hold's why>) */
export const prWords = pr => `PR #${pr.number ?? '?'}${pr.state === 'closed' ? ' closed' : `${pr.stuck ? ' open (stuck)' : ''}${pr.draft ? ' draft' : pr.auto ? ' auto-merge on' : pr.held ? ` auto-merge held (${pr.held})` : pr.refused ? ` auto-merge refused (${pr.refused})` : ''}`}`;
// one listing line: id, state (superseded | dropped: ended, whatever git reads of its branch), age, behind main, native, branch, its PR, how it merged / why Norn cannot tell, why it is not merged (not when
// that why is its open PR: the PR column already says so),
// park / question, merge rehearsal, what it delivers
export function formatDeliverable(r) {
  const over = r.superseded ? 'superseded' : r.dropped ? 'dropped' : null;
  const how = over ? '' : r.state === 'unknown' ? `${r.state_word}${r.ruling ? ` (ruling ${r.ruling})` : ''}` : r.merged_how === 'equivalent' || r.merged_how === 'ruling' ? `merged (${r.merged_how})` : '';
  const flag = [how, r.why_not?.kind === 'pr' ? '' : r.why_not?.text, r.superseded ? `superseded by ${r.superseded.by}: ${r.superseded.why}` : r.dropped ? `dropped: ${r.dropped.why}` : r.park ? `parked ${Math.floor(r.park.days)}d${r.park.expired ? ' (expired)' : ''}: ${r.park.why}` : r.asked ? `asked ${r.asked}` : r.due ? 'DUE' : ''].filter(Boolean).join(' | ');
  const mt = rehearsalWord(r);
  return [r.id, pad(over ?? r.state, 10), pad(`${r.days}d`, 7), pad(r.behind === null ? '' : `-${r.behind}`, 6), pad(r.native === null ? '?' : r.native ? 'native' : '', 6),
    pad(r.branch, 34), r.pr ? `${prWords(r.pr)} |` : '', flag ? flag + ' |' : '', mt ? mt + ' |' : '', pad(r.delivers, 80).trimEnd()].join(' ').replace(/ +\| ?$/, '');
}

/**
 * The check-in's question for a due deliverable (DELIVERABLES-SPEC 4): ONE per deliverable per cycle, never one per tick. A cycle
 * starts at the last park, unpark or PR. Refuses (returns { refused }) when the deliverable is merged, ended, its PR open and young
 * (RM-b-69 S2: the PR is the ask itself), already asked this cycle, or parked and quiet. A held PR (closed without a merge, or stuck)
 * asks "reopen, park or drop?" (prQuestion), else "merge, batch or park?" (mergeQuestion).
 * opts: { project, by (checkin | controller), now (() => Date, the record clock), nowMs (view clock), git }
 */
export function askDeliverable(stateDir, id, { project = {}, by = 'checkin', now, nowMs, git } = {}) {
  const cfg = deliverableConfig(project), ms = nowMs ?? (now ? now().getTime() : Date.now()), stuckH = prStuckH(project.policy);
  const row = deliverablesView({ stateDir, project, now: ms, ...(git ? { git } : {}) }).rows.find(r => r.id === id);
  if (!row) return { refused: `${id} does not exist` };
  if (row.dropped) return { refused: `${id} is dropped (${row.dropped.why}): nothing to ask` };
  if (row.state !== 'done') return { refused: `${id} is ${row.state}: nothing to ask` };
  if (row.superseded) return { refused: `${id} is superseded by ${row.superseded.by}: nothing to ask` };
  if (!row.lane) return { refused: NO_LANE(id) };
  const held = row.pr && row.pr.state !== 'merged' ? row.pr : null;
  if (held && held.state !== 'closed' && !held.stuck)
    return { refused: `${id}: PR #${held.number ?? '?'}${prWaits(held, autoMergeOn(project.policy)).what} (${stuckH ? `asked again after ${stuckH} h` : 'never asked while open: policy.pr.stuck_h is 0'})` };
  if (row.asked) return { refused: `${id} already asked ${row.asked} (one question per deliverable; a park resurfaces after ${cfg.park_days} d, a new PR starts a new cycle)` };
  if (row.park && !row.park.expired) return { refused: `${id} is parked (${row.park.why}); it comes back after ${cfg.park_days} d` };
  const data = held ? prQuestion(row, cfg, ms, by) : mergeQuestion(row, cfg, by);
  const e = record(stateDir, { kind: 'question', ev: 'create', by, data }, { views: project.views || {}, ...(now ? { now } : {}) });
  return { id: e.id };
}
// a question names its lane (records.mjs); a row without one (a backfill of a branch no run named) is never asked, never given its branch's
// last segment as a lane (no-shim S3d, DEC-b-493): the owner rules it by hand (norn deliverables park | drop | supersede)
const NO_LANE = id => `${id} has no lane: a question names its lane, so none is asked (rule it by hand)`;
const title120 = s => s.length > 120 ? s.slice(0, 119) + '~' : s;
const qData = (row, title, body, options, recommend) => ({ title: title120(title), lane: row.lane, body, options, recommend,
  class: 'iii', blocks: [], source: `deliverable ${row.id}`, deliverable: row.id });
// "merge, batch or park?": a DONE row with no held PR, past ask_after_h
function mergeQuestion(row, cfg, by) {
  const { id } = row;
  const nat = row.native === null ? 'native: unknown' : row.native ? `NATIVE (${row.native_files.join(', ')}${row.native_files.length >= 5 ? ', ...' : ''})` : 'no native code';
  const body = [`${id}: ${row.delivers}`, `repo ${row.repo}, branch ${row.branch} at ${String(row.tip).slice(0, 9)}, lane ${row.lane ?? '-'}, DONE run ${row.run ?? '-'} (${row.done_utc})`,
    `${row.behind ?? '?'} commits behind main, ${row.ahead ?? '?'} ahead; ${nat}; target ${row.target}.`,
    ...(row.park ? [`Was parked ${Math.floor(row.park.days)} d ago (${row.park.why}); the park expired after ${cfg.park_days} d.`] : [])].join('\n');
  const options = [
    { key: 'merge', text: row.native ? 'merge it: native-touching, so through a door (the install path); the controller runs it' : 'merge it to main (the controller merges; no native rebuild)', cost: row.native ? 'a door' : 'a merge' },
    { key: 'batch', text: `batch it into the next fast install: \`norn deliverables park ${id} --why "batched: <install>"\``, cost: 'waits for that install' },
    { key: 'park', text: `park it with the owner's reason: \`norn deliverables park ${id} --why "<reason>"\`; it comes back after ${cfg.park_days} d`, cost: 'stays unmerged' },
  ];
  return qData(row, `${id} ${row.branch}: done ${Math.floor(row.days)} d, not on main - merge, batch or park?`, body, options,
    { key: 'merge', why: `finished work belongs on main (rule 9: the proper option first); it is ${row.behind ?? '?'} commits behind and drifting`, from: by });
}
// RM-b-69 S2: "reopen, park or drop?" on a PR closed without a merge or open past policy.pr.stuck_h. All three options always (the
// owner's rule: never trim the alternatives); reopen first - finished work belongs on main
function prQuestion(row, cfg, ms, by) {
  const { id, pr } = row, n = `PR #${pr.number ?? '?'}`, closed = pr.state === 'closed', h = Math.floor((ms - Date.parse(pr.since)) / 3600e3);
  const what = closed ? `${n} closed without a merge` : `${n} open ${h} h`, closedAt = row.prs.find(x => x.url === pr.url)?.closed_at;
  const body = [`${id}: ${row.delivers}`, `${what}: ${pr.url}`,
    `repo ${row.repo}, branch ${row.branch} at ${String(row.tip).slice(0, 9)}, lane ${row.lane ?? '-'}, DONE run ${row.run ?? '-'} (${row.done_utc})`,
    `opened ${pr.since}${closed ? `, closed ${closedAt ?? '(time unknown)'}` : `, still ${pr.state} on GitHub${pr.auto ? ' (auto-merge is on; its checks have not passed)' : ''}`}; ${row.behind ?? '?'} commits behind main, ${row.ahead ?? '?'} ahead.`].join('\n');
  const options = [
    { key: 'reopen', text: closed ? `reopen it: \`norn merge-land --branch ${row.branch}\` again - it reopens or re-creates the pull request, and Norn follows it`
      : `approve and merge ${n} on GitHub; or \`norn merge-land --branch ${row.branch}\` again to bring it up to date`, cost: 'a review on GitHub' },
    { key: 'park', text: `park it with the owner's reason: \`norn deliverables park ${id} --why "<reason>"\`; it comes back after ${cfg.park_days} d`, cost: 'stays unmerged' },
    { key: 'drop', text: `drop it: \`norn deliverables drop ${id} --why "<reason>"\` - the work will not land (terminal)`, cost: 'the work is given up' },
  ];
  return { ...qData(row, `${id} ${row.branch}: ${what} - reopen, park or drop?`, body, options,
    { key: 'reopen', why: `finished work belongs on main (rule 9: the proper option first); ${what}`, from: by }), pr: pr.url };
}

/**
 * RM-b-69 S2: the tick's ask - every due row whose PR is closed without a merge or stuck (policy.pr.stuck_h) gets ONE question through
 * askDeliverable (by checkin); never two open questions for one PR (an open one carrying its URL). -> [{ dlv, q (null: dry / refused), why }]
 */
export function askPrQuestions(stateDir, { project = {}, now, nowMs, git, dry = false } = {}) {
  const ms = nowMs ?? (now ? now().getTime() : Date.now()), g = git ? { git } : {};
  const rows = deliverablesView({ stateDir, project, now: ms, ...g }).rows.filter(r => r.due && r.pr && (r.pr.state === 'closed' || r.pr.stuck));
  if (!rows.length) return [];
  const open = Object.values(loadShared(stateDir, 'question').items).filter(q => q.kind === 'question' && q.state === 'open' && q.data?.pr);
  return rows.filter(r => !open.some(q => q.data.deliverable === r.id && q.data.pr === r.pr.url)).map(r => {
    const why = r.pr.state === 'closed' ? `PR #${r.pr.number ?? '?'} closed without a merge` : `PR #${r.pr.number ?? '?'} open past ${prStuckH(project.policy)} h`;
    const a = dry ? {} : askDeliverable(stateDir, r.id, { project, by: 'checkin', now, nowMs: ms, ...g });
    return { dlv: r.id, q: a.id ?? null, why: a.refused ?? why };
  });
}

/**
 * OVERVIEW-TRUTH (1): once a deliverable LANDS (merged, installed or superseded - not only at its install target) or is DROPPED
 * (RM-b-69: ended, not landed), every open question it makes moot is withdrawn with the reason (`landed as PR #n`, `DLV-n is dropped`):
 * its "merge, batch or park?", "reopen, park or drop?" or 'cannot tell' ruling, and ordinary lane questions naming it or its branch.
 * A mention alone never settles an owner-only question. The tick runs this right after latchMerged. Returns [{ q, dlv, why }] (written unless dry).
 */
export const landedWhy = r => r.superseded ? `superseded by ${r.superseded.by}` : (r.merge_pr ?? r.pr?.number) != null ? `landed as PR #${r.merge_pr ?? r.pr.number}`
  : `landed on main (${r.merged_how === 'equivalent' ? 'its change found on main' : r.merged_how === 'ruling' ? 'the owner ruled it merged' : 'git'}${r.merge_commit ? ` ${String(r.merge_commit).slice(0, 9)}` : ''})`;
// LANE-TRUTH: the row form of dlvmerge.mjs landedOf (a row's state also carries what git found before the tick latched it)
export const isLanded = r =>!!r && !r.dropped && (r.state === 'merged' || r.state === 'installed' || !!r.superseded);   // RM-b-69: dropped = never landed
// a branch names a deliverable only as a whole name: the character after it is no branch-name character (Q-b-75: norn/b/capacity-ux
// inside norn/b/capacity-ux-s1b names nothing)
const namesBranch = (t, b) => t.split(b).slice(1).some(after => !/^[\w.\/-]/.test(after));
const names = (q, r) => { const t = [q.data?.title, q.data?.body, q.data?.source].filter(Boolean).join('\n');
  return new RegExp(`(^|[^\\w-])${r.id}(?![\\w-])`).test(t) || (!!r.branch && namesBranch(t, r.branch)); };
// Q-b-78: a lane's question citing another lane's deliverable (a stop quoting its notes) is not about it. Lane names compared bare: a
// question of another home's lane reads b/x; a row without a lane owns no lane's question (only one naming its id)
const ofLane = (q, r) => !q.data?.lane || (!!r.lane && String(q.data.lane).split('/').pop() === r.lane);
export function closeLandedQuestions(stateDir, { project = {}, now, nowMs, git, dry = false } = {}) {
  const open = Object.values(loadShared(stateDir, 'question').items).filter(q => q.kind === 'question' && q.state === 'open');
  if (!open.length) return [];
  // DEC-b-86 (rm7): superseded says the DLV's work landed another way, not that its branch did - one whose branch git reads off main
  // (later commits: state done, judge's ancestor / patch / content rules all failed) names work still to land, so its questions stay
  const rows = deliverablesView({ stateDir, project, now: nowMs ?? (now ? now().getTime() : Date.now()), ...(git ? { git } : {}), questions: open }).rows;
  const landed = r => isLanded(r) && !(r.superseded && r.state === 'done'), ended = r => landed(r) || !!r.dropped;
  // RM-b-69 S3: a "closed without a merge - reopen, park or drop?" question whose PR reads open again (GitHub's Reopen) asks nothing more;
  // a stuck PR's question (asked while it was open) is kept: its title names no close
  const reopened = (q, r) => !!r && !ended(r) && !!q.data?.pr && r.pr?.url === q.data.pr && ['open', 'approved'].includes(r.pr.state) && / closed without a merge - /.test(q.data.title ?? '');
  if (!rows.some(r => ended(r) || r.pr)) return [];
  const byId = new Map(rows.map(r => [r.id, r])), out = [];
  for (const q of open) {
    if (q.data?.owner_only && !q.data.deliverable) continue;
    // Q-b-75: a question naming an open deliverable beside a landed one still asks about the open one - it goes when all it names landed
    const named = q.data?.deliverable ? [byId.get(q.data.deliverable)].filter(Boolean) : rows.filter(x => names(q, x) && ofLane(q, x));
    const back = q.data?.deliverable ? byId.get(q.data.deliverable) : null, r = reopened(q, back) ? back : named.length && named.every(ended) ? named[0] : null;
    if (!r) continue;
    const why = reopened(q, r) ? `PR #${r.pr.number ?? '?'} is open again` : r.dropped ? `${r.id} is dropped: nothing left to ask` : `${landedWhy(r)}: ${r.id} ${r.branch} is on main, nothing left to ask (withdrawn by the tick)`;
    if (!dry) try { record(stateDir, { kind: 'question', ev: 'withdraw', id: q.id, by: 'checkin', data: { why } }, { views: project.views || {}, ...(now ? { now } : {}) }); }
    catch (e) {
      // The latch already reports a held ruling's refused withdrawal. Leave it to the holder and close the other questions.
      if (q.data.ruling && e instanceof RecordError && e.code === HELD_EXIT) continue;
      throw e;
    }
    out.push({ q: q.id, dlv: r.id, why });
  }
  return out;
}

// ---------- DLV-MERGED-TRUTH: the tick latches merges, and asks / applies the 'cannot tell' rulings ----------
// pr-ask S4 (DEC-a-706): Norn's last ask for GitHub auto-merge of each PR, by URL: { head (the PR head it was for), on, why (GitHub's
// refusal) | null, merge_state (the cached mergeStateStatus it was asked at, the tick's tries), at }. Written by merge-land and the tick
// (mergeland.mjs), read by the rows; the tick asks a refusal again on a new head, once the PR can merge now, or an hour later (autoMergeOpen)
export const AUTO_FILE = 'deliverables-automerge.json';
// read through the request snapshot (fsnap.mjs): the dashboard's lane world reads it per request (prRows), primed with deliverables-pr.json
export const readAutoTries = stateDir => readJsonS(path.join(stateDir, AUTO_FILE)) ?? {};
export function noteAutoTry(stateDir, url, t) {
  let had = {}; try { had = JSON.parse(fs.readFileSync(path.join(stateDir, AUTO_FILE), 'utf8')); } catch { /* none yet */ }   // the file as it is now, never a snapshot's copy: it is rewritten whole
  atomicWrite(path.join(stateDir, AUTO_FILE), JSON.stringify({ ...had, [url]: t }));
}
/** GitHub's word on a PR merge-land just opened, or found open, kept as latchMerged keeps its answers: the lane named the PR "state not read from GitHub
 *  yet" until the next tick asked, 7 to 8 min for each PR. It holds no checks and no review, so the next pass asks at once (opened) */
export function noteOpenPr(stateDir, { url, isDraft, autoMergeRequest }, head) {
  let all = {}; try { all = JSON.parse(fs.readFileSync(prFile(stateDir), 'utf8')); } catch { /* none yet */ }
  if (all[url]?.state === 'OPEN') return;
  atomicWrite(prFile(stateDir), JSON.stringify({ ...all, [url]: { at: new Date().toISOString(), state: 'OPEN', merged_at: null, merge_commit: null, review: null, closed_at: null, draft: !!isDraft, auto: !!autoMergeRequest, head, merge_state: null, checks: null, opened: true } }));
}
// an open PR is asked again at most every 10 min (the tick runs every 15); a merged answer is final. RM-b-69 S3: a CLOSED one too is asked
// again, as the owner may press GitHub's Reopen - only the row's last PR and only while its deliverable is not merged (notMerged), so a
// PR closed for good costs one `gh pr view` per 10 min until its deliverable lands or is dropped
const PR_TTL = 10 * 60e3;
export const RULING = { merged: 'merged', open: 'open' };   // the option keys of a ruling question

// ---------- road-hardening S2: a `git revert` on main, found by the tick ----------
// git writes "This reverts commit <sha>." into a revert's message - a `-m 1` revert of a merge and GitHub's revert PR, squashed or not, too
// (checked in a scratch repo); a hand-written "This reverts merge commit <sha9>" counts as well. Only the trailer: no tree is compared.
// Per repo, only the commits main gained since the last scanned sha (kept in its scan cache, deliverables-cache.json `reverts`): main did
// not move = no git call; moved = one `git log --grep`; a trailer that names no latched commit asks 2-4 more (rare).
const REVERT_RE = /This reverts (?:merge )?commit ([0-9a-f]{7,40})/g, REVERT_GREP = 'This reverts (merge )?commit [0-9a-f]{7,40}';
export const REVERT_ROW_H = 72;   // a possible revert stays a digest row this long after the tick found it (the check-in rules it or leaves it)
const shaIs = (a, b) => !!a && !!b && (a.length >= b.length ? a.startsWith(b) : b.startsWith(a));
const rowFresh = (w, now) => now - Date.parse(w.at) < REVERT_ROW_H * 3600e3;
/** the merged deliverables ([[it, merge_commit]]) a reverted commit x touches but does not name: a merge x whose side (x^1..x^2) holds the
 * merge commit = 'revert' (a `-m 1` revert of x drops it all); a commit x that came in by a deliverable's merge = 'partial' -> [{ it, kind, x, via }] */
function touched(repo, x, merged, main, git) {
  const p = (git(repo, ['rev-list', '--parents', '-n', '1', x], { allowFail: true }) || '').trim().split(' ');
  if (!p[0]) return [];
  const side = m => new Set((git(repo, ['rev-list', `${m[1]}..${m[2]}`], { allowFail: true }) || '').split('\n').filter(Boolean));
  if (p[2]) { const s = side(p); return merged.filter(([, m]) => s.has(m)).map(([it, m]) => ({ it, kind: 'revert', x: p[0], via: m })); }
  // the merge on main's first-parent line that brought x in (the oldest first-parent descendant of x); x on that line itself = no merge did
  const land = (git(repo, ['rev-list', '--parents', '--first-parent', '--ancestry-path', `${p[0]}..${main}`], { allowFail: true }) || '').trim().split('\n').at(-1).split(' ');
  if (!land[2] || land[1] === p[0]) return [];
  const s = side(land);
  return merged.filter(([, m]) => m === land[0] || (s.has(m) && isAncestor(repo, p[0], m, git))).map(([it, m]) => ({ it, kind: 'partial', x: p[0], via: m }));
}
/** road-hardening S2b: is the latched commit m all of its deliverable? A `how: git` latch holds the branch tip, not a merge, so a revert of
 * it can undo the last commit only. A merge commit = yes (a `-m 1` revert drops its whole side). A plain commit = yes only when the merge
 * that brought it into main brought in that one commit; on main's first-parent line (fast-forward, squash, rebase) git cannot tell where
 * the deliverable began -> { whole, n (the commits that came in with it) | null (cannot tell) } */
function wholeLatch(repo, m, main, git) {
  const rl = args => (git(repo, ['rev-list', ...args], { allowFail: true }) || '').trim();
  const p = rl(['--parents', '-n', '1', m]).split(' ');
  if (!p[0]) return { whole: false, n: null };
  if (p[2]) return { whole: true, n: null };
  const land = rl(['--parents', '--first-parent', '--ancestry-path', `${p[0]}..${main}`]).split('\n').at(-1).split(' ');
  if (!land[2] || land[1] === p[0]) return { whole: false, n: null };
  const side = rl([`${land[1]}..${land[2]}`]).split('\n').filter(Boolean);
  return { whole: side.length === 1 && side[0] === p[0], n: side.length };
}
/** the tick's revert scan (latchMerged, last): a revert of a deliverable's latched merge commit = `revert` { how: git } when that commit is
 * all of the deliverable (wholeLatch), else a digest row; a revert of that revert = `merged` { how: git }; a commit it touches but does
 * not name = a digest row (revertRows), never an event */
function scanReverts(stateDir, { mains = [], git, dlv, attempt, now, dry }) {
  const cache = readCache(stateDir), before = JSON.stringify(cache);
  for (const { repo, sha } of mains) {
    const r = ((cache[fwd(repo).toLowerCase()] ||= {}).reverts ||= { sha: null, rows: [] });
    if (r.sha === sha) continue;
    const log = range => git(repo, ['log', '--reverse', '-E', `--grep=${REVERT_GREP}`, '--format=%H%x1f%s%x1f%B%x1e', range], { allowFail: true });
    const out = (r.sha && log(`${r.sha}..${sha}`)) ?? log(sha);   // first scan, or the last scanned sha is gone (main rewritten): all of main
    if (out === null) continue;   // asked again next tick
    let complete = true;
    for (const c of out.split('\x1e')) {
      const [h, subj, body] = c.trimStart().split('\x1f');
      if (!h || !body) continue;
      for (const [, x] of body.matchAll(REVERT_RE)) {
        const mine = Object.values(loadDeliverables(stateDir)).filter(i => ['open', 'parked'].includes(i.state) && sameRepo(i.data.repo, repo));
        // already read (a lost cache scans again): the event that names this commit
        if (mine.some(i => i.history.some(e => (e.ev === 'revert' && e.data?.commit === h) || (e.ev === 'merged' && e.data?.merge_commit === h)))) continue;
        const hit = mine.find(i => shaIs(mergeLatch(i)?.merged?.data?.merge_commit, x));
        if (hit) {
          if (!attempt(hit.id, () => {
            const m = mergeLatch(hit).merged.data.merge_commit, w = wholeLatch(repo, m, sha, git);
            if (w.whole) dlv('revert', hit.id, { how: 'git', commit: h, why: subj }, `${h.slice(0, 9)} reverts its merge commit ${x.slice(0, 9)}`);
            else if (!r.rows.some(q => q.dlv === hit.id && q.commit === h)) r.rows.push({ dlv: hit.id, commit: h, reverted: m, at: new Date(now).toISOString(),
              why: `possible partial revert of ${hit.id}: ${h.slice(0, 9)} reverts ${m.slice(0, 9)}, its latched tip, ${w.n ? `one of the ${w.n} commits its merge brought in` : 'and git cannot tell if that is all of it'}` });
          })) complete = false;
          continue;
        }
        const back = mine.find(i => shaIs(mergeLatch(i)?.reverted?.data?.commit, x));
        if (back) {
          if (!attempt(back.id, () => dlv('merged', back.id, { how: 'git', merge_commit: h }, `${h.slice(0, 9)} reverts its revert ${x.slice(0, 9)}`))) complete = false;
          continue;
        }
        const merged = mine.flatMap(i => { const m = mergeLatch(i)?.merged?.data?.merge_commit; return m ? [[i, m]] : []; });
        for (const t of merged.length ? touched(repo, x, merged, sha, git) : []) if (!r.rows.some(w => w.dlv === t.it.id && w.commit === h))
          r.rows.push({ dlv: t.it.id, commit: h, reverted: t.x, at: new Date(now).toISOString(), why: t.kind === 'revert'
            ? `possible revert of ${t.it.id}: ${h.slice(0, 9)} reverts merge ${t.x.slice(0, 9)}, which brought in its merge commit ${t.via.slice(0, 9)}`
            : `possible partial revert of ${t.it.id}: ${h.slice(0, 9)} reverts ${t.x.slice(0, 9)}, a commit inside it (its merge ${t.via.slice(0, 9)})` });
      }
    }
    if (complete) r.sha = sha;   // retry failed writes even on an unchanged main; the commit check above skips successful ones
  }
  for (const c of Object.values(cache)) if (c?.reverts) c.reverts.rows = c.reverts.rows.filter(w => rowFresh(w, now));
  if (!dry) writeCache(stateDir, cache, before);
}
/** road-hardening S2: the possible reverts the tick found (scanReverts) in the last REVERT_ROW_H hours whose deliverable still reads merged ->
 * [{ dlv, commit, reverted, why, at }] (the digest's rows; a `revert` ruling ends the merged latch and the row) */
export function revertRows(stateDir, now = Date.now()) {
  const items = loadDeliverables(stateDir);
  return Object.values(readCache(stateDir)).flatMap(c => c?.reverts?.rows || []).filter(w => rowFresh(w, now) && items[w.dlv] && mergeLatch(items[w.dlv])?.merged);
}

/** the notices of the merges latchMerged just recorded (its rows; the tick and the beat pass theirs, the caller sends them: class merge), said when the work is on main and not when its PR
 *  opened. Not your own ruling, and not a merge older than a day: a latch after an outage, or the first pass over an old repo, is no news -> [{ title, body }] */
export function mergeNotices(stateDir, rows, { now = Date.now() } = {}) {
  const done = [...new Set(rows.filter(r => r.ev === 'merged').map(r => r.dlv))];
  if (!done.length) return [];
  const all = loadDeliverables(stateDir), runs = loadState(stateDir).items;
  return done.filter(id => mergeLatch(all[id])?.merged?.data?.how !== 'ruling').map(id => mergeNews(mergeRounds(all[id]), run => runs[run]?.data?.stage).at(-1))
    .filter(m => m && now - Date.parse(m.at) < DAY).map(m => ({ title: mergeWords(m), body: `${m.dlv} is on main${m.url ? `: ${m.url}` : ''}` }));
}

// ---------- one pass of the latch (latchMerged): what its steps share, then the steps in their order ----------
const lastDoneAt = it => { const e = lastEv(it, ['done', 'create']); return Date.parse(e?.data?.done_utc || e?.ts); };
// road-hardening S1: a PR GitHub still reports MERGED is no evidence once it is older than the newest revert (it is the merge that was reverted)
const lastRevertAt = it => { const e = lastEv(it, ['revert']); return e ? Date.parse(e.ts) : -Infinity; };
const notMerged = it => ['open', 'parked'].includes(it.state) && !mergeLatch(it)?.merged;
const mergeAsks = stateDir => Object.values(loadShared(stateDir, 'question').items).filter(x => x.kind === 'question' && x.data?.ruling && x.data?.deliverable);
/** the pass itself: its clock (t), what it says (out), the deliverables it failed on (failed) and its writers. A dry pass writes nothing and says the same */
function latchPass(stateDir, { project, git, now, nowMs, dry, write }) {
  const out = [], failed = {}, t = nowMs ?? (now ? now().getTime() : Date.now()), at = now ? { now } : {};
  const attempt = (id, fn) => {
    try { fn(); return true; }
    catch (e) {   // this deliverable's read or write failed: report it once, keep the others moving and retry next pass
      failed[id] ??= { state: e instanceof RecordError ? 'refused' : 'error', why: e?.message ?? String(e) };
      return false;
    }
  };
  // A hold reserves rulings for the holder. Git and GitHub facts belong to the launcher, like create, done and pr.
  const dlv = (ev, id, data, why) => {
    const by = ['pr', 'git', 'equivalent'].includes(data.how) ? 'launcher' : 'checkin';
    if (!dry) write(stateDir, { kind: 'deliverable', ev, id, by, data }, { views: false, ...at });
    out.push({ dlv: id, ev, why });
  };
  // Even two DONEs in the same second at the same tip are different generations. A changed record waits for the next pass.
  const latch = (it, data, why) => {
    if (dry) return dlv('merged', it.id, data, why);
    withDoneLock(stateDir, () => {
      if (loadDeliverables(stateDir)[it.id]?.history.at(-1).seq === it.history.at(-1).seq) dlv('merged', it.id, data, why);
    });
  };
  const q = (e, why) => { if (!dry) write(stateDir, { kind: 'question', by: 'checkin', ...e }, { views: project.views || {}, ...at }); out.push({ dlv: e.data.deliverable ?? e.dlv, ev: `question ${e.ev}`, why }); };
  return { stateDir, git, t, dry, out, failed, attempt, dlv, latch, q };
}
/** step 1: GitHub's answers about the PRs, kept in deliverables-pr.json, and the merges they show latched */
function latchPrs({ stateDir, git, t, dry, attempt, latch }, gh, fresh) {
  const cache = readPrs(stateDir), before = JSON.stringify(cache);
  const ask = (url, last = false) => {   // lane-outputs item 6: review and closedAt too, so the lane lists every PR as open / approved / merged / closed; pr-ask S4: draft, auto-merge, head; b86-gaps S1: merge state; pr-fix-first S1: its checks
    const c = cache[url];
    if (c && !((c.state === 'OPEN' || (last && (c.state === 'CLOSED' || (c.state === 'MERGED' && !c.head)))) && (fresh || c.opened || t - Date.parse(c.at) > PR_TTL))) return c;
    const r = gh(['pr', 'view', url, '--json', 'state,mergedAt,mergeCommit,reviewDecision,closedAt,isDraft,autoMergeRequest,headRefOid,mergeStateStatus,statusCheckRollup']);
    let j = null; try { j = r.code === 0 ? JSON.parse(r.out) : null; } catch { j = null; }
    if (!j?.state) return null;   // gh absent / offline / not logged in: asked again next tick
    return (cache[url] = { at: new Date(t).toISOString(), state: j.state, merged_at: j.mergedAt || null, merge_commit: j.mergeCommit?.oid || null, review: j.reviewDecision || null, closed_at: j.closedAt || null,
      draft: !!j.isDraft, auto: !!j.autoMergeRequest, head: j.headRefOid || null, merge_state: j.mergeStateStatus || null, checks: checksWord(j.statusCheckRollup) });
  };
  for (const it of Object.values(loadDeliverables(stateDir)).filter(notMerged)) attempt(it.id, () => {
    const p = lastEv(it, ['pr'])?.data;
    if (!p?.url) return;
    for (const h of it.history) if (h.ev === 'pr' && h.data?.url && h.data.url !== p.url) ask(h.data.url);   // the earlier rounds' PRs
    const c = ask(p.url, true);
    if (!c) return;
    const tip = lastEv(it, ['done', 'create'])?.data?.tip;
    if (c.state === 'MERGED' && c.merged_at && Date.parse(c.merged_at) >= lastDoneAt(it) && Date.parse(c.merged_at) > lastRevertAt(it)
      && tip && c.head && (tip === c.head || isAncestor(it.data.repo, tip, c.head, git)))
      latch(it, { how: 'pr', tip, pr: p.number ?? null, url: p.url, merged_at: c.merged_at, ...(c.merge_commit ? { merge_commit: c.merge_commit } : {}) }, `PR #${p.number ?? '?'} merged ${c.merged_at}`);
  });
  // a merge git found first is latched while the PR's kept answer still says OPEN, and nobody asked again: six rows of one project read "PR #133 open: merges when
  // its checks pass" for more than two weeks after GitHub merged them (3 to 22 December). One that stays open - its work landed another way - is asked for an hour, then once a day
  const stale = (c, m) => c?.state === 'OPEN' && (Date.parse(c.at) < Date.parse(m.ts) + 3600e3 || t - Date.parse(c.at) > DAY);
  for (const it of Object.values(loadDeliverables(stateDir))) { const m = mergeLatch(it)?.merged; if (m) for (const h of it.history) if (h.ev === 'pr' && stale(cache[h.data?.url], m)) attempt(it.id, () => ask(h.data.url)); }
  // Answers survive a failed append and are on disk before any ruling or git scan can fail.
  if (!dry && JSON.stringify(cache) !== before) atomicWrite(prFile(stateDir), JSON.stringify(cache));
}
/** step 2: the answered ruling questions, each written on its deliverable and applied */
function latchRulings({ stateDir, failed, attempt, dlv, q }) {
  const byId = loadDeliverables(stateDir);
  for (const x of mergeAsks(stateDir).filter(x => x.state === 'answered')) attempt(x.data.deliverable, () => {
    const it = byId[x.data.deliverable], choice = x.answer?.choice;
    if (failed[x.data.deliverable] || !Object.values(RULING).includes(choice)) return;   // free words, no option: the check-in reads them
    if (it && notMerged(it)) {
      if (choice === RULING.merged) dlv('merged', it.id, { how: 'ruling', q: x.id, why: String(x.answer.text || 'the owner ruled it merged').slice(0, 600) }, `${x.id}: the owner ruled it merged`);
      else dlv('still_open', it.id, { how: 'ruling', q: x.id, ...(x.answer.text ? { why: String(x.answer.text).slice(0, 600) } : {}) }, `${x.id}: the owner ruled it still open`);
    }
    q({ ev: 'apply', id: x.id, data: { refs: [x.data.deliverable] }, dlv: x.data.deliverable }, `${x.id} applied`);
  });
}
/** steps 3 and 4, per row of the listing: what git found merged is latched; one that cannot tell asks for its one ruling, one that can tell again withdraws it.
 *  items: the records as they stood before the listing asked git, so its answer never latches a DONE written meanwhile */
function latchRows({ stateDir, failed, attempt, latch, q }, items, rows) {
  const asked = mergeAsks(stateDir);
  for (const r of rows) attempt(r.id, () => {
    const it = items[r.id];
    if (!it || !['open', 'parked'].includes(it.state)) return;
    if (r.merged_how && !r.merge_latched)
      latch(it, { how: r.merged_how, ...(r.tip ? { tip: r.tip } : {}), ...(r.merge_commit ? { merge_commit: r.merge_commit } : {}) }, r.state_word);
    if (failed[r.id]) return;   // no ruling on incomplete evidence
    const openQ = asked.find(x => x.data.deliverable === r.id && x.state === 'open');
    if (r.state !== 'unknown') { if (openQ) q({ ev: 'withdraw', id: openQ.id, data: { why: `${r.id} is ${r.state_word}: no ruling needed (closed by the tick)` }, dlv: r.id }, `${openQ.id} withdrawn`); return; }
    if (it.state !== 'open' || openQ || asked.some(x => x.data.deliverable === r.id && Date.parse(x.created) >= lastDoneAt(it))) return;
    if (!r.lane) { failed[r.id] = { state: 'question not asked', why: NO_LANE(r.id) }; return; }
    q({ ev: 'create', data: rulingAsk(r) }, `asked: ${r.unknown_why}`);
  });
}
/** the ruling question of a row that cannot tell if it is merged */
function rulingAsk(r) {
  let title = `${r.id} ${r.branch}: cannot tell if merged - mark merged or still open?`;
  if (title.length > 120) title = title.slice(0, 119) + '~';
  const body = [`${r.id}: ${r.delivers}`, `Cannot tell if merged: ${r.unknown_why}.`,
    `repo ${r.repo}, branch ${r.branch}, tip at DONE ${String(r.done_tip ?? '-').slice(0, 9)}, lane ${r.lane ?? '-'}, DONE run ${r.run ?? '-'} (${r.done_utc})${r.pr ? `, PR ${r.pr.url}` : ''}.`].join('\n');
  return { title, lane: r.lane, body, class: 'iii', blocks: [], source: `deliverable ${r.id}`, deliverable: r.id, ruling: 'merged',
    options: [{ key: RULING.merged, text: 'Mark it merged: its work is on main (it leaves the Inbox and the merge backlog)', cost: 'none' },
      { key: RULING.open, text: 'Still open: its work is not on main yet (it reads DONE again and waits for a merge)', cost: 'stays in the backlog' }] };
}
/** the end of a pass: what failed, said when it is new. As in tickPaths: keep only this pass's failures. The tick and beat share the last state and words per deliverable */
function sayFailed({ stateDir, dry, out, failed }) {
  const file = path.join(stateDir, 'deliverables-latch.json'), before = readJsonS(file) ?? {};
  for (const [dlv, { state, why }] of Object.entries(failed))
    if (before[dlv]?.state !== state || before[dlv]?.why !== why) out.push({ dlv, ev: state, why });
  if (!dry && JSON.stringify(failed) !== JSON.stringify(before)) atomicWrite(file, JSON.stringify(failed));
}

/**
 * latchMerged(stateDir, { project, git, gh ((args) -> { code, out, err }) | null = no PR step, now (() => Date), nowMs, dry, fresh, record }) ->
 * [{ dlv, ev, why }] (written unless dry; refusals and errors only when new). The page polls never call this; they read what it wrote (deliverablesView).
 *  1. (latchPrs) an open / parked deliverable with a recorded PR and no merge latched since its last DONE: `gh pr view <url> --json
 *     state,mergedAt,mergeCommit,headRefOid,...` (cached in deliverables-pr.json; fresh = an open PR is asked past the cache: the beat saw main move)
 *     - merged at or after its last DONE, with that tip in the PR head = a `merged` event
 *     { how: pr, tip, pr, url, merge_commit, merged_at };
 *  2. (latchRulings) an answered ruling question: merged -> `merged`, open -> `still_open`, both { how: ruling, q }; the question is applied;
 *  3. (latchRows) a row git or the content check finds merged, nothing latched yet = a `merged` event { how: git | equivalent, tip };
 *  4. (latchRows) a row that cannot tell, open, never asked since its last DONE: ONE ruling question (mark merged / still open); an open ruling
 *     whose row can tell again is withdrawn.
 *  5. road-hardening S2: main's new commits whose message says "This reverts commit <sha>" (scanReverts): `revert` / `merged` { how: git }.
 */
export function latchMerged(stateDir, { project = {}, git = makeGit(), gh = null, now, nowMs, dry = false, fresh = false, record: write = record } = {}) {
  const p = latchPass(stateDir, { project, git, now, nowMs, dry, write });
  if (gh) latchPrs(p, gh, fresh);
  latchRulings(p);
  const items = loadDeliverables(stateDir), view = deliverablesView({ stateDir, project, now: p.t, git });
  latchRows(p, items, view.rows);
  scanReverts(stateDir, { mains: view.mains, git, dlv: p.dlv, attempt: p.attempt, now: p.t, dry });
  sayFailed(p);
  return p.out;
}

// ---------- META-DLV-R2: the rebase / resolve lane (Gas Town done_rebase.go, GT-4) ----------
const resolveDir = stateDir => path.join(stateDir, 'resolve');
// the live (running / queued) resolve run of a deliverable: its brief sits at <state>/resolve/DLV-n-*.md
export function liveResolve(stateDir, id) {
  const pre = fwd(path.join(resolveDir(stateDir), id + '-')).toLowerCase();
  return Object.values(loadState(stateDir).items).find(i => i.kind === 'run' && LIVE.includes(i.state) && fwd(i.data?.brief).toLowerCase().startsWith(pre)) || null;
}
// the branch's worktree: a linked worktree that has it checked out, else a new sibling of the repo (made at dispatch)
function resolveWorktree(repo, branch, lane, git) {
  const w = branchWorktree(repo, branch, git);
  if (w) return { ...w, exists: true };
  const p = fwd(path.join(path.dirname(repo), `${path.basename(repo)}-resolve-${String(lane).replace(/[^\w.-]+/g, '-')}`));
  return { path: p, exists: fs.existsSync(p) };
}

/**
 * A DONE deliverable that conflicts with main, or is more than resolve_behind commits behind, gets a ready resolve brief and the
 * `norn run` argv that dispatches it (its own worktree, one writer, --queue). Native-touching branches are refused: controller /
 * door work. Returns { refused } | { id, why, brief, notes, worktree, create_worktree, run (argv after `meta`) }.
 * opts: { project, nowMs, git, executor (default claude) }
 */
export function resolveDeliverable(stateDir, id, { project = {}, nowMs = Date.now(), git = makeGit(), executor = 'claude' } = {}) {
  const cfg = deliverableConfig(project);
  const row = deliverablesView({ stateDir, project, now: nowMs, git }).rows.find(r => r.id === id);
  if (!row) return { refused: `${id} does not exist` };
  if (!row.lane) return { refused: `${id} has no lane: a resolve run runs on a lane (rule it by hand)` };   // no-shim S3d: never its branch's last segment
  if (row.dropped) return { refused: `${id} is dropped (${row.dropped.why}): nothing to resolve` };
  if (row.state !== 'done') return { refused: `${id} is ${row.state}: nothing to resolve` };
  if (row.superseded) return { refused: `${id} is superseded by ${row.superseded.by}: nothing to resolve` };
  if (row.native) return { refused: `${id} ${row.branch} is native-touching (${row.native_files.join(', ')}): its rebase / resolve is controller / door work (the door flow), not a resolve run` };
  if (!row.resolve) return { refused: `${id} ${row.branch}: nothing to resolve (merge rehearsal ${rehearsalWord(row) || 'unknown'}, ${row.behind ?? '?'} behind, limit ${cfg.resolve_behind})` };
  if (row.branch_exists === false) return { refused: `${id} ${row.branch}: the branch is gone (only its recorded tip is left)` };
  const live = liveResolve(stateDir, id);
  if (live) return { refused: `${id} already has a live resolve run ${live.id} (${live.state}); one writer per deliverable` };
  const { lane } = row;
  const wt = resolveWorktree(row.repo, row.branch, lane, git);
  if (wt.inMain) return { refused: `${id} ${row.branch} is checked out in the main checkout ${row.repo}: a resolve run needs its own worktree` };
  const mainSha = (git(row.repo, ['rev-parse', '--verify', '--quiet', cfg.main], { allowFail: true }) || '').trim();
  const tag = `${String(row.tip).slice(0, 7)}-${mainSha.slice(0, 7)}`;
  fs.mkdirSync(resolveDir(stateDir), { recursive: true });
  const brief = fwd(path.join(resolveDir(stateDir), `${id}-${tag}.md`)), notes = fwd(path.join(resolveDir(stateDir), `${id}-${tag}-NOTES.md`));
  const files = row.rehearsal && !row.rehearsal.clean ? row.rehearsal.files : [];
  const R = cfg.remote, M = cfg.main, B = row.branch;
  // MAIL-a-253: the Ready lines policy.dod.ready = refuse asks for. Scope = the branch's changes + the rehearsal's conflicts; Tests = what the
  // impact map says covers them, else the changed test files, else `none` (the form parseReady takes for a brief with no tests)
  const diff = git(row.repo, ['diff', '--name-only', `${M}...${row.tip}`], { allowFail: true });
  if (diff === null) return { refused: `${id} ${B}: git diff --name-only ${M}...${String(row.tip).slice(0, 9)} failed: no Scope for the resolve brief` };
  const scope = [...new Set([...diff.split(/\r?\n/).map(fwd).filter(Boolean), ...files])];
  const mapped = testsFor(readJsonS(path.join(stateDir, 'tests', IMPACT_FILE)), scope).tests;
  const tests = mapped.length ? mapped : scope.filter(f => classify(f) === 'test');
  const text = [
    `# task RESOLVE ${id} - bring ${B} up to ${M} (${row.resolve.why})`, '',
    `Deliverable ${id}: ${row.delivers}`,
    `Repo ${row.repo}, branch ${B} at ${String(row.tip).slice(0, 9)}; ${row.behind ?? '?'} behind / ${row.ahead ?? '?'} ahead of ${M} ${mainSha.slice(0, 9)}. Lane ${lane}, DONE run ${row.run ?? '-'}.`,
    `Merge rehearsal (git merge-tree --write-tree ${M} <tip>): ${files.length ? 'conflicts in ' + files.join(', ') : 'clean'}.`,
    `YOUR worktree ${wt.path} (yours alone: one writer), on branch ${B}.`, '',
    'Do:',
    `1. \`git fetch ${R}\`, then bring the worktree to the pushed tip: \`git merge --ff-only ${R}/${B}\`.`,
    `2. \`git merge ${R}/${M}\` into the branch - a merge, not a rebase: the branch is pushed and may be consumed, so no force-push.`,
    "3. Resolve every conflicting path keeping BOTH intents (main's newer code + the branch's own change); never drop a side to make it apply.",
    "   A conflict that needs a design choice outside the branch's own change: stop (`norn done --outcome stopped --why \"<why>\"`) with the paths and both sides.",
    "4. Run the covering tests of the touched files under the repo's CLAUDE.md / AGENTS.md rules; a new red is a stop, never a loosened test.",
    `5. Commit the merge (\`merge: ${M} into ${B} (resolve ${id})\`), push \`${R} ${B}\` - no force-push. Do not merge to ${M}; touch no other branch.`,
    `NOTES ${notes}: what conflicted, how each path was resolved, the tests run. End with \`norn done\` (or \`--outcome stopped --why "<why>"\`): a resolve run never hands off - what you cannot finish, abort the merge and end stopped.`, '',
    `Scope: ${scope.join(', ')}`,
    `Tests: ${tests.length ? tests.join(', ') : 'none - no test covers the changed files and the branch changed no test file'}`,
    `Done: ${M} merged into the branch ${B} with no conflict markers left, the covering tests green, the merge commit pushed.`, ''].join('\n');
  fs.writeFileSync(brief, text);
  const run = ['run', '--executor', executor, '--lane', lane, '--brief', brief, '--worktree', wt.path, '--notes', notes, '--stage', 'resolve', '--queue'];
  return { id, why: row.resolve.why, brief, notes, worktree: wt.path, create_worktree: wt.exists ? null : { repo: row.repo, branch: B, remote: R }, run };
}

// the resolve run's worktree when it does not exist yet: the local branch if there is one, else a tracking branch off the remote
export function createResolveWorktree(wtPath, { repo, branch, remote }, git = makeGit()) {
  const local = git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + branch], { allowFail: true });
  git(repo, local ? ['worktree', 'add', wtPath, branch] : ['worktree', 'add', '--track', '-b', branch, wtPath, `${remote}/${branch}`]);
}
