import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Printer,
  Sparkles,
  Search,
  CheckCircle2,
  Clock,
  RefreshCw,
  Layers,
  GraduationCap,
  FileDown,
  FileText,
  AlertCircle,
  Users,
  X,
  ArrowLeft,
  ChevronRight as ChevronRightIcon,
  Tag,
  CheckCheck,
  FolderTree,
  CalendarDays,
  Zap,
  Trash2,
  AlertTriangle,
  Loader2,
  Sun,
} from 'lucide-react';
import { ActivityItem, DayOfWeek, ScheduleBlock, SemanarioPlan, SemanarioStatus, Student, TurmaAtribuicao, TurmaType, UserProfile, WeekInfo } from '../../types';
import { doc, deleteDoc } from 'firebase/firestore';
import { db, deleteSemanarioPlanFromFirestore } from '../../firebase';
import { SemanarioCard } from './SemanarioCard';
import { SemanarioModal } from './SemanarioModal';
import {
  consumePendingSofiaScreenFilter,
  SOFIA_SCREEN_FILTER_EVENT,
  SofiaScreenFilterPayload,
} from '../../services/sofiaTools';
import {
  getCategoriesForTurma,
  getScheduleBlocksForTurma,
  generateCuratedProposal,
  generateCurriculumForTurmasAndWeek,
  getAllCategoriesAlphabetical,
  getCategoryBadgeStyle,
  cleanupInvalidTurmaPlans,
  isPlanContentFilled,
  getStartMinutes,
  parseTimeToMinutes,
  isLegoOrReforcoPlan,
  isReforcoActivity,
  getReforcoStudentsForTurmaAndDay,
  getReforcoStudentsForCard,
  normalizeKeyComponent,
  normalizeTimeKey,
  hasPlanPedagogicalContent,
  getSemanarioPlanUniqueKey,
  VACATION_BASE_SLOTS,
  VACATION_MODALITY_SUGGESTIONS,
  isDateInVacationPeriod,
  isWeekInVacationPeriod,
  getVacationWeekInfo,
  getVacationScheduleBlocksForDay,
  buildVacationSlotPlanId,
  get2027TurmasList,
  inferTurnoFromTimeSlot,
} from '../../utils/semanarioUtils';
import { sortTurmasPedagogical, getTurmaPedagogicalWeight } from '../../utils/turmaUtils';
import { getISOWeekNumber, getWeekInfo, getWeekDays, getISOWeeksCountInYear, normalizeDayOfWeek, getDayOfWeekFromDate } from '../../utils/dateUtils';
import { generateSemanarioPDFReport } from '../../utils/pdfGenerator';
import { triggerPrint, safeWindowPrint } from '../../utils/printUtils';
import { PdfViewerModal } from '../PdfViewerModal';
import {
  populateTurmasWithAI,
  buildPlanTemplatesForTurmas,
  SemanarioAiProgress,
  SemanarioAiBatchResult,
} from '../../utils/semanarioAiGenerator';
import { SemanarioBatchAiModal } from './SemanarioBatchAiModal';
import { isCoordenador, isAuxiliar, canDeleteSemanarioActivity } from '../../utils/authUtils';

/**
 * Extrai o horário de início (horaInicio) de um timeSlot como '11:20 - 11:30' ou '07:30'
 * Retorna string normalizada para ordenação como '07:30', '11:20', etc.
 */
function extractStartTime(timeSlot?: string): string {
  if (!timeSlot) return '99:99';
  const match = timeSlot.match(/(\d{1,2}:\d{2})/);
  if (match) {
    return match[1].padStart(5, '0');
  }
  return timeSlot.trim();
}

export interface SemanarioMainProps {
  plans: SemanarioPlan[];
  turmas: TurmaType[];
  students?: Student[];
  users: UserProfile[];
  currentUser: UserProfile | null;
  currentWeek: WeekInfo;
  activitiesList?: ActivityItem[];
  schedules?: ScheduleBlock[];
  quadroAtribuicoes?: TurmaAtribuicao[];
  onSavePlan: (plan: SemanarioPlan) => void;
  onDeletePlan: (planId: string) => void;
  onBatchSavePlans: (plans: SemanarioPlan[]) => void;
  onSelectWeek?: (week: WeekInfo) => void;
  onAddTurma?: (newTurmaName: string) => boolean;
}

const DAYS_OF_WEEK_CONFIG: Array<{ id: DayOfWeek; label: string; short: string }> = [
  { id: 'segunda', label: 'Segunda-feira', short: 'Seg' },
  { id: 'terca', label: 'Terça-feira', short: 'Ter' },
  { id: 'quarta', label: 'Quarta-feira', short: 'Qua' },
  { id: 'quinta', label: 'Quinta-feira', short: 'Qui' },
  { id: 'sexta', label: 'Sexta-feira', short: 'Sex' },
];

/**
 * Retorna o segmento pedagógico e estilo de badge para uma turma
 */
function getTurmaStageInfo(turmaName: string): { label: string; color: string; bg: string; border: string } {
  const weight = getTurmaPedagogicalWeight(turmaName);
  if (weight < 100) {
    return {
      label: 'Educação Infantil',
      color: 'text-amber-700',
      bg: 'bg-amber-50',
      border: 'border-amber-200',
    };
  }
  if (weight < 160) {
    return {
      label: 'Ensino Fundamental I',
      color: 'text-blue-700',
      bg: 'bg-blue-50',
      border: 'border-blue-200',
    };
  }
  return {
    label: 'Ensino Fundamental II',
    color: 'text-purple-700',
    bg: 'bg-purple-50',
    border: 'border-purple-200',
  };
}

export const SemanarioMain: React.FC<SemanarioMainProps> = ({
  plans,
  turmas,
  students = [],
  users,
  currentUser,
  currentWeek,
  activitiesList,
  schedules,
  quadroAtribuicoes,
  onSavePlan,
  onDeletePlan,
  onBatchSavePlans,
  onSelectWeek,
  onAddTurma,
}) => {
  // Sort official turmas pedagogically
  const sortedTurmas = useMemo(() => sortTurmasPedagogical(turmas), [turmas]);

  // Determines current active day of week (Monday to Friday, or Monday if on weekend)
  const getInitialDayOfWeek = (): DayOfWeek => {
    const dayNum = new Date().getDay(); // 0 is Sun, 1 is Mon, 5 is Fri, 6 is Sat
    const map: Record<number, DayOfWeek> = {
      1: 'segunda',
      2: 'terca',
      3: 'quarta',
      4: 'quinta',
      5: 'sexta',
    };
    return map[dayNum] || 'segunda';
  };

  // Navigation State: null = Overview of all turmas; string = Selected Turma Detailed View
  const [activeTurma, setActiveTurma] = useState<string | null>(null);

  // Modo Curso de Férias (13/01/2027 a 29/01/2027)
  const [manualVacationMode, setManualVacationMode] = useState<boolean>(false);
  const [previousWeekBeforeVacation, setPreviousWeekBeforeVacation] = useState<WeekInfo | null>(null);
  const isAutoVacationWeek = useMemo(() => isWeekInVacationPeriod(currentWeek), [currentWeek]);
  const isVacationMode = isAutoVacationWeek || manualVacationMode;
  const weekDaysList = useMemo(() => getWeekDays(currentWeek.startDate), [currentWeek.startDate]);

  const isDayVacationActive = (day: DayOfWeek, explicitDate?: string): boolean => {
    if (manualVacationMode) return true;
    if (!isAutoVacationWeek) return false;
    const idx = DAYS_OF_WEEK_CONFIG.findIndex((d) => d.id === day);
    const resolvedDate = explicitDate || weekDaysList[idx >= 0 ? idx : 0]?.dateStr || '';
    return isDateInVacationPeriod(resolvedDate);
  };

  // Filters State - strictly single day selection from Segunda to Sexta
  const [selectedDay, setSelectedDay] = useState<DayOfWeek>(() => getInitialDayOfWeek());
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [overviewSearchTerm, setOverviewSearchTerm] = useState<string>('');

  useEffect(() => {
    const applySofiaFilters = (filtros?: SofiaScreenFilterPayload['filtros'] | null) => {
      if (!filtros) return;
      if (typeof filtros.turma === 'string' && filtros.turma) {
        setActiveTurma(filtros.turma);
      }
      if (typeof filtros.nome === 'string') {
        setOverviewSearchTerm(filtros.nome);
        setSearchTerm(filtros.nome);
      }
      if (typeof filtros.situacao === 'string' && filtros.situacao) {
        const sit = filtros.situacao.toLowerCase();
        if (sit.includes('pend')) setSelectedStatus('pendente');
        else if (sit.includes('aprov') || sit.includes('concl')) setSelectedStatus('aprovado');
        else if (sit.includes('rascunh')) setSelectedStatus('rascunho');
        else if (sit.includes('tod')) setSelectedStatus('all');
      }
    };

    applySofiaFilters(consumePendingSofiaScreenFilter('semanario'));

    const onSofiaFilter = (evt: Event) => {
      const detail = (evt as CustomEvent<SofiaScreenFilterPayload>).detail;
      if (detail?.tab === 'semanario') {
        applySofiaFilters(detail.filtros);
        consumePendingSofiaScreenFilter('semanario');
      }
    };
    window.addEventListener(SOFIA_SCREEN_FILTER_EVENT, onSofiaFilter);
    return () => window.removeEventListener(SOFIA_SCREEN_FILTER_EVENT, onSofiaFilter);
  }, []);

  // Estado local de atividades sincronizado com o Firestore (com atualização reativa imediata via setActivities)
  const [activities, setActivities] = useState<SemanarioPlan[]>(plans);
  useEffect(() => {
    setActivities(plans);
  }, [plans]);

  // Rastreamento estrito de IDs únicos excluídos para evitar regeneração indevida de placeholders
  const [deletedActivityIds, setDeletedActivityIds] = useState<Set<string>>(() => new Set<string>());

  // Estados do Modal de Confirmação de Exclusão e Feedback Visual
  const [activityToDelete, setActivityToDelete] = useState<SemanarioPlan | null>(null);
  const [isDeletingActivity, setIsDeletingActivity] = useState<boolean>(false);
  const [deleteFeedbackMessage, setDeleteFeedbackMessage] = useState<string | null>(null);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingPlan, setEditingPlan] = useState<Partial<SemanarioPlan> | null>(null);
  const [defaultDayForModal, setDefaultDayForModal] = useState<DayOfWeek>('segunda');
  const [defaultCategoryForModal, setDefaultCategoryForModal] = useState<string | undefined>(undefined);

  // Add Turma Modal State
  const [isAddTurmaModalOpen, setIsAddTurmaModalOpen] = useState<boolean>(false);
  const [newTurmaName, setNewTurmaName] = useState<string>('');
  const [addTurmaError, setAddTurmaError] = useState<string | null>(null);
  const [addTurmaSuccess, setAddTurmaSuccess] = useState<string | null>(null);

  // AI Batch Generation Modal / Loading State
  const [isGeneratingBatchAI, setIsGeneratingBatchAI] = useState<boolean>(false);
  const [isAiBatchModalOpen, setIsAiBatchModalOpen] = useState<boolean>(false);
  const [aiProgress, setAiProgress] = useState<SemanarioAiProgress>({
    current: 0,
    total: 0,
    percent: 0,
    successCount: 0,
    failCount: 0,
  });
  const [aiSummaryMessage, setAiSummaryMessage] = useState<string | null>(null);
  const [lastGeneratedBatchPlans, setLastGeneratedBatchPlans] = useState<SemanarioPlan[]>([]);
  const [lastFailedBatchPlans, setLastFailedBatchPlans] = useState<SemanarioPlan[]>([]);
  const abortControllerRef = useRef<AbortController | null>(null);

  // PDF Preview & Print Modal State
  const [pdfPreviewState, setPdfPreviewState] = useState<{
    isOpen: boolean;
    doc?: any;
    blobUrl?: string | null;
    dataUrl?: string | null;
    filename?: string;
    title?: string;
    onDownload?: () => void;
  }>({ isOpen: false });

  // Quick Filter State for PDF Preview Modal
  const [pdfFilterTurma, setPdfFilterTurma] = useState<string>('all');
  const [pdfFilterDay, setPdfFilterDay] = useState<string>('all');

  // Add Turma Handler
  const handleAddTurmaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTurmaName.trim();
    if (!trimmed) {
      setAddTurmaError('Digite o nome da turma.');
      return;
    }
    if (turmas.some((t) => t.toLowerCase() === trimmed.toLowerCase())) {
      setAddTurmaError('Já existe uma turma cadastrada com este nome.');
      return;
    }
    if (onAddTurma) {
      const ok = onAddTurma(trimmed);
      if (ok) {
        setAddTurmaSuccess(`Turma "${trimmed}" cadastrada com sucesso!`);
        setTimeout(() => {
          setIsAddTurmaModalOpen(false);
          setNewTurmaName('');
          setAddTurmaSuccess(null);
          setAddTurmaError(null);
        }, 1000);
      } else {
        setAddTurmaError('Não foi possível cadastrar a turma.');
      }
    } else {
      setIsAddTurmaModalOpen(false);
      setNewTurmaName('');
    }
  };

  // Week Navigation
  const handlePrevWeek = () => {
    let prevWeekNo = currentWeek.weekNumber - 1;
    let year = currentWeek.year;
    if (prevWeekNo < 1) {
      year -= 1;
      prevWeekNo = getISOWeeksCountInYear(year);
    }
    const newWeek = getWeekInfo(year, prevWeekNo);
    if (onSelectWeek) onSelectWeek(newWeek);
  };

  const handleNextWeek = () => {
    let nextWeekNo = currentWeek.weekNumber + 1;
    let year = currentWeek.year;
    const maxWeeks = getISOWeeksCountInYear(year);
    if (nextWeekNo > maxWeeks) {
      nextWeekNo = 1;
      year += 1;
    }
    const newWeek = getWeekInfo(year, nextWeekNo);
    if (onSelectWeek) onSelectWeek(newWeek);
  };

  const handleCurrentWeek = () => {
    const today = new Date();
    const iso = getISOWeekNumber(today);
    const newWeek = getWeekInfo(iso.year, iso.weekNumber);
    if (onSelectWeek) onSelectWeek(newWeek);
  };

  const handleToggleVacationMode = () => {
    if (!isVacationMode) {
      setPreviousWeekBeforeVacation(currentWeek);
      setManualVacationMode(true);
      if (onSelectWeek && !isAutoVacationWeek) {
        onSelectWeek(getVacationWeekInfo(0));
        setSelectedDay('quarta'); // 13/01/2027
      }
    } else {
      setManualVacationMode(false);
      if (onSelectWeek && isAutoVacationWeek) {
        const fallback =
          previousWeekBeforeVacation ||
          (() => {
            const iso = getISOWeekNumber(new Date());
            return getWeekInfo(iso.year, iso.weekNumber);
          })();
        onSelectWeek(fallback);
      }
    }
  };

  // Filtered Plans for Current Week (Sanitized against official schedule)
  const weekPlans = useMemo(() => {
    const raw = activities.filter((p) => {
      if (!p) return false;
      if (Number(p.weekNumber) === currentWeek.weekNumber && Number(p.year) === currentWeek.year) {
        return true;
      }
      if ((!p.weekNumber || Number(p.weekNumber) === 0) && p.date) {
        return p.date >= currentWeek.startDate && p.date <= currentWeek.endDate;
      }
      return false;
    });
    return cleanupInvalidTurmaPlans(raw, schedules);
  }, [activities, currentWeek, schedules]);

  // Turmas efetivas: no Modo Curso de Férias (13/01 a 29/01/2027 ou toggle ativo), reutiliza turmas de 2027
  const vacationTurmas2027 = useMemo(
    () => get2027TurmasList(students, sortedTurmas, weekPlans),
    [students, sortedTurmas, weekPlans]
  );
  const effectiveTurmas = isVacationMode ? vacationTurmas2027 : sortedTurmas;

  useEffect(() => {
    if (activeTurma && !effectiveTurmas.some((t) => normalizeKeyComponent(t) === normalizeKeyComponent(activeTurma))) {
      setActiveTurma(null);
    }
  }, [effectiveTurmas, activeTurma]);

  // General KPI Metrics for Current Week (Apenas atividades com conteúdo salvo)
  const metrics = useMemo(() => {
    const filledPlans = weekPlans.filter(isPlanContentFilled);
    const total = filledPlans.length;
    const realizadas = filledPlans.filter((p) => p.status === 'realizada').length;
    const pendentes = filledPlans.filter((p) => p.status === 'pendente').length;
    const substituidas = filledPlans.filter((p) => p.status === 'substituida').length;
    const taxaRealizacao = total > 0 ? Math.round((realizadas / total) * 100) : 0;

    return { total, realizadas, pendentes, substituidas, taxaRealizacao };
  }, [weekPlans]);

  // Plans of the selected Turma (when in detailed view)
  const activeTurmaPlans = useMemo(() => {
    if (!activeTurma) return [];
    const normActive = normalizeKeyComponent(activeTurma);
    return weekPlans.filter(
      (p) =>
        (p.turma === activeTurma || normalizeKeyComponent(p.turma) === normActive) &&
        !deletedActivityIds.has(p.id)
    );
  }, [weekPlans, activeTurma, deletedActivityIds]);

  // Vínculo com a Grade Horária Oficial (ou Grade Base Manhã + Tarde no Modo Curso de Férias):
  // Carrega todas as atividades previstas da turma para o dia ativo,
  // preservando integralmente propostas personalizadas salvas e blocos extras adicionados.
  const activeTurmaDaySchedulePlans = useMemo(() => {
    if (!activeTurma) return [];

    const weekDays = getWeekDays(currentWeek.startDate);
    const dayIndex = DAYS_OF_WEEK_CONFIG.findIndex((d) => d.id === selectedDay);
    const dayDate = weekDays[dayIndex >= 0 ? dayIndex : 0]?.dateStr || currentWeek.startDate;
    const isActiveDayVacation =
      manualVacationMode || (isAutoVacationWeek && isDateInVacationPeriod(dayDate));

    const getResolvedDay = (p: SemanarioPlan): DayOfWeek | null =>
      normalizeDayOfWeek(p.dayOfWeek) || (p.date ? getDayOfWeekFromDate(p.date) : null);

    const usedExistingPlanIds = new Set<string>();
    const activeDayPlans = activeTurmaPlans.filter(
      (p) => getResolvedDay(p) === selectedDay && !deletedActivityIds.has(p.id)
    );

    if (isActiveDayVacation) {
      const vacationMappedPlans = VACATION_BASE_SLOTS.map((slot) => {
        const officialTimeSlot =
          slot.startTime && slot.endTime ? `${slot.startTime} - ${slot.endTime}` : '';
        const generatedId = buildVacationSlotPlanId(
          activeTurma,
          selectedDay,
          slot.slotKey,
          currentWeek.weekNumber,
          currentWeek.year
        );

        if (deletedActivityIds.has(generatedId)) {
          return null;
        }

        const normSlotTime = officialTimeSlot ? normalizeTimeKey(officialTimeSlot) : '';
        const normSlotCat = normalizeKeyComponent(slot.defaultCategory);

        const existingPlan =
          activeDayPlans.find((p) => !usedExistingPlanIds.has(p.id) && p.id === generatedId) ||
          (normSlotTime
            ? activeDayPlans.find(
                (p) =>
                  !usedExistingPlanIds.has(p.id) &&
                  p.timeSlot &&
                  normalizeTimeKey(p.timeSlot) === normSlotTime
              )
            : undefined) ||
          activeDayPlans.find(
            (p) =>
              !usedExistingPlanIds.has(p.id) &&
              normalizeKeyComponent(p.category) === normSlotCat
          );

        if (existingPlan) {
          usedExistingPlanIds.add(existingPlan.id);
          return {
            ...existingPlan,
            dayOfWeek: selectedDay,
            timeSlot: (existingPlan.timeSlot || '').trim(),
            turno: existingPlan.turno || slot.turno,
            isCursoFerias: true,
            title: existingPlan.title || (existingPlan as any).proposta || '',
            development: existingPlan.development || (existingPlan as any).descricao || '',
            objectives: existingPlan.objectives || (existingPlan as any).conteudo || '',
            status: existingPlan.status || 'pendente',
          };
        }

        const newVacationPlan: SemanarioPlan = {
          id: generatedId,
          turma: activeTurma as TurmaType,
          weekNumber: currentWeek.weekNumber,
          year: currentWeek.year,
          date: dayDate,
          dayOfWeek: selectedDay,
          timeSlot: officialTimeSlot,
          turno: slot.turno,
          isCursoFerias: true,
          category: slot.defaultCategory,
          title: '',
          objectives: '',
          development: '',
          materials: '',
          teacherName: 'Aguardando preenchimento',
          status: 'pendente',
          photos: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...({
            descricao: '',
            conteudo: '',
            proposta: '',
            isSavedByUser: false,
            hasSavedContent: false,
            isPlaceholder: true,
          } as any),
        };

        return newVacationPlan;
      }).filter((p): p is SemanarioPlan => p !== null);

      const extraPlans = activeDayPlans
        .filter((p) => !usedExistingPlanIds.has(p.id))
        .map((p) => ({
          ...p,
          timeSlot: (p.timeSlot || '').trim(),
          turno:
            p.turno ||
            (p.id?.includes('_tarde_')
              ? 'tarde'
              : p.timeSlot && p.timeSlot.trim()
              ? inferTurnoFromTimeSlot(p.timeSlot)
              : 'manha'),
          isCursoFerias: true,
        }));

      return [...vacationMappedPlans, ...extraPlans];
    }

    // Blocos oficiais da Grade Horária Regular para a turma e o dia selecionado (ordenados por horário)
    const officialBlocks = getScheduleBlocksForTurma(activeTurma, selectedDay, schedules);

    // Passo 1: correspondência estrita por ID ou categoria + horário exato
    const firstPassMatches: Array<SemanarioPlan | null> = officialBlocks.map((block) => {
      if (deletedActivityIds.has(block.id)) return null;
      const officialTimeSlot = `${block.startTime} - ${block.endTime}`;
      const safeTurmaId = activeTurma.replace(/\s+/g, '_').toLowerCase();
      const safeCatId = (block.activityId || '').replace(/\s+/g, '_').toLowerCase();
      const safeTime = (block.startTime || '').replace(':', '');
      const generatedId = `plan_sched_${safeTurmaId}_${selectedDay}_${safeCatId}_${safeTime}_w${currentWeek.weekNumber}_${currentWeek.year}`;

      if (deletedActivityIds.has(generatedId)) {
        return null;
      }

      const normBlockCat = normalizeKeyComponent(block.activityId);
      const normOfficialTime = normalizeTimeKey(officialTimeSlot);

      const exactMatch = activeDayPlans.find((p) => {
        if (usedExistingPlanIds.has(p.id)) return false;
        if (p.id === generatedId || p.id === block.id) return true;
        if (p.id && p.id.includes(block.id)) return true;

        const sameCat = normalizeKeyComponent(p.category) === normBlockCat;
        if (!sameCat) return false;

        if (p.id && p.id.includes(safeCatId) && p.id.includes(safeTime)) return true;
        if (p.timeSlot && normalizeTimeKey(p.timeSlot) === normOfficialTime) {
          return true;
        }
        return false;
      });

      if (exactMatch) {
        usedExistingPlanIds.add(exactMatch.id);
        return exactMatch;
      }
      return null;
    });

    // Passo 2: para blocos ainda sem correspondência (ex.: ajuste de horário na grade),
    // reaproveita plano já salvo da mesma categoria/dia ainda não utilizado
    const officialMappedPlans = officialBlocks
      .filter((block) => !deletedActivityIds.has(block.id))
      .map((block, idx) => {
        const officialTimeSlot = `${block.startTime} - ${block.endTime}`;
        const safeTurmaId = activeTurma.replace(/\s+/g, '_').toLowerCase();
        const safeCatId = (block.activityId || '').replace(/\s+/g, '_').toLowerCase();
        const safeTime = (block.startTime || '').replace(':', '');
        const generatedId = `plan_sched_${safeTurmaId}_${selectedDay}_${safeCatId}_${safeTime}_w${currentWeek.weekNumber}_${currentWeek.year}`;

        if (deletedActivityIds.has(generatedId)) {
          return null;
        }

        let existingPlan = firstPassMatches[idx] || undefined;
        if (!existingPlan) {
          const normBlockCat = normalizeKeyComponent(block.activityId);
          const fallbackMatch = activeDayPlans.find(
            (p) =>
              !usedExistingPlanIds.has(p.id) &&
              normalizeKeyComponent(p.category) === normBlockCat &&
              hasPlanPedagogicalContent(p)
          );
          if (fallbackMatch) {
            usedExistingPlanIds.add(fallbackMatch.id);
            existingPlan = fallbackMatch;
          }
        }

        if (existingPlan) {
          return {
            ...existingPlan,
            dayOfWeek: selectedDay,
            timeSlot: existingPlan.timeSlot || officialTimeSlot,
            title: existingPlan.title || (existingPlan as any).proposta || '',
            development: existingPlan.development || (existingPlan as any).descricao || '',
            objectives: existingPlan.objectives || (existingPlan as any).conteudo || '',
            status: existingPlan.status || 'pendente',
          };
        }

        // Bloco padrão da grade horária oficial aguardando preenchimento pedagógico
        const newPlan: SemanarioPlan = {
          id: generatedId,
          turma: activeTurma as TurmaType,
          weekNumber: currentWeek.weekNumber,
          year: currentWeek.year,
          date: dayDate,
          dayOfWeek: selectedDay,
          timeSlot: officialTimeSlot,
          category: block.activityId,
          title: '',
          objectives: '',
          development: '',
          materials: '',
          teacherName: 'Aguardando preenchimento',
          status: 'pendente',
          photos: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...({
            descricao: '',
            conteudo: '',
            proposta: '',
            isSavedByUser: false,
            hasSavedContent: false,
            isPlaceholder: true,
          } as any),
        };

        return newPlan;
      })
      .filter((p): p is SemanarioPlan => p !== null);

    // Planos adicionais cadastrados pelo usuário para o dia que não coincidem com os blocos oficiais
    const extraPlans = activeDayPlans.filter(
      (p) => !usedExistingPlanIds.has(p.id)
    );

    return [...officialMappedPlans, ...extraPlans];
  }, [activeTurma, selectedDay, schedules, activeTurmaPlans, currentWeek, deletedActivityIds, manualVacationMode, isAutoVacationWeek]);

  // Filtered and Chronologically Sorted Plans inside selected Turma and selected Day
  const filteredActiveTurmaPlans = useMemo(() => {
    if (!activeTurma) return [];
    const list = activeTurmaDaySchedulePlans.filter((p) => {
      if (selectedCategory !== 'all' && p.category.toLowerCase() !== selectedCategory.toLowerCase()) return false;
      if (selectedStatus !== 'all' && p.status !== selectedStatus) return false;

      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const matchTitle = (p.title || '').toLowerCase().includes(query);
        const matchCategory = (p.category || '').toLowerCase().includes(query);
        const matchTurma = (p.turma || '').toLowerCase().includes(query);
        const matchTheme = (p.weekTheme || '').toLowerCase().includes(query);
        const matchAdi = (p.adiResponsible || '').toLowerCase().includes(query);
        const matchMonitors = (p.monitors || '').toLowerCase().includes(query);
        const matchObjectives = (p.objectives || '').toLowerCase().includes(query);
        const matchDevelopment = (p.development || '').toLowerCase().includes(query);
        const matchTeacher = (p.teacherName || '').toLowerCase().includes(query);
        const matchMaterials = (p.materials || '').toLowerCase().includes(query);
        const matchTime = (p.timeSlot || '').toLowerCase().includes(query);
        if (
          !matchTitle &&
          !matchCategory &&
          !matchTurma &&
          !matchTheme &&
          !matchAdi &&
          !matchMonitors &&
          !matchObjectives &&
          !matchDevelopment &&
          !matchTeacher &&
          !matchMaterials &&
          !matchTime
        ) {
          return false;
        }
      }

      return true;
    });

    // Ordenação estritamente cronológica pelo horário de início em minutos absolutos (Time-Based Parsing)
    return [...list].sort((a, b) => {
      const minA = getStartMinutes(a);
      const minB = getStartMinutes(b);
      if (minA !== minB) return minA - minB;
      return (a.category || '').localeCompare(b.category || '', 'pt-BR');
    });
  }, [activeTurmaDaySchedulePlans, activeTurma, selectedCategory, selectedStatus, searchTerm]);

  // Allowed categories for active turma - strictly from official Grade Horária for selected day
  const activeTurmaDayCategories = useMemo(() => {
    if (!activeTurma) return [];
    const cats = Array.from(new Set(activeTurmaDaySchedulePlans.map((p) => p.category)));
    return cats.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [activeTurma, activeTurmaDaySchedulePlans]);

  // Allowed categories for active turma across the whole week (for filter options)
  const activeTurmaAllowedCategories = useMemo(() => {
    if (!activeTurma) return [];
    if (isVacationMode) {
      const merged = new Set<string>([
        ...VACATION_BASE_SLOTS.map((s) => s.defaultCategory),
        ...VACATION_MODALITY_SUGGESTIONS,
        ...activeTurmaPlans.map((p) => (p.category || '').trim()).filter(Boolean),
        ...activeTurmaDayCategories,
      ]);
      return Array.from(merged).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    }
    return getCategoriesForTurma(activeTurma, schedules, activitiesList);
  }, [activeTurma, schedules, activitiesList, isVacationMode, activeTurmaPlans, activeTurmaDayCategories]);

  // Handlers for Plan CRUD
  const handleCreateNewPlan = (
    day?: DayOfWeek,
    category?: string,
    prefillTurma?: string,
    options?: { turno?: 'manha' | 'tarde'; timeSlot?: string }
  ) => {
    const targetTurma = prefillTurma || activeTurma || effectiveTurmas[0] || '1º Ano Azul';
    const targetDay = day || selectedDay;
    const dayIdx = DAYS_OF_WEEK_CONFIG.findIndex((d) => d.id === targetDay);
    const dayDate = weekDaysList[dayIdx >= 0 ? dayIdx : 0]?.dateStr || currentWeek.startDate;
    const vacDay = isDayVacationActive(targetDay, dayDate);
    const defaultShift = options?.turno || (vacDay ? 'manha' : undefined);
    const defaultTime =
      options?.timeSlot !== undefined
        ? options.timeSlot
        : vacDay
        ? ''
        : undefined;

    setEditingPlan({
      turma: targetTurma as TurmaType,
      date: dayDate,
      category: category || undefined,
      ...(defaultTime !== undefined ? { timeSlot: defaultTime } : {}),
      ...(defaultShift ? { turno: defaultShift } : {}),
      ...(vacDay ? { isCursoFerias: true } : {}),
    });
    setDefaultDayForModal(targetDay);
    setDefaultCategoryForModal(category);
    setIsModalOpen(true);
  };

  const handleEditPlan = (plan: SemanarioPlan) => {
    setEditingPlan(plan);
    setDefaultDayForModal(plan.dayOfWeek);
    setDefaultCategoryForModal(plan.category);
    setIsModalOpen(true);
  };

  const handleDuplicatePlan = (plan: SemanarioPlan) => {
    const duplicated: SemanarioPlan = {
      ...plan,
      id: `plan_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title: `${plan.title} (Cópia)`,
      status: 'pendente',
      photos: undefined,
      substitutionReason: undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    onSavePlan(duplicated);
  };

  // Tratamento do clique de exclusão com interceptação e modal de confirmação
  const handleRequestDeleteActivity = (activityId: string, plan?: SemanarioPlan) => {
    const target = plan || activities.find((a) => a.id === activityId) || plans.find((p) => p.id === activityId);
    if (target) {
      setActivityToDelete(target);
    } else {
      setActivityToDelete({
        id: activityId,
        turma: (activeTurma || '') as TurmaType,
        title: 'Atividade',
        category: 'Atividade',
      } as SemanarioPlan);
    }
  };

  // Exclusão estrita por ID único no Firestore e atualização imediata do estado local (setActivities)
  const handleDeleteActivity = async (activityId: string) => {
    if (!activityId) return;
    try {
      setIsDeletingActivity(true);

      // 1. Exclusão estrita por ID único do registro no Firestore via deleteDoc
      try {
        const docRef = doc(db, 'semanarioPlans', activityId);
        await deleteDoc(docRef);
      } catch (fsErr) {
        console.warn('Tentando fallback de exclusão Firestore:', fsErr);
        await deleteSemanarioPlanFromFirestore(activityId);
      }

      // 2. Atualiza imediatamente o estado local (setActivities)
      setActivities((prev) => prev.filter((act) => act.id !== activityId));
      setDeletedActivityIds((prev) => new Set([...prev, activityId]));

      // 3. Notifica o handler de sincronização global (App.tsx)
      if (onDeletePlan) {
        onDeletePlan(activityId);
      }

      // 4. Feedback visual 'Atividade removida com sucesso'
      setDeleteFeedbackMessage('Atividade removida com sucesso');
      setTimeout(() => {
        setDeleteFeedbackMessage(null);
      }, 4000);

      // Fecha o modal de confirmação
      setActivityToDelete(null);
    } catch (error) {
      console.error('Erro ao excluir atividade do semanário:', error);
      // Fallback: garante atualização reativa local e feedback visual
      setActivities((prev) => prev.filter((act) => act.id !== activityId));
      setDeletedActivityIds((prev) => new Set([...prev, activityId]));
      if (onDeletePlan) {
        onDeletePlan(activityId);
      }
      setDeleteFeedbackMessage('Atividade removida com sucesso');
      setTimeout(() => {
        setDeleteFeedbackMessage(null);
      }, 4000);
      setActivityToDelete(null);
    } finally {
      setIsDeletingActivity(false);
    }
  };

  const handleStatusChange = (planId: string, newStatus: SemanarioStatus, reason?: string) => {
    const cardPlan = activeTurmaDaySchedulePlans.find((p) => p.id === planId);
    let target =
      plans.find((p) => p.id === planId) ||
      activities.find((p) => p.id === planId);
    if (!target && cardPlan) {
      const cardKey = getSemanarioPlanUniqueKey(cardPlan);
      target =
        plans.find((p) => getSemanarioPlanUniqueKey(p) === cardKey) ||
        cardPlan;
    }
    if (!target) return;

    const hasContent = hasPlanPedagogicalContent(target);
    const updated: SemanarioPlan = {
      ...target,
      status: newStatus,
      instructorId: currentUser?.id || currentUser?.uid || target.instructorId,
      instructorName: currentUser?.name || target.instructorName,
      substitutionReason: newStatus === 'substituida' ? reason || target.substitutionReason : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name,
      // Garante que uma troca rápida de status sem texto carregado jamais apague descrições existentes na nuvem
      ...(!hasContent ? ({ statusOnlyUpdate: true } as any) : {}),
    };
    onSavePlan(updated);
  };

  const handleRegenerateWithAI = (plan: SemanarioPlan) => {
    setEditingPlan(plan);
    setIsModalOpen(true);
  };

  // Batch AI Generator: Automatically fills unfilled official schedule slots without overwriting existing team descriptions
  const handleBatchGenerateAIWeek = (turmaOverride?: string) => {
    if (!isCoordenador(currentUser)) {
      alert('Acesso restrito: Apenas a Coordenação pode gerar propostas com inteligência artificial.');
      return;
    }

    const targetTurma = turmaOverride || activeTurma || effectiveTurmas[0] || '1º Ano Azul';
    const filledKeys = new Set(
      weekPlans.filter(isPlanContentFilled).map((p) => getSemanarioPlanUniqueKey(p))
    );

    const weekDays = getWeekDays(currentWeek.startDate);
    const pendingSlots: SemanarioPlan[] = [];

    DAYS_OF_WEEK_CONFIG.forEach((day, dayIndex) => {
      const dayDate = weekDays[dayIndex]?.dateStr || currentWeek.startDate;
      const vacDay = isDayVacationActive(day.id, dayDate);
      const scheduledBlocks = vacDay
        ? getVacationScheduleBlocksForDay(targetTurma, day.id)
        : getScheduleBlocksForTurma(targetTurma, day.id, schedules);

      scheduledBlocks.forEach((block, blockIdx) => {
        const vacSlot = vacDay ? VACATION_BASE_SLOTS[blockIdx] : undefined;
        const candidate: SemanarioPlan = {
          id: vacDay && vacSlot
            ? buildVacationSlotPlanId(targetTurma, day.id, vacSlot.slotKey, currentWeek.weekNumber, currentWeek.year)
            : `plan_sched_${targetTurma.replace(/\s+/g, '_').toLowerCase()}_${day.id}_${(block.activityId || '').replace(/\s+/g, '_').toLowerCase()}_${(block.startTime || '').replace(':', '')}_w${currentWeek.weekNumber}_${currentWeek.year}`,
          turma: targetTurma,
          weekNumber: currentWeek.weekNumber,
          year: currentWeek.year,
          date: dayDate,
          dayOfWeek: day.id,
          timeSlot: block.startTime && block.endTime ? `${block.startTime} - ${block.endTime}` : '',
          ...(vacDay && vacSlot ? { turno: vacSlot.turno, isCursoFerias: true } : {}),
          category: block.activityId,
          title: '',
          development: '',
          teacherName: currentUser?.name || 'Monitora / ADI do Integral',
          status: 'pendente',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        if (!filledKeys.has(getSemanarioPlanUniqueKey(candidate))) {
          const prop = generateCuratedProposal(targetTurma, block.activityId);
          pendingSlots.push({
            ...candidate,
            title: prop.title,
            objectives: prop.objectives,
            development: prop.development,
            materials: prop.materials,
            ...({
              descricao: prop.development,
              proposta: prop.title,
              conteudo: prop.objectives,
              isSavedByUser: true,
              hasSavedContent: true,
              isPlaceholder: false,
            } as any),
          });
        }
      });
    });

    if (pendingSlots.length === 0) {
      alert(`Todas as atividades da turma "${targetTurma}" na ${currentWeek.label} já possuem propostas preenchidas e preservadas.`);
      return;
    }

    const confirmMsg = `Deseja preencher automaticamente os ${pendingSlots.length} horários em aberto da turma "${targetTurma}" na ${currentWeek.label}? As propostas já preenchidas serão preservadas.`;
    if (!window.confirm(confirmMsg)) return;

    setIsGeneratingBatchAI(true);
    onBatchSavePlans(pendingSlots);
    setTimeout(() => {
      setIsGeneratingBatchAI(false);
    }, 500);
  };

  // Handler to populate unfilled slots across official turmas com IA real (Gemini 2.5) preservando atividades já preenchidas
  const handlePopulateAllTurmasWeek = async () => {
    if (!isCoordenador(currentUser)) {
      alert('Acesso restrito: Apenas a Coordenação pode gerar propostas com inteligência artificial.');
      return;
    }

    if (isGeneratingBatchAI) return;

    const filledKeys = new Set(
      weekPlans.filter(isPlanContentFilled).map((p) => getSemanarioPlanUniqueKey(p))
    );
    const allTemplates = buildPlanTemplatesForTurmas(effectiveTurmas, currentWeek, schedules, activitiesList, manualVacationMode);
    const pendingTemplates = allTemplates.filter(
      (tpl) => !filledKeys.has(getSemanarioPlanUniqueKey(tpl))
    );

    if (pendingTemplates.length === 0) {
      alert(`Todas as ${effectiveTurmas.length} turmas na ${currentWeek.label} já estão com todas as atividades preenchidas e preservadas.`);
      return;
    }

    const skippedCount = allTemplates.length - pendingTemplates.length;
    const confirmMsg =
      `ATENÇÃO - GERAÇÃO EM LOTE COM IA (GEMINI)\n\n` +
      `Isso vai gerar ${pendingTemplates.length} propostas pedagógicas pendentes (para as turmas na ${currentWeek.label})` +
      (skippedCount > 0 ? `, preservando intactas as ${skippedCount} atividades já preenchidas.` : '.') +
      `\n\n• Se a cota de IA estiver esgotada, o sistema aplicará o modelo pedagógico padrão curado.\n` +
      `• Você poderá acompanhar o progresso em tempo real no painel.\n\n` +
      `Deseja iniciar o processo agora?`;

    if (!window.confirm(confirmMsg)) return;

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setIsGeneratingBatchAI(true);
    setIsAiBatchModalOpen(true);
    setAiSummaryMessage(null);
    setLastFailedBatchPlans([]);

    try {
      const result: SemanarioAiBatchResult = await populateTurmasWithAI(
        effectiveTurmas,
        currentWeek,
        schedules,
        activitiesList,
        {
          concurrency: 4,
          plansToProcess: pendingTemplates,
          abortSignal: abortController.signal,
          currentUser,
          isVacationOverride: manualVacationMode,
          onProgress: (prog) => {
            setAiProgress(prog);
          },
        }
      );

      setLastGeneratedBatchPlans(result.plans);
      setLastFailedBatchPlans(result.failedPlans);

      // Salva os planos no Firestore / estado principal sem sobrescrever o que já estava preenchido
      onBatchSavePlans(result.plans);

      if (result.wasAborted) {
        setAiSummaryMessage(
          `Geração interrompida pelo usuário. Foram salvos ${result.plans.length} planos (${result.successCount} gerados com Gemini, ${result.failCount} com fallback curado).`
        );
      } else if (result.failCount === 0) {
        setAiSummaryMessage(
          `Parabéns! Todos os ${result.total} planos em aberto foram gerados com sucesso pelo Gemini, preservando os lançamentos anteriores.`
        );
      } else {
        setAiSummaryMessage(
          `Processo concluído: ${result.successCount} planos gerados com Gemini e ${result.failCount} preenchidos com o modelo curado de salvaguarda.`
        );
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setAiSummaryMessage(`Erro durante a geração em lote: ${err.message || 'Falha de conexão'}`);
      }
    } finally {
      setIsGeneratingBatchAI(false);
    }
  };

  // Handler to populate unfilled slots of a single turma com IA real (Gemini) preservando atividades já preenchidas
  const handlePopulateSingleTurmaWeek = async (turmaName: string) => {
    if (!isCoordenador(currentUser)) {
      alert('Acesso restrito: Apenas a Coordenação pode gerar propostas com inteligência artificial.');
      return;
    }

    const target = turmaName || activeTurma || effectiveTurmas[0];
    if (isGeneratingBatchAI || !target) return;

    const filledKeys = new Set(
      weekPlans.filter(isPlanContentFilled).map((p) => getSemanarioPlanUniqueKey(p))
    );
    const turmaTemplates = buildPlanTemplatesForTurmas([target], currentWeek, schedules, activitiesList, manualVacationMode);
    const pendingTemplates = turmaTemplates.filter(
      (tpl) => !filledKeys.has(getSemanarioPlanUniqueKey(tpl))
    );

    if (pendingTemplates.length === 0) {
      alert(`Todas as atividades da turma "${target}" na ${currentWeek.label} já possuem conteúdo preenchido e preservado.`);
      return;
    }

    const confirmMsg = `Deseja preencher os ${pendingTemplates.length} horários em aberto da turma "${target}" com IA (Gemini) na ${currentWeek.label}? As descrições já registradas serão mantidas.`;
    if (!window.confirm(confirmMsg)) return;

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setIsGeneratingBatchAI(true);
    setIsAiBatchModalOpen(true);
    setAiSummaryMessage(null);
    setLastFailedBatchPlans([]);

    try {
      const result: SemanarioAiBatchResult = await populateTurmasWithAI(
        [target],
        currentWeek,
        schedules,
        activitiesList,
        {
          concurrency: 3,
          plansToProcess: pendingTemplates,
          abortSignal: abortController.signal,
          currentUser,
          isVacationOverride: manualVacationMode,
          onProgress: (prog) => {
            setAiProgress(prog);
          },
        }
      );

      setLastGeneratedBatchPlans(result.plans);
      setLastFailedBatchPlans(result.failedPlans);
      onBatchSavePlans(result.plans);

      if (result.wasAborted) {
        setAiSummaryMessage(`Geração interrompida. Foram salvos ${result.plans.length} planos.`);
      } else if (result.failCount === 0) {
        setAiSummaryMessage(
          `Sucesso! Todos os ${result.total} planos em aberto da turma "${target}" foram gerados com IA oficial.`
        );
      } else {
        setAiSummaryMessage(
          `Concluído: ${result.successCount} gerados com Gemini e ${result.failCount} com modelo curado.`
        );
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setAiSummaryMessage(`Erro: ${err.message || 'Falha de conexão'}`);
      }
    } finally {
      setIsGeneratingBatchAI(false);
    }
  };

  // Permite reprocessar apenas os planos que recorreram ao fallback
  const handleRetryFailedBatchPlans = async () => {
    if (!isCoordenador(currentUser)) return;
    if (lastFailedBatchPlans.length === 0 || isGeneratingBatchAI) return;

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    setIsGeneratingBatchAI(true);
    setAiSummaryMessage(null);

    try {
      const result: SemanarioAiBatchResult = await populateTurmasWithAI(
        [],
        currentWeek,
        schedules,
        activitiesList,
        {
          concurrency: 3,
          plansToProcess: lastFailedBatchPlans,
          abortSignal: abortController.signal,
          currentUser,
          onProgress: (prog) => {
            setAiProgress(prog);
          },
        }
      );

      // Atualiza os planos salvos
      onBatchSavePlans(result.plans);
      setLastFailedBatchPlans(result.failedPlans);

      if (result.failCount === 0) {
        setAiSummaryMessage(
          `Excelente! Todas as ${result.total} propostas pendentes foram regeneradas com sucesso pelo Gemini!`
        );
      } else {
        setAiSummaryMessage(
          `Nova tentativa concluída: ${result.successCount} recuperadas com sucesso e ${result.failCount} ainda com fallback.`
        );
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setAiSummaryMessage(`Erro ao tentar novamente: ${err.message}`);
      }
    } finally {
      setIsGeneratingBatchAI(false);
    }
  };

  const handleCancelAiBatch = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsGeneratingBatchAI(false);
  };

  // PDF Export & Preview Modal with dynamic turma and day filters
  const handleExportPDF = (turmaFilter?: string, dayFilter?: string) => {
    const targetTurma = turmaFilter !== undefined ? turmaFilter : (activeTurma || 'all');
    const targetDay = dayFilter !== undefined ? dayFilter : 'all';

    setPdfFilterTurma(targetTurma);
    setPdfFilterDay(targetDay);

    const plansToExport = targetTurma && targetTurma !== 'all'
      ? weekPlans.filter((p) => normalizeKeyComponent(p.turma) === normalizeKeyComponent(targetTurma))
      : weekPlans;

    const result = generateSemanarioPDFReport(
      plansToExport,
      currentWeek,
      targetTurma,
      targetDay,
      currentUser,
      false,
      effectiveTurmas,
      students,
      schedules
    );

    const isAll = targetTurma === 'all';
    const dayLabels: Record<string, string> = {
      segunda: 'Segunda-feira',
      terca: 'Terça-feira',
      quarta: 'Quarta-feira',
      quinta: 'Quinta-feira',
      sexta: 'Sexta-feira',
    };
    const dayText = targetDay !== 'all' ? ` — ${dayLabels[targetDay] || targetDay}` : ' — Semana Completa';

    setPdfPreviewState({
      isOpen: true,
      doc: result.doc,
      blobUrl: result.blobUrl,
      dataUrl: result.dataUrl || result.dataUri,
      filename: result.filename,
      title: `Semanário de Atividades • Semana ${currentWeek.weekNumber} (${isAll ? 'Todas as Turmas' : targetTurma}${dayText})`,
      onDownload: result.download,
    });
  };

  // Seletor rápido no topo da Pré-Visualização Oficial do PDF
  const pdfModalToolbar = (
    <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 text-xs">
      {/* 1. Seleção Rápida de Turma */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
          <GraduationCap className="w-3.5 h-3.5 text-indigo-400" />
          <span>Turma:</span>
        </span>

        {/* [ Todas as Turmas (PDF Geral) ] */}
        <button
          type="button"
          onClick={() => handleExportPDF('all', pdfFilterDay)}
          className={`px-3 py-1.5 rounded-xl font-extrabold text-xs transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs ${
            pdfFilterTurma === 'all'
              ? 'bg-indigo-600 text-white shadow-indigo-600/30 ring-2 ring-indigo-400/50'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
          }`}
          title="Relatório Consolidado de Todas as Turmas (com quebra de página por turma)"
        >
          <Users className="w-3.5 h-3.5" />
          <span>Todas as Turmas (PDF Geral)</span>
        </button>

        {/* [ Turma Atual ] */}
        {activeTurma && (
          <button
            type="button"
            onClick={() => handleExportPDF(activeTurma, pdfFilterDay)}
            className={`px-3 py-1.5 rounded-xl font-extrabold text-xs transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs ${
              pdfFilterTurma === activeTurma
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/30 ring-2 ring-amber-400/50'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
            }`}
            title={`Exportar apenas a Turma Atual: ${activeTurma}`}
          >
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Turma Atual ({activeTurma})</span>
          </button>
        )}

        {/* Seletor dropdown para alternar qualquer turma */}
        <div className="relative">
          <select
            value={pdfFilterTurma}
            onChange={(e) => handleExportPDF(e.target.value, pdfFilterDay)}
            className="px-2.5 py-1.5 bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
            title="Escolher turma para o PDF"
          >
            <option value="all">Todas as Turmas</option>
            {effectiveTurmas.map((t, tIdx) => (
              <option key={`${t}-${tIdx}`} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 2. Filtro de Dia: Segunda a Sexta */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 flex items-center gap-1 mr-1">
          <Calendar className="w-3.5 h-3.5 text-amber-400" />
          <span>Filtro de Dia:</span>
        </span>

        {/* Semana Completa */}
        <button
          type="button"
          onClick={() => handleExportPDF(pdfFilterTurma, 'all')}
          className={`px-3 py-1.5 rounded-xl font-bold text-xs transition-all cursor-pointer shadow-xs ${
            pdfFilterDay === 'all'
              ? 'bg-emerald-600 text-white font-extrabold ring-2 ring-emerald-400/50'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
          }`}
          title="Compilação Semanal (Segunda a Sexta)"
        >
          Semana Completa
        </button>

        {/* Dias de Segunda a Sexta */}
        {DAYS_OF_WEEK_CONFIG.map((d) => (
          <button
            key={d.id}
            type="button"
            onClick={() => handleExportPDF(pdfFilterTurma, d.id)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-xs ${
              pdfFilterDay === d.id
                ? 'bg-amber-500 text-slate-950 font-black ring-2 ring-amber-400/50'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700 border border-slate-700'
            }`}
            title={`Filtrar apenas ${d.label}`}
          >
            {d.short}
          </button>
        ))}
      </div>
    </div>
  );

  // Direct Print immediately via CSS @media print and same window
  const handlePrint = () => {
    safeWindowPrint('semanario-printable-area', `Semanário de Atividades — ${currentWeek.label} (${activeTurma || 'Geral'})`);
  };

  // All active categories list for filter dropdown (sorted alphabetically)
  const filterCategories = useMemo(() => {
    return getAllCategoriesAlphabetical(activitiesList);
  }, [activitiesList]);

  // Turmas filtered by overview search term
  const displayedTurmas = useMemo(() => {
    if (!overviewSearchTerm.trim()) return effectiveTurmas;
    const q = overviewSearchTerm.toLowerCase();
    return effectiveTurmas.filter((t) => t.toLowerCase().includes(q));
  }, [effectiveTurmas, overviewSearchTerm]);

  return (
    <div className="space-y-6">
      {/* Top Banner / Navigation & Actions */}
      <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-xl border border-slate-800 relative overflow-hidden">
        <div className="absolute -right-10 -bottom-10 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -left-10 -top-10 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div>
            {activeTurma && (
              <div className="flex items-center space-x-2.5 mb-1.5">
                <span className="text-[11px] font-bold text-slate-300 bg-slate-800 px-2 py-0.5 rounded-md border border-slate-700">
                  {activeTurma}
                </span>
              </div>
            )}
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight flex items-center gap-3">
              <span>Registro de Atividades</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              {activeTurma
                ? `Planejamento e acompanhamento das atividades da Turma ${activeTurma}`
                : 'Selecione uma turma para visualizar e gerenciar o planejamento semanal'}
            </p>
          </div>

          {/* Quick Actions in Banner */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0 print:hidden no-print">
            {activeTurma ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTurma(null)}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 rounded-xl text-xs font-extrabold shadow-sm transition-all flex items-center space-x-2 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4 text-amber-400" />
                  <span>Voltar para Turmas</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCreateNewPlan()}
                  className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold shadow-lg transition-all flex items-center space-x-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nova Proposta</span>
                </button>

                {/* PDF do Dia (Turma Selecionada) */}
                <button
                  type="button"
                  onClick={() => handleExportPDF(activeTurma, selectedDay)}
                  className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 hover:border-amber-500/50 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs"
                  title={`Exportar PDF de ${DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label || selectedDay} da turma ${activeTurma}`}
                >
                  <FileText className="w-4 h-4 text-amber-400" />
                  <span>PDF do Dia</span>
                </button>

                {/* PDF da Semana (Turma Selecionada) */}
                <button
                  type="button"
                  onClick={() => handleExportPDF(activeTurma, 'all')}
                  className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-indigo-200 border border-slate-700 hover:border-indigo-500/50 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs"
                  title={`Exportar PDF da Semana Completa (Segunda a Sexta) da turma ${activeTurma}`}
                >
                  <FileDown className="w-4 h-4 text-indigo-400" />
                  <span>PDF da Semana</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAddTurmaError(null);
                    setAddTurmaSuccess(null);
                    setNewTurmaName('');
                    setIsAddTurmaModalOpen(true);
                  }}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-extrabold shadow-lg transition-all flex items-center space-x-2 cursor-pointer"
                  title="Cadastrar Nova Turma"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nova Turma</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCreateNewPlan()}
                  className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold shadow-lg transition-all flex items-center space-x-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nova Proposta</span>
                </button>

                {/* PDF Geral da Semana (Todas as Turmas) */}
                <button
                  type="button"
                  onClick={() => handleExportPDF('all', 'all')}
                  className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-indigo-200 border border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs"
                  title="Exportar PDF Oficial da Semana de Todas as Turmas (com quebra de página por turma)"
                >
                  <FileDown className="w-4 h-4 text-indigo-400" />
                  <span>PDF Geral (Semana)</span>
                </button>

                {/* PDF Geral do Dia (Todas as Turmas) */}
                <button
                  type="button"
                  onClick={() => handleExportPDF('all', selectedDay)}
                  className="px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs"
                  title={`Exportar PDF de Todas as Turmas para ${DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label || selectedDay}`}
                >
                  <FileText className="w-4 h-4 text-amber-400" />
                  <span>PDF Geral (Dia)</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer"
              title="Imprimir visualização"
            >
              <Printer className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Week Navigator Bar & Curso de Férias Toggle */}
        <div className="mt-6 pt-5 border-t border-slate-800 flex flex-col gap-3.5 print:hidden no-print">
          <div className="flex flex-col lg:flex-row items-center justify-between gap-3">
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2">
              <button
                type="button"
                onClick={handlePrevWeek}
                className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors cursor-pointer"
                title="Semana Anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="px-4 py-1.5 bg-slate-800 border border-slate-700 rounded-xl flex items-center space-x-2 text-xs font-bold text-white tabular-nums">
                <Calendar className="w-4 h-4 text-amber-400" />
                <span>{currentWeek.label}</span>
              </div>

              <button
                type="button"
                onClick={handleNextWeek}
                className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors cursor-pointer"
                title="Próxima Semana"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleCurrentWeek}
                className="px-3 py-1.5 bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Semana Atual
              </button>

              <button
                type="button"
                onClick={handleToggleVacationMode}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-all flex items-center space-x-1.5 cursor-pointer border shadow-xs ${
                  isVacationMode
                    ? 'bg-amber-400 text-slate-950 border-amber-300 ring-2 ring-amber-400/40'
                    : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-500/40'
                }`}
                title="Ativar/desativar Modo Curso de Férias (13/01 a 29/01/2027) com grade Manhã + Tarde e turmas 2027"
              >
                <Sun className="w-3.5 h-3.5 shrink-0" />
                <span>☀️ Curso de Férias (13/01 a 29/01/2027)</span>
              </button>
            </div>

            {/* Quick KPI stats in header */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs">
              <div className="flex items-center space-x-1.5 px-3 py-1 bg-slate-800/80 rounded-xl border border-slate-700 tabular-nums">
                <span className="text-slate-400">Total Lançadas:</span>
                <span className="font-extrabold text-white">{metrics.total}</span>
              </div>
              <div className="flex items-center space-x-1.5 px-3 py-1 bg-emerald-950/60 text-emerald-400 rounded-xl border border-emerald-800/60 tabular-nums">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span className="font-bold">{metrics.realizadas} Realizadas</span>
              </div>
              <div className="flex items-center space-x-1.5 px-3 py-1 bg-amber-950/60 text-amber-400 rounded-xl border border-amber-800/60 tabular-nums">
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="font-bold">{metrics.substituidas} Subst.</span>
              </div>
            </div>
          </div>

          {/* Selo Informativo do Modo Curso de Férias */}
          {isVacationMode && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-2.5 rounded-2xl bg-amber-500/15 border border-amber-400/40">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-xl text-xs font-black bg-amber-400 text-slate-950 shadow-xs">
                  ☀️ Curso de Férias • 13/01 a 29/01/2027 (Turmas 2027)
                </span>
                <span className="text-[11px] font-semibold text-amber-100">
                  Grade base Manhã + Tarde editável • Modalidades e monitoras livres (sem vínculo obrigatório)
                </span>
              </div>

              {onSelectWeek && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { offset: 0 as const, label: '13/01 a 15/01', defaultDay: 'quarta' as DayOfWeek },
                    { offset: 1 as const, label: '18/01 a 22/01', defaultDay: 'segunda' as DayOfWeek },
                    { offset: 2 as const, label: '25/01 a 29/01', defaultDay: 'segunda' as DayOfWeek },
                  ].map((item) => {
                    const targetW = getVacationWeekInfo(item.offset);
                    const active =
                      currentWeek.year === targetW.year &&
                      currentWeek.weekNumber === targetW.weekNumber;
                    return (
                      <button
                        key={item.offset}
                        type="button"
                        onClick={() => {
                          onSelectWeek(targetW);
                          setSelectedDay(item.defaultDay);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer tabular-nums ${
                          active
                            ? 'bg-white text-slate-950 shadow-xs'
                            : 'bg-slate-800/80 text-amber-200 hover:bg-slate-700 border border-slate-700'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* =========================================================================
          CONTÊINER DE IMPRESSÃO DIRETA DO SEMANÁRIO
          ========================================================================= */}
      <div id="semanario-printable-area" className="space-y-6">
        {/* Institutional Print Header */}
        <div className="print-only p-4 border-b-2 border-slate-900 text-center space-y-1">
          <h1 className="text-base font-black uppercase tracking-wider text-slate-900">
            INSTITUTO EDUCACIONAL CRESCER • COLÉGIO CRESCER
          </h1>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            SEMANÁRIO DE ATIVIDADES — {currentWeek.label} {isVacationMode ? '• CURSO DE FÉRIAS (TURMAS 2027)' : ''}
          </h2>
          <div className="flex justify-between text-[10px] font-semibold text-slate-600 pt-1 border-t border-slate-300">
            <span>Período: {currentWeek.startDate} até {currentWeek.endDate}</span>
            <span>Turma: {activeTurma || 'Visão Geral das Turmas'}</span>
            {currentUser?.name && <span>Docente / Responsável: {currentUser.name}</span>}
          </div>
        </div>

        {/* =========================================================================
            NÍVEL 1: VISÃO INICIAL (PAINEL GERAL DE TURMAS)
            ========================================================================= */}
        {!activeTurma && (
        <div className="space-y-6">
          {/* Subheader & Search for Classes */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4 print:hidden no-print">
            <div className="flex items-center space-x-3 w-full sm:w-auto">
              <div className="p-2 bg-indigo-50 text-indigo-700 rounded-xl border border-indigo-100">
                <GraduationCap className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 leading-tight">
                  {isVacationMode ? 'Painel de Turmas 2027 • Curso de Férias' : 'Painel de Turmas'}
                </h2>
                <p className="text-xs text-slate-500 font-medium">
                  {effectiveTurmas.length} {isVacationMode ? 'turmas de 2027 disponíveis' : 'turmas ativas'} • Clique em uma turma para abrir seus registros
                </p>
              </div>
            </div>

            {/* Turma Search */}
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={overviewSearchTerm}
                onChange={(e) => setOverviewSearchTerm(e.target.value)}
                placeholder="Filtrar turmas por nome..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
              />
            </div>
          </div>

          {/* Grid of Class Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 print:hidden no-print">
            {displayedTurmas.map((t, tIdx) => {
              const normT = normalizeKeyComponent(t);
              const turmaPlans = weekPlans.filter((p) => normalizeKeyComponent(p.turma) === normT);
              // Atividades que possuem texto/conteúdo pedagógico salvo (descricao, conteudo ou proposta preenchidos)
              const filledTurmaPlans = turmaPlans.filter(isPlanContentFilled);
              const weeklyBlocksCount = DAYS_OF_WEEK_CONFIG.reduce((sum, d, dIdx) => {
                const dDate = weekDaysList[dIdx]?.dateStr;
                if (isDayVacationActive(d.id, dDate)) {
                  return sum + VACATION_BASE_SLOTS.length;
                }
                return sum + getScheduleBlocksForTurma(t, d.id, schedules).length;
              }, 0);
              const baseAllowedCategories = isVacationMode
                ? VACATION_BASE_SLOTS.map((s) => s.defaultCategory)
                : getCategoriesForTurma(t, schedules, activitiesList);
              const distinctCategoriesLaunched = Array.from(
                new Set(
                  filledTurmaPlans
                    .map((p) => (p.category || '').trim())
                    .filter(Boolean)
                )
              );
              const allowedCategories = isVacationMode
                ? Array.from(new Set([...distinctCategoriesLaunched, ...baseAllowedCategories]))
                : baseAllowedCategories;
              const totalExpected =
                weeklyBlocksCount > 0 ? weeklyBlocksCount : allowedCategories.length || 10;
              const launchedCount = filledTurmaPlans.length;
              const realizadasCount = filledTurmaPlans.filter((p) => p.status === 'realizada').length;
              const substituidasCount = filledTurmaPlans.filter((p) => p.status === 'substituida').length;
              const pendentesCount = Math.max(0, totalExpected - realizadasCount - substituidasCount);

              const progressPercentage = totalExpected > 0 ? Math.min(100, Math.round((launchedCount / totalExpected) * 100)) : 0;

              const stageInfo = getTurmaStageInfo(t);

              return (
                <div
                  key={`${t}-${tIdx}`}
                  onClick={() => {
                    setActiveTurma(t);
                    setSelectedDay(
                      isAutoVacationWeek && currentWeek.weekNumber === 2 && currentWeek.year === 2027
                        ? 'quarta'
                        : getInitialDayOfWeek()
                    );
                    setSelectedCategory('all');
                    setSelectedStatus('all');
                    setSearchTerm('');
                  }}
                  className="bg-white rounded-3xl border border-slate-200/90 shadow-xs hover:shadow-xl hover:border-indigo-400 transition-all duration-300 flex flex-col justify-between overflow-hidden cursor-pointer group hover:-translate-y-0.5 select-none"
                >
                  {/* Card Header */}
                  <div className="p-5 pb-3">
                    <div className="flex items-start justify-between gap-2 mb-2.5">
                      <span
                        className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md border ${stageInfo.bg} ${stageInfo.color} ${stageInfo.border}`}
                      >
                        {stageInfo.label}
                      </span>
                      <div className="p-1.5 bg-slate-100 group-hover:bg-indigo-600 group-hover:text-white text-slate-500 rounded-xl transition-colors">
                        <GraduationCap className="w-4 h-4" />
                      </div>
                    </div>

                    <h3 className="text-base font-black text-slate-900 group-hover:text-indigo-900 transition-colors leading-snug">
                      {t}
                    </h3>
                  </div>

                  {/* Progress & KPIs Section */}
                  <div className="px-5 py-3 bg-slate-50/70 border-y border-slate-100 space-y-3">
                    {/* Launch Ratio and Percentage */}
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-slate-700 tracking-wide text-[11px] uppercase">
                        {launchedCount}/{totalExpected} ATIVIDADES LANÇADAS
                      </span>
                      <span
                        className={`font-black text-xs px-2 py-0.5 rounded-full ${
                          progressPercentage === 100
                            ? 'bg-emerald-100 text-emerald-800'
                            : progressPercentage > 50
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {progressPercentage}%
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-2 rounded-full transition-all duration-500 ${
                          progressPercentage === 100
                            ? 'bg-emerald-500'
                            : progressPercentage > 50
                            ? 'bg-indigo-600'
                            : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.max(5, progressPercentage)}%` }}
                      />
                    </div>

                    {/* Status Counters */}
                    <div className="grid grid-cols-3 gap-1.5 pt-1 text-center">
                      <div className="p-1.5 bg-emerald-50 border border-emerald-200/60 rounded-xl">
                        <div className="text-[10px] font-bold text-emerald-700">Realizadas</div>
                        <div className="text-xs font-black text-emerald-900">{realizadasCount}</div>
                      </div>
                      <div className="p-1.5 bg-slate-100 border border-slate-200 rounded-xl">
                        <div className="text-[10px] font-bold text-slate-600">Pendentes</div>
                        <div className="text-xs font-black text-slate-800">{pendentesCount}</div>
                      </div>
                      <div className="p-1.5 bg-amber-50 border border-amber-200/60 rounded-xl">
                        <div className="text-[10px] font-bold text-amber-700">Subst.</div>
                        <div className="text-xs font-black text-amber-900">{substituidasCount}</div>
                      </div>
                    </div>
                  </div>

                  {/* Categories Breakdown */}
                  <div className="p-5 pt-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
                      <span className="flex items-center space-x-1">
                        <Tag className="w-3 h-3 text-slate-400" />
                        <span>Categorias Preenchidas</span>
                      </span>
                      <span className="text-slate-700 font-extrabold">
                        {distinctCategoriesLaunched.length} / {allowedCategories.length}
                      </span>
                    </div>

                    {/* Category preview pills */}
                    <div className="flex flex-wrap gap-1.5 pt-0.5 max-h-48 overflow-y-auto pr-1">
                      {allowedCategories.map((cat) => {
                        const isFilled = distinctCategoriesLaunched.some((c) => c.toLowerCase() === cat.toLowerCase());
                        return (
                          <span
                            key={cat}
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border transition-colors whitespace-nowrap ${
                              isFilled
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-bold'
                                : 'bg-slate-50 text-slate-400 border-slate-200 opacity-60'
                            }`}
                          >
                            {cat}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  {/* Card Action Footer */}
                  <div className="p-4 pt-2 border-t border-slate-100 bg-white space-y-2">
                    {/* Botões de Exportação Rápida de PDF por Turma */}
                    <div
                      className="grid grid-cols-2 gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExportPDF(t, selectedDay);
                        }}
                        className="py-1.5 px-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 rounded-xl text-[11px] font-bold transition-all flex items-center justify-center space-x-1 cursor-pointer active:scale-95 shadow-xs"
                        title={`Exportar PDF de ${DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label || selectedDay} da turma ${t}`}
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-600" />
                        <span>PDF do Dia</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleExportPDF(t, 'all');
                        }}
                        className="py-1.5 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200/80 rounded-xl text-[11px] font-bold transition-all flex items-center justify-center space-x-1 cursor-pointer active:scale-95 shadow-xs"
                        title={`Exportar PDF da Semana Completa (Segunda a Sexta) da turma ${t}`}
                      >
                        <FileDown className="w-3.5 h-3.5 text-indigo-600" />
                        <span>PDF da Semana</span>
                      </button>
                    </div>

                    <div className="w-full py-2 px-3 bg-slate-50 group-hover:bg-indigo-600 group-hover:text-white text-indigo-700 rounded-xl text-xs font-extrabold flex items-center justify-between transition-colors shadow-xs">
                      <span>Ver Atividades da Turma</span>
                      <ChevronRightIcon className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Relatório Consolidado de Impressão Geral por Turma (Visível apenas na impressão quando visão geral) */}
          <div className="print-only hidden print:block space-y-8">
            {effectiveTurmas.map((turma, turmaIndex) => {
              const normTurma = normalizeKeyComponent(turma);
              const turmaPlans = weekPlans.filter((p) => normalizeKeyComponent(p.turma) === normTurma);
              return (
                <div
                  key={`${turma}-${turmaIndex}`}
                  className={`turma-print-section p-4 ${
                    turmaIndex > 0 ? 'print:break-before-page page-break-before-always' : ''
                  }`}
                  style={turmaIndex > 0 ? { breakBefore: 'page', pageBreakBefore: 'always' } : undefined}
                >
                  <div className="border-b-2 border-slate-900 pb-2 mb-4 text-center">
                    <h1 className="text-base font-black uppercase text-slate-900">
                      INSTITUTO EDUCACIONAL CRESCER • COLÉGIO CRESCER
                    </h1>
                    <h2 className="text-xs font-bold uppercase text-slate-700">
                      SEMANÁRIO DE ATIVIDADES — SEMANA {currentWeek.weekNumber}
                    </h2>
                    <div className="flex justify-between text-[10px] font-semibold text-slate-600 pt-1 border-t border-slate-300 mt-1">
                      <span>Turma: <strong className="text-slate-900">{turma}</strong></span>
                      <span>Período: {currentWeek.startDate} a {currentWeek.endDate}</span>
                      <span>Atividades Cadastradas: {turmaPlans.length}</span>
                    </div>
                  </div>

                  {/* Atividades da Turma agrupadas por Dia */}
                  {turmaPlans.length === 0 ? (
                    <p className="text-xs italic text-slate-500 py-6 text-center">
                      Nenhuma proposta pedagógica cadastrada para esta turma nesta semana.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {DAYS_OF_WEEK_CONFIG.map((d) => {
                        const dayPlans = turmaPlans.filter(
                          (p) =>
                            (normalizeDayOfWeek(p.dayOfWeek) ||
                              (p.date ? getDayOfWeekFromDate(p.date) : null)) === d.id
                        );
                        if (dayPlans.length === 0) return null;
                        return (
                          <div key={d.id} className="border border-slate-300 rounded-lg overflow-hidden">
                            <div className="bg-slate-800 text-white font-bold text-xs px-3 py-1">
                              {d.label.toUpperCase()} ({dayPlans.length} {dayPlans.length === 1 ? 'atividade' : 'atividades'})
                            </div>
                            <div className="divide-y divide-slate-200">
                              {dayPlans.map((plan) => (
                                <div key={plan.id} className="p-2.5 text-xs space-y-1">
                                  <div className="flex items-center justify-between font-bold">
                                    <span className="text-slate-900 font-extrabold">{plan.category}: {plan.title}</span>
                                    <span className="text-[10px] uppercase px-1.5 py-0.5 bg-slate-100 rounded">
                                      {plan.status === 'realizada' ? 'Realizada' : plan.status === 'substituida' ? 'Substituída' : 'Pendente'}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-slate-500">
                                    Horário: {plan.timeSlot || 'Integral'} • Responsável: {plan.teacherName || 'Monitora'}
                                  </div>
                                  {plan.development && (
                                    <div className="text-[11px] text-slate-700 whitespace-pre-line pt-1">
                                      {plan.development}
                                    </div>
                                  )}
                                  {plan.materials && (
                                    <div className="text-[10px] text-slate-600 pt-0.5">
                                      <strong>Materiais:</strong> {plan.materials}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Assinaturas da Turma */}
                  <div className="print-avoid-break print-signatures mt-8 pt-4 border-t border-slate-300 grid grid-cols-2 gap-8 text-center text-xs">
                    <div>
                      <div className="border-t border-slate-400 pt-1 font-bold">Fernando Veiga</div>
                      <div className="text-[10px] text-slate-500">Coordenação Pedagógica / DP GAVAR</div>
                    </div>
                    <div>
                      <div className="border-t border-slate-400 pt-1 font-bold">
                        {currentUser?.name || 'Professora / Monitora'}
                      </div>
                      <div className="text-[10px] text-slate-500">Equipe Pedagógica • {turma}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          NÍVEL 2: VISÃO DA TURMA SELECIONADA
          ========================================================================= */}
      {activeTurma && (
        <div className="space-y-6">
          {/* Detailed Turma Top Bar with Back Button & Switcher */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center space-x-3.5">
              <button
                type="button"
                onClick={() => setActiveTurma(null)}
                className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-2xl transition-all cursor-pointer flex items-center space-x-1.5 shrink-0 shadow-xs active:scale-95"
                title="Voltar para a lista de todas as turmas"
              >
                <ArrowLeft className="w-4 h-4 text-slate-800" />
                <span className="text-xs font-black pr-1">Voltar para Turmas</span>
              </button>

              <div className="h-7 w-[1px] bg-slate-200 hidden sm:block" />

              <div>
                <div className="flex items-center space-x-2">
                  <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                    Turma: {activeTurma}
                  </h2>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getTurmaStageInfo(activeTurma).bg} ${getTurmaStageInfo(activeTurma).color} ${getTurmaStageInfo(activeTurma).border}`}
                  >
                    {getTurmaStageInfo(activeTurma).label}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  {activeTurmaPlans.filter(isPlanContentFilled).length} propostas cadastradas nesta semana •{' '}
                  {activeTurmaPlans.filter(isPlanContentFilled).filter((p) => p.status === 'realizada').length} realizadas
                </p>
              </div>
            </div>

            {/* Turma Switcher & Quick PDF Export */}
            <div className="flex flex-wrap items-center gap-2 print:hidden no-print">
              {/* PDF do Dia (Turma) */}
              <button
                type="button"
                onClick={() => handleExportPDF(activeTurma, selectedDay)}
                className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/90 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs active:scale-95"
                title={`Exportar PDF de ${DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label || selectedDay} desta turma`}
              >
                <FileText className="w-3.5 h-3.5 text-amber-600" />
                <span>PDF do Dia</span>
              </button>

              {/* PDF da Semana (Turma) */}
              <button
                type="button"
                onClick={() => handleExportPDF(activeTurma, 'all')}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200/90 rounded-xl text-xs font-bold transition-all flex items-center space-x-1.5 cursor-pointer shadow-xs active:scale-95"
                title="Exportar PDF da Semana Completa (Segunda a Sexta) desta turma"
              >
                <FileDown className="w-3.5 h-3.5 text-indigo-600" />
                <span>PDF da Semana</span>
              </button>

              {/* Quick Select another turma */}
              <div className="flex items-center space-x-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
                <span className="text-xs font-bold text-slate-500">Turma:</span>
                <select
                  value={activeTurma}
                  onChange={(e) => setActiveTurma(e.target.value)}
                  className="bg-transparent text-xs font-extrabold text-slate-800 focus:outline-none cursor-pointer"
                >
                  {effectiveTurmas.map((t, tIdx) => (
                    <option key={`${t}-${tIdx}`} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Filter and Search Bar for the active Turma */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 print:hidden no-print">
            <div className="flex flex-col lg:flex-row items-center gap-3">
              {/* Search Box */}
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar nesta turma por atividade, horário..."
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>

              {/* Selectors */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full lg:w-auto">
                {/* Day Selector */}
                <div>
                  <select
                    value={selectedDay}
                    onChange={(e) => setSelectedDay(e.target.value as DayOfWeek)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                  >
                    {DAYS_OF_WEEK_CONFIG.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Category Selector */}
                <div>
                  <select
                    value={selectedCategory}
                    onChange={(e) => setSelectedCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                  >
                    <option value="all">Todas as Categorias</option>
                    {activeTurmaAllowedCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Status Selector */}
                <div>
                  <select
                    value={selectedStatus}
                    onChange={(e) => setSelectedStatus(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                  >
                    <option value="all">Todos os Status</option>
                    <option value="realizada">Realizada</option>
                    <option value="pendente">⏳ Pendente</option>
                    <option value="substituida">Substituída</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Day Filter Pills - Strictly Segunda a Sexta */}
            <div className="flex items-center gap-1.5 overflow-x-auto pt-1 pb-0.5 border-t border-slate-100">
              {DAYS_OF_WEEK_CONFIG.map((d, dIdx) => {
                const dayDateInfo = weekDaysList[dIdx];
                const vacDay = isDayVacationActive(d.id, dayDateInfo?.dateStr);
                const dayBlocks = vacDay
                  ? getVacationScheduleBlocksForDay(activeTurma, d.id)
                  : getScheduleBlocksForTurma(activeTurma, d.id, schedules);
                const countForDay = dayBlocks.length;
                const isSelected = selectedDay === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDay(d.id)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center space-x-2 ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950 font-black shadow-xs ring-2 ring-amber-400/50'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <span>
                      {d.label}
                      {isVacationMode && dayDateInfo?.dayShort ? ` • ${dayDateInfo.dayShort.replace(/^.*?\(/, '').replace(')', '')}` : ''}
                    </span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold ${
                        isSelected ? 'bg-slate-950 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {countForDay} {countForDay === 1 ? 'atividade' : 'atividades'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* =========================================================================
              EXIBIÇÃO DOS REGISTROS DE ATIVIDADES DA TURMA (ORDEM CRONOLÓGICA)
              ========================================================================= */}
          {filteredActiveTurmaPlans.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center shadow-xs">
              <div className="w-16 h-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center mx-auto mb-4 text-amber-600">
                <BookOpen className="w-8 h-8" />
              </div>
              <h3 className="text-base font-extrabold text-slate-900 mb-1">
                Nenhuma atividade encontrada para {DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label} na turma {activeTurma}
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto mb-6">
                Cadastre novas atividades para este dia ou preencha a grade horária oficial da turma.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                {isCoordenador(currentUser) && (
                  <button
                    type="button"
                    onClick={() => handlePopulateSingleTurmaWeek(activeTurma)}
                    className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold rounded-xl shadow-md transition-all cursor-pointer flex items-center space-x-2"
                  >
                    <Zap className="w-4 h-4" />
                    <span>Preencher Grade Oficial Desta Turma</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleCreateNewPlan(selectedDay, undefined, activeTurma)}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer flex items-center space-x-2"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {isDayVacationActive(selectedDay)
                      ? 'Adicionar Bloco (Manhã/Tarde)'
                      : `Adicionar Atividade em ${DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.short}`}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Header do Dia em Ordem Cronológica */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                <div className="flex items-center space-x-2.5 flex-wrap">
                  <div className="w-3 h-3 rounded-full bg-amber-500 ring-4 ring-amber-100" />
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                    {DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.label} •{' '}
                    {isDayVacationActive(selectedDay)
                      ? 'Curso de Férias (Manhã + Tarde)'
                      : 'Grade Horária (Ordem Cronológica)'}
                  </h3>
                  <span className="text-xs font-bold text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full">
                    {filteredActiveTurmaPlans.length} {filteredActiveTurmaPlans.length === 1 ? 'atividade' : 'atividades'}
                  </span>
                </div>

                {isDayVacationActive(selectedDay) ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCreateNewPlan(selectedDay, undefined, activeTurma, {
                          turno: 'manha',
                          timeSlot: '',
                        })
                      }
                      className="text-xs font-extrabold text-amber-950 bg-amber-100 hover:bg-amber-200 flex items-center space-x-1 cursor-pointer px-3 py-1.5 rounded-xl transition-all border border-amber-300 shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Bloco (Manhã/Tarde)</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleCreateNewPlan(selectedDay, undefined, activeTurma)}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center space-x-1 cursor-pointer bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-xl transition-all border border-indigo-200/60"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar em {DAYS_OF_WEEK_CONFIG.find((d) => d.id === selectedDay)?.short}</span>
                  </button>
                )}
              </div>

              {/* Lista dos Cards: agrupados em Manhã + Tarde no Curso de Férias, ou grade cronológica única no modo regular */}
              {isDayVacationActive(selectedDay) ? (
                <div className="space-y-6">
                  {(['manha', 'tarde'] as const).map((shiftKey) => {
                    const shiftPlans = filteredActiveTurmaPlans.filter((p) => {
                      const resolvedShift =
                        p.turno ||
                        (p.id?.includes('_tarde_')
                          ? 'tarde'
                          : p.timeSlot && p.timeSlot.trim()
                          ? inferTurnoFromTimeSlot(p.timeSlot)
                          : 'manha');
                      return resolvedShift === shiftKey;
                    });
                    if (shiftPlans.length === 0) return null;
                    return (
                      <div key={shiftKey} className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-black border ${
                                shiftKey === 'manha'
                                  ? 'bg-amber-50 text-amber-900 border-amber-300'
                                  : 'bg-indigo-50 text-indigo-900 border-indigo-300'
                              }`}
                            >
                              {shiftKey === 'manha' ? '☀️ Turno da Manhã' : '🌤️ Turno da Tarde'}
                            </span>
                            <span className="text-[11px] font-bold text-slate-500">
                              {shiftPlans.length} {shiftPlans.length === 1 ? 'bloco' : 'blocos'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleCreateNewPlan(selectedDay, undefined, activeTurma, {
                                turno: shiftKey,
                                timeSlot: '',
                              })
                            }
                            className="text-[11px] font-bold text-slate-700 hover:text-indigo-700 bg-white hover:bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-lg transition-colors flex items-center space-x-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Bloco ({shiftKey === 'manha' ? 'Manhã' : 'Tarde'})</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {shiftPlans.map((plan) => (
                            <SemanarioCard
                              key={plan.id}
                              plan={plan}
                              reforcoStudents={getReforcoStudentsForCard(plan, students, schedules)}
                              onEdit={handleEditPlan}
                              onDelete={handleRequestDeleteActivity}
                              onDuplicate={handleDuplicatePlan}
                              onStatusChange={handleStatusChange}
                              onRegenerateWithAI={handleRegenerateWithAI}
                              isCoordinator={canDeleteSemanarioActivity(currentUser)}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredActiveTurmaPlans.map((plan) => (
                    <SemanarioCard
                      key={plan.id}
                      plan={plan}
                      reforcoStudents={getReforcoStudentsForCard(plan, students, schedules)}
                      onEdit={handleEditPlan}
                      onDelete={handleRequestDeleteActivity}
                      onDuplicate={handleDuplicatePlan}
                      onStatusChange={handleStatusChange}
                      onRegenerateWithAI={handleRegenerateWithAI}
                      isCoordinator={canDeleteSemanarioActivity(currentUser)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </div>

      {/* Modal for Planning Creation / Edit */}
      <SemanarioModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onSave={onSavePlan}
        onBatchSave={onBatchSavePlans}
        initialPlan={editingPlan}
        turmas={effectiveTurmas}
        users={users}
        currentUser={currentUser}
        activitiesList={activitiesList}
        schedules={schedules}
        quadroAtribuicoes={quadroAtribuicoes}
        weekNumber={currentWeek.weekNumber}
        year={currentWeek.year}
        defaultDayOfWeek={defaultDayForModal}
        existingPlans={plans}
        isVacationMode={isVacationMode}
      />

      {/* Modal for Adding New Turma */}
      {isAddTurmaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-scaleIn">
            <div className="px-6 py-5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-white/20 rounded-xl">
                  <Users className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="text-lg font-black tracking-tight">Nova Turma</h3>
                  <p className="text-xs text-emerald-100 font-medium">Cadastre uma nova turma no sistema</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAddTurmaModalOpen(false);
                  setNewTurmaName('');
                  setAddTurmaError(null);
                  setAddTurmaSuccess(null);
                }}
                className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddTurmaSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Nome da Turma
                </label>
                <input
                  type="text"
                  value={newTurmaName}
                  onChange={(e) => {
                    setNewTurmaName(e.target.value);
                    if (addTurmaError) setAddTurmaError(null);
                  }}
                  placeholder="Ex: Maternal Amarelo, 7º Ano Azul..."
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition-all"
                  autoFocus
                />
              </div>

              {addTurmaError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center space-x-2 text-xs font-bold text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                  <span>{addTurmaError}</span>
                </div>
              )}

              {addTurmaSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center space-x-2 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                  <span>{addTurmaSuccess}</span>
                </div>
              )}

              <div className="flex items-center justify-end space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddTurmaModalOpen(false);
                    setNewTurmaName('');
                    setAddTurmaError(null);
                    setAddTurmaSuccess(null);
                  }}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!newTurmaName.trim()}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-md transition-all flex items-center space-x-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Cadastrar Turma</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Official PDF Viewer Modal with direct print via hidden iframe and download */}
      {pdfPreviewState.isOpen && (
        <PdfViewerModal
          isOpen={pdfPreviewState.isOpen}
          onClose={() => setPdfPreviewState({ isOpen: false })}
          doc={pdfPreviewState.doc}
          blobUrl={pdfPreviewState.blobUrl}
          dataUrl={pdfPreviewState.dataUrl}
          filename={pdfPreviewState.filename}
          title={pdfPreviewState.title}
          onDownload={pdfPreviewState.onDownload}
          extraToolbar={pdfModalToolbar}
        />
      )}

      {/* Modal de Progresso em Tempo Real da Geração em Lote com Gemini */}
      <SemanarioBatchAiModal
        isOpen={isAiBatchModalOpen}
        isGenerating={isGeneratingBatchAI}
        progress={aiProgress}
        summaryMessage={aiSummaryMessage}
        failedCount={lastFailedBatchPlans.length}
        onCancel={handleCancelAiBatch}
        onClose={() => setIsAiBatchModalOpen(false)}
        onRetryFailed={handleRetryFailedBatchPlans}
      />

      {/* Modal de Confirmação de Exclusão de Atividade */}
      {activityToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={(e) => {
            e.stopPropagation();
            if (!isDeletingActivity) setActivityToDelete(null);
          }}
        >
          <div
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header com ícone da lixeira em destaque */}
            <div className="p-6 pb-4 flex items-start space-x-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0 text-rose-600 shadow-inner">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-black text-slate-900 leading-tight">
                  Excluir Atividade do Semanário
                </h3>
                <p className="text-xs text-slate-500 font-medium mt-1">
                  Confirmação de remoção cadastral da grade horária
                </p>
              </div>
            </div>

            {/* Mensagem explícita requerida: "Deseja realmente excluir a atividade [Nome] da [Turma]?" */}
            <div className="px-6 py-4 bg-slate-50/70 border-y border-slate-100">
              <p className="text-sm font-semibold text-slate-800 leading-relaxed">
                Deseja realmente excluir a atividade{' '}
                <span className="font-extrabold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                  {activityToDelete.title?.trim() || activityToDelete.category || 'Atividade'}
                </span>{' '}
                da{' '}
                <span className="font-extrabold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">
                  {activityToDelete.turma}
                </span>
                ?
              </p>
              {activityToDelete.timeSlot && (
                <div className="text-[11px] text-slate-500 font-medium mt-2 flex items-center space-x-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Horário: <strong>{activityToDelete.timeSlot}</strong></span>
                  {activityToDelete.dayOfWeek && (
                    <span>• {DAYS_OF_WEEK_CONFIG.find((d) => d.id === activityToDelete.dayOfWeek)?.label || activityToDelete.dayOfWeek}</span>
                  )}
                </div>
              )}
            </div>

            {/* Ações do Modal */}
            <div className="p-6 pt-4 flex items-center justify-end space-x-3 bg-white">
              <button
                type="button"
                disabled={isDeletingActivity}
                onClick={(e) => {
                  e.stopPropagation();
                  setActivityToDelete(null);
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingActivity}
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteActivity(activityToDelete.id);
                }}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-98 text-white text-xs font-extrabold transition-all shadow-md hover:shadow-rose-500/20 flex items-center space-x-2 cursor-pointer disabled:opacity-50"
              >
                {isDeletingActivity ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Excluindo...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Sim, Excluir Atividade</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast de Feedback Visual: Atividade removida com sucesso */}
      {deleteFeedbackMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center space-x-3 bg-emerald-600 text-white px-5 py-3.5 rounded-2xl shadow-2xl border border-emerald-500 animate-in slide-in-from-bottom-5 duration-200">
          <div className="w-7 h-7 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-4 h-4 text-white" />
          </div>
          <div className="text-xs font-black tracking-wide">
            {deleteFeedbackMessage}
          </div>
          <button
            type="button"
            onClick={() => setDeleteFeedbackMessage(null)}
            className="p-1 hover:bg-white/20 rounded-lg transition-colors cursor-pointer text-white/80 hover:text-white ml-2"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
