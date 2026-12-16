# Phase 21 — Diagnose from Capture, with no plant chosen first

Done when, on the deployed Vercel URL: Capture opens with a switch between Identify a plant and Diagnose a problem; Diagnose a problem takes a photo and a note, offers the plants near where the photo was taken and a search over every plant, and either opens that plant's own diagnosis, sent at once and saved to its Health tab, or, with Not one of my plants, has Claude name the plant and diagnose it, kept only if the grower saves it to one of their plants.

Reference: the second quick win of the upgrade plan of 2026-12-14, after Phase 20. The design was posted in the project thread on 2026-12-16 and Mohamed approved it the same day ("go"), with a diagnosis not attached to a plant not kept, the recommended answer. `docs/DECISIONS.md` (2026-12-16, 0.21.0) records what the build changed from the design.

## Plan

- **A switch on Capture.** Identify a plant (as before) or Diagnose a problem, kept on the phone; `?mode=diagnose` opens Diagnose.
- **Which plant is this?** Up to three placed plants within 30 m of the photo's position, or of the phone's for a photo just taken without one; a search over every plant; Not one of my plants, with where it stands (Backyard, Farm, Elsewhere).
- **One of the grower's plants.** The plant's Diagnose sheet opens over Capture and sends at once; closing it after a save opens the plant's Health tab.
- **None.** `/api/diagnose` without `plant_id`: Claude names the plant, then diagnoses it with the date, the place and the weather. The answer goes to the settings row `diagnose:loose` before the reply, for a lost reply only. The result offers Save to a plant (the grower's plants of the species named, nearest first, then the plants near the photo, then search), Share and Start over.

## Setup (Mohamed does the parts marked ★)

- [ ] ★ After the deploy, tap "Reload" on the update banner (or close and reopen the installed app).
- [x] Nothing else: no SQL, no key, no new function (the diagnose route takes both kinds of request).

## Build

- [x] `prompts/diagnose-anywhere.md` and `prompts/diagnose-anywhere.schema.json`; the mode without a plant in `api/diagnose.ts` (`isLooseBody`, `parseLooseRequest`, `looseRules`, `whereLine`, `describeLooseContext`, the settings row written before the reply).
- [x] `PlantGuess`, `LooseDiagnosis`, `LooseDiagnoseRequest`, `LooseDiagnosisRow` and `LOOSE_DIAGNOSIS_KEY` in `src/types.ts`; `src/lib/plantGuess.ts` (shared with the route) and `src/lib/diagnoseAnywhere.ts` (near plants, the site, the species match, the stored row, the shared text); `api.diagnoseLoose` with its lost-reply lookup in `src/lib/api.ts`.
- [x] `src/screens/capture/DiagnoseFlow.tsx` and `PlantPicker.tsx`, the switch in `CaptureScreen.tsx`, the `start` prop and `onClose(kept)` of `DiagnosePanel.tsx`, `unsavedNote` on `DiagnosisCard.tsx`; `.pick-*` in `src/styles.css`; the `diagnoseAny` strings and the switch's in `src/i18n/en.ts` and `fr.ts`.
- [x] `tests/diagnose-anywhere.test.ts`, `tests/diagnose-loose.test.ts`, `tests/diagnose-loose-handler.test.ts` and the lost-reply cases in `tests/api.test.ts`.

## Acceptance tests

1. Capture shows Identify a plant and Diagnose a problem; the choice is still there after closing the app.
2. A photo taken by OL-01 lists it under "Near where the photo was taken" (or "Near where you stand") with its distance; the search finds any plant by tag or name.
3. Choosing OL-01 and tapping Diagnose OL-01 opens its Diagnose sheet, which sends at once; closing the result opens OL-01's Health tab with the diagnosis and its reminder.
4. Not one of my plants on a neighbour's lemon gives "Probably Lemon · Citrus limon" with a confidence bar, then the diagnosis; Where is it? starts on Elsewhere away from the farm.
5. Save to a plant lists the lemons first; Save to LEM-01 opens LEM-01's Health tab with the photo, the diagnosis and the reminder.
6. Share opens the share sheet with the plant, the summary, the causes, the checks, the treatment and the prevention.
7. Start over, or leaving Capture, leaves nothing in any plant's journal.
