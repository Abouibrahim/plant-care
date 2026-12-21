// The age mode of /api/identify: estimate how long a plant has stood where it is from its newest
// saved photos, write the settings row `age:<plant id>` and then planted_on (only while it is empty)
// before replying, then expand the plant's tasks. A lost reply is found by that row.
import type { SupabaseClient } from "@supabase/supabase-js";
import { callJson, imagesThenText, readPrompt, readSchema, ZERO_USAGE } from "./_claude.js";
import { siteWords } from "./_context.js";
import { upsertSetting } from "./_derja.js";
import { reply, keepAlive, type VercelResponse } from "./_http.js";
import { readStrings } from "./_lang.js";
import { isInstant, UUID } from "./_rows.js";
import { sendError } from "./_supabase.js";
import { runExpansion } from "./_tasks.js";
import { recordUsage } from "./_usage.js";
import { isoDateIn, SITE_TIME_ZONE } from "../src/lib/dates.js";
import { ageKey, cleanAgeEstimate, estimatedPlantedOn } from "../src/lib/plantAge.js";
import type { AgeEstimate, AgeRequest, AgeRow, AgeResponse, ImagePayload, Usage } from "../src/types.js";

/** The request's `age` block, or the 400 text. */
export function parseAgeInput(body: unknown): AgeRequest["age"] | string {
  const age = (body as { age?: unknown } | null | undefined)?.age;
  if (typeof age !== "object" || age === null) return "age must be an object";
  const a = age as Record<string, unknown>;
  if (typeof a.plant_id !== "string" || !UUID.test(a.plant_id)) return "age.plant_id must be a UUID";
  if (!Array.isArray(a.photo_ids) || a.photo_ids.length < 1 || a.photo_ids.length > 2 || !a.photo_ids.every((id) => typeof id === "string" && UUID.test(id))) {
    return "age.photo_ids must hold 1 or 2 UUIDs";
  }
  if (!isInstant(a.asked_at)) return "age.asked_at must be a time";
  return { plant_id: a.plant_id, photo_ids: a.photo_ids as string[], asked_at: a.asked_at };
}

interface PlantRow {
  id: string;
  planted_on: string | null;
  site: "farm" | "backyard";
  species: { scientific_name: string; common_names: { en?: string } | null; plant_type: string; lifecycle: string } | null;
}

export async function ageHandler(res: VercelResponse, db: SupabaseClient, images: ImagePayload[], input: AgeRequest["age"]): Promise<void> {
  if (images.length !== input.photo_ids.length) {
    sendError(res, 400, "age.photo_ids must have one id per image");
    return;
  }
  const { data: plant, error } = await db.from("plants").select("id, planted_on, site, species(scientific_name, common_names, plant_type, lifecycle)").eq("id", input.plant_id).maybeSingle();
  if (error) throw error;
  if (!plant) {
    sendError(res, 404, "Plant not found");
    return;
  }
  const p = plant as unknown as PlantRow;
  if (p.planted_on) {
    reply(res, 200, { status: "has_date", ...ZERO_USAGE } satisfies AgeResponse);
    return;
  }
  const today = isoDateIn(SITE_TIME_ZONE);
  const sp = p.species;
  const names = sp?.common_names?.en ? ` (${sp.common_names.en})` : "";
  const text =
    `Estimate how long this plant has been growing where it stands. Species: ${sp?.scientific_name ?? "unknown"}${names}, ${sp?.plant_type ?? "unknown"}, ${sp?.lifecycle ?? "unknown"}. ` +
    `Site: ${siteWords(p.site)}. Today is ${today}. Image 1 is the newest photo.`;

  keepAlive(res);
  const result = await callJson<AgeEstimate>({
    rules: readPrompt("age.md"),
    schema: readSchema("age.schema.json"),
    content: imagesThenText(images, text),
    maxTokens: 2048,
    effort: "low",
    onUsage: (usage, outcome) => recordUsage(db, "age", usage, outcome),
  });

  let usage: Usage;
  let estimate: AgeEstimate;
  if (result.ok) {
    usage = result.usage;
    estimate = cleanAgeEstimate(result.data);
  } else {
    usage = result.usage;
    estimate = { judgeable: false, low_years: 0, best_years: 0, high_years: 0, evidence: result.refusal, photo_advice: "" };
  }

  // The row goes first: a planted_on without its mark would pass for a typed date, never offered again.
  const plantedOn = estimate.judgeable ? estimatedPlantedOn(today, estimate.best_years) : null;
  const row: AgeRow = {
    status: estimate.judgeable ? "estimated" : "unclear",
    low_years: estimate.low_years,
    best_years: estimate.best_years,
    high_years: estimate.high_years,
    planted_on: plantedOn,
    photo_ids: input.photo_ids,
    evidence: estimate.evidence,
    photo_advice: estimate.photo_advice,
    asked_at: input.asked_at,
    at: new Date().toISOString(),
  };
  const written = await upsertSetting(db, ageKey(input.plant_id), row);
  if (plantedOn) {
    if (!written) {
      if (result.ok) await result.recorded;
      sendError(res, 502, "Could not save the estimate; try again");
      return;
    }
    const { data: changed, error: updateError } = await db.from("plants").update({ planted_on: plantedOn }).eq("id", input.plant_id).is("planted_on", null).select("id");
    if (updateError) {
      if (result.ok) await result.recorded;
      throw updateError;
    }
    if (!changed || changed.length === 0) {
      // A date was typed during the call: it stays. The row's date differs from the plant's, so it marks nothing.
      if (result.ok) await result.recorded;
      reply(res, 200, { status: "has_date", ...usage } satisfies AgeResponse);
      return;
    }
    try {
      await runExpansion(db, today, input.plant_id, await readStrings(db));
    } catch (err) {
      console.error(`expansion after the age estimate failed: ${(err as Error)?.message ?? String(err)}`);
    }
  }
  if (result.ok) await result.recorded;
  reply(res, 200, { status: row.status, row, ...usage } satisfies AgeResponse);
}
