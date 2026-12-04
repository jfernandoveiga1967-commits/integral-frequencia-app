import { UserProfile } from '../../../types';
import {
  establishServerSession,
  getServerSessionToken,
  getSofiaAuthHeaders,
} from '../../../services/authSessionService';
import { GeocodeRequestAddress, GeocodeResponseItem } from '../types';

async function ensureAdminServerHeaders(currentUser?: UserProfile | null): Promise<Record<string, string>> {
  if (!getServerSessionToken() && currentUser?.email && currentUser?.pin) {
    await establishServerSession(currentUser.email, currentUser.pin);
  }
  return {
    'Content-Type': 'application/json',
    ...getSofiaAuthHeaders(),
  };
}

export async function geocodeAddressBatchViaServer(params: {
  enderecos: GeocodeRequestAddress[];
  currentUser?: UserProfile | null;
  chunkSize?: number;
  onProgress?: (progress: {
    processed: number;
    total: number;
    cacheHits: number;
    unavailableCount: number;
  }) => void;
}): Promise<{
  results: GeocodeResponseItem[];
  cacheHits: number;
  unavailableCount: number;
  warning: string | null;
}> {
  const chunkSize = params.chunkSize ?? 12;
  const allResults: GeocodeResponseItem[] = [];
  let cacheHits = 0;
  let unavailableCount = 0;
  let lastWarning: string | null = null;

  const headers = await ensureAdminServerHeaders(params.currentUser);
  const total = params.enderecos.length;

  for (let i = 0; i < total; i += chunkSize) {
    const chunk = params.enderecos.slice(i, i + chunkSize);

    const response = await fetch('/api/transporte/geocodificar', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ enderecos: chunk }),
    });

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        'Sessão administrativa expirada ou sem permissão no servidor para geocodificação.'
      );
    }

    const data = await response.json().catch(() => null);
    if (!data || !Array.isArray(data.results)) {
      if (response.status === 503) {
        lastWarning =
          data?.warning ||
          'Serviço gratuito Nominatim/OpenStreetMap indisponível. Endereços mantidos como pendentes.';
        chunk.forEach((item) => {
          unavailableCount += 1;
          allResults.push({
            alunoId: item.alunoId,
            lat: null,
            lng: null,
            status: 'pendente',
            fromCache: false,
            chaveCache: '',
            serviceUnavailable: true,
            motivo: lastWarning || 'Serviço Nominatim indisponível',
          });
        });
      } else {
        throw new Error(
          data?.error || 'Resposta inválida do servidor durante a geocodificação.'
        );
      }
    } else {
      const chunkResults = data.results as GeocodeResponseItem[];
      allResults.push(...chunkResults);
      cacheHits += Number(data.cacheHits || 0);
      unavailableCount += Number(data.serviceUnavailableCount || 0);
      if (data.warning) {
        lastWarning = String(data.warning);
      }
    }

    if (params.onProgress) {
      params.onProgress({
        processed: Math.min(i + chunk.length, total),
        total,
        cacheHits,
        unavailableCount,
      });
    }
  }

  return {
    results: allResults,
    cacheHits,
    unavailableCount,
    warning: lastWarning,
  };
}

export async function searchMapCenterViaServer(params: {
  queryText: string;
  currentUser?: UserProfile | null;
}): Promise<{
  lat: number;
  lng: number;
  label: string;
}> {
  const cleanQuery = String(params.queryText || '').trim();
  if (cleanQuery.length < 3) {
    throw new Error('Digite um endereço ou CEP com pelo menos 3 caracteres.');
  }

  const headers = await ensureAdminServerHeaders(params.currentUser);
  const response = await fetch('/api/transporte/buscar-mapa', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ query: cleanQuery }),
  });

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      'Sessão administrativa expirada ou sem permissão no servidor para buscar no mapa.'
    );
  }

  const data = await response.json().catch(() => null);
  if (
    !response.ok ||
    !data ||
    !data.success ||
    typeof data.lat !== 'number' ||
    typeof data.lng !== 'number'
  ) {
    throw new Error(
      data?.error ||
        'Endereço ou CEP não encontrado. Tente incluir cidade/CEP ou clique manualmente no mapa.'
    );
  }

  return {
    lat: data.lat,
    lng: data.lng,
    label: String(data.label || cleanQuery),
  };
}
