import { GeocodeRequestAddress, GeocodeResponseItem } from '../types';
import {
  hasMinimumAddressForGeocoding,
  normalizeAddressCacheKey,
  normalizeCep,
  normalizeTextKey,
} from '../utils/viagensDefaults';
import {
  FetchLike,
  GeocacheAdapter,
  hashAddressKey,
  NominatimGeocoder,
} from './nominatimService';

const GOOGLE_GEOCODE_ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json';
const GOOGLE_REQUEST_TIMEOUT_MS = 9000;
const GOOGLE_QUOTA_COOLDOWN_MS = 5 * 60 * 1000;

interface GoogleAddressComponent {
  long_name?: string;
  short_name?: string;
  types?: string[];
}

export interface GoogleGeocodeRawResult {
  formatted_address?: string;
  address_components?: GoogleAddressComponent[];
  geometry?: {
    location?: {
      lat?: number;
      lng?: number;
    };
    location_type?:
      | 'ROOFTOP'
      | 'RANGE_INTERPOLATED'
      | 'GEOMETRIC_CENTER'
      | 'APPROXIMATE'
      | string;
  };
}

export interface GoogleGeocodeApiResponse {
  status?: string;
  error_message?: string;
  results?: GoogleGeocodeRawResult[];
}

function extractGoogleCityCandidates(
  components?: GoogleAddressComponent[]
): string[] {
  if (!Array.isArray(components)) return [];
  const cityTypes = new Set([
    'administrative_area_level_2',
    'locality',
    'administrative_area_level_3',
    'sublocality_level_1',
  ]);
  const names: string[] = [];
  for (const comp of components) {
    if (!Array.isArray(comp.types)) continue;
    if (comp.types.some((t) => cityTypes.has(t))) {
      if (comp.long_name?.trim()) names.push(normalizeTextKey(comp.long_name));
      if (comp.short_name?.trim()) names.push(normalizeTextKey(comp.short_name));
    }
  }
  return names;
}

function hasGoogleStreetNumber(components?: GoogleAddressComponent[]): boolean {
  if (!Array.isArray(components)) return false;
  return components.some(
    (c) =>
      Array.isArray(c.types) &&
      c.types.includes('street_number') &&
      Boolean((c.long_name || c.short_name || '').trim())
  );
}

export function validateGoogleGeocodePrecision(
  result: GoogleGeocodeRawResult,
  expectedCity: string
): { valid: boolean; lat?: number; lng?: number; reason?: string } {
  const lat = Number(result.geometry?.location?.lat);
  const lng = Number(result.geometry?.location?.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return {
      valid: false,
      reason: 'Coordenadas inválidas retornadas pela Google Maps Geocoding API',
    };
  }

  const normalizedExpectedCity = normalizeTextKey(expectedCity);
  const returnedCities = extractGoogleCityCandidates(result.address_components);
  if (
    returnedCities.length === 0 ||
    !returnedCities.some(
      (c) =>
        c === normalizedExpectedCity ||
        c.includes(normalizedExpectedCity) ||
        normalizedExpectedCity.includes(c)
    )
  ) {
    return {
      valid: false,
      reason:
        'Resultado fora da cidade informada — marcado como pendente para conferência manual',
    };
  }

  const locationType = String(result.geometry?.location_type || '').toUpperCase();
  const hasNumber = hasGoogleStreetNumber(result.address_components);

  if (locationType === 'APPROXIMATE' || locationType === 'GEOMETRIC_CENTER') {
    return {
      valid: false,
      reason: `Resultado aproximado (${locationType}${hasNumber ? '' : ' sem número de rua'}) — mantido como pendente`,
    };
  }

  if (
    (locationType === 'ROOFTOP' || locationType === 'RANGE_INTERPOLATED') &&
    hasNumber
  ) {
    return { valid: true, lat, lng };
  }

  return {
    valid: false,
    reason:
      'Resultado sem numeração exata do imóvel (street_number) — mantido como pendente',
  };
}

export class HybridTransporteGeocoder {
  private readonly cache: GeocacheAdapter;
  private readonly fetchImpl: FetchLike;
  private readonly googleApiKeyOverride?: string;
  private readonly nominatimFallback: NominatimGeocoder;
  private googleBlockedUntil = 0;

  constructor(options: {
    cache: GeocacheAdapter;
    fetchImpl?: FetchLike;
    googleApiKey?: string;
    nominatimMinIntervalMs?: number;
  }) {
    this.cache = options.cache;
    this.fetchImpl =
      options.fetchImpl || ((url, init) => fetch(url, init as RequestInit));
    this.googleApiKeyOverride = options.googleApiKey;
    this.nominatimFallback = new NominatimGeocoder({
      cache: this.cache,
      fetchImpl: this.fetchImpl,
      minIntervalMs: options.nominatimMinIntervalMs,
    });
  }

  private getGoogleApiKey(): string {
    const raw =
      this.googleApiKeyOverride !== undefined
        ? this.googleApiKeyOverride
        : process.env.GOOGLE_MAPS_API_KEY || '';
    const trimmed = String(raw).trim();
    if (
      !trimmed ||
      trimmed === 'MY_GOOGLE_MAPS_API_KEY' ||
      trimmed.startsWith('YOUR_')
    ) {
      return '';
    }
    return trimmed;
  }

  public isGoogleConfigured(): boolean {
    return Boolean(this.getGoogleApiKey());
  }

  private async queryGoogleMaps(cleanInput: {
    logradouro: string;
    numero: string;
    complemento: string;
    bairro: string;
    cidade: string;
    cep: string;
  }): Promise<
    | { ok: true; results: GoogleGeocodeRawResult[]; zeroResults: boolean }
    | { ok: false; fallbackToNominatim: boolean; quotaOrLimit?: boolean }
  > {
    const apiKey = this.getGoogleApiKey();
    if (!apiKey) {
      return { ok: false, fallbackToNominatim: true };
    }
    if (Date.now() < this.googleBlockedUntil) {
      return { ok: false, fallbackToNominatim: true, quotaOrLimit: true };
    }

    const addressParts = [
      `${cleanInput.logradouro}, ${cleanInput.numero}`,
      cleanInput.bairro,
      cleanInput.cidade,
      cleanInput.cep ? `CEP ${cleanInput.cep}` : '',
      'Brasil',
    ].filter(Boolean);

    const componentsParts = ['country:BR'];
    if (cleanInput.cep) {
      componentsParts.push(`postal_code:${cleanInput.cep}`);
    }

    const params = new URLSearchParams({
      address: addressParts.join(', '),
      components: componentsParts.join('|'),
      language: 'pt-BR',
      region: 'br',
      key: apiKey,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GOOGLE_REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchImpl(
        `${GOOGLE_GEOCODE_ENDPOINT}?${params.toString()}`,
        {
          headers: {
            Accept: 'application/json',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          signal: controller.signal,
        }
      );

      if (response.status === 429 || response.status === 403) {
        this.googleBlockedUntil = Date.now() + GOOGLE_QUOTA_COOLDOWN_MS;
        return { ok: false, fallbackToNominatim: true, quotaOrLimit: true };
      }

      if (!response.ok) {
        return { ok: false, fallbackToNominatim: true };
      }

      const payload = (await response.json()) as GoogleGeocodeApiResponse;
      const status = String(payload?.status || '').toUpperCase();

      if (status === 'OK') {
        return {
          ok: true,
          results: Array.isArray(payload.results) ? payload.results : [],
          zeroResults: false,
        };
      }

      if (status === 'ZERO_RESULTS') {
        return { ok: true, results: [], zeroResults: true };
      }

      if (
        status === 'OVER_DAILY_LIMIT' ||
        status === 'OVER_QUERY_LIMIT' ||
        status === 'REQUEST_DENIED'
      ) {
        this.googleBlockedUntil = Date.now() + GOOGLE_QUOTA_COOLDOWN_MS;
        return { ok: false, fallbackToNominatim: true, quotaOrLimit: true };
      }

      return { ok: false, fallbackToNominatim: true };
    } catch {
      return { ok: false, fallbackToNominatim: true };
    } finally {
      clearTimeout(timeout);
    }
  }

  async geocodeOne(input: GeocodeRequestAddress): Promise<GeocodeResponseItem> {
    const cleanInput = {
      logradouro: String(input.logradouro || '').trim(),
      numero: String(input.numero || '').trim(),
      complemento: String(input.complemento || '').trim(),
      bairro: String(input.bairro || '').trim(),
      cidade: String(input.cidade || '').trim(),
      cep: normalizeCep(input.cep),
    };

    const chaveCache = normalizeAddressCacheKey(cleanInput);

    // 1. Reuso imediato quando o endereço do aluno já está localizado ou ajustado manualmente sem alteração
    if (
      (input.statusAtual === 'localizado' ||
        input.statusAtual === 'ajustado_manual') &&
      input.chaveCacheAtual &&
      input.chaveCacheAtual === chaveCache &&
      typeof input.latAtual === 'number' &&
      Number.isFinite(input.latAtual) &&
      typeof input.lngAtual === 'number' &&
      Number.isFinite(input.lngAtual)
    ) {
      return {
        alunoId: input.alunoId,
        lat: input.latAtual,
        lng: input.lngAtual,
        status: input.statusAtual,
        fromCache: true,
        chaveCache,
        provedor: 'cache',
      };
    }

    // 2. Validação mínima antes de consumir qualquer API externa
    const minCheck = hasMinimumAddressForGeocoding(cleanInput);
    if (!minCheck.ok) {
      return {
        alunoId: input.alunoId,
        lat: null,
        lng: null,
        status: 'pendente',
        fromCache: false,
        chaveCache,
        motivo: minCheck.reason || 'Endereço incompleto — marcado como pendente',
      };
    }

    // 3. Cache definitivo no Firestore (transporte_geocache)
    const cacheId = hashAddressKey(chaveCache);
    try {
      const cached = await this.cache.get(cacheId);
      if (
        cached &&
        cached.status === 'localizado' &&
        typeof cached.lat === 'number' &&
        Number.isFinite(cached.lat) &&
        typeof cached.lng === 'number' &&
        Number.isFinite(cached.lng)
      ) {
        return {
          alunoId: input.alunoId,
          lat: cached.lat,
          lng: cached.lng,
          status: 'localizado',
          fromCache: true,
          chaveCache,
          provedor: 'cache',
        };
      }
    } catch {
      // Falha eventual ao ler cache não interrompe a geocodificação
    }

    // 4. Provedor principal: Google Maps Geocoding API (exclusivo servidor)
    if (this.isGoogleConfigured()) {
      const googleRes = await this.queryGoogleMaps(cleanInput);

      if (googleRes.ok) {
        if (googleRes.zeroResults || googleRes.results.length === 0) {
          return {
            alunoId: input.alunoId,
            lat: null,
            lng: null,
            status: 'pendente',
            fromCache: false,
            chaveCache,
            provedor: 'google_maps',
            motivo:
              'Endereço não localizado no Google Maps — ajuste manualmente no mapa',
          };
        }

        let validCoords: { lat: number; lng: number } | null = null;
        let lastReason = 'Resultado impreciso — mantido como pendente';

        for (const candidate of googleRes.results) {
          const check = validateGoogleGeocodePrecision(candidate, cleanInput.cidade);
          if (check.valid && check.lat !== undefined && check.lng !== undefined) {
            validCoords = { lat: check.lat, lng: check.lng };
            break;
          } else if (check.reason) {
            lastReason = check.reason;
          }
        }

        if (!validCoords) {
          return {
            alunoId: input.alunoId,
            lat: null,
            lng: null,
            status: 'pendente',
            fromCache: false,
            chaveCache,
            provedor: 'google_maps',
            motivo: lastReason,
          };
        }

        await this.cache
          .set(cacheId, {
            chaveEndereco: chaveCache,
            lat: validCoords.lat,
            lng: validCoords.lng,
            status: 'localizado',
            provedor: 'google_maps',
            atualizadoEm: new Date().toISOString(),
          })
          .catch(() => undefined);

        return {
          alunoId: input.alunoId,
          lat: validCoords.lat,
          lng: validCoords.lng,
          status: 'localizado',
          fromCache: false,
          chaveCache,
          provedor: 'google_maps',
        };
      }
    }

    // 5. Fallback gratuito automático: OpenStreetMap Nominatim
    const nominatimRes = await this.nominatimFallback.geocodeOne(input);
    return {
      ...nominatimRes,
      provedor: nominatimRes.fromCache ? 'cache' : 'nominatim',
    };
  }

  async geocodeBatch(items: GeocodeRequestAddress[]): Promise<{
    results: GeocodeResponseItem[];
    serviceUnavailableCount: number;
    cacheHits: number;
  }> {
    const results: GeocodeResponseItem[] = [];
    let serviceUnavailableCount = 0;
    let cacheHits = 0;

    for (const item of items) {
      const res = await this.geocodeOne(item);
      if (res.fromCache) cacheHits += 1;
      if (res.serviceUnavailable) serviceUnavailableCount += 1;
      results.push(res);
    }

    return {
      results,
      serviceUnavailableCount,
      cacheHits,
    };
  }
}
