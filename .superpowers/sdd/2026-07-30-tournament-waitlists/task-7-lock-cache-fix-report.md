# Task 7 Locking and Public Cache Fix Report

## Outcome

Registration placement and waitlist promotion now serialize eligibility against
the live team and school rows. Both paths lock the tournament first, then lock
deduplicated team rows and their deduplicated school rows in stable identifier
order before deciding eligibility. An administrator rejection, team school
detachment, or team verification change can therefore no longer commit beside
a placement or promotion that relied on an obsolete eligibility snapshot.

Team deletion now discovers every public tournament parent reachable through
registrations, all waitlist history, pool participation, and match team,
referee, or winner references. The mutation locks those tournaments before the
team, reloads authorization inside the same transaction, retries discovery at
most three times if a new parent appears, and fails closed without deleting if
the relationship set does not stabilize.

School deletion now locks sorted host tournaments, sorted attached teams, and
then the school. It rediscovers both parent sets under the school lock, retries
with expanded sets, revalidates live president or administrator authority, and
invalidates captured parents only after commit. This prevents foreign-key
deadlocks, missed concurrent attachments, stale authority, and cache races.

Tournament creation follows the same team-before-school order before inserting
the host-school reference and auto-registering host teams. It revalidates the
live actor and membership and retries if the host team set grows.

Successful registration, withdrawal, bulk removal, and team deletion now
expire both affected tournament detail caches and the public listing cache.
Failed mutations do not invalidate. Both registration pickers exclude all
active waiting teams, including entries requested by another user.

## Files Changed

- `src/lib/tournaments/registration-eligibility-locks.ts`
- `src/lib/teams/team-deletion.ts`
- `src/lib/teams/team-deletion.test.ts`
- `src/lib/schools/school-deletion.ts`
- `src/lib/schools/school-deletion.test.ts`
- `src/lib/tournaments/tournament-creation.ts`
- `src/lib/tournaments/tournament-creation-locking.test.ts`
- `src/lib/tournaments/registrations.ts`
- `src/lib/tournaments/waitlist-operations.ts`
- `scripts/database/verify-registration-roster-concurrency.ts`
- `scripts/database/verify-waitlist-promotion.ts`
- `scripts/database/verify-team-deletion-locking.ts`
- `scripts/database/verify-clean-bootstrap.sh`
- `src/lib/tournaments/public-cache-invalidation.ts`
- `src/app/(dashboard)/teams/actions.ts`
- `src/app/(dashboard)/admin/actions.ts`
- `src/app/(dashboard)/schools/actions.ts`
- `src/app/(dashboard)/tournaments/[slug]/register/actions.ts`
- `src/app/(dashboard)/tournaments/[slug]/register/page.tsx`
- `src/app/(dashboard)/tournaments/actions.ts`
- `src/lib/tournaments/public-cache-invalidation.test.ts`
- `.superpowers/sdd/2026-07-30-tournament-waitlists/task-7-lock-cache-fix-report.md`

No SQL migration, catalog verification, fingerprint, or expected catalog file
changed in this slice.

## TDD Evidence

The focused source-policy suite was extended before implementation. Its first
run reported 102 passing tests and nine intended failures:

- registration did not invalidate public tournament caches;
- registration, withdrawal, bulk removal, normal team deletion, and
  administrator team deletion did not expire public listing counts;
- team parent discovery omitted registration and waitlist relationships; and
- the initial and dynamic organizer pickers did not both use the global active
  waitlist exclusion.

After the implementation, the same focused suite passed all 111 tests.

Independent review then exposed the school-delete lock inversion. Two new
source assertions failed before the shared school deletion service existed,
leaving 111 passing and two failing tests. They passed after both deletion
actions adopted the team-first service.

The executable team deletion suite was added before its production boundary;
its first run failed with `Cannot find module '@/lib/teams/team-deletion'`.
After extraction, all three use-case tests passed. They execute parent-set
growth and retry, live authorization failure, three-attempt exhaustion, team
preservation, and post-commit-only invalidation behavior.

Two executable school deletion tests initially failed against the earlier
database-only helper. They now prove authorization occurs after parent, team,
and school locks, parent growth retries, failure preserves the school, and
invalidation occurs only after commit. Independent review supplied the RED for
the tournament-creation inversion; the new source contract and PostgreSQL
scenario cover the corrected order.

## Implementation

`lockRegistrationEligibilityRows` selects team rows `FOR SHARE` in sorted team
identifier order, then selects applicable school rows `FOR SHARE` in sorted
school identifier order. Registration and promotion already lock their
tournament `FOR UPDATE` first. Registration eligibility now reads from this
locked map. Promotion first loads the ordered waiting entry identities, then
locks every candidate team and school before selecting the oldest currently
eligible entry.

The real PostgreSQL concurrency verifier adds two coordinated, two-connection
scenarios. One transaction rejects a school while registration placement is
started on another connection; placement must remain unsettled while the
school lock is held, then reject with zero registration effects. The other
transaction detaches a pending linked team while promotion starts; promotion
must wait, then reject with only the unresolved waiting row remaining.

The PGlite-compatible promotion verifier adds the sequential detachment case
and restores team linkage and team/school verification during reset. The case
runs only when the verifier receives an injected database because the ordinary
real-pool run performs the stronger coordinated concurrency scenario.

Team deletion uses a bounded retry protocol. Each attempt discovers and locks
known tournament parents in sorted order, locks and reloads the team, reloads
the current enabled actor and applicable captain or school-officer membership
under row locks, and rediscovers parents before deletion. A newly observed
parent causes the transaction to return without mutation and retries with the
expanded lock set. Cache invalidation occurs only after the successful delete
transaction commits.

The public parent query now covers registrations, every waitlist status, pool
teams, and match team A, team B, referee team, and winner references. Returning
the locked parent identifiers and slugs also makes the post-commit cache scope
explicit.

The duplicated action logic was extracted into
`deleteTeamWithTournamentLocks`, an intentional transaction/use-case boundary
with an injectable store. Both normal and administrator actions provide their
live authorization policy and a post-commit cache callback. The boundary
returns no parent metadata to either client. Its callback runs only after the
transaction resolves successfully, and failures or retry exhaustion never
invoke it.

`deleteSchoolWithEligibilityLocks` uses the corresponding bounded protocol for
school deletion. Each attempt locks expanded host tournaments first, attached
teams `FOR UPDATE` in sorted identifier order, and the school `FOR UPDATE`.
It rediscovers host tournaments and teams, then invokes the live authorization
callback under row locks. Both deletion actions use its post-commit callback;
even an empty parent set now expires the public listing cache.

`createTournamentWithHostLocks` discovers and share-locks host teams in sorted
order before locking and revalidating the school. It reloads the enabled actor
and current officer/president membership, rediscovers teams, and only then
inserts the tournament, role transition, and confirmed host registrations.

`waitingTeamIdsForTournament` returns all active waiting team identifiers for a
tournament. The initial picker filters against it, and the dynamic school
picker excludes the union of registered and waiting identifiers.

## Embedded Database Evidence

A disposable PGlite harness replayed all 46 sorted migrations and used the
production Drizzle services. It reported:

```text
PGLITE_LOCK_CACHE_PASS migrations=46
```

The replay proved the sequential school-rejection registration case, the
pending-team detachment promotion case, global waiting-team picker discovery,
complete public-parent discovery, and zero unintended registration, payment,
status-event, or promotion effects. PGlite is single-process evidence and does
not replace the real PostgreSQL multi-connection blocking assertions.

A fresh 46-migration replay also executed the extracted school deletion service
against two attached teams and one host tournament:

```text
PGLITE_SCHOOL_PARENT_PASS migrations=46 teams=2 parents=1
```

The school was removed, both teams survived with `school_id = NULL`, the host
tournament survived with `host_school_id = NULL`, and its metadata was captured
for invalidation. A separate creation replay reported:

```text
PGLITE_TOURNAMENT_CREATE_PASS migrations=46 registrations=1 role=organizer
```

## Verification

- Final targeted reviewer suite: 124 passed, 0 failed.
- Full `npm test`: 344 passed across 67 suites, 0 failed.
- `npm run typecheck`: passed.
- `npm run lint:backend`: passed.
- Scoped ESLint across all assigned TypeScript files: passed.
- Full 46-migration PGlite eligibility/cache replay: passed.
- Full 46-migration PGlite school deletion replay: passed.
- Full 46-migration PGlite tournament creation replay: passed.
- `bash -n scripts/database/verify-clean-bootstrap.sh`: passed.
- Shadow-Git `git diff --check`: passed.
- Changed implementation/verifier AST inspection: every changed function is at
  most 50 lines.
- `scripts/database/verify-waitlist-promotion.ts`: exactly 500 lines.
- The new lock helper and all other newly created files are below 500 lines.

The new production services, executable test, and PostgreSQL verifier are all
below 500 lines. Several assigned application files were already above the
500-line guideline
at the shadow base. This surgical fix does not claim to remove that pre-existing
file-size debt; extracting those files would be an unrelated refactor. The
pre-existing public-cache test suite callback also exceeds 50 lines; the newly
added individual test callbacks are each below the limit.

## Independent Review

The first independent code review found three issues: a team-to-school versus
school-to-team deletion deadlock, source-only team deletion coverage, and
verifier gates that could remain blocked after an assertion failure. The first
independent security review found a low-severity hidden tournament metadata
disclosure in the normal team deletion response. Re-review then found stale
school authority, a host-parent cache race, a deadlock-verifier false positive,
and a tournament-creation school-to-team inversion.

The fixes standardize school deletion on sorted tournament-before-team-before-
school locks with
rediscovery, extract the executable team deletion boundary and its tests, add a
real PostgreSQL deletion-locking verifier to clean bootstrap, release every
verifier gate in `finally`, keep affected metadata server-side, authorize under
locks, retry host-parent growth, explicitly reject SQLSTATE `40P01`, and move
tournament creation to team-before-school ordering.

Final security re-review approved with no findings. Final correctness re-review
also approved with zero Critical, High, Medium, or Low findings. Both reviewers
confirmed that the tournament-creation inversion, school authorization/cache
races, hidden metadata response, verifier false-positive path, and original
eligibility/deletion locking findings are closed. CodeRabbit CLI was unavailable,
so both reviews were independent local reviews of the actual shadow diff.

## Environment Gate

`npm run db:verify` remains blocked before database bootstrap because Docker or
Colima is not running:

```text
The Docker engine is not running. Start Docker or run: colima start
```

The committed PostgreSQL verifiers contain the required two-connection
eligibility, school-deletion, parent-growth, authorization-revocation, and
tournament-creation lock-order assertions, but they have not executed in this
environment. A PostgreSQL 17
clean-bootstrap run remains mandatory before production approval.
