import { CalendarClock } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../i18n";
import { runAgeBatch, type AgeRunSummary } from "../lib/ageRun";
import { api } from "../lib/api";
import { listAgeRows, listPhotosOf, listPlants, notifyTasksChanged, photoPayload } from "../lib/db";
import { describeError } from "../lib/errors";
import { pickAgePhotos, plantsToEstimate } from "../lib/plantAge";
import type { AgeRow, Photo } from "../types";
import { Banner } from "./Banner";
import { Spinner } from "./Spinner";

interface Loaded {
  tags: Map<string, string>;
  photos: Map<string, Photo[]>;
  rows: Map<string, AgeRow>;
  toSend: string[];
  noPhoto: string[];
}

/** Settings → Planting dates: estimates the missing ones from the saved photos, one plant at a time. */
export function PlantAgeCard() {
  const A = t.plantAge;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState<{ i: number; n: number; tag: string } | null>(null);
  const [summary, setSummary] = useState<{ run: AgeRunSummary; need: string[]; rows: Map<string, AgeRow> } | null>(null);
  const stopRef = useRef(false);

  const load = useCallback(async (): Promise<Loaded> => {
    const plants = await listPlants();
    const undated = plants.filter((p) => p.planted_on === null).map((p) => p.id);
    const [photos, rows] = await Promise.all([listPhotosOf(undated), listAgeRows()]);
    const { toSend, noPhoto } = plantsToEstimate(plants, photos, rows);
    return { tags: new Map(plants.map((p) => [p.id, p.tag])), photos, rows, toSend, noPhoto };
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
    const { toSend, noPhoto, tags, photos } = loaded;
    stopRef.current = false;
    setSummary(null);
    setRunning({ i: 1, n: toSend.length, tag: "" });
    const run = await runAgeBatch(toSend, {
      stopped: () => stopRef.current,
      onProgress: (done, id) => setRunning({ i: done + 1, n: toSend.length, tag: tags.get(id) ?? "" }),
      send: async (id) => {
        const picked = pickAgePhotos(photos.get(id) ?? []);
        const images = await Promise.all(picked.map((p) => photoPayload(p.storage_path)));
        return api.estimateAge({ images, age: { plant_id: id, photo_ids: picked.map((p) => p.id), asked_at: new Date().toISOString() } });
      },
    });
    setRunning(null);
    if (run.dated.length > 0) notifyTasksChanged();
    try {
      const fresh = await load();
      setLoaded(fresh);
      setSummary({ run, need: [...run.unclear, ...noPhoto], rows: fresh.rows });
      setLoadError(null);
    } catch (err) {
      setSummary({ run, need: [...run.unclear, ...noPhoto], rows: loaded.rows });
      setLoadError(`${A.loadFailed}: ${describeError(err)}`);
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
          {remaining + loaded.noPhoto.length === 0 && !summary && <p className="small muted">{A.none}</p>}
          {remaining + loaded.noPhoto.length > 0 && <p className="small muted">{A.intro(remaining + loaded.noPhoto.length)}</p>}
          {remaining > 0 && (
            <button type="button" className="btn primary block" onClick={() => void start()}>
              {A.start(remaining)}
            </button>
          )}
        </>
      )}
      {running && (
        <div className="row between">
          <p role="status">{A.progress(running.i, running.n, running.tag)}</p>
          <button type="button" className="btn" onClick={() => (stopRef.current = true)}>
            {A.stop}
          </button>
        </div>
      )}
      {summary && !running && (
        <>
          <p role="status">{A.summary(summary.run.dated.length, summary.need.length, summary.run.failed.length)}</p>
          {summary.run.stoppedByNetwork && <Banner kind="warn">{A.offline(summary.run.done)}</Banner>}
          {summary.need.length > 0 && (
            <ul className="plain-list">
              {summary.need.map((id) => (
                <li key={id}>
                  <Link to={`/plants/${id}`} className="link">
                    {loaded?.tags.get(id) ?? id}
                  </Link>{" "}
                  <span className="small muted">{summary.rows.get(id)?.photo_advice || A.noPhoto}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
