// pictures-view S2 (RM-b-112): the one picture strip - every picture the page draws (a question's body, each message of its thread, each
// option, each chat line) goes through picStrip. A row's `pics` are judged by the server (routes/inbox.mjs qPics, S1): `shown` are real
// paths, loaded through GET /api/file and never written raw; `out` are the ones it refused, said by name and reason, their path never
// reaching the page. A chat line names its pictures unjudged (home.mjs imagePaths): its caller passes { shown: images, out: [] }.
// Pure: the browser loads it as /pics.mjs (engine/lib/dashserved.mjs), node --test imports it.
import { esc } from './cells.mjs';

const base = p => String(p).split(/[\\/]/).pop();
/** The dashboard URL of a file inside the allow-listed roots (server: GET /api/file). */
export const fileUrl = (project, p) => `/api/file?project=${encodeURIComponent(project)}&path=${encodeURIComponent(p)}`;
/** the words of each reason the server's judge (routes/controller.mjs picOk) gives for a picture it will not show */
export const PIC_WHY = { outside: 'outside the folders the dashboard shows (the project, its state, the briefs folder, run and lane worktrees and NOTES folders)',
  secret: 'in a folder that holds keys', missing: 'not found', image: 'not a picture (png, jpg, webp, gif)', large: 'larger than 32 MB', absolute: 'not an absolute path' };
/** pics { shown, out } -> the strip: a figure per shown picture, a line per refused one; '' with neither. S3: each picture is a button that
 *  opens the viewer (picview.mjs, the act pic-open) on its group - the caller names it: the pictures it steps through. On an option card too:
 *  the card's own tap skips a button (pages/inbox-acts.mjs pickClick). label leads each alt and the button's words (an option's "(a) ") */
export function picStrip(pics, project, { group = '', label = '' } = {}) {
  const shown = pics?.shown || [], out = pics?.out || [];
  if (!shown.length && !out.length) return '';
  const fig = p => { const n = esc(base(p)), l = esc(label);
    return `<figure class="pic"><button type="button" class="picopen" data-act="pic-open" data-pic="${esc(p)}" data-group="${esc(group)}" aria-label="Open ${l}${n} large"><img src="${esc(fileUrl(project, p))}" loading="lazy" alt="${l}${n}"></button><figcaption class="mono">${n}</figcaption></figure>`; };
  return `<div class="pics">${shown.map(fig).join('')}${out.map(o => picOutLine(o.name, PIC_WHY[o.why] ?? o.why)).join('')}</div>`;
}
/** the one line of a picture not shown: its name and the reason (a refused one in the strip, a failed one in its figure's place) */
export const picOutLine = (name, words) => `<div class="small mute picout"><span class="mono">${esc(name)}</span> not shown: ${esc(words)}</div>`;
/** S4: the status and the JSON of a picture's URL asked again -> its words: the server's key (GET /api/file's why) when PIC_WHY has it, else
 *  the status alone (two reasons share 403: none is guessed from it), with no answer at all just "did not load" */
export const picFailWords = (status, body) => (Object.hasOwn(PIC_WHY, String(body?.why)) ? PIC_WHY[body.why] : status ? `did not load (HTTP ${status})` : 'did not load');
/** S4: a chat line's pictures are not judged, and a judged one can be gone by load time: an <img> of a .pic that fails -> its figure is
 *  replaced by picOutLine with the server's reason. The page's one capture listener on document (an img's error does not bubble) calls it.
 *  The memo holds each src's PROMISE of the words (null: it loads now): one request per picture, however often its rows are drawn */
export function createPicFail({ fetch }) {
  const memo = new Map();
  const ask = src => fetch(src).then(async r => { if (r.ok) { r.body?.cancel(); return null; }   // a passing fault: it loads now, the figure stays
    try { return picFailWords(r.status, await r.json()); } catch { return picFailWords(r.status, {}); } },   // a body that is no JSON: the status alone
  () => picFailWords(0));   // no answer at all (offline, the dashboard closed): said so, not retried
  return ev => { const img = ev.target, f = img?.tagName === 'IMG' ? img.closest('figure.pic') : null; if (!f) return;
    const src = img.getAttribute('src'); if (!memo.has(src)) memo.set(src, ask(src));
    return memo.get(src).then(w => { if (w !== null && f.parentNode) f.outerHTML = picOutLine(f.querySelector('figcaption')?.textContent ?? '', w); }); };   // a figure redrawn away meanwhile: nothing to replace
}
