// takeBackup and lastBackupLine (src/lib/backup.ts) over the in-memory tables.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "../src/i18n/en";
import { fr } from "../src/i18n/fr";
import { resetState, sharedState, type QueryInfo } from "./mockdb";

const hooks: { onQuery?: (q: QueryInfo) => void } = {};

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  return { supabase: makeDb(sharedState, { onQuery: (q) => hooks.onQuery?.(q) }), PHOTOS_BUCKET: "photos", supabaseConfigured: true };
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

  it("never reads push_subscriptions or owners", async () => {
    seed();
    const tables: string[] = [];
    hooks.onQuery = (q) => {
      if (q.table !== "owners") tables.push(q.table);
    };
    const { file } = await takeBackup(() => {});
    expect(Object.keys(file.tables)).not.toContain("push_subscriptions");
    expect(Object.keys(file.tables)).not.toContain("owners");
    expect(Object.keys(file.counts)).not.toContain("push_subscriptions");
    expect(tables).not.toContain("push_subscriptions");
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
