// The backup file's check and the restore (src/lib/backupFile.ts) over the in-memory tables with the
// schema's foreign keys on, and scripts/restore.mjs run with Node itself.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeClient, makeDb, makeState, resetState, sharedState, type MockDb, type MockState, type QueryInfo, type Row } from "./mockdb";
import {
  AFTER_RESTORE_STEPS,
  BACKUP_TABLES,
  EMPTY_ALL_SQL,
  afterRefusal,
  checkFile,
  checkTarget,
  emptyAllHint,
  errorLine,
  keyProblem,
  restoreInto,
  sourceWarning,
  type BackupFile,
  type RestoreClient,
} from "../src/lib/backupFile";

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  const auth = { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) };
  return { supabase: { ...makeDb(sharedState), auth }, PHOTOS_BUCKET: "photos", supabaseConfigured: true };
});

const { takeBackup } = await import("../src/lib/backup");

const pad = (n: number) => String(n).padStart(5, "0");
const CORE = ["species", "plants", "photos", "tasks", "questions", "planting_checks"] as const;

/** The source garden, written through the in-memory builder so every row has the columns the database gives it. */
async function seed(tasks = 4): Promise<void> {
  const db = makeDb(sharedState);
  sharedState.owners.push({ user_id: "u1" });
  await db.from("species").insert([
    {
      id: "sp1",
      scientific_name: "Olea europaea",
      cultivar: "Chemlali",
      common_names: { en: ["Olive"], fr: ["Olivier"], ar: ["زيتون"] },
      care_calendar: [{ type: "water", months: [6, 7, 8], every_days: 7, litres: 40 }],
      confirmed: true,
    },
    { id: "sp2", scientific_name: "Prunus persica", common_names: { en: ["Peach"], fr: ["Pêcher"], ar: [] }, care_calendar: [] },
  ]);
  await db.from("plants").insert([
    { id: "p1", species_id: "sp1", tag: "OL-1", site: "farm", zone: "Row 3" },
    { id: "p2", species_id: "sp2", tag: "PE-1", site: "backyard", planted_on: "2025-03-01" },
  ]);
  await db.from("photos").insert([
    { id: "ph1", plant_id: "p1", storage_path: "p1/1.jpg", kind: "identify", ai_result: { candidates: [{ name: "Olea europaea" }] } },
    { id: "ph2", plant_id: "p2", storage_path: "p2/1.jpg", kind: "diagnose" },
  ]);
  await db.from("tasks").insert(
    Array.from({ length: tasks }, (_, i) => ({ id: `t-${pad(i)}`, plant_id: i % 2 === 0 ? "p1" : "p2", type: "water", rule_key: `water:6-7-8:any:${i + 1}`, due_on: "2026-11-13", title: "Water (40 L)" })),
  );
  await db.from("questions").insert({ id: "q1", plant_id: "p1", thread_id: "q1", question: "Why are the leaves yellow?", answer: { text: "Too much water." } });
  await db.from("planting_checks").insert({ id: "c1", species_id: "sp2", site: "backyard", result: { verdict: "plant" } });
  await db.from("settings").insert([
    { key: "lang", value: "en" },
    { key: "zones", value: { farm: ["Row 3"], backyard: [] } },
    { key: "derja:words", value: [{ term: "olive", derja: "زيتون", kind: "plant" }] },
  ]);
  await db.from("weather_days").insert([
    { day: "2026-11-12", tmax: 22, rain_mm: 4 },
    { day: "2026-11-13", tmax: 21, rain_mm: 0 },
  ]);
  await db.from("push_subscriptions").insert({ id: "ps1", endpoint: "https://push.test/1", p256dh: "device-key", auth: "device-secret" });
}

/** The backup of the source as the script reads it: the file's text, parsed and checked. */
async function backupFile(): Promise<BackupFile> {
  const { text } = await takeBackup(() => {});
  const checked = checkFile(JSON.parse(text));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.file;
}

function byKey(rows: Row[], key: string): Row[] {
  return [...rows].sort((a, b) => (String(a[key]) < String(b[key]) ? -1 : 1));
}

/** What a failed read answers, as postgrest-js shapes it. */
interface ReadError {
  code?: string;
  message: string;
  details?: string;
  hint?: string;
}

/** A client over `state` whose every read fails with `error(table)`, before any row is looked at; `asked` takes each table asked. */
function unreadable(state: MockState, error: (table: string) => ReadError, asked: string[] = []): RestoreClient {
  const db = makeDb(state);
  return {
    from(table: string) {
      return Object.assign(db.from(table), {
        limit: () => {
          asked.push(table);
          return Promise.resolve({ data: null, error: error(table) });
        },
      });
    },
  };
}

/** The source's eight tables, copied: the project the backup was taken from, as a target named by mistake. */
function sourceCopy(): MockState {
  return makeState(Object.fromEntries(BACKUP_TABLES.map(({ name }) => [name, structuredClone(sharedState[name])])));
}

/** A client over `state` that records every write. */
function recording(state: MockState, writes: QueryInfo[]) {
  return makeClient(state, {
    foreignKeys: true,
    onQuery: (q) => {
      if (q.op !== "select") writes.push(q);
    },
  });
}

const TRUNCATE_LINE = `If this project should be empty, run in its SQL editor: ${EMPTY_ALL_SQL}`;
const SOURCE_WARNING = "The target holds rows of its own beside rows of this file: it may be the project the backup was taken from. Check the Target line.";

/** A client over `db` whose read of `table`'s columns answers as PostgREST does for a column it lacks: 42703, even for no rows. */
function lackingColumn(db: MockDb, table: string, column: string): RestoreClient {
  return {
    from(name: string) {
      const builder = db.from(name);
      if (name !== table) return builder;
      const limit = builder.limit.bind(builder);
      return Object.assign(builder, {
        limit: (n: number) => (n === 0 ? Promise.resolve({ data: null, error: { code: "42703", message: `column ${table}.${column} does not exist` } }) : limit(n)),
      });
    },
  };
}

/** A client over `state` whose second write to `tasks` fails, as a dropped connection would. */
function failingOnSecondTasksWrite(state: MockState) {
  let writes = 0;
  return makeClient(state, {
    foreignKeys: true,
    onQuery: (q) => {
      if (q.table !== "tasks" || q.op !== "upsert") return;
      writes += 1;
      if (writes === 2) throw new Error("connection reset");
    },
  });
}

beforeEach(() => {
  resetState(sharedState);
});

describe("restoreInto", () => {
  it("puts every row of the backup into an empty project, parents before children", async () => {
    await seed();
    const file = await backupFile();
    const target = makeState();
    const lines: string[] = [];
    const reports = await restoreInto(makeClient(target, { foreignKeys: true }), file, (line) => lines.push(line));

    for (const { name, key } of BACKUP_TABLES) expect(byKey(target[name], key)).toEqual(byKey(sharedState[name], key));
    expect(target.push_subscriptions).toEqual([]);
    expect(target.owners).toEqual([]);
    expect(lines).toEqual(BACKUP_TABLES.map(({ name }) => `${name}: ${sharedState[name].length} written, 0 already there`));
    expect(reports.map((r) => [r.table, r.inTarget, r.already])).toEqual(BACKUP_TABLES.map(({ name }) => [name, sharedState[name].length, 0]));
  });

  it("stops at a failed write, naming the table and its rows written so far; run again, it finishes with every row once", async () => {
    await seed(250);
    const file = await backupFile();
    const target = makeState();
    await expect(restoreInto(failingOnSecondTasksWrite(target), file, () => {})).rejects.toThrow(/^tasks: .*200.*connection reset/);
    expect(target.tasks).toHaveLength(200);
    expect(target.questions).toEqual([]);

    const lines: string[] = [];
    await restoreInto(makeClient(target, { foreignKeys: true }), file, (line) => lines.push(line));
    for (const { name, key } of BACKUP_TABLES) expect(byKey(target[name], key)).toEqual(byKey(sharedState[name], key));
    expect(lines).toContain("species: 0 written, 2 already there");
    expect(lines).toContain("tasks: 50 written, 200 already there");
  });

  it("keeps the rows the app wrote before the restore, and run again after a stop mid-table brings in each other row once", async () => {
    await seed(250);
    const file = await backupFile();
    const lang = { key: "lang", value: "fr", updated_at: "2026-11-13T06:00:00.000Z" };
    const started = { key: "daily:started", value: { at: "2026-11-13T05:00:00.000Z" }, updated_at: "2026-11-13T05:00:00.000Z" };
    const day = { day: "2026-11-12", tmax: 19, rain_mm: 12, spray: [], forecast: false, skipped: 2, fetched_at: "2026-11-13T05:00:01.000Z" };
    const target = makeState({ settings: [{ ...lang }, { ...started }], weather_days: [{ ...day }] });

    await expect(restoreInto(failingOnSecondTasksWrite(target), file, () => {})).rejects.toThrow("connection reset");
    const lines: string[] = [];
    await restoreInto(makeClient(target, { foreignKeys: true }), file, (line) => lines.push(line));

    expect(target.settings.find((r) => r.key === "lang")).toEqual(lang);
    expect(target.weather_days.find((r) => r.day === "2026-11-12")).toEqual(day);
    expect(byKey(target.settings, "key")).toEqual(byKey([lang, started, ...sharedState.settings.filter((r) => r.key !== "lang")], "key"));
    expect(byKey(target.weather_days, "day")).toEqual(byKey([day, ...sharedState.weather_days.filter((r) => r.day !== day.day)], "day"));
    for (const name of CORE) expect(byKey(target[name], "id")).toEqual(byKey(sharedState[name], "id"));
    expect(lines).toContain("settings: 2 written, 1 already there");
    expect(lines).toContain("weather_days: 1 written, 1 already there");
  });

  it("reads a target's keys past 1,000: 2,500 tasks restored and run again are all already there, and a row of its own after the second page is refused", async () => {
    // The in-memory tables look for a clash row by row, so 2,500 inserts take seconds: the source's tasks go in
    // directly, and the test has a longer limit for the restore's own inserts.
    await seed(4);
    const like = sharedState.tasks[0];
    for (let i = 4; i < 2500; i += 1) sharedState.tasks.push({ ...like, id: `t-${pad(i)}`, rule_key: `water:6-7-8:any:${i + 1}` });
    const file = await backupFile();
    expect(file.tables.tasks).toHaveLength(2500);
    const target = makeState();
    await restoreInto(makeClient(target, { foreignKeys: true }), file, () => {});
    expect(target.tasks).toHaveLength(2500);

    const lines: string[] = [];
    await restoreInto(makeClient(target, { foreignKeys: true }), file, (line) => lines.push(line));
    expect(lines).toContain("tasks: 0 written, 2500 already there");
    expect(target.tasks).toHaveLength(2500);

    // "zz-own" sorts after every "t-…" id: it is on the third page of keys.
    target.tasks.push({ id: "zz-own", plant_id: "p1", rule_key: "manual:own", due_on: "2026-11-20" });
    const writes: QueryInfo[] = [];
    const db = recording(target, writes);
    const { reports, problems } = await checkTarget(db, file);
    expect(problems).toEqual([{ table: "tasks", message: "the target holds 1 row of its own, not in the file" }]);
    expect(reports.find((r) => r.table === "tasks")).toEqual({ table: "tasks", inFile: 2500, inTarget: 2501, already: 2500, foreign: 1 });
    await expect(restoreInto(db, file, () => {})).rejects.toThrow("tasks");
    expect(writes).toEqual([]);
  }, 60_000);

  it("never updates a row: one that appears in the target between the check and the write keeps its value, and the run finishes", async () => {
    await seed();
    const file = await backupFile();
    const target = makeState();
    const lang = { key: "lang", value: "fr", updated_at: "2026-11-20T06:00:00.000Z" };
    let appeared = false;
    const db = makeClient(target, {
      foreignKeys: true,
      onQuery: (q) => {
        // The app's first start on the new project writes `lang`, just as the settings write is sent.
        if (q.table !== "settings" || q.op === "select" || appeared) return;
        appeared = true;
        target.settings.push({ ...lang });
      },
    });

    await restoreInto(db, file, () => {});
    expect(appeared).toBe(true);
    expect(target.settings.filter((r) => r.key === "lang")).toEqual([lang]);
    expect(byKey(target.settings, "key")).toEqual(byKey([lang, ...sharedState.settings.filter((r) => r.key !== "lang")], "key"));
    for (const name of CORE) expect(byKey(target[name], "id")).toEqual(byKey(sharedState[name], "id"));
  });

  it("finishes a restore that stopped part way, the file's own older backup:last row in the target", async () => {
    await seed(250);
    // The file holds the row of the backup before it, since a backup's own row is written after its file.
    const earlier = { at: "2026-10-01T08:00:00.000Z", rows: 12 };
    await makeDb(sharedState).from("settings").insert({ key: "backup:last", value: earlier });
    const file = await backupFile();
    const target = makeState();
    // Stopped after settings went in: the tables after plants hold only what a first run left.
    await restoreInto(makeClient(target, { foreignKeys: true }), { ...file, tables: { ...file.tables, tasks: [], questions: [], planting_checks: [], weather_days: [] } }, () => {});
    expect(target.settings.find((r) => r.key === "backup:last")?.value).toEqual(earlier);

    const checked = await checkTarget(makeClient(target, { foreignKeys: true }), file);
    expect(checked.problems).toEqual([]);
    expect(checked.inUse).toBe(false);
    const lines: string[] = [];
    await restoreInto(makeClient(target, { foreignKeys: true }), file, (line) => lines.push(line));
    for (const { name, key } of BACKUP_TABLES) expect(byKey(target[name], key)).toEqual(byKey(sharedState[name], key));
    expect(lines).toContain("plants: 0 written, 2 already there");
    expect(lines).toContain("tasks: 250 written, 0 already there");
  });
});

describe("checkTarget", () => {
  it("refuses a project with a plant of its own, and the restore then writes nothing", async () => {
    await seed();
    const file = await backupFile();
    const ownSpecies = { id: "sp-own", scientific_name: "Ficus carica", cultivar: "" };
    const own = { id: "p-own", species_id: "sp-own", tag: "X-1", site: "farm", zone: "" };
    const target = makeState({ species: [{ ...ownSpecies }], plants: [{ ...own }] });
    const writes: QueryInfo[] = [];
    const db = recording(target, writes);

    const checked = await checkTarget(db, file);
    const { reports, problems } = checked;
    expect(problems).toEqual([
      { table: "species", message: "the target holds 1 row of its own, not in the file" },
      { table: "plants", message: "the target holds 1 row of its own, not in the file" },
    ]);
    expect(reports.find((r) => r.table === "plants")).toEqual({ table: "plants", inFile: 2, inTarget: 1, already: 0, foreign: 1 });
    expect(reports.find((r) => r.table === "species")).toEqual({ table: "species", inFile: 2, inTarget: 1, already: 0, foreign: 1 });
    // A new project with rows of its own and none of the file: the statement that empties it.
    expect(emptyAllHint(reports)).toBe("If this project should be empty, run in its SQL editor: truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;");
    expect(sourceWarning(reports)).toBeNull();
    expect(afterRefusal(checked)).toBe(TRUNCATE_LINE);

    await expect(restoreInto(db, file, () => {})).rejects.toThrow("plants");
    expect(writes).toEqual([]);
    expect(target.plants).toEqual([own]);
    expect(target.species).toHaveLength(1);
  });

  it("refuses the project the backup was taken from when it only lost rows since: nothing is written back, and no statement to empty it", async () => {
    await seed();
    const file = await backupFile();
    const target = sourceCopy();
    // The phone records the backup once its file is saved, with the file's own moment.
    target.settings.push({ key: "backup:last", value: { at: file.made_at, rows: 17 } });
    // Since the backup: a plant deleted, with its photo and its tasks.
    target.plants = target.plants.filter((r) => r.id !== "p2");
    target.photos = target.photos.filter((r) => r.plant_id !== "p2");
    target.tasks = target.tasks.filter((r) => r.plant_id !== "p2");
    const before = structuredClone(target);
    const writes: QueryInfo[] = [];
    const db = recording(target, writes);

    const checked = await checkTarget(db, file);
    expect(checked.inUse).toBe(true);
    expect(checked.problems).toEqual([{ message: expect.stringMatching(/^The target took this backup or a later one.*RESTORE_SUPABASE_URL/) }]);
    expect(afterRefusal(checked)).toBeNull();

    await expect(restoreInto(db, file, () => {})).rejects.toThrow("RESTORE_SUPABASE_URL");
    expect(writes).toEqual([]);
    for (const { name } of BACKUP_TABLES) expect(target[name]).toEqual(before[name]);
  });

  it("refuses the project the backup was taken from when it gained a row since, with no statement to empty it", async () => {
    await seed();
    const file = await backupFile();
    const target = sourceCopy();
    // A later backup than the file's, and a task the morning run wrote since.
    target.settings.push({ key: "backup:last", value: { at: new Date(Date.parse(file.made_at) + 86_400_000).toISOString(), rows: 18 } });
    target.tasks.push({ id: "t-since", plant_id: "p1", rule_key: "water:6-7-8:any:9", due_on: "2026-11-21" });

    const checked = await checkTarget(makeClient(target, { foreignKeys: true }), file);
    expect(checked.inUse).toBe(true);
    expect(checked.problems).toEqual([
      { message: expect.stringMatching(/^The target took this backup or a later one.*RESTORE_SUPABASE_URL/) },
      { table: "tasks", message: "the target holds 1 row of its own, not in the file" },
    ]);
    expect(afterRefusal(checked)).toBeNull();
    for (const p of checked.problems) expect(p.message).not.toContain("truncate");
  });

  it("warns, in place of the statement to empty it, when rows of its own sit beside rows of the file", async () => {
    await seed();
    const file = await backupFile();
    // The source project with no backup:last row to tell it by (that row's write can fail), and a task since.
    const target = sourceCopy();
    target.tasks.push({ id: "t-since", plant_id: "p1", rule_key: "water:6-7-8:any:9", due_on: "2026-11-21" });

    const checked = await checkTarget(makeClient(target, { foreignKeys: true }), file);
    expect(checked.inUse).toBe(false);
    expect(checked.problems).toEqual([{ table: "tasks", message: "the target holds 1 row of its own, not in the file" }]);
    expect(sourceWarning(checked.reports)).toBe(SOURCE_WARNING);
    expect(emptyAllHint(checked.reports)).toBeNull();
    expect(afterRefusal(checked)).toBe(SOURCE_WARNING);
  });

  it("does not take a backup:last row older than the file, or one it cannot date, for a project in use", async () => {
    await seed();
    const file = await backupFile();
    for (const value of [{ at: new Date(Date.parse(file.made_at) - 1).toISOString(), rows: 3 }, { at: "nonsense", rows: 3 }, "2026-11-20", null]) {
      const target = makeState({ settings: [{ key: "backup:last", value }] });
      const checked = await checkTarget(makeClient(target, { foreignKeys: true }), file);
      expect(checked.inUse).toBe(false);
      expect(checked.problems).toEqual([]);
    }
  });

  it("reports a table that lacks a column of the file, with no statement to empty the project, and the restore then writes nothing", async () => {
    await seed();
    const file = await backupFile();
    // The file's own species row, as a run stopped part way leaves it, and a settings row of its own, as the
    // app writes before a restore: neither is data of the project's own, so nothing calls for emptying it.
    const started = { key: "daily:started", value: { at: "2026-11-13T05:00:00.000Z" }, updated_at: "2026-11-13T05:00:00.000Z" };
    const target = makeState({ species: [{ ...sharedState.species[0] }], settings: [{ ...started }] });
    const lacking = lackingColumn(makeDb(target), "photos", "thumb_path");

    const { reports, problems } = await checkTarget(lacking, file);
    expect(problems).toEqual([{ table: "photos", message: "the target lacks a column of the file: column photos.thumb_path does not exist" }]);
    expect(reports.find((r) => r.table === "species")).toMatchObject({ inTarget: 1, already: 1, foreign: 0 });
    expect(reports.find((r) => r.table === "settings")).toMatchObject({ foreign: 1 });
    expect(emptyAllHint(reports)).toBeNull();
    expect(afterRefusal({ reports, inUse: false })).toBeNull();
    await expect(restoreInto(lacking, file, () => {})).rejects.toThrow("photos");
    expect(target.species).toEqual([sharedState.species[0]]);
  });

  it("gives the statement to empty the project for a plant of its own, also beside a table that lacks a column", async () => {
    await seed();
    const file = await backupFile();
    const own = { id: "p-own", species_id: "sp-own", tag: "X-1", site: "farm", zone: "" };
    const target = makeState({ plants: [{ ...own }] });

    const { reports, problems } = await checkTarget(lackingColumn(makeDb(target), "photos", "thumb_path"), file);
    expect(problems).toEqual([
      { table: "plants", message: "the target holds 1 row of its own, not in the file" },
      { table: "photos", message: "the target lacks a column of the file: column photos.thumb_path does not exist" },
    ]);
    expect(emptyAllHint(reports)).toBe(TRUNCATE_LINE);
    expect(afterRefusal({ reports, inUse: false })).toBe(TRUNCATE_LINE);
  });

  it.each<[string, ReadError, string]>([
    // Supabase's gateway answers a key it does not know before PostgREST, with no code.
    ["a wrong key", { message: "Invalid API key", hint: "Double check your Supabase `anon` or `service_role` API key." }, "Invalid API key; Double check your Supabase `anon` or `service_role` API key."],
    // postgrest-js answers a fetch that failed with an error of its own and an empty code; the cause is in its details.
    [
      "no network",
      {
        code: "",
        message: "TypeError: fetch failed",
        details: "TypeError: fetch failed\n\nCaused by: Error: getaddrinfo ENOTFOUND abc.supabase.co (ENOTFOUND)\nError: getaddrinfo ENOTFOUND abc.supabase.co\n    at GetAddrInfoReqWrap.onlookupall",
        hint: "",
      },
      "TypeError: fetch failed; Caused by: Error: getaddrinfo ENOTFOUND abc.supabase.co (ENOTFOUND)",
    ],
  ])("stops at the first table when the failure has no code (%s): one problem, once, with no statement to empty the project", async (_, error, line) => {
    await seed();
    const file = await backupFile();
    const asked: string[] = [];
    const db = unreadable(makeState(), () => error, asked);

    const checked = await checkTarget(db, file);
    expect(checked.problems).toEqual([{ message: `The target could not be read: ${line}` }]);
    expect(asked).toEqual(["species"]);
    expect(checked.reports).toEqual([]);
    expect(afterRefusal(checked)).toBeNull();
    await expect(restoreInto(db, file, () => {})).rejects.toThrow("could not be read");
  });

  it("goes table by table when the answer has a code (no tables, supabase/schema.sql not run), with no statement to empty the project", async () => {
    await seed();
    const file = await backupFile();
    const error = (table: string) => ({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache`, hint: "Perhaps you meant the table 'public.plant'" });
    const asked: string[] = [];
    const db = unreadable(makeState(), error, asked);

    const checked = await checkTarget(db, file);
    expect(checked.problems).toEqual(
      BACKUP_TABLES.map(({ name }) => ({ table: name, message: `the target could not be read: Could not find the table 'public.${name}' in the schema cache; Perhaps you meant the table 'public.plant'` })),
    );
    expect(asked).toEqual(BACKUP_TABLES.map(({ name }) => name));
    expect(checked.reports).toEqual([]);
    expect(afterRefusal(checked)).toBeNull();
    await expect(restoreInto(db, file, () => {})).rejects.toThrow("could not be read");
  });

  it("gives the one statement that empties the eight tables", () => {
    expect(EMPTY_ALL_SQL).toBe("truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;");
  });
});

/** A legacy Supabase key: a JWT whose payload names the role. The signature is never checked here. */
function legacyKey(role: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ iss: "supabase", ref: "abcdefghijklmnopqrst", role, iat: 1_700_000_000, exp: 2_000_000_000 })}.dummy-signature-for-the-test`;
}

describe("keyProblem", () => {
  const CONTROL = "RESTORE_SERVICE_ROLE_KEY in .env.restore holds a line break, a tab or another control character: put the key alone on one line";
  const PUBLISHABLE =
    "RESTORE_SERVICE_ROLE_KEY in .env.restore holds the publishable (anon) key, which cannot write the tables: put the secret key there (sb_secret_…, or the service_role key on an older project)";

  it("refuses a key split over lines, in words that never quote it", () => {
    for (const key of ["first-half\nsecond-half", "first-half\r\nsecond-half", "first-half\rsecond-half", "a-key\n"]) expect(keyProblem(key)).toBe(CONTROL);
    expect(keyProblem("a-key-on-one-line")).toBeNull();
  });

  it("refuses any control character, a NUL and a tab included, without quoting the key", () => {
    for (const key of ["first-half\u0000second-half", "first-half\tsecond-half", "first-half\u0001second-half", "first-half\u001fsecond-half", "first-half\u007fsecond-half", "\u0000"]) {
      expect(keyProblem(key)).toBe(CONTROL);
    }
    expect(CONTROL).not.toContain("first-half");
    // A space and a letter beyond ASCII are no control characters: the server decides.
    expect(keyProblem("a key")).toBeNull();
    expect(keyProblem("clé")).toBeNull();
  });

  it("refuses the publishable key and a legacy anon key before any request, without quoting them", () => {
    expect(keyProblem("sb_publishable_dummyvalue123")).toBe(PUBLISHABLE);
    expect(keyProblem(legacyKey("anon"))).toBe(PUBLISHABLE);
    expect(PUBLISHABLE).not.toContain("dummyvalue123");
  });

  it("passes a secret key, a legacy service_role key, and a key it cannot decode, which the server decides", () => {
    expect(keyProblem("sb_secret_dummyvalue123")).toBeNull();
    expect(keyProblem(legacyKey("service_role"))).toBeNull();
    expect(keyProblem("not.a-jwt.at-all")).toBeNull();
    expect(keyProblem(`header.${Buffer.from("[1, 2").toString("base64url")}.signature`)).toBeNull();
    expect(keyProblem(`header.${Buffer.from('"anon"').toString("base64url")}.signature`)).toBeNull();
  });
});

describe("errorLine", () => {
  it("joins the message, the first Caused by line of the details and the hint, on one line", () => {
    const details = "TypeError: fetch failed\n\nCaused by: Error: getaddrinfo ENOTFOUND abc.supabase.co (ENOTFOUND)\nError: getaddrinfo ENOTFOUND abc.supabase.co\n    at GetAddrInfoReqWrap.onlookupall (node:dns:122:26)";
    expect(errorLine({ message: "TypeError: fetch failed", details, hint: "", code: "" })).toBe("TypeError: fetch failed; Caused by: Error: getaddrinfo ENOTFOUND abc.supabase.co (ENOTFOUND)");
    expect(errorLine({ message: "permission denied for table species", details: null, hint: "Grant the table to the role.", code: "42501" })).toBe("permission denied for table species; Grant the table to the role.");
    // Details that name no cause add nothing.
    expect(errorLine({ message: "column photos.thumb_path does not exist", details: "a detail\nover two lines" })).toBe("column photos.thumb_path does not exist");
  });

  it("caps a page of HTML to one line of about 300 characters", () => {
    const page = `<!DOCTYPE html>\n<html>\n  <head><title>520: Web server is returning an unknown error</title></head>\n  <body>\n${"    <p>cloudflare</p>\n".repeat(200)}  </body>\n</html>`;
    const line = errorLine({ message: page });
    expect(line).not.toMatch(/[\n\r\t]/);
    expect(line.length).toBeLessThanOrEqual(300);
    expect(line.startsWith("<!DOCTYPE html> <html> <head><title>520: Web server is returning an unknown error</title></head>")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
  });

  it("reads a thrown error and anything else", () => {
    expect(errorLine(new Error("connection\nreset"))).toBe("connection reset");
    expect(errorLine("plain text")).toBe("plain text");
    expect(errorLine({ message: "" })).toBe("no reason given");
  });
});

describe("AFTER_RESTORE_STEPS", () => {
  it("prints steps 5 to 8, step 5 pointing at the guide's step and step 6 naming the key of each variable", () => {
    expect(AFTER_RESTORE_STEPS.map((step) => step.slice(0, 2))).toEqual(["5.", "6.", "7.", "8."]);
    expect(AFTER_RESTORE_STEPS[0]).toBe(
      '5. Create the account (Authentication → Users), insert its owners row as in docs/USER-GUIDE.md, chapter 15, "A new installation", step 2, and turn sign-ups off.',
    );
    expect(AFTER_RESTORE_STEPS[1]).toBe(
      "6. In Vercel, set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (the secret key), VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY (the publishable key) and OWNER_USER_ID to the new project and account, then redeploy.",
    );
  });
});

/** A small whole file: one row in each table, every reference resolving. */
function smallFile(): BackupFile {
  const tables = {
    species: [{ id: "sp1", scientific_name: "Olea europaea", cultivar: "" }],
    plants: [{ id: "p1", species_id: "sp1", tag: "OL-1", site: "farm", zone: "Row 3" }],
    photos: [{ id: "ph1", plant_id: "p1", storage_path: "p1/1.jpg" }],
    tasks: [{ id: "t1", plant_id: "p1", rule_key: "prune:1-2:any", due_on: "2026-01-01" }],
    questions: [{ id: "q1", plant_id: "p1", thread_id: "q1", question: "When to prune?" }],
    planting_checks: [{ id: "c1", species_id: "sp1", site: "farm", zone: "" }],
    settings: [{ key: "lang", value: "en" }],
    weather_days: [{ day: "2026-11-13", rain_mm: 0 }],
  };
  const counts = { species: 1, plants: 1, photos: 1, tasks: 1, questions: 1, planting_checks: 1, settings: 1, weather_days: 1 };
  return { app: "plant-care", format: 1, version: "0.19.0", made_at: "2026-11-13T09:00:00.000Z", tables, counts };
}

describe("checkFile", () => {
  const problems = (raw: unknown) => {
    const checked = checkFile(raw);
    return checked.ok ? [] : checked.problems;
  };

  it("accepts a whole file", () => {
    const file = smallFile();
    expect(checkFile(file)).toEqual({ ok: true, file });
  });

  it("refuses what is not a Plant Care backup", () => {
    expect(checkFile(null).ok).toBe(false);
    expect(checkFile([smallFile()]).ok).toBe(false);
    expect(problems({ ...smallFile(), app: "other-app" })).toEqual([{ message: expect.stringContaining("Plant Care") }]);
  });

  it("refuses another format", () => {
    expect(problems({ ...smallFile(), format: 2 })).toEqual([{ message: expect.stringContaining("format 2") }]);
  });

  it("refuses a file without its tasks", () => {
    const file = smallFile();
    expect(problems({ ...file, tables: { ...file.tables, tasks: undefined } })).toEqual([{ table: "tasks", message: expect.any(String) }]);
  });

  it("refuses a count off by one", () => {
    const file = smallFile();
    expect(problems({ ...file, counts: { ...file.counts, plants: 2 } })).toEqual([{ table: "plants", message: expect.stringContaining("2") }]);
  });

  it("refuses a repeated id", () => {
    const file = smallFile();
    const photos = [...file.tables.photos, { ...file.tables.photos[0], storage_path: "p1/2.jpg" }];
    expect(problems({ ...file, tables: { ...file.tables, photos }, counts: { ...file.counts, photos: 2 } })).toEqual([{ table: "photos", message: expect.stringContaining("ph1") }]);
  });

  it("refuses a task whose plant is not in the file", () => {
    const file = smallFile();
    const tasks = [{ ...file.tables.tasks[0], plant_id: "p9" }];
    expect(problems({ ...file, tables: { ...file.tables, tasks } })).toEqual([{ table: "tasks", message: expect.stringContaining("p9") }]);
  });
});

describe("scripts/restore.mjs, run with Node itself", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "plant-care-restore-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // spawnSync holds the worker until the child ends, so a cap stops a script that hangs from freezing
  // the run; it is generous because a new Node process can be slow to start on a busy machine.
  const SPAWN_MS = 60_000;
  const TEST_MS = 90_000;

  /** Runs the script with Node itself, with `envFile` as its .env.restore. */
  function runWith(envFile: string, ...args: string[]): { status: number | null; output: string } {
    const r = spawnSync(process.execPath, ["scripts/restore.mjs", ...args], { env: { ...process.env, RESTORE_ENV_FILE: envFile }, encoding: "utf8", timeout: SPAWN_MS });
    return { status: r.status, output: `${r.stdout}${r.stderr}` };
  }

  /** Runs the script with an env file that does not exist, so it never reaches a project. */
  function run(...args: string[]): { status: number | null; output: string } {
    return runWith(join(dir, "missing.env"), ...args);
  }

  /**
   * Runs the script as runWith does, but stops it as soon as its output holds `until`: past the Target line it
   * reads the project, and supabase-js retries a refused connection for 7 s on each table.
   */
  function runUntil(envFile: string, until: string, ...args: string[]): Promise<{ output: string; stopped: boolean }> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["scripts/restore.mjs", ...args], { env: { ...process.env, RESTORE_ENV_FILE: envFile } });
      let output = "";
      let stopped = false;
      const cap = setTimeout(() => child.kill(), SPAWN_MS);
      const take = (chunk: Buffer) => {
        output += chunk.toString("utf8");
        if (!stopped && output.includes(until)) {
          stopped = true;
          child.kill();
        }
      };
      child.stdout.on("data", take);
      child.stderr.on("data", take);
      child.on("error", reject);
      child.on("close", () => {
        clearTimeout(cap);
        resolve({ output, stopped });
      });
    });
  }

  it("loads without a build step, passes the file check, and stops at the missing .env.restore", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    const { status, output } = run(fixture);
    expect(output).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(output).toContain("File: OK (8 rows in 8 tables)");
    expect(output).toContain(".env.restore");
    expect(status).toBe(1);
  }, TEST_MS);

  it("names the file's problems and stops before reading .env.restore", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.txt");
    writeFileSync(fixture, JSON.stringify({ ...smallFile(), format: 2 }));
    const { status, output } = run(fixture);
    expect(output).toContain("format 2");
    expect(output).not.toContain("File: OK");
    expect(output).not.toContain(".env.restore");
    expect(status).toBe(1);
  }, TEST_MS);

  it("prints the usage and exits 2 without a file", () => {
    const { status, output } = run();
    expect(output).toContain("Usage: node scripts/restore.mjs");
    expect(status).toBe(2);
  }, TEST_MS);

  it("refuses a key split over lines in .env.restore without printing it, before reaching any project", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    // A quoted value may span lines. The URL is never contacted: the key is refused first.
    const env = join(dir, "split-key.env");
    writeFileSync(env, 'RESTORE_SUPABASE_URL=http://127.0.0.1:9\nRESTORE_SERVICE_ROLE_KEY="first-half\nsecond-half"\n');
    const { status, output } = runWith(env, fixture);
    expect(output).toContain("File: OK");
    expect(output).toContain("RESTORE_SERVICE_ROLE_KEY in .env.restore holds a line break, a tab or another control character: put the key alone on one line");
    expect(output).not.toContain("first-half");
    expect(output).not.toContain("second-half");
    expect(output).not.toContain("Target:");
    expect(status).toBe(1);
  }, TEST_MS);

  it("reads a .env.restore that starts with a byte-order mark, as Windows PowerShell 5.1 saves one", async () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    // Windows PowerShell 5.1's Out-File -Encoding utf8 and Set-Content -Encoding utf8 start the file with U+FEFF,
    // which must not hide the first name. Nothing listens on port 1, and the run is stopped as soon as it prints
    // the Target line, so the test never waits on a request.
    const env = join(dir, "byte-order-mark.env");
    const mark = Buffer.from([0xef, 0xbb, 0xbf]);
    writeFileSync(env, Buffer.concat([mark, Buffer.from("RESTORE_SUPABASE_URL=http://127.0.0.1:1\nRESTORE_SERVICE_ROLE_KEY=dummy-key-for-the-test\n")]));
    const { output, stopped } = await runUntil(env, "Target:", fixture);
    expect(output).toContain("File: OK");
    expect(output).not.toContain("Put RESTORE_SUPABASE_URL");
    expect(output).toContain("Target: 127.0.0.1:1");
    expect(stopped).toBe(true);
    expect(output).not.toContain("dummy-key-for-the-test");
  }, TEST_MS);

  /** A text as Windows PowerShell 5.1's `>` and Out-File write it: UTF-16LE after its mark. */
  function utf16(text: string): Buffer {
    return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  }

  it("reads a .env.restore saved as UTF-16LE with its mark, as Windows PowerShell 5.1's > saves one, and prints no key", async () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    const env = join(dir, "utf16.env");
    writeFileSync(env, utf16("RESTORE_SUPABASE_URL=http://127.0.0.1:1\r\nRESTORE_SERVICE_ROLE_KEY=dummy-key-for-the-test\r\n"));
    const { output, stopped } = await runUntil(env, "Target:", fixture);
    expect(output).toContain("File: OK");
    expect(output).not.toContain("Put RESTORE_SUPABASE_URL");
    expect(output).toContain("Target: 127.0.0.1:1");
    expect(stopped).toBe(true);
    expect(output).not.toContain("dummy-key-for-the-test");
  }, TEST_MS);

  it("reads a backup file saved as UTF-16LE with its mark, and as UTF-8 with its mark", () => {
    const text = JSON.stringify(smallFile());
    const wide = join(dir, "utf16-backup.txt");
    writeFileSync(wide, utf16(text));
    expect(run(wide).output).toContain("File: OK (8 rows in 8 tables)");
    const marked = join(dir, "utf8-mark-backup.txt");
    writeFileSync(marked, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]));
    expect(run(marked).output).toContain("File: OK (8 rows in 8 tables)");
  }, TEST_MS);

  it("says 1 row for a file of a single row", () => {
    const file = smallFile();
    const tables = { species: file.tables.species, plants: [], photos: [], tasks: [], questions: [], planting_checks: [], settings: [], weather_days: [] };
    const counts = { species: 1, plants: 0, photos: 0, tasks: 0, questions: 0, planting_checks: 0, settings: 0, weather_days: 0 };
    const fixture = join(dir, "one-row.json");
    writeFileSync(fixture, JSON.stringify({ ...file, tables, counts }));
    expect(run(fixture).output).toContain("File: OK (1 row in 8 tables)");
  }, TEST_MS);

  it("refuses a key holding a NUL in .env.restore without printing it, before reaching any project", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    const env = join(dir, "nul-key.env");
    writeFileSync(env, "RESTORE_SUPABASE_URL=http://127.0.0.1:1\nRESTORE_SERVICE_ROLE_KEY=first-half\u0000second-half\n");
    const { status, output } = runWith(env, fixture);
    expect(output).toContain("holds a line break, a tab or another control character");
    expect(output).not.toContain("first-half");
    expect(output).not.toContain("second-half");
    expect(output).not.toContain("Target:");
    expect(status).toBe(1);
  }, TEST_MS);

  it("refuses the publishable key in .env.restore without printing it, before reaching any project", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    const env = join(dir, "publishable-key.env");
    writeFileSync(env, "RESTORE_SUPABASE_URL=http://127.0.0.1:1\nRESTORE_SERVICE_ROLE_KEY=sb_publishable_dummyvalue123\n");
    const { status, output } = runWith(env, fixture);
    expect(output).toContain("holds the publishable (anon) key");
    expect(output).toContain("sb_secret_");
    expect(output).not.toContain("dummyvalue123");
    expect(output).not.toContain("Target:");
    expect(status).toBe(1);
  }, TEST_MS);

  it("takes the project from .env.restore alone, never from the same names set in the shell", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    const env = join(dir, "url-only.env");
    writeFileSync(env, "RESTORE_SUPABASE_URL=http://127.0.0.1:1\n");
    const r = spawnSync(process.execPath, ["scripts/restore.mjs", fixture], {
      env: { ...process.env, RESTORE_ENV_FILE: env, RESTORE_SUPABASE_URL: "http://shell.invalid", RESTORE_SERVICE_ROLE_KEY: "key-left-in-the-shell" },
      encoding: "utf8",
      timeout: SPAWN_MS,
    });
    const output = `${r.stdout}${r.stderr}`;
    expect(output).toContain("Put RESTORE_SUPABASE_URL and RESTORE_SERVICE_ROLE_KEY in .env.restore");
    expect(output).not.toContain("Target:");
    expect(output).not.toContain("key-left-in-the-shell");
    expect(r.status).toBe(1);
  }, TEST_MS);

  it("stops at the first table of a target it cannot reach, with one line that names the cause", () => {
    const fixture = join(dir, "plant-care-backup-2026-11-13.json");
    writeFileSync(fixture, JSON.stringify(smallFile()));
    // Nothing listens on port 1, which fetch refuses outright ("bad port"): supabase-js tries the first table's read
    // four times over 7 s, and the check then stops, where it used to go on to the seven other tables.
    const env = join(dir, "unreachable.env");
    writeFileSync(env, "RESTORE_SUPABASE_URL=http://127.0.0.1:1\nRESTORE_SERVICE_ROLE_KEY=dummy-key-for-the-test\n");
    const { status, output } = runWith(env, fixture);
    const lines = output.split(/\r?\n/).filter((line) => line.includes("could not be read"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^The target could not be read: TypeError: fetch failed; Caused by: /);
    expect(output).not.toContain("truncate");
    expect(output).not.toContain("dummy-key-for-the-test");
    expect(status).toBe(1);
  }, TEST_MS);
});
