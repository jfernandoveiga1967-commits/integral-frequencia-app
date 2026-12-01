import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  QuadroAtribuicaoSnapshotItem,
  QuadroAtribuicoesSnapshot,
  TurmaAtribuicao,
  TurmaType,
} from '../types';
import { toISODateString } from '../utils/dateUtils';
import {
  generateTurmaAtribuicaoId,
  getDefaultHorarioTurnoForTurma,
} from '../utils/atribuicoesStorage';
import { broadcastSyncEvent, subscribeToSyncEvents } from './syncService';

export const QUADRO_HISTORY_COLLECTION = 'quadroAtribuicoesHistory';
export const LOCAL_QUADRO_HISTORY_STORAGE_KEY = 'colegio_crescer_quadro_history_v1';

function cleanUndefinedDeep<T>(val: T): T {
  if (Array.isArray(val)) {
    return val.map((item) => cleanUndefinedDeep(item)) as unknown as T;
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = cleanUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return val;
}

function normalizeText(value?: string | null): string {
  return (value || '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function formatSnapshotDateBR(isoDate?: string | null): string {
  const raw = (isoDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw || '—';
  const [y, m, d] = raw.split('-');
  return `${d}/${m}/${y}`;
}

export function formatSnapshotDateTimeBR(isoTimestamp?: string | null): string {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return isoTimestamp;
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function turmaAtribuicaoToSnapshotItem(
  item: TurmaAtribuicao
): QuadroAtribuicaoSnapshotItem {
  const monitoraName = (item.monitoraName || '').trim();
  const monitoraAssistenteName = (item.monitoraAssistenteName || '').trim();
  const monitors = [monitoraName, monitoraAssistenteName].filter(Boolean);

  return cleanUndefinedDeep({
    id: item.id || generateTurmaAtribuicaoId(item.turma),
    turma: item.turma,
    ...(item.adiId ? { adiId: item.adiId } : {}),
    adiName: (item.adiName || '').trim(),
    ...(item.adiPhone && item.adiPhone.trim() ? { adiPhone: item.adiPhone.trim() } : {}),
    monitors,
    ...(item.monitoraId ? { monitoraId: item.monitoraId } : {}),
    ...(monitoraName ? { monitoraName } : {}),
    ...(item.monitoraPhone && item.monitoraPhone.trim()
      ? { monitoraPhone: item.monitoraPhone.trim() }
      : {}),
    ...(item.monitoraAssistenteId ? { monitoraAssistenteId: item.monitoraAssistenteId } : {}),
    ...(monitoraAssistenteName ? { monitoraAssistenteName } : {}),
    ...(item.monitoraAssistentePhone && item.monitoraAssistentePhone.trim()
      ? { monitoraAssistentePhone: item.monitoraAssistentePhone.trim() }
      : {}),
    ...(item.horarioTurno && item.horarioTurno.trim()
      ? { horarioTurno: item.horarioTurno.trim() }
      : { horarioTurno: getDefaultHorarioTurnoForTurma(item.turma) }),
    ...(item.espacoBase && item.espacoBase.trim()
      ? { espacoBase: item.espacoBase.trim() }
      : {}),
    ...(item.observacao && item.observacao.trim()
      ? { notes: item.observacao.trim() }
      : {}),
  });
}

export function snapshotItemToTurmaAtribuicao(
  item: QuadroAtribuicaoSnapshotItem
): TurmaAtribuicao {
  const monitors = Array.isArray(item.monitors) ? item.monitors.filter(Boolean) : [];
  const monitoraName = (item.monitoraName || monitors[0] || '').trim();
  const monitoraAssistenteName = (item.monitoraAssistenteName || monitors[1] || '').trim();

  return {
    id: item.id || generateTurmaAtribuicaoId(item.turma),
    turma: item.turma as TurmaType,
    monitoraId: item.monitoraId || '',
    monitoraName,
    monitoraPhone: item.monitoraPhone || '',
    monitoraAssistenteId: item.monitoraAssistenteId || '',
    monitoraAssistenteName,
    monitoraAssistentePhone: item.monitoraAssistentePhone || '',
    adiId: item.adiId || '',
    adiName: (item.adiName || '').trim(),
    adiPhone: item.adiPhone || '',
    horarioTurno: item.horarioTurno || getDefaultHorarioTurnoForTurma(item.turma),
    espacoBase: item.espacoBase || '',
    observacao: item.notes || '',
  };
}

export function snapshotAssignmentsToTurmaAtribuicoes(
  snapshot: QuadroAtribuicoesSnapshot | null | undefined
): TurmaAtribuicao[] {
  if (!snapshot || !Array.isArray(snapshot.assignments)) return [];
  return snapshot.assignments
    .filter((a) => a && a.turma)
    .map(snapshotItemToTurmaAtribuicao);
}

function normalizeAssignmentItem(raw: unknown): QuadroAtribuicaoSnapshotItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const turma = String(obj.turma || '').trim();
  if (!turma) return null;

  const rawMonitors = Array.isArray(obj.monitors)
    ? obj.monitors.map((m) => String(m || '').trim()).filter(Boolean)
    : [];
  const monitoraName = String(obj.monitoraName || rawMonitors[0] || '').trim();
  const monitoraAssistenteName = String(
    obj.monitoraAssistenteName || rawMonitors[1] || ''
  ).trim();
  const monitors =
    rawMonitors.length > 0
      ? rawMonitors
      : [monitoraName, monitoraAssistenteName].filter(Boolean);

  return cleanUndefinedDeep({
    id: obj.id ? String(obj.id) : generateTurmaAtribuicaoId(turma),
    turma,
    ...(obj.adiId ? { adiId: String(obj.adiId) } : {}),
    adiName: String(obj.adiName || '').trim(),
    ...(obj.adiPhone ? { adiPhone: String(obj.adiPhone).trim() } : {}),
    monitors,
    ...(obj.monitoraId ? { monitoraId: String(obj.monitoraId) } : {}),
    ...(monitoraName ? { monitoraName } : {}),
    ...(obj.monitoraPhone ? { monitoraPhone: String(obj.monitoraPhone).trim() } : {}),
    ...(obj.monitoraAssistenteId
      ? { monitoraAssistenteId: String(obj.monitoraAssistenteId) }
      : {}),
    ...(monitoraAssistenteName ? { monitoraAssistenteName } : {}),
    ...(obj.monitoraAssistentePhone
      ? { monitoraAssistentePhone: String(obj.monitoraAssistentePhone).trim() }
      : {}),
    ...(obj.horarioTurno ? { horarioTurno: String(obj.horarioTurno).trim() } : {}),
    ...(obj.espacoBase ? { espacoBase: String(obj.espacoBase).trim() } : {}),
    ...(obj.notes
      ? { notes: String(obj.notes).trim() }
      : obj.observacao
      ? { notes: String(obj.observacao).trim() }
      : {}),
  });
}

function normalizeSnapshotRecord(
  raw: Partial<QuadroAtribuicoesSnapshot> & { id?: string }
): QuadroAtribuicoesSnapshot | null {
  if (!raw) return null;
  const effectiveDate = String(raw.effectiveDate || raw.id || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return null;

  let assignmentsList: QuadroAtribuicaoSnapshotItem[] = [];
  if (Array.isArray(raw.assignments)) {
    assignmentsList = raw.assignments
      .map(normalizeAssignmentItem)
      .filter((item): item is QuadroAtribuicaoSnapshotItem => item !== null);
  } else if (raw.assignments && typeof raw.assignments === 'object') {
    assignmentsList = Object.entries(raw.assignments as Record<string, unknown>)
      .map(([turmaKey, val]) => {
        if (val && typeof val === 'object') {
          return normalizeAssignmentItem({ turma: turmaKey, ...(val as object) });
        }
        return null;
      })
      .filter((item): item is QuadroAtribuicaoSnapshotItem => item !== null);
  }

  const changeSummary = Array.isArray(raw.changeSummary)
    ? raw.changeSummary.map((s) => String(s || '').trim()).filter(Boolean)
    : [];

  return {
    id: String(raw.id || effectiveDate),
    effectiveDate,
    capturedAt: String(raw.capturedAt || `${effectiveDate}T12:00:00.000Z`),
    capturedBy: String(raw.capturedBy || 'Coordenação'),
    changeSummary:
      changeSummary.length > 0
        ? changeSummary
        : ['Snapshot registrado no Quadro Geral de Atribuições.'],
    assignments: assignmentsList,
  };
}

export function sortQuadroHistoryDesc(
  snapshots: QuadroAtribuicoesSnapshot[]
): QuadroAtribuicoesSnapshot[] {
  return [...snapshots].sort((a, b) => {
    const dateDiff = b.effectiveDate.localeCompare(a.effectiveDate);
    if (dateDiff !== 0) return dateDiff;
    return b.capturedAt.localeCompare(a.capturedAt);
  });
}

export function loadLocalQuadroHistory(): QuadroAtribuicoesSnapshot[] {
  try {
    const raw = localStorage.getItem(LOCAL_QUADRO_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed
      .map((item) => normalizeSnapshotRecord(item))
      .filter((item): item is QuadroAtribuicoesSnapshot => item !== null);
    return sortQuadroHistoryDesc(valid);
  } catch {
    return [];
  }
}

export function saveLocalQuadroHistory(snapshots: QuadroAtribuicoesSnapshot[]): void {
  try {
    localStorage.setItem(
      LOCAL_QUADRO_HISTORY_STORAGE_KEY,
      JSON.stringify(sortQuadroHistoryDesc(snapshots))
    );
  } catch (err) {
    console.warn('Erro ao salvar histórico do Quadro localmente:', err);
  }
}

export function computeQuadroChangeSummary(
  previousSnapshot: QuadroAtribuicoesSnapshot | null,
  nextAssignments: QuadroAtribuicaoSnapshotItem[]
): string[] {
  if (!previousSnapshot) {
    return ['Registro inicial (linha de base) do Quadro Geral de Atribuições.'];
  }

  const changes: string[] = [];
  const prevMap = new Map<string, QuadroAtribuicaoSnapshotItem>();
  previousSnapshot.assignments.forEach((item) => {
    prevMap.set(normalizeText(item.turma), item);
  });

  const nextMap = new Map<string, QuadroAtribuicaoSnapshotItem>();
  nextAssignments.forEach((item) => {
    nextMap.set(normalizeText(item.turma), item);
  });

  // Turmas adicionadas ou modificadas
  nextAssignments.forEach((nextItem) => {
    const key = normalizeText(nextItem.turma);
    const prevItem = prevMap.get(key);
    const nextTitular = (nextItem.monitoraName || nextItem.monitors[0] || '').trim();
    const nextAssist = (nextItem.monitoraAssistenteName || nextItem.monitors[1] || '').trim();
    const nextAdi = (nextItem.adiName || '').trim();

    if (!prevItem) {
      changes.push(
        `${nextItem.turma}: turma incluída (ADI: ${nextAdi || '—'}; Monitora: ${nextTitular || '—'})`
      );
      return;
    }

    const prevTitular = (prevItem.monitoraName || prevItem.monitors[0] || '').trim();
    const prevAssist = (prevItem.monitoraAssistenteName || prevItem.monitors[1] || '').trim();
    const prevAdi = (prevItem.adiName || '').trim();

    let nameChanged = false;

    if (prevAdi !== nextAdi) {
      changes.push(
        `${nextItem.turma}: ADI alterada de ${prevAdi || 'Não atribuída'} para ${
          nextAdi || 'Não atribuída'
        }`
      );
      nameChanged = true;
    }

    if (prevTitular !== nextTitular) {
      changes.push(
        `${nextItem.turma}: Monitora Titular alterada de ${
          prevTitular || 'Não atribuída'
        } para ${nextTitular || 'Não atribuída'}`
      );
      nameChanged = true;
    }

    if (prevAssist !== nextAssist) {
      changes.push(
        `${nextItem.turma}: Monitora Assistente alterada de ${
          prevAssist || 'Não atribuída'
        } para ${nextAssist || 'Não atribuída'}`
      );
      nameChanged = true;
    }

    const prevHorario = (prevItem.horarioTurno || '').trim();
    const nextHorario = (nextItem.horarioTurno || '').trim();
    if (prevHorario !== nextHorario) {
      changes.push(
        `${nextItem.turma}: Horário do turno alterado de ${prevHorario || '—'} para ${
          nextHorario || '—'
        }`
      );
    }

    const prevEspaco = (prevItem.espacoBase || '').trim();
    const nextEspaco = (nextItem.espacoBase || '').trim();
    if (prevEspaco !== nextEspaco) {
      changes.push(
        `${nextItem.turma}: Espaço Base alterado de ${prevEspaco || '—'} para ${
          nextEspaco || '—'
        }`
      );
    }

    const prevNotes = (prevItem.notes || '').trim();
    const nextNotes = (nextItem.notes || '').trim();
    if (prevNotes !== nextNotes) {
      changes.push(`${nextItem.turma}: Observações atualizadas`);
    }

    const phoneChanged =
      (prevItem.adiPhone || '') !== (nextItem.adiPhone || '') ||
      (prevItem.monitoraPhone || '') !== (nextItem.monitoraPhone || '') ||
      (prevItem.monitoraAssistentePhone || '') !== (nextItem.monitoraAssistentePhone || '');

    if (phoneChanged && !nameChanged) {
      changes.push(`${nextItem.turma}: Telefone/WhatsApp atualizado`);
    }
  });

  // Turmas removidas
  previousSnapshot.assignments.forEach((prevItem) => {
    const key = normalizeText(prevItem.turma);
    if (!nextMap.has(key)) {
      changes.push(`${prevItem.turma}: turma removida do quadro`);
    }
  });

  if (changes.length === 0) {
    return ['Atribuições revisadas (sem alterações líquidas em relação ao snapshot anterior).'];
  }

  return changes;
}

export async function listQuadroHistory(): Promise<QuadroAtribuicoesSnapshot[]> {
  try {
    const snapshot = await getDocs(collection(db, QUADRO_HISTORY_COLLECTION));
    const list: QuadroAtribuicoesSnapshot[] = [];
    snapshot.forEach((docSnap) => {
      const normalized = normalizeSnapshotRecord({
        ...(docSnap.data() as Partial<QuadroAtribuicoesSnapshot>),
        id: docSnap.id,
      });
      if (normalized) list.push(normalized);
    });
    const sorted = sortQuadroHistoryDesc(list);
    saveLocalQuadroHistory(sorted);
    return sorted;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, QUADRO_HISTORY_COLLECTION);
    return loadLocalQuadroHistory();
  }
}

export function subscribeQuadroHistory(
  onData: (snapshots: QuadroAtribuicoesSnapshot[]) => void,
  onError?: (error: unknown) => void
): () => void {
  onData(loadLocalQuadroHistory());

  const unsubscribeSnapshot = onSnapshot(
    collection(db, QUADRO_HISTORY_COLLECTION),
    (snapshot) => {
      const remoteList: QuadroAtribuicoesSnapshot[] = [];
      snapshot.forEach((docSnap) => {
        const normalized = normalizeSnapshotRecord({
          ...(docSnap.data() as Partial<QuadroAtribuicoesSnapshot>),
          id: docSnap.id,
        });
        if (normalized) remoteList.push(normalized);
      });
      const sorted = sortQuadroHistoryDesc(remoteList);
      saveLocalQuadroHistory(sorted);
      onData(sorted);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, QUADRO_HISTORY_COLLECTION);
      if (onError) onError(error);
    }
  );

  const unsubscribeBroadcast = subscribeToSyncEvents((msg) => {
    if (msg.type === 'SYNC_QUADRO_HISTORY') {
      onData(loadLocalQuadroHistory());
    }
  });

  return () => {
    unsubscribeSnapshot();
    unsubscribeBroadcast();
  };
}

/**
 * Grava ou atualiza o snapshot do dia (`effectiveDate`, padrão: hoje YYYY-MM-DD)
 * mantendo o resumo de alterações calculado contra o snapshot anterior.
 */
export async function recordQuadroSnapshot(
  atribuicoes: TurmaAtribuicao[],
  capturedBy: string = 'Coordenação',
  effectiveDate?: string
): Promise<QuadroAtribuicoesSnapshot> {
  const targetDate =
    effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)
      ? effectiveDate
      : toISODateString(new Date());

  const nextAssignments = atribuicoes.map(turmaAtribuicaoToSnapshotItem);
  const existingList = loadLocalQuadroHistory();
  const sameDaySnapshot =
    existingList.find((s) => s.effectiveDate === targetDate || s.id === targetDate) || null;
  const previousDaySnapshot =
    sortQuadroHistoryDesc(
      existingList.filter((s) => s.effectiveDate < targetDate)
    )[0] || null;

  let changeSummary: string[];
  if (previousDaySnapshot) {
    changeSummary = computeQuadroChangeSummary(previousDaySnapshot, nextAssignments);
  } else if (sameDaySnapshot) {
    const intraDayDiff = computeQuadroChangeSummary(sameDaySnapshot, nextAssignments).filter(
      (line) => !line.startsWith('Atribuições revisadas (sem alterações')
    );
    const preserved = sameDaySnapshot.changeSummary.filter(Boolean);
    const merged = Array.from(new Set([...preserved, ...intraDayDiff]));
    changeSummary =
      merged.length > 0
        ? merged
        : ['Registro inicial (linha de base) do Quadro Geral de Atribuições.'];
  } else {
    changeSummary = computeQuadroChangeSummary(null, nextAssignments);
  }

  const snapshotRecord: QuadroAtribuicoesSnapshot = cleanUndefinedDeep({
    id: targetDate,
    effectiveDate: targetDate,
    capturedAt: new Date().toISOString(),
    capturedBy: (capturedBy || '').trim() || 'Coordenação',
    changeSummary,
    assignments: nextAssignments,
  });

  const nextLocal = sortQuadroHistoryDesc([
    snapshotRecord,
    ...existingList.filter((s) => s.id !== snapshotRecord.id && s.effectiveDate !== targetDate),
  ]);
  saveLocalQuadroHistory(nextLocal);
  broadcastSyncEvent('SYNC_QUADRO_HISTORY', {
    action: 'upsert',
    snapshot: snapshotRecord,
  });

  try {
    await setDoc(doc(db, QUADRO_HISTORY_COLLECTION, snapshotRecord.id), snapshotRecord);
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `${QUADRO_HISTORY_COLLECTION}/${snapshotRecord.id}`
    );
  }

  return snapshotRecord;
}

let initialBaselineCheckInFlight: Promise<QuadroAtribuicoesSnapshot | null> | null = null;

/**
 * Garante a criação automática de um snapshot inicial caso ainda não exista nenhum histórico salvo.
 */
export async function ensureInitialQuadroSnapshot(
  currentAtribuicoes: TurmaAtribuicao[],
  capturedBy: string = 'Sistema (Linha de Base Inicial)'
): Promise<QuadroAtribuicoesSnapshot | null> {
  if (!Array.isArray(currentAtribuicoes) || currentAtribuicoes.length === 0) {
    return null;
  }

  const localExisting = loadLocalQuadroHistory();
  if (localExisting.length > 0) {
    return localExisting[0];
  }

  if (initialBaselineCheckInFlight) {
    return initialBaselineCheckInFlight;
  }

  initialBaselineCheckInFlight = (async () => {
    try {
      const remoteExisting = await listQuadroHistory();
      if (remoteExisting.length > 0) {
        return remoteExisting[0];
      }
      return await recordQuadroSnapshot(currentAtribuicoes, capturedBy);
    } finally {
      initialBaselineCheckInFlight = null;
    }
  })();

  return initialBaselineCheckInFlight;
}

/**
 * Resolve sincronamente o snapshot vigente para uma data alvo a partir de uma lista em memória.
 * Retorna o snapshot mais recente com `effectiveDate <= targetDate` ou o snapshot mais antigo caso a data anteceda o primeiro registro.
 */
export function resolveQuadroAtribuicoesAtDate(
  targetDate: string,
  snapshotsOverride?: QuadroAtribuicoesSnapshot[]
): QuadroAtribuicoesSnapshot | null {
  const cleanTarget = (targetDate || '').trim().slice(0, 10);
  const all = sortQuadroHistoryDesc(snapshotsOverride ?? loadLocalQuadroHistory());
  if (all.length === 0) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanTarget)) {
    return all[0];
  }

  const activeAtOrBefore = all.find((s) => s.effectiveDate <= cleanTarget);
  if (activeAtOrBefore) return activeAtOrBefore;

  // Se a data consultada antecede o primeiro snapshot registrado, retorna o registro mais antigo disponível
  return all[all.length - 1];
}

/**
 * Consulta o snapshot vigente do Quadro Geral de Atribuições em qualquer data passada (`targetDate: YYYY-MM-DD`).
 * Retorna o snapshot mais recente com `effectiveDate <= targetDate` (ou o snapshot mais antigo disponível caso `targetDate` anteceda o primeiro histórico).
 */
export async function getQuadroAtribuicoesAtDate(
  targetDate: string,
  snapshotsOverride?: QuadroAtribuicoesSnapshot[]
): Promise<QuadroAtribuicoesSnapshot | null> {
  if (snapshotsOverride && snapshotsOverride.length > 0) {
    return resolveQuadroAtribuicoesAtDate(targetDate, snapshotsOverride);
  }

  const local = loadLocalQuadroHistory();
  if (local.length > 0) {
    return resolveQuadroAtribuicoesAtDate(targetDate, local);
  }

  const remote = await listQuadroHistory();
  return resolveQuadroAtribuicoesAtDate(targetDate, remote);
}
