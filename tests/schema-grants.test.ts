import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Supabase gives a new table or view in public no grant (its changelog 45329; docs/DECISIONS.md,
// 2026-11-16), and a relation without one answers 42501 to the app and the functions alike. These
// tests read supabase/schema.sql as text, so a table or view added without its grant fails here
// rather than on a new project.

/** The tables and views a script creates, in order. */
function created(sql: string): string[] {
  return [...sql.matchAll(/^create (?:table|(?:or replace )?view) (?:if not exists )?(\w+)/gim)].map((m) => m[1]);
}

/** For each relation a script grants on, the privileges each role gets (grants on functions left out). */
function granted(sql: string): Map<string, Map<string, Set<string>>> {
  const out = new Map<string, Map<string, Set<string>>>();
  const list = (text: string) => text.split(",").map((s) => s.trim().toLowerCase());
  for (const m of sql.matchAll(/^grant\s+([\w\s,]+?)\s+on\s+(?!function\b)([\w\s,]+?)\s+to\s+([\w\s,]+?);/gim)) {
    for (const relation of list(m[2])) {
      const roles = out.get(relation) ?? new Map<string, Set<string>>();
      out.set(relation, roles);
      for (const role of list(m[3])) {
        const privileges = roles.get(role) ?? new Set<string>();
        roles.set(role, privileges);
        for (const privilege of list(m[1])) privileges.add(privilege);
      }
    }
  }
  return out;
}

const sorted = (privileges: Set<string> | undefined) => [...(privileges ?? [])].sort();

describe("the grants of supabase/schema.sql", () => {
  const schema = readFileSync("supabase/schema.sql", "utf8");
  const relations = created(schema);
  const grants = granted(schema);

  it("finds the ten tables and the journal view", () => {
    expect(relations).toEqual([
      "species",
      "plants",
      "photos",
      "tasks",
      "push_subscriptions",
      "settings",
      "questions",
      "planting_checks",
      "weather_days",
      "owners",
      "journal",
    ]);
  });

  it("lets the signed-in app read every table and view it creates", () => {
    for (const relation of relations) expect(sorted(grants.get(relation)?.get("authenticated")), relation).toContain("select");
  });

  it("gives the app and the functions the four privileges on the nine tables", () => {
    for (const relation of relations.filter((r) => r !== "owners" && r !== "journal")) {
      for (const role of ["authenticated", "service_role"]) {
        expect(sorted(grants.get(relation)?.get(role)), `${relation} to ${role}`).toEqual(["delete", "insert", "select", "update"]);
      }
    }
  });

  it("lets the app only read owners and the journal, and grants nothing to anon", () => {
    for (const relation of ["owners", "journal"]) {
      expect([...(grants.get(relation)?.keys() ?? [])], relation).toEqual(["authenticated"]);
      expect(sorted(grants.get(relation)?.get("authenticated")), relation).toEqual(["select"]);
    }
    for (const [relation, roles] of grants) expect(roles.has("anon"), relation).toBe(false);
  });

  it("lets the signed-in app run is_owner(), which every policy calls", () => {
    expect(schema).toMatch(/^grant execute on function is_owner\(\) to authenticated;$/m);
  });

  it("reads a table without a grant as one", () => {
    const sql = "create table a (id uuid);\ncreate table b (id uuid);\ngrant select on a to authenticated;\n";
    expect(created(sql)).toEqual(["a", "b"]);
    expect(sorted(granted(sql).get("a")?.get("authenticated"))).toEqual(["select"]);
    expect(granted(sql).has("b")).toBe(false);
  });
});
