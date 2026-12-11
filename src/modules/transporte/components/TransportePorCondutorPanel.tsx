import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  FileDown,
  Lock,
  Plus,
  Printer,
  Route,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import {
  formatTransporteVeiculoTipoLabel,
  TransporteRota,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  EligibleTripStudent,
  resolveDefaultTripAnchorTime,
} from '../server/routeOptimizer';
import { normalizeTextKey } from '../utils/viagensDefaults';
import { resolveRotaFleetDisplay } from '../utils/manifestPdfGenerator';

interface TransportePorCondutorPanelProps {
  selectedViagem: TransporteViagem;
  isVolta1800: boolean;
  escolaValida: boolean;
  activeVeiculos: TransporteVeiculo[];
  excludedBusesCount1800: number;
  rotasForTrip: TransporteRota[];
  eligibleStudents: EligibleTripStudent[];
  allocatedAlunoIds: Set<string>;
  selectedDriverVeiculoId: string | null;
  onSelectDriverVeiculo: (veiculoId: string) => void;
  onAddStudentToDriver: (
    veiculo: TransporteVeiculo,
    student: EligibleTripStudent
  ) => Promise<void>;
  onRemoveStudentFromDriver: (
    rota: TransporteRota,
    alunoId: string
  ) => Promise<void>;
  onReoptimizeDriverRoute: (rota: TransporteRota) => Promise<void>;
  onMoveStopManual: (
    rota: TransporteRota,
    fromIdx: number,
    toIdx: number
  ) => Promise<void>;
  onToggleLockRoute: (rota: TransporteRota) => Promise<void>;
  onOpenManifestModal: (rota: TransporteRota) => void;
  onExportManifestPdf: (rota: TransporteRota) => void;
  exportingPdfRotaId: string | null;
  isBusy: boolean;
}

export const TransportePorCondutorPanel: React.FC<TransportePorCondutorPanelProps> = ({
  selectedViagem,
  isVolta1800,
  escolaValida,
  activeVeiculos,
  excludedBusesCount1800,
  rotasForTrip,
  eligibleStudents,
  allocatedAlunoIds,
  selectedDriverVeiculoId,
  onSelectDriverVeiculo,
  onAddStudentToDriver,
  onRemoveStudentFromDriver,
  onReoptimizeDriverRoute,
  onMoveStopManual,
  onToggleLockRoute,
  onOpenManifestModal,
  onExportManifestPdf,
  exportingPdfRotaId,
  isBusy,
}) => {
  const [driverSearch, setDriverSearch] = useState<string>('');
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [visibleAvailableCount, setVisibleAvailableCount] = useState<number>(40);

  const deferredDriverSearch = useDeferredValue(driverSearch);
  const deferredStudentSearch = useDeferredValue(studentSearch);

  useEffect(() => {
    setVisibleAvailableCount(40);
  }, [deferredStudentSearch, selectedViagem.id]);

  const rotaByVeiculoId = useMemo(() => {
    const map = new Map<string, TransporteRota>();
    rotasForTrip.forEach((r) => map.set(r.veiculoId, r));
    return map;
  }, [rotasForTrip]);

  const veiculoById = useMemo(() => {
    const map = new Map<string, TransporteVeiculo>();
    activeVeiculos.forEach((v) => map.set(v.id, v));
    return map;
  }, [activeVeiculos]);

  // Se houver rotas em veículos reserva já montadas nesta viagem, garante visibilidade na lista
  const selectableVehicles = useMemo(() => {
    const seen = new Set(activeVeiculos.map((v) => v.id));
    const extras: TransporteVeiculo[] = [];
    rotasForTrip.forEach((r) => {
      if (seen.has(r.veiculoId)) return;
      seen.add(r.veiculoId);
      extras.push({
        id: r.veiculoId,
        carro: r.veiculoPrefixo || undefined,
        identificacao: r.veiculoIdentificacao,
        placa: r.veiculoPlaca || undefined,
        tipo: r.veiculoTipo,
        capacidade: r.veiculoCapacidade,
        condutorNome: r.condutorNome || '',
        condutorTelefone: r.condutorTelefone || '',
        regiaoRota: r.regiaoRota || undefined,
        monitorNome: r.monitorNome || undefined,
        monitorTelefone: r.monitorTelefone || undefined,
        ativo: true,
        statusOperacional: r.usaVeiculoReserva ? 'reserva' : 'ativo',
      });
    });
    return [...activeVeiculos, ...extras];
  }, [activeVeiculos, rotasForTrip]);

  const filteredVehicles = useMemo(() => {
    const q = normalizeTextKey(deferredDriverSearch);
    if (!q) return selectableVehicles;
    return selectableVehicles.filter((v) => {
      const hay = normalizeTextKey(
        `${v.carro || ''} ${v.identificacao} ${v.placa || ''} ${v.condutorNome || ''} ${v.regiaoRota || ''} ${formatTransporteVeiculoTipoLabel(v.tipo)}`
      );
      return hay.includes(q);
    });
  }, [selectableVehicles, deferredDriverSearch]);

  const selectedVehicle = useMemo(() => {
    if (selectedDriverVeiculoId) {
      const found = selectableVehicles.find((v) => v.id === selectedDriverVeiculoId);
      if (found) return found;
    }
    return selectableVehicles[0] || null;
  }, [selectableVehicles, selectedDriverVeiculoId]);

  const selectedRota = selectedVehicle
    ? rotaByVeiculoId.get(selectedVehicle.id) || null
    : null;

  const selectedFleet = useMemo(() => {
    if (selectedRota) {
      return resolveRotaFleetDisplay(selectedRota, veiculoById);
    }
    if (!selectedVehicle) return null;
    return {
      prefixo:
        String(selectedVehicle.carro || '').trim() ||
        selectedVehicle.identificacao.replace(/^Carro\s+/i, ''),
      identificacao: selectedVehicle.identificacao,
      placa: String(selectedVehicle.placa || '').trim().toUpperCase() || '—',
      motorista: String(selectedVehicle.condutorNome || '').trim() || 'Não informado',
      regiao: String(selectedVehicle.regiaoRota || '').trim(),
      capacidade: Math.round(Number(selectedVehicle.capacidade) || 0),
    };
  }, [selectedRota, selectedVehicle, veiculoById]);

  // Indexa clusterKey por aluno para identificar irmãos no mesmo endereço
  const eligibleByAlunoId = useMemo(() => {
    const map = new Map<string, EligibleTripStudent>();
    eligibleStudents.forEach((st) => map.set(st.aluno.id, st));
    return map;
  }, [eligibleStudents]);

  const clusterCountTrip = useMemo(() => {
    const counts = new Map<string, number>();
    eligibleStudents.forEach((st) => {
      if (!st.clusterKey) return;
      counts.set(st.clusterKey, (counts.get(st.clusterKey) || 0) + 1);
    });
    return counts;
  }, [eligibleStudents]);

  const selectedDriverClusterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (!selectedRota) return counts;
    selectedRota.paradas.forEach((p) => {
      const st = eligibleByAlunoId.get(p.alunoId);
      const key =
        st?.clusterKey ||
        `${p.lat.toFixed(4)}_${p.lng.toFixed(4)}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return counts;
  }, [selectedRota, eligibleByAlunoId]);

  const availableStudents = useMemo(() => {
    const q = normalizeTextKey(deferredStudentSearch);
    const unallocated = eligibleStudents.filter(
      (st) => !allocatedAlunoIds.has(st.aluno.id)
    );
    if (!q) return unallocated;
    return unallocated.filter((st) => {
      const hay = normalizeTextKey(
        `${st.aluno.nome} ${st.bairro || ''} ${st.enderecoTexto} ${st.aluno.turma} ${st.cidade || ''}`
      );
      return hay.includes(q);
    });
  }, [eligibleStudents, allocatedAlunoIds, deferredStudentSearch]);

  const visibleAvailable = useMemo(
    () => availableStudents.slice(0, visibleAvailableCount),
    [availableStudents, visibleAvailableCount]
  );

  const anchorTime = resolveDefaultTripAnchorTime(selectedViagem);
  const currentOccupancy = selectedRota ? selectedRota.paradas.length : 0;
  const maxCapacity = selectedVehicle
    ? Math.round(Number(selectedVehicle.capacidade) || 0)
    : 0;
  const isVehicleLocked = selectedRota?.status === 'confirmada';
  const isVehicleFull = maxCapacity > 0 && currentOccupancy >= maxCapacity;

  return (
    <div className="bg-white border border-emerald-200 rounded-xl overflow-hidden shadow-xs">
      {/* Cabeçalho do Painel Por Condutor */}
      <div className="px-4 sm:px-5 py-3.5 bg-emerald-50/80 border-b border-emerald-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-emerald-700 text-white text-[10px] font-bold uppercase tracking-wide">
            Modo Por Condutor
          </span>
          <h4 className="text-sm font-extrabold text-slate-900">
            Montagem Manual por Motorista com Otimização TSP (NN + 2-opt) —{' '}
            {selectedViagem.nome}
          </h4>
        </div>
        <div className="text-xs text-emerald-900 font-medium">
          {selectedViagem.sentido === 'ida'
            ? `Recolha → Escola (inicia no mais distante e chega às ${anchorTime})`
            : `Escola → Entrega (parte do colégio às ${anchorTime})`}
        </div>
      </div>

      {!escolaValida && (
        <div className="px-4 sm:px-5 py-3 bg-amber-50 border-b border-amber-200 text-xs font-semibold text-amber-900">
          Configure as coordenadas do Colégio em Configurações antes de montar ou reotimizar rotas por condutor.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Coluna Esquerda: Seletor de Condutor / Veículo da Frota Ativa */}
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 flex flex-col">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5 bg-white">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                Condutores / Veículos Ativos ({filteredVehicles.length})
              </span>
              {isVolta1800 && excludedBusesCount1800 > 0 && (
                <span className="px-2 py-0.5 rounded bg-cyan-50 text-cyan-800 border border-cyan-200 text-[10px] font-bold">
                  {excludedBusesCount1800} ônibus oculto(s) às 18h
                </span>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={driverSearch}
                onChange={(e) => setDriverSearch(e.target.value)}
                placeholder="Buscar motorista, prefixo ou placa..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-200/80">
            {filteredVehicles.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Nenhum veículo ativo encontrado para este filtro.
              </div>
            ) : (
              filteredVehicles.map((veiculo) => {
                const rota = rotaByVeiculoId.get(veiculo.id) || null;
                const occ = rota ? rota.paradas.length : 0;
                const cap = Math.round(Number(veiculo.capacidade) || 0);
                const isSelected = selectedVehicle?.id === veiculo.id;
                const isLocked = rota?.status === 'confirmada';
                const prefixo =
                  String(veiculo.carro || '').trim() ||
                  veiculo.identificacao.replace(/^Carro\s+/i, '');
                const tipoLabel = formatTransporteVeiculoTipoLabel(veiculo.tipo);
                const placaLabel = String(veiculo.placa || '').trim().toUpperCase() || 'Sem placa';
                const motoristaLabel =
                  String(veiculo.condutorNome || '').trim() || 'Sem motorista';

                return (
                  <button
                    key={veiculo.id}
                    type="button"
                    onClick={() => onSelectDriverVeiculo(veiculo.id)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-emerald-50 border-l-4 border-l-emerald-600'
                        : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-slate-900">
                          {prefixo}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-bold">
                          {placaLabel}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                          {tipoLabel}
                        </span>
                        {isLocked && (
                          <Lock
                            className="w-3 h-3 text-emerald-700 shrink-0"
                            aria-label="Rota confirmada"
                          />
                        )}
                      </div>
                      <div className="text-xs font-semibold text-slate-700 truncate">
                        {motoristaLabel}
                      </div>
                      {veiculo.regiaoRota && (
                        <div className="text-[11px] text-indigo-700 truncate">
                          Região: {veiculo.regiaoRota}
                        </div>
                      )}
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold tabular-nums shrink-0 ${
                        occ >= cap && cap > 0
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : occ > 0
                          ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {occ} / {cap}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Coluna Direita: Seleção de Alunos + Paradas Otimizadas do Condutor */}
        <div className="lg:col-span-8 flex flex-col">
          {!selectedVehicle || !selectedFleet ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Selecione um condutor na lista ao lado para montar ou ajustar sua rota.
            </div>
          ) : (
            <>
              {/* Barra do Condutor Selecionado */}
              <div className="p-4 border-b border-slate-200 bg-white flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900">
                      {selectedFleet.identificacao}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px] font-bold">
                      Placa: {selectedFleet.placa}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                      {formatTransporteVeiculoTipoLabel(selectedVehicle.tipo)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold tabular-nums ${
                        isVehicleFull
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      Lotação: {currentOccupancy} / {maxCapacity}
                    </span>
                    {isVehicleLocked && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Confirmada</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span>
                      Condutor:{' '}
                      <strong className="text-slate-800">
                        {selectedFleet.motorista}
                      </strong>
                    </span>
                    {selectedRota && selectedRota.paradas.length > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700">
                        <Clock className="w-3 h-3 text-slate-500" />
                        {selectedRota.horarioSaidaPrevisto} →{' '}
                        {selectedRota.horarioChegadaPrevisto} (
                        {selectedRota.distanciaTotalKm.toFixed(1)} km ·{' '}
                        {selectedRota.tempoEstimadoMin} min)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={
                      !selectedRota ||
                      selectedRota.paradas.length < 2 ||
                      isVehicleLocked ||
                      !escolaValida ||
                      isBusy
                    }
                    onClick={() => {
                      if (selectedRota) {
                        void onReoptimizeDriverRoute(selectedRota);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-bold text-indigo-800 cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Reotimizar Sequência</span>
                  </button>

                  {selectedRota && selectedRota.paradas.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onToggleLockRoute(selectedRota)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap ${
                          isVehicleLocked
                            ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                            : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {isVehicleLocked ? (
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
                        onClick={() => onOpenManifestModal(selectedRota)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Folha de Bordo</span>
                      </button>

                      <button
                        type="button"
                        disabled={exportingPdfRotaId === selectedRota.id}
                        onClick={() => onExportManifestPdf(selectedRota)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>
                          {exportingPdfRotaId === selectedRota.id
                            ? 'Gerando...'
                            : 'PDF'}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Grade Dividida: Alunos Elegíveis Disponíveis vs Paradas do Condutor */}
              <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
                {/* Subpainel 1: Alunos Elegíveis Não Alocados */}
                <div className="flex flex-col">
                  <div className="p-3.5 bg-slate-50 border-b border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                        <Users className="w-3.5 h-3.5 text-indigo-600" />
                        <span>
                          Alunos Elegíveis Disponíveis ({availableStudents.length})
                        </span>
                      </span>
                      {isVehicleFull && (
                        <span className="text-[11px] font-bold text-rose-700">
                          Capacidade máxima atingida
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Buscar por nome, bairro, endereço ou turma..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
                    {availableStudents.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        {eligibleStudents.length === allocatedAlunoIds.size
                          ? 'Todos os alunos elegíveis desta viagem já estão alocados em veículos.'
                          : 'Nenhum aluno disponível corresponde ao filtro informado.'}
                      </div>
                    ) : (
                      visibleAvailable.map((item) => {
                        const siblingInTrip =
                          (clusterCountTrip.get(item.clusterKey) || 0) > 1;
                        const siblingInThisDriver =
                          (selectedDriverClusterCounts.get(item.clusterKey) || 0) > 0;
                        const addDisabled =
                          isVehicleFull || isVehicleLocked || !escolaValida || isBusy;

                        return (
                          <div
                            key={item.aluno.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/80"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-900">
                                  {item.aluno.nome}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  · {item.aluno.turma}
                                </span>
                                {siblingInThisDriver ? (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold whitespace-nowrap">
                                    Irmão neste veículo
                                  </span>
                                ) : siblingInTrip ? (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold whitespace-nowrap">
                                    Irmão no mesmo endereço
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-600 truncate">
                                {item.enderecoTexto}
                                {item.bairro ? ` · ${item.bairro}` : ''}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={addDisabled}
                              title={
                                isVehicleLocked
                                  ? 'Destrave a rota para adicionar alunos'
                                  : isVehicleFull
                                  ? `Capacidade máxima (${maxCapacity}) atingida`
                                  : `Adicionar ${item.aluno.nome} em ${selectedFleet.identificacao}`
                              }
                              onClick={() =>
                                void onAddStudentToDriver(selectedVehicle, item)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-[11px] font-bold shrink-0 cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Adicionar</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                    {visibleAvailable.length < availableStudents.length && (
                      <div className="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between text-xs">
                        <span className="text-slate-600 tabular-nums">
                          Mostrando {visibleAvailable.length} de{' '}
                          {availableStudents.length} disponíveis
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleAvailableCount((prev) => prev + 40)
                          }
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                        >
                          Mostrar mais (+40)
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Subpainel 2: Paradas Sequenciadas do Motorista */}
                <div className="flex flex-col">
                  <div className="p-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                      <Route className="w-3.5 h-3.5 text-emerald-700" />
                      <span>
                        Ordem das Paradas ({currentOccupancy}/{maxCapacity})
                      </span>
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Setas ↑/↓ para ajuste fino manual
                    </span>
                  </div>

                  <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
                    {!selectedRota || selectedRota.paradas.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Nenhum aluno adicionado a {selectedFleet.identificacao} nesta viagem. Clique em{' '}
                        <strong>+ Adicionar</strong> ao lado para incluir alunos e calcular a sequência TSP automaticamente.
                      </div>
                    ) : (
                      selectedRota.paradas.map((parada, idx) => {
                        const st = eligibleByAlunoId.get(parada.alunoId);
                        const clusterKey =
                          st?.clusterKey ||
                          `${parada.lat.toFixed(4)}_${parada.lng.toFixed(4)}`;
                        const hasSiblingHere =
                          (selectedDriverClusterCounts.get(clusterKey) || 0) > 1;

                        return (
                          <div
                            key={parada.alunoId}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/80"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span
                                className="w-5 h-5 rounded-full text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0 mt-0.5"
                                style={{ backgroundColor: selectedRota.corHex }}
                              >
                                {parada.ordem}
                              </span>
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[11px] font-bold text-slate-700">
                                    {parada.horarioPrevisto}
                                  </span>
                                  <span className="text-xs font-bold text-slate-900">
                                    {parada.alunoNome}
                                  </span>
                                  {hasSiblingHere && (
                                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                                      Irmão neste carro
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-600 truncate">
                                  {parada.enderecoTexto}
                                  {parada.bairro ? ` · ${parada.bairro}` : ''}
                                  {' · '}
                                  <span className="font-mono text-slate-500">
                                    +{parada.distanciaAnteriorKm.toFixed(2)} km
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="inline-flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={isVehicleLocked || idx === 0 || isBusy}
                                onClick={() =>
                                  void onMoveStopManual(selectedRota, idx, idx - 1)
                                }
                                title="Subir parada"
                                className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5 text-slate-700" />
                              </button>
                              <button
                                type="button"
                                disabled={
                                  isVehicleLocked ||
                                  idx === selectedRota.paradas.length - 1 ||
                                  isBusy
                                }
                                onClick={() =>
                                  void onMoveStopManual(selectedRota, idx, idx + 1)
                                }
                                title="Descer parada"
                                className="p-1 rounded border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5 text-slate-700" />
                              </button>
                              <button
                                type="button"
                                disabled={isVehicleLocked || isBusy}
                                onClick={() =>
                                  void onRemoveStudentFromDriver(
                                    selectedRota,
                                    parada.alunoId
                                  )
                                }
                                title="Remover aluno desta rota e reotimizar sequência"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed text-rose-700 text-[11px] font-semibold cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Remover</span>
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
