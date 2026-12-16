// A share of rain as the grower measures it (Phase 22), for the Water tab and the Water card in Settings.
import { t } from "../../i18n";
import { blendRatio } from "../../lib/waterBlend";

/** Rain only, well water alone, a simple ratio ("2 rain : 1 well") or a percentage of rain. */
export function blendText(share: number): string {
  const C = t.calc;
  if (share >= 1) return C.rainOnly;
  if (share <= 0) return C.wellOnly;
  const ratio = blendRatio(share);
  return ratio ? C.ratio(ratio.rain, ratio.well) : C.rainPct(Math.round(share * 100));
}
