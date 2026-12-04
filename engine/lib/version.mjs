// norn-version S1 (RM-b-91): Norn's version. One source: engine/VERSION (one semver line, bumped by hand: docs/CONCEPTS.md "Version").
// nornVersion(root) = that text + the checkout's short HEAD sha and commit date, from one git call, cached per process: a process
// reports the code it started with, so a dashboard that was pulled but not restarted still says the old one. diskSha(root) reads HEAD
// now, async (the dashboard compares it once a minute and marks "update"). No git, or no VERSION: null fields, never a throw.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const NORN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const cache = new Map();
const LOG = ['log', '-1', '--format=%h %cd', '--date=short'];

/** { version, sha, date } of the checkout at root (default: this one), as first read by this process */
export function nornVersion(root = NORN_ROOT) {
  if (cache.has(root)) return cache.get(root);
  let version = null, sha = null, date = null;
  try { version = fs.readFileSync(path.join(root, 'engine', 'VERSION'), 'utf8').trim() || null; } catch { version = null; /* no VERSION file: the version reads unknown */ }
  try { [sha, date] = execFileSync('git', ['-C', root, ...LOG], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 10000 }).trim().split(' '); } catch { sha = date = null; /* no git or no commit: the line says "no git" */ }
  const v = { version, sha: sha || null, date: date || null }; cache.set(root, v); return v;
}

/** the short HEAD sha on disk now (async, never cached); null without git */
export const diskSha = (root = NORN_ROOT) => new Promise(r => execFile('git', ['-C', root, 'log', '-1', '--format=%h'], { encoding: 'utf8', windowsHide: true, timeout: 10000 },
  (e, out) => r(e ? null : String(out).trim() || null)));

/** two short shas of one commit: git may print a longer abbreviation as the object count grows */
export const sameSha = (a, b) => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

/** the CLI's line: norn <version> (<sha>, <date>) */
export const versionLine = (v = nornVersion()) => `norn ${v.version ?? 'unknown'} (${v.sha ? `${v.sha}, ${v.date}` : 'no git'})`;
