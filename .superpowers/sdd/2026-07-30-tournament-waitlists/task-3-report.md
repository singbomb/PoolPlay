# Task 3 Report: Registration Placement

## Outcome

Implemented tournament registration placement so a locked, ordered batch fills remaining capacity and places the rest on the tournament waitlist. The service now returns the exact `{ acceptedCount, waitlistedCount, replayed }` contract, preserves durable operation replay, rejects replay requests that would change the accepted/waitlisted partition, and blocks a currently waitlisted team from entering through a new registration operation.

Only accepted teams receive registration rows, payment records, and registration audit events. Waitlisted teams receive only waitlist rows and no payment or protected-registration side effects. The registration form reports accepted and waitlisted counts separately and explicitly tells users not to pay for waitlisted teams unless promoted.

## Files Changed

- `src/lib/tournaments/registrations.ts`
  - Retains the tournament row lock for the entire placement transaction.
  - Reads the database clock after acquiring the lock and enforces the registration deadline.
  - Counts tournament-wide active registrations, allocates capacity in submitted order, writes accepted registrations and active waitlist entries, and returns exact placement counts.
  - Replays accepted and waitlisted outcomes without duplicate writes.
- `src/app/(dashboard)/tournaments/[slug]/register/actions.ts`
  - Propagates accepted and waitlisted counts from the service.
- `src/app/(dashboard)/tournaments/[slug]/register/register-form.tsx`
  - Shows distinct registration and waitlist outcomes with safe payment guidance.
- `scripts/database/verify-registration-roster-concurrency.ts`
  - Covers mixed placement order, replay, reversed-partition rejection, deadline rejection, waitlist resubmission rejection, payment isolation, and last-slot contention.
- `scripts/database/verify-operation-concurrency.ts`
  - Authorized one-line compatibility update from the removed `count` property to `acceptedCount`, required by the new explicit service contract.

## TDD Evidence

### RED 1: Missing placement contract

`npm run typecheck` failed before implementation with:

```text
scripts/database/verify-registration-roster-concurrency.ts(281,15): error TS2339: Property 'acceptedCount' does not exist on type '{ count: number; replayed: boolean; }'.
scripts/database/verify-registration-roster-concurrency.ts(281,30): error TS2339: Property 'waitlistedCount' does not exist on type '{ count: number; replayed: boolean; }'.
```

### RED 2: Replay partition mismatch

A PGlite service check replayed the same operation with reversed mixed-team order and failed with:

```text
EXPECTED_RED=Missing expected rejection.
```

After matching accepted teams against the requested prefix and waitlisted teams against the requested suffix, the regression passed:

```text
PGLITE_REPLAY_PARTITION_GREEN
```

### RED 3: Active waitlist resubmission

After opening capacity, a new operation for an already-waitlisted team initially failed to reject:

```text
EXPECTED_RED=Missing expected rejection.
```

After validating active waitlist rows inside the tournament lock, the regression passed:

```text
PGLITE_WAITLIST_RESUBMIT_GREEN
```

## Verification

- `npm run typecheck`: pass.
- Scoped ESLint across all five changed source/verifier files: pass.
- `npm test`: 301 tests across 65 suites passed; 0 failed.
- `node --import tsx --test src/lib/tournaments/waitlist-policy.test.ts`: 9 tests across 3 suites passed; 0 failed.
- Scoped shadow-repository `git diff --check`: pass.
- Full sorted migration replay under cached PGlite: `PGLITE_FULL_MIGRATION_REPLAY_PASS`.
- Catalog verification and exact expected fingerprint under PGlite: `PGLITE_CATALOG_FINGERPRINT_PASS`.
- End-to-end placement service scenarios under PGlite: `PGLITE_TASK3_FINAL_PASS`.
- Independent code review: approved with 0 critical, high, medium, or low findings remaining. Two review-discovered regressions are represented by RED 2 and RED 3 above and were fixed before approval.

## Blocker and Verification Boundary

`npm run db:verify` could not run because the Docker engine is unavailable:

```text
The Docker engine is not running. Start Docker or run: colima start
```

The PGlite fallback uses PostgreSQL 16 semantics and a single embedded engine. It validates migrations, catalog fingerprints, placement behavior, replay, deadline enforcement, and serialized Promise-based contention, but it does not prove multi-connection PostgreSQL 17 concurrency. The committed Docker verifier contains the real concurrent last-slot scenario and should be run when Docker is available.

## Self-Review

- No compatibility `count` field remains in the service return type.
- Database time is authoritative; a null deadline remains open, while exact or past deadlines reject.
- Capacity is tournament-wide and allocation preserves submitted order.
- Tournament locking covers replay lookup, deadline evaluation, capacity counting, accepted writes, and waitlist writes.
- New and refactored helpers stay within the requested 50-line function limit; pre-existing large form components were not broadened beyond the requested UI change.
- Unrelated dirty-worktree files were neither edited nor staged by this task.

## Fix Round 1: Existing Queue Precedence

### Review Finding

The initial placement implementation counted active registrations but did not account for an existing waitlist. If a registration was withdrawn after the tournament became full, a newcomer could consume the vacancy while an older team remained waiting. This violated tournament-wide FIFO and the rule that only organizer-controlled promotion may consume a vacancy once a queue exists.

### TDD RED

The new database regression first filled a one-team tournament, waitlisted Team A, deleted the accepted registration to open a vacancy, and submitted a different newcomer Team B under a new operation. Against the unchanged service, the migrated PGlite database produced:

```text
EXPECTED_RED=Expected values to be strictly deep-equal:
+ actual - expected

  {
+   acceptedCount: 1,
-   acceptedCount: 0,
    replayed: false,
+   waitlistedCount: 0
-   waitlistedCount: 1
  }
```

The failure was caused by the missing queue-precedence rule, not a fixture, compilation, or database error.

### Minimal Fix and GREEN

After durable replay, deadline/status checks, authorization, eligibility, and duplicate-placement validation, the locked placement path now checks for any active `waiting` row in the tournament. When one exists, the complete submitted batch is appended to the waitlist without running capacity allocation. The tournament row lock still covers this check and the resulting writes.

The identical real-service scenario then passed:

```text
PGLITE_QUEUE_PRECEDENCE_GREEN
```

The GREEN check also proved:

- Team A remained before newcomer Team B by `queue_position`.
- Team B received no registration, payment, or registration-status audit row.
- Replaying Team B's operation returned zero accepted, one waitlisted, and `replayed: true` without duplicate rows.
- Resubmitting Team A through a different registration operation continued to reject.

### Verifier Extraction

Task 3 placement setup and scenarios moved into `scripts/database/verify-registration-placement.ts`, which is invoked by the existing roster-concurrency verifier. Durable registration replay and roster/pool cleanup remain in `scripts/database/verify-registration-roster-concurrency.ts`.

- `verify-registration-roster-concurrency.ts`: 305 lines.
- `verify-registration-placement.ts`: 326 lines.
- TypeScript AST inspection found no function longer than 50 lines in either verifier or the registration service.
- `src/lib/tournaments/registrations.ts` was already 636 lines at the fix-round base and is 659 lines after the 23-line net queue-precedence change. This pre-existing file-size debt is outside the scoped verifier extraction; the independent reviewer classified it as non-blocking, and a broad production-module split was intentionally not attempted.

### Fix Round 1 Verification

- Focused PGlite placement, durable replay, reversed-replay rejection, deadline, null-capacity, waitlist-resubmission, FIFO queue-precedence, and side-effect isolation: `PGLITE_FIX1_PLACEMENT_REPLAY_DEADLINE_QUEUE_PASS`.
- Fresh PGlite replay of all 46 sorted migrations: `PGLITE_FIX1_FULL_MIGRATION_REPLAY_PASS=46`.
- Exact comparison of all 13 reviewed catalog-fingerprint sections: `PGLITE_FIX1_CATALOG_FINGERPRINT_PASS=13`.
- `npm run typecheck`: pass.
- Scoped ESLint across the registration service and both database verifiers: pass.
- `node --import tsx --test src/lib/tournaments/waitlist-policy.test.ts`: 9 passed, 0 failed.
- `npm test`: 301 passed across 65 suites, 0 failed.
- Scoped shadow-repository `git diff --check`: pass.
- Independent fix-round code review: approved with zero remaining findings. The review confirmed FIFO/manual-promotion behavior, regression coverage, extraction parity, verifier sizes, and function sizes.

### Remaining Environment Boundary

`npm run db:verify` was attempted again and remains blocked before tests by the unavailable Docker engine:

```text
The Docker engine is not running. Start Docker or run: colima start
```

The extracted verifier preserves the real PostgreSQL multi-connection last-slot scenario for execution when Docker is available. PGlite validates the functional and catalog behavior but does not replace PostgreSQL 17 concurrency proof.
