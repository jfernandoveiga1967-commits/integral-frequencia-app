import React, { useEffect, useMemo, useRef, useState } from 'react';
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
} from 'lucide-react';
import { UserProfile } from '../../../types';
import {
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
  TransporteEnderecoStatus,
  TransporteTurno,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  deriveDefaultViagensIds,
  hasMinimumAddressForGeocoding,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  normalizeAnoLetivo,
  normalizeCep,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';
import {
  adjustTransporteEnderecoManual,
  deleteTransporteAluno,
  generateTransporteId,
  getActorLabel,
  saveTransporteAlunoComEndereco,
  toggleTransporteAlunoAtivo,
} from '../services/transporteFirestoreService';
import { geocodeAddressBatchViaServer } from '../services/transporteApiService';
import { TransporteLeafletMapModal } from './TransporteLeafletMapModal';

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

interface StudentFormState {
  id: string;
  nome: string;
  segmento: string;
  turma: string;
  turno: TransporteTurno;
  usaTransporte: boolean;
  viagensIds: string[];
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
  chaveCache: string | null;
  motivoPendencia: string | null;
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
  const [page, setPage] = useState(1);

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
  } | null>(null);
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alunos.filter((a) => {
      const alunoAno = normalizeAnoLetivo(a.anoLetivo, DEFAULT_ANO_LETIVO_TRANSPORTE);
      if (filterAnoLetivo !== 'todos' && String(alunoAno) !== filterAnoLetivo) {
        return false;
      }
      if (filterAtivo === 'ativos' && !a.ativo) return false;
      if (filterAtivo === 'inativos' && a.ativo) return false;
      if (filterSegmento !== 'todos' && a.segmento !== filterSegmento) return false;
      if (filterTurma !== 'todos' && a.turma !== filterTurma) return false;
      if (filterTurno !== 'todos' && a.turno !== filterTurno) return false;
      if (filterViagem !== 'todos' && !(a.viagensIds || []).includes(filterViagem)) {
        return false;
      }

      const end = enderecoByAlunoId.get(a.id);
      const status: TransporteEnderecoStatus = end?.status || 'pendente';
      if (filterStatus !== 'todos' && status !== filterStatus) return false;

      if (q) {
        const hay = `${a.nome} ${a.turma} ${a.segmento} ${alunoAno} ${a.responsavelNome || ''} ${end?.logradouro || ''} ${end?.bairro || ''} ${end?.cidade || ''}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });
  }, [
    alunos,
    enderecoByAlunoId,
    search,
    filterAnoLetivo,
    filterAtivo,
    filterSegmento,
    filterTurma,
    filterTurno,
    filterStatus,
    filterViagem,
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
      chaveCache: null,
      motivoPendencia: null,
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
      chaveCache: end?.chaveCache ?? null,
      motivoPendencia: end?.motivoPendencia ?? null,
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
      const alunoPayload: TransporteAluno = {
        id: formState.id,
        nome: formState.nome.trim(),
        segmento: formState.segmento.trim(),
        turma: formState.turma.trim(),
        turno: formState.turno,
        usaTransporte: formState.usaTransporte,
        viagensIds: formState.viagensIds,
        ...(formState.responsavelNome.trim()
          ? { responsavelNome: formState.responsavelNome.trim() }
          : {}),
        ...(formState.responsavelTelefone.trim()
          ? { responsavelTelefone: formState.responsavelTelefone.trim() }
          : {}),
        ativo: formState.ativo,
        anoLetivo: parsedAnoLetivo,
        criadoEm: formState.criadoEm || nowIso,
        atualizadoEm: nowIso,
      };

      const newCacheKey = normalizeAddressCacheKey({
        logradouro: formState.logradouro,
        numero: formState.numero,
        bairro: formState.bairro,
        cidade: formState.cidade,
        cep: formState.cep,
      });

      const addressTextChanged =
        !anteriorEndereco || anteriorEndereco.chaveCache !== newCacheKey;

      let finalLat = addressTextChanged ? null : formState.lat;
      let finalLng = addressTextChanged ? null : formState.lng;
      let finalStatus: TransporteEnderecoStatus = addressTextChanged
        ? 'pendente'
        : formState.status;
      let finalMotivo: string | null = addressTextChanged
        ? 'Aguardando geocodificação ou posicionamento manual'
        : formState.motivoPendencia;

      const shouldTryGeocode =
        formState.geocodeOnSave &&
        (addressTextChanged || finalStatus === 'pendente');

      const ok = await runConfirmedAction(
        async () => {
          let geocodeNotice: string | null = null;
          if (shouldTryGeocode) {
            const minCheck = hasMinimumAddressForGeocoding({
              logradouro: formState.logradouro,
              numero: formState.numero,
              cidade: formState.cidade,
            });
            if (!minCheck.ok) {
              finalLat = null;
              finalLng = null;
              finalStatus = 'pendente';
              finalMotivo = minCheck.reason || 'Endereço incompleto';
              geocodeNotice = `Salvo como pendente (${finalMotivo}).`;
            } else {
              const res = await geocodeAddressBatchViaServer({
                currentUser,
                enderecos: [
                  {
                    alunoId: alunoPayload.id,
                    logradouro: formState.logradouro,
                    numero: formState.numero,
                    complemento: formState.complemento,
                    bairro: formState.bairro,
                    cidade: formState.cidade,
                    cep: formState.cep,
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
                finalMotivo = item.status === 'localizado' ? null : item.motivo || null;
                if (item.serviceUnavailable || item.status === 'pendente') {
                  geocodeNotice = item.motivo || 'Mantido como pendente.';
                }
              }
            }
          }

          const enderecoPayload: TransporteEndereco = {
            alunoId: alunoPayload.id,
            logradouro: formState.logradouro.trim(),
            numero: formState.numero.trim(),
            complemento: formState.complemento.trim(),
            bairro: formState.bairro.trim(),
            cidade: formState.cidade.trim(),
            cep: normalizeCep(formState.cep),
            lat: finalLat,
            lng: finalLng,
            status: finalStatus,
            chaveCache: newCacheKey,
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
          pendingMessage: shouldTryGeocode
            ? 'Geocodificando endereço (Google Maps / fallback Nominatim) e gravando no Firestore...'
            : 'Gravando aluno do transporte no Firestore...',
          successMessage: `Aluno ${alunoPayload.nome} salvo com confirmação no Firestore.`,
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

  const handleConfirmManualPin = async (lat: number, lng: number) => {
    if (!mapTarget) return;
    setIsSavingPin(true);
    try {
      const ok = await runConfirmedAction(
        async () => {
          await adjustTransporteEnderecoManual({
            enderecoAnterior: mapTarget.endereco,
            lat,
            lng,
            actor: getActorLabel(currentUser),
          });
          await onDataUpdated();
        },
        {
          pendingMessage: 'Gravando ajuste manual do marcador...',
          successMessage: `Coordenadas de ${mapTarget.aluno.nome} salvas como ajustado_manual.`,
        }
      );
      if (ok) {
        setMapTarget(null);
      }
    } finally {
      setIsSavingPin(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de filtros e ação principal */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Aluno no Transporte</span>
          </button>
        </div>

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

                  return (
                    <tr
                      key={aluno.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        !aluno.ativo ? 'opacity-60 bg-slate-50/50' : ''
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
                      </td>

                      <td className="py-2.5 px-4">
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
                            ? 'Localizado'
                            : status === 'ajustado_manual'
                            ? 'Ajustado manual'
                            : 'Pendente'}
                        </span>
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setMapTarget({
                                aluno,
                                endereco: end || {
                                  alunoId: aluno.id,
                                  logradouro: '',
                                  numero: '',
                                  cidade: '',
                                  lat: null,
                                  lng: null,
                                  status: 'pendente',
                                  atualizadoEm: aluno.atualizadoEm,
                                },
                              })
                            }
                            title="Ajustar ponto no mapa"
                            className="p-1.5 rounded border border-slate-200 text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                          </button>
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
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    Viagens do Aluno (editável individualmente)
                  </span>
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
                            setFormState({ ...formState, viagensIds: nextIds });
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

      {/* Mapa Interativo para ajuste manual de ponto */}
      <TransporteLeafletMapModal
        isOpen={Boolean(mapTarget)}
        title={mapTarget ? `Posição no Mapa — ${mapTarget.aluno.nome}` : 'Mapa'}
        subtitle={
          mapTarget
            ? `${mapTarget.endereco.logradouro || '(Sem rua)'}${
                mapTarget.endereco.numero ? `, ${mapTarget.endereco.numero}` : ''
              }`
            : ''
        }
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
