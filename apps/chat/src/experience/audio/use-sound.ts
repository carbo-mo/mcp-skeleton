"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRobotState } from "../robot/use-robot";
import { cueFor, type Heard } from "./cues";
import { play, wake } from "./player";

const KEY = "app-sound";

/** Off until the person turns it on; the choice is remembered on this device. */
export function useSound() {
  const [on, setOn] = useState(false);
  const state = useRobotState();
  const before = useRef<Heard>({ state });

  useEffect(() => {
    try {
      setOn(localStorage.getItem(KEY) === "on");
    } catch {
      // Storage blocked: stays off.
    }
  }, []);
  useEffect(() => {
    if (!on) return;
    wake();
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [on]);
  useEffect(() => {
    const now = { state };
    const cue = cueFor(before.current, now);
    before.current = now;
    if (on && cue) play(cue);
  }, [state, on]);

  const toggle = useCallback(() => {
    const next = !on;
    if (next) wake();
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      // Not remembered, which is fine.
    }
  }, [on]);
  return { on, toggle };
}
