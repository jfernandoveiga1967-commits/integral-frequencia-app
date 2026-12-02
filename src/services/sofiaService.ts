/**
 * sofiaService.ts
 * Orquestrador da Assistente Sofia (Colégio Crescer).
 * Constrói contexto fixo enxuto (America/Sao_Paulo), executa Function Calling real em modo AUTO
 * com até 6 chamadas encadeadas, functionResponse estruturado e trava anti-repetição.
 */

import {
  Student,
  AttendanceRecord,
  PontoRecord,
  UserProfile,
  ScheduleBlock,
  HolidayItem,
  AppStateSummary,
  AVAILABLE_APP_TABS,
  SofiaChatMessage,
  SofiaToolCall,
  SofiaToolResult,
  SofiaToolExecutionStep,
  SofiaAgentToolName,
  SofiaAdminAiAlert,
  SofiaPontoBatidaResumo,
  SofiaPontoSemBatidaResumo,
  SofiaChamadaTurmaResumo,
  SofiaAusenteHojeResumo,
  SofiaSaidaAntecipadaHojeResumo,
} from '../types';
import {
  formatDateBR,
  getDayOfWeekFromDate,
  isHolidayOrRecess,
  isWeekend,
  toISODateString,
} from '../utils/dateUtils';
import {
  getUnifiedSofiaAttendanceMetrics,
  getTodayISOSaoPaulo,
  getNowTimeSaoPaulo,
} from '../utils/frequenciaUtils';
import {
  calculateDayWorkedMinutes,
  formatMinutesToHoursAndMinutes,
  getDayPontoStatus,
  getEffectiveStartDate,
  isContinuousShift,
} from '../utils/pontoUtils';
import { isAdmin, isUserActive } from '../utils/authUtils';
import {
  formatExtendedDatePTBR,
  getDayOfWeekFullPTBR,
  SOFIA_CORE_TRAINING_PROMPT,
  SOFIA_DEFAULT_MODEL,
  SOFIA_ADMIN_ONLY_MESSAGE,
} from '../utils/sofiaPromptBuilder';
import {
  executeSofiaTool,
  SofiaToolExecutionContext,
  normalizeStr,
} from './sofiaTools';
import {
  READ_ONLY_SOFIA_TOOLS,
  WRITE_SOFIA_TOOLS,
  isValidSofiaToolName,
} from './sofiaToolValidation';
import {
  SOFIA_ADMIN_ALERT_EVENT,
  getStoredSofiaAdminAlert,
  saveSofiaAdminAlert,
  clearStoredSofiaAdminAlert,
  persistSofiaAdminAlertToDbAndNotify,
  resolvePersistentSofiaAdminAlert,
} from './sofiaSecurityService';
import { establishServerSession, getSofiaAuthHeaders } from './authSessionService';

export {
  SOFIA_ADMIN_ALERT_EVENT,
  getStoredSofiaAdminAlert,
  saveSofiaAdminAlert,
  clearStoredSofiaAdminAlert,
  READ_ONLY_SOFIA_TOOLS,
  WRITE_SOFIA_TOOLS,
};

export const SOFIA_SYSTEM_INSTRUCTION = SOFIA_CORE_TRAINING_PROMPT;

const MAX_TOOL_STEPS = 6;
const MAX_SUMMARY_CHARS = 5000;

/**
 * Extrai data e contexto temporal de consultas em linguagem natural
 */
export function extractDateFromTemporalQuery(
  rawQuery: string,
  baseDateStr?: string
): { targetDate: string; isHistorical: boolean; label: string } {
  const q = rawQuery.toLowerCase();
  const ref = baseDateStr ? new Date(baseDateStr + 'T12:00:00') : new Date();

  if (q.includes('anteontem')) {
    const d = new Date(ref);
    d.setDate(d.getDate() - 2);
    return { targetDate: toISODateString(d), isHistorical: true, label: 'anteontem' };
  }

  if (q.includes('ontem')) {
    const d = new Date(ref);
    d.setDate(d.getDate() - 1);
    return { targetDate: toISODateString(d), isHistorical: true, label: 'ontem' };
  }

  if (q.includes('amanha') || q.includes('amanhã')) {
    const d = new Date(ref);
    d.setDate(d.getDate() + 1);
    return { targetDate: toISODateString(d), isHistorical: false, label: 'amanhã' };
  }

  const isoMatch = rawQuery.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    return { targetDate: isoMatch[0], isHistorical: true, label: isoMatch[0] };
  }

  const brMatch = rawQuery.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
  if (brMatch) {
    const d = brMatch[1].padStart(2, '0');
    const m = brMatch[2].padStart(2, '0');
    const y = brMatch[3] || String(ref.getFullYear());
    return { targetDate: `${y}-${m}-${d}`, isHistorical: true, label: `${d}/${m}/${y}` };
  }

  return { targetDate: getTodayISOSaoPaulo(ref), isHistorical: false, label: 'hoje' };
}

/**
 * Constrói o Contexto Fixo Enxuto do dia (America/Sao_Paulo), calculado 100% em código:
 * - Livro Ponto hoje (respeitando startDate): comBatidaHoje & semBatidaHoje
 * - Chamada por turma + nomes dos ausentes
 * - Saídas antecipadas do dia
 * - Catálogo de turmas e módulos
 * - Trava automática de truncamento caso exceda o limite seguro de tokens
 */
export function buildLiveAppStateSummary(params: {
  students: Student[];
  records: AttendanceRecord[];
  pontoRecords?: PontoRecord[];
  users?: UserProfile[];
  holidays?: HolidayItem[];
  currentUser?: UserProfile | null;
  selectedDate: string;
  activeTab?: string;
  selectedTurma?: string;
  activeTurmas?: string[];
  schedules?: ScheduleBlock[];
}): AppStateSummary {
  const now = new Date();
  const dateStr = getTodayISOSaoPaulo(now);
  const currentTime = getNowTimeSaoPaulo(now);
  const dayOfWeek = getDayOfWeekFromDate(dateStr);
  const dayOfWeekFull = getDayOfWeekFullPTBR(dateStr);
  const formattedDate = formatDateBR(dateStr);
  const formattedDateExtended = `${dayOfWeekFull}, ${formatExtendedDatePTBR(dateStr)}`;

  const turmasList =
    params.activeTurmas && params.activeTurmas.length > 0
      ? params.activeTurmas
      : Array.from(new Set((params.students || []).map((s) => s.turma).filter(Boolean)));

  // 1. Chamada consolidada hoje (Fonte Única de Verdade)
  const metrics = getUnifiedSofiaAttendanceMetrics({
    dateStr,
    students: params.students || [],
    records: params.records || [],
    activeTurmas: turmasList,
  });

  let chamadaHojePorTurma: SofiaChamadaTurmaResumo[] = turmasList
    .map((turmaName) => {
      const tNorm = normalizeStr(turmaName);
      const details = metrics.consolidated.studentDetails.filter(
        (d) => normalizeStr(d.student.turma) === tNorm
      );
      const presentes = details.filter((d) => d.category === 'PRESENTE').length;
      const ausentes = details.filter((d) => d.category === 'FALTA').length;
      const justificados = details.filter((d) => d.category === 'JUSTIFICADO').length;
      const pendentes = details.filter((d) => d.category === 'PENDENTE').length;
      const ativos = details.length;
      return { turma: turmaName, ativos, presentes, ausentes, justificados, pendentes };
    })
    .filter((item) => item.ativos > 0);

  let ausentesHoje: SofiaAusenteHojeResumo[] = metrics.consolidated.studentDetails
    .filter((d) => d.category === 'FALTA' || d.category === 'JUSTIFICADO')
    .map((d) => ({
      nome: d.student.name,
      turma: d.student.turma,
      justificado: d.category === 'JUSTIFICADO',
      ...(d.record?.observation ? { observacao: d.record.observation } : {}),
    }));

  // 2. Saídas antecipadas do dia
  const studentById = new Map<string, Student>();
  (params.students || []).forEach((s) => studentById.set(s.id, s));

  let saidasAntecipadasHoje: SofiaSaidaAntecipadaHojeResumo[] = [];
  const seenSaida = new Set<string>();
  (params.records || []).forEach((r) => {
    if (!r || r.date !== dateStr) return;
    const obsNorm = normalizeStr(r.observation);
    if (r.status === 'saida_antecipada' || Boolean(r.exitTime) || obsNorm.includes('saida antecipada')) {
      const st = studentById.get(r.studentId);
      const key = `${r.studentId}_${dateStr}`;
      if (seenSaida.has(key)) return;
      seenSaida.add(key);
      saidasAntecipadasHoje.push({
        aluno: st?.name || 'Aluno',
        turma: st?.turma || r.turma || '—',
        horario: r.exitTime || '—',
        responsavel: r.observation || 'Não informado',
      });
    }
  });

  // 3. Livro Ponto hoje (respeitando startDate)
  const usersList = (params.users || []).filter((u) => {
    if (!u || !isUserActive(u)) return false;
    const effStart = getEffectiveStartDate(u);
    if (effStart && dateStr < effStart) return false;
    return true;
  });

  const holidays = params.holidays || [];
  const weekend = isWeekend(dateStr);
  const holiday = isHolidayOrRecess(dateStr, holidays);
  const isDiaDescanso = weekend || Boolean(holiday);
  const dayRecords = (params.pontoRecords || []).filter((r) => r.date === dateStr);

  const comBatidaHoje: SofiaPontoBatidaResumo[] = [];
  let semBatidaHoje: SofiaPontoSemBatidaResumo[] = [];

  usersList
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'))
    .forEach((u) => {
      const effStart = getEffectiveStartDate(u);
      const rec = dayRecords.find((r) => r.userId === u.id || normalizeStr(r.userName) === normalizeStr(u.name));
      const e1 = (rec?.entry1 || rec?.entrada_1 || '').trim();
      const s1 = (rec?.exit1 || rec?.saida_1 || '').trim();
      const e2 = (rec?.entry2 || rec?.entrada_2 || '').trim();
      const s2 = (rec?.exit2 || rec?.saida_2 || '').trim();
      const hasPunch = Boolean(e1 || s1 || e2 || s2);

      const continuous = isContinuousShift(u, u.contractSchedule);
      const statusInfo = getDayPontoStatus({
        record: rec,
        isContinuous: continuous,
        dateStr,
        isWeekend: weekend,
        holidayName: holiday?.name,
        referenceDateStr: dateStr,
        isDiaDescanso,
        startDate: effStart,
      });

      if (hasPunch) {
        const worked = calculateDayWorkedMinutes(
          rec,
          u.contractSchedule || '11:40 - 17:40',
          5,
          u.contractDailyMinutes,
          isDiaDescanso,
          holidays,
          u,
          effStart
        );
        const saldoMin = worked.overtimeMinutes - worked.missingMinutes;
        comBatidaHoje.push({
          nome: u.name,
          cargo: u.cargoLabel || u.role,
          entrada: e1 || null,
          saida: (continuous ? s1 || s2 : s2) || null,
          saldo: worked.workedMinutes > 0 ? formatMinutesToHoursAndMinutes(saldoMin) : 'em aberto',
        });
      } else {
        semBatidaHoje.push({
          nome: u.name,
          cargo: u.cargoLabel || u.role,
          horarioContratual: u.contractSchedule || '11:40 - 17:40',
          status: statusInfo.label,
        });
      }
    });

  // 4. Catálogos de Turmas e Módulos
  const catalogoTurmas = turmasList.map((nome) => ({
    id: nome
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, ''),
    nome,
  }));

  const catalogoModulos = AVAILABLE_APP_TABS.map((t) => ({
    id: t.id,
    nome: t.label,
  }));

  // 5. Trava anti-estouro de tokens: se o bloco operacional ultrapassar MAX_SUMMARY_CHARS, trunca por turma/lista com aviso explícito
  let resumoTruncado = false;
  let resumoTruncadoMotivo: string | undefined;

  const estimatePayloadSize = () =>
    JSON.stringify({
      comBatidaHoje,
      semBatidaHoje,
      chamadaHojePorTurma,
      ausentesHoje,
      saidasAntecipadasHoje,
    }).length;

  if (estimatePayloadSize() > MAX_SUMMARY_CHARS) {
    resumoTruncado = true;
    const removedParts: string[] = [];

    if (ausentesHoje.length > 25) {
      ausentesHoje = ausentesHoje.slice(0, 25);
      removedParts.push('ausentesHoje limitado a 25 nomes');
    }
    if (semBatidaHoje.length > 20) {
      semBatidaHoje = semBatidaHoje.slice(0, 20);
      removedParts.push('semBatidaHoje limitado a 20 colaboradores');
    }
    if (saidasAntecipadasHoje.length > 15) {
      saidasAntecipadasHoje = saidasAntecipadasHoje.slice(0, 15);
      removedParts.push('saidasAntecipadasHoje limitado a 15 registros');
    }
    if (estimatePayloadSize() > MAX_SUMMARY_CHARS && chamadaHojePorTurma.length > 8) {
      chamadaHojePorTurma = chamadaHojePorTurma.slice(0, 8);
      removedParts.push('chamadaHojePorTurma truncada em 8 turmas');
    }

    resumoTruncadoMotivo =
      removedParts.length > 0
        ? `Resumo diário truncado por limite de contexto (${removedParts.join('; ')}). Chame as ferramentas de leitura para ver todos os itens.`
        : 'Resumo diário truncado por limite de contexto. Use consultarChamada ou consultarPontoColaborador para detalhamento completo.';
  }

  const assignedTurmas = [
    ...(Array.isArray(params.currentUser?.allowedClassIds) ? params.currentUser!.allowedClassIds : []),
    ...(Array.isArray(params.currentUser?.assignedTurmas) ? params.currentUser!.assignedTurmas : []),
  ].filter(Boolean);

  return {
    currentTime,
    currentDate: dateStr,
    dayOfWeek,
    dayOfWeekFull,
    formattedDate,
    formattedDateExtended,
    atualizadoEm: metrics.atualizado_em,
    activeTab: params.activeTab,
    selectedTurma: params.selectedTurma,
    totalMatriculados: metrics.total_matriculados,
    totalAlunosAtivos: metrics.esperados,
    totalPresentesHoje: metrics.presentes,
    totalFaltasHoje: metrics.faltas,
    totalJustificadosHoje: metrics.justificados,
    totalAlunosEsperadosHoje: metrics.esperados,
    totalAlunosPendentesHoje: metrics.alunos_pendentes_qtd,
    totalChamadasPendentesBlocoAtual: metrics.turmas_com_chamada_pendente.quantidade,
    turmasComChamadaPendenteHoje: metrics.turmas_com_chamada_pendente.turmas,
    livroPontoHoje: {
      totalColaboradoresAtivos: usersList.length,
      comBatidaHoje,
      semBatidaHoje,
    },
    chamadaHojePorTurma,
    ausentesHoje,
    saidasAntecipadasHoje,
    catalogoTurmas,
    catalogoModulos,
    ...(resumoTruncado ? { resumoTruncado: true, resumoTruncadoMotivo } : {}),
    currentUser: {
      id: params.currentUser?.id,
      name: params.currentUser?.name || 'Administrador',
      email: params.currentUser?.email || '',
      role: params.currentUser?.role || 'coordenador',
      cargoLabel: params.currentUser?.cargoLabel || 'Administrador(a)',
      isAdmin: isAdmin(params.currentUser),
      allowedTabs: params.currentUser?.allowedTabs,
      assignedTurmas,
    },
  };
}

function sanitizeHistoryForTransport(history: SofiaChatMessage[]): any[] {
  return (history || [])
    .filter((h) => h && h.id !== 'welcome')
    .slice(-20)
    .map((h) => ({
      id: h.id,
      sender: h.sender,
      text: h.text,
      timestamp: h.timestamp,
      toolTurns: h.toolTurns,
    }));
}

function normalizeForRepetition(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isReadOnlySofiaTool(toolName: SofiaAgentToolName): boolean {
  return READ_ONLY_SOFIA_TOOLS.has(toolName);
}

function formatToolResultForModel(
  toolResult: SofiaToolResult,
  isWriteTool = false
): Record<string, any> {
  if (toolResult.success) {
    const payload =
      toolResult.data && typeof toolResult.data === 'object' && !Array.isArray(toolResult.data)
        ? toolResult.data
        : { resultado: toolResult.data };
    return {
      ok: true,
      ...payload,
      ...(toolResult.needsDisambiguation ? { precisa_desambiguacao: true } : {}),
    };
  }

  const isPermissionDenied = toolResult.data?.motivo === 'sem_permissao';

  return {
    ok: false,
    erro: toolResult.error || 'Não foi possível concluir esta consulta ou ação.',
    ...(isWriteTool && !isPermissionDenied
      ? {
          acao_nao_repetida_automaticamente: true,
          instrucao:
            'Explique exatamente o motivo ou liste os candidatos retornados caso haja ambiguidade, sem inventar dados.',
        }
      : {}),
    ...(toolResult.data && typeof toolResult.data === 'object' ? toolResult.data : {}),
  };
}

function buildFallbackAdminAlert(
  status: number,
  model?: string,
  lastError?: string
): SofiaAdminAiAlert | null {
  const nowISO = new Date().toISOString();
  const activeModel = model || SOFIA_DEFAULT_MODEL;
  if (status === 402) {
    return {
      active: true,
      code: 402,
      kind: 'billing_depleted',
      message: 'Créditos da IA esgotados — recarregue em ai.studio/projects',
      actionUrl: 'https://ai.studio/projects',
      detectedAt: nowISO,
      model: activeModel,
      lastError,
    };
  }
  if (status === 429) {
    return {
      active: true,
      code: 429,
      kind: 'rate_limited',
      message: 'Limite temporário atingido — aguarde alguns instantes antes de enviar nova mensagem',
      actionUrl: 'https://ai.studio/projects',
      detectedAt: nowISO,
      model: activeModel,
      lastError,
    };
  }
  if (status === 404) {
    return {
      active: true,
      code: 404,
      kind: 'model_not_found',
      message: `Modelo de IA (${activeModel}) indisponível no projeto — verifique em ai.studio/projects`,
      actionUrl: 'https://ai.studio/projects',
      detectedAt: nowISO,
      model: activeModel,
      lastError,
    };
  }
  if (status === 503) {
    return {
      active: true,
      code: 503,
      kind: 'service_error',
      message: `Serviço de IA (${activeModel}) temporariamente indisponível — tente novamente em instantes`,
      actionUrl: 'https://ai.studio/projects',
      detectedAt: nowISO,
      model: activeModel,
      lastError,
    };
  }
  return null;
}

async function postSofiaChatWithRetry(
  body: Record<string, any>,
  apiBaseUrl = '',
  users?: UserProfile[],
  extraHeaders?: Record<string, string>,
  currentUser?: UserProfile | null
): Promise<any> {
  let lastError: any = null;
  let sessionRefreshed = false;
  const endpoint = `${apiBaseUrl}/api/sofia/chat`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...getSofiaAuthHeaders(),
          ...(extraHeaders || {}),
        },
        body: JSON.stringify(body),
      });

      const parsed = await res.json().catch(() => null);
      if (res.ok && parsed?.success) {
        void resolvePersistentSofiaAdminAlert();
        return parsed;
      }

      if (res.status === 401 || res.status === 403) {
        if (
          !sessionRefreshed &&
          currentUser &&
          isAdmin(currentUser) &&
          currentUser.email &&
          currentUser.pin
        ) {
          sessionRefreshed = true;
          const reauth = await establishServerSession(currentUser.email, currentUser.pin, apiBaseUrl);
          if (reauth.ok && reauth.isAdmin) {
            continue;
          }
        }
        const authErr = new Error(
          res.status === 403 ? (parsed?.error || SOFIA_ADMIN_ONLY_MESSAGE) : 'Sessão administrativa expirada.'
        );
        (authErr as any).status = res.status;
        throw authErr;
      }

      const errMsg = parsed?.error || `HTTP ${res.status}`;
      const error = new Error(errMsg);
      (error as any).status = res.status;
      (error as any).model = parsed?.model || SOFIA_DEFAULT_MODEL;
      (error as any).fallbackAttempted = Boolean(parsed?.fallbackAttempted);
      (error as any).quotaDepleted = Boolean(parsed?.quotaDepleted) || res.status === 402;
      (error as any).rateLimited = Boolean(parsed?.rateLimited) || res.status === 429;
      (error as any).modelNotFound = Boolean(parsed?.modelNotFound) || res.status === 404;

      const adminAlert: SofiaAdminAiAlert | null =
        parsed?.adminAlert || buildFallbackAdminAlert(res.status, parsed?.model, errMsg);
      if (adminAlert) {
        (error as any).adminAlert = adminAlert;
        void persistSofiaAdminAlertToDbAndNotify(adminAlert, users);
      }
      lastError = error;

      if (res.status === 400 || res.status === 402 || res.status === 429 || res.status === 404) {
        throw error;
      }

      if (res.status >= 500 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      throw error;
    } catch (err: any) {
      lastError = err;
      const isNonRetryableStatus =
        err?.status === 400 ||
        err?.status === 401 ||
        err?.status === 403 ||
        err?.status === 402 ||
        err?.status === 429 ||
        err?.status === 404 ||
        err?.quotaDepleted ||
        err?.rateLimited ||
        err?.modelNotFound;

      if (attempt === 0 && !isNonRetryableStatus) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('Falha de comunicação com o servidor da Sofia');
}

async function executeToolWithPolicy(
  call: SofiaToolCall,
  context: SofiaToolExecutionContext
): Promise<SofiaToolResult> {
  if (!isValidSofiaToolName(call.name)) {
    return {
      toolName: call.name,
      success: false,
      error: `Ferramenta "${String(call.name)}" não autorizada.`,
    };
  }

  const canRetry = isReadOnlySofiaTool(call.name);
  const maxAttempts = canRetry ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await executeSofiaTool(call.name, call.args || {}, context);
    } catch (err: any) {
      console.error(
        `[Sofia Tool] Falha ao executar ${canRetry ? 'leitura' : 'escrita'} "${call.name}" (tentativa ${attempt + 1}/${maxAttempts}):`,
        err
      );
      if (attempt + 1 >= maxAttempts) {
        return {
          toolName: call.name,
          success: false,
          error:
            err?.message ||
            (canRetry
              ? 'Erro ao consultar os dados desta ferramenta.'
              : 'Não foi possível concluir o registro agora.'),
        };
      }
    }
  }

  return {
    toolName: call.name,
    success: false,
    error: 'Não foi possível executar esta ação agora.',
  };
}

/**
 * Ciclo completo: Modelo (AUTO) -> Executa Ferramenta(s) -> Devolve functionResponse ao Modelo -> Resposta final.
 */
export async function sendSofiaMessage(params: {
  message: string;
  history: SofiaChatMessage[];
  context: SofiaToolExecutionContext;
  onToolExecuting?: (toolName: string) => void;
  apiBaseUrl?: string;
  authHeaders?: Record<string, string>;
}): Promise<{
  text: string;
  model?: string;
  fallbackUsed?: boolean;
  toolCall?: SofiaToolCall;
  toolResult?: SofiaToolResult;
  toolResults?: SofiaToolResult[];
  toolTurns?: SofiaToolExecutionStep[];
  error?: string;
  errorCode?: number;
}> {
  const { message, history, context, onToolExecuting, apiBaseUrl = '', authHeaders } = params;

  if (!context.currentUser || !isAdmin(context.currentUser)) {
    return {
      text: SOFIA_ADMIN_ONLY_MESSAGE,
      error: SOFIA_ADMIN_ONLY_MESSAGE,
      errorCode: 403,
    };
  }

  const appState =
    context.appState ||
    buildLiveAppStateSummary({
      students: context.students,
      records: context.records,
      pontoRecords: context.pontoRecords,
      users: context.users,
      holidays: context.holidays,
      currentUser: context.currentUser,
      selectedDate: context.selectedDate,
      activeTab: context.activeTab,
      selectedTurma: context.selectedTurma,
      activeTurmas: context.activeTurmas,
      schedules: context.schedules,
    });

  const serializedHistory = sanitizeHistoryForTransport(history);
  const pendingToolTurns: SofiaToolExecutionStep[] = [];
  const executedToolResults: SofiaToolResult[] = [];
  const scopedContext: SofiaToolExecutionContext = { ...context };
  let firstToolCall: SofiaToolCall | undefined;
  let lastModelUsed: string = SOFIA_DEFAULT_MODEL;
  let anyFallbackUsed = false;

  try {
    let modelText = '';

    for (let step = 0; step < MAX_TOOL_STEPS; step++) {
      const data = await postSofiaChatWithRetry(
        {
          message,
          history: serializedHistory,
          pendingToolTurns,
          appState,
        },
        apiBaseUrl,
        scopedContext.users,
        authHeaders,
        scopedContext.currentUser
      );

      if (data?.model) lastModelUsed = String(data.model);
      if (data?.fallbackUsed) anyFallbackUsed = true;

      if (data.hasFunctionCall && Array.isArray(data.toolCalls) && data.toolCalls.length > 0) {
        const stepCalls: SofiaToolCall[] = [];
        const stepResults: SofiaToolExecutionStep['results'] = [];

        for (const rawCall of data.toolCalls) {
          const call: SofiaToolCall = {
            id: rawCall.id,
            name: rawCall.name,
            args: rawCall.args || {},
          };
          if (!firstToolCall) firstToolCall = call;
          stepCalls.push(call);

          if (onToolExecuting) {
            onToolExecuting(call.name);
          }

          const toolResult = await executeToolWithPolicy(call, scopedContext);
          executedToolResults.push(toolResult);

          stepResults.push({
            id: call.id,
            name: call.name,
            response: formatToolResultForModel(toolResult, !isReadOnlySofiaTool(call.name)),
          });
        }

        pendingToolTurns.push({
          rawModelContent: data.rawModelContent,
          calls: stepCalls,
          results: stepResults,
        });

        continue;
      }

      modelText = String(data.text || '').trim();
      break;
    }

    if (!modelText && pendingToolTurns.length > 0) {
      const wrapUpData = await postSofiaChatWithRetry(
        {
          message,
          history: serializedHistory,
          pendingToolTurns,
          appState,
          forceFinalAnswer: true,
        },
        apiBaseUrl,
        scopedContext.users,
        authHeaders,
        scopedContext.currentUser
      );
      if (wrapUpData?.model) lastModelUsed = String(wrapUpData.model);
      if (wrapUpData?.fallbackUsed) anyFallbackUsed = true;
      modelText = String(wrapUpData.text || '').trim();
    }

    const prevSofiaMsg = [...(history || [])]
      .reverse()
      .find((h) => h && h.sender === 'sofia' && h.id !== 'welcome' && h.text?.trim());

    if (
      prevSofiaMsg &&
      modelText &&
      normalizeForRepetition(modelText) === normalizeForRepetition(prevSofiaMsg.text)
    ) {
      try {
        const retryAntiRepetition = await postSofiaChatWithRetry(
          {
            message,
            history: serializedHistory,
            pendingToolTurns,
            appState,
            forceFinalAnswer: true,
            antiRepetitionNote: `Sua resposta anterior no chat foi: "${prevSofiaMsg.text}". Agora o administrador enviou um novo pedido ("${message}"). Responda apenas ao último pedido utilizando os dados reais obtidos.`,
          },
          apiBaseUrl,
          scopedContext.users,
          authHeaders,
          scopedContext.currentUser
        );
        if (retryAntiRepetition?.model) lastModelUsed = String(retryAntiRepetition.model);
        if (retryAntiRepetition?.fallbackUsed) anyFallbackUsed = true;
        if (retryAntiRepetition?.text?.trim()) {
          modelText = String(retryAntiRepetition.text).trim();
        }
      } catch (antiRepErr) {
        console.error('[Sofia Service] Falha no retry anti-repetição:', antiRepErr);
      }
    }

    if (!modelText) {
      modelText = 'Conferi os dados disponíveis, mas preciso que você reformule o pedido para responder com precisão.';
    }

    const lastResult =
      executedToolResults.length > 0 ? executedToolResults[executedToolResults.length - 1] : undefined;

    return {
      text: modelText,
      model: lastModelUsed,
      fallbackUsed: anyFallbackUsed,
      toolCall: firstToolCall,
      toolResult: lastResult,
      toolResults: executedToolResults,
      toolTurns: pendingToolTurns,
    };
  } catch (err: any) {
    console.error('[Sofia Service] Erro ao processar conversa com a Sofia:', err);
    if (err?.status === 401 || err?.status === 403) {
      return {
        text:
          err?.status === 403
            ? err?.message || SOFIA_ADMIN_ONLY_MESSAGE
            : 'Sua sessão administrativa expirou. Entre novamente para utilizar a Sofia.',
        model: err?.model || lastModelUsed,
        toolCall: firstToolCall,
        toolResult: executedToolResults[executedToolResults.length - 1],
        toolResults: executedToolResults,
        toolTurns: pendingToolTurns,
        error: err?.status === 403 ? SOFIA_ADMIN_ONLY_MESSAGE : 'sessao_nao_autorizada',
        errorCode: err?.status,
      };
    }

    if (err?.status === 429) {
      return {
        text: err?.message || 'Limite de requisições atingido temporariamente. Aguarde alguns instantes e tente novamente.',
        model: err?.model || lastModelUsed,
        toolCall: firstToolCall,
        toolResult: executedToolResults[executedToolResults.length - 1],
        toolResults: executedToolResults,
        toolTurns: pendingToolTurns,
        error: err?.message || 'Limite de requisições atingido',
        errorCode: 429,
      };
    }

    const isAdminNotifiedError =
      err?.status === 402 ||
      err?.status === 404 ||
      err?.status === 503 ||
      Boolean(err?.quotaDepleted) ||
      Boolean(err?.modelNotFound);

    return {
      text: isAdminNotifiedError
        ? 'O serviço de inteligência artificial está temporariamente indisponível. Verifique o status na barra superior do chat.'
        : 'Não foi possível concluir a solicitação agora. Tente novamente em instantes.',
      model: err?.model || lastModelUsed,
      fallbackUsed: Boolean(err?.fallbackAttempted) || anyFallbackUsed,
      toolCall: firstToolCall,
      toolResult: executedToolResults[executedToolResults.length - 1],
      toolResults: executedToolResults,
      toolTurns: pendingToolTurns,
      error: err?.message || 'Erro de comunicação',
      errorCode: typeof err?.status === 'number' ? err.status : undefined,
    };
  }
}
