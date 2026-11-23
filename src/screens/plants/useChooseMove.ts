// Choose and Move to zone on the Plants list (Phase 19). Choose's site and ticks are kept for the app
// session, with the species and the search while choosing; the Move sheet adds up the tries of one zone;
// the toast after a move offers Undo. The Plants screen keeps the list, its reads and its filters: it hands
// them in with the few things a move changes on it, and draws the bar, the line, the cards, the sheet and
// the toast from what this returns. The arithmetic of a move and its Undo is in src/lib/plantList.ts.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { t } from "../../i18n";
import { zoneKey } from "../../lib/batches";
import { moveToZone, undoMove } from "../../lib/db";
import { describeError } from "../../lib/errors";
import {
  chosenPlants,
  compareTags,
  keptTicks,
  listAfterMove,
  listAfterUndo,
  moveZones,
  pickTally,
  readTicks,
  tagsOf,
  tickSummary,
  undoLeft,
  undoRecord,
  type SiteChoice,
  type Ticks,
  type UndoRecord,
  type ZoneChoice,
} from "../../lib/plantList";
import type { Toast, ToastKind } from "../../components/Toast";
import type { PlantListItem, Site, ZoneLists } from "../../types";
import type { ChooseBar, ChooseLine } from "./ChooseBar";
import type { MoveOutcome, MoveSheet } from "./MoveSheet";

/** Choose's site and ticks (Phase 19), `{ site, ids }`, in sessionStorage. */
const CHOOSE_KEY = "plantcare.plantsChoose";
const TOAST_MS = 5000;

/** The species and the search, which last as long as Choose while choosing. */
export interface Narrowing {
  speciesId: string | null;
  query: string;
}

/**
 * Choose, kept for the app session as Today keeps its ticks (keptLeftOut): the chevron to a plant's page
 * and the tag sheet unmount the screen, and its state would go with it. A copy in sessionStorage survives
 * a reload and Android discarding the page in the background. Cleared when Choose is left.
 */
let keptChoose: Ticks | null = null;

/**
 * The species and the search while choosing, which outlive the screen with Choose (they clear when you leave
 * otherwise). In memory only: sessionStorage keeps Choose's site and ticks alone.
 */
let keptNarrowing: Narrowing | null = null;

function readChoose(): Ticks | null {
  if (keptChoose) return keptChoose;
  try {
    return readTicks(sessionStorage.getItem(CHOOSE_KEY));
  } catch {
    // storage blocked: nothing kept
    return null;
  }
}

/** Choose as it comes back on a screen showing `site`: only for the site it was made on. */
function chooseFor(site: SiteChoice): Ticks | null {
  const kept = readChoose();
  return kept && kept.site === site ? kept : null;
}

function keepChoose(value: Ticks | null) {
  keptChoose = value;
  if (!value) keptNarrowing = null;
  try {
    if (value) sessionStorage.setItem(CHOOSE_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(CHOOSE_KEY);
  } catch {
    // storage blocked: kept for this session in memory only
  }
}

function keepNarrowing(value: Narrowing) {
  keptNarrowing = value;
}

/** Choose after a read of the list: a ticked plant deleted, or moved to the other site, meanwhile drops out. */
function chooseAfterRead(choose: Ticks | null, rows: PlantListItem[]): Ticks | null {
  if (!choose) return choose;
  const kept = keptTicks(choose, rows);
  return kept.ids.length === choose.ids.length ? choose : kept;
}

/** The species and the search kept with Choose; none after a reload, since sessionStorage keeps Choose's site and ticks alone. */
function savedNarrowing(): Narrowing {
  return { speciesId: keptNarrowing?.speciesId ?? null, query: keptNarrowing?.query ?? "" };
}

/** The species and the search the screen starts with when a Choose kept for `site` comes back on it; null when none is kept for it. */
export function narrowingFor(site: SiteChoice): Narrowing | null {
  return chooseFor(site) ? savedNarrowing() : null;
}

/** The Move sheet while it is open: the plants chosen when it opened, as the list showed them then. */
interface MoveSession {
  site: Site;
  ids: string[];
  /** Their tags the list did not show, for the line under the sheet's title. */
  notShown: string[];
  /** Each one's zone in the list then, which Undo puts back with its exact spelling. */
  before: Map<string, string>;
  /** The zone chip shown then, which Undo returns to. */
  chipBefore: ZoneChoice;
  /** The last pick, while some plants did not move; picks of one zone add up their moved plants. */
  last: (MoveOutcome & { movedIds: string[] }) | null;
}

interface MoveToast {
  id: number;
  kind: ToastKind;
  message: string;
  /** Why an Undo did not finish, on its own line under the message. */
  detail?: string;
  /** What Undo puts back: each moved plant's zone before, at the move's site, while it still holds the zone written. */
  undo?: UndoRecord;
}

/** A fresh key per toast, so a second toast restarts its timer and its entrance. */
let toastCount = 0;
function nextToastId(): number {
  toastCount += 1;
  return toastCount;
}

/** What the Plants screen hands in: the list as it stands, and what a move changes on it. */
export interface ChooseMoveInput {
  /** The site shown: Choose belongs to one site, and a Choose kept for it comes back on it. */
  site: SiteChoice;
  /** The list as read, and as a write left it. */
  plants: PlantListItem[];
  /** The plants the list shows (the zone, the species and the search applied). */
  shown: PlantListItem[];
  /** The zone chip shown, which an Undo returns to. */
  zone: ZoneChoice;
  /** The zone lists of Settings, which order the sheet's zones; null when they could not be read. */
  listed: ZoneLists | null;
  /** The species and the search now, kept with Choose while choosing. */
  narrowing: Narrowing;
  /** Puts back the species and the search of a Choose that comes back. */
  setNarrowing: (value: Narrowing) => void;
  /** Changes the rows as a write left them, before they are read again. */
  patchRows: (patch: (rows: PlantListItem[]) => PlantListItem[]) => void;
  /** Puts a site's zone chip on a zone, kept on the phone. It runs when a write ends, perhaps after the screen has gone, so it works from the zones stored on the phone and writes them itself. */
  showZone: (site: Site, zone: ZoneChoice) => void;
  /** Reads the list again after a write; the screen hands each read that succeeds to `afterRead`. */
  readAgain: () => void;
  /** Shows the list view when the map is shown: Choose ticks the list's cards. */
  showList: () => void;
}

/** What the screen draws Choose and the move from. */
export interface ChooseMove {
  /** Choose's site and ticks; null when not choosing. */
  choose: Ticks | null;
  /** The ids ticked, for the cards. */
  ticked: Set<string>;
  /** The header's Choose: a Choose kept for the site comes back, otherwise one starts with nothing ticked; from the map, on the list. */
  startChoose: () => void;
  /** Done, Back with no sheet open, or the header's Choose tapped again: Choose and what it kept are cleared. */
  leaveChoose: () => void;
  /** A site chip: Choose of another site ends; a Choose kept for `next` comes back with its species and search, and then this returns true. */
  showSite: (next: SiteChoice) => boolean;
  /** Each read of the list that succeeds: ticks of plants no longer in it, or now at the other site, drop out. The same function on every render. */
  afterRead: (rows: PlantListItem[]) => void;
  /** A card's tap. */
  toggleTick: (id: string) => void;
  /** The line above the cards while choosing. */
  line: ComponentProps<typeof ChooseLine> | null;
  /** The bar while choosing, without its printer, which prints what the screen's Print tags prints. */
  bar: Omit<ComponentProps<typeof ChooseBar>, "onPrint"> | null;
  /** The Move sheet while it is open. */
  sheet: ComponentProps<typeof MoveSheet> | null;
  /** The toast, keyed by its id (a new toast restarts its timer and entrance); none while the sheet is open. */
  toast: { id: number; props: ComponentProps<typeof Toast> } | null;
}

export function useChooseMove(input: ChooseMoveInput): ChooseMove {
  const { site, plants, shown, zone, listed, narrowing, setNarrowing, patchRows, showZone, readAgain, showList } = input;
  const { speciesId, query } = narrowing;
  // Choose comes back for the site it was made on; kept for another one (an address with ?focus shows every site), it waits.
  const [choose, setChoose] = useState<Ticks | null>(() => chooseFor(site));
  const [moveSheet, setMoveSheet] = useState<MoveSession | null>(null);
  const [writing, setWriting] = useState(false);
  const [toast, setToast] = useState<MoveToast | null>(null);
  const [undoing, setUndoing] = useState(false);
  // The list as last read, which a Choose brought back by a site chip is checked against; null until a read lands.
  const lastRead = useRef<PlantListItem[] | null>(null);

  // Choose's ticks follow it to memory and sessionStorage, the species and the search to memory; leaving
  // Choose clears them (leaveChoose).
  useEffect(() => {
    if (!choose) return;
    keepChoose(choose);
    keepNarrowing({ speciesId, query });
  }, [choose, speciesId, query]);

  // The toast waits under the Move sheet and while its Undo runs; once in sight it stays 5 s.
  useEffect(() => {
    if (!toast || moveSheet || undoing) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast, moveSheet, undoing]);

  const ticked = useMemo(() => new Set(choose?.ids ?? []), [choose]);
  // What the bar counts and the sheet moves: none while the list loads or after its read failed, ticks kept.
  const chosen = useMemo(() => (choose ? chosenPlants(choose, plants) : []), [choose, plants]);

  const afterRead = useCallback((rows: PlantListItem[]) => {
    lastRead.current = rows;
    setChoose((c) => chooseAfterRead(c, rows));
  }, []);

  /** A kept Choose on screen again, with its species and search, as when the screen mounts on its site. */
  function resume(kept: Ticks) {
    // A read already in: drop what it no longer holds. A read still under way does it when it lands (afterRead).
    setChoose(lastRead.current ? chooseAfterRead(kept, lastRead.current) : kept);
    setNarrowing(savedNarrowing());
  }

  function showSite(next: SiteChoice): boolean {
    if (choose) {
      // Choose belongs to one site (its chips are disabled while choosing).
      if (choose.site !== next) leaveChoose();
      return false;
    }
    const kept = chooseFor(next);
    if (!kept) return false;
    resume(kept);
    return true;
  }

  function startChoose() {
    if (site === "all") return;
    // Choose ticks the list's cards: from the map it opens on the list (the switch is disabled meanwhile).
    showList();
    // A Choose kept for the site comes back: an empty one is never written over its ticks.
    const kept = chooseFor(site);
    if (kept) resume(kept);
    else setChoose({ site, ids: [] });
  }

  /** Done, Back with no sheet open, or the header's Choose tapped again. */
  function leaveChoose() {
    keepChoose(null);
    setChoose(null);
  }

  function toggleTick(id: string) {
    setChoose((c) => c && { site: c.site, ids: c.ids.includes(id) ? c.ids.filter((x) => x !== id) : [...c.ids, id] });
  }

  function tickShown() {
    setChoose((c) => {
      if (!c) return c;
      const have = new Set(c.ids);
      return { site: c.site, ids: [...c.ids, ...shown.map((p) => p.id).filter((id) => !have.has(id))] };
    });
  }

  function untickAll() {
    setChoose((c) => c && { site: c.site, ids: [] });
  }

  function openMove() {
    // No sheet for 0 plants: none of the ticks is in the list while it loads, or after its read failed.
    if (!choose || chosen.length === 0 || undoing) return;
    const shownIds = new Set(shown.map((p) => p.id));
    setMoveSheet({
      site: choose.site,
      ids: chosen.map((p) => p.id),
      notShown: chosen
        .filter((p) => !shownIds.has(p.id))
        .map((p) => p.tag)
        .sort(compareTags),
      before: new Map(chosen.map((p) => [p.id, p.zone])),
      chipBefore: zone,
      last: null,
    });
  }

  /** The Move sheet's pick, and its Try again: every plant chosen when the sheet opened goes to the zone. */
  async function moveTo(picked: string) {
    const session = moveSheet;
    if (!session || writing) return;
    setWriting(true);
    try {
      const r = await moveToZone(session.ids, session.site, picked);
      // Picks of one zone add up: a plant a first try moved stays counted after a second try cut off early.
      const { moved: movedIds, failed: failedIds } = pickTally(session.ids, session.last, picked, r.moved);
      if (r.moved.length > 0) landed(session, picked, movedIds);
      // Nothing known to have moved, yet a write cut off may have landed, and a plant may have left the site:
      // the list follows the table as soon as a read gets through (landed reads it again itself).
      else if (r.error || failedIds.length > 0) readAgain();
      if (failedIds.length === 0) {
        setMoveSheet(null);
        return;
      }
      setMoveSheet({
        ...session,
        last: {
          zone: picked,
          moved: movedIds.length,
          movedIds,
          failed: tagsOf(plants, failedIds),
          error: r.error ? describeError(r.error) : null,
          unread: r.unread,
        },
      });
    } finally {
      // Whatever happens, so the sheet is never left locked.
      setWriting(false);
    }
  }

  /** After a move with plants moved: the list as the write left it (then read again), the chip on the zone, the moved plants alone ticked, the toast with Undo. */
  function landed(session: MoveSession, picked: string, movedIds: string[]) {
    // moveToZone writes the zone trimmed.
    const written = picked.trim();
    patchRows((rows) => listAfterMove(rows, movedIds, written));
    readAgain();
    showZone(session.site, zoneKey(written));
    // So the printer prints exactly them.
    setChoose((c) => c && { site: c.site, ids: movedIds });
    setToast({
      id: nextToastId(),
      kind: "done",
      message: t.plants.moved(movedIds.length, written),
      undo: undoRecord(session, written, movedIds),
    });
  }

  async function undo() {
    const u = toast?.undo;
    if (!u || undoing) return;
    setUndoing(true);
    try {
      const r = await undoMove(u.previous, u.site, u.zone);
      patchRows((rows) => listAfterUndo(rows, u.previous, r.moved));
      readAgain();
      // The chip goes back to the zone shown before the move, unless nothing went back.
      if (r.moved.length > 0) showZone(u.site, u.chipBefore);
      const left = undoLeft(u.previous, r.moved);
      const notBack = tagsOf(plants, left.map((p) => p.id));
      if (notBack.length === 0) {
        setToast(null);
        return;
      }
      // Cut off (no connection, a weak signal): the toast says why, and its Undo tries again for the plants not back,
      // whose zones before it alone still holds. Without an error they were moved elsewhere since, and stay there.
      setToast({
        id: nextToastId(),
        kind: "skip",
        message: t.plants.notBack(notBack.length, notBack.join(", ")),
        detail: r.error ? describeError(r.error) : undefined,
        undo: r.error ? { ...u, previous: left } : undefined,
      });
    } finally {
      // Whatever happens, so Move to zone and the toast's timer are never held for good.
      setUndoing(false);
    }
  }

  return {
    choose,
    ticked,
    startChoose,
    leaveChoose,
    showSite,
    afterRead,
    toggleTick,
    line: choose && { ...tickSummary(choose, shown), anyShown: shown.length > 0, onTickShown: tickShown, onUntickAll: untickAll },
    bar: choose && { chosen: chosen.length, busy: undoing, onMove: openMove, onDone: leaveChoose },
    sheet: moveSheet && {
      count: moveSheet.ids.length,
      notShown: moveSheet.notShown,
      zones: moveZones(plants, moveSheet.site, listed?.[moveSheet.site] ?? null),
      busy: writing,
      outcome: moveSheet.last,
      onPick: (z: string) => void moveTo(z),
      onClose: () => setMoveSheet(null),
    },
    // The sheet is a full-screen layer: under it the toast's 5 s would pass unseen, so it waits.
    toast:
      toast && !moveSheet
        ? {
            id: toast.id,
            props: { kind: toast.kind, message: toast.message, detail: toast.detail, onUndo: toast.undo ? () => void undo() : undefined, undoing },
          }
        : null,
  };
}
