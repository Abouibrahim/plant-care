# A Full Backup and Finding Plants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One tap saves, and a second shares, a file with every row the app needs, and a tested script puts it back into a new project. The Plants list gains zone chips, a species picker, sorts, the due dots, and Choose → Move to zone with Undo, without pushing the list off a small screen. Both searches fold accents and Arabic marks, and every list read sees past 1,000 rows.

**Architecture:**
- Pure rules for the list live in `src/lib/plantList.ts`: the fold, the filters, the chips, the options, the sorts, the ticks and the tag sheet's address.
- The paged readers and the zone writes go in `src/lib/db.ts`.
- `src/lib/backupFile.ts` holds the backup file's shape, its check and the restore. It imports only types, so both the app and `scripts/restore.mjs` (plain Node 24) load it.
- `src/lib/backup.ts` is the app's reading of every table.
- The screens draw.

**Tech Stack:** TypeScript, React 19, Vite, vitest (node environment, no component tests), Supabase JS; Node 24 for the script.

**Spec:** `docs/superpowers/specs/2026-11-12-backup-and-finding-plants-design.md` (binding). Read it first.

## Global Constraints

- **Branch and commits.** Branch `phase-19-backup-find` cut from `main` at `30f301e` (0.18.0).
  - First commit, on the branch: the design and this plan, as "Design and plan for a full backup and finding plants (Phase 19, not built)".
  - Then one commit for the feature, at the end of Task 9; review fixes, if any, in a commit of their own after Task 10.
  - Do not merge or push; Mohamed approves that.
- **Checks.** `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass before each commit.
- **Nothing new underneath.** No SQL step, no new dependency, no new Claude call, no change under `api/`.
- **Strings** in `en.ts` and `fr.ts`, key for key.
- **Exact values.**
  - **Paging.** Every paged read takes 1,000 rows a page. A backup page read is bounded by `AbortSignal.timeout(30_000)`. A move and its Undo send at most 100 ids per write, each bounded by `AbortSignal.timeout(WRITE_TIMEOUT_MS)` (8 s, from `src/lib/offline.ts`).
  - **The backup file.** `app: "plant-care"`, `format: 1`. Tables in this order, which is also the restore's: `species`, `plants`, `photos`, `tasks`, `questions`, `planting_checks`, `settings`, `weather_days`. Each table's key is `id`, except `settings` (`key`) and `weather_days` (`day`). File names: `plant-care-backup-<YYYY-MM-DD>.json` (download) and `.txt` (share).
  - **The last-backup row.** Settings row `backup:last` = `{ at: string; rows: number }`. The line warns after 30 days, and when no backup was ever taken.
  - **The restore.** `.env.restore` holds `RESTORE_SUPABASE_URL` and `RESTORE_SERVICE_ROLE_KEY`; the env var `RESTORE_ENV_FILE` overrides that file's path, for tests. Inserts go 200 rows a chunk; the write flag is `--write`; the empty-all line is `truncate species, plants, photos, tasks, questions, planting_checks, settings, weather_days;`.
  - **Storage keys.**
    - `plantcare.plantsZone`, in `localStorage`: JSON `{ "backyard"?: string | null, "farm"?: string | null }`, holding zone keys, with `""` meaning No zone.
    - `plantcare.plantsSort`, in `localStorage`: `newest`, `tag`, `zone` or `due`.
    - `plantcare.plantsChoose`, in `sessionStorage`: JSON `{ "site": "farm" | "backyard", "ids": string[] }`.
  - **Layout.** On 360 × 740, with a site and a zone chosen, the first card's top is at most 340 px.
- **Regex and formatting.** Never `\b` in a regex over prose. Never run `prettier --write`; the project has no config.
- **Shell notes.** Write patch scripts as files with the editor tools; on this machine a heredoc halves backslashes. Bash commands over about 8 KB fail.
- **The script's only check.** The four checks never load `scripts/`. Task 4's test that runs the script with Node is its only coverage; keep it.

## Review Focus

1. **Zones written with another case or spacing** on plants ("Row 3", " row 3"). They make one chip, counted together. A move writes the chosen spelling, and Undo's guard matches what the move wrote. Tasks 1 and 2.
2. **A move cut off after one of its chunks landed** (the second chunk times out). The read-back counts the first chunk as moved, and Undo restores only those. Task 2.
3. **A backup taken while the expansion deletes pending tasks** (the count after differs from the one before). No file. Task 3.
4. **A restore run again after it stopped mid-table,** into a project where the app had already written `lang` and one `weather_days` row. It finishes with each row once, and the rows already there are unchanged. Task 4.
5. **Kept choices that no longer fit:** a kept zone with no plants, a sort value from another version, a `plantcare.plantsChoose` for a site not chosen or naming deleted plants. Each falls back quietly. Tasks 1 and 6.

---

## File structure

| File | Responsibility |
|---|---|
| `src/types.ts` | `PlantListSpecies`, `PlantListItem`, `DueMark` |
| `src/lib/plantList.ts` (create) | `foldText`, filters, zone chips, species options, sorts, the tag sheet's address, stored choices, ticks, `speciesMatches` |
| `src/lib/plantSearch.ts` | `matchesQuery` folds query and fields |
| `src/lib/db.ts` | paged `listPlants`, `newestPhotos` (replaces `latestPhotos`), paged `listPlantSpots` and `speciesPlantCounts`, `listDueMarks`, `moveToZone`, `undoMove`; `readWholeTable`, `countRows` for the backup |
| `src/lib/backupFile.ts` (create) | the file's shape, `checkFile`, `checkTarget`, `restoreInto`, the table order; type-only imports |
| `src/lib/backup.ts` (create) | `takeBackup`, `lastBackupLine`, `BackupRefused` |
| `src/lib/share.ts` | `shareFile` beside `shareText` |
| `src/lib/useBackClose.ts` | an optional marker, so Choose and its sheet each own one history entry |
| `scripts/restore.mjs` (create) | the command line |
| `src/screens/PlantsScreen.tsx`, `src/screens/plants/` (create: `ListControls.tsx`, `ChooseBar.tsx`, `MoveSheet.tsx`) | the list, Choose, the sheet |
| `src/screens/map/PlantMap.tsx`, `src/screens/TagsScreen.tsx`, `src/screens/map/PositionSheet.tsx` | the new list type, the due marks, the address |
| `src/screens/SpeciesListScreen.tsx`, `src/screens/SettingsScreen.tsx` | the library's search; the Export and backup card |
| `src/styles.css` | the zone row, the pickers' line, the bar in the tab bar's place (`body.choosing .nav`), the card's due dot, the map's height |
| `tests/plant-list.test.ts`, `tests/plant-moves.test.ts`, `tests/backup.test.ts`, `tests/restore.test.ts` (create); `tests/mockdb.ts` (an `owners` table; foreign keys, opt-in) | tests |

---

### Task 1: The list's pure rules

**Files:** Create `src/lib/plantList.ts`. Modify `src/types.ts`, `src/lib/plantSearch.ts`. Test: create `tests/plant-list.test.ts`.

**Interfaces — produces:**

```ts
// src/types.ts
export type PlantListSpecies = Pick<Species, "id" | "scientific_name" | "cultivar" | "common_names">;
/** A plant as the lists read it: the species' names only, never the whole profile. */
export interface PlantListItem extends Plant { species: PlantListSpecies | null }
/** A pending task as the map's pins and the "What is due" sort read it. */
export type DueMark = Pick<Task, "id" | "plant_id" | "type" | "title" | "due_on" | "window_end">;

// src/lib/plantSearch.ts: the query is folded inside now; callers pass it raw.
export function matchesQuery(plant: PlantListItem, q: string): boolean;

// src/lib/plantList.ts
export function foldText(text: string): string;
export type SiteChoice = "all" | Site;
/** null: all zones; "": no zone; otherwise a zone's key (zoneKey from src/lib/batches.ts). */
export type ZoneChoice = string | null;
export interface PlantFilter { site: SiteChoice; zone: ZoneChoice; speciesId: string | null; q: string }
export function filterPlants(plants: PlantListItem[], f: PlantFilter): PlantListItem[];
export interface ZoneChip { zone: ZoneChoice; label: string; count: number }
export function zoneChips(plants: PlantListItem[], site: Site, listed: string[] | null, f: Pick<PlantFilter, "speciesId" | "q">): ZoneChip[];
export interface SpeciesOption { id: string; label: string; count: number }
export function speciesOptions(plants: PlantListItem[], f: Pick<PlantFilter, "site" | "zone" | "q">): SpeciesOption[];
export type PlantSort = "newest" | "tag" | "zone" | "due";
export function sortPlants(plants: PlantListItem[], sort: PlantSort, ctx: { listed: ZoneLists | null; due: Map<string, PinState> | null }): PlantListItem[];
export function tagsAddress(f: PlantFilter, ids: string[] | null): string;
export function readTagsAddress(params: URLSearchParams): { filter: PlantFilter; ids: string[] | null };
export function readStoredZone(raw: string | null, site: Site): ZoneChoice;
export function writeStoredZone(raw: string | null, site: Site, zone: ZoneChoice): string;
export function readStoredSort(raw: string | null): PlantSort;
export interface Ticks { site: Site; ids: string[] }
export function readTicks(raw: string | null): Ticks | null;
export function tickSummary(ticks: Ticks, shown: PlantListItem[]): { chosen: number; notShown: number; allShownTicked: boolean };
export function speciesMatches(s: PlantListSpecies, q: string): boolean;
```

**Rules:**

- **`foldText`:** lower case. Then NFD, with every `\p{M}` removed (accents, Arabic harakat, the hamza that `أ إ آ` decompose into). Then tatweel `ـ` removed. Then `ة` → `ه` and `ى` → `ي`. Then `أ إ آ` → `ا` explicitly, for an already-composed input.
- **`matchesQuery`** folds the query and each field (tag, zone, the four names, scientific name). An empty query matches.
- **`filterPlants`** checks, in turn:
  - the site;
  - the zone: `null` passes, `""` passes plants whose `zoneKey(p.zone)` is empty, any other value passes plants whose `zoneKey(p.zone)` equals it;
  - the species: `speciesId` against `p.species?.id`;
  - then `matchesQuery`.
- **`zoneChips`** for a site:
  - A zone appears when at least one plant at the site carries it, whatever the species and search. The order is:
    - first, the listed zones in Settings order (one per key);
    - then the zones found on plants that no list holds, A to Z by label;
    - then `{ zone: "" }` "No zone", when some plant at the site has none.
  - In front comes `{ zone: null }` (the screen gives it "All zones").
  - The list is empty when the site has no zoned plant.
  - The label is the listed spelling, else the first spelling met in the input order.
  - `count` is what that chip would show: `filterPlants` with the site, that zone, `f.speciesId` and `f.q`.
  - `listed` null (the read failed): no listed part; every zone A to Z.
- **`speciesOptions`:** the plants passing site, zone and `q`, grouped by `species.id`, skipping plants with no species.
  - The label is `(common_names.en || scientific_name) + (cultivar ? " '" + cultivar + "'" : "")`. Two equal labels each gain ` (` + scientific name + `)`.
  - Sorted by label with `localeCompare`; `count` is the group's size.
- **`sortPlants`** returns a new array:
  - `newest` keeps the input order (the reader's, newest first).
  - `tag` compares with `localeCompare(…, undefined, { numeric: true })`.
  - `zone` compares:
    - the site, with farm before backyard;
    - then the zone's index in `listed?.[site]` by key;
    - then the unlisted zones A to Z;
    - then no zone, last;
    - then the tag.
  - `due` ranks `overdue` 0, `today` 1, `open` 2, anything else or missing 3, then by tag. With `ctx.due` null it sorts as `tag`.
- **`tagsAddress`** writes, as a `URLSearchParams` string:
  - `site` when not "all";
  - `q` when not blank;
  - `zone=<key>` for a zone, or `nozone=1` for `""`;
  - `species=<id>`;
  - `ids=<a,b>` when `ids` is given, and then nothing else.

  **`readTagsAddress`** reads the same:
  - an unknown site reads as "all";
  - `nozone=1` wins over `zone`;
  - an empty `zone` reads as null.
- **Stored choices.**
  - `readStoredZone` returns null for anything but a string key under that site in a JSON object.
  - `writeStoredZone` keeps the other site's entry.
  - `readStoredSort` returns `newest` for anything unknown.
  - `readTicks` returns null unless `site` is a site and `ids` is an array of strings.
- **`tickSummary`:**
  - `chosen` counts every tick;
  - `notShown` counts ticks missing from `shown`;
  - `allShownTicked` is true when `shown` is not empty and every shown id is ticked.

- [ ] **Step 1: Write the failing tests** in `tests/plant-list.test.ts`, with plants built by a local helper `plant(tag, site, zone, species?)`. Cover:
  - `foldText`: "Pêcher" → "pecher"; an Arabic name with harakat and one without fold equal; `"أ"` → `"ا"`; `"ة"` → `"ه"`; `"ى"` → `"ي"`.
  - `matchesQuery`: "pecher" finds a plant whose `common_names.fr` is "Pêcher".
  - `zoneChips`, farm plants zoned "Row 3", " row 3", "Row 1", "Pond", "", with Settings `["Row 1", "Row 3"]`, give labels `["Row 1", "Row 3", "Pond", "No zone"]` after the `null` chip. "Row 3" counts 2. With `speciesId` set, the counts follow the species and the chips stay. With `listed` null, the zones go A to Z.
  - `speciesOptions`: two olive cultivars read `Olive 'Chemlali'` and `Olive 'Chetoui'`. Two species both named "Fig" with no cultivar read `Fig (Ficus carica)` and `Fig (Ficus palmata)`.
  - `sortPlants`:
    - `tag` puts "OL-2" before "OL-10";
    - `zone` follows the listed order, then A to Z, then no zone;
    - `due` with a map of overdue, today and open puts them first, in that order, then the rest by tag;
    - `due` with `ctx.due` null equals `tag`.
  - Address: `tagsAddress({ site: "farm", zone: "", speciesId: "s1", q: "ol" }, null)` → `"site=farm&q=ol&nozone=1&species=s1"`. It round-trips through `readTagsAddress`. `ids` alone gives `"ids=a,b"`.
  - `readStoredZone("not json", "farm")` → null. `readStoredSort("price")` → "newest". `readTicks('{"site":"moon","ids":[]}')` → null.
  - `tickSummary` with 3 ticks and 2 of them shown → `{ chosen: 3, notShown: 1, allShownTicked: … }` per the shown list.
  - `speciesMatches` finds "chemlali" in a cultivar and "زيتون" in an Arabic name with harakat.

- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/plant-list.test.ts`. Expected: FAIL, the module does not exist.
- [ ] **Step 3: Implement** `src/lib/plantList.ts`, add the types to `src/types.ts`, and change `matchesQuery` to fold. Import `zoneKey` from `./batches` and `PinState` from `./map`.
- [ ] **Step 4: Run them to see them pass.** Run `npx vitest run tests/plant-list.test.ts`, then `npm run typecheck`. `matchesQuery`'s callers still compile, since a `PlantWithSpecies` is a `PlantListItem`; Task 2 moves them to the new type.

---

### Task 2: Paged readers and the zone writes

**Files:**
- Modify `src/lib/db.ts`.
- So that typecheck stays green, with no change of behaviour:
  - the plants' type in `src/screens/PlantsScreen.tsx`, which calls `newestPhotos()` in place of `latestPhotos(ids)`;
  - `src/screens/TagsScreen.tsx`, whose name helper takes a `PlantListItem`;
  - the `plants` prop of `src/screens/map/PlantMap.tsx`, now `PlantListItem[]`.
- Test: create `tests/plant-moves.test.ts`, with `vi.mock("../src/lib/supabase")` over `sharedState` as `tests/db.test.ts` does.

**Interfaces:**
- **Consumes** `PlantListItem` and `DueMark` (Task 1).
- **Produces:**

```ts
export async function listPlants(): Promise<PlantListItem[]>;            // pages; created_at desc, id desc; "*, species(id, scientific_name, cultivar, common_names)"
export async function newestPhotos(): Promise<Map<string, LatestPhoto>>; // pages over every photo: "plant_id, storage_path, taken_at"; taken_at desc, id desc; first per plant
export async function listPlantSpots(): Promise<PlantSpot[]>;            // now paged
export async function speciesPlantCounts(): Promise<Map<string, number>>; // now paged
export async function listDueMarks(todayIso: string): Promise<DueMark[]>; // status pending, due_on <= today; due_on asc, id asc; pages
export interface MoveResult { moved: string[]; error: Error | null }
export async function moveToZone(ids: string[], site: Site, zone: string): Promise<MoveResult>;
export async function undoMove(previous: Array<{ id: string; zone: string }>, site: Site, zone: string): Promise<MoveResult>;
```

`latestPhotos(ids)` goes, since its one caller, the Plants screen, takes `newestPhotos()`.

**Rules:**

- **Paging.** Every paged reader loops `range(from, from + 999)` until a page holds fewer than 1,000 rows, with a stable order that ends on `id`.
- **`moveToZone`:**
  - It trims `zone` and de-duplicates the ids.
  - For each chunk of up to 100: `update({ zone }).in("id", chunk).eq("site", site).select("id").abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS))`, collecting the returned ids.
  - At the first failure it stops and reads back `id, site, zone` of all `ids`, in chunks of 100, bounded the same way.
  - `moved` is the rows with `site === site && zone === zone`, and `error` is the failure.
  - If the read-back fails too, `moved` is what the successful chunks returned.
- **`undoMove`:**
  - It groups `previous` by zone. For each group and each chunk of up to 100: `update({ zone: previousZone }).in("id", chunk).eq("site", site).eq("zone", zone).select("id")`, bounded.
  - `moved` lists the plants put back.
  - On failure, the same read-back: a plant is back when its zone equals its previous one.

- [ ] **Step 1: Write the failing tests.** Cover:
  - `listPlants` returns 1,201 plants, newest first, with `species` holding only the four fields (`expect(Object.keys(rows[0].species!).sort()).toEqual(["common_names", "cultivar", "id", "scientific_name"])`).
  - `newestPhotos` over 1,500 photo rows keeps each plant's newest, also for a plant whose only photo lies past row 1,000.
  - `listPlantSpots` and `speciesPlantCounts` see 1,201 plants.
  - `listDueMarks` returns only the six columns, pending and due by today, past 1,000 rows.
  - `moveToZone` of 250 ids makes three update requests (count with `onQuery`), skips a plant of the other site, and returns the 249 moved.
  - A failure injected on the second chunk returns the first chunk's 100 as `moved` and the error.
  - `undoMove` puts each plant back in its own zone ("Row 1" and "Row 2" before) and leaves alone a plant moved elsewhere since.
  - A previous zone comes back with its exact spelling: " row 3" stays " row 3".
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/plant-moves.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the readers and the two writes in `src/lib/db.ts`, and the callers' types above.
- [ ] **Step 4: Run them to see them pass.** Run `npx vitest run tests/plant-moves.test.ts tests/db.test.ts tests/photos.test.ts`, then `npm run typecheck`.

---

### Task 3: Reading every table for a backup

**Files:**
- Create `src/lib/backupFile.ts` (the shape only, here), `src/lib/backup.ts`.
- Modify `src/lib/db.ts` and `tests/mockdb.ts`: add an `owners` table to `MockState`, `makeState` and `resetState`.
- Test: create `tests/backup.test.ts`.

**Interfaces — produces:**

```ts
// src/lib/backupFile.ts. Type-only imports, erasable syntax only; Node imports it as "../src/lib/backupFile.ts".
export const BACKUP_APP = "plant-care";
export const BACKUP_FORMAT = 1;
export type BackupTable = "species" | "plants" | "photos" | "tasks" | "questions" | "planting_checks" | "settings" | "weather_days";
export const BACKUP_TABLES: ReadonlyArray<{ name: BackupTable; key: "id" | "key" | "day" }>; // restore order
export type BackupRow = Record<string, unknown>;
export interface BackupFile {
  app: typeof BACKUP_APP; format: typeof BACKUP_FORMAT; version: string; made_at: string;
  tables: Record<BackupTable, BackupRow[]>; counts: Record<BackupTable, number>;
}
export function backupFileName(day: string, ext: "json" | "txt"): string;

// src/lib/db.ts
export async function countRows(table: BackupTable): Promise<number>; // select("*", { count: "exact", head: true })
export async function readWholeTable(table: BackupTable, key: "id" | "key" | "day", onRows: (n: number) => void): Promise<BackupRow[]>;
// keyset pages: order(key) asc, gt(key, last), limit 1000, each bounded by AbortSignal.timeout(30_000)

// src/lib/backup.ts
export const BACKUP_LAST_KEY = "backup:last";
export interface BackupProgress { table: BackupTable; rows: number }
export class BackupRefused extends Error { constructor(public reason: "notOwner" | "empty" | "changed") }
export async function takeBackup(onProgress: (p: BackupProgress) => void, now?: Date): Promise<{ file: BackupFile; text: string; rows: number }>;
export function lastBackupLine(value: unknown, today: string): { text: string; warn: boolean };
```

**Rules:**

- **`takeBackup`:**
  - It calls `isOwner()`. `false` throws `BackupRefused("notOwner")`; `null` or a thrown error goes on.
  - For each table in `BACKUP_TABLES` order it takes `countRows`, then `readWholeTable`, then `countRows` again. When the rows read differ from the first count, or the second count from the first, it throws `BackupRefused("changed")`.
  - Species and plants both empty throws `BackupRefused("empty")`.
  - The file's `counts` are the first counts. `version` is `APP_VERSION` and `made_at` is `now.toISOString()`. `text` is `JSON.stringify(file)` with no indent. `rows` is the sum.
  - `push_subscriptions` and `owners` are never read.
- **`lastBackupLine`** reads `{ at, rows }`.
  - No valid value: `{ text: <"No backup yet">, warn: true }`.
  - Otherwise the date in the app's locale with the age: "today", "1 day ago", "N days ago". `warn` is true when the age is more than 30 days.

- [ ] **Step 1: Write the failing tests.** Cover:
  - A backup over the mock with 1,200 tasks reads them all; `counts.tasks` is 1,200 and the progress callback saw `tasks`.
  - No `push_subscriptions` or `owners` key in `file.tables`.
  - A row deleted between the two counts (an `onQuery` hook that deletes one task after the first `tasks` page) throws `BackupRefused` with `reason` "changed".
  - An `onQuery` that throws on `photos` rejects with that error.
  - An `owners` table present and empty (`isOwner` false) throws "notOwner"; the table holding a row goes on.
  - Species and plants empty throws "empty".
  - `JSON.parse(text)` equals `file`.
  - `lastBackupLine({ at: "2026-10-03T08:00:00Z", rows: 10 }, "2026-11-13")` warns; `"2026-11-13"` itself does not; `undefined` warns with "No backup yet".
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/backup.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the reads in `db.ts`, the shape in `backupFile.ts`, and `takeBackup` and `lastBackupLine` in `backup.ts`, with strings in `en.ts` and `fr.ts`.
- [ ] **Step 4: Run them to see them pass.** Run `npx vitest run tests/backup.test.ts`.

---

### Task 4: The file check, the restore and the script

**Files:**
- Modify `src/lib/backupFile.ts` and `tests/mockdb.ts`: `MockOptions.foreignKeys?: boolean`. When it is true, insert and upsert return `{ code: "23503" }` for a child row whose parent is missing:
  - `plants.species_id` must be in `species`;
  - `photos`, `tasks` and `questions` `.plant_id` must be in `plants`;
  - `planting_checks.species_id` must be in `species`.
- Create `scripts/restore.mjs`.
- Test: create `tests/restore.test.ts`.

**Interfaces — produces** (in `src/lib/backupFile.ts`):

```ts
export interface FileProblem { table?: BackupTable; message: string }
export function checkFile(raw: unknown): { ok: true; file: BackupFile } | { ok: false; problems: FileProblem[] };
/** The client the restore needs: the service client, or the in-memory one in tests. */
export interface RestoreClient { from(table: string): unknown }
export interface TargetReport { table: BackupTable; inFile: number; inTarget: number; already: number; foreign: number }
export async function checkTarget(db: RestoreClient, file: BackupFile): Promise<{ reports: TargetReport[]; problems: FileProblem[] }>;
export async function restoreInto(db: RestoreClient, file: BackupFile, log: (line: string) => void): Promise<TargetReport[]>;
export const EMPTY_ALL_SQL: string;        // the truncate line of Global Constraints
export const AFTER_RESTORE_STEPS: string[]; // steps 5 to 8 of the design's sequence, in English
```

Inside, the module casts `db.from(...)` to a small structural builder type it declares itself. It imports no supabase type at run time.

**Rules:**

- **`checkFile`:** `app` and `format`, the eight arrays, each count equal to its rows, no repeated key within a table, and every reference resolving inside the file. One `FileProblem` per fault, naming the table.
- **`checkTarget`**, for each table:
  - a read of the file's columns (the union of the keys of that table's rows) with `limit(0)`: an error is a problem, "the target lacks a column";
  - the target's keys, read in pages;
  - `already` is the file's keys that are there; `foreign` is the target's keys that are not in the file.
  - A core table (species, plants, photos, tasks, questions, planting_checks) with `foreign > 0` is a problem.
- **`restoreInto`:**
  - It runs `checkTarget` and throws on any problem.
  - For each table in order, it takes the rows whose key is not in the target and sends them in chunks of 200 with `upsert(chunk, { onConflict: key, ignoreDuplicates: true })`, which never updates.
  - After each table it checks that every file key is now present, by reading the keys back, then logs `"<table>: <written> written, <already> already there"`.
  - A failed chunk throws an `Error` naming the table and the rows written so far in it.
- **`scripts/restore.mjs`** (plain JS, Node 24):
  1. Parse the arguments: `<file> [--write]`. With no file, print the usage and exit 2.
  2. Read and `JSON.parse` the file, `import("../src/lib/backupFile.ts")`, and `checkFile`. Print `File: OK (<n> rows in 8 tables)`, or each problem and exit 1.
  3. `process.loadEnvFile(process.env.RESTORE_ENV_FILE ?? ".env.restore")`. If it is missing, or a name is missing, print `Put RESTORE_SUPABASE_URL and RESTORE_SERVICE_ROLE_KEY in .env.restore` and exit 1.
  4. `const { createClient } = await import("@supabase/supabase-js")`, with `auth: { persistSession: false }`. Print `Target: <host>`.
  5. Run `checkTarget` and print one line per table. On problems, print them and `If this project should be empty, run in its SQL editor: <EMPTY_ALL_SQL>`, then exit 1.
  6. Without `--write`: `Nothing written. Run again with --write to restore.` and exit 0.
  7. With it: `restoreInto`, then the lines of `AFTER_RESTORE_STEPS`, then exit 0. On a throw, print it, and `Run the same command again to finish`, and exit 1.

  It never prints a key's value.

- [ ] **Step 1: Write the failing tests.** Cover:
  - **Round trip:** fill `sharedState` (a species, two plants, photos, tasks, a question, a check, settings rows, two weather days, a push subscription), take the file with `takeBackup` as in Task 3, then `restoreInto` a fresh `makeClient(makeState(), { foreignKeys: true })`. Every table's rows come back `toEqual` the source's; the target holds no push subscription. With foreign keys on, a wrong table order in `restoreInto` fails this test, so no separate test of the order is needed.
  - **Restart:** an `onQuery` that throws on the second `tasks` upsert makes `restoreInto` reject. Run again without the hook: it finishes with every row once.
  - **Rows already there:** a target already holding a `lang` settings row and one `weather_days` row keeps their values; the file's other rows come in.
  - **Refusal:** a target with a plant of its own makes `checkTarget` report a problem and `restoreInto` write nothing.
  - **`checkFile`** refuses `format: 2`, a missing `tasks`, a count off by one, a repeated id, and a task whose `plant_id` is not in the file.
  - **The script under plain Node:**

    ```ts
    spawnSync(process.execPath, ["scripts/restore.mjs", fixture], { env: { ...process.env, RESTORE_ENV_FILE: missingPath }, encoding: "utf8" })
    ```

    It exits with status 1; its output contains "File: OK" and ".env.restore", and not "ERR_MODULE_NOT_FOUND". The fixture is written to `os.tmpdir()` from a valid small file.
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/restore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the check and the restore in `backupFile.ts`, the mock's foreign keys, and `scripts/restore.mjs`. Add `.env.restore` to `.gitignore`, and the two names, commented, to `.env.example`.
- [ ] **Step 4: Run them to see them pass.** Run `npx vitest run tests/restore.test.ts`, then `node scripts/restore.mjs` with no argument, which prints the usage and exits 2.

---

### Task 5: The Plants screen, the map and the tag sheet

**Files:**
- Modify `src/screens/PlantsScreen.tsx`, `src/screens/map/PlantMap.tsx` (props: `plants: PlantListItem[]`, `due: DueMark[]`), `src/screens/TagsScreen.tsx`, `src/screens/map/PositionSheet.tsx` (the type only, if needed), `src/styles.css`, `src/i18n/en.ts`, `src/i18n/fr.ts`.
- Create `src/screens/plants/ListControls.tsx`.

**Interfaces:**
- **Consumes** Task 1 (all of `plantList.ts`) and Task 2 (`listPlants`, `newestPhotos`, `listDueMarks`, `loadZones`).

**What to build** (the spec's "The Plants list", in order):
- **The header:** title, Print tags, and a Choose icon button (`ListChecks`) when a site is chosen; Task 6 wires it.
- **The search box.**
- **One line:** the site chips plus List / Map as two `icon-btn`s with `aria-pressed`.
- **The zone row:** `chips scroll`; the chosen chip goes `scrollIntoView({ inline: "nearest" })` when it changes.
- **The pickers' line:** Species and Sort as `<select>`s, with no visible labels and with `aria-label`. Sort is hidden in Map.
- **The count line,** with a clear button (`aria-label` "Clear the filters").
- **Reads:** `loadZones()` runs beside `listPlants()`; a failure gives `listed` null. `listDueMarks(today)` runs when the sort is `due` or the view is the map; a failure under `due` shows the line "What is due could not be read: sorted by tag."
- **Due dots:** under the `due` sort, each card shows `<span className={"pin-dot-inline pin-" + state} />` and `t.map.legend[state]` for `overdue`, `today` and `open`.
- **Kept choices:** the zone through `plantcare.plantsZone`, the sort through `plantcare.plantsSort`. A kept zone not among the chips falls back to All zones. When the species picked has no option under a newly chosen zone, it resets to All.
- **The map:** it takes the filtered plants. `filtering` is true when any of site, zone, species or search narrows. Raise `.plant-map`'s height allowance by the rows added, so its legend clears the tab bar at 360 × 740.
- **The tag sheet:** Print tags navigates to `/tags?` + `tagsAddress(filter, null)`. TagsScreen reads `readTagsAddress(params)` and filters with `filterPlants`, keeping its own print order.
- **English strings:** "All zones", "No zone", "All species", "Sort: newest first", "Sort: tag", "Sort: zone", "Sort: what is due", "Clear the filters", "What is due could not be read: sorted by tag.". French, key for key.

- [ ] **Step 1: Implement**, then `npm run typecheck`, `npm run lint`, `npm test`. All must pass; Task 1's cast, if any, goes.
- [ ] **Step 2: Check in the browser on mock data.** Use `preview_start` with the `ask-mock` launch config and its newest `supabase-p*.ts` mock. The mock needs about 40 farm plants in six zones, two olive cultivars and some due tasks; copy the mock to a new name after editing it, since the browser caches `node_modules` files.
  - At 360 × 740 with Farm and a zone chosen, `document.querySelector(".card.tappable").getBoundingClientRect().top` is at most 340.
  - The zone row scrolls sideways.
  - Each chip's number equals the cards shown after tapping it.
  - The two cultivars read apart.
  - Each sort orders as the spec says, and `due` shows the dots.
  - In Map, the legend sits above the tab bar.
  - Print tags opens `/tags` with the address, and the sheet shows the same plants.

  Take a screenshot for the record.

---

### Task 6: Choose and Move to zone

**Files:**
- Modify `src/screens/PlantsScreen.tsx`, `src/lib/useBackClose.ts`, `src/styles.css`, `en.ts`, `fr.ts`.
- Create `src/screens/plants/ChooseBar.tsx`, `src/screens/plants/MoveSheet.tsx`.

**Interfaces:**
- **Consumes** `moveToZone` and `undoMove` (Task 2), `readTicks` and `tickSummary` (Task 1).
- **Produces:**

  ```ts
  export function useBackClose(onClose: () => boolean | void, locked: boolean, marker?: string): void;
  ```

  The marker defaults to `"plantcareSheet"`. Each marker owns its entry and its own mounted count: a `Map<string, number>` in place of the shared `mounted`.

**What to build** (the spec's "Choose and Move to zone"):
- **State.** Choose lives in module memory plus `sessionStorage` `plantcare.plantsChoose`, as `keptLeftOut` does on Today. It is restored on mount when its site is the chosen site, dropping ids no longer in the list. It is cleared on Done, on Back with no sheet open (through `useBackClose(…, false, "plantcareChoose")`), and on a site change, which cannot happen while choosing since the chips are disabled.
- **While choosing:**
  - `document.body.classList.add("choosing")`, removed on leaving and on unmount; CSS hides `.nav` and shows the bar in its place.
  - The site chips and the view buttons are disabled.
  - A card's tap toggles its tick (a checkbox with the card's tag as its label). Its chevron link opens `/plants/<id>` without leaving Choose.
  - The hint "Tap the plants to move." shows.
  - The count line reads "3 chosen · 1 not shown · Tick all shown" (or "Untick all").
  - `.screen` gets extra bottom padding for the bar.
- **The bar:** Move to zone (`primary grow`), a printer `icon-btn` (navigates to `/tags?ids=…`, Choose kept), and Done.
- **The sheet,** with `useBackClose(close, busy)`:
  - Title "Move 3 plants to"; under it, the tags of chosen plants not shown.
  - The zone buttons (listed first, then the others), "No zone", and a new-zone field with "Move". A typed zone whose `zoneKey` equals an existing zone takes that zone's spelling.
  - While the write runs, the sheet is locked.
  - On `MoveResult.error`: the moved ones count, and the sheet stays open with the error (`describeError`) and **Try again**.
- **After a move with plants moved:**
  - The zone chip switches to the destination's key.
  - The moved plants stay ticked; the rest of the ticks clear.
  - The list is read again.
  - The toast "3 plants moved to Row 3" shows with Undo, sitting above the bar.
  - When some failed: "2 plants could not be moved: OL-3, OL-4" in the sheet.
- **Undo:** `undoMove(previous, site, zone)`, where `previous` is the moved plants' zones taken from the list before the move. Then the zone chip returns to the one shown before, and the list is read again. Not all back gives the toast "Not back in their zone: OL-3".
- **English strings:** "Choose", "Tap the plants to move.", "{n} chosen", "{n} not shown", "Tick all shown", "Untick all", "Move to zone", "Done", "Move {n} plants to", "No zone", "New zone", "Move", "Try again", "{n} plants moved to {zone}" (1: "1 plant moved to {zone}"), "{n} plants could not be moved: {tags}", "Not back in their zone: {tags}". French, key for key.

- [ ] **Step 1: Implement**, then `npm run typecheck`, `npm run lint`, `npm test`. The existing sheet users of `useBackClose` must behave as before.
- [ ] **Step 2: Check in the browser on the mock.**
  - Choose; tick three; the chevron opens one; Back returns with the three still ticked.
  - Back with no sheet leaves Choose.
  - Move to zone; Back closes only the sheet.
  - Move to another zone: the chip switches, three stay ticked, the toast says 3, and the printer opens a sheet of those three.
  - Undo puts each back in its own zone; the chip returns.
  - The tab bar is hidden while choosing and back after Done.
  - To see the error path, make the mock's plants update fail once (a flag on the mock module), and check that the sheet stays open with Try again.

---

### Task 7: The species library's search

**Files:** Modify `src/screens/SpeciesListScreen.tsx`, `en.ts`, `fr.ts`. The test goes in `tests/plant-list.test.ts`, already covered by `speciesMatches` in Task 1.

- [ ] **Step 1: Implement.**
  - Add a search box above the chips (the Plants one's look, placeholder "Search the species").
  - Filter `all` with `speciesMatches(s, query)` before the three chip lists are built, so their counts follow.
  - Clear it on leaving, as the component's state does.
- [ ] **Step 2: Check.** Run `npm run typecheck` and `npm test`; in the browser, "pecher" finds the peach and the counts follow.

---

### Task 8: Settings: Export and backup

**Files:**
- Modify `src/screens/SettingsScreen.tsx` (ExportCard becomes BackupCard, rendered above `ZonesCard`), `src/lib/share.ts`, `en.ts`, `fr.ts`.
- Test: extend `tests/share.test.ts`.

**Interfaces:**
- **Consumes** `takeBackup`, `lastBackupLine`, `BACKUP_LAST_KEY`, `BackupRefused` (Task 3), `backupFileName` (Task 3), `downloadText` (`src/lib/csv.ts`), `getSetting` and `setSetting`.
- **Produces:**

  ```ts
  // src/lib/share.ts
  export interface FileShareTarget { share?: (data: { files: File[] }) => Promise<void>; canShare?: (data: { files: File[] }) => boolean }
  export function canShareFiles(nav?: FileShareTarget): boolean; // a probe with a tiny text File
  export async function shareFile(name: string, text: string, nav?: FileShareTarget): Promise<"shared" | "cancelled">; // throws when sharing fails
  ```

**What to build:**
- **The card:** titled "Export and backup", with the two CSV buttons as now and **Back up everything** under them.
- **While a backup runs:** the button shows a spinner with "Reading {table}… {rows}" (table names from a small `t` map) and is disabled.
- **On success:**
  1. `downloadText(backupFileName(today, "json"), text, "application/json")`.
  2. The note reads "Saved {name}: {rows} rows. It is in Downloads: share it to Drive or send it to yourself, so a copy lives off the phone."
  3. `setSetting(BACKUP_LAST_KEY, { at, rows })`; a failure is ignored.
  4. The Last backup line is read again.
  5. When `canShareFiles()`, a **Share** button sits beside the note and calls `shareFile(backupFileName(today, "txt"), text)` within its own tap. The text is kept in component state until leaving Settings.
- **Refusals:** "notOwner" → the owner banner's sentence, `t.app.notOwner`; "empty" → "Nothing to back up."; "changed" → "The data changed while it was read. Try again."; any other error → "The backup failed: " + `describeError(err)`.
- **The Last backup line:** `lastBackupLine(await getSetting(BACKUP_LAST_KEY), today)`, read on mount, in the warning colour when `warn`.

- [ ] **Step 1: Write the failing tests** for `shareFile` and `canShareFiles`:
  - a target whose `canShare` accepts files: `canShareFiles` is true and `shareFile` resolves "shared";
  - one whose `canShare` returns false, or that has none: `canShareFiles` is false;
  - a share that rejects with `AbortError` resolves "cancelled";
  - any other rejection throws.
- [ ] **Step 2: Run them to see them fail.** Run `npx vitest run tests/share.test.ts`.
- [ ] **Step 3: Implement** the helpers and the card.
- [ ] **Step 4: Run** `npm run typecheck`, `npm run lint` and `npm test`. In the browser, on the mock:
  - Back up everything shows the progress, then a download of `plant-care-backup-<date>.json`, the note and the Share button (stub `navigator.share` and `navigator.canShare` with `Object.defineProperty`, as Phase 13's checks did).
  - The Last backup line reads today.
  - With the mock's `owners` table empty, the backup refuses with the owner sentence.

---

### Task 9: Docs, the release and the commit

**Files:** `docs/USER-GUIDE.md`, `docs/DECISIONS.md`, `CLAUDE.md`, `README.md`, `PHASE19.md` (create), `src/i18n/en.ts` and `fr.ts` (the phase card), `src/version.ts`, `package.json`, `package-lock.json` (both version fields).

- [ ] **Step 1: The guide.**
  - **Chapter 7:**
    - the new layout and the zone chips with their counts;
    - the Species and Sort pickers, and the due dots;
    - Choose and Move to zone with Undo, and the chosen plants' tags;
    - that a zone renamed by moving goes to the end of the Settings list.
  - **Chapter 8:** the library's search.
  - **Chapter 10:** "Export and backup":
    - what the file holds and leaves out;
    - Share as a `.txt`, and why;
    - the Last backup line;
    - when to back up: after a session of captures, diagnoses or profile edits, and at least monthly.
  - **Chapter 15:** "Restoring a backup", the eight steps of the spec with the check before `--write`, the truncate line for a project that should be empty, and the spare-project test.
  - **Chapter 16:** remove the three limits the spec names; add "The backup holds no photo files"; keep Today's 1,000-task read.
  - The header becomes "For version 0.19.0".
- [ ] **Step 2: The other docs.**
  - **`docs/DECISIONS.md`:** a new entry at the top, "2026-11-13 — Phase 19: a full backup and finding plants (0.19.0)". It covers the calls of the spec that deviate from or extend `docs/SPEC.md`:
    - JSON rather than CSV for the backup, and photos left out;
    - the restore by script with `.env.restore`;
    - insert-or-skip, never update;
    - the `.txt` share;
    - Choose's bar in the tab bar's place;
    - moves in chunks, with the read-back;
    - the due marks paged apart from Today's read.

    It also records what was checked in the browser.
  - **`CLAUDE.md`:**
    - the phases line becomes "Phases 1 to 19 are built (0.19.0)";
    - `PHASE19.md` is the latest milestone;
    - the repo layout gains `scripts/restore.mjs`, `src/lib/backupFile.ts`, `src/lib/backup.ts` and `src/lib/plantList.ts`;
    - the tests line gains the list rules, the plant moves, the backup and the restore.
  - **`README.md`:** a line pointing to chapter 15 for restoring.
  - **`PHASE19.md`:**
    - the plan, in five bullets;
    - Setup ★: Reload, and the spare-project restore test;
    - Build: the tasks, ticked;
    - Acceptance tests: the spec's eight;
    - Usage check: "No new call".
- [ ] **Step 3: The phase card and the version.**
  - `phaseTitle: "Phase 19"`. Add to `phaseBody`: ", and now a backup of everything in one file, zones and species to find plants, and moving plants to a zone in one go."
  - French to match.
  - `0.19.0` in `src/version.ts`, `package.json`, and both `package-lock.json` fields.
- [ ] **Step 4: The checks.** Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. All pass.
- [ ] **Step 5: Commit** on `phase-19-backup-find`. Stage the files named in Tasks 1 to 9, and not `docs/superpowers` (already committed).

```bash
git commit -m "Phase 19: a full backup and finding plants (0.19.0)"
```

End the message with the attribution line the session gives.

---

### Task 10: The whole-branch review

- [ ] **Step 1: Review.** Review the branch against the spec, with reviewers each taking a lens: the backup and the restore; the list rules and the reads; Choose and the move. Have each finding checked by a skeptic who tries to reproduce it.
- [ ] **Step 2: Fix.** Fix each confirmed finding with its test first. Run the four checks, then commit "Review fixes for Phase 19" on the branch.
- [ ] **Step 3: Report to Mohamed.** Tell him:
  - what was built and checked, and what was checked in the browser only;
  - the ★ steps: Reload, and the spare-project restore;
  - that nothing is merged or pushed.
