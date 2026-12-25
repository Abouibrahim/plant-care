// Typed access to the four tables, the journal view and the photos bucket. Screens import from here only.
import { PHOTOS_BUCKET, supabase } from "./supabase";
import { addDays, toLocalDate } from "./dates";
import { forgetCachedPhotos, readCachedPhoto, storeCachedPhoto, thumbPath } from "./photoCache";
import { DERJA_KEY, readCorrections, readSpeciesWords, readWords, speciesWordsKey, withCorrection, withoutCorrection, WORDS_KEY } from "./derja";
import { problemResult, topCause } from "./diagnosis";
import { tagIdRange } from "./map";
import type { BackupRow, BackupTable } from "./backupFile";
import { WRITE_TIMEOUT_MS } from "./offline";
import { parseDailyRecord, parseDailyStart } from "./record";
import { parseLedger } from "./usage";
import { sprayHoursFrom, weatherSettings, type SprayTreatment } from "./weather";
import { ageKey, ageRowFrom, AGE_KEY_PREFIX } from "./plantAge";
import { blobToBase64 } from "./image";
import { sprayShelf } from "./sprayMix";
import { waterSettings } from "./waterBlend";
import { t, type Lang } from "../i18n";
import type { AgeRow, AppWord, ImagePayload, Correction, DerjaKind, SpeciesWords } from "../types";
import {
  DAILY_RECORD_KEY,
  DAILY_STARTED_KEY,
  DIAGNOSIS_RULE_PREFIX,
  LANG_SETTING_KEY,
  MANUAL_RULE_PREFIX,
  SITES,
  usageKey,
  VERDICTS,
  type CheckSummary,
  type DailyRecord,
  type DailyStart,
  type DueMark,
  type JournalEntry,
  type LatestPhoto,
  type Photo,
  type PhotoInsert,
  type Plant,
  type PlantInsert,
  type PlantListItem,
  type PlantingCheckRow,
  type PlantWithSpecies,
  type Question,
  SPRAY_HOURS_KEY,
  SPRAY_SHELF_KEY,
  WATER_KEY,
  type Site,
  type SprayShelf,
  type WaterSettings,
  type WateringRow,
  type Species,
  type SpeciesProfile,
  type SprayHours,
  type Task,
  type TaskStatus,
  type TaskType,
  type TaskWithPlant,
  type UsageLedger,
  type Verdict,
  type WeatherDay,
  type WeatherSettings,
  type ZoneLists,
} from "../types";

interface Result<T> {
  data: T | null;
  error: { message: string } | null;
}

function must<T>(r: Result<T>): T {
  if (r.error) throw new Error(r.error.message);
  if (r.data === null || r.data === undefined) throw new Error(t.errors.noData);
  return r.data;
}

function optional<T>(r: Result<T>): T | null {
  if (r.error) throw new Error(r.error.message);
  return r.data ?? null;
}

const PAGE = 1000;

/** Reads a table a page of 1,000 at a time until a page comes back short; the caller's order must end on a unique column. */
async function readPages<T>(page: (from: number, to: number) => PromiseLike<Result<unknown>>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = must(await page(from, from + PAGE - 1)) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

// ---- plants -----------------------------------------------------------------

/**
 * Every plant with the names of its species (not the profile), newest first. PostgREST answers at most
 * 1,000 rows a request, so the read pages; the order ends on `id` so a page boundary never repeats or drops a row.
 */
export async function listPlants(): Promise<PlantListItem[]> {
  return readPages<PlantListItem>((from, to) =>
    supabase
      .from("plants")
      .select("*, species(id, scientific_name, cultivar, common_names)")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
}

export async function getPlant(id: string): Promise<PlantWithSpecies | null> {
  const r = await supabase.from("plants").select("*, species(*)").eq("id", id).maybeSingle();
  return optional(r) as PlantWithSpecies | null;
}

/** A plant's planting date alone, null when it has none or the plant is gone: what a recovered age estimate is checked against (0.23.1). */
export async function getPlantedOn(id: string, signal?: AbortSignal): Promise<string | null> {
  let q = supabase.from("plants").select("planted_on").eq("id", id);
  if (signal) q = q.abortSignal(signal);
  const r = await q.maybeSingle();
  return (optional(r) as Pick<Plant, "planted_on"> | null)?.planted_on ?? null;
}

/** A fresh row id made in the browser, so a write retried after a lost reply finds its own row. */
export function newId(): string {
  return crypto.randomUUID();
}

/**
 * Inserts a plant. With an `id` made by the caller the write is an upsert on it, so a Save tapped
 * again after a reply that never arrived updates the row it already wrote instead of adding a second plant.
 */
export async function insertPlant(input: PlantInsert, id?: string): Promise<Plant> {
  const r = id
    ? await supabase.from("plants").upsert({ id, ...input }, { onConflict: "id" }).select("*").single()
    : await supabase.from("plants").insert(input).select("*").single();
  return must(r) as Plant;
}

export async function updatePlant(id: string, patch: Partial<PlantInsert>): Promise<Plant> {
  const r = await supabase.from("plants").update(patch).eq("id", id).select("*").single();
  return must(r) as Plant;
}

/** A plant on a map: enough to draw it as a dot and name it. */
export type PlantSpot = Pick<Plant, "id" | "tag" | "site" | "lat" | "lng">;

/** Every plant's position, for the dots the position sheet places a tree against (no species profiles). */
export async function listPlantSpots(): Promise<PlantSpot[]> {
  return readPages<PlantSpot>((from, to) => supabase.from("plants").select("id, tag, site, lat, lng").order("id", { ascending: true }).range(from, to));
}

// ---- moving plants between zones --------------------------------------------

const MOVE_CHUNK = 100;

export interface MoveResult {
  /** The ids that now hold the wanted zone (for an undo: that are back in their own). */
  moved: string[];
  /** The failure that may have left plants out of `moved`: a write cut off, or for an undo the read of the plants its guard passed over. */
  error: Error | null;
  /**
   * The table could not be read after the failure, so `moved` holds only what the writes themselves answered:
   * a plant left out of it may hold the zone all the same, since a write cut off may have landed.
   */
  unread: boolean;
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += MOVE_CHUNK) out.push(items.slice(i, i + MOVE_CHUNK));
  return out;
}

function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

interface ZoneRow {
  id: string;
  site: string;
  zone: string;
}

/** Each id's site and zone as the table holds them now, or the read's own error when it fails. */
async function readZones(ids: string[]): Promise<ZoneRow[] | Error> {
  try {
    const rows: ZoneRow[] = [];
    for (const chunk of chunks(ids)) {
      const r = await supabase.from("plants").select("id, site, zone").in("id", chunk).abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
      rows.push(...(must(r) as ZoneRow[]));
    }
    return rows;
  } catch (err) {
    return asError(err);
  }
}

/**
 * Puts plants of one site in a zone, 100 ids to a write; a plant of the other site is left alone. At the first
 * failure it stops and reads the plants back, so a chunk that landed before the cut still counts as moved.
 */
export async function moveToZone(ids: string[], site: Site, zone: string): Promise<MoveResult> {
  const wanted = zone.trim();
  const all = [...new Set(ids)];
  const moved: string[] = [];
  try {
    for (const chunk of chunks(all)) {
      const r = await supabase.from("plants").update({ zone: wanted }).in("id", chunk).eq("site", site).select("id").abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
      moved.push(...(must(r) as Array<{ id: string }>).map((row) => row.id));
    }
    return { moved, error: null, unread: false };
  } catch (err) {
    const rows = await readZones(all);
    if (rows instanceof Error) return { moved, error: asError(err), unread: true };
    return { moved: rows.filter((row) => row.site === site && row.zone === wanted).map((row) => row.id), error: asError(err), unread: false };
  }
}

/**
 * Undo of a move: each plant goes back to the zone it had, but only while it still holds the zone the move wrote,
 * so a plant moved elsewhere since stays where it is. A zone comes back with its exact spelling. `zone` is the one
 * the move was given: the guard trims it as moveToZone trimmed it before writing.
 *
 * Safe to run again after a failure: a plant the guard passes over is read, and one already back at the site (an
 * earlier Undo that landed and lost its reply) counts as back. When that read fails, its error is returned and
 * those plants stay out of `moved`, as after a failed write.
 */
export async function undoMove(previous: Array<{ id: string; zone: string }>, site: Site, zone: string): Promise<MoveResult> {
  const written = zone.trim();
  const before = new Map(previous.map((p) => [p.id, p.zone]));
  const isBack = (row: ZoneRow) => row.site === site && row.zone === before.get(row.id);
  const groups = new Map<string, string[]>();
  for (const [id, zoneBefore] of before) {
    const list = groups.get(zoneBefore);
    if (list) list.push(id);
    else groups.set(zoneBefore, [id]);
  }
  const moved: string[] = [];
  try {
    for (const [zoneBefore, groupIds] of groups) {
      for (const chunk of chunks(groupIds)) {
        const r = await supabase
          .from("plants")
          .update({ zone: zoneBefore })
          .in("id", chunk)
          .eq("site", site)
          .eq("zone", written)
          .select("id")
          .abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
        moved.push(...(must(r) as Array<{ id: string }>).map((row) => row.id));
      }
    }
  } catch (err) {
    const rows = await readZones([...before.keys()]);
    if (rows instanceof Error) return { moved, error: asError(err), unread: true };
    return { moved: rows.filter(isBack).map((row) => row.id), error: asError(err), unread: false };
  }
  const matched = new Set(moved);
  const passedOver = [...before.keys()].filter((id) => !matched.has(id));
  if (passedOver.length === 0) return { moved, error: null, unread: false };
  const rows = await readZones(passedOver);
  if (rows instanceof Error) return { moved, error: rows, unread: true };
  return { moved: [...moved, ...rows.filter(isBack).map((row) => row.id)], error: null, unread: false };
}

/**
 * The plants a tag's code points to: those whose id starts with the code's 8 hex digits, found as a
 * range on the uuid column. Usually one; none when the plant was deleted.
 */
export async function findPlantsByTagCode(code: string): Promise<Array<Pick<Plant, "id" | "tag" | "site">>> {
  const { from, to } = tagIdRange(code);
  const r = await supabase.from("plants").select("id, tag, site").gte("id", from).lte("id", to);
  return must(r) as Array<Pick<Plant, "id" | "tag" | "site">>;
}

/**
 * Removes a plant: the row first (its photos, tasks and questions cascade), then its photos kept on
 * the phone, then its files in the photos bucket, which live under `<plant id>/` (thumbnails
 * included). A failure in Storage after the row is gone leaves orphaned files and nothing else, so
 * it is not reported. The species profile stays.
 */
export async function deletePlant(id: string): Promise<void> {
  const { error } = await supabase.from("plants").delete().eq("id", id);
  if (error) throw new Error(error.message);
  notifyTasksChanged();
  await forgetCachedPhotos(id);
  try {
    const bucket = supabase.storage.from(PHOTOS_BUCKET);
    const { data } = await bucket.list(id, { limit: 1000 });
    const paths = (data ?? []).map((o) => `${id}/${o.name}`);
    if (paths.length > 0) await bucket.remove(paths);
  } catch {
    // Orphaned files only; the plant is gone.
  }
}

/**
 * The distinct zones on a site's plants, the zone of the plant changed last first, for the record form's
 * suggestions and Settings' "Used on plants, not listed yet". Every plant of the site is read, the zone column
 * alone, in pages: a move stamps each plant it touches, so the 100 plants changed last can all hold one zone.
 * A zone written several ways (case apart) keeps the spelling of the plant changed last.
 */
export async function siteZones(site: Site): Promise<string[]> {
  const rows = await readPages<{ zone: string }>((from, to) =>
    supabase.from("plants").select("zone").eq("site", site).order("updated_at", { ascending: false }).order("id", { ascending: false }).range(from, to),
  );
  const seen = new Set<string>();
  const zones: string[] = [];
  for (const { zone } of rows) {
    const z = zone.trim();
    if (z && !seen.has(z.toLowerCase())) {
      seen.add(z.toLowerCase());
      zones.push(z);
    }
  }
  return zones;
}

// ---- photos -----------------------------------------------------------------

export function photoPath(plantId: string, takenAt: Date = new Date()): string {
  return `${plantId}/${takenAt.getTime()}.jpg`;
}

/**
 * Uploads a photo. `upsert` is for a retry of a path this save already chose: an upload whose reply
 * was lost may have stored the object, and Storage refuses the path again otherwise (409).
 */
export async function uploadPhoto(storagePath: string, blob: Blob, upsert = false): Promise<void> {
  const { error } = await supabase.storage.from(PHOTOS_BUCKET).upload(storagePath, blob, { contentType: "image/jpeg", upsert, cacheControl: "3600" });
  if (error) throw new Error(error.message);
  // The phone has the bytes already: keep them, so the plant's screen does not download its own photo.
  void storeCachedPhoto(storagePath, blob);
}

/**
 * Uploads a photo's thumbnail beside it, at `thumbPath(storagePath)`, under the original's upsert
 * rule. A failure is not reported: the original is what matters, and a tile falls back to it when
 * the thumbnail is missing.
 */
export async function uploadThumbnail(storagePath: string, thumb: Blob, upsert = false): Promise<void> {
  const path = thumbPath(storagePath);
  try {
    const { error } = await supabase.storage.from(PHOTOS_BUCKET).upload(path, thumb, { contentType: "image/jpeg", upsert, cacheControl: "3600" });
    if (!error) void storeCachedPhoto(path, thumb);
  } catch {
    // Not reported; see above.
  }
}

/** Inserts a photo row; with an `id` made by the caller, an upsert on it, so a retry cannot add a second row. */
export async function insertPhoto(input: PhotoInsert, id?: string): Promise<Photo> {
  const r = id
    ? await supabase.from("photos").upsert({ id, ...input }, { onConflict: "id" }).select("*").single()
    : await supabase.from("photos").insert(input).select("*").single();
  return must(r) as Photo;
}

export async function listPhotos(plantId: string): Promise<Photo[]> {
  const r = await supabase.from("photos").select("*").eq("plant_id", plantId).order("taken_at", { ascending: false });
  return must(r) as Photo[];
}

/** One photo row by its id: the row /api/diagnose wrote once Claude answered (Phase 14), or null when there is none yet. */
export async function getPhoto(id: string, signal?: AbortSignal): Promise<Photo | null> {
  let q = supabase.from("photos").select("*").eq("id", id);
  if (signal) q = q.abortSignal(signal);
  const r = await q.maybeSingle();
  return optional(r) as Photo | null;
}

/**
 * Removes an object the app uploaded ahead of a Claude call that then declined or failed (Phase
 * 14), with its thumbnail. Best effort: a failure leaves an orphaned file and nothing else.
 */
export async function removePhotoObject(storagePath: string): Promise<void> {
  try {
    await supabase.storage.from(PHOTOS_BUCKET).remove([storagePath, thumbPath(storagePath)]);
  } catch {
    // Orphaned files only; no row points at them.
  }
}

/**
 * The newest photo of each plant, keyed by plant id: the three columns a tile needs, not the rows'
 * `ai_result` (an identification or a diagnosis each), which would grow the read with every photo
 * taken. It pages over every photo, newest first, and keeps the first of each plant.
 */
export async function newestPhotos(): Promise<Map<string, LatestPhoto>> {
  const map = new Map<string, LatestPhoto>();
  const rows = await readPages<LatestPhoto>((from, to) =>
    supabase
      .from("photos")
      .select("plant_id, storage_path, taken_at")
      .order("taken_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  for (const photo of rows) {
    if (!map.has(photo.plant_id)) map.set(photo.plant_id, photo);
  }
  return map;
}

const SIGNED_TTL_S = 3600;
const urlCache = new Map<string, { url: string; expires: number }>();

interface SignWaiter {
  resolve: (url: string) => void;
  reject: (err: Error) => void;
}

/** The paths asked for in the current tick, signed together once it ends. */
let signQueue: Map<string, SignWaiter[]> | null = null;

/**
 * A signed URL for a private photo, cached for most of its lifetime. The paths asked for in the same
 * tick are signed in one request, so a screen of sixty tiles costs one round trip to Storage, not
 * sixty. A path Storage does not hold rejects on its own; the rest of its batch resolve.
 */
export function photoUrl(storagePath: string): Promise<string> {
  const hit = urlCache.get(storagePath);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.url);
  return new Promise<string>((resolve, reject) => {
    if (!signQueue) {
      signQueue = new Map();
      queueMicrotask(() => void signQueued());
    }
    const waiters = signQueue.get(storagePath);
    if (waiters) waiters.push({ resolve, reject });
    else signQueue.set(storagePath, [{ resolve, reject }]);
  });
}

async function signQueued(): Promise<void> {
  const batch = signQueue;
  signQueue = null;
  if (!batch) return;
  const paths = [...batch.keys()];
  const now = Date.now();
  let signed: Array<{ path: string | null; signedUrl: string | null; error: string | null }>;
  try {
    const { data, error } = await supabase.storage.from(PHOTOS_BUCKET).createSignedUrls(paths, SIGNED_TTL_S);
    if (error || !data) throw new Error(error?.message ?? "Could not sign the photo URLs");
    signed = data;
  } catch (err) {
    const failure = err instanceof Error ? err : new Error(String(err));
    for (const waiters of batch.values()) for (const w of waiters) w.reject(failure);
    return;
  }
  paths.forEach((path, i) => {
    // Storage answers in the order asked; an item names its path unless it failed.
    const item = signed.find((s) => s.path === path) ?? signed[i];
    const waiters = batch.get(path) ?? [];
    if (item?.signedUrl) {
      urlCache.set(path, { url: item.signedUrl, expires: now + (SIGNED_TTL_S - 600) * 1000 });
      for (const w of waiters) w.resolve(item.signedUrl);
    } else {
      const failure = new Error(item?.error ?? `Could not sign ${path}`);
      for (const w of waiters) w.reject(failure);
    }
  });
}

export type PhotoSize = "thumb" | "full";

/** What `PhotoImg` shows: an object URL of the bytes kept on the phone, or the signed URL for the browser to load itself. */
export interface PhotoSource {
  url: string;
  /** True for an object URL, which the caller revokes when done with it. */
  objectUrl: boolean;
}

interface PhotoRequest {
  /** The paths to try in order: the thumbnail then the original for a tile, the original alone for the full photo. */
  candidates: string[];
  resolve: (source: PhotoSource) => void;
  reject: (err: Error) => void;
}

/** The photos asked for in the current tick, looked up together once it ends. */
let photoQueue: PhotoRequest[] | null = null;

/**
 * A photo to show: the copy kept on the phone when there is one (a tile takes the thumbnail's, else
 * the original's), otherwise downloaded through a signed URL and kept for the next time. The
 * requests made in the same tick (a screen's tiles mounting together) are handled as one: their
 * cache lookups run side by side, then the misses are signed in one request through `photoUrl`. A
 * tile whose photo predates thumbnails (no `.thumb.jpg` beside it) falls back to the original.
 */
export function loadPhoto(storagePath: string, size: PhotoSize): Promise<PhotoSource> {
  const candidates = size === "thumb" ? [thumbPath(storagePath), storagePath] : [storagePath];
  return new Promise<PhotoSource>((resolve, reject) => {
    if (!photoQueue) {
      photoQueue = [];
      queueMicrotask(() => void loadQueuedPhotos());
    }
    photoQueue.push({ candidates, resolve, reject });
  });
}

async function loadQueuedPhotos(): Promise<void> {
  const queue = photoQueue;
  photoQueue = null;
  if (!queue) return;
  const cached = await Promise.all(
    queue.map(async (req) => {
      for (const path of req.candidates) {
        const blob = await readCachedPhoto(path);
        if (blob) return blob;
      }
      return null;
    }),
  );
  // The misses start their downloads in this same tick, so `photoUrl` signs them together.
  queue.forEach((req, i) => {
    const blob = cached[i];
    if (blob) req.resolve({ url: URL.createObjectURL(blob), objectUrl: true });
    else void downloadPhoto(req);
  });
}

/** Signs, downloads and keeps the first candidate Storage holds; when the download itself fails, the `<img>` gets the signed URL. */
async function downloadPhoto(req: PhotoRequest): Promise<void> {
  let failure: Error | null = null;
  for (const path of req.candidates) {
    let url: string;
    try {
      url = await photoUrl(path);
    } catch (err) {
      // Not stored (a thumbnail that was never made) or not signed: the next candidate, if any.
      failure = err instanceof Error ? err : new Error(String(err));
      continue;
    }
    try {
      const res = await fetch(url);
      if (!res.ok) {
        failure = new Error(`${res.status} for ${path}`);
        continue;
      }
      const blob = await res.blob();
      void storeCachedPhoto(path, blob);
      req.resolve({ url: URL.createObjectURL(blob), objectUrl: true });
    } catch {
      // A dropped connection or a blocked cross-origin read: the browser may still load the URL itself.
      req.resolve({ url, objectUrl: false });
    }
    return;
  }
  req.reject(failure ?? new Error("No photo"));
}

// ---- species ----------------------------------------------------------------

export async function listSpecies(): Promise<Species[]> {
  const r = await supabase.from("species").select("*").order("scientific_name", { ascending: true });
  return must(r) as Species[];
}

export async function getSpecies(id: string): Promise<Species | null> {
  const r = await supabase.from("species").select("*").eq("id", id).maybeSingle();
  return optional(r) as Species | null;
}

/** Row count per species id, for the library cards. */
export async function speciesPlantCounts(): Promise<Map<string, number>> {
  const rows = await readPages<{ species_id: string }>((from, to) => supabase.from("plants").select("species_id").order("id", { ascending: true }).range(from, to));
  const counts = new Map<string, number>();
  for (const { species_id } of rows) {
    counts.set(species_id, (counts.get(species_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Removes a species row that no plant uses (an abandoned capture, a mis-tap on Confirm).
 * Returns false when a plant references it; the foreign key is the final guard.
 */
export async function deleteSpeciesIfUnused(id: string): Promise<boolean> {
  const { count, error } = await supabase.from("plants").select("id", { count: "exact", head: true }).eq("species_id", id);
  if (error) throw new Error(error.message);
  if ((count ?? 0) > 0) return false;
  const { error: delErr } = await supabase.from("species").delete().eq("id", id);
  if (delErr) {
    if (delErr.code === "23503") return false;
    throw new Error(delErr.message);
  }
  // Its derja word list goes with it (Phase 17). Best effort: a failure leaves an orphan row.
  await deleteSetting(speciesWordsKey(id)).catch(() => undefined);
  return true;
}

export async function confirmSpecies(id: string): Promise<Species> {
  const r = await supabase.from("species").update({ confirmed: true }).eq("id", id).select("*").single();
  return must(r) as Species;
}

/**
 * Saves one top-level profile field and records it in user_edits so a regeneration keeps it.
 * Nested edits (water.summary, …) pass the whole parent object as the value.
 */
export async function updateSpeciesField<K extends keyof SpeciesProfile>(
  species: Species,
  key: K,
  value: SpeciesProfile[K],
): Promise<Species> {
  const user_edits = { ...species.user_edits, [key]: value };
  const r = await supabase.from("species").update({ [key]: value, user_edits }).eq("id", species.id).select("*").single();
  return must(r) as Species;
}

// ---- tasks ------------------------------------------------------------------
// Rows are written by the expansion (api/_tasks.ts); the app reads them and closes them. The two
// exceptions are the diagnosis section below, which writes the treatment log and the re-photograph
// task, and the manual log after it, where the grower records care done by hand or a one-off reminder.

/** Fired on window whenever a task is acted on here or an expansion changed the table; the nav badge listens. */
export const TASKS_CHANGED = "plantcare:tasks-changed";

export function notifyTasksChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(TASKS_CHANGED));
}

/**
 * Pending tasks late or due on a day (YYYY-MM-DD): the Today tab badge, the same count as today's
 * round (`dueNow`). A window counts on its opening day and once it has ended; while it is open in
 * between it is left out.
 */
export async function countDueTasks(untilIso: string): Promise<number> {
  const { count, error } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .lte("due_on", untilIso)
    .or(`window_end.is.null,window_end.lt.${untilIso},due_on.eq.${untilIso}`);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

const TASK_WITH_PLANT = "*, plant:plants(id, tag, site, zone, quantity)";

/** Today's rows also bring each plant's species names, which the task cards mark the plant's name with (Phase 18). */
const DUE_TASK_WITH_PLANT = "*, plant:plants(id, tag, site, zone, quantity, species:species(id, common_names))";

/** Pending tasks due on or before a day (YYYY-MM-DD), earliest first, each with its plant. */
export async function listDueTasks(untilIso: string): Promise<TaskWithPlant[]> {
  const r = await supabase
    .from("tasks")
    .select(DUE_TASK_WITH_PLANT)
    .eq("status", "pending")
    .lte("due_on", untilIso)
    .order("due_on", { ascending: true })
    .order("created_at", { ascending: true });
  return must(r) as unknown as TaskWithPlant[];
}

/** The six columns the map's pins and the "What is due" sort need of each pending task due on or before a day. */
export async function listDueMarks(todayIso: string): Promise<DueMark[]> {
  return readPages<DueMark>((from, to) =>
    supabase
      .from("tasks")
      .select("id, plant_id, type, title, due_on, window_end")
      .eq("status", "pending")
      .lte("due_on", todayIso)
      .order("due_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
}

/** A plant's next pending tasks, earliest first. */
export async function listPlantTasks(plantId: string, limit = 12): Promise<Task[]> {
  const r = await supabase
    .from("tasks")
    .select("*")
    .eq("plant_id", plantId)
    .eq("status", "pending")
    .order("due_on", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(limit);
  return must(r) as Task[];
}

/** Photos and acted tasks of a plant in one stream, newest first (the `journal` view). */
export async function listJournal(plantId: string): Promise<JournalEntry[]> {
  const r = await supabase.from("journal").select("*").eq("plant_id", plantId).order("at", { ascending: false });
  return must(r) as JournalEntry[];
}

/**
 * How a task write is made (Phase 14): `actedAt` is the moment of the tap when an action kept on the
 * phone is sent later (now otherwise), and `signal` bounds the request, so a write that hangs on a
 * weak signal fails in time for Today to keep the action on the phone instead.
 */
export interface WriteOptions {
  actedAt?: string;
  signal?: AbortSignal;
}

/**
 * Closes a pending task. Only a pending row changes, so a second tap or a task already acted on
 * from another screen is a no-op; returns false in that case.
 */
async function closeTask(id: string, status: "done" | "skipped" | "snoozed", note: string, opts: WriteOptions = {}): Promise<boolean> {
  let q = supabase
    .from("tasks")
    .update({ status, acted_at: opts.actedAt ?? new Date().toISOString(), note })
    .eq("id", id)
    .eq("status", "pending")
    .select("id");
  if (opts.signal) q = q.abortSignal(opts.signal);
  const r = await q;
  const changed = (must(r) as Array<{ id: string }>).length > 0;
  if (changed) notifyTasksChanged();
  return changed;
}

/** Tasks marked done since a moment (ISO timestamp): the "N of M done" of today's round on Today. */
export async function countDoneSince(sinceIso: string): Promise<number> {
  const { count, error } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("status", "done")
    .gte("acted_at", sinceIso);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/**
 * Undo of Done or Skip from the Today toast: the row goes back to pending as the expansion wrote it.
 * Snoozed rows are not reopened (the snooze already wrote the moved row). Returns false when the row
 * was not done or skipped any more.
 */
export async function reopenTask(id: string): Promise<boolean> {
  const r = await supabase
    .from("tasks")
    .update({ status: "pending", acted_at: null, note: "" })
    .eq("id", id)
    .in("status", ["done", "skipped"])
    .select("id");
  const changed = (must(r) as Array<{ id: string }>).length > 0;
  if (changed) notifyTasksChanged();
  return changed;
}

/** An optional note ("12 kg", "cut back to three leaders") goes to `note`, which the journal shows in place of the title. */
export function completeTask(id: string, note = "", opts: WriteOptions = {}): Promise<boolean> {
  return closeTask(id, "done", note.trim(), opts);
}

/**
 * Closes a set of tasks in one update. Only the rows still pending change; the ids that did are
 * returned, so a task closed meanwhile from another screen (or by the morning rain skip) is simply
 * left out, as a single Done leaves it out. Without a reason the rows keep their note: a pending
 * reminder the grower wrote keeps its words when Done-all closes it.
 */
async function closeTasks(ids: string[], status: "done" | "skipped", reason: string | undefined, opts: WriteOptions): Promise<string[]> {
  if (ids.length === 0) return [];
  const patch = { status, acted_at: opts.actedAt ?? new Date().toISOString(), ...(reason === undefined ? {} : { note: reason }) };
  let q = supabase.from("tasks").update(patch).in("id", ids).eq("status", "pending").select("id");
  if (opts.signal) q = q.abortSignal(opts.signal);
  const r = await q;
  const changed = (must(r) as Array<{ id: string }>).map((row) => row.id);
  if (changed.length > 0) notifyTasksChanged();
  return changed;
}

/**
 * Done for a set: Today's "Done: all N waterings" and a batch's Done. A window batch's "Done with a
 * note" writes the note on every row; without one (or with only spaces) the rows keep theirs.
 */
export function completeTasks(ids: string[], note = "", opts: WriteOptions = {}): Promise<string[]> {
  const text = note.trim();
  return closeTasks(ids, "done", text === "" ? undefined : text, opts);
}

/** Skip for a zone batch: the same reason on each row, which the journal shows in place of the title. */
export function skipTasks(ids: string[], reason: string, opts: WriteOptions = {}): Promise<string[]> {
  return closeTasks(ids, "skipped", reason.trim(), opts);
}

/** The status, note and time of a set of tasks: what an action kept on the phone meets when it is sent (Phase 14). */
export async function readTaskStates(ids: string[], signal?: AbortSignal): Promise<Array<{ id: string; status: TaskStatus; note: string; acted_at: string | null }>> {
  if (ids.length === 0) return [];
  let q = supabase.from("tasks").select("id, status, note, acted_at").in("id", ids);
  if (signal) q = q.abortSignal(signal);
  return must(await q) as Array<{ id: string; status: TaskStatus; note: string; acted_at: string | null }>;
}

/**
 * Closes as the grower asked the rows the server had closed meanwhile as skipped (the rain skip, an
 * ended window, a superseded or missed watering), when the tap kept on the phone came first: the
 * tree was watered, whatever the machine wrote later. Only rows still skipped change; the ids that did
 * are returned.
 */
export async function overrideServerClose(ids: string[], patch: { status: "done" | "skipped"; note: string; acted_at: string }, signal?: AbortSignal): Promise<string[]> {
  if (ids.length === 0) return [];
  let q = supabase.from("tasks").update(patch).in("id", ids).eq("status", "skipped").select("id");
  if (signal) q = q.abortSignal(signal);
  const changed = (must(await q) as Array<{ id: string }>).map((row) => row.id);
  if (changed.length > 0) notifyTasksChanged();
  return changed;
}

/**
 * Undo of a set closed from Today (Done-all, a batch's Done or Skip): the rows go back to pending.
 * Only rows still in the status the set was given change, so a row reopened and acted on again
 * meanwhile keeps its new state, and Undo of a Skip never reopens a row that was done; the ids that
 * changed are returned. A Skip's reason goes with the skip, and so does the note of a batch's "Done
 * with a note" (`clearNote`); a plain set Done wrote no note, so its Undo leaves the note alone.
 */
export async function reopenTasks(ids: string[], status: "done" | "skipped", clearNote = status === "skipped"): Promise<string[]> {
  if (ids.length === 0) return [];
  const patch = { status: "pending", acted_at: null, ...(clearNote ? { note: "" } : {}) };
  const r = await supabase.from("tasks").update(patch).in("id", ids).eq("status", status).select("id");
  const changed = (must(r) as Array<{ id: string }>).map((row) => row.id);
  if (changed.length > 0) notifyTasksChanged();
  return changed;
}

/** The reason goes to `note`, which the journal shows in place of the title. */
export function skipTask(id: string, reason: string, opts: WriteOptions = {}): Promise<boolean> {
  return closeTask(id, "skipped", reason.trim(), opts);
}

/** Days a snooze steps forward past days already taken by acted tasks of the same rule. */
const SNOOZE_SLOT_TRIES = 7;

/**
 * Snooze: a new pending row carries the same rule to `days` after the task's own day (after today
 * when the task is overdue, so "1 day" means tomorrow), then the current row closes as `snoozed`.
 * The closed row keeps its line in the journal and its slot for the expansion's de-duplication
 * (same plant, rule_key and due_on), so the task is not recreated the next morning. When a pending
 * task of the same rule already falls on the new day, that one stands in; a day taken by an acted
 * row is stepped past, so a snooze always leaves a pending reminder. A window task's `window_end`
 * moves out to the new day when the snooze passes it, so the copy is not closed as ended before it
 * shows. For a periodic watering the pending waterings between the two days close as `snoozed` too:
 * the grower asked for nothing until the new day. Returns the new due date.
 */
export async function snoozeTask(task: Task, days: number, todayIso: string, signal?: AbortSignal): Promise<string> {
  const from = task.due_on > todayIso ? task.due_on : todayIso;
  let due_on = addDays(from, Math.max(1, days));
  let inserted = false;
  for (let tries = 0; ; tries++) {
    const window_end = task.window_end !== null && task.window_end < due_on ? due_on : task.window_end;
    // Each write carries the caller's bound (Today's 8 s, Phase 14), so a hung snooze ends with its message.
    let ins = supabase.from("tasks").insert({
      plant_id: task.plant_id,
      type: task.type,
      rule_key: task.rule_key,
      due_on,
      window_end,
      title: task.title,
      instruction: task.instruction,
    });
    if (signal) ins = ins.abortSignal(signal);
    const { error } = await ins;
    if (!error) {
      inserted = true;
      break;
    }
    if (error.code !== "23505") throw new Error(error.message);
    let sel = supabase.from("tasks").select("status").eq("plant_id", task.plant_id).eq("rule_key", task.rule_key).eq("due_on", due_on);
    if (signal) sel = sel.abortSignal(signal);
    const taken = await sel.maybeSingle();
    if (taken.error) throw new Error(taken.error.message);
    if ((taken.data as { status?: TaskStatus } | null)?.status === "pending") break;
    if (tries >= SNOOZE_SLOT_TRIES) throw new Error(t.today.snoozeNoDay);
    due_on = addDays(due_on, 1);
  }
  // The task may have been acted on since the screen loaded (Done on another screen, the expansion
  // closing it as superseded): then the copy just written is taken back and the tap fails plainly.
  if (!(await closeTask(task.id, "snoozed", "", { signal }))) {
    if (inserted) {
      let del = supabase.from("tasks").delete().eq("plant_id", task.plant_id).eq("rule_key", task.rule_key).eq("due_on", due_on).eq("status", "pending");
      if (signal) del = del.abortSignal(signal);
      await del;
    }
    throw new Error(t.today.alreadyActed);
  }

  if (task.type === "water" && task.window_end === null) {
    let cov = supabase
      .from("tasks")
      .update({ status: "snoozed", acted_at: new Date().toISOString(), note: t.today.snoozeCovered(formatIso(due_on)) })
      .eq("plant_id", task.plant_id)
      .eq("rule_key", task.rule_key)
      .eq("status", "pending")
      .gt("due_on", from)
      .lt("due_on", due_on)
      .select("id");
    if (signal) cov = cov.abortSignal(signal);
    const covered = await cov;
    if (covered.error) throw new Error(covered.error.message);
    if ((covered.data ?? []).length > 0) notifyTasksChanged();
  }
  return due_on;
}

/** YYYY-MM-DD as the phone shows dates, for a note; the raw value when it cannot be read. */
function formatIso(iso: string): string {
  return toLocalDate(iso)?.toLocaleDateString() ?? iso;
}

// ---- diagnosis rows -----------------------------------------------------------
// The rows a diagnosis writes from the app (the carve-out recorded in docs/DECISIONS.md): the
// re-photograph reminder as a pending `scout` row keyed `diagnosis:<photo_id>`, and each treatment
// as a done `protect` row keyed `diagnosis:<photo_id>:treated`. The expansion leaves both alone.

export function diagnosisRuleKey(photoId: string): string {
  return `${DIAGNOSIS_RULE_PREFIX}${photoId}`;
}

export function treatedRuleKey(photoId: string): string {
  return `${diagnosisRuleKey(photoId)}:treated`;
}

/** Every task a diagnosis wrote for a plant, whatever its status, newest first. */
export async function listDiagnosisTasks(plantId: string): Promise<Task[]> {
  const r = await supabase
    .from("tasks")
    .select("*")
    .eq("plant_id", plantId)
    .like("rule_key", `${DIAGNOSIS_RULE_PREFIX}%`)
    .order("created_at", { ascending: false });
  return must(r) as Task[];
}

/**
 * Logs a treatment: a `protect` row already done, dated today, whose note the journal shows in
 * place of the title. Returns null when this diagnosis already has a treatment logged today
 * (the unique plant, rule and day), so a second tap changes nothing.
 */
export async function insertTreatedTask(input: {
  plant_id: string;
  photo_id: string;
  title: string;
  note: string;
  todayIso: string;
}): Promise<Task | null> {
  const r = await supabase
    .from("tasks")
    .insert({
      plant_id: input.plant_id,
      type: "protect",
      rule_key: treatedRuleKey(input.photo_id),
      due_on: input.todayIso,
      window_end: null,
      title: input.title,
      instruction: "",
      status: "done",
      acted_at: new Date().toISOString(),
      note: input.note,
    })
    .select("*")
    .single();
  if (r.error) {
    if (r.error.code === "23505") return null;
    throw new Error(r.error.message);
  }
  return r.data as Task;
}

/**
 * The re-photograph reminder: a pending `scout` row on the day the diagnosis named. It shows on
 * Today, on the plant's Calendar tab and in the digest like any task. Returns null when a task of
 * this diagnosis already falls on that day.
 */
export async function insertRephotoTask(input: {
  plant_id: string;
  photo_id: string;
  due_on: string;
  title: string;
  instruction: string;
}): Promise<Task | null> {
  const r = await supabase
    .from("tasks")
    .insert({
      plant_id: input.plant_id,
      type: "scout",
      rule_key: diagnosisRuleKey(input.photo_id),
      due_on: input.due_on,
      window_end: null,
      title: input.title,
      instruction: input.instruction,
    })
    .select("*")
    .single();
  if (r.error) {
    if (r.error.code === "23505") return null;
    throw new Error(r.error.message);
  }
  notifyTasksChanged();
  return r.data as Task;
}

// ---- manual log -----------------------------------------------------------------
// Care done by hand, or a one-off reminder, written from the Plant screen (the review of 2026-10-30,
// 6.1): a task row keyed `manual:<uuid>`, so the journal lists it, Ask reads it as the last time that
// kind of task was done, and the expansion leaves it alone like the diagnosis rows above.

export function manualRuleKey(): string {
  return `${MANUAL_RULE_PREFIX}${newId()}`;
}

export interface ManualTaskInput {
  plant_id: string;
  type: TaskType;
  title: string;
  note: string;
  /** The phone's date, YYYY-MM-DD: the day a done entry is logged on. */
  todayIso: string;
  /**
   * Set for "remind me instead": the row is written pending on this day and shows on Today, on the
   * Calendar tab and in the digest like any task. Omitted or null, the row is written done today.
   */
  remind_on?: string | null;
}

/**
 * Writes the row: done today with `acted_at` now, or pending on `remind_on`. The key is fresh, so the
 * unique (plant, rule_key, due_on) constraint never refuses it; `window_end` is null and the
 * instruction empty, since there is no species rule behind it.
 */
export async function insertManualTask(input: ManualTaskInput): Promise<Task> {
  const reminder = typeof input.remind_on === "string" && input.remind_on !== "";
  const r = await supabase
    .from("tasks")
    .insert({
      plant_id: input.plant_id,
      type: input.type,
      rule_key: manualRuleKey(),
      due_on: reminder ? input.remind_on : input.todayIso,
      window_end: null,
      title: input.title.trim(),
      instruction: "",
      status: reminder ? "pending" : "done",
      acted_at: reminder ? null : new Date().toISOString(),
      note: input.note.trim(),
    })
    .select("*")
    .single();
  const row = must(r) as Task;
  notifyTasksChanged();
  return row;
}

// ---- questions --------------------------------------------------------------
// One row per exchange of an Ask Claude conversation (Phase 6), written once Claude answered.
// Until the SQL that creates the table has been run, reads and writes fail with
// QuestionsUnavailable: the panel still answers and says the answers are not kept.

export class QuestionsUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuestionsUnavailable";
  }
}

function questionsError(error: { code?: string; message: string }): Error {
  return missingTable(error, "questions") ? new QuestionsUnavailable(error.message) : new Error(error.message);
}

/** Every question asked about a plant, newest first. */
export async function listQuestions(plantId: string): Promise<Question[]> {
  const r = await supabase.from("questions").select("*").eq("plant_id", plantId).order("asked_at", { ascending: false });
  if (r.error) throw questionsError(r.error);
  return (r.data ?? []) as Question[];
}

/** One conversation, oldest first. */
export async function listThread(threadId: string): Promise<Question[]> {
  const r = await supabase.from("questions").select("*").eq("thread_id", threadId).order("asked_at", { ascending: true });
  if (r.error) throw questionsError(r.error);
  return (r.data ?? []) as Question[];
}

/**
 * Saves one exchange under the id the app made for it. A retry after a save whose answer was lost
 * on the way back finds the row already there (unique id) and counts as saved.
 */
export async function insertQuestion(row: Question): Promise<void> {
  const { error } = await supabase.from("questions").insert(row);
  if (error && error.code !== "23505") throw questionsError(error);
}

/** One exchange by its id: the row /api/ask wrote once Claude answered (Phase 14), or null when there is none yet. */
export async function getQuestion(id: string, signal?: AbortSignal): Promise<Question | null> {
  let q = supabase.from("questions").select("*").eq("id", id);
  if (signal) q = q.abortSignal(signal);
  const r = await q.maybeSingle();
  if (r.error) throw questionsError(r.error);
  return (r.data as Question | null) ?? null;
}

// ---- planting checks ----------------------------------------------------------
// One row per "Check before planting" (Phase 7), written once Claude answered, under an id and a
// time made on the phone. Until the SQL that creates the table has been run, reads and writes fail
// with ChecksUnavailable: the check screen still shows the verdict and says it is not kept.

export class ChecksUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChecksUnavailable";
  }
}

function checksError(error: { code?: string; message: string }): Error {
  return missingTable(error, "planting_checks") ? new ChecksUnavailable(error.message) : new Error(error.message);
}

/** The checks of one species, newest first. */
export async function listChecks(speciesId: string): Promise<PlantingCheckRow[]> {
  const r = await supabase.from("planting_checks").select("*").eq("species_id", speciesId).order("checked_at", { ascending: false });
  if (r.error) throw checksError(r.error);
  return (r.data ?? []) as PlantingCheckRow[];
}

export async function getCheck(id: string, signal?: AbortSignal): Promise<PlantingCheckRow | null> {
  let q = supabase.from("planting_checks").select("*").eq("id", id);
  if (signal) q = q.abortSignal(signal);
  const r = await q.maybeSingle();
  if (r.error) throw checksError(r.error);
  return (r.data as PlantingCheckRow | null) ?? null;
}

/**
 * The newest check of each species, keyed by species id, for the library's verdict pills. Only the
 * verdict is read out of each result: the table only grows, and the pills need nothing else.
 */
export async function latestChecks(): Promise<Map<string, CheckSummary>> {
  const latest = new Map<string, CheckSummary>();
  for (let from = 0; ; from += PAGE) {
    const r = await supabase
      .from("planting_checks")
      .select("id, species_id, checked_at, verdict:result->>verdict")
      .order("checked_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (r.error) throw checksError(r.error);
    const page = (r.data ?? []) as Array<Omit<CheckSummary, "verdict"> & { verdict: string | null }>;
    for (const row of page) {
      if (latest.has(row.species_id) || !VERDICTS.includes(row.verdict as Verdict)) continue;
      latest.set(row.species_id, { ...row, verdict: row.verdict as Verdict });
    }
    if (page.length < PAGE) return latest;
  }
}

/**
 * Saves one check under the id the app made for it. A retry after a save whose reply was lost on
 * the way back finds the row already there (unique id) and counts as saved.
 */
export async function insertCheck(row: PlantingCheckRow): Promise<void> {
  const { error } = await supabase.from("planting_checks").insert(row);
  if (error && error.code !== "23505") throw checksError(error);
}

// ---- weather ------------------------------------------------------------------
// The weather_days rows (Phase 8), written by the functions from Open-Meteo and read here for
// Today's card, and the weather setting in the settings table. Until the SQL that creates the table
// has been run, reads fail with WeatherUnavailable and the card stays hidden.

export class WeatherUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WeatherUnavailable";
  }
}

/** The stored days from `from` to `to` (YYYY-MM-DD), by date. */
export async function listWeather(from: string, to: string): Promise<WeatherDay[]> {
  const r = await supabase.from("weather_days").select("*").gte("day", from).lte("day", to).order("day", { ascending: true });
  if (r.error) throw missingTable(r.error, "weather_days") ? new WeatherUnavailable(r.error.message) : new Error(r.error.message);
  return (r.data ?? []) as WeatherDay[];
}

/**
 * Each plant's latest diagnosis made since `sinceIso` (an ISO timestamp), with the plant's tag: the
 * weather card's spray line shows when one of them asks for a spray. An older diagnosis of the same
 * plant is left out, since the latest one says where it stands now.
 */
export async function listRecentTreatments(sinceIso: string): Promise<SprayTreatment[]> {
  const r = await supabase
    .from("photos")
    .select("plant_id, ai_result, plant:plants(tag)")
    .eq("kind", "problem")
    .gte("taken_at", sinceIso)
    .order("taken_at", { ascending: false });
  const rows = must(r) as unknown as Array<{ plant_id: string; ai_result: unknown; plant: { tag: string } | null }>;
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    if (seen.has(row.plant_id)) return [];
    seen.add(row.plant_id);
    const result = problemResult(row.ai_result);
    if (!result || !row.plant) return [];
    return [{ tag: row.plant.tag, text: result.organic_treatment, spray: result.spray ?? null, kind: topCause(result)?.kind ?? null }];
  });
}

export const WEATHER_KEY = "weather";

/** The graded spray hours the last fetch wrote (0.20.0); null when the row is missing or malformed. */
export async function loadSprayHours(): Promise<SprayHours | null> {
  return sprayHoursFrom(await getSetting<unknown>(SPRAY_HOURS_KEY));
}

export async function loadWeatherSettings(): Promise<WeatherSettings> {
  return weatherSettings(await getSetting<unknown>(WEATHER_KEY));
}

export async function saveWeatherSettings(next: WeatherSettings): Promise<WeatherSettings> {
  const clean = weatherSettings(next);
  await setSetting(WEATHER_KEY, clean);
  return clean;
}

// ---- the calculators (Phase 22) ------------------------------------------------
// Two settings rows the app reads and writes itself under the owner-only policies: the grower's
// products and sprayer sizes, and the water numbers. Both are cleaned on the way in and out.

/** The grower's products and sprayer sizes; an empty shelf without the row. */
export async function loadSprayShelf(signal?: AbortSignal): Promise<SprayShelf> {
  return sprayShelf(await getSetting<unknown>(SPRAY_SHELF_KEY, signal));
}

export async function saveSprayShelf(next: SprayShelf, signal?: AbortSignal): Promise<SprayShelf> {
  const clean = sprayShelf(next);
  await setSetting(SPRAY_SHELF_KEY, clean, signal);
  return clean;
}

/** The water numbers; the starting values without the row. */
export async function loadWaterSettings(signal?: AbortSignal): Promise<WaterSettings> {
  return waterSettings(await getSetting<unknown>(WATER_KEY, signal));
}

export async function saveWaterSettings(next: WaterSettings, signal?: AbortSignal): Promise<WaterSettings> {
  const clean = waterSettings(next);
  await setSetting(WATER_KEY, clean, signal);
  return clean;
}

/** Pending waterings due on or before a day (YYYY-MM-DD), earliest first, each plant with its species' salt tolerance. */
export async function listWeekWaterings(untilIso: string, signal?: AbortSignal): Promise<WateringRow[]> {
  let q = supabase
    .from("tasks")
    .select("id, title, due_on, plant_id, plant:plants(id, tag, site, zone, quantity, species:species(id, salinity_tolerance))")
    .eq("status", "pending")
    .eq("type", "water")
    .lte("due_on", untilIso)
    .order("due_on", { ascending: true })
    .order("created_at", { ascending: true });
  if (signal) q = q.abortSignal(signal);
  return must(await q) as unknown as WateringRow[];
}

// ---- owner --------------------------------------------------------------------
// The owners table (Phase 10): the one account every policy accepts. The app asks it once per
// sign-in to say when the tables are closed to this account, since empty lists would otherwise
// read as an empty garden.

/**
 * Whether the signed-in account is listed in `owners`: true, false, or null when there is nothing
 * to say, because the table does not exist yet (before the Phase 10 SQL, when the policies still
 * trust any signed-in account) or the read failed. An account can read its own row only.
 */
export async function isOwner(): Promise<boolean | null> {
  const r = await supabase.from("owners").select("user_id").limit(1).maybeSingle();
  if (r.error) return null;
  return r.data !== null;
}

// ---- export -----------------------------------------------------------------
// The CSV exports (Settings) read whole tables. PostgREST answers at most 1,000 rows per request,
// so the readers page through with range(); a single year of waterings passes that mark.

/** Every plant with its species, oldest first, for the plants CSV. */
export async function listAllPlants(): Promise<PlantWithSpecies[]> {
  const out: PlantWithSpecies[] = [];
  for (let from = 0; ; from += PAGE) {
    const r = await supabase
      .from("plants")
      .select("*, species(*)")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    const page = must(r) as unknown as PlantWithSpecies[];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

/** Every task of every status, earliest due first, each with its plant's tag, site and zone, for the tasks CSV. */
export async function listAllTasks(): Promise<TaskWithPlant[]> {
  const out: TaskWithPlant[] = [];
  for (let from = 0; ; from += PAGE) {
    const r = await supabase
      .from("tasks")
      .select(TASK_WITH_PLANT)
      .order("due_on", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    const page = must(r) as unknown as TaskWithPlant[];
    out.push(...page);
    if (page.length < PAGE) return out;
  }
}

// ---- backup -----------------------------------------------------------------
// The backup reads every row of eight tables (Phase 19), by key, so that a page never repeats or drops a row.

const BACKUP_PAGE_TIMEOUT_MS = 30_000;

/**
 * The account the requests go out under now, or null when there is no session: supabase-js then sends
 * each request under the public key, which the policies answer with no rows and no error. The backup
 * asks this around its reads, so that such an answer is never taken for an empty table.
 */
export async function sessionUserId(): Promise<string | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.user.id ?? null;
}

/**
 * The rows a table holds now. A GET that asks for the count and at most one row of the key column alone:
 * a HEAD answer has no body, so a refused or failed count would lose PostgREST's reason. A count that
 * comes back missing is a failure, never 0.
 */
export async function countRows(table: BackupTable, key: "id" | "key" | "day"): Promise<number> {
  const r = await supabase.from(table).select(key, { count: "exact" }).limit(1).abortSignal(AbortSignal.timeout(BACKUP_PAGE_TIMEOUT_MS));
  if (r.error) throw new Error(r.error.message);
  if (typeof r.count !== "number") throw new Error(t.errors.noData);
  return r.count;
}

/** Every row of a table, 1,000 at a time in key order, each page bounded to 30 s; `onRows` hears the running total. */
export async function readWholeTable(table: BackupTable, key: "id" | "key" | "day", onRows: (n: number) => void): Promise<BackupRow[]> {
  const out: BackupRow[] = [];
  for (;;) {
    let q = supabase.from(table).select("*").order(key, { ascending: true });
    const last = out[out.length - 1];
    if (last) q = q.gt(key, last[key] as string);
    const rows = must(await q.limit(PAGE).abortSignal(AbortSignal.timeout(BACKUP_PAGE_TIMEOUT_MS))) as BackupRow[];
    out.push(...rows);
    onRows(out.length);
    if (rows.length < PAGE) return out;
  }
}
// ---- settings ---------------------------------------------------------------
// Key/value rows of the `settings` table (Phase 5); the zone lists per site live under "zones".
// Until the SQL that creates the table has been run, reads and writes fail with SettingsUnavailable,
// which the Settings screen turns into the instruction to run it and the record form ignores.

export class SettingsUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsUnavailable";
  }
}

/** PostgREST answers PGRST205 when a table is not in its schema cache; Postgres says 42P01. */
function missingTable(error: { code?: string; message: string }, table: string): boolean {
  if (error.code === "PGRST205" || error.code === "42P01") return true;
  return error.message.includes(table) && /could not find|does not exist/i.test(error.message);
}

function settingsError(error: { code?: string; message: string }): Error {
  return missingTable(error, "settings") ? new SettingsUnavailable(error.message) : new Error(error.message);
}

export async function getSetting<T>(key: string, signal?: AbortSignal): Promise<T | null> {
  let q = supabase.from("settings").select("value").eq("key", key);
  if (signal) q = q.abortSignal(signal);
  const r = await q.maybeSingle();
  if (r.error) throw settingsError(r.error);
  return r.data ? (r.data.value as T) : null;
}

export async function setSetting<T>(key: string, value: T, signal?: AbortSignal): Promise<void> {
  let q = supabase.from("settings").upsert({ key, value }, { onConflict: "key" });
  if (signal) q = q.abortSignal(signal);
  const { error } = await q;
  if (error) throw settingsError(error);
}

/** A correction's read and write together give up after this long, like a task write (Phase 16). */
export const DERJA_WRITE_MS = 8000;

/** The grower's own derja words, newest first; [] when the row is missing or holds something else. */
export async function loadCorrections(signal?: AbortSignal): Promise<Correction[]> {
  return readCorrections(await getSetting<unknown>(DERJA_KEY, signal));
}

/**
 * Sets the term's word ("" for "no word"). The row is read again just before it is written, so a
 * correction saved from another card since this one opened is kept; returns the list as stored.
 */
export async function saveCorrection(term: string, word: string, at: string = new Date().toISOString(), kind?: DerjaKind): Promise<Correction[]> {
  const signal = AbortSignal.timeout(DERJA_WRITE_MS);
  // The kind of the line it is saved from goes with it, so the task cards know what the term is.
  const next = withCorrection(await loadCorrections(signal), term, word, at, kind);
  await setSetting(DERJA_KEY, next, signal);
  return next;
}

/** Drops the term's correction, so Claude's own word shows again; returns the list as stored. */
export async function removeCorrection(term: string): Promise<Correction[]> {
  const signal = AbortSignal.timeout(DERJA_WRITE_MS);
  const next = withoutCorrection(await loadCorrections(signal), term);
  await setSetting(DERJA_KEY, next, signal);
  return next;
}

/** The derja rows a screen draws from (Phase 17). */
export interface DerjaData {
  corrections: Correction[];
  /** Claude's first word for each term, app-wide. */
  words: AppWord[];
  /** The species' fetched list; null when it has none, or when no species was asked. */
  species: SpeciesWords | null;
}

/**
 * One read of the derja rows a screen needs: the grower's corrections, the app-wide words and,
 * with a species, its fetched list. Missing or unexpected rows read as nothing.
 */
export async function loadDerja(speciesId: string | null, signal?: AbortSignal): Promise<DerjaData> {
  const speciesKey = speciesId ? speciesWordsKey(speciesId) : null;
  let q = supabase
    .from("settings")
    .select("key, value")
    .in("key", [DERJA_KEY, WORDS_KEY, ...(speciesKey ? [speciesKey] : [])]);
  if (signal) q = q.abortSignal(signal);
  const r = await q;
  if (r.error) throw settingsError(r.error);
  const rows = (r.data ?? []) as Array<{ key: string; value: unknown }>;
  const value = (key: string | null) => (key ? rows.find((row) => row.key === key)?.value : undefined);
  return { corrections: readCorrections(value(DERJA_KEY)), words: readWords(value(WORDS_KEY)), species: readSpeciesWords(value(speciesKey)) };
}

/** A species' fetched derja word list; null when it has none. */
export async function getSpeciesWords(speciesId: string, signal?: AbortSignal): Promise<SpeciesWords | null> {
  return readSpeciesWords(await getSetting<unknown>(speciesWordsKey(speciesId), signal));
}

/** Writes a species' list as the app received it, so a list the server could not store is not lost. */
export async function saveSpeciesWords(speciesId: string, words: SpeciesWords, signal?: AbortSignal): Promise<void> {
  await setSetting(speciesWordsKey(speciesId), words, signal);
}

export async function deleteSetting(key: string): Promise<void> {
  const { error } = await supabase.from("settings").delete().eq("key", key);
  if (error) throw settingsError(error);
}

export const ZONES_KEY = "zones";

export function emptyZones(): ZoneLists {
  return { backyard: [], farm: [] };
}

/** Trimmed, no blanks, no duplicates (case-insensitive), first spelling kept. */
export function cleanZones(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const zone = raw.trim();
    const key = zone.toLowerCase();
    if (zone && !seen.has(key)) {
      seen.add(key);
      out.push(zone);
    }
  }
  return out;
}

/** The zone lists per site; a site missing from the row has none. */
export async function loadZones(): Promise<ZoneLists> {
  const raw = await getSetting<Partial<Record<Site, unknown>>>(ZONES_KEY);
  const zones = emptyZones();
  for (const site of SITES) {
    const list = raw?.[site];
    if (Array.isArray(list)) zones[site] = cleanZones(list.filter((z): z is string => typeof z === "string"));
  }
  return zones;
}

/** Writes the whole row; returns the lists as stored. */
export async function saveZones(zones: ZoneLists): Promise<ZoneLists> {
  const clean: ZoneLists = { backyard: cleanZones(zones.backyard), farm: cleanZones(zones.farm) };
  await setSetting(ZONES_KEY, clean);
  return clean;
}

// ---- the morning run's record, the usage ledger, the server's language (Phase 14) ----------------
// Three more rows of the settings table. The functions write the first two (api/_record.ts,
// api/_usage.ts); the app reads them for Today's re-read and the Settings cards. The third is the
// language chosen in Settings, written here so the 06:00 run composes its notifications in it.

/** The last real morning run's record, or null when there is none; SettingsUnavailable without the settings table, since nothing can be known then. */
export async function loadDailyRecord(): Promise<DailyRecord | null> {
  return parseDailyRecord(await getSetting<unknown>(DAILY_RECORD_KEY));
}

/** The last real morning run's start marker, or null when there is none; SettingsUnavailable without the settings table. */
export async function loadDailyStart(): Promise<DailyStart | null> {
  return parseDailyStart(await getSetting<unknown>(DAILY_STARTED_KEY));
}

/** A month's ledger ("2026-11"), or null when no call was recorded that month. */
export async function loadUsage(month: string): Promise<UsageLedger | null> {
  const raw = await getSetting<unknown>(usageKey(month));
  return raw === null ? null : parseLedger(raw);
}

/** Stores the language for the server's notifications and notes; the phone's own copy is src/i18n's. */
export function saveLang(lang: Lang): Promise<void> {
  return setSetting(LANG_SETTING_KEY, lang);
}

/** The language the server writes in, as stored; null when no choice has reached it. */
export async function loadLang(): Promise<Lang | null> {
  const value = await getSetting<unknown>(LANG_SETTING_KEY);
  return value === "en" || value === "fr" ? value : null;
}


// ---- plant age (0.23.0) -----------------------------------------------------

/** Every stored age estimate, keyed by plant id; a row that is not an estimate is dropped. */
export async function listAgeRows(): Promise<Map<string, AgeRow>> {
  const rows = await readPages<{ key: string; value: unknown }>((from, to) =>
    supabase.from("settings").select("key, value").like("key", `${AGE_KEY_PREFIX}%`).order("key", { ascending: true }).range(from, to),
  );
  const out = new Map<string, AgeRow>();
  for (const r of rows) {
    const row = ageRowFrom(r.value);
    const id = r.key.slice(AGE_KEY_PREFIX.length);
    if (row && id && ageKey(id) === r.key) out.set(id, row);
  }
  return out;
}

const PHOTO_PLANT_CHUNK = 100;

/** The photo rows of these plants, newest first within each plant. */
export async function listPhotosOf(plantIds: string[]): Promise<Map<string, Photo[]>> {
  const out = new Map<string, Photo[]>();
  for (let i = 0; i < plantIds.length; i += PHOTO_PLANT_CHUNK) {
    const ids = plantIds.slice(i, i + PHOTO_PLANT_CHUNK);
    const rows = await readPages<Photo>((from, to) =>
      supabase
        .from("photos")
        .select("*")
        .in("plant_id", ids)
        .order("taken_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    );
    for (const p of rows) {
      const list = out.get(p.plant_id);
      if (list) list.push(p);
      else out.set(p.plant_id, [p]);
    }
  }
  return out;
}

/** A saved photo as the age call takes it: the cached original, else downloaded (and cached). */
export async function photoPayload(storagePath: string): Promise<ImagePayload> {
  let blob = await readCachedPhoto(storagePath);
  if (!blob) {
    const res = await fetch(await photoUrl(storagePath));
    if (!res.ok) throw new Error(`${res.status} for ${storagePath}`);
    blob = await res.blob();
    void storeCachedPhoto(storagePath, blob);
  }
  return { media_type: "image/jpeg", data: await blobToBase64(blob) };
}
