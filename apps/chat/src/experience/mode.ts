"use client";

import { useCallback, useEffect, useState } from "react";

export type Mode = "3d" | "simple";
const KEY = "app-mode";

/** Can this device draw the scene comfortably? Software drawing and small screens count as no. */
export function capable(facts: { webgl: boolean; renderer: string; cores: number; memory?: number; width: number; reducedMotion: boolean }): boolean {
  return (
    facts.webgl && !/swiftshader|llvmpipe|software|basic render/i.test(facts.renderer) &&
    facts.cores >= 4 && (facts.memory ?? 8) >= 4 && facts.width >= 1100 && !facts.reducedMotion
  );
}

function probe() {
  let webgl = false;
  let renderer = "";
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) {
      webgl = true;
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // No WebGL.
  }
  return { webgl, renderer };
}

export function useMode() {
  // Simple until we know better, so the chat never waits for 3D.
  const [mode, setModeState] = useState<Mode>("simple");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(KEY);
    } catch {
      // Storage blocked: decide from the device.
    }
    const { webgl, renderer } = probe();
    const nav = navigator as Navigator & { deviceMemory?: number };
    const able = capable({
      webgl, renderer, cores: nav.hardwareConcurrency ?? 0, memory: nav.deviceMemory, width: window.innerWidth,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    if (webgl && (saved === "3d" || (saved !== "simple" && able))) setModeState("3d");
  }, []);

  const setMode = useCallback((next: Mode) => {
    if (next === "3d" && !probe().webgl) {
      setNotice("This browser can’t show 3D, so Simple mode stays on.");
      return;
    }
    setNotice("");
    setModeState(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Not remembered, which is fine.
    }
  }, []);

  /** The scene broke or was too slow. Not saved, so the next visit can try again. */
  const fallBack = useCallback((why: string) => {
    setModeState("simple");
    setNotice(why);
  }, []);

  return { mode, setMode, notice, fallBack };
}
