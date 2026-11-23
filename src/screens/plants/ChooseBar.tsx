// Choose on the Plants list (Phase 19). ChooseBar takes the tab bar's place while choosing: Move to zone,
// the chosen plants' tags, and Done. It holds Choose's own history entry, so Back closes the Move sheet
// first (its entry sits above), then leaves Choose. ChooseLine stands in the count line's place: the hint,
// "3 chosen · 1 not shown", and Tick all shown or Untick all.
import { useEffect } from "react";
import { Printer } from "lucide-react";
import { t } from "../../i18n";
import { useBackClose } from "../../lib/useBackClose";

/** Choose's history entry, under the Move sheet's ("plantcareSheet"). */
const CHOOSE_MARKER = "plantcareChoose";

interface BarProps {
  /** The ticked plants the list holds, shown or not: none while it loads or after its read failed, though the ticks are kept. */
  chosen: number;
  /** An Undo is running: no move until it ends. */
  busy: boolean;
  onMove: () => void;
  onPrint: () => void;
  /** Leaves Choose: Done, and Back with no sheet open. */
  onDone: () => void;
}

export function ChooseBar({ chosen, busy, onMove, onPrint, onDone }: BarProps) {
  useBackClose(onDone, false, CHOOSE_MARKER);

  useEffect(() => {
    // The bar in the tab bar's place (styles.css), for as long as it is mounted: Done, Back and leaving the screen all take it away.
    document.body.classList.add("choosing");
    return () => document.body.classList.remove("choosing");
  }, []);

  return (
    <div className="choose-bar" role="group" aria-label={t.plants.choose}>
      <button type="button" className="primary grow" onClick={onMove} disabled={chosen === 0 || busy}>
        {t.plants.moveToZone}
      </button>
      <button type="button" className="icon-btn" onClick={onPrint} disabled={chosen === 0} aria-label={t.plants.printTags} title={t.plants.printTags}>
        <Printer size={22} aria-hidden />
      </button>
      <button type="button" onClick={onDone}>
        {t.common.done}
      </button>
    </div>
  );
}

interface LineProps {
  chosen: number;
  notShown: number;
  /** Every card shown is ticked: the button then unticks all, those not shown included. */
  allShownTicked: boolean;
  /** Whether any card shows; with none, only Untick all is offered, while something is ticked. */
  anyShown: boolean;
  onTickShown: () => void;
  onUntickAll: () => void;
}

/** "Tap the plants to move." over "3 chosen · 1 not shown", with Tick all shown (or Untick all) beside them. */
export function ChooseLine({ chosen, notShown, allShownTicked, anyShown, onTickShown, onUntickAll }: LineProps) {
  const untick = allShownTicked || (!anyShown && chosen > 0);
  const counts = [t.plants.chosen(chosen), notShown > 0 ? t.plants.notShown(notShown) : ""].filter(Boolean).join(" · ");
  return (
    <div className="count-line choose-line">
      <div className="grow small">
        <div className="muted">{t.plants.chooseHint}</div>
        <div aria-live="polite">{counts}</div>
      </div>
      {(anyShown || chosen > 0) && (
        <button type="button" className="link small" onClick={untick ? onUntickAll : onTickShown}>
          {untick ? t.plants.untickAll : t.plants.tickAllShown}
        </button>
      )}
    </div>
  );
}
