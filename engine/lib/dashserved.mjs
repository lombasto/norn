// RM-a-95 S1: the files the dashboard serves to the browser, as one table from a URL path to the repo file it is. routes/files.mjs serves
// from it, and a browser profile (codetimeadd.mjs) places its http://127.0.0.1:<port>/... frames through it; it lives in engine/lib
// because lib may not import engine/dash. pages/, css/ and vendor/ are served by their listing (a new page module or sheet needs no line
// here), so servedFile is pure: a name of the right shape and type in such a folder maps to its path, and the route checks the listing.
// The root modules, the lib modules and the Norn look keep their lists: their folders also hold server-side modules and build files.
// tests/dashserved.test.mjs checks the lists against codemapgraph.mjs browserOf (what the page's module scripts reach).

/** the served types by extension */
export const TYPES = { js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', png: 'image/png' };
export const typeOf = f => TYPES[f.split('.').pop()];
export const SERVED = {
  root: ['ui.mjs', 'docs.mjs', 'prose.mjs', 'ledger.mjs', 'adopt.mjs', 'home.mjs', 'shell.mjs', 'cells.mjs', 'cards.mjs', 'widgets.mjs', 'insparts.mjs', 'subviews.mjs', 'guardparts.mjs', 'docparts.mjs', 'activity.mjs', 'testparts.mjs', 'srchistory.mjs', 'diffview.mjs', 'goto.mjs', 'confirm.mjs', 'chatview.mjs', 'cwindow.mjs',
    'icons.mjs',   // cw-looks B1: the one icon set (shell.mjs's page bar, cwindow.mjs's window)
    'usecount.mjs',   // RM-a-95 S2: the page's own use counter
    'pics.mjs',   // pictures-view S2: the one picture strip
    'picview.mjs'],   // pictures-view S3: the picture viewer
  // activity.mjs's one lib import (TEST-GOVERNANCE S1: the test-command classifier); the id rule docs / home / prose build their id patterns from (cli-faults S4)
  lib: ['testcmd.mjs', 'nid.mjs',
    'runchain.mjs',   // when a run ended (home.mjs's thread), its live states (widgets.mjs, docparts.mjs, pages/docs.mjs)
    'instrwords.mjs',   // who loads an instruction file (docparts.mjs, insparts.mjs, pages/docs.mjs, pages/context.mjs)
    'pictext.mjs'],   // pictures-view S5: the pictures a text names and the reasons' words (home.mjs, pics.mjs)
  // the Norn look (META-VISUAL-B): its modules + stylesheet; art files only by the asset map (routes/files.mjs, the owner's drop-in folder, no repo file)
  norn: ['palette.mjs', 'pixel.mjs', 'assets.mjs', 'motion.mjs', 'look.mjs', 'norn.css',
    'orc.mjs',   // META-TEND P6: SloppaChoppa's stage
    'dwarf.mjs'],   // DWARVES 3.4: the dwarf icon cells.mjs draws beside every name
  listed: ['pages', 'css', 'vendor'],
};
const DASH = 'engine/dash/';

/** a URL path the browser loaded (no query) -> the project path of the repo file the dashboard serves for it | null (not a served file) */
export function servedFile(u) {
  if (u === '/') return DASH + 'index.html';
  const m = /^\/(?:([a-z]+)\/)?([^/]+)$/.exec(u);
  if (!m) return null;
  const [, dir, f] = m;
  if (!dir) return SERVED.root.includes(f) ? DASH + f : null;
  if (dir === 'lib') return SERVED.lib.includes(f) ? 'engine/lib/' + f : null;
  if (dir === 'norn') return SERVED.norn.includes(f) ? `${DASH}norn/${f}` : null;
  return SERVED.listed.includes(dir) && /^[a-z0-9.-]+$/.test(f) && !/^\.|\.\./.test(f) && typeOf(f) ? `${DASH}${dir}/${f}` : null;
}
