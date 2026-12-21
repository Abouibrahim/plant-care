// Plant age (0.23.0): the age rows and the photos the batch reads.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetState, sharedState } from "./mockdb";

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  return { supabase: makeDb(sharedState), PHOTOS_BUCKET: "photos", supabaseConfigured: true };
});

const { listAgeRows, listPhotosOf } = await import("../src/lib/db");

const row = (best: number) => ({
  status: "estimated",
  low_years: 1,
  best_years: best,
  high_years: 6,
  planted_on: "2023-12-01",
  photo_ids: ["a"],
  evidence: "x",
  photo_advice: "",
  asked_at: "2026-12-21T09:00:00.000Z",
  at: "2026-12-21T09:00:01.000Z",
});

beforeEach(() => resetState(sharedState));

describe("age rows and photos", () => {
  it("reads the age rows by plant id and drops malformed ones", async () => {
    sharedState.settings.push(
      { key: "age:p1", value: row(3) },
      { key: "age:p2", value: { status: "maybe" } },
      { key: "age:p3", value: null },
      { key: "weather", value: row(9) },
    );
    const rows = await listAgeRows();
    expect([...rows.keys()]).toEqual(["p1"]);
    expect(rows.get("p1")?.best_years).toBe(3);
  });

  it("groups the photos by plant, newest first", async () => {
    const photo = (id: string, plant_id: string, taken_at: string) => ({ id, plant_id, taken_at, storage_path: `${plant_id}/${id}.jpg`, kind: "journal", ai_result: null, note: "" });
    sharedState.photos.push(
      photo("a", "p1", "2026-01-01T00:00:00Z"),
      photo("b", "p1", "2026-03-01T00:00:00Z"),
      photo("c", "p2", "2026-02-01T00:00:00Z"),
      photo("d", "p3", "2026-02-01T00:00:00Z"),
    );
    const m = await listPhotosOf(["p1", "p2"]);
    expect(m.get("p1")?.map((p) => p.id)).toEqual(["b", "a"]);
    expect(m.get("p2")?.map((p) => p.id)).toEqual(["c"]);
    expect(m.has("p3")).toBe(false);
  });

  it("makes no query for no plants", async () => {
    expect((await listPhotosOf([])).size).toBe(0);
  });
});
