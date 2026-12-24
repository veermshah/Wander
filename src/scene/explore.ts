/** Walking around inside a scanned home: a Gaussian splat to look at, and the builder's floor plan to stand on. */
import * as THREE from "three";
import { dyno, SparkRenderer, SplatFileType, SplatMesh } from "@sparkjsdev/spark";
import { Ground, Solid, type Point } from "@/walk/ground";
import { ease } from "./look";

export type HomeInfo = {
  version: number;
  name: string;
  floors: { level: number; y: number }[];
  stairs: { bottom: number[]; top: number[]; steps: number }[];
  rooms: { name: string; at: number[]; level: number; area: number }[];
  things: { name: string; at: number[]; size: number[]; stand: number[]; level: number; room: number; score: number; seen: number }[];
  spots: { name: string; at: number[]; level: number }[];
  start: { at: number[]; yaw: number };
  eye: number;
};
export type Where = { x: number; y: number; z: number; /** Radians, clockwise from north on the plan. */ yaw: number; room: number; level: number; stairs: boolean; speed: number };
export type Sign = { id: number; x: number; y: number; on: boolean };

const WALK = 1.7;
const RUN = 3.6;
const KEYS: Record<string, string> = { KeyW: "ahead", ArrowUp: "ahead", KeyS: "back", ArrowDown: "back", KeyA: "left", KeyD: "right", ArrowLeft: "turnleft", ArrowRight: "turnright", KeyQ: "turnleft", KeyE: "turnright", ShiftLeft: "run", ShiftRight: "run" };
export const keyFor = (code: string): string | undefined => KEYS[code];

const { Gsplat, dynoBlock, dynoFloat, dynoVec3, Dyno, unindentLines } = dyno;

export class Explorer {
  onFrame: ((w: Where, signs: Sign[]) => void) | null = null;
  readonly held = new Set<string>();
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(72, 1, 0.05, 80);
  private splat: SplatMesh | null = null;
  private body: Point;
  private eye: number;
  private height: number;
  private yaw: number;
  private pitch = 0;
  private vx = 0;
  private vz = 0;
  private trip: { path: Point[]; at: number; look: number | null } | null = null;
  private last = 0;
  private lookedAt = 0;
  private seen: boolean[];
  private reveal = { edge: dynoFloat(0), from: dynoVec3(new THREE.Vector3()), on: false, r: 0 };
  private v = new THREE.Vector3();

  constructor(
    private canvas: HTMLCanvasElement,
    readonly info: HomeInfo,
    readonly ground: Ground,
    private solid: Solid,
    private still: boolean,
  ) {
    // Splats are soft already, so smoothing edges would only cost time.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setClearColor(new THREE.Color("#0b0907"), 1);
    this.scene.add(new SparkRenderer({ renderer: this.renderer, maxStdDev: Math.sqrt(7), minAlpha: 1.5 / 255 }));
    this.camera.rotation.order = "YXZ";
    const s = info.start.at;
    this.body = ground.at(ground.nearest({ x: s[0], y: s[1], z: s[2] }));
    this.height = this.body.y;
    this.yaw = info.start.yaw;
    this.eye = Math.min(1.65, Math.max(1.35, info.eye || 1.5));
    this.seen = info.things.map(() => false);
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
  }

  async show(data: ArrayBuffer): Promise<void> {
    const splat = new SplatMesh({ fileBytes: new Uint8Array(data), fileType: SplatFileType.SPZ });
    await splat.initialized;
    this.splat?.dispose();
    this.splat = splat;
    if (!this.still) this.unveil(splat);
    this.scene.add(splat);
  }

  /** The home comes into view the way the phone saw it: outwards from where the scan began, as points that open up. */
  private unveil(splat: SplatMesh): void {
    const { edge, from } = this.reveal;
    from.value = new THREE.Vector3(this.body.x, this.body.y + this.eye * 0.6, this.body.z);
    edge.value = 0;
    this.reveal.on = true;
    this.reveal.r = 0;
    splat.objectModifier = dynoBlock({ gsplat: Gsplat }, { gsplat: Gsplat }, ({ gsplat }) => {
      const d = new Dyno({
        inTypes: { gsplat: Gsplat, edge: "float", from: "vec3" },
        outTypes: { gsplat: Gsplat },
        statements: ({ inputs, outputs }) =>
          unindentLines(`
          ${outputs.gsplat} = ${inputs.gsplat};
          float far = distance(${inputs.gsplat}.center, ${inputs.from});
          float open = smoothstep(0.0, 2.6, ${inputs.edge} - far);
          float seed = fract(sin(dot(${inputs.gsplat}.center.xz + ${inputs.gsplat}.center.y, vec2(127.1, 311.7))) * 43758.5);
          float dot_ = step(0.82, seed) * smoothstep(0.0, 0.5, ${inputs.edge} + 1.4 - far) * (1.0 - open);
          ${outputs.gsplat}.scales = mix(vec3(0.0045), ${inputs.gsplat}.scales, open * open);
          ${outputs.gsplat}.rgba.rgb = mix(vec3(0.88, 0.58, 0.18), ${inputs.gsplat}.rgba.rgb, smoothstep(0.15, 0.8, open));
          ${outputs.gsplat}.rgba.a = max(${inputs.gsplat}.rgba.a * open, dot_);
        `),
      });
      return { gsplat: d.apply({ gsplat: gsplat!, edge, from }).gsplat };
    });
    splat.updateGenerator();
  }

  look(dx: number, dy: number): void {
    this.yaw += dx;
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch - dy));
    if (this.trip) this.trip.look = null;
  }

  /** Walks there by itself. Pressing any walking key takes over. */
  go(to: Point, face: number | null = null): boolean {
    const from = this.ground.under(this.body, 0.6);
    const end = this.ground.nearest(to);
    const path = from < 0 || end < 0 ? [] : this.ground.path(from, end);
    if (path.length < 2 || this.still) {
      if (end < 0) return false;
      this.body = this.ground.at(end);
      this.height = this.body.y;
      if (face !== null) this.yaw = face;
      this.trip = null;
      return true;
    }
    this.trip = { path, at: 0, look: face };
    return true;
  }
  visit(thing: number): boolean {
    const t = this.info.things[thing];
    const [x, y, z] = t.stand;
    return this.go({ x, y, z }, Math.atan2(t.at[0] - x, -(t.at[2] - z)));
  }

  resize = (): void => {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keeps a comfortable width of view on tall screens too.
    this.camera.fov = w > h ? 68 : 80;
    this.camera.updateProjectionMatrix();
  };

  private walk(dt: number): void {
    const on = (k: string) => (this.held.has(k) ? 1 : 0);
    const ahead = on("ahead") - on("back");
    const side = on("right") - on("left");
    this.yaw += (on("turnright") - on("turnleft")) * 1.9 * dt;
    if (ahead || side) this.trip = null;
    if (this.trip) {
      this.ride(dt);
      return;
    }
    const pace = (on("run") ? RUN : WALK) / (Math.hypot(ahead, side) || 1);
    const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    this.vx = ease(this.vx, (s * ahead + c * side) * pace, 11, dt);
    this.vz = ease(this.vz, (-c * ahead + s * side) * pace, 11, dt);
    if (Math.hypot(this.vx, this.vz) < 0.02) return;
    const to = this.ground.move(this.body, this.vx * dt, this.vz * dt);
    const real = Math.hypot(to.x - this.body.x, to.z - this.body.z) / dt;
    const want = Math.hypot(this.vx, this.vz);
    // Stopping at a wall should stop, not store up speed.
    if (real < want * 0.5) [this.vx, this.vz] = [this.vx * 0.5, this.vz * 0.5];
    this.body = to;
  }
  private ride(dt: number): void {
    const t = this.trip!;
    let left = 2.4 * dt;
    while (left > 0 && t.at < t.path.length - 1) {
      const n = t.path[t.at + 1];
      const d = Math.hypot(n.x - this.body.x, n.z - this.body.z);
      if (d <= left) {
        this.body = { ...n };
        t.at++;
        left -= d;
      } else {
        this.body = { x: this.body.x + ((n.x - this.body.x) * left) / d, y: n.y, z: this.body.z + ((n.z - this.body.z) * left) / d };
        left = 0;
      }
    }
    const far = t.path[Math.min(t.path.length - 1, t.at + 9)];
    const [dx, dz] = [far.x - this.body.x, far.z - this.body.z];
    const near = t.at >= t.path.length - 6;
    const aim = near && t.look !== null ? t.look : Math.hypot(dx, dz) > 0.15 ? Math.atan2(dx, -dz) : null;
    if (aim !== null) this.yaw += Math.atan2(Math.sin(aim - this.yaw), Math.cos(aim - this.yaw)) * (1 - Math.exp(-3.2 * dt));
    this.pitch = ease(this.pitch, 0, 2, dt);
    if (t.at >= t.path.length - 1 && (t.look === null || Math.abs(Math.sin((t.look - this.yaw) / 2)) < 0.02)) this.trip = null;
  }

  private frame = (now: number): void => {
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    this.last = now;
    const before = this.body;
    this.walk(dt);
    this.height = ease(this.height, this.ground.height(this.body), 12, dt);
    this.camera.position.set(this.body.x, this.height + this.eye, this.body.z);
    this.camera.rotation.set(this.pitch, -this.yaw, 0);
    if (this.reveal.on && this.splat) {
      const r = this.reveal;
      r.r += dt * (1.2 + r.r * 0.9);
      r.edge.value = r.r;
      this.splat.updateVersion();
      if (r.r > 45) {
        r.on = false;
        this.splat.objectModifier = undefined;
        this.splat.updateGenerator();
      }
    }
    this.renderer.render(this.scene, this.camera);
    if (!this.onFrame) return;
    const i = this.ground.under(this.body, 0.6);
    const speed = Math.hypot(this.body.x - before.x, this.body.z - before.z) / dt;
    const where: Where = { ...this.body, yaw: this.yaw, room: i < 0 || this.ground.room[i] === 255 ? -1 : this.ground.room[i], level: i < 0 ? 0 : this.ground.floor[i], stairs: i >= 0 && !!this.ground.stairs[i], speed };
    this.onFrame(where, this.signs(now));
  };

  private signs(now: number): Sign[] {
    const eye = this.camera.position;
    const again = now - this.lookedAt > 160;
    if (again) this.lookedAt = now;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const list = this.info.things.map((t, id) => {
      const at = { x: t.at[0], y: t.at[1] + Math.min(0.5, t.size[1] / 2), z: t.at[2] };
      const far = Math.hypot(at.x - eye.x, at.y - eye.y, at.z - eye.z);
      if (far > 6) return { id, x: 0, y: 0, on: false, far };
      if (again) this.seen[id] = this.solid.sees(eye, { x: t.at[0], y: t.at[1], z: t.at[2] }, 0.3 + Math.max(...t.size) / 2);
      const p = this.v.set(at.x, at.y, at.z).project(this.camera);
      return { id, x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, on: this.seen[id] && p.z < 1 && Math.abs(p.x) < 0.96 && Math.abs(p.y) < 0.94, far };
    });
    // Nearer things keep their sign when two would cover each other.
    const wide = (id: number) => this.info.things[id].name.length * 4.6 + 12;
    const kept: Sign[] = [];
    for (const s of list.filter((l) => l.on).sort((a, b) => a.far - b.far)) {
      s.on = !kept.some((k) => Math.abs(k.y - s.y) < 30 && Math.abs(k.x - s.x) < wide(k.id) + wide(s.id));
      if (s.on) kept.push(s);
    }
    return list;
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.splat?.dispose();
    this.renderer.dispose();
  }
}
