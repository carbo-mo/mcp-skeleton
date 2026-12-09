"use client";

import { useSyncExternalStore } from "react";
import { bus } from "@/events/bus";
import type { Stamped } from "@/events/types";
import { NO_TRACE, addSpan, endTurns, restore, type TraceState } from "./model";

/** Builds the trace from bus events. Memory only: never browser storage. */
export function reduceTrace(state: TraceState, e: Stamped): TraceState {
  switch (e.type) {
    case "trace.span":
      return addSpan(state, e.span);
    case "trace.restore":
      return restore(e.traces);
    case "chat.reset":
      return NO_TRACE;
    case "llm.request.end":
      return endTurns(state);
    default:
      return state;
  }
}

let state: TraceState = NO_TRACE;
const listeners = new Set<() => void>();
let subscribed = false;

function ensure() {
  if (subscribed) return;
  subscribed = true;
  bus.subscribe((e) => {
    const next = reduceTrace(state, e);
    if (next === state) return;
    state = next;
    for (const l of listeners) l();
  });
}

export function useTrace(): TraceState {
  return useSyncExternalStore(
    (l) => {
      ensure();
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => NO_TRACE,
  );
}
