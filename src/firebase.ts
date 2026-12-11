import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  doc,
  getDoc,
  getDocFromServer,
  collection,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  or,
  limit,
  enableNetwork,
  disableNetwork,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { Student, AttendanceRecord, AttendanceStatus, UserProfile, UserRole, ActivityItem, ScheduleBlock, HolidayItem, PontoRecord, PontoMonthClosing, MealReportConfig, MealReportGlobalSettings, TurmaAtribuicao, TabType, ALL_APP_TAB_IDS, DepartureAlertSettings, PontoNetworkSettings, RelatorioConsolidadoDia, UserNotification, NormaReminderRecord, CustomExpenseCategory, SemanarioPlan } from './types';
import { MonthlyMenu, CookingRecipe } from './types/cardapio';
import { ManualNorma, NormaAceite } from './types/manualNormas';
import { NORMAS_DATA } from './data/normasData';
import { formatMinutesToHoursAndMinutes, parseHoursAndMinutesStringToMinutes, repairOverlappedPontoRecords, parseContractSchedule } from './utils/pontoUtils';
import {
  normalizeStudent,
  addToAttendanceOutbox,
  removeFromAttendanceOutbox,
  getAttendanceOutbox,
  addToSemanarioOutbox,
  removeFromSemanarioOutbox,
  getSemanarioOutbox,
  isMockStudent,
  getDeletedStudentIds,
  markStudentAsDeleted,
  unmarkStudentAsDeleted,
  removeStudentFromLocalStorage,
  deduplicateStudentsList,
  saveStudents,
  loadStudents,
  saveTurmas,
  loadTurmas,
  saveAttendanceRecords,
  loadAttendanceRecords,
  pickMostRecentStudentRecord,
  isJoseRicardoManeghin,
  getStudentDeduplicationKey,
  PROTECTED_MINI_MATERNAL_2026_IDS,
  parseUpdatedAtMs,
  normalizeUpdatedAtIso,
  extractStudentTimestamp,
} from './utils/storageUtils';
import {
  isMeaningfulPlanText,
  getPlanDevelopmentText,
  getPlanTitleText,
  getPlanObjectivesText,
} from './utils/scheduleDeduplication';
import {
  normalizeAndDeduplicateUsers,
  ADMIN_EMAIL,
  MASTER_ADMIN_ACTIVITIES,
  MASTER_ADMIN_TURMAS,
  getLocalUsersList,
  saveLocalUsersList,
  PRESET_USERS,
  markUserAsDeleted,
  getDeletedUserIds,
  isPurgedUser,
} from './utils/authUtils';
import { INITIAL_STUDENTS, TURMAS_LIST, OFFICIAL_ROLL_CALL_MODALITIES, REMOVED_CATEGORY_NAMES } from './data/initialData';
import { generateTurmaAtribuicaoId, getDefaultHorarioTurnoForTurma } from './utils/atribuicoesStorage';
import { normalizeAttendanceStatus, getDailyConsolidatedMetrics } from './utils/frequenciaUtils';
import { toISODateString, getISOWeekNumber, getEffectiveSchoolDays, normalizeDayOfWeek, getDayOfWeekFromDate } from './utils/dateUtils';
import { saveMealConfig } from './utils/mealFinanceUtils';
import { sortTurmasPedagogical } from './utils/turmaUtils';

export { doc, getDoc, updateDoc, deleteDoc };

const app = initializeApp(firebaseConfig);
// Configuração recomendada: experimentalAutoDetectLongPolling utiliza streaming WebChannel HTTP/2
// e faz fallback dinâmico para long-polling caso detecte proxy ou bloqueio de rede.
export const db = initializeFirestore(
  app,
  {
    localCache: memoryLocalCache(),
    experimentalAutoDetectLongPolling: true,
    ignoreUndefinedProperties: true,
  },
  firebaseConfig.firestoreDatabaseId
);

export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  };
}

export let isFirestoreQuotaExceeded = false;
let lastQuotaCheckTime = 0;

export const DEFAULT_ROLE_LABELS: Record<string, string> = {
  coordenador: 'Coordenador (Administrador)',
  professor: 'Monitor / Professor',
  auxiliar: 'Auxiliar',
  nutricionista: 'Nutricionista',
};

export const DEFAULT_ROLE_COLORS: Record<string, string> = {
  coordenador: 'bg-amber-500',
  professor: 'bg-indigo-600',
  auxiliar: 'bg-emerald-600',
  nutricionista: 'bg-teal-600',
};

type QuotaStateListener = (exceeded: boolean) => void;
const quotaStateListeners = new Set<QuotaStateListener>();

export function subscribeQuotaState(listener: QuotaStateListener): () => void {
  quotaStateListeners.add(listener);
  listener(isFirestoreQuotaExceeded);
  return () => {
    quotaStateListeners.delete(listener);
  };
}

export function getIsFirestoreQuotaExceeded(): boolean {
  return isFirestoreQuotaExceeded;
}

export function setFirestoreQuotaExceeded() {
  if (isFirestoreQuotaExceeded) return;
  isFirestoreQuotaExceeded = true;
  lastQuotaCheckTime = Date.now();
  try {
    disableNetwork(db).catch(() => {});
  } catch {}
  quotaStateListeners.forEach((l) => {
    try {
      l(true);
    } catch {}
  });
}

export function clearFirestoreQuotaExceeded() {
  if (!isFirestoreQuotaExceeded) return;
  isFirestoreQuotaExceeded = false;
  lastQuotaCheckTime = 0;
  try {
    enableNetwork(db).catch(() => {});
  } catch {}
  quotaStateListeners.forEach((l) => {
    try {
      l(false);
    } catch {}
  });
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errCode = (error as { code?: string })?.code;
  const isQuota =
    errCode === 'resource-exhausted' ||
    errMsg.toLowerCase().includes('resource-exhausted') ||
    errMsg.toLowerCase().includes('quota exceeded') ||
    errMsg.toLowerCase().includes('quota');

  if (isQuota) {
    setFirestoreQuotaExceeded();
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`[Firestore Quota] Cota diária atingida em ${path || 'operação'}. Operando em modo de contingência local.`);
    }
    return;
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path,
  };
  if (process.env.NODE_ENV !== 'production') {
    console.info('Firestore notice:', errInfo.error);
  }
}

let lastSuccessfulPingTime = 0;

export async function testFirestoreConnection(force = false): Promise<boolean> {
  // Se a cota já foi confirmada como excedida, evitar spammar o servidor apenas em verificações automáticas de rotina
  // Aplica cooldown de 15 minutos (900.000ms) para verificações em segundo plano
  if (!force && isFirestoreQuotaExceeded && Date.now() - lastQuotaCheckTime < 900000) {
    return false;
  }

  // Se já foi testado com sucesso nos últimos 45 segundos e não é uma ação forçada pelo usuário, poupar leituras
  if (!force && lastSuccessfulPingTime > 0 && Date.now() - lastSuccessfulPingTime < 45000) {
    return true;
  }

  try {
    const pingPromise = getDocFromServer(doc(db, 'test', 'connection'))
      .then(() => {
        clearFirestoreQuotaExceeded();
        lastSuccessfulPingTime = Date.now();
        return true;
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        const code = (err as { code?: string })?.code;
        if (code === 'resource-exhausted' || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource-exhausted')) {
          setFirestoreQuotaExceeded();
          console.warn('Cota diária de leitura do Firestore excedida (Free daily read units per project). Operando em modo local offline.');
        } else if (msg.includes('the client is offline') || msg.includes('unavailable')) {
          console.info('Firestore is operating in offline mode.');
        }
        return false;
      });

    const timeoutPromise = new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), 10000);
    });

    const success = await Promise.race([pingPromise, timeoutPromise]);
    if (success) {
      clearFirestoreQuotaExceeded();
      lastSuccessfulPingTime = Date.now();
    }
    return success;
  } catch {
    return false;
  }
}

// Firestore Realtime Subscription & Operations

/**
 * Ouvinte em Tempo Real (onSnapshot) da Coleção de Alunos:
 * Substitui chamadas estáticas por escutador contínuo em tempo real onSnapshot(collection(db, "alunos"), ...).
 * Sincroniza em tempo real tanto a coleção 'alunos' quanto a coleção 'students' no Firestore,
 * aplicando deduplicação e normalização imediatas.
 * 
 * - Reflexo Imediato de Exclusões: Quando um aluno for excluído ou inativado no painel do administrador,
 *   o ouvinte remove/atualiza automaticamente o registro na tela de todos os outros aparelhos conectados sem exigir ação manual.
 * - Gestão do Evento (Unsubscribe): Retorna uma função unsubscribe() para limpar o escutador na desmontagem (useEffect).
 */
const reconciledStudentDriftKeys = new Set<string>();
const purgedZombieDocPaths = new Set<string>();
const cloudDeletedStudentIds = new Set<string>();

interface RecentSavedStudentGuard {
  student: Student;
  savedAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
}
const recentSavedStudentsById = new Map<string, RecentSavedStudentGuard>();
const recentSavedStudentsByDedupKey = new Map<string, RecentSavedStudentGuard>();
const RECENT_SAVE_GUARD_WINDOW_MS = 20_000;

export function registerRecentLocalStudentEdit(student: Student): void {
  if (!student || !student.id) return;
  const normalized = normalizeStudent(student);
  const nowMs = Date.now();
  const updatedAtMs = parseUpdatedAtMs(normalized.updatedAt) || nowMs;
  const guard: RecentSavedStudentGuard = {
    student: normalized,
    savedAtMs: nowMs,
    updatedAtMs,
    expiresAtMs: nowMs + RECENT_SAVE_GUARD_WINDOW_MS,
  };
  recentSavedStudentsById.set(normalized.id, guard);
  const dedupKey = getStudentDeduplicationKey(normalized);
  if (dedupKey) {
    recentSavedStudentsByDedupKey.set(dedupKey, guard);
  }
}

function getActiveRecentGuardForStudent(student: Partial<Student>): RecentSavedStudentGuard | undefined {
  const nowMs = Date.now();
  const byId = student.id ? recentSavedStudentsById.get(student.id) : undefined;
  if (byId) {
    if (nowMs <= byId.expiresAtMs) return byId;
    recentSavedStudentsById.delete(student.id!);
  }
  const dedupKey = getStudentDeduplicationKey(student);
  const byKey = dedupKey ? recentSavedStudentsByDedupKey.get(dedupKey) : undefined;
  if (byKey) {
    if (nowMs <= byKey.expiresAtMs) return byKey;
    recentSavedStudentsByDedupKey.delete(dedupKey);
  }
  return undefined;
}

function normalizeTextForMatch(val: unknown): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTurmaForMatch(val: unknown): string {
  const norm = normalizeTextForMatch(val);
  if (norm.includes('mini') && norm.includes('maternal')) {
    return 'mini maternal azul';
  }
  return norm;
}

function extractRawActivitiesList(docData: any): string[] {
  if (!docData || typeof docData !== 'object') return [];
  if (Array.isArray(docData.activities) && docData.activities.length > 0) return docData.activities;
  if (Array.isArray(docData.atividades) && docData.atividades.length > 0) return docData.atividades;
  if (Array.isArray(docData.modalidades) && docData.modalidades.length > 0) return docData.modalidades;
  if (Array.isArray(docData.activities)) return docData.activities;
  return [];
}

async function addCloudDeletedStudentIds(ids: string[]): Promise<void> {
  if (isFirestoreQuotaExceeded) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const safeIds = Array.from(
    new Set(
      (ids || [])
        .map((id) => String(id || '').trim())
        .filter((id) => Boolean(id) && !PROTECTED_MINI_MATERNAL_2026_IDS.has(id))
    )
  );
  if (safeIds.length === 0) return;
  safeIds.forEach((id) => cloudDeletedStudentIds.add(id));
  try {
    await setDoc(
      doc(db, 'settings', 'deleted_student_ids'),
      {
        ids: arrayUnion(...safeIds),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('Aviso ao sincronizar lista de exclusões na nuvem:', err);
  }
}

export async function unmarkCloudDeletedStudentIds(ids: string[]): Promise<void> {
  const safeIds = Array.from(
    new Set(
      (ids || [])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (safeIds.length === 0) return;

  let removedFromCloudCache = false;
  safeIds.forEach((id) => {
    unmarkStudentAsDeleted(id);
    if (cloudDeletedStudentIds.has(id)) {
      cloudDeletedStudentIds.delete(id);
      removedFromCloudCache = true;
    }
  });

  if (isFirestoreQuotaExceeded) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!removedFromCloudCache) {
    // Ainda garante remoção no documento compartilhado caso o ID esteja salvo no Firestore de outro dispositivo
    try {
      const snap = await getDoc(doc(db, 'settings', 'deleted_student_ids'));
      const existingIds: unknown[] = snap.exists() && Array.isArray(snap.data()?.ids) ? snap.data()!.ids : [];
      const existingSet = new Set(existingIds.map((x) => String(x || '').trim()));
      const presentToRemove = safeIds.filter((id) => existingSet.has(id));
      if (presentToRemove.length === 0) return;
      for (let i = 0; i < presentToRemove.length; i += 100) {
        const chunk = presentToRemove.slice(i, i + 100);
        await setDoc(
          doc(db, 'settings', 'deleted_student_ids'),
          {
            ids: arrayRemove(...chunk),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Aviso ao limpar IDs reativados da lista de exclusões na nuvem:', err);
    }
    return;
  }

  try {
    for (let i = 0; i < safeIds.length; i += 100) {
      const chunk = safeIds.slice(i, i + 100);
      await setDoc(
        doc(db, 'settings', 'deleted_student_ids'),
        {
          ids: arrayRemove(...chunk),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }
  } catch (err) {
    console.warn('Aviso ao remover IDs reativados da lista de exclusões na nuvem:', err);
  }
}

function purgeZombieDeletedDocsInFirestore(
  alunosDocs: Map<string, any>,
  studentsDocs: Map<string, any>,
  deletedIds: Set<string>
) {
  if (isFirestoreQuotaExceeded) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const refsToPurge: Array<{ col: 'alunos' | 'students'; id: string }> = [];

  deletedIds.forEach((id) => {
    if (!id || PROTECTED_MINI_MATERNAL_2026_IDS.has(id)) return;
    if (alunosDocs.has(id)) {
      const path = `alunos/${id}`;
      if (!purgedZombieDocPaths.has(path)) {
        purgedZombieDocPaths.add(path);
        refsToPurge.push({ col: 'alunos', id });
      }
    }
    if (studentsDocs.has(id)) {
      const path = `students/${id}`;
      if (!purgedZombieDocPaths.has(path)) {
        purgedZombieDocPaths.add(path);
        refsToPurge.push({ col: 'students', id });
      }
    }
  });

  if (refsToPurge.length === 0) return;
  try {
    const batch = writeBatch(db);
    refsToPurge.slice(0, 100).forEach(({ col, id }) => {
      batch.delete(doc(db, col, id));
    });
    batch.commit().catch((err) => {
      handleFirestoreError(err, OperationType.DELETE, 'alunos/purge-zombies');
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'alunos/purge-zombies');
  }
}

function studentSyncStateDiffers(docA: any, docB: any): boolean {
  if (!docA || !docB) return false;
  const stA = String(docA.status || docA.statusMatricula || 'ativo').trim().toLowerCase();
  const stB = String(docB.status || docB.statusMatricula || 'ativo').trim().toLowerCase();
  if (stA !== stB) return true;
  const smA = String(docA.statusMatricula || docA.status || 'ativo').trim().toLowerCase();
  const smB = String(docB.statusMatricula || docB.status || 'ativo').trim().toLowerCase();
  if (smA !== smB) return true;
  const tcA = String(docA.tipoContrato || 'regular').trim().toLowerCase();
  const tcB = String(docB.tipoContrato || 'regular').trim().toLowerCase();
  if (tcA !== tcB) return true;
  if (String(docA.dataInicioContrato || '') !== String(docB.dataInicioContrato || '')) return true;
  if (String(docA.dataTerminoContrato || '') !== String(docB.dataTerminoContrato || '')) return true;
  const actsA = extractRawActivitiesList(docA).slice().sort().join('|');
  const actsB = extractRawActivitiesList(docB).slice().sort().join('|');
  if (actsA !== actsB) return true;
  if (String(docA.turma || '').trim() !== String(docB.turma || '').trim()) return true;
  if (String(docA.inactivationDate || '') !== String(docB.inactivationDate || '')) return true;
  const exA = JSON.stringify(Array.isArray(docA.diasExtrasAvulsos) ? docA.diasExtrasAvulsos : []);
  const exB = JSON.stringify(Array.isArray(docB.diasExtrasAvulsos) ? docB.diasExtrasAvulsos : []);
  if (exA !== exB) return true;
  const swA = JSON.stringify(Array.isArray(docA.trocasDias) ? docA.trocasDias : []);
  const swB = JSON.stringify(Array.isArray(docB.trocasDias) ? docB.trocasDias : []);
  if (swA !== swB) return true;
  return false;
}

function scheduleDuplicateReconciliationInFirestore(
  alunosDocs: Map<string, any>,
  studentsDocs: Map<string, any>,
  winner: Student,
  targetIds: string[]
) {
  if (isFirestoreQuotaExceeded) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (!winner || targetIds.length === 0) return;

  const recentGuard = getActiveRecentGuardForStudent(winner);
  const guardedWinner =
    recentGuard && recentGuard.updatedAtMs >= (parseUpdatedAtMs(winner.updatedAt) || 0)
      ? recentGuard.student
      : winner;

  const winnerActs = Array.isArray(guardedWinner.activities) && guardedWinner.activities.length > 0 ? guardedWinner.activities : ['Rotina'];
  const winnerStatus = guardedWinner.status || 'ativo';
  const winnerMat = guardedWinner.statusMatricula || winnerStatus;
  const winnerContrato = guardedWinner.tipoContrato || 'regular';
  const winnerInicio = winnerContrato === 'avulso' ? (guardedWinner.dataInicioContrato || '') : '';
  const winnerTermino = winnerContrato === 'avulso' ? (guardedWinner.dataTerminoContrato || '') : '';
  const winnerTsMs = parseUpdatedAtMs(guardedWinner.updatedAt) || extractStudentTimestamp(guardedWinner);
  const winnerUpdatedAt = winnerTsMs > 0 ? new Date(winnerTsMs).toISOString() : new Date().toISOString();
  const sigBase = `${winnerStatus}:${winnerMat}:${winnerContrato}:${winnerInicio}:${winnerTermino}:${winnerActs.slice().sort().join(',')}:${guardedWinner.turma || ''}:${guardedWinner.inactivationDate || ''}`;

  const writes: Array<{ col: 'alunos' | 'students'; id: string }> = [];
  for (const tid of targetIds) {
    const aDoc = alunosDocs.get(tid);
    const sDoc = studentsDocs.get(tid);
    const aDocMs = aDoc ? (parseUpdatedAtMs(aDoc.updatedAt) || extractStudentTimestamp(aDoc)) : 0;
    const sDocMs = sDoc ? (parseUpdatedAtMs(sDoc.updatedAt) || extractStudentTimestamp(sDoc)) : 0;

    if (aDoc && studentSyncStateDiffers(aDoc, guardedWinner) && !(aDocMs > 0 && winnerTsMs > 0 && aDocMs > winnerTsMs)) {
      const key = `alunos/${tid}:${sigBase}`;
      if (!reconciledStudentDriftKeys.has(key)) {
        reconciledStudentDriftKeys.add(key);
        writes.push({ col: 'alunos', id: tid });
      }
    }
    if (sDoc && studentSyncStateDiffers(sDoc, guardedWinner) && !(sDocMs > 0 && winnerTsMs > 0 && sDocMs > winnerTsMs)) {
      const key = `students/${tid}:${sigBase}`;
      if (!reconciledStudentDriftKeys.has(key)) {
        reconciledStudentDriftKeys.add(key);
        writes.push({ col: 'students', id: tid });
      }
    }
  }

  if (writes.length === 0) return;

  const syncPatch: Record<string, any> = {
    turma: guardedWinner.turma,
    activities: winnerActs,
    atividades: winnerActs,
    modalidades: winnerActs,
    modalidadesEspeciais: guardedWinner.modalidadesEspeciais || [],
    specialties: guardedWinner.specialties || guardedWinner.modalidadesEspeciais || [],
    tipoContrato: winnerContrato,
    dataInicioContrato: winnerInicio,
    dataTerminoContrato: winnerTermino,
    diasContratados: winnerContrato === 'avulso' ? (guardedWinner.diasContratados || guardedWinner.diasFrequencia || []) : [],
    diasFrequencia: guardedWinner.diasFrequencia || [],
    status: winnerStatus,
    statusMatricula: winnerMat,
    inactivationDate: winnerStatus === 'ativo' ? '' : (guardedWinner.inactivationDate || ''),
    inactivationReason: winnerStatus === 'ativo' ? '' : (guardedWinner.inactivationReason || ''),
    diasExtrasAvulsos: Array.isArray(guardedWinner.diasExtrasAvulsos) ? guardedWinner.diasExtrasAvulsos : [],
    trocasDias: Array.isArray(guardedWinner.trocasDias) ? guardedWinner.trocasDias : [],
    updatedAt: winnerUpdatedAt,
  };

  try {
    const batch = writeBatch(db);
    writes.slice(0, 100).forEach(({ col, id }) => {
      batch.set(doc(db, col, id), syncPatch, { merge: true });
    });
    batch.commit().catch((err) => {
      handleFirestoreError(err, OperationType.WRITE, 'alunos/reconcile');
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'alunos/reconcile');
  }
}

export function subscribeAlunos(
  onData: (students: Student[]) => void,
  onError?: (err: Error) => void
): () => void {
  const alunosDocs = new Map<string, any>();
  const studentsDocs = new Map<string, any>();
  let hasAlunosSnapshot = false;
  let hasStudentsSnapshot = false;
  let alunosErrored = false;
  let studentsErrored = false;
  let barrierReleased = false;

  const emit = (forceBarrier = false) => {
    if (!forceBarrier && !barrierReleased) {
      const readyAlunos = hasAlunosSnapshot || alunosErrored;
      const readyStudents = hasStudentsSnapshot || studentsErrored;
      if (!readyAlunos || !readyStudents) {
        return;
      }
      barrierReleased = true;
    }

    const combinedMap = new Map<string, any>();
    // Mescla 'students' e 'alunos' priorizando estritamente o documento com updatedAt mais recente
    studentsDocs.forEach((val, id) => combinedMap.set(id, val));
    alunosDocs.forEach((val, id) => {
      const prev = combinedMap.get(id);
      const winner = pickMostRecentStudentRecord(val, prev);
      if (winner) {
        combinedMap.set(id, winner);
      }
    });

    const deletedIds = getDeletedStudentIds();
    cloudDeletedStudentIds.forEach((cid) => {
      if (!PROTECTED_MINI_MATERNAL_2026_IDS.has(cid)) {
        deletedIds.add(cid);
      }
    });

    purgeZombieDeletedDocsInFirestore(alunosDocs, studentsDocs, deletedIds);

    const list: Student[] = [];

    combinedMap.forEach((data, id) => {
      if (!isMockStudent({ id, name: data.name }) && !deletedIds.has(id)) {
        let normalized = normalizeStudent({ ...data, id });
        const recentGuard = getActiveRecentGuardForStudent(normalized);
        if (recentGuard) {
          const remoteTs = parseUpdatedAtMs(normalized.updatedAt);
          if (remoteTs < recentGuard.updatedAtMs || (remoteTs === recentGuard.updatedAtMs && studentSyncStateDiffers(normalized, recentGuard.student))) {
            normalized = { ...recentGuard.student, id: normalized.id };
          }
        }
        list.push(normalized);
        // Se 'alunos/{id}' e 'students/{id}' divergirem em status/modalidades, concilia a cópia obsoleta no Firestore
        const aDoc = alunosDocs.get(id);
        const sDoc = studentsDocs.get(id);
        if (
          (aDoc && sDoc && studentSyncStateDiffers(aDoc, sDoc)) ||
          (recentGuard && ((aDoc && studentSyncStateDiffers(aDoc, normalized)) || (sDoc && studentSyncStateDiffers(sDoc, normalized))))
        ) {
          scheduleDuplicateReconciliationInFirestore(alunosDocs, studentsDocs, normalized, [id]);
        }
      }
    });

    // Garante que qualquer edição local muito recente ainda não propagada no snapshot não desapareça
    const nowMs = Date.now();
    const presentIds = new Set(list.map((s) => s.id));
    recentSavedStudentsById.forEach((guard, guardId) => {
      if (nowMs > guard.expiresAtMs) {
        recentSavedStudentsById.delete(guardId);
        return;
      }
      if (!presentIds.has(guardId) && !deletedIds.has(guardId)) {
        list.push(guard.student);
      }
    });

    const deduped = deduplicateStudentsList(list, (winner, olderDuplicates) => {
      const duplicateIds = olderDuplicates.map((d) => d.id).filter(Boolean);
      if (duplicateIds.length > 0) {
        scheduleDuplicateReconciliationInFirestore(alunosDocs, studentsDocs, winner, [winner.id, ...duplicateIds]);
      }
    });

    if (deduped.length === 0) {
      const localSt = loadStudents().filter((s) => !isMockStudent(s));
      if (localSt.length > 0) {
        onData(localSt);
        return;
      }
    }
    onData(deduped);
  };

  const fallbackTimer = setTimeout(() => {
    if (!barrierReleased && (hasAlunosSnapshot || hasStudentsSnapshot)) {
      barrierReleased = true;
      emit(true);
    }
  }, 1500);

  const unsubDeletedIds = onSnapshot(
    doc(db, 'settings', 'deleted_student_ids'),
    (docSnap) => {
      if (!docSnap.exists()) return;
      const ids = docSnap.data()?.ids;
      if (Array.isArray(ids)) {
        let changed = false;
        ids.forEach((rawId: unknown) => {
          const cid = String(rawId || '').trim();
          if (cid && !PROTECTED_MINI_MATERNAL_2026_IDS.has(cid)) {
            if (!cloudDeletedStudentIds.has(cid)) {
              cloudDeletedStudentIds.add(cid);
              markStudentAsDeleted(cid);
              changed = true;
            }
          }
        });
        if (changed && barrierReleased) {
          emit(true);
        }
      }
    },
    () => {
      // Falha não-crítica na leitura de exclusões compartilhadas
    }
  );

  const unsubAlunos = onSnapshot(
    collection(db, 'alunos'),
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      hasAlunosSnapshot = true;
      alunosDocs.clear();
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data) {
          alunosDocs.set(docSnap.id, { ...data, id: docSnap.id });
        }
      });
      emit();
    },
    (error) => {
      alunosErrored = true;
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'alunos');
      emit();
    }
  );

  const unsubStudents = onSnapshot(
    collection(db, 'students'),
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      hasStudentsSnapshot = true;
      studentsDocs.clear();
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data) {
          studentsDocs.set(docSnap.id, { ...data, id: docSnap.id });
        }
      });
      emit();
    },
    (error) => {
      studentsErrored = true;
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'students');
      emit();
    }
  );

  return () => {
    clearTimeout(fallbackTimer);
    unsubDeletedIds();
    unsubAlunos();
    unsubStudents();
  };
}

export const subscribeStudents = subscribeAlunos;

export function subscribeRecords(
  onData: (records: AttendanceRecord[]) => void,
  onError?: (err: Error) => void,
  targetDate?: string,
  limitCount?: number
): () => void {
  const colRef = collection(db, 'attendanceRecords');
  const hoje = targetDate || new Date().toISOString().split('T')[0];

  // Integridade e completude dos registros de frequência:
  // Quando há filtro por data (targetDate / hoje), entrega 100% dos registros do dia (Rotina e Oficinas)
  // sem truncar em 300, eliminando cortes de paginação e pendências fantasmas.
  // Caso limitCount seja explicitamente passado, ele é respeitado (com teto padrão de segurança de 1500 caso sem data).
  const q = hoje
    ? (limitCount && limitCount > 0
        ? query(colRef, or(where('data', '==', hoje), where('date', '==', hoje)), limit(limitCount))
        : query(colRef, or(where('data', '==', hoje), where('date', '==', hoje))))
    : query(colRef, limit(limitCount && limitCount > 0 ? limitCount : 1500));

  return onSnapshot(
    q,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const list: AttendanceRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data) return;
        list.push({
          id: docSnap.id,
          studentId: data.studentId || '',
          date: data.date || data.data || '',
          weekNumber: Number(data.weekNumber) || 1,
          year: Number(data.year) || 2026,
          activity: data.activity || data.tipo || '',
          tipo: data.tipo || data.activity || undefined,
          turma: data.turma || '',
          status: normalizeAttendanceStatus(data.status),
          rawStatus: data.status,
          exitTime: data.exitTime || undefined,
          equipmentMissingDetails: data.equipmentMissingDetails || undefined,
          observation: data.observation || undefined,
          instructorId: data.instructorId || undefined,
          instructorName: data.instructorName || undefined,
          timeSlot: data.timeSlot || undefined,
          createdAt: data.createdAt || new Date().toISOString(),
        });
      });
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'attendanceRecords');
    }
  );
}

/**
 * Consulta em tempo real para o Dashboard de chamadas do dia de hoje.
 * Utiliza explicitamente filtros por data (where('data', '==', hoje) ou 'date')
 * trazendo todos os lançamentos do dia sem truncar turmas.
 */
export function subscribeDashboardRecords(
  hoje: string,
  onData: (records: AttendanceRecord[]) => void,
  onError?: (err: Error) => void,
  limitCount?: number
): () => void {
  return subscribeRecords(onData, onError, hoje, limitCount);
}

export function subscribeTurmas(
  onData: (turmas: string[]) => void,
  onError?: (err: Error) => void
) {
  const colRef = collection(db, 'turmas');
  return onSnapshot(
    colRef,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const uniqueNames = new Set<string>();
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data && data.name) {
          const trimmed = String(data.name).trim();
          if (trimmed) {
            uniqueNames.add(trimmed);
          }
        }
      });
      // Preservar a turma do Mini Maternal para o exercício de 2026
      if (!uniqueNames.has('Mini Maternal Azul') && !uniqueNames.has('Mini Maternal')) {
        uniqueNames.add('Mini Maternal Azul');
      }
      const list = sortTurmasPedagogical(Array.from(uniqueNames));
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'turmas');
    }
  );
}

let hasScannedUsersSession = false;

export function subscribeUsers(
  onData: (users: UserProfile[]) => void,
  onError?: (err: Error) => void
) {
  // Executar varredura e consolidação de migração em segundo plano apenas 1x por sessão para evitar consumo excessivo de leituras
  if (!hasScannedUsersSession) {
    hasScannedUsersSession = true;
    scanAndConsolidateUsers()
      .then((consolidated) => {
        if (consolidated && consolidated.length > 0) {
          onData(consolidated);
        }
      })
      .catch((e) => {
        console.warn('Aviso durante varredura inicial de usuários:', e);
      });
  }

  const colRef = collection(db, 'users');
  return onSnapshot(
    colRef,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const rawList: { docId: string; user: UserProfile }[] = [];

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data) {
          const docId = docSnap.id;
          const userEmail = (data.email || '').trim().toLowerCase();
          const userName = (data.name || '').trim().toLowerCase();
          if (isPurgedUser({ id: data.id || docId, email: userEmail, name: data.name })) return;

          const isMasterAdmin =
            userEmail === ADMIN_EMAIL.toLowerCase() ||
            docId === 'usr_coord_1' ||
            data.id === 'usr_coord_1' ||
            userName.includes('fernando veiga') ||
            userEmail === 'coordenacao@crescer.edu.br';

          const role = isMasterAdmin ? 'coordenador' : (data.role || 'professor');
          const cargoLabel = isMasterAdmin
            ? (data.cargoLabel || 'Coordenador (Administrador)')
            : (data.cargoLabel || DEFAULT_ROLE_LABELS[role] || 'Monitor / Professor');
          const avatarColor = isMasterAdmin
            ? (data.avatarColor || 'bg-amber-500')
            : (data.avatarColor || DEFAULT_ROLE_COLORS[role] || 'bg-indigo-600');

          let assignedActivities = Array.isArray(data.assignedActivities)
            ? data.assignedActivities
            : (isMasterAdmin ? MASTER_ADMIN_ACTIVITIES : []);

          let assignedTurmas = Array.isArray(data.allowedClassIds)
            ? data.allowedClassIds
            : (Array.isArray(data.assignedTurmas) ? data.assignedTurmas : (isMasterAdmin ? MASTER_ADMIN_TURMAS : []));

          let allowedTabs: TabType[] = Array.isArray(data.allowedTabs)
            ? data.allowedTabs
            : (isMasterAdmin || role === 'coordenador' ? ALL_APP_TAB_IDS : []);

          const rawMinutes = data.contractDailyMinutes !== undefined && data.contractDailyMinutes !== null && !isNaN(Number(data.contractDailyMinutes))
            ? Number(data.contractDailyMinutes)
            : (data.contractDailyHoursFormatted
                ? parseHoursAndMinutesStringToMinutes(data.contractDailyHoursFormatted)
                : (data.contractDailyHours !== undefined && !isNaN(Number(data.contractDailyHours))
                    ? Math.round(Number(data.contractDailyHours) * 60)
                    : (isMasterAdmin ? 480 : (data.workShiftType === 'padrao_8h' ? 528 : 360))));
          const formattedHours = data.contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(rawMinutes);

          const profile: UserProfile = {
            ...data,
            id: isMasterAdmin ? 'usr_coord_1' : (data.id || docId),
            name: (data.name && data.name.trim()) || (isMasterAdmin ? 'Fernando Veiga' : ''),
            email: isMasterAdmin ? ((data.email || '') || ADMIN_EMAIL) : (data.email || ''),
            phone: data.phone !== undefined ? data.phone : undefined,
            role,
            cargoLabel,
            avatarColor,
            birthDate: data.birthDate || (isMasterAdmin ? '1967-08-12' : ''),
            pin: data.pin || (isMasterAdmin ? '12/08/1967' : '1234'),
            status: data.status || 'ATIVO',
            startDate: (data.startDate || data.dataAdmissao || '').trim() || undefined,
            dataAdmissao: (data.startDate || data.dataAdmissao || '').trim() || undefined,
            dataDesligamento: data.dataDesligamento || undefined,
            motivoDesligamento: data.motivoDesligamento || undefined,
            workShiftType: data.workShiftType || (isMasterAdmin ? 'padrao_8h' : 'continua_6h'),
            assignedActivities,
            specialtyActivity: data.specialtyActivity || undefined,
            assignedTurmas,
            allowedClassIds: assignedTurmas,
            allowedTabs,
            canManageStudents: isMasterAdmin ? true : (data.canManageStudents !== undefined ? data.canManageStudents : true),
            canMarkAttendance: isMasterAdmin ? true : (data.canMarkAttendance !== undefined ? data.canMarkAttendance : true),
            pixKey: data.pixKey || data.phone || undefined,
            contractSchedule: data.contractSchedule !== undefined ? data.contractSchedule : (isMasterAdmin ? '07:30 - 17:30' : undefined),
            horarioInicio: data.horarioInicio || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).start : undefined),
            horarioFim: data.horarioFim || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).end : undefined),
            contractDailyHours: data.contractDailyHours !== undefined ? Number(data.contractDailyHours) : Number((rawMinutes / 60).toFixed(2)),
            contractDailyMinutes: rawMinutes,
            contractDailyHoursFormatted: formattedHours,
            baseSalary: data.baseSalary !== undefined && data.baseSalary !== null && !isNaN(Number(data.baseSalary))
              ? Number(data.baseSalary)
              : (isMasterAdmin ? 0 : 1200),
            regimeTrabalho: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
              ? 'prestador_aula_efetiva'
              : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
              ? 'professor_horista'
              : 'mensalista',
            regimeContratual: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
              ? 'Prestador por Aula Efetiva (PJ/Horista Efetivo)'
              : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
              ? 'Prof. Horista'
              : (data.regimeContratual && !data.regimeContratual.toLowerCase().includes('horista') ? data.regimeContratual : 'CLT'),
            valorHoraAula: data.valorHoraAula !== undefined && data.valorHoraAula !== null && !isNaN(Number(data.valorHoraAula)) ? Number(data.valorHoraAula) : undefined,
            duracaoAulaMinutos: data.duracaoAulaMinutos !== undefined ? Number(data.duracaoAulaMinutos) : 50,
            contractDivisorHours: data.contractDivisorHours !== undefined ? Number(data.contractDivisorHours) : 220,
            hourlyRate: data.hourlyRate !== undefined ? Number(data.hourlyRate) : undefined,
            ajudaDeCusto: data.ajudaDeCusto !== undefined && !isNaN(Number(data.ajudaDeCusto)) ? Number(data.ajudaDeCusto) : 0,
            company: data.company || data.empresa || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
            empresa: data.empresa || data.company || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
            allowedLocations: Array.isArray(data.allowedLocations) && data.allowedLocations.length > 0
              ? data.allowedLocations
              : ['sede'],
            customLocations: Array.isArray(data.customLocations) ? data.customLocations : undefined,
            updatedAt: data.updatedAt || new Date().toISOString(),
          };

          rawList.push({ docId, user: profile });
        }
      });

      // Aplica a normalização e deduplicação rigorosa vinculada ao UID/E-mail
      const deduplicated = normalizeAndDeduplicateUsers(rawList.map((item) => item.user));
      onData(deduplicated);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'users');
    }
  );
}

/**
 * Mapeamento Correto de ID no Firestore:
 * Identifica corretamente o ID do documento do usuário no Firestore, quer o cadastro
 * utilize o uid do Firebase Auth, o email como chave principal, ou o id canônico (ex: usr_coord_1).
 */
export async function resolveUserFirestoreDocId(user: UserProfile): Promise<string> {
  const emailLower = (user.email || '').trim().toLowerCase();
  const rawId = (user.id || '').trim();
  const authUid = auth.currentUser?.uid;
  const isAuthUser = Boolean(
    auth.currentUser &&
    auth.currentUser.email &&
    auth.currentUser.email.toLowerCase() === emailLower
  );

  // 1. Se for o Coordenador Geral Fernando Veiga
  if (
    emailLower === ADMIN_EMAIL.toLowerCase() ||
    rawId === 'usr_coord_1' ||
    (user.name && user.name.toLowerCase().includes('fernando veiga')) ||
    emailLower === 'coordenacao@crescer.edu.br'
  ) {
    return 'usr_coord_1';
  }

  // 2. Se rawId já é informado e válido (ex: usr_coord_1), use diretamente SEM leituras prévias para poupar cota
  if (rawId) {
    return rawId;
  }

  // 3. Se o usuário autenticado no Firebase Auth coincidir com este perfil
  if (isAuthUser && authUid) {
    return authUid;
  }

  // 4. Se possuir e-mail, gera ID canônico estável baseado no slug do e-mail
  if (emailLower) {
    const slug = emailLower.split('@')[0].replace(/[^a-zA-Z0-9]/g, '');
    if (slug) {
      return `usr_${slug}`;
    }
  }

  // 6. Fallback final
  return `usr_${Date.now()}`;
}

export function removeUndefinedFields<T extends Record<string, any>>(obj: T): T {
  const clean: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean as T;
}

/**
 * Salva o perfil do colaborador no Firestore garantindo gravação com sucesso
 * na coleção 'usuarios' e espelhamento síncrono em 'users'.
 * Não realiza leituras desnecessárias (getDoc) para evitar atingir ou estourar a cota gratuita do Firestore.
 * Em caso de cota temporariamente excedida ou falha de rede, preserva o usuário no armazenamento local e retorna os dados atualizados com sucesso.
 */
export async function saveUserToFirestore(user: UserProfile): Promise<UserProfile> {
  const targetDocId = await resolveUserFirestoreDocId(user);
  const emailLower = (user.email || '').trim().toLowerCase();

  const isMasterAdmin =
    emailLower === ADMIN_EMAIL.toLowerCase() ||
    targetDocId === 'usr_coord_1' ||
    (user.name && user.name.toLowerCase().includes('fernando veiga')) ||
    emailLower === 'coordenacao@crescer.edu.br';

  const role: UserRole = isMasterAdmin ? 'coordenador' : (user.role || 'professor');
  const cargoLabel = user.cargoLabel || (isMasterAdmin ? 'Coordenador (Administrador)' : (DEFAULT_ROLE_LABELS[role] || 'Monitor / Professor'));
  const avatarColor = user.avatarColor || (isMasterAdmin ? 'bg-amber-500' : (DEFAULT_ROLE_COLORS[role] || 'bg-indigo-600'));

  const assignedActivities = Array.isArray(user.assignedActivities)
    ? user.assignedActivities
    : (isMasterAdmin ? MASTER_ADMIN_ACTIVITIES : []);

  const assignedTurmas = Array.isArray(user.allowedClassIds)
    ? user.allowedClassIds
    : (Array.isArray(user.assignedTurmas) ? user.assignedTurmas : (isMasterAdmin ? MASTER_ADMIN_TURMAS : []));

  const allowedTabs: TabType[] = isMasterAdmin || role === 'coordenador'
    ? ALL_APP_TAB_IDS
    : (Array.isArray(user.allowedTabs) ? user.allowedTabs : []);

  const resolvedMinutes = user.contractDailyMinutes !== undefined && Number(user.contractDailyMinutes) > 0
    ? Number(user.contractDailyMinutes)
    : (user.contractDailyHoursFormatted
        ? parseHoursAndMinutesStringToMinutes(user.contractDailyHoursFormatted)
        : (user.contractDailyHours !== undefined && !isNaN(Number(user.contractDailyHours))
            ? Math.round(Number(user.contractDailyHours) * 60)
            : (isMasterAdmin ? 480 : (user.workShiftType === 'padrao_8h' ? 528 : 360))));
  const formattedHours = user.contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(resolvedMinutes);
  const decimalHours = user.contractDailyHours !== undefined ? Number(user.contractDailyHours) : Number((resolvedMinutes / 60).toFixed(2));

  const cleanName = user.name ? user.name.trim() : (isMasterAdmin ? 'Fernando Veiga' : 'Colaborador');

  const updatedData: UserProfile = {
    ...user,
    id: targetDocId,
    name: cleanName,
    email: isMasterAdmin ? (emailLower || ADMIN_EMAIL) : emailLower,
    phone: user.phone !== undefined ? user.phone.trim() : '',
    role,
    cargoLabel,
    avatarColor,
    birthDate: user.birthDate || (isMasterAdmin ? '1967-08-12' : '1995-01-01'),
    pin: user.pin || (isMasterAdmin ? '12/08/1967' : '1234'),
    assignedActivities,
    assignedTurmas,
    allowedClassIds: assignedTurmas,
    allowedTabs,
    canManageStudents: isMasterAdmin ? true : (user.canManageStudents !== undefined ? user.canManageStudents : true),
    canMarkAttendance: isMasterAdmin ? true : (user.canMarkAttendance !== undefined ? user.canMarkAttendance : true),
    pixKey: user.pixKey !== undefined ? user.pixKey.trim() : (user.phone ? user.phone.trim() : ''),
    status: user.status || 'ATIVO',
    startDate: ((user.startDate !== undefined ? user.startDate : user.dataAdmissao) || '').trim(),
    dataAdmissao: ((user.startDate !== undefined ? user.startDate : user.dataAdmissao) || '').trim(),
    dataDesligamento: user.dataDesligamento || '',
    motivoDesligamento: user.motivoDesligamento || '',
    workShiftType: user.workShiftType || (isMasterAdmin ? 'padrao_8h' : 'continua_6h'),
    contractSchedule: user.contractSchedule !== undefined ? user.contractSchedule.trim() : (isMasterAdmin ? '07:30 - 17:30' : ''),
    horarioInicio: user.horarioInicio || (user.contractSchedule ? parseContractSchedule(user.contractSchedule).start : null),
    horarioFim: user.horarioFim || (user.contractSchedule ? parseContractSchedule(user.contractSchedule).end : null),
    contractDailyHours: decimalHours,
    contractDailyMinutes: resolvedMinutes,
    contractDailyHoursFormatted: formattedHours,
    baseSalary: user.baseSalary !== undefined && user.baseSalary !== null && !isNaN(Number(user.baseSalary))
      ? Number(user.baseSalary)
      : (isMasterAdmin ? 0 : 1200),
    regimeTrabalho: (user.regimeTrabalho === 'prestador_aula_efetiva' || user.regimeContratual?.toLowerCase().includes('efetiv') || user.regimeContratual?.toLowerCase().includes('prestador'))
      ? 'prestador_aula_efetiva'
      : (user.regimeTrabalho === 'professor_horista' || (!user.regimeTrabalho && user.regimeContratual?.toLowerCase().includes('horista')))
      ? 'professor_horista'
      : 'mensalista',
    regimeContratual: (user.regimeTrabalho === 'prestador_aula_efetiva' || user.regimeContratual?.toLowerCase().includes('efetiv') || user.regimeContratual?.toLowerCase().includes('prestador'))
      ? 'Prestador por Aula Efetiva (PJ/Horista Efetivo)'
      : (user.regimeTrabalho === 'professor_horista' || (!user.regimeTrabalho && user.regimeContratual?.toLowerCase().includes('horista')))
      ? 'Prof. Horista'
      : (user.regimeContratual && !user.regimeContratual.toLowerCase().includes('horista') ? user.regimeContratual : 'CLT'),
    valorHoraAula: user.valorHoraAula !== undefined && user.valorHoraAula !== null && !isNaN(Number(user.valorHoraAula))
      ? Number(user.valorHoraAula)
      : null,
    duracaoAulaMinutos: user.duracaoAulaMinutos !== undefined ? Number(user.duracaoAulaMinutos) : 50,
    contractDivisorHours: user.contractDivisorHours !== undefined ? Number(user.contractDivisorHours) : 220,
    hourlyRate: user.hourlyRate !== undefined ? Number(user.hourlyRate) : (user.baseSalary ? Number((user.baseSalary / 220).toFixed(4)) : 0),
    ajudaDeCusto: user.ajudaDeCusto !== undefined && !isNaN(Number(user.ajudaDeCusto)) ? Number(user.ajudaDeCusto) : 0,
    company: user.company ? user.company.trim() : (user.empresa ? user.empresa.trim() : 'GADAL - Gestão e Apoio'),
    empresa: user.empresa ? user.empresa.trim() : (user.company ? user.company.trim() : 'GADAL - Gestão e Apoio'),
    allowedLocations: Array.isArray(user.allowedLocations) && user.allowedLocations.length > 0
      ? user.allowedLocations
      : ['sede'],
    customLocations: Array.isArray(user.customLocations) && user.customLocations.length > 0
      ? user.customLocations
      : [],
    updatedAt: new Date().toISOString(),
  };

  // 1. Persistência imediata no armazenamento local para resiliência total contra quedas de rede ou cota esgotada
  try {
    const currentLocal = getLocalUsersList();
    const updatedLocal = normalizeAndDeduplicateUsers([
      ...currentLocal.filter((u) => u.id !== targetDocId && u.id !== user.id),
      updatedData,
    ]);
    saveLocalUsersList(updatedLocal);
  } catch (localErr) {
    console.warn('Aviso ao salvar usuário em cache local:', localErr);
  }

  // 2. Gravação direta no Firestore com setDoc(..., { merge: true })
  // setDoc com merge realiza upsert sem fazer leitura getDoc prévia, economizando cotas
  try {
    const usuarioDocRef = doc(db, 'usuarios', targetDocId);
    const userDocRef = doc(db, 'users', targetDocId);

    const cleanData = removeUndefinedFields(updatedData);

    const results = await Promise.allSettled([
      setDoc(usuarioDocRef, cleanData, { merge: true }),
      setDoc(userDocRef, cleanData, { merge: true }),
    ]);

    // Se a gravação na coleção principal 'usuarios' falhou, lança o erro para ser tratado
    if (results[0].status === 'rejected') {
      throw results[0].reason;
    }

    // Limpeza opcional de documento legado com ID diferente
    if (user.id && user.id !== targetDocId) {
      try {
        await Promise.allSettled([
          deleteDoc(doc(db, 'usuarios', user.id)),
          deleteDoc(doc(db, 'users', user.id)),
        ]);
      } catch {
        // Ignora
      }
    }
  } catch (error: any) {
    handleFirestoreError(error, OperationType.WRITE, `usuarios/${targetDocId}`);
    const isQuota = String(error?.message || '').toLowerCase().includes('quota') ||
      String(error?.message || '').toLowerCase().includes('resource-exhausted');
    if (isQuota) {
      console.warn('Firestore em modo de contingência (cota de leituras diárias atingida). Usuário salvo com segurança no armazenamento local.');
    } else {
      console.warn('Erro na sincronização de nuvem do Firestore (modo de contingência ativo):', error);
    }
    throw error;
  }

  return updatedData;
}

export function parseUserProfileFromFirestoreData(data: any, docId: string): UserProfile {
  const rawName = (data.name || '').trim();
  const rawEmail = (data.email || '').trim().toLowerCase();
  const rawId = (data.id || docId || '').trim();

  const rawNameLower = rawName.toLowerCase();
  const rawEmailLower = rawEmail.toLowerCase();

  const isMasterAdmin =
    rawEmailLower === ADMIN_EMAIL.toLowerCase() ||
    rawId === 'usr_coord_1' ||
    rawNameLower.includes('fernando veiga') ||
    rawEmailLower === 'coordenacao@crescer.edu.br';

  const role = isMasterAdmin ? 'coordenador' : (data.role || 'professor');
  const cargoLabel = isMasterAdmin
    ? (data.cargoLabel || 'Coordenador (Administrador)')
    : (data.cargoLabel || DEFAULT_ROLE_LABELS[role] || 'Monitor / Professor');
  const avatarColor = isMasterAdmin
    ? (data.avatarColor || 'bg-amber-500')
    : (data.avatarColor || DEFAULT_ROLE_COLORS[role] || 'bg-indigo-600');

  let assignedActivities = Array.isArray(data.assignedActivities)
    ? data.assignedActivities
    : (isMasterAdmin ? MASTER_ADMIN_ACTIVITIES : []);

  let assignedTurmas = Array.isArray(data.allowedClassIds)
    ? data.allowedClassIds
    : (Array.isArray(data.assignedTurmas) ? data.assignedTurmas : (isMasterAdmin ? MASTER_ADMIN_TURMAS : []));

  let allowedTabs: TabType[] = Array.isArray(data.allowedTabs)
    ? data.allowedTabs
    : (isMasterAdmin || role === 'coordenador' ? ALL_APP_TAB_IDS : []);

  const rawMinutes = data.contractDailyMinutes !== undefined && data.contractDailyMinutes !== null && !isNaN(Number(data.contractDailyMinutes))
    ? Number(data.contractDailyMinutes)
    : (data.contractDailyHoursFormatted
        ? parseHoursAndMinutesStringToMinutes(data.contractDailyHoursFormatted)
        : (data.contractDailyHours !== undefined && !isNaN(Number(data.contractDailyHours))
            ? Math.round(Number(data.contractDailyHours) * 60)
            : (isMasterAdmin ? 480 : (data.workShiftType === 'padrao_8h' ? 528 : 360))));
  const formattedHours = data.contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(rawMinutes);

  return {
    ...data,
    id: isMasterAdmin ? 'usr_coord_1' : rawId,
    name: isMasterAdmin ? 'Fernando Veiga' : (rawName || 'Colaborador'),
    email: isMasterAdmin ? (rawEmail || ADMIN_EMAIL) : rawEmail,
    phone: data.phone !== undefined ? data.phone : undefined,
    role,
    cargoLabel,
    avatarColor,
    birthDate: data.birthDate || (isMasterAdmin ? '1967-08-12' : '1995-01-01'),
    pin: data.pin || (isMasterAdmin ? '12/08/1967' : '1234'),
    status: data.status || 'ATIVO',
    startDate: (data.startDate || data.dataAdmissao || '').trim() || undefined,
    dataAdmissao: (data.startDate || data.dataAdmissao || '').trim() || undefined,
    dataDesligamento: data.dataDesligamento || undefined,
    motivoDesligamento: data.motivoDesligamento || undefined,
    workShiftType: data.workShiftType || (isMasterAdmin ? 'padrao_8h' : 'continua_6h'),
    assignedActivities,
    specialtyActivity: data.specialtyActivity || undefined,
    assignedTurmas,
    allowedClassIds: assignedTurmas,
    allowedTabs,
    canManageStudents: isMasterAdmin ? true : (data.canManageStudents !== undefined ? data.canManageStudents : true),
    canMarkAttendance: isMasterAdmin ? true : (data.canMarkAttendance !== undefined ? data.canMarkAttendance : true),
    pixKey: data.pixKey || data.phone || undefined,
    contractSchedule: data.contractSchedule !== undefined ? data.contractSchedule : (isMasterAdmin ? '07:30 - 17:30' : undefined),
    horarioInicio: data.horarioInicio || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).start : undefined),
    horarioFim: data.horarioFim || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).end : undefined),
    contractDailyHours: data.contractDailyHours !== undefined ? Number(data.contractDailyHours) : Number((rawMinutes / 60).toFixed(2)),
    contractDailyMinutes: rawMinutes,
    contractDailyHoursFormatted: formattedHours,
    baseSalary: data.baseSalary !== undefined && data.baseSalary !== null && !isNaN(Number(data.baseSalary))
      ? Number(data.baseSalary)
      : (isMasterAdmin ? 0 : 1200),
    regimeTrabalho: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
      ? 'prestador_aula_efetiva'
      : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
      ? 'professor_horista'
      : 'mensalista',
    regimeContratual: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
      ? 'Prestador por Aula Efetiva (PJ/Horista Efetivo)'
      : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
      ? 'Prof. Horista'
      : (data.regimeContratual && !data.regimeContratual.toLowerCase().includes('horista') ? data.regimeContratual : 'CLT'),
    valorHoraAula: data.valorHoraAula !== undefined && data.valorHoraAula !== null && !isNaN(Number(data.valorHoraAula)) ? Number(data.valorHoraAula) : undefined,
    duracaoAulaMinutos: data.duracaoAulaMinutos !== undefined ? Number(data.duracaoAulaMinutos) : 50,
    contractDivisorHours: data.contractDivisorHours !== undefined ? Number(data.contractDivisorHours) : 220,
    hourlyRate: data.hourlyRate !== undefined ? Number(data.hourlyRate) : undefined,
    ajudaDeCusto: data.ajudaDeCusto !== undefined && !isNaN(Number(data.ajudaDeCusto)) ? Number(data.ajudaDeCusto) : 0,
    company: data.company || data.empresa || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
    empresa: data.empresa || data.company || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

/**
 * Busca pontual e restrita de um colaborador por e-mail diretamente no Firestore.
 * Carrega estritamente o documento da pessoa (limit: 1), preservando privacidade,
 * cotas de rede e permitindo login com dados sempre frescos sem baixar os demais colaboradores.
 */
export async function fetchUserByEmail(email: string): Promise<UserProfile | null> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return null;

  try {
    const usersColRef = collection(db, 'users');
    let q = query(usersColRef, where('email', '==', cleanEmail), limit(1));
    let snap = await getDocs(q);

    if (snap.empty) {
      const usuariosColRef = collection(db, 'usuarios');
      q = query(usuariosColRef, where('email', '==', cleanEmail), limit(1));
      snap = await getDocs(q);
    }

    if (snap.empty) {
      return null;
    }

    const docSnap = snap.docs[0];
    return parseUserProfileFromFirestoreData(docSnap.data(), docSnap.id);
  } catch (err) {
    console.warn('Busca pontual de usuário no Firestore indisponível/offline:', err);
    return null;
  }
}

/**
 * Varredura e Migração no Firestore:
 * Busca na coleção 'usuarios' e na coleção 'users' documentos de usuários cadastrados,
 * preservando todas as propriedades customizadas salvas (salário, turmas, modalidades, horários)
 * e consolidando nomes legados.
 */
export async function scanAndConsolidateUsers(): Promise<UserProfile[]> {
  // Se a cota já estiver excedida hoje, retorna imediatamente a lista local em cache
  if (isFirestoreQuotaExceeded) {
    return getLocalUsersList();
  }

  try {
    const usersColRef = collection(db, 'users');
    const usuariosColRef = collection(db, 'usuarios');

    const [usersSnapResult, usuariosSnapResult] = await Promise.allSettled([
      getDocs(usersColRef),
      getDocs(usuariosColRef),
    ]);

    if (usersSnapResult.status === 'fulfilled' || usuariosSnapResult.status === 'fulfilled') {
      clearFirestoreQuotaExceeded();
    }

    if (usersSnapResult.status === 'rejected') {
      handleFirestoreError((usersSnapResult as any).reason, OperationType.GET, 'users');
    }
    if (usuariosSnapResult.status === 'rejected') {
      handleFirestoreError((usuariosSnapResult as any).reason, OperationType.GET, 'usuarios');
    }

    if (isFirestoreQuotaExceeded) {
      return getLocalUsersList();
    }

    const usersSnap = usersSnapResult.status === 'fulfilled' ? usersSnapResult.value : null;
    const usuariosSnap = usuariosSnapResult.status === 'fulfilled' ? usuariosSnapResult.value : null;

    const collectedProfiles: UserProfile[] = [];
    const batchOps: Promise<any>[] = [];

    const processDoc = (docSnap: any, _colName: string) => {
      const data = docSnap.data();
      if (!data) return;
      if (isPurgedUser({ id: data.id || docSnap.id, email: data.email, name: data.name })) return;
      const profile = parseUserProfileFromFirestoreData(data, docSnap.id);
      collectedProfiles.push(profile);
    };

    if (usersSnap && usersSnap.forEach) {
      usersSnap.forEach((d) => processDoc(d, 'users'));
    }
    if (usuariosSnap && usuariosSnap.forEach) {
      usuariosSnap.forEach((d) => processDoc(d, 'usuarios'));
    }

    if (batchOps.length > 0) {
      await Promise.allSettled(batchOps);
    }

    const deduplicated = normalizeAndDeduplicateUsers(collectedProfiles);
    if (deduplicated.length > 0) {
      saveLocalUsersList(deduplicated);
    }
    return deduplicated;
  } catch (err) {
    console.warn('Varredura e consolidação de usuários em modo de contingência:', err);
    const localList = getLocalUsersList();
    if (localList && localList.length > 0) {
      return localList;
    }
    return normalizeAndDeduplicateUsers([]);
  }
}

/**
 * Busca a lista fresca de colaboradores diretamente do Firestore via getDocsFromServer (Bypass Cache).
 * Ignora o cache local offline do Firestore, garantindo documentos recém-cadastrados na nuvem.
 */
export async function fetchAllUsersDirectFromServer(force = false): Promise<UserProfile[]> {
  // Se a cota do Firestore já estiver excedida hoje e não for forçado, retorna imediatamente a lista local em cache
  if (!force && isFirestoreQuotaExceeded) {
    return getLocalUsersList();
  }

  try {
    const usersColRef = collection(db, 'users');
    const usuariosColRef = collection(db, 'usuarios');

    // Executa busca direta do servidor ignorando o cache local offline do Firestore
    const [usersSnapResult, usuariosSnapResult] = await Promise.allSettled([
      getDocsFromServer(usersColRef),
      getDocsFromServer(usuariosColRef),
    ]);

    if (usersSnapResult.status === 'fulfilled' || usuariosSnapResult.status === 'fulfilled') {
      clearFirestoreQuotaExceeded();
    }

    if (usersSnapResult.status === 'rejected') {
      handleFirestoreError(usersSnapResult.reason, OperationType.GET, 'users');
    }
    if (usuariosSnapResult.status === 'rejected') {
      handleFirestoreError(usuariosSnapResult.reason, OperationType.GET, 'usuarios');
    }

    if (!force && isFirestoreQuotaExceeded) {
      return getLocalUsersList();
    }

    // Fallback caso getDocsFromServer falhe (ex: conexão instável)
    const usersSnap = usersSnapResult.status === 'fulfilled'
      ? usersSnapResult.value
      : await getDocs(usersColRef).catch(() => null);

    const usuariosSnap = usuariosSnapResult.status === 'fulfilled'
      ? usuariosSnapResult.value
      : await getDocs(usuariosColRef).catch(() => null);

    const collectedProfiles: UserProfile[] = [];

    const processDoc = (docSnap: any) => {
      const data = docSnap.data();
      if (!data) return;

      const docId = docSnap.id;
      const rawName = (data.name || '').trim();
      const rawEmail = (data.email || '').trim().toLowerCase();
      const rawId = (data.id || docId || '').trim();
      if (isPurgedUser({ id: rawId, email: rawEmail, name: rawName })) return;

      const isMasterAdmin =
        rawEmail === ADMIN_EMAIL.toLowerCase() ||
        rawId === 'usr_coord_1' ||
        rawName.toLowerCase().includes('fernando veiga') ||
        rawEmail === 'coordenacao@crescer.edu.br';

      const role = isMasterAdmin ? 'coordenador' : (data.role || 'professor');
      const cargoLabel = isMasterAdmin
        ? (data.cargoLabel || 'Coordenador (Administrador)')
        : (data.cargoLabel || DEFAULT_ROLE_LABELS[role] || 'Monitor / Professor');
      const avatarColor = isMasterAdmin
        ? (data.avatarColor || 'bg-amber-500')
        : (data.avatarColor || DEFAULT_ROLE_COLORS[role] || 'bg-indigo-600');

      let assignedActivities = Array.isArray(data.assignedActivities)
        ? data.assignedActivities
        : (isMasterAdmin ? MASTER_ADMIN_ACTIVITIES : []);

      let assignedTurmas = Array.isArray(data.allowedClassIds)
        ? data.allowedClassIds
        : (Array.isArray(data.assignedTurmas) ? data.assignedTurmas : (isMasterAdmin ? MASTER_ADMIN_TURMAS : []));

      let allowedTabs: TabType[] = Array.isArray(data.allowedTabs)
        ? data.allowedTabs
        : (isMasterAdmin || role === 'coordenador' ? ALL_APP_TAB_IDS : []);

      const rawMinutes = data.contractDailyMinutes !== undefined && data.contractDailyMinutes !== null && !isNaN(Number(data.contractDailyMinutes))
        ? Number(data.contractDailyMinutes)
        : (data.contractDailyHoursFormatted
            ? parseHoursAndMinutesStringToMinutes(data.contractDailyHoursFormatted)
            : (data.contractDailyHours !== undefined && !isNaN(Number(data.contractDailyHours))
                ? Math.round(Number(data.contractDailyHours) * 60)
                : (isMasterAdmin ? 480 : (data.workShiftType === 'padrao_8h' ? 528 : 360))));
      const formattedHours = data.contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(rawMinutes);

      const profile: UserProfile = {
        ...data,
        id: isMasterAdmin ? 'usr_coord_1' : rawId,
        name: isMasterAdmin ? 'Fernando Veiga' : (rawName || 'Colaborador'),
        email: isMasterAdmin ? (rawEmail || ADMIN_EMAIL) : rawEmail,
        phone: data.phone !== undefined ? data.phone : undefined,
        role,
        cargoLabel,
        avatarColor,
        birthDate: data.birthDate || (isMasterAdmin ? '1967-08-12' : '1995-01-01'),
        pin: data.pin || (isMasterAdmin ? '12/08/1967' : '1234'),
        // Trazendo todos os documentos da coleção users mesmo que não tenham a chave status
        status: data.status || 'ATIVO',
        startDate: (data.startDate || data.dataAdmissao || '').trim() || undefined,
        dataAdmissao: (data.startDate || data.dataAdmissao || '').trim() || undefined,
        dataDesligamento: data.dataDesligamento || undefined,
        motivoDesligamento: data.motivoDesligamento || undefined,
        workShiftType: data.workShiftType || (isMasterAdmin ? 'padrao_8h' : 'continua_6h'),
        assignedActivities,
        specialtyActivity: data.specialtyActivity || undefined,
        assignedTurmas,
        allowedClassIds: assignedTurmas,
        allowedTabs,
        canManageStudents: isMasterAdmin ? true : (data.canManageStudents !== undefined ? data.canManageStudents : true),
        canMarkAttendance: isMasterAdmin ? true : (data.canMarkAttendance !== undefined ? data.canMarkAttendance : true),
        pixKey: data.pixKey || data.phone || undefined,
        contractSchedule: data.contractSchedule !== undefined ? data.contractSchedule : (isMasterAdmin ? '07:30 - 17:30' : undefined),
        horarioInicio: data.horarioInicio || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).start : undefined),
        horarioFim: data.horarioFim || (data.contractSchedule ? parseContractSchedule(data.contractSchedule).end : undefined),
        contractDailyHours: data.contractDailyHours !== undefined ? Number(data.contractDailyHours) : Number((rawMinutes / 60).toFixed(2)),
        contractDailyMinutes: rawMinutes,
        contractDailyHoursFormatted: formattedHours,
        baseSalary: data.baseSalary !== undefined && data.baseSalary !== null && !isNaN(Number(data.baseSalary))
          ? Number(data.baseSalary)
          : (isMasterAdmin ? 0 : 1200),
        regimeTrabalho: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
          ? 'prestador_aula_efetiva'
          : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
          ? 'professor_horista'
          : 'mensalista',
        regimeContratual: (data.regimeTrabalho === 'prestador_aula_efetiva' || data.regimeContratual?.toLowerCase().includes('efetiv') || data.regimeContratual?.toLowerCase().includes('prestador'))
          ? 'Prestador por Aula Efetiva (PJ/Horista Efetivo)'
          : (data.regimeTrabalho === 'professor_horista' || (!data.regimeTrabalho && data.regimeContratual?.toLowerCase().includes('horista')))
          ? 'Prof. Horista'
          : (data.regimeContratual && !data.regimeContratual.toLowerCase().includes('horista') ? data.regimeContratual : 'CLT'),
        valorHoraAula: data.valorHoraAula !== undefined && data.valorHoraAula !== null && !isNaN(Number(data.valorHoraAula)) ? Number(data.valorHoraAula) : undefined,
        duracaoAulaMinutos: data.duracaoAulaMinutos !== undefined ? Number(data.duracaoAulaMinutos) : 50,
        contractDivisorHours: data.contractDivisorHours !== undefined ? Number(data.contractDivisorHours) : 220,
        hourlyRate: data.hourlyRate !== undefined ? Number(data.hourlyRate) : undefined,
        ajudaDeCusto: data.ajudaDeCusto !== undefined && !isNaN(Number(data.ajudaDeCusto)) ? Number(data.ajudaDeCusto) : 0,
        company: data.company || data.empresa || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
        empresa: data.empresa || data.company || (isMasterAdmin ? 'GADAL - Gestão e Apoio' : 'Colégio Crescer'),
        updatedAt: data.updatedAt || new Date().toISOString(),
      };

      collectedProfiles.push(profile);
    };

    if (usersSnap && usersSnap.forEach) {
      usersSnap.forEach((d: any) => processDoc(d));
    }
    if (usuariosSnap && usuariosSnap.forEach) {
      usuariosSnap.forEach((d: any) => processDoc(d));
    }

    const deduplicated = normalizeAndDeduplicateUsers(collectedProfiles);
    return deduplicated;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'users');
    console.warn('Busca direta do servidor falhou, recorrendo à lista em cache:', err);
    if (isFirestoreQuotaExceeded) {
      return getLocalUsersList();
    }
    return await scanAndConsolidateUsers();
  }
}

/**
 * Remove um usuário tanto da coleção 'usuarios' quanto da coleção 'users' no Firestore,
 * além de registrar a exclusão permanente no cache local.
 */
export async function deleteUserFromFirestore(userId: string, userEmail?: string): Promise<void> {
  try {
    markUserAsDeleted(userId, userEmail);

    const idsToDelete = new Set<string>();
    if (userId) idsToDelete.add(userId);

    if (userEmail) {
      const emailLower = userEmail.trim().toLowerCase();
      const slug = emailLower.split('@')[0].replace(/[^a-zA-Z0-9]/g, '');
      if (slug) idsToDelete.add(`usr_${slug}`);
      idsToDelete.add(emailLower);
    }

    const deletePromises: Promise<any>[] = [];
    idsToDelete.forEach((id) => {
      deletePromises.push(deleteDoc(doc(db, 'usuarios', id)).catch(() => {}));
      deletePromises.push(deleteDoc(doc(db, 'users', id)).catch(() => {}));
    });

    await Promise.all(deletePromises);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `usuarios/${userId}`);
    throw error;
  }
}

export function subscribeActivities(
  onData: (activities: ActivityItem[]) => void,
  onError?: (err: Error) => void
) {
  const colRef = collection(db, 'activities');
  return onSnapshot(
    colRef,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const list: ActivityItem[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const actId = data?.id || data?.name || '';
        const actName = data?.name || '';
        if (data && data.name && !REMOVED_CATEGORY_NAMES.has(actId) && !REMOVED_CATEGORY_NAMES.has(actName)) {
          list.push({
            id: data.id || data.name,
            name: data.name,
            icon: data.icon || 'Sparkles',
            customIconUrl: data.customIconUrl || data.iconUrl || undefined,
            description: data.description || '',
            defaultEquipment: data.defaultEquipment || '',
            requiresRollCall: data.requiresRollCall !== undefined ? Boolean(data.requiresRollCall) : true,
            isCustom: data.isCustom !== undefined ? data.isCustom : true,
          });
        }
      });
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'activities');
    }
  );
}

export async function saveActivityToFirestore(activity: ActivityItem) {
  try {
    const docRef = doc(db, 'activities', activity.id);
    await setDoc(docRef, {
      id: activity.id,
      name: activity.name,
      icon: activity.icon || 'Sparkles',
      customIconUrl: activity.customIconUrl || '',
      description: activity.description || '',
      defaultEquipment: activity.defaultEquipment || '',
      requiresRollCall: activity.requiresRollCall !== undefined ? Boolean(activity.requiresRollCall) : true,
      isCustom: activity.isCustom !== undefined ? activity.isCustom : true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `activities/${activity.id}`);
    throw error;
  }
}

export async function deleteActivityFromFirestore(activityId: string) {
  try {
    const docRef = doc(db, 'activities', activityId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `activities/${activityId}`);
    throw error;
  }
}

const FIRESTORE_WRITE_TIMEOUT_MS = 15000;

async function withWriteTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`Tempo limite excedido ao ${label} no Firestore. Verifique sua conexão.`));
    }, FIRESTORE_WRITE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function saveStudentToFirestore(student: Student): Promise<void> {
  try {
    if (isFirestoreQuotaExceeded) {
      throw new Error('Cota diária do Firestore excedida. Não foi possível salvar o aluno no servidor.');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Sem conexão com a internet. Não foi possível confirmar a gravação no Firestore.');
    }

    const nowIso = normalizeUpdatedAtIso(student.updatedAt) || new Date().toISOString();
    const normalized = normalizeStudent({ ...student, updatedAt: nowIso });
    registerRecentLocalStudentEdit(normalized);

    unmarkStudentAsDeleted(normalized.id);
    if (cloudDeletedStudentIds.has(normalized.id)) {
      cloudDeletedStudentIds.delete(normalized.id);
      setDoc(
        doc(db, 'settings', 'deleted_student_ids'),
        { ids: arrayRemove(normalized.id), updatedAt: new Date().toISOString() },
        { merge: true }
      ).catch(() => {});
    }
    const isAtivo = (normalized.status || 'ativo') === 'ativo';
    const payload = {
      id: normalized.id,
      name: normalized.name,
      turma: normalized.turma,
      activities: normalized.activities,
      atividades: normalized.activities,
      modalidades: normalized.activities,
      modalidadesEspeciais: normalized.modalidadesEspeciais || [],
      specialties: normalized.modalidadesEspeciais || [],
      tipoContrato: normalized.tipoContrato || 'regular',
      dataInicioContrato: normalized.dataInicioContrato || '',
      dataTerminoContrato: normalized.dataTerminoContrato || '',
      diasContratados: normalized.diasContratados || [],
      diasFrequencia: normalized.diasFrequencia,
      horariosSaida: normalized.horariosSaida || {},
      status: normalized.status || 'ativo',
      statusMatricula: isAtivo ? 'ativo' : (normalized.statusMatricula || normalized.status || 'ativo'),
      inactivationDate: isAtivo ? '' : (normalized.inactivationDate || ''),
      inactivationReason: isAtivo ? '' : (normalized.inactivationReason || ''),
      anoLetivo: normalized.anoLetivo,
      tipoSaida: normalized.tipoSaida || 'PAIS',
      nomeCondutor: normalized.nomeCondutor || '',
      planoContratual: normalized.planoContratual || 'Integral Semana (18:30h)',
      horarioPermanenciaLimite: normalized.horarioPermanenciaLimite || '18:30h',
      valorPlanoBase: normalized.valorPlanoBase !== undefined ? normalized.valorPlanoBase : null,
      descontoBolsa: normalized.descontoBolsa !== undefined ? normalized.descontoBolsa : 0,
      valorMensalidadeFinal: normalized.valorMensalidadeFinal !== undefined ? normalized.valorMensalidadeFinal : null,
      valorModalidadesExtras: normalized.valorModalidadesExtras !== undefined ? normalized.valorModalidadesExtras : null,
      oficinasExtras: normalized.oficinasExtras !== undefined ? normalized.oficinasExtras : null,
      valorOficinas: normalized.valorOficinas !== undefined ? normalized.valorOficinas : null,
      valorExtras: normalized.valorExtras !== undefined ? normalized.valorExtras : null,
      diasExtrasAvulsos: Array.isArray(normalized.diasExtrasAvulsos) ? normalized.diasExtrasAvulsos : [],
      trocasDias: Array.isArray(normalized.trocasDias) ? normalized.trocasDias : [],
      notes: normalized.notes || '',
      updatedAt: nowIso,
    };

    // Descobre eventuais documentos paralelos/duplicados ANTES da escrita para gravar tudo em um único batch atômico
    // nas coleções 'alunos' e 'students' (por id, nome + anoLetivo e chave de deduplicação).
    const allTargets = new Map<string, { ref: any; docId: string }>();
    allTargets.set(`alunos/${normalized.id}`, { ref: doc(db, 'alunos', normalized.id), docId: normalized.id });
    allTargets.set(`students/${normalized.id}`, { ref: doc(db, 'students', normalized.id), docId: normalized.id });

    try {
      const targetDedupKey = getStudentDeduplicationKey(normalized);
      const normTargetName = normalizeTextForMatch(normalized.name);
      const isJose = isJoseRicardoManeghin(normalized);
      const targetAno = normalized.anoLetivo !== undefined ? Number(normalized.anoLetivo) : 2026;
      const isTargetAvulso = (normalized.tipoContrato || 'regular') === 'avulso';

      const [alunosAllRes, studentsAllRes] = await Promise.allSettled([
        getDocs(collection(db, 'alunos')),
        getDocs(collection(db, 'students')),
      ]);

      const inspectSnap = (res: PromiseSettledResult<any>) => {
        if (res.status !== 'fulfilled' || !res.value || typeof res.value.forEach !== 'function') return;
        res.value.forEach((docSnap: any) => {
          const data = docSnap.data();
          if (!data) return;
          const colId = docSnap.ref.parent.id;
          const pathKey = `${colId}/${docSnap.id}`;
          if (docSnap.id === normalized.id) return;

          const docAno = data.anoLetivo !== undefined ? Number(data.anoLetivo) : 2026;
          if (docAno !== targetAno) return;

          const rawCandidateName = data.name || data.nomeCompleto || data.nome || '';
          const docDedupKey = getStudentDeduplicationKey({ ...data, id: docSnap.id, name: rawCandidateName });
          const rawDocContract = String(data.tipoContrato || 'regular').trim().toLowerCase();
          const isDocAvulso =
            rawDocContract === 'avulso' || rawDocContract === 'temporario' || rawDocContract === 'temporário';

          const sameInternalId = data.id === normalized.id;
          const sameJose = isJose && isJoseRicardoManeghin({ id: docSnap.id, name: rawCandidateName });
          const sameNormNameAndAno =
            Boolean(normTargetName) &&
            normalizeTextForMatch(rawCandidateName) === normTargetName &&
            docAno === targetAno;

          // Isolamento de múltiplos contratos avulsos:
          // - Se o aluno salvo é avulso, só propaga para cópias do mesmo ID ou do mesmo período exato (targetDedupKey).
          // - Para contrato regular, propaga para todas as cópias correspondentes em 'alunos' e 'students' (id ou nome + anoLetivo).
          const shouldSyncShadow = isTargetAvulso
            ? sameInternalId || (isDocAvulso && docDedupKey === targetDedupKey)
            : sameInternalId || (!isDocAvulso && (docDedupKey === targetDedupKey || sameJose || sameNormNameAndAno));

          if (shouldSyncShadow) {
            allTargets.set(pathKey, { ref: docSnap.ref, docId: docSnap.id });
            unmarkStudentAsDeleted(docSnap.id);
          }
        });
      };

      inspectSnap(alunosAllRes);
      inspectSnap(studentsAllRes);
    } catch (discoverErr) {
      console.warn('Aviso ao mapear eventuais cópias duplicadas antes de salvar aluno:', discoverErr);
    }

    const targetList = Array.from(allTargets.values());
    for (let i = 0; i < targetList.length; i += 200) {
      const chunk = targetList.slice(i, i + 200);
      const batch = writeBatch(db);
      chunk.forEach(({ ref, docId }) => {
        batch.set(ref, { ...payload, id: docId }, { merge: true });
      });
      await withWriteTimeout(batch.commit(), 'salvar aluno');
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `alunos/${student.id}`);
    throw error;
  }
}

export async function deleteStudentFromFirestore(
  alunoId: string,
  studentName?: string,
  studentTurma?: string,
  targetMeta?: {
    anoLetivo?: number;
    tipoContrato?: 'regular' | 'avulso';
    dataInicioContrato?: string;
    dataTerminoContrato?: string;
  }
): Promise<{ deletedIds: string[]; count: number }> {
  const cleanId = (alunoId || '').trim();
  let resolvedName = (studentName || '').trim();
  let resolvedTurma = (studentTurma || '').trim();
  let resolvedAno = targetMeta?.anoLetivo;
  let resolvedContract = targetMeta?.tipoContrato;
  let resolvedInicio = targetMeta?.dataInicioContrato;
  let resolvedTermino = targetMeta?.dataTerminoContrato;

  try {
    if (isFirestoreQuotaExceeded) {
      throw new Error('Cota diária do Firestore excedida. Não foi possível excluir o aluno no servidor.');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('Sem conexão com a internet. Não foi possível confirmar a exclusão no Firestore.');
    }
    // 1. Obtém metadados do documento alvo se algum atributo chave (nome, contrato, anoLetivo) ainda não foi informado
    if (cleanId && (!resolvedName || !resolvedContract || resolvedAno === undefined)) {
      try {
        const [snapAlunosDirect, snapStudentsDirect] = await Promise.allSettled([
          getDoc(doc(db, 'alunos', cleanId)),
          getDoc(doc(db, 'students', cleanId)),
        ]);
        const directData =
          (snapAlunosDirect.status === 'fulfilled' && snapAlunosDirect.value.exists() && snapAlunosDirect.value.data()) ||
          (snapStudentsDirect.status === 'fulfilled' && snapStudentsDirect.value.exists() && snapStudentsDirect.value.data()) ||
          null;
        if (directData) {
          if (!resolvedName && (directData.name || directData.nome)) resolvedName = String(directData.name || directData.nome).trim();
          if (!resolvedTurma && directData.turma) resolvedTurma = String(directData.turma).trim();
          if (resolvedAno === undefined && directData.anoLetivo !== undefined) resolvedAno = Number(directData.anoLetivo);
          if (!resolvedContract && directData.tipoContrato) {
            const c = String(directData.tipoContrato).trim().toLowerCase();
            resolvedContract = c === 'avulso' || c === 'temporario' || c === 'temporário' ? 'avulso' : 'regular';
          }
          if (!resolvedInicio && directData.dataInicioContrato) resolvedInicio = String(directData.dataInicioContrato).trim();
          if (!resolvedTermino && directData.dataTerminoContrato) resolvedTermino = String(directData.dataTerminoContrato).trim();
        }
      } catch (err) {
        console.warn('Aviso ao consultar documento para obter dados do aluno:', err);
      }
    }

    // 2. Mapeamento exaustivo de todos os documentos a serem excluídos (coleções 'alunos' e 'students')
    const docRefsToDelete = new Map<string, any>();
    const deletedIds = new Set<string>();
    if (cleanId) {
      deletedIds.add(cleanId);
      docRefsToDelete.set(`alunos/${cleanId}`, doc(db, 'alunos', cleanId));
      docRefsToDelete.set(`students/${cleanId}`, doc(db, 'students', cleanId));
    }

    const normTargetName = normalizeTextForMatch(resolvedName);
    const normTargetTurma = normalizeTurmaForMatch(resolvedTurma);
    const isJose = isJoseRicardoManeghin({ id: cleanId, name: resolvedName });
    const targetIsAvulso = resolvedContract === 'avulso';
    const targetDedupKey = resolvedName
      ? getStudentDeduplicationKey({
          id: cleanId,
          name: resolvedName,
          turma: resolvedTurma,
          anoLetivo: resolvedAno,
          tipoContrato: resolvedContract || 'regular',
          dataInicioContrato: resolvedInicio,
          dataTerminoContrato: resolvedTermino,
        })
      : '';

    const [alunosAllRes, studentsAllRes] = await Promise.allSettled([
      getDocs(collection(db, 'alunos')),
      getDocs(collection(db, 'students')),
    ]);

    const collectDeleteMatches = (res: PromiseSettledResult<any>) => {
      if (res.status !== 'fulfilled' || !res.value || typeof res.value.forEach !== 'function') return;
      res.value.forEach((docSnap: any) => {
        const data = docSnap.data() || {};
        const docInternalId = data.id ? String(data.id).trim() : '';
        const rawDocName = data.name || data.nomeCompleto || data.nome || '';
        const normDocName = normalizeTextForMatch(rawDocName);
        const normDocTurma = normalizeTurmaForMatch(data.turma);
        const docAno = data.anoLetivo !== undefined ? Number(data.anoLetivo) : undefined;
        const anoMatches = resolvedAno === undefined || docAno === undefined || Number(resolvedAno) === docAno;
        const rawDocContract = String(data.tipoContrato || 'regular').trim().toLowerCase();
        const docIsAvulso = rawDocContract === 'avulso' || rawDocContract === 'temporario' || rawDocContract === 'temporário';
        const docDedupKey = getStudentDeduplicationKey({ ...data, id: docSnap.id, name: rawDocName });

        const idMatches = Boolean(cleanId) && (docSnap.id === cleanId || docInternalId === cleanId);
        const joseMatches = isJose && anoMatches && !docIsAvulso && isJoseRicardoManeghin({ id: docSnap.id, name: rawDocName });
        const nameMatches =
          Boolean(normTargetName) &&
          normDocName === normTargetName &&
          (!normTargetTurma || !normDocTurma || normDocTurma === normTargetTurma);

        const secondaryMatches = targetIsAvulso
          ? Boolean(targetDedupKey && docIsAvulso && docDedupKey === targetDedupKey)
          : !docIsAvulso && anoMatches && (joseMatches || nameMatches);

        if (idMatches || secondaryMatches) {
          const colPath = docSnap.ref.parent.id;
          docRefsToDelete.set(`${colPath}/${docSnap.id}`, docSnap.ref);
          deletedIds.add(docSnap.id);
          if (docInternalId) deletedIds.add(docInternalId);
        }
      });
    };

    collectDeleteMatches(alunosAllRes);
    collectDeleteMatches(studentsAllRes);

    // 5. Exclusão em lote (writeBatch) de todos os documentos mapeados
    const refsList = Array.from(docRefsToDelete.values());
    const BATCH_SIZE = 400;
    for (let i = 0; i < refsList.length; i += BATCH_SIZE) {
      const chunk = refsList.slice(i, i + BATCH_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((r) => batch.delete(r));
      await withWriteTimeout(batch.commit(), 'excluir aluno');
    }

    // 6. Atualiza registro de alunos excluídos localmente e na nuvem para propagar em tempo real para todos os aparelhos
    deletedIds.forEach((sid) => {
      markStudentAsDeleted(sid);
      removeStudentFromLocalStorage(sid);
    });
    await addCloudDeletedStudentIds(Array.from(deletedIds));

    return {
      deletedIds: Array.from(deletedIds),
      count: refsList.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `alunos/${cleanId}`);
    throw error;
  }
}

/**
 * Exclui múltiplos alunos em lote diretamente no Firestore (coleções 'alunos' e 'students')
 * e sincroniza as listas de exclusão locais e na nuvem para evitar re-sincronizações indesejadas.
 */
export async function batchDeleteStudentsFromFirestore(
  studentIds: string[]
): Promise<number> {
  const uniqueIds = Array.from(new Set(studentIds.map((id) => (id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  let totalDeleted = 0;
  const BATCH_SIZE = 200;

  for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
    const chunk = uniqueIds.slice(i, i + BATCH_SIZE);
    const batch = writeBatch(db);

    chunk.forEach((id) => {
      batch.delete(doc(db, 'alunos', id));
      batch.delete(doc(db, 'students', id));
    });

    try {
      await batch.commit();
      totalDeleted += chunk.length;
    } catch (err) {
      console.warn('Aviso no commit do batch, executando exclusão com tolerância a falhas:', err);
      for (const id of chunk) {
        try {
          await Promise.allSettled([
            deleteDoc(doc(db, 'alunos', id)),
            deleteDoc(doc(db, 'students', id)),
          ]);
          totalDeleted += 1;
        } catch (innerErr) {
          console.error(`Falha ao excluir individualmente aluno ${id}:`, innerErr);
        }
      }
    }
  }

  // Atualiza marcas de exclusão local, limpa localStorage e propaga para outros dispositivos
  uniqueIds.forEach((id) => {
    markStudentAsDeleted(id);
    removeStudentFromLocalStorage(id);
  });
  await addCloudDeletedStudentIds(uniqueIds);

  return totalDeleted;
}

export async function saveRecordToFirestore(record: AttendanceRecord): Promise<void> {
  const act = (record.activity || 'Rotina').trim();
  const isRotina = act === 'Rotina';
  const specificId = record.id || `${record.studentId}_${act}_${record.date}`;
  const compositeId = `${record.date}_${record.studentId}`;
  const now = new Date();
  const horarioAlteracao = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const statusUpper = record.status ? record.status.toUpperCase() : 'PRESENTE';

  const payload = {
    id: specificId,
    studentId: record.studentId,
    date: record.date,
    data: record.date, // Sincroniza campo 'data' para filtros where('data', '==', hoje)
    dataSelecionada: record.date,
    weekNumber: record.weekNumber,
    year: record.year,
    activity: act,
    modalidade: act,
    tipo: (record as any).tipo || act, // Sincroniza tipo ('ROTINA' / Oficina) para consultas estritas
    turma: record.turma,
    status: record.status,
    statusUpper,
    horarioAlteracao,
    exitTime: record.exitTime || '',
    equipmentMissingDetails: record.equipmentMissingDetails || '',
    observation: record.observation || '',
    instructorId: record.instructorId || '',
    instructorName: record.instructorName || '',
    timeSlot: record.timeSlot || '',
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    const batch = writeBatch(db);
    // Grava o documento específico da modalidade em attendanceRecords
    batch.set(doc(db, 'attendanceRecords', specificId), payload, { merge: true });

    if (!isRotina) {
      // Extracurricular: grava apenas na chave específica da modalidade, NUNCA sobrepondo a Rotina
      batch.set(doc(db, 'attendance', specificId), payload, { merge: true });
    } else {
      // Rotina: grava também no documento composto diário attendance/${date}_${studentId}
      batch.set(doc(db, 'attendance', compositeId), { ...payload, id: compositeId }, { merge: true });
      batch.set(doc(db, 'attendanceRecords', compositeId), { ...payload, id: compositeId }, { merge: true });
    }
    await batch.commit();

    // Remove from outbox if it was previously queued
    removeFromAttendanceOutbox(record.id);
    removeFromAttendanceOutbox(specificId);
    if (isRotina) {
      removeFromAttendanceOutbox(compositeId);
    }
  } catch (error) {
    // If offline or network error, save to local outbox queue to be processed automatically on reconnect
    addToAttendanceOutbox({
      type: 'SET',
      record,
      recordId: record.id,
    });
    handleFirestoreError(error, OperationType.WRITE, `attendance/${compositeId}`);
    throw error;
  }
}

export async function deleteAttendanceRecordFromFirestore(recordId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'attendanceRecords', recordId));
    batch.delete(doc(db, 'attendance', recordId));
    await batch.commit();
    removeFromAttendanceOutbox(recordId);
  } catch (error) {
    addToAttendanceOutbox({
      type: 'DELETE',
      recordId,
    });
    handleFirestoreError(error, OperationType.DELETE, `attendanceRecords/${recordId}`);
    throw error;
  }
}

export async function batchSaveRecordsToFirestore(records: AttendanceRecord[]): Promise<void> {
  if (!records || records.length === 0) return;
  const now = new Date();
  const horarioAlteracao = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  try {
    const CHUNK_SIZE = 150;
    for (let i = 0; i < records.length; i += CHUNK_SIZE) {
      const chunk = records.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const record of chunk) {
        const compositeId = `${record.date}_${record.studentId}`;
        const statusUpper = record.status ? record.status.toUpperCase() : 'PRESENTE';
        const docPayload = {
          id: compositeId,
          studentId: record.studentId,
          date: record.date,
          data: record.date,
          dataSelecionada: record.date,
          weekNumber: record.weekNumber,
          year: record.year,
          activity: record.activity,
          modalidade: record.activity,
          tipo: (record as any).tipo || record.activity,
          turma: record.turma,
          status: record.status,
          statusUpper,
          horarioAlteracao,
          exitTime: record.exitTime || '',
          equipmentMissingDetails: record.equipmentMissingDetails || '',
          observation: record.observation || '',
          instructorId: record.instructorId || '',
          instructorName: record.instructorName || '',
          timeSlot: record.timeSlot || '',
          createdAt: record.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        batch.set(doc(db, 'attendance', compositeId), docPayload, { merge: true });
        batch.set(doc(db, 'attendanceRecords', compositeId), docPayload, { merge: true });
        if (record.id && record.id !== compositeId) {
          batch.set(doc(db, 'attendanceRecords', record.id), { ...docPayload, id: record.id }, { merge: true });
        }
      }
      await batch.commit();
      chunk.forEach((r) => {
        removeFromAttendanceOutbox(r.id);
        removeFromAttendanceOutbox(`${r.date}_${r.studentId}`);
      });
    }
  } catch (error) {
    records.forEach((record) => {
      addToAttendanceOutbox({
        type: 'SET',
        record,
        recordId: record.id,
      });
    });
    handleFirestoreError(error, OperationType.WRITE, 'attendance/batchSave');
    throw error;
  }
}

export async function batchDeleteAttendanceRecordsFromFirestore(recordIds: string[]): Promise<void> {
  if (!recordIds || recordIds.length === 0) return;
  try {
    const CHUNK_SIZE = 250;
    for (let i = 0; i < recordIds.length; i += CHUNK_SIZE) {
      const chunk = recordIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'attendanceRecords', id));
        batch.delete(doc(db, 'attendance', id));
      }
      await batch.commit();
      chunk.forEach((id) => removeFromAttendanceOutbox(id));
    }
  } catch (error) {
    recordIds.forEach((recordId) => {
      addToAttendanceOutbox({
        type: 'DELETE',
        recordId,
      });
    });
    handleFirestoreError(error, OperationType.DELETE, 'attendanceRecords/batchDelete');
    throw error;
  }
}

/**
 * Exclui do Firestore todas as marcações de frequência (presença, falta, saída antecipada e sem equipamento)
 * dos alunos especificados em determinada data, retornando o status de cada aluno para 'Pendente'.
 * Realiza varredura tanto de IDs determinísticos quanto de documentos gravados na coleção 'attendanceRecords'.
 */
export async function deleteAttendanceRecordsForStudentsOnDate(
  studentIds: string[],
  date: string,
  activity?: string
): Promise<string[]> {
  if (!studentIds || studentIds.length === 0 || !date) return [];
  const studentIdSet = new Set(studentIds);
  const idsToDelete = new Set<string>();

  // 1. Gera chaves determinísticas conhecidas para garantir limpeza instantânea
  studentIds.forEach((sid) => {
    if (!activity || activity === 'TODAS' || activity === 'Rotina') {
      idsToDelete.add(`${date}_${sid}`);
      idsToDelete.add(`${sid}_Rotina_${date}`);
    }
    if (!activity || activity === 'TODAS') {
      ['Rotina', 'Reforço', ...OFFICIAL_ROLL_CALL_MODALITIES].forEach((act) => {
        idsToDelete.add(`${sid}_${act}_${date}`);
      });
    } else if (activity !== 'Rotina') {
      idsToDelete.add(`${sid}_${activity}_${date}`);
    }
  });

  // 2. Consulta Firestore nas coleções attendance e attendanceRecords para capturar qualquer documento existente
  try {
    const [snapRecords, snapAttendance] = await Promise.allSettled([
      getDocs(query(collection(db, 'attendanceRecords'), or(where('data', '==', date), where('date', '==', date)))),
      getDocs(query(collection(db, 'attendance'), or(where('data', '==', date), where('date', '==', date)))),
    ]);

    if (snapRecords.status === 'fulfilled') {
      snapRecords.value.docs.forEach((d) => {
        const data = d.data();
        if (studentIdSet.has(data.studentId)) {
          if (!activity || activity === 'TODAS' || data.activity === activity) {
            idsToDelete.add(d.id);
          }
        }
      });
    }

    if (snapAttendance.status === 'fulfilled') {
      snapAttendance.value.docs.forEach((d) => {
        const data = d.data();
        if (studentIdSet.has(data.studentId)) {
          if (!activity || activity === 'TODAS' || data.activity === activity) {
            idsToDelete.add(d.id);
          }
        }
      });
    }
  } catch (err) {
    console.warn('Aviso ao consultar attendance/attendanceRecords para exclusão no Firestore:', err);
  }

  // 3. Executa exclusão em lote atômica no Firestore em ambas as coleções
  const idList = Array.from(idsToDelete);
  await batchDeleteAttendanceRecordsFromFirestore(idList);
  return idList;
}

let isNetworkDisabled = false;

export async function disconnectFirestore(): Promise<boolean> {
  try {
    await disableNetwork(db);
    isNetworkDisabled = true;
    return true;
  } catch {
    return false;
  }
}

export async function reconnectFirestore(force = false): Promise<boolean> {
  // Se a cota estiver confirmada como excedida e não for forçada pelo usuário,
  // manter a rede desativada para evitar ciclo de backoff contínuo no console
  if (isFirestoreQuotaExceeded && !force) {
    return false;
  }
  if (!isNetworkDisabled && !force) {
    // Network is already active and healthy; do not reset active write streams
    return true;
  }
  try {
    if (force) {
      try {
        await disableNetwork(db);
      } catch {}
    }
    await enableNetwork(db);
    isNetworkDisabled = false;
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code;
    if (code === 'resource-exhausted' || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource-exhausted')) {
      setFirestoreQuotaExceeded();
    } else {
      console.warn('Notice while enabling Firestore network:', err);
    }
    return false;
  }
}

let isProcessingOutbox = false;
export async function processAttendanceOutbox(): Promise<number> {
  if (isFirestoreQuotaExceeded) return 0;
  if (isProcessingOutbox) return 0;
  const outboxItems = getAttendanceOutbox();
  if (!outboxItems || outboxItems.length === 0) return 0;

  isProcessingOutbox = true;
  let processedCount = 0;

  try {
    for (const item of outboxItems) {
      if (item.type === 'SET' && item.record) {
        const docRef = doc(db, 'attendanceRecords', item.record.id);
        await setDoc(docRef, {
          id: item.record.id,
          studentId: item.record.studentId,
          date: item.record.date,
          data: item.record.date, // Sincroniza campo 'data' para filtros where('data', '==', hoje)
          weekNumber: item.record.weekNumber,
          year: item.record.year,
          activity: item.record.activity,
          turma: item.record.turma,
          status: item.record.status,
          exitTime: item.record.exitTime || '',
          equipmentMissingDetails: item.record.equipmentMissingDetails || '',
          observation: item.record.observation || '',
          createdAt: item.record.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }, { merge: true });
        removeFromAttendanceOutbox(item.record.id);
        processedCount++;
      } else if (item.type === 'DELETE' && item.recordId) {
        const docRef = doc(db, 'attendanceRecords', item.recordId);
        await deleteDoc(docRef);
        removeFromAttendanceOutbox(item.recordId);
        processedCount++;
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string })?.code;
    if (code === 'resource-exhausted' || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('resource-exhausted')) {
      setFirestoreQuotaExceeded();
    }
    console.warn('Erro ao processar outbox de frequência (retentando depois):', e);
  } finally {
    isProcessingOutbox = false;
  }

  return processedCount;
}

// Global online listener for automatic outbox flush
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (!isFirestoreQuotaExceeded) {
      if (getAttendanceOutbox().length > 0) {
        processAttendanceOutbox().catch(() => {});
      }
      if (getSemanarioOutbox().length > 0) {
        processSemanarioOutbox().catch(() => {});
      }
    }
  });
  // Periodic background check every 20 seconds (only if pending items exist and quota is not exceeded)
  setInterval(() => {
    if (navigator.onLine && !isFirestoreQuotaExceeded) {
      if (getAttendanceOutbox().length > 0) {
        processAttendanceOutbox().catch(() => {});
      }
      if (getSemanarioOutbox().length > 0) {
        processSemanarioOutbox().catch(() => {});
      }
    }
  }, 20000);
}

export async function saveTurmaToFirestore(turmaName: string) {
  try {
    const safeId = turmaName.replace(/\s+/g, '_').toLowerCase();
    const docRef = doc(db, 'turmas', safeId);
    await setDoc(docRef, {
      id: safeId,
      name: turmaName,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `turmas/${turmaName}`);
    throw error;
  }
}

export async function deleteTurmaFromFirestore(turmaName: string) {
  try {
    const norm = (turmaName || '').toLowerCase();
    if (norm.includes('mini') && norm.includes('maternal')) {
      console.warn('[firebase] Turma do Mini Maternal 2026 é oficial e protegida contra exclusão.');
      return;
    }
    const safeId = turmaName.replace(/\s+/g, '_').toLowerCase();
    const docRef = doc(db, 'turmas', safeId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `turmas/${turmaName}`);
    throw error;
  }
}

export async function seedInitialDataToFirestore(
  students: Student[],
  records: AttendanceRecord[],
  turmas: string[]
) {
  try {
    const CHUNK_SIZE = 250;
    // Chunk turmas
    for (let i = 0; i < turmas.length; i += CHUNK_SIZE) {
      const chunk = turmas.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const t of chunk) {
        const safeId = t.replace(/\s+/g, '_').toLowerCase();
        batch.set(doc(db, 'turmas', safeId), { id: safeId, name: t });
      }
      await batch.commit();
    }
    // Chunk students
    for (let i = 0; i < students.length; i += CHUNK_SIZE) {
      const chunk = students.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const s of chunk) {
        const normalized = normalizeStudent(s);
        batch.set(doc(db, 'students', normalized.id), {
          id: normalized.id,
          name: normalized.name,
          turma: normalized.turma,
          activities: normalized.activities,
          diasFrequencia: normalized.diasFrequencia,
          horariosSaida: normalized.horariosSaida || {},
          status: normalized.status || 'ativo',
          statusMatricula: normalized.statusMatricula || normalized.status || 'ativo',
          inactivationDate: normalized.inactivationDate || '',
          inactivationReason: normalized.inactivationReason || '',
          notes: normalized.notes || '',
        });
      }
      await batch.commit();
    }
    // Chunk records
    for (let i = 0; i < records.length; i += CHUNK_SIZE) {
      const chunk = records.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const r of chunk) {
        batch.set(doc(db, 'attendanceRecords', r.id), {
          id: r.id,
          studentId: r.studentId,
          date: r.date,
          data: r.date, // Sincroniza campo 'data' para filtros where('data', '==', hoje)
          weekNumber: r.weekNumber,
          year: r.year,
          activity: r.activity,
          turma: r.turma,
          status: r.status,
          exitTime: r.exitTime || '',
          equipmentMissingDetails: r.equipmentMissingDetails || '',
          observation: r.observation || '',
          createdAt: r.createdAt,
        });
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error seeding initial data to Firestore:', error);
  }
}

export const DEFAULT_STUDENTS_LIST: Student[] = INITIAL_STUDENTS;

/**
 * Script de inicialização (seed) automático para popular o Firestore com a lista padrão
 * de alunos, turmas e usuários administradores, além dos registros de presença para hoje,
 * garantindo que os contadores deixem de ficar em zero.
 */
export async function seedDefaultSchoolData(force = false): Promise<{
  success: boolean;
  studentCount: number;
  userCount: number;
  recordCount: number;
}> {
  try {
    // 1. Forçar conexão à rede do Firestore e limpar flag de cota
    await reconnectFirestore(true);
    clearFirestoreQuotaExceeded();

    const hoje = new Date().toISOString().split('T')[0];
    const d = new Date();
    const onejan = new Date(d.getFullYear(), 0, 1);
    const weekNumber = Math.ceil((((d.getTime() - onejan.getTime()) / 86400000) + onejan.getDay() + 1) / 7);
    const year = d.getFullYear();

    // 2. Turmas
    const turmasBatch = writeBatch(db);
    TURMAS_LIST.forEach((t) => {
      const safeId = t.replace(/\s+/g, '_').toLowerCase();
      turmasBatch.set(doc(db, 'turmas', safeId), { id: safeId, name: t }, { merge: true });
    });
    await turmasBatch.commit();
    saveTurmas(TURMAS_LIST);

    // 3. Usuários Administradores e Equipe
    const adminUsersList: UserProfile[] = PRESET_USERS.filter((u) => !isPurgedUser(u));

    const usersBatch = writeBatch(db);
    adminUsersList.forEach((u) => {
      usersBatch.set(doc(db, 'users', u.id), u, { merge: true });
      usersBatch.set(doc(db, 'usuarios', u.id), u, { merge: true });
    });
    await usersBatch.commit();
    saveLocalUsersList(adminUsersList);

    // 4. Lista Padrão de Alunos (students e alunos)
    const studentsToSeed = INITIAL_STUDENTS.map((s) => normalizeStudent(s));
    const CHUNK_SIZE = 200;
    for (let i = 0; i < studentsToSeed.length; i += CHUNK_SIZE) {
      const chunk = studentsToSeed.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const s of chunk) {
        const payload = {
          id: s.id,
          name: s.name,
          turma: s.turma,
          activities: s.activities,
          diasFrequencia: s.diasFrequencia,
          horariosSaida: s.horariosSaida || {},
          status: s.status || 'ativo',
          statusMatricula: s.statusMatricula || s.status || 'ativo',
          tipoContrato: s.tipoContrato || 'regular',
          inactivationDate: s.inactivationDate || '',
          inactivationReason: s.inactivationReason || '',
          notes: s.notes || '',
        };
        batch.set(doc(db, 'students', s.id), payload, { merge: true });
        batch.set(doc(db, 'alunos', s.id), payload, { merge: true });
      }
      await batch.commit();
    }
    saveStudents(studentsToSeed);

    // 5. Registros de Presença de Hoje (para que os contadores deixem de ficar em zero)
    const todayRecords: AttendanceRecord[] = studentsToSeed.map((s, idx) => {
      let status: AttendanceStatus = 'presente';
      let observation: string | undefined = undefined;

      // Distribuição realística: ~45 presentes, 4 faltas
      if (idx === 1 || idx === 22 || idx === 39) {
        status = 'falta';
      } else if (idx === 33) {
        status = 'falta';
        observation = 'Atestado médico';
      }

      return {
        id: `${s.id}_Rotina_${hoje}`,
        studentId: s.id,
        date: hoje,
        data: hoje,
        weekNumber,
        year,
        activity: 'Rotina',
        turma: s.turma,
        status,
        observation,
        createdAt: new Date().toISOString(),
      };
    });

    for (let i = 0; i < todayRecords.length; i += CHUNK_SIZE) {
      const chunk = todayRecords.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const r of chunk) {
        batch.set(
          doc(db, 'attendanceRecords', r.id),
          {
            id: r.id,
            studentId: r.studentId,
            date: r.date,
            data: r.date,
            weekNumber: r.weekNumber,
            year: r.year,
            activity: r.activity,
            turma: r.turma,
            status: r.status,
            observation: r.observation || '',
            createdAt: r.createdAt,
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
    saveAttendanceRecords(todayRecords);

    clearFirestoreQuotaExceeded();
    return {
      success: true,
      studentCount: studentsToSeed.length,
      userCount: adminUsersList.length,
      recordCount: todayRecords.length,
    };
  } catch (error) {
    console.error('Erro no seedDefaultSchoolData:', error);
    return { success: false, studentCount: 0, userCount: 0, recordCount: 0 };
  }
}

export function subscribeToSchedules(callback: (schedules: ScheduleBlock[]) => void) {
  const collectionRef = collection(db, 'schedules');
  return onSnapshot(
    collectionRef,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const schedulesList: ScheduleBlock[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.id && data.turma && data.dayOfWeek && data.startTime && data.endTime && data.activityId) {
          schedulesList.push({
            id: data.id,
            turma: data.turma,
            dayOfWeek: data.dayOfWeek,
            startTime: data.startTime,
            endTime: data.endTime,
            activityId: data.activityId,
            location: data.location || '',
            guidelines: data.guidelines || '',
            createdAt: data.createdAt || new Date().toISOString(),
            updatedAt: data.updatedAt || new Date().toISOString(),
          });
        }
      });
      callback(schedulesList);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'schedules');
    }
  );
}

export async function saveScheduleBlockToFirestore(schedule: ScheduleBlock) {
  try {
    const docRef = doc(db, 'schedules', schedule.id);
    await setDoc(docRef, {
      id: schedule.id,
      turma: schedule.turma,
      dayOfWeek: schedule.dayOfWeek,
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      activityId: schedule.activityId,
      location: schedule.location || '',
      guidelines: schedule.guidelines || '',
      createdAt: schedule.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `schedules/${schedule.id}`);
    throw error;
  }
}

export async function deleteScheduleBlockFromFirestore(scheduleId: string) {
  try {
    const docRef = doc(db, 'schedules', scheduleId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `schedules/${scheduleId}`);
    throw error;
  }
}

export async function batchSyncSchedulesToFirestore(
  newOrUpdatedBlocks: ScheduleBlock[],
  deletedIds: string[] = []
) {
  try {
    const CHUNK_SIZE = 250;
    // Process deletions in chunks
    for (let i = 0; i < deletedIds.length; i += CHUNK_SIZE) {
      const chunk = deletedIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'schedules', id));
      }
      await batch.commit();
    }

    // Process sets in chunks
    for (let i = 0; i < newOrUpdatedBlocks.length; i += CHUNK_SIZE) {
      const chunk = newOrUpdatedBlocks.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const docRef = doc(db, 'schedules', item.id);
        batch.set(docRef, {
          id: item.id,
          turma: item.turma,
          dayOfWeek: item.dayOfWeek,
          startTime: item.startTime,
          endTime: item.endTime,
          activityId: item.activityId,
          location: item.location || '',
          guidelines: item.guidelines || '',
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: item.updatedAt || new Date().toISOString(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error batch syncing schedules to Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, 'schedules/batchSync');
    throw error;
  }
}

export async function saveAllSchedulesToFirestore(schedules: ScheduleBlock[]) {
  try {
    const CHUNK_SIZE = 250;
    for (let i = 0; i < schedules.length; i += CHUNK_SIZE) {
      const chunk = schedules.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const docRef = doc(db, 'schedules', item.id);
        batch.set(docRef, {
          id: item.id,
          turma: item.turma,
          dayOfWeek: item.dayOfWeek,
          startTime: item.startTime,
          endTime: item.endTime,
          activityId: item.activityId,
          location: item.location || '',
          guidelines: item.guidelines || '',
          createdAt: item.createdAt || new Date().toISOString(),
          updatedAt: item.updatedAt || new Date().toISOString(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error saving all schedules to Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, 'schedules/saveAll');
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Holidays & Recess Management in Firestore
// ---------------------------------------------------------------------------

export function subscribeHolidays(callback: (holidays: HolidayItem[]) => void) {
  const holidaysCollection = collection(db, 'holidays');
  return onSnapshot(
    holidaysCollection,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const holidayList: HolidayItem[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data && (docSnap.id || data.id) && data.date && data.name) {
          const parsedYear = parseInt(String(data.date).slice(0, 4), 10);
          holidayList.push({
            id: docSnap.id || data.id,
            ano: typeof data.ano === 'number' && !isNaN(data.ano) ? data.ano : (!isNaN(parsedYear) ? parsedYear : undefined),
            date: data.date,
            endDate: data.endDate || data.date,
            name: data.name,
            type: data.type === 'feriado' ? 'feriado' : 'recesso',
            description: data.description || '',
            createdAt: data.createdAt || new Date().toISOString(),
            updatedAt: data.updatedAt || new Date().toISOString(),
          });
        }
      });
      // Sort by date ascending
      holidayList.sort((a, b) => a.date.localeCompare(b.date));
      callback(holidayList);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'holidays');
    }
  );
}

export async function saveHolidayToFirestore(holiday: HolidayItem) {
  try {
    const docRef = doc(db, 'holidays', holiday.id);
    const derivedYear =
      typeof holiday.ano === 'number' && !isNaN(holiday.ano)
        ? holiday.ano
        : parseInt(String(holiday.date || '').slice(0, 4), 10);
    await setDoc(docRef, {
      id: holiday.id,
      ...( !isNaN(derivedYear) ? { ano: derivedYear } : {} ),
      date: holiday.date,
      endDate: holiday.endDate || holiday.date,
      name: holiday.name,
      type: holiday.type,
      description: holiday.description || '',
      createdAt: holiday.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `holidays/${holiday.id}`);
    throw error;
  }
}

export async function deleteHolidayFromFirestore(holidayId: string) {
  try {
    const docRef = doc(db, 'holidays', holidayId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `holidays/${holidayId}`);
    throw error;
  }
}

export async function batchDeleteHolidaysFromFirestore(holidayIds: string[]) {
  if (!holidayIds || holidayIds.length === 0) return;
  try {
    const uniqueIds = Array.from(new Set(holidayIds.filter(Boolean)));
    const CHUNK_SIZE = 250;
    for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const holidayId of chunk) {
        const docRef = doc(db, 'holidays', holidayId);
        batch.delete(docRef);
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error batch deleting holidays from Firestore:', error);
    handleFirestoreError(error, OperationType.DELETE, 'holidays/batch');
    throw error;
  }
}

export async function batchSaveHolidaysToFirestore(holidays: HolidayItem[]) {
  if (!holidays || holidays.length === 0) return;
  try {
    const CHUNK_SIZE = 250;
    for (let i = 0; i < holidays.length; i += CHUNK_SIZE) {
      const chunk = holidays.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const h of chunk) {
        const docRef = doc(db, 'holidays', h.id);
        const derivedYear =
          typeof h.ano === 'number' && !isNaN(h.ano)
            ? h.ano
            : parseInt(String(h.date || '').slice(0, 4), 10);
        batch.set(docRef, {
          id: h.id,
          ...( !isNaN(derivedYear) ? { ano: derivedYear } : {} ),
          date: h.date,
          endDate: h.endDate || h.date,
          name: h.name,
          type: h.type,
          description: h.description || '',
          createdAt: h.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error batch saving holidays to Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, 'holidays/batch');
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Livro Ponto: Daily Punch Records & Monthly Closings in Firestore
// ---------------------------------------------------------------------------

export function subscribePontoRecords(callback: (records: PontoRecord[]) => void) {
  const pontoCollection = collection(db, 'pontoRecords');
  return onSnapshot(
    pontoCollection,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const recordList: PontoRecord[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data && data.id && data.userId && data.date) {
          recordList.push({
            id: data.id,
            userId: data.userId,
            userName: data.userName || '',
            date: data.date,
            monthKey: data.monthKey || data.date.substring(0, 7),
            dayNumber: data.dayNumber || Number(data.date.split('-')[2]) || 1,
            entry1: data.entry1 || '',
            exit1: data.exit1 || '',
            entry2: data.entry2 || '',
            exit2: data.exit2 || '',
            status: data.status || 'normal',
            manualOverride: !!data.manualOverride,
            note: data.note || '',
            extraMinutes: data.extraMinutes || 0,
            missingMinutes: data.missingMinutes || 0,
            latitude: typeof data.latitude === 'number' ? data.latitude : undefined,
            longitude: typeof data.longitude === 'number' ? data.longitude : undefined,
            distanceMeters: typeof data.distanceMeters === 'number' ? data.distanceMeters : undefined,
            geofenceValidated: typeof data.geofenceValidated === 'boolean' ? data.geofenceValidated : undefined,
            wifiValidated: typeof data.wifiValidated === 'boolean' ? data.wifiValidated : undefined,
            networkName: data.networkName || undefined,
            clientIp: data.clientIp || undefined,
            locationId: data.locationId || undefined,
            locationName: data.locationName || undefined,
            createdAt: data.createdAt || new Date().toISOString(),
            updatedAt: data.updatedAt || new Date().toISOString(),
            updatedBy: data.updatedBy || '',
          });
        }
      });
      // In-memory delivery: strictly avoid write mutations back into Firestore inside snapshot handlers
      callback(recordList);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'pontoRecords');
    }
  );
}

export async function savePontoRecordToFirestore(record: PontoRecord) {
  try {
    const docRef = doc(db, 'pontoRecords', record.id);
    await setDoc(
      docRef,
      {
        id: record.id,
        userId: record.userId,
        userName: record.userName || '',
        date: record.date,
        monthKey: record.monthKey || record.date.substring(0, 7),
        dayNumber: record.dayNumber || Number(record.date.split('-')[2]) || 1,
        entry1: record.entry1 || record.entrada_1 || '',
        exit1: record.exit1 || record.saida_1 || '',
        entry2: record.entry2 || record.entrada_2 || '',
        exit2: record.exit2 || record.saida_2 || '',
        entrada_1: record.entry1 || record.entrada_1 || '',
        saida_1: record.exit1 || record.saida_1 || '',
        entrada_2: record.entry2 || record.entrada_2 || '',
        saida_2: record.exit2 || record.saida_2 || '',
        status: record.status || 'normal',
        manualOverride: !!record.manualOverride,
        note: record.note || '',
        extraMinutes: record.extraMinutes || 0,
        missingMinutes: record.missingMinutes || 0,
        ...(typeof record.latitude === 'number' ? { latitude: record.latitude } : {}),
        ...(typeof record.longitude === 'number' ? { longitude: record.longitude } : {}),
        ...(typeof record.distanceMeters === 'number' ? { distanceMeters: record.distanceMeters } : {}),
        ...(typeof record.geofenceValidated === 'boolean' ? { geofenceValidated: record.geofenceValidated } : {}),
        ...(typeof record.wifiValidated === 'boolean' ? { wifiValidated: record.wifiValidated } : {}),
        ...(record.networkName ? { networkName: record.networkName } : {}),
        ...(record.clientIp ? { clientIp: record.clientIp } : {}),
        ...(record.locationId ? { locationId: record.locationId } : {}),
        ...(record.locationName ? { locationName: record.locationName } : {}),
        createdAt: record.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        updatedBy: record.updatedBy || '',
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pontoRecords/${record.id}`);
    throw error;
  }
}

export async function batchSavePontoRecordsToFirestore(records: PontoRecord[]) {
  if (!records || records.length === 0) return;
  try {
    const CHUNK_SIZE = 250;
    for (let i = 0; i < records.length; i += CHUNK_SIZE) {
      const chunk = records.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const record of chunk) {
        const docRef = doc(db, 'pontoRecords', record.id);
        batch.set(
          docRef,
          {
            id: record.id,
            userId: record.userId,
            userName: record.userName || '',
            date: record.date,
            monthKey: record.monthKey || record.date.substring(0, 7),
            dayNumber: record.dayNumber || Number(record.date.split('-')[2]) || 1,
            entry1: record.entry1 || record.entrada_1 || '',
            exit1: record.exit1 || record.saida_1 || '',
            entry2: record.entry2 || record.entrada_2 || '',
            exit2: record.exit2 || record.saida_2 || '',
            entrada_1: record.entry1 || record.entrada_1 || '',
            saida_1: record.exit1 || record.saida_1 || '',
            entrada_2: record.entry2 || record.entrada_2 || '',
            saida_2: record.exit2 || record.saida_2 || '',
            status: record.status || 'normal',
            manualOverride: !!record.manualOverride,
            note: record.note || '',
            extraMinutes: record.extraMinutes || 0,
            missingMinutes: record.missingMinutes || 0,
            ...(typeof record.latitude === 'number' ? { latitude: record.latitude } : {}),
            ...(typeof record.longitude === 'number' ? { longitude: record.longitude } : {}),
            ...(typeof record.distanceMeters === 'number' ? { distanceMeters: record.distanceMeters } : {}),
            ...(typeof record.geofenceValidated === 'boolean' ? { geofenceValidated: record.geofenceValidated } : {}),
            ...(record.locationId ? { locationId: record.locationId } : {}),
            ...(record.locationName ? { locationName: record.locationName } : {}),
            createdAt: record.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            updatedBy: record.updatedBy || '',
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
  } catch (error) {
    console.error('Error batch saving ponto records:', error);
    handleFirestoreError(error, OperationType.WRITE, 'pontoRecords/batch');
    throw error;
  }
}

export function subscribePontoClosings(callback: (closings: PontoMonthClosing[]) => void) {
  const closingsCollection = collection(db, 'pontoClosings');
  return onSnapshot(
    closingsCollection,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const closingList: PontoMonthClosing[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data && data.id && data.userId && data.monthKey) {
          closingList.push({
            id: data.id,
            userId: data.userId,
            userName: data.userName || '',
            userCargo: data.userCargo || 'Estagiária',
            monthKey: data.monthKey,
            year: data.year || Number(data.monthKey.split('-')[0]),
            month: data.month || Number(data.monthKey.split('-')[1]),
            baseSalary: data.baseSalary !== undefined && data.baseSalary !== null && !isNaN(Number(data.baseSalary)) ? Number(data.baseSalary) : 1200,
            regimeTrabalho: data.regimeTrabalho || 'mensalista',
            valorHoraAula: data.valorHoraAula !== undefined ? Number(data.valorHoraAula) : undefined,
            duracaoAulaMinutos: data.duracaoAulaMinutos !== undefined ? Number(data.duracaoAulaMinutos) : 50,
            totalAulas: data.totalAulas !== undefined ? Number(data.totalAulas) : undefined,
            salarioAulas: data.salarioAulas !== undefined ? Number(data.salarioAulas) : undefined,
            horaAtividade: data.horaAtividade !== undefined ? Number(data.horaAtividade) : undefined,
            dsr: data.dsr !== undefined ? Number(data.dsr) : undefined,
            divisorHours: data.divisorHours !== undefined ? Number(data.divisorHours) : 220,
            divisorDays: Number(data.divisorDays) || 30,
            hourlyRate: data.hourlyRate !== undefined ? Number(data.hourlyRate) : undefined,
            ajudaDeCusto: data.ajudaDeCusto !== undefined ? Number(data.ajudaDeCusto) : 0,
            extraHoursRateMultiplier: data.extraHoursRateMultiplier !== undefined ? Number(data.extraHoursRateMultiplier) : 1.5,
            contractDailyHours: Number(data.contractDailyHours) || 6,
            contractDailyMinutes: data.contractDailyMinutes !== undefined ? Number(data.contractDailyMinutes) : undefined,
            contractDailyHoursFormatted: data.contractDailyHoursFormatted || undefined,
            contractSchedule: data.contractSchedule || '11:40 - 17:40',
            workShiftType: data.workShiftType || undefined,
            companyName: data.companyName || 'GADAL - Gestão e Apoio',
            institutionName: data.institutionName || 'Instituto Educacional Crescer',
            pixKey: data.pixKey || '',
            unjustifiedAbsencesCount: Number(data.unjustifiedAbsencesCount) || 0,
            unjustifiedAbsencesDiscount: Number(data.unjustifiedAbsencesDiscount) || 0,
            missingMinutesTotal: Number(data.missingMinutesTotal) || 0,
            missingHoursDiscount: Number(data.missingHoursDiscount) || 0,
            extraMinutesTotal: Number(data.extraMinutesTotal) || 0,
            extraHoursAmount: Number(data.extraHoursAmount) || 0,
            manualAddition: Number(data.manualAddition) || 0,
            manualAdditionNote: data.manualAdditionNote || '',
            manualDiscount: Number(data.manualDiscount) || 0,
            manualDiscountNote: data.manualDiscountNote || '',
            netTotal: Number(data.netTotal) || 0,
            isClosed: !!data.isClosed,
            closedAt: data.closedAt || '',
            closedBy: data.closedBy || '',
            unlockedAt: data.unlockedAt || '',
            unlockedBy: data.unlockedBy || '',
            auditHistory: Array.isArray(data.auditHistory) ? data.auditHistory : [],
            signedDigitally: !!data.signedDigitally,
            signedAt: data.signedAt || '',
            signedBy: data.signedBy || '',
            digitalSignatureHash: data.digitalSignatureHash || '',
            notes: data.notes || '',
            createdAt: data.createdAt || new Date().toISOString(),
            updatedAt: data.updatedAt || new Date().toISOString(),
          });
        }
      });
      callback(closingList);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'pontoClosings');
    }
  );
}

export async function savePontoClosingToFirestore(closing: PontoMonthClosing) {
  try {
    const docRef = doc(db, 'pontoClosings', closing.id);
    await setDoc(
      docRef,
      {
        id: closing.id,
        userId: closing.userId,
        userName: closing.userName || '',
        userCargo: closing.userCargo || 'Estagiária',
        monthKey: closing.monthKey,
        year: closing.year,
        month: closing.month,
        baseSalary: closing.baseSalary !== undefined && closing.baseSalary !== null && !isNaN(Number(closing.baseSalary)) ? Number(closing.baseSalary) : 1200,
        regimeTrabalho: closing.regimeTrabalho || 'mensalista',
        valorHoraAula: closing.valorHoraAula !== undefined ? Number(closing.valorHoraAula) : null,
        duracaoAulaMinutos: closing.duracaoAulaMinutos !== undefined ? Number(closing.duracaoAulaMinutos) : 50,
        totalAulas: closing.totalAulas !== undefined ? Number(closing.totalAulas) : null,
        salarioAulas: closing.salarioAulas !== undefined ? Number(closing.salarioAulas) : null,
        horaAtividade: closing.horaAtividade !== undefined ? Number(closing.horaAtividade) : null,
        dsr: closing.dsr !== undefined ? Number(closing.dsr) : null,
        divisorHours: closing.divisorHours !== undefined ? Number(closing.divisorHours) : 220,
        divisorDays: Number(closing.divisorDays) || 30,
        hourlyRate: closing.hourlyRate !== undefined ? Number(closing.hourlyRate) : (closing.baseSalary ? Number((closing.baseSalary / 220).toFixed(4)) : 0),
        ajudaDeCusto: closing.ajudaDeCusto !== undefined ? Number(closing.ajudaDeCusto) : 0,
        extraHoursRateMultiplier: closing.extraHoursRateMultiplier !== undefined ? Number(closing.extraHoursRateMultiplier) : 1.5,
        contractDailyHours: Number(closing.contractDailyHours) || 6,
        contractDailyMinutes: closing.contractDailyMinutes !== undefined ? Number(closing.contractDailyMinutes) : null,
        contractDailyHoursFormatted: closing.contractDailyHoursFormatted || null,
        contractSchedule: closing.contractSchedule || '11:40 - 17:40',
        workShiftType: closing.workShiftType || 'continua_6h',
        companyName: closing.companyName || 'GADAL - Gestão e Apoio',
        institutionName: closing.institutionName || 'Instituto Educacional Crescer',
        pixKey: closing.pixKey || '',
        unjustifiedAbsencesCount: Number(closing.unjustifiedAbsencesCount) || 0,
        unjustifiedAbsencesDiscount: Number(closing.unjustifiedAbsencesDiscount) || 0,
        missingMinutesTotal: Number(closing.missingMinutesTotal) || 0,
        missingHoursDiscount: Number(closing.missingHoursDiscount) || 0,
        extraMinutesTotal: Number(closing.extraMinutesTotal) || 0,
        extraHoursAmount: Number(closing.extraHoursAmount) || 0,
        manualAddition: Number(closing.manualAddition) || 0,
        manualAdditionNote: closing.manualAdditionNote || '',
        manualDiscount: Number(closing.manualDiscount) || 0,
        manualDiscountNote: closing.manualDiscountNote || '',
        netTotal: Number(closing.netTotal) || 0,
        isClosed: !!closing.isClosed,
        closedAt: closing.closedAt || '',
        closedBy: closing.closedBy || '',
        unlockedAt: closing.unlockedAt || '',
        unlockedBy: closing.unlockedBy || '',
        auditHistory: closing.auditHistory || [],
        signedDigitally: !!closing.signedDigitally,
        signedAt: closing.signedAt || '',
        signedBy: closing.signedBy || '',
        digitalSignatureHash: closing.digitalSignatureHash || '',
        notes: closing.notes || '',
        createdAt: closing.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `pontoClosings/${closing.id}`);
    throw error;
  }
}

// ==========================================
// SEMANÁRIO PEDAGÓGICO FIRESTORE OPERATIONS
// ==========================================

function resolvePlanWeekAndYear(data: {
  weekNumber?: unknown;
  year?: unknown;
  date?: string;
}): { weekNumber: number; year: number } {
  const rawWeek = Number(data.weekNumber) || 0;
  const rawYear = Number(data.year) || 0;
  if (rawWeek > 0 && rawYear > 0) {
    return { weekNumber: rawWeek, year: rawYear };
  }
  if (typeof data.date === 'string' && data.date.includes('-')) {
    const parts = data.date.split('-').map(Number);
    if (parts.length === 3 && parts.every((n) => !Number.isNaN(n) && n > 0)) {
      const iso = getISOWeekNumber(new Date(parts[0], parts[1] - 1, parts[2]));
      return {
        weekNumber: rawWeek > 0 ? rawWeek : iso.weekNumber,
        year: rawYear > 0 ? rawYear : iso.year,
      };
    }
  }
  return {
    weekNumber: rawWeek,
    year: rawYear || new Date().getFullYear(),
  };
}

function mapFirestoreDocToSemanarioPlan(docId: string, data: any): SemanarioPlan {
  const { weekNumber, year } = resolvePlanWeekAndYear(data);
  const resolvedDay =
    normalizeDayOfWeek(data.dayOfWeek) ||
    (typeof data.date === 'string' ? getDayOfWeekFromDate(data.date) : null) ||
    'segunda';

  const dev = data.development || data.descricao || '';
  const ttl = data.title || data.proposta || '';
  const obj = data.objectives || data.conteudo || '';
  const hasContent = Boolean(
    isMeaningfulPlanText(dev) || isMeaningfulPlanText(ttl) || isMeaningfulPlanText(obj)
  );

  return {
    id: docId,
    turma: data.turma || '',
    weekNumber,
    year,
    date: data.date || '',
    dayOfWeek: resolvedDay,
    timeSlot: data.timeSlot || '',
    ...(data.horaInicio ? { horaInicio: data.horaInicio } : {}),
    ...(data.horaFim ? { horaFim: data.horaFim } : {}),
    weekTheme: data.weekTheme || '',
    category: data.category || '',
    title: ttl,
    objectives: obj,
    development: dev,
    materials: data.materials || '',
    adiResponsible: data.adiResponsible || '',
    monitors: data.monitors || '',
    teacherName: data.teacherName || '',
    instructorId: data.instructorId || '',
    instructorName: data.instructorName || '',
    status: data.status || 'pendente',
    substitutionReason: data.substitutionReason || '',
    photos: Array.isArray(data.photos) ? data.photos : [],
    notes: data.notes || '',
    ...(data.turno === 'manha' || data.turno === 'tarde' ? { turno: data.turno } : {}),
    ...(data.isCursoFerias !== undefined ? { isCursoFerias: Boolean(data.isCursoFerias) } : {}),
    createdAt: data.createdAt || '',
    updatedAt: data.updatedAt || '',
    updatedBy: data.updatedBy || '',
    ...({
      descricao: data.descricao || data.development || '',
      proposta: data.proposta || data.title || '',
      conteudo: data.conteudo || data.objectives || '',
      isSavedByUser:
        data.isSavedByUser !== undefined ? Boolean(data.isSavedByUser) || hasContent : true,
      hasSavedContent:
        data.hasSavedContent !== undefined ? Boolean(data.hasSavedContent) || hasContent : hasContent,
      isPlaceholder: false,
    } as any),
  };
}

function buildSemanarioFirestorePayload(plan: SemanarioPlan, includePhotos = true) {
  const { weekNumber, year } = resolvePlanWeekAndYear(plan);
  const resolvedDay =
    normalizeDayOfWeek(plan.dayOfWeek) ||
    (plan.date ? getDayOfWeekFromDate(plan.date) : null) ||
    'segunda';
  const nowIso = new Date().toISOString();

  const dev = getPlanDevelopmentText(plan) || (plan.development || (plan as any).descricao || '').trim();
  const ttl = getPlanTitleText(plan) || (plan.title || (plan as any).proposta || '').trim();
  const obj = getPlanObjectivesText(plan) || (plan.objectives || (plan as any).conteudo || '').trim();
  const isStatusOnly = Boolean((plan as any).statusOnlyUpdate);
  const explicitModalEdit = Boolean((plan as any).explicitModalEdit);
  const allowClearDesc = Boolean((plan as any).allowClearDescription);

  const hasTextContent = Boolean(
    isMeaningfulPlanText(dev) || isMeaningfulPlanText(ttl) || isMeaningfulPlanText(obj)
  );

  // Metadados básicos sempre seguros para merge
  const payload: Record<string, any> = {
    id: plan.id,
    turma: plan.turma || '',
    weekNumber,
    year,
    date: plan.date || '',
    dayOfWeek: resolvedDay,
    timeSlot: plan.timeSlot || '',
    category: plan.category || '',
    status: plan.status || 'pendente',
    substitutionReason: plan.substitutionReason || '',
    instructorId: plan.instructorId || '',
    instructorName: plan.instructorName || '',
    isPlaceholder: false,
    createdAt: plan.createdAt || nowIso,
    updatedAt: plan.updatedAt || nowIso,
    updatedBy: plan.updatedBy || '',
  };

  if (plan.horaInicio) payload.horaInicio = plan.horaInicio;
  if (plan.horaFim) payload.horaFim = plan.horaFim;
  if (plan.turno === 'manha' || plan.turno === 'tarde') payload.turno = plan.turno;
  if (plan.isCursoFerias !== undefined) payload.isCursoFerias = Boolean(plan.isCursoFerias);

  // Se for apenas troca de status em card sem texto carregado (ex.: placeholder/parcial),
  // NUNCA grava strings vazias por cima dos campos pedagógicos já salvos no Firestore!
  if (isStatusOnly || (!hasTextContent && !explicitModalEdit)) {
    return payload;
  }

  payload.isSavedByUser = true;
  payload.hasSavedContent = hasTextContent;

  if (isMeaningfulPlanText(ttl) || explicitModalEdit) {
    payload.title = ttl;
    payload.proposta = ttl;
  }

  // Proteção crítica: jamais sobrescreve 'development'/'descricao' com string vazia,
  // a menos que o usuário tenha limpado explicitamente no modal de edição.
  if (isMeaningfulPlanText(dev) || allowClearDesc) {
    payload.development = dev;
    payload.descricao = dev;
  }

  if (isMeaningfulPlanText(obj) || explicitModalEdit) {
    payload.objectives = obj;
    payload.conteudo = obj;
  }

  if (isMeaningfulPlanText(plan.materials) || explicitModalEdit) {
    payload.materials = (plan.materials || '').trim();
  }
  if (isMeaningfulPlanText(plan.weekTheme) || explicitModalEdit) {
    payload.weekTheme = (plan.weekTheme || '').trim();
  }
  if (isMeaningfulPlanText(plan.adiResponsible) || explicitModalEdit) {
    payload.adiResponsible = (plan.adiResponsible || '').trim();
  }
  if (isMeaningfulPlanText(plan.monitors) || explicitModalEdit) {
    payload.monitors = (plan.monitors || '').trim();
  }
  if (plan.teacherName && plan.teacherName.trim().toLowerCase() !== 'aguardando preenchimento') {
    payload.teacherName = plan.teacherName.trim();
  } else if (explicitModalEdit && plan.teacherName) {
    payload.teacherName = plan.teacherName.trim();
  }
  if (isMeaningfulPlanText(plan.notes) || explicitModalEdit) {
    payload.notes = (plan.notes || '').trim();
  }
  if (includePhotos && Array.isArray(plan.photos) && (plan.photos.length > 0 || explicitModalEdit)) {
    payload.photos = plan.photos;
  }

  return payload;
}

export function subscribeSemanarioPlans(
  onData: (plans: SemanarioPlan[]) => void,
  onError?: (err: Error) => void
) {
  const colRef = collection(db, 'semanarioPlans');
  return onSnapshot(
    colRef,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const list: SemanarioPlan[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data) return;
        list.push(mapFirestoreDocToSemanarioPlan(docSnap.id, data));
      });
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'semanarioPlans');
    }
  );
}

export function subscribeTodaySemanarioPlans(
  targetDate: string,
  onData: (plans: SemanarioPlan[]) => void,
  onError?: (err: Error) => void
): () => void {
  const colRef = collection(db, 'semanarioPlans');
  const q = query(colRef, where('date', '==', targetDate));
  return onSnapshot(
    q,
    (snapshot) => {
      clearFirestoreQuotaExceeded();
      const list: SemanarioPlan[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data) return;
        list.push(mapFirestoreDocToSemanarioPlan(docSnap.id, data));
      });
      onData(list);
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'semanarioPlans/today');
    }
  );
}

export async function saveSemanarioPlanToFirestore(plan: SemanarioPlan) {
  if (isFirestoreQuotaExceeded || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    addToSemanarioOutbox({ type: 'SET', planId: plan.id, plan });
    return;
  }

  const docRef = doc(db, 'semanarioPlans', plan.id);
  try {
    await setDoc(docRef, buildSemanarioFirestorePayload(plan, true), { merge: true });
    removeFromSemanarioOutbox(plan.id);
  } catch (error: any) {
    const msg = String(error?.message || error || '').toLowerCase();
    const isSizeError =
      msg.includes('exceeds the maximum') ||
      msg.includes('too large') ||
      msg.includes('invalid-argument') ||
      error?.code === 'invalid-argument';

    // Se falhou por tamanho de fotos em base64 (>1MB), garante o salvamento imediato do conteúdo pedagógico sem as fotos pesadas
    if (isSizeError && Array.isArray(plan.photos) && plan.photos.length > 0) {
      try {
        console.warn('[Semanario] Documento excedeu limite de tamanho com fotos; salvando conteúdo sem anexos grandes:', plan.id);
        await setDoc(docRef, buildSemanarioFirestorePayload(plan, false), { merge: true });
        removeFromSemanarioOutbox(plan.id);
        return;
      } catch (retryErr) {
        addToSemanarioOutbox({ type: 'SET', planId: plan.id, plan: { ...plan, photos: [] } });
        handleFirestoreError(retryErr, OperationType.WRITE, `semanarioPlans/${plan.id}`);
        throw retryErr;
      }
    }

    addToSemanarioOutbox({ type: 'SET', planId: plan.id, plan });
    handleFirestoreError(error, OperationType.WRITE, `semanarioPlans/${plan.id}`);
    throw error;
  }
}

export async function deleteSemanarioPlanFromFirestore(planId: string) {
  if (isFirestoreQuotaExceeded || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    addToSemanarioOutbox({ type: 'DELETE', planId });
    return;
  }
  try {
    const docRef = doc(db, 'semanarioPlans', planId);
    await deleteDoc(docRef);
    removeFromSemanarioOutbox(planId);
  } catch (error) {
    addToSemanarioOutbox({ type: 'DELETE', planId });
    handleFirestoreError(error, OperationType.DELETE, `semanarioPlans/${planId}`);
    throw error;
  }
}

export async function batchSaveSemanarioPlansToFirestore(plans: SemanarioPlan[]) {
  if (!plans || plans.length === 0) return;

  if (isFirestoreQuotaExceeded || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    plans.forEach((p) => addToSemanarioOutbox({ type: 'SET', planId: p.id, plan: p }));
    return;
  }

  try {
    const CHUNK_SIZE = 25;
    for (let i = 0; i < plans.length; i += CHUNK_SIZE) {
      const chunk = plans.slice(i, i + CHUNK_SIZE);
      try {
        const batch = writeBatch(db);
        for (const p of chunk) {
          const docRef = doc(db, 'semanarioPlans', p.id);
          batch.set(docRef, buildSemanarioFirestorePayload(p, true), { merge: true });
        }
        await batch.commit();
        chunk.forEach((p) => removeFromSemanarioOutbox(p.id));
      } catch (chunkErr) {
        // Fallback individual por documento para não abortar outros dias/turmas se um item tiver foto grande ou falha isolada
        console.warn('[Semanario] Falha em lote parcial; salvando individualmente para preservar todos os dias:', chunkErr);
        for (const p of chunk) {
          try {
            await saveSemanarioPlanToFirestore(p);
          } catch {
            // já enfileirado na outbox pelo saveSemanarioPlanToFirestore
          }
        }
      }
    }
  } catch (error) {
    plans.forEach((p) => addToSemanarioOutbox({ type: 'SET', planId: p.id, plan: p }));
    handleFirestoreError(error, OperationType.WRITE, 'semanarioPlans/batch');
    throw error;
  }
}

let isProcessingSemanarioOutbox = false;
export async function processSemanarioOutbox(): Promise<number> {
  if (isFirestoreQuotaExceeded) return 0;
  if (isProcessingSemanarioOutbox) return 0;
  const outboxItems = getSemanarioOutbox();
  if (!outboxItems || outboxItems.length === 0) return 0;

  isProcessingSemanarioOutbox = true;
  let processedCount = 0;

  try {
    for (const item of outboxItems) {
      if (item.type === 'SET' && item.plan) {
        const docRef = doc(db, 'semanarioPlans', item.plan.id);
        await setDoc(docRef, buildSemanarioFirestorePayload(item.plan, true), { merge: true });
        removeFromSemanarioOutbox(item.plan.id);
        processedCount++;
      } else if (item.type === 'DELETE' && item.planId) {
        const docRef = doc(db, 'semanarioPlans', item.planId);
        await deleteDoc(docRef);
        removeFromSemanarioOutbox(item.planId);
        processedCount++;
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string })?.code;
    if (
      code === 'resource-exhausted' ||
      msg.toLowerCase().includes('quota') ||
      msg.toLowerCase().includes('resource-exhausted')
    ) {
      setFirestoreQuotaExceeded();
    }
    console.warn('[Semanario] Erro ao processar outbox pendente (retentando depois):', e);
  } finally {
    isProcessingSemanarioOutbox = false;
  }

  return processedCount;
}

/**
 * Salva as configurações globais do Relatório de Refeições no Firestore (settings/mealReport)
 */
export async function saveMealReportGlobalSettings(settings: {
  unitPrice: number;
  providerName: string;
  responsibleCoordinator?: string;
  coordinatorRole?: string;
  responsibleFinancial?: string;
  financialRole?: string;
  updatedBy?: string;
}): Promise<void> {
  const docRef = doc(db, 'settings', 'mealReport');
  const payload = {
    id: 'mealReport',
    unitPrice: Number(settings.unitPrice) || 9.0,
    providerName: (settings.providerName || 'Cantina & Nutrição Escolar').trim(),
    responsibleCoordinator: settings.responsibleCoordinator || 'Fernando Veiga',
    coordinatorRole: settings.coordinatorRole || 'Coordenação do Integral / DP GAVAR',
    responsibleFinancial: settings.responsibleFinancial || 'Departamento Financeiro',
    financialRole: settings.financialRole || 'Conferência & Prestação de Contas',
    updatedAt: new Date().toISOString(),
    updatedBy: settings.updatedBy || '',
  };

  try {
    await setDoc(docRef, payload, { merge: true });
    // Local backup for zero-latency startup and offline resilience
    localStorage.setItem('crescer_meal_global_settings', JSON.stringify(payload));
  } catch (error) {
    console.warn('Erro ao salvar settings/mealReport no Firestore, usando fallback local:', error);
    localStorage.setItem('crescer_meal_global_settings', JSON.stringify(payload));
    handleFirestoreError(error, OperationType.WRITE, 'settings/mealReport');
    throw error;
  }
}

/**
 * Recupera as configurações globais do Relatório de Refeições do Firestore (settings/mealReport)
 */
export async function getMealReportGlobalSettings(): Promise<MealReportGlobalSettings | null> {
  try {
    const docRef = doc(db, 'settings', 'mealReport');
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      const result: MealReportGlobalSettings = {
        id: 'mealReport',
        unitPrice: data.unitPrice !== undefined ? Number(data.unitPrice) : 9.0,
        providerName: data.providerName || (data as Record<string, unknown>).contractCompany as string || 'Cantina & Nutrição Escolar',
        responsibleCoordinator: data.responsibleCoordinator,
        coordinatorRole: data.coordinatorRole,
        responsibleFinancial: data.responsibleFinancial,
        financialRole: data.financialRole,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
      // Keep local backup in sync
      localStorage.setItem('crescer_meal_global_settings', JSON.stringify(result));
      return result;
    }
  } catch (error) {
    console.warn('Erro ao ler settings/mealReport do Firestore, tentando local:', error);
  }

  // Fallback to local storage
  try {
    const local = localStorage.getItem('crescer_meal_global_settings');
    if (local) {
      return JSON.parse(local);
    }
  } catch (e) {
    console.warn('Erro ao ler crescer_meal_global_settings do localStorage:', e);
  }

  return null;
}

/**
 * Salva a configuração global de aviso de saída antecipada no Firestore (settings/departureAlert)
 */
export async function saveDepartureAlertSettings(settings: {
  alertMinutes: number;
  updatedBy?: string;
}): Promise<void> {
  const docRef = doc(db, 'settings', 'departureAlert');
  const payload: DepartureAlertSettings = {
    id: 'departureAlert',
    alertMinutes: Math.max(1, Math.min(60, Number(settings.alertMinutes) || 5)),
    updatedAt: new Date().toISOString(),
    updatedBy: settings.updatedBy || '',
  };

  try {
    await setDoc(docRef, payload, { merge: true });
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem('integral_departure_alert_settings', JSON.stringify(payload));
    }
  } catch (error) {
    console.warn('Erro ao salvar settings/departureAlert no Firestore, usando fallback local:', error);
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem('integral_departure_alert_settings', JSON.stringify(payload));
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings/departureAlert');
    throw error;
  }
}

/**
 * Recupera a configuração global de aviso de saída antecipada do Firestore (settings/departureAlert)
 */
export async function getDepartureAlertSettings(): Promise<DepartureAlertSettings> {
  const defaultSettings: DepartureAlertSettings = {
    id: 'departureAlert',
    alertMinutes: 5,
  };

  try {
    const docRef = doc(db, 'settings', 'departureAlert');
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      const result: DepartureAlertSettings = {
        id: 'departureAlert',
        alertMinutes: data.alertMinutes !== undefined && !isNaN(Number(data.alertMinutes)) ? Number(data.alertMinutes) : 5,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem('integral_departure_alert_settings', JSON.stringify(result));
      }
      return result;
    }
  } catch (error) {
    console.warn('Erro ao ler settings/departureAlert do Firestore, tentando local:', error);
  }

  // Fallback to local storage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = localStorage.getItem('integral_departure_alert_settings');
      if (local) {
        const parsed = JSON.parse(local);
        if (parsed && typeof parsed.alertMinutes === 'number') {
          return parsed;
        }
      }
    }
  } catch (e) {
    console.warn('Erro ao ler integral_departure_alert_settings do localStorage:', e);
  }

  return defaultSettings;
}

/**
 * Inscreve-se nas atualizações em tempo real da configuração de aviso de saída antecipada (settings/departureAlert).
 * Notifica os dispositivos imediatamente ao alterar a antecedência (ex: 5 -> 10 min) sem necessidade de F5,
 * mantendo também o localStorage sincronizado como salvaguarda offline.
 */
export function subscribeDepartureAlertSettings(
  onData: (settings: DepartureAlertSettings) => void,
  onError?: (err: any) => void
): () => void {
  const docRef = doc(db, 'settings', 'departureAlert');
  return onSnapshot(
    docRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      if (snap.exists()) {
        const data = snap.data();
        const result: DepartureAlertSettings = {
          id: 'departureAlert',
          alertMinutes:
            data.alertMinutes !== undefined && !isNaN(Number(data.alertMinutes))
              ? Number(data.alertMinutes)
              : 5,
          updatedAt: data.updatedAt,
          updatedBy: data.updatedBy,
        };
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            localStorage.setItem('integral_departure_alert_settings', JSON.stringify(result));
          } catch {}
        }
        onData(result);
      } else {
        const defaultSettings: DepartureAlertSettings = {
          id: 'departureAlert',
          alertMinutes: 5,
        };
        onData(defaultSettings);
      }
    },
    (error) => {
      console.warn('Erro ao escutar settings/departureAlert em tempo real:', error);
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'settings/departureAlert');
    }
  );
}

const PONTO_NETWORK_LOCAL_KEY = 'integral_ponto_network_settings';

/**
 * Salva a configuração de rede Wi-Fi institucional / IPs autorizados no Firestore (settings/pontoNetwork)
 */
export async function savePontoNetworkSettings(settings: {
  allowedSchoolIPs: string[];
  requireRegisteredIP: boolean;
  geofenceRadiusMeters?: number;
  updatedBy?: string;
}): Promise<PontoNetworkSettings> {
  const docRef = doc(db, 'settings', 'pontoNetwork');
  const cleanIPs = Array.from(
    new Set(
      (settings.allowedSchoolIPs || [])
        .map((ip) => String(ip).trim())
        .filter(Boolean)
    )
  );
  const rawRadius = Number(settings.geofenceRadiusMeters);
  const geofenceRadiusMeters =
    !isNaN(rawRadius) && rawRadius >= 50 && rawRadius <= 500 ? Math.round(rawRadius) : 150;

  const payload: PontoNetworkSettings = {
    id: 'pontoNetwork',
    allowedSchoolIPs: cleanIPs,
    requireRegisteredIP: Boolean(settings.requireRegisteredIP),
    geofenceRadiusMeters,
    updatedAt: new Date().toISOString(),
    updatedBy: settings.updatedBy || '',
  };

  try {
    await setDoc(docRef, payload, { merge: true });
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(PONTO_NETWORK_LOCAL_KEY, JSON.stringify(payload));
    }
    return payload;
  } catch (error) {
    console.warn('Erro ao salvar settings/pontoNetwork no Firestore:', error);
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(PONTO_NETWORK_LOCAL_KEY, JSON.stringify(payload));
    }
    handleFirestoreError(error, OperationType.WRITE, 'settings/pontoNetwork');
    throw error;
  }
}

/**
 * Recupera a configuração de rede Wi-Fi institucional (settings/pontoNetwork)
 */
export async function getPontoNetworkSettings(): Promise<PontoNetworkSettings> {
  const defaultSettings: PontoNetworkSettings = {
    id: 'pontoNetwork',
    allowedSchoolIPs: [],
    requireRegisteredIP: false,
    geofenceRadiusMeters: 150,
  };

  try {
    const docRef = doc(db, 'settings', 'pontoNetwork');
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      const rawRadius = Number(data.geofenceRadiusMeters);
      const result: PontoNetworkSettings = {
        id: 'pontoNetwork',
        allowedSchoolIPs: Array.isArray(data.allowedSchoolIPs)
          ? data.allowedSchoolIPs.map((ip: any) => String(ip).trim()).filter(Boolean)
          : [],
        requireRegisteredIP: Boolean(data.requireRegisteredIP),
        geofenceRadiusMeters:
          !isNaN(rawRadius) && rawRadius >= 50 && rawRadius <= 500 ? Math.round(rawRadius) : 150,
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem(PONTO_NETWORK_LOCAL_KEY, JSON.stringify(result));
      }
      return result;
    }
  } catch (error) {
    console.warn('Erro ao ler settings/pontoNetwork do Firestore, tentando local:', error);
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = localStorage.getItem(PONTO_NETWORK_LOCAL_KEY);
      if (local) {
        const parsed = JSON.parse(local);
        if (parsed && Array.isArray(parsed.allowedSchoolIPs)) {
          const rawRadius = Number(parsed.geofenceRadiusMeters);
          return {
            id: 'pontoNetwork',
            allowedSchoolIPs: parsed.allowedSchoolIPs,
            requireRegisteredIP: Boolean(parsed.requireRegisteredIP),
            geofenceRadiusMeters:
              !isNaN(rawRadius) && rawRadius >= 50 && rawRadius <= 500 ? Math.round(rawRadius) : 150,
            updatedAt: parsed.updatedAt,
            updatedBy: parsed.updatedBy,
          };
        }
      }
    }
  } catch (e) {
    console.warn('Erro ao ler integral_ponto_network_settings do localStorage:', e);
  }

  return defaultSettings;
}

/**
 * Inscreve-se nas atualizações em tempo real de settings/pontoNetwork
 */
export function subscribePontoNetworkSettings(
  onData: (settings: PontoNetworkSettings) => void,
  onError?: (err: any) => void
): () => void {
  const docRef = doc(db, 'settings', 'pontoNetwork');
  return onSnapshot(
    docRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      if (snap.exists()) {
        const data = snap.data();
        const rawRadius = Number(data.geofenceRadiusMeters);
        const result: PontoNetworkSettings = {
          id: 'pontoNetwork',
          allowedSchoolIPs: Array.isArray(data.allowedSchoolIPs)
            ? data.allowedSchoolIPs.map((ip: any) => String(ip).trim()).filter(Boolean)
            : [],
          requireRegisteredIP: Boolean(data.requireRegisteredIP),
          geofenceRadiusMeters:
            !isNaN(rawRadius) && rawRadius >= 50 && rawRadius <= 500 ? Math.round(rawRadius) : 150,
          updatedAt: data.updatedAt,
          updatedBy: data.updatedBy,
        };
        if (typeof window !== 'undefined' && window.localStorage) {
          try {
            localStorage.setItem(PONTO_NETWORK_LOCAL_KEY, JSON.stringify(result));
          } catch {}
        }
        onData(result);
      } else {
        onData({
          id: 'pontoNetwork',
          allowedSchoolIPs: [],
          requireRegisteredIP: false,
          geofenceRadiusMeters: 150,
        });
      }
    },
    (error) => {
      console.warn('Erro ao escutar settings/pontoNetwork em tempo real:', error);
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'settings/pontoNetwork');
    }
  );
}

/**
 * Salva o relatório consolidado de refeições do mês no Firestore (mealReports/{monthKey})
 */
export async function saveMealReportToFirestore(
  config: MealReportConfig,
  options?: { skipGlobalSettingsSync?: boolean }
): Promise<void> {
  const docRef = doc(db, 'mealReports', config.monthKey);
  const DEFAULT_PROVIDER = 'Cantina & Nutrição Escolar';
  const explicitProvider = (config.providerName || config.contractCompany || '').trim();

  let resolvedProvider = explicitProvider;
  if (!resolvedProvider || resolvedProvider === DEFAULT_PROVIDER) {
    try {
      const cachedGlobalRaw = typeof window !== 'undefined' ? localStorage.getItem('crescer_meal_global_settings') : null;
      const cachedGlobal = cachedGlobalRaw ? JSON.parse(cachedGlobalRaw) : null;
      if (cachedGlobal?.providerName && cachedGlobal.providerName !== DEFAULT_PROVIDER) {
        resolvedProvider = String(cachedGlobal.providerName).trim();
      } else {
        const remoteGlobal = await getMealReportGlobalSettings();
        if (remoteGlobal?.providerName && remoteGlobal.providerName !== DEFAULT_PROVIDER) {
          resolvedProvider = String(remoteGlobal.providerName).trim();
        }
      }
    } catch {}
  }
  if (!resolvedProvider) {
    resolvedProvider = DEFAULT_PROVIDER;
  }

  const payload = {
    id: config.monthKey,
    monthKey: config.monthKey,
    year: Number(config.year),
    month: Number(config.month),
    startDate: config.startDate || '',
    endDate: config.endDate || '',
    defaultUnitPrice: Number(config.defaultUnitPrice) || 9.0,
    unitPrice: Number(config.defaultUnitPrice) || 9.0,
    contractCompany: resolvedProvider,
    providerName: resolvedProvider,
    responsibleCoordinator: config.responsibleCoordinator || 'Fernando Veiga',
    coordinatorRole: config.coordinatorRole || 'Coordenação do Integral / DP GAVAR',
    responsibleFinancial: config.responsibleFinancial || 'Departamento Financeiro',
    financialRole: config.financialRole || 'Conferência & Prestação de Contas',
    generalNotes: config.generalNotes || '',
    entries: config.entries || {},
    updatedAt: new Date().toISOString(),
    updatedBy: config.updatedBy || '',
  };

  try {
    await setDoc(docRef, payload, { merge: true });
    if (!options?.skipGlobalSettingsSync && explicitProvider && explicitProvider !== DEFAULT_PROVIDER) {
      await saveMealReportGlobalSettings({
        unitPrice: payload.unitPrice,
        providerName: explicitProvider,
        responsibleCoordinator: payload.responsibleCoordinator,
        coordinatorRole: payload.coordinatorRole,
        responsibleFinancial: payload.responsibleFinancial,
        financialRole: payload.financialRole,
        updatedBy: payload.updatedBy,
      });
    }
  } catch (error) {
    console.warn('Erro ao salvar mealReports no Firestore, mantendo cópia local:', error);
    handleFirestoreError(error, OperationType.WRITE, `mealReports/${config.monthKey}`);
    throw error;
  }
}

/**
 * Recupera o relatório do mês do Firestore (mealReports/{monthKey})
 */
export async function getMealReportFromFirestore(monthKey: string): Promise<MealReportConfig | null> {
  try {
    const docRef = doc(db, 'mealReports', monthKey);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        id: data.id || monthKey,
        monthKey: data.monthKey || monthKey,
        year: data.year,
        month: data.month,
        startDate: data.startDate,
        endDate: data.endDate,
        defaultUnitPrice: data.defaultUnitPrice !== undefined ? Number(data.defaultUnitPrice) : (data.unitPrice !== undefined ? Number(data.unitPrice) : 9.0),
        entries: data.entries || {},
        contractCompany: data.contractCompany || data.providerName || 'Cantina & Nutrição Escolar',
        providerName: data.providerName || data.contractCompany || 'Cantina & Nutrição Escolar',
        responsibleCoordinator: data.responsibleCoordinator,
        coordinatorRole: data.coordinatorRole,
        responsibleFinancial: data.responsibleFinancial,
        financialRole: data.financialRole,
        generalNotes: data.generalNotes || '',
        updatedAt: data.updatedAt,
        updatedBy: data.updatedBy,
      };
    }
  } catch (error) {
    console.warn(`Erro ao ler mealReports/${monthKey} do Firestore:`, error);
  }
  return null;
}

/**
 * Salva o registro consolidado diário na coleção 'relatoriosConsolidados/{date}'
 */
export async function saveRelatorioConsolidadoToFirestore(
  consolidado: RelatorioConsolidadoDia
): Promise<void> {
  const docRef = doc(db, 'relatoriosConsolidados', consolidado.id);
  try {
    await setDoc(docRef, consolidado, { merge: true });
  } catch (error) {
    console.warn(`Erro ao salvar relatoriosConsolidados/${consolidado.id}:`, error);
    handleFirestoreError(error, OperationType.WRITE, `relatoriosConsolidados/${consolidado.id}`);
    throw error;
  }
}

/**
 * Recupera o registro consolidado diário do Firestore
 */
export async function getRelatorioConsolidadoFromFirestore(
  date: string
): Promise<RelatorioConsolidadoDia | null> {
  try {
    const docRef = doc(db, 'relatoriosConsolidados', date);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as RelatorioConsolidadoDia;
    }
  } catch (error) {
    console.warn(`Erro ao ler relatoriosConsolidados/${date}:`, error);
  }
  return null;
}

/**
 * Escutador em tempo real para a coleção 'relatoriosConsolidados'
 */
export function subscribeRelatoriosConsolidados(
  onData: (data: Record<string, RelatorioConsolidadoDia>) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'relatoriosConsolidados');
  return onSnapshot(
    colRef,
    (snapshot) => {
      const result: Record<string, RelatorioConsolidadoDia> = {};
      snapshot.forEach((docSnap) => {
        result[docSnap.id] = docSnap.data() as RelatorioConsolidadoDia;
      });
      onData(result);
    },
    (error) => {
      console.warn('Erro ao escutar relatoriosConsolidados:', error);
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'relatoriosConsolidados');
    }
  );
}

/**
 * Trigger de Recálculo Instantâneo:
 * Sempre que uma chamada for reaberta ou novamente finalizada, recalcula e atualiza
 * atomicamente o documento em 'relatoriosConsolidados/{date}' e sincroniza 'mealReports/{monthKey}'.
 */
export async function recalculateAndTriggerConsolidation(
  date: string,
  students: Student[],
  records: AttendanceRecord[],
  options?: {
    currentUserEmail?: string;
    isReopened?: boolean;
    closedAutomatically?: boolean;
    turmasList?: string[];
  }
): Promise<RelatorioConsolidadoDia> {
  const metrics = getDailyConsolidatedMetrics(date, students, records, 'all', {
    convertPastPendingToAbsence: false,
  });

  const turmas = options?.turmasList && options.turmasList.length > 0 ? options.turmasList : TURMAS_LIST;
  const byTurma: Record<
    string,
    { totalMatriculados?: number; presentes: number; faltas: number; justificados: number; pendentes: number; total: number }
  > = {};

  turmas.forEach((t) => {
    const tMetrics = getDailyConsolidatedMetrics(date, students, records, t, {
      convertPastPendingToAbsence: false,
    });
    byTurma[t] = {
      totalMatriculados: tMetrics.totalMatriculados,
      presentes: tMetrics.presentes,
      faltas: tMetrics.faltas,
      justificados: tMetrics.justificados,
      pendentes: tMetrics.pendentes,
      total: tMetrics.totalEsperados,
    };
  });

  const isCompleted = metrics.pendentes === 0 && metrics.totalEsperados > 0;
  const status: RelatorioConsolidadoDia['status'] = options?.closedAutomatically
    ? 'fechada_automaticamente'
    : options?.isReopened
    ? 'reaberta'
    : isCompleted
    ? 'finalizada'
    : 'pendente';

  const consolidadoRecord: RelatorioConsolidadoDia = {
    id: date,
    date,
    status,
    dayOfWeek: metrics.dayName ? metrics.dayName.toLowerCase() : '',
    totalMatriculados: metrics.totalMatriculados,
    totalEsperados: metrics.totalEsperados,
    presentes: metrics.presentes,
    faltas: metrics.faltas,
    justificados: metrics.justificados,
    saidasAntecipadas: metrics.saidasAntecipadas,
    semEquipamento: metrics.semEquipamento,
    pendentes: metrics.pendentes,
    taxaPresenca: metrics.taxaPresenca,
    isReopened: Boolean(options?.isReopened),
    closedAutomatically: Boolean(options?.closedAutomatically),
    lastCalculatedMealsCount: metrics.presentes,
    byTurma,
    updatedAt: new Date().toISOString(),
    updatedBy: options?.currentUserEmail || 'sistema_autosincro',
  };

  try {
    await saveRelatorioConsolidadoToFirestore(consolidadoRecord);
  } catch (err) {
    console.warn(`Aviso ao gravar relatoriosConsolidados/${date}:`, err);
  }

  // Sincronização automática do Relatório Financeiro de Refeições
  const monthKey = date.slice(0, 7); // "YYYY-MM"
  try {
    const existingMealReport = await getMealReportFromFirestore(monthKey);
    const [yNum, mNum] = monthKey.split('-').map(Number);
    const baseReport: MealReportConfig = existingMealReport || {
      id: monthKey,
      monthKey,
      year: yNum,
      month: mNum,
      defaultUnitPrice: 9.0,
      entries: {},
    };

    const currentEntry = baseReport.entries[date] || {};
    const updatedEntry = {
      ...currentEntry,
      lastCalculatedMealsCount: metrics.presentes,
      isReopenedCall: options?.isReopened ? true : false,
      updatedAt: new Date().toISOString(),
    };

    if (!currentEntry.isManualOverride) {
      updatedEntry.manualCount = metrics.presentes;
      updatedEntry.editableStudents = metrics.presentes;
    }

    baseReport.entries[date] = updatedEntry;
    saveMealConfig(baseReport);
    await saveMealReportToFirestore(baseReport, { skipGlobalSettingsSync: true });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('app_meal_report_updated', {
          detail: { date, monthKey, baseReport },
        })
      );
    }
  } catch (err) {
    console.warn(`Aviso ao sincronizar mealReports/${monthKey} no recálculo:`, err);
  }

  return consolidadoRecord;
}

/**
 * Verificação diária automática:
 * Localiza todas as chamadas do dia anterior (e dias letivos passados) que permaneceram
 * 'Pendentes' ou 'Reabertas', fechando-as automaticamente no Firestore para que o
 * Relatório Consolidado e o Relatório Financeiro de Refeições estejam sempre 100% atualizados.
 */
export async function autoConsolidateAndClosePastPendingCalls(
  students: Student[],
  records: AttendanceRecord[],
  holidays: HolidayItem[],
  options?: {
    currentUserEmail?: string;
    turmasList?: string[];
  }
): Promise<{
  closedCount: number;
  newRecords: AttendanceRecord[];
  updatedDates: string[];
}> {
  // Arquitetura "Sacramentado ao Clicar":
  // Faltas somente existem por clique explícito e consciente da equipe.
  // Rotinas de conversão automática de pendências passadas em falta geral foram categoricamente eliminadas.
  return { closedCount: 0, newRecords: [], updatedDates: [] };
}

/**
 * Salva o Cardápio Mensal no Firestore (monthlyMenus/{monthKey})
 */
export async function saveMonthlyMenuToFirestore(menu: MonthlyMenu): Promise<void> {
  try {
    const docRef = doc(db, 'monthlyMenus', menu.monthKey);
    const payload = {
      ...menu,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    console.warn('Erro ao salvar monthlyMenus no Firestore, mantendo cópia local:', error);
    handleFirestoreError(error, OperationType.WRITE, `monthlyMenus/${menu.monthKey}`);
    throw error;
  }
}

/**
 * Recupera o Cardápio Mensal do Firestore (monthlyMenus/{monthKey})
 */
export async function getMonthlyMenuFromFirestore(monthKey: string): Promise<MonthlyMenu | null> {
  try {
    const docRef = doc(db, 'monthlyMenus', monthKey);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as MonthlyMenu;
    }
  } catch (error) {
    console.warn(`Erro ao ler monthlyMenus/${monthKey} do Firestore:`, error);
  }
  return null;
}

/**
 * Salva as receitas da Oficina de Culinária no Firestore (cookingRecipes/{monthKey})
 */
export async function saveCookingRecipesToFirestore(monthKey: string, recipes: CookingRecipe[]): Promise<void> {
  try {
    const docRef = doc(db, 'cookingRecipes', monthKey);
    const payload = {
      id: monthKey,
      monthKey,
      recipes,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    console.warn('Erro ao salvar cookingRecipes no Firestore, mantendo cópia local:', error);
    handleFirestoreError(error, OperationType.WRITE, `cookingRecipes/${monthKey}`);
    throw error;
  }
}

/**
 * Recupera as receitas da Oficina de Culinária do Firestore (cookingRecipes/{monthKey})
 */
export async function getCookingRecipesFromFirestore(monthKey: string): Promise<CookingRecipe[] | null> {
  try {
    const docRef = doc(db, 'cookingRecipes', monthKey);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      const data = snap.data();
      if (Array.isArray(data.recipes)) {
        return data.recipes as CookingRecipe[];
      }
    }
  } catch (error) {
    console.warn(`Erro ao ler cookingRecipes/${monthKey} do Firestore:`, error);
  }
  return null;
}

/**
 * Escuta em tempo real todas as receitas da Oficina de Culinária do ano letivo (cookingRecipes)
 */
export function subscribeCookingRecipes(
  anoLetivo: number,
  onData: (recipes: CookingRecipe[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'cookingRecipes');
  const yearPrefix = `${anoLetivo}-`;
  return onSnapshot(
    colRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      const allRecipes: CookingRecipe[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data();
        const mKey = String(data?.monthKey || docSnap.id || '');
        if (!mKey.startsWith(yearPrefix)) return;
        if (Array.isArray(data?.recipes)) {
          data.recipes.forEach((r: CookingRecipe) => {
            if (r && r.id) {
              allRecipes.push({ ...r, monthKey: r.monthKey || mKey });
            }
          });
        }
      });
      onData(allRecipes);
    },
    (error) => {
      console.warn('Erro ao escutar cookingRecipes em tempo real:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Escuta em tempo real os relatórios de refeições do ano letivo (mealReports)
 */
export function subscribeMealReports(
  anoLetivo: number,
  onData: (reports: MealReportConfig[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'mealReports');
  const q = query(colRef, where('year', '==', Number(anoLetivo)));
  return onSnapshot(
    q,
    (snap) => {
      clearFirestoreQuotaExceeded();
      const reports: MealReportConfig[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data();
        const mKey = String(data.monthKey || docSnap.id || '');
        reports.push({
          id: data.id || mKey,
          monthKey: mKey,
          year: Number(data.year) || anoLetivo,
          month: Number(data.month) || Number(mKey.split('-')[1]) || 8,
          startDate: data.startDate,
          endDate: data.endDate,
          defaultUnitPrice:
            data.defaultUnitPrice !== undefined
              ? Number(data.defaultUnitPrice)
              : data.unitPrice !== undefined
              ? Number(data.unitPrice)
              : 9.0,
          entries: data.entries || {},
          contractCompany: data.contractCompany || data.providerName || 'Cantina & Nutrição Escolar',
          providerName: data.providerName || data.contractCompany || 'Cantina & Nutrição Escolar',
          responsibleCoordinator: data.responsibleCoordinator,
          coordinatorRole: data.coordinatorRole,
          responsibleFinancial: data.responsibleFinancial,
          financialRole: data.financialRole,
          generalNotes: data.generalNotes || '',
          updatedAt: data.updatedAt,
          updatedBy: data.updatedBy,
        });
      });
      onData(reports);
    },
    (error) => {
      console.warn('Erro ao escutar mealReports em tempo real:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Escuta em tempo real as configurações globais do Relatório de Refeições (settings/mealReport)
 */
export function subscribeMealReportGlobalSettings(
  onData: (settings: MealReportGlobalSettings | null) => void,
  onError?: (err: any) => void
): () => void {
  const docRef = doc(db, 'settings', 'mealReport');
  return onSnapshot(
    docRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      if (snap.exists()) {
        const data = snap.data();
        const result: MealReportGlobalSettings = {
          id: 'mealReport',
          unitPrice: data.unitPrice !== undefined ? Number(data.unitPrice) : 9.0,
          providerName: data.providerName || (data as Record<string, unknown>).contractCompany as string || 'Cantina & Nutrição Escolar',
          responsibleCoordinator: data.responsibleCoordinator,
          coordinatorRole: data.coordinatorRole,
          responsibleFinancial: data.responsibleFinancial,
          financialRole: data.financialRole,
          updatedAt: data.updatedAt,
          updatedBy: data.updatedBy,
        };
        try {
          localStorage.setItem('crescer_meal_global_settings', JSON.stringify(result));
        } catch {}
        onData(result);
      } else {
        onData(null);
      }
    },
    (error) => {
      console.warn('Erro ao escutar settings/mealReport em tempo real:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Salva categorias personalizadas de despesas do Financeiro no Firestore (settings/financial_custom_categories)
 */
export async function saveCustomExpenseCategoriesToFirestore(
  categories: CustomExpenseCategory[],
  updatedBy?: string
): Promise<void> {
  const docRef = doc(db, 'settings', 'financial_custom_categories');
  const payload = {
    id: 'financial_custom_categories',
    categories: Array.isArray(categories) ? categories : [],
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy || '',
  };
  try {
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    console.warn('Erro ao salvar settings/financial_custom_categories no Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, 'settings/financial_custom_categories');
    throw error;
  }
}

/**
 * Escuta em tempo real as categorias personalizadas de despesas do Financeiro (settings/financial_custom_categories)
 */
export function subscribeCustomExpenseCategories(
  onData: (categories: CustomExpenseCategory[]) => void,
  onError?: (err: any) => void
): () => void {
  const docRef = doc(db, 'settings', 'financial_custom_categories');
  return onSnapshot(
    docRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      if (snap.exists()) {
        const data = snap.data();
        const cats = Array.isArray(data?.categories) ? (data.categories as CustomExpenseCategory[]) : [];
        onData(cats);
      } else {
        onData([]);
      }
    },
    (error) => {
      console.warn('Erro ao escutar settings/financial_custom_categories:', error);
      if (onError) onError(error);
    }
  );
}

/**
 * Inscreve-se nas atualizações em tempo real do Quadro de Atribuições (quadroAtribuicoes)
 */
export function subscribeQuadroAtribuicoes(
  onData: (items: TurmaAtribuicao[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'quadroAtribuicoes');
  return onSnapshot(
    colRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      const map = new Map<string, TurmaAtribuicao>();

      snap.forEach((d) => {
        const data = d.data() as TurmaAtribuicao;
        const safeId = generateTurmaAtribuicaoId(data.turma || d.id);

        // Se houver documento remanescente com ID não-canônico no Firestore, remove
        if (d.id !== safeId) {
          deleteDoc(doc(db, 'quadroAtribuicoes', d.id)).catch(() => {});
        }

        // Preserva integralmente o horário definido pelo usuário. Só aplica default se estiver genuinamente vazio
        const horario = (data.horarioTurno && typeof data.horarioTurno === 'string' && data.horarioTurno.trim() !== '')
          ? data.horarioTurno.trim()
          : getDefaultHorarioTurnoForTurma(data.turma || d.id);

        const normalizedItem: TurmaAtribuicao = {
          ...data,
          id: safeId,
          turma: data.turma || d.id,
          horarioTurno: horario,
        };

        const existing = map.get(normalizedItem.turma);
        let shouldReplace = false;
        if (!existing) {
          shouldReplace = true;
        } else if (normalizedItem.updatedAt && existing.updatedAt) {
          shouldReplace = normalizedItem.updatedAt >= existing.updatedAt;
        } else if (normalizedItem.updatedAt && !existing.updatedAt) {
          shouldReplace = true;
        } else if (d.id === safeId && existing.id !== safeId) {
          shouldReplace = true;
        } else if (normalizedItem.monitoraName && !existing.monitoraName) {
          shouldReplace = true;
        }

        if (shouldReplace) {
          map.set(normalizedItem.turma, normalizedItem);
        }
      });

      onData(Array.from(map.values()));
    },
    (error) => {
      console.warn('Erro ao escutar quadroAtribuicoes no Firestore:', error);
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, 'quadroAtribuicoes');
    }
  );
}

/**
 * Salva uma atribuição de turma no Firestore (quadroAtribuicoes/{safeId})
 * 1. Normalização de ID Obrigatória: higieniza a string de identificação (turma/turmaId)
 *    removendo º, °, acentos e caracteres especiais antes de definir doc(db, 'quadroAtribuicoes', safeId).
 *    (ex.: '3º Ano Vermelho' -> 'atrib_3ano_vermelho')
 * 2. Limpeza de Documentos Legados: se o documento salvo anteriormente possuir chave antiga com
 *    caractere especial ou divergente do safeId, executa deleteDoc() na chave antiga no mesmo fluxo.
 */
export async function saveTurmaAtribuicaoToFirestore(item: TurmaAtribuicao): Promise<void> {
  // 1. Normalização de ID Obrigatória antes de definir a referência doc()
  const rawIdentifier = item.turma || item.id || '';
  const safeId = generateTurmaAtribuicaoId(rawIdentifier);

  try {
    // 2. Limpeza de Documentos Legados: se havia uma chave antiga com caractere especial ou diferente do safeId
    const legacyKeysToDelete = new Set<string>();

    if (item.id && item.id !== safeId) {
      legacyKeysToDelete.add(item.id);
    }

    // Detecta possíveis chaves legadas com ordinais (º, °) ou acentos baseadas no nome da turma
    if (item.turma) {
      const rawWithOrdinal = `atrib_${item.turma.toLowerCase().replace(/\s+/g, '_')}`;
      if (rawWithOrdinal !== safeId && (rawWithOrdinal.includes('º') || rawWithOrdinal.includes('°'))) {
        legacyKeysToDelete.add(rawWithOrdinal);
      }
    }

    for (const legacyKey of legacyKeysToDelete) {
      try {
        await deleteDoc(doc(db, 'quadroAtribuicoes', legacyKey));
      } catch {
        // ignora se o documento legado já não existia
      }
    }

    // Referência oficial com o safeId normalizado
    const docRef = doc(db, 'quadroAtribuicoes', safeId);
    const payload: TurmaAtribuicao = {
      ...item,
      id: safeId,
      turma: item.turma,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    console.warn('Erro ao salvar atribuição no Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, `quadroAtribuicoes/${safeId}`);
    throw error;
  }
}

// Aliases para conformidade com diferentes nomenclaturas
export const saveQuadroAtribuicao = saveTurmaAtribuicaoToFirestore;
export const saveQuadroAtribuicoes = saveTurmaAtribuicaoToFirestore;

/**
 * Salva um lote de atribuições no Firestore
 */
export async function batchSaveQuadroAtribuicoesToFirestore(items: TurmaAtribuicao[]): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const item of items) {
      const safeId = generateTurmaAtribuicaoId(item.turma || item.id);
      if (item.id && item.id !== safeId) {
        try {
          await deleteDoc(doc(db, 'quadroAtribuicoes', item.id));
        } catch {
          // ignora se não existir
        }
      }
      const docRef = doc(db, 'quadroAtribuicoes', safeId);
      batch.set(docRef, { ...item, id: safeId, turma: item.turma, updatedAt: new Date().toISOString() }, { merge: true });
    }
    await batch.commit();
  } catch (error) {
    console.warn('Erro ao salvar lote de atribuições no Firestore:', error);
    handleFirestoreError(error, OperationType.WRITE, 'quadroAtribuicoes/batch');
    throw error;
  }
}

/**
 * Remove uma atribuição de turma do Firestore (quadroAtribuicoes/{safeId})
 */
export async function deleteTurmaAtribuicaoFromFirestore(turmaName: string): Promise<void> {
  const safeId = generateTurmaAtribuicaoId(turmaName);
  try {
    const docRef = doc(db, 'quadroAtribuicoes', safeId);
    await deleteDoc(docRef);
  } catch (error) {
    console.warn('Erro ao excluir atribuição no Firestore:', error);
    handleFirestoreError(error, OperationType.DELETE, `quadroAtribuicoes/${safeId}`);
    throw error;
  }
}

/**
 * Inscreve-se nas atualizações em tempo real das Normas do Manual (manual_normas).
 * Se a coleção estiver vazia no Firestore, inicializa automaticamente com o conteúdo padrão.
 */
export function subscribeManualNormas(
  onData: (items: ManualNorma[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'manual_normas');
  return onSnapshot(
    colRef,
    async (snap) => {
      clearFirestoreQuotaExceeded();
      if (snap.empty || snap.size < 45) {
        try {
          const seeded = await seedInitialManualNormasIfEmpty();
          onData(seeded);
          return;
        } catch (e) {
          console.warn('Erro ao inicializar manual_normas padrão:', e);
          onData(NORMAS_DATA);
          return;
        }
      }

      const list: ManualNorma[] = [];
      snap.forEach((d) => {
        const data = d.data() as ManualNorma;
        list.push({
          ...data,
          id: d.id,
        });
      });

      list.sort((a, b) => {
        const orderA = a.order ?? 999;
        const orderB = b.order ?? 999;
        return orderA - orderB;
      });

      try {
        localStorage.setItem('crescer_manual_normas_cache', JSON.stringify(list));
      } catch {}

      onData(list);
    },
    (err) => {
      console.warn('Erro na subscription de manual_normas:', err);
      handleFirestoreError(err, OperationType.LIST, 'manual_normas');
      onError?.(err);
      try {
        const cached = localStorage.getItem('crescer_manual_normas_cache');
        if (cached) {
          onData(JSON.parse(cached));
        } else {
          onData(NORMAS_DATA);
        }
      } catch {
        onData(NORMAS_DATA);
      }
    }
  );
}

/**
 * Busca todas as normas salvas no Firestore. Se estiver vazio, realiza o seed padrão.
 */
export async function getManualNormasFromFirestore(): Promise<ManualNorma[]> {
  try {
    const colRef = collection(db, 'manual_normas');
    const snap = await getDocs(colRef);
    if (snap.empty) {
      return await seedInitialManualNormasIfEmpty();
    }
    const list: ManualNorma[] = [];
    snap.forEach((d) => {
      list.push({
        ...(d.data() as ManualNorma),
        id: d.id,
      });
    });
    list.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    try {
      localStorage.setItem('crescer_manual_normas_cache', JSON.stringify(list));
    } catch {}
    return list;
  } catch (error) {
    console.warn('Erro ao buscar manual_normas no Firestore, recorrendo ao cache:', error);
    try {
      const cached = localStorage.getItem('crescer_manual_normas_cache');
      if (cached) return JSON.parse(cached);
    } catch {}
    return NORMAS_DATA;
  }
}

/**
 * Salva ou atualiza uma norma no Firestore (manual_normas/{id})
 */
export async function saveManualNormaToFirestore(norma: ManualNorma): Promise<void> {
  const normaId = norma.id || `norma_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  try {
    const docRef = doc(db, 'manual_normas', normaId);
    const payload: ManualNorma = {
      ...norma,
      id: normaId,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(docRef, payload, { merge: true });
  } catch (error) {
    console.warn(`Erro ao salvar manual_normas/${normaId}:`, error);
    handleFirestoreError(error, OperationType.WRITE, `manual_normas/${normaId}`);
    throw error;
  }
}

/**
 * Exclui uma norma do Firestore (manual_normas/{id})
 */
export async function deleteManualNormaFromFirestore(normaId: string): Promise<void> {
  try {
    const docRef = doc(db, 'manual_normas', normaId);
    await deleteDoc(docRef);
  } catch (error) {
    console.warn(`Erro ao excluir manual_normas/${normaId}:`, error);
    handleFirestoreError(error, OperationType.DELETE, `manual_normas/${normaId}`);
    throw error;
  }
}

/**
 * Inicializa a coleção manual_normas com o acervo oficial de 51 normas do Colégio Crescer
 */
export async function seedInitialManualNormasIfEmpty(): Promise<ManualNorma[]> {
  try {
    const batch = writeBatch(db);
    NORMAS_DATA.forEach((norma) => {
      const docRef = doc(db, 'manual_normas', norma.id);
      batch.set(
        docRef,
        {
          ...norma,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    });
    await batch.commit();
    try {
      localStorage.setItem('crescer_manual_normas_cache', JSON.stringify(NORMAS_DATA));
    } catch {}
    return NORMAS_DATA;
  } catch (err) {
    console.warn('Erro ao popular initial manual_normas:', err);
    return NORMAS_DATA;
  }
}

/**
 * Força a sincronização das 51 normas oficiais dos documentos do Colégio Crescer no Firestore.
 */
export async function syncOfficialManualNormasToFirestore(): Promise<ManualNorma[]> {
  try {
    const batch = writeBatch(db);
    NORMAS_DATA.forEach((norma) => {
      const docRef = doc(db, 'manual_normas', norma.id);
      batch.set(
        docRef,
        {
          ...norma,
          updatedAt: new Date().toISOString(),
          updatedBy: 'Coordenação Fernando Veiga',
        },
        { merge: true }
      );
    });
    await batch.commit();
    try {
      localStorage.setItem('crescer_manual_normas_cache', JSON.stringify(NORMAS_DATA));
    } catch {}
    return NORMAS_DATA;
  } catch (err) {
    console.warn('Erro ao sincronizar manual_normas oficiais no Firestore:', err);
    throw err;
  }
}

/**
 * Salva o registro de aceite e ciência digital de um colaborador no Firestore (normas_aceites/{userId})
 */
export async function saveNormaAceiteToFirestore(aceite: NormaAceite): Promise<void> {
  const docId = aceite.id || `aceite_${aceite.userId}`;
  try {
    const docRef = doc(db, 'normas_aceites', docId);
    const payload: NormaAceite = {
      ...aceite,
      id: docId,
      timestamp: aceite.timestamp || new Date().toISOString(),
    };
    await setDoc(docRef, payload, { merge: true });
    try {
      localStorage.setItem(`crescer_norma_aceite_${aceite.userId}`, JSON.stringify(payload));
    } catch {}
  } catch (error) {
    console.warn(`Erro ao salvar normas_aceites/${docId}:`, error);
    handleFirestoreError(error, OperationType.WRITE, `normas_aceites/${docId}`);
    throw error;
  }
}

/**
 * Recupera o aceite de um usuário específico
 */
export async function getUserNormaAceite(userId: string): Promise<NormaAceite | null> {
  try {
    const docRef = doc(db, 'normas_aceites', `aceite_${userId}`);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      return snap.data() as NormaAceite;
    }
  } catch (error) {
    console.warn(`Erro ao buscar normas_aceites do usuário ${userId}:`, error);
  }
  try {
    const cached = localStorage.getItem(`crescer_norma_aceite_${userId}`);
    if (cached) return JSON.parse(cached);
  } catch {}
  return null;
}

/**
 * Inscreve-se na lista de todos os aceites da equipe no Firestore (para auditoria do Admin)
 */
export function subscribeAllNormasAceites(
  onData: (items: NormaAceite[]) => void,
  onError?: (err: any) => void
): () => void {
  const colRef = collection(db, 'normas_aceites');
  return onSnapshot(
    colRef,
    (snap) => {
      clearFirestoreQuotaExceeded();
      const list: NormaAceite[] = [];
      snap.forEach((d) => {
        list.push(d.data() as NormaAceite);
      });
      list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      onData(list);
    },
    (err) => {
      console.warn('Erro ao escutar normas_aceites no Firestore:', err);
      handleFirestoreError(err, OperationType.LIST, 'normas_aceites');
      onError?.(err);
      onData([]);
    }
  );
}

/**
 * Busca todos os aceites do servidor Firestore
 */
export async function getAllNormasAceites(): Promise<NormaAceite[]> {
  try {
    const colRef = collection(db, 'normas_aceites');
    const snap = await getDocs(colRef);
    const list: NormaAceite[] = [];
    snap.forEach((d) => {
      list.push(d.data() as NormaAceite);
    });
    return list;
  } catch (error) {
    console.warn('Erro ao buscar todos os normas_aceites:', error);
    return [];
  }
}

/**
 * Salva notificação de usuário na coleção 'user_notifications' com prioridade alta e status UNREAD
 */
export async function saveUserNotificationToFirestore(notification: UserNotification): Promise<void> {
  try {
    const payload: UserNotification = {
      ...notification,
      status: notification.status || 'UNREAD',
      read: notification.read ?? false,
    };
    const docRef = doc(db, 'user_notifications', payload.id);
    await setDoc(docRef, payload, { merge: true });
    try {
      const stored = localStorage.getItem(`crescer_notifs_${payload.userId}`);
      const list: UserNotification[] = stored ? JSON.parse(stored) : [];
      const updated = [payload, ...list.filter((n) => n.id !== payload.id)];
      localStorage.setItem(`crescer_notifs_${payload.userId}`, JSON.stringify(updated.slice(0, 30)));
    } catch {}
  } catch (err) {
    console.warn('Erro ao salvar notificação do usuário no Firestore:', err);
    handleFirestoreError(err, OperationType.WRITE, 'user_notifications');
    throw err;
  }
}

/**
 * Escuta notificações do usuário específico em tempo real
 * Filtrada por userId == currentUser.uid AND status == 'UNREAD'
 */
export function subscribeUserNotifications(
  userId: string,
  onData: (notifications: UserNotification[]) => void,
  onError?: (err: any) => void
): () => void {
  if (!userId) {
    onData([]);
    return () => {};
  }
  try {
    const colRef = collection(db, 'user_notifications');
    const q = query(
      colRef,
      where('userId', '==', userId),
      where('status', '==', 'UNREAD')
    );
    return onSnapshot(
      q,
      (snap) => {
        clearFirestoreQuotaExceeded();
        const list: UserNotification[] = [];
        snap.forEach((d) => {
          list.push(d.data() as UserNotification);
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        try {
          localStorage.setItem(`crescer_notifs_${userId}`, JSON.stringify(list.slice(0, 30)));
        } catch {}
        onData(list);
      },
      (err) => {
        console.warn('Erro ao escutar user_notifications com status UNREAD, usando fallback:', err);
        // Fallback resiliente caso existam documentos sem status explícito
        try {
          const fallbackQ = query(colRef, where('userId', '==', userId));
          return onSnapshot(
            fallbackQ,
            (fallbackSnap) => {
              const list: UserNotification[] = [];
              fallbackSnap.forEach((d) => {
                const item = d.data() as UserNotification;
                if (item.status === 'UNREAD' || (!item.read && item.status !== 'READ')) {
                  list.push(item);
                }
              });
              list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
              onData(list);
            },
            (fallbackErr) => {
              handleFirestoreError(fallbackErr, OperationType.LIST, 'user_notifications');
              onError?.(fallbackErr);
              try {
                const cached = localStorage.getItem(`crescer_notifs_${userId}`);
                if (cached) onData(JSON.parse(cached));
                else onData([]);
              } catch {
                onData([]);
              }
            }
          );
        } catch {
          onError?.(err);
          onData([]);
        }
      }
    );
  } catch (e) {
    console.warn('Fallback ao configurar listener de notificações:', e);
    try {
      const cached = localStorage.getItem(`crescer_notifs_${userId}`);
      if (cached) onData(JSON.parse(cached));
      else onData([]);
    } catch {
      onData([]);
    }
    return () => {};
  }
}

/**
 * Marca notificação como lida no Firestore atualizando status para 'READ'
 */
export async function markUserNotificationAsRead(notificationId: string): Promise<void> {
  try {
    const docRef = doc(db, 'user_notifications', notificationId);
    await updateDoc(docRef, {
      read: true,
      status: 'READ',
      readAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('Erro ao marcar notificação como lida:', err);
  }
}

/**
 * Salva registro de lembrete de norma enviado (normas_reminders)
 */
export async function saveNormaReminderToFirestore(reminder: NormaReminderRecord): Promise<void> {
  try {
    const docRef = doc(db, 'normas_reminders', reminder.id);
    await setDoc(docRef, reminder, { merge: true });
    try {
      localStorage.setItem(`crescer_reminder_${reminder.userId}`, JSON.stringify(reminder));
    } catch {}
  } catch (err) {
    console.warn('Erro ao salvar lembrete de norma no Firestore:', err);
    handleFirestoreError(err, OperationType.WRITE, 'normas_reminders');
  }
}

/**
 * Escuta todos os registros de lembrete de normas (normas_reminders) para a auditoria
 */
export function subscribeNormasReminders(
  onData: (reminders: NormaReminderRecord[]) => void,
  onError?: (err: any) => void
): () => void {
  try {
    const colRef = collection(db, 'normas_reminders');
    return onSnapshot(
      colRef,
      (snap) => {
        clearFirestoreQuotaExceeded();
        const list: NormaReminderRecord[] = [];
        snap.forEach((d) => {
          list.push(d.data() as NormaReminderRecord);
        });
        onData(list);
      },
      (err) => {
        console.warn('Erro ao escutar normas_reminders no Firestore:', err);
        onError?.(err);
        onData([]);
      }
    );
  } catch {
    onData([]);
    return () => {};
  }
}

/**
 * Busca todos os lembretes de normas enviados
 */
export async function getAllNormasReminders(): Promise<NormaReminderRecord[]> {
  try {
    const colRef = collection(db, 'normas_reminders');
    const snap = await getDocs(colRef);
    const list: NormaReminderRecord[] = [];
    snap.forEach((d) => {
      list.push(d.data() as NormaReminderRecord);
    });
    return list;
  } catch {
    return [];
  }
}

/**
 * Busca direta no servidor das chamadas (attendanceRecords) via getDocsFromServer.
 * Ignora o cache local do Firestore para sincronizar o painel imediatamente.
 * Quando há filtro por data (targetDate / hoje), entrega 100% dos registros do dia (Rotina e Oficinas)
 * sem truncamento, garantindo integridade nos números e fechamento das chamadas.
 */
export async function fetchRecordsDirectFromServer(
  targetDate?: string,
  limitCount?: number
): Promise<AttendanceRecord[]> {
  const hoje = targetDate || new Date().toISOString().split('T')[0];
  if (isFirestoreQuotaExceeded) {
    const local = loadAttendanceRecords();
    return hoje ? local.filter((r) => r.date === hoje || (r as any).data === hoje) : local;
  }

  const colRef = collection(db, 'attendanceRecords');
  const q = hoje
    ? (limitCount && limitCount > 0
        ? query(colRef, or(where('data', '==', hoje), where('date', '==', hoje)), limit(limitCount))
        : query(colRef, or(where('data', '==', hoje), where('date', '==', hoje))))
    : query(colRef, limit(limitCount && limitCount > 0 ? limitCount : 1500));

  try {
    const snap = await getDocsFromServer(q);
    clearFirestoreQuotaExceeded();
    const list: AttendanceRecord[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (!data) return;
      list.push({
        id: docSnap.id,
        studentId: data.studentId || '',
        date: data.date || data.data || '',
        weekNumber: Number(data.weekNumber) || 1,
        year: Number(data.year) || 2026,
        activity: data.activity || data.tipo || '',
        tipo: data.tipo || data.activity || undefined,
        turma: data.turma || '',
        status: normalizeAttendanceStatus(data.status),
        rawStatus: data.status,
        exitTime: data.exitTime || undefined,
        equipmentMissingDetails: data.equipmentMissingDetails || undefined,
        observation: data.observation || undefined,
        instructorId: data.instructorId || undefined,
        instructorName: data.instructorName || undefined,
        timeSlot: data.timeSlot || undefined,
        createdAt: data.createdAt || new Date().toISOString(),
      });
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'attendanceRecords');
    const local = loadAttendanceRecords();
    return hoje ? local.filter((r) => r.date === hoje || (r as any).data === hoje) : local;
  }
}

/**
 * Busca direta no servidor dos alunos via getDocsFromServer.
 * Ignora o cache local do Firestore para garantir lista atualizada no painel.
 */
export async function fetchStudentsDirectFromServer(): Promise<Student[]> {
  if (isFirestoreQuotaExceeded) {
    return loadStudents();
  }

  try {
    const [alunosRes, studentsRes, deletedRes] = await Promise.allSettled([
      getDocsFromServer(collection(db, 'alunos')),
      getDocsFromServer(collection(db, 'students')),
      getDocFromServer(doc(db, 'settings', 'deleted_student_ids')),
    ]);

    if (alunosRes.status === 'rejected' && studentsRes.status === 'rejected') {
      throw alunosRes.reason;
    }

    clearFirestoreQuotaExceeded();
    const deletedIds = getDeletedStudentIds();
    cloudDeletedStudentIds.forEach((cid) => {
      if (!PROTECTED_MINI_MATERNAL_2026_IDS.has(cid)) deletedIds.add(cid);
    });
    if (deletedRes.status === 'fulfilled' && deletedRes.value.exists()) {
      const ids = deletedRes.value.data()?.ids;
      if (Array.isArray(ids)) {
        ids.forEach((rawId: unknown) => {
          const cid = String(rawId || '').trim();
          if (cid && !PROTECTED_MINI_MATERNAL_2026_IDS.has(cid)) {
            cloudDeletedStudentIds.add(cid);
            markStudentAsDeleted(cid);
            deletedIds.add(cid);
          }
        });
      }
    }

    const rawAlunosMap = new Map<string, any>();
    const rawStudentsMap = new Map<string, any>();
    const alunosMap = new Map<string, any>();
    const studentsMap = new Map<string, any>();

    if (alunosRes.status === 'fulfilled') {
      alunosRes.value.forEach((docSnap) => {
        const data = docSnap.data();
        if (data) {
          rawAlunosMap.set(docSnap.id, { ...data, id: docSnap.id });
          if (!isMockStudent({ id: docSnap.id, name: data.name }) && !deletedIds.has(docSnap.id)) {
            alunosMap.set(docSnap.id, { ...data, id: docSnap.id });
          }
        }
      });
    }

    if (studentsRes.status === 'fulfilled') {
      studentsRes.value.forEach((docSnap) => {
        const data = docSnap.data();
        if (data) {
          rawStudentsMap.set(docSnap.id, { ...data, id: docSnap.id });
          if (!isMockStudent({ id: docSnap.id, name: data.name }) && !deletedIds.has(docSnap.id)) {
            studentsMap.set(docSnap.id, { ...data, id: docSnap.id });
          }
        }
      });
    }

    purgeZombieDeletedDocsInFirestore(rawAlunosMap, rawStudentsMap, deletedIds);

    const mergedDocsMap = new Map<string, any>();
    studentsMap.forEach((val, id) => mergedDocsMap.set(id, val));
    alunosMap.forEach((val, id) => {
      const prev = mergedDocsMap.get(id);
      const winner = pickMostRecentStudentRecord(val, prev);
      if (winner) {
        mergedDocsMap.set(id, winner);
      }
    });

    const list: Student[] = [];
    mergedDocsMap.forEach((data, id) => {
      let normalized = normalizeStudent({ ...data, id });
      const recentGuard = getActiveRecentGuardForStudent(normalized);
      if (recentGuard) {
        const remoteTs = parseUpdatedAtMs(normalized.updatedAt);
        if (remoteTs < recentGuard.updatedAtMs || (remoteTs === recentGuard.updatedAtMs && studentSyncStateDiffers(normalized, recentGuard.student))) {
          normalized = { ...recentGuard.student, id: normalized.id };
        }
      }
      list.push(normalized);
    });
    return deduplicateStudentsList(list, (winner, olderDuplicates) => {
      const duplicateIds = olderDuplicates.map((d) => d.id).filter(Boolean);
      if (duplicateIds.length > 0) {
        scheduleDuplicateReconciliationInFirestore(rawAlunosMap, rawStudentsMap, winner, [winner.id, ...duplicateIds]);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'alunos');
    return loadStudents();
  }
}

/**
 * Busca direta no servidor das turmas via getDocsFromServer.
 */
export async function fetchTurmasDirectFromServer(): Promise<string[]> {
  if (isFirestoreQuotaExceeded) {
    return loadTurmas();
  }

  const colRef = collection(db, 'turmas');
  try {
    const snap = await getDocsFromServer(colRef);
    clearFirestoreQuotaExceeded();
    const list: string[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (data && data.name) {
        list.push(data.name);
      }
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'turmas');
    return loadTurmas();
  }
}

/**
 * Força reconexão direta ao Firestore:
 * 1. Reativa a rede no Firestore com enableNetwork/disableNetwork reset.
 * 2. Realiza busca direta no servidor (getDocsFromServer) em paralelo ignorando o cache local.
 * 3. Limpa o estado de erro de cota (RESOURCE_EXHAUSTED / QuotaExceeded) imediatamente se bem-sucedido.
 */
export async function forceDirectServerSync(targetDate?: string) {
  // Reativa conexão do SDK com o servidor se o usuário solicitou expressamente
  await reconnectFirestore(true);

  // Busca direta no servidor (bypassing cache)
  const [recordsRes, studentsRes, usersRes, turmasRes] = await Promise.allSettled([
    fetchRecordsDirectFromServer(targetDate),
    fetchStudentsDirectFromServer(),
    fetchAllUsersDirectFromServer(true),
    fetchTurmasDirectFromServer(),
  ]);

  const hasSuccess =
    recordsRes.status === 'fulfilled' ||
    studentsRes.status === 'fulfilled' ||
    usersRes.status === 'fulfilled' ||
    turmasRes.status === 'fulfilled';

  if (hasSuccess) {
    clearFirestoreQuotaExceeded();
  }

  return {
    records: recordsRes.status === 'fulfilled' ? recordsRes.value : [],
    students: studentsRes.status === 'fulfilled' ? studentsRes.value : [],
    users: usersRes.status === 'fulfilled' ? usersRes.value : [],
    turmas: turmasRes.status === 'fulfilled' ? turmasRes.value : [],
    hasSuccess,
  };
}

// Auto-inicialização assíncrona após carga completa de todos os módulos
if (typeof window !== 'undefined') {
  setTimeout(() => {
    try {
      if (!isFirestoreQuotaExceeded) {
        reconnectFirestore(false).catch(() => {});
      }
    } catch (e) {
      console.warn('Notice na auto-inicialização do Firebase:', e);
    }
  }, 100);
}
