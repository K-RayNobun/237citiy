import type {
  BuildingRecord,
  DistrictMeta,
  GroundingSource,
  SemanticMatchResult,
  ShopListing,
} from '../types/diorama';

export interface ShowcaseCopyResponse {
  tagline: string;
  promoIdea: string;
  promoCodeSuggestion: string;
}

export async function generateShopShowcase(
  shop: ShopListing,
  buildingName: string,
  districtName: string
): Promise<ShowcaseCopyResponse> {
  const res = await fetch('/api/gemini/showcase', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      shopName: shop.name,
      category: shop.category,
      summary: shop.summary,
      catalogItems: shop.catalog.map((c) => c.name),
      buildingName,
      districtName,
    }),
  });

  const data = (await res.json()) as Partial<ShowcaseCopyResponse> & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? 'Impossible de générer la vitrine pour le moment.');
  }
  return {
    tagline: data.tagline ?? '',
    promoIdea: data.promoIdea ?? '',
    promoCodeSuggestion: data.promoCodeSuggestion ?? '',
  };
}

export async function generateDistrictVibe(
  district: DistrictMeta,
  buildings: BuildingRecord[]
): Promise<{ summary: string; highlights: string[] }> {
  const venues = buildings
    .filter((b) => b.kind !== 'gray')
    .flatMap((b) =>
      b.shops.map((s) => ({
        name: s.name,
        category: s.category,
        crowdLevel: s.crowdLevel,
        hasPromo: Boolean(s.promo),
        summary: s.summary,
      }))
    );

  const res = await fetch('/api/gemini/vibe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      districtName: district.name,
      districtDescription: district.description,
      venues,
    }),
  });

  const data = (await res.json()) as {
    summary?: string;
    highlights?: string[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? "Impossible de résumer l'ambiance du quartier.");
  }
  return {
    summary: data.summary ?? '',
    highlights: data.highlights ?? [],
  };
}

export async function fetchDistrictSearchGrounding(
  districtName: string,
  topic: string
): Promise<{ text: string; sources: GroundingSource[] }> {
  const res = await fetch('/api/gemini/search-grounding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ districtName, topic }),
  });

  const data = (await res.json()) as {
    text?: string;
    sources?: GroundingSource[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? 'Recherche web actualisée indisponible.');
  }
  return {
    text: data.text ?? '',
    sources: data.sources ?? [],
  };
}

export async function semanticSearchShops(
  query: string,
  districtId: string
): Promise<SemanticMatchResult[]> {
  const res = await fetch('/api/search/semantic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, districtId }),
  });

  const data = (await res.json()) as {
    matches?: SemanticMatchResult[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error ?? 'Recherche sémantique indisponible.');
  }
  return data.matches ?? [];
}
