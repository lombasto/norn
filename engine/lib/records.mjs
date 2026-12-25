// Records core (META-GENERAL-DESIGN section 3): append-only JSONL event logs, one validated writer, state = fold of events.
// records.jsonl holds question / decision / directive / lane; runs.jsonl holds run (D3). Node built-ins only.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runSteps, runStepsAsync } from './steps.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import os from 'node:os';
import path from 'node:path';
import { readText, readTextA, readdirS, readdirA, readJsonS, snap, newSnap, prime, forget } from './fsnap.mjs';
import { endsWhole, mendTail } from './jsonl.mjs';
import { heldEntry, memo, wrote, plainRead } from './livestate.mjs';
import { recordViewSet, writeViewSet, writeViewSetAsync } from './views.mjs';
import { ownerPickGuard, carriesOwnerPick, ownerWordsOf, choiceKeyOf } from './qreconcile.mjs';
import { ownerOnlyRefusal, OWNER_ONLY_EXIT } from './checkinguards.mjs';
import { checkinBelow, checkinJudged, replayScoresOf, claudeRank } from './floor.mjs';
import { running } from './procs.mjs';
import { NID, idNum, idHome } from './nid.mjs';   // the one id rule (its own module: the browser loads it too)
import { before, LIVE } from './runchain.mjs';   // the one list of what a run continues (the mailbox reads it) and of the live states (the mail guard)
import { unanswered, seenFresh, closingOf } from './qthread.mjs';

// worker (META-GTP-MAIL): a supervised run speaking for itself (META_RUN_ID) - only mail events allow it; tick (lifecycle.mjs): the
// tick archiving a lane by its rules - only the lane archive allows it
export const ROLES = ['owner', 'controller', 'checkin', 'launcher', 'dashboard', 'migration', 'status', 'worker', 'tick'];
export const OWNER = ['owner', 'dashboard']; // the dashboard's buttons act for the owner
const CK = ['controller', 'checkin'];
const MAILERS = ['worker', ...CK];

// shape: a missing or malformed value, an unknown kind / event / role - the command line's fault, so the CLI shows its usage (the flags);
// without it a RecordError is a refusal by state, role, existence or the current options: the error alone (inbox-thread S1b, clierr.mjs)
export class RecordError extends Error {
  constructor(message, code = 2, { shape = false } = {}) { super(message); this.code = code; this.shape = shape; }
}
const fail = msg => { throw new RecordError(msg, 2); };
const bad = msg => { throw new RecordError(msg, 2, { shape: true }); };

// kind -> { prefix, file, initial, events: { ev: { from: [states] | null (create), to: state | null (flag), roles } } }
export const KINDS = {
  question: { prefix: 'Q-', file: 'records', events: {
    // lane-outputs item 9: the launcher (a run's supervisor) posts the asks its run's notes make of the owner (runasks.mjs)
    create: { from: null, to: 'open', roles: [...CK, 'launcher'] },
    answer: { from: ['open'], to: 'answered', roles: OWNER },
    apply: { from: ['answered'], to: 'applied', roles: CK },
    supersede: { from: ['open', 'answered'], to: 'superseded', roles: CK },
    withdraw: { from: ['open'], to: 'withdrawn', roles: CK },
    reopen: { from: ['answered', 'applied', 'superseded', 'withdrawn'], to: 'open', roles: OWNER },
    // INBOX-REPLIES: the thread on an open Q. say = the owner's typed message ({ text, via }): a message to the controller, never a
    // ruling - the Q stays open. reply = the controller's / check-in's answer in the thread ({ text, options?, recommend?, propose? }):
    // options revises the list (shown in the thread), propose { key?, text } = a ruling from the owner's words the owner confirms with
    // one tap (an answer naming the reply's seq in `ruling`). Only an answer closes the Q (qthread.mjs reads the thread).
    // inbox-thread S2 ("close with a comment"): a reply also stands on an answered / applied Q - the closing note, text only (a
    // revision of a closed Q is the owner's reopen); a decision that closes the Q carries it in the same act (data.reply).
    say: { from: ['open'], to: null, roles: OWNER },
    reply: { from: ['open', 'answered', 'applied'], to: null, roles: CK },
    // inbox-thread S3 (one answerer): seen = "I took this message and answer it" ({ seq: the owner's waiting say, until ISO: the lease,
    // now + policy.inbox.seen_min, SEEN_MIN when the writer gives none}). While it is fresh another writer's reply or seen on the thread
    // is refused with exit 5 (HELD_EXIT), as a held lane's; the holder's reply ends it (qthread.mjs seenOf), the clock at `until`.
    // S7 (the kept closed thread): the owner's seen = his read receipt ("Got it") on the reply that closed his thread on an answered /
    // applied Q ({ seq: that reply, qthread.mjs closingOf }, no lease); it lets the Inbox move the Q to Resolved. The check is by role.
    seen: { from: ['open', 'answered', 'applied'], to: null, roles: [...CK, ...OWNER] },
  } },
  decision: { prefix: 'DEC-', file: 'records', events: {
    create: { from: null, to: 'in-force', roles: [...CK, ...OWNER] },
    overrule: { from: ['in-force'], to: 'overruled', roles: OWNER },
    supersede: { from: ['in-force'], to: 'superseded', roles: CK },
    // META-Q-RECONCILE R1: "this DEC is not the answer to Q-n" ({ q, why? }) - the digest / Inbox stop pointing Q-n at it
    notanswer: { from: ['in-force', 'overruled', 'superseded'], to: null, roles: [...CK, ...OWNER] },
  } },
  directive: { prefix: 'DIR-', file: 'records', events: {
    create: { from: null, to: 'active', roles: OWNER },
    done: { from: ['active'], to: 'done', roles: [...CK, ...OWNER] },   // the owner's tap too: the last verdict on a Fix all closes it (POST /api/fixresult)
    supersede: { from: ['active'], to: 'superseded', roles: [...CK, ...OWNER] },
    revoke: { from: ['active'], to: 'revoked', roles: OWNER },
  } },
  lane: { prefix: 'L:', file: 'records', events: {
    create: { from: null, to: 'active', roles: [...CK, ...OWNER] },   // META-OOTB F-1: the owner opens a lane (norn lane new, the dashboard's first task)
    park: { from: ['active'], to: 'parked', roles: CK },
    unpark: { from: ['parked'], to: 'active', roles: [...CK, 'launcher'] },   // launcher: only for the stage that overtook the park (check below, reopens)
    done: { from: ['active', 'parked'], to: 'done', roles: CK },
    // lifecycle.mjs: the check-in archives an idle / stopped lane (CHECKIN.md 2j); the tick its orphan / landed / merged-and-old ones
    archive: { from: ['active', 'parked', 'done'], to: 'archived', roles: [...OWNER, ...CK, 'tick'] },
    unarchive: { from: ['archived'], to: 'active', roles: [...OWNER, 'controller', 'launcher'] }, // launcher only with this lane's live run (check below)
    // META-CONTROLLER C4 (SPEC sec. 2): a hold (a lease) - { until ISO, holder?, why?, via? }; a later claim extends it, release ends it,
    // the clock ends it at `until`. While held, a check-in write on the lane is refused with exit 5 (HELD_EXIT). Never a check-in's.
    claim: { from: ['active', 'parked'], to: null, roles: ['controller', ...OWNER] },
    release: { from: ['active', 'parked', 'done', 'archived'], to: null, roles: ['controller', ...OWNER] },
  } },
  // controller-window H4: a timed promise of the controller ("re-evaluate in about 6 hrs") - { at ISO UTC, text, via }. In records.jsonl,
  // the log the chat's wake watches: the tick's fire ({ at, text }) is one wake event of the chat (chatevents.mjs), and open -> fired
  // makes it once. Home-local (not in SHARED_KINDS): each home's tick fires its own chat's reminders
  reminder: { prefix: 'REM-', file: 'records', events: {
    create: { from: null, to: 'open', roles: ['controller', ...OWNER] },
    fire: { from: ['open'], to: 'fired', roles: ['tick'] },
    cancel: { from: ['open'], to: 'cancelled', roles: ['controller', ...OWNER] },
  } },
  run: { prefix: 'RUN-', file: 'runs', events: {
    start: { from: null, to: 'running', roles: ['launcher'] },
    // from lost too: a stalled supervisor that ends after the sweep called it lost, and the sweep's own end of a dead lost run (lost.mjs endLost)
    end: { from: ['running', 'lost'], to: 'exited', roles: ['launcher'] },
    lost: { from: ['running'], to: 'lost', roles: ['launcher', 'status'] },
    // a run lost for a STALE heartbeat (a stall, never a certain death) whose heartbeat came back with its supervisor alive: running
    // again (sweepLost). Without it the run's own `end` (from running only) was refused - no result, no deliverable, no hand-off resume
    alive: { from: ['lost'], to: 'running', roles: ['launcher', 'status'] },
    kill: { from: ['running'], to: 'killed', roles: [...OWNER, 'controller'] },
    // the supervisor's auto-resume verdict after a HANDOFF exit: { next: RUN-n } or { refused: why } (design 5); META-CATCH S1: the
    // same verdict on a run lost for a certain death (relaunch.mjs relaunchLost)
    resume: { from: ['exited', 'lost'], to: null, roles: ['launcher'] },
    // META-CHECKIN-DIET R1: the launcher reviews a ROUTINE end itself ({ refs, routine, why[, queued, brief] }: checkins.mjs)
    review: { from: ['exited', 'lost', 'killed'], to: null, roles: ['checkin', 'controller', 'launcher'] },
    // META-GT12 queue: a run waiting for a cap slot (all start fields + not_before); filled by the launcher ({ next: RUN-m }) or withdrawn
    queue: { from: null, to: 'queued', roles: ['launcher'] },
    fill: { from: ['queued'], to: 'filled', roles: ['launcher'] },
    // META-AUTONOMY R1: the check-in withdraws a QUEUED run itself (a kill stays owner / controller); { why, next? } - next = its re-queue (norn requeue)
    withdraw: { from: ['queued'], to: 'withdrawn', roles: [...OWNER, ...CK, 'launcher'] },
    // META-AUTONOMY R1: a queued run's after: list swapped (norn requeue rewires a dependant onto the re-queued run): { after, why, from, to }
    rewire: { from: ['queued'], to: null, roles: [...OWNER, ...CK] },
    // META-AUTONOMY R1: no silent withdraw - the fill holds a run whose condition can no longer be met: { why } | { cleared: true }
    hold: { from: ['queued'], to: null, roles: ['launcher'] },
    // META-AUTONOMY R1: a ruling 'its work counts as merged on main' (git cannot see it): { why, sha? } - after.mjs honours it
    landed: { from: ['exited', 'filled', 'lost', 'killed', 'withdrawn'], to: null, roles: [...OWNER, ...CK] },
    // run-closure S3: a ruling 'its work is given up' ({ why, refs }): closure.mjs reads it as dropped; refused on a live run and on one that
    // ended DONE (finished work lands or is dropped as a deliverable). Nothing is deleted: the commits stay on the branch
    drop: { from: ['exited', 'lost', 'killed'], to: null, roles: [...OWNER, ...CK] },
    // run-closure S3 (S1's migration): the start commit of an ended run that had none recorded ({ base }); fold puts it on data.base
    base: { from: ['exited', 'lost', 'killed'], to: null, roles: ['migration'] },
    // usage-context S7a: the per-model split of an ended run that had none recorded ({ models, model }: harness/claude.mjs modelSplit of its
    // final JSON); fold puts both on end, as a run ended since then records them
    models: { from: ['exited', 'lost', 'killed'], to: null, roles: ['migration'] },
    // RM-37: the owner's safe pause of a running work run ({ mail: MAIL-n, why? }): the urgent order went out; its HANDOFF end is paused (pause.mjs)
    pause: { from: ['running'], to: null, roles: [...OWNER, 'controller'] },
    // META-CHECKIN-GUARDS R1: a guard refused a move of this (running) run ({ guard: busy | owner-only, why, lane, stage?, answers? })
    refuse: { from: ['running'], to: null, roles: ['launcher'] },
    // DWARVES S2 R7: the merge step went red on a deliverable this run made ({ dlv, gate, sha }: a landing's red
    // gate); one event per red, so the run's history counts them (runstats.mjs)
    red: { from: ['exited', 'lost', 'killed'], to: null, roles: ['launcher'] },
  } },
  // DELIVERABLES-SPEC 1: a lane's / DONE run's branch followed to main and the install. Its own file (deliverables.jsonl), so
  // loadState / `rec list` stay as they were. DONE / MERGED / INSTALLED are derived (dlvmerge.mjs dlvMerged); a MERGED answer is
  // latched by a `merged` event (DLV-MERGED-TRUTH), so a deleted branch or a rebased landing never turns it back into DONE.
  deliverable: { prefix: 'DLV-', file: 'deliverables', events: {
    create: { from: null, to: 'open', roles: ['launcher', ...CK] },
    done: { from: ['open', 'parked'], to: null, roles: ['launcher', ...CK] },          // a later DONE run on the same branch
    park: { from: ['open', 'parked'], to: 'parked', roles: [...CK, ...OWNER] },       // with the owner's reason; resurfaces after 7 d
    unpark: { from: ['parked'], to: 'open', roles: [...CK, ...OWNER] },
    // META-GTP-MERGEQ piece 0: the work landed another way (another DLV, or a port commit): terminal, never resurfaces
    supersede: { from: ['open', 'parked'], to: 'superseded', roles: [...CK, ...OWNER] },
    // RM-b-69: the owner does not want the work on main { why, q? }: terminal - ended, NOT landed (never asked, merged or listed again)
    drop: { from: ['open', 'parked'], to: 'dropped', roles: [...CK, ...OWNER] },
    // RM-7: norn merge-land opened (or found open) the branch's PR to main: { url, number, repo, head, base, merge, run? }
    pr: { from: ['open', 'parked'], to: null, roles: ['launcher', ...CK] },
    // DLV-MERGED-TRUTH: its work is on main { how: pr | git | equivalent | ruling, tip?, pr?, url?, merge_commit?, merged_at?, why?, q? };
    // the tick latches it (a merged PR, git, the content check) or the owner rules it. A later `done` reopens the question.
    merged: { from: ['open', 'parked'], to: null, roles: ['launcher', ...CK, ...OWNER] },
    // DLV-MERGED-TRUTH: the owner's ruling "still open" on a deliverable Norn cannot tell is merged { why?, q? }: it reads DONE again
    still_open: { from: ['open', 'parked'], to: null, roles: [...CK, ...OWNER] },
    // road-hardening S1: its merge was reverted on main { how: git | ruling, commit (the revert; required for git), why? }: it reads DONE
    // again (git ancestry still says merged: a revert removes no history). A later `done` or `merged` decides again, by order alone.
    revert: { from: ['open', 'parked'], to: null, roles: ['launcher', ...CK, ...OWNER] },
    // hand-landing H1b (DIAG G1 option A; Bors r+ / r-): the controller's verdict on the tip it reviewed { tip (the row's done_tip), why }
    // (why required for refuse). dlvmerge.mjs verdictOf: accept counts at the reviewed DONE tip, even on a held lane. Refuse holds
    // until acceptance at a newer DONE tip, whatever merge.review says. Never a check-in's.
    accept: { from: ['open', 'parked'], to: null, roles: ['controller', ...OWNER] },
    refuse: { from: ['open', 'parked'], to: null, roles: ['controller', ...OWNER] },
  } },
  // META-GTP-MAIL piece 1 (GT-PARITY-PLAN 2.7; Gas Town: mail = a bead with an assignee, internal/mail/router.go:214-225,1113-1179):
  // a message to RUN-n | lane:L | role:checkin | role:controller. Its own file (mail.jsonl), so loadState stays as is. deliver is
  // THE compare-and-set of delivery (queued -> delivered under the log's lock): a hook and an MCP reader racing for one mail =
  // one wins, the other is refused - the state machine, never a reader-side dedupe. nudge = the supervisor's one claim of an
  // urgent unacked mail (it resumes the run with the mail as its prompt). Owner asks stay Q records.
  mail: { prefix: 'MAIL-', file: 'mail', events: {
    create: { from: null, to: 'queued', roles: [...MAILERS, ...OWNER, 'tick'] },   // RM-37: the owner's pause order (pause.mjs); tick: lane-collide S1c's same-files / conflict mail
    deliver: { from: ['queued'], to: 'delivered', roles: ['launcher', ...MAILERS] },
    nudge: { from: ['queued', 'delivered'], to: 'delivered', roles: ['launcher'] },
    ack: { from: ['queued', 'delivered'], to: 'acked', roles: MAILERS },
  } },
  // META-ROADMAP S1 (SPEC sec. 1): a roadmap node RM-n (a theme or an item) in its own file (roadmap.jsonl). STRUCTURE only: title,
  // kind, parent, order (after), horizon, note, links, planned stages, caveat. Status is derived at read time (roadmap.mjs), never
  // an event or a field. Workers write none.
  item: { prefix: 'RM-', file: 'roadmap', events: {
    create: { from: null, to: 'open', roles: [...CK, ...OWNER] },
    edit: { from: ['open'], to: null, roles: [...CK, ...OWNER, 'tick'] },   // tick: lane-collide S1c's caveat fact (collidePass), undone by norn collide undo
    move: { from: ['open'], to: null, roles: [...CK, ...OWNER] },
    link: { from: ['open'], to: null, roles: [...CK, ...OWNER, 'launcher'] },
    unlink: { from: ['open'], to: null, roles: [...CK, ...OWNER, 'launcher'] },
    drop: { from: ['open'], to: 'dropped', roles: [...CK, ...OWNER] },
    reopen: { from: ['dropped'], to: 'open', roles: [...OWNER, 'controller'] },
    verdict: { from: ['open'], to: null, roles: [...CK, ...OWNER] },   // META-CATCH S2: a look verdict (pass | fail + image) on a look item
  } },
  // META-ADOPT A1 (meta-adopt SPEC sec. 4): a draft setup ADP-n of a project (adopt.jsonl); bulk (facts, drafts) in files beside it
  // (state/adopt/ADP-n/), events carry path + sha256. One open per project. A check-in may create and draft, never decide or apply.
  // apply: open -> applied when no part is left undecided (data.complete), else it stays open.
  proposal: { prefix: 'ADP-', file: 'adopt', events: {
    create: { from: null, to: 'open', roles: [...OWNER, ...CK] },
    answer: { from: ['open'], to: null, roles: [...OWNER, 'controller'] },
    draft: { from: ['open'], to: null, roles: ['launcher', ...OWNER, ...CK] },
    decide: { from: ['open'], to: null, roles: [...OWNER, 'controller'] },
    apply: { from: ['open'], to: d => (d.complete ? 'applied' : null), roles: [...OWNER, 'controller'] },
    close: { from: ['open'], to: 'closed', roles: [...OWNER, 'controller'] },
  } },
  // META-STANDING-CONTEXT R1 (DIR-21): "still true" for one paragraph of an instruction file (norn instructions confirm <file>#<anchor>):
  // { file, anchor, line?, head?, why? } in its own file (instructions.jsonl); the paragraph's age restarts, the file is never edited.
  confirm: { prefix: 'ICF-', file: 'instructions', events: {
    create: { from: null, to: 'confirmed', roles: [...OWNER, ...CK] },
  } },
  // META-GUARD R1 (DIR-23): a usage alarm on a live run (guard.mjs: runaway / over-handoff / tool-spam) in its own file (guard.jsonl):
  // { run, cls, why, lane?, cache_read?, turns?, ctx?, ratio? }. The check-in rules it ({ action: let-run | mail | stop, why }); the
  // watch closes it when the run ends. Never a kill by itself.
  guard: { prefix: 'GRD-', file: 'guard', events: {
    create: { from: null, to: 'open', roles: ['launcher', 'status', ...CK, ...OWNER] },
    rule: { from: ['open'], to: 'ruled', roles: [...CK, ...OWNER] },
    close: { from: ['open', 'ruled'], to: 'closed', roles: ['launcher', ...CK, ...OWNER] },
  } },
  // lane-collide S1b (SPEC 4A.6): a collision case COL-n in its own file (collide.jsonl) - history, never a verdict: the judge reads the
  // facts and the pair rulings (an allow action not undone). open { key (kind/grade:a>b, one case while the cause lasts), kind, grade,
  // verdict, door, a, b (a = ahead), item?, files (<= 20), files_n, why, recommended }; action { action, auto, args?, why? }; undo
  // { action (its history index), why }; outcome (S1c / S3: { closed_at, cause, ... }) closes it.
  collision: { prefix: 'COL-', file: 'collide', events: {
    open: { from: null, to: 'open', roles: ['launcher', 'tick', ...CK, ...OWNER] },
    action: { from: ['open'], to: null, roles: ['launcher', 'tick', ...CK, ...OWNER] },
    undo: { from: ['open'], to: null, roles: [...CK, ...OWNER] },
    outcome: { from: ['open'], to: 'closed', roles: ['launcher', 'tick', ...CK, ...OWNER] },
  } },
  // META-SLOP-A (SPEC 3.4.2): a slop finding waived - { rule, scope (a fingerprint or a path glob), why, until? } in its own file
  // (waivers.jsonl). The owner or the controller; a check-in only on the owner's word: { q: an answered Q } (waiverGuard - RUN-61 / RUN-68
  // left Q-1 "waive" unapplied for an hour, mailing the controller). Past `until` it no longer counts (derived, no event).
  waiver: { prefix: 'WVR-', file: 'waivers', events: {
    create: { from: null, to: 'active', roles: [...OWNER, ...CK] },
    revoke: { from: ['active'], to: 'revoked', roles: [...OWNER, 'controller'] },
  } },
};
// META-ROADMAP S1: a roadmap link is a kind:id term (the --after grammar); existence is checked by roadmap.mjs checkLinks
// lane-collide S1b: the kinds a case names (SPEC 2; any = a ruling on a whole pair) and the actions S1b records (SPEC 4A.1 hold, after, told; allow)
export const COLLIDE_KINDS = ['item', 'lead', 'goal', 'territory', 'resource', 'order', 'stale', 'any'];
export const COLLIDE_ACTIONS = ['hold', 'after', 'told', 'released', 'allow', 'caveat', 'claim-release', 'wait', 'narrow', 'part', 'ask', 'fold', 'ring'];   // S1c: the tick's stale corrections; S2a: the remedies (wait, narrow, part) and ask; S2b: fold; work-order W2: a ring release
export const HOME_RE = /^[a-z][a-z0-9]{0,7}$/;
const LANE_REF = '(?:[a-z][a-z0-9]{0,15}/)?[A-Za-z0-9][A-Za-z0-9_.-]*';   // a lane is <name> (this home's) or <home>/<name> (another home's, or a home's own in an address)
export const ITEM_LINK_RE = new RegExp(`^(?:dir:${NID('DIR')}|dec:${NID('DEC')}|q:${NID('Q')}|run:${NID('RUN')}|dlv:${NID('DLV')}`
  + `|lane:${LANE_REF}|branch:[A-Za-z0-9][A-Za-z0-9._/-]*|sha:[0-9a-f]{7,40}|doc:\\S.*)$`);
export const HORIZONS = ['now', 'next', 'later'];
// the current parent of an item record (create.parent, then the last move that set one)
export const itemParent = it => { const m = [...it.history].reverse().find(h => h.ev === 'move' && 'parent' in h.data); return m ? m.data.parent : it.data.parent ?? null; };
export const itemLinks = it => {
  let l = [...(it.data.links || [])];
  for (const h of it.history.slice(1)) {
    if (h.ev === 'link') for (const x of h.data.links || []) { if (!l.includes(x)) l.push(x); }
    if (h.ev === 'unlink') l = l.filter(x => !(h.data.links || []).includes(x));
  }
  return l;
};
// META-CATCH S2: an item's proof form and views from its edits (proof none clears the views, as roadmap.mjs folds it)
const itemLook = it => {
  let proof = null, views = [];
  for (const h of it.history) if (h.ev === 'edit') { if ('views' in h.data) views = h.data.views || []; if ('proof' in h.data) { proof = h.data.proof ?? null; if (!proof) views = []; } }
  return { proof, views };
};
const itemProof = it => itemLook(it).proof, itemViews = it => itemLook(it).views;
/** AS3 (RM-b-111): the pick rule of every door that posts a question (rec add question, norn_question_add): two or more options need
 *  exactly one of a recommendation and a stated "no recommendation" - owner_only too (it says who rules, not that no pick is due). form =
 *  { rec, none }: the door's own words for the two. -> the refusal, or null */
export function pickRefusal({ options = [], recommend, recommend_none: none }, form) {
  if (recommend && none !== undefined) return `${form.rec} and ${form.none}: give one`;
  return options.length >= 2 && !recommend && none === undefined ? `${options.length} options and no pick: give ${form.rec} (the one you would take) or ${form.none}` : null;
}
export const MAIL_BODY_MAX = 2048;   // bytes (UTF-8); a longer message goes in a body_file
// a mail goes to a run, lane:<lane> (lane:<home>/<name>) or role:<r> (role:<r>@<home>)
export const RUN_ID_RE = new RegExp(`^${NID('RUN')}$`);
export const MAIL_TO_RE = new RegExp(`^(${NID('RUN')}|lane:${LANE_REF}|role:(checkin|controller)(?:@[a-z][a-z0-9]{0,15})?)$`);
export const MAIL_VIA = ['hook', 'mcp', 'cli', 'chat'];   // chat: META-CONTROLLER C4, the NEWS block of the controller chat
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3', 'P4'];   // Gas Town's 0-4 (bd create); P2 = the default
export const normRepo = p => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** a --kind value: a kind name, or its record prefix (DIR = directive, as in DIR-7); unknown values come back as given */
export const kindNamed = k => Object.keys(KINDS).find(n => KINDS[n].prefix.replace(/[-:]$/, '') === k) ?? k;
export const kindOfId = id => {
  if (typeof id !== 'string') return null;
  if (id.startsWith('L:')) return 'lane';
  // META-GTP-FED piece 3: a node state dir names its records <PREFIX><node id>-n (RUN-wsl-3)
  for (const [k, d] of Object.entries(KINDS)) if (k !== 'lane' && new RegExp(`^${NID(d.prefix.slice(0, -1))}$`).test(id)) return k;
  return null;
};

export const recordsFile = (stateDir, kind = 'question') => path.join(stateDir, (KINDS[kind]?.file || 'records') + '.jsonl');
/** the machine's crew store (crew.mjs): <state_root>/crew/crew.jsonl, beside the state dirs */
export const crewFile = stateDir => path.join(path.dirname(path.resolve(stateDir)), 'crew', 'crew.jsonl');
// DWARF-NAMES: a run shows its dwarf's current name. Own runs: the crew store's last hire / rename name (a rename reaches every run the
// dwarf took); another home's runs: the dwarf_name its newest run carries (the copies hold no crew). A store that does not parse names none.
// DWARVES S3b: own runs also carry the dwarf's stored look as dwarf_look (the newest look event's config: data, drawn by the dashboard's
// cells.mjs - engine/lib draws nothing); another home's runs carry none, so they show no icon.
const crewDwarves = events => {
  const m = new Map();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const d = m.get(e.id) ?? {};
    if ((e.ev === 'hire' || e.ev === 'rename') && typeof e.data?.name === 'string') d.dwarf_name = e.data.name;
    if (e.ev === 'look' && e.data?.config && typeof e.data.config === 'object') d.dwarf_look = e.data.config;
    m.set(e.id, d);
  }
  return m;
};
const copyDwarves = runs => { const m = new Map(); for (const r of [...runs].sort((a, b) => String(a.created).localeCompare(String(b.created)))) if (r.data?.dwarf && r.data.dwarf_name) m.set(r.data.dwarf, { dwarf_name: r.data.dwarf_name }); return m; };
const withDwarves = (f, dw) => { for (const r of Object.values(f.items)) if (r.kind === 'run' && dw.has(r.data?.dwarf)) r.data = { ...r.data, ...dw.get(r.data.dwarf) }; return f; };
const ownDwarves = stateDir => { try { return crewDwarves(readEvents(crewFile(stateDir))); } catch { return new Map(); /* a store that does not parse: the runs keep the dwarf_name they started with, no icon (a launch refuses on it: crew.mjs readCrew) */ } };

// only a missing file is solo: one that does not parse is an integrity error (read as solo, new ids would lose the home prefix)
const idFile = (stateDir, file, re) => {
  const raw = readText(path.join(stateDir, file));   // snapshot-aware (recordAsync primes it); null = no such file
  if (raw === null) return null;
  let j;
  try { j = JSON.parse(raw); } catch { throw new RecordError(`${path.join(stateDir, file)}: not JSON - integrity error`, 1); }
  return typeof j?.id === 'string' && re.test(j.id) ? j : null;
};
// RM-46 S1a: <state>/home.json { id, bare_home } = a synced project's state dir (the cut writes it): new ids <P><id>-n, lanes
// L:<id>/<name>, branches norn/<id>/... No home.json = a solo dir: everything as before (a setting, not a fallback).
export function homeOf(stateDir) {
  const j = idFile(stateDir, 'home.json', HOME_RE);
  return j ? { id: j.id, bare_home: typeof j.bare_home === 'string' ? j.bare_home : null } : null;
}
export const idPrefix = stateDir => homeOf(stateDir)?.id ?? null;   // the prefix of a state dir's new ids: its home id, else none (a solo dir)
// A lane as typed (x = this home's lane, b/x = home b's) -> its id / mail address; In = the home id given (saves the read in a loop)
const laneRef = (name, h) => (h && !String(name).includes('/') ? `${h}/${name}` : String(name));
export const laneIdIn = (name, h) => 'L:' + laneRef(name, h);
export const laneId = (name, stateDir) => laneIdIn(name, homeOf(stateDir)?.id);
export const laneAddrIn = (name, h) => 'lane:' + laneRef(name, h);
/** a lane id -> the name as typed in this state dir (this home's lanes bare, another home's b/x) */
export const laneNameIn = (id, h) => { const n = String(id).replace(/^L:/, ''); return h && n.startsWith(h + '/') ? n.slice(h.length + 1) : n; };
export const laneName = (id, stateDir) => laneNameIn(id, homeOf(stateDir)?.id);
/** the lane a question or a decision names, as this home types it. Each home writes its own lanes bare: the lane x of a question of home a is a/x here, not this home's own x. The other home's lanes
 *  it can only write bare too (3.8), so x is the other home's once its own is given away, and where it has none: for a check-in or a controller (the pages write names that are no lane, slop-rules)
 *  and a lane made within a day (a name comes back). it: with no id (not written yet), this home's; home: homeOf's | null (a solo dir) */
export function laneHere(it, home, items) {
  const l = it.data?.lane, by = (it.id && homeOfId(it.id, home?.bare_home)) ?? home?.id, at = it.created ? Date.parse(it.created) : Infinity;
  if (!home || typeof l !== 'string') return l;
  if (!lanesOn.has(items)) lanesOn.set(items, new Set(Object.keys(items).filter(k => k.startsWith('L:')).map(k => homePart(k.slice(2)))));
  const own = items[laneIdIn(l, by)], means = x => x && (own ? gaveAway(own, x) && Date.parse(x.created) <= at : (!it.by || CK.includes(it.by)) && Date.parse(x.created) <= at + 864e5);
  return laneNameIn(laneIdIn(l, [home.id, ...lanesOn.get(items)].find(h => means(items[laneIdIn(l, h)])) ?? by), home.id);
}
const lanesOn = new WeakMap();   // a fold's items -> the homes with a lane in them
/** lane x's home gave it to the home of lane y, which has its name: before y was made x was put aside with words that name that home (a pause is not a gift), and never taken up again */
export const gaveAway = (x, y) => { const to = new RegExp(`\\bhome ${homePart(y?.id.slice(2))}\\b`, 'i'); return !!x && x.history.slice(x.history.findLastIndex(h => ['create', 'unpark', 'unarchive'].includes(h.ev)) + 1).some(h => ['park', 'archive'].includes(h.ev) && to.test(h.data?.why) && Date.parse(h.ts) <= Date.parse(y?.created)); };
export const roleAddrIn = (role, h) => `role:${role}${h ? '@' + h : ''}`;   // a role's mail address: role:checkin, or role:checkin@a in a home
export const roleAddr = (role, stateDir) => roleAddrIn(role, homeOf(stateDir)?.id);
// The next number of a kind: a home counts its own prefix (the bare home also its bare ids), so RM-47 and RM-a-47 never both
// exist; a solo dir: 1 + the max over every id of the kind
function nextNum(st, kind, home) {
  if (!home) return (st.next[kind] || 0) + 1;
  let n = 0;
  for (const i of Object.values(st.items)) if (i.kind === kind) { const h = idHome(i.id); if (h === home.id || (h === null && home.bare_home === home.id)) n = Math.max(n, idNum(i.id) || 0); }
  return n + 1;
}

// ---------- read ----------
// dash-speed S4: a log a state store follows (lib/livestate.mjs) is its parsed events (frozen: every reader shares them), and a log it
// found broken throws parseEvents' own error; no store holds it (the CLI): the read below, a new array each call
const fromStore = file => { const e = heldEntry(file); if (e?.broken) throw new RecordError(e.broken, 1); return e?.events; };
export function readEvents(file) {   // META-DASH-ASYNC R1: snapshot-aware (lib/fsnap.mjs): a lookup inside a primed dash request
  const held = fromStore(file); if (held) return held;
  const raw = readText(file);
  if (raw === null) return [];
  if (!inFlight(file, raw)) return parseEvents(file, raw);
  return withLock(lockOf(file), () => { forget(file); return parseEvents(file, readText(file) ?? ''); });
}
// An unlocked read can see another process's append half-copied (Linux copies a write page by page): a torn last line is read
// again once the writer's lock is free (record() appends + fsyncs under it). Torn under the lock, or under our own: a real integrity error.
const lockOf = file => file.replace(/\.jsonl$/, '.lock');
const heldLocks = new Set();   // the lock files this process holds now (withLock is not re-entrant)
const inFlight = (file, raw) => raw !== '' && !raw.endsWith('\n') && file.endsWith('.jsonl') && !heldLocks.has(lockOf(file));
/** a full disk or a power cut left a record log's last line half written: it ends at a whole line again (jsonl.mjs mendTail; the bytes stay in <log>.torn), under its lock.
 *  Every reader and writer refuses a log that ends in half a line, and then no project starts a run: the caps count the runs of all of them. -> [{ file, cut }] of the logs that lost a line */
export function mendLogs(stateDir) {
  const out = [];
  for (const file of new Set(Object.keys(KINDS).map(k => recordsFile(stateDir, k)))) {
    const cut = endsWhole(file) ? 0 : withLock(lockOf(file), () => { forget(file); return mendTail(file); });
    if (cut) out.push({ file: path.basename(file), cut });
  }
  return out;
}
/** the jsonl text of one records file -> its events (pure; the sync and the async reader share it) */
export function parseEvents(file, raw) {
  if (raw === '') return [];
  if (!raw.endsWith('\n')) throw new RecordError(`${file}: torn last line (no newline) - integrity error`, 1);
  return raw.slice(0, -1).split('\n').map((l, i) => {
    try { return JSON.parse(l); } catch { throw new RecordError(`${file}: line ${i + 1} is not JSON - integrity error`, 1); }
  });
}
/** META-DASH-ASYNC R1: readEvents on fs.promises (the dash server's request paths never block the event loop on a records read) */
export async function readEventsAsync(file) {
  const held = fromStore(file); if (held) return held;
  const raw = await readTextA(file);   // lands in the request snapshot: a readEvents of the same file is a lookup
  if (raw === null) return [];
  if (!inFlight(file, raw)) return parseEvents(file, raw);
  return withLockAsync(lockOf(file), async () => { forget(file); return parseEvents(file, (await readTextA(file)) ?? ''); });
}

// ---------- fold (pure) ----------
// kinds: the state machines to fold by (crew.mjs folds its own store's dwarf events with this fold)
export function fold(events, kinds = KINDS) {
  const acc = { seq: 0, next: {}, items: {} };
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) { acc.seq = Math.max(acc.seq, e.seq); applyEv(acc, e, kinds); }
  return acc;
}
// MAIL-28 (1): an event this table does not know (a newer writer's) still moves the state it names (its stamped `to`): a
// supervisor started before `alive` existed dropped it, read the run lost and refused its own end. No `from`: this reader cannot check it
const defOf = (e, kinds = KINDS) => kinds[e.kind]?.events[e.ev] ?? (kinds[e.kind] && typeof e.to === 'string' ? { to: e.to } : null);
// one event onto { next, items } (fold's step; foldHomes applies the same step, so one stream folds exactly as fold() does)
function applyEv({ items, next }, e, kinds = KINDS) {
  const def = defOf(e, kinds);
  if (!def) return;
  const h = { seq: e.seq, ts: e.ts, ev: e.ev, by: e.by, run: e.run ?? null, ...(e.via ? { via: e.via } : {}), ...(e.from_home ? { from_home: e.from_home } : {}), data: e.data ?? {} };
  if (def.from === null) {
    items[e.id] = { id: e.id, kind: e.kind, state: def.to, by: e.by, run: e.run ?? null, created: e.ts, updated: e.ts, data: e.data ?? {}, history: [h] };
    if (e.kind !== 'lane' && kinds[e.kind].prefix) next[e.kind] = Math.max(next[e.kind] || 0, idNum(e.id));   // a dwarf's id is its name: no counter
    return;
  }
  const it = items[e.id];
  if (!it) return;
  const to = typeof def.to === 'function' ? def.to(e.data ?? {}) : def.to;
  if (to) it.state = to;
  it.updated = e.ts;
  it[e.ev] = e.data ?? {};
  // INBOX-REPLIES: a reply that revises the options replaces the list (the create event keeps the first one; the thread shows each)
  if (e.kind === 'question' && e.ev === 'reply' && Array.isArray(e.data?.options)) {
    const keys = e.data.options.map(o => o.key), r = e.data.recommend ?? (keys.includes(it.data.recommend?.key) ? it.data.recommend : undefined);
    it.data = { ...Object.fromEntries(Object.entries(it.data).filter(([k]) => k !== 'recommend')), options: e.data.options, ...(r ? { recommend: r } : {}) };
  } else if (e.kind === 'question' && e.ev === 'reply' && e.data?.recommend) it.data = { ...it.data, recommend: e.data.recommend };
  if (e.ev === 'supersede' && e.data?.by) it.superseded_by = e.data.by;
  if (e.ev === 'rewire' && Array.isArray(e.data?.after)) it.data = { ...it.data, after: e.data.after };   // META-AUTONOMY R1
  if (e.kind === 'run' && e.ev === 'base' && e.data?.base) it.data = { ...it.data, base: e.data.base };   // run-closure S3: the migrated start commit
  if (e.kind === 'run' && e.ev === 'models' && e.data?.models) it.end = { ...it.end, models: e.data.models, model: e.data.model };   // usage-context S7a: the migrated split
  it.history.push(h);
}

// ---------- the merged fold of the homes (RM-46 S1d, multi-home SPEC 3.7) ----------
// SPEC 3.3 as data: the kinds every home sees (its log is published on home/<id>); the others stay on their machine
export const SHARED_KINDS = ['question', 'decision', 'directive', 'lane', 'item', 'mail', 'waiver'];
const homePart = s => String(s).match(/^([a-z][a-z0-9]{0,15})\//)?.[1] ?? null;
/** the home an id names: <P><h>-n, L:<h>/x; a bare legacy id belongs to bare_home */
export const homeOfId = (id, bare) => (String(id).startsWith('L:') ? homePart(String(id).slice(2)) : idHome(id)) ?? bare;
const homeOfAddr = (to, bare) => /^lane:/.test(to) ? homePart(to.slice(5)) ?? bare : /^role:/.test(to) ? String(to).match(/@([a-z][a-z0-9]{0,15})$/)?.[1] ?? bare : homeOfId(to, bare);
/** SPEC 3.4: the home whose log commits a record's transitions - a mail's addressee, else the home its id names */
export const primaryOf = (it, bare) => (it.kind === 'mail' ? homeOfAddr(it.data?.to ?? '', bare) : homeOfId(it.id, bare));
export const foldKey = (e, h) => [Date.parse(e.ts) || 0, h, e.seq];
export const keyBefore = (a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || a[2] - b[2];
/**
 * foldHomes(streams [{ home, events, relay? (the refusals in that home's relay.jsonl for this log) }], { bare_home, own }) -> { seq (own),
 * next (own prefix only), items (committed), pending { id: [ev + home] }, conflicts, integrity, events (committed, in fold order),
 * relayed ['home:seq'], newest { home: ms }, waits { id: { home, choice, ts, seq } } (an answer from `own` its primary has not committed yet),
 * refusals { id: { home, why, ts } } (an answer from `own` its primary refused) }: waits / refusals only for `own`'s questions, outside
 * `items`, so the owning home's view does not change until it commits (answer-pending, lib/qshown.mjs words them). Merge order (Date.parse(ts), home, seq), never reordered within a stream: every home
 * that folds the same streams gets the same view. A create counts only from the home its id names; a transition only from the
 * record's primary (else it is pending until the primary relays it, or refuses it: a conflict).
 */
export function foldHomes(streams, { bare_home = null, own = streams[0]?.home ?? null } = {}) {
  const S = streams.map(s => ({ home: s.home, evs: [...s.events].sort((a, b) => a.seq - b.seq), i: 0 }));
  const acc = { seq: 0, next: {}, items: {} }, pending = {}, conflicts = [], integrity = [], events = [], relayed = new Set(), newest = {};
  for (;;) {
    let s = null;
    for (const x of S) if (x.i < x.evs.length && (!s || keyBefore(foldKey(x.evs[x.i], x.home), foldKey(s.evs[s.i], s.home)) < 0)) s = x;
    if (!s) break;
    const e = s.evs[s.i++], h = s.home;
    if (h === own) acc.seq = Math.max(acc.seq, e.seq);
    newest[h] = Math.max(newest[h] ?? 0, Date.parse(e.ts) || 0);
    const def = defOf(e);
    if (!def) continue;
    if (def.from === null) {
      const w = homeOfId(e.id, bare_home);
      if (w !== h) { conflicts.push({ kind: 'foreign create', home: h, seq: e.seq, id: e.id, ev: e.ev, ts: e.ts, why: `${e.id} belongs to home ${w}: home ${h} may not create it` }); continue; }
    } else {
      const it = acc.items[e.id];
      if (!it) continue;   // as fold(): a transition on no record
      if (primaryOf(it, bare_home) !== h) { (pending[e.id] ||= []).push({ ...e, home: h }); continue; }
      if (def.from && !def.from.includes(it.state)) { integrity.push({ home: h, seq: e.seq, id: e.id, why: `${e.id} is ${it.state}; ${e.ev} needs ${def.from.join(' | ')} (skipped)` }); continue; }
      if (e.from_home) relayed.add(`${e.from_home.home}:${e.from_home.seq}`);
    }
    applyEv(acc, e);
    events.push(e);
  }
  const waits = {}, refusals = {};
  for (const [id, evs] of Object.entries(pending)) {
    const p = primaryOf(acc.items[id], bare_home), refused = new Map((streams.find(x => x.home === p)?.relay || []).map(r => [`${r.home}:${r.seq}`, r]));
    const mine = e => e.home === own && e.ev === 'answer' && acc.items[id].kind === 'question';
    const keep = evs.filter(e => {
      const k = `${e.home}:${e.seq}`, r = refused.get(k);
      if (relayed.has(k)) return false;
      if (r) {
        const c = { kind: 'refused', home: e.home, seq: e.seq, id, ev: e.ev, ts: r.ts, primary: p, why: `your ${e.ev} on ${id} was not applied on home ${p}: ${r.why}` };
        conflicts.push(c);
        if (mine(e)) refusals[id] = { home: p, why: c.why, ts: r.ts };
      } else if (mine(e)) waits[id] = { home: p, choice: e.data?.choice ?? null, ts: e.ts, seq: e.seq };
      return !r;
    });
    if (keep.length) pending[id] = keep; else delete pending[id];
  }
  const next = {};
  for (const it of Object.values(acc.items)) if (it.kind !== 'lane' && homeOfId(it.id, bare_home) === own) next[it.kind] = Math.max(next[it.kind] || 0, idNum(it.id));
  return { seq: acc.seq, next, items: acc.items, pending, conflicts, integrity, events, relayed: [...relayed], newest, waits, refusals };
}
// relay.jsonl rows { home, seq, file, id, ev, why, ts } of one log; a line that does not parse is skipped (the file is a home's own).
// dash-speed S5: a store's relay is its parsed lines (heldEntry, not fromStore: a bad line is skipped, never an integrity error; the
// lines before it stand), and the read through heldEntry makes relay a dependency of the memoised fold: a relay-only append folds anew
const relayRows = (f, file) => (heldEntry(f)?.events ?? (readText(f) ?? '').split('\n').flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; /* a torn or bad line: no row, the lines after it read on */ } })).filter(r => r?.file === file);
/** one shared log's streams in a synced dir: the own file first, then each <state>/homes/<h>/ copy (ASCII order); a copy that does
 * not parse is skipped with an integrity row, and so is what the fetch noted (<state>/sync/copy-integrity.json: a copy that was not an append) */
export function homeStreams(stateDir, home, file) {
  const streams = [{ home: home.id, events: readEvents(path.join(stateDir, file + '.jsonl')), relay: relayRows(path.join(stateDir, 'relay.jsonl'), file) }], integrity = [];
  for (const h of readdirS(path.join(stateDir, 'homes')).filter(d => d.isDirectory() && HOME_RE.test(d.name) && d.name !== home.id).map(d => d.name).sort()) {
    const dir = path.join(stateDir, 'homes', h);
    try { streams.push({ home: h, events: readEvents(path.join(dir, file + '.jsonl')), relay: relayRows(path.join(dir, 'relay.jsonl'), file) }); }
    catch (e) { integrity.push({ home: h, file, why: `the copy from home ${h} is skipped: ${e.message}` }); }
  }
  const noted = readJsonS(path.join(stateDir, 'sync', 'copy-integrity.json'));
  for (const r of Array.isArray(noted) ? noted : []) if (r?.file === file + '.jsonl') integrity.push({ home: r.home, file, why: r.why });
  return { streams, integrity };
}
/** a shared kind's log folded: in a synced dir (home.json) the fold of the own log + the copies, else fold() of the file */
export const loadShared = (stateDir, kind) => memo(`shared ${kind} ${path.resolve(stateDir)}`, () => foldShared(stateDir, kind));
function foldShared(stateDir, kind) {
  const home = homeOf(stateDir);
  if (!home) return fold(readEvents(recordsFile(stateDir, kind)));
  const { streams, integrity } = homeStreams(stateDir, home, KINDS[kind].file), v = foldHomes(streams, { bare_home: home.bare_home, own: home.id });
  return { ...v, integrity: [...integrity, ...v.integrity] };
}

// RM-46 S3 (SPEC 3.3): the read-only copies of the other homes' local kinds that publish one (run, deliverable) - homes/<h>/copy/<file>.jsonl,
// each folded alone (its home is its only writer). An item carries `home` and its lane as this home types it (b/x); a copy that does not parse is skipped.
const otherHomes = (stateDir, home) => readdirS(path.join(stateDir, 'homes')).filter(d => d.isDirectory() && HOME_RE.test(d.name) && d.name !== home.id).map(d => d.name).sort();
export const copyFile = (stateDir, h, kind) => path.join(stateDir, 'homes', h, 'copy', KINDS[kind].file + '.jsonl');
/** [item + home] of `kind` from every other home's copy; a solo dir has none */
export function copyItems(stateDir, kind) {
  const home = homeOf(stateDir), out = [];
  if (!home) return out;
  for (const h of otherHomes(stateDir, home)) {
    let f; try { f = fold(readEvents(copyFile(stateDir, h, kind))); } catch { continue; }
    if (kind === 'run') withDwarves(f, copyDwarves(Object.values(f.items)));
    for (const it of Object.values(f.items)) if (it.kind === kind) out.push({ ...it, home: h, data: { ...it.data, ...(typeof it.data?.lane === 'string' ? { lane: laneNameIn(laneIdIn(it.data.lane, h), home.id) } : {}) } });
  }
  return out;
}
/** copyItems on fs.promises: the copies primed into the request snapshot first (the dash server's GETs) */
export async function copyItemsAsync(stateDir, kind) {
  if (await readTextA(path.join(stateDir, 'home.json')) === null) return [];
  const hs = (await readdirA(path.join(stateDir, 'homes'))).filter(d => d.isDirectory() && HOME_RE.test(d.name)).map(d => d.name);
  await prime({ files: hs.map(h => copyFile(stateDir, h, kind)).filter(f => !heldEntry(f)) });   // dash-speed S5: a store's copies are memory
  return copyItems(stateDir, kind);
}

// a synced dir's view carries its pending events, conflicts and integrity rows (SPEC 3.7)
const joinFolds = (a, b) => ({ seq: a.seq, runs_seq: b.seq, next: { ...a.next, ...b.next }, items: { ...a.items, ...b.items },
  ...(a.pending ? { pending: a.pending, conflicts: a.conflicts, integrity: a.integrity, newest: a.newest, waits: a.waits, refusals: a.refusals } : {}) });
// META-DASH-ASYNC R1: inside a primed dash request the snapshot's fold (lib/fsnap.mjs) - a lib that folds again (limitgate, ...) reads nothing
// dash-speed S4: under a state store the fold is memoised by the versions of the logs it read (an append folds a NEW object)
export const loadState = stateDir => snap.getStore()?.folds.get(stateDir) ?? memo(`state ${path.resolve(stateDir)}`, () => joinFolds(loadShared(stateDir, 'question'), withDwarves(fold(readEvents(recordsFile(stateDir, 'run'))), ownDwarves(stateDir))));
async function homeFiles(stateDir) {
  const hs = (await readdirA(path.join(stateDir, 'homes'))).filter(d => d.isDirectory()).map(d => path.join(stateDir, 'homes', d.name));
  return [path.join(stateDir, 'relay.jsonl'), path.join(stateDir, 'sync', 'copy-integrity.json'),
    ...hs.flatMap(d => [path.join(d, 'records.jsonl'), path.join(d, 'relay.jsonl')])];
}
/** META-DASH-ASYNC R1: loadState on fs.promises (the two records files read concurrently on the threadpool; the same fold) */
// dash-speed S5: under a state store (the dashboard) its logs are memory: only what no store holds is primed, the fold is loadState's memo
export async function loadStateAsync(stateDir) {
  if (await readTextA(path.join(stateDir, 'home.json')) !== null && homeOf(stateDir)) {   // a synced dir: the copies primed, then the merged fold
    await prime({ files: [recordsFile(stateDir), recordsFile(stateDir, 'run'), crewFile(stateDir), ...await homeFiles(stateDir)].filter(f => !heldEntry(f)) });
    return loadState(stateDir);
  }
  // the store's fold, with what it does not hold clean primed first: a log this process just appended to (wrote(): dirty until the
  // next poll) is read plainly by loadState, so a refresher step that folds between a write and its poll read it sync (CI PR #643)
  if (heldEntry(recordsFile(stateDir, 'run'))) {
    await prime({ files: [recordsFile(stateDir, 'question'), recordsFile(stateDir, 'run'), crewFile(stateDir)].filter(f => !heldEntry(f)) });
    return loadState(stateDir);
  }
  const [qa, ru, cw] = await Promise.all([readEventsAsync(recordsFile(stateDir, 'question')), readEventsAsync(recordsFile(stateDir, 'run')), readEventsAsync(crewFile(stateDir)).catch(() => [])]);
  return joinFolds(fold(qa), withDwarves(fold(ru), crewDwarves(cw)));
}

// ---------- lock (exclusive link of a written record, retry 25 ms) ----------
const sleepMs = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// dash-speed S2: a sleep blocks the whole dashboard (its budget is 0); the dashboard sets `dash`, then each sleep is counted for its
// watcher (speedwatch.mjs) and on the request whose snapshot it ran in
export const lockSleeps = { dash: false, n: 0 };
// NORN-LOCK-DEAD-PID: the record names its holder on this machine (host, pid, the holder's start ms); a waiter breaks it at once when
// the host is ours and that pid runs no more (a dashboard restart left home.lock: every publish stalled 2 min on the age rule). A running
// pid - even a reused one - keeps the lock. A lock on another host cannot be proved dead here.
const lockStart = Math.round(Date.now() - process.uptime() * 1000);
// CI-47541145262: os.hostname() is a Winsock call on Windows (28 ms the first time, 0.3 ms after, 60x a kill(pid, 0)) and a lock wait
// asked it twice per 25 ms retry: on a loaded windows-latest runner one call stalled the dashboard's loop 221 ms under a held records lock
// (dash-write-async S7). Read once per process, at the first lock, so a CLI that takes none never pays it
let hostOnce = null;
const lockHost = () => (hostOnce ??= os.hostname());
/** the lock record of this process (records locks; tick.lock adds its reason) */
export const lockRecord = (extra = {}) => JSON.stringify({ pid: process.pid, ts: new Date().toISOString(), host: lockHost(), start: lockStart, ...extra });
/** the one dead-holder rule of every lock (records locks, tick.lock, the dash): the record's pid when its host is ours and that pid runs no more, else null.
 * Its one sync step per retry is kill(pid, 0): Node has no async form, and a probe process would cost far more (CI-47546298095: < 3 ms a 500 ms wait under load) */
export const deadHolder = text => {
  let r; try { r = JSON.parse(text); } catch { return null; }   // being written / removed / not a record
  return r?.host === lockHost() && Number.isInteger(r.pid) && r.pid > 0 && !running(r.pid) ? r.pid : null;
};
// tick-limit S1 (RM-a-124): who waits on a lock is told who holds it - the record's pid, its host when not ours, the tick's reason and
// since when (the time and the age); a lock with no record (an old empty one, text being written) says so. One rule for every lock message
const agoWords = ms => ms < 60e3 ? `${Math.round(ms / 1000)} s` : ms < 120 * 60e3 ? `${Math.floor(ms / 60e3)} min` : `${(ms / 3600e3).toFixed(1)} h`;
export const holderWords = (text, now = Date.now()) => {
  let r; try { r = JSON.parse(text); } catch { r = null; /* not a record (empty, being written): the words say "no holder record" */ }
  const ts = Date.parse(r?.ts), w = [Number.isInteger(r?.pid) && `pid ${r.pid}`, r?.host && r.host !== lockHost() && `on ${r.host}`, r?.reason && r.reason !== '-' && `(${r.reason})`,
    Number.isFinite(ts) && `since ${r.ts} (${agoWords(Math.max(0, now - ts))} ago)`].filter(Boolean);
  return w.length ? `holder ${w.join(' ')}` : 'no holder record';
};
const lockBreakable = (text, staleMs) => {
  let r; try { r = JSON.parse(text); } catch { return false; }   // being written / removed
  if (r?.host && Number.isInteger(r.pid) && r.pid > 0) return deadHolder(text) !== null;
  const ts = Date.parse(r?.ts); return Number.isFinite(ts) && Date.now() - ts > staleMs;   // anonymous marker
};
// CI-48026662442: a lock appears with its record in one step - the record goes to a temp file beside it, then link() makes it the lock
// (EEXIST while held: still one holder). writeFile(wx) opened the lock, then wrote it: the dash's async acquire stalled between the two
// (the test's sync record() blocked its loop), and a holder killed there leaves the same empty lock - no rule breaks one (no pid, no ts),
// so every writer failed "held > 60000 ms". The temp name is unique per attempt (this process's async acquires overlap) and ends in
// .lock, so every rule that leaves locks out (the ledger walk and its .gitignore) leaves it out too
// A live owner is the only possible remover of its generation. For a dead owner there
// can be many reapers: serialize them and re-read under that lock. If a reaper dies,
// its own lock is recoverable by the same rule, always in the same nesting order.
function* releaseSteps(file, expected) {
  try { if ((yield ['read', file, 'utf8']) === expected) yield ['unlink', file]; }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
}
function* acquireSteps(lockFile, opts, t0 = Date.now()) {
  const { retryMs = 25, staleMs = 10000, timeoutMs = 60000 } = opts;
  const token = randomUUID(), tmp = `${lockFile}.${token}.lock`;
  for (;;) {
    const own = lockRecord({ token });
    try {
      yield ['write', tmp, own, { flag: 'wx' }];
      try { yield ['link', tmp, lockFile]; }
      finally { try { yield ['unlink', tmp]; } catch { /* temp only */ } }
      return own;
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
      let text = null;
      try { text = yield ['read', lockFile, 'utf8']; } catch { /* being removed */ }
      if (text !== null && lockBreakable(text, staleMs)) {
        const guard = `${lockFile}.reap.lock`, key = yield* acquireSteps(guard, opts, t0);
        try { yield* releaseSteps(lockFile, text); }
        finally { yield* releaseSteps(guard, key); }
        continue;
      }
      if (Date.now() - t0 > timeoutMs) throw new RecordError(`lock busy: ${lockFile} (held > ${timeoutMs} ms; ${holderWords(text)})`, 1);
      yield ['wait', retryMs];
    }
  }
}
function* lockSteps(file, opts) {
  const own = yield* acquireSteps(file, opts);
  heldLocks.add(file);
  try { return yield ['work']; }
  finally { heldLocks.delete(file); yield* releaseSteps(file, own); }
}
export function withLock(file, work, opts = {}) {
  return runSteps(lockSteps(file, opts), { work, read: fs.readFileSync, write: fs.writeFileSync, link: fs.linkSync, unlink: fs.unlinkSync, wait(ms) {
    if (lockSleeps.dash) { lockSleeps.n++; const s = snap.getStore(); if (s) s.sleeps = (s.sleeps ?? 0) + 1; }
    sleepMs(ms);
  } });
}
/** Dashboard writes use the same ownership protocol without blocking the event loop. */
export function withLockAsync(file, work, opts = {}) {
  const fp = fs.promises;
  return runStepsAsync(lockSteps(file, opts), {
    work, read: fp.readFile, write: fp.writeFile, link: fp.link, unlink: fp.unlink, wait: ms => new Promise(r => setTimeout(r, ms)),
  });
}

// Refresh takes the same locks as an append, in the same order (records, then hashes). Read only after acquiring records.lock:
// neither a request's cached fold nor a store awaiting its next poll can undo a later commit. Runs are not part of these views.
const viewSet = (stateDir, st, paths = {}) => { const h = homeOf(stateDir); return recordViewSet(stateDir, st, paths, i => laneHere(i, h, st.items)); };
const freshViews = (stateDir, paths) => viewSet(stateDir, plainRead(() => loadShared(stateDir, 'question')), paths);
export function refreshViews(stateDir, paths = {}, role) {
  fs.mkdirSync(stateDir, { recursive: true });
  return withLock(lockOf(recordsFile(stateDir)), () => snap.run(newSnap(), () => writeViewSet(freshViews(stateDir, paths), role)));
}
async function primeRecords(stateDir, file = recordsFile(stateDir)) {
  await prime({ files: [...new Set([file, recordsFile(stateDir), path.join(stateDir, 'home.json')])] });
  if (file === recordsFile(stateDir) && homeOf(stateDir)) await prime({ files: await homeFiles(stateDir) });
}
export async function refreshViewsAsync(stateDir, paths = {}, role) {
  await fs.promises.mkdir(stateDir, { recursive: true });
  return withLockAsync(lockOf(recordsFile(stateDir)), () => snap.run(newSnap(), async () => {
    await primeRecords(stateDir);
    return writeViewSetAsync(freshViews(stateDir, paths), role);
  }));
}

// ---------- validation ----------
const str = (v, name, { max, req = true } = {}) => {
  if (v === undefined || v === null || v === '') { if (req) bad(`${name} is required`); return; }
  if (typeof v !== 'string') bad(`${name} must be a string`);
  if (max && v.length > max) bad(`${name} is ${v.length} chars (max ${max})`);
};
const list = (v, name, { req = false } = {}) => {
  if (v === undefined) { if (req) bad(`${name} is required`); return; }
  if (!Array.isArray(v)) bad(`${name} must be a list`);
  if (req && !v.length) bad(`${name} needs at least one entry`);
};
const MODEL_ROW = ['usd', 'input', 'cache_read', 'cache_create', 'output', 'thinking'];   // usage-context S7a: one model's row of a run's split (harness/claude.mjs modelSplit)
// RM-a-58: --paths = the repo paths a DEC / DIR governs (declinks.mjs): relative, forward slashes, never outside the repo
const repoPaths = v => { list(v, 'paths'); for (const p of v || []) if (typeof p !== 'string' || !p || /^[\\/]|^[A-Za-z]:|\\|(^|\/)\.\.(\/|$)/.test(p)) bad(`paths: ${JSON.stringify(p)} is not a repo-relative path (forward slashes, no .. or drive)`); };
const oneOf = (v, name, allowed, req = true) => {
  if (v === undefined && !req) return;
  if (!allowed.includes(v)) bad(`${name} must be one of ${allowed.join(' | ')} (got ${JSON.stringify(v)})`);
};
// doc-findings-view H4b: a decision that switches a hook guarantor (POST /api/guarantor, rules.mjs guarantorSwitch) names it: { id, from,
// to }. Only the owner switches one off - to watch or off (DEC-b-228, Q-b-116 A); switching one on is anyone's
export const GUARANTOR_STATES = ['on', 'watch', 'off'];
function guarantorSwitchData(g, by) {
  if (!g || typeof g !== 'object') bad('guarantor must be { id, from, to }');
  str(g.id, 'guarantor.id', { max: 80 }); oneOf(g.from, 'guarantor.from', GUARANTOR_STATES); oneOf(g.to, 'guarantor.to', GUARANTOR_STATES);
  if (g.to !== 'on' && !OWNER.includes(by)) fail(`only the owner switches a guarantor off (DEC-b-228): ${by} may not switch ${g.id} to ${g.to}; the owner does it on the dashboard (Docs > Guarantors)`);
}
// slop-rules-ui S2 (RM-39): a decision that changes a slop rule's patch (POST /api/guarantor, `norn slop rule`: check.mjs overridePlan)
// names it: { id, from, to: { state, level, exclude (every glob it leaves out, its file's own too) }, before, after (overrides.json's whole
// text) }. Only the owner or the controller loosens one - off, watch, a lower level, more left out - or sets another parameter, whose effect no level tells: a run cannot loosen its own gate
const SLOP_LEVELS = ['BLOCK', 'WARN', 'TREND', 'LIST'];   // check.mjs LEVELS, strictest first (records.mjs loads no slop code)
const SLOP_LOOSEN = ['owner', 'dashboard', 'controller'];
function slopRuleData(g, by) {
  if (!g || typeof g !== 'object') bad('slop_rule must be { id, from, to, before, after }');
  str(g.id, 'slop_rule.id', { max: 80 });
  for (const k of ['from', 'to']) {
    const s = g[k]; if (!s || typeof s !== 'object') bad(`slop_rule.${k} must be { state, level, exclude }`);
    oneOf(s.state, `slop_rule.${k}.state`, GUARANTOR_STATES); oneOf(s.level, `slop_rule.${k}.level`, SLOP_LEVELS);
    if (!(Array.isArray(s.exclude) && s.exclude.every(x => typeof x === 'string'))) bad(`slop_rule.${k}.exclude must be the list of globs the rule leaves out`);
  }
  if (g.before !== null) str(g.before, 'slop_rule.before', { max: 20000 });
  str(g.after, 'slop_rule.after', { max: 20000 });
  const { from: a, to: b } = g, wider = b.exclude.some(x => !a.exclude.includes(x)), others = text => JSON.stringify(Object.entries(JSON.parse(text ?? '{}')[g.id]?.params ?? {}).filter(([k]) => k !== 'exclude'));
  const looser = (b.state === 'off' && a.state !== 'off') || (b.state === 'watch' && a.state === 'on') || SLOP_LEVELS.indexOf(b.level) > SLOP_LEVELS.indexOf(a.level) || wider;
  if (looser && !SLOP_LOOSEN.includes(by)) fail(`only the owner or the controller loosens a slop rule: ${by} may not take ${g.id} from ${a.state} ${a.level} to ${b.state} ${b.level}${wider ? ` with exclude ${b.exclude.join(', ')}` : ''}; the owner does it on the dashboard (Slop > Rules)`);
  if (!SLOP_LOOSEN.includes(by) && others(g.before) !== others(g.after)) fail(`only the owner or the controller changes the parameters of a slop rule: ${by} may not set those of ${g.id}`);
}
// `via` of an owner act: dashboard | talk | chat | cli (the owner's own terminal: norn lane new --task, META-OOTB F-1), or chat:<client> stamped by the meta MCP server from its launch args (H1).
export const VIA_CLIENT_RE = /^chat:[a-z0-9][a-z0-9._-]{0,30}$/;
const via = (v, allowed) => { if (!(typeof v === 'string' && VIA_CLIENT_RE.test(v))) oneOf(v, 'via', allowed); };
// A record role migration wrote names who ruled in data.legacy_by (norn adopt's imported lines; stored rows of the first import).
export const authorOf = it => (it.by === 'migration' && it.data?.legacy_by) || it.by;
const isOwnerRecord = it => it && (it.kind === 'directive' || (it.kind === 'question' && ['answered', 'applied'].includes(it.state))
  || (it.kind === 'decision' && OWNER.includes(authorOf(it))));

// foldHomes inserts items in committed creation order, including its deterministic ties.
// An ID's counter is comparable only within the home that allocated it.
function newer(st, candidate, target, home) {
  if (homeOfId(candidate.id, home?.bare_home) === homeOfId(target.id, home?.bare_home)) return idNum(candidate.id) > idNum(target.id);
  const ids = Object.keys(st.items);
  return ids.indexOf(candidate.id) > ids.indexOf(target.id);
}

// RM-b-131: the crash id is the whole budget. Check in stream order under the record
// lock: two supervisors can both have seen an unreviewed end and an empty live queue.
function checkStartupReservation(items, ev, d) {
  if (d.resume_of || d.resumes) return;
  const q = items[ev === 'start' ? d.from_queue : d.replaces];
  const id = q?.data.requeue_of ?? d.requeue_of, r = items[id];
  if (!r?.end?.startup_crash) return;
  const refuse = why => fail(`startup retry of ${id}: ${why}`);
  if (r.state !== 'exited' || r.end.outcome !== 'crash' || r.end.swept || r.end.startup_crash.verdict !== 'eligible'
      || d.requeue_of !== id || d.lane !== r.data.lane || d.stage !== r.data.stage || (d.round ?? null) !== (r.data.round ?? null)
      || d.worktree !== r.data.worktree || d.brief !== r.data.brief) refuse('not the eligible crash of this stage');
  const runs = Object.values(items), later = runs.slice(runs.indexOf(r) + 1);
  if (later.some(x => x.history[0].ev === 'start' && x.data.lane === d.lane && x.data.stage === d.stage)) refuse('a newer start superseded it');
  const last = later.findLast(x => x.history[0].ev === 'queue' && x.data.requeue_of === id);
  if (ev === 'queue' && !d.replaces) {
    if (last || r.review) refuse('already reserved or reviewed');
    if (!Number.isFinite(Date.parse(d.not_before))) refuse('missing wait');
  } else {
    if (!q || q !== last || q.state !== 'queued') refuse('not the current reservation');
    if (ev === 'queue' && d.not_before !== q.data.not_before) refuse('replacement changed the wait');
    if (ev === 'start' && d.base !== r.end.head) refuse('HEAD changed');
  }
}

function validateData(kind, ev, d, target, st, by, home = null) {
  if (kind === 'waiver') {
    if (ev === 'create') {
      str(d.rule, 'rule'); if (!/^[A-Z]+\d*[A-Z]?(?:\/[\w@:-]+)?$/.test(d.rule)) bad('rule must be a slop rule id (K2, K11A, LJ, a lint sub-rule LJ/no-console, ...)');
      str(d.scope, 'scope', { max: 300 }); str(d.why, 'why', { max: 600 }); str(d.until, 'until', { req: false }); str(d.q, 'q', { req: false });
      if (d.until !== undefined && !Number.isFinite(Date.parse(d.until))) bad(`until must be an ISO time (got ${JSON.stringify(d.until)})`);
    }
    return;
  }
  if (kind === 'collision') {
    if (ev === 'open') { str(d.key, 'key'); oneOf(d.kind, 'kind', COLLIDE_KINDS); str(d.why, 'why', { max: 2000 }); for (const k of ['a', 'b']) str(d[k]?.lane, `${k}.lane`); list(d.files, 'files'); if ((d.files || []).length > 20) fail('files: at most 20 (files_n counts them)'); }
    if (ev === 'action') { oneOf(d.action, 'action', COLLIDE_ACTIONS); str(d.why, 'why', { req: false, max: 600 }); }
    if (ev === 'undo') { if (!Number.isInteger(d.action) || target?.history?.[d.action]?.ev !== 'action') fail('undo: action must name an action of the case (its history index)'); str(d.why, 'why', { max: 600 }); }
    if (ev === 'outcome') { str(d.closed_at, 'closed_at'); str(d.cause, 'cause'); }
    return;
  }
  if (kind === 'guard') {
    if (ev === 'create') { str(d.run, 'run'); if (!/^RUN-/.test(d.run)) bad('run must be RUN-n'); oneOf(d.cls, 'cls', ['runaway', 'over-handoff', 'tool-spam']); str(d.why, 'why'); }
    if (ev === 'rule') { oneOf(d.action, 'action', ['let-run', 'mail', 'stop']); str(d.why, 'why'); }
    return;
  }
  if (kind === 'confirm') { str(d.file, 'file'); str(d.anchor, 'anchor'); if (!/^p[0-9a-f]{8}$/.test(d.anchor)) bad('anchor must be p<8 hex> (norn instructions suggest / the tab name it)'); str(d.why, 'why', { req: false }); }
  if (kind === 'question') {
    // an option: { key, text, cost?, added_by? } - added_by = the writer that added it to a question built from a source (origin)
    const opts = (v, name) => {
      list(v, name);
      for (const o of v || []) { if (!o || typeof o.key !== 'string' || !o.key) bad('option key is required'); str(o.text, 'option text'); str(o.added_by, 'option added_by', { req: false, max: 60 }); }
      if (new Set((v || []).map(o => o.key)).size !== (v || []).length) bad(`${name}: each option key once`);
    };
    const rec = (r, keys) => {
      if (r === undefined) return;
      if (typeof r?.key !== 'string' || !keys.includes(r.key)) fail('recommend.key must be one of the option keys');
      str(r.from, 'recommend.from', { req: false, max: 60 });   // whose recommendation: source (the plan's default) | the writer
    };
    if (ev === 'create') {
      str(d.title, 'title', { max: 120 }); str(d.lane, 'lane'); str(d.body, 'body', { req: false });
      opts(d.options, 'options'); rec(d.recommend, (d.options || []).map(o => o.key));
      oneOf(d.class, 'class', ['i', 'ii', 'iii', 'iv', 'v'], false); list(d.blocks, 'blocks');
      if (d.owner_only !== undefined && typeof d.owner_only !== 'boolean') bad('owner_only must be true or false');   // NORN-WATCH S3
      if (d.origin !== undefined) {   // INBOX-REPLIES: the plan / notes / brief section the options were copied from
        if (!d.origin || typeof d.origin !== 'object') bad('origin must be { file, section, line? }');
        str(d.origin.file, 'origin.file', { max: 400 }); str(d.origin.section, 'origin.section', { max: 200 });
        if (d.origin.line !== undefined && !(Number.isInteger(d.origin.line) && d.origin.line > 0)) bad('origin.line must be a line number');
      }
    }
    if (ev === 'say') { str(d.text, 'text', { max: 4000 }); via(d.via, ['dashboard', 'chat']); }
    if (ev === 'reply') {
      str(d.text, 'text', { max: 4000 });
      const rev = ['options', 'recommend', 'propose'].filter(k => d[k] !== undefined);
      if (target.state !== 'open' && rev.length) fail(`${target.id} is ${target.state}: a reply on it is a closing note, text only - ${rev.join(' / ')} need an open question (the owner reopens it)`);
      if (d.options !== undefined) { opts(d.options, 'options'); if (!d.options.length) bad('options: a revision keeps at least one option'); }
      const keys = (d.options ?? target.data.options ?? []).map(o => o.key);
      rec(d.recommend, keys);
      if (d.propose !== undefined) {
        str(d.propose?.text, 'propose.text', { max: 600 });
        // inbox-thread S1: the refusal names the form that works for a ruling outside the options - an empty key (no new key: a key names an option)
        if (d.propose.key !== undefined && !keys.includes(d.propose.key)) fail(`propose.key must be one of ${keys.join(' | ') || '(no options)'} (got ${JSON.stringify(d.propose.key)}), or empty for a ruling that picks no one option: --propose "|ruling"`);
      }
    }
    if (ev === 'seen' && OWNER.includes(by)) {   // S7: his read receipt names the closing reply still unread - a stale tap (read already, a newer reply) is refused
      if (target.state === 'open') fail(`role ${by} may not question seen on an open question (allowed: ${CK.join(', ')}: the claim on his waiting message); the owner's seen marks the reply that closed his thread`);
      const c = closingOf(target);
      if (!c || c.seq !== d.seq) fail(`${target.id} #${JSON.stringify(d.seq)} is not a closing reply waiting for the owner (${c ? `that is #${c.seq}` : 'none waits'}) - nothing to mark seen`);
      if (d.until !== undefined) bad('an owner seen is a read receipt: it takes no until');
    } else if (ev === 'seen') {
      if (target.state !== 'open') fail(`${target.id} is ${target.state}; a ${by}'s seen needs open (on a closed question only the owner marks the closing reply seen)`);
      if (!target.history.some(h => h.seq === d.seq && h.ev === 'say')) fail(`seq ${JSON.stringify(d.seq)} is not an owner message in ${target.id}'s thread`);
      const r = unanswered(target).some(x => x.seq === d.seq) ? null : target.history.find(h => h.seq > d.seq && h.ev === 'reply');
      if (r) fail(`${target.id} #${d.seq} already has a reply (#${r.seq} by ${r.by}${r.run ? ' ' + r.run : ''} at ${r.ts}) - read it: norn rec show ${target.id} --full`);
      str(d.until, 'until');
      if (!Number.isFinite(Date.parse(d.until))) bad(`until must be an ISO time (got ${JSON.stringify(d.until)})`);
    }
    if (ev === 'answer') {
      str(d.text, 'text'); via(d.via, ['dashboard', 'chat']); str(d.mapped_from, 'mapped_from', { req: false });
      if (d.ruling !== undefined) {   // INBOX-REPLIES: the owner's one tap on a proposed ruling (the reply's seq)
        const r = target.history.find(h => h.seq === d.ruling && h.ev === 'reply' && h.data.propose);
        if (!r) fail(`ruling ${d.ruling} is not a proposed ruling in ${target.id}'s thread`);
        if ((r.data.propose.key ?? undefined) !== (d.choice || undefined)) fail(`ruling ${d.ruling} proposes ${r.data.propose.key ?? 'no option'}: the answer carries the same choice`);
      }
      if (d.from !== undefined) {   // META-Q-RECONCILE R1: the owner's words taken from a decision on the Q's lane
        const dec = st.items[d.from];
        if (!dec || dec.kind !== 'decision') fail(`from ${d.from} is not a decision`);
        const [x, y] = [dec, target].map(i => laneHere(i, home, st.items));   // or one word for two lanes: a home rules on the other's question under the bare name, the only one it can write
        if (x !== y && dec.data.lane !== target.data.lane) fail(`${d.from} is on lane ${x}, ${target.id} on lane ${y}: not its answer`);
      }
      const keys = (target.data.options || []).map(o => o.key);
      if (d.choice !== undefined && d.choice !== '' && keys.length && !keys.includes(d.choice)) fail(`choice must be one of ${keys.join(' | ')}`);
    }
    if (ev === 'apply') list(d.refs, 'refs', { req: true });
    if (ev === 'supersede') {
      str(d.by, 'by'); str(d.why, 'why');
      const c = st.items[d.by];
      if (!c) fail(`supersede cites ${d.by}, which does not exist`);
      const newerQ = c.kind === 'question' && newer(st, c, target, home);
      if (!isOwnerRecord(c) && !newerQ) fail(`a question is superseded only by an owner record (DIR / answered Q / owner DEC) or a newer Q; ${d.by} is neither`);
    }
  }
  if (kind === 'decision') {
    if (ev === 'create') {
      str(d.lane, 'lane'); str(d.question, 'question'); str(d.choice, 'choice'); str(d.why, 'why');
      if (d.answers !== undefined && kindOfId(d.answers) !== 'question') bad('answers must be a Q-n id');
      list(d.on_runs, 'on_runs'); repoPaths(d.paths);
      str(d.owner_words, 'owner_words', { req: false, max: 4000 });   // META-Q-RECONCILE R1
      if (d.not_an_answer !== undefined && d.not_an_answer !== true) bad('not_an_answer must be true');
      if (d.not_an_answer && d.answers) bad('--answers and --not-an-answer exclude each other');
      if (d.approach_review !== undefined && !/^RM-\S+$/.test(d.approach_review)) bad('approach_review must name a roadmap item (RM-n)');   // META-CATCH S1 (stuck.mjs)
      if (d.guarantor !== undefined) guarantorSwitchData(d.guarantor, by);
      if (d.slop_rule !== undefined) slopRuleData(d.slop_rule, by);
    }
    if (ev === 'notanswer') {
      if (kindOfId(d.q) !== 'question' || st.items[d.q]?.kind !== 'question') fail(`q must name an existing Q-n (got ${JSON.stringify(d.q)})`);
      str(d.why, 'why', { req: false, max: 600 });
    }
    if (ev === 'overrule') str(d.text, 'text');
    if (ev === 'supersede') {
      str(d.by, 'by'); str(d.why, 'why');
      const c = st.items[d.by];
      if (!c) fail(`supersede cites ${d.by}, which does not exist`);
      if (OWNER.includes(authorOf(target))) { if (!isOwnerRecord(c)) fail(`${target.id} is an owner decision: only an owner record may supersede it (rule iv)`); }
      else if (!(c.kind === 'decision' && newer(st, c, target, home))) fail(`a decision is superseded only by a newer DEC; ${d.by} is not`);
    }
  }
  if (kind === 'directive') {
    if (ev === 'create') {
      str(d.text, 'text'); via(d.via, ['dashboard', 'talk', 'chat', 'cli']); list(d.scope, 'scope'); str(d.expires_utc, 'expires_utc', { req: false });
      if (d.expires_utc && Number.isNaN(Date.parse(d.expires_utc))) fail(`expires_utc "${d.expires_utc}" is no date: the directive would never run out (inforce.mjs)`);
      list(d.distinct_from, 'distinct_from'); repoPaths(d.paths);   // gap #5: the active DIRs this one was created next to on purpose (--new): no duplicate row
    }
    if (ev === 'done') list(d.refs, 'refs', { req: true });
    if (ev === 'supersede') {
      str(d.why, 'why');
      if (OWNER.includes(by) && d.by === undefined) return;
      str(d.by, 'by');
      const c = st.items[d.by];
      if (!c) fail(`supersede cites ${d.by}, which does not exist`);
      const ok = (c.kind === 'directive' && newer(st, c, target, home)) || (c.kind === 'question' && ['answered', 'applied'].includes(c.state));
      if (!OWNER.includes(by) && !ok) fail(`a directive is superseded only citing a newer owner DIR or an owner answer; ${d.by} is neither`);
    }
  }
  if (kind === 'lane') {
    if (ev === 'create' && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(d.name || '')) bad('lane name is required ([A-Za-z0-9_.-])');
    if (ev === 'park') str(d.why, 'why');
    if (ev === 'claim') {
      str(d.until, 'until');
      if (!Number.isFinite(Date.parse(d.until))) bad(`until must be an ISO time (got ${JSON.stringify(d.until)})`);
      str(d.holder, 'holder', { req: false }); str(d.why, 'why', { req: false, max: 300 });
    }
    if (ev === 'release') str(d.why, 'why', { req: false, max: 300 });
  }
  if (kind === 'deliverable') {
    if (ev === 'create') {
      str(d.repo, 'repo'); str(d.branch, 'branch', { max: 200 }); str(d.delivers, 'delivers', { max: 300, req: false });
      oneOf(d.target, 'target', ['main', 'install'], false);
      for (const k of ['lane', 'run', 'tip', 'done_utc', 'main', 'source']) str(d[k], k, { req: false });
      // RM-b-69: a dropped (S3: or superseded) record ended its branch's old work; new work on that branch is a fresh deliverable (deliverables.mjs onRunDone)
      const dup = Object.values(st.items).find(i => i.kind === 'deliverable' && !['dropped', 'superseded'].includes(i.state) && normRepo(i.data.repo) === normRepo(d.repo) && i.data.branch === d.branch);
      if (dup) fail(`${d.repo} ${d.branch} already has ${dup.id}`);
    }
    if (ev === 'done') for (const k of ['run', 'tip', 'done_utc']) str(d[k], k, { req: false });
    if (ev === 'merged') { oneOf(d.how, 'how', ['pr', 'git', 'equivalent', 'ruling']); for (const k of ['tip', 'url', 'merge_commit', 'merged_at', 'why', 'q']) str(d[k], k, { req: false, max: 600 }); }
    if (ev === 'still_open') for (const k of ['why', 'q']) str(d[k], k, { req: false, max: 600 });
    if (ev === 'revert') {
      oneOf(d.how, 'how', ['git', 'ruling']); str(d.commit, 'commit', { req: d.how === 'git', max: 64 }); str(d.why, 'why', { req: false, max: 600 });
      if (d.commit && !/^[0-9a-f]{7,40}$/.test(d.commit)) bad(`commit ${JSON.stringify(d.commit)} is not a sha`);
    }
    if (ev === 'park' || ev === 'drop') { str(d.why, 'why', { max: 600 }); str(d.q, 'q', { req: false }); }
    if (ev === 'accept' || ev === 'refuse') {
      str(d.tip, 'tip', { max: 64 }); str(d.why, 'why', { req: ev === 'refuse', max: 600 });
      if (!/^[0-9a-f]{40}$/.test(d.tip)) fail(`tip ${JSON.stringify(d.tip)} is not a full commit sha`);
    }
    if (ev === 'supersede') {
      str(d.why, 'why', { max: 600 }); str(d.by, 'by');
      if (new RegExp(`^${NID('DLV')}$`).test(d.by)) {
        if (d.by === target.id) fail(`${target.id} cannot supersede itself`);
        if (!st.items[d.by]) fail(`supersede cites ${d.by}, which does not exist`);
      } else if (!/^[0-9a-f]{7,40}$/.test(d.by)) bad(`supersede --by must be a DLV-n or a commit sha (7-40 hex), got ${JSON.stringify(d.by)}`);
    }
  }
  if (kind === 'mail') {
    if (ev === 'create') {
      str(d.subject, 'subject', { max: 120 }); str(d.from, 'from'); str(d.to, 'to');
      if (!MAIL_TO_RE.test(d.to)) bad(`to must be RUN-n | lane:<name> | role:checkin | role:controller, each with an optional home (RUN-b-n, lane:b/x, role:checkin@b) (got ${JSON.stringify(d.to)})`);
      if ((d.body === undefined) === (d.body_file === undefined)) bad('give exactly one of body (<= 2 KB) or body_file');
      if (d.body !== undefined) {
        str(d.body, 'body');
        const n = Buffer.byteLength(d.body, 'utf8');
        if (n > MAIL_BODY_MAX) bad(`body is ${n} bytes: at most 2 KB (${MAIL_BODY_MAX}) - put a longer message in a body_file`);
      } else str(d.body_file, 'body_file', { max: 400 });
      if (d.urgent !== undefined && typeof d.urgent !== 'boolean') bad('urgent must be true or false');
      if (by !== 'worker' && by !== 'migration' && d.from !== roleAddrIn(by, home?.id)) fail(`from must be ${roleAddrIn(by, home?.id)} (a ${by} sends as itself)`);
    }
    if (ev === 'deliver') { str(d.run, 'run', { req: false }); oneOf(d.via, 'via', MAIL_VIA); }   // no run = the controller's session (role:controller)
    if (ev === 'nudge') { if (target.nudge) fail(`${target.id} is already nudged (${target.nudge.run})`); str(d.run, 'run'); }
  }
  if (kind === 'item') validateItem(ev, d, target, st, by);
  if (kind === 'proposal') validateProposal(ev, d, target, st);
  if (kind === 'run') {
    if ((ev === 'queue' || ev === 'start') && (d.requeue_of || d.replaces || d.from_queue)) checkStartupReservation(st.items, ev, d);
    if (ev === 'start' || ev === 'queue') oneOf(d.priority, 'priority', PRIORITIES, false);
    if (ev === 'start' || ev === 'queue') oneOf(d.kind, 'kind', ['worker', 'codex', 'agy', 'cli', 'checkin', 'fake', 'provider', 'audit']);
    if ((ev === 'start' || ev === 'queue') && d.after !== undefined && !(Array.isArray(d.after) && d.after.every(c => c && ['kind', 'id', 'state'].every(k => typeof c[k] === 'string'))))
      bad('after must be a list of {kind, id, state}');
    if ((ev === 'start' || ev === 'queue') && d.inputs !== undefined) list(d.inputs, 'inputs');
    if (ev === 'end') { oneOf(d.outcome, 'outcome', ['done', 'stopped', 'handoff', 'no-result', 'crash', 'limit', 'auth', 'nudged']); if (d.exit !== null && !Number.isInteger(d.exit)) fail('exit must be an integer or null'); }
    if (ev === 'review') list(d.refs, 'refs');
    if (ev === 'resume' && !d.next === !d.refused) bad('resume needs exactly one of next / refused');
    if (ev === 'fill') str(d.next, 'next');
    // META-AUTONOMY R1 + OVERVIEW-TRUTH (6a): every withdraw names its reason (21 queue entries were dropped with none recorded)
    if (ev === 'withdraw') str(d.why, 'why');
    if (ev === 'rewire') { str(d.why, 'why'); if (!(Array.isArray(d.after) && d.after.every(c => c && ['kind', 'id', 'state'].every(k => typeof c[k] === 'string')))) bad('after must be a list of {kind, id, state}'); }
    if (ev === 'hold' && !d.cleared) str(d.why, 'why');
    if (ev === 'landed') { str(d.why, 'why'); str(d.sha, 'sha', { req: false }); }
    if (ev === 'red') { str(d.dlv, 'dlv'); str(d.gate, 'gate'); str(d.sha, 'sha'); }
    if (ev === 'drop') { str(d.why, 'why'); list(d.refs, 'refs'); if (target?.end?.outcome === 'done') fail(`${target.id} ended DONE: finished work is not given up by a run drop (drop its deliverable instead)`); }
    if (ev === 'base' && !/^[0-9a-f]{7,40}$/.test(String(d.base ?? ''))) bad('base must be a commit sha');
    if (ev === 'models') { str(d.model, 'model'); if (!d.models || typeof d.models !== 'object' || !Object.values(d.models).length || !Object.values(d.models).every(r => r && MODEL_ROW.every(k => Number.isFinite(r[k])))) bad(`models must map each model to { ${MODEL_ROW.join(', ')} }`); if (target?.end?.models) fail(`${target.id} has its models already`); }
    if (ev === 'resume' && target.resume) fail(`${target.id} already has a resume verdict`);
  }
}

// META-ROADMAP S1 (SPEC sec. 1): roadmap structure rules. Status / phase are derived, never typed; a link is a kind:id term; a theme
// sits at the root, an item under an open theme or item (never under itself); `after` names a sibling (null = first).
function validateItem(ev, d, target, st, by) {
  for (const k of ['status', 'phase', 'progress']) if (k in d) bad(`${k} is derived from the item's links, never typed (SPEC sec. 2)`);
  const links = v => { list(v, 'links'); for (const x of v || []) if (typeof x !== 'string' || !ITEM_LINK_RE.test(x)) bad(`link ${JSON.stringify(x)}: want dir: | dec: | q: | lane: | run: | dlv: | branch: | sha: | doc: <id>`); };
  const node = (id, name) => {
    const it = st.items[id];
    if (!it || it.kind !== 'item') fail(`${name} ${id} does not exist`);
    if (it.state !== 'open') fail(`${name} ${id} is ${it.state}`);
    return it;
  };
  const place = (kind, parent, after, self) => {
    if (kind === 'theme') { if (parent !== null && parent !== undefined) bad('a theme sits at the root: no parent'); }
    else {
      if (!parent) bad('an item needs a parent (a theme or an item)');
      node(parent, 'parent');
      for (let p = parent, n = 0; p && n < 1000; p = itemParent(st.items[p] || { history: [], data: {} }), n++) if (p === self) fail(`${self} cannot move under itself`);
    }
    if (after !== undefined && after !== null) {
      node(after, 'after');
      if (after === self || (itemParent(st.items[after]) ?? null) !== (parent ?? null)) fail(`after ${after} is not a sibling under ${parent ?? 'the root'}`);
    }
  };
  if (ev === 'create') {
    str(d.title, 'title', { max: 200 }); oneOf(d.kind, 'kind', ['theme', 'item']);
    if (d.horizon !== undefined && d.horizon !== null) oneOf(d.horizon, 'horizon', HORIZONS);
    str(d.note, 'note', { max: 4000, req: false }); links(d.links); list(d.stages, 'stages');
    for (const x of d.stages || []) str(x, 'stage', { max: 120 });
    if (d.legacy !== undefined && by !== 'migration') fail('legacy is written only by the migration');
    place(d.kind, d.parent, d.after, null);
  }
  if (ev === 'edit') {
    if (!['title', 'note', 'horizon', 'stages', 'caveat', 'proof', 'views'].some(k => k in d)) bad('edit needs one of title, note, horizon, stages, caveat, proof, views');
    if ('title' in d) str(d.title, 'title', { max: 200 });
    if ('note' in d) str(d.note, 'note', { max: 4000, req: false });
    if ('horizon' in d && d.horizon !== null) oneOf(d.horizon, 'horizon', HORIZONS);
    if ('stages' in d) { list(d.stages, 'stages'); for (const x of d.stages || []) str(x, 'stage', { max: 120 }); }
    if ('caveat' in d && d.caveat !== null) str(d.caveat, 'caveat', { max: 300 });
    // META-CATCH S2: the proof form (look | null) and the views a look item is judged at; a look item names at least one view
    if ('proof' in d && d.proof !== null) oneOf(d.proof, 'proof', ['look']);
    if ('views' in d) { list(d.views, 'views'); for (const x of d.views || []) str(x, 'view', { max: 80 }); }
    const proof = 'proof' in d ? d.proof : itemProof(target), views = 'views' in d ? d.views : itemViews(target);
    if (proof === 'look' && !(views || []).length) bad('a look item names its views (--views "a,b")');
  }
  if (ev === 'verdict') {
    oneOf(d.verdict, 'verdict', ['pass', 'fail']); str(d.image, 'image', { max: 600 });
    if (itemProof(target) !== 'look') fail(`${target.id} is not a look item (norn road edit ${target.id} --proof look --views ..)`);
  }
  if (ev === 'move') {
    if (!('parent' in d) && !('after' in d)) bad('move needs a parent and / or after');
    if (d.ref !== undefined && !/^(DEC|DIR)-/.test(d.ref)) bad('ref must be a DEC-n or DIR-n (the ruling the reorder follows)');
    place(target.data.kind, 'parent' in d ? d.parent : itemParent(target), d.after, target.id);
  }
  if (ev === 'link' || ev === 'unlink') {
    links(d.links); if (!d.links?.length) bad('links: at least one');
    if (ev === 'unlink') { const cur = itemLinks(target); for (const x of d.links) if (!cur.includes(x)) fail(`${x} is not linked to ${target.id}`); }
  }
  if (ev === 'drop') { str(d.why, 'why', { max: 600 }); if (typeof d.ref !== 'string' || !/^(DEC|DIR)-/.test(d.ref)) bad('drop needs ref: the DEC-n or DIR-n that rules it'); }
  if (ev === 'reopen') str(d.why, 'why', { max: 600 });
}

// META-ADOPT A1 (SPEC sec. 4): the proposal events. decide names a part of the latest draft and the part sha that was seen.
const SHA_RE = /^[0-9a-f]{64}$/;
function validateProposal(ev, d, target, st) {
  const sha = (v, name) => { if (typeof v !== 'string' || !SHA_RE.test(v)) bad(`${name} must be a sha256 (64 hex)`); };
  if (ev === 'create') {
    const open = Object.values(st.items).find(i => i.kind === 'proposal' && i.state === 'open');
    if (open) fail(`${open.id} is open: one open proposal per project (draft it again, or close it)`);
    str(d.facts, 'facts'); sha(d.sha, 'sha'); oneOf(d.path, 'path', ['new', 'adopt']); str(d.why, 'why', { max: 600 });
  }
  if (ev === 'answer' && (!d.answers || typeof d.answers !== 'object' || Array.isArray(d.answers))) bad('answers must be an object');
  if (ev === 'draft') {
    str(d.file, 'file'); sha(d.sha, 'sha'); str(d.source, 'source'); list(d.parts, 'parts', { req: true });
    for (const p of d.parts) { str(p?.id, 'part id'); str(p.type, 'part type'); sha(p.sha, `part ${p.id} sha`); if (!Number.isInteger(p.lines)) bad(`part ${p.id} lines must be a count`); }
  }
  if (ev === 'decide') {
    const draft = [...target.history].reverse().find(h => h.ev === 'draft');
    if (!draft) fail(`${target.id} has no draft yet`);
    str(d.part, 'part');
    if (!draft.data.parts.some(p => p.id === d.part)) fail(`${target.id} has no part ${d.part} (${draft.data.parts.map(p => p.id).join(' | ')})`);
    oneOf(d.verdict, 'verdict', ['approve', 'skip']); list(d.off, 'off'); sha(d.sha, 'sha');
  }
  if (ev === 'apply') { list(d.parts, 'parts'); if (d.complete !== undefined && typeof d.complete !== 'boolean') bad('complete must be true or false'); }
  if (ev === 'close') str(d.why, 'why', { max: 600 });
}

// ---------- META-CONTROLLER C4: lane holds + first writer wins (SPEC sec. 2) ----------
export const HELD_EXIT = 5;
const holderOf = (by, via) => (via === 'chat:chat' ? 'chat' : by === 'controller' ? 'controller' : 'owner');
/** The live hold of a LANE record at `now` (ms): { id, lane, holder, until, why, by, via, ts, run } | null (none, released or expired). */
export function holdOf(lane, now = Date.now()) {
  if (!lane || lane.kind !== 'lane') return null;
  const h = [...lane.history].reverse().find(x => x.ev === 'claim' || x.ev === 'release');
  if (h?.ev !== 'claim' || !(Date.parse(h.data.until) > now)) return null;
  return { id: lane.id, lane: lane.data.name ?? lane.id.slice(2), holder: h.data.holder ?? holderOf(h.by, h.data.via), until: h.data.until, why: h.data.why ?? null, by: h.by,
    via: h.data.via ?? null, ts: h.ts, run: h.run ?? null };
}
/** every live hold among the items, by lane name */
export const heldLanes = (items, now = Date.now()) => Object.values(items).map(i => holdOf(i, now)).filter(Boolean).sort((a, b) => a.lane.localeCompare(b.lane));
export const holdWho = h => (h.holder === 'chat' ? 'the controller chat' : h.holder === 'controller' ? `the controller${h.via ? ` (${h.via})` : ''}` : h.holder === 'owner' ? 'the owner' : h.holder);
export const hhmm = t => new Date(Date.parse(t)).toISOString().slice(11, 16) + 'Z';
export const holdMessage = h => `${h.id} is held by ${holdWho(h)} until ${hhmm(h.until)}${h.why ? ` (${h.why})` : ''} - a check-in skips a held lane `
  + '(exit 5) and leaves it to the holder; to reach the holder: norn mail send --to role:controller';
/** held-reply S1 (DIR-b-39): the live hold on the lane a record names (laneHere) | null */
export const holdOnLane = (items, it, now = Date.now(), home = null) => { const l = laneHere(it, home, items); return typeof l === 'string' ? holdOf(items[laneIdIn(l, home?.id)], now) : null; };
// inbox-thread S3: the seen lease (policy.inbox.seen_min's default) and the refusal of a second answerer, worded like a held lane's
export const SEEN_MIN = 10;
const seenWho = s => (s.who === 'controller' ? 'the controller' : `a check-in${s.run ? ` (${s.run})` : ''}`);
export const seenMessage = (id, s) => `${id}: the owner's message #${s.of} was seen by ${seenWho(s)} at ${hhmm(s.ts)}; it is theirs to answer until `
  + `${hhmm(s.until)} - one answerer per message (exit 5): leave it, or reach them: norn mail send --to role:${s.who}`;
// the lane an event writes on: the LANE itself, the record's lane field, or the target record's
function laneOfEvent(e, st, home) {
  if (e.kind === 'lane') return e.id ? laneNameIn(e.id, home) : e.data?.name ?? null;
  if (e.kind === 'mail' || e.kind === 'item') return null;
  return e.data?.lane ?? (e.id ? st.items[e.id]?.data?.lane : null) ?? null;
}
// first writer wins (SPEC sec. 2 item 4): a refused transition names the act that moved the record there - who, run, via, refs, when
const RULED = new Set(['question', 'decision', 'directive']);
function firstWriter(kind, target) {
  if (!RULED.has(kind)) return '';
  const h = [...target.history].reverse().find(x => KINDS[kind].events[x.ev]?.to === target.state);
  if (!h) return '';
  const d = h.data || {}, refs = d.refs?.length ? `refs ${d.refs.join(',')}` : d.from ? `from ${d.from}` : typeof d.by === 'string' ? `by ${d.by}` : '';
  return ` - first writer wins: ${target.state} by ${h.by}${d.relayed_by ? ` (relayed by ${d.relayed_by})` : ''}${h.run ? ' ' + h.run : ''}`
    + `${d.via ? ` via ${d.via}` : ''}${refs ? ` (${refs})` : ''} at ${h.ts}`;
}

/** the stage of a run that reviews a stuck roadmap item's approach (stuck.mjs: never a round; its decision is the way out) */
export const REVIEW_STAGE = 'APPROACH-REVIEW';
// DEC-a-682 item 5: the one exception to the role table. A stuck item waits for an approach review (stuck.mjs reviewOf), and the review
// runs as a worker: without this its verdict sat in its notes until a person recorded it. So a worker run of stage APPROACH-REVIEW may
// create exactly one decision, carrying approach_review; every other worker write stays refused. true = allowed; a refusal says why.
function reviewerDecision(st, kind, ev, by, data, run, runOf) {
  if (kind !== 'decision' || ev !== 'create' || by !== 'worker') return false;
  const no = why => fail(`role worker may record one decision, only from stage ${REVIEW_STAGE} with --approach-review RM-n: ${why}`);
  if (!run) no('this write carries no run id');
  const stage = String(runOf(run)?.data?.stage ?? '').toUpperCase();
  if (stage !== REVIEW_STAGE) no(`${run} is ${stage ? 'stage ' + stage : 'no run with a stage'}`);
  if (data?.approach_review === undefined) no('no --approach-review');
  const prev = Object.values(st.items).find(i => i.kind === 'decision' && i.run === run);
  if (prev) no(`${run} already recorded ${prev.id}`);
  return true;
}

// Check one event against the state; returns the full envelope (without seq / ts). run / runOf: the writing run and its lookup (reviewerDecision).
const liveRunForLane = (r, id, home) => r?.kind === 'run' && r.data?.lane && LIVE.includes(r.state) && laneIdIn(r.data.lane, home) === id;
/** What run r does to the record of its lane l: an archived lane reopens for any live run of it; a parked one once a stage runs that was asked for after
 *  the park (the first run of its chain: work from before the park goes on under it, a helper and a check-in do none of the lane's). 30 stages ran
 *  on 16 lanes that stayed "parked", and the tick archived 5 of them, parked and stopped, while their controller worked on (18 November to 17 December).
 *  -> 'unarchive' | 'unpark' | null */
export function reopens(l, r, runs, home) {
  if (!l || !liveRunForLane(r, l.id, home)) return null;
  if (l.state === 'archived') return 'unarchive';
  if (l.state !== 'parked' || r.state !== 'running' || r.data.role === 'helper' || r.data.kind === 'checkin') return null;
  return Math.min(...before(runs, r.id).map(x => Date.parse(runs[x].created))) > Date.parse(l.history.findLast(h => h.ev === 'park')?.ts ?? '') ? 'unpark' : null;
}
function check(st, { kind, ev, id, by, data = {} }, { pfx = null, home = null, run = null, runOf = () => null, runsOf = () => ({}) } = {}) {
  const k = KINDS[kind];
  if (!k) bad(`unknown kind ${JSON.stringify(kind)} (question | decision | directive | lane | run | mail)`);
  const def = k.events[ev];
  if (!def) bad(`unknown event ${kind} ${JSON.stringify(ev)} (${Object.keys(k.events).join(' | ')})`);
  if (!ROLES.includes(by)) bad(`unknown role ${JSON.stringify(by)} (${ROLES.join(' | ')})`);
  if (by !== 'migration' && !def.roles.includes(by) && !reviewerDecision(st, kind, ev, by, data, run, runOf)) fail(`role ${by} may not ${kind} ${ev} (allowed: ${def.roles.join(', ')})`);
  if (data === null || typeof data !== 'object' || Array.isArray(data)) bad('data must be an object');
  let target = null;
  if (def.from === null) {
    if (kind === 'lane') {
      validateData(kind, ev, data, null, st, by, home);
      id = laneIdIn(data.name, home?.id);
      if (st.items[id]) fail(`${id} already exists`);
    } else id = k.prefix + (pfx ? pfx + '-' : '') + nextNum(st, kind, home);
  } else {
    if (kindOfId(id) !== kind) bad(`${JSON.stringify(id)} is not a ${kind} id`);
    target = st.items[id];
    if (!target) fail(`${id} does not exist`);
    if (!def.from.includes(target.state)) fail(`${id} is ${target.state}; ${ev} needs ${def.from.join(' | ')}${firstWriter(kind, target)}`);
    if (kind === 'run' && ev === 'review' && target.review) fail(`${id} is already reviewed`);
  }
  if (kind !== 'lane' || def.from !== null) validateData(kind, ev, data, target, st, by, home);
  if (kind === 'lane' && by === 'launcher' && reopens(target, runOf(data.run), runsOf(), home?.id) !== ev)
    fail(`role launcher may ${ev} only for ${ev === 'unpark' ? 'a running stage of the lane that was asked for after the park' : 'the lane\'s live run'} (data.run)`);
  return { id, kind, ev, by, data };
}

export const isoSec = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

// The lane archive guard (DELIVERABLES-SPEC 5; RM-a-87 S3a): a lane is not archived while a run of it is live, nor while work of it is not
// on main - by the lane's one answer (lanestate.mjs archiveHeld: its `acts` hold archive, or the one landing rule finds nothing of it
// off main) - unless the owner overrides. lanestate.mjs reads the records, so this module cannot import it (K10): it hands its reader
// in when it loads (archiveReads), and an archive in a process that never loaded it is refused, not waved through.
// onMain (record's opts.onMain, in-process only: no event data reaches it): the worktrees the caller read from git at this moment with
// no commit main lacks - the fold's own read (lifecycle.mjs applyFold), which no scan has for a run that just ended.
let laneHeld = null;
export const archiveReads = f => { laneHeld = f; };
function archiveGuard(stateDir, lane, ev = {}, onMain = []) {
  const live = Object.values(fold(readEvents(recordsFile(stateDir, 'run'))).items).find(r => r.kind === 'run' && r.data?.lane === lane && LIVE.includes(r.state));
  // RM-b-87 S9: every refusal names what lets the archive through
  if (live) fail(`${laneId(lane, stateDir)} cannot be archived: ${live.id} is ${live.state} - archive it once that run ends, or stop it first (norn stop ${live.id})`);
  // item 9 (MAIL-20): only the owner's explicit override archives a lane over work that is not on main
  if (['owner', 'dashboard'].includes(ev.by) && String(ev.data?.override ?? '').trim()) return;
  if (!laneHeld) fail(`${laneId(lane, stateDir)} cannot be archived: the lane's state is not read in this process (engine/lib/lanestate.mjs is not loaded)`);
  const held = laneHeld(stateDir, lane, onMain);
  if (held) fail(`${laneId(lane, stateDir)} cannot be archived: ${held} - land that work or rule it dropped first (norn runs drop / norn branches drop), or archive it as the owner with an override (data.override: the why)`);
}
// item 8 (lane norn-lifecycle): a check-in writes a waiver only as the owner's ruling it applies - data.q names a question the owner
// answered (answered / applied); its own judgement never waives
function waiverGuard(stateDir, d) {
  if (!d.q) fail('a check-in waives only on the owner answer: pass --q Q-n (the answered question that says to waive)');
  const q = loadState(stateDir).items[d.q];
  if (!q || q.kind !== 'question') fail(`${d.q} is not a question`);
  if (!['answered', 'applied'].includes(q.state)) fail(`${d.q} is ${q.state}, not answered: a check-in waives only what the owner ruled`);
}
// the cross-file rules of mail (the runs log is read here, under the mail log's lock).
// A run's mailbox = its id, every run it continues by every field it carries (runchain.mjs before: queue fill, resume, re-queue,
// fallback, norn requeue, a hand resume's ended parent), lane:<its lane>, and role:checkin for a check-in run; in home h (RM-46 S1a)
// lane:h/<lane> and role:checkin@h.
export function mailboxOf(runs, id, home = null) {
  const me = runs[id], box = new Set(before(runs, id));
  if (!me) return box;
  if (me.data.lane) box.add(laneAddrIn(me.data.lane, home));
  if (me.data.kind === 'checkin') box.add(roleAddrIn('checkin', home));
  return box;
}
// a run of this state dir: solo RUN-n; a home its own RUN-<home>-n (the bare home also RUN-n). Another home's run is not in this
// state (RM-46 S1a: its existence is not checked here)
const ownRun = (id, home) => RUN_ID_RE.test(id || '') && (home ? [home.id, home.bare_home === home.id ? null : home.id].includes(idHome(id)) : /^RUN-\d+$/.test(id));
// mail-ended S1: mail reaches only a running run whose mailbox holds the address, and a resume reads its parent's (mailboxOf), so a mail
// to an ended run has a reader only while a run that continues it is live; on 9 Dec 38 such mails read queued for good, unread and their
// senders never told. Lost stays open: a lost run comes back (alive) or gets a resume. The walk only from the live runs (a handful)
const OPEN = [...LIVE, 'lost'];
function noReader(runs, to, h) {
  if (OPEN.includes(to.state) || Object.values(runs).some(r => OPEN.includes(r.state) && before(runs, r.id).includes(to.id))) return;
  fail(`to ${to.id} ended (${to.end?.outcome || to.state}) and no run continues it: no run will read this mail${to.data.lane ? ` - the next run of its lane reads ${laneAddrIn(to.data.lane, h)}` : ''}`);
}
function mailGuard(stateDir, e, run, st) {
  if (e.by === 'migration') return;
  const d = e.data || {}, home = homeOf(stateDir), checkin = roleAddrIn('checkin', home?.id), controller = roleAddrIn('controller', home?.id);
  const runs = fold(readEvents(recordsFile(stateDir, 'run'))).items;
  const needRun = () => {
    if (!run) fail(`a run ${e.ev === 'create' ? 'sends' : 'reads'} mail as itself: META_RUN_ID is not set`);
    if (!runs[run]) fail(`${run} (META_RUN_ID) does not exist`);
    return runs[run];
  };
  if (e.ev === 'create') {
    if (ownRun(d.to, home) && !runs[d.to]) fail(`to ${d.to} does not exist`);
    if (ownRun(d.to, home)) noReader(runs, runs[d.to], home?.id);
    if (e.by !== 'worker') return;
    const me = needRun();
    if (d.from !== run) fail(`from must be ${run} (a run sends as itself)`);
    const ok = d.to !== run && (d.to === checkin || d.to === controller || d.to === me.data.parent);
    if (!ok) fail(`${run} may not mail ${d.to}: a run mails its parent, ${checkin} or ${controller}`);
  }
  if ((e.ev === 'deliver' || e.ev === 'ack') && e.by === 'worker') {
    needRun();
    if (e.ev === 'deliver' && d.run !== run) fail(`a run takes delivery for itself: run must be ${run} (got ${d.run})`);
    const m = st.items[e.id];
    if (m?.kind === 'mail' && !mailboxOf(runs, run, home?.id).has(m.data.to)) fail(`${e.id} is not addressed to ${run} (to ${m.data.to})`);
  }
}
// RM-26: a decision a check-in run writes carries the executor / model / effort that run started with (its runs.jsonl start) and how
// they were judged when it was made (RM-b-106 S12, floor.mjs checkinJudged): made_under { executor, model, effort, judged: 'floor' |
// 'replay' | 'none' } and, judged by the floor only, below_floor (floor.mjs checkinBelow). The replay report is read only for a model the
// floor does not rank. Only this stamps it (a caller's own made_under is dropped); no run, or a run start with no model, = no stamp.
function madeUnder(stateDir, d, by, run) {
  const { made_under: _, ...rest } = d;
  const r = by === 'checkin' && run ? fold(readEvents(recordsFile(stateDir, 'run'))).items[run] : null;
  if (!r?.data?.model) return rest;
  const { executor, model } = r.data, effort = r.data.effort ?? null, judged = checkinJudged({ executor, model }, claudeRank(model) ? null : replayScoresOf(stateDir));
  return { ...rest, made_under: { ...(executor ? { executor } : {}), model, effort, judged, ...(judged === 'floor' ? { below_floor: checkinBelow({ model, effort }).length > 0 } : {}) } };
}
// NORN-WATCH S4: a deliverable a queued run takes as an input (queue field `inputs`) cannot be parked (RM-b-69: or dropped) under it
function inputGuard(stateDir, id, word) {
  const q = Object.values(fold(readEvents(recordsFile(stateDir, 'run'))).items).find(r => r.state === 'queued' && (r.data.inputs || []).includes(id));
  if (q) fail(`${id} cannot be ${word}: queued run ${q.id}${q.data.lane ? ` (lane ${q.data.lane})` : ''} lists it in its inputs - withdraw that run first (norn stop ${q.id})`);
}

/**
 * Validate and append one event (plus the lane park / unpark events a question implies) under the log's lock,
 * then regenerate the views. Returns the appended primary envelope (an array of events = one batch -> the array of primaries). Throws RecordError(code 2) on invalid input.
 * opts: { now: () => Date, run, views: false | { questions, decisions, directives } paths (default state/views/), onViews(result) }
 */
/**
 * OOTB-R2 N-16: does the run named by env.META_RUN_ID belong to stateDir? Its state is META_RUN_STATE (the supervisor sets it), else
 * META_STATE (a check-in's tick env); neither = no claim either way (true: today's stamping). An agent that runs `meta` against
 * another project must not stamp that project's records with its own run id / role.
 */
export function launchedHere(stateDir, env = process.env) {
  const own = env.META_RUN_STATE || env.META_STATE;
  if (!own) return true;
  const n = p => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
  return n(own) === n(stateDir);
}
// META-Q-RECONCILE R1: an answer { from: DEC-m } takes the owner's words from the decision (data.owner_words or its quoted
// "owner verbatim: ..."), via = the decision's (else chat), choice = the option key its choice starts with. The words are the
// owner's, so the event is the owner's; a controller / check-in relaying them is named in relayed_by (RECORDS.md 3.4).
function answerFrom(st, ev) {
  const d = { ...(ev.data || {}) }, dec = st.items[d.from], q = st.items[ev.id];
  if (!dec || dec.kind !== 'decision') fail(`from ${d.from} is not a decision`);
  const words = ownerWordsOf(dec);
  if (!words) fail(`${dec.id} carries no owner words (owner_words, or "owner verbatim: \\"...\\""): it cannot answer ${ev.id} - mark it not an answer instead`);
  const out = { ...d, text: d.text ?? words, via: d.via ?? (typeof dec.data.via === 'string' ? dec.data.via : 'chat') };
  const key = d.choice ?? (q?.kind === 'question' ? choiceKeyOf(q, dec) : undefined);
  if (key !== undefined) out.choice = key;
  if (!CK.includes(ev.by)) return { ...ev, data: out };   // the owner's own act, or a role that may not relay (refused by the role table)
  return { ...ev, by: 'owner', data: { ...out, relayed_by: ev.by } };
}

// META-CONTROLLER C6 (SPEC sec. 5): every remote write is stamped. The dashboard runs a remote device's request inside
// writeOrigin.run({ via: 'remote:<device>' }) and clears it when the request ends; the envelope then carries via. Unset = no key (as before).
export const writeOrigin = new AsyncLocalStorage();
// Queue/start commits its run first, then reopens before returning. Never nest the runs and records locks; the tick repairs a crash between logs.
function runLaneReopens(stateDir, out) {
  const events = (Array.isArray(out) ? out : [out]).filter(e => e?.kind === 'run' && ['queue', 'start'].includes(e.ev) && e.data?.lane);
  if (!events.length) return [];
  forget(recordsFile(stateDir, 'run')); snap.getStore()?.folds.delete(stateDir);
  const lanes = loadShared(stateDir, 'lane').items, runs = loadShared(stateDir, 'run').items, seen = new Set(), home = homeOf(stateDir)?.id;
  return events.flatMap(e => {
    const id = laneId(e.data.lane, stateDir), act = seen.has(id) ? null : reopens(lanes[id], runs[e.id], runs, home);
    if (!act) return [];
    seen.add(id);
    return [{ kind: 'lane', ev: act, id, by: 'launcher', data: { run: e.id, why: act === 'unpark' ? `${e.id} runs a stage asked for after the park` : `${e.id} ${e.ev}: live work reopens its lane` } }];
  });
}
// Reopening is a repair after dispatch, never part of its success. Use the refusal feed; even a failed note must not undo dispatch.
function noteReopenFailure(stateDir, out, error) {
  try {
    const file = path.join(stateDir, 'scope', 'refusals.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const e of Array.isArray(out) ? out : [out]) if (e?.kind === 'run' && ['queue', 'start'].includes(e.ev) && e.data?.lane)
      fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), run: e.id, lane: e.data.lane, tool: 'lane unarchive',
        target: laneId(e.data.lane, stateDir), why: `lane reopen deferred to tick: ${error.message}` }) + '\n');
  } catch (e) { console.error(`lane reopen refusal could not be logged: ${e.message}`); }
}
// opts.beside { path: id => file, text }: a file named by the new item's id, written under the lock BEFORE the event is appended - a
// reader that sees the event always finds the file (CI 48312508245: a fill walked a queued row between its event and its queue spec, and
// withdrew it as "queue spec missing"). One event only; the lane reopens after it never carry it.
export function record(stateDir, evIn, { beside, ...opts } = {}) {
  const c = recordCtx(stateDir, evIn, opts);
  fs.mkdirSync(stateDir, { recursive: true });
  try {
    const out = withLock(c.lock, () => {
      const r = snap.run(newSnap(), () => { c.setIds(stateDir); return c.plan(); });
      if (beside && r.out) { const f = beside.path(r.out.id); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, beside.text); }
      const fd = fs.openSync(c.file, 'a');
      try { fs.writeSync(fd, r.text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); wrote(c.file); }
      if (r.views) { const v = writeViewSet(viewSet(stateDir, r.st, opts.views || {})); if (opts.onViews) opts.onViews(v); }
      return r.out;
    });
    try { for (const e of runLaneReopens(stateDir, out)) record(stateDir, e, { ...opts, run: e.data.run }); }
    catch (e) { noteReopenFailure(stateDir, out, e); }
    return out;
  } catch (e) { if (e instanceof RecordError && e.refusal) noteRefusal(stateDir, e.message, e.refusal); throw e; }
}
/** META-DASH-ASYNC R1 (option a): record() for the dash server's POST paths - the same lock file, checks and envelope, but the lock,
 * the reads (primed into a fresh snapshot under the lock), the append + fsync and the views on fs.promises: a slow syscall delays
 * only this write, never the event loop. The CLI keeps record(). */
export async function recordAsync(stateDir, evIn, { beside, ...opts } = {}) {
  const c = recordCtx(stateDir, evIn, opts), fp = fs.promises;
  await fp.mkdir(stateDir, { recursive: true });
  try {
    const out = await withLockAsync(c.lock, () => snap.run(newSnap(), async () => {
      await primeRecords(stateDir, c.file);
      c.setIds(stateDir);
      const r = c.plan();
      if (beside && r.out) { const f = beside.path(r.out.id); await fp.mkdir(path.dirname(f), { recursive: true }); await fp.writeFile(f, beside.text); }
      const fh = await fp.open(c.file, 'a');
      try { await fh.write(r.text); await fh.sync(); } finally { await fh.close(); wrote(c.file); }
      if (r.views) { const v = await writeViewSetAsync(viewSet(stateDir, r.st, opts.views || {}), 'dashboard'); if (opts.onViews) opts.onViews(v); }
      return r.out;
    }));
    try { for (const e of runLaneReopens(stateDir, out)) await recordAsync(stateDir, e, { ...opts, run: e.data.run }); }
    catch (e) { noteReopenFailure(stateDir, out, e); }
    return out;
  } catch (e) { if (e instanceof RecordError && e.refusal) noteRefusal(stateDir, e.message, e.refusal); throw e; }
  finally { if (snap.getStore()) { snap.getStore().folds.delete(stateDir); forget(c.file); } }   // the caller's snapshot reads the write
}
function recordCtx(stateDir, evIn, opts) {
  const many = Array.isArray(evIn), evs = many ? evIn : [evIn];   // an array = one all-or-nothing batch of one kind (S3 --each)
  if (!evs.length) bad('no events');
  const kind = evs[0].kind;
  if (evs.some(e => e.kind !== kind)) bad('a batch holds one record kind');
  if (!KINDS[kind]) bad(`unknown kind ${JSON.stringify(kind)} (question | decision | directive | lane | run | mail)`);
  if (snap.getStore()) { snap.getStore().folds.delete(stateDir); forget(recordsFile(stateDir, kind)); }   // META-DASH-ASYNC R1: a write inside a request: its snapshot reads again
  const file = recordsFile(stateDir, kind);
  const lock = file.replace(/\.jsonl$/, '.lock');
  const now = opts.now || (() => new Date());
  const run = opts.run !== undefined ? opts.run : (process.env.META_RUN_ID && launchedHere(stateDir, process.env) ? process.env.META_RUN_ID : null);
  let ids = {};
  const via = writeOrigin.getStore()?.via ?? null;   // C6: a remote device's write (the dashboard sets it per request)
  // dash-speed S5: the checks plan on a plain read under the lock, never on a state store that has not polled the last append yet
  return { file, lock, setIds: s => { ids = { pfx: idPrefix(s), home: homeOf(s) }; }, plan: () => plainRead(plan) };
  /** the checked batch (no write): its jsonl text, the folded state after it, whether the views follow, the caller's result */
  function plan() {
    // RM-46 S1d (SPEC 3.8): a shared kind in a synced dir is checked against the merged view (own log + the copies); only the own
    // file is written. A transition on another home's record is written here and stays pending until its primary relays it.
    const home = ids.home, hs = home && SHARED_KINDS.includes(kind) ? homeStreams(stateDir, home, KINDS[kind].file) : null;
    const base = hs ? hs.streams[0].events : readEvents(file);
    const batch = [], pend = new Set();
    const refold = () => (hs ? foldHomes([{ ...hs.streams[0], events: [...base, ...batch] }, ...hs.streams.slice(1)], { bare_home: home.bare_home, own: home.id }) : fold([...base, ...batch]));
    let st = refold();
    // the relay (sync.mjs relayPass) of an event this log already committed: nothing to write
    if (opts.from_home && st.relayed?.includes(`${opts.from_home.home}:${opts.from_home.seq}`)) return { text: '', st, views: false, out: null };
    // SPEC 3.7 HLC: a shared event sorts after every event of the other homes this view holds (+1 s), and never before the own newest
    const stamp = () => {
      let t = Math.floor(now().getTime() / 1000) * 1000;
      if (hs) for (const [h, ms] of Object.entries(st.newest)) t = Math.max(t, h === home.id ? ms : ms + 1000);
      return isoSec(new Date(t));
    };
    // META-CONTROLLER C4: the lanes (and their holds) live in records.jsonl; a run / deliverable write reads them from there
    let lanes = null, runs = null;
    const runsOf = () => (runs ??= loadShared(stateDir, 'run').items), runOf = id => runsOf()[id];   // DEC-a-682 item 5: a worker's decision names its run's stage
    const laneItems = () => (KINDS[kind].file === 'records' ? st.items : (lanes ??= loadShared(stateDir, 'lane').items));
    const push = e => {
      if (e.by === 'checkin') {
        // the clock is read only for a lane that was ever claimed (a caller's clock may count its calls: the golden views)
        const it = st.items[e.id], ln = laneOfEvent(e, st, ids.home?.id), l = ln ? laneItems()[laneIdIn(it?.data?.lane === ln ? laneHere(it, ids.home, laneItems()) : ln, ids.home?.id)] : null, h = l?.history.some(x => x.ev === 'claim') ? holdOf(l, now().getTime()) : null;
        if (h) throw new RecordError(holdMessage(h), HELD_EXIT);
      }
      // SPEC 3.8: each home's check-ins (and controller) act only on its own lanes
      const ln = home && CK.includes(e.by) ? laneOfEvent(e, st, home.id) : null, lh = ln ? homePart(ln) : null;
      if (lh && lh !== home.id) fail(`L:${ln} belongs to home ${lh}: a ${e.by} acts only on the lanes of its own home (${home.id})`);
      if (e.kind === 'question' && e.ev === 'seen' && CK.includes(e.by) && e.data && e.data.until === undefined) e = { ...e, data: { ...e.data, until: isoSec(new Date(now().getTime() + SEEN_MIN * 60000)) } };
      const c = check(st, e, { ...ids, run, runOf, runsOf }), def = KINDS[c.kind].events[c.ev], to = typeof def.to === 'function' ? def.to(c.data) : def.to;
      // inbox-thread S3: first writer wins on the thread - another writer's fresh seen mark on the waiting messages holds it
      const held = c.kind === 'question' && (c.ev === 'reply' || c.ev === 'seen') ? seenFresh(st.items[c.id], now().getTime()) : null;
      if (held && held.who !== c.by) throw new RecordError(seenMessage(c.id, held), HELD_EXIT);
      const p = hs && def.from !== null ? primaryOf(st.items[c.id], home.bare_home) : home?.id;
      if (hs && p !== home.id) {
        const twin = (st.pending[c.id] || []).find(x => x.ev === c.ev);
        if (twin) fail(`${c.id} already has a pending ${c.ev} from home ${twin.home} (seq ${twin.seq}), waiting for home ${p} to commit it - nobody ${c.ev}s twice`);
      }
      // `to`: the state the event moves its item to, for a reader whose table does not know the event (fold, MAIL-28)
      const env = { v: 1, seq: st.seq + 1, ts: hs ? stamp() : isoSec(now()), id: c.id, kind: c.kind, ev: c.ev, ...(to ? { to } : {}), by: c.by, run, ...(via ? { via } : {}),
        ...(opts.from_home ? { from_home: opts.from_home } : {}), data: c.data };
      if (hs && p !== home.id) pend.add(env);
      batch.push(env);
      // Local seq is strictly increasing and this fold is private until the whole
      // batch validates. A shared event can reorder or relay pending work.
      if (hs) st = refold();
      else { st.seq = env.seq; applyEv(st, env); }
      return env;
    };
    const primaries = [];
    // META-ROADMAP S1: an item batch (norn road apply) names its own earlier creates as $n (n = index in the batch)
    const ref$ = v => (typeof v === 'string' && /^\$\d+$/.test(v) ? (primaries[Number(v.slice(1))]?.id ?? bad(`${v}: no earlier event ${v.slice(1)} in this batch`)) : v);
    for (let ev of evs) {
    // Two dispatches may both see archived (or parked) before either takes this lock. Only the first needs the event.
    if (kind === 'lane' && ['unarchive', 'unpark'].includes(ev.ev) && ev.by === 'launcher' && st.items[ev.id]?.state === 'active' && liveRunForLane(runOf(ev.data?.run), ev.id, home?.id)) continue;
    if (kind === 'item') {
      const d = { ...(ev.data || {}) };
      for (const k of ['parent', 'after']) if (k in d) d[k] = ref$(d[k]);
      ev = { ...ev, id: ref$(ev.id), data: d };
    }
    if (kind === 'lane' && ev.ev === 'archive' && ev.by !== 'migration') archiveGuard(stateDir, laneName(ev.id || '', stateDir), ev, opts.onMain);
    if (kind === 'waiver' && ev.ev === 'create' && ev.by === 'checkin') waiverGuard(stateDir, ev.data || {});
    if (kind === 'deliverable' && ['park', 'drop'].includes(ev.ev) && ev.by !== 'migration') inputGuard(stateDir, ev.id, ev.ev === 'drop' ? 'dropped' : 'parked');
    if (kind === 'mail') mailGuard(stateDir, ev, run, st);
    // META-Q-RECONCILE R1: an owner pick in a decision closes the Q it answers in the same step, or the write is refused
    const caller = ev.by;
    let reply;   // inbox-thread S2: a decision's closing note for the Q it answers - its own reply event in that thread, not DEC data
    if (kind === 'decision' && ev.ev === 'create' && caller !== 'migration') {
      const { reply: r, ...d } = ev.data || {}, g = ownerPickGuard(st.items, d, i => laneHere(i, home, st.items));
      reply = r;
      if (reply !== undefined && !d.answers) bad('--reply needs --answers Q-n: the reply is written in that question\'s thread');
      // NORN-WATCH S3 + META-CHECKIN-GUARDS R1 guard B (checkinguards.ownerOnlyRefusal, the grader's too): an open owner_only Q is
      // ruled by the owner only (DIR-47 covers every other Q) - exit 7, noted on the writer's run (the Runs page shows it)
      const oo = d.answers ? ownerOnlyRefusal(st.items[d.answers], caller) : null;
      if (oo) throw Object.assign(new RecordError(oo, OWNER_ONLY_EXIT), { refusal: { guard: 'owner-only', lane: d.lane ?? null, answers: d.answers } });
      if (g) throw new RecordError(`${g.id} is open on lane ${d.lane} - pass --answers ${g.id} or --not-an-answer`, 3);
      if (d.answers && st.items[d.answers]?.state === 'open' && carriesOwnerPick(d) && !d.owner_words)
        bad(`${d.answers} is open: --answers with an owner pick needs --owner-words "<the owner's words, verbatim>" (they answer it in the same step)`);
      ev = { ...ev, data: madeUnder(stateDir, d, caller, run) };
    }
    if (kind === 'question' && ev.ev === 'answer' && ev.data?.from !== undefined && caller !== 'migration') ev = answerFrom(st, ev);
    const primary = push(ev);
    primaries.push(primary);
    if (pend.has(primary)) continue;   // pending: what the event implies (the apply, the lane park) is the primary's relay to write
    const closeQ = (qid, from) => {   // the answer (from the DEC) + the apply when the caller may apply
      const a = push(answerFrom(st, { kind: 'question', ev: 'answer', id: qid, by: caller, data: { from } }));
      if (!pend.has(a) && KINDS.question.events.apply.roles.includes(caller)) {   // pending: its home writes what the answer implies
        push({ kind: 'question', ev: 'apply', id: qid, by: caller, data: { refs: [from] } });
        unparkFor(qid, caller);
      }
      return a;
    };
    const parkFor = (id, q, by) => push({ kind: 'lane', ev: 'park', id, by, data: { why: `blocked by ${q.id}: ${q.data.title}`, q: q.id } });
    const unparkFor = (qid, by) => {
      if (by !== 'migration' && !KINDS.lane.events.unpark.roles.includes(by)) return;
      for (const l of Object.values(st.items)) {
        if (l.kind !== 'lane' || l.state !== 'parked' || l.park?.q !== qid) continue;
        // Only the first blocker could park an active lane. Transfer its park
        // within this append, using each question's home for unqualified names.
        const next = Object.values(st.items).find(q => q.kind === 'question' && ['open', 'answered'].includes(q.state)
          && q.data.blocks?.some(name => laneIdIn(name, homeOfId(q.id, home?.bare_home)) === l.id));
        push({ kind: 'lane', ev: 'unpark', id: l.id, by, data: { q: qid } });
        if (next) parkFor(l.id, next, by);
      }
    };
    // the reply before the answer (one act): the thread reads the owner's words, the reply, then the close it announces
    if (reply !== undefined) push({ kind: 'question', ev: 'reply', id: primary.data.answers, by: caller, data: { text: reply } });
    if (kind === 'decision' && ev.ev === 'create' && caller !== 'migration' && primary.data.answers && primary.data.owner_words && st.items[primary.data.answers]?.state === 'open')
      closeQ(primary.data.answers, primary.id);
    if (kind === 'question' && ev.ev === 'answer' && primary.data.from && KINDS.question.events.apply.roles.includes(caller)) {
      push({ kind: 'question', ev: 'apply', id: primary.id, by: caller, data: { refs: [primary.data.from] } });
      unparkFor(primary.id, caller);
    }
    // Lane parking follows the blocking question (3.4: "Parked is set by the Q that blocks it and cleared by its apply").
    if (kind === 'question' && ev.ev === 'create') {
      for (const name of primary.data.blocks || []) {
        const l = st.items[laneIdIn(name, ids.home?.id)];
        if (l?.state === 'active') parkFor(l.id, primary, ev.by);
      }
    }
    if (kind === 'question' && ['apply', 'supersede', 'withdraw'].includes(ev.ev)) unparkFor(primary.id, ev.by);
    }
    // Local reminders share the file but not the merged projections.
    return { text: batch.map(e => JSON.stringify(e) + '\n').join(''), st, views: opts.views !== false && KINDS[kind].file === 'records' && SHARED_KINDS.includes(kind),
      out: many ? primaries : primaries[0] };
  }
}
/**
 * META-CHECKIN-GUARDS R1: a guard's refusal noted on the refused writer's own RUNNING run (env META_RUN_ID, when it belongs to this
 * state: launchedHere) as a run `refuse` event - nothing else happened, the next tick and the Runs page see it. No run = no note.
 */
export function noteRefusal(stateDir, why, { guard, ...extra }, env = process.env) {
  const id = env.META_RUN_ID;
  if (!id || !launchedHere(stateDir, env)) return null;
  if (fold(readEvents(recordsFile(stateDir, 'run'))).items[id]?.state !== 'running') return null;
  return record(stateDir, { kind: 'run', ev: 'refuse', id, by: 'launcher', data: { guard, why, ...extra } }, { run: id });
}
/** DWARVES S2 R7: a merge-step red on the run that made deliverable dlv ({ dlv, gate, sha }); no run, or a run this state does not
 * hold, = no note (an old deliverable's run may be gone). A record that fails is the caller's to log: the red itself stands. */
export function noteRed(stateDir, run, { dlv, gate, sha }) {
  if (!run || !fold(readEvents(recordsFile(stateDir, 'run'))).items[run]) return null;
  return record(stateDir, { kind: 'run', ev: 'red', id: run, by: 'launcher', data: { dlv, gate, sha } });
}
