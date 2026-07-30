import assert from "node:assert/strict";
import postgres from "postgres";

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
const placementTeamIds = [
  "f0000000-0000-4000-8000-000000000021",
  "f0000000-0000-4000-8000-000000000022",
  "f0000000-0000-4000-8000-000000000023",
  "f0000000-0000-4000-8000-000000000024",
  "f0000000-0000-4000-8000-000000000025",
] as const;
const tournamentId = "f0000000-0000-4000-8000-000000000030";
const divisionIds = [
  "f0000000-0000-4000-8000-000000000040",
  "f0000000-0000-4000-8000-000000000041",
];
const originalOperationId = "f0000000-0000-4000-8000-000000000050";
const replacementOperationId = "f0000000-0000-4000-8000-000000000051";
const placementOperationId = "f0000000-0000-4000-8000-000000000053";
const deadlineOperationId = "f0000000-0000-4000-8000-000000000054";
const waitlistResubmitOperationId = "f0000000-0000-4000-8000-000000000057";
const raceOperationIds = [
  "f0000000-0000-4000-8000-000000000055", "f0000000-0000-4000-8000-000000000056",
] as const;

async function cleanup(): Promise<void> {
  await sql`DELETE FROM public.tournaments WHERE id = ${tournamentId}`;
  await sql`DELETE FROM public.teams WHERE school_id = ${schoolId}`;
  await sql`DELETE FROM public.schools WHERE id = ${schoolId}`;
  await sql`DELETE FROM public.users WHERE id = ${actorId}`;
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
    SELECT
      fixture.id::uuid, fixture.name, fixture.slug, 'Roster University',
      ${schoolId}, 'mens', 'north', 'verified', now()
    FROM (
      VALUES
        (${placementTeamIds[0]}, 'Placement Team A', 'placement-team-a'),
        (${placementTeamIds[1]}, 'Placement Team B', 'placement-team-b'),
        (${placementTeamIds[2]}, 'Placement Team C', 'placement-team-c'),
        (${placementTeamIds[3]}, 'Placement Team D', 'placement-team-d'),
        (${placementTeamIds[4]}, 'Placement Team E', 'placement-team-e'),
        (${teamId}, 'Roster Concurrency Team', 'roster-concurrency-team')
    ) AS fixture(id, name, slug)
  `;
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

type RegisterTeams = typeof import("../../src/lib/tournaments/registrations")["registerTeamsAtomically"];

async function resetPlacementState(input: {
  capacity: number | null;
  deadlineSql?: "now";
}): Promise<void> {
  await sql`DELETE FROM public.tournament_waitlist_entries WHERE tournament_id = ${tournamentId}`;
  await sql`DELETE FROM public.registration_status_events WHERE tournament_id = ${tournamentId}`;
  await sql`DELETE FROM public.registrations WHERE tournament_id = ${tournamentId}`;
  await sql`
    UPDATE public.tournaments
    SET
      registration_capacity = ${input.capacity},
      registration_deadline = ${input.deadlineSql === "now" ? sql`clock_timestamp()` : null}
    WHERE id = ${tournamentId}
  `;
}

async function placementCounts(): Promise<{
  registrations: number;
  waiting: number;
  payments: number;
}> {
  const [counts] = await sql<{
    registrations: number;
    waiting: number;
    payments: number;
  }[]>`
    SELECT
      (SELECT count(*)::int FROM public.registrations
        WHERE tournament_id = ${tournamentId}) AS registrations,
      (SELECT count(*)::int FROM public.tournament_waitlist_entries
        WHERE tournament_id = ${tournamentId} AND status = 'waiting') AS waiting,
      (SELECT count(*)::int FROM public.registration_payments
        WHERE tournament_id = ${tournamentId}) AS payments
  `;
  return counts;
}

async function assertMixedPlacementRows(): Promise<void> {
  const accepted = await sql<{ team_id: string }[]>`
    SELECT team_id FROM public.registrations
    WHERE tournament_id = ${tournamentId}
  `;
  const waiting = await sql<{ team_id: string }[]>`
    SELECT team_id FROM public.tournament_waitlist_entries
    WHERE tournament_id = ${tournamentId} AND status = 'waiting'
    ORDER BY queue_position
  `;
  const events = await sql<{ team_id: string }[]>`
    SELECT team_id FROM public.registration_status_events
    WHERE tournament_id = ${tournamentId}
      AND operation_id = ${placementOperationId}
  `;
  assert.deepEqual(accepted.map((row) => row.team_id), [placementTeamIds[0]]);
  assert.deepEqual(waiting.map((row) => row.team_id), [placementTeamIds[1]]);
  assert.deepEqual(events.map((row) => row.team_id), [placementTeamIds[0]]);
}

async function assertWaitlistedTeamCannotRegister(
  registerTeamsAtomically: RegisterTeams
): Promise<void> {
  const { OperationConflictError } = await import("../../src/lib/tournaments/competition-operation-rules");
  await sql`DELETE FROM public.registrations WHERE team_id = ${placementTeamIds[0]}`;
  await assert.rejects(
    () =>
      registerTeamsAtomically({
        tournamentId,
        teamIds: [placementTeamIds[1]],
        actor: { id: actorId, role: "captain" },
        operationId: waitlistResubmitOperationId,
      }),
    OperationConflictError,
    "a waiting team must enter only through organizer-controlled promotion"
  );
  assert.deepEqual(await placementCounts(), {
    registrations: 0,
    waiting: 1,
    payments: 0,
  });
}

async function verifyMixedPlacementAndReplay(
  registerTeamsAtomically: RegisterTeams
): Promise<void> {
  const { OperationConflictError } = await import(
    "../../src/lib/tournaments/competition-operation-rules"
  );
  await resetPlacementState({ capacity: 1 });
  const input = {
    tournamentId,
    teamIds: [placementTeamIds[0], placementTeamIds[1]],
    actor: { id: actorId, role: "captain" },
    operationId: placementOperationId,
  };
  assert.deepEqual(await registerTeamsAtomically(input), {
    acceptedCount: 1,
    waitlistedCount: 1,
    replayed: false,
  });
  assert.deepEqual(await placementCounts(), {
    registrations: 1,
    waiting: 1,
    payments: 1,
  });
  await assertMixedPlacementRows();
  const waitingPayments = await sql`
    SELECT payment.id FROM public.registration_payments payment
    WHERE payment.team_id = ${placementTeamIds[1]}
  `;
  assert.equal(waitingPayments.length, 0);
  assert.deepEqual(await registerTeamsAtomically(input), {
    acceptedCount: 1,
    waitlistedCount: 1,
    replayed: true,
  });
  await assert.rejects(
    () =>
      registerTeamsAtomically({
        ...input,
        teamIds: [...input.teamIds].reverse(),
      }),
    OperationConflictError,
    "a replay must preserve the accepted and waitlisted partitions"
  );
  assert.deepEqual(await placementCounts(), {
    registrations: 1,
    waiting: 1,
    payments: 1,
  });
  await assertWaitlistedTeamCannotRegister(registerTeamsAtomically);
}

async function verifyDatabaseDeadline(
  registerTeamsAtomically: RegisterTeams,
  OperationValidationError: new (...args: never[]) => Error
): Promise<void> {
  await resetPlacementState({ capacity: 1, deadlineSql: "now" });
  await assert.rejects(
    () =>
      registerTeamsAtomically({
        tournamentId,
        teamIds: [placementTeamIds[2]],
        actor: { id: actorId, role: "captain" },
        operationId: deadlineOperationId,
      }),
    (error: unknown) =>
      error instanceof OperationValidationError &&
      error.message === "The registration deadline has passed."
  );
  assert.deepEqual(await placementCounts(), {
    registrations: 0,
    waiting: 0,
    payments: 0,
  });
}

async function verifyLastSlotRace(
  registerTeamsAtomically: RegisterTeams
): Promise<void> {
  await resetPlacementState({ capacity: 1 });
  const results = await Promise.all(
    placementTeamIds.slice(3).map((raceTeamId, index) =>
      registerTeamsAtomically({
        tournamentId,
        teamIds: [raceTeamId],
        actor: { id: actorId, role: "captain" },
        operationId: raceOperationIds[index]!,
      })
    )
  );
  assert.deepEqual(
    results
      .map(({ acceptedCount, waitlistedCount }) => [
        acceptedCount,
        waitlistedCount,
      ])
      .sort(),
    [[0, 1], [1, 0]]
  );
  assert.deepEqual(await placementCounts(), {
    registrations: 1,
    waiting: 1,
    payments: 1,
  });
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

async function verifyRegistrationPlacement(): Promise<void> {
  const { registerTeamsAtomically } = await import(
    "../../src/lib/tournaments/registrations"
  );
  const { OperationValidationError } = await import(
    "../../src/lib/tournaments/competition-operation-rules"
  );
  await verifyMixedPlacementAndReplay(registerTeamsAtomically);
  await verifyDatabaseDeadline(
    registerTeamsAtomically,
    OperationValidationError
  );
  await verifyLastSlotRace(registerTeamsAtomically);
  await resetPlacementState({ capacity: null });
}

async function main(): Promise<void> {
  await cleanup();
  try {
    await seed();
    await verifyRegistrationPlacement();
    await verifyDurableReplayAndPoolCleanup();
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
