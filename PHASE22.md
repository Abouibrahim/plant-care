# Phase 22 — Spray-mix and water calculators

Done when, on the deployed Vercel URL: a Calculators screen, opened from Today's header, from the spraying line and from a diagnosis that calls for a spray, turns the rate the grower copied from a product's label into the amount for the sprayer in hand, in rainwater, and splits litres into rain and well water so each group of plants stays under the salt it takes, with this week's waterings per site; Settings has a Water card with the figures.

Reference: the third quick win of the upgrade plan of 2026-12-14, after Phases 20 and 21. The design was posted in the project thread on 2026-12-16 and Mohamed approved it the same day ("go with recommendation"): the water litres are the care calendar's, not scaled by evaporation. The design is `docs/superpowers/specs/2026-12-16-calculators-design.md` and the plan `docs/superpowers/plans/2026-12-16-calculators.md`; `docs/DECISIONS.md` (2026-12-16, 0.22.0) records the choices.

## Plan

- **Spray mix.** The grower's products, each copied from its label (rate or range, unit, per litre, per 100 L, per hectare with the label's water, or %, and the label's warnings), and his sprayer sizes, in the settings row `spray:shelf`; a product and a tank give the amount to measure, "in 16 L of rainwater", with the label line and its warnings. No dose is suggested or pre-filled.
- **Water.** The figures in the settings row `water` (well 3.08 dS/m, rain 0.1, sensitive 1.1, moderate 1.6, tolerant no limit, 15 % extra). The blend card splits any litres for a group; the week lists the pending waterings due up to six days on, per site and zone, split by each plant's salt tolerance, with the extra on water that holds well water.
- **Where it lives.** `/calc` with Spray mix and Water, the tab remembered on the phone and `?tab=` in a link; a calculator button beside Refresh on Today; "Mix a spray" on the spraying line; "Mix this spray" inside a diagnosis whose treatment calls for a spray; the Water card in Settings.
- **Offline.** The shelf and the water figures are kept on the phone; the mix and the blend work without a connection, and changes wait for one.

## Setup (Mohamed does the parts marked ★)

- [ ] ★ After the deploy, tap "Reload" on the update banner (or close and reopen the installed app).
- [ ] ★ Add your products from their labels (Calculators → Spray mix → Add a product) and save your sprayer sizes.
- [ ] ★ Check the figures in Settings → Water; change the rain's when you have measured it.
- [x] Nothing else: no SQL, no key, no new function.

## Build

- [x] `src/lib/numbers.ts`, `src/lib/sprayMix.ts`, `src/lib/waterBlend.ts`, `src/lib/calcKept.ts`, `src/lib/useCalc.ts`; the calculators' types, `SPRAY_SHELF_KEY`, `WATER_KEY` and `DEFAULT_WATER_SETTINGS` in `src/types.ts`; `loadSprayShelf`, `saveSprayShelf`, `loadWaterSettings`, `saveWaterSettings` and `listWeekWaterings` in `src/lib/db.ts`.
- [x] `src/screens/CalcScreen.tsx`, `src/screens/calc/` (SprayMix, ProductForm, WaterTab, blend), the route in `src/App.tsx`, the Water card in `SettingsScreen.tsx`, the entries in `TodayScreen.tsx`, `today/SprayBlock.tsx` and `plant/DiagnosisCard.tsx`; the calculators' styles in `src/styles.css`; the `calc` strings in `src/i18n/en.ts` and `fr.ts`.
- [x] `tests/spray-mix.test.ts`, `tests/water-blend.test.ts`, `tests/calc-db.test.ts`.

## Acceptance tests

1. Today shows a calculator button beside Refresh; it opens Calculators on the tab last used, and **‹** comes back.
2. Add a product "Neem oil", 100 to 150 mL per 100 L; with 16 L in the tank the mix reads "16–24 mL", "in 16 L of rainwater", "Label: 100–150 mL per 100 L".
3. A product at 1,5 % reads 240 mL for 16 L; a rate per hectare without the label's water is refused with its line.
4. Save this size keeps 16 L as a button; with the phone in airplane mode, Calculators still shows the products and mixes, and says that changes need a connection.
5. Water: 900 L for sensitive plants reads "600 L rain + 300 L well", "2 rain : 1 well · about 1.1 dS/m"; tolerant reads well water alone.
6. This week's watering lists the farm's waterings with their total, rain and well litres, and Show each plant lists each record with its blend.
7. Settings → Water saves a well of 3.4 and refuses a rain of 4 against it; Back to the starting values and Save restore 3.08, 0.1, 1.1, 1.6, no limit and 15 %.
8. A diagnosis whose treatment calls for a spray shows Mix this spray, which opens the mix inside the card; one that does not shows no button.
