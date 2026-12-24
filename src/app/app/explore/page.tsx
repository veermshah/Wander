"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { keepFile, useUser, wander, type CloudFile, type CloudHome } from "@/account/client";
import { FloorPlan } from "@/components/FloorPlan";
import { keyFor, type Explorer, type HomeInfo, type Where } from "@/scene/explore";
import { Ground, Solid } from "@/walk/ground";
import "./explore.css";

export default function Page() {
  return (
    <Suspense>
      <Explore />
    </Suspense>
  );
}

function floorName(level: number, count: number): string {
  if (count < 2) return "";
  if (count === 2) return level ? "Upstairs" : "Downstairs";
  return level === 0 ? "Lowest floor" : level === count - 1 ? "Top floor" : count === 3 ? "Middle floor" : `Floor ${level + 1} of ${count}`;
}
type Place = { info: HomeInfo; ground: Ground; solid: Solid; home: CloudHome; files: CloudFile[] };

function Explore() {
  const id = useSearchParams().get("home") ?? "";
  const { user } = useUser();
  const [place, setPlace] = useState<Place | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(0);
  const [open, setOpen] = useState(false);
  const [here, setHere] = useState({ room: -1, level: 0, stairs: false });
  const [names, setNames] = useState(true);
  const [moved, setMoved] = useState(false);
  const [down, setDown] = useState<string>("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const signs = useRef<(HTMLSpanElement | null)[]>([]);
  const explorer = useRef<Explorer | null>(null);
  const draw = useRef<(w: Where) => void>(() => {});
  const showing = useRef(true);
  useEffect(() => {
    showing.current = names;
  }, [names]);

  useEffect(() => {
    if (!user) return;
    let gone = false;
    void (async () => {
      try {
        const { home, files } = await wander<{ home: CloudHome; files: CloudFile[] }>("GET", `homes/${encodeURIComponent(id)}`);
        const file = (name: string) => {
          const f = files.find((x) => x.name === name);
          if (!f) throw new Error("This home isn’t ready to walk around yet.");
          return f;
        };
        file("house.spz");
        const [info, walk, solid] = await Promise.all(["home.json", "walk.bin", "solid.bin"].map((n) => keepFile(home, file(n))));
        if (!gone) setPlace({ home, files, info: JSON.parse(new TextDecoder().decode(info)) as HomeInfo, ground: new Ground(walk), solid: new Solid(solid) });
      } catch (e) {
        if (!gone) setError((e as Error).message);
      }
    })();
    return () => {
      gone = true;
    };
  }, [id, user]);

  useEffect(() => {
    if (!place) return;
    let gone = false;
    let it: Explorer | null = null;
    const last = { room: -2, level: -1, stairs: false };
    void (async () => {
      try {
        const [{ Explorer }, data] = await Promise.all([import("@/scene/explore"), keepFile(place.home, place.files.find((f) => f.name === "house.spz")!, (k) => !gone && setLoaded(k))]);
        if (gone) return;
        it = explorer.current = new Explorer(canvas.current!, place.info, place.ground, place.solid, matchMedia("(prefers-reduced-motion: reduce)").matches);
        it.onFrame = (w, list) => {
          draw.current(w);
          for (const s of list) {
            const el = signs.current[s.id];
            if (!el) continue;
            el.dataset.on = s.on && showing.current ? "1" : "";
            if (s.on) el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
          }
          if (w.room !== last.room || w.level !== last.level || w.stairs !== last.stairs) {
            // On the stairs the last room's name would be wrong, and between rooms there is none to change to.
            if (w.room >= 0 || w.stairs) setHere({ room: w.room, level: w.level, stairs: w.stairs });
            Object.assign(last, { room: w.room, level: w.level, stairs: w.stairs });
          }
        };
        addEventListener("resize", it.resize);
        await it.show(data);
        if (!gone) setOpen(true);
      } catch (e) {
        if (!gone) setError(e instanceof Error && e.message ? e.message : "This browser can’t show the home. Try Chrome or Safari on a laptop.");
      }
    })();
    return () => {
      gone = true;
      if (it) removeEventListener("resize", it.resize);
      it?.dispose();
      explorer.current = null;
    };
  }, [place]);

  // Walking keys work wherever the focus is, except while typing or on a button that uses the key itself.
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const x = explorer.current;
      const what = keyFor(e.code);
      if (!x || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "KeyN" && !e.repeat) setNames((n) => !n);
      if (!what) return;
      if (e.code.startsWith("Arrow")) e.preventDefault();
      x.held.add(what);
      setDown([...x.held].join(" "));
      setMoved(true);
    };
    const lift = (e: KeyboardEvent) => {
      const x = explorer.current;
      const what = keyFor(e.code);
      if (!x || !what) return;
      x.held.delete(what);
      setDown([...x.held].join(" "));
    };
    const drop = () => {
      explorer.current?.held.clear();
      setDown("");
    };
    addEventListener("keydown", press);
    addEventListener("keyup", lift);
    addEventListener("blur", drop);
    return () => {
      removeEventListener("keydown", press);
      removeEventListener("keyup", lift);
      removeEventListener("blur", drop);
    };
  }, []);

  // Click to look with the mouse. Dragging works as well, which is all a touch screen can do.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !place) return;
    let drag: { id: number; x: number; y: number; far: number } | null = null;
    const locked = () => document.pointerLockElement === c;
    const start = (e: PointerEvent) => {
      if (locked()) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: 0 };
      c.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const x = explorer.current;
      if (locked()) {
        // Some browsers report one wild jump when the pointer is first caught.
        if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) x?.look(e.movementX * 0.0022, e.movementY * 0.0022);
        return;
      }
      if (!drag || drag.id !== e.pointerId) return;
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      drag = { ...drag, x: e.clientX, y: e.clientY, far: drag.far + Math.hypot(dx, dy) };
      x?.look(-dx * 0.0042, -dy * 0.0042);
    };
    const end = (e: PointerEvent) => {
      if (drag && drag.far < 5 && e.pointerType === "mouse" && e.type === "pointerup") {
        const asked = c.requestPointerLock?.() as unknown as Promise<void> | undefined;
        asked?.catch?.(() => {});
      }
      drag = null;
    };
    c.addEventListener("pointerdown", start);
    c.addEventListener("pointermove", move);
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    return () => {
      c.removeEventListener("pointerdown", start);
      c.removeEventListener("pointermove", move);
      c.removeEventListener("pointerup", end);
      c.removeEventListener("pointercancel", end);
    };
  }, [place]);

  const hear = useCallback((f: (w: Where) => void) => {
    draw.current = f;
  }, []);

  if (user === null || error)
    return (
      <main className="page narrow">
        <h1>{error ? "This home can’t be opened" : "Sign in to walk around"}</h1>
        <p>{error || "Homes can only be opened by the person who scanned them."}</p>
        <Link className="button" href={error ? "/app" : `/app/account?next=${encodeURIComponent(`/app/explore?home=${id}`)}`}>
          {error ? "Your places" : "Sign in"}
        </Link>
      </main>
    );

  const info = place?.info;
  const stairs = info?.stairs[0];
  const title = here.stairs ? "Stairs" : (info?.rooms[here.room]?.name ?? info?.name ?? "");
  const about = here.stairs && stairs ? `${stairs.steps} steps` : floorName(here.level, info?.floors.length ?? 1);
  const hold = (what: string, on: boolean) => {
    if (on) {
      explorer.current?.held.add(what);
      setMoved(true);
    } else explorer.current?.held.delete(what);
  };

  return (
    <main className="explore" data-open={open || undefined} aria-busy={!open}>
      <canvas ref={canvas} className="view" aria-label={info ? `${info.name}, as it was scanned` : "Loading"} />
      <div aria-hidden="true" className="signs">
        {info?.things.map((t, i) => (
          <span key={i} className="sign" ref={(el) => void (signs.current[i] = el)}>
            {t.name}
          </span>
        ))}
      </div>
      <Link href="/app" className="leave">
        Your places
      </Link>
      {!open && (
        <div className="opening" role="status">
          <p>{place ? `Opening ${place.home.name}` : "Opening"}</p>
          <progress value={loaded} max={1} aria-label="Downloaded" />
        </div>
      )}
      {open && info && place && (
        <>
          <div className="here">
            <h1 aria-live="polite">{title}</h1>
            <p>{about}</p>
            <div className="caps" data-moved={moved || undefined} aria-hidden="true">
              {[["W", "ahead"], ["A", "left"], ["S", "back"], ["D", "right"]].map(([k, what]) => (
                <kbd key={k} data-k={k} data-down={down.split(" ").includes(what) || undefined}>
                  {k}
                </kbd>
              ))}
              <span>Walk</span>
              <span>Click, then move the mouse to look</span>
            </div>
          </div>
          <aside aria-label="Rooms">
            <FloorPlan ground={place.ground} level={here.level} hear={hear} go={(p) => explorer.current?.go(p)} />
            <ul>
              {info.rooms.map((r, i) => (
                <li key={i}>
                  <button type="button" aria-current={here.room === i && !here.stairs ? "location" : undefined} onClick={() => explorer.current?.go({ x: r.at[0], y: r.at[1], z: r.at[2] })}>
                    {r.name}
                  </button>
                </li>
              ))}
            </ul>
            <label className="toggle">
              <input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} />
              Name what’s in the room
            </label>
          </aside>
          <div className="thumbs" aria-hidden="true">
            <Hold what="ahead" say="Walk" hold={hold} />
            <Hold what="back" say="Back" hold={hold} />
          </div>
        </>
      )}
    </main>
  );
}

/** Walks for as long as it is held down. */
function Hold({ what, say, hold }: { what: string; say: string; hold: (what: string, on: boolean) => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        hold(what, true);
      }}
      onPointerUp={() => hold(what, false)}
      onPointerCancel={() => hold(what, false)}
    >
      {say}
    </button>
  );
}
