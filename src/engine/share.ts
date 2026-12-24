import { packRoute } from "./store";
import type { Route } from "./types";

/** Opens the phone's share sheet with the route as a file, or downloads it where there is none. */
export async function shareRoute(route: Route): Promise<"shared" | "saved" | "cancelled"> {
  const blob = await packRoute(route);
  const name = `${route.name.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || "route"}.wander`;
  const file = new File([blob], name, { type: "application/octet-stream" });
  if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ files: [file], title: `Wander route to ${route.name}` });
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
