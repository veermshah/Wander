"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { RouteMap } from "@/components/RouteMap";
import { practiceRoute } from "@/engine/practice-route";
import { shareRoute } from "@/engine/share";
import { stopsOf, turnWords } from "@/engine/route";
import { deleteRoute, getRoute, saveRoute } from "@/engine/store";
import { STRIDE, type Route } from "@/engine/types";

export default function Page() {
  return (
    <Suspense>
      <Details />
    </Suspense>
  );
}

const at = (s: number) => {
  const n = Math.round(s / STRIDE);
  return n < 2 ? "At the start" : `After ${n} steps`;
};

function Details() {
  const query = useSearchParams();
  const id = query.get("id") ?? "";
  const demo = id === "practice";
  const router = useRouter();
  const [route, setRoute] = useState<Route | null | undefined>(undefined);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (demo ? practiceRoute() : getRoute(id)).then((r) => setRoute(r ?? null)).catch(() => setRoute(null));
  }, [id, demo]);
  useEffect(() => {
    if (sure) confirm.current?.focus();
  }, [sure]);

  if (route === undefined) return <main className="page narrow" aria-busy="true" />;
  if (route === null)
    return (
      <main className="page narrow">
        <h1>Route not found</h1>
        <p>That route isn’t on this device. Ask for its file, then open it from your routes.</p>
        <Link className="button" href="/app">
          Your routes
        </Link>
      </main>
    );

  const change = async (next: Route, words: string) => {
    setRoute(next);
    await saveRoute(next);
    setNote(words);
  };
  const share = async () => {
    try {
      const how = await shareRoute(route);
      if (how === "saved") setNote("Saved to your downloads. Send that file to whoever needs the route.");
    } catch {
      setNote("The route couldn't be shared from this browser.");
    }
  };
  const steps = Math.round(route.length / STRIDE);

  return (
    <main className="outing details">
      <RouteMap route={route} />
      <div className="panel">
        <Link href="/app" className="back">
          Your routes
        </Link>
        {editing ? (
          <form
            className="naming"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const text = (k: string, old: string) => String(data.get(k) ?? "").trim().slice(0, 80) || old;
              void change({ ...route, name: text("name", route.name), from: text("from", route.from) }, "Name saved.");
              setEditing(false);
            }}
          >
            <label htmlFor="name">Where does it go?</label>
            <input id="name" name="name" defaultValue={route.name} maxLength={60} autoFocus />
            <label htmlFor="from">Where does it start?</label>
            <input id="from" name="from" defaultValue={route.from} maxLength={60} />
            <button type="submit" className="button">
              Save name
            </button>
          </form>
        ) : (
          <>
            <h1>{route.name}</h1>
            <p>
              {query.has("new") ? "Saved. " : ""}From {route.from}, about {steps} steps.
            </p>
          </>
        )}
        <Link className="button big" href={demo ? "/app/walk?practice=1" : `/app/walk?route=${route.id}`}>
          Walk this route
        </Link>
        <h2>On the way</h2>
        <ol className="stops">
          {stopsOf(route).map((x, i) => (
            <li key={i}>
              <span className="when">{at(x.s)}</span>
              <span>
                {x.kind === "turn"
                  ? turnWords(x.angle).replace(/^./, (c) => c.toUpperCase())
                  : x.kind === "end"
                    ? `Arrive at ${route.name}`
                    : `${x.landmark.name}, ${x.landmark.side === "ahead" ? "straight ahead" : `on the ${x.landmark.side}`}`}
              </span>
              {x.kind === "landmark" && !demo && (
                <button type="button" className="plain" onClick={() => void change({ ...route, landmarks: route.landmarks.filter((l) => l.id !== x.landmark.id) }, `${x.landmark.name} removed.`)}>
                  Remove<span className="sr"> {x.landmark.name}</span>
                </button>
              )}
            </li>
          ))}
        </ol>
        <div className="actions">
          <button type="button" className="button quiet" onClick={() => void share()}>
            Share route
          </button>
          {!demo && !editing && (
            <button type="button" className="button quiet" onClick={() => setEditing(true)}>
              Rename
            </button>
          )}
          {!demo && !sure && (
            <button type="button" className="button quiet" onClick={() => setSure(true)}>
              Delete
            </button>
          )}
        </div>
        {sure && (
          <div className="confirm">
            <p>Delete the route to {route.name}? It can’t be brought back unless someone else has the file.</p>
            <div className="actions">
              <button
                type="button"
                ref={confirm}
                className="button"
                onClick={async () => {
                  await deleteRoute(route.id);
                  router.replace("/app");
                }}
              >
                Delete route
              </button>
              <button type="button" className="button quiet" onClick={() => setSure(false)}>
                Keep it
              </button>
            </div>
          </div>
        )}
        <p role="status" className="next">
          {note}
        </p>
      </div>
    </main>
  );
}
