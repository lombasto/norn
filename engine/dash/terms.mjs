// UX review 4: one name and one count per thing. The words are the glossary in engine/dash/README.md ("Words"); the counts of the same
// thing come from these functions only, so the status strip, the Inbox, the bar badge, the page title, the Lanes needs and the Controller filter agree.
// Pure, no I/O: the server (server.mjs) and the browser (ui.mjs, home.mjs) both load it.

/** an Inbox row that waits for you: every row but a resolved question (INBOX-REPLIES: the Resolved view keeps its thread) and an
 * enforce card already asked for (its directive exists), the dashboard speed row while a speed-fix lane works on it (perf-decay D2: with
 * none it asks "queue a fix lane or waive 7 days"; since D1 a starved machine opens no breach, so the badge moves only for Norn's own
 * slowness) and the Context information row (context-breakdown S7: an advisory, it asks nothing). The Inbox holds only what the owner must answer (UI redesign 2026-11-20). */
export const isNeed = i => !!i && i.type !== 'resolved' && !(i.type === 'speed' && !i.ask) && i.type !== 'context' && !(i.type === 'enforce' && i.asked);
/** the rows of an Inbox list that need you */
export const needsOf = items => (items || []).filter(isNeed);
/** THE needs-you count of an Inbox list */
export const needsYou = items => needsOf(items).length;
