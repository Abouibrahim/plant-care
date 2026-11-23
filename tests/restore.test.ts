// The backup file's check and the restore (src/lib/backupFile.ts) over the in-memory tables with the
// schema's foreign keys on, and scripts/restore.mjs run with Node itself.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeClient, makeDb, makeState, resetState, sharedState, type MockDb, type MockState, type QueryInfo, type Row } from "./mockdb";
import { BACKUP_TABLES, EMPTY_ALL_SQL, checkFile, checkTarget, emptyAllHint, keyProblem, restoreInto, type BackupFile, type RestoreClient } from "../src/lib/backupFile";

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  return { supabase: makeDb(sharedState), PHOTOS_BUCKET: "photos", supabaseConfigured: true };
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

/** A client over `state` whose every read fails with `error(table)`, before any row is looked at. */
function unreadable(state: MockState, error: (table: string) => { code?: string; message: string }): RestoreClient {
  const db = makeDb(state);
  return {
    from(table: string) {
      return Object.assign(db.from(table), { limit: () => Promise.resolve({ data: null, error: error(table) }) });
    },
  };
}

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
});

describe("checkTarget", () => {
  it("refuses a project with a plant of its own, and the restore then writes nothing", async () => {
    await seed();
    const file = await backupFile();
    const own = { id: "p-own", species_id: "sp1", tag: "X-1", site: "farm", zone: "" };
    const target = makeState({ species: [{ ...sharedState.species[0] }], plants: [{ ...own }] });
    const writes: QueryInfo[] = [];
    const db = makeClient(target, {
      foreignKeys: true,
      onQuery: (q) => {
        if (q.op !== "select") writes.push(q);
      },
    });

    const { reports, problems } = await checkTarget(db, file);
    expect(problems).toEqual([{ table: "plants", message: expect.stringContaining("1 row") }]);
    expect(reports.find((r) => r.table === "plants")).toEqual({ table: "plants", inFile: 2, inTarget: 1, already: 0, foreign: 1 });
    expect(reports.find((r) => r.table === "species")).toEqual({ table: "species", inFile: 2, inTarget: 1, already: 1, foreign: 0 });
    expect(emptyAllHint(reports)).toBe("If this project should be empty, run in its SQL editor: truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;");

    await expect(restoreInto(db, file, () => {})).rejects.toThrow("plants");
    expect(writes).toEqual([]);
    expect(target.plants).toEqual([own]);
    expect(target.species).toHaveLength(1);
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
    await expect(restoreInto(lacking, file, () => {})).rejects.toThrow("photos");
    expect(target.species).toEqual([sharedState.species[0]]);
  });

  it("gives the statement to empty the project for a plant of its own, also beside a table that lacks a column", async () => {
    await seed();
    const file = await backupFile();
    const own = { id: "p-own", species_id: "sp1", tag: "X-1", site: "farm", zone: "" };
    const target = makeState({ species: [{ ...sharedState.species[0] }], plants: [{ ...own }] });

    const { reports, problems } = await checkTarget(lackingColumn(makeDb(target), "photos", "thumb_path"), file);
    expect(problems).toEqual([
      { table: "plants", message: "the target holds 1 row of its own, not in the file" },
      { table: "photos", message: "the target lacks a column of the file: column photos.thumb_path does not exist" },
    ]);
    expect(emptyAllHint(reports)).toBe(`If this project should be empty, run in its SQL editor: ${EMPTY_ALL_SQL}`);
  });

  it.each<[string, (table: string) => { code?: string; message: string }]>([
    // Supabase's gateway answers a key it does not know before PostgREST, with no code.
    ["a wrong key", () => ({ message: "Invalid API key" })],
    // postgrest-js answers a fetch that failed with an error of its own and an empty code.
    ["no network", () => ({ code: "", message: "TypeError: fetch failed" })],
    ["no tables, supabase/schema.sql not run", (table) => ({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` })],
  ])("words a project it cannot read (%s) as unreadable, with no statement to empty it", async (_, error) => {
    await seed();
    const file = await backupFile();
    const db = unreadable(makeState(), error);

    const { reports, problems } = await checkTarget(db, file);
    expect(problems).toEqual(BACKUP_TABLES.map(({ name }) => ({ table: name, message: `the target could not be read: ${error(name).message}` })));
    expect(reports).toEqual([]);
    expect(emptyAllHint(reports)).toBeNull();
    await expect(restoreInto(db, file, () => {})).rejects.toThrow("could not be read");
  });

  it("gives the one statement that empties the eight tables", () => {
    expect(EMPTY_ALL_SQL).toBe("truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;");
  });
});

describe("keyProblem", () => {
  it("refuses a key split over lines, in words that never quote it", () => {
    for (const key of ["first-half\nsecond-half", "first-half\r\nsecond-half", "first-half\rsecond-half", "a-key\n"]) {
      expect(keyProblem(key)).toBe("RESTORE_SERVICE_ROLE_KEY in .env.restore holds a line break: put the key on one line");
    }
    expect(keyProblem("a-key-on-one-line")).toBeNull();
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
    expect(output).toContain("RESTORE_SERVICE_ROLE_KEY in .env.restore holds a line break: put the key on one line");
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
});
