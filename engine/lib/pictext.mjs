// pictures-view S5 (RM-b-112): the pure parts of a picture named in a text, shared by the dashboard (home.mjs, pics.mjs, routes/inbox.mjs)
// and the doors that write a question or a reply (mcp.mjs, cmd/rec.mjs: chatact.mjs picsNotDrawn). In engine/lib because lib may not
// import engine/dash; the browser loads it as /lib/pictext.mjs (dashserved.mjs SERVED.lib). No node import: it runs in the page too.

/** Absolute image paths named in a text (Windows drive or POSIX root; png / jpg / jpeg / webp / gif), forward slashes, in order, once. */
export function imagePaths(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/(?:^|[\s"'`(\[<=])((?:[A-Za-z]:[\\/]|\/)[^\s"'`<>|*?()\[\]]+?\.(?:png|jpe?g|webp|gif))(?=$|[\s"'`)\]>,.;:!])/gi)) {
    const p = m[1].replace(/\\/g, '/');
    if (!/^\/\//.test(p) && !out.includes(p)) out.push(p);
  }
  return out;
}
/** the words of each reason the judges (routes/controller.mjs picOk, chatact.mjs picWhy) give for a picture Norn will not draw */
export const PIC_WHY = { outside: 'outside the folders the dashboard shows (the project, its state, the briefs folder, run and lane worktrees and NOTES folders)',
  secret: 'in a folder that holds keys', missing: 'not found', image: 'not a picture (png, jpg, webp, gif)', large: 'larger than 32 MB', absolute: 'not an absolute path' };
/** [{ name, why }] -> the lines a door answers with after its write: one per picture (its name only, never its folder), then the remedy once
 *  when a picture lies elsewhere or is gone; [] with none */
export const notDrawnLines = out => (out.length ? [...out.map(o => `${o.name} will not be drawn: ${PIC_WHY[o.why] ?? o.why}.`),
  ...(out.some(o => ['outside', 'missing'].includes(o.why)) ? ["Put the picture under the project root, its state or the lane's NOTES folder and name that path in a reply."] : [])] : []);
