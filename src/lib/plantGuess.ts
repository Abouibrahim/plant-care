// Claude's name for a plant that has no record (0.21.0), as the route stores it and the app reads it:
// the genus and species compared without author or cultivar, and the guess cleaned. The route imports
// this file, so its imports carry the .js extension Node's resolution needs.
import type { PlantGuess } from "../types.js";

/**
 * "Olea europaea L. 'Picholine'" → "olea europaea": the genus and species, lower case, for comparing
 * names; a cultivar in quotes and a hybrid sign are left out ("Citrus × aurantium" → "citrus aurantium").
 */
export function speciesKey(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['‘’"][^'‘’"]*['‘’"]/g, " ")
    .split(/[^a-z×-]+/)
    .filter((w) => w !== "" && w !== "×" && w !== "x");
  return words.slice(0, 2).join(" ");
}

export function isUnknownGuess(guess: PlantGuess): boolean {
  const key = speciesKey(guess.scientific_name);
  return key === "" || key === "unknown";
}

/** Claude's name for the plant as the app keeps it: trimmed, a confidence between 0 and 1, "unknown" for a blank name. */
export function cleanGuess(raw: unknown): PlantGuess {
  const g = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof PlantGuess, unknown>>;
  const scientific = typeof g.scientific_name === "string" ? g.scientific_name.trim() : "";
  const common = typeof g.common_name === "string" ? g.common_name.trim() : "";
  const confidence = typeof g.confidence === "number" && Number.isFinite(g.confidence) ? Math.max(0, Math.min(1, g.confidence)) : 0;
  const unknown = scientific === "" || speciesKey(scientific) === "unknown";
  return { scientific_name: unknown ? "unknown" : scientific, common_name: unknown ? "" : common, confidence: unknown ? 0 : confidence };
}
