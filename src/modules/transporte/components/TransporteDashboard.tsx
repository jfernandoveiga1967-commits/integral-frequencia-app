import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  MapPin,
  AlertTriangle,
  Bus,
  ArrowRight,
  Upload,
  CheckCircle2,
  History,
  Calendar,
} from 'lucide-react';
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
  evaluateStudentTripEligibility,
  getTripEligibilityRuleDescription,
  normalizeAnoLetivo,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';

export type TransporteSubTab =
  | 'painel'
  | 'alunos'
  | 'importar'
  | 'pendencias'
  | 'veiculos'
  | 'viagens'
  | 'roteirizacao'
  | 'config';

export interface TransporteLoadingCollections {
  config?: boolean;
  viagens?: boolean;
  veiculos?: boolean;
  alunos?: boolean;
  enderecos?: boolean;
  rotas?: boolean;
  auditoria?: boolean;
}

interface TransporteDashboardProps {
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
  veiculos: TransporteVeiculo[];
  viagens: TransporteViagem[];
  config: TransporteConfig | null;
  auditoria: TransporteAuditoria[];
  loadingCollections?: TransporteLoadingCollections;
  onNavigate: (tab: TransporteSubTab) => void;
}

export const TransporteDashboard: React.FC<TransporteDashboardProps> = ({
  alunos,
  enderecos,
  veiculos,
  viagens,
  config,
  auditoria,
  loadingCollections,
  onNavigate,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);
  const [filterAnoLetivo, setFilterAnoLetivo] = useState<string>(
    String(anoLetivoAtivo)
  );
  const deferredFilterAno = useDeferredValue(filterAnoLetivo);
  const prevAnoAtivoRef = useRef<number>(anoLetivoAtivo);

  useEffect(() => {
    if (prevAnoAtivoRef.current !== anoLetivoAtivo) {
      if (filterAnoLetivo === String(prevAnoAtivoRef.current)) {
        setFilterAnoLetivo(String(anoLetivoAtivo));
      }
      prevAnoAtivoRef.current = anoLetivoAtivo;
    }
  }, [anoLetivoAtivo, filterAnoLetivo]);

  const anosDisponiveis = useMemo(() => {
    const set = new Set<number>([anoLetivoAtivo]);
    alunos.forEach((a) => {
      set.add(normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE));
    });
    return Array.from(set).sort((a, b) => b - a);
  }, [alunos, anoLetivoAtivo]);

  const alunosDoAno = useMemo(() => {
    if (deferredFilterAno === 'todos') return alunos;
    return alunos.filter(
      (a) =>
        String(normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE)) ===
        deferredFilterAno
    );
  }, [alunos, deferredFilterAno]);

  const activeAlunos = useMemo(
    () => alunosDoAno.filter((a) => a.ativo && a.usaTransporte),
    [alunosDoAno]
  );

  const { localizadosCount, pendentesCount } = useMemo(() => {
    const activeAlunoIds = new Set(activeAlunos.map((a) => a.id));
    let localizados = 0;
    for (let i = 0; i < enderecos.length; i++) {
      const e = enderecos[i];
      if (!activeAlunoIds.has(e.alunoId)) continue;
      if (e.status === 'localizado' || e.status === 'ajustado_manual') {
        localizados += 1;
      }
    }
    return {
      localizadosCount: localizados,
      pendentesCount: activeAlunos.length - localizados,
    };
  }, [activeAlunos, enderecos]);

  const { activeVeiculos, reserveVeiculosCount, capacidadePorViagem } = useMemo(() => {
    const ativos: TransporteVeiculo[] = [];
    let reservas = 0;
    let capacidade = 0;
    for (let i = 0; i < veiculos.length; i++) {
      const v = veiculos[i];
      if (v.ativo) {
        ativos.push(v);
        capacidade += Number(v.capacidade) || 0;
      } else if (v.statusOperacional === 'reserva') {
        reservas += 1;
      }
    }
    return {
      activeVeiculos: ativos,
      reserveVeiculosCount: reservas,
      capacidadePorViagem: capacidade,
    };
  }, [veiculos]);

  const viagensSummary = useMemo(() => {
    const countsByViagemId = new Map<string, number>();
    viagens.forEach((v) => countsByViagemId.set(v.id, 0));

    for (let i = 0; i < activeAlunos.length; i++) {
      const aluno = activeAlunos[i];
      for (let j = 0; j < viagens.length; j++) {
        const viagem = viagens[j];
        if (evaluateStudentTripEligibility(aluno, viagem, viagens).eligible) {
          countsByViagemId.set(
            viagem.id,
            (countsByViagemId.get(viagem.id) || 0) + 1
          );
        }
      }
    }

    return viagens.map((viagem) => {
      const alunosVinculados = countsByViagemId.get(viagem.id) || 0;
      const saldoVagas = capacidadePorViagem - alunosVinculados;
      const horario =
        viagem.sentido === 'ida'
          ? viagem.horarioLimiteChegada
          : viagem.horarioSaidaEscola;

      return {
        ...viagem,
        alunosVinculados,
        saldoVagas,
        horario,
        regraResumo: getTripEligibilityRuleDescription(viagem),
      };
    });
  }, [viagens, activeAlunos, capacidadePorViagem]);

  const escolaConfigurada = Boolean(
    config &&
      typeof config.lat === 'number' &&
      typeof config.lng === 'number' &&
      config.enderecoEscola?.trim()
  );

  return (
    <div className="space-y-6">
      {/* Filtro de Ano Letivo do Painel */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
          <span>
            Indicadores filtrados por Ano Letivo (ativo nas configurações:{' '}
            <strong className="font-mono text-slate-900">{anoLetivoAtivo}</strong>)
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label
            htmlFor="painel-ano-letivo-filter"
            className="font-semibold text-slate-700 whitespace-nowrap"
          >
            Ano Letivo:
          </label>
          <select
            id="painel-ano-letivo-filter"
            value={filterAnoLetivo}
            onChange={(e) => setFilterAnoLetivo(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800 font-semibold font-mono"
          >
            {anosDisponiveis.map((ano) => (
              <option key={ano} value={String(ano)}>
                {ano}
                {ano === anoLetivoAtivo ? ' (Ativo)' : ''}
              </option>
            ))}
            <option value="todos">Todos os anos</option>
          </select>
        </div>
      </div>

      {/* KPI Grid — Superfície plana de elevação única com números tabulares */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wide">
            <span>Alunos no Transporte</span>
            <Users className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            {loadingCollections?.alunos && alunos.length === 0 ? (
              <div className="h-8 w-16 bg-slate-200 rounded animate-pulse" />
            ) : (
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {activeAlunos.length}
              </span>
            )}
            <span className="text-xs text-slate-500 tabular-nums">
              de {alunosDoAno.length} cadastrados
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('alunos')}
            className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Gerenciar alunos</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wide">
            <span>Endereços Localizados</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            {(loadingCollections?.enderecos || loadingCollections?.alunos) &&
            enderecos.length === 0 ? (
              <div className="h-8 w-16 bg-slate-200 rounded animate-pulse" />
            ) : (
              <span className="text-2xl font-extrabold text-emerald-700 tabular-nums">
                {localizadosCount}
              </span>
            )}
            <span className="text-xs text-slate-500 tabular-nums">
              {activeAlunos.length > 0
                ? `${Math.round((localizadosCount / activeAlunos.length) * 100)}% do ativo`
                : '0%'}
            </span>
          </div>
          <span className="mt-3 text-xs text-slate-500">
            OpenStreetMap + ajustes manuais
          </span>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wide">
            <span>Pendências de Endereço</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                pendentesCount > 0 ? 'text-amber-600' : 'text-slate-400'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            {(loadingCollections?.enderecos || loadingCollections?.alunos) &&
            enderecos.length === 0 ? (
              <div className="h-8 w-16 bg-slate-200 rounded animate-pulse" />
            ) : (
              <span
                className={`text-2xl font-extrabold tabular-nums ${
                  pendentesCount > 0 ? 'text-amber-600' : 'text-slate-900'
                }`}
              >
                {pendentesCount}
              </span>
            )}
            <span className="text-xs text-slate-500">sem ponto exato</span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pendencias')}
            className="mt-3 text-xs font-semibold text-amber-700 hover:text-amber-800 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Ajustar no mapa</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wide">
            <span>Frota Ativa / Viagem</span>
            <Bus className="w-4 h-4 text-slate-700" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            {loadingCollections?.veiculos && veiculos.length === 0 ? (
              <div className="h-8 w-16 bg-slate-200 rounded animate-pulse" />
            ) : (
              <span className="text-2xl font-extrabold text-slate-900 tabular-nums">
                {capacidadePorViagem}
              </span>
            )}
            <span className="text-xs text-slate-500 tabular-nums text-right">
              vagas em {activeVeiculos.length}{' '}
              {activeVeiculos.length === 1 ? 'ativo' : 'ativos'}
              {reserveVeiculosCount > 0 ? ` (+${reserveVeiculosCount} reserva)` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('veiculos')}
            className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Cadastro de veículos</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Checklist rápido de preparação da Etapa 1 */}
      {!loadingCollections?.alunos &&
        !loadingCollections?.veiculos &&
        !loadingCollections?.config &&
        (!escolaConfigurada || activeVeiculos.length === 0 || activeAlunos.length === 0) && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 text-xs text-slate-700">
            <div className="font-bold text-slate-900 text-sm">
              Checklist de preparação para a Etapa 2 (Roteirização)
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                {activeAlunos.length > 0 ? '✓' : '○'} Alunos importados/cadastrados
              </span>
              <span>
                {activeVeiculos.length > 0 ? '✓' : '○'} Veículos e condutores ativos
              </span>
              <span>
                {escolaConfigurada ? '✓' : '○'} Local da escola definido
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('importar')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar Planilha</span>
            </button>
            {!escolaConfigurada && (
              <button
                type="button"
                onClick={() => onNavigate('config')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Configurar Escola</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Demanda vs Capacidade por Viagem */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Capacidade e Demanda por Viagem
            </h3>
            <p className="text-xs text-slate-500">
              Unidade de planejamento diário (mesma frota pode atender múltiplas viagens)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('viagens')}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap cursor-pointer"
          >
            Editar horários
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Viagem</th>
                <th className="py-2.5 px-4">Sentido</th>
                <th className="py-2.5 px-4">Horário</th>
                <th className="py-2.5 px-4 text-right">Alunos</th>
                <th className="py-2.5 px-4 text-right">Capacidade Frota</th>
                <th className="py-2.5 px-4 text-right">Saldo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {viagensSummary.length === 0 && loadingCollections?.viagens ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={6} className="py-3 px-4">
                      <div className="h-5 w-full bg-slate-100 rounded" />
                    </td>
                  </tr>
                ))
              ) : viagensSummary.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Nenhuma viagem cadastrada.
                  </td>
                </tr>
              ) : (
                viagensSummary.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-900">{v.nome}</div>
                      <div className="text-[11px] text-slate-500">
                        {v.regraResumo}
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                          v.sentido === 'ida'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-violet-50 text-violet-700 border border-violet-200'
                        }`}
                      >
                        {v.sentido === 'ida' ? 'Ida (recolha)' : 'Volta (entrega)'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                      {v.horario ? (
                        v.horario
                      ) : (
                        <span className="text-amber-700 font-sans text-[11px] font-medium">
                          Não informado
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900">
                      {v.alunosVinculados}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {capacidadePorViagem}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums font-bold ${
                        v.saldoVagas < 0
                          ? 'text-rose-600'
                          : v.saldoVagas === 0
                          ? 'text-amber-600'
                          : 'text-emerald-700'
                      }`}
                    >
                      {v.saldoVagas > 0 ? `+${v.saldoVagas}` : v.saldoVagas}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Auditoria recente */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900">
              Últimos registros de auditoria ({auditoria.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('config')}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            Ver histórico completo
          </button>
        </div>

        <div className="divide-y divide-slate-100 text-xs">
          {auditoria.length === 0 && loadingCollections?.auditoria ? (
            <div className="p-4 space-y-2 animate-pulse">
              <div className="h-6 w-full bg-slate-100 rounded" />
              <div className="h-6 w-5/6 bg-slate-100 rounded" />
            </div>
          ) : auditoria.length === 0 ? (
            <div className="py-6 text-center text-slate-500">
              Nenhuma ação registrada ainda no módulo de Transporte.
            </div>
          ) : (
            auditoria.slice(0, 6).map((item) => (
              <div
                key={item.id || `${item.quando}_${item.documentoId}`}
                className="px-4 sm:px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                    {item.acao}
                  </span>
                  <span className="text-slate-700 truncate">
                    {item.colecao} • {item.documentoId}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums shrink-0">
                  {item.quem} • {new Date(item.quando).toLocaleString('pt-BR')}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
