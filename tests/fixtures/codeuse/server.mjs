// code-use fixture: the dashboard's wiring (countServer + the server's 'request' listener) with an interval of CU_INTERVAL ms.
// CU_REQ: comma list of ms after the start at which to send one request; the process stops at CU_END ms.
import http from 'node:http';
import { countServer, USE } from '../../../engine/lib/codeuse.mjs';

USE.dash_interval_ms = Number(process.env.CU_INTERVAL);
const use = countServer({ env: process.env, argv: [] });
const server = http.createServer(function serve(req, res) { res.end('ok'); });
server.on('request', use.hit);
server.listen(0, '127.0.0.1', () => {
  const at = (process.env.CU_REQ || '').split(',').filter(Boolean).map(Number);
  for (const ms of at) setTimeout(() => http.get(`http://127.0.0.1:${server.address().port}/`, res => res.resume()), ms);
  setTimeout(() => { console.log(JSON.stringify({ counting: use.counting, why: use.why })); use.stop(); server.close(); }, Number(process.env.CU_END));
});
