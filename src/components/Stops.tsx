import { Guide } from "@/engine/guide";
import { stopsOf, turnWords, type Stop } from "@/engine/route";
import { HOME_STRIDE, STRIDE, type Route } from "@/engine/types";

/** The directions in words, in order. */
export function Stops({ route, home = false, onRemove }: { route: Route; home?: boolean; onRemove?: (id: string, name: string) => void }) {
  const guide = new Guide(route, home);
  const when = (s: number) => {
    const n = guide.count(0, s, home ? HOME_STRIDE : STRIDE);
    return n < 2 ? "At the start" : `After ${n} steps`;
  };
  const what = (x: Stop) => {
    if (x.kind === "turn") return turnWords(x.angle).replace(/^./, (c) => c.toUpperCase());
    if (x.kind === "end") return `Arrive at ${route.name}`;
    if (x.kind === "stairs") return `Stairs going ${x.stairs.up ? "up" : "down"}, about ${x.stairs.steps}`;
    return `${x.landmark.name}, ${x.landmark.side === "ahead" ? "straight ahead" : `on the ${x.landmark.side}`}`;
  };
  return (
    <ol className="stops">
      {stopsOf(route).map((x, i) => (
        <li key={i}>
          <span className="when">{when(x.s)}</span>
          <span>{what(x)}</span>
          {x.kind === "landmark" && onRemove && (
            <button type="button" className="plain" onClick={() => onRemove(x.landmark.id, x.landmark.name)}>
              Remove<span className="sr"> {x.landmark.name}</span>
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
