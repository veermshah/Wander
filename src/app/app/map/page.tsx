"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { LiveView } from "@/components/LiveView";
import { Loading, OnStairs, StairKeys, Steering, useSession } from "@/components/outing";
import { saveHouse } from "@/engine/store";
import { canListen } from "@/engine/voice";

const COMMON = ["Front door", "Kitchen", "Living room", "Bedroom", "Bathroom", "Dining room", "Office", "Laundry", "Back door"];

export default function Page() {
  return (
    <Suspense>
      <MapHome />
    </Suspense>
  );
}

function MapHome() {
  const practice = useSearchParams().has("practice");
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const { session, snapshot } = useSession({ mode: "map", practice, attempt });
  /** The view being named, or null. They keep walking while they type. */
  const [view, setView] = useState<number | null>(null);
  const [returning, setReturning] = useState(false);
  const [name, setName] = useState("");
  const [home, setHome] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { status, rooms, climbing } = snapshot;

  useEffect(() => {
    if (view !== null) field.current?.focus();
  }, [view]);
  useEffect(() => {
    if (status === "stopped" || status === "error") heading.current?.focus();
  }, [status]);
  if (!session) return <main className="page narrow" aria-busy="true" />;

  const save = (label: string) => {
    if (!label.trim() || view === null) return;
    session.room(label, view);
    setView(null);
    setName("");
    setNote("");
  };
  const finish = () => {
    if (rooms.length) session.stop();
    else setNote("Name at least one room before you finish, so there’s somewhere to go.");
  };
  const keep = async () => {
    setSaving(true);
    setNote("");
    // Let the button change before the map is worked out.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const house = session.finishHouse(home);
      await saveHouse(house);
      router.replace(`/app/home?id=${house.id}&new=1`);
    } catch (e) {
      setSaving(false);
      setNote(e instanceof Error ? e.message : "The map couldn’t be saved. Free some space on this device, then try again.");
    }
  };
  const again = () => {
    setNote("");
    setSaving(false);
    setAttempt((n) => n + 1);
  };
  const taken = new Set(rooms.map((r) => r.name));

  return (
    <main className="outing" data-status={status}>
      <LiveView key={attempt} session={session} inset={practice ? "Practice camera" : "Camera"} />
      <div className="panel">
        <Link href="/app" className="back">
          Your places
        </Link>
        {(status === "idle" || status === "loading") && (
          <>
            <h1>Map a home</h1>
            <p>Hold the phone upright at chest height with the camera facing ahead, and walk through every room at a normal pace. Wander works out how the rooms join up, then guides you between any of them.</p>
            <ul className="tips">
              <li>Name each room while you’re standing in it.</li>
              <li>Tap Stairs up or Stairs down before the first stair, and tap again when you’re off them.</li>
              <li>Come back through rooms you’ve already named. Each time you do, the map gets straighter.</li>
            </ul>
            {status === "idle" ? (
              <button type="button" className="button big" onClick={() => session.begin()}>
                Start mapping
              </button>
            ) : (
              <Loading progress={snapshot.progress} />
            )}
          </>
        )}
        {status === "running" && (
          <>
            <h1 className="to">
              Mapping, {snapshot.floors} {snapshot.floors === 1 ? "floor" : "floors"} so far
            </h1>
            <p className="count">
              <strong>{snapshot.steps}</strong> {snapshot.steps === 1 ? "step" : "steps"}
            </p>
            {view !== null ? (
              <form
                className="spot"
                onSubmit={(e) => {
                  e.preventDefault();
                  save(name);
                }}
              >
                <label htmlFor="room">Which room is this? The spot is saved, so you can keep walking.</label>
                <input id="room" ref={field} value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
                <div className="chips" role="group" aria-label="Common rooms">
                  {COMMON.filter((c) => !taken.has(c)).map((c) => (
                    <button key={c} type="button" onClick={() => save(c)}>
                      {c}
                    </button>
                  ))}
                </div>
                <div className="actions">
                  <button type="submit" className="button" disabled={!name.trim()}>
                    Save room
                  </button>
                  <button type="button" className="button quiet" onClick={() => setView(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : returning ? (
              <div className="spot" role="group" aria-label="Which room are you back in?">
                <p>Which room are you back in? Stand about where you named it.</p>
                <div className="chips">
                  {rooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        session.backAt(r.id);
                        setReturning(false);
                      }}
                    >
                      {r.name}
                    </button>
                  ))}
                </div>
                <div className="actions">
                  <button type="button" className="button quiet" onClick={() => setReturning(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : climbing ? (
              <OnStairs session={session} climbing={climbing} />
            ) : (
              <div className="keys mapping">
                <button type="button" className="wide" onClick={() => setView(session.here)}>
                  Name this room
                </button>
                <StairKeys session={session} />
                {rooms.length > 0 && (
                  <button type="button" className={canListen() ? undefined : "full"} onClick={() => setReturning(true)}>
                    I’m back in…
                  </button>
                )}
                {canListen() && (
                  <button type="button" className={rooms.length ? undefined : "full"} onClick={() => void session.ask()} aria-pressed={snapshot.listening}>
                    {snapshot.listening ? "Listening…" : "Say it"}
                  </button>
                )}
                <button type="button" className="stop" onClick={finish}>
                  Finish
                </button>
              </div>
            )}
            <p className="next" role="status">
              {note || (rooms.length > 0 ? `Named so far: ${rooms.map((r) => r.name).join(", ")}.` : "")}
            </p>
            {practice && <Steering session={session} />}
          </>
        )}
        {status === "stopped" && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Name this home
            </h1>
            <form
              className="naming"
              onSubmit={(e) => {
                e.preventDefault();
                void keep();
              }}
            >
              <label htmlFor="home">Whose home is it?</label>
              <input id="home" value={home} maxLength={60} autoComplete="off" placeholder="Home" onChange={(e) => setHome(e.target.value)} />
              {note && <p role="alert">{note}</p>}
              <button type="submit" className="button big" disabled={saving}>
                {saving ? "Putting the map together…" : "Save map"}
              </button>
              <button type="button" className="button quiet" onClick={again}>
                Discard and map again
              </button>
            </form>
          </>
        )}
        {status === "error" && (
          <>
            <h1 ref={heading} tabIndex={-1}>
              Mapping stopped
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
