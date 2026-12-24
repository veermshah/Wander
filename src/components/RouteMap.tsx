"use client";
import { useEffect, useRef } from "react";
import type { Route } from "@/engine/types";

/** The recorded route from above. Drag to turn it. The same facts are listed as text beside it. */
export function RouteMap({ route }: { route: Route }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const signs = useRef(new Map<string, HTMLSpanElement>());
  // Renaming or removing a landmark should not rebuild the scene.
  const key = route.id;
  const latest = useRef(route);
  useEffect(() => {
    latest.current = route;
  }, [route]);
  useEffect(() => {
    let gone = false;
    let scene: import("@/scene/map").MapScene | null = null;
    const resize = () => scene?.resize();
    void import("@/scene/map").then(({ MapScene }) => {
      if (gone) return;
      try {
        scene = new MapScene(canvas.current!, latest.current, matchMedia("(prefers-reduced-motion: reduce)").matches);
        scene.onFrame = (list) => {
          for (const l of list) {
            const el = signs.current.get(l.id);
            if (!el) continue;
            el.dataset.on = l.on ? "1" : "";
            el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`;
          }
        };
        addEventListener("resize", resize);
      } catch (e) {
        console.warn("Map unavailable", e);
      }
    });
    return () => {
      gone = true;
      removeEventListener("resize", resize);
      scene?.dispose();
    };
  }, [key]);
  const all = [{ id: "start", name: `Start: ${route.from}` }, ...route.landmarks, { id: "end", name: route.name }];
  return (
    <div className="live map" aria-hidden="true" data-shown>
      <canvas ref={canvas} />
      {all.map((l) => (
        <span
          key={l.id}
          className="sign"
          ref={(el) => {
            if (el) signs.current.set(l.id, el);
            else signs.current.delete(l.id);
          }}
        >
          {l.name}
        </span>
      ))}
    </div>
  );
}
