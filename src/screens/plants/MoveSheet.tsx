// The Move sheet (Phase 19): where the plants chosen on the Plants list go. The site's zones (Settings
// first, then the others), No zone, or a new zone typed in; a pick writes at once, and the sheet is locked
// while the write runs. When some plants did not move it stays open with what moved, what did not, the
// error and Try again, which is safe: setting a zone a second time changes nothing.
import { useEffect, useState, type FormEvent } from "react";
import { MapPin, MapPinOff, X } from "lucide-react";
import { Banner } from "../../components/Banner";
import { Spinner } from "../../components/Spinner";
import { t } from "../../i18n";
import { resolveZone } from "../../lib/plantList";
import { useBackClose } from "../../lib/useBackClose";

/** The last pick, shown while some of the plants did not move. */
export interface MoveOutcome {
  /** The zone picked ("" for No zone), which Try again writes again. */
  zone: string;
  /** How many of the plants are in it now. */
  moved: number;
  /** The tags of those that are not. */
  failed: string[];
  /** The write's error in words; null when the write went through but some plants were no longer at the site. */
  error: string | null;
  /** The table could not be read after the write was cut off: the plants named may have moved all the same. */
  unread: boolean;
}

interface Props {
  /** The plants chosen when the sheet opened. */
  count: number;
  /** Their tags the list did not show then. */
  notShown: string[];
  /** The zones offered (moveZones): Settings first, then the others. */
  zones: string[];
  /** A write running: the sheet is locked, Back included. */
  busy: boolean;
  outcome: MoveOutcome | null;
  onPick: (zone: string) => void;
  onClose: () => void;
}

export function MoveSheet({ count, notShown, zones, busy, outcome, onPick, onClose }: Props) {
  const [typed, setTyped] = useState("");
  // A typed zone that names one of the zones apart from case and outer spaces takes its spelling.
  const fresh = resolveZone(typed, zones);
  const title = t.plants.moveTitle(count);

  useBackClose(onClose, busy);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (fresh && !busy) onPick(fresh);
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
      <div className="screen">
        <div className="screen-header">
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label={t.common.close}>
            <X size={22} aria-hidden />
          </button>
          <h1>{title}</h1>
        </div>
        {notShown.length > 0 && <p className="muted small">{t.plants.notShownTags(notShown.length, notShown.join(", "))}</p>}

        {busy ? (
          <div className="center move-busy">
            <Spinner label={t.common.saving} />
          </div>
        ) : (
          outcome && (
            <Banner kind={outcome.error ? "error" : "warn"}>
              {outcome.moved > 0 && <p>{t.plants.moved(outcome.moved, outcome.zone)}</p>}
              {/* The zone Try again writes, named as the toast names it, since the chip tapped may be forgotten after a pause.
                  A write cut off whose read-back failed too may have landed: the line then says "may not have moved". */}
              <p>{(outcome.unread ? t.plants.maybeNotMoved : t.plants.notMoved)(outcome.failed.length, outcome.zone, outcome.failed.join(", "))}</p>
              {outcome.error && (
                <div className="row between wrap">
                  <span className="grow">{outcome.error}</span>
                  <button type="button" className="link small" onClick={() => onPick(outcome.zone)}>
                    {t.plants.tryAgain}
                  </button>
                </div>
              )}
            </Banner>
          )
        )}

        <div className="chips move-zones" role="group" aria-label={title}>
          {zones.map((zone) => (
            <button type="button" key={zone} className="chip" disabled={busy} onClick={() => onPick(zone)}>
              <MapPin size={16} aria-hidden />
              {zone}
            </button>
          ))}
          <button type="button" className="chip" disabled={busy} onClick={() => onPick("")}>
            <MapPinOff size={16} aria-hidden />
            {t.plants.noZone}
          </button>
        </div>

        <form className="move-new" onSubmit={submit}>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={t.plants.newZone}
            aria-label={t.plants.newZone}
            disabled={busy}
            autoComplete="off"
            enterKeyHint="go"
          />
          <button type="submit" className="primary" disabled={busy || !fresh}>
            {t.plants.move}
          </button>
        </form>
      </div>
    </div>
  );
}
