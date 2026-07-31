/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import { and, countDistinct, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  registrations,
  tournamentWaitlistEntries,
  tournaments,
} from "@/lib/db/schema";
import { enrichTournamentsWithHostSchools } from "./host-school";
import { buildPublicTournamentListProjection } from "./public-projection";

const publicTournamentListColumns = {
  slug: tournaments.slug,
  name: tournaments.name,
  description: tournaments.description,
  location: tournaments.location,
  date: tournaments.date,
  status: tournaments.status,
  gender: tournaments.gender,
  region: tournaments.region,
  hostSchoolId: tournaments.hostSchoolId,
  registrationCapacity: tournaments.registrationCapacity,
  registrationDeadline: tournaments.registrationDeadline,
};

async function listPublicTournamentRows() {
  return db
    .select({ id: tournaments.id, ...publicTournamentListColumns })
    .from(tournaments)
    .where(ne(tournaments.status, "draft"))
    .orderBy(desc(tournaments.date));
}

async function listPublicAvailability(tournamentIds: string[]) {
  if (tournamentIds.length === 0) return [];
  return db
    .select({
      tournamentId: tournaments.id,
      registeredCount: countDistinct(registrations.id),
      waitlistCount: countDistinct(tournamentWaitlistEntries.id),
    })
    .from(tournaments)
    .leftJoin(
      registrations,
      eq(registrations.tournamentId, tournaments.id)
    )
    .leftJoin(
      tournamentWaitlistEntries,
      and(
        eq(tournamentWaitlistEntries.tournamentId, tournaments.id),
        eq(tournamentWaitlistEntries.status, "waiting")
      )
    )
    .where(inArray(tournaments.id, tournamentIds))
    .groupBy(tournaments.id);
}

type PublicTournamentRows = Awaited<ReturnType<typeof listPublicTournamentRows>>;
type PublicAvailabilityRows = Awaited<ReturnType<typeof listPublicAvailability>>;

export interface PublicTournamentListDependencies {
  listTournaments: () => Promise<PublicTournamentRows>;
  listAvailability: (ids: string[]) => Promise<PublicAvailabilityRows>;
  enrichHostSchools: typeof enrichTournamentsWithHostSchools;
}

const productionDependencies: PublicTournamentListDependencies = {
  listTournaments: listPublicTournamentRows,
  listAvailability: listPublicAvailability,
  enrichHostSchools: enrichTournamentsWithHostSchools,
};

export async function loadPublicTournamentList(
  dependencies: PublicTournamentListDependencies = productionDependencies
) {
  const rows = await dependencies.listTournaments();
  const availabilityRows = await dependencies.listAvailability(
    rows.map((row) => row.id)
  );
  const availabilityByTournament = new Map(
    availabilityRows.map((row) => [row.tournamentId, row])
  );
  const sourceRows = rows.map((row) => {
    const aggregate = availabilityByTournament.get(row.id);
    return {
      ...row,
      registrationAvailability: {
        capacity: row.registrationCapacity,
        deadline: row.registrationDeadline?.toISOString() ?? null,
        registeredCount: aggregate?.registeredCount ?? 0,
        waitlistCount: aggregate?.waitlistCount ?? 0,
      },
    };
  });
  return buildPublicTournamentListProjection(
    await dependencies.enrichHostSchools(sourceRows)
  );
}
