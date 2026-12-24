/** Preferences, kept in this browser. */
import type { VoiceMode } from "./voice";

export type Settings = {
  /** The traveller's height in centimetres; the phone is assumed to be at chest height. */
  height: number;
  voice: VoiceMode;
  /** Words per minute relative to normal speech. */
  rate: number;
  ticks: boolean;
};
const KEY = "wander:settings";
export const DEFAULTS: Settings = { height: 173, voice: "speak", rate: 1.1, ticks: true };

function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    return {
      height: typeof raw.height === "number" && raw.height >= 110 && raw.height <= 215 ? raw.height : DEFAULTS.height,
      voice: raw.voice === "screenreader" || raw.voice === "silent" ? raw.voice : "speak",
      rate: typeof raw.rate === "number" && raw.rate >= 0.7 && raw.rate <= 2.5 ? raw.rate : DEFAULTS.rate,
      ticks: raw.ticks !== false,
    };
  } catch {
    return DEFAULTS;
  }
}
let current: Settings | null = null;
const listeners = new Set<() => void>();
export const settings = {
  get: () => (current ??= loadSettings()),
  subscribe: (f: () => void) => {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};

export function saveSettings(s: Settings) {
  current = s;
  listeners.forEach((f) => f());
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private browsing can refuse storage; the choice still holds for this visit.
  }
}
export const phoneHeight = (s: Settings) => (s.height * 0.755) / 100;
