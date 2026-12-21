# Planting dates estimated from photos — design

Date: 2026-12-21. Status: approved by Mohamed on 2026-12-21 ("yes"), from the design posted in the project thread on 2026-12-17. To be built as Phase 23 (0.23.0).

## Intent

The care stage of a plant comes from its planting date: under 24 months it is in establishment, from 24 on mature, and a plant with no date counts as mature (`src/lib/dates.ts`). On 2026-12-17, 20 farm plants had no date, so any young tree among them gets mature care, and on a dry site that means too little water. Mohamed wants Claude to estimate each plant's age from the photos already saved for it, and the app to fill the missing dates.

## What Mohamed decided

1. The estimate is **saved automatically** as the planting date, with no confirm step (2026-12-17).
2. It is **one batch over the photos already saved**, started from Settings. There is no per-plant button and no age in identification (2026-12-17).
3. The design below, as posted (2026-12-21).

## Goals

1. Settings has the button "Estimate missing planting dates (N plants)". It goes through the plants with no date one at a time, with a progress line and a Stop button. A second tap carries on from where the first stopped.
2. Each plant's 2 newest photos go to Claude, which returns an age range in years and a best guess. The app saves `planted_on` as the 1st of the month that is the best guess before today. The care stage follows on its own: the route runs the expansion for that plant.
3. The plant page shows "Planted ≈ Dec 2023 · estimated (2 to 4 yrs)".
4. When the photos cannot show age (a leaf, a fruit, a close-up), nothing is saved. The plant goes on a "needs a whole-plant photo" list at the end of the run.
5. A date typed by the grower always wins. It clears the "estimated" mark, and no run ever writes over a date.
6. Both sites. Only plants with no date.
7. No new Vercel function (still 10 of Hobby's 12), and no SQL step.

## Non-goals

- No confirm step and no undo list (Mohamed chose automatic saving). The grower corrects a date the usual way, in Edit record.
- No per-plant "Estimate age" button. No age in `/api/identify`'s identification result. No new photo taken as part of the run.
- No re-estimate of a plant that already has a date, estimated or not.
- No change to the 24-month threshold, the task expansion's rules, the digest or the rain skip.

## Approaches

1. **"Estimate age" button on each plant's page, with a new whole-tree photo.** Best photos, but a walk round the farm. Not chosen.
2. **One batch over the photos already saved** (chosen). No walk. Most saved photos are close-ups taken for identification, so many plants may come back as "needs a whole-plant photo". Because saving is automatic, a weak guess sets the care stage quietly. The prompt is told to say "cannot judge" rather than guess, and the route refuses numbers that do not make sense.
3. **Age added to identification.** Free for new plants, but does nothing for the 20 plants without a date. Not chosen.

## How it works

### The call: `/api/identify` with `age` (no new function)

`POST /api/identify { images, age: { plant_id, photo_ids, asked_at } }`. A body with `age` is an age estimate. A body without it is identification, as now, so older builds are unchanged.

- The images are the plant's 1 or 2 newest photos (newest first). The app reads them from the phone's cache or from Storage, as the gallery does. The `photo_ids` are the ids of those photos, in the same order.
- The route reads the plant and its species. If `planted_on` is already set, it answers `{ status: "has_date" }` without calling Claude.
- Claude gets `prompts/age.md` with `prompts/age.schema.json`. The user message gives the species' scientific and common name, its plant type and lifecycle, the site, and today's date. Max tokens 2,048, low effort, as for identification. The call goes in the usage ledger under the new route `age`.
- The schema: `judgeable` (boolean), `low_years`, `best_years`, `high_years` (numbers), `evidence` (string), `photo_advice` (string). The prompt says: judge from trunk girth, height and spread, bark, branching and scaffold structure, and graft union. Count the time since planting at this site, not the age of the nursery tree. If the photos do not show the plant as a whole, set `judgeable: false` and say in `photo_advice` which photo would do. Never guess to fill the fields.
- The numbers are cleaned (`cleanAgeEstimate` in `src/lib/plantAge.ts`). The estimate is treated as unclear when any number is not finite, is negative or is above 150. The range is sorted, and the best guess is clamped into it.
- When it is judgeable, the route writes `planted_on = estimatedPlantedOn(today, best_years)`, guarded with `planted_on is null`. When the guard matches no row (a date was typed during the call), it answers `has_date` and writes no mark. After a write, it runs `runExpansion(db, today, plant_id, strings)`.
- In every answered case except `has_date`, the route writes the settings row `age:<plant id>` before replying: `{ status: "estimated" | "unclear", low_years, best_years, high_years, planted_on, photo_ids, evidence, photo_advice, asked_at, at }` (`planted_on` is null when unclear). A refusal writes an unclear row whose `evidence` is the refusal text.
- Reply: `{ status: "estimated" | "unclear" | "has_date", row?, ...usage }`.
- Lost reply: as with a diagnosis with no plant, the app looks for the `age:<plant id>` row with the same `asked_at` and does not pay twice.

### The dates

`estimatedPlantedOn(today, bestYears)` gives the 1st of the month that is `round(bestYears × 12)` months before today's month. For example, 2026-12-21 with 3 years gives 2023-12-01, and with 0.4 years gives 2026-07-01.

### Which plants, in which order

`plantsToEstimate` (pure, `src/lib/plantAge.ts`) takes the plants with `planted_on` null that have at least one photo, in the order of the Plants list (by tag). It leaves out a plant whose `age:` row is `unclear` with the same `photo_ids` as its current 2 newest photos, so a plant whose photos were not good enough is not paid for again until a new photo is added. Plants with no photo are counted and listed as "needs a whole-plant photo" without a call.

### The "estimated" mark

A plant's date is shown as estimated when its `age:` row has status `estimated` and the row's `planted_on` equals the plant's `planted_on` (`isEstimatedDate`). A date the grower types makes the two differ, so the mark goes away without a delete, and the row stays as a record.

### Settings card

The card is "Planting dates", below Water. Lines and actions:
- Idle: "N plants have no planting date. Claude can estimate their age from the photos you've saved." Button "Estimate missing planting dates (N plants)". When N is 0: "Every plant has a planting date." and no button.
- Running: "3 of 20 · Apricot" with a Stop button. Stop finishes the plant in progress and then stops.
- After a run: "12 dated · 6 need a whole-plant photo · 2 failed". Each "needs a photo" plant is listed by tag with a link to its page, followed by Claude's `photo_advice`.
- The run stops at the first network failure ("No connection: stopped after 5 plants"). Any other failure of one plant is counted as failed, and the run goes on.
- Each call waits up to 300 s, as the other Claude routes do.

### Plant page

When `isEstimatedDate`: "Planted ≈ Dec 2023 · estimated (2 to 4 yrs)" in place of "Planted on 1 Dec 2023 · 36 months". The years are rounded: under 2 years, in months ("8 to 14 months"); from 2 years on, in whole years.

## Constraints

- The CLAUDE.md conventions hold: bearer check first, `keepAlive` and `reply`, images before text with labels, the cached system context, structured outputs with every property required, and `callJson`'s retries.
- Every new string goes in `en.ts` and `fr.ts`. The USER-GUIDE, DECISIONS, the Settings phase card, `PHASE23.md` and the version (0.23.0) are updated in the same release.
- No plant facts in the app: the ages come from Claude.

## Left to the builder

The card's layout, the wording of `prompts/age.md` within the rules above, and the test fixtures.
