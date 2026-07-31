/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import { and, asc, count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  registrations,
  teamMembers,
  teams,
  tournamentWaitlistEntries,
} from "@/lib/db/schema";
import { withdrawWaitlistEntryAtomically } from "./waitlist-operations";

export interface ApplicantWaitlistRow {
  teamId: string;
  teamName: string;
  university: string;
  queuePosition: number;
}

type ApplicantWaitlistDatabase = Pick<typeof db, "transaction">;
type ApplicantReadTransaction = Parameters<
  Parameters<ApplicantWaitlistDatabase["transaction"]>[0]
>[0];

async function loadApplicantRows(
  tx: ApplicantReadTransaction,
  tournamentId: string,
  userId: string
): Promise<ApplicantWaitlistRow[]> {
  return tx
    .select({
      teamId: tournamentWaitlistEntries.teamId,
      teamName: teams.name,
      university: teams.university,
      queuePosition: tournamentWaitlistEntries.queuePosition,
    })
    .from(tournamentWaitlistEntries)
    .innerJoin(teams, eq(tournamentWaitlistEntries.teamId, teams.id))
    .innerJoin(
      teamMembers,
      and(
        eq(teamMembers.teamId, tournamentWaitlistEntries.teamId),
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, "captain")
      )
    )
    .where(
      and(
        eq(tournamentWaitlistEntries.tournamentId, tournamentId),
        eq(tournamentWaitlistEntries.status, "waiting")
      )
    )
    .orderBy(asc(tournamentWaitlistEntries.queuePosition));
}

export async function loadApplicantWaitlistState(
  input: { tournamentId: string; userId: string },
  database: ApplicantWaitlistDatabase = db
) {
  return database.transaction(
    async (tx) => {
      const [registeredRows, [waiting], applicantWaitlistRows] =
        await Promise.all([
          tx
            .select({ teamId: registrations.teamId })
            .from(registrations)
            .where(eq(registrations.tournamentId, input.tournamentId)),
          tx
            .select({ value: count(tournamentWaitlistEntries.id) })
            .from(tournamentWaitlistEntries)
            .where(
              and(
                eq(tournamentWaitlistEntries.tournamentId, input.tournamentId),
                eq(tournamentWaitlistEntries.status, "waiting")
              )
            ),
          loadApplicantRows(tx, input.tournamentId, input.userId),
        ]);
      return {
        registeredRows,
        waitlistCount: waiting?.value ?? 0,
        applicantWaitlistRows,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" }
  );
}

export async function withdrawApplicantWaitlistEntry(
  input: { tournamentId: string; teamId: string; actorUserId: string },
  onSuccess: () => Promise<void>,
  database: ApplicantWaitlistDatabase = db
): Promise<void> {
  await withdrawWaitlistEntryAtomically(input, database);
  await onSuccess();
}
