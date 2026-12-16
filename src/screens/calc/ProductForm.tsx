// A product as the grower copies it from its label (Phase 22): the name, the rate or its range, the
// unit and what the rate is for, the label's water per hectare for a rate per hectare, and its
// warnings. Nothing is filled in for him: the form starts empty, and a figure it cannot read is
// named rather than guessed.
import { useState, type FormEvent } from "react";
import { Banner } from "../../components/Banner";
import { t } from "../../i18n";
import { newId } from "../../lib/db";
import {
  draftOf,
  MAX_PRODUCT_NAME,
  MAX_PRODUCT_NOTE,
  PRODUCT_UNITS,
  RATE_BASES,
  readDraft,
  type ProductDraft,
  type ProductProblem,
} from "../../lib/sprayMix";
import type { SprayProduct } from "../../types";

interface Props {
  /** The product to edit; null for a new one. */
  initial: SprayProduct | null;
  /** A save or a delete under way. */
  busy: boolean;
  /** The last save's or delete's failure. */
  error: string | null;
  onSave: (product: SprayProduct) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

export function ProductForm({ initial, busy, error, onSave, onDelete, onCancel }: Props) {
  const F = t.calc.form;
  const [draft, setDraft] = useState<ProductDraft>(() => draftOf(initial));
  const [problem, setProblem] = useState<ProductProblem | null>(null);
  const [id] = useState(() => initial?.id ?? newId());

  const set = (patch: Partial<ProductDraft>) => setDraft((d) => ({ ...d, ...patch }));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const read = readDraft(draft, id);
    if ("problem" in read) {
      setProblem(read.problem);
      return;
    }
    setProblem(null);
    onSave(read.product);
  }

  return (
    <form className="product-form" onSubmit={submit} noValidate>
      <h3>{initial ? F.titleEdit : F.titleNew}</h3>
      <label className="field">
        <span>{F.name}</span>
        <input value={draft.name} maxLength={MAX_PRODUCT_NAME} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />
      </label>
      <div className="field-row">
        <label className="field">
          <span>{F.rate}</span>
          <input value={draft.rate} inputMode="decimal" autoComplete="off" onChange={(e) => set({ rate: e.target.value })} />
        </label>
        <label className="field">
          <span>{F.rateTo}</span>
          <input
            value={draft.rate_max}
            inputMode="decimal"
            autoComplete="off"
            placeholder={t.common.optional}
            onChange={(e) => set({ rate_max: e.target.value })}
          />
        </label>
      </div>
      <div className="field">
        <span className="field-label">{F.unit}</span>
        <div className="chips" role="radiogroup" aria-label={F.unit}>
          {PRODUCT_UNITS.map((u) => (
            <button
              type="button"
              key={u}
              role="radio"
              aria-checked={draft.unit === u}
              className={`chip ${draft.unit === u ? "active" : ""}`}
              onClick={() => set({ unit: u })}
            >
              {F.units[u]}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">{F.basis}</span>
        <div className="chips" role="radiogroup" aria-label={F.basis}>
          {RATE_BASES.map((b) => (
            <button
              type="button"
              key={b}
              role="radio"
              aria-checked={draft.basis === b}
              className={`chip ${draft.basis === b ? "active" : ""}`}
              onClick={() => set({ basis: b })}
            >
              {F.bases[b]}
            </button>
          ))}
        </div>
        {draft.basis === "percent" && <p className="small muted form-hint">{F.percentHint}</p>}
      </div>
      {draft.basis === "per_ha" && (
        <label className="field">
          <span>{F.water}</span>
          <input value={draft.water_per_ha} inputMode="decimal" autoComplete="off" onChange={(e) => set({ water_per_ha: e.target.value })} />
        </label>
      )}
      <label className="field">
        <span>{F.note}</span>
        <textarea value={draft.note} maxLength={MAX_PRODUCT_NOTE} placeholder={F.notePlaceholder} onChange={(e) => set({ note: e.target.value })} />
      </label>
      {problem && <Banner kind="error">{F.problems[problem]}</Banner>}
      {error && <Banner kind="error">{error}</Banner>}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? t.common.saving : t.common.save}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>
          {t.common.cancel}
        </button>
        {onDelete && (
          <button type="button" className="btn danger" disabled={busy} onClick={onDelete}>
            {t.common.delete}
          </button>
        )}
      </div>
    </form>
  );
}
