import { pack } from "./store";
import type { House, Route } from "./types";

/** Opens the phone's share sheet with a route or home as a file, or downloads it where there is none. */
export async function share(it: Route | House): Promise<"shared" | "saved" | "cancelled"> {
  const blob = await pack(it);
  const name = `${it.name.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || "wander"}.wander`;
  const file = new File([blob], name, { type: "application/octet-stream" });
  if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ files: [file], title: "kind" in it ? `Wander map of ${it.name}` : `Wander route to ${it.name}` });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // Some browsers say they can share a file, then refuse its type. Download it instead.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
