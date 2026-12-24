/** A recorded route seen from above: the dots measured on the way, the path, and its landmarks. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Route } from "@/engine/types";
import { Trail } from "./floor";
import { Line } from "./line";
import { AMBER, DISC, ease, EMBER, makeRenderer } from "./look";

export type MapFrame = { id: string; x: number; y: number; on: boolean }[];

export class MapScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600);
  private controls: OrbitControls;
  private trail = new Trail();
  private points: THREE.Points;
  private line: Line;
  private uniforms = { uPx: { value: 900 }, uDpr: { value: 1 }, uDrawn: { value: 0 }, uAmber: { value: AMBER }, uEmber: { value: EMBER } };
  private raf = 0;
  private last = 0;
  private time = 0;
  private drawn = 0;
  private size = { w: 1, h: 1 };
  private centre = new THREE.Vector3();
  private radius = 5;
  onFrame: ((f: MapFrame) => void) | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private route: Route,
    private still: boolean,
  ) {
    this.renderer = makeRenderer(canvas);
    this.line = new Line(route);
    const n = route.shade.length;
    const position = new Float32Array(n * 3);
    const ink = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      position.set([route.cloud[i * 3] / 100, route.cloud[i * 3 + 1] / 100, route.cloud[i * 3 + 2] / 100], i * 3);
      ink[i * 2] = route.shade[i] / 255;
      // Dots were stored in walking order, so they can appear in that order too.
      ink[i * 2 + 1] = (i / n) * route.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(position, 3));
    g.setAttribute("aInk", new THREE.BufferAttribute(ink, 2));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        fragmentShader: DISC,
        vertexShader: /* glsl */ `
          attribute vec2 aInk;
          uniform float uPx, uDpr, uDrawn;
          uniform vec3 uAmber, uEmber;
          varying vec3 vColor; varying float vAlpha; varying float vPx;
          void main() {
            vec4 mv = viewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            // No lid: the ceiling would hide the route.
            float lid = 1.0 - smoothstep(1.9, 2.2, position.y);
            vPx = clamp(0.06 * uPx / -mv.z, 1.4 * uDpr, 3.6 * uDpr);
            gl_PointSize = vPx;
            vColor = mix(uEmber, uAmber, clamp(aInk.x * 0.7 + position.y * 0.3, 0.0, 1.0));
            vAlpha = lid * mix(0.7, 1.0, aInk.x) * smoothstep(uDrawn + 1.0, uDrawn - 1.5, aInk.y);
            if (vAlpha < 0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }`,
      }),
    );
    this.points.frustumCulled = false;
    this.scene.add(this.points, this.trail.group);

    const b = this.line.box;
    this.centre.set((b.x0 + b.x1) / 2, 0, (b.z0 + b.z1) / 2);
    this.radius = Math.max(4, Math.hypot(b.x1 - b.x0, b.z1 - b.z0) / 2 + 2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = 1.35;
    this.controls.enableDamping = true;
    this.controls.autoRotate = !still;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.target.copy(this.centre);
    this.controls.addEventListener("start", this.hold);
    this.resize();
    this.camera.position.set(this.centre.x + this.far * 0.3, this.far * 0.82, this.centre.z + this.far * 0.5);
    if (still) this.drawn = route.length;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private hold = () => {
    this.controls.autoRotate = false;
  };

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
    this.uniforms.uDpr.value = dpr;
    this.uniforms.uPx.value = (h / (2 * Math.tan((this.camera.fov * Math.PI) / 360))) * dpr;
    this.controls.minDistance = 4;
    this.controls.maxDistance = this.far * 1.6;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    this.drawn = ease(this.drawn, this.route.length + 1.6, 1.5, dt);
    this.uniforms.uDrawn.value = this.drawn;
    // Line widths follow the size of the route, so it reads the same for ten metres or two hundred.
    const k = Math.min(3, Math.max(0.8, this.camera.position.distanceTo(this.controls.target) / 16));
    this.trail.uniforms.uTime.value = this.still ? 0 : this.time;
    const end = Math.min(this.route.length, this.drawn);
    if (end > 1) this.trail.draw((d) => this.line.at(d), 0, end, { gap: 0.09 * k, width: 0.045 * k, y: 0.05, arrow: 1.5 * k });
    this.trail.alpha = end > 1 ? 1 : 0;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (this.onFrame) {
      const v = new THREE.Vector3();
      const spot = (id: string, s: number, side: number) => {
        const p = this.line.at(s);
        v.set(p.x + Math.cos(p.yaw) * side, 0.4, p.z + Math.sin(p.yaw) * side).project(this.camera);
        return { id, x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, on: v.z < 1 && this.drawn > s };
      };
      this.onFrame([
        spot("start", 0, 0),
        ...this.route.landmarks.map((l) => spot(l.id, l.s, l.side === "left" ? -1.2 : l.side === "right" ? 1.2 : 0)),
        spot("end", this.route.length, 0),
      ]);
    }
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.trail.dispose();
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
