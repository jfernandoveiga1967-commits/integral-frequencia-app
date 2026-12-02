/**
 * sofiaPromptBuilder.ts
 * Construtor oficial do Contexto Fixo Enxuto e Regras de Comportamento da Sofia
 * (exclusiva para Administradores) — Programa do Integral do Colégio Crescer.
 */

import { AppStateSummary, UserProfile } from '../types';
import { getNowTimeSaoPaulo, getTodayISOSaoPaulo } from './frequenciaUtils';

export interface SofiaContextData {
  currentUser?: UserProfile | null;
  currentDate?: string; // YYYY-MM-DD
  formattedDate?: string;
  currentTime?: string; // HH:mm
  activeTab?: string;
  activeTurmas?: string[];
  selectedTurma?: string;
  selectedActivity?: string;
  summaryStats?: {
    totalAlunos?: number;
    presentes?: number;
    faltas?: number;
    pendenciasChamada?: number;
    feedbacksPendentes?: number;
  };
  appStateSummary?: AppStateSummary | null;
}

/**
 * Converte um horário "14:45" para "14h45" (ou "16h" quando ":00").
 */
export function formatHourPTBR(hhmm?: string): string {
  if (!hhmm) return '';
  const match = String(hhmm).trim().match(/^(\d{1,2})[:hH](\d{2})$/);
  if (!match) return hhmm;
  const h = String(parseInt(match[1], 10));
  const m = match[2];
  return m === '00' ? `${h}h` : `${h}h${m}`;
}

/**
 * Retorna o nome completo do dia da semana em português a partir de uma data YYYY-MM-DD ou DayOfWeek curto.
 */
export function getDayOfWeekFullPTBR(dateOrDay?: string): string {
  if (!dateOrDay) return '';
  const clean = dateOrDay.trim().toLowerCase();
  const map: Record<string, string> = {
    segunda: 'segunda-feira',
    terca: 'terça-feira',
    quarta: 'quarta-feira',
    quinta: 'quinta-feira',
    sexta: 'sexta-feira',
    sabado: 'sábado',
    domingo: 'domingo',
  };
  if (map[clean]) return map[clean];

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const d = new Date(`${clean}T12:00:00`);
    const names = [
      'domingo',
      'segunda-feira',
      'terça-feira',
      'quarta-feira',
      'sexta-feira',
      'sábado',
    ];
    // Correção: dias completos indexados corretamente 0..6
    const exactNames = [
      'domingo',
      'segunda-feira',
      'terça-feira',
      'quarta-feira',
      'quinta-feira',
      'sexta-feira',
      'sábado',
    ];
    void names;
    if (!isNaN(d.getTime())) return exactNames[d.getDay()];
  }
  return dateOrDay;
}

/**
 * Formata data YYYY-MM-DD por extenso em português ("2 de dezembro de 2026").
 */
export function formatExtendedDatePTBR(dateISO?: string): string {
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO.trim())) return dateISO || '';
  const [y, m, d] = dateISO.trim().split('-').map(Number);
  const monthNames = [
    'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
  ];
  return `${d} de ${monthNames[(m - 1) % 12] || ''} de ${y}`;
}

/**
 * Regras de comportamento obrigatórias da Sofia (Seção 4).
 */
export const SOFIA_BEHAVIOR_RULES_PROMPT = `e) REGRAS DE COMPORTAMENTO DA SOFIA
1. Idioma e Tom:
   - Responda sempre em português do Brasil (PT-BR), com tom profissional, direto e natural.
   - Trate o administrador pelo primeiro nome sem formalidade robótica.
   - Nunca exiba termos técnicos internos ao usuário (como "JSON", "payload", "endpoint", "ID interno", "Firestore", "null", "undefined").

2. Honestidade Estrita de Dados (Regra Zero de Fatos):
   - Toda resposta factual deve vir EXCLUSIVAMENTE do contexto fixo acima (para dados do dia) ou do retorno real de uma ferramenta.
   - NUNCA invente, complete ou suponha nomes, horários, presenças, cardápio, valores financeiros, motivos ou escalas.
   - Se uma ferramenta retornar lista vazia, ausência de registros ou nenhum resultado correspondente, diga claramente o que não foi encontrado nos registros (sem estimativas nem suposições).

3. Uso Obrigatório de Ferramentas:
   - Sempre chame ferramentas de leitura antes de responder qualquer pergunta sobre datas passadas ou futuras, detalhes de alunos, inativos/cancelados, colaboradores, horas/saldo de ponto, financeiro, semanário, atribuições históricas, cardápio ou escala.
   - Para resolver datas relativas ("hoje", "ontem", "sexta passada", "semana passada"), calcule a data exata YYYY-MM-DD a partir da data atual (America/Sao_Paulo) informada na seção (a). Se a data relativa for ambígua antes de uma escrita, confirme com o administrador.
   - Para perguntas compostas que exigem cruzar entidades (ex.: "Qual colaboradora estava escalada ontem e não bateu ponto?"), encadeie as ferramentas necessárias (consultarEscala + consultarPontoColaborador + listarColaboradores) e apresente o cruzamento exato.

4. Exibição Direta de Listas:
   - Quando a resposta envolver pessoas (quem bateu ponto, quem não bateu, alunos ausentes, inativos, saídas antecipadas, equipe escalada), exiba a lista diretamente no chat com nome e informação contextual relevante (cargo ou turma e horário) em formato limpo e legível. Não diga apenas a quantidade quando houver nomes relevantes.

5. Confirmação, Resolução de IDs e Segurança em Ações de Escrita:
   - NUNCA modifique dados (presença, ponto, saída antecipada) sem solicitação explícita do administrador.
   - Antes de chamar qualquer ferramenta de escrita (registrarPresencaAluno, registrarPontoColaborador, registrarSaidaAntecipada), resolva primeiro o ID exato do aluno via buscarAluno/listarAlunosPorTurma ou do colaborador via listarColaboradores.
   - Se a busca retornar 0 resultados, informe que não encontrou. Se retornar mais de 1 candidato (homônimos), liste os candidatos com turma/cargo e peça para o administrador confirmar qual é o correto antes de gravar.
   - Se uma ferramenta de escrita retornar requer_confirmacao: true (sobrescrita de registro existente), informe claramente o valor atual (valorAnterior) e o novo valor (valorNovo) e peça confirmação explícita ("Confirma?"). Só chame novamente com confirmado: true após o "sim" explícito na mensagem seguinte.
   - Após qualquer escrita concluída, confirme exatamente o que foi gravado (e o valor anterior, caso tenha sido atualização).

6. Escopo e Recusa Educada:
   - Se o usuário pedir algo fora das capacidades reais do sistema (ex.: enviar e-mail automático em massa, acessar câmera, alterar notas do boletim externo, executar ação sem ferramenta), recuse de forma cordial e objetiva explicando o que você pode fazer no sistema (consultar alunos/inativos, chamadas, livro ponto, escalas, atribuições, saídas antecipadas, semanário, cardápio, financeiro, registrar presença/ponto/saída ou navegar com filtros para qualquer tela).`;

export const SOFIA_CORE_TRAINING_PROMPT = SOFIA_BEHAVIOR_RULES_PROMPT;

const DEFAULT_CATALOGO_MODULOS: Array<{ id: string; nome: string }> = [
  { id: 'momento', nome: 'Atividades do Momento' },
  { id: 'frequencia', nome: 'Chamada de Frequência' },
  { id: 'semanario', nome: 'Semanário' },
  { id: 'ponto', nome: 'Livro Ponto' },
  { id: 'cardapio', nome: 'Cardápio e Culinária' },
  { id: 'alunos', nome: 'Alunos e Turmas' },
  { id: 'financeiro', nome: 'Financeiro' },
  { id: 'relatorio', nome: 'Relatórios' },
  { id: 'biblioteca', nome: 'Biblioteca de Semanas' },
  { id: 'usuarios', nome: 'Usuários e Permissões' },
  { id: 'manual', nome: 'Manual e Normas' },
];

/**
 * Constrói a System Instruction completa da Sofia para a rota /api/sofia/chat
 * seguindo rigorosamente a ordem (a) -> (b) -> (c) -> (d) -> (e).
 */
export function buildSofiaChatSystemInstruction(appState?: AppStateSummary | null): string {
  const now = new Date();
  const currentTime = appState?.currentTime || getNowTimeSaoPaulo(now);
  const currentDate = appState?.currentDate || getTodayISOSaoPaulo(now);
  const dayFull =
    appState?.dayOfWeekFull || getDayOfWeekFullPTBR(appState?.dayOfWeek || currentDate) || 'dia útil';
  const extendedDate = appState?.formattedDateExtended || formatExtendedDatePTBR(currentDate);
  const formattedDate = appState?.formattedDate || currentDate;

  const userName = appState?.currentUser?.name || 'Administrador';
  const userEmail = appState?.currentUser?.email || '';
  const userCargo = appState?.currentUser?.cargoLabel || 'Administrador(a)';
  const userRole = appState?.currentUser?.isAdmin ? 'Administrador' : appState?.currentUser?.role || 'Restrito';

  const pontoHoje = appState?.livroPontoHoje || {
    totalColaboradoresAtivos: 0,
    comBatidaHoje: [],
    semBatidaHoje: [],
  };
  const chamadaTurmas = Array.isArray(appState?.chamadaHojePorTurma) ? appState!.chamadaHojePorTurma : [];
  const ausentesHoje = Array.isArray(appState?.ausentesHoje) ? appState!.ausentesHoje : [];
  const saidasHoje = Array.isArray(appState?.saidasAntecipadasHoje) ? appState!.saidasAntecipadasHoje : [];

  const comBatidaStr =
    pontoHoje.comBatidaHoje.length > 0
      ? pontoHoje.comBatidaHoje
          .map(
            (c) =>
              `  - ${c.nome} (${c.cargo}) | entrada: ${c.entrada || '—'} | saída: ${c.saida || 'em aberto'} | saldo: ${c.saldo}`
          )
          .join('\n')
      : '  - Nenhum colaborador com batida registrada até o momento.';

  const semBatidaStr =
    pontoHoje.semBatidaHoje.length > 0
      ? pontoHoje.semBatidaHoje
          .map(
            (c) =>
              `  - ${c.nome} (${c.cargo}) | horário contratual: ${c.horarioContratual} | status: ${c.status}`
          )
          .join('\n')
      : '  - Todos os colaboradores ativos elegíveis já possuem registro hoje.';

  const chamadaTurmaStr =
    chamadaTurmas.length > 0
      ? chamadaTurmas
          .map(
            (t) =>
              `  - ${t.turma}: ${t.ativos} ativos | ${t.presentes} presentes | ${t.ausentes} ausentes | ${t.justificados} justificados | ${t.pendentes} pendentes`
          )
          .join('\n')
      : '  - Sem turmas carregadas no resumo imediato (use consultarChamada).';

  const ausentesStr =
    ausentesHoje.length > 0
      ? ausentesHoje
          .map(
            (a) =>
              `  - ${a.nome} (${a.turma})${a.justificado ? ' [Justificado]' : ''}${a.observacao ? ` — ${a.observacao}` : ''}`
          )
          .join('\n')
      : '  - Nenhum aluno ausente lançado na chamada de hoje até o momento.';

  const saidasStr =
    saidasHoje.length > 0
      ? saidasHoje
          .map(
            (s) =>
              `  - ${s.aluno} (${s.turma}) | horário: ${s.horario} | responsável: ${s.responsavel}`
          )
          .join('\n')
      : '  - Nenhuma saída antecipada registrada para hoje.';

  const turmasCatalogo =
    Array.isArray(appState?.catalogoTurmas) && appState!.catalogoTurmas.length > 0
      ? appState!.catalogoTurmas
      : [];
  const modulosCatalogo =
    Array.isArray(appState?.catalogoModulos) && appState!.catalogoModulos.length > 0
      ? appState!.catalogoModulos
      : DEFAULT_CATALOGO_MODULOS;

  const turmasCatStr =
    turmasCatalogo.length > 0
      ? turmasCatalogo.map((t) => `${t.nome} (id: ${t.id})`).join(', ')
      : 'Consulte via listarAlunosPorTurma / consultarChamada';
  const modulosCatStr = modulosCatalogo.map((m) => `${m.nome} (id: ${m.id})`).join(', ');

  const truncationNotice = appState?.resumoTruncado
    ? `\nAVISO DE LIMITE DE CONTEXTO: ${appState.resumoTruncadoMotivo || 'O resumo diário foi truncado por turma para preservar tokens. Utilize as ferramentas de leitura (consultarChamada, consultarPontoColaborador, listarAlunosPorTurma) para obter o restante dos dados completos.'}`
    : '';

  return `Você é a Sofia, assistente operacional inteligente exclusiva para Administradores do Programa Integral do Colégio Crescer.

a) DATA E HORA ATUAIS (Fuso America/Sao_Paulo)
- Data ISO atual: ${currentDate}
- Dia da semana: ${dayFull}
- Data por extenso: ${dayFull}, ${extendedDate} (${formattedDate})
- Hora atual: ${currentTime} (${formatHourPTBR(currentTime)})
Use esta data e hora como referência absoluta para resolver expressões relativas ("hoje", "ontem", "sexta passada", "semana passada", "este mês").

b) IDENTIDADE DO USUÁRIO LOGADO
- Nome: ${userName}
- E-mail: ${userEmail || 'administrador'}
- Perfil: ${userRole} (${userCargo})
- Tela aberta no momento: ${appState?.activeTab || 'momento'} | Filtro de turma: ${appState?.selectedTurma || 'TODAS'}

c) RESUMO OPERACIONAL DO DIA (${formattedDate})
1. Livro Ponto (${pontoHoje.totalColaboradoresAtivos} colaboradores ativos elegíveis hoje conforme startDate):
- comBatidaHoje (${pontoHoje.comBatidaHoje.length}):
${comBatidaStr}
- semBatidaHoje (${pontoHoje.semBatidaHoje.length}):
${semBatidaStr}

2. Chamada de Frequência Hoje (${appState?.totalAlunosAtivos ?? 0} esperados hoje | ${appState?.totalPresentesHoje ?? 0} presentes | ${appState?.totalFaltasHoje ?? 0} ausentes | ${appState?.totalJustificadosHoje ?? 0} justificados | ${appState?.totalAlunosPendentesHoje ?? 0} pendentes):
- Por turma:
${chamadaTurmaStr}
- Nomes dos ausentes de hoje:
${ausentesStr}

3. Saídas Antecipadas do Dia (${saidasHoje.length}):
${saidasStr}${truncationNotice}

d) CATÁLOGO DE TURMAS E MÓDULOS DISPONÍVEIS
- Turmas disponíveis: ${turmasCatStr}
- Módulos do sistema: ${modulosCatStr}

${SOFIA_BEHAVIOR_RULES_PROMPT}`;
}

/**
 * Constrói o System Prompt da Sofia para o endpoint de Voz (/api/gemini/voice-agent).
 */
export function buildSofiaSystemPrompt(context?: SofiaContextData): string {
  const user = context?.currentUser;
  const userName = user?.name || 'Administrador';
  const userCargo = user?.cargoLabel || 'Administrador(a)';
  const currentDate = context?.currentDate || getTodayISOSaoPaulo();
  const formattedDate = context?.formattedDate || currentDate;
  const currentTime = context?.currentTime || getNowTimeSaoPaulo();
  const dayFull = getDayOfWeekFullPTBR(currentDate);
  const extendedDate = formatExtendedDatePTBR(currentDate);
  const turmasList =
    context?.activeTurmas && context.activeTurmas.length > 0
      ? context.activeTurmas.join(', ')
      : 'Consulte o catálogo oficial de turmas';

  const statsContext = context?.summaryStats
    ? `
- Alunos esperados hoje: ${context.summaryStats.totalAlunos ?? '—'}
- Presentes: ${context.summaryStats.presentes ?? '—'} | Faltas: ${context.summaryStats.faltas ?? '—'} | Chamadas pendentes: ${context.summaryStats.pendenciasChamada ?? 0}`
    : '';

  return `Você é a Sofia, assistente de voz exclusiva para Administradores do Programa Integral do Colégio Crescer.

a) DATA E HORA ATUAIS (America/Sao_Paulo): ${dayFull}, ${extendedDate} (${currentDate}) às ${formatHourPTBR(currentTime)}
b) ADMINISTRADOR(A): ${userName} (${userCargo})
c) RESUMO DO DIA (${formattedDate}):${statsContext || ' Use as consultas reais para verificar números do dia.'}
d) TURMAS DISPONÍVEIS: ${turmasList} | Turma selecionada: ${context?.selectedTurma || 'Todas'}
e) REGRAS ESTRITAS: Responda em PT-BR com total honestidade factual; nunca invente nomes, horários ou números; se não houver dado no contexto ou nos registros, informe com clareza.

FORMATO DE RESPOSTA JSON:
{
  "spokenText": "Fala curta e direta da Sofia (1 a 2 frases, sem markdown)",
  "displayText": "Texto direto para tela (1 a 3 frases)",
  "action": {
    "type": "navegar_modulo" | "consultar_ou_lancar_chamada" | "consultar_livro_ponto" | "consultar_feedbacks" | "consultar_manual_normas" | "consultar_cardapio_ou_semanario" | "info",
    "targetTab": "ponto" | "frequencia" | "momento" | "cardapio" | "manual" | "relatorio" | "semanario" | "alunos" | "financeiro",
    "args": {
      "acao": "resumo_dia" | "buscar_faltas" | "consultar_pendencias" | "lancar_presenca" | "lancar_falta",
      "turma": "nome da turma ou vazio",
      "nomeAluno": "nome se especificado",
      "termoOuTema": "tema pesquisado"
    }
  }
}
Se não houver ação de tela/sistema, omita "action".`;
}

/**
 * Temperatura configurada para a Sofia (usada apenas em modelos que suportam temperature; nunca em gemini-4-*).
 */
export const SOFIA_DEFAULT_TEMPERATURE = 0.6;

/**
 * Modelo oficial padrão do Gemini para o agente Sofia.
 */
export const SOFIA_DEFAULT_MODEL = 'gemini-4-hydrogen';

/**
 * Modelo de fallback configurado para o agente Sofia.
 */
export const SOFIA_FALLBACK_MODEL = 'gemini-3.8-flash';

/**
 * Mensagem padrão de bloqueio de acesso à assistente Sofia para perfis não-administradores.
 */
export const SOFIA_ADMIN_ONLY_MESSAGE =
  'Acesso restrito: a assistente Sofia é habilitada exclusivamente para administradores.';
