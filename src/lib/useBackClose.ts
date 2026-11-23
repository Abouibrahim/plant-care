// The system back gesture closes a full-screen sheet instead of leaving the plant. A sheet is React
// state, not a route, so back used to pop the router and unmount it mid-call. The hook pushes one
// history entry when the sheet opens and listens for it being popped; while the sheet is busy (a
// paid call out, a save running) the entry is pushed again so the sheet stays and nothing is lost.
// Each marker owns its entry (Phase 19): the Plants list's Choose holds one of its own, and the Move
// sheet opened from it pushes a sheet's entry above it, so Back closes the sheet first, then Choose.
import { useEffect, useRef } from "react";

/** The marker of the sheets' entry, as every sheet before Phase 19 used it. */
const SHEET_MARKER = "plantcareSheet";

/** The router keeps its own fields in history.state (`idx`); the marker is added beside them, and beside an entry's other markers. */
function markedState(marker: string): Record<string, unknown> {
  return { ...((window.history.state as Record<string, unknown> | null) ?? {}), [marker]: true };
}

function isMarked(marker: string): boolean {
  return (window.history.state as Record<string, unknown> | null)?.[marker] === true;
}

/** Hooks mounted right now, per marker; a cleanup gives up its entry only when none of its marker claims it again at once. */
const mounted = new Map<string, number>();

/**
 * `onClose` may return false to keep the sheet open (the grower declined to lose unsaved work); the
 * history entry is then pushed back so the next back gesture asks again instead of leaving the plant.
 * `marker` names the entry: a sheet keeps the default; Choose passes its own.
 */
export function useBackClose(onClose: () => boolean | void, locked: boolean, marker: string = SHEET_MARKER): void {
  const closeRef = useRef(onClose);
  const lockedRef = useRef(locked);
  useEffect(() => {
    closeRef.current = onClose;
    lockedRef.current = locked;
  });

  useEffect(() => {
    mounted.set(marker, (mounted.get(marker) ?? 0) + 1);
    // StrictMode mounts, cleans up and mounts again in development: the entry pushed the first time is reused.
    if (!isMarked(marker)) window.history.pushState(markedState(marker), "");
    let poppedAway = false;
    const onPop = () => {
      // Ours pushed back while locked, or an entry above ours popped (a sheet opened over Choose closing):
      // the app opens one sheet at a time.
      if (isMarked(marker)) return;
      if (lockedRef.current || closeRef.current() === false) {
        window.history.pushState(markedState(marker), "");
        return;
      }
      poppedAway = true;
    };
    window.addEventListener("popstate", onPop);
    return () => {
      mounted.set(marker, (mounted.get(marker) ?? 1) - 1);
      window.removeEventListener("popstate", onPop);
      if (poppedAway || !isMarked(marker)) return;
      // Closed by its button: drop the entry so back does not need a second tap. Deferred, so a
      // sheet mounted again at once (StrictMode, or one sheet replacing another) keeps it instead.
      queueMicrotask(() => {
        if (mounted.get(marker) === 0 && isMarked(marker)) window.history.back();
      });
    };
  }, [marker]);
}
