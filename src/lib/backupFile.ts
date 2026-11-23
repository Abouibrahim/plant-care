// The shape of a backup file, its check and the restore (Phase 19). Type-only imports and erasable
// syntax only: the restore script (scripts/restore.mjs) imports this file with Node as
// "../src/lib/backupFile.ts".

export const BACKUP_APP = "plant-care";
export const BACKUP_FORMAT = 1;

export type BackupTable = "species" | "plants" | "photos" | "tasks" | "questions" | "planting_checks" | "settings" | "weather_days";

/** The tables a backup holds, in the order a restore inserts them (parents before children), each with its key column. */
export const BACKUP_TABLES: ReadonlyArray<{ name: BackupTable; key: "id" | "key" | "day" }> = [
  { name: "species", key: "id" },
  { name: "plants", key: "id" },
  { name: "photos", key: "id" },
  { name: "tasks", key: "id" },
  { name: "questions", key: "id" },
  { name: "planting_checks", key: "id" },
  { name: "settings", key: "key" },
  { name: "weather_days", key: "day" },
];

export type BackupRow = Record<string, unknown>;

export interface BackupFile {
  app: typeof BACKUP_APP;
  format: typeof BACKUP_FORMAT;
  version: string;
  made_at: string;
  tables: Record<BackupTable, BackupRow[]>;
  counts: Record<BackupTable, number>;
}

/** `plant-care-backup-2026-11-13.json` (the download) or `.txt` (the share). */
export function backupFileName(day: string, ext: "json" | "txt"): string {
  return `plant-care-backup-${day}.${ext}`;
}

// ---- the check and the restore ----------------------------------------------
// Shared by scripts/restore.mjs, which hands in the service client of the new project, and the tests,
// which hand in the in-memory one. The texts are English: the script is run by hand on a computer.

/** A fault of the file, or of the project it would go into; `table` names the table it is in. */
export interface FileProblem {
  table?: BackupTable;
  message: string;
}

/** The references the schema's foreign keys make, which the file must resolve within itself. */
const REFERENCES: ReadonlyArray<{ table: BackupTable; column: string; parent: BackupTable }> = [
  { table: "plants", column: "species_id", parent: "species" },
  { table: "photos", column: "plant_id", parent: "plants" },
  { table: "tasks", column: "plant_id", parent: "plants" },
  { table: "questions", column: "plant_id", parent: "plants" },
  { table: "planting_checks", column: "species_id", parent: "species" },
];

/** The tables only the grower's own work fills: a target holding a row of its own in one is not a new project. */
const CORE_TABLES: ReadonlySet<BackupTable> = new Set<BackupTable>(["species", "plants", "photos", "tasks", "questions", "planting_checks"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "1 row", "2 rows". */
export function rowsText(n: number): string {
  return n === 1 ? "1 row" : `${n} rows`;
}

function problemText(p: FileProblem): string {
  return p.table ? `${p.table}: ${p.message}` : p.message;
}

/**
 * Checks a parsed backup file before any project is read: the app and the format, the eight tables,
 * each count against its rows, no key twice in a table, and every reference resolving inside the
 * file (each plant's species, each photo's, task's and question's plant, each check's species).
 * One problem per fault.
 */
export function checkFile(raw: unknown): { ok: true; file: BackupFile } | { ok: false; problems: FileProblem[] } {
  if (!isRecord(raw)) return { ok: false, problems: [{ message: "The file is not a backup: it holds no JSON object." }] };
  const problems: FileProblem[] = [];
  if (raw.app !== BACKUP_APP) problems.push({ message: "The file is not a Plant Care backup." });
  if (raw.format !== BACKUP_FORMAT) {
    const format = raw.format === undefined ? "none" : JSON.stringify(raw.format);
    problems.push({ message: `The file is in format ${format}; this restore reads format ${BACKUP_FORMAT}.` });
  }
  const tables = isRecord(raw.tables) ? raw.tables : null;
  const counts = isRecord(raw.counts) ? raw.counts : null;
  if (!tables) problems.push({ message: "The file holds no tables." });
  if (!counts) problems.push({ message: "The file holds no counts." });

  if (tables) {
    // Each table's keys, for the references after.
    const keys = new Map<BackupTable, Set<string>>();
    for (const { name, key } of BACKUP_TABLES) {
      const rows = tables[name];
      if (!Array.isArray(rows)) {
        problems.push({ table: name, message: "missing from the file" });
        continue;
      }
      const count = counts?.[name];
      if (counts && count !== rows.length) {
        problems.push({ table: name, message: typeof count === "number" ? `the count says ${count} but the file holds ${rowsText(rows.length)}` : "no count in the file" });
      }
      const seen = new Map<string, number>();
      let keyless = 0;
      for (const row of rows) {
        const value = isRecord(row) ? row[key] : undefined;
        if (typeof value === "string" && value !== "") seen.set(value, (seen.get(value) ?? 0) + 1);
        else keyless += 1;
      }
      if (keyless > 0) problems.push({ table: name, message: `${rowsText(keyless)} with no ${key}` });
      for (const [value, times] of seen) if (times > 1) problems.push({ table: name, message: `the ${key} ${value} is there ${times} times` });
      keys.set(name, new Set(seen.keys()));
    }

    for (const { table, column, parent } of REFERENCES) {
      const rows = tables[table];
      const parents = keys.get(parent);
      if (!Array.isArray(rows) || !parents) continue;
      const dangling = new Map<string, number>();
      for (const row of rows) {
        if (!isRecord(row)) continue;
        const ref = row[column];
        if (typeof ref === "string" && parents.has(ref)) continue;
        dangling.set(String(ref), (dangling.get(String(ref)) ?? 0) + 1);
      }
      for (const [ref, n] of dangling) problems.push({ table, message: `${rowsText(n)} with ${column} ${ref}, which is not in ${parent}` });
    }
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, file: raw as unknown as BackupFile };
}

/** The client the restore needs: the service client, or the in-memory one in tests. */
export interface RestoreClient {
  from(table: string): unknown;
}

/** A query's error as postgrest-js shapes it: a fetch that failed has its cause in `details`, and PostgREST may add a `hint`. */
interface AnswerError {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

/** What a query answers, in supabase-js and in the in-memory client alike. */
interface Answer {
  data: unknown;
  error: AnswerError | null;
}

const ERROR_LINE_MAX = 300;

/**
 * A failure on one line: its message, the first "Caused by" line of its details (where a failed fetch
 * names ENOTFOUND or ECONNREFUSED) and its hint, joined by "; ", every run of whitespace made one
 * space, and the whole cut at 300 characters, so that an HTML error page stays one short line. Takes a
 * query's error, a thrown one, or anything else.
 */
export function errorLine(error: unknown): string {
  const parts: string[] = [];
  const add = (value: unknown) => {
    const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
    if (text !== "") parts.push(text);
  };
  if (error instanceof Error) add(error.message);
  else if (isRecord(error)) {
    add(error.message);
    if (typeof error.details === "string") add(error.details.split("\n").find((line) => line.trimStart().startsWith("Caused by")));
    add(error.hint);
  } else if (error !== null && error !== undefined) add(String(error));
  const line = parts.join("; ");
  if (line === "") return "no reason given";
  return line.length > ERROR_LINE_MAX ? `${line.slice(0, ERROR_LINE_MAX - 1)}…` : line;
}

/** The part of a table's query builder the check and the restore use. `db.from()` is cast to it, so no supabase type is imported. */
interface TableQuery {
  select(columns: string): ReadQuery;
  upsert(rows: BackupRow[], options: { onConflict: string; ignoreDuplicates: boolean }): PromiseLike<Answer>;
}

interface ReadQuery extends PromiseLike<Answer> {
  order(column: string, options: { ascending: boolean }): ReadQuery;
  gt(column: string, value: string): ReadQuery;
  eq(column: string, value: string): ReadQuery;
  limit(count: number): ReadQuery;
}

function query(db: RestoreClient, table: BackupTable): TableQuery {
  return db.from(table) as TableQuery;
}

/** One table of the target beside the file. */
export interface TargetReport {
  table: BackupTable;
  /** The table's rows in the file. */
  inFile: number;
  /** The rows the target holds. */
  inTarget: number;
  /** The file's keys the target already holds. */
  already: number;
  /** The target's keys that are not in the file. */
  foreign: number;
}

const PAGE = 1000;
const CHUNK = 200;

/** The codes of a read that names a column the table lacks: Postgres's own (undefined_column), and PostgREST's from its schema cache. */
const MISSING_COLUMN: ReadonlySet<string> = new Set(["42703", "PGRST204"]);

/** Every key a table of the target holds, read 1,000 at a time in key order. */
async function readKeys(db: RestoreClient, table: BackupTable, key: string): Promise<Set<string>> {
  const keys = new Set<string>();
  let last: string | null = null;
  for (;;) {
    let q = query(db, table).select(key).order(key, { ascending: true });
    if (last !== null) q = q.gt(key, last);
    const { data, error } = await q.limit(PAGE);
    if (error) throw new Error(`${table}: the target's keys could not be read: ${errorLine(error)}`);
    const rows = (data ?? []) as BackupRow[];
    for (const row of rows) keys.add(String(row[key]));
    if (rows.length < PAGE) return keys;
    last = String(rows[rows.length - 1][key]);
  }
}

interface Inspected {
  report: TargetReport;
  key: string;
  /** The keys the target held when it was read. */
  present: Set<string>;
}

/** The `settings` row the phone writes once a backup's file is saved: `{ at, rows }`, `at` being the file's `made_at`. */
export const BACKUP_LAST_KEY = "backup:last";

/**
 * Whether the target took this backup or a later one: its `backup:last` row is dated at or after the
 * file's `made_at`. The phone writes that row after the file is made, so the file itself holds an
 * older one, or none, and so does a new project a restore filled or stopped part way in. Only the
 * project the backup came from, or one in use since, holds this backup's row or a later one.
 */
async function tookThisBackup(db: RestoreClient, file: BackupFile): Promise<boolean> {
  const made = Date.parse(file.made_at);
  if (Number.isNaN(made)) return false;
  const { data, error } = await query(db, "settings").select("key,value").eq("key", BACKUP_LAST_KEY).limit(1);
  if (error) throw new Error(`settings: the target's ${BACKUP_LAST_KEY} row could not be read: ${errorLine(error)}`);
  const value = ((data ?? []) as BackupRow[])[0]?.value;
  const at = isRecord(value) && typeof value.at === "string" ? Date.parse(value.at) : Number.NaN;
  return !Number.isNaN(at) && at >= made;
}

async function inspect(db: RestoreClient, file: BackupFile): Promise<{ tables: Inspected[]; problems: FileProblem[]; inUse: boolean }> {
  const tables: Inspected[] = [];
  const problems: FileProblem[] = [];
  for (const { name, key } of BACKUP_TABLES) {
    const rows = file.tables[name];
    const columns = new Set<string>([key]);
    for (const row of rows) for (const column of Object.keys(row)) columns.add(column);
    const probe = await query(db, name).select([...columns].join(",")).limit(0);
    if (probe.error) {
      const code = probe.error.code ?? "";
      if (code === "") {
        // No Postgres or PostgREST code: the request never reached a table (no network, a key the gateway
        // refuses, an HTML error page). Every other table would fail the same way, each after its own
        // retries, so the check stops here and says it once.
        problems.push({ message: `The target could not be read: ${errorLine(probe.error)}` });
        return { tables, problems, inUse: false };
      }
      // Only an answer that names a missing column says the table lacks one; any other coded answer (no
      // such table, permission denied) is a table that could not be read.
      const lacks = MISSING_COLUMN.has(code);
      problems.push({ table: name, message: `${lacks ? "the target lacks a column of the file" : "the target could not be read"}: ${errorLine(probe.error)}` });
      continue;
    }
    const present = await readKeys(db, name, key);
    let already = 0;
    for (const row of rows) if (present.has(String(row[key]))) already += 1;
    const foreign = present.size - already;
    if (foreign > 0 && CORE_TABLES.has(name)) problems.push({ table: name, message: `the target holds ${rowsText(foreign)} of its own, not in the file` });
    tables.push({ report: { table: name, inFile: rows.length, inTarget: present.size, already, foreign }, key, present });
  }
  // Asked only of a settings table that could be read; the refusal goes first, since it explains the rest.
  const inUse = tables.some((t) => t.report.table === "settings") && (await tookThisBackup(db, file));
  if (inUse) {
    problems.unshift({
      message: "The target took this backup or a later one (its backup:last row says so): it is a project in use, not a new one. Check RESTORE_SUPABASE_URL in .env.restore.",
    });
  }
  return { tables, problems, inUse };
}

/** What the check found: each table read beside the file, the problems, and whether the target is a project in use. */
export interface TargetCheck {
  reports: TargetReport[];
  problems: FileProblem[];
  /** The target's `backup:last` row is dated at or after the file: it took this backup or a later one. */
  inUse: boolean;
}

/**
 * Sets the target beside a file `checkFile` accepted, table by table: the table must take the file's
 * columns (a read of them that asks for no rows), and its keys give the file's rows already there and
 * the rows of its own. A core table with rows of its own marks a project with data of its own, and a
 * `backup:last` row dated at or after the file marks the project the backup came from, even when
 * every row it holds is in the file. A failure with no Postgres or PostgREST code ends the check at
 * that table, with one problem.
 */
export async function checkTarget(db: RestoreClient, file: BackupFile): Promise<TargetCheck> {
  const { tables, problems, inUse } = await inspect(db, file);
  return { reports: tables.map((t) => t.report), problems, inUse };
}

/**
 * Puts a file `checkFile` accepted into the target, in `BACKUP_TABLES` order (parents before children).
 * It refuses on any problem `checkTarget` finds, then inserts the rows whose key the target lacks, 200
 * at a time, never updating a row, and reads each table's keys back to see every row of the file
 * there. A run stopped part way is simply run again. Returns the reports, with each table's rows after.
 */
export async function restoreInto(db: RestoreClient, file: BackupFile, log: (line: string) => void): Promise<TargetReport[]> {
  const { tables, problems } = await inspect(db, file);
  if (problems.length > 0) throw new Error(`The target cannot take this file: ${problems.map(problemText).join("; ")}`);
  const reports: TargetReport[] = [];
  for (const { report, key, present } of tables) {
    const name = report.table;
    const missing = file.tables[name].filter((row) => !present.has(String(row[key])));
    let written = 0;
    for (let start = 0; start < missing.length; start += CHUNK) {
      const chunk = missing.slice(start, start + CHUNK);
      let failure: string | null = null;
      try {
        // `on conflict do nothing`: a row the target holds is never updated.
        const { error } = await query(db, name).upsert(chunk, { onConflict: key, ignoreDuplicates: true });
        if (error) failure = errorLine(error);
      } catch (thrown) {
        failure = errorLine(thrown);
      }
      if (failure !== null) throw new Error(`${name}: the write failed after ${written} of its ${missing.length} rows: ${failure}`);
      written += chunk.length;
    }
    const after = await readKeys(db, name, key);
    const absent = file.tables[name].filter((row) => !after.has(String(row[key]))).length;
    if (absent > 0) throw new Error(`${name}: ${rowsText(absent)} of the file not in the target after the write`);
    log(`${name}: ${written} written, ${report.already} already there`);
    reports.push({ ...report, inTarget: after.size });
  }
  return reports;
}

/** The one statement that empties the eight tables, for a project that should have been empty. */
export const EMPTY_ALL_SQL = "truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;";

function ownCoreRows(reports: ReadonlyArray<TargetReport>): boolean {
  return reports.some((r) => r.foreign > 0 && CORE_TABLES.has(r.table));
}

function fileCoreRows(reports: ReadonlyArray<TargetReport>): boolean {
  return reports.some((r) => r.already > 0 && CORE_TABLES.has(r.table));
}

/**
 * The warning that takes the place of the statement to empty the project when a core table holds rows
 * of its own and a core table already holds rows of the file: a new project holds neither beside the
 * other, and the project the backup was taken from holds both as soon as it gains a row. Null otherwise.
 */
export function sourceWarning(reports: ReadonlyArray<TargetReport>): string | null {
  return ownCoreRows(reports) && fileCoreRows(reports)
    ? "The target holds rows of its own beside rows of this file: it may be the project the backup was taken from. Check the Target line."
    : null;
}

/**
 * The statement that empties the project, for a refusal where a core table holds rows of its own and no
 * core table holds a row of the file: the check saw data that is not this backup's, in a project that
 * should have been empty. A table that lacks a column or could not be read (no such table, a wrong key,
 * no network) has no report, so it never brings the line: emptying would not mend it, and what that
 * project holds was never seen. Rows of the file beside the project's own bring `sourceWarning` instead.
 */
export function emptyAllHint(reports: ReadonlyArray<TargetReport>): string | null {
  return ownCoreRows(reports) && !fileCoreRows(reports) ? `If this project should be empty, run in its SQL editor: ${EMPTY_ALL_SQL}` : null;
}

/**
 * The one line that follows a refused check, or null: nothing for a project in use, which must never be
 * invited to be emptied; the warning when it may be the project the backup came from; the statement
 * that empties it otherwise, when it holds rows of its own.
 */
export function afterRefusal(check: Pick<TargetCheck, "reports" | "inUse">): string | null {
  if (check.inUse) return null;
  return sourceWarning(check.reports) ?? emptyAllHint(check.reports);
}

/** Whether the text holds a control character: U+0000 to U+001F, or U+007F. */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** The role a legacy Supabase key names, a JWT whose middle part is base64url JSON, or null when it is not one or cannot be decoded. */
function legacyKeyRole(key: string): string | null {
  const parts = key.split(".");
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload: unknown = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return isRecord(payload) && typeof payload.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

/**
 * The line that refuses the key of .env.restore before any request, or null. It never quotes the key.
 *
 * - A control character (U+0000 to U+001F, U+007F). A quoted value may span lines in that file, and the
 *   fetch's header check refuses a line break or a NUL with an error that quotes the key whole. A key
 *   never holds one.
 * - The publishable key (`sb_publishable_…`), or a legacy key whose role is `anon`: the likeliest slip.
 *   On a project whose tables are granted to anon it would read every table as empty and end on
 *   errors a second run cannot mend. A key that cannot be decoded is passed on: the server decides.
 */
export function keyProblem(key: string): string | null {
  if (hasControlCharacter(key)) return "RESTORE_SERVICE_ROLE_KEY in .env.restore holds a line break, a tab or another control character: put the key alone on one line";
  if (key.startsWith("sb_publishable_") || legacyKeyRole(key) === "anon") {
    return "RESTORE_SERVICE_ROLE_KEY in .env.restore holds the publishable (anon) key, which cannot write the tables: put the secret key there (sb_secret_…, or the service_role key on an older project)";
  }
  return null;
}

/**
 * What is left after a restore: steps 5 to 8 of the guide's "Restoring a backup", in substance. They
 * follow the design's sequence, except that step 5 points to the guide's own step for the owners row
 * and step 6 names the key each of the two key variables takes.
 */
export const AFTER_RESTORE_STEPS: string[] = [
  '5. Create the account (Authentication → Users), insert its owners row as in docs/USER-GUIDE.md, chapter 15, "A new installation", step 2, and turn sign-ups off.',
  "6. In Vercel, set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (the secret key), VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (the publishable key) and OWNER_USER_ID to the new project and account, then redeploy.",
  "7. On the phone, tap Reload and sign in. Then go to Settings → Reminders and tap Turn off, then Turn on: the card reads On already, from the phone's own subscription, but the new project holds none until it is turned on again.",
  "8. Point .env.local at the new project for work on a computer.",
];
