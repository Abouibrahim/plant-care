// The spraying line on Today's weather card (0.20.0): always shown, it says how the hour on the
// phone suits spraying (good, fair or poor, with the reason) and the next good window, with a bar of
// graded hours for today and the next two days; a tap on a day lists why its hours are fair or poor.
// The plants that call for a spray are still named. Without the graded hours (a fetch before 0.20.0)
// it falls back to the good windows on the rows. "Mix a spray" opens the spray mix (0.22.0).
import { useState } from "react";
import { Link } from "react-router-dom";
import { SprayCan } from "lucide-react";
import { t } from "../../i18n";
import { addDays } from "../../lib/dates";
import { markWindows, SPRAY_AHEAD_DAYS, SPRAY_BAR_FIRST, SPRAY_BAR_LAST, sprayStatus, spraySpans } from "../../lib/weather";
import type { SprayHour, SprayHours, SprayReason, WeatherDay } from "../../types";

interface Props {
  days: WeatherDay[];
  hours: SprayHours | null;
  today: string;
  /** The hour on the phone. */
  hour: number;
  /** "today", "tomorrow" or a weekday. */
  when: (day: string) => string;
  /** The plants that call for a spray, already joined ("OL-01, FIG-01 +1"); empty when none does. */
  names: string;
}

const BAR_HOURS = Array.from({ length: SPRAY_BAR_LAST - SPRAY_BAR_FIRST + 1 }, (_, i) => SPRAY_BAR_FIRST + i);

function reason(why: SprayReason | null, value: number | null, poor: boolean): string {
  const w = t.weather.sprayState.why;
  switch (why) {
    case "rain":
      return w.rain(value);
    case "wind":
      return w.wind(value);
    case "gust":
      return w.gust(value);
    case "heat":
      return w.heat(value, poor);
    default:
      return w.data();
  }
}

export function SprayBlock({ days, hours, today, hour, when, names }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const s = t.weather.sprayState;
  const status = sprayStatus(days, hours, today, hour);
  const last = addDays(today, SPRAY_AHEAD_DAYS - 1);
  const rows = days.filter((d) => d.forecast && d.day >= today && d.day <= last).sort((a, b) => a.day.localeCompare(b.day));

  const nowText = (() => {
    const now = status.now;
    if (!now) return null;
    if (now.grade === "good") return s.good(now.until);
    if (now.grade === "off") return s.off;
    const why = reason(now.why, now.value, now.grade === "poor");
    return now.grade === "fair" ? s.fair(why) : s.poor(why);
  })();
  const nextText = status.next ? s.next(when(status.next.day), status.next.from, status.next.to) : status.now?.grade === "good" ? null : s.none;

  /** Today's windows with their state against the phone's hour; the other days' as they are. */
  const windowsText = (d: WeatherDay): string => {
    if (d.spray.length === 0) return t.weather.sprayNone;
    if (d.day !== today) return d.spray.map((w) => t.weather.sprayWindow(w.from, w.to)).join(", ");
    return markWindows(d.spray, hour)
      .map((w) => {
        const span = t.weather.sprayWindow(w.from, w.to);
        return w.state === "passed" ? t.weather.sprayPassed(span) : w.state === "now" ? t.weather.sprayNow(span) : span;
      })
      .join(", ");
  };

  return (
    <div className="spray-block small">
      <div className="row" style={{ gap: 6, alignItems: "center" }}>
        <SprayCan size={16} aria-hidden />
        <strong className="grow">{t.weather.sprayTitle}</strong>
        <Link to="/calc?tab=spray" className="spray-mix-link">
          {t.calc.mixSpray}
        </Link>
      </div>
      {nowText && (
        <div className={`spray-now ${status.now?.grade ?? ""}`}>
          <span className="spray-dot" aria-hidden />
          <strong>{nowText}</strong>
        </div>
      )}
      {nextText && <div>{nextText}</div>}
      {names && <div className="muted">{t.weather.sprayFor(names)}</div>}

      {rows.some((d) => (hours?.days[d.day] ?? []).length > 0) && (
        <div className="spray-axis muted" aria-hidden>
          <span className="spray-when" />
          <span className="spray-bar">
            {BAR_HOURS.map((h) => (
              <span key={h}>{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>
            ))}
          </span>
        </div>
      )}
      {rows.map((d) => {
        const graded: SprayHour[] = hours?.days[d.day] ?? [];
        const isOpen = open === d.day;
        const issues = spraySpans(graded).filter((sp) => sp.grade !== "good");
        if (graded.length === 0) {
          return <div key={d.day}>{t.weather.sprayDay(when(d.day), windowsText(d))}</div>;
        }
        return (
          <div key={d.day} className="spray-day">
            <button type="button" className="spray-day-head" aria-expanded={isOpen} aria-label={s.details(when(d.day))} onClick={() => setOpen(isOpen ? null : d.day)}>
              <span className="spray-when">{when(d.day)}</span>
              <span className="spray-bar" aria-hidden>
                {BAR_HOURS.map((h) => {
                  const g = graded.find((x) => x.hour === h)?.grade ?? "none";
                  const past = d.day === today && h < hour;
                  return <span key={h} className={`spray-cell ${g}${past ? " past" : ""}`} />;
                })}
              </span>
            </button>
            <div className="muted">{windowsText(d)}</div>
            {isOpen && (
              <ul className="spray-reasons">
                {issues.length === 0 ? (
                  <li>{s.allGood}</li>
                ) : (
                  issues.map((sp) => (
                    <li key={sp.from} className={sp.grade}>
                      {s.span(sp.from, sp.to, s.grade[sp.grade], reason(sp.why, sp.value, sp.grade === "poor"))}
                    </li>
                  ))
                )}
                <li className="muted">{s.rule}</li>
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
