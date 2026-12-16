// Numbers the grower types and the calculators show (Phase 22): a decimal read the English or the
// French way, and the steps litres and product amounts are rounded to on screen.

const DECIMAL = /^\d+(?:[.,]\d+)?$|^[.,]\d+$|^\d+[.,]$/;

/** "1.5", "1,5" or " 16 " as a number; null for anything else, an empty field included. */
export function parseDecimal(text: string): number | null {
  const s = text.trim();
  if (!DECIMAL.test(s)) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function roundTo(n: number, step: number): number {
  if (step >= 1) return Math.round(n / step) * step;
  // A tenth: multiplied and divided by 10, so 7.25 gives 7.3 and 7.26 not 7.300000000000001.
  const inverse = Math.round(1 / step);
  return Math.round(n * inverse) / inverse;
}

/** Litres as the calculators show them: to 0.1 below 10, to 1 below 100, to 5 below 1,000, to 10 above. */
export function roundLitres(n: number): number {
  const a = Math.abs(n);
  return roundTo(n, a < 10 ? 0.1 : a < 100 ? 1 : a < 1000 ? 5 : 10);
}

/** A product amount in mL or g: to 0.1 below 10, to whole numbers above. */
export function roundAmount(n: number): number {
  return roundTo(n, Math.abs(n) < 10 ? 0.1 : 1);
}
