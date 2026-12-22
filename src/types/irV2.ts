export type IrRoadClass =
  | 'motorway'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'residential'
  | 'footway';

export type IrStylePreset = 'diorama_pastel' | 'editorial_dark' | 'blueprint_clean';

export interface GeoBounds {
  min_lon: number;
  min_lat: number;
  max_lon: number;
  max_lat: number;
}

export interface IrNode {
  id: string;
  pos: [number, number];
  kind: 'intersection' | 'roundabout' | 'endpoint';
  radius?: number;
}

export interface IrPolygonFeature {
  id: string;
  kind: 'polygon';
  points: Array<[number, number]>;
  label: string | null;
  confidence: number;
  layer?: number;
  /** Sous-type de zone verte (parc, pelouse, terrain, cimetière, mangrove) */
  green_kind?: 'park' | 'grass' | 'pitch' | 'cemetery' | 'wetland';
}

export interface IrBuildingFootprint {
  id: string;
  points: Array<[number, number]>;
  height_m: number;
  levels?: number;
  label: string | null;
  confidence: number;
  /** Bâtiment « spécifique » réclamable par un commerce (~5% de l'inventaire) */
  featured?: boolean;
  /** Catégorie commerciale indicative pour la couleur du bâtiment réclamé */
  category?: 'cafe' | 'restaurant' | 'mode' | 'tech' | 'beaute' | 'services';
}

export interface IrRoadFeature {
  id: string;
  class: IrRoadClass;
  from_node: string;
  to_node: string;
  layer: number; // -1 tunnel, 0 ground, 1 bridge/viaduct
  width_hint: number;
  is_roundabout?: boolean;
  points: Array<[number, number]>;
  label: string | null;
  confidence: number;
}

export interface IrLandmark {
  id: string;
  label: string;
  pos: [number, number];
  kind: 'district' | 'poi' | 'roundabout';
  districtId?: string;
}

export interface IrStyleConfig {
  preset: IrStylePreset;
  palette: {
    bg: string;
    ground: string;
    water: string;
    parks: string;
    road_primary: string;
    road_secondary: string;
    road_local: string;
    buildings: string;
    accent: string;
  };
}

export interface IrQualityMetrics {
  iou_water: number | null;
  iou_parks: number | null;
  iou_roads: number | null;
  disconnected_edge_ratio: number;
  node_count: number;
  road_count: number;
  building_count: number;
  low_confidence_count: number;
  geometry_hash: string;
  checked_at: string;
}

export interface MapIrV2 {
  schema_version: '2.0';
  meta: {
    map_id: string;
    name: string;
    source: 'openstreetmap_overpass' | 'screenshot_cv' | 'hybrid_verified';
    method: 'vector_registration' | 'cv_skeletonization';
    coord_space: { width: number; height: number; aspect_preserved: boolean };
    geo_bounds: GeoBounds;
    crs: 'EPSG:3857';
    attribution: string;
    geometry_locked: boolean;
    geometry_hash: string;
    extracted_at: string;
  };
  topology: {
    nodes: IrNode[];
  };
  layers: {
    water: IrPolygonFeature[];
    parks: IrPolygonFeature[];
    roads: IrRoadFeature[];
    buildings: IrBuildingFootprint[];
    landmarks: IrLandmark[];
  };
  style: IrStyleConfig;
  qa?: IrQualityMetrics;
}

export interface SemanticPatchItem {
  id: string;
  target: 'road' | 'park' | 'water' | 'landmark';
  road_class?: IrRoadClass;
  layer?: -1 | 0 | 1;
  label?: string | null;
  confidence: number;
  note?: string;
}

export interface SemanticPatchResponse {
  patches: SemanticPatchItem[];
  summary: string;
  ambiguousIds: string[];
}

export interface RawOsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: Array<{ lat: number; lon: number }>;
  members?: Array<{
    type: string;
    ref: number;
    role: string;
    geometry?: Array<{ lat: number; lon: number }>;
  }>;
}

export interface RawOsmResponse {
  elements?: RawOsmElement[];
  osm3s?: { timestamp_osm_base?: string };
}
