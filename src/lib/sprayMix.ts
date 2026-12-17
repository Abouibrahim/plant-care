// The spray mix (Phase 22): the rate the grower copied from a product's label, turned into the amount
// to measure for the water in a tank. The app holds no dose of its own: a product is only what the
// grower typed, and a rate it cannot read gives no amount rather than a guess. Also the cleaning of
// the `spray:shelf` settings row, whatever an older build or a hand edit left in it.
import type { ProductUnit, RateBasis, SprayProduct, SprayShelf } from "../types";
import { looksLikeThousands, parseDecimal, roundAmount } from "./numbers";

export const MAX_PRODUCTS = 40;
export const MAX_TANKS = 6;
export const MAX_PRODUCT_NAME = 80;
export const MAX_PRODUCT_NOTE = 300;
export const MIN_TANK = 0.1;
export const MAX_TANK = 2000;

/** The units and bases a label's rate can be typed in, in the form's order. */
export const PRODUCT_UNITS: ProductUnit[] = ["ml", "l", "g", "kg"];
export const RATE_BASES: RateBasis[] = ["per_100l", "per_l", "per_ha", "percent"];

export type RatePart = Pick<SprayProduct, "unit" | "basis" | "rate" | "rate_max" | "water_per_ha">;
export interface Amount {
  min: number;
  max: number;
  unit: "ml" | "g";
}

/** The unit amounts are worked in: millilitres for a liquid, grams for a solid. */
function baseOf(unit: ProductUnit): { base: "ml" | "g"; factor: number } {
  switch (unit) {
    case "l":
      return { base: "ml", factor: 1000 };
    case "g":
      return { base: "g", factor: 1 };
    case "kg":
      return { base: "g", factor: 1000 };
    default:
      return { base: "ml", factor: 1 };
  }
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** The product per litre of water, in mL or g, for the label's figure and the top of its range; null when the rate cannot be read. */
export function perLitre(p: RatePart): Amount | null {
  if (!positive(p.rate) || (p.rate_max !== null && !positive(p.rate_max))) return null;
  const { base, factor } = baseOf(p.unit);
  // A percentage is parts per 100 of water: 1 % is 10 mL or 10 g in a litre, whatever unit the label prints.
  if (p.basis === "percent") return { min: p.rate * 10, max: (p.rate_max ?? p.rate) * 10, unit: base };
  const per =
    p.basis === "per_l" ? 1 : p.basis === "per_100l" ? 100 : p.basis === "per_ha" && positive(p.water_per_ha) ? p.water_per_ha : null;
  if (per === null) return null;
  return { min: (p.rate * factor) / per, max: ((p.rate_max ?? p.rate) * factor) / per, unit: base };
}

/** What to measure for a tank of this many litres; null without a tank or a readable rate. */
export function mixAmount(p: RatePart, tankLitres: number): Amount | null {
  if (!positive(tankLitres)) return null;
  const each = perLitre(p);
  return each && { min: each.min * tankLitres, max: each.max * tankLitres, unit: each.unit };
}

/** An amount as shown: rounded, and in L or kg from 1,000 mL or g. */
export function displayAmount(value: number, base: "ml" | "g"): { value: number; unit: ProductUnit } {
  const rounded = roundAmount(value);
  if (rounded < 1000) return { value: rounded, unit: base };
  return { value: Math.round(rounded / 10) / 100, unit: base === "ml" ? "l" : "kg" };
}

/** Both ends of an amount as shown, in one unit: L or kg for both when the top reaches 1,000 mL or g. */
export function displayRange(a: Amount): { min: number; max: number; unit: ProductUnit } {
  const top = displayAmount(a.max, a.unit);
  if (top.unit === a.unit) return { min: roundAmount(a.min), max: top.value, unit: a.unit };
  return { min: Math.round(roundAmount(a.min) / 10) / 100, max: top.value, unit: top.unit };
}

// ---- the form ----------------------------------------------------------------------

/** The product form's fields as typed. */
export interface ProductDraft {
  name: string;
  unit: ProductUnit;
  basis: RateBasis;
  rate: string;
  rate_max: string;
  water_per_ha: string;
  note: string;
}

export type ProductProblem = "name" | "rate" | "range" | "water" | "percent" | "thousands";

/** A stored figure put back in the form: 1.125 as "1.1250", which the form reads as itself, not as a thousand. */
function figureText(n: number): string {
  const text = String(n);
  return looksLikeThousands(text) ? `${text}0` : text;
}

/** The form's fields for a product, or empty ones for a new product (mL per 100 L). */
export function draftOf(p: SprayProduct | null): ProductDraft {
  if (!p) return { name: "", unit: "ml", basis: "per_100l", rate: "", rate_max: "", water_per_ha: "", note: "" };
  return {
    name: p.name,
    unit: p.unit,
    basis: p.basis,
    rate: figureText(p.rate),
    rate_max: p.rate_max === null ? "" : figureText(p.rate_max),
    water_per_ha: p.water_per_ha === null ? "" : figureText(p.water_per_ha),
    note: p.note,
  };
}

/** The product the form describes, or the first thing to correct in it. */
export function readDraft(d: ProductDraft, id: string): { product: SprayProduct } | { problem: ProductProblem } {
  const name = d.name.trim().slice(0, MAX_PRODUCT_NAME);
  if (!name) return { problem: "name" };
  if (looksLikeThousands(d.rate)) return { problem: "thousands" };
  const rate = parseDecimal(d.rate);
  if (rate === null || rate <= 0) return { problem: "rate" };
  let rateMax: number | null = null;
  if (d.rate_max.trim()) {
    if (looksLikeThousands(d.rate_max)) return { problem: "thousands" };
    const top = parseDecimal(d.rate_max);
    if (top === null || top < rate) return { problem: "range" };
    rateMax = top === rate ? null : top;
  }
  if (d.basis === "percent" && (rateMax ?? rate) > 100) return { problem: "percent" };
  let waterPerHa: number | null = null;
  if (d.basis === "per_ha") {
    if (looksLikeThousands(d.water_per_ha)) return { problem: "thousands" };
    waterPerHa = parseDecimal(d.water_per_ha);
    if (waterPerHa === null || waterPerHa <= 0) return { problem: "water" };
  }
  return {
    product: {
      id,
      name,
      unit: PRODUCT_UNITS.includes(d.unit) ? d.unit : "ml",
      basis: RATE_BASES.includes(d.basis) ? d.basis : "per_100l",
      rate,
      rate_max: rateMax,
      water_per_ha: waterPerHa,
      note: d.note.trim().slice(0, MAX_PRODUCT_NOTE),
    },
  };
}

// ---- the stored shelf --------------------------------------------------------------

function cleanProduct(raw: unknown): SprayProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.id !== "string" || !p.id || typeof p.name !== "string" || !p.name.trim()) return null;
  if (!PRODUCT_UNITS.includes(p.unit as ProductUnit) || !RATE_BASES.includes(p.basis as RateBasis)) return null;
  const rateMax = p.rate_max ?? null;
  const water = p.water_per_ha ?? null;
  if (!positive(p.rate) || (rateMax !== null && (!positive(rateMax) || rateMax < p.rate))) return null;
  const basis = p.basis as RateBasis;
  if (basis === "per_ha" && !positive(water)) return null;
  if (basis === "percent" && (rateMax ?? p.rate) > 100) return null;
  return {
    id: p.id,
    name: p.name.trim().slice(0, MAX_PRODUCT_NAME),
    unit: p.unit as ProductUnit,
    basis,
    rate: p.rate,
    rate_max: rateMax === p.rate ? null : rateMax,
    water_per_ha: basis === "per_ha" ? (water as number) : null,
    note: typeof p.note === "string" ? p.note.slice(0, MAX_PRODUCT_NOTE) : "",
  };
}

const isTank = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= MIN_TANK && n <= MAX_TANK;

/** The shelf a stored row holds: products that can be read, each id once, 40 at most; sizes within 0.1–2,000 L, each once, six at most. */
export function sprayShelf(raw: unknown): SprayShelf {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const products: SprayProduct[] = [];
  const ids = new Set<string>();
  for (const item of Array.isArray(value.products) ? value.products : []) {
    const p = cleanProduct(item);
    if (!p || ids.has(p.id)) continue;
    ids.add(p.id);
    products.push(p);
    if (products.length === MAX_PRODUCTS) break;
  }
  const tanks: number[] = [];
  for (const n of Array.isArray(value.tanks) ? value.tanks : []) {
    if (!isTank(n) || tanks.includes(n)) continue;
    tanks.push(n);
    if (tanks.length === MAX_TANKS) break;
  }
  return { products, tanks };
}

/** The sizes with this one first, rounded to 0.1 L, each once, six at most. */
export function addTank(tanks: number[], litres: number): number[] {
  const size = Math.round(litres * 10) / 10;
  if (!isTank(size)) return tanks;
  return [size, ...tanks.filter((t) => t !== size)].slice(0, MAX_TANKS);
}
