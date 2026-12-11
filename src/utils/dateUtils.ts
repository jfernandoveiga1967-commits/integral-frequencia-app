import { WeekInfo, HolidayItem, DayOfWeek, Student, ContractType, ExtraDayRecord, DaySwapRecord } from '../types';

export const ALL_DAYS_OF_WEEK: DayOfWeek[] = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];

/**
 * Normalizes day of week string safely handling case, accents and abbreviations.
 */
export function normalizeDayOfWeek(day: string | null | undefined): DayOfWeek | null {
  if (!day) return null;
  const s = day.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (s.startsWith('seg')) return 'segunda';
  if (s.startsWith('ter')) return 'terca';
  if (s.startsWith('qua') && !s.startsWith('qui')) return 'quarta';
  if (s.startsWith('qui')) return 'quinta';
  if (s.startsWith('sex')) return 'sexta';
  return null;
}

export function formatDiasFrequencia(dias?: (DayOfWeek | string)[]): string {
  if (!dias || dias.length === 0 || dias.length === 5) {
    return 'Integral Completo (Seg a Sex)';
  }
  const map: Record<DayOfWeek, string> = {
    segunda: 'Seg',
    terca: 'Ter',
    quarta: 'Qua',
    quinta: 'Qui',
    sexta: 'Sex',
  };
  return dias
    .map((d) => {
      const norm = normalizeDayOfWeek(d);
      return norm ? map[norm] || norm : d;
    })
    .join(', ');
}

/**
 * Checks whether a student is active on a given date.
 * - For temporary/casual contracts ('avulso'), strictly checks: dataInicioContrato <= date <= dataTerminoContrato.
 * - Active students return true.
 * - Inactive / Cancelled students return true for past dates during their enrolled period or BEFORE their inactivationDate,
 *   and false on or after their inactivationDate.
 */
export function isStudentActiveOnDate(
  student:
    | (Partial<Student> & {
        status?: 'ativo' | 'inativo' | 'cancelado';
        inactivationDate?: string;
        tipoContrato?: ContractType;
        dataInicioContrato?: string;
        dataTerminoContrato?: string;
      })
    | null
    | undefined,
  date: Date | string
): boolean {
  if (!student) return false;
  const dateStr = typeof date === 'string' ? date : toISODateString(date);

  // Alunos com contrato avulso / temporário só estão ativos dentro do intervalo contratado
  if (student.tipoContrato === 'avulso') {
    if (student.dataInicioContrato && dateStr < student.dataInicioContrato) {
      return false;
    }
    if (student.dataTerminoContrato && dateStr > student.dataTerminoContrato) {
      return false;
    }
  }

  const rawStatus = (student.status || (student as any).statusMatricula || 'ativo').toString().trim().toLowerCase();
  const rawStatusMat = ((student as any).statusMatricula || '').toString().trim().toLowerCase();
  const effectiveStatus =
    rawStatus === 'inativo' || rawStatus === 'cancelado' || rawStatus === 'trancado'
      ? rawStatus
      : rawStatusMat === 'inativo' || rawStatusMat === 'cancelado' || rawStatusMat === 'trancado'
      ? rawStatusMat
      : rawStatus || 'ativo';

  if (effectiveStatus === 'ativo' || effectiveStatus === 'regular') return true;

  if (effectiveStatus === 'inativo' || effectiveStatus === 'cancelado' || effectiveStatus === 'trancado') {
    // Alunos avulsos que foram inativados por conclusão de contrato
    // continuam ativos nas datas históricas do intervalo em que estiveram contratados
    if (student.tipoContrato === 'avulso' && student.dataInicioContrato && student.dataTerminoContrato) {
      return dateStr >= student.dataInicioContrato && dateStr <= student.dataTerminoContrato;
    }
    if (!student.inactivationDate) {
      return false;
    }
    // Se a data de consulta for estritamente anterior à data de inativação, aluno ainda constava ativo
    return dateStr < student.inactivationDate;
  }

  return true;
}

export function isStudentScheduledForDay(
  student: { diasFrequencia?: (DayOfWeek | string)[] } | null | undefined,
  dayOfWeek: DayOfWeek | string | null
): boolean {
  if (!student) return false;
  if (!dayOfWeek) return false;
  const targetDay = normalizeDayOfWeek(dayOfWeek as string);
  if (!targetDay) return false;
  if (!student.diasFrequencia || !Array.isArray(student.diasFrequencia) || student.diasFrequencia.length === 0) {
    return true; // Default: enrolled for all weekdays (Seg a Sex)
  }
  return student.diasFrequencia.some((d) => normalizeDayOfWeek(d) === targetDay);
}

/**
 * Retorna o registro de Dia Extra Avulso ativo para o aluno na data informada (YYYY-MM-DD),
 * caso exista (exclusivo para alunos de contrato regular em dias avulsos fora da grade fixa).
 */
export function getActiveExtraDayForDate(
  student:
    | (Partial<Student> & {
        tipoContrato?: ContractType;
        diasExtrasAvulsos?: ExtraDayRecord[];
      })
    | null
    | undefined,
  date: Date | string
): ExtraDayRecord | null {
  if (!student || student.tipoContrato === 'avulso') return null;
  if (!Array.isArray(student.diasExtrasAvulsos) || student.diasExtrasAvulsos.length === 0) {
    return null;
  }
  const dateStr = typeof date === 'string' ? date : toISODateString(date);
  if (!dateStr) return null;
  const found = student.diasExtrasAvulsos.find(
    (entry) => entry && entry.date === dateStr && entry.status !== 'cancelado'
  );
  return found || null;
}

/**
 * Indica se o aluno está frequentando a escola na data especificada por meio de um
 * Dia Extra Avulso pontual (isto é, possui Dia Extra Avulso ativo na data e esse dia
 * da semana não faz parte da sua grade fixa semanal).
 */
export function isStudentExtraDayOnDate(
  student:
    | (Partial<Student> & {
        diasFrequencia?: (DayOfWeek | string)[];
        tipoContrato?: ContractType;
        diasExtrasAvulsos?: ExtraDayRecord[];
      })
    | null
    | undefined,
  date: Date | string
): boolean {
  const extra = getActiveExtraDayForDate(student, date);
  if (!extra) return false;
  const dayOfWeek = getDayOfWeekFromDate(date);
  if (!dayOfWeek) return true;
  return !isStudentScheduledForDay(student, dayOfWeek);
}

/**
 * Retorna a Troca Pontual de Dia ativa quando a data informada é o novo dia (`dataDestino`).
 */
export function getActiveDaySwapForDestination(
  student:
    | (Partial<Student> & {
        tipoContrato?: ContractType;
        trocasDias?: DaySwapRecord[];
      })
    | null
    | undefined,
  date: Date | string
): DaySwapRecord | null {
  if (!student || student.tipoContrato === 'avulso') return null;
  if (!Array.isArray(student.trocasDias) || student.trocasDias.length === 0) {
    return null;
  }
  const dateStr = typeof date === 'string' ? date : toISODateString(date);
  if (!dateStr) return null;
  const found = student.trocasDias.find(
    (entry) => entry && entry.dataDestino === dateStr && entry.status !== 'cancelado'
  );
  return found || null;
}

/**
 * Retorna a Troca Pontual de Dia ativa quando a data informada é o dia substituído (`dataOrigem`).
 */
export function getActiveDaySwapForOrigin(
  student:
    | (Partial<Student> & {
        tipoContrato?: ContractType;
        trocasDias?: DaySwapRecord[];
      })
    | null
    | undefined,
  date: Date | string
): DaySwapRecord | null {
  if (!student || student.tipoContrato === 'avulso') return null;
  if (!Array.isArray(student.trocasDias) || student.trocasDias.length === 0) {
    return null;
  }
  const dateStr = typeof date === 'string' ? date : toISODateString(date);
  if (!dateStr) return null;
  const found = student.trocasDias.find(
    (entry) => entry && entry.dataOrigem === dateStr && entry.status !== 'cancelado'
  );
  return found || null;
}

/**
 * Indica se o aluno está frequentando na data especificada por meio de uma Troca de Dia (`dataDestino`).
 */
export function isStudentSwappedInOnDate(
  student:
    | (Partial<Student> & {
        diasFrequencia?: (DayOfWeek | string)[];
        tipoContrato?: ContractType;
        trocasDias?: DaySwapRecord[];
      })
    | null
    | undefined,
  date: Date | string
): boolean {
  const swap = getActiveDaySwapForDestination(student, date);
  if (!swap) return false;
  const dayOfWeek = getDayOfWeekFromDate(date);
  if (!dayOfWeek) return true;
  return !isStudentScheduledForDay(student, dayOfWeek);
}

/**
 * Indica se o dia regular do aluno na data especificada foi permutado para outro dia (`dataOrigem`).
 */
export function isStudentSwappedOutOnDate(
  student:
    | (Partial<Student> & {
        diasFrequencia?: (DayOfWeek | string)[];
        tipoContrato?: ContractType;
        trocasDias?: DaySwapRecord[];
      })
    | null
    | undefined,
  date: Date | string
): boolean {
  const swap = getActiveDaySwapForOrigin(student, date);
  if (!swap) return false;
  const dayOfWeek = getDayOfWeekFromDate(date);
  if (!dayOfWeek) return false;
  return isStudentScheduledForDay(student, dayOfWeek);
}

export function isStudentScheduledForDate(
  student:
    | (Partial<Student> & {
        diasFrequencia?: (DayOfWeek | string)[];
        tipoContrato?: ContractType;
        dataInicioContrato?: string;
        dataTerminoContrato?: string;
        diasContratados?: DayOfWeek[];
        diasExtrasAvulsos?: ExtraDayRecord[];
        trocasDias?: DaySwapRecord[];
      })
    | null
    | undefined,
  date: Date | string
): boolean {
  if (!student) return false;
  const dateStr = typeof date === 'string' ? date : toISODateString(date);

  // Filtro Dinâmico de Esperados na Chamada para Contratos Avulsos / Temporários:
  // Alunos com contrato avulso só aparecem nas listas de chamada se a data atual estiver
  // dentro do intervalo contratado (Data de Início <= Data Atual <= Data de Término)
  // e no dia da semana correspondente.
  if (student.tipoContrato === 'avulso') {
    if (student.dataInicioContrato && dateStr < student.dataInicioContrato) {
      return false;
    }
    if (student.dataTerminoContrato && dateStr > student.dataTerminoContrato) {
      return false;
    }
    const dayOfWeek = getDayOfWeekFromDate(date);
    const contractedDays =
      Array.isArray(student.diasContratados) && student.diasContratados.length > 0
        ? student.diasContratados
        : (Array.isArray(student.diasFrequencia) && student.diasFrequencia.length > 0 ? student.diasFrequencia : undefined);
    return isStudentScheduledForDay({ diasFrequencia: contractedDays }, dayOfWeek);
  }

  const dayOfWeek = getDayOfWeekFromDate(date);
  if (isStudentScheduledForDay(student, dayOfWeek)) {
    // Se este dia contratado (`dataOrigem`) foi permutado para outra data,
    // não deve contar como esperado/falta na chamada regular deste dia.
    if (getActiveDaySwapForOrigin(student, dateStr)) {
      return false;
    }
    return true;
  }

  // Inclusão pontual: aluno regular com < 5 dias que contratou um Dia Extra Avulso ou Troca de Dia nesta data
  return Boolean(getActiveExtraDayForDate(student, dateStr) || getActiveDaySwapForDestination(student, dateStr));
}

/**
 * Format a time string like "18:00" into "18h00" (or keeps clean string)
 */
export function formatHorarioSaida(timeStr?: string): string {
  if (!timeStr) return '';
  const trimmed = timeStr.trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) {
    const [h, m] = trimmed.split(':');
    return `${h}h${m.padStart(2, '0')}`;
  }
  return trimmed;
}

/**
 * Gets student departure time configured for a specific day of the week
 */
export function getStudentDepartureTimeForDay(
  student: Student | { horariosSaida?: Partial<Record<DayOfWeek, string>> } | null | undefined,
  dayOfWeek: DayOfWeek | null | undefined
): string | undefined {
  if (!student || !dayOfWeek) return undefined;
  if (!student.horariosSaida) return undefined;
  return student.horariosSaida[dayOfWeek];
}

/**
 * Gets student departure time configured for a specific date (YYYY-MM-DD or Date object)
 */
export function getStudentDepartureTimeForDate(
  student:
    | Student
    | {
        horariosSaida?: Partial<Record<DayOfWeek, string>>;
        diasExtrasAvulsos?: ExtraDayRecord[];
        trocasDias?: DaySwapRecord[];
      }
    | null
    | undefined,
  date: Date | string
): string | undefined {
  if (!student) return undefined;
  const swapDest = getActiveDaySwapForDestination(student, date);
  if (swapDest?.horarioSaida) {
    return swapDest.horarioSaida;
  }
  const extraDay = getActiveExtraDayForDate(student, date);
  if (extraDay?.horarioSaida) {
    return extraDay.horarioSaida;
  }
  const dayOfWeek = getDayOfWeekFromDate(date);
  return getStudentDepartureTimeForDay(student, dayOfWeek);
}

export function getISOWeekNumber(date: Date): { year: number; weekNumber: number } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return { year: d.getUTCFullYear(), weekNumber: weekNo };
}

export function getWeekDateRange(year: number, weekNumber: number): { startDate: Date; endDate: Date } {
  // Simple calculation for ISO week Monday (treat Sunday as ISO day 7)
  const simple = new Date(year, 0, 1 + (weekNumber - 1) * 7);
  const dow = simple.getDay() || 7;
  const ISOweekStart = simple;
  if (dow <= 4) {
    ISOweekStart.setDate(simple.getDate() - dow + 1);
  } else {
    ISOweekStart.setDate(simple.getDate() + (8 - dow));
  }

  const startDate = new Date(ISOweekStart);
  const endDate = new Date(ISOweekStart);
  endDate.setDate(startDate.getDate() + 4); // Monday to Friday

  return { startDate, endDate };
}

/**
 * Returns total ISO-8601 weeks in a given year (52 or 53).
 * Dec 28 is always inside the final ISO week of the calendar year.
 */
export function getISOWeeksCountInYear(year: number): number {
  const dec28 = new Date(year, 11, 28, 12, 0, 0);
  const info = getISOWeekNumber(dec28);
  return info.year === year ? info.weekNumber : 52;
}

export function formatDateBR(dateString: string): string {
  if (!dateString) return '';
  const [year, month, day] = dateString.split('-');
  return `${day}/${month}/${year}`;
}

export function formatDateShort(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}`;
}

export function toISODateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getWeekInfo(year: number, weekNumber: number): WeekInfo {
  const { startDate, endDate } = getWeekDateRange(year, weekNumber);
  const startStr = toISODateString(startDate);
  const endStr = toISODateString(endDate);
  
  return {
    year,
    weekNumber,
    startDate: startStr,
    endDate: endStr,
    label: `Semana ${weekNumber} (${formatDateShort(startDate)} a ${formatDateShort(endDate)}/${year})`,
  };
}

export function getWeekDays(startDateStr: string): { dateStr: string; dayName: string; dayShort: string }[] {
  const [year, month, day] = startDateStr.split('-').map(Number);
  const startDate = new Date(year, month - 1, day);
  
  const dayNames = ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira'];
  const dayShorts = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex'];
  
  const days = [];
  for (let i = 0; i < 5; i++) {
    const d = new Date(startDate);
    d.setDate(startDate.getDate() + i);
    days.push({
      dateStr: toISODateString(d),
      dayName: dayNames[i],
      dayShort: `${dayShorts[i]} (${formatDateShort(d)})`,
    });
  }
  return days;
}

export function getDayOfWeekFromDate(date: Date | string): 'segunda' | 'terca' | 'quarta' | 'quinta' | 'sexta' | null {
  let d: Date;
  if (typeof date === 'string') {
    const parts = date.split('-').map(Number);
    if (parts.length === 3) {
      d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      d = new Date(date);
    }
  } else {
    d = date;
  }

  const day = d.getDay(); // 0: Dom, 1: Seg, 2: Ter, 3: Qua, 4: Qui, 5: Sex, 6: Sáb
  switch (day) {
    case 1:
      return 'segunda';
    case 2:
      return 'terca';
    case 3:
      return 'quarta';
    case 4:
      return 'quinta';
    case 5:
      return 'sexta';
    default:
      return null;
  }
}

export function getDayOfWeekLabel(day: 'segunda' | 'terca' | 'quarta' | 'quinta' | 'sexta' | string): string {
  switch (day) {
    case 'segunda':
      return 'Segunda-feira';
    case 'terca':
      return 'Terça-feira';
    case 'quarta':
      return 'Quarta-feira';
    case 'quinta':
      return 'Quinta-feira';
    case 'sexta':
      return 'Sexta-feira';
    default:
      return day;
  }
}

/**
 * Checks if a date falls on a weekend (Saturday = 6, Sunday = 0)
 */
export function isWeekend(date: Date | string): boolean {
  let d: Date;
  if (typeof date === 'string') {
    const parts = date.split('-').map(Number);
    if (parts.length === 3) {
      d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      d = new Date(date);
    }
  } else {
    d = date;
  }
  const day = d.getDay();
  return day === 0 || day === 6; // 0 = Domingo, 6 = Sábado
}

export function isSaturday(date: Date | string): boolean {
  let d: Date;
  if (typeof date === 'string') {
    const parts = date.split('-').map(Number);
    if (parts.length === 3) {
      d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      d = new Date(date);
    }
  } else {
    d = date;
  }
  return d.getDay() === 6;
}

export function isSunday(date: Date | string): boolean {
  let d: Date;
  if (typeof date === 'string') {
    const parts = date.split('-').map(Number);
    if (parts.length === 3) {
      d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      d = new Date(date);
    }
  } else {
    d = date;
  }
  return d.getDay() === 0;
}

export function getDayNameFull(date: Date | string): string {
  let d: Date;
  if (typeof date === 'string') {
    const parts = date.split('-').map(Number);
    if (parts.length === 3) {
      d = new Date(parts[0], parts[1] - 1, parts[2]);
    } else {
      d = new Date(date);
    }
  } else {
    d = date;
  }
  const dayNames = [
    'Domingo',
    'Segunda-feira',
    'Terça-feira',
    'Quarta-feira',
    'Quinta-feira',
    'Sexta-feira',
    'Sábado',
  ];
  return dayNames[d.getDay()] || '';
}

/**
 * Checks if a specific date string (YYYY-MM-DD) falls within a registered holiday, recess, or vacation period
 */
export function isHolidayOrRecess(dateStr: string, holidays: HolidayItem[]): HolidayItem | undefined {
  if (!dateStr || !holidays || holidays.length === 0) return undefined;
  return holidays.find((h) => {
    if (!h || !h.date) return false;
    const start = h.date;
    const end = h.endDate && h.endDate >= h.date ? h.endDate : h.date;
    return dateStr >= start && dateStr <= end;
  });
}

/**
 * Calculates duration and school days breakdown for a holiday or recess interval
 * Accurately includes all calendar days (weekdays + weekends) in totalCalendarDays,
 * and tracks schoolDaysCount (Mon-Fri) and weekendDaysCount (Sat-Sun).
 */
export function calculateHolidayDuration(startDateStr: string, endDateStr?: string): {
  totalCalendarDays: number;
  schoolDaysCount: number;
  weekendDaysCount: number;
} {
  if (!startDateStr) {
    return { totalCalendarDays: 1, schoolDaysCount: 1, weekendDaysCount: 0 };
  }

  const endStr = endDateStr && endDateStr >= startDateStr ? endDateStr : startDateStr;
  const [sY, sM, sD] = startDateStr.split('-').map(Number);
  const [eY, eM, eD] = endStr.split('-').map(Number);

  // Set hours to 12:00:00 to avoid DST / timezone jump issues
  const start = new Date(sY, sM - 1, sD, 12, 0, 0);
  const end = new Date(eY, eM - 1, eD, 12, 0, 0);

  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
    const isWk = isWeekend(startDateStr);
    return { totalCalendarDays: 1, schoolDaysCount: isWk ? 0 : 1, weekendDaysCount: isWk ? 1 : 0 };
  }

  let totalCalendarDays = 0;
  let schoolDaysCount = 0;
  let weekendDaysCount = 0;

  const cur = new Date(start);
  while (cur <= end) {
    totalCalendarDays++;
    const day = cur.getDay();
    if (day === 0 || day === 6) {
      weekendDaysCount++;
    } else {
      schoolDaysCount++;
    }
    cur.setDate(cur.getDate() + 1);
  }

  return { totalCalendarDays, schoolDaysCount, weekendDaysCount };
}

/**
 * Formats a holiday item's date or interval for user-friendly display (e.g. "20/07/2026 a 30/07/2026" or "07/09/2026")
 */
export function formatHolidayRange(holiday: HolidayItem): string {
  if (!holiday || !holiday.date) return '';
  if (!holiday.endDate || holiday.endDate === holiday.date) {
    return formatDateBR(holiday.date);
  }
  return `${formatDateBR(holiday.date)} a ${formatDateBR(holiday.endDate)}`;
}

/**
 * Formats a holiday item's date or interval with short format (e.g. "20/07 a 30/07" or "07/09")
 */
export function formatHolidayRangeShort(holiday: HolidayItem): string {
  if (!holiday || !holiday.date) return '';
  const sParts = holiday.date.split('-');
  const startFormatted = sParts.length === 3 ? `${sParts[2]}/${sParts[1]}` : holiday.date;

  if (!holiday.endDate || holiday.endDate === holiday.date) {
    return startFormatted;
  }

  const eParts = holiday.endDate.split('-');
  const endFormatted = eParts.length === 3 ? `${eParts[2]}/${eParts[1]}` : holiday.endDate;

  return `${startFormatted} a ${endFormatted}`;
}

/**
 * Returns effective school days (Monday-Friday, excluding weekends and registered holidays/vacations)
 */
export function getEffectiveSchoolDays(
  startDateStr: string,
  endDateStr: string,
  holidays: HolidayItem[]
): {
  effectiveDays: { dateStr: string; dayName: string; dayShort: string }[];
  effectiveDaysCount: number;
  holidaysCount: number;
} {
  const [startYear, startMonth, startDay] = startDateStr.split('-').map(Number);
  const [endYear, endMonth, endDay] = endDateStr.split('-').map(Number);

  const cur = new Date(startYear, startMonth - 1, startDay);
  const end = new Date(endYear, endMonth - 1, endDay);

  const effectiveDays: { dateStr: string; dayName: string; dayShort: string }[] = [];
  let holidaysCount = 0;

  while (cur <= end) {
    const dateStr = toISODateString(cur);
    const dayOfWeek = cur.getDay();

    // Check if it's a weekday (1-5)
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      const holidayHit = isHolidayOrRecess(dateStr, holidays);
      if (holidayHit) {
        holidaysCount++;
      } else {
        effectiveDays.push({
          dateStr,
          dayName: getDayNameFull(cur),
          dayShort: `${formatDateShort(cur)}`,
        });
      }
    }

    cur.setDate(cur.getDate() + 1);
  }

  return {
    effectiveDays,
    effectiveDaysCount: effectiveDays.length,
    holidaysCount,
  };
}

/**
 * Normalizes a holiday title for semantic idempotency comparison.
 */
function normalizeHolidayNameKey(name?: string): string {
  return (name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Checks whether a holiday interval intersects with a given year (YYYY).
 */
export function doesHolidayIntersectYear(holiday: HolidayItem, targetYear: string | number): boolean {
  if (!holiday || !holiday.date) return false;
  if (targetYear === 'TODOS' || targetYear === '') return true;
  const yr = String(targetYear).trim();
  if (!/^\d{4}$/.test(yr)) return true;
  const yearStart = `${yr}-01-01`;
  const yearEnd = `${yr}-12-31`;
  const start = holiday.date;
  const end = holiday.endDate && holiday.endDate >= holiday.date ? holiday.endDate : holiday.date;
  return start <= yearEnd && end >= yearStart;
}

/**
 * Calculates calendar/school/weekend duration for a holiday, optionally clipped to a specific year.
 */
export function calculateHolidayDurationForYear(
  holiday: HolidayItem,
  targetYear?: string | number
): {
  totalCalendarDays: number;
  schoolDaysCount: number;
  weekendDaysCount: number;
} {
  if (!holiday || !holiday.date) {
    return { totalCalendarDays: 0, schoolDaysCount: 0, weekendDaysCount: 0 };
  }
  const rawStart = holiday.date;
  const rawEnd = holiday.endDate && holiday.endDate >= holiday.date ? holiday.endDate : holiday.date;

  if (!targetYear || targetYear === 'TODOS') {
    return calculateHolidayDuration(rawStart, rawEnd);
  }

  const yr = String(targetYear).trim();
  if (!/^\d{4}$/.test(yr)) {
    return calculateHolidayDuration(rawStart, rawEnd);
  }

  const yearStart = `${yr}-01-01`;
  const yearEnd = `${yr}-12-31`;
  const clippedStart = rawStart > yearStart ? rawStart : yearStart;
  const clippedEnd = rawEnd < yearEnd ? rawEnd : yearEnd;

  if (clippedEnd < clippedStart) {
    return { totalCalendarDays: 0, schoolDaysCount: 0, weekendDaysCount: 0 };
  }

  return calculateHolidayDuration(clippedStart, clippedEnd);
}

/**
 * Expands a holiday interval (optionally clipped to targetYear) into individual YYYY-MM-DD strings.
 */
function expandHolidayDateStrings(holiday: HolidayItem, targetYear?: string): string[] {
  if (!holiday || !holiday.date) return [];
  const rawStart = holiday.date;
  const rawEnd = holiday.endDate && holiday.endDate >= holiday.date ? holiday.endDate : holiday.date;

  let startStr = rawStart;
  let endStr = rawEnd;
  if (targetYear && targetYear !== 'TODOS' && /^\d{4}$/.test(targetYear)) {
    const yearStart = `${targetYear}-01-01`;
    const yearEnd = `${targetYear}-12-31`;
    startStr = rawStart > yearStart ? rawStart : yearStart;
    endStr = rawEnd < yearEnd ? rawEnd : yearEnd;
  }

  if (endStr < startStr) return [];

  const [sY, sM, sD] = startStr.split('-').map(Number);
  const [eY, eM, eD] = endStr.split('-').map(Number);
  const cur = new Date(sY, sM - 1, sD, 12, 0, 0);
  const end = new Date(eY, eM - 1, eD, 12, 0, 0);
  if (isNaN(cur.getTime()) || isNaN(end.getTime())) return [];

  const dates: string[] = [];
  while (cur <= end) {
    dates.push(toISODateString(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return dates;
}

export interface HolidaySummaryStats {
  totalEvents: number;
  totalDays: number;
  totalSchoolDays: number;
  totalWeekendDays: number;
  totalRecessoDays: number;
  totalRecessoSchoolDays: number;
  totalRecessoWeekendDays: number;
  recessoPeriodsCount: number;
  totalFeriadoDays: number;
  totalFeriadoSchoolDays: number;
  totalFeriadoWeekendDays: number;
  feriadoDatesCount: number;
}

/**
 * Computes exact non-double-counted calendar and weekday (school-day) summary counts
 * for a given year filter ('TODOS' or '2026'/'2027'/...).
 */
export function computeHolidaySummaryStats(
  holidays: HolidayItem[],
  selectedYear: string
): HolidaySummaryStats {
  const inYear = (holidays || []).filter((h) => doesHolidayIntersectYear(h, selectedYear));

  const recessoDates = new Set<string>();
  const feriadoDates = new Set<string>();
  const allDates = new Set<string>();

  let recessoPeriodsCount = 0;
  let feriadoDatesCount = 0;

  inYear.forEach((h) => {
    const normalizedType = h.type === 'feriado' ? 'feriado' : 'recesso';
    const expanded = expandHolidayDateStrings(h, selectedYear);

    if (normalizedType === 'recesso') {
      recessoPeriodsCount++;
      expanded.forEach((d) => {
        recessoDates.add(d);
        allDates.add(d);
      });
    } else {
      feriadoDatesCount++;
      expanded.forEach((d) => {
        feriadoDates.add(d);
        allDates.add(d);
      });
    }
  });

  const countSplit = (dateSet: Set<string>) => {
    let schoolDays = 0;
    let weekendDays = 0;
    dateSet.forEach((d) => {
      if (isWeekend(d)) weekendDays++;
      else schoolDays++;
    });
    return {
      total: dateSet.size,
      schoolDays,
      weekendDays,
    };
  };

  const recessoSplit = countSplit(recessoDates);
  const feriadoSplit = countSplit(feriadoDates);
  const allSplit = countSplit(allDates);

  return {
    totalEvents: inYear.length,
    totalDays: allSplit.total,
    totalSchoolDays: allSplit.schoolDays,
    totalWeekendDays: allSplit.weekendDays,
    totalRecessoDays: recessoSplit.total,
    totalRecessoSchoolDays: recessoSplit.schoolDays,
    totalRecessoWeekendDays: recessoSplit.weekendDays,
    recessoPeriodsCount,
    totalFeriadoDays: feriadoSplit.total,
    totalFeriadoSchoolDays: feriadoSplit.schoolDays,
    totalFeriadoWeekendDays: feriadoSplit.weekendDays,
    feriadoDatesCount,
  };
}

function deriveHolidayYear(holiday: HolidayItem): number | undefined {
  if (typeof holiday.ano === 'number' && !isNaN(holiday.ano) && holiday.ano > 1900) {
    return holiday.ano;
  }
  const match = /^(\d{4})-/.exec(holiday.date || '');
  return match ? Number(match[1]) : undefined;
}

const OFFICIAL_2026_BASE_LOOKUP: Array<{ id: string; date: string; endDate: string }> = [
  { id: 'hol_2026_01_01', date: '2026-01-01', endDate: '2026-01-01' },
  { id: 'hol_2026_02_16', date: '2026-02-16', endDate: '2026-02-18' },
  { id: 'hol_2026_04_03', date: '2026-04-03', endDate: '2026-04-03' },
  { id: 'hol_2026_04_21', date: '2026-04-21', endDate: '2026-04-21' },
  { id: 'hol_2026_05_01', date: '2026-05-01', endDate: '2026-05-01' },
  { id: 'hol_2026_06_04', date: '2026-06-04', endDate: '2026-06-05' },
  { id: 'hol_2026_07_13', date: '2026-07-13', endDate: '2026-07-24' },
  { id: 'hol_2026_09_07', date: '2026-09-07', endDate: '2026-09-07' },
  { id: 'hol_2026_10_12', date: '2026-10-12', endDate: '2026-10-12' },
  { id: 'hol_2026_10_15', date: '2026-10-15', endDate: '2026-10-15' },
  { id: 'hol_2026_11_02', date: '2026-11-02', endDate: '2026-11-02' },
  { id: 'hol_2026_11_15', date: '2026-11-15', endDate: '2026-11-15' },
  { id: 'hol_2026_11_20', date: '2026-11-20', endDate: '2026-11-20' },
  { id: 'hol_2026_12_21', date: '2026-12-21', endDate: '2026-12-31' },
];

const OFFICIAL_2026_IDS = new Set(OFFICIAL_2026_BASE_LOOKUP.map((item) => item.id));
const OFFICIAL_2026_RANGES = new Set(OFFICIAL_2026_BASE_LOOKUP.map((item) => `${item.date}|${item.endDate}`));

function isMisplaced2027HolidayIn2026(h: HolidayItem): boolean {
  if (!h.date || !h.date.startsWith('2026-')) return false;
  const normName = normalizeHolidayNameKey(h.name);
  const normDesc = normalizeHolidayNameKey(h.description);
  const effectiveEnd = h.endDate && h.endDate >= h.date ? h.endDate : h.date;

  // Explicit 2027 metadata or label stored with a 2026 date
  if (
    h.ano === 2027 ||
    (h.id && h.id.includes('2027')) ||
    /\b2027\b/.test(normName) ||
    /\b2027\b/.test(normDesc)
  ) {
    return true;
  }

  // 2027-only movable / shifted dates stamped in 2026 (in 2026: Carnaval 02-16..18, Sexta Santa 04-03, Corpus 06-04..05, Julho 07-13..24, Fim de Ano 12-21..31)
  if (h.date >= '2026-02-08' && h.date <= '2026-02-10' && normName.includes('carnaval')) {
    return true;
  }
  if (h.date === '2026-03-26' && (normName.includes('sexta-feira santa') || normName.includes('sexta feira santa') || normName.includes('paixao'))) {
    return true;
  }
  if (h.date === '2026-05-27' && normName.includes('corpus christi')) {
    return true;
  }
  if (h.date === '2026-07-12' && effectiveEnd === '2026-07-23' && normName.includes('recesso') && (normName.includes('julho') || normName.includes('meio de ano'))) {
    return true;
  }
  if (h.date === '2026-12-20' && effectiveEnd === '2026-12-31' && normName.includes('recesso') && normName.includes('fim de ano')) {
    return true;
  }

  return false;
}

function get2026CanonicalFamilyKey(h: HolidayItem): string {
  const normName = normalizeHolidayNameKey(h.name);
  if (normName.includes('confraternizacao universal') || normName.includes('ano novo')) return '2026_family_ano_novo';
  if (normName.includes('tiradentes')) return '2026_family_tiradentes';
  if (normName.includes('trabalho')) return '2026_family_trabalho';
  if (normName.includes('independencia')) return '2026_family_independencia';
  if (normName.includes('aparecida') || normName.includes('criancas')) return '2026_family_aparecida';
  if (normName.includes('finados')) return '2026_family_finados';
  if (normName.includes('proclamacao da republica')) return '2026_family_republica';
  if (normName.includes('consciencia negra') || normName.includes('zumbi')) return '2026_family_consciencia_negra';
  if (normName.includes('imaculada conceicao')) return '2026_family_imaculada';
  if (normName.includes('revolucao constitucionalista')) return '2026_family_revolucao_sp';
  if (normName.includes('dia do professor')) return '2026_family_professor';
  if (normName.includes('sexta-feira santa') || normName.includes('sexta feira santa') || normName.includes('paixao de cristo')) return '2026_family_sexta_santa';
  if (normName.includes('corpus christi')) return '2026_family_corpus_christi';
  if (normName.includes('recesso') && (normName.includes('julho') || normName.includes('meio de ano'))) return '2026_family_recesso_julho';
  if (normName.includes('recesso') && normName.includes('fim de ano')) return '2026_family_recesso_fim_ano';
  const effectiveEnd = h.endDate && h.endDate >= h.date ? h.endDate : h.date;
  return `2026_range_${h.date}|${effectiveEnd}`;
}

function scoreOriginal2026Priority(h: HolidayItem): number {
  const effectiveEnd = h.endDate && h.endDate >= h.date ? h.endDate : h.date;
  let score = 0;
  if (OFFICIAL_2026_IDS.has(h.id)) score += 2000;
  if (OFFICIAL_2026_RANGES.has(`${h.date}|${effectiveEnd}`)) score += 1000;
  if (/^hol_2026_\d{2}_\d{2}$/.test(h.id)) score += 400;
  if (!h.id.includes('2027') && h.ano !== 2027) score += 200;
  return score;
}

/**
 * Sanitizes misplaced 2027 records that were saved with 2026 dates and deduplicates
 * duplicated 2026 entries, preserving original 2026 history intact and returning
 * the removed record IDs so Firestore can also be cleaned up automatically.
 */
export function sanitizeMisplacedAndDuplicate2026Holidays(holidays: HolidayItem[]): {
  cleaned: HolidayItem[];
  removedIds: string[];
} {
  const removedIdsSet = new Set<string>();
  const keptNon2026: HolidayItem[] = [];
  const candidates2026: HolidayItem[] = [];

  (holidays || []).forEach((h) => {
    if (!h || !h.id || !h.date || !h.name) return;

    if (!h.date.startsWith('2026-')) {
      keptNon2026.push({
        ...h,
        ano: deriveHolidayYear(h),
      });
      return;
    }

    if (isMisplaced2027HolidayIn2026(h)) {
      removedIdsSet.add(h.id);
      return;
    }

    candidates2026.push({
      ...h,
      ano: 2026,
    });
  });

  // Group 2026 candidates by exact range first, then canonical 2026 holiday family
  const byRange = new Map<string, HolidayItem[]>();
  candidates2026.forEach((h) => {
    const effectiveEnd = h.endDate && h.endDate >= h.date ? h.endDate : h.date;
    const rangeKey = `${h.date}|${effectiveEnd}`;
    const bucket = byRange.get(rangeKey) || [];
    bucket.push(h);
    byRange.set(rangeKey, bucket);
  });

  const pickWinner = (group: HolidayItem[]): HolidayItem => {
    const sorted = [...group].sort((a, b) => {
      const scoreDiff = scoreOriginal2026Priority(b) - scoreOriginal2026Priority(a);
      if (scoreDiff !== 0) return scoreDiff;
      const aMs = a.createdAt ? Date.parse(a.createdAt) : Number.MAX_SAFE_INTEGER;
      const bMs = b.createdAt ? Date.parse(b.createdAt) : Number.MAX_SAFE_INTEGER;
      if (!isNaN(aMs) && !isNaN(bMs) && aMs !== bMs) return aMs - bMs;
      return a.id.localeCompare(b.id);
    });
    const winner = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].id !== winner.id) {
        removedIdsSet.add(sorted[i].id);
      }
    }
    return winner;
  };

  const rangeWinners: HolidayItem[] = [];
  byRange.forEach((group) => {
    rangeWinners.push(pickWinner(group));
  });

  const byFamily = new Map<string, HolidayItem[]>();
  rangeWinners.forEach((h) => {
    const familyKey = get2026CanonicalFamilyKey(h);
    const bucket = byFamily.get(familyKey) || [];
    bucket.push(h);
    byFamily.set(familyKey, bucket);
  });

  const final2026: HolidayItem[] = [];
  byFamily.forEach((group) => {
    final2026.push(pickWinner(group));
  });

  const cleaned = deduplicateHolidaysList([...final2026, ...keptNon2026]);
  return {
    cleaned,
    removedIds: Array.from(removedIdsSet),
  };
}

/**
 * Deduplicates a holidays array cleanly by ID and semantic key (date + endDate + normalizedName).
 */
export function deduplicateHolidaysList(holidays: HolidayItem[]): HolidayItem[] {
  const seenIds = new Set<string>();
  const seenSemantic = new Set<string>();
  const result: HolidayItem[] = [];

  (holidays || []).forEach((h) => {
    if (!h || !h.id || !h.date || !h.name) return;
    const effectiveEnd = h.endDate && h.endDate >= h.date ? h.endDate : h.date;
    const normalizedType = h.type === 'feriado' ? 'feriado' : 'recesso';
    const semanticKey = `${h.date}|${effectiveEnd}|${normalizeHolidayNameKey(h.name)}`;

    if (seenIds.has(h.id) || seenSemantic.has(semanticKey)) {
      return;
    }

    seenIds.add(h.id);
    seenSemantic.add(semanticKey);
    result.push({
      ...h,
      ano: deriveHolidayYear(h),
      endDate: h.endDate && h.endDate !== h.date ? h.endDate : undefined,
      type: normalizedType,
    });
  });

  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export interface IdempotentHolidayMergeResult {
  merged: HolidayItem[];
  changedItems: HolidayItem[];
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
}

/**
 * Idempotently merges incoming holidays (e.g. Official 2027 preset) into existing holidays,
 * preserving all untouched records (such as 2026 history and custom user entries)
 * and avoiding duplicates even if clicked multiple times.
 */
export function mergeHolidaysIdempotent(
  existing: HolidayItem[],
  incoming: HolidayItem[]
): IdempotentHolidayMergeResult {
  const { cleaned } = sanitizeMisplacedAndDuplicate2026Holidays(existing || []);
  const working = [...cleaned];

  const changedItems: HolidayItem[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;

  const nowIso = new Date().toISOString();

  (incoming || []).forEach((inc) => {
    if (!inc || !inc.id || !inc.date || !inc.name) return;

    const incEnd = inc.endDate && inc.endDate >= inc.date ? inc.endDate : undefined;
    const incEffectiveEnd = incEnd || inc.date;
    const incType = inc.type === 'feriado' ? 'feriado' : 'recesso';
    const incAno = deriveHolidayYear(inc);
    const incSemantic = `${inc.date}|${incEffectiveEnd}|${normalizeHolidayNameKey(inc.name)}`;

    const matchIdx = working.findIndex((ex) => {
      if (ex.id === inc.id) return true;
      const exEffectiveEnd = ex.endDate && ex.endDate >= ex.date ? ex.endDate : ex.date;
      const exSemantic = `${ex.date}|${exEffectiveEnd}|${normalizeHolidayNameKey(ex.name)}`;
      return exSemantic === incSemantic;
    });

    if (matchIdx === -1) {
      const created: HolidayItem = {
        ...inc,
        ano: incAno,
        endDate: incEnd,
        type: incType,
        createdAt: inc.createdAt || nowIso,
        updatedAt: inc.updatedAt || nowIso,
      };
      working.push(created);
      changedItems.push(created);
      addedCount++;
      return;
    }

    const current = working[matchIdx];
    const currentEnd = current.endDate && current.endDate >= current.date ? current.endDate : undefined;
    const currentType = current.type === 'feriado' ? 'feriado' : 'recesso';
    const currentAno = deriveHolidayYear(current);

    const isSame =
      current.date === inc.date &&
      (currentEnd || '') === (incEnd || '') &&
      current.name.trim() === inc.name.trim() &&
      currentType === incType &&
      currentAno === incAno &&
      (current.description || '').trim() === (inc.description || '').trim();

    if (isSame) {
      unchangedCount++;
      return;
    }

    const updated: HolidayItem = {
      ...current,
      ano: incAno,
      date: inc.date,
      endDate: incEnd,
      name: inc.name.trim(),
      type: incType,
      description: inc.description || current.description,
      createdAt: current.createdAt || nowIso,
      updatedAt: nowIso,
    };
    working[matchIdx] = updated;
    changedItems.push(updated);
    updatedCount++;
  });

  const merged = deduplicateHolidaysList(working);
  return {
    merged,
    changedItems,
    addedCount,
    updatedCount,
    unchangedCount,
  };
}
