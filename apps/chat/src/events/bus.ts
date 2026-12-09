import type { AppEvent, Stamped } from "./types";

type Listener = (e: Stamped) => void;

export class EventBus {
  private readonly listeners = new Set<Listener>();
  constructor(private readonly now: () => number = () => Date.now()) {}

  emit(event: AppEvent, simulated = false): void {
    const stamped: Stamped = { ...event, at: this.now(), simulated };
    for (const l of [...this.listeners]) {
      // A broken picture must never break the chat.
      try {
        l(stamped);
      } catch (err) {
        console.error("[events] listener failed:", err instanceof Error ? err.name : "error");
      }
    }
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }
}

export const bus = new EventBus();
