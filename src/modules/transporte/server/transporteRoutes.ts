import express from 'express';
import { doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import {
  GeocacheAdapter,
  GeocacheEntry,
  NominatimGeocoder,
} from './nominatimService';
import { HybridTransporteGeocoder } from './hybridGeocoder';
import {
  isValidCoordPair,
  optimizeTripRoutes,
} from './routeOptimizer';
import {
  GeocodeRequestAddress,
  RoteirizacaoOptimizeRequest,
} from '../types';

function decodeGooglePolyline(encoded: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push([Number((lat / 1e5).toFixed(6)), Number((lng / 1e5).toFixed(6))]);
  }

  return points;
}

export function createFirestoreGeocacheAdapter(
  getDb: () => Firestore
): GeocacheAdapter {
  return {
    async get(cacheId: string): Promise<GeocacheEntry | null> {
      const db = getDb();
      const snap = await getDoc(doc(db, 'transporte_geocache', cacheId));
      if (!snap.exists()) return null;
      return snap.data() as GeocacheEntry;
    },
    async set(cacheId: string, entry: GeocacheEntry): Promise<void> {
      const db = getDb();
      const payload: Record<string, unknown> = {
        chaveEndereco: String(entry.chaveEndereco || '').slice(0, 300),
        lat: typeof entry.lat === 'number' && Number.isFinite(entry.lat) ? entry.lat : null,
        lng: typeof entry.lng === 'number' && Number.isFinite(entry.lng) ? entry.lng : null,
        status: entry.status === 'localizado' ? 'localizado' : 'pendente',
        atualizadoEm: String(entry.atualizadoEm || new Date().toISOString()).slice(0, 64),
      };
      if (entry.provedor) payload.provedor = entry.provedor;
      if (entry.precisao) payload.precisao = entry.precisao;
      if (entry.cidadeCorrigida) payload.cidadeCorrigida = String(entry.cidadeCorrigida).slice(0, 120);
      await setDoc(doc(db, 'transporte_geocache', cacheId), payload);
    },
  };
}

export function createTransporteRouter(
  getDb: () => Firestore,
  customGeocoder?: HybridTransporteGeocoder | NominatimGeocoder
): express.Router {
  const router = express.Router();
  const geocoder =
    customGeocoder ||
    new HybridTransporteGeocoder({
      cache: createFirestoreGeocacheAdapter(getDb),
    });

  // Cache em memória limitado para polilinhas do Google Directions (evita custo repetido ao alternar filtros)
  const geometryMemoryCache = new Map<string, Array<[number, number]>>();

  router.get('/status', (_req, res) => {
    const googleActive =
      geocoder instanceof HybridTransporteGeocoder
        ? geocoder.isGoogleConfigured()
        : Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());

    return res.json({
      success: true,
      module: 'transporte-escolar',
      etapa: 2,
      googleMapsConfigured: googleActive,
      directionsEnabled: Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim()),
      geocoder: googleActive
        ? 'Google Maps Geocoding API (fallback gratuito OpenStreetMap Nominatim)'
        : 'OpenStreetMap Nominatim (fallback gratuito ativo — GOOGLE_MAPS_API_KEY não configurada)',
    });
  });

  router.post('/buscar-mapa', async (req, res) => {
    try {
      const queryText = String(req.body?.query || '').trim();
      if (queryText.length < 3) {
        return res.status(400).json({
          success: false,
          error: 'Informe um endereço ou CEP com pelo menos 3 caracteres para buscar no mapa.',
        });
      }

      const found =
        geocoder instanceof HybridTransporteGeocoder
          ? await geocoder.searchFreeformCenter(queryText)
          : await geocoder.searchFreeform(queryText);

      if (!found) {
        return res.status(404).json({
          success: false,
          error: 'Endereço ou CEP não encontrado. Tente incluir cidade/CEP ou posicione manualmente no mapa.',
        });
      }

      return res.json({
        success: true,
        lat: found.lat,
        lng: found.lng,
        label: found.label,
      });
    } catch {
      return res.status(500).json({
        success: false,
        error: 'Falha ao buscar localização no mapa.',
      });
    }
  });

  router.post('/geocodificar', async (req, res) => {
    try {
      const body = req.body || {};
      const listInput: GeocodeRequestAddress[] = Array.isArray(body.enderecos)
        ? body.enderecos
        : body.endereco && typeof body.endereco === 'object'
        ? [body.endereco]
        : typeof body.logradouro === 'string' || typeof body.cidade === 'string'
        ? [body as GeocodeRequestAddress]
        : [];

      if (listInput.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Informe ao menos um endereço para geocodificação.',
        });
      }

      if (listInput.length > 50) {
        return res.status(400).json({
          success: false,
          error: 'Envie no máximo 50 endereços por lote para respeitar o limite do serviço.',
        });
      }

      const batchOutput = await geocoder.geocodeBatch(listInput);
      const anyUnavailable = batchOutput.serviceUnavailableCount > 0;
      const allUnavailable =
        batchOutput.serviceUnavailableCount > 0 &&
        batchOutput.serviceUnavailableCount === batchOutput.results.length;

      return res.status(allUnavailable ? 503 : 200).json({
        success: !allUnavailable,
        results: batchOutput.results,
        cacheHits: batchOutput.cacheHits,
        serviceUnavailableCount: batchOutput.serviceUnavailableCount,
        warning: anyUnavailable
          ? 'Provedores de geocodificação indisponíveis temporariamente. Endereços não localizados foram mantidos como pendentes sem coordenadas inventadas.'
          : null,
      });
    } catch {
      return res.status(500).json({
        success: false,
        error: 'Falha interna ao processar solicitação de geocodificação.',
      });
    }
  });

  router.post('/roteirizar', (req, res) => {
    try {
      const body = (req.body || {}) as Partial<RoteirizacaoOptimizeRequest>;
      if (!body.viagem || !body.viagem.id) {
        return res.status(400).json({
          success: false,
          error: 'Selecione uma viagem válida para gerar as rotas.',
        });
      }
      if (!body.escola || !isValidCoordPair(body.escola.lat, body.escola.lng)) {
        return res.status(400).json({
          success: false,
          error:
            'Coordenadas da escola não configuradas. Defina a localização da escola em Configurações antes de roteirizar.',
        });
      }

      const requestPayload: RoteirizacaoOptimizeRequest = {
        anoLetivo: Number(body.anoLetivo) || 2027,
        viagem: body.viagem,
        escola: {
          lat: Number(body.escola.lat),
          lng: Number(body.escola.lng),
          endereco: body.escola.endereco ? String(body.escola.endereco) : undefined,
        },
        alunos: Array.isArray(body.alunos) ? body.alunos : [],
        enderecos: Array.isArray(body.enderecos) ? body.enderecos : [],
        veiculos: Array.isArray(body.veiculos) ? body.veiculos : [],
        config: body.config,
        modoRoteirizacao:
          body.modoRoteirizacao === 'regional_circular'
            ? 'regional_circular'
            : body.modoRoteirizacao === 'por_condutor'
            ? 'por_condutor'
            : 'radial',
        ...(typeof body.integrarSobeDesce1200 === 'boolean'
          ? { integrarSobeDesce1200: body.integrarSobeDesce1200 }
          : {}),
        rotasTravadas: Array.isArray(body.rotasTravadas) ? body.rotasTravadas : [],
        rotasIda: Array.isArray(body.rotasIda) ? body.rotasIda : [],
        allViagens: Array.isArray(body.allViagens) ? body.allViagens : undefined,
      };

      const result = optimizeTripRoutes(requestPayload);
      return res.json({
        success: true,
        ...result,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : '';
      return res.status(400).json({
        success: false,
        error: errMsg || 'Não foi possível gerar as rotas para a viagem selecionada.',
      });
    }
  });

  router.post('/roteirizar/geometria', async (req, res) => {
    try {
      const rawPoints: unknown[] = Array.isArray(req.body?.points) ? req.body.points : [];
      const points = rawPoints
        .filter(
          (p: unknown): p is { lat: unknown; lng: unknown } =>
            Boolean(
              p &&
                typeof p === 'object' &&
                isValidCoordPair(
                  Number((p as { lat?: unknown }).lat),
                  Number((p as { lng?: unknown }).lng)
                )
            )
        )
        .map((p) => ({
          lat: Number(Number(p.lat).toFixed(6)),
          lng: Number(Number(p.lng).toFixed(6)),
        }));

      if (points.length < 2) {
        return res.status(400).json({
          success: false,
          error: 'Informe ao menos 2 pontos válidos para traçar a geometria da rota.',
        });
      }

      const fallbackPath: Array<[number, number]> = points.map((p) => [p.lat, p.lng]);
      const apiKey = process.env.GOOGLE_MAPS_API_KEY?.trim();

      if (!apiKey || points.length > 27) {
        return res.json({
          success: true,
          provider: 'straight',
          path: fallbackPath,
        });
      }

      const cacheKey = points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
      const cached = geometryMemoryCache.get(cacheKey);
      if (cached) {
        return res.json({
          success: true,
          provider: 'google_directions',
          path: cached,
        });
      }

      const origin = `${points[0].lat},${points[0].lng}`;
      const destination = `${points[points.length - 1].lat},${points[points.length - 1].lng}`;
      const middle = points.slice(1, -1);

      const url = new URL('https://maps.googleapis.com/maps/api/directions/json');
      url.searchParams.set('origin', origin);
      url.searchParams.set('destination', destination);
      url.searchParams.set('mode', 'driving');
      url.searchParams.set('language', 'pt-BR');
      url.searchParams.set('key', apiKey);
      if (middle.length > 0) {
        url.searchParams.set(
          'waypoints',
          middle.map((p) => `${p.lat},${p.lng}`).join('|')
        );
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(url.toString(), {
          method: 'GET',
          signal: controller.signal,
        });
        if (!resp.ok) {
          console.warn(
            `[Transporte/Geometria] Directions HTTP ${resp.status}; fallback para traçado direto.`
          );
          return res.json({
            success: true,
            provider: 'straight',
            path: fallbackPath,
          });
        }

        const data = await resp.json().catch(() => null);
        const encoded = data?.routes?.[0]?.overview_polyline?.points;
        if (data?.status === 'OK' && typeof encoded === 'string' && encoded.length > 0) {
          const decoded = decodeGooglePolyline(encoded);
          if (decoded.length >= 2) {
            if (geometryMemoryCache.size >= 200) {
              const oldestKey = geometryMemoryCache.keys().next().value;
              if (oldestKey) geometryMemoryCache.delete(oldestKey);
            }
            geometryMemoryCache.set(cacheKey, decoded);
            return res.json({
              success: true,
              provider: 'google_directions',
              path: decoded,
            });
          }
        }
      } catch (fetchErr: unknown) {
        const msg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr ?? '');
        console.warn(
          `[Transporte/Geometria] Falha/timeout na consulta externa de traçado (${msg}); fallback para traçado direto.`
        );
      } finally {
        clearTimeout(timeoutId);
      }

      return res.json({
        success: true,
        provider: 'straight',
        path: fallbackPath,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      console.warn(
        `[Transporte/Geometria] Erro interno ao montar traçado (${msg}); retornando fallback vazio.`
      );
      return res.json({
        success: true,
        provider: 'straight',
        path: [],
      });
    }
  });

  return router;
}
