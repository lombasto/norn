// The files the browser loads (W9D10 moved them off server.mjs): the page (index.html with this start's token and boot, the wordmark when
// the art has one), GET /api/token (a page loaded before a restart renews its token), the web app manifest, the dashboard's browser modules, the two lib
// modules they import, the pages' modules and sheets, the pinned vendor libraries, the Norn look and the owner's art. Which URL is which
// file is engine/lib/dashserved.mjs's table (RM-a-95 S1: a browser profile maps its URLs through it too); pages/, css/ and vendor/ are
// served by their listing, so a new page module or sheet needs no line. None reads project state: no snapshot is primed.
// o.dashDir: the folder served (a test points it at a temp copy); o.artDir: the Norn art drop-in folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTextA, existsA, readdirA } from '../../lib/fsnap.mjs';
import { SERVED, TYPES, typeOf, servedFile } from '../../lib/dashserved.mjs';
import { ART_FILES } from '../norn/assets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const text = async f => { const t = await readTextA(f); if (t === null) throw Object.assign(new Error('Not found'), { status: 404 }); return t; };

export default cx => {
  const { o, fail } = cx, bare = fn => Object.assign(fn, { stateless: true });
  const DIR = o.dashDir ?? path.join(HERE, '..'), ART = o.artDir ?? path.join(DIR, 'norn', 'art');
  /** a URL path -> the file served for it on disk (engine/dash under DIR) | null: the table's answer, engine/lib beside this folder */
  const disk = u => { const p = servedFile(u); return !p ? null : p.startsWith('engine/lib/') ? path.join(HERE, '..', '..', 'lib', p.slice(11)) : path.join(DIR, p.slice(12)); };
  /** a file of a served folder by its listing: a name it does not hold, or of no served type, is 404 */
  const listed = dir => bare(async ({ rest, send }) => {
    const type = typeOf(rest), f = disk(`/${dir}/${rest}`);
    if (!f || !(await readdirA(path.join(DIR, dir))).some(d => d.isFile() && d.name === rest)) throw fail(404, 'Not found');
    send(200, type.startsWith('text/') ? await text(f) : await fs.promises.readFile(f), type);
  });
  const js = f => bare(async ({ send }) => send(200, await text(f), TYPES.mjs));
  return {
    routes: {
      'GET /': bare(async ({ who, send }) => send(200, (await text(disk('/'))).replace('data-asset="wordmark"', `data-asset="wordmark"${(await existsA(path.join(ART, 'wordmark.png'))) ? ' src="/norn/art/wordmark.png"' : ''}`)
        .replace('__TOKEN__', JSON.stringify(cx.token)).replace('__BOOT__', JSON.stringify(cx.boot)).replace('__REMOTE__', JSON.stringify(who.device ? { device: who.device.id, name: who.device.name } : null)), 'text/html; charset=utf-8')),
      // inbox-live S4: its own origin only: the gate refused another Host / Origin, a cross-site fetch and an unpaired device; another
      // port or a typed address is refused here; no CORS header, so no other origin reads it
      'GET /api/token': bare(({ req }) => { const s = req.headers['sec-fetch-site']; if (s !== undefined && s !== 'same-origin') throw fail(403, 'The token is for this page only'); return { token: cx.token, boot: cx.boot }; }),
      // dash-speed S15: the web app manifest (the browser's Install: an app window on the same origin, so the token flow above holds);
      // its icons are art files of the asset map (app-*), served by /norn/art/ below. A paired phone reaches it like any GET (index.html
      // asks with its cookie: crossorigin="use-credentials"); an unpaired one gets only the pairing page
      'GET /manifest.webmanifest': bare(async ({ send }) => send(200, await text(path.join(DIR, 'manifest.webmanifest')), 'application/manifest+json; charset=utf-8')),
      ...Object.fromEntries([...SERVED.root.map(f => `/${f}`), ...SERVED.lib.map(f => `/lib/${f}`)].map(u => [`GET ${u}`, js(disk(u))])),
      ...Object.fromEntries(SERVED.listed.map(d => [`GET /${d}/*`, listed(d)])),
      'GET /norn/*': bare(async ({ rest, send }) => {
        if (rest === 'assets.json') { const has = await Promise.all(ART_FILES.map(f => existsA(path.join(ART, f)))); return send(200, { present: ART_FILES.filter((f, i) => has[i]).map(f => f.replace(/\.png$/, '')) }); }
        const am = rest.match(/^art\/([a-z0-9-]+\.png)$/);   // the owner's art pick, by the asset map's file names only
        if (am && ART_FILES.includes(am[1]) && await existsA(path.join(ART, am[1]))) return send(200, await fs.promises.readFile(path.join(ART, am[1])), 'image/png');
        const f = disk(`/norn/${rest}`);
        if (!f) throw fail(404, 'Not found');
        send(200, await text(f), typeOf(rest));
      }),
    },
  };
};
