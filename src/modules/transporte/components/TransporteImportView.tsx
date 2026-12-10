import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import {
  ImportAnalysisResult,
  ImportColumnMapping,
  ImportFieldKey,
  TransporteAluno,
  TransporteConfig,
  TransporteEndereco,
} from '../types';
import {
  analyzeImportRows,
  IMPORT_FIELD_LABELS,
  parseSpreadsheetBuffer,
  suggestColumnMapping,
} from '../services/transporteImportService';
import {
  batchImportTransporteRecords,
  generateTransporteId,
  getActorLabel,
  updateTransporteAlunosAndEnderecosBatch,
} from '../services/transporteFirestoreService';
import { geocodeAddressBatchViaServer } from '../services/transporteApiService';
import {
  buildStudentDedupeKey,
  hasMinimumAddressForGeocoding,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  normalizeAnoLetivo,
  normalizeTextKey,
  parseFreeformAddressForGeocode,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';

interface TransporteImportViewProps {
  existingAlunos: TransporteAluno[];
  existingEnderecos: TransporteEndereco[];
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

export const TransporteImportView: React.FC<TransporteImportViewProps> = ({
  existingAlunos,
  existingEnderecos,
  config,
  currentUser,
  runConfirmedAction,
  onDataUpdated,
}) => {
  const anoLetivoAtivo = resolveAnoLetivoAtivo(config);
  const [targetAnoLetivo, setTargetAnoLetivo] = useState<number>(anoLetivoAtivo);
  const [fileName, setFileName] = useState<string>('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<ImportColumnMapping>({});
  const [analysis, setAnalysis] = useState<ImportAnalysisResult | null>(null);
  const [geocodeAfterSave, setGeocodeAfterSave] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isGeocodingBackground, setIsGeocodingBackground] = useState<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const cancelGeocodeRef = useRef<boolean>(false);
  const [progress, setProgress] = useState<{
    phase: 'saving' | 'geocoding' | 'done';
    processed: number;
    total: number;
    cacheHits: number;
    unavailableCount: number;
    warning: string | null;
    summaryText?: string;
  } | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelGeocodeRef.current = true;
    };
  }, []);

  useEffect(() => {
    setTargetAnoLetivo(anoLetivoAtivo);
  }, [anoLetivoAtivo]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const buffer = await file.arrayBuffer();
    const parsed = await parseSpreadsheetBuffer(buffer, file.name);
    setFileName(file.name);
    setHeaders(parsed.headers);
    setRawRows(parsed.rows);
    const suggested = suggestColumnMapping(parsed.headers);
    setMapping(suggested);
    setAnalysis(null);
    setProgress(null);
  };

  const handleDownloadSampleCsv = () => {
    const csvContent =
      'nome;segmento;turma;turno;usa_transporte;responsavel;telefone;logradouro;numero;complemento;bairro;cidade;cep;endereco_ida;endereco_volta\n' +
      'Lucas Mendes;Fundamental I;4º Ano B;manhã;Sim;Mariana Mendes;(19) 99999-0001;Rua Barão de Jaguara;901;;Centro;Campinas;13015-001;;\n' +
      'Sofia Andrade;EM;2ª Série EM;manhã;Sim;Carlos Andrade;(19) 99999-0002;Avenida Norte Sul;1500;Apto 42;Cambuí;Campinas;13025-320;;Rua Conceição, 220, Campinas\n';

    const blob = new Blob(['\uFEFF' + csvContent], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'modelo_transporte_escolar.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleRunPreview = () => {
    const result = analyzeImportRows({
      rows: rawRows,
      mapping,
      existingAlunos,
      defaultAnoLetivo: targetAnoLetivo,
    });
    setAnalysis(result);
    setProgress(null);
  };

  const handleConflictResolutionChange = (
    chave: string,
    resolucao: 'atualizar' | 'ignorar' | 'criar_novo'
  ) => {
    if (!analysis) return;
    setAnalysis({
      ...analysis,
      conflicts: analysis.conflicts.map((c) =>
        c.chave === chave ? { ...c, resolucao } : c
      ),
    });
  };

  const handleConfirmImport = async () => {
    if (!analysis || analysis.validRows.length === 0) return;

    const conflictByLine = new Map(
      analysis.conflicts.map((c) => [c.linha, c])
    );
    const existingByKey = new Map<string, TransporteAluno>();
    existingAlunos.forEach((a) => {
      existingByKey.set(
        buildStudentDedupeKey(
          a.nome,
          a.turma,
          normalizeAnoLetivo(a.anoLetivo, anoLetivoAtivo)
        ),
        a
      );
    });
    const endById = new Map<string, TransporteEndereco>();
    existingEnderecos.forEach((e) => endById.set(e.alunoId, e));

    const nowIso = new Date().toISOString();
    const itemsToPersist: Array<{
      aluno: TransporteAluno;
      endereco: TransporteEndereco;
      anteriorAluno?: TransporteAluno | null;
      anteriorEndereco?: TransporteEndereco | null;
    }> = [];

    let criados = 0;
    let atualizados = 0;
    let ignorados = 0;

    analysis.validRows.forEach((row) => {
      const conflict = conflictByLine.get(row.linha);
      if (conflict?.resolucao === 'ignorar') {
        ignorados += 1;
        return;
      }

      const dedupeKey = buildStudentDedupeKey(row.nome, row.turma, row.anoLetivo);
      const existingMatch =
        conflict?.resolucao === 'atualizar'
          ? existingAlunos.find((a) => a.id === conflict.alunoExistenteId) ||
            existingByKey.get(dedupeKey) ||
            null
          : null;

      const alunoId = existingMatch?.id || generateTransporteId('taluno');
      const anteriorEnd = existingMatch ? endById.get(existingMatch.id) || null : null;

      if (existingMatch) {
        atualizados += 1;
      } else {
        criados += 1;
      }

      const endIdaText = row.enderecoIda || null;
      const sameIda =
        Boolean(endIdaText) &&
        Boolean(existingMatch?.enderecoIda) &&
        normalizeTextKey(endIdaText || '') ===
          normalizeTextKey(existingMatch?.enderecoIda || '');

      const endVoltaText = row.enderecoVolta || null;
      const sameVolta =
        Boolean(endVoltaText) &&
        Boolean(existingMatch?.enderecoVolta) &&
        normalizeTextKey(endVoltaText || '') ===
          normalizeTextKey(existingMatch?.enderecoVolta || '');

      const aluno: TransporteAluno = {
        id: alunoId,
        nome: row.nome,
        segmento: row.segmento,
        turma: row.turma,
        turno: row.turno,
        usaTransporte: row.usaTransporte,
        viagensIds:
          existingMatch && existingMatch.viagensIds?.length
            ? existingMatch.viagensIds
            : row.viagensIds,
        ...(row.responsavelNome ? { responsavelNome: row.responsavelNome } : {}),
        ...(row.responsavelTelefone
          ? { responsavelTelefone: row.responsavelTelefone }
          : {}),
        enderecoIda: endIdaText,
        latIda: sameIda ? existingMatch?.latIda ?? null : null,
        lngIda: sameIda ? existingMatch?.lngIda ?? null : null,
        enderecoVolta: endVoltaText,
        latVolta: sameVolta ? existingMatch?.latVolta ?? null : null,
        lngVolta: sameVolta ? existingMatch?.lngVolta ?? null : null,
        ativo: true,
        anoLetivo: row.anoLetivo,
        criadoEm: existingMatch?.criadoEm || nowIso,
        atualizadoEm: nowIso,
      };

      const chaveCache = normalizeAddressCacheKey({
        logradouro: row.logradouro,
        numero: row.numero,
        bairro: row.bairro,
        cidade: row.cidade,
        cep: row.cep,
      });

      const unchangedLocalized =
        anteriorEnd &&
        anteriorEnd.chaveCache === chaveCache &&
        (anteriorEnd.status === 'localizado' ||
          anteriorEnd.status === 'ajustado_manual') &&
        anteriorEnd.lat !== null &&
        anteriorEnd.lng !== null;

      const minCheck = hasMinimumAddressForGeocoding({
        logradouro: row.logradouro,
        numero: row.numero,
        cidade: row.cidade,
      });

      const endereco: TransporteEndereco = {
        alunoId,
        logradouro: row.logradouro,
        numero: row.numero,
        complemento: row.complemento || '',
        bairro: row.bairro || '',
        cidade: row.cidade,
        cep: row.cep || '',
        lat: unchangedLocalized ? anteriorEnd!.lat : null,
        lng: unchangedLocalized ? anteriorEnd!.lng : null,
        status: unchangedLocalized ? anteriorEnd!.status : 'pendente',
        chaveCache,
        motivoPendencia: unchangedLocalized
          ? null
          : minCheck.ok
          ? 'Aguardando geocodificação'
          : minCheck.reason || 'Endereço incompleto',
        atualizadoEm: nowIso,
      };

      itemsToPersist.push({
        aluno,
        endereco,
        anteriorAluno: existingMatch,
        anteriorEndereco: anteriorEnd,
      });
    });

    if (itemsToPersist.length === 0) {
      await runConfirmedAction(
        async () => {
          throw new Error('Todos os registros válidos foram marcados como "Ignorar". Nada foi gravado.');
        },
        { errorMessage: 'Todos os registros foram ignorados; nenhum dado gravado.' }
      );
      return;
    }

    const startBackgroundGeocoding = async (
      toGeocode: typeof itemsToPersist,
      baseSummary: string
    ) => {
      const CHUNK_SIZE = 20;
      cancelGeocodeRef.current = false;
      if (isMountedRef.current) {
        setIsGeocodingBackground(true);
        setProgress({
          phase: 'geocoding',
          processed: 0,
          total: toGeocode.length,
          cacheHits: 0,
          unavailableCount: 0,
          warning: null,
          summaryText: baseSummary,
        });
      }

      let processed = 0;
      let cacheHits = 0;
      let unavailableCount = 0;
      let lastWarning: string | null = null;

      try {
        for (let i = 0; i < toGeocode.length; i += CHUNK_SIZE) {
          if (!isMountedRef.current || cancelGeocodeRef.current) {
            break;
          }

          const chunk = toGeocode.slice(i, i + CHUNK_SIZE);
          try {
            const mainGeoItems = chunk
              .filter(
                (it) =>
                  it.endereco.status === 'pendente' &&
                  hasMinimumAddressForGeocoding(it.endereco).ok
              )
              .map((it) => ({
                alunoId: it.aluno.id,
                logradouro: it.endereco.logradouro,
                numero: it.endereco.numero,
                complemento: it.endereco.complemento,
                bairro: it.endereco.bairro,
                cidade: it.endereco.cidade,
                cep: it.endereco.cep,
                statusAtual: it.endereco.status,
                latAtual: it.endereco.lat,
                lngAtual: it.endereco.lng,
                chaveCacheAtual: it.endereco.chaveCache,
              }));

            const altRequests: Array<{
              alunoId: string;
              parsed: ReturnType<typeof parseFreeformAddressForGeocode>;
            }> = [];
            chunk.forEach((it) => {
              const fallbackCity = it.endereco.cidade || 'Campinas';
              if (
                it.aluno.enderecoIda &&
                (it.aluno.latIda === null || it.aluno.latIda === undefined)
              ) {
                altRequests.push({
                  alunoId: `${it.aluno.id}::ida`,
                  parsed: parseFreeformAddressForGeocode(it.aluno.enderecoIda, fallbackCity),
                });
              }
              if (
                it.aluno.enderecoVolta &&
                (it.aluno.latVolta === null || it.aluno.latVolta === undefined)
              ) {
                altRequests.push({
                  alunoId: `${it.aluno.id}::volta`,
                  parsed: parseFreeformAddressForGeocode(it.aluno.enderecoVolta, fallbackCity),
                });
              }
            });

            const mainGeoRes =
              mainGeoItems.length > 0
                ? await geocodeAddressBatchViaServer({
                    currentUser,
                    chunkSize: CHUNK_SIZE,
                    enderecos: mainGeoItems,
                  })
                : { results: [], cacheHits: 0, unavailableCount: 0, warning: null };

            const altGeoRes =
              altRequests.length > 0
                ? await geocodeAddressBatchViaServer({
                    currentUser,
                    chunkSize: CHUNK_SIZE,
                    enderecos: altRequests.map((req) => ({
                      alunoId: req.alunoId,
                      logradouro: req.parsed.logradouro,
                      numero: req.parsed.numero,
                      bairro: req.parsed.bairro,
                      cidade: req.parsed.cidade,
                      cep: req.parsed.cep,
                    })),
                  })
                : { results: [], cacheHits: 0, unavailableCount: 0, warning: null };

            cacheHits += mainGeoRes.cacheHits + altGeoRes.cacheHits;
            unavailableCount += mainGeoRes.unavailableCount;
            if (mainGeoRes.warning) {
              lastWarning = mainGeoRes.warning;
            } else if (altGeoRes.warning) {
              lastWarning = altGeoRes.warning;
            }

            const geoById = new Map(
              mainGeoRes.results.map((r) => [r.alunoId || '', r])
            );
            const altByKey = new Map(
              altGeoRes.results.map((r) => [r.alunoId || '', r])
            );

            const chunkEndUpdates: TransporteEndereco[] = [];
            const chunkAlunoUpdates: TransporteAluno[] = [];

            chunk.forEach((it) => {
              const match = geoById.get(it.aluno.id);
              if (match) {
                chunkEndUpdates.push({
                  ...it.endereco,
                  cidade:
                    match.status === 'localizado' && match.cidadeCorrigida
                      ? match.cidadeCorrigida
                      : it.endereco.cidade,
                  lat: match.lat,
                  lng: match.lng,
                  status: match.status,
                  precisao: match.precisao || (match.status === 'localizado' ? 'exata' : null),
                  chaveCache: match.chaveCache || it.endereco.chaveCache,
                  motivoPendencia:
                    match.status === 'localizado'
                      ? null
                      : match.motivo || it.endereco.motivoPendencia,
                  atualizadoEm: new Date().toISOString(),
                });
              }

              const idaMatch = altByKey.get(`${it.aluno.id}::ida`);
              const voltaMatch = altByKey.get(`${it.aluno.id}::volta`);
              if (
                (idaMatch && idaMatch.status === 'localizado' && idaMatch.lat !== null && idaMatch.lng !== null) ||
                (voltaMatch && voltaMatch.status === 'localizado' && voltaMatch.lat !== null && voltaMatch.lng !== null)
              ) {
                chunkAlunoUpdates.push({
                  ...it.aluno,
                  latIda:
                    idaMatch?.status === 'localizado' && idaMatch.lat !== null
                      ? idaMatch.lat
                      : it.aluno.latIda ?? null,
                  lngIda:
                    idaMatch?.status === 'localizado' && idaMatch.lng !== null
                      ? idaMatch.lng
                      : it.aluno.lngIda ?? null,
                  latVolta:
                    voltaMatch?.status === 'localizado' && voltaMatch.lat !== null
                      ? voltaMatch.lat
                      : it.aluno.latVolta ?? null,
                  lngVolta:
                    voltaMatch?.status === 'localizado' && voltaMatch.lng !== null
                      ? voltaMatch.lng
                      : it.aluno.lngVolta ?? null,
                  atualizadoEm: new Date().toISOString(),
                });
              }
            });

            if (chunkEndUpdates.length > 0 || chunkAlunoUpdates.length > 0) {
              await updateTransporteAlunosAndEnderecosBatch({
                alunos: chunkAlunoUpdates,
                enderecos: chunkEndUpdates,
              });
            }
          } catch (chunkErr: any) {
            unavailableCount += chunk.length;
            lastWarning =
              chunkErr?.message ||
              'Falha parcial ao geocodificar um bloco; alunos já estão salvos e pendentes para reconsulta.';
          }

          processed += chunk.length;
          if (isMountedRef.current) {
            setProgress({
              phase: 'geocoding',
              processed,
              total: toGeocode.length,
              cacheHits,
              unavailableCount,
              warning: lastWarning,
              summaryText: baseSummary,
            });
          }
        }

        if (isMountedRef.current) {
          await onDataUpdated().catch(() => undefined);
        }
      } finally {
        if (isMountedRef.current) {
          const stoppedEarly = cancelGeocodeRef.current && processed < toGeocode.length;
          setIsGeocodingBackground(false);
          setProgress({
            phase: 'done',
            processed,
            total: toGeocode.length,
            cacheHits,
            unavailableCount,
            warning: lastWarning,
            summaryText: stoppedEarly
              ? `${baseSummary} Geocodificação interrompida em ${processed}/${toGeocode.length} (os demais permanecem pendentes).`
              : `${baseSummary} Geocodificação em segundo plano concluída.`,
          });
        }
      }
    };

    const totalBatches = Math.max(1, Math.ceil(itemsToPersist.length / 200));
    setIsProcessing(true);
    setProgress({
      phase: 'saving',
      processed: 0,
      total: itemsToPersist.length,
      cacheHits: 0,
      unavailableCount: 0,
      warning: null,
    });

    let saveConfirmed = false;
    try {
      saveConfirmed = await runConfirmedAction(
        async () => {
          await batchImportTransporteRecords({
            items: itemsToPersist,
            actor: getActorLabel(currentUser),
            resumoImportacao: {
              totalLidas: analysis.totalRowsRead,
              criados,
              atualizados,
              ignorados,
            },
            batchSize: 200,
            onProgress: (p) => {
              if (!isMountedRef.current) return;
              setProgress({
                phase: 'saving',
                processed: p.processed,
                total: p.total,
                cacheHits: 0,
                unavailableCount: 0,
                warning: null,
                summaryText: `Gravando lote ${p.batchIndex} de ${p.totalBatches} no Firestore...`,
              });
            },
          });

          await onDataUpdated();
        },
        {
          pendingMessage: `Gravando ${itemsToPersist.length} registro(s) em ${totalBatches} lote(s) de até 200 no Firestore...`,
          successMessage: `Importação salva no Firestore em ${totalBatches} lote(s): ${criados} criados e ${atualizados} atualizados.`,
        }
      );
    } finally {
      if (isMountedRef.current) {
        setIsProcessing(false);
      }
    }

    if (!saveConfirmed || !isMountedRef.current) {
      if (isMountedRef.current && !saveConfirmed) {
        setProgress(null);
      }
      return;
    }

    const baseSummary = `Importação confirmada (${totalBatches} lote(s)): ${criados} criados, ${atualizados} atualizados, ${ignorados} ignorados.`;
    const toGeocode = geocodeAfterSave
      ? itemsToPersist.filter(
          (item) =>
            (item.endereco.status === 'pendente' &&
              hasMinimumAddressForGeocoding(item.endereco).ok) ||
            (Boolean(item.aluno.enderecoIda) && item.aluno.latIda == null) ||
            (Boolean(item.aluno.enderecoVolta) && item.aluno.latVolta == null)
        )
      : [];

    if (toGeocode.length > 0) {
      void startBackgroundGeocoding(toGeocode, baseSummary);
    } else {
      setProgress({
        phase: 'done',
        processed: itemsToPersist.length,
        total: itemsToPersist.length,
        cacheHits: 0,
        unavailableCount: 0,
        warning: null,
        summaryText: baseSummary,
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Passo 1: Upload */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              1. Selecionar Planilha CSV ou XLSX
            </h3>
            <p className="text-xs text-slate-500">
              Grava exclusivamente nas coleções isoladas do Transporte Escolar, sem alterar a lista do Integral.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-xs">
              <span className="font-semibold text-indigo-900">Ano Letivo:</span>
              <input
                type="number"
                aria-label="Ano Letivo da importação"
                min={MIN_ANO_LETIVO_TRANSPORTE}
                max={MAX_ANO_LETIVO_TRANSPORTE}
                value={targetAnoLetivo}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) {
                    setTargetAnoLetivo(Math.trunc(val));
                    setAnalysis(null);
                  }
                }}
                className="w-20 px-1.5 py-0.5 rounded border border-indigo-300 bg-white font-mono font-bold text-slate-900 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Modelo CSV</span>
            </button>
          </div>
        </div>

        <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl p-6 cursor-pointer transition-colors bg-slate-50/50">
          <Upload className="w-7 h-7 text-indigo-600 mb-2" />
          <span className="text-xs font-bold text-slate-800">
            {fileName
              ? `Arquivo carregado: ${fileName} (${rawRows.length} linhas)`
              : 'Clique para selecionar um arquivo .CSV ou .XLSX'}
          </span>
          <span className="text-[11px] text-slate-500 mt-1">
            Nenhum dado é gravado antes da validação e confirmação final.
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={handleFileChange}
            className="hidden"
          />
        </label>
      </div>

      {/* Passo 2: Mapeamento de Colunas */}
      {headers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                2. Mapeamento de Colunas
              </h3>
              <p className="text-xs text-slate-500">
                Associe as colunas da sua planilha aos campos do Transporte Escolar.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunPreview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Validar e Pré-visualizar</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {(Object.keys(IMPORT_FIELD_LABELS) as ImportFieldKey[]).map(
              (fieldKey) => {
                const meta = IMPORT_FIELD_LABELS[fieldKey];
                return (
                  <div key={fieldKey}>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {meta.label}
                      {meta.required && <span className="text-rose-600"> *</span>}
                    </label>
                    <select
                      value={mapping[fieldKey] || ''}
                      onChange={(e) => {
                        setMapping({
                          ...mapping,
                          [fieldKey]: e.target.value || undefined,
                        });
                        setAnalysis(null);
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
                    >
                      <option value="">-- Não mapear --</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              }
            )}
          </div>
        </div>
      )}

      {/* Passo 3: Relatório de Erros, Conflitos e Pré-visualização */}
      {analysis && (
        <div className="space-y-4">
          {/* Resumo */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-slate-500 font-semibold">Linhas válidas</div>
              <div className="text-xl font-extrabold text-emerald-700 tabular-nums mt-0.5">
                {analysis.validRows.length}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-slate-500 font-semibold">Linhas com erro</div>
              <div className="text-xl font-extrabold text-rose-600 tabular-nums mt-0.5">
                {analysis.errors.length}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-slate-500 font-semibold">
                Conflitos duplicados (nome+turma)
              </div>
              <div className="text-xl font-extrabold text-amber-600 tabular-nums mt-0.5">
                {analysis.conflicts.length}
              </div>
            </div>
          </div>

          {/* Relatório de Erros */}
          {analysis.errors.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-bold text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>
                  Relatório de Erros ({analysis.errors.length} linhas ignoradas se prosseguir)
                </span>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-rose-200/70">
                {analysis.errors.map((err) => (
                  <div key={err.linha} className="py-1.5 text-rose-900">
                    <span className="font-mono font-bold">Linha {err.linha}</span>
                    {err.nome ? ` (${err.nome})` : ''}:{' '}
                    {err.mensagens.join(' ')}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Conflitos Duplicados */}
          {analysis.conflicts.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="font-bold text-amber-900">
                Conflitos de Duplicidade (Nome + Turma) — Escolha a ação por item
              </div>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {analysis.conflicts.map((conf) => (
                  <div
                    key={conf.chave}
                    className="bg-white border border-amber-200 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{conf.nome}</span>{' '}
                      <span className="text-slate-500">
                        ({conf.turma}) • Linha {conf.linha} •{' '}
                        {conf.origemConflito === 'existente'
                          ? 'Já existe no Transporte'
                          : 'Repetido na planilha'}
                      </span>
                    </div>
                    <select
                      value={conf.resolucao}
                      onChange={(e) =>
                        handleConflictResolutionChange(
                          conf.chave,
                          e.target.value as 'atualizar' | 'ignorar' | 'criar_novo'
                        )
                      }
                      className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-semibold text-slate-800"
                    >
                      {conf.origemConflito === 'existente' && (
                        <option value="atualizar">Atualizar cadastro existente</option>
                      )}
                      <option value="ignorar">Ignorar esta linha</option>
                      <option value="criar_novo">Criar novo registro separado</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pré-visualização */}
          {analysis.validRows.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-bold text-slate-800">
                  Pré-visualização ({analysis.validRows.length} registros válidos)
                </span>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={geocodeAfterSave}
                    onChange={(e) => setGeocodeAfterSave(e.target.checked)}
                  />
                  <span>Geocodificar endereços em segundo plano após gravar os lotes</span>
                </label>
              </div>

              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Linha</th>
                      <th className="py-2 px-3">Ano</th>
                      <th className="py-2 px-3">Nome</th>
                      <th className="py-2 px-3">Turma / Turno</th>
                      <th className="py-2 px-3">Endereço</th>
                      <th className="py-2 px-3">Geo Prévia</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analysis.validRows.slice(0, 50).map((row) => {
                      const minGeo = hasMinimumAddressForGeocoding(row);
                      return (
                        <tr key={row.linha}>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-500">
                            {row.linha}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">
                            {row.anoLetivo}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-900">
                            {row.nome}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            {row.turma} • {row.turno}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            <div>
                              {row.logradouro
                                ? `${row.logradouro}, ${row.numero || 's/n'} - ${row.cidade}`
                                : '(Sem endereço)'}
                            </div>
                            {(row.enderecoIda || row.enderecoVolta) && (
                              <div className="text-[10px] text-indigo-700 font-medium mt-0.5">
                                {row.enderecoIda ? `Ida alt.: ${row.enderecoIda}` : ''}
                                {row.enderecoIda && row.enderecoVolta ? ' • ' : ''}
                                {row.enderecoVolta ? `Volta alt.: ${row.enderecoVolta}` : ''}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            {minGeo.ok ? (
                              <span className="text-indigo-700 font-semibold">
                                Apto p/ consulta
                              </span>
                            ) : (
                              <span className="text-amber-700 font-semibold">
                                Pendente ({minGeo.reason})
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-600">
                  Gravação dividida em lotes de até 200 alunos no Firestore (sem aguardar geocodificação).
                </span>
                <button
                  type="button"
                  disabled={isProcessing || isGeocodingBackground}
                  onClick={handleConfirmImport}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white text-xs font-bold cursor-pointer"
                >
                  {isProcessing ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {isProcessing
                      ? 'Gravando lotes...'
                      : isGeocodingBackground
                      ? 'Geocodificando em segundo plano...'
                      : 'Confirmar Gravação no Transporte'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Barra de Progresso de Gravação e Geocodificação */}
      {progress && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-slate-900">
            <span>
              {progress.phase === 'saving'
                ? progress.summaryText || 'Gravando lotes de até 200 alunos no Firestore...'
                : progress.phase === 'geocoding'
                ? 'Geocodificando endereços em segundo plano (alunos já gravados no Firestore)...'
                : progress.summaryText || 'Processamento concluído'}
            </span>
            <div className="flex items-center gap-3">
              <span className="font-mono tabular-nums">
                {progress.processed} / {progress.total}
              </span>
              {progress.phase === 'geocoding' && (
                <button
                  type="button"
                  onClick={() => {
                    cancelGeocodeRef.current = true;
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5 text-amber-600" />
                  <span>Interromper geocodificação</span>
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all duration-300"
              style={{
                width: `${
                  progress.total > 0
                    ? Math.round((progress.processed / progress.total) * 100)
                    : 100
                }%`,
              }}
            />
          </div>

          <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 tabular-nums">
            <span>Cache utilizado: {progress.cacheHits}</span>
            <span>Indisponíveis/pendentes: {progress.unavailableCount}</span>
          </div>

          {progress.warning && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-medium">
              {progress.warning}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
