"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { LiveView } from "@/components/LiveView";
import { Caption, Loading, Steering, useSession } from "@/components/outing";
import { practiceHouse, practiceRoute } from "@/engine/practice-route";
import type { Goal } from "@/engine/session";
import { getHouse, getRoute } from "@/engine/store";
import { STRIDE } from "@/engine/types";
import { canListen } from "@/engine/voice";

/** What the address asks for: a route, or a room in a mapped home. */
async function find(query: URLSearchParams): Promise<Goal | string> {
  const at = query.get("house");
  if (at) {
    const house = at === "practice" ? await practiceHouse() : await getHouse(at);
    if (!house) return "That map isn’t on this device. Ask for its file, then open it from your places.";
    const to = query.get("to");
    const spot = house.spots.find((s) => s.id === to || s.name === to);
    return spot ? { house, spot } : "That room isn’t on the map any more. Pick another from your places.";
  }
  const route = query.has("practice") ? await practiceRoute() : await getRoute(query.get("route") ?? "");
  return route ? { route } : "That route isn’t on this device. Ask for its file, then open it from your places.";
}

export default function Page() {
  return (
    <Suspense>
      <Walk />
    </Suspense>
  );
}

function Walk() {
  const query = useSearchParams();
  const asked = query.toString();
  const [found, setFound] = useState<Goal | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [anywhere, setAnywhere] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let gone = false;
    find(new URLSearchParams(asked))
      .then((r) => {
        if (gone) return;
        if (typeof r === "string") setMissing(r);
        else setFound(r);
      })
      .catch((e: Error) => !gone && setMissing(e.message));
    return () => {
      gone = true;
    };
  }, [asked]);

  const goal = useMemo<Goal | null>(() => (found && "route" in found && anywhere ? { ...found, from: "anywhere" } : found), [found, anywhere]);
  const house = goal && "house" in goal ? goal.house : null;
  const route = goal && "route" in goal ? goal.route : null;
  const practice = !!(house ?? route)?.practice;
  const { session, snapshot } = useSession({ mode: "walk", practice, goal, attempt });
  const { status } = snapshot;
  const over = status === "arrived" || status === "stopped" || status === "error";
  useEffect(() => {
    if (over) heading.current?.focus();
  }, [over]);

  if (missing)
    return (
      <main className="page narrow">
        <h1>Nothing to walk to</h1>
        <p>{missing}</p>
        <Link className="button" href="/app">
          Your places
        </Link>
      </main>
    );
  if (!goal || !session) return <main className="page narrow" aria-busy="true" />;

  const again = () => {
    // Someone who stopped halfway is still halfway.
    if (!practice) setAnywhere(status !== "arrived" && snapshot.along > 0.05);
    setAttempt((n) => n + 1);
  };
  const name = session.destination;
  const list = house ? `/app/home?id=${house.practice && house.id === "practice" ? "practice" : house.id}` : "/app";
  const listed = house ? house.name : "Your places";
  return (
    <main className="outing" data-status={status} data-phase={snapshot.phase}>
      <LiveView key={attempt} session={session} inset={practice ? "Practice camera" : "Camera"} />
      <div className="panel">
        <Link href={list} className="back">
          {listed}
        </Link>
        {(status === "idle" || status === "loading") && (
          <>
            <h1>Walk to {name}</h1>
            {house ? (
              <>
                <p>
                  {practice
                    ? "This is a pretend two-floor house, so you can try Wander without going anywhere. The camera picture is simulated. The guiding is real, and a few things have been left on the floor."
                    : "Stand anywhere in the home and hold the phone upright at chest height, or hang it on a lanyard. Take a few steps, and Wander will work out where you are and which way you’re facing."}
                </p>
                {house.floors.length > 1 && <p>Wander can’t see a drop. It tells you about stairs because they’re on the map, so find the first step with your cane or foot.</p>}
              </>
            ) : practice ? (
              <p>
                This is a pretend hallway, so you can try Wander without going anywhere. The camera picture is simulated. The guiding is real: the same model and the same voice as on a real walk. A chair and a low beam have been left in
                the way.
              </p>
            ) : (
              <p>
                {anywhere ? "Stand anywhere on the route" : `Stand at ${route!.from}`}, with the camera facing the way you’ll walk. Hold the phone upright at chest height, or hang it on a lanyard.
              </p>
            )}
            {status === "idle" ? (
              <>
                <button type="button" className="button big" onClick={() => session.begin()}>
                  Start walking
                </button>
                {!house && (
                  <label className="check">
                    <input type="checkbox" checked={anywhere} onChange={(e) => setAnywhere(e.target.checked)} />
                    I’m starting partway along
                  </label>
                )}
              </>
            ) : (
              <Loading progress={snapshot.progress} />
            )}
          </>
        )}
        {status === "running" && (
          <>
            <h1 className="to">To {name}</h1>
            <Caption snapshot={snapshot} reader={session.voice.mode === "screenreader"} />
            <p className="next">{snapshot.next}</p>
            <div className="way" aria-hidden="true">
              <span style={{ transform: `scaleX(${snapshot.along})` }} />
            </div>
            <div className="keys">
              <button type="button" onClick={() => session.where()}>
                Where am I?
              </button>
              <button type="button" onClick={() => void session.ahead()}>
                What’s ahead?
              </button>
              <button type="button" onClick={() => session.repeat()}>
                Repeat
              </button>
              {canListen() && (
                <button type="button" onClick={() => void session.ask()} aria-pressed={snapshot.listening}>
                  {snapshot.listening ? "Listening…" : "Ask"}
                </button>
              )}
              <button type="button" className="stop" onClick={() => session.stop()}>
                Stop
              </button>
            </div>
            {practice && <Steering session={session} />}
          </>
        )}
        {over && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              {status === "arrived" ? `You’ve arrived at ${name}` : status === "stopped" ? "Walk stopped" : "Wander stopped"}
            </h1>
            <p>{status === "error" ? snapshot.error : status === "arrived" ? (route ? `That was about ${Math.round(route.length / STRIDE)} steps from ${route.from}.` : "Pick another room whenever you’re ready to move on.") : `There were about ${snapshot.stepsLeft} steps left to ${name}.`}</p>
            <button type="button" className="button big" onClick={again}>
              {status === "arrived" ? "Walk it again" : "Start again"}
            </button>
            {house ? (
              <Link className="button quiet" href={list}>
                Pick another room
              </Link>
            ) : (
              <Link className="button quiet" href={practice ? "/app/record" : "/app"}>
                {practice ? "Record your own route" : "Your places"}
              </Link>
            )}
          </>
        )}
      </div>
    </main>
  );
}
