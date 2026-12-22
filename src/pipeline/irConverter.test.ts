import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DOUALA_UNIFIED_BOUNDS,
  applySemanticPatchLocked,
  applyStylePresetLocked,
  computeCoordSpace,
  computeDisconnectedEdgeRatio,
  computeGeometryHash,
  convertOsmToIrV2,
  douglasPeucker,
  lonLatToMercator,
  projectLonLatToIr,
  verifyGeometryLock,
} from './irConverter';
import { closeMask, computeMaskIoU, dilateMask, erodeMask } from './cvVectorizer';

test('EPSG:3857 projection preserves relative Douala district positions', () => {
  const space = computeCoordSpace(DOUALA_UNIFIED_BOUNDS, 1000);
  const akwa = projectLonLatToIr(9.7085, 4.0511, DOUALA_UNIFIED_BOUNDS, space);
  const bonanjo = projectLonLatToIr(9.6908, 4.0429, DOUALA_UNIFIED_BOUNDS, space);
  const bonapriso = projectLonLatToIr(9.6993, 4.0268, DOUALA_UNIFIED_BOUNDS, space);

  // Bonanjo is west of Akwa
  assert.ok(bonanjo[0] < akwa[0], 'Bonanjo should be west of Akwa');
  // Bonapriso is south of both Akwa and Bonanjo (Y increases southward)
  assert.ok(bonapriso[1] > bonanjo[1], 'Bonapriso should be south of Bonanjo');
  assert.ok(bonapriso[1] > akwa[1], 'Bonapriso should be south of Akwa');
  // Mercator X strictly increases with longitude
  assert.ok(lonLatToMercator(9.71, 4.05)[0] > lonLatToMercator(9.69, 4.05)[0]);
});

test('Douglas-Peucker simplifies collinear points without losing bends', () => {
  const pts: Array<[number, number]> = [
    [0, 0],
    [10, 0.2],
    [20, 0],
    [30, 15],
    [40, 15],
  ];
  const simplified = douglasPeucker(pts, 1.0);
  assert.equal(simplified.length, 4);
  assert.deepEqual(simplified[0], [0, 0]);
  assert.deepEqual(simplified[simplified.length - 1], [40, 15]);
});

test('Geometry lock hash stays identical after style swap and semantic patch', () => {
  const ir = convertOsmToIrV2(
    {
      elements: [
        {
          type: 'way',
          id: 101,
          tags: { highway: 'primary', name: 'Boulevard de la Liberté' },
          geometry: [
            { lat: 4.048, lon: 9.706 },
            { lat: 4.052, lon: 9.709 },
            { lat: 4.055, lon: 9.712 },
          ],
        },
        {
          type: 'way',
          id: 102,
          tags: { leisure: 'park', name: 'Parc Test' },
          geometry: [
            { lat: 4.045, lon: 9.695 },
            { lat: 4.046, lon: 9.697 },
            { lat: 4.044, lon: 9.697 },
            { lat: 4.045, lon: 9.695 },
          ],
        },
      ],
    },
    {
      mapId: 'test_lock',
      name: 'Test Lock',
      bounds: DOUALA_UNIFIED_BOUNDS,
    }
  );

  assert.equal(verifyGeometryLock(ir), true);
  const originalPoints = ir.layers.roads[0].points;

  const styled = applyStylePresetLocked(ir, 'editorial_dark');
  assert.equal(styled.style.preset, 'editorial_dark');
  assert.equal(computeGeometryHash(styled), ir.meta.geometry_hash);

  const patched = applySemanticPatchLocked(styled, [
    {
      id: ir.layers.roads[0].id,
      target: 'road',
      label: 'Bd Liberté Renommé',
      layer: 1,
      confidence: 0.99,
    },
  ]);
  assert.equal(patched.layers.roads[0].label, 'Bd Liberté Renommé');
  assert.equal(patched.layers.roads[0].layer, 1);
  assert.deepEqual(patched.layers.roads[0].points, originalPoints);
  assert.equal(verifyGeometryLock(patched), true);
});

test('computeDisconnectedEdgeRatio distinguishes isolated segments from connected network', () => {
  const connected = computeDisconnectedEdgeRatio([
    { id: '1', class: 'primary', from_node: 'n1', to_node: 'n2', layer: 0, width_hint: 10, points: [[0, 0], [10, 0]], label: null, confidence: 1 },
    { id: '2', class: 'primary', from_node: 'n2', to_node: 'n3', layer: 0, width_hint: 10, points: [[10, 0], [20, 0]], label: null, confidence: 1 },
  ]);
  assert.equal(connected, 0);

  const isolated = computeDisconnectedEdgeRatio([
    { id: '1', class: 'primary', from_node: 'n1', to_node: 'n2', layer: 0, width_hint: 10, points: [[0, 0], [10, 0]], label: null, confidence: 1 },
    { id: '2', class: 'primary', from_node: 'n3', to_node: 'n4', layer: 0, width_hint: 10, points: [[50, 0], [60, 0]], label: null, confidence: 1 },
  ]);
  assert.equal(isolated, 1);
});

test('CV morphological close seals a 1-px gap and computeMaskIoU matches expected score', () => {
  // 5x5 grid with horizontal road broken at center pixel (2,2)
  const w = 5;
  const h = 5;
  const broken = new Uint8Array([
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
    1, 1, 0, 1, 1,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
  ]);
  const closed = closeMask(broken, w, h, 1);
  assert.equal(closed[2 * w + 2], 1, 'Gap inside road should be sealed by closing');

  assert.equal(computeMaskIoU(closed, closed), 1.0);
  const partial = dilateMask(erodeMask(closed, w, h, 0), w, h, 0);
  assert.ok(computeMaskIoU(broken, partial) >= 0.75);
});
