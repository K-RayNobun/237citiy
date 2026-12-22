import type { BuildingRecord } from './diorama';

/**
 * Catégories de la couche overlay — synchronisées avec
 * scripts/build_overlay.py et src/utils/filters.ts (CATEGORY_META).
 */
export type OverlayCategory =
  | 'cafe'
  | 'restaurant'
  | 'mode'
  | 'tech'
  | 'beaute'
  | 'services'
  | 'public'
  | 'entreprise';

export interface OverlayRegisteredData {
  name: string;
  hours: { openHour: number; closeHour: number };
  services: string[];
  phone: string | null;
  verified: boolean;
}

export interface OverlayDesignSpec {
  bodyColor: string;
  roofAccent: string;
  heightBoost: number;
  variant: string;
}

/**
 * Entrée de la COUCHE 2 (overlay) : un bâtiment OSM sélectionné (≤5% de
 * l'inventaire, validé hors couloir routier) auquel on applique une
 * spécification complète — données enregistrées + design 3D amélioré.
 */
export interface OverlayEntry {
  /** ID OSM stable (way id) — ancre de réclamation commerce */
  osmId: string;
  /** registered = fiche complète ; spot = emplacement premium réclamable */
  status: 'registered' | 'spot';
  /** business = riche commerce doualaData ; poi = tag OSM réel ; named = nommé OSM ; fill = remplissage */
  origin: 'business' | 'poi' | 'named' | 'fill';
  category: OverlayCategory;
  label: string | null;
  districtId: string;
  registered: OverlayRegisteredData | null;
  design: OverlayDesignSpec;
  claim: { available: boolean; monthlyXaf: number | null };
  /** Commerces riches snappés sur cette empreinte (origin=business uniquement) */
  business?: BuildingRecord;
  /** Tags OSM bruts du POI détecté (origin=poi) */
  poi?: Record<string, string>;
}

export interface FeaturedOverlay {
  schema_version: string;
  generated_at: string;
  source_ir_hash: string | null;
  featured_pct: number;
  category_meta: Record<string, { label: string; color: string }>;
  entries: OverlayEntry[];
}
