# Tournament Waitlists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add tournament-wide capacity and deadlines, FIFO waitlisting at capacity, organizer-controlled next-team promotion, and PostgreSQL race/payment verification.

**Architecture:** Keep waitlisted teams in a separate private table so an active `registrations` row continues to mean that a team owns a tournament slot. Serialize registration, capacity changes, withdrawals, and promotion by locking the tournament row; create registrations, audit events, and payments only inside the same transaction that consumes a slot.

**Tech Stack:** Next.js 16 Server Actions, TypeScript, Drizzle ORM, PostgreSQL 17/Supabase migrations, Node test runner, React Server Components.

## Global Constraints

- Capacity is tournament-wide and optional; `NULL` means unlimited.
- Deadline is optional and enforced with PostgreSQL `clock_timestamp()` for new registration requests.
- Organizer promotion is manual, FIFO, and allowed after the public deadline.
- Waitlisted teams receive no payment record or registration-protected access.
- Withdrawals never auto-promote.
- Public projections expose counts and settings, never waitlisted team identities.
- `supabase/migrations` is the only active migration stream; do not modify legacy migrations.
- Preserve unrelated dirty paths and stage only files named by this plan.

---

### Task 1: Database Contract and Forward Migration

**Files:**
- Modify: `src/lib/db/schema.ts`
- Create: `src/lib/db/waitlist-schema.test.ts`
- Create: `supabase/migrations/20260730010000_tournament_waitlists.sql`
- Modify: `scripts/database/verify-catalog.sql`
- Create: `scripts/database/verify-waitlist-schema.ts`
- Modify: `scripts/database/verify-clean-bootstrap.sh`
- Modify: `scripts/database/catalog-fingerprint.sql`
- Modify: `scripts/database/expected-production-catalog.txt`

**Interfaces:**
- Produces `waitlistEntryStatusEnum`, `tournamentWaitlistEntries`, `tournaments.registrationCapacity`, and `tournaments.registrationDeadline`.
- Produces indexes `tournament_waitlist_entries_waiting_team_unique`, `tournament_waitlist_entries_fifo_idx`, `tournament_waitlist_entries_request_operation_unique`, `tournament_waitlist_entries_resolution_operation_unique`, and `tournament_waitlist_entries_registration_unique`.
- Consumes existing `tournaments`, `teams`, `users`, and `registrations` tables.

- [ ] **Step 1: Write failing Drizzle schema tests**

Create tests using `getTableConfig`:

```ts
test("tournaments expose optional capacity and a timezone-aware deadline", () => {
  const config = getTableConfig(tournaments);
  const capacity = config.columns.find(
    (column) => column.name === "registration_capacity"
  );
  const deadline = config.columns.find(
    (column) => column.name === "registration_deadline"
  );
  assert.ok(capacity);
  assert.equal(capacity.notNull, false);
  assert.ok(deadline);
  assert.equal(deadline.notNull, false);
  assert.equal(deadline.getSQLType(), "timestamp with time zone");
});

test("waiting entries are unique per tournament and team", () => {
  const config = getTableConfig(tournamentWaitlistEntries);
  const index = config.indexes.find(
    ({ config }) =>
      config.name === "tournament_waitlist_entries_waiting_team_unique"
  );
  assert.ok(index);
  assert.equal(index.config.unique, true);
});
```

- [ ] **Step 2: Run the test and verify RED**

```bash
node --import tsx --test src/lib/db/waitlist-schema.test.ts
```

Expected: FAIL because the tournament fields and waitlist table are not exported.

- [ ] **Step 3: Add the Drizzle schema**

Use these exact enum values and tournament fields:

```ts
export const waitlistEntryStatusEnum = pgEnum("waitlist_entry_status", [
  "waiting",
  "promoted",
  "withdrawn",
  "removed",
]);

registrationCapacity: integer("registration_capacity"),
registrationDeadline: timestamp("registration_deadline", {
  withTimezone: true,
}),
```

Define `tournamentWaitlistEntries` with UUID identity,
`bigserial("queue_position", { mode: "number" })`, request/resolution metadata,
and a nullable promoted registration ID. Add checks for positive capacity and
consistent waiting/promoted/withdrawn/removed states. Waiting rows must not
contain resolver metadata. A promoted row requires resolution metadata, but its
registration ID may later become null when the registration is deleted. Add the
four partial indexes named above.

- [ ] **Step 4: Add the forward-only migration**

The migration must include:

```sql
CREATE TYPE public.waitlist_entry_status AS ENUM (
  'waiting', 'promoted', 'withdrawn', 'removed'
);

ALTER TABLE public.tournaments
  ADD COLUMN registration_capacity integer,
  ADD COLUMN registration_deadline timestamptz,
  ADD CONSTRAINT tournaments_registration_capacity_positive
    CHECK (registration_capacity IS NULL OR registration_capacity > 0);

CREATE TABLE public.tournament_waitlist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id uuid NOT NULL
    REFERENCES public.tournaments(id) ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  queue_position bigserial NOT NULL,
  requested_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  request_operation_id uuid NOT NULL,
  status public.waitlist_entry_status NOT NULL DEFAULT 'waiting',
  requested_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  resolution_operation_id uuid,
  registration_id uuid
    REFERENCES public.registrations(id) ON DELETE SET NULL,
  CONSTRAINT tournament_waitlist_entries_resolution_consistent CHECK (
    (
      status = 'waiting'
      AND resolved_at IS NULL
      AND resolved_by_user_id IS NULL
      AND resolution_operation_id IS NULL
      AND registration_id IS NULL
    )
    OR (
      status = 'promoted'
      AND resolved_at IS NOT NULL
      AND resolution_operation_id IS NOT NULL
    )
    OR (
      status IN ('withdrawn', 'removed')
      AND resolved_at IS NOT NULL
      AND resolution_operation_id IS NOT NULL
      AND registration_id IS NULL
    )
  )
);

CREATE UNIQUE INDEX tournament_waitlist_entries_waiting_team_unique
  ON public.tournament_waitlist_entries (tournament_id, team_id)
  WHERE status = 'waiting';
CREATE INDEX tournament_waitlist_entries_fifo_idx
  ON public.tournament_waitlist_entries (tournament_id, queue_position)
  WHERE status = 'waiting';
CREATE UNIQUE INDEX tournament_waitlist_entries_request_operation_unique
  ON public.tournament_waitlist_entries (
    tournament_id, team_id, request_operation_id
  );
CREATE UNIQUE INDEX tournament_waitlist_entries_resolution_operation_unique
  ON public.tournament_waitlist_entries (
    tournament_id, resolution_operation_id
  )
  WHERE resolution_operation_id IS NOT NULL;
CREATE UNIQUE INDEX tournament_waitlist_entries_registration_unique
  ON public.tournament_waitlist_entries (registration_id)
  WHERE registration_id IS NOT NULL;
ALTER TABLE public.tournament_waitlist_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tournament_waitlist_entries FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.tournament_waitlist_entries_queue_position_seq
  FROM anon, authenticated;
```

Include all foreign keys, state checks, and named indexes. Do not grant browser
access or add permissive policies.

- [ ] **Step 5: Extend catalog verification and verify GREEN**

Add the table to application-table allowlists, require the named indexes, replay
the migration chain, and update the fingerprint from actual database output.
Add a behavioral database verifier, wired into the clean-bootstrap script, that
proves invalid waiting, promoted, withdrawn, and removed state rows are rejected;
waiting duplicates are rejected while a
historical team can requeue; request, resolution, and non-null registration IDs
remain unique; registration deletion nulls only `registration_id`; browser roles
cannot access the table or its sequence; and the permanent audit fields remain.
Strengthen the Drizzle test to assert the important columns and partial-index
predicates, not only index names. Keep each verifier function within the project
50-line function limit by separating seed, state, uniqueness, history, and
privilege responsibilities.

```bash
node --import tsx --test src/lib/db/waitlist-schema.test.ts
npm run typecheck
npm run lint:backend
npm run db:verify
```

- [ ] **Step 6: Commit the database contract**

```bash
git add src/lib/db/schema.ts src/lib/db/waitlist-schema.test.ts \
  supabase/migrations/20260730010000_tournament_waitlists.sql \
  scripts/database/verify-catalog.sql scripts/database/verify-waitlist-schema.ts \
  scripts/database/verify-clean-bootstrap.sh \
  scripts/database/catalog-fingerprint.sql \
  scripts/database/expected-production-catalog.txt
git commit -m "feat: add tournament waitlist schema"
```

### Task 2: Capacity and Deadline Domain Rules

**Files:**
- Create: `src/lib/tournaments/waitlist-policy.ts`
- Create: `src/lib/tournaments/waitlist-policy.test.ts`

**Interfaces:**
- Produces `allocateRegistrationCapacity(input): { acceptedTeamIds: string[]; waitlistedTeamIds: string[] }`.
- Produces `registrationDeadlinePassed(deadline: Date | null, databaseNow: Date): boolean`.
- Produces `capacityAvailable(capacity: number | null, activeCount: number): boolean`.

- [ ] **Step 1: Write failing behavior tests**

```ts
test("fills remaining slots in request order and waitlists the rest", () => {
  assert.deepEqual(
    allocateRegistrationCapacity({
      teamIds: ["team-a", "team-b", "team-c"],
      capacity: 5,
      activeRegistrationCount: 3,
    }),
    {
      acceptedTeamIds: ["team-a", "team-b"],
      waitlistedTeamIds: ["team-c"],
    }
  );
});

test("an exact database deadline is closed", () => {
  const instant = new Date("2027-03-01T17:00:00.000Z");
  assert.equal(registrationDeadlinePassed(instant, instant), true);
});

test("null capacity is unlimited", () => {
  assert.equal(capacityAvailable(null, 50_000), true);
});
```

Also cover zero remaining slots, a batch that fully fits, a deadline one
millisecond in the future, and invalid negative active counts.

- [ ] **Step 2: Run tests and verify RED**

```bash
node --import tsx --test src/lib/tournaments/waitlist-policy.test.ts
```

Expected: FAIL because the policy module does not exist.

- [ ] **Step 3: Implement minimal policy functions and verify GREEN**

Use array slicing so submitted order is preserved. Treat
`databaseNow >= deadline` as closed. Reject impossible negative counts.

```bash
node --import tsx --test src/lib/tournaments/waitlist-policy.test.ts
```

- [ ] **Step 4: Commit the domain rules**

```bash
git add src/lib/tournaments/waitlist-policy.ts \
  src/lib/tournaments/waitlist-policy.test.ts
git commit -m "feat: define registration capacity rules"
```

### Task 3: Atomic Registration Placement

**Files:**
- Modify: `src/lib/tournaments/registrations.ts`
- Modify: `src/app/(dashboard)/tournaments/[slug]/register/actions.ts`
- Modify: `src/app/(dashboard)/tournaments/[slug]/register/register-form.tsx`
- Modify: `scripts/database/verify-registration-roster-concurrency.ts`
- Create: `scripts/database/verify-registration-placement.ts` when needed to
  keep the existing verifier below the 500-line file limit
- Modify: `scripts/database/verify-operation-concurrency.ts` (replace the old
  `result.count` caller with `result.acceptedCount`)

**Interfaces:**
- Changes `registerTeamsAtomically` to return:

```ts
type RegistrationPlacementResult = {
  acceptedCount: number;
  waitlistedCount: number;
  replayed: boolean;
};
```

- Replays requests by combining registration events and waitlist rows sharing
  the request operation ID.
- Consumes the Task 2 policy, existing eligibility checks, payment helpers, and
  the tournament row lock.

- [ ] **Step 1: Add failing PostgreSQL cases**

Extend the disposable verifier with real service calls:

```ts
assert.deepEqual(await registerTeamsAtomically(batchInput), {
  acceptedCount: 1,
  waitlistedCount: 1,
  replayed: false,
});
assert.equal(await countRegistrations(tournamentId), 1);
assert.equal(await countWaitingEntries(tournamentId), 1);
assert.equal(await countPaymentsForTeam(waitingTeamId), 0);
```

Add replay and database-deadline assertions. Each must fail because placement,
payment isolation, replay, or deadline enforcement is absent—not because setup
is invalid.

- [ ] **Step 2: Run the database verifier and verify RED**

```bash
npm run db:verify
```

- [ ] **Step 3: Implement locked placement**

After locking the tournament, read database time:

```ts
const [{ databaseNow }] = await client.execute<{ databaseNow: Date }>(sql`
  SELECT clock_timestamp() AS "databaseNow"
`);
if (registrationDeadlinePassed(tournament.registrationDeadline, databaseNow)) {
  throw new OperationValidationError("The registration deadline has passed.");
}
```

Count active registrations and active waiting entries. If any team is already
waiting, place every new eligible submission behind that queue even when a slot
is open; only organizer promotion may consume that vacancy. Otherwise split the
validated input with `allocateRegistrationCapacity`, run accepted IDs through
existing registration/payment/audit code, and insert the remainder as waitlist
rows.

- [ ] **Step 4: Update the Server Action and form**

```ts
return {
  success: true as const,
  acceptedCount: result.acceptedCount,
  waitlistedCount: result.waitlistedCount,
};
```

Render distinct accepted/waitlisted messages and never ask waiting teams to pay.

- [ ] **Step 5: Verify GREEN and commit**

```bash
npm run db:verify
node --import tsx --test src/lib/tournaments/waitlist-policy.test.ts
npm run typecheck
npx eslint --quiet src/lib/tournaments/registrations.ts \
  'src/app/(dashboard)/tournaments/[slug]/register/actions.ts' \
  'src/app/(dashboard)/tournaments/[slug]/register/register-form.tsx' \
  scripts/database/verify-registration-roster-concurrency.ts
git add src/lib/tournaments/registrations.ts \
  'src/app/(dashboard)/tournaments/[slug]/register/actions.ts' \
  'src/app/(dashboard)/tournaments/[slug]/register/register-form.tsx' \
  scripts/database/verify-registration-roster-concurrency.ts
git commit -m "feat: place full registrations on waitlist"
```

### Task 4: FIFO Promotion and Waitlist Resolution

**Files:**
- Create: `src/lib/tournaments/waitlist-operations.ts`
- Create: `src/lib/tournaments/waitlist-selection.ts` for the internal FIFO
  selection contract used by production and focused unit tests
- Create: `src/lib/tournaments/waitlist-operations.test.ts`
- Modify: `src/lib/tournaments/registration-roster-mutations.ts`
- Modify: `scripts/database/verify-registration-roster-concurrency.ts`
- Create: `scripts/database/verify-waitlist-promotion.ts` when needed to keep
  promotion scenarios isolated and verifier files within 500 lines

**Interfaces:**
- Produces:

```ts
promoteNextWaitlistedTeamAtomically(input: {
  tournamentId: string;
  actorUserId: string;
  operationId: string;
}): Promise<{
  waitlistEntryId: string;
  registrationId: string;
  teamId: string;
  replayed: boolean;
}>;

withdrawWaitlistEntryAtomically(input: {
  tournamentId: string;
  teamId: string;
  actorUserId: string;
}): Promise<void>;

removeWaitlistEntryAtomically(input: {
  tournamentId: string;
  waitlistEntryId: string;
  actorUserId: string;
}): Promise<void>;
```

- Consumes the tournament lock, current organizer authorization, eligibility
  rules, `insertTeamRegistration`, payment creation, and registration events.

- [ ] **Step 1: Write the failing FIFO unit test**

```ts
test("selects the oldest eligible entry", () => {
  assert.equal(
    selectOldestEligibleWaitlistEntry([
      { id: "first", queuePosition: 10, eligible: false },
      { id: "second", queuePosition: 11, eligible: true },
      { id: "third", queuePosition: 12, eligible: true },
    ])?.id,
    "second"
  );
});
```

- [ ] **Step 2: Run the unit test and verify RED**

```bash
node --import tsx --test src/lib/tournaments/waitlist-operations.test.ts
```

Expected: FAIL because the operation module does not exist.

- [ ] **Step 3: Add failing PostgreSQL promotion tests**

Seed two waiting teams and one open slot. Assert the first eligible position is
promoted, its row becomes `promoted`, exactly one pending registration/payment
exists, and the second team remains waiting. Retry with the same operation ID
and assert no new rows.

Run two promotions concurrently against one slot and assert exactly one applies,
capacity is never exceeded, and no entry is promoted twice.

- [ ] **Step 4: Run the database verifier and verify RED**

```bash
npm run db:verify
```

- [ ] **Step 5: Implement promotion and resolution**

Lock the tournament first, reload the actor, allow `registration_open` or
`registration_closed`, ignore the public deadline, verify an open slot, and
select waiting candidates in queue-position order with current team/school
eligibility. Create one pending registration, payment, and
`registration_status_events` row with reason `waitlist_promoted`; then resolve
the waitlist row in the same transaction.

Scope promotion replay lookup by both tournament ID and operation ID. Verify
promotion rejects participant/captain authority without effects and accepts
current host authority. Keep database scenario groups isolated so promotion
state cannot contaminate later registration replay checks.

Withdrawal/removal update only waiting rows under the same tournament lock and
record resolution metadata. Existing active-registration withdrawal/removal
continues to free a slot without calling promotion.

- [ ] **Step 6: Verify GREEN and commit**

```bash
node --import tsx --test src/lib/tournaments/waitlist-operations.test.ts
npm run db:verify
npm run typecheck
npm run lint:backend
git add src/lib/tournaments/waitlist-operations.ts \
  src/lib/tournaments/waitlist-operations.test.ts \
  src/lib/tournaments/registration-roster-mutations.ts \
  scripts/database/verify-registration-roster-concurrency.ts
git commit -m "feat: promote the next waitlisted team"
```

### Task 5: Organizer Settings and Controls

**Files:**
- Modify: `src/app/(dashboard)/tournaments/actions.ts`
- Modify: `src/app/(dashboard)/tournaments/[slug]/panels/setup-panel.tsx`
- Modify: `src/app/(dashboard)/tournaments/[slug]/panels/registrations-panel.tsx`
- Create: `src/app/(dashboard)/tournaments/[slug]/waitlist-controls.tsx`
- Modify: `src/lib/validators/index.ts`
- Modify: `src/lib/tournaments/public-cache-invalidation.test.ts`

**Interfaces:**
- Produces:

```ts
updateTournamentRegistrationAvailability(
  tournamentId: string,
  values: { capacity: number | null; deadline: string | null }
): Promise<{ success: true } | { error: string }>;

promoteNextWaitlistedTeam(
  tournamentId: string,
  operationId: string
): Promise<{ success: true; teamId: string } | { error: string }>;
```

- Consumes organizer-only queue rows ordered by position and Task 4 services.

- [ ] **Step 1: Write failing validation and cache tests**

Prove blank values normalize to `null`, capacity `0` is rejected, malformed
deadlines are rejected, and settings/promotion actions invalidate list and
detail cache tags.

- [ ] **Step 2: Run tests and verify RED**

```bash
node --import tsx --test src/lib/tournaments/public-cache-invalidation.test.ts \
  src/lib/tournaments/waitlist-policy.test.ts
```

- [ ] **Step 3: Implement locked settings and promotion actions**

Authorize from the locked tournament row. Reject capacity below active
registration count and update capacity/deadline together. Translate domain
errors into user-facing results. Invalidate public and dashboard paths only
after commit through one shared registration-availability invalidation helper.

- [ ] **Step 4: Implement organizer controls**

Add capacity/deadline inputs to setup. Add a FIFO waitlist section with
position, team, school, request time, eligibility, remove control, and one
`Promote next team` button. Preserve the promotion operation UUID across an
uncertain retry; do not offer arbitrary selection. Keep the main registrations
panel under the 50-line function limit by extracting organizer queue loading,
eligibility derivation, and waitlist rendering into focused server helpers or
components.

- [ ] **Step 5: Verify GREEN and commit**

```bash
node --import tsx --test src/lib/tournaments/public-cache-invalidation.test.ts \
  src/lib/tournaments/waitlist-policy.test.ts
npm run typecheck
npx eslint --quiet 'src/app/(dashboard)/tournaments/actions.ts' \
  'src/app/(dashboard)/tournaments/[slug]/panels/setup-panel.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/panels/registrations-panel.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/waitlist-controls.tsx' \
  src/lib/validators/index.ts
git add 'src/app/(dashboard)/tournaments/actions.ts' \
  'src/app/(dashboard)/tournaments/[slug]/panels/setup-panel.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/panels/registrations-panel.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/waitlist-controls.tsx' \
  src/lib/validators/index.ts src/lib/tournaments/public-cache-invalidation.test.ts
git commit -m "feat: manage registration availability"
```

### Task 6: Public Availability and Applicant Privacy

**Files:**
- Modify: `src/lib/tournaments/public-view.ts`
- Modify: `src/lib/tournaments/public-view-rows.ts`
- Modify: `src/lib/tournaments/public-projection.ts`
- Modify: `src/lib/tournaments/public-projection-builders.ts`
- Modify: `src/lib/tournaments/public-list-projection.ts`
- Create: `src/lib/tournaments/public-list-loader.ts` for the production
  Explore loader shared by the route and tests without extra route exports
- Modify: `src/lib/tournaments/public-refresh-policy.ts`
- Create: `src/lib/tournaments/applicant-waitlist.ts` for the production
  applicant query/action boundary used by the registration page and verifier
- Modify: `src/lib/tournaments/public-projection.test.ts`
- Modify: `src/lib/tournaments/public-ui.test.ts`
- Modify: `src/app/explore/tournaments/[slug]/page.tsx`
- Modify: `src/app/explore/page.tsx`
- Modify: `src/components/public-tournament-detail.tsx` (the existing public
  detail shell and hero rendering boundary)
- Modify: `src/app/(dashboard)/tournaments/[slug]/register/page.tsx`
- Create: `src/app/(dashboard)/tournaments/[slug]/register/registration-availability-panel.tsx`
  for server-only applicant availability, own-queue, and withdrawal UI
- Create: `scripts/database/verify-applicant-waitlist-privacy.ts`
- Modify: `scripts/database/verify-clean-bootstrap.sh`

**Interfaces:**
- Adds public `registrationAvailability` containing nullable capacity/deadline,
  active registration count, and waiting count.
- Adds applicant-only current-user queue rows; never adds waitlisted identities
  to public projection types.

- [ ] **Step 1: Write failing projection and UI tests**

```ts
assert.deepEqual(result.registrationAvailability, {
  capacity: 24,
  deadline: "2027-03-01T17:00:00.000Z",
  registeredCount: 24,
  waitlistCount: 3,
});
assert.equal(JSON.stringify(result).includes("Waiting Team University"), false);
```

Add rendered assertions for `24 / 24 teams`, the formatted deadline, and
`3 teams waiting`.

- [ ] **Step 2: Run tests and verify RED**

```bash
node --import tsx --test src/lib/tournaments/public-projection.test.ts \
  src/lib/tournaments/public-ui.test.ts
```

- [ ] **Step 3: Implement aggregate queries and projections**

Count active registrations and waiting rows inside the existing read-only
repeatable-read snapshot. Map only scalars/settings into public list and detail
projections; never select waitlist team joins into public data. Load list counts
for all visible tournaments with one grouped/batched query, require availability
on every list DTO, and avoid per-card database calls.

- [ ] **Step 4: Render public and applicant state**

Show capacity, deadline, and queue count on public/detail registration views.
The signed-in registration page may query captain teams and show only their own
queue positions and withdrawal controls.

Presentation eligibility must close at the displayed deadline (including exact
equality) while the locked database-time service remains final authority. Add a
behavioral database privacy verifier with own/other-user, other-tournament,
non-waiting, and non-captain rows plus a tampered withdrawal that makes no state
change and triggers no success invalidation.

App Router page files must export only framework-designated route symbols. Keep
testable loaders/components in normal server modules and use a two-tournament
regression to prove one aggregate availability call receives the complete ID
batch.

- [ ] **Step 5: Verify GREEN and commit**

```bash
node --import tsx --test src/lib/tournaments/public-projection.test.ts \
  src/lib/tournaments/public-ui.test.ts \
  src/lib/tournaments/public-view-safety.test.ts
npm run typecheck
npx eslint --quiet src/lib/tournaments/public-*.ts \
  'src/app/explore/tournaments/[slug]/page.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/register/page.tsx'
git add src/lib/tournaments/public-view.ts \
  src/lib/tournaments/public-view-rows.ts \
  src/lib/tournaments/public-projection.ts \
  src/lib/tournaments/public-projection-builders.ts \
  src/lib/tournaments/public-list-projection.ts \
  src/lib/tournaments/public-projection.test.ts \
  src/lib/tournaments/public-ui.test.ts \
  'src/app/explore/tournaments/[slug]/page.tsx' \
  'src/app/(dashboard)/tournaments/[slug]/register/page.tsx'
git commit -m "feat: show registration availability"
```

### Task 7: Completion Audit and Review

**Files:**
- Modify only waitlist paths required by verified review findings.

- [ ] **Step 1: Run complete verification**

```bash
npm test
npm run typecheck
npm run lint:backend
git diff --check
npm run db:verify
npm run build
```

All commands must pass. If Docker or network access is unavailable, record the
gate as blocked and rerun it in an unrestricted environment before production.

- [ ] **Step 2: Audit every approved requirement**

Confirm from authoritative source and test evidence:

- Capacity/deadline are editable and public.
- Database time rejects post-deadline self-registration.
- Last-slot concurrency produces one registration and one waiting row.
- FIFO promotion selects only the oldest eligible row.
- Promotion is organizer-only, manual, idempotent, and post-deadline capable.
- Withdrawal/removal never auto-promotes.
- Waitlisted teams have no payments or protected access.
- Promotion creates one correctly priced payment and audit event.
- Public output contains no waitlisted identities.

- [ ] **Step 3: Request independent code and security review**

Review authorization, parent scoping, lock ordering, idempotency, database time,
cross-table duplicate protection, payment atomicity, RLS, public privacy, and
migration safety. Fix every Critical or Important finding and rerun affected
tests.

- [ ] **Step 4: Verify the final narrow diff**

```bash
git status --short
git diff --check
git diff --name-only
```

Confirm unrelated dirty files remain unchanged and temporary files are absent.
