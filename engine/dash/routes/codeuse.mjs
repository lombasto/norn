// RM-a-95 S2: POST /api/code/use, the dashboard page's own use (engine/dash/usecount.mjs) handed over as the source browser
// (codeuse.mjs countBrowser; docs/code-use.md "The browser"). The token and the origin are the server's checks for every POST. Free:
// it writes no record, so it never waits in the serial queue. o.codeUse: a test's counting rule (tmp, engine) and graph stub (defsOf).
import { countBrowser } from '../../lib/codeuse.mjs';

export default cx => ({
  routes: {
    'POST /api/code/use': Object.assign(({ data }) => countBrowser(data, { env: cx.o.env ?? process.env, ...cx.o.codeUse }), { free: true }),
  },
});
