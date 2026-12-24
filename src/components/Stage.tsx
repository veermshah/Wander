"use client";
/** The scene behind the story, and the wiring between scroll position and chapter. */
import { useEffect, useRef, useState } from "react";
import type { Story } from "@/scene/story";
import { along, LANDMARKS, PATH_LENGTH } from "@/world/building";

const SIGNS = [
  { s: 0, name: "Lobby", side: "right" as const },
  ...LANDMARKS,
  { s: PATH_LENGTH - 0.6, name: "Room 3B", side: "right" as const },
].map((l) => {
  const p = along(l.s);
  const out = l.side === "right" ? 1.9 : -1.9;
  return { ...l, at: [p.x + Math.cos(p.yaw) * out, 0, p.z + Math.sin(p.yaw) * out] as const };
});

/** Rooms of the practice house, in the order they were walked. */
const ROOM_NAMES = ["Front door", "Living room", "Kitchen", "Bedroom", "Bathroom", "Office"];

export function Stage({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const signs = useRef<(HTMLSpanElement | null)[]>([]);
  const rooms = useRef<(HTMLSpanElement | null)[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");

  useEffect(() => {
    let story: Story | null = null;
    let gone = false;
    const el = root.current!;
    const chapters = [...el.querySelectorAll<HTMLElement>("[data-chapter]")];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const read = () => {
      const mid = innerHeight / 2;
      const centres = chapters.map((c) => {
        const r = c.getBoundingClientRect();
        return r.top + r.height / 2 - mid;
      });
      let at = 0;
      if (centres[0] < 0) {
        at = centres.length - 1;
        for (let i = 0; i < centres.length - 1; i++)
          if (centres[i + 1] > 0) {
            at = i + -centres[i] / (centres[i + 1] - centres[i]);
            break;
          }
      }
      story?.scroll(at);
    };
    const resize = () => {
      story?.resize();
      read();
    };
    const watcher = new IntersectionObserver(([e]) => {
      if (story) story.active = e.isIntersecting && !document.hidden;
    });
    const hidden = () => {
      if (story) story.active = !document.hidden && el.getBoundingClientRect().bottom > 0;
    };

    void (async () => {
      try {
        const [{ Story }, { Vector3 }] = await Promise.all([import("@/scene/story"), import("three")]);
        if (gone) return;
        story = new Story(canvas.current!, { still, small: innerWidth < 760 });
        const spot = new Vector3();
        story.onFrame = (f) => {
          SIGNS.forEach((sign, i) => {
            const tag = signs.current[i];
            if (!tag) return;
            const on = f.chapter === 2 && f.drawn >= sign.s - 0.2;
            tag.dataset.on = on ? "1" : "";
            if (f.chapter !== 2) return;
            const { x, y } = f.project(spot.set(...sign.at));
            tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
          });
          rooms.current.forEach((tag) => {
            if (!tag) return;
            const room = f.rooms.find((r) => r.name === tag.textContent);
            tag.dataset.on = room ? "1" : "";
            if (!room) return;
            const { x, y } = f.project(spot.set(...room.at));
            tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
          });
        };
        read();
        await story.load();
        if (gone) return story.dispose();
        read();
        setState("ready");
        addEventListener("scroll", read, { passive: true });
        addEventListener("resize", resize);
        document.addEventListener("visibilitychange", hidden);
        watcher.observe(canvas.current!);
      } catch (e) {
        // No WebGL, or a blocked download: the words stand on their own over a still picture.
        console.warn("Scene unavailable", e);
        if (!gone) setState("none");
      }
    })();

    return () => {
      gone = true;
      removeEventListener("scroll", read);
      removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", hidden);
      watcher.disconnect();
      story?.dispose();
    };
  }, []);

  return (
    <div className="stage" ref={root} data-state={state}>
      <div className="track" aria-hidden="true">
        <div className="view">
        <canvas ref={canvas} />
        {SIGNS.map((s, i) => (
          <span
            key={s.name}
            className="sign"
            data-side={s.side}
            ref={(el) => {
              signs.current[i] = el;
            }}
          >
            {s.name}
          </span>
        ))}
        {ROOM_NAMES.map((name, i) => (
          <span
            key={name}
            className="sign room"
            ref={(el) => {
              rooms.current[i] = el;
            }}
          >
            {name}
          </span>
        ))}
        </div>
      </div>
      {children}
    </div>
  );
}
