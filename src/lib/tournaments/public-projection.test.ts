/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPublicTournamentListProjection,
  buildPublicTournamentProjection,
  type PublicTournamentProjectionSource,
} from "./public-projection";

function releasedSource(): PublicTournamentProjectionSource {
  return {
    tournament: {
      id: "tournament-private-id",
      hostSchoolId: "school-private-id",
      slug: "lake-effect-classic",
      name: "Lake Effect Classic",
      description: "A two-day club volleyball tournament.",
      date: "2027-02-13",
      location: "Cleveland Fieldhouse",
      address: "100 Public Ave",
      status: "in_progress",
      registrationCapacity: 24,
      registrationDeadline: new Date("2027-03-01T17:00:00.000Z"),
      gender: "mens",
      region: "central",
      matchFormat: "two_with_tiebreak",
      setTargetScore: 25,
      tiebreakTargetScore: 15,
      poolTiebreakCriteria: [
        "match_record",
        "set_record",
        "point_diff",
        "head_to_head",
      ],
    },
    hostSchool: {
      name: "Case Western Reserve University",
      slug: "case-western-reserve",
      verificationStatus: "verified",
    },
    divisions: [
      {
        id: "division-released",
        name: "Open",
        format: "pool_to_bracket",
        poolsReleasedAt: new Date("2027-02-12T12:00:00Z"),
      },
      {
        id: "division-private",
        name: "Hidden",
        format: "pool_to_bracket",
        poolsReleasedAt: null,
      },
    ],
    pools: [
      {
        id: "pool-public",
        divisionId: "division-released",
        name: "Pool A",
      },
      {
        id: "pool-private",
        divisionId: "division-private",
        name: "Secret Pool",
      },
    ],
    poolTeams: [
      { poolId: "pool-public", teamId: "team-a", seed: 1 },
      { poolId: "pool-public", teamId: "team-b", seed: 2 },
      { poolId: "pool-private", teamId: "team-secret", seed: 1 },
    ],
    brackets: [
      {
        id: "bracket-public",
        divisionId: "division-released",
        bracketType: "single_elimination",
        seedCount: 2,
        name: "Gold",
        tier: 0,
      },
      {
        id: "bracket-private",
        divisionId: "division-private",
        bracketType: "single_elimination",
        seedCount: 2,
        name: "Secret",
        tier: 0,
      },
    ],
    matches: [
      {
        id: "pool-match",
        slug: "open-pool-a-1",
        poolId: "pool-public",
        bracketId: null,
        courtId: "court-1",
        teamAId: "team-a",
        teamBId: "team-b",
        winnerId: "team-a",
        status: "completed",
        scheduledTime: new Date("2027-02-13T16:00:00Z"),
        bracketSection: null,
        bracketActivation: null,
        bracketRound: null,
        bracketPosition: null,
      },
      {
        id: "bracket-live",
        slug: "gold-final",
        poolId: null,
        bracketId: "bracket-public",
        courtId: "court-1",
        teamAId: "team-a",
        teamBId: "team-b",
        winnerId: null,
        status: "in_progress",
        scheduledTime: new Date("2027-02-13T18:00:00Z"),
        bracketSection: "main",
        bracketActivation: "required",
        bracketRound: 1,
        bracketPosition: 1,
      },
      {
        id: "conditional-reset",
        slug: "gold-reset",
        poolId: null,
        bracketId: "bracket-public",
        courtId: "court-1",
        teamAId: null,
        teamBId: null,
        winnerId: null,
        status: "upcoming",
        scheduledTime: new Date("2027-02-13T19:00:00Z"),
        bracketSection: "grand_final",
        bracketActivation: "conditional",
        bracketRound: 2,
        bracketPosition: 1,
      },
      {
        id: "private-match",
        slug: "secret-match",
        poolId: "pool-private",
        bracketId: null,
        courtId: "court-1",
        teamAId: "team-secret",
        teamBId: null,
        winnerId: null,
        status: "upcoming",
        scheduledTime: new Date("2027-02-13T20:00:00Z"),
        bracketSection: null,
        bracketActivation: null,
        bracketRound: null,
        bracketPosition: null,
      },
    ],
    teams: [
      { id: "team-a", name: "Spartans A", university: "CWRU" },
      { id: "team-b", name: "Spartans B", university: "CWRU" },
      { id: "team-secret", name: "Secret Team", university: "Private U" },
    ],
    courts: [{ id: "court-1", name: "Court 1" }],
    registrationAvailability: Object.assign(
      { registeredCount: 24, waitlistCount: 3 },
      {
        waitingEntries: [
          {
            teamId: "waiting-team-private-id",
            teamName: "Waiting Team",
            university: "Waiting Team University",
            requestedByUserId: "waiting-user-private-id",
          },
        ],
      }
    ),
    sets: [
      {
        matchId: "pool-match",
        setNumber: 1,
        teamAScore: 25,
        teamBScore: 20,
      },
      {
        matchId: "pool-match",
        setNumber: 2,
        teamAScore: 25,
        teamBScore: 22,
      },
      {
        matchId: "bracket-live",
        setNumber: 1,
        teamAScore: 18,
        teamBScore: 16,
      },
      {
        matchId: "private-match",
        setNumber: 1,
        teamAScore: 5,
        teamBScore: 3,
      },
    ],
  };
}

describe("buildPublicTournamentProjection", () => {
  it("returns no data for a draft tournament", () => {
    const source = releasedSource();
    source.tournament.status = "draft";

    assert.equal(buildPublicTournamentProjection(source), null);
  });

  it("omits every unreleased division and its competition data", () => {
    const projection = buildPublicTournamentProjection(releasedSource());

    assert.ok(projection);
    assert.deepEqual(
      projection.divisions.map((division) => division.name),
      ["Open"]
    );
    assert.doesNotMatch(JSON.stringify(projection), /Hidden|Secret|Private U/);
  });

  it("computes public standings and live scores without exposing internal ids", () => {
    const source = releasedSource();
    Object.assign(source.hostSchool!, {
      id: "school-private-id",
      contactEmail: "private@example.com",
    });
    const projection = buildPublicTournamentProjection(source);

    assert.ok(projection);
    assert.deepEqual(projection.divisions[0].pools[0].standings, [
      {
        rank: 1,
        teamName: "Spartans A",
        university: "CWRU",
        wins: 1,
        losses: 0,
        setsWon: 2,
        setsLost: 0,
        pointDiff: 8,
      },
      {
        rank: 2,
        teamName: "Spartans B",
        university: "CWRU",
        wins: 0,
        losses: 1,
        setsWon: 0,
        setsLost: 2,
        pointDiff: -8,
      },
    ]);
    assert.deepEqual(projection.schedule[0], {
      key: "gold-final",
      kind: "bracket",
      context: "Open · Final",
      teamAName: "Spartans A",
      teamBName: "Spartans B",
      winner: null,
      status: "in_progress",
      scheduledTime: "2027-02-13T18:00:00.000Z",
      courtName: "Court 1",
      sets: [{ teamAScore: 18, teamBScore: 16 }],
    });
    assert.doesNotMatch(
      JSON.stringify(projection),
      /private-id|private@example|team-a|team-b|division-released|pool-public|bracket-public/
    );
  });

  it("exposes only aggregate registration availability", () => {
    const projection = buildPublicTournamentProjection(releasedSource());

    assert.ok(projection);
    assert.deepEqual(projection.registrationAvailability, {
      capacity: 24,
      deadline: "2027-03-01T17:00:00.000Z",
      registeredCount: 24,
      waitlistCount: 3,
    });
    assert.doesNotMatch(
      JSON.stringify(projection),
      /Waiting Team|Waiting Team University|waiting-team-private-id|waiting-user-private-id/
    );
  });

  it("keeps conditional bracket context out of the public schedule", () => {
    const projection = buildPublicTournamentProjection(releasedSource());

    assert.ok(projection);
    assert.deepEqual(
      projection.schedule.map((match) => match.key),
      ["gold-final", "open-pool-a-1"]
    );
    assert.equal(
      projection.divisions[0].brackets[0].rounds.some((round) =>
        round.matches.some((match) => match.key === "gold-reset")
      ),
      true
    );
  });
});

describe("buildPublicTournamentListProjection", () => {
  it("removes operational identifiers from public tournament cards", () => {
    const projection = buildPublicTournamentListProjection([
      {
        id: "tournament-private-id",
        organizerId: "organizer-private-id",
        hostSchoolId: "school-private-id",
        slug: "lake-effect-classic",
        name: "Lake Effect Classic",
        description: "Public tournament",
        location: "Cleveland",
        date: "2027-02-13",
        status: "registration_open",
        gender: "mens",
        region: "central",
        registrationAvailability: Object.assign(
          {
            capacity: 24,
            deadline: "2027-03-01T17:00:00.000Z",
            registeredCount: 24,
            waitlistCount: 3,
          },
          {
            teamName: "Waiting Team",
            university: "Waiting Team University",
            requestedByUserId: "waiting-user-private-id",
          }
        ),
        hostSchool: {
          id: "school-private-id",
          contactEmail: "private@example.com",
          name: "Case Western Reserve University",
          slug: "case-western-reserve",
          verificationStatus: "verified",
        },
      },
    ]);

    assert.deepEqual(projection, [
      {
        slug: "lake-effect-classic",
        name: "Lake Effect Classic",
        description: "Public tournament",
        location: "Cleveland",
        date: "2027-02-13",
        status: "registration_open",
        gender: "mens",
        region: "central",
        registrationAvailability: {
          capacity: 24,
          deadline: "2027-03-01T17:00:00.000Z",
          registeredCount: 24,
          waitlistCount: 3,
        },
        hostSchool: {
          name: "Case Western Reserve University",
          slug: "case-western-reserve",
          verificationStatus: "verified",
        },
      },
    ]);
    assert.doesNotMatch(
      JSON.stringify(projection),
      /private-id|Waiting Team|Waiting Team University/
    );
  });

  it("loads production explore availability in one identity-free batch", async () => {
    const loaded = await import("./public-list-loader");
    const moduleExports = loaded as unknown as {
      loadPublicTournamentList?: unknown;
      default?: { loadPublicTournamentList?: unknown };
    };
    const loadPublicTournamentList =
      moduleExports.loadPublicTournamentList ??
      moduleExports.default?.loadPublicTournamentList;
    assert.equal(typeof loadPublicTournamentList, "function");

    const availabilityBatches: string[][] = [];
    const snapshot = { id: "repeatable-read-snapshot" };
    const snapshotReaders: unknown[] = [];
    const transactionOptions: unknown[] = [];
    const result = await (
      loadPublicTournamentList as (dependencies: unknown) => Promise<unknown>
    )({
      database: {
        transaction: async (
          work: (tx: unknown) => Promise<unknown>,
          options: unknown
        ) => {
          transactionOptions.push(options);
          return work(snapshot);
        },
      },
      listTournaments: async (tx?: unknown) => {
        snapshotReaders.push(tx);
        return [
        {
          id: "tournament-private-id",
          slug: "lake-effect-classic",
          name: "Lake Effect Classic",
          description: null,
          location: "Cleveland",
          date: "2027-02-13",
          status: "registration_open",
          gender: "mens",
          region: "central",
          hostSchoolId: null,
          registrationCapacity: 24,
          registrationDeadline: new Date("2027-03-01T17:00:00.000Z"),
        },
        {
          id: "second-tournament-private-id",
          slug: "spring-invitational",
          name: "Spring Invitational",
          description: "A second visible event.",
          location: "Akron",
          date: "2027-03-20",
          status: "registration_open",
          gender: "womens",
          region: "north",
          hostSchoolId: null,
          registrationCapacity: null,
          registrationDeadline: null,
        },
      ];
      },
      listAvailability: async (
        txOrIds: unknown,
        snapshotIds?: string[]
      ) => {
        const ids = snapshotIds ?? (txOrIds as string[]);
        snapshotReaders.push(snapshotIds ? txOrIds : undefined);
        availabilityBatches.push(ids);
        return [
          Object.assign(
            {
              tournamentId: "tournament-private-id",
              registeredCount: 20,
              waitlistCount: 3,
            },
            {
              teamName: "Waiting Team",
              university: "Waiting Team University",
              requestedByUserId: "waiting-user-private-id",
            }
          ),
        ];
      },
      enrichHostSchools: async (
        txOrRows: unknown,
        snapshotRows?: Record<string, unknown>[]
      ) => {
        const rows = snapshotRows ?? (txOrRows as Record<string, unknown>[]);
        snapshotReaders.push(snapshotRows ? txOrRows : undefined);
        return rows.map((row) => ({ ...row, hostSchool: null }));
      },
    });

    assert.deepEqual(transactionOptions, [
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ]);
    assert.deepEqual(snapshotReaders, [snapshot, snapshot, snapshot]);
    assert.deepEqual(availabilityBatches, [
      ["tournament-private-id", "second-tournament-private-id"],
    ]);
    assert.deepEqual(result, [
      {
        slug: "lake-effect-classic",
        name: "Lake Effect Classic",
        description: null,
        location: "Cleveland",
        date: "2027-02-13",
        status: "registration_open",
        gender: "mens",
        region: "central",
        registrationAvailability: {
          capacity: 24,
          deadline: "2027-03-01T17:00:00.000Z",
          registeredCount: 20,
          waitlistCount: 3,
        },
        hostSchool: null,
      },
      {
        slug: "spring-invitational",
        name: "Spring Invitational",
        description: "A second visible event.",
        location: "Akron",
        date: "2027-03-20",
        status: "registration_open",
        gender: "womens",
        region: "north",
        registrationAvailability: {
          capacity: null,
          deadline: null,
          registeredCount: 0,
          waitlistCount: 0,
        },
        hostSchool: null,
      },
    ]);
    assert.doesNotMatch(
      JSON.stringify(result),
      /private-id|Waiting Team|Waiting Team University|waiting-user/
    );
  });

  it("loads dashboard grid rows with the same aggregate availability snapshot", async () => {
    const loaded = await import("./public-list-loader");
    const loadTournamentGridList = (
      loaded as unknown as {
        loadTournamentGridList?: (database: unknown) => Promise<unknown>;
      }
    ).loadTournamentGridList;
    assert.equal(typeof loadTournamentGridList, "function");
    const transactionOptions: unknown[] = [];
    const queryResult = (rows: unknown[]) => {
      const query = new Proxy({}, {
        get(_target, property) {
          if (property === "then") {
            return (resolve: (value: unknown[]) => void) => resolve(rows);
          }
          return () => query;
        },
      });
      return query;
    };
    const snapshot = {
      select(fields: Record<string, unknown>) {
        const keys = Object.keys(fields);
        if (keys.includes("organizerId")) {
          return queryResult([{
            id: "dashboard-private-id",
            organizerId: "organizer-private-id",
            hostSchoolId: null,
            slug: "dashboard-event",
            name: "Dashboard Event",
            description: null,
            location: "Main Gym",
            date: "2027-03-02",
            status: "registration_open",
            gender: "mens",
            region: "west",
            registrationCapacity: 24,
            registrationDeadline: new Date("2027-03-01T17:00:00.000Z"),
          }]);
        }
        if (keys.includes("registeredCount")) {
          return queryResult([{
            tournamentId: "dashboard-private-id",
            registeredCount: 20,
            waitlistCount: 3,
          }]);
        }
        return queryResult([]);
      },
    };
    const database = {
      async transaction(
        work: (tx: typeof snapshot) => Promise<unknown>,
        options: unknown
      ) {
        transactionOptions.push(options);
        return work(snapshot);
      },
    };

    const result = await loadTournamentGridList!(database);

    assert.deepEqual(transactionOptions, [
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ]);
    assert.deepEqual(result, [{
      id: "dashboard-private-id",
      organizerId: "organizer-private-id",
      hostSchoolId: null,
      slug: "dashboard-event",
      name: "Dashboard Event",
      description: null,
      location: "Main Gym",
      date: "2027-03-02",
      status: "registration_open",
      gender: "mens",
      region: "west",
      registrationCapacity: 24,
      registrationDeadline: new Date("2027-03-01T17:00:00.000Z"),
      registrationAvailability: {
        capacity: 24,
        deadline: "2027-03-01T17:00:00.000Z",
        registeredCount: 20,
        waitlistCount: 3,
      },
      hostSchool: null,
    }]);
  });
});
