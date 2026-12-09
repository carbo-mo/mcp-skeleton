"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { canvas2d, crispTexture } from "../scene/texture";
import { drawFace } from "./face";
import type { RobotState } from "./machine";

interface Pose { turn: number; lean: number; tilt: number; left: number; right: number; glow: string; lift: number }
const POSES: Record<RobotState, Pose> = {
  idle: { turn: -0.25, lean: 0, tilt: 0, left: 0, right: 0, glow: "#4a86e0", lift: 0 },
  listening: { turn: -0.65, lean: 0.22, tilt: 0.16, left: 0.1, right: 0.1, glow: "#6aa5f5", lift: -0.05 },
  thinking: { turn: -0.1, lean: 0.1, tilt: -0.1, left: 0.55, right: 0.35, glow: "#8fc7ff", lift: 0.05 },
  retrieving: { turn: 0.2, lean: -0.12, tilt: 0.08, left: 0.8, right: 0.8, glow: "#8fc7ff", lift: 0.1 },
  calling_tool: { turn: 0.1, lean: -0.06, tilt: 0, left: 0, right: 1.6, glow: "#e9b020", lift: 0.08 },
  streaming: { turn: -0.45, lean: 0.06, tilt: 0.04, left: 0.35, right: 0.2, glow: "#6aa5f5", lift: 0 },
  success: { turn: -0.3, lean: -0.1, tilt: 0.1, left: 1.75, right: 1.75, glow: "#ffd057", lift: 0.25 },
  error: { turn: -0.25, lean: 0.2, tilt: -0.16, left: -0.2, right: -0.2, glow: "#e8682f", lift: -0.12 },
  guiding: { turn: -0.1, lean: 0.08, tilt: 0.05, left: 0.4, right: 0.7, glow: "#e9b020", lift: 0.05 },
  needs_input: { turn: -0.75, lean: 0.1, tilt: 0.1, left: 0.2, right: 0.9, glow: "#e9b020", lift: 0.05 },
};

export default function Robot3D({ state, still, serious = false }: { state: RobotState; still: boolean; serious?: boolean }) {
  const root = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const left = useRef<THREE.Group>(null);
  const right = useRef<THREE.Group>(null);
  const board = useRef<THREE.Group>(null);
  const cards = useRef<THREE.Group>(null);
  const beam = useRef<THREE.Group>(null);
  const packet = useRef<THREE.Mesh>(null);
  const light = useRef<THREE.PointLight>(null);
  const invalidate = useThree((s) => s.invalidate);
  const lastFace = useRef({ at: -1, key: "" });

  const face = useMemo(() => {
    const { c: canvas, x: ctx } = canvas2d(256, 144);
    const texture = crispTexture(canvas);
    return { ctx, texture };
  }, []);
  const mat = useMemo(() => ({
    shell: new THREE.MeshStandardMaterial({ color: "#f3f6fa", roughness: 0.35, metalness: 0.1 }),
    dark: new THREE.MeshStandardMaterial({ color: "#22354a", roughness: 0.5, metalness: 0.4 }),
    visor: new THREE.MeshStandardMaterial({ color: "#06121f", roughness: 0.3 }),
    gold: new THREE.MeshStandardMaterial({ color: "#e9b020", roughness: 0.35, metalness: 0.55 }),
    glow: new THREE.MeshStandardMaterial({ color: "#0a1c33", emissive: "#4a86e0", emissiveIntensity: 1.6 }),
    holo: new THREE.MeshBasicMaterial({ color: "#8fc7ff", transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }),
    jet: new THREE.MeshBasicMaterial({ color: "#4a86e0", transparent: true, opacity: 0.35, depthWrite: false }),
  }), []);
  const target = useMemo(() => new THREE.Color(), []);
  useEffect(() => () => {
    face.texture.dispose();
    Object.values(mat).forEach((m) => m.dispose());
  }, [face, mat]);
  useEffect(() => invalidate(), [state, still, serious, invalidate]);

  useFrame(({ clock }, rawDt) => {
    if (!root.current || !head.current || !left.current || !right.current || !board.current || !cards.current || !beam.current || !packet.current || !light.current) return;
    const t = still ? 0 : clock.elapsedTime;
    const dt = Math.min(rawDt, 0.05);
    const p = POSES[state];
    // Blend towards the pose, so any state can interrupt any other. Still mode jumps straight to it.
    const go = (from: number, to: number, speed = 5) => (still ? to : THREE.MathUtils.damp(from, to, speed, dt));
    const look = state === "idle" ? Math.sin(t * 0.35) * 0.25 : 0;
    root.current.rotation.y = go(root.current.rotation.y, p.turn + look * 0.4);
    root.current.rotation.x = go(root.current.rotation.x, p.lean);
    root.current.position.y = go(root.current.position.y, p.lift) + (still ? 0 : Math.sin(t * 1.6) * 0.0012);
    head.current.position.y = 0.98 + Math.sin(t * 1.6) * 0.025;
    head.current.rotation.z = go(head.current.rotation.z, p.tilt);
    head.current.rotation.y = go(head.current.rotation.y, look);
    left.current.rotation.z = go(left.current.rotation.z, -p.left * 1.3);
    right.current.rotation.z = go(right.current.rotation.z, p.right * 1.3);
    const grow = (g: THREE.Object3D, on: boolean) => {
      const s = go(g.scale.x, on ? 1 : 0.001, 7);
      g.scale.setScalar(s);
      g.visible = s > 0.02;
    };
    grow(board.current, state === "thinking");
    grow(cards.current, state === "retrieving");
    grow(beam.current, state === "calling_tool");
    cards.current.rotation.y = t * 1.1;
    packet.current.position.x = still ? 0.6 : 0.55 - Math.cos(t * 3) * 0.5;
    target.set(p.glow);
    mat.glow.emissive.lerp(target, still ? 1 : 1 - Math.exp(-5 * dt));
    mat.glow.emissiveIntensity = 1.5 + Math.sin(t * 2) * 0.3;
    mat.jet.color.copy(mat.glow.emissive);
    light.current.color.copy(mat.glow.emissive);

    // Redraw the face at most 15 times a second, and only when it looks different.
    if (still || t - lastFace.current.at > 0.066) {
      lastFace.current.at = t;
      const blink = !still && t % 4.3 < 0.14;
      const mouth = state === "streaming" && !still ? Math.round(Math.abs(Math.sin(t * 9)) * 4) / 4 : 0.5;
      const scan = still ? 0.5 : Math.round(((t * 0.8) % 1) * 20) / 20;
      const key = `${serious}${state}${blink}${state === "streaming" ? mouth : ""}${state === "thinking" || state === "retrieving" ? scan : ""}`;
      if (key !== lastFace.current.key) {
        lastFace.current.key = key;
        drawFace(face.ctx, state, blink, mouth, scan, serious);
        face.texture.needsUpdate = true;
      }
    }
  });

  return (
    <group ref={root}>
      <pointLight ref={light} position={[0, 0.2, 1.4]} intensity={4} distance={5} />
      <mesh material={mat.shell} castShadow scale={[1, 1, 0.9]}><capsuleGeometry args={[0.5, 0.36, 8, 24]} /></mesh>
      <mesh material={mat.gold} position={[0, 0.1, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[1, 0.9, 1]}><torusGeometry args={[0.5, 0.04, 10, 40]} /></mesh>
      <mesh material={mat.glow} position={[0, -0.08, 0.42]} scale={[1, 1, 0.4]}><sphereGeometry args={[0.13, 20, 16]} /></mesh>
      <mesh material={mat.dark} position={[0, -0.66, 0]}><cylinderGeometry args={[0.28, 0.2, 0.16, 24]} /></mesh>
      <mesh material={mat.jet} position={[0, -0.98, 0]} rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.2, 0.5, 20, 1, true]} /></mesh>

      <group ref={head} position={[0, 0.98, 0]}>
        <mesh material={mat.shell} castShadow scale={[1.12, 0.82, 0.86]}><sphereGeometry args={[0.52, 32, 24]} /></mesh>
        <mesh material={mat.visor} position={[0, 0, 0.2]} scale={[1.02, 0.72, 0.6]}><sphereGeometry args={[0.46, 32, 24]} /></mesh>
        <mesh position={[0, 0, 0.2]} scale={[1.02, 0.72, 0.6]}><sphereGeometry args={[0.468, 32, 20, Math.PI / 2 - 0.85, 1.7, Math.PI / 2 - 0.68, 1.36]} /><meshBasicMaterial map={face.texture} toneMapped={false} /></mesh>
        {[-1, 1].map((s) => <mesh key={s} material={mat.gold} position={[s * 0.58, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.13, 0.13, 0.1, 20]} /></mesh>)}
        <mesh material={mat.dark} position={[0, 0.5, 0]}><cylinderGeometry args={[0.018, 0.018, 0.22, 8]} /></mesh>
        <mesh material={mat.glow} position={[0, 0.64, 0]}><sphereGeometry args={[0.06, 16, 12]} /></mesh>
      </group>

      {([[-1, left], [1, right]] as const).map(([s, ref]) => (
        <group key={s} ref={ref} position={[s * 0.58, 0.18, 0]}>
          <mesh material={mat.dark} position={[s * 0.12, -0.2, 0.06]} rotation={[0, 0, s * 0.3]}><capsuleGeometry args={[0.06, 0.26, 6, 12]} /></mesh>
          <mesh material={mat.shell} position={[s * 0.2, -0.44, 0.1]} castShadow><sphereGeometry args={[0.13, 20, 16]} /></mesh>
        </group>
      ))}

      <group ref={board} position={[-0.55, 0.1, 0.65]} rotation={[-0.3, 0.4, 0.05]} scale={0.001}>
        <mesh material={mat.holo}><planeGeometry args={[0.5, 0.64]} /></mesh>
        {[0.18, 0.06, -0.06, -0.18].map((y) => <mesh key={y} material={mat.gold} position={[0, y, 0.01]}><planeGeometry args={[0.36, 0.03]} /></mesh>)}
      </group>
      <group ref={cards} scale={0.001}>
        {/* A scanning ring. The cards that follow are the passages really found. */}
        <mesh material={mat.holo} rotation={[Math.PI / 2, 0, 0]} position={[0, -0.2, 0]}><torusGeometry args={[0.86, 0.018, 8, 48, Math.PI * 1.5]} /></mesh>
      </group>
      <group ref={beam} position={[0.9, 0.5, 0.1]} rotation={[0, 0, 1.75]} scale={0.001}>
        <mesh material={mat.jet} position={[0.55, 0, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.03, 0.03, 1.1, 8]} /></mesh>
        <mesh ref={packet} material={mat.gold}><boxGeometry args={[0.16, 0.16, 0.16]} /></mesh>
        <mesh material={mat.glow} position={[1.2, 0, 0]}><octahedronGeometry args={[0.16]} /></mesh>
      </group>
    </group>
  );
}
