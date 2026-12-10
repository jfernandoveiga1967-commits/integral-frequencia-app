import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  MapPin,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import {
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteEnderecoPrecisao,
  TransporteEnderecoStatus,
} from '../types';
import {
  MAX_SCHOOL_RADIUS_KM,
  isValidCoordPair,
  validateCoordinateInRmcPerimeter,
} from '../server/routeOptimizer';
import { geocodeAddressBatchViaServer } from '../services/transporteApiService';
import {
  adjustTransporteEnderecoManual,
  applyManualPinBatchToAlunos,
  getActorLabel,
  ManualPinBatchTarget,
  saveTransporteAlunoComEndereco,
  updateTransporteAlunosAndEnderecosBatch,
  updateTransporteEnderecosBatch,
} from '../services/transporteFirestoreService';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  extractCepDigits,
  formatMainAddressText,
  hasMinimumAddressForGeocoding,
  normalizeAnoLetivo,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import {
  findSameAddressBatchCandidates,
  findSiblingPositionSuggestions,
} from '../utils/siblingAddressUtils';
const TransporteLeafletMapModal = React.lazy(() =>
  import('./TransporteLeafletMapModal').then((m) => ({
    default: m.TransporteLeafletMapModal,
  }))
);

interface TransportePendenciasViewProps {
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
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

export const TransportePendenciasView: React.FC<TransportePendenciasViewProps> = ({
  alunos,
  enderecos,
  config,
  currentUser,
  runConfirmedAction,
  onDataUpdated,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);
  const [statusFilter, setStatusFilter] = useState<'pendente' | 'todos' | 'fora_rmc'>(
    'pendente'
  );
  const [filterAnoLetivo, setFilterAnoLetivo] = useState<string>(
    String(anoLetivoAtivo)
  );
  const prevAnoAtivoRef = useRef<number>(anoLetivoAtivo);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(30);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  const deferredSearch = useDeferredValue(debouncedSearch);
  const deferredStatusFilter = useDeferredValue(statusFilter);
  const deferredFilterAnoLetivo = useDeferredValue(filterAnoLetivo);

  useEffect(() => {
    setVisibleCount(30);
  }, [deferredSearch, deferredStatusFilter, deferredFilterAnoLetivo]);
  const [editingEndereco, setEditingEndereco] = useState<{
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
  } | null>(null);
  const [mapTarget, setMapTarget] = useState<{
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
    mode: 'principal' | 'ida' | 'volta';
  } | null>(null);
  const [rmcAuditMessage, setRmcAuditMessage] = useState<{
    type: 'ok' | 'alert';
    text: string;
  } | null>(null);
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [isSavingAddress, setIsSavingAddress] = useState(false);
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    processed: number;
    total: number;
    localized: number;
    stillPending: number;
  } | null>(null);

  useEffect(() => {
    if (prevAnoAtivoRef.current !== anoLetivoAtivo) {
      if (filterAnoLetivo === String(prevAnoAtivoRef.current)) {
        setFilterAnoLetivo(String(anoLetivoAtivo));
      }
      prevAnoAtivoRef.current = anoLetivoAtivo;
    }
  }, [anoLetivoAtivo, filterAnoLetivo]);

  const enderecoByAlunoId = useMemo(() => {
    const map = new Map<string, TransporteEndereco>();
    enderecos.forEach((e) => map.set(e.alunoId, e));
    return map;
  }, [enderecos]);

  const escolaCoord = useMemo(
    () =>
      config && isValidCoordPair(config.lat, config.lng)
        ? { lat: config.lat, lng: config.lng }
        : null,
    [config]
  );

  interface OutlierAuditInfo {
    maxDistanceKm: number;
    outPrincipal: boolean;
    outIda: boolean;
    outVolta: boolean;
    labels: string[];
  }

  const outOfRmcByAlunoId = useMemo(() => {
    const map = new Map<string, OutlierAuditInfo>();
    alunos.forEach((aluno) => {
      if (!aluno.ativo || !aluno.usaTransporte) return;
      if (deferredFilterAnoLetivo !== 'todos') {
        const ano = normalizeAnoLetivo(aluno.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
        if (String(ano) !== deferredFilterAnoLetivo) return;
      }

      const end = enderecoByAlunoId.get(aluno.id);
      const labels: string[] = [];
      let maxDistanceKm = 0;
      let outPrincipal = false;
      let outIda = false;
      let outVolta = false;

      if (end && isValidCoordPair(end.lat, end.lng)) {
        const res = validateCoordinateInRmcPerimeter(
          { lat: end.lat, lng: end.lng },
          escolaCoord
        );
        if (!res.valid) {
          outPrincipal = true;
          maxDistanceKm = Math.max(maxDistanceKm, res.distanceKm);
          labels.push(
            `Principal (${end.lat.toFixed(4)}, ${end.lng.toFixed(4)}${
              res.distanceKm > 0 ? ` · ${res.distanceKm.toFixed(1)} km` : ''
            })`
          );
        }
      }

      if (isValidCoordPair(aluno.latIda, aluno.lngIda)) {
        const res = validateCoordinateInRmcPerimeter(
          { lat: aluno.latIda, lng: aluno.lngIda },
          escolaCoord
        );
        if (!res.valid) {
          outIda = true;
          maxDistanceKm = Math.max(maxDistanceKm, res.distanceKm);
          labels.push(
            `Ida (${aluno.latIda.toFixed(4)}, ${aluno.lngIda.toFixed(4)}${
              res.distanceKm > 0 ? ` · ${res.distanceKm.toFixed(1)} km` : ''
            })`
          );
        }
      }

      if (isValidCoordPair(aluno.latVolta, aluno.lngVolta)) {
        const res = validateCoordinateInRmcPerimeter(
          { lat: aluno.latVolta, lng: aluno.lngVolta },
          escolaCoord
        );
        if (!res.valid) {
          outVolta = true;
          maxDistanceKm = Math.max(maxDistanceKm, res.distanceKm);
          labels.push(
            `Volta (${aluno.latVolta.toFixed(4)}, ${aluno.lngVolta.toFixed(4)}${
              res.distanceKm > 0 ? ` · ${res.distanceKm.toFixed(1)} km` : ''
            })`
          );
        }
      }

      if (labels.length > 0) {
        map.set(aluno.id, {
          maxDistanceKm,
          outPrincipal,
          outIda,
          outVolta,
          labels,
        });
      }
    });
    return map;
  }, [alunos, enderecoByAlunoId, deferredFilterAnoLetivo, escolaCoord]);

  const anosDisponiveis = useMemo(() => {
    const set = new Set<number>([anoLetivoAtivo]);
    alunos.forEach((a) => {
      set.add(normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE));
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [alunos, anoLetivoAtivo]);

  const rows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return alunos
      .filter((a) => {
        if (!a.ativo || !a.usaTransporte) return false;
        if (deferredFilterAnoLetivo !== 'todos') {
          const ano = normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
          if (String(ano) !== deferredFilterAnoLetivo) return false;
        }
        return true;
      })
      .map((aluno) => {
        const endereco: TransporteEndereco = enderecoByAlunoId.get(aluno.id) || {
          alunoId: aluno.id,
          logradouro: '',
          numero: '',
          cidade: '',
          lat: null,
          lng: null,
          status: 'pendente',
          motivoPendencia: 'Endereço ainda não cadastrado',
          atualizadoEm: aluno.atualizadoEm,
        };
        return {
          aluno,
          endereco,
          outlierInfo: outOfRmcByAlunoId.get(aluno.id) || null,
        };
      })
      .filter(({ aluno, endereco, outlierInfo }) => {
        if (deferredStatusFilter === 'pendente' && endereco.status !== 'pendente') {
          return false;
        }
        if (deferredStatusFilter === 'fora_rmc' && !outlierInfo) {
          return false;
        }
        if (q) {
          const hay = `${aluno.nome} ${aluno.turma} ${endereco.logradouro} ${endereco.bairro || ''} ${endereco.cidade}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });
  }, [alunos, enderecoByAlunoId, outOfRmcByAlunoId, deferredStatusFilter, deferredFilterAnoLetivo, deferredSearch]);

  const visibleRows = useMemo(
    () => rows.slice(0, visibleCount),
    [rows, visibleCount]
  );

  const handleScanOutOfRmc = () => {
    const count = outOfRmcByAlunoId.size;
    if (count === 0) {
      setRmcAuditMessage({
        type: 'ok',
        text: `Auditoria concluída: todas as coordenadas cadastradas estão dentro da Região Metropolitana de Campinas (raio <= ${MAX_SCHOOL_RADIUS_KM} km).`,
      });
      if (statusFilter === 'fora_rmc') {
        setStatusFilter('pendente');
      }
      return;
    }

    setStatusFilter('fora_rmc');
    setRmcAuditMessage({
      type: 'alert',
      text: `Auditoria identificou ${count} cadastro(s) com coordenada fora da RMC ou além de ${MAX_SCHOOL_RADIUS_KM} km da escola. Posicione no mapa ou limpe os pontos inválidos.`,
    });
  };

  const handleClearAllOutlierCoords = async () => {
    if (outOfRmcByAlunoId.size === 0 || isBatchProcessing) return;
    const nowIso = new Date().toISOString();
    const alunosToUpdate: TransporteAluno[] = [];
    const enderecosToUpdate: TransporteEndereco[] = [];

    alunos.forEach((aluno) => {
      const info = outOfRmcByAlunoId.get(aluno.id);
      if (!info) return;
      const end = enderecoByAlunoId.get(aluno.id);
      if (info.outIda || info.outVolta) {
        alunosToUpdate.push({
          ...aluno,
          latIda: info.outIda ? null : aluno.latIda,
          lngIda: info.outIda ? null : aluno.lngIda,
          latVolta: info.outVolta ? null : aluno.latVolta,
          lngVolta: info.outVolta ? null : aluno.lngVolta,
          atualizadoEm: nowIso,
        });
      }
      if (info.outPrincipal && end) {
        enderecosToUpdate.push({
          ...end,
          lat: null,
          lng: null,
          status: 'pendente',
          precisao: null,
          motivoPendencia: `Coordenada fora da RMC (${info.maxDistanceKm.toFixed(1)} km da escola) limpa pela auditoria.`,
          atualizadoEm: nowIso,
        });
      }
    });

    const totalAffected = outOfRmcByAlunoId.size;
    await runConfirmedAction(
      async () => {
        await updateTransporteAlunosAndEnderecosBatch({
          alunos: alunosToUpdate,
          enderecos: enderecosToUpdate,
        });
        await onDataUpdated();
        setStatusFilter('pendente');
        setRmcAuditMessage({
          type: 'ok',
          text: `${totalAffected} registro(s) com coordenadas fora da RMC foram limpos e marcados como pendentes.`,
        });
      },
      {
        pendingMessage: `Limpando coordenadas fora da RMC de ${totalAffected} aluno(s)...`,
        successMessage: `${totalAffected} cadastro(s) atualizados e devolvidos para pendências.`,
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
      const selectedSiblingSet = new Set(applyToSiblingIds || []);
      const selectedSiblings = mapBatchSiblings.filter((s) =>
        selectedSiblingSet.has(s.aluno.id)
      );

      const ok = await runConfirmedAction(
        async () => {
          const actor = getActorLabel(currentUser);
          if (selectedSiblings.length > 0) {
            const targets: ManualPinBatchTarget[] = [
              {
                aluno: mapTarget.aluno,
                endereco: mapTarget.endereco,
                field: mapTarget.mode,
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
          } else if (mapTarget.mode === 'ida') {
            await saveTransporteAlunoComEndereco({
              aluno: {
                ...mapTarget.aluno,
                latIda: Number(lat.toFixed(6)),
                lngIda: Number(lng.toFixed(6)),
              },
              endereco: mapTarget.endereco,
              anteriorAluno: mapTarget.aluno,
              anteriorEndereco: mapTarget.endereco,
              actor,
              acao: 'AJUSTE_MANUAL_COORD_IDA',
            });
          } else if (mapTarget.mode === 'volta') {
            await saveTransporteAlunoComEndereco({
              aluno: {
                ...mapTarget.aluno,
                latVolta: Number(lat.toFixed(6)),
                lngVolta: Number(lng.toFixed(6)),
              },
              endereco: mapTarget.endereco,
              anteriorAluno: mapTarget.aluno,
              anteriorEndereco: mapTarget.endereco,
              actor,
              acao: 'AJUSTE_MANUAL_COORD_VOLTA',
            });
          } else {
            await adjustTransporteEnderecoManual({
              alunoId: mapTarget.aluno.id,
              enderecoAnterior: mapTarget.endereco,
              lat,
              lng,
              actor,
            });
          }
          await onDataUpdated();
        },
        {
          pendingMessage:
            selectedSiblings.length > 0
              ? `Salvando posição manual em lote para ${1 + selectedSiblings.length} aluno(s) no mesmo endereço...`
              : 'Salvando ajuste manual de coordenadas no Firestore...',
          successMessage:
            selectedSiblings.length > 0
              ? `Posição salva em lote para ${mapTarget.aluno.nome} e mais ${selectedSiblings.length} irmão(s)/morador(es).`
              : `Posição de ${mapTarget.aluno.nome} atualizada e registrada na auditoria.`,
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

  const handleReconsultNominatim = async (
    aluno: TransporteAluno,
    endereco: TransporteEndereco
  ) => {
    const minCheck = hasMinimumAddressForGeocoding(endereco);
    const hasCep8 = extractCepDigits(endereco.cep).length === 8;
    const hasStreetAndCity =
      String(endereco.logradouro || '').trim().length >= 3 &&
      String(endereco.cidade || '').trim().length >= 2;
    if (!minCheck.ok && !hasCep8 && !hasStreetAndCity) {
      await runConfirmedAction(
        async () => {
          throw new Error(
            `${minCheck.reason}. Complete logradouro, número e cidade (ou CEP válido) antes de consultar ou ajuste manualmente no mapa.`
          );
        },
        { errorMessage: `${minCheck.reason}. Complete o endereço ou posicione manualmente no mapa.` }
      );
      return;
    }

    await runConfirmedAction(
      async () => {
        const batchRes = await geocodeAddressBatchViaServer({
          currentUser,
          enderecos: [
            {
              alunoId: aluno.id,
              logradouro: endereco.logradouro,
              numero: endereco.numero,
              complemento: endereco.complemento,
              bairro: endereco.bairro,
              cidade: endereco.cidade,
              cep: endereco.cep,
              statusAtual: endereco.status,
              latAtual: endereco.lat,
              lngAtual: endereco.lng,
              chaveCacheAtual: endereco.chaveCache,
            },
          ],
        });

        const item = batchRes.results[0];
        if (!item) {
          throw new Error('Nenhuma resposta recebida do servidor de geocodificação.');
        }
        if (item.serviceUnavailable) {
          throw new Error(
            item.motivo ||
              'Serviço de geocodificação indisponível no momento. Endereço permanece pendente sem coordenadas inventadas.'
          );
        }

        const updatedCidade =
          item.status === 'localizado' && item.cidadeCorrigida
            ? item.cidadeCorrigida
            : endereco.cidade;

        const updatedEndereco: TransporteEndereco = {
          ...endereco,
          cidade: updatedCidade,
          lat: item.lat,
          lng: item.lng,
          status: item.status,
          precisao: item.precisao || (item.status === 'localizado' ? 'exata' : null),
          chaveCache: item.chaveCache,
          motivoPendencia: item.status === 'localizado' ? null : item.motivo || null,
          atualizadoEm: new Date().toISOString(),
        };

        await saveTransporteAlunoComEndereco({
          aluno,
          endereco: updatedEndereco,
          anteriorAluno: aluno,
          anteriorEndereco: endereco,
          actor: getActorLabel(currentUser),
          acao: 'RECONSULTAR_GEOCODIFICACAO',
        });
        await onDataUpdated();

        if (item.status === 'pendente') {
          throw new Error(
            item.motivo ||
              'Endereço não localizado com precisão suficiente. Permanece pendente para ajuste manual no mapa.'
          );
        }
      },
      {
        pendingMessage: 'Geocodificando endereço (Google Maps / fallback Nominatim)...',
        successMessage: `Endereço de ${aluno.nome} localizado e gravado no Firestore.`,
      }
    );
  };

  const pendingEligibleRows = useMemo(
    () =>
      rows.filter(
        ({ endereco }) =>
          endereco.status === 'pendente' &&
          (hasMinimumAddressForGeocoding(endereco).ok ||
            extractCepDigits(endereco.cep).length === 8 ||
            (String(endereco.logradouro || '').trim().length >= 3 &&
              String(endereco.cidade || '').trim().length >= 2))
      ),
    [rows]
  );

  const handleBatchReprocessPending = async () => {
    if (isBatchProcessing || pendingEligibleRows.length === 0) return;
    setIsBatchProcessing(true);
    const total = pendingEligibleRows.length;
    let processed = 0;
    let localized = 0;
    let stillPending = 0;
    setBatchProgress({ processed: 0, total, localized: 0, stillPending: 0 });

    try {
      await runConfirmedAction(
        async () => {
          const CHUNK_SIZE = 15;
          for (let i = 0; i < pendingEligibleRows.length; i += CHUNK_SIZE) {
            const slice = pendingEligibleRows.slice(i, i + CHUNK_SIZE);
            const geoRes = await geocodeAddressBatchViaServer({
              currentUser,
              chunkSize: CHUNK_SIZE,
              enderecos: slice.map(({ aluno, endereco }) => ({
                alunoId: aluno.id,
                logradouro: endereco.logradouro,
                numero: endereco.numero,
                complemento: endereco.complemento,
                bairro: endereco.bairro,
                cidade: endereco.cidade,
                cep: endereco.cep,
                statusAtual: endereco.status,
                latAtual: endereco.lat,
                lngAtual: endereco.lng,
                chaveCacheAtual: endereco.chaveCache,
              })),
            });

            const byId = new Map(
              geoRes.results.map((r) => [r.alunoId || '', r])
            );
            const updates: TransporteEndereco[] = [];
            slice.forEach(({ aluno, endereco }) => {
              const match = byId.get(aluno.id);
              if (!match) {
                stillPending += 1;
                return;
              }
              if (match.status === 'localizado') {
                localized += 1;
              } else {
                stillPending += 1;
              }
              updates.push({
                ...endereco,
                cidade:
                  match.status === 'localizado' && match.cidadeCorrigida
                    ? match.cidadeCorrigida
                    : endereco.cidade,
                lat: match.lat,
                lng: match.lng,
                status: match.status,
                precisao:
                  match.precisao || (match.status === 'localizado' ? 'exata' : null),
                chaveCache: match.chaveCache || endereco.chaveCache,
                motivoPendencia:
                  match.status === 'localizado'
                    ? null
                    : match.motivo || endereco.motivoPendencia,
                atualizadoEm: new Date().toISOString(),
              });
            });

            if (updates.length > 0) {
              await updateTransporteEnderecosBatch(updates);
            }

            processed += slice.length;
            setBatchProgress({ processed, total, localized, stillPending });
          }

          await onDataUpdated();
          return { total, localized, stillPending };
        },
        {
          pendingMessage: `Reprocessando ${total} pendência(s) com regras RMC/condomínios e fallback em cascata (intervalo 350ms)...`,
          successMessage: `Reprocessamento concluído: ${localized} localizado(s) e ${stillPending} mantido(s) como pendente(s).`,
        }
      );
    } finally {
      setIsBatchProcessing(false);
    }
  };

  const statusBadge = (
    status: TransporteEnderecoStatus,
    precisao?: TransporteEnderecoPrecisao | null
  ) => {
    if (status === 'localizado') {
      const label =
        precisao === 'condominio'
          ? 'Localizado (Condomínio)'
          : precisao === 'aproximada_cep'
          ? 'Localizado (Aprox. CEP)'
          : precisao === 'aproximada_rua'
          ? 'Localizado (Aprox. Rua)'
          : 'Localizado';
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
          {label}
        </span>
      );
    }
    if (status === 'ajustado_manual') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-semibold">
          Ajustado manual
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
        Pendente
      </span>
    );
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar aluno, turma, rua ou bairro..."
            className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar pendências por Ano Letivo"
            value={filterAnoLetivo}
            onChange={(e) => setFilterAnoLetivo(e.target.value)}
            className="px-2.5 py-2 rounded-lg text-xs font-semibold font-mono border border-slate-300 bg-white text-slate-700"
          >
            {anosDisponiveis.map((ano) => (
              <option key={ano} value={String(ano)}>
                Ano: {ano}
                {ano === anoLetivoAtivo ? ' (Ativo)' : ''}
              </option>
            ))}
            <option value="todos">Ano: Todos</option>
          </select>
          <button
            type="button"
            onClick={() => setStatusFilter('pendente')}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
              statusFilter === 'pendente'
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Somente Pendentes
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('todos')}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
              statusFilter === 'todos'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            Todos Ativos
          </button>
          <button
            type="button"
            onClick={handleScanOutOfRmc}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
              statusFilter === 'fora_rmc' || outOfRmcByAlunoId.size > 0
                ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>
              Verificar Coordenadas Fora da RMC
              {outOfRmcByAlunoId.size > 0 ? ` (${outOfRmcByAlunoId.size})` : ''}
            </span>
          </button>
          <button
            type="button"
            disabled={isBatchProcessing || pendingEligibleRows.length === 0}
            onClick={() => void handleBatchReprocessPending()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBatchProcessing ? 'animate-spin' : ''}`} />
            <span>
              {isBatchProcessing
                ? `Reprocessando (${batchProgress?.processed || 0}/${batchProgress?.total || pendingEligibleRows.length})...`
                : `Reprocessar Pendentes em Lote (${pendingEligibleRows.length})`}
            </span>
          </button>
        </div>
      </div>

      {rmcAuditMessage && (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
            rmcAuditMessage.type === 'alert'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {rmcAuditMessage.type === 'alert' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{rmcAuditMessage.text}</span>
          </div>
          {rmcAuditMessage.type === 'alert' && outOfRmcByAlunoId.size > 0 && (
            <button
              type="button"
              onClick={() => void handleClearAllOutlierCoords()}
              className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              Limpar Coordenadas Anômalas ({outOfRmcByAlunoId.size})
            </button>
          )}
        </div>
      )}

      {batchProgress && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800 tabular-nums">
            <span>
              {isBatchProcessing
                ? 'Reprocessando pendências (RMC/CEP, condomínios e cascata)...'
                : 'Reprocessamento em lote concluído'}
            </span>
            <span>
              {batchProgress.processed} / {batchProgress.total} • Localizados:{' '}
              <strong className="text-emerald-700">{batchProgress.localized}</strong> • Pendentes:{' '}
              <strong className="text-amber-700">{batchProgress.stillPending}</strong>
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all duration-300"
              style={{
                width: `${
                  batchProgress.total > 0
                    ? Math.round((batchProgress.processed / batchProgress.total) * 100)
                    : 100
                }%`,
              }}
            />
          </div>
        </div>
      )}

      <div className="px-1 flex items-center justify-between text-xs text-slate-500 tabular-nums">
        <span>
          Exibindo <strong className="text-slate-800">{visibleRows.length}</strong> de{' '}
          <strong className="text-slate-800">{rows.length}</strong> registro(s) do Transporte Escolar
          {filterAnoLetivo !== 'todos' ? ` (Ano Letivo ${filterAnoLetivo})` : ''}.
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl py-12 px-4 text-center">
          <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-900">
            {alunos.length === 0
              ? 'Nenhum aluno cadastrado no Transporte Escolar (0 registros).'
              : statusFilter === 'pendente'
              ? 'Nenhuma pendência de endereço encontrada!'
              : 'Nenhum endereço ativo corresponde à busca.'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {alunos.length === 0
              ? 'Importe uma planilha CSV/XLSX ou cadastre alunos na aba Alunos do Transporte.'
              : 'Todos os alunos ativos correspondentes já possuem localização definida ou ajustada no mapa.'}
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {visibleRows.map(({ aluno, endereco, outlierInfo }) => (
            <div
              key={aluno.id}
              className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900">{aluno.nome}</span>
                  <span className="text-xs text-slate-500">
                    <strong className="font-mono text-slate-700">
                      {normalizeAnoLetivo(aluno.anoLetivo, anoLetivoAtivo)}
                    </strong>{' '}
                    • {aluno.turma} • {aluno.turno}
                  </span>
                  {statusBadge(endereco.status, endereco.precisao)}
                  {outlierInfo && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-bold">
                      Fora da RMC
                      {outlierInfo.maxDistanceKm > 0
                        ? ` (${outlierInfo.maxDistanceKm.toFixed(1)} km)`
                        : ''}
                    </span>
                  )}
                </div>

                <div className="text-xs text-slate-700">
                  {endereco.logradouro ? (
                    <>
                      {endereco.logradouro}
                      {endereco.numero ? `, ${endereco.numero}` : ' (sem número)'}
                      {endereco.complemento ? ` — ${endereco.complemento}` : ''}
                      {endereco.bairro ? ` • ${endereco.bairro}` : ''}
                      {endereco.cidade ? ` • ${endereco.cidade}` : ''}
                      {endereco.cep ? ` • CEP ${endereco.cep}` : ''}
                    </>
                  ) : (
                    <span className="text-rose-600 font-medium">Endereço não informado</span>
                  )}
                </div>

                {outlierInfo && (
                  <div className="flex items-center gap-1.5 text-[11px] text-rose-700 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>Coordenada suspeita: {outlierInfo.labels.join(' | ')}</span>
                  </div>
                )}

                {endereco.motivoPendencia && endereco.status === 'pendente' && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-700">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{endereco.motivoPendencia}</span>
                  </div>
                )}

                {endereco.lat !== null && endereco.lng !== null && (
                  <div className="text-[11px] font-mono tabular-nums text-slate-500">
                    Coordenadas: {endereco.lat.toFixed(6)}, {endereco.lng.toFixed(6)}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingEndereco({ aluno, endereco })}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Editar Endereço
                </button>
                <button
                  type="button"
                  onClick={() => handleReconsultNominatim(aluno, endereco)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Geocodificar</span>
                </button>
                {outlierInfo?.outIda && (
                  <button
                    type="button"
                    onClick={() => setMapTarget({ aluno, endereco, mode: 'ida' })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Corrigir Ida</span>
                  </button>
                )}
                {outlierInfo?.outVolta && (
                  <button
                    type="button"
                    onClick={() => setMapTarget({ aluno, endereco, mode: 'volta' })}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Corrigir Volta</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapTarget({ aluno, endereco, mode: 'principal' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Posicionar no Mapa</span>
                </button>
              </div>
            </div>
          ))}
          {visibleRows.length < rows.length && (
            <div className="px-4 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 tabular-nums">
                Mostrando {visibleRows.length} de {rows.length} registros
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 30)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                >
                  Mostrar mais (+{Math.min(30, rows.length - visibleRows.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(rows.length)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 font-semibold text-white cursor-pointer"
                >
                  Mostrar todos ({rows.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal rápido para editar texto do endereço */}
      {editingEndereco && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (isSavingAddress) return;
              setIsSavingAddress(true);
              try {
                const target = editingEndereco;
                const ok = await runConfirmedAction(
                  async () => {
                    await saveTransporteAlunoComEndereco({
                      aluno: target.aluno,
                      endereco: target.endereco,
                      anteriorAluno: target.aluno,
                      anteriorEndereco:
                        enderecoByAlunoId.get(target.aluno.id) || null,
                      actor: getActorLabel(currentUser),
                      acao: 'ATUALIZAR_ENDERECO',
                    });
                    await onDataUpdated();
                  },
                  {
                    pendingMessage: 'Salvando endereço atualizado no Firestore...',
                    successMessage: 'Endereço atualizado com sucesso.',
                  }
                );
                if (ok) setEditingEndereco(null);
              } finally {
                setIsSavingAddress(false);
              }
            }}
            className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4 shadow-xl"
          >
            <div>
              <h4 className="text-base font-bold text-slate-900">
                Editar Endereço — {editingEndereco.aluno.nome}
              </h4>
              <p className="text-xs text-slate-500">
                Após ajustar, clique em Nominatim ou posicione diretamente no mapa.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Logradouro</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.logradouro}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: {
                        ...editingEndereco.endereco,
                        logradouro: e.target.value,
                        status: 'pendente',
                      },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Número</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.numero}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: {
                        ...editingEndereco.endereco,
                        numero: e.target.value,
                        status: 'pendente',
                      },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Complemento</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.complemento || ''}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: { ...editingEndereco.endereco, complemento: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Bairro</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.bairro || ''}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: {
                        ...editingEndereco.endereco,
                        bairro: e.target.value,
                        status: 'pendente',
                      },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cidade</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.cidade}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: {
                        ...editingEndereco.endereco,
                        cidade: e.target.value,
                        status: 'pendente',
                      },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">CEP</label>
                <input
                  type="text"
                  value={editingEndereco.endereco.cep || ''}
                  onChange={(e) =>
                    setEditingEndereco({
                      ...editingEndereco,
                      endereco: { ...editingEndereco.endereco, cep: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEndereco(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingAddress}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {isSavingAddress ? 'Salvando...' : 'Salvar Endereço'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mapa Interativo Leaflet + OpenStreetMap */}
      {Boolean(mapTarget) && (
        <React.Suspense fallback={null}>
          <TransporteLeafletMapModal
            isOpen
            title={
              mapTarget
                ? `Ajuste Manual (${
                    mapTarget.mode === 'ida'
                      ? 'Ida'
                      : mapTarget.mode === 'volta'
                      ? 'Volta'
                      : 'Principal'
                  }) — ${mapTarget.aluno.nome}`
                : 'Mapa'
            }
            subtitle={
              mapTarget
                ? mapTarget.mode === 'ida'
                  ? mapTarget.aluno.enderecoIda || formatMainAddressText(mapTarget.endereco)
                  : mapTarget.mode === 'volta'
                  ? mapTarget.aluno.enderecoVolta || formatMainAddressText(mapTarget.endereco)
                  : `${mapTarget.endereco.logradouro || '(Sem rua)'}${
                      mapTarget.endereco.numero ? `, ${mapTarget.endereco.numero}` : ''
                    } • ${mapTarget.endereco.cidade || ''}`
                : ''
            }
            defaultSearchQuery={
              mapTarget
                ? mapTarget.mode === 'ida' && mapTarget.aluno.enderecoIda
                  ? mapTarget.aluno.enderecoIda
                  : mapTarget.mode === 'volta' && mapTarget.aluno.enderecoVolta
                  ? mapTarget.aluno.enderecoVolta
                  : formatMainAddressText(mapTarget.endereco)
                : ''
            }
            currentUser={currentUser}
            initialLat={
              mapTarget
                ? (() => {
                    const rawLat =
                      mapTarget.mode === 'ida'
                        ? mapTarget.aluno.latIda
                        : mapTarget.mode === 'volta'
                        ? mapTarget.aluno.latVolta
                        : mapTarget.endereco.lat;
                    const rawLng =
                      mapTarget.mode === 'ida'
                        ? mapTarget.aluno.lngIda
                        : mapTarget.mode === 'volta'
                        ? mapTarget.aluno.lngVolta
                        : mapTarget.endereco.lng;
                    if (!isValidCoordPair(rawLat, rawLng)) return null;
                    return validateCoordinateInRmcPerimeter(
                      { lat: rawLat, lng: rawLng },
                      escolaCoord
                    ).valid
                      ? rawLat
                      : null;
                  })()
                : null
            }
            initialLng={
              mapTarget
                ? (() => {
                    const rawLat =
                      mapTarget.mode === 'ida'
                        ? mapTarget.aluno.latIda
                        : mapTarget.mode === 'volta'
                        ? mapTarget.aluno.latVolta
                        : mapTarget.endereco.lat;
                    const rawLng =
                      mapTarget.mode === 'ida'
                        ? mapTarget.aluno.lngIda
                        : mapTarget.mode === 'volta'
                        ? mapTarget.aluno.lngVolta
                        : mapTarget.endereco.lng;
                    if (!isValidCoordPair(rawLat, rawLng)) return null;
                    return validateCoordinateInRmcPerimeter(
                      { lat: rawLat, lng: rawLng },
                      escolaCoord
                    ).valid
                      ? rawLng
                      : null;
                  })()
                : null
            }
            schoolLat={config?.lat ?? null}
            schoolLng={config?.lng ?? null}
            isSaving={isSavingPin}
            siblingSuggestions={mapSiblingSuggestions}
            batchSiblings={mapBatchSiblings}
            onConfirm={handleConfirmManualPin}
            onClose={() => setMapTarget(null)}
          />
        </React.Suspense>
      )}
    </div>
  );
};
