// The farm map and the tree tags (Phase 9): the colour a plant's pin takes, where a map opens, the
// short code and link printed on a tag, and the tile sources. Pure helpers shared by the map, the
// position sheet and the tag sheet; nothing here touches the page or the data.
import { dueState } from "./today";
import { TOWN } from "./weather";
import type { Plant, Site, Task } from "../types";

// ---- pins --------------------------------------------------------------------

/** What a pin shows: the most pressing of the plant's pending tasks, or nothing due. */
export type PinState = "overdue" | "today" | "open" | "none";

const PIN_RANK: Record<PinState, number> = { overdue: 0, today: 1, open: 2, none: 3 };

/**
 * The pin state of each plant that has something due, keyed by plant id: late beats due today,
 * which beats an open window, with the same reading of a task as Today's. A plant missing from the
 * map has nothing due; tasks still to come do not colour a pin.
 */
export function pinStates(tasks: Array<Pick<Task, "plant_id" | "due_on" | "window_end">>, today: string): Map<string, PinState> {
  const states = new Map<string, PinState>();
  for (const task of tasks) {
    const due = dueState(task, today);
    if (due === "upcoming") continue;
    const current = states.get(task.plant_id) ?? "none";
    if (PIN_RANK[due] < PIN_RANK[current]) states.set(task.plant_id, due);
  }
  return states;
}

// ---- positions ---------------------------------------------------------------

export interface LatLng {
  lat: number;
  lng: number;
}

/** Whether a plant carries a usable position (both numbers, on the globe). */
export function hasPosition<P extends Pick<Plant, "lat" | "lng">>(plant: P): plant is P & LatLng {
  const { lat, lng } = plant;
  return (
    typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  );
}

/** South-west and north-east corners around the positioned plants, or null when none has a position. */
export function boundsOf(plants: Array<Pick<Plant, "lat" | "lng">>): [LatLng, LatLng] | null {
  const placed = plants.filter(hasPosition);
  if (placed.length === 0) return null;
  const lats = placed.map((p) => p.lat);
  const lngs = placed.map((p) => p.lng);
  return [
    { lat: Math.min(...lats), lng: Math.min(...lngs) },
    { lat: Math.max(...lats), lng: Math.max(...lngs) },
  ];
}

/** Zoom for a map with nothing to frame: the town, where both sites are. */
export const TOWN_ZOOM = 15;
/** Zoom when a map centres on one tree (TomTom's imagery goes to 19; Esri's stops at 18 and the map enlarges it). */
export const TREE_ZOOM = 19;
/** Zoom for the middle of a site when the plant being placed has no position yet. */
export const SITE_ZOOM = 17;
/** The map's deepest zoom; past the imagery's own levels the tiles are enlarged. */
export const MAP_MAX_ZOOM = 20;

/** A pin's icon is a square of this many px, anchored at its centre. */
export const PIN_ICON_PX = 40;
/**
 * Room kept clear around a selected pin's centre on the Plants map: at most `top` px under the map's top
 * (the tools sit there), `side` px from its sides, and `aboveCard` px above the pin's card, which covers
 * the foot of the map (half the icon and a gap).
 */
export const PIN_MARGIN = { top: 64, side: 24, aboveCard: 32 };

/**
 * How far under the map's top a selected pin's centre is kept, from the room its card leaves: 64 px while
 * the card leaves that much, less as the card takes the room (the map's height less the card and the gap
 * above it), so the top of the room never passes its foot and the pin's icon ends above the card. Never
 * under half the icon, so the icon stays inside the map: the pin clears the card whenever the map is at
 * least 52 px taller than it.
 */
export function pinTopMargin(mapHeight: number, cardHeight: number): number {
  const room = mapHeight - cardHeight - PIN_MARGIN.aboveCard;
  return Math.max(PIN_ICON_PX / 2, Math.min(PIN_MARGIN.top, room));
}

/**
 * Where a plant's position sheet opens: on the plant when it has a position, otherwise in the
 * middle of the other positioned plants of its site, otherwise on the town.
 */
export function startView(plant: Pick<Plant, "lat" | "lng"> | null, neighbours: Array<Pick<Plant, "lat" | "lng">>): { centre: LatLng; zoom: number } {
  if (plant && hasPosition(plant)) return { centre: { lat: plant.lat, lng: plant.lng }, zoom: TREE_ZOOM };
  const box = boundsOf(neighbours);
  if (box) return { centre: { lat: (box[0].lat + box[1].lat) / 2, lng: (box[0].lng + box[1].lng) / 2 }, zoom: SITE_ZOOM };
  return { centre: { lat: TOWN.lat, lng: TOWN.lng }, zoom: TOWN_ZOOM };
}

/** A position as saved: six decimals is about 10 cm, far finer than a phone or a tap can place. */
export function roundPosition(p: LatLng): LatLng {
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return { lat: round(p.lat), lng: round(p.lng) };
}

/** The plants of the site with a position, for the dots the position sheet places a tree against. */
export function neighboursOf<P extends Pick<Plant, "id" | "site" | "lat" | "lng">>(plants: P[], site: Site, exceptId: string | null): Array<P & LatLng> {
  return plants.filter((p): p is P & LatLng => p.site === site && p.id !== exceptId && hasPosition(p));
}

// ---- tags --------------------------------------------------------------------

/**
 * A tag's code: the first 8 hex digits of the plant's id. It needs no column of its own, and keeps
 * the QR code small (version 5 at correction Q, where the whole link would need version 7). Two
 * plants share a code about once in four billion pairs; the tag route lists both if it happens.
 */
export const TAG_CODE_LENGTH = 8;

export function tagCode(plantId: string): string {
  return plantId.replace(/-/g, "").slice(0, TAG_CODE_LENGTH).toLowerCase();
}

/** The code from a scanned link, or null when it is not 8 hex digits. */
export function parseTagCode(raw: string | undefined): string | null {
  const code = (raw ?? "").trim().toLowerCase();
  return /^[0-9a-f]{8}$/.test(code) ? code : null;
}

/** The ids a code covers, as the bounds of a range query on the uuid column. */
export function tagIdRange(code: string): { from: string; to: string } {
  return { from: `${code}-0000-0000-0000-000000000000`, to: `${code}-ffff-ffff-ffff-ffffffffffff` };
}

/** What the QR code holds: the app's address and the code, opened by the /t/:code route. */
export function tagUrl(origin: string, plantId: string): string {
  return `${origin.replace(/\/+$/, "")}/t/${tagCode(plantId)}`;
}

/** The code as printed under the QR code, in two groups for reading aloud: "0D6F 2C1E". */
export function formatTagCode(code: string): string {
  const upper = code.toUpperCase();
  return `${upper.slice(0, 4)} ${upper.slice(4)}`;
}

// ---- tiles -------------------------------------------------------------------

export type MapLayer = "satellite" | "street";

export interface TileSource {
  url: string;
  /** HTML shown in the map's corner, as each provider's terms require. */
  attribution: string;
  /** The deepest zoom the provider has; Leaflet enlarges its tiles beyond it. */
  maxNativeZoom: number;
  /** Load the tiles as cross-origin images, so the provider sees the app's address (TomTom's domain lock reads it). */
  crossOrigin?: boolean;
  /** TomTom's Copyright API: its caption replaces the default one at the head of `attribution`. */
  captionUrl?: string;
}

/** The map keys the build carries; each is optional. */
export interface MapKeys {
  tomtom?: string;
  arcgis?: string;
}

/** TomTom's caption until its Copyright API answers, or when it does not. */
export const TOMTOM_CAPTION = "©TomTom";

/** The imagery credits TomTom's Product Attributions (2026.09) ask for, after its own caption. */
const TOMTOM_IMAGERY =
  'Satellite Imagery ©2025 Vantor. | Sentinel-2 cloudless - <a href="https://s2maps.eu">https://s2maps.eu</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2020)';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The satellite credit with TomTom's caption first; the caption comes from the network, so it is escaped. */
export function tomtomAttribution(caption: string): string {
  const text = caption.trim() || TOMTOM_CAPTION;
  return `<a href="https://www.tomtom.com/en-gb/legal/product-attributions/">${escapeHtml(text)}</a> | ${TOMTOM_IMAGERY}`;
}

/** The caption in TomTom's Copyright API answer ({ copyrightsCaption: "©TomTom, ©OpenStreetMap" }), or null. */
export function parseCaption(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const caption = (body as { copyrightsCaption?: unknown }).copyrightsCaption;
  if (typeof caption !== "string") return null;
  const text = caption.trim();
  return text && text.length <= 200 ? text : null;
}

/**
 * Satellite, from the first key set:
 * - TomTom (Map Display API, Vantor imagery to zoom 19; single trees show around Menzel Bouzelfa).
 *   Its free tier blocks requests past 200,000 tiles a month instead of billing them.
 * - Esri World Imagery through an ArcGIS Location Platform key (0.34 m imagery around Menzel
 *   Bouzelfa, real tiles to zoom 18; above it Esri sends a grey placeholder, hence the cap).
 * Without a key there is no satellite layer: the keyless Esri address is not licensed for this use.
 * Street: OpenStreetMap's standard tiles. None may be stored for offline use, so the service worker
 * leaves them alone.
 */
export function tileSources(keys: MapKeys): { street: TileSource; satellite: TileSource | null } {
  const tomtom = keys.tomtom?.trim();
  const arcgis = keys.arcgis?.trim();
  return {
    street: {
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxNativeZoom: 19,
    },
    satellite: tomtom
      ? {
          url: `https://api.tomtom.com/maps/orbis/display/satellite/tile/{z}/{x}/{y}?apiVersion=2&key=${encodeURIComponent(tomtom)}`,
          attribution: tomtomAttribution(TOMTOM_CAPTION),
          maxNativeZoom: 19,
          crossOrigin: true,
          captionUrl: `https://api.tomtom.com/maps/orbis/copyrights/caption?apiVersion=2&key=${encodeURIComponent(tomtom)}`,
        }
      : arcgis
        ? {
            url: `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(arcgis)}`,
            attribution: 'Powered by <a href="https://www.esri.com">Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community',
            maxNativeZoom: 18,
          }
        : null,
  };
}
