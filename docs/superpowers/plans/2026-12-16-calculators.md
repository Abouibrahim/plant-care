# Spray-mix and water calculators Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Calculators screen that turns a copied label rate into the amount for a sprayer, and works out rain and well litres for a blend and for this week's waterings, with a Water card in Settings and entry points on Today and the diagnosis card (Phase 22, 0.22.0).

**Architecture:** Pure rules in `src/lib/sprayMix.ts`, `src/lib/waterBlend.ts` and `src/lib/numbers.ts`, unit-tested; two settings rows (`spray:shelf`, `water`) read and written from the browser under the owner-only policies, with kept copies in `localStorage`; React screens under `src/screens/calc/`. No server function, no Claude call, no SQL.

**Tech Stack:** React 19, TypeScript, React Router 7, Supabase JS, Vitest (node environment), lucide-react icons.

**Spec:** `docs/superpowers/specs/2026-12-16-calculators-design.md`

## Global Constraints

- Every string goes in `src/i18n/en.ts` and is mirrored key for key in `src/i18n/fr.ts` (a missing key fails the typecheck); French decimals use a comma.
- Settings rows: `spray:shelf` holds `{ products, tanks }`; `water` holds `{ well_ec, rain_ec, limit: { sensitive, moderate, tolerant }, extra_pct }`.
- Water starting values: well 3.08 dS/m, rain 0.1 dS/m, sensitive 1.1, moderate 1.6, tolerant no limit (null), extra 15 %.
- Bounds: well 0.1–20; rain 0–5 and below the well; limits 0.1–20 or null; extra 0–50. Shelf: 40 products, 6 tank sizes of 0.1–2,000 L, names up to 80 characters, notes up to 300.
- Litres display: 0.1 below 10, 1 below 100, 5 below 1,000, 10 from 1,000; the rain share rounded first, the well share the rest of the rounded total.
- Product amounts: 0.1 below 10, whole numbers below 1,000, then L or kg with two decimals.
- The app never suggests or pre-fills a dose. Every mix says to use rainwater.
- Kept copies on the phone: `plantcare.sprayShelf`, `plantcare.water`, `plantcare.calcTab`, `plantcare.tankLitres`.
- The repo commits once per feature (CLAUDE.md): tasks end with their checks passing, and Task 8 makes the one commit. `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass before it. Lint runs the React Compiler rules: no ref reads during render, no synchronous setState in an effect body.

## Review Focus

1. A rate typed the French way ("1,5") or with spaces is read as 1.5, never refused or read as 15 (Task 1: `parseDecimal`).
2. A per-hectare product with no water volume, a range typed backwards, or a % above 100 is refused in the form with its own message, never computed (Task 1: `readDraft`).
3. A stored `water` row with a missing, zero or crossed value (rain at or above the well) falls back field by field and never yields NaN or a share outside 0–1, even when well and rain are equal (Task 2: `waterSettings`, `rainShare`).
4. A watering with no "(N L)" in its title, a group record of 100 plants, two waterings of one plant in the week, and a species with no salt tolerance each count correctly (Task 2: `weekWater`).
5. No signal in the field: the shelf opens from the kept copy, a corrupt kept copy is ignored, and a save that fails keeps the form open with the error (Task 3 tests; Task 4 browser check).

---

### Task 1: Spray-mix rules

**Files:**
- Create: `src/lib/numbers.ts`, `src/lib/sprayMix.ts`
- Modify: `src/types.ts` (calculator types after the weather block)
- Test: `tests/spray-mix.test.ts`

**Interfaces:**
- Produces (types): `SaltLevel = SpeciesProfile["salinity_tolerance"]["level"]`, `SALT_LEVELS`, `ProductUnit = "ml" | "l" | "g" | "kg"`, `RateBasis = "per_l" | "per_100l" | "per_ha" | "percent"`, `SprayProduct { id; name; unit; basis; rate: number; rate_max: number | null; water_per_ha: number | null; note }`, `SprayShelf { products: SprayProduct[]; tanks: number[] }`, `SPRAY_SHELF_KEY = "spray:shelf"`.
- Produces (`numbers.ts`): `parseDecimal(text: string): number | null`, `roundLitres(n: number): number`, `roundAmount(n: number): number`.
- Produces (`sprayMix.ts`): `MAX_PRODUCTS = 40`, `MAX_TANKS = 6`, `MAX_PRODUCT_NAME = 80`, `MAX_PRODUCT_NOTE = 300`, `MIN_TANK = 0.1`, `MAX_TANK = 2000`; `type RatePart = Pick<SprayProduct, "unit" | "basis" | "rate" | "rate_max" | "water_per_ha">`; `perLitre(p: RatePart): { min: number; max: number; unit: "ml" | "g" } | null`; `mixAmount(p: RatePart, tankLitres: number)` (same return); `displayAmount(value: number, base: "ml" | "g"): { value: number; unit: ProductUnit }`; `interface ProductDraft { name; unit; basis; rate: string; rate_max: string; water_per_ha: string; note }`; `type ProductProblem = "name" | "rate" | "range" | "water" | "percent"`; `readDraft(d: ProductDraft, id: string): { product: SprayProduct } | { problem: ProductProblem }`; `draftOf(p: SprayProduct | null): ProductDraft`; `sprayShelf(raw: unknown): SprayShelf`; `addTank(tanks: number[], litres: number): number[]`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("parseDecimal", () => {
  it("reads a dot or a comma", () => { expect(parseDecimal("1.5")).toBe(1.5); expect(parseDecimal(" 1,5 ")).toBe(1.5); });
  it("refuses the rest", () => { for (const s of ["", "abc", "1.2.3", "1,5,0", "--1"]) expect(parseDecimal(s)).toBeNull(); });
});
describe("roundLitres / roundAmount", () => {
  it("steps by size", () => { expect(roundLitres(7.26)).toBe(7.3); expect(roundLitres(63.4)).toBe(63); expect(roundLitres(632.5)).toBe(635); expect(roundLitres(1234)).toBe(1230); });
  it("amounts", () => { expect(roundAmount(2.44)).toBe(2.4); expect(roundAmount(24.4)).toBe(24); });
});
describe("perLitre and mixAmount", () => {
  const p = (x: Partial<RatePart>): RatePart => ({ unit: "ml", basis: "per_100l", rate: 150, rate_max: null, water_per_ha: null, ...x });
  it("per 100 L", () => expect(mixAmount(p({}), 16)).toEqual({ min: 24, max: 24, unit: "ml" }));
  it("a range", () => expect(mixAmount(p({ rate: 100, rate_max: 150 }), 16)).toEqual({ min: 16, max: 24, unit: "ml" }));
  it("a percent", () => expect(mixAmount(p({ basis: "percent", rate: 2 }), 16)).toEqual({ min: 320, max: 320, unit: "ml" }));
  it("a percent of a solid", () => expect(mixAmount(p({ unit: "g", basis: "percent", rate: 1, rate_max: 2 }), 16)).toEqual({ min: 160, max: 320, unit: "g" }));
  it("per hectare through the label's water", () => { expect(mixAmount(p({ unit: "kg", basis: "per_ha", rate: 1, water_per_ha: 1000 }), 16)).toEqual({ min: 16, max: 16, unit: "g" }); expect(mixAmount(p({ unit: "l", basis: "per_ha", rate: 2, water_per_ha: 400 }), 16)).toEqual({ min: 80, max: 80, unit: "ml" }); });
  it("litres per 100 L", () => expect(mixAmount(p({ unit: "l", rate: 1.5 }), 16)).toEqual({ min: 240, max: 240, unit: "ml" }));
  it("no water per hectare, or no tank", () => { expect(perLitre(p({ basis: "per_ha", water_per_ha: null }))).toBeNull(); expect(mixAmount(p({}), 0)).toBeNull(); });
});
describe("displayAmount", () => {
  it("scales up and rounds", () => { expect(displayAmount(1250, "ml")).toEqual({ value: 1.25, unit: "l" }); expect(displayAmount(2.44, "ml")).toEqual({ value: 2.4, unit: "ml" }); expect(displayAmount(999.6, "g")).toEqual({ value: 1, unit: "kg" }); });
});
describe("readDraft", () => {
  const d = (x: Partial<ProductDraft>): ProductDraft => ({ name: "Neem", unit: "ml", basis: "per_100l", rate: "150", rate_max: "", water_per_ha: "", note: "", ...x });
  it("keeps a good one", () => expect(readDraft(d({ rate: "100", rate_max: "150" }), "a")).toEqual({ product: { id: "a", name: "Neem", unit: "ml", basis: "per_100l", rate: 100, rate_max: 150, water_per_ha: null, note: "" } }));
  it("names each problem", () => {
    expect(readDraft(d({ name: "  " }), "a")).toEqual({ problem: "name" });
    for (const rate of ["", "0", "-1", "abc"]) expect(readDraft(d({ rate }), "a")).toEqual({ problem: "rate" });
    expect(readDraft(d({ rate: "150", rate_max: "100" }), "a")).toEqual({ problem: "range" });
    expect(readDraft(d({ basis: "per_ha", water_per_ha: "" }), "a")).toEqual({ problem: "water" });
    expect(readDraft(d({ basis: "percent", rate: "120" }), "a")).toEqual({ problem: "percent" });
  });
  it("trims and cuts, and drops a range that is one figure", () => {
    const r = readDraft(d({ name: ` ${"x".repeat(90)} `, rate_max: "150", note: "y".repeat(400) }), "a");
    expect("product" in r && r.product.name.length).toBe(80); expect("product" in r && r.product.note.length).toBe(300); expect("product" in r && r.product.rate_max).toBeNull();
  });
});
describe("sprayShelf and addTank", () => {
  it("cleans a stored row", () => {
    const good = { id: "a", name: "Soap", unit: "ml", basis: "percent", rate: 2, rate_max: null, water_per_ha: null, note: "" };
    expect(sprayShelf({ products: [good, { ...good }, { ...good, id: "b", unit: "oz" }, { ...good, id: "c", basis: "per_ha" }], tanks: [16, "5", 16, 0, 3000, 5] })).toEqual({ products: [good], tanks: [16, 5] });
    expect(sprayShelf(null)).toEqual({ products: [], tanks: [] });
  });
  it("adds a size in front, once, six at most", () => { expect(addTank([16, 5], 5)).toEqual([5, 16]); expect(addTank([1, 2, 3, 4, 5, 6], 7.04)).toEqual([7, 1, 2, 3, 4, 5]); });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/spray-mix.test.ts`
Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement the types, `numbers.ts` and `sprayMix.ts`**

`parseDecimal` accepts optional spaces, digits and at most one `.` or `,`, nothing else, and returns a finite number. A % is parts per 100 of water (1 % is 10 mL or g per litre); L and kg count as 1,000 mL and g; a per-hectare rate divides by `water_per_ha`. `displayAmount` rounds with `roundAmount` first and moves to L or kg when the rounded value reaches 1,000. `readDraft` trims the name and note and cuts them at the caps; a `rate_max` equal to `rate` is stored as null. `sprayShelf` keeps the products `readDraft`'s rules accept (by the same checks on numbers), the first of each id, 40 at most, and tank sizes that are numbers within 0.1–2,000, the first of each, six at most. `addTank` rounds to 0.1 L. `draftOf(null)` is an empty draft in mL per 100 L.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run tests/spray-mix.test.ts`
Expected: PASS.

### Task 2: Water-blend rules

**Files:**
- Create: `src/lib/waterBlend.ts`
- Modify: `src/types.ts`
- Test: `tests/water-blend.test.ts`

**Interfaces:**
- Consumes: `roundLitres` (Task 1), `litresOf`, `plantsOf`, `zoneKey` from `src/lib/batches.ts`, `SALT_LEVELS`.
- Produces (types): `WaterSettings { well_ec: number; rain_ec: number; limit: Record<SaltLevel, number | null>; extra_pct: number }`, `WATER_KEY = "water"`, `DEFAULT_WATER_SETTINGS` (the starting values), `WateringRow { id; title; due_on; plant_id; plant: (Pick<Plant, "id" | "tag" | "site" | "zone" | "quantity"> & { species?: { id: string; salinity_tolerance: { level?: unknown } | null } | null }) | null }`.
- Produces (`waterBlend.ts`): `waterSettings(raw: unknown): WaterSettings`; `type WaterProblem = "well" | "rain" | "limit" | "extra"`; `waterProblem(s: WaterSettings): WaterProblem | null`; `rainShare(limit: number | null, s: Pick<WaterSettings, "well_ec" | "rain_ec">): number`; `mixEc(share: number, s: Pick<WaterSettings, "well_ec" | "rain_ec">): number`; `blendRatio(share: number): { rain: number; well: number } | null`; `splitLitres(litres: number, share: number): { total: number; rain: number; well: number }`; `interface WeekPlant { plant_id; tag; quantity: number; level: SaltLevel; known: boolean; waterings: number; litres: number; applied: number; share: number }`; `interface WeekGroup { site: Site; zone: string; plants: WeekPlant[]; litres: number; applied: number; rain: number; well: number; unmeasured: number }`; `weekWater(rows: WateringRow[], s: WaterSettings): WeekGroup[]`; `interface WeatherNote { pastRain: number; et0: number | null; forecastRain: number }`; `weatherNote(days: WeatherDay[], today: string): WeatherNote`.

- [ ] **Step 1: Write the failing tests**

```ts
const S = DEFAULT_WATER_SETTINGS;
describe("waterSettings and waterProblem", () => {
  it("starts from the defaults and keeps good fields", () => { expect(waterSettings(null)).toEqual(S); expect(waterSettings({ well_ec: 4 }).well_ec).toBe(4); expect(waterSettings({ limit: { tolerant: 2.5 } }).limit).toEqual({ sensitive: 1.1, moderate: 1.6, tolerant: 2.5 }); expect(waterSettings({ extra_pct: 0 }).extra_pct).toBe(0); });
  it("falls back field by field", () => { expect(waterSettings({ well_ec: 3, rain_ec: 5 }).rain_ec).toBe(0.1); expect(waterSettings({ limit: { sensitive: 0 } }).limit.sensitive).toBe(1.1); expect(waterSettings({ extra_pct: 80 }).extra_pct).toBe(15); expect(waterSettings({ well_ec: "x" }).well_ec).toBe(3.08); expect(waterSettings({ well_ec: 0.1 }).rain_ec).toBe(0); });
  it("names the field to fix", () => { expect(waterProblem(S)).toBeNull(); expect(waterProblem({ ...S, well_ec: 0 })).toBe("well"); expect(waterProblem({ ...S, rain_ec: 3.08 })).toBe("rain"); expect(waterProblem({ ...S, limit: { ...S.limit, moderate: 25 } })).toBe("limit"); expect(waterProblem({ ...S, extra_pct: 60 })).toBe("extra"); });
});
describe("rainShare, mixEc and blendRatio", () => {
  it("the two blends of the guide", () => { expect(rainShare(1.1, S)).toBeCloseTo(0.6644, 4); expect(rainShare(1.6, S)).toBeCloseTo(0.4966, 4); expect(mixEc(rainShare(1.1, S), S)).toBeCloseTo(1.1, 6); });
  it("the ends", () => { expect(rainShare(null, S)).toBe(0); expect(rainShare(3.5, S)).toBe(0); expect(rainShare(0.05, S)).toBe(1); expect(rainShare(1, { well_ec: 0.1, rain_ec: 0.1 })).toBe(0); expect(rainShare(0.05, { well_ec: 0.1, rain_ec: 0.1 })).toBe(1); });
  it("names a simple ratio when one is near", () => { expect(blendRatio(0.6644)).toEqual({ rain: 2, well: 1 }); expect(blendRatio(0.4966)).toEqual({ rain: 1, well: 1 }); expect(blendRatio(0.75)).toEqual({ rain: 3, well: 1 }); expect(blendRatio(0.9)).toBeNull(); expect(blendRatio(0.1)).toBeNull(); });
  it("splits litres that add up", () => { expect(splitLitres(900, 0.6644)).toEqual({ total: 900, rain: 600, well: 300 }); expect(splitLitres(95, 0.6644)).toEqual({ total: 95, rain: 63, well: 32 }); expect(splitLitres(40, 1)).toEqual({ total: 40, rain: 40, well: 0 }); });
});
describe("weekWater", () => {
  const row = (tag: string, title: string, o: { qty?: number; level?: string | null; site?: "farm" | "backyard"; zone?: string; plant?: string } = {}): WateringRow => ({ id: `${tag}-${title}`, title, due_on: "2026-12-20", plant_id: o.plant ?? tag, plant: { id: o.plant ?? tag, tag, site: o.site ?? "farm", zone: o.zone ?? "", quantity: o.qty ?? 1, species: o.level === null ? null : { id: "s", salinity_tolerance: { level: o.level ?? "sensitive" } } } });
  it("this week's farm, from the real tasks of 16 December", () => {
    const [farm] = weekWater([row("Lettuce", "Winter watering only if dry (1.5 L)", { qty: 100 }), row("Cabbage", "Winter top-up in dry spells (4 L)", { qty: 100, level: "moderate" }), row("Fig", "Water the fig")], S);
    expect(farm.litres).toBe(550); expect(farm.applied).toBeCloseTo(632.5, 6); expect(farm.rain).toBeCloseTo(343.07, 1); expect(farm.well).toBeCloseTo(289.43, 1); expect(farm.unmeasured).toBe(1);
  });
  it("counts two waterings of one plant, and an unknown tolerance as sensitive", () => {
    const groups = weekWater([row("OL-01", "Water (40 L)"), row("OL-01", "Water (40 L) ", { plant: "OL-01" }), row("JAS", "Water (10 L)", { site: "backyard", level: null })], S);
    expect(groups.map((g) => g.site)).toEqual(["farm", "backyard"]);
    expect(groups[0].plants[0]).toMatchObject({ waterings: 2, litres: 80 });
    expect(groups[1].plants[0]).toMatchObject({ level: "sensitive", known: false });
  });
  it("no extra on rain alone, and zones apart with no zone last", () => {
    const groups = weekWater([row("A", "Water (10 L)", { zone: "North" }), row("B", "Water (10 L)")], { ...S, limit: { ...S.limit, sensitive: 0.05 } });
    expect(groups.map((g) => g.zone)).toEqual(["North", ""]); expect(groups[0].applied).toBe(10); expect(groups[0].well).toBe(0);
  });
});
describe("weatherNote", () => {
  // The stored rows of 9 to 22 December 2026: 9–15 past, 16–22 forecast.
  const rain = [0, 0.3, 0.1, 0, 0.2, 1, 1.7, 0, 0, 0, 0, 0.3, 0, 0.9];
  const et0 = [1.45, 1.13, 1.26, 2.15, 1.37, 1.48, 1.28, 1.32, 2.12, 1.94, 1.91, 1.34, 1.85, 1.83];
  const days = rain.map((mm, i) => ({ ...weatherDay(addDays("2026-12-09", i)), rain_mm: mm, et0_mm: et0[i], forecast: i >= 7 }));
  it("sums the last seven days and the coming week", () => {
    const n = weatherNote(days, "2026-12-16");
    expect(n.pastRain).toBeCloseTo(3.3, 6); expect(n.et0).toBeCloseTo(1.446, 3); expect(n.forecastRain).toBeCloseTo(1.2, 6);
  });
  it("has no evaporation without past rows", () => expect(weatherNote([], "2026-12-16")).toEqual({ pastRain: 0, et0: null, forecastRain: 0 }));
});
```

`weatherDay(day)` is a small helper in the test file that returns a `WeatherDay` with every other field null, empty or zero.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/water-blend.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement `waterBlend.ts`**

`waterSettings` checks each field against its bounds and takes the starting value for a bad one; a rain that is not below the well falls back to 0.1, or to 0 when the well itself is 0.1 or less. `rainShare`: no limit or a limit at or above the well's salinity is 0; a limit at or below the rain's is 1; otherwise `(well − limit) / (well − rain)`. `blendRatio` picks the closest of the reduced ratios with both parts from 1 to 4 whose rain share is within 0.03, else null; 0 and 1 are the caller's ("well water alone", "rain only"). `splitLitres` rounds the total and the rain part with `roundLitres`, caps the rain at the total, and gives the well the rest. `weekWater` reads each row's litres with `litresOf(title)` times `plantsOf(row)` (a row with no litres only adds 1 to its group's `unmeasured` and makes no plant line), the level from `plant.species.salinity_tolerance.level` when it is one of `SALT_LEVELS` (otherwise sensitive, `known: false`), adds `extra_pct` when the share is below 1, groups by site in the order farm, backyard and by `zoneKey(zone)` with named zones in alphabetical order and no zone last, and keeps the raw sums (rounding is the screen's). `weatherNote`: rain of the seven days before `today` among rows with `forecast` false, the mean of their non-null `et0_mm` (null when none), and the rain of `today` to six days later.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run tests/water-blend.test.ts`
Expected: PASS.

### Task 3: Data layer and kept copies

**Files:**
- Create: `src/lib/calcKept.ts`
- Modify: `src/lib/db.ts` (beside the weather settings functions)
- Test: `tests/calc-db.test.ts`

**Interfaces:**
- Consumes: `sprayShelf` (Task 1), `waterSettings` (Task 2), `getSetting`, `setSetting`.
- Produces (`db.ts`): `loadSprayShelf(): Promise<SprayShelf>`, `saveSprayShelf(next: SprayShelf): Promise<SprayShelf>`, `loadWaterSettings(): Promise<WaterSettings>`, `saveWaterSettings(next: WaterSettings): Promise<WaterSettings>` (each save cleans, writes and returns the clean value), `listWeekWaterings(untilIso: string): Promise<WateringRow[]>` (pending water tasks due on or before the day, earliest first, selecting `id, title, due_on, plant_id, plant:plants(id, tag, site, zone, quantity, species:species(id, salinity_tolerance))`).
- Produces (`calcKept.ts`): `type CalcTab = "spray" | "water"`; `keptShelf(): SprayShelf | null`; `keepShelf(s: SprayShelf): void`; `keptWater(): WaterSettings | null`; `keepWater(s: WaterSettings): void`; `readCalcTab(asked: string | null): CalcTab`; `writeCalcTab(tab: CalcTab): void`; `keptTankLitres(): number | null`; `keepTankLitres(litres: number): void`.

- [ ] **Step 1: Write the failing tests**

With `vi.mock("../src/lib/supabase", …)` on `sharedState` as in `tests/db.test.ts`, and a `localStorage` stub as in `tests/offline.test.ts`:

```ts
it("saves and loads the shelf through the settings row", async () => {
  const saved = await saveSprayShelf({ products: [soap, { ...soap }], tanks: [16, 16] });
  expect(saved).toEqual({ products: [soap], tanks: [16] });
  expect(sharedState.settings.find((r) => r.key === "spray:shelf")?.value).toEqual(saved);
  expect(await loadSprayShelf()).toEqual(saved);
});
it("loads the defaults without a water row, and a saved row after", async () => {
  expect(await loadWaterSettings()).toEqual(DEFAULT_WATER_SETTINGS);
  await saveWaterSettings({ ...DEFAULT_WATER_SETTINGS, well_ec: 3.4 });
  expect((await loadWaterSettings()).well_ec).toBe(3.4);
});
it("reads the pending waterings of the week with the species' tolerance", async () => {
  // seed: a species with salinity_tolerance { level: "moderate" }, a plant of 100, a pending water task due 2026-12-21,
  // a done water task, a pending prune task and a pending water task due 2026-12-30
  const rows = await listWeekWaterings("2026-12-22");
  expect(rows.map((r) => r.title)).toEqual(["Winter top-up in dry spells (4 L)"]);
  expect(rows[0].plant?.species?.salinity_tolerance).toEqual({ level: "moderate", note: "x" });
});
it("keeps copies on the phone and ignores a broken one", () => {
  keepShelf({ products: [soap], tanks: [16] }); expect(keptShelf()).toEqual({ products: [soap], tanks: [16] });
  localStorage.setItem("plantcare.sprayShelf", "{not json"); expect(keptShelf()).toBeNull();
  localStorage.setItem("plantcare.water", JSON.stringify({ well_ec: 4 })); expect(keptWater()?.well_ec).toBe(4);
});
it("the address names the tab before the phone does", () => {
  writeCalcTab("water"); expect(readCalcTab(null)).toBe("water"); expect(readCalcTab("spray")).toBe("spray"); expect(readCalcTab("other")).toBe("water");
  keepTankLitres(16); expect(keptTankLitres()).toBe(16);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run tests/calc-db.test.ts`
Expected: FAIL, the functions do not exist.

- [ ] **Step 3: Implement the db functions and `calcKept.ts`**

The kept copies go through `sprayShelf` and `waterSettings` when read, so a kept row is cleaned like a stored one; storage that is blocked or full is ignored, as in `src/lib/offline.ts`. `keptTankLitres` returns a number within 0.1–2,000 or null.

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run tests/calc-db.test.ts`
Expected: PASS.

### Task 4: The Calculators screen and the spray mix

**Files:**
- Create: `src/lib/useCalc.ts`, `src/screens/CalcScreen.tsx`, `src/screens/calc/SprayMix.tsx`, `src/screens/calc/ProductForm.tsx`
- Modify: `src/App.tsx` (route `calc`), `src/i18n/en.ts` and `src/i18n/fr.ts` (a `calc` section after `diagnoseAny`), `src/styles.css`

**Interfaces:**
- Consumes: Tasks 1 and 3.
- Produces: `useSprayShelf(): { shelf: SprayShelf; status: CalcStatus; error: string | null; saving: boolean; save(next: SprayShelf): Promise<string | null> }` and `useWaterSettings(): { settings: WaterSettings; status: CalcStatus }` with `type CalcStatus = "loading" | "ready" | "offline" | "missing" | "failed"` (state starts from the kept copy, then the server read replaces it and is kept; `save` returns the error text or null, and keeps the saved shelf on success); `SprayMix({ compact }: { compact?: boolean })`; `ProductForm({ initial, busy, error, onSave, onDelete, onCancel })` with `initial: SprayProduct | null`, `onSave(product: SprayProduct): void`, `onDelete?: () => void`.

- [ ] **Step 1: Strings.** `t.calc`: the screen title and the open button's label, the two tab names, the spray mix's headings and buttons ("Mix a spray", "Mix this spray", "Your products", "Add a product", "Your sprayers", "Save this size"), the form's labels (name, the four bases, the four units, "to" for a range, the label's water per hectare, the warnings note) and its five problems, `amount(value, unit)` and `range(min, max, unit)` with French decimals, `inWater(litres)` ("in 16 L of rainwater"), `label(product)` ("Label: 100–150 mL per 100 L", "Label: 1–2 %", "Label: 2 L per hectare in 400 L of water"), the empty shelf's line ("Copy your first product from its label: the app never suggests a dose."), the save error, and the offline line. Mirror every key in `fr.ts`.
- [ ] **Step 2: `useCalc.ts`, then `ProductForm` and `SprayMix`.** SprayMix shows the product chips, the tank chips with a litres field (last value kept with `keepTankLitres`), the result card (amount, "in N L of rainwater", the label line, the label's note), then "Your products" (Edit opens the form in place; Delete from the form) and "Your sprayers" (remove a size, Save this size). With no product, the empty line and Add a product. With no tank litres, no result.
- [ ] **Step 3: `CalcScreen`.** The header (Back link to `/`, title), the segmented switch remembered by `readCalcTab(searchParams.get("tab"))` and `writeCalcTab`, then `SprayMix` or the Water tab of Task 5 (a placeholder until then).
- [ ] **Step 4: Checks.** Run `npm run typecheck && npm run lint && npm run build`. Expected: all pass. Then a browser check with the session's mock harness: add a product per 100 L with a range, mix it for 16 L (16–24 mL), add a % product, save a tank size, reload with the network off and see the shelf from the kept copy, and a refused save keeps the form and its error.

### Task 5: The Water tab

**Files:**
- Create: `src/screens/calc/WaterTab.tsx`
- Modify: `src/screens/CalcScreen.tsx`, `src/i18n/en.ts`, `src/i18n/fr.ts`, `src/styles.css`

**Interfaces:**
- Consumes: Task 2 (`rainShare`, `mixEc`, `blendRatio`, `splitLitres`, `weekWater`, `weatherNote`), Task 3 (`listWeekWaterings`, `listWeather` from `db.ts`), `useWaterSettings` (Task 4), `addDays`, `localIsoDate`.

- [ ] **Step 1: Strings.** The blend card (litres field, the three groups by their `enums` names, "600 L rain + 300 L well", the ratio as "2 rain : 1 well" or "66 % rain", "rain only", "well water alone", "about 1.1 dS/m"), the week section (site and zone headings, total line, "includes 15 % extra on water with well water in it", a plant line "Lettuce ×100 · 1 watering · 150 L · 2 rain : 1 well", "salt tolerance unknown: counted as sensitive", "N waterings with no litres", "No waterings due this week", the weather note, the read error), and the settings line ("Well 3.08 dS/m, rain 0.1 · Settings → Water", a link). Mirror in `fr.ts`.
- [ ] **Step 2: `WaterTab`.** The blend card first (it works from the kept settings). Then the week: `listWeekWaterings(addDays(today, 6))` and `listWeather(addDays(today, -7), addDays(today, 6))`, read once on opening, with Retry on failure; per group the total, rain and well from `splitLitres(group.applied, …)` using the group's own sums (rain and well already split per plant), and the plant lines folded under a "Show each plant" toggle; site headings always, zone headings only when a site has more than one group.
- [ ] **Step 3: Checks.** `npm run typecheck && npm run lint && npm run build` pass; a browser check with the two waterings of 16 December shows about 635 L, 345 L rain and 290 L well at the farm, and the blend card gives 600 + 300 for 900 L sensitive.

### Task 6: The Water card in Settings

**Files:**
- Modify: `src/screens/SettingsScreen.tsx` (a `WaterSettingsCard` after the weather card), `src/i18n/en.ts`, `src/i18n/fr.ts`

**Interfaces:**
- Consumes: `loadWaterSettings`, `saveWaterSettings` (Task 3), `waterProblem`, `rainShare`, `blendRatio` (Task 2), `keepWater` (Task 3), `DEFAULT_WATER_SETTINGS`, `parseDecimal`.

- [ ] **Step 1: Strings.** The card title, the six field labels with their units, each limit's blend shown under its field ("2 rain : 1 well"), the empty tolerant field's placeholder ("No limit"), Save, "Back to the starting values", the four problems, the saved and failed lines, the missing-table banner reuse. Mirror in `fr.ts`.
- [ ] **Step 2: The card.** Text fields (decimal keyboard, `inputMode="decimal"`), parsed with `parseDecimal`; Save checks `waterProblem` first and names the field, then saves, keeps the copy with `keepWater` and shows the saved line.
- [ ] **Step 3: Checks.** `npm run typecheck && npm run lint && npm run build` pass; a browser check saves a well of 3.4, refuses a rain of 4 against it, and "Back to the starting values" restores the table of the spec.

### Task 7: The entry points

**Files:**
- Modify: `src/screens/TodayScreen.tsx` (a calculator link beside Refresh), `src/screens/today/SprayBlock.tsx` ("Mix a spray" link to `/calc?tab=spray` on the title row), `src/screens/plant/DiagnosisCard.tsx` ("Mix this spray" under the treatment when `diagnosis.spray === true`, toggling `<SprayMix compact />` inside the card), `src/styles.css`

**Interfaces:**
- Consumes: `SprayMix` (Task 4), `t.calc.open`, `t.calc.mixSpray`, `t.calc.mixThis`.

- [ ] **Step 1: The three entries.** The Today link uses the `Calculator` icon in an `icon-btn glass` beside the Refresh button; the card's mix opens and closes in place and never navigates.
- [ ] **Step 2: Checks.** `npm run typecheck && npm run lint && npm run build` pass; the browser check opens the mix from a diagnosis with `spray: true` (no button when false or absent) and reaches `/calc?tab=spray` from the weather card.

### Task 8: Docs, version and the commit

**Files:**
- Create: `PHASE22.md`
- Modify: `docs/USER-GUIDE.md` (a "Calculators: spray mix and water" section after "The weather card" in chapter 4, a "Water" section after "Weather" in chapter 10, the Today header button, the diagnosis button, new rows in chapter 14's messages, the version line), `docs/DECISIONS.md` (entry "2026-12-16 — Spray-mix and water calculators (0.22.0)": no dose table, the starting values and their sources, calendar litres, the rainwater rule, the mix inside the diagnosis card, the two settings rows), `CLAUDE.md` (Phases 1 to 22, PHASE22, the new files in the layout, the tests line), `src/version.ts`, `package.json`, `package-lock.json` (two places), the Settings phase card (`settings.phaseTitle` "Phase 22" and `phaseBody` in both string tables)

- [ ] **Step 1: Write the docs and move the version to 0.22.0.**
- [ ] **Step 2: Run the four checks.** Run: `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass, with the new test files counted.
- [ ] **Step 3: Commit.**

```bash
git add -A
git commit -m "Spray-mix and water calculators (0.22.0)"
```
