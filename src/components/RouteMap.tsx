"use client";
import { useEffect, useRef } from "react";
import { planTo } from "@/engine/plan";
import type { House, Route } from "@/engine/types";

type Scene = import("@/scene/map").MapScene;
type Kit = typeof import("@/scene/map");

/** A place from above. Drag to turn it. The same facts are listed as text beside it. */
function Plot({ id, names, build, ready }: { id: string; names: { id: string; name: string }[]; build: (kit: Kit) => import("@/scene/map").Model; ready?: (scene: Scene, kit: Kit) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const signs = useRef(new Map<string, HTMLSpanElement>());
  const live = useRef<{ scene: Scene; kit: Kit } | null>(null);
  // Renaming or removing a name should not rebuild the scene.
  const latest = useRef({ build, ready });
  useEffect(() => {
    latest.current = { build, ready };
    if (live.current) ready?.(live.current.scene, live.current.kit);
  }, [build, ready]);
  useEffect(() => {
    let gone = false;
    let scene: Scene | null = null;
    const resize = () => scene?.resize();
    void import("@/scene/map").then((kit) => {
      if (gone) return;
      try {
        scene = new kit.MapScene(canvas.current!, latest.current.build(kit), matchMedia("(prefers-reduced-motion: reduce)").matches);
        scene.onFrame = (list) => {
          for (const l of list) {
            const el = signs.current.get(l.id);
            if (!el) continue;
            el.dataset.on = l.on ? "1" : "";
            el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`;
          }
        };
        live.current = { scene, kit };
        latest.current.ready?.(scene, kit);
        addEventListener("resize", resize);
      } catch (e) {
        console.warn("Map unavailable", e);
      }
    });
    return () => {
      gone = true;
      live.current = null;
      removeEventListener("resize", resize);
      scene?.dispose();
    };
  }, [id]);
  return (
    <div className="live map" aria-hidden="true" data-shown>
      <canvas ref={canvas} />
      {names.map((l) => (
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

export function RouteMap({ route }: { route: Route }) {
  return <Plot id={route.id} names={[{ id: "start", name: `Start: ${route.from}` }, ...route.landmarks, { id: "end", name: route.name }]} build={(kit) => kit.routeModel(route)} />;
}

/** Every floor of a home, with the way to one room drawn through it. */
export function HouseMap({ house, from, to }: { house: House; from: string; to: string | null }) {
  const show = (scene: Scene, kit: Kit) => {
    const [a, b] = [house.spots.find((s) => s.id === from), house.spots.find((s) => s.id === to)];
    const plan = a && b && a !== b ? planTo(house, { x: house.x[a.node], y: house.y[a.node], z: house.z[a.node], node: a.node }, b) : null;
    const key = `${from}>${to}`;
    if ((scene as { shown?: string }).shown === key) return;
    (scene as { shown?: string }).shown = key;
    scene.show(plan ? kit.houseWay(house, plan) : null);
  };
  return <Plot id={house.id} names={house.spots} build={(kit) => kit.houseModel(house)} ready={show} />;
}
