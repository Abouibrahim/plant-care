import { CalendarClock } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../i18n";
import { runAgeBatch, type AgeRunSummary } from "../lib/ageRun";
import { api } from "../lib/api";
import { listAgeRows, listPhotosOf, listPlants, notifyTasksChanged, photoPayload } from "../lib/db";
import { describeError } from "../lib/errors";
import { needsPhoto, pickAgePhotos, plantsToEstimate } from "../lib/plantAge";
import type { AgeRow, Photo } from "../types";
import { Banner } from "./Banner";
import { Spinner } from "./Spinner";

interface Loaded {
  tags: Map<string, string>;
  photos: Map<string, Photo[]>;
  rows: Map<string, AgeRow>;
  toSend: string[];
  /** Undated plants that need a whole-plant photo (no photo, or unclear on the photos they have). */
  need: string[];
  undated: number;
}

/** Settings → Planting dates: estimates the missing ones from the saved photos, one plant at a time. */
export function PlantAgeCard() {
  const A = t.plantAge;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState<{ i: number; n: number; tag: string } | null>(null);
  const [summary, setSummary] = useState<AgeRunSummary | null>(null);
  const [stopping, setStopping] = useState(false);
  const stopRef = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopRef.current = true; // leaving Settings ends the run after the plant in progress
    };
  }, []);

  const load = useCallback(async (): Promise<Loaded> => {
    const plants = await listPlants();
    const undated = plants.filter((p) => p.planted_on === null).map((p) => p.id);
    const [photos, rows] = await Promise.all([listPhotosOf(undated), listAgeRows()]);
    const { toSend } = plantsToEstimate(plants, photos, rows);
    return { tags: new Map(plants.map((p) => [p.id, p.tag])), photos, rows, toSend, need: needsPhoto(plants, photos, rows), undated: undated.length };
  }, []);

  useEffect(() => {
    let active = true;
    load()
      .then((l) => active && setLoaded(l))
      .catch((err: unknown) => active && setLoadError(`${A.loadFailed}: ${describeError(err)}`));
    return () => {
      active = false;
    };
  }, [load, A.loadFailed]);

  async function start() {
    if (!loaded || running) return;
    const { toSend, tags, photos } = loaded;
    stopRef.current = false;
    setStopping(false);
    setSummary(null);
    setRunning({ i: 1, n: toSend.length, tag: tags.get(toSend[0]) ?? "" });
    const run = await runAgeBatch(toSend, {
      stopped: () => stopRef.current,
      onProgress: (done, id) => mounted.current && setRunning({ i: done + 1, n: toSend.length, tag: tags.get(id) ?? "" }),
      send: async (id) => {
        const picked = pickAgePhotos(photos.get(id) ?? []);
        const images = await Promise.all(picked.map((p) => photoPayload(p.storage_path)));
        return api.estimateAge({ images, age: { plant_id: id, photo_ids: picked.map((p) => p.id), asked_at: new Date().toISOString() } });
      },
    });
    if (run.dated.length > 0) notifyTasksChanged();
    if (!mounted.current) return;
    setRunning(null);
    setSummary(run);
    try {
      const fresh = await load();
      if (!mounted.current) return;
      setLoaded(fresh);
      setLoadError(null);
    } catch (err) {
      if (mounted.current) setLoadError(`${A.loadFailed}: ${describeError(err)}`);
    }
  }

  const remaining = loaded ? loaded.toSend.length : 0;
  return (
    <div className="card">
      <div className="card-head">
        <span className="head-icon" aria-hidden>
          <CalendarClock size={22} />
        </span>
        <h2>{A.title}</h2>
      </div>
      {loadError && <Banner kind="error">{loadError}</Banner>}
      {!loaded && !loadError && <Spinner />}
      {loaded && !running && (
        <>
          <p className="small muted">{loaded.undated === 0 ? A.none : A.intro(loaded.undated)}</p>
          {remaining > 0 && (
            <button type="button" className="btn primary block" onClick={() => void start()}>
              {A.start(remaining)}
            </button>
          )}
          {remaining === 0 && loaded.need.length > 0 && <p className="small muted">{A.nothingNew}</p>}
        </>
      )}
      {running && (
        <>
          <div className="row between">
            <p role="status">{A.progress(running.i, running.n, running.tag)}</p>
            <button
              type="button"
              className="btn"
              disabled={stopping}
              onClick={() => {
                stopRef.current = true;
                setStopping(true);
              }}
            >
              {A.stop}
            </button>
          </div>
          {stopping && <p className="small muted">{A.stopping}</p>}
        </>
      )}
      {summary && !running && (
        <>
          <p role="status">{A.summary(summary.dated.length, summary.unclear.length, summary.failed.length)}</p>
          {summary.stoppedByNetwork && <Banner kind="warn">{A.offline(summary.done)}</Banner>}
        </>
      )}
      {loaded && !running && loaded.need.length > 0 && (
        <ul className="list-plain" style={{ paddingLeft: 0, listStyle: "none" }}>
          {loaded.need.map((id) => (
            <li key={id}>
              <Link to={`/plants/${id}`}>{loaded.tags.get(id) ?? id}</Link>{" "}
              <span className="small muted">{loaded.rows.get(id)?.photo_advice || ((loaded.photos.get(id) ?? []).length === 0 ? A.noPhoto : A.wholePlant)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
