import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Edit2,
  Power,
  Trash2,
  MapPin,
  ChevronLeft,
  ChevronRight,
  X,
  ShieldAlert,
  AlertTriangle,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import {
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteEnderecoPrecisao,
  TransporteEnderecoStatus,
  TransporteTurno,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  deriveDefaultViagensIds,
  formatMainAddressText,
  hasMinimumAddressForGeocoding,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  normalizeAnoLetivo,
  normalizeCep,
  normalizeTextKey,
  parseFreeformAddressForGeocode,
  resolveAlternativeAddressField,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import {
  isValidCoordPair,
  validateCoordinateInRmcPerimeter,
} from '../server/routeOptimizer';
import {
  adjustTransporteEnderecoManual,
  applyManualPinBatchToAlunos,
  deleteTransporteAluno,
  generateTransporteId,
  getActorLabel,
  ManualPinBatchTarget,
  saveTransporteAlunoComEndereco,
  toggleTransporteAlunoAtivo,
} from '../services/transporteFirestoreService';
import { geocodeAddressBatchViaServer } from '../services/transporteApiService';
import {
  findSameAddressBatchCandidates,
  findSiblingPositionSuggestions,
} from '../utils/siblingAddressUtils';
const TransporteLeafletMapModal = React.lazy(() =>
  import('./TransporteLeafletMapModal').then((m) => ({
    default: m.TransporteLeafletMapModal,
  }))
);

interface TransporteAlunosViewProps {
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
  viagens: TransporteViagem[];
  config: TransporteConfig | null;
  currentUser?: UserProfile | null;
  runConfirmedAction: <T>(
    fn: () => Promise<T>,
    opts?: {
      pendingMessage?: string;
      successMessage?: string;
      errorMessage?: string;
    }
  ) => Promise<boolean>;
  onDataUpdated: () => Promise<void>;
}

const PAGE_SIZE = 25;

type MapPinTargetMode = 'principal' | 'ida' | 'volta';

interface OutlierFieldFlag {
  mode: MapPinTargetMode;
  label: string;
  reason: string;
  distanceKm: number | null;
}

interface StudentOutlierAudit {
  isOutlier: boolean;
  fields: OutlierFieldFlag[];
}

function hasOutlierMgOrTresCoracoesText(text: string | null | undefined): boolean {
  const norm = normalizeTextKey(text || '');
  if (!norm) return false;
  return norm.includes('tres coracoes') || /\bmg\b/.test(norm);
}

function inspectFieldOutlier(
  mode: MapPinTargetMode,
  label: string,
  lat: number | null | undefined,
  lng: number | null | undefined,
  addressText: string | null | undefined,
  escolaCoord: { lat: number | null; lng: number | null } | null
): OutlierFieldFlag | null {
  const reasons: string[] = [];
  let distanceKm: number | null = null;

  const hasAnyCoord =
    (lat !== null && lat !== undefined) || (lng !== null && lng !== undefined);
  if (hasAnyCoord) {
    if (!isValidCoordPair(lat, lng)) {
      reasons.push('Coordenada inválida');
    } else {
      const check = validateCoordinateInRmcPerimeter({ lat, lng }, escolaCoord);
      if (!check.valid) {
        if (check.distanceKm > 0) {
          distanceKm = check.distanceKm;
          reasons.push(`${check.distanceKm.toFixed(1)} km da escola`);
        } else {
          reasons.push('Fora da RMC');
        }
      }
    }
  }

  if (hasOutlierMgOrTresCoracoesText(addressText)) {
    reasons.push('Texto com MG / Três Corações');
  }

  if (reasons.length === 0) return null;
  return {
    mode,
    label,
    reason: reasons.join(' • '),
    distanceKm,
  };
}

function inspectStudentOutlier(
  aluno: TransporteAluno,
  end: TransporteEndereco | undefined,
  escolaCoord: { lat: number | null; lng: number | null } | null
): StudentOutlierAudit {
  const fields: OutlierFieldFlag[] = [];

  const principalText = end
    ? [end.logradouro, end.complemento, end.bairro, end.cidade]
        .filter(Boolean)
        .join(' ')
    : '';
  const principalFlag = inspectFieldOutlier(
    'principal',
    'Principal',
    end?.lat ?? null,
    end?.lng ?? null,
    principalText,
    escolaCoord
  );
  if (principalFlag) fields.push(principalFlag);

  const idaFlag = inspectFieldOutlier(
    'ida',
    'Ida',
    aluno.latIda ?? null,
    aluno.lngIda ?? null,
    aluno.enderecoIda,
    escolaCoord
  );
  if (idaFlag) fields.push(idaFlag);

  const voltaFlag = inspectFieldOutlier(
    'volta',
    'Volta',
    aluno.latVolta ?? null,
    aluno.lngVolta ?? null,
    aluno.enderecoVolta,
    escolaCoord
  );
  if (voltaFlag) fields.push(voltaFlag);

  return {
    isOutlier: fields.length > 0,
    fields,
  };
}

interface StudentFormState {
  id: string;
  nome: string;
  segmento: string;
  turma: string;
  turno: TransporteTurno;
  usaTransporte: boolean;
  viagensIds: string[];
  viagensManualOverride: boolean;
  responsavelNome: string;
  responsavelTelefone: string;
  ativo: boolean;
  anoLetivo: string;
  criadoEm: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  cep: string;
  lat: number | null;
  lng: number | null;
  status: TransporteEnderecoStatus;
  precisao: TransporteEnderecoPrecisao | null;
  chaveCache: string | null;
  motivoPendencia: string | null;
  enderecoIda: string;
  latIda: number | null;
  lngIda: number | null;
  enderecoVolta: string;
  latVolta: number | null;
  lngVolta: number | null;
  geocodeOnSave: boolean;
}

export const TransporteAlunosView: React.FC<TransporteAlunosViewProps> = ({
  alunos,
  enderecos,
  viagens,
  config,
  currentUser,
  runConfirmedAction,
  onDataUpdated,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterAnoLetivo, setFilterAnoLetivo] = useState<string>(
    String(anoLetivoAtivo)
  );
  const prevAnoAtivoRef = useRef<number>(anoLetivoAtivo);
  const [filterSegmento, setFilterSegmento] = useState('todos');
  const [filterTurma, setFilterTurma] = useState('todos');
  const [filterTurno, setFilterTurno] = useState('todos');
  const [filterStatus, setFilterStatus] = useState('todos');
  const [filterViagem, setFilterViagem] = useState('todos');
  const [filterAtivo, setFilterAtivo] = useState<'ativos' | 'todos' | 'inativos'>('ativos');
  const [auditOutliersOnly, setAuditOutliersOnly] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  const deferredSearch = useDeferredValue(debouncedSearch);
  const deferredFilterAnoLetivo = useDeferredValue(filterAnoLetivo);
  const deferredFilterSegmento = useDeferredValue(filterSegmento);
  const deferredFilterTurma = useDeferredValue(filterTurma);
  const deferredFilterTurno = useDeferredValue(filterTurno);
  const deferredFilterStatus = useDeferredValue(filterStatus);
  const deferredFilterViagem = useDeferredValue(filterViagem);
  const deferredFilterAtivo = useDeferredValue(filterAtivo);
  const deferredAuditOutliersOnly = useDeferredValue(auditOutliersOnly);

  useEffect(() => {
    if (prevAnoAtivoRef.current !== anoLetivoAtivo) {
      if (filterAnoLetivo === String(prevAnoAtivoRef.current)) {
        setFilterAnoLetivo(String(anoLetivoAtivo));
      }
      prevAnoAtivoRef.current = anoLetivoAtivo;
    }
  }, [anoLetivoAtivo, filterAnoLetivo]);

  const [formState, setFormState] = useState<StudentFormState | null>(null);
  const [isEditingExisting, setIsEditingExisting] = useState(false);
  const [mapTarget, setMapTarget] = useState<{
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
    mode: MapPinTargetMode;
  } | null>(null);
  const [altMapPicker, setAltMapPicker] = useState<'ida' | 'volta' | null>(null);
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [isSubmittingModal, setIsSubmittingModal] = useState(false);

  const enderecoByAlunoId = useMemo(() => {
    const map = new Map<string, TransporteEndereco>();
    enderecos.forEach((e) => map.set(e.alunoId, e));
    return map;
  }, [enderecos]);

  const viagensMap = useMemo(() => {
    const map = new Map<string, TransporteViagem>();
    viagens.forEach((v) => map.set(v.id, v));
    return map;
  }, [viagens]);

  const segmentosDisponiveis = useMemo(() => {
    const set = new Set<string>();
    alunos.forEach((a) => {
      if (a.segmento?.trim()) set.add(a.segmento.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [alunos]);

  const turmasDisponiveis = useMemo(() => {
    const set = new Set<string>();
    alunos.forEach((a) => {
      if (a.turma?.trim()) set.add(a.turma.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [alunos]);

  const anosDisponiveis = useMemo(() => {
    const set = new Set<number>([anoLetivoAtivo]);
    alunos.forEach((a) => {
      set.add(normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE));
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [alunos, anoLetivoAtivo]);

  const escolaCoord = useMemo(() => {
    if (isValidCoordPair(config?.lat, config?.lng)) {
      return { lat: config!.lat!, lng: config!.lng! };
    }
    return null;
  }, [config?.lat, config?.lng]);

  const outlierAuditByAlunoId = useMemo(() => {
    const map = new Map<string, StudentOutlierAudit>();
    alunos.forEach((a) => {
      const end = enderecoByAlunoId.get(a.id);
      const audit = inspectStudentOutlier(a, end, escolaCoord);
      if (audit.isOutlier) {
        map.set(a.id, audit);
      }
    });
    return map;
  }, [alunos, enderecoByAlunoId, escolaCoord]);

  const activeAnoOutlierCount = useMemo(() => {
    let count = 0;
    alunos.forEach((a) => {
      const alunoAno = normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
      if (alunoAno === anoLetivoAtivo && outlierAuditByAlunoId.has(a.id)) {
        count += 1;
      }
    });
    return count;
  }, [alunos, anoLetivoAtivo, outlierAuditByAlunoId]);

  const handleToggleAuditOutliers = () => {
    if (!auditOutliersOnly) {
      setAuditOutliersOnly(true);
      setFilterAnoLetivo(String(anoLetivoAtivo));
      setFilterSegmento('todos');
      setFilterTurma('todos');
      setFilterTurno('todos');
      setFilterStatus('todos');
      setFilterViagem('todos');
      setFilterAtivo('todos');
      setSearch('');
      setPage(1);
    } else {
      setAuditOutliersOnly(false);
      setPage(1);
    }
  };

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return alunos.filter((a) => {
      const alunoAno = normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
      if (deferredAuditOutliersOnly) {
        if (alunoAno !== anoLetivoAtivo) return false;
        if (!outlierAuditByAlunoId.has(a.id)) return false;
      }

      if (
        deferredFilterAnoLetivo !== 'todos' &&
        String(alunoAno) !== deferredFilterAnoLetivo
      ) {
        return false;
      }
      if (deferredFilterAtivo === 'ativos' && !a.ativo) return false;
      if (deferredFilterAtivo === 'inativos' && a.ativo) return false;
      if (
        deferredFilterSegmento !== 'todos' &&
        a.segmento !== deferredFilterSegmento
      ) {
        return false;
      }
      if (deferredFilterTurma !== 'todos' && a.turma !== deferredFilterTurma) {
        return false;
      }
      if (deferredFilterTurno !== 'todos' && a.turno !== deferredFilterTurno) {
        return false;
      }
      if (
        deferredFilterViagem !== 'todos' &&
        !(a.viagensIds || []).includes(deferredFilterViagem)
      ) {
        return false;
      }

      const end = enderecoByAlunoId.get(a.id);
      const status: TransporteEnderecoStatus = end?.status || 'pendente';
      if (deferredFilterStatus !== 'todos' && status !== deferredFilterStatus) {
        return false;
      }

      if (q) {
        const hay = `${a.nome} ${a.turma} ${a.segmento} ${alunoAno} ${a.responsavelNome || ''} ${end?.logradouro || ''} ${end?.bairro || ''} ${end?.cidade || ''} ${a.enderecoIda || ''} ${a.enderecoVolta || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [
    alunos,
    enderecoByAlunoId,
    outlierAuditByAlunoId,
    deferredAuditOutliersOnly,
    anoLetivoAtivo,
    deferredSearch,
    deferredFilterAnoLetivo,
    deferredFilterAtivo,
    deferredFilterSegmento,
    deferredFilterTurma,
    deferredFilterTurno,
    deferredFilterStatus,
    deferredFilterViagem,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openCreateModal = () => {
    const nowIso = new Date().toISOString();
    setIsEditingExisting(false);
    setFormState({
      id: generateTransporteId('taluno'),
      nome: '',
      segmento: 'Fundamental I',
      turma: '',
      turno: 'manhã',
      usaTransporte: true,
      viagensIds: deriveDefaultViagensIds('Fundamental I', 'manhã'),
      viagensManualOverride: false,
      responsavelNome: '',
      responsavelTelefone: '',
      ativo: true,
      anoLetivo: String(anoLetivoAtivo),
      criadoEm: nowIso,
      logradouro: '',
      numero: '',
      complemento: '',
      bairro: '',
      cidade: '',
      cep: '',
      lat: null,
      lng: null,
      status: 'pendente',
      precisao: null,
      chaveCache: null,
      motivoPendencia: null,
      enderecoIda: '',
      latIda: null,
      lngIda: null,
      enderecoVolta: '',
      latVolta: null,
      lngVolta: null,
      geocodeOnSave: true,
    });
  };

  const openEditModal = (aluno: TransporteAluno) => {
    const end = enderecoByAlunoId.get(aluno.id);
    setIsEditingExisting(true);
    setFormState({
      id: aluno.id,
      nome: aluno.nome,
      segmento: aluno.segmento || '',
      turma: aluno.turma,
      turno: aluno.turno,
      usaTransporte: aluno.usaTransporte,
      viagensIds: Array.isArray(aluno.viagensIds) ? [...aluno.viagensIds] : [],
      viagensManualOverride: Boolean(aluno.viagensManualOverride),
      responsavelNome: aluno.responsavelNome || '',
      responsavelTelefone: aluno.responsavelTelefone || '',
      ativo: aluno.ativo,
      anoLetivo: String(normalizeAnoLetivo(aluno.anoLetivo, anoLetivoAtivo)),
      criadoEm: aluno.criadoEm,
      logradouro: end?.logradouro || '',
      numero: end?.numero || '',
      complemento: end?.complemento || '',
      bairro: end?.bairro || '',
      cidade: end?.cidade || '',
      cep: end?.cep || '',
      lat: end?.lat ?? null,
      lng: end?.lng ?? null,
      status: end?.status || 'pendente',
      precisao: end?.precisao ?? null,
      chaveCache: end?.chaveCache ?? null,
      motivoPendencia: end?.motivoPendencia ?? null,
      enderecoIda: aluno.enderecoIda || '',
      latIda: aluno.latIda ?? null,
      lngIda: aluno.lngIda ?? null,
      enderecoVolta: aluno.enderecoVolta || '',
      latVolta: aluno.latVolta ?? null,
      lngVolta: aluno.lngVolta ?? null,
      geocodeOnSave: false,
    });
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState || isSubmittingModal) return;
    if (!formState.nome.trim() || !formState.turma.trim()) {
      await runConfirmedAction(
        async () => {
          throw new Error('Preencha Nome do Aluno e Turma antes de salvar.');
        },
        { errorMessage: 'Preencha Nome do Aluno e Turma antes de salvar.' }
      );
      return;
    }

    setIsSubmittingModal(true);
    try {
      const anteriorAluno = isEditingExisting
        ? alunos.find((a) => a.id === formState.id) || null
        : null;
      const anteriorEndereco = isEditingExisting
        ? enderecoByAlunoId.get(formState.id) || null
        : null;

      const parsedAnoLetivo = Number(formState.anoLetivo.trim());
      if (
        !Number.isInteger(parsedAnoLetivo) ||
        parsedAnoLetivo < MIN_ANO_LETIVO_TRANSPORTE ||
        parsedAnoLetivo > MAX_ANO_LETIVO_TRANSPORTE
      ) {
        await runConfirmedAction(
          async () => {
            throw new Error(
              `Informe um Ano Letivo válido entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE} (ex.: ${anoLetivoAtivo}).`
            );
          },
          {
            errorMessage: `Informe um Ano Letivo válido entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE}.`,
          }
        );
        return;
      }

      const nowIso = new Date().toISOString();
      const baseAddrObj = {
        logradouro: formState.logradouro.trim(),
        numero: formState.numero.trim(),
        complemento: formState.complemento.trim(),
        bairro: formState.bairro.trim(),
        cidade: formState.cidade.trim(),
        cep: normalizeCep(formState.cep),
      };

      const resolvedEnderecoIda = resolveAlternativeAddressField(
        formState.enderecoIda,
        baseAddrObj
      );
      const resolvedEnderecoVolta = resolveAlternativeAddressField(
        formState.enderecoVolta,
        baseAddrObj
      );

      let finalLatIda = resolvedEnderecoIda ? formState.latIda : null;
      let finalLngIda = resolvedEnderecoIda ? formState.lngIda : null;
      let finalLatVolta = resolvedEnderecoVolta ? formState.latVolta : null;
      let finalLngVolta = resolvedEnderecoVolta ? formState.lngVolta : null;

      let finalCidade = baseAddrObj.cidade;
      let finalPrecisao: TransporteEnderecoPrecisao | null = formState.precisao;

      const newCacheKey = normalizeAddressCacheKey(baseAddrObj);

      const addressTextChanged =
        !anteriorEndereco || anteriorEndereco.chaveCache !== newCacheKey;

      let finalLat = addressTextChanged ? null : formState.lat;
      let finalLng = addressTextChanged ? null : formState.lng;
      let finalStatus: TransporteEnderecoStatus = addressTextChanged
        ? 'pendente'
        : formState.status;
      if (addressTextChanged) {
        finalPrecisao = null;
      }
      let finalMotivo: string | null = addressTextChanged
        ? 'Aguardando geocodificação ou posicionamento manual'
        : formState.motivoPendencia;

      const shouldTryGeocodeMain =
        formState.geocodeOnSave &&
        (addressTextChanged || finalStatus === 'pendente');

      const shouldGeocodeIda =
        formState.geocodeOnSave &&
        Boolean(resolvedEnderecoIda) &&
        (finalLatIda === null || finalLngIda === null);
      const shouldGeocodeVolta =
        formState.geocodeOnSave &&
        Boolean(resolvedEnderecoVolta) &&
        (finalLatVolta === null || finalLngVolta === null);

      const ok = await runConfirmedAction(
        async () => {
          let geocodeNotice: string | null = null;
          if (shouldTryGeocodeMain) {
            const minCheck = hasMinimumAddressForGeocoding(baseAddrObj);
            const hasCep8 = baseAddrObj.cep.replace(/\D/g, '').length === 8;
            const hasStreetAndCity =
              baseAddrObj.logradouro.length >= 3 && baseAddrObj.cidade.length >= 2;
            if (!minCheck.ok && !hasCep8 && !hasStreetAndCity) {
              finalLat = null;
              finalLng = null;
              finalStatus = 'pendente';
              finalPrecisao = null;
              finalMotivo = minCheck.reason || 'Endereço incompleto';
              geocodeNotice = `Salvo como pendente (${finalMotivo}).`;
            } else {
              const res = await geocodeAddressBatchViaServer({
                currentUser,
                enderecos: [
                  {
                    alunoId: formState.id,
                    logradouro: baseAddrObj.logradouro,
                    numero: baseAddrObj.numero,
                    complemento: baseAddrObj.complemento,
                    bairro: baseAddrObj.bairro,
                    cidade: baseAddrObj.cidade,
                    cep: baseAddrObj.cep,
                    statusAtual: anteriorEndereco?.status,
                    latAtual: anteriorEndereco?.lat ?? null,
                    lngAtual: anteriorEndereco?.lng ?? null,
                    chaveCacheAtual: anteriorEndereco?.chaveCache ?? null,
                  },
                ],
              });
              const item = res.results[0];
              if (item) {
                finalLat = item.lat;
                finalLng = item.lng;
                finalStatus = item.status;
                finalPrecisao =
                  item.precisao || (item.status === 'localizado' ? 'exata' : null);
                if (item.status === 'localizado' && item.cidadeCorrigida) {
                  finalCidade = item.cidadeCorrigida;
                }
                finalMotivo = item.status === 'localizado' ? null : item.motivo || null;
                if (item.serviceUnavailable || item.status === 'pendente') {
                  geocodeNotice = item.motivo || 'Mantido como pendente.';
                }
              }
            }
          }

          if (shouldGeocodeIda || shouldGeocodeVolta) {
            const altPayloads = [];
            if (shouldGeocodeIda && resolvedEnderecoIda) {
              const parsedIda = parseFreeformAddressForGeocode(
                resolvedEnderecoIda,
                finalCidade || 'Campinas'
              );
              altPayloads.push({
                alunoId: `${formState.id}::ida`,
                logradouro: parsedIda.logradouro,
                numero: parsedIda.numero,
                bairro: parsedIda.bairro,
                cidade: parsedIda.cidade,
                cep: parsedIda.cep,
              });
            }
            if (shouldGeocodeVolta && resolvedEnderecoVolta) {
              const parsedVolta = parseFreeformAddressForGeocode(
                resolvedEnderecoVolta,
                finalCidade || 'Campinas'
              );
              altPayloads.push({
                alunoId: `${formState.id}::volta`,
                logradouro: parsedVolta.logradouro,
                numero: parsedVolta.numero,
                bairro: parsedVolta.bairro,
                cidade: parsedVolta.cidade,
                cep: parsedVolta.cep,
              });
            }
            if (altPayloads.length > 0) {
              const altRes = await geocodeAddressBatchViaServer({
                currentUser,
                enderecos: altPayloads,
              });
              const idaRes = altRes.results.find(
                (r) => r.alunoId === `${formState.id}::ida`
              );
              if (idaRes && idaRes.status === 'localizado' && idaRes.lat !== null && idaRes.lng !== null) {
                finalLatIda = idaRes.lat;
                finalLngIda = idaRes.lng;
              }
              const voltaRes = altRes.results.find(
                (r) => r.alunoId === `${formState.id}::volta`
              );
              if (voltaRes && voltaRes.status === 'localizado' && voltaRes.lat !== null && voltaRes.lng !== null) {
                finalLatVolta = voltaRes.lat;
                finalLngVolta = voltaRes.lng;
              }
            }
          }

          const alunoPayload: TransporteAluno = {
            id: formState.id,
            nome: formState.nome.trim(),
            segmento: formState.segmento.trim(),
            turma: formState.turma.trim(),
            turno: formState.turno,
            usaTransporte: formState.usaTransporte,
            viagensIds: formState.viagensIds,
            viagensManualOverride: formState.viagensManualOverride,
            ...(formState.responsavelNome.trim()
              ? { responsavelNome: formState.responsavelNome.trim() }
              : {}),
            ...(formState.responsavelTelefone.trim()
              ? { responsavelTelefone: formState.responsavelTelefone.trim() }
              : {}),
            enderecoIda: resolvedEnderecoIda,
            latIda: finalLatIda,
            lngIda: finalLngIda,
            enderecoVolta: resolvedEnderecoVolta,
            latVolta: finalLatVolta,
            lngVolta: finalLngVolta,
            ativo: formState.ativo,
            anoLetivo: parsedAnoLetivo,
            criadoEm: formState.criadoEm || nowIso,
            atualizadoEm: nowIso,
          };

          const finalCacheKey = normalizeAddressCacheKey({
            ...baseAddrObj,
            cidade: finalCidade,
          });

          const enderecoPayload: TransporteEndereco = {
            alunoId: alunoPayload.id,
            logradouro: baseAddrObj.logradouro,
            numero: baseAddrObj.numero,
            complemento: baseAddrObj.complemento,
            bairro: baseAddrObj.bairro,
            cidade: finalCidade,
            cep: baseAddrObj.cep,
            lat: finalLat,
            lng: finalLng,
            status: finalStatus,
            precisao: finalPrecisao,
            chaveCache: finalCacheKey,
            motivoPendencia: finalMotivo,
            atualizadoEm: nowIso,
          };

          await saveTransporteAlunoComEndereco({
            aluno: alunoPayload,
            endereco: enderecoPayload,
            anteriorAluno,
            anteriorEndereco,
            actor: getActorLabel(currentUser),
          });
          await onDataUpdated();

          if (geocodeNotice) {
            throw new Error(
              `Aluno gravado no Firestore, porém o endereço ficou pendente: ${geocodeNotice}`
            );
          }
        },
        {
          pendingMessage:
            shouldTryGeocodeMain || shouldGeocodeIda || shouldGeocodeVolta
              ? 'Geocodificando endereço (Google Maps / fallback Nominatim) e gravando no Firestore...'
              : 'Gravando aluno do transporte no Firestore...',
          successMessage: `Aluno ${formState.nome.trim()} salvo com confirmação no Firestore.`,
        }
      );

      if (ok) {
        setFormState(null);
      }
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const handleToggleAtivo = async (aluno: TransporteAluno) => {
    const nextAtivo = !aluno.ativo;
    await runConfirmedAction(
      async () => {
        await toggleTransporteAlunoAtivo({
          aluno,
          ativo: nextAtivo,
          actor: getActorLabel(currentUser),
        });
        await onDataUpdated();
      },
      {
        pendingMessage: nextAtivo ? 'Ativando aluno...' : 'Desativando aluno...',
        successMessage: `${aluno.nome} ${nextAtivo ? 'ativado' : 'desativado'} no transporte.`,
      }
    );
  };

  const handleDelete = async (aluno: TransporteAluno) => {
    if (
      !window.confirm(
        `Confirma excluir permanentemente "${aluno.nome}" do cadastro de Transporte Escolar? Essa ação não altera os alunos do Integral e será registrada na auditoria.`
      )
    ) {
      return;
    }

    const end = enderecoByAlunoId.get(aluno.id) || null;
    await runConfirmedAction(
      async () => {
        await deleteTransporteAluno({
          aluno,
          endereco: end,
          actor: getActorLabel(currentUser),
        });
        await onDataUpdated();
      },
      {
        pendingMessage: 'Removendo aluno do Transporte Escolar...',
        successMessage: `${aluno.nome} removido e registrado na auditoria.`,
      }
    );
  };

  const mapSiblingSuggestions = useMemo(() => {
    if (!mapTarget) return [];
    return findSiblingPositionSuggestions({
      targetAluno: mapTarget.aluno,
      targetEndereco: mapTarget.endereco,
      mode: mapTarget.mode,
      allAlunos: alunos,
      enderecoByAlunoId,
      escolaCoord,
    });
  }, [mapTarget, alunos, enderecoByAlunoId, escolaCoord]);

  const mapBatchSiblings = useMemo(() => {
    if (!mapTarget) return [];
    return findSameAddressBatchCandidates({
      targetAluno: mapTarget.aluno,
      targetEndereco: mapTarget.endereco,
      mode: mapTarget.mode,
      allAlunos: alunos,
      enderecoByAlunoId,
    });
  }, [mapTarget, alunos, enderecoByAlunoId]);

  const handleConfirmManualPin = async (
    lat: number,
    lng: number,
    applyToSiblingIds?: string[]
  ): Promise<boolean> => {
    if (!mapTarget) return false;
    setIsSavingPin(true);
    try {
      const targetMode = mapTarget.mode;
      const modeLabel =
        targetMode === 'ida'
          ? 'Ida'
          : targetMode === 'volta'
          ? 'Volta'
          : 'Principal';

      const selectedSiblingSet = new Set(applyToSiblingIds || []);
      const selectedSiblings = mapBatchSiblings.filter((s) =>
        selectedSiblingSet.has(s.aluno.id)
      );
      const totalUpdated = 1 + selectedSiblings.length;

      const ok = await runConfirmedAction(
        async () => {
          const actor = getActorLabel(currentUser);
          if (selectedSiblings.length > 0) {
            const targets: ManualPinBatchTarget[] = [
              {
                aluno: mapTarget.aluno,
                endereco: mapTarget.endereco,
                field: targetMode,
              },
              ...selectedSiblings.map((s) => ({
                aluno: s.aluno,
                endereco: s.endereco,
                field: s.targetField,
              })),
            ];
            await applyManualPinBatchToAlunos({
              targets,
              lat,
              lng,
              actor,
              primaryAlunoId: mapTarget.aluno.id,
            });
          } else if (targetMode === 'principal') {
            await adjustTransporteEnderecoManual({
              alunoId: mapTarget.aluno.id,
              enderecoAnterior: mapTarget.endereco,
              lat,
              lng,
              actor,
            });
          } else {
            const nowIso = new Date().toISOString();
            const fallbackEndText =
              formatMainAddressText(mapTarget.endereco) ||
              `Endereço de ${modeLabel} (ajustado no mapa)`;
            const updatedAluno: TransporteAluno = {
              ...mapTarget.aluno,
              ...(targetMode === 'ida'
                ? {
                    enderecoIda:
                      mapTarget.aluno.enderecoIda?.trim() || fallbackEndText,
                    latIda: lat,
                    lngIda: lng,
                  }
                : {
                    enderecoVolta:
                      mapTarget.aluno.enderecoVolta?.trim() || fallbackEndText,
                    latVolta: lat,
                    lngVolta: lng,
                  }),
              atualizadoEm: nowIso,
            };
            await saveTransporteAlunoComEndereco({
              aluno: updatedAluno,
              endereco: mapTarget.endereco,
              anteriorAluno: mapTarget.aluno,
              anteriorEndereco: mapTarget.endereco,
              actor,
              acao: targetMode === 'ida' ? 'AJUSTAR_PINO_IDA' : 'AJUSTAR_PINO_VOLTA',
            });
          }
          await onDataUpdated();
        },
        {
          pendingMessage:
            selectedSiblings.length > 0
              ? `Gravando posição manual em lote para ${totalUpdated} aluno(s) no mesmo endereço...`
              : `Gravando ajuste manual do marcador (${modeLabel})...`,
          successMessage:
            selectedSiblings.length > 0
              ? `Posição salva em lote para ${mapTarget.aluno.nome} e mais ${selectedSiblings.length} irmão(s)/morador(es) no mesmo endereço.`
              : targetMode === 'principal'
              ? `Coordenadas principais de ${mapTarget.aluno.nome} salvas como ajustado_manual.`
              : `Coordenadas de ${modeLabel} de ${mapTarget.aluno.nome} atualizadas no mapa.`,
        }
      );
      if (ok) {
        setMapTarget(null);
      }
      return ok;
    } finally {
      setIsSavingPin(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de filtros e ação principal */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nome, turma, endereço ou responsável..."
              className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleAuditOutliers}
              aria-pressed={auditOutliersOnly}
              className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer border transition-colors ${
                auditOutliersOnly
                  ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 shadow-sm'
                  : activeAnoOutlierCount > 0
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-300'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>Auditar Fora da RMC (Outliers)</span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tabular-nums ${
                  auditOutliersOnly
                    ? 'bg-rose-800/70 text-white'
                    : activeAnoOutlierCount > 0
                    ? 'bg-rose-200 text-rose-900'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {activeAnoOutlierCount}
              </span>
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Novo Aluno no Transporte</span>
            </button>
          </div>
        </div>

        {auditOutliersOnly && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900">
            <div className="flex items-start sm:items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                <strong>Modo Auditoria RMC ({anoLetivoAtivo}):</strong> exibindo apenas
                alunos com coordenadas fora do raio de 45 km / perímetro da RMC (Principal, Ida ou
                Volta) ou texto contendo <strong>&quot;MG&quot;</strong> /{' '}
                <strong>&quot;Três Corações&quot;</strong>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setAuditOutliersOnly(false);
                setPage(1);
              }}
              className="px-2.5 py-1 rounded border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 font-semibold text-[11px] whitespace-nowrap self-start sm:self-auto cursor-pointer"
            >
              Limpar auditoria
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 text-xs">
          <select
            aria-label="Filtrar por Ano Letivo"
            value={filterAnoLetivo}
            onChange={(e) => {
              setFilterAnoLetivo(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800 font-semibold font-mono"
          >
            {anosDisponiveis.map((ano) => (
              <option key={ano} value={String(ano)}>
                Ano: {ano}
                {ano === anoLetivoAtivo ? ' (Ativo)' : ''}
              </option>
            ))}
            <option value="todos">Ano: Todos</option>
          </select>

          <select
            value={filterSegmento}
            onChange={(e) => {
              setFilterSegmento(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="todos">Segmento: Todos</option>
            {segmentosDisponiveis.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={filterTurma}
            onChange={(e) => {
              setFilterTurma(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="todos">Turma: Todas</option>
            {turmasDisponiveis.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={filterTurno}
            onChange={(e) => {
              setFilterTurno(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="todos">Turno: Todos</option>
            <option value="manhã">Manhã</option>
            <option value="tarde">Tarde</option>
            <option value="integral">Integral</option>
          </select>

          <select
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="todos">Endereço: Todos</option>
            <option value="localizado">Localizado</option>
            <option value="ajustado_manual">Ajustado manual</option>
            <option value="pendente">Pendente</option>
          </select>

          <select
            value={filterViagem}
            onChange={(e) => {
              setFilterViagem(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="todos">Viagem: Todas</option>
            {viagens.map((v) => (
              <option key={v.id} value={v.id}>
                {v.nome}
              </option>
            ))}
          </select>

          <select
            value={filterAtivo}
            onChange={(e) => {
              setFilterAtivo(e.target.value as 'ativos' | 'todos' | 'inativos');
              setPage(1);
            }}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="ativos">Situação: Ativos</option>
            <option value="todos">Situação: Todos</option>
            <option value="inativos">Situação: Inativos</option>
          </select>
        </div>
      </div>

      {/* Tabela responsiva de alunos */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums font-medium">
            Exibindo {paginatedRows.length} de {filtered.length} alunos
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5 tabular-nums">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                aria-label="Página anterior"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span>
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                aria-label="Próxima página"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {paginatedRows.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-sm font-bold text-slate-800">
              Nenhum aluno encontrado no Transporte Escolar
            </p>
            <p className="text-xs text-slate-500">
              Cadastre manualmente acima ou importe uma planilha CSV/XLSX na aba Importar.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Aluno / Turma</th>
                  <th className="py-2.5 px-4">Turno</th>
                  <th className="py-2.5 px-4">Viagens</th>
                  <th className="py-2.5 px-4">Endereço</th>
                  <th className="py-2.5 px-4">Status Geo</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {paginatedRows.map((aluno) => {
                  const end = enderecoByAlunoId.get(aluno.id);
                  const status: TransporteEnderecoStatus = end?.status || 'pendente';
                  const outlierAudit = outlierAuditByAlunoId.get(aluno.id);
                  const defaultEndObj: TransporteEndereco = end || {
                    alunoId: aluno.id,
                    logradouro: '',
                    numero: '',
                    cidade: '',
                    lat: null,
                    lng: null,
                    status: 'pendente',
                    atualizadoEm: aluno.atualizadoEm,
                  };
                  const firstFlaggedMode: MapPinTargetMode =
                    outlierAudit?.fields[0]?.mode || 'principal';

                  return (
                    <tr
                      key={aluno.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        outlierAudit
                          ? 'bg-rose-50/40'
                          : !aluno.ativo
                          ? 'opacity-60 bg-slate-50/50'
                          : ''
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">
                          {aluno.nome}
                          {!aluno.ativo && (
                            <span className="ml-2 text-[10px] font-bold text-slate-500 uppercase">
                              (Inativo)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          <span className="font-mono font-semibold text-slate-700">
                            {normalizeAnoLetivo(aluno.anoLetivo, anoLetivoAtivo)}
                          </span>{' '}
                          • {aluno.segmento} • {aluno.turma}
                          {aluno.responsavelNome
                            ? ` • Resp.: ${aluno.responsavelNome}`
                            : ''}
                        </div>
                      </td>

                      <td className="py-2.5 px-4 capitalize text-slate-700">
                        {aluno.turno}
                        {!aluno.usaTransporte && (
                          <div className="text-[10px] text-amber-700 font-semibold">
                            Não usa transporte
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-4">
                        <div className="text-[11px] text-slate-700 space-y-0.5">
                          {(aluno.viagensIds || []).length === 0 ? (
                            <span className="text-slate-400">Nenhuma</span>
                          ) : (
                            aluno.viagensIds.map((vid) => (
                              <div key={vid}>
                                {viagensMap.get(vid)?.nome || vid}
                              </div>
                            ))
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-4 max-w-xs">
                        {end && end.logradouro ? (
                          <div className="text-slate-700 truncate">
                            {end.logradouro}
                            {end.numero ? `, ${end.numero}` : ''} • {end.cidade}
                          </div>
                        ) : (
                          <span className="text-slate-400">Sem endereço</span>
                        )}
                        {(aluno.enderecoIda || aluno.enderecoVolta) && (
                          <div className="text-[10px] text-indigo-700 truncate mt-0.5 font-medium">
                            {aluno.enderecoIda ? `Ida: ${aluno.enderecoIda}` : ''}
                            {aluno.enderecoIda && aluno.enderecoVolta ? ' | ' : ''}
                            {aluno.enderecoVolta ? `Volta: ${aluno.enderecoVolta}` : ''}
                          </div>
                        )}
                        {outlierAudit && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {outlierAudit.fields.map((f) => (
                              <span
                                key={f.mode}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-900 text-[10px] font-bold"
                              >
                                <AlertTriangle className="w-2.5 h-2.5 text-rose-700 shrink-0" />
                                <span>
                                  {f.label}: {f.reason}
                                </span>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-4">
                        <div className="space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              status === 'localizado'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : status === 'ajustado_manual'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {status === 'localizado'
                              ? end?.precisao === 'condominio'
                                ? 'Localizado (Condomínio)'
                                : end?.precisao === 'aproximada_cep'
                                ? 'Localizado (Aprox. CEP)'
                                : end?.precisao === 'aproximada_rua'
                                ? 'Localizado (Aprox. Rua)'
                                : 'Localizado'
                              : status === 'ajustado_manual'
                              ? 'Ajustado manual'
                              : 'Pendente'}
                          </span>
                          {outlierAudit && (
                            <div className="text-[10px] font-bold text-rose-700">
                              Fora da RMC ({outlierAudit.fields.map((f) => f.label).join(', ')})
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {outlierAudit ? (
                            outlierAudit.fields.map((f) => (
                              <button
                                key={f.mode}
                                type="button"
                                onClick={() =>
                                  setMapTarget({
                                    aluno,
                                    endereco: defaultEndObj,
                                    mode: f.mode,
                                  })
                                }
                                title={`Ajustar pino (${f.label}) no mapa`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100 text-[11px] font-bold cursor-pointer"
                              >
                                <MapPin className="w-3 h-3" />
                                <span>Ajustar {f.label}</span>
                              </button>
                            ))
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setMapTarget({
                                  aluno,
                                  endereco: defaultEndObj,
                                  mode: firstFlaggedMode,
                                })
                              }
                              title="Ajustar ponto no mapa"
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(aluno)}
                            title="Editar aluno"
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleAtivo(aluno)}
                            title={aluno.ativo ? 'Desativar' : 'Ativar'}
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(aluno)}
                            title="Excluir aluno"
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de Cadastro / Edição */}
      {formState && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-3 sm:p-4">
          <form
            onSubmit={handleSaveModal}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-bold">
                {isEditingExisting
                  ? `Editar Aluno — ${formState.nome}`
                  : 'Novo Aluno no Transporte Escolar'}
              </h3>
              <button
                type="button"
                onClick={() => setFormState(null)}
                className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do Aluno *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.nome}
                    onChange={(e) =>
                      setFormState({ ...formState, nome: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ano Letivo *
                  </label>
                  <input
                    type="number"
                    required
                    min={MIN_ANO_LETIVO_TRANSPORTE}
                    max={MAX_ANO_LETIVO_TRANSPORTE}
                    value={formState.anoLetivo}
                    onChange={(e) =>
                      setFormState({ ...formState, anoLetivo: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
                  />
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Padrão ativo: {anoLetivoAtivo}
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Segmento
                  </label>
                  <select
                    value={formState.segmento}
                    onChange={(e) => {
                      const nextSeg = e.target.value;
                      setFormState((prev) =>
                        prev
                          ? {
                              ...prev,
                              segmento: nextSeg,
                              viagensIds: isEditingExisting
                                ? prev.viagensIds
                                : deriveDefaultViagensIds(nextSeg, prev.turno, prev.turma),
                            }
                          : null
                      );
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Infantil">Infantil</option>
                    <option value="Fundamental I">Fundamental I</option>
                    <option value="Fundamental II">Fundamental II</option>
                    <option value="EM">Ensino Médio (EM)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Turma *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex.: 5º Ano Azul"
                    value={formState.turma}
                    onChange={(e) =>
                      setFormState({ ...formState, turma: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Turno *
                  </label>
                  <select
                    value={formState.turno}
                    onChange={(e) => {
                      const nextTurno = e.target.value as TransporteTurno;
                      setFormState((prev) =>
                        prev
                          ? {
                              ...prev,
                              turno: nextTurno,
                              viagensIds: isEditingExisting
                                ? prev.viagensIds
                                : deriveDefaultViagensIds(
                                    prev.segmento,
                                    nextTurno,
                                    prev.turma
                                  ),
                            }
                          : null
                      );
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="manhã">Manhã</option>
                    <option value="tarde">Tarde</option>
                    <option value="integral">Integral</option>
                  </select>
                </div>

                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.usaTransporte}
                      onChange={(e) =>
                        setFormState({
                          ...formState,
                          usaTransporte: e.target.checked,
                        })
                      }
                      className="rounded border-slate-300"
                    />
                    <span>Usa Transporte Escolar</span>
                  </label>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do Responsável (opcional)
                  </label>
                  <input
                    type="text"
                    value={formState.responsavelNome}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        responsavelNome: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone Responsável (opcional)
                  </label>
                  <input
                    type="text"
                    value={formState.responsavelTelefone}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        responsavelTelefone: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Viagens Vinculadas */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-800">
                      Viagens do Aluno (editável individualmente)
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        formState.viagensManualOverride
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {formState.viagensManualOverride
                        ? 'Override manual ativo'
                        : 'Regra automática do perfil'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((prev) =>
                        prev
                          ? {
                              ...prev,
                              viagensIds: deriveDefaultViagensIds(
                                prev.segmento,
                                prev.turno,
                                prev.turma
                              ),
                              viagensManualOverride: false,
                            }
                          : null
                      )
                    }
                    className="text-indigo-600 hover:underline font-semibold cursor-pointer"
                  >
                    Aplicar padrão ({formState.segmento} / {formState.turno})
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {viagens.map((v) => {
                    const checked = formState.viagensIds.includes(v.id);
                    return (
                      <label
                        key={v.id}
                        className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer ${
                          checked
                            ? 'bg-indigo-50/70 border-indigo-300 text-slate-900'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextIds = e.target.checked
                              ? [...formState.viagensIds, v.id]
                              : formState.viagensIds.filter((id) => id !== v.id);
                            setFormState({
                              ...formState,
                              viagensIds: nextIds,
                              viagensManualOverride: true,
                            });
                          }}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <div>
                          <div className="font-semibold">{v.nome}</div>
                          <div className="text-[11px] text-slate-500">
                            {v.regraAlunosAtendidos?.descricao}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Endereço */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    Endereço de Embarque / Desembarque
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-slate-700 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.geocodeOnSave}
                      onChange={(e) =>
                        setFormState({
                          ...formState,
                          geocodeOnSave: e.target.checked,
                        })
                      }
                    />
                    <span>Geocodificar automaticamente ao salvar</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">
                      Logradouro
                    </label>
                    <input
                      type="text"
                      value={formState.logradouro}
                      onChange={(e) =>
                        setFormState({ ...formState, logradouro: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Número
                    </label>
                    <input
                      type="text"
                      value={formState.numero}
                      onChange={(e) =>
                        setFormState({ ...formState, numero: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Complemento
                    </label>
                    <input
                      type="text"
                      value={formState.complemento}
                      onChange={(e) =>
                        setFormState({ ...formState, complemento: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Bairro
                    </label>
                    <input
                      type="text"
                      value={formState.bairro}
                      onChange={(e) =>
                        setFormState({ ...formState, bairro: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Cidade
                    </label>
                    <input
                      type="text"
                      value={formState.cidade}
                      onChange={(e) =>
                        setFormState({ ...formState, cidade: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      CEP
                    </label>
                    <input
                      type="text"
                      value={formState.cep}
                      onChange={(e) =>
                        setFormState({ ...formState, cep: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                {/* Endereços Alternativos de Ida e Volta (Opcional) */}
                <div className="border-t border-slate-200 pt-4 space-y-3">
                  <div>
                    <span className="font-bold text-slate-800 block">
                      Endereços Alternativos de Ida e Volta (Opcional)
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Deixe em branco para usar o endereço residencial principal acima. Útil quando o aluno embarca ou desembarca na casa de avós, trabalho dos pais ou outro ponto.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block font-semibold text-slate-700">
                        Endereço de Ida (Embarque específico)
                      </label>
                      <input
                        type="text"
                        placeholder="Opcional — ex.: Rua Conceição, 220, Campinas"
                        value={formState.enderecoIda}
                        onChange={(e) =>
                          setFormState({
                            ...formState,
                            enderecoIda: e.target.value,
                            latIda: null,
                            lngIda: null,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono text-slate-500">
                          {formState.latIda !== null && formState.lngIda !== null
                            ? `${formState.latIda.toFixed(5)}, ${formState.lngIda.toFixed(5)}`
                            : formState.enderecoIda.trim()
                            ? 'Sem pino (será geocodificado ou marque no mapa)'
                            : 'Usa endereço principal'}
                        </span>
                        {formState.enderecoIda.trim() && (
                          <button
                            type="button"
                            onClick={() => setAltMapPicker('ida')}
                            className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-semibold cursor-pointer shrink-0"
                          >
                            <MapPin className="w-3 h-3" />
                            <span>Mapa Ida</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block font-semibold text-slate-700">
                        Endereço de Volta (Desembarque específico)
                      </label>
                      <input
                        type="text"
                        placeholder="Opcional — ex.: Av. Francisco Glicério, 900, Campinas"
                        value={formState.enderecoVolta}
                        onChange={(e) =>
                          setFormState({
                            ...formState,
                            enderecoVolta: e.target.value,
                            latVolta: null,
                            lngVolta: null,
                          })
                        }
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono text-slate-500">
                          {formState.latVolta !== null && formState.lngVolta !== null
                            ? `${formState.latVolta.toFixed(5)}, ${formState.lngVolta.toFixed(5)}`
                            : formState.enderecoVolta.trim()
                            ? 'Sem pino (será geocodificado ou marque no mapa)'
                            : 'Usa endereço principal'}
                        </span>
                        {formState.enderecoVolta.trim() && (
                          <button
                            type="button"
                            onClick={() => setAltMapPicker('volta')}
                            className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-semibold cursor-pointer shrink-0"
                          >
                            <MapPin className="w-3 h-3" />
                            <span>Mapa Volta</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormState(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmittingModal}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {isSubmittingModal ? 'Salvando...' : 'Salvar no Firestore'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mapa Interativo para ajuste manual de ponto (Principal / Ida / Volta) */}
      {(() => {
        if (!mapTarget) {
          return (
            <TransporteLeafletMapModal
              isOpen={false}
              title="Mapa"
              initialLat={null}
              initialLng={null}
              schoolLat={config?.lat ?? null}
              schoolLng={config?.lng ?? null}
              onConfirm={handleConfirmManualPin}
              onClose={() => setMapTarget(null)}
            />
          );
        }

        const modeLabel =
          mapTarget.mode === 'ida'
            ? 'Ida'
            : mapTarget.mode === 'volta'
            ? 'Volta'
            : 'Principal';
        const rawLat =
          mapTarget.mode === 'ida'
            ? mapTarget.aluno.latIda ?? null
            : mapTarget.mode === 'volta'
            ? mapTarget.aluno.latVolta ?? null
            : mapTarget.endereco.lat ?? null;
        const rawLng =
          mapTarget.mode === 'ida'
            ? mapTarget.aluno.lngIda ?? null
            : mapTarget.mode === 'volta'
            ? mapTarget.aluno.lngVolta ?? null
            : mapTarget.endereco.lng ?? null;

        const isInsideRmc =
          isValidCoordPair(rawLat, rawLng) &&
          validateCoordinateInRmcPerimeter(
            { lat: rawLat, lng: rawLng },
            escolaCoord
          ).valid;

        const searchQuery =
          mapTarget.mode === 'ida'
            ? mapTarget.aluno.enderecoIda || formatMainAddressText(mapTarget.endereco)
            : mapTarget.mode === 'volta'
            ? mapTarget.aluno.enderecoVolta || formatMainAddressText(mapTarget.endereco)
            : formatMainAddressText(mapTarget.endereco);

        const subtitleBase =
          mapTarget.mode === 'ida'
            ? mapTarget.aluno.enderecoIda || '(Endereço de Ida)'
            : mapTarget.mode === 'volta'
            ? mapTarget.aluno.enderecoVolta || '(Endereço de Volta)'
            : `${mapTarget.endereco.logradouro || '(Sem rua)'}${
                mapTarget.endereco.numero ? `, ${mapTarget.endereco.numero}` : ''
              }`;

        return (
          <React.Suspense fallback={null}>
            <TransporteLeafletMapModal
              isOpen
              title={`Posição no Mapa (${modeLabel}) — ${mapTarget.aluno.nome}`}
              subtitle={
                !isInsideRmc && isValidCoordPair(rawLat, rawLng)
                  ? `${subtitleBase} • Coordenada anterior fora da RMC — centralizado na escola`
                  : subtitleBase
              }
              defaultSearchQuery={searchQuery}
              currentUser={currentUser}
              initialLat={isInsideRmc ? rawLat : null}
              initialLng={isInsideRmc ? rawLng : null}
              schoolLat={config?.lat ?? null}
              schoolLng={config?.lng ?? null}
              isSaving={isSavingPin}
              siblingSuggestions={mapSiblingSuggestions}
              batchSiblings={mapBatchSiblings}
              onConfirm={handleConfirmManualPin}
              onClose={() => setMapTarget(null)}
            />
          </React.Suspense>
        );
      })()}

      {/* Mapa Interativo para ponto alternativo Ida/Volta dentro do formulário */}
      {Boolean(altMapPicker && formState) && (
        <React.Suspense fallback={null}>
          <TransporteLeafletMapModal
            isOpen
            title={
              altMapPicker === 'ida'
                ? `Ponto de Ida Específico — ${formState?.nome || 'Aluno'}`
                : `Ponto de Volta Específico — ${formState?.nome || 'Aluno'}`
            }
            subtitle={
              altMapPicker === 'ida'
                ? formState?.enderecoIda || ''
                : formState?.enderecoVolta || ''
            }
            defaultSearchQuery={
              altMapPicker === 'ida'
                ? formState?.enderecoIda || ''
                : formState?.enderecoVolta || ''
            }
            currentUser={currentUser}
            initialLat={
              altMapPicker === 'ida'
                ? formState?.latIda ?? null
                : formState?.latVolta ?? null
            }
            initialLng={
              altMapPicker === 'ida'
                ? formState?.lngIda ?? null
                : formState?.lngVolta ?? null
            }
            schoolLat={config?.lat ?? null}
            schoolLng={config?.lng ?? null}
            onConfirm={(lat, lng) => {
              setFormState((prev) => {
                if (!prev) return null;
                if (altMapPicker === 'ida') {
                  return { ...prev, latIda: lat, lngIda: lng };
                }
                return { ...prev, latVolta: lat, lngVolta: lng };
              });
              setAltMapPicker(null);
            }}
            onClose={() => setAltMapPicker(null)}
          />
        </React.Suspense>
      )}
    </div>
  );
};
