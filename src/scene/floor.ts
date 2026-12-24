/** What is drawn on the floor: the cane's circle, the route, and the arrow at its end. */
import * as THREE from "three";
import { rng } from "@/engine/math";
import { AMBER, CHALK, DISC } from "./look";

export type Spot = { x: number; z: number; yaw: number; /** height, where the way climbs */ y?: number };

/** Dotted rings round a point: chalk where a cane reaches, amber beyond. */
export class Rings {
  readonly points: THREE.Points;
  readonly uniforms = {
    uTime: { value: 0 },
    uPx: { value: 900 },
    uDpr: { value: 1 },
    uTap: { value: -99 },
    uAlpha: { value: 1 },
    uCane: { value: 0.3 },
    uReach: { value: 1.3 },
    uAt: { value: new THREE.Vector3() },
    uAmber: { value: AMBER },
    uChalk: { value: CHALK },
  };
  constructor() {
    const random = rng(12);
    const position: number[] = [];
    const seed: number[] = [];
    for (let r = 0.03; r <= 1.0001; r += 0.031) {
      const n = Math.max(1, Math.round((Math.PI * 2 * r) / 0.034));
      const turn = random() * 6.28;
      for (let i = 0; i < n; i++) {
        const a = turn + ((i + (random() - 0.5) * 0.3) / n) * Math.PI * 2;
        const rr = r + (random() - 0.5) * 0.006;
        position.push(Math.cos(a) * rr, 0, Math.sin(a) * rr);
        seed.push(random());
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("aSeed", new THREE.Float32BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      fragmentShader: DISC,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uPx, uDpr, uTap, uAlpha, uCane, uReach;
        uniform vec3 uAt, uAmber, uChalk;
        varying vec3 vColor; varying float vAlpha; varying float vPx;
        void main() {
          float r = length(position.xz);
          vec3 p = uAt + position * uReach;
          p.y += 0.012;
          float age = uTime - uTap;
          float wave = exp(-pow((r - age * 1.5) / 0.09, 2.0)) * exp(-age * 1.1) * step(0.0, age);
          float white = max(1.0 - smoothstep(uCane - 0.02, uCane + 0.02, r), smoothstep(0.86, 0.9, r));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vPx = clamp(0.0135 * uPx / -mv.z, 1.4 * uDpr, 5.0 * uDpr) * (0.86 + aSeed * 0.24 + wave * 0.5);
          gl_PointSize = vPx;
          vColor = mix(uAmber, uChalk, clamp(white * 0.92 + wave * 0.5, 0.0, 1.0));
          vAlpha = uAlpha * (0.62 + 0.38 * white + wave) * (1.0 - smoothstep(0.9, 1.0, r) * 0.6);
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }
  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

const LINES = 5;
const SEG = 90;

/** Five parallel lines along the way to go, and a white arrow at the end. */
export class Trail {
  readonly group = new THREE.Group();
  private position = new Float32Array(LINES * (SEG + 1) * 2 * 3);
  private far = new Float32Array(LINES * (SEG + 1) * 2);
  private geometry = new THREE.BufferGeometry();
  private arrow: THREE.Mesh;
  readonly uniforms = { uTime: { value: 0 }, uAlpha: { value: 1 }, uLength: { value: 1 }, uAmber: { value: AMBER }, uChalk: { value: CHALK } };
  private arrowUniforms = { uChalk: { value: CHALK }, uAlpha: { value: 1 } };

  constructor() {
    const index: number[] = [];
    for (let l = 0; l < LINES; l++)
      for (let i = 0; i < SEG; i++) {
        const a = (l * (SEG + 1) + i) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    this.geometry.setIndex(index);
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("aFar", new THREE.BufferAttribute(this.far, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `attribute float aFar; varying float vFar; void main() { vFar = aFar; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uAlpha, uLength; uniform vec3 uAmber, uChalk; varying float vFar;
        void main() {
          float run = fract(vFar / 2.6 - uTime * 0.55);
          float pulse = smoothstep(0.72, 1.0, run);
          float a = smoothstep(0.0, 0.35, vFar) * uAlpha;
          gl_FragColor = vec4(mix(uAmber * 0.92, uChalk, pulse * 0.4), a);
        }`,
    });
    const mesh = new THREE.Mesh(this.geometry, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    const shape = new THREE.Shape([
      [0.36, 0],
      [0.02, 0.27],
      [0.02, 0.1],
      [-0.34, 0.1],
      [-0.34, -0.1],
      [0.02, -0.1],
      [0.02, -0.27],
    ].map(([x, y]) => new THREE.Vector2(x, y)));
    this.arrow = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.ShaderMaterial({
        uniforms: this.arrowUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: `void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform vec3 uChalk; uniform float uAlpha; void main() { gl_FragColor = vec4(uChalk, uAlpha); }`,
      }),
    );
    this.arrow.rotation.order = "YXZ";
    this.arrow.renderOrder = 5;
    this.arrow.frustumCulled = false;
    this.group.add(mesh, this.arrow);
  }

  set alpha(v: number) {
    this.uniforms.uAlpha.value = v;
    this.arrowUniforms.uAlpha.value = v;
    this.group.visible = v > 0.01;
  }

  /** `path(d)` gives a floor position d metres along; draws from `from` to `to`. */
  draw(path: (d: number) => Spot, from: number, to: number, { gap = 0.075, width = 0.026, y = 0.016, arrow = 1 } = {}) {
    const length = Math.max(0.01, to - from);
    const stop = to - 0.42 * arrow;
    let v = 0;
    const spots = Array.from({ length: SEG + 1 }, (_, i) => path(from + (Math.max(0, stop - from) * i) / SEG));
    // Face along the line actually drawn, which may bend round something.
    for (let i = 0; i <= SEG; i++) {
      const a = spots[Math.max(0, i - 1)];
      const b = spots[Math.min(SEG, i + 1)];
      if (Math.hypot(b.x - a.x, b.z - a.z) > 1e-4) spots[i] = { ...spots[i], yaw: Math.atan2(b.x - a.x, a.z - b.z) };
    }
    for (let l = 0; l < LINES; l++) {
      const side = (l - (LINES - 1) / 2) * gap;
      for (let i = 0; i <= SEG; i++) {
        const p = spots[i];
        const [c, s] = [Math.cos(p.yaw), Math.sin(p.yaw)];
        for (const e of [-width / 2, width / 2]) {
          this.position[v * 3] = p.x + c * (side + e);
          this.position[v * 3 + 1] = (p.y ?? 0) + y;
          this.position[v * 3 + 2] = p.z + s * (side + e);
          this.far[v++] = (length * i) / SEG;
        }
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.aFar.needsUpdate = true;
    this.uniforms.uLength.value = length;
    const end = path(to);
    this.arrow.position.set(end.x, (end.y ?? 0) + y + 0.004, end.z);
    this.arrow.rotation.set(-Math.PI / 2, Math.PI / 2 - spots[SEG].yaw, 0);
    this.arrow.scale.setScalar(arrow);
  }

  dispose() {
    this.geometry.dispose();
    this.arrow.geometry.dispose();
    for (const o of this.group.children) ((o as THREE.Mesh).material as THREE.Material).dispose();
  }
}
