import { describe, expect, it } from "vitest";
import type { PlantListItem, PlantListSpecies, Site } from "../src/types";
import { en } from "../src/i18n/en";
import { fr } from "../src/i18n/fr";
import { hasPosition, type PinState } from "../src/lib/map";
import {
  chosenPlants,
  compareTags,
  filterPlants,
  foldText,
  isSearch,
  keptTicks,
  keptZone,
  listAfterMove,
  listAfterUndo,
  listState,
  moveZones,
  pickTally,
  plantFields,
  readStoredSort,
  readStoredZone,
  readTagsAddress,
  readTicks,
  resolveZone,
  sortPlants,
  speciesFits,
  speciesMatches,
  speciesOptions,
  tagsAddress,
  tagsOf,
  tickSummary,
  undoLeft,
  undoRecord,
  writeStoredZone,
  zoneChips,
} from "../src/lib/plantList";

function species(id: string, sci: string, en = "", cultivar = "", extra: Partial<PlantListSpecies["common_names"]> = {}): PlantListSpecies {
  return { id, scientific_name: sci, cultivar, common_names: { en, fr: "", ar: "", ar_latin: "", ...extra } };
}

let n = 0;
function plant(tag: string, site: Site, zone: string, sp: PlantListSpecies | null = null): PlantListItem {
  n += 1;
  return {
    id: `p${n}`,
    species_id: sp?.id ?? "",
    tag,
    quantity: 1,
    site,
    zone,
    lat: null,
    lng: null,
    planted_on: null,
    source: "nursery",
    rootstock: "",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    species: sp,
  } as PlantListItem;
}

const none = { speciesId: null, q: "" };

describe("foldText", () => {
  it("drops accents, harakat, tatweel and unifies letters", () => {
    expect(foldText("Pêcher")).toBe("pecher");
    expect(foldText("زَيْتُون")).toBe(foldText("زيتون"));
    expect(foldText("أ")).toBe("ا");
    expect(foldText("ة")).toBe("ه");
    expect(foldText("ى")).toBe("ي");
    expect(foldText("زيـــتون")).toBe("زيتون");
  });

  it("writes œ and æ as two letters, and reads the curly apostrophes as the straight one", () => {
    expect(foldText("Œillet")).toBe("oeillet");
    expect(foldText("Cœur de bœuf")).toBe("coeur de boeuf");
    expect(foldText("Æ æ")).toBe("ae ae");
    expect(foldText("d’Inde ‘x’")).toBe("d'inde 'x'");
  });
});

describe("filterPlants", () => {
  const olive = species("o", "Olea europaea", "Olive");
  const fig = species("f", "Ficus carica", "Fig");
  const list = [plant("A", "farm", "Row 1", olive), plant("B", "farm", "", fig), plant("C", "backyard", " row 1", olive)];
  const all = { site: "all" as const, zone: null, speciesId: null, q: "" };
  it("checks site, zone, species and query", () => {
    expect(filterPlants(list, all)).toHaveLength(3);
    expect(filterPlants(list, { ...all, site: "farm" }).map((p) => p.tag)).toEqual(["A", "B"]);
    expect(filterPlants(list, { ...all, zone: "" }).map((p) => p.tag)).toEqual(["B"]);
    expect(filterPlants(list, { ...all, zone: "row 1" }).map((p) => p.tag)).toEqual(["A", "C"]);
    expect(filterPlants(list, { ...all, speciesId: "f" }).map((p) => p.tag)).toEqual(["B"]);
    expect(filterPlants(list, { ...all, q: "OLIVE" }).map((p) => p.tag)).toEqual(["A", "C"]);
  });
  it("finds a French name without its accent", () => {
    const p = plant("PE-1", "farm", "", species("s", "Prunus persica", "Peach", "", { fr: "Pêcher" }));
    expect(filterPlants([p], { ...all, q: "pecher" })).toEqual([p]);
    expect(filterPlants([p], { ...all, q: "" })).toEqual([p]);
    expect(filterPlants([p], { ...all, q: "xyz" })).toEqual([]);
  });
  it("finds a name written with œ or a curly apostrophe, and a query with a stray mark after a space", () => {
    const marigold = plant("TG-1", "backyard", "", species("t", "Tagetes patula", "French marigold", "", { fr: "Œillet d’Inde" }));
    const peach = plant("PE-2", "farm", "", species("s", "Prunus persica", "Peach", "", { fr: "Pêcher", ar: "خوخ" }));
    const both = [marigold, peach];
    expect(filterPlants(both, { ...all, q: "oeillet" })).toEqual([marigold]);
    expect(filterPlants(both, { ...all, q: "OEILLET D'INDE" })).toEqual([marigold]);
    expect(filterPlants(both, { ...all, q: "pecher َ" })).toEqual([peach]);
    expect(filterPlants(both, { ...all, q: "خوخ ـ" })).toEqual([peach]);
  });
  it("finds a cultivar, which the cards and the Species picker show", () => {
    const chemlali = plant("OL-1", "farm", "Row 3", species("c", "Olea europaea", "Olive", "Chemlali"));
    const chetoui = plant("OL-2", "farm", "Row 3", species("t", "Olea europaea", "Olive", "Chétoui"));
    const both = [chemlali, chetoui];
    expect(filterPlants(both, { ...all, q: "chemlali" })).toEqual([chemlali]);
    expect(filterPlants(both, { ...all, q: "CHEM" })).toEqual([chemlali]);
    expect(filterPlants(both, { ...all, q: "chetoui" })).toEqual([chetoui]);
    expect(filterPlants(both, { ...all, q: "olive" })).toEqual(both);
    // The chips and the picker count through the same rule.
    expect(listState(both, null, { site: "farm", zone: null, speciesId: null, q: "chemlali" }).options.map((o) => `${o.label} (${o.count})`)).toEqual(["Olive 'Chemlali' (1)"]);
  });
});

describe("isSearch", () => {
  it("is a query that still holds something once folded and trimmed, as filterPlants reads it", () => {
    expect(isSearch("ol")).toBe(true);
    expect(isSearch(" ol ")).toBe(true);
    expect(isSearch("")).toBe(false);
    expect(isSearch("   ")).toBe(false);
    // A lone vowel mark or tatweel folds to nothing: the list is not narrowed, so it is no search.
    expect(isSearch("َ")).toBe(false);
    expect(isSearch("ـ")).toBe(false);
    expect(isSearch(" ـَ ")).toBe(false);
    const p = plant("PE-9", "farm", "");
    expect(filterPlants([p], { site: "all", zone: null, speciesId: null, q: "ـ" })).toEqual([p]);
  });
});

describe("plantFields", () => {
  it("folds a plant's fields once and keeps them with the plant", () => {
    const p = plant("PE-1", "farm", " Pond ", species("s", "Prunus persica", "Peach", "Bénédicte", { fr: "Pêcher", ar: "خَوخ", ar_latin: "Khoukh" }));
    const fields = plantFields(p);
    expect(fields).toEqual(["pe-1", " pond ", "peach", "pecher", "خوخ", "khoukh", "prunus persica", "benedicte"]);
    expect(plantFields(p)).toBe(fields);
    // Another plant object, even one equal to it, is folded on its own.
    expect(plantFields({ ...p })).not.toBe(fields);
    expect(plantFields({ ...p })).toEqual(fields);
  });
});

describe("zoneChips", () => {
  const olive = species("o", "Olea europaea", "Olive");
  const fig = species("f", "Ficus carica", "Fig");
  const farm = [
    plant("1", "farm", "Row 3", olive),
    plant("2", "farm", " row 3", fig),
    plant("3", "farm", "Row 1", olive),
    plant("4", "farm", "Pond", olive),
    plant("5", "farm", "", olive),
  ];
  it("lists the listed zones, then others A to Z, then No zone", () => {
    const chips = zoneChips(farm, "farm", ["Row 1", "Row 3"], none);
    expect(chips[0].zone).toBeNull();
    expect(chips.slice(1).map((c) => c.label)).toEqual(["Row 1", "Row 3", "Pond", "No zone"]);
    expect(chips.find((c) => c.zone === "row 3")?.count).toBe(2);
    expect(chips.find((c) => c.zone === "")?.count).toBe(1);
  });
  it("counts follow the species while the chips stay", () => {
    const chips = zoneChips(farm, "farm", ["Row 1", "Row 3"], { speciesId: "f", q: "" });
    expect(chips).toHaveLength(5);
    expect(chips.find((c) => c.zone === "row 3")?.count).toBe(1);
    expect(chips.find((c) => c.zone === "row 1")?.count).toBe(0);
  });
  it("goes A to Z when the list could not be read", () => {
    const chips = zoneChips(farm, "farm", null, none);
    expect(chips.slice(1, 4).map((c) => c.label)).toEqual(["Pond", "Row 1", "Row 3"]);
  });
  it("is empty when no plant at the site is zoned", () => {
    expect(zoneChips([plant("x", "farm", "", olive), plant("y", "backyard", "Z", olive)], "farm", [], none)).toEqual([]);
  });
});

describe("the choices that still apply", () => {
  const olive = species("o", "Olea europaea", "Olive", "Chemlali");
  const fig = species("f", "Ficus carica", "Fig");
  const farm = [
    plant("OL-1", "farm", "Row 3", olive),
    plant("OL-2", "farm", " row 3", olive),
    plant("FIG-1", "farm", " row 3", fig),
    plant("OL-3", "farm", "Row 1", olive),
    plant("FIG-2", "farm", "Pond", fig),
    plant("FIG-3", "farm", "", fig),
    plant("BY-1", "backyard", "", fig),
  ];
  const listed = { farm: ["Row 1", "Row 3"], backyard: [] };

  it("keeps a zone only while a chip of the site carries it", () => {
    expect(keptZone(farm, "farm", "row 3")).toBe("row 3");
    expect(keptZone(farm, "farm", "")).toBe("");
    expect(keptZone(farm, "farm", "barn")).toBeNull();
    expect(keptZone(farm, "farm", null)).toBeNull();
    expect(keptZone(farm, "all", "row 3")).toBeNull();
    // No backyard plant has a zone, so the backyard has no chips, No zone included.
    expect(keptZone(farm, "backyard", "")).toBeNull();
  });

  it("fits a species to a site and zone whatever the search", () => {
    expect(speciesFits(farm, "farm", "row 3", "o")).toBe(true);
    expect(speciesFits(farm, "farm", "pond", "o")).toBe(false);
    expect(speciesFits(farm, "backyard", null, "o")).toBe(false);
    expect(speciesFits(farm, "farm", "pond", null)).toBe(true);
  });

  it("drops a kept zone and a species that no longer apply", () => {
    expect(listState(farm, listed, { site: "farm", zone: "barn", speciesId: "o", q: "" }).filter).toEqual({ site: "farm", zone: null, speciesId: "o", q: "" });
    expect(listState(farm, listed, { site: "farm", zone: "pond", speciesId: "o", q: "" }).filter).toEqual({ site: "farm", zone: "pond", speciesId: null, q: "" });
    expect(listState(farm, listed, { site: "all", zone: "pond", speciesId: null, q: "" }).filter.zone).toBeNull();
  });

  it("counts on each chip what a tap on it shows, a species dropped there included", () => {
    const choice = { site: "farm" as const, zone: null, speciesId: "o", q: "" };
    const state = listState(farm, listed, choice);
    expect(state.chips.map((c) => [c.label, c.count])).toEqual([
      ["All zones", 3],
      ["Row 1", 1],
      ["Row 3", 2],
      ["Pond", 1],
      ["No zone", 1],
    ]);
    for (const chip of state.chips) expect(listState(farm, listed, { ...choice, zone: chip.zone }).shown).toHaveLength(chip.count);
    expect(state.shown.map((p) => p.tag)).toEqual(["OL-1", "OL-2", "OL-3"]);
  });

  it("marks the chips where a tap drops the species picked, never All zones", () => {
    const picked = listState(farm, listed, { site: "farm", zone: null, speciesId: "o", q: "" });
    expect(picked.chips.map((c) => [c.label, c.count, c.dropsSpecies])).toEqual([
      ["All zones", 3, false],
      ["Row 1", 1, false],
      ["Row 3", 2, false],
      ["Pond", 1, true],
      ["No zone", 1, true],
    ]);
    // A marked chip's tap shows the whole zone, with the species dropped.
    for (const chip of picked.chips.filter((c) => c.dropsSpecies)) {
      const after = listState(farm, listed, { site: "farm", zone: chip.zone, speciesId: "o", q: "" });
      expect(after.filter.speciesId).toBeNull();
      expect(after.shown).toHaveLength(chip.count);
    }
    // With no species picked, or a species that fits every zone, no chip is marked.
    expect(listState(farm, listed, { site: "farm", zone: null, speciesId: null, q: "" }).chips.some((c) => c.dropsSpecies)).toBe(false);
    expect(listState(farm, listed, { site: "farm", zone: "row 3", speciesId: "f", q: "" }).chips.map((c) => c.dropsSpecies)).toEqual([false, true, false, false, false]);
  });

  it("counts the plants without a position alone while the No position list shows", () => {
    const at = (p: PlantListItem): PlantListItem => ({ ...p, lat: 36.68, lng: 10.56 });
    const mixed = [at(farm[0]), farm[1], farm[2], at(farm[3]), farm[4], at(farm[5]), farm[6]];
    const unplaced = mixed.filter((p) => !hasPosition(p));
    const choice = { site: "farm" as const, zone: null, speciesId: null, q: "" };
    const state = listState(unplaced, listed, choice);
    // Row 1's only plant and the unzoned fig have a position: no chip for them.
    expect(state.chips.map((c) => [c.label, c.count])).toEqual([
      ["All zones", 3],
      ["Row 3", 2],
      ["Pond", 1],
    ]);
    for (const chip of state.chips) expect(listState(unplaced, listed, { ...choice, zone: chip.zone }).shown).toHaveLength(chip.count);
    expect(state.options).toEqual([
      { id: "f", label: "Fig", count: 2 },
      { id: "o", label: "Olive 'Chemlali'", count: 1 },
    ]);
    for (const option of state.options) expect(listState(unplaced, listed, { ...choice, speciesId: option.id }).shown).toHaveLength(option.count);
    // A kept zone with no plant left in the list reads as All zones there.
    expect(listState(unplaced, listed, { ...choice, zone: "row 1" }).filter.zone).toBeNull();
  });

  it("keeps the picked species among the options while the search hides its plants", () => {
    const state = listState(farm, listed, { site: "farm", zone: null, speciesId: "o", q: " fig " });
    expect(state.filter.speciesId).toBe("o");
    expect(state.shown).toEqual([]);
    expect(state.options).toEqual([
      { id: "f", label: "Fig", count: 3 },
      { id: "o", label: "Olive 'Chemlali'", count: 0 },
    ]);
  });

  it("has no chips with every site", () => {
    const state = listState(farm, listed, { site: "all", zone: null, speciesId: null, q: "" });
    expect(state.chips).toEqual([]);
    expect(state.shown).toHaveLength(7);
  });
});

describe("speciesOptions", () => {
  const f = { site: "all" as const, zone: null, q: "" };
  it("names cultivars", () => {
    const list = [
      plant("1", "farm", "", species("a", "Olea europaea", "Olive", "Chemlali")),
      plant("2", "farm", "", species("b", "Olea europaea", "Olive", "Chetoui")),
      plant("3", "farm", "", species("b", "Olea europaea", "Olive", "Chetoui")),
    ];
    expect(speciesOptions(list, f)).toEqual([
      { id: "a", label: "Olive 'Chemlali'", count: 1 },
      { id: "b", label: "Olive 'Chetoui'", count: 2 },
    ]);
  });
  it("tells equal labels apart by scientific name", () => {
    const list = [plant("1", "farm", "", species("a", "Ficus carica", "Fig")), plant("2", "farm", "", species("b", "Ficus palmata", "Fig")), plant("3", "farm", "", null)];
    expect(speciesOptions(list, f).map((o) => o.label)).toEqual(["Fig (Ficus carica)", "Fig (Ficus palmata)"]);
  });
});

describe("sortPlants", () => {
  const ctx = { listed: null, due: null };
  it("sorts tags naturally and leaves newest alone", () => {
    const list = [plant("OL-10", "farm", ""), plant("OL-2", "farm", "")];
    expect(sortPlants(list, "tag", ctx).map((p) => p.tag)).toEqual(["OL-2", "OL-10"]);
    expect(sortPlants(list, "newest", ctx)).toEqual(list);
    expect(sortPlants(list, "newest", ctx)).not.toBe(list);
  });
  it("sorts by zone: listed order, then A to Z, then none", () => {
    const list = [
      plant("a", "farm", ""),
      plant("b", "farm", "Pond"),
      plant("c", "farm", "Row 3"),
      plant("d", "farm", "Barn"),
      plant("e", "farm", "row 1"),
      plant("f", "backyard", "Row 1"),
    ];
    const out = sortPlants(list, "zone", { listed: { farm: ["Row 1", "Row 3"], backyard: [] }, due: null });
    expect(out.map((p) => p.tag)).toEqual(["e", "c", "d", "b", "a", "f"]);
  });
  it("sorts by zone in the Settings order whatever the spelling, ties on the tag, each site by its own list", () => {
    const list = [
      plant("OL-10", "farm", "Row 3"),
      plant("OL-2", "farm", " row 3"),
      plant("FIG-1", "farm", "Pond"),
      plant("OL-3", "farm", "ROW 1"),
      plant("OL-1", "farm", "Row 1"),
      plant("AP-2", "farm", "barn"),
      plant("AP-1", "farm", "Barn "),
      plant("ZZ-1", "farm", "Annex"),
      plant("NO-2", "farm", " "),
      plant("NO-1", "farm", ""),
      plant("BY-2", "backyard", "Row 3"),
      plant("BY-1", "backyard", "Pond"),
      plant("BY-3", "backyard", "Wall"),
    ];
    // The farm lists Row 3 before Row 1 (not A to Z), twice under two spellings: the first place counts.
    // Pond is listed for the backyard alone, so it is an unlisted zone at the farm.
    const listed = { farm: ["Row 3", "Row 1", "row 3 ", "Shed"], backyard: ["Wall", "Pond"] };
    const out = sortPlants(list, "zone", { listed, due: null });
    expect(out.map((p) => p.tag)).toEqual(["OL-2", "OL-10", "OL-1", "OL-3", "ZZ-1", "AP-1", "AP-2", "FIG-1", "NO-1", "NO-2", "BY-3", "BY-1", "BY-2"]);
    // With no list read, every zone is unlisted: A to Z, then no zone.
    expect(sortPlants(list, "zone", { listed: null, due: null }).map((p) => p.tag)).toEqual([
      "ZZ-1", "AP-1", "AP-2", "FIG-1", "OL-1", "OL-3", "OL-2", "OL-10", "NO-1", "NO-2", "BY-1", "BY-2", "BY-3",
    ]);
    expect(list.map((p) => p.tag)[0]).toBe("OL-10");
  });
  it("sorts by what is due", () => {
    const list = [plant("a", "farm", ""), plant("b", "farm", ""), plant("c", "farm", ""), plant("d", "farm", ""), plant("e", "farm", "")];
    const due = new Map<string, PinState>([
      [list[3].id, "overdue"],
      [list[2].id, "today"],
      [list[4].id, "open"],
    ]);
    expect(sortPlants(list, "due", { listed: null, due }).map((p) => p.tag)).toEqual(["d", "c", "e", "a", "b"]);
    const byTag = sortPlants(list, "tag", ctx).map((p) => p.tag);
    expect(sortPlants(list, "due", ctx).map((p) => p.tag)).toEqual(byTag);
  });
});

describe("compareTags", () => {
  it("orders tags as localeCompare with numeric did, numbers as numbers", () => {
    const tags = ["OL-10", "OL-2", "ol-3", "FIG-02", "FIG-1", "FIG-4", "CH-10", "Ch-2", "CH-1", "PÊ-1", "PE-1", "OL-2b", "", "10", "9"];
    const before = [...tags].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    expect([...tags].sort(compareTags)).toEqual(before);
    expect(compareTags("OL-2", "OL-10")).toBeLessThan(0);
    expect(compareTags("OL-10", "OL-10")).toBe(0);
  });
});

describe("the address", () => {
  it("writes and reads a filter", () => {
    const f = { site: "farm" as const, zone: "", speciesId: "s1", q: "ol" };
    expect(tagsAddress(f, null)).toBe("site=farm&q=ol&nozone=1&species=s1");
    expect(readTagsAddress(new URLSearchParams(tagsAddress(f, null)))).toEqual({ filter: f, ids: null });
    const g = { site: "all" as const, zone: "row 3", speciesId: null, q: "" };
    expect(readTagsAddress(new URLSearchParams(tagsAddress(g, null))).filter).toEqual(g);
  });
  it("writes ids alone", () => {
    expect(tagsAddress({ site: "farm", zone: "x", speciesId: "s", q: "q" }, ["a", "b"])).toBe("ids=a,b");
    expect(readTagsAddress(new URLSearchParams("ids=a,b")).ids).toEqual(["a", "b"]);
  });
  it("reads oddities quietly", () => {
    expect(readTagsAddress(new URLSearchParams("site=moon")).filter.site).toBe("all");
    expect(readTagsAddress(new URLSearchParams("zone=x&nozone=1")).filter.zone).toBe("");
    expect(readTagsAddress(new URLSearchParams("zone=")).filter.zone).toBeNull();
  });
  it("reads a zone as the list keys it, however the address spells it", () => {
    expect(readTagsAddress(new URLSearchParams("site=farm&zone=Row%203")).filter.zone).toBe("row 3");
    expect(readTagsAddress(new URLSearchParams("zone=%20ROW%203%20")).filter.zone).toBe("row 3");
    expect(readTagsAddress(new URLSearchParams("zone=%20%20")).filter.zone).toBeNull();
    expect(readTagsAddress(new URLSearchParams("zone=Row%203&nozone=1")).filter.zone).toBe("");
    // The sheet then prints every spelling of the zone, as the list's chip shows them.
    const farm = [plant("A", "farm", "Row 3"), plant("B", "farm", " row 3"), plant("C", "farm", "Row 4")];
    expect(filterPlants(farm, readTagsAddress(new URLSearchParams("site=farm&zone=Row%203")).filter).map((p) => p.tag)).toEqual(["A", "B"]);
  });
});

describe("stored choices", () => {
  it("reads and writes the zone per site", () => {
    expect(readStoredZone("not json", "farm")).toBeNull();
    expect(readStoredZone(null, "farm")).toBeNull();
    expect(readStoredZone('{"farm":5}', "farm")).toBeNull();
    expect(readStoredZone('{"farm":""}', "farm")).toBe("");
    const raw = writeStoredZone('{"backyard":"a"}', "farm", "row 1");
    expect(readStoredZone(raw, "farm")).toBe("row 1");
    expect(readStoredZone(raw, "backyard")).toBe("a");
    expect(readStoredZone(writeStoredZone("garbage", "farm", null), "farm")).toBeNull();
  });
  it("reads the sort", () => {
    expect(readStoredSort("price")).toBe("newest");
    expect(readStoredSort(null)).toBe("newest");
    expect(readStoredSort("due")).toBe("due");
  });
  it("reads ticks", () => {
    expect(readTicks('{"site":"moon","ids":[]}')).toBeNull();
    expect(readTicks('{"site":"farm","ids":[1]}')).toBeNull();
    expect(readTicks("nope")).toBeNull();
    expect(readTicks('{"site":"farm","ids":["a"]}')).toEqual({ site: "farm", ids: ["a"] });
  });
  it("sums ticks", () => {
    const shown = [plant("a", "farm", ""), plant("b", "farm", "")];
    const ticks = { site: "farm" as const, ids: [shown[0].id, shown[1].id, "gone"] };
    expect(tickSummary(ticks, shown)).toEqual({ chosen: 3, notShown: 1, allShownTicked: true });
    expect(tickSummary({ site: "farm", ids: [shown[0].id] }, shown)).toEqual({ chosen: 1, notShown: 0, allShownTicked: false });
    expect(tickSummary(ticks, []).allShownTicked).toBe(false);
  });
  it("keeps the ticks of plants still in the list at Choose's site, each once, in the order ticked", () => {
    const list = [plant("a", "farm", ""), plant("b", "backyard", ""), plant("c", "farm", "")];
    const ticks = { site: "farm" as const, ids: [list[2].id, "gone", list[1].id, list[2].id, list[0].id] };
    expect(keptTicks(ticks, list)).toEqual({ site: "farm", ids: [list[2].id, list[0].id] });
    expect(keptTicks({ site: "backyard", ids: [list[0].id] }, list)).toEqual({ site: "backyard", ids: [] });
  });
});

describe("the Move sheet's zones", () => {
  const olive = species("o", "Olea europaea", "Olive");
  const farm = [
    plant("1", "farm", " row 3", olive),
    plant("2", "farm", "Row 3", olive),
    plant("3", "farm", "pond ", olive),
    plant("4", "farm", "", olive),
    plant("5", "farm", "Barn", olive),
    plant("6", "backyard", "Terrace", olive),
  ];
  it("offers the site's listed zones in their order, even with no plant, then the zones on its plants A to Z, one spelling each", () => {
    expect(moveZones(farm, "farm", ["Row 3", " Row 1", "row 3", ""])).toEqual(["Row 3", "Row 1", "Barn", "pond"]);
    expect(moveZones(farm, "backyard", [])).toEqual(["Terrace"]);
  });
  it("offers the zones on the plants A to Z, first spelling met, when the list could not be read", () => {
    expect(moveZones(farm, "farm", null)).toEqual(["Barn", "pond", "row 3"]);
  });
  it("gives a typed zone the spelling of an existing one, and a blank one nothing", () => {
    const zones = ["Row 3", "Barn"];
    expect(resolveZone("  row 3 ", zones)).toBe("Row 3");
    expect(resolveZone("BARN", zones)).toBe("Barn");
    expect(resolveZone(" Shed ", zones)).toBe("Shed");
    expect(resolveZone("   ", zones)).toBe("");
  });
});

describe("the move's arithmetic", () => {
  const idsOf = (list: PlantListItem[]) => list.map((p) => p.id);

  it("counts the ticked plants the list holds, in the order ticked, and none while the list is unread", () => {
    const list = [plant("A", "farm", "Row 1"), plant("B", "farm", "Row 1"), plant("C", "farm", " row 3")];
    const ticks = { site: "farm" as const, ids: [list[2].id, "gone", list[0].id] };
    expect(idsOf(chosenPlants(ticks, list))).toEqual([list[2].id, list[0].id]);
    // Still loading, or its read failed: the ticks are kept, and nothing can be moved or printed.
    expect(chosenPlants(ticks, [])).toEqual([]);
    expect(chosenPlants({ site: "farm", ids: [] }, list)).toEqual([]);
  });

  it("names plants by their tags in tag order, leaving out an id the list does not hold", () => {
    const list = [plant("OL-10", "farm", ""), plant("OL-2", "farm", ""), plant("CT-1", "farm", "")];
    expect(tagsOf(list, [list[0].id, "gone", list[1].id, list[2].id])).toEqual(["CT-1", "OL-2", "OL-10"]);
    expect(tagsOf(list, [])).toEqual([]);
  });

  it("adds up the plants moved by picks of one zone, in the order chosen, and starts afresh with another zone", () => {
    const chosen = ["a", "b", "c"];
    const first = pickTally(chosen, null, "Row 4", ["b"]);
    expect(first).toEqual({ moved: ["b"], failed: ["a", "c"] });
    // Try again, cut off before its read-back: it reports only the plant it moved itself.
    const again = pickTally(chosen, { zone: "Row 4", movedIds: first.moved }, "Row 4", ["a"]);
    expect(again).toEqual({ moved: ["a", "b"], failed: ["c"] });
    expect(pickTally(chosen, { zone: "Row 4", movedIds: again.moved }, "Pond", ["c"])).toEqual({ moved: ["c"], failed: ["a", "b"] });
    // An id the write reports that was not chosen counts for nothing.
    expect(pickTally(chosen, null, "Row 4", ["x", "c", "a", "b"])).toEqual({ moved: ["a", "b", "c"], failed: [] });
  });

  it("records for Undo each moved plant's zone before the sheet opened, with its exact spelling", () => {
    const session = {
      site: "farm" as const,
      before: new Map([
        ["a", " row 3"],
        ["b", "Row 1"],
        ["c", ""],
      ]),
      chipBefore: "row 1",
    };
    expect(undoRecord(session, "Pond", ["a", "c"])).toEqual({
      site: "farm",
      zone: "Pond",
      previous: [
        { id: "a", zone: " row 3" },
        { id: "c", zone: "" },
      ],
      chipBefore: "row 1",
    });
  });

  it("keeps the plants an Undo did not put back, each with its zone before", () => {
    const previous = [
      { id: "a", zone: " row 3" },
      { id: "b", zone: "Row 1" },
      { id: "c", zone: "" },
    ];
    expect(undoLeft(previous, ["b"])).toEqual([
      { id: "a", zone: " row 3" },
      { id: "c", zone: "" },
    ]);
    expect(undoLeft(previous, ["c", "a", "b"])).toEqual([]);
  });

  it("patches the list as a move left it: a new object for each plant whose zone changed, the others as they were", () => {
    const list = [plant("A", "farm", "Row 1"), plant("B", "farm", "Pond"), plant("C", "farm", "Row 2")];
    expect(plantFields(list[0])).toContain("row 1");
    const after = listAfterMove(list, [list[0].id, list[1].id], "Pond");
    expect(after.map((p) => p.zone)).toEqual(["Pond", "Pond", "Row 2"]);
    expect(after[0]).not.toBe(list[0]);
    expect(list[0].zone).toBe("Row 1");
    expect(after[1]).toBe(list[1]);
    expect(after[2]).toBe(list[2]);
    // Folded afresh, so a search finds the plant by its new zone.
    expect(plantFields(after[0])).toContain("pond");
  });

  it("patches the list as an Undo left it: the plants back hold their zone before, the others stay", () => {
    const list = [plant("A", "farm", "Pond"), plant("B", "farm", "Pond"), plant("C", "farm", "Pond")];
    const previous = [
      { id: list[0].id, zone: " row 3" },
      { id: list[1].id, zone: "Row 1" },
    ];
    const after = listAfterUndo(list, previous, [list[0].id]);
    expect(after.map((p) => p.zone)).toEqual([" row 3", "Pond", "Pond"]);
    expect(after[0]).not.toBe(list[0]);
    expect(after[1]).toBe(list[1]);
    expect(after[2]).toBe(list[2]);
  });
});

describe("the Move's words", () => {
  it("name the zone a failed move was writing, for one plant or several", () => {
    expect(en.plants.notMoved(3, "Row 4", "CH-1, CH-2, CT-2")).toBe("3 plants could not be moved to Row 4: CH-1, CH-2, CT-2");
    expect(en.plants.notMoved(1, "Row 4", "OL-3")).toBe("1 plant could not be moved to Row 4: OL-3");
    expect(fr.plants.notMoved(3, "Row 4", "CH-1, CH-2, CT-2")).toBe("3 plantes n'ont pas pu être déplacées vers Row 4 : CH-1, CH-2, CT-2");
    expect(fr.plants.notMoved(1, "Row 4", "OL-3")).toBe("1 plante n'a pas pu être déplacée vers Row 4 : OL-3");
  });

  it("say the plants may not have moved when the table could not be read after a cut write", () => {
    expect(en.plants.maybeNotMoved(3, "Row 4", "CH-1, CH-2, CT-2")).toBe("3 plants may not have moved to Row 4: CH-1, CH-2, CT-2");
    expect(en.plants.maybeNotMoved(1, "Row 4", "OL-3")).toBe("1 plant may not have moved to Row 4: OL-3");
    expect(fr.plants.maybeNotMoved(3, "Row 4", "CH-1, CH-2, CT-2")).toBe("3 plantes n'ont peut-être pas été déplacées vers Row 4 : CH-1, CH-2, CT-2");
    expect(fr.plants.maybeNotMoved(1, "Row 4", "OL-3")).toBe("1 plante n'a peut-être pas été déplacée vers Row 4 : OL-3");
  });

  it("have sentences of their own for a move to No zone, which is passed as the empty zone", () => {
    expect(en.plants.moved(3, "Row 4")).toBe("3 plants moved to Row 4");
    expect(en.plants.moved(3, "")).toBe("3 plants now have no zone");
    expect(en.plants.moved(1, "")).toBe("1 plant now has no zone");
    expect(fr.plants.moved(3, "Row 4")).toBe("3 plantes déplacées vers Row 4");
    expect(fr.plants.moved(3, "")).toBe("3 plantes sont maintenant sans zone");
    expect(fr.plants.moved(1, "")).toBe("1 plante est maintenant sans zone");

    expect(en.plants.notMoved(2, "", "OL-2, OL-3")).toBe("2 plants could not be taken out of their zone: OL-2, OL-3");
    expect(en.plants.notMoved(1, "", "OL-3")).toBe("1 plant could not be taken out of its zone: OL-3");
    expect(fr.plants.notMoved(2, "", "OL-2, OL-3")).toBe("2 plantes n'ont pas pu être retirées de leur zone : OL-2, OL-3");
    expect(fr.plants.notMoved(1, "", "OL-3")).toBe("1 plante n'a pas pu être retirée de sa zone : OL-3");

    expect(en.plants.maybeNotMoved(2, "", "OL-2, OL-3")).toBe("2 plants may still be in their zone: OL-2, OL-3");
    expect(en.plants.maybeNotMoved(1, "", "OL-3")).toBe("1 plant may still be in its zone: OL-3");
    expect(fr.plants.maybeNotMoved(2, "", "OL-2, OL-3")).toBe("2 plantes sont peut-être encore dans leur zone : OL-2, OL-3");
    expect(fr.plants.maybeNotMoved(1, "", "OL-3")).toBe("1 plante est peut-être encore dans sa zone : OL-3");
    for (const table of [en, fr]) {
      for (const line of [table.plants.moved(2, ""), table.plants.notMoved(2, "", "X"), table.plants.maybeNotMoved(2, "", "X")]) expect(line).not.toContain(table.plants.noZone);
    }
  });

  it("say one plant or several are not back in their zone", () => {
    expect(en.plants.notBack(1, "OL-3")).toBe("Not back in its zone: OL-3");
    expect(en.plants.notBack(2, "OL-3, OL-4")).toBe("Not back in their zone: OL-3, OL-4");
    expect(fr.plants.notBack(1, "OL-3")).toBe("Pas revenue dans sa zone : OL-3");
    expect(fr.plants.notBack(2, "OL-3, OL-4")).toBe("Pas revenues dans leur zone : OL-3, OL-4");
  });

  it("list the chosen plants not shown, the French agreeing with their number", () => {
    expect(en.plants.notShownTags(1, "CT-2")).toBe("Not shown: CT-2");
    expect(en.plants.notShownTags(2, "CT-2, CT-3")).toBe("Not shown: CT-2, CT-3");
    expect(fr.plants.notShownTags(1, "CT-2")).toBe("Non affichée : CT-2");
    expect(fr.plants.notShownTags(2, "CT-2, CT-3")).toBe("Non affichées : CT-2, CT-3");
  });
});

describe("speciesMatches", () => {
  const peach = species("p", "Prunus persica", "Peach", "", { fr: "Pêcher", ar: "خَوخ", ar_latin: "Khoukh" });
  const olive = species("o", "Olea europaea", "Olive", "Chemlali", { fr: "Olivier", ar: "زيتون", ar_latin: "Zitoun" });

  it("finds cultivars and Arabic names with harakat", () => {
    expect(speciesMatches(species("a", "Olea europaea", "Olive", "Chemlali"), "chemlali")).toBe(true);
    expect(speciesMatches(species("a", "Olea europaea", "Olive", "", { ar: "زَيْتُون" }), "زيتون")).toBe(true);
    expect(speciesMatches(species("a", "Olea europaea", "Olive"), "fig")).toBe(false);
  });

  it("finds a French name without its accent, and only the species that hold it", () => {
    expect(speciesMatches(peach, "pecher")).toBe(true);
    expect(speciesMatches(peach, "PÊCH")).toBe(true);
    expect(speciesMatches(olive, "pecher")).toBe(false);
  });

  it("finds the Arabic in Latin letters and the scientific name, whatever the case", () => {
    expect(speciesMatches(peach, "khoukh")).toBe(true);
    expect(speciesMatches(olive, "ZITOUN")).toBe(true);
    expect(speciesMatches(peach, "PERSICA")).toBe(true);
    expect(speciesMatches(olive, "persica")).toBe(false);
  });

  it("ignores the query's outer spaces", () => {
    expect(speciesMatches(peach, "  pecher  ")).toBe(true);
    expect(speciesMatches(olive, " chemlali ")).toBe(true);
  });

  it("lets every species through on an empty or blank query", () => {
    expect(speciesMatches(peach, "")).toBe(true);
    expect(speciesMatches(peach, "   ")).toBe(true);
    expect(speciesMatches(olive, "\t ")).toBe(true);
  });

  it("finds the English name, when no other field holds the query", () => {
    expect(speciesMatches(peach, "each")).toBe(true);
    expect(speciesMatches(olive, "each")).toBe(false);
  });

  it("finds œ typed as oe, in a French name or a cultivar", () => {
    const marigold = species("t", "Tagetes patula", "French marigold", "", { fr: "Œillet d'Inde" });
    const tomato = species("c", "Solanum lycopersicum", "Tomato", "Cœur de bœuf");
    expect(speciesMatches(marigold, "oeillet")).toBe(true);
    expect(speciesMatches(tomato, "coeur")).toBe(true);
    expect(speciesMatches(tomato, "BOEUF")).toBe(true);
    expect(speciesMatches(olive, "oeillet")).toBe(false);
  });

  it("reads a curly apostrophe as the straight one a keyboard types, either way round", () => {
    const curly = species("t", "Tagetes patula", "French marigold", "", { fr: "Œillet d’Inde" });
    const straight = species("t", "Tagetes patula", "French marigold", "", { fr: "Œillet d'Inde" });
    expect(speciesMatches(curly, "d'inde")).toBe(true);
    expect(speciesMatches(straight, "d’inde")).toBe(true);
  });

  it("folds the query before trimming it, so a stray mark after a space still finds", () => {
    expect(speciesMatches(peach, "pecher َ")).toBe(true);
    expect(speciesMatches(peach, "خوخ ـ")).toBe(true);
    expect(speciesMatches(olive, "pecher َ")).toBe(false);
  });
});
