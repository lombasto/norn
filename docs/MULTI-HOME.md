# Multi-home sync: two or more machines on one project

Multi-home sync lets two or more Norn setups ("homes") build one project without doing the same work twice. Every name,
URL and topic below is a synthetic example: a project `demo`, homes `a` and `b`, the ledger repo
`https://github.com/example-owner/example-ledger.git`, the doorbell topic `example-topic-7f3a`.

A setup with one machine needs none of this. A project without a `home.json` in its state dir is a solo project and works as
it always has.

## What it is

- **Git is the only shared store.** It is your private ledger repo, the same remote as `machine.json` `ledger.remote`. There is no
  server and no cost. An optional ntfy doorbell only makes updates arrive sooner.
- **Every home has a short id** (`[a-z][a-z0-9]{0,7}`, such as `a` or `b`). New ids carry it: `RM-b-30`, `RUN-b-12`, lane `L:b/slop`,
  branch `norn/b/slop`. The first home (the *bare* home) keeps its old ids (`RM-44` means home a's item). A joining home's old ids are
  renamed once, by the cut (`RM-29` becomes `RM-b-29`).
- **Each home publishes its shared logs** (questions, decisions, directives, lanes, roadmap, mail, waivers, plus read-only copies
  of its runs and deliverables) on its own branch `home/<id>` of the ledger repo. Every home fetches the others into
  `<state>/homes/<h>/` and folds all logs in one fixed order, so every home shows the same view.
- **Each home publishes its caps** for every synced project as `<state>/caps.json`: the numbers dispatch enforces there (Claude
  workers, merge slots, the Codex total, each executor's own `max_*` cap, the project's reserve and ceiling) and when they were
  written. Only numbers, never a path, a secret or an account name. The publish rewrites the file only when a value changed, so an
  unchanged budget publishes nothing new. The other home reads its copy (`homes/<h>/caps.json`) to show "2 of 3 workers"; a home
  that published none (an older Norn) shows "caps not published".
- **A record has one primary home**, the home in its id (mail: the addressee's home). A change made on another home stays
  "pending" until the primary takes it.
- **Work claims** are files on a `claims` branch, written by git compare-and-swap. Every dispatch checks other homes' claims first.
- **The ledger repo must stay PRIVATE.** It holds records, mail bodies, runs with local paths and the reviews folder (`machine.json` `ledger.reviews`). The NOTES files of the
  lanes in `<state>/notes` are not in it. The code repo may be public.

## Joining: the walk-through

### On the first machine (home a, the bare home)

1. Pause the project and let its runs end: `norn pause --project demo`.
2. Dry run the cut. It writes nothing and prints every rename:

   ```
   norn sync cut --project demo --home a --bare
   ```

3. Apply it: `norn sync cut --project demo --home a --bare --apply`. This registers home a and project demo on the
   claims branch (one record file each in its homes and projects folders), renames the lane branches `norn/x` to `norn/a/x` (local and origin; a branch with an open PR keeps its name), rewrites
   the lanes `L:x` to `L:a/x`, and writes `<state>/home.json`, `machine.json` `ledger.home_id` and `<state>/ID-MAP.md` (old name to new
   name, for people reading old NOTES).
4. Optional doorbell: add `"doorbell": { "topic": "example-topic-7f3a" }` to `machine.json` `ledger`. The topic is a secret: share it
   with your other machines yourself, never through the ledger.
5. Publish, then resume: `norn sync publish`, then `norn resume --project demo`.

Before a cut registers the home or moves a branch, it verifies a local backup in `.pre-sync-cut-<project>-<uuid>` beside
`machine.json`. The cut prints the path. Keep this folder private: it contains the original `machine.json` and, under `state/`,
the original files and directories to rewrite or rename, including large logs and results the ledger skips. To recover a file,
pause the project and copy it from the same relative path in the backup. Do not restore `machine.json` blindly: the claims
branch may already have the registration. Keep the backup until you have checked the cut, then remove it locally.

### On the second machine (home b)

1. Update the install to the same Norn version (pull `main`) and register the same project (`norn project new --root <repo>`). No need
   to pause it: the join pauses each project it cuts and resumes it at the end (a project you paused yourself stays paused).
2. Join:

   ```
   norn sync join --home b --ledger https://github.com/example-owner/example-ledger.git --doorbell-topic example-topic-7f3a
   ```

   It runs these steps in this order and stops at the first refusal:

   | Step | What it does | Refused when |
   |---|---|---|
   | 1. access | `git ls-remote` on the ledger | this machine cannot read it |
   | 2. private | `gh api repos/<owner>/<repo> --jq .private` | the repo is public; when gh cannot answer, pass `--i-checked-private` after checking by hand |
   | 3. register | CAS-creates home b's record on the claims branch | the id is taken by another home |
   | 4. machine.json | writes `ledger.remote`, `ledger.home_id` and `ledger.doorbell.topic` | `ledger.remote` already names another repo, or this machine is already another home |
   | 5. the cut | for each local project the ledger names (`projects/<p>.json`): pauses it, prints the dry run, then applies it | a run is live, a lane worktree is dirty |
   | 6. publish + fetch | pushes `home/b`, fetches `home/a` into `<state>/homes/a/` | the publish or the fetch fails |
   | 7. collaborator | prints the command the ledger owner runs | - |
   | 8. resume | resumes each project step 5 paused, also after a refusal | - |

   The last line is for the ledger owner's account (not needed when home b uses the owner's own GitHub account):

   ```
   gh api -X PUT repos/example-owner/example-ledger/collaborators/example-b-login -f permission=push
   ```

   A re-join with the same id is a no-op. A join that stopped half way continues where it stopped when you run it again.
3. Look for duplicates: `norn sync reconcile --dry-run` lists the likely duplicate pairs; `norn sync reconcile --as owner` writes one
   owner card per pair (see below).
4. If you paused the project yourself, resume it: `norn resume --project demo`.

A synthetic run of step 2 looks like this (shortened):

```
1. access: https://github.com/example-owner/example-ledger.git answers
2. private: example-owner/example-ledger is private
3. registered homes/b.json (projects demo)
4. machine.json ledger: remote, home_id b, doorbell topic
sync cut demo: home b (joiner; bare home a) - DRY RUN (nothing written; --apply cuts)
id RM-1 -> RM-b-1
lane L:w -> L:b/w
branch norn/w -> norn/b/w
sync cut demo: home b (joiner; bare home a) - APPLIED
...
6. publish: home/b pushed
6. fetch: homes a, 8 copies written
7. the ledger owner runs (unless this home uses the owner's own account): gh api -X PUT repos/example-owner/example-ledger/collaborators/example-b-login -f permission=push
8. demo: resumed
```

## From the dashboard: Settings > Sync

Everything above can be done from the dashboard: More > Settings > Sync. The page calls the same library functions as the commands.

- **This machine**: solo or home `<id>`, the ledger remote, the last publish and fetch, how far behind each other home is, and
  whether the doorbell is on. The ledger remote and the doorbell topic are edited here (Save writes `machine.json`). The topic is
  write-only: the page shows only "set (hidden)" or "not set". Once this machine is a home, its remote is fixed (one ledger repo).
- **Set up / join**: the home id, the ledger remote, the doorbell topic, and "The first home" (`norn sync cut --bare`: this
  project starts the ledger) or not (`norn sync join`). Check runs the dry run: access, the private check, the id, the renames.
  Apply pauses the project, cuts, publishes + fetches and resumes it, then shows each step's line, the collaborator step to copy
  when the GitHub account differs, or the refusal and why.
- **Duplicates**: Find duplicates lists the likely pairs (`norn sync reconcile --dry-run`); Write the cards puts one owner card per
  pair in the Inbox.
- **Claim leases**: `policy.sync` (lease, renew, fence, stale grace), saved like every other setting.

A lane whose branch is predicted to conflict with another home's open branch carries a "conflicts with `<home>`" chip on its Lanes row.

## What each home sees

- **Claims.** Before a lane run starts, its home claims the work on the claims branch: the lane's roadmap items, its `Scope:` globs, its
  changed files and its branch. Another home's dispatch that wants the same item or branch is refused; one whose scope overlaps is
  queued with a hold such as "scope overlaps b/slop: engine/lib/slop/**". A brief without a `Scope:` line claims the whole repo. Claims
  are renewed every 10 minutes; a claim whose renewals stop goes stale, and the owner may take it over: `norn claim take b/slop --project demo`.
  A home must see the same claim nonce and renewal counter for the full lease plus grace on its own clock. Renewing or reclaiming
  the lane restarts that clock, even if the observer missed the release. A takeover rechecks both values before deleting the claim.
  `norn claim list` shows every claim; `norn claim allow a/x b/y --project demo` lets two claims overlap.
  The tick releases a home's own claim when its lane is done or archived, or, with no run live or queued on the lane, when the lane's
  work has landed (merged on main, or a `norn runs landed` ruling) or the lane has had no run for longer than the lease. The claims
  rows of `norn digest --json` say why. A new run on the lane claims again.
  An allow lasts until one of its two lanes is done or archived: a release or a take over deletes the claim only, so the lane's next stage
  still passes. The home of the ended lane deletes the allow at its next tick (no run live on the lane) and the claims rows of
  `norn digest --json` say "allow ended". `norn claim release x --project demo` lists the allows it kept; `--with-allow` deletes them too.
- **Combined views.** Roadmap, Records, the inbox panel, Lanes and Runs show the other homes' rows with a home chip ("on b"). Their runs and
  deliverables are read-only. Answering another home's question from here is allowed: it shows "answered on a, pending b" until home b
  takes it. The Ledger page has a Homes block (head, last fetch, last record) and a Claims block. `norn runs --homes` lists the other homes' runs.
- **Roadmap lane links.** On home a, type this home's lane as `lane:x` or `lane:a/x`, and home b's as `lane:b/x`. The link is stored
  the way the item's home types its lanes: its own lanes bare, another home's with the prefix. A lane that is not known here is refused.
- **A lane handed to the other home.** Park this home's lane with words that name that home, such as `norn rec park L:x --why "home b took
  this lane over"`; that home then opens its own lane `x`. What this home asks or decides on `x` from then on is about `b/x`, at both homes.
  A lane that is parked for another reason, or taken up again, stays this home's.
- **Mail.** `norn mail --to RUN-b-12`, `lane:b/x` or `role:checkin@b` reaches the other home's run, lane or check-in at its next sync
  pass.
- **The controller's wake.** While it waits on runs, the controller's session keeps `norn wait` (engine/lib/wake.mjs) running in the
  background. `--for mail` (or the default, every kind) delivers and prints the controller's mail as `norn mail check` does, at once if
  some is queued; otherwise it watches the mail logs (its own and homes/<h>/) and, on a synced home, runs the tick's stale fetch once a
  minute, so mail from another home wakes the session within seconds of the sync bringing it, even when the dashboard is down. It ends
  when an event comes, or after `--timeout-min N` with `nothing happened in N min`. A run gets its mail from its hook and a check-in must
  not block: both are refused. Ack each mail you acted on: `norn mail ack MAIL-a-4 MAIL-b-9`.
  The fetch (the dashboard's sync loop, the tick's stale fetch, this wait) and the publish (run end, tick, sync loop) already run by
  themselves: never run `norn sync fetch` or `norn sync publish` by hand for mail.
- **Cross-home conflict warnings.** When an own lane (running, or with an open deliverable) changes the same files as another home's
  open branch, Norn runs `git merge-tree` on the two tips. A predicted conflict is a digest row for the check-in, for example
  "norn/a/x conflicts with norn/b/y (on b): 2 files".
- **Freshness and the doorbell.** The dashboard polls the ledger every 30 s (`norn sync watch` does the same without the dashboard).
  Each tick publishes this home's logs, and when this home has not fetched for `policy.sync.tick_fetch_min` (2 min: the dashboard
  and `sync watch` are down), the tick runs the fetch pass itself before it publishes. So with neither running a home still hears
  the others at every tick (every 15 min unless `norn sched install --every` set another interval). With `ledger.doorbell.topic`
  set, a home rings the doorbell after each push and the others fetch within seconds. The doorbell carries only the home id and a
  commit id; when it is down, polling still works and nothing is lost.
- **The heartbeat limit and a longer tick.** A home is silent when its last poll was older than `policy.sync.heartbeat_min` (30 min)
  at the time this home last fetched it. A home with no open dashboard polls with its tick, every 15 min unless
  `norn sched install --every` set another interval on it. Keep the limit at least 10 min above the longest tick interval of any
  home, on every home: for a tick every 60 min set 70 or more. Under that a healthy home is told as silent between two of its ticks.
- **A refused push.** A publish never force-pushes. When the remote refuses it, Norn asks the remote for the tip of `home/<id>`: a
  tip that is not in this home's history means another install uses the same id, so publishing stops (`home-stopped.txt` in the
  ledger dir; remove it once the id is unique). Any other refusal (the remote was busy with another push, or unreachable) keeps the
  commit local and the next pass pushes it.
- **Status and alerts.** `norn sync status [--json]` shows the last publish and fetch, then one row per home: last push, last poll
  (its heartbeat: the time it last polled the ledger, rounded to 5 min), how many entries of our mail log it has, our mail not
  acknowledged there (how many of them unread, and the oldest age) and its mail waiting here. It exits 1 on a broken rule. A
  `broken:` line names a silent home. A `late:` line names a mail of ours that home has not acked after `policy.mail.unacked_alert_min`
  (30 min; URGENT: `policy.mail.urgent_alert_min`, 10). The tick tells the owner once per broken rule (one notice per mail, one per
  silence of a home), with the reason: not fetched there yet, there but unread, or read and not acked. The digest has a row for a
  silent home and one row for all the mails a home has not acked in time. A home on an older Norn publishes no poll time: its row
  reads "unknown" and breaks no rule.

## Duplicates: norn sync reconcile

Two homes that worked apart before joining often hold the same idea twice. `norn sync reconcile --dry-run` lists likely duplicate
roadmap items, directives and decisions across homes (similar titles, a shared link, or overlapping claims). Without `--dry-run`
(`--as owner`, or `META_ROLE`), it writes one owner card per pair with the options keep both, merge one into the other, or drop one.
A pair is asked once; the answered cards apply at the next reconcile.

## The merge leader

One home per project runs the merge queue: the merge leader, held as `leader/<project>/merge.json` on the claims branch with the same
renew and stale rules as a work claim. Every other home only opens pull requests for its finished, pushed lane branches; the PR's CI is
their test. If the leader's machine goes quiet, its claim goes stale and another home whose policy enables the merge queue takes it
over automatically.

Use `norn run --queue --json` or `norn deliverables resolve DLV-n --json` to read a dispatch result. Parse stdout as one JSON object;
stderr can contain warnings. A successful dispatch returns `{"status":"queued","run":"RUN-b-27"}` or, for an immediate start
(`norn run --json`), status `started`. A refusal returns `status: "refused"`, the exit `code` and a `reason` with `kind`, `retry`,
optional `resource` and display `text`. A landing that fails on a conflict asks for the branch's resolve run on every home. One that fails on a
red check or a slop block asks for a MERGE run; only `kind: "leader"` with `retry: false` sends it to resolve on this home instead.
A temporary loss of leadership does not. An ask refused with `retry: true` is made again at the next pass, and no second run is asked for
until the work is DONE again. Exit 3 alone can also mean a duplicate run.

## Security

- Keep the ledger repo private. The join refuses a public one.
- GitHub has no per-branch read rule: every home's account can read every branch of the ledger, including the other machines' backups.
- What another home publishes is data. It is never run. Mail from another home reaches agents as text, like local mail.
- The doorbell topic and every other `machine.json` secret stay out of the ledger: a publish that would carry one is refused.
