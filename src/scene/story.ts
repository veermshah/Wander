/** The landing page's walk through the building. Scrolling picks the chapter; the walker keeps walking. */
import * as THREE from "three";
import { along, BEAM, CHAIR, PATH_LENGTH } from "@/world/building";
import { Hallway, type Tag } from "./hallway";
import { Rings, Trail, type Spot } from "./floor";
import { ease, makeRenderer, mix, smooth } from "./look";
import type { Dots } from "./map";
import { Walker } from "./walker";

type Shot = { eye: THREE.Vector3; look: THREE.Vector3; fov: number; up: number };

/** The route, carried on in a straight line before the start and past the end. */
const path = (s: number): Spot => {
  const p = along(s);
  const over = s < 0 ? s : s > PATH_LENGTH ? s - PATH_LENGTH : 0;
  return { x: p.x + Math.sin(p.yaw) * over, z: p.z - Math.cos(p.yaw) * over, yaw: p.yaw };
};
const off = (p: Spot, right: number, up: number, ahead = 0) =>
  new THREE.Vector3(p.x + Math.cos(p.yaw) * right + Math.sin(p.yaw) * ahead, up, p.z + Math.sin(p.yaw) * right - Math.cos(p.yaw) * ahead);

type Chapter = {
  /** Stretch of the route walked on repeat, metres. */
  from: number;
  to: number;
  speed: number;
  /** Stay at the end instead of starting over. */
  stay?: boolean;
  /** Where to stand when motion is reduced. */
  still: number;
  shot(s: number, t: number, tall: boolean): Shot;
};

const follow = (back: number, right: number, up: number, ahead: number, lookUp: number, fov: number, lookRight = 0) => (s: number, t: number): Shot => {
  const sway = Math.sin(t * 0.21) * 0.07;
  return { eye: off(path(s - back), right + sway, up + Math.sin(t * 0.17) * 0.03), look: off(path(s + ahead), lookRight, lookUp), fov, up: 0 };
};

/** Chapters with something of their own to show. */
export const [MAP, HOME, WARN, LOST, THERE] = [2, 3, 4, 5, 6];
/** Where the map chapter looks. The house stands here too, so moving on from the map is only a tilt of the head. */
const MIDDLE = new THREE.Vector3(-5.9, 0, -13.3);

export const CHAPTERS: Chapter[] = [
  { from: 1.9, to: 17.2, speed: 0.72, still: 5.2, shot: follow(2.35, 0.66, 1.92, 2.6, 0.92, 52, 0.12) },
  { from: 1.9, to: 17.2, speed: 0.72, still: 9.6, shot: follow(1.5, 0.84, 2.42, 1.5, 0.1, 56, 0.1) },
  {
    from: 0.6,
    to: PATH_LENGTH - 0.6,
    speed: 2.3,
    still: 24,
    shot: (_s, t, tall) => ({ eye: new THREE.Vector3(-5.9 + Math.sin(t * 0.12) * 2.2, tall ? 56 : 43, -10), look: MIDDLE.clone(), fov: 44, up: 1 }),
  },
  {
    from: 0,
    to: PATH_LENGTH,
    speed: 0,
    still: 24,
    shot(_s, t, tall) {
      const turn = 0.5 + Math.sin(t * 0.11) * 0.17;
      const far = tall ? 28 : 18.5;
      return { eye: new THREE.Vector3(MIDDLE.x + Math.sin(turn) * far, 11.5 + (tall ? 5 : 0), MIDDLE.z + Math.cos(turn) * far), look: new THREE.Vector3(MIDDLE.x, 2.6, MIDDLE.z), fov: 44, up: 0 };
    },
  },
  { from: 20.9, to: 30.4, speed: 0.66, still: 23.6, shot: follow(2.2, 0.72, 2.02, 2.4, 0.86, 54, 0.05) },
  { from: 34.9, to: 34.9, speed: 0, still: 34.9, shot: follow(2.6, 0.5, 1.84, 2.4, 1.0, 54) },
  { from: 34.9, to: PATH_LENGTH - 0.9, speed: 0.6, stay: true, still: PATH_LENGTH - 0.9, shot: follow(2.45, -0.62, 1.72, 1.6, 1.12, 54, 0.5) },
];

const chairAt = CHAIR[4].at[0];
const beamAt = BEAM[0].at[0];

type Sign = { name: string; at: readonly [number, number, number] };
type Home = { dots: Dots; way: { at(d: number): Spot; length: number }; signs: Sign[]; walked: number };

export type Frame = { chapter: number; s: number; drawn: number; lost: number; /** the house: its rooms, once they can be seen */ rooms: Sign[]; project(at: THREE.Vector3): { x: number; y: number } };

export class Story {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.08, 90);
  private hall: Hallway;
  private rings = new Rings();
  private trail = new Trail();
  private walker: Walker | null = null;
  private raf = 0;
  private last = 0;
  private time = 0;
  private s = CHAPTERS[0].from;
  private side = 0;
  private chapter = 0;
  /** Continuous scroll position in chapters: 2.4 is 40% of the way from chapter 2 to 3. */
  private at = 0;
  private want = 0;
  private reveal = 0;
  /** While > 0 the dots are apart, and the walker may jump. */
  private cut: number | null = null;
  private home: Home | null = null;
  private fetching = false;
  private drawn = 0;
  private lost = 0;
  private lostClock = 0;
  private shot: Shot | null = null;
  private size = { w: 1, h: 1 };
  private visible = true;
  private gone = false;
  private ringAt = new THREE.Vector3();
  onFrame: ((f: Frame) => void) | null = null;
  onTap: (() => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private options: { still: boolean; small: boolean },
  ) {
    this.renderer = makeRenderer(canvas);
    this.hall = new Hallway(options.small ? 0.72 : 1);
    this.scene.add(this.hall.group, this.rings.points, this.trail.group);
    this.ringAt.copy(off(path(this.s), 0.15, 0, 1.2));
    if (options.still) this.reveal = 1;
  }

  async load() {
    this.walker = await Walker.load(undefined, this.options.small ? 16000 : 24000);
    this.scene.add(this.walker.group);
    if (this.options.small) this.walker.uniforms.uRoom.value = 1.8;
    this.resize();
    this.last = performance.now();
    if (this.options.still) this.renderStill();
    else this.raf = requestAnimationFrame(this.loop);
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.size = { w, h };
    const dpr = Math.min(window.devicePixelRatio || 1, this.options.small ? 2 : 1.75);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    for (const u of [this.hall.uniforms, this.rings.uniforms, this.walker?.uniforms, this.home?.dots.uniforms]) if (u) u.uDpr.value = dpr;
    if (this.options.still && this.walker) this.renderStill();
  }

  /** Scroll position, in chapters. */
  scroll(at: number) {
    this.want = at;
    if (at > 0.6) void this.bring();
    if (this.options.still && this.walker) this.renderStill();
  }

  /** Fetch the practice house shortly before its chapter. Without it, that chapter keeps the map from above. */
  private async bring() {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const [{ practiceHouse }, { planTo }, { Dots, houseModel, houseWay }] = await Promise.all([import("@/engine/practice-route"), import("@/engine/plan"), import("./map")]);
      const house = await practiceHouse();
      const spot = (name: string) => house.spots.find((s) => s.name === name)!;
      const from = spot("Bedroom").node;
      const plan = planTo(house, { x: house.x[from], y: house.y[from], z: house.z[from], node: from }, spot("Kitchen"));
      if (!plan || this.gone) return;
      const model = houseModel(house);
      const { x0, x1, z0, z1 } = model.box;
      const [dx, dz] = [MIDDLE.x - (x0 + x1) / 2, MIDDLE.z - (z0 + z1) / 2];
      const way = houseWay(house, plan);
      const dots = new Dots(model);
      dots.points.position.set(dx, 0, dz);
      this.scene.add(dots.points);
      this.home = {
        dots,
        way: { length: way.length, at: (d) => { const p = way.at(d); return { ...p, x: p.x + dx, z: p.z + dz }; } },
        signs: model.signs.map((s) => ({ name: house.spots.find((o) => o.id === s.id)!.name, at: [s.x + dx, s.y, s.z + dz] as const })),
        walked: 0,
      };
      this.resize();
    } catch (e) {
      console.warn("Practice house unavailable", e);
    }
  }

  /** Stop drawing while the canvas is off screen. */
  set active(v: boolean) {
    if (v === this.visible) return;
    this.visible = v;
    if (v && !this.options.still && this.walker) {
      this.last = performance.now();
      cancelAnimationFrame(this.raf);
      this.raf = requestAnimationFrame(this.loop);
    }
  }

  private loop = (now: number) => {
    if (!this.visible) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.step(dt);
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  private renderStill() {
    const chapter = Math.round(this.want);
    this.at = chapter;
    this.chapter = chapter;
    this.s = CHAPTERS[chapter].still;
    this.reveal = 1;
    this.drawn = this.s;
    this.lost = chapter === LOST ? 0.5 : 0;
    this.shot = null;
    this.time = 100;
    this.walker!.update(0.016, this.stand(), 0.0001, { still: true });
    this.walker!.update(0.7, this.stand(), 0.75);
    this.pose(0);
    this.renderer.render(this.scene, this.camera);
  }

  /** Where the walker's feet are: on the route, but round the chair. */
  private stand(): Spot {
    const p = path(this.s);
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    return { x: p.x + c * this.side, z: p.z + s * this.side, yaw: p.yaw };
  }

  private step(dt: number) {
    this.time += dt;
    this.at = ease(this.at, this.want, 7, dt);
    const next = Math.min(CHAPTERS.length - 1, Math.max(0, Math.round(this.at)));
    const c = CHAPTERS[next];
    if (next !== this.chapter) {
      this.chapter = next;
      this.lostClock = 0;
      // Already walking this stretch? Carry on. Otherwise let the dots go and gather again there.
      const near = this.s >= c.from - 0.4 && this.s <= c.to + 0.4 && next !== MAP;
      if (!near) this.cut ??= 0;
      if (next === MAP) this.drawn = 0;
      if (next === HOME && this.home) this.home.walked = 0;
    }

    let moved = 0;
    if (this.cut !== null) {
      this.cut += dt;
      this.reveal = ease(this.reveal, 0, 7, dt);
      if (this.cut > 0.42) {
        this.s = c.from;
        this.side = 0;
        this.shot = null;
        this.drawn = c.from;
        this.cut = null;
        this.ringAt.copy(off(path(this.s), 0.15, 0, 1.2));
      }
    } else {
      this.reveal = ease(this.reveal, 1, this.time < 3 ? 1.6 : 3.2, dt);
      if (this.s < c.to) {
        moved = Math.min(c.speed * dt, c.to - this.s);
        this.s += moved;
      } else if (!c.stay && c.speed > 0) this.cut = 0;
    }

    // Step round the chair, on the open side.
    const p = path(this.s);
    const nearChair = p.x < -1.5 && this.s < 32 ? Math.exp(-((p.x - chairAt) ** 2) / 1.5) : 0;
    this.side = ease(this.side, nearChair * 0.66, 5, dt);

    this.lostClock += dt;
    const cycle = this.lostClock % 9;
    const wantLost = this.chapter === LOST ? smooth(0.9, 2.3, cycle) * (1 - smooth(5.6, 7, cycle)) : 0;
    this.lost = ease(this.lost, wantLost, 6, dt);

    const bow = this.chapter >= WARN ? smooth(1.15, 0.5, Math.abs(p.x - beamAt)) * (p.x < -1.5 && this.s < 32 ? 1 : 0) : 0;
    const tapped = this.walker!.update(dt, this.stand(), moved, { bow, still: this.lost > 0.3 });
    if (tapped && this.reveal > 0.6) {
      this.hall.tap(this.walker!.tip, this.time);
      this.rings.uniforms.uTap.value = this.time;
      this.onTap?.();
    }
    this.pose(dt);
  }

  private pose(dt: number) {
    const tall = this.size.w / this.size.h < 0.85;
    const { chapter } = this;
    const feet = this.stand();
    const w = this.walker!;
    const ahead = off(feet, 0.16, 0, 1.38);
    if (dt) this.ringAt.lerp(ahead, 1 - Math.exp(-5 * dt));
    else this.ringAt.copy(ahead);

    // Camera: blend between the two chapters the scroll sits between.
    const i = Math.min(CHAPTERS.length - 1, Math.max(0, Math.floor(this.at)));
    const j = Math.min(CHAPTERS.length - 1, i + 1);
    const f = smooth(0.18, 0.82, this.at - i);
    const { home } = this;
    const map = (n: number) => (n === MAP || (n === HOME && !home) ? 1 : 0);
    const over = mix(map(i), map(j), f);
    /** 0-1: how much of the picture is the house. */
    const house = home ? mix(i === HOME ? 1 : 0, j === HOME ? 1 : 0, f) : 0;
    const above = over + house;
    const shot = (n: number) => CHAPTERS[n === HOME && !home ? MAP : n].shot(this.s, this.time, tall);
    const a = shot(i);
    const b = shot(j);
    const target: Shot = { eye: a.eye.lerp(b.eye, f), look: a.look.lerp(b.look, f), fov: mix(a.fov, b.fov, f), up: over };
    if (!this.shot || !dt) this.shot = target;
    else {
      const k = 1 - Math.exp(-6 * dt);
      this.shot.eye.lerp(target.eye, k);
      this.shot.look.lerp(target.look, k);
      this.shot.fov = mix(this.shot.fov, target.fov, k);
      this.shot.up = mix(this.shot.up, target.up, k);
    }
    const { eye, look, fov, up } = this.shot;
    const { w: W, h: H } = this.size;
    this.camera.aspect = W / H;
    this.camera.fov = tall ? fov * mix(1.24, 1.08, above) : fov;
    // Leave room for the words: right of the walker on wide screens, above on tall ones.
    const [sx, sy] = tall
      ? [mix(mix(-0.07, 0.13, above), 0, house), mix(-0.2 - 0.07 * smooth(0.3, 1, 1 - Math.abs(this.at - 1)), -0.2, above) - 0.03 * house]
      : [mix(0.17, 0.23, above), 0];
    this.camera.setViewOffset(W, H, sx * W, sy * H, W, H);
    this.camera.position.copy(eye);
    this.camera.up.set(0, 1 - up, -up).normalize();
    this.camera.lookAt(look);
    this.camera.updateMatrixWorld();

    const px = H / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    const dpr = this.renderer.getPixelRatio();
    const h = this.hall.uniforms;
    if (tall) h.uQuiet.value.set(-1.4, 1.4, 0.24, 1.4);
    else h.uQuiet.value.set(0.05, 1.5, mix(-0.75, -0.9, above), 0.85);
    for (const u of [h, this.rings.uniforms, w.uniforms]) {
      u.uPx.value = px * dpr;
      u.uTime.value = this.time;
    }
    this.trail.uniforms.uTime.value = this.time;
    h.uFeet.value.set(feet.x, 0, feet.z);
    this.hall.open = smooth(0.12, 0.7, above);
    // The hallway comes apart as the house comes together.
    const here = this.reveal * (1 - smooth(0, 0.75, house));
    h.uReveal.value = here;
    this.hall.group.visible = house < 0.75;
    w.group.visible = house < 0.75;
    h.uScatter.value = this.lost;
    this.hall.blocked = ease(h.uObstacles.value, chapter === WARN ? 1 : 0, 4, dt || 9);
    w.uniforms.uLoose.value = (1 - here) * 0.9;
    w.light(feet.yaw + 0.3);

    const glow = (tag: Tag, v: number) => this.hall.glow(tag, ease(h.uGlow.value[["none", "chair", "beam", "room3b", "fountain", "bench", "restroom", "light"].indexOf(tag)], v, 5, dt || 9));
    const x = feet.x;
    glow("chair", chapter === WARN && this.s > 21.6 && x > chairAt - 0.2 ? 0.95 : 0);
    glow("beam", chapter === WARN && x < chairAt && x > beamAt - 0.3 ? 0.95 : 0);
    glow("room3b", chapter === THERE ? 0.85 : over * 0.9);
    glow("fountain", over * 0.9);
    glow("bench", over * 0.9);
    glow("restroom", over * 0.9);

    // The cane's own circle grows in its chapter; from above there is no use for it.
    const cane = smooth(0.3, 1, 1 - Math.abs(this.at - 1));
    this.rings.uniforms.uAt.value.copy(this.ringAt);
    this.rings.uniforms.uAlpha.value = Math.max(0, 1 - above) * this.reveal * (1 - this.lost * 0.85);
    this.rings.uniforms.uCane.value = mix(0.26, 0.6, cane);
    this.rings.uniforms.uReach.value = mix(1.22, 1.5, cane);

    this.drawn = Math.max(this.drawn, this.s);
    const flat = smooth(0.4, 0.9, above);
    const indoors = above > 0 ? smooth(0.3, 0.7, house / above) : 0;
    if (home) {
      const u = home.dots.uniforms;
      u.uPx.value = px * dpr;
      u.uEdge.value = tall ? 9 : 0.2;
      u.uFade.value = smooth(0.25, 1, house);
      u.uDrawn.value = dt ? ease(u.uDrawn.value, house > 0.3 ? 1.1 : 0, house > 0.3 ? 1.1 : 6, dt) : house * 1.1;
      home.dots.points.visible = house > 0.02;
      home.walked = dt ? (chapter === HOME && house > 0.6 ? ease(home.walked, home.way.length + 1.6, 0.8, dt) : home.walked) : home.way.length;
    }
    if (flat > 0.5 && indoors > 0.5) this.trail.draw(home!.way.at, 0, Math.max(0.7, Math.min(home!.way.length, home!.walked)), { gap: 0.1, width: 0.055, y: 0.05, arrow: 1.6 });
    else if (flat > 0.5) this.trail.draw(path, 0, Math.max(0.7, this.drawn), { gap: 0.13, width: 0.075, y: 0.05, arrow: 2.1 });
    else {
      const start = this.s + 1.22;
      const end = Math.min(PATH_LENGTH + 0.1, this.s + mix(5.4, 6.4, cane));
      const bend = this.side;
      this.trail.draw(
        (d) => {
          const p = path(d);
          const mine = Math.exp(-((d - this.s) ** 2) / 2.2) * bend;
          const chair = p.x < -1.5 && d < 31 && chapter === WARN ? Math.exp(-((p.x - chairAt) ** 2) / 1.2) * 0.66 : 0;
          const lateral = Math.max(mine, chair);
          return { x: p.x + Math.cos(p.yaw) * lateral, z: p.z + Math.sin(p.yaw) * lateral, yaw: p.yaw };
        },
        start,
        Math.max(start + 0.45, end),
      );
    }
    const ending = chapter === THERE ? 1 - smooth(PATH_LENGTH - 1.8, PATH_LENGTH - 1.2, this.s) : 1;
    this.trail.alpha = this.reveal * (1 - this.lost) * Math.abs(flat * 2 - 1) * mix(ending, 1, flat) * (flat > 0.5 ? Math.abs(indoors * 2 - 1) : 1);

    const v = new THREE.Vector3();
    this.onFrame?.({
      chapter,
      s: this.s,
      drawn: this.drawn,
      lost: this.lost,
      rooms: home && house > 0.85 ? home.signs : [],
      project: (at) => {
        v.copy(at).project(this.camera);
        return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
      },
    });
  }

  dispose() {
    this.gone = true;
    this.home?.dots.dispose();
    cancelAnimationFrame(this.raf);
    this.visible = false;
    this.hall.dispose();
    this.rings.dispose();
    this.trail.dispose();
    this.walker?.dispose();
    this.renderer.dispose();
  }
}
