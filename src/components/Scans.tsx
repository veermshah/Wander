"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { forgetFiles, useHomes, wander, type CloudHome, type User } from "@/account/client";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });

function about(h: CloudHome): string {
  if (h.status === "uploading") return "Your iPhone is still sending this one. Keep Wander open on it.";
  if (h.status === "waiting") return "Sent. Waiting for your Mac to start building it.";
  if (h.status === "building") return `${h.note || "Building"}, ${Math.round(h.progress * 100)}%`;
  if (h.status === "failed") return `This couldn’t be built: ${h.note || "something went wrong"}`;
  return `Scanned ${day(h.createdAt)}`;
}

/** Homes scanned with the iPhone app and kept in the account. */
export function Scans({ user }: { user: User }) {
  const { homes, error, reload } = useHomes(user);
  const [open, setOpen] = useState("");
  return (
    <>
      <h2>Scanned homes</h2>
      {error && (
        <p role="status" className="note">
          {error}
        </p>
      )}
      {homes?.length === 0 && <p className="empty">Nothing here yet. Open Wander on your iPhone, sign in with {user.email}, and scan your home. It shows up here when it is ready to walk around.</p>}
      <ul className="routes scans" aria-busy={homes === null && !error}>
        {homes?.map((h) => (
          <li key={h.id}>
            {h.status === "ready" ? (
              <Link className="go" href={`/app/explore?home=${h.id}`}>
                <strong>{h.name}</strong>
                <span>{about(h)}</span>
                <span className="pass">Walk around it</span>
              </Link>
            ) : (
              <div className="go">
                <strong>{h.name}</strong>
                <span>{about(h)}</span>
                {h.status === "building" && <progress max={1} value={h.progress} aria-label={`${h.name}, how far along`} />}
              </div>
            )}
            <button type="button" className="more" aria-expanded={open === h.id} onClick={() => setOpen(open === h.id ? "" : h.id)}>
              Change<span className="sr"> {h.name}</span>
            </button>
            {open === h.id && <Change home={h} done={() => (setOpen(""), void reload())} />}
          </li>
        ))}
      </ul>
    </>
  );
}

function Change({ home, done }: { home: CloudHome; done: () => void }) {
  const [name, setName] = useState(home.name);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (sure) confirm.current?.focus();
  }, [sure]);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setNote("");
    try {
      await work();
      done();
    } catch (e) {
      setNote((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form
      className="naming change"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => wander("PATCH", `homes/${home.id}`, { name: name.trim() }));
      }}
    >
      <label htmlFor={`name-${home.id}`}>Name</label>
      <input id={`name-${home.id}`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <div className="actions">
        <button className="button" disabled={busy || !name.trim()}>
          Save name
        </button>
        {home.status === "failed" && (
          <button type="button" className="button quiet" disabled={busy} onClick={() => void act(() => wander("POST", `homes/${home.id}/retry`))}>
            Try again
          </button>
        )}
        {sure ? (
          <button ref={confirm} type="button" className="button quiet" disabled={busy} onClick={() => void act(async () => (await wander("DELETE", `homes/${home.id}`), await forgetFiles(home.id)))}>
            Yes, delete it for good
          </button>
        ) : (
          <button type="button" className="button quiet" disabled={busy} onClick={() => setSure(true)}>
            Delete this home
          </button>
        )}
      </div>
      <p role="status" className="note">
        {note}
      </p>
    </form>
  );
}
