/** The practice building drawn as measured dots. */
import * as THREE from "three";
import { rng } from "@/engine/math";
import { BEAM, CHAIR, FIXTURES, FLOORS, HEIGHT, SHELL, WALLS, type Box, type Vec3 } from "@/world/building";
import { AMBER, CHALK, DISC, EMBER, shadowMaterial } from "./look";
import { blueTile } from "./noise";

/** Things the story can pick out in white. */
export const TAGS = ["none", "chair", "beam", "room3b", "fountain", "bench", "restroom", "light"] as const;
export type Tag = (typeof TAGS)[number];

const MAX = 2600; // dots per square metre on the densest surface
const TILE = 4096;
const SIDE = Math.sqrt(TILE / MAX);

const inside = (x: number, y: number, z: number) => y > 0.004 && y < HEIGHT - 0.004 && FLOORS.some(([x0, z0, x1, z1]) => x > x0 && x < x1 && z > z0 && z < z1);

type Bag = { position: number[]; a: number[]; b: number[] };
const KIND = { solid: 0, floor: 1, ceiling: 2, line: 3 } as const;

export function sampleBuilding(quality = 1): Bag & { count: number } {
  const tile = blueTile(TILE);
  const random = rng(4);
  const bag: Bag = { position: [], a: [], b: [] };
  const push = (p: Vec3, rel: number, dens: number, lum: number, tag: number, kind: number, normal: number) => {
    bag.position.push(...p);
    bag.a.push(rel * 255, Math.max(1, dens * 255), lum * 255, random() * 255);
    bag.b.push(tag, kind, normal, 0);
  };
  /** Covers a rectangle: corner + u*U + v*V. */
  const face = (corner: Vec3, U: Vec3, V: Vec3, w: number, h: number, dens: number, lum: number, tag: number, kind: number, normal: number, check: boolean) => {
    dens = Math.min(1, dens * quality);
    const n = Math.floor(dens * TILE);
    if (n < 1) return;
    const ox = random();
    const oy = random();
    for (let ty = -1; ty < h / SIDE; ty++)
      for (let tx = -1; tx < w / SIDE; tx++)
        for (let i = 0; i < n; i++) {
          const u = (tx + tile[i * 2] + ox) * SIDE;
          const v = (ty + tile[i * 2 + 1] + oy) * SIDE;
          if (u < 0 || v < 0 || u > w || v > h) continue;
          const p: Vec3 = [corner[0] + U[0] * u + V[0] * v, corner[1] + U[1] * u + V[1] * v, corner[2] + U[2] * u + V[2] * v];
          if (check && !inside(...p)) continue;
          push(p, i / n, dens, lum, tag, kind, normal);
        }
  };
  const axis = (n: Vec3) => (Math.abs(n[1]) > 0.5 ? 1 : Math.abs(n[0]) > 0.5 ? 0 : 2);

  // Bare walls: sparse in the middle, gathering towards the floor.
  for (const w of WALLS) {
    const U: Vec3 = [w.dir[0], 0, w.dir[1]];
    const at = (d: number, y: number): Vec3 => [w.a[0] + w.dir[0] * d + w.normal[0] * 0.004, y, w.a[1] + w.dir[1] * d + w.normal[1] * 0.004];
    face(at(0, 0), U, [0, 1, 0], w.length, HEIGHT, 0.115, 0.62, 0, KIND.solid, axis([w.normal[0], 0, w.normal[1]]), false);
    for (const y of [0.01, HEIGHT - 0.01]) for (let d = 0; d < w.length; d += 0.034) push(at(d, y), random(), 0.5, 0.6, 0, KIND.line, 0);
    for (let y = 0; y < HEIGHT; y += 0.026) push(at(0, y), random(), 0.6, 0.72, 0, KIND.line, 0);
  }
  for (const [x0, z0, x1, z1] of FLOORS) {
    face([x0, 0.003, z0], [1, 0, 0], [0, 0, 1], x1 - x0, z1 - z0, 0.16, 0.55, 0, KIND.floor, 1, false);
    face([x0, HEIGHT - 0.003, z0], [1, 0, 0], [0, 0, 1], x1 - x0, z1 - z0, 0.05, 0.4, 0, KIND.ceiling, 1, false);
  }

  const solid = (b: Box, tag: number) => {
    const weight = b.weight ?? 1;
    if (!weight) return;
    const c = Math.cos(b.rotY);
    const s = Math.sin(b.rotY);
    const place = (x: number, y: number, z: number): Vec3 => [b.at[0] + x * c + z * s, b.at[1] + y, b.at[2] - x * s + z * c];
    const turn = (x: number, y: number, z: number): Vec3 => [x * c + z * s, y, -x * s + z * c];
    const [w, h, d] = b.size;
    const kind = b.at[1] > HEIGHT - 0.2 ? KIND.ceiling : KIND.solid;
    const lum = b.paint === "trim" ? 1 : b.tag === "light" ? 0.95 : b.weight! > 2 ? 0.95 : 0.74;
    if (b.shape === "ball") {
      // A plant: leaves scattered through a rounded volume.
      for (let i = 0; i < 620 * quality; i++) {
        const a = random() * Math.PI * 2;
        const y = random() * 2 - 1;
        const r = (0.55 + random() * 0.5) * Math.sqrt(1 - y * y);
        push(place((Math.cos(a) * r * w) / 2, (y * h) / 2, (Math.sin(a) * r * d) / 2), random(), 0.5, 0.4 + random() * 0.45, tag, KIND.solid, 0);
      }
      return;
    }
    const sides: [Vec3, Vec3, Vec3, number, number, Vec3][] = [
      [[-w / 2, -h / 2, d / 2], [1, 0, 0], [0, 1, 0], w, h, [0, 0, 1]],
      [[-w / 2, -h / 2, -d / 2], [1, 0, 0], [0, 1, 0], w, h, [0, 0, -1]],
      [[-w / 2, -h / 2, -d / 2], [0, 0, 1], [0, 1, 0], d, h, [-1, 0, 0]],
      [[w / 2, -h / 2, -d / 2], [0, 0, 1], [0, 1, 0], d, h, [1, 0, 0]],
      [[-w / 2, h / 2, -d / 2], [1, 0, 0], [0, 0, 1], w, d, [0, 1, 0]],
      [[-w / 2, -h / 2, -d / 2], [1, 0, 0], [0, 0, 1], w, d, [0, -1, 0]],
    ];
    for (const [corner, U, V, fw, fh, n] of sides)
      face(place(...corner), turn(...U), turn(...V), fw, fh, Math.min(1, weight * 0.27), lum, tag, kind, axis(turn(...n)), true);
    if (weight < 0.7) return;
    // Edges, drawn as beaded lines so doors and frames read crisply.
    const step = weight > 2 ? 0.021 : 0.034;
    for (const [ex, ey, ez, len] of [
      ...[-1, 1].flatMap((y) => [-1, 1].map((z) => [0, y, z, w])),
      ...[-1, 1].flatMap((x) => [-1, 1].map((z) => [x, 0, z, h])),
      ...[-1, 1].flatMap((x) => [-1, 1].map((y) => [x, y, 0, d])),
    ]) {
      if (len < 0.05) continue;
      for (let t = -len / 2; t <= len / 2; t += step) {
        const j = () => (random() - 0.5) * 0.005;
        const p = place((ex ? (ex * w) / 2 : t) + j(), (ey ? (ey * h) / 2 : t) + j(), (ez ? (ez * d) / 2 : t) + j());
        if (inside(...p)) push(p, random(), 0.9, lum, tag, kind === KIND.ceiling ? KIND.ceiling : KIND.line, 0);
      }
    }
  };
  for (const b of FIXTURES) solid(b, Math.max(0, TAGS.indexOf((b.label === "WC" ? "restroom" : b.tag) as Tag)));
  for (const b of CHAIR) solid(b, 1);
  for (const b of BEAM) solid(b, 2);
  return { ...bag, count: bag.position.length / 3 };
}

const VERTEX = /* glsl */ `
  attribute vec4 aA; // rank within its surface, surface density, brightness, random
  attribute vec4 aB; // tag, kind, normal axis
  uniform float uTime, uPx, uDpr, uMap, uScatter, uReveal, uLook, uObstacles;
  uniform vec4 uQuiet; // part of the screen kept calm for words: left, right, bottom, top (-1 to 1)
  uniform vec3 uFeet;
  uniform vec4 uTaps[4];
  uniform float uGlow[8];
  uniform vec3 uAmber, uEmber, uChalk;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vPx;

  vec3 drift(float r) {
    float a = r * 61.7, b = r * 157.3;
    return vec3(sin(a), cos(b) * 0.7, sin(a * 1.7 + b));
  }

  void main() {
    vec3 p = position;
    float r = aA.w;
    int tag = int(aB.x + 0.5);
    float kind = aB.y;
    float glow = uGlow[tag];

    // Lost: the measurements stop agreeing and the dots wander off.
    float loose = max(uScatter, 1.0 - uReveal);
    vec3 off = drift(r + aA.x) * (0.25 + r) * loose * loose * 1.6;
    off += drift(r * 3.1) * 0.02 * sin(uTime * (0.6 + r) + r * 40.0) * loose;
    p += off;

    vec3 toEye = cameraPosition - p;
    float z = length(toEye);
    vec3 axis = aB.z < 0.5 ? vec3(1,0,0) : aB.z < 1.5 ? vec3(0,1,0) : vec3(0,0,1);
    float facing = kind > 2.5 ? 1.0 : clamp(abs(dot(axis, toEye / z)), 0.16, 1.0);

    // Light carried by the walker, plus the echo of each cane tap.
    float near = distance(p.xz, uFeet.xz);
    float lamp = mix(1.0 / (1.0 + pow(near / 5.2, 2.2)), 0.72, uMap);
    float echo = 0.0;
    for (int i = 0; i < 4; i++) {
      float age = uTime - uTaps[i].w;
      if (age < 0.0 || age > 2.4) continue;
      float front = age * 7.5;
      float d = distance(p, uTaps[i].xyz);
      echo += exp(-pow((d - front) / (0.22 + front * 0.07), 2.0)) * exp(-age * 1.5);
    }
    echo *= 1.0 - uMap;
    float light = aA.z * (0.1 + lamp) + echo * (0.32 + aA.z * 0.35) + glow * 0.7;

    // Keep dots evenly spaced on screen: far surfaces show fewer of their dots.
    float dens = aA.y;
    float perPx = dens * ${MAX.toFixed(1)} * pow(z / uPx * uDpr, 2.0) / facing;
    float want = mix(0.010, 0.040, pow(dens, 0.7)) * mix(1.0, 1.5, glow) * mix(0.55, 1.25, clamp(light, 0.0, 1.0)) * mix(1.0, 4.6, uMap);
    float keep = kind > 2.5 ? clamp(0.0079 * uPx / uDpr / z, mix(0.12, 0.42, uMap), 1.0) : clamp(want / perPx, 0.0, 1.0);
    float grow = smoothstep(keep + 0.001, keep * 0.82, aA.x);

    float hide = kind > 1.5 && kind < 2.5 ? 1.0 - uMap : 1.0;
    if (tag == 1 || tag == 2) hide *= uObstacles;

    vec4 mv = viewMatrix * vec4(p, 1.0);
    // Lift each dot off its surface, so a slanted wall does not slice it in half.
    gl_Position = projectionMatrix * vec4(mv.xyz * (1.0 - min(0.055, 0.012 / facing + 0.006) / z), 1.0);
    float px = clamp(0.0125 * uPx / -mv.z, mix(1.55, 1.95, uMap) * uDpr, 5.6 * uDpr) * mix(0.8, 1.12, clamp(light, 0.0, 1.0)) * mix(1.0, 1.2, glow);
    vPx = px * grow;
    gl_PointSize = vPx;

    vec3 c = mix(uEmber, uAmber, smoothstep(0.08, 0.72, light));
    c = mix(c, uChalk, clamp(max(glow, echo * 0.42 - 0.12), 0.0, 1.0));
    vColor = c;
    vec2 at = gl_Position.xy / gl_Position.w;
    float quiet = smoothstep(uQuiet.x - 0.22, uQuiet.x + 0.1, at.x) * smoothstep(uQuiet.y + 0.22, uQuiet.y - 0.1, at.x) * smoothstep(uQuiet.z - 0.3, uQuiet.z + 0.1, at.y) * smoothstep(uQuiet.w + 0.3, uQuiet.w - 0.1, at.y);
    vAlpha = clamp(light * 2.1, 0.0, 1.0) * (1.0 - 0.86 * quiet * (1.0 - glow)) * hide * uLook * (1.0 - loose * 0.75);
    if (grow < 0.05 || vAlpha < 0.03) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

export class Hallway {
  readonly group = new THREE.Group();
  readonly uniforms = {
    uTime: { value: 0 },
    uPx: { value: 900 },
    uDpr: { value: 1 },
    uMap: { value: 0 },
    uScatter: { value: 0 },
    uReveal: { value: 1 },
    uLook: { value: 1 },
    uObstacles: { value: 1 },
    uQuiet: { value: new THREE.Vector4(9, 10, 9, 10) },
    uFeet: { value: new THREE.Vector3() },
    uTaps: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, -99)) },
    uGlow: { value: new Array<number>(8).fill(0) },
    uAmber: { value: AMBER },
    uEmber: { value: EMBER },
    uChalk: { value: CHALK },
  };
  readonly count: number;
  private ceiling: THREE.Object3D[] = [];
  private obstacles = new THREE.Group();
  private trash: { dispose(): void }[] = [];
  private next = 0;

  constructor(quality = 1) {
    const dots = sampleBuilding(quality);
    this.count = dots.count;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(dots.position), 3));
    g.setAttribute("aA", new THREE.BufferAttribute(Uint8Array.from(dots.a), 4, true));
    g.setAttribute("aB", new THREE.BufferAttribute(Uint8Array.from(dots.b), 4, false));
    const m = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: DISC, uniforms: this.uniforms, transparent: true, depthWrite: false });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    points.renderOrder = 2;
    this.group.add(points);
    this.trash.push(g, m);

    const dark = shadowMaterial();
    this.trash.push(dark);
    const block = (size: Vec3, at: Vec3, rotY = 0) => {
      const box = new THREE.BoxGeometry(...size);
      this.trash.push(box);
      const mesh = new THREE.Mesh(box, dark);
      mesh.position.set(...at);
      mesh.rotation.y = rotY;
      mesh.renderOrder = 0;
      this.group.add(mesh);
      return mesh;
    };
    for (const b of SHELL) block(b.size, b.at, b.rotY);
    for (const b of FIXTURES) if (b.shape !== "ball" && b.size[2] > 0.025 && b.tag !== "light") block([b.size[0] * 0.985, b.size[1] * 0.995, b.size[2] * 0.94], b.at, b.rotY);
    for (const b of [...CHAIR, ...BEAM]) this.obstacles.add(block([b.size[0] * 0.94, b.size[1] * 0.94, b.size[2] * 0.94], b.at));
    this.group.add(this.obstacles);
    for (const [x0, z0, x1, z1] of FLOORS) {
      block([x1 - x0, 0.04, z1 - z0], [(x0 + x1) / 2, -0.026, (z0 + z1) / 2]);
      this.ceiling.push(block([x1 - x0, 0.04, z1 - z0], [(x0 + x1) / 2, HEIGHT + 0.026, (z0 + z1) / 2]));
    }
  }

  tap(at: THREE.Vector3, time: number) {
    this.uniforms.uTaps.value[this.next].set(at.x, at.y, at.z, time);
    this.next = (this.next + 1) % 4;
  }
  glow(tag: Tag, v: number) {
    this.uniforms.uGlow.value[TAGS.indexOf(tag)] = v;
  }
  /** Lift the roof off to look in from above. */
  set open(v: number) {
    this.uniforms.uMap.value = v;
    for (const c of this.ceiling) c.visible = v < 0.02;
  }
  set blocked(v: number) {
    this.uniforms.uObstacles.value = v;
    this.obstacles.visible = v > 0.5;
  }
  dispose() {
    for (const t of this.trash) t.dispose();
  }
}
