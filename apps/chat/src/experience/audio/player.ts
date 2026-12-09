import type { Cue } from "./cues";

interface Note { at: number; hz: number; to?: number; length: number; volume: number; shape: OscillatorType }
/** Made by the browser as it plays, so there are no sound files to load. */
const NOTES: Record<Cue, Note[]> = {
  send: [{ at: 0, hz: 320, to: 620, length: 0.16, volume: 0.05, shape: "sine" }],
  lookup: [{ at: 0, hz: 520, to: 260, length: 0.2, volume: 0.04, shape: "triangle" }],
  done: [{ at: 0, hz: 523, length: 0.22, volume: 0.06, shape: "sine" }, { at: 0.12, hz: 784, length: 0.35, volume: 0.06, shape: "sine" }],
  problem: [{ at: 0, hz: 220, to: 165, length: 0.35, volume: 0.07, shape: "triangle" }],
  attention: [{ at: 0, hz: 440, length: 0.14, volume: 0.06, shape: "sine" }, { at: 0.2, hz: 440, length: 0.14, volume: 0.06, shape: "sine" }],
};

let ctx: AudioContext | null = null;

/** Browsers allow sound only after a click or key press, so this is called from one. */
export function wake(): void {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  } catch {
    // No sound on this device.
  }
}

export function play(cue: Cue): void {
  if (!ctx || ctx.state !== "running" || document.hidden) return;
  for (const n of NOTES[cue]) {
    const start = ctx.currentTime + n.at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.shape;
    osc.frequency.setValueAtTime(n.hz, start);
    if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, start + n.length);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(n.volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + n.length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + n.length + 0.02);
  }
}
