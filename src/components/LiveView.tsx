"use client";
/** The measured hallway, with landmark names and the camera's own picture. Sighted helpers see this; everything in it is also spoken. */
import { useEffect, useRef, useState } from "react";
import type { Session } from "@/engine/session";
import type { Route } from "@/engine/types";

export function LiveView({ session, route, inset }: { session: Session; route: Route | null; inset: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const eye = useRef<HTMLDivElement>(null);
  const boxes = useRef<HTMLDivElement>(null);
  const signs = useRef(new Map<string, HTMLSpanElement>());
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let gone = false;
    let scene: import("@/scene/live").LiveScene | null = null;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const resize = () => scene?.resize();
    void import("@/scene/live").then(async ({ LiveScene }) => {
      if (gone) return;
      try {
        scene = new LiveScene(canvas.current!, session, route, { still, small: innerWidth < 760 });
        scene.onFrame = ({ landmarks }) => {
          for (const l of landmarks) {
            const el = signs.current.get(l.id);
            if (!el) continue;
            el.dataset.on = l.on ? "1" : "";
            if (l.on) el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`;
          }
        };
        await scene.load();
        if (gone) return scene.dispose();
        setShown(true);
        addEventListener("resize", resize);
      } catch (e) {
        // Guiding does not depend on the picture.
        console.warn("Live view unavailable", e);
      }
    });
    return () => {
      gone = true;
      removeEventListener("resize", resize);
      scene?.dispose();
    };
  }, [session, route]);

  // The camera picture itself, with whatever the model recognised outlined.
  useEffect(() => {
    let raf = 0;
    let n = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (n++ % 3) return;
      const { status } = session.snapshot;
      const host = eye.current;
      if (!host) return;
      const view = status === "running" || status === "loading" ? session.body.view() : null;
      if (!view) {
        delete host.dataset.on;
        return;
      }
      if (view.parentElement !== host) host.prepend(view);
      host.dataset.on = "1";
      const layer = boxes.current!;
      const { things, thingsAt } = session.live;
      const fresh = performance.now() - thingsAt < 1700 ? things : [];
      while (layer.children.length > fresh.length) layer.lastChild!.remove();
      fresh.forEach((t, i) => {
        const el = (layer.children[i] ?? layer.appendChild(document.createElement("span"))) as HTMLElement;
        el.textContent = t.name;
        el.style.cssText = `left:${t.x * 100}%;top:${t.y * 100}%;width:${t.w * 100}%;height:${t.h * 100}%`;
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [session]);

  return (
    <div className="live" aria-hidden="true" data-shown={shown || undefined}>
      <canvas ref={canvas} />
      {route?.landmarks.map((l) => (
        <span
          key={l.id}
          className="sign"
          data-side={l.side}
          ref={(el) => {
            if (el) signs.current.set(l.id, el);
            else signs.current.delete(l.id);
          }}
        >
          {l.name}
        </span>
      ))}
      <figure className="eye">
        <div ref={eye}>
          <div ref={boxes} className="boxes" />
        </div>
        <figcaption>{inset}</figcaption>
      </figure>
    </div>
  );
}
