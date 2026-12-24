/**
 * The hallway as Wander measures it right now. Every dot is a real distance
 * reading from the camera picture: the newest looks are bright, and a thinner
 * memory of what was passed stays behind.
 */
import * as THREE from "three";
import { yawAt } from "@/engine/follower";
import { heightAt } from "@/engine/route";
import { clamp, wrap } from "@/engine/math";
import type { Session } from "@/engine/session";
import { openSide, unproject, type Hold } from "@/engine/space";
import { VIEW, type Route, type Sight } from "@/engine/types";
import { Rings, Trail, type Spot } from "./floor";
import { AMBER, CHALK, DISC, ease, EMBER, makeRenderer, mix } from "./look";
import { blueTile } from "./noise";
import { Line } from "./line";
import { Walker } from "./walker";

const { w: W, h: H } = VIEW;

type Pose = { x: number; z: number; yaw: number };

const VERTEX = /* glsl */ `
  attribute vec3 aInk; // seed, tone, born
  uniform float uPx, uDpr, uClock, uBeat, uMemory, uLost, uTime, uFloor;
  uniform vec4 uBody; // x, z, yaw, metres to what is in the way
  uniform float uWarn;
  uniform vec3 uAmber, uEmber, uChalk;
  varying vec3 vColor; varying float vAlpha; varying float vPx;
  void main() {
    float seed = aInk.x, tone = aInk.y, age = uClock - aInk.z;
    vec3 p = position;
    float a = seed * 61.0;
    vec3 loose = vec3(sin(a * 3.0 + uTime * 0.4), sin(a * 5.0 + uTime * 0.3), sin(a * 7.0 - uTime * 0.35));
    float come = 1.0 - smoothstep(0.0, uBeat * 1.4, age);
    p += loose * (come * 0.05 + uLost * uLost * 0.55);
    // Heights are kept from where the walk began; the walker's own floor is always at nought.
    float high = position.y - uFloor;
    p.y -= uFloor;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float s = sin(uBody.z), c = cos(uBody.z);
    vec2 d = position.xz - uBody.xy;
    float ahead = d.x * s - d.y * c;
    float right = d.x * c + d.y * s;
    // Whatever is in the way is drawn in the colour of the cane, not the building.
    float hit = uWarn * smoothstep(uBody.w - 0.45, uBody.w - 0.2, ahead) * (1.0 - smoothstep(uBody.w + 0.55, uBody.w + 0.85, ahead))
      * (1.0 - smoothstep(0.45, 0.62, abs(right))) * smoothstep(0.1, 0.2, high) * (1.0 - smoothstep(2.0, 2.15, high));
    float live = smoothstep(0.0, uBeat, age) * (1.0 - smoothstep(uBeat * 1.7, uBeat * 2.9, age));
    float old = smoothstep(0.0, 0.5, age) * (1.0 - smoothstep(8.0, 11.0, length(d))) * 0.8;
    vAlpha = mix(live, old, uMemory) * mix(0.4, 1.0, tone) * (1.0 - uLost * 0.45);
    float far = smoothstep(4.0, 12.0, -mv.z);
    vColor = mix(mix(uAmber, uEmber, far * 0.7 + (1.0 - tone) * 0.3), uChalk, hit);
    vAlpha = mix(vAlpha, min(1.0, vAlpha * 1.6), hit);
    vPx = clamp(0.0135 * uPx / -mv.z, 1.5 * uDpr, 3.8 * uDpr) * mix(0.7, 1.2, tone) * (1.0 + hit * 0.25);
    gl_PointSize = vPx;
    vAlpha *= smoothstep(0.7, 1.5, -mv.z) * (1.0 - smoothstep(2.0, 2.7, abs(high - 1.1)));
    if (vAlpha < 0.02 || -mv.z < 0.35) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

/** A ring of slots, each holding the dots of one look. */
class Cloud {
  readonly points: THREE.Points;
  private position: THREE.BufferAttribute;
  private ink: THREE.BufferAttribute;
  private slot = 0;
  constructor(
    shared: Record<string, THREE.IUniform>,
    private slots: number,
    private each: number,
    private tile: Float32Array,
    private seeds: Float32Array,
    memory: boolean,
  ) {
    const g = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(slots * each * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.ink = new THREE.BufferAttribute(new Float32Array(slots * each * 3).fill(-999), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", this.position);
    g.setAttribute("aInk", this.ink);
    const m = new THREE.ShaderMaterial({ uniforms: { ...shared, uMemory: { value: memory ? 1 : 0 } }, vertexShader: VERTEX, fragmentShader: DISC, transparent: true, depthWrite: false });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }

  add(sight: Sight, scale: number, hold: Hold, at: Pose & { y: number }, born: number, reach: number, warn: number | null) {
    const start = this.slot * this.each;
    this.slot = (this.slot + 1) % this.slots;
    const p = this.position.array as Float32Array;
    const k = this.ink.array as Float32Array;
    const { depth, luma } = sight;
    const c = Math.cos(at.yaw);
    const s = Math.sin(at.yaw);
    let n = 0;
    const shift = Math.floor(born * 977) % 1000 / 1000;
    for (let i = 0; i < this.tile.length / 2 && n < this.each; i++) {
      const col = 2 + Math.floor(((this.tile[i * 2] + shift) % 1) * (W - 4));
      const row = 2 + Math.floor(((this.tile[i * 2 + 1] + shift * 0.6) % 1) * (H - 4));
      const px = row * W + col;
      const d = depth[px];
      const z = d * scale;
      if (z < 0.35 || z > reach) continue;
      // Skip the smear between a near thing and the wall behind it.
      if (Math.abs(depth[px + 2] - depth[px - 2]) > d * 0.12 || Math.abs(depth[px + 2 * W] - depth[px - 2 * W]) > d * 0.18) continue;
      const edge = Math.min(1, (Math.abs(luma[px + 1] - luma[px - 1]) + Math.abs(luma[px + W] - luma[px - W])) / 42);
      const [right, up, ahead] = unproject(col, row, z, hold);
      if (up < -0.25 || up > 3) continue;
      // Draw what is in the way solidly, and everything else mostly by its edges.
      const hit = warn !== null && Math.abs(right) < 0.6 && ahead > warn - 0.35 && ahead < warn + 0.7 && up > 0.12 && up < 2.1;
      if (this.seeds[i] > (hit ? 1 : 0.12 + edge * 1.3)) continue;
      const o = (start + n) * 3;
      p[o] = at.x + c * right + s * ahead;
      p[o + 1] = at.y + Math.max(0.004, up);
      p[o + 2] = at.z + s * right - c * ahead;
      k[o] = this.seeds[(i * 7 + 3) % this.seeds.length];
      k[o + 1] = clamp(0.12 + (luma[px] / 255) * 0.3 + edge * 0.75, 0, 1);
      k[o + 2] = born;
      n++;
    }
    for (; n < this.each; n++) k[(start + n) * 3 + 2] = -999;
    for (const a of [this.position, this.ink]) {
      a.addUpdateRange(start * 3, this.each * 3);
      a.needsUpdate = true;
    }
  }
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

export type LiveFrame = { landmarks: { id: string; x: number; y: number; on: boolean }[] };

export class LiveScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(54, 1, 0.08, 60);
  private rings = new Rings();
  private trail = new Trail();
  private walker: Walker | null = null;
  private now: Cloud;
  private memory: Cloud;
  private line: Line | null = null;
  private route: Route | null = null;
  private floor = 0;
  private uniforms = {
    uPx: { value: 900 },
    uDpr: { value: 1 },
    uTime: { value: 0 },
    uClock: { value: 0 },
    uBeat: { value: 0.15 },
    uLost: { value: 0 },
    uFloor: { value: 0 },
    uBody: { value: new THREE.Vector4(0, 0, 0, 99) },
    uWarn: { value: 0 },
    uAmber: { value: AMBER },
    uEmber: { value: EMBER },
    uChalk: { value: CHALK },
  };
  private raf = 0;
  private last = 0;
  private time = 0;
  private born = 0;
  private frame = 0;
  private at: Pose;
  private kept: Pose | null = null;
  private s = 0;
  private turn: number | null = null;
  private bend = 0;
  private side: ReturnType<typeof openSide> = null;
  private clear = 0;
  private bow = 0;
  private laid: Spot[] = [];
  private eye: { at: THREE.Vector3; look: THREE.Vector3 } | null = null;
  private size = { w: 1, h: 1 };
  onFrame: ((f: LiveFrame) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private session: Session,
    private options: { still: boolean; small: boolean },
  ) {
    this.renderer = makeRenderer(canvas);
    const { small } = options;
    const tile = blueTile(small ? 16000 : 30000, 3);
    const seeds = Float32Array.from({ length: tile.length / 2 }, () => Math.random());
    this.now = new Cloud(this.uniforms, 3, small ? 5200 : 9000, tile, seeds, false);
    this.memory = new Cloud(this.uniforms, 34, small ? 2600 : 4600, tile, seeds, true);
    this.scene.add(this.now.points, this.memory.points, this.rings.points, this.trail.group);
    this.at = session.pose();
  }

  async load() {
    this.walker = await Walker.load(undefined, this.options.small ? 14000 : 22000);
    this.scene.add(this.walker.group);
    this.walker.uniforms.uRoom.value = 3.2;
    this.resize();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.size = { w, h };
    const dpr = Math.min(window.devicePixelRatio || 1, this.options.small ? 2 : 1.75);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    for (const u of [this.uniforms, this.rings.uniforms, this.walker?.uniforms]) if (u) u.uDpr.value = dpr;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (dt > 0) this.step(dt);
    this.renderer.render(this.scene, this.camera);
  };

  /** The way can change partway through a walk at home. */
  private follow() {
    const { route } = this.session;
    if (route === this.route) return;
    this.route = route;
    this.line = route ? new Line(route) : null;
    this.s = this.session.live.s;
    this.turn = null;
  }

  private step(dt: number) {
    const { live, snapshot } = this.session;
    this.follow();
    this.time += dt;
    const target = this.session.pose();
    const before = { ...this.at };
    this.at.x = ease(this.at.x, target.x, 9, dt);
    this.at.z = ease(this.at.z, target.z, 9, dt);
    this.at.yaw += wrap(target.yaw - this.at.yaw) * (1 - Math.exp(-9 * dt));
    const moved = Math.hypot(this.at.x - before.x, this.at.z - before.z);
    const { at } = this;

    if (live.sight && live.frame !== this.frame) {
      this.frame = live.frame;
      const beat = clamp(this.time - this.born, 0.08, 0.9);
      this.uniforms.uBeat.value = ease(this.uniforms.uBeat.value, beat, 3, 0.2);
      this.born = this.time;
      const pose = { x: live.x, z: live.z, yaw: live.yaw, y: live.y };
      this.now.add(live.sight, live.scale, live.hold, pose, this.time, 10, live.hazard?.d ?? null);
      const k = this.kept;
      if (!k || Math.hypot(pose.x - k.x, pose.z - k.z) > 0.45 || Math.abs(wrap(pose.yaw - k.yaw)) > 0.25) {
        this.kept = pose;
        // Nearer readings are truer, and everything passed was near once.
        this.memory.add(live.sight, live.scale, live.hold, pose, this.time, 4, null);
      }
    }
    const u = this.uniforms;
    this.floor = Math.abs(live.y - this.floor) > 1.5 ? live.y : ease(this.floor, live.y, 5, dt);
    u.uFloor.value = this.floor;
    // When the looks stop coming, the last picture stays.
    u.uClock.value = Math.min(this.time, this.born + u.uBeat.value * 1.6);
    const lost = snapshot.phase === "lost" && snapshot.status === "running";
    u.uLost.value = this.options.still ? (lost ? 0.35 : 0) : ease(u.uLost.value, lost ? 1 : 0, 2.2, dt);
    const h = live.hazard;
    u.uWarn.value = ease(u.uWarn.value, h ? 1 : 0, h ? 9 : 3, dt);
    u.uBody.value.set(live.x, live.z, live.yaw, h ? h.d : u.uBody.value.w);
    this.bow = h?.head && h.d < 1.1 ? 1 : 0;

    const w = this.walker!;
    if (w.update(dt, at, moved, { bow: this.bow, still: lost })) this.rings.uniforms.uTap.value = this.time;
    w.light(at.yaw + 0.3);

    /* camera */
    const { w: vw, h: vh } = this.size;
    const tall = vw / vh < 1.1;
    const record = this.session.mode === "record" || this.session.mode === "map";
    const place = (right: number, up: number, ahead: number) =>
      new THREE.Vector3(at.x + Math.cos(at.yaw) * right + Math.sin(at.yaw) * ahead, up, at.z + Math.sin(at.yaw) * right - Math.cos(at.yaw) * ahead);
    const sway = this.options.still ? 0 : Math.sin(this.time * 0.21) * 0.06;
    const eye = record ? place(0.9 + sway, 2.5, -3.3) : tall ? place(0.6 + sway, 1.86, -2.1) : place(0.68 + sway, 1.98, -2.45);
    const look = record ? place(0.05, 0.7, 1.4) : place(0.1, 0.94, 2.4);
    if (!this.eye) this.eye = { at: eye, look };
    else {
      this.eye.at.lerp(eye, 1 - Math.exp(-4 * dt));
      this.eye.look.lerp(look, 1 - Math.exp(-4 * dt));
    }
    this.camera.aspect = vw / vh;
    this.camera.fov = tall ? 58 : 52;
    if (tall) this.camera.setViewOffset(vw, vh, 0, vh * 0.02, vw, vh);
    else this.camera.setViewOffset(vw, vh, vw * 0.17, 0, vw, vh);
    this.camera.position.copy(this.eye.at);
    this.camera.lookAt(this.eye.look);
    this.camera.updateMatrixWorld();
    const px = (vh / (2 * Math.tan((this.camera.fov * Math.PI) / 360))) * this.renderer.getPixelRatio();
    for (const x of [u, this.rings.uniforms, w.uniforms]) {
      x.uPx.value = px;
      x.uTime.value = this.time;
    }

    /* floor */
    const ahead = place(0.16, 0, 1.38);
    this.rings.uniforms.uAt.value.lerp(ahead, this.time < 0.2 ? 1 : 1 - Math.exp(-6 * dt));
    this.rings.uniforms.uAlpha.value = 1 - u.uLost.value * 0.8;
    this.trail.uniforms.uTime.value = this.options.still ? 0 : this.time;
    if (record) this.lay();
    else this.point(dt, lost);
    this.label();
  }

  /** While recording, the route is laid down behind the walker. */
  private lay() {
    const last = this.laid.at(-1);
    if (!last || Math.hypot(last.x - this.at.x, last.z - this.at.z) > 0.12) this.laid.push({ ...this.at, y: this.floor });
    const n = this.laid.length;
    this.trail.alpha = n > 6 ? 1 : 0;
    if (n > 6)
      this.trail.draw(
        (d) => {
          const i = clamp(d / 0.12, 0, n - 1);
          const a = this.laid[Math.floor(i)];
          const b = this.laid[Math.min(n - 1, Math.floor(i) + 1)];
          const f = i % 1;
          return { x: mix(a.x, b.x, f), z: mix(a.z, b.z, f), y: mix(a.y ?? 0, b.y ?? 0, f) - this.floor, yaw: a.yaw + wrap(b.yaw - a.yaw) * f };
        },
        Math.max(0, (n - 60) * 0.12),
        (n - 1) * 0.12,
        { arrow: 0.001 },
      );
  }

  /** While following, the next few metres of the route are drawn in front. */
  private point(dt: number, lost: boolean) {
    const { live, snapshot } = this.session;
    if (!this.line || !this.route) {
      this.trail.alpha = 0;
      return;
    }
    this.s = Math.abs(this.s - live.s) > 3 ? live.s : ease(this.s, live.s, 5, dt);
    // How the recorded route is turned relative to this walk; changes only slowly.
    const turn = wrap(live.yaw - live.off - yawAt(this.route, live.s));
    if (this.turn === null) this.turn = turn;
    else this.turn += wrap(turn - this.turn) * (1 - Math.exp(-2.2 * dt));
    // Go round on the side first given, until it has been passed.
    if (live.hazard && live.way) {
      this.side ??= openSide(live.way);
      this.clear = 0;
    } else if ((this.clear += dt) > 0.8) this.side = null;
    const { side } = this;
    this.bend = ease(this.bend, side === "right" ? 0.66 : side === "left" ? -0.66 : 0, 4, dt);
    const show = snapshot.phase === "walking" && !lost && snapshot.status === "running";
    this.trail.alpha = ease(this.trail.uniforms.uAlpha.value, show ? 1 : 0, 6, dt);
    if (this.trail.uniforms.uAlpha.value < 0.02) return;
    const start = this.s + 1.2;
    const end = Math.max(start + 0.45, Math.min(this.route.length + 0.2, this.s + 5.6));
    const hazardAt = this.s + (live.hazard?.d ?? 1.5) + 0.25;
    this.trail.draw(
      (d) => {
        const p = this.toWorld(d);
        const b = Math.exp(-((d - hazardAt) ** 2) / 1.1) * this.bend;
        return { ...p, x: p.x + Math.cos(p.yaw) * b, z: p.z + Math.sin(p.yaw) * b };
      },
      start,
      end,
    );
  }

  /** A distance along the recorded route, placed in this walk. */
  private toWorld(d: number): Spot {
    const p = this.line!.at(d);
    const o = this.line!.at(this.s);
    const c = Math.cos(this.turn ?? 0);
    const s = Math.sin(this.turn ?? 0);
    const [dx, dz] = [p.x - o.x, p.z - o.z];
    return { x: this.at.x + dx * c - dz * s, z: this.at.z + dx * s + dz * c, y: heightAt(this.route!, d) - heightAt(this.route!, this.s), yaw: p.yaw + (this.turn ?? 0) };
  }

  private label() {
    if (!this.onFrame || !this.route || !this.line) return;
    const showing = this.session.snapshot.phase === "walking" && this.session.snapshot.status === "running";
    const v = new THREE.Vector3(this.at.x, 1.5, this.at.z).project(this.camera);
    const head = { x: v.x, y: v.y };
    this.onFrame({
      landmarks: this.route.landmarks.map((l) => {
        const d = l.s - this.s;
        if (!showing || d < 0.7 || d > 7) return { id: l.id, x: 0, y: 0, on: false };
        const p = this.toWorld(l.s);
        const out = l.side === "right" ? 1.15 : l.side === "left" ? -1.15 : 0;
        v.set(p.x + Math.cos(p.yaw) * out, 1.45 + (p.y ?? 0), p.z + Math.sin(p.yaw) * out).project(this.camera);
        // On a wide screen the words sit on the right.
        const on = v.z < 1 && v.x > -1.05 && v.x < (this.size.w / this.size.h < 1.1 ? 1.05 : 0.16) && Math.abs(v.y) < 0.95 && !(Math.abs(v.x - head.x) < 90 / this.size.w && Math.abs(v.y - head.y) < 0.45);
        return { id: l.id, x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, on };
      }),
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.now.dispose();
    this.memory.dispose();
    this.rings.dispose();
    this.trail.dispose();
    this.walker?.dispose();
    this.renderer.dispose();
  }
}
