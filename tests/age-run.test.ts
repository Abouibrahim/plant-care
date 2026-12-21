import { describe, expect, it } from "vitest";
import { runAgeBatch } from "../src/lib/ageRun";
import { ApiError, LostReplyError } from "../src/lib/errors";
import type { AgeResponse, AgeRow } from "../src/types";

const usage = { model: null, input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const row = (status: "estimated" | "unclear"): AgeRow => ({
  status, low_years: 1, best_years: 2, high_years: 3, planted_on: status === "estimated" ? "2024-12-01" : null,
  photo_ids: [], evidence: "", photo_advice: "", asked_at: "x", at: "x",
});
const reply = (status: "estimated" | "unclear" | "has_date"): AgeResponse =>
  (status === "has_date" ? { status, ...usage } : { status, row: row(status), ...usage }) as AgeResponse;

function deps(send: (id: string) => Promise<AgeResponse>, stopped = () => false) {
  const progress: Array<[number, string]> = [];
  return { progress, d: { send, stopped, onProgress: (n: number, id: string) => progress.push([n, id]) } };
}

describe("runAgeBatch", () => {
  it("runs one plant at a time and sorts the outcomes", async () => {
    let live = 0;
    let peak = 0;
    const answers: Record<string, AgeResponse> = { a: reply("estimated"), b: reply("unclear"), c: reply("estimated") };
    const { d, progress } = deps(async (id) => {
      live++;
      peak = Math.max(peak, live);
      await Promise.resolve();
      live--;
      return answers[id];
    });
    const s = await runAgeBatch(["a", "b", "c"], d);
    expect(peak).toBe(1);
    expect(s).toEqual({ dated: ["a", "c"], unclear: ["b"], failed: [], stoppedByNetwork: false, done: 3 });
    expect(progress).toEqual([[0, "a"], [1, "b"], [2, "c"]]);
  });

  it("stops at the first network failure and reports how many were done", async () => {
    const { d } = deps(async (id) => {
      if (id === "b") throw new Error("Failed to fetch");
      return reply("estimated");
    });
    const s = await runAgeBatch(["a", "b", "c"], d);
    expect(s.stoppedByNetwork).toBe(true);
    expect(s.done).toBe(1);
    expect(s.dated).toEqual(["a"]);
    expect(s.failed).toEqual([]);
  });

  it("counts another failure and goes on", async () => {
    const { d } = deps(async (id) => {
      if (id === "a") throw new ApiError(500, "boom");
      return reply("estimated");
    });
    const s = await runAgeBatch(["a", "b"], d);
    expect(s).toEqual({ dated: ["b"], unclear: [], failed: ["a"], stoppedByNetwork: false, done: 2 });
  });

  it("counts a lost reply as failed and goes on", async () => {
    const { d } = deps(async (id) => {
      if (id === "a") throw new LostReplyError(new ApiError(0, "Failed to fetch"));
      return reply("estimated");
    });
    const s = await runAgeBatch(["a", "b"], d);
    expect(s.stoppedByNetwork).toBe(false);
    expect(s.failed).toEqual(["a"]);
    expect(s.dated).toEqual(["b"]);
    expect(s.done).toBe(2);
  });

  it("stops before the next plant when asked", async () => {
    let stop = false;
    const sent: string[] = [];
    const { d } = deps(async (id) => {
      sent.push(id);
      stop = true;
      return reply("estimated");
    }, () => stop);
    const s = await runAgeBatch(["a", "b", "c"], d);
    expect(sent).toEqual(["a"]);
    expect(s.dated).toEqual(["a"]);
    expect(s.done).toBe(1);
  });

  it("counts has_date as neither dated nor failed", async () => {
    const { d } = deps(async () => reply("has_date"));
    const s = await runAgeBatch(["a"], d);
    expect(s).toEqual({ dated: [], unclear: [], failed: [], stoppedByNetwork: false, done: 1 });
  });
});
