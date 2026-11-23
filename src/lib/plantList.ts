// The Plants list's pure rules (Phase 19): the filter, the zone chips, the species choices, the sorts, the
// address the tag sheet is opened with, the choices kept on the phone, and Choose's ticks with the arithmetic
// of a move and its Undo.
import type { PlantListItem, PlantListSpecies, Site, ZoneLists } from "../types";
import { zoneKey } from "./batches";
import type { PinState } from "./map";

/**
 * Text as compared in a search: case, accents, Arabic vowel marks and tatweel ignored, a few letter forms unified.
 * œ and æ, which have no accent to drop, are written as two letters, as a keyboard types them ("oeillet" finds
 * "Œillet"), and the curly apostrophes a profile may hold read as the straight one.
 */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[‘’]/g, "'")
    .replace(/ـ/g, "")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[أإآ]/g, "ا");
}

const SITES: Site[] = ["farm", "backyard"];

function isSite(value: unknown): value is Site {
  return value === "farm" || value === "backyard";
}

export type SiteChoice = "all" | Site;
/** null: all zones; "": no zone; otherwise a zone's key (zoneKey from src/lib/batches.ts). */
export type ZoneChoice = string | null;
export interface PlantFilter {
  site: SiteChoice;
  zone: ZoneChoice;
  speciesId: string | null;
  q: string;
}

// Each plant's folded fields, kept with the plant object: a keystroke filters the list about four times
// (the chips' counts, the species, the cards), and a list can hold more than 1,000 plants. A plant read
// again is a new object, folded afresh; a row changed in place would keep its old fold, so the screens
// replace rows rather than edit them (none edits one today).
const folded = new WeakMap<PlantListItem, string[]>();

/** Tag, zone, the four names, the scientific name and the cultivar of a plant, folded (the same array each time for one plant object). */
export function plantFields(plant: PlantListItem): string[] {
  let fields = folded.get(plant);
  if (!fields) {
    const names = plant.species?.common_names;
    const species = plant.species;
    fields = [plant.tag, plant.zone, names?.en, names?.fr, names?.ar, names?.ar_latin, species?.scientific_name, species?.cultivar].map((f) => foldText(f ?? ""));
    folded.set(plant, fields);
  }
  return fields;
}

/** The query as the searches compare it. Folded, then trimmed: a vowel mark or tatweel typed after a space folds to nothing and leaves no space behind. */
function foldQuery(q: string): string {
  return foldText(q).trim();
}

/** Whether a query narrows anything: one that folds to nothing (blank, a lone vowel mark or tatweel) is no search. */
export function isSearch(q: string): boolean {
  return foldQuery(q) !== "";
}

export function filterPlants(plants: PlantListItem[], f: PlantFilter): PlantListItem[] {
  const q = foldQuery(f.q);
  return plants.filter((p) => {
    if (f.site !== "all" && p.site !== f.site) return false;
    if (f.zone !== null && zoneKey(p.zone) !== f.zone) return false;
    if (f.speciesId !== null && p.species?.id !== f.speciesId) return false;
    return !q || plantFields(p).some((field) => field.includes(q));
  });
}

export interface ZoneChip {
  zone: ZoneChoice;
  label: string;
  count: number;
}

export function zoneChips(plants: PlantListItem[], site: Site, listed: string[] | null, f: Pick<PlantFilter, "speciesId" | "q">): ZoneChip[] {
  const here = plants.filter((p) => p.site === site);
  // The first spelling met in the input order, for each key.
  const found = new Map<string, string>();
  let unzoned = false;
  for (const p of here) {
    const key = zoneKey(p.zone);
    if (!key) unzoned = true;
    else if (!found.has(key)) found.set(key, p.zone.trim());
  }
  if (found.size === 0) return [];

  const labels = new Map<string, string>();
  for (const name of listed ?? []) {
    const key = zoneKey(name);
    if (found.has(key) && !labels.has(key)) labels.set(key, name.trim());
  }
  const others = [...found.entries()].filter(([key]) => !labels.has(key)).sort((a, b) => a[1].localeCompare(b[1]));
  for (const [key, label] of others) labels.set(key, label);

  const count = (zone: ZoneChoice) => filterPlants(plants, { site, zone, speciesId: f.speciesId, q: f.q }).length;
  const chips: ZoneChip[] = [{ zone: null, label: "All zones", count: count(null) }];
  for (const [key, label] of labels) chips.push({ zone: key, label, count: count(key) });
  if (unzoned) chips.push({ zone: "", label: "No zone", count: count("") });
  return chips;
}

export interface SpeciesOption {
  id: string;
  label: string;
  count: number;
}

export function speciesOptions(plants: PlantListItem[], f: Pick<PlantFilter, "site" | "zone" | "q">): SpeciesOption[] {
  const groups = new Map<string, { species: PlantListSpecies; count: number }>();
  for (const p of filterPlants(plants, { ...f, speciesId: null })) {
    if (!p.species) continue;
    const group = groups.get(p.species.id);
    if (group) group.count += 1;
    else groups.set(p.species.id, { species: p.species, count: 1 });
  }
  const base = [...groups.values()].map(({ species: s, count }) => ({
    id: s.id,
    label: (s.common_names.en || s.scientific_name) + (s.cultivar ? ` '${s.cultivar}'` : ""),
    scientific: s.scientific_name,
    count,
  }));
  const taken = new Map<string, number>();
  for (const o of base) taken.set(o.label, (taken.get(o.label) ?? 0) + 1);
  return base
    .map((o) => ({ id: o.id, label: (taken.get(o.label) ?? 0) > 1 ? `${o.label} (${o.scientific})` : o.label, count: o.count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** A zone kept for a site, while a chip of that site carries it; All zones (null) otherwise, and with every site. */
export function keptZone(plants: PlantListItem[], site: SiteChoice, zone: ZoneChoice): ZoneChoice {
  if (site === "all" || zone === null) return null;
  // The site has chips once one of its plants has a zone; a chip carries each zone key met, and No zone ("")
  // when a plant has none. One pass that stops as soon as both are known, with no chip counted.
  let zoned = false;
  let met = false;
  for (const p of plants) {
    if (p.site !== site) continue;
    const key = zoneKey(p.zone);
    if (key) zoned = true;
    if (key === zone) met = true;
    if (zoned && met) return zone;
  }
  return null;
}

/** Whether a species has a plant under the site and zone, whatever the search; All species (null) always has. */
export function speciesFits(plants: PlantListItem[], site: SiteChoice, zone: ZoneChoice, speciesId: string | null): boolean {
  return speciesId === null || filterPlants(plants, { site, zone, speciesId, q: "" }).length > 0;
}

/** A zone chip as the Plants list draws it. */
export interface ListZoneChip extends ZoneChip {
  /** The species picked has no plant in this zone, so a tap drops it and the count is the whole zone's: drawn muted. Never on All zones. */
  dropsSpecies: boolean;
}

export interface ListState {
  /** The choices that apply: a kept zone no chip carries reads as All zones, a species with no plant under the site and zone as All species. */
  filter: PlantFilter;
  /** The site's zone chips, each counting what a tap on it shows: a tap on a zone where the species has no plant drops the species. */
  chips: ListZoneChip[];
  /** The species under the site, zone and search, and the one picked (count 0) while the search hides its plants. */
  options: SpeciesOption[];
  shown: PlantListItem[];
}

/**
 * What the Plants list shows for the choices made: `choice.zone` is the zone kept for the site, `choice.speciesId` the species picked.
 * `plants` is the list the screen draws from: every plant, or those without a position while its No position list shows.
 */
export function listState(plants: PlantListItem[], listed: ZoneLists | null, choice: PlantFilter): ListState {
  const { site, q } = choice;
  const zone = keptZone(plants, site, choice.zone);
  const speciesId = speciesFits(plants, site, zone, choice.speciesId) ? choice.speciesId : null;
  const filter: PlantFilter = { site, zone, speciesId, q };
  const chips: ListZoneChip[] =
    site === "all"
      ? []
      : zoneChips(plants, site, listed?.[site] ?? null, { speciesId, q }).map((c) =>
          c.zone === null || speciesFits(plants, site, c.zone, speciesId)
            ? { ...c, dropsSpecies: false }
            : { ...c, count: filterPlants(plants, { site, zone: c.zone, speciesId: null, q }).length, dropsSpecies: true },
        );
  const options = speciesOptions(plants, { site, zone, q });
  if (speciesId !== null && !options.some((o) => o.id === speciesId)) {
    const picked = speciesOptions(plants, { site, zone, q: "" }).find((o) => o.id === speciesId);
    if (picked) options.push({ ...picked, count: 0 });
  }
  return { filter, chips, options, shown: filterPlants(plants, filter) };
}

export type PlantSort = "newest" | "tag" | "zone" | "due";
/** The sorts in the order the Sort picker lists them. */
export const PLANT_SORTS: PlantSort[] = ["newest", "tag", "zone", "due"];

const DUE_RANK: Record<PinState, number> = { overdue: 0, today: 1, open: 2, none: 3 };

// One collator for every tag comparison: localeCompare with options builds a new one on each call, and
// sorting 1,080 plants by tag took about 40 ms that way against 1 ms with this one (Node 24).
const TAGS = new Intl.Collator(undefined, { numeric: true });

/** Two tags in the list's and the tag sheet's order: the numbers in them compared as numbers (OL-2 before OL-10). */
export function compareTags(a: string, b: string): number {
  return TAGS.compare(a, b);
}

function byTag(a: PlantListItem, b: PlantListItem): number {
  return compareTags(a.tag, b.tag);
}

export function sortPlants(
  plants: PlantListItem[],
  sort: PlantSort,
  ctx: { listed: ZoneLists | null; due: Map<string, PinState> | null },
): PlantListItem[] {
  const out = [...plants];
  if (sort === "tag" || (sort === "due" && !ctx.due)) return out.sort(byTag);
  if (sort === "due") {
    const due = ctx.due;
    const rank = (p: PlantListItem) => DUE_RANK[due?.get(p.id) ?? "none"];
    return out.sort((a, b) => rank(a) - rank(b) || byTag(a, b));
  }
  if (sort === "zone") {
    // Each site's Settings list as a map from zone key to its first place in the list, built once for the sort.
    const listedAt = new Map<Site, Map<string, number>>();
    for (const site of SITES) {
      const at = new Map<string, number>();
      (ctx.listed?.[site] ?? []).forEach((name, index) => {
        const key = zoneKey(name);
        if (!at.has(key)) at.set(key, index);
      });
      listedAt.set(site, at);
    }
    // Each plant's place, worked out once and not on every comparison: its site, then
    // 0: listed (by index), 1: unlisted (A to Z), 2: no zone.
    const places = new Map<PlantListItem, [number, number, number, string]>();
    for (const p of out) {
      const site = SITES.indexOf(p.site);
      const key = zoneKey(p.zone);
      const index = key ? listedAt.get(p.site)?.get(key) : undefined;
      places.set(p, !key ? [site, 2, 0, ""] : index !== undefined ? [site, 0, index, key] : [site, 1, 0, key]);
    }
    return out.sort((a, b) => {
      const pa = places.get(a)!;
      const pb = places.get(b)!;
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2] || pa[3].localeCompare(pb[3]) || byTag(a, b);
    });
  }
  return out;
}

/** The query string the tag sheet is opened with: the list's filter, or the exact plants when `ids` is given. */
export function tagsAddress(f: PlantFilter, ids: string[] | null): string {
  const params = new URLSearchParams();
  if (ids) {
    // URLSearchParams would write the commas as %2C; the address keeps them plain.
    return `ids=${ids.join(",")}`;
  }
  if (f.site !== "all") params.set("site", f.site);
  if (f.q.trim()) params.set("q", f.q.trim());
  if (f.zone === "") params.set("nozone", "1");
  else if (f.zone !== null) params.set("zone", f.zone);
  if (f.speciesId) params.set("species", f.speciesId);
  return params.toString();
}

export function readTagsAddress(params: URLSearchParams): { filter: PlantFilter; ids: string[] | null } {
  const site = params.get("site");
  // The zone as the list keys it, so "Row 3" in an address made elsewhere prints " row 3" and "row 3" too.
  const zone = params.get("nozone") === "1" ? "" : zoneKey(params.get("zone")) || null;
  const idsParam = params.get("ids");
  return {
    filter: {
      site: isSite(site) ? site : "all",
      zone,
      speciesId: params.get("species") || null,
      q: params.get("q") ?? "",
    },
    ids: idsParam === null ? null : idsParam.split(",").filter(Boolean),
  };
}

function parseObject(raw: string | null): Record<string, unknown> | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function readStoredZone(raw: string | null, site: Site): ZoneChoice {
  const value = parseObject(raw)?.[site];
  return typeof value === "string" ? value : null;
}

export function writeStoredZone(raw: string | null, site: Site, zone: ZoneChoice): string {
  const kept: Record<string, string | null> = {};
  const old = parseObject(raw);
  for (const other of SITES) {
    const value = old?.[other];
    if (other !== site && (typeof value === "string" || value === null)) kept[other] = value;
  }
  kept[site] = zone;
  return JSON.stringify(kept);
}

export function readStoredSort(raw: string | null): PlantSort {
  return PLANT_SORTS.find((s) => s === raw) ?? "newest";
}

export interface Ticks {
  site: Site;
  ids: string[];
}

export function readTicks(raw: string | null): Ticks | null {
  const value = parseObject(raw);
  if (!value || !isSite(value.site) || !Array.isArray(value.ids) || !value.ids.every((id) => typeof id === "string")) return null;
  return { site: value.site, ids: value.ids as string[] };
}

/** The ticks that still apply after a read: the plants still in the list at Choose's site, each once, in the order ticked. */
export function keptTicks(ticks: Ticks, plants: PlantListItem[]): Ticks {
  const here = new Set(plants.filter((p) => p.site === ticks.site).map((p) => p.id));
  return { site: ticks.site, ids: [...new Set(ticks.ids)].filter((id) => here.has(id)) };
}

/**
 * The zones the Move sheet offers a site's plants: the site's list in Settings in its order, a zone with no plant
 * yet included, then the zones on its plants the list lacks, A to Z. One spelling per zone (zoneKey), trimmed: the
 * list's, or the first met on the plants. No zone is the sheet's own button.
 */
export function moveZones(plants: PlantListItem[], site: Site, listed: string[] | null): string[] {
  const zones = new Map<string, string>();
  for (const name of listed ?? []) {
    const key = zoneKey(name);
    if (key && !zones.has(key)) zones.set(key, name.trim());
  }
  const found = new Map<string, string>();
  for (const p of plants) {
    const key = zoneKey(p.zone);
    if (p.site === site && key && !zones.has(key) && !found.has(key)) found.set(key, p.zone.trim());
  }
  return [...zones.values(), ...[...found.values()].sort((a, b) => a.localeCompare(b))];
}

/** A zone typed in the Move sheet: the spelling of the zone it names apart from case and outer spaces, else the text trimmed; "" when blank. */
export function resolveZone(typed: string, zones: string[]): string {
  const key = zoneKey(typed);
  if (!key) return "";
  return zones.find((z) => zoneKey(z) === key) ?? typed.trim();
}

export function tickSummary(ticks: Ticks, shown: PlantListItem[]): { chosen: number; notShown: number; allShownTicked: boolean } {
  const ticked = new Set(ticks.ids);
  const shownIds = new Set(shown.map((p) => p.id));
  return {
    chosen: ticks.ids.length,
    notShown: ticks.ids.filter((id) => !shownIds.has(id)).length,
    allShownTicked: shown.length > 0 && shown.every((p) => ticked.has(p.id)),
  };
}

/**
 * The ticked plants the list holds, in the order ticked: what the Choose bar counts and the Move sheet moves.
 * None while the list loads or after its read failed, though the ticks are kept for the read that follows.
 */
export function chosenPlants(ticks: Ticks, plants: PlantListItem[]): PlantListItem[] {
  const byId = new Map(plants.map((p) => [p.id, p]));
  return ticks.ids.map((id) => byId.get(id)).filter((p): p is PlantListItem => p !== undefined);
}

/** Some plants' tags in tag order; an id the list does not hold has none. */
export function tagsOf(plants: PlantListItem[], ids: string[]): string[] {
  const wanted = new Set(ids);
  return plants
    .filter((p) => wanted.has(p.id))
    .map((p) => p.tag)
    .sort(compareTags);
}

/**
 * What a pick of the Move sheet has moved, out of the plants chosen when it opened (`ids`): those now in the zone
 * and the rest, each in the order chosen. Picks of one zone add up (Try again, or the zone picked again), so a
 * plant an earlier try moved stays counted after a later try cut off before its read-back; another zone starts afresh.
 */
export function pickTally(
  ids: string[],
  earlier: { zone: string; movedIds: string[] } | null,
  picked: string,
  moved: string[],
): { moved: string[]; failed: string[] } {
  const movedSet = new Set([...(earlier?.zone === picked ? earlier.movedIds : []), ...moved]);
  return { moved: ids.filter((id) => movedSet.has(id)), failed: ids.filter((id) => !movedSet.has(id)) };
}

/** What a move's Undo puts back. */
export interface UndoRecord {
  site: Site;
  /** The zone as the move wrote it (trimmed): only plants still holding it go back. */
  zone: string;
  /** Each moved plant's zone before the sheet opened, with its exact spelling. */
  previous: Array<{ id: string; zone: string }>;
  /** The zone chip shown when the sheet opened, which Undo returns to. */
  chipBefore: ZoneChoice;
}

/** Undo's record of a move that landed: the zones the plants moved had in the list when the sheet opened. */
export function undoRecord(
  session: { site: Site; before: Map<string, string>; chipBefore: ZoneChoice },
  written: string,
  movedIds: string[],
): UndoRecord {
  return {
    site: session.site,
    zone: written,
    previous: movedIds.map((id) => ({ id, zone: session.before.get(id) ?? "" })),
    chipBefore: session.chipBefore,
  };
}

/** After an Undo: the plants it did not put back (`back` holds those it did), each with its zone before, in the record's order. */
export function undoLeft(previous: Array<{ id: string; zone: string }>, back: string[]): Array<{ id: string; zone: string }> {
  const done = new Set(back);
  return previous.filter((p) => !done.has(p.id));
}

/** The list with some plants given a zone: a new object for each one whose zone changes (its fields are folded per object), the rest as they were. */
function withZones(plants: PlantListItem[], zones: Map<string, string>): PlantListItem[] {
  return plants.map((p) => {
    const zone = zones.get(p.id);
    return zone !== undefined && p.zone !== zone ? { ...p, zone } : p;
  });
}

/** The list as a move left it, before it is read again: the plants moved hold the zone written. */
export function listAfterMove(plants: PlantListItem[], movedIds: string[], written: string): PlantListItem[] {
  return withZones(plants, new Map(movedIds.map((id) => [id, written])));
}

/** The list as an Undo left it, before it is read again: the plants back (`back`) hold their zone before. */
export function listAfterUndo(plants: PlantListItem[], previous: Array<{ id: string; zone: string }>, back: string[]): PlantListItem[] {
  const done = new Set(back);
  return withZones(plants, new Map(previous.filter((p) => done.has(p.id)).map((p) => [p.id, p.zone])));
}

/** A species' cultivar, names and scientific name against a search. */
export function speciesMatches(s: PlantListSpecies, q: string): boolean {
  // Folded, then trimmed, as in filterPlants.
  const needle = foldText(q).trim();
  if (!needle) return true;
  const n = s.common_names;
  return [s.scientific_name, s.cultivar, n.en, n.fr, n.ar, n.ar_latin].some((f) => foldText(f ?? "").includes(needle));
}
