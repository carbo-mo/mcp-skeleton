"use client";

import { useSyncExternalStore } from "react";

/** From this width the 3D scene stands beside the chat; below it is a banner. Same number as in globals.css. */
const WIDE = "(min-width: 1180px)";
/** Same as --chat in globals.css. */
export const chatWidth = (window: number) => window * 0.45;

function subscribe(l: () => void) {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", l);
  return () => m.removeEventListener("change", l);
}
export const useWide = () => useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches, () => false);
