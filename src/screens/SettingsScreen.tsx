import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Bell,
  CircleUser,
  CloudSun,
  Coins,
  DatabaseBackup,
  Download,
  Droplets,
  Info,
  Languages,
  LogOut,
  MapPin,
  Plus,
  Share2,
  Smartphone,
  Sprout,
  X,
  type LucideIcon,
} from "lucide-react";
import { Banner } from "../components/Banner";
import { PlantAgeCard } from "../components/PlantAgeCard";
import { Spinner } from "../components/Spinner";
import { SiteLabel } from "../components/TypeIcon";
import { lang, LANGS, storedLang, storeLang, t, type Lang } from "../i18n";
import { useAuth } from "../lib/auth-context";
import { BACKUP_LAST_KEY, BackupRefused, lastBackupLine, takeBackup, type BackupProgress } from "../lib/backup";
import { BACKUP_TABLES, backupFileName } from "../lib/backupFile";
import { downloadText } from "../lib/csv";
import { localIsoDate, toLocalDate } from "../lib/dates";
import {
  emptyZones,
  getSetting,
  listWeather,
  loadDailyRecord,
  loadDailyStart,
  loadLang,
  loadUsage,
  loadWeatherSettings,
  loadZones,
  siteZones,
  saveLang,
  saveWaterSettings,
  saveWeatherSettings,
  saveZones,
  setSetting,
  SettingsUnavailable,
  WeatherUnavailable,
} from "../lib/db";
import { describeError } from "../lib/errors";
import { exportPlantsCsv, exportTasksCsv, type ExportResult } from "../lib/export";
import { syncLangWithServer } from "../lib/langSync";
import { canShareFiles, shareFile } from "../lib/share";
import { storeTaskDerja, taskDerjaOn } from "../lib/taskDerja";
import { disablePush, enablePush, getPushState, PushError, type PushState } from "../lib/push";
import { runState } from "../lib/record";
import { estimateCost, formatDollars, monthOf, previousMonth, PRICES_PER_MILLION } from "../lib/usage";
import { keepWater } from "../lib/calcKept";
import { openWaterFigures } from "../lib/useCalc";
import { WRITE_TIMEOUT_MS } from "../lib/offline";
import { rainShare, readWaterFields, waterProblem, type WaterFields, type WaterProblem } from "../lib/waterBlend";
import { TOWN } from "../lib/weather";
import { blendText } from "./calc/blend";
import {
  DEFAULT_WATER_SETTINGS,
  RAIN_SKIP_CHOICES,
  SALT_LEVELS,
  SITES,
  USAGE_ROUTES,
  type DailyRecord,
  type DailyStart,
  type SaltLevel,
  type Site,
  type UsageLedger,
  type WeatherDay,
  type WaterSettings,
  type WeatherSettings,
  type ZoneLists,
} from "../types";

import { APP_VERSION } from "../version";

/** A write to the settings table that hangs this long is given up, so the screen never waits on it. */
const SETTING_WRITE_TIMEOUT_MS = 5_000;


/** A card heading: the section's icon on a tinted tile, the title, and anything at the right end. */
function CardHead({ icon: Icon, tone = "", title, children }: { icon: LucideIcon; tone?: string; title: string; children?: ReactNode }) {
  return (
    <div className="card-head">
      <span className={`head-icon ${tone}`} aria-hidden>
        <Icon size={22} />
      </span>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** Turn the digest on or off on this phone, with the reason when it cannot be turned on. */
function RemindersCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = t.settings.reminders;

  useEffect(() => {
    let active = true;
    getPushState()
      .then((next) => {
        if (active) setState(next);
      })
      .catch(() => {
        if (active) setState("unsupported");
      });
    return () => {
      active = false;
    };
  }, []);

  async function toggle() {
    if (busy || state === null) return;
    setBusy(true);
    setError(null);
    try {
      setState(state === "on" ? await disablePush() : await enablePush({ denied: s.denied, failed: s.failed }));
    } catch (err) {
      if (err instanceof PushError) setState(err.state);
      // A PushError may carry the card's own line as its reason: then the line is said once.
      const line = state === "on" ? s.stopFailed : s.failed;
      const why = describeError(err);
      setError(why === line ? line : `${line}: ${why}`);
    } finally {
      setBusy(false);
    }
  }

  const label: Record<PushState, string> = {
    on: s.on,
    off: s.off,
    blocked: s.blocked,
    unsupported: s.unsupported,
    "no-key": s.noKey,
  };
  const hint: Record<PushState, string> = {
    on: s.onHint,
    off: s.offHint,
    blocked: s.blockedHint,
    unsupported: s.unsupportedHint,
    "no-key": s.noKeyHint,
  };
  const pill = state === "on" ? "ok" : state === "off" ? "" : state === "blocked" ? "danger" : "warn";
  const canToggle = state === "on" || state === "off";

  return (
    <div className="card">
      <CardHead icon={Bell} tone="sun" title={s.title}>
        {state && <span className={`pill ${pill}`}>{label[state]}</span>}
      </CardHead>
      <p className="small">{s.body}</p>
      {state === null ? (
        <Spinner label={t.common.loading} />
      ) : (
        <>
          <p className="muted small">{hint[state]}</p>
          {error && <Banner kind="error">{error}</Banner>}
          {canToggle && (
            <button type="button" className={`block ${state === "on" ? "" : "primary"}`} onClick={() => void toggle()} disabled={busy}>
              {busy ? <Spinner label={s.working} /> : state === "on" ? s.turnOff : s.turnOn}
            </button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * English or French. `t` is a constant imported by every screen, so the choice is stored and the
 * app reloaded; the service worker serves the shell from its cache, so this works offline too. The
 * choice also goes to the settings table (Phase 14), where the morning run reads it for the
 * notifications and the notes it writes; without a connection that write fails and the server
 * keeps the language it had.
 */
function LanguageCard() {
  const s = t.settings.language;
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  /** The language the server holds: null when no choice has reached it, undefined while unknown or unreadable. */
  const [server, setServer] = useState<Lang | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    // After the start-up write (src/lib/langSync.ts), so the line does not read the row that write
    // is about to replace.
    syncLangWithServer()
      .then(() => loadLang())
      .then((value) => {
        if (active) setServer(value);
      })
      .catch(() => {
        // Offline or no settings table: the line stays out.
      });
    return () => {
      active = false;
    };
  }, []);

  async function choose(next: Lang) {
    if (next === lang || switching) return;
    if (!storeLang(next)) {
      setError(s.saveFailed);
      return;
    }
    setSwitching(true);
    // The row for the server, bounded so the switch still works offline; a write that is cut or fails
    // is made again at the next app start (src/lib/langSync.ts).
    await Promise.race([saveLang(next).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, SETTING_WRITE_TIMEOUT_MS))]);
    window.location.reload();
  }

  // Without a choice on this phone the screens follow its language, and the server writes in the
  // language a choice made elsewhere gave it, English until then.
  const serverLine =
    server === undefined ? null : storedLang() === null ? (server ? s.server(s.names[server]) : s.serverDefault) : server === lang ? s.server(s.names[server]) : s.notSynced;

  return (
    <div className="card">
      <CardHead icon={Languages} tone="water" title={s.title} />
      <p className="small">{s.body}</p>
      <div className="segmented" role="radiogroup" aria-label={s.title}>
        {LANGS.map((l) => (
          <button
            type="button"
            key={l}
            role="radio"
            lang={l}
            aria-checked={lang === l}
            className={lang === l ? "active" : ""}
            disabled={switching}
            onClick={() => void choose(l)}
          >
            {s.names[l]}
          </button>
        ))}
      </div>
      {serverLine && (
        <p className="small muted" style={{ margin: "8px 0 0" }}>
          {serverLine}
        </p>
      )}
      {error && (
        <div style={{ marginTop: 10 }}>
          <Banner kind="error">{error}</Banner>
        </div>
      )}
    </div>
  );
}

const Z = t.settings.zones;

/**
 * The zone lists of the two sites, saved as one row of the settings table on every change. Zones
 * used on plants but not listed yet are offered as one-tap additions. Without the table (the ★ SQL
 * of PHASE5.md not run yet) the card shows the instruction instead of the lists.
 */
/** "Tue 4 Nov, 06:41" in the phone's language. */
function runTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** One run as the Settings card tells it: when, what it did, and the phones it reached, or why it stopped. */
function describeRun(record: DailyRecord): string {
  const W = t.weather;
  if (record.error) return W.lastRunFailed(runTime(record.at), record.error);
  const what = [
    W.runCounts(record.created, record.skipped, record.removed + record.expired + record.superseded),
    record.subscriptions > 0 ? W.runPushes(record.pushes_sent, record.pushes_failed, record.subscriptions) : W.runNoPhones,
    record.weather_error ? (record.weather_error.startsWith("rain skip:") ? W.runRainSkipError : W.runWeatherError) : "",
    record.digest_error ?? "",
  ]
    .filter(Boolean)
    .join(", ");
  return W.lastRun(runTime(record.at), what);
}

/**
 * The morning run's line (Phase 14): the day's run and what it did, a start without an end, or
 * nothing yet today with the last run; a warning once the run should have come and has not.
 */
function runLine(record: DailyRecord | null, start: DailyStart | null, now: Date): { text: string; warn: boolean } {
  const W = t.weather;
  const state = runState(record, start, localIsoDate(now), now);
  switch (state.kind) {
    case "never":
      return { text: W.noRunYet, warn: false };
    case "ran":
      return { text: describeRun(state.record), warn: state.record.error !== undefined };
    case "started":
      return {
        text: [state.unfinished ? W.runUnfinished(runTime(state.start.at)) : W.runStarted(runTime(state.start.at)), state.previous ? describeRun(state.previous) : ""].filter(Boolean).join(" "),
        warn: state.unfinished,
      };
    case "pending":
      return { text: [state.late ? W.runMissing : W.noRunToday, state.previous ? describeRun(state.previous) : ""].filter(Boolean).join(" "), warn: state.late };
  }
}

/** Weather (Phase 8): the rain skip and its threshold, the point the forecast is read for, the last fetch, and the morning run's record (Phase 14). */
function WeatherSettingsCard() {
  const W = t.weather;
  const [settings, setSettings] = useState<WeatherSettings | null>(null);
  const [settingsMissing, setSettingsMissing] = useState(false);
  const [latest, setLatest] = useState<WeatherDay | null | undefined>(undefined);
  const [weatherMissing, setWeatherMissing] = useState(false);
  const [run, setRun] = useState<{ record: DailyRecord | null; start: DailyStart | null } | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    loadWeatherSettings()
      .then((s) => {
        if (active) setSettings(s);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof SettingsUnavailable) setSettingsMissing(true);
        else setError(describeError(err));
      });
    Promise.all([loadDailyRecord(), loadDailyStart()])
      .then(([record, start]) => {
        if (active) setRun({ record, start });
      })
      .catch(() => {
        // A failed read says nothing about the run, and without the settings table the instruction above says what to do: the line stays out.
      });
    const today = localIsoDate();
    listWeather(today, today)
      .then((rows) => {
        if (active) setLatest(rows[0] ?? null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        // A failed read says nothing about what is stored: show neither the point nor "not yet".
        if (err instanceof WeatherUnavailable) setWeatherMissing(true);
      });
    return () => {
      active = false;
    };
  }, []);

  async function change(next: WeatherSettings) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      setSettings(await saveWeatherSettings(next));
    } catch (err) {
      setError(`${W.saveFailed}: ${describeError(err)}`);
    } finally {
      setSaving(false);
    }
  }

  const town = latest && latest.lat === TOWN.lat && latest.lng === TOWN.lng;
  return (
    <div className="card">
      <CardHead icon={CloudSun} tone="water" title={W.settingsTitle} />
      {weatherMissing && <Banner kind="warn">{W.unavailable}</Banner>}
      {settingsMissing && <Banner kind="warn">{t.settings.zones.missingTable}</Banner>}
      {settings && (
        <div className="stack">
          <div className="field">
            <span className="small muted" style={{ display: "block", marginBottom: 4 }}>
              {W.rainSkipLabel}
            </span>
            <div className="segmented" role="radiogroup" aria-label={W.rainSkipLabel}>
              {[true, false].map((on) => (
                <button
                  type="button"
                  key={String(on)}
                  role="radio"
                  aria-checked={settings.rain_skip === on}
                  className={settings.rain_skip === on ? "active" : ""}
                  disabled={saving}
                  onClick={() => void change({ ...settings, rain_skip: on })}
                >
                  {on ? W.on : W.off}
                </button>
              ))}
            </div>
          </div>
          {settings.rain_skip && (
            <div className="field">
              <span className="small muted" style={{ display: "block", marginBottom: 4 }}>
                {W.thresholdLabel}
              </span>
              <div className="chips" role="group" aria-label={W.thresholdLabel}>
                {RAIN_SKIP_CHOICES.map((mm) => (
                  <button
                    type="button"
                    key={mm}
                    className={`chip ${settings.rain_mm === mm ? "active" : ""}`}
                    aria-pressed={settings.rain_mm === mm}
                    disabled={saving}
                    onClick={() => void change({ ...settings, rain_mm: mm })}
                  >
                    {mm} mm
                  </button>
                ))}
              </div>
              <p className="small" style={{ margin: 0 }}>
                {W.rainSkipBody(settings.rain_mm)}
              </p>
            </div>
          )}
        </div>
      )}
      {error && <Banner kind="error">{error}</Banner>}
      {!weatherMissing && latest !== undefined && (
        <p className="small muted" style={{ margin: "8px 0 0" }}>
          {latest ? (
            <>
              {town || latest.lat === null || latest.lng === null ? W.pointTown : W.pointFarm(latest.lat, latest.lng)}{" "}
              {W.lastFetch(new Date(latest.fetched_at).toLocaleString())}
            </>
          ) : (
            W.never
          )}
        </p>
      )}
      {run !== undefined &&
        !settingsMissing &&
        (() => {
          const line = runLine(run.record, run.start, new Date());
          return line.warn ? (
            <div style={{ marginTop: 8 }}>
              <Banner kind="warn">{line.text}</Banner>
            </div>
          ) : (
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              {line.text}
            </p>
          );
        })()}
      <p className="small muted" style={{ margin: "4px 0 0" }}>
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          {W.credit}
        </a>
      </p>
    </div>
  );
}

/** The calculators' fields of a water setting: each number as the phone writes it, an empty field for no limit. */
function waterFieldsOf(s: WaterSettings): WaterFields {
  const f = (n: number | null) => (n === null ? "" : t.calc.field(n));
  return {
    well: f(s.well_ec),
    rain: f(s.rain_ec),
    sensitive: f(s.limit.sensitive),
    moderate: f(s.limit.moderate),
    tolerant: f(s.limit.tolerant),
    extra: f(s.extra_pct),
  };
}

/** Water (Phase 22): the salinity of the well and of the rain, the most salt each group of plants takes, and the extra on water with well water in it; the Water calculator splits litres with them. */
function WaterSettingsCard() {
  const W = t.calc.settings;
  const { session } = useAuth();
  const signedIn = session !== null;
  const [fields, setFields] = useState<WaterFields | null>(null);
  // The fields can be changed and saved only once the server's row has been read: the phone's copy is shown read-only.
  const [fromServer, setFromServer] = useState(false);
  const [missing, setMissing] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<WaterProblem | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    // Without a session (the offline shell) this makes no read and shows the phone's copy.
    openWaterFigures(signedIn, AbortSignal.timeout(WRITE_TIMEOUT_MS))
      .then((opened) => {
        if (!active) return;
        setFields(waterFieldsOf(opened.settings));
        setFromServer(opened.fromServer);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof SettingsUnavailable) setMissing(true);
        else setReadError(`${t.calc.settings.readFailed}: ${describeError(err)}`);
      });
    return () => {
      active = false;
    };
  }, [signedIn]);

  function change(patch: Partial<WaterFields>) {
    setFields((f) => (f ? { ...f, ...patch } : f));
    setSaved(false);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!fields || saving || !fromServer) return;
    const next = readWaterFields(fields);
    const wrong = waterProblem(next);
    setProblem(wrong);
    if (wrong) return;
    setSaving(true);
    setError(null);
    try {
      const clean = await saveWaterSettings(next, AbortSignal.timeout(WRITE_TIMEOUT_MS));
      keepWater(clean);
      setFields(waterFieldsOf(clean));
      setSaved(true);
    } catch (err) {
      setError(`${W.saveFailed}: ${describeError(err)}`);
    } finally {
      setSaving(false);
    }
  }

  // Each limit's blend under its field, from the well and rain as typed when they can be read.
  const typed = fields ? readWaterFields(fields) : null;
  const salinity = typed && waterProblem({ ...typed, limit: DEFAULT_WATER_SETTINGS.limit, extra_pct: 0 }) === null ? typed : null;
  const field = (key: keyof WaterFields, label: string, placeholder?: string, hint?: string) => (
    <label className="field" key={key}>
      <span>{label}</span>
      <input
        value={fields?.[key] ?? ""}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        aria-invalid={problem !== null && (problem === key || (problem === "limit" && SALT_LEVELS.includes(key as SaltLevel))) ? true : undefined}
        disabled={saving || !fromServer}
        onChange={(e) => change({ [key]: e.target.value })}
      />
      {hint && <small className="muted field-hint">{hint}</small>}
    </label>
  );

  return (
    <div className="card">
      <CardHead icon={Droplets} tone="water" title={W.title} />
      {missing && <Banner kind="warn">{t.settings.zones.missingTable}</Banner>}
      {readError && <Banner kind="error">{readError}</Banner>}
      {fields && (
        <form onSubmit={(e) => void save(e)} noValidate>
          <p className="small muted">{W.intro}</p>
          {!signedIn && <p className="small muted">{W.offline}</p>}
          <div className="field-row">
            {field("well", W.well)}
            {field("rain", W.rain)}
          </div>
          {SALT_LEVELS.map((level) => {
            const limit = typed?.limit[level];
            const hint = salinity && limit !== undefined && (limit === null || Number.isFinite(limit)) ? blendText(rainShare(limit, salinity)) : undefined;
            return field(level, W.limits[level], W.noLimit, hint);
          })}
          {field("extra", W.extra)}
          {problem && <Banner kind="error">{W.problems[problem]}</Banner>}
          {error && <Banner kind="error">{error}</Banner>}
          {saved && (
            <p className="small" role="status" style={{ margin: "0 0 8px" }}>
              {W.saved}
            </p>
          )}
          <div className="row wrap">
            <button type="submit" className="btn primary" disabled={saving || !fromServer}>
              {saving ? t.common.saving : t.common.save}
            </button>
            <button
              type="button"
              className="btn"
              disabled={saving || !fromServer}
              onClick={() => {
                setFields(waterFieldsOf(DEFAULT_WATER_SETTINGS));
                setProblem(null);
                setSaved(false);
              }}
            >
              {W.defaults}
            </button>
          </div>
          <p className="small muted" style={{ margin: "10px 0 0" }}>
            {W.sources}
          </p>
        </form>
      )}
    </div>
  );
}

/** "November 2026" in the phone's language, from "2026-11". */
function monthLabel(month: string): string {
  const d = toLocalDate(`${month}-01`);
  const label = d ? d.toLocaleDateString(undefined, { month: "long", year: "numeric" }) : month;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Whether task cards show the derja word beside the things they name (Phase 18). Kept on this
 * phone like the language; Today reads it when it opens, so nothing reloads here. The profile
 * tabs and the diagnoses keep their words either way.
 */
function TaskDerjaCard() {
  const s = t.settings.taskDerja;
  const [on, setOn] = useState(taskDerjaOn);
  const [error, setError] = useState<string | null>(null);

  function choose(next: boolean) {
    if (next === on) return;
    if (!storeTaskDerja(next)) {
      setError(s.saveFailed);
      return;
    }
    setError(null);
    setOn(next);
  }

  return (
    <div className="card">
      <CardHead icon={Languages} tone="water" title={s.title} />
      <p className="small">{s.body}</p>
      <div className="segmented" role="radiogroup" aria-label={s.title}>
        <button type="button" role="radio" aria-checked={on} className={on ? "active" : ""} onClick={() => choose(true)}>
          {s.on}
        </button>
        <button type="button" role="radio" aria-checked={!on} className={!on ? "active" : ""} onClick={() => choose(false)}>
          {s.off}
        </button>
      </div>
      {error && <Banner kind="error">{error}</Banner>}
    </div>
  );
}

/**
 * The usage ledger (Phase 14, review 5.3): this month's Claude calls and last month's, with an
 * estimate at list prices (src/lib/usage.ts), read from the rows the functions keep.
 */
function UsageCard() {
  const U = t.settings.usage;
  const [months, setMonths] = useState<Array<{ month: string; ledger: UsageLedger | null }> | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const month = monthOf(localIsoDate());
    const before = previousMonth(month);
    Promise.all([loadUsage(month), loadUsage(before)])
      .then(([now, prev]) => {
        if (active) setMonths([{ month, ledger: now }, { month: before, ledger: prev }]);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof SettingsUnavailable) setMissing(true);
        else setError(`${U.loadFailed}: ${describeError(err)}`);
      });
    return () => {
      active = false;
    };
  }, [U.loadFailed]);

  const current = months?.[0]?.ledger ?? null;
  const byRoute = current
    ? USAGE_ROUTES.filter((route) => (current.by_route[route]?.calls ?? 0) > 0)
        .map((route) => `${current.by_route[route]?.calls ?? 0} ${U.routes[route]}`)
        .join(", ")
    : "";

  return (
    <div className="card">
      <CardHead icon={Coins} tone="sun" title={U.title} />
      <p className="small">{U.body}</p>
      {missing && <Banner kind="warn">{t.settings.zones.missingTable}</Banner>}
      {!missing && months === null && !error && <Spinner label={t.common.loading} />}
      {error && <Banner kind="error">{error}</Banner>}
      {months &&
        months.map(({ month, ledger }, i) => (
          <div key={month} style={{ marginTop: i === 0 ? 0 : 8 }}>
            <p style={{ margin: 0, fontWeight: i === 0 ? 600 : 400 }}>
              {ledger && ledger.calls > 0 ? U.month(monthLabel(month), ledger.calls, formatDollars(estimateCost(ledger))) : U.none(monthLabel(month))}
            </p>
            {i === 0 && ledger && ledger.calls > 0 && (
              <p className="small muted" style={{ margin: "2px 0 0" }}>
                {byRoute && <>{U.byRoute(byRoute)} · </>}
                {U.tokens(ledger.input + ledger.cache_read + ledger.cache_write, ledger.output)}
                {ledger.failed > 0 && <> · {U.failed(ledger.failed)}</>}
                {ledger.fallback > 0 && <> · {U.fallback(ledger.fallback)}</>}
              </p>
            )}
          </div>
        ))}
      {months && (
        <p className="small muted" style={{ margin: "8px 0 0" }}>
          {U.prices(
            formatDollars(PRICES_PER_MILLION.input),
            formatDollars(PRICES_PER_MILLION.output),
            formatDollars(PRICES_PER_MILLION.cache_read),
            formatDollars(PRICES_PER_MILLION.cache_write),
          )}
        </p>
      )}
    </div>
  );
}

function ZonesCard() {
  const [zones, setZones] = useState<ZoneLists | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState<ZoneLists>(emptyZones);
  const [drafts, setDrafts] = useState<Record<Site, string>>({ backyard: "", farm: "" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    loadZones()
      .then((lists) => {
        if (active) setZones(lists);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof SettingsUnavailable) setMissing(true);
        else setError(`${Z.loadFailed}: ${describeError(err)}`);
      });
    Promise.all(SITES.map((site) => siteZones(site)))
      .then((lists) => {
        if (!active) return;
        const next = emptyZones();
        SITES.forEach((site, i) => {
          next[site] = lists[i] ?? [];
        });
        setUsed(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function save(site: Site, list: string[]) {
    if (!zones || saving) return;
    setSaving(true);
    setError(null);
    try {
      setZones(await saveZones({ ...zones, [site]: list }));
    } catch (err) {
      setError(`${Z.saveFailed}: ${describeError(err)}`);
    } finally {
      setSaving(false);
    }
  }

  function add(site: Site, raw: string) {
    if (!zones) return;
    const zone = raw.trim();
    if (!zone) return;
    if (zones[site].some((z) => z.toLowerCase() === zone.toLowerCase())) {
      setError(Z.duplicate);
      return;
    }
    setDrafts((d) => ({ ...d, [site]: "" }));
    void save(site, [...zones[site], zone]);
  }

  function submitDraft(e: FormEvent, site: Site) {
    e.preventDefault();
    add(site, drafts[site]);
  }

  return (
    <div className="card">
      <CardHead icon={MapPin} tone="soil" title={Z.title} />
      <p className="small">{Z.body}</p>
      {missing && <Banner kind="warn">{Z.missingTable}</Banner>}
      {!missing && zones === null && !error && <Spinner label={t.common.loading} />}
      {error && <Banner kind="error">{error}</Banner>}
      {zones &&
        SITES.map((site) => {
          const listed = zones[site];
          const suggestions = used[site].filter((z) => !listed.some((l) => l.toLowerCase() === z.toLowerCase()));
          return (
            <section key={site} className="stack" style={{ marginTop: 12, gap: 8 }}>
              <h3 style={{ margin: 0 }}>
                <SiteLabel site={site} size={18} />
              </h3>
              {listed.length === 0 ? (
                <span className="small muted">{Z.empty}</span>
              ) : (
                <ul className="list-plain" style={{ paddingLeft: 0, listStyle: "none" }}>
                  {listed.map((zone) => (
                    <li key={zone} className="row between" style={{ minHeight: "var(--tap)" }}>
                      <span className="grow">{zone}</span>
                      <button
                        type="button"
                        className="small"
                        disabled={saving}
                        aria-label={Z.remove(zone)}
                        onClick={() => void save(site, listed.filter((z) => z !== zone))}
                      >
                        <X size={16} aria-hidden />
                        {t.common.remove}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {suggestions.length > 0 && (
                <div>
                  <span className="small muted">{Z.fromPlants}</span>
                  <div className="chips" style={{ marginTop: 6, marginBottom: 0 }}>
                    {suggestions.map((zone) => (
                      <button type="button" key={zone} className="chip" disabled={saving} onClick={() => add(site, zone)}>
                        <Plus size={16} aria-hidden />
                        {zone}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <form className="row" onSubmit={(e) => submitDraft(e, site)}>
                <input
                  className="grow"
                  value={drafts[site]}
                  placeholder={Z.placeholder}
                  aria-label={`${t.site[site]}: ${Z.placeholder}`}
                  autoComplete="off"
                  enterKeyHint="done"
                  disabled={saving}
                  onChange={(e) => setDrafts((d) => ({ ...d, [site]: e.target.value }))}
                />
                <button type="submit" className="small" disabled={saving || drafts[site].trim() === ""}>
                  <Plus size={16} aria-hidden />
                  {Z.add}
                </button>
              </form>
            </section>
          );
        })}
    </div>
  );
}

type ExportKind = "plants" | "tasks";

/**
 * A backup handed to Downloads, kept for its note and for Share until a new backup is saved or
 * Settings is left: a run that fails or is refused leaves it in place.
 */
interface SavedBackup {
  /** The file's name in Downloads. */
  file: string;
  /** The day in that name, which the shared copy's name takes too. */
  day: string;
  rows: number;
  text: string;
  /** Whether this phone's share sheet takes files, so Share shows. */
  shareable: boolean;
}

/** A second tap on Share this soon after the first opens no second sheet, as on Today. */
const SHARE_TAP_MS = 1000;

/** What the card says when a backup saved nothing: a refusal in its own words, any other failure with its reason. */
function backupFailure(err: unknown): { kind: "warn" | "error"; text: string } {
  if (err instanceof BackupRefused) return { kind: "warn", text: { notOwner: t.app.notOwner, empty: t.backup.empty, changed: t.backup.changed, session: t.backup.session }[err.reason] };
  return { kind: "error", text: t.backup.failed(describeError(err)) };
}

/** The Last backup line from its settings row; null when the row cannot be read, so no line shows rather than a false "No backup yet". */
async function readLastBackup(): Promise<{ text: string; warn: boolean } | null> {
  try {
    return lastBackupLine(await getSetting<unknown>(BACKUP_LAST_KEY), localIsoDate());
  } catch {
    return null;
  }
}

/**
 * The two CSV downloads, and the full backup (Phase 19): every table the app needs to come back in a
 * new project, in one JSON file handed to Downloads like the CSV files, then to the share sheet as a
 * .txt on a tap of its own, with the date of the last one. One job runs at a time; its button stays
 * at full strength while it runs, the others dimmed. A backup still reading when Settings is left is
 * dropped: its reads stop, and nothing is saved or recorded.
 */
function BackupCard() {
  const s = t.settings.export;
  const B = t.backup;
  const [busy, setBusy] = useState<ExportKind | "backup" | null>(null);
  const [note, setNote] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [saved, setSaved] = useState<SavedBackup | null>(null);
  const [failure, setFailure] = useState<{ kind: "warn" | "error"; text: string } | null>(null);
  const [shareFailed, setShareFailed] = useState(false);
  const [last, setLast] = useState<{ text: string; warn: boolean } | null>(null);
  const mountedRef = useRef(true);
  const lastRead = useRef(0);
  const shareCooling = useRef(false);
  /** Moves on with each share and each backup saved: only the latest share of the file on screen may say it failed. */
  const shareSeq = useRef(0);

  /** Reads the Last backup line; only the latest read is shown, so the one on opening never covers the one after a backup. */
  const readLast = useCallback(() => {
    lastRead.current += 1;
    const read = lastRead.current;
    void readLastBackup().then((line) => {
      if (mountedRef.current && read === lastRead.current) setLast(line);
    });
  }, []);

  useEffect(() => {
    const mounted = mountedRef;
    mounted.current = true;
    readLast();
    return () => {
      mounted.current = false;
    };
  }, [readLast]);

  async function backUp() {
    if (busy) return;
    const now = new Date();
    setBusy("backup");
    setProgress({ table: BACKUP_TABLES[0].name, rows: 0 });
    // The earlier backup's note and Share stay through this run, and after it unless this run saves a
    // new file; a refusal or a failed share from before goes.
    setFailure(null);
    setShareFailed(false);
    let record: { at: string; rows: number };
    try {
      const taken = await takeBackup((p) => {
        // Settings was left: throwing here ends the reads, and the backup is dropped.
        if (!mountedRef.current) throw new Error("Settings was left during the backup");
        setProgress(p);
      }, now);
      if (!mountedRef.current) return;
      const day = localIsoDate(now);
      const file = backupFileName(day, "json");
      downloadText(file, taken.text, "application/json");
      // The new file replaces the earlier one's note; a share of that one still open says nothing now.
      shareSeq.current += 1;
      setSaved({ file, day, rows: taken.rows, text: taken.text, shareable: canShareFiles() });
      setShareFailed(false);
      record = { at: taken.file.made_at, rows: taken.rows };
    } catch (err) {
      if (mountedRef.current) setFailure(backupFailure(err));
      return;
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        setProgress(null);
      }
    }
    // The row the Last backup line reads, written once the file is saved, even if Settings is left
    // meanwhile: a write that fails does not undo the backup.
    try {
      await setSetting(BACKUP_LAST_KEY, record, AbortSignal.timeout(SETTING_WRITE_TIMEOUT_MS));
    } catch {
      // the line read below shows what the table holds
    }
    if (mountedRef.current) readLast();
  }

  /**
   * The saved backup to the share sheet as a .txt, asked for within the tap, during a new backup too;
   * a dismissed sheet changes nothing. A refusal is said in the app's words: the browser's message
   * (NotAllowedError, InvalidStateError) is English whatever the app's language.
   */
  async function share() {
    if (!saved || shareCooling.current) return;
    shareCooling.current = true;
    window.setTimeout(() => {
      shareCooling.current = false;
    }, SHARE_TAP_MS);
    shareSeq.current += 1;
    const seq = shareSeq.current;
    setShareFailed(false);
    try {
      await shareFile(backupFileName(saved.day, "txt"), saved.text);
    } catch {
      if (mountedRef.current && seq === shareSeq.current) setShareFailed(true);
    }
  }

  async function run(kind: ExportKind) {
    if (busy) return;
    setBusy(kind);
    setNote(null);
    try {
      const result: ExportResult = kind === "plants" ? await exportPlantsCsv() : await exportTasksCsv();
      setNote({ kind: "info", text: s.saved(result.rows, result.filename) });
    } catch (err) {
      setNote({ kind: "error", text: `${s.failed}: ${describeError(err)}` });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card">
      <CardHead icon={Download} tone="plum" title={s.title} />
      <p className="small">{s.body}</p>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className={busy === "plants" ? "grow running" : "grow"} disabled={busy !== null} onClick={() => void run("plants")}>
          {busy === "plants" ? (
            <Spinner label={s.working} />
          ) : (
            <>
              <Download size={18} aria-hidden />
              {s.plants}
            </>
          )}
        </button>
        <button type="button" className={busy === "tasks" ? "grow running" : "grow"} disabled={busy !== null} onClick={() => void run("tasks")}>
          {busy === "tasks" ? (
            <Spinner label={s.working} />
          ) : (
            <>
              <Download size={18} aria-hidden />
              {s.tasks}
            </>
          )}
        </button>
      </div>
      {note && <Banner kind={note.kind}>{note.text}</Banner>}
      <button type="button" className={busy === "backup" ? "block running" : "block"} disabled={busy !== null} onClick={() => void backUp()}>
        {busy === "backup" && progress ? (
          <Spinner label={B.reading(B.tables[progress.table], progress.rows)} />
        ) : (
          <>
            <DatabaseBackup size={18} aria-hidden />
            {B.run}
          </>
        )}
      </button>
      {(failure || saved || shareFailed || last) && (
        <div style={{ marginTop: 12 }}>
          {/* A run that saved nothing says so first, under its button; the earlier file's note and Share stay below. */}
          {failure && <Banner kind={failure.kind}>{failure.text}</Banner>}
          {saved && (
            <Banner kind="info">
              <div className="row between wrap">
                {/* The file name breaks anywhere, so it never runs under the button. */}
                <span className="grow" style={{ overflowWrap: "anywhere" }}>
                  {B.saved(saved.file, saved.rows)}
                </span>
                {saved.shareable && (
                  <button type="button" className="link small" onClick={() => void share()}>
                    <Share2 size={18} aria-hidden />
                    {B.share}
                  </button>
                )}
              </div>
            </Banner>
          )}
          {shareFailed && <Banner kind="error">{B.shareFailed}</Banner>}
          {last &&
            (last.warn ? (
              <Banner kind="warn">{last.text}</Banner>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                {last.text}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}

export function SettingsScreen() {
  const { session, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="screen">
      <h1>{t.settings.title}</h1>

      <RemindersCard />
      <WeatherSettingsCard />
      <WaterSettingsCard />
      <PlantAgeCard />
      <LanguageCard />
      <TaskDerjaCard />
      <BackupCard />
      <ZonesCard />
      <UsageCard />

      <div className="card">
        <div className="card-head">
          <span className="head-icon" aria-hidden>
            <CircleUser size={22} />
          </span>
          <div className="grow">
            <p className="muted small" style={{ margin: 0 }}>
              {t.settings.signedInAs}
            </p>
            <p style={{ wordBreak: "break-all", margin: 0 }}>{session?.user.email ?? t.common.unknown}</p>
          </div>
        </div>
        <button type="button" className="danger block" onClick={handleSignOut} disabled={signingOut}>
          <LogOut size={18} aria-hidden />
          {t.settings.signOut}
        </button>
      </div>

      <div className="card">
        <CardHead icon={Smartphone} tone="berry" title={t.settings.installTitle} />
        <p>{t.settings.installBody}</p>
      </div>

      <div className="card">
        <CardHead icon={Sprout} title={t.settings.phaseTitle} />
        <p>{t.settings.phaseBody}</p>
      </div>

      <div className="card row between">
        <span className="muted site-label">
          <Info size={18} aria-hidden />
          {t.settings.version}
        </span>
        <span>{APP_VERSION}</span>
      </div>
    </div>
  );
}
