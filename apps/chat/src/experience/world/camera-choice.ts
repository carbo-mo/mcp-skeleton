"use client";

import { useSyncExternalStore } from "react";

/** How the 3D view watches the robot's tour: the raised map, or just behind the robot ("Robot's eyes"). */
export type CameraChoice = "map" | "robot";
export const CAMERA_KEY = "app-trace-camera";
export const cameraOf = (v: unknown): CameraChoice => (v === "robot" ? "robot" : "map");

// A view preference only, like the trace level: no trace data is kept in browser storage.
const listeners = new Set<() => void>();
let choice: CameraChoice | null = null;

function read(): CameraChoice {
  if (choice) return choice;
  try {
    choice = cameraOf(window.localStorage.getItem(CAMERA_KEY));
  } catch {
    choice = "map";
  }
  return choice;
}

export function setCameraChoice(next: CameraChoice): void {
  choice = next;
  try {
    window.localStorage.setItem(CAMERA_KEY, next);
  } catch {
    // Private mode: keep it for this page only.
  }
  for (const l of listeners) l();
}

export const cameraChoice = read;

export function useCameraChoice(): CameraChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => "map",
  );
}
