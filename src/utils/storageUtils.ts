import { Student, AttendanceRecord, ActivityType, TurmaType, AttendanceStatus, ActivityItem, ScheduleBlock, HolidayItem, PontoRecord, PontoMonthClosing, SemanarioPlan, DayOfWeek, StudentStatus, ContractType, UserProfile, ExtraDayRecord, DaySwapRecord } from '../types';
import { INITIAL_STUDENTS, TURMAS_LIST, ACTIVITIES_LIST, INITIAL_HOLIDAYS, REMOVED_CATEGORY_NAMES } from '../data/initialData';
import { getISOWeekNumber, getWeekInfo, getWeekDays, toISODateString, deduplicateHolidaysList, sanitizeMisplacedAndDuplicate2026Holidays } from './dateUtils';
import { normalizeAttendanceStatus } from './frequenciaUtils';
import { getInitialSamplePlans } from './semanarioUtils';
import { getDefaultScheduleBlocks } from './scheduleDefaults';
import { syncMealSnapshotsFromRecords } from './mealFinanceUtils';
import { getLocalUsersList, saveLocalUsersList, normalizeAndDeduplicateUsers, PRESET_USERS } from './authUtils';
import { repairOverlappedPontoRecords } from './pontoUtils';
import { deduplicateSemanarioPlans, deduplicateScheduleBlocks } from './scheduleDeduplication';
import { sortTurmasPedagogical } from './turmaUtils';

export const STUDENTS_KEY = 'integral_frequencia_students_v1';
export const DELETED_STUDENTS_KEY = 'integral_frequencia_deleted_students_v1';
export const RECORDS_KEY = 'integral_frequencia_records_v1';
export const ATTENDANCE_OUTBOX_KEY = 'integral_frequencia_attendance_outbox_v1';
export const TURMAS_KEY = 'integral_frequencia_turmas_v1';
export const ACTIVITIES_KEY = 'integral_frequencia_activities_v1';
export const SCHEDULES_KEY = 'integral_frequencia_schedules_v1';
export const HOLIDAYS_KEY = 'integral_frequencia_holidays_v1';
export const PONTO_RECORDS_KEY = 'integral_frequencia_ponto_records_v1';
export const PONTO_CLOSINGS_KEY = 'integral_frequencia_ponto_closings_v1';
export const SEMANARIO_KEY = 'integral_semanario_plans_v1';
export const SEMANARIO_OUTBOX_KEY = 'integral_semanario_outbox_v1';
export const ALL_USERS_KEY = 'frequencia_integral_all_users';

export { normalizeAndDeduplicateUsers };

export const KNOWN_PURGED_2027_IDS = new Set<string>([
  'st-1793979401393-21',
  'st-1793977256640-21',
]);

export const KNOWN_PURGED_DUPLICATE_IDS = new Set<string>([
  'st-1790358651800-dl4g', // Maria Cecilia Trindade Latterza (3º Ano Azul - cancelado duplicado)
]);

export const PROTECTED_MINI_MATERNAL_2026_IDS = new Set<string>([
  'st-2026-minimaternal-gael-sturrari',
  'st-2026-minimaternal-lyan-adolpho-vieira-gardin',
  'st-2026-minimaternal-samuel-armani-boa-nova',
  'st-2026-minimaternal-anthony-rabelo-goncalves',
  'st-1786023256048-1-h1if',
  'st-1786023256048-2-0bbc',
  'st-1786023256048-3-xx25',
  'st-1786023256048-4-l16u',
]);

/**
 * Identifica o aluno José Ricardo Bijora Maneghin/Meneghin independentemente de acentos ou grafia do sobrenome.
 */
export function isJoseRicardoManeghin(student?: { id?: string; name?: string } | null): boolean {
  if (!student) return false;
  const id = (student.id || '').toLowerCase();
  if (id.includes('jose-ricardo-bijora-maneghin') || id.includes('jose-ricardo-bijora-meneghin')) {
    return true;
  }
  const norm = (student.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return norm.includes('jose ricardo') && (norm.includes('maneghin') || norm.includes('meneghin'));
}

/**
 * Identifica alunos explicitamente expurgados por ID conhecido de lote legado.
 */
export function isSurplus2027Student(student: { id?: string; name?: string; anoLetivo?: number }): boolean {
  if (!student) return false;
  if (student.id && KNOWN_PURGED_2027_IDS.has(student.id)) return true;
  return false;
}

export function getDeletedStudentIds(): Set<string> {
  const set = new Set<string>([
    ...KNOWN_PURGED_2027_IDS,
    ...KNOWN_PURGED_DUPLICATE_IDS,
  ]);
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DELETED_STUDENTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => set.add(id));
        }
      }
    }
  } catch (e) {
    console.error('Erro ao ler IDs de alunos excluídos:', e);
  }
  // Os 9 alunos oficiais do Mini Maternal 2026 nunca devem ser considerados excluídos
  PROTECTED_MINI_MATERNAL_2026_IDS.forEach((id) => set.delete(id));
  return set;
}

export function markStudentAsDeleted(id: string): void {
  if (!id) return;
  if (PROTECTED_MINI_MATERNAL_2026_IDS.has(id)) {
    console.warn('[storageUtils] Bloqueada exclusão de aluno protegido do Mini Maternal 2026:', id);
    return;
  }
  try {
    const set = getDeletedStudentIds();
    set.add(id);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DELETED_STUDENTS_KEY, JSON.stringify(Array.from(set)));
    }
  } catch (e) {
    console.error('Erro ao registrar aluno como excluído:', e);
  }
}

export function unmarkStudentAsDeleted(id: string): void {
  if (!id) return;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DELETED_STUDENTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.includes(id)) {
          localStorage.setItem(
            DELETED_STUDENTS_KEY,
            JSON.stringify(parsed.filter((item) => item !== id))
          );
        }
      }
    }
  } catch (e) {
    console.error('Erro ao remover aluno da lista de excluídos:', e);
  }
}

/**
 * Limpeza de Cache ao Deletar:
 * Remove o aluno do LocalStorage e registra o ID na lista de exclusão
 * para evitar que o cache do navegador re-sincronize o documento antigo.
 */
export function removeStudentFromLocalStorage(id: string): void {
  if (!id) return;
  try {
    markStudentAsDeleted(id);
    const raw = localStorage.getItem(STUDENTS_KEY);
    if (raw) {
      const parsed: any[] = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const filtered = parsed.filter((s) => s.id !== id && !isMockStudent(s));
        localStorage.setItem(STUDENTS_KEY, JSON.stringify(filtered));
      }
    }
  } catch (e) {
    console.error('Erro ao remover aluno do LocalStorage:', e);
  }
}

export interface AttendanceOutboxItem {
  id: string;
  type: 'SET' | 'DELETE';
  record?: AttendanceRecord;
  recordId: string;
  timestamp: number;
}

export function getAttendanceOutbox(): AttendanceOutboxItem[] {
  try {
    const raw = localStorage.getItem(ATTENDANCE_OUTBOX_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error('Erro ao ler outbox de frequência:', e);
  }
  return [];
}

export function addToAttendanceOutbox(item: Omit<AttendanceOutboxItem, 'id' | 'timestamp'> & { id?: string; timestamp?: number }): void {
  try {
    const current = getAttendanceOutbox();
    const id = item.id || `outbox_${item.recordId}_${Date.now()}`;
    const timestamp = item.timestamp || Date.now();
    const filtered = current.filter((i) => i.recordId !== item.recordId);
    const updated = [...filtered, { ...item, id, timestamp }];
    localStorage.setItem(ATTENDANCE_OUTBOX_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Erro ao adicionar item na outbox de frequência:', e);
  }
}

export function removeFromAttendanceOutbox(recordId: string): void {
  try {
    const current = getAttendanceOutbox();
    const updated = current.filter((i) => i.recordId !== recordId && i.id !== recordId);
    localStorage.setItem(ATTENDANCE_OUTBOX_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Erro ao remover item da outbox de frequência:', e);
  }
}

export function clearAttendanceOutbox(): void {
  try {
    localStorage.removeItem(ATTENDANCE_OUTBOX_KEY);
  } catch (e) {
    console.error('Erro ao limpar outbox:', e);
  }
}

export interface SemanarioOutboxItem {
  id: string;
  type: 'SET' | 'DELETE';
  plan?: SemanarioPlan;
  planId: string;
  timestamp: number;
}

export function getSemanarioOutbox(): SemanarioOutboxItem[] {
  try {
    const raw = localStorage.getItem(SEMANARIO_OUTBOX_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error('Erro ao ler outbox do Semanário:', e);
  }
  return [];
}

export function addToSemanarioOutbox(
  item: Omit<SemanarioOutboxItem, 'id' | 'timestamp'> & { id?: string; timestamp?: number }
): void {
  try {
    const current = getSemanarioOutbox();
    const id = item.id || `sem_outbox_${item.planId}_${Date.now()}`;
    const timestamp = item.timestamp || Date.now();
    const filtered = current.filter((i) => i.planId !== item.planId);
    const updated = [...filtered, { ...item, id, timestamp }];
    try {
      localStorage.setItem(SEMANARIO_OUTBOX_KEY, JSON.stringify(updated));
    } catch {
      // Se exceder a cota de armazenamento com fotos em base64, remove apenas fotos da fila para garantir os textos
      const stripped = updated.map((entry) =>
        entry.plan && Array.isArray(entry.plan.photos) && entry.plan.photos.length > 0
          ? { ...entry, plan: { ...entry.plan, photos: [] } }
          : entry
      );
      localStorage.setItem(SEMANARIO_OUTBOX_KEY, JSON.stringify(stripped));
    }
  } catch (e) {
    console.error('Erro ao adicionar item na outbox do Semanário:', e);
  }
}

export function removeFromSemanarioOutbox(planId: string): void {
  try {
    const current = getSemanarioOutbox();
    const updated = current.filter((i) => i.planId !== planId && i.id !== planId);
    localStorage.setItem(SEMANARIO_OUTBOX_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Erro ao remover item da outbox do Semanário:', e);
  }
}

export function clearSemanarioOutbox(): void {
  try {
    localStorage.removeItem(SEMANARIO_OUTBOX_KEY);
  } catch (e) {
    console.error('Erro ao limpar outbox do Semanário:', e);
  }
}

export function loadUsers(): UserProfile[] {
  const list = getLocalUsersList();
  return normalizeAndDeduplicateUsers(list);
}

export function saveUsers(users: UserProfile[]): void {
  const deduped = normalizeAndDeduplicateUsers(users);
  saveLocalUsersList(deduped);
}

export const DEFAULT_DIAS_FREQUENCIA: DayOfWeek[] = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];

function sanitizeExtraDaysArray(rawList: any): ExtraDayRecord[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  const map = new Map<string, ExtraDayRecord>();
  rawList.forEach((item: any) => {
    if (!item || typeof item !== 'object') return;
    const id = String(item.id || '').trim();
    const date = String(item.date || '').trim();
    if (!id || !date) return;
    map.set(id, {
      id,
      studentId: String(item.studentId || '').trim(),
      studentName: String(item.studentName || '').trim(),
      turma: String(item.turma || '').trim(),
      anoLetivo: Number(item.anoLetivo) || 2026,
      monthKey: String(item.monthKey || date.slice(0, 7)),
      date,
      horarioSaida: String(item.horarioSaida || '18:30').trim(),
      valorDiaria: Number(item.valorDiaria) || 0,
      observacao: item.observacao != null ? String(item.observacao) : undefined,
      planoMensalAtual: item.planoMensalAtual != null ? String(item.planoMensalAtual) : undefined,
      statusPagamento: item.statusPagamento === 'EM_DIA' ? 'EM_DIA' : 'PENDENTE',
      formaPagamento: item.formaPagamento != null ? String(item.formaPagamento) : undefined,
      dataPagamento: item.dataPagamento != null ? String(item.dataPagamento) : undefined,
      status: item.status === 'cancelado' ? 'cancelado' : 'ativo',
      createdAt: String(item.createdAt || new Date().toISOString()),
      createdBy: item.createdBy != null ? String(item.createdBy) : undefined,
      updatedAt: item.updatedAt != null ? String(item.updatedAt) : undefined,
      updatedBy: item.updatedBy != null ? String(item.updatedBy) : undefined,
    });
  });
  return Array.from(map.values());
}

function sanitizeDaySwapsArray(rawList: any): DaySwapRecord[] | undefined {
  if (!Array.isArray(rawList)) return undefined;
  const map = new Map<string, DaySwapRecord>();
  rawList.forEach((item: any) => {
    if (!item || typeof item !== 'object') return;
    const id = String(item.id || '').trim();
    const dataOrigem = String(item.dataOrigem || '').trim();
    const dataDestino = String(item.dataDestino || '').trim();
    if (!id || !dataOrigem || !dataDestino) return;
    map.set(id, {
      id,
      studentId: String(item.studentId || '').trim(),
      studentName: String(item.studentName || '').trim(),
      turma: String(item.turma || '').trim(),
      anoLetivo: Number(item.anoLetivo) || 2026,
      dataOrigem,
      dataDestino,
      horarioSaida: String(item.horarioSaida || '18:30').trim(),
      observacao: item.observacao != null ? String(item.observacao) : undefined,
      status: item.status === 'cancelado' ? 'cancelado' : 'ativo',
      createdAt: String(item.createdAt || new Date().toISOString()),
      createdBy: item.createdBy != null ? String(item.createdBy) : undefined,
      updatedAt: item.updatedAt != null ? String(item.updatedAt) : undefined,
      updatedBy: item.updatedBy != null ? String(item.updatedBy) : undefined,
    });
  });
  return Array.from(map.values());
}

function extractExplicitActivitiesArray(student: any): string[] | undefined {
  if (!student || typeof student !== 'object') return undefined;
  const fromActivities = Array.isArray(student.activities)
    ? student.activities.map((a: any) => String(a || '').trim()).filter(Boolean)
    : undefined;
  const fromAtividades = Array.isArray(student.atividades)
    ? student.atividades.map((a: any) => String(a || '').trim()).filter(Boolean)
    : undefined;
  const fromModalidades = Array.isArray(student.modalidades)
    ? student.modalidades.map((a: any) => String(a || '').trim()).filter(Boolean)
    : undefined;

  if (fromActivities && fromActivities.length > 0) return fromActivities;
  if (fromAtividades && fromAtividades.length > 0) return fromAtividades;
  if (fromModalidades && fromModalidades.length > 0) return fromModalidades;
  if (fromActivities) return fromActivities;
  if (fromAtividades) return fromAtividades;
  if (fromModalidades) return fromModalidades;
  return undefined;
}

/**
 * Normaliza e enriquece os dados de um aluno, garantindo a integridade e
 * preservação irrestrita das propriedades customizadas (diasFrequencia, horariosSaida, statusMatricula, etc.),
 * aplicando valores padrão APENAS quando essas propriedades estiverem ausentes.
 */
export function normalizeStudent(
  rawStudent: any,
  existingStudent?: Student
): Student {
  if (!rawStudent && !existingStudent) {
    return {
      id: `st-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      name: '',
      turma: '',
      activities: ['Rotina'],
      diasFrequencia: [...DEFAULT_DIAS_FREQUENCIA],
      horariosSaida: {},
      status: 'ativo',
      statusMatricula: 'ativo',
    };
  }

  const rawInput = rawStudent || {};
  const rawTs = parseUpdatedAtMs(rawInput.updatedAt);
  const existTs = parseUpdatedAtMs(existingStudent?.updatedAt);
  const existingIsStrictlyNewer = Boolean(
    existingStudent && ((existTs > 0 && rawTs > 0 && existTs > rawTs) || (existTs > 0 && rawTs === 0 && !rawInput.updatedAt))
  );

  const s = existingIsStrictlyNewer
    ? { ...rawInput, ...existingStudent }
    : rawInput;
  const fallback = existingIsStrictlyNewer ? rawInput : existingStudent;

  const id = String(s.id || fallback?.id || `st-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`).trim();
  const matricula = s.matricula !== undefined ? (s.matricula ? String(s.matricula).trim() : undefined) : fallback?.matricula;
  const name = String(s.name !== undefined ? s.name : (fallback?.name || '')).trim();
  const turma = String(s.turma !== undefined ? s.turma : (fallback?.turma || '')) as TurmaType;

  // Atividades: Suportar activities, atividades e modalidades, preservando escolhas explícitas do registro mais recente e removendo categorias obsoletas
  const sActs = extractExplicitActivitiesArray(s);
  const fallbackActs = extractExplicitActivitiesArray(fallback);
  const rawActs = sActs !== undefined ? sActs : (fallbackActs || []);
  const uniqueActs = Array.from(
    new Set(
      rawActs
        .map((a: any) => String(a).trim())
        .filter((a: string) => Boolean(a) && !REMOVED_CATEGORY_NAMES.has(a))
    )
  );
  const activities = uniqueActs.includes('Rotina') ? uniqueActs : ['Rotina', ...uniqueActs];

  // Preservação de Dias de Frequência (diasFrequencia / dias_frequencia)
  // REGRA CRÍTICA: Se já existir no registro ou no aluno existente (mesmo que parcial, ex: 2ª/4ª/6ª), PRESERVAR!
  let diasFrequencia: DayOfWeek[];
  if (Array.isArray(s.diasFrequencia) && s.diasFrequencia.length > 0) {
    diasFrequencia = [...s.diasFrequencia];
  } else if (Array.isArray(s.dias_frequencia) && s.dias_frequencia.length > 0) {
    diasFrequencia = [...s.dias_frequencia];
  } else if (existingStudent && Array.isArray(existingStudent.diasFrequencia) && existingStudent.diasFrequencia.length > 0) {
    diasFrequencia = [...existingStudent.diasFrequencia];
  } else {
    diasFrequencia = [...DEFAULT_DIAS_FREQUENCIA];
  }

  // Preservação de Horários de Saída (horariosSaida / horarioSaida)
  let horariosSaida: Partial<Record<DayOfWeek, string>> = {};
  if (existingStudent?.horariosSaida && typeof existingStudent.horariosSaida === 'object') {
    horariosSaida = { ...existingStudent.horariosSaida };
  }
  if (s.horariosSaida && typeof s.horariosSaida === 'object') {
    horariosSaida = { ...horariosSaida, ...s.horariosSaida };
  } else if (typeof s.horarioSaida === 'string' && s.horarioSaida.trim().length > 0) {
    const fixedTime = s.horarioSaida.trim();
    horariosSaida = {
      segunda: fixedTime,
      terca: fixedTime,
      quarta: fixedTime,
      quinta: fixedTime,
      sexta: fixedTime,
    };
  }

  // Preservação de Status / Status de Matrícula (case-insensitive)
  const normRawStatus = typeof s.status === 'string' ? s.status.trim().toLowerCase() : '';
  const normRawStatusMat = typeof s.statusMatricula === 'string' ? s.statusMatricula.trim().toLowerCase() : '';
  const normExistStatus = typeof existingStudent?.status === 'string' ? existingStudent.status.trim().toLowerCase() : '';
  const normExistStatusMat = typeof existingStudent?.statusMatricula === 'string' ? existingStudent.statusMatricula.trim().toLowerCase() : '';

  let status: StudentStatus = 'ativo';
  if (normRawStatus === 'inativo' || normRawStatus === 'cancelado' || normRawStatus === 'trancado') {
    status = (normRawStatus === 'trancado' ? 'inativo' : normRawStatus) as StudentStatus;
  } else if (normRawStatusMat === 'inativo' || normRawStatusMat === 'cancelado' || normRawStatusMat === 'trancado') {
    status = (normRawStatusMat === 'trancado' ? 'inativo' : normRawStatusMat) as StudentStatus;
  } else if (normRawStatus === 'ativo' || normRawStatus === 'regular') {
    status = 'ativo';
  } else if (normExistStatus === 'inativo' || normExistStatus === 'cancelado') {
    status = normExistStatus as StudentStatus;
  } else if (normExistStatusMat === 'inativo' || normExistStatusMat === 'cancelado') {
    status = normExistStatusMat as StudentStatus;
  } else {
    status = 'ativo';
  }

  const statusMatricula: StudentStatus =
    status !== 'ativo'
      ? (normRawStatusMat === 'inativo' || normRawStatusMat === 'cancelado'
          ? (normRawStatusMat as StudentStatus)
          : status)
      : 'ativo';

  // Preservação de Tipo de Contrato e Período (Regular vs. Avulso/Temporário)
  const rawContract = typeof s.tipoContrato === 'string' ? s.tipoContrato.trim().toLowerCase() : '';
  const existContract = typeof existingStudent?.tipoContrato === 'string' ? existingStudent.tipoContrato.trim().toLowerCase() : '';
  const tipoContrato: ContractType =
    rawContract === 'avulso' || rawContract === 'temporario' || rawContract === 'temporário'
      ? 'avulso'
      : rawContract === 'regular'
      ? 'regular'
      : existContract === 'avulso' || existContract === 'temporario' || existContract === 'temporário'
      ? 'avulso'
      : 'regular';

  const rawInicio = s.dataInicioContrato != null && String(s.dataInicioContrato).trim() !== ''
    ? String(s.dataInicioContrato).trim()
    : (existingStudent?.dataInicioContrato && String(existingStudent.dataInicioContrato).trim() !== ''
        ? String(existingStudent.dataInicioContrato).trim()
        : undefined);
  const rawTermino = s.dataTerminoContrato != null && String(s.dataTerminoContrato).trim() !== ''
    ? String(s.dataTerminoContrato).trim()
    : (existingStudent?.dataTerminoContrato && String(existingStudent.dataTerminoContrato).trim() !== ''
        ? String(existingStudent.dataTerminoContrato).trim()
        : undefined);

  const dataInicioContrato = tipoContrato === 'avulso' ? rawInicio : undefined;
  const dataTerminoContrato = tipoContrato === 'avulso' ? rawTermino : undefined;

  let diasContratados: DayOfWeek[] | undefined = undefined;
  if (tipoContrato === 'avulso') {
    if (Array.isArray(s.diasContratados) && s.diasContratados.length > 0) {
      diasContratados = [...s.diasContratados];
    } else if (existingStudent && Array.isArray(existingStudent.diasContratados) && existingStudent.diasContratados.length > 0) {
      diasContratados = [...existingStudent.diasContratados];
    } else if (diasFrequencia.length > 0) {
      diasContratados = [...diasFrequencia];
    }

    // Para alunos avulsos, garante sincronia entre diasContratados e diasFrequencia
    if (diasContratados && diasContratados.length > 0) {
      diasFrequencia = [...diasContratados];
    }
  }

  // Preservação de Modalidades Especiais / Paralelas (ex: ['Reforço'])
  let modalidadesEspeciais: string[] = [];
  if (Array.isArray(s.modalidadesEspeciais)) {
    modalidadesEspeciais = s.modalidadesEspeciais;
  } else if (Array.isArray(s.specialties)) {
    modalidadesEspeciais = s.specialties;
  } else if (Array.isArray(existingStudent?.modalidadesEspeciais)) {
    modalidadesEspeciais = existingStudent.modalidadesEspeciais;
  }
  modalidadesEspeciais = Array.from(
    new Set(modalidadesEspeciais.map((m: any) => String(m).trim()).filter(Boolean))
  );

  // Se o aluno é ativo, inactivationDate e inactivationReason DEVEM ser estritamente limpos como string vazia ''
  // para garantir que a gravação no Firestore com ignoreUndefinedProperties e merge: true realmente sobrescreva os valores antigos.
  const inactivationDate = status === 'ativo' ? '' : (s.inactivationDate || existingStudent?.inactivationDate || '');
  const inactivationReason = status === 'ativo' ? '' : (s.inactivationReason || existingStudent?.inactivationReason || '');
  const notes = s.notes != null ? s.notes : (existingStudent?.notes != null ? existingStudent.notes : undefined);
  const reforcoStartDate = s.reforcoStartDate != null ? s.reforcoStartDate : (existingStudent?.reforcoStartDate || undefined);
  const reforcoEndDate = s.reforcoEndDate != null ? s.reforcoEndDate : (existingStudent?.reforcoEndDate || undefined);

  const anoLetivo = s.anoLetivo != null ? Number(s.anoLetivo) : (existingStudent?.anoLetivo != null ? Number(existingStudent.anoLetivo) : 2026);
  const tipoSaida = s.tipoSaida || existingStudent?.tipoSaida || 'PAIS';
  const nomeCondutor = s.nomeCondutor != null ? s.nomeCondutor : existingStudent?.nomeCondutor;

  const planoContratual = s.planoContratual || existingStudent?.planoContratual;
  const horarioPermanenciaLimite = s.horarioPermanenciaLimite || existingStudent?.horarioPermanenciaLimite;
  const valorPlanoBase = s.valorPlanoBase != null ? s.valorPlanoBase : existingStudent?.valorPlanoBase;
  const descontoBolsa = s.descontoBolsa != null ? s.descontoBolsa : existingStudent?.descontoBolsa;
  const valorMensalidadeFinal = s.valorMensalidadeFinal != null
    ? s.valorMensalidadeFinal
    : (existingStudent?.valorMensalidadeFinal != null
        ? existingStudent.valorMensalidadeFinal
        : (valorPlanoBase != null ? Math.max(0, (valorPlanoBase || 0) - (descontoBolsa || 0)) : undefined));

  const updatedAt =
    normalizeUpdatedAtIso(s.updatedAt) ||
    normalizeUpdatedAtIso(existingStudent?.updatedAt);

  return {
    id,
    matricula,
    name,
    turma,
    activities,
    modalidadesEspeciais,
    specialties: modalidadesEspeciais,
    reforcoStartDate,
    reforcoEndDate,
    tipoContrato,
    dataInicioContrato,
    dataTerminoContrato,
    diasContratados,
    diasFrequencia,
    horariosSaida,
    status,
    statusMatricula,
    inactivationDate,
    inactivationReason,
    anoLetivo,
    tipoSaida,
    nomeCondutor,
    planoContratual,
    horarioPermanenciaLimite,
    valorPlanoBase,
    descontoBolsa,
    valorMensalidadeFinal,
    valorModalidadesExtras: s.valorModalidadesExtras != null ? s.valorModalidadesExtras : existingStudent?.valorModalidadesExtras,
    oficinasExtras: s.oficinasExtras != null ? s.oficinasExtras : existingStudent?.oficinasExtras,
    valorOficinas: s.valorOficinas != null ? s.valorOficinas : existingStudent?.valorOficinas,
    valorExtras: s.valorExtras != null ? s.valorExtras : existingStudent?.valorExtras,
    diasExtrasAvulsos: sanitizeExtraDaysArray(
      Array.isArray(s.diasExtrasAvulsos) ? s.diasExtrasAvulsos : existingStudent?.diasExtrasAvulsos
    ),
    trocasDias: sanitizeDaySwapsArray(
      Array.isArray(s.trocasDias) ? s.trocasDias : existingStudent?.trocasDias
    ),
    notes,
    ...(s.origemImportacao || fallback?.origemImportacao
      ? { origemImportacao: String(s.origemImportacao || fallback?.origemImportacao) }
      : {}),
    ...(s.importBatchId || fallback?.importBatchId
      ? { importBatchId: String(s.importBatchId || fallback?.importBatchId) }
      : {}),
    ...(normalizeUpdatedAtIso(s.importedAt || fallback?.importedAt)
      ? { importedAt: normalizeUpdatedAtIso(s.importedAt || fallback?.importedAt) }
      : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/**
 * Converte um campo de data/hora (ISO string, número epoch ou Firestore Timestamp)
 * para milissegundos Unix. Retorna 0 se ausente ou inválido (nunca NaN).
 */
export function parseUpdatedAtMs(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const ms = new Date(trimmed).getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof obj.seconds === 'number' && Number.isFinite(obj.seconds)) {
      const ns = typeof obj.nanoseconds === 'number' && Number.isFinite(obj.nanoseconds) ? obj.nanoseconds : 0;
      const ms = obj.seconds * 1000 + Math.floor(ns / 1_000_000);
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
  }
  return 0;
}

/**
 * Normaliza qualquer formato de updatedAt (string, número ou Timestamp) para ISO string.
 */
export function normalizeUpdatedAtIso(value: unknown): string | undefined {
  const ms = parseUpdatedAtMs(value);
  if (ms > 0) {
    return new Date(ms).toISOString();
  }
  return undefined;
}

/**
 * Compara dois registros do mesmo aluno (ex: coleção 'alunos' vs 'students')
 * pelo campo updatedAt e retorna o mais recente. Em caso de empate ou ausência,
 * prioriza o registro primário ('alunos').
 */
export function pickMostRecentStudentRecord<T extends Record<string, any>>(
  primary?: T | null,
  secondary?: T | null
): T | null {
  if (!primary && !secondary) return null;
  if (!primary) return secondary || null;
  if (!secondary) return primary;

  const tPrimary = parseUpdatedAtMs(primary.updatedAt);
  const tSecondary = parseUpdatedAtMs(secondary.updatedAt);

  if (tSecondary > tPrimary) {
    return secondary;
  }
  if (tPrimary > tSecondary) {
    return primary;
  }

  // Empate exato (ou ambos sem updatedAt): prioriza status cancelado/inativo e quem possui mais modalidades explícitas
  const isNonActive = (rec: Record<string, any>) => {
    const st = String(rec.status || '').trim().toLowerCase();
    const sm = String(rec.statusMatricula || '').trim().toLowerCase();
    return st === 'cancelado' || st === 'inativo' || st === 'trancado' || sm === 'cancelado' || sm === 'inativo' || sm === 'trancado';
  };
  if (!isNonActive(primary) && isNonActive(secondary)) {
    return secondary;
  }
  if (isNonActive(primary) && !isNonActive(secondary)) {
    return primary;
  }

  const pActsCount = (extractExplicitActivitiesArray(primary) || []).length;
  const sActsCount = (extractExplicitActivitiesArray(secondary) || []).length;
  if (sActsCount > pActsCount) {
    return secondary;
  }
  return primary;
}

/**
 * Fusão inteligente (Deep Merge) de dois registros de alunos,
 * comparando estritamente os timestamps `updatedAt` para que uma cópia antiga
 * nunca sobrescreva modalidades ou alterações de uma cópia mais recente.
 */
export function mergeStudentData(
  existingStudent: Student | undefined,
  incomingStudent: Partial<Student> | Student
): Student {
  if (!existingStudent) {
    return normalizeStudent(incomingStudent);
  }

  const existingMs = parseUpdatedAtMs(existingStudent.updatedAt);
  const incomingMs = parseUpdatedAtMs(incomingStudent.updatedAt);
  const existingIsStrictlyNewer =
    (existingMs > 0 && incomingMs > 0 && existingMs > incomingMs) ||
    (existingMs > 0 && incomingMs === 0);

  const newer: Partial<Student> = existingIsStrictlyNewer ? existingStudent : incomingStudent;
  const older: Partial<Student> = existingIsStrictlyNewer ? incomingStudent : existingStudent;

  // Dias de frequência: prioriza o registro mais recente
  const newerDays = Array.isArray(newer.diasFrequencia) && newer.diasFrequencia.length > 0
    ? newer.diasFrequencia
    : undefined;
  const olderDays = Array.isArray(older.diasFrequencia) && older.diasFrequencia.length > 0
    ? older.diasFrequencia
    : undefined;
  const chosenDays = newerDays || olderDays || [...DEFAULT_DIAS_FREQUENCIA];

  // Merge de horários de saída: valores do registro mais recente prevalecem
  const mergedHorarios: Partial<Record<DayOfWeek, string>> = {
    ...(older.horariosSaida || {}),
    ...(newer.horariosSaida || {}),
  };

  if (typeof (newer as any).horarioSaida === 'string' && (newer as any).horarioSaida.trim().length > 0) {
    const fixedTime = (newer as any).horarioSaida.trim();
    (['segunda', 'terca', 'quarta', 'quinta', 'sexta'] as DayOfWeek[]).forEach((d) => {
      if (!mergedHorarios[d]) mergedHorarios[d] = fixedTime;
    });
  }

  // Atividades/Modalidades: preserva SEMPRE o array explícito do registro com updatedAt mais recente
  const newerActs = extractExplicitActivitiesArray(newer);
  const olderActs = extractExplicitActivitiesArray(older);
  const baseActs =
    newerActs !== undefined && (newerActs.length > 0 || olderActs === undefined)
      ? newerActs
      : (olderActs || []);
  const mergedActivities = Array.from(new Set(['Rotina', ...baseActs]));

  // Status: prevalece o do registro mais recente
  let status: StudentStatus = 'ativo';
  if (newer.status) {
    status = newer.status;
  } else if ((newer as any).statusMatricula) {
    status = (newer as any).statusMatricula;
  } else if (older.status) {
    status = older.status;
  } else if ((older as any).statusMatricula) {
    status = (older as any).statusMatricula;
  }

  const inactivationDate = status === 'ativo'
    ? ''
    : (newer.inactivationDate !== undefined ? newer.inactivationDate : (older.inactivationDate || ''));
  const inactivationReason = status === 'ativo'
    ? ''
    : (newer.inactivationReason !== undefined ? newer.inactivationReason : (older.inactivationReason || ''));

  const rawNewContract = typeof newer.tipoContrato === 'string' ? newer.tipoContrato.trim().toLowerCase() : '';
  const rawOldContract = typeof older.tipoContrato === 'string' ? older.tipoContrato.trim().toLowerCase() : '';
  const tipoContrato: ContractType =
    rawNewContract === 'avulso' || rawNewContract === 'temporario' || rawNewContract === 'temporário'
      ? 'avulso'
      : rawNewContract === 'regular'
      ? 'regular'
      : rawOldContract === 'avulso' || rawOldContract === 'temporario' || rawOldContract === 'temporário'
      ? 'avulso'
      : 'regular';
  const dataInicioContrato =
    tipoContrato === 'avulso'
      ? (newer.dataInicioContrato != null && String(newer.dataInicioContrato).trim() !== ''
          ? String(newer.dataInicioContrato).trim()
          : older.dataInicioContrato)
      : undefined;
  const dataTerminoContrato =
    tipoContrato === 'avulso'
      ? (newer.dataTerminoContrato != null && String(newer.dataTerminoContrato).trim() !== ''
          ? String(newer.dataTerminoContrato).trim()
          : older.dataTerminoContrato)
      : undefined;
  const diasContratados =
    tipoContrato === 'avulso'
      ? (Array.isArray(newer.diasContratados) && newer.diasContratados.length > 0
          ? newer.diasContratados
          : (older.diasContratados || chosenDays))
      : undefined;

  const winningUpdatedAt =
    existingMs >= incomingMs
      ? (normalizeUpdatedAtIso(existingStudent.updatedAt) || normalizeUpdatedAtIso(incomingStudent.updatedAt))
      : (normalizeUpdatedAtIso(incomingStudent.updatedAt) || normalizeUpdatedAtIso(existingStudent.updatedAt));

  return {
    ...older,
    ...newer,
    id: newer.id || older.id || existingStudent.id,
    name: newer.name ?? older.name ?? '',
    turma: (newer.turma ?? older.turma ?? '') as TurmaType,
    activities: mergedActivities,
    modalidadesEspeciais: newer.modalidadesEspeciais ?? older.modalidadesEspeciais,
    specialties: newer.specialties ?? older.specialties ?? newer.modalidadesEspeciais ?? older.modalidadesEspeciais,
    reforcoStartDate: newer.reforcoStartDate != null ? newer.reforcoStartDate : older.reforcoStartDate,
    reforcoEndDate: newer.reforcoEndDate != null ? newer.reforcoEndDate : older.reforcoEndDate,
    tipoContrato,
    dataInicioContrato,
    dataTerminoContrato,
    diasContratados,
    diasFrequencia: (tipoContrato === 'avulso' && diasContratados && diasContratados.length > 0)
      ? diasContratados
      : chosenDays,
    horariosSaida: mergedHorarios,
    status,
    statusMatricula:
      status === 'ativo'
        ? 'ativo'
        : newer.statusMatricula === 'inativo' || newer.statusMatricula === 'cancelado'
        ? newer.statusMatricula
        : older.statusMatricula === 'inativo' || older.statusMatricula === 'cancelado'
        ? older.statusMatricula
        : status,
    inactivationDate,
    inactivationReason,
    anoLetivo: newer.anoLetivo != null ? newer.anoLetivo : older.anoLetivo,
    tipoSaida: newer.tipoSaida ?? older.tipoSaida,
    nomeCondutor: newer.nomeCondutor != null ? newer.nomeCondutor : older.nomeCondutor,
    planoContratual: newer.planoContratual ?? older.planoContratual,
    horarioPermanenciaLimite: newer.horarioPermanenciaLimite ?? older.horarioPermanenciaLimite,
    valorPlanoBase: newer.valorPlanoBase != null ? newer.valorPlanoBase : older.valorPlanoBase,
    descontoBolsa: newer.descontoBolsa != null ? newer.descontoBolsa : older.descontoBolsa,
    valorMensalidadeFinal: newer.valorMensalidadeFinal != null
      ? newer.valorMensalidadeFinal
      : older.valorMensalidadeFinal,
    valorModalidadesExtras: newer.valorModalidadesExtras != null
      ? newer.valorModalidadesExtras
      : older.valorModalidadesExtras,
    oficinasExtras: newer.oficinasExtras != null
      ? newer.oficinasExtras
      : older.oficinasExtras,
    valorOficinas: newer.valorOficinas != null
      ? newer.valorOficinas
      : older.valorOficinas,
    valorExtras: newer.valorExtras != null
      ? newer.valorExtras
      : older.valorExtras,
    diasExtrasAvulsos:
      newer.diasExtrasAvulsos !== undefined
        ? sanitizeExtraDaysArray(newer.diasExtrasAvulsos)
        : sanitizeExtraDaysArray(older.diasExtrasAvulsos),
    trocasDias:
      newer.trocasDias !== undefined
        ? sanitizeDaySwapsArray(newer.trocasDias)
        : sanitizeDaySwapsArray(older.trocasDias),
    notes: newer.notes != null ? newer.notes : older.notes,
    ...(winningUpdatedAt ? { updatedAt: winningUpdatedAt } : {}),
  };
}

/**
 * Rotina de verificação para alunos de contrato avulso/temporário.
 * Identifica alunos temporários ativos cuja Data de Término seja anterior à data atual (Data de Término < Data Atual)
 * e atualiza seu status para 'inativo' com motivo 'Contrato Concluído', sem alterar históricos de chamadas passadas.
 */
export function checkAndInactivateExpiredTemporaryStudents(
  students: Student[],
  referenceDateStr?: string
): { updatedStudents: Student[]; inactivatedStudents: Student[] } {
  const today = referenceDateStr || toISODateString(new Date());
  const inactivated: Student[] = [];

  const updated = (students || []).map((student) => {
    if (!student) return student;
    const isAvulso = String(student.tipoContrato || '').trim().toLowerCase() === 'avulso';
    const currentStatus = String(student.status || student.statusMatricula || 'ativo').trim().toLowerCase();
    const isActive = currentStatus === 'ativo' || currentStatus === 'regular';
    const hasEndDate = Boolean(student.dataTerminoContrato && student.dataTerminoContrato.trim().length > 0);
    const isExpired = hasEndDate && student.dataTerminoContrato!.trim() < today;

    if (isAvulso && isActive && isExpired) {
      const inactivatedStudent: Student = {
        ...student,
        status: 'inativo',
        statusMatricula: 'inativo',
        inactivationDate: student.dataTerminoContrato!.trim(),
        inactivationReason: 'Contrato Concluído',
        updatedAt: new Date().toISOString(),
      };
      inactivated.push(inactivatedStudent);
      return inactivatedStudent;
    }
    return student;
  });

  return { updatedStudents: updated, inactivatedStudents: inactivated };
}

/**
 * Extrai o timestamp de um aluno para ordenação (mais recente primeiro).
 * Avalia campos de data e o timestamp no ID (ex: st-1788527089570-ctsi).
 */
export function extractStudentTimestamp(student: any): number {
  if (!student) return 0;
  const updatedMs = parseUpdatedAtMs(student.updatedAt);
  if (updatedMs > 0) return updatedMs;
  const createdMs = parseUpdatedAtMs(student.createdAt);
  if (createdMs > 0) return createdMs;
  if (student.id && typeof student.id === 'string') {
    const match = student.id.match(/st-(\d{10,14})/);
    if (match && match[1]) {
      const num = Number(match[1]);
      if (!isNaN(num)) return num;
    }
  }
  return 0;
}

/**
 * Chave de deduplicação de cadastro:
 * Agrupa pelo e-mail do responsável ou por nomeCompleto + turma.
 */
export function getStudentDeduplicationKey(student: any): string {
  const ano = student?.anoLetivo ? Number(student.anoLetivo) : 2026;
  const rawName = (student?.name || student?.nomeCompleto || student?.nome || '').toString();
  let normName = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (isJoseRicardoManeghin({ id: student?.id, name: rawName })) {
    normName = 'jose ricardo bijora maneghin';
  }

  let normTurma = (student?.turma || '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

  if (normTurma.includes('mini') && normTurma.includes('maternal')) {
    normTurma = 'mini maternal azul';
  }

  const rawContract = String(student?.tipoContrato || '').trim().toLowerCase();
  const isAvulso =
    rawContract === 'avulso' || rawContract === 'temporario' || rawContract === 'temporário';

  if (normName) {
    if (isAvulso) {
      const inicio = String(student?.dataInicioContrato || '').trim();
      const termino = String(student?.dataTerminoContrato || '').trim();
      if (inicio || termino) {
        return `avulso:${ano}__${normName}__${normTurma}__${inicio}__${termino}`;
      }
      return `avulso_id:${ano}__${normName}__${normTurma}__${String(student?.id || '')}`;
    }
    return `name_turma_ano:${ano}__${normName}__${normTurma}`;
  }

  const emailResp = student?.emailResponsavel || student?.parentEmail || student?.email;
  if (emailResp && typeof emailResp === 'string' && emailResp.trim().includes('@')) {
    return `email:${ano}__${emailResp.trim().toLowerCase()}`;
  }

  return `id:${ano}__${String(student?.id || '')}`;
}

/**
 * Agrupa registros pelo nome normalizado + turma + anoLetivo (ou e-mail se sem nome).
 * Se existirem dois ou mais documentos do mesmo aluno na mesma turma/ano,
 * consolida-os mantendo apenas o mais recente (e resolvendo empates de forma determinística).
 */
export function deduplicateStudentsList(
  students: Student[],
  onDuplicateFound?: (winner: Student, olderDuplicates: Student[]) => void
): Student[] {
  const groups = new Map<string, Student[]>();
  const deletedIds = getDeletedStudentIds();

  (students || []).forEach((student) => {
    if (!student || !student.id || isMockStudent(student) || isSurplus2027Student(student) || deletedIds.has(student.id)) return;
    const key = getStudentDeduplicationKey(student);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key)!.push(student);
  });

  const consolidated: Student[] = [];

  groups.forEach((group) => {
    if (group.length === 1) {
      consolidated.push(group[0]);
      return;
    }

    // Ordenar: mais recente primeiro; em empate exato de timestamp, prioriza status cancelado/inativo e modalidades configuradas
    const sorted = [...group].sort((a, b) => {
      const tA = extractStudentTimestamp(a);
      const tB = extractStudentTimestamp(b);
      if (tB !== tA) return tB - tA;

      const isNonActiveRecord = (rec: Student) => {
        const st = String(rec.status || '').trim().toLowerCase();
        const sm = String(rec.statusMatricula || '').trim().toLowerCase();
        return st === 'cancelado' || st === 'inativo' || st === 'trancado' || sm === 'cancelado' || sm === 'inativo' || sm === 'trancado';
      };
      const aNonActive = isNonActiveRecord(a) ? 1 : 0;
      const bNonActive = isNonActiveRecord(b) ? 1 : 0;
      if (bNonActive !== aNonActive) return bNonActive - aNonActive;

      const aActs = (extractExplicitActivitiesArray(a) || []).length;
      const bActs = (extractExplicitActivitiesArray(b) || []).length;
      if (bActs !== aActs) return bActs - aActs;

      return (a.id || '').localeCompare(b.id || '');
    });

    const mostRecent = sorted[0];
    const olderDuplicates = sorted.slice(1);

    let winner = { ...mostRecent };
    olderDuplicates.forEach((old) => {
      winner = mergeStudentData(old, winner);
    });

    consolidated.push(winner);

    if (onDuplicateFound) {
      onDuplicateFound(winner, olderDuplicates);
    }
  });

  return consolidated;
}

/**
 * Busca de alunos a partir do armazenamento local deduplicado.
 */
export async function fetchStudents(): Promise<Student[]> {
  try {
    const local = loadStudents();
    return deduplicateStudentsList(local);
  } catch (error) {
    console.error('Erro na rotina fetchStudents:', error);
    return [];
  }
}

/**
 * Escutador de alunos local para compatibilidade.
 */
export function subscribeAlunos(
  onData: (students: Student[]) => void,
  onError?: (err: Error) => void
): () => void {
  try {
    const local = loadStudents();
    onData(deduplicateStudentsList(local));
  } catch (error: any) {
    if (onError) onError(error);
  }
  return () => {};
}

export const subscribeStudents = subscribeAlunos;

/**
 * Mescla uma lista de alunos recebida (ex: do Firestore ou importação) com a lista local existente,
 * preservando todas as configurações customizadas já salvas de cada aluno.
 * Se o Firestore trouxer dados, ele é a fonte de verdade para a lista de alunos cadastrados,
 * evitando ressuscitar alunos que já foram excluídos.
 */
export function mergeStudentsList(
  currentStudents: Student[],
  incomingStudents: Student[]
): Student[] {
  const deletedIds = getDeletedStudentIds();
  const currentMap = new Map<string, Student>();
  const dedupKeyMap = new Map<string, Student>();

  (currentStudents || []).forEach((s) => {
    if (s.id && !deletedIds.has(s.id)) {
      currentMap.set(s.id, s);
      dedupKeyMap.set(getStudentDeduplicationKey(s), s);
    }
  });

  const processedIds = new Set<string>();
  const mergedList: Student[] = [];

  (incomingStudents || []).forEach((incoming) => {
    if (!incoming || !incoming.id) return;
    if (isMockStudent(incoming) || isSurplus2027Student(incoming)) return;
    if (deletedIds.has(incoming.id)) return;

    let existing = incoming.id ? currentMap.get(incoming.id) : undefined;
    if (!existing) {
      existing = dedupKeyMap.get(getStudentDeduplicationKey(incoming));
    }

    const merged = mergeStudentData(existing, incoming);
    processedIds.add(merged.id);
    mergedList.push(merged);
  });

  // Se incomingStudents estiver vazio (ex: offline ou snapshot ainda carregando),
  // mantém os alunos locais que não foram deletados.
  // MAS se incomingStudents tem dados do Firestore, ele é a fonte de verdade:
  // NÃO ressuscita alunos excluídos que existiam apenas em cache local!
  if (!incomingStudents || incomingStudents.length === 0) {
    (currentStudents || []).forEach((localStudent) => {
      if (!isMockStudent(localStudent) && !deletedIds.has(localStudent.id) && !processedIds.has(localStudent.id)) {
        mergedList.push(normalizeStudent(localStudent));
      }
    });
  }

  return deduplicateStudentsList(mergedList);
}

export function loadHolidays(): HolidayItem[] {
  try {
    const data = localStorage.getItem(HOLIDAYS_KEY);
    if (data) {
      const parsed: HolidayItem[] = JSON.parse(data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Year-scoped lookup map so 2026 and 2027 entries never cross-pollinate endDate
        const initialMap = new Map<string, HolidayItem>();
        INITIAL_HOLIDAYS.forEach((initH) => {
          initialMap.set(initH.id, initH);
          const initYear = (initH.date || '').slice(0, 4);
          if (initYear) {
            initialMap.set(`${initYear}|${initH.name.toLowerCase().trim()}`, initH);
          }
        });

        let migrated = false;
        const normalized = parsed.map((h) => {
          let updated = { ...h };

          // Normalize any old types ('ferias', 'ponto_facultativo') to 'recesso'
          if ((updated.type as string) === 'ferias' || (updated.type as string) === 'ponto_facultativo') {
            updated.type = 'recesso';
            migrated = true;
          }

          const hYear = (updated.date || '').slice(0, 4);
          if (typeof updated.ano !== 'number' && /^\d{4}$/.test(hYear)) {
            updated.ano = Number(hYear);
            migrated = true;
          }

          // If this is a known initial holiday that originally lacked endDate in previous storage versions, enrich it
          if (!updated.endDate) {
            const initMatch =
              initialMap.get(updated.id) ||
              (hYear ? initialMap.get(`${hYear}|${(updated.name || '').toLowerCase().trim()}`) : undefined);
            if (initMatch && initMatch.endDate) {
              updated.endDate = initMatch.endDate;
              migrated = true;
            }
          }

          return updated;
        });

        const { cleaned, removedIds } = sanitizeMisplacedAndDuplicate2026Holidays(normalized);
        const deduplicated = deduplicateHolidaysList(cleaned);
        if (migrated || removedIds.length > 0 || deduplicated.length !== normalized.length) {
          saveHolidays(deduplicated);
        }
        return deduplicated;
      }
    }
  } catch (e) {
    console.error('Erro ao carregar feriados do LocalStorage:', e);
  }
  const initialClean = deduplicateHolidaysList(INITIAL_HOLIDAYS);
  saveHolidays(initialClean);
  return initialClean;
}

export function saveHolidays(holidays: HolidayItem[]): void {
  try {
    const { cleaned } = sanitizeMisplacedAndDuplicate2026Holidays(holidays);
    const clean = deduplicateHolidaysList(cleaned);
    localStorage.setItem(HOLIDAYS_KEY, JSON.stringify(clean));
  } catch (e) {
    console.error('Erro ao salvar feriados:', e);
  }
}


export function loadSchedules(): ScheduleBlock[] {
  try {
    const data = localStorage.getItem(SCHEDULES_KEY);
    if (data) {
      const parsed: ScheduleBlock[] = JSON.parse(data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return deduplicateScheduleBlocks(parsed);
      }
    }
  } catch (e) {
    console.error('Erro ao carregar grade horária do LocalStorage:', e);
  }
  const defaultBlocks = deduplicateScheduleBlocks(getDefaultScheduleBlocks());
  saveSchedules(defaultBlocks);
  return defaultBlocks;
}

export function saveSchedules(schedules: ScheduleBlock[]): void {
  try {
    localStorage.setItem(SCHEDULES_KEY, JSON.stringify(schedules));
  } catch (e) {
    console.error('Erro ao salvar grade horária:', e);
  }
}

export { REMOVED_CATEGORY_NAMES };

export function loadActivities(): ActivityItem[] {
  try {
    const data = localStorage.getItem(ACTIVITIES_KEY);
    if (data) {
      const parsed: ActivityItem[] = JSON.parse(data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Remove quaisquer categorias excluídas do sistema
        const filteredParsed = parsed.filter(
          (act) => !REMOVED_CATEGORY_NAMES.has(act.id) && !REMOVED_CATEGORY_NAMES.has(act.name)
        );

        const officialMap = new Map<string, ActivityItem>();
        ACTIVITIES_LIST.forEach((a) => {
          officialMap.set(a.id, a);
          officialMap.set(a.name, a);
        });
        
        // Enrich activities
        const enriched: ActivityItem[] = filteredParsed.map((act): ActivityItem => {
          const official = officialMap.get(act.id) || officialMap.get(act.name);
          return {
            ...act,
            requiresRollCall: official ? (official.requiresRollCall ?? false) : (act.requiresRollCall ?? false),
            icon: act.icon || (official ? official.icon : 'Clock'),
          };
        });

        // Ensure all default official activities are present (excluding obsolete)
        ACTIVITIES_LIST.forEach((officialAct) => {
          if (
            !REMOVED_CATEGORY_NAMES.has(officialAct.id) &&
            !REMOVED_CATEGORY_NAMES.has(officialAct.name) &&
            !enriched.some((a) => a.id === officialAct.id || a.name === officialAct.name)
          ) {
            enriched.push({ ...officialAct });
          }
        });

        const sorted = enriched.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'pt-BR', { sensitivity: 'base' }));
        saveActivities(sorted);
        return sorted;
      }
    }
  } catch (e) {
    console.error('Erro ao carregar atividades do LocalStorage:', e);
  }
  const defaultSorted = [...ACTIVITIES_LIST].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'pt-BR', { sensitivity: 'base' }));
  saveActivities(defaultSorted);
  return defaultSorted;
}

export function saveActivities(activities: ActivityItem[]): void {
  try {
    const cleanList = activities.filter(
      (act) => !REMOVED_CATEGORY_NAMES.has(act.id) && !REMOVED_CATEGORY_NAMES.has(act.name)
    );
    const sorted = [...cleanList].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'pt-BR', { sensitivity: 'base' }));
    localStorage.setItem(ACTIVITIES_KEY, JSON.stringify(sorted));
  } catch (e) {
    console.error('Erro ao salvar atividades:', e);
  }
}

export function loadTurmas(): string[] {
  try {
    const data = localStorage.getItem(TURMAS_KEY);
    if (data) {
      const parsed = JSON.parse(data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Garantir que a turma Mini Maternal Azul sempre esteja presente para o ano letivo de 2026
        const set = new Set<string>(parsed.map((t) => String(t || '').trim()).filter(Boolean));
        if (!set.has('Mini Maternal Azul') && !set.has('Mini Maternal')) {
          set.add('Mini Maternal Azul');
        }
        const cleanList = sortTurmasPedagogical(Array.from(set));
        saveTurmas(cleanList);
        return cleanList;
      }
    }
  } catch (e) {
    console.error('Erro ao carregar turmas do LocalStorage:', e);
  }
  const defaultList = sortTurmasPedagogical(TURMAS_LIST);
  saveTurmas(defaultList);
  return defaultList;
}

export function saveTurmas(turmas: string[]): void {
  try {
    const cleanList = sortTurmasPedagogical(turmas || []);
    localStorage.setItem(TURMAS_KEY, JSON.stringify(cleanList));
  } catch (e) {
    console.error('Erro ao salvar turmas:', e);
  }
}

export function isMockStudent(student: { id: string; name?: string }): boolean {
  if (!student || !student.id) return false;
  // Fictional model student IDs: st-1 through st-32 (pattern: st- followed by 1 or 2 digits)
  return /^st-\d{1,2}$/.test(student.id);
}

export function loadStudents(): Student[] {
  try {
    const data = localStorage.getItem(STUDENTS_KEY);
    if (data) {
      const parsed: any[] = JSON.parse(data);
      if (Array.isArray(parsed)) {
        let migrated = false;
        const newTurmas: TurmaType[] = ['Mini Maternal Azul', 'Maternal Azul', 'Infantil 1 Azul'];

        // Filter out any mock/fictional model students, surplus/stray 2027 entries, and deleted students
        const deletedIds = getDeletedStudentIds();
        const nonMock = parsed.filter(
          (s) => !isMockStudent(s) && !isSurplus2027Student(s) && !deletedIds.has(s.id)
        );
        if (nonMock.length !== parsed.length) migrated = true;

        const normalized = nonMock.map((s, idx) => {
          let studentToUpdate = { ...s };
          if ((studentToUpdate.turma as string) === 'Mini Maternal / Maternal / Infantil 1 Azul') {
            migrated = true;
            studentToUpdate.turma = newTurmas[idx % 3];
          }
          return normalizeStudent(studentToUpdate);
        });

        if (migrated) {
          saveStudents(normalized);
        }
        return deduplicateStudentsList(normalized);
      }
    }
  } catch (e) {
    console.error('Erro ao carregar alunos do LocalStorage:', e);
  }
  const defaultInitial = INITIAL_STUDENTS.map((s) => normalizeStudent(s));
  saveStudents(defaultInitial);
  return defaultInitial;
}

export function saveStudents(students: Student[]): void {
  try {
    const deletedIds = getDeletedStudentIds();
    const nonMock = (students || []).filter(
      (s) => !isMockStudent(s) && !isSurplus2027Student(s) && !deletedIds.has(s.id)
    );
    const deduped = deduplicateStudentsList(nonMock);
    const normalized = deduped.map((s) => normalizeStudent(s));
    localStorage.setItem(STUDENTS_KEY, JSON.stringify(normalized));
  } catch (e) {
    console.error('Erro ao salvar alunos:', e);
  }
}

export function loadAttendanceRecords(): AttendanceRecord[] {
  try {
    const data = localStorage.getItem(RECORDS_KEY);
    if (data) {
      let parsed: AttendanceRecord[] = JSON.parse(data);
      if (Array.isArray(parsed)) {
        parsed = parsed
          .filter((r) => r && typeof r === 'object')
          .map((r) => {
            const status = normalizeAttendanceStatus((r as any).status);
            return { ...r, status };
          });
      }
      // Check if records are the initial 82 seed records (generated automatically)
      const isInitialSeed = parsed.some((r) => r.id.startsWith('st-1_') || r.id.startsWith('st-2_') || r.id.startsWith('st-3_'));
      if (isInitialSeed) {
        saveAttendanceRecords([]);
        return [];
      }
      // Zerar chamadas e marcações de 15/09/2026 (hoje)
      const filtered = parsed.filter((r) => r.date !== '2026-09-15');
      if (filtered.length !== parsed.length) {
        saveAttendanceRecords(filtered);
      }
      return filtered;
    }
  } catch (e) {
    console.error('Erro ao carregar registros do LocalStorage:', e);
  }
  
  saveAttendanceRecords([]);
  return [];
}

/**
 * Helper resiliente para escrita em LocalStorage com proteção contra QuotaExceededError.
 * Se o espaço do navegador for atingido, executa estratégia de descarte/poda de cache antigo
 * sem travar a aplicação nem emitir console.error fatal.
 */
function safeLocalStorageSet<T>(key: string, data: T, trimFn?: (item: T) => T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err: any) {
    const isQuota =
      err &&
      (err.name === 'QuotaExceededError' ||
        err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        err.code === 22 ||
        err.code === 1014 ||
        err.number === -2147024882);

    if (isQuota) {
      console.warn(`[LocalStorage] Cota de armazenamento excedida para chave '${key}'. Aplicando poda de cache local...`);
      try {
        if (trimFn) {
          const trimmed = trimFn(data);
          localStorage.setItem(key, JSON.stringify(trimmed));
          return;
        }
      } catch (retryErr) {
        console.warn(`[LocalStorage] Falha ao persistir versão reduzida para '${key}':`, retryErr);
      }
    } else {
      console.warn(`[LocalStorage] Aviso ao salvar '${key}':`, err);
    }
  }
}

export function saveAttendanceRecords(records: AttendanceRecord[]): void {
  safeLocalStorageSet(RECORDS_KEY, records, (recs) => (Array.isArray(recs) ? recs.slice(-250) : []));
  try {
    syncMealSnapshotsFromRecords(records);
  } catch (syncErr) {
    console.warn('Aviso ao sincronizar snapshots de refeições:', syncErr);
  }
}

export function loadPontoRecords(): PontoRecord[] {
  try {
    const data = localStorage.getItem(PONTO_RECORDS_KEY);
    if (data) {
      const parsed: PontoRecord[] = JSON.parse(data);
      if (Array.isArray(parsed)) {
        const { repairedRecords, repairedCount } = repairOverlappedPontoRecords(parsed);
        if (repairedCount > 0) {
          savePontoRecords(repairedRecords);
        }
        return repairedRecords;
      }
    }
  } catch (e) {
    console.warn('Aviso ao carregar registros de ponto do LocalStorage:', e);
  }
  return [];
}

export function savePontoRecords(records: PontoRecord[]): void {
  const bounded = Array.isArray(records) && records.length > 100 ? records.slice(-100) : records;
  safeLocalStorageSet(PONTO_RECORDS_KEY, bounded, (recs) => {
    // Mantém no cache local os últimos 50 registros mais recentes em caso de pressão de cota
    return Array.isArray(recs) ? recs.slice(-50) : [];
  });
}

export function loadPontoClosings(): PontoMonthClosing[] {
  try {
    const data = localStorage.getItem(PONTO_CLOSINGS_KEY);
    if (data) {
      const parsed: PontoMonthClosing[] = JSON.parse(data);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Aviso ao carregar fechamentos de ponto do LocalStorage:', e);
  }
  return [];
}

export function savePontoClosings(closings: PontoMonthClosing[]): void {
  safeLocalStorageSet(PONTO_CLOSINGS_KEY, closings, (cls) => (Array.isArray(cls) ? cls.slice(-24) : []));
}

export function loadSemanarioPlans(): SemanarioPlan[] {
  try {
    const data = localStorage.getItem(SEMANARIO_KEY);
    if (data !== null) {
      const parsed: SemanarioPlan[] = JSON.parse(data);
      if (Array.isArray(parsed)) {
        return parsed.length > 0 ? deduplicateSemanarioPlans(parsed) : [];
      }
    }
  } catch (e) {
    console.warn('Aviso ao carregar planos do Semanário do LocalStorage:', e);
  }
  const defaultPlans = deduplicateSemanarioPlans(getInitialSamplePlans());
  saveSemanarioPlans(defaultPlans);
  return defaultPlans;
}

export function saveSemanarioPlans(plans: SemanarioPlan[]): void {
  const clean = Array.isArray(plans) ? deduplicateSemanarioPlans(plans) : [];
  try {
    localStorage.setItem(SEMANARIO_KEY, JSON.stringify(clean));
  } catch (err) {
    console.warn('[LocalStorage] Cota excedida ao salvar Semanário; removendo fotos pesadas para preservar textos...', err);
    const withoutPhotos = clean.map((p) =>
      p && Array.isArray(p.photos) && p.photos.length > 0 ? { ...p, photos: [] } : p
    );
    try {
      localStorage.setItem(SEMANARIO_KEY, JSON.stringify(withoutPhotos));
    } catch (retryErr) {
      // Segunda linha de defesa: mantém os 450 registros mais recentes (incluindo semana atual/futuras e itens da outbox)
      console.warn('[LocalStorage] Aplicando poda de semanas antigas no cache do Semanário para preservar lançamentos recentes:', retryErr);
      try {
        const outboxIds = new Set(getSemanarioOutbox().map((o) => o.planId));
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - 21);
        const cutoffStr = toISODateString(cutoff);
        const prioritized = withoutPhotos.filter(
          (p) => outboxIds.has(p.id) || (p.date && p.date >= cutoffStr)
        );
        const finalSubset =
          prioritized.length > 0
            ? prioritized.slice(-450)
            : withoutPhotos.slice(-300);
        localStorage.setItem(SEMANARIO_KEY, JSON.stringify(finalSubset));
      } catch (finalErr) {
        console.warn('[LocalStorage] Não foi possível persistir cache do Semanário:', finalErr);
      }
    }
  }
}

export function resetAllData(): void {
  localStorage.removeItem(STUDENTS_KEY);
  localStorage.removeItem(RECORDS_KEY);
  localStorage.removeItem(TURMAS_KEY);
  localStorage.removeItem(PONTO_RECORDS_KEY);
  localStorage.removeItem(PONTO_CLOSINGS_KEY);
  localStorage.removeItem(SEMANARIO_KEY);
}

function generateInitialSeedRecords(): AttendanceRecord[] {
  return [];
}

/**
 * Operações de Usuários com Persistência Robusta no Firestore e Invalidação de Cache:
 * Garante gravação prioritária em 'usuarios' (com updateDoc / setDoc),
 * mapeamento correto de ID (Auth UID, e-mail ou canonical) e sincronia sem simulação em tela.
 */
export {
  saveUserToFirestore,
  fetchAllUsersDirectFromServer,
  deleteUserFromFirestore,
  resolveUserFirestoreDocId,
} from '../firebase';

export {
  syncStudentActivitiesFromSchedule,
  mapRawLabelToOfficialModalities,
  areActivityListsEqual,
} from './scheduleUtils';
