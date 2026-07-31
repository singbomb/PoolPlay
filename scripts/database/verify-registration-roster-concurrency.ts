import assert from "node:assert/strict";
import postgres from "postgres";
import {
  placementTeamIds,
  seedPlacementTeams,
  verifyRegistrationPlacement,
} from "./verify-registration-placement";
import {
  verifyWaitlistPromotion,
  waitlistCaptainId,
  waitlistHostOfficerId,
  waitlistReplayTournamentId,
} from "./verify-waitlist-promotion";
const databaseUrl = process.env.POOLPLAY_BOOTSTRAP_DATABASE_URL;
if (!databaseUrl?.startsWith("postgresql://postgres@127.0.0.1:")) {
  throw new Error(
    "POOLPLAY_BOOTSTRAP_DATABASE_URL must target the disposable local database"
  );
}
process.env.DATABASE_URL = databaseUrl;

const sql = postgres(databaseUrl, {
  max: 4,
  prepare: false,
  idle_timeout: 1,
});

const actorId = "f0000000-0000-4000-8000-000000000001";
const schoolId = "f0000000-0000-4000-8000-000000000010";
const teamId = "f0000000-0000-4000-8000-000000000020";
const tournamentId = "f0000000-0000-4000-8000-000000000030";
const divisionIds = [
  "f0000000-0000-4000-8000-000000000040",
  "f0000000-0000-4000-8000-000000000041",
];
const originalOperationId = "f0000000-0000-4000-8000-000000000050";
const replacementOperationId = "f0000000-0000-4000-8000-000000000051";
const eligibilityOperationId = "f0000000-0000-4000-8000-000000000059";
const promotionEligibilityOperationId =
  "f0000000-0000-4000-8000-000000000063";
const deletionEligibilityOperationId = "f0000000-0000-4000-8000-000000000064";

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function registrationEffectCount(): Promise<number> {
  const [row] = await sql<{ count: number }[]>`
    SELECT (
      (SELECT count(*) FROM public.registrations WHERE tournament_id = ${tournamentId}) +
      (SELECT count(*) FROM public.registration_payments WHERE tournament_id = ${tournamentId}) +
      (SELECT count(*) FROM public.registration_status_events WHERE tournament_id = ${tournamentId}) +
      (SELECT count(*) FROM public.tournament_waitlist_entries WHERE tournament_id = ${tournamentId})
    )::int AS count
  `;
  return row.count;
}

async function verifyPlacementWaitsForSchoolRejection(): Promise<void> {
  const { registerTeamsAtomically } = await import(
    "../../src/lib/tournaments/registrations"
  );
  const updateStarted = deferred();
  const allowCommit = deferred();
  const rejection = sql.begin(async (adminTx) => {
    await adminTx`UPDATE public.schools SET verification_status = 'rejected'
      WHERE id = ${schoolId}`;
    updateStarted.resolve();
    await allowCommit.promise;
  });
  await updateStarted.promise;
  let settled = false;
  const placement = registerTeamsAtomically({
    tournamentId,
    teamIds: [placementTeamIds[0]],
    actor: { id: actorId, role: "captain" },
    operationId: eligibilityOperationId,
  }).then(
    () => ({ status: "fulfilled" as const }),
    (error: unknown) => ({ status: "rejected" as const, error })
  ).finally(() => { settled = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(settled, false, "placement must wait for school eligibility");
  } finally {
    allowCommit.resolve();
  }
  await rejection;
  const outcome = await placement;
  assert.equal(outcome.status, "rejected");
  if (outcome.status === "rejected") {
    assert.match(String(outcome.error), /verified|approved/i);
  }
  assert.equal(await registrationEffectCount(), 0);
  await sql`UPDATE public.schools SET verification_status = 'verified'
    WHERE id = ${schoolId}`;
}

async function verifyPromotionWaitsForSchoolDetachment(): Promise<void> {
  const { promoteNextWaitlistedTeamAtomically } = await import(
    "../../src/lib/tournaments/waitlist-operations"
  );
  await sql`
    INSERT INTO public.tournament_waitlist_entries (
      tournament_id, team_id, requested_by_user_id, request_operation_id
    ) VALUES (${tournamentId}, ${placementTeamIds[1]}, ${waitlistCaptainId},
      gen_random_uuid())
  `;
  await sql`UPDATE public.teams SET verification_status = 'pending'
    WHERE id = ${placementTeamIds[1]}`;
  const updateStarted = deferred();
  const allowCommit = deferred();
  const detachment = sql.begin(async (adminTx) => {
    await adminTx`UPDATE public.teams SET school_id = NULL
      WHERE id = ${placementTeamIds[1]}`;
    updateStarted.resolve();
    await allowCommit.promise;
  });
  await updateStarted.promise;
  let settled = false;
  const promotion = promoteNextWaitlistedTeamAtomically({
    tournamentId, actorUserId: actorId,
    operationId: promotionEligibilityOperationId,
  }).then(() => true, () => false).finally(() => { settled = true; });
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(settled, false, "promotion must wait for team detachment");
  } finally {
    allowCommit.resolve();
  }
  await detachment;
  assert.equal(await promotion, false);
  assert.equal(await registrationEffectCount(), 1,
    "only the unresolved waiting row may remain");
}

function assertEligibilityRejection(outcome:
  | { status: "fulfilled" }
  | { status: "rejected"; error: unknown }
): void {
  assert.equal(outcome.status, "rejected");
  if (outcome.status !== "rejected") return;
  assert.notEqual((outcome.error as { code?: string })?.code, "40P01",
    "placement must not be accepted as a deadlock victim");
  assert.match(String(outcome.error), /verified|approved/i);
}

async function verifySchoolDeletionWaitsBehindPlacement(): Promise<void> {
  const { registerTeamsAtomically } = await import(
    "../../src/lib/tournaments/registrations"
  );
  const { deleteSchoolWithEligibilityLocks } = await import(
    "../../src/lib/schools/school-deletion"
  );
  const updateStarted = deferred();
  const allowCommit = deferred();
  const rejection = sql.begin(async (adminTx) => {
    await adminTx`UPDATE public.schools SET verification_status = 'rejected'
      WHERE id = ${schoolId}`;
    updateStarted.resolve();
    await allowCommit.promise;
  });
  await updateStarted.promise;
  let placementSettled = false;
  let deletionSettled = false;
  let gateError: unknown;
  const placement = registerTeamsAtomically({
    tournamentId, teamIds: [placementTeamIds[0]],
    actor: { id: actorId, role: "captain" },
    operationId: deletionEligibilityOperationId,
  }).then(
    () => ({ status: "fulfilled" as const }),
    (error: unknown) => ({ status: "rejected" as const, error })
  ).finally(() => { placementSettled = true; });
  let deletion: Promise<boolean> | undefined;
  try {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(placementSettled, false, "placement must wait for school");
    deletion = deleteSchoolWithEligibilityLocks({
      schoolId,
      authorize: async () => null,
      afterCommit: async () => {},
    }).then((result) => result.ok, () => false)
      .finally(() => { deletionSettled = true; });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(deletionSettled, false, "school deletion must wait for team");
  } catch (error) {
    gateError = error;
  } finally {
    allowCommit.resolve();
  }
  await rejection;
  assertEligibilityRejection(await placement);
  if (deletion) assert.equal(await deletion, true);
  if (gateError) throw gateError;
}
async function cleanup(): Promise<void> {
  await sql`DELETE FROM public.tournaments
    WHERE id IN (${tournamentId}, ${waitlistReplayTournamentId})`;
  await sql`DELETE FROM public.teams WHERE school_id = ${schoolId}`;
  await sql`DELETE FROM public.schools WHERE id = ${schoolId}`;
  await sql`DELETE FROM public.users
    WHERE id IN (${actorId}, ${waitlistCaptainId}, ${waitlistHostOfficerId})`;
}

async function seedActorAndSchool(): Promise<void> {
  await sql`
    INSERT INTO public.users (id, auth_id, email, full_name, role)
    VALUES (
      ${actorId}, 'f0000000-0000-4000-8000-000000000002',
      'roster-concurrency@example.test', 'Roster Concurrency', 'captain'
    )
  `;
  await sql`
    INSERT INTO public.schools (
      id, name, slug, university, gender, region,
      verification_status, verified_at
    )
    VALUES (
      ${schoolId}, 'Roster Concurrency School', 'roster-concurrency-school',
      'Roster University', 'mens', 'north', 'verified', now()
    )
  `;
}

async function seedTeams(): Promise<void> {
  await sql`
    INSERT INTO public.teams (
      id, name, slug, university, school_id, gender, region,
      verification_status, verified_at
    )
    VALUES (
      ${teamId}, 'Roster Concurrency Team', 'roster-concurrency-team',
      'Roster University', ${schoolId}, 'mens', 'north', 'verified', now()
    )
  `;
  await seedPlacementTeams(sql, schoolId);
}

async function seedTournament(): Promise<void> {
  await sql`
    INSERT INTO public.tournaments (
      id, organizer_id, host_school_id, gender, region, name, slug,
      date, location, status, payment_enabled,
      payment_first_team_fee_cents, payment_additional_team_fee_cents
    )
    VALUES (
      ${tournamentId}, ${actorId}, ${schoolId}, 'mens', 'north',
      'Roster Concurrency', 'roster-concurrency', '2027-07-27',
      'Test Gym', 'registration_open', true, 10000, 7500
    )
  `;
  await sql`
    INSERT INTO public.divisions (id, tournament_id, name)
    VALUES
      (${divisionIds[0]}, ${tournamentId}, 'Division A'),
      (${divisionIds[1]}, ${tournamentId}, 'Division B')
  `;
}

async function seed(): Promise<void> {
  await seedActorAndSchool();
  await seedTeams();
  await seedTournament();
}

async function createAssignedRegistration(operationId: string): Promise<string> {
  const { registerTeamsAtomically } = await import(
    "../../src/lib/tournaments/registrations"
  );
  const { assignRegistrationsToDivisionAtomically } = await import(
    "../../src/lib/tournaments/registration-roster-mutations"
  );
  await registerTeamsAtomically({
    tournamentId,
    teamIds: [teamId],
    actor: { id: actorId, role: "captain" },
    operationId,
  });
  const [registration] = await sql<{ id: string }[]>`
    SELECT id
    FROM public.registrations
    WHERE tournament_id = ${tournamentId}
      AND team_id = ${teamId}
  `;
  await assignRegistrationsToDivisionAtomically({
    tournamentId,
    registrationIds: [registration.id],
    divisionId: divisionIds[0],
    actorUserId: actorId,
  });
  return registration.id;
}

async function verifyDisabledActorCannotWithdraw(): Promise<void> {
  const { withdrawRegistrationAtomically } = await import(
    "../../src/lib/tournaments/registration-roster-mutations"
  );
  const { OperationValidationError } = await import(
    "../../src/lib/tournaments/competition-operation-rules"
  );
  await sql`
    UPDATE public.users
    SET disabled_at = now()
    WHERE id = ${actorId}
  `;
  await assert.rejects(
    () =>
      withdrawRegistrationAtomically({
        tournamentId,
        teamId,
        actorUserId: actorId,
      }),
    OperationValidationError,
    "a disabled organizer must not withdraw a registration after waiting for the tournament lock"
  );
  await sql`
    UPDATE public.users
    SET disabled_at = NULL
    WHERE id = ${actorId}
  `;
}

async function assertWithdrawnReplay(): Promise<void> {
  const { registerTeamsAtomically } = await import(
    "../../src/lib/tournaments/registrations"
  );
  const { withdrawRegistrationAtomically } = await import(
    "../../src/lib/tournaments/registration-roster-mutations"
  );
  await withdrawRegistrationAtomically({
    tournamentId,
    teamId,
    actorUserId: actorId,
  });

  const replay = await registerTeamsAtomically({
    tournamentId,
    teamIds: [teamId],
    actor: { id: actorId, role: "captain" },
    operationId: originalOperationId,
  });
  assert.deepEqual(replay, {
    acceptedCount: 1,
    waitlistedCount: 0,
    replayed: true,
  });
  const [afterReplay] = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM public.registrations
    WHERE tournament_id = ${tournamentId}
      AND team_id = ${teamId}
  `;
  assert.equal(
    afterReplay.count,
    0,
    "a delayed retry must not recreate a withdrawn registration"
  );
  const [durableEvent] = await sql<{ registration_id: string | null }[]>`
    SELECT registration_id
    FROM public.registration_status_events
    WHERE tournament_id = ${tournamentId}
      AND team_id = ${teamId}
      AND operation_id = ${originalOperationId}
  `;
  assert.equal(durableEvent.registration_id, null);
}

async function prepareReplacementRegistration(): Promise<string> {
  const registrationId = await createAssignedRegistration(
    replacementOperationId
  );
  await sql`
    UPDATE public.registration_payments
    SET
      status = 'unpaid',
      waived_by_user_id = NULL,
      waived_at = NULL,
      updated_at = now()
    WHERE registration_id = ${registrationId}
  `;
  return registrationId;
}

async function assertRosterCleanup(): Promise<void> {
  const [finalState] = await sql<{
    registration_count: number;
    pool_team_count: number;
  }[]>`
    SELECT
      (
        SELECT count(*)::int
        FROM public.registrations
        WHERE tournament_id = ${tournamentId}
          AND team_id = ${teamId}
      ) AS registration_count,
      (
        SELECT count(*)::int
        FROM public.pool_teams pool_team
        JOIN public.pools pool ON pool.id = pool_team.pool_id
        JOIN public.divisions division ON division.id = pool.division_id
        WHERE division.tournament_id = ${tournamentId}
          AND pool_team.team_id = ${teamId}
      ) AS pool_team_count
  `;
  assert.deepEqual(finalState, {
    registration_count: 0,
    pool_team_count: 0,
  });
}

async function verifyRosterRace(registrationId: string): Promise<void> {
  const {
    assignRegistrationsToDivisionAtomically,
    removeRegistrationsAtomically,
  } = await import(
    "../../src/lib/tournaments/registration-roster-mutations"
  );
  const { transitionRegistrationPayment } = await import(
    "../../src/lib/tournaments/payment-transitions"
  );
  const race = await Promise.allSettled([
    assignRegistrationsToDivisionAtomically({
      tournamentId,
      registrationIds: [registrationId],
      divisionId: divisionIds[1],
      actorUserId: actorId,
    }),
    removeRegistrationsAtomically({
      tournamentId,
      registrationIds: [registrationId],
      actorUserId: actorId,
    }),
    transitionRegistrationPayment({
      kind: "confirm",
      registrationId,
      actorUserId: actorId,
      operationId: "f0000000-0000-4000-8000-000000000052",
    }),
  ]);
  assert.ok(
    race.some((result) => result.status === "fulfilled"),
    "at least one serialized roster operation must complete"
  );
  await assertRosterCleanup();
}

async function verifyDurableReplayAndPoolCleanup(): Promise<void> {
  await createAssignedRegistration(originalOperationId);
  await verifyDisabledActorCannotWithdraw();
  await assertWithdrawnReplay();
  await verifyRosterRace(await prepareReplacementRegistration());
}
async function main(): Promise<void> {
  await cleanup();
  try {
    await seed();
    await verifyPlacementWaitsForSchoolRejection();
    await verifyRegistrationPlacement(sql, { actorId, tournamentId });
    await verifyWaitlistPromotion(sql, { actorId, schoolId, tournamentId });
    await verifyPromotionWaitsForSchoolDetachment();
    await verifyDurableReplayAndPoolCleanup();
    await verifySchoolDeletionWaitsBehindPlacement();
    console.log(
      "Verified atomic registration placement, durable replay, and roster/pool cleanup."
    );
  } finally {
    await cleanup();
    const { db } = await import("../../src/lib/db");
    await db.$client.end();
    await sql.end();
  }
}

void main();
