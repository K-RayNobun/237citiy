import { useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Map3D,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import type { BuildingRecord, DistrictMeta } from '../types/diorama';
import { getMapsProviderConfig, type MapsMode } from '../services/mapsProvider';
import { getBuildingAccentColor } from '../utils/filters';
import { AlertCircle, Navigation } from 'lucide-react';

interface GoogleMapsViewProps {
  mode: MapsMode;
  district: DistrictMeta;
  buildings: BuildingRecord[];
  matchedBuildingIds: Set<string>;
  selectedBuilding: BuildingRecord | null;
  routeOrigin: { lat: number; lng: number } | null;
  onSelectBuilding: (building: BuildingRecord) => void;
  onClearRoute: () => void;
}

interface PolylineLike {
  setMap: (map: unknown | null) => void;
}

interface ComputeRouteResult {
  routes?: Array<{
    createPolylines: (opts: {
      strokeColor: string;
      strokeWeight: number;
      strokeOpacity: number;
    }) => PolylineLike[];
    distanceMeters?: number;
    durationMillis?: number;
  }>;
}

interface RoutesLibLike {
  Route: {
    computeRoutes: (req: {
      origin: { lat: number; lng: number };
      destination: { lat: number; lng: number };
      travelMode: string;
      fields: string[];
    }) => Promise<ComputeRouteResult>;
  };
}

function RoutePolylineLayer({
  origin,
  destination,
  onSummary,
}: {
  origin: { lat: number; lng: number } | null;
  destination: { lat: number; lng: number } | null;
  onSummary: (info: string | null) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes') as unknown as RoutesLibLike | null;
  const polylinesRef = useRef<PolylineLike[]>([]);
  const lastKeyRef = useRef<string | null>(null);
  const onSummaryRef = useRef(onSummary);
  onSummaryRef.current = onSummary;

  const originKey = origin ? `${origin.lat},${origin.lng}` : '';
  const destKey = destination ? `${destination.lat},${destination.lng}` : '';

  useEffect(() => {
    if (!originKey || !destKey || !map || !routesLib) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastKeyRef.current = null;
      onSummaryRef.current(null);
      return;
    }

    const requestKey = `${originKey}->${destKey}`;
    if (lastKeyRef.current === requestKey) return;

    let cancelled = false;
    const [oLat, oLng] = originKey.split(',').map(Number);
    const [dLat, dLng] = destKey.split(',').map(Number);

    routesLib.Route.computeRoutes({
      origin: { lat: oLat, lng: oLng },
      destination: { lat: dLat, lng: dLng },
      travelMode: 'DRIVING',
      fields: ['path', 'distanceMeters', 'durationMillis'],
    })
      .then((res: ComputeRouteResult) => {
        if (cancelled) return;
        lastKeyRef.current = requestKey;
        polylinesRef.current.forEach((p) => p.setMap(null));
        polylinesRef.current = [];

        const route = res.routes?.[0];
        if (!route) {
          onSummaryRef.current('Aucun itinéraire trouvé.');
          return;
        }
        const created = route.createPolylines({
          strokeColor: '#3B6CB7',
          strokeWeight: 5,
          strokeOpacity: 0.9,
        });
        created.forEach((p: PolylineLike) => p.setMap(map));
        polylinesRef.current = created;

        const km = ((route.distanceMeters ?? 0) / 1000).toFixed(1);
        const mins = Math.max(1, Math.round((route.durationMillis ?? 0) / 60000));
        onSummaryRef.current(`${km} km · ~${mins} min en voiture`);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        lastKeyRef.current = requestKey;
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onSummaryRef.current("Itinéraire indisponible (vérifiez l'activation Routes API).");
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey]);

  return null;
}

export function GoogleMapsView({
  mode,
  district,
  buildings,
  matchedBuildingIds,
  selectedBuilding,
  routeOrigin,
  onSelectBuilding,
  onClearRoute,
}: GoogleMapsViewProps) {
  const config = getMapsProviderConfig();
  const [routeSummary, setRouteSummary] = useState<string | null>(null);
  const [use3D, setUse3D] = useState(mode === 'google-3d' && config.photorealistic3dEnabled);

  useEffect(() => {
    setUse3D(mode === 'google-3d');
  }, [mode]);

  if (!config.hasLiveKey) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#E8F1F6] p-6">
        <div className="max-w-md rounded-2xl bg-white p-6 shadow-md border border-slate-200/80">
          <div className="flex items-center gap-2.5 text-slate-900">
            <AlertCircle className="h-5 w-5 text-amber-600 shrink-0" />
            <h2 className="font-display text-lg font-semibold">
              Clé Google Maps non détectée
            </h2>
          </div>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
            Renseignez <span className="font-mono text-xs">VITE_GOOGLE_MAPS_API_KEY</span> dans
            votre environnement pour afficher la carte interactive Google Maps Platform et le calcul
            d’itinéraires Routes API. La maquette 3D pastel reste disponible à tout moment.
          </p>
        </div>
      </div>
    );
  }

  const activeBuildings = buildings.filter((b) => b.kind !== 'gray');

  return (
    <div className="relative h-full w-full" data-testid="google-maps-viewport">
      <APIProvider
        apiKey={config.apiKey}
        language="fr"
        region="CM"
        version={use3D ? 'alpha' : 'weekly'}
      >
        {use3D ? (
          <Map3D
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            mode="SATELLITE"
            defaultCenter={{
              lat: district.center.lat,
              lng: district.center.lng,
              altitude: 25,
            }}
            defaultRange={760}
            defaultHeading={22}
            defaultTilt={62}
            defaultRoll={0}
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          <GoogleMap
            key={district.id}
            mapId={config.mapId}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            defaultCenter={district.center}
            defaultZoom={district.zoom}
            gestureHandling="greedy"
            disableDefaultUI
            zoomControl
            style={{ width: '100%', height: '100%' }}
          >
            {activeBuildings.map((b) => {
              const isMatched = matchedBuildingIds.has(b.id);
              const isSelected = selectedBuilding?.id === b.id;
              const accent = getBuildingAccentColor(b);
              return (
                <AdvancedMarker
                  key={b.id}
                  position={{ lat: b.lat, lng: b.lng }}
                  title={b.name}
                  zIndex={isSelected ? 50 : isMatched ? 10 : 1}
                  onClick={() => onSelectBuilding(b)}
                >
                  <Pin
                    background={isMatched || isSelected ? accent : '#CBD5E1'}
                    borderColor={isSelected ? '#1E293B' : '#FFFFFF'}
                    glyphColor="#FFFFFF"
                    glyphText={b.kind === 'multi' ? String(b.shops.length) : ''}
                    scale={isSelected ? 1.25 : 1}
                  />
                </AdvancedMarker>
              );
            })}

            <RoutePolylineLayer
              origin={routeOrigin}
              destination={
                selectedBuilding && routeOrigin
                  ? { lat: selectedBuilding.lat, lng: selectedBuilding.lng }
                  : null
              }
              onSummary={setRouteSummary}
            />
          </GoogleMap>
        )}
      </APIProvider>

      {routeSummary && (
        <div className="absolute bottom-24 left-1/2 z-20 -translate-x-1/2 flex items-center gap-3 rounded-xl bg-white px-4 py-2.5 text-sm shadow-lg border border-slate-200/80">
          <Navigation className="h-4 w-4 text-sky-700 shrink-0" />
          <span className="font-medium text-slate-900 font-mono-num">{routeSummary}</span>
          <button
            type="button"
            onClick={() => {
              setRouteSummary(null);
              onClearRoute();
            }}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
          >
            Effacer
          </button>
        </div>
      )}

      <div className="absolute bottom-24 right-4 z-20 hidden sm:flex items-center gap-2 rounded-lg bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-600 shadow-sm border border-slate-200/70">
        <span>{use3D ? 'Tuiles 3D photoréalistes Google' : 'Google Maps Platform'}</span>
        <button
          type="button"
          onClick={() => setUse3D((v) => !v)}
          className="font-medium text-slate-900 underline underline-offset-2 hover:text-sky-700 whitespace-nowrap"
        >
          {use3D ? 'Passer en 2D' : 'Essayer 3D'}
        </button>
      </div>
    </div>
  );
}
