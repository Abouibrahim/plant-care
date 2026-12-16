// The calculators' data on a screen (Phase 22): the grower's products and sprayer sizes, and the
// water numbers. Each starts from the copy kept on the phone, so the spray mix and the blend open
// with no signal; a read with a session then replaces it and is kept. Without a session (the
// offline shell) no read is made, since one would go out under the anon key and come back empty.
// The shelf is saved only once it has been read from the server, so a stale copy on the phone never
// overwrites products saved since.
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { DEFAULT_WATER_SETTINGS, type SprayShelf, type WaterSettings } from "../types";
import { useAuth } from "./auth-context";
import { keepShelf, keptShelf, keepWater, keptWater } from "./calcKept";
import { loadSprayShelf, loadWaterSettings, saveSprayShelf, SettingsUnavailable } from "./db";
import { describeError, isNetworkFailure, phoneOnline } from "./errors";
import { WRITE_TIMEOUT_MS } from "./offline";

/**
 * "loading": the read is under way. "ready": the server's copy is shown. "offline": no session, or
 * no connection for the read; the phone's copy is shown. "missing": the settings table does not
 * exist yet. "failed": the read failed for another reason (`error` says why).
 */
export type CalcStatus = "loading" | "ready" | "offline" | "missing" | "failed";

interface ReadState {
  attempt: number;
  status: CalcStatus;
  error: string | null;
}

function failure(err: unknown): Omit<ReadState, "attempt"> {
  if (err instanceof SettingsUnavailable) return { status: "missing", error: null };
  if (isNetworkFailure(err) || !phoneOnline()) return { status: "offline", error: null };
  return { status: "failed", error: describeError(err) };
}

/** A settings row read once a session is there, again on Retry and when the phone comes back online; its value kept on the phone. */
function useKeptRead<T>(load: (signal: AbortSignal) => Promise<T>, keep: (value: T) => void, initial: () => T) {
  const { session } = useAuth();
  const signedIn = session !== null;
  const [value, setValue] = useState<T>(initial);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<ReadState | null>(null);
  // Moved on by every save: a read that started before a save brings an older value, which must not replace the saved one.
  const generation = useRef(0);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const startedAt = generation.current;
    load(AbortSignal.timeout(WRITE_TIMEOUT_MS)).then(
      (v) => {
        if (!live) return;
        if (generation.current === startedAt) {
          setValue(v);
          keep(v);
        }
        setRead({ attempt, status: "ready", error: null });
      },
      (err: unknown) => {
        if (live) setRead({ attempt, ...failure(err) });
      },
    );
    return () => {
      live = false;
    };
  }, [signedIn, attempt, load, keep]);

  useEffect(() => {
    const again = () => setAttempt((a) => a + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []);

  const current = read && read.attempt === attempt ? read : null;
  const status: CalcStatus = !signedIn ? "offline" : current ? current.status : "loading";
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  /** A value just saved on the server: shown and kept, and no read already on its way replaces it. */
  const replace = useCallback(
    (v: T) => {
      generation.current += 1;
      setValue(v);
      keep(v);
    },
    [keep],
  );
  return { value, status, error: current?.error ?? null, retry, replace };
}

const EMPTY_SHELF: SprayShelf = { products: [], tanks: [] };

export interface SprayShelfView {
  shelf: SprayShelf;
  status: CalcStatus;
  /** Why the read failed, when the status is "failed". */
  error: string | null;
  saving: boolean;
  /** Saves the whole shelf: null once saved (and kept on the phone), otherwise what to tell the grower. */
  save: (next: SprayShelf) => Promise<string | null>;
  retry: () => void;
}

export function useSprayShelf(): SprayShelfView {
  const { value: shelf, status, error, retry, replace } = useKeptRead(loadSprayShelf, keepShelf, () => keptShelf() ?? EMPTY_SHELF);
  const [saving, setSaving] = useState(false);

  const save = useCallback(
    async (next: SprayShelf): Promise<string | null> => {
      if (status === "missing") return t.settings.zones.missingTable;
      if (status !== "ready") return t.calc.offline;
      setSaving(true);
      try {
        replace(await saveSprayShelf(next, AbortSignal.timeout(WRITE_TIMEOUT_MS)));
        return null;
      } catch (err) {
        return `${t.calc.saveFailed}: ${describeError(err)}`;
      } finally {
        setSaving(false);
      }
    },
    [status, replace],
  );

  return { shelf, status, error, saving, save, retry };
}

export interface WaterSettingsView {
  settings: WaterSettings;
  status: CalcStatus;
}

/**
 * The water figures the Settings card opens with. With a session, the server's row, kept on the
 * phone. Without one (the offline shell), the phone's copy or the starting values, and no read: a
 * read under the anon key finds no row, and keeping what it brings would put the starting values
 * over the grower's own figures.
 */
export async function openWaterFigures(signedIn: boolean, signal?: AbortSignal): Promise<{ settings: WaterSettings; fromServer: boolean }> {
  if (!signedIn) return { settings: keptWater() ?? DEFAULT_WATER_SETTINGS, fromServer: false };
  const settings = await loadWaterSettings(signal);
  keepWater(settings);
  return { settings, fromServer: true };
}

/** The water numbers for the calculators: the phone's copy at once (the starting values without one), then the server's. */
export function useWaterSettings(): WaterSettingsView {
  const { value, status } = useKeptRead(loadWaterSettings, keepWater, () => keptWater() ?? DEFAULT_WATER_SETTINGS);
  return { settings: value, status };
}
