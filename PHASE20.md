# Phase 20 — Spraying conditions on Today every day

Done when, on the deployed Vercel URL: Today's weather card shows the spraying block every day, with how the hour on the phone suits spraying (good, fair or poor, and why), the next good window, and a bar of graded hours for today and the next two days whose reasons show on a tap.

Reference: the first quick win of the upgrade plan of 2026-12-14, chosen by Mohamed on 2026-12-16, who asked for the plan's features to be built in order with the app kept to one grower. The design was posted in the project thread the same day; `docs/DECISIONS.md` (2026-12-16) records what it changed.

## Plan

- **Grade every hour.** Each fetch grades the hours from 06:00 to 18:00 of today and the next two days good, fair or poor, with the leading reason and its figure, and writes them to the settings row `weather:spray_hours`. Good is the old spray-hour rule, so the windows do not move.
- **Always shown.** The block sits at the top of the weather card every day: the state now, the next good window, a bar per day and the reasons on a tap. The plants that call for a spray are still named.
- **Without the row.** Before the first fetch after the deploy, or after a failed settings write, the block falls back to the windows on the rows; without a connection it uses the copy kept on the phone.

## Setup (Mohamed does the parts marked ★)

- [ ] ★ After the deploy, tap "Reload" on the update banner (or close and reopen the installed app). The bars appear after the next forecast fetch: the 06:00 run, or Today itself once the stored forecast is six hours old.
- [x] Nothing else: no SQL, no key, no new Claude call.

## Build

- [x] `sprayHours` and `parseSprayHours` in `api/_weather.ts`, `sprayWindows` on the good hours, the settings write in `refreshWeather`; `SprayHour`, `SprayHours` and `SPRAY_HOURS_KEY` in `src/types.ts`.
- [x] `sprayHoursFrom`, `sprayStatus` and `spraySpans` in `src/lib/weather.ts`; `loadSprayHours` in `src/lib/db.ts`; `keepSprayHours` and `recallSprayHours` in `src/lib/offline.ts`.
- [x] `src/screens/today/SprayBlock.tsx`, placed in `WeatherCard.tsx`; `.spray-*` in `src/styles.css`; the `sprayState` strings in `src/i18n/en.ts` and `fr.ts`.
- [x] `tests/weather.test.ts`: the grading, the row written at a fetch, its read, the state now and the next window, the fallback, the runs.

## Acceptance tests

1. At an hour inside a good window, the block reads "Good now, until …" with a green dot and no next-window line.
2. At a fair or poor hour, it reads "Fair now (…)" or "Poor now (…)" with the reason, and "Next good: …" or "No good window in the next 3 days".
3. After 19:00 it shows only the next good window, usually tomorrow's.
4. Tapping a day lists its fair and poor hours with their reasons, and the rule.
5. In airplane mode, after one online open, the block shows the kept hours.
6. A task asking for a savon noir spray still adds "For OL-01" to the block.
