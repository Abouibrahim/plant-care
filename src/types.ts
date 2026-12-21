// Shared types for the browser app and the Vercel functions.
// They mirror prompts/*.schema.json and supabase/schema.sql; keep the three in step.

export type Site = "backyard" | "farm";
export const SITES: Site[] = ["backyard", "farm"];

export type PlantSource = "nursery" | "seed" | "cutting" | "graft" | "existing";
export const PLANT_SOURCES: PlantSource[] = ["nursery", "seed", "cutting", "graft", "existing"];

export type PhotoKind = "identify" | "journal" | "problem";
export type TaskType = "water" | "prune" | "feed" | "mulch" | "harvest" | "scout" | "propagate" | "protect";
/** Display order on the Today screen and in the calendar. */
export const TASK_TYPES: TaskType[] = ["water", "prune", "feed", "mulch", "harvest", "scout", "propagate", "protect"];
export type TaskStatus = "pending" | "done" | "skipped" | "snoozed";

export type PlantType = "tree" | "shrub" | "herb" | "climber" | "groundcover" | "grass" | "succulent" | "other";
export type Lifecycle = "perennial" | "biennial" | "annual";
export type Foliage = "evergreen" | "deciduous" | "semi_deciduous" | "not_applicable";
export type Layer = "canopy" | "sub_canopy" | "shrub" | "herbaceous" | "groundcover" | "root" | "climber";
export type Level = "low" | "medium" | "high";
export type ToxicityLevel = "none" | "mild" | "moderate" | "severe";

export interface CommonNames {
  en: string;
  fr: string;
  ar: string;
  ar_latin: string;
}

/** One image as sent to /api/identify: already resized by the client. */
export interface ImagePayload {
  media_type: "image/jpeg" | "image/png" | "image/webp";
  data: string; // base64, no data: prefix
}

/** Token usage appended to every function response that called Claude. */
export interface Usage {
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  thinking_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

// ---- identify ---------------------------------------------------------------

export interface Candidate {
  scientific_name: string; // "unknown" when nothing usable is in the photo
  cultivar: string;
  common_names: CommonNames;
  confidence: number; // 0..1
  evidence: string;
}

export interface IdentifyResult {
  candidates: Candidate[];
  plant_type: PlantType;
  lifecycle: Lifecycle;
  foliage: Foliage;
  layer: Layer;
  photo_advice: string;
}

export interface IdentifyRequest {
  images: ImagePayload[]; // 1 or 2
  site?: Site;
}

export type IdentifyResponse = (IdentifyResult & Usage) | ({ refusal: string } & Usage);

export function isRefusal<T extends object>(r: T | ({ refusal: string } & Usage)): r is { refusal: string } & Usage {
  return typeof (r as { refusal?: unknown }).refusal === "string";
}

// ---- diagnose ----------------------------------------------------------------

export type CauseKind = "pest" | "disease" | "nutrient" | "water" | "sun_heat" | "salinity" | "mechanical" | "other";
export type Urgency = "watch" | "this_week" | "today";

export interface LikelyCause {
  cause: string;
  kind: CauseKind;
  likelihood: number; // 0..1
  evidence: string;
}

/** Exactly what prompts/diagnose.schema.json returns. */
export interface Diagnosis {
  summary: string;
  likely_causes: LikelyCause[];
  checks_to_do: string[];
  organic_treatment: string;
  /** Whether organic_treatment asks for a spray in the next two weeks; absent on diagnoses saved before 0.8.1. */
  spray?: boolean;
  prevention: string;
  urgency: Urgency;
  rephotograph_in_days: number;
  /** The key terms with the word said in Tunisian (Phase 16); absent on diagnoses saved before 0.16.0. */
  terms?: DerjaTerm[];
}

/** One key term of a diagnosis with the word said in Tunisian; derja is "" when Claude knows none. */
/** What a term is (Phase 18): task cards show the word of a plant, a pest or disease, a product or a tool, and not of an operation. */
export type DerjaKind = "plant" | "pest" | "product" | "tool" | "operation" | "other";

export interface DerjaTerm {
  term: string;
  derja: string;
  /** Absent on a list stored before 0.18.0. */
  kind?: DerjaKind;
}

/** The grower's word for a term: the term in normal form, the word ("" for "no word"), the ISO time it was saved. */
export interface Correction {
  term: string;
  word: string;
  at: string;
  /** The kind of the line the correction was saved from; absent before 0.18.0 or when unknown. */
  kind?: DerjaKind;
}

/** Claude's first word for a term, app-wide (Phase 17): the term in normal form, the word never empty, the ISO time it was added. */
export interface AppWord {
  term: string;
  word: string;
  at: string;
  /** With a kind, the word may be "": the entry then only tells what the term is (Phase 18). */
  kind?: DerjaKind;
}

/** A species' fetched derja word list: the settings row `derja:species:<id>`. asked_at is the time the app sent the request, by which a lost reply is found. */
export interface SpeciesWords {
  terms: DerjaTerm[];
  at: string;
  asked_at: string;
}

/** POST /api/derja: the species whose profile's words are asked, and the time the app asked, by which a lost reply is found. */
export interface DerjaRequest {
  species_id: string;
  asked_at: string;
}

export type DerjaResponse = (SpeciesWords & Usage) | ({ refusal: string } & Usage);

export interface DiagnoseRequest {
  plant_id: string;
  images: ImagePayload[]; // 1 or 2
  /** What the grower sees; optional. */
  note?: string;
  /**
   * The photo row the app planned before the call (Phase 14): its id, its path under the plant's
   * folder and the time taken. With it, the route writes the photos row with the diagnosis once
   * Claude has answered, so a reply lost on the way is found again by its id.
   */
  photo?: { id: string; storage_path: string; taken_at: string };
}

export type DiagnoseResponse = (Diagnosis & Usage) | ({ refusal: string } & Usage);

// ---- diagnose with no plant chosen (0.21.0) ---------------------------------------

/** Claude's name for a plant that has no record: "unknown" with an empty common name when the photo does not show enough. */
export interface PlantGuess {
  scientific_name: string;
  /** The usual English name. */
  common_name: string;
  /** 0..1 */
  confidence: number;
}

/** Exactly what prompts/diagnose-anywhere.schema.json returns: the plant named first, then the diagnosis. */
export interface LooseDiagnosis extends Diagnosis {
  plant: PlantGuess;
}

/**
 * POST /api/diagnose with no plant_id: a problem photo on a plant with no record (a neighbour's tree, a
 * new bed). Claude names the plant and diagnoses it; nothing is saved to a plant. `site` says where it
 * stands (null: away from both sites). `asked_at` is the time the app sent it, by which a lost reply is
 * found in the settings row LOOSE_DIAGNOSIS_KEY.
 */
export interface LooseDiagnoseRequest {
  images: ImagePayload[]; // 1 or 2
  note?: string;
  site: Site | null;
  asked_at: string;
}

export type LooseDiagnoseResponse = (LooseDiagnosis & Usage) | ({ refusal: string } & Usage);

/** The settings row that holds the last diagnosis made with no plant, written before the reply so a lost reply is found again. */
export const LOOSE_DIAGNOSIS_KEY = "diagnose:loose";

/** The value of the settings row LOOSE_DIAGNOSIS_KEY: the request's time and what was answered, with the note. */
export interface LooseDiagnosisRow {
  asked_at: string;
  result: LooseDiagnosis & Usage & { note: string };
}

/** photos.ai_result of a problem photo: the diagnosis, its usage and the grower's note. */
export type ProblemAiResult = Diagnosis & Usage & { note: string };

/**
 * rule_key prefix of the task rows a diagnosis writes from the app (the treatment logged as a done
 * `protect` row, the re-photograph as a pending `scout` row): `diagnosis:<photo_id>`. The expansion
 * never removes them (api/_tasks.ts).
 */
export const DIAGNOSIS_RULE_PREFIX = "diagnosis:";

/**
 * rule_key prefix of the task rows the grower writes by hand from the Plant screen (the manual care
 * log of the review of 2026-10-30): `manual:<uuid>`, a done row for care done without a reminder, or
 * a pending one-off reminder. Like the diagnosis rows, the expansion never removes or closes them.
 */
export const MANUAL_RULE_PREFIX = "manual:";

/** Whether a task was written from the app (a diagnosis or the manual log) rather than by the expansion from a species rule. */
export function isAppWrittenRule(ruleKeyValue: string): boolean {
  return ruleKeyValue.startsWith(DIAGNOSIS_RULE_PREFIX) || ruleKeyValue.startsWith(MANUAL_RULE_PREFIX);
}

/** Longest title and note of a manual log entry; the sheet's fields stop at the same lengths. */
export const MANUAL_MAX_TITLE_CHARS = 80;
export const TASK_MAX_NOTE_CHARS = 200;

// ---- ask ----------------------------------------------------------------------

/** Longest question /api/ask accepts; the panel's text box stops at the same length. */
export const ASK_MAX_QUESTION_CHARS = 1000;
/** Earlier exchanges of a conversation sent back with a question; older ones are left out. */
export const ASK_MAX_HISTORY = 6;

/** Exactly what prompts/ask.schema.json returns. */
export interface Answer {
  answer: string;
  /** Where the answer departs from the species profile, or "". */
  profile_note: string;
  /** Up to three questions the grower may ask next, in the language of the answer. */
  follow_ups: string[];
}

/** One earlier exchange of a conversation, sent back with the next question. */
export interface AskTurn {
  question: string;
  answer: string;
}

export interface AskRequest {
  plant_id: string;
  question: string;
  /** The conversation so far, oldest first; the route reads the last six exchanges. */
  history?: AskTurn[];
  /**
   * The questions row the app made before the call (Phase 14): all three, or none. With them, the
   * route writes the row once Claude has answered, so a reply lost on the way is found again by its id.
   */
  id?: string;
  thread_id?: string;
  asked_at?: string;
}

export type AskResponse = (Answer & Usage) | ({ refusal: string } & Usage);

/**
 * A row of the questions table: one exchange of a conversation, saved by the app once Claude
 * answered. The app makes the id and asked_at when the answer arrives, so a save retried later
 * keeps the exchange's place in the conversation and cannot write it twice.
 */
export interface Question {
  id: string;
  plant_id: string;
  /** Shared by every question of one conversation. */
  thread_id: string;
  asked_at: string;
  question: string;
  answer: Answer & Usage;
}

// ---- planting check ---------------------------------------------------------------

export type Verdict = "plant" | "plant_with_care" | "avoid";
export const VERDICTS: Verdict[] = ["plant", "plant_with_care", "avoid"];
export type BestSite = Site | "either" | "neither";
/** The factors a check rates, in the order the prompt asks for them and the card shows them. */
export type CheckFactor = "salinity" | "water" | "heat" | "cold" | "soil" | "animals" | "space" | "pests";
export const CHECK_FACTORS: CheckFactor[] = ["salinity", "water", "heat", "cold", "soil", "animals", "space", "pests"];
export type FactorStatus = "good" | "caution" | "problem";

/** Exactly what prompts/check.schema.json returns. */
export interface PlantingCheck {
  factors: Array<{ factor: CheckFactor; status: FactorStatus; note: string }>;
  verdict: Verdict;
  best_site: BestSite;
  summary: string;
  placement: string;
  planting_time: string;
  buying_tips: string;
  first_year: string;
  /** Better-suited species or cultivars; empty when the verdict is plant. */
  alternatives: Array<{ name: string; scientific_name: string; why: string }>;
}

/**
 * Longest zone and note /api/check accepts; the check screen's fields stop at the same lengths. The
 * zone cap is generous because a zone chip carries a Settings name, and Settings has no cap of its own.
 */
export const CHECK_MAX_ZONE_CHARS = 200;
export const CHECK_MAX_NOTE_CHARS = 300;

export interface CheckRequest {
  species_id: string;
  /** The site the grower has in mind; omitted, the check compares both. */
  site?: Site;
  zone?: string;
  /** What the plant is for, or anything else the grower wants weighed. */
  note?: string;
  /** The language of the text fields; English when omitted. */
  lang?: "en" | "fr";
  /** The planting_checks row the app made before the call (Phase 14): both, or none; see AskRequest. */
  id?: string;
  checked_at?: string;
}

export type CheckResponse = (PlantingCheck & Usage) | ({ refusal: string } & Usage);

/** The newest check of a species as the library's pills need it: the verdict only, not the whole result. */
export interface CheckSummary {
  id: string;
  species_id: string;
  checked_at: string;
  verdict: Verdict;
}

/**
 * A row of the planting_checks table: one check of a species, saved by the app once Claude
 * answered, under an id and a time made on the phone so a retried save cannot write it twice.
 */
export interface PlantingCheckRow {
  id: string;
  species_id: string;
  checked_at: string;
  /** The site asked about; null when none was chosen. */
  site: Site | null;
  zone: string;
  note: string;
  result: PlantingCheck & Usage;
}

// ---- species profile -------------------------------------------------------

export interface CareRule {
  type: TaskType;
  months: number[]; // 1..12
  every_days: number; // water only, else 0
  litres: number; // water only, else 0
  age: "establishment" | "mature" | "any";
  lead_days: number;
  title: string;
  instruction: string;
}

export interface Pest {
  name_en: string;
  name_fr: string;
  months: number[];
  symptoms: string;
  organic_treatment: string;
  prevention: string;
}

/** Exactly what prompts/profile.schema.json returns. */
export interface SpeciesProfile {
  scientific_name: string;
  cultivar: string;
  common_names: CommonNames;
  plant_type: PlantType;
  lifecycle: Lifecycle;
  foliage: Foliage;
  layer: Layer;
  site_fit: { rating: "good" | "acceptable" | "poor"; note: string };
  water: { need: Level; drought_tolerance: Level; stress_signs: string; overwatering_signs: string; summary: string };
  sun: { exposure: "full_sun" | "part_shade" | "shade"; heat_tolerance: Level; summer_shade_needed: boolean; note: string };
  salinity_tolerance: { level: "sensitive" | "moderate" | "tolerant"; note: string };
  climate_note: string;
  care_calendar: CareRule[];
  pests: Pest[];
  companions: { good: string[]; bad: string[]; root_warnings: string[] };
  uses: { edible_parts: string; preparation: string; storage: string; harvest_cues: string };
  toxicity: { humans: ToxicityLevel; chickens: ToxicityLevel; goats: ToxicityLevel; dogs_cats: ToxicityLevel; note: string };
}

/** Profile fields the user may edit on the review screen; kept on regeneration. */
export type SpeciesEditableField = keyof SpeciesProfile;

/** A row of the species table. */
export interface Species extends SpeciesProfile {
  id: string;
  generated_by: string | null;
  generated_at: string | null;
  confirmed: boolean;
  user_edits: Partial<SpeciesProfile>;
  created_at: string;
  updated_at: string;
}

export interface ProfileRequest {
  /** From a confirmed candidate. */
  scientific_name?: string;
  cultivar?: string;
  /** From the "type a name" path: common or scientific, as typed. */
  name?: string;
  /** Optional context passed through to Claude. */
  common_names?: CommonNames;
  site?: Site;
  /** Regenerate an existing profile, keeping the fields listed in user_edits. */
  regenerate_species_id?: string;
  /** Only look the species up: the stored row, or 404 when there is none yet. Never calls Claude. */
  lookup_only?: boolean;
}

export interface ProfileResponse extends Usage {
  species: Species;
  /** true when Claude wrote the profile in this call; false when the row already existed. */
  created: boolean;
}

export type ProfileApiResponse = ProfileResponse | ({ refusal: string } & Usage);

// ---- plants, photos, tasks ---------------------------------------------------

export interface Plant {
  id: string;
  species_id: string;
  tag: string;
  quantity: number;
  site: Site;
  zone: string;
  lat: number | null;
  lng: number | null;
  planted_on: string | null; // YYYY-MM-DD
  source: PlantSource;
  rootstock: string;
  created_at: string;
  updated_at: string;
}

export type PlantInsert = Omit<Plant, "id" | "created_at" | "updated_at">;

export interface PlantWithSpecies extends Plant {
  species: Species;
}

export type PlantListSpecies = Pick<Species, "id" | "scientific_name" | "cultivar" | "common_names">;

/** A plant as the lists read it: the species' names only, never the whole profile. */
export interface PlantListItem extends Plant {
  species: PlantListSpecies | null;
}

/** A pending task as the map's pins and the "What is due" sort read it. */
export type DueMark = Pick<Task, "id" | "plant_id" | "type" | "title" | "due_on" | "window_end">;

export interface Photo {
  id: string;
  plant_id: string;
  taken_at: string;
  storage_path: string;
  kind: PhotoKind;
  ai_result: unknown | null;
  note: string;
}

export type PhotoInsert = Omit<Photo, "id">;

/** What a plant's tile needs of its newest photo (`newestPhotos`). */
export type LatestPhoto = Pick<Photo, "plant_id" | "storage_path" | "taken_at">;

export interface Task {
  id: string;
  plant_id: string;
  type: TaskType;
  rule_key: string;
  due_on: string;
  window_end: string | null;
  title: string;
  instruction: string;
  status: TaskStatus;
  acted_at: string | null;
  note: string;
  created_at: string;
}

/** What the expansion writes; status, acted_at and note take their defaults. */
export type TaskInsert = Pick<Task, "plant_id" | "type" | "rule_key" | "due_on" | "window_end" | "title" | "instruction">;

/** A task with the bits of its plant the Today screen shows; the quantity counts a group in a zone batch. */
/** A species' common names as far as the task cards read them (Phase 18): the English names and the Arabic one. */
export interface SpeciesNames {
  en?: unknown;
  ar?: unknown;
}

export interface TaskWithPlant extends Task {
  /**
   * The plant, with its species' names since 0.18.0 (Today's list only): a task card marks a plant's
   * name with the Arabic name of its profile. Absent on a list kept on the phone before that.
   */
  plant: (Pick<Plant, "id" | "tag" | "site" | "zone" | "quantity"> & { species?: { id: string; common_names: SpeciesNames | null } | null }) | null;
}

/** One row of the `journal` view: a photo, an acted task or a question, in one dated stream per plant. */
export interface JournalEntry {
  plant_id: string;
  at: string;
  kind: "photo" | "task" | "question";
  /** photo kind, task type, or a question's thread id */
  subtype: string;
  /** photo note, the task's note (skip reason) falling back to its title, or the question asked */
  text: string;
  /** storage_path for a photo, status for a task, the questions row id for a question */
  ref: string;
}

export interface ExpandRequest {
  /** Expand one plant only; omitted, every plant. */
  plant_id?: string;
}

export interface ExpandResponse {
  plants: number;
  created: number;
  /** Pending tasks deleted because their rule no longer applies to the plant. */
  removed: number;
  /** Pending window tasks closed as skipped because their window ended before today. */
  expired: number;
  /** Overdue waterings closed as skipped: a newer watering of the same rule is due, or a whole interval passed with none. */
  superseded: number;
  /** The Tunis date the expansion ran for, YYYY-MM-DD. */
  today: string;
}

/** Whether an expansion changed the tasks table, so lists and the Today badge should be read again. */
export function expansionChanged(r: ExpandResponse): boolean {
  return r.created + r.removed + r.expired + r.superseded > 0;
}

export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ---- push -------------------------------------------------------------------

/** What PushSubscription.toJSON() gives in the browser; the row keeps endpoint and keys. */
export interface PushSubscriptionJson {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

export type PushSubscribeRequest = { subscription: PushSubscriptionJson } | { unsubscribe: true; endpoint: string };

export interface PushSubscribeResponse {
  ok: true;
  subscribed: boolean;
}

/** One notification of the digest: a site and its tasks for the day. */
/** What one push notification carries; public/push-sw.js shows it. */
export interface PushMessage {
  title: string;
  body: string;
  /** Notification tag: a later message with the same tag replaces the earlier one. */
  tag: string;
  /** Opened on tap. */
  url: string;
}

export interface DigestMessage extends PushMessage {
  site: Site;
  /** Tasks in the message (title, body shows the first three). */
  tasks: number;
}

export interface DailyResponse extends ExpandResponse {
  ok: true;
  tasks_created: number;
  tasks_removed: number;
  pushes_sent: number;
  pushes_failed: number;
  subscriptions: number;
  subscriptions_dropped: number;
  digest: DigestMessage[];
  /** Set when subscriptions exist but the digest could not be sent (VAPID variables missing). */
  digest_error?: string;
  /** The 06:00 weather: whether the forecast was fetched and stored, why not, what the rain skipped, the push. */
  weather: { fetched: boolean; error?: string; skipped: number; message: PushMessage | null };
  /** Set when the run's record could not be written (the settings table missing, a fault). */
  record_error?: string;
  dry_run: boolean;
}

// ---- weather -------------------------------------------------------------------

/** Hours that suit spraying, local time, the end exclusive: { from: "06:00", to: "10:00" }. */
export interface SprayWindow {
  from: string;
  to: string;
}

/** How one hour suits spraying savon noir, oils, kaolin or sulphur. */
export type SprayGrade = "good" | "fair" | "poor";
/** What keeps an hour from good: rain within six hours, wind, gusts, heat, or a missing figure. */
export type SprayReason = "rain" | "wind" | "gust" | "heat" | "data";

/** One graded hour, h:00 to (h+1):00; `value` is the figure behind `why` (mm, km/h or °C). */
export interface SprayHour {
  hour: number;
  grade: SprayGrade;
  why: SprayReason | null;
  value: number | null;
}

/** The settings row SPRAY_HOURS_KEY: the graded hours of today and the next two days, by date, written at each fetch. */
export interface SprayHours {
  fetched_at: string;
  days: Record<string, SprayHour[]>;
}

export const SPRAY_HOURS_KEY = "weather:spray_hours";

/** A row of the weather_days table: one date at the sites from Open-Meteo's model, a past day's estimate or a forecast (no rain gauge). */
export interface WeatherDay {
  /** YYYY-MM-DD, Tunis time. */
  day: string;
  tmax: number | null;
  tmin: number | null;
  rain_mm: number | null;
  /** The highest chance of rain in the day, %; null for a past day. */
  rain_prob: number | null;
  wind_kmh: number | null;
  gust_kmh: number | null;
  /** The dominant direction the wind blows from, degrees (180 is from the south). */
  wind_dir: number | null;
  /** The lowest relative humidity of the day, %. */
  rh_min: number | null;
  et0_mm: number | null;
  /** Filled for today and the next two days at the time of the fetch. */
  spray: SprayWindow[];
  /** True when the date was the fetch day or later: a forecast rather than a past day's model estimate. */
  forecast: boolean;
  /** Waterings the 06:00 rain skip closed on this date. */
  skipped: number;
  lat: number | null;
  lng: number | null;
  fetched_at: string;
}

/** The value of the `weather` row of the settings table. */
export interface WeatherSettings {
  rain_skip: boolean;
  /** Rain over the last two days (or forecast for today) that skips the waterings due, mm. */
  rain_mm: number;
}

export const DEFAULT_WEATHER_SETTINGS: WeatherSettings = { rain_skip: true, rain_mm: 10 };
export const RAIN_SKIP_CHOICES = [5, 10, 15, 20];

/** Where the forecast is read: the farm plants' GPS when they have it, otherwise the town. */
export interface WeatherPoint {
  lat: number;
  lng: number;
  source: "farm" | "town";
}

export interface WeatherResponse {
  days: WeatherDay[];
  point: WeatherPoint;
}

// ---- the calculators (Phase 22) -----------------------------------------------

/** A species' salt-tolerance group, as its profile gives it. */
export type SaltLevel = SpeciesProfile["salinity_tolerance"]["level"];
export const SALT_LEVELS: SaltLevel[] = ["sensitive", "moderate", "tolerant"];

/** What a label measures a product in. */
export type ProductUnit = "ml" | "l" | "g" | "kg";
/** What a label's rate is given against: a litre of water, 100 L, a hectare, or a percentage of the water. */
export type RateBasis = "per_l" | "per_100l" | "per_ha" | "percent";

/** One of the grower's spray products, its rate copied from the label: the app never suggests a dose. */
export interface SprayProduct {
  id: string;
  /** As printed on the label. */
  name: string;
  unit: ProductUnit;
  basis: RateBasis;
  /** The label's figure, or the low end of its range. */
  rate: number;
  /** The high end of the label's range; null for a single figure. */
  rate_max: number | null;
  /** The label's litres of water per hectare, for a rate per hectare only. */
  water_per_ha: number | null;
  /** The label's warnings, shown under every mix. */
  note: string;
}

/** The value of the `spray:shelf` settings row: the products and the sprayer sizes, in litres. */
export interface SprayShelf {
  products: SprayProduct[];
  tanks: number[];
}

export const SPRAY_SHELF_KEY = "spray:shelf";

/** The value of the `water` settings row: the salinity of each water and the most salt each group should get, dS/m. */
export interface WaterSettings {
  well_ec: number;
  rain_ec: number;
  /** null: no limit, well water alone. */
  limit: Record<SaltLevel, number | null>;
  /** Extra water, %, on water with well water in it, to wash the salt below the roots. */
  extra_pct: number;
}

export const WATER_KEY = "water";

/** The starting values: the well from the July 2021 analysis, the blends of the citrus guide and the garden design. */
export const DEFAULT_WATER_SETTINGS: WaterSettings = {
  well_ec: 3.08,
  rain_ec: 0.1,
  limit: { sensitive: 1.1, moderate: 1.6, tolerant: null },
  extra_pct: 15,
};

/** A pending watering as the Water tab reads it, its plant with the species' salt tolerance. */
export interface WateringRow {
  id: string;
  title: string;
  due_on: string;
  plant_id: string;
  plant:
    | (Pick<Plant, "id" | "tag" | "site" | "zone" | "quantity"> & {
        species?: { id: string; salinity_tolerance: { level?: unknown } | null } | null;
      })
    | null;
}

// ---- settings ---------------------------------------------------------------

/** The value of the `zones` row of the settings table: the zone names of each site, in display order. */
export type ZoneLists = Record<Site, string[]>;

// ---- the morning run's record, the usage ledger, the server's language (Phase 14) -------------

/** The settings keys of a real morning run's start marker and record (api/_record.ts). */
export const DAILY_STARTED_KEY = "daily:started";
export const DAILY_RECORD_KEY = "daily:last";

/** Written as a real run begins, so a run that never finishes still leaves a trace. */
export interface DailyStart {
  at: string;
  /** The Tunis date the run is for, YYYY-MM-DD. */
  today: string;
}

/**
 * What /api/daily writes once its data is final (never on a dry run): when, for which Tunis date,
 * and what it did; the push counts follow in a second write that keeps `at`. Today reads its list
 * again when the record it sees is not the one it read with the list; Settings says it.
 */
export interface DailyRecord {
  /** When the run's data was final, ISO: the tasks written and tidied, the rain skip applied. */
  at: string;
  /** The Tunis date the run was for, YYYY-MM-DD. */
  today: string;
  created: number;
  removed: number;
  expired: number;
  superseded: number;
  /** Waterings the rain skip closed. */
  skipped: number;
  pushes_sent: number;
  pushes_failed: number;
  /** The phones the notifications went to. */
  subscriptions: number;
  weather_error?: string;
  digest_error?: string;
  /** Set when the run itself failed before its end; the counts are then zero. */
  error?: string;
}

/** The settings key of a month's usage ledger: "usage:2026-11" (api/_usage.ts). */
export const USAGE_KEY_PREFIX = "usage:";

export function usageKey(month: string): string {
  return `${USAGE_KEY_PREFIX}${month}`;
}

/** The routes that call Claude. */
export type UsageRoute = "identify" | "profile" | "diagnose" | "ask" | "check" | "derja" | "age";
export const USAGE_ROUTES: UsageRoute[] = ["identify", "profile", "diagnose", "ask", "check", "derja", "age"];

/** How a Claude call ended, for the ledger: answered, declined, or failed after tokens were spent. */
export type CallOutcome = "answered" | "refused" | "failed";

/**
 * Token totals of a set of calls; `thinking` is the part of `output` spent thinking. `failed` counts
 * the calls that spent tokens and then failed (a cut output, no text), `fallback` the calls another
 * model answered after Fable declined, whose tokens the estimate still prices at Fable's rates.
 */
export interface UsageTotals {
  calls: number;
  failed: number;
  fallback: number;
  input: number;
  output: number;
  thinking: number;
  cache_read: number;
  cache_write: number;
}

/** The value of a month's `usage:YYYY-MM` row: the month's totals and the same per route. */
export interface UsageLedger extends UsageTotals {
  by_route: Partial<Record<UsageRoute, UsageTotals>>;
}

/** The settings key under which the language chosen in Settings reaches the server (api/_lang.ts). */
export const LANG_SETTING_KEY = "lang";

/** What Claude says of a plant's age from its photos (prompts/age.schema.json). */
export interface AgeEstimate {
  judgeable: boolean;
  low_years: number;
  best_years: number;
  high_years: number;
  evidence: string;
  photo_advice: string;
}

/** The settings row `age:<plant id>`: the last estimate and the photos it was made from. */
export interface AgeRow {
  status: "estimated" | "unclear";
  low_years: number;
  best_years: number;
  high_years: number;
  planted_on: string | null;
  photo_ids: string[];
  evidence: string;
  photo_advice: string;
  asked_at: string;
  at: string;
}

/** POST /api/identify in its age mode. */
export interface AgeRequest {
  images: ImagePayload[];
  age: { plant_id: string; photo_ids: string[]; asked_at: string };
}

export type AgeResponse = ({ status: "estimated" | "unclear"; row: AgeRow } | { status: "has_date" }) & Usage;
