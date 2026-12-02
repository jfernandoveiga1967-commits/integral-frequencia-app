import { WorkLocation, UserProfile } from '../types';

// ============================================================================
// CONFIGURAÇÃO DE VALIDAÇÃO POR REDE WI-FI INSTITUCIONAL / IP (COLÉGIO CRESCER)
// ============================================================================

/**
 * SSIDs das Redes Wi-Fi Oficiais autorizadas do Colégio Crescer
 */
export const allowedWifiSSIDs = [
  'Colegio_Crescer',
  'Colegio_Crescer_ADM',
  'Colegio_Crescer_Staff',
] as const;

/**
 * Ativação da validação de rede / IP público do Colégio Crescer
 */
export const allowIPValidation = true;

/**
 * Nome padrão oficial da rede exibido nos registros e comprovantes
 */
export const DEFAULT_NETWORK_NAME = 'Wi-Fi Colégio Crescer';

/**
 * Lista de IPs públicos de saída autorizados da internet do Colégio Crescer (configuráveis pela equipe de TI).
 * Se vazia, aceita qualquer conexão validada via Wi-Fi do colégio registrando o IP para auditoria.
 */
export const allowedSchoolIPs: string[] = [];

export const NETWORK_VALIDATION_CONFIG = {
  allowedWifiSSIDs: ['Colegio_Crescer', 'Colegio_Crescer_ADM', 'Colegio_Crescer_Staff'] as string[],
  allowIPValidation: true,
  defaultNetworkName: 'Wi-Fi Colégio Crescer',
  allowedSchoolIPs: [] as string[],
};

export interface NetworkValidationResult {
  isValid: boolean;
  networkName: string;
  clientIp?: string;
  ssid?: string;
  reason?: 'SUCCESS' | 'OUT_OF_NETWORK' | 'CELLULAR_CONNECTION' | 'OFFLINE' | 'IP_MISMATCH';
  errorMessage?: string;
}

/**
 * Consulta o IP público de saída do cliente via api.ipify.org, com fallback para /api/client-ip e api64.ipify.org.
 */
export async function getClientPublicIP(): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://api.ipify.org?format=json', { signal: controller.signal });
    clearTimeout(timeoutId);
    if (res.ok) {
      const data = await res.json();
      if (data?.ip) return String(data.ip).trim();
    }
  } catch {
    // fallback below
  }

  try {
    const controllerApi = new AbortController();
    const timeoutIdApi = setTimeout(() => controllerApi.abort(), 2500);
    const resApi = await fetch('/api/client-ip', { signal: controllerApi.signal });
    clearTimeout(timeoutIdApi);
    if (resApi.ok) {
      const dataApi = await resApi.json();
      const candidate = dataApi?.ip ? String(dataApi.ip).trim() : '';
      if (candidate && candidate !== '127.0.0.1' && candidate !== '::1') {
        return candidate;
      }
    }
  } catch {
    // fallback below
  }

  try {
    const controller2 = new AbortController();
    const timeoutId2 = setTimeout(() => controller2.abort(), 3500);
    const res2 = await fetch('https://api64.ipify.org?format=json', { signal: controller2.signal });
    clearTimeout(timeoutId2);
    if (res2.ok) {
      const data2 = await res2.json();
      if (data2?.ip) return String(data2.ip).trim();
    }
  } catch {
    return null;
  }

  return null;
}

function isIpAuthorized(clientIp: string, allowedList: string[]): boolean {
  const cleanClient = clientIp.trim();
  return allowedList.some((entry) => {
    const cleanEntry = entry.trim();
    if (!cleanEntry) return false;
    if (cleanEntry === cleanClient) return true;
    // Permite prefixo de sub-rede (ex: "187.45.120.")
    if (cleanEntry.endsWith('.') && cleanClient.startsWith(cleanEntry)) return true;
    return false;
  });
}

/**
 * Verifica se a conexão atual do dispositivo corresponde à rede Wi-Fi / IP do Colégio Crescer.
 * 1. Verifica conectividade online do navegador.
 * 2. Bloqueia dados móveis (4G/5G celular) se reportados pelo dispositivo.
 * 3. Valida IP público de saída (se allowIPValidation = true e houver IPs cadastrados ou exigência ativa).
 * 4. Retorna status aprovado ou orientação de conexão.
 */
export async function verifySchoolNetwork(options?: {
  allowedIPs?: string[];
  requireRegisteredIP?: boolean;
}): Promise<NetworkValidationResult> {
  // 1. Conectividade básica
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      isValid: false,
      networkName: DEFAULT_NETWORK_NAME,
      reason: 'OFFLINE',
      errorMessage: 'Dispositivo sem conexão com a internet. Conecte-se ao Wi-Fi do Colégio Crescer para registrar o ponto.',
    };
  }

  // 2. Bloqueio explícito de conexão via dados móveis (4G/5G celular) quando reportado pelo dispositivo
  if (typeof navigator !== 'undefined') {
    const navAny = navigator as any;
    const conn = navAny.connection || navAny.mozConnection || navAny.webkitConnection;
    if (conn && typeof conn.type === 'string' && conn.type.toLowerCase() === 'cellular') {
      return {
        isValid: false,
        networkName: DEFAULT_NETWORK_NAME,
        reason: 'CELLULAR_CONNECTION',
        errorMessage: 'Conexão via dados móveis (4G/5G) detectada. Desative os dados móveis e conecte-se ao Wi-Fi do Colégio Crescer.',
      };
    }
  }

  // 3. Resolução e validação do IP público de saída
  const mergedIPs = Array.from(
    new Set(
      [
        ...allowedSchoolIPs,
        ...(Array.isArray(options?.allowedIPs) ? options!.allowedIPs : []),
      ]
        .map((ip) => ip.trim())
        .filter(Boolean)
    )
  );

  const clientIp = await getClientPublicIP();

  if (allowIPValidation) {
    if (mergedIPs.length > 0) {
      if (!clientIp) {
        return {
          isValid: false,
          networkName: DEFAULT_NETWORK_NAME,
          reason: 'OUT_OF_NETWORK',
          errorMessage: 'Não foi possível confirmar o endereço IP da sua conexão. Conecte-se ao Wi-Fi do Colégio Crescer e tente novamente.',
        };
      }

      if (!isIpAuthorized(clientIp, mergedIPs)) {
        return {
          isValid: false,
          networkName: DEFAULT_NETWORK_NAME,
          clientIp,
          reason: 'IP_MISMATCH',
          errorMessage: `O IP detectado (${clientIp}) não pertence à rede Wi-Fi autorizada do Colégio Crescer.`,
        };
      }
    } else if (options?.requireRegisteredIP) {
      return {
        isValid: false,
        networkName: DEFAULT_NETWORK_NAME,
        clientIp: clientIp || undefined,
        reason: 'OUT_OF_NETWORK',
        errorMessage: 'Nenhum IP institucional do Wi-Fi da escola está cadastrado. Solicite à administração que autorize o IP da rede.',
      };
    }
  }

  return {
    isValid: true,
    networkName: DEFAULT_NETWORK_NAME,
    clientIp: clientIp || undefined,
    reason: 'SUCCESS',
  };
}

// ============================================================================
// COMPATIBILIDADE E ESTRUTURA INSTITUCIONAL (SEDE & POLOS)
// ============================================================================
export const DEFAULT_GEOFENCE_RADIUS_METERS = 100;

export const OFFICIAL_WORK_LOCATIONS: WorkLocation[] = [
  {
    id: 'sede',
    name: 'Colégio Crescer (Sede - Rua Itatiba)',
    address: 'Rua Itatiba, 1427',
    latitude: -22.9288,
    longitude: -47.1065,
    radiusMeters: 100,
    description: 'Unidade oficial central do Colégio Crescer',
  },
  {
    id: 'academia_fit',
    name: 'Academia / Externo',
    address: 'Rua Visconde de Indaiatuba, 340 (Centro de Treinamento Esportivo)',
    latitude: -22.9315,
    longitude: -47.1030,
    radiusMeters: 100,
    description: 'Polo parceiro de esportes e atividades físicas externas',
  },
];

export const COLEGIO_CRESCER_GEOFENCE = OFFICIAL_WORK_LOCATIONS[0];

const STORAGE_KEY_CUSTOM_LOCATIONS = 'ponto_custom_work_locations';

export function generateLocationId(name: string, address: string): string {
  const cleanName = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30) || 'externo';

  const cleanAddress = address.toLowerCase().trim();
  let hash = 0;
  for (let i = 0; i < cleanAddress.length; i++) {
    hash = (hash << 5) - hash + cleanAddress.charCodeAt(i);
    hash |= 0;
  }
  const hexHash = Math.abs(hash).toString(16).slice(0, 6);
  return `ext_${cleanName}_${hexHash}`;
}

export function loadCustomWorkLocations(): WorkLocation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_LOCATIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (loc) => loc && loc.id && loc.name && typeof loc.latitude === 'number' && typeof loc.longitude === 'number'
      );
    }
  } catch (e) {
    console.warn('Erro ao carregar locais customizados de trabalho:', e);
  }
  return [];
}

export function saveCustomWorkLocationToStorage(location: WorkLocation): WorkLocation[] {
  try {
    const current = loadCustomWorkLocations();
    const existingIndex = current.findIndex(
      (l) => l.id === location.id || (l.name.toLowerCase() === location.name.toLowerCase() && l.address.toLowerCase() === location.address.toLowerCase())
    );

    let updated: WorkLocation[];
    if (existingIndex >= 0) {
      updated = [...current];
      updated[existingIndex] = { ...updated[existingIndex], ...location };
    } else {
      updated = [...current, location];
    }

    localStorage.setItem(STORAGE_KEY_CUSTOM_LOCATIONS, JSON.stringify(updated));
    return updated;
  } catch (e) {
    console.warn('Erro ao salvar local customizado de trabalho:', e);
    return loadCustomWorkLocations();
  }
}

export function getAllWorkLocations(extraLocations?: WorkLocation[]): WorkLocation[] {
  const map = new Map<string, WorkLocation>();
  for (const loc of OFFICIAL_WORK_LOCATIONS) {
    map.set(loc.id, loc);
  }
  const stored = loadCustomWorkLocations();
  for (const loc of stored) {
    if (!map.has(loc.id)) {
      map.set(loc.id, loc);
    }
  }
  if (Array.isArray(extraLocations)) {
    for (const loc of extraLocations) {
      if (loc && loc.id && !map.has(loc.id)) {
        map.set(loc.id, loc);
      }
    }
  }
  return Array.from(map.values());
}

export function getUserAllowedLocations(
  user?: UserProfile | null,
  allLocations?: WorkLocation[]
): WorkLocation[] {
  const pool = allLocations && allLocations.length > 0 ? allLocations : getAllWorkLocations(user?.customLocations);
  const allowedIds: string[] =
    Array.isArray(user?.allowedLocations) && user!.allowedLocations.length > 0
      ? user!.allowedLocations
      : ['sede'];
  const matched = pool.filter((loc) => allowedIds.includes(loc.id));
  if (matched.length > 0) return matched;
  return [pool[0] || OFFICIAL_WORK_LOCATIONS[0]];
}
