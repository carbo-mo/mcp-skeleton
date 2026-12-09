"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

function Sea({ still }: { still: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(70, 46, 44, 28);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);
  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(({ clock }) => {
    if (still) return;
    const p = geo.attributes.position as THREE.BufferAttribute;
    const t = clock.elapsedTime * 0.7;
    for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) * 0.45 + t) * 0.09 + Math.cos(p.getZ(i) * 0.6 + t * 0.8) * 0.08);
    p.needsUpdate = true;
  });
  return <mesh ref={ref} geometry={geo} position={[0, -2.2, -12]} receiveShadow><meshStandardMaterial color="#2f6db3" roughness={0.55} metalness={0.15} flatShading /></mesh>;
}

/** Neutral backdrop: water and distant hills. Swap in your own scenery here. */
export default function Scenery({ still }: { still: boolean }) {
  return (
    <>
      <Sea still={still} />
      {[[-16, 3.4], [-9, 2.2], [0, 2.8], [10, 4], [19, 3]].map(([x, h]) => <mesh key={x} position={[x!, -2.2, -32]}><coneGeometry args={[7, h! * 1.5, 5]} /><meshStandardMaterial color="#5f83ad" flatShading /></mesh>)}
    </>
  );
}
