// The Plants list's controls (Phase 19), from the top: the search, the site chips with the List / Map
// switch on one line, the chosen site's zone chips on a row that scrolls sideways, and the Species and
// Sort pickers. CountLine is the list's line above the cards: how many plants show, what narrows them,
// and one button that clears the zone, the species and the search. The screen holds every choice.
import { useEffect, useRef } from "react";
import { List, Map as MapIcon, X } from "lucide-react";
import { t } from "../../i18n";
import {
  isSearch,
  PLANT_SORTS,
  readStoredSort,
  type ListZoneChip,
  type PlantSort,
  type SiteChoice,
  type SpeciesOption,
  type ZoneChip,
  type ZoneChoice,
} from "../../lib/plantList";
import { SearchBox } from "../../components/SearchBox";
import { SiteLabel } from "../../components/TypeIcon";
import { SITES } from "../../types";

export type View = "list" | "map";

const SITE_CHOICES: SiteChoice[] = ["all", ...SITES];

/** A zone chip's words: the screen's own for All zones and No zone, the zone's spelling otherwise. */
function zoneLabel(chip: ZoneChip): string {
  return chip.zone === null ? t.plants.allZones : chip.zone === "" ? t.plants.noZone : chip.label;
}

interface Props {
  query: string;
  onQuery: (query: string) => void;
  site: SiteChoice;
  onSite: (site: SiteChoice) => void;
  view: View;
  onView: (view: View) => void;
  /** The chosen site's zone chips: none with every site, or when no plant of the site has a zone. */
  zones: ListZoneChip[];
  zone: ZoneChoice;
  onZone: (zone: ZoneChoice) => void;
  /** The species to pick from; null hides the pickers (the list is loading or has no plant). */
  species: SpeciesOption[] | null;
  speciesId: string | null;
  onSpecies: (id: string | null) => void;
  sort: PlantSort;
  onSort: (sort: PlantSort) => void;
  /** While choosing: the site chips and the List / Map switch are disabled, so leaving Choose is always deliberate. */
  locked: boolean;
}

export function ListControls({ query, onQuery, site, onSite, view, onView, zones, zone, onZone, species, speciesId, onSpecies, sort, onSort, locked }: Props) {
  const zoneRow = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The chosen zone in sight on a row wider than the screen. Without block "nearest" the default
    // ("start") would also scroll the page to bring the row to its top.
    zoneRow.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [site, zone]);

  return (
    <>
      <SearchBox value={query} onChange={onQuery} placeholder={t.plants.searchPlaceholder} />

      <div className="site-line">
        <div className="chips" role="group" aria-label={t.record.site}>
          {SITE_CHOICES.map((s) => (
            <button type="button" key={s} className={`chip ${site === s ? "active" : ""}`} aria-pressed={site === s} disabled={locked} onClick={() => onSite(s)}>
              {s === "all" ? t.common.all : <SiteLabel site={s} />}
            </button>
          ))}
        </div>
        <div className="view-switch" role="group" aria-label={t.plants.view}>
          <button type="button" className="icon-btn" aria-pressed={view === "list"} disabled={locked} onClick={() => onView("list")} aria-label={t.plants.viewList} title={t.plants.viewList}>
            <List size={20} aria-hidden />
          </button>
          <button type="button" className="icon-btn" aria-pressed={view === "map"} disabled={locked} onClick={() => onView("map")} aria-label={t.plants.viewMap} title={t.plants.viewMap}>
            <MapIcon size={20} aria-hidden />
          </button>
        </div>
      </div>

      {zones.length > 0 && (
        <div ref={zoneRow} className="chips scroll zone-row" role="group" aria-label={t.record.zone}>
          {zones.map((chip) => (
            <button
              type="button"
              key={chip.zone === null ? "all" : `zone:${chip.zone}`}
              // Muted: the species picked has no plant here, so the count is the whole zone's and a tap drops the species.
              className={`chip ${zone === chip.zone ? "active" : ""} ${chip.dropsSpecies ? "drops-species" : ""}`}
              aria-pressed={zone === chip.zone}
              onClick={() => onZone(chip.zone)}
            >
              {zoneLabel(chip)}
              <span className="chip-count">{chip.count}</span>
            </button>
          ))}
        </div>
      )}

      {species && (
        <div className="pickers">
          <select value={speciesId ?? ""} onChange={(e) => onSpecies(e.target.value || null)} aria-label={t.species.title}>
            <option value="">{t.plants.allSpecies}</option>
            {species.map((o) => (
              <option key={o.id} value={o.id}>{`${o.label} (${o.count})`}</option>
            ))}
          </select>
          {view === "list" && (
            <select value={sort} onChange={(e) => onSort(readStoredSort(e.target.value))} aria-label={t.plants.sort}>
              {PLANT_SORTS.map((s) => (
                <option key={s} value={s}>
                  {t.plants.sorts[s]}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </>
  );
}

interface CountProps {
  count: number;
  zones: ZoneChip[];
  zone: ZoneChoice;
  species: SpeciesOption[];
  speciesId: string | null;
  query: string;
  onClear: () => void;
}

/** "12 plants · Row 3 · Olive": what narrows the list beyond the site, with the button that clears it. */
export function CountLine({ count, zones, zone, species, speciesId, query, onClear }: CountProps) {
  const chip = zone === null ? undefined : zones.find((c) => c.zone === zone);
  const picked = speciesId === null ? undefined : species.find((o) => o.id === speciesId);
  // Named only while it narrows the list: a query that folds to nothing is no search (filterPlants).
  const q = isSearch(query) ? query.trim() : "";
  const narrowing = [chip && zoneLabel(chip), picked?.label, q && t.plants.searched(q)].filter((part): part is string => !!part);
  return (
    <div className="count-line">
      <span className="grow clamp-1 small muted">{[t.plants.count(count), ...narrowing].join(" · ")}</span>
      {narrowing.length > 0 && (
        <button type="button" className="icon-btn" onClick={onClear} aria-label={t.plants.clearFilters} title={t.plants.clearFilters}>
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}
