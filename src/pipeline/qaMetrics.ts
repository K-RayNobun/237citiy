import type { MapIrV2 } from '../types/irV2';

/**
 * Renders the canonical IR v2 JSON into a crisp control/superposition Canvas
 * strictly matching the locked coordinate space & style palette (or vivid QA debug colors).
 */
export function renderIrControlCanvas(
  canvas: HTMLCanvasElement,
  ir: MapIrV2,
  options: {
    debugOverlay?: boolean;
    transparentBg?: boolean;
    showNodes?: boolean;
    showLabels?: boolean;
  } = {}
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width: cw, height: ch } = canvas;
  const { width: iw, height: ih } = ir.meta.coord_space;
  const scale = Math.min(cw / iw, ch / ih);
  const offX = (cw - iw * scale) / 2;
  const offY = (ch - ih * scale) / 2;

  ctx.clearRect(0, 0, cw, ch);
  if (!options.transparentBg) {
    ctx.fillStyle = ir.style.palette.ground;
    ctx.fillRect(0, 0, cw, ch);
  }

  ctx.save();
  ctx.translate(offX, offY);
  ctx.scale(scale, scale);

  // Water polygons
  for (const w of ir.layers.water) {
    if (w.points.length < 3) continue;
    ctx.beginPath();
    ctx.moveTo(w.points[0][0], w.points[0][1]);
    for (let i = 1; i < w.points.length; i++) ctx.lineTo(w.points[i][0], w.points[i][1]);
    ctx.closePath();
    ctx.fillStyle = options.debugOverlay ? 'rgba(14, 165, 233, 0.45)' : ir.style.palette.water;
    ctx.fill();
    if (options.debugOverlay) {
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 2 / scale;
      ctx.stroke();
    }
  }

  // Parks polygons
  for (const p of ir.layers.parks) {
    if (p.points.length < 3) continue;
    ctx.beginPath();
    ctx.moveTo(p.points[0][0], p.points[0][1]);
    for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i][0], p.points[i][1]);
    ctx.closePath();
    ctx.fillStyle = options.debugOverlay ? 'rgba(16, 185, 129, 0.45)' : ir.style.palette.parks;
    ctx.fill();
    if (options.debugOverlay) {
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 2 / scale;
      ctx.stroke();
    }
  }

  // Building footprints
  if (ir.layers.buildings.length > 0 && !options.debugOverlay) {
    ctx.fillStyle = ir.style.palette.buildings;
    for (const b of ir.layers.buildings) {
      if (b.points.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(b.points[0][0], b.points[0][1]);
      for (let i = 1; i < b.points.length; i++) ctx.lineTo(b.points[i][0], b.points[i][1]);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Roads sorted strictly by Z-order (layer: -1 tunnel, 0 ground, 1 bridge)
  const orderedRoads = [...ir.layers.roads].sort((a, b) => a.layer - b.layer);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const r of orderedRoads) {
    if (r.points.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(r.points[0][0], r.points[0][1]);
    for (let i = 1; i < r.points.length; i++) ctx.lineTo(r.points[i][0], r.points[i][1]);

    if (options.debugOverlay) {
      ctx.strokeStyle = r.confidence < 0.7 ? '#F59E0B' : '#EF4444';
      ctx.lineWidth = Math.max(2.5, r.width_hint * 0.45);
    } else {
      ctx.strokeStyle =
        r.class === 'motorway' || r.class === 'trunk' || r.class === 'primary'
          ? ir.style.palette.road_primary
          : r.class === 'secondary' || r.class === 'tertiary'
            ? ir.style.palette.road_secondary
            : ir.style.palette.road_local;
      ctx.lineWidth = Math.max(2, r.width_hint * 0.52);
    }
    ctx.stroke();
  }

  // Topological nodes (intersections & roundabouts)
  if (options.showNodes) {
    for (const n of ir.topology.nodes) {
      if (n.kind === 'endpoint') continue;
      ctx.beginPath();
      ctx.arc(n.pos[0], n.pos[1], n.kind === 'roundabout' ? 7 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = n.kind === 'roundabout' ? '#F59E0B' : '#3B82F6';
      ctx.fill();
    }
  }

  // District / Roundabout landmark labels
  if (options.showLabels) {
    ctx.font = '700 22px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const lm of ir.layers.landmarks) {
      const tx = Math.max(60, Math.min(iw - 60, lm.pos[0]));
      const ty = Math.max(24, Math.min(ih - 24, lm.pos[1]));
      const w = ctx.measureText(lm.label).width + 18;
      ctx.fillStyle = options.debugOverlay ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      ctx.roundRect(tx - w / 2, ty - 15, w, 30, 8);
      ctx.fill();
      ctx.fillStyle = options.debugOverlay ? '#FFFFFF' : '#0F172A';
      ctx.fillText(lm.label, tx, ty + 1);
    }
  }

  ctx.restore();
}
