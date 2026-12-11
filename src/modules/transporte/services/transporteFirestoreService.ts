import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
  type WriteBatch,
} from 'firebase/firestore';
import {
  db as defaultDb,
  getIsFirestoreQuotaExceeded,
  handleFirestoreError,
  OperationType,
  reconnectFirestore,
} from '../../../firebase';
import { UserProfile } from '../../../types';
import {
  isMicroOnibusTipo,
  normalizeTransporteVeiculoTipo,
  TransporteAluno,
  TransporteAuditoria,
  TransporteConfig,
  TransporteEndereco,
  TransporteRota,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  DEFAULT_TRANSPORTE_VIAGENS,
  formatMainAddressText,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  normalizeAnoLetivo,
  normalizeCep,
} from '../utils/viagensDefaults';
import {
  buildOfficialCrescerFleet,
  computeOfficialFleetReclassificationUpdates,
  isFictitiousTransporteVeiculo,
} from '../utils/officialFleet';
import {
  buildRouteWriteBatchPlan,
  chunkArrayItems,
  RouteBatchProgressInfo,
  RouteWriteBatchPlanChunk,
  TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE,
} from '../utils/routeBatchUtils';

export {
  buildRouteWriteBatchPlan,
  chunkArrayItems,
  TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE,
};
export type { RouteBatchProgressInfo, RouteWriteBatchPlanChunk };

const FIRESTORE_PAGE_SIZE = 500;
const FIRESTORE_BATCH_LIMIT = 200;
const FIRESTORE_MAX_IMPORT_BATCH_SIZE = 200;
const FIRESTORE_WRITE_TIMEOUT_MS = 25000;
const FIRESTORE_BULK_WRITE_TIMEOUT_MS = 35000;
const FIRESTORE_READ_TIMEOUT_MS = 15000;

async function withFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  actionLabel: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(
        new Error(
          `Tempo limite excedido (timeout) ao ${actionLabel} no Firestore. Verifique sua conexão e tente novamente.`
        )
      );
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

async function ensureFirestoreReadyForWrite(db: Firestore): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(
      'Sem conexão com a internet. Não foi possível confirmar a gravação no Firestore.'
    );
  }
  if (db === defaultDb) {
    if (getIsFirestoreQuotaExceeded()) {
      throw new Error(
        'Cota diária do Firestore excedida. Não foi possível gravar no servidor.'
      );
    }
    await reconnectFirestore(false).catch(() => false);
  }
}

async function commitBatchWithGuard(
  batch: WriteBatch,
  db: Firestore,
  path: string,
  actionLabel: string,
  timeoutMs: number | null = FIRESTORE_WRITE_TIMEOUT_MS
): Promise<void> {
  await ensureFirestoreReadyForWrite(db);
  try {
    if (timeoutMs === null) {
      await batch.commit();
    } else {
      await withFirestoreTimeout(batch.commit(), timeoutMs, actionLabel);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

async function setDocWithGuard<T extends DocumentData>(
  ref: DocumentReference<DocumentData, DocumentData>,
  data: T,
  db: Firestore,
  path: string,
  actionLabel: string
): Promise<void> {
  await ensureFirestoreReadyForWrite(db);
  try {
    await withFirestoreTimeout(
      setDoc(ref, data),
      FIRESTORE_WRITE_TIMEOUT_MS,
      actionLabel
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
    throw error;
  }
}

function sanitizeForFirestore<T>(value: T): T {
  if (value === undefined) return null as unknown as T;
  if (value === null) return value;
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : null) as unknown as T;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined ? null : sanitizeForFirestore(item)
    ) as unknown as T;
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        clean[k] = sanitizeForFirestore(v);
      }
    }
    return clean as T;
  }
  return value;
}

function normalizeActorLabel(actor?: string | null): string {
  const clean = String(actor || '').trim();
  if (!clean) return 'Administrador';
  return clean.slice(0, 240);
}

function clampOptStr(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizeOptNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num =
    typeof val === 'number'
      ? val
      : Number(String(val).trim().replace(',', '.'));
  return Number.isFinite(num) ? num : null;
}

function sanitizeAlunoPayload(
  aluno: TransporteAluno,
  nowIso: string
): TransporteAluno {
  const nome = clampOptStr(aluno.nome, 160);
  const turma = clampOptStr(aluno.turma, 80);
  if (!nome || !turma) {
    throw new Error('Nome do aluno e turma são obrigatórios para gravar.');
  }

  const turno =
    aluno.turno === 'tarde' || aluno.turno === 'integral'
      ? aluno.turno
      : 'manhã';

  const rawAno = (aluno as unknown as Record<string, unknown>).anoLetivo;
  let anoLetivo = DEFAULT_ANO_LETIVO_TRANSPORTE;
  if (rawAno !== undefined && rawAno !== null && rawAno !== '') {
    const parsedAno = Number(rawAno);
    if (
      !Number.isInteger(parsedAno) ||
      parsedAno < MIN_ANO_LETIVO_TRANSPORTE ||
      parsedAno > MAX_ANO_LETIVO_TRANSPORTE
    ) {
      throw new Error(
        `Ano Letivo inválido ("${String(rawAno)}"). Informe um ano inteiro entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE}.`
      );
    }
    anoLetivo = parsedAno;
  }

  const base: TransporteAluno = {
    id: clampOptStr(aluno.id, 160) || generateTransporteId('taluno'),
    nome,
    segmento: clampOptStr(aluno.segmento, 80),
    turma,
    turno,
    usaTransporte: Boolean(aluno.usaTransporte),
    viagensIds: Array.isArray(aluno.viagensIds)
      ? aluno.viagensIds
          .map((id) => clampOptStr(id, 120))
          .filter(Boolean)
          .slice(0, 20)
      : [],
    ...(aluno.viagensManualOverride === true
      ? { viagensManualOverride: true }
      : {}),
    ativo: aluno.ativo !== false,
    anoLetivo,
    criadoEm: clampOptStr(aluno.criadoEm, 64) || nowIso,
    atualizadoEm: nowIso,
  };

  const respNome = clampOptStr(aluno.responsavelNome, 160);
  if (respNome) base.responsavelNome = respNome;
  const respTel = clampOptStr(aluno.responsavelTelefone, 40);
  if (respTel) base.responsavelTelefone = respTel;

  const endIda = clampOptStr(aluno.enderecoIda, 300);
  const latIda = endIda ? sanitizeOptNumber(aluno.latIda) : null;
  const lngIda = endIda ? sanitizeOptNumber(aluno.lngIda) : null;
  base.enderecoIda = endIda || null;
  base.latIda = latIda !== null ? Number(latIda.toFixed(6)) : null;
  base.lngIda = lngIda !== null ? Number(lngIda.toFixed(6)) : null;

  const endVolta = clampOptStr(aluno.enderecoVolta, 300);
  const latVolta = endVolta ? sanitizeOptNumber(aluno.latVolta) : null;
  const lngVolta = endVolta ? sanitizeOptNumber(aluno.lngVolta) : null;
  base.enderecoVolta = endVolta || null;
  base.latVolta = latVolta !== null ? Number(latVolta.toFixed(6)) : null;
  base.lngVolta = lngVolta !== null ? Number(lngVolta.toFixed(6)) : null;

  return sanitizeForFirestore(base);
}

function sanitizeEnderecoPayload(
  endereco: TransporteEndereco,
  alunoId: string,
  nowIso: string
): TransporteEndereco {
  const safeAlunoId = clampOptStr(alunoId || endereco.alunoId, 160);
  if (!safeAlunoId) {
    throw new Error('ID do aluno inválido ao gravar endereço no Firestore.');
  }

  const logradouro = clampOptStr(endereco.logradouro, 300);
  const numero = clampOptStr(endereco.numero, 60);
  const complemento = clampOptStr(endereco.complemento, 160);
  const bairro = clampOptStr(endereco.bairro, 120);
  const cidade = clampOptStr(endereco.cidade, 120);
  const cep = clampOptStr(normalizeCep(endereco.cep), 24);
  const latRaw = sanitizeOptNumber(endereco.lat);
  const lngRaw = sanitizeOptNumber(endereco.lng);
  const lat = latRaw !== null ? Number(latRaw.toFixed(6)) : null;
  const lng = lngRaw !== null ? Number(lngRaw.toFixed(6)) : null;
  const status =
    endereco.status === 'localizado' || endereco.status === 'ajustado_manual'
      ? endereco.status
      : 'pendente';

  const precisao =
    endereco.precisao === 'exata' ||
    endereco.precisao === 'condominio' ||
    endereco.precisao === 'aproximada_cep' ||
    endereco.precisao === 'aproximada_rua'
      ? endereco.precisao
      : null;

  const chaveCache =
    clampOptStr(endereco.chaveCache, 300) ||
    normalizeAddressCacheKey({
      logradouro,
      numero,
      bairro,
      cidade,
      cep,
    });

  return sanitizeForFirestore({
    alunoId: safeAlunoId,
    logradouro,
    numero,
    complemento,
    bairro,
    cidade,
    cep,
    lat,
    lng,
    status,
    precisao,
    chaveCache,
    motivoPendencia:
      endereco.motivoPendencia !== undefined && endereco.motivoPendencia !== null
        ? clampOptStr(endereco.motivoPendencia, 240)
        : null,
    atualizadoEm: clampOptStr(endereco.atualizadoEm, 64) || nowIso,
  });
}

export function getActorLabel(user?: UserProfile | null): string {
  if (!user) return 'Administrador';
  const base = user.email
    ? `${user.name || 'Admin'} (${user.email})`
    : user.name || user.id || 'Administrador';
  return normalizeActorLabel(base);
}

export function generateTransporteId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

async function ensureFirestoreReadyForRead(db: Firestore): Promise<void> {
  if (
    db === defaultDb &&
    typeof navigator !== 'undefined' &&
    navigator.onLine !== false &&
    !getIsFirestoreQuotaExceeded()
  ) {
    await reconnectFirestore(false).catch(() => false);
  }
}

async function fetchCollectionPaginated<T>(
  collectionName: string,
  db: Firestore = defaultDb
): Promise<T[]> {
  if (!collectionName.startsWith('transporte_')) {
    throw new Error(
      `Acesso bloqueado por isolamento: coleção "${collectionName}" não pertence ao módulo Transporte.`
    );
  }

  await ensureFirestoreReadyForRead(db);

  const colRef = collection(db, collectionName);
  const allDocs: T[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  try {
    while (true) {
      const q = cursor
        ? query(
            colRef,
            orderBy(documentId()),
            startAfter(cursor),
            limit(FIRESTORE_PAGE_SIZE)
          )
        : query(colRef, orderBy(documentId()), limit(FIRESTORE_PAGE_SIZE));

      const snapshot = await withFirestoreTimeout(
        getDocs(q),
        FIRESTORE_READ_TIMEOUT_MS,
        `carregar ${collectionName}`
      );
      if (snapshot.empty) break;

      snapshot.docs.forEach((d) => {
        const raw = d.data() as T & { id?: string };
        allDocs.push({ ...raw, id: raw?.id || d.id });
      });

      if (snapshot.docs.length < FIRESTORE_PAGE_SIZE) break;
      cursor = snapshot.docs[snapshot.docs.length - 1];
    }

    return allDocs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
    throw error;
  }
}

export async function recordTransporteAudit(
  entry: Omit<TransporteAuditoria, 'id' | 'quando'>,
  db: Firestore = defaultDb
): Promise<void> {
  const auditId = generateTransporteId('aud');
  const payload: TransporteAuditoria = sanitizeForFirestore({
    id: auditId,
    quem: normalizeActorLabel(entry.quem),
    quando: new Date().toISOString().slice(0, 64),
    acao: clampOptStr(entry.acao, 80) || 'ACAO_TRANSPORTE',
    colecao: clampOptStr(entry.colecao, 80) || 'transporte_geral',
    documentoId: clampOptStr(entry.documentoId, 160) || auditId,
    valorAnterior: entry.valorAnterior ?? null,
    valorNovo: entry.valorNovo ?? null,
  });
  await setDocWithGuard(
    doc(db, 'transporte_auditoria', auditId),
    payload,
    db,
    `transporte_auditoria/${auditId}`,
    'registrar auditoria do transporte'
  );
}

export async function fetchAllTransporteAlunos(
  db: Firestore = defaultDb
): Promise<TransporteAluno[]> {
  const list = await fetchCollectionPaginated<TransporteAluno>('transporte_alunos', db);
  return list
    .map((a) => ({
      ...a,
      anoLetivo: normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE),
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

export async function fetchAllTransporteEnderecos(
  db: Firestore = defaultDb
): Promise<TransporteEndereco[]> {
  const raw = await fetchCollectionPaginated<TransporteEndereco & { id?: string }>(
    'transporte_enderecos',
    db
  );
  return raw.map((e) => ({
    ...e,
    alunoId: clampOptStr(e.alunoId || e.id, 160),
    lat: sanitizeOptNumber(e.lat),
    lng: sanitizeOptNumber(e.lng),
    precisao:
      e.precisao === 'exata' ||
      e.precisao === 'condominio' ||
      e.precisao === 'aproximada_cep' ||
      e.precisao === 'aproximada_rua'
        ? e.precisao
        : null,
  }));
}

export async function fetchAllTransporteVeiculos(
  db: Firestore = defaultDb
): Promise<TransporteVeiculo[]> {
  const list = await fetchCollectionPaginated<TransporteVeiculo>('transporte_veiculos', db);
  return list
    .map((v) => ({
      ...v,
      tipo: normalizeTransporteVeiculoTipo(v.tipo),
    }))
    .sort((a, b) => {
      const aKey = String(a.carro || a.identificacao || '');
      const bKey = String(b.carro || b.identificacao || '');
      return aKey.localeCompare(bKey, 'pt-BR', { numeric: true });
    });
}

export async function fetchAllTransporteViagens(
  db: Firestore = defaultDb
): Promise<TransporteViagem[]> {
  const list = await fetchCollectionPaginated<TransporteViagem>('transporte_viagens', db);
  return list.sort(
    (a, b) => (a.ordem ?? 99) - (b.ordem ?? 99) || a.nome.localeCompare(b.nome, 'pt-BR')
  );
}

export async function fetchTransporteConfig(
  db: Firestore = defaultDb
): Promise<TransporteConfig | null> {
  if (
    db === defaultDb &&
    typeof navigator !== 'undefined' &&
    navigator.onLine !== false &&
    !getIsFirestoreQuotaExceeded()
  ) {
    await reconnectFirestore(false).catch(() => false);
  }
  try {
    const snap = await withFirestoreTimeout(
      getDoc(doc(db, 'transporte_config', 'principal')),
      FIRESTORE_READ_TIMEOUT_MS,
      'ler configurações do transporte'
    );
    if (!snap.exists()) return null;
    const raw = snap.data() as Partial<TransporteConfig>;
    return {
      anoLetivoAtivo: normalizeAnoLetivo(
        raw.anoLetivoAtivo,
        DEFAULT_ANO_LETIVO_TRANSPORTE
      ),
      enderecoEscola: raw.enderecoEscola || '',
      lat: raw.lat ?? null,
      lng: raw.lng ?? null,
      tempoParadaPorAlunoMin: raw.tempoParadaPorAlunoMin ?? null,
      folgaMinimaEntreViagensMin: raw.folgaMinimaEntreViagensMin ?? null,
      tempoMaximoAlunoNoVeiculoMin: raw.tempoMaximoAlunoNoVeiculoMin ?? null,
      atualizadoEm: raw.atualizadoEm || '',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'transporte_config/principal');
    throw error;
  }
}

export async function fetchAllTransporteAuditoria(
  db: Firestore = defaultDb
): Promise<TransporteAuditoria[]> {
  const list = await fetchCollectionPaginated<TransporteAuditoria>(
    'transporte_auditoria',
    db
  );
  return list.sort((a, b) => b.quando.localeCompare(a.quando));
}

export async function fetchRecentTransporteAuditoria(
  maxDocs: number = 30,
  db: Firestore = defaultDb
): Promise<TransporteAuditoria[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(maxDocs || 30)));
  await ensureFirestoreReadyForRead(db);
  try {
    const q = query(
      collection(db, 'transporte_auditoria'),
      orderBy('quando', 'desc'),
      limit(safeLimit)
    );
    const snapshot = await withFirestoreTimeout(
      getDocs(q),
      FIRESTORE_READ_TIMEOUT_MS,
      'carregar auditoria recente do transporte'
    );
    return snapshot.docs.map((d) => ({
      ...(d.data() as TransporteAuditoria),
      id: (d.data() as TransporteAuditoria)?.id || d.id,
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'transporte_auditoria');
    throw error;
  }
}

export async function ensureDefaultViagensSeeded(
  actor: string,
  db: Firestore = defaultDb
): Promise<TransporteViagem[]> {
  const existing = await fetchAllTransporteViagens(db);
  if (existing.length > 0) {
    return existing;
  }

  const batch = writeBatch(db);
  for (const viagem of DEFAULT_TRANSPORTE_VIAGENS) {
    batch.set(
      doc(db, 'transporte_viagens', viagem.id),
      sanitizeForFirestore(viagem)
    );
  }
  const auditId = generateTransporteId('aud');
  batch.set(doc(db, 'transporte_auditoria', auditId), {
    id: auditId,
    quem: normalizeActorLabel(actor),
    quando: new Date().toISOString(),
    acao: 'SEED_VIAGENS_PADRAO',
    colecao: 'transporte_viagens',
    documentoId: 'default_5_viagens',
    valorAnterior: null,
    valorNovo: DEFAULT_TRANSPORTE_VIAGENS.map((v) => v.id),
  });
  await commitBatchWithGuard(
    batch,
    db,
    'transporte_viagens',
    'inicializar viagens padrão'
  );
  return DEFAULT_TRANSPORTE_VIAGENS;
}

export async function saveTransporteAlunoComEndereco(
  params: {
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
    anteriorAluno?: TransporteAluno | null;
    anteriorEndereco?: TransporteEndereco | null;
    actor: string;
    acao?: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const nowIso = new Date().toISOString();
  const alunoPayload = sanitizeAlunoPayload(params.aluno, nowIso);
  const enderecoPayload = sanitizeEnderecoPayload(
    params.endereco,
    alunoPayload.id,
    nowIso
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_alunos', alunoPayload.id), alunoPayload);
  batch.set(doc(db, 'transporte_enderecos', alunoPayload.id), enderecoPayload);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: clampOptStr(
        params.acao || (params.anteriorAluno ? 'ATUALIZAR_ALUNO' : 'CRIAR_ALUNO'),
        80
      ),
      colecao: 'transporte_alunos',
      documentoId: alunoPayload.id,
      valorAnterior: params.anteriorAluno
        ? { aluno: params.anteriorAluno, endereco: params.anteriorEndereco || null }
        : null,
      valorNovo: { aluno: alunoPayload, endereco: enderecoPayload },
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_alunos/${alunoPayload.id}`,
    'salvar aluno do transporte'
  );
}

export async function toggleTransporteAlunoAtivo(
  params: {
    aluno: TransporteAluno;
    ativo: boolean;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<TransporteAluno> {
  const nowIso = new Date().toISOString();
  const updated = sanitizeAlunoPayload(
    {
      ...params.aluno,
      ativo: Boolean(params.ativo),
      atualizadoEm: nowIso,
    },
    nowIso
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_alunos', updated.id), updated);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: params.ativo ? 'ATIVAR_ALUNO' : 'DESATIVAR_ALUNO',
      colecao: 'transporte_alunos',
      documentoId: updated.id,
      valorAnterior: { ativo: Boolean(params.aluno.ativo) },
      valorNovo: { ativo: updated.ativo },
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_alunos/${updated.id}`,
    'atualizar situação do aluno'
  );
  return updated;
}

export async function deleteTransporteAluno(
  params: {
    aluno: TransporteAluno;
    endereco: TransporteEndereco | null;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const nowIso = new Date().toISOString();
  const alunoId = clampOptStr(params.aluno.id, 160);
  if (!alunoId) {
    throw new Error('ID do aluno inválido para exclusão.');
  }

  const batch = writeBatch(db);
  batch.delete(doc(db, 'transporte_alunos', alunoId));
  batch.delete(doc(db, 'transporte_enderecos', alunoId));

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'EXCLUIR_ALUNO',
      colecao: 'transporte_alunos',
      documentoId: alunoId,
      valorAnterior: { aluno: params.aluno, endereco: params.endereco ?? null },
      valorNovo: null,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_alunos/${alunoId}`,
    'excluir aluno do transporte'
  );
}

export async function adjustTransporteEnderecoManual(
  params: {
    alunoId?: string;
    enderecoAnterior: TransporteEndereco;
    lat: number;
    lng: number;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<TransporteEndereco> {
  const latNum = sanitizeOptNumber(params.lat);
  const lngNum = sanitizeOptNumber(params.lng);
  if (latNum === null || lngNum === null) {
    throw new Error('Coordenadas inválidas para ajuste manual.');
  }
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    throw new Error('Coordenadas fora da faixa geográfica válida (-90..90 / -180..180).');
  }

  const resolvedAlunoId = clampOptStr(
    params.alunoId || params.enderecoAnterior?.alunoId,
    160
  );
  if (!resolvedAlunoId) {
    throw new Error('ID do aluno ausente para gravar a posição manual no Firestore.');
  }

  const nowIso = new Date().toISOString();
  const baseAnterior = params.enderecoAnterior || {
    alunoId: resolvedAlunoId,
    logradouro: '',
    numero: '',
    cidade: '',
    lat: null,
    lng: null,
    status: 'pendente' as const,
    atualizadoEm: nowIso,
  };

  const atualizado = sanitizeEnderecoPayload(
    {
      ...baseAnterior,
      alunoId: resolvedAlunoId,
      lat: Number(latNum.toFixed(6)),
      lng: Number(lngNum.toFixed(6)),
      status: 'ajustado_manual',
      precisao: 'exata',
      motivoPendencia: null,
      chaveCache: normalizeAddressCacheKey(baseAnterior),
      atualizadoEm: nowIso,
    },
    resolvedAlunoId,
    nowIso
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_enderecos', atualizado.alunoId), atualizado);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'AJUSTE_MANUAL_ENDERECO',
      colecao: 'transporte_enderecos',
      documentoId: atualizado.alunoId,
      valorAnterior: {
        lat: sanitizeOptNumber(baseAnterior.lat),
        lng: sanitizeOptNumber(baseAnterior.lng),
        status: baseAnterior.status || 'pendente',
      },
      valorNovo: {
        lat: atualizado.lat,
        lng: atualizado.lng,
        status: atualizado.status,
      },
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_enderecos/${atualizado.alunoId}`,
    'salvar ajuste manual do endereço'
  );
  return atualizado;
}

export interface ManualPinBatchTarget {
  aluno: TransporteAluno;
  endereco: TransporteEndereco;
  field: 'principal' | 'ida' | 'volta';
}

export async function applyManualPinBatchToAlunos(
  params: {
    targets: ManualPinBatchTarget[];
    lat: number;
    lng: number;
    actor: string;
    primaryAlunoId?: string;
  },
  db: Firestore = defaultDb
): Promise<number> {
  const latNum = sanitizeOptNumber(params.lat);
  const lngNum = sanitizeOptNumber(params.lng);
  if (latNum === null || lngNum === null) {
    throw new Error('Coordenadas inválidas para ajuste manual em lote.');
  }
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    throw new Error('Coordenadas fora da faixa geográfica válida (-90..90 / -180..180).');
  }
  if (!params.targets || params.targets.length === 0) {
    return 0;
  }

  const fixedLat = Number(latNum.toFixed(6));
  const fixedLng = Number(lngNum.toFixed(6));
  const nowIso = new Date().toISOString();

  type WriteOp = {
    col: 'transporte_alunos' | 'transporte_enderecos' | 'transporte_auditoria';
    id: string;
    data: DocumentData;
  };
  const ops: WriteOp[] = [];
  const seenKey = new Set<string>();

  params.targets.forEach((t) => {
    const alunoId = clampOptStr(t.aluno?.id || t.endereco?.alunoId, 160);
    if (!alunoId) return;

    if (t.field === 'principal') {
      const dedupeKey = `end:${alunoId}`;
      if (seenKey.has(dedupeKey)) return;
      seenKey.add(dedupeKey);

      const baseEnd: TransporteEndereco = t.endereco || {
        alunoId,
        logradouro: '',
        numero: '',
        cidade: '',
        lat: null,
        lng: null,
        status: 'pendente',
        atualizadoEm: nowIso,
      };
      const updatedEnd = sanitizeEnderecoPayload(
        {
          ...baseEnd,
          alunoId,
          lat: fixedLat,
          lng: fixedLng,
          status: 'ajustado_manual',
          precisao: 'exata',
          motivoPendencia: null,
          chaveCache: normalizeAddressCacheKey(baseEnd),
          atualizadoEm: nowIso,
        },
        alunoId,
        nowIso
      );
      ops.push({
        col: 'transporte_enderecos',
        id: updatedEnd.alunoId,
        data: updatedEnd,
      });
    } else {
      const dedupeKey = `alu:${alunoId}:${t.field}`;
      if (seenKey.has(dedupeKey)) return;
      seenKey.add(dedupeKey);

      const fallbackEndText =
        formatMainAddressText(t.endereco) ||
        `Endereço de ${t.field === 'ida' ? 'Ida' : 'Volta'} (ajustado no mapa)`;

      const updatedAluno = sanitizeAlunoPayload(
        {
          ...t.aluno,
          ...(t.field === 'ida'
            ? {
                enderecoIda: t.aluno.enderecoIda?.trim() || fallbackEndText,
                latIda: fixedLat,
                lngIda: fixedLng,
              }
            : {
                enderecoVolta: t.aluno.enderecoVolta?.trim() || fallbackEndText,
                latVolta: fixedLat,
                lngVolta: fixedLng,
              }),
          atualizadoEm: nowIso,
        },
        nowIso
      );
      ops.push({
        col: 'transporte_alunos',
        id: updatedAluno.id,
        data: updatedAluno,
      });
    }
  });

  if (ops.length === 0) return 0;

  const auditId = generateTransporteId('aud');
  const mainDocId = clampOptStr(
    params.primaryAlunoId || params.targets[0].aluno.id,
    160
  );
  ops.push({
    col: 'transporte_auditoria',
    id: auditId,
    data: sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao:
        params.targets.length > 1
          ? 'AJUSTE_MANUAL_LOTE_MESMO_ENDERECO'
          : 'AJUSTE_MANUAL_ENDERECO',
      colecao: 'transporte_enderecos',
      documentoId: mainDocId,
      valorAnterior: {
        totalAlunos: params.targets.length,
        alunosIds: params.targets.slice(0, 20).map((t) => t.aluno.id),
      },
      valorNovo: {
        lat: fixedLat,
        lng: fixedLng,
        totalAplicados: params.targets.length,
      },
    }),
  });

  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    slice.forEach((op) => {
      batch.set(doc(db, op.col, op.id), op.data);
    });
    await commitBatchWithGuard(
      batch,
      db,
      `transporte_enderecos/${mainDocId}`,
      'salvar ajuste manual em lote no Firestore'
    );
  }

  return params.targets.length;
}

export async function updateTransporteEnderecosBatch(
  enderecos: TransporteEndereco[],
  db: Firestore = defaultDb
): Promise<void> {
  if (enderecos.length === 0) return;

  const nowIso = new Date().toISOString();
  for (let i = 0; i < enderecos.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = enderecos.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    slice.forEach((end) => {
      const clean = sanitizeEnderecoPayload(end, end.alunoId, nowIso);
      batch.set(doc(db, 'transporte_enderecos', clean.alunoId), clean);
    });
    await commitBatchWithGuard(
      batch,
      db,
      'transporte_enderecos',
      'atualizar endereços em lote',
      FIRESTORE_BULK_WRITE_TIMEOUT_MS
    );
  }
}

export async function updateTransporteAlunosAndEnderecosBatch(
  params: {
    alunos?: TransporteAluno[];
    enderecos?: TransporteEndereco[];
  },
  db: Firestore = defaultDb
): Promise<void> {
  const alunos = params.alunos || [];
  const enderecos = params.enderecos || [];
  if (alunos.length === 0 && enderecos.length === 0) return;

  const nowIso = new Date().toISOString();
  const ops: Array<() => { refPath: string; col: 'transporte_alunos' | 'transporte_enderecos'; id: string; data: DocumentData }> = [];

  alunos.forEach((aluno) => {
    const clean = sanitizeAlunoPayload(aluno, nowIso);
    ops.push(() => ({
      refPath: `transporte_alunos/${clean.id}`,
      col: 'transporte_alunos',
      id: clean.id,
      data: clean,
    }));
  });

  enderecos.forEach((end) => {
    const clean = sanitizeEnderecoPayload(end, end.alunoId, nowIso);
    ops.push(() => ({
      refPath: `transporte_enderecos/${clean.alunoId}`,
      col: 'transporte_enderecos',
      id: clean.alunoId,
      data: clean,
    }));
  });

  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    slice.forEach((build) => {
      const item = build();
      batch.set(doc(db, item.col, item.id), item.data);
    });
    await commitBatchWithGuard(
      batch,
      db,
      'transporte_enderecos',
      'atualizar lote de alunos e endereços do transporte',
      FIRESTORE_BULK_WRITE_TIMEOUT_MS
    );
  }
}

export function splitImportIntoBatches<T>(
  items: T[],
  maxPerBatch: number = FIRESTORE_MAX_IMPORT_BATCH_SIZE
): T[][] {
  const safeBatchSize = Math.max(
    1,
    Math.min(
      FIRESTORE_MAX_IMPORT_BATCH_SIZE,
      Number.isFinite(maxPerBatch) ? Math.trunc(maxPerBatch) : FIRESTORE_MAX_IMPORT_BATCH_SIZE
    )
  );
  const slices: T[][] = [];
  for (let i = 0; i < items.length; i += safeBatchSize) {
    slices.push(items.slice(i, i + safeBatchSize));
  }
  return slices;
}

export async function batchImportTransporteRecords(
  params: {
    items: Array<{
      aluno: TransporteAluno;
      endereco: TransporteEndereco;
      anteriorAluno?: TransporteAluno | null;
      anteriorEndereco?: TransporteEndereco | null;
    }>;
    actor: string;
    resumoImportacao: {
      totalLidas: number;
      criados: number;
      atualizados: number;
      ignorados: number;
    };
    batchSize?: number;
    onProgress?: (progress: {
      processed: number;
      total: number;
      batchIndex: number;
      totalBatches: number;
    }) => void;
  },
  db: Firestore = defaultDb
): Promise<{ batchesCommitted: number }> {
  const nowIso = new Date().toISOString();
  const requestedBatchSize =
    typeof params.batchSize === 'number' && Number.isFinite(params.batchSize)
      ? Math.trunc(params.batchSize)
      : FIRESTORE_MAX_IMPORT_BATCH_SIZE;
  const slices = splitImportIntoBatches(params.items, requestedBatchSize);

  const totalBatches = slices.length;
  let processed = 0;

  for (let batchIdx = 0; batchIdx < slices.length; batchIdx++) {
    const slice = slices[batchIdx];
    const isLastBatch = batchIdx === slices.length - 1;
    const batch = writeBatch(db);

    slice.forEach((entry) => {
      const cleanAluno = sanitizeAlunoPayload(entry.aluno, nowIso);
      const cleanEnd = sanitizeEnderecoPayload(
        entry.endereco,
        cleanAluno.id,
        nowIso
      );
      batch.set(doc(db, 'transporte_alunos', cleanAluno.id), cleanAluno);
      batch.set(doc(db, 'transporte_enderecos', cleanAluno.id), cleanEnd);
    });

    // Inclui auditoria da importação no último lote (200 * 2 + 1 = 401 <= 500 ops/batch)
    if (isLastBatch) {
      const auditId = generateTransporteId('aud');
      batch.set(
        doc(db, 'transporte_auditoria', auditId),
        sanitizeForFirestore({
          id: auditId,
          quem: normalizeActorLabel(params.actor),
          quando: nowIso,
          acao: 'IMPORTACAO_CSV_XLSX',
          colecao: 'transporte_alunos',
          documentoId: `lote_${nowIso}`,
          valorAnterior: null,
          valorNovo: sanitizeForFirestore(params.resumoImportacao),
        })
      );
    }

    await commitBatchWithGuard(
      batch,
      db,
      'transporte_alunos',
      `gravar lote ${batchIdx + 1} de ${totalBatches} da importação`,
      FIRESTORE_BULK_WRITE_TIMEOUT_MS
    );

    processed += slice.length;
    if (params.onProgress) {
      params.onProgress({
        processed,
        total: params.items.length,
        batchIndex: batchIdx + 1,
        totalBatches,
      });
    }
  }

  if (slices.length === 0) {
    await recordTransporteAudit(
      {
        quem: normalizeActorLabel(params.actor),
        acao: 'IMPORTACAO_CSV_XLSX',
        colecao: 'transporte_alunos',
        documentoId: `lote_${nowIso}`,
        valorAnterior: null,
        valorNovo: sanitizeForFirestore(params.resumoImportacao),
      },
      db
    );
  }

  return { batchesCommitted: totalBatches };
}

export function isSimulatedTransporteVeiculo(
  veiculo: Pick<TransporteVeiculo, 'id' | 'identificacao' | 'placa' | 'condutorNome' | 'simulacao'>
): boolean {
  return isFictitiousTransporteVeiculo(veiculo);
}

export interface OfficialFleetSyncResult {
  totalOfficial: number;
  activeCount: number;
  reserveCount: number;
  removedFictitiousCount: number;
  cleanedDraftRoutesCount: number;
}

export const OFFICIAL_FLEET_2_BUS_MIGRATION_SENTINEL_ID =
  'migracao_frota_2_onibus_v1';

export interface OfficialFleetReclassificationResult {
  migratedCount: number;
  alreadyMigrated: boolean;
  updatedVeiculos: TransporteVeiculo[];
}

export async function reconcileOfficialCrescerFleetTypesInFirestore(
  params: {
    veiculos: TransporteVeiculo[];
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<OfficialFleetReclassificationResult> {
  if (params.veiculos.length === 0) {
    return {
      migratedCount: 0,
      alreadyMigrated: false,
      updatedVeiculos: params.veiculos,
    };
  }

  await ensureFirestoreReadyForRead(db);

  const sentinelRef = doc(
    db,
    'transporte_config',
    OFFICIAL_FLEET_2_BUS_MIGRATION_SENTINEL_ID
  );
  try {
    const sentinelSnap = await withFirestoreTimeout(
      getDoc(sentinelRef),
      FIRESTORE_READ_TIMEOUT_MS,
      'verificar reclassificação oficial da frota'
    );
    if (sentinelSnap.exists()) {
      return {
        migratedCount: 0,
        alreadyMigrated: true,
        updatedVeiculos: params.veiculos,
      };
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.GET,
      `transporte_config/${OFFICIAL_FLEET_2_BUS_MIGRATION_SENTINEL_ID}`
    );
    throw error;
  }

  const updates = computeOfficialFleetReclassificationUpdates(params.veiculos);
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const updatedById = new Map<string, TransporteVeiculo>();

  updates.forEach(({ after }) => {
    const payload = sanitizeVeiculoPayload(after);
    updatedById.set(payload.id, payload);
    batch.set(doc(db, 'transporte_veiculos', payload.id), payload);
  });

  if (updates.length > 0) {
    const auditId = generateTransporteId('aud');
    batch.set(
      doc(db, 'transporte_auditoria', auditId),
      sanitizeForFirestore({
        id: auditId,
        quem: normalizeActorLabel(params.actor),
        quando: nowIso,
        acao: 'RECLASSIFICACAO_FROTA_2_ONIBUS',
        colecao: 'transporte_veiculos',
        documentoId: 'frota_oficial_2_onibus_43_vans',
        valorAnterior: updates.map((u) => ({
          id: u.before.id,
          carro: u.before.carro || null,
          tipo: u.before.tipo,
          capacidade: u.before.capacidade,
        })),
        valorNovo: updates.map((u) => ({
          id: u.after.id,
          carro: u.after.carro || null,
          tipo: u.after.tipo,
          capacidade: u.after.capacidade,
        })),
      })
    );
  }

  batch.set(
    sentinelRef,
    sanitizeForFirestore({
      anoLetivoAtivo: DEFAULT_ANO_LETIVO_TRANSPORTE,
      atualizadoEm: nowIso,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    'transporte_veiculos',
    'reclassificar frota oficial para micro-ônibus (30 lugares) e vans',
    FIRESTORE_BULK_WRITE_TIMEOUT_MS
  );

  const updatedVeiculos = params.veiculos
    .map((v) => updatedById.get(v.id) || v)
    .sort((a, b) => {
      const aKey = String(a.carro || a.identificacao || '');
      const bKey = String(b.carro || b.identificacao || '');
      return aKey.localeCompare(bKey, 'pt-BR', { numeric: true });
    });

  return {
    migratedCount: updates.length,
    alreadyMigrated: false,
    updatedVeiculos,
  };
}

export async function syncOfficialCrescerFleet(
  params: {
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<OfficialFleetSyncResult> {
  const officialFleet = buildOfficialCrescerFleet();
  const officialById = new Map<string, TransporteVeiculo>(
    officialFleet.map((v) => [v.id, v])
  );

  const [existingVeiculos, existingRotas] = await Promise.all([
    fetchAllTransporteVeiculos(db),
    fetchAllTransporteRotas(db),
  ]);

  const fictitiousVehiclesToDelete = existingVeiculos.filter(
    (v) => !officialById.has(v.id) && isFictitiousTransporteVeiculo(v)
  );
  const removedVehicleIds = new Set(fictitiousVehiclesToDelete.map((v) => v.id));

  // Limpa vínculos antigos em rotas em rascunho pertencentes à frota fictícia ou desatualizada
  const draftRoutesToDelete = existingRotas.filter((r) => {
    if (r.status === 'confirmada') return false;
    if (removedVehicleIds.has(r.veiculoId)) return true;
    const official = officialById.get(r.veiculoId);
    if (!official) {
      return isFictitiousTransporteVeiculo({
        id: r.veiculoId,
        identificacao: r.veiculoIdentificacao,
        placa: r.veiculoPlaca || undefined,
        condutorNome: r.condutorNome,
      });
    }
    return (
      r.veiculoIdentificacao !== official.identificacao ||
      (r.veiculoPlaca || '') !== (official.placa || '') ||
      (r.veiculoPrefixo || '') !== (official.carro || '') ||
      normalizeTransporteVeiculoTipo(r.veiculoTipo) !== official.tipo ||
      r.condutorNome !== official.condutorNome ||
      r.veiculoCapacidade !== official.capacidade ||
      !official.ativo
    );
  });

  type BatchOp =
    | { kind: 'set'; col: 'transporte_veiculos' | 'transporte_auditoria' | 'transporte_config'; id: string; data: DocumentData }
    | { kind: 'delete'; col: 'transporte_veiculos' | 'transporte_rotas'; id: string };

  const ops: BatchOp[] = [];

  fictitiousVehiclesToDelete.forEach((v) => {
    ops.push({ kind: 'delete', col: 'transporte_veiculos', id: v.id });
  });

  draftRoutesToDelete.forEach((r) => {
    ops.push({ kind: 'delete', col: 'transporte_rotas', id: r.id });
  });

  const existingById = new Map<string, TransporteVeiculo>(
    existingVeiculos.map((v) => [v.id, v])
  );

  officialFleet.forEach((v) => {
    const existingRegiao = clampOptStr(existingById.get(v.id)?.regiaoRota, 160);
    ops.push({
      kind: 'set',
      col: 'transporte_veiculos',
      id: v.id,
      data: sanitizeForFirestore({
        ...v,
        ...(existingRegiao ? { regiaoRota: existingRegiao } : {}),
      }),
    });
  });

  const activeCount = officialFleet.filter((v) => v.ativo).length;
  const reserveCount = officialFleet.length - activeCount;
  const nowIso = new Date().toISOString();
  ops.push({
    kind: 'set',
    col: 'transporte_config',
    id: OFFICIAL_FLEET_2_BUS_MIGRATION_SENTINEL_ID,
    data: sanitizeForFirestore({
      anoLetivoAtivo: DEFAULT_ANO_LETIVO_TRANSPORTE,
      atualizadoEm: nowIso,
    }),
  });
  const auditId = generateTransporteId('aud');
  ops.push({
    kind: 'set',
    col: 'transporte_auditoria',
    id: auditId,
    data: sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'CARGA_FROTA_OFICIAL_REAL',
      colecao: 'transporte_veiculos',
      documentoId: 'frota_oficial_crescer_48',
      valorAnterior: {
        ficticiosRemovidos: fictitiousVehiclesToDelete.length,
        rascunhosLimpos: draftRoutesToDelete.length,
      },
      valorNovo: {
        totalOficial: officialFleet.length,
        ativos: activeCount,
        reserva: reserveCount,
        microOnibusOficiais: officialFleet.filter((v) => isMicroOnibusTipo(v.tipo)).length,
        vansAtivas: officialFleet.filter((v) => v.ativo && v.tipo === 'van').length,
      },
    }),
  });

  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
    const slice = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    slice.forEach((op) => {
      if (op.kind === 'delete') {
        batch.delete(doc(db, op.col, op.id));
      } else {
        batch.set(doc(db, op.col, op.id), op.data);
      }
    });
    await commitBatchWithGuard(
      batch,
      db,
      'transporte_veiculos',
      'carregar frota oficial real no Firestore',
      FIRESTORE_BULK_WRITE_TIMEOUT_MS
    );
  }

  return {
    totalOfficial: officialFleet.length,
    activeCount,
    reserveCount,
    removedFictitiousCount: fictitiousVehiclesToDelete.length,
    cleanedDraftRoutesCount: draftRoutesToDelete.length,
  };
}

export function buildSimulatedTransporteFleet(): TransporteVeiculo[] {
  const fleet: TransporteVeiculo[] = [];

  for (let i = 1; i <= 50; i++) {
    const num2 = String(i).padStart(2, '0');
    const num4 = String(i).padStart(4, '0');
    fleet.push({
      id: `sim_veic_van_${num2}`,
      identificacao: `Van ${num2}`,
      placa: `SIM-${num4}`,
      tipo: 'van',
      capacidade: 15,
      condutorNome: `Motorista ${num2}`,
      condutorTelefone: '',
      monitorNome: '',
      monitorTelefone: '',
      ativo: true,
      simulacao: true,
    });
  }

  for (let j = 1; j <= 2; j++) {
    const num2 = String(j).padStart(2, '0');
    const driverNum = String(50 + j).padStart(2, '0');
    const plateNum = String(50 + j).padStart(4, '0');
    fleet.push({
      id: `sim_veic_onibus_${num2}`,
      identificacao: `Micro-ônibus ${num2}`,
      placa: `SIM-${plateNum}`,
      tipo: 'micro-ônibus',
      capacidade: 44,
      condutorNome: `Motorista ${driverNum}`,
      condutorTelefone: '',
      monitorNome: '',
      monitorTelefone: '',
      ativo: true,
      simulacao: true,
    });
  }

  return fleet;
}

export async function generateSimulatedTransporteFleet(
  params: {
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<{ createdCount: number; vans: number; onibus: number }> {
  const fleet = buildSimulatedTransporteFleet();
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  fleet.forEach((v) => {
    batch.set(doc(db, 'transporte_veiculos', v.id), sanitizeForFirestore(v));
  });

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'GERAR_FROTA_SIMULACAO',
      colecao: 'transporte_veiculos',
      documentoId: 'frota_teste_52',
      valorAnterior: null,
      valorNovo: {
        vans: 50,
        onibus: 2,
        totalVeiculos: fleet.length,
        prefixoId: 'sim_veic_',
      },
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    'transporte_veiculos',
    'gerar frota de teste em lote no Firestore',
    FIRESTORE_BULK_WRITE_TIMEOUT_MS
  );

  return { createdCount: fleet.length, vans: 50, onibus: 2 };
}

export async function clearSimulatedTransporteFleet(
  params: {
    veiculos?: TransporteVeiculo[];
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<{ deletedCount: number }> {
  const sourceList = params.veiculos ?? (await fetchAllTransporteVeiculos(db));
  const targets = sourceList.filter((v) => isSimulatedTransporteVeiculo(v));
  if (targets.length === 0) {
    return { deletedCount: 0 };
  }

  const nowIso = new Date().toISOString();
  const slices = splitImportIntoBatches(targets, FIRESTORE_BATCH_LIMIT);

  for (let idx = 0; idx < slices.length; idx++) {
    const slice = slices[idx];
    const isLast = idx === slices.length - 1;
    const batch = writeBatch(db);

    slice.forEach((v) => {
      batch.delete(doc(db, 'transporte_veiculos', v.id));
    });

    if (isLast) {
      const auditId = generateTransporteId('aud');
      batch.set(
        doc(db, 'transporte_auditoria', auditId),
        sanitizeForFirestore({
          id: auditId,
          quem: normalizeActorLabel(params.actor),
          quando: nowIso,
          acao: 'LIMPAR_FROTA_SIMULACAO',
          colecao: 'transporte_veiculos',
          documentoId: 'frota_teste_limpeza',
          valorAnterior: { totalRemovidos: targets.length },
          valorNovo: null,
        })
      );
    }

    await commitBatchWithGuard(
      batch,
      db,
      'transporte_veiculos',
      'limpar frota de teste no Firestore',
      FIRESTORE_BULK_WRITE_TIMEOUT_MS
    );
  }

  return { deletedCount: targets.length };
}

function sanitizeVeiculoPayload(veiculo: TransporteVeiculo): TransporteVeiculo {
  const identificacao = clampOptStr(veiculo.identificacao, 120);
  if (!identificacao) {
    throw new Error('Identificação do veículo é obrigatória.');
  }
  const capRaw = Number(veiculo.capacidade);
  if (!Number.isFinite(capRaw) || capRaw < 1 || capRaw > 120) {
    throw new Error('Capacidade do veículo deve ser um número entre 1 e 120.');
  }

  const veiculoId = clampOptStr(veiculo.id, 160) || generateTransporteId('veic');
  const placa = clampOptStr(veiculo.placa, 24).toUpperCase();
  const carro = clampOptStr(veiculo.carro, 40);
  const statusOperacional =
    veiculo.statusOperacional === 'reserva' ||
    veiculo.statusOperacional === 'inativo' ||
    veiculo.statusOperacional === 'ativo'
      ? veiculo.statusOperacional
      : veiculo.ativo
      ? 'ativo'
      : 'inativo';
  const isSim = veiculo.simulacao === true || veiculoId.startsWith('sim_veic_');

  return sanitizeForFirestore({
    id: veiculoId,
    ...(carro ? { carro } : {}),
    identificacao,
    ...(placa ? { placa } : {}),
    tipo: normalizeTransporteVeiculoTipo(veiculo.tipo),
    capacidade: Math.round(capRaw),
    condutorNome: clampOptStr(veiculo.condutorNome, 160),
    condutorTelefone: clampOptStr(veiculo.condutorTelefone, 40),
    regiaoRota: clampOptStr(veiculo.regiaoRota, 160),
    monitorNome: clampOptStr(veiculo.monitorNome, 160),
    monitorTelefone: clampOptStr(veiculo.monitorTelefone, 40),
    ativo: Boolean(veiculo.ativo),
    statusOperacional,
    ...(isSim ? { simulacao: true } : {}),
  });
}

export async function saveTransporteVeiculo(
  params: {
    veiculo: TransporteVeiculo;
    anterior?: TransporteVeiculo | null;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const veiculoPayload = sanitizeVeiculoPayload(params.veiculo);

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_veiculos', veiculoPayload.id), veiculoPayload);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: params.anterior ? 'ATUALIZAR_VEICULO' : 'CRIAR_VEICULO',
      colecao: 'transporte_veiculos',
      documentoId: veiculoPayload.id,
      valorAnterior: params.anterior ?? null,
      valorNovo: veiculoPayload,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_veiculos/${veiculoPayload.id}`,
    'salvar veículo'
  );
}

export async function deleteTransporteVeiculo(
  params: {
    veiculo: TransporteVeiculo;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const veiculoId = clampOptStr(params.veiculo.id, 160);
  if (!veiculoId) {
    throw new Error('ID do veículo inválido para exclusão.');
  }

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'transporte_veiculos', veiculoId));

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'EXCLUIR_VEICULO',
      colecao: 'transporte_veiculos',
      documentoId: veiculoId,
      valorAnterior: params.veiculo,
      valorNovo: null,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_veiculos/${veiculoId}`,
    'excluir veículo'
  );
}

export async function saveTransporteViagem(
  params: {
    viagem: TransporteViagem;
    anterior?: TransporteViagem | null;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const nome = clampOptStr(params.viagem.nome, 120);
  if (!nome) {
    throw new Error('Nome da viagem é obrigatório.');
  }

  const sentido = params.viagem.sentido === 'volta' ? 'volta' : 'ida';
  const viagemPayload: TransporteViagem = sanitizeForFirestore({
    id: clampOptStr(params.viagem.id, 160) || generateTransporteId('viagem'),
    nome,
    sentido,
    horarioLimiteChegada:
      sentido === 'ida'
        ? clampOptStr(params.viagem.horarioLimiteChegada, 16) || null
        : null,
    horarioSaidaEscola:
      sentido === 'volta'
        ? clampOptStr(params.viagem.horarioSaidaEscola, 16) || null
        : null,
    ordem: sanitizeOptNumber(params.viagem.ordem) ?? 99,
    regraAlunosAtendidos:
      params.viagem.regraAlunosAtendidos &&
      typeof params.viagem.regraAlunosAtendidos === 'object'
        ? {
            ...params.viagem.regraAlunosAtendidos,
            descricao: clampOptStr(
              params.viagem.regraAlunosAtendidos.descricao,
              240
            ),
          }
        : { descricao: '' },
  });

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_viagens', viagemPayload.id), viagemPayload);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: params.anterior ? 'ATUALIZAR_VIAGEM' : 'CRIAR_VIAGEM',
      colecao: 'transporte_viagens',
      documentoId: viagemPayload.id,
      valorAnterior: params.anterior ?? null,
      valorNovo: viagemPayload,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    `transporte_viagens/${viagemPayload.id}`,
    'salvar viagem'
  );
}

export async function saveTransporteConfig(
  params: {
    config: TransporteConfig;
    anterior?: TransporteConfig | null;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<TransporteConfig> {
  const lat = sanitizeOptNumber(params.config.lat);
  const lng = sanitizeOptNumber(params.config.lng);
  if (lat !== null && (lat < -90 || lat > 90)) {
    throw new Error('Latitude da escola deve estar entre -90 e 90.');
  }
  if (lng !== null && (lng < -180 || lng > 180)) {
    throw new Error('Longitude da escola deve estar entre -180 e 180.');
  }

  const tempoParada = sanitizeOptNumber(params.config.tempoParadaPorAlunoMin);
  const folgaMinima = sanitizeOptNumber(params.config.folgaMinimaEntreViagensMin);
  const tempoMaximo = sanitizeOptNumber(params.config.tempoMaximoAlunoNoVeiculoMin);

  if (
    (tempoParada !== null && tempoParada < 0) ||
    (folgaMinima !== null && folgaMinima < 0) ||
    (tempoMaximo !== null && tempoMaximo < 0)
  ) {
    throw new Error('Os tempos operacionais em minutos não podem ser negativos.');
  }

  const rawAnoAtivo = (params.config as unknown as Record<string, unknown>)
    .anoLetivoAtivo;
  let anoLetivoAtivo = DEFAULT_ANO_LETIVO_TRANSPORTE;
  if (rawAnoAtivo !== undefined && rawAnoAtivo !== null && rawAnoAtivo !== '') {
    const parsedAno = Number(rawAnoAtivo);
    if (
      !Number.isInteger(parsedAno) ||
      parsedAno < MIN_ANO_LETIVO_TRANSPORTE ||
      parsedAno > MAX_ANO_LETIVO_TRANSPORTE
    ) {
      throw new Error(
        `Ano Letivo Ativo inválido ("${String(rawAnoAtivo)}"). Informe um ano inteiro entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE}.`
      );
    }
    anoLetivoAtivo = parsedAno;
  }

  const nowIso = new Date().toISOString();
  const payload: TransporteConfig = sanitizeForFirestore({
    anoLetivoAtivo,
    enderecoEscola: clampOptStr(params.config.enderecoEscola, 500),
    lat: lat !== null ? Number(lat.toFixed(6)) : null,
    lng: lng !== null ? Number(lng.toFixed(6)) : null,
    tempoParadaPorAlunoMin: tempoParada,
    folgaMinimaEntreViagensMin: folgaMinima,
    tempoMaximoAlunoNoVeiculoMin: tempoMaximo,
    atualizadoEm: nowIso,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'transporte_config', 'principal'), payload);

  const auditId = generateTransporteId('aud');
  batch.set(
    doc(db, 'transporte_auditoria', auditId),
    sanitizeForFirestore({
      id: auditId,
      quem: normalizeActorLabel(params.actor),
      quando: nowIso,
      acao: 'ATUALIZAR_CONFIG_TRANSPORTE',
      colecao: 'transporte_config',
      documentoId: 'principal',
      valorAnterior: params.anterior ?? null,
      valorNovo: payload,
    })
  );

  await commitBatchWithGuard(
    batch,
    db,
    'transporte_config/principal',
    'salvar configurações do transporte'
  );
  return payload;
}

export function buildTransporteRotaId(
  anoLetivo: number,
  viagemId: string,
  veiculoId: string
): string {
  const safeViagem = clampOptStr(viagemId, 60).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeVeic = clampOptStr(veiculoId, 60).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${normalizeAnoLetivo(anoLetivo)}__${safeViagem}__${safeVeic}`.slice(0, 160);
}

function sanitizeRotaPayload(
  rota: TransporteRota,
  nowIso: string
): TransporteRota {
  const anoLetivo = normalizeAnoLetivo(rota.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
  const viagemId = clampOptStr(rota.viagemId, 160);
  const veiculoId = clampOptStr(rota.veiculoId, 160);
  if (!viagemId || !veiculoId) {
    throw new Error('Viagem e Veículo são obrigatórios para gravar rota no Firestore.');
  }

  const capacidade = Math.max(1, Math.min(120, Math.round(Number(rota.veiculoCapacidade) || 1)));
  const paradas = (Array.isArray(rota.paradas) ? rota.paradas : [])
    .slice(0, capacidade)
    .map((p, idx) => ({
      ordem: idx + 1,
      alunoId: clampOptStr(p.alunoId, 160),
      alunoNome: clampOptStr(p.alunoNome, 160),
      turma: clampOptStr(p.turma, 80),
      segmento: clampOptStr(p.segmento, 80),
      responsavelNome: p.responsavelNome ? clampOptStr(p.responsavelNome, 160) : null,
      responsavelTelefone: p.responsavelTelefone
        ? clampOptStr(p.responsavelTelefone, 40)
        : null,
      enderecoTexto: clampOptStr(p.enderecoTexto, 300),
      bairro: p.bairro ? clampOptStr(p.bairro, 120) : null,
      cidade: p.cidade ? clampOptStr(p.cidade, 120) : null,
      lat: Number(Number(p.lat).toFixed(6)),
      lng: Number(Number(p.lng).toFixed(6)),
      origemCoordenada: (
        p.origemCoordenada === 'ida' || p.origemCoordenada === 'volta'
          ? p.origemCoordenada
          : 'principal'
      ) as 'ida' | 'volta' | 'principal',
      distanciaAnteriorKm: Number((Number(p.distanciaAnteriorKm) || 0).toFixed(2)),
      tempoDeslocamentoMin: Math.max(0, Math.round(Number(p.tempoDeslocamentoMin) || 0)),
      horarioPrevisto: clampOptStr(p.horarioPrevisto, 16) || '00:00',
      ...(p.idaVeiculoId
        ? { idaVeiculoId: clampOptStr(p.idaVeiculoId, 160) }
        : {}),
      ...(p.idaVeiculoIdentificacao
        ? { idaVeiculoIdentificacao: clampOptStr(p.idaVeiculoIdentificacao, 120) }
        : {}),
      ...(p.idaCondutorNome
        ? { idaCondutorNome: clampOptStr(p.idaCondutorNome, 160) }
        : {}),
      ...(typeof p.manteveVeiculoIda === 'boolean'
        ? { manteveVeiculoIda: p.manteveVeiculoIda }
        : {}),
      ...(p.motivoRealocacaoVolta
        ? { motivoRealocacaoVolta: clampOptStr(p.motivoRealocacaoVolta, 160) }
        : {}),
      ...(p.sobeDesceAcao === 'desembarque' || p.sobeDesceAcao === 'embarque'
        ? { sobeDesceAcao: p.sobeDesceAcao }
        : {}),
      ...(typeof p.sobeDesceOrdem === 'number' && Number.isFinite(p.sobeDesceOrdem)
        ? { sobeDesceOrdem: Math.max(1, Math.trunc(p.sobeDesceOrdem)) }
        : {}),
      ...(typeof p.sobeDesceLotacaoApos === 'number' &&
      Number.isFinite(p.sobeDesceLotacaoApos)
        ? { sobeDesceLotacaoApos: Math.max(0, Math.trunc(p.sobeDesceLotacaoApos)) }
        : {}),
    }));

  const rotaId =
    clampOptStr(rota.id, 160) || buildTransporteRotaId(anoLetivo, viagemId, veiculoId);

  return sanitizeForFirestore({
    id: rotaId,
    anoLetivo,
    viagemId,
    viagemNome: clampOptStr(rota.viagemNome, 120) || viagemId,
    sentido: rota.sentido === 'volta' ? 'volta' : 'ida',
    veiculoId,
    ...(rota.veiculoPrefixo
      ? { veiculoPrefixo: clampOptStr(rota.veiculoPrefixo, 40) }
      : {}),
    veiculoIdentificacao: clampOptStr(rota.veiculoIdentificacao, 120) || veiculoId,
    ...(rota.veiculoPlaca
      ? { veiculoPlaca: clampOptStr(rota.veiculoPlaca, 24).toUpperCase() }
      : {}),
    veiculoTipo: normalizeTransporteVeiculoTipo(rota.veiculoTipo),
    veiculoCapacidade: capacidade,
    condutorNome: clampOptStr(rota.condutorNome, 160),
    condutorTelefone: clampOptStr(rota.condutorTelefone, 40),
    regiaoRota: rota.regiaoRota ? clampOptStr(rota.regiaoRota, 160) : null,
    modoRoteirizacao:
      rota.modoRoteirizacao === 'regional_circular' ||
      rota.modoRoteirizacao === 'por_condutor'
        ? rota.modoRoteirizacao
        : 'radial',
    monitorNome: rota.monitorNome ? clampOptStr(rota.monitorNome, 160) : null,
    monitorTelefone: rota.monitorTelefone ? clampOptStr(rota.monitorTelefone, 40) : null,
    corHex: clampOptStr(rota.corHex, 24) || '#2563EB',
    status: rota.status === 'confirmada' ? 'confirmada' : 'rascunho',
    ...(rota.usaVeiculoReserva === true ? { usaVeiculoReserva: true } : {}),
    ...(rota.sobeDesceAtivo === true
      ? {
          sobeDesceAtivo: true,
          ...(rota.sobeDesceParceiraViagemId
            ? {
                sobeDesceParceiraViagemId: clampOptStr(
                  rota.sobeDesceParceiraViagemId,
                  160
                ),
              }
            : {}),
          ...(typeof rota.sobeDesceTotalDesembarques === 'number'
            ? {
                sobeDesceTotalDesembarques: Math.max(
                  0,
                  Math.trunc(rota.sobeDesceTotalDesembarques)
                ),
              }
            : {}),
          ...(typeof rota.sobeDesceTotalEmbarques === 'number'
            ? {
                sobeDesceTotalEmbarques: Math.max(
                  0,
                  Math.trunc(rota.sobeDesceTotalEmbarques)
                ),
              }
            : {}),
          ...(typeof rota.sobeDesceLotacaoPico === 'number'
            ? {
                sobeDesceLotacaoPico: Math.max(
                  0,
                  Math.trunc(rota.sobeDesceLotacaoPico)
                ),
              }
            : {}),
        }
      : {}),
    horarioSaidaPrevisto: clampOptStr(rota.horarioSaidaPrevisto, 16) || '07:00',
    horarioChegadaPrevisto: clampOptStr(rota.horarioChegadaPrevisto, 16) || '07:00',
    escolaLat: Number(Number(rota.escolaLat).toFixed(6)),
    escolaLng: Number(Number(rota.escolaLng).toFixed(6)),
    escolaEndereco: rota.escolaEndereco ? clampOptStr(rota.escolaEndereco, 500) : null,
    totalAlunos: paradas.length,
    distanciaTotalKm: Number(Math.max(0, Number(rota.distanciaTotalKm) || 0).toFixed(2)),
    tempoEstimadoMin: Math.max(0, Math.round(Number(rota.tempoEstimadoMin) || 0)),
    paradas,
    excedentesCount:
      typeof rota.excedentesCount === 'number' && Number.isFinite(rota.excedentesCount)
        ? Math.max(0, Math.trunc(rota.excedentesCount))
        : 0,
    criadoEm: clampOptStr(rota.criadoEm, 64) || nowIso,
    atualizadoEm: nowIso,
  });
}

export async function fetchAllTransporteRotas(
  db: Firestore = defaultDb
): Promise<TransporteRota[]> {
  const list = await fetchCollectionPaginated<TransporteRota>('transporte_rotas', db);
  return list
    .map((r) => ({
      ...r,
      veiculoTipo: normalizeTransporteVeiculoTipo(r.veiculoTipo),
      anoLetivo: normalizeAnoLetivo(r.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE),
    }))
    .sort((a, b) =>
      a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
    );
}

export async function fetchTransporteRotasByViagem(
  params: {
    viagemId: string;
    anoLetivo?: number;
  },
  db: Firestore = defaultDb
): Promise<TransporteRota[]> {
  const viagemId = clampOptStr(params.viagemId, 160);
  if (!viagemId) return [];

  await ensureFirestoreReadyForRead(db);
  try {
    const q = query(
      collection(db, 'transporte_rotas'),
      where('viagemId', '==', viagemId),
      limit(200)
    );
    const snapshot = await withFirestoreTimeout(
      getDocs(q),
      FIRESTORE_READ_TIMEOUT_MS,
      'carregar rotas da viagem selecionada'
    );
    const targetAno =
      typeof params.anoLetivo === 'number'
        ? normalizeAnoLetivo(params.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE)
        : null;

    return snapshot.docs
      .map((d) => {
        const raw = d.data() as TransporteRota;
        return {
          ...raw,
          id: raw.id || d.id,
          veiculoTipo: normalizeTransporteVeiculoTipo(raw.veiculoTipo),
          anoLetivo: normalizeAnoLetivo(raw.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE),
        };
      })
      .filter((r) => (targetAno === null ? true : r.anoLetivo === targetAno))
      .sort((a, b) =>
        a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'transporte_rotas');
    throw error;
  }
}

export async function fetchTransporteRotasBySentido(
  params: {
    sentido: 'ida' | 'volta';
    anoLetivo?: number;
  },
  db: Firestore = defaultDb
): Promise<TransporteRota[]> {
  await ensureFirestoreReadyForRead(db);
  try {
    const q = query(
      collection(db, 'transporte_rotas'),
      where('sentido', '==', params.sentido),
      limit(300)
    );
    const snapshot = await withFirestoreTimeout(
      getDocs(q),
      FIRESTORE_READ_TIMEOUT_MS,
      `carregar rotas de ${params.sentido}`
    );
    const targetAno =
      typeof params.anoLetivo === 'number'
        ? normalizeAnoLetivo(params.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE)
        : null;

    return snapshot.docs
      .map((d) => {
        const raw = d.data() as TransporteRota;
        return {
          ...raw,
          id: raw.id || d.id,
          veiculoTipo: normalizeTransporteVeiculoTipo(raw.veiculoTipo),
          anoLetivo: normalizeAnoLetivo(raw.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE),
        };
      })
      .filter((r) => (targetAno === null ? true : r.anoLetivo === targetAno))
      .sort((a, b) =>
        a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'transporte_rotas');
    throw error;
  }
}

export async function saveTransporteRotasBatch(
  params: {
    rotas: TransporteRota[];
    obsoleteRouteIds?: string[];
    anoLetivo: number;
    viagemId: string;
    actor: string;
    acao?: string;
    resumo?: Record<string, unknown>;
    onProgress?: (progress: RouteBatchProgressInfo) => void;
  },
  db: Firestore = defaultDb
): Promise<TransporteRota[]> {
  const nowIso = new Date().toISOString();
  const sanitized = params.rotas.map((r) => sanitizeRotaPayload(r, nowIso));
  const deleteIds = (params.obsoleteRouteIds || []).filter(
    (id) => Boolean(id) && !sanitized.some((r) => r.id === id)
  );

  const plan = buildRouteWriteBatchPlan(
    sanitized,
    deleteIds,
    TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE
  );
  const auditId = generateTransporteId('aud');
  let savedRoutes = 0;
  let deletedRoutes = 0;

  for (const step of plan) {
    const batchNumber = step.batchIndex + 1;
    const isDeleteOnlyStep =
      step.rotasToSet.length === 0 && step.rotaIdsToDelete.length > 0;
    const progressLabel = isDeleteOnlyStep
      ? `Salvando lote ${batchNumber}/${step.totalBatches} (limpando ${step.rotaIdsToDelete.length} rascunho(s) antigo(s))...`
      : `Salvando lote ${batchNumber}/${step.totalBatches} (${Math.min(
          sanitized.length,
          savedRoutes + step.rotasToSet.length
        )}/${sanitized.length} rotas)...`;

    params.onProgress?.({
      currentBatch: batchNumber,
      totalBatches: step.totalBatches,
      savedRoutes,
      totalRoutes: sanitized.length,
      deletedRoutes,
      totalDeletes: deleteIds.length,
      label: progressLabel,
    });

    const batch = writeBatch(db);
    step.rotasToSet.forEach((rota) => {
      batch.set(doc(db, 'transporte_rotas', rota.id), rota);
    });
    step.rotaIdsToDelete.forEach((id) => {
      batch.delete(doc(db, 'transporte_rotas', id));
    });

    if (step.includeAudit) {
      batch.set(
        doc(db, 'transporte_auditoria', auditId),
        sanitizeForFirestore({
          id: auditId,
          quem: normalizeActorLabel(params.actor),
          quando: nowIso,
          acao: clampOptStr(params.acao || 'GERAR_ROTAS_VIAGEM', 80),
          colecao: 'transporte_rotas',
          documentoId: `${params.anoLetivo}__${params.viagemId}`,
          valorAnterior: deleteIds.length > 0 ? { removidas: deleteIds } : null,
          valorNovo: sanitizeForFirestore(
            params.resumo || {
              rotas: sanitized.map((r) => ({
                id: r.id,
                veiculo: r.veiculoIdentificacao,
                alunos: r.totalAlunos,
                distanciaTotalKm: r.distanciaTotalKm,
                status: r.status,
              })),
            }
          ),
        })
      );
    }

    await commitBatchWithGuard(
      batch,
      db,
      'transporte_rotas',
      `salvar lote ${batchNumber}/${step.totalBatches} de rotas no Firestore`,
      null
    );

    savedRoutes += step.rotasToSet.length;
    deletedRoutes += step.rotaIdsToDelete.length;
  }

  return sanitized;
}

export async function saveTransporteRotasManualPair(
  params: {
    rotasAtualizadas: TransporteRota[];
    anteriorResumo?: unknown;
    actor: string;
    acao: string;
    documentoId: string;
  },
  db: Firestore = defaultDb
): Promise<TransporteRota[]> {
  const nowIso = new Date().toISOString();
  const sanitized = params.rotasAtualizadas.map((r) => sanitizeRotaPayload(r, nowIso));

  const chunks = chunkArrayItems(
    sanitized,
    TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE
  );
  const auditId = generateTransporteId('aud');

  for (let i = 0; i < Math.max(1, chunks.length); i++) {
    const chunk = chunks[i] || [];
    const isLast = i === Math.max(1, chunks.length) - 1;
    const batch = writeBatch(db);
    chunk.forEach((rota) => {
      batch.set(doc(db, 'transporte_rotas', rota.id), rota);
    });

    if (isLast) {
      batch.set(
        doc(db, 'transporte_auditoria', auditId),
        sanitizeForFirestore({
          id: auditId,
          quem: normalizeActorLabel(params.actor),
          quando: nowIso,
          acao: clampOptStr(params.acao, 80),
          colecao: 'transporte_rotas',
          documentoId: clampOptStr(params.documentoId, 160),
          valorAnterior: params.anteriorResumo ?? null,
          valorNovo: sanitized.map((r) => ({
            id: r.id,
            veiculo: r.veiculoIdentificacao,
            totalAlunos: r.totalAlunos,
            status: r.status,
            distanciaTotalKm: r.distanciaTotalKm,
          })),
        })
      );
    }

    await commitBatchWithGuard(
      batch,
      db,
      'transporte_rotas',
      'atualizar rota no Firestore',
      null
    );
  }

  return sanitized;
}

export async function deleteTransporteRotasByIds(
  params: {
    rotaIds: string[];
    anoLetivo: number;
    viagemId: string;
    actor: string;
    onProgress?: (progress: {
      currentBatch: number;
      totalBatches: number;
      label: string;
    }) => void;
  },
  db: Firestore = defaultDb
): Promise<void> {
  if (params.rotaIds.length === 0) return;
  const nowIso = new Date().toISOString();
  const chunks = chunkArrayItems(
    params.rotaIds,
    TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE
  );
  const auditId = generateTransporteId('aud');

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const batchNumber = i + 1;
    const totalBatches = chunks.length;
    params.onProgress?.({
      currentBatch: batchNumber,
      totalBatches,
      label: `Removendo lote ${batchNumber}/${totalBatches}...`,
    });

    const batch = writeBatch(db);
    chunk.forEach((id) => {
      batch.delete(doc(db, 'transporte_rotas', id));
    });

    if (i === totalBatches - 1) {
      batch.set(
        doc(db, 'transporte_auditoria', auditId),
        sanitizeForFirestore({
          id: auditId,
          quem: normalizeActorLabel(params.actor),
          quando: nowIso,
          acao: 'LIMPAR_ROTAS_VIAGEM',
          colecao: 'transporte_rotas',
          documentoId: `${params.anoLetivo}__${params.viagemId}`,
          valorAnterior: { rotasRemovidas: params.rotaIds },
          valorNovo: null,
        })
      );
    }

    await commitBatchWithGuard(
      batch,
      db,
      'transporte_rotas',
      `limpar lote ${batchNumber}/${totalBatches} de rotas da viagem`,
      null
    );
  }
}

