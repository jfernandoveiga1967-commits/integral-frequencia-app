import crypto from 'crypto';
import {
  GeocodeRequestAddress,
  GeocodeResponseItem,
  TransporteEnderecoPrecisao,
} from '../types';
import {
  extractCepDigits,
  hasMinimumAddressForGeocoding,
  isNumeroEnderecoValido,
  isRmcCity,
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
  precisao?: TransporteEnderecoPrecisao;
  cidadeCorrigida?: string | null;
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
  display_name?: string;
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

function extractCityCandidatesWithRaw(
  addr?: NominatimRawResult['address']
): Array<{ norm: string; raw: string }> {
  if (!addr) return [];
  return [
    addr.city,
    addr.town,
    addr.municipality,
    addr.village,
    addr.city_district,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => ({ norm: normalizeTextKey(v), raw: v.trim() }));
}

function isResultPreciseForAddress(
  result: NominatimRawResult,
  expectedCity: string,
  expectedCep?: string,
  options?: { allowApproxCep?: boolean }
): {
  valid: boolean;
  reason?: string;
  cidadeCorrigida?: string | null;
  precisao?: TransporteEnderecoPrecisao;
} {
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { valid: false, reason: 'Coordenadas inválidas retornadas pelo Nominatim' };
  }

  const normalizedExpectedCity = normalizeTextKey(expectedCity);
  const expectedCepDigits = extractCepDigits(expectedCep);
  const returnedCepDigits = extractCepDigits(result.address?.postcode);
  const returnedCities = extractCityCandidatesWithRaw(result.address);

  const exactCityMatch = returnedCities.find(
    (c) =>
      c.norm === normalizedExpectedCity ||
      c.norm.includes(normalizedExpectedCity) ||
      normalizedExpectedCity.includes(c.norm)
  );

  let cidadeCorrigida: string | null = null;
  if (!exactCityMatch) {
    const cepMatches =
      expectedCepDigits.length === 8 &&
      returnedCepDigits.length === 8 &&
      expectedCepDigits === returnedCepDigits;
    const rmcCandidate = returnedCities.find((c) => isRmcCity(c.norm));

    if (cepMatches && rmcCandidate) {
      cidadeCorrigida = rmcCandidate.raw;
    } else if (
      options?.allowApproxCep &&
      expectedCepDigits.length === 8 &&
      !returnedCepDigits &&
      isRmcCity(expectedCity) &&
      rmcCandidate
    ) {
      cidadeCorrigida =
        rmcCandidate.norm !== normalizedExpectedCity ? rmcCandidate.raw : null;
    } else {
      return {
        valid: false,
        reason: 'Resultado fora da cidade informada — marcado como pendente para conferência manual',
      };
    }
  }

  const houseNumber = result.address?.house_number;
  if (houseNumber && String(houseNumber).trim().length > 0) {
    return { valid: true, cidadeCorrigida, precisao: 'exata' };
  }

  const addresstype = normalizeTextKey(result.addresstype || '');
  const type = normalizeTextKey(result.type || '');
  const condoTypes = new Set(['apartments', 'residential', 'building', 'gate', 'entrance', 'house']);
  if (
    (condoTypes.has(addresstype) || condoTypes.has(type)) &&
    expectedCepDigits.length === 8 &&
    returnedCepDigits === expectedCepDigits
  ) {
    return { valid: true, cidadeCorrigida, precisao: 'condominio' };
  }

  if (options?.allowApproxCep) {
    return { valid: true, cidadeCorrigida, precisao: 'aproximada_cep' };
  }

  return {
    valid: false,
    reason: 'Resultado aproximado sem numeração exata do imóvel — mantido como pendente',
  };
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

  private async queryNominatimParams(
    paramsObj: Record<string, string>
  ): Promise<NominatimRawResult[]> {
    return this.enqueueRateLimited(async () => {
      const params = new URLSearchParams({
        format: 'jsonv2',
        addressdetails: '1',
        limit: '4',
        countrycodes: 'br',
        ...paramsObj,
      });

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
  }

  async searchFreeform(queryText: string): Promise<{
    lat: number;
    lng: number;
    label: string;
  } | null> {
    const clean = String(queryText || '').trim();
    if (!clean) return null;

    const digits = extractCepDigits(clean);
    const params: Record<string, string> =
      digits.length === 8 && /^[\d.\-\s]+$/.test(clean)
        ? { postalcode: `${digits.slice(0, 5)}-${digits.slice(5)}`, country: 'Brasil' }
        : { q: `${clean}, Brasil` };

    const results = await this.queryNominatimParams(params);
    for (const r of results) {
      const lat = Number(r.lat);
      const lng = Number(r.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          label: r.display_name || clean,
        };
      }
    }
    return null;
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
    const cepDigits = extractCepDigits(cleanInput.cep);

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
    if (!minCheck.ok && cepDigits.length !== 8) {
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
          precisao: cached.precisao,
          cidadeCorrigida: cached.cidadeCorrigida ?? undefined,
        };
      }
    } catch {
      // Falha eventual ao ler cache não impede tentativa ao serviço, sem expor PII
    }

    // 4. Consulta ao Nominatim (OpenStreetMap) com fallback em cascata
    try {
      let chosen: NominatimRawResult | null = null;
      let chosenCheck: {
        valid: boolean;
        reason?: string;
        cidadeCorrigida?: string | null;
        precisao?: TransporteEnderecoPrecisao;
      } | null = null;
      let lastReason = 'Endereço não localizado no OpenStreetMap — ajuste manualmente no mapa';

      const evaluateCandidates = (
        candidates: NominatimRawResult[],
        allowApproxCep: boolean
      ) => {
        for (const candidate of candidates) {
          const check = isResultPreciseForAddress(
            candidate,
            cleanInput.cidade,
            cleanInput.cep,
            { allowApproxCep }
          );
          if (check.valid) {
            chosen = candidate;
            chosenCheck = check;
            return true;
          } else if (check.reason) {
            lastReason = check.reason;
          }
        }
        return false;
      };

      // Tentativa 1: Endereço completo
      if (minCheck.ok) {
        const params1: Record<string, string> = {
          street: `${cleanInput.numero} ${cleanInput.logradouro}`,
          city: cleanInput.cidade,
        };
        if (cleanInput.cep) params1.postalcode = cleanInput.cep;
        const results1 = await this.queryNominatimParams(params1);
        if (results1.length > 0) {
          evaluateCandidates(results1, false);
        }
      }

      // Tentativa 2: CEP + Número + UF
      if (
        !chosen &&
        cepDigits.length === 8 &&
        isNumeroEnderecoValido(cleanInput.numero)
      ) {
        const uf =
          cepDigits.startsWith('0') || cepDigits.startsWith('1') || isRmcCity(cleanInput.cidade)
            ? 'SP'
            : '';
        const q2 = `${cleanInput.cep}, ${cleanInput.numero}${uf ? `, ${uf}` : ''}, Brasil`;
        const results2 = await this.queryNominatimParams({ q: q2 });
        if (results2.length > 0) {
          evaluateCandidates(results2, false);
        }
      }

      // Tentativa 3: Somente CEP (centróide da via -> localizado aproximado)
      if (!chosen && cepDigits.length === 8) {
        const results3 = await this.queryNominatimParams({
          postalcode: cleanInput.cep,
          country: 'Brasil',
        });
        if (results3.length > 0) {
          evaluateCandidates(results3, true);
        }
      }

      if (!chosen || !chosenCheck) {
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
      const precisao: TransporteEnderecoPrecisao = chosenCheck.precisao || 'exata';
      const cidadeCorrigida = chosenCheck.cidadeCorrigida ?? null;

      // Persiste resultado localizado no cache do Firestore
      await this.cache
        .set(cacheId, {
          chaveEndereco: chaveCache,
          lat,
          lng,
          status: 'localizado',
          precisao,
          cidadeCorrigida,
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
        precisao,
        ...(cidadeCorrigida ? { cidadeCorrigida } : {}),
        ...(precisao === 'aproximada_cep'
          ? { motivo: 'Localizado aproximado pelo centróide do CEP' }
          : {}),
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
