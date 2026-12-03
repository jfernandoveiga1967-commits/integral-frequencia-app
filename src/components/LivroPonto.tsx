import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Calendar,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Printer,
  FileText,
  User,
  Users,
  DollarSign,
  Plus,
  Trash2,
  Edit3,
  CalendarDays,
  ShieldCheck,
  Building2,
  CreditCard,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Info,
  CalendarOff,
  FileCheck2,
  Stamp,
  Search,
  RefreshCw,
  Save,
  PenTool,
  Download,
  GraduationCap,
  Loader2,
  MapPin,
  Navigation,
  Wifi,
  WifiOff,
  Copy,
  FileSpreadsheet,
  Settings,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  UserProfile,
  HolidayItem,
  PontoRecord,
  PontoMonthClosing,
  PontoStatus,
  RegimeTrabalho,
  WorkLocation,
  AttendanceRecord,
  ScheduleBlock,
  PontoNetworkSettings,
} from '../types';
import {
  savePontoNetworkSettings,
  subscribePontoNetworkSettings,
} from '../firebase';
import { calculateApuracaoAulasEfetivasPrestador } from '../utils/frequenciaUtils';
import { calculateFolhaProfessorHorista, FolhaApuracaoProfessorHoristaResult } from '../services/FolhaService';
import {
  consumePendingSofiaScreenFilter,
  SOFIA_SCREEN_FILTER_EVENT,
  SofiaScreenFilterPayload,
} from '../services/sofiaTools';
import {
  isCoordenador,
  getRoleBadgeStyle,
  isUserActive,
  isUserInactiveOrDismissed,
  getUserStatusBadge,
} from '../utils/authUtils';
import {
  isWeekend,
  isSaturday,
  isSunday,
  isHolidayOrRecess,
  formatDateBR,
  getDayNameFull,
  toISODateString,
} from '../utils/dateUtils';
import {
  parseTimeToMinutes,
  formatMinutesToTime,
  formatMinutesToHoursAndMinutes,
  parseHoursAndMinutesStringToMinutes,
  calculateDailyHoursFromSchedule,
  parseContractSchedule,
  applyTolerance,
  calculateDayWorkedMinutes,
  calculateMonthlyPontoFinancials,
  DIVISOR_MENSAL_PADRAO,
  CARGA_DIARIA_PADRAO_HORAS,
  CARGA_DIARIA_PADRAO_MINUTOS,
  CARGA_DIARIA_PADRAO_FORMATADA,
  DURACAO_AULA_PADRAO_MINUTOS,
  FATOR_HORA_EXTRA_50,
  calcularValorHora,
  calcularSalarioBase,
  formatCurrencyBR,
  generateDigitalSignatureHash,
  getMonthNameBR,
  numberToWordsBRL,
  isContinuousShift,
  calcularHorasDia,
  processSequentialPunch,
  isOverlappedPontoRecord,
  repairOverlappedPontoRecords,
  getDayPontoStatus,
  isDayShiftComplete,
  checkIsDiaDescanso,
  getEffectiveStartDate,
} from '../utils/pontoUtils';
import {
  generateLivroPontoPDFReport,
  generateReciboBolsaPDF,
  generateAllTimecardsPDF,
  generateAllReceiptsPDF,
} from '../utils/pdfGenerator';
import { triggerPrint, safeWindowPrint } from '../utils/printUtils';
import { loadPontoRecords, loadAttendanceRecords } from '../utils/storageUtils';
import { playPontoSuccessSound } from '../utils/notificationUtils';
import { PdfViewerModal } from './PdfViewerModal';
import { HolidayManager } from './HolidayManager';
import { registerPunch, salvarBatidaPonto } from '../services/timeTrackingService';

// ============================================================================
// VALIDAÇÃO POR REDE WI-FI INSTITUCIONAL / IP - COLÉGIO CRESCER
// ============================================================================
import {
  allowedWifiSSIDs,
  allowIPValidation,
  DEFAULT_NETWORK_NAME,
  DEFAULT_GEOFENCE_RADIUS_METERS,
  NETWORK_VALIDATION_CONFIG,
  verifySchoolNetwork,
  verifySchoolPresence,
  SchoolPresenceValidationResult,
  getClientPublicIP,
  OFFICIAL_WORK_LOCATIONS,
  COLEGIO_CRESCER_GEOFENCE,
  getUserAllowedLocations,
  getAllWorkLocations,
  generateLocationId,
} from '../utils/workLocations';

export {
  allowedWifiSSIDs,
  allowIPValidation,
  DEFAULT_NETWORK_NAME,
  DEFAULT_GEOFENCE_RADIUS_METERS,
  NETWORK_VALIDATION_CONFIG,
  verifySchoolNetwork,
  verifySchoolPresence,
  getClientPublicIP,
  OFFICIAL_WORK_LOCATIONS,
  COLEGIO_CRESCER_GEOFENCE,
  getUserAllowedLocations,
  getAllWorkLocations,
};

interface LivroPontoProps {
  currentUser: UserProfile | null;
  users: UserProfile[];
  holidays: HolidayItem[];
  pontoRecords: PontoRecord[];
  pontoClosings: PontoMonthClosing[];
  attendanceRecords?: AttendanceRecord[];
  schedules?: ScheduleBlock[];
  onSavePontoRecord: (record: PontoRecord) => Promise<any> | void;
  onBatchSavePontoRecords: (records: PontoRecord[]) => Promise<any> | void;
  onSavePontoClosing: (closing: PontoMonthClosing) => Promise<any> | void;
  onSaveHoliday?: (holiday: HolidayItem) => Promise<any> | void;
  onDeleteHoliday?: (id: string) => Promise<any> | void;
  onBatchSaveHolidays?: (holidays: HolidayItem[]) => Promise<any> | void;
  onSaveUser?: (user: UserProfile) => Promise<any> | void;
}

// ============================================================================
// COMPONENTES ISOLADOS (MEMO) PARA ESTABILIDADE DE FOCO E TECLADO
// ============================================================================

interface EditableNumberInputProps {
  idKey: string;
  value: number | string;
  onCommit: (val: number) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  step?: string;
  min?: string;
}

export const EditableNumberInput = React.memo<EditableNumberInputProps>(({
  idKey,
  value,
  onCommit,
  placeholder,
  className,
  disabled,
  step = '0.01',
  min = '0',
}) => {
  const [localVal, setLocalVal] = useState<string>(value !== undefined && value !== null ? String(value) : '');

  useEffect(() => {
    setLocalVal(value !== undefined && value !== null ? String(value) : '');
  }, [value]);

  const handleBlur = () => {
    const num = Number(localVal) || 0;
    if (num !== Number(value)) {
      onCommit(num);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      key={idKey}
      type="number"
      step={step}
      min={min}
      disabled={disabled}
      value={localVal}
      onChange={(e) => setLocalVal(e.target.value)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className={className}
      placeholder={placeholder}
    />
  );
});

interface EditableTextInputProps {
  idKey: string;
  value: string | number;
  onCommit: (val: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

export const EditableTextInput = React.memo<EditableTextInputProps>(({
  idKey,
  value,
  onCommit,
  placeholder,
  className,
  disabled,
}) => {
  const stringVal = value !== undefined && value !== null ? String(value) : '';
  const [localVal, setLocalVal] = useState<string>(stringVal);

  useEffect(() => {
    setLocalVal(value !== undefined && value !== null ? String(value) : '');
  }, [value]);

  const handleBlur = () => {
    if (localVal !== stringVal) {
      onCommit(localVal);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  return (
    <input
      key={idKey}
      type="text"
      disabled={disabled}
      value={localVal}
      onChange={(e) => setLocalVal(e.target.value)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      className={className}
      placeholder={placeholder}
    />
  );
});

interface EditDayModalProps {
  record: PontoRecord;
  targetUser: UserProfile | null | undefined;
  contractSchedule: string;
  contractDailyMinutes: number;
  holidays: HolidayItem[];
  isUserContinuous: boolean;
  onClose: () => void;
  onSave: (updatedRecord: PontoRecord) => void;
}

export const EditDayModal = React.memo<EditDayModalProps>(({
  record,
  targetUser,
  contractSchedule,
  contractDailyMinutes,
  holidays,
  isUserContinuous,
  onClose,
  onSave,
}) => {
  const [entry1, setEntry1] = useState(record.entry1 || '');
  const [exit1, setExit1] = useState(record.exit1 || (isUserContinuous ? record.exit2 || '' : ''));
  const [entry2, setEntry2] = useState(record.entry2 || '');
  const [exit2, setExit2] = useState(record.exit2 || '');
  const [status, setStatus] = useState<PontoStatus>(record.status || 'normal');
  const [note, setNote] = useState(record.note || '');

  const normalizeHHMM = (val?: string): string => {
    if (!val) return '';
    const m = val.trim().match(/\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : val.trim();
  };

  const contractTimes = useMemo(() => {
    const timeRegex = /\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g;
    return Array.from((contractSchedule || '').matchAll(timeRegex)).map(
      (m) => `${m[1].padStart(2, '0')}:${m[2]}`
    );
  }, [contractSchedule]);

  const { start: parsedSchedStart, end: parsedSchedEnd } = parseContractSchedule(contractSchedule);
  const schedStart =
    (contractTimes.length >= 4 ? contractTimes[0] : '') ||
    normalizeHHMM(targetUser?.horarioInicio) ||
    normalizeHHMM(parsedSchedStart);
  const schedEnd =
    (contractTimes.length >= 4 ? contractTimes[3] : '') ||
    normalizeHHMM(targetUser?.horarioFim) ||
    normalizeHHMM(parsedSchedEnd);

  const startMin = parseTimeToMinutes(schedStart);
  const endMin = parseTimeToMinutes(schedEnd);
  const totalWindowMinutes =
    startMin !== null && endMin !== null && endMin > startMin ? endMin - startMin : 0;

  const hasExplicitFourTimes = contractTimes.length >= 4;
  const hasFourPunchValues = Boolean(
    entry2.trim() || (exit1.trim() && exit2.trim() && exit1.trim() !== exit2.trim())
  );
  const effectiveModalContinuous =
    isUserContinuous && !hasExplicitFourTimes && totalWindowMinutes <= 360 && !hasFourPunchValues;

  useEffect(() => {
    const useTwoPunchInit =
      isUserContinuous &&
      !hasExplicitFourTimes &&
      totalWindowMinutes <= 360 &&
      !record.entry2 &&
      !(record.exit1 && record.exit2 && record.exit1 !== record.exit2);
    setEntry1(record.entry1 || '');
    setExit1(record.exit1 || (useTwoPunchInit ? record.exit2 || '' : ''));
    setEntry2(record.entry2 || '');
    setExit2(record.exit2 || '');
    setStatus(record.status || 'normal');
    setNote(record.note || '');
  }, [record.id, record.date, isUserContinuous, hasExplicitFourTimes, totalWindowMinutes]);

  const handleFillContractual = () => {
    if (contractTimes.length >= 4) {
      // 1. Contrato com 4 horários explícitos: preenche rigorosamente os 4 campos
      setEntry1(contractTimes[0]);
      setExit1(contractTimes[1]);
      setEntry2(contractTimes[2]);
      setExit2(contractTimes[3]);
    } else if (startMin !== null && endMin !== null && totalWindowMinutes > 360) {
      // 2. Contrato apenas início/fim com janela > 6h: calcula intervalo intrajornada e preenche os 4 campos
      const diffFromContract =
        contractDailyMinutes > 0 && contractDailyMinutes < totalWindowMinutes
          ? totalWindowMinutes - contractDailyMinutes
          : 0;
      const lunchDuration =
        diffFromContract >= 30 && diffFromContract <= 120 ? diffFromContract : 60;
      const midMin = startMin + Math.floor(totalWindowMinutes / 2);
      const rawLunchStart = midMin - Math.floor(lunchDuration / 2);
      const minLunchStart = startMin + 60;
      const maxLunchStart = Math.max(minLunchStart, endMin - lunchDuration - 60);
      const roundedLunchStart = Math.round(rawLunchStart / 30) * 30;
      const lunchStartMin = Math.min(maxLunchStart, Math.max(minLunchStart, roundedLunchStart));
      const lunchEndMin = lunchStartMin + lunchDuration;

      setEntry1(schedStart);
      setExit1(formatMinutesToTime(lunchStartMin));
      setEntry2(formatMinutesToTime(lunchEndMin));
      setExit2(schedEnd);
    } else {
      // 3. Turno único <= 6h sem intervalo
      setEntry1(schedStart);
      setExit1(effectiveModalContinuous ? schedEnd : '');
      setEntry2('');
      setExit2(schedEnd);
    }
    setStatus('normal');
  };

  const handleMoveEntryToExit = () => {
    const timeToMove = entry1.trim() || schedEnd;
    setEntry1(schedStart);
    setExit1(effectiveModalContinuous ? timeToMove : '');
    setEntry2('');
    setExit2(timeToMove);
    setStatus('normal');
  };

  const handleSwapTimes = () => {
    const curExit = (effectiveModalContinuous ? exit1 : exit2) || schedEnd;
    const curE1 = entry1 || schedStart;
    setEntry1(curExit);
    if (effectiveModalContinuous) {
      setExit1(curE1);
      setExit2(curE1);
    } else {
      setExit2(curE1);
    }
    setStatus('normal');
  };

  const handleClearPunches = () => {
    setEntry1('');
    setExit1('');
    setEntry2('');
    setExit2('');
  };

  // Preview local do registro modificado
  const localRecord: PontoRecord = useMemo(() => {
    const finalExit1 = exit1;
    const finalExit2 = effectiveModalContinuous ? exit1 : exit2;
    return {
      ...record,
      entry1: entry1.trim(),
      exit1: finalExit1.trim(),
      entry2: effectiveModalContinuous ? '' : entry2.trim(),
      exit2: finalExit2.trim(),
      status,
      note: note.trim(),
    };
  }, [record, entry1, exit1, entry2, exit2, status, note, effectiveModalContinuous]);

  const isDiaDescansoModal = checkIsDiaDescanso(localRecord.date, localRecord.status, holidays);
  const previewDayCalc = calculateDayWorkedMinutes(
    localRecord,
    contractSchedule,
    5,
    contractDailyMinutes,
    isDiaDescansoModal,
    holidays,
    targetUser,
    getEffectiveStartDate(targetUser)
  );
  const hasPunches = Boolean(localRecord.entry1 || localRecord.entry2 || localRecord.exit1 || localRecord.exit2);
  const hasCompletePair = isDayShiftComplete(localRecord, effectiveModalContinuous);

  const handleSave = () => {
    onSave(localRecord);
  };

  const colaboradorId = record.userId || 'colab';
  const dia = record.date || 'dia';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 text-white rounded-2xl w-full max-w-lg border border-slate-800 shadow-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 className="font-bold text-sm flex items-center gap-2">
            <Edit3 className="w-4 h-4 text-indigo-400" />
            Ajustar Batidas: {formatDateBR(record.date)}
          </h3>
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Actions Bar for 1-Click Correction */}
        <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
          <div className="text-[11px] font-bold text-slate-300 flex items-center justify-between">
            <span>⚡ Correção Rápida em 1 Clique:</span>
            <span className="text-indigo-400 font-mono text-[10px]">Contrato: {contractSchedule}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={handleFillContractual}
              className="px-2.5 py-1 bg-indigo-600/30 hover:bg-indigo-600/50 text-indigo-200 border border-indigo-500/40 rounded-lg text-[11px] font-semibold transition cursor-pointer"
              title="Preencher integralmente todas as batidas do dia com o horário oficial do contrato"
            >
              ✓ Preencher Ponto ({schedStart} às {schedEnd})
            </button>
            {entry1 && !(effectiveModalContinuous ? exit1 : exit2) && (
              <button
                type="button"
                onClick={handleMoveEntryToExit}
                className="px-2.5 py-1 bg-amber-600/30 hover:bg-amber-600/50 text-amber-200 border border-amber-500/40 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                title="Mover o horário digitado na entrada para a saída e preencher a entrada com o início oficial"
              >
                ↳ Mover Entrada p/ Saída ({entry1})
              </button>
            )}
            {entry1 && (effectiveModalContinuous ? exit1 : exit2) && (
              <button
                type="button"
                onClick={handleSwapTimes}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-[11px] font-semibold transition cursor-pointer"
                title="Inverter os horários de entrada e saída"
              >
                ⇄ Inverter Horários
              </button>
            )}
            <button
              type="button"
              onClick={handleClearPunches}
              className="px-2 py-1 bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 border border-rose-800/40 rounded-lg text-[11px] font-semibold transition cursor-pointer"
              title="Limpar todos os campos de batida deste dia"
            >
              Limpar
            </button>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          {/* Punches Grid */}
          {effectiveModalContinuous ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 p-2.5 bg-indigo-950/50 border border-indigo-500/40 rounded-xl text-indigo-200 text-[11px] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Jornada Simplificada de 2 batidas ([Entrada 1] e [Saída 1]).</span>
              </div>
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Entrada 1</label>
                <input
                  key={`input-${colaboradorId}-${dia}-entry1`}
                  type="time"
                  value={entry1 ?? ''}
                  onChange={(e) => {
                    const newEntry = e.target.value;
                    setEntry1(newEntry);
                    if (newEntry && exit1 && status !== 'falta_injustificada' && status !== 'Falta Não Abonada (Descontar 1 Diária)' && status !== 'falta_nao_abonada') {
                      setStatus('normal');
                    }
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Saída 1</label>
                <input
                  key={`input-${colaboradorId}-${dia}-exit1`}
                  type="time"
                  value={exit1 ?? ''}
                  onChange={(e) => {
                    const newExit = e.target.value;
                    setExit1(newExit);
                    if (entry1 && newExit && status !== 'falta_injustificada' && status !== 'Falta Não Abonada (Descontar 1 Diária)' && status !== 'falta_nao_abonada') {
                      setStatus('normal');
                    }
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Entrada 1</label>
                <input
                  key={`input-${colaboradorId}-${dia}-entry1`}
                  type="time"
                  value={entry1 ?? ''}
                  onChange={(e) => setEntry1(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Saída Almoço</label>
                <input
                  key={`input-${colaboradorId}-${dia}-exit1`}
                  type="time"
                  value={exit1 ?? ''}
                  onChange={(e) => setExit1(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Retorno Almoço</label>
                <input
                  key={`input-${colaboradorId}-${dia}-entry2`}
                  type="time"
                  value={entry2 ?? ''}
                  onChange={(e) => setEntry2(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1 font-medium">Saída 2</label>
                <input
                  key={`input-${colaboradorId}-${dia}-exit2`}
                  type="time"
                  value={exit2 ?? ''}
                  onChange={(e) => setExit2(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Real-time Calculation Box */}
          <div className="p-3.5 bg-slate-800/90 border border-slate-700 rounded-xl space-y-2 shadow-inner">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400 font-medium">Intervalo & Horas Trabalhadas:</span>
              <strong className="text-indigo-300 font-mono text-sm font-black">
                {!hasPunches ? '0h00min' : formatMinutesToHoursAndMinutes(previewDayCalc.workedMinutes)}
              </strong>
            </div>

            {hasCompletePair && (
              <div className="flex items-center space-x-1.5 text-[11px] text-emerald-400 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Presença normal completa com todos os turnos encerrados (tolerância de 5 min entrada / 15 min saída aplicada).</span>
              </div>
            )}

            {hasPunches && !hasCompletePair && (
              <div className="flex items-center space-x-1.5 text-[11px] text-amber-300 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  {!effectiveModalContinuous && entry1 && exit1 && (!entry2 || !exit2)
                    ? '1º turno concluído, 2º turno ainda em aberto (Em Andamento).'
                    : 'Batida incompleta (pendente registro de saída).'}
                </span>
              </div>
            )}

            {previewDayCalc.overtime100Minutes > 0 && (
              <div className="flex items-center justify-between text-[11px] text-purple-300 font-semibold pt-1 border-t border-slate-700/60">
                <span>Horas Extras 100% (Descanso / Feriado):</span>
                <span className="font-mono font-bold text-purple-200">+{formatMinutesToHoursAndMinutes(previewDayCalc.overtime100Minutes)}</span>
              </div>
            )}

            {previewDayCalc.overtime50Minutes > 0 && (
              <div className="flex items-center justify-between text-[11px] text-emerald-400 font-semibold pt-1 border-t border-slate-700/60">
                <span>Horas Extras Apuradas (50%):</span>
                <span className="font-mono font-bold">+{formatMinutesToHoursAndMinutes(previewDayCalc.overtime50Minutes)}</span>
              </div>
            )}

            {!isDiaDescansoModal && previewDayCalc.missingMinutes > 0 && status === 'normal' && hasCompletePair && (
              <div className="flex items-center justify-between text-[11px] text-rose-400 font-semibold pt-1 border-t border-slate-700/60">
                <span>Débito / Atraso Apurado:</span>
                <span className="font-mono font-bold">-{formatMinutesToHoursAndMinutes(previewDayCalc.missingMinutes)}</span>
              </div>
            )}
          </div>

          {/* Status Selector */}
          <div>
            <label className="text-slate-400 block mb-1 font-medium">Status / Ocorrência do Dia</label>
            <select
              key={`select-${colaboradorId}-${dia}-status`}
              value={status}
              onChange={(e) => {
                const newStatus = e.target.value as PontoStatus;
                const isFalta =
                  newStatus === 'Falta Não Abonada (Descontar 1 Diária)' ||
                  newStatus === 'falta_injustificada' ||
                  newStatus === 'falta_nao_abonada';
                setStatus(newStatus);
                if (isFalta) {
                  setEntry1('');
                  setExit1('');
                  setEntry2('');
                  setExit2('');
                }
              }}
              className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white font-semibold focus:border-indigo-500 focus:outline-none"
            >
              <option value="normal">Presença Normal (Trabalhado)</option>
              <option value="Falta Não Abonada (Descontar 1 Diária)">Falta Não Abonada (Descontar 1 Diária)</option>
              <option value="falta_injustificada">Falta Injustificada (Descontar 1 Diária)</option>
              <option value="falta_justificada">Falta Justificada (Abonada / Sem Desconto)</option>
              <option value="atestado">Atestado Médico (Abonado)</option>
              <option value="feriado">Feriado (Abonado e Pago)</option>
              <option value="recesso">Recesso Escolar (Abonado e Pago)</option>
              <option value="compensado">Dia Compensado / Folga</option>
              <option value="sabado">Sábado (Folga)</option>
              <option value="domingo">Domingo (DSR)</option>
            </select>
          </div>

          {/* Note */}
          <div>
            <label className="text-slate-400 block mb-1 font-medium">Justificativa / Observação</label>
            <textarea
              key={`textarea-${colaboradorId}-${dia}-note`}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex: Chegada autorizada pela coordenação, consulta médica, etc."
              className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2 text-white text-xs focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex justify-end space-x-2 pt-2 border-t border-slate-800">
          <button
            onClick={onClose}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg text-xs cursor-pointer"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs shadow-md cursor-pointer"
          >
            Salvar Registro
          </button>
        </div>
      </div>
    </div>
  );
});

export const LivroPonto: React.FC<LivroPontoProps> = ({
  currentUser,
  users,
  holidays = [],
  pontoRecords = [],
  pontoClosings = [],
  attendanceRecords = [],
  schedules = [],
  onSavePontoRecord,
  onBatchSavePontoRecords,
  onSavePontoClosing,
  onSaveHoliday,
  onDeleteHoliday,
  onBatchSaveHolidays,
  onSaveUser,
}) => {
  const isAdmin = isCoordenador(currentUser);
  const now = new Date();

  // Current Month / Year selection
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1); // 1-12
  const monthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  // State to optionally view inactive / dismissed employees in Livro Ponto
  const [showInactiveUsers, setShowInactiveUsers] = useState(false);

  // Available users list for Livro Ponto:
  // 1. Active users are always shown for daily routines and current operations.
  // 2. Inactive / Dismissed users are hidden by default from daily selection, but PRESERVED and displayed when:
  //    - The user explicitly toggles `showInactiveUsers`, OR
  //    - The inactive/dismissed user has historical punch records in the selected monthKey, OR
  //    - The inactive/dismissed user has a recorded month closing in the selected monthKey.
  // This guarantees full legal, fiscal and audit history preservation while keeping daily routines clutter-free.
  const availableUsers = useMemo(() => {
    return users
      .filter((u) => {
        if (isUserActive(u)) return true;
        if (showInactiveUsers) return true;

        // Check if user has historical punch records in this selected month
        const hasRecordsInMonth = pontoRecords.some(
          (r) => r.userId === u.id && r.date && r.date.startsWith(monthKey)
        );
        if (hasRecordsInMonth) return true;

        // Check if user has a stored monthly closing in this selected month
        const hasClosingInMonth = pontoClosings.some(
          (c) => c.userId === u.id && c.monthKey === monthKey
        );
        if (hasClosingInMonth) return true;

        return false;
      })
      .sort((a, b) => {
        // Active users first, then alphabetically
        const aActive = isUserActive(a) ? 1 : 0;
        const bActive = isUserActive(b) ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        return (a.name || '').localeCompare(b.name || '');
      });
  }, [users, showInactiveUsers, pontoRecords, pontoClosings, monthKey]);

  // Selected User for viewing/editing
  const [selectedUserId, setSelectedUserId] = useState<string>(() => {
    if (!isAdmin && currentUser) {
      return currentUser.id;
    }
    return currentUser?.id || users[0]?.id || '';
  });

  // Keep selected user updated if current user changes or selected user is not in availableUsers
  useEffect(() => {
    if (!isAdmin && currentUser) {
      if (selectedUserId !== currentUser.id) {
        setSelectedUserId(currentUser.id);
      }
    } else if (availableUsers.length > 0) {
      const exists = availableUsers.some((u) => u.id === selectedUserId);
      if (!exists && selectedUserId !== availableUsers[0].id) {
        setSelectedUserId(availableUsers[0].id);
      }
    }
  }, [isAdmin, currentUser?.id, availableUsers, selectedUserId]);

  const targetUser = useMemo(() => {
    return users.find((u) => u.id === selectedUserId) || currentUser || users[0] || null;
  }, [users, selectedUserId, currentUser]);

  // Search filter for user dropdown (admin)
  const [userSearchTerm, setUserSearchTerm] = useState('');

  useEffect(() => {
    const normalize = (v: string) =>
      v.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const applySofiaFilters = (filtros?: SofiaScreenFilterPayload['filtros'] | null) => {
      if (!filtros) return;
      if (typeof filtros.data === 'string' && /^\d{4}-\d{2}/.test(filtros.data)) {
        const y = Number(filtros.data.slice(0, 4));
        const m = Number(filtros.data.slice(5, 7));
        if (!Number.isNaN(y) && !Number.isNaN(m) && m >= 1 && m <= 12) {
          setSelectedYear(y);
          setSelectedMonth(m);
        }
      }
      if (typeof filtros.situacao === 'string' && filtros.situacao) {
        const sit = filtros.situacao.toLowerCase();
        if (sit.includes('inativ') || sit.includes('desligad') || sit.includes('tod')) {
          setShowInactiveUsers(true);
        } else if (sit.includes('ativ')) {
          setShowInactiveUsers(false);
        }
      }
      if (typeof filtros.nome === 'string' && filtros.nome.trim()) {
        setUserSearchTerm(filtros.nome);
        if (isAdmin) {
          const qNorm = normalize(filtros.nome);
          const match = users.find((u) => {
            const uNorm = normalize(u.name || '');
            return u.id === filtros.nome || uNorm === qNorm || uNorm.includes(qNorm);
          });
          if (match) {
            if (!isUserActive(match)) setShowInactiveUsers(true);
            setSelectedUserId(match.id);
          }
        }
      }
    };

    applySofiaFilters(consumePendingSofiaScreenFilter('ponto'));

    const onSofiaFilter = (evt: Event) => {
      const detail = (evt as CustomEvent<SofiaScreenFilterPayload>).detail;
      if (detail?.tab === 'ponto') {
        applySofiaFilters(detail.filtros);
        consumePendingSofiaScreenFilter('ponto');
      }
    };
    window.addEventListener(SOFIA_SCREEN_FILTER_EVENT, onSofiaFilter);
    return () => window.removeEventListener(SOFIA_SCREEN_FILTER_EVENT, onSofiaFilter);
  }, [isAdmin, users]);

  // Modals state
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showTimesheetPrintModal, setShowTimesheetPrintModal] = useState(false);
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [showEditDayModal, setShowEditDayModal] = useState<PontoRecord | null>(null);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [pdfPreviewState, setPdfPreviewState] = useState<{
    isOpen: boolean;
    doc: any;
    dataUrl: string;
    blobUrl: string;
    filename: string;
    title: string;
    onDownload: () => void;
  } | null>(null);

  // Quick punch feedback
  const [punchFeedback, setPunchFeedback] = useState<{
    text: string;
    type: 'success' | 'info' | 'error';
    onRetry?: () => void;
  } | null>(null);

  // Quick punch button loading/lock state (instant UI block to prevent double clicks)
  const [isRegisteringPunch, setIsRegisteringPunch] = useState<boolean>(false);
  const isRegisteringPunchRef = useRef<boolean>(false);

  // Modal de Orientação e Validação de Rede Wi-Fi / Geolocalização Institucional
  const [wifiModal, setWifiModal] = useState<{
    isOpen: boolean;
    clientIp?: string;
    distanceMeters?: number;
    radiusMeters?: number;
    reason?: SchoolPresenceValidationResult['reason'];
    message?: string;
  } | null>(null);

  const setGeofenceModal = (_val: any) => setWifiModal(null);

  // Configuração de Rede Wi-Fi Institucional / IPs autorizados + Raio de Geolocalização (Firestore settings/pontoNetwork)
  const [pontoNetworkSettings, setPontoNetworkSettings] = useState<PontoNetworkSettings>(() => {
    try {
      const cached = localStorage.getItem('integral_ponto_network_settings');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && Array.isArray(parsed.allowedSchoolIPs)) {
          return {
            id: 'pontoNetwork',
            allowedSchoolIPs: parsed.allowedSchoolIPs,
            requireRegisteredIP: Boolean(parsed.requireRegisteredIP),
            geofenceRadiusMeters:
              typeof parsed.geofenceRadiusMeters === 'number'
                ? parsed.geofenceRadiusMeters
                : DEFAULT_GEOFENCE_RADIUS_METERS,
            updatedAt: parsed.updatedAt,
            updatedBy: parsed.updatedBy,
          };
        }
      }
    } catch {}
    return {
      id: 'pontoNetwork',
      allowedSchoolIPs: [],
      requireRegisteredIP: false,
      geofenceRadiusMeters: DEFAULT_GEOFENCE_RADIUS_METERS,
    };
  });
  const [showWifiConfigModal, setShowWifiConfigModal] = useState(false);
  const [detectedIpForConfig, setDetectedIpForConfig] = useState<string | null>(null);
  const [isDetectingIpConfig, setIsDetectingIpConfig] = useState(false);
  const [newIpInput, setNewIpInput] = useState('');
  const [isSavingWifiConfig, setIsSavingWifiConfig] = useState(false);
  const [wifiConfigFeedback, setWifiConfigFeedback] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribePontoNetworkSettings((settings) => {
      setPontoNetworkSettings(settings);
    });
    return () => unsub();
  }, []);

  const handleOpenWifiConfigModal = async () => {
    if (!isAdmin) return;
    setWifiConfigFeedback(null);
    setShowWifiConfigModal(true);
    setIsDetectingIpConfig(true);
    try {
      const ip = await getClientPublicIP();
      setDetectedIpForConfig(ip);
    } finally {
      setIsDetectingIpConfig(false);
    }
  };

  const handleSaveWifiConfig = async (
    nextIPs: string[],
    requireRegisteredIP: boolean,
    geofenceRadiusMeters?: number
  ) => {
    if (!isAdmin) return;
    setIsSavingWifiConfig(true);
    setWifiConfigFeedback(null);
    try {
      const saved = await savePontoNetworkSettings({
        allowedSchoolIPs: nextIPs,
        requireRegisteredIP,
        geofenceRadiusMeters:
          geofenceRadiusMeters ??
          pontoNetworkSettings.geofenceRadiusMeters ??
          DEFAULT_GEOFENCE_RADIUS_METERS,
        updatedBy: currentUser?.name || currentUser?.email || 'Admin',
      });
      setPontoNetworkSettings(saved);
      setWifiConfigFeedback('Configuração da rede Wi-Fi e geolocalização salva com sucesso.');
    } catch {
      setWifiConfigFeedback('Erro ao salvar configuração no servidor.');
    } finally {
      setIsSavingWifiConfig(false);
    }
  };

  // Live time ticker for clock
  const [liveClock, setLiveClock] = useState<string>(() => {
    const d = new Date();
    return d.toLocaleTimeString('pt-BR');
  });

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClock(new Date().toLocaleTimeString('pt-BR'));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Referência do contêiner principal da aba Livro Ponto para foco e restauração de scroll
  const mainContainerRef = useRef<HTMLDivElement | null>(null);

  // Referência para controlar o estado anterior dos modais e evitar roubo de foco
  const prevModalStateRef = useRef(false);

  // Helper de Desbloqueio Forçado de Rolagem Vertical (Scroll Unlock)
  // O foco no contêiner principal só é acionado se explicitamente solicitado (ex: ao fechar modal)
  const unlockBodyScroll = (shouldFocusMain = false) => {
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'unset';
      document.body.style.removeProperty('overflow');
      document.body.classList.remove('overflow-hidden');
      document.documentElement.style.overflow = 'unset';
      document.documentElement.style.removeProperty('overflow');
      document.documentElement.classList.remove('overflow-hidden');
    }
    // Devolve o foco ao contêiner principal APENAS se explicitamente solicitado (ex: fechar modal)
    if (shouldFocusMain && mainContainerRef.current) {
      mainContainerRef.current.focus({ preventScroll: true });
    }
  };

  const isAnyModalOpen = Boolean(
    showTimesheetPrintModal ||
    showReceiptModal ||
    showHolidayModal ||
    showEditDayModal ||
    showEditUserModal ||
    pdfPreviewState?.isOpen ||
    wifiModal?.isOpen ||
    showWifiConfigModal
  );

  // Lock background scroll when any modal is open & handle Escape key, com desbloqueio explícito e preservação de foco
  useEffect(() => {
    if (typeof document === 'undefined') return;

    if (isAnyModalOpen) {
      document.body.style.overflow = 'hidden';
      document.body.classList.add('overflow-hidden');
      prevModalStateRef.current = true;

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setShowTimesheetPrintModal(false);
          setShowReceiptModal(false);
          setShowHolidayModal(false);
          setShowEditDayModal(null);
          setShowEditUserModal(false);
          setPdfPreviewState(null);
          setWifiModal(null);
          setShowWifiConfigModal(false);
        }
      };
      window.addEventListener('keydown', handleKeyDown);

      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    } else {
      unlockBodyScroll();
      // Restringe a execução do foco do wrapper global APENAS quando um modal estava aberto e acabou de fechar
      if (prevModalStateRef.current) {
        prevModalStateRef.current = false;
        if (mainContainerRef.current) {
          mainContainerRef.current.focus({ preventScroll: true });
        }
      }
    }
  }, [isAnyModalOpen]);

  // Garante liberação de rolagem ao desmontar o componente
  useEffect(() => {
    return () => {
      unlockBodyScroll();
    };
  }, []);

  // Days in selected month
  const daysInMonth = useMemo(() => {
    return new Date(selectedYear, selectedMonth, 0).getDate();
  }, [selectedYear, selectedMonth]);

  // Existing closing record for this user and month
  const closingRecord = useMemo(() => {
    const id = `${selectedUserId}_${monthKey}`;
    return (
      pontoClosings.find((c) => c.id === id || (c.userId === selectedUserId && c.monthKey === monthKey)) ||
      null
    );
  }, [pontoClosings, selectedUserId, monthKey]);

  const isMonthClosed = !!closingRecord?.isClosed;

  // Month Financial Settings (From closed snapshot if closed, or live targetUser profile)
  const contractSchedule = isMonthClosed && closingRecord?.contractSchedule
    ? closingRecord.contractSchedule
    : (targetUser?.contractSchedule || '11:40 - 17:40');

  const contractDailyHours = isMonthClosed && closingRecord?.contractDailyHours !== undefined
    ? Number(closingRecord.contractDailyHours)
    : (targetUser?.contractDailyHours !== undefined ? Number(targetUser.contractDailyHours) : 6);

  const contractDailyMinutes = isMonthClosed && closingRecord?.contractDailyMinutes !== undefined
    ? Number(closingRecord.contractDailyMinutes)
    : (targetUser?.contractDailyMinutes !== undefined
        ? Number(targetUser.contractDailyMinutes)
        : (targetUser?.contractDailyHours !== undefined ? Math.round(Number(targetUser.contractDailyHours) * 60) : 360));

  const contractDailyHoursFormatted = isMonthClosed && closingRecord?.contractDailyHoursFormatted
    ? closingRecord.contractDailyHoursFormatted
    : (targetUser?.contractDailyHoursFormatted || formatMinutesToHoursAndMinutes(contractDailyMinutes));

  const baseSalary = isMonthClosed && closingRecord?.baseSalary !== undefined && closingRecord?.baseSalary !== null
    ? Number(closingRecord.baseSalary)
    : (targetUser?.baseSalary !== undefined && targetUser?.baseSalary !== null ? Number(targetUser.baseSalary) : 1200);

  const divisorHours = isMonthClosed && closingRecord?.divisorHours !== undefined
    ? Number(closingRecord.divisorHours)
    : (targetUser?.contractDivisorHours !== undefined ? Number(targetUser.contractDivisorHours) : DIVISOR_MENSAL_PADRAO);

  // Monthly Ajuda de Custo state (editable on the panel in real-time)
  const [monthAjudaDeCusto, setMonthAjudaDeCusto] = useState<number | string>(() => {
    if (isMonthClosed && closingRecord?.ajudaDeCusto !== undefined && closingRecord?.ajudaDeCusto !== null) {
      return Number(closingRecord.ajudaDeCusto);
    }
    if (targetUser?.ajudaDeCusto !== undefined && targetUser?.ajudaDeCusto !== null) {
      return Number(targetUser.ajudaDeCusto);
    }
    return 0;
  });

  const effectiveAjudaDeCusto = useMemo(() => {
    if (isMonthClosed && closingRecord?.ajudaDeCusto !== undefined && closingRecord?.ajudaDeCusto !== null) {
      return Number(closingRecord.ajudaDeCusto);
    }
    if (monthAjudaDeCusto !== '' && !isNaN(Number(monthAjudaDeCusto))) {
      return Math.max(0, Number(monthAjudaDeCusto));
    }
    if (targetUser?.ajudaDeCusto !== undefined && targetUser?.ajudaDeCusto !== null) {
      return Math.max(0, Number(targetUser.ajudaDeCusto));
    }
    return 0;
  }, [isMonthClosed, closingRecord?.ajudaDeCusto, monthAjudaDeCusto, targetUser?.ajudaDeCusto]);

  const ajudaDeCusto = effectiveAjudaDeCusto;

  const regimeTrabalho: RegimeTrabalho = isMonthClosed && closingRecord?.regimeTrabalho
    ? closingRecord.regimeTrabalho
    : (targetUser?.regimeTrabalho || 'mensalista');

  const valorHoraAula = isMonthClosed && closingRecord?.valorHoraAula !== undefined
    ? Number(closingRecord.valorHoraAula)
    : (targetUser?.valorHoraAula !== undefined ? Number(targetUser.valorHoraAula) : undefined);

  const duracaoAulaMinutos = isMonthClosed && closingRecord?.duracaoAulaMinutos !== undefined
    ? Number(closingRecord.duracaoAulaMinutos)
    : (targetUser?.duracaoAulaMinutos !== undefined ? Number(targetUser.duracaoAulaMinutos) : DURACAO_AULA_PADRAO_MINUTOS);

  const companyName = isMonthClosed && closingRecord?.companyName
    ? closingRecord.companyName
    : (targetUser?.company || 'GADAL - Gestão e Apoio');

  const institutionName = 'Instituto Educacional Crescer - Colégio Crescer';

  const pixKey = isMonthClosed && closingRecord?.pixKey
    ? closingRecord.pixKey
    : (targetUser?.pixKey || targetUser?.phone || 'Não informada');

  // Identifies whether the current employee has a continuous 6-hour shift (2 punches, no mandatory lunch break)
  const isUserContinuous = useMemo(() => {
    const effectiveUser = closingRecord?.workShiftType
      ? { ...targetUser, workShiftType: closingRecord.workShiftType }
      : targetUser;
    return isContinuousShift(effectiveUser, contractSchedule);
  }, [targetUser, contractSchedule, closingRecord]);

  // Manual financial adjustments states (loaded from closing record or local state)
  const [manualAddition, setManualAddition] = useState<number>(() => closingRecord?.manualAddition || 0);
  const [manualAdditionNote, setManualAdditionNote] = useState<string>(() => closingRecord?.manualAdditionNote || '');
  const [manualDiscount, setManualDiscount] = useState<number>(() => closingRecord?.manualDiscount || 0);
  const [manualDiscountNote, setManualDiscountNote] = useState<string>(() => closingRecord?.manualDiscountNote || '');

  const effectiveStartDate = getEffectiveStartDate(targetUser) || (closingRecord?.startDate || closingRecord?.dataAdmissao || '').trim();
  const effectiveStartDateBR = effectiveStartDate ? formatDateBR(effectiveStartDate) : '';
  const isTodayBeforeStartDate = Boolean(effectiveStartDate && toISODateString(new Date()) < effectiveStartDate);

  // User contract editing state (inside Livro Ponto)
  const [userEditName, setUserEditName] = useState('');
  const [userEditCargo, setUserEditCargo] = useState('');
  const [userEditStartDate, setUserEditStartDate] = useState('');
  const [userEditPhone, setUserEditPhone] = useState('');
  const [userEditPixKey, setUserEditPixKey] = useState('');
  const [userEditWorkShiftType, setUserEditWorkShiftType] = useState<'continua_6h' | 'padrao_8h' | 'personalizada'>('continua_6h');
  const [userEditContractSchedule, setUserEditContractSchedule] = useState('');
  const [userEditContractDailyHoursFormatted, setUserEditContractDailyHoursFormatted] = useState('8h48min');
  const [userEditBaseSalary, setUserEditBaseSalary] = useState<number | string>(1200);
  const [userEditRegimeTrabalho, setUserEditRegimeTrabalho] = useState<RegimeTrabalho>('mensalista');
  const [userEditValorHoraAula, setUserEditValorHoraAula] = useState<number | string>('');
  const [userEditDuracaoAulaMinutos, setUserEditDuracaoAulaMinutos] = useState<number | string>(DURACAO_AULA_PADRAO_MINUTOS);
  const [userEditDivisorHours, setUserEditDivisorHours] = useState<number | string>(DIVISOR_MENSAL_PADRAO);
  const [userEditAjudaDeCusto, setUserEditAjudaDeCusto] = useState<number | string>(0);
  const [userEditCompany, setUserEditCompany] = useState('');
  const [userEditAllowedLocations, setUserEditAllowedLocations] = useState<string[]>(['sede']);

  // Dynamic calculation for schedule input in user edit modal
  const userEditScheduleCalculation = useMemo(() => {
    return calculateDailyHoursFromSchedule(userEditContractSchedule);
  }, [userEditContractSchedule]);

  const handleUserEditScheduleChange = (val: string) => {
    setUserEditContractSchedule(val);
    if (val.trim()) {
      const calc = calculateDailyHoursFromSchedule(val);
      if (calc.workedMinutes > 0) {
        setUserEditContractDailyHoursFormatted(calc.dailyHoursFormatted);
      }
    }
  };

  const handleUserEditDailyHoursChange = (val: string) => {
    setUserEditContractDailyHoursFormatted(val);
  };

  const handleUserEditDailyHoursBlur = () => {
    if (userEditContractDailyHoursFormatted && userEditContractDailyHoursFormatted.trim()) {
      const min = parseHoursAndMinutesStringToMinutes(userEditContractDailyHoursFormatted);
      setUserEditContractDailyHoursFormatted(formatMinutesToHoursAndMinutes(min));
    }
  };

  // Sync form when targetUser changes or when opening modal
  useEffect(() => {
    if (targetUser) {
      setUserEditName(targetUser.name || '');
      setUserEditCargo(targetUser.cargoLabel || 'Estagiária / Monitora');
      setUserEditStartDate(getEffectiveStartDate(targetUser));
      setUserEditPhone(targetUser.phone || '');
      setUserEditPixKey(targetUser.pixKey || targetUser.phone || '');
      const shift = targetUser.workShiftType || (isContinuousShift(targetUser, targetUser.contractSchedule) ? 'continua_6h' : 'padrao_8h');
      setUserEditWorkShiftType(shift);
      setUserEditContractSchedule(targetUser.contractSchedule || (shift === 'continua_6h' ? '11:40 - 17:40' : '07:30 - 11:30 / 13:00 - 17:48'));
      setUserEditContractDailyHoursFormatted(
        targetUser.contractDailyHoursFormatted ||
        formatMinutesToHoursAndMinutes(targetUser.contractDailyMinutes || (shift === 'continua_6h' ? 360 : 528))
      );
      setUserEditBaseSalary(targetUser.baseSalary != null ? targetUser.baseSalary : 1200);
      setUserEditRegimeTrabalho(targetUser.regimeTrabalho || 'mensalista');
      setUserEditValorHoraAula(targetUser.valorHoraAula != null ? targetUser.valorHoraAula : '');
      setUserEditDuracaoAulaMinutos(targetUser.duracaoAulaMinutos != null ? targetUser.duracaoAulaMinutos : DURACAO_AULA_PADRAO_MINUTOS);
      setUserEditDivisorHours(targetUser.contractDivisorHours || DIVISOR_MENSAL_PADRAO);
      setUserEditAjudaDeCusto(targetUser.ajudaDeCusto != null ? targetUser.ajudaDeCusto : 0);
      setUserEditCompany(targetUser.company || 'GADAL - Gestão e Apoio');
      setUserEditAllowedLocations(
        Array.isArray(targetUser.allowedLocations) && targetUser.allowedLocations.length > 0
          ? targetUser.allowedLocations
          : ['sede']
      );
    }
  }, [targetUser, showEditUserModal]);

  const handleSaveUserContractSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUser) return;

    let resolvedMinutes = userEditWorkShiftType === 'continua_6h' ? 360 : 528;
    if (userEditContractDailyHoursFormatted && userEditContractDailyHoursFormatted.trim()) {
      resolvedMinutes = parseHoursAndMinutesStringToMinutes(userEditContractDailyHoursFormatted);
    } else if (userEditContractSchedule && userEditContractSchedule.includes('-')) {
      resolvedMinutes = calculateDailyHoursFromSchedule(userEditContractSchedule).workedMinutes;
    }
    const formattedHoursStr = formatMinutesToHoursAndMinutes(resolvedMinutes);
    const decimalHours = Number((resolvedMinutes / 60).toFixed(2));
    const parsedSalary = userEditBaseSalary !== '' && !isNaN(Number(userEditBaseSalary)) ? Math.max(0, Number(userEditBaseSalary)) : 1200;
    const parsedDivisor = userEditDivisorHours !== '' && !isNaN(Number(userEditDivisorHours)) ? Math.max(1, Number(userEditDivisorHours)) : DIVISOR_MENSAL_PADRAO;
    const parsedAjuda = userEditAjudaDeCusto !== '' && !isNaN(Number(userEditAjudaDeCusto)) ? Math.max(0, Number(userEditAjudaDeCusto)) : 0;
    const computedHourlyRate = Number((parsedSalary / parsedDivisor).toFixed(4));

    if (userEditRegimeTrabalho === 'professor_horista' || userEditRegimeTrabalho === 'prestador_aula_efetiva') {
      const parsedHoraAula = Number(userEditValorHoraAula);
      if (!userEditValorHoraAula || isNaN(parsedHoraAula) || parsedHoraAula <= 0) {
        setPunchFeedback({
          text: `Para o regime ${userEditRegimeTrabalho === 'prestador_aula_efetiva' ? 'Prestador por Aula Efetiva' : 'Professor Horista'}, o campo Valor da Hora-Aula (R$) é obrigatório e deve ser maior que zero.`,
          type: 'error',
        });
        setTimeout(() => setPunchFeedback(null), 4000);
        return;
      }
    }

    const finalSchedule = userEditContractSchedule.trim() || undefined;
    let userHorarioInicio = (targetUser?.horarioInicio || '').trim();
    let userHorarioFim = (targetUser?.horarioFim || '').trim();
    if (finalSchedule) {
      const parsedSched = parseContractSchedule(finalSchedule);
      if (parsedSched.start && parsedSched.end) {
        userHorarioInicio = parsedSched.start;
        userHorarioFim = parsedSched.end;
      }
    }

    const resolvedStartDate = userEditStartDate.trim() || undefined;

    const updatedUser: UserProfile = {
      ...targetUser,
      name: userEditName.trim() || targetUser.name,
      cargoLabel: userEditCargo.trim() || targetUser.cargoLabel,
      startDate: resolvedStartDate,
      dataAdmissao: resolvedStartDate,
      phone: userEditPhone.trim() || undefined,
      pixKey: userEditPixKey.trim() || userEditPhone.trim() || undefined,
      regimeTrabalho: userEditRegimeTrabalho,
      regimeContratual: userEditRegimeTrabalho === 'prestador_aula_efetiva'
        ? 'Prestador por Aula Efetiva (PJ/Horista Efetivo)'
        : userEditRegimeTrabalho === 'professor_horista'
        ? 'Prof. Horista'
        : (userEditWorkShiftType === 'continua_6h'
            ? 'Jornada Contínua / Mensalista (6h)'
            : (targetUser?.regimeContratual && !targetUser.regimeContratual.toLowerCase().includes('horista')
                ? targetUser.regimeContratual
                : 'CLT')),
      valorHoraAula: (userEditRegimeTrabalho === 'professor_horista' || userEditRegimeTrabalho === 'prestador_aula_efetiva') ? Number(userEditValorHoraAula) : undefined,
      duracaoAulaMinutos: Number(userEditDuracaoAulaMinutos) || DURACAO_AULA_PADRAO_MINUTOS,
      workShiftType: userEditWorkShiftType,
      contractSchedule: finalSchedule,
      horarioInicio: userHorarioInicio || undefined,
      horarioFim: userHorarioFim || undefined,
      contractDailyHours: decimalHours,
      contractDailyMinutes: resolvedMinutes,
      contractDailyHoursFormatted: formattedHoursStr,
      contractDivisorHours: parsedDivisor,
      hourlyRate: (userEditRegimeTrabalho === 'professor_horista' || userEditRegimeTrabalho === 'prestador_aula_efetiva') ? (Number(userEditValorHoraAula) || 0) : computedHourlyRate,
      ajudaDeCusto: parsedAjuda,
      baseSalary: parsedSalary,
      company: userEditCompany.trim() || 'GADAL - Gestão e Apoio',
      allowedLocations: userEditAllowedLocations.length > 0 ? userEditAllowedLocations : ['sede'],
      updatedAt: new Date().toISOString(),
    };

    if (onSaveUser) {
      await onSaveUser(updatedUser);
    }
    setShowEditUserModal(false);
    unlockBodyScroll();
    setPunchFeedback({
      text: `Dados contratuais de ${updatedUser.name} salvos com sucesso no Livro Ponto e sincronizados com todos os dispositivos!`,
      type: 'success',
    });
    setTimeout(() => setPunchFeedback(null), 4000);
  };

  // Keep state in sync with closingRecord when switching month/user
  useEffect(() => {
    setManualAddition(closingRecord?.manualAddition || 0);
    setManualAdditionNote(closingRecord?.manualAdditionNote || '');
    setManualDiscount(closingRecord?.manualDiscount || 0);
    setManualDiscountNote(closingRecord?.manualDiscountNote || '');
    if (isMonthClosed && closingRecord?.ajudaDeCusto !== undefined && closingRecord?.ajudaDeCusto !== null) {
      setMonthAjudaDeCusto(Number(closingRecord.ajudaDeCusto));
    } else if (targetUser?.ajudaDeCusto !== undefined && targetUser?.ajudaDeCusto !== null) {
      setMonthAjudaDeCusto(Number(targetUser.ajudaDeCusto));
    } else {
      setMonthAjudaDeCusto(0);
    }
  }, [isMonthClosed, closingRecord, targetUser?.ajudaDeCusto, selectedUserId, monthKey]);

  // Get user's records for this month
  const monthUserRecords = useMemo(() => {
    return pontoRecords.filter(
      (r) => r.userId === selectedUserId && r.date && r.date.startsWith(monthKey)
    );
  }, [pontoRecords, selectedUserId, monthKey]);

  // Construct full month days grid (01 to daysInMonth)
  const monthDaysGrid = useMemo(() => {
    const list: {
      dayNumber: number;
      dateStr: string;
      dayOfWeekName: string;
      dayOfWeekShort: string;
      isWk: boolean;
      isSat: boolean;
      isSun: boolean;
      isBeforeStartDate: boolean;
      holidayItem?: HolidayItem;
      record?: PontoRecord;
      defaultStatus: PontoStatus;
    }[] = [];

    for (let day = 1; day <= daysInMonth; day++) {
      const dayPad = String(day).padStart(2, '0');
      const dateStr = `${monthKey}-${dayPad}`;
      const d = new Date(selectedYear, selectedMonth - 1, day);
      const isSat = isSaturday(dateStr);
      const isSun = isSunday(dateStr);
      const isWk = isSat || isSun;
      const holidayItem = isHolidayOrRecess(dateStr, holidays);
      const isBeforeStartDate = Boolean(effectiveStartDate && dateStr < effectiveStartDate);

      let defaultStatus: PontoStatus = 'normal';
      if (isBeforeStartDate) {
        defaultStatus = 'pre_admissao';
      } else if (isSun) {
        defaultStatus = 'domingo';
      } else if (isSat) {
        defaultStatus = 'sabado';
      } else if (holidayItem) {
        defaultStatus = holidayItem.type === 'feriado' ? 'feriado' : 'recesso';
      }

      const existingRecord = monthUserRecords.find((r) => r.date === dateStr);

      list.push({
        dayNumber: day,
        dateStr,
        dayOfWeekName: getDayNameFull(d),
        dayOfWeekShort: ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][d.getDay()],
        isWk,
        isSat,
        isSun,
        isBeforeStartDate,
        holidayItem,
        record: existingRecord,
        defaultStatus: isBeforeStartDate ? 'pre_admissao' : (existingRecord?.status || defaultStatus),
      });
    }
    return list;
  }, [selectedYear, selectedMonth, monthKey, daysInMonth, holidays, monthUserRecords, effectiveStartDate]);

  // Registros de chamada/frequência para apuração inteira de aulas de prestadores PJ / Efetivo
  const effectiveAttendanceRecords = useMemo(() => {
    if (attendanceRecords && attendanceRecords.length > 0) {
      return attendanceRecords;
    }
    return loadAttendanceRecords();
  }, [attendanceRecords]);

  // Apuração de Aulas Efetivas por Chamadas Concluídas (Prestador PJ / Efetivo)
  const prestadorApuracao = useMemo(() => {
    if (regimeTrabalho !== 'prestador_aula_efetiva' || !targetUser) return null;
    const padMonth = String(selectedMonth).padStart(2, '0');
    const startDate = `${selectedYear}-${padMonth}-01`;
    const endDate = `${selectedYear}-${padMonth}-${String(daysInMonth).padStart(2, '0')}`;
    const activities = Array.isArray(targetUser.assignedActivities) && targetUser.assignedActivities.length > 0
      ? targetUser.assignedActivities
      : (targetUser.specialtyActivity ? [targetUser.specialtyActivity] : ['Flauta']);

    return calculateApuracaoAulasEfetivasPrestador({
      prestador: targetUser,
      startDate,
      endDate,
      holidays,
      records: effectiveAttendanceRecords,
      prestadorActivities: activities,
    });
  }, [regimeTrabalho, targetUser, selectedYear, selectedMonth, daysInMonth, holidays, effectiveAttendanceRecords]);

  // Apuração da Folha do Professor Horista CLT (Sincronizado com a Grade Horária)
  const professorHoristaFolha = useMemo(() => {
    if (regimeTrabalho !== 'professor_horista' || !targetUser) return null;
    const padMonth = String(selectedMonth).padStart(2, '0');
    const startDate = `${selectedYear}-${padMonth}-01`;
    const endDate = `${selectedYear}-${padMonth}-${String(daysInMonth).padStart(2, '0')}`;
    const activities = Array.isArray(targetUser.assignedActivities) && targetUser.assignedActivities.length > 0
      ? targetUser.assignedActivities
      : (targetUser.specialtyActivity ? [targetUser.specialtyActivity] : ['Balé', 'Dança']);

    return calculateFolhaProfessorHorista({
      professor: targetUser,
      startDate,
      endDate,
      holidays,
      records: effectiveAttendanceRecords,
      pontoRecords: monthUserRecords,
      schedules,
      professorActivities: activities,
      manualAddition,
      manualAdditionNote,
      manualDiscount,
      manualDiscountNote,
      ajudaDeCusto,
    });
  }, [
    regimeTrabalho,
    targetUser,
    selectedYear,
    selectedMonth,
    daysInMonth,
    holidays,
    effectiveAttendanceRecords,
    monthUserRecords,
    schedules,
    manualAddition,
    manualAdditionNote,
    manualDiscount,
    manualDiscountNote,
    ajudaDeCusto,
  ]);

  const [copiedEspelhoFolha, setCopiedEspelhoFolha] = useState(false);
  const [showEspelhoGrade, setShowEspelhoGrade] = useState(false);

  // Financial Calculations
  const financials = useMemo(() => {
    return calculateMonthlyPontoFinancials({
      records: monthUserRecords,
      holidays,
      year: selectedYear,
      month: selectedMonth,
      baseSalary,
      regimeTrabalho,
      valorHoraAula,
      duracaoAulaMinutos,
      customTotalAulas: prestadorApuracao ? prestadorApuracao.totalAulasDadas : undefined,
      customFolhaHorista: professorHoristaFolha || undefined,
      divisorHours,
      divisorDays: 30,
      ajudaDeCusto,
      contractDailyHours,
      contractDailyMinutes,
      contractDailyHoursFormatted,
      contractSchedule,
      manualAddition,
      manualDiscount,
      startDate: effectiveStartDate || undefined,
      dataAdmissao: effectiveStartDate || undefined,
    });
  }, [
    monthUserRecords,
    holidays,
    selectedYear,
    selectedMonth,
    baseSalary,
    regimeTrabalho,
    valorHoraAula,
    duracaoAulaMinutos,
    prestadorApuracao,
    professorHoristaFolha,
    divisorHours,
    ajudaDeCusto,
    contractDailyHours,
    contractDailyMinutes,
    contractDailyHoursFormatted,
    contractSchedule,
    manualAddition,
    manualDiscount,
    effectiveStartDate,
  ]);

  // Handle Quick Punch (Validação obrigatória de Rede Wi-Fi Institucional + Data de Início / Admissão)
  const handleQuickPunch = async () => {
    const currentNow = new Date();
    const todayStr = toISODateString(currentNow);
    if (effectiveStartDate && todayStr < effectiveStartDate) {
      setPunchFeedback({
        text: `Colaborador(a) inicia em ${effectiveStartDateBR} — marcação de ponto não exigida antes desta data.`,
        type: 'info',
      });
      setTimeout(() => setPunchFeedback(null), 5000);
      return;
    }

    if (isRegisteringPunchRef.current) return;
    isRegisteringPunchRef.current = true;
    setIsRegisteringPunch(true);

    try {
      // Validação híbrida "IP OU Geolocalização" (Colégio Crescer)
      const activeRadius = pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS;
      const presenceCheck = await verifySchoolPresence({
        allowedIPs: pontoNetworkSettings.allowedSchoolIPs,
        requireRegisteredIP: pontoNetworkSettings.requireRegisteredIP,
        user: targetUser || currentUser,
        customRadiusMeters: activeRadius,
      });

      if (!presenceCheck.isValid) {
        setWifiModal({
          isOpen: true,
          clientIp: presenceCheck.clientIp,
          distanceMeters: presenceCheck.distanceMeters,
          radiusMeters: presenceCheck.radiusMeters || activeRadius,
          reason: presenceCheck.reason,
          message: presenceCheck.errorMessage,
        });
        return;
      }

      const currentHoursMinutes = `${String(currentNow.getHours()).padStart(2, '0')}:${String(currentNow.getMinutes()).padStart(2, '0')}`;

      const freshLocal = loadPontoRecords();
      const dayRecord =
        pontoRecords.find((r) => r.userId === selectedUserId && r.date === todayStr) ||
        freshLocal.find((r) => r.userId === selectedUserId && r.date === todayStr) ||
        monthUserRecords.find((r) => r.date === todayStr);

      const isValidatedByIp = presenceCheck.method === 'ip';
      const resolvedNetworkName = isValidatedByIp
        ? presenceCheck.networkName || DEFAULT_NETWORK_NAME
        : undefined;

      const auditPayload = isValidatedByIp
        ? {
            wifiValidated: true,
            networkName: resolvedNetworkName,
            ...(presenceCheck.clientIp ? { clientIp: presenceCheck.clientIp } : {}),
          }
        : {
            geofenceValidated: true,
            locationId: presenceCheck.locationId,
            locationName: presenceCheck.locationName,
            latitude: presenceCheck.latitude,
            longitude: presenceCheck.longitude,
            distanceMeters: presenceCheck.distanceMeters,
            ...(presenceCheck.clientIp ? { clientIp: presenceCheck.clientIp } : {}),
          };

      const result = await registerPunch({
        userId: selectedUserId,
        userName: targetUser?.name || 'Colaborador',
        dateStr: todayStr,
        currentTime: currentHoursMinutes,
        existingRecord: dayRecord,
        updatedByName: currentUser?.name || targetUser?.name || 'Sistema',
        auditData: auditPayload,
      });

      if (!result.success || !result.updatedRecord) {
        setPunchFeedback({
          text: result.error || 'Não foi possível registrar a batida.',
          type: 'info',
        });
        setTimeout(() => setPunchFeedback(null), 5000);
        return;
      }

      const recordWithAudit: PontoRecord = {
        ...result.updatedRecord,
        ...auditPayload,
      };

      try {
        await onSavePontoRecord(recordWithAudit);
      } catch (err: any) {
        console.warn('Aviso ao sincronizar batida de ponto no Firestore:', err);
      }

      playPontoSuccessSound();

      let slotDisplayName = 'Batida';
      if (result.slotAssigned === 'entry1' || result.slotNumber === 1) {
        slotDisplayName = 'Entrada 1';
      } else if (result.slotAssigned === 'exit1' || result.slotNumber === 2) {
        slotDisplayName = 'Saída 1';
      } else if (result.slotAssigned === 'entry2' || result.slotNumber === 3) {
        slotDisplayName = 'Entrada 2';
      } else if (result.slotAssigned === 'exit2' || result.slotNumber === 4) {
        slotDisplayName = 'Saída 2';
      } else if (result.slotName) {
        slotDisplayName = result.slotName;
      }

      setPunchFeedback({
        text: `${slotDisplayName} registrada às ${currentHoursMinutes} com sucesso!`,
        type: 'success',
      });
      setTimeout(() => setPunchFeedback(null), 5000);
    } finally {
      setTimeout(() => {
        setIsRegisteringPunch(false);
        isRegisteringPunchRef.current = false;
      }, 300);
    }
  };

  // Check how many overlapped records exist in the current month for the selected user
  const overlappedRecordsInMonth = useMemo(() => {
    return monthUserRecords.filter((r) => isOverlappedPontoRecord(r, contractSchedule));
  }, [monthUserRecords, contractSchedule]);

  // Handler to repair all overlapped/corrupted punch records for the current user and whole database
  const handleRepairOverlappedRecords = () => {
    const usersMap = new Map<string, UserProfile>();
    users.forEach((u) => usersMap.set(u.id, u));

    const { repairedRecords, repairedCount, repairedDetails } = repairOverlappedPontoRecords(
      pontoRecords,
      usersMap,
      contractSchedule
    );

    if (repairedCount > 0) {
      const changedRecords = repairedRecords.filter((r) =>
        repairedDetails.some((d) => d.id === r.id)
      );
      onBatchSavePontoRecords(changedRecords);
      setPunchFeedback({
        text: `Trava e Correção Aplicadas: ${repairedCount} registro(s) com sobreposição foram restaurados com sucesso (Entrada 11:40 restabelecida e Saída 17:40 preservada)!`,
        type: 'success',
      });
    } else {
      setPunchFeedback({
        text: 'Nenhum registro corrompido ou com sobreposição de saída detectado. Todas as batidas estão íntegras!',
        type: 'info',
      });
    }
    setTimeout(() => setPunchFeedback(null), 5000);
  };

  // Month Navigation
  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear((y) => y - 1);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear((y) => y + 1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  // Lock / Unlock Month Closing (Admin Only) with Full Audit Trail
  const handleToggleMonthLock = async () => {
    if (!isAdmin) return;

    const newClosedState = !isMonthClosed;
    const closingId = `${selectedUserId}_${monthKey}`;
    const nowIso = new Date().toISOString();
    const adminName = currentUser?.name || 'Administrador / Coordenação';

    const prevHistory = closingRecord?.auditHistory || [];
    const newAuditEntry = {
      action: newClosedState ? ('travar' as const) : ('destravar' as const),
      performedBy: adminName,
      performedAt: nowIso,
      note: newClosedState
        ? `Mês de competência ${getMonthNameBR(selectedMonth)}/${selectedYear} travado e consolidado pela coordenação.`
        : `Mês de competência ${getMonthNameBR(selectedMonth)}/${selectedYear} reaberto e destravado para ajustes pela coordenação.`,
    };

    const updatedHistory = [...prevHistory, newAuditEntry];

    const newClosing: PontoMonthClosing = {
      id: closingId,
      userId: selectedUserId,
      userName: targetUser?.name || 'Colaborador',
      userCargo: targetUser?.cargoLabel || 'Estagiária',
      monthKey,
      year: selectedYear,
      month: selectedMonth,
      baseSalary,
      regimeTrabalho: financials.regimeTrabalho,
      valorHoraAula: financials.valorHoraAula,
      duracaoAulaMinutos: financials.duracaoAulaMinutos,
      totalAulas: financials.totalAulas,
      salarioAulas: financials.salarioAulas,
      horaAtividade: financials.horaAtividade,
      dsr: financials.dsr,
      divisorHours: financials.divisorHours,
      divisorDays: 30,
      hourlyRate: financials.hourlyRate,
      ajudaDeCusto: financials.ajudaDeCusto,
      extraHoursRateMultiplier: financials.extraHoursRateMultiplier,
      contractDailyHours,
      contractDailyMinutes,
      contractDailyHoursFormatted,
      contractSchedule,
      workShiftType: targetUser?.workShiftType || (isUserContinuous ? 'continua_6h' : 'padrao_8h'),
      companyName,
      institutionName,
      pixKey,
      startDate: effectiveStartDate || undefined,
      dataAdmissao: effectiveStartDate || undefined,
      unjustifiedAbsencesCount: financials.unjustifiedAbsencesCount,
      unjustifiedAbsencesDiscount: financials.unjustifiedAbsencesDiscount,
      missingMinutesTotal: financials.totalMissingMinutes,
      missingHoursDiscount: financials.missingHoursDiscount,
      extraMinutesTotal: financials.totalExtraMinutes,
      extraHoursAmount: financials.extraHoursAmount,
      extraMinutes50Total: financials.totalExtraMinutes50,
      extraHours50Amount: financials.extraHours50Amount,
      extraMinutes100Total: financials.totalExtraMinutes100,
      extraHours100Amount: financials.extraHours100Amount,
      restDaysWorkedCount: financials.restDaysWorkedCount,
      manualAddition,
      manualAdditionNote,
      manualDiscount,
      manualDiscountNote,
      netTotal: financials.netTotal,
      isClosed: newClosedState,
      closedAt: newClosedState ? nowIso : (closingRecord?.closedAt || ''),
      closedBy: newClosedState ? adminName : (closingRecord?.closedBy || ''),
      unlockedAt: !newClosedState ? nowIso : (closingRecord?.unlockedAt || ''),
      unlockedBy: !newClosedState ? adminName : (closingRecord?.unlockedBy || ''),
      auditHistory: updatedHistory,
      signedDigitally: closingRecord?.signedDigitally || false,
      signedAt: closingRecord?.signedAt || '',
      signedBy: closingRecord?.signedBy || '',
      digitalSignatureHash: closingRecord?.digitalSignatureHash || '',
      updatedAt: nowIso,
    };

    try {
      await onSavePontoClosing(newClosing);

      if (newClosedState) {
        setPunchFeedback({
          text: `Folha de ${getMonthNameBR(selectedMonth)}/${selectedYear} TRAVADA com sucesso por ${adminName}. Novos registros e edições estão bloqueados.`,
          type: 'info',
        });
      } else {
        setPunchFeedback({
          text: `Folha de ${getMonthNameBR(selectedMonth)}/${selectedYear} REABERTA com sucesso por ${adminName}. Edições manuais liberadas e auditadas.`,
          type: 'success',
        });
      }
      setTimeout(() => setPunchFeedback(null), 5000);
    } catch (err: any) {
      console.error('Erro ao salvar estado de fechamento do mês:', err);
      const errMsg = err?.message ? ` (${err.message})` : '';
      setPunchFeedback({
        text: `Erro ao salvar fechamento/abertura da folha no servidor${errMsg}. O fechamento NÃO foi marcado como concluído.`,
        type: 'error',
        onRetry: () => handleToggleMonthLock(),
      });
    }
  };

  // Save Manual Adjustments
  const handleSaveAdjustments = async () => {
    const closingId = `${selectedUserId}_${monthKey}`;
    const newClosing: PontoMonthClosing = {
      id: closingId,
      userId: selectedUserId,
      userName: targetUser?.name || 'Colaborador',
      userCargo: targetUser?.cargoLabel || 'Estagiária',
      monthKey,
      year: selectedYear,
      month: selectedMonth,
      baseSalary,
      regimeTrabalho: financials.regimeTrabalho,
      valorHoraAula: financials.valorHoraAula,
      duracaoAulaMinutos: financials.duracaoAulaMinutos,
      totalAulas: financials.totalAulas,
      salarioAulas: financials.salarioAulas,
      horaAtividade: financials.horaAtividade,
      dsr: financials.dsr,
      divisorHours: financials.divisorHours,
      divisorDays: 30,
      hourlyRate: financials.hourlyRate,
      ajudaDeCusto: financials.ajudaDeCusto,
      extraHoursRateMultiplier: financials.extraHoursRateMultiplier,
      contractDailyHours,
      contractDailyMinutes,
      contractDailyHoursFormatted,
      contractSchedule,
      workShiftType: targetUser?.workShiftType || (isUserContinuous ? 'continua_6h' : 'padrao_8h'),
      companyName,
      institutionName,
      pixKey,
      startDate: effectiveStartDate || undefined,
      dataAdmissao: effectiveStartDate || undefined,
      unjustifiedAbsencesCount: financials.unjustifiedAbsencesCount,
      unjustifiedAbsencesDiscount: financials.unjustifiedAbsencesDiscount,
      missingMinutesTotal: financials.totalMissingMinutes,
      missingHoursDiscount: financials.missingHoursDiscount,
      extraMinutesTotal: financials.totalExtraMinutes,
      extraHoursAmount: financials.extraHoursAmount,
      extraMinutes50Total: financials.totalExtraMinutes50,
      extraHours50Amount: financials.extraHours50Amount,
      extraMinutes100Total: financials.totalExtraMinutes100,
      extraHours100Amount: financials.extraHours100Amount,
      restDaysWorkedCount: financials.restDaysWorkedCount,
      manualAddition,
      manualAdditionNote,
      manualDiscount,
      manualDiscountNote,
      netTotal: financials.netTotal,
      isClosed: isMonthClosed,
      closedAt: closingRecord?.closedAt || '',
      closedBy: closingRecord?.closedBy || '',
      signedDigitally: closingRecord?.signedDigitally || false,
      signedAt: closingRecord?.signedAt || '',
      signedBy: closingRecord?.signedBy || '',
      digitalSignatureHash: closingRecord?.digitalSignatureHash || '',
      updatedAt: new Date().toISOString(),
    };
    try {
      await onSavePontoClosing(newClosing);
      setPunchFeedback({ text: 'Ajustes financeiros salvos com sucesso!', type: 'success' });
    } catch (err) {
      console.error('Erro ao salvar ajustes financeiros:', err);
      setPunchFeedback({ text: 'Erro ao salvar ajustes financeiros no servidor.', type: 'error' });
    }
    setTimeout(() => setPunchFeedback(null), 3000);
  };

  // Digital Signature action for Collaborator / Admin
  const handleSignReceiptDigitally = async () => {
    const closingId = `${selectedUserId}_${monthKey}`;
    const nowIso = new Date().toISOString();
    const hash = generateDigitalSignatureHash(
      selectedUserId,
      targetUser?.name || 'Colaborador',
      monthKey,
      nowIso
    );

    const updatedClosing: PontoMonthClosing = {
      id: closingId,
      userId: selectedUserId,
      userName: targetUser?.name || 'Colaborador',
      userCargo: targetUser?.cargoLabel || 'Estagiária',
      monthKey,
      year: selectedYear,
      month: selectedMonth,
      baseSalary,
      regimeTrabalho: financials.regimeTrabalho,
      valorHoraAula: financials.valorHoraAula,
      duracaoAulaMinutos: financials.duracaoAulaMinutos,
      totalAulas: financials.totalAulas,
      salarioAulas: financials.salarioAulas,
      horaAtividade: financials.horaAtividade,
      dsr: financials.dsr,
      divisorHours: financials.divisorHours,
      divisorDays: 30,
      hourlyRate: financials.hourlyRate,
      ajudaDeCusto: financials.ajudaDeCusto,
      extraHoursRateMultiplier: financials.extraHoursRateMultiplier,
      contractDailyHours,
      contractDailyMinutes,
      contractDailyHoursFormatted,
      contractSchedule,
      workShiftType: targetUser?.workShiftType || (isUserContinuous ? 'continua_6h' : 'padrao_8h'),
      companyName,
      institutionName,
      pixKey,
      startDate: effectiveStartDate || undefined,
      dataAdmissao: effectiveStartDate || undefined,
      unjustifiedAbsencesCount: financials.unjustifiedAbsencesCount,
      unjustifiedAbsencesDiscount: financials.unjustifiedAbsencesDiscount,
      extraMinutesTotal: financials.totalExtraMinutes,
      extraHoursAmount: financials.extraHoursAmount,
      extraMinutes50Total: financials.totalExtraMinutes50,
      extraHours50Amount: financials.extraHours50Amount,
      extraMinutes100Total: financials.totalExtraMinutes100,
      extraHours100Amount: financials.extraHours100Amount,
      restDaysWorkedCount: financials.restDaysWorkedCount,
      manualAddition,
      manualAdditionNote,
      manualDiscount,
      manualDiscountNote,
      netTotal: financials.netTotal,
      isClosed: isMonthClosed,
      closedAt: closingRecord?.closedAt || '',
      closedBy: closingRecord?.closedBy || '',
      signedDigitally: true,
      signedAt: nowIso,
      signedBy: currentUser?.name || targetUser?.name || 'Colaborador',
      digitalSignatureHash: hash,
      updatedAt: nowIso,
    };

    try {
      await onSavePontoClosing(updatedClosing);
      setPunchFeedback({
        text: 'Recibo assinado digitalmente com sucesso! Carimbo jurídico registrado.',
        type: 'success',
      });
    } catch (err) {
      console.error('Erro ao assinar recibo digitalmente:', err);
      setPunchFeedback({
        text: 'Erro ao salvar assinatura digital no servidor.',
        type: 'error',
      });
    }
    setTimeout(() => setPunchFeedback(null), 4000);
  };

  /**
   * Abre a modal de ajuste de batida para o dia selecionado.
   * Se o dia ainda não tiver batidas salvas (dia sem registro prévio):
   * 1. Consulta os campos horarioInicio e horarioFim do contrato do colaborador selecionado (ex: 13:00 e 17:30 no caso do Danyel Pereira);
   * 2. Se não estiverem explícitos em horarioInicio/horarioFim, extrai do contractSchedule cadastrado na ficha do colaborador ou no fechamento mensal;
   * 3. Fallback inteligente: caso o colaborador não tenha horários contratuais definidos em sua ficha,
   *    utiliza como fallback o horário estipulado para a jornada dele (ex: padrão 8h -> 07:30 e 17:18; contínua 6h -> 11:40 e 17:40);
   * 4. Para dias de fim de semana (sábado/domingo), os campos iniciam vazios;
   * 5. Para jornada contínua (como a do Danyel), preenche entrada em entry1 e saída em exit2 (com exit1 e entry2 vazios).
   */
  const handleOpenEditModal = (item: (typeof monthDaysGrid)[0], existingRec?: PontoRecord) => {
    if (item.isBeforeStartDate || (effectiveStartDate && item.dateStr < effectiveStartDate)) {
      setPunchFeedback({
        text: `Dia anterior à data de início contratual (${effectiveStartDateBR || 'Pré-Admissão'}). Caso precise liberar este dia, ajuste a Data de Início / Admissão em "Editar Dados Contratuais".`,
        type: 'info',
      });
      setTimeout(() => setPunchFeedback(null), 4500);
      return;
    }

    if (existingRec) {
      setShowEditDayModal(existingRec);
      return;
    }

    // 1. Obter horários contratuais individuais da ficha do colaborador
    let defaultStart = (targetUser?.horarioInicio || '').trim();
    let defaultEnd = (targetUser?.horarioFim || '').trim();

    // 2. Se não houver horário explícito direto, analisar o horário contratual (contractSchedule)
    const effectiveSchedule = (contractSchedule || targetUser?.contractSchedule || '').trim();
    if ((!defaultStart || !defaultEnd) && effectiveSchedule) {
      const parsed = parseContractSchedule(effectiveSchedule);
      if (parsed.start && parsed.end) {
        if (!defaultStart) defaultStart = parsed.start;
        if (!defaultEnd) defaultEnd = parsed.end;
      }
    }

    // 3. Fallback Inteligente: baseado na jornada estipulada do colaborador
    if (!defaultStart || !defaultEnd) {
      const shiftType = targetUser?.workShiftType || (isUserContinuous ? 'continua_6h' : 'padrao_8h');
      if (shiftType === 'padrao_8h') {
        if (!defaultStart) defaultStart = '07:30';
        if (!defaultEnd) defaultEnd = '17:18';
      } else {
        // Padrão jornada contínua (6 horas)
        if (!defaultStart) defaultStart = '11:40';
        if (!defaultEnd) defaultEnd = '17:40';
      }
    }

    let initialEntry1 = item.isWk ? '' : defaultStart;
    let initialExit1 = '';
    let initialEntry2 = '';
    let initialExit2 = item.isWk ? '' : defaultEnd;

    // Se não for jornada contínua e a jornada contratual tiver intervalo de almoço definido (ex: 07:30 - 11:30 / 13:00 - 17:42)
    if (!item.isWk && !isUserContinuous && effectiveSchedule.includes('/')) {
      const timeRegex = /\b([0-1]?[0-9]|2[0-3]):([0-5][0-9])\b/g;
      const matches = Array.from(effectiveSchedule.matchAll(timeRegex));
      if (matches.length >= 4) {
        initialEntry1 = matches[0][0];
        initialExit1 = matches[1][0];
        initialEntry2 = matches[2][0];
        initialExit2 = matches[3][0];
      }
    }

    const initialRec: PontoRecord = {
      id: `${selectedUserId}_${item.dateStr}`,
      userId: selectedUserId,
      userName: targetUser?.name || '',
      date: item.dateStr,
      monthKey,
      dayNumber: item.dayNumber,
      entry1: initialEntry1,
      exit1: initialExit1,
      entry2: initialEntry2,
      exit2: initialExit2,
      status: item.defaultStatus,
    };

    setShowEditDayModal(initialRec);
  };

  // Save Day Edit Modal
  const handleSaveDayEdit = async (recordToSave: PontoRecord) => {
    const hasCompletePunches = isDayShiftComplete(recordToSave, isUserContinuous);
    const finalRecord: PontoRecord = {
      ...recordToSave,
      entry1: recordToSave.entry1 || recordToSave.entrada_1 || '',
      exit1: recordToSave.exit1 || recordToSave.saida_1 || '',
      entry2: recordToSave.entry2 || recordToSave.entrada_2 || '',
      exit2: recordToSave.exit2 || recordToSave.saida_2 || '',
      entrada_1: recordToSave.entry1 || recordToSave.entrada_1 || '',
      saida_1: recordToSave.exit1 || recordToSave.saida_1 || '',
      entrada_2: recordToSave.entry2 || recordToSave.entrada_2 || '',
      saida_2: recordToSave.exit2 || recordToSave.saida_2 || '',
      status: (hasCompletePunches && (!recordToSave.status || recordToSave.status === 'normal')) ? 'normal' : (recordToSave.status || 'normal'),
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'Administrador',
    };
    try {
      await onSavePontoRecord(finalRecord);
      setShowEditDayModal(null);
      unlockBodyScroll();
      setPunchFeedback({ text: 'Registro do dia atualizado e recálculo financeiro aplicado com sucesso!', type: 'success' });
    } catch (err) {
      console.error('Erro ao salvar registro de ponto:', err);
      setPunchFeedback({ text: 'Erro ao salvar registro de ponto no banco.', type: 'error' });
      unlockBodyScroll();
    }
    setTimeout(() => setPunchFeedback(null), 3500);
  };

  const [isGeneratingAllPDF, setIsGeneratingAllPDF] = useState(false);

  // Generate All Timecards PDF in Batch (Consolidated Single PDF)
  const handleGenerateAllPontoPDF = async (saveImmediately = false) => {
    setIsGeneratingAllPDF(true);
    try {
      // Coleta todos os colaboradores com relevância para a competência selecionada
      const targetUsersList = availableUsers.filter((u) => {
        if (isUserActive(u)) return true;
        return pontoRecords.some((r) => r.userId === u.id && r.date && r.date.startsWith(monthKey));
      });

      if (targetUsersList.length === 0) {
        setPunchFeedback({
          text: 'Nenhum colaborador ativo encontrado para a competência selecionada.',
          type: 'error',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
        return;
      }

      const optionsList = targetUsersList.map((usr) => {
        const userRecords = pontoRecords.filter(
          (r) => r.userId === usr.id && r.date && r.date.startsWith(monthKey)
        );
        const closing = pontoClosings.find((c) => c.userId === usr.id && c.monthKey === monthKey);
        const userAdmission = getEffectiveStartDate(usr);

        // Monta o grid dos dias para este usuário
        const userGrid = [];
        for (let day = 1; day <= daysInMonth; day++) {
          const dayPad = String(day).padStart(2, '0');
          const dateStr = `${monthKey}-${dayPad}`;
          const d = new Date(selectedYear, selectedMonth - 1, day);
          const isSat = isSaturday(dateStr);
          const isSun = isSunday(dateStr);
          const isWk = isSat || isSun;
          const holidayItem = isHolidayOrRecess(dateStr, holidays);
          const isBeforeAdmission = Boolean(userAdmission && dateStr < userAdmission);

          let defaultStatus: PontoStatus = 'normal';
          if (isBeforeAdmission) {
            defaultStatus = 'pre_admissao';
          } else if (isSun) {
            defaultStatus = 'domingo';
          } else if (isSat) {
            defaultStatus = 'sabado';
          } else if (holidayItem) {
            defaultStatus = holidayItem.type === 'feriado' ? 'feriado' : 'recesso';
          }

          const existingRecord = userRecords.find((r) => r.date === dateStr);

          userGrid.push({
            dayNumber: day,
            dateStr,
            dayOfWeekName: getDayNameFull(d),
            dayOfWeekShort: ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][d.getDay()],
            isWk,
            isSat,
            isSun,
            isBeforeStartDate: isBeforeAdmission,
            holidayItem,
            record: existingRecord,
            defaultStatus: isBeforeAdmission ? 'pre_admissao' : (existingRecord?.status || defaultStatus),
          });
        }

        const usrSchedule = closing?.contractSchedule || usr.contractSchedule || '11:40 - 17:40';
        const usrHoursFmt = closing?.contractDailyHoursFormatted || usr.contractDailyHoursFormatted || '6h 00min';
        const usrSalary = closing?.baseSalary !== undefined && closing.baseSalary !== null
          ? closing.baseSalary
          : (usr.baseSalary !== undefined && usr.baseSalary !== null ? usr.baseSalary : 1200);
        const usrRegime = closing?.regimeTrabalho || usr.regimeTrabalho || 'mensalista';
        const usrDivisor = closing?.divisorHours || usr.contractDivisorHours || DIVISOR_MENSAL_PADRAO;
        const usrAjuda = closing?.ajudaDeCusto !== undefined && closing.ajudaDeCusto !== null
          ? Number(closing.ajudaDeCusto)
          : (Number(usr.ajudaDeCusto) || 0);

        const usrFinancials = calculateMonthlyPontoFinancials({
          records: userRecords,
          holidays,
          year: selectedYear,
          month: selectedMonth,
          baseSalary: usrSalary,
          regimeTrabalho: usrRegime,
          valorHoraAula: usr.valorHoraAula,
          duracaoAulaMinutos: usr.duracaoAulaMinutos || DURACAO_AULA_PADRAO_MINUTOS,
          divisorHours: usrDivisor,
          divisorDays: 30,
          ajudaDeCusto: usrAjuda,
          contractDailyHours: usr.contractDailyHours,
          contractDailyMinutes: usr.contractDailyMinutes,
          contractDailyHoursFormatted: usrHoursFmt,
          contractSchedule: usrSchedule,
          manualAddition: closing?.manualAddition || 0,
          manualDiscount: closing?.manualDiscount || 0,
          startDate: userAdmission || undefined,
          dataAdmissao: userAdmission || undefined,
        });

        return {
          user: {
            ...usr,
            startDate: userAdmission || undefined,
            dataAdmissao: userAdmission || undefined,
          },
          month: selectedMonth,
          year: selectedYear,
          monthDaysGrid: userGrid,
          financials: usrFinancials,
          closingRecord: closing ? { ...closing, startDate: userAdmission || closing.startDate, dataAdmissao: userAdmission || closing.dataAdmissao } : closing,
          companyName: usr.company || 'GADAL - Gestão e Apoio',
          institutionName: 'Instituto Educacional Crescer',
          pixKey: usr.pixKey || usr.phone || 'Pendente',
          contractSchedule: usrSchedule,
          contractDailyHoursFormatted: usrHoursFmt,
          saveImmediately: false,
        };
      });

      const monthName = getMonthNameBR(selectedMonth);
      const filename = `Espelhos_Ponto_TODOS_${monthName}_${selectedYear}.pdf`;
      const result = generateAllTimecardsPDF(optionsList, filename);

      if (saveImmediately) {
        result.download();
        setPunchFeedback({
          text: `Arquivo "${filename}" com ${targetUsersList.length} espelhos gerado e baixado!`,
          type: 'success',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
      } else {
        setPdfPreviewState({
          isOpen: true,
          doc: result.doc,
          dataUrl: result.dataUrl || result.dataUri,
          blobUrl: result.blobUrl,
          filename: result.filename,
          title: `Espelhos de Ponto em Lote - ${monthName}/${selectedYear} (${targetUsersList.length} Colaboradores)`,
          onDownload: result.download,
        });
      }
    } catch (err) {
      console.error('Erro ao gerar espelhos de ponto em lote:', err);
      setPunchFeedback({
        text: 'Erro ao gerar espelhos de ponto consolidados. Tente novamente.',
        type: 'error',
      });
      setTimeout(() => setPunchFeedback(null), 4000);
    } finally {
      setIsGeneratingAllPDF(false);
    }
  };

  const [isGeneratingAllReceipts, setIsGeneratingAllReceipts] = useState(false);

  // Generate All Payment Receipts PDF in Batch (Consolidated Single PDF)
  const handleGenerateAllReceiptsPDF = async (saveImmediately = false) => {
    setIsGeneratingAllReceipts(true);
    try {
      const targetUsersList = availableUsers.filter((u) => {
        if (isUserActive(u)) return true;
        return pontoRecords.some((r) => r.userId === u.id && r.date && r.date.startsWith(monthKey));
      });

      if (targetUsersList.length === 0) {
        setPunchFeedback({
          text: 'Nenhum colaborador ativo encontrado para a competência selecionada.',
          type: 'error',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
        return;
      }

      const receiptsOptionsList = targetUsersList.map((usr) => {
        const userRecords = pontoRecords.filter(
          (r) => r.userId === usr.id && r.date && r.date.startsWith(monthKey)
        );
        const closing = pontoClosings.find((c) => c.userId === usr.id && c.monthKey === monthKey);
        const userAdmission = getEffectiveStartDate(usr);

        const usrSchedule = closing?.contractSchedule || usr.contractSchedule || '11:40 - 17:40';
        const usrHoursFmt = closing?.contractDailyHoursFormatted || usr.contractDailyHoursFormatted || '6h 00min';
        const usrSalary = closing?.baseSalary !== undefined && closing.baseSalary !== null
          ? closing.baseSalary
          : (usr.baseSalary !== undefined && usr.baseSalary !== null ? usr.baseSalary : 1200);
        const usrRegime = closing?.regimeTrabalho || usr.regimeTrabalho || 'mensalista';
        const usrDivisor = closing?.divisorHours || usr.contractDivisorHours || DIVISOR_MENSAL_PADRAO;
        const usrAjuda = closing?.ajudaDeCusto !== undefined && closing.ajudaDeCusto !== null
          ? Number(closing.ajudaDeCusto)
          : (Number(usr.ajudaDeCusto) || 0);

        const usrFinancials = calculateMonthlyPontoFinancials({
          records: userRecords,
          holidays,
          year: selectedYear,
          month: selectedMonth,
          baseSalary: usrSalary,
          regimeTrabalho: usrRegime,
          valorHoraAula: usr.valorHoraAula,
          duracaoAulaMinutos: usr.duracaoAulaMinutos || DURACAO_AULA_PADRAO_MINUTOS,
          divisorHours: usrDivisor,
          divisorDays: 30,
          ajudaDeCusto: usrAjuda,
          contractDailyHours: usr.contractDailyHours,
          contractDailyMinutes: usr.contractDailyMinutes,
          contractDailyHoursFormatted: usrHoursFmt,
          contractSchedule: usrSchedule,
          manualAddition: closing?.manualAddition || 0,
          manualDiscount: closing?.manualDiscount || 0,
          startDate: userAdmission || undefined,
          dataAdmissao: userAdmission || undefined,
        });

        return {
          user: {
            ...usr,
            startDate: userAdmission || undefined,
            dataAdmissao: userAdmission || undefined,
          },
          month: selectedMonth,
          year: selectedYear,
          financials: usrFinancials,
          closingRecord: closing ? { ...closing, startDate: userAdmission || closing.startDate, dataAdmissao: userAdmission || closing.dataAdmissao } : closing,
          companyName: usr.company || 'GADAL - Gestão e Apoio',
          institutionName: 'Instituto Educacional Crescer',
          pixKey: usr.pixKey || usr.phone || 'Pendente',
          contractSchedule: usrSchedule,
          contractDailyHoursFormatted: usrHoursFmt,
          saveImmediately: false,
        };
      });

      const monthName = getMonthNameBR(selectedMonth);
      const filename = `Recibos_Pagamento_LOTE_${monthName}_${selectedYear}.pdf`;
      const result = generateAllReceiptsPDF(receiptsOptionsList, filename);

      if (saveImmediately) {
        result.download();
        setPunchFeedback({
          text: `Arquivo "${filename}" com ${targetUsersList.length} recibos gerado e baixado!`,
          type: 'success',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
      } else {
        setPdfPreviewState({
          isOpen: true,
          doc: result.doc,
          dataUrl: result.dataUrl || result.dataUri,
          blobUrl: result.blobUrl,
          filename: result.filename,
          title: `Recibos de Pagamento em Lote - ${monthName}/${selectedYear} (${targetUsersList.length} Colaboradores)`,
          onDownload: result.download,
        });
      }
    } catch (err) {
      console.error('Erro ao gerar recibos de pagamento em lote:', err);
      setPunchFeedback({
        text: 'Erro ao gerar recibos de pagamento em lote. Tente novamente.',
        type: 'error',
      });
      setTimeout(() => setPunchFeedback(null), 4000);
    } finally {
      setIsGeneratingAllReceipts(false);
    }
  };
  const handleGeneratePontoPDF = (saveImmediately = false) => {
    try {
      const result = generateLivroPontoPDFReport({
        user: targetUser,
        month: selectedMonth,
        year: selectedYear,
        monthDaysGrid,
        financials,
        closingRecord,
        companyName,
        institutionName,
        pixKey,
        contractSchedule,
        contractDailyHoursFormatted,
        saveImmediately,
      });

      if (!saveImmediately) {
        setPdfPreviewState({
          isOpen: true,
          doc: result.doc,
          dataUrl: result.dataUrl || result.dataUri,
          blobUrl: result.blobUrl,
          filename: result.filename,
          title: `ESPELHO DE PONTO — ${targetUser?.name || 'Colaborador'} (${getMonthNameBR(selectedMonth)}/${selectedYear})`,
          onDownload: result.download,
        });
      } else {
        setPunchFeedback({
          text: `PDF "${result.filename}" gerado e baixado com sucesso!`,
          type: 'success',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
      }
    } catch (err) {
      console.error('Erro ao gerar PDF do Livro Ponto:', err);
      setPunchFeedback({
        text: 'Não foi possível gerar o PDF. Verifique os dados e tente novamente.',
        type: 'error',
      });
      setTimeout(() => setPunchFeedback(null), 4000);
    }
  };

  // Exportar Espelho de Ponto em Planilha Excel (.xlsx)
  const handleExportExcelPonto = () => {
    try {
      const rows = monthDaysGrid.map((item) => {
        const rec = item.record;
        if (item.isBeforeStartDate) {
          return {
            Dia: item.dateStr,
            'Dia da Semana': item.dayOfWeekName || '',
            Entrada: '',
            'Saída Intervalo': '',
            'Retorno Intervalo': '',
            Saída: '',
            'Horas Trabalhadas': '0h00min',
            Status: 'Não Iniciado / Pré-Admissão',
            Observações: effectiveStartDateBR ? `Anterior ao início (${effectiveStartDateBR})` : 'Anterior ao início',
          };
        }
        const isDiaDescanso = item.isWk || Boolean(item.holidayItem) || rec?.status === 'sabado' || rec?.status === 'domingo' || rec?.status === 'feriado' || rec?.status === 'recesso';
        const dayCalc = rec ? calculateDayWorkedMinutes(rec, contractSchedule, 5, contractDailyMinutes, isDiaDescanso, holidays, targetUser, effectiveStartDate) : null;
        const workedFmt = dayCalc ? formatMinutesToHoursAndMinutes(dayCalc.workedMinutes) : '0h00min';

        return {
          Dia: item.dateStr,
          'Dia da Semana': item.dayOfWeekName || '',
          Entrada: rec?.entry1 || '',
          'Saída Intervalo': rec?.exit1 || '',
          'Retorno Intervalo': rec?.entry2 || '',
          Saída: rec?.exit2 || '',
          'Horas Trabalhadas': workedFmt,
          Status: rec?.status || item.defaultStatus || '',
          Observações: rec?.note || '',
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Espelho_Ponto');
      const filename = `Espelho_Ponto_${(targetUser?.name || 'Colaborador').replace(/\s+/g, '_')}_${selectedMonth}_${selectedYear}.xlsx`;
      XLSX.writeFile(wb, filename);

      setPunchFeedback({
        text: `Planilha Excel "${filename}" exportada com sucesso!`,
        type: 'success',
      });
      setTimeout(() => setPunchFeedback(null), 3500);
    } catch (e) {
      console.error('Erro ao exportar Excel do Livro Ponto:', e);
      setPunchFeedback({
        text: 'Não foi possível exportar a planilha Excel. Tente novamente.',
        type: 'error',
      });
      setTimeout(() => setPunchFeedback(null), 3500);
    }
  };

  // Generate Official PDF Report for Receipt & Quittance
  const handleGenerateReceiptPDF = (saveImmediately = true) => {
    try {
      const result = generateReciboBolsaPDF({
        user: targetUser,
        month: selectedMonth,
        year: selectedYear,
        financials,
        closingRecord,
        companyName,
        institutionName,
        pixKey,
        contractSchedule,
        contractDailyHoursFormatted,
        saveImmediately,
      });

      if (!saveImmediately) {
        setPdfPreviewState({
          isOpen: true,
          doc: result.doc,
          dataUrl: result.dataUrl || result.dataUri,
          blobUrl: result.blobUrl,
          filename: result.filename,
          title: `RECIBO DE BOLSA — ${targetUser?.name || 'Colaborador'} (${getMonthNameBR(selectedMonth)}/${selectedYear})`,
          onDownload: result.download,
        });
      } else {
        setPunchFeedback({
          text: `Recibo PDF "${result.filename}" baixado com sucesso!`,
          type: 'success',
        });
        setTimeout(() => setPunchFeedback(null), 3500);
      }
    } catch (err) {
      console.error('Erro ao gerar PDF do Recibo de Bolsa:', err);
      setPunchFeedback({
        text: 'Não foi possível gerar o PDF do recibo. Tente novamente.',
        type: 'error',
      });
      setTimeout(() => setPunchFeedback(null), 4000);
    }
  };

  return (
    <div
      ref={mainContainerRef}
      id="livro-ponto-main-container"
      tabIndex={-1}
      className="space-y-6 overflow-y-auto min-h-screen h-auto focus:outline-none"
    >
      {/* Top Notification Toast */}
      {punchFeedback && (
        <div
          className={`p-4 rounded-xl flex items-center justify-between text-sm font-medium border shadow-lg animate-in fade-in slide-in-from-top-2 ${
            punchFeedback.type === 'success'
              ? 'bg-emerald-950/80 border-emerald-500/50 text-emerald-200'
              : punchFeedback.type === 'error'
              ? 'bg-rose-950/80 border-rose-500/50 text-rose-200'
              : 'bg-indigo-950/80 border-indigo-500/50 text-indigo-200'
          }`}
        >
          <div className="flex items-center space-x-3">
            {punchFeedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            ) : punchFeedback.type === 'error' ? (
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
            ) : (
              <Info className="w-5 h-5 text-indigo-400 shrink-0" />
            )}
            <span>{punchFeedback.text}</span>
          </div>
          <div className="flex items-center space-x-2">
            {punchFeedback.onRetry && (
              <button
                type="button"
                onClick={() => {
                  const retry = punchFeedback.onRetry;
                  setPunchFeedback(null);
                  if (retry) retry();
                }}
                className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-lg transition shadow-md flex items-center space-x-1.5 cursor-pointer active:scale-95"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Tentar Novamente</span>
              </button>
            )}
            <button
              onClick={() => setPunchFeedback(null)}
              className="p-1 hover:bg-white/10 rounded-lg text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Header & Control Panel */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl">
        <div className="flex justify-between items-center gap-4 flex-wrap">
          {/* Zona Esquerda / Central: Título, Seletores de Período/Data e Botões de Exportação */}
          <div className="flex-1 min-w-[280px] space-y-3.5">
            {/* Linha 1: Título e Relógio Oficial com Tolerância e Wi-Fi */}
            <div className="flex items-center space-x-3">
              <div className="p-2.5 bg-indigo-600/20 border border-indigo-500/30 rounded-xl text-indigo-400 shrink-0">
                <Clock className="w-6 h-6 animate-pulse" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-black text-slate-100 flex items-center gap-2 truncate">
                  Fechamento do Ponto
                </h1>
                <p className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span>Horário Oficial: <strong className="text-emerald-400 font-mono">{liveClock}</strong></span>
                  <span>•</span>
                  {isAdmin ? (
                    <button
                      type="button"
                      onClick={handleOpenWifiConfigModal}
                      className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-semibold bg-emerald-950/60 hover:bg-emerald-900/60 px-2 py-0.5 rounded-md border border-emerald-800/60 transition cursor-pointer"
                      title={`Validação presencial: Wi-Fi/IP Institucional ou Geolocalização (raio ${pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m). Clique para configurar.`}
                    >
                      <Wifi className="w-3 h-3 text-emerald-400 shrink-0" />
                      <span>
                        Wi-Fi Institucional
                        {pontoNetworkSettings.allowedSchoolIPs.length > 0
                          ? ` (${pontoNetworkSettings.allowedSchoolIPs.length} IP)`
                          : ''}
                        {' '}ou GPS ({pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m)
                      </span>
                      <Settings className="w-3 h-3 text-emerald-300/80 shrink-0" />
                    </button>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 text-emerald-400 font-semibold bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-800/60"
                      title={`Validação presencial via Wi-Fi Institucional do Colégio Crescer ou Geolocalização (raio ${pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m)`}
                    >
                      <Wifi className="w-3 h-3 text-emerald-400 shrink-0" />
                      Wi-Fi Institucional ou GPS ({pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m)
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* Linha 2: Agrupamento de Seletores de Período/Data e Botões de Exportação (PDF, Excel, etc.) */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Seletor de Período / Mês de Competência */}
              <div className="inline-flex items-center space-x-1.5 bg-slate-950/80 border border-slate-800 rounded-xl px-2.5 py-1.5 shadow-2xs">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  className="p-1.5 hover:bg-slate-800 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                  title="Mês Anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="text-center px-1">
                  <span className="text-[10px] text-indigo-400 uppercase tracking-wider block font-bold leading-none">
                    Mês de Competência
                  </span>
                  <span className="text-xs font-black text-slate-100">
                    {getMonthNameBR(selectedMonth)} de {selectedYear}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  className="p-1.5 hover:bg-slate-800 text-slate-400 hover:text-white rounded-lg transition cursor-pointer"
                  title="Próximo Mês"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Botões de Exportação e Gestão em Lote (Exclusivo para Administração / Coordenação) */}
              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* 1. Exportar Espelhos (PDF) */}
                  <button
                    type="button"
                    onClick={() => handleGenerateAllPontoPDF(true)}
                    disabled={isGeneratingAllPDF}
                    className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600/90 hover:bg-emerald-500 disabled:opacity-50 text-white border border-emerald-400/40 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer shadow-emerald-900/30 active:scale-95"
                    title="Baixar em um único PDF consolidado os espelhos de ponto de todos os colaboradores ativos do mês de competência"
                  >
                    {isGeneratingAllPDF ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-200" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-emerald-200" />
                    )}
                    <span>Espelhos (PDF)</span>
                  </button>

                  {/* 2. Exportar Recibos (Lote PDF) */}
                  <button
                    type="button"
                    onClick={() => handleGenerateAllReceiptsPDF(true)}
                    disabled={isGeneratingAllReceipts}
                    className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-indigo-600/90 hover:bg-indigo-500 disabled:opacity-50 text-white border border-indigo-400/40 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer shadow-indigo-900/30 active:scale-95"
                    title="Baixar em um único PDF consolidado os recibos de pagamento de todos os colaboradores ativos do mês de competência"
                  >
                    {isGeneratingAllReceipts ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-200" />
                    ) : (
                      <FileCheck2 className="w-3.5 h-3.5 text-indigo-200" />
                    )}
                    <span>Recibos (PDF)</span>
                  </button>

                  {/* 3. Exportar Planilha Excel (.xlsx) */}
                  <button
                    type="button"
                    onClick={handleExportExcelPonto}
                    className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-teal-700/80 hover:bg-teal-600 text-white border border-teal-500/40 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer shadow-teal-900/30 active:scale-95"
                    title="Exportar batidas e cálculos do espelho em planilha Excel (.xlsx)"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-teal-200" />
                    <span>Planilha (Excel)</span>
                  </button>

                  {/* 4. Feriados e Recessos (Admin) */}
                  <button
                    type="button"
                    onClick={() => setShowHolidayModal(true)}
                    className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 rounded-xl text-xs font-semibold transition cursor-pointer"
                    title="Cadastrar e Gerenciar Feriados e Recessos Escolares"
                  >
                    <CalendarDays className="w-3.5 h-3.5 text-amber-400" />
                    <span>Feriados & Recessos</span>
                  </button>

                  {/* 5. Travar / Destravar Mês (Admin) */}
                  <button
                    type="button"
                    onClick={handleToggleMonthLock}
                    className={`inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-xl font-bold text-xs transition cursor-pointer border shadow-sm ${
                      isMonthClosed
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400 font-black shadow-amber-900/30 active:scale-95'
                        : 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/40 shadow-rose-900/30 active:scale-95'
                    }`}
                    title={
                      isMonthClosed
                        ? 'Destravar e Reabrir folha para permitir ajustes pontuais pela coordenação (ação auditada)'
                        : 'Travar mês de competência e consolidar fechamento da folha (bloqueia novas batidas)'
                    }
                  >
                    {isMonthClosed ? (
                      <>
                        <Unlock className="w-3.5 h-3.5 text-slate-950" />
                        <span>Destravar Mês</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-rose-200" />
                        <span>Travar Mês</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Zona Direita (Destaque Principal): Botão do Livro Ponto com validação Wi-Fi Institucional */}
          <div className="shrink-0 flex items-center justify-end sm:ml-auto">
            <button
              type="button"
              onClick={handleQuickPunch}
              disabled={isRegisteringPunch || isTodayBeforeStartDate}
              className={`aspect-square w-20 h-20 sm:w-24 sm:h-24 rounded-2xl flex flex-col items-center justify-center p-2 text-center transition-all relative group ${
                isTodayBeforeStartDate
                  ? 'bg-slate-800 border-2 border-slate-700 text-slate-400 cursor-not-allowed opacity-75'
                  : isRegisteringPunch
                  ? 'bg-emerald-950 border-2 border-emerald-500/70 text-emerald-300 cursor-not-allowed shadow-inner'
                  : 'cursor-pointer bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-500 hover:from-emerald-300 hover:to-teal-400 text-slate-950 border-2 border-emerald-200 shadow-xl shadow-emerald-500/40 ring-4 ring-emerald-400/30 active:scale-95 hover:shadow-2xl hover:scale-[1.03]'
              }`}
              title={
                isTodayBeforeStartDate
                  ? `Colaborador(a) inicia em ${effectiveStartDateBR} — ponto não exigido antes do início`
                  : isRegisteringPunch
                  ? 'Registrando batida...'
                  : 'Registrar batida de ponto agora'
              }
            >
              {isTodayBeforeStartDate ? (
                <>
                  <CalendarOff className="w-6 h-6 sm:w-7 sm:h-7 text-slate-400 mb-1" />
                  <span className="text-[10px] font-black uppercase tracking-tight text-slate-300 leading-tight">
                    Pré-Admissão
                  </span>
                  <span className="text-[9px] font-semibold text-slate-400 leading-tight mt-0.5">
                    Início {effectiveStartDateBR}
                  </span>
                </>
              ) : isRegisteringPunch ? (
                <>
                  <Loader2 className="w-7 h-7 sm:w-8 sm:h-8 animate-spin text-emerald-300 mb-1" />
                  <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-emerald-300 leading-tight">
                    Gravando...
                  </span>
                </>
              ) : (
                <>
                  <div className="p-1 rounded-full bg-slate-950/10 mb-0.5 group-hover:scale-110 transition-transform">
                    <Clock className="w-6 h-6 sm:w-7 sm:h-7 text-slate-950 drop-shadow-xs" />
                  </div>
                  <span className="text-[11px] sm:text-xs font-black uppercase tracking-tight text-slate-950 leading-tight">
                    Livro Ponto
                  </span>
                  <span className="text-[9px] font-black uppercase tracking-wider text-emerald-950 bg-white/50 px-1.5 py-0.2 rounded-md mt-0.5">
                    Registrar
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Linha Inferior: Seletor de Colaborador e Badges de Status / PIX */}
        <div className="w-full flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-slate-950/70 border border-slate-800 rounded-xl p-3 mt-4 pt-3">
            {/* Left side: Colaborador selector */}
            <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
              <div className="flex items-center space-x-1.5 shrink-0 text-slate-400 font-medium text-xs">
                <User className="w-4 h-4 text-indigo-400 shrink-0" />
                <span>Colaborador(a):</span>
              </div>

              {isAdmin ? (
                <div className="flex items-center space-x-2 flex-1 min-w-0">
                  <select
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 text-slate-200 text-xs sm:text-sm font-semibold rounded-lg px-3 py-1.5 focus:outline-none focus:border-indigo-500 cursor-pointer truncate"
                  >
                    {availableUsers.map((u) => {
                      const isInactive = isUserInactiveOrDismissed(u);
                      const statusTag = isInactive
                        ? u.status === 'DESLIGADO'
                          ? ` [DESLIGADO${u.dataDesligamento ? ` em ${formatDateBR(u.dataDesligamento)}` : ''}]`
                          : ' [INATIVO]'
                        : '';
                      return (
                        <option key={u.id} value={u.id}>
                          {u.name}{statusTag} — ({u.cargoLabel || (u.role === 'coordenador' ? 'Coordenação' : 'Monitora/Professora')})
                        </option>
                      );
                    })}
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowInactiveUsers((prev) => !prev)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer shrink-0 flex items-center space-x-1 border ${
                      showInactiveUsers
                        ? 'bg-indigo-600/30 text-indigo-300 border-indigo-500/50'
                        : 'bg-slate-900 text-slate-400 hover:text-slate-200 border-slate-800'
                    }`}
                    title={
                      showInactiveUsers
                        ? 'Ocultar colaboradores inativos/desligados'
                        : 'Exibir todos os colaboradores inativos/desligados no seletor'
                    }
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{showInactiveUsers ? 'Inativos ON' : 'Ver Inativos'}</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center space-x-2 text-slate-200 text-sm font-bold truncate">
                  <span className="truncate">{targetUser?.name || currentUser?.name}</span>
                  <span className="text-xs text-slate-400 font-normal shrink-0">
                    ({targetUser?.cargoLabel || 'Estagiária / Monitora'})
                  </span>
                </div>
              )}
            </div>

            {/* Right side: PIX Key & Status Badges (Cleanly separated without any overlap) */}
            <div className="flex items-center flex-wrap gap-2.5 shrink-0 pt-2 xl:pt-0 border-t xl:border-t-0 border-slate-800/80">
              <div className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 font-mono text-xs shadow-2xs">
                <span className="text-[10px] text-slate-500 font-sans font-bold uppercase tracking-wider">PIX:</span>
                <span className="font-semibold text-slate-200">{targetUser?.pixKey || targetUser?.phone || 'Pendente'}</span>
              </div>

              {/* Month Status Badge */}
              {isMonthClosed ? (
                <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap shadow-2xs">
                  <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>FECHADO / PAGO</span>
                </span>
              ) : (
                <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 whitespace-nowrap shadow-2xs">
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>EM ABERTO</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Institutional Collaborator Card & Contract Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center space-x-3.5">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-indigo-600 to-indigo-800 text-white flex items-center justify-center font-black text-lg shadow-md shadow-indigo-900/10">
              {targetUser?.name ? targetUser.name.substring(0, 2).toUpperCase() : 'CP'}
            </div>
            <div>
              <div className="flex items-center flex-wrap gap-2">
                <h2 className="text-lg font-black text-slate-900">{targetUser?.name || 'Colaborador(a)'}</h2>
                <span className="text-xs px-2.5 py-0.5 font-bold rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                  {targetUser?.cargoLabel || 'Estagiária'}
                </span>
                {regimeTrabalho === 'professor_horista' ? (
                  <span className="text-xs px-2.5 py-0.5 font-extrabold rounded-full bg-indigo-100 text-indigo-800 border border-indigo-300 flex items-center gap-1">
                    <GraduationCap className="w-3 h-3 text-indigo-600" />
                    Professor Horista
                  </span>
                ) : (
                  <span className="text-xs px-2.5 py-0.5 font-semibold rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    Mensalista (220h)
                  </span>
                )}
                {(() => {
                  const badge = getUserStatusBadge(targetUser);
                  return (
                    <span
                      className={`text-[11px] px-2.5 py-0.5 font-extrabold rounded-full border ${badge.bg} ${badge.text} ${badge.border}`}
                    >
                      {badge.label}
                    </span>
                  );
                })()}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Empresa Conveniada: <strong className="text-slate-700">{companyName}</strong> • Instituição de Ensino:{' '}
                <strong className="text-indigo-600">Instituto Educacional Crescer</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            <div className="bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
              <span className="text-slate-400 block font-medium">Horário Contratual:</span>
              <strong className="text-slate-800 font-bold">{contractSchedule} ({contractDailyHoursFormatted}/dia)</strong>
            </div>
            {effectiveStartDateBR && (
              <div className="bg-indigo-50/70 px-3 py-1.5 rounded-lg border border-indigo-200">
                <span className="text-indigo-700 block font-medium">Início / Admissão:</span>
                <strong className="text-indigo-950 font-bold">{effectiveStartDateBR}</strong>
              </div>
            )}
            {regimeTrabalho === 'prestador_aula_efetiva' ? (
              <div className="bg-emerald-50/70 px-3 py-1.5 rounded-lg border border-emerald-200">
                <span className="text-emerald-700 block font-medium">Hora-Aula (Efetiva):</span>
                <strong className="text-emerald-950 font-bold">{formatCurrencyBR(valorHoraAula || 0)} / aula dada</strong>
              </div>
            ) : regimeTrabalho === 'professor_horista' ? (
              <div className="bg-indigo-50/70 px-3 py-1.5 rounded-lg border border-indigo-200">
                <span className="text-indigo-700 block font-medium">Hora-Aula:</span>
                <strong className="text-indigo-900 font-bold">{formatCurrencyBR(valorHoraAula || 0)} / aula</strong>
              </div>
            ) : (
              <div className="bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
                <span className="text-slate-400 block font-medium">Bolsa Auxílio Base:</span>
                <strong className="text-slate-800 font-bold">{formatCurrencyBR(baseSalary)} / mês</strong>
              </div>
            )}
            <div className="bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200">
              <span className="text-emerald-700 block font-medium">Ajuda de Custo:</span>
              <strong className="text-emerald-900 font-bold">{formatCurrencyBR(ajudaDeCusto)}</strong>
            </div>
            <div className="bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
              <span className="text-slate-400 block font-medium">Chave PIX:</span>
              <strong className="text-slate-800 font-mono font-semibold">{pixKey}</strong>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowEditUserModal(true)}
                className="flex items-center space-x-1.5 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg border border-indigo-200 transition text-xs shadow-sm cursor-pointer"
                title="Editar jornada de trabalho, horários contratuais, bolsa e chave PIX"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar Dados Contratuais</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowReceiptModal(true)}
              className="flex items-center space-x-1.5 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded-lg border border-indigo-200 transition text-xs shadow-sm cursor-pointer active:scale-95"
              title={`Visualizar e imprimir recibo individual de ${targetUser?.name || 'colaborador(a)'}`}
            >
              <Printer className="w-3.5 h-3.5 text-indigo-600" />
              <span>Imprimir Recibo Individual</span>
            </button>
          </div>
        </div>

        {/* Month Locked Security Notice Banner */}
        {isMonthClosed && (
          <div className="mt-4 p-4 bg-slate-900 border-2 border-emerald-500/50 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs text-slate-200 shadow-md">
            <div className="flex items-start sm:items-center space-x-3">
              <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0 border border-emerald-500/30">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center space-x-2">
                  <span className="font-bold text-emerald-400 text-sm">
                    Mês de competência encerrado e consolidado pela coordenação
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 text-[10px] font-mono font-bold uppercase">
                    Folha Fechada / Travada
                  </span>
                </div>
                <p className="text-slate-400 text-[11px] mt-0.5">
                  Novos registros de ponto e edições na tabela de frequência foram bloqueados por segurança.
                  {closingRecord?.closedBy && (
                    <span className="ml-1 text-slate-300">
                      Fechado por: <strong className="text-white">{closingRecord.closedBy}</strong> em{' '}
                      {closingRecord.closedAt ? new Date(closingRecord.closedAt).toLocaleString('pt-BR') : '—'}.
                    </span>
                  )}
                </p>
              </div>
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2 self-end md:self-auto">
                <button
                  type="button"
                  onClick={handleToggleMonthLock}
                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg transition text-xs shadow-sm flex items-center space-x-1.5 cursor-pointer"
                  title="Destravar e Reabrir mês para efetuar correções pontuais (ação registrada em auditoria)"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Reabrir Mês / Destravar</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Digital Signature Status Banner */}
        {closingRecord?.signedDigitally ? (
          <div className="mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-xs text-emerald-900">
            <div className="flex items-center space-x-2">
              <Stamp className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Assinado Digitalmente por:</strong> {closingRecord.signedBy} em{' '}
                {new Date(closingRecord.signedAt || '').toLocaleString('pt-BR')} • <strong>Hash de Autenticidade:</strong>{' '}
                <code className="font-mono bg-emerald-100 px-1.5 py-0.5 rounded text-emerald-800">
                  {closingRecord.digitalSignatureHash}
                </code>
              </span>
            </div>
            <span className="font-bold text-emerald-700 bg-emerald-200/60 px-2 py-0.5 rounded-full uppercase tracking-wider text-[10px]">
              Válido Juridicamente
            </span>
          </div>
        ) : (
          <div className="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs text-amber-900">
            <div className="flex items-center space-x-2">
              <PenTool className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Recibo do mês ainda não foi assinado digitalmente pelo colaborador.</span>
            </div>
            {(!isAdmin || currentUser?.id === selectedUserId) && (
              <button
                type="button"
                onClick={handleSignReceiptDigitally}
                className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg shadow-sm transition text-xs flex items-center space-x-1 cursor-pointer active:scale-95"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Assinar Recibo Digitalmente</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Espelho de Ponto Table (01 a 31) */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
          <div>
            <h3 className="font-black text-slate-800 text-sm flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-600" />
              <span>ESPELHO DE PONTO</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Tolerância de 5 minutos na entrada/intervalo e 15 minutos na saída. Sábados, Domingos, Feriados e Recessos são garantidos integralmente.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status indicators */}
            <div className="hidden sm:flex items-center space-x-2 text-xs mr-1">
              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span>Feriado/Recesso</span>
              </span>
              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold">
                <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                <span>Falta Injustificada</span>
              </span>
            </div>

            {/* Repair / Restore Overlapped Punches Button */}
            {isAdmin && !isMonthClosed && (
              <button
                type="button"
                onClick={handleRepairOverlappedRecords}
                className={`flex items-center space-x-1.5 px-3 py-1.5 font-bold rounded-xl text-xs transition shadow-sm cursor-pointer active:scale-95 border ${
                  overlappedRecordsInMonth.length > 0
                    ? 'bg-amber-600 hover:bg-amber-500 text-white border-amber-500 animate-pulse'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                }`}
                title="Audita e restaura automaticamente batidas de entrada (11:40) e saída (17:40) sem perda de registros"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {overlappedRecordsInMonth.length > 0
                    ? `Corrigir ${overlappedRecordsInMonth.length} Batida(s) Sobreposta(s)`
                    : 'Restaurar Batidas'}
                </span>
              </button>
            )}

            {/* Print & PDF Action Buttons at the Top of Timesheet */}
            <button
              type="button"
              onClick={() => setShowTimesheetPrintModal(true)}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer border border-slate-700 active:scale-95"
              title="Imprimir Espelho de Frequência Mensal em folha A4"
            >
              <Printer className="w-3.5 h-3.5 text-emerald-400" />
              <span>Imprimir Espelho</span>
            </button>

            <button
              type="button"
              onClick={() => handleGeneratePontoPDF(false)}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer shadow-indigo-900/20 active:scale-95"
              title="Salvar Espelho de Ponto em PDF Oficial e Enviar ao Departamento Pessoal"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Salvar PDF / DP</span>
            </button>
          </div>
        </div>

        {/* Resumo Proporcional de Frequência do Mês (Exclusivamente a partir de startDate) */}
        <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-col gap-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Dias Trabalhados
                </span>
                <span className="text-sm font-black text-slate-900">
                  {financials.workedDaysCount} dia(s)
                </span>
              </div>
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>

            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Dias Úteis Previstos
                </span>
                <span className="text-sm font-black text-slate-900">
                  {financials.expectedWorkDaysCount} dia(s)
                </span>
              </div>
              <CalendarDays className="w-4 h-4 text-indigo-600 shrink-0" />
            </div>

            <div className="p-2.5 bg-indigo-50/60 border border-indigo-200 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 block">
                  Horas Previstas
                </span>
                <span className="text-sm font-black font-mono text-indigo-950">
                  {financials.expectedWorkedFormatted}
                </span>
              </div>
              <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
            </div>

            <div
              className={`p-2.5 border rounded-xl flex items-center justify-between ${
                financials.saldoMinutes < 0
                  ? 'bg-rose-50/70 border-rose-200'
                  : 'bg-emerald-50/70 border-emerald-200'
              }`}
            >
              <div>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider block ${
                    financials.saldoMinutes < 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  Saldo do Mês
                </span>
                <span
                  className={`text-sm font-black font-mono ${
                    financials.saldoMinutes < 0 ? 'text-rose-900' : 'text-emerald-900'
                  }`}
                >
                  {financials.saldoFormatted}
                </span>
              </div>
              <Sparkles
                className={`w-4 h-4 shrink-0 ${
                  financials.saldoMinutes < 0 ? 'text-rose-500' : 'text-emerald-600'
                }`}
              />
            </div>
          </div>

          {effectiveStartDateBR && !financials.isFullMonthBeforeStartDate && (
            <div className="flex items-center gap-1.5 text-[11px] text-indigo-700 font-medium">
              <Info className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
              <span>
                Contabilização proporcional considerando exclusivamente dias a partir de{' '}
                <strong>{effectiveStartDateBR}</strong>.
              </span>
            </div>
          )}

          {financials.isFullMonthBeforeStartDate && effectiveStartDateBR && (
            <div className="p-3 bg-slate-100 border border-slate-300 rounded-xl flex items-center gap-2.5 text-xs text-slate-700 font-semibold">
              <CalendarOff className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                Colaborador iniciou em <strong>{effectiveStartDateBR}</strong> — sem registros exigidos neste mês.
              </span>
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/80 text-slate-600 uppercase tracking-wider text-[11px] font-bold border-b border-slate-200">
                <th className="py-2.5 px-3 w-14 text-center">Dia</th>
                <th className="py-2.5 px-3 w-28">Dia da Semana</th>
                {isUserContinuous ? (
                  <>
                    <th className="py-2.5 px-3 text-center w-24">Entrada 1</th>
                    <th className="py-2.5 px-3 text-center w-24">Saída 1</th>
                  </>
                ) : (
                  <>
                    <th className="py-2.5 px-3 text-center w-20">Entrada 1</th>
                    <th className="py-2.5 px-3 text-center w-20">Saída Almoço</th>
                    <th className="py-2.5 px-3 text-center w-20">Retorno Almoço</th>
                    <th className="py-2.5 px-3 text-center w-20">Saída 2</th>
                  </>
                )}
                <th className="py-2.5 px-3 text-center w-24">Horas Trab.</th>
                <th className="py-2.5 px-3 text-center w-36">Status / Ocorrência</th>
                <th className="py-2.5 px-3 w-36">Observações</th>
                {isAdmin && !isMonthClosed && <th className="py-2.5 px-3 w-14 text-center">Editar</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthDaysGrid.map((item) => {
                const isToday = toISODateString(new Date()) === item.dateStr;
                const rec = item.record;
                const status = rec?.status || item.defaultStatus;
                const isBeforeStart =
                  item.isBeforeStartDate ||
                  status === 'pre_admissao' ||
                  status === 'nao_admitido' ||
                  Boolean(effectiveStartDate && item.dateStr < effectiveStartDate);

                // Row background style
                let rowBg = 'hover:bg-slate-50/70 transition';
                if (isBeforeStart) rowBg = 'bg-slate-50/70 text-slate-400';
                else if (isToday) rowBg = 'bg-indigo-50/50 hover:bg-indigo-50 font-medium';
                else if (item.isSun) rowBg = 'bg-slate-50 text-slate-400';
                else if (item.isSat) rowBg = 'bg-slate-50/70 text-slate-400';
                else if (status === 'feriado' || status === 'recesso') rowBg = 'bg-emerald-50/40 text-emerald-900';
                else if (status === 'falta_injustificada' || status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada') rowBg = 'bg-rose-50/80 text-rose-950 border-l-4 border-l-rose-500';

                return (
                  <tr key={`row-${selectedUserId}-${item.dateStr}`} className={`${rowBg} text-slate-800`}>
                    {/* Day Number */}
                    <td className="py-2 px-3 text-center font-bold font-mono">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded ${
                          isToday && !isBeforeStart ? 'bg-indigo-600 text-white' : 'text-slate-700'
                        }`}
                      >
                        {String(item.dayNumber).padStart(2, '0')}
                      </span>
                    </td>

                    {/* Day of Week */}
                    <td className="py-2 px-3 font-semibold text-slate-600">
                      {item.dayOfWeekName}
                    </td>

                    {/* Time Punches & Worked Hours */}
                    {isBeforeStart ? (
                      <>
                        <td colSpan={isUserContinuous ? 2 : 4} className="py-2 px-3 text-center bg-slate-50/80">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                            — Anterior ao início{effectiveStartDateBR ? ` (${effectiveStartDateBR})` : ''}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center text-slate-400 font-mono font-medium" title="0h00min previstos (Pré-Admissão)">
                          —
                        </td>
                      </>
                    ) : status === 'sabado' || status === 'domingo' ? (
                      <>
                        <td colSpan={isUserContinuous ? 2 : 4} className="py-2 px-3 text-center text-slate-400 font-semibold italic bg-slate-100/40">
                          {status === 'sabado' ? 'SÁBADO — DESCANSO SEMANAL' : 'DOMINGO — REPOUSO REMUNERADO'}
                        </td>
                        <td className="py-2 px-3 text-center text-slate-400 font-mono font-medium">
                          —
                        </td>
                      </>
                    ) : status === 'feriado' || status === 'recesso' ? (
                      <>
                        <td colSpan={isUserContinuous ? 2 : 4} className="py-2 px-3 text-center font-bold text-emerald-700 bg-emerald-100/30">
                          {status === 'feriado' ? 'FERIADO' : 'RECESSO ESCOLAR'} — {item.holidayItem?.name || 'Abonado / Remunerado'}
                        </td>
                        <td className="py-2 px-3 text-center text-emerald-700 font-black font-mono">
                          {contractDailyHoursFormatted}
                        </td>
                      </>
                    ) : status === 'falta_injustificada' || status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada' ? (
                      <>
                        <td colSpan={isUserContinuous ? 2 : 4} className="py-2 px-3 text-center font-bold text-rose-700 bg-rose-100/60">
                          <div className="flex items-center justify-center space-x-1.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black bg-rose-600 text-white shadow-sm">
                              FALTA NÃO ABONADA
                            </span>
                            <span className="text-[11px] font-semibold text-rose-800">
                              (Desconto de 1 Diária)
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-center text-rose-700 font-black font-mono">
                          0h00min
                        </td>
                      </>
                    ) : status === 'falta_justificada' || status === 'atestado' ? (
                      <>
                        <td colSpan={isUserContinuous ? 2 : 4} className="py-2 px-3 text-center font-bold text-indigo-700 bg-indigo-100/30">
                          {status === 'atestado' ? 'ATESTADO MÉDICO' : 'FALTA JUSTIFICADA / ABONADA'}
                        </td>
                        <td className="py-2 px-3 text-center text-indigo-700 font-black font-mono">
                          {contractDailyHoursFormatted}
                        </td>
                      </>
                    ) : (
                      <>
                        {isUserContinuous ? (
                          <>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                              {rec?.entry1 || '—'}
                            </td>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                              {rec?.exit1 || rec?.exit2 || '—'}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                              {rec?.entry1 || '—'}
                            </td>
                            <td className="py-2 px-3 text-center font-mono text-slate-700">
                              {rec?.exit1 || '—'}
                            </td>
                            <td className="py-2 px-3 text-center font-mono text-slate-700">
                              {rec?.entry2 || '—'}
                            </td>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                              {rec?.exit2 || '—'}
                            </td>
                          </>
                        )}
                        <td className="py-2 px-3 text-center font-mono">
                          {(() => {
                            if (!rec?.entry1 && !rec?.entry2 && !rec?.exit1 && !rec?.exit2) {
                              return <span className="text-slate-400 font-normal">{item.isWk ? '—' : '0h00min'}</span>;
                            }
                            const isDiaDescanso = item.isWk || Boolean(item.holidayItem) || rec?.status === 'sabado' || rec?.status === 'domingo' || rec?.status === 'feriado' || rec?.status === 'recesso';
                            const dayCalc = calculateDayWorkedMinutes(rec, contractSchedule, 5, contractDailyMinutes, isDiaDescanso, holidays, targetUser, effectiveStartDate);
                            const shiftComplete = isDayShiftComplete(rec, isUserContinuous);
                            const showNegativeDebt = !isDiaDescanso && dayCalc.missingMinutes > 0 && (
                              shiftComplete || (!isToday && (rec?.entry1 || rec?.entry2 || rec?.exit1 || rec?.exit2))
                            );

                            return (
                              <div className="flex flex-col items-center">
                                <span
                                  className={`font-black ${
                                    dayCalc.overtime100Minutes > 0
                                      ? 'text-purple-700'
                                      : dayCalc.overtimeMinutes > 0
                                      ? 'text-indigo-600'
                                      : showNegativeDebt
                                      ? 'text-rose-600'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {formatMinutesToHoursAndMinutes(dayCalc.workedMinutes)}
                                </span>
                                {dayCalc.overtime100Minutes > 0 && (
                                  <span
                                    className="text-[9px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-1 rounded mt-0.5"
                                    title="Horas Extras a 100% (Trabalho em Descanso / Feriado - CLT Art. 70)"
                                  >
                                    HE 100%: +{formatMinutesToHoursAndMinutes(dayCalc.overtime100Minutes)}
                                  </span>
                                )}
                                {dayCalc.overtime50Minutes > 0 && (
                                  <span className="text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1 rounded mt-0.5" title="Horas Extras a 50%">
                                    +{formatMinutesToHoursAndMinutes(dayCalc.overtime50Minutes)}
                                  </span>
                                )}
                                {showNegativeDebt && (
                                  <span
                                    className="text-[9px] font-bold text-rose-600 bg-rose-50 px-1 rounded mt-0.5"
                                    title={`Atraso/Saldo negativo de -${formatMinutesToHoursAndMinutes(dayCalc.missingMinutes)}`}
                                  >
                                    -{formatMinutesToHoursAndMinutes(dayCalc.missingMinutes)}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                      </>
                    )}

                    {/* Status Badge */}
                    <td className="py-2 px-3 text-center">
                      {(() => {
                        const isDiaDescanso = item.isWk || Boolean(item.holidayItem) || status === 'sabado' || status === 'domingo' || status === 'feriado' || status === 'recesso';
                        const statusResult = getDayPontoStatus({
                          record: rec,
                          defaultStatus: status,
                          isContinuous: isUserContinuous,
                          dateStr: item.dateStr,
                          isWeekend: item.isWk,
                          holidayName: item.holidayItem?.name,
                          isDiaDescanso,
                          startDate: effectiveStartDate,
                          dataAdmissao: effectiveStartDate,
                        });

                        let icon = null;
                        if (statusResult.statusKey === 'trabalho_descanso_he100') {
                          icon = <Sparkles className="w-3 h-3 mr-0.5 text-purple-700" />;
                        } else if (statusResult.statusKey === 'em_andamento') {
                          icon = <Clock className="w-3 h-3 mr-0.5 text-amber-600 animate-pulse" />;
                        } else if (statusResult.statusKey === 'presenca_normal') {
                          icon = <Check className="w-3 h-3 mr-0.5 text-emerald-600" />;
                        } else if (statusResult.statusKey === 'falta_injustificada') {
                          icon = <AlertTriangle className="w-3 h-3 mr-0.5 text-white" />;
                        } else if (statusResult.statusKey === 'turno_incompleto' || statusResult.statusKey === 'pendente_saida') {
                          icon = <Clock className="w-3 h-3 mr-0.5 text-amber-600" />;
                        }

                        return (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold ${statusResult.badgeBg} ${statusResult.badgeText}`}
                            title={statusResult.tooltip}
                          >
                            {icon}
                            {statusResult.label}
                          </span>
                        );
                      })()}
                    </td>

                    {/* Observation note */}
                    <td className="py-2 px-3 text-slate-500 text-[11px] max-w-xs">
                      <div className="flex items-center space-x-1.5 truncate">
                        <span className="truncate">{rec?.note || item.holidayItem?.description || (item.isWk ? '' : '—')}</span>
                        {(rec?.wifiValidated || rec?.geofenceValidated) && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[9px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 py-0.5 rounded shrink-0"
                            title={
                              rec.wifiValidated
                                ? `Batida validada por Wi-Fi Institucional: ${rec.networkName || 'Wi-Fi Colégio Crescer'}${rec.clientIp ? ` (IP: ${rec.clientIp})` : ''}`
                                : `Batida validada por Geolocalização: ${rec.locationName || 'Colégio Crescer'}${typeof rec.distanceMeters === 'number' ? ` (${rec.distanceMeters}m da sede)` : ''}`
                            }
                          >
                            {rec.wifiValidated ? (
                              <>
                                <Wifi className="w-2.5 h-2.5 text-emerald-600" />
                                Wi-Fi Institucional
                              </>
                            ) : (
                              <>
                                <MapPin className="w-2.5 h-2.5 text-emerald-600" />
                                GPS Escola{typeof rec.distanceMeters === 'number' ? ` (${rec.distanceMeters}m)` : ''}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Admin Action */}
                    {isAdmin && !isMonthClosed && (
                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          disabled={isBeforeStart}
                          onClick={() => handleOpenEditModal(item, rec)}
                          className={`p-1 rounded transition ${
                            isBeforeStart
                              ? 'text-slate-300 opacity-40 cursor-not-allowed'
                              : 'text-slate-400 hover:text-indigo-600 hover:bg-slate-100 cursor-pointer'
                          }`}
                          title={
                            isBeforeStart
                              ? `Dia anterior ao início contratual (${effectiveStartDateBR}) — ajuste a Data de Início / Admissão se necessário`
                              : 'Ajustar horários ou status deste dia'
                          }
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Financial Summary & Closing Control Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Breakdown Card */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center space-x-2.5">
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-600">
                <DollarSign className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Apuração Financeira & Fechamento da Folha
                </h3>
                {financials.regimeTrabalho === 'prestador_aula_efetiva' ? (
                  <p className="text-xs text-slate-500">
                    Regime: <strong className="text-emerald-700">Prestador por Aula Efetiva (PJ/Horista Efetivo)</strong> • Hora-Aula: <strong>{formatCurrencyBR(financials.valorHoraAula || 0)}</strong> ({financials.duracaoAulaMinutos}min) • Medição exclusiva de aulas com chamada realizada • Sem DSR / Sem Feriados
                  </p>
                ) : financials.regimeTrabalho === 'professor_horista' ? (
                  <p className="text-xs text-slate-500">
                    Regime: <strong className="text-indigo-700">Professor Horista (CLT)</strong> • Carga da Grade: <strong>{financials.aulasSemanaisGrade ?? 15} aulas/sem</strong> • Carga Mensal CLT: <strong>{financials.aulasMensaisContratadas ?? 67.5} aulas</strong> (4,5 sem) • Salário Base: <strong>{formatCurrencyBR(financials.salarioAulas || 0)}</strong> • Hora-Atividade: <strong>5%</strong> • DSR: <strong>1/6</strong> • Hora-Aula: <strong>{formatCurrencyBR(financials.valorHoraAula || 35)}</strong>
                  </p>
                ) : (
                  <p className="text-xs text-slate-500">
                    Regime: <strong className="text-slate-700">Mensalista (220h)</strong> • Divisor Contratual: <strong>{financials.divisorHours}h</strong> • Carga Diária: <strong>{contractDailyHoursFormatted}</strong> • Valor da Hora: <strong>{formatCurrencyBR(financials.hourlyRate)}/h</strong> • Diária (8,8h): <strong>{formatCurrencyBR(financials.diariaRate)}</strong>
                  </p>
                )}
              </div>
            </div>

            <span className="text-xs font-semibold px-2.5 py-1 rounded bg-slate-100 text-slate-700">
              Competência: {getMonthNameBR(selectedMonth)}/{selectedYear}
            </span>
          </div>

          {/* Grid of calculations */}
          {financials.regimeTrabalho === 'prestador_aula_efetiva' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-2xs">
                <div>
                  <span className="text-emerald-950 font-bold block truncate text-[11px]">Total de Aulas Dadas:</span>
                  <span className="text-[10px] text-emerald-700 block truncate font-medium">Chamadas Realizadas</span>
                </div>
                <div className="mt-1">
                  <span className="text-sm sm:text-base font-black text-emerald-950 truncate block">
                    {financials.totalAulas} aulas
                  </span>
                  <span className="text-[9px] text-emerald-700 block">{financials.duracaoAulaMinutos} min / aula</span>
                </div>
              </div>

              <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-rose-800 font-bold block truncate text-[11px]">Aulas Não Ministradas / Feriados:</span>
                  <span className="text-[10px] text-rose-600 block truncate">Sem crédito de hora</span>
                </div>
                <div className="mt-1">
                  <span className="text-sm sm:text-base font-black text-rose-900 truncate block">
                    {financials.aulasNaoMinistradas || 0} aulas / feriados
                  </span>
                  <span className="text-[9px] text-rose-600 block">R$ 0,00 (Não remunerado)</span>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-slate-600 font-bold block truncate text-[11px]">Valor da Hora-Aula:</span>
                  <span className="text-[10px] text-slate-400 block truncate">Por aula dada</span>
                </div>
                <span className="text-sm sm:text-base font-black text-slate-900 truncate mt-1">
                  {formatCurrencyBR(financials.valorHoraAula || 0)}
                </span>
              </div>

              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-indigo-800 font-bold block truncate text-[11px]">Salário de Aulas Dadas:</span>
                  <span className="text-[10px] text-indigo-600 block truncate font-medium">
                    {financials.totalAulas} aulas × {formatCurrencyBR(financials.valorHoraAula || 0)}
                  </span>
                </div>
                <span className="text-sm sm:text-base font-black text-indigo-900 truncate mt-1">
                  {formatCurrencyBR(financials.salarioAulas)}
                </span>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-2xs">
                <div>
                  <span className="text-emerald-800 font-bold block truncate text-[11px]">(+) Ajuda de Custo:</span>
                  <span className="text-[10px] text-emerald-600 block truncate">Sem descontos</span>
                </div>
                <div className="mt-1">
                  <span className="text-sm sm:text-base font-black text-emerald-700 block truncate">
                    {formatCurrencyBR(financials.ajudaDeCusto)}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-emerald-100/80 border-2 border-emerald-500 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-xs">
                <div>
                  <span className="text-emerald-950 font-black block truncate text-[11px]">Valor Total Liquido a Pagar:</span>
                  <span className="text-[10px] text-emerald-800 block truncate font-semibold">Aulas Dadas + Ajuda</span>
                </div>
                <div className="mt-1">
                  <span className="text-base sm:text-lg font-black text-emerald-950 truncate block">
                    {formatCurrencyBR(financials.netTotal)}
                  </span>
                  <span className="text-[9px] text-emerald-800 font-bold block">Fechamento Líquido</span>
                </div>
              </div>
            </div>
          ) : financials.regimeTrabalho === 'professor_horista' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-2xs">
                  <div>
                    <span className="text-indigo-950 font-bold block truncate text-[11px]">Carga da Grade:</span>
                    <span className="text-[10px] text-indigo-700 block truncate font-medium">CLT (4,5 sem)</span>
                  </div>
                  <div className="mt-1">
                    <span className="text-sm sm:text-base font-black text-indigo-950 truncate block">
                      {financials.aulasSemanaisGrade ?? 15} aulas/sem
                    </span>
                    <span className="text-[9px] text-indigo-600 block">
                      {financials.aulasMensaisContratadas ?? 67.5} aulas no mês
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                  <div>
                    <span className="text-slate-700 font-bold block truncate text-[11px]">Salário Base Aulas:</span>
                    <span className="text-[10px] text-slate-500 block truncate">Regra CLT 4,5 semanas</span>
                  </div>
                  <span className="text-sm sm:text-base font-black text-slate-900 truncate mt-1">
                    {formatCurrencyBR(financials.salarioAulas || 0)}
                  </span>
                </div>

                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                  <div>
                    <span className="text-blue-800 font-bold block truncate text-[11px]">(+) Hora-Atividade (5%):</span>
                    <span className="text-[9px] text-blue-600 block">5% s/ Salário Base</span>
                  </div>
                  <span className="text-sm sm:text-base font-black text-blue-950 truncate mt-1">
                    {formatCurrencyBR(financials.horaAtividade || 0)}
                  </span>
                </div>

                <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                  <div>
                    <span className="text-purple-800 font-bold block truncate text-[11px]">(+) DSR (1/6):</span>
                    <span className="text-[9px] text-purple-600 block">Descanso Remunerado</span>
                  </div>
                  <span className="text-sm sm:text-base font-black text-purple-950 truncate mt-1">
                    {formatCurrencyBR(financials.dsr || 0)}
                  </span>
                </div>

                <div className="p-3 bg-indigo-50/70 border border-indigo-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                  <div>
                    <span className="text-indigo-800 font-bold block truncate text-[11px]">(+) Horas Extras (+50%):</span>
                    <span className="text-[9px] text-indigo-600 block truncate">Fora da grade c/ HA+DSR</span>
                  </div>
                  <div className="mt-1">
                    <span className="text-xs sm:text-sm font-black text-indigo-950 block truncate">
                      +{formatCurrencyBR(financials.extraHoursAmount || 0)}
                    </span>
                    <span className="text-[9px] text-indigo-600 block">
                      {financials.totalAulasExtras || 0} aula(s) extra(s)
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                  <div>
                    <span className="text-rose-800 font-bold block truncate text-[11px]">(-) Faltas Injustificadas:</span>
                    <span className="text-[9px] text-rose-600 block truncate">Desconto Aula + HA + DSR</span>
                  </div>
                  <div className="mt-1">
                    <span className="text-xs sm:text-sm font-black text-rose-900 block truncate">
                      {financials.unjustifiedAbsencesDiscount
                        ? formatCurrencyBR(-financials.unjustifiedAbsencesDiscount)
                        : 'R$ 0,00'}
                    </span>
                    <span className="text-[9px] text-rose-600 block">
                      {financials.unjustifiedAbsencesCount || 0} falta(s)
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-xs">
                  <div>
                    <span className="text-emerald-800 font-bold block truncate text-[11px]">(+) Ajuda de Custo:</span>
                    <span className="text-[9px] text-emerald-600 block">100% líquida</span>
                  </div>
                  <div className="mt-1">
                    <span className="text-sm sm:text-base font-black text-emerald-700 block truncate">
                      {formatCurrencyBR(financials.ajudaDeCusto)}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-indigo-100/90 border-2 border-indigo-500 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-xs">
                  <div>
                    <span className="text-indigo-950 font-black block truncate text-[11px]">Total Líquido a Pagar:</span>
                    <span className="text-[10px] text-indigo-800 block truncate font-bold">Folha CLT Fechada</span>
                  </div>
                  <div className="mt-1">
                    <span className="text-base sm:text-lg font-black text-indigo-950 truncate block">
                      {formatCurrencyBR(financials.netTotal)}
                    </span>
                    <span className="text-[9px] text-indigo-800 font-bold block">Base + HA + DSR + Ajuda</span>
                  </div>
                </div>
              </div>

              {/* Painel do Espelho da Grade e Chamada de Frequência do Professor Horista */}
              {financials.folhaHoristaResult && (
                <div className="mt-4 p-4 bg-slate-50 border border-indigo-200 rounded-2xl space-y-3">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-2 border-b border-indigo-100">
                    <div className="flex items-center space-x-2">
                      <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span className="text-xs font-black text-indigo-950 uppercase tracking-wide">
                        Espelho de Aulas & Frequência CLT — {financials.folhaHoristaResult.professorName}
                      </span>
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => {
                          const folha = financials.folhaHoristaResult;
                          if (!folha) return;
                          const text =
                            `*ESPELHO DA FOLHA DE PAGAMENTO — PROFESSOR HORISTA CLT*\n` +
                            `Docente: ${folha.professorName}\n` +
                            `Cargo: ${folha.cargoLabel}\n` +
                            `Competência: ${folha.competencia}\n` +
                            `Regime: Professor Horista (CLT / Convenção Coletiva de Professores)\n\n` +
                            `1. CARGA DA GRADE HORÁRIA & SALÁRIO BASE CONTRATUAL:\n` +
                            `• Carga Semanal Fixa da Grade: ${folha.aulasSemanaisGrade} aulas/semana\n` +
                            `• Multiplicador Mensal CLT (art. 320 § 1º): 4,5 semanas\n` +
                            `• Carga Mensal Contratada: ${folha.aulasMensaisContratadas} aulas/mês\n` +
                            `• Valor da Hora-Aula: ${formatCurrencyBR(folha.valorHoraAula)}\n` +
                            `• Salário Base Mensal de Aulas: ${formatCurrencyBR(folha.salarioBaseAulas)}\n\n` +
                            `2. REFLEXOS LEGAIS OBRIGATÓRIOS:\n` +
                            `• (+) Hora-Atividade (5%): ${formatCurrencyBR(folha.valorHoraAtividade)}\n` +
                            `• (+) DSR (1/6 sobre Base + HA): ${formatCurrencyBR(folha.valorDsr)}\n` +
                            `• Subtotal Salarial Base Contratado: ${formatCurrencyBR(folha.subtotalSalarioContratado)}\n\n` +
                            `3. FREQUÊNCIA, FERIADOS E EXCEÇÕES DO MÊS:\n` +
                            `• 🟢 Aulas da Grade Ministradas (Chamada Confirmada): ${folha.totalAulasCumpridasGrade} aula(s)\n` +
                            `• 🌴 Feriados / Recessos Escolares (Remuneração Garantida): ${folha.totalFeriadosRecessos} aula(s) (R$ 0,00 descontado)\n` +
                            `• 🔴 Faltas Injustificadas: ${folha.totalFaltasInjustificadas} aula(s) (${folha.totalDescontoFaltas > 0 ? formatCurrencyBR(-folha.totalDescontoFaltas) : 'R$ 0,00'})\n` +
                            `• ⭐ Horas Extras / Substituições (+50% c/ reflexos): ${folha.totalAulasExtras} aula(s) (+${formatCurrencyBR(folha.totalHorasExtrasGeral)})\n\n` +
                            `4. BENEFÍCIOS & FECHAMENTO FINAL:\n` +
                            `• (+) Ajuda de Custo (100% líquida): ${formatCurrencyBR(folha.ajudaDeCusto)}\n` +
                            (folha.manualAddition > 0 ? `• (+) Adicional Manual: ${formatCurrencyBR(folha.manualAddition)}\n` : '') +
                            (folha.manualDiscount > 0 ? `• (-) Desconto Manual: ${formatCurrencyBR(-folha.manualDiscount)}\n` : '') +
                            `----------------------------------------\n` +
                            `*TOTAL LÍQUIDO A PAGAR: ${formatCurrencyBR(folha.totalLiquidoAPagar)}*\n\n` +
                            `Colégio Crescer • Apuração Financeira da Folha`;

                          navigator.clipboard.writeText(text);
                          setCopiedEspelhoFolha(true);
                          setTimeout(() => setCopiedEspelhoFolha(false), 2500);
                        }}
                        className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-xl text-xs font-bold transition shadow-xs ${
                          copiedEspelhoFolha
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white hover:bg-slate-100 text-indigo-700 border border-indigo-300'
                        }`}
                        title="Copiar espelho detalhado da folha CLT com cálculo das 4,5 semanas, reflexos e chamadas"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedEspelhoFolha ? 'Copiado!' : 'Copiar Espelho da Folha'}</span>
                      </button>

                      <button
                        onClick={() => setShowEspelhoGrade(!showEspelhoGrade)}
                        className="inline-flex items-center space-x-1 px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-bold transition"
                      >
                        <span>{showEspelhoGrade ? 'Ocultar Detalhes Aula a Aula' : 'Ver Detalhes Aula a Aula'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Resumo visual dos cruzamentos da chamada */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <div className="text-[10px] text-emerald-800 font-bold uppercase tracking-wider">
                        🟢 Carga da Grade Cumprida
                      </div>
                      <div className="text-sm font-black text-emerald-950 mt-0.5">
                        {financials.folhaHoristaResult.totalAulasCumpridasGrade} aulas confirmadas
                      </div>
                      <div className="text-[9px] text-emerald-700">Chamadas de frequência validadas</div>
                    </div>

                    <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl">
                      <div className="text-[10px] text-blue-800 font-bold uppercase tracking-wider">
                        🌴 Feriados / Recessos
                      </div>
                      <div className="text-sm font-black text-blue-950 mt-0.5">
                        {financials.folhaHoristaResult.totalFeriadosRecessos} aulas garantidas
                      </div>
                      <div className="text-[9px] text-blue-700">100% pagas por lei (sem descontos)</div>
                    </div>

                    <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl">
                      <div className="text-[10px] text-rose-800 font-bold uppercase tracking-wider">
                        🔴 Faltas Injustificadas
                      </div>
                      <div className="text-sm font-black text-rose-950 mt-0.5">
                        {financials.folhaHoristaResult.totalFaltasInjustificadas} faltas
                      </div>
                      <div className="text-[9px] text-rose-700">
                        {financials.folhaHoristaResult.totalDescontoFaltas > 0
                          ? `Desconto: -${formatCurrencyBR(financials.folhaHoristaResult.totalDescontoFaltas)}`
                          : 'R$ 0,00'}
                      </div>
                    </div>

                    <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl">
                      <div className="text-[10px] text-indigo-800 font-bold uppercase tracking-wider">
                        ⭐ Horas Extras (+50%)
                      </div>
                      <div className="text-sm font-black text-indigo-950 mt-0.5">
                        {financials.folhaHoristaResult.totalAulasExtras} aulas excedentes
                      </div>
                      <div className="text-[9px] text-indigo-700">
                        +{formatCurrencyBR(financials.folhaHoristaResult.totalHorasExtrasGeral)} (c/ HA e DSR)
                      </div>
                    </div>
                  </div>

                  {/* Tabela detalhada aula a aula */}
                  {showEspelhoGrade && (
                    <div className="mt-3 overflow-x-auto max-h-80 overflow-y-auto border border-slate-200 rounded-xl bg-white shadow-2xs">
                      <table className="w-full text-left text-[11px]">
                        <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[9px] sticky top-0 border-b border-slate-200">
                          <tr>
                            <th className="py-2 px-3">Data / Dia</th>
                            <th className="py-2 px-3">Turma</th>
                            <th className="py-2 px-3">Modalidade</th>
                            <th className="py-2 px-3">Horário</th>
                            <th className="py-2 px-3 text-center">Status no Espelho</th>
                            <th className="py-2 px-3">Motivo / Apuração Legal</th>
                            <th className="py-2 px-3 text-right">Impacto na Folha</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {financials.folhaHoristaResult.itens.map((it, idx) => (
                            <tr key={`${it.date}_${it.turma}_${it.activity}_${idx}`} className="hover:bg-slate-50 transition">
                              <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                {formatDateBR(it.date)} <span className="text-[10px] text-slate-500 font-normal">({it.dayOfWeekLabel})</span>
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-800">{it.turma}</td>
                              <td className="py-2 px-3 font-semibold text-indigo-900">{it.activity}</td>
                              <td className="py-2 px-3 font-mono text-slate-600">{it.timeSlot || '—'}</td>
                              <td className="py-2 px-3 text-center whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    it.status === 'prevista_cumprida'
                                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                      : it.status === 'feriado_recesso'
                                      ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                      : it.status === 'aula_extra_substituicao'
                                      ? 'bg-indigo-100 text-indigo-900 border border-indigo-300 font-black'
                                      : it.status === 'falta_injustificada'
                                      ? 'bg-rose-100 text-rose-900 border border-rose-300 font-bold'
                                      : it.status === 'falta_justificada'
                                      ? 'bg-amber-100 text-amber-900 border border-amber-200 font-semibold'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {it.statusLabel}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-600 text-[10px] max-w-xs truncate" title={it.motivo}>
                                {it.motivo}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold whitespace-nowrap">
                                {it.status === 'aula_extra_substituicao' ? (
                                  <span className="text-indigo-700">+{formatCurrencyBR(it.valorTotalItem)}</span>
                                ) : it.status === 'falta_injustificada' ? (
                                  <span className="text-rose-600">{formatCurrencyBR(it.valorTotalItem)}</span>
                                ) : (
                                  <span className="text-slate-400 font-normal">Incluso na Base</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 text-xs">
              <div className={`p-3 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between border ${financials.isProportionalStartMonth ? 'bg-indigo-50/70 border-indigo-200' : 'bg-slate-50 border-slate-200'}`}>
                <div>
                  <span className="text-slate-600 font-semibold block truncate text-[11px]">
                    {financials.isProportionalStartMonth ? 'Salário / Bolsa Base:' : `Salário / Bolsa Base (${financials.divisorHours}h):`}
                  </span>
                  <span className="text-slate-400 block truncate text-[10px]">{formatCurrencyBR(financials.hourlyRate)}/hora</span>
                </div>
                <div className="mt-1">
                  <span className="text-sm sm:text-base font-black text-slate-800 block truncate">
                    {formatCurrencyBR(financials.baseSalary)}
                  </span>
                  {financials.isProportionalStartMonth && effectiveStartDateBR && (
                    <span className="text-[10px] font-semibold text-indigo-700 leading-tight block mt-0.5 break-words">
                      Proporcional: {financials.eligibleCalendarDays}/{financials.totalDaysInMonth} dias (Início {effectiveStartDateBR}) • Base Integral {formatCurrencyBR(financials.fullBaseSalary)}
                    </span>
                  )}
                  {financials.isFullMonthBeforeStartDate && effectiveStartDateBR && (
                    <span className="text-[10px] font-semibold text-slate-500 leading-tight block mt-0.5 break-words">
                      Anterior ao início ({effectiveStartDateBR}) • Base Integral {formatCurrencyBR(financials.fullBaseSalary)}
                    </span>
                  )}
                </div>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between shadow-xs">
                <div>
                  <span className="text-emerald-800 font-bold block truncate text-[11px]">(+) Ajuda de Custo:</span>
                </div>
                <div className="mt-1">
                  <span className="text-sm sm:text-base font-black text-emerald-700 block truncate">
                    {formatCurrencyBR(financials.ajudaDeCusto)}
                  </span>
                  <span className="text-[9px] text-emerald-600 block">Sem descontos legais</span>
                </div>
              </div>

              <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-blue-700 font-medium block truncate text-[11px]">Horas Trabalhadas:</span>
                  <span className="text-[9px] text-blue-500 block">Total apurado no mês</span>
                </div>
                <span className="text-sm sm:text-base font-black text-blue-900 truncate mt-1 font-mono">
                  {financials.totalWorkedFormatted}
                </span>
              </div>

              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-emerald-700 font-medium block truncate text-[11px]">Feriados / Recessos:</span>
                  <span className="text-[9px] text-emerald-600 block">100% Pagos e abonados</span>
                </div>
                <span className="text-xs sm:text-sm font-black text-emerald-900 break-words mt-1 leading-snug">
                  {financials.paidHolidaysCount + financials.paidRecessDaysCount} dias
                </span>
              </div>

              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-rose-700 font-medium block truncate text-[11px]">Faltas Injustificadas:</span>
                  <span className="text-[9px] text-rose-500 block">Base 8,8h por dia ({formatCurrencyBR(financials.diariaRate)})</span>
                </div>
                <span className="text-xs sm:text-sm font-black text-rose-900 break-words mt-1 leading-snug">
                  {financials.unjustifiedAbsencesCount} dias ({formatCurrencyBR(-financials.unjustifiedAbsencesDiscount)})
                </span>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-amber-800 font-medium block truncate text-[11px]">Atrasos / Faltantes:</span>
                  <span className="text-[9px] text-amber-600 block">Horas a compensar/descontar</span>
                </div>
                <span className="text-xs sm:text-sm font-black text-amber-950 break-words mt-1 leading-snug font-mono">
                  {financials.missingHoursFormatted} ({financials.missingHoursDiscount > 0 ? formatCurrencyBR(-financials.missingHoursDiscount) : 'R$ 0,00'})
                </span>
              </div>

              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl overflow-hidden min-w-0 flex flex-col justify-between">
                <div>
                  <span className="text-indigo-700 font-medium block truncate text-[11px]">Horas Extras:</span>
                  <span className="text-[9px] text-indigo-500 block truncate">
                    {financials.totalExtraMinutes100 > 0
                      ? `50%: ${financials.extraHours50Formatted} | 100%: ${financials.extraHours100Formatted}`
                      : '(Hora × 1,5) × Excedentes'}
                  </span>
                </div>
                <span className="text-xs sm:text-sm font-black text-indigo-900 break-words mt-1 leading-snug overflow-hidden text-ellipsis font-mono">
                  {financials.extraHoursFormatted} ({formatCurrencyBR(financials.extraHoursAmount)})
                </span>
              </div>
            </div>
          )}

          {/* Admin Adjustments Inputs */}
          {isAdmin ? (
            <div className="p-4 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                  Ajustes Manuais da Coordenação / GADAL
                </span>
                {!isMonthClosed && (
                  <button
                    onClick={handleSaveAdjustments}
                    className="flex items-center space-x-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-sm"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Salvar Ajustes</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-2.5 bg-emerald-50/90 border border-emerald-300 rounded-lg">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-bold text-emerald-950 block">
                      (+) Ajuda de Custo do Mês (R$)
                    </label>
                    <span className="text-[9px] text-emerald-800 font-semibold bg-emerald-200/70 px-1.5 py-0.5 rounded">
                      100% Líquida
                    </span>
                  </div>
                  <EditableTextInput
                    idKey={`input-${selectedUserId}-ajudaDeCusto`}
                    disabled={isMonthClosed}
                    value={monthAjudaDeCusto}
                    onCommit={(val) => setMonthAjudaDeCusto(val)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-emerald-400 rounded-lg focus:outline-none focus:border-emerald-600 font-mono font-bold text-emerald-950 shadow-xs"
                    placeholder="0.00"
                  />
                  <span className="text-[10px] text-emerald-700 mt-1 block">
                    Base contratual: {formatCurrencyBR(targetUser?.ajudaDeCusto !== undefined && targetUser?.ajudaDeCusto !== null ? Number(targetUser.ajudaDeCusto) : 0)}
                  </span>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    (+) Adicional / Gratificação (R$)
                  </label>
                  <div className="flex gap-2">
                    <EditableNumberInput
                      idKey={`input-${selectedUserId}-manualAddition`}
                      disabled={isMonthClosed}
                      value={manualAddition}
                      onCommit={(val) => setManualAddition(val)}
                      className="w-28 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-500 font-semibold"
                      placeholder="0.00"
                    />
                    <EditableTextInput
                      idKey={`input-${selectedUserId}-manualAdditionNote`}
                      disabled={isMonthClosed}
                      value={manualAdditionNote}
                      onCommit={(val) => setManualAdditionNote(val)}
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-500"
                      placeholder="Motivo (ex: Gratificação, plantão de sábado)"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    (-) Desconto Manual (R$)
                  </label>
                  <div className="flex gap-2">
                    <EditableNumberInput
                      idKey={`input-${selectedUserId}-manualDiscount`}
                      disabled={isMonthClosed}
                      value={manualDiscount}
                      onCommit={(val) => setManualDiscount(val)}
                      className="w-28 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-500 font-semibold"
                      placeholder="0.00"
                    />
                    <EditableTextInput
                      idKey={`input-${selectedUserId}-manualDiscountNote`}
                      disabled={isMonthClosed}
                      value={manualDiscountNote}
                      onCommit={(val) => setManualDiscountNote(val)}
                      className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-500"
                      placeholder="Motivo (ex: Adiantamento solicitado)"
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            (manualAddition > 0 || manualDiscount > 0) && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
                {manualAddition > 0 && (
                  <div className="text-emerald-700 font-semibold">
                    (+) Adicional de {formatCurrencyBR(manualAddition)}: {manualAdditionNote || 'Ajuste de coordenação'}
                  </div>
                )}
                {manualDiscount > 0 && (
                  <div className="text-rose-700 font-semibold">
                    (-) Desconto de {formatCurrencyBR(manualDiscount)}: {manualDiscountNote || 'Ajuste de coordenação'}
                  </div>
                )}
              </div>
            )
          )}
        </div>

        {/* Big Net Total & Liquid Highlight */}
        <div className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs uppercase font-bold text-indigo-300 tracking-wider">
                Valor Líquido a Pagar
              </span>
              <span className="p-1.5 rounded-lg bg-indigo-500/20 text-indigo-300">
                <CreditCard className="w-5 h-5" />
              </span>
            </div>

            <div className="mt-4">
              <div className="text-3xl font-black text-emerald-400 tracking-tight">
                {formatCurrencyBR(financials.netTotal)}
              </div>
              <p className="text-xs text-slate-300 mt-1 italic capitalize">
                ({numberToWordsBRL(financials.netTotal)})
              </p>
              <div className="mt-2.5 px-2.5 py-1.5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-[11px] text-emerald-300 flex items-center justify-between">
                <span>Ajuda de Custo (100% Líquida):</span>
                <strong className="font-mono">{formatCurrencyBR(financials.ajudaDeCusto)}</strong>
              </div>
            </div>

            <div className="mt-5 space-y-1.5 text-xs text-slate-300 border-t border-slate-800 pt-4">
              <div className="flex justify-between">
                <span className="text-slate-400">Favorecida:</span>
                <span className="font-bold text-white">{targetUser?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Chave PIX:</span>
                <span className="font-mono text-emerald-300">{pixKey}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Status da Folha:</span>
                <span className={`font-bold ${isMonthClosed ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {isMonthClosed ? 'FECHADO / PAGO' : 'ABERTO / EM APONTAMENTO'}
                </span>
              </div>
              {closingRecord?.closedBy && (
                <div className="flex justify-between text-[11px] pt-1 text-slate-400 border-t border-slate-800/60">
                  <span>Fechado por:</span>
                  <span className="text-slate-200 font-medium">
                    {closingRecord.closedBy} ({closingRecord.closedAt ? new Date(closingRecord.closedAt).toLocaleDateString('pt-BR') : ''})
                  </span>
                </div>
              )}
              {closingRecord?.unlockedBy && !isMonthClosed && (
                <div className="flex justify-between text-[11px] pt-1 text-amber-300 border-t border-slate-800/60">
                  <span>Última Reabertura:</span>
                  <span className="font-medium">
                    {closingRecord.unlockedBy} ({closingRecord.unlockedAt ? new Date(closingRecord.unlockedAt).toLocaleDateString('pt-BR') : ''})
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800/80 flex flex-col gap-2">
            {isAdmin && (
              <button
                type="button"
                onClick={handleToggleMonthLock}
                className={`w-full py-2.5 rounded-xl text-xs font-bold flex items-center justify-center space-x-2 transition shadow-md cursor-pointer active:scale-95 ${
                  isMonthClosed
                    ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-900/30'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/30'
                }`}
                title={
                  isMonthClosed
                    ? 'Reabrir e destravar folha mensal para ajustes'
                    : 'Consolidar valores financeiros e travar folha mensal de ponto contra alterações'
                }
              >
                {isMonthClosed ? (
                  <>
                    <Unlock className="w-4 h-4" />
                    <span>Reabrir / Destravar Folha do Mês</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>Fechar Mês / Travar Folha</span>
                  </>
                )}
              </button>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowTimesheetPrintModal(true)}
                className="py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 transition shadow-sm cursor-pointer active:scale-95"
                title="Imprimir Espelho de Frequência e Resumo Financeiro"
              >
                <Printer className="w-3.5 h-3.5 text-emerald-400" />
                <span>Imprimir Espelho</span>
              </button>
              <button
                type="button"
                onClick={() => handleGeneratePontoPDF(false)}
                className="py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 transition shadow-sm cursor-pointer shadow-emerald-900/30 active:scale-95"
                title="Salvar em PDF Oficial e Enviar para o Departamento Pessoal (DP)"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Salvar PDF / Enviar DP</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: RECIBO DE PAGAMENTO (PADRÃO A4 PARA IMPRESSÃO) */}
      {/* ========================================================================= */}
      {showReceiptModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-6 border border-slate-300 max-h-[92vh] flex flex-col">
            {/* Modal Control Header (Sticky and Hidden in print) */}
            <div className="sticky top-0 z-30 bg-slate-900 text-white p-4 flex items-center justify-between border-b border-slate-800 shadow-md print:hidden">
              <div className="flex items-center space-x-2">
                <FileCheck2 className="w-5 h-5 text-indigo-400" />
                <h3 className="font-bold text-sm">Recibo de Bolsa Auxílio & Termo de Quitação</h3>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  id="btn-receipt-modal-download-pdf"
                  onClick={() => handleGenerateReceiptPDF(true)}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer active:scale-95"
                  title="Baixar arquivo PDF oficial do Recibo e Quitação"
                >
                  <Download className="w-4 h-4" />
                  <span>Baixar PDF</span>
                </button>
                <button
                  type="button"
                  id="btn-receipt-modal-print"
                  onClick={() => {
                    safeWindowPrint('recibo-bolsa-printable');
                  }}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer active:scale-95"
                  title="Direcionar para a impressora do computador"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir (A4)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowReceiptModal(false);
                    unlockBodyScroll();
                  }}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs shadow-sm transition cursor-pointer active:scale-95"
                  title="Fechar recibo e voltar ao painel"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Fechar e Voltar</span>
                </button>
              </div>
            </div>

            {/* Printable Document Area */}
            <div id="recibo-bolsa-printable" className="p-8 sm:p-10 space-y-6 text-slate-800 text-xs font-sans overflow-y-auto">
              {/* Institutional Header */}
              <div className="border-b-2 border-slate-900 pb-4 text-center space-y-1">
                <h2 className="text-base font-black tracking-wide uppercase text-slate-900">
                  INSTITUTO EDUCACIONAL CRESCER • COLÉGIO CRESCER
                </h2>
                <p className="text-xs font-semibold text-slate-600">
                  EMPRESA CONVENIADA: <strong className="text-slate-900 uppercase">{companyName}</strong>
                </p>
                <div className="inline-block mt-1 px-4 py-1 bg-slate-100 rounded-full font-black text-xs uppercase tracking-widest text-slate-900">
                  RECIBO DE PAGAMENTO DE BOLSA AUXÍLIO
                </div>
              </div>

              {/* Identification Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Beneficiária / Colaborador(a):</span>
                  <strong className="text-xs text-slate-900">{targetUser?.name}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Cargo / Função:</span>
                  <strong className="text-xs text-slate-900">{targetUser?.cargoLabel || 'Estagiária'}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Mês de Competência:</span>
                  <strong className="text-xs text-slate-900">{getMonthNameBR(selectedMonth)} / {selectedYear}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Regime de Trabalho:</span>
                  <strong className="text-xs text-indigo-700">
                    {financials.regimeTrabalho === 'professor_horista' ? 'Professor Horista (Por Aulas)' : 'Mensalista (Jornada Padrão 220h)'}
                  </strong>
                </div>
                {financials.regimeTrabalho === 'professor_horista' ? (
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Hora-Aula / Aulas do Mês:</span>
                    <strong className="text-xs text-slate-900">
                      {formatCurrencyBR(financials.valorHoraAula || 0)}/aula • {financials.totalAulas} aulas ({financials.duracaoAulaMinutos}min)
                    </strong>
                  </div>
                ) : (
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Divisor / Valor da Hora:</span>
                    <strong className="text-xs text-slate-900">{financials.divisorHours}h • {formatCurrencyBR(financials.hourlyRate)}/h</strong>
                  </div>
                )}
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Ajuda de Custo:</span>
                  <strong className="text-xs text-emerald-700">{formatCurrencyBR(financials.ajudaDeCusto)} (100% líquida)</strong>
                </div>
                {effectiveStartDateBR && (
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">Início / Admissão:</span>
                    <strong className="text-xs text-slate-900">{effectiveStartDateBR}</strong>
                  </div>
                )}
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Dias Trabalhados / Previstos:</span>
                  <strong className="text-xs text-slate-900">
                    {financials.workedDaysCount} / {financials.expectedWorkDaysCount} dia(s)
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 uppercase font-semibold block">Horas Previstas / Saldo do Mês:</span>
                  <strong className={`text-xs font-mono ${financials.saldoMinutes < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {financials.expectedWorkedFormatted} (Saldo: {financials.saldoFormatted})
                  </strong>
                </div>
              </div>

              {financials.isFullMonthBeforeStartDate && effectiveStartDateBR && (
                <div className="p-3 bg-slate-100 border border-slate-300 rounded-xl text-xs text-slate-700 font-semibold">
                  Colaborador iniciou em <strong>{effectiveStartDateBR}</strong> — sem registros exigidos neste mês.
                </div>
              )}

              {/* Discriminative Table */}
              <div className="border border-slate-300 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white font-bold uppercase text-[10px]">
                      <th className="p-2.5">Descrição dos Lançamentos</th>
                      <th className="p-2.5 text-center w-24">Referência</th>
                      <th className="p-2.5 text-right w-28">Proventos (R$)</th>
                      <th className="p-2.5 text-right w-28">Descontos (R$)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {financials.regimeTrabalho === 'professor_horista' ? (
                      <>
                        <tr>
                          <td className="p-2.5 font-semibold">
                            Salário Base de Aulas ({financials.totalAulas} aulas ministradas no mês)
                          </td>
                          <td className="p-2.5 text-center">{financials.totalAulas} aulas</td>
                          <td className="p-2.5 text-right font-bold text-slate-900">{formatCurrencyBR(financials.salarioAulas)}</td>
                          <td className="p-2.5 text-right text-slate-400">—</td>
                        </tr>
                        <tr className="bg-blue-50/40 text-blue-950">
                          <td className="p-2.5">
                            <span className="font-semibold block">Adicional de Hora-Atividade (5%)</span>
                            <span className="text-[10px] text-blue-700 block">5% calculado sobre o Salário Base de Aulas</span>
                          </td>
                          <td className="p-2.5 text-center font-semibold text-blue-800">5%</td>
                          <td className="p-2.5 text-right font-bold text-blue-800">{formatCurrencyBR(financials.horaAtividade || 0)}</td>
                          <td className="p-2.5 text-right text-slate-400">—</td>
                        </tr>
                        <tr className="bg-purple-50/40 text-purple-950">
                          <td className="p-2.5">
                            <span className="font-semibold block">D.S.R. - Descanso Semanal Remunerado (1/6)</span>
                            <span className="text-[10px] text-purple-700 block">1/6 s/ (Salário de Aulas + Hora-Atividade) - Lei 605/49 e Súmula 351 TST</span>
                          </td>
                          <td className="p-2.5 text-center font-semibold text-purple-800">1/6</td>
                          <td className="p-2.5 text-right font-bold text-purple-800">{formatCurrencyBR(financials.dsr || 0)}</td>
                          <td className="p-2.5 text-right text-slate-400">—</td>
                        </tr>
                      </>
                    ) : (
                      <tr>
                        <td className="p-2.5">
                          <span className="font-semibold block">
                            {financials.isProportionalStartMonth
                              ? `Salário / Bolsa Auxílio Proporcional (${financials.divisorHours}h)`
                              : `Salário / Bolsa Auxílio Integral (${financials.divisorHours}h)`}
                          </span>
                          {financials.isProportionalStartMonth && effectiveStartDateBR && (
                            <span className="text-[10px] text-indigo-700 font-semibold block mt-0.5">
                              Proporcional: {financials.eligibleCalendarDays}/{financials.totalDaysInMonth} dias (Início {effectiveStartDateBR}) • Base Integral {formatCurrencyBR(financials.fullBaseSalary)}
                            </span>
                          )}
                          {financials.isFullMonthBeforeStartDate && effectiveStartDateBR && (
                            <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                              Anterior ao início ({effectiveStartDateBR}) • Base Integral {formatCurrencyBR(financials.fullBaseSalary)}
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          {financials.isProportionalStartMonth
                            ? `${financials.eligibleCalendarDays}/${financials.totalDaysInMonth} dias`
                            : financials.isFullMonthBeforeStartDate
                            ? `0/${financials.totalDaysInMonth} dias`
                            : `${financials.divisorHours}h`}
                        </td>
                        <td className="p-2.5 text-right font-bold text-slate-900">{formatCurrencyBR(financials.baseSalary)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.ajudaDeCusto > 0 && (
                      <tr className="text-emerald-950 bg-emerald-50/70">
                        <td className="p-2.5">
                          <span className="font-bold text-emerald-900 block">Ajuda de Custo</span>
                          <span className="text-[10px] text-emerald-700 block">Verba indenizatória / não salarial (sem incidência de descontos legais)</span>
                        </td>
                        <td className="p-2.5 text-center font-semibold text-emerald-800">Mensal</td>
                        <td className="p-2.5 text-right font-bold text-emerald-800">{formatCurrencyBR(financials.ajudaDeCusto)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.regimeTrabalho === 'mensalista' && financials.paidHolidaysCount + financials.paidRecessDaysCount > 0 && (
                      <tr className="text-emerald-800 bg-emerald-50/40">
                        <td className="p-2.5 font-medium">Feriados e Recessos Escolares Garantidos e Abonados</td>
                        <td className="p-2.5 text-center">{financials.paidHolidaysCount + financials.paidRecessDaysCount} dias</td>
                        <td className="p-2.5 text-right text-slate-400">(Incluso na Bolsa)</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.unjustifiedAbsencesCount > 0 && (
                      <tr className="text-rose-900 bg-rose-50/40">
                        <td className="p-2.5 font-medium">
                          Desconto de Faltas Injustificadas ({financials.regimeTrabalho === 'professor_horista' ? 'Aulas não ministradas' : `${formatCurrencyBR(financials.diariaRate)}/dia`})
                        </td>
                        <td className="p-2.5 text-center">{financials.unjustifiedAbsencesCount} dias</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                        <td className="p-2.5 text-right font-bold text-rose-700">{formatCurrencyBR(financials.unjustifiedAbsencesDiscount)}</td>
                      </tr>
                    )}
                    {financials.missingHoursDiscount > 0 && (
                      <tr className="text-amber-900 bg-amber-50/40">
                        <td className="p-2.5 font-medium">Desconto de Atrasos / Horas Faltantes</td>
                        <td className="p-2.5 text-center">{financials.missingHoursFormatted}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                        <td className="p-2.5 text-right font-bold text-amber-700">{formatCurrencyBR(financials.missingHoursDiscount)}</td>
                      </tr>
                    )}
                    {financials.totalExtraMinutes50 > 0 && (
                      <tr className="text-indigo-900 bg-indigo-50/40">
                        <td className="p-2.5 font-medium">Horas Extras Apuradas (+50% - Dias Úteis)</td>
                        <td className="p-2.5 text-center">{formatMinutesToTime(financials.totalExtraMinutes50)}</td>
                        <td className="p-2.5 text-right font-bold text-indigo-700">{formatCurrencyBR(financials.extraHours50Amount)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.totalExtraMinutes100 > 0 && (
                      <tr className="text-purple-900 bg-purple-50/40">
                        <td className="p-2.5 font-medium">Horas Extras em Descanso / Feriado (+100% - CLT Art. 70)</td>
                        <td className="p-2.5 text-center">{formatMinutesToTime(financials.totalExtraMinutes100)}</td>
                        <td className="p-2.5 text-right font-bold text-purple-700">{formatCurrencyBR(financials.extraHours100Amount)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.extraHoursAmount > 0 && financials.totalExtraMinutes50 === 0 && financials.totalExtraMinutes100 === 0 && (
                      <tr className="text-indigo-900 bg-indigo-50/40">
                        <td className="p-2.5 font-medium">Horas Extras Apuradas</td>
                        <td className="p-2.5 text-center">{formatMinutesToTime(financials.totalExtraMinutes)}</td>
                        <td className="p-2.5 text-right font-bold text-indigo-700">{formatCurrencyBR(financials.extraHoursAmount)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.manualAddition > 0 && (
                      <tr className="text-emerald-900 bg-emerald-50/40">
                        <td className="p-2.5 font-medium">Adicional Especial: {manualAdditionNote || 'Gratificação'}</td>
                        <td className="p-2.5 text-center">—</td>
                        <td className="p-2.5 text-right font-bold text-emerald-700">{formatCurrencyBR(financials.manualAddition)}</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                      </tr>
                    )}
                    {financials.manualDiscount > 0 && (
                      <tr className="text-rose-900 bg-rose-50/40">
                        <td className="p-2.5 font-medium">Desconto Especial: {manualDiscountNote || 'Ajuste'}</td>
                        <td className="p-2.5 text-center">—</td>
                        <td className="p-2.5 text-right text-slate-400">—</td>
                        <td className="p-2.5 text-right font-bold text-rose-700">{formatCurrencyBR(financials.manualDiscount)}</td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold border-t-2 border-slate-800 text-slate-900">
                      <td colSpan={2} className="p-3 text-right uppercase">Valor Líquido Total a Pagar:</td>
                      <td colSpan={2} className="p-3 text-right text-base font-black text-emerald-800">
                        {formatCurrencyBR(financials.netTotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Written Text & Legal Release Declaration */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-[11px] leading-relaxed text-slate-700">
                <p>
                  <strong>VALOR POR EXTENSO:</strong>{' '}
                  <span className="font-bold text-slate-900 capitalize">{numberToWordsBRL(financials.netTotal)}</span>.
                </p>
                <p className="text-justify">
                  Declaro para os devidos fins de direito que recebi de <strong>Instituto Educacional Crescer / {companyName}</strong> a importância líquida supra descrita, referente ao pagamento de Bolsa Auxílio do mês de competência{' '}
                  <strong>{getMonthNameBR(selectedMonth)} de {selectedYear}</strong>, conferindo plena, rasa, geral e irrevogável quitação de todas as obrigações para nada mais exigir a qualquer título.
                </p>
              </div>

              {/* Signature Stamp or Physical Signature Line */}
              {closingRecord?.signedDigitally ? (
                <div className="p-4 border-2 border-emerald-500/60 bg-emerald-50/40 rounded-xl flex items-center justify-between text-xs text-emerald-950">
                  <div className="space-y-1">
                    <div className="flex items-center space-x-1.5 text-emerald-800 font-black uppercase tracking-wider text-[11px]">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>ASSINATURA DIGITAL REGISTRADA & AUTENTICADA</span>
                    </div>
                    <p className="text-[11px] text-slate-700">
                      Assinado por: <strong>{closingRecord.signedBy}</strong> ({targetUser?.email})
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Data/Hora: {new Date(closingRecord.signedAt || '').toLocaleString('pt-BR')} • IP / Hash:{' '}
                      <code className="font-mono font-bold text-emerald-900">{closingRecord.digitalSignatureHash}</code>
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="px-3 py-1 bg-emerald-600 text-white font-black rounded-lg text-[10px] uppercase tracking-wider shadow-sm">
                      Quitação 100% Válida
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-8 pt-6">
                  <div className="text-center">
                    <div className="border-b border-slate-900 pb-1 w-full"></div>
                    <span className="text-[10px] text-slate-500 font-semibold block mt-1 uppercase">
                      INSTITUTO EDUCACIONAL CRESCER / {companyName}
                    </span>
                  </div>
                  <div className="text-center">
                    <div className="border-b border-slate-900 pb-1 w-full"></div>
                    <span className="text-[10px] text-slate-500 font-semibold block mt-1">
                      {targetUser?.name?.toUpperCase()} (BENEFICIÁRIA)
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: ESPELHO DE PONTO IMPRESSÃO (TIMESHEET COMPLETO) */}
      {/* ========================================================================= */}
      {showTimesheetPrintModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white text-slate-900 rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden my-6 border border-slate-300 max-h-[92vh] flex flex-col">
            {/* Modal Control Header (Sticky and Hidden in print) */}
            <div className="sticky top-0 z-30 bg-slate-900 text-white p-4 flex items-center justify-between border-b border-slate-800 shadow-md print:hidden">
              <div className="flex items-center space-x-2">
                <Printer className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm">ESPELHO DE PONTO</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  id="btn-timesheet-modal-download-pdf"
                  onClick={() => handleGeneratePontoPDF(true)}
                  className="flex items-center space-x-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer active:scale-95"
                  title="Baixar em PDF Oficial (1 página)"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar PDF</span>
                </button>
                <button
                  type="button"
                  id="btn-timesheet-modal-print"
                  onClick={() => {
                    safeWindowPrint('timesheet-modal-printable');
                  }}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition shadow-sm cursor-pointer active:scale-95"
                  title="Direcionar para a caixa de impressão do computador"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimir Espelho</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowTimesheetPrintModal(false);
                    unlockBodyScroll();
                  }}
                  className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs shadow-sm transition cursor-pointer active:scale-95"
                  title="Fechar espelho e voltar ao painel"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Fechar e Voltar</span>
                </button>
              </div>
            </div>

            <div id="timesheet-modal-printable" className="p-8 space-y-4 text-slate-800 text-xs overflow-y-auto">
              {/* Timesheet Printable Header */}
              <div className="border-b-2 border-slate-900 pb-3 text-center space-y-0.5">
                <h2 className="text-sm font-black uppercase tracking-wider text-slate-900">
                  INSTITUTO EDUCACIONAL CRESCER • COLÉGIO CRESCER
                </h2>
                <h3 className="text-xs font-black uppercase text-slate-800 tracking-wider">
                  ESPELHO DE PONTO
                </h3>
              </div>

              {/* Worker metadata */}
              <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px]">
                <div>
                  <span className="text-slate-500">Colaborador(a):</span> <strong>{targetUser?.name}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Função:</span> <strong>{targetUser?.cargoLabel || 'Estagiária'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Horário:</span> <strong>{contractSchedule} ({contractDailyHoursFormatted}/dia)</strong>
                </div>
                <div>
                  <span className="text-slate-500">Empresa:</span> <strong>{companyName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">PIX:</span> <strong className="font-mono">{pixKey}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Total Faltas:</span>{' '}
                  <strong className={financials.unjustifiedAbsencesCount > 0 ? 'text-rose-600' : 'text-slate-900'}>
                    {financials.unjustifiedAbsencesCount}
                  </strong>
                </div>
                {effectiveStartDateBR && (
                  <div>
                    <span className="text-slate-500">Início / Admissão:</span> <strong>{effectiveStartDateBR}</strong>
                  </div>
                )}
                <div>
                  <span className="text-slate-500">Dias Trab. / Previstos:</span>{' '}
                  <strong>{financials.workedDaysCount} / {financials.expectedWorkDaysCount} dia(s)</strong>
                </div>
                <div>
                  <span className="text-slate-500">Horas Previstas / Saldo:</span>{' '}
                  <strong className="font-mono">{financials.expectedWorkedFormatted} ({financials.saldoFormatted})</strong>
                </div>
              </div>

              {financials.isFullMonthBeforeStartDate && effectiveStartDateBR && (
                <div className="p-2.5 bg-slate-100 border border-slate-300 rounded-lg text-[11px] text-slate-700 font-semibold">
                  Colaborador iniciou em <strong>{effectiveStartDateBR}</strong> — sem registros exigidos neste mês.
                </div>
              )}

              {/* Full Timesheet Table */}
              <div className="border border-slate-300 rounded-lg overflow-hidden">
                <table className="w-full text-left text-[10px] border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white font-bold uppercase text-center">
                      <th className="p-1.5 w-10">Dia</th>
                      <th className="p-1.5 w-24">Semana</th>
                      {isUserContinuous ? (
                        <>
                          <th className="p-1.5 w-20">Entrada 1</th>
                          <th className="p-1.5 w-20">Saída 1</th>
                        </>
                      ) : (
                        <>
                          <th className="p-1.5 w-16">Entrada 1</th>
                          <th className="p-1.5 w-16">Saída Almoço</th>
                          <th className="p-1.5 w-16">Retorno Almoço</th>
                          <th className="p-1.5 w-16">Saída 2</th>
                        </>
                      )}
                      <th className="p-1.5 w-32">Status</th>
                      <th className="p-1.5">Assinatura / Rubrica</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {monthDaysGrid.map((item) => {
                      const rec = item.record;
                      const status = rec?.status || item.defaultStatus;
                      const hasPunches = Boolean(rec?.entry1 || rec?.entry2 || rec?.exit1 || rec?.exit2);
                      const isDiaDescanso = item.isWk || Boolean(item.holidayItem) || status === 'sabado' || status === 'domingo' || status === 'feriado' || status === 'recesso';
                      const isBeforeAdmission = item.isBeforeStartDate || Boolean(effectiveStartDate && item.dateStr < effectiveStartDate) || status === 'pre_admissao' || status === 'nao_admitido';
                      return (
                        <tr key={`print-row-${selectedUserId}-${item.dateStr}`} className={item.isWk || isBeforeAdmission ? 'bg-slate-50 text-slate-400' : ''}>
                          <td className="p-1 text-center font-bold font-mono">{item.dayNumber}</td>
                          <td className="p-1 text-center">{item.dayOfWeekShort}</td>
                          {isBeforeAdmission ? (
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center font-medium text-slate-500 bg-slate-100/70">
                              — Anterior ao início{effectiveStartDateBR ? ` (${effectiveStartDateBR})` : ''}
                            </td>
                          ) : !hasPunches && item.isWk ? (
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center italic font-semibold">
                              {item.isSat ? 'SÁBADO' : 'DOMINGO'}
                            </td>
                          ) : !hasPunches && (status === 'feriado' || status === 'recesso') ? (
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center font-bold text-emerald-800 bg-emerald-50">
                              {status === 'feriado' ? 'FERIADO PAGO' : 'RECESSO PAGO'} ({item.holidayItem?.name || ''})
                            </td>
                          ) : !hasPunches && (status === 'falta_injustificada' || status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada') ? (
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center font-bold text-rose-800 bg-rose-50">
                              FALTA NÃO ABONADA (-1D)
                            </td>
                          ) : isUserContinuous ? (
                            <>
                              <td className="p-1 text-center font-mono">{rec?.entry1 || '—'}</td>
                              <td className="p-1 text-center font-mono">{rec?.exit2 || rec?.exit1 || '—'}</td>
                            </>
                          ) : (
                            <>
                              <td className="p-1 text-center font-mono">{rec?.entry1 || '—'}</td>
                              <td className="p-1 text-center font-mono">{rec?.exit1 || '—'}</td>
                              <td className="p-1 text-center font-mono">{rec?.entry2 || '—'}</td>
                              <td className="p-1 text-center font-mono">{rec?.exit2 || '—'}</td>
                            </>
                          )}
                          <td className="p-1 text-center font-semibold">
                            {(() => {
                              const res = getDayPontoStatus({
                                record: rec,
                                defaultStatus: status,
                                isContinuous: isUserContinuous,
                                dateStr: item.dateStr,
                                isWeekend: item.isWk,
                                holidayName: item.holidayItem?.name,
                                isDiaDescanso,
                                startDate: effectiveStartDate,
                                dataAdmissao: effectiveStartDate,
                              });
                              return res.label;
                            })()}
                          </td>
                          <td className="p-1 text-center text-slate-300 font-mono">
                            {closingRecord?.signedDigitally ? `[Digital ${closingRecord.digitalSignatureHash?.substring(0, 10)}]` : '__________________'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Signatures footer */}
              <div className="grid grid-cols-2 gap-8 pt-6">
                <div className="text-center">
                  <div className="border-b border-slate-900 pb-1 w-full"></div>
                  <span className="text-[10px] text-slate-500 font-semibold block mt-1 uppercase">
                    COORDENAÇÃO DO INTEGRAL / DP {companyName.replace(/ - Gestão e Apoio/i, '').trim() || companyName}
                  </span>
                </div>
                <div className="text-center">
                  <div className="border-b border-slate-900 pb-1 w-full"></div>
                  <span className="text-[10px] text-slate-500 font-semibold block mt-1">
                    {targetUser?.name?.toUpperCase()} (ASSINATURA DA COLABORADORA)
                  </span>
                </div>
              </div>

              {/* Bottom return bar (screen only) */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-between print:hidden">
                <span className="text-[11px] text-slate-500">
                  Documento gerado em conformidade com os registros de ponto do sistema.
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => safeWindowPrint('timesheet-official-sheet')}
                    className="flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg text-xs transition shadow-sm cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTimesheetPrintModal(false);
                      unlockBodyScroll();
                    }}
                    className="flex items-center space-x-1.5 px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-lg text-xs shadow-sm transition cursor-pointer active:scale-95"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Fechar e Voltar</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: EDITAR REGISTRO DIÁRIO (ADMIN ONLY) */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* MODAL 3: AJUSTE MANUAL DE BATIDAS DO DIA */}
      {/* ========================================================================= */}
      {showEditDayModal && (
        <EditDayModal
          record={showEditDayModal}
          targetUser={targetUser}
          contractSchedule={contractSchedule}
          contractDailyMinutes={contractDailyMinutes}
          holidays={holidays}
          isUserContinuous={isUserContinuous}
          onClose={() => {
            setShowEditDayModal(null);
            unlockBodyScroll(true);
          }}
          onSave={handleSaveDayEdit}
        />
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: GERENCIADOR DE FERIADOS & RECESSOS */}
      {/* ========================================================================= */}
      {showHolidayModal && onSaveHoliday && onDeleteHoliday && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 text-white rounded-2xl w-full max-w-4xl border border-slate-800 shadow-2xl p-6 my-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2 text-amber-400">
                <CalendarDays className="w-5 h-5" />
                <h3 className="font-bold text-base text-white">Gerenciador de Feriados, Recessos e Pontes</h3>
              </div>
              <button
                onClick={() => {
                  setShowHolidayModal(false);
                  unlockBodyScroll();
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <HolidayManager
              holidays={holidays}
              onSaveHoliday={onSaveHoliday}
              onDeleteHoliday={onDeleteHoliday}
              onBatchSaveHolidays={onBatchSaveHolidays}
            />
          </div>
        </div>
      )}

      {/* PDF Preview & Download Modal */}
      {pdfPreviewState?.isOpen && (
        <PdfViewerModal
          isOpen={pdfPreviewState.isOpen}
          doc={pdfPreviewState.doc}
          dataUrl={pdfPreviewState.dataUrl}
          blobUrl={pdfPreviewState.blobUrl}
          filename={pdfPreviewState.filename}
          title={pdfPreviewState.title}
          onClose={() => {
            setPdfPreviewState(null);
            unlockBodyScroll();
          }}
          onDownload={pdfPreviewState.onDownload}
        >
          <div className="space-y-4 text-slate-800 text-xs">
            {/* Header */}
            <div className="border-b-2 border-slate-900 pb-3 text-center space-y-0.5">
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-900">
                INSTITUTO EDUCACIONAL CRESCER • COLÉGIO CRESCER
              </h2>
              <h3 className="text-xs font-black uppercase text-slate-800 tracking-wider">
                ESPELHO DE PONTO
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                Competência: {getMonthNameBR(selectedMonth)} de {selectedYear} • Emissão: {new Date().toLocaleDateString('pt-BR')}
              </p>
            </div>

            {/* Worker Metadata Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px]">
              <div>
                <span className="text-slate-500">Colaborador(a):</span> <strong>{targetUser?.name}</strong>
              </div>
              <div>
                <span className="text-slate-500">Função:</span> <strong>{targetUser?.cargoLabel || 'Estagiária'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Horário Contratual:</span> <strong>{contractSchedule} ({contractDailyHoursFormatted}/dia)</strong>
              </div>
              <div>
                <span className="text-slate-500">Empresa:</span> <strong>{companyName}</strong>
              </div>
              <div>
                <span className="text-slate-500">PIX:</span> <strong className="font-mono">{pixKey}</strong>
              </div>
              <div>
                <span className="text-slate-500">Faltas Injustificadas:</span>{' '}
                <strong className={financials.unjustifiedAbsencesCount > 0 ? 'text-rose-600' : 'text-slate-900'}>
                  {financials.unjustifiedAbsencesCount} {financials.unjustifiedAbsencesCount === 1 ? 'dia' : 'dias'}
                </strong>
              </div>
            </div>

            {/* Timesheet Table */}
            <div className="border border-slate-300 rounded-lg overflow-hidden">
              <table className="w-full text-left text-[10px] border-collapse">
                <thead>
                  <tr className="bg-slate-800 text-white font-bold uppercase text-center">
                    <th className="p-1.5 w-10">Dia</th>
                    <th className="p-1.5 w-24">Semana</th>
                    {isUserContinuous ? (
                      <>
                        <th className="p-1.5 w-20">Entrada 1</th>
                        <th className="p-1.5 w-20">Saída 1</th>
                      </>
                    ) : (
                      <>
                        <th className="p-1.5 w-14">Entrada 1</th>
                        <th className="p-1.5 w-14">Saída Almoço</th>
                        <th className="p-1.5 w-14">Retorno Almoço</th>
                        <th className="p-1.5 w-14">Saída 2</th>
                      </>
                    )}
                    <th className="p-1.5 w-16">Horas</th>
                    <th className="p-1.5 w-28">Status</th>
                    <th className="p-1.5">Rubrica / Assinatura</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {monthDaysGrid.map((item) => {
                    const rec = item.record;
                    const status = rec?.status || item.defaultStatus;
                    const hasPunches = Boolean(rec?.entry1 || rec?.entry2 || rec?.exit1 || rec?.exit2);
                    const isDiaDescanso = item.isWk || Boolean(item.holidayItem) || status === 'sabado' || status === 'domingo' || status === 'feriado' || status === 'recesso';
                    const dayCalc = calculateDayWorkedMinutes(rec, contractSchedule, 5, contractDailyMinutes, isDiaDescanso, holidays);
                    return (
                      <tr key={`recibo-row-${selectedUserId}-${item.dateStr}`} className={item.isWk ? 'bg-slate-50 text-slate-400' : ''}>
                        <td className="p-1 text-center font-bold font-mono">{item.dayNumber}</td>
                        <td className="p-1 text-center">{item.dayOfWeekShort}</td>
                        {!hasPunches && item.isWk ? (
                          <>
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center italic font-semibold">
                              {item.isSat ? 'SÁBADO' : 'DOMINGO'}
                            </td>
                            <td className="p-1 text-center text-slate-400 font-mono">—</td>
                          </>
                        ) : !hasPunches && (status === 'feriado' || status === 'recesso') ? (
                          <>
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center font-bold text-emerald-800 bg-emerald-50">
                              {status === 'feriado' ? 'FERIADO PAGO' : 'RECESSO PAGO'} ({item.holidayItem?.name || ''})
                            </td>
                            <td className="p-1 text-center font-bold text-emerald-800 font-mono">
                              {contractDailyHoursFormatted}
                            </td>
                          </>
                        ) : status === 'falta_injustificada' || status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada' ? (
                          <>
                            <td colSpan={isUserContinuous ? 2 : 4} className="p-1 text-center font-bold text-rose-800 bg-rose-50">
                              {status === 'Falta Não Abonada (Descontar 1 Diária)' || status === 'falta_nao_abonada' ? 'FALTA NÃO ABONADA (-1D)' : 'FALTA INJUSTIFICADA'}
                            </td>
                            <td className="p-1 text-center font-bold text-rose-800 font-mono">
                              0h00min
                            </td>
                          </>
                        ) : isUserContinuous ? (
                          <>
                            <td className="p-1 text-center font-mono">{rec?.entry1 || '—'}</td>
                            <td className="p-1 text-center font-mono">{rec?.exit2 || rec?.exit1 || '—'}</td>
                            <td className="p-1 text-center font-mono font-bold text-slate-900">
                              {!hasPunches ? '0h00min' : formatMinutesToHoursAndMinutes(dayCalc.workedMinutes)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="p-1 text-center font-mono">{rec?.entry1 || '—'}</td>
                            <td className="p-1 text-center font-mono">{rec?.exit1 || '—'}</td>
                            <td className="p-1 text-center font-mono">{rec?.entry2 || '—'}</td>
                            <td className="p-1 text-center font-mono">{rec?.exit2 || '—'}</td>
                            <td className="p-1 text-center font-mono font-bold text-slate-900">
                              {!hasPunches ? '0h00min' : formatMinutesToHoursAndMinutes(dayCalc.workedMinutes)}
                            </td>
                          </>
                        )}
                        <td className="p-1 text-center font-semibold">
                          {(() => {
                            const res = getDayPontoStatus({
                              record: rec,
                              defaultStatus: status,
                              isContinuous: isUserContinuous,
                              dateStr: item.dateStr,
                              isWeekend: item.isWk,
                              holidayName: item.holidayItem?.name,
                              isDiaDescanso,
                            });
                            return res.label;
                          })()}
                        </td>
                        <td className="p-1 text-center text-slate-400 font-mono text-[9px]">
                          {closingRecord?.signedDigitally ? `[Digital ${closingRecord.digitalSignatureHash?.substring(0, 10)}]` : '__________________'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Financial Summary Box */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px]">
              <div>
                <span className="text-slate-500 block text-[10px]">
                  {financials.isProportionalStartMonth
                    ? `Salário / Bolsa Base (${financials.eligibleCalendarDays}/${financials.totalDaysInMonth} dias):`
                    : `Salário Base (${financials.divisorHours}h):`}
                </span>
                <strong className="text-slate-900">{formatCurrencyBR(financials.baseSalary)}</strong>
                {financials.isProportionalStartMonth && effectiveStartDateBR && (
                  <span className="text-[9px] text-indigo-700 font-semibold block leading-tight mt-0.5">
                    Proporcional: {financials.eligibleCalendarDays}/{financials.totalDaysInMonth} dias (Início {effectiveStartDateBR}) • Base Integral {formatCurrencyBR(financials.fullBaseSalary)}
                  </span>
                )}
              </div>
              <div>
                <span className="text-emerald-700 block text-[10px]">(+) Ajuda de Custo:</span>
                <strong className="text-emerald-800">{formatCurrencyBR(financials.ajudaDeCusto)}</strong>
              </div>
              <div>
                <span className="text-blue-700 block text-[10px]">Total Trabalhado:</span>
                <strong className="text-blue-900 font-mono">{financials.totalWorkedFormatted}</strong>
              </div>
              <div>
                <span className="text-emerald-700 block text-[10px]">Feriados / Recessos:</span>
                <strong className="text-emerald-800">{financials.paidHolidaysCount + financials.paidRecessDaysCount} dias</strong>
              </div>
              <div>
                <span className="text-rose-700 block text-[10px]">Faltas Injustificadas:</span>
                <strong className="text-rose-800">{financials.unjustifiedAbsencesCount} ({formatCurrencyBR(-financials.unjustifiedAbsencesDiscount)})</strong>
              </div>
              <div>
                <span className="text-indigo-700 block text-[10px]">Horas Extras Total:</span>
                <strong className="text-indigo-900 font-mono">{financials.extraHoursFormatted} ({formatCurrencyBR(financials.extraHoursAmount)})</strong>
                {financials.totalExtraMinutes100 > 0 && (
                  <span className="text-[9px] text-purple-700 font-bold block">
                    (100%: {financials.extraHours100Formatted})
                  </span>
                )}
              </div>
            </div>

            {/* Signatures */}
            <div className="grid grid-cols-2 gap-8 pt-6">
              <div className="text-center">
                <div className="border-b border-slate-900 pb-1 w-full"></div>
                <span className="text-[10px] text-slate-500 font-semibold block mt-1">
                  COORDENAÇÃO DO INTEGRAL • COLÉGIO CRESCER
                </span>
              </div>
              <div className="text-center">
                <div className="border-b border-slate-900 pb-1 w-full"></div>
                <span className="text-[10px] text-slate-500 font-semibold block mt-1">
                  {targetUser?.name?.toUpperCase()} (ASSINATURA DA COLABORADORA)
                </span>
              </div>
            </div>
          </div>
        </PdfViewerModal>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: EDIÇÃO DE DADOS CONTRATUAIS DO USUÁRIO NO LIVRO PONTO */}
      {/* ========================================================================= */}
      {showEditUserModal && targetUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 text-white rounded-2xl w-full max-w-lg border border-slate-800 shadow-2xl p-6 my-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2 text-indigo-400">
                <Edit3 className="w-5 h-5" />
                <h3 className="font-bold text-base text-white">Editar Dados Contratuais e Horários</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowEditUserModal(false);
                  unlockBodyScroll();
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveUserContractSubmit} className="space-y-4 text-xs">
              <div>
                <label className="text-slate-300 font-semibold block mb-1">Nome do(a) Colaborador(a)</label>
                <input
                  type="text"
                  required
                  value={userEditName}
                  onChange={(e) => setUserEditName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-medium focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Tipo de Jornada</label>
                <select
                  value={userEditWorkShiftType}
                  onChange={(e) => {
                    const st = e.target.value as 'continua_6h' | 'padrao_8h' | 'personalizada';
                    setUserEditWorkShiftType(st);
                    if (st === 'continua_6h') {
                      setUserEditContractSchedule('11:40 - 17:40');
                      setUserEditContractDailyHoursFormatted('6h00min');
                    } else if (st === 'padrao_8h') {
                      setUserEditContractDailyHoursFormatted('8h48min');
                    }
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-semibold focus:border-indigo-500 focus:outline-none"
                >
                  <option value="continua_6h">Jornada Contínua (6 horas - Entrada e Saída Direta)</option>
                  <option value="padrao_8h">Jornada Padrão (4 Batidas • 8h48min)</option>
                  <option value="personalizada">Jornada Personalizada</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Cargo / Função</label>
                  <input
                    type="text"
                    value={userEditCargo}
                    onChange={(e) => setUserEditCargo(e.target.value)}
                    placeholder="Ex: Estagiária / Monitora"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-medium focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Empresa Conveniada</label>
                  <input
                    type="text"
                    value={userEditCompany}
                    onChange={(e) => setUserEditCompany(e.target.value)}
                    placeholder="Ex: GADAL - Gestão e Apoio"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-medium focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Horário Contratual</label>
                  <input
                    type="text"
                    value={userEditContractSchedule}
                    onChange={(e) => handleUserEditScheduleChange(e.target.value)}
                    placeholder="Ex: 11:40 - 17:40"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Ex: 07:30 - 11:30 / 13:00 - 17:42</span>
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Carga Horária Diária</label>
                  <input
                    type="text"
                    value={userEditContractDailyHoursFormatted}
                    onChange={(e) => handleUserEditDailyHoursChange(e.target.value)}
                    onBlur={handleUserEditDailyHoursBlur}
                    placeholder="Ex: 8h40min ou 6h00min"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-indigo-300 font-mono font-bold focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="text-[10px] text-indigo-400 mt-0.5 block">Modelo: 8h40min, 6h00min</span>
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Data de Início / Admissão</label>
                  <input
                    type="date"
                    value={userEditStartDate}
                    onChange={(e) => setUserEditStartDate(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-medium focus:border-indigo-500 focus:outline-none cursor-pointer"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Dias anteriores não exigem ponto</span>
                </div>
              </div>

              {/* Dynamic Calculation Helper Card */}
              {userEditScheduleCalculation.shiftsCount > 0 && (
                <div className="p-2.5 bg-slate-800/90 border border-indigo-500/40 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs text-slate-200">
                  <div className="flex items-center space-x-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-bold text-white text-[11px]">{userEditScheduleCalculation.summary}</span>
                  </div>
                  <div className="flex items-center space-x-1.5 self-start sm:self-auto shrink-0">
                    <span className="text-[10px] bg-slate-900 text-indigo-300 font-mono font-bold px-2 py-0.5 rounded-md border border-indigo-500/30">
                      {userEditScheduleCalculation.workedMinutes} min úteis ({userEditScheduleCalculation.dailyHoursFormatted})
                    </span>
                    {userEditScheduleCalculation.lunchBreakMinutes > 0 && (
                      <span className="text-[10px] bg-amber-500/20 text-amber-300 font-semibold px-2 py-0.5 rounded-full border border-amber-500/30">
                        Almoço Descontado
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Seleção de Regime de Trabalho no Livro Ponto */}
              <div className="p-3 bg-slate-800/90 border border-slate-700 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-slate-300 font-bold uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-indigo-400 shrink-0" />
                    <span>Regime de Trabalho Contratual:</span>
                  </label>
                  <span className="text-[10px] font-semibold text-indigo-300 bg-slate-900 px-2 py-0.5 rounded border border-slate-700">
                    {userEditRegimeTrabalho === 'prestador_aula_efetiva'
                      ? 'Aulas Efetivas com Chamada'
                      : userEditRegimeTrabalho === 'professor_horista'
                      ? 'CLT (Aulas + DSR + Ativ.)'
                      : 'Mensalista (220h)'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setUserEditRegimeTrabalho('mensalista')}
                    className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                      userEditRegimeTrabalho === 'mensalista'
                        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">Mensalista</div>
                      <div className={`text-[10px] ${userEditRegimeTrabalho === 'mensalista' ? 'text-indigo-200' : 'text-slate-400'}`}>
                        220h Padrão
                      </div>
                    </div>
                    {userEditRegimeTrabalho === 'mensalista' && <Check className="w-4 h-4 text-white" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setUserEditRegimeTrabalho('professor_horista')}
                    className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                      userEditRegimeTrabalho === 'professor_horista'
                        ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">Prof. Horista</div>
                      <div className={`text-[10px] ${userEditRegimeTrabalho === 'professor_horista' ? 'text-indigo-200' : 'text-slate-400'}`}>
                        CLT + DSR
                      </div>
                    </div>
                    {userEditRegimeTrabalho === 'professor_horista' && <Check className="w-4 h-4 text-white" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setUserEditRegimeTrabalho('prestador_aula_efetiva')}
                    className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                      userEditRegimeTrabalho === 'prestador_aula_efetiva'
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">Prestador por Aula</div>
                      <div className={`text-[10px] ${userEditRegimeTrabalho === 'prestador_aula_efetiva' ? 'text-emerald-100' : 'text-slate-400'}`}>
                        PJ / Horista Efetivo
                      </div>
                    </div>
                    {userEditRegimeTrabalho === 'prestador_aula_efetiva' && <Check className="w-4 h-4 text-white" />}
                  </button>
                </div>

                {/* Campos Específicos para Horista ou Prestador de Aula Efetiva */}
                {(userEditRegimeTrabalho === 'professor_horista' || userEditRegimeTrabalho === 'prestador_aula_efetiva') && (
                  <div className="p-3 bg-slate-900/90 border border-emerald-500/30 rounded-xl space-y-2 mt-2">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-slate-300 font-semibold block text-[11px] mb-1">
                          Valor da Hora-Aula (R$): *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={userEditValorHoraAula}
                          onChange={(e) => setUserEditValorHoraAula(e.target.value)}
                          placeholder="Ex: 50.00"
                          className="w-full bg-slate-800 border border-emerald-500/50 rounded-lg p-2 text-emerald-400 font-mono font-bold text-xs focus:border-emerald-500 focus:outline-none"
                        />
                        <span className="text-[9px] text-slate-400 mt-0.5 block">
                          {userEditRegimeTrabalho === 'prestador_aula_efetiva' ? 'Por aula com chamada realizada' : 'Base contratual por aula'}
                        </span>
                      </div>
                      <div>
                        <label className="text-slate-300 font-semibold block text-[11px] mb-1">
                          Duração da Aula (min):
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={userEditDuracaoAulaMinutos}
                          onChange={(e) => setUserEditDuracaoAulaMinutos(e.target.value)}
                          placeholder="50"
                          className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2 text-white font-mono text-xs focus:border-indigo-500 focus:outline-none"
                        />
                        <span className="text-[9px] text-slate-400 mt-0.5 block">Padrão: 50 minutos</span>
                      </div>
                    </div>
                    {userEditRegimeTrabalho === 'prestador_aula_efetiva' && (
                      <p className="text-[10px] text-emerald-300/90 pt-1 border-t border-slate-800">
                        ✓ <strong>Prestador por Aula Efetiva:</strong> Remuneração exclusiva por aula que possui registro de presença/chamada no sistema. Feriados e faltas não computam crédito (R$ 0,00).
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Salário / Bolsa Mensal (R$)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={userEditBaseSalary}
                    onChange={(e) => setUserEditBaseSalary(e.target.value)}
                    placeholder="1200.00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-emerald-300 font-bold focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-slate-300 font-semibold block mb-1">Chave PIX</label>
                  <input
                    type="text"
                    value={userEditPixKey}
                    onChange={(e) => setUserEditPixKey(e.target.value)}
                    placeholder="CPF, Celular, E-mail ou Aleatória"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white font-mono focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Parâmetros Financeiros da Jornada Contratual */}
              <div className="p-3.5 bg-slate-800/80 border border-slate-700 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <DollarSign className="w-3.5 h-3.5" />
                    Parâmetros Financeiros da Jornada Contratual
                  </span>
                  <span className="text-[10px] text-slate-400">Jornada 220h / 8,8h dia</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-slate-300 font-semibold block mb-1">
                      Divisor Mensal (Horas)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={userEditDivisorHours}
                      onChange={(e) => setUserEditDivisorHours(e.target.value)}
                      placeholder="220"
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-white font-mono font-bold focus:border-indigo-500 focus:outline-none"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">Padrão contratual: 220 horas</span>
                  </div>

                  <div>
                    <label className="text-slate-300 font-semibold block mb-1">
                      Ajuda de Custo (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={userEditAjudaDeCusto}
                      onChange={(e) => setUserEditAjudaDeCusto(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-slate-900 border border-emerald-500/50 rounded-lg p-2 text-emerald-400 font-mono font-bold focus:border-indigo-500 focus:outline-none"
                    />
                    <span className="text-[10px] text-emerald-400 mt-0.5 block">Valor contratual mensal (aceita R$ 0,00 ou qualquer valor digitado)</span>
                  </div>
                </div>

                <div className="p-2.5 bg-slate-900/90 rounded-lg border border-slate-800 text-[11px] space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Valor da Hora Base Calculado:</span>
                    <strong className="text-white font-mono">
                      {formatCurrencyBR(calcularValorHora(Number(userEditBaseSalary) || 0, Number(userEditDivisorHours) || 220))}/h
                    </strong>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Hora Extra 50% Calculada:</span>
                    <strong className="text-indigo-300 font-mono">
                      {formatCurrencyBR(calcularValorHora(Number(userEditBaseSalary) || 0, Number(userEditDivisorHours) || 220) * 1.5)}/h
                    </strong>
                  </div>
                  <p className="text-[10px] text-slate-400 pt-1 border-t border-slate-800">
                    ℹ️ A <strong>Ajuda de Custo</strong> é verba não indenizatória/não salarial: entra diretamente no <strong>Líquido a Receber</strong> sem sofrer descontos de INSS/FGTS e sem alterar a base de cálculo de horas extras ou faltas.
                  </p>
                </div>
              </div>

              <div>
                <label className="text-slate-300 font-semibold block mb-1">Telefone / WhatsApp</label>
                <input
                  type="text"
                  value={userEditPhone}
                  onChange={(e) => setUserEditPhone(e.target.value)}
                  placeholder="(11) 98765-4321"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-xl space-y-1.5">
                <div className="flex items-center space-x-2 text-emerald-400 font-bold text-xs">
                  <Wifi className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Validação por Wi-Fi Institucional Ativa</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  A validação presencial é 100% automática e global para todos os colaboradores conectados à rede Wi-Fi do Colégio Crescer (<code className="text-emerald-300">Colegio_Crescer</code>, <code className="text-emerald-300">Colegio_Crescer_ADM</code> ou <code className="text-emerald-300">Colegio_Crescer_Staff</code>).
                </p>
              </div>

              <div className="flex justify-end space-x-2 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setShowEditUserModal(false);
                    unlockBodyScroll();
                  }}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold rounded-lg text-xs transition cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg text-xs shadow-md transition cursor-pointer flex items-center space-x-1.5"
                >
                  <Save className="w-4 h-4" />
                  <span>Salvar Dados no Livro Ponto & Nuvem</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* ========================================================================= */}
      {/* MODAL: ALERTA E ORIENTAÇÃO DE REDE WI-FI INSTITUCIONAL */}
      {/* ========================================================================= */}
      {wifiModal && wifiModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-slate-900 text-white rounded-2xl w-full max-w-md border border-slate-700/80 shadow-2xl p-6 space-y-4">
            <div className="flex items-center space-x-3 border-b border-slate-800 pb-3">
              <div className="p-2.5 bg-amber-500/20 border border-amber-500/40 rounded-xl text-amber-400">
                <WifiOff className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="font-bold text-base text-amber-400">
                  Fora da Rede e Área Institucional
                </h3>
                <p className="text-xs text-slate-400">
                  Wi-Fi da Escola ou Geolocalização (raio {wifiModal.radiusMeters || pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m)
                </p>
              </div>
            </div>

            {/* Mensagem Orientativa Principal da Diretriz */}
            <div className="bg-amber-950/40 border border-amber-800/60 rounded-xl p-4 space-y-2">
              <p className="text-sm font-bold text-amber-200 leading-snug">
                Conecte-se ao Wi-Fi do Colégio Crescer ou autorize a localização (GPS) dentro da escola.
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                {wifiModal.message ||
                  'Para garantir a presença física no colégio, as batidas exigem conexão com a rede Wi-Fi do Colégio Crescer ou localização GPS dentro do raio permitido.'}
              </p>
            </div>

            {/* Detalhes de Redes Autorizadas e Localização */}
            <div className="bg-slate-800/70 border border-slate-700/60 rounded-xl p-3.5 space-y-2.5 text-xs text-slate-300">
              <span className="text-[11px] text-slate-400 block font-semibold uppercase tracking-wider">
                Redes Wi-Fi Oficiais Autorizadas:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {allowedWifiSSIDs.map((ssid) => (
                  <span
                    key={ssid}
                    className="inline-flex items-center space-x-1 text-[11px] bg-slate-950 px-2.5 py-1 rounded-lg border border-emerald-800/60 text-emerald-300 font-mono font-medium"
                  >
                    <Wifi className="w-3 h-3 text-emerald-400" />
                    <span>{ssid}</span>
                  </span>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-700/50 space-y-1 text-[11px]">
                <p className="text-slate-400">
                  • Se o Wi-Fi estiver indisponível, ative o <strong>GPS / Localização</strong> e permita o acesso no navegador (raio de até {wifiModal.radiusMeters || pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m da escola).
                </p>
                {typeof wifiModal.distanceMeters === 'number' && (
                  <div className="text-[10px] text-amber-300 font-mono bg-slate-950/60 p-2 rounded border border-slate-800 mt-1">
                    Distância detectada até a escola: <span className="text-white font-bold">{wifiModal.distanceMeters}m</span> (máx. {wifiModal.radiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS}m)
                  </div>
                )}
                {wifiModal.clientIp && (
                  <div className="text-[10px] text-slate-400 font-mono bg-slate-950/60 p-2 rounded border border-slate-800 mt-1">
                    IP Público detectado: <span className="text-white font-bold">{wifiModal.clientIp}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    setWifiModal(null);
                    handleOpenWifiConfigModal();
                  }}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
                >
                  Gerenciar IPs / Raio GPS
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    setWifiModal(null);
                    unlockBodyScroll();
                  }}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition cursor-pointer"
                >
                  Entendido
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWifiModal(null);
                    unlockBodyScroll();
                    handleQuickPunch();
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md transition flex items-center space-x-1.5 cursor-pointer active:scale-95"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Verificar Novamente</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL ADMIN: CONFIGURAÇÃO DE REDE WI-FI INSTITUCIONAL / GEOLOCALIZAÇÃO */}
      {/* ========================================================================= */}
      {isAdmin && showWifiConfigModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-slate-900 text-white rounded-2xl w-full max-w-lg border border-slate-700/80 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 bg-emerald-500/20 border border-emerald-500/40 rounded-xl text-emerald-400">
                  <Wifi className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-100">
                    Wi-Fi Institucional ou Geolocalização
                  </h3>
                  <p className="text-xs text-slate-400">
                    Libera o ponto se o IP da escola bater OU se o GPS estiver dentro do raio
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowWifiConfigModal(false);
                  unlockBodyScroll();
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-800/70 border border-slate-700/60 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">IP Público atual deste dispositivo:</span>
                {isDetectingIpConfig ? (
                  <span className="text-emerald-300 font-mono flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Detectando...
                  </span>
                ) : (
                  <span className="font-mono font-bold text-emerald-300">
                    {detectedIpForConfig || 'Não detectado'}
                  </span>
                )}
              </div>
              {detectedIpForConfig && !pontoNetworkSettings.allowedSchoolIPs.includes(detectedIpForConfig) && (
                <button
                  type="button"
                  disabled={isSavingWifiConfig}
                  onClick={() =>
                    handleSaveWifiConfig(
                      [...pontoNetworkSettings.allowedSchoolIPs, detectedIpForConfig],
                      true
                    )
                  }
                  className="w-full py-2 px-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Autorizar IP Atual ({detectedIpForConfig}) como Wi-Fi da Escola</span>
                </button>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">
                IPs Públicos Autorizados ({pontoNetworkSettings.allowedSchoolIPs.length})
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newIpInput}
                  onChange={(e) => setNewIpInput(e.target.value)}
                  placeholder="Ex: 187.45.120.10"
                  className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  disabled={isSavingWifiConfig || !newIpInput.trim()}
                  onClick={async () => {
                    const ip = newIpInput.trim();
                    if (!ip) return;
                    setNewIpInput('');
                    await handleSaveWifiConfig(
                      [...pontoNetworkSettings.allowedSchoolIPs, ip],
                      true
                    );
                  }}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Adicionar
                </button>
              </div>

              {pontoNetworkSettings.allowedSchoolIPs.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {pontoNetworkSettings.allowedSchoolIPs.map((ip) => (
                    <span
                      key={ip}
                      className="inline-flex items-center gap-1.5 bg-slate-950 border border-emerald-700/60 text-emerald-300 font-mono text-xs px-2.5 py-1 rounded-lg"
                    >
                      <span>{ip}</span>
                      <button
                        type="button"
                        disabled={isSavingWifiConfig}
                        onClick={() => {
                          const next = pontoNetworkSettings.allowedSchoolIPs.filter((item) => item !== ip);
                          handleSaveWifiConfig(next, next.length > 0 ? pontoNetworkSettings.requireRegisteredIP : false);
                        }}
                        className="text-rose-400 hover:text-rose-300 cursor-pointer"
                        title="Remover IP"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Nenhum IP fixo cadastrado ainda. Com a lista vazia, dados móveis (4G/5G) usam geolocalização e o IP de cada batida é registrado para auditoria. Ao adicionar o IP da escola, apenas dispositivos nesse IP ou dentro do raio GPS poderão bater ponto.
                </p>
              )}
            </div>

            <div className="bg-slate-800/70 border border-slate-700/60 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-slate-200 font-semibold">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Geolocalização Alternativa (Sede)</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {COLEGIO_CRESCER_GEOFENCE.latitude}, {COLEGIO_CRESCER_GEOFENCE.longitude}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-slate-400">Raio permitido ao redor da escola:</span>
                <div className="flex items-center gap-1.5">
                  {[100, 120, 150].map((r) => {
                    const activeRadius = pontoNetworkSettings.geofenceRadiusMeters || DEFAULT_GEOFENCE_RADIUS_METERS;
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={isSavingWifiConfig}
                        onClick={() =>
                          handleSaveWifiConfig(
                            pontoNetworkSettings.allowedSchoolIPs,
                            pontoNetworkSettings.requireRegisteredIP,
                            r
                          )
                        }
                        className={`px-2.5 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                          activeRadius === r
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-700'
                        }`}
                      >
                        {r}m
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {wifiConfigFeedback && (
              <p className="text-xs text-emerald-300 font-medium">{wifiConfigFeedback}</p>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setShowWifiConfigModal(false);
                  unlockBodyScroll();
                }}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
