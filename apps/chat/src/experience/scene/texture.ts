import * as THREE from "three";

/** Canvas textures are drawn at twice their layout size, so text stays sharp on high-density screens and close-ups. */
export const TEXTURE_SCALE = 2;

/** A canvas whose drawing code still uses the layout size (w × h): only the backing pixels are doubled. */
export function canvas2d(w: number, h: number): { c: HTMLCanvasElement; x: CanvasRenderingContext2D } {
  const c = document.createElement("canvas");
  c.width = w * TEXTURE_SCALE;
  c.height = h * TEXTURE_SCALE;
  const x = c.getContext("2d")!;
  x.scale(TEXTURE_SCALE, TEXTURE_SCALE);
  return { c, x };
}

/** Mipmapped and anisotropic, so labels seen at an angle (the deck plaques) do not smear. */
export function crispTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  return t;
}
