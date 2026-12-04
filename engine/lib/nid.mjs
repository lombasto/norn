// The one id rule (<P>-n, <P>-<home>-n): every module builds its id regexes from NID, so a home's ids (RUN-b-12) parse everywhere.
// Its own module with no imports: the dash's browser modules (docs, home, prose) load it too, served at /lib/nid.mjs (server.mjs).
export const NID = p => `${p}-(?:[a-z][a-z0-9]{0,15}-)?\\d+`;
