"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useUser } from "@/account/client";
import { Mark } from "@/components/Mark";
import { Scans } from "@/components/Scans";
import { understand } from "@/engine/commands";
import { DEFAULTS, saveSettings, settings, type Settings } from "@/engine/settings";
import { listHouses, listRoutes, saveHouse, saveRoute, unpack } from "@/engine/store";
import { STRIDE, type House, type Route } from "@/engine/types";
import { canListen, listen } from "@/engine/voice";

const never = () => () => {};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export default function Places() {
  const router = useRouter();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [houses, setHouses] = useState<House[] | null>(null);
  const [note, setNote] = useState("");
  const [hearing, setHearing] = useState(false);
  const ears = useSyncExternalStore(never, canListen, () => false);
  const file = useRef<HTMLInputElement>(null);
  const { user } = useUser();

  useEffect(() => {
    Promise.all([listRoutes(), listHouses()])
      .then(([r, h]) => {
        setRoutes(r);
        setHouses(h);
      })
      .catch(() => {
        setRoutes([]);
        setHouses([]);
        setNote("This browser won’t let Wander store anything. Turn off private browsing, then reload.");
      });
  }, []);

  const open = async (f: File | undefined) => {
    if (!f) return;
    try {
      const it = await unpack(f);
      if ("kind" in it) {
        await saveHouse(it);
        setHouses(await listHouses());
      } else {
        await saveRoute(it);
        setRoutes(await listRoutes());
      }
      setNote(`${it.name} added to your places.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That file couldn't be opened.");
    }
  };
  const ask = async () => {
    setHearing(true);
    setNote("");
    try {
      const heard = await listen();
      const places = [
        ...(routes ?? []).map((r) => ({ name: r.name, href: `/app/walk?route=${r.id}` })),
        ...(houses ?? []).flatMap((h) => h.spots.map((s) => ({ name: s.name, href: `/app/walk?house=${h.id}&to=${s.id}` }))),
      ];
      const c = heard ? understand(heard, places) : null;
      if (c?.kind === "go") router.push(c.place.href);
      else setNote(heard ? `I heard “${heard}”, which doesn’t match any of your places.` : "I didn’t hear anything.");
    } catch (e) {
      setNote((e as Error).message);
    }
    setHearing(false);
  };

  const some = !!routes?.length || !!houses?.length;
  return (
    <main className="page">
      <header>
        <Link href="/" className="wordmark">
          <Mark />
          Wander
        </Link>
        {user !== undefined && <Link href={user ? "/app/account" : "/app/account?next=/app"}>{user ? "Account" : "Sign in"}</Link>}
      </header>
      <h1>Your places</h1>
      <div className="do">
        {ears && some && (
          <button type="button" className="button" onClick={() => void ask()} aria-pressed={hearing}>
            {hearing ? "Listening…" : "Say where to"}
          </button>
        )}
        <Link className={ears && some ? "button quiet" : "button"} href="/app/map">
          Map a home
        </Link>
        <Link className="button quiet" href="/app/record">
          Record a route
        </Link>
        <button type="button" className="button quiet" onClick={() => file.current?.click()}>
          Add a shared file
        </button>
        <Link className="button quiet" href="/app/look">
          Look ahead
        </Link>
        <input
          ref={file}
          type="file"
          hidden
          accept=".wander,application/octet-stream"
          onChange={(e) => {
            void open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <p role="status" className="note">
        {note}
      </p>
      {user && <Scans user={user} />}
      <h2>{user ? "Homes on this device" : "Homes"}</h2>
      <ul className="routes" aria-busy={houses === null}>
        {houses?.map((h) => (
          <Row key={h.id} href={`/app/home?id=${h.id}`} name={h.name} about={`${plural(h.spots.length, "room")} on ${plural(h.floors.length, "floor")}`} names={h.spots.map((s) => s.name)} />
        ))}
        <Row href="/app/home?id=practice" name="Practice house" about="6 rooms on 2 floors" names={["No camera needed"]} />
      </ul>
      <h2>Routes</h2>
      <ul className="routes" aria-busy={routes === null}>
        {routes?.map((r) => (
          <Row
            key={r.id}
            href={`/app/walk?route=${r.id}`}
            details={`/app/route?id=${r.id}`}
            name={r.name}
            about={`From ${r.from}, about ${Math.round(r.length / STRIDE)} steps`}
            names={r.landmarks.map((l) => l.name)}
          />
        ))}
        <Row href="/app/walk?practice=1" details="/app/route?id=practice" name="Practice hallway" about="From your chair, about 55 steps" names={["No camera needed"]} />
      </ul>
      {routes !== null && houses !== null && !some && <p className="empty">Map a home to be guided between any of its rooms. Record a route for one walk in a bigger building, such as the lobby to your desk.</p>}
      <Preferences />
    </main>
  );
}

function Row({ href, details, name, about, names }: { href: string; details?: string; name: string; about: string; names: string[] }) {
  return (
    <li>
      <Link className="go" href={href}>
        <strong>{name}</strong>
        <span>{about}</span>
        {names.length > 0 && <span className="pass">{names.join(", ")}</span>}
      </Link>
      {details && (
        <Link className="more" href={details}>
          Details<span className="sr"> for {name}</span>
        </Link>
      )}
    </li>
  );
}

const FEET = Array.from({ length: 31 }, (_, i) => 52 + i);

function Preferences() {
  const s = useSyncExternalStore(settings.subscribe, settings.get, () => DEFAULTS);
  const id = useId();
  const change = (part: Partial<Settings>) => saveSettings({ ...s, ...part });
  return (
    <details className="prefs">
      <summary>Settings</summary>
      <div>
        <label htmlFor={`${id}h`}>Your height</label>
        <select id={`${id}h`} value={Math.round(s.height / 2.54)} onChange={(e) => change({ height: Number(e.target.value) * 2.54 })}>
          {FEET.map((n) => (
            <option key={n} value={n}>
              {Math.floor(n / 12)} ft {n % 12} in ({Math.round(n * 2.54)} cm)
            </option>
          ))}
        </select>
        <p>Wander uses this to judge distance from the floor, assuming the phone is at chest height.</p>
      </div>
      <div>
        <label htmlFor={`${id}v`}>Speech</label>
        <select id={`${id}v`} value={s.voice} onChange={(e) => change({ voice: e.target.value as Settings["voice"] })}>
          <option value="speak">Wander speaks</option>
          <option value="screenreader">My screen reader speaks</option>
          <option value="silent">Text only</option>
        </select>
        <p>If you use VoiceOver or TalkBack, let it speak so you don’t hear two voices.</p>
      </div>
      <div>
        <label htmlFor={`${id}r`}>Speaking speed</label>
        <select id={`${id}r`} value={s.rate} onChange={(e) => change({ rate: Number(e.target.value) })}>
          {[
            [0.85, "Slow"],
            [1.1, "Normal"],
            [1.5, "Fast"],
            [2, "Very fast"],
          ].map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <label className="check">
        <input type="checkbox" checked={s.ticks} onChange={(e) => change({ ticks: e.target.checked })} />
        Tick faster as something gets closer
      </label>
    </details>
  );
}
