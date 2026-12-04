import express from 'express';
import { doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import {
  GeocacheAdapter,
  GeocacheEntry,
  NominatimGeocoder,
} from './nominatimService';
import { HybridTransporteGeocoder } from './hybridGeocoder';
import { GeocodeRequestAddress } from '../types';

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
      await setDoc(doc(db, 'transporte_geocache', cacheId), entry);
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

  router.get('/status', (_req, res) => {
    const googleActive =
      geocoder instanceof HybridTransporteGeocoder
        ? geocoder.isGoogleConfigured()
        : Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());

    return res.json({
      success: true,
      module: 'transporte-escolar',
      etapa: 1,
      googleMapsConfigured: googleActive,
      geocoder: googleActive
        ? 'Google Maps Geocoding API (fallback gratuito OpenStreetMap Nominatim)'
        : 'OpenStreetMap Nominatim (fallback gratuito ativo — GOOGLE_MAPS_API_KEY não configurada)',
    });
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

  return router;
}
