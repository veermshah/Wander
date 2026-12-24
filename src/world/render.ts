/** Renders the building as an ordinary lit interior: what a phone camera would see on the practice walk. */
import * as THREE from "three";
import { HALLWAY, type Box, type Paint, type Slab, type World } from "./building";

const COLORS: Record<Paint, string> = {
  wall: "#cfc8ba",
  wallB: "#b9c4c4",
  wallC: "#d6c3a4",
  floor: "#8d8a84",
  ceiling: "#dedbd3",
  trim: "#6b6257",
  doorOak: "#9a6b3f",
  doorBlue: "#3f5f7d",
  doorGreen: "#4d6b52",
  doorRed: "#8c3b32",
  dark: "#14120f",
  metal: "#7f868a",
  steel: "#b4b9bb",
  light: "#fffaf0",
  paper: "#f2efe6",
  cork: "#a9835a",
  plate: "#24323d",
  leaf: "#3e6335",
  pot: "#8a5a44",
  seat: "#5b4636",
  red: "#c22d22",
  glass: "#9fb7c6",
  yellow: "#d9a323",
  wallD: "#c3cbbd",
  wallE: "#d9d0c6",
  wood: "#a47a50",
  carpet: "#a39a8f",
  tile: "#c8cccb",
  sofa: "#52667a",
  linen: "#e6e1d6",
  blanket: "#7d4b3e",
  white: "#eeece6",
  black: "#1d1c1b",
  counter: "#46423d",
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

function toTexture(c: HTMLCanvasElement, repeat?: [number, number]) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}

/** Plaster, terrazzo, tile, floorboards or carpet. */
function surface(base: string, kind: "plaster" | Slab["kind"], seed: number) {
  const [c, g] = canvas(512, 512);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  const speck = (n: number, max: number, alpha: number) => {
    for (let i = 0; i < n; i++) {
      const v = r();
      g.fillStyle = v > 0.5 ? `rgba(255,250,240,${alpha * r()})` : `rgba(30,24,18,${alpha * r()})`;
      const s = 0.5 + r() * max;
      g.fillRect(r() * 512, r() * 512, s, s);
    }
  };
  if (kind === "terrazzo") {
    speck(5200, 5, 0.42);
    g.strokeStyle = "rgba(30,26,20,.38)";
    g.lineWidth = 2.5;
    g.strokeRect(0, 0, 512, 512);
  } else if (kind === "tile") {
    speck(2600, 2, 0.25);
    g.strokeStyle = "rgba(60,54,46,.55)";
    g.lineWidth = 5;
    g.strokeRect(0, 0, 512, 512);
  } else if (kind === "wood") {
    for (let i = 0; i < 6; i++) {
      const x = (i * 512) / 6;
      g.fillStyle = `rgba(${r() > 0.5 ? "255,230,190" : "40,22,8"},${0.05 + r() * 0.14})`;
      g.fillRect(x, 0, 512 / 6, 512);
      for (let k = 0; k < 26; k++) {
        g.fillStyle = `rgba(40,22,8,${r() * 0.14})`;
        g.fillRect(x + r() * 80, r() * 400, 1 + r() * 2, 60 + r() * 200);
      }
      g.fillStyle = "rgba(24,13,5,.6)";
      g.fillRect(x, 0, 2.5, 512);
      g.fillRect(x, r() * 512, 512 / 6, 2.5);
    }
  } else if (kind === "carpet") {
    speck(16000, 3, 0.26);
  } else {
    speck(3000, 3, 0.09);
    for (let i = 0; i < 7; i++) {
      g.strokeStyle = `rgba(40,30,22,${0.04 + r() * 0.1})`;
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      const x = r() * 512;
      const y = 300 + r() * 200;
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 160, y + (r() - 0.5) * 24);
      g.stroke();
    }
  }
  return c;
}

function labelTexture(label: string, paint: Paint, aspect: number) {
  const w = 512;
  const h = Math.max(64, Math.round(w / aspect));
  const [c, g] = canvas(w, h);
  const r = rng(hash(label + paint));
  g.fillStyle = COLORS[paint];
  g.fillRect(0, 0, w, h);
  if (label === "door") {
    for (let i = 0; i < 130; i++) {
      g.fillStyle = `rgba(20,12,6,${r() * 0.12})`;
      g.fillRect(r() * w, 0, 1 + r() * 4, h);
    }
    g.fillStyle = "rgba(12,16,20,.8)";
    g.fillRect(w * 0.62, h * 0.16, w * 0.16, h * 0.3);
    g.fillStyle = "rgba(190,190,185,.7)";
    g.fillRect(0, h * 0.9, w, h * 0.1);
  } else if (label.startsWith("board:")) {
    for (let i = 0; i < 16; i++) {
      const pw = 50 + r() * 76;
      const ph = 60 + r() * 84;
      g.save();
      g.translate(20 + r() * (w - pw - 40), 14 + r() * (h - ph - 28));
      g.rotate((r() - 0.5) * 0.16);
      g.fillStyle = ["#f4f0e4", "#e8d25c", "#d86f4c", "#7fb0c9", "#f7f7f2", "#9dbb74"][Math.floor(r() * 6)];
      g.fillRect(0, 0, pw, ph);
      g.fillStyle = "rgba(30,30,30,.7)";
      for (let y = 14; y < ph - 10; y += 11) g.fillRect(8, y, (pw - 16) * (0.4 + r() * 0.6), 3);
      g.restore();
    }
  } else if (label === "window") {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#d9ecf7");
    sky.addColorStop(0.62, "#f3f1e2");
    sky.addColorStop(0.63, "#7f9470");
    sky.addColorStop(1, "#56694a");
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#5e564b";
    g.fillRect(w / 2 - 6, 0, 12, h);
    g.fillRect(0, h / 2 - 6, w, 12);
  } else if (label === "tv") {
    const glow = g.createLinearGradient(0, 0, w, h);
    glow.addColorStop(0, "#23262a");
    glow.addColorStop(1, "#0d0e10");
    g.fillStyle = glow;
    g.fillRect(0, 0, w, h);
  } else if (label === "map" || label === "poster") {
    g.fillStyle = label === "map" ? "#e9ece8" : "#223a4c";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = label === "map" ? "#4a5a63" : "#e0a23c";
    g.lineWidth = 9;
    for (let i = 0; i < 9; i++) g.strokeRect(30 + r() * (w - 180), 24 + r() * (h - 150), 50 + r() * 120, 30 + r() * 100);
  } else {
    g.fillStyle = "#f5efe2";
    g.font = `700 ${Math.min(h * 0.6, (w / Math.max(2, label.length)) * 1.35)}px "Atkinson Hyperlegible Next", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(label, w / 2, h / 2 + 4);
  }
  return toTexture(c);
}

export type BuildingVariant = {
  /** 1 is a normal day; lower is dimmer, warmer evening light. */
  daylight?: number;
  /** Put the chair and the low beam in the way. */
  obstacles?: boolean;
};

export function createBuilding({ daylight = 1, obstacles = false }: BuildingVariant = {}, world: World = HALLWAY) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0c0b0a");
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const disposables: { dispose(): void }[] = [];

  const plain = (paint: Paint) => {
    let m = materials.get(paint);
    if (!m) {
      const metal = paint === "steel" || paint === "metal";
      m = new THREE.MeshStandardMaterial({
        color: COLORS[paint],
        roughness: metal ? 0.42 : 0.82,
        metalness: metal ? 0.35 : 0,
      });
      if (paint === "light") {
        m.emissive.set("#fff3dc");
        m.emissiveIntensity = 1.5 * daylight;
      }
      materials.set(paint, m);
      disposables.push(m);
    }
    return m;
  };
  const textured = (c: HTMLCanvasElement, repeat: [number, number], roughness = 0.88) => {
    const map = toTexture(c, repeat);
    const m = new THREE.MeshStandardMaterial({ map, roughness });
    disposables.push(map, m);
    return m;
  };

  const add = (b: Box, material: THREE.Material | THREE.Material[]) => {
    const geometry =
      b.shape === "ball" ? new THREE.IcosahedronGeometry(0.5, 3) : new THREE.BoxGeometry(b.size[0], b.size[1], b.size[2]);
    if (b.shape === "ball") {
      const p = geometry.attributes.position as THREE.BufferAttribute;
      const r = rng(hash(b.at.join()));
      for (let i = 0; i < p.count; i++) {
        const k = 0.72 + r() * 0.5;
        p.setXYZ(i, p.getX(i) * b.size[0] * k, p.getY(i) * b.size[1] * k, p.getZ(i) * b.size[2] * k);
      }
      geometry.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...b.at);
    mesh.rotation.y = b.rotY;
    mesh.rotation.x = b.rotX ?? 0;
    scene.add(mesh);
    disposables.push(geometry);
    return mesh;
  };

  world.shell.forEach((b, i) => {
    add(b, textured(surface(COLORS[b.paint], "plaster", 11 + i), [b.size[0] / 2.4, b.size[1] / 2.4]));
  });
  const covers = {
    terrazzo: { c: surface(COLORS.floor, "terrazzo", 3), each: 0.9, rough: 0.5 },
    tile: { c: surface(COLORS.ceiling, "tile", 5), each: 0.65, rough: 0.95 },
    wood: { c: surface(COLORS.wood, "wood", 7), each: 0.72, rough: 0.55 },
    carpet: { c: surface(COLORS.carpet, "carpet", 9), each: 0.8, rough: 1 },
  };
  for (const { rect, y, kind } of world.slabs) {
    const [x0, z0, x1, z1] = rect;
    const [w, d] = [x1 - x0, z1 - z0];
    const { c, each, rough } = covers[kind];
    // A slab hangs below a floor and sits above a ceiling, so either way its face is at y.
    const up = kind === "tile" ? 0.02 : -0.02;
    add({ at: [(x0 + x1) / 2, y + up, (z0 + z1) / 2], size: [w, 0.04, d], rotY: 0, paint: "floor" }, textured(c, [w / each, d / each], rough));
  }
  const things = obstacles ? [...world.fixtures, ...world.clutter] : world.fixtures;
  for (const b of things) {
    if (!b.label) {
      add(b, plain(b.paint));
      continue;
    }
    const map = labelTexture(b.label, b.paint, b.size[0] / b.size[1]);
    const face = new THREE.MeshStandardMaterial({ map, roughness: 0.7 });
    if (b.label === "window") {
      face.emissiveMap = map;
      face.emissive.set("#ffffff");
      face.emissiveIntensity = 0.85 * daylight;
    }
    disposables.push(map, face);
    const side = plain(b.paint);
    // +z of a wall box looks into the hallway.
    add(b, [side, side, side, side, face, side]);
  }

  scene.add(new THREE.HemisphereLight("#fff6e6", "#6b6257", 0.62 * daylight + 0.12));
  for (const at of world.lamps) {
    const lamp = new THREE.PointLight(daylight > 0.7 ? "#fff2dd" : "#ffcf94", 5.4 * daylight, 8.5, 1.7);
    lamp.position.set(...at);
    scene.add(lamp);
  }

  return {
    scene,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/** Field of view of the main camera on a typical phone, held upright, cropped to 3:4. */
export const CAMERA_FOV = 66;
export const VIEW_W = 378;
export const VIEW_H = 504;

export type Pose = { x: number; z: number; yaw: number; /** Camera height above the ground floor. */ height?: number; pitch?: number; roll?: number };

/** A pretend phone camera inside the building. */
export class SimCamera {
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private camera = new THREE.PerspectiveCamera(CAMERA_FOV, VIEW_W / VIEW_H, 0.05, 60);
  private building: ReturnType<typeof createBuilding>;

  constructor(
    variant?: BuildingVariant,
    private world: World = HALLWAY,
  ) {
    this.canvas = document.createElement("canvas");
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(VIEW_W, VIEW_H, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.building = createBuilding(variant, world);
    this.camera.rotation.order = "YXZ";
  }

  setVariant(variant: BuildingVariant) {
    this.building.dispose();
    this.building = createBuilding(variant, this.world);
  }

  render(p: Pose) {
    this.camera.position.set(p.x, p.height ?? 1.32, p.z);
    this.camera.rotation.set(p.pitch ?? -0.14, -p.yaw, p.roll ?? 0);
    this.renderer.render(this.building.scene, this.camera);
    return this.canvas;
  }

  dispose() {
    this.building.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
