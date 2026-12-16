# Spray-mix and water calculators — design

Date: 2026-12-16. Status: approved by Mohamed on 2026-12-16 ("go with recommendation"), from the design posted in the project thread the same day. Built as Phase 22 (0.22.0), on a branch stacked on PR 2 (Phase 21, which contains PR 1). It is the third quick win of the upgrade plan of 2026-12-14: "Organic dose calculator: sprayer litres to grams or millilitres of black soap, neem, sulphur or Bordeaux mix, and irrigation litres per zone".

## Intent

Doses are where organic treatments go wrong, and the well is both scarce and saline. Mohamed wants the app to turn a product label into the amount for the sprayer in his hand, and to say how much water the plants need this week and how much of it must be rain because of the salt.

## What Mohamed decided

1. The app stays single-grower (2026-12-16).
2. Doses come only from product labels: the app never suggests or pre-fills a dose.
3. The calculator must account for the saline well water.
4. The design as posted, with its recommendation on the one open choice: the water litres are the care calendar's, as the water tasks on Today show them. They are not scaled by evaporation. Rain already skips waterings through the morning run; scaling by evaporation stays with the later Water planner phase.

## Goals

1. Pick one of his products and a sprayer size, and read the amount to measure, from the rate he copied off the label.
2. Type litres and a salt-tolerance group, and read the litres of rain and of well water.
3. See this week's watering litres per site, split into rain and well water by each plant's salt tolerance, with the extra that washes salt below the roots.
4. No Claude call, no SQL step, no new server function (still 10 of Hobby's 12).

## Non-goals

- No dose suggestion, no built-in product table, no dose in the morning push.
- No log of a spray or a watering from the calculator: "Mark treated" on a diagnosis and Done on a task stay the way to record work. The treatment step after a diagnosis is a later phase.
- No change to how the diagnosis writes its treatment text (it keeps Claude's suggested dilution; the calculator shows the label's).
- No evaporation scaling, no tank levels, no well yield, no pump or drip run times (the later Water planner).
- No change to the task expansion, the digest or the rain skip.

## Approach

Three ways were weighed for the water litres; Mohamed took the first.

1. **The care calendar's litres, as the water tasks carry them** (chosen). The pending water tasks of the next seven days already hold each plant's litres in their title, written by the expansion from the species' calendar. The calculator sums them, so its numbers match Today. Cost: a heat wave does not raise them; the rain skip already lowers them after rain.
2. Calendar litres scaled by this week's evaporation against the month's normal. Follows the weather, but needs a one-time download of ten years of past weather, and its litres would differ from the tasks'.
3. Evaporation times area times a crop factor (FAO-56). Needs an area and a factor typed for every bed or tree, and would disagree with the tasks.

## Where it lives

- A new route `/calc`, the Calculators screen, with a Back link to Today and a switch at the top: **Spray mix** and **Water**. The tab is remembered on the phone (`plantcare.calcTab`); `?tab=spray` or `?tab=water` in the address wins.
- Today's header gets a calculator button beside Refresh.
- The spraying block on Today's weather card gets a "Mix a spray" link to `/calc?tab=spray`.
- A diagnosis whose `spray` is true gets a "Mix this spray" button under its treatment. It opens the spray mix inside the card, not a new screen, because the card often sits in a full-screen sheet whose Back gesture and unsaved-work guards a navigation would bypass.

## Spray mix

**His products** live in the settings row `spray:shelf` as `{ products, tanks }`. Each product is copied from its label:

- `name` (as printed, up to 80 characters);
- the rate: `rate` and an optional `rate_max` for a range, in `unit` mL, L, g or kg, on a `basis` of per litre, per 100 L, per hectare or %;
- `water_per_ha`, the label's litres of water per hectare, needed only for a per-hectare rate;
- `note`, the label's warnings (up to 300 characters), shown under every mix of that product.

Nothing is pre-filled. A per-hectare rate becomes a concentration through the label's water volume; a % is parts per 100 of water (1 % is 10 mL or 10 g per litre). Amounts are computed in mL or g and shown in L or kg from 1,000 up.

**The mix**: pick a product and a tank. His sprayer sizes are buttons (`tanks`, up to six, 0.1 to 2,000 L), and a litres field takes any other size, with "Save this size". The result reads, for example, "24 mL" (or "16–24 mL" for a range), "in 16 L of rainwater", then the label line ("Label: 150 mL per 100 L") and the label's note. Every mix says to use rainwater: Mohamed's own rule for spray tanks, since the well's chloride scorches wet leaves.

Products are added, edited and deleted on the same screen (and inside the diagnosis card's mix). The shelf is kept on the phone (`plantcare.sprayShelf`) after every good read and save, so the mix works with no signal; adding or editing a product needs a connection.

## Water

**The numbers**, in the settings row `water`, edited on a new **Water** card in Settings:

| Setting | Starts at | Source |
| --- | --- | --- |
| Well water salinity | 3.08 dS/m | His July 2021 well analysis |
| Rainwater salinity | 0.1 dS/m | His citrus guide's estimate, until he measures it |
| Most salt for sensitive plants | 1.1 dS/m (2 rain : 1 well) | His citrus guide and garden design |
| Most salt for moderate plants | 1.6 dS/m (1 : 1) | Same |
| Most salt for tolerant plants | no limit (well water alone) | |
| Extra on water with well water in it | 15 % | His garden design's leaching fraction |

The groups are the `salinity_tolerance.level` each species profile already carries. A plant whose species has none counts as sensitive, and says so.

**The blend**: the rain share for a limit is `(well − limit) / (well − rain)`, kept between 0 and 1 (EC mixes in proportion, as his October workbook's blends show). The mix's salinity is shown beside it, and the share as a simple ratio when one is within three points ("2 rain : 1 well"), otherwise as a percentage of rain. A limit at or above the well's salinity means well water alone; one at or below the rain's means rain alone.

- **Blend card**: litres and a group give "600 L rain + 300 L well", the ratio and "about 1.1 dS/m". It works offline from the kept settings (`plantcare.water`).
- **This week, per site**: the pending water tasks due up to six days from today (overdue ones included), each task's litres from its title times the plant record's quantity. A plant's water gets the extra when its group's blend contains well water, then splits into rain and well. Totals per site (and per zone when a site has more than one), with a line per plant record on tap: tag, quantity, waterings, litres, blend. Waterings with no litres in their title are counted apart. A note gives the last seven days' rain and evaporation and the forecast rain, from the stored weather. This part needs a connection.

## Left to the builder (designer's calls)

- Display rounding: litres to 0.1 below 10, to 1 below 100, to 5 below 1,000, to 10 above; the rain share rounded first and the well share as the rest, so the two always add up. Product amounts to 0.1 below 10, whole numbers below 1,000, then two decimals of L or kg.
- Settings bounds: well 0.1–20 dS/m; rain 0–5 and below the well; limits 0.1–20 or empty for no limit; extra 0–50 %. A stored row that breaks them falls back field by field to the starting values.
- The shelf caps: 40 products, six tank sizes.
- The French strings mirror the English ones.

## Testing and docs

Unit tests for the pure rules (rate conversions, amounts and their display, the blend and its ratio text, the week's totals, the cleaning of stored rows), and for the settings reads and writes through the mock database. The four checks pass before the commit. `docs/USER-GUIDE.md` gains a Calculators section and a Water settings line; `docs/DECISIONS.md` an entry; `CLAUDE.md` the new files; `PHASE22.md` the milestone; the version and the Settings phase card move to 0.22.0.
