// The code viewer's and the Code page's routes (PLAN-W9 3.4, stage D7): a repo file read-only (GET /api/source, from Tests and Code),
// its history, one commit's change and its blame (/api/source/history, /api/source/blame), the Code page's summary or one part
// (GET /api/code, codecli.mjs) and Code > Map (GET /code-map/: the import-graph page under its own sandboxed CSP, answered here on
// res). server.mjs loads it with every module of the folder. It imports neither server.mjs nor another route module.
import fs from 'node:fs';
import { fileHistory, fileCommit, fileBlame, sourceFile } from '../../lib/gitfile.mjs';
import { codeAt } from '../../lib/codecli.mjs';
import { graphMapPage } from '../../lib/codemapgraph.mjs';
import { useFile } from '../../lib/codeusestore.mjs';
import { repoFile } from '../../lib/testtimes.mjs';
import { projectHome } from '../../lib/monorepo.mjs';

export default cx => {
  const { fail, one } = cx;
  // a repo file for the code viewer (Tests, Code; GET /api/source) - read-only, only inside the project repo (testtimes.repoFile: no absolute path,
  // no .. or link out, nothing under .git), text only, at most 2 MB
  async function repoSource(p, url) {
    if (!p.root) throw fail(404, 'This project has no repository folder');
    const rel = String(url.searchParams.get('file') ?? ''), real = repoFile(projectHome(p), rel);
    if (!real) throw fail(403, 'Only a file inside the project repository opens here');
    const st8 = await fs.promises.stat(real);
    if (st8.size > 2 * 1024 * 1024) throw fail(413, 'File larger than 2 MB');
    const text = await fs.promises.readFile(real, 'utf8');
    if (text.includes('\0')) throw fail(415, 'Not a text file');
    const file = rel.split('\\').join('/');   // RM-a-92 S7: its lines' use from the project's store (useFile: fs.promises only)
    return { file, text, lines: text.split(/\r?\n/).length, use: await useFile({ state: p.state, repo: projectHome(p), file }) };
  }
  // RM-a-92 S8: a repo file's history, one commit's change to it, its blame (GET /api/source/history, /api/source/blame) - /api/source's
  // guard by gitfile.sourceFile (fs.promises), git by gitfile.mjs (execFile with a time limit: a failure or an overrun is 504 with why)
  async function sourceGit(p, url, view) {
    if (!p.root) throw fail(404, 'This project has no repository folder');
    const repo = projectHome(p), { file } = await sourceFile(repo, url.searchParams.get('file')), commit = url.searchParams.get('commit');
    if (view === 'blame') return { file, ...await fileBlame(repo, file) };
    return { file, ...await (commit === null ? fileHistory(repo, file) : fileCommit(repo, file, commit)) };
  }
  return {
    routes: {
      'GET /api/source': ({ url }) => repoSource(one(url), url),   // the code viewer (Tests, Code)
      'GET /api/source/history': ({ url }) => sourceGit(one(url), url, 'history'),   // RM-a-92 S8: its History view
      'GET /api/source/blame': ({ url }) => sourceGit(one(url), url, 'blame'),   // RM-a-92 S8: its Blame view
      'GET /api/code': ({ url }) => codeAt(one(url), url),   // dash-owner-1123 s.7: the Code page's summary or one part (codecli.mjs)
      'GET /code-map/': ({ url, req, res }) => { const r = graphMapPage(one(url).state, req.headers['if-none-match']); res.writeHead(r.status, r.headers); res.end(r.body); },   // Code > Map: the import-graph map (codemapgraph.mjs) under its sandboxed CSP
    },
  };
};
