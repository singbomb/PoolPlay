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

type HomepageDataSource = "auth" | "tournaments";

type HomepageDataOptions<User, Tournament> = {
  loadAuthProfile: () => Promise<User | null>;
  loadFeaturedTournaments: () => Promise<Tournament[]>;
  reportError?: (source: HomepageDataSource, error: unknown) => void;
};

function reportHomepageError(source: HomepageDataSource, error: unknown) {
  console.error(`[homepage] Failed to load ${source}`, error);
}

export async function loadPublicHomepageData<User, Tournament>({
  loadAuthProfile,
  loadFeaturedTournaments,
  reportError = reportHomepageError,
}: HomepageDataOptions<User, Tournament>): Promise<{
  user: User | null;
  tournaments: Tournament[];
}> {
  const [authResult, tournamentsResult] = await Promise.allSettled([
    Promise.resolve().then(loadAuthProfile),
    Promise.resolve().then(loadFeaturedTournaments),
  ]);

  if (authResult.status === "rejected") {
    reportError("auth", authResult.reason);
  }
  if (tournamentsResult.status === "rejected") {
    reportError("tournaments", tournamentsResult.reason);
  }

  return {
    user: authResult.status === "fulfilled" ? authResult.value : null,
    tournaments:
      tournamentsResult.status === "fulfilled" ? tournamentsResult.value : [],
  };
}
