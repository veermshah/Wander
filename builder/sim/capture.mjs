/**
 * Walks a pretend phone through the simulated two-storey house and writes a scan
 * in exactly the format the iPhone app uploads (docs/scan-format.md), so the
 * builder can be tested end to end against a house whose shape is known.
 *
 *   npm run dev                                  (in another terminal)
 *   node builder/sim/capture.mjs <out folder> [--walk tour|test] [--drift 0.0] [--light 1]
 */
import { deflateRawSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const out = args[0];
if (!out || out.startsWith("--")) throw new Error("Say where to write the scan.");
const flag = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const walk = flag("walk", "tour");
const drift = Number(flag("drift", "0"));
const light = Number(flag("light", "1"));
const seed = Number(flag("seed", walk === "tour" ? "1" : "2"));

const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--enable-gpu", "--use-angle=metal", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", (e) => console.error(String(e).slice(0, 400)));
await page.goto((process.env.BASE ?? "http://localhost:4310") + "/lab", { waitUntil: "load" });
await page.waitForFunction(() => window.lab?.house && window.lab?.THREE, null, { timeout: 120000 });

const plan = await page.evaluate(
  ({ walk, light, seed }) => {
    const { THREE, createBuilding, house } = window.lab;
    let s = seed * 7919;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const [W, H, DW, DH] = [1440, 1080, 256, 192];
    // The main camera of a recent iPhone as ARKit reports it, scaled to 1440 wide.
    const F = 1072;
    const canvas = document.createElement("canvas");
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const { scene } = createBuilding({ daylight: light }, house.HOUSE);
    const camera = new THREE.PerspectiveCamera((2 * Math.atan(H / 2 / F) * 180) / Math.PI, W / H, 0.05, 60);
    const target = new THREE.WebGLRenderTarget(DW, DH, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const depthMaterial = new THREE.ShaderMaterial({
      vertexShader: "varying float z; void main(){ vec4 p = modelViewMatrix*vec4(position,1.); z = -p.z; gl_Position = projectionMatrix*p; }",
      fragmentShader: "varying float z; void main(){ gl_FragColor = vec4(z,0.,0.,1.); }",
    });

    const stops = walk === "tour" ? house.TOUR : house.through("bedroom", "living", "office", "kitchen", "bathroom", "front");
    const { samples, reached } = house.walkThrough(stops);
    const poses = [];
    const put = (x, y, z, yaw, pitch, roll, t) => poses.push({ x, y, z, yaw, pitch, roll, t });
    const tall = walk === "tour" ? 1.45 : 1.3;
    const last = { x: 1e9, y: 0, z: 0, yaw: 0, pitch: 0 };
    let t = 0;
    const consider = (x, y, z, yaw, pitch) => {
      const moved = Math.hypot(x - last.x, y - last.y, z - last.z);
      const turned = Math.hypot(Math.atan2(Math.sin(yaw - last.yaw), Math.cos(yaw - last.yaw)), pitch - last.pitch);
      if (moved < 0.22 && turned < 0.21) return;
      Object.assign(last, { x, y, z, yaw, pitch });
      put(x, y, z, yaw, pitch, (rnd() - 0.5) * 0.12, t);
    };
    const arrivals = [...reached.entries()].map(([p, at]) => ({ p, at }));
    const seen = new Set();
    for (const p of samples) {
      t = p.t;
      const sweep = walk === "tour" ? 0.75 * Math.sin(t * 0.9) : 0.25 * Math.sin(t * 0.7);
      const nod = walk === "tour" ? -0.2 + 0.32 * Math.sin(t * 1.7) : -0.3 + 0.1 * Math.sin(t);
      const bob = 0.03 * Math.sin(p.steps * Math.PI * 2);
      consider(p.x + 0.04 * Math.sin(t), p.y + tall + bob, p.z, p.yaw + sweep, nod);
      if (walk !== "tour") continue;
      const here = arrivals.find((a) => !seen.has(a.p) && Math.abs(a.at - p.t) < 0.06);
      if (!here) continue;
      seen.add(here.p);
      // Turn all the way round in each room, looking level, then down, then up.
      if (!["front", "living", "kitchen", "bedroom", "bathroom", "office", "hall2", "land1", "head", "foot"].includes(here.p)) continue;
      for (const pitch of [-0.1, -0.6, 0.4]) for (let k = 0; k < 14; k++) {
        const a = p.yaw + (k / 14) * Math.PI * 2;
        consider(p.x + 0.12 * Math.sin(a), p.y + tall + pitch * 0.15, p.z - 0.12 * Math.cos(a), a, pitch);
      }
    }
    window.sim = {
      poses,
      async shoot(i) {
        const p = poses[i];
        // Upright in the hand, so the sensor lies on its side: ARKit's camera x axis runs down the phone.
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.pitch, -p.yaw, p.roll, "YXZ")).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2));
        camera.position.set(p.x, p.y, p.z);
        camera.quaternion.copy(q);
        camera.updateMatrixWorld();
        renderer.toneMappingExposure = 1.05 * (1 + (rnd() - 0.5) * 0.12);
        scene.overrideMaterial = null;
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.85));
        const jpg = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.readAsDataURL(blob); });
        scene.overrideMaterial = depthMaterial;
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        const px = new Float32Array(DW * DH * 4);
        renderer.readRenderTargetPixels(target, 0, 0, DW, DH, px);
        renderer.setRenderTarget(null);
        const d = new Uint16Array(DW * DH);
        for (let y = 0; y < DH; y++) for (let x = 0; x < DW; x++) {
          const z = px[((DH - 1 - y) * DW + x) * 4];
          const noisy = z * (1 + (rnd() + rnd() - 1) * 0.012);
          d[y * DW + x] = z > 0.2 && z < 5 ? Math.round(noisy * 1000) : 0;
        }
        const bytes = new Uint8Array(d.buffer);
        let bin = "";
        for (let k = 0; k < bytes.length; k += 32768) bin += String.fromCharCode(...bytes.subarray(k, k + 32768));
        return { jpg, depth: btoa(bin), pose: camera.matrixWorld.toArray() };
      },
    };
    return {
      count: poses.length,
      w: W, h: H, f: F, dw: DW, dh: DH,
      times: poses.map((p) => p.t),
      spots: house.NAMED.map(({ place, name }) => { const at = samples.reduce((a, b) => (Math.abs(b.t - reached.get(place)) < Math.abs(a.t - reached.get(place)) ? b : a)); return { name, at: [at.x, at.y + 1.45, at.z] }; }),
    };
  },
  { walk, light, seed },
);

mkdirSync(join(out, "frames"), { recursive: true });
mkdirSync(join(out, "depth"), { recursive: true });
const frames = [];
const truth = [];
// ARKit's own error: a slow wander of the origin, as a random walk.
let r = seed * 104729;
const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const off = { x: 0, y: 0, z: 0, yaw: 0 };
for (let i = 0; i < plan.count; i++) {
  const shot = await page.evaluate((i) => window.sim.shoot(i), i);
  const n = String(i).padStart(5, "0");
  writeFileSync(join(out, "frames", `${n}.jpg`), Buffer.from(shot.jpg, "base64"));
  const mm = new Uint16Array(new Uint8Array(Buffer.from(shot.depth, "base64")).buffer);
  const delta = new Uint16Array(mm.length);
  for (let k = 0; k < mm.length; k++) delta[k] = mm[k] - (k ? mm[k - 1] : 0);
  writeFileSync(join(out, "depth", `${n}.bin`), deflateRawSync(Buffer.from(delta.buffer)));
  off.x += gauss() * drift * 0.02;
  off.y += gauss() * drift * 0.006;
  off.z += gauss() * drift * 0.02;
  off.yaw += gauss() * drift * 0.002;
  const p = shot.pose;
  const [c, s] = [Math.cos(off.yaw), Math.sin(off.yaw)];
  const turn = (x, y, z) => [c * x + s * z, y, -s * x + c * z];
  const pose = [0, 4, 8].flatMap((k) => [...turn(p[k], p[k + 1], p[k + 2]), 0]);
  const at = turn(p[12], p[13], p[14]);
  pose.push(at[0] + off.x, at[1] + off.y, at[2] + off.z, 1);
  truth.push(p);
  frames.push({ t: plan.times[i], image: `frames/${n}.jpg`, depth: `depth/${n}.bin`, w: plan.w, h: plan.h, fx: plan.f, fy: plan.f, cx: plan.w / 2, cy: plan.h / 2, pose, alt: Math.round((p[13] + gauss() * 0.08) * 1000) / 1000 });
  if (i % 100 === 0) console.log(`${i} of ${plan.count}`);
}
writeFileSync(join(out, "scan.json"), JSON.stringify({ version: 1, name: "Simulated house", device: "simulator", createdAt: new Date().toISOString(), depth: { w: plan.dw, h: plan.dh }, frames, spots: plan.spots }));
writeFileSync(join(out, "truth.json"), JSON.stringify(truth));
console.log(`${plan.count} frames in ${out}`);
await browser.close();
