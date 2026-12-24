"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LiveView } from "@/components/LiveView";
import { Caption, Loading, Steering, useSession } from "@/components/outing";

export default function Page() {
  return (
    <Suspense>
      <Look />
    </Suspense>
  );
}

function Look() {
  const practice = useSearchParams().has("practice");
  const [attempt, setAttempt] = useState(0);
  const { session, snapshot } = useSession({ mode: "look", practice, route: null, attempt });
  const heading = useRef<HTMLHeadingElement>(null);
  const { status } = snapshot;
  const over = status === "stopped" || status === "error";
  useEffect(() => {
    if (over) heading.current?.focus();
  }, [over]);
  if (!session) return <main className="page narrow" aria-busy="true" />;
  return (
    <main className="outing" data-status={status}>
      <LiveView key={attempt} session={session} route={null} inset={practice ? "Practice camera" : "Camera"} />
      <div className="panel">
        <Link href="/app" className="back">
          Your routes
        </Link>
        {(status === "idle" || status === "loading") && (
          <>
            <h1>Look ahead</h1>
            <p>No route needed. Wander warns you about anything close in front of you, at foot height or head height, and tells you what it can see when you ask.</p>
            {status === "idle" ? (
              <button type="button" className="button big" onClick={() => session.begin()}>
                Start looking
              </button>
            ) : (
              <Loading progress={snapshot.progress} />
            )}
          </>
        )}
        {status === "running" && (
          <>
            <h1 className="to">Looking ahead</h1>
            <Caption snapshot={snapshot} reader={session.voice.mode === "screenreader"} />
            <div className="keys">
              <button type="button" onClick={() => void session.ahead()}>
                What’s ahead?
              </button>
              <button type="button" onClick={() => session.repeat()}>
                Repeat
              </button>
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
              Stopped looking
            </h1>
            {snapshot.error && <p>{snapshot.error}</p>}
            <button type="button" className="button big" onClick={() => setAttempt((n) => n + 1)}>
              Start again
            </button>
          </>
        )}
      </div>
    </main>
  );
}
