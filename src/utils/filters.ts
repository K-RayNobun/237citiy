import type {
  BuildingRecord,
  DistrictId,
  FilterState,
  ShopListing,
  VenueCategory,
} from '../types/diorama';

export const CATEGORY_META: Record<
  VenueCategory,
  { label: string; color: string; softBg: string; textHex: string }
> = {
  cafe: {
    label: 'Café & Boulangerie',
    color: '#E38A6E',
    softBg: '#FCEEE9',
    textHex: '#A64D31',
  },
  restaurant: {
    label: 'Restauration',
    color: '#EAB964',
    softBg: '#FDF5E5',
    textHex: '#946716',
  },
  mode: {
    label: 'Mode & Wax',
    color: '#D98CA3',
    softBg: '#F9EBF0',
    textHex: '#8E3E57',
  },
  tech: {
    label: 'Tech & Audio',
    color: '#7E9FD9',
    softBg: '#ECF2FB',
    textHex: '#355A9B',
  },
  beaute: {
    label: 'Beauté & Spa',
    color: '#9F8BD6',
    softBg: '#F2EEFB',
    textHex: '#5A4396',
  },
  services: {
    label: 'Services',
    color: '#72B49A',
    softBg: '#E9F5F0',
    textHex: '#2F6F56',
  },
  public: {
    label: 'Lieux publics',
    color: '#5FA8A0',
    softBg: '#E7F4F2',
    textHex: '#2E6B65',
  },
  entreprise: {
    label: 'Entreprises & Bureaux',
    color: '#8899C9',
    softBg: '#EEF1F9',
    textHex: '#43508A',
  },
};

/**
 * Checks whether a shop is currently open given an hour (0..23).
 * Uses deterministic hour parameter so it stays pure and unit-testable.
 */
export function isShopOpenAtHour(shop: ShopListing, hour: number): boolean {
  const { openHour, closeHour } = shop.hours;
  if (closeHour > openHour) {
    return hour >= openHour && hour < closeHour;
  }
  return hour >= openHour || hour < closeHour;
}

/**
 * Returns the primary color for a building based on its accent or first shop category.
 */
export function getBuildingAccentColor(building: BuildingRecord): string {
  if (building.kind === 'gray') return '#B8BEC6';
  if (building.roofAccent) return building.roofAccent;
  const firstShop = building.shops[0];
  if (!firstShop) return '#8FB3A8';
  return CATEGORY_META[firstShop.category]?.color ?? '#8FB3A8';
}

/**
 * Computes cosine similarity between two numeric embedding vectors.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/**
 * Filters shops within a building according to search text, category, open state, promos, and WhatsApp.
 */
export function getMatchingShops(
  building: BuildingRecord,
  filters: FilterState,
  currentHour = 14
): ShopListing[] {
  if (building.kind === 'gray') return [];
  const q = filters.query.trim().toLowerCase();

  return building.shops.filter((shop) => {
    if (filters.category !== 'all' && shop.category !== filters.category) {
      return false;
    }
    if (filters.openNow && !isShopOpenAtHour(shop, currentHour)) {
      return false;
    }
    if (filters.hasPromo && !shop.promo) {
      return false;
    }
    if (filters.hasWhatsapp && !shop.whatsapp && !shop.hasDelivery) {
      return false;
    }
    if (q) {
      const haystack = [
        shop.name,
        shop.summary,
        building.name,
        building.address,
        CATEGORY_META[shop.category].label,
        ...shop.catalog.map((item) => `${item.name} ${item.note ?? ''}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Filters buildings in a district and returns active IDs matching the current filters.
 */
export function getMatchingBuildingIds(
  buildings: BuildingRecord[],
  districtId: DistrictId,
  filters: FilterState,
  currentHour = 14
): Set<string> {
  const matched = new Set<string>();
  for (const b of buildings) {
    if (districtId !== 'all' && b.districtId !== districtId) continue;
    if (b.kind === 'gray') continue;
    if (getMatchingShops(b, filters, currentHour).length > 0) {
      matched.add(b.id);
    }
  }
  return matched;
}

/**
 * Formats XAF prices with clean thin-space grouping.
 */
export function formatXaf(amount: number): string {
  return `${amount.toLocaleString('fr-FR')} XAF`;
}

/**
 * Builds a clean WhatsApp deep link (no mock API call).
 */
export function buildWhatsAppLink(phone: string, shopName: string): string {
  const cleaned = phone.replace(/[^\d]/g, '');
  const text = encodeURIComponent(
    `Bonjour ${shopName}, je vous ai découvert sur Douala Diorama Maps.`
  );
  return `https://wa.me/${cleaned}?text=${text}`;
}

/**
 * Builds a Google Maps directions URL for fallback/external navigation.
 */
export function buildGoogleMapsDirectionsUrl(lat: number, lng: number, label: string): string {
  const dest = encodeURIComponent(`${lat},${lng}`);
  const q = encodeURIComponent(label);
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}&destination_place_id=&query=${q}`;
}

/**
 * Validates merchant claim form input.
 */
export interface ClaimFormInput {
  businessName: string;
  contactName: string;
  phone: string;
  plan: 'gratuit' | 'boost';
}

export function validateClaimForm(input: ClaimFormInput): string | null {
  if (input.businessName.trim().length < 2) {
    return 'Veuillez indiquer le nom de votre commerce.';
  }
  if (input.contactName.trim().length < 2) {
    return 'Veuillez renseigner le nom du responsable.';
  }
  const digits = input.phone.replace(/[^\d]/g, '');
  if (digits.length < 8) {
    return 'Veuillez saisir un numéro WhatsApp ou téléphone valide (min. 8 chiffres).';
  }
  return null;
}

/**
 * Simulates boosted click/view metrics for the Freemium comparison modal.
 */
export function simulateBoostProjection(baseViews: number, baseClicks: number) {
  const views = Math.max(baseViews, 600);
  const clicks = Math.max(baseClicks, 95);
  return {
    freeViews: views,
    freeClicks: clicks,
    boostViews: Math.round(views * 2.65),
    boostClicks: Math.round(clicks * 3.4),
  };
}
