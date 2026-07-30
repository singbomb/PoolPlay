import assert from "node:assert/strict";
import postgres from "postgres";

const databaseUrl = process.env.POOLPLAY_BOOTSTRAP_DATABASE_URL;
if (!databaseUrl?.startsWith("postgresql://postgres@127.0.0.1:")) {
  throw new Error(
    "POOLPLAY_BOOTSTRAP_DATABASE_URL must target the disposable local database"
  );
}

const sql = postgres(databaseUrl, {
  max: 1,
  prepare: false,
  idle_timeout: 1,
});

const actorId = "a7000000-0000-4000-8000-000000000001";
const schoolId = "a7000000-0000-4000-8000-000000000010";
const tournamentId = "a7000000-0000-4000-8000-000000000020";
const teamAId = "a7000000-0000-4000-8000-000000000101";
const teamBId = "a7000000-0000-4000-8000-000000000102";
const teamCId = "a7000000-0000-4000-8000-000000000103";
const registrationId = "a7000000-0000-4000-8000-000000000201";
const firstRequestOperationId = "a7000000-0000-4000-8000-000000000301";
const requeueRequestOperationId = "a7000000-0000-4000-8000-000000000302";
const promotionRequestOperationId = "a7000000-0000-4000-8000-000000000303";
const firstResolutionOperationId = "a7000000-0000-4000-8000-000000000401";
const requeueResolutionOperationId = "a7000000-0000-4000-8000-000000000402";
const promotionResolutionOperationId = "a7000000-0000-4000-8000-000000000403";
const duplicateResolutionOperationId = "a7000000-0000-4000-8000-000000000404";

type WaitlistEntryInput = {
  teamId: string;
  requestOperationId: string;
  status?: "waiting" | "promoted" | "withdrawn" | "removed";
  resolvedAt?: Date | null;
  resolvedByUserId?: string | null;
  resolutionOperationId?: string | null;
  registrationId?: string | null;
};

async function cleanup(): Promise<void> {
  await sql`DELETE FROM public.tournaments WHERE id = ${tournamentId}`;
  await sql`
    DELETE FROM public.teams
    WHERE id IN (${teamAId}, ${teamBId}, ${teamCId})
  `;
  await sql`DELETE FROM public.schools WHERE id = ${schoolId}`;
  await sql`DELETE FROM public.users WHERE id = ${actorId}`;
}

async function seed(): Promise<void> {
  await sql`
    INSERT INTO public.users (id, auth_id, email, full_name, role)
    VALUES (
      ${actorId},
      'a7000000-0000-4000-8000-000000000002',
      'waitlist-schema@example.test',
      'Waitlist Schema',
      'organizer'
    )
  `;
  await sql`
    INSERT INTO public.schools (
      id, name, slug, university, gender, region, verification_status, verified_at
    )
    VALUES (
      ${schoolId}, 'Waitlist School', 'waitlist-school', 'Waitlist University',
      'mens', 'north', 'verified', now()
    )
  `;
  await sql`
    INSERT INTO public.teams (
      id, name, slug, university, school_id, gender, region,
      verification_status, verified_at
    )
    VALUES
      (
        ${teamAId}, 'Waitlist Team A', 'waitlist-team-a',
        'Waitlist University', ${schoolId}, 'mens', 'north', 'verified', now()
      ),
      (
        ${teamBId}, 'Waitlist Team B', 'waitlist-team-b',
        'Waitlist University', ${schoolId}, 'mens', 'north', 'verified', now()
      ),
      (
        ${teamCId}, 'Waitlist Team C', 'waitlist-team-c',
        'Waitlist University', ${schoolId}, 'mens', 'north', 'verified', now()
      )
  `;
  await sql`
    INSERT INTO public.tournaments (
      id, organizer_id, host_school_id, gender, region, name, slug, date,
      location, status
    )
    VALUES (
      ${tournamentId}, ${actorId}, ${schoolId}, 'mens', 'north',
      'Waitlist Schema Tournament', 'waitlist-schema-tournament',
      '2027-07-30', 'Waitlist Gym', 'registration_open'
    )
  `;
  await sql`
    INSERT INTO public.registrations (id, tournament_id, team_id)
    VALUES (${registrationId}, ${tournamentId}, ${teamBId})
  `;
}

async function insertWaitlistEntry(input: WaitlistEntryInput): Promise<{
  id: string;
  queue_position: number;
}> {
  const [entry] = await sql<{ id: string; queue_position: number }[]>`
    INSERT INTO public.tournament_waitlist_entries (
      tournament_id,
      team_id,
      requested_by_user_id,
      request_operation_id,
      status,
      resolved_at,
      resolved_by_user_id,
      resolution_operation_id,
      registration_id
    )
    VALUES (
      ${tournamentId},
      ${input.teamId},
      ${actorId},
      ${input.requestOperationId},
      ${input.status ?? "waiting"},
      ${input.resolvedAt ?? null},
      ${input.resolvedByUserId ?? null},
      ${input.resolutionOperationId ?? null},
      ${input.registrationId ?? null}
    )
    RETURNING id, queue_position
  `;
  return entry;
}

async function verifyStateAndUniquenessRules(): Promise<void> {
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamAId,
        requestOperationId: firstRequestOperationId,
        resolvedByUserId: actorId,
      }),
    "waiting rows with resolver metadata must be rejected"
  );
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamAId,
        requestOperationId: firstRequestOperationId,
        status: "promoted",
      }),
    "promoted rows without resolution metadata must be rejected"
  );

  const firstEntry = await insertWaitlistEntry({
    teamId: teamAId,
    requestOperationId: firstRequestOperationId,
  });
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamAId,
        requestOperationId: requeueRequestOperationId,
      }),
    "only one waiting entry for a team may exist per tournament"
  );
  await sql`
    UPDATE public.tournament_waitlist_entries
    SET
      status = 'withdrawn',
      resolved_at = now(),
      resolved_by_user_id = ${actorId},
      resolution_operation_id = ${firstResolutionOperationId}
    WHERE id = ${firstEntry.id}
  `;
  const requeuedEntry = await insertWaitlistEntry({
    teamId: teamAId,
    requestOperationId: requeueRequestOperationId,
  });
  assert.ok(requeuedEntry.queue_position > firstEntry.queue_position);
  await sql`
    UPDATE public.tournament_waitlist_entries
    SET
      status = 'withdrawn',
      resolved_at = now(),
      resolved_by_user_id = ${actorId},
      resolution_operation_id = ${requeueResolutionOperationId}
    WHERE id = ${requeuedEntry.id}
  `;
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamAId,
        requestOperationId: requeueRequestOperationId,
      }),
    "request operation IDs must be unique for a tournament and team"
  );
}

async function verifyPromotionHistoryAndPrivileges(): Promise<void> {
  const promotedEntry = await insertWaitlistEntry({
    teamId: teamBId,
    requestOperationId: promotionRequestOperationId,
    status: "promoted",
    resolvedAt: new Date(),
    resolvedByUserId: actorId,
    resolutionOperationId: promotionResolutionOperationId,
    registrationId,
  });
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamCId,
        requestOperationId: "a7000000-0000-4000-8000-000000000304",
        status: "withdrawn",
        resolvedAt: new Date(),
        resolvedByUserId: actorId,
        resolutionOperationId: promotionResolutionOperationId,
      }),
    "resolution operation IDs must be unique within a tournament"
  );
  await assert.rejects(
    () =>
      insertWaitlistEntry({
        teamId: teamCId,
        requestOperationId: "a7000000-0000-4000-8000-000000000305",
        status: "promoted",
        resolvedAt: new Date(),
        resolvedByUserId: actorId,
        resolutionOperationId: duplicateResolutionOperationId,
        registrationId,
      }),
    "a non-null registration ID can belong to only one waitlist entry"
  );

  await sql`DELETE FROM public.registrations WHERE id = ${registrationId}`;
  const [afterRegistrationDelete] = await sql<{
    tournament_id: string;
    team_id: string;
    queue_position: number;
    status: string;
    resolved_at: Date | null;
    resolved_by_user_id: string | null;
    resolution_operation_id: string | null;
    registration_id: string | null;
  }[]>`
    SELECT
      tournament_id,
      team_id,
      queue_position,
      status,
      resolved_at,
      resolved_by_user_id,
      resolution_operation_id,
      registration_id
    FROM public.tournament_waitlist_entries
    WHERE id = ${promotedEntry.id}
  `;
  assert.deepEqual(
    {
      tournamentId: afterRegistrationDelete.tournament_id,
      teamId: afterRegistrationDelete.team_id,
      queuePosition: afterRegistrationDelete.queue_position,
      status: afterRegistrationDelete.status,
      resolvedByUserId: afterRegistrationDelete.resolved_by_user_id,
      resolutionOperationId: afterRegistrationDelete.resolution_operation_id,
      registrationId: afterRegistrationDelete.registration_id,
    },
    {
      tournamentId,
      teamId: teamBId,
      queuePosition: promotedEntry.queue_position,
      status: "promoted",
      resolvedByUserId: actorId,
      resolutionOperationId: promotionResolutionOperationId,
      registrationId: null,
    }
  );
  assert.ok(afterRegistrationDelete.resolved_at);

  const [access] = await sql<{
    anonTableAccess: boolean;
    authenticatedTableAccess: boolean;
    anonSequenceAccess: boolean;
    authenticatedSequenceAccess: boolean;
  }[]>`
    SELECT
      has_table_privilege(
        'anon',
        'public.tournament_waitlist_entries',
        'SELECT, INSERT, UPDATE, DELETE'
      ) AS "anonTableAccess",
      has_table_privilege(
        'authenticated',
        'public.tournament_waitlist_entries',
        'SELECT, INSERT, UPDATE, DELETE'
      ) AS "authenticatedTableAccess",
      has_sequence_privilege(
        'anon',
        'public.tournament_waitlist_entries_queue_position_seq',
        'USAGE, SELECT, UPDATE'
      ) AS "anonSequenceAccess",
      has_sequence_privilege(
        'authenticated',
        'public.tournament_waitlist_entries_queue_position_seq',
        'USAGE, SELECT, UPDATE'
      ) AS "authenticatedSequenceAccess"
  `;
  assert.deepEqual(access, {
    anonTableAccess: false,
    authenticatedTableAccess: false,
    anonSequenceAccess: false,
    authenticatedSequenceAccess: false,
  });
}

async function main(): Promise<void> {
  await cleanup();
  try {
    await seed();
    await verifyStateAndUniquenessRules();
    await verifyPromotionHistoryAndPrivileges();
    console.log("Verified waitlist schema constraints, history, and privileges.");
  } finally {
    await cleanup();
    await sql.end();
  }
}

void main();
