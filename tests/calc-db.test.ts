// The calculators' data (Phase 22): the `spray:shelf` and `water` settings rows read and written by the
// app, the pending waterings of the week with their species' salt tolerance, and the copies kept on
// the phone so the spray mix opens with no signal.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WATER_SETTINGS, type SprayProduct } from "../src/types";
import { resetState, sharedState, type QueryInfo } from "./mockdb";

/** The tables each query read or wrote, for the tests that count them. */
const queries: QueryInfo[] = [];

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  return { supabase: makeDb(sharedState, { onQuery: (q) => queries.push({ ...q }) }), PHOTOS_BUCKET: "photos", supabaseConfigured: true };
});

/** A localStorage for the tests. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  } as Storage;
}
vi.stubGlobal("localStorage", memoryStorage());

const { loadSprayShelf, saveSprayShelf, loadWaterSettings, saveWaterSettings, listWeekWaterings } = await import("../src/lib/db");
const { keptShelf, keepShelf, keptWater, keepWater, readCalcTab, writeCalcTab, keptTankLitres, keepTankLitres } = await import("../src/lib/calcKept");
const { openWaterFigures } = await import("../src/lib/useCalc");

const soap: SprayProduct = { id: "a", name: "Savon noir", unit: "ml", basis: "percent", rate: 1, rate_max: 2, water_per_ha: null, note: "Rainwater only" };

beforeEach(() => {
  resetState(sharedState);
  localStorage.clear();
  queries.length = 0;
});

describe("the settings rows", () => {
  it("saves and loads the shelf through its row, cleaned", async () => {
    const saved = await saveSprayShelf({ products: [soap, { ...soap }], tanks: [16, 16] });
    expect(saved).toEqual({ products: [soap], tanks: [16] });
    expect(sharedState.settings.find((r) => r.key === "spray:shelf")?.value).toEqual(saved);
    expect(await loadSprayShelf()).toEqual(saved);
  });

  it("loads an empty shelf without a row", async () => {
    expect(await loadSprayShelf()).toEqual({ products: [], tanks: [] });
  });

  it("loads the starting values without a water row, and a saved row after", async () => {
    expect(await loadWaterSettings()).toEqual(DEFAULT_WATER_SETTINGS);
    const saved = await saveWaterSettings({ ...DEFAULT_WATER_SETTINGS, well_ec: 3.4 });
    expect(saved.well_ec).toBe(3.4);
    expect((await loadWaterSettings()).well_ec).toBe(3.4);
  });
});

describe("a bounded read or write", () => {
  it("gives up with the signal: nothing stored, the failure thrown", async () => {
    await expect(saveSprayShelf({ products: [soap], tanks: [] }, AbortSignal.abort())).rejects.toThrow(/abort/i);
    await expect(saveWaterSettings(DEFAULT_WATER_SETTINGS, AbortSignal.abort())).rejects.toThrow(/abort/i);
    expect(sharedState.settings).toEqual([]);
    await expect(loadSprayShelf(AbortSignal.abort())).rejects.toThrow(/abort/i);
    await expect(loadWaterSettings(AbortSignal.abort())).rejects.toThrow(/abort/i);
    await expect(listWeekWaterings("2026-12-22", AbortSignal.abort())).rejects.toThrow(/abort/i);
  });
});

describe("the water figures the Settings card opens with", () => {
  const kept = { ...DEFAULT_WATER_SETTINGS, well_ec: 3.4 };

  it("without a session: the phone's copy, with no read, and the copy left as it was", async () => {
    // The server holds no row, as a read under the anon key finds: such a read would bring the starting values.
    keepWater(kept);
    expect(await openWaterFigures(false)).toEqual({ settings: kept, fromServer: false });
    expect(queries).toEqual([]);
    expect(keptWater()).toEqual(kept);
  });

  it("without a session or a copy: the starting values", async () => {
    expect(await openWaterFigures(false)).toEqual({ settings: DEFAULT_WATER_SETTINGS, fromServer: false });
    expect(queries).toEqual([]);
  });

  it("with a session: the server's row, kept on the phone", async () => {
    keepWater(kept);
    await saveWaterSettings({ ...DEFAULT_WATER_SETTINGS, well_ec: 3.6 });
    const opened = await openWaterFigures(true);
    expect(opened).toEqual({ settings: { ...DEFAULT_WATER_SETTINGS, well_ec: 3.6 }, fromServer: true });
    expect(keptWater()?.well_ec).toBe(3.6);
  });

  it("with a session and a read that fails: the failure thrown, the copy left as it was", async () => {
    keepWater(kept);
    await expect(openWaterFigures(true, AbortSignal.abort())).rejects.toThrow(/abort/i);
    expect(keptWater()).toEqual(kept);
  });
});

describe("listWeekWaterings", () => {
  it("reads the pending waterings due by the day, with the species' tolerance", async () => {
    sharedState.species.push({ id: "s1", salinity_tolerance: { level: "moderate", note: "x" }, common_names: { en: "Cabbage" } });
    sharedState.plants.push({ id: "p1", species_id: "s1", tag: "Cabbage", site: "farm", zone: "", quantity: 100 });
    const task = (id: string, o: Record<string, unknown>) => ({
      id,
      plant_id: "p1",
      type: "water",
      rule_key: "water:11-12-1-2-3:any:10",
      due_on: "2026-12-21",
      window_end: null,
      title: "Winter top-up in dry spells (4 L)",
      instruction: "",
      status: "pending",
      acted_at: null,
      note: "",
      created_at: `2026-12-01T00:00:0${id.length}Z`,
      ...o,
    });
    sharedState.tasks.push(
      task("t1", {}),
      task("t22", { status: "done", acted_at: "2026-12-15T08:00:00Z" }),
      task("t333", { type: "prune", rule_key: "prune:12:any", title: "Prune", window_end: "2026-12-31" }),
      task("t4444", { due_on: "2026-12-30" }),
    );
    const rows = await listWeekWaterings("2026-12-22");
    expect(rows.map((r) => r.id)).toEqual(["t1"]);
    expect(rows[0].plant).toMatchObject({ tag: "Cabbage", site: "farm", quantity: 100 });
    expect(rows[0].plant?.species?.salinity_tolerance).toEqual({ level: "moderate", note: "x" });
  });
});

describe("the copies kept on the phone", () => {
  it("keeps the shelf and ignores a broken copy", () => {
    expect(keptShelf()).toBeNull();
    keepShelf({ products: [soap], tanks: [16] });
    expect(keptShelf()).toEqual({ products: [soap], tanks: [16] });
    localStorage.setItem("plantcare.sprayShelf", "{not json");
    expect(keptShelf()).toBeNull();
  });

  it("cleans a kept copy like a stored row", () => {
    localStorage.setItem("plantcare.sprayShelf", JSON.stringify({ products: [soap, { ...soap, id: "b", rate: -1 }], tanks: [16, 9999] }));
    expect(keptShelf()).toEqual({ products: [soap], tanks: [16] });
    localStorage.setItem("plantcare.water", JSON.stringify({ well_ec: 4 }));
    expect(keptWater()?.well_ec).toBe(4);
    keepWater(DEFAULT_WATER_SETTINGS);
    expect(keptWater()).toEqual(DEFAULT_WATER_SETTINGS);
  });

  it("the address names the tab before the phone does", () => {
    expect(readCalcTab(null)).toBe("spray");
    writeCalcTab("water");
    expect(readCalcTab(null)).toBe("water");
    expect(readCalcTab("spray")).toBe("spray");
    expect(readCalcTab("other")).toBe("water");
  });

  it("keeps the last tank size typed", () => {
    expect(keptTankLitres()).toBeNull();
    keepTankLitres(16);
    expect(keptTankLitres()).toBe(16);
    localStorage.setItem("plantcare.tankLitres", "0");
    expect(keptTankLitres()).toBeNull();
  });
});
