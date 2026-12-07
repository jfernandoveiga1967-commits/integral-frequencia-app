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
  isValidStreetCep,
  normalizeAddressCacheKey,
  normalizeCep,
  normalizeNumeroResidencia,
  normalizeTextKey,
  stripDuplicatedNumberFromLogradouro,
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
export const DEFAULT_GOOGLE_BATCH_INTERVAL_MS = 350;

interface GoogleAddressComponent {
  long_name?: string;
  short_name?: string;
  types?: string[];
}

export interface GoogleGeocodeRawResult {
  formatted_address?: string;
  types?: string[];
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
): Array<{ norm: string; raw: string; isPrimary: boolean }> {
  if (!Array.isArray(components)) return [];
  const cityTypes = new Set([
    'administrative_area_level_2',
    'locality',
    'administrative_area_level_3',
    'sublocality_level_1',
  ]);
  const names: Array<{ norm: string; raw: string; isPrimary: boolean }> = [];
  for (const comp of components) {
    if (!Array.isArray(comp.types)) continue;
    if (comp.types.some((t) => cityTypes.has(t))) {
      const isPrimary =
        comp.types.includes('administrative_area_level_2') ||
        comp.types.includes('locality');
      if (comp.long_name?.trim()) {
        names.push({
          norm: normalizeTextKey(comp.long_name),
          raw: comp.long_name.trim(),
          isPrimary,
        });
      }
      if (comp.short_name?.trim()) {
        names.push({
          norm: normalizeTextKey(comp.short_name),
          raw: comp.short_name.trim(),
          isPrimary,
        });
      }
    }
  }
  return names;
}

function extractGooglePostalCodeDigits(components?: GoogleAddressComponent[]): string {
  if (!Array.isArray(components)) return '';
  for (const comp of components) {
    if (Array.isArray(comp.types) && comp.types.includes('postal_code')) {
      const digits = extractCepDigits(comp.long_name || comp.short_name || '');
      if (digits.length > 0) return digits;
    }
  }
  return '';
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

function hasGoogleRoute(result: GoogleGeocodeRawResult): boolean {
  if (Array.isArray(result.types) && result.types.includes('route')) {
    return true;
  }
  if (Array.isArray(result.address_components)) {
    return result.address_components.some(
      (c) =>
        Array.isArray(c.types) &&
        c.types.includes('route') &&
        Boolean((c.long_name || c.short_name || '').trim())
    );
  }
  return false;
}

function inferUf(cidade: string, cepDigits: string): string {
  if (cepDigits.startsWith('0') || cepDigits.startsWith('1') || isRmcCity(cidade)) {
    return 'SP';
  }
  return '';
}

export function validateGoogleGeocodePrecision(
  result: GoogleGeocodeRawResult,
  expectedCity: string,
  expectedCep?: string,
  options?: { allowApproxCep?: boolean; allowApproxStreet?: boolean }
): {
  valid: boolean;
  lat?: number;
  lng?: number;
  precisao?: TransporteEnderecoPrecisao;
  cidadeCorrigida?: string | null;
  reason?: string;
} {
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
  const expectedCepDigits = extractCepDigits(expectedCep);
  const returnedCepDigits = extractGooglePostalCodeDigits(result.address_components);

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
    const rmcCandidate =
      returnedCities.find((c) => c.isPrimary && isRmcCity(c.norm)) ||
      returnedCities.find((c) => isRmcCity(c.norm));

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
        reason:
          'Resultado fora da cidade informada — marcado como pendente para conferência manual',
      };
    }
  }

  const locationType = String(result.geometry?.location_type || '').toUpperCase();
  const hasNumber = hasGoogleStreetNumber(result.address_components);

  if (options?.allowApproxStreet) {
    if (
      locationType === 'ROOFTOP' ||
      locationType === 'RANGE_INTERPOLATED' ||
      locationType === 'GEOMETRIC_CENTER' ||
      hasGoogleRoute(result)
    ) {
      return {
        valid: true,
        lat,
        lng,
        precisao: 'aproximada_rua',
        cidadeCorrigida,
      };
    }
    return {
      valid: false,
      reason:
        'Resultado genérico de cidade/bairro sem localização da rua — mantido como pendente',
    };
  }

  // Condomínios fechados e conjuntos residenciais retornam frequentemente GEOMETRIC_CENTER
  if (locationType === 'GEOMETRIC_CENTER') {
    return {
      valid: true,
      lat,
      lng,
      precisao: options?.allowApproxCep ? 'aproximada_cep' : 'condominio',
      cidadeCorrigida,
    };
  }

  if (
    (locationType === 'ROOFTOP' || locationType === 'RANGE_INTERPOLATED') &&
    hasNumber
  ) {
    return {
      valid: true,
      lat,
      lng,
      precisao: 'exata',
      cidadeCorrigida,
    };
  }

  if (options?.allowApproxCep) {
    return {
      valid: true,
      lat,
      lng,
      precisao: 'aproximada_cep',
      cidadeCorrigida,
    };
  }

  if (locationType === 'APPROXIMATE') {
    return {
      valid: false,
      reason: `Resultado aproximado (${locationType}${hasNumber ? '' : ' sem número de rua'}) — mantido como pendente`,
    };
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
  private readonly googleMinIntervalMs: number;
  private readonly nominatimFallback: NominatimGeocoder;
  private googleBlockedUntil = 0;
  private lastGoogleCallAt = 0;
  private googleQueue: Promise<void> = Promise.resolve();

  constructor(options: {
    cache: GeocacheAdapter;
    fetchImpl?: FetchLike;
    googleApiKey?: string;
    nominatimMinIntervalMs?: number;
    googleMinIntervalMs?: number;
  }) {
    this.cache = options.cache;
    this.fetchImpl =
      options.fetchImpl || ((url, init) => fetch(url, init as RequestInit));
    this.googleApiKeyOverride = options.googleApiKey;
    this.googleMinIntervalMs =
      typeof options.googleMinIntervalMs === 'number' && options.googleMinIntervalMs >= 0
        ? options.googleMinIntervalMs
        : DEFAULT_GOOGLE_BATCH_INTERVAL_MS;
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

  private enqueueGoogleRateLimited<T>(task: () => Promise<T>): Promise<T> {
    const run = this.googleQueue.then(async () => {
      if (this.googleMinIntervalMs > 0 && this.lastGoogleCallAt > 0) {
        const elapsed = Date.now() - this.lastGoogleCallAt;
        if (elapsed < this.googleMinIntervalMs) {
          await new Promise((resolve) =>
            setTimeout(resolve, this.googleMinIntervalMs - elapsed)
          );
        }
      }
      this.lastGoogleCallAt = Date.now();
      return task();
    });
    this.googleQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async queryGoogleRaw(params: URLSearchParams): Promise<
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

    params.set('language', 'pt-BR');
    params.set('region', 'br');
    params.set('key', apiKey);

    return this.enqueueGoogleRateLimited(async () => {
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
    });
  }

  private async queryGoogleMapsFull(cleanInput: {
    logradouro: string;
    numero: string;
    bairro: string;
    cidade: string;
    cep: string;
    uf: string;
  }) {
    const addressParts = [
      `${cleanInput.logradouro}, ${cleanInput.numero}`,
      cleanInput.bairro,
      cleanInput.cidade,
      cleanInput.uf,
      cleanInput.cep ? `CEP ${cleanInput.cep}` : '',
      'Brasil',
    ].filter(Boolean);

    const componentsParts = ['country:BR'];
    if (cleanInput.cep) {
      componentsParts.push(`postal_code:${cleanInput.cep}`);
    }

    return this.queryGoogleRaw(
      new URLSearchParams({
        address: addressParts.join(', '),
        components: componentsParts.join('|'),
      })
    );
  }

  private async queryGoogleMapsStreetWithoutCep(cleanInput: {
    logradouro: string;
    numero: string;
    bairro: string;
    cidade: string;
    uf: string;
  }) {
    const addressParts = [
      `${cleanInput.logradouro}, ${cleanInput.numero}`,
      cleanInput.bairro,
      cleanInput.cidade,
      cleanInput.uf,
      'Brasil',
    ].filter(Boolean);

    return this.queryGoogleRaw(
      new URLSearchParams({
        address: addressParts.join(', '),
        components: 'country:BR',
      })
    );
  }

  private async queryGoogleMapsCepNumber(
    cep: string,
    numero: string,
    cidade: string
  ) {
    const cepDigits = extractCepDigits(cep);
    const uf = inferUf(cidade, cepDigits);
    const parts = [cep, numero, uf, 'Brasil'].filter(Boolean);

    return this.queryGoogleRaw(
      new URLSearchParams({
        address: parts.join(', '),
        components: `country:BR|postal_code:${cepDigits}`,
      })
    );
  }

  private async queryGoogleMapsStreetCentroid(cleanInput: {
    logradouro: string;
    bairro: string;
    cidade: string;
    uf: string;
  }) {
    const addressParts = [
      cleanInput.logradouro,
      cleanInput.bairro,
      cleanInput.cidade,
      cleanInput.uf,
      'Brasil',
    ].filter(Boolean);

    return this.queryGoogleRaw(
      new URLSearchParams({
        address: addressParts.join(', '),
        components: 'country:BR',
      })
    );
  }

  private async queryGoogleMapsCepOnly(cep: string, cidade: string) {
    const cepDigits = extractCepDigits(cep);
    const uf = inferUf(cidade, cepDigits);
    const parts = [cep, uf, 'Brasil'].filter(Boolean);

    return this.queryGoogleRaw(
      new URLSearchParams({
        address: parts.join(', '),
        components: `country:BR|postal_code:${cepDigits}`,
      })
    );
  }

  async searchFreeformCenter(queryText: string): Promise<{
    lat: number;
    lng: number;
    label: string;
    provedor: 'google_maps' | 'nominatim';
  } | null> {
    const clean = String(queryText || '').trim();
    if (!clean) return null;

    const digits = extractCepDigits(clean);
    if (this.isGoogleConfigured()) {
      const params =
        digits.length === 8 && /^[\d.\-\s]+$/.test(clean)
          ? new URLSearchParams({
              address: `${digits.slice(0, 5)}-${digits.slice(5)}, Brasil`,
              components: `country:BR|postal_code:${digits}`,
            })
          : new URLSearchParams({
              address: `${clean}, Brasil`,
              components: 'country:BR',
            });

      const res = await this.queryGoogleRaw(params);
      if (res.ok && res.results.length > 0) {
        const first = res.results[0];
        const lat = Number(first.geometry?.location?.lat);
        const lng = Number(first.geometry?.location?.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          return {
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            label: first.formatted_address || clean,
            provedor: 'google_maps',
          };
        }
      }
    }

    const nom = await this.nominatimFallback.searchFreeform(clean);
    if (nom) {
      return {
        ...nom,
        provedor: 'nominatim',
      };
    }
    return null;
  }

  async geocodeOne(input: GeocodeRequestAddress): Promise<GeocodeResponseItem> {
    const rawCleanInput = {
      logradouro: String(input.logradouro || '').trim(),
      numero: String(input.numero || '').trim(),
      complemento: String(input.complemento || '').trim(),
      bairro: String(input.bairro || '').trim(),
      cidade: String(input.cidade || '').trim(),
      cep: normalizeCep(input.cep),
    };

    const chaveCache = normalizeAddressCacheKey(rawCleanInput);
    const rawCepDigits = extractCepDigits(rawCleanInput.cep);

    const numeroNorm = normalizeNumeroResidencia(rawCleanInput.numero);
    const logradouroNorm = stripDuplicatedNumberFromLogradouro(
      rawCleanInput.logradouro,
      numeroNorm
    );
    const cepValido = isValidStreetCep(rawCleanInput.cep) ? rawCleanInput.cep : '';
    const uf = inferUf(rawCleanInput.cidade, rawCepDigits);

    const cleanQueryInput = {
      logradouro: logradouroNorm,
      numero: numeroNorm,
      complemento: rawCleanInput.complemento,
      bairro: rawCleanInput.bairro,
      cidade: rawCleanInput.cidade,
      cep: cepValido,
      uf,
    };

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
    const minCheck = hasMinimumAddressForGeocoding(cleanQueryInput);
    const hasStreetAndCity =
      logradouroNorm.length >= 3 && rawCleanInput.cidade.length >= 2;
    if (!minCheck.ok && !cepValido && !hasStreetAndCity) {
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
          precisao: cached.precisao,
          cidadeCorrigida: cached.cidadeCorrigida ?? undefined,
        };
      }
    } catch {
      // Falha eventual ao ler cache não interrompe a geocodificação
    }

    // 4. Provedor principal: Google Maps Geocoding API com cascata normalizada de 4 etapas (+ fallback CEP)
    if (this.isGoogleConfigured()) {
      let validMatch: {
        lat: number;
        lng: number;
        precisao: TransporteEnderecoPrecisao;
        cidadeCorrigida: string | null;
      } | null = null;
      let lastReason =
        'Endereço não localizado no Google Maps — ajuste manualmente no mapa';
      let googleUnavailable = false;

      const evaluateResults = (
        results: GoogleGeocodeRawResult[],
        evalOptions: { allowApproxCep?: boolean; allowApproxStreet?: boolean } = {}
      ) => {
        for (const candidate of results) {
          const check = validateGoogleGeocodePrecision(
            candidate,
            rawCleanInput.cidade,
            rawCleanInput.cep,
            evalOptions
          );
          if (check.valid && check.lat !== undefined && check.lng !== undefined) {
            validMatch = {
              lat: check.lat,
              lng: check.lng,
              precisao: check.precisao || 'exata',
              cidadeCorrigida: check.cidadeCorrigida ?? null,
            };
            return true;
          } else if (check.reason) {
            lastReason = check.reason;
          }
        }
        return false;
      };

      // Tentativa 1: Endereço completo normalizado (Logradouro + Número + Bairro + Cidade + UF + CEP válido)
      if (minCheck.ok) {
        const res1 = await this.queryGoogleMapsFull(cleanQueryInput);
        if (!res1.ok) {
          googleUnavailable = true;
        } else if (!res1.zeroResults && res1.results.length > 0) {
          evaluateResults(res1.results);
        }
      }

      // Tentativa 2 (nova): Somente Logradouro + Número + Bairro + Cidade + SP (sem CEP e sem complemento)
      // Executada quando Tentativa 1 enviou CEP válido e falhou (quando cepValido está vazio, Tentativa 1 já buscou sem CEP)
      if (!validMatch && !googleUnavailable && minCheck.ok && Boolean(cepValido)) {
        const res2 = await this.queryGoogleMapsStreetWithoutCep(cleanQueryInput);
        if (!res2.ok) {
          googleUnavailable = true;
        } else if (!res2.zeroResults && res2.results.length > 0) {
          evaluateResults(res2.results);
        }
      }

      // Tentativa 3: CEP válido + Número + SP
      if (
        !validMatch &&
        !googleUnavailable &&
        Boolean(cepValido) &&
        isNumeroEnderecoValido(numeroNorm)
      ) {
        const res3 = await this.queryGoogleMapsCepNumber(
          cepValido,
          numeroNorm,
          rawCleanInput.cidade
        );
        if (!res3.ok) {
          googleUnavailable = true;
        } else if (!res3.zeroResults && res3.results.length > 0) {
          evaluateResults(res3.results);
        }
      }

      // Tentativa 4 (nova): Somente Logradouro + Bairro + Cidade + SP (centróide da rua -> aproximada_rua)
      if (!validMatch && !googleUnavailable && hasStreetAndCity) {
        const res4 = await this.queryGoogleMapsStreetCentroid(cleanQueryInput);
        if (!res4.ok) {
          googleUnavailable = true;
        } else if (!res4.zeroResults && res4.results.length > 0) {
          evaluateResults(res4.results, { allowApproxStreet: true });
        }
      }

      // Tentativa 5: Somente CEP válido de logradouro (centróide do CEP -> aproximada_cep)
      if (!validMatch && !googleUnavailable && Boolean(cepValido)) {
        const res5 = await this.queryGoogleMapsCepOnly(
          cepValido,
          rawCleanInput.cidade
        );
        if (!res5.ok) {
          googleUnavailable = true;
        } else if (!res5.zeroResults && res5.results.length > 0) {
          evaluateResults(res5.results, { allowApproxCep: true });
        }
      }

      if (!googleUnavailable) {
        if (!validMatch) {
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

        const resolved: {
          lat: number;
          lng: number;
          precisao: TransporteEnderecoPrecisao;
          cidadeCorrigida: string | null;
        } = validMatch;

        await this.cache
          .set(cacheId, {
            chaveEndereco: chaveCache,
            lat: resolved.lat,
            lng: resolved.lng,
            status: 'localizado',
            provedor: 'google_maps',
            precisao: resolved.precisao,
            cidadeCorrigida: resolved.cidadeCorrigida,
            atualizadoEm: new Date().toISOString(),
          })
          .catch(() => undefined);

        return {
          alunoId: input.alunoId,
          lat: resolved.lat,
          lng: resolved.lng,
          status: 'localizado',
          fromCache: false,
          chaveCache,
          provedor: 'google_maps',
          precisao: resolved.precisao,
          ...(resolved.cidadeCorrigida
            ? { cidadeCorrigida: resolved.cidadeCorrigida }
            : {}),
          ...(resolved.precisao === 'aproximada_cep'
            ? { motivo: 'Localizado aproximado pelo centróide do CEP' }
            : resolved.precisao === 'aproximada_rua'
            ? { motivo: 'Localizado aproximado pelo centróide da rua' }
            : {}),
        };
      }
    }

    // 5. Fallback gratuito automático: OpenStreetMap Nominatim (com texto normalizado)
    const nominatimRes = await this.nominatimFallback.geocodeOne({
      ...input,
      logradouro: logradouroNorm,
      numero: numeroNorm,
      cep: cepValido,
    });
    return {
      ...nominatimRes,
      chaveCache,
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
