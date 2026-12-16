// POST /api/diagnose with no plant (0.21.0) end to end: the handler over the in-memory tables, with
// Claude and the token check stood in for. The answer is kept in the settings row a lost reply is
// found in before the reply; a refusal keeps nothing; a failed write never fails the paid call; a bad
// body costs nothing; and a body with a plant still takes the plant's path.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest } from "../api/_http.js";
import { LOOSE_DIAGNOSIS_KEY, type Usage } from "../src/types";
import { fake } from "./http";
import { resetState, sharedState, type QueryInfo } from "./mockdb";

const hooks = vi.hoisted(() => ({ onQuery: undefined as ((q: QueryInfo) => void) | undefined }));

vi.mock("../api/_supabase.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/_supabase.js")>();
  const { makeClient, sharedState } = await import("./mockdb");
  return {
    ...real,
    verifyUser: vi.fn(async () => ({ id: "owner" })),
    serviceClient: () => makeClient(sharedState, { onQuery: (q) => hooks.onQuery?.(q) }),
  };
});

vi.mock("../api/_claude.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/_claude.js")>();
  return { ...real, callJson: vi.fn() };
});

const { callJson } = await import("../api/_claude.js");
const { default: handler } = await import("../api/diagnose.js");

const ASKED = "2026-12-16T09:00:00.000Z";
const IMAGE = { media_type: "image/jpeg", data: "eA==" };
const USAGE: Usage = { model: "claude-fable-5-1", input_tokens: 4100, output_tokens: 900, thinking_tokens: 300, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 };
const DIAGNOSIS = {
  summary: "Leaf miner on the young flush.",
  likely_causes: [{ cause: "Citrus leaf miner", kind: "pest", likelihood: 0.8, evidence: "Silvery tunnels." }],
  checks_to_do: ["Turn ten young leaves."],
  organic_treatment: "Prune the worst flush.",
  spray: false,
  prevention: "No nitrogen in late summer.",
  urgency: "this_week",
  rephotograph_in_days: 10,
  terms: [{ term: "leaf miner", derja: "", kind: "pest" }],
};
const LEMON = { scientific_name: "Citrus limon", common_name: "Lemon", confidence: 0.7 };

const setting = (key: string) => sharedState.settings.find((r) => r.key === key)?.value;
const ledgerCalls = () => (sharedState.settings.find((r) => String(r.key).startsWith("usage:"))?.value as { by_route?: { diagnose?: { calls: number } } } | undefined)?.by_route?.diagnose?.calls;

/** Claude answers with this plant and the diagnosis; the ledger's write lands a macrotask later, as over the network. */
function answers(plant: unknown) {
  vi.mocked(callJson).mockImplementation((async (opts: { onUsage?: (u: Usage, o: "answered") => unknown }) => {
    const recorded = new Promise((r) => setTimeout(r, 0)).then(() => opts.onUsage?.(USAGE, "answered")).then(() => undefined);
    return { ok: true, data: { plant, ...DIAGNOSIS }, usage: USAGE, recorded };
  }) as never);
}

function refuses(refusal: string) {
  vi.mocked(callJson).mockImplementation((async (opts: { onUsage?: (u: Usage, o: "refused") => unknown }) => {
    await opts.onUsage?.(USAGE, "refused");
    return { ok: false, refusal, usage: USAGE };
  }) as never);
}

/** What the tables held when the reply was written: a lost reply is found by its row, so the row comes first. */
interface AtReply {
  row: unknown;
  ledgerCalls: number | undefined;
}

async function post(body: unknown) {
  const { res, raw } = fake();
  let atReply: AtReply | null = null;
  const end = raw.end.bind(raw);
  raw.end = (chunk?: string) => {
    atReply ??= { row: setting(LOOSE_DIAGNOSIS_KEY), ledgerCalls: ledgerCalls() };
    return end(chunk);
  };
  const req = { method: "POST", headers: { authorization: "Bearer token" }, query: {}, cookies: {}, body } as unknown as VercelRequest;
  await handler(req, res);
  return { status: raw.statusCode, body: JSON.parse(raw.body.trim()) as Record<string, unknown>, atReply: atReply as AtReply | null };
}

beforeEach(() => {
  resetState(sharedState);
  hooks.onQuery = undefined;
  vi.mocked(callJson).mockReset();
});

describe("POST /api/diagnose with no plant", () => {
  it("keeps the answer with the time asked, the note and the usage before it replies, and counts the call", async () => {
    answers(LEMON);
    const { status, body, atReply } = await post({ images: [IMAGE], note: "lemon next door", site: null, asked_at: ASKED });
    expect(status).toBe(200);
    expect(body).toMatchObject({ plant: LEMON, summary: DIAGNOSIS.summary, output_tokens: 900 });
    expect(atReply?.row).toMatchObject({ asked_at: ASKED, result: { plant: LEMON, summary: DIAGNOSIS.summary, note: "lemon next door", input_tokens: 4100 } });
    expect(atReply?.ledgerCalls).toBe(1);
    // Nothing goes to a plant.
    expect(sharedState.photos).toHaveLength(0);
    expect(sharedState.tasks).toHaveLength(0);
  });

  it("asks Claude with the naming rules, the schema with the plant, and where the plant stands", async () => {
    answers(LEMON);
    await post({ images: [IMAGE], site: "farm", asked_at: ASKED });
    const opts = vi.mocked(callJson).mock.calls[0][0] as unknown as { rules: string; schema: { properties: Record<string, unknown> }; content: Array<{ type: string; text?: string }> };
    expect(opts.rules).toMatch(/Naming the plant/);
    expect(opts.schema.properties.plant).toBeDefined();
    const text = opts.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
    expect(text).toMatch(/Where: at the FARM/);
    expect(text).toMatch(/Name the plant, then diagnose what the photo shows\./);
  });

  it("answers and keeps a blank name as unknown", async () => {
    answers({ scientific_name: " ", common_name: "Lemon", confidence: 0.9 });
    const { body } = await post({ images: [IMAGE], site: "backyard", asked_at: ASKED });
    const unknown = { scientific_name: "unknown", common_name: "", confidence: 0 };
    expect(body.plant).toEqual(unknown);
    expect((setting(LOOSE_DIAGNOSIS_KEY) as { result: { plant: unknown } }).result.plant).toEqual(unknown);
  });

  it("keeps nothing on a refusal, and answers it with the usage", async () => {
    refuses("Claude declined this request.");
    const { status, body } = await post({ images: [IMAGE], site: "farm", asked_at: ASKED });
    expect(status).toBe(200);
    expect(body).toMatchObject({ refusal: "Claude declined this request.", output_tokens: 900 });
    expect(setting(LOOSE_DIAGNOSIS_KEY)).toBeUndefined();
    expect(ledgerCalls()).toBe(1);
  });

  it("still answers with the paid diagnosis when its row cannot be written", async () => {
    answers(LEMON);
    hooks.onQuery = (q) => {
      if (q.table === "settings" && q.op !== "select") throw new Error("connection reset");
    };
    const { status, body } = await post({ images: [IMAGE], site: "farm", asked_at: ASKED });
    expect(status).toBe(200);
    expect(body).toMatchObject({ plant: LEMON, summary: DIAGNOSIS.summary });
  });

  it("refuses a bad body before any call", async () => {
    const { status, body } = await post({ images: [IMAGE], site: "farm" });
    expect(status).toBe(400);
    expect(body.error).toBe("asked_at must be an ISO time");
    expect(callJson).not.toHaveBeenCalled();
  });

  it("leaves a body with a plant on the plant's path", async () => {
    const { status, body } = await post({ plant_id: "5b1e9a20-1c2d-4e3f-8a9b-0c1d2e3f4a5b", images: [IMAGE] });
    expect(status).toBe(404);
    expect(body.error).toBe("Plant not found");
    expect(callJson).not.toHaveBeenCalled();
  });
});
