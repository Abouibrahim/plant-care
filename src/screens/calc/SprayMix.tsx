// The spray mix (Phase 22): one of the grower's products and the water in his sprayer give the
// amount to measure, from the rate he copied off the label; the app suggests no dose. His products
// and sprayer sizes are added, edited and removed here too. `compact` is the mix inside a
// diagnosis card: no cards of its own, the sizes kept as they are, and a product added or edited
// from under the chips.
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Banner } from "../../components/Banner";
import { t } from "../../i18n";
import { keepTankLitres, keptTankLitres } from "../../lib/calcKept";
import { parseDecimal } from "../../lib/numbers";
import { addTank, displayRange, MAX_PRODUCTS, MAX_TANK, MIN_TANK, mixAmount } from "../../lib/sprayMix";
import { useSprayShelf } from "../../lib/useCalc";
import type { SprayProduct } from "../../types";
import { ProductForm } from "./ProductForm";

/** What the form is open on: a product's id, or null for a new one. */
type Editing = { id: string | null } | null;

export function SprayMix({ compact = false }: { compact?: boolean }) {
  const C = t.calc;
  const { shelf, status, error, saving, save, retry } = useSprayShelf();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [tankText, setTankText] = useState(() => {
    const kept = keptTankLitres();
    return kept === null ? "" : C.field(kept);
  });
  const [editing, setEditing] = useState<Editing>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // A size saved under the tank field, or removed from the sprayers card: its failure shows where the tap was.
  const [sizeError, setSizeError] = useState<{ at: "save" | "remove"; text: string } | null>(null);

  const typed = parseDecimal(tankText);
  const tank = typed !== null && typed >= MIN_TANK && typed <= MAX_TANK ? typed : null;
  // One product is chosen without a tap; with several, the grower picks.
  const product = shelf.products.find((p) => p.id === chosenId) ?? (shelf.products.length === 1 ? shelf.products[0] : null);
  const amount = product && tank !== null ? mixAmount(product, tank) : null;
  const shown = amount && displayRange(amount);
  const canChange = status === "ready" && !saving;
  const full = shelf.products.length >= MAX_PRODUCTS;

  function typeTank(text: string) {
    setTankText(text);
    const n = parseDecimal(text);
    if (n !== null && n >= MIN_TANK && n <= MAX_TANK) keepTankLitres(n);
  }

  function chooseTank(litres: number) {
    setTankText(C.field(litres));
    keepTankLitres(litres);
  }

  function openForm(id: string | null) {
    setFormError(null);
    setEditing({ id });
  }

  async function saveProduct(p: SprayProduct) {
    const known = shelf.products.some((x) => x.id === p.id);
    const products = known ? shelf.products.map((x) => (x.id === p.id ? p : x)) : [...shelf.products, p];
    const failed = await save({ ...shelf, products });
    if (failed) {
      setFormError(failed);
      return;
    }
    setEditing(null);
    setFormError(null);
    setChosenId(p.id);
  }

  async function deleteProduct(p: SprayProduct) {
    if (!window.confirm(C.form.deleteConfirm(p.name))) return;
    const failed = await save({ ...shelf, products: shelf.products.filter((x) => x.id !== p.id) });
    if (failed) {
      setFormError(failed);
      return;
    }
    setEditing(null);
    setFormError(null);
  }

  async function changeSizes(tanks: number[], at: "save" | "remove") {
    const failed = await save({ ...shelf, tanks });
    setSizeError(failed ? { at, text: failed } : null);
  }

  const form = (initial: SprayProduct | null) => (
    <ProductForm
      key={initial?.id ?? "new"}
      initial={initial}
      busy={saving}
      error={formError}
      onSave={(p) => void saveProduct(p)}
      onDelete={initial ? () => void deleteProduct(initial) : undefined}
      onCancel={() => {
        setEditing(null);
        setFormError(null);
      }}
    />
  );
  const editingProduct = editing && editing.id !== null ? (shelf.products.find((p) => p.id === editing.id) ?? null) : null;

  const banner =
    status === "missing" ? (
      <Banner kind="warn">{t.settings.zones.missingTable}</Banner>
    ) : status === "offline" || status === "failed" ? (
      <Banner kind={status === "failed" ? "error" : "warn"}>
        <div className="row between wrap">
          <span className="grow">{status === "failed" ? `${C.readFailed}: ${error ?? t.errors.generic}` : C.offline}</span>
          <button type="button" className="btn small" onClick={retry}>
            {t.common.retry}
          </button>
        </div>
      </Banner>
    ) : null;

  const mix = (
    <div className="spray-mix">
      <span className="field-label">{C.product}</span>
      {shelf.products.length === 0 ? (
        editing?.id === null ? (
          form(null)
        ) : (
          <div className="mix-empty">
            <p className="small muted">{C.emptyShelf}</p>
            <button type="button" className="btn" disabled={!canChange} onClick={() => openForm(null)}>
              <Plus size={18} aria-hidden /> {C.addProduct}
            </button>
          </div>
        )
      ) : (
        <div className="chips" role="radiogroup" aria-label={C.product}>
          {shelf.products.map((p) => (
            <button
              type="button"
              key={p.id}
              role="radio"
              aria-checked={product?.id === p.id}
              className={`chip ${product?.id === p.id ? "active" : ""}`}
              onClick={() => setChosenId(p.id)}
            >
              {p.name}
            </button>
          ))}
          {compact && !full && (
            <button type="button" className="chip" disabled={!canChange || editing !== null} onClick={() => openForm(null)}>
              <Plus size={16} aria-hidden /> {C.addProduct}
            </button>
          )}
        </div>
      )}
      {compact && shelf.products.length > 0 && editing !== null && form(editingProduct)}

      <span className="field-label">{C.tank}</span>
      {shelf.tanks.length > 0 && (
        <div className="chips" role="group" aria-label={C.sprayers}>
          {shelf.tanks.map((l) => (
            <button type="button" key={l} className={`chip ${tank === l ? "active" : ""}`} aria-pressed={tank === l} onClick={() => chooseTank(l)}>
              {C.litres(l)}
            </button>
          ))}
        </div>
      )}
      <div className="row tank-row">
        <div className="litres-input">
          <input value={tankText} inputMode="decimal" autoComplete="off" aria-label={C.tankLitres} onChange={(e) => typeTank(e.target.value)} />
          <span aria-hidden>L</span>
        </div>
        {tank !== null && !shelf.tanks.includes(Math.round(tank * 10) / 10) && (
          <button type="button" className="btn small" disabled={!canChange} onClick={() => void changeSizes(addTank(shelf.tanks, tank), "save")}>
            {C.saveSize}
          </button>
        )}
      </div>
      {sizeError?.at === "save" && <Banner kind="error">{sizeError.text}</Banner>}

      {shelf.products.length > 0 && (
        <div className="mix-result" aria-live="polite">
          {!product ? (
            <p className="small muted">{C.chooseProduct}</p>
          ) : tank === null ? (
            <p className="small muted">{C.noTank}</p>
          ) : (
            <>
              {shown && <div className="mix-amount">{C.range(shown.min, shown.max, shown.unit)}</div>}
              <div>{C.inWater(tank)}</div>
              <div className="small muted">{C.label(product)}</div>
              {product.note && <p className="small mix-note">{product.note}</p>}
              <p className="small mix-rain">{C.rainNote}</p>
              {compact && editing === null && (
                <button type="button" className="btn link small" disabled={!canChange} onClick={() => openForm(product.id)}>
                  {C.editProduct(product.name)}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );

  if (compact) {
    return (
      <div className="spray-mix-compact">
        {banner}
        {mix}
      </div>
    );
  }

  return (
    <>
      {banner}
      <div className="card">{mix}</div>

      {shelf.products.length > 0 && (
        <div className="card">
          <h2 className="card-title">{C.products}</h2>
          <ul className="product-list">
            {shelf.products.map((p) =>
              editing?.id === p.id ? (
                <li key={p.id}>{form(p)}</li>
              ) : (
                <li key={p.id} className="product-row">
                  <div className="grow">
                    <div className="product-name">{p.name}</div>
                    <div className="small muted">{C.label(p)}</div>
                  </div>
                  <button type="button" className="btn small" aria-label={C.editProduct(p.name)} disabled={!canChange || editing !== null} onClick={() => openForm(p.id)}>
                    {t.common.edit}
                  </button>
                </li>
              ),
            )}
          </ul>
          {editing?.id === null ? (
            form(null)
          ) : full ? (
            <p className="small muted">{C.shelfFull(MAX_PRODUCTS)}</p>
          ) : (
            <button type="button" className="btn" disabled={!canChange || editing !== null} onClick={() => openForm(null)}>
              <Plus size={18} aria-hidden /> {C.addProduct}
            </button>
          )}
        </div>
      )}

      <div className="card">
        <h2 className="card-title">{C.sprayers}</h2>
        {shelf.tanks.length === 0 ? (
          <p className="small muted">{C.noSprayers}</p>
        ) : (
          <div className="chips" role="group" aria-label={C.sprayers}>
            {shelf.tanks.map((l) => (
              <button
                type="button"
                key={l}
                className="chip removable"
                aria-label={C.removeSize(l)}
                disabled={!canChange}
                onClick={() => void changeSizes(shelf.tanks.filter((x) => x !== l), "remove")}
              >
                {C.litres(l)} <X size={16} aria-hidden />
              </button>
            ))}
          </div>
        )}
        {sizeError?.at === "remove" && <Banner kind="error">{sizeError.text}</Banner>}
      </div>
    </>
  );
}
