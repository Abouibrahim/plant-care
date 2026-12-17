// Diagnose from the camera with no plant chosen first (0.21.0): the plants near where the photo was
// taken, where a plant with no record stands, Claude's name for it matched to the grower's own
// plants, and the stored row a lost reply is found in. Pure rules of the app; the name's cleaning,
// which the route uses too, is in plantGuess.ts.
import { t } from "../i18n";
import { problemResult, sortedCauses } from "./diagnosis";
import { cleanGuess, isUnknownGuess, speciesKey } from "./plantGuess";
import type { LooseDiagnosis, PlantGuess, PlantListItem, ProblemAiResult, Site } from "../types";

/** Plants this close to the photo's position are offered first. */
export const NEAR_M = 30;
/** At most this many of them. */
export const NEAR_MAX = 3;
/** A photo within this distance of a plant is taken at that plant's site; further away, it is elsewhere. */
export const SITE_M = 300;

export interface Point {
  lat: number;
  lng: number;
}

/** The distance between two positions, metres (haversine; exact enough over a farm). */
export function distanceM(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function positioned<P extends Pick<PlantListItem, "lat" | "lng">>(plant: P): plant is P & Point {
  return typeof plant.lat === "number" && typeof plant.lng === "number" && Number.isFinite(plant.lat) && Number.isFinite(plant.lng);
}

/** Tags in the order a person counts them: "A2" before "A10". */
function byTag(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

export interface NearPlant<P> {
  plant: P;
  /** Whole metres. */
  metres: number;
}

/** The plants with a position within `radius` metres of the point, nearest first (then by tag), at most `max`. */
export function nearbyPlants<P extends Pick<PlantListItem, "tag" | "lat" | "lng">>(plants: P[], point: Point, radius = NEAR_M, max = NEAR_MAX): Array<NearPlant<P>> {
  return plants
    .filter(positioned)
    .map((plant) => ({ plant: plant as P, exact: distanceM(point, plant) }))
    .filter((n) => n.exact <= radius)
    .sort((a, b) => a.exact - b.exact || byTag(a.plant.tag, b.plant.tag))
    .slice(0, max)
    .map((n) => ({ plant: n.plant, metres: Math.round(n.exact) }));
}

/**
 * Where a plant with no record most likely stands: the site of the nearest positioned plant when the
 * photo was taken within SITE_M of it, elsewhere (null) when further; without a position, or with no
 * plant placed, the fallback (the site last chosen on Capture).
 */
export function siteOf(plants: Array<Pick<PlantListItem, "site" | "lat" | "lng">>, point: Point | null, fallback: Site): Site | null {
  if (!point) return fallback;
  let best: { site: Site; m: number } | null = null;
  for (const p of plants) {
    if (!positioned(p)) continue;
    const m = distanceM(point, p);
    if (!best || m < best.m) best = { site: p.site, m };
  }
  if (!best) return fallback;
  return best.m <= SITE_M ? best.site : null;
}

/** The grower's plants of the species Claude named (genus and species compared, cultivar aside), by tag; none for an unknown plant. */
export function plantsOfGuess<P extends Pick<PlantListItem, "tag" | "species">>(plants: P[], guess: PlantGuess): P[] {
  if (isUnknownGuess(guess)) return [];
  const key = speciesKey(guess.scientific_name);
  return plants.filter((p) => p.species && speciesKey(p.species.scientific_name) === key).sort((a, b) => byTag(a.tag, b.tag));
}

/**
 * The plants a diagnosis with no plant is offered to be saved to: the grower's plants of the species
 * Claude named, each with its distance from the point when both positions are known, nearest first,
 * then the unplaced ones by tag.
 */
export function savePlants<P extends Pick<PlantListItem, "tag" | "species" | "lat" | "lng">>(
  plants: P[],
  guess: PlantGuess,
  point: Point | null,
): Array<{ plant: P; metres?: number }> {
  const rows = plantsOfGuess(plants, guess).map((plant) => ({ plant, metres: point && positioned(plant) ? Math.round(distanceM(point, plant)) : undefined }));
  return rows.sort((a, b) => (a.metres ?? Infinity) - (b.metres ?? Infinity) || byTag(a.plant.tag, b.plant.tag));
}

/** A diagnosis with no plant as stored or answered: the diagnosis read as a problem photo's, the plant's name beside it; null when it is not one. */
export function looseResult(raw: unknown): (LooseDiagnosis & ProblemAiResult) | null {
  const diagnosis = problemResult(raw);
  if (!diagnosis) return null;
  return { ...diagnosis, plant: cleanGuess((raw as { plant?: unknown }).plant) };
}

/** The diagnosis in the settings row LOOSE_DIAGNOSIS_KEY when it answers the request sent at `askedAt`; null otherwise. */
export function looseFromRow(raw: unknown, askedAt: string): (LooseDiagnosis & ProblemAiResult) | null {
  const row = (raw && typeof raw === "object" ? raw : {}) as { asked_at?: unknown; result?: unknown };
  if (row.asked_at !== askedAt) return null;
  return looseResult(row.result);
}

/** The name a guess is shown by: the English name, else the scientific one. */
export function guessName(guess: PlantGuess): string {
  return guess.common_name || guess.scientific_name;
}

/** A diagnosis with no plant as plain text for the share sheet: the plant, the summary, the causes, the checks, the treatment and the prevention. */
export function looseShareText(d: LooseDiagnosis): string {
  const s = t.diagnoseAny.shareText;
  const plant = isUnknownGuess(d.plant)
    ? s.unknown
    : s.plant(d.plant.common_name ? `${d.plant.common_name}, ${d.plant.scientific_name}` : d.plant.scientific_name, Math.round(d.plant.confidence * 100));
  const lines = [plant, "", d.summary];
  const causes = sortedCauses(d);
  if (causes.length > 0) lines.push("", `${s.causes}:`, ...causes.map((c) => `- ${c.cause} (${Math.round(c.likelihood * 100)} %)`));
  if (d.checks_to_do.length > 0) lines.push("", `${s.checks}:`, ...d.checks_to_do.map((c) => `- ${c}`));
  if (d.organic_treatment) lines.push("", `${s.treatment}: ${d.organic_treatment}`);
  if (d.prevention) lines.push("", `${s.prevention}: ${d.prevention}`);
  return lines.join("\n");
}
