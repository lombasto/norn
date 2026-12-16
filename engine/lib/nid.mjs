// The one id rule (<P>-n, <P>-<home>-n): every module builds its id regexes from NID, so a home's ids (RUN-b-12) parse everywhere.
// Its own module with no imports: the dash's browser modules (docs, home, prose) load it too, served at /lib/nid.mjs (server.mjs).
export const NID = p => `${p}-(?:[a-z][a-z0-9]{0,15}-)?\\d+`;
export const idNum = id => Number(String(id).match(/-(\d+)$/)?.[1]);   // F8: the trailing number (a home id may hold digits: Q-b2-12)
export const idHome = id => String(id).match(/^[A-Z]+-([a-z][a-z0-9]{0,15})-\d+$/)?.[1] ?? null;
