import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PublicMatchTime,
  PublicScoreRows,
} from "@/components/public-match-score";
import { PublicTournamentDetail } from "@/components/public-tournament-detail";
import {
  PublicTournamentAction,
  PublicTournamentPlay,
} from "@/components/public-tournament-play";
import { todayISO } from "@/lib/tournament-status";
import type { PublicTournamentProjection } from "./public-projection";
import { publicTournamentLifecycle } from "./public-refresh-policy";

const publicView: PublicTournamentProjection = {
  tournament: {
    slug: "summer-classic",
    name: "Summer Classic",
    description: null,
    date: "2026-07-27",
    location: "Main Gym",
    address: null,
    status: "in_progress",
    gender: "mens",
    region: "west",
    matchFormat: "best_of_2",
    setTargetScore: 25,
    tiebreakTargetScore: 15,
    hostSchool: null,
  },
  summary: {
    releasedDivisions: 1,
    pools: 0,
    brackets: 0,
    matches: 1,
    liveMatches: 1,
  },
  registrationAvailability: {
    capacity: 24,
    deadline: "2027-03-01T17:00:00.000Z",
    registeredCount: 24,
    waitlistCount: 3,
  },
  schedule: [
    {
      key: "match-1",
      kind: "pool",
      context: "Pool A",
      teamAName: "Red",
      teamBName: "Blue",
      winner: null,
      status: "in_progress",
      scheduledTime: "2026-07-27T01:15:00.000Z",
      courtName: "Court 1",
      sets: [],
    },
  ],
  divisions: [],
};

describe("public tournament UI", () => {
  it("formats match timestamps identically in different process timezones", () => {
    const previousTimezone = process.env.TZ;

    try {
      process.env.TZ = "UTC";
      const fromUtc = renderToStaticMarkup(
        createElement(PublicMatchTime, {
          value: "2026-07-27T01:15:00.000Z",
        })
      );

      process.env.TZ = "America/Los_Angeles";
      const fromPacific = renderToStaticMarkup(
        createElement(PublicMatchTime, {
          value: "2026-07-27T01:15:00.000Z",
        })
      );

      assert.equal(fromUtc, fromPacific);
      assert.match(
        fromUtc,
        /<time datetime="2026-07-27T01:15:00.000Z">Mon, 1:15 AM UTC<\/time>/i
      );
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });

  it("uses valid, resolvable ARIA heading references for schedule sections", () => {
    const html = renderToStaticMarkup(
      createElement(PublicTournamentPlay, { view: publicView })
    );
    const ids = new Set(
      [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1])
    );
    const labelledBy = [...html.matchAll(/\saria-labelledby="([^"]+)"/g)].map(
      (match) => match[1]
    );

    assert.ok(labelledBy.length > 0);
    for (const reference of labelledBy) {
      assert.doesNotMatch(reference, /\s/);
      assert.ok(ids.has(reference), `Missing heading id for ${reference}`);
    }
    assert.match(
      html,
      /<time[^>]+datetime="2026-07-27T01:15:00.000Z"[^>]*>Mon, 1:15 AM UTC<\/time>/i
    );
  });

  it("renders score sets with table semantics and announces the winner", () => {
    const html = renderToStaticMarkup(
      createElement(PublicScoreRows, {
        teamAName: "Red",
        teamBName: "Blue",
        winner: "a",
        sets: [
          { teamAScore: 25, teamBScore: 20 },
          { teamAScore: 25, teamBScore: 18 },
        ],
      })
    );

    assert.match(html, /<table/);
    assert.match(html, /<th[^>]+scope="col"[^>]*>Set 1<\/th>/);
    assert.match(html, /<th[^>]+scope="row"/);
    assert.match(html, /Winner/);
  });

  it("offers registration only when the resolved lifecycle allows it", () => {
    const openHtml = renderToStaticMarkup(
      createElement(PublicTournamentAction, {
        authenticated: false,
        canRegister: true,
        slug: "summer-classic",
      })
    );
    assert.match(openHtml, />Sign in to register</);
    assert.match(
      openHtml,
      /href="\/login\?next=%2Ftournaments%2Fsummer-classic%2Fregister"/
    );

    assert.equal(
      renderToStaticMarkup(
        createElement(PublicTournamentAction, {
          authenticated: false,
          canRegister: false,
          slug: "summer-classic",
        })
      ),
      ""
    );
    assert.match(
      renderToStaticMarkup(
        createElement(PublicTournamentAction, {
          authenticated: true,
          canRegister: false,
          slug: "summer-classic",
        })
      ),
      />Open in dashboard</
    );
  });

  it("keeps date-sensitive claims out of unresolved server markup", () => {
    const view = {
      ...publicView,
      tournament: {
        ...publicView.tournament,
        date: "2020-07-27",
        status: "registration_open",
      },
      summary: {
        ...publicView.summary,
        liveMatches: 0,
      },
    };
    const html = renderToStaticMarkup(
      createElement(PublicTournamentDetail, {
        authProfile: null,
        view,
      })
    );

    assert.match(html, /Summer Classic/);
    assert.match(html, /July 27, 2020/);
    assert.doesNotMatch(html, /Registration open/);
    assert.doesNotMatch(html, /Sign in to register/);
    assert.doesNotMatch(html, /Checks for updates/);
  });

  it("renders aggregate availability without claiming queued capacity is open", () => {
    const html = renderToStaticMarkup(
      createElement(PublicTournamentDetail, {
        authProfile: null,
        view: publicView,
      })
    );

    assert.match(html, /24 \/ 24 teams registered/);
    assert.match(html, /March 1, 2027[^<]*5:00 PM UTC/);
    assert.match(html, /3 teams waiting/);
    assert.match(html, /join the existing queue/i);
    assert.doesNotMatch(html, /slots? available/i);
  });

  it("renders unlimited capacity with the active registration count", () => {
    const html = renderToStaticMarkup(
      createElement(PublicTournamentDetail, {
        authProfile: null,
        view: {
          ...publicView,
          registrationAvailability: {
            capacity: null,
            deadline: null,
            registeredCount: 60,
            waitlistCount: 0,
          },
        },
      })
    );

    assert.match(html, /Unlimited capacity/);
    assert.match(html, /60 teams registered/);
    assert.match(html, /No teams waiting/);
  });

  it("renders applicant-only queue positions with withdrawal controls", async () => {
    const loaded = await import(
      "@/app/(dashboard)/tournaments/[slug]/register/registration-availability-panel"
    );
    const pageExports = loaded as unknown as {
      ApplicantWaitlistEntries?: unknown;
      default?: { ApplicantWaitlistEntries?: unknown };
    };
    const ApplicantWaitlistEntries =
      pageExports.ApplicantWaitlistEntries ??
      pageExports.default?.ApplicantWaitlistEntries;

    assert.equal(typeof ApplicantWaitlistEntries, "function");
    const html = renderToStaticMarkup(
      createElement(
        ApplicantWaitlistEntries as ComponentType<{
          rows: Array<{
            teamId: string;
            teamName: string;
            university: string;
            queueRank: number;
          }>;
          withdrawAction: string;
        }>,
        {
          rows: [
            {
              teamId: "captain-team-id",
              teamName: "Captain Team",
              university: "Captain University",
              queueRank: 2,
            },
          ],
          withdrawAction: "/withdraw-own-team",
        }
      )
    );

    assert.match(html, /Captain Team/);
    assert.match(html, /Captain University/);
    assert.match(html, /Queue position 2/);
    assert.match(html, />Withdraw from waitlist</);
    assert.doesNotMatch(html, /Other Waiting Team|Other University/);
  });

  it("keeps App Router pages free of test-only exports", async () => {
    const [exploreLoaded, registerLoaded] = await Promise.all([
      import("@/app/explore/page"),
      import("@/app/(dashboard)/tournaments/[slug]/register/page"),
    ]);
    const routeExportNames = (loaded: Record<string, unknown>) => {
      const direct = Object.keys(loaded).filter(
        (name) => name !== "module.exports"
      );
      const nested = loaded.default;
      return direct.length > 1 || typeof nested !== "object" || nested == null
        ? direct.sort()
        : Object.keys(nested).sort();
    };
    const exploreExports = routeExportNames(exploreLoaded);
    const registerExports = routeExportNames(registerLoaded);

    assert.deepEqual(exploreExports, ["default", "dynamic", "metadata"]);
    assert.deepEqual(registerExports, ["default", "generateMetadata"]);
  });

  it("closes registration presentation before, at, and after the deadline", async () => {
    const loaded = await import("./public-refresh-policy");
    const registrationPresentationOpen = (
      loaded as unknown as {
        registrationPresentationOpen?: (
          status: string,
          deadline: string | null,
          now: string
        ) => boolean;
      }
    ).registrationPresentationOpen;
    assert.equal(typeof registrationPresentationOpen, "function");

    const deadline = "2027-03-01T17:00:00.000Z";
    assert.deepEqual(
      [
        "2027-03-01T16:59:59.999Z",
        deadline,
        "2027-03-01T17:00:00.001Z",
      ].map((now) =>
        registrationPresentationOpen!("registration_open", deadline, now)
      ),
      [true, false, false]
    );
    assert.deepEqual(
      [
        "2027-03-01T16:59:59.999Z",
        deadline,
        "2027-03-01T17:00:00.001Z",
      ].map((now) =>
        publicTournamentLifecycle({
          date: "2027-03-02",
          status: "registration_open",
          hasLiveMatch: false,
          today: "2027-03-01",
          registrationDeadline: deadline,
          now,
        } as Parameters<typeof publicTournamentLifecycle>[0]).canRegister
      ),
      [true, false, false]
    );
  });

  it("refreshes at the deadline boundary and keeps withdrawal visible", async () => {
    const lifecycle = publicTournamentLifecycle({
      date: "2027-03-02",
      status: "registration_open",
      hasLiveMatch: false,
      today: "2027-03-01",
      registrationDeadline: "2027-03-01T17:00:10.000Z",
      now: "2027-03-01T17:00:00.000Z",
    } as Parameters<typeof publicTournamentLifecycle>[0]);
    assert.equal(lifecycle.canRegister, true);
    assert.ok(
      lifecycle.refreshPolicy.intervalMs != null &&
        lifecycle.refreshPolicy.intervalMs <= 10_000
    );

    const panelModule = await import(
      "@/app/(dashboard)/tournaments/[slug]/register/registration-availability-panel"
    );
    const panelExports = panelModule as unknown as {
      RegistrationClosedView?: ComponentType<Record<string, unknown>>;
      default?: {
        RegistrationClosedView?: ComponentType<Record<string, unknown>>;
      };
    };
    const RegistrationClosedView =
      panelExports.RegistrationClosedView ??
      panelExports.default?.RegistrationClosedView;
    assert.equal(typeof RegistrationClosedView, "function");
    const html = renderToStaticMarkup(
      createElement(RegistrationClosedView!, {
        tournamentSlug: "summer-classic",
        availability: publicView.registrationAvailability,
        applicantRows: [
          {
            teamId: "captain-team-id",
            teamName: "Captain Team",
            university: "Captain University",
            queueRank: 2,
          },
        ],
        withdrawAction: "/withdraw-own-team",
      })
    );
    assert.match(html, /Registration closed/);
    assert.match(html, /Captain Team/);
    assert.match(html, />Withdraw from waitlist</);
  });

  it("provides a shared production applicant query and action boundary", async () => {
    const loaded = await import("./applicant-waitlist").catch(() => null);
    assert.ok(loaded, "Missing production applicant waitlist boundary");
    assert.equal(typeof loaded.loadApplicantWaitlistState, "function");
    assert.equal(typeof loaded.withdrawApplicantWaitlistEntry, "function");
  });

  it("renders aggregate registration availability on tournament list rows", async () => {
    const loaded = await import("@/components/tournament-grid");
    const TournamentGrid = (
      loaded as unknown as {
        TournamentGrid: ComponentType<Record<string, unknown>>;
      }
    ).TournamentGrid;
    const today = todayISO();
    const html = renderToStaticMarkup(
      createElement(TournamentGrid, {
        tournaments: [
          {
            slug: "list-availability",
            name: "List Availability",
            description: null,
            location: "Main Gym",
            date: today,
            status: "registration_open",
            gender: "mens",
            region: "west",
            hostSchool: null,
            registrationAvailability: {
              capacity: 24,
              deadline: "2027-03-01T17:00:00.000Z",
              registeredCount: 20,
              waitlistCount: 3,
            },
          },
        ],
      })
    );

    assert.match(html, /20 \/ 24 registered/);
    assert.match(html, /3 waiting/);
  });

  it("uses dashboard availability deadlines in the Open list filter", async () => {
    const loaded = await import("@/components/tournament-grid");
    const filterTournamentList = (
      loaded as unknown as {
        filterTournamentList?: (
          tournaments: Array<Record<string, unknown>>,
          filters: Record<string, unknown>
        ) => Array<{ slug: string }>;
      }
    ).filterTournamentList;
    assert.equal(typeof filterTournamentList, "function");

    const tournaments = [
      {
        id: "dashboard-still-open-id",
        organizerId: "organizer-id",
        hostSchoolId: null,
        slug: "still-open",
        name: "Still Open",
        description: null,
        location: "Main Gym",
        date: "2027-03-02",
        status: "registration_open",
        gender: "mens",
        region: "west",
        registrationCapacity: 24,
        registrationDeadline: new Date("2027-03-01T17:00:01.000Z"),
        registrationAvailability: {
          capacity: 24,
          deadline: "2027-03-01T17:00:01.000Z",
          registeredCount: 20,
          waitlistCount: 0,
        },
      },
      {
        id: "dashboard-deadline-closed-id",
        organizerId: "organizer-id",
        hostSchoolId: null,
        slug: "deadline-closed",
        name: "Deadline Closed",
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
          registeredCount: 10,
          waitlistCount: 0,
        },
      },
    ];
    const result = filterTournamentList!(tournaments, {
      query: "",
      genderFilter: new Set(),
      regionFilter: new Set(),
      hideArchived: false,
      registrationOpenOnly: true,
      today: "2027-03-01",
      now: "2027-03-01T17:00:00.000Z",
    });

    assert.deepEqual(result.map((tournament) => tournament.slug), [
      "still-open",
    ]);
  });
});
