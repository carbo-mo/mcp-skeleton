"use client";

import { useSyncExternalStore } from "react";
import { bus } from "@/events/bus";
import { NO_WORK, reduceWork, type Work } from "./work";

let work: Work = NO_WORK;
let started = false;
const listeners = new Set<() => void>();

function subscribe(l: () => void) {
  if (!started) {
    started = true;
    bus.subscribe((e) => {
      const next = reduceWork(work, e);
      if (next === work) return;
      work = next;
      listeners.forEach((x) => x());
    });
  }
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const useWork = (): Work => useSyncExternalStore(subscribe, () => work, () => NO_WORK);
