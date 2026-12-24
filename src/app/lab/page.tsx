"use client";
/** Development bench: scores the engine against the practice building. Not linked, not served in production. */
import { notFound } from "next/navigation";
import { useEffect } from "react";

export default function Lab() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Bench />;
}

function Bench() {
  useEffect(() => {
    void Promise.all([import("three"), import("@/world/building"), import("@/world/render"), import("@/engine/trial"), import("@/engine/vision"), import("@/engine/store"), import("@/engine/space"), import("@/world/house"), import("@/engine/practice")]).then(
      ([THREE, building, render, trial, vision, store, space, house, practice]) => {
        (window as unknown as { lab: unknown }).lab = { THREE, building, ...render, ...trial, ...vision, ...store, space, house, ...practice };
      },
    );
  }, []);
  return <main>Lab</main>;
}
