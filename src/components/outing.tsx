"use client";
/** Pieces shared by the walk, record and look screens. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { PhoneBody, type Body } from "@/engine/body";
import { mappingTrack, PracticeBody, roomTrack } from "@/engine/practice";
import { Session, type Climb, type Goal, type Mode, type Snapshot } from "@/engine/session";
import { phoneHeight, settings as saved } from "@/engine/settings";

const EMPTY: Snapshot = { status: "idle", progress: 0, error: null, said: null, phase: "finding", next: "", stepsLeft: 0, along: 0, steps: 0, landmarks: [], rooms: [], floors: 1, climbing: 0, plan: 0, listening: false };

export type Outing = { mode: Mode; practice: boolean; goal?: Goal | null; attempt: number };

function practiceBody(mode: Mode, goal: Goal | null) {
  if (mode === "map") return new PracticeBody({ auto: 1, sway: 0.5, seed: 3, track: mappingTrack() });
  if (mode === "record") return new PracticeBody({ auto: 1.1, sway: 0.5, seed: 3 });
  const seed = Math.floor(Math.random() * 999);
  const variant = { obstacles: true, daylight: 0.8 };
  if (goal && "house" in goal) return new PracticeBody({ auto: 1, sway: 0.6, seed, variant, track: roomTrack(goal.spot.name) });
  return new PracticeBody({ auto: 1.05, variant, seed, start: goal?.from === "anywhere" ? 7 : 0 });
}

/** One session per outing. It is built in the browser only, and thrown away with the screen. */
export function useSession({ mode, practice, goal = null, attempt }: Outing) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    if (mode === "walk" && !goal) return;
    const settings = saved.get();
    const body: Body = practice ? practiceBody(mode, goal) : new PhoneBody(phoneHeight(settings));
    const s = new Session(mode, body, goal);
    Object.assign(s.voice, { mode: settings.voice, rate: settings.rate, ticks: settings.ticks });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- it owns the camera and sensors, which exist only in the browser and must be released on leaving
    setSession(s);
    // Lets the test bench read the true position.
    if (practice) (window as unknown as { outing?: Session }).outing = s;
    return () => {
      s.dispose();
      setSession(null);
    };
  }, [mode, practice, goal, attempt]);
  const snapshot = useSyncExternalStore(session?.subscribe ?? never, session?.get ?? empty, empty);
  return { session, snapshot };
}
const never = () => () => {};
const empty = () => EMPTY;

export function Loading({ progress }: { progress: number }) {
  const percent = Math.round(progress * 100);
  const done = percent >= 100;
  return (
    <div className="getting">
      <p role="status">{done ? "Almost ready" : `Getting ready, ${Math.floor(percent / 10) * 10}%`}</p>
      <div className="bar" aria-hidden="true">
        <span style={{ transform: `scaleX(${Math.max(0.02, progress)})` }} />
      </div>
      <p className="hint">The first time, your browser downloads about 55 MB. After that it starts straight away, even with no signal.</p>
    </div>
  );
}

/** The last thing said, as large as it will go. */
export function Caption({ snapshot, reader }: { snapshot: Snapshot; reader: boolean }) {
  const { said } = snapshot;
  return (
    <p className="caption" data-kind={said?.kind ?? "info"} role={reader ? "alert" : undefined}>
      <span key={said?.n}>{said?.text ?? "Looking around…"}</span>
    </p>
  );
}

/** Marking stairs by hand: the camera can't be trusted to notice a drop. */
export function StairKeys({ session }: { session: Session }) {
  const tap = (way: Climb) => () => session.stairs(way);
  return (
    <>
      <button type="button" onClick={tap(1)}>
        Stairs up
      </button>
      <button type="button" onClick={tap(-1)}>
        Stairs down
      </button>
    </>
  );
}
export function OnStairs({ session, climbing }: { session: Session; climbing: Climb }) {
  return (
    <div className="keys">
      <p className="next">{climbing > 0 ? "Going up. Tap when you’re standing on the top floor." : "Going down. Tap when you’re standing on the lower floor."}</p>
      <button type="button" className="wide" onClick={() => session.stairs(0)}>
        End of the stairs
      </button>
    </div>
  );
}

/** Steering for the practice walk: arrow keys, or press and hold. */
export function Steering({ session }: { session: Session }) {
  const body = session.body as PracticeBody;
  const [mine, setMine] = useState(false);
  useEffect(() => {
    if (!mine) return;
    const held = new Set<string>();
    const apply = () => {
      body.steer((held.has("ArrowUp") ? 1 : 0) - (held.has("ArrowDown") ? 0.6 : 0), (held.has("ArrowRight") ? 1 : 0) - (held.has("ArrowLeft") ? 1 : 0));
    };
    const down = (e: KeyboardEvent) => {
      if (!e.key.startsWith("Arrow")) return;
      e.preventDefault();
      held.add(e.key);
      apply();
    };
    const up = (e: KeyboardEvent) => {
      held.delete(e.key);
      apply();
    };
    const drop = () => {
      held.clear();
      apply();
    };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", drop);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", drop);
      drop();
    };
  }, [mine, body]);
  const hold = (forward: number, turn: number) => {
    const go = () => body.steer(forward, turn);
    const stop = () => body.steer(0, 0);
    return {
      onPointerDown: (e: React.PointerEvent) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        go();
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === " " || e.key === "Enter") go();
      },
      onKeyUp: stop,
      onBlur: stop,
    };
  };
  const swap = () => {
    if (mine) body.resume(session.goal && "house" in session.goal ? 1 : 1.05);
    else body.takeOver();
    setMine(!mine);
  };
  return (
    <div className="steering">
      {mine && (
        <div className="pad" role="group" aria-label="Steer the practice walk. Arrow keys work too.">
          <button type="button" {...hold(0, -1)}>
            Turn left
          </button>
          <button type="button" {...hold(1, 0)}>
            Forward
          </button>
          <button type="button" {...hold(0, 1)}>
            Turn right
          </button>
        </div>
      )}
      <button type="button" className="plain" onClick={swap}>
        {mine ? "Walk for me" : "Let me steer"}
      </button>
    </div>
  );
}
