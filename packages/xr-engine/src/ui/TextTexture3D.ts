import * as THREE from 'three';

const FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const TEXT_RASTER_SCALE = 2;

export function textFont(weight: number, size: number): string {
  return `${weight} ${size}px ${FONT_FAMILY}`;
}

export function createTextCanvas(
  width: number,
  height: number,
  planeAspect = width / height
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.height = height * TEXT_RASTER_SCALE;
  canvas.width = Math.max(1, Math.round(canvas.height * planeAspect));
  canvas.getContext('2d')!.scale(canvas.width / width, canvas.height / height);
  return canvas;
}

export function createTextTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth?: number
): void {
  // Map the layout to the mesh, while keeping glyphs proportional on the final plane.
  const { a, d } = ctx.getTransform();
  const glyphScaleX = d / a;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(glyphScaleX, 1);
  if (maxWidth === undefined) ctx.fillText(text, 0, 0);
  else ctx.fillText(text, 0, 0, maxWidth / glyphScaleX);
  ctx.restore();
}
