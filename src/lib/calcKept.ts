// What the calculators keep on the phone (Phase 22): the last shelf and water numbers read or saved,
// so the spray mix and the blend open with no signal; the tab last used; the tank size last typed.
// A copy is cleaned like the stored row when it is read back, and storage that is blocked or full is
// passed over: the copy is just not kept.
import type { SprayShelf, WaterSettings } from "../types";
import { MAX_TANK, MIN_TANK, sprayShelf } from "./sprayMix";
import { waterSettings } from "./waterBlend";

const SHELF_KEY = "plantcare.sprayShelf";
const WATER_COPY_KEY = "plantcare.water";
const TAB_KEY = "plantcare.calcTab";
const TANK_KEY = "plantcare.tankLitres";

export type CalcTab = "spray" | "water";

function read(key: string): unknown {
  try {
    const text = localStorage.getItem(key);
    return text === null ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked or full
  }
}

/** The shelf last read or saved; null when none is kept or the copy cannot be read. */
export function keptShelf(): SprayShelf | null {
  const raw = read(SHELF_KEY);
  return raw && typeof raw === "object" ? sprayShelf(raw) : null;
}

export function keepShelf(shelf: SprayShelf): void {
  write(SHELF_KEY, shelf);
}

/** The water numbers last read or saved; null when none are kept. */
export function keptWater(): WaterSettings | null {
  const raw = read(WATER_COPY_KEY);
  return raw && typeof raw === "object" ? waterSettings(raw) : null;
}

export function keepWater(settings: WaterSettings): void {
  write(WATER_COPY_KEY, settings);
}

const isTab = (v: unknown): v is CalcTab => v === "spray" || v === "water";

/** The tab to open: the address's when it names one, then the phone's, then the spray mix. */
export function readCalcTab(asked: string | null): CalcTab {
  if (isTab(asked)) return asked;
  try {
    const stored = localStorage.getItem(TAB_KEY);
    return isTab(stored) ? stored : "spray";
  } catch {
    return "spray";
  }
}

export function writeCalcTab(tab: CalcTab): void {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    // storage blocked
  }
}

/** The tank size last typed, within 0.1–2,000 L; null otherwise. */
export function keptTankLitres(): number | null {
  const n = read(TANK_KEY);
  return typeof n === "number" && Number.isFinite(n) && n >= MIN_TANK && n <= MAX_TANK ? n : null;
}

export function keepTankLitres(litres: number): void {
  write(TANK_KEY, litres);
}
