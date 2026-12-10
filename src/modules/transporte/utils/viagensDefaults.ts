import { TransporteConfig, TransporteTurno, TransporteViagem } from '../types';

export const DEFAULT_ANO_LETIVO_TRANSPORTE = 2027;
export const MIN_ANO_LETIVO_TRANSPORTE = 2020;
export const MAX_ANO_LETIVO_TRANSPORTE = 2100;

export function normalizeAnoLetivo(
  raw: unknown,
  fallback: number = DEFAULT_ANO_LETIVO_TRANSPORTE
): number {
  if (raw === null || raw === undefined || raw === '') {
    return fallback;
  }
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num)) return fallback;
  const intVal = Math.trunc(num);
  if (intVal < MIN_ANO_LETIVO_TRANSPORTE || intVal > MAX_ANO_LETIVO_TRANSPORTE) {
    return fallback;
  }
  return intVal;
}

export function resolveAnoLetivoAtivo(config?: Partial<TransporteConfig> | null): number {
  return normalizeAnoLetivo(config?.anoLetivoAtivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
}

export const DEFAULT_TRANSPORTE_VIAGENS: TransporteViagem[] = [
  {
    id: 'viagem_ida_manha',
    nome: 'Ida da manhã',
    sentido: 'ida',
    horarioLimiteChegada: '07:00',
    horarioSaidaEscola: null,
    ordem: 1,
    regraAlunosAtendidos: {
      turnos: ['manhã', 'integral'],
      segmentos: ['Infantil', 'Fundamental I', 'Fundamental II', 'EM'],
      descricao: 'Recolhe alunos da manhã, do EM e do Integral',
    },
  },
  {
    id: 'viagem_volta_1200',
    nome: 'Volta das 12:00',
    sentido: 'volta',
    horarioLimiteChegada: null,
    horarioSaidaEscola: null,
    ordem: 2,
    regraAlunosAtendidos: {
      turnos: ['manhã'],
      segmentos: ['Infantil', 'Fundamental I', 'Fundamental II'],
      descricao: 'Ida da manhã (exceto Integral e Ensino Médio)',
    },
  },
  {
    id: 'viagem_ida_1200',
    nome: 'Ida das 12:00',
    sentido: 'ida',
    horarioLimiteChegada: '13:00',
    horarioSaidaEscola: null,
    ordem: 3,
    regraAlunosAtendidos: {
      turnos: ['tarde'],
      segmentos: ['Infantil', 'Fundamental I', 'Fundamental II'],
      descricao: 'Recolhe alunos vinculados à Ida das 12:00 (Tarde)',
    },
  },
  {
    id: 'viagem_volta_1330',
    nome: 'Volta das 13:30',
    sentido: 'volta',
    horarioLimiteChegada: null,
    horarioSaidaEscola: null,
    ordem: 4,
    regraAlunosAtendidos: {
      turnos: ['manhã'],
      segmentos: ['EM'],
      descricao: 'Ensino Médio (1ª, 2ª e 3ª Série EM, exceto Integral)',
    },
  },
  {
    id: 'viagem_volta_1800',
    nome: 'Volta das 18:00',
    sentido: 'volta',
    horarioLimiteChegada: null,
    horarioSaidaEscola: null,
    ordem: 5,
    regraAlunosAtendidos: {
      turnos: ['tarde', 'integral'],
      segmentos: ['Infantil', 'Fundamental I', 'Fundamental II', 'EM'],
      descricao: 'Integral + Ida das 12:00 (Tarde)',
    },
  },
];

export function normalizeTextKey(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function isSegmentoEnsinoMedio(segmento: string, turma?: string): boolean {
  const normSeg = normalizeTextKey(segmento);
  const normTurma = normalizeTextKey(turma || '');
  return (
    normSeg === 'em' ||
    normSeg.includes('medio') ||
    /\b(1|2|3)[ªºo°a]?\s*(serie|ano)?\s*em\b/.test(normSeg) ||
    /\b(1|2|3)[ªºo°a]?\s*(serie|ano)?\s*em\b/.test(normTurma) ||
    normTurma.includes('ensino medio')
  );
}

export type ReturnTripKind = 'volta_1200' | 'volta_1330' | 'volta_1800';
export type IdaTripKind = 'ida_manha' | 'ida_1200';

export function classifyIdaTripKind(viagem: {
  id?: string;
  nome?: string;
  sentido?: string;
}): IdaTripKind | null {
  if (viagem.sentido === 'volta') return null;
  const idNorm = normalizeTextKey(viagem.id || '');
  const nameNorm = normalizeTextKey(viagem.nome || '');
  if (idNorm.includes('ida_1200') || nameNorm.includes('ida das 12')) {
    return 'ida_1200';
  }
  if (idNorm.includes('ida_manha') || nameNorm.includes('ida da manha')) {
    return 'ida_manha';
  }
  return null;
}

export function classifyReturnTripKind(viagem: {
  id?: string;
  nome?: string;
  sentido?: string;
}): ReturnTripKind | null {
  if (viagem.sentido === 'ida') return null;
  const idNorm = normalizeTextKey(viagem.id || '');
  const nameNorm = normalizeTextKey(viagem.nome || '');
  if (
    idNorm.includes('volta_1800') ||
    nameNorm.includes('18:00') ||
    nameNorm.includes('volta das 18')
  ) {
    return 'volta_1800';
  }
  if (
    idNorm.includes('volta_1330') ||
    nameNorm.includes('13:30') ||
    nameNorm.includes('volta das 13')
  ) {
    return 'volta_1330';
  }
  if (
    idNorm.includes('volta_1200') ||
    nameNorm.includes('12:00') ||
    nameNorm.includes('volta das 12')
  ) {
    return 'volta_1200';
  }
  return null;
}

export function findSobeDescePartnerTrip(
  viagem: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'> | null | undefined,
  allViagens: TransporteViagem[] = DEFAULT_TRANSPORTE_VIAGENS
): TransporteViagem | null {
  if (!viagem || !Array.isArray(allViagens) || allViagens.length === 0) {
    return null;
  }
  if (classifyReturnTripKind(viagem) === 'volta_1200') {
    return (
      allViagens.find(
        (v) => v.id !== viagem.id && classifyIdaTripKind(v) === 'ida_1200'
      ) || null
    );
  }
  if (classifyIdaTripKind(viagem) === 'ida_1200') {
    return (
      allViagens.find(
        (v) => v.id !== viagem.id && classifyReturnTripKind(v) === 'volta_1200'
      ) || null
    );
  }
  return null;
}

export function isSobeDesce1200Trip(
  viagem: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'> | null | undefined
): boolean {
  if (!viagem) return false;
  return (
    classifyReturnTripKind(viagem) === 'volta_1200' ||
    classifyIdaTripKind(viagem) === 'ida_1200'
  );
}

function isAnyReturnTripId(
  viagemId: string,
  allViagens: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'>[] = DEFAULT_TRANSPORTE_VIAGENS
): boolean {
  const matched = allViagens.find((v) => v.id === viagemId);
  if (matched) {
    return matched.sentido === 'volta' || classifyReturnTripKind(matched) !== null;
  }
  return classifyReturnTripKind({ id: viagemId, nome: viagemId }) !== null;
}

function hasIdaTripKind(
  viagensIds: string[],
  kind: IdaTripKind,
  allViagens: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'>[] = DEFAULT_TRANSPORTE_VIAGENS
): boolean {
  return viagensIds.some((id) => {
    const matched = allViagens.find((v) => v.id === id);
    if (matched) {
      return classifyIdaTripKind(matched) === kind;
    }
    return classifyIdaTripKind({ id, nome: id }) === kind;
  });
}

export function getTripEligibilityRuleDescription(
  viagem: Pick<TransporteViagem, 'id' | 'nome' | 'sentido' | 'regraAlunosAtendidos'>
): string {
  const returnKind = classifyReturnTripKind(viagem);
  if (returnKind === 'volta_1800') {
    return 'Integral + Ida das 12:00 (Tarde)';
  }
  if (returnKind === 'volta_1330') {
    return 'Ensino Médio (exceto Integral)';
  }
  if (returnKind === 'volta_1200') {
    return 'Ida da manhã (exceto Integral e EM)';
  }
  const idaKind = classifyIdaTripKind(viagem);
  if (idaKind === 'ida_manha') {
    return 'Manhã, EM e Integral';
  }
  if (idaKind === 'ida_1200') {
    return 'Turno da tarde (Ida das 12:00)';
  }
  return viagem.regraAlunosAtendidos?.descricao || 'Vínculo direto na ficha';
}

export function evaluateStudentTripEligibility(
  aluno: {
    ativo?: boolean;
    usaTransporte?: boolean;
    segmento?: string;
    turma?: string;
    turno?: TransporteTurno;
    viagensIds?: string[];
    viagensManualOverride?: boolean;
  },
  viagem: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'>,
  allViagens: Pick<TransporteViagem, 'id' | 'nome' | 'sentido'>[] = DEFAULT_TRANSPORTE_VIAGENS
): {
  eligible: boolean;
  viaManualOverride: boolean;
} {
  if (!aluno.ativo || !aluno.usaTransporte) {
    return { eligible: false, viaManualOverride: false };
  }

  const viagensIds = Array.isArray(aluno.viagensIds) ? aluno.viagensIds : [];
  const returnKind = classifyReturnTripKind(viagem);

  // Para viagens de Ida ou viagens customizadas sem regra especial de Volta
  if (!returnKind) {
    if (viagensIds.includes(viagem.id)) {
      return {
        eligible: true,
        viaManualOverride: Boolean(aluno.viagensManualOverride),
      };
    }
    const idaKind = classifyIdaTripKind(viagem);
    if (idaKind && hasIdaTripKind(viagensIds, idaKind, allViagens)) {
      return {
        eligible: true,
        viaManualOverride: Boolean(aluno.viagensManualOverride),
      };
    }
    return { eligible: false, viaManualOverride: false };
  }

  // Override manual explícito na ficha do aluno sempre prevalece nas viagens de Volta
  if (aluno.viagensManualOverride === true) {
    return {
      eligible: viagensIds.includes(viagem.id),
      viaManualOverride: true,
    };
  }

  // Verifica se o aluno possui transporte de volta habilitado (ao menos uma viagem de volta ativa na ficha)
  const hasAnyVoltaEnabled = viagensIds.some((id) =>
    isAnyReturnTripId(id, allViagens)
  );
  if (!hasAnyVoltaEnabled) {
    return { eligible: false, viaManualOverride: false };
  }

  const normSeg = normalizeTextKey(aluno.segmento || '');
  const isIntegral =
    aluno.turno === 'integral' || normSeg.includes('integral');
  const isEM = isSegmentoEnsinoMedio(aluno.segmento || '', aluno.turma);
  const hasIda1200 =
    hasIdaTripKind(viagensIds, 'ida_1200', allViagens) ||
    aluno.turno === 'tarde';
  const hasIdaManha =
    hasIdaTripKind(viagensIds, 'ida_manha', allViagens) ||
    (!hasIdaTripKind(viagensIds, 'ida_1200', allViagens) &&
      (aluno.turno === 'manhã' || aluno.turno === 'integral'));

  if (returnKind === 'volta_1800') {
    return {
      eligible: isIntegral || hasIda1200,
      viaManualOverride: false,
    };
  }

  if (returnKind === 'volta_1330') {
    return {
      eligible: isEM && !isIntegral,
      viaManualOverride: false,
    };
  }

  // volta_1200: vinculados à Ida da manhã que NÃO sejam do Integral e NÃO sejam do Ensino Médio
  return {
    eligible: hasIdaManha && !isIntegral && !isEM,
    viaManualOverride: false,
  };
}

export function deriveDefaultViagensIds(
  segmento: string,
  turno: TransporteTurno,
  turma?: string
): string[] {
  const isEM = isSegmentoEnsinoMedio(segmento, turma);

  if (isEM) {
    if (turno === 'integral') {
      return ['viagem_ida_manha', 'viagem_volta_1800'];
    }
    return ['viagem_ida_manha', 'viagem_volta_1330'];
  }

  if (turno === 'integral') {
    return ['viagem_ida_manha', 'viagem_volta_1800'];
  }

  if (turno === 'tarde') {
    return ['viagem_ida_1200', 'viagem_volta_1800'];
  }

  return ['viagem_ida_manha', 'viagem_volta_1200'];
}

export function normalizeTransporteTurno(raw: string): TransporteTurno | null {
  const norm = normalizeTextKey(raw);
  if (!norm) return null;
  if (norm === 'manha' || norm === 'matutino' || norm === 'm') return 'manhã';
  if (norm === 'tarde' || norm === 'vespertino' || norm === 't') return 'tarde';
  if (norm === 'integral' || norm === 'i' || norm === 'full') return 'integral';
  return null;
}

export function normalizeCep(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return String(raw || '').trim();
}

export function normalizeAddressCacheKey(addr: {
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  cep?: string;
}): string {
  const parts = [
    normalizeTextKey(addr.logradouro || ''),
    normalizeTextKey(addr.numero || ''),
    normalizeTextKey(addr.bairro || ''),
    normalizeTextKey(addr.cidade || ''),
    String(addr.cep || '').replace(/\D/g, ''),
  ];
  return parts.join('|');
}

export function isNumeroEnderecoValido(numero?: string | null): boolean {
  const clean = normalizeTextKey(numero || '');
  if (!clean) return false;
  if (clean === 'sn' || clean === 's/n' || clean === 's n' || clean === 'sem numero' || clean === 'sem nº') {
    return false;
  }
  return /\d/.test(clean);
}

export function hasMinimumAddressForGeocoding(addr: {
  logradouro?: string;
  numero?: string;
  cidade?: string;
}): { ok: boolean; reason?: string } {
  const logradouro = String(addr.logradouro || '').trim();
  const numero = String(addr.numero || '').trim();
  const cidade = String(addr.cidade || '').trim();

  if (logradouro.length < 3) {
    return { ok: false, reason: 'Logradouro ausente ou incompleto' };
  }
  if (!isNumeroEnderecoValido(numero)) {
    return { ok: false, reason: 'Número do imóvel ausente ou sem numeração' };
  }
  if (cidade.length < 2) {
    return { ok: false, reason: 'Cidade não informada' };
  }
  return { ok: true };
}

export function buildStudentDedupeKey(
  nome: string,
  turma: string,
  anoLetivo?: number | null
): string {
  const year = normalizeAnoLetivo(anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
  return `${normalizeTextKey(nome)}__${normalizeTextKey(turma)}__${year}`;
}

export const RMC_MUNICIPALITIES_NORMALIZED = new Set<string>([
  'americana',
  'artur nogueira',
  'campinas',
  'cosmopolis',
  'engenheiro coelho',
  'holambra',
  'hortolandia',
  'indaiatuba',
  'itatiba',
  'jaguariuna',
  'monte mor',
  'morungaba',
  'nova odessa',
  'paulinia',
  'pedreira',
  'santa barbara d\'oeste',
  'santa barbara doeste',
  'santa barbara d oeste',
  'santo antonio de posse',
  'sumare',
  'valinhos',
  'vinhedo',
]);

export function isRmcCity(cityName?: string | null): boolean {
  const norm = normalizeTextKey(cityName || '');
  if (!norm) return false;
  if (RMC_MUNICIPALITIES_NORMALIZED.has(norm)) return true;
  for (const rmc of RMC_MUNICIPALITIES_NORMALIZED) {
    if (norm === rmc || norm.includes(rmc)) return true;
  }
  return false;
}

export function extractCepDigits(raw?: string | null): string {
  return String(raw || '').replace(/\D/g, '');
}

/**
 * Remove zeros à esquerda de números residenciais (ex.: "04" -> "4", "0012A" -> "12A").
 */
export function normalizeNumeroResidencia(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/^0+(?=\d)/, '');
}

/**
 * Remove eventual número duplicado no final do logradouro quando igual ao campo numero
 * (ex.: "Rua Descampado 245" + numero "245" -> "Rua Descampado").
 */
export function stripDuplicatedNumberFromLogradouro(
  logradouro?: string | null,
  numero?: string | null
): string {
  const cleanLog = String(logradouro || '').trim();
  const normNum = normalizeNumeroResidencia(numero);
  if (!cleanLog || !normNum || !isNumeroEnderecoValido(normNum)) {
    return cleanLog;
  }

  const escapedNum = normNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const trailingRegex = new RegExp(
    `(?:[,\\s-]+(?:n[º°o.]*\\s*)?)0*${escapedNum}\\s*$`,
    'i'
  );
  if (!trailingRegex.test(cleanLog)) {
    return cleanLog;
  }

  const stripped = cleanLog.replace(trailingRegex, '').trim();
  return stripped.length >= 3 ? stripped : cleanLog;
}

/**
 * Retorna true apenas para CEP válido de logradouro.
 * Ignora CEPs terminados em 000, 001 genérico de cidade (XX000-001) ou faixa 900-999 (especiais/condomínios).
 */
export function isValidStreetCep(raw?: string | null): boolean {
  const digits = extractCepDigits(raw);
  if (digits.length !== 8) return false;
  if (/^(\d)\1{7}$/.test(digits)) return false;

  const suffix = digits.slice(5);
  const suffixNum = Number(suffix);

  if (suffix === '000') return false;
  if (suffixNum >= 900 && suffixNum <= 999) return false;
  if (suffix === '001' && digits.slice(3, 5) === '00') return false;

  return true;
}

export function formatMainAddressText(addr: {
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  cep?: string | null;
}): string {
  const streetPart = [
    String(addr.logradouro || '').trim(),
    String(addr.numero || '').trim(),
  ]
    .filter(Boolean)
    .join(', ');
  const parts = [
    streetPart,
    String(addr.complemento || '').trim(),
    String(addr.bairro || '').trim(),
    String(addr.cidade || '').trim(),
    normalizeCep(addr.cep) ? `CEP ${normalizeCep(addr.cep)}` : '',
  ].filter(Boolean);
  return parts.join(' - ');
}

/**
 * Retorna null quando o endereço alternativo não foi informado ou é equivalente ao endereço principal.
 */
export function resolveAlternativeAddressField(
  alternativeRaw: string | null | undefined,
  baseAddr: {
    logradouro?: string | null;
    numero?: string | null;
    complemento?: string | null;
    bairro?: string | null;
    cidade?: string | null;
    cep?: string | null;
  }
): string | null {
  const clean = String(alternativeRaw || '').trim();
  if (!clean) return null;

  const stripPunct = (v: string) =>
    normalizeTextKey(v).replace(/[,.;:/-]+/g, ' ').replace(/\s+/g, ' ').trim();

  const normAlt = stripPunct(clean);
  if (!normAlt) return null;

  const mainFull = stripPunct(formatMainAddressText(baseAddr));
  const mainStreetNum = stripPunct(
    `${baseAddr.logradouro || ''} ${baseAddr.numero || ''}`
  );
  const mainStreetNumCity = stripPunct(
    `${baseAddr.logradouro || ''} ${baseAddr.numero || ''} ${baseAddr.cidade || ''}`
  );
  const mainStreetNumBairroCity = stripPunct(
    `${baseAddr.logradouro || ''} ${baseAddr.numero || ''} ${baseAddr.bairro || ''} ${baseAddr.cidade || ''}`
  );

  if (
    (mainFull && normAlt === mainFull) ||
    (mainStreetNum && normAlt === mainStreetNum) ||
    (mainStreetNumCity && normAlt === mainStreetNumCity) ||
    (mainStreetNumBairroCity && normAlt === mainStreetNumBairroCity)
  ) {
    return null;
  }

  return clean;
}

export function parseFreeformAddressForGeocode(
  rawAddress: string,
  fallbackCity: string = 'Campinas'
): {
  logradouro: string;
  numero: string;
  bairro: string;
  cidade: string;
  cep: string;
} {
  let remaining = String(rawAddress || '').trim();
  let cep = '';

  const cepMatch = remaining.match(/\b(\d{5})-?(\d{3})\b/);
  if (cepMatch) {
    cep = `${cepMatch[1]}-${cepMatch[2]}`;
    remaining = remaining.replace(cepMatch[0], ' ').replace(/\bCEP\b/gi, ' ');
  }

  const segments = remaining
    .split(/\s*[-–|]\s*|\s*,\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  let logradouro = segments[0] || remaining;
  let numero = '';
  let bairro = '';
  let cidade = String(fallbackCity || '').trim() || 'Campinas';

  // Verifica se o primeiro segmento já traz "Rua X 123"
  const inlineNum = logradouro.match(/^(.*?)\s+(\d+[A-Za-z]?)$/);
  if (segments.length >= 2 && /^\d+[A-Za-z]?$/.test(segments[1])) {
    numero = segments[1];
    if (segments.length === 3) {
      cidade = segments[2];
    } else if (segments.length >= 4) {
      bairro = segments[2];
      cidade = segments[3];
    }
  } else if (inlineNum) {
    logradouro = inlineNum[1].trim();
    numero = inlineNum[2].trim();
    if (segments.length === 2) {
      cidade = segments[1];
    } else if (segments.length >= 3) {
      bairro = segments[1];
      cidade = segments[2];
    }
  } else if (segments.length >= 2) {
    // Tenta localizar número em qualquer outro segmento
    const numIdx = segments.findIndex((s, i) => i > 0 && /^\d+[A-Za-z]?$/.test(s));
    if (numIdx > 0) {
      numero = segments[numIdx];
      if (segments[numIdx + 1]) cidade = segments[numIdx + 1];
    } else {
      cidade = segments[segments.length - 1] || cidade;
    }
  }

  return {
    logradouro: logradouro.trim(),
    numero: numero.trim() || 's/n',
    bairro: bairro.trim(),
    cidade: cidade.trim(),
    cep,
  };
}

