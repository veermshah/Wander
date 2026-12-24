export type Command<T = never> =
  | { kind: "go"; place: T }
  | { kind: "where" | "ahead" | "repeat" | "stop" | "help" }
  | { kind: "mark"; name: string }
  | { kind: "back"; name: string }
  | { kind: "stairs"; way: -1 | 0 | 1 }
  | { kind: "unknown"; heard: string };

const NUMBERS: Record<string, string> = { zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", be: "b", bee: "b", see: "c", sea: "c", dee: "d", ay: "a" };

export function normal(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .split(/\s+/)
    .filter((w) => w && !["the", "a", "an", "to", "please"].includes(w))
    .map((w) => NUMBERS[w] ?? w)
    .join(" ");
}

/** 0-1: how alike two names sound when written down. */
export function alike(a: string, b: string): number {
  const x = normal(a);
  const y = normal(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const pairs = (s: string) => {
    const t = ` ${s} `;
    return Array.from({ length: t.length - 1 }, (_, i) => t.slice(i, i + 2));
  };
  const p = pairs(x);
  const q = pairs(y);
  let hit = 0;
  const left = [...q];
  for (const k of p) {
    const i = left.indexOf(k);
    if (i >= 0) {
      hit++;
      left.splice(i, 1);
    }
  }
  return (2 * hit) / (p.length + q.length);
}

/** The best match for a spoken name, or null when nothing is close. */
export function closest<T extends { name: string }>(said: string, places: T[]): T | null {
  const best = places.map((place) => ({ place, score: alike(said, place.name) })).sort((a, b) => b.score - a.score)[0];
  return best && best.score > 0.5 ? best.place : null;
}

export function understand<T extends { name: string } = never>(heard: string, places: T[] = []): Command<T> {
  const t = heard.toLowerCase().trim();
  if (/\b(end of (the )?stairs|(top|bottom) of (the )?stairs|off the stairs)\b/.test(t)) return { kind: "stairs", way: 0 };
  const climb = t.match(/\b(?:going|stairs|walking|heading)\s+(up|down)|\b(up|down)\s*(?:the\s+)?stairs/);
  if (climb && !/\b(take|guide|bring|navigate)\b/.test(t)) return { kind: "stairs", way: (climb[1] ?? climb[2]) === "up" ? 1 : -1 };
  const back = t.match(/\bback (?:at|in|to)\s+(?:the |a |an )?(.+)/);
  if (back) return { kind: "back", name: back[1] };
  if (/\b(stop|cancel|end|quit|pause)\b/.test(t)) return { kind: "stop" };
  if (/\b(where am i|where are we|how far|how long|how much (further|farther))\b/.test(t)) return { kind: "where" };
  if (/\b(ahead|in front|around me|what do you see|what's there|is it clear)\b/.test(t)) return { kind: "ahead" };
  if (/\b(repeat|again|say that|what did you say|pardon)\b/.test(t)) return { kind: "repeat" };
  if (/\b(help|what can i say)\b/.test(t)) return { kind: "help" };
  const mark = t.match(/\b(?:mark|landmark|this is|here is|here's)\s+(?:the |a |an )?(.+)/);
  if (mark) return { kind: "mark", name: mark[1] };
  const to = t.match(/\b(?:take me|guide me|go|walk|bring me|navigate|start)\s*(?:me)?\s*(?:to|for)?\s+(.+)/)?.[1] ?? t;
  const place = closest(to, places);
  if (place) return { kind: "go", place };
  return { kind: "unknown", heard };
}
