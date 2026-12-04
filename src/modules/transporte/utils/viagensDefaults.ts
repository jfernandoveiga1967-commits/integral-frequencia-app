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
    horarioLimiteChegada: null,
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
      descricao: 'Entrega alunos da manhã',
    },
  },
  {
    id: 'viagem_ida_1200',
    nome: 'Ida das 12:00',
    sentido: 'ida',
    horarioLimiteChegada: null,
    horarioSaidaEscola: null,
    ordem: 3,
    regraAlunosAtendidos: {
      turnos: ['tarde'],
      segmentos: ['Infantil', 'Fundamental I', 'Fundamental II'],
      descricao: 'Recolhe alunos da tarde',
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
      descricao: 'Entrega alunos do EM',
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
      descricao: 'Entrega alunos da tarde e do Integral',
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
    /\b(1|2|3)[ºo°]?\s*(serie|ano)?\s*em\b/.test(normTurma) ||
    normTurma.includes('ensino medio')
  );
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
