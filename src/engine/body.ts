/** Where frames, steps and headings come from: a real phone, or the practice walker. */
import { rad, wrap } from "./math";

export interface Body {
  readonly kind: "phone" | "practice";
  /** Must be called from a tap: iOS only asks for camera and motion access then. */
  start(): Promise<void>;
  stop(): void;
  /** The latest camera picture, or null while warming up. */
  view(): HTMLVideoElement | HTMLCanvasElement | null;
  /** Radians, clockwise, from wherever the phone was facing at the start. */
  yaw(): number;
  /** Radians the camera looks down. */
  tilt(): number;
  roll(): number;
  height: number;
  /** Total steps so far, including a fraction of the current one. */
  steps(): number;
  /** Compass bearing of the camera, radians clockwise from north, or null when there is none to trust. */
  compass(): number | null;
}

/** Counts footsteps from the phone's accelerometer. */
export class StepCounter {
  count = 0;
  private slow = 9.81;
  private fast = 9.81;
  private armed = false;
  private swing = 1.1;
  private lastAt = -Infinity;
  private period = 0.6;

  /** `a` is total acceleration in m/s², `t` is seconds. Returns true on a step. */
  push(a: number, t: number): boolean {
    this.slow += (a - this.slow) * 0.04;
    this.fast += (a - this.fast) * 0.32;
    const v = this.fast - this.slow;
    const threshold = Math.max(0.55, this.swing * 0.45);
    if (v < -threshold * 0.35) this.armed = true;
    if (this.armed && v > threshold && t - this.lastAt > 0.3) {
      this.armed = false;
      this.swing += (Math.min(4, v * 1.4) - this.swing) * 0.2;
      if (t - this.lastAt < 1.5) this.period += (t - this.lastAt - this.period) * 0.3;
      this.lastAt = t;
      this.count++;
      return true;
    }
    if (t - this.lastAt > 2) this.swing += (1.1 - this.swing) * 0.02;
    return false;
  }

  /** Smooth count: a walker is part-way through the next step between footfalls. */
  at(t: number) {
    const since = t - this.lastAt;
    return this.count + (since < this.period * 1.6 ? Math.min(0.9, since / this.period) * 0.9 : 0);
  }
}

/** Which way the back camera points, from the phone's orientation angles (degrees). */
export function cameraDirection(alpha: number, beta: number, gamma: number) {
  const [a, b, c] = [rad(alpha), rad(beta), rad(gamma)];
  const [ca, sa, cb, sb, cg, sg] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  // Third column of Rz(alpha) Rx(beta) Ry(gamma), negated: the back camera looks along -z.
  const east = -(ca * sg + sa * sb * cg);
  const north = -(sa * sg - ca * sb * cg);
  const up = -(cb * cg);
  // Screen-right in world space tells us how far the phone leans sideways.
  const rightUp = -cb * sg;
  const topUp = sb;
  return { yaw: Math.atan2(east, north), tilt: Math.asin(Math.max(-1, Math.min(1, -up))), roll: Math.atan2(rightUp, Math.abs(topUp)) };
}

/** Held nearly flat or pointing up, a phone's compass no longer says where the camera points. */
const steady = (tilt: number) => tilt > 0.06 && tilt < 1.2;

/** The compass reading from a turn event, in radians, or null. iPhones and Android phones report it differently. */
export function bearingOf(e: { alpha: number | null; beta: number | null; gamma: number | null; absolute?: boolean; webkitCompassHeading?: number; webkitCompassAccuracy?: number }): number | null {
  if (e.alpha === null || e.beta === null || e.gamma === null) return null;
  const d = cameraDirection(e.alpha, e.beta, e.gamma);
  if (!steady(d.tilt)) return null;
  if (typeof e.webkitCompassHeading === "number") return (e.webkitCompassAccuracy ?? 0) < 0 || (e.webkitCompassAccuracy ?? 0) > 50 ? null : wrap(rad(e.webkitCompassHeading));
  return e.absolute ? d.yaw : null;
}

type AskPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

export class PhoneBody implements Body {
  readonly kind = "phone";
  private video = document.createElement("video");
  private stream: MediaStream | null = null;
  private counter = new StepCounter();
  private first: number | null = null;
  private direction = { yaw: 0, tilt: 0.14, roll: 0 };
  private north: { bearing: number; at: number } | null = null;
  /** False on laptops and phones that refuse motion access: then the camera alone tracks progress. */
  moving = false;

  constructor(public height: number) {}

  async start() {
    const asks = [DeviceMotionEvent, DeviceOrientationEvent] as unknown as AskPermission[];
    const allowed = await Promise.all(asks.map((e) => (typeof e?.requestPermission === "function" ? e.requestPermission().catch(() => "denied") : "granted")));
    if (allowed.every((x) => x === "granted")) {
      addEventListener("devicemotion", this.onMotion);
      addEventListener("deviceorientation", this.onTurn);
      addEventListener("deviceorientationabsolute", this.onNorth as EventListener);
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can't open a camera. Try Safari on iPhone or Chrome on Android.");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      throw new Error(
        name === "NotAllowedError"
          ? "Wander needs the camera to see the route. Allow camera access for this site, then try again."
          : name === "NotFoundError"
            ? "No camera found on this device."
            : "The camera didn't start. Close other apps that use it, then try again.",
      );
    }
    this.video.srcObject = this.stream;
    this.video.playsInline = true;
    this.video.muted = true;
    await this.video.play();
  }

  private onMotion = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x === null) return;
    this.moving = true;
    this.counter.push(Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0), e.timeStamp / 1000);
  };

  private onTurn = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const d = cameraDirection(e.alpha, e.beta, e.gamma);
    this.first ??= d.yaw;
    this.direction = d;
    this.onNorth(e);
  };

  private onNorth = (e: DeviceOrientationEvent) => {
    const bearing = bearingOf(e as Parameters<typeof bearingOf>[0]);
    if (bearing !== null) this.north = { bearing, at: performance.now() };
  };

  stop() {
    removeEventListener("devicemotion", this.onMotion);
    removeEventListener("deviceorientation", this.onTurn);
    removeEventListener("deviceorientationabsolute", this.onNorth as EventListener);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.srcObject = null;
  }
  view() {
    return this.video.readyState >= 2 ? this.video : null;
  }
  yaw() {
    return wrap(this.direction.yaw - (this.first ?? this.direction.yaw));
  }
  tilt() {
    return this.direction.tilt;
  }
  roll() {
    return this.direction.roll;
  }
  steps() {
    return this.counter.at(performance.now() / 1000);
  }
  compass() {
    return this.north && performance.now() - this.north.at < 500 ? this.north.bearing : null;
  }
}
