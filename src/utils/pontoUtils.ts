import { PontoRecord, PontoMonthClosing, HolidayItem, UserProfile, PontoStatus, RegimeTrabalho } from '../types';
import { isWeekend, isSaturday, isSunday, isHolidayOrRecess, toISODateString, formatDateBR } from './dateUtils';
import { FolhaApuracaoProfessorHoristaResult } from '../services/FolhaService';
export * from './calculosHoras';
import {
  DIVISOR_MENSAL_PADRAO,
  CARGA_DIARIA_PADRAO_HORAS,
  CARGA_DIARIA_PADRAO_MINUTOS,
  CARGA_DIARIA_PADRAO_FORMATADA,
  VALOR_AJUDA_DE_CUSTO_PADRAO,
  FATOR_HORA_EXTRA_50,
  DURACAO_AULA_PADRAO_MINUTOS,
  PERCENTUAL_HORA_ATIVIDADE,
  FATOR_DSR_PROFESSOR,
  calcularValorHora,
  calcularHoraExtra50PorMinutos,
  calcularAulasDeMinutos,
  calcularSalarioAulas,
  calcularHoraAtividade,
  calcularDsrProfessor,
} from './calculosHoras';

/**
 * Converts "HH:MM" time string to minutes from 00:00 (e.g. "11:40" -> 700)
 */
export function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr || !timeStr.includes(':')) return null;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

/**
 * Converts minutes from 00:00 to "HH:MM" (e.g. 700 -> "11:40")
 */
export function formatMinutesToTime(totalMinutes: number): string {
  if (isNaN(totalMinutes) || totalMinutes < 0) return '00:00';
  const h = Math.floor(totalMinutes / 60) % 24;
  const m = Math.floor(totalMinutes % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Converts minutes to friendly hours and minutes format (e.g. 520 -> "8h40min", 360 -> "6h00min")
 */
export function formatMinutesToHoursAndMinutes(totalMinutes: number): string {
  if (isNaN(totalMinutes) || totalMinutes === 0) return '0h00min';
  const isNegative = totalMinutes < 0;
  const abs = Math.abs(totalMinutes);
  const h = Math.floor(abs / 60);
  const m = Math.floor(abs % 60);
  const formatted = `${h}h${String(m).padStart(2, '0')}min`;
  return isNegative ? `-${formatted}` : formatted;
}

/**
 * Parses user input string or number representing hours/minutes into exact total minutes.
 * Supports: "8h 42min", "8h42min", "8h 42", "8:42", "8.7", "8,7", "6h", 6, 522
 */
export function parseHoursAndMinutesStringToMinutes(str?: string | number): number {
  if (typeof str === 'number') {
    if (isNaN(str) || str <= 0) return 360;
    if (str < 24) return Math.round(str * 60);
    return Math.round(str);
  }
  if (!str || !String(str).trim()) return 360;
  const clean = String(str).trim().toLowerCase();

  // Match "8h 42min", "8h 42", "8h42", "8h"
  const hmMatch = clean.match(/^(\d+)\s*h\s*(\d+)?/);
  if (hmMatch) {
    const h = parseInt(hmMatch[1], 10);
    const m = hmMatch[2] ? parseInt(hmMatch[2], 10) : 0;
    return (h * 60) + m;
  }

  // Match "08:42"
  const colonMatch = clean.match(/^(\d+):(\d+)/);
  if (colonMatch) {
    const h = parseInt(colonMatch[1], 10);
    const m = parseInt(colonMatch[2], 10);
    return (h * 60) + m;
  }

  // Match decimals "8.7" or "8,7" or "6"
  const numStr = clean.replace(',', '.').replace(/[^\d.]/g, '');
  const val = parseFloat(numStr);
  if (!isNaN(val) && val > 0) {
    if (val < 24) return Math.round(val * 60);
    return Math.round(val);
  }

  return 360;
}

/**
 * Dynamically calculates contractual daily hours from a schedule string.
 * Supports:
 * - Single shift: "11:40 - 17:40" (6h 00min), "08:00 - 14:00" (6h 00min)
 * - Two shifts with lunch interval: "07:30 - 11:30 / 13:00 - 17:42" (4h 00min + 4h 42min = 8h 42min, 1h30 almoço descontado)
 * - Free text variations: "08:00 às 12:00 e 13:30 às 17:30" (4h + 4h = 8h 00min, 1h30 almoço descontado)
 */
export function calculateDailyHoursFromSchedule(scheduleStr = ''): {
  dailyHours: number;
  dailyHoursFormatted: string;
  workedMinutes: number;
  lunchBreakMinutes: number;
  shiftsCount: number;
  summary: string;
} {
  if (!scheduleStr || !scheduleStr.trim()) {
    return {
      dailyHours: 6,
      dailyHoursFormatted: '6h00min',
      workedMinutes: 360,
      lunchBreakMinutes: 0,
      shiftsCount: 0,
      summary: '',
    };
  }

  // Extract all time patterns like "08:00", "8:00", "07:30", "11:30", "13:00", "17:42"
  const timeRegex = /\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g;
  const matches = Array.from(scheduleStr.matchAll(timeRegex));

  if (matches.length < 2) {
    return {
      dailyHours: 6,
      dailyHoursFormatted: '6h00min',
      workedMinutes: 360,
      lunchBreakMinutes: 0,
      shiftsCount: 0,
      summary: '',
    };
  }

  const timesInMinutes: number[] = matches.map((m) => {
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2], 10);
    return h * 60 + min;
  });

  let totalWorkedMinutes = 0;
  let totalLunchBreakMinutes = 0;
  let shiftsCount = 0;
  let shift1Minutes = 0;
  let shift2Minutes = 0;

  if (timesInMinutes.length >= 4) {
    // 2 shifts: Turno 1 (times[0] -> times[1]), Almoço (times[1] -> times[2]), Turno 2 (times[2] -> times[3])
    shift1Minutes = Math.max(0, timesInMinutes[1] - timesInMinutes[0]);
    totalLunchBreakMinutes = Math.max(0, timesInMinutes[2] - timesInMinutes[1]);
    shift2Minutes = Math.max(0, timesInMinutes[3] - timesInMinutes[2]);

    totalWorkedMinutes = shift1Minutes + shift2Minutes;
    shiftsCount = 2;
  } else if (timesInMinutes.length >= 2) {
    // 1 shift: times[0] -> times[1]
    shift1Minutes = Math.max(0, timesInMinutes[1] - timesInMinutes[0]);
    totalWorkedMinutes = shift1Minutes;
    shiftsCount = 1;
  }

  const dailyHours = totalWorkedMinutes > 0 ? Number((totalWorkedMinutes / 60).toFixed(2)) : 6;
  const dailyHoursFormatted = formatMinutesToHoursAndMinutes(totalWorkedMinutes || 360);

  let summary = '';
  if (shiftsCount === 2 && totalLunchBreakMinutes > 0) {
    const lunchFormatted = formatMinutesToTime(totalLunchBreakMinutes);
    summary = `Carga Calculada: ${dailyHoursFormatted} (${formatMinutesToHoursAndMinutes(shift1Minutes)} + ${formatMinutesToHoursAndMinutes(shift2Minutes)} • ${lunchFormatted} de almoço descontado)`;
  } else if (shiftsCount === 1) {
    summary = `Carga Calculada: ${dailyHoursFormatted} diárias`;
  }

  return {
    dailyHours,
    dailyHoursFormatted,
    workedMinutes: totalWorkedMinutes,
    lunchBreakMinutes: totalLunchBreakMinutes,
    shiftsCount,
    summary,
  };
}

/**
 * Parses contract schedule string like "11:40 - 17:40", "07:30 - 11:30 / 13:00 - 17:42"
 */
export function parseContractSchedule(scheduleStr = '11:40 - 17:40'): {
  start: string;
  end: string;
  startMinutes: number;
  endMinutes: number;
  dailyHours: number;
  dailyHoursFormatted: string;
  workedMinutes: number;
  lunchBreakMinutes: number;
} {
  const timeRegex = /\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g;
  const matches = Array.from(scheduleStr.matchAll(timeRegex));

  const { dailyHours, dailyHoursFormatted, workedMinutes, lunchBreakMinutes } = calculateDailyHoursFromSchedule(scheduleStr);

  if (matches.length >= 4) {
    const start = matches[0][0];
    const end = matches[3][0];
    const startMinutes = (parseInt(matches[0][1], 10) * 60) + parseInt(matches[0][2], 10);
    const endMinutes = (parseInt(matches[3][1], 10) * 60) + parseInt(matches[3][2], 10);
    return { start, end, startMinutes, endMinutes, dailyHours, dailyHoursFormatted, workedMinutes, lunchBreakMinutes };
  }

  if (matches.length >= 2) {
    const start = matches[0][0];
    const end = matches[1][0];
    const startMinutes = (parseInt(matches[0][1], 10) * 60) + parseInt(matches[0][2], 10);
    const endMinutes = (parseInt(matches[1][1], 10) * 60) + parseInt(matches[1][2], 10);
    return { start, end, startMinutes, endMinutes, dailyHours, dailyHoursFormatted, workedMinutes, lunchBreakMinutes };
  }

  return {
    start: '11:40',
    end: '17:40',
    startMinutes: 700,
    endMinutes: 1060,
    dailyHours: 6,
    dailyHoursFormatted: '6h00min',
    workedMinutes: 360,
    lunchBreakMinutes: 0,
  };
}

export const ENTRY_TOLERANCE_MINUTES = 5;
export const EXIT_TOLERANCE_MINUTES = 15;

/**
 * Applies tolerance rule:
 * - Default entry/break tolerance: +/- 5 minutes; exit tolerance: +/- 15 minutes.
 * - If punch is within +/- tolerance of expected time, it is considered EXACTLY the scheduled time.
 * - No deductions or overtime are applied for variations within the configured tolerance.
 */
export function applyTolerance(
  actualTime: string,
  expectedTime: string,
  toleranceMinutes = ENTRY_TOLERANCE_MINUTES
): {
  effectiveTime: string;
  isWithinTolerance: boolean;
  diffMinutes: number; // Positive = extra, Negative = late/early exit
} {
  const actualMin = parseTimeToMinutes(actualTime);
  const expectedMin = parseTimeToMinutes(expectedTime);

  if (actualMin === null || expectedMin === null) {
    return { effectiveTime: actualTime, isWithinTolerance: false, diffMinutes: 0 };
  }

  const diff = actualMin - expectedMin;

  if (Math.abs(diff) <= toleranceMinutes) {
    return {
      effectiveTime: expectedTime,
      isWithinTolerance: true,
      diffMinutes: 0,
    };
  }

  return {
    effectiveTime: actualTime,
    isWithinTolerance: false,
    diffMinutes: diff,
  };
}

/**
 * Identifica os colaboradores com jornada simplificada de 2 batidas diárias ([Entrada 1] e [Saída 1]),
 * aplicável exclusivamente para Danyel Pereira e Thaís Grisoni conforme diretriz institucional.
 */
export function isSimplifiedTwoPunchUser(
  user?: Partial<UserProfile> | null,
  employeeIdentifier?: string
): boolean {
  const target = user || {};
  const name = (target.name || employeeIdentifier || '').trim().toLowerCase();
  const email = (target.email || employeeIdentifier || '').trim().toLowerCase();
  const id = (target.id || employeeIdentifier || '').trim().toLowerCase();

  const isDanyel =
    id === 'usr_1786984807334' ||
    email === 'pereiradanyel4@gmail.com' ||
    name.includes('danyel');

  const isThais =
    id === 'usr_nutri_1' ||
    email === 'thaisgriisoni@gmail.com' ||
    name.includes('thaís grisoni') ||
    name.includes('thais grisoni') ||
    name.includes('thais') ||
    name.includes('thaís');

  return isDanyel || isThais;
}

/**
 * Determina se o colaborador deve utilizar a jornada simplificada de 2 batidas diárias ([Entrada 1] e [Saída 1]).
 * Regra institucional:
 * - Aplicada EXCLUSIVAMENTE para Danyel Pereira e Thaís Grisoni (ou se explicitamente configurada como 'continua_6h').
 * - Todos os demais colaboradores da instituição seguem a regra padrão de 4 batidas diárias (Entrada 1, Saída Almoço, Retorno Almoço, Saída 2).
 */
export function isContinuousShift(
  user?: Partial<UserProfile> | null,
  contractSchedule?: string
): boolean {
  const sched = (contractSchedule || user?.contractSchedule || '').trim();
  const timeMatches = sched
    ? Array.from(sched.matchAll(/\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g))
    : [];
  const hasFourContractTimes = timeMatches.length >= 4;
  let spanMinutes = 0;
  if (timeMatches.length >= 2) {
    const firstM = parseInt(timeMatches[0][1], 10) * 60 + parseInt(timeMatches[0][2], 10);
    const lastIdx = hasFourContractTimes ? 3 : 1;
    const lastM = parseInt(timeMatches[lastIdx][1], 10) * 60 + parseInt(timeMatches[lastIdx][2], 10);
    if (lastM > firstM) spanMinutes = lastM - firstM;
  }

  // Contratos com 4 horários explícitos ou jornada total superior a 6h exigem 4 batidas com intervalo intrajornada
  if (
    hasFourContractTimes ||
    spanMinutes > 360 ||
    (sched &&
      (sched.includes('/') ||
        sched.includes(';') ||
        sched.toLowerCase().includes('alm') ||
        sched.toLowerCase().includes('intervalo')))
  ) {
    return false;
  }

  // 1. Identificação prioritária dos perfis com 2 batidas simplificadas
  if (isSimplifiedTwoPunchUser(user)) {
    return true;
  }

  // 2. Se explicitamente configurado no perfil como 'continua_6h'
  if (user?.workShiftType === 'continua_6h') {
    return true;
  }

  // Regra padrão da instituição para os demais colaboradores: 4 batidas diárias
  return false;
}

/**
 * Checks whether all contractual punch slots are completed for a day
 */
export function isDayShiftComplete(
  record?: Partial<PontoRecord> | null,
  isContinuous = true
): boolean {
  if (!record) return false;
  const e1 = (record.entry1 || '').trim();
  const s1 = (record.exit1 || '').trim();
  const e2 = (record.entry2 || '').trim();
  const s2 = (record.exit2 || '').trim();

  return isContinuous
    ? Boolean(e1 && (s1 || s2))
    : Boolean(e1 && s1 && e2 && s2);
}

/**
 * Identifica se uma data é Dia de Descanso / Não Útil (Sábado, Domingo ou Feriado/Recesso)
 * Conforme CLT e Súmula 146 do TST.
 */
export function checkIsDiaDescanso(
  dateStr?: string,
  recordStatus?: string,
  holidays?: HolidayItem[]
): boolean {
  if (
    recordStatus === 'sabado' ||
    recordStatus === 'domingo' ||
    recordStatus === 'feriado' ||
    recordStatus === 'recesso'
  ) {
    return true;
  }
  if (!dateStr) return false;
  if (isSaturday(dateStr) || isSunday(dateStr) || isWeekend(dateStr)) {
    return true;
  }
  if (holidays && holidays.length > 0 && Boolean(isHolidayOrRecess(dateStr, holidays))) {
    return true;
  }
  return false;
}

export interface DayPontoStatusResult {
  statusKey: string;
  label: string;
  badgeBg: string;
  badgeText: string;
  isShiftComplete: boolean;
  hasPunches: boolean;
  isToday: boolean;
  isPast: boolean;
  tooltip?: string;
}

/**
 * Consolidates the daily occurrence status in the Espelho de Ponto:
 * 
 * 1. Regra de Jornada Em Andamento (Turnos Incompletos):
 *    Para colaboradores com contrato de 2 turnos (duas entradas e duas saídas),
 *    se o dia atual possui batida de entrada/saída do 1º turno, mas a entrada/saída do 2º turno
 *    ainda está em aberto (—), o status da ocorrência deve obrigatoriamente ser EM ANDAMENTO.
 * 
 * 2. Consolidação do Status Final:
 *    O status PRESENÇA NORMAL só deve ser concedido após o encerramento completo de todos os turnos
 *    previstos no contrato do dia (ou após o horário final da jornada com as devidas batidas registradas).
 * 
 * 3. Trabalho em Dias de Descanso / Feriados (CLT):
 *    Se houver batidas registradas em dia de descanso/feriado, atualiza para "TRABALHO EM DIA DE DESCANSO (HE 100%)".
 */
export function getEffectiveStartDate(user?: Partial<UserProfile> | null): string {
  return (user?.startDate || user?.dataAdmissao || '').trim();
}

export function getDayPontoStatus({
  record,
  defaultStatus = 'normal',
  isContinuous,
  dateStr,
  isWeekend = false,
  holidayName,
  referenceDateStr,
  isDiaDescanso: explicitIsDiaDescanso,
  startDate,
  dataAdmissao,
}: {
  record?: Partial<PontoRecord> | null;
  defaultStatus?: string;
  isContinuous: boolean;
  dateStr: string;
  isWeekend?: boolean;
  holidayName?: string;
  referenceDateStr?: string;
  isDiaDescanso?: boolean;
  startDate?: string;
  dataAdmissao?: string;
}): DayPontoStatusResult {
  const todayStr = referenceDateStr || toISODateString(new Date());
  const isToday = dateStr === todayStr;
  const isPast = dateStr < todayStr;
  const status = record?.status || defaultStatus;
  const effectiveStartDate = (startDate || dataAdmissao || '').trim();

  // 0. Proporcionalidade de Início / Admissão: Período anterior à data de início do colaborador
  if ((effectiveStartDate && dateStr < effectiveStartDate) || status === 'pre_admissao' || status === 'nao_admitido') {
    return {
      statusKey: 'pre_admissao',
      label: 'Não Iniciado / Pré-Admissão',
      badgeBg: 'bg-slate-100 border border-slate-200',
      badgeText: 'text-slate-500 font-medium',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: effectiveStartDate
        ? `Anterior à data de início (${formatDateBR(effectiveStartDate)}) — sem exigência de ponto, faltas ou horas negativas`
        : 'Período anterior à data de início contratual do colaborador',
    };
  }

  const e1 = (record?.entry1 || '').trim();
  const s1 = (record?.exit1 || '').trim();
  const e2 = (record?.entry2 || '').trim();
  const s2 = (record?.exit2 || '').trim();
  const hasPunches = Boolean(e1 || s1 || e2 || s2);

  const isSat = isSaturday(dateStr);
  const isSun = isSunday(dateStr);
  const isDiaDescanso = explicitIsDiaDescanso !== undefined
    ? explicitIsDiaDescanso
    : (isWeekend || isSat || isSun || Boolean(holidayName) || defaultStatus === 'sabado' || defaultStatus === 'domingo' || defaultStatus === 'feriado' || defaultStatus === 'recesso' || status === 'sabado' || status === 'domingo' || status === 'feriado' || status === 'recesso');

  // =========================================================================
  // REGRAS CLT PARA DIAS NÃO ÚTEIS / DESCANSO (SÁBADO, DOMINGO, FERIADO, RECESSO)
  // =========================================================================
  if (isDiaDescanso) {
    // 3. Com Registro (> 0h trabalhadas):
    if (hasPunches) {
      return {
        statusKey: 'trabalho_descanso_he100',
        label: 'TRABALHO EM DIA DE DESCANSO (HE 100%)',
        badgeBg: 'bg-purple-100 border border-purple-300',
        badgeText: 'text-purple-900',
        isShiftComplete: true,
        hasPunches: true,
        isToday,
        isPast,
        tooltip: 'Trabalho em dia de descanso / feriado remunerado com 100% de adicional extraordinário (Art. 70 CLT / Súmula 146 TST)',
      };
    }

    // Sem Registro (0h trabalhadas): Mantenha o status informativo de descanso
    if (status === 'feriado' || (!status || status === 'normal') && holidayName) {
      return {
        statusKey: 'feriado',
        label: holidayName ? `FERIADO — ${holidayName.toUpperCase()}` : 'FERIADO NACIONAL',
        badgeBg: 'bg-emerald-100',
        badgeText: 'text-emerald-800',
        isShiftComplete: true,
        hasPunches: false,
        isToday,
        isPast,
        tooltip: holidayName ? `Feriado: ${holidayName} (Abonado)` : 'Feriado Nacional Pago (Abonado)',
      };
    }

    if (status === 'recesso') {
      return {
        statusKey: 'recesso',
        label: holidayName ? `RECESSO — ${holidayName.toUpperCase()}` : 'RECESSO ESCOLAR',
        badgeBg: 'bg-teal-100',
        badgeText: 'text-teal-800',
        isShiftComplete: true,
        hasPunches: false,
        isToday,
        isPast,
        tooltip: holidayName ? `Recesso: ${holidayName} (Abonado)` : 'Recesso Escolar Pago (Abonado)',
      };
    }

    if (isSun || status === 'domingo') {
      return {
        statusKey: 'domingo',
        label: 'DOMINGO (DSR)',
        badgeBg: 'bg-slate-100',
        badgeText: 'text-slate-600',
        isShiftComplete: true,
        hasPunches: false,
        isToday,
        isPast,
        tooltip: 'Descanso Semanal Remunerado (DSR - CLT Art. 67)',
      };
    }

    return {
      statusKey: 'sabado',
      label: 'SÁBADO',
      badgeBg: 'bg-slate-100',
      badgeText: 'text-slate-600',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: 'Sábado — Descanso Semanal',
    };
  }

  // DIAS ÚTEIS NORMAIS
  if (status === 'feriado') {
    return {
      statusKey: 'feriado',
      label: 'FERIADO PAGO',
      badgeBg: 'bg-emerald-100',
      badgeText: 'text-emerald-800',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: holidayName ? `Feriado: ${holidayName}` : 'Feriado Pago (Abonado)',
    };
  }

  if (status === 'recesso') {
    return {
      statusKey: 'recesso',
      label: 'RECESSO PAGO',
      badgeBg: 'bg-teal-100',
      badgeText: 'text-teal-800',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: holidayName ? `Recesso: ${holidayName}` : 'Recesso Escolar Pago (Abonado)',
    };
  }

  if (
    status === 'falta_injustificada' ||
    status === 'Falta Não Abonada (Descontar 1 Diária)' ||
    status === 'falta_nao_abonada'
  ) {
    const isNaoAbonada = status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada';
    return {
      statusKey: 'falta_injustificada',
      label: isNaoAbonada ? 'FALTA NÃO ABONADA (-1D)' : 'FALTA (-1D)',
      badgeBg: 'bg-rose-600',
      badgeText: 'text-white font-black shadow-sm',
      isShiftComplete: false,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: 'Falta Não Abonada (Descontar 1 Diária)',
    };
  }

  if (status === 'falta_justificada' || status === 'atestado') {
    return {
      statusKey: status,
      label: status === 'atestado' ? 'ATESTADO' : 'JUSTIFICADA',
      badgeBg: 'bg-indigo-100',
      badgeText: 'text-indigo-800',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: status === 'atestado' ? 'Atestado Médico Abonado' : 'Falta Justificada Abonada',
    };
  }

  if (status === 'compensado') {
    return {
      statusKey: 'compensado',
      label: 'COMPENSADO',
      badgeBg: 'bg-purple-100',
      badgeText: 'text-purple-800',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: 'Horas ou dia compensado em banco de horas',
    };
  }

  if (status === 'dispensado') {
    return {
      statusKey: 'dispensado',
      label: 'DISPENSADO',
      badgeBg: 'bg-blue-100',
      badgeText: 'text-blue-800',
      isShiftComplete: true,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: 'Dispensado(a) pela coordenação',
    };
  }

  // Working day (status === 'normal')
  const isShiftComplete = isContinuous
    ? Boolean(e1 && (s2 || s1))
    : Boolean(e1 && s1 && e2 && s2);

  if (!hasPunches) {
    if (isWeekend) {
      return {
        statusKey: 'weekend',
        label: '—',
        badgeBg: 'bg-slate-100',
        badgeText: 'text-slate-400',
        isShiftComplete: false,
        hasPunches: false,
        isToday,
        isPast,
      };
    }
    return {
      statusKey: 'a_realizar',
      label: 'A Realizar',
      badgeBg: 'bg-slate-100',
      badgeText: 'text-slate-500',
      isShiftComplete: false,
      hasPunches: false,
      isToday,
      isPast,
      tooltip: isToday ? 'Aguardando 1ª batida de entrada do dia' : (isPast ? 'Sem registros' : 'Previsto em calendário'),
    };
  }

  // Has punches registered
  if (isShiftComplete) {
    return {
      statusKey: 'presenca_normal',
      label: 'PRESENÇA NORMAL',
      badgeBg: 'bg-emerald-100',
      badgeText: 'text-emerald-800',
      isShiftComplete: true,
      hasPunches: true,
      isToday,
      isPast,
      tooltip: isContinuous
        ? 'Jornada contínua concluída com sucesso (Entrada e Saída registradas)'
        : 'Todos os turnos contratuais concluídos com sucesso (1º e 2º turnos encerrados)',
    };
  }

  // Incomplete punches:
  if (isToday) {
    return {
      statusKey: 'em_andamento',
      label: 'EM ANDAMENTO',
      badgeBg: 'bg-amber-100',
      badgeText: 'text-amber-800',
      isShiftComplete: false,
      hasPunches: true,
      isToday: true,
      isPast: false,
      tooltip: !isContinuous
        ? (e1 && s1 && !e2
            ? '1º turno concluído, 2º turno ainda em aberto (Em Andamento)'
            : (e1 && s1 && e2 && !s2
                ? '2º turno em andamento (aguardando saída final)'
                : '1º turno em andamento (aguardando saída almoço)'))
        : 'Jornada contínua em andamento (aguardando saída final)',
    };
  }

  // Past day with incomplete punches:
  const isSecondTurnMissing = !isContinuous && e1 && s1 && (!e2 || !s2);
  return {
    statusKey: isSecondTurnMissing ? 'turno_incompleto' : 'pendente_saida',
    label: isSecondTurnMissing ? 'TURNO INCOMPLETO' : 'PENDENTE SAÍDA',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-800',
    isShiftComplete: false,
    hasPunches: true,
    isToday: false,
    isPast: true,
    tooltip: isSecondTurnMissing
      ? '1º turno foi registrado, mas o 2º turno ficou em aberto ou pendente'
      : 'Batida de saída pendente no encerramento da jornada',
  };
}

export interface DayWorkedMinutesResult {
  workedMinutes: number;
  overtimeMinutes: number; // total de minutos extras (50% + 100%)
  overtime50Minutes: number; // minutos extras a 50% (dias úteis normais)
  overtime100Minutes: number; // minutos extras a 100% (dias de descanso / feriados)
  missingMinutes: number;
  effectiveSummary: string;
  isDiaDescanso: boolean;
  isDiaDescansoTrabalhado: boolean;
  expectedDailyMinutes: number;
}

/**
 * Calculates total worked minutes for a single day record and identifies overtime/missing minutes.
 * 
 * Regra CLT para Dias de Descanso (Sábado, Domingo, Feriado/Recesso):
 * 1. isDiaDescanso === true: carga esperada é 0h00min.
 * 2. Garantia Anti-Saldo Negativo: missingMinutes é SEMPRE 0 (zero débito/atraso/falta).
 * 3. Se houver trabalho (> 0h): 100% do tempo trabalhado vai para HE 100%.
 */
export function calculateDayWorkedMinutes(
  record?: Partial<PontoRecord> | null,
  contractSchedule = '11:40 - 17:40',
  toleranceMinutes = ENTRY_TOLERANCE_MINUTES,
  explicitDailyMinutes?: number,
  isDiaDescansoParam?: boolean,
  holidays?: HolidayItem[],
  user?: Partial<UserProfile> | null,
  explicitStartDate?: string,
  exitToleranceMinutes = EXIT_TOLERANCE_MINUTES
): DayWorkedMinutesResult {
  if (!record) {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      overtime50Minutes: 0,
      overtime100Minutes: 0,
      missingMinutes: 0,
      effectiveSummary: '',
      isDiaDescanso: false,
      isDiaDescansoTrabalhado: false,
      expectedDailyMinutes: 0,
    };
  }

  const recStatus = record.status || 'normal';
  const dateStr = record.date;
  const effectiveStartDate = (explicitStartDate || user?.startDate || user?.dataAdmissao || '').trim();

  // 0. Dias anteriores à Data de Início / Admissão (Pré-Admissão): zero horas esperadas, zero trabalhadas, zero faltas/atrasos
  if (
    (effectiveStartDate && dateStr && dateStr < effectiveStartDate) ||
    recStatus === 'pre_admissao' ||
    recStatus === 'nao_admitido'
  ) {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      overtime50Minutes: 0,
      overtime100Minutes: 0,
      missingMinutes: 0,
      effectiveSummary: 'Não Iniciado / Pré-Admissão',
      isDiaDescanso: false,
      isDiaDescansoTrabalhado: false,
      expectedDailyMinutes: 0,
    };
  }

  const isDiaDescanso = isDiaDescansoParam !== undefined
    ? isDiaDescansoParam
    : checkIsDiaDescanso(dateStr, recStatus, holidays);

  // 1. Dias com afastamento / atestado / justificada / compensação sem batidas
  if (
    recStatus === 'falta_justificada' ||
    recStatus === 'atestado' ||
    recStatus === 'compensado'
  ) {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      overtime50Minutes: 0,
      overtime100Minutes: 0,
      missingMinutes: 0,
      effectiveSummary: recStatus === 'atestado' ? 'Atestado Médico Abonado' : 'Falta Justificada Abonada',
      isDiaDescanso,
      isDiaDescansoTrabalhado: false,
      expectedDailyMinutes: 0,
    };
  }

  const e1 = parseTimeToMinutes(record.entry1);
  const s1 = parseTimeToMinutes(record.exit1);
  const e2 = parseTimeToMinutes(record.entry2);
  const s2 = parseTimeToMinutes(record.exit2);

  const hasAnyPunch = e1 !== null || s1 !== null || e2 !== null || s2 !== null;

  // =========================================================================
  // REGRA CLT PARA DIAS NÃO ÚTEIS / DESCANSO (SÁBADOS, DOMINGOS E FERIADOS/RECESSOS)
  // =========================================================================
  if (isDiaDescanso) {
    // 2. Carga Horária Esperada Zero (0h00min)
    const expectedDailyMinutes = 0;

    // Se NÃO houver registros de batida (0h trabalhadas):
    if (!hasAnyPunch) {
      return {
        workedMinutes: 0,
        overtimeMinutes: 0,
        overtime50Minutes: 0,
        overtime100Minutes: 0,
        missingMinutes: 0, // Garantia Anti-Saldo Negativo: zero débito, zero atraso
        effectiveSummary: 'Dia de Descanso (0h00min contratual)',
        isDiaDescanso: true,
        isDiaDescansoTrabalhado: false,
        expectedDailyMinutes: 0,
      };
    }

    // Se HOUVER registros de batida (> 0h trabalhadas):
    // Apura o tempo efetivamente trabalhado
    let period1 = 0;
    let period2 = 0;

    // Período 1:
    if (e1 !== null && s1 !== null) {
      period1 = Math.max(0, s1 - e1);
    } else if (e1 !== null && s2 !== null && s1 === null && e2 === null) {
      period1 = Math.max(0, s2 - e1);
    }

    // Período 2:
    if (e2 !== null && s2 !== null) {
      period2 = Math.max(0, s2 - e2);
    }

    const totalWorked = period1 + period2;

    if (totalWorked <= 0) {
      return {
        workedMinutes: 0,
        overtimeMinutes: 0,
        overtime50Minutes: 0,
        overtime100Minutes: 0,
        missingMinutes: 0, // Garantia Anti-Saldo Negativo
        effectiveSummary: 'Dia de Descanso (0h00min contratual)',
        isDiaDescanso: true,
        isDiaDescansoTrabalhado: false,
        expectedDailyMinutes: 0,
      };
    }

    // 3. Cálculo e Alocação de Hora Extra 100%:
    // 100% do tempo efetivamente trabalhado é direcionado para a coluna de Horas Extras a 100%
    return {
      workedMinutes: totalWorked,
      overtimeMinutes: totalWorked,
      overtime50Minutes: 0,
      overtime100Minutes: totalWorked, // 100% do tempo trabalhado vai para HE 100%
      missingMinutes: 0, // Garantia Anti-Saldo Negativo: NUNCA gera saldo negativo
      effectiveSummary: `${formatMinutesToHoursAndMinutes(totalWorked)} (HE 100% - Trabalho em Descanso)`,
      isDiaDescanso: true,
      isDiaDescansoTrabalhado: true,
      expectedDailyMinutes: 0,
    };
  }

  // =========================================================================
  // DIA ÚTIL REGULAR (SEGUNDA A SEXTA NÃO FERIADO)
  // =========================================================================
  const { startMinutes: expStart, endMinutes: expEnd, dailyHours, dailyHoursFormatted, workedMinutes: parsedSchedMinutes } = parseContractSchedule(contractSchedule);
  const expectedDailyMinutes = (explicitDailyMinutes !== undefined && explicitDailyMinutes > 0)
    ? explicitDailyMinutes
    : (parsedSchedMinutes > 0 ? parsedSchedMinutes : Math.round(dailyHours * 60));

  if (
    recStatus === 'falta_injustificada' ||
    recStatus === 'Falta Não Abonada (Descontar 1 Diária)' ||
    recStatus === 'falta_nao_abonada'
  ) {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      overtime50Minutes: 0,
      overtime100Minutes: 0,
      missingMinutes: expectedDailyMinutes,
      effectiveSummary: recStatus === 'Falta Não Abonada (Descontar 1 Diária)' || recStatus === 'falta_nao_abonada'
        ? 'Falta Não Abonada (Descontar 1 Diária)'
        : 'Falta Injustificada',
      isDiaDescanso: false,
      isDiaDescansoTrabalhado: false,
      expectedDailyMinutes,
    };
  }

  let period1 = 0;
  let period2 = 0;

  const isSimplified = isSimplifiedTwoPunchUser(user, record?.userName || record?.userId);
  const continuous = isSimplified || isContinuousShift(user, contractSchedule);

  if (continuous) {
    if (e1 !== null && (s1 !== null || s2 !== null)) {
      const punchOut = s1 !== null ? s1 : s2!;
      // Para Danyel Pereira e Thaís Grisoni, o cálculo diário considera a diferença direta entre [Saída 1] e [Entrada 1]
      if (isSimplified) {
        period1 = Math.max(0, punchOut - e1);
      } else {
        const startDiff = e1 - expStart;
        const effectiveStart = Math.abs(startDiff) <= toleranceMinutes ? expStart : e1;

        const endDiff = punchOut - expEnd;
        const effectiveEnd = Math.abs(endDiff) <= exitToleranceMinutes ? expEnd : punchOut;

        period1 = Math.max(0, effectiveEnd - effectiveStart);
      }
    }
  } else {
    const timeRegex = /\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g;
    const matches = Array.from(contractSchedule.matchAll(timeRegex));
    let t1Start = expStart;
    let t1End = expStart + 240;
    let t2Start = expStart + 300;
    let t2End = expEnd;

    if (matches.length >= 4) {
      t1Start = (parseInt(matches[0][1], 10) * 60) + parseInt(matches[0][2], 10);
      t1End = (parseInt(matches[1][1], 10) * 60) + parseInt(matches[1][2], 10);
      t2Start = (parseInt(matches[2][1], 10) * 60) + parseInt(matches[2][2], 10);
      t2End = (parseInt(matches[3][1], 10) * 60) + parseInt(matches[3][2], 10);
    }

    if (e1 !== null && s1 !== null) {
      const startDiff1 = e1 - t1Start;
      const effE1 = Math.abs(startDiff1) <= toleranceMinutes ? t1Start : e1;
      const endDiff1 = s1 - t1End;
      const effS1 = Math.abs(endDiff1) <= toleranceMinutes ? t1End : s1;
      period1 = Math.max(0, effS1 - effE1);
    }

    if (e2 !== null && s2 !== null) {
      const startDiff2 = e2 - t2Start;
      const effE2 = Math.abs(startDiff2) <= toleranceMinutes ? t2Start : e2;
      const endDiff2 = s2 - t2End;
      const effS2 = Math.abs(endDiff2) <= exitToleranceMinutes ? t2End : s2;
      period2 = Math.max(0, effS2 - effE2);
    }

    if (period1 === 0 && period2 === 0 && e1 !== null && s2 !== null && s1 === null && e2 === null) {
      const startDiff = e1 - expStart;
      const effStart = Math.abs(startDiff) <= toleranceMinutes ? expStart : e1;
      const endDiff = s2 - expEnd;
      const effEnd = Math.abs(endDiff) <= exitToleranceMinutes ? expEnd : s2;
      period1 = Math.max(0, effEnd - effStart);
    }
  }

  let totalWorked = period1 + period2;
  if (totalWorked === 0) {
    return {
      workedMinutes: 0,
      overtimeMinutes: 0,
      overtime50Minutes: 0,
      overtime100Minutes: 0,
      missingMinutes: 0,
      effectiveSummary: '',
      isDiaDescanso: false,
      isDiaDescansoTrabalhado: false,
      expectedDailyMinutes,
    };
  }

  if (Math.abs(totalWorked - expectedDailyMinutes) <= toleranceMinutes) {
    totalWorked = expectedDailyMinutes;
  }

  const overtime50Minutes = totalWorked > expectedDailyMinutes ? totalWorked - expectedDailyMinutes : 0;
  const missingMinutes = totalWorked < expectedDailyMinutes ? expectedDailyMinutes - totalWorked : 0;

  return {
    workedMinutes: totalWorked,
    overtimeMinutes: overtime50Minutes,
    overtime50Minutes,
    overtime100Minutes: 0,
    missingMinutes,
    effectiveSummary: `${formatMinutesToHoursAndMinutes(totalWorked)} (${dailyHoursFormatted || formatMinutesToHoursAndMinutes(expectedDailyMinutes)} contratual)`,
    isDiaDescanso: false,
    isDiaDescansoTrabalhado: false,
    expectedDailyMinutes,
  };
}

/**
 * Calculates worked hours for a single day record (Portuguese alias for calculateDayWorkedMinutes).
 */
export function calcularHorasDia(
  record?: Partial<PontoRecord> | null,
  contractSchedule = '11:40 - 17:40',
  toleranceMinutes = ENTRY_TOLERANCE_MINUTES,
  explicitDailyMinutes?: number,
  isDiaDescansoParam?: boolean,
  holidays?: HolidayItem[],
  user?: Partial<UserProfile> | null,
  explicitStartDate?: string,
  exitToleranceMinutes = EXIT_TOLERANCE_MINUTES
): DayWorkedMinutesResult {
  return calculateDayWorkedMinutes(
    record,
    contractSchedule,
    toleranceMinutes,
    explicitDailyMinutes,
    isDiaDescansoParam,
    holidays,
    user,
    explicitStartDate,
    exitToleranceMinutes
  );
}

/**
 * Sequential and deterministic punch processing logic.
 *
 * Standard shift (4 punches):
 * 1. If ENTRADA 1 is empty -> records in entry1
 * 2. If ENTRADA 1 is filled & SAÍDA 1 is empty -> records in exit1 (Saída Almoço)
 * 3. If SAÍDA 1 is filled & ENTRADA 2 is empty -> records in entry2 (Retorno Almoço)
 * 4. If ENTRADA 2 is filled & SAÍDA 2 is empty -> records in exit2 (Saída Final)
 * 5. If all 4 are filled -> blocks overwrite and returns warning
 *
 * Continuous 6h shift (2 punches):
 * 1. 1st punch -> records in entry1
 * 2. 2nd punch -> records in exit2 (skipping intermediate lunch intervals)
 * 3. If both are filled -> blocks overwrite and returns warning
 */
export function processSequentialPunch({
  existingRecord,
  userId,
  userName,
  dateStr,
  monthKey,
  dayNumber,
  currentTime,
  isContinuousShift,
  contractSchedule = '11:40 - 17:40',
  toleranceMinutes = ENTRY_TOLERANCE_MINUTES,
  exitToleranceMinutes = EXIT_TOLERANCE_MINUTES,
  updatedByName = 'Sistema',
}: {
  existingRecord?: PontoRecord | null;
  userId: string;
  userName: string;
  dateStr: string;
  monthKey: string;
  dayNumber: number;
  currentTime: string;
  isContinuousShift: boolean;
  contractSchedule?: string;
  toleranceMinutes?: number;
  exitToleranceMinutes?: number;
  updatedByName?: string;
}): {
  success: boolean;
  error?: string;
  slotName?: string;
  slotKey?: 'entry1' | 'exit1' | 'entry2' | 'exit2';
  updatedRecord?: PontoRecord;
  calculatedHours?: ReturnType<typeof calculateDayWorkedMinutes>;
} {
  const nowIso = new Date().toISOString();
  const { start, end } = parseContractSchedule(contractSchedule);
  const startTol = applyTolerance(currentTime, start, toleranceMinutes);
  const endTol = applyTolerance(currentTime, end, exitToleranceMinutes);

  let updatedRecord: PontoRecord;
  let slotName = '';
  let slotKey: 'entry1' | 'exit1' | 'entry2' | 'exit2';

  // 1. Extração das marcas existentes com compatibilidade para camelCase e snake_case
  const e1 = (existingRecord?.entry1 || existingRecord?.entrada_1 || '').trim();
  const s1 = (existingRecord?.exit1 || existingRecord?.saida_1 || '').trim();
  const e2 = (existingRecord?.entry2 || existingRecord?.entrada_2 || '').trim();
  const s2 = (existingRecord?.exit2 || existingRecord?.saida_2 || '').trim();

  const currentMinutes = parseTimeToMinutes(currentTime);
  if (currentMinutes === null) {
    return {
      success: false,
      error: `Formato de horário inválido: "${currentTime}". Esperado HH:mm.`,
    };
  }

  // 2. Alocação Sequencial Determinística dos 4 Slots Diários com Trava Anti-Sobrescrita:
  // • Batida 1 -> Atribua estritamente a entrada_1.
  // • Batida 2 -> Atribua estritamente a saida_1 (validando que o horário seja maior que entrada_1).
  // • Batida 3 -> Atribua estritamente a entrada_2 (validando que o horário seja maior que saida_1).
  // • Batida 4 -> Atribua estritamente a saida_2 (validando que o horário seja maior que entrada_2).
  if (!e1) {
    slotKey = 'entry1';
    slotName = 'Entrada 1 (Início da Jornada)';
    const effectivePunch = startTol.isWithinTolerance ? start : currentTime;
    updatedRecord = {
      id: existingRecord?.id || `${userId}_${dateStr}`,
      userId,
      userName,
      date: dateStr,
      monthKey,
      dayNumber,
      entry1: effectivePunch,
      exit1: s1,
      entry2: e2,
      exit2: s2,
      entrada_1: effectivePunch,
      saida_1: s1,
      entrada_2: e2,
      saida_2: s2,
      status: existingRecord?.status || 'normal',
      createdAt: existingRecord?.createdAt || nowIso,
      updatedAt: nowIso,
      updatedBy: updatedByName,
    };
  } else if (!s1) {
    slotKey = 'exit1';
    slotName = 'Saída 1 (Saída Intervalo/Almoço)';
    updatedRecord = {
      ...(existingRecord || {
        id: `${userId}_${dateStr}`,
        userId,
        userName,
        date: dateStr,
        monthKey,
        dayNumber,
        status: 'normal',
        createdAt: nowIso,
      }),
      entry1: e1,
      exit1: currentTime,
      entry2: e2,
      exit2: s2,
      entrada_1: e1,
      saida_1: currentTime,
      entrada_2: e2,
      saida_2: s2,
      status: 'normal',
      updatedAt: nowIso,
      updatedBy: updatedByName,
    };
  } else if (!e2) {
    slotKey = 'entry2';
    slotName = 'Entrada 2 (Retorno Intervalo/Almoço)';
    updatedRecord = {
      ...(existingRecord || {
        id: `${userId}_${dateStr}`,
        userId,
        userName,
        date: dateStr,
        monthKey,
        dayNumber,
        status: 'normal',
        createdAt: nowIso,
      }),
      entry1: e1,
      exit1: s1,
      entry2: currentTime,
      exit2: s2,
      entrada_1: e1,
      saida_1: s1,
      entrada_2: currentTime,
      saida_2: s2,
      status: 'normal',
      updatedAt: nowIso,
      updatedBy: updatedByName,
    };
  } else {
    slotKey = 'exit2';
    slotName = 'Saída 2 (Saída Final da Jornada)';
    const effectivePunch = endTol.isWithinTolerance ? end : currentTime;
    updatedRecord = {
      ...(existingRecord || {
        id: `${userId}_${dateStr}`,
        userId,
        userName,
        date: dateStr,
        monthKey,
        dayNumber,
        status: 'normal',
        createdAt: nowIso,
      }),
      entry1: e1,
      exit1: s1,
      entry2: e2,
      exit2: effectivePunch,
      entrada_1: e1,
      saida_1: s1,
      entrada_2: e2,
      saida_2: effectivePunch,
      status: 'normal',
      updatedAt: nowIso,
      updatedBy: updatedByName,
    };
  }

  // Recalculate daily worked hours immediately
  const calculatedHours = calcularHorasDia(updatedRecord, contractSchedule, toleranceMinutes, undefined, undefined, undefined, undefined, undefined, exitToleranceMinutes);

  return {
    success: true,
    slotName,
    slotKey,
    updatedRecord,
    calculatedHours,
  };
}

/**
 * Calculates complete financial breakdown for the monthly closing
 * Jornada Padrão: 220h divisor, carga diária de 8,8h (8h48min = 528min),
 * horas extras 50%, e Ajuda de Custo fixa mensal de R$ 150,00 não salarial.
 */
export function calculateMonthlyPontoFinancials({
  records,
  holidays,
  year,
  month,
  regimeTrabalho = 'mensalista',
  valorHoraAula,
  duracaoAulaMinutos = DURACAO_AULA_PADRAO_MINUTOS,
  customTotalAulas,
  baseSalary = 1200,
  divisorHours = DIVISOR_MENSAL_PADRAO,
  divisorDays = 30,
  contractDailyHours = CARGA_DIARIA_PADRAO_HORAS,
  contractDailyMinutes,
  contractDailyHoursFormatted,
  contractSchedule = '11:40 - 17:40',
  ajudaDeCusto = 0,
  extraHoursRateMultiplier = FATOR_HORA_EXTRA_50,
  manualAddition = 0,
  manualDiscount = 0,
  startDate,
  dataAdmissao,
  customFolhaHorista,
}: {
  records: PontoRecord[];
  holidays: HolidayItem[];
  year: number;
  month: number; // 1-12
  regimeTrabalho?: RegimeTrabalho;
  valorHoraAula?: number;
  duracaoAulaMinutos?: number;
  customTotalAulas?: number;
  customFolhaHorista?: FolhaApuracaoProfessorHoristaResult;
  baseSalary?: number;
  divisorHours?: number;
  divisorDays?: number;
  contractDailyHours?: number;
  contractDailyMinutes?: number;
  contractDailyHoursFormatted?: string;
  contractSchedule?: string;
  ajudaDeCusto?: number;
  extraHoursRateMultiplier?: number;
  manualAddition?: number;
  manualDiscount?: number;
  startDate?: string;
  dataAdmissao?: string;
}): {
  regimeTrabalho: RegimeTrabalho;
  valorHoraAula?: number;
  duracaoAulaMinutos?: number;
  totalAulas?: number;
  aulasSemanaisGrade?: number;
  aulasMensaisContratadas?: number;
  totalAulasCumpridasGrade?: number;
  totalAulasExtras?: number;
  totalHorasExtrasGeral?: number;
  folhaHoristaResult?: FolhaApuracaoProfessorHoristaResult;
  aulasNaoMinistradas?: number;
  salarioAulas?: number;
  horaAtividade?: number;
  dsr?: number;
  baseSalary: number;
  fullBaseSalary: number;
  isProportionalStartMonth: boolean;
  eligibleCalendarDays: number;
  totalDaysInMonth: number;
  divisorHours: number;
  divisorDays: number;
  contractDailyHours: number;
  contractDailyMinutes: number;
  contractDailyHoursFormatted: string;
  diariaRate: number;
  hourlyRate: number;
  minuteRate: number;
  ajudaDeCusto: number;
  extraHoursRateMultiplier: number;
  unjustifiedAbsencesCount: number;
  unjustifiedAbsencesDiscount: number;
  totalWorkedMinutes: number;
  totalWorkedFormatted: string;
  totalExtraMinutes: number;
  extraHoursDecimal: number;
  extraHoursFormatted: string;
  extraHoursAmount: number;
  totalExtraMinutes50: number;
  extraHours50Decimal: number;
  extraHours50Formatted: string;
  extraHours50Amount: number;
  totalExtraMinutes100: number;
  extraHours100Decimal: number;
  extraHours100Formatted: string;
  extraHours100Amount: number;
  restDaysWorkedCount: number;
  totalMissingMinutes: number;
  missingHoursFormatted: string;
  missingHoursDiscount: number;
  paidHolidaysCount: number;
  paidRecessDaysCount: number;
  workedDaysCount: number;
  expectedWorkDaysCount: number;
  expectedWorkedMinutes: number;
  expectedWorkedFormatted: string;
  saldoMinutes: number;
  saldoFormatted: string;
  isFullMonthBeforeStartDate: boolean;
  effectiveStartDate?: string;
  manualAddition: number;
  manualDiscount: number;
  totalDescontos: number;
  subtotalSalarial: number;
  netTotal: number;
} {
  const effectiveStartDate = (startDate || dataAdmissao || '').trim();
  const isProfessor = regimeTrabalho === 'professor_horista';
  const safeValorHoraAula = Math.max(0, Number(valorHoraAula) || 0);
  const safeDuracaoAula = Number(duracaoAulaMinutos) > 0 ? Number(duracaoAulaMinutos) : DURACAO_AULA_PADRAO_MINUTOS;

  const safeBase = (baseSalary !== undefined && baseSalary !== null && !isNaN(Number(baseSalary)))
    ? Math.max(0, Number(baseSalary))
    : 1200;

  // Divisor contratual mensal padrão: 220 horas
  const safeDivisorHours = (divisorHours !== undefined && Number(divisorHours) > 0)
    ? Number(divisorHours)
    : DIVISOR_MENSAL_PADRAO;

  const safeDivisorDays = Number(divisorDays) > 0 ? Number(divisorDays) : 30;

  // Carga diária padrão: 8,8 horas (528 minutos)
  const safeMinutes = (contractDailyMinutes !== undefined && Number(contractDailyMinutes) > 0)
    ? Number(contractDailyMinutes)
    : (Number(contractDailyHours) > 0 ? Math.round(Number(contractDailyHours) * 60) : CARGA_DIARIA_PADRAO_MINUTOS);

  const safeHours = safeMinutes / 60;
  const formattedContractHours = contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(safeMinutes);

  // Valor da Hora: Salário Base / 220 (ou divisor horas contratual) ou Valor da Hora-Aula se professor
  const hourlyRate = isProfessor
    ? safeValorHoraAula
    : safeBase / safeDivisorHours;
  const minuteRate = hourlyRate / 60;

  // Diária: computada com base na carga diária (ex: 8,8h = 528min)
  const diariaRate = safeHours * hourlyRate;

  // Ajuda de Custo: (não salarial / não indenizatória)
  const safeAjudaDeCusto = (ajudaDeCusto !== undefined && ajudaDeCusto !== null)
    ? Math.max(0, Number(ajudaDeCusto))
    : 0;

  const safeExtraMultiplier = (extraHoursRateMultiplier !== undefined && Number(extraHoursRateMultiplier) > 0)
    ? Number(extraHoursRateMultiplier)
    : FATOR_HORA_EXTRA_50;

  let unjustifiedAbsencesCount = 0;
  let totalWorkedMinutes = 0;
  let totalExtraMinutes = 0;
  let totalExtraMinutes50 = 0;
  let totalExtraMinutes100 = 0;
  let totalMissingMinutes = 0;
  let paidHolidaysCount = 0;
  let paidRecessDaysCount = 0;
  let workedDaysCount = 0;
  let restDaysWorkedCount = 0;

  const monthStr = String(month).padStart(2, '0');
  const monthKey = `${year}-${monthStr}`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthStartStr = `${monthKey}-01`;
  const monthEndStr = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;
  const isFullMonthBeforeStartDate = Boolean(effectiveStartDate && monthEndStr < effectiveStartDate);

  // Proporcionalidade automática da Bolsa / Salário Base para Mensalistas / Estagiários no mês de admissão
  let isProportionalStartMonth = false;
  let eligibleCalendarDays = daysInMonth;
  let effectiveMensalistaBaseSalary = safeBase;

  if (isFullMonthBeforeStartDate) {
    eligibleCalendarDays = 0;
    effectiveMensalistaBaseSalary = 0;
  } else if (effectiveStartDate && effectiveStartDate > monthStartStr && effectiveStartDate <= monthEndStr) {
    const startDayParsed = Number(effectiveStartDate.split('-')[2]);
    if (!isNaN(startDayParsed) && startDayParsed >= 2 && startDayParsed <= daysInMonth) {
      isProportionalStartMonth = true;
      eligibleCalendarDays = daysInMonth - startDayParsed + 1;
      effectiveMensalistaBaseSalary = Math.round((safeBase * (eligibleCalendarDays / daysInMonth)) * 100) / 100;
    }
  }

  // Dias Úteis Previstos e Horas Previstas exclusivamente a partir de effectiveStartDate
  let expectedWorkDaysCount = 0;
  for (let dNum = 1; dNum <= daysInMonth; dNum++) {
    const dStr = `${monthKey}-${String(dNum).padStart(2, '0')}`;
    if (effectiveStartDate && dStr < effectiveStartDate) {
      continue;
    }
    if (!checkIsDiaDescanso(dStr, 'normal', holidays)) {
      expectedWorkDaysCount++;
    }
  }
  const expectedWorkedMinutes = expectedWorkDaysCount * safeMinutes;
  const expectedWorkedFormatted = formatMinutesToHoursAndMinutes(expectedWorkedMinutes);

  (records || []).forEach((rec) => {
    if (!rec || !rec.date || !rec.date.startsWith(monthKey)) return;

    const recStatus = rec.status || 'normal';

    // Se o dia for anterior à data de início/admissão do colaborador, desconsidera totalmente
    if ((effectiveStartDate && rec.date < effectiveStartDate) || recStatus === 'pre_admissao' || recStatus === 'nao_admitido') {
      return;
    }
    const isDiaDescanso = checkIsDiaDescanso(rec.date, recStatus, holidays);
    const dayCalc = calculateDayWorkedMinutes(rec, contractSchedule, 5, safeMinutes, isDiaDescanso, holidays, null, effectiveStartDate);

    if (isDiaDescanso) {
      // REGRA CLT PARA DIAS NÃO ÚTEIS / DESCANSO (SÁBADO, DOMINGO, FERIADO, RECESSO)
      const hasAnyPunch = Boolean(rec.entry1 || rec.entry2 || rec.exit1 || rec.exit2);
      if (hasAnyPunch && dayCalc.workedMinutes > 0) {
        workedDaysCount++;
        restDaysWorkedCount++;
        totalWorkedMinutes += dayCalc.workedMinutes;
        totalExtraMinutes100 += dayCalc.overtime100Minutes; // 100% do tempo trabalhado vai para HE 100%
        totalExtraMinutes += dayCalc.overtime100Minutes;
        // missingMinutes é 0 (Garantia Anti-Saldo Negativo)
      } else {
        const holItem = isHolidayOrRecess(rec.date, holidays);
        if (recStatus === 'recesso' || holItem?.type === 'recesso') {
          paidRecessDaysCount++;
        } else if (recStatus === 'feriado' || holItem) {
          paidHolidaysCount++;
        }
      }
    } else {
      if (
        recStatus === 'falta_injustificada' ||
        recStatus === 'Falta Não Abonada (Descontar 1 Diária)' ||
        recStatus === 'falta_nao_abonada'
      ) {
        unjustifiedAbsencesCount++;
      } else if (recStatus === 'feriado') {
        paidHolidaysCount++;
      } else if (recStatus === 'recesso') {
        paidRecessDaysCount++;
      } else if (recStatus === 'normal') {
        if (rec.entry1 || rec.entry2) {
          workedDaysCount++;
        }
        totalWorkedMinutes += dayCalc.workedMinutes;
        totalExtraMinutes50 += dayCalc.overtime50Minutes;
        totalExtraMinutes += dayCalc.overtime50Minutes;

        // Only deduct missing minutes on days where the employee worked partially or has unpunched hours
        // (Full day unjustified absences are already counted in unjustifiedAbsencesCount)
        const isShiftCompleted = isContinuousShift(null, contractSchedule)
          ? Boolean(rec.entry1 && (rec.exit2 || rec.exit1))
          : Boolean(rec.entry1 && rec.exit1 && rec.entry2 && rec.exit2);
        const isTodayRec = toISODateString(new Date()) === rec.date;

        if (dayCalc.missingMinutes > 0 && (rec.entry1 || rec.entry2 || rec.exit1 || rec.exit2)) {
          if (!(isTodayRec && !isShiftCompleted)) {
            totalMissingMinutes += dayCalc.missingMinutes;
          }
        }
      }
    }
  });

  const totalWorkedFormatted = formatMinutesToHoursAndMinutes(totalWorkedMinutes);

  // Horas Extras 50% (Dias úteis além da jornada contratual)
  const extraHours50Decimal = totalExtraMinutes50 / 60;
  const extraHours50Formatted = formatMinutesToHoursAndMinutes(totalExtraMinutes50);
  const extraHours50Amount = (totalExtraMinutes50 / 60) * (hourlyRate * safeExtraMultiplier);

  // Horas Extras 100% (Trabalho em Descanso / Feriados - CLT Art. 70 e Súmula 146 TST)
  const extraHours100Decimal = totalExtraMinutes100 / 60;
  const extraHours100Formatted = formatMinutesToHoursAndMinutes(totalExtraMinutes100);
  const extraHours100Amount = (totalExtraMinutes100 / 60) * (hourlyRate * 2.0);

  // Total Geral de Horas Extras (50% + 100%)
  const extraHoursDecimal = totalExtraMinutes / 60;
  const extraHoursFormatted = formatMinutesToHoursAndMinutes(totalExtraMinutes);
  const extraHoursAmount = extraHours50Amount + extraHours100Amount;

  // Saldo do Mês (exclusivamente sobre dias a partir de effectiveStartDate)
  const saldoMinutes = isFullMonthBeforeStartDate
    ? 0
    : totalExtraMinutes - totalMissingMinutes - (unjustifiedAbsencesCount * safeMinutes);
  const saldoFormatted = saldoMinutes > 0
    ? `+${formatMinutesToHoursAndMinutes(saldoMinutes)}`
    : formatMinutesToHoursAndMinutes(saldoMinutes);

  if (regimeTrabalho === 'prestador_aula_efetiva') {
    // =========================================================================
    // REGIME PRESTADOR POR AULA EFETIVA (PJ / HORISTA EFETIVO)
    // - Remuneração exclusiva por aula realizada com registro de chamada
    // - Feriados e recessos: R$ 0,00 (sem DSR / sem feriados remunerados)
    // - Aulas não realizadas / faltas: R$ 0,00
    // - Sem Hora-Atividade (0%) e Sem DSR (0)
    // - Contabilização INTEIRA de aulas por chamada/turma concluída (sem fracionamento decimal como 10.8)
    // =========================================================================
    const totalAulas = customTotalAulas !== undefined && customTotalAulas !== null
      ? Math.max(0, Math.round(Number(customTotalAulas)))
      : Math.max(0, Math.round(calcularAulasDeMinutos(totalWorkedMinutes, safeDuracaoAula)));

    const aulasNaoMinistradas = paidHolidaysCount + paidRecessDaysCount + unjustifiedAbsencesCount;

    // Salário / Valor das Aulas Dadas: N de Aulas Dadas * Valor da Hora-Aula (ex: 8 * R$ 31,49 ou 8 * R$ 80,00)
    const salarioAulas = calcularSalarioAulas(totalAulas, safeValorHoraAula);

    const safeManualAdd = Number(manualAddition) || 0;
    const safeManualDesc = Number(manualDiscount) || 0;
    const totalDescontos = safeManualDesc;

    // Subtotal: Salário de Aulas Dadas + Adicionais Manuais - Descontos
    const subtotalSalarial = Math.max(
      0,
      salarioAulas + safeManualAdd - totalDescontos
    );

    // Valor Total Líquido a Pagar: Subtotal + Ajuda de Custo (se houver)
    const netTotal = subtotalSalarial + safeAjudaDeCusto;

    return {
      regimeTrabalho: 'prestador_aula_efetiva',
      valorHoraAula: safeValorHoraAula,
      duracaoAulaMinutos: safeDuracaoAula,
      totalAulas,
      aulasNaoMinistradas,
      salarioAulas,
      horaAtividade: 0,
      dsr: 0,
      baseSalary: salarioAulas,
      fullBaseSalary: salarioAulas,
      isProportionalStartMonth: false,
      eligibleCalendarDays: isFullMonthBeforeStartDate ? 0 : daysInMonth,
      totalDaysInMonth: daysInMonth,
      divisorHours: safeDivisorHours,
      divisorDays: safeDivisorDays,
      contractDailyHours: Number(safeHours.toFixed(2)),
      contractDailyMinutes: safeMinutes,
      contractDailyHoursFormatted: formattedContractHours,
      diariaRate: 0,
      hourlyRate: safeValorHoraAula,
      minuteRate: safeValorHoraAula / 60,
      ajudaDeCusto: safeAjudaDeCusto,
      extraHoursRateMultiplier: safeExtraMultiplier,
      unjustifiedAbsencesCount,
      unjustifiedAbsencesDiscount: 0,
      totalWorkedMinutes,
      totalWorkedFormatted,
      totalExtraMinutes: 0,
      extraHoursDecimal: 0,
      extraHoursFormatted: '0h00min',
      extraHoursAmount: 0,
      totalExtraMinutes50: 0,
      extraHours50Decimal: 0,
      extraHours50Formatted: '0h00min',
      extraHours50Amount: 0,
      totalExtraMinutes100: 0,
      extraHours100Decimal: 0,
      extraHours100Formatted: '0h00min',
      extraHours100Amount: 0,
      restDaysWorkedCount,
      totalMissingMinutes: 0,
      missingHoursFormatted: '0h00min',
      missingHoursDiscount: 0,
      paidHolidaysCount,
      paidRecessDaysCount,
      workedDaysCount,
      expectedWorkDaysCount,
      expectedWorkedMinutes,
      expectedWorkedFormatted,
      saldoMinutes,
      saldoFormatted,
      isFullMonthBeforeStartDate,
      effectiveStartDate: effectiveStartDate || undefined,
      manualAddition: safeManualAdd,
      manualDiscount: safeManualDesc,
      totalDescontos,
      subtotalSalarial: Math.round(subtotalSalarial * 100) / 100,
      netTotal: Math.round(netTotal * 100) / 100,
    };
  }

  if (isProfessor) {
    // =========================================================================
    // REGIME PROFESSOR HORISTA (CLT) - SINCRONIZADO COM A GRADE HORÁRIA
    // =========================================================================
    if (customFolhaHorista) {
      const folha = customFolhaHorista;
      const subtotalSalarial = folha.totalProventosSalarial;
      const netTotal = folha.totalLiquidoAPagar;

      return {
        regimeTrabalho: 'professor_horista',
        valorHoraAula: folha.valorHoraAula,
        duracaoAulaMinutos: safeDuracaoAula,
        totalAulas: folha.aulasMensaisContratadas,
        aulasSemanaisGrade: folha.aulasSemanaisGrade,
        aulasMensaisContratadas: folha.aulasMensaisContratadas,
        totalAulasCumpridasGrade: folha.totalAulasCumpridasGrade,
        totalAulasExtras: folha.totalAulasExtras,
        totalHorasExtrasGeral: folha.totalHorasExtrasGeral,
        folhaHoristaResult: folha,
        salarioAulas: folha.salarioBaseAulas,
        horaAtividade: folha.valorHoraAtividade,
        dsr: folha.valorDsr,
        baseSalary: folha.salarioBaseAulas,
        fullBaseSalary: folha.salarioBaseAulas,
        isProportionalStartMonth: false,
        eligibleCalendarDays: isFullMonthBeforeStartDate ? 0 : daysInMonth,
        totalDaysInMonth: daysInMonth,
        divisorHours: safeDivisorHours,
        divisorDays: safeDivisorDays,
        contractDailyHours: Number(safeHours.toFixed(2)),
        contractDailyMinutes: safeMinutes,
        contractDailyHoursFormatted: formattedContractHours,
        diariaRate: 0,
        hourlyRate: folha.valorHoraAula,
        minuteRate: folha.valorHoraAula / 60,
        ajudaDeCusto: folha.ajudaDeCusto,
        extraHoursRateMultiplier: safeExtraMultiplier,
        unjustifiedAbsencesCount: folha.totalFaltasInjustificadas,
        unjustifiedAbsencesDiscount: folha.totalDescontoFaltas,
        totalWorkedMinutes,
        totalWorkedFormatted,
        totalExtraMinutes,
        extraHoursDecimal,
        extraHoursFormatted,
        extraHoursAmount: folha.totalHorasExtrasGeral,
        totalExtraMinutes50,
        extraHours50Decimal,
        extraHours50Formatted,
        extraHours50Amount: folha.valorHoraExtraAulas,
        totalExtraMinutes100,
        extraHours100Decimal,
        extraHours100Formatted,
        extraHours100Amount: 0,
        restDaysWorkedCount,
        totalMissingMinutes: 0,
        missingHoursFormatted: '0h00min',
        missingHoursDiscount: 0,
        paidHolidaysCount: folha.totalFeriadosRecessos,
        paidRecessDaysCount: 0,
        workedDaysCount: folha.totalAulasCumpridasGrade,
        expectedWorkDaysCount,
        expectedWorkedMinutes,
        expectedWorkedFormatted,
        saldoMinutes,
        saldoFormatted,
        isFullMonthBeforeStartDate,
        effectiveStartDate: effectiveStartDate || undefined,
        manualAddition: folha.manualAddition,
        manualDiscount: folha.manualDiscount,
        totalDescontos: folha.totalDescontosGeral,
        subtotalSalarial: Math.round(subtotalSalarial * 100) / 100,
        netTotal: Math.round(netTotal * 100) / 100,
      };
    }

    // Total de Aulas Reais (N): apurado pelas batidas validadas (ou informado manualmente)
    const totalAulas = customTotalAulas !== undefined && customTotalAulas !== null
      ? Math.max(0, Math.round(Number(customTotalAulas)))
      : Math.max(0, Math.round(calcularAulasDeMinutos(totalWorkedMinutes, safeDuracaoAula)));

    // Salário de Aulas: N * Valor da Hora-Aula
    const salarioAulas = calcularSalarioAulas(totalAulas, safeValorHoraAula);

    // Hora-Atividade (5%): Salário de Aulas * 0,05
    const horaAtividade = calcularHoraAtividade(salarioAulas);

    // DSR (Descanso Semanal Remunerado - 1/6): (Salário de Aulas + Hora-Atividade) / 6
    const dsr = calcularDsrProfessor(salarioAulas, horaAtividade);

    const safeManualAdd = Number(manualAddition) || 0;
    const safeManualDesc = Number(manualDiscount) || 0;

    // Descontos do Professor: descontos manuais (não se aplicam faltas de 8,8h por ser horista de aulas)
    const totalDescontos = safeManualDesc;

    // Subtotal Salarial: Salário Aulas + Hora-Atividade + DSR + Horas Extras + Adicionais - Descontos
    const subtotalSalarial = Math.max(
      0,
      salarioAulas + horaAtividade + dsr + extraHoursAmount + safeManualAdd - totalDescontos
    );

    // Total Líquido Estimado: Subtotal Salarial + Ajuda de Custo (R$ 150,00 fixo não salarial)
    const netTotal = subtotalSalarial + safeAjudaDeCusto;

    return {
      regimeTrabalho: 'professor_horista',
      valorHoraAula: safeValorHoraAula,
      duracaoAulaMinutos: safeDuracaoAula,
      totalAulas,
      salarioAulas,
      horaAtividade,
      dsr,
      baseSalary: salarioAulas, // Base contratual do mês é o Salário de Aulas
      fullBaseSalary: salarioAulas,
      isProportionalStartMonth: false,
      eligibleCalendarDays: isFullMonthBeforeStartDate ? 0 : daysInMonth,
      totalDaysInMonth: daysInMonth,
      divisorHours: safeDivisorHours,
      divisorDays: safeDivisorDays,
      contractDailyHours: Number(safeHours.toFixed(2)),
      contractDailyMinutes: safeMinutes,
      contractDailyHoursFormatted: formattedContractHours,
      diariaRate: 0,
      hourlyRate: safeValorHoraAula,
      minuteRate: safeValorHoraAula / 60,
      ajudaDeCusto: safeAjudaDeCusto,
      extraHoursRateMultiplier: safeExtraMultiplier,
      unjustifiedAbsencesCount,
      unjustifiedAbsencesDiscount: 0,
      totalWorkedMinutes,
      totalWorkedFormatted,
      totalExtraMinutes,
      extraHoursDecimal,
      extraHoursFormatted,
      extraHoursAmount,
      totalExtraMinutes50,
      extraHours50Decimal,
      extraHours50Formatted,
      extraHours50Amount,
      totalExtraMinutes100,
      extraHours100Decimal,
      extraHours100Formatted,
      extraHours100Amount,
      restDaysWorkedCount,
      totalMissingMinutes: 0,
      missingHoursFormatted: '0h00min',
      missingHoursDiscount: 0,
      paidHolidaysCount,
      paidRecessDaysCount,
      workedDaysCount,
      expectedWorkDaysCount,
      expectedWorkedMinutes,
      expectedWorkedFormatted,
      saldoMinutes,
      saldoFormatted,
      isFullMonthBeforeStartDate,
      effectiveStartDate: effectiveStartDate || undefined,
      manualAddition: safeManualAdd,
      manualDiscount: safeManualDesc,
      totalDescontos,
      subtotalSalarial: Math.round(subtotalSalarial * 100) / 100,
      netTotal: Math.round(netTotal * 100) / 100,
    };
  }

  // =========================================================================
  // REGIME MENSALISTA (JORNADA PADRÃO - 220H)
  // =========================================================================
  // Faltas integrais descontadas com base na carga diária de 8,8h (diariaRate)
  const unjustifiedAbsencesDiscount = isFullMonthBeforeStartDate ? 0 : unjustifiedAbsencesCount * diariaRate;

  // Atrasos e minutos faltantes computados sobre a taxa do minuto contratual
  const missingHoursDiscount = isFullMonthBeforeStartDate ? 0 : totalMissingMinutes * minuteRate;
  const missingHoursFormatted = formatMinutesToHoursAndMinutes(isFullMonthBeforeStartDate ? 0 : totalMissingMinutes);

  const effectiveManualAddition = isFullMonthBeforeStartDate ? 0 : (Number(manualAddition) || 0);
  const effectiveManualDiscount = isFullMonthBeforeStartDate ? 0 : (Number(manualDiscount) || 0);
  const effectiveAjudaMensalista = isFullMonthBeforeStartDate ? 0 : safeAjudaDeCusto;
  const effectiveExtraAmount = isFullMonthBeforeStartDate ? 0 : extraHoursAmount;

  const totalDescontos = isFullMonthBeforeStartDate
    ? 0
    : unjustifiedAbsencesDiscount + missingHoursDiscount + effectiveManualDiscount;

  // Subtotal Salarial sujeito a reflexos: (Base Proporcional ou Integral + Horas Extras - Descontos)
  const subtotalSalarial = isFullMonthBeforeStartDate
    ? 0
    : Math.max(
        0,
        effectiveMensalistaBaseSalary + effectiveExtraAmount + effectiveManualAddition - totalDescontos
      );

  // Total Líquido Estimado: (Base do Mês + Horas Extras - Descontos) + Ajuda de Custo (verba não salarial)
  const netTotal = isFullMonthBeforeStartDate ? 0 : subtotalSalarial + effectiveAjudaMensalista;

  return {
    regimeTrabalho: 'mensalista',
    baseSalary: effectiveMensalistaBaseSalary,
    fullBaseSalary: safeBase,
    isProportionalStartMonth,
    eligibleCalendarDays,
    totalDaysInMonth: daysInMonth,
    divisorHours: safeDivisorHours,
    divisorDays: safeDivisorDays,
    contractDailyHours: Number(safeHours.toFixed(2)),
    contractDailyMinutes: safeMinutes,
    contractDailyHoursFormatted: formattedContractHours,
    diariaRate,
    hourlyRate,
    minuteRate,
    ajudaDeCusto: effectiveAjudaMensalista,
    extraHoursRateMultiplier: safeExtraMultiplier,
    unjustifiedAbsencesCount,
    unjustifiedAbsencesDiscount,
    totalWorkedMinutes,
    totalWorkedFormatted,
    totalExtraMinutes,
    extraHoursDecimal,
    extraHoursFormatted,
    extraHoursAmount,
    totalExtraMinutes50,
    extraHours50Decimal,
    extraHours50Formatted,
    extraHours50Amount,
    totalExtraMinutes100,
    extraHours100Decimal,
    extraHours100Formatted,
    extraHours100Amount,
    restDaysWorkedCount,
    totalMissingMinutes,
    missingHoursFormatted,
    missingHoursDiscount,
    paidHolidaysCount,
    paidRecessDaysCount,
    workedDaysCount,
    expectedWorkDaysCount,
    expectedWorkedMinutes,
    expectedWorkedFormatted,
    saldoMinutes,
    saldoFormatted,
    isFullMonthBeforeStartDate,
    effectiveStartDate: effectiveStartDate || undefined,
    manualAddition: Number(manualAddition) || 0,
    manualDiscount: Number(manualDiscount) || 0,
    totalDescontos,
    subtotalSalarial: Math.round(subtotalSalarial * 100) / 100,
    netTotal: Math.round(netTotal * 100) / 100,
  };
}

/**
 * Currency formatter for Brazilian Real (BRL)
 */
export function formatCurrencyBR(amount = 0): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(isNaN(amount) ? 0 : amount);
}

/**
 * Generates an immutable digital hash for signed receipts
 */
export function generateDigitalSignatureHash(
  userId: string,
  userName: string,
  monthKey: string,
  timestampStr: string
): string {
  const raw = `${userId}-${userName}-${monthKey}-${timestampStr}-CRESCER-GADAL`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    const char = raw.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0; // Convert to 32bit integer
  }
  const hex = Math.abs(hash).toString(16).toUpperCase().padStart(8, '0');
  const monthClean = monthKey.replace('-', '');
  return `RECIBO-${monthClean}-${hex.substring(0, 4)}-${hex.substring(4, 8)}`;
}

/**
 * Returns month name in Portuguese
 */
export function getMonthNameBR(monthNumber: number): string {
  const months = [
    'Janeiro',
    'Fevereiro',
    'Março',
    'Abril',
    'Maio',
    'Junho',
    'Julho',
    'Agosto',
    'Setembro',
    'Outubro',
    'Novembro',
    'Dezembro',
  ];
  return months[monthNumber - 1] || '';
}

/**
 * Converts a currency value into written Portuguese text (Valor por Extenso)
 */
export function numberToWordsBRL(value: number): string {
  if (isNaN(value) || value <= 0) return 'zero reais';

  const unidades = [
    '',
    'um',
    'dois',
    'três',
    'quatro',
    'cinco',
    'seis',
    'sete',
    'oito',
    'nove',
    'dez',
    'onze',
    'doze',
    'treze',
    'quatorze',
    'quinze',
    'dezesseis',
    'dezessete',
    'dezoito',
    'dezenove',
  ];
  const dezenas = [
    '',
    '',
    'vinte',
    'trinta',
    'quarenta',
    'cinquenta',
    'sessenta',
    'setenta',
    'oitenta',
    'noventa',
  ];
  const centenas = [
    '',
    'cento',
    'duzentos',
    'trezentos',
    'quatrocentos',
    'quinhentos',
    'seiscentos',
    'setecentos',
    'oitocentos',
    'novecentos',
  ];

  function convertGroup(n: number): string {
    if (n === 0) return '';
    if (n === 100) return 'cem';
    const c = Math.floor(n / 100);
    const d = Math.floor((n % 100) / 10);
    const u = n % 10;
    const parts: string[] = [];

    if (c > 0) parts.push(centenas[c]);

    const du = n % 100;
    if (du < 20 && du > 0) {
      parts.push(unidades[du]);
    } else {
      if (d > 0) parts.push(dezenas[d]);
      if (u > 0) parts.push(unidades[u]);
    }
    return parts.join(' e ');
  }

  const inteiro = Math.floor(value);
  const centavos = Math.round((value - inteiro) * 100);

  const milhares = Math.floor(inteiro / 1000);
  const resto = inteiro % 1000;

  const partsReais: string[] = [];
  if (milhares > 0) {
    if (milhares === 1) {
      partsReais.push('mil');
    } else {
      partsReais.push(`${convertGroup(milhares)} mil`);
    }
  }

  if (resto > 0) {
    partsReais.push(convertGroup(resto));
  }

  let textReais = partsReais.join(' e ');
  if (inteiro === 1) {
    textReais += ' real';
  } else if (inteiro > 1) {
    textReais += ' reais';
  }

  let textCentavos = '';
  if (centavos > 0) {
    const centText = convertGroup(centavos);
    textCentavos = `${centText} ${centavos === 1 ? 'centavo' : 'centavos'}`;
  }

  if (textReais && textCentavos) {
    return `${textReais} e ${textCentavos}`;
  }
  return textReais || textCentavos || 'zero reais';
}

/**
 * Checks whether a PontoRecord has an overlapped / corrupted punch state:
 * - Afternoon / exit punch sitting in entry1 with exit empty
 * - Inverted punches (entry1 >= exit2)
 * - Identical duplicate punches
 */
export function isOverlappedPontoRecord(
  record?: PontoRecord | null,
  contractSchedule = '11:40 - 17:40'
): boolean {
  if (!record || !record.entry1) return false;
  const e1 = record.entry1.trim();
  const s1 = (record.exit1 || '').trim();
  const e2 = (record.entry2 || '').trim();
  const s2 = (record.exit2 || '').trim();

  const todayStr = toISODateString(new Date());
  // If record is for today, having only entry1 is completely normal (employee is currently working in their first shift)
  if (record.date === todayStr && !s1 && !e2 && !s2) {
    return false;
  }

  const { start, end, startMinutes: expStartMin, endMinutes: expEndMin } = parseContractSchedule(contractSchedule);
  const e1Min = parseTimeToMinutes(e1);
  if (e1Min === null) return false;

  // Case 1: Past day where only entry1 is filled, but its time is near or after contractual exit
  // (e.g. e1 was stamped at 17:40 when contractual exit is 17:40, indicating exit punch overwrote entry)
  if (!s1 && !e2 && !s2 && record.date < todayStr) {
    if (expEndMin > expStartMin + 180 && e1Min >= expEndMin - 30) {
      return true;
    }
  }

  // Case 2: Inverted punches (entry1 is later than exit2 or exit1)
  const s2Min = parseTimeToMinutes(s2 || s1);
  if (s2Min !== null && e1Min > s2Min) {
    return true;
  }

  // Case 3: Identical punches in entry1 and exit2 (e.g. both '17:40')
  if (s2 && e1 === s2 && expEndMin > expStartMin + 180 && e1Min >= expEndMin - 30) {
    return true;
  }

  return false;
}

/**
 * Restores a single corrupted/overlapped PontoRecord:
 * - Restores contractual standard entry time (e.g. '11:40') in entry1
 * - Places the recorded exit time in exit2
 */
export function repairSinglePontoRecord(
  record: PontoRecord,
  user?: Partial<UserProfile> | null,
  contractSchedule = '11:40 - 17:40'
): PontoRecord {
  const sched = (user?.contractSchedule || contractSchedule || '11:40 - 17:40').trim();
  const { start: expStartParsed, end: expEndParsed } = parseContractSchedule(sched);
  const expStart = (user?.horarioInicio || '').trim() || expStartParsed;
  const expEnd = (user?.horarioFim || '').trim() || expEndParsed;

  const e1 = (record.entry1 || '').trim();
  const s1 = (record.exit1 || '').trim();
  const e2 = (record.entry2 || '').trim();
  const s2 = (record.exit2 || '').trim();

  const nowIso = new Date().toISOString();
  let resolvedEntry = expStart || '11:40';
  let resolvedExit = expEnd || '17:40';

  // If entry1 had the afternoon punch, that is the exit punch!
  if (e1 && (!s1 && !e2 && !s2)) {
    resolvedExit = e1;
    resolvedEntry = expStart || '11:40';
  } else if (e1 && s2) {
    const e1Min = parseTimeToMinutes(e1) || 0;
    const s2Min = parseTimeToMinutes(s2) || 0;
    if (e1Min > s2Min) {
      // Inverted: s2 was actually entrance, e1 was exit
      resolvedEntry = s2;
      resolvedExit = e1;
    } else if (e1 === s2) {
      resolvedEntry = expStart || '11:40';
      resolvedExit = s2;
    }
  }

  return {
    ...record,
    entry1: resolvedEntry,
    exit1: record.exit1 || '',
    entry2: record.entry2 || '',
    exit2: resolvedExit,
    entrada_1: resolvedEntry,
    saida_1: record.exit1 || '',
    entrada_2: record.entry2 || '',
    saida_2: resolvedExit,
    status: (record.status === 'falta_injustificada' || record.status === 'Falta Não Abonada (Descontar 1 Diária)' || record.status === 'falta_nao_abonada') ? 'normal' : (record.status || 'normal'),
    updatedAt: nowIso,
    updatedBy: 'Restauração Automática de Batida',
    note: record.note
      ? `${record.note} (Entrada restaurada: ${resolvedEntry} / Saída: ${resolvedExit})`
      : `Horário de entrada restaurado (${resolvedEntry}) e saída preservada (${resolvedExit})`,
  };
}

/**
 * Audits and repairs an array of PontoRecords, fixing all records where exit punches overwrote entrance punches.
 */
export function repairOverlappedPontoRecords(
  records: PontoRecord[],
  usersMap?: Map<string, UserProfile> | Record<string, UserProfile>,
  defaultSchedule = '11:40 - 17:40'
): {
  repairedRecords: PontoRecord[];
  repairedCount: number;
  repairedDetails: Array<{ id: string; userName: string; date: string; oldEntry: string; newEntry: string; newExit: string }>;
} {
  let repairedCount = 0;
  const repairedDetails: Array<{ id: string; userName: string; date: string; oldEntry: string; newEntry: string; newExit: string }> = [];

  const repairedRecords = (records || []).map((rec) => {
    let user: UserProfile | undefined;
    if (usersMap) {
      if (usersMap instanceof Map) {
        user = usersMap.get(rec.userId);
      } else {
        user = usersMap[rec.userId];
      }
    }
    const schedule = user?.contractSchedule || defaultSchedule || '11:40 - 17:40';

    if (isOverlappedPontoRecord(rec, schedule)) {
      const oldEntry = rec.entry1 || '';
      const fixed = repairSinglePontoRecord(rec, user, schedule);
      repairedCount++;
      repairedDetails.push({
        id: rec.id,
        userName: rec.userName || user?.name || rec.userId,
        date: rec.date,
        oldEntry,
        newEntry: fixed.entry1 || '',
        newExit: fixed.exit2 || '',
      });
      return fixed;
    }
    return rec;
  });

  return { repairedRecords, repairedCount, repairedDetails };
}
