export type Quality = "full" | "lite" | "low";

/** Next quality for an average frame time. Only steps down; `raiseQuality` steps back up. */
export function nextQuality(q: Quality, frameMs: number): Quality | "off" {
  if (q === "full") return frameMs > 22 ? "lite" : "full";
  if (q === "lite") return frameMs > 30 ? "low" : "lite";
  return frameMs > 60 ? "off" : "low";
}

/** Back up one step when frames have been comfortably fast for a while (well under the step-down line, so it never flickers). */
export function raiseQuality(q: Quality, frameMs: number): Quality {
  if (q === "low") return frameMs < 18 ? "lite" : "low";
  if (q === "lite") return frameMs < 14 ? "full" : "lite";
  return q;
}

/**
 * Frames to leave out of the average: a background or hidden tab is throttled by the browser (a frame or two a
 * second), and one long frame is a hitch (a big answer arriving, a tab switch), not a slow device.
 */
export const countsAsSample = (dtSeconds: number, hidden: boolean, focused: boolean) => !hidden && focused && dtSeconds < 0.25;

/**
 * Pixel ratio per quality, never below the screen's own 1:1, so lower quality costs sharpness only on
 * high-density screens and text is never upscaled from fewer pixels than the screen has.
 */
export function pixelRatio(q: Quality, device: number): number {
  const d = Math.max(1, device || 1);
  return q === "full" ? Math.min(d, 2) : q === "lite" ? Math.min(d, 1.5) : 1;
}
