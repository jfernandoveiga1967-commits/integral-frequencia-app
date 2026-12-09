import React, { useEffect, useMemo, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bus,
  CheckCircle2,
  Clock,
  FileDown,
  Globe,
  GripVertical,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  Printer,
  Route,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import { ConfirmedActionOptions } from '../../../hooks/useConfirmedAction';
import {
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteRota,
  TransporteRotaOutlier,
  TransporteRotaParada,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  MAX_SCHOOL_RADIUS_KM,
  ROUTE_VEHICLE_COLORS,
  buildIdaOriginMapForYear,
  extractEligibleStudentsForTrip,
  isValidCoordPair,
  recalculateRouteMetrics,
  resolveDefaultTripAnchorTime,
} from '../server/routeOptimizer';
import {
  fetchRouteGeometryViaServer,
  optimizeRoutesViaServer,
} from '../services/transporteApiService';
import {
  adjustTransporteEnderecoManual,
  applyManualPinBatchToAlunos,
  buildTransporteRotaId,
  deleteTransporteRotasByIds,
  getActorLabel,
  ManualPinBatchTarget,
  saveTransporteAlunoComEndereco,
  saveTransporteRotasBatch,
  saveTransporteRotasManualPair,
  TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE,
} from '../services/transporteFirestoreService';
import {
  formatMainAddressText,
  getTripEligibilityRuleDescription,
  normalizeAnoLetivo,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import {
  findSameAddressBatchCandidates,
  findSiblingPositionSuggestions,
} from '../utils/siblingAddressUtils';
import {
  buildFullDayCompletePackagePdf,
  buildManifestFileName as buildOfficialManifestFileName,
  buildSingleManifestPdfDocument,
  buildTripCompleteBookletPdf,
  compareRoutesByCarroPrefix,
  resolveRotaFleetDisplay as resolveFleetDisplayForRota,
} from '../utils/manifestPdfGenerator';
import { TransporteSubTab } from './TransporteDashboard';
import { TransporteRoteirizacaoMap } from './TransporteRoteirizacaoMap';
import { TransporteGoogleMap } from './TransporteGoogleMap';
import { TransporteLeafletMapModal } from './TransporteLeafletMapModal';

type RoteirizacaoMapProvider = 'google' | 'osm';

const MAP_PROVIDER_STORAGE_KEY = 'transporte_roteirizacao_map_provider';
const GOOGLE_MAPS_CLIENT_KEY = String(
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
).trim();

function readInitialMapProvider(): RoteirizacaoMapProvider {
  const hasKey = Boolean(GOOGLE_MAPS_CLIENT_KEY);
  if (typeof window === 'undefined') {
    return hasKey ? 'google' : 'osm';
  }
  try {
    const saved = window.localStorage.getItem(MAP_PROVIDER_STORAGE_KEY);
    if (saved === 'osm') return 'osm';
    if (saved === 'google') return hasKey ? 'google' : 'osm';
  } catch {
    // ignore storage failures
  }
  return hasKey ? 'google' : 'osm';
}

interface TransporteRoteirizacaoViewProps {
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
  veiculos: TransporteVeiculo[];
  viagens: TransporteViagem[];
  rotas: TransporteRota[];
  config: TransporteConfig | null;
  currentUser: UserProfile | null;
  runConfirmedAction: <T>(
    actionFn: () => Promise<T>,
    options?: ConfirmedActionOptions<T>
  ) => Promise<boolean>;
  onDataUpdated: () => Promise<void>;
  onNavigate: (tab: TransporteSubTab) => void;
  onOptimisticTripRotas?: (params: {
    anoLetivo: number;
    viagemId: string;
    rotasGeradas: TransporteRota[];
    obsoleteRouteIds?: string[];
  }) => void;
  onRouteSyncProgress?: (text: string | null) => void;
  onClearConfirmedError?: () => void;
}

function formatOriginLabel(origem: TransporteRotaParada['origemCoordenada']): string {
  if (origem === 'ida') return 'Ida';
  if (origem === 'volta') return 'Volta';
  return 'Principal';
}

export const TransporteRoteirizacaoView: React.FC<TransporteRoteirizacaoViewProps> = ({
  alunos,
  enderecos,
  veiculos,
  viagens,
  rotas,
  config,
  currentUser,
  runConfirmedAction,
  onDataUpdated,
  onNavigate,
  onOptimisticTripRotas,
  onRouteSyncProgress,
  onClearConfirmedError,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);

  const [selectedViagemId, setSelectedViagemId] = useState<string>(
    () => viagens[0]?.id || ''
  );
  const [selectedVeiculoId, setSelectedVeiculoId] = useState<string>('todos');
  const [mapProvider, setMapProvider] = useState<RoteirizacaoMapProvider>(
    () => readInitialMapProvider()
  );
  const [googleAuthFallbackReason, setGoogleAuthFallbackReason] = useState<
    string | null
  >(null);
  const [googleQuotaExceeded, setGoogleQuotaExceeded] =
    useState<boolean>(false);
  const [isOptimizing, setIsOptimizing] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [syncProgressNotice, setSyncProgressNotice] = useState<string | null>(null);
  const [showMissingCoords, setShowMissingCoords] = useState<boolean>(false);
  const [manifestModalRota, setManifestModalRota] = useState<TransporteRota | null>(
    null
  );
  const [isPrintingManifest, setIsPrintingManifest] = useState<boolean>(false);
  const [isExportingTripPdf, setIsExportingTripPdf] = useState<boolean>(false);
  const [isExportingTripBookletPdf, setIsExportingTripBookletPdf] =
    useState<boolean>(false);
  const [isExportingDayPackagePdf, setIsExportingDayPackagePdf] =
    useState<boolean>(false);
  const [batchPdfNotice, setBatchPdfNotice] = useState<string | null>(null);
  const [exportingPdfRotaId, setExportingPdfRotaId] = useState<string | null>(
    null
  );
  const [manifestActionNotice, setManifestActionNotice] = useState<{
    type: 'info' | 'error';
    text: string;
  } | null>(null);
  const [routePathsById, setRoutePathsById] = useState<
    Record<string, Array<[number, number]>>
  >({});
  const [dragState, setDragState] = useState<{
    rotaId: string;
    fromIdx: number;
  } | null>(null);
  const [outlierMapTarget, setOutlierMapTarget] =
    useState<TransporteRotaOutlier | null>(null);
  const [isSavingOutlierPin, setIsSavingOutlierPin] = useState<boolean>(false);

  const hasGoogleMapsKey = Boolean(GOOGLE_MAPS_CLIENT_KEY);
  const effectiveMapProvider: RoteirizacaoMapProvider =
    mapProvider === 'google' && hasGoogleMapsKey && !googleAuthFallbackReason
      ? 'google'
      : 'osm';

  const handleSelectMapProvider = (provider: RoteirizacaoMapProvider) => {
    if (provider === 'google' && !hasGoogleMapsKey) return;
    if (provider === 'google') {
      setGoogleAuthFallbackReason(null);
    }
    setMapProvider(provider);
    try {
      window.localStorage.setItem(MAP_PROVIDER_STORAGE_KEY, provider);
    } catch {
      // ignore storage failures
    }
  };

  useEffect(() => {
    const onQuotaEvent = () => {
      setGoogleQuotaExceeded(true);
    };
    const onAuthEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ reason?: string }>;
      setGoogleAuthFallbackReason(
        custom.detail?.reason ||
          'Google Maps indisponível no momento; alternado automaticamente para OpenStreetMap.'
      );
    };

    window.addEventListener('gmp-quota-exceeded', onQuotaEvent);
    window.addEventListener('gmp-auth-failure', onAuthEvent);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', onQuotaEvent);
      window.removeEventListener('gmp-auth-failure', onAuthEvent);
    };
  }, []);

  useEffect(() => {
    if (viagens.length > 0 && !viagens.some((v) => v.id === selectedViagemId)) {
      setSelectedViagemId(viagens[0].id);
    }
  }, [viagens, selectedViagemId]);

  const selectedViagem = useMemo(
    () => viagens.find((v) => v.id === selectedViagemId) || viagens[0] || null,
    [viagens, selectedViagemId]
  );

  const escolaValida = useMemo(
    () => Boolean(config && isValidCoordPair(config.lat, config.lng)),
    [config]
  );

  const activeVeiculos = useMemo(
    () =>
      veiculos
        .filter((v) => v.ativo && Number(v.capacidade) > 0)
        .sort(
          (a, b) =>
            Number(b.capacidade) - Number(a.capacidade) ||
            (a.carro || a.identificacao).localeCompare(
              b.carro || b.identificacao,
              'pt-BR',
              { numeric: true }
            )
        ),
    [veiculos]
  );

  const veiculoById = useMemo(() => {
    const map = new Map<string, TransporteVeiculo>();
    veiculos.forEach((v) => map.set(v.id, v));
    return map;
  }, [veiculos]);

  const resolveRotaFleetDisplay = (rota: TransporteRota) =>
    resolveFleetDisplayForRota(rota, veiculoById);

  const capacidadeFrotaTotal = useMemo(
    () => activeVeiculos.reduce((sum, v) => sum + Math.round(Number(v.capacidade) || 0), 0),
    [activeVeiculos]
  );

  const tripEligibilityByViagemId = useMemo(() => {
    const escolaCoord =
      config && isValidCoordPair(config.lat, config.lng)
        ? { lat: config.lat, lng: config.lng }
        : null;
    const map = new Map<
      string,
      ReturnType<typeof extractEligibleStudentsForTrip>
    >();
    viagens.forEach((v) => {
      map.set(
        v.id,
        extractEligibleStudentsForTrip({
          anoLetivo: anoLetivoAtivo,
          viagem: v,
          alunos,
          enderecos,
          escola: escolaCoord,
          allViagens: viagens,
        })
      );
    });
    return map;
  }, [anoLetivoAtivo, viagens, alunos, enderecos, config]);

  const tripEligibility = useMemo(() => {
    if (!selectedViagem) {
      return {
        eligible: [],
        semCoordenadas: [],
        outliersBloqueados: [],
        totalVinculadosViagem: 0,
      };
    }
    return (
      tripEligibilityByViagemId.get(selectedViagem.id) || {
        eligible: [],
        semCoordenadas: [],
        outliersBloqueados: [],
        totalVinculadosViagem: 0,
      }
    );
  }, [selectedViagem, tripEligibilityByViagemId]);

  const rotasIdaAnoAtivo = useMemo(
    () =>
      rotas.filter(
        (r) =>
          r.sentido === 'ida' &&
          normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      ),
    [rotas, anoLetivoAtivo]
  );

  const idaOriginByAlunoId = useMemo(
    () => buildIdaOriginMapForYear(rotasIdaAnoAtivo, anoLetivoAtivo),
    [rotasIdaAnoAtivo, anoLetivoAtivo]
  );

  const alunoById = useMemo(() => {
    const map = new Map<string, TransporteAluno>();
    alunos.forEach((a) => map.set(a.id, a));
    return map;
  }, [alunos]);

  const enderecoByAlunoId = useMemo(() => {
    const map = new Map<string, TransporteEndereco>();
    enderecos.forEach((e) => map.set(e.alunoId, e));
    return map;
  }, [enderecos]);

  const outlierSiblingSuggestions = useMemo(() => {
    if (!outlierMapTarget) return [];
    const aluno = alunoById.get(outlierMapTarget.alunoId);
    if (!aluno) return [];
    const escolaCoord =
      config && isValidCoordPair(config.lat, config.lng)
        ? { lat: config.lat, lng: config.lng }
        : null;
    return findSiblingPositionSuggestions({
      targetAluno: aluno,
      targetEndereco: enderecoByAlunoId.get(aluno.id),
      mode: outlierMapTarget.origemCoordenada,
      allAlunos: alunos,
      enderecoByAlunoId,
      escolaCoord,
    });
  }, [outlierMapTarget, alunoById, alunos, enderecoByAlunoId, config]);

  const outlierBatchSiblings = useMemo(() => {
    if (!outlierMapTarget) return [];
    const aluno = alunoById.get(outlierMapTarget.alunoId);
    if (!aluno) return [];
    return findSameAddressBatchCandidates({
      targetAluno: aluno,
      targetEndereco: enderecoByAlunoId.get(aluno.id),
      mode: outlierMapTarget.origemCoordenada,
      allAlunos: alunos,
      enderecoByAlunoId,
    });
  }, [outlierMapTarget, alunoById, alunos, enderecoByAlunoId]);

  const handleConfirmOutlierPin = async (
    lat: number,
    lng: number,
    applyToSiblingIds?: string[]
  ): Promise<boolean> => {
    if (!outlierMapTarget) return false;
    const aluno = alunoById.get(outlierMapTarget.alunoId);
    if (!aluno) return false;

    const existingEnd: TransporteEndereco = enderecoByAlunoId.get(aluno.id) || {
      alunoId: aluno.id,
      logradouro: '',
      numero: '',
      cidade: '',
      lat: null,
      lng: null,
      status: 'pendente',
      atualizadoEm: new Date().toISOString(),
    };

    const selectedSiblingSet = new Set(applyToSiblingIds || []);
    const selectedSiblings = outlierBatchSiblings.filter((s) =>
      selectedSiblingSet.has(s.aluno.id)
    );

    setIsSavingOutlierPin(true);
    try {
      const ok = await runConfirmedAction(
        async () => {
          const actor = getActorLabel(currentUser);
          if (selectedSiblings.length > 0) {
            const targets: ManualPinBatchTarget[] = [
              {
                aluno,
                endereco: existingEnd,
                field: outlierMapTarget.origemCoordenada,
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
              primaryAlunoId: aluno.id,
            });
          } else if (outlierMapTarget.origemCoordenada === 'principal') {
            await adjustTransporteEnderecoManual({
              alunoId: aluno.id,
              enderecoAnterior: existingEnd,
              lat,
              lng,
              actor,
            });
          } else if (outlierMapTarget.origemCoordenada === 'ida') {
            await saveTransporteAlunoComEndereco({
              aluno: {
                ...aluno,
                latIda: Number(lat.toFixed(6)),
                lngIda: Number(lng.toFixed(6)),
              },
              endereco: existingEnd,
              anteriorAluno: aluno,
              anteriorEndereco: existingEnd,
              actor,
              acao: 'CORRIGIR_OUTLIER_IDA_MAPA',
            });
          } else {
            await saveTransporteAlunoComEndereco({
              aluno: {
                ...aluno,
                latVolta: Number(lat.toFixed(6)),
                lngVolta: Number(lng.toFixed(6)),
              },
              endereco: existingEnd,
              anteriorAluno: aluno,
              anteriorEndereco: existingEnd,
              actor,
              acao: 'CORRIGIR_OUTLIER_VOLTA_MAPA',
            });
          }
          await onDataUpdated();
        },
        {
          pendingMessage:
            selectedSiblings.length > 0
              ? `Salvando coordenada em lote para ${1 + selectedSiblings.length} aluno(s) no mesmo endereço...`
              : `Salvando nova coordenada de ${outlierMapTarget.alunoNome} no Firestore...`,
          successMessage:
            selectedSiblings.length > 0
              ? `Coordenada salva em lote para ${outlierMapTarget.alunoNome} e mais ${selectedSiblings.length} irmão(s)/morador(es).`
              : `Coordenada de ${outlierMapTarget.alunoNome} corrigida manualmente no mapa.`,
        }
      );
      if (ok) {
        setOutlierMapTarget(null);
      }
      return ok;
    } finally {
      setIsSavingOutlierPin(false);
    }
  };

  const handleSendOutlierToPendencias = async (
    outlier: TransporteRotaOutlier
  ) => {
    const aluno = alunoById.get(outlier.alunoId);
    if (!aluno) return;

    const existingEnd: TransporteEndereco = enderecoByAlunoId.get(aluno.id) || {
      alunoId: aluno.id,
      logradouro: '',
      numero: '',
      cidade: '',
      lat: null,
      lng: null,
      status: 'pendente',
      atualizadoEm: new Date().toISOString(),
    };

    const motivo = `Bloqueado fora da RMC (${outlier.distanciaEscolaKm.toFixed(1)} km da escola). Revisar endereço.`;
    const actor = getActorLabel(currentUser);

    await runConfirmedAction(
      async () => {
        if (outlier.origemCoordenada === 'ida') {
          await saveTransporteAlunoComEndereco({
            aluno: { ...aluno, latIda: null, lngIda: null },
            endereco: {
              ...existingEnd,
              status: 'pendente',
              motivoPendencia: motivo.slice(0, 240),
              atualizadoEm: new Date().toISOString(),
            },
            anteriorAluno: aluno,
            anteriorEndereco: existingEnd,
            actor,
            acao: 'DEVOLVER_OUTLIER_PENDENCIAS',
          });
        } else if (outlier.origemCoordenada === 'volta') {
          await saveTransporteAlunoComEndereco({
            aluno: { ...aluno, latVolta: null, lngVolta: null },
            endereco: {
              ...existingEnd,
              status: 'pendente',
              motivoPendencia: motivo.slice(0, 240),
              atualizadoEm: new Date().toISOString(),
            },
            anteriorAluno: aluno,
            anteriorEndereco: existingEnd,
            actor,
            acao: 'DEVOLVER_OUTLIER_PENDENCIAS',
          });
        } else {
          await saveTransporteAlunoComEndereco({
            aluno,
            endereco: {
              ...existingEnd,
              lat: null,
              lng: null,
              status: 'pendente',
              precisao: null,
              motivoPendencia: motivo.slice(0, 240),
              atualizadoEm: new Date().toISOString(),
            },
            anteriorAluno: aluno,
            anteriorEndereco: existingEnd,
            actor,
            acao: 'DEVOLVER_OUTLIER_PENDENCIAS',
          });
        }
        await onDataUpdated();
      },
      {
        pendingMessage: `Devolvendo ${outlier.alunoNome} para Pendências de Endereço...`,
        successMessage: `${outlier.alunoNome} movido(a) para Pendências de Endereço com coordenada anômala limpa.`,
      }
    );
  };

  const rotasForTrip = useMemo(() => {
    if (!selectedViagem) return [];
    return rotas
      .filter(
        (r) =>
          r.viagemId === selectedViagem.id &&
          normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      )
      .sort((a, b) => compareRoutesByCarroPrefix(a, b, veiculoById));
  }, [rotas, selectedViagem, anoLetivoAtivo, veiculoById]);

  const rotasAnoAtivoCount = useMemo(
    () =>
      rotas.filter(
        (r) => normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      ).length,
    [rotas, anoLetivoAtivo]
  );

  // Resetar filtro de veículo se o veículo selecionado não estiver nas rotas da viagem atual
  useEffect(() => {
    if (
      selectedVeiculoId !== 'todos' &&
      !rotasForTrip.some((r) => r.veiculoId === selectedVeiculoId)
    ) {
      setSelectedVeiculoId('todos');
    }
  }, [rotasForTrip, selectedVeiculoId]);

  // Buscar geometria viária (Google Directions se disponível; fallback direto caso contrário)
  const geometrySignature = useMemo(() => {
    if (!escolaValida || !config) return '';
    return rotasForTrip
      .map(
        (r) =>
          `${r.id}:${r.sentido}:${r.paradas
            .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
            .join(';')}`
      )
      .join('|');
  }, [rotasForTrip, escolaValida, config]);

  useEffect(() => {
    if (
      effectiveMapProvider !== 'osm' ||
      !escolaValida ||
      !config?.lat ||
      !config?.lng ||
      rotasForTrip.length === 0
    ) {
      if (effectiveMapProvider !== 'osm') {
        return;
      }
      setRoutePathsById({});
      return;
    }

    let cancelled = false;
    const loadPaths = async () => {
      const nextMap: Record<string, Array<[number, number]>> = {};
      await Promise.all(
        rotasForTrip.map(async (rota) => {
          if (rota.paradas.length === 0) return;
          const points: Array<{ lat: number; lng: number }> = [];
          if (rota.sentido === 'volta') {
            points.push({ lat: config.lat!, lng: config.lng! });
          }
          rota.paradas.forEach((p) => points.push({ lat: p.lat, lng: p.lng }));
          if (rota.sentido === 'ida') {
            points.push({ lat: config.lat!, lng: config.lng! });
          }
          if (points.length >= 2) {
            const path = await fetchRouteGeometryViaServer({
              points,
              currentUser,
            });
            nextMap[rota.id] = path;
          }
        })
      );
      if (!cancelled) {
        setRoutePathsById(nextMap);
      }
    };

    void loadPaths();
    return () => {
      cancelled = true;
    };
  }, [geometrySignature, effectiveMapProvider]);

  const allocatedAlunoIds = useMemo(() => {
    const set = new Set<string>();
    rotasForTrip.forEach((r) => r.paradas.forEach((p) => set.add(p.alunoId)));
    return set;
  }, [rotasForTrip]);

  const excedentesReais = useMemo(() => {
    if (rotasForTrip.length === 0) return [];
    return tripEligibility.eligible.filter(
      (item) => !allocatedAlunoIds.has(item.aluno.id)
    );
  }, [rotasForTrip.length, tripEligibility.eligible, allocatedAlunoIds]);

  const saldoVagas = capacidadeFrotaTotal - tripEligibility.eligible.length;
  const totalAlocadosTrip = rotasForTrip.reduce((sum, r) => sum + r.paradas.length, 0);
  const totalKmTrip = rotasForTrip.reduce((sum, r) => sum + (r.distanciaTotalKm || 0), 0);

  // Destinos disponíveis para transferir/alocar alunos (rotas destravadas com vaga + veículos ativos sem rota ainda)
  const buildTargetOptions = (excludeVehicleId?: string) => {
    const options: Array<{
      veiculoId: string;
      label: string;
      freeSeats: number;
      existingRota: TransporteRota | null;
      veiculo: TransporteVeiculo | null;
    }> = [];

    rotasForTrip.forEach((r) => {
      if (r.veiculoId === excludeVehicleId) return;
      if (r.status === 'confirmada') return;
      const freeSeats = r.veiculoCapacidade - r.paradas.length;
      if (freeSeats > 0) {
        const fleet = resolveRotaFleetDisplay(r);
        options.push({
          veiculoId: r.veiculoId,
          label: `${fleet.identificacao}${fleet.placa !== '—' ? ` · ${fleet.placa}` : ''} · ${fleet.motorista} (${r.paradas.length}/${fleet.capacidade})`,
          freeSeats,
          existingRota: r,
          veiculo: veiculoById.get(r.veiculoId) || null,
        });
      }
    });

    activeVeiculos.forEach((v) => {
      if (v.id === excludeVehicleId) return;
      if (rotasForTrip.some((r) => r.veiculoId === v.id)) return;
      const placa = String(v.placa || '').trim().toUpperCase();
      const motorista = String(v.condutorNome || '').trim() || 'Sem motorista';
      options.push({
        veiculoId: v.id,
        label: `${v.identificacao}${placa ? ` · ${placa}` : ''} · ${motorista} (0/${v.capacidade} — livre)`,
        freeSeats: Math.round(Number(v.capacidade) || 0),
        existingRota: null,
        veiculo: v,
      });
    });

    return options;
  };

  const handleGenerateRoutes = async () => {
    if (!selectedViagem || !config || !escolaValida) return;
    setLocalError(null);
    onClearConfirmedError?.();
    setSyncProgressNotice(null);
    onRouteSyncProgress?.(null);
    setIsOptimizing(true);

    try {
      const lockedForTrip = rotasForTrip.filter((r) => r.status === 'confirmada');
      const obsoleteUnlockedIds = rotasForTrip
        .filter((r) => r.status !== 'confirmada')
        .map((r) => r.id);

      const response = await optimizeRoutesViaServer({
        payload: {
          anoLetivo: anoLetivoAtivo,
          viagem: selectedViagem,
          escola: {
            lat: config.lat!,
            lng: config.lng!,
            endereco: config.enderecoEscola,
          },
          alunos,
          enderecos,
          veiculos,
          config: {
            tempoParadaPorAlunoMin: config.tempoParadaPorAlunoMin,
            tempoMaximoAlunoNoVeiculoMin: config.tempoMaximoAlunoNoVeiculoMin,
          },
          rotasTravadas: lockedForTrip,
          rotasIda: selectedViagem.sentido === 'volta' ? rotasIdaAnoAtivo : [],
          allViagens: viagens,
        },
        currentUser,
      });

      // Exibição imediata em tela antes mesmo do término do último lote no Firestore
      onOptimisticTripRotas?.({
        anoLetivo: anoLetivoAtivo,
        viagemId: selectedViagem.id,
        rotasGeradas: response.rotas,
        obsoleteRouteIds: obsoleteUnlockedIds,
      });
      setSelectedVeiculoId('todos');

      const totalBatchesPreview = Math.max(
        1,
        Math.ceil(response.rotas.length / TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE)
      );
      const initialProgressLabel = `Salvando lote 1/${totalBatchesPreview}...`;
      setSyncProgressNotice(initialProgressLabel);
      onRouteSyncProgress?.(initialProgressLabel);

      const actor = getActorLabel(currentUser);
      await runConfirmedAction(
        () =>
          saveTransporteRotasBatch({
            rotas: response.rotas,
            obsoleteRouteIds: obsoleteUnlockedIds,
            anoLetivo: anoLetivoAtivo,
            viagemId: selectedViagem.id,
            actor,
            acao: 'GERAR_ROTAS_CVRP',
            resumo: {
              viagem: selectedViagem.nome,
              anoLetivo: anoLetivoAtivo,
              rotasGeradas: response.rotas.length,
              totalAlocados: response.totalAlocados,
              excedentes: response.excedentes.length,
              semCoordenadas: response.semCoordenadas.length,
            },
            onProgress: (info) => {
              setSyncProgressNotice(info.label);
              onRouteSyncProgress?.(info.label);
            },
          }),
        {
          pendingMessage: initialProgressLabel,
          successMessage: `Rotas de "${selectedViagem.nome}" geradas e gravadas (${response.totalAlocados} aluno(s) alocado(s)${
            response.excedentes.length > 0
              ? `, ${response.excedentes.length} excedente(s)`
              : ''
          }).`,
          onSuccess: async () => {
            setSyncProgressNotice(null);
            onRouteSyncProgress?.(null);
            onClearConfirmedError?.();
            setLocalError(null);
            setSelectedVeiculoId('todos');
            await onDataUpdated();
          },
          onError: () => {
            setSyncProgressNotice(null);
            onRouteSyncProgress?.(null);
          },
        }
      );
    } catch (err: any) {
      setLocalError(
        err?.message || 'Não foi possível gerar e salvar as rotas da viagem.'
      );
    } finally {
      setSyncProgressNotice(null);
      onRouteSyncProgress?.(null);
      setIsOptimizing(false);
    }
  };

  const handleClearDraftRoutes = async () => {
    if (!selectedViagem) return;
    const unlockedIds = rotasForTrip
      .filter((r) => r.status !== 'confirmada')
      .map((r) => r.id);
    if (unlockedIds.length === 0) return;

    setLocalError(null);
    onClearConfirmedError?.();
    const totalDeleteBatches = Math.max(
      1,
      Math.ceil(unlockedIds.length / TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE)
    );
    const initialDeleteLabel = `Removendo lote 1/${totalDeleteBatches}...`;
    setSyncProgressNotice(initialDeleteLabel);
    onRouteSyncProgress?.(initialDeleteLabel);

    const actor = getActorLabel(currentUser);
    try {
      await runConfirmedAction(
        () =>
          deleteTransporteRotasByIds({
            rotaIds: unlockedIds,
            anoLetivo: anoLetivoAtivo,
            viagemId: selectedViagem.id,
            actor,
            onProgress: (info) => {
              setSyncProgressNotice(info.label);
              onRouteSyncProgress?.(info.label);
            },
          }),
        {
          pendingMessage: initialDeleteLabel,
          successMessage: `${unlockedIds.length} rascunho(s) removido(s). Rotas confirmadas foram preservadas.`,
          onSuccess: async () => {
            setSyncProgressNotice(null);
            onRouteSyncProgress?.(null);
            onClearConfirmedError?.();
            setSelectedVeiculoId('todos');
            await onDataUpdated();
          },
          onError: () => {
            setSyncProgressNotice(null);
            onRouteSyncProgress?.(null);
          },
        }
      );
    } finally {
      setSyncProgressNotice(null);
      onRouteSyncProgress?.(null);
    }
  };

  const handleToggleLockRoute = async (rota: TransporteRota) => {
    if (!selectedViagem) return;
    setLocalError(null);
    const nextStatus = rota.status === 'confirmada' ? 'rascunho' : 'confirmada';
    const updated = { ...rota, status: nextStatus as TransporteRota['status'] };
    const actor = getActorLabel(currentUser);

    await runConfirmedAction(
      () =>
        saveTransporteRotasManualPair({
          rotasAtualizadas: [updated],
          anteriorResumo: { id: rota.id, status: rota.status },
          actor,
          acao: nextStatus === 'confirmada' ? 'CONFIRMAR_TRAVAR_ROTA' : 'DESTRAVAR_ROTA',
          documentoId: rota.id,
        }),
      {
        pendingMessage:
          nextStatus === 'confirmada'
            ? `Confirmando e travando rota de ${rota.veiculoIdentificacao}...`
            : `Destravando rota de ${rota.veiculoIdentificacao}...`,
        successMessage:
          nextStatus === 'confirmada'
            ? `Rota ${rota.veiculoIdentificacao} confirmada e protegida contra regeração automática.`
            : `Rota ${rota.veiculoIdentificacao} reaberta como rascunho para edição.`,
        onSuccess: onDataUpdated,
      }
    );
  };

  const handleReorderStop = async (
    rota: TransporteRota,
    fromIdx: number,
    toIdx: number
  ) => {
    if (
      !selectedViagem ||
      rota.status === 'confirmada' ||
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= rota.paradas.length ||
      toIdx >= rota.paradas.length
    ) {
      return;
    }

    setLocalError(null);
    const nextParadas = [...rota.paradas];
    const [moved] = nextParadas.splice(fromIdx, 1);
    nextParadas.splice(toIdx, 0, moved);

    const recalculated = recalculateRouteMetrics({
      rota: { ...rota, paradas: nextParadas },
      viagem: selectedViagem,
      tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
    });

    const actor = getActorLabel(currentUser);
    await runConfirmedAction(
      () =>
        saveTransporteRotasManualPair({
          rotasAtualizadas: [recalculated],
          anteriorResumo: {
            id: rota.id,
            ordemAnterior: rota.paradas.map((p) => p.alunoNome),
          },
          actor,
          acao: 'REORDENAR_PARADA_ROTA',
          documentoId: rota.id,
        }),
      {
        pendingMessage: `Recalculando horários de ${rota.veiculoIdentificacao}...`,
        successMessage: `Sequência da rota ${rota.veiculoIdentificacao} atualizada (${recalculated.distanciaTotalKm.toFixed(1)} km · ${recalculated.tempoEstimadoMin} min).`,
        onSuccess: onDataUpdated,
      }
    );
  };

  const buildEmptyRouteForVehicle = (veiculo: TransporteVeiculo): TransporteRota => {
    const colorIdx = activeVeiculos.findIndex((v) => v.id === veiculo.id);
    const corHex =
      ROUTE_VEHICLE_COLORS[(colorIdx >= 0 ? colorIdx : 0) % ROUTE_VEHICLE_COLORS.length];
    const anchor = selectedViagem ? resolveDefaultTripAnchorTime(selectedViagem) : '07:00';
    const nowIso = new Date().toISOString();

    return {
      id: buildTransporteRotaId(
        anoLetivoAtivo,
        selectedViagem!.id,
        veiculo.id
      ),
      anoLetivo: anoLetivoAtivo,
      viagemId: selectedViagem!.id,
      viagemNome: selectedViagem!.nome,
      sentido: selectedViagem!.sentido,
      veiculoId: veiculo.id,
      veiculoPrefixo: String(veiculo.carro || '').trim() || null,
      veiculoIdentificacao: veiculo.identificacao,
      veiculoPlaca: veiculo.placa || null,
      veiculoTipo: veiculo.tipo,
      veiculoCapacidade: Math.round(Number(veiculo.capacidade) || 1),
      condutorNome: veiculo.condutorNome || '',
      condutorTelefone: veiculo.condutorTelefone || '',
      monitorNome: veiculo.monitorNome || null,
      monitorTelefone: veiculo.monitorTelefone || null,
      corHex,
      status: 'rascunho',
      horarioSaidaPrevisto: anchor,
      horarioChegadaPrevisto: anchor,
      escolaLat: Number((config?.lat || 0).toFixed(6)),
      escolaLng: Number((config?.lng || 0).toFixed(6)),
      escolaEndereco: config?.enderecoEscola || null,
      totalAlunos: 0,
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      paradas: [],
      excedentesCount: 0,
      criadoEm: nowIso,
      atualizadoEm: nowIso,
    };
  };

  const handleTransferStudent = async (
    sourceRota: TransporteRota,
    alunoId: string,
    targetVeiculoId: string
  ) => {
    if (!selectedViagem || !targetVeiculoId || sourceRota.status === 'confirmada') return;

    const movingStop = sourceRota.paradas.find((p) => p.alunoId === alunoId);
    if (!movingStop) return;

    let targetRota = rotasForTrip.find((r) => r.veiculoId === targetVeiculoId) || null;
    if (!targetRota) {
      const targetVeic = activeVeiculos.find((v) => v.id === targetVeiculoId);
      if (!targetVeic) return;
      targetRota = buildEmptyRouteForVehicle(targetVeic);
    }

    if (targetRota.status === 'confirmada') {
      setLocalError('Não é possível transferir aluno para uma rota confirmada/travada.');
      return;
    }
    if (targetRota.paradas.length >= targetRota.veiculoCapacidade) {
      setLocalError(
        `O veículo ${targetRota.veiculoIdentificacao} já atingiu sua lotação máxima (${targetRota.veiculoCapacidade} vagas).`
      );
      return;
    }

    setLocalError(null);
    const updatedSource = recalculateRouteMetrics({
      rota: {
        ...sourceRota,
        paradas: sourceRota.paradas.filter((p) => p.alunoId !== alunoId),
      },
      viagem: selectedViagem,
      tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
    });

    const updatedStop: TransporteRotaParada = movingStop.idaVeiculoId
      ? {
          ...movingStop,
          manteveVeiculoIda: movingStop.idaVeiculoId === targetRota.veiculoId,
          motivoRealocacaoVolta:
            movingStop.idaVeiculoId === targetRota.veiculoId
              ? null
              : 'Transferência manual',
        }
      : movingStop;

    const updatedTarget = recalculateRouteMetrics({
      rota: {
        ...targetRota,
        paradas: [...targetRota.paradas, updatedStop],
      },
      viagem: selectedViagem,
      tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
    });

    const actor = getActorLabel(currentUser);
    await runConfirmedAction(
      () =>
        saveTransporteRotasManualPair({
          rotasAtualizadas: [updatedSource, updatedTarget],
          anteriorResumo: {
            aluno: movingStop.alunoNome,
            origem: sourceRota.veiculoIdentificacao,
            destino: targetRota!.veiculoIdentificacao,
          },
          actor,
          acao: 'TRANSFERIR_ALUNO_ROTA',
          documentoId: `${sourceRota.id} -> ${targetRota!.id}`,
        }),
      {
        pendingMessage: `Transferindo ${movingStop.alunoNome} para ${targetRota.veiculoIdentificacao}...`,
        successMessage: `${movingStop.alunoNome} transferido(a) para ${targetRota.veiculoIdentificacao} com horários recalculados.`,
        onSuccess: onDataUpdated,
      }
    );
  };

  const handleAllocateExcessStudent = async (
    studentItem: (typeof tripEligibility.eligible)[number],
    targetVeiculoId: string
  ) => {
    if (!selectedViagem || !targetVeiculoId) return;

    let targetRota = rotasForTrip.find((r) => r.veiculoId === targetVeiculoId) || null;
    if (!targetRota) {
      const targetVeic = activeVeiculos.find((v) => v.id === targetVeiculoId);
      if (!targetVeic) return;
      targetRota = buildEmptyRouteForVehicle(targetVeic);
    }

    if (targetRota.status === 'confirmada') {
      setLocalError('Destrave a rota de destino antes de alocar um aluno excedente.');
      return;
    }
    if (targetRota.paradas.length >= targetRota.veiculoCapacidade) {
      setLocalError(
        `O veículo ${targetRota.veiculoIdentificacao} não possui vagas disponíveis.`
      );
      return;
    }

    setLocalError(null);
    const idaOrigin =
      selectedViagem.sentido === 'volta'
        ? idaOriginByAlunoId.get(studentItem.aluno.id)
        : undefined;
    const newStop: TransporteRotaParada = {
      ordem: targetRota.paradas.length + 1,
      alunoId: studentItem.aluno.id,
      alunoNome: studentItem.aluno.nome,
      turma: studentItem.aluno.turma,
      segmento: studentItem.aluno.segmento,
      responsavelNome: studentItem.aluno.responsavelNome || null,
      responsavelTelefone: studentItem.aluno.responsavelTelefone || null,
      enderecoTexto: studentItem.enderecoTexto,
      bairro: studentItem.bairro,
      cidade: studentItem.cidade,
      lat: studentItem.lat,
      lng: studentItem.lng,
      origemCoordenada: studentItem.origemCoordenada,
      distanciaAnteriorKm: 0,
      tempoDeslocamentoMin: 0,
      horarioPrevisto: '00:00',
      ...(idaOrigin
        ? {
            idaVeiculoId: idaOrigin.veiculoId,
            idaVeiculoIdentificacao: idaOrigin.veiculoIdentificacao,
            idaCondutorNome: idaOrigin.condutorNome || null,
            manteveVeiculoIda: idaOrigin.veiculoId === targetRota.veiculoId,
            motivoRealocacaoVolta:
              idaOrigin.veiculoId === targetRota.veiculoId
                ? null
                : 'Alocação manual',
          }
        : {}),
    };

    const updatedTarget = recalculateRouteMetrics({
      rota: {
        ...targetRota,
        paradas: [...targetRota.paradas, newStop],
      },
      viagem: selectedViagem,
      tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
    });

    const actor = getActorLabel(currentUser);
    await runConfirmedAction(
      () =>
        saveTransporteRotasManualPair({
          rotasAtualizadas: [updatedTarget],
          anteriorResumo: { excedenteAlocado: studentItem.aluno.nome },
          actor,
          acao: 'ALOCAR_EXCEDENTE_ROTA',
          documentoId: updatedTarget.id,
        }),
      {
        pendingMessage: `Alocando ${studentItem.aluno.nome} em ${targetRota.veiculoIdentificacao}...`,
        successMessage: `${studentItem.aluno.nome} alocado(a) em ${targetRota.veiculoIdentificacao}.`,
        onSuccess: onDataUpdated,
      }
    );
  };

  const buildManifestFileName = (rota: TransporteRota): string =>
    buildOfficialManifestFileName(rota, veiculoById);

  const buildManifestPdfDocument = (rota: TransporteRota): jsPDF =>
    buildSingleManifestPdfDocument(rota, veiculoById);

  const triggerBlobDownload = (blobUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleExportManifestPdf = (rota: TransporteRota) => {
    if (exportingPdfRotaId) return;
    setExportingPdfRotaId(rota.id);
    setManifestActionNotice(null);
    let blobUrl: string | null = null;
    try {
      const doc = buildManifestPdfDocument(rota);
      const fileName = buildManifestFileName(rota);
      const pdfBlob = doc.output('blob');
      blobUrl = URL.createObjectURL(pdfBlob);
      triggerBlobDownload(blobUrl, fileName);
      if (manifestModalRota?.id === rota.id) {
        setManifestActionNotice({
          type: 'info',
          text: `PDF "${fileName}" baixado com sucesso!`,
        });
      }
    } catch (err: any) {
      const msg =
        err?.message || 'Não foi possível gerar o arquivo PDF da Folha de Bordo.';
      setLocalError(msg);
      setManifestActionNotice({ type: 'error', text: msg });
    } finally {
      if (blobUrl) {
        const urlToRevoke = blobUrl;
        setTimeout(() => URL.revokeObjectURL(urlToRevoke), 15000);
      }
      setExportingPdfRotaId(null);
    }
  };

  const handlePrintManifest = (rota: TransporteRota) => {
    if (isPrintingManifest) return;
    setIsPrintingManifest(true);
    setManifestActionNotice(null);
    let blobUrl: string | null = null;
    let openedNewTab = false;
    try {
      const doc = buildManifestPdfDocument(rota);
      const fileName = buildManifestFileName(rota);
      const pdfBlob = doc.output('blob');
      blobUrl = URL.createObjectURL(pdfBlob);

      let popup: Window | null = null;
      try {
        popup = window.open(blobUrl, '_blank');
        if (popup) {
          try {
            popup.opener = null;
          } catch {
            // ignore cross-origin/sandbox restriction
          }
        }
      } catch {
        popup = null;
      }

      if (popup && !popup.closed) {
        openedNewTab = true;
        setManifestActionNotice({
          type: 'info',
          text: 'Folha de Bordo gerada em PDF e aberta em nova aba para visualização e impressão.',
        });
      } else {
        triggerBlobDownload(blobUrl, fileName);
        setManifestActionNotice({
          type: 'info',
          text: 'PDF gerado e baixado! Abra o arquivo para imprimir.',
        });
      }
    } catch (err: any) {
      const msg =
        err?.message ||
        'Não foi possível gerar o PDF para impressão da Folha de Bordo.';
      setManifestActionNotice({ type: 'error', text: msg });
    } finally {
      if (blobUrl) {
        const urlToRevoke = blobUrl;
        setTimeout(
          () => URL.revokeObjectURL(urlToRevoke),
          openedNewTab ? 60000 : 15000
        );
      }
      setIsPrintingManifest(false);
    }
  };

  const handleExportTripFleetPdf = () => {
    if (!selectedViagem || rotasForTrip.length === 0 || isExportingTripPdf) return;
    setIsExportingTripPdf(true);
    setLocalError(null);
    let blobUrl: string | null = null;
    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();

      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageW, 24, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.text(
        `RELATÓRIO DE FROTA E ROTAS — ${selectedViagem.nome.toUpperCase()} (${anoLetivoAtivo})`,
        14,
        10
      );
      doc.setFontSize(9.5);
      doc.setFont('helvetica', 'normal');
      doc.text(
        `Veículos alocados: ${rotasForTrip.length}   |   Alunos roteirizados: ${totalAlocadosTrip}   |   Distância somada: ${totalKmTrip.toFixed(1)} km`,
        14,
        18
      );

      const rows = rotasForTrip.map((r) => {
        const fleet = resolveRotaFleetDisplay(r);
        return [
          fleet.prefixo || fleet.identificacao,
          fleet.placa,
          fleet.motorista,
          r.veiculoTipo === 'ônibus' ? 'Ônibus' : 'Van',
          `${fleet.capacidade} lug.`,
          `${r.totalAlunos}/${fleet.capacidade}`,
          `${r.horarioSaidaPrevisto} - ${r.horarioChegadaPrevisto}`,
          `${r.distanciaTotalKm.toFixed(1)} km (${r.tempoEstimadoMin} min)`,
          r.status === 'confirmada' ? 'Confirmada' : 'Rascunho',
        ];
      });

      const runAutoTable: any = (autoTable as any)?.default || autoTable;
      runAutoTable(doc, {
        startY: 30,
        head: [
          [
            'Carro (Prefixo)',
            'Placa',
            'Motorista',
            'Tipo',
            'Capacidade',
            'Ocupação',
            'Janela Horária',
            'Percurso',
            'Status',
          ],
        ],
        body: rows,
        styles: { fontSize: 8.5, cellPadding: 2.3, textColor: [30, 41, 59] },
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });

      const slugViagem = String(selectedViagem.nome || selectedViagem.id)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      const fileName = `Relatorio_Frota_Rotas_${slugViagem || 'Viagem'}_${anoLetivoAtivo}.pdf`;
      const pdfBlob = doc.output('blob');
      blobUrl = URL.createObjectURL(pdfBlob);
      triggerBlobDownload(blobUrl, fileName);
    } catch (err: any) {
      setLocalError(
        err?.message || 'Não foi possível gerar o relatório consolidado da viagem.'
      );
    } finally {
      if (blobUrl) {
        const urlToRevoke = blobUrl;
        setTimeout(() => URL.revokeObjectURL(urlToRevoke), 15000);
      }
      setIsExportingTripPdf(false);
    }
  };

  const openPdfWithDownloadFallback = (
    doc: jsPDF,
    fileName: string
  ): 'opened' | 'downloaded' => {
    const pdfBlob = doc.output('blob');
    const blobUrl = URL.createObjectURL(pdfBlob);
    let openedNewTab = false;

    let popup: Window | null = null;
    try {
      popup = window.open(blobUrl, '_blank');
      if (popup) {
        try {
          popup.opener = null;
        } catch {
          // ignore cross-origin/sandbox restriction
        }
      }
    } catch {
      popup = null;
    }

    if (popup && !popup.closed) {
      openedNewTab = true;
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      return 'opened';
    }

    triggerBlobDownload(blobUrl, fileName);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    return openedNewTab ? 'opened' : 'downloaded';
  };

  const handleExportTripCompleteBookletPdf = () => {
    if (
      !selectedViagem ||
      rotasForTrip.length === 0 ||
      isExportingTripBookletPdf
    ) {
      return;
    }
    setIsExportingTripBookletPdf(true);
    setLocalError(null);
    setBatchPdfNotice(null);
    try {
      const { doc, fileName, vehicleCount } = buildTripCompleteBookletPdf({
        viagem: selectedViagem,
        anoLetivo: anoLetivoAtivo,
        rotas: rotasForTrip,
        veiculoById,
        escolaEndereco: config?.enderecoEscola || null,
      });
      const delivery = openPdfWithDownloadFallback(doc, fileName);
      setBatchPdfNotice(
        delivery === 'opened'
          ? `Caderno completo de "${selectedViagem.nome}" (${vehicleCount} motorista(s) + Folha de Rosto) aberto em nova aba.`
          : `PDF gerado e baixado (${fileName}) com Folha de Rosto e ${vehicleCount} Folha(s) de Bordo!`
      );
    } catch (err: any) {
      setLocalError(
        err?.message ||
          'Não foi possível gerar o caderno completo das Folhas de Bordo da viagem.'
      );
    } finally {
      setIsExportingTripBookletPdf(false);
    }
  };

  const handleExportDayCompletePackagePdf = () => {
    if (rotasAnoAtivoCount === 0 || isExportingDayPackagePdf) {
      return;
    }
    setIsExportingDayPackagePdf(true);
    setLocalError(null);
    setBatchPdfNotice(null);
    try {
      const { doc, fileName, tripCount, totalDriverSheets } =
        buildFullDayCompletePackagePdf({
          viagens,
          rotas,
          anoLetivo: anoLetivoAtivo,
          veiculoById,
          escolaEndereco: config?.enderecoEscola || null,
        });
      const delivery = openPdfWithDownloadFallback(doc, fileName);
      setBatchPdfNotice(
        delivery === 'opened'
          ? `Pacote completo do dia (${tripCount} viagem(ns), ${totalDriverSheets} Folha(s) de Bordo) aberto em nova aba.`
          : `Pacote completo do dia baixado (${fileName}): ${tripCount} viagem(ns) e ${totalDriverSheets} Folha(s) de Bordo!`
      );
    } catch (err: any) {
      setLocalError(
        err?.message ||
          'Não foi possível gerar o Pacote Completo do Dia.'
      );
    } finally {
      setIsExportingDayPackagePdf(false);
    }
  };

  const targetVehicleOptionsGlobal = buildTargetOptions();

  return (
    <div className="space-y-5">
      {/* Seletor da Viagem e Ação Principal */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3">
          <h3 className="w-full text-base sm:text-lg font-extrabold text-slate-900 tracking-tight sm:whitespace-nowrap">
            Roteirização Automática por Viagem — Ano Letivo{' '}
            <span className="font-mono text-indigo-700">{anoLetivoAtivo}</span>
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            {rotasForTrip.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportTripFleetPdf}
                  disabled={isExportingTripPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5 text-slate-600" />
                  <span>
                    {isExportingTripPdf
                      ? 'Gerando PDF...'
                      : 'Relatório Frota / Rotas (PDF)'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleExportTripCompleteBookletPdf}
                  disabled={isExportingTripBookletPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-xs font-bold text-indigo-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-700" />
                  <span>
                    {isExportingTripBookletPdf
                      ? 'Gerando PDF...'
                      : 'Todas as Folhas de Bordo (PDF da Viagem)'}
                  </span>
                </button>
              </>
            )}

            {rotasAnoAtivoCount > 0 && (
              <button
                type="button"
                onClick={handleExportDayCompletePackagePdf}
                disabled={isExportingDayPackagePdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-xs font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileDown className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {isExportingDayPackagePdf
                    ? 'Gerando PDF...'
                    : 'Pacote Completo do Dia (Todas as Viagens)'}
                </span>
              </button>
            )}

            {rotasForTrip.some((r) => r.status !== 'confirmada') && (
              <button
                type="button"
                onClick={() => void handleClearDraftRoutes()}
                disabled={isOptimizing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Limpar Rascunhos</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleGenerateRoutes()}
              disabled={
                isOptimizing ||
                !selectedViagem ||
                !escolaValida ||
                activeVeiculos.length === 0 ||
                tripEligibility.eligible.length === 0
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Route className={`w-4 h-4 ${isOptimizing ? 'animate-spin' : ''}`} />
              <span>
                {isOptimizing
                  ? 'Calculando Rotas...'
                  : 'Gerar / Otimizar Rotas Automáticas'}
              </span>
            </button>
          </div>
        </div>

        {syncProgressNotice && (
          <div
            role="status"
            aria-live="polite"
            className="px-3.5 py-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-900 flex items-center gap-2"
          >
            <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
            <span>
              Rotas disponíveis em tela • {syncProgressNotice}
            </span>
          </div>
        )}

        {batchPdfNotice && (
          <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{batchPdfNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setBatchPdfNotice(null)}
              className="p-0.5 rounded hover:bg-emerald-100 cursor-pointer"
              aria-label="Fechar aviso de exportação"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Seletor das 5 viagens diárias */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {viagens.map((viagem) => {
            const isSelected = selectedViagem?.id === viagem.id;
            const horario = resolveDefaultTripAnchorTime(viagem);
            const summary = tripEligibilityByViagemId.get(viagem.id);
            const eligibleCount = summary ? summary.eligible.length : 0;
            const totalVinculados = summary ? summary.totalVinculadosViagem : 0;
            const ruleDescription = getTripEligibilityRuleDescription(viagem);
            return (
              <button
                key={viagem.id}
                type="button"
                onClick={() => setSelectedViagemId(viagem.id)}
                className={`text-left p-3 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                  isSelected
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50/80 border-slate-200 text-slate-800 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold truncate">{viagem.nome}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold shrink-0 ${
                        isSelected ? 'text-amber-300' : 'text-indigo-600'
                      }`}
                    >
                      {horario}
                    </span>
                  </div>
                  <div
                    className={`mt-1 text-[11px] leading-snug ${
                      isSelected ? 'text-slate-300' : 'text-slate-600'
                    }`}
                  >
                    {ruleDescription}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-current/10 text-[11px]">
                  <span
                    className={
                      isSelected ? 'text-slate-400' : 'text-slate-500'
                    }
                  >
                    {viagem.sentido === 'ida' ? 'Recolha → Escola' : 'Escola → Entrega'}
                  </span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      isSelected ? 'text-emerald-300' : 'text-slate-800'
                    }`}
                    title={`${eligibleCount} com endereço válido de ${totalVinculados} elegíveis pela regra`}
                  >
                    {totalVinculados} elegíveis
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Avisos de pré-requisitos */}
      {!escolaValida && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold">Localização da Escola não definida:</strong>{' '}
              Configure a latitude/longitude da escola no mapa antes de gerar as rotas.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('config')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            Ir para Configurações
          </button>
        </div>
      )}

      {activeVeiculos.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <Bus className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold">Nenhum veículo ativo na frota:</strong>{' '}
              Cadastre ao menos uma Van ou Ônibus ativo para distribuir os alunos.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('veiculos')}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
          >
            Cadastrar Veículos
          </button>
        </div>
      )}

      {localError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs font-semibold text-rose-800 flex items-center justify-between gap-3">
          <span>{localError}</span>
          <button
            type="button"
            onClick={() => setLocalError(null)}
            className="text-rose-600 hover:text-rose-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Indicadores operacionais da viagem selecionada */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Elegíveis na Viagem</span>
            <Users className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {tripEligibility.eligible.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              de {tripEligibility.totalVinculadosViagem} vinculados
            </span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500">
            Usa coordenada de {selectedViagem?.sentido === 'ida' ? 'Ida' : 'Volta'} ou Principal
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Sem Coordenadas</span>
            <MapPin
              className={`w-4 h-4 ${
                tripEligibility.semCoordenadas.length > 0
                  ? 'text-amber-600'
                  : 'text-slate-400'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`text-2xl font-extrabold tabular-nums ${
                tripEligibility.semCoordenadas.length > 0
                  ? 'text-amber-600'
                  : 'text-slate-900'
              }`}
            >
              {tripEligibility.semCoordenadas.length}
            </span>
            <span className="text-xs text-slate-500">fora do mapa</span>
          </div>
          {tripEligibility.semCoordenadas.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowMissingCoords((prev) => !prev)}
              className="mt-2 text-[11px] font-semibold text-amber-700 hover:text-amber-800 cursor-pointer"
            >
              {showMissingCoords ? 'Ocultar lista' : 'Ver alunos sem ponto'}
            </button>
          ) : (
            <div className="mt-2 text-[11px] text-emerald-700 font-medium">
              Todos geocodificados
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Capacidade da Frota</span>
            <Bus className="w-4 h-4 text-slate-700" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
              {capacidadeFrotaTotal}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              vagas em {activeVeiculos.length}{' '}
              {activeVeiculos.length === 1 ? 'veículo' : 'veículos'}
            </span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
            {rotasForTrip.length > 0
              ? `${totalAlocadosTrip} alocados · ${totalKmTrip.toFixed(1)} km totais`
              : 'Nenhuma rota salva ainda'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Saldo de Vagas</span>
            <CheckCircle2
              className={`w-4 h-4 ${
                saldoVagas < 0 ? 'text-rose-600' : 'text-emerald-600'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`text-2xl font-extrabold tabular-nums ${
                saldoVagas < 0
                  ? 'text-rose-600'
                  : saldoVagas === 0
                  ? 'text-amber-600'
                  : 'text-emerald-700'
              }`}
            >
              {saldoVagas > 0 ? `+${saldoVagas}` : saldoVagas}
            </span>
            <span className="text-xs text-slate-500">
              {saldoVagas < 0 ? 'excedente esperado' : 'folga na frota'}
            </span>
          </div>
          <div className="mt-2 text-[11px] text-slate-500">
            {rotasForTrip.filter((r) => r.status === 'confirmada').length} rota(s) confirmada(s)
          </div>
        </div>
      </div>

      {/* Alerta destacado de Outliers Geográficos bloqueados fora do perímetro RMC / 45 km */}
      {tripEligibility.outliersBloqueados.length > 0 && (
        <div className="bg-white border border-rose-300 rounded-xl overflow-hidden shadow-xs">
          <div className="px-4 sm:px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            <div className="flex items-start gap-2.5 text-xs text-rose-950">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-extrabold">
                  Alunos bloqueados por coordenada fora da área de cobertura (
                  {tripEligibility.outliersBloqueados.length})
                </div>
                <div className="text-[11px] text-rose-800">
                  Ex.: {tripEligibility.outliersBloqueados[0].alunoNome},{' '}
                  {tripEligibility.outliersBloqueados[0].enderecoTexto},{' '}
                  <strong className="font-mono">
                    {tripEligibility.outliersBloqueados[0].distanciaEscolaKm.toFixed(1)} km
                  </strong>{' '}
                  da escola (máx. {MAX_SCHOOL_RADIUS_KM} km / perímetro RMC). Eles não entram em nenhuma rota até a correção.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pendencias')}
              className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              Abrir Pendências de Endereço
            </button>
          </div>

          <div className="divide-y divide-rose-100 max-h-72 overflow-y-auto">
            {tripEligibility.outliersBloqueados.map((outlier) => (
              <div
                key={`${outlier.alunoId}_${outlier.origemCoordenada}`}
                className="px-4 sm:px-5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">
                      {outlier.alunoNome}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {outlier.turma} · Coord.{' '}
                      {formatOriginLabel(outlier.origemCoordenada)}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-mono font-bold text-[11px] tabular-nums">
                      {outlier.distanciaEscolaKm.toFixed(1)} km da escola
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700 truncate">
                    {outlier.enderecoTexto}{' '}
                    <span className="font-mono text-slate-500">
                      ({outlier.lat.toFixed(5)}, {outlier.lng.toFixed(5)})
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setOutlierMapTarget(outlier)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Corrigir no Mapa</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendOutlierToPendencias(outlier)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                  >
                    Devolver p/ Pendências
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Lista opcional de alunos sem coordenadas */}
      {showMissingCoords && tripEligibility.semCoordenadas.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-amber-900 uppercase tracking-wide">
              Alunos vinculados à viagem sem coordenadas válidas ({tripEligibility.semCoordenadas.length})
            </h4>
            <button
              type="button"
              onClick={() => onNavigate('pendencias')}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-700 cursor-pointer whitespace-nowrap"
            >
              Corrigir em Pendências de Endereço
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {tripEligibility.semCoordenadas.map((item) => (
              <div
                key={item.alunoId}
                className="px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-200/80"
              >
                <div className="font-semibold text-slate-900 truncate">
                  {item.alunoNome}
                </div>
                <div className="text-[11px] text-slate-600">
                  {item.turma} · {item.motivo}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mapa Interativo e Filtro por Veículo */}
      {rotasForTrip.length > 0 && (
        <div className="space-y-3">
          {googleQuotaExceeded && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl text-amber-900 px-4 py-2.5 text-xs md:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm">
              <span>
                Google Maps Platform quota reached. If you are the app owner,
                visit{' '}
                <a
                  href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-amber-950 hover:text-amber-800"
                >
                  maps developer site
                </a>{' '}
                for instructions to update your account.
              </span>
              {effectiveMapProvider === 'google' && (
                <button
                  type="button"
                  onClick={() => handleSelectMapProvider('osm')}
                  className="px-2.5 py-1 rounded-md bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 shrink-0 cursor-pointer"
                >
                  Usar OpenStreetMap
                </button>
              )}
            </div>
          )}

          {googleAuthFallbackReason && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-700 flex items-center justify-between gap-2">
              <span>
                <strong>Fallback automático para OpenStreetMap:</strong>{' '}
                {googleAuthFallbackReason}
              </span>
              <button
                type="button"
                onClick={() => setGoogleAuthFallbackReason(null)}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 shrink-0 cursor-pointer"
              >
                Tentar Google Maps
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-800">
                Mapa Interativo de Rotas — {selectedViagem?.nome}
              </span>
              {!hasGoogleMapsKey && (
                <span className="text-[11px] text-slate-500">
                  (Google Maps indisponível sem chave configurada; exibindo
                  OpenStreetMap)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {/* Seletor segmentado de provedor de mapa */}
              <div
                role="group"
                aria-label="Provedor de mapa"
                className="inline-flex items-center rounded-lg border border-slate-300 bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  disabled={!hasGoogleMapsKey}
                  onClick={() => handleSelectMapProvider('google')}
                  title={
                    hasGoogleMapsKey
                      ? 'Exibir mapa interativo via Google Maps Platform'
                      : 'Configure VITE_GOOGLE_MAPS_API_KEY para ativar o Google Maps'
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    !hasGoogleMapsKey
                      ? 'text-slate-400 cursor-not-allowed'
                      : effectiveMapProvider === 'google'
                      ? 'bg-white text-indigo-700 shadow-sm cursor-pointer'
                      : 'text-slate-600 hover:text-slate-900 cursor-pointer'
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5" />
                  <span>Google Maps</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectMapProvider('osm')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    effectiveMapProvider === 'osm'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>OpenStreetMap (Leaflet)</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="filtro-veiculo-mapa"
                  className="font-semibold text-slate-600 whitespace-nowrap"
                >
                  Exibir veículo:
                </label>
                <select
                  id="filtro-veiculo-mapa"
                  value={selectedVeiculoId}
                  onChange={(e) => setSelectedVeiculoId(e.target.value)}
                  className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800 font-semibold"
                >
                  <option value="todos">
                    Todos os veículos ({rotasForTrip.length})
                  </option>
                  {rotasForTrip.map((r) => {
                    const fleet = resolveRotaFleetDisplay(r);
                    return (
                      <option key={r.veiculoId} value={r.veiculoId}>
                        {fleet.identificacao}
                        {fleet.placa !== '—' ? ` · ${fleet.placa}` : ''} ·{' '}
                        {fleet.motorista} ({r.totalAlunos}/{fleet.capacidade})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          </div>

          {effectiveMapProvider === 'google' ? (
            <TransporteGoogleMap
              apiKey={GOOGLE_MAPS_CLIENT_KEY}
              rotas={rotasForTrip}
              selectedVeiculoId={selectedVeiculoId}
              escola={{
                lat: config?.lat ?? null,
                lng: config?.lng ?? null,
                endereco: config?.enderecoEscola,
              }}
              onSelectVeiculo={setSelectedVeiculoId}
              onAuthFailure={(reason) => {
                setGoogleAuthFallbackReason(reason);
              }}
              onQuotaExceeded={() => {
                setGoogleQuotaExceeded(true);
              }}
            />
          ) : (
            <TransporteRoteirizacaoMap
              rotas={rotasForTrip}
              selectedVeiculoId={selectedVeiculoId}
              escola={{
                lat: config?.lat ?? null,
                lng: config?.lng ?? null,
                endereco: config?.enderecoEscola,
              }}
              routePathsById={routePathsById}
              onSelectVeiculo={setSelectedVeiculoId}
            />
          )}
        </div>
      )}

      {/* Alunos Excedentes sem vaga */}
      {rotasForTrip.length > 0 && excedentesReais.length > 0 && (
        <div className="bg-white border border-rose-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                Alunos Excedentes Não Alocados ({excedentesReais.length}) — Capacidade da frota ativa esgotada
              </span>
            </div>
            <span className="text-[11px] text-rose-700">
              Cadastre um novo veículo em Veículos e Condutores ou aloque em veículo com vaga livre
            </span>
          </div>

          <div className="divide-y divide-rose-100">
            {excedentesReais.map((item) => (
              <div
                key={item.aluno.id}
                className="px-4 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900">
                    {item.aluno.nome}{' '}
                    <span className="font-normal text-slate-500">· {item.aluno.turma}</span>
                  </div>
                  <div className="text-[11px] text-slate-600 truncate">
                    {item.enderecoTexto}
                  </div>
                </div>

                {targetVehicleOptionsGlobal.length > 0 ? (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) {
                        void handleAllocateExcessStudent(item, val);
                        e.target.value = '';
                      }
                    }}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold text-slate-700 shrink-0"
                  >
                    <option value="">Alocar em veículo...</option>
                    {targetVehicleOptionsGlobal.map((opt) => (
                      <option key={opt.veiculoId} value={opt.veiculoId}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] font-semibold text-rose-700 shrink-0">
                    Sem vagas livres na frota
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Lista vazia antes da primeira geração */}
      {rotasForTrip.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <Route className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-slate-800">
            Nenhuma rota gerada para {selectedViagem?.nome || 'esta viagem'} ({anoLetivoAtivo})
          </div>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            Clique em <strong>Gerar / Otimizar Rotas Automáticas</strong> acima para distribuir os{' '}
            <strong className="font-mono">{tripEligibility.eligible.length}</strong> alunos elegíveis entre os veículos ativos da frota.
          </p>
        </div>
      ) : (
        /* Cartões por Veículo com Paradas Sequenciadas */
        <div className="space-y-4">
          {rotasForTrip
            .filter(
              (r) => selectedVeiculoId === 'todos' || r.veiculoId === selectedVeiculoId
            )
            .map((rota) => {
              const locked = rota.status === 'confirmada';
              const transferOptions = buildTargetOptions(rota.veiculoId);
              const fleet = resolveRotaFleetDisplay(rota);

              return (
                <div
                  key={rota.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  {/* Cabeçalho do Cartão da Rota */}
                  <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: rota.corHex }}
                        />
                        <span className="text-sm font-extrabold text-slate-900">
                          {fleet.identificacao}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200/80 text-slate-800 font-mono text-[11px] font-bold">
                          Placa: {fleet.placa}
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {rota.veiculoTipo}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                            locked
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {locked ? (
                            <>
                              <Lock className="w-3 h-3" />
                              <span>Confirmada (Travada)</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3 h-3" />
                              <span>Rascunho Editável</span>
                            </>
                          )}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span>
                          Motorista:{' '}
                          <strong className="text-slate-800">{fleet.motorista}</strong>
                          {rota.condutorTelefone ? ` (${rota.condutorTelefone})` : ''}
                        </span>
                        <span>
                          Capacidade:{' '}
                          <strong className="font-mono text-slate-800">
                            {fleet.capacidade} lugares
                          </strong>
                        </span>
                        {rota.monitorNome && (
                          <span>
                            Monitor:{' '}
                            <strong className="text-slate-800">{rota.monitorNome}</strong>
                            {rota.monitorTelefone ? ` (${rota.monitorTelefone})` : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Métricas + Botões de Ação */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="flex items-center gap-3 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono tabular-nums text-slate-800">
                        <span title="Ocupação / Capacidade">
                          <strong>{rota.totalAlunos}</strong>/{fleet.capacidade} lug.
                        </span>
                        <span className="text-slate-300">|</span>
                        <span title="Distância total estimada">
                          {rota.distanciaTotalKm.toFixed(1)} km
                        </span>
                        <span className="text-slate-300">|</span>
                        <span className="inline-flex items-center gap-1" title="Janela de horário">
                          <Clock className="w-3 h-3 text-slate-500" />
                          {rota.horarioSaidaPrevisto} → {rota.horarioChegadaPrevisto} (
                          {rota.tempoEstimadoMin} min)
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleToggleLockRoute(rota)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                          locked
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {locked ? (
                          <>
                            <Unlock className="w-3.5 h-3.5" />
                            <span>Destravar</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            <span>Confirmar Rota</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setManifestActionNotice(null);
                          setManifestModalRota(rota);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Folha de Bordo</span>
                      </button>

                      <button
                        type="button"
                        disabled={exportingPdfRotaId === rota.id}
                        onClick={() => handleExportManifestPdf(rota)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>
                          {exportingPdfRotaId === rota.id ? 'Gerando...' : 'PDF'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Tabela de Paradas Sequenciadas */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          <th className="py-2 px-3 w-16">Ordem</th>
                          <th className="py-2 px-3 w-20">Horário</th>
                          <th className="py-2 px-3">Aluno / Turma</th>
                          <th className="py-2 px-3">Endereço da Parada</th>
                          <th className="py-2 px-3 text-right w-24">Trecho</th>
                          <th className="py-2 px-3 text-right w-56">Ajuste Manual</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {rota.paradas.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-500">
                              Nenhum aluno alocado neste veículo no momento.
                            </td>
                          </tr>
                        ) : (
                          rota.paradas.map((parada, idx) => (
                            <tr
                              key={parada.alunoId}
                              draggable={!locked}
                              onDragStart={() =>
                                setDragState({ rotaId: rota.id, fromIdx: idx })
                              }
                              onDragOver={(e) => {
                                if (!locked && dragState?.rotaId === rota.id) {
                                  e.preventDefault();
                                }
                              }}
                              onDrop={() => {
                                if (
                                  !locked &&
                                  dragState &&
                                  dragState.rotaId === rota.id
                                ) {
                                  void handleReorderStop(
                                    rota,
                                    dragState.fromIdx,
                                    idx
                                  );
                                }
                                setDragState(null);
                              }}
                              onDragEnd={() => setDragState(null)}
                              className={`hover:bg-slate-50/80 transition-colors ${
                                dragState?.rotaId === rota.id &&
                                dragState.fromIdx === idx
                                  ? 'opacity-50 bg-indigo-50/50'
                                  : ''
                              }`}
                            >
                              <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-slate-800">
                                <div className="inline-flex items-center gap-1.5">
                                  {!locked && (
                                    <GripVertical
                                      className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span
                                    className="w-5 h-5 rounded-full text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0"
                                    style={{ backgroundColor: rota.corHex }}
                                  >
                                    {parada.ordem}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-700">
                                {parada.horarioPrevisto}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-slate-900">
                                    {parada.alunoNome}
                                  </span>
                                  {rota.sentido === 'volta' &&
                                    parada.manteveVeiculoIda === true && (
                                      <span
                                        title={
                                          parada.idaCondutorNome
                                            ? `Condutor na Ida: ${parada.idaCondutorNome}`
                                            : 'Manteve o mesmo veículo/condutor da Ida'
                                        }
                                        className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold whitespace-nowrap"
                                      >
                                        Mesmo condutor/van da Ida
                                      </span>
                                    )}
                                  {rota.sentido === 'volta' &&
                                    parada.manteveVeiculoIda === false &&
                                    parada.idaVeiculoIdentificacao && (
                                      <span
                                        title={`Veículo original na Ida: ${parada.idaVeiculoIdentificacao}${
                                          parada.idaCondutorNome
                                            ? ` (${parada.idaCondutorNome})`
                                            : ''
                                        }`}
                                        className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold whitespace-nowrap"
                                      >
                                        Realocado (Ida: {parada.idaVeiculoIdentificacao}
                                        {parada.motivoRealocacaoVolta
                                          ? ` · ${parada.motivoRealocacaoVolta}`
                                          : ''}
                                        )
                                      </span>
                                    )}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {parada.turma}
                                  {parada.responsavelTelefone
                                    ? ` · Resp: ${parada.responsavelTelefone}`
                                    : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="text-slate-800">{parada.enderecoTexto}</div>
                                <div className="text-[11px] text-slate-500">
                                  Coord. {formatOriginLabel(parada.origemCoordenada)}
                                  {parada.bairro ? ` · ${parada.bairro}` : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                                {parada.distanciaAnteriorKm.toFixed(2)} km
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {locked ? (
                                  <span className="text-[11px] text-slate-400 italic">
                                    Travada
                                  </span>
                                ) : (
                                  <div className="inline-flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() =>
                                        void handleReorderStop(rota, idx, idx - 1)
                                      }
                                      className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                      title="Subir parada"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5 text-slate-700" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === rota.paradas.length - 1}
                                      onClick={() =>
                                        void handleReorderStop(rota, idx, idx + 1)
                                      }
                                      className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                      title="Descer parada"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5 text-slate-700" />
                                    </button>
                                    {transferOptions.length > 0 && (
                                      <select
                                        defaultValue=""
                                        aria-label={`Transferir ${parada.alunoNome}`}
                                        onChange={(e) => {
                                          const targetId = e.target.value;
                                          if (targetId) {
                                            void handleTransferStudent(
                                              rota,
                                              parada.alunoId,
                                              targetId
                                            );
                                            e.target.value = '';
                                          }
                                        }}
                                        className="px-2 py-1 border border-slate-200 rounded bg-white text-[11px] font-semibold text-slate-700 max-w-[140px]"
                                      >
                                        <option value="">Transferir...</option>
                                        {transferOptions.map((opt) => (
                                          <option key={opt.veiculoId} value={opt.veiculoId}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* Modal de Visualização / Impressão da Folha de Bordo via Blob PDF */}
      {manifestModalRota && (() => {
        const modalFleet = resolveRotaFleetDisplay(manifestModalRota);
        return (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm sm:text-base font-bold truncate">
                  Folha de Bordo — {modalFleet.identificacao} · Placa {modalFleet.placa}
                </h4>
                <p className="text-xs text-slate-300 truncate">
                  Motorista: {modalFleet.motorista} · Capacidade / Ocupação: {modalFleet.capacidade}/{manifestModalRota.totalAlunos} lugares · {manifestModalRota.viagemNome} · Ano Letivo {manifestModalRota.anoLetivo}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={
                    exportingPdfRotaId === manifestModalRota.id || isPrintingManifest
                  }
                  onClick={() => handleExportManifestPdf(manifestModalRota)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>
                    {exportingPdfRotaId === manifestModalRota.id
                      ? 'Gerando...'
                      : 'Baixar PDF'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={
                    isPrintingManifest || exportingPdfRotaId === manifestModalRota.id
                  }
                  onClick={() => handlePrintManifest(manifestModalRota)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-60 text-xs font-bold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{isPrintingManifest ? 'Gerando PDF...' : 'Imprimir'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManifestActionNotice(null);
                    setManifestModalRota(null);
                  }}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Fechar folha de bordo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {manifestActionNotice && (
              <div
                className={`px-5 py-2.5 border-b text-xs font-semibold flex items-center justify-between gap-2 ${
                  manifestActionNotice.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <span>{manifestActionNotice.text}</span>
                <button
                  type="button"
                  onClick={() => setManifestActionNotice(null)}
                  className="p-0.5 rounded hover:bg-black/5 cursor-pointer"
                  aria-label="Fechar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-800">
              <div className="border-b border-slate-200 pb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-base font-extrabold text-slate-900">
                    Manifesto de Rota — {modalFleet.identificacao} ({manifestModalRota.veiculoTipo})
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      <strong>Carro (Prefixo):</strong>{' '}
                      <span className="font-mono">{modalFleet.prefixo || modalFleet.identificacao}</span>
                    </span>
                    <span>
                      <strong>Placa:</strong>{' '}
                      <span className="font-mono">{modalFleet.placa}</span>
                    </span>
                    <span>
                      <strong>Motorista:</strong> {modalFleet.motorista}
                      {manifestModalRota.condutorTelefone
                        ? ` (${manifestModalRota.condutorTelefone})`
                        : ''}
                    </span>
                    <span>
                      <strong>Capacidade / Ocupação:</strong>{' '}
                      <span className="font-mono">
                        {modalFleet.capacidade}/{manifestModalRota.totalAlunos} lugares
                      </span>
                    </span>
                  </div>
                  <div>
                    <strong>Viagem:</strong> {manifestModalRota.viagemNome} (
                    {manifestModalRota.sentido === 'ida' ? 'Ida — Recolha' : 'Volta — Entrega'}) ·{' '}
                    <strong>Ano Letivo:</strong>{' '}
                    <span className="font-mono">{manifestModalRota.anoLetivo}</span> ·{' '}
                    <strong>Data:</strong> ____/____/______
                  </div>
                  <div>
                    <strong>Colégio:</strong>{' '}
                    {manifestModalRota.escolaEndereco ||
                      `${manifestModalRota.escolaLat}, ${manifestModalRota.escolaLng}`}
                  </div>
                </div>
                <div className="text-left sm:text-right font-mono tabular-nums space-y-1 shrink-0">
                  <div>
                    <strong>Janela:</strong> {manifestModalRota.horarioSaidaPrevisto} →{' '}
                    {manifestModalRota.horarioChegadaPrevisto}
                  </div>
                  <div>
                    <strong>Capacidade / Ocupação:</strong> {modalFleet.capacidade}/
                    {manifestModalRota.totalAlunos} lugares
                  </div>
                  <div>
                    <strong>Percurso:</strong>{' '}
                    {manifestModalRota.distanciaTotalKm.toFixed(1)} km ·{' '}
                    {manifestModalRota.tempoEstimadoMin} min
                  </div>
                </div>
              </div>

              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-300 text-[11px] uppercase tracking-wide text-slate-600">
                    <th className="py-2 px-2 w-10">#</th>
                    <th className="py-2 px-2 w-16">Horário</th>
                    <th className="py-2 px-2">Aluno</th>
                    <th className="py-2 px-2">Turma</th>
                    <th className="py-2 px-2">Endereço da Parada</th>
                    <th className="py-2 px-2">Responsável / Contato</th>
                    <th className="py-2 px-2 w-16 text-center">Embarque</th>
                    <th className="py-2 px-2 w-16 text-center">Desemb.</th>
                    <th className="py-2 px-2 w-14 text-center">Falta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {manifestModalRota.paradas.map((p) => (
                    <tr key={p.alunoId}>
                      <td className="py-2 px-2 font-mono font-bold">{p.ordem}</td>
                      <td className="py-2 px-2 font-mono">{p.horarioPrevisto}</td>
                      <td className="py-2 px-2 font-semibold text-slate-900">
                        {p.alunoNome}
                      </td>
                      <td className="py-2 px-2">{p.turma}</td>
                      <td className="py-2 px-2">
                        {p.enderecoTexto}{' '}
                        <span className="text-[10px] text-slate-500">
                          ({formatOriginLabel(p.origemCoordenada)})
                        </span>
                      </td>
                      <td className="py-2 px-2">
                        {p.responsavelNome || '—'}
                        {p.responsavelTelefone ? ` (${p.responsavelTelefone})` : ''}
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-slate-400">
                        [ &nbsp; ]
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-slate-400">
                        [ &nbsp; ]
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-slate-400">
                        [ &nbsp; ]
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="pt-8 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-10 text-[11px] text-slate-600">
                <div className="text-center">
                  <div className="font-extrabold text-sm text-slate-900 uppercase tracking-wide pb-1.5">
                    {modalFleet.motorista}
                  </div>
                  <div className="pt-2 border-t border-slate-400 font-medium">
                    Assinatura do Motorista
                  </div>
                </div>
                <div className="text-center flex flex-col justify-end">
                  <div className="pb-1.5 text-transparent select-none" aria-hidden="true">
                    .
                  </div>
                  <div className="pt-2 border-t border-slate-400 font-medium">
                    Coordenador de Transporte Escolar
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        );
      })()}
      {/* Modal de ajuste no mapa para coordenada bloqueada fora da RMC */}
      <TransporteLeafletMapModal
        isOpen={Boolean(outlierMapTarget)}
        title={
          outlierMapTarget
            ? `Corrigir Coordenada Fora da RMC — ${outlierMapTarget.alunoNome}`
            : 'Corrigir no Mapa'
        }
        subtitle={
          outlierMapTarget
            ? `Ponto atual a ${outlierMapTarget.distanciaEscolaKm.toFixed(1)} km da escola (${formatOriginLabel(
                outlierMapTarget.origemCoordenada
              )}): ${outlierMapTarget.enderecoTexto}`
            : ''
        }
        defaultSearchQuery={
          outlierMapTarget
            ? (() => {
                const end = enderecoByAlunoId.get(outlierMapTarget.alunoId);
                return end && outlierMapTarget.origemCoordenada === 'principal'
                  ? formatMainAddressText(end)
                  : outlierMapTarget.enderecoTexto;
              })()
            : ''
        }
        currentUser={currentUser}
        initialLat={null}
        initialLng={null}
        schoolLat={config?.lat ?? null}
        schoolLng={config?.lng ?? null}
        isSaving={isSavingOutlierPin}
        siblingSuggestions={outlierSiblingSuggestions}
        batchSiblings={outlierBatchSiblings}
        onConfirm={handleConfirmOutlierPin}
        onClose={() => setOutlierMapTarget(null)}
      />
    </div>
  );
};
