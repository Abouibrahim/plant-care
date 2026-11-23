import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, ListChecks, MapPin, MapPinOff, Printer, Sprout, X } from "lucide-react";
import { t } from "../i18n";
import { describeError } from "../lib/errors";
import { localIsoDate } from "../lib/dates";
import { listDueMarks, listPlants, loadZones, newestPhotos } from "../lib/db";
import { hasPosition, pinStates, type PinState } from "../lib/map";
import {
  isSearch,
  keptZone,
  listState,
  readStoredSort,
  readStoredZone,
  sortPlants,
  speciesFits,
  tagsAddress,
  writeStoredZone,
  type PlantSort,
  type SiteChoice,
  type ZoneChoice,
} from "../lib/plantList";
import { Banner } from "../components/Banner";
import { PhotoImg } from "../components/PhotoImg";
import { Spinner } from "../components/Spinner";
import { Toast } from "../components/Toast";
import { SiteLabel } from "../components/TypeIcon";
import { SITES, type DueMark, type LatestPhoto, type PlantListItem, type Site, type ZoneLists } from "../types";
import { ChooseBar, ChooseLine } from "./plants/ChooseBar";
import { CountLine, ListControls, type View } from "./plants/ListControls";
import { MoveSheet } from "./plants/MoveSheet";
import { narrowingFor, useChooseMove, type Narrowing } from "./plants/useChooseMove";
import type { DueStatus } from "./map/PlantMap";

// Leaflet loads with the first map, not with the app.
const PlantMap = lazy(() => import("./map/PlantMap"));

const FILTER_KEY = "plantcare.plantsFilter";
const VIEW_KEY = "plantcare.plantsView";
/** The zone chosen for each site (Phase 19), as `writeStoredZone` writes it. */
const ZONE_KEY = "plantcare.plantsZone";
const SORT_KEY = "plantcare.plantsSort";

const NO_MARKS: DueMark[] = [];

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // storage blocked or unavailable: the defaults apply
    return null;
  }
}

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const stored = readLocal(key);
  return stored !== null && (allowed as readonly string[]).includes(stored) ? (stored as T) : fallback;
}

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage blocked: the choice still applies for this visit
  }
}

interface CardBodyProps {
  plant: PlantListItem;
  photo: LatestPhoto | undefined;
  dueState: PinState | undefined;
  /** In Choose: the tick box, on the photo's corner, so the card keeps the list's room for its words. */
  tick?: ReactNode;
}

/** A plant card's photo and words: the same in the list and in Choose. */
function CardBody({ plant: p, photo, dueState, tick }: CardBodyProps) {
  const thumb = <PhotoImg className="photo thumb" size="thumb" path={photo?.storage_path} alt={p.tag} />;
  return (
    <>
      {tick ? (
        <span className="choose-thumb">
          {thumb}
          {tick}
        </span>
      ) : (
        thumb
      )}
      <div className="grow">
        <div style={{ fontWeight: 600 }}>
          {p.tag}
          {p.quantity > 1 && <span className="muted"> ×{p.quantity}</span>}
        </div>
        <div>{p.species?.common_names.en}</div>
        <div className="muted small">
          <span className="italic">{p.species?.scientific_name}</span>
          {p.species?.cultivar && ` '${p.species.cultivar}'`}
        </div>
        <div style={{ marginTop: 4 }}>
          {dueState && dueState !== "none" && (
            <span className="pill">
              <span className={`pin-dot-inline pin-${dueState}`} aria-hidden />
              {t.map.legend[dueState]}
            </span>
          )}
          <span className="pill">
            <SiteLabel site={p.site} size={14} />
          </span>
          {p.zone.trim() !== "" ? (
            <span className="pill">
              <MapPin size={14} aria-hidden />
              {p.zone}
            </span>
          ) : null}
        </div>
      </div>
    </>
  );
}

export function PlantsScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // "Show on map" from a plant's page: the map, every site, centred on that plant.
  const focusId = params.get("focus");
  const [plants, setPlants] = useState<PlantListItem[]>([]);
  // The zone lists of Settings, which order the zone chips; null when they could not be read (A to Z then).
  const [listed, setListed] = useState<ZoneLists | null>(null);
  const [photos, setPhotos] = useState<Map<string, LatestPhoto>>(() => new Map());
  // What is due (the pins' colours, the "What is due" sort), keyed by the day and the load it belongs to; rows null when it failed.
  const [dueResult, setDueResult] = useState<{ key: string; rows: DueMark[] | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [site, setSite] = useState<SiteChoice>(() => (focusId ? "all" : readStored<SiteChoice>(FILTER_KEY, ["all", ...SITES], "all")));
  const [view, setView] = useState<View>(() => (focusId ? "map" : readStored<View>(VIEW_KEY, ["list", "map"], "list")));
  const [zoneRaw, setZoneRaw] = useState(() => readLocal(ZONE_KEY));
  /** The stored zones as this screen last wrote them, for `showZone` when storage cannot be read. */
  const zoneWritten = useRef(zoneRaw);
  const [sort, setSort] = useState<PlantSort>(() => readStoredSort(readLocal(SORT_KEY)));
  // The species and the search last as long as the screen, or while choosing as long as Choose.
  const [speciesId, setSpeciesId] = useState<string | null>(() => narrowingFor(site)?.speciesId ?? null);
  const [query, setQuery] = useState(() => narrowingFor(site)?.query ?? "");
  const [missingOnly, setMissingOnly] = useState(false);
  const readSeq = useRef(0);
  const today = localIsoDate();

  // The list the rules run on: every plant, or while the "no position" list shows, only the plants without
  // one, so that its zone chips, species, count line and cards all count the same plants. The kept zone
  // stays as stored: one with no such plant reads as All zones meanwhile.
  const unplaced = useMemo(() => plants.filter((p) => !hasPosition(p)), [plants]);
  const base = missingOnly ? unplaced : plants;
  const storedZone = site === "all" ? null : readStoredZone(zoneRaw, site);
  const state = useMemo(() => listState(base, listed, { site, zone: storedZone, speciesId, q: query }), [base, listed, site, storedZone, speciesId, query]);
  const { zone, speciesId: species } = state.filter;
  const visible = state.shown;

  // Choose and the move: the screen hands in the list and what a move changes on it (src/screens/plants/useChooseMove.ts).
  const { choose, ticked, startChoose, leaveChoose, showSite, afterRead, toggleTick, line, bar, sheet, toast } = useChooseMove({
    site,
    plants,
    shown: visible,
    zone,
    listed,
    narrowing: { speciesId, query },
    setNarrowing: restoreNarrowing,
    patchRows: setPlants,
    showZone,
    readAgain,
    showList,
  });
  // Choose works on the list's cards.
  const shownView: View = choose ? "list" : view;

  useEffect(() => {
    let active = true;
    async function load() {
      // The zone lists only order the chips: a failed read leaves the zones A to Z, not the list empty.
      const [rows, zones] = await Promise.all([listPlants(), loadZones().catch(() => null)]);
      if (!active) return;
      setPlants(rows);
      afterRead(rows);
      setListed(zones);
      setLoading(false);
      try {
        const map = await newestPhotos();
        if (active) setPhotos(map);
      } catch {
        // thumbnails are optional: the cards render without them
      }
    }
    load().catch((err: unknown) => {
      if (!active) return;
      setError(describeError(err));
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [attempt, afterRead]);

  // Read only for the map and the "What is due" sort.
  const needDue = shownView === "map" || sort === "due";
  const [dueAttempt, setDueAttempt] = useState(0);
  const dueKey = `${today}:${attempt}:${dueAttempt}`;
  useEffect(() => {
    if (!needDue) return;
    let active = true;
    // Without it the pins show plain and the list sorts by tag; each says so, and the rest still works.
    listDueMarks(today)
      .then((rows) => {
        if (active) setDueResult({ key: dueKey, rows });
      })
      .catch(() => {
        if (active) setDueResult({ key: dueKey, rows: null });
      });
    return () => {
      active = false;
    };
  }, [needDue, today, dueKey]);
  const dueStatus: DueStatus = dueResult?.key !== dueKey ? "loading" : dueResult.rows ? "ready" : "failed";
  const due = dueResult?.key === dueKey ? (dueResult.rows ?? NO_MARKS) : NO_MARKS;
  const dueStates = useMemo(() => (dueStatus === "ready" ? pinStates(due, today) : null), [dueStatus, due, today]);

  const sorted = useMemo(() => sortPlants(visible, sort, { listed, due: dueStates }), [visible, sort, listed, dueStates]);
  // A query that folds to nothing (a lone vowel mark or tatweel) narrows nothing, as filterPlants reads it.
  const filtering = site !== "all" || zone !== null || species !== null || isSearch(query);
  // Under "What is due" the cards wait for the marks, so that they do not move under a finger when they arrive.
  const awaitingDue = sort === "due" && dueStatus === "loading";

  function retry() {
    setError(null);
    setLoading(true);
    setAttempt((n) => n + 1);
  }

  /** The list read again after a move or its Undo: the latest read wins, and a failed one leaves the list as the write left it. */
  function readAgain() {
    readSeq.current += 1;
    const seq = readSeq.current;
    listPlants()
      .then((rows) => {
        if (seq !== readSeq.current) return;
        setPlants(rows);
        afterRead(rows);
      })
      .catch(() => undefined);
  }

  function chooseSite(next: SiteChoice) {
    setSite(next);
    writeStored(FILTER_KEY, next);
    // A Choose kept for the site comes back on it, with the species and the search it had: no fallback below.
    if (showSite(next)) return;
    // The species stays while it has a plant under the new site's zone.
    const nextZone = keptZone(base, next, next === "all" ? null : readStoredZone(zoneRaw, next));
    setSpeciesId(speciesFits(base, next, nextZone, species) ? species : null);
  }

  /** The species and the search of a Choose that comes back. */
  function restoreNarrowing(value: Narrowing) {
    setSpeciesId(value.speciesId);
    setQuery(value.query);
  }

  /**
   * Puts a site's zone chip on a zone, kept on the phone as a tap on it is. From the zones stored on the phone,
   * not this render's: after a move or its Undo it runs seconds later, when another site's chip may have been
   * tapped. Worked out and written here, not in a state updater, which React never runs once the screen has gone:
   * an Undo that ends after leaving Plants still brings the stored chip back.
   */
  function showZone(forSite: Site, next: ZoneChoice) {
    let raw: string | null;
    try {
      raw = localStorage.getItem(ZONE_KEY);
    } catch {
      // storage cannot be read: the last value this screen wrote
      raw = zoneWritten.current;
    }
    const updated = writeStoredZone(raw, forSite, next);
    writeStored(ZONE_KEY, updated);
    zoneWritten.current = updated;
    setZoneRaw(updated);
  }

  function keepZone(next: ZoneChoice) {
    if (site === "all") return;
    showZone(site, next);
  }

  function chooseZone(next: ZoneChoice) {
    keepZone(next);
    // A species with no plant in the zone falls back to All species.
    setSpeciesId(speciesFits(base, site, next, species) ? species : null);
  }

  function chooseSort(next: PlantSort) {
    setSort(next);
    writeStored(SORT_KEY, next);
  }

  function clearFilters() {
    keepZone(null);
    setSpeciesId(null);
    setQuery("");
  }

  function chooseView(next: View) {
    setView(next);
    writeStored(VIEW_KEY, next);
    // The "no position" list belongs to the list view; the map shows every plant the chips and search keep.
    if (next === "map") setMissingOnly(false);
  }

  function showMissing() {
    setMissingOnly(true);
    chooseView("list");
  }

  /** Choose starting from the map: the list's cards are what it ticks. */
  function showList() {
    if (view === "map") chooseView("list");
  }

  /** The tag sheet for what the list shows (the site, zone, species and search in the address), or for given plants: those chosen, or the "no position" list. */
  function printTags() {
    const ids = choose ? choose.ids : missingOnly ? visible.map((p) => p.id) : null;
    const qs = tagsAddress(state.filter, ids);
    navigate(qs ? `/tags?${qs}` : "/tags");
  }

  return (
    <div className="screen">
      <div className="screen-header">
        <h1>{t.plants.title}</h1>
        {plants.length > 0 && (
          <button
            type="button"
            className="icon-btn"
            onClick={printTags}
            disabled={bar?.chosen === 0}
            aria-label={t.plants.printTags}
            title={t.plants.printTags}
          >
            <Printer size={22} aria-hidden />
          </button>
        )}
        {plants.length > 0 && site !== "all" && (
          <button
            type="button"
            className="icon-btn"
            onClick={choose ? leaveChoose : startChoose}
            aria-pressed={choose !== null}
            aria-label={t.plants.choose}
            title={t.plants.choose}
          >
            <ListChecks size={22} aria-hidden />
          </button>
        )}
      </div>

      <ListControls
        query={query}
        onQuery={setQuery}
        site={site}
        onSite={chooseSite}
        view={shownView}
        onView={chooseView}
        zones={state.chips}
        zone={zone}
        onZone={chooseZone}
        species={!loading && plants.length > 0 ? state.options : null}
        speciesId={species}
        onSpecies={setSpeciesId}
        sort={sort}
        onSort={chooseSort}
        locked={choose !== null}
      />

      {error && (
        <Banner kind="error">
          <div className="row between wrap">
            <span className="grow">{error}</span>
            <button type="button" className="link small" onClick={retry}>
              {t.common.retry}
            </button>
          </div>
        </Banner>
      )}

      {loading ? (
        <div className="center">
          <Spinner label={t.common.loading} />
        </div>
      ) : plants.length === 0 ? (
        !error && (
          <div className="center muted empty-state">
            <span className="head-icon" aria-hidden>
              <Sprout size={24} />
            </span>
            <p>{t.plants.empty}</p>
          </div>
        )
      ) : shownView === "map" ? (
        <Suspense
          fallback={
            <div className="center">
              <Spinner label={t.map.loading} />
            </div>
          }
        >
          <PlantMap
            plants={state.shown}
            photos={photos}
            due={due}
            dueStatus={dueStatus}
            today={today}
            filtering={filtering}
            focusId={focusId}
            onShowMissing={showMissing}
            onRetryDue={() => setDueAttempt((n) => n + 1)}
          />
        </Suspense>
      ) : (
        <>
          {missingOnly && (
            <div className="chips" style={{ marginTop: -4 }}>
              <button type="button" className="chip active" onClick={() => setMissingOnly(false)} aria-label={t.plants.noPositionClear}>
                <MapPinOff size={14} aria-hidden />
                {t.plants.noPosition}
                <X size={14} aria-hidden />
              </button>
            </div>
          )}
          {line ? (
            <ChooseLine {...line} />
          ) : (
            <CountLine
              count={visible.length}
              zones={state.chips}
              zone={zone}
              species={state.options}
              speciesId={species}
              query={query}
              onClear={clearFilters}
            />
          )}
          {sort === "due" && dueStatus === "failed" && (
            <p className="row between wrap small" style={{ gap: 8 }}>
              <span className="muted grow">{t.plants.dueFailed}</span>
              <button type="button" className="link small" onClick={() => setDueAttempt((n) => n + 1)}>
                {t.common.retry}
              </button>
            </p>
          )}
          {awaitingDue ? (
            <div className="center">
              <Spinner label={t.common.loading} />
            </div>
          ) : sorted.length === 0 ? (
            <div className="center muted">{filtering || missingOnly ? t.plants.emptyFiltered : t.plants.empty}</div>
          ) : (
            sorted.map((p) => {
              const dueState = sort === "due" ? dueStates?.get(p.id) : undefined;
              if (!choose) {
                return (
                  <Link key={p.id} to={`/plants/${p.id}`} className="card tappable row">
                    <CardBody plant={p} photo={photos.get(p.id)} dueState={dueState} />
                  </Link>
                );
              }
              // In Choose a tap on the card ticks it; its chevron opens the plant, Choose kept.
              const on = ticked.has(p.id);
              return (
                <div key={p.id} className={`card choose-card ${on ? "selected" : ""}`}>
                  <label className="choose-tick">
                    <CardBody
                      plant={p}
                      photo={photos.get(p.id)}
                      dueState={dueState}
                      tick={<input type="checkbox" checked={on} onChange={() => toggleTick(p.id)} aria-label={p.tag} />}
                    />
                  </label>
                  <Link to={`/plants/${p.id}`} className="btn icon-btn choose-open" aria-label={t.today.openPlant(p.tag)}>
                    <ChevronRight size={20} aria-hidden />
                  </Link>
                </div>
              );
            })
          )}
        </>
      )}

      {bar && <ChooseBar {...bar} onPrint={printTags} />}
      {sheet && <MoveSheet {...sheet} />}
      {toast && <Toast key={toast.id} {...toast.props} />}
    </div>
  );
}
