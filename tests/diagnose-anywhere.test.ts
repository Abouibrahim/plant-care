// Diagnose from Capture with no plant chosen first (0.21.0): the rules of the app (the plants near
// the photo, where a plant with no record stands, Claude's name matched to the grower's plants, the
// stored row a lost reply is found in, the shared text) and the name's cleaning the route shares.
import { describe, expect, it } from "vitest";
import {
  distanceM,
  guessName,
  looseFromRow,
  looseResult,
  looseShareText,
  nearbyPlants,
  NEAR_M,
  plantsOfGuess,
  savePlants,
  siteOf,
  SITE_M,
} from "../src/lib/diagnoseAnywhere";
import { cleanGuess, isUnknownGuess, speciesKey } from "../src/lib/plantGuess";
import type { LooseDiagnosis, PlantListItem, Site } from "../src/types";

/** Metres to degrees of latitude near the farm (1e-4 degrees is about 11.1 m). */
const north = (m: number) => m / 111_195;
const FARM = { lat: 36.68, lng: 10.584 };

function plant(id: string, tag: string, o: { site?: Site; at?: number | null; sci?: string | null } = {}): PlantListItem {
  const sci = o.sci === undefined ? "Olea europaea" : o.sci;
  const placed = o.at !== null;
  return {
    id,
    species_id: "s",
    tag,
    quantity: 1,
    site: o.site ?? "farm",
    zone: "",
    lat: placed ? FARM.lat + north(o.at ?? 0) : null,
    lng: placed ? FARM.lng : null,
    planted_on: null,
    source: "nursery",
    rootstock: "",
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    species: sci === null ? null : { id: "s", scientific_name: sci, cultivar: "", common_names: { en: "", fr: "", ar: "", ar_latin: "" } },
  };
}

const diagnosis = {
  summary: "Leaf miner on the young flush.",
  likely_causes: [
    { cause: "Scale", kind: "pest", likelihood: 0.3, evidence: "Brown bumps." },
    { cause: "Citrus leaf miner", kind: "pest", likelihood: 0.8, evidence: "Silvery tunnels." },
  ],
  checks_to_do: ["Turn ten young leaves."],
  organic_treatment: "Prune the worst flush.",
  prevention: "No nitrogen in late summer.",
  urgency: "this_week",
  rephotograph_in_days: 10,
  terms: [],
};
const lemon = { scientific_name: "Citrus limon", common_name: "Lemon", confidence: 0.72 };
const usage = { model: "claude-fable-5-1", input_tokens: 4000, output_tokens: 800, thinking_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

describe("speciesKey", () => {
  it("keeps the genus and species, without author, cultivar or case", () => {
    expect(speciesKey("Olea europaea L. 'Picholine'")).toBe("olea europaea");
    expect(speciesKey("Olea europaea ‘Chemlali’")).toBe("olea europaea");
    expect(speciesKey("  OLEA   Europaea ")).toBe("olea europaea");
  });
  it("leaves out a hybrid sign, so two hybrids of one genus stay apart", () => {
    expect(speciesKey("Citrus × limon")).toBe("citrus limon");
    expect(speciesKey("Citrus x aurantium")).toBe("citrus aurantium");
    expect(speciesKey("Citrus × limon")).not.toBe(speciesKey("Citrus × aurantium"));
  });
  it("drops accents", () => {
    expect(speciesKey("Opúntia ficus-indica")).toBe("opuntia ficus-indica");
  });
});

describe("cleanGuess", () => {
  it("trims the names and clamps the confidence", () => {
    expect(cleanGuess({ scientific_name: " Citrus limon ", common_name: " Lemon ", confidence: 1.4 })).toEqual({ scientific_name: "Citrus limon", common_name: "Lemon", confidence: 1 });
    expect(cleanGuess({ scientific_name: "Citrus limon", common_name: "Lemon", confidence: -2 }).confidence).toBe(0);
  });
  it("reads a blank, an unknown or a missing name as unknown, with no common name and no confidence", () => {
    const unknown = { scientific_name: "unknown", common_name: "", confidence: 0 };
    expect(cleanGuess({ scientific_name: "", common_name: "Lemon", confidence: 0.4 })).toEqual(unknown);
    expect(cleanGuess({ scientific_name: "Unknown", common_name: "?", confidence: 0.3 })).toEqual(unknown);
    expect(cleanGuess(null)).toEqual(unknown);
    expect(cleanGuess({ scientific_name: 3 })).toEqual(unknown);
    expect(isUnknownGuess(cleanGuess(undefined))).toBe(true);
    expect(isUnknownGuess(lemon)).toBe(false);
  });
  it("gives a confidence that is not a number as none", () => {
    expect(cleanGuess({ scientific_name: "Citrus limon", common_name: "", confidence: "high" }).confidence).toBe(0);
  });
});

describe("distanceM", () => {
  it("measures metres on the ground", () => {
    expect(distanceM(FARM, { lat: FARM.lat + north(100), lng: FARM.lng })).toBeCloseTo(100, 0);
    expect(distanceM(FARM, FARM)).toBe(0);
  });
});

describe("nearbyPlants", () => {
  const plants = [plant("a", "OL-10", { at: 25 }), plant("b", "OL-2", { at: 5 }), plant("c", "OL-3", { at: 5 }), plant("d", "OL-4", { at: 12 }), plant("e", "OL-5", { at: 31 }), plant("f", "OL-6", { at: null })];
  it("offers the placed plants within 30 m, nearest first, then by tag as a person counts, at most three", () => {
    const near = nearbyPlants(plants, FARM);
    expect(near.map((n) => n.plant.tag)).toEqual(["OL-2", "OL-3", "OL-4"]);
    expect(near.map((n) => n.metres)).toEqual([5, 5, 12]);
  });
  it("takes a wider circle for a coarser position, and never an unplaced plant", () => {
    const near = nearbyPlants(plants, FARM, 40, 10);
    expect(near.map((n) => n.plant.tag)).toEqual(["OL-2", "OL-3", "OL-4", "OL-10", "OL-5"]);
    expect(NEAR_M).toBe(30);
  });
  it("is empty with no plant near", () => {
    expect(nearbyPlants(plants, { lat: FARM.lat + north(500), lng: FARM.lng })).toEqual([]);
  });
});

describe("siteOf", () => {
  const plants = [plant("a", "OL-1", { at: 0 }), plant("b", "LEM-B", { site: "backyard", at: 20_000 }), plant("c", "OL-9", { at: null })];
  it("is the site of the nearest placed plant within 300 m", () => {
    expect(siteOf(plants, { lat: FARM.lat + north(200), lng: FARM.lng }, "backyard")).toBe("farm");
    expect(siteOf(plants, { lat: FARM.lat + north(20_050), lng: FARM.lng }, "farm")).toBe("backyard");
  });
  it("is elsewhere (null) further than that", () => {
    expect(siteOf(plants, { lat: FARM.lat + north(SITE_M + 50), lng: FARM.lng }, "farm")).toBeNull();
  });
  it("falls back to the site chosen on Capture without a position or without a placed plant", () => {
    expect(siteOf(plants, null, "backyard")).toBe("backyard");
    expect(siteOf([plant("c", "OL-9", { at: null })], FARM, "backyard")).toBe("backyard");
  });
});

describe("the grower's plants of the species Claude named", () => {
  const plants = [
    plant("a", "LEM-10", { sci: "Citrus limon 'Eureka'", at: 50 }),
    plant("b", "LEM-2", { sci: "Citrus × limon", at: null }),
    plant("c", "OL-1", { sci: "Olea europaea", at: 1 }),
    plant("d", "LEM-1", { sci: "Citrus limon", at: 10 }),
    plant("e", "X-1", { sci: null }),
  ];
  it("matches the genus and species whatever the cultivar or hybrid sign, by tag", () => {
    expect(plantsOfGuess(plants, lemon).map((p) => p.tag)).toEqual(["LEM-1", "LEM-2", "LEM-10"]);
  });
  it("offers none for a plant Claude could not name", () => {
    expect(plantsOfGuess(plants, cleanGuess(null))).toEqual([]);
  });
  it("puts the placed ones nearest first, with their distance, and the unplaced ones after, by tag", () => {
    const rows = savePlants(plants, lemon, FARM);
    expect(rows.map((r) => [r.plant.tag, r.metres])).toEqual([
      ["LEM-1", 10],
      ["LEM-10", 50],
      ["LEM-2", undefined],
    ]);
    expect(savePlants(plants, lemon, null).map((r) => [r.plant.tag, r.metres])).toEqual([
      ["LEM-1", undefined],
      ["LEM-2", undefined],
      ["LEM-10", undefined],
    ]);
  });
});

describe("a diagnosis with no plant as answered and as stored", () => {
  const ASKED = "2026-12-16T09:00:00.000Z";
  it("reads the diagnosis and cleans the name beside it", () => {
    const read = looseResult({ ...diagnosis, ...usage, note: "", plant: { scientific_name: " Citrus limon ", common_name: "Lemon", confidence: 3 } });
    expect(read?.plant).toEqual({ scientific_name: "Citrus limon", common_name: "Lemon", confidence: 1 });
    expect(read?.summary).toBe(diagnosis.summary);
    expect(looseResult({ plant: lemon })).toBeNull();
    expect(looseResult(null)).toBeNull();
  });
  it("is found in the settings row only for the request sent at that time", () => {
    const row = { asked_at: ASKED, result: { ...diagnosis, ...usage, note: "spots", plant: lemon } };
    expect(looseFromRow(row, ASKED)?.plant).toEqual(lemon);
    expect(looseFromRow(row, "2026-12-16T08:59:00.000Z")).toBeNull();
    expect(looseFromRow(null, ASKED)).toBeNull();
    expect(looseFromRow({ asked_at: ASKED, result: "junk" }, ASKED)).toBeNull();
  });
});

describe("the shared text", () => {
  it("names the plant with its confidence, then the summary, the causes by likelihood, the checks, the treatment and the prevention", () => {
    const text = looseShareText({ ...(diagnosis as unknown as LooseDiagnosis), plant: lemon });
    expect(text.split("\n")).toEqual([
      "Plant: Lemon, Citrus limon (72 %)",
      "",
      "Leaf miner on the young flush.",
      "",
      "Likely causes:",
      "- Citrus leaf miner (80 %)",
      "- Scale (30 %)",
      "",
      "Checks:",
      "- Turn ten young leaves.",
      "",
      "Treatment: Prune the worst flush.",
      "",
      "Prevention: No nitrogen in late summer.",
    ]);
  });
  it("says when the plant was not named, and names a plant with no English name by its scientific one", () => {
    expect(looseShareText({ ...(diagnosis as unknown as LooseDiagnosis), plant: cleanGuess(null) }).split("\n")[0]).toBe("Plant: not named");
    const fig = { scientific_name: "Ficus carica", common_name: "", confidence: 0.5 };
    expect(looseShareText({ ...(diagnosis as unknown as LooseDiagnosis), plant: fig }).split("\n")[0]).toBe("Plant: Ficus carica (50 %)");
    expect(guessName(fig)).toBe("Ficus carica");
    expect(guessName(lemon)).toBe("Lemon");
  });
});
