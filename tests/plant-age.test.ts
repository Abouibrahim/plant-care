import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en";
import { fr } from "../src/i18n/fr";
import { ageKey, ageRangeWords, ageRowFrom, cleanAgeEstimate, estimatedMonthWords, estimatedPlantedOn, isEstimatedDate, needsPhoto, pickAgePhotos, plantsToEstimate } from "../src/lib/plantAge";
import type { AgeEstimate, AgeRow } from "../src/types";

const est = (o: Partial<AgeEstimate> = {}): AgeEstimate => ({ judgeable: true, low_years: 2, best_years: 3, high_years: 4, evidence: "trunk", photo_advice: "", ...o });
const row = (o: Partial<AgeRow> = {}): AgeRow => ({
  status: "estimated", low_years: 2, best_years: 3, high_years: 4, planted_on: "2023-12-01", photo_ids: [], evidence: "e", photo_advice: "", asked_at: "a", at: "b", ...o,
});

describe("plant age rules", () => {
  it("keys the row", () => expect(ageKey("p1")).toBe("age:p1"));
  it("dates the best guess to the 1st of the month", () => {
    expect(estimatedPlantedOn("2026-12-21", 3)).toBe("2023-12-01");
    expect(estimatedPlantedOn("2026-12-21", 0.4)).toBe("2026-07-01");
    expect(estimatedPlantedOn("2026-03-01", 0)).toBe("2026-03-01");
    expect(estimatedPlantedOn("2026-02-10", 0.25)).toBe("2025-11-01");
  });
  it("sorts the range and clamps the best guess", () => {
    expect(cleanAgeEstimate(est({ low_years: 4, best_years: 9, high_years: 2 }))).toMatchObject({ judgeable: true, low_years: 2, best_years: 4, high_years: 4 });
  });
  it.each([[-1], [NaN], [151], [Infinity]])("treats %s years as unclear", (bad) => {
    expect(cleanAgeEstimate(est({ best_years: bad })).judgeable).toBe(false);
    expect(cleanAgeEstimate(est({ low_years: bad })).judgeable).toBe(false);
  });
  it("keeps a judgeable:false answer unclear even with numbers", () => {
    expect(cleanAgeEstimate(est({ judgeable: false, best_years: 3 }))).toMatchObject({ judgeable: false, best_years: 0, low_years: 0, high_years: 0, evidence: "trunk" });
  });
  it("marks a date estimated only while it matches the row", () => {
    expect(isEstimatedDate("2023-12-01", row())).toBe(true);
    expect(isEstimatedDate("2024-03-15", row())).toBe(false);
    expect(isEstimatedDate(null, row({ status: "unclear", planted_on: null }))).toBe(false);
    expect(isEstimatedDate("2023-12-01", null)).toBe(false);
  });
  it("picks the two newest photos, newest first", () => {
    const ps = [{ id: "a", taken_at: "2026-01-01" }, { id: "c", taken_at: "2026-03-01" }, { id: "b", taken_at: "2026-02-01" }];
    expect(pickAgePhotos(ps).map((p) => p.id)).toEqual(["c", "b"]);
  });
  it("orders the plants like the Plants list: F2 before F10", () => {
    const plants = [{ id: "a", tag: "F10", planted_on: null }, { id: "b", tag: "F2", planted_on: null }];
    const photos = new Map([["a", [{ id: "a1", taken_at: "2026-01-01" }]], ["b", [{ id: "b1", taken_at: "2026-01-01" }]]]);
    expect(plantsToEstimate(plants, photos, new Map()).toSend).toEqual(["b", "a"]);
  });
  it("skips an unclear plant until a new photo arrives", () => {
    const plants = [
      { id: "p4", tag: "D", planted_on: null }, { id: "p3", tag: "C", planted_on: "2020-01-01" },
      { id: "p2", tag: "B", planted_on: null }, { id: "p1", tag: "A", planted_on: null },
    ];
    const photos = new Map([
      ["p1", [{ id: "a1", taken_at: "2026-01-01" }, { id: "a2", taken_at: "2026-02-01" }]],
      ["p2", [{ id: "b1", taken_at: "2026-01-01" }, { id: "b2", taken_at: "2026-02-01" }]],
      ["p3", [{ id: "c1", taken_at: "2026-01-01" }]],
    ]);
    const rows = new Map([
      ["p1", row({ status: "unclear", planted_on: null, photo_ids: ["a2", "a1"] })],
      ["p2", row({ status: "unclear", planted_on: null, photo_ids: ["b1"] })],
    ]);
    expect(plantsToEstimate(plants, photos, rows)).toEqual({ toSend: ["p2"], noPhoto: ["p4"] });
  });
  it("sends again a plant whose estimated date was cleared", () => {
    const photos = new Map([["p1", [{ id: "a1", taken_at: "2026-01-01" }]]]);
    const rows = new Map([["p1", row({ photo_ids: ["a1"] })]]);
    expect(plantsToEstimate([{ id: "p1", tag: "A", planted_on: null }], photos, rows).toSend).toEqual(["p1"]);
  });
  it("lists the undated plants that need a whole-plant photo, by tag", () => {
    const plants = [
      { id: "p1", tag: "D", planted_on: null }, // unclear, same photos: needs a photo
      { id: "p2", tag: "C", planted_on: null }, // never asked: will be sent
      { id: "p3", tag: "B", planted_on: "2020-01-01" }, // dated
      { id: "p4", tag: "A", planted_on: null }, // no photo
      { id: "p5", tag: "E", planted_on: null }, // unclear, but a newer photo: will be sent
    ];
    const photos = new Map([
      ["p1", [{ id: "a1", taken_at: "2026-01-01" }]],
      ["p2", [{ id: "a2", taken_at: "2026-01-01" }]],
      ["p5", [{ id: "n5", taken_at: "2026-02-01" }]],
    ]);
    const rows = new Map([
      ["p1", row({ status: "unclear", planted_on: null, photo_ids: ["a1"] })],
      ["p5", row({ status: "unclear", planted_on: null, photo_ids: ["o5"] })],
    ]);
    expect(needsPhoto(plants, photos, rows)).toEqual(["p4", "p1"]);
    const all = plantsToEstimate(plants, photos, rows);
    expect(all.toSend).toEqual(["p2", "p5"]);
  });
  it("reads a malformed row as null and a good one back", () => {
    expect(ageRowFrom({ status: "maybe" })).toBeNull();
    expect(ageRowFrom(null)).toBeNull();
    expect(ageRowFrom({ ...row(), best_years: NaN })).toBeNull();
    expect(ageRowFrom({ ...row(), photo_ids: [1] })).toBeNull();
    expect(ageRowFrom(row())).toEqual(row());
    expect(ageRowFrom(row({ status: "unclear", planted_on: null }))?.planted_on).toBeNull();
  });
  it("words the range in months under two years", () => {
    expect(ageRangeWords(row({ low_years: 0.7, high_years: 1.2 }), en)).toBe("8 to 14 months");
    expect(ageRangeWords(row({ low_years: 2, high_years: 4 }), en)).toBe("2 to 4 yrs");
    expect(ageRangeWords(row({ low_years: 2, high_years: 4 }), fr)).toBe("2 à 4 ans");
  });
  it("prints one value when both ends round the same", () => {
    expect(ageRangeWords(row({ low_years: 2.1, high_years: 2.3 }), en)).toBe("about 2 yrs");
    expect(ageRangeWords(row({ low_years: 2.1, high_years: 2.3 }), fr)).toBe("environ 2 ans");
    expect(ageRangeWords(row({ low_years: 0.65, high_years: 0.68 }), en)).toBe("about 8 months");
    expect(ageRangeWords(row({ low_years: 0.65, high_years: 0.68 }), fr)).toBe("environ 8 mois");
  });
  it("says under 1 month when the high end rounds to 0 months", () => {
    expect(ageRangeWords(row({ low_years: 0, high_years: 0.03 }), en)).toBe("under 1 month");
    expect(ageRangeWords(row({ low_years: 0, high_years: 0.03 }), fr)).toBe("moins d'un mois");
  });
  it("words the estimated month in the app's locale", () => {
    expect(estimatedMonthWords("2023-12-01", "en")).toBe("Dec 2023");
    expect(estimatedMonthWords("2023-12-01", "fr")).toBe("déc. 2023");
    expect(estimatedMonthWords("nonsense", "en")).toBe("nonsense");
  });
});
