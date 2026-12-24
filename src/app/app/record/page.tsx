"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LiveView } from "@/components/LiveView";
import { Loading, OnStairs, StairKeys, Steering, useSession } from "@/components/outing";
import { saveRoute } from "@/engine/store";
import type { Side } from "@/engine/types";

const COMMON = ["Elevator", "Restroom", "Water fountain", "Door", "Reception", "Bench"];
const SIDES: [Side, string][] = [
  ["left", "On the left"],
  ["ahead", "Straight ahead"],
  ["right", "On the right"],
];

export default function Page() {
  return (
    <Suspense>
      <Record />
    </Suspense>
  );
}

function Record() {
  const practice = useSearchParams().has("practice");
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const { session, snapshot } = useSession({ mode: "record", practice, attempt });
  /** Distance of the spot being named, or null. */
  const [spot, setSpot] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [side, setSide] = useState<Side>("right");
  const [to, setTo] = useState("");
  const [from, setFrom] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { status } = snapshot;

  useEffect(() => {
    if (spot !== null) field.current?.focus();
  }, [spot]);
  useEffect(() => {
    if (status === "stopped" || status === "error") heading.current?.focus();
  }, [status]);
  if (!session) return <main className="page narrow" aria-busy="true" />;

  const mark = (label: string) => {
    if (!label.trim() || spot === null) return;
    session.mark(label, side, spot);
    setSpot(null);
    setName("");
  };
  const save = async () => {
    try {
      const route = session.finish(to, from);
      await saveRoute(route);
      router.replace(`/app/route?id=${route.id}&new=1`);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The route couldn't be saved. Free some space on this device, then try again.");
    }
  };
  const again = () => {
    setProblem(null);
    setAttempt((n) => n + 1);
  };

  return (
    <main className="outing" data-status={status}>
      <LiveView key={attempt} session={session} inset={practice ? "Practice camera" : "Camera"} />
      <div className="panel">
        <Link href="/app" className="back">
          Your places
        </Link>
        {(status === "idle" || status === "loading") && (
          <>
            <h1>Record a route</h1>
            <p>
              Do this with someone who knows the way. Hold the phone upright at chest height with the camera facing ahead, and walk at a normal pace down the middle of the hallway. At stairs, tap Stairs up or Stairs down before the first one. Pick a time when the lights are on and it isn’t crowded.
            </p>
            {status === "idle" ? (
              <button type="button" className="button big" onClick={() => session.begin()}>
                Start recording
              </button>
            ) : (
              <Loading progress={snapshot.progress} />
            )}
          </>
        )}
        {status === "running" && (
          <>
            <h1 className="to">Recording</h1>
            <p className="count">
              <strong>{snapshot.steps}</strong> {snapshot.steps === 1 ? "step" : "steps"}
            </p>
            {spot === null && snapshot.climbing ? (
              <OnStairs session={session} climbing={snapshot.climbing} />
            ) : spot === null ? (
              <div className="keys mapping">
                <button type="button" className="wide" onClick={() => setSpot(session.here)}>
                  Name this spot
                </button>
                <StairKeys session={session} />
                <button type="button" className="stop" onClick={() => session.stop()}>
                  Finish
                </button>
              </div>
            ) : (
              <form
                className="spot"
                onSubmit={(e) => {
                  e.preventDefault();
                  mark(name);
                }}
              >
                <label htmlFor="spot">What’s here? Keep walking, the spot is saved.</label>
                <input id="spot" ref={field} value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
                <fieldset className="sides">
                  <legend className="sr">Which side is it on?</legend>
                  {SIDES.map(([v, label]) => (
                    <label key={v}>
                      <input type="radio" name="side" checked={side === v} onChange={() => setSide(v)} />
                      <span>{label}</span>
                    </label>
                  ))}
                </fieldset>
                <div className="chips" role="group" aria-label="Common names">
                  {COMMON.map((c) => (
                    <button key={c} type="button" onClick={() => mark(c)}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="actions">
                  <button type="submit" className="button" disabled={!name.trim()}>
                    Save spot
                  </button>
                  <button type="button" className="button quiet" onClick={() => setSpot(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {snapshot.landmarks.length > 0 && (
              <p className="next">
                Named so far: {snapshot.landmarks.map((l) => l.name).join(", ")}.
              </p>
            )}
            {practice && <Steering session={session} />}
          </>
        )}
        {status === "stopped" && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Name the route
            </h1>
            <form
              className="naming"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label htmlFor="to">Where does it go?</label>
              <input id="to" required value={to} maxLength={60} autoComplete="off" placeholder="Room 3B" onChange={(e) => setTo(e.target.value)} />
              <label htmlFor="from">Where does it start?</label>
              <input id="from" value={from} maxLength={60} autoComplete="off" placeholder="the lobby" onChange={(e) => setFrom(e.target.value)} />
              {problem && <p role="alert">{problem}</p>}
              <button type="submit" className="button big">
                Save route
              </button>
              <button type="button" className="button quiet" onClick={again}>
                Discard and record again
              </button>
            </form>
          </>
        )}
        {status === "error" && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Recording stopped
            </h1>
            <p>{snapshot.error}</p>
            <button type="button" className="button big" onClick={again}>
              Try again
            </button>
          </>
        )}
      </div>
    </main>
  );
}
