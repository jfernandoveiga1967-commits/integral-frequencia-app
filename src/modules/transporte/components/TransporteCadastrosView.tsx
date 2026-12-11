import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Bus,
  Plus,
  Edit2,
  Power,
  Trash2,
  MapPin,
  Clock,
  Settings,
  History,
  Layers,
  Eraser,
  ShieldCheck,
  Search,
  X,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import { SaveStatusBanner } from '../../../components/SaveStatusBanner';
import { ConfirmedActionError } from '../../../hooks/useConfirmedAction';
import {
  formatTransporteVeiculoTipoLabel,
  isMicroOnibusTipo,
  normalizeTransporteVeiculoTipo,
  TransporteAuditoria,
  TransporteConfig,
  TransporteVeiculo,
  TransporteViagem,
  TransporteViagemSentido,
} from '../types';
import {
  clearSimulatedTransporteFleet,
  deleteTransporteVeiculo,
  ensureDefaultViagensSeeded,
  generateSimulatedTransporteFleet,
  generateTransporteId,
  getActorLabel,
  isSimulatedTransporteVeiculo,
  saveTransporteConfig,
  saveTransporteVeiculo,
  saveTransporteViagem,
  syncOfficialCrescerFleet,
} from '../services/transporteFirestoreService';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import { extractVehiclePrefix } from '../utils/officialFleet';

const TransporteLeafletMapModal = React.lazy(() =>
  import('./TransporteLeafletMapModal').then((m) => ({
    default: m.TransporteLeafletMapModal,
  }))
);

interface TransporteSaveStatusProps {
  isPending: boolean;
  pendingMessage: string;
  successNotice: string | null;
  error: ConfirmedActionError | null;
  onClearError: () => void;
}

interface TransporteCadastrosViewProps {
  mode: 'veiculos' | 'viagens' | 'config';
  veiculos: TransporteVeiculo[];
  viagens: TransporteViagem[];
  config: TransporteConfig | null;
  auditoria: TransporteAuditoria[];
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
  onConfigSaved?: (savedConfig: TransporteConfig) => Promise<void>;
  onLoadFullAuditoria?: () => Promise<void>;
  isLoadingVeiculos?: boolean;
  isLoadingViagens?: boolean;
  isLoadingAuditoria?: boolean;
  saveStatus?: TransporteSaveStatusProps;
}

export const TransporteCadastrosView: React.FC<TransporteCadastrosViewProps> = ({
  mode,
  veiculos,
  viagens,
  config,
  auditoria,
  currentUser,
  runConfirmedAction,
  onDataUpdated,
  onConfigSaved,
  onLoadFullAuditoria,
  isLoadingVeiculos,
  isLoadingViagens,
  isLoadingAuditoria,
  saveStatus,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [veiculoSearch, setVeiculoSearch] = useState('');
  const [debouncedVeiculoSearch, setDebouncedVeiculoSearch] = useState('');
  const [veiculosVisibleCount, setVeiculosVisibleCount] = useState(30);
  const [auditoriaVisibleCount, setAuditoriaVisibleCount] = useState(30);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedVeiculoSearch(veiculoSearch);
      setVeiculosVisibleCount(30);
    }, 200);
    return () => clearTimeout(timer);
  }, [veiculoSearch]);

  const deferredVeiculoSearch = useDeferredValue(debouncedVeiculoSearch);

  const filteredVeiculos = useMemo(() => {
    const q = deferredVeiculoSearch.trim().toLowerCase();
    if (!q) return veiculos;
    return veiculos.filter((v) => {
      const tipoLabel = formatTransporteVeiculoTipoLabel(v.tipo);
      const hay = `${v.carro || ''} ${v.identificacao} ${v.placa || ''} ${v.condutorNome || ''} ${v.regiaoRota || ''} ${tipoLabel} ${v.tipo}`.toLowerCase();
      return hay.includes(q);
    });
  }, [veiculos, deferredVeiculoSearch]);

  const visibleVeiculos = useMemo(
    () => filteredVeiculos.slice(0, veiculosVisibleCount),
    [filteredVeiculos, veiculosVisibleCount]
  );

  const visibleAuditoria = useMemo(
    () => auditoria.slice(0, auditoriaVisibleCount),
    [auditoria, auditoriaVisibleCount]
  );

  // Veículo form
  const [veiculoForm, setVeiculoForm] = useState<{
    isEdit: boolean;
    data: TransporteVeiculo;
  } | null>(null);

  // Viagem form
  const [viagemForm, setViagemForm] = useState<TransporteViagem | null>(null);

  // Config form (Ano Letivo Ativo preenche com 2027; demais parâmetros sem valores assumidos)
  const [anoLetivoAtivo, setAnoLetivoAtivo] = useState<string>(
    String(resolveAnoLetivoAtivo(config))
  );
  const [enderecoEscola, setEnderecoEscola] = useState<string>(
    config?.enderecoEscola || ''
  );
  const [schoolLat, setSchoolLat] = useState<string>(
    config?.lat !== null && config?.lat !== undefined ? String(config.lat) : ''
  );
  const [schoolLng, setSchoolLng] = useState<string>(
    config?.lng !== null && config?.lng !== undefined ? String(config.lng) : ''
  );
  const [tempoParada, setTempoParada] = useState<string>(
    config?.tempoParadaPorAlunoMin !== null &&
      config?.tempoParadaPorAlunoMin !== undefined
      ? String(config.tempoParadaPorAlunoMin)
      : ''
  );
  const [folgaMinima, setFolgaMinima] = useState<string>(
    config?.folgaMinimaEntreViagensMin !== null &&
      config?.folgaMinimaEntreViagensMin !== undefined
      ? String(config.folgaMinimaEntreViagensMin)
      : ''
  );
  const [tempoMaximo, setTempoMaximo] = useState<string>(
    config?.tempoMaximoAlunoNoVeiculoMin !== null &&
      config?.tempoMaximoAlunoNoVeiculoMin !== undefined
      ? String(config.tempoMaximoAlunoNoVeiculoMin)
      : ''
  );
  const [showSchoolMapPicker, setShowSchoolMapPicker] = useState(false);

  useEffect(() => {
    setAnoLetivoAtivo(String(resolveAnoLetivoAtivo(config)));
    setEnderecoEscola(config?.enderecoEscola || '');
    setSchoolLat(
      config?.lat !== null && config?.lat !== undefined ? String(config.lat) : ''
    );
    setSchoolLng(
      config?.lng !== null && config?.lng !== undefined ? String(config.lng) : ''
    );
    setTempoParada(
      config?.tempoParadaPorAlunoMin !== null &&
        config?.tempoParadaPorAlunoMin !== undefined
        ? String(config.tempoParadaPorAlunoMin)
        : ''
    );
    setFolgaMinima(
      config?.folgaMinimaEntreViagensMin !== null &&
        config?.folgaMinimaEntreViagensMin !== undefined
        ? String(config.folgaMinimaEntreViagensMin)
        : ''
    );
    setTempoMaximo(
      config?.tempoMaximoAlunoNoVeiculoMin !== null &&
        config?.tempoMaximoAlunoNoVeiculoMin !== undefined
        ? String(config.tempoMaximoAlunoNoVeiculoMin)
        : ''
    );
  }, [config]);

  const parseOptionalNumber = (raw: string): number | null => {
    const clean = raw.trim().replace(',', '.');
    if (!clean) return null;
    const n = Number(clean);
    return Number.isFinite(n) ? n : null;
  };

  const parseStrictOptionalNumber = (raw: string, fieldLabel: string): number | null => {
    const clean = raw.trim().replace(',', '.');
    if (!clean) return null;
    const n = Number(clean);
    if (!Number.isFinite(n)) {
      throw new Error(`Valor inválido informado em "${fieldLabel}". Use apenas números.`);
    }
    return n;
  };

  // =========================================================================
  // MODO 1: VEÍCULOS E CONDUTORES
  // =========================================================================
  if (mode === 'veiculos') {
    const simulatedCount = veiculos.filter((v) =>
      isSimulatedTransporteVeiculo(v)
    ).length;
    const activeFleetCount = veiculos.filter((v) => v.ativo).length;
    const activeMicroBusesCount = veiculos.filter(
      (v) => v.ativo && isMicroOnibusTipo(v.tipo)
    ).length;
    const activeVansCount = veiculos.filter(
      (v) => v.ativo && !isMicroOnibusTipo(v.tipo)
    ).length;
    const reserveCount = veiculos.filter(
      (v) =>
        !v.ativo &&
        (v.statusOperacional === 'reserva' ||
          v.condutorNome?.trim().toUpperCase() === 'RESERVA')
    ).length;
    const totalActiveSeats = veiculos
      .filter((v) => v.ativo)
      .reduce((sum, v) => sum + (Number(v.capacidade) || 0), 0);
    const isBusy = Boolean(isSaving || saveStatus?.isPending);

    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Frota &amp; Condutores ({veiculos.length})
            </h3>
            <p className="text-xs text-slate-500">
              <strong className="text-slate-700">{activeFleetCount} ativo(s)</strong> (
              <span className="font-mono font-semibold text-indigo-700">{activeMicroBusesCount} micro-ônibus</span>
              {' · '}
              <span className="font-mono font-semibold text-slate-700">{activeVansCount} vans</span>
              {' · '}
              <span className="font-mono">{totalActiveSeats}</span> lugares disponíveis por viagem)
              {reserveCount > 0 && (
                <span className="ml-1.5 text-amber-700 font-medium">
                  · {reserveCount} reserva
                </span>
              )}
              {simulatedCount > 0 && (
                <span className="ml-1.5 font-mono text-rose-700 font-semibold">
                  · {simulatedCount} fictício(s) de simulação
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                if (isBusy) return;
                setIsSaving(true);
                try {
                  await runConfirmedAction(
                    async () => {
                      const res = await syncOfficialCrescerFleet({
                        actor: getActorLabel(currentUser),
                      });
                      await onDataUpdated();
                      return res;
                    },
                    {
                      pendingMessage:
                        'Carregando Frota Oficial Real (micro-ônibus e vans ativas + reservas) no Firestore...',
                      successMessage:
                        'Frota Oficial Real do Colégio Crescer carregada com micro-ônibus, vans ativas e reservas.',
                    }
                  );
                } finally {
                  setIsSaving(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Carregar Frota Oficial Real (48 Veículos)</span>
            </button>

            {simulatedCount > 0 && (
              <button
                type="button"
                disabled={isBusy}
                onClick={async () => {
                  if (isBusy) return;
                  setIsSaving(true);
                  try {
                    await runConfirmedAction(
                      async () => {
                        const res = await clearSimulatedTransporteFleet({
                          veiculos,
                          actor: getActorLabel(currentUser),
                        });
                        await onDataUpdated();
                        return res;
                      },
                      {
                        pendingMessage:
                          'Removendo veículos de simulação no Firestore...',
                        successMessage: `${simulatedCount} veículo(s) de simulação removido(s). Cadastros reais e alunos preservados.`,
                      }
                    );
                  } finally {
                    setIsSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Limpar Frota de Teste ({simulatedCount})</span>
              </button>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={async () => {
                if (isBusy) return;
                setIsSaving(true);
                try {
                  await runConfirmedAction(
                    async () => {
                      const res = await generateSimulatedTransporteFleet({
                        actor: getActorLabel(currentUser),
                      });
                      await onDataUpdated();
                      return res;
                    },
                    {
                      pendingMessage:
                        'Gerando frota de teste (50 Vans + 2 Micro-ônibus) no Firestore...',
                      successMessage:
                        'Frota de teste criada no Firestore: 50 Vans (Van 01 a 50) + 2 Micro-ônibus (Micro-ônibus 01 e 02).',
                    }
                  );
                } finally {
                  setIsSaving(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed text-slate-700 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Simular Frota Teste</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() =>
                setVeiculoForm({
                  isEdit: false,
                  data: {
                    id: generateTransporteId('veic'),
                    carro: '',
                    identificacao: '',
                    placa: '',
                    tipo: 'van',
                    capacidade: 19,
                    condutorNome: '',
                    condutorTelefone: '',
                    regiaoRota: '',
                    monitorNome: '',
                    monitorTelefone: '',
                    ativo: true,
                    statusOperacional: 'ativo',
                  },
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Novo Veículo</span>
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {veiculos.length > 0 && (
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={veiculoSearch}
                  onChange={(e) => setVeiculoSearch(e.target.value)}
                  placeholder="Buscar por carro (prefixo), placa, motorista, região ou tipo..."
                  className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-lg bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">
                Exibindo <strong className="text-slate-800">{visibleVeiculos.length}</strong> de{' '}
                <strong className="text-slate-800">{filteredVeiculos.length}</strong> veículos
              </span>
            </div>
          )}

          {veiculos.length === 0 && isLoadingVeiculos ? (
            <div className="p-6 space-y-2.5 animate-pulse">
              <div className="h-4 w-40 bg-slate-200 rounded" />
              <div className="h-9 w-full bg-slate-100 rounded" />
              <div className="h-9 w-full bg-slate-100 rounded" />
              <div className="h-9 w-5/6 bg-slate-100 rounded" />
            </div>
          ) : filteredVeiculos.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-1">
              <Bus className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-800">
                {veiculos.length === 0
                  ? 'Nenhum veículo cadastrado ainda'
                  : 'Nenhum veículo corresponde à busca'}
              </p>
              <p className="text-xs text-slate-500">
                {veiculos.length === 0
                  ? 'Clique em "Carregar Frota Oficial Real (48 Veículos)" ou cadastre manualmente.'
                  : 'Tente buscar por outro prefixo, placa ou nome de motorista.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-4">Carro (Prefixo)</th>
                    <th className="py-2.5 px-4">Placa</th>
                    <th className="py-2.5 px-4">Motorista / Monitor</th>
                    <th className="py-2.5 px-4">Região da Rota</th>
                    <th className="py-2.5 px-4">Tipo</th>
                    <th className="py-2.5 px-4 text-right">Capacidade</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleVeiculos.map((v) => {
                    const isSim = isSimulatedTransporteVeiculo(v);
                    const prefixo = extractVehiclePrefix(v);
                    const isReserva =
                      !v.ativo &&
                      (v.statusOperacional === 'reserva' ||
                        v.condutorNome?.trim().toUpperCase() === 'RESERVA');
                    return (
                      <tr
                        key={v.id}
                        className={`hover:bg-slate-50/70 ${
                          !v.ativo ? 'opacity-75 bg-slate-50/40' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-extrabold text-slate-900">
                              {prefixo}
                            </span>
                            {v.identificacao && v.identificacao !== prefixo && (
                              <span className="text-[11px] text-slate-500">
                                ({v.identificacao})
                              </span>
                            )}
                            {isSim && (
                              <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-800 border border-rose-200">
                                Fictício
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {v.placa ? v.placa.toUpperCase() : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          <div className="font-semibold text-slate-900">
                            {v.condutorNome || '—'}
                          </div>
                          {v.condutorTelefone && (
                            <div className="text-[11px] text-slate-500 font-mono">
                              {v.condutorTelefone}
                            </div>
                          )}
                          {v.monitorNome && (
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              Monitor: {v.monitorNome}
                              {v.monitorTelefone ? ` (${v.monitorTelefone})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 max-w-[200px]">
                          {v.regiaoRota ? (
                            <span className="inline-block px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-medium">
                              {v.regiaoRota}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <select
                            aria-label={`Tipo do veículo ${prefixo}`}
                            value={normalizeTransporteVeiculoTipo(v.tipo)}
                            disabled={isBusy}
                            onChange={async (e) => {
                              const nextTipo = normalizeTransporteVeiculoTipo(e.target.value);
                              if (nextTipo === normalizeTransporteVeiculoTipo(v.tipo) || isBusy) return;
                              setIsSaving(true);
                              try {
                                await runConfirmedAction(
                                  async () => {
                                    await saveTransporteVeiculo({
                                      veiculo: {
                                        ...v,
                                        tipo: nextTipo,
                                      },
                                      anterior: v,
                                      actor: getActorLabel(currentUser),
                                    });
                                    await onDataUpdated();
                                  },
                                  {
                                    pendingMessage: `Atualizando tipo do ${v.identificacao} para ${formatTransporteVeiculoTipoLabel(nextTipo)}...`,
                                    successMessage: `${v.identificacao} atualizado para ${formatTransporteVeiculoTipoLabel(nextTipo)}.`,
                                  }
                                );
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                            className={`px-2 py-1 rounded-lg border text-xs font-semibold cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/20 ${
                              isMicroOnibusTipo(v.tipo)
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            <option value="van">Van</option>
                            <option value="micro-ônibus">Micro-ônibus</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {v.capacidade} lugares
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${
                              v.ativo
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isReserva
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {v.ativo ? 'Ativo' : isReserva ? 'Reserva' : 'Inativo'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setVeiculoForm({
                                  isEdit: true,
                                  data: {
                                    ...v,
                                    carro: v.carro || extractVehiclePrefix(v),
                                  },
                                })
                              }
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              title="Editar veículo"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const nextAtivo = !v.ativo;
                                const nextStatusOp: TransporteVeiculo['statusOperacional'] =
                                  nextAtivo
                                    ? 'ativo'
                                    : v.condutorNome?.trim().toUpperCase() === 'RESERVA'
                                    ? 'reserva'
                                    : 'inativo';
                                await runConfirmedAction(
                                  async () => {
                                    await saveTransporteVeiculo({
                                      veiculo: {
                                        ...v,
                                        ativo: nextAtivo,
                                        statusOperacional: nextStatusOp,
                                      },
                                      anterior: v,
                                      actor: getActorLabel(currentUser),
                                    });
                                    await onDataUpdated();
                                  },
                                  {
                                    pendingMessage: 'Atualizando status do veículo...',
                                    successMessage: `Veículo ${v.identificacao} ${
                                      nextAtivo ? 'ativado' : 'desativado'
                                    }.`,
                                  }
                                );
                              }}
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                              title={v.ativo ? 'Desativar' : 'Ativar'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Remover veículo "${v.identificacao}" (${v.placa || 'sem placa'})?`
                                  )
                                ) {
                                  return;
                                }
                                await runConfirmedAction(
                                  async () => {
                                    await deleteTransporteVeiculo({
                                      veiculo: v,
                                      actor: getActorLabel(currentUser),
                                    });
                                    await onDataUpdated();
                                  },
                                  {
                                    pendingMessage: 'Removendo veículo...',
                                    successMessage: `Veículo ${v.identificacao} removido.`,
                                  }
                                );
                              }}
                              className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="Excluir veículo"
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
              {visibleVeiculos.length < filteredVeiculos.length && (
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 tabular-nums">
                    Mostrando {visibleVeiculos.length} de {filteredVeiculos.length} veículos
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVeiculosVisibleCount((prev) => prev + 30)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                    >
                      Mostrar mais (+{Math.min(30, filteredVeiculos.length - visibleVeiculos.length)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setVeiculosVisibleCount(filteredVeiculos.length)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 font-semibold text-white cursor-pointer"
                    >
                      Mostrar todos ({filteredVeiculos.length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {veiculoForm && (
          <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const prefixClean = (veiculoForm.data.carro || '').trim();
                const identClean =
                  veiculoForm.data.identificacao.trim() ||
                  (prefixClean ? `Carro ${prefixClean}` : '');
                if (isSaving || !identClean) return;
                setIsSaving(true);
                try {
                  const anterior = veiculoForm.isEdit
                    ? veiculos.find((x) => x.id === veiculoForm.data.id) || null
                    : null;
                  const ok = await runConfirmedAction(
                    async () => {
                      const statusOp =
                        veiculoForm.data.statusOperacional ||
                        (veiculoForm.data.ativo ? 'ativo' : 'inativo');
                      await saveTransporteVeiculo({
                        veiculo: {
                          ...veiculoForm.data,
                          carro: prefixClean || extractVehiclePrefix(veiculoForm.data),
                          identificacao: identClean,
                          placa: (veiculoForm.data.placa || '').trim().toUpperCase(),
                          condutorNome: veiculoForm.data.condutorNome.trim(),
                          condutorTelefone: veiculoForm.data.condutorTelefone.trim(),
                          regiaoRota: (veiculoForm.data.regiaoRota || '').trim(),
                          monitorNome: (veiculoForm.data.monitorNome || '').trim(),
                          monitorTelefone: (veiculoForm.data.monitorTelefone || '').trim(),
                          capacidade: Number(veiculoForm.data.capacidade) || 1,
                          ativo: statusOp === 'ativo',
                          statusOperacional: statusOp,
                        },
                        anterior,
                        actor: getActorLabel(currentUser),
                      });
                      await onDataUpdated();
                    },
                    {
                      pendingMessage: 'Salvando veículo no Firestore...',
                      successMessage: 'Veículo salvo com confirmação.',
                    }
                  );
                  if (ok) setVeiculoForm(null);
                } finally {
                  setIsSaving(false);
                }
              }}
              className="bg-white rounded-2xl border border-slate-200 w-full max-w-lg p-5 space-y-4 shadow-xl text-xs"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-base font-bold text-slate-900">
                  {veiculoForm.isEdit ? 'Editar Veículo' : 'Novo Veículo'}
                </h4>
                <button
                  type="button"
                  onClick={() => setVeiculoForm(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Carro (Prefixo) *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex.: 1033"
                    value={veiculoForm.data.carro || ''}
                    onChange={(e) => {
                      const nextCarro = e.target.value;
                      const prevDefaultIdent = veiculoForm.data.carro
                        ? `Carro ${veiculoForm.data.carro}`
                        : '';
                      const shouldSyncIdent =
                        !veiculoForm.data.identificacao ||
                        veiculoForm.data.identificacao === prevDefaultIdent;
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          carro: nextCarro,
                          identificacao: shouldSyncIdent && nextCarro.trim()
                            ? `Carro ${nextCarro.trim()}`
                            : veiculoForm.data.identificacao,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Placa *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex.: FVG6101"
                    value={veiculoForm.data.placa || ''}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: { ...veiculoForm.data, placa: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono uppercase"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Identificação Exibida *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex.: Carro 1033"
                    value={veiculoForm.data.identificacao}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: { ...veiculoForm.data, identificacao: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Status *
                  </label>
                  <select
                    value={
                      veiculoForm.data.statusOperacional ||
                      (veiculoForm.data.ativo ? 'ativo' : 'inativo')
                    }
                    onChange={(e) => {
                      const st = e.target.value as 'ativo' | 'reserva' | 'inativo';
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          ativo: st === 'ativo',
                          statusOperacional: st,
                        },
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ativo">Ativo (Em Operação)</option>
                    <option value="reserva">Reserva</option>
                    <option value="inativo">Inativo</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tipo *
                  </label>
                  <select
                    value={normalizeTransporteVeiculoTipo(veiculoForm.data.tipo)}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          tipo: normalizeTransporteVeiculoTipo(e.target.value),
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="van">Van</option>
                    <option value="micro-ônibus">Micro-ônibus</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Capacidade (lugares) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    required
                    value={veiculoForm.data.capacidade}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          capacidade: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Motorista
                  </label>
                  <input
                    type="text"
                    value={veiculoForm.data.condutorNome}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: { ...veiculoForm.data, condutorNome: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone do Motorista
                  </label>
                  <input
                    type="text"
                    value={veiculoForm.data.condutorTelefone}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          condutorTelefone: e.target.value,
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome do Monitor (opcional)
                  </label>
                  <input
                    type="text"
                    value={veiculoForm.data.monitorNome || ''}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: { ...veiculoForm.data, monitorNome: e.target.value },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Telefone do Monitor (opcional)
                  </label>
                  <input
                    type="text"
                    value={veiculoForm.data.monitorTelefone || ''}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          monitorTelefone: e.target.value,
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Região / Bairros da Rota (opcional — usado no modo Por Região)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Barão Geraldo, Cidade Universitária, Mansões Santo Antônio"
                    value={veiculoForm.data.regiaoRota || ''}
                    onChange={(e) =>
                      setVeiculoForm({
                        ...veiculoForm,
                        data: {
                          ...veiculoForm.data,
                          regiaoRota: e.target.value,
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Separe múltiplos bairros por vírgula. Também é possível editar região, motorista e veículo diretamente em cada rota gerada.
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVeiculoForm(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold cursor-pointer"
                >
                  {isSaving ? 'Salvando...' : 'Salvar Veículo'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // MODO 2: VIAGENS PADRÃO E HORÁRIOS
  // =========================================================================
  if (mode === 'viagens') {
    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Viagens do Dia ({viagens.length})
            </h3>
            <p className="text-xs text-slate-500">
              Os horários iniciam vazios até que a administração informe os horários oficiais de chegada/saída.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              setViagemForm({
                id: generateTransporteId('viagem'),
                nome: '',
                sentido: 'ida',
                horarioLimiteChegada: null,
                horarioSaidaEscola: null,
                ordem: viagens.length + 1,
                regraAlunosAtendidos: {
                  descricao: '',
                },
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nova Viagem</span>
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          {viagens.length === 0 && isLoadingViagens ? (
            <div className="p-5 space-y-3 animate-pulse">
              <div className="h-12 w-full bg-slate-100 rounded-lg" />
              <div className="h-12 w-full bg-slate-100 rounded-lg" />
              <div className="h-12 w-full bg-slate-100 rounded-lg" />
            </div>
          ) : viagens.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3">
              <p className="text-xs text-slate-600">
                Nenhuma viagem cadastrada ainda no Firestore.
              </p>
              <button
                type="button"
                disabled={isSaving}
                onClick={async () => {
                  if (isSaving) return;
                  setIsSaving(true);
                  try {
                    await runConfirmedAction(
                      async () => {
                        await ensureDefaultViagensSeeded(getActorLabel(currentUser));
                        await onDataUpdated();
                      },
                      {
                        pendingMessage: 'Inicializando as 5 viagens padrão no Firestore...',
                        successMessage: '5 viagens padrão inicializadas com sucesso.',
                      }
                    );
                  } finally {
                    setIsSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Inicializar 5 Viagens Padrão</span>
              </button>
            </div>
          ) : (
            viagens.map((v) => {
            const horario =
              v.sentido === 'ida'
                ? v.horarioLimiteChegada
                : v.horarioSaidaEscola;

            return (
              <div
                key={v.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-indigo-600" />
                    <span className="text-sm font-bold text-slate-900">
                      {v.nome}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 uppercase">
                      {v.sentido}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    {v.regraAlunosAtendidos?.descricao || 'Sem descrição'}
                  </p>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {v.sentido === 'ida'
                      ? 'Horário limite de chegada na escola: '
                      : 'Horário de saída da escola: '}
                    <span className="font-mono font-bold text-slate-900">
                      {horario || 'Não informado (vazio)'}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setViagemForm({ ...v })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0 self-start sm:self-center"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>Editar Horário / Regra</span>
                </button>
              </div>
            );
          })
          )}
        </div>

        {viagemForm && (
          <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (isSaving || !viagemForm.nome.trim()) return;
                setIsSaving(true);
                try {
                  const anterior =
                    viagens.find((x) => x.id === viagemForm.id) || null;
                  const ok = await runConfirmedAction(
                    async () => {
                      await saveTransporteViagem({
                        viagem: {
                          ...viagemForm,
                          nome: viagemForm.nome.trim(),
                          horarioLimiteChegada:
                            viagemForm.sentido === 'ida'
                              ? viagemForm.horarioLimiteChegada?.trim() || null
                              : null,
                          horarioSaidaEscola:
                            viagemForm.sentido === 'volta'
                              ? viagemForm.horarioSaidaEscola?.trim() || null
                              : null,
                        },
                        anterior,
                        actor: getActorLabel(currentUser),
                      });
                      await onDataUpdated();
                    },
                    {
                      pendingMessage: 'Salvando viagem no Firestore...',
                      successMessage: `Viagem "${viagemForm.nome}" salva.`,
                    }
                  );
                  if (ok) setViagemForm(null);
                } finally {
                  setIsSaving(false);
                }
              }}
              className="bg-white rounded-2xl border border-slate-200 w-full max-w-md p-5 space-y-4 shadow-xl text-xs"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-base font-bold text-slate-900">
                  Editar Viagem
                </h4>
                <button
                  type="button"
                  onClick={() => setViagemForm(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Nome da Viagem *
                  </label>
                  <input
                    type="text"
                    required
                    value={viagemForm.nome}
                    onChange={(e) =>
                      setViagemForm({ ...viagemForm, nome: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Sentido *
                  </label>
                  <select
                    value={viagemForm.sentido}
                    onChange={(e) =>
                      setViagemForm({
                        ...viagemForm,
                        sentido: e.target.value as TransporteViagemSentido,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ida">Ida (recolha até a escola)</option>
                    <option value="volta">Volta (saída da escola)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {viagemForm.sentido === 'ida'
                      ? 'Horário limite de chegada (HH:mm — deixe vazio se indefinido)'
                      : 'Horário de saída da escola (HH:mm — deixe vazio se indefinido)'}
                  </label>
                  <input
                    type="time"
                    value={
                      viagemForm.sentido === 'ida'
                        ? viagemForm.horarioLimiteChegada || ''
                        : viagemForm.horarioSaidaEscola || ''
                    }
                    onChange={(e) =>
                      setViagemForm(
                        viagemForm.sentido === 'ida'
                          ? {
                              ...viagemForm,
                              horarioLimiteChegada: e.target.value || null,
                            }
                          : {
                              ...viagemForm,
                              horarioSaidaEscola: e.target.value || null,
                            }
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Regra de alunos atendidos
                  </label>
                  <input
                    type="text"
                    value={viagemForm.regraAlunosAtendidos?.descricao || ''}
                    onChange={(e) =>
                      setViagemForm({
                        ...viagemForm,
                        regraAlunosAtendidos: {
                          ...viagemForm.regraAlunosAtendidos,
                          descricao: e.target.value,
                        },
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setViagemForm(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold cursor-pointer"
                >
                  {isSaving ? 'Salvando...' : 'Salvar Viagem'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // MODO 3: CONFIGURAÇÕES (SEM VALORES ASSUMIDOS) E AUDITORIA COMPLETA
  // =========================================================================
  return (
    <div className="space-y-6">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (isSaving) return;
          setIsSaving(true);
          try {
            const ok = await runConfirmedAction(
              async () => {
                const anoTrimmed = anoLetivoAtivo.trim();
                const parsedAnoAtivo = anoTrimmed
                  ? Number(anoTrimmed)
                  : DEFAULT_ANO_LETIVO_TRANSPORTE;
                if (
                  !Number.isInteger(parsedAnoAtivo) ||
                  parsedAnoAtivo < MIN_ANO_LETIVO_TRANSPORTE ||
                  parsedAnoAtivo > MAX_ANO_LETIVO_TRANSPORTE
                ) {
                  throw new Error(
                    `Informe um Ano Letivo Ativo válido entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE} (ex.: ${DEFAULT_ANO_LETIVO_TRANSPORTE}).`
                  );
                }

                const latNum = parseStrictOptionalNumber(
                  schoolLat,
                  'Latitude da Escola'
                );
                const lngNum = parseStrictOptionalNumber(
                  schoolLng,
                  'Longitude da Escola'
                );
                const paradaNum = parseStrictOptionalNumber(
                  tempoParada,
                  'Tempo de parada por aluno'
                );
                const folgaNum = parseStrictOptionalNumber(
                  folgaMinima,
                  'Folga mínima entre viagens'
                );
                const maxNum = parseStrictOptionalNumber(
                  tempoMaximo,
                  'Tempo máximo do aluno no veículo'
                );

                const savedConfig = await saveTransporteConfig({
                  config: {
                    anoLetivoAtivo: parsedAnoAtivo,
                    enderecoEscola: enderecoEscola.trim(),
                    lat: latNum,
                    lng: lngNum,
                    tempoParadaPorAlunoMin: paradaNum,
                    folgaMinimaEntreViagensMin: folgaNum,
                    tempoMaximoAlunoNoVeiculoMin: maxNum,
                    atualizadoEm: new Date().toISOString(),
                  },
                  anterior: config,
                  actor: getActorLabel(currentUser),
                });

                if (onConfigSaved) {
                  await onConfigSaved(savedConfig);
                } else {
                  await onDataUpdated();
                }
                return savedConfig;
              },
              {
                pendingMessage: 'Salvando configurações do transporte no Firestore...',
                successMessage: 'Configurações do Transporte Escolar salvas.',
              }
            );
            return ok;
          } finally {
            setIsSaving(false);
          }
        }}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-indigo-600" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Configurações Operacionais (Base para Etapa 2)
              </h3>
              <p className="text-xs text-slate-500">
                Nenhum valor é assumido automaticamente; preencha conforme a operação da escola.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSchoolMapPicker(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-300 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold cursor-pointer shrink-0"
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Marcar Escola no Mapa</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Ano Letivo Ativo *
            </label>
            <input
              type="number"
              min={MIN_ANO_LETIVO_TRANSPORTE}
              max={MAX_ANO_LETIVO_TRANSPORTE}
              required
              placeholder={String(DEFAULT_ANO_LETIVO_TRANSPORTE)}
              value={anoLetivoAtivo}
              onChange={(e) => setAnoLetivoAtivo(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Novos cadastros e importações usam este ano por padrão (2027).
            </p>
          </div>

          <div className="sm:col-span-2">
            <label className="block font-semibold text-slate-700 mb-1">
              Endereço da Escola
            </label>
            <input
              type="text"
              placeholder="Informe o endereço completo da escola"
              value={enderecoEscola}
              onChange={(e) => setEnderecoEscola(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Latitude da Escola
            </label>
            <input
              type="text"
              placeholder="Deixe vazio ou marque no mapa"
              value={schoolLat}
              onChange={(e) => setSchoolLat(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Longitude da Escola
            </label>
            <input
              type="text"
              placeholder="Deixe vazio ou marque no mapa"
              value={schoolLng}
              onChange={(e) => setSchoolLng(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Tempo de parada por aluno (min)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Não definido"
              value={tempoParada}
              onChange={(e) => setTempoParada(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Folga mínima entre viagens do mesmo veículo (min)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Não definido"
              value={folgaMinima}
              onChange={(e) => setFolgaMinima(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Tempo máximo do aluno no veículo (min)
            </label>
            <input
              type="number"
              min={0}
              placeholder="Não definido"
              value={tempoMaximo}
              onChange={(e) => setTempoMaximo(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
        </div>

        {saveStatus && (
          <SaveStatusBanner
            compact
            id="transporte-config-save-banner"
            isPending={saveStatus.isPending}
            pendingText={saveStatus.pendingMessage}
            successNotice={saveStatus.successNotice}
            error={saveStatus.error}
            onClearError={saveStatus.onClearError}
          />
        )}

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={isSaving || saveStatus?.isPending}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold cursor-pointer"
          >
            {isSaving || saveStatus?.isPending ? 'Salvando...' : 'Salvar Configurações'}
          </button>
        </div>
      </form>

      {/* Histórico Completo de Auditoria */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Auditoria de Transporte ({auditoria.length} eventos)
            </h3>
          </div>
          {onLoadFullAuditoria && (
            <button
              type="button"
              disabled={isLoadingAuditoria}
              onClick={() => void onLoadFullAuditoria()}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {isLoadingAuditoria ? 'Carregando...' : 'Carregar histórico completo'}
            </button>
          )}
        </div>

        {auditoria.length === 0 && isLoadingAuditoria ? (
          <div className="p-5 space-y-2 animate-pulse">
            <div className="h-8 w-full bg-slate-100 rounded" />
            <div className="h-8 w-full bg-slate-100 rounded" />
            <div className="h-8 w-3/4 bg-slate-100 rounded" />
          </div>
        ) : auditoria.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Nenhum evento de auditoria registrado.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="py-2 px-4">Quando</th>
                  <th className="py-2 px-4">Quem</th>
                  <th className="py-2 px-4">Ação</th>
                  <th className="py-2 px-4">Coleção / Documento</th>
                  <th className="py-2 px-4">Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleAuditoria.map((log) => (
                  <tr key={log.id || `${log.quando}_${log.documentoId}`}>
                    <td className="py-2 px-4 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(log.quando).toLocaleString('pt-BR')}
                    </td>
                    <td className="py-2 px-4 text-slate-800">{log.quem}</td>
                    <td className="py-2 px-4">
                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
                        {log.acao}
                      </span>
                    </td>
                    <td className="py-2 px-4 text-slate-700 font-mono text-[11px]">
                      {log.colecao} / {log.documentoId}
                    </td>
                    <td className="py-2 px-4 max-w-xs truncate font-mono text-[11px] text-slate-500">
                      {JSON.stringify({
                        anterior: log.valorAnterior,
                        novo: log.valorNovo,
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visibleAuditoria.length < auditoria.length && (
              <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 tabular-nums">
                  Mostrando {visibleAuditoria.length} de {auditoria.length} eventos
                </span>
                <button
                  type="button"
                  onClick={() => setAuditoriaVisibleCount((prev) => prev + 30)}
                  className="px-3 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-800 cursor-pointer"
                >
                  Mostrar mais (+{Math.min(30, auditoria.length - visibleAuditoria.length)})
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {showSchoolMapPicker && (
        <React.Suspense fallback={null}>
          <TransporteLeafletMapModal
            isOpen
            title="Selecionar Localização da Escola"
            subtitle={enderecoEscola || 'Posicione o pino sobre o portão de embarque/desembarque'}
            defaultSearchQuery={enderecoEscola}
            currentUser={currentUser}
            initialLat={parseOptionalNumber(schoolLat)}
            initialLng={parseOptionalNumber(schoolLng)}
            onConfirm={(lat, lng) => {
              setSchoolLat(lat.toFixed(6));
              setSchoolLng(lng.toFixed(6));
              setShowSchoolMapPicker(false);
            }}
            onClose={() => setShowSchoolMapPicker(false)}
          />
        </React.Suspense>
      )}
    </div>
  );
};
