// The plant a diagnosis from Capture is for (0.21.0): groups of plants offered first (near where the
// photo was taken, or of the species Claude named), each row with its distance when known, then a
// search over every plant. One plant is chosen at a time; the caller adds its own rows below the
// search ("Not one of my plants").
import { useMemo, useState, type ReactNode } from "react";
import { SearchBox } from "../../components/SearchBox";
import { t } from "../../i18n";
import { filterPlants, isSearch } from "../../lib/plantList";
import type { PlantListItem } from "../../types";

/** Rows a group or the search shows at most; past that, a line asks for another letter. */
export const PICK_SHOWN = 8;

export interface PickRowData {
  plant: PlantListItem;
  /** Whole metres from the photo or the phone, when known. */
  metres?: number;
}

export interface PickGroup {
  key: string;
  title: string;
  rows: PickRowData[];
  /** Said below the title: why the group is empty, a locating state, a button. */
  note?: ReactNode;
}

interface Props {
  plants: PlantListItem[];
  groups: PickGroup[];
  chosenId: string | null;
  disabled: boolean;
  onPick: (plant: PlantListItem) => void;
  children?: ReactNode;
}

function byTag(a: PlantListItem, b: PlantListItem): number {
  return a.tag.localeCompare(b.tag, undefined, { numeric: true });
}

/** One plant as a choice: its tag, its species and where it stands, and its distance when known. */
export function PickRow({ row, chosen, disabled, onPick }: { row: PickRowData; chosen: boolean; disabled: boolean; onPick: () => void }) {
  const p = row.plant;
  const name = p.species?.common_names.en || p.species?.scientific_name || "";
  const where = [t.site[p.site], p.zone.trim()].filter(Boolean).join(" · ");
  return (
    <button type="button" className={`pick-row ${chosen ? "active" : ""}`} aria-pressed={chosen} disabled={disabled} onClick={onPick}>
      <span className="grow">
        <span className="pick-title">
          {p.tag}
          {p.quantity > 1 && <span className="muted"> ×{p.quantity}</span>}
        </span>
        <span className="pick-sub small muted">{[name, where].filter(Boolean).join(" · ")}</span>
      </span>
      {row.metres !== undefined && <span className="pick-metres small muted">{t.diagnoseAny.distance(row.metres)}</span>}
    </button>
  );
}

export function PlantPicker({ plants, groups, chosenId, disabled, onPick, children }: Props) {
  const [q, setQ] = useState("");
  const searching = isSearch(q);
  const matches = useMemo(
    () => (searching ? filterPlants(plants, { site: "all", zone: null, speciesId: null, q }).sort(byTag) : []),
    [plants, q, searching],
  );

  return (
    <div className="pick">
      {groups.map((g) => (
        <section key={g.key} className="pick-group" aria-label={g.title}>
          <h3>{g.title}</h3>
          {g.rows.slice(0, PICK_SHOWN).map((row) => (
            <PickRow key={row.plant.id} row={row} chosen={row.plant.id === chosenId} disabled={disabled} onPick={() => onPick(row.plant)} />
          ))}
          {g.rows.length > PICK_SHOWN && <p className="small muted">{t.diagnoseAny.more(g.rows.length - PICK_SHOWN)}</p>}
          {g.note}
        </section>
      ))}

      <section className="pick-group">
        <SearchBox value={q} onChange={setQ} placeholder={t.diagnoseAny.searchPlaceholder} />
        {searching && matches.length === 0 && <p className="small muted">{t.diagnoseAny.noMatch}</p>}
        {matches.slice(0, PICK_SHOWN).map((plant) => (
          <PickRow key={plant.id} row={{ plant }} chosen={plant.id === chosenId} disabled={disabled} onPick={() => onPick(plant)} />
        ))}
        {matches.length > PICK_SHOWN && <p className="small muted">{t.diagnoseAny.more(matches.length - PICK_SHOWN)}</p>}
        {children}
      </section>
    </div>
  );
}
