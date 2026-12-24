/** The route and the home that come with Wander, recorded in the practice buildings with the same code everyone uses. */
import { unpack } from "./store";
import type { House, Route } from "./types";

function shipped<T extends Route | House>(url: string, what: string): () => Promise<T> {
  let ready: Promise<T> | null = null;
  return () => {
    ready ??= fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`The practice ${what} didn't load. Check your connection, then reload.`);
        return r.blob();
      })
      .then(unpack)
      .then((r) => ({ ...r, id: "practice", practice: true }) as T)
      .catch((e) => {
        ready = null;
        throw e;
      });
    return ready;
  };
}
export const practiceRoute = shipped<Route>("/practice.wander", "route");
export const practiceHouse = shipped<House>("/practice-house.wander", "home");
