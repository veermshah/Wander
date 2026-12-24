/** Speaking, listening, and the quiet ticks that stand in for a cane tap. */
import { wording, type Cue } from "./guide";

export type VoiceMode = "speak" | "screenreader" | "silent";

export class Voice {
  mode: VoiceMode = "speak";
  rate = 1.1;
  private rank = 0;
  private until = 0;
  private current: Cue | null = null;
  private waiting: { cue: Cue; since: number }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ctx: AudioContext | null = null;
  private lastTick = 0;
  ticks = true;
  /** Every spoken line also goes here, for captions and screen readers. */
  onSay: (text: string, kind: Cue["kind"]) => void = () => {};

  /** Call from a tap so iOS lets later speech play. */
  unlock() {
    if (typeof speechSynthesis !== "undefined") {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      speechSynthesis.speak(u);
    }
    const Audio = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (Audio && !this.ctx) this.ctx = new Audio();
    this.ctx?.resume().catch(() => {});
  }

  /**
   * Speaks now, or as soon as something more urgent has finished. An instruction
   * like "turn right now" must never be lost because a warning was mid-sentence.
   */
  say(cue: Cue) {
    const now = performance.now();
    const talking = now < this.until;
    if (cue.kind === "stop") this.waiting = [];
    if (talking && cue.rank < this.rank) {
      this.wait(cue, now);
      return false;
    }
    if (talking && this.current && cue.rank > this.current.rank && this.until - now > 500) this.wait(this.current, now);
    this.speak(cue, now);
    return true;
  }

  private wait(cue: Cue, now: number) {
    if (cue.kind === "hazard" || cue.kind === "stop") return; // Old warnings are worse than none; a new one will come.
    this.waiting = this.waiting.filter((w) => w.cue.kind !== cue.kind);
    this.waiting.push({ cue, since: now });
  }

  private speak(cue: Cue, now: number) {
    const { kind, rank } = cue;
    const busy = now < this.until;
    this.current = cue;
    this.rank = rank;
    this.until = now + 350 + cue.text.length * (62 / this.rate);
    clearTimeout(this.timer);
    this.timer = setTimeout(this.finish, this.until - now);
    this.onSay(cue.text, kind);
    if (this.mode === "speak" && typeof speechSynthesis !== "undefined") {
      if (busy || speechSynthesis.speaking) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(cue.text);
      u.rate = this.rate;
      u.lang = "en-US";
      u.onend = () => {
        if (this.current === cue) this.finish();
      };
      speechSynthesis.speak(u);
    }
  }

  private finish = () => {
    clearTimeout(this.timer);
    this.until = 0;
    this.current = null;
    const now = performance.now();
    const ready = this.waiting.filter((w) => w.cue.kind === "arrive" || now - w.since < (w.cue.kind === "turn" ? 5000 : 3500)).sort((a, z) => z.cue.rank - a.cue.rank);
    this.waiting = [];
    while (ready.length) {
      const next = ready.shift()!;
      // Steps counted when it was first due are wrong by now, and a corner may already be behind them.
      const text = wording(next.cue, now - next.since > 900);
      if (!text) continue;
      this.waiting = ready;
      this.speak({ ...next.cue, text }, now);
      return;
    }
  };

  hush() {
    clearTimeout(this.timer);
    this.until = 0;
    this.current = null;
    this.waiting = [];
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }

  /** Like a parking sensor: faster as something gets closer, panned to its side. */
  tick(distance: number, pan = 0) {
    if (!this.ticks || !this.ctx || this.mode === "silent" || distance > 1.8) return;
    const now = this.ctx.currentTime;
    if (now - this.lastTick < 0.12 + distance * 0.38) return;
    this.lastTick = now;
    const o = this.ctx.createOscillator();
    const v = this.ctx.createGain();
    const p = this.ctx.createStereoPanner();
    o.type = "triangle";
    o.frequency.value = 520 + (1.8 - distance) * 260;
    p.pan.value = pan;
    v.gain.setValueAtTime(0.0001, now);
    v.gain.exponentialRampToValueAtTime(0.16, now + 0.004);
    v.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
    o.connect(v).connect(p).connect(this.ctx.destination);
    o.start(now);
    o.stop(now + 0.09);
  }
}

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const recognition = () => {
  const w = window as unknown as Record<string, new () => Recognition>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
export const canListen = () => typeof window !== "undefined" && !!recognition();

/** Hears one phrase. Resolves to "" when nothing was said. */
export function listen(): Promise<string> {
  return new Promise((resolve, reject) => {
    const R = recognition();
    if (!R) return reject(new Error("This browser can't listen. Use the buttons instead."));
    const r = new R();
    r.lang = "en-US";
    r.interimResults = false;
    r.maxAlternatives = 1;
    let heard = "";
    r.onresult = (e) => (heard = e.results[0][0].transcript);
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      reject(new Error(e.error === "not-allowed" ? "Microphone access is off for this site." : "I couldn't listen just now. Use the buttons instead."));
    };
    r.onend = () => resolve(heard);
    r.start();
  });
}
