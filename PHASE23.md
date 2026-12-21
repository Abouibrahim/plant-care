# Phase 23 — Planting dates estimated from photos

Done when, on the deployed Vercel URL: Settings has a Planting dates card that sends each undated plant's two newest saved photos to Claude, saves the estimated planting date by itself, rebuilds that plant's tasks so a young tree gets establishment care, and lists the plants that need a whole-plant photo; the plant page shows an estimated date as such.

Reference: on 2026-12-17, 20 farm plants had no planting date and counted as mature. Mohamed chose on 2026-12-17 that the estimate is saved automatically and runs as one batch over the saved photos, and approved the design on 2026-12-21 ("yes"). The design is `docs/superpowers/specs/2026-12-21-plant-age-design.md`; `docs/DECISIONS.md` (2026-12-21, 0.23.0) records the choices.

## Plan

- **The call.** The `age` mode of `/api/identify` (no new function): the plant's two newest photos, `prompts/age.md` and `prompts/age.schema.json`, 2,048 tokens at low effort. The route writes `planted_on` (guarded with `is null`), the settings row `age:<plant id>` and the plant's expansion before it replies.
- **The rules.** `src/lib/plantAge.ts`: the cleaning of Claude's numbers (unclear above 150 years, below 0 or not finite), the date (the 1st of the month), which plants to send, the "estimated" mark by equality with the row's date, and the words of a range.
- **The batch.** `src/lib/ageRun.ts` and the Planting dates card in Settings: one plant at a time, a progress line and Stop, a summary, and the persistent "needs a whole-plant photo" list.
- **The plant page.** "Planted ≈ Dec 2023 · estimated (2 to 4 yrs)" while the date is the estimate's.

## Setup (Mohamed does the parts marked ★)

- [ ] ★ After the deploy, tap "Reload" on the update banner (or close and reopen the installed app).
- [ ] ★ Run Settings → Planting dates: tap **Estimate missing planting dates**, let it finish, then photograph the plants it lists from a few metres and run it again.
- [x] Nothing else: no SQL, no key, no new function.

## Build

- [x] `src/lib/plantAge.ts`, `src/lib/ageRun.ts`, `api/_age.ts`, `prompts/age.md`, `prompts/age.schema.json`; the `age` types in `src/types.ts`; `estimateAge` in `src/lib/api.ts`; `listAgeRows`, `listPhotosOf` and `photoPayload` in `src/lib/db.ts`.
- [x] `src/components/PlantAgeCard.tsx` in `SettingsScreen.tsx`; the estimated line in `PlantScreen.tsx`; the `plantAge` and `plant.plantedEstimated` strings in `src/i18n/en.ts` and `fr.ts`.
- [x] `tests/plant-age.test.ts` and the tests of the age mode, the app's call and the batch.

## Acceptance tests

1. Settings → Planting dates says how many plants have no date and shows **Estimate missing planting dates (N plants)**; with none undated it reads "Every plant has a planting date." and shows no button.
2. The run shows "1 of N · tag" and **Stop**; Stop finishes the plant in progress and the card reads the summary, "12 dated · 6 need a whole-plant photo · 2 failed".
3. A dated plant's page reads "Planted ≈ Dec 2023 · estimated (2 to 4 yrs)" (in French "Planté ≈ déc. 2023 · estimé (2 à 4 ans)"); a range whose ends round alike reads "about 2 yrs".
4. Edit record with a date typed on that plant: the page reads "Planted <date> · N months old (establishment)" (or "N years old (mature)") again, and a second run does not touch it.
5. A young tree dated within the last 24 months shows establishment waterings on Today after the run, without opening Refresh.
6. A close-up leaf photo comes back unclear: nothing is saved, the plant is listed with Claude's advice, and a second run does not send it again until a new photo is added to it.
7. With the phone in airplane mode part-way through, the run stops with "No connection: stopped after N plants"; the next tap carries on, skipping the plants already dated.
8. A reply lost after Claude answered: the run finds the row and does not pay twice.
9. A plant that already has a date is never written over, even when its date is typed while the call runs.
