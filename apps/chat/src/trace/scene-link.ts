"use client";

import { useSyncExternalStore } from "react";
import type { StationId } from "./model";

/**
 * What the flat trace and the 3D world share: the station a person picked, a replay in progress, and a
 * station clicked in 3D (which the flat trace then opens, so keyboard and screen-reader users get the same panel).
 */
export interface SceneLink {
  /** Picked in the flat trace or in 3D: the camera flies to it. */
  selected: StationId | null;
  /** A replay moving through one answer. */
  replay: { turnId: string; t: number } | null;
  /** Clicked in 3D: asks the flat trace to open this station. The number changes on every click. */
  asked: { station: StationId; n: number } | null;
}

let link: SceneLink = { selected: null, replay: null, asked: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<SceneLink>) => {
  link = { ...link, ...patch };
  for (const l of listeners) l();
};

export function selectStation(selected: StationId | null): void {
  if (link.selected !== selected) set({ selected });
}
export const setReplay = (replay: SceneLink["replay"]) => set({ replay });
export const askStation = (station: StationId) => set({ selected: station, asked: { station, n: (link.asked?.n ?? 0) + 1 } });
export const sceneLink = () => link;

export function useSceneLink(): SceneLink {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => link,
    () => link,
  );
}
