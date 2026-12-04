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
  TransporteAluno,
  TransporteAuditoria,
  TransporteConfig,
  TransporteEndereco,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  DEFAULT_TRANSPORTE_VIAGENS,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  normalizeAnoLetivo,
  normalizeCep,
} from '../utils/viagensDefaults';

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
  timeoutMs: number = FIRESTORE_WRITE_TIMEOUT_MS
): Promise<void> {
  await ensureFirestoreReadyForWrite(db);
  try {
    await withFirestoreTimeout(batch.commit(), timeoutMs, actionLabel);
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
    endereco.precisao === 'aproximada_cep'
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

async function fetchCollectionPaginated<T>(
  collectionName: string,
  db: Firestore = defaultDb
): Promise<T[]> {
  if (!collectionName.startsWith('transporte_')) {
    throw new Error(
      `Acesso bloqueado por isolamento: coleção "${collectionName}" não pertence ao módulo Transporte.`
    );
  }

  if (
    db === defaultDb &&
    typeof navigator !== 'undefined' &&
    navigator.onLine !== false &&
    !getIsFirestoreQuotaExceeded()
  ) {
    await reconnectFirestore(false).catch(() => false);
  }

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
        allDocs.push({ ...(d.data() as T), id: (d.data() as any)?.id || d.id });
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
      e.precisao === 'aproximada_cep'
        ? e.precisao
        : null,
  }));
}

export async function fetchAllTransporteVeiculos(
  db: Firestore = defaultDb
): Promise<TransporteVeiculo[]> {
  const list = await fetchCollectionPaginated<TransporteVeiculo>('transporte_veiculos', db);
  return list.sort((a, b) => a.identificacao.localeCompare(b.identificacao, 'pt-BR'));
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

export async function saveTransporteVeiculo(
  params: {
    veiculo: TransporteVeiculo;
    anterior?: TransporteVeiculo | null;
    actor: string;
  },
  db: Firestore = defaultDb
): Promise<void> {
  const identificacao = clampOptStr(params.veiculo.identificacao, 120);
  if (!identificacao) {
    throw new Error('Identificação do veículo é obrigatória.');
  }
  const capRaw = Number(params.veiculo.capacidade);
  if (!Number.isFinite(capRaw) || capRaw < 1 || capRaw > 120) {
    throw new Error('Capacidade do veículo deve ser um número entre 1 e 120.');
  }

  const veiculoPayload: TransporteVeiculo = sanitizeForFirestore({
    id: clampOptStr(params.veiculo.id, 160) || generateTransporteId('veic'),
    identificacao,
    tipo: params.veiculo.tipo === 'ônibus' ? 'ônibus' : 'van',
    capacidade: Math.round(capRaw),
    condutorNome: clampOptStr(params.veiculo.condutorNome, 160),
    condutorTelefone: clampOptStr(params.veiculo.condutorTelefone, 40),
    ativo: Boolean(params.veiculo.ativo),
  });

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
