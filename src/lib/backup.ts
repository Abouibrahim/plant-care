// The app-side reading for a full backup (Phase 19): every table, counted before and after it is
// read so that a table that changed during the read gives no file, under one signed-in session
// from the first request to the last, and checked as the restore will check it.
import { BACKUP_APP, BACKUP_FORMAT, BACKUP_LAST_KEY, BACKUP_TABLES, checkFile, type BackupFile, type BackupRow, type BackupTable } from "./backupFile";
import { daysBetween, localIsoDate } from "./dates";
import { countRows, isOwner, readWholeTable, sessionUserId } from "./db";
import { t } from "../i18n";
import { APP_VERSION } from "../version";

/** The `settings` row that remembers the last backup: `{ at, rows }`. The restore reads it too, to know the project a backup came from. */
export { BACKUP_LAST_KEY };

export interface BackupProgress {
  table: BackupTable;
  rows: number;
}

export class BackupRefused extends Error {
  constructor(public reason: "notOwner" | "empty" | "changed" | "session") {
    super(`Backup refused: ${reason}`);
    this.name = "BackupRefused";
  }
}

/**
 * Reads the eight tables in restore order. Each is counted, read, and counted again; a read that
 * differs from the first count, or a second count that does, means rows moved while it ran and
 * throws `BackupRefused("changed")`. `push_subscriptions` is never read, and `owners` only by the
 * owner check.
 *
 * The session's account is read before the first table and after each table's closing count: with
 * no session, or another account's, it throws `BackupRefused("session")`. Without a session a
 * request goes out under the public key, the policies hide every row, and a table would read 0, 0, 0
 * with its counts in agreement.
 *
 * The finished file must pass the restore's own check (`checkFile`), or it is refused as changed: the
 * tables are read one after the other, so a plant saved after `plants` was read can leave its photo
 * or task in the file without it.
 */
export async function takeBackup(onProgress: (p: BackupProgress) => void, now: Date = new Date()): Promise<{ file: BackupFile; text: string; rows: number }> {
  const user = await sessionUserId();
  if (user === null) throw new BackupRefused("session");

  let owner: boolean | null = null;
  try {
    owner = await isOwner();
  } catch {
    // nothing to say: the read goes on, and the policies decide what it sees
  }
  if (owner === false) throw new BackupRefused("notOwner");

  const tables = {} as Record<BackupTable, BackupRow[]>;
  const counts = {} as Record<BackupTable, number>;
  let rows = 0;
  for (const { name, key } of BACKUP_TABLES) {
    const before = await countRows(name, key);
    const read = await readWholeTable(name, key, (n) => onProgress({ table: name, rows: n }));
    const after = await countRows(name, key);
    // Before the counts are compared: a session lost during this table explains a short read better than "changed".
    if ((await sessionUserId()) !== user) throw new BackupRefused("session");
    if (read.length !== before || after !== before) throw new BackupRefused("changed");
    tables[name] = read;
    counts[name] = before;
    rows += before;
  }
  if (tables.species.length === 0 && tables.plants.length === 0) throw new BackupRefused("empty");

  const file: BackupFile = { app: BACKUP_APP, format: BACKUP_FORMAT, version: APP_VERSION, made_at: now.toISOString(), tables, counts };
  if (!checkFile(file).ok) throw new BackupRefused("changed");
  return { file, text: JSON.stringify(file), rows };
}

/** The Settings line for the last backup: its date and age, warning after 30 days and when there never was one. */
export function lastBackupLine(value: unknown, today: string): { text: string; warn: boolean } {
  const v = value as { at?: unknown; rows?: unknown } | null | undefined;
  const at = typeof v?.at === "string" ? new Date(v.at) : null;
  if (!at || Number.isNaN(at.getTime()) || typeof v?.rows !== "number") return { text: t.backup.none, warn: true };
  const age = Math.max(0, daysBetween(localIsoDate(at), today));
  return { text: t.backup.last(at.toLocaleDateString(), age, v.rows), warn: age > 30 };
}
