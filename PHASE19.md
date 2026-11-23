# Phase 19 — A full backup, and finding plants

Done when, on the deployed Vercel URL: Settings → Export and backup saves one file with every row the app needs and hands it to the share sheet; a file like it has been restored once into a spare project with `scripts/restore.mjs`; and on Plants a zone's or a species' plants can be found, sorted and moved to another zone in one go, with Undo, while the first card stays on the first screen of a 360 × 740 phone.

Reference: items 6.3 and 6.5 of `docs/REVIEW-2026-10-30.md` and the Plants screen of `docs/SPEC.md`, chosen by Mohamed on 2026-11-12, who asked for the design to be made without a round of questions. The design is `docs/superpowers/specs/2026-11-12-backup-and-finding-plants-design.md`, the plan `docs/superpowers/plans/2026-11-13-backup-and-finding-plants.md`; both were approved on 2026-11-13.

## Plan

- **Back up.** **Back up everything**, in Settings → Export and backup, saves every row of the eight tables the app needs in one JSON file in Downloads, each table counted before and after it is read so that no row is missed, and **Share** hands it on as a `.txt`. The photo files, the push subscriptions and the owners row stay out. A Last backup line warns after 30 days.
- **Restore.** `scripts/restore.mjs` checks the file and a new project named in `.env.restore`, then with `--write` inserts what the project lacks and never updates a row. A test runs it on every push, and one real restore into a spare project proves it.
- **Find.** On Plants, zone chips with their counts, a Species picker, four sorts (newest, tag, zone, what is due, with the map's dots) and a count line that clears the filters, all above the first card on a 360 × 740 phone; the map and the tag sheet follow the same filters.
- **Move.** Choose ticks plants, and Move to zone moves them in writes of 100 with a read-back after a failure, then offers Undo; the chosen plants' tags print from the bar.
- **Search, and every row.** Both searches, on Plants and in the species library's new box, ignore capitals, accents and Arabic vowel marks; the plant lists, the photos, the position dots, the library's counts and the due marks are read in pages, past 1,000 rows.

## Setup (Mohamed does the parts marked ★)

- [ ] ★ After the deploy, tap "Reload" on the update banner (or close and reopen the installed app).
- [ ] ★ Once, after the deploy: restore a backup into a spare free Supabase project, as in `docs/USER-GUIDE.md`, chapter 15, "Try the restore once on a spare project": the check, then `--write`, compare the counts, look at the data with a local `npm run dev` pointed at the spare, then delete the spare. Production and `.env.local` are not touched.
- [x] Nothing else: no SQL, no key. A new project made from `supabase/schema.sql` carries the grants the restore needs (the fix of 2026-11-16).

## Build

- [x] Task 1, the list's pure rules: `src/lib/plantList.ts` (the fold, the filters, the zone chips, the species options, the sorts, the tag sheet's address, the stored choices, the ticks, `speciesMatches`), `src/types.ts` (`PlantListItem`, `DueMark`), `src/lib/plantSearch.ts` (its search on the fold); `tests/plant-list.test.ts`.
- [x] Task 2, the paged readers and the zone writes: `src/lib/db.ts` (`listPlants`, `newestPhotos`, `listPlantSpots`, `speciesPlantCounts` and `listDueMarks` in pages of 1,000; `moveToZone`, `undoMove`), `src/types.ts`, and the callers moved to `PlantListItem` and `newestPhotos`: `src/screens/PlantsScreen.tsx`, `src/screens/TagsScreen.tsx`, `src/screens/map/PlantMap.tsx`; `tests/plant-moves.test.ts`, `tests/db.test.ts`.
- [x] Task 3, reading every table for a backup: `src/lib/backupFile.ts` (the file's shape), `src/lib/backup.ts` (`takeBackup`, `lastBackupLine`), `countRows` and `readWholeTable` in `src/lib/db.ts`, the `backup` strings in `src/i18n/en.ts` and `fr.ts`, an `owners` table in `tests/mockdb.ts`; `tests/backup.test.ts`.
- [x] Task 4, the file check, the restore and the script: `checkFile`, `checkTarget`, `restoreInto`, `emptyAllHint` and `keyProblem` in `src/lib/backupFile.ts`, `scripts/restore.mjs`, the foreign keys in `tests/mockdb.ts`, `.gitignore`, `.env.example`; `tests/restore.test.ts`.
- [x] Task 5, the Plants screen, the map and the tag sheet: `src/screens/PlantsScreen.tsx`, `src/screens/plants/ListControls.tsx`, `src/screens/map/PlantMap.tsx`, `src/screens/TagsScreen.tsx`, `src/lib/plantList.ts` (`keptZone`, `speciesFits`, `listState`, `PLANT_SORTS`, `compareTags`, each plant's folded fields kept), `pinTopMargin` in `src/lib/map.ts`, `src/styles.css`, the strings in `src/i18n/en.ts` and `fr.ts`, `src/lib/plantSearch.ts` removed; `tests/plant-list.test.ts`, `tests/map.test.ts`.
- [x] Task 6, Choose and Move to zone: `src/screens/plants/ChooseBar.tsx`, `MoveSheet.tsx` and `useChooseMove.ts`, `src/screens/PlantsScreen.tsx`, `src/screens/plants/ListControls.tsx` (`locked`), `src/lib/plantList.ts` (`keptTicks`, `moveZones`, `resolveZone`, `chosenPlants`, `tagsOf`, `pickTally`, `undoRecord`, `undoLeft`, `listAfterMove`, `listAfterUndo`), `src/lib/db.ts` (`undoMove`'s trimmed guard and its read of the plants the guard passed over), `src/lib/useBackClose.ts`, the second line of `src/components/Toast.tsx`, `src/styles.css`, the strings in `src/i18n/en.ts` and `fr.ts`; `tests/plant-list.test.ts`, `tests/plant-moves.test.ts`.
- [x] Task 7, the species library's search: `src/screens/SpeciesListScreen.tsx`, `src/components/SearchBox.tsx` (shared with Plants, through `src/screens/plants/ListControls.tsx`), the fold's œ, æ and curly apostrophes and the query folded before it is trimmed in `src/lib/plantList.ts`, `.search-box` in `src/styles.css`, the strings in `src/i18n/en.ts` and `fr.ts`; `tests/plant-list.test.ts`.
- [x] Task 8, Settings → Export and backup: the card in `src/screens/SettingsScreen.tsx`, `canShareFiles` and `shareFile` in `src/lib/share.ts`, `button.running` in `src/styles.css`, the strings in `src/i18n/en.ts` and `fr.ts`; `tests/share.test.ts`, `tests/backup.test.ts`.
- [x] Task 9, the docs and the release: the Settings phase card in `src/i18n/en.ts` and `fr.ts`, version 0.19.0 in `src/version.ts`, `package.json` and `package-lock.json`; README, CLAUDE.md, `PHASE19.md`, `docs/USER-GUIDE.md` (chapters 1, 3, 7, 8, 10, 13, 14, 15 and 16), `docs/DECISIONS.md` and `.env.example` (the comments that name the keys); `scripts/restore.mjs` (a `.env.restore` saved with a byte-order mark); `tests/restore.test.ts`.
- [x] Task 10, the whole-branch review and its fixes: `src/lib/backup.ts` (one signed-in session throughout, the file run through `checkFile` before it is saved), `src/lib/db.ts` (`sessionUserId`, a count that names its failure, `siteZones` in place of `recentZones`, `unread` on a move's result), `src/lib/backupFile.ts` (`errorLine`, the check that stops when the target cannot be reached, the project the backup came from refused, the publishable key and a key with a control character refused, the printed steps), `scripts/restore.mjs` (one reader for both files, UTF-16LE included), `src/lib/plantList.ts` (the cultivar in the Plants search, `isSearch`, the zone sort's places worked out once, `keptZone` without counting), `src/screens/PlantsScreen.tsx`, `src/screens/plants/ListControls.tsx`, `MoveSheet.tsx` and `useChooseMove.ts` (the list read again after a pick that leaves plants unmoved, "may not have moved"), `src/components/RecordForm.tsx`, `src/screens/SettingsScreen.tsx`, the strings in `src/i18n/en.ts` and `fr.ts` (the session refusal, a move to No zone); CLAUDE.md (the key names), `docs/USER-GUIDE.md` (chapters 7, 10, 14, 15 and 16) and `docs/DECISIONS.md`; the order calls and the plants' `updated_at` in `tests/mockdb.ts`; `tests/backup.test.ts`, `tests/restore.test.ts`, `tests/plant-list.test.ts`, `tests/plant-moves.test.ts`.

## Acceptance tests (on the phone, after the deploy)

1. **Back up.** Settings → Export and backup → Back up everything shows its progress, then saves a file in Downloads; the card names it with its rows, and "Last backup" reads today. Share opens the share sheet and Drive takes the file.
2. **★ Restore for real,** once: into a spare free project, as in Setup above.
3. **Layout.** On the phone, with Farm and a zone chosen, the first card starts on the first screen. With many zones, the zone row scrolls sideways.
4. **Zones and species.** Farm, then a zone chip: the list and the map show that zone's plants, and each chip's number is what a tap on it shows. A species picked shows only its plants; two cultivars of olive read differently.
5. **Sort.** Each sort orders the list as described. "Sort: what is due" puts a late plant first and its card says "Late".
6. **Choose and move.** Choose three plants, open one with its chevron and come back: the ticks are kept. Move to zone, pick another zone: the chip switches to it, the three stay ticked, the toast says 3, and the printer prints those three. Undo puts each back in its own zone.
7. **Searches.** "pecher" finds the peach on Plants and in the library; the library's chips follow.
8. **Nothing else moved.** Today's batches follow the new zones; the CSV exports read as before.

## Usage check

No new call. A backup reads every table once per tap: a few seconds and a few megabytes on mobile data.
