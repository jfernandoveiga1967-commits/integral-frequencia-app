import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapPin,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  Search,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import {
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteEnderecoPrecisao,
  TransporteEnderecoStatus,
} from '../types';
import { geocodeAddressBatchViaServer } from '../services/transporteApiService';
import {
  adjustTransporteEnderecoManual,
  getActorLabel,
  saveTransporteAlunoComEndereco,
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
import { TransporteLeafletMapModal } from './TransporteLeafletMapModal';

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
  const [statusFilter, setStatusFilter] = useState<'pendente' | 'todos'>('pendente');
  const [filterAnoLetivo, setFilterAnoLetivo] = useState<string>(
    String(anoLetivoAtivo)
  );
  const prevAnoAtivoRef = useRef<number>(anoLetivoAtivo);
  const [search, setSearch] = useState('');
  const [editingEndereco, setEditingEndereco] = useState<{
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
  } | null>(null);
  const [mapTarget, setMapTarget] = useState<{
    aluno: TransporteAluno;
    endereco: TransporteEndereco;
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

  const anosDisponiveis = useMemo(() => {
    const set = new Set<number>([anoLetivoAtivo]);
    alunos.forEach((a) => {
      set.add(normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE));
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [alunos, anoLetivoAtivo]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alunos
      .filter((a) => {
        if (!a.ativo || !a.usaTransporte) return false;
        if (filterAnoLetivo !== 'todos') {
          const ano = normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
          if (String(ano) !== filterAnoLetivo) return false;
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
        return { aluno, endereco };
      })
      .filter(({ aluno, endereco }) => {
        if (statusFilter === 'pendente' && endereco.status !== 'pendente') {
          return false;
        }
        if (q) {
          const hay = `${aluno.nome} ${aluno.turma} ${endereco.logradouro} ${endereco.bairro || ''} ${endereco.cidade}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      });
  }, [alunos, enderecoByAlunoId, statusFilter, filterAnoLetivo, search]);

  const handleConfirmManualPin = async (lat: number, lng: number): Promise<boolean> => {
    if (!mapTarget) return false;
    setIsSavingPin(true);
    try {
      const ok = await runConfirmedAction(
        async () => {
          await adjustTransporteEnderecoManual({
            alunoId: mapTarget.aluno.id,
            enderecoAnterior: mapTarget.endereco,
            lat,
            lng,
            actor: getActorLabel(currentUser),
          });
          await onDataUpdated();
        },
        {
          pendingMessage: 'Salvando ajuste manual de coordenadas no Firestore...',
          successMessage: `Posição de ${mapTarget.aluno.nome} marcada como ajustado_manual e registrada na auditoria.`,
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
    if (!minCheck.ok && !hasCep8) {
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
            extractCepDigits(endereco.cep).length === 8)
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
          Exibindo <strong className="text-slate-800">{rows.length}</strong> registro(s) do Transporte Escolar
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
          {rows.map(({ aluno, endereco }) => (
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
                <button
                  type="button"
                  onClick={() => setMapTarget({ aluno, endereco })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Posicionar no Mapa</span>
                </button>
              </div>
            </div>
          ))}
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
      <TransporteLeafletMapModal
        isOpen={Boolean(mapTarget)}
        title={mapTarget ? `Ajuste Manual — ${mapTarget.aluno.nome}` : 'Mapa'}
        subtitle={
          mapTarget
            ? `${mapTarget.endereco.logradouro || '(Sem rua)'}${
                mapTarget.endereco.numero ? `, ${mapTarget.endereco.numero}` : ''
              } • ${mapTarget.endereco.cidade || ''}`
            : ''
        }
        defaultSearchQuery={mapTarget ? formatMainAddressText(mapTarget.endereco) : ''}
        currentUser={currentUser}
        initialLat={mapTarget?.endereco.lat ?? null}
        initialLng={mapTarget?.endereco.lng ?? null}
        schoolLat={config?.lat ?? null}
        schoolLng={config?.lng ?? null}
        isSaving={isSavingPin}
        onConfirm={handleConfirmManualPin}
        onClose={() => setMapTarget(null)}
      />
    </div>
  );
};
