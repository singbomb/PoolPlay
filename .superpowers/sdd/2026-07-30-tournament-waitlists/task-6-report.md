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

## Fix Round 1: Production List, Deadline, and Applicant Boundary

### Review Findings and TDD RED

The follow-up review identified three gaps: Explore did not load registration
availability in production, presentation remained open at or after the exact
deadline, and applicant reads/actions were embedded in the page without a
database-backed privacy regression.

The new focused regressions initially produced 18 tests with 14 passing and
four intended failures. They required a production Explore loader, strict
deadline presentation and refresh behavior, post-deadline withdrawal
visibility, and a shared applicant query/action boundary.

### Minimal Fix and GREEN

- Explore now selects capacity/deadline with its public tournament rows and
  loads registration and waiting counts in one grouped aggregate query for all
  tournament IDs. The aggregate selects no team, user, requester, resolver,
  operation, or queue-position identity.
- Public lifecycle and the signed-in registration page use the same strict
  `now < deadline` rule. Equality is closed. A boundary-aware refresh interval
  accounts for the existing ten-percent client jitter so presentation refreshes
  no later than the deadline.
- Applicant reads and withdrawal orchestration now live in
  `applicant-waitlist.ts`. Reads require the exact tournament, `waiting` status,
  current user, and `captain` membership. Public invalidation runs only after
  the atomic withdrawal succeeds.
- The closed registration view retains the current applicant's withdrawal
  control after the deadline while the tournament remains in the
  `registration_open` stage. The database lock remains final mutation authority.

The focused projection/UI command then passed 18/18.

### Database Privacy Verification

The disposable verifier seeds an own captain, another user's captain, another
tournament, a terminal row, and an own non-captain row. Only the own captain's
waiting row in the requested tournament is returned. A tampered withdrawal of
the other user's team rejects with the waitlist status/resolution snapshot and
audit count unchanged and with zero success invalidations. A valid own
withdrawal invokes success exactly once.

Using the existing cached external PGlite/Drizzle runtime without adding a
project dependency, a fresh embedded PostgreSQL database replayed all 46 sorted
migrations, passed `verify-catalog.sql`, matched all 13 exact expected catalog
fingerprints, and ran the production applicant verifier:

```text
PGLITE_TASK6_PASS migrations=46 catalog=13
```

The Docker-backed bootstrap invokes the same applicant verifier. It remains
blocked before bootstrap because the Docker engine is unavailable:

```text
The Docker engine is not running. Start Docker or run: colima start
```

### Fix Round 1 Verification

- Focused public projection/UI regressions: 18 passed, 0 failed.
- `npm run typecheck`: passed.
- Scoped ESLint across all fix-round source, test, and verifier files: passed.
- `npm run lint:backend`: passed.
- `npm test`: 324 tests across 66 suites passed, 0 failed.
- Public availability identity and DTO scans: passed with no private waitlist
  fields in the Explore aggregate or availability projections.
- File length scan: every scoped file is at most 500 lines.
- TypeScript AST scan: every function in the seven changed production/verifier
  files is at most 50 lines.
- Scoped shadow-repository `git diff --check`: passed.

### Remaining Verification Boundary

PGlite validates migration replay, catalog shape, transaction rollback,
applicant filtering, mutation authorization, audit isolation, and success-only
invalidation. It does not replace the real PostgreSQL 17 Docker bootstrap;
that committed gate should be rerun when Docker or Colima is available.

## Fix Round 2: App Router Export Safety

### TDD RED

The production Explore loader was exported from `app/explore/page.tsx`, and the
register page re-exported the applicant component solely for tests. App Router
page modules permit only framework route exports.

The new route-contract regression failed with the exact unexpected Explore
export:

```text
actual: [ 'default', 'dynamic', 'loadPublicTournamentList', 'metadata' ]
expected: [ 'default', 'dynamic', 'metadata' ]
```

The strengthened list regression also failed because the required normal
module did not yet exist:

```text
ERR_MODULE_NOT_FOUND: Cannot find module 'public-list-loader'
```

The combined RED run had 19 tests, 17 passing and two intended failures.

### Minimal Fix and GREEN

The query, production dependencies, batching orchestration, default aggregate
handling, and public projection handoff moved unchanged into
`public-list-loader.ts`. The Explore page imports the loader and now exports
only `metadata`, `dynamic`, and its default component. The register page now
exports only `generateMetadata` and its default component; the applicant UI
test imports the component's actual module.

The batching fixture now contains two visible tournaments and proves:

- the availability dependency is called exactly once;
- both tournament IDs are passed together in that one call;
- both public DTOs contain required availability;
- a missing aggregate row becomes zero registered and zero waiting; and
- injected waitlist team, university, and requester identities are stripped.

The focused projection/UI command passed 19/19 after extraction. The focused
projection/UI/safety command passed 21/21.

### Production Build and Type Generation

`npx next typegen` generated route types successfully, and the subsequent
`npm run typecheck` passed. The direct route-module regression independently
confirmed the exact allowed export sets for both changed page files.

`npm run build` was attempted before and after the fix. Both attempts stopped
during `Creating an optimized production build` because this environment could
not fetch the configured Google Fonts:

```text
Failed to fetch `Outfit` from Google Fonts.
Failed to fetch `Plus Jakarta Sans` from Google Fonts.
```

Turbopack did not advance beyond asset compilation, so this report does not
claim a successful production build.

### Fix Round 2 Verification

- Focused projection/UI regressions: 19 passed, 0 failed.
- Focused projection/UI/read-safety regressions: 21 passed, 0 failed.
- `npm test`: 325 tests across 66 suites passed, 0 failed.
- `npx next typegen`: passed.
- `npm run typecheck`: passed after route type generation.
- Scoped ESLint for the loader, pages, panel, and tests: passed.
- `npm run lint:backend`: passed.
- Public loader identity and availability DTO scans: passed.
- Every fix-round file remains below 500 lines; every changed production
  function remains at most 50 lines.
- Shadow-repository `git diff --check`: passed.

The applicant query/action module, database verifier, deadline behavior, and
public aggregate query semantics were not changed in this round. The prior
46-migration PGlite applicant/privacy result therefore remains applicable and
was not rerun. No blocking concern remains beyond the font-network production
build boundary described above.
