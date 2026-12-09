"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject, type ReactNode } from "react";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import { canvas2d, crispTexture } from "../scene/texture";
import type { TraceSpan } from "@/lib/trace/types";
import { STATIONS, stationOf, type StationId } from "@/trace/model";
import { askStation } from "@/trace/scene-link";
import type { Quality } from "../scene/quality";
import { DECK, DECK_Y, LOOP, STATION_POS, alongArc, arcOf, couriers, doorsOf, lightOf, similarityLayout, type Light } from "./stations";
import { stopsOf } from "./tour";
import type { TourView } from "../scene/Experience";

const LIGHT: Record<Light, string> = { idle: "#8fa6bd", busy: "#e9b020", done: "#3f86ea", error: "#d9381e" };
const NAVY = "#0e2a47";
const GOLD = "#e9b020";
const STONE = "#c9d6e2";

/** A name plaque on the deck in front of the station, so the two rows never hide each other's names. */
function Sign({ text, bright }: { text: string; bright: boolean }) {
  const texture = useMemo(() => {
    const { c: c, x: x } = canvas2d(320, 80);
    x.fillStyle = bright ? GOLD : NAVY;
    x.beginPath();
    x.roundRect(0, 0, 320, 80, 14);
    x.fill();
    x.fillStyle = bright ? "#0e2438" : "#ffffff";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.font = "600 34px sans-serif";
    x.fillText(text, 160, 42, 300);
    return crispTexture(c);
  }, [text, bright]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <mesh position={[0, 0.26, 0.7]} rotation={[-0.35, 0, 0]}><planeGeometry args={[1.04, 0.26]} /><meshBasicMaterial map={texture} transparent toneMapped={false} /></mesh>;
}

/** Bright while busy, red when something failed there (it pulses, unless motion is reduced). */
function Lamp({ light, y, still }: { light: Light; y: number; still: boolean }) {
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (!mat.current) return;
    const pulse = still || (light !== "busy" && light !== "error") ? 1 : 0.6 + 0.4 * Math.sin(clock.elapsedTime * 6);
    mat.current.emissiveIntensity = (light === "idle" ? 0.1 : 1.2) * pulse;
  });
  return (
    <mesh position={[0, y, 0]}>
      <sphereGeometry args={[0.07, 16, 12]} />
      <meshStandardMaterial ref={mat} color={LIGHT[light]} emissive={LIGHT[light]} emissiveIntensity={1} />
    </mesh>
  );
}

const box = (w: number, h: number, d: number, color: string, pos: [number, number, number] = [0, h / 2, 0]) => (
  <mesh position={pos} castShadow receiveShadow><boxGeometry args={[w, h, d]} /><meshStandardMaterial color={color} roughness={0.7} /></mesh>
);

/** The low-poly landmark of each station. Heights are in deck units; the sign goes above. */
const SHAPES: Record<StationId, { h: number; body: ReactNode }> = {
  gate: {
    h: 0.9,
    body: <>{box(0.12, 0.9, 0.12, NAVY, [-0.3, 0.45, 0])}{box(0.12, 0.9, 0.12, NAVY, [0.3, 0.45, 0])}{box(0.78, 0.14, 0.16, GOLD, [0, 0.9, 0])}</>,
  },
  tower: {
    h: 1.5,
    body: (
      <>
        <mesh position={[0, 0.6, 0]} castShadow><cylinderGeometry args={[0.2, 0.28, 1.2, 8]} /><meshStandardMaterial color={STONE} flatShading /></mesh>
        <mesh position={[0, 1.35, 0]} castShadow><coneGeometry args={[0.3, 0.32, 8]} /><meshStandardMaterial color={NAVY} flatShading /></mesh>
      </>
    ),
  },
  library: { h: 0.75, body: <>{box(0.9, 0.6, 0.5, STONE)}{box(1.0, 0.1, 0.6, NAVY, [0, 0.65, 0])}</> },
  dock: {
    h: 0.8,
    body: (
      <>
        {box(0.9, 0.12, 0.6, "#8c6b4a")}
        {[-0.35, 0.35].map((x) => <mesh key={x} position={[x, 0.2, 0.22]}><cylinderGeometry args={[0.05, 0.06, 0.18, 8]} /><meshStandardMaterial color={NAVY} /></mesh>)}
        {box(0.08, 0.8, 0.08, GOLD, [0.3, 0.4, -0.2])}
        {box(0.6, 0.06, 0.08, GOLD, [0.05, 0.78, -0.2])}
      </>
    ),
  },
  warehouse: { h: 0.85, body: <>{box(1.2, 0.7, 0.6, "#5f83ad")}<mesh position={[0, 0.78, 0]} rotation={[0, 0, Math.PI / 4]} scale={[1, 1, 1]}><boxGeometry args={[0.12, 0.12, 0.62]} /><meshStandardMaterial color={NAVY} /></mesh></> },
  office: { h: 0.7, body: <>{box(0.7, 0.55, 0.5, "#eaf1f8")}{[0, 1, 2].map((i) => box(0.1, 0.12 + i * 0.1, 0.1, ["#7fa8dc", "#1f5fbf", GOLD][i]!, [-0.18 + i * 0.18, 0.55 + (0.12 + i * 0.1) / 2, 0]))}</> },
  desk: { h: 0.6, body: <>{box(0.7, 0.4, 0.4, "#8c6b4a")}{box(0.16, 0.14, 0.16, "#d9381e", [0.18, 0.47, 0])}</> },
  pier: {
    h: 0.6,
    body: (
      <>
        {box(0.5, 0.1, 0.9, "#8c6b4a", [0, 0.05, 0.1])}
        <mesh position={[-0.2, 0.3, -0.2]}><cylinderGeometry args={[0.03, 0.03, 0.5, 6]} /><meshStandardMaterial color={NAVY} /></mesh>
        <mesh position={[-0.2, 0.58, -0.2]}><sphereGeometry args={[0.08, 12, 8]} /><meshStandardMaterial color="#fff6d6" emissive="#ffe39a" emissiveIntensity={0.6} /></mesh>
      </>
    ),
  },
};

function Station({ id, name, light, used, picked, still, children }: { id: StationId; name: string; light: Light; used: boolean; picked: boolean; still: boolean; children?: ReactNode }) {
  const [x, z] = STATION_POS[id];
  const shape = SHAPES[id];
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.rotation.z = still ? 0 : clock.elapsedTime * 0.6;
  });
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    askStation(id);
  };
  const over = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    document.body.style.cursor = "pointer";
  };
  return (
    <group position={[x, DECK_Y, z]} onClick={click} onPointerOver={over} onPointerOut={() => (document.body.style.cursor = "")}>
      <group scale={used ? 1 : 0.85}>{shape.body}</group>
      <Lamp light={light} y={shape.h + 0.12} still={still} />
      <Sign text={name} bright={picked} />
      {picked && (
        <mesh ref={ring} position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.62, 0.7, 40, 1, 0, Math.PI * 1.6]} />
          <meshBasicMaterial color={GOLD} toneMapped={false} side={THREE.DoubleSide} />
        </mesh>
      )}
      {/* A wider, invisible target so small landmarks are easy to click. */}
      <mesh position={[0, 0.5, 0]} visible={false}><boxGeometry args={[1.1, 1.2, 0.9]} /></mesh>
      {children}
    </group>
  );
}

const point = (id: StationId, lift = 0.05) => new THREE.Vector3(STATION_POS[id][0], DECK_Y + lift, STATION_POS[id][1] + 0.38);

/** The path between two stations, as a tube a little above the deck. */
function Path({ from, to, color, width }: { from: StationId; to: StationId; color: string; width: number }) {
  const geo = useMemo(() => {
    const a = point(from);
    const b = point(to);
    const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, 0.04, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, mid, b]), 24, width, 6, false);
  }, [from, to, width]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo}><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} roughness={0.5} /></mesh>;
}

const TRAIL = "#1f5fbf";
const MAX_LEGS = 40;

/** The number of a leg, on a round stone at the top of its arc: always faces the camera. */
function LegNumber({ n, failed }: { n: number; failed: boolean }) {
  const texture = useMemo(() => {
    const { c, x } = canvas2d(64, 64);
    x.fillStyle = failed ? LIGHT.error : TRAIL;
    x.beginPath();
    x.arc(32, 32, 30, 0, Math.PI * 2);
    x.fill();
    x.lineWidth = 4;
    x.strokeStyle = "#ffffff";
    x.stroke();
    x.fillStyle = "#ffffff";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.font = `700 ${n > 9 ? 28 : 34}px sans-serif`;
    x.fillText(String(n), 32, 34);
    return crispTexture(c);
  }, [n, failed]);
  useEffect(() => () => texture.dispose(), [texture]);
  return <sprite scale={[0.3, 0.3, 1]}><spriteMaterial map={texture} transparent toneMapped={false} depthTest={false} /></sprite>;
}

/**
 * One leg of the robot's trip, as an arc above the deck with its number. On the tour it draws itself as the
 * robot walks it; legs not walked yet are hidden.
 */
function Leg({ from, to, n, failed, tour }: { from: StationId; to: StationId; n: number; failed: boolean; tour: MutableRefObject<TourView> }) {
  const arc = useMemo(() => arcOf(from, to, n), [from, to, n]);
  const geo = useMemo(() => {
    const [a, c, b] = arc.map((p) => new THREE.Vector3(...p)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, c, b), 48, 0.04, 6, false);
  }, [arc]);
  useEffect(() => () => geo.dispose(), [geo]);
  const top = useMemo(() => alongArc(arc, 0.5), [arc]);
  const group = useRef<THREE.Group>(null);
  const label = useRef<THREE.Group>(null);
  const full = geo.index ? geo.index.count : 0;
  useFrame(() => {
    const v = tour.current;
    // Leg n leads to stop n.
    const shown = !v.active || n < v.index ? 1 : n > v.index ? 0 : v.walking ? v.progress : 1;
    if (group.current) group.current.visible = shown > 0;
    if (label.current) label.current.visible = v.labels && shown >= 0.5;
    // Whole segments only (6 sides × 2 triangles × 3 indices each).
    geo.setDrawRange(0, Math.floor((full / 36) * shown) * 36);
  });
  const color = failed ? LIGHT.error : TRAIL;
  return (
    <group ref={group}>
      <mesh geometry={geo}><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.4} roughness={0.5} /></mesh>
      <group ref={label} position={[top[0], top[1] + 0.2, top[2]]}><LegNumber n={n} failed={failed} /></group>
    </group>
  );
}

/** A number stone nobody sees (same material as the real ones, with a texture), drawn from the start. */
function WarmUp() {
  const texture = useMemo(() => crispTexture(canvas2d(4, 4).c), []);
  useEffect(() => () => texture.dispose(), [texture]);
  return <sprite position={[DECK.x, DECK_Y - 1, DECK.z]} scale={[0.01, 0.01, 1]}><spriteMaterial map={texture} transparent opacity={0} depthWrite={false} toneMapped={false} /></sprite>;
}

/** Books on the library shelves: one draw call. */
function Shelves() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const COUNT = 24;
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      o.position.set(-0.36 + (i % 12) * 0.065, 0.16 + Math.floor(i / 12) * 0.2, 0.26);
      o.scale.set(1, 0.8 + ((i * 7) % 5) * 0.08, 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c.set(["#1f5fbf", "#7fa8dc", GOLD, "#123d7c"][(i * 5) % 4]!));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, []);
  return <instancedMesh ref={ref} args={[undefined, undefined, COUNT]}><boxGeometry args={[0.05, 0.16, 0.05]} /><meshStandardMaterial roughness={0.8} /></instancedMesh>;
}

/** The passages found, round the Library: nearer the middle is a better score. Gold: the answer used it. */
function Dots({ spans }: { spans: TraceSpan[] }) {
  const search = spans.findLast((s) => s.kind === "rag.tool" && s.hits?.length);
  const used = spans.filter((s) => s.kind === "rag.select").flatMap((s) => s.used ?? []);
  const dots = useMemo(() => (search?.hits ? similarityLayout(search.hits, used) : []), [search, used.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    dots.forEach((d, i) => {
      o.position.set(d.x, 0.06, 1.45 + d.z);
      o.scale.setScalar(d.used ? 1.5 : 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c.set(d.used ? GOLD : "#7fa8dc"));
    });
    m.count = dots.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [dots]);
  if (!dots.length) return null;
  return (
    <>
      <mesh position={[0, 0.02, 1.45]} rotation={[-Math.PI / 2, 0, 0]}><circleGeometry args={[0.6, 40]} /><meshBasicMaterial color="#dbe7f3" transparent opacity={0.6} /></mesh>
      <mesh position={[0, 0.03, 1.45]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.12, 0.15, 24]} /><meshBasicMaterial color={NAVY} /></mesh>
      <instancedMesh ref={ref} args={[undefined, undefined, 12]}><sphereGeometry args={[0.04, 10, 8]} /><meshStandardMaterial roughness={0.4} /></instancedMesh>
    </>
  );
}

/** One door per API request: raised while it runs, a colored lamp after. */
function Doors({ spans, still }: { spans: TraceSpan[]; still: boolean }) {
  const doors = doorsOf(spans);
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame((_, rawDt) => {
    const k = still ? 1 : 1 - Math.exp(-6 * Math.min(rawDt, 0.05));
    doors.forEach((d, i) => {
      const m = refs.current[i];
      if (!m) return;
      const want = d.status === "running" ? 0.42 : 0.16;
      m.position.y += (want - m.position.y) * k;
    });
  });
  const w = 1.1 / Math.max(4, doors.length);
  return (
    <>
      {doors.map((d, i) => (
        <group key={d.number} position={[-0.55 + w * (i + 0.5), 0, 0.31]}>
          <mesh ref={(m) => void (refs.current[i] = m)} position={[0, 0.16, 0]}><boxGeometry args={[w * 0.8, 0.3, 0.02]} /><meshStandardMaterial color="#dfe8f0" /></mesh>
          <mesh position={[0, 0.36, 0.02]}><sphereGeometry args={[0.025, 8, 6]} /><meshStandardMaterial color={LIGHT[d.status === "running" ? "busy" : d.status === "error" ? "error" : d.status === "ok" ? "done" : "idle"]} emissive={LIGHT[d.status === "running" ? "busy" : d.status === "error" ? "error" : "done"]} emissiveIntensity={0.9} /></mesh>
        </group>
      ))}
    </>
  );
}

/** Small drones carrying requests from the MCP Dock to the Warehouse while they run (full quality only). */
function Couriers({ count, still }: { count: number; still: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const a = point("dock", 0.9);
  const b = point("warehouse", 0.9);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const t = still ? (i + 0.5) / count : (clock.elapsedTime * 0.5 + i / count) % 1;
      o.position.copy(a).lerp(b, t);
      o.position.y += Math.sin(t * Math.PI) * 0.35;
      o.rotation.y = clock.elapsedTime * 4;
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.count = count;
    m.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[undefined, undefined, 8]}><octahedronGeometry args={[0.07]} /><meshStandardMaterial color={GOLD} emissive={GOLD} emissiveIntensity={0.5} /></instancedMesh>;
}

/**
 * The Trace World: the stations an answer went through, with real facts from its trace. Decorative for
 * assistive technology (the canvas is aria-hidden); the flat trace says all of it in text.
 */
export default function TraceWorld({ spans, selected, quality, still, tour }: { spans: TraceSpan[]; selected: StationId | null; quality: Quality; still: boolean; tour: MutableRefObject<TourView> }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [spans, selected, invalidate]);
  const lights = Object.fromEntries(LOOP.map((id) => [id, lightOf(spans, id)])) as Record<StationId, Light>;
  const stops = useMemo(() => stopsOf(spans), [spans]);
  return (
    <group>
      <mesh position={[DECK.x, DECK_Y - 0.1, DECK.z]} receiveShadow><boxGeometry args={[DECK.w, 0.2, DECK.d]} /><meshStandardMaterial color="#9fb0c0" roughness={0.9} /></mesh>
      {LOOP.map((id, i) => <Path key={id} from={id} to={LOOP[(i + 1) % LOOP.length]!} color="#b8c7d4" width={0.025} />)}
      {/* Drawn from the start, fully transparent under the deck, so the number stones' shader is ready before the
          first leg appears (compiling it then would stutter the robot's first flight). */}
      <WarmUp />
      {stops.slice(1, MAX_LEGS + 1).map((st, i) => <Leg key={i} from={stops[i]!.station} to={st.station} n={i + 1} failed={st.failed} tour={tour} />)}
      {STATIONS.map((st) => (
        <Station key={st.id} id={st.id} name={st.name} light={lights[st.id]} used={lights[st.id] !== "idle"} picked={selected === st.id} still={still || quality === "low"}>
          {st.id === "library" && <><Shelves /><Dots spans={spans} /></>}
          {st.id === "warehouse" && <Doors spans={spans} still={still} />}
        </Station>
      ))}
      {quality === "full" && !still && couriers(spans) > 0 && <Couriers count={Math.min(8, couriers(spans))} still={still} />}
    </group>
  );
}
