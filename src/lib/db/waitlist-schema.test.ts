import assert from "node:assert/strict";
import test from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  tournamentWaitlistEntries,
  tournaments,
} from "@/lib/db/schema";

test("tournaments expose optional capacity and a timezone-aware deadline", () => {
  const config = getTableConfig(tournaments);
  const capacity = config.columns.find(
    (column) => column.name === "registration_capacity"
  );
  const deadline = config.columns.find(
    (column) => column.name === "registration_deadline"
  );

  assert.ok(capacity);
  assert.equal(capacity.notNull, false);
  assert.ok(deadline);
  assert.equal(deadline.notNull, false);
  assert.equal(deadline.getSQLType(), "timestamp with time zone");
});

test("waiting entries are unique per tournament and team", () => {
  const config = getTableConfig(tournamentWaitlistEntries);
  const index = config.indexes.find(
    ({ config }) =>
      config.name === "tournament_waitlist_entries_waiting_team_unique"
  );

  assert.ok(index);
  assert.equal(index.config.unique, true);
});
