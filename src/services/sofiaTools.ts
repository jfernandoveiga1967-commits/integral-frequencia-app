/**
 * sofiaTools.ts
 * Executores Reais das 16 Ferramentas da Assistente Sofia (12 Leitura + 4 Escrita).
 * Exclusivo para Administradores. Devolve exclusivamente JSON estruturado.
 */

import {
  SofiaAgentToolName,
  SofiaToolResult,
  Student,
  AttendanceRecord,
  PontoRecord,
  UserProfile,
  ScheduleBlock,
  SemanarioPlan,
  TurmaAtribuicao,
  HolidayItem,
  ActivityItem,
  AppStateSummary,
  TabType,
  DayOfWeek,
  SofiaSecurityProfile,
  StudentFinancialProfile,
} from '../types';
import {
  formatDateBR,
  getDayOfWeekFromDate,
  isHolidayOrRecess,
  isStudentScheduledForDate,
  isWeekend,
} from '../utils/dateUtils';
import {
  calculateDayWorkedMinutes,
  formatMinutesToHoursAndMinutes,
  getDayPontoStatus,
  getEffectiveStartDate,
  parseContractSchedule,
  parseTimeToMinutes,
} from '../utils/pontoUtils';
import {
  getNowTimeSaoPaulo,
  getTodayISOSaoPaulo,
  getUnifiedSofiaAttendanceMetrics,
  isJustificadoStatus,
} from '../utils/frequenciaUtils';
import { getDayOfWeekFullPTBR } from '../utils/sofiaPromptBuilder';
import { isAdmin, isUserActive } from '../utils/authUtils';
import { loadMonthlyMenu } from '../utils/cardapioStorage';
import { loadLocalQuadroAtribuicoes } from '../utils/atribuicoesStorage';
import { loadSemanarioPlans, loadPontoRecords, savePontoRecords, loadAttendanceRecords, saveAttendanceRecords } from '../utils/storageUtils';
import { getQuadroAtribuicoesAtDate, snapshotAssignmentsToTurmaAtribuicoes } from './quadroHistoryService';
import { getUsers } from './userService';
import { fetchRecordsDirectFromServer, savePontoRecordToFirestore, saveRecordToFirestore } from '../firebase';
import {
  loadLocalFinancialProfiles,
  loadLocalFinancialExpenses,
  loadLocalExtraDays,
  calculateFinancialMetrics,
  buildDefaultFinancialProfile,
} from './financialService';
import {
  checkSofiaToolPermission,
  recordSofiaAuditLog,
} from './sofiaSecurityService';
import {
  READ_ONLY_SOFIA_TOOLS,
  WRITE_SOFIA_TOOLS,
  validateSofiaToolCallParams,
} from './sofiaToolValidation';
import { getSofiaAuthHeaders } from './authSessionService';

export { SOFIA_FUNCTION_DECLARATIONS } from './sofiaToolDeclarations';

export const SOFIA_PENDING_FILTER_STORAGE_KEY = 'crescer_sofia_pending_screen_filter_v1';
export const SOFIA_SCREEN_FILTER_EVENT = 'sofia-apply-screen-filters';

export interface SofiaScreenFilterPayload {
  tab: TabType;
  filtros: {
    nome?: string;
    turma?: string;
    situacao?: string;
    data?: string;
  };
  createdAt: number;
}

export interface SofiaToolExecutionContext {
  students: Student[];
  records: AttendanceRecord[];
  pontoRecords?: PontoRecord[];
  currentUser?: UserProfile | null;
  selectedDate: string;
  selectedTurma?: string;
  selectedActivity?: string;
  activeTab?: string;
  schedules?: ScheduleBlock[];
  semanarioPlans?: SemanarioPlan[];
  quadroAtribuicoes?: TurmaAtribuicao[];
  users?: UserProfile[];
  holidays?: HolidayItem[];
  activitiesList?: ActivityItem[];
  activeTurmas?: string[];
  onSaveRecord?: (record: Omit<AttendanceRecord, 'id' | 'createdAt'>) => Promise<void> | void;
  onSavePontoRecord?: (record: PontoRecord) => Promise<void> | void;
  onNavigateTab?: (tab: TabType) => void;
  onSelectTurma?: (turma: any) => void;
  onSelectDate?: (date: string) => void;
  appState?: AppStateSummary;
  skipServerValidation?: boolean;
}

export function normalizeStr(str?: string): string {
  return (str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function getStudentStatusNormalized(s: Student): 'ativo' | 'inativo' | 'cancelado' {
  const raw = normalizeStr(s.status || s.statusMatricula || 'ativo');
  if (raw === 'inativo') return 'inativo';
  if (raw === 'cancelado') return 'cancelado';
  return 'ativo';
}

function resolveAvailableTurmas(context: SofiaToolExecutionContext): string[] {
  const set = new Set<string>();
  (context.activeTurmas || []).forEach((t) => t && set.add(t));
  (context.students || []).forEach((s) => s?.turma && set.add(s.turma));
  if (set.size > 0) return Array.from(set);
  return [
    'Mini Maternal Azul',
    'Maternal Azul',
    'Infantil 1 Azul',
    'Infantil 1 Laranja',
    'Infantil 2',
    '1º Ano Azul',
    '1º Ano Laranja',
    '2º Ano Azul',
    '3º Ano',
    '4º Ano',
    '5º Ano',
  ];
}

export function findTurmaFuzzy(turmas: string[], query?: string): string | undefined {
  if (!query) return undefined;
  const qNorm = normalizeStr(query);
  if (!qNorm || qNorm === 'todas' || qNorm === 'all' || qNorm === 'todas as turmas') {
    return undefined;
  }

  const exact = turmas.find((t) => normalizeStr(t) === qNorm);
  if (exact) return exact;

  const sub = turmas.find((t) => normalizeStr(t).includes(qNorm) || qNorm.includes(normalizeStr(t)));
  if (sub) return sub;

  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    const tokenMatch = turmas.find((t) => {
      const nt = normalizeStr(t);
      return tokens.every((tk) => nt.includes(tk));
    });
    if (tokenMatch) return tokenMatch;
  }

  return undefined;
}

export function findMatchingStudents(
  students: Student[],
  query: string,
  turmaFilter?: string,
  situacaoFilter: 'ativo' | 'inativo' | 'cancelado' | 'todos' = 'todos'
): Student[] {
  if (!query || !students || students.length === 0) return [];
  const qClean = query.trim();
  const qNorm = normalizeStr(qClean);

  let pool = students.filter((s) => {
    if (!s) return false;
    if (situacaoFilter === 'todos') return true;
    return getStudentStatusNormalized(s) === situacaoFilter;
  });

  if (turmaFilter) {
    const tNorm = normalizeStr(turmaFilter);
    const scoped = pool.filter((s) => {
      const st = normalizeStr(s.turma);
      return st === tNorm || st.includes(tNorm) || tNorm.includes(st);
    });
    if (scoped.length > 0) pool = scoped;
    else return [];
  }

  const byId = pool.filter((s) => s.id === qClean || (s.matricula && s.matricula === qClean));
  if (byId.length > 0) return byId;

  const exactName = pool.filter((s) => normalizeStr(s.name) === qNorm);
  if (exactName.length > 0) return exactName;

  const substringMatches = pool.filter((s) => normalizeStr(s.name).includes(qNorm));
  if (substringMatches.length > 0) return deduplicateStudents(substringMatches);

  const queryTokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (queryTokens.length > 0) {
    const allTokens = pool.filter((s) => {
      const sTokens = normalizeStr(s.name).split(/\s+/);
      return queryTokens.every((qt) => sTokens.some((st) => st.startsWith(qt) || st.includes(qt)));
    });
    if (allTokens.length > 0) return deduplicateStudents(allTokens);
  }

  return [];
}

function deduplicateStudents(list: Student[]): Student[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    return true;
  });
}

function findMatchingUsers(users: UserProfile[], query?: string): UserProfile[] {
  if (!query) return [];
  const clean = query.trim();
  const qNorm = normalizeStr(clean);

  const byIdOrEmail = users.filter(
    (u) => u.id === clean || u.uid === clean || normalizeStr(u.email) === qNorm
  );
  if (byIdOrEmail.length > 0) return byIdOrEmail;

  const exactName = users.filter((u) => normalizeStr(u.name) === qNorm);
  if (exactName.length > 0) return exactName;

  const subMatches = users.filter((u) => normalizeStr(u.name).includes(qNorm));
  if (subMatches.length > 0) return subMatches;

  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    return users.filter((u) => {
      const uTokens = normalizeStr(u.name).split(/\s+/);
      return tokens.every((qt) => uTokens.some((ut) => ut.startsWith(qt) || ut.includes(qt)));
    });
  }

  return [];
}

function paginateItems<T>(items: T[], pagina: number = 1, pageSize: number = 25): {
  items: T[];
  total: number;
  pagina: number;
  totalPaginas: number;
  temMais: boolean;
} {
  const total = items.length;
  const totalPaginas = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, Math.floor(pagina || 1)), totalPaginas);
  const start = (safePage - 1) * pageSize;
  const sliced = items.slice(start, start + pageSize);
  return {
    items: sliced,
    total,
    pagina: safePage,
    totalPaginas,
    temMais: safePage < totalPaginas,
  };
}

function formatStudentSummary(s: Student) {
  const situacao = getStudentStatusNormalized(s);
  return {
    id: s.id,
    matricula: s.matricula || null,
    nome: s.name,
    turma: s.turma,
    anoLetivo: s.anoLetivo || 2026,
    situacao,
    tipoContrato: s.tipoContrato || 'regular',
    planoContratual: s.planoContratual || null,
    diasFrequencia: s.diasFrequencia || s.diasContratados || [],
    horarioSaida: s.horarioSaida || s.horarioPermanenciaLimite || null,
    tipoSaida: s.tipoSaida || 'PAIS',
    nomeCondutor: s.nomeCondutor || null,
    dataInativacao: s.inactivationDate || null,
    motivoInativacao: s.inactivationReason || null,
  };
}

function enumerateDatesBetween(startISO: string, endISO: string, maxDays = 62): string[] {
  const out: string[] = [];
  const cur = new Date(`${startISO}T12:00:00Z`);
  const end = new Date(`${endISO}T12:00:00Z`);
  let count = 0;
  while (cur <= end && count < maxDays) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    count++;
  }
  return out;
}

function getMondayToFridayDatesForWeekParam(semanaParam?: string, fallbackDate?: string): string[] {
  const clean = (semanaParam || '').trim();
  const base = fallbackDate || getTodayISOSaoPaulo();

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const dt = new Date(`${clean}T12:00:00Z`);
    const day = dt.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diffToMonday);
    return Array.from({ length: 5 }, (_, i) => {
      const d = new Date(dt);
      d.setUTCDate(dt.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
  }

  const weekMatch = clean.match(/^(\d{4})-W(\d{1,2})$/i);
  if (weekMatch) {
    const year = Number(weekMatch[1]);
    const week = Number(weekMatch[2]);
    const jan4 = new Date(Date.UTC(year, 0, 4, 12, 0, 0));
    const jan4Day = jan4.getUTCDay() || 7;
    const monday1 = new Date(jan4);
    monday1.setUTCDate(jan4.getUTCDate() - jan4Day + 1 + (week - 1) * 7);
    return Array.from({ length: 5 }, (_, i) => {
      const d = new Date(monday1);
      d.setUTCDate(monday1.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
  }

  const ref = new Date(`${base}T12:00:00Z`);
  const refDay = ref.getUTCDay();
  const diff = refDay === 0 ? -6 : 1 - refDay;
  if (normalizeStr(clean).includes('passada')) {
    ref.setUTCDate(ref.getUTCDate() + diff - 7);
  } else if (normalizeStr(clean).includes('proxima')) {
    ref.setUTCDate(ref.getUTCDate() + diff + 7);
  } else {
    ref.setUTCDate(ref.getUTCDate() + diff);
  }
  return Array.from({ length: 5 }, (_, i) => {
    const d = new Date(ref);
    d.setUTCDate(ref.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

function resolveMonthKey(mesInput: string, todayISO: string): string {
  const clean = (mesInput || '').trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(clean)) return clean;

  const brMatch = clean.match(/^(0?[1-9]|1[0-2])\/(\d{4})$/);
  if (brMatch) {
    return `${brMatch[2]}-${brMatch[1].padStart(2, '0')}`;
  }

  const year = todayISO.slice(0, 4);
  if (/^(0?[1-9]|1[0-2])$/.test(clean)) {
    return `${year}-${clean.padStart(2, '0')}`;
  }

  const norm = normalizeStr(clean);
  if (norm === 'atual' || norm === 'mes_atual') {
    return todayISO.slice(0, 7);
  }

  const monthNames = [
    'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
  ];
  const idx = monthNames.findIndex((m) => norm.startsWith(m));
  if (idx !== -1) {
    const yearInStr = norm.match(/\b(20\d{2})\b/);
    return `${yearInStr ? yearInStr[1] : year}-${String(idx + 1).padStart(2, '0')}`;
  }

  return todayISO.slice(0, 7);
}

function buildWeekInfoFromDate(dateStr: string): { year: number; weekNumber: number } {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  const year = parsed.getUTCFullYear() || new Date().getFullYear();
  const firstJan = new Date(Date.UTC(year, 0, 1, 12, 0, 0));
  const pastDays = (parsed.getTime() - firstJan.getTime()) / 86400000;
  const weekNumber = Math.max(1, Math.ceil((pastDays + firstJan.getUTCDay() + 1) / 7)) || 1;
  return { year, weekNumber };
}

function resolveTargetScreenTab(telaInput: string): TabType | null {
  const norm = normalizeStr(telaInput);
  if (!norm) return null;

  const directMap: Record<string, TabType> = {
    momento: 'momento',
    frequencia: 'frequencia',
    chamada: 'frequencia',
    semanario: 'semanario',
    ponto: 'ponto',
    cardapio: 'cardapio',
    refeicoes: 'cardapio',
    alunos: 'alunos',
    turmas: 'alunos',
    financeiro: 'financeiro',
    relatorio: 'relatorio',
    relatorios: 'relatorio',
    biblioteca: 'biblioteca',
    usuarios: 'usuarios',
    manual: 'manual',
    normas: 'manual',
  };
  if (directMap[norm]) return directMap[norm];

  if (norm.includes('aluno') || norm.includes('turma') || norm.includes('inativo') || norm.includes('cancelad')) return 'alunos';
  if (norm.includes('ponto') || norm.includes('colaborador') || norm.includes('folha')) return 'ponto';
  if (norm.includes('chamad') || norm.includes('frequenc') || norm.includes('presenc') || norm.includes('saida')) return 'frequencia';
  if (norm.includes('semanar') || norm.includes('planej')) return 'semanario';
  if (norm.includes('financ') || norm.includes('mensal') || norm.includes('dre') || norm.includes('despes')) return 'financeiro';
  if (norm.includes('cardap') || norm.includes('refeic') || norm.includes('almoc') || norm.includes('culinar')) return 'cardapio';
  if (norm.includes('moment') || norm.includes('agora') || norm.includes('atividade')) return 'momento';
  if (norm.includes('relat')) return 'relatorio';
  if (norm.includes('bibliotec')) return 'biblioteca';
  if (norm.includes('usuar') || norm.includes('equipe') || norm.includes('permiss')) return 'usuarios';
  if (norm.includes('manual') || norm.includes('norma')) return 'manual';

  return null;
}

export function consumePendingSofiaScreenFilter(tab: TabType): SofiaScreenFilterPayload['filtros'] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(SOFIA_PENDING_FILTER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SofiaScreenFilterPayload;
    if (!parsed || parsed.tab !== tab) return null;
    if (Date.now() - Number(parsed.createdAt || 0) > 15_000) {
      sessionStorage.removeItem(SOFIA_PENDING_FILTER_STORAGE_KEY);
      return null;
    }
    sessionStorage.removeItem(SOFIA_PENDING_FILTER_STORAGE_KEY);
    return parsed.filtros || {};
  } catch {
    return null;
  }
}

async function validateWriteToolOnServerIfBrowser(
  toolName: SofiaAgentToolName,
  args: Record<string, any>,
  context: SofiaToolExecutionContext
): Promise<{ ok: boolean; status?: number; error?: string }> {
  if (context.skipServerValidation) return { ok: true };
  if (typeof window === 'undefined' || typeof fetch !== 'function') return { ok: true };
  if (!WRITE_SOFIA_TOOLS.has(toolName)) return { ok: true };

  try {
    const res = await fetch('/api/sofia/validate-tool', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...getSofiaAuthHeaders(),
      },
      body: JSON.stringify({ toolName, args }),
    });
    if (res.ok) return { ok: true };
    const parsed = await res.json().catch(() => null);
    if (res.status === 400 || res.status === 403 || res.status === 404 || res.status === 429) {
      return {
        ok: false,
        status: res.status,
        error: parsed?.error || `Validação rejeitada pelo servidor (HTTP ${res.status}).`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

function buildPermissionDeniedResult(
  toolName: SofiaAgentToolName,
  reason?: string,
  profile?: SofiaSecurityProfile
): SofiaToolResult {
  return {
    toolName,
    success: false,
    error: reason || 'Acesso restrito: a assistente Sofia é habilitada exclusivamente para administradores.',
    data: {
      ok: false,
      motivo: 'sem_permissao',
      perfil: profile || 'desconhecido',
    },
  };
}

function buildConfirmationResult(
  toolName: SofiaAgentToolName,
  params: {
    colecao: string;
    documentoId: string;
    valorAnterior: Record<string, any>;
    valorNovo: Record<string, any>;
    resumoLegivel: string;
  }
): SofiaToolResult {
  return {
    toolName,
    success: true,
    data: {
      ok: true,
      requer_confirmacao: true,
      confirmado: false,
      colecao: params.colecao,
      documentoId: params.documentoId,
      valorAnterior: params.valorAnterior,
      valorNovo: params.valorNovo,
      resumo_acao: params.resumoLegivel,
      instrucao:
        'Ação NÃO executada ainda porque já existe registro anterior. Informe exatamente o valorAnterior e o valorNovo ao administrador e pergunte "Confirma?". Só chame novamente com confirmado: true após confirmação explícita.',
    },
  };
}

export async function executeSofiaTool(
  toolName: SofiaAgentToolName,
  args: Record<string, any>,
  context: SofiaToolExecutionContext
): Promise<SofiaToolResult> {
  const safeArgs = args || {};

  // 1. Barreira de perfil administrador
  const permCheck = checkSofiaToolPermission({
    toolName,
    args: safeArgs,
    currentUser: context.currentUser,
  });

  if (!permCheck.allowed) {
    await recordSofiaAuditLog({
      toolName,
      args: safeArgs,
      currentUser: context.currentUser,
      outcome: 'negado',
      detail: permCheck.reason || 'Acesso restrito a administradores',
    });
    return buildPermissionDeniedResult(toolName, permCheck.reason, permCheck.profile);
  }

  // 2. Validação estrita de nome da ferramenta e tipos/formatos de parâmetros
  const validation = validateSofiaToolCallParams(toolName, safeArgs);
  if (!validation.valid) {
    if (WRITE_SOFIA_TOOLS.has(toolName)) {
      await recordSofiaAuditLog({
        toolName,
        args: safeArgs,
        currentUser: context.currentUser,
        outcome: 'erro',
        detail: validation.error || 'Parâmetros inválidos',
      });
    }
    return {
      toolName,
      success: false,
      error: validation.error || 'Parâmetros inválidos.',
      data: { ok: false, motivo: 'parametros_invalidos', erro: validation.error },
    };
  }

  const sanitizedArgs = validation.sanitizedArgs || safeArgs;

  // 3. Para ações de escrita no navegador, valida também no endpoint protegido do servidor
  if (WRITE_SOFIA_TOOLS.has(toolName)) {
    const serverCheck = await validateWriteToolOnServerIfBrowser(toolName, sanitizedArgs, context);
    if (!serverCheck.ok) {
      await recordSofiaAuditLog({
        toolName,
        args: sanitizedArgs,
        currentUser: context.currentUser,
        outcome: serverCheck.status === 403 ? 'negado' : 'erro',
        detail: serverCheck.error || 'Bloqueado na validação do servidor',
      });
      return {
        toolName,
        success: false,
        error: serverCheck.error,
        data: {
          ok: false,
          motivo: serverCheck.status === 403 ? 'sem_permissao' : 'validacao_servidor',
          erro: serverCheck.error,
        },
      };
    }
  }

  return executeSofiaToolCore(toolName, sanitizedArgs, context);
}

async function executeSofiaToolCore(
  toolName: SofiaAgentToolName,
  args: Record<string, any>,
  context: SofiaToolExecutionContext
): Promise<SofiaToolResult> {
  const todaySaoPaulo = getTodayISOSaoPaulo();
  const availableTurmas = resolveAvailableTurmas(context);
  const allStudents = context.students || [];
  const allRecords = context.records || [];
  const allUsers = context.users && context.users.length > 0 ? context.users : await getUsers();
  const allPontoRecords = context.pontoRecords || loadPontoRecords();

  switch (toolName) {
    // =========================================================================
    // 1. buscarAluno
    // =========================================================================
    case 'buscarAluno': {
      const matchedTurma = args.turma
        ? findTurmaFuzzy(availableTurmas, args.turma) || args.turma
        : undefined;
      const situacao = (args.situacao || 'todos').toLowerCase() as 'ativo' | 'inativo' | 'cancelado' | 'todos';
      const matches = findMatchingStudents(allStudents, args.nome, matchedTurma, situacao);
      const paged = paginateItems(matches.map(formatStudentSummary), args.pagina || 1, 25);

      return {
        toolName,
        success: true,
        data: {
          consulta: { nome: args.nome, turma: matchedTurma || null, situacao },
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          alunos: paged.items,
        },
      };
    }

    // =========================================================================
    // 2. listarAlunosPorTurma
    // =========================================================================
    case 'listarAlunosPorTurma': {
      const matchedTurma = findTurmaFuzzy(availableTurmas, args.turma) || args.turma;
      const situacao = (args.situacao || 'ativo').toLowerCase() as 'ativo' | 'inativo' | 'cancelado' | 'todos';
      const tNorm = normalizeStr(matchedTurma);

      const filtered = allStudents
        .filter((s) => {
          const stNorm = normalizeStr(s.turma);
          const turmaOk = stNorm === tNorm || stNorm.includes(tNorm) || tNorm.includes(stNorm);
          if (!turmaOk) return false;
          if (situacao === 'todos') return true;
          return getStudentStatusNormalized(s) === situacao;
        })
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));

      const paged = paginateItems(filtered.map(formatStudentSummary), args.pagina || 1, 30);

      return {
        toolName,
        success: true,
        data: {
          turma: matchedTurma,
          situacao,
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          alunos: paged.items,
        },
      };
    }

    // =========================================================================
    // 3. listarAlunosInativos
    // =========================================================================
    case 'listarAlunosInativos': {
      const matchedTurma = args.turma
        ? findTurmaFuzzy(availableTurmas, args.turma) || args.turma
        : undefined;
      const tNorm = matchedTurma ? normalizeStr(matchedTurma) : '';

      let inativos = allStudents.filter((s) => {
        const sit = getStudentStatusNormalized(s);
        if (sit !== 'inativo' && sit !== 'cancelado') return false;
        if (tNorm) {
          const stNorm = normalizeStr(s.turma);
          if (stNorm !== tNorm && !stNorm.includes(tNorm) && !tNorm.includes(stNorm)) return false;
        }
        return true;
      });

      if (args.periodo) {
        const p = String(args.periodo).trim();
        const pNorm = normalizeStr(p);
        const currentMonth = todaySaoPaulo.slice(0, 7);

        inativos = inativos.filter((s) => {
          const dt = (s.inactivationDate || s.updatedAt?.slice(0, 10) || '').trim();
          if (pNorm === 'mes_atual' || pNorm === 'atual' || pNorm === 'este mes') {
            return dt.startsWith(currentMonth);
          }
          if (/^\d{4}-\d{2}$/.test(p)) {
            return dt.startsWith(p);
          }
          if (/^\d{4}$/.test(p)) {
            return dt.startsWith(p) || String(s.anoLetivo || '') === p;
          }
          const rangeMatch = p.match(/^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/);
          if (rangeMatch) {
            return Boolean(dt && dt >= rangeMatch[1] && dt <= rangeMatch[2]);
          }
          return true;
        });
      }

      inativos.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));

      const formatted = inativos.map((s) => ({
        id: s.id,
        nome: s.name,
        turma: s.turma,
        anoLetivo: s.anoLetivo || 2026,
        situacao: getStudentStatusNormalized(s),
        dataInativacao: s.inactivationDate || null,
        diasPlanoContratado: (s.diasFrequencia || s.diasContratados || []).join(', ') || s.planoContratual || null,
        planoContratual: s.planoContratual || null,
        motivo: s.inactivationReason || null,
      }));

      const paged = paginateItems(formatted, args.pagina || 1, 30);

      return {
        toolName,
        success: true,
        data: {
          periodo: args.periodo || null,
          turma: matchedTurma || 'TODAS',
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          alunos: paged.items,
        },
      };
    }

    // =========================================================================
    // 4. consultarChamada
    // =========================================================================
    case 'consultarChamada': {
      const targetDate = args.data;
      const matchedTurma = args.turma
        ? findTurmaFuzzy(availableTurmas, args.turma) || args.turma
        : undefined;

      let effectiveRecords = allRecords;
      const hasForDate = effectiveRecords.some(
        (r) => r.date === targetDate || (r as any).data === targetDate
      );
      if (!hasForDate && typeof window !== 'undefined') {
        try {
          const remote = await fetchRecordsDirectFromServer(targetDate);
          if (remote && remote.length > 0) {
            effectiveRecords = [...effectiveRecords, ...remote];
          }
        } catch {
          // segue com estado local
        }
      }

      const metrics = getUnifiedSofiaAttendanceMetrics({
        dateStr: targetDate,
        students: allStudents,
        records: effectiveRecords,
        turmaFilter: matchedTurma,
        activeTurmas: availableTurmas,
      });

      const presentes = metrics.consolidated.studentDetails
        .filter((d) => d.category === 'PRESENTE')
        .map((d) => ({
          alunoId: d.student.id,
          nome: d.student.name,
          turma: d.student.turma,
          status: d.rawStatus || 'presente',
          horarioSaida: d.record?.exitTime || null,
          observacao: d.record?.observation || null,
        }));

      const faltas = metrics.consolidated.studentDetails
        .filter((d) => d.category === 'FALTA')
        .map((d) => ({
          alunoId: d.student.id,
          nome: d.student.name,
          turma: d.student.turma,
          observacao: d.record?.observation || null,
        }));

      const justificados = metrics.consolidated.studentDetails
        .filter((d) => d.category === 'JUSTIFICADO')
        .map((d) => ({
          alunoId: d.student.id,
          nome: d.student.name,
          turma: d.student.turma,
          observacao: d.record?.observation || null,
        }));

      const pendentes = metrics.consolidated.pendingStudents.map((s) => ({
        alunoId: s.id,
        nome: s.name,
        turma: s.turma,
      }));

      const pagedPresentes = paginateItems(presentes, args.pagina || 1, 35);

      return {
        toolName,
        success: true,
        data: {
          data: targetDate,
          data_formatada: formatDateBR(targetDate),
          dia_semana: getDayOfWeekFullPTBR(targetDate),
          turma: matchedTurma || 'TODAS',
          resumo: {
            totalMatriculados: metrics.total_matriculados,
            esperados: metrics.esperados,
            presentes: metrics.presentes,
            faltas: metrics.faltas,
            justificados: metrics.justificados,
            saidasAntecipadas: metrics.saidas_antecipadas,
            semEquipamento: metrics.sem_equipamento,
            pendentes: metrics.alunos_pendentes_qtd,
            turmasComChamadaPendente: metrics.turmas_com_chamada_pendente.turmas,
          },
          alunos_faltas: faltas,
          alunos_justificados: justificados,
          alunos_pendentes: pendentes.slice(0, 40),
          alunos_presentes: {
            pagina: pagedPresentes.pagina,
            totalPaginas: pagedPresentes.totalPaginas,
            total: pagedPresentes.total,
            itens: pagedPresentes.items,
          },
        },
      };
    }

    // =========================================================================
    // 5. consultarPontoColaborador
    // =========================================================================
    case 'consultarPontoColaborador': {
      const { colaborador, dataInicio, dataFim } = args;
      let targetUsers = allUsers.filter((u) => isUserActive(u) || allPontoRecords.some((p) => p.userId === u.id && p.date >= dataInicio && p.date <= dataFim));

      if (colaborador) {
        targetUsers = findMatchingUsers(allUsers, colaborador);
        if (targetUsers.length === 0) {
          return {
            toolName,
            success: true,
            data: {
              colaboradorFiltro: colaborador,
              dataInicio,
              dataFim,
              totalColaboradores: 0,
              colaboradores: [],
            },
          };
        }
      }

      const dates = enumerateDatesBetween(dataInicio, dataFim, 45);
      const holidays = context.holidays || [];
      const userSummaries = targetUsers.map((u) => {
        const effStart = getEffectiveStartDate(u);
        const schedule = u.contractSchedule || '11:40 - 17:40';
        const parsedSched = parseContractSchedule(schedule);
        const explicitDaily = u.contractDailyMinutes || parsedSched.workedMinutes;

        let totalWorkedMin = 0;
        let totalExpectedMin = 0;
        let totalExtraMin = 0;
        let totalMissingMin = 0;
        let diasComBatida = 0;
        let diasSemBatidaElegiveis = 0;

        const registrosDia: Array<Record<string, any>> = [];

        dates.forEach((d) => {
          if (effStart && d < effStart) {
            return;
          }
          const rec = allPontoRecords.find((r) => r.userId === u.id && r.date === d);
          const holiday = isHolidayOrRecess(d, holidays);
          const weekend = isWeekend(d);
          const isDiaDescanso = weekend || Boolean(holiday);
          const worked = calculateDayWorkedMinutes(
            rec || { date: d, status: 'normal' },
            schedule,
            5,
            explicitDaily,
            isDiaDescanso,
            holidays,
            u,
            effStart
          );
          const dayStatus = getDayPontoStatus({
            record: rec,
            isContinuous: Boolean(u.workShiftType === 'continua_6h'),
            dateStr: d,
            isWeekend: weekend,
            holidayName: holiday?.name,
            referenceDateStr: todaySaoPaulo,
            isDiaDescanso,
            startDate: effStart,
          });

          const hasPunch = Boolean(rec && (rec.entry1 || rec.exit1 || rec.entry2 || rec.exit2));
          if (hasPunch) diasComBatida++;
          else if (!isDiaDescanso && d <= todaySaoPaulo && dayStatus.statusKey !== 'pre_admissao' && dayStatus.statusKey !== 'falta_justificada' && dayStatus.statusKey !== 'atestado') {
            diasSemBatidaElegiveis++;
          }

          totalWorkedMin += worked.workedMinutes;
          totalExpectedMin += worked.expectedDailyMinutes;
          totalExtraMin += worked.overtimeMinutes;
          totalMissingMin += worked.missingMinutes;

          if (hasPunch || (!isDiaDescanso && dates.length <= 14)) {
            registrosDia.push({
              data: d,
              diaSemana: getDayOfWeekFullPTBR(d),
              status: dayStatus.label,
              entrada: rec?.entry1 || rec?.entrada_1 || null,
              saidaIntervalo: rec?.exit1 || rec?.saida_1 || null,
              retornoIntervalo: rec?.entry2 || rec?.entrada_2 || null,
              saidaFinal: rec?.exit2 || rec?.saida_2 || null,
              horasTrabalhadas: formatMinutesToHoursAndMinutes(worked.workedMinutes),
              saldoDia: formatMinutesToHoursAndMinutes(worked.overtimeMinutes - worked.missingMinutes),
              justificativa: rec?.note || null,
            });
          }
        });

        const saldoMin = totalExtraMin - totalMissingMin;

        return {
          colaboradorId: u.id,
          nome: u.name,
          cargo: u.cargoLabel || u.role,
          startDate: effStart || null,
          horarioContratual: schedule,
          diasComBatida,
          diasSemBatidaElegiveis,
          totalTrabalhado: formatMinutesToHoursAndMinutes(totalWorkedMin),
          totalEsperado: formatMinutesToHoursAndMinutes(totalExpectedMin),
          horasExtras: formatMinutesToHoursAndMinutes(totalExtraMin),
          horasFaltantes: formatMinutesToHoursAndMinutes(totalMissingMin),
          saldoPeriodo: formatMinutesToHoursAndMinutes(saldoMin),
          saldoMinutos: saldoMin,
          registros: registrosDia,
        };
      });

      const paged = paginateItems(userSummaries, args.pagina || 1, 15);

      return {
        toolName,
        success: true,
        data: {
          dataInicio,
          dataFim,
          totalColaboradores: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          colaboradores: paged.items,
        },
      };
    }

    // =========================================================================
    // 6. listarColaboradores
    // =========================================================================
    case 'listarColaboradores': {
      const sit = normalizeStr(args.situacao || 'ativo');
      const filtered = allUsers
        .filter((u) => {
          const active = isUserActive(u);
          if (sit === 'todos') return true;
          if (sit === 'ativo') return active;
          return !active;
        })
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'))
        .map((u) => ({
          id: u.id,
          nome: u.name,
          email: u.email,
          role: u.role,
          cargo: u.cargoLabel || u.role,
          status: isUserActive(u) ? 'ATIVO' : String(u.status || 'INATIVO').toUpperCase(),
          startDate: getEffectiveStartDate(u) || null,
          dataDesligamento: u.dataDesligamento || null,
          horarioContratual: u.contractSchedule || null,
          cargaDiaria: u.contractDailyHoursFormatted || null,
          regimeTrabalho: u.regimeTrabalho || 'mensalista',
          diasGradeAutorizados: u.diasGradeAutorizados || null,
          turmasAtribuidas: u.assignedTurmas || u.allowedClassIds || [],
        }));

      const paged = paginateItems(filtered, args.pagina || 1, 30);

      return {
        toolName,
        success: true,
        data: {
          situacao: sit,
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          colaboradores: paged.items,
        },
      };
    }

    // =========================================================================
    // 7. consultarSaidasAntecipadas
    // =========================================================================
    case 'consultarSaidasAntecipadas': {
      const { dataInicio, dataFim } = args;
      const matchedTurma = args.turma
        ? findTurmaFuzzy(availableTurmas, args.turma) || args.turma
        : undefined;
      const tNorm = matchedTurma ? normalizeStr(matchedTurma) : '';

      const studentById = new Map<string, Student>();
      allStudents.forEach((s) => studentById.set(s.id, s));

      const results: Array<Record<string, any>> = [];
      const seenKey = new Set<string>();

      allRecords.forEach((r) => {
        if (!r || !r.date) return;
        if (r.date < dataInicio || r.date > dataFim) return;
        const obsNorm = normalizeStr(r.observation);
        const isEarly =
          r.status === 'saida_antecipada' ||
          Boolean(r.exitTime) ||
          obsNorm.includes('saida antecipada');
        if (!isEarly) return;

        const st = studentById.get(r.studentId);
        const turmaName = st?.turma || r.turma || '';
        if (tNorm && normalizeStr(turmaName) !== tNorm && !normalizeStr(turmaName).includes(tNorm)) {
          return;
        }

        const key = `${r.studentId}_${r.date}`;
        if (seenKey.has(key)) return;
        seenKey.add(key);

        results.push({
          alunoId: r.studentId,
          aluno: st?.name || 'Aluno',
          turma: turmaName,
          data: r.date,
          horario: r.exitTime || '—',
          responsavel: r.observation || 'Não informado',
          confirmada: Boolean(r.checkoutConfirmed),
          origem: 'registro_chamada',
        });
      });

      // Para consulta de data única atual, incluir saídas contratuais antecipadas (<17:00) se ainda não registradas
      if (dataInicio === dataFim && dataInicio === todaySaoPaulo) {
        const dayKey = getDayOfWeekFromDate(dataInicio);
        allStudents.forEach((s) => {
          if (getStudentStatusNormalized(s) !== 'ativo') return;
          if (!isStudentScheduledForDate(s, dataInicio)) return;
          if (tNorm && normalizeStr(s.turma) !== tNorm && !normalizeStr(s.turma).includes(tNorm)) return;
          const key = `${s.id}_${dataInicio}`;
          if (seenKey.has(key)) return;

          const h = (s.horariosSaida?.[dayKey as DayOfWeek] || s.horarioSaida || '').trim();
          if (h && h >= '12:00' && h < '17:00') {
            seenKey.add(key);
            results.push({
              alunoId: s.id,
              aluno: s.name,
              turma: s.turma,
              data: dataInicio,
              horario: h,
              responsavel: s.tipoSaida === 'TRANSPORTE_ESCOLAR' ? `Van (${s.nomeCondutor || 'Transporte'})` : 'Responsável (horário contratual)',
              confirmada: false,
              origem: 'horario_contratual',
            });
          }
        });
      }

      results.sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.horario).localeCompare(String(b.horario)));
      const paged = paginateItems(results, args.pagina || 1, 30);

      return {
        toolName,
        success: true,
        data: {
          dataInicio,
          dataFim,
          turma: matchedTurma || 'TODAS',
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          saidas: paged.items,
        },
      };
    }

    // =========================================================================
    // 8. consultarFinanceiro
    // =========================================================================
    case 'consultarFinanceiro': {
      const monthKey = resolveMonthKey(args.mes, todaySaoPaulo);
      const yearNum = Number(monthKey.slice(0, 4)) || 2026;
      const filtroNorm = normalizeStr(args.filtro || 'resumo');

      const storedProfiles = loadLocalFinancialProfiles();
      const yearProfiles = storedProfiles.filter((p) => Number(p.anoLetivo || 2026) === yearNum);

      const activeYearStudents = allStudents.filter(
        (s) => Number(s.anoLetivo || 2026) === yearNum && getStudentStatusNormalized(s) === 'ativo'
      );

      const effectiveProfiles: StudentFinancialProfile[] =
        yearProfiles.length > 0
          ? yearProfiles
          : activeYearStudents.map((s) => buildDefaultFinancialProfile(s));

      const allExpenses = loadLocalFinancialExpenses().filter((e) =>
        e.competenciaMonthKey
          ? e.competenciaMonthKey === monthKey
          : !e.dataVencimento || e.dataVencimento.startsWith(monthKey)
      );
      const monthExtraDays = loadLocalExtraDays().filter(
        (d) => !d.monthKey || d.monthKey === monthKey
      );

      const metrics = calculateFinancialMetrics(effectiveProfiles, allExpenses, [], monthExtraDays);

      let listaFiltrada: any[] = [];
      if (filtroNorm === 'inadimplentes' || filtroNorm === 'em_atraso' || filtroNorm === 'atrasados') {
        listaFiltrada = effectiveProfiles
          .filter((p) => p.statusPagamento === 'EM_ATRASO' && (!p.studentStatus || p.studentStatus === 'ativo'))
          .map((p) => ({
            alunoId: p.studentId,
            aluno: p.studentName || 'Aluno',
            turma: p.turma || '—',
            valorMensal: p.valorTotalMensal,
            statusPagamento: p.statusPagamento,
            vencimentoDia: p.diaVencimento,
          }));
      } else if (filtroNorm === 'pendentes') {
        listaFiltrada = effectiveProfiles
          .filter((p) => p.statusPagamento === 'PENDENTE' && (!p.studentStatus || p.studentStatus === 'ativo'))
          .map((p) => ({
            alunoId: p.studentId,
            aluno: p.studentName || 'Aluno',
            turma: p.turma || '—',
            valorMensal: p.valorTotalMensal,
            statusPagamento: p.statusPagamento,
            vencimentoDia: p.diaVencimento,
          }));
      } else if (filtroNorm === 'despesas') {
        listaFiltrada = allExpenses.map((e) => ({
          id: e.id,
          descricao: e.descricao,
          categoria: e.categoria,
          valor: e.valor,
          status: e.status,
          vencimento: e.dataVencimento || null,
        }));
      } else if (filtroNorm && filtroNorm !== 'resumo' && filtroNorm !== 'todos') {
        listaFiltrada = effectiveProfiles
          .filter((p) => normalizeStr(p.studentName).includes(filtroNorm) || normalizeStr(p.turma).includes(filtroNorm))
          .map((p) => ({
            alunoId: p.studentId,
            aluno: p.studentName || 'Aluno',
            turma: p.turma || '—',
            valorMensal: p.valorTotalMensal,
            statusPagamento: p.statusPagamento,
          }));
      }

      const pagedLista = paginateItems(listaFiltrada, args.pagina || 1, 25);

      return {
        toolName,
        success: true,
        data: {
          mes: monthKey,
          anoLetivo: yearNum,
          filtro: args.filtro || 'resumo',
          resumo: {
            receitaPrevistaMensal: metrics.receitaPrevistaMensal,
            receitaConfirmada: metrics.receitaConfirmada,
            totalEmAtraso: metrics.totalEmAtraso,
            taxaAdimplenciaPercentual: metrics.taxaAdimplencia,
            totalAlunosPagantes: metrics.totalAlunosPagantes,
            totalEmDia: metrics.totalEmDia,
            totalPendentes: metrics.totalPendentes,
            totalAtrasados: metrics.totalAtrasados,
            totalIsentos: metrics.totalIsentos,
            totalDespesasMes: metrics.totalDespesasMes,
            totalDespesasPagas: metrics.totalDespesasPagas,
            totalDespesasPendentes: metrics.totalDespesasPendentes,
            custoFolhaReal: metrics.custoFolhaReal || 0,
            custoAlimentacaoReal: metrics.custoAlimentacaoReal || 0,
            saldoLiquidoOperacional: metrics.saldoLiquidoOperacional,
          },
          detalhes: pagedLista.items,
          detalhesTotal: pagedLista.total,
          pagina: pagedLista.pagina,
          totalPaginas: pagedLista.totalPaginas,
        },
      };
    }

    // =========================================================================
    // 9. consultarSemanario
    // =========================================================================
    case 'consultarSemanario': {
      const matchedTurma = args.turma
        ? findTurmaFuzzy(availableTurmas, args.turma) || args.turma
        : undefined;
      const tNorm = matchedTurma ? normalizeStr(matchedTurma) : '';

      const plans =
        context.semanarioPlans && context.semanarioPlans.length > 0
          ? context.semanarioPlans
          : loadSemanarioPlans();

      let weekDates: Set<string> | null = null;
      if (args.semana) {
        weekDates = new Set(getMondayToFridayDatesForWeekParam(args.semana, todaySaoPaulo));
      }

      const filtered = plans
        .filter((p) => {
          if (args.data && p.date !== args.data) return false;
          if (weekDates && !weekDates.has(p.date)) return false;
          if (tNorm && normalizeStr(p.turma) !== tNorm && !normalizeStr(p.turma).includes(tNorm)) return false;
          return true;
        })
        .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.timeSlot || '').localeCompare(b.timeSlot || ''))
        .map((p) => ({
          id: p.id,
          data: p.date,
          diaSemana: p.dayOfWeek,
          turma: p.turma,
          horario: p.timeSlot || `${p.horaInicio || ''}-${p.horaFim || ''}`,
          categoria: p.category,
          titulo: p.title,
          temaSemana: p.weekTheme || null,
          objetivos: p.objectives || null,
          desenvolvimento: p.development || null,
          materiais: p.materials || null,
          adi: p.adiResponsible || null,
          monitores: p.monitors || null,
          status: p.status,
        }));

      const paged = paginateItems(filtered, args.pagina || 1, 20);

      return {
        toolName,
        success: true,
        data: {
          data: args.data || null,
          semana: args.semana || null,
          turma: matchedTurma || 'TODAS',
          total: paged.total,
          pagina: paged.pagina,
          totalPaginas: paged.totalPaginas,
          temMais: paged.temMais,
          planos: paged.items,
        },
      };
    }

    // =========================================================================
    // 10. consultarAtribuicoes (com suporte a snapshot histórico)
    // =========================================================================
    case 'consultarAtribuicoes': {
      const targetDate = args.data || undefined;
      if (targetDate) {
        const snapshot = await getQuadroAtribuicoesAtDate(targetDate);
        if (snapshot) {
          const items = snapshotAssignmentsToTurmaAtribuicoes(snapshot);
          return {
            toolName,
            success: true,
            data: {
              dataConsultada: targetDate,
              snapshotHistorico: true,
              snapshotDataVigencia: snapshot.effectiveDate,
              capturadoPor: snapshot.capturedBy,
              totalTurmas: items.length,
              atribuicoes: items.map((a) => ({
                turma: a.turma,
                monitoraTitular: a.monitoraName || 'Não atribuída',
                monitoraAssistente: a.monitoraAssistenteName || null,
                adi: a.adiName || 'Não atribuída',
                horarioTurno: a.horarioTurno || null,
                espacoBase: a.espacoBase || null,
              })),
            },
          };
        }
      }

      const currentList =
        context.quadroAtribuicoes && context.quadroAtribuicoes.length > 0
          ? context.quadroAtribuicoes
          : loadLocalQuadroAtribuicoes();

      return {
        toolName,
        success: true,
        data: {
          dataConsultada: targetDate || todaySaoPaulo,
          snapshotHistorico: false,
          totalTurmas: currentList.length,
          atribuicoes: currentList.map((a) => ({
            turma: a.turma,
            monitoraTitular: a.monitoraName || 'Não atribuída',
            monitoraAssistente: a.monitoraAssistenteName || null,
            adi: a.adiName || 'Não atribuída',
            horarioTurno: a.horarioTurno || null,
            espacoBase: a.espacoBase || null,
          })),
        },
      };
    }

    // =========================================================================
    // 11. consultarCardapio
    // =========================================================================
    case 'consultarCardapio': {
      const targetDates = args.data
        ? [args.data]
        : getMondayToFridayDatesForWeekParam(args.semana, todaySaoPaulo);

      const diasEncontrados: Array<Record<string, any>> = [];

      for (const d of targetDates) {
        const monthKey = d.slice(0, 7);
        // Evita fabricar cardápio vazio em localStorage: verifica se existe no storage ou é 2026-09 oficial
        let hasStoredOrDefault = monthKey === '2026-09';
        if (!hasStoredOrDefault && typeof localStorage !== 'undefined') {
          hasStoredOrDefault = Boolean(localStorage.getItem(`cardapio_mensal_${monthKey}`));
        }
        if (!hasStoredOrDefault) {
          continue;
        }

        const menu = loadMonthlyMenu(monthKey);
        const dayMenu = menu?.days?.[d];
        if (!dayMenu) continue;

        const hasActualContent =
          dayMenu.isHoliday ||
          Boolean(dayMenu.protein?.trim()) ||
          Boolean(dayMenu.garnish?.trim()) ||
          Boolean(dayMenu.specialNotes?.trim()) ||
          (Array.isArray(dayMenu.base) && dayMenu.base.length > 0 && Boolean(dayMenu.salad?.trim()));

        if (!hasActualContent) continue;

        diasEncontrados.push({
          data: d,
          diaSemana: getDayOfWeekFullPTBR(d),
          feriadoOuRecesso: Boolean(dayMenu.isHoliday),
          descricaoFeriado: dayMenu.holidayDescription || null,
          base: dayMenu.base || [],
          proteina: dayMenu.protein || null,
          guarnicao: dayMenu.garnish || null,
          salada: dayMenu.salad || null,
          sobremesa: dayMenu.dessert || null,
          observacoes: dayMenu.specialNotes || null,
        });
      }

      return {
        toolName,
        success: true,
        data: {
          cadastrado: diasEncontrados.length > 0,
          data: args.data || null,
          semana: args.semana || null,
          totalDias: diasEncontrados.length,
          dias: diasEncontrados,
        },
      };
    }

    // =========================================================================
    // 12. consultarEscala
    // =========================================================================
    case 'consultarEscala': {
      const targetDate = args.data;
      const dayOfWeek = getDayOfWeekFromDate(targetDate);
      const weekend = isWeekend(targetDate);
      const holiday = isHolidayOrRecess(targetDate, context.holidays || []);

      let pool = allUsers.filter((u) => {
        const effStart = getEffectiveStartDate(u);
        if (effStart && targetDate < effStart) return false;
        if (u.dataDesligamento && targetDate > u.dataDesligamento) return false;
        return isUserActive(u) || allPontoRecords.some((p) => p.userId === u.id && p.date === targetDate);
      });

      if (args.colaborador) {
        pool = findMatchingUsers(pool, args.colaborador);
      }

      const atribuicoes =
        context.quadroAtribuicoes && context.quadroAtribuicoes.length > 0
          ? context.quadroAtribuicoes
          : loadLocalQuadroAtribuicoes();
      const schedules = context.schedules || [];

      const escalados: Array<Record<string, any>> = [];
      const naoEscalados: Array<Record<string, any>> = [];

      pool.forEach((u) => {
        if (weekend || holiday) {
          naoEscalados.push({
            colaboradorId: u.id,
            nome: u.name,
            cargo: u.cargoLabel || u.role,
            motivo: holiday ? `Feriado/Recesso (${holiday.name})` : 'Fim de semana',
          });
          return;
        }

        const hasExplicitDays = Array.isArray(u.diasGradeAutorizados) && u.diasGradeAutorizados.length > 0;
        const isScheduledByDays = hasExplicitDays
          ? u.diasGradeAutorizados!.includes(dayOfWeek as DayOfWeek)
          : true; // CLT/Mensalista regular de segunda a sexta

        const assignedTurmas = atribuicoes
          .filter(
            (a) =>
              a.monitoraId === u.id ||
              a.monitoraAssistenteId === u.id ||
              a.adiId === u.id ||
              normalizeStr(a.monitoraName) === normalizeStr(u.name) ||
              normalizeStr(a.monitoraAssistenteName) === normalizeStr(u.name) ||
              normalizeStr(a.adiName) === normalizeStr(u.name)
          )
          .map((a) => a.turma);

        const acts = u.assignedActivities || (u.specialtyActivity ? [u.specialtyActivity] : []);
        const blocksToday = acts.length > 0
          ? schedules
              .filter((b) => b.dayOfWeek === dayOfWeek && acts.some((act) => normalizeStr(act) === normalizeStr(b.activityId)))
              .map((b) => `${b.turma} (${b.startTime}-${b.endTime})`)
          : [];

        const entry = {
          colaboradorId: u.id,
          nome: u.name,
          cargo: u.cargoLabel || u.role,
          horarioContratual: u.contractSchedule || '11:40 - 17:40',
          startDate: getEffectiveStartDate(u) || null,
          turmasAtribuidas: assignedTurmas,
          blocosGradeHoje: blocksToday,
          diasAutorizados: u.diasGradeAutorizados || ['segunda', 'terca', 'quarta', 'quinta', 'sexta'],
        };

        if (isScheduledByDays) {
          escalados.push(entry);
        } else {
          naoEscalados.push({
            ...entry,
            motivo: `Fora dos dias autorizados na escala (${(u.diasGradeAutorizados || []).join(', ')})`,
          });
        }
      });

      return {
        toolName,
        success: true,
        data: {
          data: targetDate,
          data_formatada: formatDateBR(targetDate),
          diaSemana: getDayOfWeekFullPTBR(targetDate),
          diaNaoUtil: Boolean(weekend || holiday),
          motivoDiaNaoUtil: holiday ? holiday.name : weekend ? 'Fim de semana' : null,
          totalEscalados: escalados.length,
          escalados,
          naoEscalados,
        },
      };
    }

    // =========================================================================
    // 13. registrarPresencaAluno (Escrita)
    // =========================================================================
    case 'registrarPresencaAluno': {
      const matches = findMatchingStudents(allStudents, args.alunoId, undefined, 'ativo');
      if (matches.length === 0) {
        const allMatches = findMatchingStudents(allStudents, args.alunoId, undefined, 'todos');
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'erro',
          detail: allMatches.length > 0 ? 'Aluno encontrado está inativo/cancelado' : 'Aluno não encontrado',
        });
        return {
          toolName,
          success: false,
          error:
            allMatches.length > 0
              ? `O aluno "${allMatches[0].name}" está com situação "${getStudentStatusNormalized(allMatches[0])}".`
              : `Nenhum aluno ativo encontrado para "${args.alunoId}".`,
          data: { ok: false, motivo: 'aluno_nao_encontrado' },
        };
      }

      if (matches.length > 1) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          detail: `Desambiguação necessária (${matches.length} alunos encontrados)`,
        });
        return {
          toolName,
          success: false,
          needsDisambiguation: true,
          error: 'Mais de um aluno corresponde à busca. Peça ao administrador para especificar.',
          data: {
            ok: false,
            precisa_desambiguacao: true,
            candidatos: matches.map(formatStudentSummary),
          },
        };
      }

      const student = matches[0];
      const targetDate = args.data;
      const docId = `${student.id}_Rotina_${targetDate}`;
      const existing = allRecords.find(
        (r) => r.id === docId || (r.studentId === student.id && r.date === targetDate && (r.activity === 'Rotina' || !r.activity))
      );

      const newMappedStatus: any =
        args.status === 'falta_justificada' ? 'justificado' : args.status;
      const newObs =
        args.status === 'falta_justificada'
          ? (args.observacao ? `[Justificada] ${args.observacao}` : existing?.observation || 'Falta justificada')
          : (args.observacao || existing?.observation);

      const existingCategoryLabel = existing
        ? (isJustificadoStatus((existing as any).rawStatus || existing.status) ? 'falta_justificada' : existing.status)
        : null;

      const valorNovo = {
        status: args.status,
        observacao: newObs || null,
      };

      if (existing && args.confirmado !== true) {
        const valorAnterior = {
          status: existingCategoryLabel,
          observacao: existing.observation || null,
        };
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          colecao: 'attendanceRecords',
          documentoId: existing.id || docId,
          valorAnterior,
          valorNovo,
          detail: `Sobrescrita de chamada para ${student.name} em ${targetDate}`,
        });
        return buildConfirmationResult(toolName, {
          colecao: 'attendanceRecords',
          documentoId: existing.id || docId,
          valorAnterior,
          valorNovo,
          resumoLegivel: `Alterar chamada de ${student.name} (${student.turma}) em ${formatDateBR(targetDate)} de "${existingCategoryLabel}" para "${args.status}"`,
        });
      }

      const { year, weekNumber } = buildWeekInfoFromDate(targetDate);
      const recordPayload: Omit<AttendanceRecord, 'id' | 'createdAt'> = {
        studentId: student.id,
        turma: student.turma,
        activity: 'Rotina',
        tipo: 'ROTINA',
        date: targetDate,
        weekNumber,
        year,
        status: newMappedStatus,
        rawStatus: newMappedStatus,
        ...(newObs ? { observation: newObs } : {}),
        instructorId: context.currentUser?.id || context.currentUser?.uid,
        instructorName: context.currentUser?.name || 'Administração',
        confirmadoNoBloco: true,
        confirmedAt: new Date().toISOString(),
      };

      if (context.onSaveRecord) {
        await context.onSaveRecord(recordPayload);
      } else {
        const fullRec: AttendanceRecord = {
          ...recordPayload,
          id: docId,
          createdAt: new Date().toISOString(),
        };
        const current = loadAttendanceRecords().filter((r) => r.id !== docId);
        saveAttendanceRecords([fullRec, ...current]);
        if (typeof window !== 'undefined') {
          try { await saveRecordToFirestore(fullRec); } catch {}
        }
      }

      const valorAnteriorAudit = existing
        ? { status: existingCategoryLabel, observacao: existing.observation || null }
        : null;

      await recordSofiaAuditLog({
        toolName,
        args,
        currentUser: context.currentUser,
        outcome: 'sucesso',
        colecao: 'attendanceRecords',
        documentoId: existing?.id || docId,
        valorAnterior: valorAnteriorAudit,
        valorNovo,
        detail: `Presença "${args.status}" salva para ${student.name} em ${targetDate}`,
      });

      return {
        toolName,
        success: true,
        data: {
          ok: true,
          alunoId: student.id,
          aluno: student.name,
          turma: student.turma,
          data: targetDate,
          status: args.status,
          observacao: newObs || null,
          valorAnterior: valorAnteriorAudit,
          valorNovo,
        },
      };
    }

    // =========================================================================
    // 14. registrarPontoColaborador (Escrita)
    // =========================================================================
    case 'registrarPontoColaborador': {
      const matchedUsers = findMatchingUsers(allUsers, args.colaboradorId);
      if (matchedUsers.length === 0) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'erro',
          detail: `Colaborador não encontrado: ${args.colaboradorId}`,
        });
        return {
          toolName,
          success: false,
          error: `Nenhum colaborador encontrado para "${args.colaboradorId}". Use listarColaboradores primeiro.`,
          data: { ok: false, motivo: 'colaborador_nao_encontrado' },
        };
      }

      if (matchedUsers.length > 1) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          detail: `Desambiguação necessária (${matchedUsers.length} colaboradores)`,
        });
        return {
          toolName,
          success: false,
          needsDisambiguation: true,
          error: 'Mais de um colaborador encontrado. Especifique antes de registrar o ponto.',
          data: {
            ok: false,
            precisa_desambiguacao: true,
            candidatos: matchedUsers.map((u) => ({
              id: u.id,
              nome: u.name,
              cargo: u.cargoLabel || u.role,
              email: u.email,
            })),
          },
        };
      }

      const targetUser = matchedUsers[0];
      const targetDate = args.data;
      const effStart = getEffectiveStartDate(targetUser);
      if (effStart && targetDate < effStart) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'erro',
          detail: `Data ${targetDate} anterior à startDate ${effStart} de ${targetUser.name}`,
        });
        return {
          toolName,
          success: false,
          error: `A data ${formatDateBR(targetDate)} é anterior à data de início/admissão de ${targetUser.name} (${formatDateBR(effStart)}).`,
          data: { ok: false, motivo: 'anterior_start_date', startDate: effStart },
        };
      }

      const docId = `${targetUser.id}_${targetDate}`;
      const existing = allPontoRecords.find(
        (r) => r.id === docId || (r.userId === targetUser.id && r.date === targetDate)
      );

      const nextEntry1 = args.entrada ?? (existing?.entry1 || existing?.entrada_1 || '');
      const nextExit1 = args.saida ?? (existing?.exit1 || existing?.saida_1 || '');
      const nextEntry2 = args.entrada2 ?? (existing?.entry2 || existing?.entrada_2 || '');
      const nextExit2 = args.saida2 ?? (existing?.exit2 || existing?.saida_2 || '');

      const hasExistingPunches = Boolean(
        existing && (existing.entry1 || existing.exit1 || existing.entry2 || existing.exit2)
      );
      const isOverwritingField =
        Boolean(args.entrada && (existing?.entry1 || existing?.entrada_1) && args.entrada !== (existing?.entry1 || existing?.entrada_1)) ||
        Boolean(args.saida && (existing?.exit1 || existing?.saida_1) && args.saida !== (existing?.exit1 || existing?.saida_1)) ||
        Boolean(args.entrada2 && (existing?.entry2 || existing?.entrada_2) && args.entrada2 !== (existing?.entry2 || existing?.entrada_2)) ||
        Boolean(args.saida2 && (existing?.exit2 || existing?.saida_2) && args.saida2 !== (existing?.exit2 || existing?.saida_2));

      const valorAnterior = existing
        ? {
            entrada: existing.entry1 || existing.entrada_1 || null,
            saida: existing.exit1 || existing.saida_1 || null,
            entrada2: existing.entry2 || existing.entrada_2 || null,
            saida2: existing.exit2 || existing.saida_2 || null,
            justificativa: existing.note || null,
          }
        : null;

      const valorNovo = {
        entrada: nextEntry1 || null,
        saida: nextExit1 || null,
        entrada2: nextEntry2 || null,
        saida2: nextExit2 || null,
        justificativa: args.justificativa || existing?.note || null,
      };

      if (hasExistingPunches && isOverwritingField && args.confirmado !== true) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          colecao: 'pontoRecords',
          documentoId: existing?.id || docId,
          valorAnterior,
          valorNovo,
          detail: `Sobrescrita de ponto para ${targetUser.name} em ${targetDate}`,
        });
        return buildConfirmationResult(toolName, {
          colecao: 'pontoRecords',
          documentoId: existing?.id || docId,
          valorAnterior: valorAnterior!,
          valorNovo,
          resumoLegivel: `Atualizar marcações de ponto de ${targetUser.name} em ${formatDateBR(targetDate)}`,
        });
      }

      const monthKey = targetDate.slice(0, 7);
      const dayNumber = Number(targetDate.slice(8, 10)) || 1;
      const nowIso = new Date().toISOString();
      const updatedRecord: PontoRecord = {
        ...(existing || {
          id: docId,
          userId: targetUser.id,
          userName: targetUser.name,
          date: targetDate,
          monthKey,
          dayNumber,
          status: 'normal',
          createdAt: nowIso,
        }),
        id: existing?.id || docId,
        userId: targetUser.id,
        userName: targetUser.name,
        date: targetDate,
        monthKey,
        dayNumber,
        entry1: nextEntry1,
        exit1: nextExit1,
        entry2: nextEntry2,
        exit2: nextExit2,
        entrada_1: nextEntry1,
        saida_1: nextExit1,
        entrada_2: nextEntry2,
        saida_2: nextExit2,
        status: existing?.status && existing.status !== 'pre_admissao' ? existing.status : 'normal',
        ...(args.justificativa ? { note: args.justificativa } : {}),
        updatedAt: nowIso,
        updatedBy: context.currentUser?.name || 'Administração via Sofia',
      };

      const schedule = targetUser.contractSchedule || '11:40 - 17:40';
      const holidays = context.holidays || [];
      const isDiaDescanso = isWeekend(targetDate) || Boolean(isHolidayOrRecess(targetDate, holidays));
      const calc = calculateDayWorkedMinutes(
        updatedRecord,
        schedule,
        5,
        targetUser.contractDailyMinutes,
        isDiaDescanso,
        holidays,
        targetUser,
        effStart
      );
      const saldoDiaMin = calc.overtimeMinutes - calc.missingMinutes;

      if (context.onSavePontoRecord) {
        await context.onSavePontoRecord(updatedRecord);
      } else {
        const list = loadPontoRecords().filter((r) => r.id !== updatedRecord.id);
        savePontoRecords([...list, updatedRecord]);
        if (typeof window !== 'undefined') {
          try { await savePontoRecordToFirestore(updatedRecord); } catch {}
        }
      }

      await recordSofiaAuditLog({
        toolName,
        args,
        currentUser: context.currentUser,
        outcome: 'sucesso',
        colecao: 'pontoRecords',
        documentoId: updatedRecord.id,
        valorAnterior,
        valorNovo,
        detail: `Ponto registrado para ${targetUser.name} em ${targetDate}`,
      });

      return {
        toolName,
        success: true,
        data: {
          ok: true,
          colaboradorId: targetUser.id,
          colaborador: targetUser.name,
          cargo: targetUser.cargoLabel || targetUser.role,
          data: targetDate,
          entrada: nextEntry1 || null,
          saida: nextExit1 || null,
          entrada2: nextEntry2 || null,
          saida2: nextExit2 || null,
          horasTrabalhadas: formatMinutesToHoursAndMinutes(calc.workedMinutes),
          horasTrabalhadasMinutos: calc.workedMinutes,
          horasEsperadas: formatMinutesToHoursAndMinutes(calc.expectedDailyMinutes),
          saldoDia: formatMinutesToHoursAndMinutes(saldoDiaMin),
          saldoDiaMinutos: saldoDiaMin,
          valorAnterior,
          valorNovo,
        },
      };
    }

    // =========================================================================
    // 15. registrarSaidaAntecipada (Escrita)
    // =========================================================================
    case 'registrarSaidaAntecipada': {
      const matches = findMatchingStudents(allStudents, args.alunoId, undefined, 'ativo');
      if (matches.length === 0) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'erro',
          detail: `Aluno ativo não encontrado: ${args.alunoId}`,
        });
        return {
          toolName,
          success: false,
          error: `Nenhum aluno ativo encontrado para "${args.alunoId}". Use buscarAluno primeiro.`,
          data: { ok: false, motivo: 'aluno_nao_encontrado' },
        };
      }

      if (matches.length > 1) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          detail: `Desambiguação necessária (${matches.length} alunos)`,
        });
        return {
          toolName,
          success: false,
          needsDisambiguation: true,
          error: 'Mais de um aluno corresponde à busca. Especifique qual aluno antes de registrar.',
          data: {
            ok: false,
            precisa_desambiguacao: true,
            candidatos: matches.map(formatStudentSummary),
          },
        };
      }

      const student = matches[0];
      const targetDate = args.data;
      const docId = `${student.id}_Rotina_${targetDate}`;
      const existing = allRecords.find(
        (r) => r.id === docId || (r.studentId === student.id && r.date === targetDate && (r.activity === 'Rotina' || !r.activity))
      );

      const observacaoFinal = `Saída antecipada às ${args.horario} — Responsável: ${args.responsavelAutorizado}`;
      const valorNovo = {
        status: 'saida_antecipada',
        horario: args.horario,
        responsavelAutorizado: args.responsavelAutorizado,
      };

      if (existing && args.confirmado !== true) {
        const valorAnterior = {
          status: existing.status,
          horario: existing.exitTime || null,
          observacao: existing.observation || null,
        };
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'aguardando_confirmacao',
          colecao: 'attendanceRecords',
          documentoId: existing.id || docId,
          valorAnterior,
          valorNovo,
          detail: `Confirmação para atualizar saída antecipada de ${student.name} em ${targetDate}`,
        });
        return buildConfirmationResult(toolName, {
          colecao: 'attendanceRecords',
          documentoId: existing.id || docId,
          valorAnterior,
          valorNovo,
          resumoLegivel: `Registrar saída antecipada de ${student.name} (${student.turma}) em ${formatDateBR(targetDate)} às ${args.horario} (Responsável: ${args.responsavelAutorizado})`,
        });
      }

      const { year, weekNumber } = buildWeekInfoFromDate(targetDate);
      const recordPayload: Omit<AttendanceRecord, 'id' | 'createdAt'> = {
        studentId: student.id,
        turma: student.turma,
        activity: 'Rotina',
        tipo: 'ROTINA',
        date: targetDate,
        weekNumber,
        year,
        status: 'saida_antecipada',
        rawStatus: 'saida_antecipada',
        exitTime: args.horario,
        observation: observacaoFinal,
        checkoutConfirmed: true,
        instructorId: context.currentUser?.id || context.currentUser?.uid,
        instructorName: context.currentUser?.name || 'Administração',
        confirmadoNoBloco: true,
        confirmedAt: new Date().toISOString(),
      };

      if (context.onSaveRecord) {
        await context.onSaveRecord(recordPayload);
      } else {
        const fullRec: AttendanceRecord = {
          ...recordPayload,
          id: docId,
          createdAt: new Date().toISOString(),
        };
        const current = loadAttendanceRecords().filter((r) => r.id !== docId);
        saveAttendanceRecords([fullRec, ...current]);
        if (typeof window !== 'undefined') {
          try { await saveRecordToFirestore(fullRec); } catch {}
        }
      }

      const valorAnteriorAudit = existing
        ? {
            status: existing.status,
            horario: existing.exitTime || null,
            observacao: existing.observation || null,
          }
        : null;

      await recordSofiaAuditLog({
        toolName,
        args,
        currentUser: context.currentUser,
        outcome: 'sucesso',
        colecao: 'attendanceRecords',
        documentoId: existing?.id || docId,
        valorAnterior: valorAnteriorAudit,
        valorNovo,
        detail: `Saída antecipada registrada para ${student.name} às ${args.horario}`,
      });

      return {
        toolName,
        success: true,
        data: {
          ok: true,
          alunoId: student.id,
          aluno: student.name,
          turma: student.turma,
          data: targetDate,
          horario: args.horario,
          responsavelAutorizado: args.responsavelAutorizado,
          valorAnterior: valorAnteriorAudit,
          valorNovo,
        },
      };
    }

    // =========================================================================
    // 16. navegarParaTela (Escrita / Navegação UI sem reload)
    // =========================================================================
    case 'navegarParaTela': {
      const targetTab = resolveTargetScreenTab(args.tela);
      if (!targetTab) {
        await recordSofiaAuditLog({
          toolName,
          args,
          currentUser: context.currentUser,
          outcome: 'erro',
          detail: `Tela não reconhecida: ${args.tela}`,
        });
        return {
          toolName,
          success: false,
          error: `Tela "${args.tela}" não encontrada no sistema.`,
          data: { ok: false, motivo: 'tela_nao_encontrada' },
        };
      }

      const rawFiltros = (args.filtros || {}) as SofiaScreenFilterPayload['filtros'];
      const resolvedTurma = rawFiltros.turma
        ? findTurmaFuzzy(availableTurmas, rawFiltros.turma) || rawFiltros.turma
        : undefined;
      const cleanFiltros: SofiaScreenFilterPayload['filtros'] = {
        ...(rawFiltros.nome ? { nome: rawFiltros.nome } : {}),
        ...(resolvedTurma ? { turma: resolvedTurma } : {}),
        ...(rawFiltros.situacao ? { situacao: rawFiltros.situacao } : {}),
        ...(rawFiltros.data ? { data: rawFiltros.data } : {}),
      };

      if (context.onSelectDate && cleanFiltros.data) {
        context.onSelectDate(cleanFiltros.data);
      }
      if (context.onSelectTurma && resolvedTurma) {
        context.onSelectTurma(resolvedTurma);
      }
      if (context.onNavigateTab) {
        context.onNavigateTab(targetTab);
      }

      const filterPayload: SofiaScreenFilterPayload = {
        tab: targetTab,
        filtros: cleanFiltros,
        createdAt: Date.now(),
      };

      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem(SOFIA_PENDING_FILTER_STORAGE_KEY, JSON.stringify(filterPayload));
        } catch {}
        if (typeof CustomEvent !== 'undefined') {
          window.dispatchEvent(new CustomEvent(SOFIA_SCREEN_FILTER_EVENT, { detail: filterPayload }));
        }
      }

      await recordSofiaAuditLog({
        toolName,
        args: { tela: targetTab, filtros: cleanFiltros },
        currentUser: context.currentUser,
        outcome: 'sucesso',
        colecao: 'ui_navigation',
        documentoId: targetTab,
        valorNovo: { tab: targetTab, filtros: cleanFiltros },
        detail: `Navegação automática para "${targetTab}"`,
      });

      return {
        toolName,
        success: true,
        data: {
          ok: true,
          tab: targetTab,
          filtrosAplicados: cleanFiltros,
        },
      };
    }

    default: {
      return {
        toolName,
        success: false,
        error: `Ferramenta "${String(toolName)}" não implementada.`,
        data: { ok: false },
      };
    }
  }
}

export function isReadOnlySofiaTool(toolName: SofiaAgentToolName): boolean {
  return READ_ONLY_SOFIA_TOOLS.has(toolName);
}

export function parseTimeToMinutesSafe(timeStr?: string): number | null {
  return parseTimeToMinutes(timeStr);
}
