/**
 * sofiaToolValidation.ts
 * Camada isomórfica (Node + Browser) de classificação e validação estrita de parâmetros
 * das ferramentas da Assistente Sofia.
 */

import type {
  SofiaAgentToolName,
  SofiaReadToolName,
  SofiaWriteToolName,
} from '../types';

export const READ_ONLY_SOFIA_TOOL_LIST: readonly SofiaReadToolName[] = [
  'buscarAluno',
  'listarAlunosPorTurma',
  'listarAlunosInativos',
  'consultarChamada',
  'consultarPontoColaborador',
  'listarColaboradores',
  'consultarSaidasAntecipadas',
  'consultarFinanceiro',
  'consultarSemanario',
  'consultarAtribuicoes',
  'consultarCardapio',
  'consultarEscala',
];

export const WRITE_SOFIA_TOOL_LIST: readonly SofiaWriteToolName[] = [
  'registrarPresencaAluno',
  'registrarPontoColaborador',
  'registrarSaidaAntecipada',
  'navegarParaTela',
];

export const ALL_SOFIA_TOOL_NAMES: readonly SofiaAgentToolName[] = [
  ...READ_ONLY_SOFIA_TOOL_LIST,
  ...WRITE_SOFIA_TOOL_LIST,
];

export const READ_ONLY_SOFIA_TOOLS = new Set<SofiaAgentToolName>(READ_ONLY_SOFIA_TOOL_LIST);
export const WRITE_SOFIA_TOOLS = new Set<SofiaAgentToolName>(WRITE_SOFIA_TOOL_LIST);

export function isValidSofiaToolName(name: unknown): name is SofiaAgentToolName {
  return typeof name === 'string' && (ALL_SOFIA_TOOL_NAMES as readonly string[]).includes(name);
}

export function isValidISODate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidTimeHHMM(timeStr: unknown): timeStr is string {
  if (typeof timeStr !== 'string') return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}

export function isValidMonthParam(mes: unknown): boolean {
  if (typeof mes !== 'string') return false;
  const clean = mes.trim();
  if (!clean) return false;
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(clean)) return true;
  if (/^(0?[1-9]|1[0-2])\/\d{4}$/.test(clean)) return true;
  if (/^(0?[1-9]|1[0-2])$/.test(clean)) return true;
  const normalized = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const months = [
    'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
    'atual', 'mes_atual',
  ];
  return months.some((m) => normalized === m || normalized.startsWith(`${m}/`) || normalized.startsWith(`${m} `));
}

export interface ToolParamValidationResult {
  valid: boolean;
  error?: string;
  sanitizedArgs?: Record<string, any>;
}

const VALID_ATTENDANCE_STATUSES = ['presente', 'falta', 'falta_justificada'] as const;
const VALID_STUDENT_SITUACAO = ['ativo', 'inativo', 'cancelado', 'todos'] as const;
const VALID_STAFF_SITUACAO = ['ativo', 'inativo', 'desligado', 'todos'] as const;

export function validateSofiaToolCallParams(
  toolName: unknown,
  rawArgs: unknown
): ToolParamValidationResult {
  if (!isValidSofiaToolName(toolName)) {
    return { valid: false, error: `Ferramenta "${String(toolName)}" não reconhecida ou não autorizada.` };
  }

  if (rawArgs !== undefined && (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))) {
    return { valid: false, error: `Parâmetros inválidos para a ferramenta ${toolName}.` };
  }

  const args: Record<string, any> = { ...((rawArgs as Record<string, any>) || {}) };

  const assertOptionalString = (key: string, maxLen = 240): string | undefined => {
    const val = args[key];
    if (val === undefined || val === null || val === '') return undefined;
    if (typeof val !== 'string') {
      throw new Error(`Parâmetro "${key}" deve ser texto.`);
    }
    const trimmed = val.trim();
    if (trimmed.length > maxLen) {
      throw new Error(`Parâmetro "${key}" excede o tamanho máximo permitido (${maxLen} caracteres).`);
    }
    args[key] = trimmed;
    return trimmed;
  };

  const assertRequiredString = (key: string, maxLen = 240): string => {
    const val = assertOptionalString(key, maxLen);
    if (!val) {
      throw new Error(`Parâmetro obrigatório "${key}" não informado.`);
    }
    return val;
  };

  const assertOptionalBool = (key: string): boolean | undefined => {
    const val = args[key];
    if (val === undefined) return undefined;
    if (typeof val !== 'boolean') {
      throw new Error(`Parâmetro "${key}" deve ser booleano (true/false).`);
    }
    return val;
  };

  const assertRequiredISODate = (key: string): string => {
    const val = assertRequiredString(key, 20);
    if (!isValidISODate(val)) {
      throw new Error(`Data inválida em "${key}": "${val}". Utilize o formato YYYY-MM-DD válido.`);
    }
    return val;
  };

  const assertOptionalISODate = (key: string): string | undefined => {
    const val = assertOptionalString(key, 20);
    if (!val) return undefined;
    if (!isValidISODate(val)) {
      throw new Error(`Data inválida em "${key}": "${val}". Utilize o formato YYYY-MM-DD válido.`);
    }
    return val;
  };

  const assertOptionalTime = (key: string): string | undefined => {
    const val = assertOptionalString(key, 10);
    if (!val) return undefined;
    if (!isValidTimeHHMM(val)) {
      throw new Error(`Horário inválido em "${key}": "${val}". Utilize o formato HH:mm (00:00 a 23:59).`);
    }
    return val;
  };

  try {
    switch (toolName) {
      case 'buscarAluno': {
        assertRequiredString('nome', 120);
        assertOptionalString('turma', 80);
        const sit = assertOptionalString('situacao', 30);
        if (sit && !(VALID_STUDENT_SITUACAO as readonly string[]).includes(sit.toLowerCase())) {
          throw new Error(`Situação inválida: "${sit}". Use ativo, inativo, cancelado ou todos.`);
        }
        break;
      }

      case 'listarAlunosPorTurma': {
        assertRequiredString('turma', 80);
        const sit = assertOptionalString('situacao', 30);
        if (sit && !(VALID_STUDENT_SITUACAO as readonly string[]).includes(sit.toLowerCase())) {
          throw new Error(`Situação inválida: "${sit}". Use ativo, inativo, cancelado ou todos.`);
        }
        break;
      }

      case 'listarAlunosInativos': {
        assertOptionalString('periodo', 60);
        assertOptionalString('turma', 80);
        break;
      }

      case 'consultarChamada': {
        assertRequiredISODate('data');
        assertOptionalString('turma', 80);
        break;
      }

      case 'consultarPontoColaborador': {
        assertOptionalString('colaborador', 120);
        const d1 = assertRequiredISODate('dataInicio');
        const d2 = assertRequiredISODate('dataFim');
        if (d1 > d2) {
          throw new Error(`Intervalo inválido: dataInicio (${d1}) é posterior a dataFim (${d2}).`);
        }
        break;
      }

      case 'listarColaboradores': {
        const sit = assertOptionalString('situacao', 30);
        if (sit && !(VALID_STAFF_SITUACAO as readonly string[]).includes(sit.toLowerCase())) {
          throw new Error(`Situação inválida: "${sit}". Use ativo, inativo, desligado ou todos.`);
        }
        break;
      }

      case 'consultarSaidasAntecipadas': {
        const d1 = assertRequiredISODate('dataInicio');
        const d2 = assertRequiredISODate('dataFim');
        if (d1 > d2) {
          throw new Error(`Intervalo inválido: dataInicio (${d1}) é posterior a dataFim (${d2}).`);
        }
        assertOptionalString('turma', 80);
        break;
      }

      case 'consultarFinanceiro': {
        const mes = assertRequiredString('mes', 40);
        if (!isValidMonthParam(mes)) {
          throw new Error(`Mês inválido: "${mes}". Use formato YYYY-MM (ex: "2026-12") ou nome do mês.`);
        }
        assertOptionalString('filtro', 80);
        break;
      }

      case 'consultarSemanario': {
        const data = assertOptionalISODate('data');
        const semana = assertOptionalString('semana', 40);
        if (!data && !semana) {
          throw new Error('Informe "data" (YYYY-MM-DD) ou "semana" para consultar o semanário.');
        }
        assertOptionalString('turma', 80);
        break;
      }

      case 'consultarAtribuicoes': {
        assertOptionalISODate('data');
        break;
      }

      case 'consultarCardapio': {
        const data = assertOptionalISODate('data');
        const semana = assertOptionalString('semana', 40);
        if (!data && !semana) {
          throw new Error('Informe "data" (YYYY-MM-DD) ou "semana" para consultar o cardápio.');
        }
        break;
      }

      case 'consultarEscala': {
        assertRequiredISODate('data');
        assertOptionalString('colaborador', 120);
        break;
      }

      case 'registrarPresencaAluno': {
        assertRequiredString('alunoId', 120);
        assertRequiredISODate('data');
        const status = assertRequiredString('status', 32);
        if (!(VALID_ATTENDANCE_STATUSES as readonly string[]).includes(status)) {
          throw new Error(`Status inválido "${status}". Valores permitidos: presente, falta, falta_justificada.`);
        }
        assertOptionalString('observacao', 300);
        assertOptionalBool('confirmado');
        break;
      }

      case 'registrarPontoColaborador': {
        assertRequiredString('colaboradorId', 120);
        assertRequiredISODate('data');
        const entrada = assertOptionalTime('entrada');
        const saida = assertOptionalTime('saida');
        const entrada2 = assertOptionalTime('entrada2');
        const saida2 = assertOptionalTime('saida2');
        if (!entrada && !saida && !entrada2 && !saida2) {
          throw new Error('Informe pelo menos um horário válido (entrada, saida, entrada2 ou saida2) no formato HH:mm.');
        }
        assertOptionalString('justificativa', 300);
        assertOptionalBool('confirmado');
        break;
      }

      case 'registrarSaidaAntecipada': {
        assertRequiredString('alunoId', 120);
        assertRequiredISODate('data');
        const horario = assertRequiredString('horario', 10);
        if (!isValidTimeHHMM(horario)) {
          throw new Error(`Horário inválido "${horario}". Utilize HH:mm.`);
        }
        assertRequiredString('responsavelAutorizado', 140);
        assertOptionalBool('confirmado');
        break;
      }

      case 'navegarParaTela': {
        assertRequiredString('tela', 80);
        if (args.filtros !== undefined) {
          if (typeof args.filtros !== 'object' || args.filtros === null || Array.isArray(args.filtros)) {
            throw new Error('O parâmetro "filtros" deve ser um objeto JSON.');
          }
          const cleanFiltros: Record<string, string> = {};
          for (const [k, v] of Object.entries(args.filtros)) {
            if (v === undefined || v === null || v === '') continue;
            if (typeof v !== 'string') {
              throw new Error(`Filtro "${k}" deve ser texto.`);
            }
            if (k === 'data' && !isValidISODate(v.trim())) {
              throw new Error(`Filtro de data inválido "${v}". Use YYYY-MM-DD.`);
            }
            cleanFiltros[k] = v.trim().slice(0, 120);
          }
          args.filtros = cleanFiltros;
        }
        break;
      }
    }

    if (args.pagina !== undefined) {
      const p = Number(args.pagina);
      if (!Number.isInteger(p) || p < 1 || p > 500) {
        throw new Error('Parâmetro "pagina" deve ser um inteiro positivo.');
      }
      args.pagina = p;
    }

    return { valid: true, sanitizedArgs: args };
  } catch (err: any) {
    return { valid: false, error: err?.message || 'Parâmetros inválidos.' };
  }
}
