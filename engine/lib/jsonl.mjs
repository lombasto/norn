// A project's logs are files of JSON lines. A full disk or a power cut can leave the last line half written (one append is one write: a process that is
// stopped tears nothing). What then: a log that is only read from (a check, an order, a notice) goes on without that line (jsonLines) and its next line
// starts on a line of its own (appendLines); a record log refuses to be read or written until its end is whole (records.mjs parseEvents), and the tick
// makes it whole (mendTail, records.mjs mendLogs). A leaf: Node built-ins only.
import fs from 'node:fs';

/** the objects of a text of JSON lines; a line that does not parse is left out */
export const jsonLines = text => String(text ?? '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; /* half a line, or no JSON: left out */ } }).filter(Boolean);

/** does the file end in a line break? An empty or a missing one does */
export function endsWhole(file) {
  let fd; try { fd = fs.openSync(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return true; throw e; }
  try { const n = fs.fstatSync(fd).size, b = Buffer.alloc(1); if (n) fs.readSync(fd, b, 0, 1, n - 1); return !n || b[0] === 10; } finally { fs.closeSync(fd); }
}
async function endsWholeAsync(file) {
  let h; try { h = await fs.promises.open(file, 'r'); } catch (e) { if (e.code === 'ENOENT') return true; throw e; }
  try { const n = (await h.stat()).size, b = Buffer.alloc(1); if (n) await h.read(b, 0, 1, n - 1); return !n || b[0] === 10; } finally { await h.close(); }
}
const textOf = (whole, rows) => (whole ? '' : '\n') + rows.map(r => JSON.stringify(r) + '\n').join('');
/** rows onto a log, one line each, never behind a half-written one */
export function appendLines(file, rows) { if (rows.length) fs.appendFileSync(file, textOf(endsWhole(file), rows)); }
export async function appendLinesAsync(file, rows) { if (rows.length) await fs.promises.appendFile(file, textOf(await endsWholeAsync(file), rows)); }

/** the newer half of a log's text, from a line start: what stays of one that has grown past its limit */
export const newerHalf = t => t.slice(t.indexOf('\n', t.length >> 1) + 1);

/** a half-written last line is cut off, its bytes kept in <file>.torn; a line that lacks only its break gets it. Under the log's lock -> the bytes cut (0: nothing was lost) */
export function mendTail(file) {
  if (endsWhole(file)) return 0;
  const raw = fs.readFileSync(file), at = raw.lastIndexOf(10) + 1, tail = raw.subarray(at);
  let line = true; try { JSON.parse(tail.toString('utf8')); } catch { line = false; /* half a line: it is cut off below */ }
  if (line) { fs.appendFileSync(file, '\n'); return 0; }
  fs.appendFileSync(`${file}.torn`, Buffer.concat([tail, Buffer.from('\n')]));
  fs.truncateSync(file, at);
  return tail.length;
}
