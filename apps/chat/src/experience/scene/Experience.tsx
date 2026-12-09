"use client";

import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { RobotState } from "../robot/machine";
import Robot3D from "../robot/Robot3D";
import { useRobotState } from "../robot/use-robot";
import { useWork } from "../work/use-work";
import Passages3D from "../visualisers/Passages3D";
import { chatWidth } from "../layout";
import Scenery from "../world/Scenery";
import TraceWorld from "../world/TraceWorld";
import { DECK, DECK_Y, STATION_POS, alongArc, arcOf, cargoOf, chaseView, headingOnArc, visitPoint, type Cargo } from "../world/stations";
import { useCameraChoice } from "../world/camera-choice";
import { START, advance, introOf, phaseOf, stopsOf, type Stop, type Tour } from "../world/tour";
import { firstVisit, setTourCaption } from "../world/tour-caption";
import { useTrace } from "@/trace/use-trace";
import { useSceneLink } from "@/trace/scene-link";
import { activeAt, stationOf, traceAt } from "@/trace/model";
import { countsAsSample, nextQuality, pixelRatio, raiseQuality, type Quality } from "./quality";

const DAY: Record<"calm" | "amber" | "red", string> = { calm: "#a9cdf2", amber: "#f3dca6", red: "#eeb9a3" };
const NIGHT: typeof DAY = { calm: "#12304f", amber: "#4d3f1c", red: "#52291f" };
const moodOf = (s: RobotState) => (s === "error" ? "red" : s === "needs_input" ? "amber" : "calm");

class Guard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** What the robot carries between stations: it follows the kind of step. */
function CargoMesh({ cargo }: { cargo: Cargo }) {
  if (cargo === "none") return null;
  const color = cargo === "card" ? "#6366f1" : cargo === "crate" ? "#4f46e5" : cargo === "stamp" ? "#d9381e" : cargo === "chart" ? "#7fa8dc" : "#eaf1f8";
  const size: [number, number, number] = cargo === "card" || cargo === "letter" ? [0.4, 0.5, 0.04] : cargo === "chart" ? [0.5, 0.36, 0.05] : [0.36, 0.36, 0.36];
  return <mesh position={[0.75, -0.35, 0.55]} rotation={[0, -0.3, 0]}><boxGeometry args={size} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.2} /></mesh>;
}

/** The trace the world shows: a replay's moment, or the latest answer as it happens. */
function useWorldTrace() {
  const { turns } = useTrace();
  const link = useSceneLink();
  const replayed = link.replay ? turns.find((t) => t.turnId === link.replay!.turnId) : undefined;
  const latest = turns.at(-1);
  const turn = replayed ?? latest;
  const spans = turn ? (replayed ? traceAt(turn.spans, link.replay!.t) : turn.spans) : [];
  return { spans, latest, replaying: !!replayed, selected: link.selected };
}

const ROBOT_ON_TRIP = 0.4;
/** From a leg's arc to where the robot flies: above the path, a little in front, as at a station. */
const ABOVE: [number, number, number] = [0, 0.25 + 1.25 * ROBOT_ON_TRIP - 0.06, 0.37];
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** What the Trace World draws of the robot's tour, read every frame (no React state). */
export interface TourView {
  active: boolean;
  index: number;
  walking: boolean;
  progress: number;
  /** Leg numbers show on the map view only; the presenter's view keeps just the arcs. */
  labels: boolean;
}

/** Camera, sky color and where the robot stands for the space it has. */
function Stage({ still, dark, quality }: { still: boolean; dark: boolean; quality: Quality }) {
  const world = useWorldTrace();
  const latest = world.latest;
  const live = !!latest && !latest.ended;
  const stops = useMemo<Stop[]>(() => (latest ? stopsOf(latest.spans) : []), [latest]);
  // The tour of the latest answer: it starts when an answer starts here, and keeps going after the answer is done.
  const tour = useRef<{ turnId: string; at: Tour } | null>(null);
  const view = useRef<TourView>({ active: false, index: 0, walking: false, progress: 1, labels: false });
  const told = useRef("");
  const currentIntro = useRef("");
  // "Robot's eyes" (a chase camera) or the raised map while the robot works. Off with reduced motion.
  const choice = useCameraChoice();
  /** Which way the robot faces (radians about the vertical; 0 = toward the viewer). */
  const facing = useRef(0);
  const [touring, setTouring] = useState(false);
  if (latest && tour.current?.turnId !== latest.turnId) tour.current = live ? { turnId: latest.turnId, at: START } : null;
  // On a replay the scrubber moves the robot; otherwise the tour does.
  const active = world.replaying ? activeAt(world.spans) : undefined;
  // The stop the robot is at, for what it carries. The frame loop reads the tour itself; this only follows it.
  const [at, setAt] = useState(0);
  const stop = !world.replaying && touring ? stops[Math.min(at, stops.length - 1)] : undefined;
  const station = world.replaying ? (active ? stationOf(active.kind) : null) : stop?.station ?? null;
  const cargo = cargoOf(world.replaying ? active?.kind : stop?.kind);
  const look = useRef(new THREE.Vector3(0, 0.3, -2));
  const wantLook = useRef(new THREE.Vector3());
  const work = useWork();
  const SKY = dark ? NIGHT : DAY;
  const robotState = useRobotState();
  const state = robotState;
  const pointer = useRef({ x: 0, y: 0 });
  const robot = useRef<THREE.Group>(null);
  const { scene, camera, size, gl, invalidate } = useThree();
  const want = useRef(new THREE.Color());

  useEffect(() => {
    scene.background = new THREE.Color(SKY.calm);
    scene.fog = new THREE.Fog(SKY.calm, 10, 31);
    const move = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [scene, SKY]);
  useEffect(() => invalidate(), [state, invalidate, station, world.selected, world.replaying, touring]);
  // With reduced motion the scene draws only on demand: keep the tour's clock ticking (it cuts from stop to stop).
  useEffect(() => {
    if (!still || !touring) return;
    const id = setInterval(() => invalidate(), 250);
    return () => clearInterval(id);
  }, [still, touring, invalidate]);
  useEffect(() => () => setTourCaption(null), []);

  const lastTick = useRef(0);
  useFrame(({ clock }, rawDt) => {
    // Real seconds since the last frame (at most one: a paused tab does not jump the tour ahead).
    const now = performance.now() / 1000;
    // A single long frame (a hitch) pauses the tour for a moment instead of making the robot jump ahead;
    // a steadily slow device (10 frames a second) still keeps the pace.
    const real = lastTick.current ? Math.min(still ? 1 : 0.1, now - lastTick.current) : 0;
    lastTick.current = now;
    const dt = Math.min(rawDt, 0.05);
    const t = still ? 0 : clock.elapsedTime;
    const cam = camera as THREE.PerspectiveCamera;

    // The tour: advance its clock, tell the caption, and tell React when it starts or ends.
    const tr = tour.current;
    // Real time, so a slow device does not slow the tour down (it only draws fewer frames of it).
    if (tr && !tr.at.done) tr.at = advance(tr.at, stops, real, live);
    const on = !!tr && !tr.at.done && stops.length > 0;
    if (on !== touring) setTouring(on);
    const ph = tr && on ? phaseOf(tr.at, stops, live) : null;
    view.current = { active: on, index: tr?.at.index ?? 0, walking: ph?.phase === "walk" && !still, progress: ph?.progress ?? 1, labels: on || world.replaying || !!world.selected };
    if (tr && on && ph) {
      const i = Math.min(tr.at.index, stops.length - 1);
      const here = stops[i]!;
      const key = `${tr.turnId}|${i}|${ph.phase === "wait"}|${here.caption}|${stops.length}`;
      if (key !== told.current) {
        const sameStop = told.current.startsWith(`${tr.turnId}|${i}|`);
        told.current = key;
        const intro = sameStop ? undefined : firstVisit(here.station) ? introOf(here.station) : "";
        setTourCaption({ step: i + 1, of: stops.length, station: here.station, caption: here.caption, intro: intro ?? currentIntro.current, failed: here.failed, waiting: ph.phase === "wait" });
        if (intro !== undefined) currentIntro.current = intro;
      }
    } else if (told.current) {
      told.current = "";
      setTourCaption(null);
    }

    // While the robot tours (or a replay runs), a raised map view of the whole deck, drifting a little toward
    // the robot, so every path and crossing shows. A picked station otherwise gets a close-up; else the wide view.
    const chase = choice === "robot" && !still && (on || world.replaying);
    const map = (on || world.replaying) && !chase;
    const focus = on || world.replaying ? null : world.selected;
    const picked = focus ? STATION_POS[focus] : null;
    const wide = size.width >= 1180;
    const chat = wide ? chatWidth(size.width) : 0;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const freeAspect = Math.max(0.6, (size.width - chat) / size.height);
    const dist = THREE.MathUtils.clamp((DECK.w / 2 + 1.6) / (tanHalf * freeAspect), 9, 18);
    const rx = robot.current?.position.x ?? 0;
    let camX: number, camY: number, camZ: number;
    if (chase && robot.current) {
      const p = robot.current.position;
      const v = chaseView([p.x, p.y, p.z], [Math.sin(facing.current), Math.cos(facing.current)]);
      [camX, camY, camZ] = v.eye;
      wantLook.current.set(...v.look);
    } else if (map) {
      camX = rx * 0.12;
      camY = DECK_Y + dist * 0.78;
      camZ = DECK.z + 0.4 + dist * 0.62;
      wantLook.current.set(rx * 0.12, DECK_Y, DECK.z + 0.4);
    } else if (picked) {
      camX = picked[0] * 0.6;
      camY = 2.6;
      camZ = picked[1] + 7;
      wantLook.current.set(picked[0], -1.5, picked[1]);
    } else {
      camX = still ? 0 : pointer.current.x * 0.25 + Math.sin(t * 0.12) * 0.2;
      camY = still ? 1.2 : 1.2 - pointer.current.y * 0.12;
      camZ = 7.5;
      wantLook.current.set(0, 0.3, -2);
    }
    // On the lowest quality, or with reduced motion, the camera cuts instead of flying: same picture.
    const fly = (from: number, to: number, rate: number) => (still || quality === "low" ? to : THREE.MathUtils.damp(from, to, rate, dt));
    const rate = chase ? 3 : map ? 1.6 : picked ? 2.5 : 2;
    cam.position.x = fly(cam.position.x, camX, rate);
    cam.position.y = fly(cam.position.y, camY, rate);
    cam.position.z = fly(cam.position.z, camZ, rate);
    const lookRate = chase ? 3 : 2.5;
    look.current.set(fly(look.current.x, wantLook.current.x, lookRate), fly(look.current.y, wantLook.current.y, lookRate), fly(look.current.z, wantLook.current.z, lookRate));
    cam.lookAt(look.current);
    // From up high the fog would grey the deck: push it back while the map shows.
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.near = fly(scene.fog.near, map ? dist + 4 : 10, 2);
      scene.fog.far = fly(scene.fog.far, map ? dist + 24 : 31, 2);
    }
    const fromRobot = moodOf(state);
    want.current.set(SKY[fromRobot]);
    const k = still ? 1 : 1 - Math.exp(-2 * dt);
    (scene.background as THREE.Color | null)?.lerp(want.current, k);
    scene.fog?.color.lerp(want.current, k);
    if (!robot.current) return;
    // Middle the picture in the part the chat does not cover, without bending it.
    if (wide) cam.setViewOffset(size.width, size.height, -chat / 2, 0, size.width, size.height);
    else cam.clearViewOffset();
    const unit = size.height / (tanHalf * 15);
    const half = (size.width - chat) / 2 / unit;
    const fit = wide ? Math.min(1, half / 2.7) : 1;
    // On the tour the robot walks each leg along its arc, then stays at the station; with reduced motion it cuts.
    // On a replay it goes to the station of the moment shown. Otherwise it presents.
    let target: [number, number, number] | null = null;
    let exact = false;
    // Which way to face: along the leg while walking, toward the station once there; the viewer otherwise.
    let wantYaw = 0;
    // Always the tour's current stop, never one remembered from the last render.
    const now_i = tr && on ? Math.min(tr.at.index, stops.length - 1) : -1;
    const cur = now_i >= 0 ? stops[now_i] : undefined;
    if (now_i >= 0 && now_i !== at) setAt(now_i);
    if (on && cur && tr) {
      const i = now_i;
      if (view.current.walking && i > 0) {
        const arc = arcOf(stops[i - 1]!.station, cur.station, i);
        const p = alongArc(arc, ease(view.current.progress));
        target = [p[0] + ABOVE[0], p[1] + ABOVE[1], p[2] + ABOVE[2]];
        exact = true;
        const [hx, hz] = headingOnArc(arc, ease(view.current.progress));
        wantYaw = Math.atan2(hx, hz);
      } else {
        target = visitPoint(cur.station, ROBOT_ON_TRIP);
        const [fx, fz] = i > 0 ? STATION_POS[stops[i - 1]!.station] : [DECK.x, DECK.z + 2];
        const [tx, tz] = STATION_POS[cur.station];
        wantYaw = Math.atan2(tx - fx, tz - fz);
      }
    } else if (station) {
      target = visitPoint(station, ROBOT_ON_TRIP);
      const p = robot.current.position;
      // On a replay: face the way it is flying; keep the last direction once there.
      wantYaw = Math.hypot(target[0] - p.x, target[2] - p.z) > 0.05 ? Math.atan2(target[0] - p.x, target[2] - p.z) : facing.current;
    }
    const x = target ? target[0] : wide ? 0 : half * 0.45;
    const y = target ? target[1] : wide ? -0.2 : 0.2;
    const z = target ? target[2] : 0;
    const s = target ? ROBOT_ON_TRIP : wide ? 1.05 * fit : 1.6;
    const go = (from: number, to: number) => (still || exact ? to : THREE.MathUtils.damp(from, to, target ? 5 : 4, dt));
    robot.current.position.x = go(robot.current.position.x, x);
    robot.current.position.y = go(robot.current.position.y, y);
    robot.current.position.z = go(robot.current.position.z, z);
    // Turn the shortest way round, gently (at once with reduced motion).
    const turn = Math.atan2(Math.sin(wantYaw - facing.current), Math.cos(wantYaw - facing.current));
    facing.current += still ? turn : turn * (1 - Math.exp(-5 * dt));
    robot.current.rotation.y = facing.current;
    robot.current.scale.setScalar(go(robot.current.scale.x, s));
  });
  useEffect(() => {
    gl.domElement.setAttribute("aria-hidden", "true");
  }, [gl]);
  return (
    <>
    <group ref={robot}>
      <Robot3D state={state} still={still} />
      <Passages3D passages={work.passages} ended={!work.running} still={still} />
      {station && <CargoMesh cargo={cargo} />}
    </group>
    <TraceWorld spans={world.spans} selected={world.selected} quality={quality} still={still} tour={view} />
    </>
  );
}

/**
 * Steps quality down when frames are really slow, and back up when they are fast again. Frames from a hidden or
 * background window, and single long hitches, are left out: they say nothing about the device.
 */
function Watch({ quality, setQuality, onTooSlow }: { quality: Quality; setQuality: (q: Quality) => void; onTooSlow: () => void }) {
  const acc = useRef({ time: 0, frames: 0 });
  const good = useRef({ time: 0, frames: 0 });
  const raises = useRef(0);
  useEffect(() => {
    // Coming back to the tab or window starts a fresh measurement.
    const reset = () => {
      acc.current = { time: 0, frames: 0 };
      good.current = { time: 0, frames: 0 };
    };
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("focus", reset);
    window.addEventListener("blur", reset);
    return () => {
      document.removeEventListener("visibilitychange", reset);
      window.removeEventListener("focus", reset);
      window.removeEventListener("blur", reset);
    };
  }, []);
  useFrame((_, dt) => {
    if (!countsAsSample(dt, document.hidden, document.hasFocus())) return;
    acc.current.time += dt;
    acc.current.frames++;
    good.current.time += dt;
    good.current.frames++;
    if (acc.current.time >= 3) {
      const ms = (acc.current.time / acc.current.frames) * 1000;
      acc.current = { time: 0, frames: 0 };
      const next = nextQuality(quality, ms);
      if (next === "off") return onTooSlow();
      if (next !== quality) {
        good.current = { time: 0, frames: 0 };
        return setQuality(next);
      }
    }
    // Ten smooth seconds earn a step back up; after two raises that did not hold, it stays where it is.
    if (good.current.time >= 10) {
      const ms = (good.current.time / good.current.frames) * 1000;
      good.current = { time: 0, frames: 0 };
      const up = raiseQuality(quality, ms);
      if (up !== quality && raises.current < 2) {
        raises.current++;
        setQuality(up);
      }
    }
  });
  return null;
}

export default function Experience({ onFail }: { onFail: (why: string) => void }) {
  const [quality, setQuality] = useState<Quality>("full");
  const [hidden, setHidden] = useState(false);
  const [still, setStill] = useState(false);
  const [dark, setDark] = useState(false);
  // Follows the screen (moving the window to another monitor, zooming the page).
  const [device, setDevice] = useState(1);
  useEffect(() => {
    const read = () => setDevice(window.devicePixelRatio || 1);
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  const dpr = pixelRatio(quality, device);
  // Shadows go when quality first drops, and do not come back on a later step up: switching them makes every
  // material recompile, which shows as a stutter in the middle of the robot's flight.
  const [shadows, setShadows] = useState(true);
  useEffect(() => {
    if (quality !== "full") setShadows(false);
  }, [quality]);

  useEffect(() => {
    const vis = () => setHidden(document.hidden);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const night = window.matchMedia("(prefers-color-scheme: dark)");
    const shade = () => setDark(night.matches);
    shade();
    night.addEventListener("change", shade);
    const motion = () => setStill(media.matches);
    vis();
    motion();
    document.addEventListener("visibilitychange", vis);
    media.addEventListener("change", motion);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      media.removeEventListener("change", motion);
      night.removeEventListener("change", shade);
    };
  }, []);

  // Closing the scene also drops its graphics context; that is not a failure.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const broke = () => open.current && onFail("The 3D view stopped working, so we switched to Simple mode.");
  return (
    <Guard onFail={() => void broke()}>
      <Canvas
        className="scene-canvas" dpr={dpr} shadows={shadows ? "percentage" : false} frameloop={hidden ? "never" : still ? "demand" : "always"}
        camera={{ position: [0, 1.2, 7.5], fov: 40, near: 0.1, far: 60 }} gl={{ antialias: quality !== "low", powerPreference: "high-performance" }}
        onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", broke, { once: true })}
      >
        <hemisphereLight args={["#eaf4ff", "#37587d", dark ? 0.8 : 1.5]} />
        <directionalLight position={[6, 9, 5]} intensity={dark ? 1.3 : 2.2} castShadow={shadows} shadow-mapSize={[1024, 1024]} />
        <group position={[-1, 0, -7]}><Scenery still={still} /></group>
        <Stage still={still} dark={dark} quality={quality} />
        {!still && <Watch quality={quality} setQuality={setQuality} onTooSlow={() => onFail("3D was too slow on this device, so we switched to Simple mode.")} />}
      </Canvas>
    </Guard>
  );
}
