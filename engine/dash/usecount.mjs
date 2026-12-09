// RM-a-95 S2: the dashboard page counts its own use (docs/code-use.md "The browser"). Without instrumenting a module, the page knows
// which page it rendered and which action it ran, each a call of a named function of a served module: the page module's render
// function (pageFn) and the acts module's handler (by its key). The counts stay in memory and leave in one post at most once per 15
// minutes (on the count that comes due: no timer) and at pagehide; the server decides whether they count (codeuse.mjs countBrowser).
// Pure (the clock and the send are given), so tests/usecount.test.mjs drives it in node.

export const USE_POST_MS = 15 * 60000;
// the page whose render function is not `<tab>` in `/pages/<tab>.mjs` (ui.mjs renderTab's table)
const PAGE_FN = { lanes: ['/pages/lanes.mjs', 'lanesPage'], slop: ['/pages/slop.mjs', 'slopPage'], records: ['/pages/ledger.mjs', 'records'], ledger: ['/pages/ledger.mjs', 'ledger'], adopt: ['/adopt.mjs', 'renderAdopt'] };
/** a page id -> [the served URL of its module, its render function's name] */
export const pageFn = tab => PAGE_FN[tab] ?? [`/pages/${tab}.mjs`, tab];

/** send(files) posts { <served URL>: { <name>: calls } }; now: the clock -> { count(url, name), take() -> files | null, hide() (pagehide) } */
export function useCounter({ send, now = Date.now, every = USE_POST_MS }) {
  let files = {}, last = now();
  const take = () => { const f = files; files = {}; return Object.keys(f).length ? f : null; };
  const post = () => { const f = take(); if (f) { last = now(); send(f); } };
  return {
    count(url, name) { const m = (files[url] ??= {}); m[name] = (m[name] || 0) + 1; if (now() - last >= every) post(); },
    take, hide: post,
  };
}
