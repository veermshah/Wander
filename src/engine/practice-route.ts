import { unpackRoute } from "./store";
import type { Route } from "./types";

let ready: Promise<Route> | null = null;
/** The route through the practice building, recorded there with the same recorder everyone uses. */
export function practiceRoute(): Promise<Route> {
  ready ??= fetch("/practice.wander")
    .then((r) => {
      if (!r.ok) throw new Error("The practice route didn't load. Check your connection, then reload.");
      return r.blob();
    })
    .then(unpackRoute)
    .then((r) => ({ ...r, id: "practice", practice: true }))
    .catch((e) => {
      ready = null;
      throw e;
    });
  return ready;
}
