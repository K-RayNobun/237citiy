import * as THREE from 'three';

/**
 * Generates a tileable stucco / architectural plaster bump texture.
 */
export function createPlasterBumpTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 1200; i++) {
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const v = 112 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft radial contact shadow disc texture.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(30, 41, 59, 0.34)');
  grad.addColorStop(0.55, 'rgba(30, 41, 59, 0.14)');
  grad.addColorStop(1, 'rgba(30, 41, 59, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a clean pastel asphalt road texture with center dashes and soft curbs.
 */
export function createRoadTexture(horizontal = false): THREE.CanvasTexture {
  const w = horizontal ? 256 : 128;
  const h = horizontal ? 128 : 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#8F9AA8';
  ctx.fillRect(0, 0, w, h);

  // Subtle asphalt grain
  let seed = horizontal ? 99 : 17;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  for (let i = 0; i < 650; i++) {
    const shade = 134 + Math.floor(rand() * 20);
    ctx.fillStyle = `rgb(${shade},${shade + 5},${shade + 12})`;
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }

  // Edge shoulder lines
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  if (horizontal) {
    ctx.fillRect(0, 8, w, 3);
    ctx.fillRect(0, h - 11, w, 3);
    for (let x = 14; x < w; x += 48) {
      ctx.fillRect(x, h / 2 - 2.5, 24, 5);
    }
  } else {
    ctx.fillRect(8, 0, 3, h);
    ctx.fillRect(w - 11, 0, 3, h);
    for (let y = 14; y < h; y += 48) {
      ctx.fillRect(w / 2 - 2.5, y, 5, 24);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (horizontal) tex.repeat.set(5, 1);
  else tex.repeat.set(1, 5);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a high-DPI floating 3D signboard CanvasTexture for active buildings.
 */
export function createSignboardTexture(options: {
  title: string;
  subtitle: string;
  accentColor: string;
  isBoosted: boolean;
  isMulti: boolean;
}): THREE.CanvasTexture {
  const width = 512;
  const height = 148;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, width, height);

  // Soft shadow backdrop
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
  roundRect(ctx, 16, 20, width - 32, height - 32, 26);
  ctx.fill();
  ctx.restore();

  // Main plaque card
  ctx.fillStyle = options.isBoosted ? '#FFFDF8' : '#FFFFFF';
  roundRect(ctx, 12, 12, width - 24, height - 32, 24);
  ctx.fill();

  // Border (warm subtle brass for Boost 3D, cool hairline for standard)
  ctx.lineWidth = options.isBoosted ? 6 : 3;
  ctx.strokeStyle = options.isBoosted ? '#D4A143' : 'rgba(30, 41, 59, 0.12)';
  roundRect(ctx, 12, 12, width - 24, height - 32, 24);
  ctx.stroke();

  // Category color block on left
  ctx.fillStyle = options.accentColor;
  roundRect(ctx, 28, 30, 18, height - 68, 9);
  ctx.fill();

  // Title text
  ctx.fillStyle = '#1E293B';
  ctx.font = '700 32px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textBaseline = 'middle';
  const truncatedTitle =
    options.title.length > 22 ? `${options.title.slice(0, 21)}…` : options.title;
  ctx.fillText(truncatedTitle, 64, 54);

  // Subtitle metadata text
  ctx.fillStyle = options.isBoosted ? '#9A6E1B' : '#64748B';
  ctx.font = '500 21px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  const sub = options.isBoosted
    ? `★ Boost 3D · ${options.subtitle}`
    : options.isMulti
      ? `Multi-boutiques · ${options.subtitle}`
      : options.subtitle;
  ctx.fillText(sub.slice(0, 34), 64, 92);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
