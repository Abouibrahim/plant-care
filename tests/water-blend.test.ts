// The water calculator's rules (Phase 22): the blend of rain and well water each salt-tolerance group
// takes, the week's waterings split into rain and well litres, and the stored `water` row.
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/dates";
import { blendRatio, mixEc, rainShare, readWaterFields, splitLitres, waterProblem, waterSettings, weatherNote, weekWater } from "../src/lib/waterBlend";
import { DEFAULT_WATER_SETTINGS, type WateringRow, type WeatherDay } from "../src/types";

const S = DEFAULT_WATER_SETTINGS;

describe("waterSettings and waterProblem", () => {
  it("starts from the defaults and keeps the good fields", () => {
    expect(waterSettings(null)).toEqual(S);
    expect(waterSettings({ well_ec: 4 }).well_ec).toBe(4);
    expect(waterSettings({ limit: { tolerant: 2.5 } }).limit).toEqual({ sensitive: 1.1, moderate: 1.6, tolerant: 2.5 });
    expect(waterSettings({ extra_pct: 0 }).extra_pct).toBe(0);
    expect(waterSettings({ limit: { sensitive: null } }).limit.sensitive).toBeNull();
  });

  it("falls back field by field", () => {
    expect(waterSettings({ well_ec: 3, rain_ec: 5 }).rain_ec).toBe(0.1);
    expect(waterSettings({ limit: { sensitive: 0 } }).limit.sensitive).toBe(1.1);
    expect(waterSettings({ extra_pct: 80 }).extra_pct).toBe(15);
    expect(waterSettings({ well_ec: "x" }).well_ec).toBe(3.08);
    expect(waterSettings({ well_ec: 0.1 }).rain_ec).toBe(0);
    expect(waterSettings("water")).toEqual(S);
  });

  it("names the field to fix", () => {
    expect(waterProblem(S)).toBeNull();
    expect(waterProblem({ ...S, well_ec: 0 })).toBe("well");
    expect(waterProblem({ ...S, rain_ec: 3.08 })).toBe("rain");
    expect(waterProblem({ ...S, rain_ec: -1 })).toBe("rain");
    expect(waterProblem({ ...S, limit: { ...S.limit, moderate: 25 } })).toBe("limit");
    expect(waterProblem({ ...S, extra_pct: 60 })).toBe("extra");
  });
});

describe("readWaterFields", () => {
  const fields = { well: "3,08", rain: "0.1", sensitive: " 1,1 ", moderate: "1.6", tolerant: "", extra: "15" };

  it("reads the Water card's fields, an empty limit as no limit", () => {
    expect(readWaterFields(fields)).toEqual(S);
  });

  it("leaves a figure it cannot read for waterProblem to name", () => {
    expect(waterProblem(readWaterFields({ ...fields, well: "abc" }))).toBe("well");
    expect(waterProblem(readWaterFields({ ...fields, rain: "" }))).toBe("rain");
    expect(waterProblem(readWaterFields({ ...fields, rain: "4" , well: "3.4" }))).toBe("rain");
    expect(waterProblem(readWaterFields({ ...fields, moderate: "1.6.2" }))).toBe("limit");
    expect(waterProblem(readWaterFields({ ...fields, extra: "" }))).toBe("extra");
    expect(waterProblem(readWaterFields({ ...fields, well: "3.4" }))).toBeNull();
  });
});

describe("rainShare, mixEc and blendRatio", () => {
  it("gives the two blends of the citrus guide", () => {
    expect(rainShare(1.1, S)).toBeCloseTo(0.6644, 4);
    expect(rainShare(1.6, S)).toBeCloseTo(0.4966, 4);
    expect(mixEc(rainShare(1.1, S), S)).toBeCloseTo(1.1, 6);
  });

  it("holds between rain alone and well water alone", () => {
    expect(rainShare(null, S)).toBe(0);
    expect(rainShare(3.5, S)).toBe(0);
    expect(rainShare(0.05, S)).toBe(1);
    expect(rainShare(1, { well_ec: 0.1, rain_ec: 0.1 })).toBe(0);
    expect(rainShare(0.05, { well_ec: 0.1, rain_ec: 0.1 })).toBe(1);
  });

  it("names a simple ratio when one is near", () => {
    expect(blendRatio(0.6644)).toEqual({ rain: 2, well: 1 });
    expect(blendRatio(0.4966)).toEqual({ rain: 1, well: 1 });
    expect(blendRatio(0.75)).toEqual({ rain: 3, well: 1 });
    expect(blendRatio(0.9)).toBeNull();
    expect(blendRatio(0.1)).toBeNull();
  });

  it("splits litres into parts that add up", () => {
    expect(splitLitres(900, 0.6644)).toEqual({ total: 900, rain: 600, well: 300 });
    expect(splitLitres(95, 0.6644)).toEqual({ total: 95, rain: 63, well: 32 });
    expect(splitLitres(40, 1)).toEqual({ total: 40, rain: 40, well: 0 });
    expect(splitLitres(40, 0)).toEqual({ total: 40, rain: 0, well: 40 });
  });
});

describe("weekWater", () => {
  const row = (
    tag: string,
    title: string,
    o: { qty?: number; level?: string | null; site?: "farm" | "backyard"; zone?: string; plant?: string } = {},
  ): WateringRow => ({
    id: `${tag}-${title}`,
    title,
    due_on: "2026-12-20",
    plant_id: o.plant ?? tag,
    plant: {
      id: o.plant ?? tag,
      tag,
      site: o.site ?? "farm",
      zone: o.zone ?? "",
      quantity: o.qty ?? 1,
      species: o.level === null ? null : { id: "s", salinity_tolerance: { level: o.level ?? "sensitive" } },
    },
  });

  it("this week at the farm, from the waterings due on 16 December", () => {
    const [farm, ...rest] = weekWater(
      [
        row("Lettuce", "Winter watering only if dry (1.5 L)", { qty: 100 }),
        row("Cabbage", "Winter top-up in dry spells (4 L)", { qty: 100, level: "moderate" }),
        row("Fig", "Water the fig"),
      ],
      S,
    );
    expect(rest).toEqual([]);
    expect(farm.litres).toBe(550);
    expect(farm.applied).toBeCloseTo(632.5, 6);
    expect(farm.rain).toBeCloseTo(343.07, 1);
    expect(farm.well).toBeCloseTo(289.43, 1);
    expect(farm.unmeasured).toBe(1);
    expect(farm.plants.map((p) => p.tag)).toEqual(["Lettuce", "Cabbage"]);
    expect(farm.plants[0]).toMatchObject({ quantity: 100, level: "sensitive", known: true, waterings: 1, litres: 150 });
  });

  it("counts two waterings of one plant, and an unknown tolerance as sensitive", () => {
    const groups = weekWater(
      [row("OL-01", "Water (40 L)"), row("OL-01", "Water (40 L) ", { plant: "OL-01" }), row("JAS", "Water (10 L)", { site: "backyard", level: null })],
      S,
    );
    expect(groups.map((g) => g.site)).toEqual(["farm", "backyard"]);
    expect(groups[0].plants).toHaveLength(1);
    expect(groups[0].plants[0]).toMatchObject({ waterings: 2, litres: 80 });
    expect(groups[1].plants[0]).toMatchObject({ level: "sensitive", known: false });
  });

  it("gives no extra to rain alone, and keeps zones apart with no zone last", () => {
    const groups = weekWater([row("A", "Water (10 L)", { zone: "North" }), row("B", "Water (10 L)")], { ...S, limit: { ...S.limit, sensitive: 0.05 } });
    expect(groups.map((g) => g.zone)).toEqual(["North", ""]);
    expect(groups[0].applied).toBe(10);
    expect(groups[0].well).toBe(0);
  });

  it("puts the extra on well water alone too", () => {
    const [g] = weekWater([row("Carob", "Water (20 L)", { level: "tolerant" })], S);
    expect(g.applied).toBeCloseTo(23, 6);
    expect(g.rain).toBe(0);
    expect(g.well).toBeCloseTo(23, 6);
  });
});

describe("weatherNote", () => {
  const weatherDay = (day: string): WeatherDay => ({
    day,
    tmax: null,
    tmin: null,
    rain_mm: null,
    rain_prob: null,
    wind_kmh: null,
    gust_kmh: null,
    wind_dir: null,
    rh_min: null,
    et0_mm: null,
    spray: [],
    forecast: false,
    skipped: 0,
    lat: null,
    lng: null,
    fetched_at: "2026-12-16T05:55:00Z",
  });
  // The stored rows of 9 to 22 December 2026: 9–15 past, 16–22 forecast.
  const rain = [0, 0.3, 0.1, 0, 0.2, 1, 1.7, 0, 0, 0, 0, 0.3, 0, 0.9];
  const et0 = [1.45, 1.13, 1.26, 2.15, 1.37, 1.48, 1.28, 1.32, 2.12, 1.94, 1.91, 1.34, 1.85, 1.83];
  const days = rain.map((mm, i) => ({ ...weatherDay(addDays("2026-12-09", i)), rain_mm: mm, et0_mm: et0[i], forecast: i >= 7 }));

  it("sums the last seven days and the coming week", () => {
    const n = weatherNote(days, "2026-12-16");
    expect(n.pastRain).toBeCloseTo(3.3, 6);
    expect(n.et0).toBeCloseTo(1.446, 3);
    expect(n.forecastRain).toBeCloseTo(1.2, 6);
  });

  it("has no evaporation without past rows", () => {
    expect(weatherNote([], "2026-12-16")).toEqual({ pastRain: 0, et0: null, forecastRain: 0 });
  });
});
