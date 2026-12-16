import React from 'react';
import {
  ActivityItem,
  DayOfWeek,
  DaySwapRecord,
  Student,
  getTabelaPlanosPorAno,
} from '../types';
import { REMOVED_CATEGORY_NAMES } from '../data/initialData';
import { ActivityBadge } from './ActivityBadge';
import {
  formatDateBR,
  formatDiasFrequencia,
  formatHorarioSaida,
} from '../utils/dateUtils';
import { formatCurrencyBR } from '../utils/pontoUtils';
import {
  ArrowRightLeft,
  BadgeDollarSign,
  BookMarked,
  Calendar,
  CalendarDays,
  Car,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';

interface StudentRosterCardProps {
  student: Student;
  stStatus: 'ativo' | 'inativo' | 'cancelado';
  selectedAnoLetivo: number;
  isRematriculadoFrom2026: boolean;
  isMiniMaternal: boolean;
  userCanManageStudents: boolean;
  activityMap: Map<string, ActivityItem>;
  onQuickReactivate: (student: Student) => void;
  onOpenStudentReportPDF: (student: Student) => void;
  onOpenFichaMatriculaPDF: (student: Student) => void;
  onOpenTermoSaidaAvulsa: (student: Student) => void;
  onOpenExtraDayModal: (student: Student) => void;
  onOpenSwapModal: (student: Student) => void;
  onQuickCancelExtraDay: (
    student: Student,
    extra: NonNullable<Student['diasExtrasAvulsos']>[number]
  ) => void;
  onQuickCancelDaySwap: (student: Student, swap: DaySwapRecord) => void;
  onOpenTransfer: (student: Student) => void;
  onOpenEdit: (student: Student) => void;
  onOpenDelete: (student: Student) => void;
}

const StudentRosterCard: React.FC<StudentRosterCardProps> = React.memo(
  ({
    student,
    stStatus,
    selectedAnoLetivo,
    isRematriculadoFrom2026,
    isMiniMaternal,
    userCanManageStudents,
    activityMap,
    onQuickReactivate,
    onOpenStudentReportPDF,
    onOpenFichaMatriculaPDF,
    onOpenTermoSaidaAvulsa,
    onOpenExtraDayModal,
    onOpenSwapModal,
    onQuickCancelExtraDay,
    onQuickCancelDaySwap,
    onOpenTransfer,
    onOpenEdit,
    onOpenDelete,
  }) => {
    const isInactive = stStatus === 'inativo';
    const isCancelled = stStatus === 'cancelado';

    const activeExtras = (student.diasExtrasAvulsos || []).filter(
      (ex) => ex && ex.status !== 'cancelado'
    );
    const activeSwaps = (student.trocasDias || []).filter(
      (sw) => sw && sw.status !== 'cancelado'
    );

    const departureEntries =
      student.horariosSaida && Object.keys(student.horariosSaida).length > 0
        ? (['segunda', 'terca', 'quarta', 'quinta', 'sexta'] as DayOfWeek[])
            .filter((d) => student.horariosSaida?.[d])
            .map((d) => ({ day: d, time: student.horariosSaida![d]! }))
        : [];
    const uniqueTimes =
      departureEntries.length > 0
        ? Array.from(new Set(departureEntries.map((e) => e.time)))
        : [];

    const studentYear = student.anoLetivo || selectedAnoLetivo;
    const tabela = getTabelaPlanosPorAno(studentYear);
    const plano = student.planoContratual || 'Integral Semana (18:30h)';
    const defaultBase =
      tabela[plano]?.valorBase || (studentYear === 2027 ? 1250 : 1120);
    const horario =
      student.horarioPermanenciaLimite ||
      tabela[plano]?.horarioPadrao ||
      '18:30h';
    const valorFinal =
      student.valorMensalidadeFinal !== undefined
        ? student.valorMensalidadeFinal
        : student.valorPlanoBase !== undefined
        ? Math.max(0, student.valorPlanoBase - (student.descontoBolsa || 0))
        : defaultBase;

    const cleanedStudentActs = (
      Array.isArray(student.activities) ? student.activities : []
    ).filter((act) => !REMOVED_CATEGORY_NAMES.has(act));
    const baseActs =
      cleanedStudentActs.length > 0 ? cleanedStudentActs : ['Rotina'];
    const hasReforcoSpecial =
      (student.modalidadesEspeciais || student.specialties || []).includes(
        'Reforço'
      ) && !baseActs.includes('Reforço');
    const displayActs = hasReforcoSpecial ? [...baseActs, 'Reforço'] : baseActs;

    return (
      <div
        className={`p-4 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 ${
          isCancelled
            ? 'bg-rose-50/40 hover:bg-rose-50/70'
            : isInactive
            ? 'bg-slate-50/60 hover:bg-slate-100/70'
            : 'hover:bg-slate-50/80'
        }`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`font-bold text-sm md:text-base ${
                isCancelled ? 'text-slate-600 line-through' : 'text-slate-900'
              }`}
            >
              {student.name}
            </span>
            <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md">
              {student.turma}
            </span>
            {student.matricula && !student.matricula.startsWith('st-') && (
              <span
                className="text-[10px] font-mono font-bold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded"
                title={`Código de Matrícula / RA: ${student.matricula}`}
              >
                RA: {student.matricula}
              </span>
            )}

            {/* Badge de Origem 2027: Rematriculado vs Novo Aluno */}
            {selectedAnoLetivo === 2027 &&
              (isRematriculadoFrom2026 ? (
                <span
                  className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                  title="Rematriculado: aluno com histórico cadastral confirmado em 2026"
                >
                  <RotateCcw className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span>Rematriculado</span>
                </span>
              ) : isMiniMaternal ? (
                <span
                  className="text-[10px] font-bold text-sky-800 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                  title="Novo Aluno: ingresso na turma de entrada (Mini Maternal 100% nova)"
                >
                  <Sparkles className="w-3 h-3 text-sky-600 shrink-0" />
                  <span>Novo • Mini Maternal</span>
                </span>
              ) : (
                <span
                  className="text-[10px] font-bold text-purple-800 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                  title="Novo Aluno: captação de vaga para turmas do Maternal ao 6º Ano"
                >
                  <UserPlus className="w-3 h-3 text-purple-600 shrink-0" />
                  <span>Novo Aluno</span>
                </span>
              ))}

            {/* Contract Type Badge */}
            {student.tipoContrato === 'avulso' ? (
              <span
                className="text-[10.5px] font-bold text-amber-900 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                title={`Contrato Avulso / Temporário: ${
                  student.dataInicioContrato
                    ? formatDateBR(student.dataInicioContrato)
                    : ''
                } até ${
                  student.dataTerminoContrato
                    ? formatDateBR(student.dataTerminoContrato)
                    : ''
                }`}
              >
                <Calendar className="w-3 h-3 text-amber-600 shrink-0" />
                <span>
                  Avulso (
                  {student.dataInicioContrato
                    ? formatDateBR(student.dataInicioContrato)
                    : ''}{' '}
                  a{' '}
                  {student.dataTerminoContrato
                    ? formatDateBR(student.dataTerminoContrato)
                    : ''}
                  )
                </span>
              </span>
            ) : (
              <span className="text-[10px] font-medium text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
                Regular
              </span>
            )}

            {/* Modalidade Paralela Reforço Badge */}
            {(student.modalidadesEspeciais || student.specialties || []).includes(
              'Reforço'
            ) && (
              <span
                className="text-[10.5px] font-black text-amber-950 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                title="Aluno matriculado na modalidade paralela de Reforço Escolar"
              >
                <BookMarked className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Reforço Escolar</span>
                {(student.reforcoStartDate || student.reforcoEndDate) && (
                  <span className="text-[9.5px] font-semibold text-amber-800 ml-1">
                    (
                    {student.reforcoStartDate
                      ? formatDateBR(student.reforcoStartDate)
                      : '...'}{' '}
                    a{' '}
                    {student.reforcoEndDate
                      ? formatDateBR(student.reforcoEndDate)
                      : '...'}
                    )
                  </span>
                )}
              </span>
            )}

            {/* Status Badges */}
            {stStatus === 'ativo' && (
              <span className="text-[10.5px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center space-x-1">
                <UserCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                <span>Ativo</span>
              </span>
            )}
            {isInactive && (
              <span
                className="text-[10.5px] font-bold text-slate-700 bg-slate-100 border border-slate-300 px-2 py-0.5 rounded-md flex items-center space-x-1"
                title={
                  student.inactivationReason
                    ? `Motivo: ${student.inactivationReason}`
                    : undefined
                }
              >
                <UserX className="w-3 h-3 text-slate-500 shrink-0" />
                <span>
                  Inativo{' '}
                  {student.inactivationDate
                    ? `(desde ${formatDateBR(student.inactivationDate)})`
                    : ''}
                </span>
              </span>
            )}
            {isCancelled && (
              <span
                className="text-[10.5px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md flex items-center space-x-1"
                title={
                  student.inactivationReason
                    ? `Motivo: ${student.inactivationReason}`
                    : undefined
                }
              >
                <UserX className="w-3 h-3 text-rose-600 shrink-0" />
                <span>
                  Cancelado{' '}
                  {student.inactivationDate
                    ? `(desde ${formatDateBR(student.inactivationDate)})`
                    : ''}
                </span>
              </span>
            )}

            <span
              className={`text-[10.5px] font-bold px-2 py-0.5 rounded-md border flex items-center space-x-1 ${
                student.diasFrequencia && student.diasFrequencia.length < 5
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
              title={`Dias de Frequência: ${formatDiasFrequencia(
                student.diasFrequencia
              )}`}
            >
              <CalendarDays className="w-3 h-3 shrink-0" />
              <span>{formatDiasFrequencia(student.diasFrequencia)}</span>
            </span>

            {/* Badges de Dias Extras Avulsos ativos */}
            {activeExtras.map((ex) => (
              <span
                key={ex.id}
                className="text-[10.5px] font-bold px-2 py-0.5 rounded-md border bg-orange-50 text-orange-900 border-orange-300 flex items-center space-x-1 shadow-2xs"
                title={`Dia Extra Avulso • Saída ${ex.horarioSaida} • ${formatCurrencyBR(
                  ex.valorDiaria
                )}${ex.observacao ? ` • ${ex.observacao}` : ''}`}
              >
                <Sparkles className="w-3 h-3 text-orange-600 shrink-0" />
                <span>
                  Dia Extra: {formatDateBR(ex.date)} (
                  {formatHorarioSaida(ex.horarioSaida)})
                </span>
                {userCanManageStudents && (
                  <button
                    type="button"
                    onClick={() => onQuickCancelExtraDay(student, ex)}
                    className="ml-1 text-orange-700 hover:text-rose-700 cursor-pointer touch-manipulation"
                    title="Cancelar este Dia Extra Avulso"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}

            {/* Badges de Trocas / Permutas Pontuais de Dia ativas */}
            {activeSwaps.map((sw) => (
              <span
                key={sw.id}
                className="text-[10.5px] font-bold px-2 py-0.5 rounded-md border bg-sky-50 text-sky-900 border-sky-300 flex items-center space-x-1 shadow-2xs"
                title={`Troca de Dia (sem custo extra) • Substitui ${formatDateBR(
                  sw.dataOrigem
                )} por ${formatDateBR(sw.dataDestino)} • Saída ${
                  sw.horarioSaida
                }${sw.observacao ? ` • ${sw.observacao}` : ''}`}
              >
                <RefreshCw className="w-3 h-3 text-sky-600 shrink-0" />
                <span>
                  🔄 {formatDateBR(sw.dataOrigem).slice(0, 5)} →{' '}
                  {formatDateBR(sw.dataDestino).slice(0, 5)} (
                  {formatHorarioSaida(sw.horarioSaida)})
                </span>
                {userCanManageStudents && (
                  <button
                    type="button"
                    onClick={() => onQuickCancelDaySwap(student, sw)}
                    className="ml-1 text-sky-700 hover:text-rose-700 cursor-pointer touch-manipulation"
                    title="Cancelar esta Troca de Dia"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}

            {/* Departure Times Badges */}
            {departureEntries.length > 0 && (
              <span
                className="text-[10.5px] font-bold px-2 py-0.5 rounded-md border flex items-center space-x-1 bg-indigo-50 text-indigo-800 border-indigo-200 shadow-2xs"
                title={departureEntries
                  .map((e) => `${e.day}: ${formatHorarioSaida(e.time)}`)
                  .join(' | ')}
              >
                <Clock className="w-3 h-3 text-indigo-600 shrink-0" />
                <span>
                  {uniqueTimes.length === 1
                    ? `Saída às ${formatHorarioSaida(uniqueTimes[0])}`
                    : `Saídas: ${departureEntries
                        .map(
                          (e) =>
                            `${e.day.slice(0, 3)} ${formatHorarioSaida(e.time)}`
                        )
                        .join(', ')}`}
                </span>
              </span>
            )}

            {/* Selo/Chip de Logística de Deslocamento / Saída */}
            {student.tipoSaida === 'TRANSPORTE_ESCOLAR' ? (
              <span
                className="text-[10.5px] font-black text-amber-950 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
                title={`Transporte Escolar: Condutor(a) ${
                  student.nomeCondutor || 'Van'
                }`}
              >
                <span>🚌 Transp: {student.nomeCondutor || 'Escolar'}</span>
              </span>
            ) : (
              <span
                className="text-[10.5px] font-medium text-slate-700 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md flex items-center space-x-1"
                title="Saída acompanhada pelos pais ou responsáveis"
              >
                <span>🚗 Pais</span>
              </span>
            )}

            {/* Selo/Chip do Plano Contratual e Mensalidade Final */}
            <span
              className="text-[10.5px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-md flex items-center space-x-1 shadow-2xs"
              title={`Plano: ${plano} (${studentYear}) | Horário: ${horario} | Mensalidade: ${formatCurrencyBR(
                valorFinal
              )}`}
            >
              <BadgeDollarSign className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                {plano}: <strong>{formatCurrencyBR(valorFinal)}</strong>
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {displayActs.map((act) => {
              const actMeta = activityMap.get(act);
              return (
                <ActivityBadge
                  key={act}
                  activity={act}
                  iconName={actMeta?.icon}
                  customIconUrl={actMeta?.customIconUrl}
                  customEquipment={actMeta?.defaultEquipment}
                  size="sm"
                />
              );
            })}
            {student.inactivationReason && (
              <span className="text-[11px] text-slate-500 italic bg-white px-2 py-0.5 rounded border border-slate-200">
                Motivo: {student.inactivationReason}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 self-end md:self-center">
          {(isInactive || isCancelled) && userCanManageStudents && (
            <button
              type="button"
              onClick={() => onQuickReactivate(student)}
              className="p-2 rounded-lg text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-bold"
              title="Reativar matrícula do aluno no sistema"
            >
              <RotateCcw className="w-3.5 h-3.5 text-emerald-600" />
              <span>Reativar Aluno</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenStudentReportPDF(student)}
            className="p-2 rounded-lg text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-semibold"
            title="Visualizar e baixar relatório de frequência em PDF deste aluno"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span className="hidden sm:inline">Relatório PDF</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenFichaMatriculaPDF(student)}
            className="p-2 rounded-lg text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-semibold"
            title="Emitir Ficha Cadastral de Matrícula (PDF)"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-600" />
            <span>📄 Ficha de Matrícula (PDF)</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenTermoSaidaAvulsa(student)}
            className="p-2 rounded-lg text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-bold shadow-2xs"
            title="Emitir Termo de Liberação Excepcional / Ficha de Saída de Balcão (PDF)"
          >
            <Car className="w-3.5 h-3.5 text-amber-600" />
            <span>🚗 Termo de Saída Avulsa</span>
          </button>

          {stStatus === 'ativo' &&
            (student.tipoContrato || 'regular') !== 'avulso' &&
            Array.isArray(student.diasFrequencia) &&
            student.diasFrequencia.length > 0 &&
            student.diasFrequencia.length < 5 && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenExtraDayModal(student)}
                  className="p-2 rounded-lg text-orange-950 bg-orange-50 hover:bg-orange-100 border border-orange-300 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-bold shadow-2xs"
                  title="Registrar Dia Extra Avulso pontual sem alterar o plano mensal ou grade fixa"
                >
                  <CalendarDays className="w-3.5 h-3.5 text-orange-600" />
                  <span>+ Dia Extra Avulso</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenSwapModal(student)}
                  className="p-2 rounded-lg text-sky-950 bg-sky-50 hover:bg-sky-100 border border-sky-300 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-bold shadow-2xs"
                  title="Permutar pontualmente um dia da grade contratada por outro dia útil sem cobrança adicional"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-sky-600" />
                  <span>🔄 Trocar Dia</span>
                </button>
              </>
            )}

          {userCanManageStudents && (
            <>
              <button
                type="button"
                onClick={() => onOpenTransfer(student)}
                className="p-2 rounded-lg text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-semibold"
                title="Mudar aluno para outra turma (preserva todo o histórico)"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-amber-600" />
                <span>Mudar Turma</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenEdit(student)}
                className="p-2 rounded-lg text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 border border-slate-200 transition-colors cursor-pointer touch-manipulation flex items-center space-x-1 text-xs font-semibold"
                title="Editar aluno e atividades"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Editar</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenDelete(student)}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 transition-colors cursor-pointer touch-manipulation"
                title="Excluir aluno"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    );
  }
);

StudentRosterCard.displayName = 'StudentRosterCard';

export interface StudentRosterSectionProps {
  visibleStudents: Student[];
  totalFilteredCount: number;
  totalYearCount: number;
  selectedAnoLetivo: number;
  isFilterPending: boolean;
  pageSize: number;
  userCanManageStudents: boolean;
  activityMap: Map<string, ActivityItem>;
  rematriculated2026Ids: Set<string>;
  getEffectiveStudentStatus: (s: Student) => 'ativo' | 'inativo' | 'cancelado';
  isTurmaMiniMaternal: (turma?: string) => boolean;
  onLoadMore: () => void;
  onExportPDF: () => void;
  onExportExcel: () => void;
  onQuickReactivate: (student: Student) => void;
  onOpenStudentReportPDF: (student: Student) => void;
  onOpenFichaMatriculaPDF: (student: Student) => void;
  onOpenTermoSaidaAvulsa: (student: Student) => void;
  onOpenExtraDayModal: (student: Student) => void;
  onOpenSwapModal: (student: Student) => void;
  onQuickCancelExtraDay: (
    student: Student,
    extra: NonNullable<Student['diasExtrasAvulsos']>[number]
  ) => void;
  onQuickCancelDaySwap: (student: Student, swap: DaySwapRecord) => void;
  onOpenTransfer: (student: Student) => void;
  onOpenEdit: (student: Student) => void;
  onOpenDelete: (student: Student) => void;
}

export const StudentRosterSection: React.FC<StudentRosterSectionProps> = React.memo(
  ({
    visibleStudents,
    totalFilteredCount,
    totalYearCount,
    selectedAnoLetivo,
    isFilterPending,
    pageSize,
    userCanManageStudents,
    activityMap,
    rematriculated2026Ids,
    getEffectiveStudentStatus,
    isTurmaMiniMaternal,
    onLoadMore,
    onExportPDF,
    onExportExcel,
    onQuickReactivate,
    onOpenStudentReportPDF,
    onOpenFichaMatriculaPDF,
    onOpenTermoSaidaAvulsa,
    onOpenExtraDayModal,
    onOpenSwapModal,
    onQuickCancelExtraDay,
    onQuickCancelDaySwap,
    onOpenTransfer,
    onOpenEdit,
    onOpenDelete,
  }) => {
    const remainingCount = Math.max(0, totalFilteredCount - visibleStudents.length);
    const nextBatchCount = Math.min(pageSize, remainingCount);

    return (
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center space-x-2">
            <Users className="w-5 h-5 text-indigo-400" />
            <h3 className="font-bold text-sm md:text-base">
              Relação de Alunos Cadastrados
            </h3>
            {isFilterPending && (
              <Loader2 className="w-4 h-4 text-indigo-300 animate-spin" />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold bg-indigo-950 text-indigo-300 border border-indigo-800 px-3 py-1 rounded-full">
              {totalFilteredCount} de {totalYearCount} alunos (Exercício{' '}
              {selectedAnoLetivo})
            </span>
            <button
              type="button"
              onClick={onExportPDF}
              disabled={totalFilteredCount === 0}
              className="px-2.5 py-1 text-xs font-bold rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-400/40 transition-colors cursor-pointer touch-manipulation disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
              title="Exportar a lista filtrada atual em PDF consolidado"
            >
              📄 Exportar Lista PDF
            </button>
            <button
              type="button"
              onClick={onExportExcel}
              disabled={totalFilteredCount === 0}
              className="px-2.5 py-1 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/40 transition-colors cursor-pointer touch-manipulation disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs"
              title="Exportar a lista filtrada atual em planilha Excel (.xlsx)"
            >
              📊 Exportar Excel
            </button>
          </div>
        </div>

        {totalFilteredCount === 0 ? (
          <div className="p-12 text-center text-slate-500 space-y-2">
            <Users className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="font-semibold text-slate-700">
              Nenhum aluno encontrado para estes filtros.
            </p>
          </div>
        ) : (
          <>
            <div
              className={`divide-y divide-slate-100 transition-opacity duration-150 ${
                isFilterPending ? 'opacity-70' : 'opacity-100'
              }`}
            >
              {visibleStudents.map((student) => (
                <StudentRosterCard
                  key={student.id}
                  student={student}
                  stStatus={getEffectiveStudentStatus(student)}
                  selectedAnoLetivo={selectedAnoLetivo}
                  isRematriculadoFrom2026={rematriculated2026Ids.has(student.id)}
                  isMiniMaternal={isTurmaMiniMaternal(student.turma)}
                  userCanManageStudents={userCanManageStudents}
                  activityMap={activityMap}
                  onQuickReactivate={onQuickReactivate}
                  onOpenStudentReportPDF={onOpenStudentReportPDF}
                  onOpenFichaMatriculaPDF={onOpenFichaMatriculaPDF}
                  onOpenTermoSaidaAvulsa={onOpenTermoSaidaAvulsa}
                  onOpenExtraDayModal={onOpenExtraDayModal}
                  onOpenSwapModal={onOpenSwapModal}
                  onQuickCancelExtraDay={onQuickCancelExtraDay}
                  onQuickCancelDaySwap={onQuickCancelDaySwap}
                  onOpenTransfer={onOpenTransfer}
                  onOpenEdit={onOpenEdit}
                  onOpenDelete={onOpenDelete}
                />
              ))}
            </div>

            {remainingCount > 0 && (
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-600">
                  Exibindo <strong>{visibleStudents.length}</strong> de{' '}
                  <strong>{totalFilteredCount}</strong> alunos filtrados
                </span>
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="w-full sm:w-auto px-4 py-2.5 text-xs font-extrabold text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-300 rounded-xl shadow-2xs cursor-pointer touch-manipulation flex items-center justify-center space-x-1.5 transition-colors"
                >
                  <ChevronDown className="w-4 h-4 text-indigo-600" />
                  <span>
                    Carregar mais {nextBatchCount} alunos (restam {remainingCount})
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
);

StudentRosterSection.displayName = 'StudentRosterSection';
