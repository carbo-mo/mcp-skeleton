import type { RobotState } from "./machine";

/** Draws the visor: big simple shapes, so it stays clear at small sizes. */
export function drawFace(c: CanvasRenderingContext2D, state: RobotState, blink: boolean, mouth: number, scan: number, serious = false): void {
  // The layout size: the canvas behind it may be drawn at a higher resolution (scene/texture.ts).
  const w = 256;
  const h = 144;
  c.fillStyle = "#06121f";
  c.fillRect(0, 0, w, h);
  const color = state === "error" ? "#ff8a5c" : state === "needs_input" ? "#ffd057" : state === "success" ? "#ffe08a" : "#8fc7ff";
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineWidth = 12;
  c.lineCap = "round";
  const eye = (x: number) => {
    c.beginPath();
    if (blink) {
      c.moveTo(x - 20, 56);
      c.lineTo(x + 20, 56);
      c.stroke();
    } else if (state === "success") {
      c.arc(x, 64, 22, Math.PI * 1.1, Math.PI * 1.9);
      c.stroke();
    } else if (state === "error") {
      const s = x < w / 2 ? 1 : -1;
      c.moveTo(x - 20, 52 + 9 * s);
      c.lineTo(x + 20, 52 - 9 * s);
      c.stroke();
    } else {
      const big = state === "listening" || state === "needs_input";
      c.ellipse(x, 56, 17, big ? 28 : 22, 0, 0, Math.PI * 2);
      c.fill();
    }
  };
  eye(w * 0.31);
  eye(w * 0.69);
  c.beginPath();
  if (state === "streaming") {
    c.ellipse(w / 2, 102, 24, 4 + mouth * 13, 0, 0, Math.PI * 2);
    c.fill();
  } else if (state === "error") {
    c.arc(w / 2, 116, 18, Math.PI * 1.15, Math.PI * 1.85);
    c.stroke();
  } else if (!serious && (state === "success" || state === "idle" || state === "listening")) {
    c.arc(w / 2, 90, state === "success" ? 24 : 16, Math.PI * 0.15, Math.PI * 0.85);
    c.stroke();
  } else {
    c.moveTo(w / 2 - 14, 102);
    c.lineTo(w / 2 + 14, 102);
    c.stroke();
  }
  if (state === "thinking" || state === "retrieving") {
    c.globalAlpha = 0.35;
    c.fillRect(0, scan * h, w, 8);
    c.globalAlpha = 1;
  }
}
