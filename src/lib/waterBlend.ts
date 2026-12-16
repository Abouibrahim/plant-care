// The water calculator (Phase 22). The well is saline, so each salt-tolerance group of the species
// profiles has a most salt it should get, and the share of rain in its water follows from the two
// waters' salinity: EC mixes in proportion, as the grower's October workbook's blends show. The week's
// litres are the care calendar's, as the expansion wrote them into the pending water tasks, so they
// match Today; water with well water in it gets the extra that washes the salt below the roots.
import type { SaltLevel, Site, WaterSettings, WateringRow, WeatherDay } from "../types";
import { DEFAULT_WATER_SETTINGS, SALT_LEVELS } from "../types";
import { litresOf, plantsOf, zoneKey } from "./batches";
import { addDays } from "./dates";
import { parseDecimal, roundLitres } from "./numbers";

/** Farm first, as Today lists the sites. */
const SITE_ORDER: Site[] = ["farm", "backyard"];

const inRange = (n: unknown, low: number, high: number): n is number => typeof n === "number" && Number.isFinite(n) && n >= low && n <= high;
const goodWell = (n: unknown): n is number => inRange(n, 0.1, 20);
const goodRain = (n: unknown, well: number): n is number => inRange(n, 0, 5) && n < well;
const goodLimit = (n: unknown): n is number | null => n === null || inRange(n, 0.1, 20);
const goodExtra = (n: unknown): n is number => inRange(n, 0, 50);

/** The settings a stored row holds, each field that breaks its bounds back at its starting value. */
export function waterSettings(raw: unknown): WaterSettings {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const D = DEFAULT_WATER_SETTINGS;
  const well = goodWell(value.well_ec) ? value.well_ec : D.well_ec;
  // The starting rain only when it is below the well; a well at 0.1 or less leaves 0.
  const rain = goodRain(value.rain_ec, well) ? value.rain_ec : D.rain_ec < well ? D.rain_ec : 0;
  const limits = value.limit && typeof value.limit === "object" ? (value.limit as Record<string, unknown>) : {};
  const limit = {} as WaterSettings["limit"];
  for (const level of SALT_LEVELS) {
    const n = limits[level];
    limit[level] = level in limits && goodLimit(n) ? n : D.limit[level];
  }
  return { well_ec: well, rain_ec: rain, limit, extra_pct: goodExtra(value.extra_pct) ? value.extra_pct : D.extra_pct };
}

export type WaterProblem = "well" | "rain" | "limit" | "extra";

/** The first field of the Water card to correct, or null when every one is within its bounds. */
export function waterProblem(s: WaterSettings): WaterProblem | null {
  if (!goodWell(s.well_ec)) return "well";
  if (!goodRain(s.rain_ec, s.well_ec)) return "rain";
  if (!SALT_LEVELS.every((level) => goodLimit(s.limit[level]))) return "limit";
  if (!goodExtra(s.extra_pct)) return "extra";
  return null;
}

/** The Water card's fields as typed. */
export interface WaterFields {
  well: string;
  rain: string;
  sensitive: string;
  moderate: string;
  tolerant: string;
  extra: string;
}

/** The numbers the fields hold: an empty limit is no limit, and a figure that cannot be read is NaN, which waterProblem names. */
export function readWaterFields(f: WaterFields): WaterSettings {
  const num = (text: string) => parseDecimal(text) ?? Number.NaN;
  const limit = (text: string) => (text.trim() === "" ? null : num(text));
  return {
    well_ec: num(f.well),
    rain_ec: num(f.rain),
    limit: { sensitive: limit(f.sensitive), moderate: limit(f.moderate), tolerant: limit(f.tolerant) },
    extra_pct: num(f.extra),
  };
}

type Salinity = Pick<WaterSettings, "well_ec" | "rain_ec">;

/** The share of rain, 0 to 1, that keeps the water at or under a limit: none without a limit or above the well, all of it at or under the rain. */
export function rainShare(limit: number | null, s: Salinity): number {
  if (limit === null || limit >= s.well_ec) return 0;
  if (limit <= s.rain_ec) return 1;
  return (s.well_ec - limit) / (s.well_ec - s.rain_ec);
}

/** The salinity of water with this share of rain. */
export function mixEc(share: number, s: Salinity): number {
  return share * s.rain_ec + (1 - share) * s.well_ec;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** The ratios a grower measures by: rain and well parts from 1 to 4, reduced. */
const RATIOS = [1, 2, 3, 4].flatMap((rain) => [1, 2, 3, 4].filter((well) => gcd(rain, well) === 1).map((well) => ({ rain, well })));

/** The simple ratio whose rain share is within three points of this one, the closest; null when none is. */
export function blendRatio(share: number): { rain: number; well: number } | null {
  let best: { rain: number; well: number } | null = null;
  let gap = 0.03 + 1e-9;
  for (const r of RATIOS) {
    const d = Math.abs(r.rain / (r.rain + r.well) - share);
    if (d <= gap) {
      best = r;
      gap = d;
    }
  }
  return best;
}

/** Litres split as shown: the total and the rain part rounded, the well the rest, so the two add up. */
export function splitLitres(litres: number, share: number): { total: number; rain: number; well: number } {
  const total = roundLitres(litres);
  const rain = Math.min(total, roundLitres(litres * share));
  return { total, rain, well: Math.round((total - rain) * 10) / 10 };
}

// ---- the week ---------------------------------------------------------------------

/** One plant record's waterings of the week. */
export interface WeekPlant {
  plant_id: string;
  tag: string;
  quantity: number;
  level: SaltLevel;
  /** false when the species gives no salt tolerance: counted as sensitive. */
  known: boolean;
  waterings: number;
  /** What the calendar asks for, every plant of the record together. */
  litres: number;
  /** With the extra when the water holds well water. */
  applied: number;
  share: number;
}

/** A site's waterings of the week, or a zone's when the site has several. Sums are raw; the screen rounds. */
export interface WeekGroup {
  site: Site;
  /** As first written; "" for plants with no zone. */
  zone: string;
  plants: WeekPlant[];
  litres: number;
  applied: number;
  rain: number;
  well: number;
  /** Waterings whose title states no litres. */
  unmeasured: number;
}

/** The waterings grouped by site and zone, each plant's water split by its group's blend. */
export function weekWater(rows: WateringRow[], s: WaterSettings): WeekGroup[] {
  const groups = new Map<string, WeekGroup>();
  const entries = new Map<string, Map<string, WeekPlant>>();
  for (const row of rows) {
    const plant = row.plant;
    if (!plant) continue;
    const key = `${plant.site}\n${zoneKey(plant.zone)}`;
    let group = groups.get(key);
    if (!group) {
      group = { site: plant.site, zone: (plant.zone ?? "").trim(), plants: [], litres: 0, applied: 0, rain: 0, well: 0, unmeasured: 0 };
      groups.set(key, group);
      entries.set(key, new Map());
    }
    const each = litresOf(row.title);
    if (each === null) {
      group.unmeasured += 1;
      continue;
    }
    const byPlant = entries.get(key) as Map<string, WeekPlant>;
    let entry = byPlant.get(row.plant_id);
    if (!entry) {
      const raw = plant.species?.salinity_tolerance?.level;
      const known = SALT_LEVELS.includes(raw as SaltLevel);
      const level: SaltLevel = known ? (raw as SaltLevel) : "sensitive";
      entry = { plant_id: row.plant_id, tag: plant.tag, quantity: plantsOf(row), level, known, waterings: 0, litres: 0, applied: 0, share: rainShare(s.limit[level], s) };
      byPlant.set(row.plant_id, entry);
      group.plants.push(entry);
    }
    entry.waterings += 1;
    entry.litres += each * plantsOf(row);
  }

  const out: WeekGroup[] = [];
  for (const group of groups.values()) {
    for (const p of group.plants) {
      p.applied = p.share < 1 ? p.litres * (1 + s.extra_pct / 100) : p.litres;
      group.litres += p.litres;
      group.applied += p.applied;
      group.rain += p.applied * p.share;
      group.well += p.applied * (1 - p.share);
    }
    out.push(group);
  }
  return out.sort((a, b) => {
    if (a.site !== b.site) return SITE_ORDER.indexOf(a.site) - SITE_ORDER.indexOf(b.site);
    const za = zoneKey(a.zone);
    const zb = zoneKey(b.zone);
    if (!za || !zb) return za ? -1 : zb ? 1 : 0;
    return za.localeCompare(zb);
  });
}

// ---- the weather beside it ---------------------------------------------------------

export interface WeatherNote {
  /** Rain of the seven days before today, mm. */
  pastRain: number;
  /** Their mean evaporation, mm a day; null without a value. */
  et0: number | null;
  /** Rain forecast from today to six days on, mm. */
  forecastRain: number;
}

export function weatherNote(days: WeatherDay[], today: string): WeatherNote {
  const from = addDays(today, -7);
  const last = addDays(today, 6);
  const past = days.filter((d) => !d.forecast && d.day >= from && d.day < today);
  const et0 = past.map((d) => d.et0_mm).filter((n): n is number => typeof n === "number");
  return {
    pastRain: past.reduce((sum, d) => sum + (d.rain_mm ?? 0), 0),
    et0: et0.length ? et0.reduce((a, b) => a + b, 0) / et0.length : null,
    forecastRain: days.filter((d) => d.day >= today && d.day <= last).reduce((sum, d) => sum + (d.rain_mm ?? 0), 0),
  };
}
