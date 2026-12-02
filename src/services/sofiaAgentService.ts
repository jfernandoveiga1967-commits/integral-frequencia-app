/**
 * sofiaAgentService.ts
 * Serviço de Orquestração do Agente de Voz / Atalhos Rápidos da Sofia • Colégio Crescer
 * Exclusivo para Administradores. Integrado com o Contexto Fixo Enxuto e Ferramentas Reais.
 */

import {
  Student,
  AttendanceRecord,
  UserProfile,
  ScheduleBlock,
  PontoRecord,
  ActivityType,
  SofiaActionType,
  SofiaActionPayload,
  SofiaResponsePayload,
} from '../types';
import { NORMAS_DATA } from '../data/normasData';
import { formatDateBR, getDayOfWeekFromDate, toISODateString } from '../utils/dateUtils';
import { isAdmin, getStoredUser } from '../utils/authUtils';
import { getSofiaAuthHeaders } from './authSessionService';
import {
  SofiaContextData,
  SOFIA_ADMIN_ONLY_MESSAGE,
} from '../utils/sofiaPromptBuilder';
import { buildLiveAppStateSummary } from './sofiaService';
import { executeSofiaTool } from './sofiaTools';
import { getUnifiedSofiaAttendanceMetrics } from '../utils/frequenciaUtils';

export interface SofiaAgentContext {
  currentUser?: UserProfile | null;
  selectedDate: string;
  selectedTurma?: string;
  selectedActivity?: string;
  students: Student[];
  records: AttendanceRecord[];
  pontoRecords?: PontoRecord[];
  users?: UserProfile[];
  schedules?: ScheduleBlock[];
  activeTurmas?: string[];
  feedbacksCount?: number;
  feedbacksPendingCount?: number;
  onSaveRecord?: (record: Omit<AttendanceRecord, 'id' | 'createdAt'>) => Promise<void> | void;
  onSavePontoRecord?: (record: PontoRecord) => Promise<void> | void;
  onNavigateTab?: (tab: any) => void;
  onSelectTurma?: (turma: any) => void;
  onSelectDate?: (date: string) => void;
  onOpenFeedbacks?: () => void;
}

export interface SofiaQueryInput {
  prompt: string;
  audioBlob?: Blob;
  audioBase64?: string;
  mimeType?: string;
}

function normalizeText(s?: string): string {
  return (s || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Constrói os dados de contexto atualizados a partir do estado real da aplicação
 */
export function buildCurrentAppContext(context: SofiaAgentContext): SofiaContextData {
  const effectiveUser = context.currentUser !== undefined ? context.currentUser : getStoredUser();
  const appSummary = buildLiveAppStateSummary({
    students: context.students || [],
    records: context.records || [],
    pontoRecords: context.pontoRecords,
    users: context.users,
    currentUser: effectiveUser,
    selectedDate: context.selectedDate,
    selectedTurma: context.selectedTurma,
    activeTurmas: context.activeTurmas,
    schedules: context.schedules,
  });

  return {
    currentUser: effectiveUser,
    currentDate: appSummary.currentDate,
    formattedDate: `${appSummary.dayOfWeekFull || appSummary.dayOfWeek}, ${appSummary.formattedDate}`,
    currentTime: appSummary.currentTime,
    activeTurmas: appSummary.catalogoTurmas.map((t) => t.nome),
    selectedTurma: context.selectedTurma,
    selectedActivity: context.selectedActivity,
    summaryStats: {
      totalAlunos: appSummary.totalAlunosEsperadosHoje,
      presentes: appSummary.totalPresentesHoje,
      faltas: appSummary.totalFaltasHoje,
      pendenciasChamada: appSummary.totalAlunosPendentesHoje ?? 0,
      feedbacksPendentes: context.feedbacksPendingCount ?? 0,
    },
    appStateSummary: appSummary,
  };
}

/**
 * Executa consultas e registros de chamada exclusivamente para administradores usando a Fonte Única de Verdade.
 */
export async function executeAttendanceAction(
  args: {
    acao: 'resumo_dia' | 'buscar_faltas' | 'consultar_pendencias' | 'lancar_presenca' | 'lancar_falta';
    nomeAluno?: string;
    turma?: string;
    modalidade?: string;
  },
  context: SofiaAgentContext
): Promise<{ spokenText: string; displayText: string; action: SofiaActionPayload }> {
  const effectiveUser = context.currentUser !== undefined ? context.currentUser : getStoredUser();
  if (!effectiveUser || !isAdmin(effectiveUser)) {
    return {
      spokenText: SOFIA_ADMIN_ONLY_MESSAGE,
      displayText: SOFIA_ADMIN_ONLY_MESSAGE,
      action: {
        type: 'info',
        title: 'Acesso restrito',
        details: SOFIA_ADMIN_ONLY_MESSAGE,
        success: false,
      },
    };
  }

  const targetDate = context.selectedDate || toISODateString(new Date());
  const targetTurma = args.turma || context.selectedTurma || 'TODAS';
  const metrics = getUnifiedSofiaAttendanceMetrics({
    dateStr: targetDate,
    students: context.students || [],
    records: context.records || [],
    turmaFilter: targetTurma === 'TODAS' ? undefined : targetTurma,
    activeTurmas: context.activeTurmas,
  });

  if (args.acao === 'resumo_dia') {
    const spokenText = `Resumo de ${formatDateBR(targetDate)}: ${metrics.presentes} presentes, ${metrics.faltas} faltas, ${metrics.justificados} justificados e ${metrics.alunos_pendentes_qtd} pendências.`;
    const displayText = `**Resumo da Frequência (${formatDateBR(targetDate)})**\n• Presentes: ${metrics.presentes}\n• Faltas: ${metrics.faltas}\n• Justificados: ${metrics.justificados}\n• Pendentes: ${metrics.alunos_pendentes_qtd}\n• Esperados: ${metrics.esperados}`;

    return {
      spokenText,
      displayText,
      action: {
        type: 'consultar_ou_lancar_chamada',
        title: 'Resumo da Chamada',
        details: `${metrics.presentes} presentes • ${metrics.faltas} faltas • ${metrics.alunos_pendentes_qtd} pendências`,
        badge: 'Frequência',
        targetTab: 'frequencia',
        success: true,
      },
    };
  }

  if (args.acao === 'buscar_faltas') {
    const faltantes = metrics.consolidated.studentDetails
      .filter((d) => d.category === 'FALTA')
      .map((d) => d.student);

    if (faltantes.length === 0) {
      return {
        spokenText: `Nenhuma falta não justificada registrada em ${formatDateBR(targetDate)}.`,
        displayText: `Nenhuma falta registrada em ${formatDateBR(targetDate)}.`,
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Consulta de Faltas',
          details: 'Zero faltas registradas',
          badge: 'Frequência',
          targetTab: 'frequencia',
          success: true,
        },
      };
    }

    const nomes = faltantes.map((s) => `${s.name} (${s.turma})`).slice(0, 6).join(', ');
    const extra = faltantes.length > 6 ? ` e mais ${faltantes.length - 6}` : '';
    return {
      spokenText: `${faltantes.length} falta(s) registrada(s) em ${formatDateBR(targetDate)}: ${nomes}${extra}.`,
      displayText: `**Alunos Ausentes (${faltantes.length})**:\n${faltantes.map((s) => `• ${s.name} — ${s.turma}`).join('\n')}`,
      action: {
        type: 'consultar_ou_lancar_chamada',
        title: 'Lista de Ausências',
        details: `${faltantes.length} aluno(s) ausente(s)`,
        badge: 'Faltas',
        targetTab: 'frequencia',
        success: true,
      },
    };
  }

  if (args.acao === 'consultar_pendencias') {
    const pendentes = metrics.consolidated.pendingStudents;
    if (pendentes.length === 0) {
      return {
        spokenText: `Não há chamadas pendentes em ${formatDateBR(targetDate)}.`,
        displayText: `Todas as chamadas esperadas de ${formatDateBR(targetDate)} foram registradas.`,
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Status da Chamada',
          details: 'Nenhuma pendência',
          badge: 'Concluído',
          targetTab: 'frequencia',
          success: true,
        },
      };
    }

    return {
      spokenText: `Há ${pendentes.length} chamada(s) pendente(s) em ${formatDateBR(targetDate)}.`,
      displayText: `**${pendentes.length} Chamadas Pendentes** em ${formatDateBR(targetDate)}:\n${pendentes.slice(0, 20).map((s) => `• ${s.name} — ${s.turma}`).join('\n')}`,
      action: {
        type: 'consultar_ou_lancar_chamada',
        title: 'Chamadas Pendentes',
        details: `${pendentes.length} aluno(s) aguardando registro`,
        badge: 'Pendências',
        targetTab: 'frequencia',
        success: true,
      },
    };
  }

  if (args.acao === 'lancar_presenca' || args.acao === 'lancar_falta') {
    if (!args.nomeAluno) {
      return {
        spokenText: 'Informe o nome completo ou parcial do aluno para registrar.',
        displayText: 'Informe o nome do aluno para registrar a chamada.',
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Chamada',
          details: 'Nome não fornecido',
          targetTab: 'frequencia',
          success: false,
        },
      };
    }

    const res = await executeSofiaTool(
      'registrarPresencaAluno',
      {
        alunoId: args.nomeAluno,
        data: targetDate,
        status: args.acao === 'lancar_presenca' ? 'presente' : 'falta',
      },
      {
        students: context.students,
        records: context.records,
        pontoRecords: context.pontoRecords,
        users: context.users,
        currentUser: effectiveUser,
        selectedDate: targetDate,
        onSaveRecord: context.onSaveRecord,
      }
    );

    if (res.needsDisambiguation && res.data?.candidatos) {
      const lista = res.data.candidatos.map((c: any) => `• ${c.nome} (${c.turma})`).join('\n');
      return {
        spokenText: `Encontrei mais de um aluno com esse nome. Especifique qual turma ou sobrenome.`,
        displayText: `Mais de um aluno encontrado:\n${lista}`,
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Confirmação necessária',
          details: 'Múltiplos candidatos',
          targetTab: 'frequencia',
          success: false,
        },
      };
    }

    if (res.data?.requer_confirmacao) {
      return {
        spokenText: `Já existe um registro para este aluno nessa data. Confirme no chat se deseja sobrescrever.`,
        displayText: `${res.data.resumo_acao}. Confirma a alteração?`,
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Confirmação necessária',
          details: res.data.resumo_acao,
          targetTab: 'frequencia',
          success: false,
        },
      };
    }

    if (!res.success) {
      return {
        spokenText: res.error || 'Não foi possível registrar na chamada.',
        displayText: res.error || 'Não foi possível registrar na chamada.',
        action: {
          type: 'consultar_ou_lancar_chamada',
          title: 'Não encontrado',
          details: res.error || args.nomeAluno,
          targetTab: 'frequencia',
          success: false,
        },
      };
    }

    return {
      spokenText: `Registrado: ${res.data.status} para ${res.data.aluno} (${res.data.turma}).`,
      displayText: `Registro salvo: **${res.data.aluno}** (${res.data.turma}) — **${res.data.status}** em ${formatDateBR(targetDate)}.`,
      action: {
        type: 'consultar_ou_lancar_chamada',
        title: 'Chamada Atualizada',
        details: `${res.data.aluno} • ${res.data.turma}`,
        badge: res.data.status,
        targetTab: 'frequencia',
        success: true,
      },
    };
  }

  return {
    spokenText: 'Como posso ajudar com a frequência dos alunos?',
    displayText: 'Como posso ajudar com a frequência dos alunos?',
    action: {
      type: 'info',
      title: 'Chamada',
      details: 'Ação geral',
      targetTab: 'frequencia',
    },
  };
}

/**
 * Consulta o Manual de Normas Institucionais do Colégio Crescer
 */
export function executeNormaConsultation(termo: string): {
  spokenText: string;
  displayText: string;
  action: SofiaActionPayload;
} {
  const normTerm = normalizeText(termo);
  const found = NORMAS_DATA.find((n) => {
    const t = normalizeText(n.title);
    const s = normalizeText(n.summary);
    const sec = normalizeText(n.sectionTitle);
    const tags = Array.isArray(n.tags) ? n.tags.map(normalizeText).join(' ') : '';
    return t.includes(normTerm) || s.includes(normTerm) || sec.includes(normTerm) || tags.includes(normTerm);
  });

  if (!found) {
    return {
      spokenText: `Não encontrei norma específica sobre "${termo}" no Manual cadastrado.`,
      displayText: `Nenhuma norma encontrada sobre "${termo}" no Manual cadastrado.`,
      action: {
        type: 'consultar_manual_normas',
        title: 'Manual de Normas',
        details: `Busca: "${termo}"`,
        badge: 'Manual',
        targetTab: 'manual',
        success: false,
      },
    };
  }

  const spokenText = `Conforme o Manual Oficial, Seção ${found.sectionNumber || ''}, ${found.title}: ${found.summary.slice(0, 160)}.`;
  const displayText = `**Seção ${found.sectionNumber || ''} — ${found.title}**\n\n${found.summary}\n\n*${found.moduleTitle}*`;

  return {
    spokenText,
    displayText,
    action: {
      type: 'consultar_manual_normas',
      title: `Seção ${found.sectionNumber || ''} • ${found.title}`,
      details: found.summary.slice(0, 100),
      badge: 'Norma Oficial',
      targetTab: 'manual',
      success: true,
    },
  };
}

/**
 * Despachante do Agente de Voz Sofia (exclusivo para Administradores).
 */
export async function querySofiaAgent(
  input: string | SofiaQueryInput,
  context: SofiaAgentContext
): Promise<SofiaResponsePayload> {
  const rawPrompt = typeof input === 'string' ? input : input.prompt;
  const appContext = buildCurrentAppContext(context);

  const effectiveUser = context.currentUser !== undefined ? context.currentUser : getStoredUser();
  if (!effectiveUser || !isAdmin(effectiveUser)) {
    return {
      spokenText: SOFIA_ADMIN_ONLY_MESSAGE,
      displayText: SOFIA_ADMIN_ONLY_MESSAGE,
      action: {
        type: 'info',
        title: 'Acesso restrito',
        details: SOFIA_ADMIN_ONLY_MESSAGE,
      },
    };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);

    const res = await fetch('/api/gemini/voice-agent', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...getSofiaAuthHeaders(),
      },
      signal: controller.signal,
      body: JSON.stringify({
        prompt: rawPrompt,
        audioBase64: typeof input !== 'string' ? input.audioBase64 : undefined,
        mimeType: typeof input !== 'string' ? input.mimeType : undefined,
        context: {
          userName: effectiveUser.name,
          userRole: effectiveUser.role,
          userEmail: effectiveUser.email,
          userCargoLabel: effectiveUser.cargoLabel,
          userId: effectiveUser.id,
          isAdmin: true,
          selectedDate: appContext.currentDate,
          selectedTurma: appContext.selectedTurma,
          selectedActivity: appContext.selectedActivity,
          summaryStats: appContext.summaryStats,
        },
      }),
    });

    clearTimeout(timeoutId);

    if (res.status === 401 || res.status === 403) {
      const errData = await res.json().catch(() => null);
      const deniedMsg = errData?.error || SOFIA_ADMIN_ONLY_MESSAGE;
      return {
        spokenText: deniedMsg,
        displayText: deniedMsg,
        action: {
          type: 'info',
          title: 'Acesso restrito',
          details: deniedMsg,
        },
      };
    }

    if (res.ok) {
      const data = await res.json();
      if (data?.success) {
        if (data.action || data.functionCall) {
          const act = data.action || {
            type: data.functionCall.name,
            targetTab: data.functionCall.args?.targetTab,
            args: data.functionCall.args,
          };

          if (act.targetTab && context.onNavigateTab) {
            context.onNavigateTab(act.targetTab);
          }

          if (act.type === 'consultar_ou_lancar_chamada') {
            const executed = await executeAttendanceAction(act.args || { acao: 'resumo_dia' }, context);
            return {
              spokenText: executed.spokenText,
              displayText: executed.displayText,
              action: executed.action,
              isAiGenerated: true,
            };
          }

          if (act.type === 'consultar_manual_normas') {
            const executed = executeNormaConsultation(act.args?.termoOuTema || rawPrompt);
            return {
              spokenText: executed.spokenText,
              displayText: executed.displayText,
              action: executed.action,
              isAiGenerated: true,
            };
          }

          return {
            spokenText: data.spokenText,
            displayText: data.displayText || data.spokenText,
            action: {
              type: act.type as SofiaActionType,
              title: 'Concluído',
              details: act.targetTab ? `Tela ${act.targetTab}` : 'Concluído',
              targetTab: act.targetTab,
              success: true,
            },
            isAiGenerated: true,
          };
        }

        if (data.spokenText) {
          return {
            spokenText: data.spokenText,
            displayText: data.spokenText,
            isAiGenerated: true,
          };
        }
      }
    }
  } catch (err) {
    console.warn('[Sofia Agent Service] API remota inacessível:', err);
  }

  return {
    spokenText: 'Use o chat da Sofia para consultas detalhadas com verificação em tempo real.',
    displayText: 'Use o chat da Sofia para consultar alunos, ponto, chamada, financeiro ou executar ações no sistema.',
    action: {
      type: 'info',
      title: 'Sofia • Integral',
      details: 'Chat administrativo ativo',
    },
  };
}
