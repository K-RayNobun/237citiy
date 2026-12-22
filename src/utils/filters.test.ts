import test from 'node:test';
import assert from 'node:assert/strict';
import dataset from '../data/doualaData.json' with { type: 'json' };
import type { BuildingRecord } from '../types/diorama';
import {
  cosineSimilarity,
  getMatchingBuildingIds,
  isShopOpenAtHour,
  simulateBoostProjection,
  validateClaimForm,
} from './filters';

const buildings = dataset.buildings as BuildingRecord[];

test('isShopOpenAtHour respects standard daytime hours', () => {
  const cafe = buildings[0].shops[0];
  assert.equal(isShopOpenAtHour(cafe, 8), true);
  assert.equal(isShopOpenAtHour(cafe, 22), false);
});

test('cosineSimilarity handles identical, orthogonal, and mismatched vectors', () => {
  assert.equal(Math.round(cosineSimilarity([1, 2, 3], [1, 2, 3]) * 1000) / 1000, 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
});

test('getMatchingBuildingIds filters out gray blocks and honors category & promo', () => {
  const allAkwa = getMatchingBuildingIds(
    buildings,
    'akwa',
    { query: '', category: 'all', openNow: false, hasPromo: false, hasWhatsapp: false },
    14
  );
  assert.equal(allAkwa.has('akwa-gray-1'), false);
  assert.equal(allAkwa.has('akwa-galerie-liberte'), true);
  assert.equal(allAkwa.has('akwa-immeuble-palace-hub'), true);

  const cafeOnly = getMatchingBuildingIds(
    buildings,
    'akwa',
    { query: 'croissant', category: 'cafe', openNow: true, hasPromo: true, hasWhatsapp: true },
    9
  );
  assert.equal(cafeOnly.has('akwa-galerie-liberte'), true);
  assert.equal(cafeOnly.has('akwa-immeuble-palace-hub'), false);
});

test('validateClaimForm rejects incomplete inputs and accepts valid data', () => {
  assert.ok(
    validateClaimForm({ businessName: '', contactName: 'Paul', phone: '690112233', plan: 'gratuit' })
  );
  assert.ok(
    validateClaimForm({
      businessName: 'Salon Wouri',
      contactName: 'Paul',
      phone: '123',
      plan: 'boost',
    })
  );
  assert.equal(
    validateClaimForm({
      businessName: 'Salon Wouri',
      contactName: 'Paul',
      phone: '+237 690 11 22 33',
      plan: 'boost',
    }),
    null
  );
});

test('simulateBoostProjection scales views and clicks upward', () => {
  const proj = simulateBoostProjection(1000, 200);
  assert.ok(proj.boostViews > proj.freeViews);
  assert.ok(proj.boostClicks > proj.freeClicks);
});
