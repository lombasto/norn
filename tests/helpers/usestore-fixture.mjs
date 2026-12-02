// RM-a-92 code-use S7: a folded store of code use for a test (codeusestore.mjs): the files written into the repo, one spool line (S1's
// shape, weighted w runs) counting their functions and blocks by character offset, then folded - so useFile answers with lines.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { slotFile } from '../../engine/lib/codeuse.mjs';
import { foldUse } from '../../engine/lib/codeusestore.mjs';

/** o: { state, repo, files: { path: text }, hits: { path: { f: [[name, offset, calls]], b: [[from, to, calls]] } }, w (runs), now } -> foldUse's answer */
export function foldedUse({ state, repo, files, hits, w = 1, now = Date.now() }) {
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), t); }
  const at = now - 60 * 60000, sf = slotFile(state, at);
  const counted = Object.fromEntries(Object.entries(hits).map(([f, h]) => [f, { len: files[f].length, sha: crypto.createHash('sha1').update(files[f], 'utf8').digest('hex'), f: h.f ?? [], b: h.b ?? [] }]));
  fs.mkdirSync(path.dirname(sf), { recursive: true });
  fs.appendFileSync(sf, JSON.stringify({ v: 1, src: 'node', kind: 'cli', cmd: 'help', entry: null, at, w, unit: 'offset', files: counted }) + '\n');
  return foldUse({ state, repo, now });
}
