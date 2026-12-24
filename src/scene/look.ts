/** Colours and small helpers shared by every dotted scene. */
import * as THREE from "three";

/** Shader colours are written straight to the screen, so keep them as plain sRGB numbers. */
export const raw = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return new THREE.Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
export const AMBER = raw("#e0932f");
export const EMBER = raw("#7a4713");
export const CHALK = raw("#ece8df");
export const VOID = "#0b0907";

export const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent easing towards a target. */
export const ease = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

export function makeRenderer(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(new THREE.Color().setStyle(VOID, THREE.LinearSRGBColorSpace), 1);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  return renderer;
}

/** Something solid that hides the dots behind it but is itself invisible. */
export const shadowMaterial = () =>
  new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 6 });

/** Fragment half of every dot: a crisp disc. */
export const DISC = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vPx;
  void main() {
    float d = length(gl_PointCoord - 0.5) * vPx;
    float a = smoothstep(0.5 * vPx, 0.5 * vPx - 1.1, d) * vAlpha;
    if (a < 0.02) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;
