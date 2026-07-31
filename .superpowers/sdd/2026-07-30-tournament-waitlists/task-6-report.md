# Task 6 Report: Public Availability and Applicant Privacy

## Scope

Implemented aggregate registration availability for public tournament detail
data and the signed-in registration page. Added captain-scoped applicant queue
rows and withdrawal controls through the Task 4 atomic waitlist service.

The coordinator authorized the additional presentation files:

- `src/components/public-tournament-detail.tsx`, because it owns the public
  detail hero and shell; and
- `src/app/(dashboard)/tournaments/[slug]/register/registration-availability-panel.tsx`,
  because extracting the new applicant UI was necessary to keep files below
  500 lines and functions below 50 lines.

No schema, migration, registration service, cache helper, or organizer control
was changed.

## Implementation

- The published tournament row now selects only capacity and deadline settings.
- Active registration and `waiting` waitlist counts are loaded inside the
  existing read-only, repeatable-read public snapshot.
- Public detail and list projection builders copy exactly four availability
  scalars: capacity, deadline ISO/null, registered count, and waiting count.
- The public detail renders finite or unlimited capacity, the UTC deadline,
  registered count, and aggregate queue count.
- When a queue exists, the UI says that new requests join the existing queue;
  it does not infer that a capacity gap is an immediately available slot.
- The registration page reloads current captain memberships and selects only
  those teams' own `waiting` rows and queue positions.
- Waiting teams are removed from the selectable registration candidates.
- Applicant withdrawal uses `withdrawWaitlistEntryAtomically`, which reloads
  the current account and captain relationship under the tournament lock.
- Successful withdrawal invalidates the Task 5 public detail/listing tags and
  revalidates the tournament and registration routes. Known domain errors are
  shown safely; unknown errors receive a generic message.

## TDD Evidence

### Aggregate projection and public UI RED

Command:

```text
node --import tsx --test src/lib/tournaments/public-projection.test.ts src/lib/tournaments/public-ui.test.ts
```

Result: 13 tests, 9 passed, 4 failed as intended.

The four failures were missing detail availability, missing list availability,
missing finite-capacity/deadline/queue rendering, and missing unlimited-capacity
rendering. Existing projection and UI assertions remained green.

### Aggregate projection and public UI GREEN

The same command passed 13/13 after the minimal projection, aggregate query,
and public detail rendering changes.

### Applicant UI RED

Command:

```text
node --import tsx --test src/lib/tournaments/public-ui.test.ts
```

Result: 8 tests, 7 passed, 1 failed as intended because the applicant-only
queue component did not exist.

### Applicant UI GREEN

The same command passed 8/8 after adding the captain-scoped queue panel and
withdrawal control.

## Final Verification

- Focused projection/UI/safety command: 16 tests passed, 0 failed.
- `npm run typecheck`: passed.
- Scoped ESLint for public modules, public detail, registration page, and the
  extracted panel: passed.
- `npm run lint:backend`: passed.
- `npm test`: 320 tests across 66 suites passed, 0 failed.
- Public query scan for waitlist team, requester, resolver, audit, and queue
  identity columns: `PUBLIC_WAITLIST_IDENTITY_SCAN_PASS`.
- Public DTO scan for waitlist entry IDs, requester/resolver/audit fields, and
  queue positions: `PUBLIC_DTO_PRIVATE_FIELD_SCAN_PASS`.
- Applicant source scan confirmed current user, captain role, tournament, and
  `waiting` status predicates plus Task 4 service and Task 5 invalidation calls.
- TypeScript AST and file-length scan: `LENGTH_SCAN_PASS`; every scoped file is
  at most 500 lines and every function is at most 50 lines.
- Shadow-repository `git diff --check`: passed.

## Privacy Review

The public waitlist query uses only `count(id)`, `tournament_id`, and `status`.
It does not join teams, team memberships, schools, or users. Projection tests
inject a waiting team name, university, team ID, and requester ID into an
untrusted source and prove none survives either public projection.

Applicant identity data is kept outside public projection types. The signed-in
page receives only rows joined through the current user's live `captain`
membership. The withdrawal service repeats authorization under lock, so a
stale or tampered form cannot withdraw another team's row.

## Self-Review

- Public cache keys, revalidation windows, and per-slug tags are unchanged.
- Public availability counts are taken from the same repeatable-read snapshot
  as the rest of the detail DTO.
- All current registration statuses are active statuses; withdrawn
  registrations are deleted by the existing roster mutation service, so
  counting current registration rows is the active count.
- No public serialized availability shape includes entry IDs, team identities,
  school identities, requester identity, or audit metadata.
- Queue wording preserves Task 3 precedence and makes no immediate-slot claim.
- No direct client database mutation was added.

No blocking concern remains.
