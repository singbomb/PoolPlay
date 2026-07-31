# Task 5 Report: Organizer Registration Availability and Waitlist Controls

## Outcome

Implemented organizer-managed tournament registration capacity and deadline
settings, FIFO waitlist promotion, and audited organizer removal controls.

The settings action validates nullable values, locks the tournament, reloads
current organizer/admin/host-school authority, counts active registrations
under that lock, rejects a lower capacity, and updates capacity and deadline in
one transaction. Public list/detail tags and dashboard/detail paths are
invalidated only after the transaction commits.

Promotion and removal call the Task 4 atomic services. The client exposes one
`Promote next team` button and row-specific removal. A promotion UUID survives
an unknown or transport failure and is cleared only after definite success or a
definite domain rejection. A shared synchronous busy guard prevents duplicate
or overlapping submissions.

The organizer Pending panel alone queries waiting rows. It orders them by
`queue_position` and displays position, team, school, requested time in UTC,
and current eligibility. No queue identities were added to public projections,
and no waiting-team payment or protected-access UI was introduced.

## Files Changed

- `src/app/(dashboard)/tournaments/actions.ts`
- `src/app/(dashboard)/tournaments/[slug]/panels/setup-panel.tsx`
- `src/app/(dashboard)/tournaments/[slug]/panels/registrations-panel.tsx`
- `src/app/(dashboard)/tournaments/[slug]/waitlist-controls.tsx`
- `src/lib/validators/index.ts`
- `src/lib/tournaments/public-cache-invalidation.test.ts`
- `.superpowers/sdd/2026-07-30-tournament-waitlists/task-5-report.md`

The brief's `src/lib/validators.ts` path could not coexist with the existing
`src/lib/validators/` directory. The parent explicitly authorized
`src/lib/validators/index.ts` as the corrected owned path.

## TDD Evidence

### RED

Command:

```bash
node --import tsx --test src/lib/tournaments/public-cache-invalidation.test.ts \
  src/lib/tournaments/waitlist-policy.test.ts
```

Before production changes, the run produced 13 expected failures and 97
passes. The failures were:

- six missing cache/id invalidation assertions for the three new actions;
- one missing locked settings-action assertion; and
- six missing validator assertions covering blank normalization, invalid
  capacity, and malformed/nonexistent deadlines.

The failures named the missing actions or
`registrationAvailabilitySchema`; the existing waitlist policy tests stayed
green.

### Incremental GREEN

The validator-only selection passed 6/6 after the minimal schema was added.
The complete focused command then passed 110/110 after the actions were added.

## Verification

- Focused cache/validation/policy tests: 110 passed, 0 failed.
- `npm run typecheck`: passed.
- Scoped ESLint for the five production paths: passed.
- `npm run lint:backend`: passed.
- `npm test`: 315 tests across 66 suites passed; 0 failed.
- Task 4 waitlist service selector test: 1 passed, 0 failed.
- Shadow-repository `git diff --check`: passed.
- `Promote next team` control count: exactly one.
- New client file: 391 lines; validators: 220; cache test: 316; setup
  panel: 163; registrations panel: 214.
- Every new Task 5 action/helper and every function in
  `waitlist-controls.tsx` is at most 50 lines.

The pre-existing tournament actions file was already well above the 500-line
guideline before Task 5 and is now 1,516 lines. Splitting unrelated legacy
actions would exceed this task's surgical file ownership; Task 5's three new
actions are 50, 27, and 27 lines.

## Database Gate

`npm run db:verify` remains blocked before bootstrap:

```text
The Docker engine is not running. Start Docker or run: colima start
```

The Task 4 service unit check was rerun successfully. No current-turn claim is
made for a real PostgreSQL or PGlite execution of the new server-action wrapper;
the action's Next authentication/cache dependencies are not directly injectable
through the available service verifier.

## Self-Review

- Settings authorization is derived from locked database state, not caller
  props or a pre-lock tournament snapshot.
- Active registration counting and both settings writes occur under the same
  tournament lock and transaction.
- Capacity zero, negative values, fractions, malformed timestamps, and an
  impossible calendar date are rejected with clear messages; blanks normalize
  to `null`.
- Cache/path invalidation occurs after transaction/service success. An unknown
  promotion or invalidation failure throws a generic error so the client keeps
  the operation UUID for safe replay.
- Domain errors are returned without exposing unexpected exception details.
- The queue query runs only for an organizer's Pending panel, filters to
  `waiting`, orders by durable position, and derives eligibility from the same
  gender, verification, and existing-registration rules used by Task 4.
- Removal delegates to the Task 4 organizer service and therefore preserves
  `removed` audit semantics.
- The diff is confined to the corrected seven owned paths. Unrelated plan,
  documentation, and `superpowers/` workspace changes were not staged.

## Remaining Concern

The Docker-backed clean bootstrap and real PostgreSQL contention gate remain
unexecuted in this environment. The UI and server-action wrapper have compiler,
lint, source-contract, and full unit-suite coverage, but not a browser E2E run
or an independently executed database action integration test in this task.
