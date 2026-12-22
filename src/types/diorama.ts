export type DistrictId = 'all' | 'akwa' | 'bonanjo' | 'bonapriso';

export type VenueCategory =
  | 'cafe'
  | 'restaurant'
  | 'mode'
  | 'tech'
  | 'beaute'
  | 'services'
  | 'public'
  | 'entreprise';

export type BuildingKind = 'single' | 'multi' | 'landmark' | 'gray';

export type ArchitecturalStyle =
  | 'modern_tower'
  | 'boutique_terrace'
  | 'colonial_arcade'
  | 'glass_pavilion'
  | 'gallery_hub'
  | 'block';

export interface CatalogItem {
  name: string;
  priceXaf: number;
  note?: string;
}

export interface VenuePromo {
  title: string;
  code: string;
  discountLabel: string;
  validUntil: string;
}

export interface ShopListing {
  id: string;
  name: string;
  category: VenueCategory;
  floor: string;
  summary: string;
  hours: {
    openHour: number;
    closeHour: number;
    label: string;
  };
  rating: number;
  whatsapp?: string;
  hasDelivery: boolean;
  isBoosted: boolean;
  imageUrl?: string;
  catalog: CatalogItem[];
  promo?: VenuePromo;
  crowdLevel: 'Calme' | 'Animé' | 'Très fréquenté';
  crowdPercent: number;
  simulatedViews: number;
  simulatedClicks: number;
}

export interface BuildingRecord {
  id: string;
  districtId: DistrictId;
  name: string;
  kind: BuildingKind;
  style: ArchitecturalStyle;
  address: string;
  placeId?: string;
  lat: number;
  lng: number;
  /** Diorama local grid coordinates (meters in miniature scale) */
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  rotationY?: number;
  roofAccent?: string;
  bodyColor?: string;
  shops: ShopListing[];
}

export interface DistrictMeta {
  id: DistrictId;
  name: string;
  subtitle: string;
  center: { lat: number; lng: number };
  zoom: number;
  cameraPosition: [number, number, number];
  cameraTarget: [number, number, number];
  groundTint: string;
  landmarks: string[];
  description: string;
}

export interface DoualaDataset {
  districts: DistrictMeta[];
  buildings: BuildingRecord[];
}

export interface FilterState {
  query: string;
  category: VenueCategory | 'all';
  openNow: boolean;
  hasPromo: boolean;
  hasWhatsapp: boolean;
}

export interface SemanticMatchResult {
  buildingId: string;
  shopId: string;
  score: number;
}

export interface GroundingSource {
  title?: string;
  url: string;
}
