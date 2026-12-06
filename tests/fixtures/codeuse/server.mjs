// code-use fixture: the dashboard's wiring (countServer + the server's 'request' listener) with an interval of CU_INTERVAL ms.
// CU_REQ: comma list of ms after the start at which to send one request; the process stops at CU_END ms once every request is answered.
import http from 'node:http';
import { countServer, USE } from '../../../engine/lib/codeuse.mjs';

USE.dash_interval_ms = Number(process.env.CU_INTERVAL);
const use = countServer({ env: process.env, argv: [] });
const server = http.createServer(function serve(req, res) { res.end('ok'); });
server.on('request', use.hit);
server.listen(0, '127.0.0.1', () => {
  const at = (process.env.CU_REQ || '').split(',').filter(Boolean).map(Number);
  // the end is CU_END and every request answered: timers alone do not order them, a stalled loop fires a request's timer and the
  // end's in one phase and stop() then ran before the request reached the server (CI-47612955787: 1 serve counted, not 2)
  let open = at.length, due = false;
  const end = () => { if (open || !due) return; console.log(JSON.stringify({ counting: use.counting, why: use.why })); use.stop(); server.close(); };
  for (const ms of at) setTimeout(() => http.get(`http://127.0.0.1:${server.address().port}/`, res => { res.resume(); res.on('end', () => { open--; end(); }); }), ms);
  // CU_STALL at:ms busy-waits the loop (a slow runner) so the timers due during it fire in one phase
  const [stallAt, stallMs] = (process.env.CU_STALL || '').split(':').map(Number);
  if (stallMs) setTimeout(() => { const t = Date.now() + stallMs; while (Date.now() < t); }, stallAt);
  setTimeout(() => { due = true; end(); }, Number(process.env.CU_END));
});
