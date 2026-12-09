"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { canvas2d, crispTexture } from "../scene/texture";
import type { Passage } from "../work/work";

const MAX = 8;

function Card({ p, i, n, still, ended }: { p: Passage; i: number; n: number; still: boolean; ended: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  const texture = useMemo(() => {
    const { c: c, x: x } = canvas2d(96, 128);
    x.fillStyle = p.used ? "#e9b020" : "#d7e6f8";
    x.fillRect(0, 0, 96, 128);
    x.fillStyle = "#0e2a47";
    x.font = "bold 38px sans-serif";
    x.textAlign = "center";
    x.fillText(p.id, 48, 52);
    for (const y of [76, 92, 108]) x.fillRect(16, y, 64, 5);
    return crispTexture(c);
  }, [p.id, p.used]);
  useEffect(() => () => texture.dispose(), [texture]);
  useFrame(({ clock, camera }, rawDt) => {
    if (!ref.current || !mat.current) return;
    const dt = Math.min(rawDt, 0.05);
    const a = (i / n) * Math.PI * 2 + (still ? 0.6 : clock.elapsedTime * 0.35);
    const x = Math.cos(a) * 0.76;
    const z = Math.sin(a) * 0.76;
    const y = -0.2 + (i % 2) * 0.12;
    const k = still ? 1 : 1 - Math.exp(-4 * dt);
    // Cards fly in from the far left, where the library would be.
    ref.current.position.x += (x - ref.current.position.x) * k;
    ref.current.position.y += (y - ref.current.position.y) * k;
    ref.current.position.z += (z - ref.current.position.z) * k;
    ref.current.lookAt(camera.position);
    const want = ended && !p.used ? 0 : 0.95;
    mat.current.opacity += (want - mat.current.opacity) * (still ? 1 : 1 - Math.exp(-2 * dt));
    ref.current.visible = mat.current.opacity > 0.03;
  });
  return (
    <group ref={ref} position={[-5, 2, -5]} scale={p.used ? 1.15 : 1}>
      <mesh><planeGeometry args={[0.27, 0.36]} /><meshBasicMaterial ref={mat} map={texture} transparent opacity={0} side={THREE.DoubleSide} toneMapped={false} /></mesh>
    </group>
  );
}

/** One card per passage really found (the first 8, used ones first). Gold means the answer points at it. */
export default function Passages3D({ passages, ended, still }: { passages: Passage[]; ended: boolean; still: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [passages, ended, invalidate]);
  const shown = passages.length <= MAX ? passages : [...passages].sort((a, b) => Number(b.used) - Number(a.used)).slice(0, MAX);
  return <>{shown.map((p, i) => <Card key={p.id} p={p} i={i} n={shown.length} still={still} ended={ended} />)}</>;
}
