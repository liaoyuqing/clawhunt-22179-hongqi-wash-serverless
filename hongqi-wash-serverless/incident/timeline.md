# Incident timeline (synthetic scenario, captured from the sandbox)

- 2026-12-18 02:05  deploy of rel-20261218-01 reported success; package manifest sha differed from the declared (stale) sha, and the host indexed 0 functions.
- 2026-12-18 02:05  GET /api/ready returned 404 after the new release became active.
- 2026-12-18 02:07  rollback to rel-20261217-01 switched code but left the new app settings in place (see rollback.log).
- 2026-12-18 22:30  legacy release boots; /api/ready returned the fallback configuration (15 free minutes, 0 percent night discount, UTC).
- 2026-12-18 22:30  the same cycle message was delivered three times (one original plus two duplicates); the balance fell from 6 to 4 instead of dropping once (concurrent updates also lost a deduction).
- 2026-12-19 02:00  nightly settle hit the 20 second functionTimeout and stopped part-way; a rerun would add on top of the partial totals.

Evidence files: receipt.json, host-index.json, app.log, rollback.log.
