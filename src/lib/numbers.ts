// Numbers the grower types and the calculators show (Phase 22): a decimal read the English or the
// French way, and the steps litres and product amounts are rounded to on screen.

const DECIMAL = /^\d+(?:[.,]\d+)?$|^[.,]\d+$|^\d+[.,]$/;
/** Thousands grouped by spaces, as French prints them ("1 000", "12 500,5"); a space is never a decimal point. */
const SPACED = /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/;
/** "1.000" or "2,500": a dot or comma before exactly three figures, after a whole part of 1 to 999. */
const THOUSANDS = /^[1-9]\d{0,2}[.,]\d{3}$/;

/** "1.5", "1,5", " 16 " or "1 000" as a number; null for anything else, an empty field included. */
export function parseDecimal(text: string): number | null {
  const s = text.trim();
  let digits: string;
  if (DECIMAL.test(s)) digits = s;
  else if (SPACED.test(s)) digits = s.replace(/[ \u00a0\u202f]/g, "");
  else return null;
  const n = Number(digits.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * A figure that reads as a thousand as well as a decimal: "1.000" is one thousand where the dot
 * groups thousands and one where it is the decimal point, and labels print both. The fields of an
 * amount (a rate, litres) refuse it rather than guess, since the wrong reading is a dose a thousand
 * times off; the salinity fields keep reading it as a decimal, where 3.085 is the same figure in
 * dS/m as 3,085 µS/cm.
 */
export function looksLikeThousands(text: string): boolean {
  return THOUSANDS.test(text.trim());
}

/** An amount typed in a field, within min and max: no value for a figure that reads two ways (`thousands` then says so), nor for one that cannot be read or is out of bounds. */
export function readFigure(text: string, min: number, max: number): { value: number | null; thousands: boolean } {
  if (looksLikeThousands(text)) return { value: null, thousands: true };
  const n = parseDecimal(text);
  return { value: n !== null && n >= min && n <= max ? n : null, thousands: false };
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
