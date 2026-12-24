/**
 * The traveller, drawn with the same dots as the building. The body is a rigged
 * model; every dot rides on its skin, and shade comes from how many dots are
 * drawn, the way a stipple drawing does it.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { rng } from "@/engine/math";
import { CHALK, DISC, ease, mix, shadowMaterial, smooth } from "./look";

/** Brings the model's shoulders to 1.42 m; the head built below makes that 1.74 m tall. */
const SCALE = 1.29;
/** Metres covered by one full loop of the walk animation (two steps). */
const LOOP = 1.42;
const CANE = 1.24;

/** Joint order in the model's skin. */
const J = { hips: 0, spine: 1, chest: 2, neck: 3, head: 4 } as const;

type Part = { geometry: THREE.BufferGeometry; joint: number; ink(x: number, y: number, z: number): number };

/** Reshapes a unit sphere or box in the model's own space: x forward, y left, z up. */
function shape(g: THREE.BufferGeometry, to: (v: THREE.Vector3) => void) {
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    to(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** The model's own head is a stylised block, so it gets a new one, plus a coat collar and a backpack. */
function parts(): Part[] {
  const ball = () => new THREE.SphereGeometry(1, 28, 20).rotateX(Math.PI / 2);
  const head = shape(ball(), (v) => {
    const jaw = Math.max(0, -v.z);
    const back = Math.max(0, -v.x);
    v.set(0.012 + v.x * (0.076 + 0.006 * back) * (1 - 0.16 * jaw) + 0.012 * jaw, v.y * 0.06 * (1 - 0.24 * jaw), 1.253 + v.z * 0.099);
  });
  const ear = (side: number) => shape(ball(), (v) => v.set(0.008 + v.x * 0.013, side * 0.06 + v.y * 0.008, 1.245 + v.z * 0.022));
  const neck = shape(new THREE.CylinderGeometry(0.036, 0.046, 0.1, 18, 4, true).rotateX(Math.PI / 2), (v) => v.set(v.x + 0.002, v.y, v.z + 1.15));
  const collar = shape(new THREE.TorusGeometry(0.056, 0.019, 10, 28), (v) => v.set(v.x * 1.05 - 0.004, v.y * 1.12, 1.128 + v.z * 1.5 - v.x * 0.16));
  const pack = shape(new THREE.BoxGeometry(2, 2, 2, 10, 12, 14), (v) => {
    // Superellipsoid: a box with soft corners.
    v.multiplyScalar(Math.pow(v.x ** 4 + v.y ** 4 + v.z ** 4, -0.25));
    v.set(-0.158 + v.x * 0.06 * (1 - 0.2 * v.z), v.y * 0.108, 0.945 + v.z * 0.158);
  });
  // Hairline runs from the brow over the ears to the nape.
  const hair = (x: number, _y: number, z: number) => (z > 1.262 + Math.max(0, x) * 0.55 || (x < -0.012 && z > 1.192) ? 0.62 : 1);
  return [
    { geometry: head, joint: J.head, ink: hair },
    { geometry: ear(1), joint: J.head, ink: () => 1 },
    { geometry: ear(-1), joint: J.head, ink: () => 1 },
    { geometry: neck, joint: J.neck, ink: () => 0.85 },
    { geometry: collar, joint: J.chest, ink: () => 1 },
    { geometry: pack, joint: J.chest, ink: (_x, y, z) => (Math.abs(z - 0.99) < 0.008 || Math.abs(y) > 0.1 ? 0.32 : z > 0.99 ? 0.95 : 0.78) },
  ];
}

/** Smooth normals, joining vertices that sit in the same place. */
function normals(pos: Float32Array, nor: Float32Array, index: number[], count: number) {
  const sum = new Map<string, THREE.Vector3>();
  const id = (i: number) => `${pos[i * 3].toFixed(3)},${pos[i * 3 + 1].toFixed(3)},${pos[i * 3 + 2].toFixed(3)}`;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < index.length; t += 3) {
    const tri = [index[t], index[t + 1], index[t + 2]];
    if (tri[0] >= count) continue;
    a.fromArray(pos, tri[0] * 3);
    b.fromArray(pos, tri[1] * 3).sub(a);
    c.fromArray(pos, tri[2] * 3).sub(a);
    const n = b.clone().cross(c);
    for (const i of tri) (sum.get(id(i)) ?? sum.set(id(i), new THREE.Vector3()).get(id(i))!).add(n);
  }
  for (let i = 0; i < count; i++) sum.get(id(i))?.clone().normalize().toArray(nor, i * 3);
}

const VERTEX = /* glsl */ `
  attribute vec3 aNormal;
  attribute vec4 aJoints, aWeights;
  attribute vec2 aInk; // rank, paint
  uniform mat4 uBones[19];
  uniform mat4 uBind;
  uniform float uPx, uDpr, uTime, uLoose, uAlpha, uRoom;
  uniform vec3 uKey, uChalk;
  varying vec3 vColor; varying float vAlpha; varying float vPx;
  void main() {
    mat4 skin = uBones[int(aJoints.x + .5)] * aWeights.x + uBones[int(aJoints.y + .5)] * aWeights.y + uBones[int(aJoints.z + .5)] * aWeights.z + uBones[int(aJoints.w + .5)] * aWeights.w;
    mat4 m = skin * uBind;
    vec3 p = (m * vec4(position, 1.0)).xyz;
    vec3 n = normalize(mat3(m) * aNormal);
    vec3 eye = normalize(cameraPosition - p);
    float rank = aInk.x;
    float key = max(dot(n, uKey), 0.0);
    float rim = pow(1.0 - max(dot(n, eye), 0.0), 2.5);
    float tone = aInk.y * (0.2 + 0.92 * key + 0.16 * max(n.y, 0.0) + 0.3 * rim);
    float a = rank * 61.0;
    p += vec3(sin(a * 3.0), 0.5 + cos(a * 5.0), sin(a * 7.0)) * uLoose * uLoose * (0.3 + fract(a)) * 0.9;
    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    // Fewer dots when small on screen, so shading survives at any distance.
    float room = clamp(uRoom * pow(uPx / uDpr / -mv.z / 400.0, 2.0), 0.05, 1.0);
    float keep = clamp(tone, 0.03, 1.0) * room;
    float grow = smoothstep(keep + 0.001, keep * 0.8, rank);
    vPx = clamp(0.0076 * uPx / -mv.z, 1.35 * uDpr, 4.2 * uDpr) * grow;
    gl_PointSize = vPx;
    vColor = uChalk * mix(0.5, 1.02, smoothstep(0.08, 0.85, tone));
    vAlpha = uAlpha * (1.0 - uLoose * 0.8);
    if (dot(n, eye) < -0.05 || grow < 0.05 || vAlpha < 0.02) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

type Rig = { shoulder: THREE.Object3D; elbow: THREE.Object3D; wrist: THREE.Object3D; spine: THREE.Object3D; chest: THREE.Object3D; neck: THREE.Object3D };

export class Walker {
  readonly group = new THREE.Group();
  /** Where the cane last touched the floor. */
  readonly tip = new THREE.Vector3();
  readonly uniforms = {
    uBones: { value: new Float32Array(19 * 16) as Float32Array },
    uBind: { value: new THREE.Matrix4() },
    uPx: { value: 900 },
    uDpr: { value: 1 },
    uTime: { value: 0 },
    uLoose: { value: 0 },
    uRoom: { value: 1 },
    uAlpha: { value: 1 },
    uKey: { value: new THREE.Vector3(0, 1, 0) },
    uChalk: { value: CHALK },
  };
  private body = new THREE.Group();
  private mixer!: THREE.AnimationMixer;
  private action!: THREE.AnimationAction;
  private duration = 1;
  private skinned!: THREE.SkinnedMesh;
  private rig!: Rig;
  private cane!: THREE.Mesh;
  private trash: { dispose(): void }[] = [];
  private phase = 0;
  private gait = 0;
  private sweep = 1;
  private beat = 0;
  private hand = new THREE.Vector3();
  private bow = 0;
  private rest: THREE.Quaternion[] | null = null;

  static async load(url = "/figure/walker.glb", dots = 24000): Promise<Walker> {
    const w = new Walker();
    const gltf = await new GLTFLoader().loadAsync(url);
    await w.build(gltf.scene, gltf.animations[0], dots);
    return w;
  }

  private async build(scene: THREE.Object3D, clip: THREE.AnimationClip, dots: number) {
    let mesh!: THREE.SkinnedMesh;
    scene.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh;
    });
    this.skinned = mesh;
    const base = mesh.geometry;
    const extra = parts();
    const n0 = base.attributes.position.count;
    const total = n0 + extra.reduce((n, p) => n + p.geometry.attributes.position.count, 0);
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const ji = new Uint16Array(total * 4);
    const jw = new Float32Array(total * 4);
    const paint = new Float32Array(total);
    const isHead = new Uint8Array(n0);
    for (let i = 0; i < n0; i++) {
      let top = 0;
      for (let c = 0; c < 4; c++) {
        ji[i * 4 + c] = base.attributes.skinIndex.getComponent(i, c);
        jw[i * 4 + c] = base.attributes.skinWeight.getComponent(i, c);
        if (jw[i * 4 + c] > jw[i * 4 + top]) top = c;
      }
      const joint = ji[i * 4 + top];
      const [x, y, z] = [0, 1, 2].map((c) => base.attributes.position.getComponent(i, c));
      isHead[i] = joint === J.head || (joint === J.neck && z > 1.15) ? 1 : 0;
      // A coat: broader shoulders and some thickness.
      const chest = smooth(0.86, 1.04, z) * smooth(0.2, 0.09, Math.abs(y));
      const coat = z > 0.6 && z < 1.13 ? 0.011 : z > 0.1 && z <= 0.6 ? 0.007 : 0;
      const n = [0, 1, 2].map((c) => base.attributes.normal.getComponent(i, c));
      pos.set([x * (1 + 0.1 * chest) + n[0] * coat, y * (1 + 0.24 * chest) + n[1] * coat, z + n[2] * coat], i * 3);
      paint[i] = z < 0.1 ? 0.95 : z < 0.64 ? 0.64 : z < 0.67 ? 0.4 : 0.92;
    }
    const index: number[] = [];
    const bi = base.index!;
    for (let t = 0; t < bi.count; t += 3) {
      const tri = [bi.getX(t), bi.getX(t + 1), bi.getX(t + 2)];
      if (!tri.every((i) => isHead[i])) index.push(...tri);
    }
    normals(pos, nor, index, n0);
    let next = n0;
    for (const { geometry: g, joint, ink } of extra) {
      const p = g.attributes.position;
      const from = next;
      for (let i = 0; i < p.count; i++, next++) {
        pos.set([p.getX(i), p.getY(i), p.getZ(i)], next * 3);
        nor.set([g.attributes.normal.getX(i), g.attributes.normal.getY(i), g.attributes.normal.getZ(i)], next * 3);
        ji[next * 4] = joint;
        jw[next * 4] = 1;
        paint[next] = ink(p.getX(i), p.getY(i), p.getZ(i));
      }
      for (let i = 0; i < g.index!.count; i++) index.push(g.index!.getX(i) + from);
      g.dispose();
    }
    await this.sample({ pos, nor, ji, jw, paint, index }, dots);

    // The solid body, a little inside its own dots, so the hallway behind stays hidden.
    const solid = new THREE.BufferGeometry();
    const inner = pos.map((v, i) => v - nor[i] * 0.004);
    solid.setAttribute("position", new THREE.BufferAttribute(inner, 3));
    solid.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    solid.setAttribute("skinIndex", new THREE.BufferAttribute(ji, 4));
    solid.setAttribute("skinWeight", new THREE.BufferAttribute(jw, 4));
    solid.setIndex(index);
    (mesh.material as THREE.Material).dispose();
    base.dispose();
    mesh.geometry = solid;
    mesh.material = shadowMaterial();
    mesh.frustumCulled = false;
    mesh.renderOrder = 0;
    this.trash.push(solid, mesh.material);

    // The model faces +z once upright; turn it to face -z, like everything else here.
    scene.rotation.y = Math.PI;
    this.body.add(scene);
    this.body.scale.setScalar(SCALE);
    this.group.add(this.body);
    this.mixer = new THREE.AnimationMixer(scene);
    this.action = this.mixer.clipAction(clip);
    this.action.play();
    this.duration = clip.duration;
    const get = (name: string) => scene.getObjectByName(name)!;
    this.rig = {
      shoulder: get("Skeleton_arm_joint_R"),
      elbow: get("Skeleton_arm_joint_R__2_"),
      wrist: get("Skeleton_arm_joint_R__3_"),
      spine: get("Skeleton_torso_joint_2"),
      chest: get("torso_joint_3"),
      neck: get("Skeleton_neck_joint_1"),
    };

    const tube = new THREE.CylinderGeometry(0.0062, 0.009, 1, 10, 1);
    tube.translate(0, -0.5, 0);
    const white = new THREE.ShaderMaterial({
      uniforms: { uChalk: { value: CHALK }, uAlpha: this.uniforms.uAlpha, uLoose: this.uniforms.uLoose },
      transparent: true,
      vertexShader: `varying float vY; void main() { vY = -position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform vec3 uChalk; uniform float uAlpha, uLoose; varying float vY; void main() { gl_FragColor = vec4(uChalk * mix(1.0, 0.45, step(vY, 0.17)), uAlpha * (1.0 - uLoose)); }`,
    });
    this.cane = new THREE.Mesh(tube, white);
    this.cane.frustumCulled = false;
    this.cane.renderOrder = 6;
    this.group.add(this.cane);
    this.trash.push(tube, white);
  }

  /** Spread dots evenly over the skin, in an order where any prefix is even too. */
  private async sample(m: { pos: Float32Array; nor: Float32Array; ji: Uint16Array; jw: Float32Array; paint: Float32Array; index: number[] }, count: number) {
    const random = rng(21);
    const tris = m.index.length / 3;
    const sum = new Float32Array(tris);
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let total = 0;
    for (let t = 0; t < tris; t++) {
      a.fromArray(m.pos, m.index[t * 3] * 3);
      b.fromArray(m.pos, m.index[t * 3 + 1] * 3).sub(a);
      c.fromArray(m.pos, m.index[t * 3 + 2] * 3).sub(a);
      sum[t] = total += b.cross(c).length() / 2;
    }
    const pick = () => {
      const want = random() * total;
      let lo = 0;
      let hi = tris - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sum[mid] < want) lo = mid + 1;
        else hi = mid;
      }
      let u = random();
      let v = random();
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const i = m.index[lo * 3];
      const j = m.index[lo * 3 + 1];
      const k = m.index[lo * 3 + 2];
      const w = 1 - u - v;
      return { i, j, k, u, v, w, p: [0, 1, 2].map((d) => m.pos[i * 3 + d] * w + m.pos[j * 3 + d] * u + m.pos[k * 3 + d] * v) };
    };
    const cell = Math.sqrt(total / count) * 1.2;
    const grid = new Map<number, number[]>();
    const key = (x: number, y: number, z: number) => (x + 512) * 1048576 + (y + 512) * 1024 + (z + 512);
    const placed = new Float32Array(count * 3);
    const nearest = (p: number[], n: number) => {
      let best = 9;
      const test = (q: number) => (best = Math.min(best, (placed[q * 3] - p[0]) ** 2 + (placed[q * 3 + 1] - p[1]) ** 2 + (placed[q * 3 + 2] - p[2]) ** 2));
      if (n < 300) {
        for (let q = 0; q < n; q++) test(q);
        return best;
      }
      const [x, y, z] = p.map((v) => Math.floor(v / cell));
      for (let ring = 0; ring < 9; ring++) {
        if (ring > 0 && best < ((ring - 1) * cell) ** 2) break;
        for (let dz = -ring; dz <= ring; dz++)
          for (let dy = -ring; dy <= ring; dy++)
            for (let dx = -ring; dx <= ring; dx++) if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) === ring) grid.get(key(x + dx, y + dy, z + dz))?.forEach(test);
      }
      return best;
    };
    const normal = new Float32Array(count * 3);
    const joints = new Uint8Array(count * 4);
    const weights = new Float32Array(count * 4);
    const ink = new Float32Array(count * 2);
    let since = performance.now();
    for (let n = 0; n < count; n++) {
      // Hand the page back every few milliseconds so scrolling stays smooth while this runs.
      if (n % 64 === 0 && performance.now() - since > 9) {
        await new Promise((r) => setTimeout(r));
        since = performance.now();
      }
      let best = pick();
      let far = nearest(best.p, n);
      for (let k = 0; k < 5; k++) {
        const q = pick();
        const d = nearest(q.p, n);
        if (d > far) [best, far] = [q, d];
      }
      placed.set(best.p, n * 3);
      const id = key(...(best.p.map((v) => Math.floor(v / cell)) as [number, number, number]));
      const near = grid.get(id);
      if (near) near.push(n);
      else grid.set(id, [n]);
      const { i, j, k, u, v, w } = best;
      const len = Math.hypot(...[0, 1, 2].map((d) => m.nor[i * 3 + d] * w + m.nor[j * 3 + d] * u + m.nor[k * 3 + d] * v)) || 1;
      for (let d = 0; d < 3; d++) normal[n * 3 + d] = (m.nor[i * 3 + d] * w + m.nor[j * 3 + d] * u + m.nor[k * 3 + d] * v) / len;
      // Skin weights come from the nearest corner: at this size nobody can tell.
      const corner = w >= u && w >= v ? i : u >= v ? j : k;
      for (let d = 0; d < 4; d++) {
        joints[n * 4 + d] = m.ji[corner * 4 + d];
        weights[n * 4 + d] = m.jw[corner * 4 + d];
      }
      ink[n * 2] = n / count;
      ink[n * 2 + 1] = m.paint[corner];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(placed, 3));
    g.setAttribute("aNormal", new THREE.BufferAttribute(normal, 3));
    g.setAttribute("aJoints", new THREE.BufferAttribute(joints, 4));
    g.setAttribute("aWeights", new THREE.BufferAttribute(weights, 4));
    g.setAttribute("aInk", new THREE.BufferAttribute(ink, 2));
    const material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: DISC, uniforms: this.uniforms, transparent: true, depthWrite: false });
    const points = new THREE.Points(g, material);
    points.frustumCulled = false;
    points.renderOrder = 5;
    this.group.add(points);
    this.trash.push(g, material);
  }

  /** Bend a two-bone arm so the wrist lands on `target`. */
  private reach(target: THREE.Vector3, pole: THREE.Vector3) {
    const { shoulder, elbow, wrist } = this.rig;
    const [s, e, w] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    shoulder.getWorldPosition(s);
    elbow.getWorldPosition(e);
    wrist.getWorldPosition(w);
    const upper = s.distanceTo(e);
    const lower = e.distanceTo(w);
    const to = target.clone().sub(s);
    const d = Math.min(to.length(), (upper + lower) * 0.985);
    to.normalize();
    const along = (upper * upper + d * d - lower * lower) / (2 * d);
    const out = Math.sqrt(Math.max(0, upper * upper - along * along));
    const side = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
    const bend = s.clone().addScaledVector(to, along).addScaledVector(side, out);
    const aim = (bone: THREE.Object3D, from: THREE.Vector3, was: THREE.Vector3, want: THREE.Vector3) => {
      const q = new THREE.Quaternion().setFromUnitVectors(was.clone().sub(from).normalize(), want.clone().sub(from).normalize());
      const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
      bone.quaternion.copy(bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
      bone.updateMatrixWorld(true);
    };
    aim(shoulder, s, e, bend);
    elbow.getWorldPosition(e);
    wrist.getWorldPosition(w);
    aim(elbow, e, w, s.clone().addScaledVector(to, d));
  }

  /**
   * Move to a spot on the floor. `moved` is metres walked since the last call.
   * Returns true at the moment the cane taps.
   */
  update(dt: number, at: { x: number; z: number; yaw: number }, moved: number, { bow = 0, still = false } = {}): boolean {
    this.group.position.set(at.x, 0, at.z);
    this.group.rotation.y = -at.yaw;
    this.phase = (((this.phase + moved / LOOP) % 1) + 1) % 1;
    const walking = Math.abs(moved) / Math.max(dt, 1e-3) > 0.12;
    this.gait = ease(this.gait, walking ? 1 : 0, 5, dt);
    // Standing still settles on the moment where the feet pass each other.
    const rest = this.phase < 0.5 ? 0.21 : 0.71;
    const pose = mix(rest, this.phase, smooth(0, 1, this.gait));
    // The mixer only writes a joint when its animated value changes, so undo last frame's own adjustments first.
    const bent = [this.rig.spine, this.rig.neck, this.rig.shoulder, this.rig.elbow];
    this.rest?.forEach((q, i) => bent[i].quaternion.copy(q));
    this.action.time = pose * this.duration;
    this.mixer.update(0);
    this.rest = bent.map((b) => b.quaternion.clone());
    this.bow = ease(this.bow, bow, 6, dt);
    const lean = (bone: THREE.Object3D, amount: number) => {
      const right = new THREE.Vector3(Math.cos(at.yaw), 0, Math.sin(at.yaw));
      const q = new THREE.Quaternion().setFromAxisAngle(right, -amount);
      bone.updateWorldMatrix(true, false);
      const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
      bone.quaternion.copy(bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
    };
    lean(this.rig.spine, 0.05 + this.bow * 0.62);
    this.group.updateMatrixWorld(true);
    lean(this.rig.neck, 0.12 + this.bow * 0.35);
    this.group.updateMatrixWorld(true);

    // The cane swings to the side opposite the leading foot and taps as it lands.
    let tapped = false;
    const before = this.beat;
    this.beat += still ? 0 : walking ? Math.abs(moved) / (LOOP / 2) : dt * 0.55;
    if (Math.floor(before) !== Math.floor(this.beat)) {
      this.sweep = -this.sweep;
      tapped = true;
    }
    const t = this.beat % 1;
    const swing = this.sweep * Math.cos(Math.PI * smooth(0.06, 0.96, t));
    const lift = Math.sin(Math.PI * smooth(0.06, 0.96, t)) * 0.035;
    const world = (right: number, up: number, ahead: number) => {
      const [c, s] = [Math.cos(at.yaw), Math.sin(at.yaw)];
      return new THREE.Vector3(at.x + c * right + s * ahead, up, at.z + s * right - c * ahead);
    };
    const hand = world(0.14 + swing * 0.05, 1.0 - this.bow * 0.16, 0.33 + this.bow * 0.1);
    this.hand.copy(hand);
    this.reach(hand, world(0.75, 0.55, -0.55).sub(world(0, 1.2, 0)).normalize());
    const wrist = this.rig.wrist.getWorldPosition(new THREE.Vector3());
    const reach = Math.sqrt(Math.max(0.2, CANE ** 2 - wrist.y ** 2)) + 0.05;
    const tip = world(0.16 + swing * 0.42, 0.012 + lift, 0.36 + reach * Math.cos(swing * 0.35));
    if (tapped) this.tip.copy(tip).setY(0.01);
    this.cane.position.copy(this.group.worldToLocal(wrist.clone()));
    const local = this.group.worldToLocal(tip.clone()).sub(this.cane.position);
    this.cane.scale.set(1, local.length(), 1);
    this.cane.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), local.normalize());

    this.group.updateMatrixWorld(true);
    this.skinned.skeleton.update();
    this.uniforms.uBones.value = this.skinned.skeleton.boneMatrices as Float32Array;
    this.uniforms.uBind.value.copy(this.skinned.bindMatrix);
    return tapped;
  }

  /** Light from above and behind the shoulder nearest the camera. */
  light(yaw: number) {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const [right, up, ahead] = [-0.55, 0.62, -0.56];
    this.uniforms.uKey.value.set(c * right + s * ahead, up, s * right - c * ahead).normalize();
  }

  dispose() {
    for (const t of this.trash) t.dispose();
  }
}
