"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LiveView } from "@/components/LiveView";
import { Caption, Loading, Steering, useSession } from "@/components/outing";
import { practiceRoute } from "@/engine/practice-route";
import { getRoute } from "@/engine/store";
import { STRIDE, type Route } from "@/engine/types";
import { canListen } from "@/engine/voice";

export default function Page() {
  return (
    <Suspense>
      <Walk />
    </Suspense>
  );
}

function Walk() {
  const query = useSearchParams();
  const id = query.get("route");
  const demo = query.has("practice");
  const [route, setRoute] = useState<Route | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [anywhere, setAnywhere] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let gone = false;
    (demo ? practiceRoute() : getRoute(id ?? ""))
      .then((r) => {
        if (gone) return;
        if (r) setRoute(r);
        else setMissing("That route isn't on this device. Ask for its file, then open it from your routes.");
      })
      .catch((e: Error) => !gone && setMissing(e.message));
    return () => {
      gone = true;
    };
  }, [id, demo]);

  const practice = demo || !!route?.practice;
  const { session, snapshot } = useSession({ mode: "walk", practice, route, from: anywhere ? "anywhere" : "start", attempt });
  const { status } = snapshot;
  const over = status === "arrived" || status === "stopped" || status === "error";
  useEffect(() => {
    if (over) heading.current?.focus();
  }, [over]);

  if (missing)
    return (
      <main className="page narrow">
        <h1>Route not found</h1>
        <p>{missing}</p>
        <Link className="button" href="/app">
          Your routes
        </Link>
      </main>
    );
  if (!route || !session) return <main className="page narrow" aria-busy="true" />;

  const again = () => {
    // Someone who stopped halfway is still halfway.
    if (!practice) setAnywhere(status !== "arrived" && snapshot.along > 0.05);
    setAttempt((n) => n + 1);
  };
  const steps = Math.round(route.length / STRIDE);
  return (
    <main className="outing" data-status={status} data-phase={snapshot.phase}>
      <LiveView key={attempt} session={session} route={route} inset={practice ? "Practice camera" : "Camera"} />
      <div className="panel">
        <Link href="/app" className="back">
          Your routes
        </Link>
        {(status === "idle" || status === "loading") && (
          <>
            <h1>Walk to {route.name}</h1>
            {practice ? (
              <p>
                This is a pretend hallway, so you can try Wander without going anywhere. The camera picture is simulated. The guiding is real: the same model and the same voice as on a real walk. A chair and a low beam have been left in
                the way.
              </p>
            ) : (
              <p>
                {anywhere ? "Stand anywhere on the route" : `Stand at ${route.from}`}, with the camera facing the way you’ll walk. Hold the phone upright at chest height, or hang it on a lanyard.
              </p>
            )}
            {status === "idle" ? (
              <>
                <button type="button" className="button big" onClick={() => session.begin()}>
                  Start walking
                </button>
                <label className="check">
                  <input type="checkbox" checked={anywhere} onChange={(e) => setAnywhere(e.target.checked)} />
                  I’m starting partway along
                </label>
              </>
            ) : (
              <Loading progress={snapshot.progress} />
            )}
          </>
        )}
        {status === "running" && (
          <>
            <h1 className="to">To {route.name}</h1>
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
              {status === "arrived" ? `You’ve arrived at ${route.name}` : status === "stopped" ? "Walk stopped" : "Wander stopped"}
            </h1>
            <p>{status === "error" ? snapshot.error : status === "arrived" ? `That was about ${steps} steps from ${route.from}.` : `There were about ${snapshot.stepsLeft} steps left to ${route.name}.`}</p>
            <button type="button" className="button big" onClick={again}>
              {status === "arrived" ? "Walk it again" : "Start again"}
            </button>
            <Link className="button quiet" href={practice ? "/app/record" : "/app"}>
              {practice ? "Record your own route" : "Your routes"}
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
