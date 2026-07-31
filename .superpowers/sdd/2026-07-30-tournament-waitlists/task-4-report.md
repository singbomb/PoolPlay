# Task 4 Report: FIFO Promotion and Waitlist Resolution

## Outcome

Implemented organizer-controlled FIFO waitlist promotion and audited waitlist
resolution. Promotion locks the tournament before reloading current authority,
accepts `registration_open` and `registration_closed`, ignores the public
deadline, verifies finite or unlimited capacity, skips older currently
ineligible rows without resolving them, and promotes exactly one eligible team.

The promotion transaction creates one pending registration, its payment, and a
`registration_status_events` row with reason `waitlist_promoted`, then records
the waitlist resolution. Reusing the same operation ID returns the original
result with `replayed: true` and creates no duplicate effects.

Captain withdrawal and organizer removal update only `waiting` rows under the
tournament lock. Both record resolution time, actor, operation ID, and terminal
status without creating registration or payment records. Existing active
registration withdrawal was exercised with waiting rows present and did not
promote another team.

## Files Changed

- `src/lib/tournaments/waitlist-operations.ts`
- `src/lib/tournaments/waitlist-operations.test.ts`
- `src/lib/tournaments/registration-roster-mutations.ts`
- `scripts/database/verify-registration-roster-concurrency.ts`
- `.superpowers/sdd/2026-07-30-tournament-waitlists/task-4-report.md`

## TDD Evidence

### Unit RED

Command:

```bash
node --import tsx --test src/lib/tournaments/waitlist-operations.test.ts
```

Expected failure before production code existed:

```text
Error: Cannot find module './waitlist-operations'
tests 1
pass 0
fail 1
```

### Database Contract RED

The PostgreSQL promotion, replay, authorization, resolution, active-withdrawal,
and race cases were added to the database verifier before the operation module
was implemented. The fresh typecheck then failed only on the intended missing
production exports:

```text
Property 'promoteNextWaitlistedTeamAtomically' does not exist
Property 'removeWaitlistEntryAtomically' does not exist
Property 'withdrawWaitlistEntryAtomically' does not exist
```

The Docker-backed verifier itself could not reach the test body because the
Docker engine is unavailable. This environment boundary is not reported as a
database RED or GREEN result.

### GREEN

Focused unit command:

```bash
node --import tsx --test src/lib/tournaments/waitlist-operations.test.ts
# 1 passed, 0 failed
```

Fresh PGlite behavior replay against all 46 sorted migrations exercised the
production transaction functions with an injected Drizzle executor:

```text
PGLITE_TASK4_WAITLIST_PASS migrations=46
PGLITE_TASK4_CURRENT_GREEN migrations=46 race_rejection=No registration slots are available for waitlist promotion.
```

The behavior checks covered:

- nullable capacity as unlimited;
- promotion while registration is closed and the public deadline is past;
- an older gender-ineligible row remaining `waiting` while the next eligible
  queue position is promoted;
- exactly one pending registration, one unpaid payment, and one
  `waitlist_promoted` event;
- same-operation replay with unchanged effect counts;
- unauthorized withdrawal/removal rejection;
- captain withdrawal and organizer removal resolution metadata with no
  registration or payment;
- active-registration withdrawal freeing capacity without promoting a waiting
  row; and
- Promise-based one-slot contention ending with one promotion, one waiting row,
  capacity respected, and the loser receiving the finite-capacity domain error.

PGlite uses one embedded PostgreSQL engine, so this is strong functional,
transaction, rollback, and idempotency evidence, not a substitute for the real
PostgreSQL multi-connection race. The committed postgres.js verifier uses a
four-connection pool and `Promise.allSettled` with distinct operation IDs for
that later gate.

## Verification

- `npm run typecheck`: passed.
- `npm run lint:backend`: passed.
- Focused four-file ESLint: passed.
- `npm test`: 302 tests across 65 suites passed; 0 failed.
- Full 46-migration PGlite replay: passed.
- `scripts/database/verify-catalog.sql` under PGlite: passed.
- Exact expected catalog fingerprint: 13 sections passed.
- Shadow-repository `git diff --check`: passed.
- File lengths: waitlist operations 435, unit test 14, roster mutations 416,
  database verifier 500.
- TypeScript AST check: every new Task 4 function is at most 50 lines.

`npm run db:verify` remains blocked before bootstrap:

```text
The Docker engine is not running. Start Docker or run: colima start
```

## Self-Review

- All authorization is reloaded after the tournament row lock is acquired.
- Organizer/admin/host-school authority follows the existing roster convention;
  captain withdrawal uses the existing exact `captain` membership convention.
- Promotion replay is checked under the same tournament lock and before stage,
  capacity, or queue mutation, while still requiring current authority.
- Capacity counting covers all registration statuses in the current active-only
  registration enum; a null capacity bypasses the finite-slot rejection.
- Candidate eligibility uses current team gender, school verification, standalone
  team verification, and existing-registration state. Skipped rows remain
  `waiting` with no resolution metadata.
- Registration, pricing count, payment, audit event, and waitlist resolution use
  one transaction and roll back together on any failure.
- Waitlist withdrawal/removal predicates include tournament ID and `waiting`
  status, preventing cross-tournament or already-resolved mutation.
- No active-registration withdrawal/removal path invokes promotion.
- The change is limited to the five assigned files. Pre-existing unrelated
  workspace changes and the untracked `superpowers/` path remain untouched.

## Review Fix

Independent review found that the initial withdrawal path allowed organizer
authority to produce participant-style `withdrawn` audit state. The regression
was captured before the fix:

```text
AssertionError [ERR_ASSERTION]: Missing expected rejection.
```

Withdrawal now reloads live account state but requires exact captain membership;
organizers resolve waitlist entries only through removal and record `removed`.
The same PGlite regression then passed:

```text
PGLITE_TASK4_REVIEW_FIX_GREEN
```

The fix-round re-review reported zero Critical, High, Medium, or Low findings
and approved the corrected implementation.

## Remaining Concern

Real PostgreSQL 17 multi-connection promotion contention remains unexecuted in
this environment because Docker/Colima is unavailable. The scenario is wired
for the next `npm run db:verify` run; completion should not be interpreted as
proof of that environment-blocked gate.

## Fix Round 1

The follow-up review exposed three behavioral regressions and two module/test
structure issues. RED evidence was captured before production fixes:

- the promotion race left one registration and one waiting row, so the later
  durable registration group incorrectly returned `acceptedCount: 0` and
  `waitlistedCount: 1`;
- reusing one operation UUID in two tournaments raised
  `OperationConflictError` because replay lookup ignored the tournament half
  of the composite unique key; and
- moving the selector test to the required internal module initially failed
  with `Cannot find module './waitlist-selection'`.

The waitlist verifier is now isolated in
`scripts/database/verify-waitlist-promotion.ts`. Each scenario resets its own
state, the verifier performs a final reset, and only then does the durable
registration/roster group run. The same order is covered by the embedded
PostgreSQL replay. The verifier also proves that a non-host captain cannot
promote and leaves effect counts unchanged, while a host-school officer can
promote.

Replay lookup now scopes by both tournament ID and resolution operation ID.
The regression uses the same UUID in two tournaments and confirms independent
promotion plus independent replay. Selection types and logic moved to the
internal `waitlist-selection.ts` module, leaving `waitlist-operations.ts` with
only the three public mutations. Captain-only withdrawal rejection now states
that only the team captain may withdraw the waitlist entry; organizers and
hosts use removal.

Fix-round verification:

- `npm run typecheck`: passed.
- `npm run lint:backend`: passed.
- focused five-file ESLint: passed.
- `npm test`: 302 tests across 65 suites passed; 0 failed.
- ordered PGlite replay: `PGLITE_TASK4_FIX_GREEN migrations=46 groups=6`.
- shadow-repository `git diff --check`: passed.
- file lengths: main database verifier 312, isolated waitlist verifier 330,
  waitlist operations 424, and selector 27 lines.
- TypeScript AST check: every function in the changed TypeScript files is at
  most 50 lines.

Full workspace lint is not a Task 4 green gate in the current dirty checkout:
it continues to fail on pre-existing React effect violations and the unrelated
untracked `superpowers/` tree. No fix-round scoped file produced a lint error.
The real PostgreSQL verifier remains blocked because the Colima Docker socket
does not exist; the four-connection `Promise.allSettled` race remains committed
for the next Docker-backed run.

Independent fix-round review reported zero Critical, High, Medium, or Low
findings and approved the change for commit. The reviewer independently passed
the focused unit test, scoped ESLint, TypeScript typecheck, and diff check; the
reviewer also could not rerun the PostgreSQL verifier without a bootstrap URL.
