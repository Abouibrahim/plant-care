// The paged readers of the Plants list and the zone move with its Undo (src/lib/db.ts) against the in-memory tables.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetState, sharedState, type QueryInfo, type Row } from "./mockdb";

const hooks: { onQuery?: (q: QueryInfo) => void } = {};

vi.mock("../src/lib/supabase", async () => {
  const { makeDb, sharedState } = await import("./mockdb");
  return { supabase: makeDb(sharedState, { onQuery: (q) => hooks.onQuery?.(q) }), PHOTOS_BUCKET: "photos", supabaseConfigured: true };
});

const { listPlants, newestPhotos, listPlantSpots, speciesPlantCounts, listDueMarks, moveToZone, undoMove } = await import("../src/lib/db");

const pad = (n: number) => String(n).padStart(5, "0");

function addSpecies(): void {
  sharedState.species.push({
    id: "sp1",
    scientific_name: "Olea europaea",
    cultivar: "Chemlali",
    common_names: { en: "Olive", fr: "Olivier", ar: "", ar_latin: "" },
    care_calendar: [{ big: "profile" }],
  });
}

function addPlants(count: number, partial: (i: number) => Row = () => ({})): void {
  for (let i = 0; i < count; i += 1) {
    sharedState.plants.push({
      id: `plant-${pad(i)}`,
      species_id: "sp1",
      tag: `T${i}`,
      site: "farm",
      zone: "",
      quantity: 1,
      lat: null,
      lng: null,
      created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
      ...partial(i),
    });
  }
}

beforeEach(() => {
  resetState(sharedState);
  hooks.onQuery = undefined;
});

describe("the paged readers", () => {
  it("listPlants returns every plant newest first, with only four fields of the species", async () => {
    addSpecies();
    addPlants(1201);
    const rows = await listPlants();
    expect(rows).toHaveLength(1201);
    expect(rows[0].id).toBe("plant-01200");
    expect(rows[1200].id).toBe("plant-00000");
    expect(new Set(rows.map((r) => r.id)).size).toBe(1201);
    expect(Object.keys(rows[0].species!).sort()).toEqual(["common_names", "cultivar", "id", "scientific_name"]);
  });

  it("newestPhotos keeps each plant's newest, also for a plant whose only photo lies past row 1,000", async () => {
    for (let i = 0; i < 1500; i += 1) {
      const lone = i === 1499;
      sharedState.photos.push({
        id: `photo-${pad(i)}`,
        // 1,499 photos share two plants and the last, oldest one belongs to a third.
        plant_id: lone ? "lone" : i % 2 ? "p1" : "p2",
        storage_path: `x/${i}.jpg`,
        // The later the row, the older the photo.
        taken_at: new Date(Date.UTC(2026, 5, 1) - i * 60_000).toISOString(),
      });
    }
    const map = await newestPhotos();
    expect([...map.keys()].sort()).toEqual(["lone", "p1", "p2"]);
    expect(map.get("p2")!.storage_path).toBe("x/0.jpg");
    expect(map.get("p1")!.storage_path).toBe("x/1.jpg");
    expect(map.get("lone")!.storage_path).toBe("x/1499.jpg");
    expect(Object.keys(map.get("p1")!).sort()).toEqual(["plant_id", "storage_path", "taken_at"]);
  });

  it("listPlantSpots and speciesPlantCounts see every plant", async () => {
    addSpecies();
    addPlants(1201);
    expect(await listPlantSpots()).toHaveLength(1201);
    expect((await speciesPlantCounts()).get("sp1")).toBe(1201);
  });

  it("listDueMarks returns the six columns of the pending tasks due by today, past 1,000 rows", async () => {
    for (let i = 0; i < 1100; i += 1) {
      sharedState.tasks.push({
        id: `task-${pad(i)}`,
        plant_id: "p1",
        type: "water",
        title: "Water",
        instruction: "x",
        due_on: "2026-11-01",
        window_end: null,
        status: "pending",
        rule_key: `k${i}`,
      });
    }
    sharedState.tasks.push({ id: "late", plant_id: "p1", type: "water", title: "Later", instruction: "", due_on: "2026-11-14", window_end: null, status: "pending", rule_key: "l" });
    sharedState.tasks.push({ id: "done", plant_id: "p1", type: "water", title: "Done", instruction: "", due_on: "2026-11-01", window_end: null, status: "done", rule_key: "d" });
    const marks = await listDueMarks("2026-11-13");
    expect(marks).toHaveLength(1100);
    expect(Object.keys(marks[0]).sort()).toEqual(["due_on", "id", "plant_id", "title", "type", "window_end"]);
    expect(marks.some((m) => m.id === "late" || m.id === "done")).toBe(false);
  });
});

describe("moveToZone", () => {
  it("sends 100 ids to a write, leaves a plant of the other site alone and returns the plants moved", async () => {
    addSpecies();
    addPlants(250, (i) => (i === 7 ? { site: "backyard" } : {}));
    const updates: QueryInfo[] = [];
    hooks.onQuery = (q) => {
      if (q.op === "update") updates.push(q);
    };
    const ids = sharedState.plants.map((p) => p.id as string);
    const r = await moveToZone([...ids, ...ids.slice(0, 5)], "farm", "  Row 9 ");
    expect(updates).toHaveLength(3);
    expect(r.error).toBeNull();
    expect(r.moved).toHaveLength(249);
    expect(r.moved).not.toContain("plant-00007");
    expect(sharedState.plants.filter((p) => p.zone === "Row 9")).toHaveLength(249);
    expect(sharedState.plants[7].zone).toBe("");
  });

  it("stops at a failed chunk and counts the chunk that landed as moved", async () => {
    addSpecies();
    addPlants(250);
    let updates = 0;
    hooks.onQuery = (q) => {
      if (q.op !== "update") return;
      updates += 1;
      if (updates === 2) throw new Error("network down");
    };
    const ids = sharedState.plants.map((p) => p.id as string);
    const r = await moveToZone(ids, "farm", "Row 1");
    expect(updates).toBe(2);
    expect(r.error?.message).toBe("network down");
    expect(r.moved.sort()).toEqual(ids.slice(0, 100));
  });

  it("returns what the successful chunks reported when the read-back fails too", async () => {
    addSpecies();
    addPlants(250);
    let updates = 0;
    hooks.onQuery = (q) => {
      if (q.op === "update") {
        updates += 1;
        if (updates === 2) throw new Error("cut");
      } else if (updates >= 2) throw new Error("still down");
    };
    const ids = sharedState.plants.map((p) => p.id as string);
    const r = await moveToZone(ids, "farm", "Row 1");
    expect(r.error?.message).toBe("cut");
    expect(r.moved.sort()).toEqual(ids.slice(0, 100));
  });
});

describe("undoMove", () => {
  it("puts each plant back in its own zone and leaves alone a plant moved elsewhere since", async () => {
    addSpecies();
    addPlants(4, (i) => ({ zone: i < 2 ? "Row 1" : "Row 2" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    const moved = await moveToZone(previous.map((p) => p.id), "farm", "Block A");
    expect(moved.moved).toHaveLength(4);
    sharedState.plants[3].zone = "Block B"; // moved elsewhere since
    const r = await undoMove(previous, "farm", "Block A");
    expect(r.error).toBeNull();
    expect(r.moved.sort()).toEqual(["plant-00000", "plant-00001", "plant-00002"]);
    expect(sharedState.plants.map((p) => p.zone)).toEqual(["Row 1", "Row 1", "Row 2", "Block B"]);
  });

  it("guards with the zone as the move wrote it, so a zone passed with outer spaces still comes back", async () => {
    addSpecies();
    addPlants(2, (i) => ({ zone: i === 0 ? "Row 1" : " row 3" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "  Pond ");
    expect(sharedState.plants.map((p) => p.zone)).toEqual(["Pond", "Pond"]);
    const updates: QueryInfo[] = [];
    hooks.onQuery = (q) => {
      if (q.op === "update") updates.push(q);
    };
    const r = await undoMove(previous, "farm", "  Pond ");
    expect(r.error).toBeNull();
    expect(updates).toHaveLength(2);
    expect(r.moved.sort()).toEqual(["plant-00000", "plant-00001"]);
    expect(sharedState.plants.map((p) => p.zone)).toEqual(["Row 1", " row 3"]);
  });

  it("brings a previous zone back with its exact spelling", async () => {
    addSpecies();
    addPlants(1, () => ({ zone: " row 3" }));
    const previous = [{ id: "plant-00000", zone: " row 3" }];
    await moveToZone(["plant-00000"], "farm", "Row 3");
    expect(sharedState.plants[0].zone).toBe("Row 3");
    await undoMove(previous, "farm", "Row 3");
    expect(sharedState.plants[0].zone).toBe(" row 3");
  });

  it("reads back after a failure and counts the plants already put back", async () => {
    addSpecies();
    addPlants(3, (i) => ({ zone: i === 0 ? "Row 1" : "Row 2" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "Block A");
    let updates = 0;
    hooks.onQuery = (q) => {
      if (q.op !== "update") return;
      updates += 1;
      if (updates === 2) throw new Error("cut");
    };
    const r = await undoMove(previous, "farm", "Block A");
    expect(r.error?.message).toBe("cut");
    expect(r.moved).toEqual(["plant-00000"]);
  });

  it("run again after an Undo that landed, lost its reply and could not read back, counts the plants that Undo put back", async () => {
    addSpecies();
    addPlants(3, (i) => ({ zone: i < 2 ? "Row 1" : " row 3" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "Pond");
    // Row 1's write lands and its reply is lost; the read-back is cut off too.
    let landed = false;
    hooks.onQuery = (q) => {
      if (q.op === "update" && !landed) {
        landed = true;
        sharedState.plants[0].zone = "Row 1";
        sharedState.plants[1].zone = "Row 1";
        throw new Error("signal timed out");
      }
      if (q.op === "select") throw new Error("still down");
    };
    const first = await undoMove(previous, "farm", "Pond");
    expect(first.error?.message).toBe("signal timed out");
    expect(first.moved).toEqual([]);

    // The connection is back: Undo again with every plant it could not account for.
    const ops: string[] = [];
    hooks.onQuery = (q) => ops.push(q.op);
    const again = await undoMove(previous, "farm", "Pond");
    expect(again.error).toBeNull();
    expect(again.moved.sort()).toEqual(["plant-00000", "plant-00001", "plant-00002"]);
    expect(sharedState.plants.map((p) => p.zone)).toEqual(["Row 1", "Row 1", " row 3"]);
    // Row 1's write matched nothing, so the two plants it passed over are read.
    expect(ops).toEqual(["update", "update", "select"]);
  });

  it("does not count a plant passed over that is now at the other site, even in a zone of its old name", async () => {
    addSpecies();
    addPlants(2, () => ({ zone: "Row 1" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "Pond");
    Object.assign(sharedState.plants[1], { site: "backyard", zone: "Row 1" }); // moved to the backyard since
    const r = await undoMove(previous, "farm", "Pond");
    expect(r.error).toBeNull();
    expect(r.moved).toEqual(["plant-00000"]);
  });

  it("returns the error of the read of the plants passed over when it fails, leaving them uncounted", async () => {
    addSpecies();
    addPlants(3, () => ({ zone: "Row 1" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "Pond");
    sharedState.plants[2].zone = "Row 7"; // moved elsewhere since
    hooks.onQuery = (q) => {
      if (q.op === "select") throw new Error("read cut");
    };
    const r = await undoMove(previous, "farm", "Pond");
    expect(r.error?.message).toBe("read cut");
    expect(r.moved.sort()).toEqual(["plant-00000", "plant-00001"]);
    expect(sharedState.plants.map((p) => p.zone)).toEqual(["Row 1", "Row 1", "Row 7"]);
  });

  it("reads nothing back when its guard matched every plant", async () => {
    addSpecies();
    addPlants(2, (i) => ({ zone: i === 0 ? "Row 1" : "Row 2" }));
    const previous = sharedState.plants.map((p) => ({ id: p.id as string, zone: p.zone as string }));
    await moveToZone(previous.map((p) => p.id), "farm", "Pond");
    const ops: string[] = [];
    hooks.onQuery = (q) => ops.push(q.op);
    const r = await undoMove(previous, "farm", "Pond");
    expect(r.error).toBeNull();
    expect(ops).toEqual(["update", "update"]);
  });
});
