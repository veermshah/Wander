"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Mark } from "@/components/Mark";
import { understand } from "@/engine/commands";
import { DEFAULTS, saveSettings, settings, type Settings } from "@/engine/settings";
import { listRoutes, saveRoute, unpackRoute } from "@/engine/store";
import { STRIDE, type Route } from "@/engine/types";
import { canListen, listen } from "@/engine/voice";

const never = () => () => {};

export default function Routes() {
  const router = useRouter();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [note, setNote] = useState("");
  const [hearing, setHearing] = useState(false);
  const ears = useSyncExternalStore(never, canListen, () => false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listRoutes()
      .then(setRoutes)
      .catch(() => {
        setRoutes([]);
        setNote("This browser won't let Wander store routes. Turn off private browsing, then reload.");
      });
  }, []);

  const open = async (f: File | undefined) => {
    if (!f) return;
    try {
      const route = await unpackRoute(f);
      await saveRoute(route);
      setRoutes(await listRoutes());
      setNote(`${route.name} added to your routes.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : "That file couldn't be opened.");
    }
  };
  const ask = async () => {
    setHearing(true);
    setNote("");
    try {
      const heard = await listen();
      const c = heard ? understand(heard, routes ?? []) : null;
      if (c?.kind === "go") router.push(`/app/walk?route=${c.route.id}`);
      else setNote(heard ? `I heard “${heard}”, which doesn't match any of your routes.` : "I didn't hear anything.");
    } catch (e) {
      setNote((e as Error).message);
    }
    setHearing(false);
  };

  return (
    <main className="page">
      <header>
        <Link href="/" className="wordmark">
          <Mark />
          Wander
        </Link>
      </header>
      <h1>Your routes</h1>
      <div className="do">
        {ears && !!routes?.length && (
          <button type="button" className="button" onClick={() => void ask()} aria-pressed={hearing}>
            {hearing ? "Listening…" : "Say where to"}
          </button>
        )}
        <Link className={ears && routes?.length ? "button quiet" : "button"} href="/app/record">
          Record a route
        </Link>
        <button type="button" className="button quiet" onClick={() => file.current?.click()}>
          Add a shared route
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
      <ul className="routes" aria-busy={routes === null}>
        {routes?.map((r) => (
          <Row key={r.id} href={`/app/walk?route=${r.id}`} details={`/app/route?id=${r.id}`} name={r.name} from={r.from} steps={Math.round(r.length / STRIDE)} names={r.landmarks.map((l) => l.name)} />
        ))}
        <Row href="/app/walk?practice=1" details="/app/route?id=practice" name="Practice hallway" from="your chair" steps={55} names={["No camera needed"]} />
      </ul>
      {routes?.length === 0 && <p className="empty">Nothing recorded on this device yet. Try the practice hallway first, then record a real route with someone who knows the way.</p>}
      <Preferences />
    </main>
  );
}

function Row({ href, details, name, from, steps, names }: { href: string; details: string; name: string; from: string; steps: number; names: string[] }) {
  return (
    <li>
      <Link className="go" href={href}>
        <strong>{name}</strong>
        <span>
          From {from}, about {steps} steps
        </span>
        {names.length > 0 && <span className="pass">{names.join(", ")}</span>}
      </Link>
      <Link className="more" href={details}>
        Details<span className="sr"> for {name}</span>
      </Link>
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
