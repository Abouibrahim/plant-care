# A full backup, and finding plants — design

Date: 2026-11-13. Status: waiting for Mohamed's approval. Would be built as Phase 19 (0.19.0), on top of 0.18.0. Checked by three reviewers: a builder's reading, the fit with the code, and the grower on a 360 × 740 phone. Their findings are folded in.

## Intent

Two things the app lacks as the farm grows.

**Keep.** Everything the app holds lives only in a free Supabase project with no point-in-time restore: the species profiles Claude was paid to write, the diagnoses, the questions and planting checks, the derja words and Mohamed's corrections, and the task history. The CSV exports hold the plants and the tasks only. A lost or broken project would lose months of paid work and records. One file, saved from the phone in one tap and sent off the phone in another, should hold everything needed to bring the app back in a new project. A script should put it back, and that script should have been tried for real before the day it is needed.

**Find.** The Plants list filters by site and by a text search, nothing else. There is no zone or species filter and no sort, and no way to move several plants to a zone at once (the spec's "bulk-move a group to a zone", never built). From about fifty plants on, and as the farm's rows are laid out, Mohamed needs to see one zone's trees, all the olives, or what needs work first, and to re-zone a row of trees in one go. The species library has no search at all.

## What Mohamed decided (2026-11-12)

1. Phase 19 is the backup and finding plants, the pair suggested from the open items of 2026-11-12. These are items 6.3 and 6.5 of `docs/REVIEW-2026-10-30.md` and the Plants screen of `docs/SPEC.md`.
2. He asked for the design to be made from the designer's judgment, without a round of questions.

Everything below is the designer's call, for him to check as he reads it.

## Goals

1. One tap in Settings saves a single file with every row the app needs to come back after a lost project. A second tap hands it to Drive or WhatsApp.
2. A documented script puts that file back into a new project. A test runs the round trip on every push, and one real restore into a spare project proves it once.
3. On Plants: filter by zone and by species, sort by tag, zone or what is due, and move several plants to a zone with Undo, without pushing the list off a small screen.
4. Both searches, on Plants and in the species library, ignore case, accents and Arabic vowel marks. The library gets its search box.
5. The Plants list, its map, the tag sheet, the position sheet's dots, the library's plant counts and the due marks all see every row: past the 1,000 rows a single read returns, and without long id lists in a request's address.

## Non-goals

- **The photo files.** The backup holds each photo's row and its path in Storage, not the image. A few hundred photos come to a hundred megabytes or more, too much for a phone to pack. A lost project loses its images; copying the bucket is a job for a computer, left for later.
- **Backup schedule.** No automatic or scheduled backup, no upload by the app itself, no reminder outside Settings. The phone's share sheet hands the file on, by hand.
- **Restore limits.** No restore from the phone, and no merge into a project that holds data of its own.
- **Zone lists.** No rename or reorder of zones. Moving a zone's plants to a new zone, then removing the old one in Settings, does a rename; the new zone then sits at the end of the list.
- **Other bulk actions.** No bulk delete, no move between sites, no change of species.
- **Today's read.** Today's own read (up to 1,000 pending tasks for its week) stays as it is.
- **Profile hand-back.** Handing an edited part of a profile back to Claude (item 6.4 of the review) is left for later.

## Anti-goals

- **A backup that silently misses rows.** Each table's count is read before and after its rows. The backup saves no file when they differ, when any read fails, or when the session is one the tables' policies refuse.
- **A restore that overwrites anything,** or writes into a project with data of its own.
- **Secrets in the file:** no push subscriptions (each holds a device's keys), no owners row, no key of any kind.
- **A bad move.** It must not touch another site's plants or lose where a plant was. It must never say "nothing changed" after a write that did land.
- **Controls that push the list off the screen.** On a 360 × 740 phone the first plant card starts within about 340 px of the top of the screen, with a site and a zone chosen.
- **Ticks lost to a slip of the thumb,** the Back gesture, or the trip to the tag sheet.
- **A slower Plants screen.** Filters and sorting work on rows already read. The new reads are the zone lists, made beside the plants read, and the due marks, only for the "What is due" sort or the map.

## Constraints

- **Nothing new underneath.** No SQL step, no new dependency, no new Claude call, no change to the functions under `api/`.
- **Who reads.** The app reads under the owner's session and the tables' policies, as every screen does. The backup refuses when `isOwner()` answers false. When it answers null (the `owners` table not yet created, as in production today) it goes on.
- **The restore script.** It runs with plain Node 24 (`engines` is 24.x): no build step and no new package.
  - The module it shares with the tests imports only types, uses only syntax Node can strip, and is imported by its `.ts` file name.
  - A test runs the script with Node itself.
- **Which project a restore targets** is named on purpose: in a git-ignored `.env.restore`, never in `.env.local`.
- **Docs in the build's commit.** Strings in `en.ts` and `fr.ts`; the guide, `docs/DECISIONS.md`, `CLAUDE.md`, the README, `.gitignore`, `.env.example`, the Settings phase card and version 0.19.0.
- **Tests** for every pure rule, the plant writes, the backup reads and the restore.

## The backup

### What the file holds

`plant-care-backup-<date>.json`:

- `app: "plant-care"`, `format: 1`, the app's `version`, and `made_at`.
- `tables`: every row of `species`, `plants`, `photos`, `tasks`, `questions`, `planting_checks`, `settings` and `weather_days`, with every column as the database holds it (JSON columns as JSON), each table in the order of its primary key.
- `counts`: each table's count as the database gave it before the rows were read.

The `settings` rows carry the zone lists, the weather threshold, the language, the morning run's record, the usage ledger, the derja corrections, the app-wide words and every species' word list. All of them come back.

Left out:
- `push_subscriptions`: device keys. A phone subscribes again after a restore.
- `owners`: the new project's account differs.
- The `journal` view, since it is built from the tables.
- The photo files.

### Taking a backup

The Settings card "Export" becomes **Export and backup**, moved up above "Sites and zones". The two CSV buttons stay. Under them, a full-width **Back up everything** does the following:

1. Refuses when `isOwner()` answers false, in the words of the owner banner.
2. Reads each table in turn:
   - its count;
   - its rows, in pages of 1,000 by primary key, each page read bounded to 30 s;
   - its count again.

   The button shows the progress: "Reading tasks… 2,000".
3. Saves nothing when any read fails or times out ("The backup failed: …"), or when a count read after differs from the one before or from the rows read ("The data changed while it was read. Try again."). It also saves nothing when the species and the plants both come back empty ("Nothing to back up").
4. Builds the file, compact JSON, and hands it to the browser as the CSV exports are handed over, so it lands in Downloads. The card says "Saved plant-care-backup-2026-11-13.json: 2,431 rows. It is in Downloads: share it to Drive or send it to yourself, so a copy lives off the phone."
5. Shows **Share** when the phone can share files. On a tap of its own, Share hands the same content to the share sheet as `plant-care-backup-<date>.txt`: Chrome's share sheet takes text files, not `.json`. The restore reads either name.
6. Writes the settings row `backup:last` = `{ at, rows }`. A failed write of it does not undo the backup.

A **Last backup** line on the card reads that row: "Last backup: 13 Nov 2026, today", "… 40 days ago", or "No backup yet". After 30 days, and with none, the line takes the warning colour.

### Putting it back

The script and chapter 15 give the whole sequence, in this order. The restore runs before anything else can write to the new project.

1. Create a new Supabase project and run `supabase/schema.sql` in its SQL editor.
2. Put its URL and service-role key in `.env.restore` (`RESTORE_SUPABASE_URL`, `RESTORE_SERVICE_ROLE_KEY`). Copy the backup file to the computer.
3. Run `node scripts/restore.mjs <file>`. This only checks and prints what it would do.
4. Run `node scripts/restore.mjs <file> --write`. This restores.
5. Create the account (Authentication → Users), insert its `owners` row (Phase 10), and turn sign-ups off.
6. In Vercel, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `OWNER_USER_ID` to the new project and account, then redeploy.
7. On the phone, tap Reload and sign in. Then go to Settings → Reminders and tap **Turn off**, then **Turn on**. The card reads On already, from the phone's own subscription, but the new project holds none until it is turned on again.
8. Point `.env.local` at the new project for work on a computer.

**The check** (the default) looks at the file, then the target.

The file:
- `app` and `format` 1.
- All eight tables present.
- Each count matches its rows.
- No key repeats.
- Every reference resolves inside the file: each plant's species, each photo's, task's and question's plant, and each check's species.

The target:
- It prints the target's host, so Mohamed sees which project it is.
- Every table exists and accepts the file's columns, checked with a read of those columns and no rows.
- For each table, it prints how many rows the file holds, how many the target holds, and how many of the file's keys it already has.
- It refuses when a core table (species, plants, photos, tasks, questions, planting_checks) holds a row that is not in the file, which marks a project with data of its own. It then names the table and prints the one statement that empties all eight tables for a project that should have been empty: `truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;`.

**`--write`** goes table by table in the order the foreign keys need: species, plants, photos, tasks, questions, planting_checks, settings, weather_days.
- It inserts, in chunks, the file's rows whose key the target does not have yet, and never updates a row. A run that stopped part way (a dropped connection) is simply run again.
- A `settings` or `weather_days` row that something wrote before the restore keeps its value; the file's copy of that key is skipped.
- After each table it reads the count back and compares it with the file's.
- It ends by printing steps 5 to 8.

Inserts keep every column as saved, ids and times included. So tasks keep their rule keys and dates, the rows the app writes for lost replies keep their ids, and the journal reads as before. The photos' rows point at files the new bucket does not hold, so tiles and the hero show no image.

### Proof

The restore's logic is a module of its own, shared by the script and the tests. It holds the file's shape, the check, the table order, and the restore into a client handed to it. Tests:

- **Round trip.** Tables filled in the in-memory database, a backup taken through the app's own reader, then restored into an empty in-memory database: every row of every table comes back equal, with push subscriptions and owners not in the file. The in-memory database's inserts now check the schema's foreign keys, so a wrong table order fails this test as it would fail on Supabase.
- **Restarting and refusing.** A restore stopped part way, then run again, finishes with every row once. A target with a row of its own in a core table refuses and writes nothing.
- **File checks.** A file with another `format`, a missing table, a count unlike its rows, a repeated key or a reference to a missing row is refused.
- **Plain Node.** A test runs `node scripts/restore.mjs <fixture>` with Node itself and sees it reach and pass the file check. That proves the script loads without a build step; the file is checked before `.env.restore` is read, so the test needs no key.
- **The backup's reads.** A table past 1,000 rows is read whole. A count that changes during the read, a failed read, a refused session, and empty species and plants each save no file.
- **★ Once, after the deploy:** a real restore into a second, spare free Supabase project. Run the check, then `--write`, compare the counts, look at the data with a local `npm run dev` pointed at it, then delete the project. Production and `.env.local` are not touched.

## Finding plants

### The Plants list

A 360 × 740 phone shows the first card within about 340 px, with a site and a zone chosen. From the top:

1. **The header:** the title, then two icons: Print tags (as now) and **Choose** (new, shown when a site is chosen).
2. **The search box**, as now.
3. **One line: the site chips and the view switch.** The site chips are **All**, **Backyard** and **Farm**. The List / Map switch shrinks to two icon buttons, so it fits on the chips' line.
4. **The zone chips**, when a site is chosen, on one row that scrolls sideways (as Today's site chips do), with the chosen chip scrolled into view.
   - The order is **All zones**, then the site's zones from Settings in their order, then any other zone found on its plants (A to Z), then **No zone** when some plant has none.
   - Each chip's number is what a tap on it would show, following the search and the species.
   - Zones compare without case and outer spaces, as the zone list does. A chip shows the Settings spelling, or the first one found.
   - The order comes from the zone lists, read beside the plants. When that read fails, the zones found on the plants show A to Z.
5. **Two pickers on one line,** the phone's own select, with no separate labels.
   - **Species**: "All species", then each species with plants under the chosen site and zone that match the search. Each option is labelled as the library's card is: the English name (the scientific name when there is none), the cultivar in quotes, then the count ("Olive 'Chemlali' (12)"). When two labels are the same, the scientific name is added. When a species has no plant under a newly chosen zone, the picker falls back to All species.
   - **Sort**: "Sort: newest first" (as now), "Sort: tag", "Sort: zone", "Sort: what is due". The Map view hides it.
6. **The count line** names what narrows the list, with one button that clears the zone, the species and the search: "12 plants · Row 3 · Olive ×".

Kept on the phone: the zone (per site) and the sort, as the site chip and the view are now; a kept zone with no plants falls back to All zones. The species and the search clear when you leave, except while choosing (below).

The map shows what the list shows: the search, site, zone and species. Its "filtering" flag counts the zone and the species, so it never says no plant has a position when only the filtered ones lack one. Its height allows for the new rows, so its legend and "Show them" stay above the tab bar at 360 × 740.

**The sorts:**
- **Tag** compares the numbers in tags as numbers (OL-2 before OL-10), as the tag sheet does.
- **Zone** goes by the zone in the site's list order, then the other zones A to Z, then no zone. Within a zone it goes by tag; with All sites chosen, Farm comes before Backyard.
- **What is due** puts first the plants with a late task, then those with a task due today, then those with a window open, then the rest. Each group goes by tag, the same reading as the map's pin colours.
  - While this sort is chosen, each card shows the map's coloured dot with "Late", "Due today" or "Window open".
  - The read behind it, which the map's pins share, takes only the pending tasks due by today, with only the columns needed (plant, due date, window end, type, title). It reads in pages, so no plant sorts as having nothing due past 1,000 rows. Today keeps its own read.
  - If that read fails, the list sorts by tag and a line says so.

**The search,** here and in the library, folds the query and every field the same way: lower case, accents dropped ("pecher" finds "Pêcher"), and Arabic vowel marks and tatweel dropped, with أ إ آ read as ا, ة as ه and ى as ي.

**Print tags** prints what the list shows. The address carries:
- the site and the search, as now;
- the zone: absent means all zones, `zone=<name>` one zone, `nozone=1` No zone;
- the species, by its id.

The tag sheet reads them with the same rules as the list. While choosing, it prints the chosen plants.

### Choose and Move to zone

- **Entering.** The Choose icon in the header, when a site is chosen. A line under the controls says "Tap the plants to move."
- **While choosing:**
  - The Choose bar takes the tab bar's place, and the site chips and the List / Map switch are disabled, so leaving is always deliberate.
  - Each card shows a tick box, and a tap on it ticks. Each card keeps a chevron that opens the plant without leaving Choose.
- **The count line** reads "3 chosen · 1 not shown · Tick all shown" (or "Untick all", which clears every tick).
- **The bar,** on one row: **Move to zone** (wide, the main button), a printer icon (the chosen plants' tags), and **Done**.
- **What survives.** Choose, its site and its ticks are kept in memory and in the phone's session storage, as Today's Choose keeps its ticks, until Done or Back. They survive opening a plant, the tag sheet and the app being put away. Back closes the Move sheet first, then leaves Choose. Changing the search, the zone, the species or the sort keeps the ticks.
- **The Move sheet.**
  - Its title names how many plants will move, and lists the tags of any chosen plant not shown.
  - Below are the site's zones (Settings first, then the others), **No zone**, and a field for a new zone. A typed zone equal to an existing one, apart from case and outer spaces, takes the existing spelling.
  - Picking one writes at once.
- **The write.**
  - It goes in chunks of at most 100 plants, each bounded to 8 s like Today's writes, and touches plants at that site only.
  - On any failure the app reads the chosen plants' zones back, and those now in the target zone count as moved.
  - The sheet stays open with the error inside it and **Try again**, which is safe: setting a zone a second time changes nothing.
- **After it lands:**
  - The zone chip switches to the destination, so Mohamed sees the plants arrived.
  - The moved plants stay ticked, so the printer prints exactly them; their old tags name the old zone.
  - A toast above the bar says "3 plants moved to Row 3", with **Undo**.
- **Undo** puts each plant back in its own previous zone, taken from the list as it was before the move.
  - It runs one update per previous zone, each guarded to plants still at that site and in the destination zone, in chunks, bounded the same way.
  - The zone chip returns to the one shown before.
  - If part of it fails, the app reads back and says which plants are not back.
- **New zones stay off the Settings list.** A new zone typed in the sheet is not added there. Settings offers it under "Used on plants, not listed yet", as it does for a zone typed on the record form.
- **Today follows at once.** Today's batches and the morning notification follow the new zones, since they read each plant's zone when they are drawn. The tasks themselves hold no zone, so nothing is expanded again.

### The species library

A search box above the chips. It uses the fold above and matches any part of the English, French and Arabic names, the Arabic in Latin letters, the scientific name and the cultivar. The chips' counts follow the search. It clears when you leave.

### Every row

- The Plants list and the tag sheet read the plants in pages of 1,000, with only the species columns they show (id, scientific name, cultivar, common names). They do this under a list type of their own: the plant with those four species fields, kept apart from `PlantWithSpecies`, which promises the whole profile and stays for a plant's page and the exports.
- The newest photo of each plant comes from a paged read of every photo's plant, path and time, newest first, keeping the first per plant. No list of plant ids travels in the address.
- The position sheet's dots and the library's plant counts are read in pages.
- The due marks are paged, as above.
- A move and its Undo send at most 100 ids per write.

## What stays as it is

The record form, a plant's page, Today and its batches, the digest, the expansion, the CSV exports, the map's own controls, and the functions under `api/`.

## The guide and the docs

- **Chapter 7:** the new layout, the zone chips and their counts, the two pickers, the due dots, Choose and Move to zone, Undo, printing the chosen plants' tags, and that a zone renamed by moving its plants goes to the end of the list.
- **Chapter 8:** the library's search.
- **Chapter 10:** "Export and backup": what the file holds and leaves out, Share, and the Last backup line.
- **Chapter 15:** restoring a backup, step by step as above, and the spare-project check.
- **Chapter 16:** three limits go (no backup in the app; no zone or species filter or bulk move; the plant lists' 1,000-row ceiling). One comes in: the backup holds no photo files. Today's 1,000-task read stays listed.
- **The README:** a pointer to restoring.
- **`CLAUDE.md`:** the repo layout gains the restore script and the shared module, and the tests line gains the backup and the list rules.
- **`.gitignore`:** `.env.restore`.
- **`.env.example`:** the two restore names, commented.
- **`docs/DECISIONS.md`**, the Settings phase card and version 0.19.0.

## Acceptance tests (on the phone, after the deploy)

1. **Back up.** Settings → Export and backup → Back up everything shows its progress, then saves a file in Downloads; the card names it with its rows, and "Last backup" reads today. Share opens the share sheet and Drive takes the file.
2. **★ Restore for real,** once: into a spare free project, as in Proof above.
3. **Layout.** On the phone, with Farm and a zone chosen, the first card starts on the first screen. With many zones, the zone row scrolls sideways.
4. **Zones and species.** Farm, then a zone chip: the list and the map show that zone's plants, and each chip's number is what a tap on it shows. A species picked shows only its plants; two cultivars of olive read differently.
5. **Sort.** Each sort orders the list as described. "What is due" puts a late plant first and its card says "Late".
6. **Choose and move.** Choose three plants, open one with its chevron and come back: the ticks are kept. Move to zone, pick another zone: the chip switches to it, the three stay ticked, the toast says 3, and the printer prints those three. Undo puts each back in its own zone.
7. **Searches.** "pecher" finds the peach on Plants and in the library; the library's chips follow.
8. **Nothing else moved.** Today's batches follow the new zones; the CSV exports read as before.

## Way of working

As for Phases 16 to 18: this design approved, then a plan, then the build on a branch with a review at the end; nothing merged or pushed until Mohamed says so.

## Left to the builder

- The exact strings in English and French, and the look of the bar, the sheet and the dots, within the app's look: large tap targets, line icons, no component library.
- The chunk size of the restore's inserts.
- Where the pure rules of the list live (zone chips, species options, sorts, the fold, the address, the ticks). A module beside `src/lib/plantSearch.ts` is the obvious place.
- How Choose's state is kept, within "memory plus session storage, as Today's Choose".

## Cost

No Claude call. A backup reads every table once per tap: a few seconds and a few megabytes on mobile data.
