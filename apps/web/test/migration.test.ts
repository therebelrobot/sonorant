// S4.3 tests: the local-store migration prompt decision and copy (TDD §7.2).

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ACK_STORAGE_KEY,
  MIGRATION_COPY,
  ROLLBACK_SAFE_FROM,
  acknowledgeMigration,
  acknowledgedMigrations,
  migrationKey,
  needsMigrationPrompt,
  pendingMigrationVersions,
  storedSchemaVersions,
} from "../src/store/migration.ts";

function fakeScope() {
  const store = new Map();
  return {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
    store,
  };
}

test("storedSchemaVersions collects distinct finite versions ascending", () => {
  const sessions = [
    { schema_version: 2 },
    { schema_version: 1 },
    { schema_version: 2 },
    { schema_version: "1" },
    {},
  ];
  assert.deepEqual(storedSchemaVersions(sessions), [1, 2]);
  assert.deepEqual(storedSchemaVersions([]), []);
});

test("current schema version needs no migration prompt", () => {
  const sessions = [{ schema_version: 1 }];
  assert.equal(needsMigrationPrompt(sessions, { currentVersion: 1 }), false);
  assert.deepEqual(pendingMigrationVersions(sessions, { currentVersion: 1 }), []);
});

test("an older stored schema version needs the prompt", () => {
  const sessions = [{ schema_version: 1 }, { schema_version: 0 }];
  assert.equal(needsMigrationPrompt(sessions, { currentVersion: 2, rollbackSafeFrom: [] }), true);
  assert.deepEqual(pendingMigrationVersions(sessions, { currentVersion: 2, rollbackSafeFrom: [] }), [0, 1]);
});

test("a rollback-safe version does not prompt", () => {
  const sessions = [{ schema_version: 1 }];
  assert.equal(
    needsMigrationPrompt(sessions, { currentVersion: 2, rollbackSafeFrom: [1] }),
    false,
  );
});

test("an acknowledged migration does not prompt again", () => {
  const sessions = [{ schema_version: 0 }];
  assert.equal(
    needsMigrationPrompt(sessions, {
      currentVersion: 1,
      acknowledged: [migrationKey(0, 1)],
    }),
    false,
  );
});

test("acknowledgeMigration records the key in localStorage", () => {
  const scope = fakeScope();
  assert.deepEqual(acknowledgedMigrations(scope), []);
  const key = acknowledgeMigration(0, 1, scope);
  assert.equal(key, "0->1");
  assert.deepEqual(acknowledgedMigrations(scope), ["0->1"]);
  const stored = JSON.parse(scope.store.get(ACK_STORAGE_KEY));
  assert.deepEqual(stored, ["0->1"]);

  acknowledgeMigration(1, 2, scope);
  assert.deepEqual(acknowledgedMigrations(scope), ["0->1", "1->2"]);
});

test("acknowledgedMigrations tolerates missing or broken storage", () => {
  assert.deepEqual(acknowledgedMigrations({}), []);
  const broken = { localStorage: { getItem: () => "{not json" } };
  assert.deepEqual(acknowledgedMigrations(broken), []);
});

test("migration copy matches the S4.3 contract", () => {
  assert.equal(MIGRATION_COPY.heading, "This update changes how history is stored");
  assert.equal(
    MIGRATION_COPY.body,
    "The previous version of the app will not be able to open it. Export a backup first if you may need to go back.",
  );
  assert.equal(MIGRATION_COPY.backupAction, "Export a backup");
  assert.equal(MIGRATION_COPY.continueAction, "Continue");
  assert.deepEqual(ROLLBACK_SAFE_FROM, []);
});
