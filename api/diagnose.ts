// POST /api/diagnose  { plant_id, images: [{ media_type, data }], note?, photo? }  ->  Diagnosis + usage
// The problem photo is read against the plant's own context: its species profile, its age and
// site, and what was done (or left undone) for it in the last 30 days. Since Phase 14 the app also
// sends the photos row it planned (id, storage_path under the plant's folder, taken_at), and the
// route writes that row with the diagnosis once Claude has answered, so a reply lost on the way is
// found again by its id; the app's own save then upserts the same row. Without `photo` (an older
// build) the route only reads, as before.
//
// POST /api/diagnose  { images, note?, site, asked_at }  (no plant_id)  ->  LooseDiagnosis + usage
// A problem photo on a plant with no record (0.21.0): Claude names the plant, then diagnoses it with
// the date, where it stands and the weather. Nothing is saved to a plant; the answer goes to the
// settings row `diagnose:loose` before the reply, with the time the app asked, so a reply lost on the
// way is found again there instead of paid twice.
import { keepAlive, reply, type VercelRequest, type VercelResponse } from "./_http.js";
import { callJson, imagesThenText, readPrompt, readSchema } from "./_claude.js";
import { isInstant, storeRow, UUID } from "./_rows.js";
import {
  pestsBlock,
  plantLine,
  RECENT_DAYS,
  RECENT_TASK_COLUMNS,
  speciesBlock,
  taskLine,
  todayLine,
  WEATHER_COMING_DAYS,
  WEATHER_PAST_DAYS,
  weatherBlock,
  type RecentTask,
} from "./_context.js";
import { parseImages } from "./_images.js";
import { handleError, sendError, serviceClient, verifyUser } from "./_supabase.js";
import { recordUsage } from "./_usage.js";
import { loadWeather } from "./_weather.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, isoDateIn, SITE_TIME_ZONE } from "../src/lib/dates.js";
import { correctionsBlock, extendWords, loadCorrectionsOrNull, upsertSetting } from "./_derja.js";
import { cleanTerms, withoutCorrected } from "../src/lib/derja.js";
import { cleanGuess } from "../src/lib/plantGuess.js";

export { correctionsBlock };
import {
  LOOSE_DIAGNOSIS_KEY,
  type Correction,
  type DiagnoseRequest,
  type Diagnosis,
  type ImagePayload,
  type LooseDiagnoseRequest,
  type LooseDiagnosis,
  type LooseDiagnosisRow,
  type PlantWithSpecies,
  type ProblemAiResult,
  type Site,
  type WeatherDay,
} from "../src/types.js";

const MAX_TASKS = 30;
const MAX_NOTE_CHARS = 500;

export interface DiagnoseInput {
  plant_id: string;
  images: ImagePayload[];
  note: string;
  /** The photos row the app planned before the call; null from an older build, which saves the row itself. */
  photo: { id: string; storage_path: string; taken_at: string } | null;
}

/** The validated body, or the message of a 400. The planned photo's path must sit under the plant's own folder. */
export function parseDiagnoseRequest(body: unknown): DiagnoseInput | string {
  const b = (body && typeof body === "object" ? body : {}) as Partial<Record<keyof DiagnoseRequest, unknown>>;
  if (typeof b.plant_id !== "string" || !UUID.test(b.plant_id)) return "plant_id must be a UUID";
  const images = parseImages(b.images);
  if (typeof images === "string") return images;
  if (b.note !== undefined && typeof b.note !== "string") return "note must be a string";
  const note = (b.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_CHARS);
  let photo: DiagnoseInput["photo"] = null;
  if (b.photo !== undefined) {
    const p = (b.photo && typeof b.photo === "object" ? b.photo : {}) as Partial<Record<"id" | "storage_path" | "taken_at", unknown>>;
    if (typeof p.id !== "string" || !UUID.test(p.id)) return "photo.id must be a UUID";
    if (typeof p.storage_path !== "string" || !new RegExp(`^${b.plant_id}/\\d+\\.jpg$`, "i").test(p.storage_path)) return "photo.storage_path must be <plant_id>/<ms>.jpg";
    if (!isInstant(p.taken_at)) return "photo.taken_at must be an ISO time";
    photo = { id: p.id, storage_path: p.storage_path, taken_at: p.taken_at };
  }
  return { plant_id: b.plant_id, images, note, photo };
}

/** The photos row as the route writes it: what the app would write, the diagnosis with its usage and the note in ai_result. */
export function photoRow(input: DiagnoseInput, result: ProblemAiResult): Record<string, unknown> | null {
  if (!input.photo) return null;
  return { id: input.photo.id, plant_id: input.plant_id, taken_at: input.photo.taken_at, storage_path: input.photo.storage_path, kind: "problem", ai_result: result, note: input.note };
}

export interface DiagnoseContext {
  plant: PlantWithSpecies;
  /** Newest first: acted in the last 30 days, or still pending with a due date up to today. */
  tasks: RecentTask[];
  /** The stored weather around today; null when there is none. */
  weather: WeatherDay[] | null;
  note: string;
  /** The Tunis date, YYYY-MM-DD. */
  today: string;
  /** The grower's own derja words, newest first (Phase 16). */
  corrections: Correction[];
}

/** The text after the images: today, the species profile, the plant, its recent tasks and the note. */
export function describeContext({ plant, tasks, weather, note, today, corrections }: DiagnoseContext): string {
  const s = plant.species;
  const parts: string[] = [];

  parts.push(todayLine(today));
  parts.push(speciesBlock(s));
  parts.push(pestsBlock(s));
  parts.push(plantLine(plant, today));
  parts.push(weatherBlock(weather, today));

  parts.push(
    tasks.length > 0
      ? `Tasks of the last ${RECENT_DAYS} days, newest first (what was done, skipped or left pending):\n${tasks.map(taskLine).join("\n")}`
      : `No task was recorded for this plant in the last ${RECENT_DAYS} days.`,
  );

  parts.push(...closingLines(note, corrections));
  return parts.join("\n\n");
}

/** The end of the user message: the note, the grower's own words when there are some, the instruction. */
export function closingLines(note: string, corrections: Correction[], instruction = "Diagnose what the photo shows on this plant."): string[] {
  const block = correctionsBlock(corrections);
  return [note ? `Grower's note: "${note}"` : "The grower left no note.", ...(block ? [block] : []), instruction];
}

// ---- a plant with no record (0.21.0) ---------------------------------------------------

export interface LooseInput {
  images: ImagePayload[];
  note: string;
  /** Where the plant stands; null away from both sites. */
  site: Site | null;
  asked_at: string;
}

/** A body that names no plant asks for a diagnosis of a plant with no record; every older build sends plant_id. */
export function isLooseBody(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as { plant_id?: unknown }).plant_id === undefined;
}

/** The validated body of a diagnosis with no plant, or the message of a 400. */
export function parseLooseRequest(body: unknown): LooseInput | string {
  const b = (body && typeof body === "object" ? body : {}) as Partial<Record<keyof LooseDiagnoseRequest, unknown>>;
  const images = parseImages(b.images);
  if (typeof images === "string") return images;
  if (b.note !== undefined && typeof b.note !== "string") return "note must be a string";
  const note = (b.note ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_CHARS);
  if (b.site !== undefined && b.site !== null && b.site !== "farm" && b.site !== "backyard") return "site must be farm, backyard or null";
  if (!isInstant(b.asked_at)) return "asked_at must be an ISO time";
  return { images, note, site: (b.site ?? null) as Site | null, asked_at: b.asked_at };
}

/** The instructions of a diagnosis with no plant: its own task and naming rules, then the Rules of diagnose.md. */
export function looseRules(): string {
  const plantRules = readPrompt("diagnose.md");
  const at = plantRules.indexOf("Rules\n");
  if (at < 0) throw new Error("prompts/diagnose.md has no Rules section");
  return `${readPrompt("diagnose-anywhere.md").trimEnd()}\n\n${plantRules.slice(at)}`;
}

/** Where the plant with no record stands, as Claude reads it. */
export function whereLine(site: Site | null): string {
  if (site === "farm") return "Where: at the FARM (borgdanet, Menzel Bouzelfa), but not a plant the grower has recorded.";
  if (site === "backyard") return "Where: in the BACKYARD (the walled courtyard garden at home), but not a plant the grower has recorded.";
  return "Where: away from both sites (a neighbour's garden or another place in Cap Bon); the sites' soil, well water and pests may not apply.";
}

export interface LooseContext {
  site: Site | null;
  weather: WeatherDay[] | null;
  note: string;
  today: string;
  corrections: Correction[];
}

/** The text after the images of a diagnosis with no plant: today, where, the weather, the note and the instruction. */
export function describeLooseContext({ site, weather, note, today, corrections }: LooseContext): string {
  return [todayLine(today), whereLine(site), weatherBlock(weather, today), ...closingLines(note, corrections, "Name the plant, then diagnose what the photo shows.")].join("\n\n");
}

/** The answer kept in the settings row LOOSE_DIAGNOSIS_KEY: the time the app asked, the diagnosis with its usage and the note. */
export function looseRow(input: LooseInput, result: LooseDiagnosis & ProblemAiResult): LooseDiagnosisRow {
  return { asked_at: input.asked_at, result };
}

async function answerLoose(res: VercelResponse, body: unknown): Promise<void> {
  const input = parseLooseRequest(body);
  if (typeof input === "string") {
    sendError(res, 400, input);
    return;
  }
  const db = serviceClient();
  const today = isoDateIn(SITE_TIME_ZONE);
  const weather = await loadWeather(db, addDays(today, -WEATHER_PAST_DAYS), addDays(today, WEATHER_COMING_DAYS));
  const corrections = await loadCorrectionsOrNull(db);
  const text = describeLooseContext({ site: input.site, weather, note: input.note, today, corrections: corrections ?? [] });
  keepAlive(res);
  const result = await callJson<LooseDiagnosis>({
    rules: looseRules(),
    schema: readSchema("diagnose-anywhere.schema.json"),
    content: imagesThenText(input.images, text),
    // The plant's name adds a few dozen tokens to the diagnosis; callJson retries once at 4,096 when cut.
    maxTokens: 2048,
    effort: "medium",
    onUsage: (usage, outcome) => recordUsage(db, "diagnose", usage, outcome),
  });
  if (!result.ok) {
    reply(res, 200, { refusal: result.refusal, ...result.usage });
    return;
  }
  const data: LooseDiagnosis = { ...result.data, plant: cleanGuess(result.data.plant), terms: withoutCorrected(cleanTerms(result.data.terms), corrections) };
  // Kept before the reply, so a reply lost on the way is found again; a failed write is logged and never fails the paid call.
  await upsertSetting(db, LOOSE_DIAGNOSIS_KEY, looseRow(input, { ...data, ...result.usage, note: input.note }));
  await extendWords(db, data.terms ?? [], corrections);
  await result.recorded;
  reply(res, 200, { ...data, ...result.usage });
}

/**
 * The grower's corrections, from the settings row `derja`, newest first. Any failure gives none:
 * the diagnosis goes ahead with Claude's own words.
 */
export async function loadCorrections(db: SupabaseClient): Promise<Correction[]> {
  return (await loadCorrectionsOrNull(db)) ?? [];
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    // The bearer check comes first: any request without a valid token is a 401, whatever the method.
    const user = await verifyUser(req);
    if (!user) {
      sendError(res, 401, "Unauthorized");
      return;
    }
    if (req.method !== "POST") {
      sendError(res, 405, "Method not allowed");
      return;
    }
    if (isLooseBody(req.body)) {
      await answerLoose(res, req.body);
      return;
    }
    const input = parseDiagnoseRequest(req.body);
    if (typeof input === "string") {
      sendError(res, 400, input);
      return;
    }
    const { images, note } = input;

    const db = serviceClient();
    const today = isoDateIn(SITE_TIME_ZONE);
    const { data: plantRow, error: plantErr } = await db.from("plants").select("*, species(*)").eq("id", input.plant_id).maybeSingle();
    if (plantErr) throw plantErr;
    const plant = plantRow as PlantWithSpecies | null;
    if (!plant || !plant.species) {
      sendError(res, 404, "Plant not found");
      return;
    }

    const cutoff = addDays(today, -RECENT_DAYS);
    const { data: taskRows, error: taskErr } = await db
      .from("tasks")
      .select(RECENT_TASK_COLUMNS)
      .eq("plant_id", plant.id)
      .or(`acted_at.gte.${cutoff}T00:00:00Z,and(status.eq.pending,due_on.lte.${today})`)
      .order("due_on", { ascending: false })
      .limit(MAX_TASKS);
    if (taskErr) throw taskErr;

    const weather = await loadWeather(db, addDays(today, -WEATHER_PAST_DAYS), addDays(today, WEATHER_COMING_DAYS));
    // null when the row could not be read: the diagnosis goes ahead with Claude's own words, and
    // nothing is added to the app-wide list, since a word of his could not be told from Claude's.
    const corrections = await loadCorrectionsOrNull(db);
    const text = describeContext({ plant, tasks: (taskRows ?? []) as RecentTask[], weather, note, today, corrections: corrections ?? [] });
    keepAlive(res);
    const result = await callJson<Diagnosis>({
      rules: readPrompt("diagnose.md"),
      schema: readSchema("diagnose.schema.json"),
      content: imagesThenText(images, text),
      maxTokens: 2048,
      // Weighing causes against the context is a step up from identification: medium effort, as
      // CLAUDE.md asks; callJson retries once at 4,096 when thinking plus JSON overrun the budget.
      effort: "medium",
      onUsage: (usage, outcome) => recordUsage(db, "diagnose", usage, outcome),
    });

    if (!result.ok) {
      reply(res, 200, { refusal: result.refusal, ...result.usage });
      return;
    }
    // The paid diagnosis goes to the table before the reply, so a reply lost on the way is not lost at all.
    // The terms as stored and answered: cleaned, and a term the grower corrected without the word
    // Claude echoed for it, which is his own.
    const data: Diagnosis = { ...result.data, terms: withoutCorrected(cleanTerms(result.data.terms), corrections) };
    const row = photoRow(input, { ...data, ...result.usage, note });
    if (row) await storeRow(db, "photos", row);
    // Claude's first word for each term is the word the whole app shows for it (Phase 17).
    await extendWords(db, data.terms ?? [], corrections);
    await result.recorded;
    reply(res, 200, { ...data, ...result.usage });
  } catch (err) {
    handleError(res, err);
  }
}
