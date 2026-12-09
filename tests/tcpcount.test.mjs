// CI 48411212189: a Windows shard went red on `GET /pages/settings.mjs net::ERR_NO_BUFFER_SPACE` (the machine out of ports or socket
// buffers) and the log held no machine-wide socket count, so nothing named the holder. On Windows ci-suite's pulse now also counts
// `netstat -anoq -p tcp` and prints one `ci-suite: tcp` line: the states, the pid with the most lines and the port with the most TIME_WAIT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tcpCount, holder, tcpLine } from '../engine/lib/tcpcount.mjs';

const NETSTAT = ['', 'Active Connections', '', '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:8737           0.0.0.0:0              LISTENING       500',
  '  TCP    127.0.0.1:8737         127.0.0.1:50001        ESTABLISHED     500',
  '  TCP    127.0.0.1:50001        127.0.0.1:8737         ESTABLISHED     700',
  '  TCP    127.0.0.1:8737         127.0.0.1:50002        ESTABLISHED     500',
  '  TCP    127.0.0.1:50002        127.0.0.1:8737         ESTABLISHED     700',
  '  TCP    0.0.0.0:49154          0.0.0.0:0              BOUND           700',
  '  TCP    127.0.0.1:50003        127.0.0.1:9000         CLOSE_WAIT      700',
  '  TCP    127.0.0.1:8737         127.0.0.1:50010        TIME_WAIT       0',
  '  TCP    127.0.0.1:50011        127.0.0.1:8737         TIME_WAIT       0',
  '  TCP    [::1]:50012            [::1]:8737             TIME_WAIT       0',
  '  TCP    127.0.0.1:1            broken', ''].join('\r\n');
const tw = (a, b) => `  TCP    127.0.0.1:${a}    127.0.0.1:${b}    TIME_WAIT    0`;

test('tcpCount: a netstat text counts by state, names the pid with the most lines and the port with the most TIME_WAIT', () => {
  assert.deepEqual(tcpCount(NETSTAT), { total: 10, states: [['ESTABLISHED', 4], ['TIME_WAIT', 3], ['BOUND', 1], ['CLOSE_WAIT', 1], ['LISTENING', 1]],
    top: { pid: 700, n: 4 }, wait: { port: 8737, n: 3, pid: 500 } });
});

test('tcpCount: no TCP line is null; no pid but 0 has no top; a TIME_WAIT port named once has no wait; a port with no LISTENING line has a null listener', () => {
  assert.equal(tcpCount(''), null);
  assert.equal(tcpCount('\r\nActive Connections\r\n\r\n  Proto  Local Address  Foreign Address  State  PID\r\n'), null);
  assert.deepEqual(tcpCount([tw(50001, 8000), tw(50002, 8001)].join('\r\n')), { total: 2, states: [['TIME_WAIT', 2]], top: null, wait: null });
  assert.deepEqual(tcpCount([tw(50001, 8000), tw(50002, 8000)].join('\r\n')).wait, { port: 8000, n: 2, pid: null });
});

test('holder: a pid is named by its image and by the running file whose runner\'s tree holds it', () => {
  const procs = [{ pid: 10, ppid: 1, name: 'node.exe' }, { pid: 11, ppid: 10, name: 'node.exe' }, { pid: 12, ppid: 11, name: 'msedge.exe' },
    { pid: 30, ppid: 4, name: 'svchost.exe' }, { pid: 40, ppid: 41, name: 'a.exe' }, { pid: 41, ppid: 40, name: 'b.exe' }];
  const runners = [['tests/a.test.mjs', 10]];
  assert.deepEqual(holder(12, procs, runners), { name: 'msedge.exe', file: 'tests/a.test.mjs' });
  assert.deepEqual(holder(10, procs, runners), { name: 'node.exe', file: 'tests/a.test.mjs' });
  assert.deepEqual(holder(30, procs, runners), { name: 'svchost.exe', file: null });
  assert.equal(holder(99, procs, runners), null);
  assert.equal(holder(12, [], runners), null);
  assert.deepEqual(holder(40, procs, runners), { name: 'a.exe', file: null });
});

test('tcpLine: the words', () => {
  const t0 = 1_000_000, now = t0 + 180_000;
  const count = { total: 2140, states: [['TIME_WAIT', 1502], ['ESTABLISHED', 410], ['BOUND', 190], ['LISTENING', 38]], top: { pid: 4312, n: 211 }, wait: { port: 54021, n: 612, pid: 5120 } };
  const who = pid => ({ 4312: { name: 'msedge.exe', file: 'tests/dash-latency.test.mjs' }, 5120: { name: 'node.exe', file: 'tests/dash-nav.test.mjs' } })[pid] || null;
  assert.equal(tcpLine({ t0, now, count, who }),
    'ci-suite: tcp 3.0 min: 2140 (TIME_WAIT 1502, ESTABLISHED 410, BOUND 190, LISTENING 38); most: pid 4312 msedge.exe 211 (tests/dash-latency.test.mjs); TIME_WAIT most on port 54021: 612, listener pid 5120 node.exe (tests/dash-nav.test.mjs)');
  assert.equal(tcpLine({ t0, now, count: { total: 2, states: [['TIME_WAIT', 2]], top: null, wait: null }, who }), 'ci-suite: tcp 3.0 min: 2 (TIME_WAIT 2)');
  assert.equal(tcpLine({ t0, now, count: { ...count, wait: null }, who: () => null }), 'ci-suite: tcp 3.0 min: 2140 (TIME_WAIT 1502, ESTABLISHED 410, BOUND 190, LISTENING 38); most: pid 4312 211');
  assert.equal(tcpLine({ t0, now, count: { ...count, top: null, wait: { port: 54021, n: 612, pid: null } }, who }),
    'ci-suite: tcp 3.0 min: 2140 (TIME_WAIT 1502, ESTABLISHED 410, BOUND 190, LISTENING 38); TIME_WAIT most on port 54021: 612, no listener');
  assert.equal(tcpLine({ t0, now, count: { ...count, top: { pid: 30, n: 5 }, wait: null }, who: () => ({ name: 'svchost.exe', file: null }) }),
    'ci-suite: tcp 3.0 min: 2140 (TIME_WAIT 1502, ESTABLISHED 410, BOUND 190, LISTENING 38); most: pid 30 svchost.exe 5');
  assert.equal(tcpLine({ t0, now, count: null, who }), 'ci-suite: tcp 3.0 min: not listed');
});
