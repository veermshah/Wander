"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { HouseMap } from "@/components/RouteMap";
import { Stops } from "@/components/Stops";
import { planTo } from "@/engine/plan";
import { practiceHouse } from "@/engine/practice-route";
import { share } from "@/engine/share";
import { deleteHouse, getHouse, saveHouse } from "@/engine/store";
import type { House, Spot } from "@/engine/types";

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Rooms under the floor they are on, lowest floor first. */
function byFloor(house: House): { name: string; spots: Spot[] }[] {
  const floors = house.floors.map((f) => ({ name: f.name, spots: [] as Spot[] }));
  for (const s of house.spots) {
    const y = house.y[s.node];
    let best = 0;
    house.floors.forEach((f, i) => {
      if (Math.abs(f.y - y) < Math.abs(house.floors[best].y - y)) best = i;
    });
    floors[best].spots.push(s);
  }
  return floors.filter((f) => f.spots.length);
}

function Home() {
  const query = useSearchParams();
  const id = query.get("id") ?? "";
  const demo = id === "practice";
  const router = useRouter();
  const [house, setHouse] = useState<House | null | undefined>(undefined);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const confirm = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (demo ? practiceHouse() : getHouse(id)).then((h) => setHouse(h ?? null)).catch(() => setHouse(null));
  }, [id, demo]);
  useEffect(() => {
    if (sure) confirm.current?.focus();
  }, [sure]);

  const spots = house?.spots ?? [];
  // To begin with, the longest way there is: from the first room named to the one furthest up or along.
  const start = spots.find((s) => s.id === from) ?? spots[0];
  const end = spots.find((s) => s.id === to) ?? spots[spots.length - 1];
  const plan = useMemo(
    () => (house && start && end && start !== end ? planTo(house, { x: house.x[start.node], y: house.y[start.node], z: house.z[start.node], node: start.node }, end, start.name) : null),
    [house, start, end],
  );

  if (house === undefined) return <main className="page narrow" aria-busy="true" />;
  if (house === null)
    return (
      <main className="page narrow">
        <h1>Home not found</h1>
        <p>That map isn’t on this device. Ask for its file, then open it from your places.</p>
        <Link className="button" href="/app">
          Your places
        </Link>
      </main>
    );

  const change = async (next: House, words: string) => {
    setHouse(next);
    await saveHouse(next);
    setNote(words);
  };
  const send = async () => {
    try {
      if ((await share(house)) === "saved") setNote("Saved to your downloads. Send that file to whoever needs the map.");
    } catch {
      setNote("The map couldn’t be shared from this browser.");
    }
  };
  const floors = byFloor(house);

  return (
    <main className="outing details">
      <HouseMap house={house} from={start.id} to={end.id} />
      <div className="panel">
        <Link href="/app" className="back">
          Your places
        </Link>
        {editing ? (
          <form
            className="naming"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const text = (k: string) => String(data.get(k) ?? "").trim().slice(0, 80);
              const kept = house.spots.map((s) => ({ ...s, name: text(s.id) })).filter((s) => s.name);
              if (!kept.length) return setNote("Keep at least one room.");
              void change({ ...house, name: text("name") || house.name, spots: kept }, "Names saved.");
              setEditing(false);
            }}
          >
            <label htmlFor="name">Name of this home</label>
            <input id="name" name="name" defaultValue={house.name} maxLength={60} autoFocus />
            <p>Rooms. Clear a name to remove that room.</p>
            {house.spots.map((s) => (
              <input key={s.id} name={s.id} defaultValue={s.name} maxLength={60} aria-label={`Name for ${s.name}`} />
            ))}
            <div className="actions">
              <button type="submit" className="button">
                Save names
              </button>
              <button type="button" className="button quiet" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            <h1>{house.name}</h1>
            <p>
              {query.has("new") ? "Saved. " : ""}
              {count(house.spots.length, "room")} on {count(house.floors.length, "floor")}. Pick one and Wander will guide you there from wherever you’re standing.
            </p>
            {floors.map((f) => (
              <section key={f.name} className="floor">
                {floors.length > 1 && <h2>{f.name}</h2>}
                <ul className="rooms">
                  {f.spots.map((s) => (
                    <li key={s.id}>
                      <Link href={demo ? `/app/walk?house=practice&to=${encodeURIComponent(s.name)}` : `/app/walk?house=${house.id}&to=${s.id}`}>
                        <span className="sr">Walk to </span>
                        {s.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
        {house.spots.length > 1 && !editing && (
          <>
            <h2>Look up the way</h2>
            <div className="pair">
              <label>
                <span>From</span>
                <select value={start.id} onChange={(e) => setFrom(e.target.value)}>
                  {house.spots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>To</span>
                <select value={end.id} onChange={(e) => setTo(e.target.value)}>
                  {house.spots.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {plan ? <Stops route={plan.route} home /> : <p>{start === end ? "Pick two different rooms." : "The map has no way between those two. Map the home again and walk from one to the other."}</p>}
          </>
        )}
        {!editing && (
          <div className="actions">
            <button type="button" className="button quiet" onClick={() => void send()}>
              Share map
            </button>
            {!demo && (
              <button type="button" className="button quiet" onClick={() => setEditing(true)}>
                Edit names
              </button>
            )}
            {!demo && !sure && (
              <button type="button" className="button quiet" onClick={() => setSure(true)}>
                Delete
              </button>
            )}
          </div>
        )}
        {sure && (
          <div className="confirm">
            <p>Delete the map of {house.name}? It can’t be brought back unless someone else has the file.</p>
            <div className="actions">
              <button
                type="button"
                ref={confirm}
                className="button"
                onClick={async () => {
                  await deleteHouse(house.id);
                  router.replace("/app");
                }}
              >
                Delete map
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
