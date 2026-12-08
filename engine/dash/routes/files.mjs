// The files the browser loads (W9D10 moved them off server.mjs): the page (index.html with this start's token and boot, the wordmark when
// the art has one), GET /api/token (a page loaded before a restart renews its token), the web app manifest, the dashboard's browser modules, the two lib
// modules they import, the pages' modules and sheets, the pinned vendor libraries, the Norn look and the owner's art. pages/, css/ and
// vendor/ are served by their listing, so a new page module or sheet needs no line here; the root modules and the Norn look keep their
// lists (their folders also hold server-side modules and build files). None reads project state: no snapshot is primed.
// o.dashDir: the folder served (a test points it at a temp copy); o.artDir: the Norn art drop-in folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTextA, existsA, readdirA } from '../../lib/fsnap.mjs';
import { ART_FILES } from '../norn/assets.mjs';

const ROOT = ['ui.mjs', 'docs.mjs', 'prose.mjs', 'ledger.mjs', 'adopt.mjs', 'home.mjs', 'shell.mjs', 'cells.mjs', 'cards.mjs', 'widgets.mjs', 'insparts.mjs', 'subviews.mjs', 'terms.mjs', 'guardparts.mjs', 'docparts.mjs', 'activity.mjs', 'testparts.mjs', 'srchistory.mjs', 'diffview.mjs', 'goto.mjs', 'confirm.mjs', 'chatview.mjs', 'cwindow.mjs'];
// activity.mjs's one lib import (TEST-GOVERNANCE S1: the test-command classifier); the id rule docs / home / prose build their id patterns from (cli-faults S4)
const LIB = ['testcmd.mjs', 'nid.mjs'];
// the Norn look (META-VISUAL-B): its modules + stylesheet; art files only by the asset map
const NORN = ['palette.mjs', 'pixel.mjs', 'assets.mjs', 'motion.mjs', 'look.mjs', 'norn.css',
  'orc.mjs',   // META-TEND P6: SloppaChoppa's stage
  'dwarf.mjs'];   // DWARVES 3.4: the dwarf icon cells.mjs draws beside every name
const TYPES = { js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', png: 'image/png' };
const HERE = path.dirname(fileURLToPath(import.meta.url)), typeOf = f => TYPES[f.split('.').pop()];
const text = async f => { const t = await readTextA(f); if (t === null) throw Object.assign(new Error('Not found'), { status: 404 }); return t; };

export default cx => {
  const { o, fail } = cx, bare = fn => Object.assign(fn, { stateless: true });
  const DIR = o.dashDir ?? path.join(HERE, '..'), ART = o.artDir ?? path.join(DIR, 'norn', 'art');
  /** a file of a served folder by its listing: a name it does not hold, or of no served type, is 404 */
  const listed = dir => bare(async ({ rest, send }) => {
    const type = typeOf(rest), f = path.join(DIR, dir, rest);
    if (!/^[a-z0-9.-]+$/.test(rest) || !type || !(await readdirA(path.join(DIR, dir))).some(d => d.isFile() && d.name === rest)) throw fail(404, 'Not found');
    send(200, type.startsWith('text/') ? await text(f) : await fs.promises.readFile(f), type);
  });
  const js = f => bare(async ({ send }) => send(200, await text(f), TYPES.mjs));
  return {
    routes: {
      'GET /': bare(async ({ who, send }) => send(200, (await text(path.join(DIR, 'index.html'))).replace('data-asset="wordmark"', `data-asset="wordmark"${(await existsA(path.join(ART, 'wordmark.png'))) ? ' src="/norn/art/wordmark.png"' : ''}`)
        .replace('__TOKEN__', JSON.stringify(cx.token)).replace('__BOOT__', JSON.stringify(cx.boot)).replace('__REMOTE__', JSON.stringify(who.device ? { device: who.device.id, name: who.device.name } : null)), 'text/html; charset=utf-8')),
      // inbox-live S4: its own origin only: the gate refused another Host / Origin, a cross-site fetch and an unpaired device; another
      // port or a typed address is refused here; no CORS header, so no other origin reads it
      'GET /api/token': bare(({ req }) => { const s = req.headers['sec-fetch-site']; if (s !== undefined && s !== 'same-origin') throw fail(403, 'The token is for this page only'); return { token: cx.token, boot: cx.boot }; }),
      // dash-speed S15: the web app manifest (the browser's Install: an app window on the same origin, so the token flow above holds);
      // its icons are art files of the asset map (app-*), served by /norn/art/ below. A paired phone reaches it like any GET (index.html
      // asks with its cookie: crossorigin="use-credentials"); an unpaired one gets only the pairing page
      'GET /manifest.webmanifest': bare(async ({ send }) => send(200, await text(path.join(DIR, 'manifest.webmanifest')), 'application/manifest+json; charset=utf-8')),
      ...Object.fromEntries(ROOT.map(f => [`GET /${f}`, js(path.join(DIR, f))])),
      ...Object.fromEntries(LIB.map(f => [`GET /lib/${f}`, js(path.join(HERE, '..', '..', 'lib', f))])),
      'GET /pages/*': listed('pages'), 'GET /css/*': listed('css'), 'GET /vendor/*': listed('vendor'),
      'GET /norn/*': bare(async ({ rest, send }) => {
        if (rest === 'assets.json') { const has = await Promise.all(ART_FILES.map(f => existsA(path.join(ART, f)))); return send(200, { present: ART_FILES.filter((f, i) => has[i]).map(f => f.replace(/\.png$/, '')) }); }
        const am = rest.match(/^art\/([a-z0-9-]+\.png)$/);   // the owner's art pick, by the asset map's file names only
        if (am && ART_FILES.includes(am[1]) && await existsA(path.join(ART, am[1]))) return send(200, await fs.promises.readFile(path.join(ART, am[1])), 'image/png');
        if (!NORN.includes(rest)) throw fail(404, 'Not found');
        send(200, await text(path.join(DIR, 'norn', rest)), typeOf(rest));
      }),
    },
  };
};
