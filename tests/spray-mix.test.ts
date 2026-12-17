// The spray mix's rules (Phase 22): a rate copied from a label turned into the amount for a tank,
// the numbers the grower types, and the shelf of products and sprayer sizes as it is stored.
import { describe, expect, it } from "vitest";
import { looksLikeThousands, parseDecimal, readFigure, roundAmount, roundLitres } from "../src/lib/numbers";
import { addTank, displayAmount, displayRange, draftOf, mixAmount, perLitre, readDraft, sprayShelf, type ProductDraft, type RatePart } from "../src/lib/sprayMix";

describe("parseDecimal", () => {
  it("reads a dot or a comma", () => {
    expect(parseDecimal("1.5")).toBe(1.5);
    expect(parseDecimal(" 1,5 ")).toBe(1.5);
    expect(parseDecimal("16")).toBe(16);
  });

  it("refuses the rest", () => {
    for (const s of ["", " ", "abc", "1.2.3", "1,5,0", "--1", "1 5", "1e3"]) expect(parseDecimal(s)).toBeNull();
  });
});

describe("a figure that reads as a thousand or as a decimal", () => {
  it("is a dot or comma before exactly three figures, after a whole part of 1 to 999", () => {
    for (const s of ["1.000", "1,000", " 2,500 ", "100.000", "12.125"]) expect(looksLikeThousands(s)).toBe(true);
    for (const s of ["1.5", "0,125", "0.500", "1000", "1.0000", "16", "1 000", "", "abc"]) expect(looksLikeThousands(s)).toBe(false);
  });

  it("gives a field no value, and says so", () => {
    expect(readFigure("1.000", 0.1, 2000)).toEqual({ value: null, thousands: true });
    expect(readFigure("1,000", 0.1, 2000)).toEqual({ value: null, thousands: true });
    expect(readFigure("1000", 0.1, 2000)).toEqual({ value: 1000, thousands: false });
    expect(readFigure("16", 0.1, 2000)).toEqual({ value: 16, thousands: false });
    expect(readFigure("2500", 0.1, 2000)).toEqual({ value: null, thousands: false });
    expect(readFigure("", 0.1, 2000)).toEqual({ value: null, thousands: false });
  });

  it("is not a thousand grouped by spaces, the French way, which reads at once", () => {
    expect(parseDecimal("1 000")).toBe(1000);
    expect(parseDecimal("1\u00a0000")).toBe(1000);
    expect(parseDecimal("12\u202f500,5")).toBe(12500.5);
    expect(parseDecimal("1 000 000")).toBe(1000000);
    expect(readFigure("1 000", 0.1, 2000)).toEqual({ value: 1000, thousands: false });
    for (const s of ["1 00", "1000 000", "1 000 00", "1  000"]) expect(parseDecimal(s)).toBeNull();
  });
});

describe("roundLitres and roundAmount", () => {
  it("rounds litres in steps that grow with the amount", () => {
    expect(roundLitres(7.26)).toBe(7.3);
    expect(roundLitres(63.4)).toBe(63);
    expect(roundLitres(632.5)).toBe(635);
    expect(roundLitres(1234)).toBe(1230);
    expect(roundLitres(0)).toBe(0);
  });

  it("rounds a product amount to a tenth below 10, to whole numbers above", () => {
    expect(roundAmount(2.44)).toBe(2.4);
    expect(roundAmount(24.4)).toBe(24);
  });
});

describe("perLitre and mixAmount", () => {
  const p = (x: Partial<RatePart>): RatePart => ({ unit: "ml", basis: "per_100l", rate: 150, rate_max: null, water_per_ha: null, ...x });

  it("a rate per 100 L", () => expect(mixAmount(p({}), 16)).toEqual({ min: 24, max: 24, unit: "ml" }));

  it("a range", () => expect(mixAmount(p({ rate: 100, rate_max: 150 }), 16)).toEqual({ min: 16, max: 24, unit: "ml" }));

  it("a percent of a liquid", () => expect(mixAmount(p({ basis: "percent", rate: 2 }), 16)).toEqual({ min: 320, max: 320, unit: "ml" }));

  it("a percent of a solid", () => expect(mixAmount(p({ unit: "g", basis: "percent", rate: 1, rate_max: 2 }), 16)).toEqual({ min: 160, max: 320, unit: "g" }));

  it("a rate per hectare, through the label's water per hectare", () => {
    expect(mixAmount(p({ unit: "kg", basis: "per_ha", rate: 1, water_per_ha: 1000 }), 16)).toEqual({ min: 16, max: 16, unit: "g" });
    expect(mixAmount(p({ unit: "l", basis: "per_ha", rate: 2, water_per_ha: 400 }), 16)).toEqual({ min: 80, max: 80, unit: "ml" });
  });

  it("a rate per litre", () => expect(mixAmount(p({ unit: "g", basis: "per_l", rate: 3 }), 5)).toEqual({ min: 15, max: 15, unit: "g" }));

  it("litres per 100 L", () => expect(mixAmount(p({ unit: "l", rate: 1.5 }), 16)).toEqual({ min: 240, max: 240, unit: "ml" }));

  it("nothing without the water per hectare, or without a tank", () => {
    expect(perLitre(p({ basis: "per_ha", water_per_ha: null }))).toBeNull();
    expect(mixAmount(p({}), 0)).toBeNull();
    expect(mixAmount(p({}), Number.NaN)).toBeNull();
  });
});

describe("displayAmount", () => {
  it("moves to litres or kilograms from 1,000 and rounds", () => {
    expect(displayAmount(1250, "ml")).toEqual({ value: 1.25, unit: "l" });
    expect(displayAmount(2.44, "ml")).toEqual({ value: 2.4, unit: "ml" });
    expect(displayAmount(999.6, "g")).toEqual({ value: 1, unit: "kg" });
    expect(displayAmount(320, "g")).toEqual({ value: 320, unit: "g" });
  });
});

describe("displayRange", () => {
  it("shows both ends in one unit, the larger one's", () => {
    expect(displayRange({ min: 16, max: 24, unit: "ml" })).toEqual({ min: 16, max: 24, unit: "ml" });
    expect(displayRange({ min: 900, max: 1200, unit: "ml" })).toEqual({ min: 0.9, max: 1.2, unit: "l" });
    expect(displayRange({ min: 1500, max: 2250, unit: "g" })).toEqual({ min: 1.5, max: 2.25, unit: "kg" });
  });

  it("rounds each end first, so 999.6 mL is a litre", () => {
    expect(displayRange({ min: 7.25, max: 9.96, unit: "ml" })).toEqual({ min: 7.3, max: 10, unit: "ml" });
    expect(displayRange({ min: 500, max: 999.6, unit: "ml" })).toEqual({ min: 0.5, max: 1, unit: "l" });
  });
});

describe("readDraft", () => {
  const d = (x: Partial<ProductDraft>): ProductDraft => ({ name: "Neem", unit: "ml", basis: "per_100l", rate: "150", rate_max: "", water_per_ha: "", note: "", ...x });

  it("keeps a good product", () => {
    expect(readDraft(d({ rate: "100", rate_max: "150" }), "a")).toEqual({
      product: { id: "a", name: "Neem", unit: "ml", basis: "per_100l", rate: 100, rate_max: 150, water_per_ha: null, note: "" },
    });
  });

  it("keeps the water per hectare only for a rate per hectare", () => {
    expect(readDraft(d({ basis: "per_ha", unit: "l", rate: "2", water_per_ha: "400" }), "a")).toMatchObject({ product: { water_per_ha: 400 } });
    expect(readDraft(d({ water_per_ha: "400" }), "a")).toMatchObject({ product: { water_per_ha: null } });
  });

  it("names each problem", () => {
    expect(readDraft(d({ name: "  " }), "a")).toEqual({ problem: "name" });
    for (const rate of ["", "0", "-1", "abc"]) expect(readDraft(d({ rate }), "a")).toEqual({ problem: "rate" });
    expect(readDraft(d({ rate: "150", rate_max: "100" }), "a")).toEqual({ problem: "range" });
    expect(readDraft(d({ rate_max: "lots" }), "a")).toEqual({ problem: "range" });
    expect(readDraft(d({ basis: "per_ha", water_per_ha: "" }), "a")).toEqual({ problem: "water" });
    expect(readDraft(d({ basis: "percent", rate: "120" }), "a")).toEqual({ problem: "percent" });
    expect(readDraft(d({ basis: "percent", rate: "1", rate_max: "101" }), "a")).toEqual({ problem: "percent" });
  });

  it("refuses a figure that reads as a thousand or as a decimal, in the rate, its range and the water", () => {
    const ha = (x: Partial<ProductDraft>) => d({ basis: "per_ha", unit: "l", rate: "2", water_per_ha: "400", ...x });
    expect(readDraft(ha({ water_per_ha: "1.000" }), "a")).toEqual({ problem: "thousands" });
    expect(readDraft(ha({ water_per_ha: "1,000" }), "a")).toEqual({ problem: "thousands" });
    expect(readDraft(ha({ rate: "1.500" }), "a")).toEqual({ problem: "thousands" });
    expect(readDraft(ha({ rate_max: "2,500" }), "a")).toEqual({ problem: "thousands" });
    // The water field is not used for another basis, so what it holds does not stop the form.
    expect(readDraft(d({ water_per_ha: "1.000" }), "a")).toMatchObject({ product: { water_per_ha: null } });
  });

  it("opens a stored product in a form that saves it unchanged, three decimals included", () => {
    const p = { id: "a", name: "Neem", unit: "ml" as const, basis: "per_l" as const, rate: 1.125, rate_max: 2.25, water_per_ha: null, note: "" };
    expect(readDraft(draftOf(p), "a")).toEqual({ product: p });
    const ha = { ...p, basis: "per_ha" as const, rate: 2, rate_max: null, water_per_ha: 1000 };
    expect(readDraft(draftOf(ha), "a")).toEqual({ product: ha });
  });

  it("reads a water per hectare typed 1000 or 1 000", () => {
    const ha = (x: Partial<ProductDraft>) => d({ basis: "per_ha", unit: "l", rate: "2", water_per_ha: "400", ...x });
    expect(readDraft(ha({ water_per_ha: "1000" }), "a")).toMatchObject({ product: { water_per_ha: 1000 } });
    expect(readDraft(ha({ water_per_ha: "1 000" }), "a")).toMatchObject({ product: { water_per_ha: 1000 } });
  });

  it("trims and cuts, and drops a range that is one figure", () => {
    const r = readDraft(d({ name: ` ${"x".repeat(90)} `, rate_max: "150", note: ` ${"y".repeat(400)}` }), "a");
    if (!("product" in r)) throw new Error("refused");
    expect(r.product.name).toBe("x".repeat(80));
    expect(r.product.note).toBe("y".repeat(300));
    expect(r.product.rate_max).toBeNull();
  });
});

describe("sprayShelf and addTank", () => {
  const soap = { id: "a", name: "Soap", unit: "ml", basis: "percent", rate: 2, rate_max: null, water_per_ha: null, note: "" };

  it("cleans a stored row", () => {
    expect(
      sprayShelf({
        products: [soap, { ...soap }, { ...soap, id: "b", unit: "oz" }, { ...soap, id: "c", basis: "per_ha" }, { ...soap, id: "d", rate: 0 }, { ...soap, id: "e", name: " " }],
        tanks: [16, "5", 16, 0, 3000, 5],
      }),
    ).toEqual({ products: [soap], tanks: [16, 5] });
    expect(sprayShelf(null)).toEqual({ products: [], tanks: [] });
    expect(sprayShelf({ products: "x", tanks: null })).toEqual({ products: [], tanks: [] });
  });

  it("keeps 40 products and 6 sizes at most", () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ ...soap, id: `p${i}` }));
    const shelf = sprayShelf({ products: many, tanks: [1, 2, 3, 4, 5, 6, 7, 8] });
    expect(shelf.products).toHaveLength(40);
    expect(shelf.tanks).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("adds a size in front, once, six at most", () => {
    expect(addTank([16, 5], 5)).toEqual([5, 16]);
    expect(addTank([1, 2, 3, 4, 5, 6], 7.04)).toEqual([7, 1, 2, 3, 4, 5]);
  });
});
