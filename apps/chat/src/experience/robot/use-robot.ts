"use client";

import { useSyncExternalStore } from "react";
import { bus } from "@/events/bus";
import { QUIET, reduce, stateOf, type Activity, type RobotState } from "./machine";

let activity: Activity = QUIET;
let forced: RobotState | null = null;
let shown: RobotState = "idle";
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function refresh() {
  clearTimeout(timer);
  const now = Date.now();
  if (activity.flash && now < activity.flash.until) timer = setTimeout(refresh, activity.flash.until - now + 10);
  const next = forced ?? stateOf(activity, now);
  if (next === shown) return;
  shown = next;
  listeners.forEach((l) => l());
}

/** For testing only: hold one state, or null to follow the chat again. */
export function forceRobot(state: RobotState | null): void {
  forced = state;
  refresh();
}

function subscribe(l: () => void) {
  if (!started) {
    started = true;
    bus.subscribe((e) => {
      activity = reduce(activity, e);
      refresh();
    });
  }
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const useRobotState = (): RobotState => useSyncExternalStore(subscribe, () => shown, () => "idle" as const);
