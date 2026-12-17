// /api/diagnose with no plant (0.21.0): the schema and the prompt, the request's checks, and the user
// message Claude reads for a plant with no record.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeLooseContext, isLooseBody, looseRules, parseLooseRequest, whereLine } from "../api/diagnose.js";

const IMAGE = { media_type: "image/jpeg", data: "eA==" };
const ASKED = "2026-12-16T09:00:00.000Z";

describe("the schema of a diagnosis with no plant", () => {
  const plain = JSON.parse(readFileSync("prompts/diagnose.schema.json", "utf8")) as { required: string[]; properties: Record<string, unknown>; additionalProperties: boolean };
  const loose = JSON.parse(readFileSync("prompts/diagnose-anywhere.schema.json", "utf8")) as typeof plain;
  it("is the diagnosis schema with the plant's name first", () => {
    expect(loose.required).toEqual(["plant", ...plain.required]);
    const { plant, ...rest } = loose.properties;
    expect(rest).toEqual(plain.properties);
    expect(plant).toEqual({
      type: "object",
      properties: { scientific_name: { type: "string" }, common_name: { type: "string" }, confidence: { type: "number" } },
      required: ["scientific_name", "common_name", "confidence"],
      additionalProperties: false,
    });
    expect(loose.additionalProperties).toBe(false);
  });
});

describe("the instructions of a diagnosis with no plant", () => {
  const own = readFileSync("prompts/diagnose-anywhere.md", "utf8");
  const plantRules = readFileSync("prompts/diagnose.md", "utf8");
  it("are its own task and naming rules, then the Rules of the plant's diagnosis, whole", () => {
    const rules = looseRules();
    expect(rules.startsWith(own.trimEnd())).toBe(true);
    expect(rules.endsWith(plantRules.slice(plantRules.indexOf("Rules\n")))).toBe(true);
    expect(rules).not.toContain(plantRules.slice(0, plantRules.indexOf("Rules\n")).trim().split("\n")[0]);
  });
  it("name the plant first, honestly, and carry no Arabic", () => {
    expect(own).toMatch(/plant\.scientific_name/);
    expect(own).toMatch(/"unknown"/);
    expect(own).toMatch(/grower's note names the plant/);
    expect(/\p{Script=Arabic}/u.test(own)).toBe(false);
  });
});

describe("a request with no plant", () => {
  it("is told by the missing plant_id; every older build sends one", () => {
    expect(isLooseBody({ images: [IMAGE], site: "farm", asked_at: ASKED })).toBe(true);
    expect(isLooseBody({ plant_id: "p", images: [IMAGE] })).toBe(false);
    expect(isLooseBody(null)).toBe(false);
    expect(isLooseBody("text")).toBe(false);
  });
  it("is read with its note folded and cut to 500 characters, and a missing site as elsewhere", () => {
    const parsed = parseLooseRequest({ images: [IMAGE], note: `  black\n spots ${"x".repeat(600)}`, asked_at: ASKED });
    expect(parsed).toMatchObject({ site: null, asked_at: ASKED });
    expect(typeof parsed !== "string" && parsed.note.startsWith("black spots x")).toBe(true);
    expect(typeof parsed !== "string" && parsed.note.length).toBe(500);
    expect(parseLooseRequest({ images: [IMAGE], site: "backyard", asked_at: ASKED })).toMatchObject({ site: "backyard", note: "" });
  });
  it("is refused with a reason for a bad image, note, site or time", () => {
    expect(parseLooseRequest({ images: [], site: "farm", asked_at: ASKED })).toBe("Send 1 or 2 images");
    expect(parseLooseRequest({ images: [IMAGE], note: 3, asked_at: ASKED })).toBe("note must be a string");
    expect(parseLooseRequest({ images: [IMAGE], site: "garden", asked_at: ASKED })).toBe("site must be farm, backyard or null");
    expect(parseLooseRequest({ images: [IMAGE], site: "farm" })).toBe("asked_at must be an ISO time");
    expect(parseLooseRequest({ images: [IMAGE], site: "farm", asked_at: "yesterday" })).toBe("asked_at must be an ISO time");
  });
});

describe("the user message of a diagnosis with no plant", () => {
  it("says where the plant stands", () => {
    expect(whereLine("farm")).toMatch(/^Where: at the FARM/);
    expect(whereLine("backyard")).toMatch(/^Where: in the BACKYARD/);
    expect(whereLine(null)).toMatch(/away from both sites/);
  });
  it("gives the date, the place, the weather, the note and asks for the name first", () => {
    const text = describeLooseContext({ site: null, weather: null, note: "a lemon at my neighbour's", today: "2026-12-16", corrections: [] });
    expect(text.split("\n\n")).toEqual([
      "Today: 2026-12-16 (Dec).",
      whereLine(null),
      "No weather data is stored for the sites.",
      'Grower\'s note: "a lemon at my neighbour\'s"',
      "Name the plant, then diagnose what the photo shows.",
    ]);
  });
});
