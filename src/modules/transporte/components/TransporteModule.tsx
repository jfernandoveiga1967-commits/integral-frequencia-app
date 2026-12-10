import React, { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  Bus,
  LayoutDashboard,
  Users,
  Upload,
  MapPin,
  Clock,
  Route,
  Settings,
  RefreshCw,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import { isAdmin } from '../../../utils/authUtils';
import { useConfirmedAction } from '../../../hooks/useConfirmedAction';
import { SaveStatusBanner } from '../../../components/SaveStatusBanner';
import {
  TransporteAluno,
  TransporteAuditoria,
  TransporteConfig,
  TransporteEndereco,
  TransporteRota,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  ensureDefaultViagensSeeded,
  fetchAllTransporteAlunos,
  fetchAllTransporteAuditoria,
  fetchAllTransporteEnderecos,
  fetchAllTransporteRotas,
  fetchAllTransporteVeiculos,
  fetchAllTransporteViagens,
  fetchRecentTransporteAuditoria,
  fetchTransporteConfig,
  fetchTransporteRotasBySentido,
  fetchTransporteRotasByViagem,
  getActorLabel,
  reconcileOfficialCrescerFleetTypesInFirestore,
} from '../services/transporteFirestoreService';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  normalizeAnoLetivo,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import type {
  TransporteLoadingCollections,
  TransporteSubTab,
} from './TransporteDashboard';

const TransporteDashboard = React.lazy(() =>
  import('./TransporteDashboard').then((m) => ({
    default: m.TransporteDashboard,
  }))
);
const TransporteAlunosView = React.lazy(() =>
  import('./TransporteAlunosView').then((m) => ({
    default: m.TransporteAlunosView,
  }))
);
const TransporteImportView = React.lazy(() =>
  import('./TransporteImportView').then((m) => ({
    default: m.TransporteImportView,
  }))
);
const TransportePendenciasView = React.lazy(() =>
  import('./TransportePendenciasView').then((m) => ({
    default: m.TransportePendenciasView,
  }))
);
const TransporteCadastrosView = React.lazy(() =>
  import('./TransporteCadastrosView').then((m) => ({
    default: m.TransporteCadastrosView,
  }))
);
const TransporteRoteirizacaoView = React.lazy(() =>
  import('./TransporteRoteirizacaoView').then((m) => ({
    default: m.TransporteRoteirizacaoView,
  }))
);

const SubTabSkeleton: React.FC = () => (
  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
    <div className="h-5 w-48 bg-slate-200 rounded" />
    <div className="h-10 w-full bg-slate-100 rounded" />
    <div className="h-10 w-full bg-slate-100 rounded" />
    <div className="h-10 w-3/4 bg-slate-100 rounded" />
  </div>
);

const INITIAL_LOADING_STATE: Required<TransporteLoadingCollections> = {
  config: true,
  viagens: true,
  veiculos: true,
  alunos: true,
  enderecos: true,
  rotas: false,
  auditoria: true,
};

const IDLE_LOADING_STATE: Required<TransporteLoadingCollections> = {
  config: false,
  viagens: false,
  veiculos: false,
  alunos: false,
  enderecos: false,
  rotas: false,
  auditoria: false,
};

interface TransporteModuleProps {
  currentUser: UserProfile | null;
}

export const TransporteModule: React.FC<TransporteModuleProps> = ({
  currentUser,
}) => {
  const [activeTabHighlight, setActiveTabHighlight] = useState<TransporteSubTab>('painel');
  const [subTab, setSubTab] = useState<TransporteSubTab>('painel');
  const [, startTabTransition] = useTransition();
  const [loadingCollections, setLoadingCollections] = useState<
    Required<TransporteLoadingCollections>
  >(INITIAL_LOADING_STATE);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [alunos, setAlunos] = useState<TransporteAluno[]>([]);
  const [enderecos, setEnderecos] = useState<TransporteEndereco[]>([]);
  const [veiculos, setVeiculos] = useState<TransporteVeiculo[]>([]);
  const [viagens, setViagens] = useState<TransporteViagem[]>([]);
  const [rotas, setRotas] = useState<TransporteRota[]>([]);
  const [config, setConfig] = useState<TransporteConfig | null>(null);
  const [auditoria, setAuditoria] = useState<TransporteAuditoria[]>([]);

  const [routeSyncProgressText, setRouteSyncProgressText] = useState<
    string | null
  >(null);

  const isMountedRef = useRef<boolean>(true);
  const configRef = useRef<TransporteConfig | null>(null);
  const rotasRef = useRef<TransporteRota[]>([]);
  const activeTripIdRef = useRef<string | null>(null);
  const loadedTripKeysRef = useRef<Set<string>>(new Set());
  const inFlightTripLoadsRef = useRef<Map<string, Promise<TransporteRota[]>>>(
    new Map()
  );
  const loadedIdaYearsRef = useRef<Set<number>>(new Set());
  const loadedAllRotasRef = useRef<boolean>(false);
  const seedAttemptedRef = useRef<boolean>(false);
  const fleetReconcileAttemptedRef = useRef<boolean>(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    rotasRef.current = rotas;
  }, [rotas]);

  const confirmedAction = useConfirmedAction();

  const mergeTripRotasIntoState = useCallback(
    (
      anoLetivo: number,
      viagemId: string,
      incoming: TransporteRota[]
    ) => {
      const targetAno = normalizeAnoLetivo(
        anoLetivo,
        DEFAULT_ANO_LETIVO_TRANSPORTE
      );
      setRotas((prev) => {
        const kept = prev.filter(
          (r) =>
            !(
              r.viagemId === viagemId &&
              normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno
            )
        );
        return [...kept, ...incoming].sort((a, b) =>
          a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
        );
      });
    },
    []
  );

  const applyOptimisticTripRotas = useCallback(
    (params: {
      anoLetivo: number;
      viagemId: string;
      rotasGeradas: TransporteRota[];
      obsoleteRouteIds?: string[];
    }) => {
      const targetAno = normalizeAnoLetivo(
        params.anoLetivo,
        DEFAULT_ANO_LETIVO_TRANSPORTE
      );
      const obsoleteSet = new Set(params.obsoleteRouteIds || []);
      const replacedIds = new Set(params.rotasGeradas.map((r) => r.id));

      loadedTripKeysRef.current.add(`${targetAno}::${params.viagemId}`);
      setRotas((prev) => {
        const kept = prev.filter((r) => {
          const sameTrip =
            r.viagemId === params.viagemId &&
            normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno;
          if (!sameTrip) return true;
          if (obsoleteSet.has(r.id) || replacedIds.has(r.id)) return false;
          return r.status === 'confirmada';
        });
        return [...kept, ...params.rotasGeradas].sort((a, b) =>
          a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
        );
      });
    },
    []
  );

  const ensureTripRotasLoaded = useCallback(
    async (
      viagemId: string,
      options?: { force?: boolean }
    ): Promise<TransporteRota[]> => {
      if (!viagemId) return [];
      activeTripIdRef.current = viagemId;
      const targetAno = resolveAnoLetivoAtivo(configRef.current);
      const cacheKey = `${targetAno}::${viagemId}`;

      if (!options?.force && loadedTripKeysRef.current.has(cacheKey)) {
        return rotasRef.current.filter(
          (r) =>
            r.viagemId === viagemId &&
            normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno
        );
      }

      const existingInFlight = inFlightTripLoadsRef.current.get(cacheKey);
      if (!options?.force && existingInFlight) {
        return existingInFlight;
      }

      if (isMountedRef.current) {
        setLoadingCollections((prev) => ({ ...prev, rotas: true }));
      }

      const loadPromise = fetchTransporteRotasByViagem({
        viagemId,
        anoLetivo: targetAno,
      })
        .then((fetched) => {
          if (isMountedRef.current) {
            loadedTripKeysRef.current.add(cacheKey);
            mergeTripRotasIntoState(targetAno, viagemId, fetched);
          }
          return fetched;
        })
        .finally(() => {
          inFlightTripLoadsRef.current.delete(cacheKey);
          if (isMountedRef.current && inFlightTripLoadsRef.current.size === 0) {
            setLoadingCollections((prev) => ({ ...prev, rotas: false }));
          }
        });

      inFlightTripLoadsRef.current.set(cacheKey, loadPromise);
      return loadPromise;
    },
    [mergeTripRotasIntoState]
  );

  const ensureIdaRotasLoaded = useCallback(async (): Promise<
    TransporteRota[]
  > => {
    const targetAno = resolveAnoLetivoAtivo(configRef.current);
    if (
      loadedIdaYearsRef.current.has(targetAno) ||
      loadedAllRotasRef.current
    ) {
      return rotasRef.current.filter(
        (r) =>
          r.sentido === 'ida' &&
          normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno
      );
    }

    if (isMountedRef.current) {
      setLoadingCollections((prev) => ({ ...prev, rotas: true }));
    }
    try {
      const idaRotas = await fetchTransporteRotasBySentido({
        sentido: 'ida',
        anoLetivo: targetAno,
      });
      if (isMountedRef.current) {
        loadedIdaYearsRef.current.add(targetAno);
        setRotas((prev) => {
          const kept = prev.filter(
            (r) =>
              !(
                r.sentido === 'ida' &&
                normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno
              )
          );
          return [...kept, ...idaRotas].sort((a, b) =>
            a.veiculoIdentificacao.localeCompare(
              b.veiculoIdentificacao,
              'pt-BR'
            )
          );
        });
      }
      return idaRotas;
    } finally {
      if (isMountedRef.current && inFlightTripLoadsRef.current.size === 0) {
        setLoadingCollections((prev) => ({ ...prev, rotas: false }));
      }
    }
  }, []);

  const ensureAllRotasLoaded = useCallback(async (): Promise<
    TransporteRota[]
  > => {
    if (loadedAllRotasRef.current) {
      return rotasRef.current;
    }
    if (isMountedRef.current) {
      setLoadingCollections((prev) => ({ ...prev, rotas: true }));
    }
    try {
      const allRotas = await fetchAllTransporteRotas();
      if (isMountedRef.current) {
        loadedAllRotasRef.current = true;
        setRotas(allRotas);
      }
      return allRotas;
    } finally {
      if (isMountedRef.current && inFlightTripLoadsRef.current.size === 0) {
        setLoadingCollections((prev) => ({ ...prev, rotas: false }));
      }
    }
  }, []);

  const loadFullAuditoria = useCallback(async () => {
    if (isMountedRef.current) {
      setLoadingCollections((prev) => ({ ...prev, auditoria: true }));
    }
    try {
      const fullList = await fetchAllTransporteAuditoria();
      if (isMountedRef.current) {
        setAuditoria(fullList);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setLoadError(
          err?.message ||
            'Não foi possível carregar o histórico completo de auditoria.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingCollections((prev) => ({ ...prev, auditoria: false }));
      }
    }
  }, []);

  const loadCoreTransporteData = useCallback(
    async (options?: { resetRouteCache?: boolean; refreshActiveTrip?: boolean }) => {
      if (!isMountedRef.current) return;
      setLoadError(null);
      setLoadingCollections((prev) => ({
        ...prev,
        config: true,
        viagens: true,
        veiculos: true,
        alunos: true,
        enderecos: true,
        auditoria: true,
      }));

      if (options?.resetRouteCache) {
        loadedTripKeysRef.current.clear();
        loadedIdaYearsRef.current.clear();
        loadedAllRotasRef.current = false;
      }

      const actor = getActorLabel(currentUser);
      const failures: string[] = [];

      const runIndependent = async <T,>(
        key: keyof TransporteLoadingCollections,
        label: string,
        fetcher: () => Promise<T>,
        onResolve: (val: T) => void
      ): Promise<void> => {
        try {
          const data = await fetcher();
          if (isMountedRef.current) {
            onResolve(data);
          }
        } catch (err: any) {
          failures.push(`${label}: ${err?.message || 'falha de leitura'}`);
        } finally {
          if (isMountedRef.current) {
            setLoadingCollections((prev) => ({ ...prev, [key]: false }));
          }
        }
      };

      const coreTasks: Array<Promise<void>> = [
        runIndependent('config', 'Configurações', fetchTransporteConfig, (cfg) => {
          setConfig(cfg);
          configRef.current = cfg;
        }),
        runIndependent(
          'viagens',
          'Viagens',
          fetchAllTransporteViagens,
          (list) => {
            setViagens(list);
            // Somente quando a coleção está comprovadamente vazia, inicializa em segundo plano sem bloquear a UI
            if (list.length === 0 && !seedAttemptedRef.current) {
              seedAttemptedRef.current = true;
              void ensureDefaultViagensSeeded(actor)
                .then((seeded) => {
                  if (isMountedRef.current && seeded.length > 0) {
                    setViagens(seeded);
                  }
                })
                .catch(() => {
                  // Falha de seed em segundo plano não bloqueia a tela; usuário pode acionar na aba Viagens
                });
            }
          }
        ),
        runIndependent(
          'veiculos',
          'Frota',
          fetchAllTransporteVeiculos,
          (list) => {
            setVeiculos(list);
            if (list.length > 0 && !fleetReconcileAttemptedRef.current) {
              fleetReconcileAttemptedRef.current = true;
              void reconcileOfficialCrescerFleetTypesInFirestore({
                veiculos: list,
                actor,
              })
                .then((res) => {
                  if (isMountedRef.current && res.migratedCount > 0) {
                    setVeiculos(res.updatedVeiculos);
                  }
                })
                .catch(() => {
                  // Falha eventual de migração em segundo plano não bloqueia a exibição da tela
                });
            }
          }
        ),
        runIndependent('alunos', 'Alunos', fetchAllTransporteAlunos, setAlunos),
        runIndependent(
          'enderecos',
          'Endereços',
          fetchAllTransporteEnderecos,
          setEnderecos
        ),
        runIndependent(
          'auditoria',
          'Auditoria',
          () => fetchRecentTransporteAuditoria(30),
          setAuditoria
        ),
      ];

      if (options?.refreshActiveTrip && activeTripIdRef.current) {
        coreTasks.push(
          ensureTripRotasLoaded(activeTripIdRef.current, { force: true }).then(
            () => undefined,
            (err: any) => {
              failures.push(
                `Rotas: ${err?.message || 'falha ao atualizar rotas da viagem'}`
              );
            }
          )
        );
      }

      await Promise.allSettled(coreTasks);

      if (isMountedRef.current && failures.length > 0) {
        setLoadError(failures.join(' | '));
      }
    },
    [currentUser, ensureTripRotasLoaded]
  );

  const handleDataUpdated = useCallback(async () => {
    await loadCoreTransporteData({
      refreshActiveTrip: Boolean(activeTripIdRef.current),
    });
  }, [loadCoreTransporteData]);

  useEffect(() => {
    if (!currentUser || !isAdmin(currentUser)) {
      setLoadingCollections(IDLE_LOADING_STATE);
      return;
    }
    void loadCoreTransporteData();
  }, [currentUser, loadCoreTransporteData]);

  const handleConfigSaved = useCallback(
    async (savedConfig: TransporteConfig) => {
      setConfig(savedConfig);
      configRef.current = savedConfig;
      try {
        await loadCoreTransporteData({
          resetRouteCache: true,
          refreshActiveTrip: Boolean(activeTripIdRef.current),
        });
      } catch (err: any) {
        setLoadError(
          err?.message ||
            'Configurações salvas, mas houve falha ao atualizar a lista de auditoria.'
        );
      }
    },
    [loadCoreTransporteData]
  );

  // Guarda defensiva adicional no cliente (a validação oficial ocorre também no servidor em /api/transporte/*)
  if (!currentUser || !isAdmin(currentUser)) {
    return (
      <div className="bg-white border border-rose-200 rounded-xl p-6 text-center space-y-2">
        <p className="text-sm font-bold text-rose-800">
          Acesso restrito à Coordenação / Administração
        </p>
        <p className="text-xs text-slate-600">
          Este módulo é exclusivo para perfis administrativos autorizados.
        </p>
      </div>
    );
  }

  const isAnyLoading =
    loadingCollections.config ||
    loadingCollections.viagens ||
    loadingCollections.veiculos ||
    loadingCollections.alunos ||
    loadingCollections.enderecos ||
    loadingCollections.rotas ||
    loadingCollections.auditoria;

  const handleSelectSubTab = useCallback((nextTab: TransporteSubTab) => {
    setActiveTabHighlight(nextTab);
    startTabTransition(() => {
      setSubTab(nextTab);
    });
  }, []);

  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);

  const alunosDoAnoAtivo = useMemo(
    () =>
      alunos.filter(
        (a) => normalizeAnoLetivo(a.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      ),
    [alunos, anoLetivoAtivo]
  );

  const enderecosByAlunoId = useMemo(() => {
    const map = new Map<string, TransporteEndereco>();
    enderecos.forEach((e) => map.set(e.alunoId, e));
    return map;
  }, [enderecos]);

  const activeAlunosCount = useMemo(
    () => alunosDoAnoAtivo.filter((a) => a.ativo).length,
    [alunosDoAnoAtivo]
  );

  const pendentesCount = useMemo(
    () =>
      alunosDoAnoAtivo.filter((a) => {
        if (!a.ativo || !a.usaTransporte) return false;
        const end = enderecosByAlunoId.get(a.id);
        return !end || end.status === 'pendente';
      }).length,
    [alunosDoAnoAtivo, enderecosByAlunoId]
  );

  const rotasDoAnoCount = useMemo(
    () =>
      rotas.filter(
        (r) => normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
      ).length,
    [rotas, anoLetivoAtivo]
  );

  const navItems: Array<{
    id: TransporteSubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = useMemo(
    () => [
      {
        id: 'painel',
        label: 'Painel',
        icon: <LayoutDashboard className="w-4 h-4" />,
      },
      {
        id: 'alunos',
        label: 'Alunos do Transporte',
        icon: <Users className="w-4 h-4" />,
        badge:
          loadingCollections.alunos && alunos.length === 0
            ? undefined
            : activeAlunosCount,
      },
      {
        id: 'importar',
        label: 'Importar CSV/XLSX',
        icon: <Upload className="w-4 h-4" />,
      },
      {
        id: 'pendencias',
        label: 'Pendências de Endereço',
        icon: <MapPin className="w-4 h-4" />,
        badge:
          (loadingCollections.alunos || loadingCollections.enderecos) &&
          alunos.length === 0
            ? undefined
            : pendentesCount,
      },
      {
        id: 'veiculos',
        label: 'Veículos e Condutores',
        icon: <Bus className="w-4 h-4" />,
      },
      {
        id: 'viagens',
        label: 'Viagens',
        icon: <Clock className="w-4 h-4" />,
      },
      {
        id: 'roteirizacao',
        label: 'Roteirização',
        icon: <Route className="w-4 h-4" />,
        badge: rotasDoAnoCount > 0 ? rotasDoAnoCount : undefined,
      },
      {
        id: 'config',
        label: 'Configurações',
        icon: <Settings className="w-4 h-4" />,
      },
    ],
    [
      loadingCollections.alunos,
      loadingCollections.enderecos,
      alunos.length,
      activeAlunosCount,
      pendentesCount,
      rotasDoAnoCount,
    ]
  );

  return (
    <div className="space-y-5">
      {/* Cabeçalho do Módulo — renderizado imediatamente sem bloqueio */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-slate-900 text-white shrink-0">
            <Bus className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                Transporte Escolar — Cadastros, Mapas e Roteirização
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Ano Letivo Ativo:{' '}
              <strong className="font-mono text-slate-800">
                {anoLetivoAtivo}
              </strong>{' '}
              • Cadastro isolado • Geocodificação Google Maps / fallback Nominatim • Rotas CVRP e Folha de Bordo em Leaflet/OSM
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadCoreTransporteData({
              resetRouteCache: true,
              refreshActiveTrip: subTab === 'roteirizacao',
            });
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer self-start sm:self-center shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isAnyLoading ? 'animate-spin' : ''}`}
          />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Banner de confirmação real do Firestore */}
      <SaveStatusBanner
        isPending={confirmedAction.isPending}
        pendingText={routeSyncProgressText || confirmedAction.pendingMessage}
        successNotice={confirmedAction.successNotice}
        error={confirmedAction.error}
        onClearError={confirmedAction.clearError}
      />

      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
          {loadError}
        </div>
      )}

      {/* Navegação interna do módulo */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {navItems.map((item) => {
          const active = activeTabHighlight === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelectSubTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {typeof item.badge === 'number' && (
                <span
                  className={`font-mono tabular-nums text-[11px] px-1.5 py-0.2 rounded ${
                    active
                      ? 'bg-slate-700 text-white'
                      : item.id === 'pendencias' && item.badge > 0
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Conteúdo com code-splitting por sub-aba */}
      <React.Suspense fallback={<SubTabSkeleton />}>
        {subTab === 'painel' && (
          <TransporteDashboard
            alunos={alunos}
            enderecos={enderecos}
            veiculos={veiculos}
            viagens={viagens}
            config={config}
            auditoria={auditoria}
            loadingCollections={loadingCollections}
            onNavigate={handleSelectSubTab}
          />
        )}

        {subTab === 'alunos' && (
          <TransporteAlunosView
            alunos={alunos}
            enderecos={enderecos}
            viagens={viagens}
            config={config}
            currentUser={currentUser}
            runConfirmedAction={confirmedAction.execute}
            onDataUpdated={handleDataUpdated}
          />
        )}

        {subTab === 'importar' && (
          <TransporteImportView
            existingAlunos={alunos}
            existingEnderecos={enderecos}
            config={config}
            currentUser={currentUser}
            runConfirmedAction={confirmedAction.execute}
            onDataUpdated={handleDataUpdated}
          />
        )}

        {subTab === 'pendencias' && (
          <TransportePendenciasView
            alunos={alunos}
            enderecos={enderecos}
            config={config}
            currentUser={currentUser}
            runConfirmedAction={confirmedAction.execute}
            onDataUpdated={handleDataUpdated}
          />
        )}

        {subTab === 'roteirizacao' && (
          <TransporteRoteirizacaoView
            alunos={alunos}
            enderecos={enderecos}
            veiculos={veiculos}
            viagens={viagens}
            rotas={rotas}
            config={config}
            currentUser={currentUser}
            runConfirmedAction={confirmedAction.execute}
            onDataUpdated={handleDataUpdated}
            onNavigate={handleSelectSubTab}
            onOptimisticTripRotas={applyOptimisticTripRotas}
            onRouteSyncProgress={setRouteSyncProgressText}
            onClearConfirmedError={confirmedAction.clearError}
            loadingCollections={loadingCollections}
            isLoadingRotas={loadingCollections.rotas}
            onEnsureTripRotasLoaded={ensureTripRotasLoaded}
            onEnsureIdaRotasLoaded={ensureIdaRotasLoaded}
            onEnsureAllRotasLoaded={ensureAllRotasLoaded}
          />
        )}

        {(subTab === 'veiculos' ||
          subTab === 'viagens' ||
          subTab === 'config') && (
          <TransporteCadastrosView
            mode={subTab}
            veiculos={veiculos}
            viagens={viagens}
            config={config}
            auditoria={auditoria}
            currentUser={currentUser}
            runConfirmedAction={confirmedAction.execute}
            onDataUpdated={handleDataUpdated}
            onConfigSaved={handleConfigSaved}
            onLoadFullAuditoria={loadFullAuditoria}
            isLoadingVeiculos={loadingCollections.veiculos}
            isLoadingViagens={loadingCollections.viagens}
            isLoadingAuditoria={loadingCollections.auditoria}
            saveStatus={{
              isPending: confirmedAction.isPending,
              pendingMessage: confirmedAction.pendingMessage,
              successNotice: confirmedAction.successNotice,
              error: confirmedAction.error,
              onClearError: confirmedAction.clearError,
            }}
          />
        )}
      </React.Suspense>
    </div>
  );
};

export default TransporteModule;
