/*
 * PoolPlay - Collegiate club volleyball tournament hub
 * Copyright (C) 2026 Andrew Chang
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadPublicHomepageData } from "./homepage-data";

describe("loadPublicHomepageData", () => {
  it("returns both successful dependency results", async () => {
    const user = { email: "player@example.com" };
    const tournaments = [{ id: "tournament-1" }];
    const errors: unknown[] = [];

    const result = await loadPublicHomepageData({
      loadAuthProfile: async () => user,
      loadFeaturedTournaments: async () => tournaments,
      reportError: (...args) => errors.push(args),
    });

    assert.deepEqual(result, { user, tournaments });
    assert.deepEqual(errors, []);
  });

  it("keeps tournaments when authentication fails", async () => {
    const authError = new Error("Supabase unavailable");
    const tournaments = [{ id: "tournament-1" }];
    const errors: unknown[] = [];

    const result = await loadPublicHomepageData({
      loadAuthProfile: async () => {
        throw authError;
      },
      loadFeaturedTournaments: async () => tournaments,
      reportError: (...args) => errors.push(args),
    });

    assert.deepEqual(result, { user: null, tournaments });
    assert.deepEqual(errors, [["auth", authError]]);
  });

  it("keeps the user when tournament loading fails", async () => {
    const user = { email: "player@example.com" };
    const tournamentError = new Error("Database unavailable");
    const errors: unknown[] = [];

    const result = await loadPublicHomepageData({
      loadAuthProfile: async () => user,
      loadFeaturedTournaments: async () => {
        throw tournamentError;
      },
      reportError: (...args) => errors.push(args),
    });

    assert.deepEqual(result, { user, tournaments: [] });
    assert.deepEqual(errors, [["tournaments", tournamentError]]);
  });

  it("returns a renderable fallback when both dependencies fail", async () => {
    const authError = new Error("Supabase unavailable");
    const tournamentError = new Error("Database unavailable");
    const errors: unknown[] = [];

    const result = await loadPublicHomepageData({
      loadAuthProfile: async () => {
        throw authError;
      },
      loadFeaturedTournaments: async () => {
        throw tournamentError;
      },
      reportError: (...args) => errors.push(args),
    });

    assert.deepEqual(result, { user: null, tournaments: [] });
    assert.deepEqual(errors, [
      ["auth", authError],
      ["tournaments", tournamentError],
    ]);
  });
});
