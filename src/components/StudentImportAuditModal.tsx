import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import { AttendanceRecord, Student } from '../types';
import {
  analyzeStudentImportBatches,
  AuditedStudentEntry,
  DetectedImportBatch,
  downloadAuditBackupJson,
  executeImportRevert,
  ImportAuditResult,
  ImportBackupSnapshot,
} from '../services/studentImportAuditService';

interface StudentImportAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialAnoLetivo: number;
  students: Student[];
  records: AttendanceRecord[];
  actorName: string;
  onStudentsUpdated: (updatedList: Student[]) => void;
  onNotify: (msg: { text: string; type: 'success' | 'error' }) => void;
}

type AuditFilter = 'ALL' | 'TO_DELETE' | 'TO_RESTORE' | 'PROTECTED';
type NonBackupActionMode = 'DELETE' | 'INACTIVATE';

export const StudentImportAuditModal: React.FC<StudentImportAuditModalProps> = ({
  isOpen,
  onClose,
  initialAnoLetivo,
  students,
  records,
  actorName,
  onStudentsUpdated,
  onNotify,
}) => {
  const [targetYear, setTargetYear] = useState<number>(initialAnoLetivo || 2026);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<ImportAuditResult | null>(null);
  const [selectedBatchKey, setSelectedBatchKey] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filterMode, setFilterMode] = useState<AuditFilter>('ALL');
  const [turmaFilter, setTurmaFilter] = useState<string>('TODAS');
  const [searchTerm, setSearchTerm] = useState('');
  const [actionMode, setActionMode] = useState<NonBackupActionMode>('DELETE');
  const [recreateBackupDeleted, setRecreateBackupDeleted] = useState(true);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [lastSummary, setLastSummary] = useState<string | null>(null);

  const runAudit = async (yearToAudit: number) => {
    setIsLoading(true);
    setLoadError(null);
    setLastSummary(null);
    setConfirmChecked(false);
    try {
      const res = await analyzeStudentImportBatches(yearToAudit, records);
      setAuditResult(res);
      if (res.batches.length > 0) {
        // Pré-seleciona o lote em massa mais recente (>= 5 alunos), senão o mais recente geral
        const newestLarge = res.batches.find((b) => b.studentCount >= 5) || res.batches[0];
        setSelectedBatchKey(newestLarge.batchKey);
        const preSelected = new Set<string>();
        newestLarge.entries.forEach((entry) => {
          if (entry.recommendedAction === 'DELETE' || entry.recommendedAction === 'RESTORE') {
            preSelected.add(entry.student.id);
          }
        });
        setSelectedIds(preSelected);
      } else {
        setSelectedBatchKey(null);
        setSelectedIds(new Set());
      }
      setFilterMode('ALL');
      setTurmaFilter('TODAS');
      setSearchTerm('');
    } catch (err: any) {
      console.error('[StudentImportAuditModal] Erro ao auditar:', err);
      setLoadError(err?.message || 'Erro ao consultar o Firestore para auditoria.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const yr = initialAnoLetivo || 2026;
    setTargetYear(yr);
    runAudit(yr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const selectedBatch: DetectedImportBatch | null = useMemo(() => {
    if (!auditResult || !selectedBatchKey) return null;
    return auditResult.batches.find((b) => b.batchKey === selectedBatchKey) || null;
  }, [auditResult, selectedBatchKey]);

  const handleSelectBatch = (batch: DetectedImportBatch) => {
    setSelectedBatchKey(batch.batchKey);
    const nextSelected = new Set<string>();
    batch.entries.forEach((entry) => {
      if (entry.recommendedAction === 'DELETE' || entry.recommendedAction === 'RESTORE') {
        nextSelected.add(entry.student.id);
      }
    });
    setSelectedIds(nextSelected);
    setConfirmChecked(false);
    setFilterMode('ALL');
    setTurmaFilter('TODAS');
  };

  const availableTurmas = useMemo(() => {
    if (!selectedBatch) return [];
    const set = new Set<string>();
    selectedBatch.entries.forEach((e) => {
      if (e.student.turma) set.add(e.student.turma);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [selectedBatch]);

  const filteredEntries = useMemo(() => {
    if (!selectedBatch) return [];
    const q = searchTerm.trim().toLowerCase();
    return selectedBatch.entries.filter((entry) => {
      if (turmaFilter !== 'TODAS' && entry.student.turma !== turmaFilter) return false;
      if (filterMode === 'TO_DELETE') {
        if (entry.classification !== 'BACKUP_CREATED' && entry.classification !== 'LIKELY_IMPORTED_NEW') {
          return false;
        }
      } else if (filterMode === 'TO_RESTORE') {
        if (entry.classification !== 'BACKUP_OVERWRITTEN') return false;
      } else if (filterMode === 'PROTECTED') {
        if (entry.classification !== 'PROTECTED_EXISTING') return false;
      }
      if (q) {
        const hay = `${entry.student.name} ${entry.student.turma} ${entry.student.id} ${entry.student.matricula || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [selectedBatch, turmaFilter, filterMode, searchTerm]);

  const matchedBackupDeletedStudents = useMemo(() => {
    if (!selectedBatch?.matchedBackup) return [];
    const bkp = selectedBatch.matchedBackup;
    const delSet = new Set(bkp.deletedIds || []);
    return bkp.previousStudents.filter((s) => delSet.has(s.id));
  }, [selectedBatch]);

  const selectionBreakdown = useMemo(() => {
    const result = {
      deleteEntries: [] as AuditedStudentEntry[],
      restoreEntries: [] as AuditedStudentEntry[],
      inactivateEntries: [] as AuditedStudentEntry[],
    };
    if (!selectedBatch) return result;
    selectedBatch.entries.forEach((entry) => {
      if (!selectedIds.has(entry.student.id)) return;
      if (entry.classification === 'BACKUP_OVERWRITTEN' && entry.previousSnapshot) {
        result.restoreEntries.push(entry);
      } else if (actionMode === 'INACTIVATE') {
        result.inactivateEntries.push(entry);
      } else {
        result.deleteEntries.push(entry);
      }
    });
    return result;
  }, [selectedBatch, selectedIds, actionMode]);

  const totalPendingChanges =
    selectionBreakdown.deleteEntries.length +
    selectionBreakdown.restoreEntries.length +
    selectionBreakdown.inactivateEntries.length +
    (recreateBackupDeleted ? matchedBackupDeletedStudents.length : 0);

  const toggleEntry = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setConfirmChecked(false);
  };

  const handleSelectRecommended = () => {
    if (!selectedBatch) return;
    const next = new Set<string>();
    selectedBatch.entries.forEach((e) => {
      if (e.recommendedAction === 'DELETE' || e.recommendedAction === 'RESTORE') {
        next.add(e.student.id);
      }
    });
    setSelectedIds(next);
    setConfirmChecked(false);
  };

  const handleSelectVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredEntries.forEach((e) => next.add(e.student.id));
      return next;
    });
    setConfirmChecked(false);
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
    setConfirmChecked(false);
  };

  const handleDownloadBackup = (backup?: ImportBackupSnapshot) => {
    const filename = `backup_auditoria_alunos_${targetYear}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    downloadAuditBackupJson(filename, {
      exportedAt: new Date().toISOString(),
      anoLetivo: targetYear,
      selectedBatchTimestamp: selectedBatch?.timestampIso || null,
      backupSource: backup?.source || 'LIVE_SNAPSHOT',
      students: backup ? backup.previousStudents : selectedBatch?.entries.map((e) => e.student) || students,
    });
    onNotify({ text: 'Backup JSON salvo no seu dispositivo para segurança.', type: 'success' });
  };

  const handleExecuteRevert = async () => {
    if (!selectedBatch || totalPendingChanges === 0 || !confirmChecked) return;
    setIsExecuting(true);
    try {
      const res = await executeImportRevert({
        anoLetivo: targetYear,
        idsToDelete: selectionBreakdown.deleteEntries.map((e) => e.student.id),
        studentsToRestore: selectionBreakdown.restoreEntries
          .map((e) => e.previousSnapshot)
          .filter((s): s is Student => Boolean(s)),
        idsToInactivate: selectionBreakdown.inactivateEntries.map((e) => e.student.id),
        deletedStudentsToRecreate: recreateBackupDeleted ? matchedBackupDeletedStudents : [],
        actorName,
        currentStudents: students,
      });

      onStudentsUpdated(res.updatedStudentsList);
      const parts: string[] = [];
      if (res.deletedCount > 0) parts.push(`${res.deletedCount} removidos`);
      if (res.restoredCount > 0) parts.push(`${res.restoredCount} restaurados`);
      if (res.inactivatedCount > 0) parts.push(`${res.inactivatedCount} inativados`);
      if (res.recreatedDeletedCount > 0) parts.push(`${res.recreatedDeletedCount} recriados do backup`);
      const summary = `Reversão concluída (${parts.join(' • ')}). Backup de segurança salvo (${res.safetyBackupId}).`;
      setLastSummary(summary);
      onNotify({ text: summary, type: 'success' });
      await runAudit(targetYear);
      setLastSummary(summary);
    } catch (err: any) {
      console.error('[StudentImportAuditModal] Erro ao reverter:', err);
      onNotify({
        text: err?.message || 'Erro ao executar a reversão no Firestore.',
        type: 'error',
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleRestoreFullBackupDirect = async (backup: ImportBackupSnapshot) => {
    setIsExecuting(true);
    try {
      const currentYearStudents = students.filter(
        (s) => (s.anoLetivo !== undefined && s.anoLetivo !== null ? Number(s.anoLetivo) : 2026) === targetYear
      );
      const prevIds = new Set(backup.previousStudents.map((s) => s.id));
      const idsCreatedAfter = currentYearStudents
        .filter((s) => !prevIds.has(s.id) && (backup.createdIds.length === 0 || backup.createdIds.includes(s.id)))
        .map((s) => s.id);

      const res = await executeImportRevert({
        anoLetivo: targetYear,
        idsToDelete: idsCreatedAfter,
        studentsToRestore: backup.previousStudents,
        idsToInactivate: [],
        actorName,
        currentStudents: students,
      });

      onStudentsUpdated(res.updatedStudentsList);
      const summary = `Snapshot restaurado: ${res.restoredCount} registros voltados ao estado anterior e ${res.deletedCount} novos removidos.`;
      setLastSummary(summary);
      onNotify({ text: summary, type: 'success' });
      await runAudit(targetYear);
      setLastSummary(summary);
    } catch (err: any) {
      console.error('[StudentImportAuditModal] Erro ao restaurar backup:', err);
      onNotify({
        text: err?.message || 'Erro ao restaurar backup completo.',
        type: 'error',
      });
    } finally {
      setIsExecuting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/75 p-2 sm:p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b border-slate-200 bg-slate-50 shrink-0">
          <div className="flex items-start space-x-3">
            <div className="p-2 bg-rose-100 text-rose-700 rounded-xl shrink-0">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                Auditoria e Reversão de Importação em Lote
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Analise lotes gravados no Firestore por timestamp, confira quais alunos têm histórico real no Integral e reverta somente o lote indevido com segurança.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExecuting}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Year + Refresh Bar */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-2 text-xs">
            <span className="font-bold text-slate-600">Ano Letivo:</span>
            {[2026, 2027].map((yr) => (
              <button
                key={yr}
                type="button"
                disabled={isLoading || isExecuting}
                onClick={() => {
                  setTargetYear(yr);
                  runAudit(yr);
                }}
                className={`px-3 py-1 rounded-lg font-bold border transition-colors cursor-pointer ${
                  targetYear === yr
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleDownloadBackup()}
              disabled={isLoading || (!selectedBatch && students.length === 0)}
              className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Backup (JSON)</span>
            </button>
            <button
              type="button"
              onClick={() => runAudit(targetYear)}
              disabled={isLoading || isExecuting}
              className="px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Reanalisar</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {lastSummary && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800 flex items-center space-x-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{lastSummary}</span>
            </div>
          )}

          {loadError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-slate-500 space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
              <p className="text-xs font-bold">
                Auditando Firestore (alunos, chamadas, perfis financeiros, pagamentos e backups)...
              </p>
            </div>
          ) : auditResult ? (
            <>
              {/* Evidence Sources Banner */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-slate-800">Base {auditResult.anoLetivo}:</strong>{' '}
                  {auditResult.totalStudentsInYear} alunos • Cruzados:{' '}
                  {auditResult.evidenceSummary.attendanceRecordsChecked} registros de chamada,{' '}
                  {auditResult.evidenceSummary.financialProfilesChecked} perfis financeiros,{' '}
                  {auditResult.evidenceSummary.financialPaymentsChecked} pagamentos,{' '}
                  {auditResult.evidenceSummary.extraDaysChecked} dias extras,{' '}
                  {auditResult.evidenceSummary.daySwapsChecked} trocas,{' '}
                  {auditResult.backups.length} backups salvos.
                </span>
                {auditResult.evidenceSummary.sourceWarnings.length > 0 && (
                  <span className="text-amber-700 font-semibold">
                    {auditResult.evidenceSummary.sourceWarnings.join(' ')}
                  </span>
                )}
              </div>

              {/* Saved Backups Quick Restore Section */}
              {auditResult.backups.length > 0 && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center space-x-2 text-xs font-bold text-indigo-900">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    <span>Backups Automáticos Disponíveis ({auditResult.backups.length})</span>
                  </div>
                  <div className="space-y-1.5">
                    {auditResult.backups.map((bkp) => (
                      <div
                        key={bkp.batchId}
                        className="bg-white border border-indigo-200/80 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">
                            {bkp.source === 'SAFETY_ROLLBACK'
                              ? 'Backup de Segurança (pré-reversão)'
                              : `Backup Pré-Importação (${bkp.fileName || bkp.source})`}
                          </span>
                          <p className="text-[11px] text-slate-500">
                            {new Date(bkp.createdAt).toLocaleString('pt-BR')} • {bkp.previousStudents.length} alunos salvos
                            {bkp.createdIds.length > 0 ? ` • ${bkp.createdIds.length} criados no lote` : ''}
                            {bkp.deletedIds.length > 0 ? ` • ${bkp.deletedIds.length} excluídos no lote` : ''}
                            {bkp.firestoreStored ? ' • Nuvem + Local' : ' • Local'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleDownloadBackup(bkp)}
                            className="px-2.5 py-1 text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                          >
                            JSON
                          </button>
                          <button
                            type="button"
                            disabled={isExecuting}
                            onClick={() => handleRestoreFullBackupDirect(bkp)}
                            className="px-2.5 py-1 text-[11px] font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Restaurar Snapshot
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detected Batches Selector */}
              {auditResult.batches.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-600 space-y-1">
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                  <p className="font-bold text-sm text-slate-800">
                    Nenhum lote simultâneo detectado em {targetYear}.
                  </p>
                  <p>
                    Todos os registros possuem timestamps individuais distintos (sem assinatura de importação em massa).
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-slate-700">
                      Lotes gravados com o mesmo timestamp ({auditResult.batches.length} encontrados — mais recente primeiro):
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                      {auditResult.batches.map((b, idx) => {
                        const isActive = selectedBatch?.batchKey === b.batchKey;
                        return (
                          <button
                            key={b.batchKey}
                            type="button"
                            onClick={() => handleSelectBatch(b)}
                            className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                              isActive
                                ? 'border-indigo-600 bg-indigo-50 ring-1 ring-indigo-600/30'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-extrabold text-slate-900">
                                {b.label}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                                {b.studentCount} alunos
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-bold">
                              {idx === 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                  Mais recente
                                </span>
                              )}
                              {b.origemImportacao && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">
                                  {b.origemImportacao}
                                </span>
                              )}
                              {b.matchedBackup && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                                  Backup exato
                                </span>
                              )}
                              <span className="text-rose-700">
                                {b.backupCreatedCount + b.likelyNewCount} s/ histórico
                              </span>
                              <span className="text-emerald-700">
                                {b.protectedCount} protegidos
                              </span>
                              {b.backupOverwrittenCount > 0 && (
                                <span className="text-amber-700">
                                  {b.backupOverwrittenCount} alterados
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected Batch Detail */}
                  {selectedBatch && (
                    <div className="space-y-3 border-t border-slate-200 pt-3">
                      {/* Summary KPIs */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-slate-500 block">Total no Lote</span>
                          <span className="text-xl font-black text-slate-900">{selectedBatch.studentCount}</span>
                        </div>
                        <div className="bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-rose-700 block">Sem Histórico (Novos)</span>
                          <span className="text-xl font-black text-rose-800">
                            {selectedBatch.backupCreatedCount + selectedBatch.likelyNewCount}
                          </span>
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-amber-700 block">Restauráveis (Backup)</span>
                          <span className="text-xl font-black text-amber-800">
                            {selectedBatch.backupOverwrittenCount}
                          </span>
                        </div>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                          <span className="text-[10px] font-bold uppercase text-emerald-700 block">Protegidos (Integral)</span>
                          <span className="text-xl font-black text-emerald-800">{selectedBatch.protectedCount}</span>
                        </div>
                      </div>

                      {!selectedBatch.matchedBackup && (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-start space-x-2">
                          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <p className="font-bold">
                              Este lote foi importado antes da ativação do backup automático pré-importação.
                            </p>
                            <p>
                              Para proteger alunos legítimos do Integral, cruzamos chamadas, perfis financeiros, pagamentos, dias extras, trocas, oficinas, horários customizados, bolsas e transporte. Alunos <strong>com evidência vêm desmarcados (protegidos)</strong>; alunos <strong>sem nenhum histórico vêm pré-marcados</strong>. Revise a lista antes de confirmar!
                            </p>
                          </div>
                        </div>
                      )}

                      {matchedBackupDeletedStudents.length > 0 && (
                        <label className="flex items-start space-x-2 p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={recreateBackupDeleted}
                            onChange={(e) => setRecreateBackupDeleted(e.target.checked)}
                            className="mt-0.5"
                          />
                          <span>
                            <strong>Recriar {matchedBackupDeletedStudents.length} alunos</strong> que constavam no backup anterior e foram excluídos pela reconciliação deste lote.
                          </span>
                        </label>
                      )}

                      {/* Filters & Selection Controls */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              ['ALL', 'Todos'],
                              ['TO_DELETE', 'Sem Histórico'],
                              ['TO_RESTORE', 'Alterados (Backup)'],
                              ['PROTECTED', 'Protegidos'],
                            ] as Array<[AuditFilter, string]>
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => setFilterMode(key)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                filterMode === key
                                  ? 'bg-slate-800 text-white border-slate-800'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={handleSelectRecommended}
                            className="px-2 py-1 font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer"
                          >
                            Marcar Recomendados
                          </button>
                          <button
                            type="button"
                            onClick={handleSelectVisible}
                            className="px-2 py-1 font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Marcar Visíveis
                          </button>
                          <button
                            type="button"
                            onClick={handleClearSelection}
                            className="px-2 py-1 font-bold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg cursor-pointer"
                          >
                            Desmarcar
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="relative sm:col-span-2">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Buscar por nome, matrícula ou ID..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                        <select
                          value={turmaFilter}
                          onChange={(e) => setTurmaFilter(e.target.value)}
                          className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                        >
                          <option value="TODAS">Todas as turmas ({availableTurmas.length})</option>
                          {availableTurmas.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Students Table */}
                      <div className="border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-200">
                            <tr>
                              <th className="p-2 w-8 text-center">Sel.</th>
                              <th className="p-2">Aluno / ID</th>
                              <th className="p-2">Turma</th>
                              <th className="p-2">Evidências / Status</th>
                              <th className="p-2 text-right">Ação Prevista</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredEntries.map((entry) => {
                              const isChecked = selectedIds.has(entry.student.id);
                              const isProtected = entry.classification === 'PROTECTED_EXISTING';
                              const isRestore = entry.classification === 'BACKUP_OVERWRITTEN';
                              return (
                                <tr
                                  key={entry.student.id}
                                  onClick={() => toggleEntry(entry.student.id)}
                                  className={`cursor-pointer transition-colors ${
                                    isChecked
                                      ? isRestore
                                        ? 'bg-amber-50/70 hover:bg-amber-50'
                                        : 'bg-rose-50/60 hover:bg-rose-50'
                                      : isProtected
                                      ? 'bg-emerald-50/20 hover:bg-slate-50'
                                      : 'bg-white hover:bg-slate-50'
                                  }`}
                                >
                                  <td className="p-2 text-center" onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="checkbox"
                                      checked={isChecked}
                                      onChange={() => toggleEntry(entry.student.id)}
                                      className="cursor-pointer"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <div className="font-bold text-slate-900">{entry.student.name}</div>
                                    <div className="text-[10px] text-slate-500 font-mono truncate max-w-[230px]">
                                      {entry.student.id}
                                    </div>
                                  </td>
                                  <td className="p-2 text-slate-700 font-medium">
                                    <div>{entry.student.turma}</div>
                                    {entry.turmaChanged && entry.previousSnapshot && (
                                      <div className="text-[10px] text-amber-700">
                                        Era: {entry.previousSnapshot.turma}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2">
                                    {entry.evidenceReasons.length > 0 ? (
                                      <div className="flex flex-wrap gap-1">
                                        {entry.evidenceReasons.slice(0, 4).map((r, i) => (
                                          <span
                                            key={i}
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                              entry.classification === 'BACKUP_CREATED'
                                                ? 'bg-rose-100 text-rose-700'
                                                : entry.classification === 'BACKUP_OVERWRITTEN'
                                                ? 'bg-amber-100 text-amber-800'
                                                : 'bg-emerald-100 text-emerald-800'
                                            }`}
                                          >
                                            {r}
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-semibold">
                                        Sem histórico no Integral (apenas Rotina)
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2 text-right font-bold whitespace-nowrap">
                                    {isChecked ? (
                                      isRestore ? (
                                        <span className="text-amber-700">Restaurar</span>
                                      ) : actionMode === 'INACTIVATE' ? (
                                        <span className="text-amber-700">Inativar</span>
                                      ) : (
                                        <span className="text-rose-700">Excluir</span>
                                      )
                                    ) : (
                                      <span className="text-emerald-700">Manter</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>

        {/* Footer Action Bar */}
        {selectedBatch && (
          <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-3 shrink-0">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-700">Para selecionados sem backup:</span>
                <button
                  type="button"
                  onClick={() => setActionMode('DELETE')}
                  className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer flex items-center space-x-1 ${
                    actionMode === 'DELETE'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir do Integral</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActionMode('INACTIVATE')}
                  className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer flex items-center space-x-1 ${
                    actionMode === 'INACTIVATE'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>Apenas Inativar (reversível)</span>
                </button>
              </div>
              <div className="text-[11px] font-bold text-slate-700">
                Previsto:{' '}
                <span className="text-rose-700">{selectionBreakdown.deleteEntries.length} excluir</span> •{' '}
                <span className="text-amber-700">{selectionBreakdown.restoreEntries.length} restaurar</span> •{' '}
                <span className="text-amber-700">{selectionBreakdown.inactivateEntries.length} inativar</span>
                {recreateBackupDeleted && matchedBackupDeletedStudents.length > 0 && (
                  <> • <span className="text-indigo-700">{matchedBackupDeletedStudents.length} recriar</span></>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label className="flex items-start space-x-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmChecked}
                  disabled={totalPendingChanges === 0 || isExecuting}
                  onChange={(e) => setConfirmChecked(e.target.checked)}
                  className="mt-0.5 cursor-pointer"
                />
                <span>
                  Confirmo que revisei os alunos marcados acima (um backup de segurança será salvo automaticamente antes da reversão).
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isExecuting}
                  className="px-4 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl cursor-pointer disabled:opacity-50"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={handleExecuteRevert}
                  disabled={!confirmChecked || totalPendingChanges === 0 || isExecuting}
                  className={`px-4 py-2 text-xs font-bold text-white rounded-xl flex items-center space-x-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm ${
                    actionMode === 'INACTIVATE' && selectionBreakdown.deleteEntries.length === 0
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {isExecuting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Revertendo no Firestore...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw className="w-4 h-4" />
                      <span>Confirmar Reversão ({totalPendingChanges})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
