"use client";

import { useSyncExternalStore } from "react";
import type { StationId } from "@/trace/model";

/**
 * What the robot is doing on its tour, for the caption under the 3D view. The scene publishes it only when the
 * stop changes, never every frame.
 */
export interface TourCaption {
  step: number;
  of: number;
  station: StationId;
  caption: string;
  /** What the station is, the first time the robot visits it in this browser session. */
  intro: string;
  failed: boolean;
  waiting: boolean;
}

let current: TourCaption | null = null;
const listeners = new Set<() => void>();

export function setTourCaption(next: TourCaption | null): void {
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  for (const l of listeners) l();
}

export function useTourCaption(): TourCaption | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}

/** Stations already introduced in this session. In memory only. */
const introduced = new Set<StationId>();
export function firstVisit(station: StationId): boolean {
  if (introduced.has(station)) return false;
  introduced.add(station);
  return true;
}
