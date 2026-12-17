// The Water tab (Phase 22): litres split into rain and well water so the salt stays under each
// group's limit, from the numbers on the Water card in Settings. The blend card works with no
// signal, from the numbers kept on the phone. Below it, this week's waterings per site: the pending
// water tasks due up to six days on (overdue ones included), with the litres the care calendar
// wrote in their titles, as Today shows them, and the extra that washes the salt below the roots on
// water that holds well water.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Banner } from "../../components/Banner";
import { SiteLabel } from "../../components/TypeIcon";
import { t } from "../../i18n";
import { useAuth } from "../../lib/auth-context";
import { addDays, localIsoDate } from "../../lib/dates";
import { listWeather, listWeekWaterings } from "../../lib/db";
import { describeError, isNetworkFailure, phoneOnline } from "../../lib/errors";
import { readFigure, roundLitres } from "../../lib/numbers";
import { WRITE_TIMEOUT_MS } from "../../lib/offline";
import { shortDate } from "../../lib/today";
import { useWaterSettings } from "../../lib/useCalc";
import { mixEc, rainShare, splitLitres, weatherNote, weekWater, type WeekGroup } from "../../lib/waterBlend";
import { SALT_LEVELS, type SaltLevel, type WateringRow, type WaterSettings, type WeatherDay } from "../../types";
import { blendText } from "./blend";

/** The days of waterings the week covers, today included. */
const WEEK_DAYS = 7;
/** The most litres the blend card takes. */
const MAX_BLEND_LITRES = 1_000_000;

function BlendCard({ settings }: { settings: WaterSettings }) {
  const C = t.calc;
  const [text, setText] = useState("");
  const [level, setLevel] = useState<SaltLevel>("sensitive");
  // Any litres above zero, up to the most the card takes.
  const typed = readFigure(text, Number.MIN_VALUE, MAX_BLEND_LITRES);
  const litres = typed.value;
  const share = rainShare(settings.limit[level], settings);
  const split = litres === null ? null : splitLitres(litres, share);
  const ec = Math.round(mixEc(share, settings) * 10) / 10;

  return (
    <div className="card">
      <h2 className="card-title">{C.blendTitle}</h2>
      <span className="field-label">{C.blendLitres}</span>
      <div className="litres-input" style={{ marginBottom: 12 }}>
        <input value={text} inputMode="decimal" autoComplete="off" aria-label={C.blendLitres} onChange={(e) => setText(e.target.value)} />
        <span aria-hidden>L</span>
      </div>
      <span className="field-label">{C.blendFor}</span>
      <div className="segmented tight" role="radiogroup" aria-label={C.blendFor} style={{ marginBottom: 12 }}>
        {SALT_LEVELS.map((l) => (
          <button type="button" key={l} role="radio" aria-checked={level === l} className={level === l ? "active" : ""} onClick={() => setLevel(l)}>
            {t.enums.salinity[l]}
          </button>
        ))}
      </div>
      <div className="mix-result" aria-live="polite">
        {split ? <div className="mix-amount blend-amount">{C.blendResult(split.rain, split.well)}</div> : <p className="small muted">{typed.thousands ? C.thousands : C.blendEmpty}</p>}
        <div>
          {blendText(share)} · {C.about(ec)}
        </div>
      </div>
      <p className="small muted settings-line">
        {C.settingsLine(settings.well_ec, settings.rain_ec)} · <Link to="/settings">{C.settingsLink}</Link>
      </p>
    </div>
  );
}

function GroupBlock({ group, showZone }: { group: WeekGroup; showZone: boolean }) {
  const C = t.calc;
  const [open, setOpen] = useState(false);
  // Each plant's water is split by its own group's blend; the site's rain share is what those splits add up to.
  const { total, rain, well } = splitLitres(group.applied, group.applied > 0 ? group.rain / group.applied : 0);
  return (
    <div className="week-group">
      {showZone && <h4 className="week-zone">{group.zone || t.plants.noZone}</h4>}
      {group.plants.length > 0 && <div className="week-total">{C.weekTotal(total, rain, well)}</div>}
      {group.unmeasured > 0 && <p className="small muted">{C.unmeasured(group.unmeasured)}</p>}
      {group.plants.length > 0 && (
        <>
          <button type="button" className="btn link small week-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? C.hidePlants : C.showPlants}
          </button>
          {open && (
            <ul className="week-plants">
              {group.plants.map((p) => (
                <li key={p.plant_id}>
                  <div>{C.plantLine(p.tag, p.quantity, p.waterings, roundLitres(p.applied), blendText(p.share))}</div>
                  {!p.known && <div className="small muted">{C.unknownSalt}</div>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

type WeekRead = { ok: true; today: string; rows: WateringRow[]; days: WeatherDay[] } | { ok: false; offline: boolean; error: string };

function WeekCard({ settings }: { settings: WaterSettings }) {
  const C = t.calc;
  const { session } = useAuth();
  const signedIn = session !== null;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; result: WeekRead } | null>(null);

  useEffect(() => {
    // Without a session a read would go out under the anon key and come back empty: none is made.
    if (!signedIn) return;
    let live = true;
    const today = localIsoDate();
    const last = addDays(today, WEEK_DAYS - 1);
    Promise.all([
      listWeekWaterings(last, AbortSignal.timeout(WRITE_TIMEOUT_MS)),
      // The weather is a note beside the litres: without it the week still shows.
      listWeather(addDays(today, -7), last).catch(() => [] as WeatherDay[]),
    ]).then(
      ([rows, days]) => {
        if (live) setRead({ attempt, result: { ok: true, today, rows, days } });
      },
      (err: unknown) => {
        if (live) setRead({ attempt, result: { ok: false, offline: isNetworkFailure(err) || !phoneOnline(), error: describeError(err) } });
      },
    );
    return () => {
      live = false;
    };
  }, [signedIn, attempt]);

  const result = read && read.attempt === attempt ? read.result : null;
  const retry = (
    <button type="button" className="btn small" onClick={() => setAttempt((a) => a + 1)}>
      {t.common.retry}
    </button>
  );

  let body;
  if (!signedIn) {
    body = <p className="small muted">{C.weekOffline}</p>;
  } else if (!result) {
    body = <p className="small muted">{t.common.loading}</p>;
  } else if (!result.ok) {
    body = (
      <Banner kind={result.offline ? "warn" : "error"}>
        <div className="row between wrap">
          <span className="grow">{result.offline ? C.weekOffline : `${C.weekFailed}: ${result.error}`}</span>
          {retry}
        </div>
      </Banner>
    );
  } else {
    const groups = weekWater(result.rows, settings);
    const note = weatherNote(result.days, result.today);
    const extra = settings.extra_pct > 0 && groups.some((g) => g.plants.some((p) => p.share < 1));
    body = (
      <>
        <p className="small muted">{C.weekSub(shortDate(addDays(result.today, WEEK_DAYS - 1)))}</p>
        {groups.length === 0 && <p>{C.noWaterings}</p>}
        {(["farm", "backyard"] as const).map((site) => {
          const mine = groups.filter((g) => g.site === site);
          if (mine.length === 0) return null;
          return (
            <section key={site} className="week-site">
              <h3>
                <SiteLabel site={site} />
              </h3>
              {mine.map((g) => (
                <GroupBlock key={`${g.site}:${g.zone}`} group={g} showZone={mine.length > 1} />
              ))}
            </section>
          );
        })}
        {extra && <p className="small muted">{C.weekExtra(settings.extra_pct)}</p>}
        {result.days.length > 0 && <p className="small muted">{C.weather(Math.round(note.pastRain * 10) / 10, note.et0 === null ? null : Math.round(note.et0 * 10) / 10, Math.round(note.forecastRain * 10) / 10)}</p>}
      </>
    );
  }

  return (
    <div className="card">
      <h2 className="card-title">{C.weekTitle}</h2>
      {body}
    </div>
  );
}

export function WaterTab() {
  const { settings, status } = useWaterSettings();
  return (
    <>
      {status === "missing" && <Banner kind="warn">{t.settings.zones.missingTable}</Banner>}
      <BlendCard settings={settings} />
      <WeekCard settings={settings} />
    </>
  );
}
