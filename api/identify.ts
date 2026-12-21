// POST /api/identify  { images: [{ media_type, data }], site? }  ->  IdentifyResult + usage
//                  with age: { plant_id, photo_ids, asked_at }: the plant's planting date estimated from its photos (api/_age.ts)
import { keepAlive, reply, type VercelRequest, type VercelResponse } from "./_http.js";
import { callJson, imagesThenText, readPrompt, readSchema } from "./_claude.js";
import { ageHandler, parseAgeInput } from "./_age.js";
import { parseImages } from "./_images.js";
import { handleError, sendError, serviceClient, verifyUser } from "./_supabase.js";
import { recordUsage } from "./_usage.js";
import type { IdentifyRequest, IdentifyResult } from "../src/types.js";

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
    const images = parseImages((req.body as IdentifyRequest | undefined)?.images);
    if (typeof images === "string") {
      sendError(res, 400, images);
      return;
    }
    if ((req.body as { age?: unknown }).age !== undefined) {
      const input = parseAgeInput(req.body);
      if (typeof input === "string") {
        sendError(res, 400, input);
        return;
      }
      await ageHandler(res, serviceClient(), images, input);
      return;
    }
    const site = (req.body as IdentifyRequest).site;
    const where = site === "farm" ? "at the farm" : site === "backyard" ? "in the backyard" : "at one of the two sites";
    const text =
      images.length === 2
        ? `Identify this plant, photographed ${where}. The two images show the same plant.`
        : `Identify this plant, photographed ${where}.`;

    keepAlive(res);
    const result = await callJson<IdentifyResult>({
      rules: readPrompt("identify.md"),
      schema: readSchema("identify.schema.json"),
      content: imagesThenText(images, text),
      maxTokens: 2048,
      // Identification is perception, not planning: low effort keeps thinking short so the
      // 2,048-token budget is for the JSON (see docs/DECISIONS.md).
      effort: "low",
      onUsage: (usage, outcome) => recordUsage(serviceClient(), "identify", usage, outcome),
    });

    if (!result.ok) {
      reply(res, 200, { refusal: result.refusal, ...result.usage });
      return;
    }
    await result.recorded;
    reply(res, 200, { ...result.data, ...result.usage });
  } catch (err) {
    handleError(res, err);
  }
}
