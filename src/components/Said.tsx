"use client";
import { useEffect, useState } from "react";

/** A line Wander says out loud. Press it to hear it. */
export function Said({ children }: { children: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  const play = () => {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(children);
    u.lang = "en-US";
    u.rate = 1.05;
    u.onstart = () => setOn(true);
    u.onend = u.onerror = () => setOn(false);
    speechSynthesis.speak(u);
  };
  return (
    <button type="button" className="said" data-on={on || undefined} onClick={play}>
      <svg viewBox="0 0 26 24" aria-hidden="true">
        <circle cx="4" cy="12" r="3" />
        <path d="M10.5 6.2a8.2 8.2 0 0 1 0 11.6M16 2.6a13.3 13.3 0 0 1 0 18.8" />
      </svg>
      <span className="sr">Hear Wander say: </span>
      <span>“{children}”</span>
    </button>
  );
}
