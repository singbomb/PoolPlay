/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  registrationStatusEvents,
  registrations,
  schools,
  teamMembers,
  teams,
  tournamentWaitlistEntries,
  tournaments,
} from "@/lib/db/schema";
import {
  OperationConflictError,
  OperationValidationError,
} from "@/lib/tournaments/competition-operation-rules";
import {
  countSchoolRegistrationsForFee,
  createRegistrationPayment,
} from "@/lib/tournaments/payment-compliance";
import type { PaymentTransitionTransaction } from "@/lib/tournaments/payment-transitions";
import { teamMatchesTournamentGender } from "@/lib/tournaments/permissions";
import { teamRegistrationBlockReason } from "@/lib/tournaments/registration-eligibility";
import {
  actorIsOrganizer,
  lockTournament,
  validateRosterStage,
} from "@/lib/tournaments/registration-roster-mutations";
import { insertTeamRegistration } from "@/lib/tournaments/registrations";

type EligibleWaitlistEntry = {
  id: string;
  queuePosition: number;
  eligible: boolean;
};

type PromotionResult = {
  waitlistEntryId: string;
  registrationId: string;
  teamId: string;
  replayed: boolean;
};

type PromotionInput = {
  tournamentId: string;
  actorUserId: string;
  operationId: string;
};

type WaitlistDatabase = Pick<typeof db, "transaction">;

type PromotionCandidate = EligibleWaitlistEntry & {
  teamId: string;
  schoolId: string | null;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function selectOldestEligibleWaitlistEntry<T extends EligibleWaitlistEntry>(
  entries: T[]
): T | undefined {
  return entries
    .filter((entry) => entry.eligible)
    .reduce<T | undefined>(
      (oldest, entry) =>
        !oldest || entry.queuePosition < oldest.queuePosition ? entry : oldest,
      undefined
    );
}

function requireUuid(value: string, label: string): void {
  if (!UUID_RE.test(value)) {
    throw new OperationValidationError(`${label} is invalid.`);
  }
}

async function requireOrganizer(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect,
  actorUserId: string
): Promise<void> {
  if (
    !(await actorIsOrganizer(
      client as unknown as typeof db,
      tournament,
      actorUserId
    ))
  ) {
    throw new OperationValidationError(
      "Only the organizer can update the tournament waitlist."
    );
  }
}

async function findPromotionReplay(
  client: PaymentTransitionTransaction,
  input: PromotionInput
): Promise<PromotionResult | null> {
  const [row] = await client
    .select({
      id: tournamentWaitlistEntries.id,
      tournamentId: tournamentWaitlistEntries.tournamentId,
      teamId: tournamentWaitlistEntries.teamId,
      status: tournamentWaitlistEntries.status,
      registrationId: tournamentWaitlistEntries.registrationId,
    })
    .from(tournamentWaitlistEntries)
    .where(eq(tournamentWaitlistEntries.resolutionOperationId, input.operationId))
    .limit(1);
  if (!row) return null;
  if (
    row.tournamentId !== input.tournamentId ||
    row.status !== "promoted" ||
    !row.registrationId
  ) {
    throw new OperationConflictError(
      "This waitlist operation was already used for another resolution."
    );
  }
  return {
    waitlistEntryId: row.id,
    registrationId: row.registrationId,
    teamId: row.teamId,
    replayed: true,
  };
}

async function loadPromotionCandidates(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect
): Promise<PromotionCandidate[]> {
  const rows = await client
    .select({
      id: tournamentWaitlistEntries.id,
      teamId: tournamentWaitlistEntries.teamId,
      queuePosition: tournamentWaitlistEntries.queuePosition,
      gender: teams.gender,
      schoolId: teams.schoolId,
      schoolStatus: schools.verificationStatus,
      teamStatus: teams.verificationStatus,
    })
    .from(tournamentWaitlistEntries)
    .innerJoin(teams, eq(tournamentWaitlistEntries.teamId, teams.id))
    .leftJoin(schools, eq(teams.schoolId, schools.id))
    .where(
      and(
        eq(tournamentWaitlistEntries.tournamentId, tournament.id),
        eq(tournamentWaitlistEntries.status, "waiting")
      )
    )
    .orderBy(asc(tournamentWaitlistEntries.queuePosition));
  if (rows.length === 0) return [];
  const registered = await client
    .select({ teamId: registrations.teamId })
    .from(registrations)
    .where(
      and(
        eq(registrations.tournamentId, tournament.id),
        inArray(registrations.teamId, rows.map((row) => row.teamId))
      )
    );
  const registeredIds = new Set(registered.map((row) => row.teamId));
  return rows.map((row) => ({
    id: row.id,
    teamId: row.teamId,
    queuePosition: row.queuePosition,
    schoolId: row.schoolId,
    eligible:
      !registeredIds.has(row.teamId) &&
      teamRegistrationBlockReason(
        row.schoolId,
        row.schoolStatus,
        row.teamStatus
      ) == null &&
      teamMatchesTournamentGender(row.gender, tournament.gender),
  }));
}

async function assertOpenCapacity(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect
): Promise<void> {
  if (tournament.registrationCapacity == null) return;
  const [row] = await client
    .select({ count: sql<number>`count(*)::int` })
    .from(registrations)
    .where(eq(registrations.tournamentId, tournament.id));
  if ((row?.count ?? 0) >= tournament.registrationCapacity) {
    throw new OperationConflictError(
      "No registration slots are available for waitlist promotion."
    );
  }
}

async function createPromotionEffects(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect,
  candidate: PromotionCandidate,
  input: PromotionInput
): Promise<PromotionResult> {
  const registrationId = await createPromotedRegistration(
    client,
    tournament,
    candidate,
    input
  );
  await markWaitlistPromoted(client, tournament, candidate, input, registrationId);
  return {
    waitlistEntryId: candidate.id,
    registrationId,
    teamId: candidate.teamId,
    replayed: false,
  };
}

async function createPromotedRegistration(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect,
  candidate: PromotionCandidate,
  input: PromotionInput
): Promise<string> {
  const priorCount = await countSchoolRegistrationsForFee(
    tournament.id,
    candidate.schoolId,
    client
  );
  const registrationId = await insertTeamRegistration(
    tournament.id,
    candidate.teamId,
    "pending",
    client
  );
  await createRegistrationPayment(
    tournament,
    registrationId,
    candidate.teamId,
    candidate.schoolId,
    {
      client,
      priorSchoolRegistrationCount: priorCount,
      operationId: input.operationId,
    }
  );
  await client.insert(registrationStatusEvents).values({
    registrationId,
    tournamentId: tournament.id,
    teamId: candidate.teamId,
    fromStatus: null,
    toStatus: "pending",
    actorUserId: input.actorUserId,
    operationId: input.operationId,
    reason: "waitlist_promoted",
  });
  return registrationId;
}

async function markWaitlistPromoted(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect,
  candidate: PromotionCandidate,
  input: PromotionInput,
  registrationId: string
): Promise<void> {
  const [resolved] = await client
    .update(tournamentWaitlistEntries)
    .set({
      status: "promoted",
      resolvedAt: sql`clock_timestamp()`,
      resolvedByUserId: input.actorUserId,
      resolutionOperationId: input.operationId,
      registrationId,
    })
    .where(
      and(
        eq(tournamentWaitlistEntries.id, candidate.id),
        eq(tournamentWaitlistEntries.tournamentId, tournament.id),
        eq(tournamentWaitlistEntries.status, "waiting")
      )
    )
    .returning({ id: tournamentWaitlistEntries.id });
  if (!resolved) {
    throw new OperationConflictError(
      "The next waitlist entry changed. Refresh and try again."
    );
  }
}

async function promoteInTransaction(
  client: PaymentTransitionTransaction,
  input: PromotionInput
): Promise<PromotionResult> {
  const tournament = await lockTournament(
    client as unknown as typeof db,
    input.tournamentId
  );
  await requireOrganizer(client, tournament, input.actorUserId);
  const replay = await findPromotionReplay(client, input);
  if (replay) return replay;
  validateRosterStage(tournament, "edit");
  await assertOpenCapacity(client, tournament);
  const candidate = selectOldestEligibleWaitlistEntry(
    await loadPromotionCandidates(client, tournament)
  );
  if (!candidate) {
    throw new OperationConflictError(
      "No currently eligible teams are waiting for this tournament."
    );
  }
  return createPromotionEffects(client, tournament, candidate, input);
}

export async function promoteNextWaitlistedTeamAtomically(
  input: PromotionInput,
  database: WaitlistDatabase = db
): Promise<PromotionResult> {
  requireUuid(input.tournamentId, "Tournament ID");
  requireUuid(input.actorUserId, "Actor user ID");
  requireUuid(input.operationId, "Waitlist operation ID");
  return database.transaction((tx) => promoteInTransaction(tx, input));
}

async function actorIsTeamCaptain(
  client: PaymentTransitionTransaction,
  tournament: typeof tournaments.$inferSelect,
  teamId: string,
  actorUserId: string
): Promise<boolean> {
  // Reload the live account state, but keep organizer resolution on "removed".
  await actorIsOrganizer(
    client as unknown as typeof db,
    tournament,
    actorUserId
  );
  const [captain] = await client
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.teamId, teamId),
        eq(teamMembers.userId, actorUserId),
        eq(teamMembers.role, "captain")
      )
    )
    .for("share")
    .limit(1);
  return captain != null;
}

async function resolveWaitingEntry(
  client: PaymentTransitionTransaction,
  input: {
    tournamentId: string;
    actorUserId: string;
    status: "withdrawn" | "removed";
    teamId?: string;
    waitlistEntryId?: string;
  }
): Promise<void> {
  const target = input.teamId
    ? eq(tournamentWaitlistEntries.teamId, input.teamId)
    : eq(tournamentWaitlistEntries.id, input.waitlistEntryId!);
  const [resolved] = await client
    .update(tournamentWaitlistEntries)
    .set({
      status: input.status,
      resolvedAt: sql`clock_timestamp()`,
      resolvedByUserId: input.actorUserId,
      resolutionOperationId: crypto.randomUUID(),
    })
    .where(
      and(
        eq(tournamentWaitlistEntries.tournamentId, input.tournamentId),
        eq(tournamentWaitlistEntries.status, "waiting"),
        target
      )
    )
    .returning({ id: tournamentWaitlistEntries.id });
  if (!resolved) {
    throw new OperationConflictError(
      "This team is not currently waiting for this tournament."
    );
  }
}

export async function withdrawWaitlistEntryAtomically(input: {
  tournamentId: string;
  teamId: string;
  actorUserId: string;
}, database: WaitlistDatabase = db): Promise<void> {
  requireUuid(input.tournamentId, "Tournament ID");
  requireUuid(input.teamId, "Team ID");
  requireUuid(input.actorUserId, "Actor user ID");
  await database.transaction(async (tx) => {
    const tournament = await lockTournament(
      tx as unknown as typeof db,
      input.tournamentId
    );
    validateRosterStage(tournament, "withdraw");
    if (!(await actorIsTeamCaptain(tx, tournament, input.teamId, input.actorUserId))) {
      throw new OperationValidationError(
        "Only team captains or the tournament host can withdraw a team."
      );
    }
    await resolveWaitingEntry(tx, { ...input, status: "withdrawn" });
  });
}

export async function removeWaitlistEntryAtomically(input: {
  tournamentId: string;
  waitlistEntryId: string;
  actorUserId: string;
}, database: WaitlistDatabase = db): Promise<void> {
  requireUuid(input.tournamentId, "Tournament ID");
  requireUuid(input.waitlistEntryId, "Waitlist entry ID");
  requireUuid(input.actorUserId, "Actor user ID");
  await database.transaction(async (tx) => {
    const tournament = await lockTournament(
      tx as unknown as typeof db,
      input.tournamentId
    );
    await requireOrganizer(tx, tournament, input.actorUserId);
    validateRosterStage(tournament, "edit");
    await resolveWaitingEntry(tx, { ...input, status: "removed" });
  });
}
