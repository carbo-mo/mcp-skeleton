"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";
import { CAPTIONS } from "@/experience/robot/machine";
import Robot2D from "@/experience/robot/Robot2D";
import { useRobotState } from "@/experience/robot/use-robot";
import type { Mode } from "@/experience/mode";
import { useTourCaption } from "@/experience/world/tour-caption";
import { setCameraChoice, useCameraChoice } from "@/experience/world/camera-choice";
import { stationName } from "@/trace/view";

// Loaded only in 3D mode, after the chat is usable.
const Experience = dynamic(() => import("@/experience/scene/Experience"), { ssr: false });

export function Scene({ mode, onFail }: { mode: Mode; onFail: (why: string) => void }) {
  if (mode !== "3d") return null;
  return (
    <>
      <div className="scene" aria-hidden><Experience onFail={onFail} /><TourCaption /></div>
      <CameraSwitch />
    </>
  );
}

const REDUCE = "(prefers-reduced-motion: reduce)";
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia(REDUCE);
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia(REDUCE).matches,
    () => false,
  );
}

/** How the 3D view watches the robot: the raised map, or just behind it. Outside the hidden scene, so anyone can use it. */
function CameraSwitch() {
  const choice = useCameraChoice();
  const reduced = useReducedMotion();
  return (
    <div className="camera-switch" role="group" aria-labelledby="camera-switch-label">
      <span id="camera-switch-label">Camera while the robot works</span>
      <button type="button" aria-pressed={choice === "map" || reduced} onClick={() => setCameraChoice("map")}>Map</button>
      <button type="button" aria-pressed={choice === "robot" && !reduced} disabled={reduced} aria-describedby={reduced ? "camera-switch-off" : undefined} onClick={() => setCameraChoice("robot")}>Robot&apos;s eyes</button>
      {reduced && <span id="camera-switch-off" className="camera-switch-off">Off while reduced motion is on</span>}
    </div>
  );
}

/**
 * What the robot is doing on its tour, in plain words, over the 3D view. Hidden from screen readers like the
 * scene: the live "Now at the …" line and the flat trace say the same.
 */
function TourCaption() {
  const c = useTourCaption();
  if (!c) return null;
  return (
    <div className={`tour-caption${c.failed ? " tour-failed" : ""}`}>
      <p className="tour-step">Step {c.step} of {c.of} · {c.waiting ? "Waiting at" : "At"} the {stationName(c.station)}</p>
      <p key={`${c.step}-${c.caption}`} className="tour-words">{c.caption}</p>
      {c.intro && <p className="tour-intro">{c.intro}</p>}
    </div>
  );
}

/** What the robot is doing, in words. Simple mode adds the flat robot. */
export function GuideStatus({ mode }: { mode: Mode }) {
  const robotState = useRobotState();
  return (
    <div className="guide-status">
      {mode === "simple" && <Robot2D state={robotState} />}
      <span role="status">{CAPTIONS[robotState]}</span>
    </div>
  );
}
