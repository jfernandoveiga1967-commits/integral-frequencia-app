/**
 * studentImportAuditService.ts
 * Auditoria, backup automático pré-importação e reversão segura de lotes de importação
 * de alunos/turmas do Programa Integral (coleções 'alunos' e 'students').
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
  limit,
} from 'firebase/firestore';
import {
  db,
  batchDeleteStudentsFromFirestore,
  unmarkCloudDeletedStudentIds,
  registerRecentLocalStudentEdit,
} from '../firebase';
import { AttendanceRecord, Student } from '../types';
import { loadStudents, saveStudents, normalizeStudent } from '../utils/storageUtils';
import { normalizeStudentNameForMatching, cleanMatriculaValue, isNumericMatricula } from '../utils/e1Parser';
import { broadcastSyncEvent } from './syncService';

export const IMPORT_BACKUPS_LOCAL_KEY = 'integral_frequencia_import_backups_v1';
const BACKUP_META_DOC_ID = 'student_import_backup_meta';
const BACKUP_CHUNK_PREFIX = 'student_import_backup_chunk_';
const SAFETY_ROLLBACK_DOC_ID = 'student_import_rollback_safety';
const MAX_LOCAL_BACKUPS = 3;
const MAX_CHUNK_CHARS = 600_000; // Margem segura abaixo do limite de 1MB do Firestore

export interface ImportBackupSnapshot {
  batchId: string;
  anoLetivo: number;
  createdAt: string;
  source: 'E1_BATCH' | 'MANUAL_BATCH' | 'SAFETY_ROLLBACK';
  fileName?: string;
  actorName?: string;
  previousStudents: Student[]; // Estado exato anterior de todos os alunos do ano letivo (ou afetados)
  createdIds: string[]; // IDs novos criados pelo lote
  updatedIds: string[]; // IDs pré-existentes sobrescritos pelo lote
  deletedIds: string[]; // IDs excluídos pela reconciliação do lote
  firestoreStored?: boolean;
}

export type AuditedStudentAction = 'DELETE' | 'RESTORE' | 'INACTIVATE' | 'KEEP';

export type AuditedStudentClassification =
  | 'BACKUP_CREATED'
  | 'BACKUP_OVERWRITTEN'
  | 'LIKELY_IMPORTED_NEW'
  | 'PROTECTED_EXISTING';

export interface AuditedStudentEntry {
  student: Student;
  classification: AuditedStudentClassification;
  recommendedAction: AuditedStudentAction;
  evidenceReasons: string[];
  previousSnapshot?: Student;
  turmaChanged?: boolean;
  statusChanged?: boolean;
  activitiesChanged?: boolean;
  hasAttendanceHistory: boolean;
  hasFinancialHistory: boolean;
  hasCustomScheduleOrPlan: boolean;
  inAlunosCollection: boolean;
  inStudentsCollection: boolean;
}

export interface DetectedImportBatch {
  batchKey: string;
  timestampIso: string;
  label: string;
  importBatchId?: string;
  origemImportacao?: string;
  studentCount: number;
  likelyNewCount: number;
  protectedCount: number;
  backupCreatedCount: number;
  backupOverwrittenCount: number;
  entries: AuditedStudentEntry[];
  matchedBackup?: ImportBackupSnapshot;
}

export interface ImportAuditEvidenceSummary {
  attendanceRecordsChecked: number;
  financialProfilesChecked: number;
  financialPaymentsChecked: number;
  extraDaysChecked: number;
  daySwapsChecked: number;
  cloudDeletedCount: number;
  sourceWarnings: string[];
}

export interface ImportAuditResult {
  anoLetivo: number;
  auditedAt: string;
  totalStudentsInYear: number;
  batches: DetectedImportBatch[];
  backups: ImportBackupSnapshot[];
  evidenceSummary: ImportAuditEvidenceSummary;
}

export interface RevertExecutionResult {
  deletedCount: number;
  restoredCount: number;
  inactivatedCount: number;
  recreatedDeletedCount: number;
  safetyBackupId: string;
  updatedStudentsList: Student[];
}

function getStudentYear(s: Partial<Student> | null | undefined): number {
  if (!s) return 2026;
  return s.anoLetivo !== undefined && s.anoLetivo !== null ? Number(s.anoLetivo) : 2026;
}

function isStudentStatusInactive(s?: Partial<Student> | null): boolean {
  if (!s) return false;
  const st = String(s.status || '').toLowerCase().trim();
  const stMat = String(s.statusMatricula || '').toLowerCase().trim();
  return (
    st === 'inativo' ||
    st === 'cancelado' ||
    st === 'trancado' ||
    stMat === 'inativo' ||
    stMat === 'cancelado' ||
    stMat === 'trancado'
  );
}

function readLocalImportBackups(): ImportBackupSnapshot[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(IMPORT_BACKUPS_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[importAudit] Falha ao ler backups locais:', err);
    return [];
  }
}

function writeLocalImportBackups(backups: ImportBackupSnapshot[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const trimmed = backups
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MAX_LOCAL_BACKUPS);
    localStorage.setItem(IMPORT_BACKUPS_LOCAL_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn('[importAudit] Aviso ao salvar backup local (espaço insuficiente ou bloqueado):', err);
  }
}

/**
 * Compacta um Student para caber com segurança no snapshot de backup (preservando todos os campos essenciais).
 */
function sanitizeStudentForBackup(s: Student): Student {
  const clone: Record<string, any> = {};
  Object.entries(s).forEach(([k, v]) => {
    if (v !== undefined) clone[k] = v;
  });
  return clone as Student;
}

/**
 * Salva um backup automático completo ANTES de qualquer importação em lote ou reversão.
 * Persiste no localStorage e em 'settings/student_import_backup_meta' (+ chunks) no Firestore.
 */
export async function savePreImportBackupSnapshot(
  snapshot: Omit<ImportBackupSnapshot, 'firestoreStored'>
): Promise<ImportBackupSnapshot> {
  const cleanSnapshot: ImportBackupSnapshot = {
    ...snapshot,
    previousStudents: snapshot.previousStudents.map(sanitizeStudentForBackup),
    firestoreStored: false,
  };

  // 1. Espelho local imediato
  const existingLocal = readLocalImportBackups().filter((b) => b.batchId !== cleanSnapshot.batchId);
  writeLocalImportBackups([cleanSnapshot, ...existingLocal]);

  // 2. Persistência no Firestore (chunked para nunca estourar 1MB)
  try {
    const serialized = JSON.stringify(cleanSnapshot.previousStudents);
    const isSafety = cleanSnapshot.source === 'SAFETY_ROLLBACK';
    const metaDocId = isSafety ? SAFETY_ROLLBACK_DOC_ID : BACKUP_META_DOC_ID;
    const chunkPrefix = isSafety ? `${SAFETY_ROLLBACK_DOC_ID}_chunk_` : BACKUP_CHUNK_PREFIX;

    const totalChunks = Math.max(1, Math.ceil(serialized.length / MAX_CHUNK_CHARS));
    const batch = writeBatch(db);
    for (let i = 0; i < totalChunks; i++) {
      const slice = serialized.slice(i * MAX_CHUNK_CHARS, (i + 1) * MAX_CHUNK_CHARS);
      batch.set(doc(db, 'settings', `${chunkPrefix}${i}`), {
        batchId: cleanSnapshot.batchId,
        chunkIndex: i,
        totalChunks,
        data: slice,
        updatedAt: cleanSnapshot.createdAt,
      });
    }
    batch.set(doc(db, 'settings', metaDocId), {
      batchId: cleanSnapshot.batchId,
      anoLetivo: cleanSnapshot.anoLetivo,
      createdAt: cleanSnapshot.createdAt,
      source: cleanSnapshot.source,
      fileName: cleanSnapshot.fileName || '',
      actorName: cleanSnapshot.actorName || '',
      previousCount: cleanSnapshot.previousStudents.length,
      createdIds: cleanSnapshot.createdIds,
      updatedIds: cleanSnapshot.updatedIds,
      deletedIds: cleanSnapshot.deletedIds,
      totalChunks,
      updatedAt: cleanSnapshot.createdAt,
    });
    await batch.commit();
    cleanSnapshot.firestoreStored = true;

    const refreshedLocal = readLocalImportBackups().map((b) =>
      b.batchId === cleanSnapshot.batchId ? cleanSnapshot : b
    );
    writeLocalImportBackups(refreshedLocal);
  } catch (err) {
    console.warn('[importAudit] Backup salvo localmente; aviso ao gravar no Firestore:', err);
  }

  return cleanSnapshot;
}

async function loadCloudBackupByMeta(
  metaDocId: string,
  chunkPrefix: string
): Promise<ImportBackupSnapshot | null> {
  try {
    const metaSnap = await getDoc(doc(db, 'settings', metaDocId));
    if (!metaSnap.exists()) return null;
    const meta = metaSnap.data() as any;
    const totalChunks = Number(meta.totalChunks || 0);
    if (!meta.batchId || totalChunks <= 0) return null;

    const chunkDocs = await Promise.all(
      Array.from({ length: totalChunks }, (_, idx) => getDoc(doc(db, 'settings', `${chunkPrefix}${idx}`)))
    );
    const joined = chunkDocs
      .map((snap) => (snap.exists() ? String((snap.data() as any)?.data || '') : ''))
      .join('');
    if (!joined) return null;

    const previousStudents = JSON.parse(joined) as Student[];
    return {
      batchId: String(meta.batchId),
      anoLetivo: Number(meta.anoLetivo || 2026),
      createdAt: String(meta.createdAt || meta.updatedAt || ''),
      source: meta.source || 'E1_BATCH',
      fileName: meta.fileName || '',
      actorName: meta.actorName || '',
      previousStudents: Array.isArray(previousStudents) ? previousStudents : [],
      createdIds: Array.isArray(meta.createdIds) ? meta.createdIds : [],
      updatedIds: Array.isArray(meta.updatedIds) ? meta.updatedIds : [],
      deletedIds: Array.isArray(meta.deletedIds) ? meta.deletedIds : [],
      firestoreStored: true,
    };
  } catch (err) {
    console.warn(`[importAudit] Não foi possível carregar backup cloud (${metaDocId}):`, err);
    return null;
  }
}

export async function loadAvailableImportBackups(anoLetivo?: number): Promise<ImportBackupSnapshot[]> {
  const map = new Map<string, ImportBackupSnapshot>();

  const [cloudLatest, cloudSafety] = await Promise.all([
    loadCloudBackupByMeta(BACKUP_META_DOC_ID, BACKUP_CHUNK_PREFIX),
    loadCloudBackupByMeta(SAFETY_ROLLBACK_DOC_ID, `${SAFETY_ROLLBACK_DOC_ID}_chunk_`),
  ]);

  if (cloudLatest) map.set(cloudLatest.batchId, cloudLatest);
  if (cloudSafety) map.set(cloudSafety.batchId, cloudSafety);

  readLocalImportBackups().forEach((b) => {
    if (b?.batchId && !map.has(b.batchId)) {
      map.set(b.batchId, b);
    }
  });

  const all = Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  if (anoLetivo !== undefined) {
    return all.filter((b) => Number(b.anoLetivo) === Number(anoLetivo));
  }
  return all;
}

function formatTimestampLabel(iso: string): string {
  if (!iso) return 'Sem data';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function truncateToSecondKey(iso?: string): string {
  if (!iso) return 'sem-data';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  d.setMilliseconds(0);
  return d.toISOString();
}

function buildEvidenceSetsFromDocs(
  localRecords: AttendanceRecord[] = []
) {
  const attendanceIds = new Set<string>();
  const attendanceNames = new Set<string>();
  const financialProfileIds = new Set<string>();
  const financialPaymentIds = new Set<string>();
  const financialPaymentNames = new Set<string>();
  const extraOrSwapIds = new Set<string>();

  localRecords.forEach((rec) => {
    if (rec?.studentId) attendanceIds.add(String(rec.studentId));
  });

  return {
    attendanceIds,
    attendanceNames,
    financialProfileIds,
    financialPaymentIds,
    financialPaymentNames,
    extraOrSwapIds,
  };
}

/**
 * Audita os registros ao vivo no Firestore ('alunos' e 'students') para o ano letivo selecionado,
 * cruza com coleções históricas intactas (chamadas, financeiro, pagamentos, dias extras, backups)
 * e agrupa por lote de importação (importBatchId ou timestamp exato de updatedAt).
 */
export async function analyzeStudentImportBatches(
  anoLetivo: number,
  localRecords: AttendanceRecord[] = []
): Promise<ImportAuditResult> {
  const warnings: string[] = [];
  const docMap = new Map<
    string,
    { student: Student; inAlunos: boolean; inStudents: boolean }
  >();

  // 1. Ler todos os alunos do ano letivo ao vivo em 'alunos' e 'students'
  const [alunosRes, studentsRes] = await Promise.allSettled([
    getDocs(collection(db, 'alunos')),
    getDocs(collection(db, 'students')),
  ]);

  const registerDoc = (raw: any, docId: string, source: 'alunos' | 'students') => {
    if (!raw || !docId) return;
    const docYear = raw.anoLetivo !== undefined && raw.anoLetivo !== null ? Number(raw.anoLetivo) : 2026;
    if (docYear !== anoLetivo) return;
    const normalized = normalizeStudent({ ...raw, id: docId, anoLetivo: docYear });
    const existing = docMap.get(docId);
    if (!existing) {
      docMap.set(docId, {
        student: normalized,
        inAlunos: source === 'alunos',
        inStudents: source === 'students',
      });
    } else {
      const prevTime = existing.student.updatedAt ? new Date(existing.student.updatedAt).getTime() : 0;
      const nextTime = normalized.updatedAt ? new Date(normalized.updatedAt).getTime() : 0;
      docMap.set(docId, {
        student: nextTime >= prevTime ? normalized : existing.student,
        inAlunos: existing.inAlunos || source === 'alunos',
        inStudents: existing.inStudents || source === 'students',
      });
    }
  };

  if (alunosRes.status === 'fulfilled') {
    alunosRes.value.forEach((d) => registerDoc(d.data(), d.id, 'alunos'));
  } else {
    warnings.push('Não foi possível consultar a coleção alunos no Firestore.');
  }

  if (studentsRes.status === 'fulfilled') {
    studentsRes.value.forEach((d) => registerDoc(d.data(), d.id, 'students'));
  } else {
    warnings.push('Não foi possível consultar a coleção students no Firestore.');
  }

  // 2. Cruzamento read-only com evidências históricas intactas do Integral
  const ev = buildEvidenceSetsFromDocs(localRecords);
  let attendanceRecordsChecked = localRecords.length;
  let financialProfilesChecked = 0;
  let financialPaymentsChecked = 0;
  let extraDaysChecked = 0;
  let daySwapsChecked = 0;
  let cloudDeletedCount = 0;

  const [
    attRecRes,
    attLegacyRes,
    finProfRes,
    finPayRes,
    extraDaysRes,
    daySwapsRes,
    deletedMetaRes,
    backups,
  ] = await Promise.all([
    getDocs(query(collection(db, 'attendanceRecords'), limit(5000))).catch(() => null),
    getDocs(query(collection(db, 'attendance'), limit(5000))).catch(() => null),
    getDocs(query(collection(db, 'studentFinancialProfiles'), limit(2000))).catch(() => null),
    getDocs(query(collection(db, 'financialPayments'), limit(5000))).catch(() => null),
    getDocs(query(collection(db, 'extraDays'), limit(2000))).catch(() => null),
    getDocs(query(collection(db, 'daySwaps'), limit(2000))).catch(() => null),
    getDoc(doc(db, 'settings', 'deleted_student_ids')).catch(() => null),
    loadAvailableImportBackups(anoLetivo),
  ]);

  const consumeAttendanceSnap = (snap: any) => {
    if (!snap) return;
    snap.forEach((d: any) => {
      attendanceRecordsChecked += 1;
      const data = d.data() || {};
      if (data.studentId) ev.attendanceIds.add(String(data.studentId));
      if (data.studentName) {
        const norm = normalizeStudentNameForMatching(String(data.studentName));
        if (norm) ev.attendanceNames.add(norm);
      }
      if (data.records && typeof data.records === 'object') {
        Object.keys(data.records).forEach((sid) => ev.attendanceIds.add(String(sid)));
      }
    });
  };
  consumeAttendanceSnap(attRecRes);
  consumeAttendanceSnap(attLegacyRes);
  if (!attRecRes && !attLegacyRes) warnings.push('Coleções de chamada indisponíveis para cruzamento.');

  if (finProfRes) {
    finProfRes.forEach((d) => {
      financialProfilesChecked += 1;
      const data = d.data() || {};
      ev.financialProfileIds.add(d.id);
      if (data.studentId) ev.financialProfileIds.add(String(data.studentId));
    });
  } else {
    warnings.push('Perfis financeiros indisponíveis para cruzamento.');
  }

  if (finPayRes) {
    finPayRes.forEach((d) => {
      financialPaymentsChecked += 1;
      const data = d.data() || {};
      if (data.studentId) ev.financialPaymentIds.add(String(data.studentId));
      if (data.studentName) {
        const norm = normalizeStudentNameForMatching(String(data.studentName));
        if (norm) ev.financialPaymentNames.add(norm);
      }
    });
  } else {
    warnings.push('Pagamentos financeiros indisponíveis para cruzamento.');
  }

  if (extraDaysRes) {
    extraDaysRes.forEach((d) => {
      extraDaysChecked += 1;
      const data = d.data() || {};
      if (data.studentId) ev.extraOrSwapIds.add(String(data.studentId));
    });
  }

  if (daySwapsRes) {
    daySwapsRes.forEach((d) => {
      daySwapsChecked += 1;
      const data = d.data() || {};
      if (data.studentId) ev.extraOrSwapIds.add(String(data.studentId));
    });
  }

  if (deletedMetaRes && deletedMetaRes.exists()) {
    const ids = (deletedMetaRes.data() as any)?.ids;
    cloudDeletedCount = Array.isArray(ids) ? ids.length : 0;
  }

  // 3. Agrupar documentos por lote (importBatchId ou updatedAt truncado no segundo)
  const batchGroups = new Map<
    string,
    {
      batchKey: string;
      timestampIso: string;
      importBatchId?: string;
      origemImportacao?: string;
      items: Array<{ student: Student; inAlunos: boolean; inStudents: boolean }>;
    }
  >();

  docMap.forEach((item) => {
    const st = item.student;
    const key = st.importBatchId
      ? `batch:${st.importBatchId}`
      : `ts:${truncateToSecondKey(st.importedAt || st.updatedAt)}`;
    const existing = batchGroups.get(key);
    if (!existing) {
      batchGroups.set(key, {
        batchKey: key,
        timestampIso: st.importedAt || st.updatedAt || '',
        importBatchId: st.importBatchId,
        origemImportacao: st.origemImportacao,
        items: [item],
      });
    } else {
      existing.items.push(item);
      if (!existing.timestampIso && (st.importedAt || st.updatedAt)) {
        existing.timestampIso = st.importedAt || st.updatedAt || '';
      }
    }
  });

  // Ordenar lotes do mais recente para o mais antigo (manter lotes com >= 2 alunos)
  const sortedBatchesRaw = Array.from(batchGroups.values())
    .filter((g) => g.items.length >= 2)
    .sort((a, b) => {
      const aTime = a.timestampIso ? new Date(a.timestampIso).getTime() : 0;
      const bTime = b.timestampIso ? new Date(b.timestampIso).getTime() : 0;
      return bTime - aTime;
    });

  const batches: DetectedImportBatch[] = sortedBatchesRaw.map((grp) => {
    const matchedBackup = backups.find(
      (b) =>
        (grp.importBatchId && b.batchId === grp.importBatchId) ||
        (grp.timestampIso &&
          b.source !== 'SAFETY_ROLLBACK' &&
          Math.abs(new Date(b.createdAt).getTime() - new Date(grp.timestampIso).getTime()) < 120_000)
    );
    const prevById = new Map<string, Student>();
    if (matchedBackup) {
      matchedBackup.previousStudents.forEach((ps) => {
        if (ps?.id) prevById.set(ps.id, ps);
      });
    }

    const entries: AuditedStudentEntry[] = grp.items
      .map(({ student, inAlunos, inStudents }) => {
        const normName = normalizeStudentNameForMatching(student.name);
        const evidenceReasons: string[] = [];

        const hasAttendanceHistory =
          ev.attendanceIds.has(student.id) || (Boolean(normName) && ev.attendanceNames.has(normName));
        if (hasAttendanceHistory) evidenceReasons.push('Histórico de chamada');

        const hasFinancialProfile = ev.financialProfileIds.has(student.id);
        const hasFinancialPayment =
          ev.financialPaymentIds.has(student.id) ||
          (Boolean(normName) && ev.financialPaymentNames.has(normName));
        const hasFinancialHistory = hasFinancialProfile || hasFinancialPayment;
        if (hasFinancialProfile) evidenceReasons.push('Perfil financeiro');
        if (hasFinancialPayment) evidenceReasons.push('Pagamento registrado');

        const hasExtraOrSwap =
          ev.extraOrSwapIds.has(student.id) ||
          (Array.isArray(student.diasExtrasAvulsos) && student.diasExtrasAvulsos.length > 0) ||
          (Array.isArray(student.trocasDias) && student.trocasDias.length > 0);
        if (hasExtraOrSwap) evidenceReasons.push('Dia extra / troca');

        const extraActivities = (student.activities || []).filter(
          (a) => String(a).trim().toLowerCase() !== 'rotina'
        );
        if (extraActivities.length > 0) {
          evidenceReasons.push(`Oficinas: ${extraActivities.slice(0, 2).join(', ')}`);
        }

        const hasCustomHorarios = Boolean(
          student.horariosSaida && Object.keys(student.horariosSaida).some((k) => Boolean((student.horariosSaida as any)[k]))
        );
        if (hasCustomHorarios) evidenceReasons.push('Horários customizados');

        const hasDiscount = Number(student.descontoBolsa || 0) > 0;
        if (hasDiscount) evidenceReasons.push('Bolsa/desconto');

        const hasTransport = student.tipoSaida === 'TRANSPORTE_ESCOLAR' || Boolean(student.nomeCondutor?.trim());
        if (hasTransport) evidenceReasons.push('Transporte escolar');

        const hasNotes = Boolean(student.notes?.trim());
        if (hasNotes) evidenceReasons.push('Observações cadastrais');

        const isLegacyId = !student.id.startsWith(`aluno_${anoLetivo}_`);
        if (isLegacyId) evidenceReasons.push('ID legado (pré-lote E1)');

        const hasCustomScheduleOrPlan =
          extraActivities.length > 0 || hasCustomHorarios || hasDiscount || hasTransport;

        const prevSnap = prevById.get(student.id);
        let classification: AuditedStudentClassification;
        let recommendedAction: AuditedStudentAction;
        let turmaChanged = false;
        let statusChanged = false;
        let activitiesChanged = false;

        if (matchedBackup) {
          if (matchedBackup.createdIds.includes(student.id) || !prevSnap) {
            classification = 'BACKUP_CREATED';
            recommendedAction = 'DELETE';
            evidenceReasons.unshift('Criado neste lote (backup)');
          } else {
            turmaChanged = prevSnap.turma !== student.turma;
            statusChanged =
              (prevSnap.status || 'ativo') !== (student.status || 'ativo') ||
              (prevSnap.statusMatricula || 'ativo') !== (student.statusMatricula || 'ativo');
            activitiesChanged =
              JSON.stringify([...(prevSnap.activities || [])].sort()) !==
              JSON.stringify([...(student.activities || [])].sort());
            if (turmaChanged || statusChanged || activitiesChanged) {
              classification = 'BACKUP_OVERWRITTEN';
              recommendedAction = 'RESTORE';
              evidenceReasons.unshift('Alterado neste lote (backup disponível)');
            } else {
              classification = 'PROTECTED_EXISTING';
              recommendedAction = 'KEEP';
              evidenceReasons.unshift('Sem alteração em relação ao backup');
            }
          }
        } else {
          const hasStrongProof =
            hasAttendanceHistory ||
            hasFinancialHistory ||
            hasExtraOrSwap ||
            hasCustomScheduleOrPlan ||
            hasNotes ||
            isLegacyId;

          if (hasStrongProof) {
            classification = 'PROTECTED_EXISTING';
            recommendedAction = 'KEEP';
          } else {
            classification = 'LIKELY_IMPORTED_NEW';
            recommendedAction = 'DELETE';
          }
        }

        return {
          student,
          classification,
          recommendedAction,
          evidenceReasons,
          previousSnapshot: prevSnap,
          turmaChanged,
          statusChanged,
          activitiesChanged,
          hasAttendanceHistory,
          hasFinancialHistory,
          hasCustomScheduleOrPlan,
          inAlunosCollection: inAlunos,
          inStudentsCollection: inStudents,
        };
      })
      .sort((a, b) => {
        const order: Record<AuditedStudentClassification, number> = {
          BACKUP_CREATED: 0,
          LIKELY_IMPORTED_NEW: 1,
          BACKUP_OVERWRITTEN: 2,
          PROTECTED_EXISTING: 3,
        };
        if (order[a.classification] !== order[b.classification]) {
          return order[a.classification] - order[b.classification];
        }
        return (a.student.name || '').localeCompare(b.student.name || '', 'pt-BR');
      });

    return {
      batchKey: grp.batchKey,
      timestampIso: grp.timestampIso,
      label: formatTimestampLabel(grp.timestampIso),
      importBatchId: grp.importBatchId,
      origemImportacao: grp.origemImportacao,
      studentCount: entries.length,
      likelyNewCount: entries.filter((e) => e.classification === 'LIKELY_IMPORTED_NEW').length,
      protectedCount: entries.filter((e) => e.classification === 'PROTECTED_EXISTING').length,
      backupCreatedCount: entries.filter((e) => e.classification === 'BACKUP_CREATED').length,
      backupOverwrittenCount: entries.filter((e) => e.classification === 'BACKUP_OVERWRITTEN').length,
      entries,
      matchedBackup,
    };
  });

  return {
    anoLetivo,
    auditedAt: new Date().toISOString(),
    totalStudentsInYear: docMap.size,
    batches,
    backups,
    evidenceSummary: {
      attendanceRecordsChecked,
      financialProfilesChecked,
      financialPaymentsChecked,
      extraDaysChecked,
      daySwapsChecked,
      cloudDeletedCount,
      sourceWarnings: warnings,
    },
  };
}

/**
 * Executa a reversão segura dos alunos selecionados, sempre salvando um backup de segurança antes.
 */
export async function executeImportRevert(params: {
  anoLetivo: number;
  idsToDelete: string[];
  studentsToRestore: Student[];
  idsToInactivate: string[];
  deletedStudentsToRecreate?: Student[];
  actorName?: string;
  currentStudents?: Student[];
}): Promise<RevertExecutionResult> {
  const {
    anoLetivo,
    idsToDelete,
    studentsToRestore,
    idsToInactivate,
    deletedStudentsToRecreate = [],
    actorName = 'Coordenador',
    currentStudents,
  } = params;

  const currentLocal = currentStudents && currentStudents.length > 0 ? currentStudents : loadStudents();
  const safetyBatchId = `safety_revert_${anoLetivo}_${Date.now()}`;
  const nowIso = new Date().toISOString();

  // 1. Backup de segurança obrigatório ANTES de qualquer exclusão ou restauração
  await savePreImportBackupSnapshot({
    batchId: safetyBatchId,
    anoLetivo,
    createdAt: nowIso,
    source: 'SAFETY_ROLLBACK',
    fileName: `rollback_seguranca_${anoLetivo}`,
    actorName,
    previousStudents: currentLocal.filter((s) => getStudentYear(s) === anoLetivo),
    createdIds: [],
    updatedIds: [...studentsToRestore.map((s) => s.id), ...idsToInactivate],
    deletedIds: idsToDelete,
  });

  // 2. Exclusão em lote dos IDs criados indevidamente (coleções 'alunos' e 'students')
  const uniqueDeleteIds = Array.from(new Set(idsToDelete.filter(Boolean)));
  let deletedCount = 0;
  if (uniqueDeleteIds.length > 0) {
    deletedCount = await batchDeleteStudentsFromFirestore(uniqueDeleteIds);
  }

  // 3. Restauração exata de registros sobrescritos + recriação de alunos ausentes excluídos por backup
  const docsToUpsert = new Map<string, Student>();
  studentsToRestore.forEach((s) => {
    if (s?.id) docsToUpsert.set(s.id, { ...s, updatedAt: nowIso });
  });
  deletedStudentsToRecreate.forEach((s) => {
    if (s?.id) docsToUpsert.set(s.id, { ...s, updatedAt: nowIso });
  });

  // 4. Inativação opcional não destrutiva para registros ambíguos
  const currentById = new Map<string, Student>();
  currentLocal.forEach((s) => {
    if (s?.id) currentById.set(s.id, s);
  });
  let inactivatedCount = 0;
  const uniqueInactivateIds = Array.from(new Set(idsToInactivate.filter(Boolean)));
  uniqueInactivateIds.forEach((id) => {
    const existing = currentById.get(id);
    if (!existing) return;
    if (!isStudentStatusInactive(existing)) inactivatedCount += 1;
    docsToUpsert.set(id, {
      ...existing,
      status: 'inativo',
      statusMatricula: 'inativo',
      inactivationDate: existing.inactivationDate || nowIso.slice(0, 10),
      inactivationReason:
        existing.inactivationReason || 'Revertido após importação indevida em lote',
      updatedAt: nowIso,
    });
  });

  const upsertList = Array.from(docsToUpsert.values());
  if (upsertList.length > 0) {
    await unmarkCloudDeletedStudentIds(upsertList.map((s) => s.id));
    upsertList.forEach((s) => registerRecentLocalStudentEdit(s));

    const CHUNK = 150;
    for (let i = 0; i < upsertList.length; i += CHUNK) {
      const slice = upsertList.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      slice.forEach((st) => {
        const payload = sanitizeStudentForBackup(st);
        batch.set(doc(db, 'alunos', st.id), payload);
        batch.set(doc(db, 'students', st.id), payload);
      });
      await batch.commit();
    }
  }

  // 5. Atualiza cache local, estado global e dispara broadcast de sincronização
  const deletedSet = new Set(uniqueDeleteIds);
  const updatedMap = new Map<string, Student>();
  currentLocal.forEach((s) => {
    if (s?.id && !deletedSet.has(s.id)) updatedMap.set(s.id, s);
  });
  upsertList.forEach((s) => updatedMap.set(s.id, s));
  const updatedStudentsList = Array.from(updatedMap.values());

  saveStudents(updatedStudentsList);
  broadcastSyncEvent('SYNC_STUDENTS', updatedStudentsList);

  return {
    deletedCount: deletedCount || uniqueDeleteIds.length,
    restoredCount: studentsToRestore.length,
    inactivatedCount,
    recreatedDeletedCount: deletedStudentsToRecreate.length,
    safetyBackupId: safetyBatchId,
    updatedStudentsList,
  };
}

/**
 * Gera download de backup JSON local para auditoria antes da reversão.
 */
export function downloadAuditBackupJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Calcula prévia detalhada do impacto de uma importação E1 antes de gravar no Firestore.
 */
export interface E1ImportImpactPreview {
  totalInFile: number;
  newStudents: Array<{ name: string; turma: string; matricula?: string }>;
  existingUpdated: Array<{ id: string; name: string; oldTurma: string; newTurma: string; turmaChanged: boolean }>;
  inactiveToReactivate: Array<{ id: string; name: string; turma: string; status: string }>;
  absentToDelete: Array<{ id: string; name: string; turma: string }>;
  currentActiveCount: number;
  isMassImportRisk: boolean;
}

export function computeE1ImportImpactPreview(
  validE1Students: Array<{ name: string; turma: string; matricula?: string }>,
  existingStudents: Student[],
  targetYear: number
): E1ImportImpactPreview {
  const regularExisting = (existingStudents || []).filter((ex) => {
    if (!ex || !ex.id) return false;
    if (getStudentYear(ex) !== targetYear) return false;
    if ((ex.tipoContrato || 'regular') === 'avulso') return false;
    return true;
  });

  const currentActiveCount = regularExisting.filter((ex) => !isStudentStatusInactive(ex)).length;
  const matchedExistingIds = new Set<string>();
  const newStudents: E1ImportImpactPreview['newStudents'] = [];
  const existingUpdated: E1ImportImpactPreview['existingUpdated'] = [];
  const inactiveToReactivate: E1ImportImpactPreview['inactiveToReactivate'] = [];

  validE1Students.forEach((st) => {
    const cleanMat = cleanMatriculaValue(st.matricula || '');
    const normName = normalizeStudentNameForMatching(st.name);
    const match = regularExisting.find((ex) => {
      const exMat = ex.matricula ? cleanMatriculaValue(ex.matricula) : '';
      if (cleanMat && isNumericMatricula(cleanMat) && exMat && isNumericMatricula(exMat)) {
        return cleanMat === exMat;
      }
      const exNorm = normalizeStudentNameForMatching(ex.name);
      return Boolean(exNorm && normName && exNorm === normName);
    });

    if (!match) {
      newStudents.push({ name: st.name, turma: st.turma, matricula: cleanMat || undefined });
    } else {
      matchedExistingIds.add(match.id);
      const turmaChanged = match.turma !== st.turma;
      existingUpdated.push({
        id: match.id,
        name: match.name,
        oldTurma: match.turma,
        newTurma: st.turma,
        turmaChanged,
      });
      if (isStudentStatusInactive(match)) {
        inactiveToReactivate.push({
          id: match.id,
          name: match.name,
          turma: match.turma,
          status: match.status || match.statusMatricula || 'inativo',
        });
      }
    }
  });

  const absentToDelete = regularExisting
    .filter((ex) => !matchedExistingIds.has(ex.id))
    .map((ex) => ({ id: ex.id, name: ex.name, turma: ex.turma }));

  const isMassImportRisk =
    newStudents.length >= 10 ||
    (currentActiveCount > 0 && newStudents.length > currentActiveCount * 0.25) ||
    inactiveToReactivate.length > 0 ||
    absentToDelete.length > 0;

  return {
    totalInFile: validE1Students.length,
    newStudents,
    existingUpdated,
    inactiveToReactivate,
    absentToDelete,
    currentActiveCount,
    isMassImportRisk,
  };
}
