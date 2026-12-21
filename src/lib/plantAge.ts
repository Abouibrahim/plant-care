// The pure rules for planting dates estimated from photos: cleaning Claude's numbers, the date,
// which plants to send, and the "estimated" mark. Shared by the app and the functions (api/ imports
// this file), so it imports only types and dates.ts.
import type { AgeEstimate, AgeRow } from "../types.js";
import type { Strings } from "../i18n/en.js";
import { isoDate, parseIso } from "./dates.js";

export const AGE_KEY_PREFIX = "age:";

export function ageKey(plantId: string): string {
  return `${AGE_KEY_PREFIX}${plantId}`;
}

const MAX_YEARS = 150;

function unclear(raw: AgeEstimate): AgeEstimate {
  return { ...raw, judgeable: false, low_years: 0, best_years: 0, high_years: 0 };
}

/** Sorts the range, clamps the best guess into it; unclear when any year is out of bounds. */
export function cleanAgeEstimate(raw: AgeEstimate): AgeEstimate {
  const years = [raw.low_years, raw.best_years, raw.high_years];
  if (!raw.judgeable || years.some((y) => typeof y !== "number" || !Number.isFinite(y) || y < 0 || y > MAX_YEARS)) return unclear(raw);
  const [low, high] = [Math.min(raw.low_years, raw.high_years), Math.max(raw.low_years, raw.high_years)];
  const best = Math.min(Math.max(raw.best_years, low), high);
  return { ...raw, low_years: low, best_years: best, high_years: high };
}

/** The 1st of the month `bestYears` before today ("YYYY-MM-DD"). */
export function estimatedPlantedOn(today: string, bestYears: number): string {
  const p = parseIso(today);
  if (!p) return today;
  const months = Math.round(bestYears * 12);
  const index = p.y * 12 + (p.m - 1) - months;
  return isoDate(Math.floor(index / 12), (((index % 12) + 12) % 12) + 1, 1);
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";

/** A stored `age:<plant id>` value, or null when it is not one. */
export function ageRowFrom(raw: unknown): AgeRow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.status !== "estimated" && r.status !== "unclear") return null;
  if (!isNum(r.low_years) || !isNum(r.best_years) || !isNum(r.high_years)) return null;
  if (r.planted_on !== null && !isStr(r.planted_on)) return null;
  if (!Array.isArray(r.photo_ids) || !r.photo_ids.every(isStr)) return null;
  if (!isStr(r.evidence) || !isStr(r.photo_advice) || !isStr(r.asked_at) || !isStr(r.at)) return null;
  return {
    status: r.status,
    low_years: r.low_years,
    best_years: r.best_years,
    high_years: r.high_years,
    planted_on: r.planted_on as string | null,
    photo_ids: r.photo_ids as string[],
    evidence: r.evidence,
    photo_advice: r.photo_advice,
    asked_at: r.asked_at,
    at: r.at,
  };
}

/** True while the plant's date is the one the estimate wrote. */
export function isEstimatedDate(plantedOn: string | null, row: AgeRow | null): boolean {
  return !!row && row.status === "estimated" && plantedOn !== null && row.planted_on === plantedOn;
}

/** The two newest photos, newest first. */
export function pickAgePhotos<P extends { id: string; taken_at: string }>(photos: P[]): P[] {
  return [...photos].sort((a, b) => (a.taken_at < b.taken_at ? 1 : a.taken_at > b.taken_at ? -1 : 0)).slice(0, 2);
}

type AgePlant = { id: string; tag: string; planted_on: string | null };
type AgePhotos = Map<string, Array<{ id: string; taken_at: string }>>;

/** Each undated plant (sorted by tag) with what to do about it: send it, no photo, or unclear on the same photos. */
// The Plants list's order of tags (plantList.ts), built here to keep this file light.
const TAGS = new Intl.Collator(undefined, { numeric: true });

function classifyUndated(plants: AgePlant[], photosByPlant: AgePhotos, rows: Map<string, AgeRow>) {
  const out: Array<{ id: string; kind: "send" | "noPhoto" | "skipped" }> = [];
  const sorted = [...plants].filter((p) => p.planted_on === null).sort((a, b) => TAGS.compare(a.tag, b.tag));
  for (const plant of sorted) {
    const picked = pickAgePhotos(photosByPlant.get(plant.id) ?? []).map((p) => p.id);
    if (picked.length === 0) {
      out.push({ id: plant.id, kind: "noPhoto" });
      continue;
    }
    const row = rows.get(plant.id);
    const same = row && row.status === "unclear" && row.photo_ids.length === picked.length && row.photo_ids.every((id, i) => id === picked[i]);
    out.push({ id: plant.id, kind: same ? "skipped" : "send" });
  }
  return out;
}

/** Which undated plants to send (sorted by tag) and which have no photo. */
export function plantsToEstimate(plants: AgePlant[], photosByPlant: AgePhotos, rows: Map<string, AgeRow>): { toSend: string[]; noPhoto: string[] } {
  const c = classifyUndated(plants, photosByPlant, rows);
  return { toSend: c.filter((x) => x.kind === "send").map((x) => x.id), noPhoto: c.filter((x) => x.kind === "noPhoto").map((x) => x.id) };
}

/** Undated plants that need a whole-plant photo: no photo yet, or unclear on the photos they still have. By tag. */
export function needsPhoto(plants: AgePlant[], photosByPlant: AgePhotos, rows: Map<string, AgeRow>): string[] {
  return classifyUndated(plants, photosByPlant, rows).filter((x) => x.kind !== "send").map((x) => x.id);
}

/** "8 to 14 months" while the high end is under two years, else "2 to 4 yrs"; one value when both ends round the same. */
export function ageRangeWords(row: AgeRow, t: Strings): string {
  if (row.high_years < 2) {
    const lo = Math.round(row.low_years * 12);
    const hi = Math.round(row.high_years * 12);
    if (hi < 1) return t.plantAge.underMonth;
    return lo === hi ? t.plantAge.aboutMonths(hi) : t.plantAge.rangeMonths(lo, hi);
  }
  const lo = Math.round(row.low_years);
  const hi = Math.round(row.high_years);
  return lo === hi ? t.plantAge.aboutYears(hi) : t.plantAge.rangeYears(lo, hi);
}

/** "Dec 2023" / "déc. 2023": the month of an estimated date, in the app's language. */
export function estimatedMonthWords(iso: string, locale: string): string {
  const p = parseIso(iso);
  if (!p) return iso;
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(p.y, p.m - 1, 1)));
}
