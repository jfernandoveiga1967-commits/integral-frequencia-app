import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type jsPDF from 'jspdf';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bus,
  CheckCircle2,
  Clock,
  Edit2,
  FileDown,
  Globe,
  GripVertical,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  Printer,
  Route,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import { ConfirmedActionOptions } from '../../../hooks/useConfirmedAction';
import {
  formatTransporteVeiculoTipoLabel,
  isMicroOnibusTipo,
  normalizeTransporteVeiculoTipo,
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteRota,
  TransporteRotaOutlier,
  TransporteRotaParada,
  TransporteRoteirizacaoModo,
  TransporteVeiculo,
  TransporteVeiculoTipo,
  TransporteViagem,
} from '../types';
import {
  EligibleTripStudent,
  MAX_SCHOOL_RADIUS_KM,
  MergedSobeDesceStop,
  ROUTE_VEHICLE_COLORS,
  SOBE_DESCE_MAX_DURATION_MIN,
  buildIdaOriginMapForYear,
  extractEligibleStudentsForTrip,
  isValidCoordPair,
  mergeSobeDesceParadasForDisplay,
  optimizeStopsSequenceForDriver,
  recalculateRouteMetrics,
  recalculateSobeDesceRoutePair,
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
  classifyReturnTripKind,
  evaluateStudentTripEligibility,
  findSobeDescePartnerTrip,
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
  createLandscapeA4PdfWithAutoTable,
  resolveRotaFleetDisplay as resolveFleetDisplayForRota,
} from '../utils/manifestPdfGenerator';
import { TransporteLoadingCollections, TransporteSubTab } from './TransporteDashboard';
import { TransportePorCondutorPanel } from './TransportePorCondutorPanel';

const TransporteRoteirizacaoMap = React.lazy(() =>
  import('./TransporteRoteirizacaoMap').then((m) => ({
    default: m.TransporteRoteirizacaoMap,
  }))
);
const TransporteGoogleMap = React.lazy(() =>
  import('./TransporteGoogleMap').then((m) => ({
    default: m.TransporteGoogleMap,
  }))
);
const TransporteLeafletMapModal = React.lazy(() =>
  import('./TransporteLeafletMapModal').then((m) => ({
    default: m.TransporteLeafletMapModal,
  }))
);

type RoteirizacaoMapProvider = 'google' | 'osm';

const MAP_PROVIDER_STORAGE_KEY = 'transporte_roteirizacao_map_provider';
const ROUTING_MODE_STORAGE_KEY = 'transporte_roteirizacao_modo';
const GOOGLE_MAPS_CLIENT_KEY = String(
  import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
).trim();

function readInitialRoutingMode(): TransporteRoteirizacaoModo {
  if (typeof window === 'undefined') return 'radial';
  try {
    const saved = window.localStorage.getItem(ROUTING_MODE_STORAGE_KEY);
    if (saved === 'regional_circular') return 'regional_circular';
    if (saved === 'por_condutor') return 'por_condutor';
  } catch {
    // ignore storage failures
  }
  return 'radial';
}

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
  loadingCollections?: TransporteLoadingCollections;
  isLoadingRotas?: boolean;
  onEnsureTripRotasLoaded?: (viagemId: string) => Promise<TransporteRota[]>;
  onEnsureIdaRotasLoaded?: () => Promise<TransporteRota[]>;
  onEnsureAllRotasLoaded?: () => Promise<TransporteRota[]>;
}

function formatOriginLabel(origem: TransporteRotaParada['origemCoordenada']): string {
  if (origem === 'ida') return 'Ida';
  if (origem === 'volta') return 'Volta';
  return 'Principal';
}

interface TargetVehicleOption {
  veiculoId: string;
  label: string;
  freeSeats: number;
  existingRota: TransporteRota | null;
  veiculo: TransporteVeiculo | null;
}

interface RotaCardItemProps {
  rota: TransporteRota;
  partnerRota?: TransporteRota | null;
  fleet: ReturnType<typeof resolveFleetDisplayForRota>;
  transferOptions: TargetVehicleOption[];
  exportingPdfRotaId: string | null;
  onToggleLockRoute: (rota: TransporteRota) => void;
  onEditRouteMeta: (rota: TransporteRota) => void;
  onOpenManifestModal: (rota: TransporteRota) => void;
  onExportManifestPdf: (rota: TransporteRota) => void;
  onReorderStop: (rota: TransporteRota, fromIdx: number, toIdx: number) => void;
  onReorderSobeDesce: (
    voltaRota: TransporteRota,
    idaRota: TransporteRota,
    orderedStops: MergedSobeDesceStop[]
  ) => void;
  onTransferStudent: (
    sourceRota: TransporteRota,
    alunoId: string,
    targetVeiculoId: string
  ) => void;
}

const RotaCardItem = React.memo<RotaCardItemProps>(
  ({
    rota,
    partnerRota,
    fleet,
    transferOptions,
    exportingPdfRotaId,
    onToggleLockRoute,
    onEditRouteMeta,
    onOpenManifestModal,
    onExportManifestPdf,
    onReorderStop,
    onReorderSobeDesce,
    onTransferStudent,
  }) => {
    const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
    const [visibleStopsCount, setVisibleStopsCount] = useState<number>(30);
    const [activeTransferAlunoId, setActiveTransferAlunoId] = useState<string | null>(
      null
    );

    const sobeDesceTimeline = useMemo(() => {
      if (rota.sobeDesceAtivo && partnerRota && partnerRota.paradas.length > 0) {
        return mergeSobeDesceParadasForDisplay(rota, partnerRota);
      }
      return null;
    }, [rota, partnerRota]);

    const locked = rota.status === 'confirmada';
    const partnerLocked = Boolean(partnerRota && partnerRota.status === 'confirmada');
    const canReorderCombined = Boolean(sobeDesceTimeline && !locked && !partnerLocked);

    const totalStopsCount = sobeDesceTimeline
      ? sobeDesceTimeline.paradas.length
      : rota.paradas.length;

    const visibleParadas = useMemo(() => {
      if (sobeDesceTimeline) {
        return sobeDesceTimeline.paradas.slice(0, visibleStopsCount);
      }
      return rota.paradas.slice(0, visibleStopsCount);
    }, [sobeDesceTimeline, rota.paradas, visibleStopsCount]);

    const handleMoveRow = (fromIdx: number, toIdx: number) => {
      if (sobeDesceTimeline && partnerRota) {
        if (!canReorderCombined) return;
        const nextStops = [...sobeDesceTimeline.paradas];
        if (
          fromIdx === toIdx ||
          fromIdx < 0 ||
          toIdx < 0 ||
          fromIdx >= nextStops.length ||
          toIdx >= nextStops.length
        ) {
          return;
        }
        const [moved] = nextStops.splice(fromIdx, 1);
        nextStops.splice(toIdx, 0, moved);
        const voltaRota = rota.sentido === 'volta' ? rota : partnerRota;
        const idaRota = rota.sentido === 'ida' ? rota : partnerRota;
        onReorderSobeDesce(voltaRota, idaRota, nextStops);
        return;
      }
      onReorderStop(rota, fromIdx, toIdx);
    };

    return (
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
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
              {rota.usaVeiculoReserva && (
                <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold">
                  Veículo Reserva
                </span>
              )}
              {rota.modoRoteirizacao === 'regional_circular' && (
                <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-semibold">
                  Por Região · Circular
                </span>
              )}
              {rota.modoRoteirizacao === 'por_condutor' && (
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                  Por Condutor
                </span>
              )}
              {sobeDesceTimeline && (
                <span
                  className="px-2 py-0.5 rounded bg-cyan-50 text-cyan-900 border border-cyan-200 text-[11px] font-bold"
                  title="Circuito integrado Sobe-Desce 12:00/13:00 respeitando a lotação instantânea do veículo"
                >
                  Sobe-Desce 12h/13h · Pico {sobeDesceTimeline.peakOnboard}/{fleet.capacidade} ({sobeDesceTimeline.totalDesembarques}↓ / {sobeDesceTimeline.totalEmbarques}↑)
                </span>
              )}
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
                Região:{' '}
                <strong className={fleet.regiao ? 'text-indigo-800' : 'text-slate-400 font-normal'}>
                  {fleet.regiao || 'Não definida'}
                </strong>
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
                {sobeDesceTimeline ? ` (pico ${sobeDesceTimeline.peakOnboard})` : ''}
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
              onClick={() => onEditRouteMeta(rota)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50/70 hover:bg-indigo-100 text-xs font-semibold text-indigo-800 cursor-pointer whitespace-nowrap shrink-0"
              title="Editar Região, Condutor ou Veículo desta rota"
            >
              <Edit2 className="w-3.5 h-3.5" />
              <span>Editar Condutor / Veículo / Região</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleLockRoute(rota)}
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
              onClick={() => onOpenManifestModal(rota)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Folha de Bordo</span>
            </button>

            <button
              type="button"
              disabled={exportingPdfRotaId === rota.id}
              onClick={() => onExportManifestPdf(rota)}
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
                <th className="py-2 px-3 w-24">Horário</th>
                <th className="py-2 px-3">Aluno / Turma</th>
                <th className="py-2 px-3">Endereço da Parada</th>
                <th className="py-2 px-3 text-right w-24">Trecho</th>
                <th className="py-2 px-3 text-right w-56">Ajuste Manual</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {totalStopsCount === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500">
                    Nenhum aluno alocado neste veículo no momento.
                  </td>
                </tr>
              ) : (
                visibleParadas.map((parada, idx) => {
                  const mergedStop = sobeDesceTimeline
                    ? (parada as MergedSobeDesceStop)
                    : null;
                  const canDrag = sobeDesceTimeline ? canReorderCombined : !locked;
                  const canTransferStop =
                    !locked &&
                    transferOptions.length > 0 &&
                    (!mergedStop || mergedStop.origemRotaId === rota.id);
                  const rowKey = mergedStop
                    ? `${mergedStop.origemRotaId}_${mergedStop.alunoId}_${idx}`
                    : parada.alunoId;

                  return (
                    <tr
                      key={rowKey}
                      draggable={canDrag}
                      onDragStart={() => setDragFromIdx(idx)}
                      onDragOver={(e) => {
                        if (canDrag && dragFromIdx !== null) {
                          e.preventDefault();
                        }
                      }}
                      onDrop={() => {
                        if (canDrag && dragFromIdx !== null) {
                          handleMoveRow(dragFromIdx, idx);
                        }
                        setDragFromIdx(null);
                      }}
                      onDragEnd={() => setDragFromIdx(null)}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        dragFromIdx === idx ? 'opacity-50 bg-indigo-50/50' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-slate-800">
                        <div className="inline-flex items-center gap-1.5">
                          {canDrag && (
                            <GripVertical
                              className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0"
                              aria-hidden="true"
                            />
                          )}
                          <span
                            className="w-5 h-5 rounded-full text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0"
                            style={{ backgroundColor: rota.corHex }}
                          >
                            {mergedStop ? mergedStop.sobeDesceOrdem ?? idx + 1 : parada.ordem}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-700">
                        <div>{parada.horarioPrevisto}</div>
                        {mergedStop && (
                          <div className="text-[10px] font-medium text-cyan-800">
                            Lot.: {mergedStop.lotacaoAposEfetiva}/{fleet.capacidade}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">
                            {parada.alunoNome}
                          </span>
                          {mergedStop && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border whitespace-nowrap ${
                                mergedStop.acaoEfetiva === 'desembarque'
                                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              }`}
                            >
                              {mergedStop.acaoEfetiva === 'desembarque'
                                ? 'DESCE · Entrega 12h'
                                : 'SOBE · Retira 13h'}
                            </span>
                          )}
                          {(mergedStop ? mergedStop.origemSentido : rota.sentido) === 'volta' &&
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
                          {(mergedStop ? mergedStop.origemSentido : rota.sentido) === 'volta' &&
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
                            {canDrag && (
                              <>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveRow(idx, idx - 1)}
                                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                  title="Subir parada"
                                >
                                  <ArrowUp className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === totalStopsCount - 1}
                                  onClick={() => handleMoveRow(idx, idx + 1)}
                                  className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                  title="Descer parada"
                                >
                                  <ArrowDown className="w-3.5 h-3.5 text-slate-700" />
                                </button>
                              </>
                            )}
                            {canTransferStop &&
                              (activeTransferAlunoId === parada.alunoId ? (
                                <select
                                  autoFocus
                                  defaultValue=""
                                  aria-label={`Transferir ${parada.alunoNome}`}
                                  onBlur={() => setActiveTransferAlunoId(null)}
                                  onChange={(e) => {
                                    const targetId = e.target.value;
                                    setActiveTransferAlunoId(null);
                                    if (targetId) {
                                      onTransferStudent(rota, parada.alunoId, targetId);
                                    }
                                  }}
                                  className="px-2 py-1 border border-indigo-400 rounded bg-white text-[11px] font-semibold text-slate-700 max-w-[140px]"
                                >
                                  <option value="">Transferir...</option>
                                  {transferOptions.map((opt) => (
                                    <option key={opt.veiculoId} value={opt.veiculoId}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setActiveTransferAlunoId(parada.alunoId)}
                                  className="px-2 py-1 border border-slate-200 rounded bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                                >
                                  Transferir...
                                </button>
                              ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {visibleParadas.length < totalStopsCount && (
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-600 tabular-nums">
                Mostrando {visibleParadas.length} de {totalStopsCount} paradas
              </span>
              <button
                type="button"
                onClick={() => setVisibleStopsCount((prev) => prev + 30)}
                className="px-3 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
              >
                Mostrar mais (+{Math.min(30, totalStopsCount - visibleParadas.length)})
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
);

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
  loadingCollections,
  isLoadingRotas,
  onEnsureTripRotasLoaded,
  onEnsureIdaRotasLoaded,
  onEnsureAllRotasLoaded,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);

  const [selectedViagemId, setSelectedViagemId] = useState<string>(
    () => viagens[0]?.id || ''
  );
  const [selectedVeiculoId, setSelectedVeiculoId] = useState<string>('todos');
  const [, startFilterTransition] = useTransition();
  const deferredViagemId = useDeferredValue(selectedViagemId);
  const deferredVeiculoId = useDeferredValue(selectedVeiculoId);

  const [visibleRouteCardsCount, setVisibleRouteCardsCount] = useState<number>(10);
  const [outliersVisibleCount, setOutliersVisibleCount] = useState<number>(30);
  const [missingCoordsVisibleCount, setMissingCoordsVisibleCount] = useState<number>(30);
  const [excedentesVisibleCount, setExcedentesVisibleCount] = useState<number>(30);
  const [activeExcessTransferId, setActiveExcessTransferId] = useState<string | null>(null);

  const [routingMode, setRoutingMode] = useState<TransporteRoteirizacaoModo>(
    () => readInitialRoutingMode()
  );
  const [selectedDriverVeiculoId, setSelectedDriverVeiculoId] = useState<string | null>(
    null
  );
  const [isSavingDriverRoute, setIsSavingDriverRoute] = useState<boolean>(false);
  const [editMetaRotaForm, setEditMetaRotaForm] = useState<{
    rota: TransporteRota;
    regiaoRota: string;
    condutorNome: string;
    condutorTelefone: string;
    veiculoPrefixo: string;
    veiculoIdentificacao: string;
    veiculoPlaca: string;
    veiculoTipo: TransporteVeiculoTipo;
    veiculoCapacidade: number;
  } | null>(null);
  const [isSavingMeta, setIsSavingMeta] = useState<boolean>(false);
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
  const [ruleFeedbackNotice, setRuleFeedbackNotice] = useState<string | null>(null);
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
  const [routePathsBySig, setRoutePathsBySig] = useState<
    Record<string, Array<[number, number]>>
  >({});
  const [outlierMapTarget, setOutlierMapTarget] =
    useState<TransporteRotaOutlier | null>(null);
  const [isSavingOutlierPin, setIsSavingOutlierPin] = useState<boolean>(false);

  const handleSelectRoutingMode = useCallback(
    (mode: TransporteRoteirizacaoModo) => {
      setRoutingMode(mode);
      try {
        window.localStorage.setItem(ROUTING_MODE_STORAGE_KEY, mode);
      } catch {
        // ignore storage failures
      }
    },
    []
  );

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
    () => viagens.find((v) => v.id === deferredViagemId) || viagens[0] || null,
    [viagens, deferredViagemId]
  );

  const isFilterUpdating =
    selectedViagemId !== deferredViagemId || selectedVeiculoId !== deferredVeiculoId;

  const handleSelectViagem = useCallback((viagemId: string) => {
    setSelectedViagemId(viagemId);
  }, []);

  const handleSelectVeiculo = useCallback((veiculoId: string) => {
    startFilterTransition(() => {
      setSelectedVeiculoId(veiculoId);
    });
  }, []);

  const isVolta1800 = useMemo(
    () =>
      Boolean(
        selectedViagem && classifyReturnTripKind(selectedViagem) === 'volta_1800'
      ),
    [selectedViagem]
  );

  const sobeDescePartnerViagem = useMemo(
    () =>
      selectedViagem ? findSobeDescePartnerTrip(selectedViagem, viagens) : null,
    [selectedViagem, viagens]
  );

  useEffect(() => {
    setVisibleRouteCardsCount(10);
    setOutliersVisibleCount(30);
    setMissingCoordsVisibleCount(30);
    setExcedentesVisibleCount(30);
    setRuleFeedbackNotice(null);
  }, [deferredViagemId, deferredVeiculoId]);

  // Carregamento sob demanda apenas das rotas da viagem selecionada (Ida e parceira Sobe-Desce quando aplicável)
  useEffect(() => {
    if (!selectedViagem?.id) return;
    Promise.resolve(onEnsureTripRotasLoaded?.(selectedViagem.id)).catch((err: unknown) => {
      console.warn('[Transporte/Roteirizacao] Falha discreta ao carregar rotas da viagem:', err);
    });
    if (selectedViagem.sentido === 'volta') {
      Promise.resolve(onEnsureIdaRotasLoaded?.()).catch((err: unknown) => {
        console.warn('[Transporte/Roteirizacao] Falha discreta ao carregar rotas de Ida:', err);
      });
    }
    if (
      sobeDescePartnerViagem?.id &&
      sobeDescePartnerViagem.id !== selectedViagem.id
    ) {
      Promise.resolve(onEnsureTripRotasLoaded?.(sobeDescePartnerViagem.id)).catch((err: unknown) => {
        console.warn('[Transporte/Roteirizacao] Falha discreta ao carregar viagem parceira:', err);
      });
    }
  }, [
    selectedViagem?.id,
    selectedViagem?.sentido,
    sobeDescePartnerViagem?.id,
    anoLetivoAtivo,
    onEnsureTripRotasLoaded,
    onEnsureIdaRotasLoaded,
  ]);

  const escolaValida = useMemo(
    () => Boolean(config && isValidCoordPair(config.lat, config.lng)),
    [config]
  );

  const escolaMapProp = useMemo(
    () => ({
      lat: config?.lat ?? null,
      lng: config?.lng ?? null,
      endereco: config?.enderecoEscola,
    }),
    [config?.lat, config?.lng, config?.enderecoEscola]
  );

  const handleGoogleAuthFailure = useCallback((reason: string) => {
    setGoogleAuthFallbackReason(reason);
  }, []);

  const handleGoogleQuotaExceeded = useCallback(() => {
    setGoogleQuotaExceeded(true);
  }, []);

  const activeVeiculos = useMemo(
    () =>
      veiculos
        .filter(
          (v) =>
            v.ativo &&
            v.statusOperacional !== 'reserva' &&
            Number(v.capacidade) > 0 &&
            (!isVolta1800 || !isMicroOnibusTipo(v.tipo))
        )
        .sort(
          (a, b) =>
            Number(b.capacidade) - Number(a.capacidade) ||
            (a.carro || a.identificacao).localeCompare(
              b.carro || b.identificacao,
              'pt-BR',
              { numeric: true }
            )
        ),
    [veiculos, isVolta1800]
  );

  const reserveVeiculosForTrip = useMemo(
    () =>
      isVolta1800
        ? veiculos
            .filter(
              (v) =>
                v.statusOperacional === 'reserva' &&
                !isMicroOnibusTipo(v.tipo) &&
                Number(v.capacidade) > 0
            )
            .sort(
              (a, b) =>
                Number(b.capacidade) - Number(a.capacidade) ||
                (a.carro || a.identificacao).localeCompare(
                  b.carro || b.identificacao,
                  'pt-BR',
                  { numeric: true }
                )
            )
        : [],
    [veiculos, isVolta1800]
  );

  const allEligibleVeiculosForTrip = useMemo(
    () => [...activeVeiculos, ...reserveVeiculosForTrip],
    [activeVeiculos, reserveVeiculosForTrip]
  );

  const excludedBuses1800 = useMemo(
    () =>
      isVolta1800
        ? veiculos.filter(
            (v) => v.ativo && isMicroOnibusTipo(v.tipo) && Number(v.capacidade) > 0
          )
        : [],
    [veiculos, isVolta1800]
  );

  const veiculoById = useMemo(() => {
    const map = new Map<string, TransporteVeiculo>();
    veiculos.forEach((v) => map.set(v.id, v));
    return map;
  }, [veiculos]);

  const resolveRotaFleetDisplay = useCallback(
    (rota: TransporteRota) => resolveFleetDisplayForRota(rota, veiculoById),
    [veiculoById]
  );

  const capacidadeFrotaTotal = useMemo(
    () => activeVeiculos.reduce((sum, v) => sum + Math.round(Number(v.capacidade) || 0), 0),
    [activeVeiculos]
  );

  const reserveCapacidadeTotal = useMemo(
    () =>
      reserveVeiculosForTrip.reduce(
        (sum, v) => sum + Math.round(Number(v.capacidade) || 0),
        0
      ),
    [reserveVeiculosForTrip]
  );

  // Pré-indexa alunos elegíveis por viagem em uma única passada O(N)
  const eligibleAlunosByViagemId = useMemo(() => {
    const map = new Map<string, TransporteAluno[]>();
    viagens.forEach((v) => map.set(v.id, []));
    for (let i = 0; i < alunos.length; i++) {
      const a = alunos[i];
      if (normalizeAnoLetivo(a.anoLetivo, anoLetivoAtivo) !== anoLetivoAtivo) {
        continue;
      }
      for (let j = 0; j < viagens.length; j++) {
        const v = viagens[j];
        if (evaluateStudentTripEligibility(a, v, viagens).eligible) {
          map.get(v.id)!.push(a);
        }
      }
    }
    return map;
  }, [alunos, viagens, anoLetivoAtivo]);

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
      const prefilteredAlunos = eligibleAlunosByViagemId.get(v.id) || [];
      map.set(
        v.id,
        extractEligibleStudentsForTrip({
          anoLetivo: anoLetivoAtivo,
          viagem: v,
          alunos: prefilteredAlunos,
          enderecos,
          escola: escolaCoord,
          allViagens: viagens,
        })
      );
    });
    return map;
  }, [anoLetivoAtivo, viagens, eligibleAlunosByViagemId, enderecos, config]);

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

  const partnerRotasByVehicleId = useMemo(() => {
    const map = new Map<string, TransporteRota>();
    if (!sobeDescePartnerViagem) return map;
    rotas.forEach((r) => {
      if (
        r.viagemId === sobeDescePartnerViagem.id &&
        normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      ) {
        map.set(r.veiculoId, r);
      }
    });
    return map;
  }, [rotas, sobeDescePartnerViagem, anoLetivoAtivo]);

  const mapRotasForDisplay = useMemo(() => {
    if (!sobeDescePartnerViagem || partnerRotasByVehicleId.size === 0) {
      return rotasForTrip;
    }
    return rotasForTrip.map((r) => {
      if (!r.sobeDesceAtivo) return r;
      const partner = partnerRotasByVehicleId.get(r.veiculoId);
      if (!partner || partner.paradas.length === 0) return r;
      const timeline = mergeSobeDesceParadasForDisplay(r, partner);
      return {
        ...r,
        paradas: timeline.paradas,
        horarioSaidaPrevisto: timeline.horarioSaidaPrevisto,
        horarioChegadaPrevisto: timeline.horarioChegadaPrevisto,
        sobeDesceLotacaoPico: timeline.peakOnboard,
      };
    });
  }, [rotasForTrip, sobeDescePartnerViagem, partnerRotasByVehicleId]);

  const filteredRotas = useMemo(() => {
    if (deferredVeiculoId === 'todos') return rotasForTrip;
    return rotasForTrip.filter((r) => r.veiculoId === deferredVeiculoId);
  }, [rotasForTrip, deferredVeiculoId]);

  const visibleRotasForCards = useMemo(
    () => filteredRotas.slice(0, visibleRouteCardsCount),
    [filteredRotas, visibleRouteCardsCount]
  );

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

  const escolaLat = config?.lat;
  const escolaLng = config?.lng;

  const buildRoutePolylineSignature = useCallback(
    (rota: TransporteRota): string => {
      const escolaPart =
        typeof escolaLat === 'number' && typeof escolaLng === 'number'
          ? `${escolaLat.toFixed(5)},${escolaLng.toFixed(5)}`
          : 'no-school';
      return `${rota.id}:${rota.sentido}:${rota.sobeDesceAtivo ? 'sd' : 'st'}:${escolaPart}:${rota.paradas
        .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
        .join(';')}`;
    },
    [escolaLat, escolaLng]
  );

  // Busca traçado viário apenas sob demanda para o veículo selecionado no filtro ou no painel Por Condutor
  // (nunca dispara rajada de 33+ requisições ao exibir "Todos os veículos")
  const routesToFetchStreetGeometry = useMemo(() => {
    if (effectiveMapProvider !== 'osm' || !escolaValida || !escolaLat || !escolaLng) {
      return [];
    }
    const targetVeiculoId =
      deferredVeiculoId !== 'todos'
        ? deferredVeiculoId
        : routingMode === 'por_condutor' && selectedDriverVeiculoId
        ? selectedDriverVeiculoId
        : null;
    if (!targetVeiculoId) {
      return [];
    }
    return mapRotasForDisplay.filter((r) => r.veiculoId === targetVeiculoId);
  }, [
    effectiveMapProvider,
    escolaValida,
    escolaLat,
    escolaLng,
    deferredVeiculoId,
    routingMode,
    selectedDriverVeiculoId,
    mapRotasForDisplay,
  ]);

  const geometrySignature = useMemo(() => {
    if (routesToFetchStreetGeometry.length === 0) return '';
    return routesToFetchStreetGeometry
      .map((r) => buildRoutePolylineSignature(r))
      .join('|');
  }, [routesToFetchStreetGeometry, buildRoutePolylineSignature]);

  const routePathsBySigRef = useRef(routePathsBySig);
  routePathsBySigRef.current = routePathsBySig;

  const routePathsById = useMemo(() => {
    const resolved: Record<string, Array<[number, number]>> = {};
    mapRotasForDisplay.forEach((rota) => {
      const sig = buildRoutePolylineSignature(rota);
      const cached = routePathsBySig[sig];
      if (cached && cached.length >= 2) {
        resolved[rota.id] = cached;
      }
    });
    return resolved;
  }, [mapRotasForDisplay, routePathsBySig, buildRoutePolylineSignature]);

  useEffect(() => {
    if (
      effectiveMapProvider !== 'osm' ||
      !escolaValida ||
      !escolaLat ||
      !escolaLng ||
      routesToFetchStreetGeometry.length === 0
    ) {
      return;
    }

    const controller = new AbortController();
    const queue = routesToFetchStreetGeometry.filter((rota) => {
      if (rota.paradas.length === 0) return false;
      const sig = buildRoutePolylineSignature(rota);
      return !routePathsBySigRef.current[sig];
    });

    if (queue.length === 0) {
      return () => {
        controller.abort();
      };
    }

    const MAX_CONCURRENT_GEOMETRY_REQUESTS = 2;
    const loadPaths = async () => {
      const updates: Record<string, Array<[number, number]>> = {};
      let cursor = 0;

      const worker = async () => {
        while (!controller.signal.aborted && cursor < queue.length) {
          const rota = queue[cursor++];
          if (!rota || rota.paradas.length === 0) continue;
          const sig = buildRoutePolylineSignature(rota);
          if (routePathsBySigRef.current[sig]) continue;

          const points: Array<{ lat: number; lng: number }> = [];
          if (rota.sentido === 'volta' || rota.sobeDesceAtivo) {
            points.push({ lat: escolaLat, lng: escolaLng });
          }
          rota.paradas.forEach((p) => points.push({ lat: p.lat, lng: p.lng }));
          if (rota.sentido === 'ida' || rota.sobeDesceAtivo) {
            points.push({ lat: escolaLat, lng: escolaLng });
          }

          if (points.length >= 2) {
            try {
              const path = await fetchRouteGeometryViaServer({
                points,
                currentUser,
                signal: controller.signal,
              });
              if (!controller.signal.aborted && Array.isArray(path) && path.length >= 2) {
                updates[sig] = path;
              }
            } catch (err: unknown) {
              if (!controller.signal.aborted) {
                console.warn(
                  '[Transporte/Geometria] Fallback silencioso ao carregar polilinha:',
                  err
                );
              }
            }
          }
        }
      };

      const workerCount = Math.min(MAX_CONCURRENT_GEOMETRY_REQUESTS, queue.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (!controller.signal.aborted && Object.keys(updates).length > 0) {
        setRoutePathsBySig((prev) => ({ ...prev, ...updates }));
      }
    };

    void loadPaths();
    return () => {
      controller.abort();
    };
  }, [
    geometrySignature,
    effectiveMapProvider,
    escolaValida,
    escolaLat,
    escolaLng,
    routesToFetchStreetGeometry,
    buildRoutePolylineSignature,
    currentUser,
  ]);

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
  const { totalAlocadosTrip, totalKmTrip, confirmedCountTrip } = useMemo(() => {
    let alocados = 0;
    let km = 0;
    let confirmed = 0;
    for (let i = 0; i < rotasForTrip.length; i++) {
      const r = rotasForTrip[i];
      alocados += r.paradas.length;
      km += r.distanciaTotalKm || 0;
      if (r.status === 'confirmada') confirmed += 1;
    }
    return {
      totalAlocadosTrip: alocados,
      totalKmTrip: km,
      confirmedCountTrip: confirmed,
    };
  }, [rotasForTrip]);

  // Pré-computa opções de destino uma única vez via useMemo
  const targetVehicleOptionsGlobal = useMemo<TargetVehicleOption[]>(() => {
    const options: TargetVehicleOption[] = [];
    const usedVehicleIds = new Set<string>();

    rotasForTrip.forEach((r) => {
      usedVehicleIds.add(r.veiculoId);
      if (r.status === 'confirmada') return;
      const effectiveTipo = veiculoById.get(r.veiculoId)?.tipo || r.veiculoTipo;
      if (isVolta1800 && isMicroOnibusTipo(effectiveTipo)) return;
      const freeSeats = r.veiculoCapacidade - r.paradas.length;
      if (freeSeats > 0) {
        const fleet = resolveRotaFleetDisplay(r);
        options.push({
          veiculoId: r.veiculoId,
          label: `${fleet.identificacao}${r.usaVeiculoReserva ? ' [Reserva]' : ''}${fleet.placa !== '—' ? ` · ${fleet.placa}` : ''} · ${fleet.motorista} (${r.paradas.length}/${fleet.capacidade})`,
          freeSeats,
          existingRota: r,
          veiculo: veiculoById.get(r.veiculoId) || null,
        });
      }
    });

    allEligibleVeiculosForTrip.forEach((v) => {
      if (usedVehicleIds.has(v.id)) return;
      const placa = String(v.placa || '').trim().toUpperCase();
      const motorista = String(v.condutorNome || '').trim() || 'Sem motorista';
      const reservaTag = v.statusOperacional === 'reserva' ? ' [Reserva]' : '';
      options.push({
        veiculoId: v.id,
        label: `${v.identificacao}${reservaTag}${placa ? ` · ${placa}` : ''} · ${motorista} (0/${v.capacidade} — livre)`,
        freeSeats: Math.round(Number(v.capacidade) || 0),
        existingRota: null,
        veiculo: v,
      });
    });

    return options;
  }, [rotasForTrip, allEligibleVeiculosForTrip, isVolta1800, resolveRotaFleetDisplay, veiculoById]);

  const transferOptionsByVehicleId = useMemo(() => {
    const map = new Map<string, TargetVehicleOption[]>();
    rotasForTrip.forEach((r) => {
      map.set(
        r.veiculoId,
        targetVehicleOptionsGlobal.filter((opt) => opt.veiculoId !== r.veiculoId)
      );
    });
    return map;
  }, [rotasForTrip, targetVehicleOptionsGlobal]);

  const handleGenerateRoutes = async () => {
    if (!selectedViagem || !config || !escolaValida) return;
    setLocalError(null);
    onClearConfirmedError?.();
    setSyncProgressNotice(null);
    setRuleFeedbackNotice(null);
    onRouteSyncProgress?.(null);
    setIsOptimizing(true);

    try {
      let idaRotasSnapshot = rotasIdaAnoAtivo;
      if (selectedViagem.sentido === 'volta' && onEnsureIdaRotasLoaded) {
        const fetchedIda = await onEnsureIdaRotasLoaded();
        if (fetchedIda.length > 0) {
          idaRotasSnapshot = fetchedIda;
        }
      }

      let partnerSnapshot: TransporteRota[] = [];
      if (sobeDescePartnerViagem) {
        const loadedPartner = onEnsureTripRotasLoaded
          ? await onEnsureTripRotasLoaded(sobeDescePartnerViagem.id)
          : [];
        const byId = new Map<string, TransporteRota>();
        rotas.forEach((r) => {
          if (
            r.viagemId === sobeDescePartnerViagem.id &&
            normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
          ) {
            byId.set(r.id, r);
          }
        });
        loadedPartner.forEach((r) => {
          if (
            r.viagemId === sobeDescePartnerViagem.id &&
            normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
          ) {
            byId.set(r.id, r);
          }
        });
        partnerSnapshot = Array.from(byId.values());
      }

      const lockedForTrip = rotasForTrip.filter((r) => r.status === 'confirmada');
      const obsoleteUnlockedIds = rotasForTrip
        .filter((r) => r.status !== 'confirmada')
        .map((r) => r.id);

      const lockedForPartner = partnerSnapshot.filter(
        (r) => r.status === 'confirmada'
      );
      const obsoletePartnerUnlockedIds = partnerSnapshot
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
          modoRoteirizacao: routingMode,
          rotasTravadas: [...lockedForTrip, ...lockedForPartner],
          rotasIda: selectedViagem.sentido === 'volta' ? idaRotasSnapshot : [],
          allViagens: viagens,
          integrarSobeDesce1200: Boolean(sobeDescePartnerViagem),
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
      if (response.viagemParceiraId && response.rotasSobeDesceParceira) {
        onOptimisticTripRotas?.({
          anoLetivo: anoLetivoAtivo,
          viagemId: response.viagemParceiraId,
          rotasGeradas: response.rotasSobeDesceParceira,
          obsoleteRouteIds: obsoletePartnerUnlockedIds,
        });
      }
      setSelectedVeiculoId('todos');

      const feedbackParts: string[] = [];
      if (response.onibusExcluidos1800 && response.onibusExcluidos1800 > 0) {
        feedbackParts.push(
          `Regra 18:00 aplicada: ${response.onibusExcluidos1800} micro-ônibus não utilizado(s).`
        );
      }
      if (response.reservasAcionados && response.reservasAcionados.length > 0) {
        feedbackParts.push(
          `Frota reserva acionada (${response.reservasAcionados
            .map((rv) => rv.identificacao)
            .join(', ')}).`
        );
      }
      if (response.viagemParceiraId && response.rotasSobeDesceParceira) {
        const sobeDesceCount = response.rotas.filter((r) => r.sobeDesceAtivo).length;
        feedbackParts.push(
          `Circuito Sobe-Desce 12h/13h integrado com "${response.viagemParceiraNome || sobeDescePartnerViagem?.nome || 'viagem parceira'}" (${sobeDesceCount} veículo(s) com lotação controlada a cada parada; ${response.totalAlocadosParceira ?? 0} aluno(s) na viagem parceira).`
        );
      }
      if (feedbackParts.length > 0) {
        setRuleFeedbackNotice(feedbackParts.join(' '));
      }

      const totalBatchesPreview = Math.max(
        1,
        Math.ceil(response.rotas.length / TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE)
      );
      const initialProgressLabel = `Salvando lote 1/${totalBatchesPreview}...`;
      setSyncProgressNotice(initialProgressLabel);
      onRouteSyncProgress?.(initialProgressLabel);

      const actor = getActorLabel(currentUser);
      await runConfirmedAction(
        async () => {
          const mainResult = await saveTransporteRotasBatch({
            rotas: response.rotas,
            obsoleteRouteIds: obsoleteUnlockedIds,
            anoLetivo: anoLetivoAtivo,
            viagemId: selectedViagem.id,
            actor,
            acao: 'GERAR_ROTAS_CVRP',
            resumo: {
              viagem: selectedViagem.nome,
              anoLetivo: anoLetivoAtivo,
              modoRoteirizacao: routingMode,
              rotasGeradas: response.rotas.length,
              totalAlocados: response.totalAlocados,
              excedentes: response.excedentes.length,
              semCoordenadas: response.semCoordenadas.length,
              sobeDesceParceira: response.viagemParceiraId || null,
              reservasAcionados: response.reservasAcionados || [],
            },
            onProgress: (info) => {
              setSyncProgressNotice(info.label);
              onRouteSyncProgress?.(info.label);
            },
          });

          if (response.viagemParceiraId && response.rotasSobeDesceParceira) {
            await saveTransporteRotasBatch({
              rotas: response.rotasSobeDesceParceira,
              obsoleteRouteIds: obsoletePartnerUnlockedIds,
              anoLetivo: anoLetivoAtivo,
              viagemId: response.viagemParceiraId,
              actor,
              acao: 'GERAR_ROTAS_SOBE_DESCE_PARCEIRA',
              resumo: {
                viagem: response.viagemParceiraNome || response.viagemParceiraId,
                anoLetivo: anoLetivoAtivo,
                modoRoteirizacao: routingMode,
                rotasGeradas: response.rotasSobeDesceParceira.length,
                totalAlocados: response.totalAlocadosParceira ?? 0,
                excedentes: response.excedentesParceira?.length ?? 0,
              },
              onProgress: (info) => {
                const partnerLabel = `Sincronizando Sobe-Desce (${
                  response.viagemParceiraNome || 'parceira'
                }): ${info.label}`;
                setSyncProgressNotice(partnerLabel);
                onRouteSyncProgress?.(partnerLabel);
              },
            });
          }

          return mainResult;
        },
        {
          pendingMessage: initialProgressLabel,
          successMessage:
            response.viagemParceiraId && response.rotasSobeDesceParceira
              ? `Rotas Sobe-Desce de "${selectedViagem.nome}" + "${
                  response.viagemParceiraNome || sobeDescePartnerViagem?.nome
                }" geradas (${response.totalAlocados} + ${
                  response.totalAlocadosParceira ?? 0
                } aluno(s)).`
              : `Rotas de "${selectedViagem.nome}" geradas e gravadas (${response.totalAlocados} aluno(s) alocado(s)${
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
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : '';
      setLocalError(
        errMsg || 'Não foi possível gerar e salvar as rotas da viagem.'
      );
    } finally {
      setSyncProgressNotice(null);
      onRouteSyncProgress?.(null);
      setIsOptimizing(false);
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

    onOptimisticTripRotas?.({
      anoLetivo: anoLetivoAtivo,
      viagemId: selectedViagem.id,
      rotasGeradas: [
        ...rotasForTrip.filter(
          (r) => r.id !== recalculated.id && r.status !== 'confirmada'
        ),
        recalculated,
      ],
    });
    if (routingMode === 'por_condutor') {
      setSelectedVeiculoId(recalculated.veiculoId);
    }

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

  const handleReorderSobeDesce = async (
    voltaRota: TransporteRota,
    idaRota: TransporteRota,
    orderedStops: MergedSobeDesceStop[]
  ) => {
    if (
      voltaRota.status === 'confirmada' ||
      idaRota.status === 'confirmada' ||
      orderedStops.length === 0
    ) {
      return;
    }

    const res = recalculateSobeDesceRoutePair({
      voltaRota,
      idaRota,
      orderedCombinedStops: orderedStops,
      tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
    });

    const minCap = Math.min(voltaRota.veiculoCapacidade, idaRota.veiculoCapacidade);
    if (res.capacityViolationAtOrder !== null) {
      setLocalError(
        `Ordem bloqueada no Sobe-Desce: na parada #${res.capacityViolationAtOrder}, o veículo ${voltaRota.veiculoIdentificacao} excederia sua capacidade máxima de ${minCap} lugares. Faça desembarques antes de embarcar mais alunos.`
      );
      return;
    }

    setLocalError(null);
    const actor = getActorLabel(currentUser);
    await runConfirmedAction(
      () =>
        saveTransporteRotasManualPair({
          rotasAtualizadas: [res.voltaRota, res.idaRota],
          anteriorResumo: {
            id: `${voltaRota.id} + ${idaRota.id}`,
            picoAnterior: voltaRota.sobeDesceLotacaoPico ?? null,
          },
          actor,
          acao: 'REORDENAR_PARADA_SOBE_DESCE',
          documentoId: `${voltaRota.id}_${idaRota.id}`,
        }),
      {
        pendingMessage: `Recalculando circuito Sobe-Desce de ${voltaRota.veiculoIdentificacao}...`,
        successMessage: `Sobe-Desce de ${voltaRota.veiculoIdentificacao} atualizado (pico ${res.voltaRota.sobeDesceLotacaoPico}/${minCap} · ${res.voltaRota.distanciaTotalKm.toFixed(1)} km · ${res.voltaRota.tempoEstimadoMin} min).`,
        onSuccess: onDataUpdated,
      }
    );
  };

  const buildEmptyRouteForVehicle = (veiculo: TransporteVeiculo): TransporteRota => {
    const colorIdx = allEligibleVeiculosForTrip.findIndex((v) => v.id === veiculo.id);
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
      regiaoRota: String(veiculo.regiaoRota || '').trim() || null,
      modoRoteirizacao: routingMode,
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
      ...(veiculo.statusOperacional === 'reserva'
        ? { usaVeiculoReserva: true }
        : {}),
      criadoEm: nowIso,
      atualizadoEm: nowIso,
    };
  };

  const handleSelectDriverVeiculo = useCallback(
    (veiculoId: string) => {
      setSelectedDriverVeiculoId(veiculoId);
      if (rotasForTrip.some((r) => r.veiculoId === veiculoId)) {
        startFilterTransition(() => {
          setSelectedVeiculoId(veiculoId);
        });
      }
    },
    [rotasForTrip]
  );

  const handleAddStudentToDriver = async (
    veiculo: TransporteVeiculo,
    studentItem: EligibleTripStudent
  ) => {
    if (!selectedViagem || !escolaValida || !config?.lat || !config?.lng) {
      setLocalError('Configure as coordenadas da escola antes de montar a rota.');
      return;
    }
    if (isVolta1800 && isMicroOnibusTipo(veiculo.tipo)) {
      setLocalError('Micro-ônibus não podem ser utilizados na entrega das 18:00.');
      return;
    }
    if (allocatedAlunoIds.has(studentItem.aluno.id)) {
      setLocalError(`${studentItem.aluno.nome} já está alocado(a) em um veículo desta viagem.`);
      return;
    }

    const existingRota =
      rotasForTrip.find((r) => r.veiculoId === veiculo.id) || null;
    if (existingRota?.status === 'confirmada') {
      setLocalError('Destrave a rota do condutor antes de adicionar alunos.');
      return;
    }

    const baseRota = existingRota || {
      ...buildEmptyRouteForVehicle(veiculo),
      modoRoteirizacao: 'por_condutor' as TransporteRoteirizacaoModo,
    };

    if (baseRota.paradas.length >= baseRota.veiculoCapacidade) {
      setLocalError(
        `Capacidade máxima atingida em ${baseRota.veiculoIdentificacao} (${baseRota.veiculoCapacidade} lugares).`
      );
      return;
    }

    setLocalError(null);
    setSelectedDriverVeiculoId(veiculo.id);

    const idaOrigin =
      selectedViagem.sentido === 'volta'
        ? idaOriginByAlunoId.get(studentItem.aluno.id)
        : undefined;

    const newStop: TransporteRotaParada = {
      ordem: baseRota.paradas.length + 1,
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
            manteveVeiculoIda: idaOrigin.veiculoId === baseRota.veiculoId,
            motivoRealocacaoVolta:
              idaOrigin.veiculoId === baseRota.veiculoId
                ? null
                : 'Alocação por condutor',
          }
        : {}),
    };

    const optimized = optimizeStopsSequenceForDriver({
      rota: {
        ...baseRota,
        modoRoteirizacao: 'por_condutor',
        paradas: [...baseRota.paradas, newStop],
      },
      viagem: selectedViagem,
      escola: { lat: config.lat, lng: config.lng },
      tempoParadaPorAlunoMin: config.tempoParadaPorAlunoMin,
      modoRoteirizacao: 'por_condutor',
    });

    onOptimisticTripRotas?.({
      anoLetivo: anoLetivoAtivo,
      viagemId: selectedViagem.id,
      rotasGeradas: [
        ...rotasForTrip.filter(
          (r) => r.id !== optimized.id && r.status !== 'confirmada'
        ),
        optimized,
      ],
    });
    setSelectedVeiculoId(veiculo.id);

    setIsSavingDriverRoute(true);
    try {
      const actor = getActorLabel(currentUser);
      await runConfirmedAction(
        () =>
          saveTransporteRotasManualPair({
            rotasAtualizadas: [optimized],
            anteriorResumo: {
              modo: 'por_condutor',
              veiculoId: veiculo.id,
              adicionado: studentItem.aluno.nome,
            },
            actor,
            acao: 'ADICIONAR_ALUNO_POR_CONDUTOR',
            documentoId: optimized.id,
          }),
        {
          pendingMessage: `Adicionando ${studentItem.aluno.nome} e otimizando rota de ${veiculo.identificacao}...`,
          successMessage: `${studentItem.aluno.nome} adicionado(a) a ${veiculo.identificacao} (${optimized.paradas.length}/${optimized.veiculoCapacidade} · ${optimized.distanciaTotalKm.toFixed(1)} km).`,
          onSuccess: onDataUpdated,
        }
      );
    } finally {
      setIsSavingDriverRoute(false);
    }
  };

  const handleRemoveStudentFromDriver = async (
    rota: TransporteRota,
    alunoId: string
  ) => {
    if (!selectedViagem || rota.status === 'confirmada') return;
    const removedStop = rota.paradas.find((p) => p.alunoId === alunoId);
    if (!removedStop) return;

    const remainingParadas = rota.paradas.filter((p) => p.alunoId !== alunoId);
    setLocalError(null);
    setIsSavingDriverRoute(true);

    try {
      const actor = getActorLabel(currentUser);
      if (remainingParadas.length === 0) {
        onOptimisticTripRotas?.({
          anoLetivo: anoLetivoAtivo,
          viagemId: selectedViagem.id,
          rotasGeradas: rotasForTrip.filter(
            (r) => r.id !== rota.id && r.status !== 'confirmada'
          ),
          obsoleteRouteIds: [rota.id],
        });
        setSelectedVeiculoId('todos');

        await runConfirmedAction(
          () =>
            deleteTransporteRotasByIds({
              rotaIds: [rota.id],
              anoLetivo: anoLetivoAtivo,
              viagemId: selectedViagem.id,
              actor,
            }),
          {
            pendingMessage: `Removendo ${removedStop.alunoNome} de ${rota.veiculoIdentificacao}...`,
            successMessage: `${removedStop.alunoNome} removido(a). Rota de ${rota.veiculoIdentificacao} ficou vazia e foi limpa.`,
            onSuccess: onDataUpdated,
          }
        );
        return;
      }

      const optimized = optimizeStopsSequenceForDriver({
        rota: {
          ...rota,
          modoRoteirizacao: 'por_condutor',
          paradas: remainingParadas,
        },
        viagem: selectedViagem,
        escola:
          config && isValidCoordPair(config.lat, config.lng)
            ? { lat: config.lat, lng: config.lng }
            : null,
        tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
        modoRoteirizacao: 'por_condutor',
      });

      onOptimisticTripRotas?.({
        anoLetivo: anoLetivoAtivo,
        viagemId: selectedViagem.id,
        rotasGeradas: [
          ...rotasForTrip.filter(
            (r) => r.id !== optimized.id && r.status !== 'confirmada'
          ),
          optimized,
        ],
      });
      setSelectedVeiculoId(optimized.veiculoId);

      await runConfirmedAction(
        () =>
          saveTransporteRotasManualPair({
            rotasAtualizadas: [optimized],
            anteriorResumo: {
              modo: 'por_condutor',
              removido: removedStop.alunoNome,
            },
            actor,
            acao: 'REMOVER_ALUNO_POR_CONDUTOR',
            documentoId: optimized.id,
          }),
        {
          pendingMessage: `Removendo ${removedStop.alunoNome} e reotimizando ${rota.veiculoIdentificacao}...`,
          successMessage: `${removedStop.alunoNome} removido(a) e sequência de ${rota.veiculoIdentificacao} reotimizada (${optimized.distanciaTotalKm.toFixed(1)} km · ${optimized.tempoEstimadoMin} min).`,
          onSuccess: onDataUpdated,
        }
      );
    } finally {
      setIsSavingDriverRoute(false);
    }
  };

  const handleReoptimizeDriverRoute = async (rota: TransporteRota) => {
    if (!selectedViagem || rota.status === 'confirmada' || rota.paradas.length < 2) {
      return;
    }
    setLocalError(null);
    setIsSavingDriverRoute(true);

    try {
      const optimized = optimizeStopsSequenceForDriver({
        rota: { ...rota, modoRoteirizacao: 'por_condutor' },
        viagem: selectedViagem,
        escola:
          config && isValidCoordPair(config.lat, config.lng)
            ? { lat: config.lat, lng: config.lng }
            : null,
        tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
        modoRoteirizacao: 'por_condutor',
      });

      onOptimisticTripRotas?.({
        anoLetivo: anoLetivoAtivo,
        viagemId: selectedViagem.id,
        rotasGeradas: [
          ...rotasForTrip.filter(
            (r) => r.id !== optimized.id && r.status !== 'confirmada'
          ),
          optimized,
        ],
      });
      setSelectedVeiculoId(optimized.veiculoId);

      const actor = getActorLabel(currentUser);
      await runConfirmedAction(
        () =>
          saveTransporteRotasManualPair({
            rotasAtualizadas: [optimized],
            anteriorResumo: {
              id: rota.id,
              ordemAnterior: rota.paradas.map((p) => p.alunoNome),
            },
            actor,
            acao: 'REOTIMIZAR_TSP_POR_CONDUTOR',
            documentoId: optimized.id,
          }),
        {
          pendingMessage: `Reotimizando sequência TSP de ${rota.veiculoIdentificacao}...`,
          successMessage: `Sequência TSP de ${rota.veiculoIdentificacao} otimizada (${optimized.distanciaTotalKm.toFixed(1)} km · ${optimized.tempoEstimadoMin} min).`,
          onSuccess: onDataUpdated,
        }
      );
    } finally {
      setIsSavingDriverRoute(false);
    }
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
      const targetVeic = allEligibleVeiculosForTrip.find(
        (v) => v.id === targetVeiculoId
      );
      if (!targetVeic) return;
      targetRota = buildEmptyRouteForVehicle(targetVeic);
    }

    if (targetRota.status === 'confirmada') {
      setLocalError('Não é possível transferir aluno para uma rota confirmada/travada.');
      return;
    }
    const targetEffectiveTipo =
      veiculoById.get(targetRota.veiculoId)?.tipo || targetRota.veiculoTipo;
    if (isVolta1800 && isMicroOnibusTipo(targetEffectiveTipo)) {
      setLocalError('Micro-ônibus não podem ser utilizados na entrega das 18:00.');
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
      const targetVeic = allEligibleVeiculosForTrip.find(
        (v) => v.id === targetVeiculoId
      );
      if (!targetVeic) return;
      targetRota = buildEmptyRouteForVehicle(targetVeic);
    }

    if (targetRota.status === 'confirmada') {
      setLocalError('Destrave a rota de destino antes de alocar um aluno excedente.');
      return;
    }
    const targetEffectiveTipo =
      veiculoById.get(targetRota.veiculoId)?.tipo || targetRota.veiculoTipo;
    if (isVolta1800 && isMicroOnibusTipo(targetEffectiveTipo)) {
      setLocalError('Micro-ônibus não podem ser utilizados na entrega das 18:00.');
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

  const buildManifestPdfDocument = async (rota: TransporteRota): Promise<jsPDF> => {
    const partnerRota = rota.sobeDesceAtivo
      ? partnerRotasByVehicleId.get(rota.veiculoId) || null
      : null;
    return buildSingleManifestPdfDocument(rota, veiculoById, partnerRota);
  };

  const triggerBlobDownload = (blobUrl: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleExportManifestPdf = async (rota: TransporteRota) => {
    if (exportingPdfRotaId) return;
    setExportingPdfRotaId(rota.id);
    setManifestActionNotice(null);
    let blobUrl: string | null = null;
    try {
      const doc = await buildManifestPdfDocument(rota);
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
    } catch (err: unknown) {
      const msg =
        (err instanceof Error && err.message) ||
        'Não foi possível gerar o arquivo PDF da Folha de Bordo.';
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

  const handlePrintManifest = async (rota: TransporteRota) => {
    if (isPrintingManifest) return;
    setIsPrintingManifest(true);
    setManifestActionNotice(null);
    let blobUrl: string | null = null;
    let openedNewTab = false;
    try {
      const doc = await buildManifestPdfDocument(rota);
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
    } catch (err: unknown) {
      const msg =
        (err instanceof Error && err.message) ||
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

  const handleExportTripFleetPdf = async () => {
    if (!selectedViagem || rotasForTrip.length === 0 || isExportingTripPdf) return;
    setIsExportingTripPdf(true);
    setLocalError(null);
    let blobUrl: string | null = null;
    try {
      const { doc, runAutoTable } = await createLandscapeA4PdfWithAutoTable();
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
        const effectiveTipo = veiculoById.get(r.veiculoId)?.tipo || r.veiculoTipo;
        return [
          fleet.prefixo || fleet.identificacao,
          fleet.placa,
          fleet.motorista,
          formatTransporteVeiculoTipoLabel(effectiveTipo),
          `${fleet.capacidade} lug.`,
          `${r.totalAlunos}/${fleet.capacidade}`,
          `${r.horarioSaidaPrevisto} - ${r.horarioChegadaPrevisto}`,
          `${r.distanciaTotalKm.toFixed(1)} km (${r.tempoEstimadoMin} min)`,
          r.status === 'confirmada' ? 'Confirmada' : 'Rascunho',
        ];
      });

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
    } catch (err: unknown) {
      setLocalError(
        (err instanceof Error && err.message) ||
          'Não foi possível gerar o relatório consolidado da viagem.'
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

    try {
      const popup = window.open(blobUrl, '_blank');
      if (popup) {
        try {
          popup.opener = null;
        } catch {
          // ignore cross-origin/sandbox restriction
        }
        if (!popup.closed) {
          setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
          return 'opened';
        }
      }
    } catch {
      // fallback to direct download below
    }

    triggerBlobDownload(blobUrl, fileName);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    return 'downloaded';
  };

  const handleExportTripCompleteBookletPdf = async () => {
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
      const { doc, fileName, vehicleCount } = await buildTripCompleteBookletPdf({
        viagem: selectedViagem,
        anoLetivo: anoLetivoAtivo,
        rotas: rotasForTrip,
        veiculoById,
        escolaEndereco: config?.enderecoEscola || null,
        partnerRotasByVehicleId,
      });
      const delivery = openPdfWithDownloadFallback(doc, fileName);
      setBatchPdfNotice(
        delivery === 'opened'
          ? `Caderno completo de "${selectedViagem.nome}" (${vehicleCount} motorista(s) + Folha de Rosto) aberto em nova aba.`
          : `PDF gerado e baixado (${fileName}) com Folha de Rosto e ${vehicleCount} Folha(s) de Bordo!`
      );
    } catch (err: unknown) {
      setLocalError(
        (err instanceof Error && err.message) ||
          'Não foi possível gerar o caderno completo das Folhas de Bordo da viagem.'
      );
    } finally {
      setIsExportingTripBookletPdf(false);
    }
  };

  const handleExportDayCompletePackagePdf = async () => {
    if (viagens.length === 0 || isExportingDayPackagePdf) {
      return;
    }
    setIsExportingDayPackagePdf(true);
    setLocalError(null);
    setBatchPdfNotice(null);
    try {
      const allRotasForPackage = onEnsureAllRotasLoaded
        ? await onEnsureAllRotasLoaded()
        : rotas;
      const { doc, fileName, tripCount, totalDriverSheets } =
        await buildFullDayCompletePackagePdf({
          viagens,
          rotas: allRotasForPackage,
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
    } catch (err: unknown) {
      setLocalError(
        (err instanceof Error && err.message) ||
          'Não foi possível gerar o Pacote Completo do Dia.'
      );
    } finally {
      setIsExportingDayPackagePdf(false);
    }
  };

  const handleOpenManifestModal = useCallback((rota: TransporteRota) => {
    setManifestActionNotice(null);
    setManifestModalRota(rota);
  }, []);

  const handleOpenEditMetaModal = useCallback(
    (rota: TransporteRota) => {
      const fleet = resolveRotaFleetDisplay(rota);
      setLocalError(null);
      setEditMetaRotaForm({
        rota,
        regiaoRota: fleet.regiao,
        condutorNome:
          rota.condutorNome || (fleet.motorista !== 'Não informado' ? fleet.motorista : ''),
        condutorTelefone: rota.condutorTelefone || '',
        veiculoPrefixo: fleet.prefixo,
        veiculoIdentificacao: fleet.identificacao,
        veiculoPlaca: fleet.placa === '—' ? '' : fleet.placa,
        veiculoTipo: rota.veiculoTipo,
        veiculoCapacidade: fleet.capacidade || rota.veiculoCapacidade,
      });
    },
    [resolveRotaFleetDisplay]
  );

  const handleSaveEditMetaRota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editMetaRotaForm || isSavingMeta) return;

    const { rota } = editMetaRotaForm;
    const partnerRota = rota.sobeDesceAtivo
      ? partnerRotasByVehicleId.get(rota.veiculoId) || null
      : null;
    const prefixClean = editMetaRotaForm.veiculoPrefixo.trim();
    const identClean =
      editMetaRotaForm.veiculoIdentificacao.trim() ||
      (prefixClean ? `Carro ${prefixClean}` : '');
    if (!identClean) {
      setLocalError('Informe a identificação ou prefixo do veículo.');
      return;
    }
    const minCap = Math.max(
      1,
      rota.paradas.length,
      partnerRota?.paradas.length || 0
    );
    const capNum = Math.round(Number(editMetaRotaForm.veiculoCapacidade) || 0);
    if (capNum < minCap || capNum > 120) {
      setLocalError(
        `A capacidade do veículo deve ser entre ${minCap} (alunos já alocados na rota) e 120.`
      );
      return;
    }

    setLocalError(null);
    setIsSavingMeta(true);
    try {
      const metaPatch = {
        regiaoRota: editMetaRotaForm.regiaoRota.trim() || null,
        condutorNome: editMetaRotaForm.condutorNome.trim(),
        condutorTelefone: editMetaRotaForm.condutorTelefone.trim(),
        veiculoPrefixo: prefixClean || null,
        veiculoIdentificacao: identClean,
        veiculoPlaca: editMetaRotaForm.veiculoPlaca.trim().toUpperCase() || null,
        veiculoTipo: editMetaRotaForm.veiculoTipo,
        veiculoCapacidade: capNum,
      };
      const updatedRota: TransporteRota = { ...rota, ...metaPatch };
      const updatedList: TransporteRota[] = [updatedRota];
      if (partnerRota) {
        updatedList.push({ ...partnerRota, ...metaPatch });
      }
      const actor = getActorLabel(currentUser);
      const ok = await runConfirmedAction(
        () =>
          saveTransporteRotasManualPair({
            rotasAtualizadas: updatedList,
            anteriorResumo: {
              id: rota.id,
              veiculoIdentificacao: rota.veiculoIdentificacao,
              condutorNome: rota.condutorNome,
              regiaoRota: rota.regiaoRota || null,
            },
            actor,
            acao: 'EDITAR_DADOS_ROTA',
            documentoId: rota.id,
          }),
        {
          pendingMessage: `Atualizando condutor, veículo e região da rota ${identClean}...`,
          successMessage: partnerRota
            ? `Dados da rota ${identClean} atualizados em ambos os sentidos do Sobe-Desce 12h/13h e nas Folhas de Bordo.`
            : `Dados da rota ${identClean} atualizados e refletidos nas Folhas de Bordo.`,
          onSuccess: async () => {
            setEditMetaRotaForm(null);
            await onDataUpdated();
          },
        }
      );
      if (ok) {
        setEditMetaRotaForm(null);
      }
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleToggleLockRouteStable = useCallback(
    (rota: TransporteRota) => {
      void handleToggleLockRoute(rota);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedViagem, currentUser, runConfirmedAction, onDataUpdated]
  );

  const handleReorderStopStable = useCallback(
    (rota: TransporteRota, fromIdx: number, toIdx: number) => {
      void handleReorderStop(rota, fromIdx, toIdx);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedViagem, config?.tempoParadaPorAlunoMin, currentUser, runConfirmedAction, onDataUpdated]
  );

  const handleReorderSobeDesceStable = useCallback(
    (
      voltaRota: TransporteRota,
      idaRota: TransporteRota,
      orderedStops: MergedSobeDesceStop[]
    ) => {
      void handleReorderSobeDesce(voltaRota, idaRota, orderedStops);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config?.tempoParadaPorAlunoMin, currentUser, runConfirmedAction, onDataUpdated]
  );

  const handleTransferStudentStable = useCallback(
    (sourceRota: TransporteRota, alunoId: string, targetVeiculoId: string) => {
      void handleTransferStudent(sourceRota, alunoId, targetVeiculoId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedViagem,
      rotasForTrip,
      allEligibleVeiculosForTrip,
      isVolta1800,
      config,
      currentUser,
      runConfirmedAction,
      onDataUpdated,
    ]
  );

  const handleExportManifestPdfStable = useCallback(
    (rota: TransporteRota) => {
      void handleExportManifestPdf(rota);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [exportingPdfRotaId, manifestModalRota, veiculoById, partnerRotasByVehicleId]
  );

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
                  onClick={() => void handleExportTripFleetPdf()}
                  disabled={isExportingTripPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5 text-slate-600" />
                  <span>
                    {isExportingTripPdf
                      ? 'Gerando PDF...'
                      : 'Relatório da Frota'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportTripCompleteBookletPdf()}
                  disabled={isExportingTripBookletPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 text-xs font-bold text-indigo-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-700" />
                  <span>
                    {isExportingTripBookletPdf
                      ? 'Gerando PDF...'
                      : 'Folha de Bordo (PDF)'}
                  </span>
                </button>
              </>
            )}

            {(rotasAnoAtivoCount > 0 || viagens.length > 0) && (
              <button
                type="button"
                onClick={() => void handleExportDayCompletePackagePdf()}
                disabled={isExportingDayPackagePdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-xs font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileDown className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  {isExportingDayPackagePdf
                    ? 'Gerando PDF...'
                    : 'Todas Rotas (PDF)'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleGenerateRoutes()}
              disabled={
                isOptimizing ||
                !selectedViagem ||
                !escolaValida ||
                allEligibleVeiculosForTrip.length === 0 ||
                tripEligibility.eligible.length === 0
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Route className={`w-4 h-4 ${isOptimizing ? 'animate-spin' : ''}`} />
              <span>
                {isOptimizing
                  ? 'Calculando Rotas...'
                  : 'Gerar Rotas'}
              </span>
            </button>
          </div>

          {/* Seletor das 2 opções de roteirização */}
          <div className="pt-2 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-700 whitespace-nowrap">
                Modo de Roteirização:
              </span>
              <div
                role="group"
                aria-label="Modo de Roteirização"
                className="inline-flex items-center rounded-lg border border-slate-300 bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleSelectRoutingMode('radial')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    routingMode === 'radial'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Convergência Radial (Padrão)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectRoutingMode('regional_circular')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    routingMode === 'regional_circular'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por Região + Circular (Sem Invasão)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectRoutingMode('por_condutor')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    routingMode === 'por_condutor'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por Condutor
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              {routingMode === 'regional_circular'
                ? 'Agrupa por regiões/zonas exclusivas sem sobreposição entre carros e sequencia em circuito circular; edite região, condutor e veículo em qualquer rota.'
                : routingMode === 'por_condutor'
                ? 'Selecione um condutor/veículo da frota ativa, escolha os alunos elegíveis e o sistema ordena automaticamente a rota por TSP (Vizinho Mais Próximo + 2-opt).'
                : 'Divide por fatias angulares ao redor do colégio, convergindo do ponto mais distante até a escola (Ida) ou partindo dela (Volta).'}
            </p>
          </div>
        </div>

        {(isVolta1800 || sobeDescePartnerViagem) && (
          <div className="px-3.5 py-2.5 rounded-lg bg-cyan-50/80 border border-cyan-200 text-xs text-cyan-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-cyan-700 text-white text-[10px] font-bold uppercase tracking-wide">
                Regra Logística Ativa
              </span>
              {isVolta1800 ? (
                <span>
                  <strong>Entrega das 18:00:</strong> micro-ônibus não são utilizados ({excludedBuses1800.length} micro-ônibus desconsiderado(s)). Apenas vans ativas operam; vans reserva ({reserveVeiculosForTrip.length}) entram automaticamente só se houver excedente.
                </span>
              ) : (
                <span>
                  <strong>Circuito Sobe-Desce 12:00 / 13:00:</strong> co-otimizado com{' '}
                  <strong>{sobeDescePartnerViagem?.nome}</strong> (entrega e recolha combinadas em circuito até 13:00, no máximo {SOBE_DESCE_MAX_DURATION_MIN} min, respeitando a lotação a cada parada).
                </span>
              )}
            </div>
          </div>
        )}

        {ruleFeedbackNotice && (
          <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{ruleFeedbackNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setRuleFeedbackNotice(null)}
              className="p-0.5 rounded hover:bg-emerald-100 cursor-pointer"
              aria-label="Fechar aviso de regra operacional"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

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
          {viagens.length === 0 && loadingCollections?.viagens ? (
            Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-xl border border-slate-200 bg-slate-100 animate-pulse"
              />
            ))
          ) : (
            viagens.map((viagem) => {
            const isSelected = selectedViagemId === viagem.id;
            const horario = resolveDefaultTripAnchorTime(viagem);
            const summary = tripEligibilityByViagemId.get(viagem.id);
            const eligibleCount = summary ? summary.eligible.length : 0;
            const totalVinculados = summary ? summary.totalVinculadosViagem : 0;
            const ruleDescription = getTripEligibilityRuleDescription(viagem);
            return (
              <button
                key={viagem.id}
                type="button"
                onClick={() => handleSelectViagem(viagem.id)}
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
          })
          )}
        </div>
      </div>

      {/* Avisos de pré-requisitos (após carregar config e veículos) */}
      {!loadingCollections?.config && !escolaValida && (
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

      {!loadingCollections?.veiculos && allEligibleVeiculosForTrip.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <Bus className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold">
                {isVolta1800
                  ? 'Nenhuma Van ativa ou reserva disponível para 18:00:'
                  : 'Nenhum veículo ativo na frota:'}
              </strong>{' '}
              {isVolta1800
                ? 'Micro-ônibus estão restritos na entrega das 18:00. Cadastre ou ative Vans / Vans Reservas para distribuir os alunos.'
                : 'Cadastre ao menos uma Van ou Micro-ônibus ativo para distribuir os alunos.'}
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
            <span>{isVolta1800 ? 'Capacidade (Vans 18h)' : 'Capacidade da Frota'}</span>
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
              : isVolta1800 && reserveVeiculosForTrip.length > 0
              ? `+${reserveVeiculosForTrip.length} reserva(s) (${reserveCapacidadeTotal} lug.) se necessário`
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
            {confirmedCountTrip} rota(s) confirmada(s)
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
            {tripEligibility.outliersBloqueados
              .slice(0, outliersVisibleCount)
              .map((outlier) => (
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
            {outliersVisibleCount < tripEligibility.outliersBloqueados.length && (
              <div className="px-4 py-2 bg-rose-50/50 flex items-center justify-between text-xs">
                <span className="text-rose-900 tabular-nums">
                  Mostrando {Math.min(outliersVisibleCount, tripEligibility.outliersBloqueados.length)} de{' '}
                  {tripEligibility.outliersBloqueados.length}
                </span>
                <button
                  type="button"
                  onClick={() => setOutliersVisibleCount((prev) => prev + 30)}
                  className="px-3 py-1 rounded border border-rose-300 bg-white hover:bg-rose-50 font-semibold text-rose-900 cursor-pointer"
                >
                  Mostrar mais (+30)
                </button>
              </div>
            )}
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
            {tripEligibility.semCoordenadas
              .slice(0, missingCoordsVisibleCount)
              .map((item) => (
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
          {missingCoordsVisibleCount < tripEligibility.semCoordenadas.length && (
            <div className="pt-1 flex items-center justify-between text-xs">
              <span className="text-slate-600 tabular-nums">
                Mostrando {Math.min(missingCoordsVisibleCount, tripEligibility.semCoordenadas.length)} de{' '}
                {tripEligibility.semCoordenadas.length}
              </span>
              <button
                type="button"
                onClick={() => setMissingCoordsVisibleCount((prev) => prev + 30)}
                className="px-3 py-1 rounded border border-amber-300 bg-white hover:bg-amber-50 font-semibold text-amber-900 cursor-pointer"
              >
                Mostrar mais (+30)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Painel Interativo Por Condutor */}
      {routingMode === 'por_condutor' && selectedViagem && (
        <TransportePorCondutorPanel
          selectedViagem={selectedViagem}
          isVolta1800={isVolta1800}
          escolaValida={escolaValida}
          activeVeiculos={activeVeiculos}
          excludedBusesCount1800={excludedBuses1800.length}
          rotasForTrip={rotasForTrip}
          eligibleStudents={tripEligibility.eligible}
          allocatedAlunoIds={allocatedAlunoIds}
          selectedDriverVeiculoId={selectedDriverVeiculoId}
          onSelectDriverVeiculo={handleSelectDriverVeiculo}
          onAddStudentToDriver={handleAddStudentToDriver}
          onRemoveStudentFromDriver={handleRemoveStudentFromDriver}
          onReoptimizeDriverRoute={handleReoptimizeDriverRoute}
          onMoveStopManual={handleReorderStop}
          onToggleLockRoute={handleToggleLockRoute}
          onOpenManifestModal={handleOpenManifestModal}
          onExportManifestPdf={handleExportManifestPdf}
          exportingPdfRotaId={exportingPdfRotaId}
          isBusy={isSavingDriverRoute || isOptimizing}
        />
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
                {isFilterUpdating && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 whitespace-nowrap">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Atualizando...</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <React.Suspense
            fallback={
              <div className="h-[420px] rounded-xl border border-slate-200 bg-slate-100 animate-pulse flex items-center justify-center text-xs font-semibold text-slate-500">
                Carregando mapa interativo de rotas...
              </div>
            }
          >
            {effectiveMapProvider === 'google' ? (
              <TransporteGoogleMap
                apiKey={GOOGLE_MAPS_CLIENT_KEY}
                rotas={mapRotasForDisplay}
                selectedVeiculoId={deferredVeiculoId}
                escola={escolaMapProp}
                onSelectVeiculo={handleSelectVeiculo}
                onAuthFailure={handleGoogleAuthFailure}
                onQuotaExceeded={handleGoogleQuotaExceeded}
              />
            ) : (
              <TransporteRoteirizacaoMap
                rotas={mapRotasForDisplay}
                selectedVeiculoId={deferredVeiculoId}
                escola={escolaMapProp}
                routePathsById={routePathsById}
                onSelectVeiculo={handleSelectVeiculo}
              />
            )}
          </React.Suspense>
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
            {excedentesReais.slice(0, excedentesVisibleCount).map((item) => (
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
                  activeExcessTransferId === item.aluno.id ? (
                    <select
                      autoFocus
                      defaultValue=""
                      onBlur={() => setActiveExcessTransferId(null)}
                      onChange={(e) => {
                        const val = e.target.value;
                        setActiveExcessTransferId(null);
                        if (val) {
                          void handleAllocateExcessStudent(item, val);
                        }
                      }}
                      className="px-2.5 py-1.5 border border-indigo-400 rounded-lg bg-white text-xs font-semibold text-slate-700 shrink-0"
                    >
                      <option value="">Alocar em veículo...</option>
                      {targetVehicleOptionsGlobal.map((opt) => (
                        <option key={opt.veiculoId} value={opt.veiculoId}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveExcessTransferId(item.aluno.id)}
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0 cursor-pointer"
                    >
                      Alocar em veículo...
                    </button>
                  )
                ) : (
                  <span className="text-[11px] font-semibold text-rose-700 shrink-0">
                    Sem vagas livres na frota
                  </span>
                )}
              </div>
            ))}
            {excedentesVisibleCount < excedentesReais.length && (
              <div className="px-4 py-2.5 bg-rose-50/40 flex items-center justify-between text-xs">
                <span className="text-rose-900 tabular-nums">
                  Mostrando {Math.min(excedentesVisibleCount, excedentesReais.length)} de{' '}
                  {excedentesReais.length} excedentes
                </span>
                <button
                  type="button"
                  onClick={() => setExcedentesVisibleCount((prev) => prev + 30)}
                  className="px-3 py-1 rounded border border-rose-300 bg-white hover:bg-rose-50 font-semibold text-rose-900 cursor-pointer"
                >
                  Mostrar mais (+30)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lista vazia ou skeleton de carregamento sob demanda */}
      {rotasForTrip.length === 0 && isLoadingRotas ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-5 w-60 bg-slate-200 rounded" />
          <div className="h-16 w-full bg-slate-100 rounded-lg" />
          <div className="h-16 w-full bg-slate-100 rounded-lg" />
        </div>
      ) : rotasForTrip.length === 0 && routingMode !== 'por_condutor' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <Route className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="text-sm font-bold text-slate-800">
            Nenhuma rota gerada para {selectedViagem?.nome || 'esta viagem'} ({anoLetivoAtivo})
          </div>
          <p className="text-xs text-slate-500 max-w-lg mx-auto">
            Clique em <strong>Gerar Rotas</strong> acima para distribuir os{' '}
            <strong className="font-mono">{tripEligibility.eligible.length}</strong> alunos elegíveis entre os veículos ativos da frota.
          </p>
        </div>
      ) : rotasForTrip.length === 0 ? null : (
        /* Cartões por Veículo com Paradas Sequenciadas (com memoização e carga incremental) */
        <div className={`space-y-4 transition-opacity ${isFilterUpdating ? 'opacity-70' : ''}`}>
          {visibleRotasForCards.map((rota) => (
            <RotaCardItem
              key={rota.id}
              rota={rota}
              partnerRota={
                rota.sobeDesceAtivo
                  ? partnerRotasByVehicleId.get(rota.veiculoId) || null
                  : null
              }
              fleet={resolveRotaFleetDisplay(rota)}
              transferOptions={transferOptionsByVehicleId.get(rota.veiculoId) || []}
              exportingPdfRotaId={exportingPdfRotaId}
              onToggleLockRoute={handleToggleLockRouteStable}
              onEditRouteMeta={handleOpenEditMetaModal}
              onOpenManifestModal={handleOpenManifestModal}
              onExportManifestPdf={handleExportManifestPdfStable}
              onReorderStop={handleReorderStopStable}
              onReorderSobeDesce={handleReorderSobeDesceStable}
              onTransferStudent={handleTransferStudentStable}
            />
          ))}

          {visibleRotasForCards.length < filteredRotas.length && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 tabular-nums">
                Exibindo <strong className="text-slate-900">{visibleRotasForCards.length}</strong> de{' '}
                <strong className="text-slate-900">{filteredRotas.length}</strong> veículos com rotas nesta viagem
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleRouteCardsCount((prev) => prev + 10)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold text-slate-800 cursor-pointer"
                >
                  Mostrar mais (+{Math.min(10, filteredRotas.length - visibleRotasForCards.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleRouteCardsCount(filteredRotas.length)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 font-semibold text-white cursor-pointer"
                >
                  Mostrar todos ({filteredRotas.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de Visualização / Impressão da Folha de Bordo via Blob PDF */}
      {manifestModalRota && (() => {
        const modalFleet = resolveRotaFleetDisplay(manifestModalRota);
        const modalPartnerRota = manifestModalRota.sobeDesceAtivo
          ? partnerRotasByVehicleId.get(manifestModalRota.veiculoId) || null
          : null;
        const modalSobeDesceTimeline =
          manifestModalRota.sobeDesceAtivo &&
          modalPartnerRota &&
          modalPartnerRota.paradas.length > 0
            ? mergeSobeDesceParadasForDisplay(manifestModalRota, modalPartnerRota)
            : null;
        return (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm sm:text-base font-bold truncate">
                  Folha de Bordo — {modalFleet.identificacao}
                  {manifestModalRota.usaVeiculoReserva ? ' [Reserva]' : ''} · Placa {modalFleet.placa}
                </h4>
                <p className="text-xs text-slate-300 truncate">
                  Motorista: {modalFleet.motorista} · Capacidade / Ocupação: {modalFleet.capacidade}/
                  {modalSobeDesceTimeline
                    ? `${modalSobeDesceTimeline.peakOnboard} pico (${modalSobeDesceTimeline.totalDesembarques}↓/${modalSobeDesceTimeline.totalEmbarques}↑)`
                    : manifestModalRota.totalAlunos}{' '}
                  lugares · {manifestModalRota.viagemNome} · Ano Letivo {manifestModalRota.anoLetivo}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={
                    exportingPdfRotaId === manifestModalRota.id || isPrintingManifest
                  }
                  onClick={() => void handleExportManifestPdf(manifestModalRota)}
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
                  onClick={() => void handlePrintManifest(manifestModalRota)}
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
                    {manifestModalRota.usaVeiculoReserva ? ' · Veículo Reserva' : ''}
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
                    {modalFleet.regiao && (
                      <span>
                        <strong>Região:</strong> {modalFleet.regiao}
                      </span>
                    )}
                    <span>
                      <strong>Capacidade / Ocupação:</strong>{' '}
                      <span className="font-mono">
                        {modalFleet.capacidade}/
                        {modalSobeDesceTimeline
                          ? `${modalSobeDesceTimeline.peakOnboard} pico`
                          : manifestModalRota.totalAlunos}{' '}
                        lugares
                      </span>
                    </span>
                  </div>
                  <div>
                    <strong>Viagem:</strong>{' '}
                    {modalSobeDesceTimeline
                      ? 'Sobe-Desce 12:00 / 13:00 (Entrega + Retira Integrados)'
                      : `${manifestModalRota.viagemNome} (${
                          manifestModalRota.sentido === 'ida'
                            ? 'Ida — Recolha'
                            : 'Volta — Entrega'
                        })`}{' '}
                    · <strong>Ano Letivo:</strong>{' '}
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
                    {modalSobeDesceTimeline
                      ? `${modalSobeDesceTimeline.peakOnboard} pico (${modalSobeDesceTimeline.totalDesembarques}↓/${modalSobeDesceTimeline.totalEmbarques}↑)`
                      : `${manifestModalRota.totalAlunos} lugares`}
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
                    {modalSobeDesceTimeline && (
                      <th className="py-2 px-2 w-24">Ação / Lot.</th>
                    )}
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
                  {(modalSobeDesceTimeline
                    ? modalSobeDesceTimeline.paradas
                    : manifestModalRota.paradas
                  ).map((p, idx) => {
                    const sd = modalSobeDesceTimeline
                      ? (p as MergedSobeDesceStop)
                      : null;
                    return (
                      <tr key={sd ? `${sd.origemRotaId}_${sd.alunoId}_${idx}` : p.alunoId}>
                        <td className="py-2 px-2 font-mono font-bold">
                          {sd ? sd.sobeDesceOrdem ?? idx + 1 : p.ordem}
                        </td>
                        <td className="py-2 px-2 font-mono">{p.horarioPrevisto}</td>
                        {sd && (
                          <td className="py-2 px-2">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                sd.acaoEfetiva === 'desembarque'
                                  ? 'bg-sky-100 text-sky-900'
                                  : 'bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              {sd.acaoEfetiva === 'desembarque' ? 'DESCE 12h' : 'SOBE 13h'}
                            </span>
                            <div className="font-mono text-[10px] text-slate-600">
                              Lot. {sd.lotacaoAposEfetiva}/{modalFleet.capacidade}
                            </div>
                          </td>
                        )}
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
                    );
                  })}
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
      {Boolean(outlierMapTarget) && (
        <React.Suspense fallback={null}>
          <TransporteLeafletMapModal
            isOpen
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
        </React.Suspense>
      )}

      {/* Modal rápido de edição de Região, Condutor e Veículo da rota */}
      {editMetaRotaForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveEditMetaRota(e)}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-2xl text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-base font-bold text-slate-900">
                  Editar Região, Condutor e Veículo da Rota
                </h4>
                <p className="text-[11px] text-slate-500">
                  As alterações refletem imediatamente neste cartão e nas Folhas de Bordo (PDF e tela).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditMetaRotaForm(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fechar edição da rota"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {veiculos.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <label
                  htmlFor="rota-quick-fleet-select"
                  className="block font-semibold text-slate-700"
                >
                  Preencher a partir de outro veículo da frota (ex.: reserva) — opcional
                </label>
                <select
                  id="rota-quick-fleet-select"
                  defaultValue=""
                  onChange={(e) => {
                    const chosen = veiculos.find((v) => v.id === e.target.value);
                    if (!chosen) return;
                    const minCap = Math.max(1, editMetaRotaForm.rota.paradas.length);
                    setEditMetaRotaForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            veiculoPrefixo:
                              String(chosen.carro || '').trim() ||
                              chosen.identificacao.replace(/^Carro\s+/i, ''),
                            veiculoIdentificacao: chosen.identificacao,
                            veiculoPlaca: (chosen.placa || '').toUpperCase(),
                            veiculoTipo: chosen.tipo,
                            veiculoCapacidade: Math.max(
                              minCap,
                              Math.round(Number(chosen.capacidade) || minCap)
                            ),
                            condutorNome: chosen.condutorNome || '',
                            condutorTelefone: chosen.condutorTelefone || '',
                            regiaoRota: chosen.regiaoRota || prev.regiaoRota,
                          }
                        : prev
                    );
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-800 font-medium"
                >
                  <option value="">Selecionar veículo/condutor cadastrado...</option>
                  {veiculos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.identificacao}
                      {v.placa ? ` · ${v.placa.toUpperCase()}` : ''} ·{' '}
                      {v.condutorNome || 'Sem motorista'} ({v.capacidade} lug.
                      {!v.ativo ? ' · Reserva/Inativo' : ''})
                      {v.regiaoRota ? ` · ${v.regiaoRota}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Região / Bairros Atendidos (editável)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: Barão Geraldo, Cidade Universitária"
                  value={editMetaRotaForm.regiaoRota}
                  onChange={(e) =>
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      regiaoRota: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Nome do Condutor (Motorista)
                </label>
                <input
                  type="text"
                  placeholder="Nome do motorista"
                  value={editMetaRotaForm.condutorNome}
                  onChange={(e) =>
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      condutorNome: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Telefone do Condutor
                </label>
                <input
                  type="text"
                  placeholder="(19) 99999-9999"
                  value={editMetaRotaForm.condutorTelefone}
                  onChange={(e) =>
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      condutorTelefone: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Carro (Prefixo)
                </label>
                <input
                  type="text"
                  placeholder="Ex.: 1033"
                  value={editMetaRotaForm.veiculoPrefixo}
                  onChange={(e) => {
                    const nextPrefix = e.target.value;
                    const prevDefaultIdent = editMetaRotaForm.veiculoPrefixo
                      ? `Carro ${editMetaRotaForm.veiculoPrefixo}`
                      : '';
                    const syncIdent =
                      !editMetaRotaForm.veiculoIdentificacao ||
                      editMetaRotaForm.veiculoIdentificacao === prevDefaultIdent;
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      veiculoPrefixo: nextPrefix,
                      veiculoIdentificacao:
                        syncIdent && nextPrefix.trim()
                          ? `Carro ${nextPrefix.trim()}`
                          : editMetaRotaForm.veiculoIdentificacao,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Identificação do Veículo *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex.: Carro 1033"
                  value={editMetaRotaForm.veiculoIdentificacao}
                  onChange={(e) =>
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      veiculoIdentificacao: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Placa
                </label>
                <input
                  type="text"
                  placeholder="Ex.: FVG6101"
                  value={editMetaRotaForm.veiculoPlaca}
                  onChange={(e) =>
                    setEditMetaRotaForm({
                      ...editMetaRotaForm,
                      veiculoPlaca: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tipo
                  </label>
                  <select
                    value={normalizeTransporteVeiculoTipo(editMetaRotaForm.veiculoTipo)}
                    onChange={(e) =>
                      setEditMetaRotaForm({
                        ...editMetaRotaForm,
                        veiculoTipo: normalizeTransporteVeiculoTipo(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="van">Van</option>
                    <option value="micro-ônibus">Micro-ônibus</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Lugares
                  </label>
                  <input
                    type="number"
                    min={Math.max(1, editMetaRotaForm.rota.paradas.length)}
                    max={120}
                    required
                    value={editMetaRotaForm.veiculoCapacidade}
                    onChange={(e) =>
                      setEditMetaRotaForm({
                        ...editMetaRotaForm,
                        veiculoCapacidade: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditMetaRotaForm(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSavingMeta}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold cursor-pointer"
              >
                {isSavingMeta ? 'Salvando...' : 'Salvar Alterações'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
