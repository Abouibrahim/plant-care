// POST /api/identify in its age mode: the handler over the in-memory tables, with Claude and the
// token check stood in for. The estimate, its row and the plant's tasks are written before the
// reply; a date typed during the call stays; nonsense and refusals keep only an unclear row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest } from "../api/_http.js";
import type { Usage } from "../src/types";
import { window as windowRule } from "./fixtures";
import { fake } from "./http";
import { resetState, sharedState } from "./mockdb";

const hooks = vi.hoisted(() => ({ options: {} as import("./mockdb").MockOptions }));

vi.mock("../api/_supabase.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/_supabase.js")>();
  const { makeClient, sharedState } = await import("./mockdb");
  return { ...real, verifyUser: vi.fn(async () => ({ id: "owner" })), serviceClient: () => makeClient(sharedState, hooks.options) };
});

vi.mock("../api/_claude.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/_claude.js")>();
  return { ...real, callJson: vi.fn() };
});

vi.mock("../api/_tasks.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api/_tasks.js")>();
  return { ...real, runExpansion: vi.fn(real.runExpansion) };
});

const { callJson } = await import("../api/_claude.js");
const { runExpansion } = await import("../api/_tasks.js");
const { default: handler } = await import("../api/identify.js");

const PLANT = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const P2 = "33333333-3333-4333-8333-333333333333";
const ASKED = "2026-12-21T09:00:00.000Z";
const IMAGE = { media_type: "image/jpeg", data: "eA==" };
const USAGE: Usage = { model: "claude-fable-5-1", input_tokens: 4100, output_tokens: 300, thinking_tokens: 50, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 };
const GOOD = { judgeable: true, low_years: 2, best_years: 3, high_years: 4, evidence: "Trunk about 20 cm across.", photo_advice: "" };
const BODY = { images: [IMAGE, IMAGE], age: { plant_id: PLANT, photo_ids: [P1, P2], asked_at: ASKED } };

const setting = (key: string) => sharedState.settings.find((r) => r.key === key)?.value as Record<string, unknown> | undefined;
const plant = () => sharedState.plants.find((p) => p.id === PLANT)!;

function answers(data: unknown, during?: () => void) {
  vi.mocked(callJson).mockImplementation((async (opts: { onUsage?: (u: Usage, o: "answered") => unknown }) => {
    during?.();
    const recorded = Promise.resolve(opts.onUsage?.(USAGE, "answered")).then(() => undefined);
    return { ok: true, data, usage: USAGE, recorded };
  }) as never);
}

async function post(body: unknown) {
  const { res, raw } = fake();
  const req = { method: "POST", headers: { authorization: "Bearer token" }, query: {}, cookies: {}, body } as unknown as VercelRequest;
  await handler(req, res);
  return { status: raw.statusCode, body: JSON.parse(raw.body.trim()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T10:00:00Z"));
  resetState(sharedState);
  hooks.options = {};
  vi.mocked(callJson).mockReset();
  vi.mocked(runExpansion).mockClear();
  sharedState.species.push({
    id: "sp1",
    scientific_name: "Olea europaea",
    cultivar: "",
    common_names: { en: "Olive" },
    plant_type: "tree",
    lifecycle: "perennial",
    care_calendar: [windowRule("prune", [2, 3], { title: "Prune", age: "any" })],
  });
  sharedState.plants.push({ id: PLANT, species_id: "sp1", tag: "Olive 1", site: "farm", zone: "", quantity: 1, planted_on: null, created_at: "2026-01-01T00:00:00Z" });
});

afterEach(() => vi.useRealTimers());

describe("POST /api/identify with age", () => {
  it("saves the estimate, the row and the plant's tasks before replying", async () => {
    answers(GOOD);
    const { status, body } = await post(BODY);
    expect(status).toBe(200);
    expect(plant().planted_on).toBe("2023-12-01");
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "estimated", planted_on: "2023-12-01", asked_at: ASKED, photo_ids: [P1, P2], best_years: 3 });
    expect(body).toMatchObject({ status: "estimated", output_tokens: 300, row: { planted_on: "2023-12-01" } });
    expect(sharedState.tasks.filter((t) => t.plant_id === PLANT).length).toBeGreaterThan(0);
    const opts = vi.mocked(callJson).mock.calls[0][0] as unknown as { rules: string; content: Array<{ type: string; text?: string }> };
    expect(opts.rules).toMatch(/group record/);
    const text = opts.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
    expect(text).toMatch(/Species: Olea europaea \(Olive\), tree, perennial\. Site: at the farm\. Today is 2026-12-21\./);
  });

  it("costs nothing for a plant that already has a date", async () => {
    plant().planted_on = "2024-01-01";
    const { body } = await post(BODY);
    expect(callJson).not.toHaveBeenCalled();
    expect(body.status).toBe("has_date");
    expect(sharedState.settings.some((r) => String(r.key).startsWith("age:"))).toBe(false);
  });

  it("leaves a date typed during the call", async () => {
    answers(GOOD, () => {
      plant().planted_on = "2025-04-10";
    });
    const { body } = await post(BODY);
    expect(plant().planted_on).toBe("2025-04-10");
    // The row went first and stays as a record; its date differs from the typed one, so it marks nothing.
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "estimated", planted_on: "2023-12-01" });
    expect(body).toMatchObject({ status: "has_date", output_tokens: 300 });
  });

  it("writes the age row before it writes planted_on", async () => {
    answers(GOOD);
    const order: string[] = [];
    hooks.options = {
      onQuery: (q) => {
        if ((q.table === "settings" && q.op === "upsert") || (q.table === "plants" && q.op === "update")) order.push(`${q.table}:${q.op}`);
      },
    };
    await post(BODY);
    expect(order.slice(0, 2)).toEqual(["settings:upsert", "plants:update"]);
  });

  it("writes no date and answers 502 when the age row cannot be saved", async () => {
    answers(GOOD);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail = true;
    hooks.options = {
      respond: (q) => {
        if (fail && q.table === "settings" && q.op === "upsert") {
          fail = false; // only the age row's write fails; the ledger's goes through
          return { data: null, error: { message: "settings down" } } as never;
        }
        return undefined;
      },
    };
    const { status, body } = await post(BODY);
    spy.mockRestore();
    expect(status).toBe(502);
    expect(body).toMatchObject({ error: "Could not save the estimate; try again" });
    expect(plant().planted_on).toBeNull();
    expect(runExpansion).not.toHaveBeenCalled();
    const ledger = sharedState.settings.find((r) => String(r.key).startsWith("usage:"))?.value as { by_route?: { age?: { calls: number } } };
    expect(ledger.by_route?.age?.calls).toBe(1);
  });

  it("saves nothing but the row when Claude cannot judge", async () => {
    answers({ judgeable: false, low_years: 0, best_years: 0, high_years: 0, evidence: "Leaf only.", photo_advice: "Whole tree from 5 m" });
    const { body } = await post(BODY);
    expect(plant().planted_on).toBeNull();
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "unclear", planted_on: null, photo_advice: "Whole tree from 5 m" });
    expect(body.status).toBe("unclear");
    expect(sharedState.tasks).toHaveLength(0);
  });

  it("treats nonsense years as unclear", async () => {
    answers({ ...GOOD, best_years: 400 });
    const { body } = await post(BODY);
    expect(plant().planted_on).toBeNull();
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "unclear", planted_on: null, low_years: 0, best_years: 0, high_years: 0 });
    expect(body.status).toBe("unclear");
    expect(sharedState.tasks).toHaveLength(0);
  });

  it("keeps a refusal as an unclear row", async () => {
    vi.mocked(callJson).mockResolvedValue({ ok: false, refusal: "I can't help with that.", usage: USAGE } as never);
    const { body } = await post(BODY);
    expect(plant().planted_on).toBeNull();
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "unclear", evidence: "I can't help with that.", photo_advice: "" });
    expect(body).toMatchObject({ status: "unclear", output_tokens: 300 });
  });

  it("does not fail the paid call when the expansion throws", async () => {
    answers(GOOD);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(runExpansion).mockRejectedValueOnce(new Error("expansion boom"));
    const { status, body } = await post(BODY);
    const logged = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(status).toBe(200);
    expect(body.status).toBe("estimated");
    expect(plant().planted_on).toBe("2023-12-01");
    expect(setting(`age:${PLANT}`)).toMatchObject({ status: "estimated", planted_on: "2023-12-01" });
    expect(runExpansion).toHaveBeenCalledTimes(1);
    expect(logged).toEqual(["expansion after the age estimate failed: expansion boom"]);
  });

  it("adds the call to the ledger under age", async () => {
    answers(GOOD);
    await post(BODY);
    const ledger = sharedState.settings.find((r) => String(r.key).startsWith("usage:"))?.value as { by_route?: { age?: { calls: number } } };
    expect(ledger.by_route?.age?.calls).toBe(1);
  });

  it("answers 404 for a missing plant", async () => {
    const { status } = await post({ ...BODY, age: { ...BODY.age, plant_id: "44444444-4444-4444-8444-444444444444" } });
    expect(status).toBe(404);
    expect(callJson).not.toHaveBeenCalled();
  });

  it.each([
    ["no plant_id", { images: [IMAGE], age: { photo_ids: [P1], asked_at: ASKED } }],
    ["3 photo ids", { images: [IMAGE, IMAGE], age: { plant_id: PLANT, photo_ids: [P1, P2, P1], asked_at: ASKED } }],
    ["ids differ from images", { images: [IMAGE], age: { plant_id: PLANT, photo_ids: [P1, P2], asked_at: ASKED } }],
    ["a bad asked_at", { images: [IMAGE], age: { plant_id: PLANT, photo_ids: [P1], asked_at: "yesterday" } }],
  ])("refuses %s with 400 and no call", async (_name, body) => {
    const { status } = await post(body);
    expect(status).toBe(400);
    expect(callJson).not.toHaveBeenCalled();
  });

  it("still identifies a body without age", async () => {
    vi.mocked(callJson).mockResolvedValue({ ok: true, data: { candidates: [] }, usage: USAGE, recorded: Promise.resolve() } as never);
    const { status } = await post({ images: [IMAGE] });
    expect(status).toBe(200);
    const opts = vi.mocked(callJson).mock.calls[0][0] as unknown as { rules: string };
    expect(opts.rules).toMatch(/Identify|identif/i);
    expect(opts.rules).not.toMatch(/how long this plant has been growing/);
  });
});
