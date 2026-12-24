"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { account, forgetFiles, useUser, wander, type Machine, type User } from "@/account/client";
import { Mark } from "@/components/Mark";

export default function Page() {
  return (
    <Suspense>
      <Account />
    </Suspense>
  );
}

/** Only ever a page of this site, whatever the address says. */
const inside = (to: string | null) => (to && /^\/app(\/|\?|$)/.test(to) ? to : "/app");

function Account() {
  const query = useSearchParams();
  const { user, refresh } = useUser();
  const token = query.get("token");
  return (
    <main className="page">
      <header>
        <Link href="/" className="wordmark">
          <Mark />
          Wander
        </Link>
      </header>
      {token || query.get("error") ? <Reset token={token} /> : user ? <Yours user={user} refresh={refresh} /> : user === null && <SignIn next={inside(query.get("next"))} refresh={refresh} />}
    </main>
  );
}

type Way = "sign-in" | "sign-up" | "forgot";
const SAY: Record<Way, { title: string; button: string; busy: string }> = {
  "sign-in": { title: "Sign in", button: "Sign in", busy: "Signing in…" },
  "sign-up": { title: "Create your account", button: "Create account", busy: "Creating your account…" },
  forgot: { title: "Forgot your password?", button: "Email me a link", busy: "Sending…" },
};

function SignIn({ next, refresh }: { next: string; refresh: () => Promise<void> }) {
  const router = useRouter();
  const [way, setWay] = useState<Way>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const go = async () => {
    setBusy(true);
    setNote("");
    try {
      await account(way, way === "forgot" ? { email } : { email, password });
      if (way === "forgot") setNote("If there is an account with that email, a link is on its way. It works for one hour.");
      else {
        await refresh();
        if (next !== "/app/account") router.push(next);
      }
    } catch (e) {
      setNote((e as Error).message);
    }
    setBusy(false);
  };
  const other = (to: Way, text: string) => (
    <button
      type="button"
      className="plain"
      onClick={() => {
        setWay(to);
        setNote("");
      }}
    >
      {text}
    </button>
  );
  return (
    <>
      <h1>{SAY[way].title}</h1>
      <div className="account">
        <form
          className="naming"
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          {way !== "forgot" && (
            <>
              <label htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete={way === "sign-up" ? "new-password" : "current-password"} required minLength={way === "sign-up" ? 8 : undefined} aria-describedby={way === "sign-up" ? "rule" : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
              {way === "sign-up" && <p id="rule">At least 8 characters.</p>}
            </>
          )}
          <button className="button" disabled={busy}>
            {busy ? SAY[way].busy : SAY[way].button}
          </button>
          <p role="alert" className="note">
            {note}
          </p>
          <div className="others">
            {way !== "sign-in" && other("sign-in", "Sign in instead")}
            {way !== "sign-up" && other("sign-up", "Create an account")}
            {way === "sign-in" && other("forgot", "Forgot your password?")}
          </div>
        </form>
        <p>
          Sign in with the same account on your iPhone and your laptop. Scan your home with the phone, then walk around it here. Only you can open your scans. Being guided on this phone, and the practice house, work without an account.
        </p>
      </div>
    </>
  );
}

function Reset({ token }: { token: string | null }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [note, setNote] = useState(token ? "" : "That link has been used or is too old. Ask for a new one.");
  const [done, setDone] = useState(false);
  if (done || !token)
    return (
      <>
        <h1>{done ? "Your password is changed" : "This link no longer works"}</h1>
        <p role="status">{done ? "Sign in with the new one." : note}</p>
        <p className="do after">
          <Link className="button" href="/app/account">
            Sign in
          </Link>
        </p>
      </>
    );
  return (
    <>
      <h1>Choose a new password</h1>
      <form
        className="naming account-one"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await account("reset", { token, password });
            setDone(true);
            // The link's secret should not stay in the address bar or the history.
            router.replace("/app/account?token=used");
          } catch (x) {
            setNote((x as Error).message);
          }
        }}
      >
        <label htmlFor="new">New password</label>
        <input id="new" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        <p>At least 8 characters.</p>
        <button className="button">Change password</button>
        <p role="alert" className="note">
          {note}
        </p>
      </form>
    </>
  );
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }) : "not yet");

function Yours({ user, refresh }: { user: User; refresh: () => Promise<void> }) {
  const router = useRouter();
  const [macs, setMacs] = useState<Machine[] | null>(null);
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setMacs((await wander<{ machines: Machine[] }>("GET", "machines")).machines);
    } catch (e) {
      setNote((e as Error).message);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer comes from the network
    void load();
  }, [load]);
  const tidy = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (
    <>
      <h1>Your account</h1>
      <p>Signed in as {user.email}.</p>
      <p className="do after">
        <Link className="button" href="/app">
          Your places
        </Link>
        <button
          type="button"
          className="button quiet"
          onClick={async () => {
            try {
              await account("sign-out");
              await forgetFiles();
              await refresh();
              router.replace("/app/account");
            } catch (e) {
              setNote((e as Error).message);
            }
          }}
        >
          Sign out
        </button>
      </p>
      <h2>Macs that build your homes</h2>
      <p className="wide">Turning a scan into a place you can walk around takes a powerful computer for 10 to 20 minutes, so your own Mac does it. It picks up new scans by itself whenever it is awake.</p>
      {macs && macs.length > 0 && (
        <ul className="routes macs">
          {macs.map((m) => (
            <li key={m.id}>
              <div className="go">
                <strong>{m.name}</strong>
                <span>Last looked for scans: {when(m.seenAt)}</span>
              </div>
              <button
                type="button"
                className="more"
                onClick={async () => {
                  try {
                    await wander("DELETE", `machines/${m.id}`);
                    setNote(`${m.name} can no longer open your scans.`);
                    await load();
                  } catch (e) {
                    setNote((e as Error).message);
                  }
                }}
              >
                Disconnect<span className="sr"> {m.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="naming account-one"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setNote("");
          try {
            const { machine } = await wander<{ machine: { name: string } }>("POST", "machines/approve", { code: tidy });
            setCode("");
            setNote(`${machine.name} is connected.`);
            await load();
          } catch (x) {
            setNote((x as Error).message);
          }
          setBusy(false);
        }}
      >
        <label htmlFor="code">Code shown on your Mac</label>
        <input id="code" className="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9} placeholder="ABCD-EFGH" aria-describedby="care" value={code} onChange={(e) => setCode(e.target.value)} />
        <p id="care">Only type a code you can see on your own Mac right now. The computer it belongs to will be able to open your scans.</p>
        <button className="button" disabled={busy || tidy.length !== 8}>
          Connect this Mac
        </button>
        <p role="status" className="note">
          {note}
        </p>
      </form>
    </>
  );
}
