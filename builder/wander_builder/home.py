"""Talking to Wander: connecting this Mac to an account, fetching scans, sending finished homes back."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from urllib.parse import urlsplit

API = os.environ.get("WANDER_API", "https://br-rough-sound-bmnh1i01-api.compute.c-18.us-east-1.aws.neon.tech")
SITE = os.environ.get("WANDER_SITE", "https://wander.veermshah.com")
SERVICE = "Wander builder" if "WANDER_API" not in os.environ else "Wander builder (test)"


class Refused(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Offline(Exception):
    pass


def keep(secret: str) -> None:
    """Into the Mac's keychain. Sent on standard input, so it never shows in the list of running programs."""
    if not secret.replace("_", "").replace("-", "").isalnum():
        raise ValueError("that key does not look right")
    line = f'add-generic-password -U -a builder -s "{SERVICE}" -w "{secret}"\n'
    subprocess.run(["/usr/bin/security", "-i"], input=line, text=True, check=True, capture_output=True)


def kept() -> str | None:
    r = subprocess.run(["/usr/bin/security", "find-generic-password", "-a", "builder", "-s", SERVICE, "-w"], text=True, capture_output=True)
    return r.stdout.strip() or None


def forget() -> None:
    subprocess.run(["/usr/bin/security", "delete-generic-password", "-a", "builder", "-s", SERVICE], capture_output=True)


def open_url(request: urllib.request.Request, seconds: float = 60):
    # Only ever the web, never file: or anything else a bad answer could contain.
    parts = urlsplit(request.full_url)
    if parts.scheme != "https" and parts.hostname != "localhost":
        raise ValueError("that is not a safe address")
    try:
        return urllib.request.urlopen(request, timeout=seconds)
    except urllib.error.HTTPError:
        raise
    except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
        raise Offline(str(e)) from e


class Wander:
    def __init__(self, secret: str | None = None, api: str = API):
        self.api, self.secret = api.rstrip("/"), secret

    def ask(self, method: str, path: str, body: dict | None = None) -> dict:
        headers = {"content-type": "application/json", "user-agent": "wander-builder"}
        if self.secret:
            headers["authorization"] = f"Bearer {self.secret}"
        data = json.dumps(body or {}).encode() if method != "GET" else None
        try:
            with open_url(urllib.request.Request(f"{self.api}/{path}", data, headers, method=method)) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            try:
                message = json.load(e).get("error", "")
            except ValueError:
                message = ""
            if e.code >= 500:
                raise Offline(message or f"error {e.code}") from e
            raise Refused(e.code, message or f"error {e.code}") from e

    def patiently(self, method: str, path: str, body: dict | None = None, tries: int = 6) -> dict:
        """For steps that must not be lost to a moment without internet."""
        for i in range(tries):
            try:
                return self.ask(method, path, body)
            except Offline:
                if i == tries - 1:
                    raise
                time.sleep(min(60, 3 * 2**i))
        raise AssertionError

    def fetch(self, url: str, to: Path, size: int) -> None:
        part = to.with_suffix(".part")
        for i in range(5):
            have = part.stat().st_size if part.exists() else 0
            if have == size:
                break
            request = urllib.request.Request(url, headers={"range": f"bytes={have}-"} if have else {})
            try:
                with open_url(request) as r, open(part, "ab" if have and r.status == 206 else "wb") as out:
                    shutil.copyfileobj(r, out, 1 << 20)
            except (Offline, OSError) as e:
                if isinstance(e, urllib.error.HTTPError) and e.code in (403, 404):
                    raise
                time.sleep(3 * 2**i)
        if not part.exists() or part.stat().st_size != size:
            raise Offline("the scan did not download completely")
        part.rename(to)

    def send(self, home: str, files: list[Path]) -> None:
        sizes = [{"name": f.name, "bytes": f.stat().st_size} for f in files]
        for upload in self.patiently("POST", f"work/{home}/files", {"files": sizes})["uploads"]:
            file = next(f for f in files if f.name == upload["name"])
            for i in range(5):
                try:
                    with open(file, "rb") as body:
                        request = urllib.request.Request(upload["url"], body, {"content-length": str(file.stat().st_size), "content-type": "application/octet-stream"}, method="PUT")
                        open_url(request, 300).close()
                    break
                except (Offline, OSError):
                    if i == 4:
                        raise
                    time.sleep(3 * 2**i)


def connect(name: str, show: Callable[[str], None]) -> str:
    """Asks for a code, shows it, and waits for someone signed in to approve it."""
    answer = Wander().ask("POST", "machines", {"name": name})
    code, secret = answer["code"], answer["secret"]
    show(f"{code[:4]}-{code[4:]}")
    me = Wander(secret)
    until = time.time() + 15 * 60
    while time.time() < until:
        time.sleep(3)
        try:
            if me.ask("GET", "machine")["connected"]:
                keep(secret)
                return secret
        except Offline:
            continue
    raise TimeoutError("nobody typed the code in time")
