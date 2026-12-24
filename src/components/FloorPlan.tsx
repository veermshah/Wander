"use client";
import { useEffect, useRef } from "react";
import type { Where } from "@/scene/explore";
import type { Ground, Point } from "@/walk/ground";

/** The floor someone is on, from above, with an arrow for them. Click anywhere to walk there. */
export function FloorPlan({ ground, level, hear, go }: { ground: Ground; level: number; hear: (draw: (w: Where) => void) => void; go: (p: Point) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fit = useRef({ k: 1, x: 0, z: 0 });
  useEffect(() => {
    const c = canvas.current!;
    const g = c.getContext("2d")!;
    const dpr = Math.min(3, devicePixelRatio || 1);
    const w = c.clientWidth;
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < ground.count; i++) {
      x0 = Math.min(x0, ground.x[i]);
      x1 = Math.max(x1, ground.x[i] + 1);
      z0 = Math.min(z0, ground.z[i]);
      z1 = Math.max(z1, ground.z[i] + 1);
    }
    const k = Math.min((w - 16) / (x1 - x0), 260 / (z1 - z0));
    const h = (z1 - z0) * k + 16;
    c.style.height = `${h}px`;
    c.width = w * dpr;
    c.height = h * dpr;
    fit.current = { k, x: x0 - (w / k - (x1 - x0)) / 2, z: z0 - 8 / k };
    const base = document.createElement("canvas");
    [base.width, base.height] = [c.width, c.height];
    const b = base.getContext("2d")!;
    b.scale(dpr, dpr);
    const f = fit.current;
    // Every other spot, so it reads as the same dots as the rest of Wander.
    const near = 2 * k < 5 ? 3 : 2;
    for (let i = 0; i < ground.count; i++) {
      if ((ground.floor[i] !== level && !ground.stairs[i]) || ground.x[i] % near || ground.z[i] % near) continue;
      b.fillStyle = ground.stairs[i] ? "#e0932f" : "#ece8df";
      b.globalAlpha = ground.stairs[i] ? 0.95 : 0.5;
      b.beginPath();
      b.arc((ground.x[i] + 0.5 - f.x) * k, (ground.z[i] + 0.5 - f.z) * k, Math.max(0.8, near * k * 0.27), 0, 7);
      b.fill();
    }
    hear((me) => {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(base, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.translate((me.x / ground.cell - f.x) * k, (me.z / ground.cell - f.z) * k);
      g.rotate(me.yaw);
      g.fillStyle = "#e0932f";
      g.strokeStyle = "#0b0907";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, -11);
      g.lineTo(7.5, 8);
      g.lineTo(0, 4);
      g.lineTo(-7.5, 8);
      g.closePath();
      g.stroke();
      g.fill();
    });
  }, [ground, level, hear]);
  return (
    <canvas
      ref={canvas}
      className="plan"
      aria-hidden="true"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const { k, x, z } = fit.current;
        const at = { x: ((e.clientX - box.left) / k + x) * ground.cell, z: ((e.clientY - box.top) / k + z) * ground.cell };
        let best = -1;
        let far = 1;
        for (let i = 0; i < ground.count; i++) {
          if (ground.floor[i] !== level || ground.stairs[i]) continue;
          const p = ground.at(i);
          const d = Math.hypot(p.x - at.x, p.z - at.z);
          if (d < far) [best, far] = [i, d];
        }
        if (best >= 0) go(ground.at(best));
      }}
    />
  );
}
