"""The builder's commands.

    connect        link this Mac to your Wander account
    watch          wait for new scans and build them (what runs in the background)
    once           build whatever is waiting, then stop
    start, stop    turn the background builder on or off, now and at every login
    status         is it on, and connected?
    build A B      build a scan folder A into a folder B, without any account
"""

from __future__ import annotations

import os
import plistlib
import shutil
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from .home import SITE, Offline, Refused, Wander, connect, kept, open_url

ROOT = Path(__file__).parent.parent
WORK = Path(os.environ.get("WANDER_WORK", ROOT / ".work" / "jobs"))
LABEL = "com.veermshah.wander.builder"
AGENT = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
LOG = Path.home() / "Library" / "Logs" / "Wander builder.log"


def note(text: str) -> None:
    print(time.strftime("%H:%M:%S"), text, flush=True)


def tell(text: str) -> None:
    """A Mac notification. The words are passed as arguments, never as part of a script."""
    script = "on run argv\ndisplay notification (item 1 of argv) with title \"Wander\"\nend run"
    subprocess.run(["/usr/bin/osascript", "-e", script, text], capture_output=True)


@contextmanager
def awake() -> Iterator[None]:
    """Keeps the Mac from going to sleep by itself, also on battery. Closing the lid still puts it to sleep."""
    # Tied to this process, so it ends with it even if the builder is killed.
    held = subprocess.Popen(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())])
    try:
        yield
    finally:
        held.terminate()
        held.wait()


def one(me: Wander, home: dict) -> None:
    from .build import FULL, QUICK, build
    from .scan import unpack

    key, name = home["id"], home["name"]
    folder = WORK / key
    shutil.rmtree(folder, ignore_errors=True)
    scan = folder / "scan"
    scan.mkdir(parents=True)
    note(f"building {key}")
    tell(f"Building {name}. This takes about 10 to 20 minutes.")
    try:
        parts = []
        total = sum(f["bytes"] for f in home["files"])
        if shutil.disk_usage(folder).free < 3 * total + 5_000_000_000:
            raise ValueError("this Mac does not have enough free space to build it")
        for f in home["files"]:
            to = scan / f["name"] if f["name"] == "scan.json" else folder / Path(f["name"]).name
            me.fetch(f["url"], to, f["bytes"])
            if to.suffix == ".tar":
                parts.append(to)
        unpack(parts, scan)
        for p in parts:
            p.unlink()

        last = [0.0, ""]
        sent = False

        def said(text: str, progress: float) -> None:
            if sent:
                return
            if text != last[1]:
                note(f"{progress:4.0%} {text}")
            if text != last[1] and not text.startswith("lined up") or time.time() - last[0] > 15:
                last[:] = [time.time(), text]
                try:
                    me.ask("PATCH", f"work/{key}", {"progress": round(progress, 3), "note": text})
                except Offline:
                    pass

        def ready(files: list[Path]) -> None:
            nonlocal sent
            whole = any(f.suffix == ".spz" for f in files)
            me.send(key, files)
            me.patiently("POST", f"work/{key}/stored", {"done": whole})
            sent = whole

        info = build(scan, folder / "home", QUICK if os.environ.get("WANDER_QUICK") else FULL, said, ready)
        note(f"finished {key} in {info['minutes']} minutes")
        tell(f"{name} is ready. Sign in on your laptop to walk around it.")
    except Refused as e:
        # The home was deleted, or this Mac disconnected, while it was being built.
        note(f"stopped: {e}")
    except (Offline, KeyboardInterrupt):
        raise
    except Exception as e:
        traceback.print_exc()
        words = str(e) if isinstance(e, ValueError) else "something went wrong on the Mac while building it"
        me.patiently("POST", f"work/{key}/failed", {"note": words[:200]})
        tell(f"{name} could not be built: {words}")
    finally:
        # These are pictures of the inside of someone's home. They do not stay on this Mac.
        shutil.rmtree(folder, ignore_errors=True)


def changed(bell: str, last: str | None) -> tuple[bool, str | None]:
    """Whether a new scan has been sent, asked of the file store so the database can sleep."""
    try:
        with open_url(urllib.request.Request(bell), 20) as r:
            tag = r.headers.get("etag")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return last is not None, None
        return True, last
    return tag != last, tag


def watch(forever: bool = True) -> None:
    secret = kept()
    if not secret:
        raise SystemExit("This Mac is not connected yet. Run the connect command first.")
    me = Wander(secret)
    bell, last, asked = "", None, 0.0
    while True:
        try:
            ring = not bell
            if bell:
                ring, last = changed(bell, last)
            if ring or time.time() - asked > 6 * 3600:
                answer = me.ask("POST", "work/next")
                bell, asked = answer["bell"], time.time()
                if answer["home"]:
                    with awake():
                        one(me, answer["home"])
                    bell = ""
                    continue
                if not forever:
                    return
                if last is None:
                    last = changed(bell, None)[1]
        except Refused as e:
            raise SystemExit(f"{e} Run the connect command again.") from e
        except Offline as e:
            note(f"no connection: {e}")
            if not forever:
                raise SystemExit("Could not reach Wander.") from e
        time.sleep(20)


def start() -> None:
    if not kept():
        raise SystemExit("Connect this Mac first.")
    AGENT.parent.mkdir(exist_ok=True)
    LOG.parent.mkdir(exist_ok=True)
    AGENT.write_bytes(
        plistlib.dumps(
            {
                "Label": LABEL,
                "ProgramArguments": [str(ROOT / ".venv" / "bin" / "python"), "-m", "wander_builder", "watch"],
                "WorkingDirectory": str(ROOT),
                "RunAtLoad": True,
                "KeepAlive": {"SuccessfulExit": False},
                "ThrottleInterval": 60,
                "ProcessType": "Standard",
                "StandardOutPath": str(LOG),
                "StandardErrorPath": str(LOG),
                "EnvironmentVariables": {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "PYTHONUNBUFFERED": "1", "HF_HUB_OFFLINE": "1"},
            }
        )
    )
    domain = f"gui/{os.getuid()}"
    subprocess.run(["/bin/launchctl", "bootout", f"{domain}/{LABEL}"], capture_output=True)
    subprocess.run(["/bin/launchctl", "bootstrap", domain, str(AGENT)], check=True)
    print("The builder is on. New scans will be built by themselves, also after a restart.")


def stop() -> None:
    subprocess.run(["/bin/launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)
    AGENT.unlink(missing_ok=True)
    print("The builder is off.")


def status() -> None:
    secret = kept()
    on = subprocess.run(["/bin/launchctl", "print", f"gui/{os.getuid()}/{LABEL}"], capture_output=True).returncode == 0
    print("Background builder:", "on" if on else "off")
    if not secret:
        return print("Account: not connected")
    try:
        print("Account: connected" if Wander(secret).ask("GET", "machine")["connected"] else "Account: waiting for the code to be typed")
    except (Refused, Offline) as e:
        print("Account:", e)


def main() -> None:
    args = sys.argv[1:]
    match args:
        case ["connect"]:
            name = subprocess.run(["/usr/sbin/scutil", "--get", "ComputerName"], capture_output=True, text=True).stdout.strip() or "Mac"
            connect(name, lambda code: print(f"\n  1. Open {SITE}/app/account and sign in\n  2. Under Macs, type this code:  {code}\n\nWaiting for you to do that…", flush=True))
            print("Connected.")
        case ["watch"]:
            watch()
        case ["once"]:
            watch(False)
        case ["start"]:
            start()
        case ["stop"]:
            stop()
        case ["status"]:
            status()
        case ["build", scan, home]:
            from .build import build

            with awake():
                build(Path(scan), Path(home))
        case _:
            print(__doc__)


if __name__ == "__main__":
    main()
