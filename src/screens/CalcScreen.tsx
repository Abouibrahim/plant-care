// The Calculators screen (Phase 22): the spray mix, from the rate the grower copied off a product's
// label, and the water, split into rain and well litres for the salt. The tab is remembered on the
// phone; ?tab=spray or ?tab=water in the address opens that one.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { t } from "../i18n";
import { readCalcTab, writeCalcTab, type CalcTab } from "../lib/calcKept";
import { SprayMix } from "./calc/SprayMix";
import { WaterTab } from "./calc/WaterTab";

export function CalcScreen() {
  const C = t.calc;
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<CalcTab>(() => readCalcTab(searchParams.get("tab")));

  function choose(next: CalcTab) {
    setTab(next);
    writeCalcTab(next);
  }

  return (
    <div className="screen">
      <div className="screen-header">
        <Link to="/" className="btn icon-btn" aria-label={t.common.back}>
          <ChevronLeft />
        </Link>
        <h1>{C.title}</h1>
      </div>
      <div className="segmented" role="radiogroup" aria-label={C.tabsLabel} style={{ marginBottom: 12 }}>
        {(["spray", "water"] as const).map((k) => (
          <button type="button" key={k} role="radio" aria-checked={tab === k} className={tab === k ? "active" : ""} onClick={() => choose(k)}>
            {k === "spray" ? C.tabSpray : C.tabWater}
          </button>
        ))}
      </div>
      {tab === "spray" ? <SprayMix /> : <WaterTab />}
    </div>
  );
}
