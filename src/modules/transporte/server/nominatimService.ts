import crypto from 'crypto';
import { GeocodeRequestAddress, GeocodeResponseItem } from '../types';
import {
  hasMinimumAddressForGeocoding,
  normalizeAddressCacheKey,
  normalizeCep,
  normalizeTextKey,
} from '../utils/viagensDefaults';

export interface GeocacheEntry {
  chaveEndereco: string;
  lat: number | null;
  lng: number | null;
  status: 'localizado' | 'pendente';
  provedor?: 'google_maps' | 'nominatim';
  atualizadoEm: string;
}

export interface GeocacheAdapter {
  get(cacheId: string): Promise<GeocacheEntry | null>;
  set(cacheId: string, entry: GeocacheEntry): Promise<void>;
}

export interface NominatimRawResult {
  lat?: string;
  lon?: string;
  type?: string;
  class?: string;
  addresstype?: string;
  importance?: number;
  address?: {
    house_number?: string;
    road?: string;
    pedestrian?: string;
    suburb?: string;
    neighbourhood?: string;
    city?: string;
    town?: string;
    municipality?: string;
    village?: string;
    city_district?: string;
    state?: string;
    postcode?: string;
    country_code?: string;
  };
}

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<any>;
}>;

export const INSTITUTIONAL_USER_AGENT =
  'ColegioCrescer-TransporteEscolar/1.0 (coordenacao@crescercampinas.com.br)';

const DEFAULT_MIN_INTERVAL_MS = 1050;
const REQUEST_TIMEOUT_MS = 9000;

export function hashAddressKey(chaveEndereco: string): string {
  return crypto.createHash('sha256').update(chaveEndereco).digest('hex').slice(0, 40);
}

function extractCityCandidates(addr?: NominatimRawResult['address']): string[] {
  if (!addr) return [];
  return [
    addr.city,
    addr.town,
    addr.municipality,
    addr.village,
    addr.city_district,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => normalizeTextKey(v));
}

function isResultPreciseForAddress(
  result: NominatimRawResult,
  expectedCity: string
): { valid: boolean; reason?: string } {
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { valid: false, reason: 'Coordenadas inválidas retornadas pelo Nominatim' };
  }

  const normalizedExpectedCity = normalizeTextKey(expectedCity);
  const returnedCities = extractCityCandidates(result.address);
  if (
    returnedCities.length === 0 ||
    !returnedCities.some(
      (c) => c === normalizedExpectedCity || c.includes(normalizedExpectedCity) || normalizedExpectedCity.includes(c)
    )
  ) {
    return {
      valid: false,
      reason: 'Resultado fora da cidade informada — marcado como pendente para conferência manual',
    };
  }

  const houseNumber = result.address?.house_number;
  const broadTypes = new Set([
    'city',
    'town',
    'village',
    'municipality',
    'administrative',
    'state',
    'country',
    'suburb',
    'neighbourhood',
    'quarter',
    'postcode',
    'highway',
    'road',
    'residential',
  ]);

  const addresstype = normalizeTextKey(result.addresstype || '');
  const type = normalizeTextKey(result.type || '');

  if (!houseNumber || String(houseNumber).trim().length === 0) {
    return {
      valid: false,
      reason: 'Resultado aproximado sem numeração exata do imóvel — mantido como pendente',
    };
  }

  if ((broadTypes.has(addresstype) || broadTypes.has(type)) && !houseNumber) {
    return {
      valid: false,
      reason: 'Geocodificação aproximada em nível de via/bairro — mantido como pendente',
    };
  }

  return { valid: true };
}

export class NominatimGeocoder {
  private lastExternalCallAt = 0;
  private queue: Promise<void> = Promise.resolve();
  private readonly minIntervalMs: number;
  private readonly fetchImpl: FetchLike;
  private readonly cache: GeocacheAdapter;

  constructor(options: {
    cache: GeocacheAdapter;
    fetchImpl?: FetchLike;
    minIntervalMs?: number;
  }) {
    this.cache = options.cache;
    this.fetchImpl =
      options.fetchImpl ||
      ((url, init) => fetch(url, init as RequestInit));
    this.minIntervalMs =
      typeof options.minIntervalMs === 'number' && options.minIntervalMs >= 0
        ? options.minIntervalMs
        : DEFAULT_MIN_INTERVAL_MS;
  }

  private enqueueRateLimited<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const now = Date.now();
      const elapsed = now - this.lastExternalCallAt;
      if (this.lastExternalCallAt > 0 && elapsed < this.minIntervalMs) {
        const waitMs = this.minIntervalMs - elapsed;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.lastExternalCallAt = Date.now();
      return task();
    });
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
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

    // 1. Se o endereço atual já estiver localizado ou ajustado manualmente e sem alteração, não reconsulta
    if (
      (input.statusAtual === 'localizado' || input.statusAtual === 'ajustado_manual') &&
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
      };
    }

    // 2. Valida requisitos mínimos antes de qualquer consulta externa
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

    // 3. Verifica cache persistente no Firestore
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
        };
      }
    } catch {
      // Falha eventual ao ler cache não impede tentativa ao serviço, sem expor PII
    }

    // 4. Consulta ao Nominatim (OpenStreetMap) respeitando fila de 1 req/s
    try {
      const results = await this.enqueueRateLimited(async () => {
        const params = new URLSearchParams({
          format: 'jsonv2',
          addressdetails: '1',
          limit: '3',
          countrycodes: 'br',
          street: `${cleanInput.numero} ${cleanInput.logradouro}`,
          city: cleanInput.cidade,
        });
        if (cleanInput.cep) {
          params.set('postalcode', cleanInput.cep);
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          const response = await this.fetchImpl(
            `https://nominatim.openstreetmap.org/search?${params.toString()}`,
            {
              headers: {
                'User-Agent': INSTITUTIONAL_USER_AGENT,
                'Accept-Language': 'pt-BR,pt;q=0.9',
                Accept: 'application/json',
              },
              signal: controller.signal,
            }
          );

          if (!response.ok) {
            const err: any = new Error(`NOMINATIM_HTTP_${response.status}`);
            err.httpStatus = response.status;
            throw err;
          }

          const data = await response.json();
          return Array.isArray(data) ? (data as NominatimRawResult[]) : [];
        } finally {
          clearTimeout(timeout);
        }
      });

      if (!results || results.length === 0) {
        return {
          alunoId: input.alunoId,
          lat: null,
          lng: null,
          status: 'pendente',
          fromCache: false,
          chaveCache,
          motivo: 'Endereço não localizado no OpenStreetMap — ajuste manualmente no mapa',
        };
      }

      // Escolhe o primeiro resultado que atende estritamente aos critérios de precisão
      let chosen: NominatimRawResult | null = null;
      let lastReason = 'Resultado impreciso — mantido como pendente';

      for (const candidate of results) {
        const check = isResultPreciseForAddress(candidate, cleanInput.cidade);
        if (check.valid) {
          chosen = candidate;
          break;
        } else if (check.reason) {
          lastReason = check.reason;
        }
      }

      if (!chosen) {
        return {
          alunoId: input.alunoId,
          lat: null,
          lng: null,
          status: 'pendente',
          fromCache: false,
          chaveCache,
          motivo: lastReason,
        };
      }

      const lat = Number(chosen.lat);
      const lng = Number(chosen.lon);

      // Persiste resultado localizado no cache do Firestore
      await this.cache
        .set(cacheId, {
          chaveEndereco: chaveCache,
          lat,
          lng,
          status: 'localizado',
          atualizadoEm: new Date().toISOString(),
        })
        .catch(() => undefined);

      return {
        alunoId: input.alunoId,
        lat,
        lng,
        status: 'localizado',
        fromCache: false,
        chaveCache,
      };
    } catch {
      return {
        alunoId: input.alunoId,
        lat: null,
        lng: null,
        status: 'pendente',
        fromCache: false,
        chaveCache,
        serviceUnavailable: true,
        motivo:
          'Serviço gratuito Nominatim/OpenStreetMap indisponível no momento. Nenhuma coordenada foi inventada; tente novamente ou posicione manualmente.',
      };
    }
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
