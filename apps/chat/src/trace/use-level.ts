"use client";

import { useSyncExternalStore } from "react";
import { LEVEL_KEY, levelOf, type Level } from "./view";

// Only the chosen level is kept in browser storage, never the trace itself.
const listeners = new Set<() => void>();
let level: Level | null = null;

function read(): Level {
  if (level) return level;
  try {
    level = levelOf(window.localStorage.getItem(LEVEL_KEY));
  } catch {
    level = "simple";
  }
  return level;
}

export function setLevel(next: Level) {
  level = next;
  try {
    window.localStorage.setItem(LEVEL_KEY, next);
  } catch {
    // Private mode: keep it for this page only.
  }
  for (const l of listeners) l();
}

/** The same level in every trace view on the page. */
export function useLevel(): Level {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => "simple",
  );
}
