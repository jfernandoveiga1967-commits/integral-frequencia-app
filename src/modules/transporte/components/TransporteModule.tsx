import React, { useCallback, useEffect, useState } from 'react';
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
  fetchTransporteConfig,
  getActorLabel,
} from '../services/transporteFirestoreService';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  normalizeAnoLetivo,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import { TransporteDashboard, TransporteSubTab } from './TransporteDashboard';
import { TransporteAlunosView } from './TransporteAlunosView';
import { TransporteImportView } from './TransporteImportView';
import { TransportePendenciasView } from './TransportePendenciasView';
import { TransporteCadastrosView } from './TransporteCadastrosView';
import { TransporteRoteirizacaoView } from './TransporteRoteirizacaoView';

interface TransporteModuleProps {
  currentUser: UserProfile | null;
}

export const TransporteModule: React.FC<TransporteModuleProps> = ({
  currentUser,
}) => {
  const [subTab, setSubTab] = useState<TransporteSubTab>('painel');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [alunos, setAlunos] = useState<TransporteAluno[]>([]);
  const [enderecos, setEnderecos] = useState<TransporteEndereco[]>([]);
  const [veiculos, setVeiculos] = useState<TransporteVeiculo[]>([]);
  const [viagens, setViagens] = useState<TransporteViagem[]>([]);
  const [rotas, setRotas] = useState<TransporteRota[]>([]);
  const [config, setConfig] = useState<TransporteConfig | null>(null);
  const [auditoria, setAuditoria] = useState<TransporteAuditoria[]>([]);

  const [routeSyncProgressText, setRouteSyncProgressText] = useState<string | null>(null);

  const confirmedAction = useConfirmedAction();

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

  const loadAllTransporteData = useCallback(async () => {
    setLoadError(null);
    try {
      const actor = getActorLabel(currentUser);
      const seededViagens = await ensureDefaultViagensSeeded(actor);
      const [
        alunosList,
        enderecosList,
        veiculosList,
        viagensList,
        rotasList,
        configDoc,
        auditoriaList,
      ] = await Promise.all([
        fetchAllTransporteAlunos(),
        fetchAllTransporteEnderecos(),
        fetchAllTransporteVeiculos(),
        Promise.resolve(seededViagens).then((v) =>
          v.length > 0 ? v : fetchAllTransporteViagens()
        ),
        fetchAllTransporteRotas(),
        fetchTransporteConfig(),
        fetchAllTransporteAuditoria(),
      ]);

      setAlunos(alunosList);
      setEnderecos(enderecosList);
      setVeiculos(veiculosList);
      setViagens(viagensList);
      setRotas(rotasList);
      setConfig(configDoc);
      setAuditoria(auditoriaList);
    } catch (err: any) {
      setLoadError(
        err?.message ||
          'Não foi possível carregar os dados do módulo Transporte Escolar.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || !isAdmin(currentUser)) {
      setIsLoading(false);
      return;
    }
    loadAllTransporteData();
  }, [currentUser, loadAllTransporteData]);

  const handleConfigSaved = useCallback(
    async (savedConfig: TransporteConfig) => {
      setConfig(savedConfig);
      try {
        await loadAllTransporteData();
      } catch (err: any) {
        setLoadError(
          err?.message ||
            'Configurações salvas, mas houve falha ao atualizar a lista de auditoria.'
        );
      }
    },
    [loadAllTransporteData]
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

  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);

  const alunosDoAnoAtivo = alunos.filter(
    (a) => normalizeAnoLetivo(a.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
  );

  const enderecosByAlunoId = new Map<string, TransporteEndereco>();
  enderecos.forEach((e) => enderecosByAlunoId.set(e.alunoId, e));

  const pendentesCount = alunosDoAnoAtivo.filter((a) => {
    if (!a.ativo || !a.usaTransporte) return false;
    const end = enderecosByAlunoId.get(a.id);
    return !end || end.status === 'pendente';
  }).length;

  const rotasDoAnoCount = rotas.filter(
    (r) => normalizeAnoLetivo(r.anoLetivo, anoLetivoAtivo) === anoLetivoAtivo
  ).length;

  const navItems: Array<{
    id: TransporteSubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'painel',
      label: 'Painel',
      icon: <LayoutDashboard className="w-4 h-4" />,
    },
    {
      id: 'alunos',
      label: 'Alunos do Transporte',
      icon: <Users className="w-4 h-4" />,
      badge: alunosDoAnoAtivo.filter((a) => a.ativo).length,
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
      badge: pendentesCount,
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
  ];

  return (
    <div className="space-y-5">
      {/* Cabeçalho do Módulo */}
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
              Ano Letivo Ativo: <strong className="font-mono text-slate-800">{anoLetivoAtivo}</strong> • Cadastro isolado • Geocodificação Google Maps / fallback Nominatim • Rotas CVRP e Folha de Bordo em Leaflet/OSM
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsLoading(true);
            loadAllTransporteData();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer self-start sm:self-center shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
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
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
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

      {/* Conteúdo */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-5 w-48 bg-slate-200 rounded" />
          <div className="h-10 w-full bg-slate-100 rounded" />
          <div className="h-10 w-full bg-slate-100 rounded" />
          <div className="h-10 w-3/4 bg-slate-100 rounded" />
        </div>
      ) : (
        <>
          {subTab === 'painel' && (
            <TransporteDashboard
              alunos={alunos}
              enderecos={enderecos}
              veiculos={veiculos}
              viagens={viagens}
              config={config}
              auditoria={auditoria}
              onNavigate={setSubTab}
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
              onDataUpdated={loadAllTransporteData}
            />
          )}

          {subTab === 'importar' && (
            <TransporteImportView
              existingAlunos={alunos}
              existingEnderecos={enderecos}
              config={config}
              currentUser={currentUser}
              runConfirmedAction={confirmedAction.execute}
              onDataUpdated={loadAllTransporteData}
            />
          )}

          {subTab === 'pendencias' && (
            <TransportePendenciasView
              alunos={alunos}
              enderecos={enderecos}
              config={config}
              currentUser={currentUser}
              runConfirmedAction={confirmedAction.execute}
              onDataUpdated={loadAllTransporteData}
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
              onDataUpdated={loadAllTransporteData}
              onNavigate={setSubTab}
              onOptimisticTripRotas={applyOptimisticTripRotas}
              onRouteSyncProgress={setRouteSyncProgressText}
              onClearConfirmedError={confirmedAction.clearError}
            />
          )}

          {(subTab === 'veiculos' || subTab === 'viagens' || subTab === 'config') && (
            <TransporteCadastrosView
              mode={subTab}
              veiculos={veiculos}
              viagens={viagens}
              config={config}
              auditoria={auditoria}
              currentUser={currentUser}
              runConfirmedAction={confirmedAction.execute}
              onDataUpdated={loadAllTransporteData}
              onConfigSaved={handleConfigSaved}
              saveStatus={{
                isPending: confirmedAction.isPending,
                pendingMessage: confirmedAction.pendingMessage,
                successNotice: confirmedAction.successNotice,
                error: confirmedAction.error,
                onClearError: confirmedAction.clearError,
              }}
            />
          )}
        </>
      )}
    </div>
  );
};

export default TransporteModule;
