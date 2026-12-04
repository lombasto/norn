- [P1] Importing the shared renderer into Settings crashes dashboard startup: `ui → settings → shell → ui` reads uninitialized `TABS` (confirmed with an in-memory module probe) - PLAN.md:96, engine/dash/shell.mjs:43 - Export `reachPanel` from Settings and import it into the shell instead.
- [P2] S2’s async `remoteDoctor` conversion makes `norn doctor` throw when its synchronous caller iterates the returned Promise; that caller is missing from Scope - PLAN.md:195, engine/lib/setup.mjs:650 - Include setup.mjs and its covering tests; make `doctor` async and await `remoteDoctor`.

Dropped: the unchanged off-state test contradicts the intentional `/api/remote` response change; this is test maintenance outside the meaty filter.
