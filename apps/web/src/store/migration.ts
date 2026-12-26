// Local-store schema migration prompt (TDD §7.2, phase 6 S4.3).
//
// A schema change the immediately previous release cannot read must be
// preceded by an archive export prompt (TDD §7.2, §10). Forward-only,
// expand/contract changes the previous release can still read are
// rollback-safe and do not prompt.

import { SCHEMA_VERSION } from "./schema.ts";

export const MIGRATION_COPY = {
  heading: "This update changes how history is stored",
  body: "The previous version of the app will not be able to open it. Export a backup first if you may need to go back.",
  passphraseLabel: "Backup passphrase",
  passphraseHelp:
    "You will need this passphrase to open the backup file. There is no way to recover it.",
  backupAction: "Export a backup",
  continueAction: "Continue",
  backupSaved: "Backup saved to your device. You can continue when you are ready.",
  backupNeedsPassphrase: "Enter a passphrase to encrypt the backup.",
  backupFailed: "Could not save a backup. Nothing was changed; you can try again.",
};

/** Stored schema versions the immediately previous release can still read. */
export const ROLLBACK_SAFE_FROM: readonly number[] = [];

export const ACK_STORAGE_KEY = "sonorant.migration.acknowledged";

export function migrationKey(fromVersion: number, toVersion: number) {
  return `${fromVersion}->${toVersion}`;
}

/** The distinct stored `schema_version` values on session rows, ascending. */
export function storedSchemaVersions(
  sessions: Array<{ schema_version?: unknown }> | null | undefined,
): number[] {
  const versions = new Set<number>();
  for (const session of sessions ?? []) {
    const version = session?.schema_version;
    if (typeof version === "number" && Number.isFinite(version)) versions.add(version);
  }
  return [...versions].sort((a, b) => a - b);
}

/** Migration keys the member has already continued past. */
export function acknowledgedMigrations(scope: any = globalThis): string[] {
  try {
    const raw = scope?.localStorage?.getItem(ACK_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** Record that the member chose Continue for this stored-version migration. */
export function acknowledgeMigration(
  fromVersion: number,
  toVersion: number,
  scope: any = globalThis,
): string {
  const key = migrationKey(fromVersion, toVersion);
  const next = new Set(acknowledgedMigrations(scope));
  next.add(key);
  try {
    scope?.localStorage?.setItem(ACK_STORAGE_KEY, JSON.stringify([...next].sort()));
  } catch {
    // Storage can be unavailable; the prompt then shows again next time.
  }
  return key;
}

/**
 * The stored schema versions that still need the S4.3 export prompt before the
 * app uses or migrates the store.
 */
export function pendingMigrationVersions(
  sessions: Array<{ schema_version?: unknown }> | null | undefined,
  {
    currentVersion = SCHEMA_VERSION,
    rollbackSafeFrom = ROLLBACK_SAFE_FROM,
    acknowledged = [],
  }: {
    currentVersion?: number;
    rollbackSafeFrom?: readonly number[];
    acknowledged?: string[];
  } = {},
): number[] {
  const pending: number[] = [];
  for (const version of storedSchemaVersions(sessions)) {
    const needed =
      version < currentVersion &&
      !rollbackSafeFrom.includes(version) &&
      !acknowledged.includes(migrationKey(version, currentVersion));
    if (needed) pending.push(version);
  }
  return pending;
}

export function needsMigrationPrompt(
  sessions: Array<{ schema_version?: unknown }> | null | undefined,
  options: {
    currentVersion?: number;
    rollbackSafeFrom?: readonly number[];
    acknowledged?: string[];
  } = {},
): boolean {
  return pendingMigrationVersions(sessions, options).length > 0;
}
