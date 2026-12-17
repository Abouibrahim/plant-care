// Diagnose from Capture with no plant chosen first (0.21.0). One photo and a note, then the plant: one
// near where the photo was taken (its GPS, or the phone's position for a photo just taken without
// one), one found by search, or none of the grower's. A plant chosen opens that plant's own diagnosis
// (DiagnosePanel, sent at once and saved to its Health tab, as from the plant's screen). None sends the
// photo without a plant: Claude names the plant and diagnoses it with the date, the place and the
// weather, and nothing is kept unless the grower saves the result to one of their plants.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { CircleHelp, LocateFixed, Share2 } from "lucide-react";
import { Banner } from "../../components/Banner";
import { ConfidenceBar } from "../../components/ConfidenceBar";
import { Spinner } from "../../components/Spinner";
import { SiteLabel } from "../../components/TypeIcon";
import { t } from "../../i18n";
import { api } from "../../lib/api";
import { addDays, localIsoDate } from "../../lib/dates";
import { getPlant, insertPhoto, insertRephotoTask, listPhotos, listPlants, newId, photoPath, uploadPhoto, uploadThumbnail } from "../../lib/db";
import { guessName, looseShareText, nearbyPlants, NEAR_M, savePlants, siteOf, type Point } from "../../lib/diagnoseAnywhere";
import { rephotoDays, rephotoTask } from "../../lib/diagnosis";
import { describeError } from "../../lib/errors";
import { prepareImage, type PreparedImage } from "../../lib/image";
import { COARSE_M, locate, LocateError, type Fix } from "../../lib/location";
import { isUnknownGuess } from "../../lib/plantGuess";
import { shareText } from "../../lib/share";
import { isRefusal, SITES, type LooseDiagnoseResponse, type Photo, type PlantListItem, type PlantWithSpecies, type Site } from "../../types";
import { DiagnosePanel } from "../plant/DiagnosePanel";
import { DiagnosisCard } from "../plant/DiagnosisCard";
import { PhotoButton } from "./PhotoButton";
import { PlantPicker, type PickGroup, type PickRowData } from "./PlantPicker";

type Phase = "idle" | "preparing" | "opening" | "sending" | "result" | "saving";
type Where = Site | "elsewhere";
type Located = { status: "off" } | { status: "locating" } | { status: "fix"; fix: Fix } | { status: "coarse" } | { status: "failed" };

/** How long the phone's position is listened to for a photo that carries none; the list follows each better reading meanwhile. */
const LOCATE_PICK_MS = 15_000;
const MAX_NOTE = 500;
/** The diagnosis card's plant while the diagnosis belongs to none: read only once a photo is saved, which never happens here. */
const NO_PLANT = { id: "", tag: "" };

/** The photo's object and row when a diagnosis with no plant is saved to one, chosen once so Save again writes the same ones. */
interface SavePlan {
  plantId: string;
  id: string;
  path: string;
  takenAt: string;
  uploaded: boolean;
}

interface Panel {
  plant: PlantWithSpecies;
  photos: Photo[];
  start: { image: PreparedImage; note: string };
}

interface Props {
  /** Capture's switch between identifying and diagnosing, shown until a photo is taken. */
  modeSwitch: ReactNode;
  /** The site last chosen on Capture: where a plant with no record stands when nothing else tells. */
  site: Site;
}

/** A timestamp path for the photo, stepped past any photo of the plant already stored at that millisecond. */
function planFor(plantId: string, img: PreparedImage, photos: Photo[]): SavePlan {
  let takenAt = img.takenAt ? new Date(img.takenAt) : new Date();
  if (Number.isNaN(takenAt.getTime())) takenAt = new Date();
  const used = new Set(photos.map((p) => p.storage_path));
  while (used.has(photoPath(plantId, takenAt))) takenAt = new Date(takenAt.getTime() + 1);
  return { plantId, id: newId(), path: photoPath(plantId, takenAt), takenAt: takenAt.toISOString(), uploaded: false };
}

export function DiagnoseFlow({ modeSwitch, site }: Props) {
  const navigate = useNavigate();
  const d = t.diagnoseAny;
  const [phase, setPhase] = useState<Phase>("idle");
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [plants, setPlants] = useState<PlantListItem[] | null>(null);
  const [plantsError, setPlantsError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<PlantListItem | "none" | null>(null);
  const [whereChoice, setWhereChoice] = useState<Where | null>(null);
  const [located, setLocated] = useState<Located>({ status: "off" });
  const [panel, setPanel] = useState<Panel | null>(null);
  const [response, setResponse] = useState<LooseDiagnoseResponse | null>(null);
  /** The note as sent with the diagnosis on screen, kept with it when it is saved. */
  const [sentNote, setSentNote] = useState("");
  const [reconnecting, setReconnecting] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTarget, setSaveTarget] = useState<PlantListItem | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);

  // Bumped by Start over and when the screen is left, so work still under way drops its answer.
  const runRef = useRef(0);
  // Preview object URLs made here, revoked at Start over and when the screen is left.
  const urlsRef = useRef(new Set<string>());
  // Stops looking for a lost reply.
  const lookupRef = useRef<AbortController | null>(null);
  // Stops listening to the phone's position.
  const locateRef = useRef<(() => void) | null>(null);
  const planRef = useRef<SavePlan | null>(null);

  useEffect(() => {
    const run = runRef;
    const urls = urlsRef.current;
    const lookup = lookupRef;
    const locating = locateRef;
    return () => {
      run.current += 1;
      lookup.current?.abort();
      locating.current?.();
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    listPlants().then(
      (rows) => {
        if (active) setPlants(rows);
      },
      (err: unknown) => {
        if (active) setPlantsError(describeError(err));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  function retryPlants() {
    setPlantsError(null);
    listPlants().then(setPlants, (err: unknown) => setPlantsError(describeError(err)));
  }

  // ---- where the photo was taken ---------------------------------------------------

  const photoPoint: Point | null = image?.gps ?? null;
  const phoneFix = located.status === "fix" ? located.fix : null;
  const point: Point | null = photoPoint ?? phoneFix;
  // The phone's reading is a circle: the plants inside it are as likely as the one at its centre.
  const radius = photoPoint || !phoneFix ? NEAR_M : Math.max(NEAR_M, Math.round(phoneFix.accuracy));
  const near: PickRowData[] = plants && point ? nearbyPlants(plants, point, radius) : [];
  const nearTitle = photoPoint ? d.nearPhoto : d.nearYou;
  const where: Where = whereChoice ?? (plants ? (siteOf(plants, point, site) ?? "elsewhere") : site);

  /** Listens to the phone's position for a photo with none; a reading kept from before stays shown until a better one comes. */
  function startLocate() {
    locateRef.current?.();
    const run = runRef.current;
    setLocated((prev) => (prev.status === "fix" ? prev : { status: "locating" }));
    const job = locate((fix) => {
      if (runRef.current === run && fix.accuracy < COARSE_M) setLocated({ status: "fix", fix });
    }, LOCATE_PICK_MS);
    locateRef.current = job.cancel;
    job.done.then(
      (fix) => {
        if (runRef.current !== run) return;
        setLocated((prev) => (fix.accuracy < COARSE_M ? { status: "fix", fix } : prev.status === "fix" ? prev : { status: "coarse" }));
      },
      (err: unknown) => {
        if (runRef.current !== run || (err instanceof LocateError && err.reason === "cancelled")) return;
        setLocated((prev) => (prev.status === "fix" ? prev : { status: "failed" }));
      },
    );
  }

  function stopLocating() {
    locateRef.current?.();
    locateRef.current = null;
    setLocated((prev) => (prev.status === "locating" ? { status: "off" } : prev));
  }

  // ---- the photo and the choice ------------------------------------------------------

  async function onPhoto(file: File, camera: boolean) {
    const run = runRef.current;
    setPhase("preparing");
    setError(null);
    try {
      const img = await prepareImage(file);
      if (runRef.current !== run) {
        URL.revokeObjectURL(img.previewUrl);
        return;
      }
      urlsRef.current.add(img.previewUrl);
      setImage(img);
      // A photo just taken without a position was taken where the phone stands; one from the gallery may not have been.
      if (!img.gps && camera) startLocate();
    } catch (err) {
      if (runRef.current === run) setError(`${t.capture.noCamera}: ${describeError(err)}`);
    } finally {
      if (runRef.current === run) setPhase("idle");
    }
  }

  function startOver() {
    runRef.current += 1;
    lookupRef.current?.abort();
    locateRef.current?.();
    locateRef.current = null;
    for (const u of urlsRef.current) URL.revokeObjectURL(u);
    urlsRef.current.clear();
    planRef.current = null;
    setPhase("idle");
    setImage(null);
    setNote("");
    setError(null);
    setChosen(null);
    setWhereChoice(null);
    setLocated({ status: "off" });
    setPanel(null);
    setResponse(null);
    setSentNote("");
    setReconnecting(false);
    setSaveOpen(false);
    setSaveTarget(null);
    setSaveError(null);
    setShareNote(null);
  }

  function diagnose() {
    if (!image || chosen === null) return;
    stopLocating();
    if (chosen === "none") void sendLoose(image);
    else void openPlant(chosen, image);
  }

  /** One of the grower's plants: its own diagnosis opens over the screen and sends the photo at once. */
  async function openPlant(p: PlantListItem, img: PreparedImage) {
    const run = runRef.current;
    setPhase("opening");
    setError(null);
    try {
      const [plant, photos] = await Promise.all([getPlant(p.id), listPhotos(p.id)]);
      if (runRef.current !== run) return;
      if (!plant) {
        setError(d.plantGone);
        setChosen(null);
      } else {
        setPanel({ plant, photos, start: { image: img, note: note.trim() } });
      }
    } catch (err) {
      if (runRef.current === run) setError(describeError(err));
    } finally {
      if (runRef.current === run) setPhase("idle");
    }
  }

  /**
   * The plant's diagnosis closed. Saved, or still on its way to the journal: the plant's Health tab,
   * in place of the sheet's history entry, so Back from the plant comes here. Otherwise (declined,
   * failed) the photo, the note and the choice are still here, to send again or choose again.
   */
  function panelClosed(kept: boolean) {
    if (kept && panel) {
      navigate(`/plants/${panel.plant.id}`, { replace: true, state: { tab: "health" } });
      return;
    }
    setPanel(null);
  }

  /** None of the grower's plants: Claude names the plant and diagnoses it; nothing is saved. */
  async function sendLoose(img: PreparedImage) {
    const run = runRef.current;
    lookupRef.current?.abort();
    const lookup = new AbortController();
    lookupRef.current = lookup;
    const grower = note.trim();
    setPhase("sending");
    setError(null);
    setReconnecting(false);
    try {
      const res = await api.diagnoseLoose(
        { images: [img.payload], note: grower || undefined, site: where === "elsewhere" ? null : where, asked_at: new Date().toISOString() },
        {
          onReconnecting: () => {
            if (runRef.current === run) setReconnecting(true);
          },
          signal: lookup.signal,
        },
      );
      if (runRef.current !== run) return;
      planRef.current = null;
      setResponse(res);
      setSentNote(grower);
      setSaveOpen(false);
      setSaveTarget(null);
      setSaveError(null);
      setShareNote(null);
      setPhase("result");
    } catch (err) {
      if (runRef.current !== run) return;
      setError(`${t.diagnose.failed}: ${describeError(err)}`);
      setPhase("idle");
    } finally {
      if (runRef.current === run) setReconnecting(false);
    }
  }

  // ---- a diagnosis with no plant ----------------------------------------------------

  const loose = response && !isRefusal(response) ? response : null;
  const refusal = response && isRefusal(response) ? response.refusal : null;

  /** The photo goes to the plant's folder and its row carries the diagnosis, then the follow-up reminder; then the plant's Health tab. */
  async function saveTo(target: PlantListItem) {
    if (!image || !loose) return;
    const run = runRef.current;
    setPhase("saving");
    setSaveError(null);
    try {
      let plan = planRef.current;
      // Another plant than an earlier attempt's: a fresh object and row in that plant's folder.
      if (!plan || plan.plantId !== target.id) {
        plan = planFor(target.id, image, await listPhotos(target.id));
        planRef.current = plan;
      }
      if (!plan.uploaded) {
        try {
          await Promise.all([uploadPhoto(plan.path, image.blob, true), uploadThumbnail(plan.path, image.thumb, true)]);
        } catch (err) {
          throw new Error(`${t.record.uploadFailed}: ${describeError(err)}`, { cause: err });
        }
        plan.uploaded = true;
      }
      // The diagnosis as a problem photo's, with Claude's name for the plant kept beside it.
      const row = await insertPhoto(
        { plant_id: target.id, taken_at: plan.takenAt, storage_path: plan.path, kind: "problem", ai_result: { ...loose, note: sentNote }, note: sentNote },
        plan.id,
      );
      const days = rephotoDays(loose);
      if (days > 0) {
        // If this fails, the plant's Health tab offers "Set the reminder".
        const { title, instruction } = rephotoTask(loose, target.tag);
        await insertRephotoTask({ plant_id: target.id, photo_id: row.id, due_on: addDays(localIsoDate(), days), title, instruction }).catch(() => undefined);
      }
      if (runRef.current !== run) return;
      navigate(`/plants/${target.id}`, { state: { tab: "health" } });
    } catch (err) {
      if (runRef.current !== run) return;
      setSaveError(describeError(err));
      setPhase("result");
    }
  }

  async function share() {
    if (!loose) return;
    setShareNote(null);
    try {
      if ((await shareText(looseShareText(loose))) === "copied") setShareNote(d.copied);
    } catch (err) {
      setShareNote(`${d.shareFailed}: ${describeError(err)}`);
    }
  }

  // ---- render -----------------------------------------------------------------------

  const busy = phase === "preparing" || phase === "opening" || phase === "sending" || phase === "saving";
  const choosing = image !== null && (phase === "idle" || phase === "preparing");
  const chosenId = chosen && chosen !== "none" ? chosen.id : null;

  let nearGroup: PickGroup | null = null;
  if (plants) {
    if (photoPoint || phoneFix) {
      nearGroup = { key: "near", title: nearTitle, rows: near, note: near.length === 0 ? <p className="small muted">{d.noneNear(radius)}</p> : undefined };
    } else if (located.status === "locating") {
      nearGroup = { key: "near", title: d.nearYou, rows: [], note: <Spinner label={d.locating} /> };
    } else {
      const why = located.status === "coarse" ? d.coarse : located.status === "failed" ? d.locateFailed : d.noPosition;
      nearGroup = {
        key: "near",
        title: d.nearYou,
        rows: [],
        note: (
          <div className="row wrap pick-note">
            <span className="small muted grow">{why}</span>
            <button type="button" className="small" onClick={startLocate} disabled={busy}>
              <LocateFixed size={18} aria-hidden />
              {d.findNear}
            </button>
          </div>
        ),
      };
    }
  }

  // Saving a diagnosis with no plant: the grower's plants of the species Claude named (nearest first
  // when a position is known), then the plants near the photo.
  const saveGroups: PickGroup[] = [];
  if (loose && plants) {
    const same = savePlants(plants, loose.plant, point);
    const others = near.filter((n) => !same.some((s) => s.plant.id === n.plant.id));
    if (same.length > 0) saveGroups.push({ key: "species", title: d.sameSpecies(guessName(loose.plant)), rows: same });
    if (others.length > 0) saveGroups.push({ key: "near", title: nearTitle, rows: others });
  }
  const plantsBanner =
    plantsError && plants === null ? (
      <Banner kind="warn">
        <div>
          {d.plantsFailed}: {plantsError}
        </div>
        <button type="button" className="small" style={{ marginTop: 8 }} onClick={retryPlants}>
          {t.common.retry}
        </button>
      </Banner>
    ) : null;
  // The note beside the photo: the one being sent, or the one the diagnosis on screen was sent with.
  const shownNote = phase === "result" || phase === "saving" ? sentNote : phase === "opening" || phase === "sending" ? note.trim() : "";

  return (
    <>
      {panel && <DiagnosePanel plant={panel.plant} photos={panel.photos} start={panel.start} onChanged={() => undefined} onClose={panelClosed} />}

      {!image && phase !== "preparing" && (
        <>
          {modeSwitch}
          <p>{d.intro}</p>
          <div className="stack">
            <PhotoButton label={t.diagnose.takePhoto} camera className="primary block big" onFile={(f) => void onPhoto(f, true)} />
            <PhotoButton label={t.diagnose.pickPhoto} camera={false} className="block big" onFile={(f) => void onPhoto(f, false)} />
          </div>
        </>
      )}

      {image && (
        <div className="row" style={{ alignItems: "flex-start", marginBottom: 12 }}>
          <img className="photo thumb" src={image.previewUrl} alt={t.capture.photoLabel(1)} />
          <div className="grow">
            {shownNote && <p className="small">“{shownNote}”</p>}
            {choosing && (
              <PhotoButton label={t.diagnose.anotherPhoto} camera className="small" disabled={busy} onFile={(f) => void onPhoto(f, true)} />
            )}
          </div>
        </div>
      )}

      {phase === "preparing" && <Spinner label={t.diagnose.preparing} />}
      {error && <Banner kind="error">{error}</Banner>}

      {choosing && (
        <>
          <label className="field">
            <span>
              {t.diagnose.noteLabel} ({t.common.optional})
            </span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t.diagnose.notePlaceholder} maxLength={MAX_NOTE} rows={2} />
          </label>

          <h2>{d.whichPlant}</h2>
          {plantsBanner}
          {plants === null && !plantsError && <Spinner label={t.common.loading} />}
          <PlantPicker plants={plants ?? []} groups={nearGroup ? [nearGroup] : []} chosenId={chosenId} disabled={busy} onPick={(p) => setChosen(p)}>
            <button type="button" className={`pick-row ${chosen === "none" ? "active" : ""}`} aria-pressed={chosen === "none"} disabled={busy} onClick={() => setChosen("none")}>
              <CircleHelp size={22} aria-hidden />
              <span className="grow">
                <span className="pick-title">{d.notMine}</span>
                <span className="pick-sub small muted">{d.notMineHint}</span>
              </span>
            </button>
          </PlantPicker>

          {chosen === "none" && (
            <div className="field" style={{ margin: "12px 0" }}>
              <span className="small muted" style={{ display: "block", marginBottom: 4 }}>
                {d.whereLabel}
              </span>
              <div className="segmented" role="radiogroup" aria-label={d.whereLabel}>
                {SITES.map((s) => (
                  <button type="button" key={s} role="radio" aria-checked={where === s} className={where === s ? "active" : ""} disabled={busy} onClick={() => setWhereChoice(s)}>
                    <SiteLabel site={s} size={18} />
                  </button>
                ))}
                <button
                  type="button"
                  role="radio"
                  aria-checked={where === "elsewhere"}
                  className={where === "elsewhere" ? "active" : ""}
                  disabled={busy}
                  onClick={() => setWhereChoice("elsewhere")}
                >
                  {d.elsewhere}
                </button>
              </div>
            </div>
          )}

          <button type="button" className="primary block big" style={{ marginTop: 12 }} disabled={busy || chosen === null} onClick={diagnose}>
            {chosen && chosen !== "none" ? d.diagnosePlant(chosen.tag) : d.diagnose}
          </button>
        </>
      )}

      {phase === "opening" && chosen && chosen !== "none" && <Spinner label={d.opening(chosen.tag)} />}
      {phase === "sending" && !reconnecting && <Spinner label={t.diagnose.sending} />}
      {reconnecting && <Banner kind="info">{t.diagnose.reconnecting}</Banner>}

      {(phase === "result" || phase === "saving") && refusal !== null && (
        <>
          <Banner kind="error">
            <div>{t.diagnose.refusal}</div>
            <p className="small" style={{ margin: "6px 0 0" }}>
              {refusal}
            </p>
          </Banner>
          {response && <p className="small muted">{t.capture.usage(response.input_tokens, response.output_tokens)}</p>}
        </>
      )}

      {(phase === "result" || phase === "saving") && loose !== null && (
        <>
          <section className="card">
            <h3>{d.plantTitle}</h3>
            {isUnknownGuess(loose.plant) ? (
              <p style={{ margin: 0 }}>{d.unknownPlant}</p>
            ) : (
              <>
                <p style={{ margin: "0 0 6px" }}>
                  <strong>{d.probably(guessName(loose.plant))}</strong>
                  {loose.plant.common_name && <span className="italic muted"> · {loose.plant.scientific_name}</span>}
                </p>
                <ConfidenceBar value={loose.plant.confidence} />
              </>
            )}
          </section>

          <DiagnosisCard plant={NO_PLANT} diagnosis={loose} usage={loose} photoId={null} tasks={null} onChanged={() => undefined} unsavedNote={d.unsaved} />

          {plantsBanner}
          {!saveOpen ? (
            <div className="stack" style={{ marginTop: 12 }}>
              <button type="button" className="primary block" onClick={() => setSaveOpen(true)} disabled={plants === null}>
                {d.saveToPlant}
              </button>
              <button type="button" className="block" onClick={() => void share()}>
                <Share2 size={18} aria-hidden />
                {d.share}
              </button>
              {shareNote && <p className="small muted">{shareNote}</p>}
            </div>
          ) : (
            <section className="card" style={{ marginTop: 12 }}>
              <h3>{d.saveWhich}</h3>
              <PlantPicker
                plants={plants ?? []}
                groups={saveGroups}
                chosenId={saveTarget?.id ?? null}
                disabled={busy}
                onPick={(p) => {
                  setSaveTarget(p);
                  setSaveError(null);
                }}
              />
              {phase === "saving" && saveTarget && <Spinner label={d.savingTo(saveTarget.tag)} />}
              {saveError && (
                <Banner kind="error">
                  {t.diagnose.saveFailed}: {saveError}
                </Banner>
              )}
              <div className="stack" style={{ marginTop: 8 }}>
                <button type="button" className="primary block" disabled={busy || !saveTarget} onClick={() => saveTarget && void saveTo(saveTarget)}>
                  {saveTarget ? (saveError ? t.diagnose.saveAgain : d.saveTo(saveTarget.tag)) : d.saveToPlant}
                </button>
                <button type="button" className="link block" disabled={busy} onClick={() => setSaveOpen(false)}>
                  {t.common.cancel}
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {image && phase !== "saving" && (
        <button type="button" className="link block" style={{ marginTop: 8 }} onClick={startOver}>
          {t.capture.startOver}
        </button>
      )}
    </>
  );
}
