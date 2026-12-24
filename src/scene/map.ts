/** A recorded route or a whole home seen from above: the dots measured on the way, the path, and the names given to places. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Plan } from "@/engine/plan";
import type { House, Route } from "@/engine/types";
import { Trail, type Spot } from "./floor";
import { Line } from "./line";
import { AMBER, DISC, ease, EMBER, makeRenderer } from "./look";

export type MapFrame = { id: string; x: number; y: number; on: boolean }[];
type Way = { at(d: number): Spot; length: number };
type Sign = { id: string; x: number; y: number; z: number; /** when it appears, 0-1 */ t: number };
export type Model = {
  cloud: Int16Array;
  shade: Uint8Array;
  /** Where a dot goes: how far to lift it, and its height above its own floor. */
  place(y: number): { lift: number; high: number };
  signs: Sign[];
  way: Way | null;
  box: { x0: number; x1: number; z0: number; z1: number };
  /** Height of the middle of it all. */
  middle: number;
};

export function routeModel(route: Route): Model {
  const line = new Line(route);
  const sign = (id: string, s: number, side: number): Sign => {
    const p = line.at(s);
    return { id, x: p.x + Math.cos(p.yaw) * side, y: 0.4, z: p.z + Math.sin(p.yaw) * side, t: s / route.length };
  };
  return {
    cloud: route.cloud,
    shade: route.shade,
    place: (y) => ({ lift: 0, high: y }),
    signs: [sign("start", 0, 0), ...route.landmarks.map((l) => sign(l.id, l.s, l.side === "left" ? -1.2 : l.side === "right" ? 1.2 : 0)), sign("end", route.length, 0)],
    way: { at: (d) => line.at(d), length: route.length },
    box: line.box,
    middle: 0,
  };
}

/** Extra air between floors, so the one above doesn't hide the one below. */
const GAP = 2.4;

/** Lifts a height so that floors stand apart; stairs stretch to join them. */
function lifted(house: House, y: number): number {
  const f = house.floors;
  let i = 0;
  while (i < f.length - 1 && f[i + 1].y <= y) i++;
  const next = f[i + 1];
  return y + GAP * (i + (next ? Math.min(1, Math.max(0, (y - f[i].y) / Math.max(0.5, next.y - f[i].y))) : 0));
}

export function houseWay(house: House, plan: Plan): Way {
  const { path } = plan;
  return {
    length: plan.route.length,
    at(d) {
      let i = 0;
      while (i < path.length - 2 && path[i + 1].s < d) i++;
      const [a, b] = [path[i], path[i + 1]];
      const f = b.s > a.s ? Math.min(1, Math.max(0, (d - a.s) / (b.s - a.s))) : 0;
      return { x: a.x + (b.x - a.x) * f, y: lifted(house, a.y + (b.y - a.y) * f), z: a.z + (b.z - a.z) * f, yaw: Math.atan2(b.x - a.x, a.z - b.z) };
    },
  };
}

export function houseModel(house: House): Model {
  const [x, z] = [[...house.x], [...house.z]];
  const top = house.floors[house.floors.length - 1];
  return {
    cloud: house.cloud,
    shade: house.shade,
    place(y) {
      let i = 0;
      while (i < house.floors.length - 1 && house.floors[i + 1].y <= y + 0.12) i++;
      return { lift: GAP * i, high: y - house.floors[i].y };
    },
    signs: house.spots.map((s) => ({ id: s.id, x: house.x[s.node], y: lifted(house, house.y[s.node]) + 1.1, z: house.z[s.node], t: s.node / house.x.length })),
    way: null,
    box: { x0: Math.min(...x), x1: Math.max(...x), z0: Math.min(...z), z1: Math.max(...z) },
    middle: lifted(house, top.y) / 2,
  };
}

/** Everything measured on the way, as one cloud of dots that appears in the order it was walked. */
export class Dots {
  readonly points: THREE.Points;
  readonly uniforms = { uPx: { value: 900 }, uDpr: { value: 1 }, uDrawn: { value: 0 }, uFade: { value: 1 }, /** right of here (-1 to 1) the screen is kept clear for words */ uEdge: { value: 9 }, uAmber: { value: AMBER }, uEmber: { value: EMBER } };

  constructor(model: Model) {
    const n = model.shade.length;
    const position = new Float32Array(n * 3);
    const ink = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = model.cloud[i * 3 + 1] / 100;
      const { lift, high } = model.place(y);
      position.set([model.cloud[i * 3] / 100, y + lift, model.cloud[i * 3 + 2] / 100], i * 3);
      // Dots were stored in walking order, so they can appear in that order too.
      ink.set([model.shade[i] / 255, i / n, high], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("aInk", new THREE.BufferAttribute(ink, 3));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        fragmentShader: DISC,
        vertexShader: /* glsl */ `
          attribute vec3 aInk; // tone, order, height above its own floor
          uniform float uPx, uDpr, uDrawn, uFade, uEdge;
          uniform vec3 uAmber, uEmber;
          varying vec3 vColor; varying float vAlpha; varying float vPx;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            // No lid: the ceiling would hide the way.
            float lid = 1.0 - smoothstep(1.9, 2.2, aInk.z);
            vPx = clamp(0.06 * uPx / -mv.z, 1.4 * uDpr, 3.6 * uDpr);
            gl_PointSize = vPx;
            vColor = mix(uEmber, uAmber, clamp(aInk.x * 0.7 + aInk.z * 0.3, 0.0, 1.0));
            vAlpha = uFade * lid * mix(0.7, 1.0, aInk.x) * smoothstep(uDrawn + 0.03, uDrawn - 0.05, aInk.y);
            vAlpha *= smoothstep(uEdge, uEdge - 0.16, gl_Position.x / gl_Position.w);
            if (vAlpha < 0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }`,
      }),
    );
    this.points.frustumCulled = false;
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

export class MapScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600);
  private controls: OrbitControls;
  private trail = new Trail();
  private dots: Dots;
  private raf = 0;
  private last = 0;
  private time = 0;
  /** 0-1: how much of the building has appeared. */
  private drawn = 0;
  private way: Way | null;
  private walked = 0;
  private size = { w: 1, h: 1 };
  private centre = new THREE.Vector3();
  private radius = 5;
  onFrame: ((f: MapFrame) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private model: Model,
    private still: boolean,
  ) {
    this.renderer = makeRenderer(canvas);
    this.way = model.way;
    this.dots = new Dots(model);
    this.scene.add(this.dots.points, this.trail.group);

    const b = model.box;
    this.centre.set((b.x0 + b.x1) / 2, model.middle, (b.z0 + b.z1) / 2);
    this.radius = Math.max(4, Math.hypot(b.x1 - b.x0, b.z1 - b.z0, model.middle * 2) / 2 + 2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = 1.35;
    this.controls.enableDamping = true;
    this.controls.autoRotate = !still;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.target.copy(this.centre);
    this.controls.addEventListener("start", this.hold);
    this.resize();
    const up = model.middle ? 0.56 : 0.82;
    this.camera.position.set(this.centre.x + this.far * (model.middle ? 0.55 : 0.3), this.centre.y + this.far * up, this.centre.z + this.far * 0.5);
    if (still) this.drawn = 1.1;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private hold = () => {
    this.controls.autoRotate = false;
  };

  /** Draw the way to somewhere else. */
  show(way: Way | null) {
    this.way = way;
    this.walked = 0;
  }

  /** The part of the picture not covered by the words beside it. */
  private get free() {
    return this.size.h > innerHeight * 0.95 ? 0.52 : 1;
  }

  private get far() {
    const half = Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, (this.size.w * this.free) / this.size.h);
    return this.radius / half;
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.size = { w, h };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, ((1 - this.free) / 2) * w, 0, w, h);
    this.camera.updateProjectionMatrix();
    this.dots.uniforms.uDpr.value = dpr;
    this.dots.uniforms.uPx.value = (h / (2 * Math.tan((this.camera.fov * Math.PI) / 360))) * dpr;
    this.controls.minDistance = 4;
    this.controls.maxDistance = this.far * 1.6;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    this.drawn = ease(this.drawn, 1.1, 1.5, dt);
    this.dots.uniforms.uDrawn.value = this.drawn;
    // Line widths follow the size of the place, so it reads the same for ten metres or two hundred.
    const k = Math.min(3, Math.max(0.8, this.camera.position.distanceTo(this.controls.target) / 16));
    this.trail.uniforms.uTime.value = this.still ? 0 : this.time;
    const { way } = this;
    if (way) this.walked = this.still ? way.length : ease(this.walked, way.length + 1.6, 1.5, dt);
    const end = way ? Math.min(way.length, this.walked) : 0;
    if (way && end > 1) this.trail.draw((d) => way.at(d), 0, end, { gap: 0.09 * k, width: 0.045 * k, y: 0.05, arrow: 1.5 * k });
    this.trail.alpha = end > 1 ? 1 : 0;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (this.onFrame) {
      const v = new THREE.Vector3();
      this.onFrame(
        this.model.signs.map((s) => {
          v.set(s.x, s.y, s.z).project(this.camera);
          return { id: s.id, x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, on: v.z < 1 && this.drawn > s.t };
        }),
      );
    }
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.trail.dispose();
    this.dots.dispose();
    this.renderer.dispose();
  }
}
