"use client";
import { useEffect } from "react";

/** Keeps the app and its models on the phone, because buildings are where signal goes missing. */
export function Offline() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production") navigator.serviceWorker?.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
