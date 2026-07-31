# Task 7 Database Integrity Fix Report

## Outcome

Promoted waitlist history now has database-enforced registration ownership.
Whenever `registration_id` is non-null, a private trigger requires the referenced
registration to have the same tournament and team as the waitlist entry. The
existing scalar foreign key still uses `ON DELETE SET NULL`, so registration
deletion clears only `registration_id` and preserves the tournament, team,
queue, resolution actor, resolution operation, and resolution time.
Registration parent updates are guarded from the other side, and the child
lookup uses a `FOR SHARE` row lock so either direction of a concurrent
parent-update/child-link race serializes safely.

The committed promotion verifier now checks exact payment amounts for first and
additional teams. It also forces a failure after registration insertion with a
temporary, explicitly removed private verifier trigger, proves that the
surrounding transaction leaves no registration, payment, promotion event, or
waitlist resolution behind, and then proves one clean retry succeeds.

## Files Changed

- `supabase/migrations/20260730010000_tournament_waitlists.sql`
- `scripts/database/verify-waitlist-schema.ts`
- `scripts/database/verify-waitlist-promotion.ts`
- `scripts/database/verify-catalog.sql`
- `scripts/database/catalog-fingerprint.sql`
- `scripts/database/expected-production-catalog.txt`
- `.superpowers/sdd/2026-07-30-tournament-waitlists/task-7-db-fix-report.md`

`src/lib/db/schema.ts` remains unchanged. Its scalar `registration_id` foreign
key correctly models the required `ON DELETE SET NULL` behavior. Drizzle cannot
express the private ownership trigger, and a composite foreign key would try to
null non-null tournament/team columns under ordinary composite `SET NULL`
semantics. `src/lib/db/waitlist-schema.test.ts` also remains unchanged because
the new ownership contract is behavioral and is exercised against PostgreSQL,
not represented in Drizzle table metadata.

## TDD Evidence

### Parent-ownership RED

A disposable PGlite replay applied all 46 sorted migrations before the trigger
was implemented. Inserting a promoted waitlist row for a registration belonging
to the same team in another tournament was accepted, so the new negative case
failed as intended:

```text
AssertionError [ERR_ASSERTION]: Missing expected rejection:
same-team/wrong-tournament link must be rejected
```

The committed verifier also covers the independent same-tournament/wrong-team
case.

### Exact-price assertion RED

An ephemeral mutation trigger changed every inserted payment amount to `1`.
The new literal assertion failed against the seeded first-team price:

```text
AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
1 !== 10000
```

This proves that a wrong payment can no longer pass merely because one payment
row exists. The additional-team assertion independently expects `7500`.

### Rollback assertion RED

A PGlite mutation executor deliberately ran the promotion callback without a
transaction. The forced payment failure occurred after registration insertion,
and the new state assertion caught the surviving registration:

```text
actual:   registrations: 1
expected: registrations: 0
```

No production code was changed for pricing or atomicity; these were missing
verifier guarantees around already-correct transaction behavior.

### Parent-update review RED

Independent review identified that a one-sided waitlist trigger did not stop a
later parent registration update. A fresh 46-migration replay linked a valid
promotion and then changed the registration team; the new assertion failed:

```text
AssertionError [ERR_ASSERTION]: Missing expected rejection:
linked parent team update must be rejected
```

The committed PostgreSQL verifier now rejects sequential parent tournament and
team moves. It also coordinates a real two-connection race in which a parent
update holds its row lock while a child link starts, then proves the link cannot
survive after the parent commits.

## Implementation

The migration adds
`app_private.enforce_waitlist_registration_ownership()` with invoker rights,
an empty search path, schema-qualified relations, and no direct execution for
`PUBLIC`, `anon`, or `authenticated`. One row trigger runs before waitlist
inserts or updates to `registration_id`, `tournament_id`, or `team_id`. It locks
the matched registration row `FOR SHARE` and raises foreign-key SQLSTATE
`23503` when the three identifiers do not match. A second row trigger runs
before registration updates to `tournament_id` or `team_id` and rejects a move
that would invalidate any linked waitlist entry.

The trigger immediately permits a null `registration_id`. Therefore the
existing registration foreign key can perform its deletion-time nulling without
changing any durable promotion audit field.

Catalog verification now checks the function owner, invoker-rights mode, fixed
search path, revoked execution, both trigger table/function bindings, enabled
state, ordinary-trigger status, and exact update-column sets. The trigger
fingerprint includes normalized `pg_get_triggerdef` output so removing any
guarded column changes the reviewed snapshot.

## Green Database Evidence

The complete PGlite replay reported:

```text
PGLITE_TASK7_PARENT_FINAL_GREEN migrations=46 child_rejected=2 parent_rejected=2 valid=1 deletion_history=1
PGLITE_TASK7_REVIEW_FIX_GREEN migrations=46 pricing=10000,7500 rollback=pass retry=pass cleanup=pass catalog=13
```

`scripts/database/verify-catalog.sql` passed. The reviewed fingerprint changes
are limited to the new private function and trigger:

```text
functions|6|0b5629423e348e12959f8ec0d76ab29f
triggers|10|dc2ecad3bd8894c5514c01aaac6b2a8c
```

All other 11 fingerprint sections remain unchanged.

## Verification

- `node --import tsx --test src/lib/db/waitlist-schema.test.ts`: 4 passed,
  0 failed.
- PGlite parent-ownership behavior: two mismatches rejected, valid ownership
  accepted, and deletion history preserved.
- PGlite promotion behavior: exact `10000`/`7500` pricing, forced rollback,
  clean retry, replay, authorization, resolution, and serialized contention
  passed.
- Full 46-migration PGlite replay: passed.
- `scripts/database/verify-catalog.sql`: passed.
- Exact 13-section catalog fingerprint comparison: passed.
- `npm run typecheck`: passed.
- `npm run lint:backend`: passed.
- `npm test`: 325 passed across 66 suites, 0 failed.
- TypeScript file lengths: schema verifier 463 lines; promotion verifier 477
  lines.
- TypeScript function lengths: schema verifier maximum 35 lines; promotion
  verifier maximum 45 lines.
- Shadow-Git `git diff --check`: passed.

## Independent Review

The first narrow review found the parent-update race and incomplete trigger
column fingerprinting described above. After the review fix, the same reviewer
confirmed both findings fully resolved and reported no new Critical, Important,
Medium, or Low findings. Final verdict: approved.

## Environment Gate

`npm run db:verify` remains blocked before database bootstrap because the Docker
engine is not running:

```text
The Docker engine is not running. Start Docker or run: colima start
```

The full 46-migration PGlite replay provides catalog, constraint, functional
transaction, rollback, and serialized-contention evidence. It does not replace
the required PostgreSQL 17 multi-connection clean-bootstrap run before
production approval.
