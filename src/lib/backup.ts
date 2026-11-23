// The app-side reading for a full backup (Phase 19): every table, counted before and after it is
// read so that a table that changed during the read gives no file.
import { BACKUP_APP, BACKUP_FORMAT, BACKUP_TABLES, type BackupFile, type BackupRow, type BackupTable } from "./backupFile";
import { daysBetween, localIsoDate } from "./dates";
import { countRows, isOwner, readWholeTable } from "./db";
import { t } from "../i18n";
import { APP_VERSION } from "../version";

/** The `settings` row that remembers the last backup: `{ at, rows }`. */
export const BACKUP_LAST_KEY = "backup:last";

export interface BackupProgress {
  table: BackupTable;
  rows: number;
}

export class BackupRefused extends Error {
  constructor(public reason: "notOwner" | "empty" | "changed") {
    super(`Backup refused: ${reason}`);
    this.name = "BackupRefused";
  }
}

/**
 * Reads the eight tables in restore order. Each is counted, read, and counted again; a read that
 * differs from the first count, or a second count that does, means rows moved while it ran and
 * throws `BackupRefused("changed")`. `push_subscriptions` and `owners` are never read.
 */
export async function takeBackup(onProgress: (p: BackupProgress) => void, now: Date = new Date()): Promise<{ file: BackupFile; text: string; rows: number }> {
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
    const before = await countRows(name);
    const read = await readWholeTable(name, key, (n) => onProgress({ table: name, rows: n }));
    const after = await countRows(name);
    if (read.length !== before || after !== before) throw new BackupRefused("changed");
    tables[name] = read;
    counts[name] = before;
    rows += before;
  }
  if (tables.species.length === 0 && tables.plants.length === 0) throw new BackupRefused("empty");

  const file: BackupFile = { app: BACKUP_APP, format: BACKUP_FORMAT, version: APP_VERSION, made_at: now.toISOString(), tables, counts };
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
