"use client";
/** Development only: the landing scene on its own, driven from the console. */
import { notFound } from "next/navigation";
import { useEffect, useRef } from "react";

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Stage />;
}
function Stage() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let story: import("@/scene/story").Story | undefined;
    void import("@/scene/story").then(async ({ Story }) => {
      const t = performance.now();
      story = new Story(ref.current!, { still: location.search.includes("still"), small: innerWidth < 700 });
      const built = performance.now();
      await story.load();
      Object.assign(window, { story, times: { hall: built - t, walker: performance.now() - built } });
    });
    return () => story?.dispose();
  }, []);
  return <canvas ref={ref} style={{ position: "fixed", inset: 0, width: "100%", height: "100%" }} />;
}
