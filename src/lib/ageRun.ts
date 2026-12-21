// The batch behind Settings → Planting dates: one plant at a time, no I/O of its own (the card hands in `send`).
import type { AgeResponse } from "../types";
import { isNetworkFailure, LostReplyError } from "./errors";

export interface AgeRunSummary {
  dated: string[];
  unclear: string[];
  failed: string[];
  stoppedByNetwork: boolean;
  /** Plants finished (answered or failed) when the run ended. */
  done: number;
}

export interface AgeRunDeps {
  send(plantId: string): Promise<AgeResponse>;
  stopped(): boolean;
  /** Called before each plant's send, with the number already finished. */
  onProgress(done: number, plantId: string): void;
}

export async function runAgeBatch(ids: string[], deps: AgeRunDeps): Promise<AgeRunSummary> {
  const s: AgeRunSummary = { dated: [], unclear: [], failed: [], stoppedByNetwork: false, done: 0 };
  for (const id of ids) {
    if (deps.stopped()) break;
    deps.onProgress(s.done, id);
    try {
      const res = await deps.send(id);
      if (res.status === "estimated") s.dated.push(id);
      else if (res.status === "unclear") s.unclear.push(id);
    } catch (err) {
      // A lost reply's message can read like a network one, so it is told apart first: the call may have been paid, the run goes on.
      if (err instanceof LostReplyError) s.failed.push(id);
      else if (isNetworkFailure(err)) {
        s.stoppedByNetwork = true;
        break;
      } else s.failed.push(id);
    }
    s.done++;
  }
  return s;
}
