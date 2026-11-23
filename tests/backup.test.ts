// takeBackup and lastBackupLine (src/lib/backup.ts) over the in-memory tables.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "../src/i18n/en";
import { fr } from "../src/i18n/fr";
import { resetState, sharedState, type QueryInfo, type Result } from "./mockdb";

/** What a test changes under the client: a hook on each query, an answer in place of the tables, and the session, which a test can drop. */
const hooks: { onQuery?: (q: QueryInfo) => void; respond?: (q: QueryInfo) => Result | undefined; session: { user: { id: string } } | null } = { session: { user: { id: "u1" } } };

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  const db = makeDb(sharedState, { onQuery: (q) => hooks.onQuery?.(q), respond: (q) => hooks.respond?.(q) });
  // auth.getSession as supabase-js answers it: the stored session, or none once a refresh failed on the network.
  const auth = { getSession: async () => ({ data: { session: hooks.session }, error: null }) };
  return { supabase: { ...db, auth }, PHOTOS_BUCKET: "photos", supabaseConfigured: true };
});

const { takeBackup, lastBackupLine, BackupRefused } = await import("../src/lib/backup");
const { BACKUP_TABLES } = await import("../src/lib/backupFile");

const pad = (n: number) => String(n).padStart(5, "0");

function seed(tasks = 3): void {
  sharedState.owners.push({ user_id: "u1" });
  sharedState.species.push({ id: "sp1", scientific_name: "Olea europaea", cultivar: "" });
  sharedState.plants.push({ id: "p1", species_id: "sp1", tag: "T1", site: "farm", zone: "" });
  sharedState.push_subscriptions.push({ id: "ps1", endpoint: "https://push.test/1" });
  sharedState.settings.push({ key: "lang", value: "en" });
  sharedState.weather_days.push({ day: "2026-11-12" });
  for (let i = 0; i < tasks; i += 1) sharedState.tasks.push({ id: `t-${pad(i)}`, plant_id: "p1", rule_key: `r${i}`, due_on: "2026-11-13" });
}

beforeEach(() => {
  resetState(sharedState);
  hooks.onQuery = undefined;
  hooks.respond = undefined;
  hooks.session = { user: { id: "u1" } };
});

describe("takeBackup", () => {
  it("reads every row of a table past one page, counts them and reports progress", async () => {
    seed(1200);
    const seen: Array<{ table: string; rows: number }> = [];
    const { file, rows } = await takeBackup((p) => seen.push(p));
    expect(file.tables.tasks).toHaveLength(1200);
    expect(file.counts.tasks).toBe(1200);
    expect(seen.filter((p) => p.table === "tasks").map((p) => p.rows)).toEqual([1000, 1200]);
    expect(rows).toBe(1 + 1 + 1200 + 1 + 1);
    expect(Object.keys(file.tables)).toEqual(BACKUP_TABLES.map((x) => x.name));
  });

  it("reads each table in the order of its key, on every page, so that a page never repeats or drops a row", async () => {
    seed(1200);
    const orders = new Map<string, string[][]>();
    hooks.onQuery = (q) => {
      if (q.columns === "*") orders.set(q.table, [...(orders.get(q.table) ?? []), q.orders ?? []]);
    };
    await takeBackup(() => {});
    expect(Object.fromEntries(orders)).toEqual({
      species: [["id.asc"]],
      plants: [["id.asc"]],
      photos: [["id.asc"]],
      tasks: [["id.asc"], ["id.asc"]],
      questions: [["id.asc"]],
      planting_checks: [["id.asc"]],
      settings: [["key.asc"]],
      weather_days: [["day.asc"]],
    });
  });

  it("holds neither push_subscriptions nor owners, never reads the first, and reads owners for the owner check alone", async () => {
    seed();
    const queries: QueryInfo[] = [];
    hooks.onQuery = (q) => queries.push({ ...q });
    const { file } = await takeBackup(() => {});
    const names = BACKUP_TABLES.map((x) => x.name);
    expect(Object.keys(file.tables)).toEqual(names);
    expect(Object.keys(file.counts)).toEqual(names);
    expect(queries.filter((q) => q.table === "push_subscriptions")).toEqual([]);
    // isOwner's one read of the account's own row.
    expect(queries.filter((q) => q.table === "owners")).toEqual([{ table: "owners", op: "select", columns: "user_id" }]);
  });

  it("refuses when a row went between the counts", async () => {
    seed(1200);
    let taskQueries = 0;
    hooks.onQuery = (q) => {
      if (q.table !== "tasks") return;
      taskQueries += 1;
      if (taskQueries === 3) sharedState.tasks.splice(1100, 1); // the second page
    };
    await expect(takeBackup(() => {})).rejects.toMatchObject({ name: "BackupRefused", reason: "changed" });
  });

  it("refuses when the second count differs from the first", async () => {
    seed();
    let taskQueries = 0;
    hooks.onQuery = (q) => {
      if (q.table !== "tasks") return;
      taskQueries += 1;
      if (taskQueries === 3) sharedState.tasks.push({ id: "t-new", plant_id: "p1", rule_key: "x", due_on: "2026-11-14" }); // the closing count
    };
    await expect(takeBackup(() => {})).rejects.toBeInstanceOf(BackupRefused);
  });

  it("rejects with the error of a failing read", async () => {
    seed();
    hooks.onQuery = (q) => {
      if (q.table === "photos") throw new Error("network down");
    };
    await expect(takeBackup(() => {})).rejects.toThrow("network down");
  });

  it("refuses an account the owners table does not list, and goes on when it lists one", async () => {
    seed();
    sharedState.owners.length = 0;
    await expect(takeBackup(() => {})).rejects.toMatchObject({ reason: "notOwner" });
    sharedState.owners.push({ user_id: "u1" });
    await expect(takeBackup(() => {})).resolves.toBeTruthy();
  });

  // Production's state: the owners table was never created there, so the read answers an error and isOwner() says null.
  it("goes on when the owners read fails, and when it throws", async () => {
    seed();
    hooks.respond = (q) => (q.table === "owners" ? { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.owners' in the schema cache" } } : undefined);
    const failed = await takeBackup(() => {});
    expect(failed.file.tables.plants).toHaveLength(1);
    expect(failed.rows).toBe(1 + 1 + 3 + 1 + 1);

    hooks.respond = undefined;
    hooks.onQuery = (q) => {
      if (q.table === "owners") throw new Error("network down");
    };
    const thrown = await takeBackup(() => {});
    expect(thrown.file.tables.plants).toHaveLength(1);
    expect(thrown.rows).toBe(1 + 1 + 3 + 1 + 1);
  });

  it("refuses when the session is lost part way, though the later tables then read as empty and their counts agree", async () => {
    seed();
    sharedState.photos.push({ id: "ph1", plant_id: "p1", storage_path: "p1/1.jpg" });
    // From the first photos request on there is no session: the requests go out under the public key, and the
    // policies hide every row, so each later table reads 0, 0, 0.
    hooks.onQuery = (q) => {
      if (q.table !== "photos" || hooks.session === null) return;
      hooks.session = null;
      for (const table of ["photos", "tasks", "settings", "weather_days"] as const) sharedState[table].length = 0;
    };
    await expect(takeBackup(() => {})).rejects.toMatchObject({ name: "BackupRefused", reason: "session" });
  });

  it("refuses with no session at the start, before any table is read", async () => {
    seed();
    hooks.session = null;
    const queries: QueryInfo[] = [];
    hooks.onQuery = (q) => queries.push({ ...q });
    await expect(takeBackup(() => {})).rejects.toMatchObject({ name: "BackupRefused", reason: "session" });
    expect(queries).toEqual([]);
  });

  it("refuses when another account is signed in by the end of a table", async () => {
    seed();
    hooks.onQuery = (q) => {
      if (q.table === "tasks") hooks.session = { user: { id: "u2" } };
    };
    await expect(takeBackup(() => {})).rejects.toMatchObject({ name: "BackupRefused", reason: "session" });
  });

  it("saves no file whose rows the restore's own check would refuse: a plant added after plants was read, with its task", async () => {
    seed();
    let added = false;
    hooks.onQuery = (q) => {
      if (q.table !== "photos" || added) return;
      added = true;
      sharedState.plants.push({ id: "p2", species_id: "sp1", tag: "T2", site: "farm", zone: "" });
      sharedState.tasks.push({ id: "t-p2", plant_id: "p2", rule_key: "x", due_on: "2026-11-14" });
    };
    await expect(takeBackup(() => {})).rejects.toMatchObject({ name: "BackupRefused", reason: "changed" });
  });

  it("counts with a request that can carry its failure's reason: one key of at most one row, never a HEAD", async () => {
    seed();
    const counts: QueryInfo[] = [];
    hooks.onQuery = (q) => {
      if (q.columns !== "*" && q.table !== "owners") counts.push({ ...q });
    };
    await takeBackup(() => {});
    expect(counts).toEqual(BACKUP_TABLES.flatMap(({ name, key }) => [{ table: name, op: "select", columns: key }, { table: name, op: "select", columns: key }]));
  });

  it("rejects with the reason of a failed count", async () => {
    seed();
    hooks.respond = (q) => (q.table === "species" ? { data: null, error: { code: "42501", message: "permission denied for table species" } } : undefined);
    await expect(takeBackup(() => {})).rejects.toThrow("permission denied for table species");
  });

  it("rejects when a count comes back missing, rather than reading it as 0", async () => {
    seed();
    hooks.respond = (q) => (q.table === "species" && q.columns !== "*" ? { data: [], error: null, count: null } : undefined);
    const failure = await takeBackup(() => {}).then(
      () => null,
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(BackupRefused);
    expect((failure as Error).message).toBe(en.errors.noData);
  });

  it("refuses an empty garden", async () => {
    seed();
    sharedState.species.length = 0;
    sharedState.plants.length = 0;
    sharedState.tasks.length = 0;
    await expect(takeBackup(() => {})).rejects.toMatchObject({ reason: "empty" });
  });

  it("writes a file whose text parses back to it, with the app, format, version and time", async () => {
    seed();
    const now = new Date("2026-11-13T09:00:00Z");
    const { file, text } = await takeBackup(() => {}, now);
    expect(JSON.parse(text)).toEqual(file);
    expect(text).not.toContain("\n");
    expect(file).toMatchObject({ app: "plant-care", format: 1, made_at: "2026-11-13T09:00:00.000Z" });
    expect(file.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe("lastBackupLine", () => {
  it("warns after 30 days", () => {
    const line = lastBackupLine({ at: "2026-10-03T08:00:00Z", rows: 10 }, "2026-11-13");
    expect(line.warn).toBe(true);
    expect(line.text).toContain("41 days ago");
  });

  it("does not warn for today's backup", () => {
    const line = lastBackupLine({ at: new Date().toISOString(), rows: 10 }, new Date().toLocaleDateString("en-CA"));
    expect(line.warn).toBe(false);
    expect(line.text).toContain("today");
  });

  it("says there is none for a missing or malformed value", () => {
    expect(lastBackupLine(undefined, "2026-11-13")).toEqual({ text: "No backup yet", warn: true });
    expect(lastBackupLine({ at: "nonsense", rows: 1 }, "2026-11-13").warn).toBe(true);
    expect(lastBackupLine({ at: "2026-11-12T10:00:00Z" }, "2026-11-13").warn).toBe(true);
  });

  it("says 1 row for a single row, and rows for more, in both languages", () => {
    expect(lastBackupLine({ at: "2026-11-12T10:00:00Z", rows: 1 }, "2026-11-13").text).toMatch(/, 1 row$/);
    expect(lastBackupLine({ at: "2026-11-12T10:00:00Z", rows: 2 }, "2026-11-13").text).toMatch(/, 2 rows$/);
    expect(en.backup.last("11/12/2026", 1, 1)).toBe("Last backup: 11/12/2026 (1 day ago), 1 row");
    expect(fr.backup.last("12/11/2026", 1, 1)).toBe("Dernière sauvegarde : 12/11/2026 (il y a 1 jour), 1 ligne");
    expect(fr.backup.last("12/11/2026", 1, 2)).toBe("Dernière sauvegarde : 12/11/2026 (il y a 1 jour), 2 lignes");
  });
});
