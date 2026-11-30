import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  Clock,
  Layers,
  FileText,
  Upload,
  Trash2,
  Image as ImageIcon,
  AlertTriangle,
  User,
  Calendar,
  Zap,
  Copy,
  ChevronDown,
  ChevronUp,
  CheckSquare,
  Square,
  Users,
} from 'lucide-react';
import { ActivityItem, DayOfWeek, ScheduleBlock, SemanarioPlan, SemanarioStatus, TurmaAtribuicao, TurmaType, UserProfile } from '../../types';
import {
  getCategoriesForTurma,
  getAllCategoriesAlphabetical,
  getScheduleBlocksForTurma,
  generateCuratedProposal,
  isTurmaEligibleForProjeto,
  deduplicateSemanarioPlans,
  upsertSemanarioPlans,
  normalizeKeyComponent,
  normalizeTimeKey,
  VACATION_BASE_SLOTS,
  VACATION_MODALITY_SUGGESTIONS,
  isDateInVacationPeriod,
  isWeekInVacationPeriod,
  inferTurnoFromTimeSlot,
  buildVacationSlotPlanId,
} from '../../utils/semanarioUtils';
import { loadSemanarioPlans } from '../../utils/storageUtils';
import { getWeekInfo, getWeekDays, normalizeDayOfWeek, getDayOfWeekFromDate } from '../../utils/dateUtils';
import { isCoordenador } from '../../utils/authUtils';
import { fetchGeminiProposal } from '../../utils/semanarioAiGenerator';
import { loadLocalQuadroAtribuicoes, resolveAtribuicaoForTurma } from '../../utils/atribuicoesStorage';

interface SemanarioModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (plan: SemanarioPlan) => void;
  onBatchSave?: (plans: SemanarioPlan[]) => void;
  initialPlan?: Partial<SemanarioPlan> | null;
  turmas: TurmaType[];
  users: UserProfile[];
  currentUser?: UserProfile | null;
  activitiesList?: ActivityItem[];
  schedules?: ScheduleBlock[];
  quadroAtribuicoes?: TurmaAtribuicao[];
  weekNumber: number;
  year: number;
  defaultDate?: string;
  defaultDayOfWeek?: DayOfWeek;
  existingPlans?: SemanarioPlan[];
  isVacationMode?: boolean;
}

// Dias letivos da semana para replicação
const SCHOOL_DAYS: { key: DayOfWeek; label: string }[] = [
  { key: 'segunda', label: 'Segunda-feira' },
  { key: 'terca', label: 'Terça-feira' },
  { key: 'quarta', label: 'Quarta-feira' },
  { key: 'quinta', label: 'Quinta-feira' },
  { key: 'sexta', label: 'Sexta-feira' },
];

export const SemanarioModal: React.FC<SemanarioModalProps> = ({
  isOpen,
  onClose,
  onSave,
  onBatchSave,
  initialPlan,
  turmas,
  users,
  currentUser,
  activitiesList,
  schedules,
  quadroAtribuicoes,
  weekNumber,
  year,
  defaultDate,
  defaultDayOfWeek = 'segunda',
  existingPlans,
  isVacationMode = false,
}) => {
  // Contextual metadata
  const [turma, setTurma] = useState<TurmaType>(turmas[0] || '1º Ano Azul');
  const [dayOfWeek, setDayOfWeek] = useState<DayOfWeek>(defaultDayOfWeek);
  const [timeSlot, setTimeSlot] = useState<string>('13:30 - 14:30');
  const [turno, setTurno] = useState<'manha' | 'tarde'>('tarde');

  // Exact Requested Fields
  // 1. Tema da Semana
  const [weekTheme, setWeekTheme] = useState<string>('');
  // 2. Categoria / Modalidade (totalmente editável)
  const [category, setCategory] = useState<string>('');
  // 3. Atividade Proposta
  const [title, setTitle] = useState<string>('');
  // 4. ADI Responsável
  const [adiResponsible, setAdiResponsible] = useState<string>('');
  // 5. Monitora(s)
  const [monitors, setMonitors] = useState<string>('');
  // 6. Descrição (expansível)
  const [development, setDevelopment] = useState<string>('');

  // Auxiliary details
  const [objectives, setObjectives] = useState<string>('');
  const [materials, setMaterials] = useState<string>('');
  const [status, setStatus] = useState<SemanarioStatus>('pendente');
  const [substitutionReason, setSubstitutionReason] = useState<string>('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [notes, setNotes] = useState<string>('');

  // Copy / Replica Multiturmas State
  const [isCopySectionOpen, setIsCopySectionOpen] = useState<boolean>(false);
  const [selectedCopyTurmas, setSelectedCopyTurmas] = useState<TurmaType[]>([]);
  const [copyExecutionRecords, setCopyExecutionRecords] = useState<boolean>(true);

  // Copy / Replica Multidias State
  const [isCopyDaysOpen, setIsCopyDaysOpen] = useState<boolean>(false);
  const [selectedCopyDays, setSelectedCopyDays] = useState<DayOfWeek[]>([]);

  // AI Assistant Panel State
  const [showAiPanel, setShowAiPanel] = useState<boolean>(false);
  const [aiTheme, setAiTheme] = useState<string>('');
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Week date range calculations to match correct ISO dates for all weekdays
  const weekInfo = useMemo(() => getWeekInfo(year, weekNumber), [year, weekNumber]);
  const weekDays = useMemo(() => getWeekDays(weekInfo.startDate), [weekInfo.startDate]);

  const getDateForDay = (targetDay: DayOfWeek): string => {
    const dayIndexMap: Record<DayOfWeek, number> = {
      segunda: 0,
      terca: 1,
      quarta: 2,
      quinta: 3,
      sexta: 4,
    };
    const idx = dayIndexMap[targetDay] ?? 0;
    return weekDays[idx]?.dateStr || weekInfo.startDate;
  };

  const effectiveVacationMode = useMemo(() => {
    const targetDayDate = getDateForDay(dayOfWeek);
    return Boolean(
      isVacationMode ||
        isWeekInVacationPeriod(weekInfo) ||
        isDateInVacationPeriod(initialPlan?.date) ||
        isDateInVacationPeriod(targetDayDate) ||
        initialPlan?.isCursoFerias ||
        (initialPlan?.id && initialPlan.id.startsWith('plan_ferias_'))
    );
  }, [isVacationMode, weekInfo, initialPlan, dayOfWeek, weekDays]);

  // Available categories for currently selected class strictly from Grade Horária (alphabetical)
  const availableCategories = useMemo(() => {
    return getCategoriesForTurma(turma, schedules, activitiesList);
  }, [turma, schedules, activitiesList]);

  // Full selectable suggestions list (class categories + global catalog + vacation workshops when applicable)
  const modalitySuggestionOptions = useMemo(() => {
    const allCatalog = getAllCategoriesAlphabetical(activitiesList);
    const merged = new Set<string>([
      ...(effectiveVacationMode ? VACATION_MODALITY_SUGGESTIONS : []),
      ...availableCategories,
      ...allCatalog,
    ]);
    return Array.from(merged)
      .map((s) => s.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
  }, [availableCategories, activitiesList, effectiveVacationMode]);

  // Scheduled blocks for currently selected turma and day of week
  const scheduledBlocksForDay = useMemo(() => {
    return getScheduleBlocksForTurma(turma, dayOfWeek, schedules);
  }, [turma, dayOfWeek, schedules]);

  // Quadro de Atribuições consolidado (com fallback seguro ao localStorage)
  const effectiveAtribuicoes = useMemo(() => {
    if (quadroAtribuicoes && quadroAtribuicoes.length > 0) {
      return quadroAtribuicoes;
    }
    return loadLocalQuadroAtribuicoes();
  }, [quadroAtribuicoes]);

  // Registered staff suggestions for ADI and Monitors (prioritizing assigned staff from Quadro de Atribuições)
  const staffSuggestions = useMemo(() => {
    const turmaAtribuicao = resolveAtribuicaoForTurma(turma, effectiveAtribuicoes, users);
    const priority = [
      turmaAtribuicao.adiName,
      turmaAtribuicao.monitoraName,
      turmaAtribuicao.monitoraAssistenteName,
    ].filter(Boolean) as string[];

    const allUsers = (!users || users.length === 0)
      ? ['Patrícia', 'Sthefany', 'Márcia', 'Rosana', 'Juliana', 'Aline', 'Camila']
      : users.map((u) => u.name).filter(Boolean);

    return Array.from(new Set([...priority, ...allUsers]));
  }, [users, turma, effectiveAtribuicoes]);

  // Other available turmas for replication (excluding the current active turma)
  const availableTargetTurmas = useMemo(() => {
    return turmas.filter((t) => t !== turma);
  }, [turmas, turma]);

  // Initialize or reset form fields
  useEffect(() => {
    if (isOpen) {
      if (initialPlan) {
        const initTurma = initialPlan.turma || turmas[0] || '1º Ano Azul';
        const initDay = normalizeDayOfWeek(initialPlan.dayOfWeek) || defaultDayOfWeek;
        const initIsVacation = Boolean(
          isVacationMode ||
            isWeekInVacationPeriod(weekInfo) ||
            isDateInVacationPeriod(initialPlan.date) ||
            initialPlan.isCursoFerias ||
            (initialPlan.id && initialPlan.id.startsWith('plan_ferias_'))
        );
        const validCats = getCategoriesForTurma(initTurma, schedules, activitiesList);
        const initCat = initialPlan.category || (initIsVacation ? 'Oficina de Culinária' : validCats[0] || '');
        const initTime = initialPlan.timeSlot !== undefined ? initialPlan.timeSlot : (initIsVacation ? '' : '13:30 - 14:30');

        // Caso o card tenha vindo como placeholder/parcial, resgata o registro salvo equivalente se existir
        const pool = existingPlans && existingPlans.length > 0 ? existingPlans : loadSemanarioPlans();
        const savedFallback =
          !((initialPlan.development || (initialPlan as any).descricao || '').trim())
            ? deduplicateSemanarioPlans(pool).find((p) => {
                if (initialPlan.id && p.id === initialPlan.id && !(p as any).isPlaceholder) return true;
                if (Number(p.weekNumber) !== weekNumber || Number(p.year) !== year) return false;
                if (normalizeKeyComponent(p.turma) !== normalizeKeyComponent(initTurma)) return false;
                const pDay = normalizeDayOfWeek(p.dayOfWeek) || (p.date ? getDayOfWeekFromDate(p.date) : null);
                if (pDay !== initDay) return false;
                if (initIsVacation && initialPlan.timeSlot && normalizeTimeKey(p.timeSlot) === normalizeTimeKey(initialPlan.timeSlot)) {
                  return true;
                }
                return normalizeKeyComponent(p.category) === normalizeKeyComponent(initCat);
              })
            : undefined;

        const sourcePlan: Partial<SemanarioPlan> = savedFallback
          ? { ...initialPlan, ...savedFallback }
          : initialPlan;

        const resolvedTime = sourcePlan.timeSlot !== undefined ? sourcePlan.timeSlot : initTime;
        const fallbackShift = sourcePlan.id?.includes('_tarde_') ? 'tarde' : 'manha';

        // Mantém preenchidos: Turma, Dia da Semana, Horário, Turno e Categoria/Modalidade
        setTurma(initTurma);
        setDayOfWeek(initDay);
        setTimeSlot(resolvedTime);
        setTurno(sourcePlan.turno || (resolvedTime.trim() ? inferTurnoFromTimeSlot(resolvedTime) : fallbackShift));
        setCategory(sourcePlan.category || initCat);
        setStatus(sourcePlan.status || 'pendente');

        // Carrega conteúdo prévio existente se houver sido preenchido e salvo
        setTitle(sourcePlan.title || (sourcePlan as any).proposta || '');
        setDevelopment(sourcePlan.development || (sourcePlan as any).descricao || '');
        setObjectives(sourcePlan.objectives || (sourcePlan as any).conteudo || '');
        setMaterials(sourcePlan.materials || '');
        setWeekTheme(sourcePlan.weekTheme || '');
        setAdiResponsible(sourcePlan.adiResponsible || '');
        setMonitors(sourcePlan.monitors || '');
        setSubstitutionReason(sourcePlan.substitutionReason || '');
        setPhotos(sourcePlan.photos || []);
        setNotes(sourcePlan.notes || '');
      } else {
        const initialTurma = turmas[0] || '1º Ano Azul';
        const cats = getCategoriesForTurma(initialTurma, schedules, activitiesList);
        const blocks = getScheduleBlocksForTurma(initialTurma, defaultDayOfWeek, schedules);
        const defaultIsVacation = Boolean(isVacationMode || isWeekInVacationPeriod(weekInfo));
        const defaultTime = defaultIsVacation
          ? ''
          : blocks.length > 0
          ? `${blocks[0].startTime} - ${blocks[0].endTime}`
          : '13:30 - 14:30';
        const defaultCat = defaultIsVacation
          ? 'Oficina de Culinária'
          : blocks.length > 0
          ? blocks[0].activityId
          : cats[0] || '';

        setTurma(initialTurma);
        setDayOfWeek(defaultDayOfWeek);
        setTimeSlot(defaultTime);
        setTurno(defaultIsVacation ? 'manha' : inferTurnoFromTimeSlot(defaultTime));
        setCategory(defaultCat);
        setStatus('pendente');

        // Campos de texto completamente em branco
        setTitle('');
        setDevelopment('');
        setObjectives('');
        setMaterials('');
        setWeekTheme('');
        setAdiResponsible('');
        setMonitors('');
        setSubstitutionReason('');
        setPhotos([]);
        setNotes('');
      }
      setSelectedCopyTurmas([]);
      setSelectedCopyDays([]);
      setCopyExecutionRecords(true);
      setIsCopySectionOpen(false);
      setIsCopyDaysOpen(false);
      setShowAiPanel(false);
      setAiError(null);
    }
  }, [
    isOpen,
    initialPlan?.id,
    initialPlan?.turma,
    initialPlan?.dayOfWeek,
    initialPlan?.category,
    initialPlan?.timeSlot,
    isVacationMode,
  ]);

  // Adjust category if turma changes in regular mode and no custom modality is set
  const handleTurmaChange = (newTurma: TurmaType) => {
    setTurma(newTurma);
    // Remove newTurma from copy selections if it was selected
    setSelectedCopyTurmas((prev) => prev.filter((t) => t !== newTurma));
    if (!effectiveVacationMode) {
      const validCats = getCategoriesForTurma(newTurma, schedules, activitiesList);
      if (!category.trim() && validCats.length > 0) {
        setCategory(validCats[0] || '');
      }
    }
  };

  // Adjust day of week and clear it from copy days if selected
  const handleDayOfWeekChange = (newDay: DayOfWeek) => {
    setDayOfWeek(newDay);
    setSelectedCopyDays((prev) => prev.filter((d) => d !== newDay));
  };

  // Multiturma Selection Helpers
  const handleSelectAllCopyTurmas = () => {
    setSelectedCopyTurmas(turmas.filter((t) => t !== turma));
  };

  const handleClearCopyTurmas = () => {
    setSelectedCopyTurmas([]);
  };

  const handleToggleCopyTurma = (targetTurma: TurmaType) => {
    if (targetTurma === turma) return;
    setSelectedCopyTurmas((prev) =>
      prev.includes(targetTurma) ? prev.filter((t) => t !== targetTurma) : [...prev, targetTurma]
    );
  };

  // Multidias Selection Helpers
  const handleSelectAllCopyDays = () => {
    setIsCopyDaysOpen(true);
    setSelectedCopyDays(SCHOOL_DAYS.map((d) => d.key).filter((d) => d !== dayOfWeek));
  };

  const handleClearCopyDays = () => {
    setSelectedCopyDays([]);
  };

  const handleToggleCopyDay = (targetDay: DayOfWeek) => {
    if (targetDay === dayOfWeek) return;
    setSelectedCopyDays((prev) =>
      prev.includes(targetDay) ? prev.filter((d) => d !== targetDay) : [...prev, targetDay]
    );
  };

  // Image Upload handler with lightweight compression so large photos never exceed Firestore/localStorage limits
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = (event) => {
        const rawResult = event.target?.result as string;
        if (!rawResult) return;

        const img = new Image();
        img.onload = () => {
          try {
            const MAX_DIM = 1024;
            let width = img.width;
            let height = img.height;
            if (width > MAX_DIM || height > MAX_DIM) {
              if (width > height) {
                height = Math.round((height * MAX_DIM) / width);
                width = MAX_DIM;
              } else {
                width = Math.round((width * MAX_DIM) / height);
                height = MAX_DIM;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, width, height);
              const compressed = canvas.toDataURL('image/jpeg', 0.72);
              setPhotos((prev) => [...prev, compressed || rawResult]);
              return;
            }
          } catch {
            // Fallback para imagem original se canvas falhar
          }
          setPhotos((prev) => [...prev, rawResult]);
        };
        img.onerror = () => {
          setPhotos((prev) => [...prev, rawResult]);
        };
        img.src = rawResult;
      };
      reader.readAsDataURL(file);
    });

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemovePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  // AI Proposal Generator (Server-side Gemini with rich curated fallback)
  const handleGenerateAIProposal = async (customTheme?: string) => {
    setAiLoading(true);
    setAiError(null);

    // O tema da semana inserido pela monitora é prioridade obrigatória; se vazio, a IA sugere
    const currentThemeText = customTheme !== undefined ? customTheme : (weekTheme.trim() || aiTheme.trim());
    const themeQuery = currentThemeText ? currentThemeText : undefined;

    // Fonte prioritária e mandatória: Quadro de Atribuições vinculado à turma selecionada
    const turmaAtribuicao = resolveAtribuicaoForTurma(turma, effectiveAtribuicoes, users);
    const turmaAdis = [turmaAtribuicao.adiName?.trim()].filter(Boolean) as string[];
    const turmaMonitors = [
      turmaAtribuicao.monitoraName?.trim(),
      turmaAtribuicao.monitoraAssistenteName?.trim(),
    ].filter(Boolean) as string[];

    // Fallback geral apenas se a turma não tiver atribuições preenchidas no quadro
    const activeStaff = (users || []).filter((u) => u.status !== 'INATIVO');
    const fallbackAdis = activeStaff
      .filter(
        (u) =>
          u.role === 'auxiliar' ||
          (u.cargoLabel && u.cargoLabel.toLowerCase().includes('adi')) ||
          (u.cargoLabel && u.cargoLabel.toLowerCase().includes('auxiliar'))
      )
      .map((u) => u.name)
      .filter(Boolean);

    const fallbackMonitors = activeStaff
      .filter(
        (u) =>
          u.role === 'professor' ||
          (u.cargoLabel && u.cargoLabel.toLowerCase().includes('monitor')) ||
          (u.cargoLabel && u.cargoLabel.toLowerCase().includes('professor'))
      )
      .map((u) => u.name)
      .filter(Boolean);

    const staffList = {
      adis: turmaAdis.length > 0 ? turmaAdis : (fallbackAdis.length > 0 ? fallbackAdis : ['Patrícia']),
      monitors: turmaMonitors.length > 0 ? turmaMonitors : (fallbackMonitors.length > 0 ? fallbackMonitors : ['Márcia']),
      turmaAtribuicao: {
        adi: turmaAtribuicao.adiName || undefined,
        monitora: turmaAtribuicao.monitoraName || undefined,
        assistente: turmaAtribuicao.monitoraAssistenteName || undefined,
      },
    };

    const targetDate = getDateForDay(dayOfWeek);

    try {
      const result = await fetchGeminiProposal(
        turma,
        category,
        dayOfWeek,
        targetDate,
        themeQuery,
        undefined,
        currentUser,
        staffList
      );

      if (result.success && result.proposal) {
        const prop = result.proposal;
        if (prop.title) setTitle(prop.title);

        // Se a monitora não digitou tema, preenche com o tema pedagógico relevante sugerido pela IA
        if (prop.theme && !weekTheme.trim()) {
          setWeekTheme(prop.theme);
        }

        // Fonte prioritária e mandatória: Quadro de Atribuições vinculado à turma
        const finalAdi = turmaAtribuicao.adiName?.trim() || prop.suggestedAdi || '';
        if (finalAdi) {
          setAdiResponsible(finalAdi);
        }

        const exactTurmaMonitor = turmaAtribuicao.monitoraName?.trim()
          ? (turmaAtribuicao.monitoraAssistenteName?.trim()
              ? `${turmaAtribuicao.monitoraName.trim()} e ${turmaAtribuicao.monitoraAssistenteName.trim()}`
              : turmaAtribuicao.monitoraName.trim())
          : '';
        const finalMonitor = exactTurmaMonitor || prop.suggestedMonitor || '';
        if (finalMonitor) {
          setMonitors(finalMonitor);
        }

        // Formatação estruturada obrigatória da descrição (🎯 OBJETIVO, 🎨 MATERIAIS, 📝 PASSO A PASSO, 💡 DICA PARA A MONITORA)
        const formattedDev = prop.formattedDevelopment || prop.development || '';
        setDevelopment(formattedDev);
        setObjectives(prop.objectives || '');
        setMaterials(prop.materials || '');

        setAiLoading(false);
        return;
      }
    } catch (err: any) {
      console.warn('Aviso na geração com IA (recorrendo ao modelo pedagógico curado):', err);
    }

    // Fallback pedagógico curado de alta fidelidade alinhado à Escola Crescer
    const curated = generateCuratedProposal(turma, category, themeQuery);
    setTitle(curated.title);
    setDevelopment(curated.formattedDevelopment || curated.development);
    setObjectives(curated.objectives);
    setMaterials(curated.materials);

    if (curated.theme && !weekTheme.trim()) {
      setWeekTheme(curated.theme);
    }

    const fallbackResolvedAdi = turmaAtribuicao.adiName?.trim() || staffList.adis[0] || '';
    if (fallbackResolvedAdi) {
      setAdiResponsible(fallbackResolvedAdi);
    }

    const fallbackResolvedMonitor =
      (turmaAtribuicao.monitoraName?.trim()
        ? (turmaAtribuicao.monitoraAssistenteName?.trim()
            ? `${turmaAtribuicao.monitoraName.trim()} e ${turmaAtribuicao.monitoraAssistenteName.trim()}`
            : turmaAtribuicao.monitoraName.trim())
        : staffList.monitors.join(' e ')) || '';
    if (fallbackResolvedMonitor) {
      setMonitors(fallbackResolvedMonitor);
    }

    setAiLoading(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!title.trim()) {
      alert('Por favor, informe a Atividade Proposta.');
      return;
    }

    const savedDesc = development.trim();
    const savedTitle = title.trim();
    const savedObj = objectives.trim();
    const targetYear = initialPlan?.year || year;
    const targetWeekNumber = initialPlan?.weekNumber || weekNumber;

    // Recalcula a data correta caso o dia da semana tenha sido alterado na edição/criação
    const primaryDate =
      initialPlan?.dayOfWeek && initialPlan.dayOfWeek !== dayOfWeek
        ? getDateForDay(dayOfWeek)
        : initialPlan?.date || getDateForDay(dayOfWeek);

    const isVacationPlan = Boolean(
      effectiveVacationMode ||
        isDateInVacationPeriod(primaryDate) ||
        (initialPlan?.id && initialPlan.id.startsWith('plan_ferias_')) ||
        initialPlan?.isCursoFerias
    );

    const resolvedCategory =
      category.trim() ||
      (isVacationPlan ? 'Atividade de Férias' : availableCategories[0] || 'Acolhimento');
    const resolvedTimeSlot =
      timeSlot.trim() ||
      (isVacationPlan ? '' : turno === 'manha' ? '08:30 - 09:45' : '13:30 - 14:45');
    const resolvedTurno: 'manha' | 'tarde' =
      turno || (resolvedTimeSlot ? inferTurnoFromTimeSlot(resolvedTimeSlot) : 'manha');

    const currentAllPlans = existingPlans && existingPlans.length > 0 ? existingPlans : loadSemanarioPlans();
    const cleanAllPlans = deduplicateSemanarioPlans(currentAllPlans);

    const findExistingPlanForSlot = (
      targetTurma: string,
      targetDay: DayOfWeek,
      targetDateStr: string,
      targetCat: string,
      targetTime: string,
      targetTitleStr: string
    ): SemanarioPlan | undefined => {
      const normTargetTurma = normalizeKeyComponent(targetTurma);
      const normTargetCat = normalizeKeyComponent(targetCat);
      const normTargetTime = normalizeTimeKey(targetTime);
      const normTargetTitle = normalizeKeyComponent(targetTitleStr);

      return cleanAllPlans.find((p) => {
        const sameWeek =
          (Number(p.weekNumber) === targetWeekNumber && Number(p.year) === targetYear) ||
          ((!p.weekNumber || Number(p.weekNumber) === 0) && p.date === targetDateStr);
        if (!sameWeek) return false;

        if (normalizeKeyComponent(p.turma) !== normTargetTurma) return false;

        const pDay = normalizeDayOfWeek(p.dayOfWeek) || (p.date ? getDayOfWeekFromDate(p.date) : null);
        if (pDay !== targetDay && p.date !== targetDateStr) return false;

        const pCat = normalizeKeyComponent(p.category);
        const pTime = normalizeTimeKey(p.timeSlot);
        const pTitle = normalizeKeyComponent(p.title);

        if (normTargetCat && pCat) {
          if (pCat !== normTargetCat) return false;
          if (normTargetTime && pTime && pTime !== normTargetTime) {
            return Boolean(normTargetTitle && pTitle === normTargetTitle);
          }
          return true;
        }
        return Boolean(normTargetTime && pTime === normTargetTime && normTargetTitle && pTitle === normTargetTitle);
      });
    };

    const buildDeterministicSlotId = (
      targetTurma: string,
      targetDay: DayOfWeek,
      targetCat: string,
      targetTime: string
    ): string | null => {
      const blocks = getScheduleBlocksForTurma(targetTurma, targetDay, schedules);
      const normCat = normalizeKeyComponent(targetCat);
      const normTime = normalizeTimeKey(targetTime);
      const matchingBlock =
        blocks.find(
          (b) =>
            normalizeKeyComponent(b.activityId) === normCat &&
            normalizeTimeKey(`${b.startTime} - ${b.endTime}`) === normTime
        ) ||
        blocks.find((b) => normalizeKeyComponent(b.activityId) === normCat);
      if (!matchingBlock) return null;
      const safeTurmaId = targetTurma.replace(/\s+/g, '_').toLowerCase();
      const safeCatId = (matchingBlock.activityId || targetCat).replace(/\s+/g, '_').toLowerCase();
      const safeTime = (matchingBlock.startTime || '').replace(':', '');
      return `plan_sched_${safeTurmaId}_${targetDay}_${safeCatId}_${safeTime}_w${targetWeekNumber}_${targetYear}`;
    };

    // Identifica se o plano original veio de um bloco-base do Curso de Férias (ex: manha_1, tarde_2)
    const matchedVacationBaseSlot = isVacationPlan
      ? VACATION_BASE_SLOTS.find(
          (slot) => Boolean(initialPlan?.id && initialPlan.id.includes(`_${slot.slotKey}_`))
        )
      : undefined;

    // Se o usuário mudou turma ou dia (ou categoria no modo regular), não sobrescrever o ID do slot anterior.
    // No Curso de Férias, editar o nome da modalidade em-place preserva o ID do bloco para não duplicar o slot base.
    const slotChanged = Boolean(
      initialPlan?.id &&
        ((initialPlan.turma && normalizeKeyComponent(initialPlan.turma) !== normalizeKeyComponent(turma)) ||
          (initialPlan.dayOfWeek && normalizeDayOfWeek(initialPlan.dayOfWeek) !== dayOfWeek) ||
          (!isVacationPlan &&
            initialPlan.category &&
            normalizeKeyComponent(initialPlan.category) !== normalizeKeyComponent(resolvedCategory)))
    );

    const existingPrimaryMatch = findExistingPlanForSlot(
      turma,
      dayOfWeek,
      primaryDate,
      resolvedCategory,
      resolvedTimeSlot,
      savedTitle
    );

    const primaryId =
      initialPlan?.id && !slotChanged
        ? initialPlan.id
        : existingPrimaryMatch?.id ||
          (isVacationPlan && matchedVacationBaseSlot
            ? buildVacationSlotPlanId(turma, dayOfWeek, matchedVacationBaseSlot.slotKey, targetWeekNumber, targetYear)
            : buildDeterministicSlotId(turma, dayOfWeek, resolvedCategory, resolvedTimeSlot)) ||
          `${isVacationPlan ? 'plan_ferias_custom_' : 'plan_'}${Date.now()}_w${targetWeekNumber}_${targetYear}_${Math.random().toString(36).substring(2, 7)}`;

    const hadInitialDesc = Boolean(
      !slotChanged &&
        (initialPlan?.development || (initialPlan as any)?.descricao || '').trim()
    );

    const primaryPlan: SemanarioPlan = {
      id: primaryId,
      turma,
      weekNumber: targetWeekNumber,
      year: targetWeekNumber ? targetYear : year,
      date: primaryDate,
      dayOfWeek,
      timeSlot: resolvedTimeSlot,
      turno: resolvedTurno,
      ...(isVacationPlan ? { isCursoFerias: true } : {}),
      weekTheme: weekTheme.trim() || undefined,
      category: resolvedCategory,
      title: savedTitle,
      adiResponsible: adiResponsible.trim() || undefined,
      monitors: monitors.trim() || undefined,
      teacherName: (adiResponsible.trim() || monitors.trim() || currentUser?.name || 'Educador(a) do Integral').trim(),
      objectives: savedObj || undefined,
      development: savedDesc,
      materials: materials.trim() || undefined,
      status,
      substitutionReason: status === 'substituida' ? substitutionReason.trim() : undefined,
      photos: photos.length > 0 ? photos : undefined,
      notes: notes.trim() || undefined,
      createdAt: (!slotChanged ? initialPlan?.createdAt : undefined) || existingPrimaryMatch?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser?.name || 'Coordenação/Professor',
      ...({
        descricao: savedDesc,
        conteudo: savedObj || savedDesc,
        proposta: savedTitle,
        isSavedByUser: true,
        hasSavedContent: Boolean(savedDesc || savedTitle || savedObj),
        isPlaceholder: false,
        explicitModalEdit: true,
        allowClearDescription: hadInitialDesc && !savedDesc,
      } as any),
    };

    // Replicate across selected target turmas and selected days of the week
    const targetTurmas = [turma, ...selectedCopyTurmas.filter((t) => t !== turma)];
    const targetDays = [dayOfWeek, ...selectedCopyDays.filter((d) => d !== dayOfWeek)];

    const replicatedPlans: SemanarioPlan[] = [];
    let replicaIndex = 1;

    for (const t of targetTurmas) {
      for (const d of targetDays) {
        // Skip the primary plan itself which is (turma, dayOfWeek)
        if (t === turma && d === dayOfWeek) {
          continue;
        }

        const targetDate = getDateForDay(d);
        const targetIsVacation = Boolean(isVacationPlan || isDateInVacationPeriod(targetDate));

        // No modo regular, alinha ao horário oficial da mesma categoria na grade daquela turma/dia;
        // No Curso de Férias, preserva exatamente o horário, turno, modalidade e monitora editados!
        let targetTimeSlot = resolvedTimeSlot;
        if (!targetIsVacation) {
          const targetBlocks = getScheduleBlocksForTurma(t, d, schedules);
          const normCat = normalizeKeyComponent(resolvedCategory);
          const matchingCategoryBlocks = targetBlocks.filter(
            (b) => normalizeKeyComponent(b.activityId) === normCat
          );
          if (matchingCategoryBlocks.length > 0) {
            const sameTimeBlock = matchingCategoryBlocks.find(
              (b) => normalizeTimeKey(`${b.startTime} - ${b.endTime}`) === normalizeTimeKey(resolvedTimeSlot)
            );
            const chosenBlock = sameTimeBlock || matchingCategoryBlocks[0];
            if (chosenBlock && (t !== turma || d !== dayOfWeek || !targetTimeSlot)) {
              targetTimeSlot = `${chosenBlock.startTime} - ${chosenBlock.endTime}`;
            }
          }
        }

        // Trava de Deduplicação / Reescrita Inteligente (Upsert) estritamente dentro da mesma semana e modalidade
        const existingMatch = findExistingPlanForSlot(
          t,
          d,
          targetDate,
          resolvedCategory,
          targetTimeSlot,
          savedTitle
        );

        const replicaId =
          existingMatch?.id ||
          (targetIsVacation && matchedVacationBaseSlot
            ? buildVacationSlotPlanId(t, d, matchedVacationBaseSlot.slotKey, targetWeekNumber, targetYear)
            : !targetIsVacation
            ? buildDeterministicSlotId(t, d, resolvedCategory, targetTimeSlot)
            : null) ||
          `${targetIsVacation ? 'plan_ferias_custom_' : 'plan_'}${Date.now()}_${replicaIndex++}_w${targetWeekNumber}_${targetYear}_${d}_${Math.random().toString(36).substring(2, 7)}`;

        replicatedPlans.push({
          ...primaryPlan,
          id: replicaId,
          turma: t,
          weekNumber: targetWeekNumber,
          year: targetYear,
          dayOfWeek: d,
          date: targetDate,
          timeSlot: targetTimeSlot,
          turno: resolvedTurno,
          ...(targetIsVacation ? { isCursoFerias: true } : {}),
          status: copyExecutionRecords ? status : 'pendente',
          substitutionReason: copyExecutionRecords && status === 'substituida' ? substitutionReason.trim() : undefined,
          photos: copyExecutionRecords && photos.length > 0 ? [...photos] : undefined,
          notes: copyExecutionRecords && notes.trim() ? notes.trim() : undefined,
          createdAt: existingMatch?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          ...({
            descricao: savedDesc,
            conteudo: savedObj || savedDesc,
            proposta: savedTitle,
            isSavedByUser: true,
            hasSavedContent: Boolean(savedDesc || savedTitle || savedObj),
            isPlaceholder: false,
            explicitModalEdit: true,
            allowClearDescription: false,
          } as any),
        });
      }
    }

    if (replicatedPlans.length > 0) {
      const allToUpsert = [primaryPlan, ...replicatedPlans];
      if (onBatchSave) {
        onBatchSave(allToUpsert);
      } else {
        allToUpsert.forEach((p) => onSave(p));
      }
    } else {
      onSave(primaryPlan);
    }

    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 my-auto">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xl">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-base font-extrabold text-white">
                  {initialPlan?.id ? 'Editar Proposta' : 'Nova Proposta do Semanário'}
                </h3>
                {effectiveVacationMode && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-400 text-slate-950">
                    ☀️ Curso de Férias
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Semana {weekNumber} • Ano {year} • {effectiveVacationMode ? 'Turmas 2027 (Manhã + Tarde)' : 'Programa Integral'}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => setShowAiPanel(!showAiPanel)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition-all cursor-pointer ${
                showAiPanel
                  ? 'bg-amber-400 text-slate-950 shadow-md'
                  : 'bg-slate-800 text-amber-300 hover:bg-slate-700 border border-amber-500/30'
              }`}
              title="Gerador Assistido por IA (Gemini)"
            >
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>{showAiPanel ? 'Ocultar IA' : 'Assistente IA'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* AI Assistant Banner / Generator Panel */}
        {showAiPanel && (
          <div className="bg-gradient-to-r from-indigo-950 via-slate-900 to-amber-950 text-white p-4 border-b border-indigo-800/40 animate-in slide-in-from-top-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 space-y-2">
                <div className="flex items-center space-x-2">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                    Gerador de Propostas Pedagógicas Inteligente
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  Gere proposta acolhedora, dinâmica prática e materiais para a turma{' '}
                  <strong className="text-white">{turma}</strong> na categoria{' '}
                  <strong className="text-amber-200">{category || 'selecionada'}</strong>.
                </p>

                <div className="flex flex-col sm:flex-row items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={aiTheme}
                    onChange={(e) => setAiTheme(e.target.value)}
                    placeholder="Tema ou foco (ex: Perdoar como Jesus nos ensinou, Primavera, Emoções)..."
                    className="w-full sm:flex-1 px-3 py-2 bg-slate-800/90 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:border-amber-400"
                  />
                  <div className="flex items-center space-x-2 w-full sm:w-auto">
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={() => handleGenerateAIProposal()}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold rounded-xl text-xs flex items-center justify-center space-x-1.5 transition-all shadow-sm cursor-pointer shrink-0 w-full sm:w-auto"
                    >
                      {aiLoading ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Gerando...</span>
                        </>
                      ) : (
                        <>
                          <Zap className="w-3.5 h-3.5" />
                          <span>{title ? 'Regerar com IA' : 'Gerar com IA'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* Top Context Bar: Turma, Dia da Semana, Turno & Horário */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {effectiveVacationMode ? `Turma 2027 (${turmas.length} turmas)` : `Turma Oficial (${turmas.length} turmas)`}
                </label>
                <select
                  value={turma}
                  onChange={(e) => handleTurmaChange(e.target.value)}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                >
                  {turmas.map((t, tIdx) => (
                    <option key={`${t}-${tIdx}`} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Dia da Semana
                </label>
                <select
                  value={dayOfWeek}
                  onChange={(e) => handleDayOfWeekChange(e.target.value as DayOfWeek)}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                >
                  <option value="segunda">Segunda-feira</option>
                  <option value="terca">Terça-feira</option>
                  <option value="quarta">Quarta-feira</option>
                  <option value="quinta">Quinta-feira</option>
                  <option value="sexta">Sexta-feira</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Turno
                </label>
                <div className="grid grid-cols-2 gap-1 bg-white border border-slate-200 rounded-xl p-0.5">
                  <button
                    type="button"
                    onClick={() => setTurno('manha')}
                    className={`py-1 px-2 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                      turno === 'manha'
                        ? 'bg-amber-400 text-slate-950 shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    ☀️ Manhã
                  </button>
                  <button
                    type="button"
                    onClick={() => setTurno('tarde')}
                    className={`py-1 px-2 rounded-lg text-[11px] font-extrabold transition-all cursor-pointer ${
                      turno === 'tarde'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    🌤️ Tarde
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Horário / Faixa
                </label>
                <input
                  type="text"
                  value={timeSlot}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setTimeSlot(nextVal);
                    if (/\d{1,2}[:h]\d{0,2}/.test(nextVal)) {
                      setTurno(inferTurnoFromTimeSlot(nextVal));
                    }
                  }}
                  placeholder="Ex: 09:00 - 10:00 (opcional)"
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            </div>
          </div>

          {/* Sequential Grid Structure Requested */}
          
          {/* 1. Tema da Semana */}
          <div>
            <label className="block text-xs font-bold text-slate-800 mb-1">
              Tema da Semana
            </label>
            <input
              type="text"
              value={weekTheme}
              onChange={(e) => setWeekTheme(e.target.value)}
              placeholder={effectiveVacationMode ? 'Ex: Semana da Aventura Aquática & Culinária' : 'Ex: Perdoar como Jesus nos ensinou'}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {/* 2. Categoria / Modalidade (Editável + Catálogo) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800">
                Modalidade / Categoria (editável livremente)
              </label>
              {isTurmaEligibleForProjeto(turma) && (
                <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.2 rounded-md border border-rose-200">
                  Projeto Habilitado (3º ao 6º Ano)
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-7 relative">
                <input
                  type="text"
                  list="modal-category-suggestions"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Digite qualquer modalidade (ex: Oficina de Culinária, Gincana Aquática, Natação...)"
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
                <datalist id="modal-category-suggestions">
                  {modalitySuggestionOptions.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
              <div className="sm:col-span-5">
                <select
                  value={modalitySuggestionOptions.includes(category) ? category : ''}
                  onChange={(e) => {
                    if (e.target.value) setCategory(e.target.value);
                  }}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 cursor-pointer"
                  title="Selecionar rapidamente uma modalidade do catálogo"
                >
                  <option value="">Escolher do catálogo...</option>
                  {modalitySuggestionOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 3. Atividade Proposta */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-800 flex items-center space-x-1">
                <span>Atividade Proposta</span>
                <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => handleGenerateAIProposal()}
                className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
                title="Sugerir atividade estruturada com Inteligência Artificial"
              >
                {aiLoading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-600" />
                    <span className="text-amber-700">Sugerindo com IA...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                    <span>Sugerir com IA</span>
                  </>
                )}
              </button>
            </div>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex: Crescendo com Jesus"
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
            />
          </div>

          {/* 4. ADI Responsável & 5. Monitora(s) (Digitação livre aceita) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                ADI Responsável <span className="text-[10px] font-medium text-slate-500">(livre ou lista)</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  list="adi-suggestions"
                  value={adiResponsible}
                  onChange={(e) => setAdiResponsible(e.target.value)}
                  placeholder="Ex: Patrícia ou digite outro nome..."
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
                <datalist id="adi-suggestions">
                  {staffSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Monitora(s) / Responsável <span className="text-[10px] font-medium text-slate-500">(digitação livre)</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  list="monitors-suggestions"
                  value={monitors}
                  onChange={(e) => setMonitors(e.target.value)}
                  placeholder="Digite livremente (ex: Tia Carla - Apoio Manhã) ou selecione..."
                  className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
                <datalist id="monitors-suggestions">
                  {staffSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
              <p className="text-[10px] text-slate-500 mt-1">
                Aceita nomes avulsos de outros setores sem necessidade de cadastro em Usuários.
              </p>
            </div>
          </div>

          {/* 6. Descrição (Caixa de texto expansível para detalhar o passo a passo da proposta) */}
          <div>
            <label className="block text-xs font-bold text-slate-800 mb-1">
              Descrição
            </label>
            <textarea
              rows={6}
              value={development}
              onChange={(e) => setDevelopment(e.target.value)}
              placeholder="Descreva o passo a passo detalhado da proposta: acolhimento, desenvolvimento da atividade, dinâmica pedagógica e encerramento..."
              className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 leading-relaxed resize-y"
            />
          </div>

          {/* 1. Copiar para quais dias da semana? (Opcional) */}
          <div className="p-4 bg-indigo-50/50 border border-indigo-200/90 rounded-2xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsCopyDaysOpen(!isCopyDaysOpen)}
                className="flex items-center space-x-2 text-xs font-extrabold text-indigo-950 hover:text-indigo-700 transition-colors cursor-pointer text-left"
              >
                <div className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-xs">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="flex items-center space-x-2">
                  <span className="text-sm font-black text-indigo-950">Copiar para quais dias da semana?</span>
                  {selectedCopyDays.length > 0 ? (
                    <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white shadow-xs">
                      {selectedCopyDays.length} {selectedCopyDays.length === 1 ? 'selecionado' : 'selecionados'}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-indigo-600/80 bg-indigo-100/70 px-2 py-0.5 rounded-full">
                      Opcional
                    </span>
                  )}
                </div>
                {isCopyDaysOpen ? (
                  <ChevronUp className="w-4 h-4 text-indigo-600 ml-1" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-indigo-600 ml-1" />
                )}
              </button>

              {/* Botões Auxiliares de Ação Rápida */}
              <div className="flex items-center space-x-2 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={handleSelectAllCopyDays}
                  className="px-2.5 py-1.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-300 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center space-x-1.5 active:scale-95"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Selecionar Todos</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearCopyDays}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95"
                >
                  Limpar
                </button>
              </div>
            </div>

            {/* Conteúdo Expansível: Grade de Dias da Semana (Checkboxes) */}
            {isCopyDaysOpen && (
              <div className="space-y-3 pt-3 border-t border-indigo-200/80 animate-in fade-in">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                    Selecione os dias letivos de destino para replicar esta atividade:
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                    {SCHOOL_DAYS.map((d) => {
                      const isCurrentOrigin = d.key === dayOfWeek;
                      const isSelected = selectedCopyDays.includes(d.key);

                      return (
                        <div
                          key={d.key}
                          onClick={() => {
                            if (!isCurrentOrigin) handleToggleCopyDay(d.key);
                          }}
                          className={`flex items-center space-x-2 p-2.5 rounded-xl border text-xs font-bold transition-all select-none ${
                            isCurrentOrigin
                              ? 'bg-slate-100/90 text-slate-400 border-slate-200 cursor-not-allowed opacity-75'
                              : isSelected
                              ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-500/20 cursor-pointer'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 cursor-pointer'
                          }`}
                        >
                          <div className="shrink-0">
                            {isCurrentOrigin ? (
                              <CheckCircle2 className="w-4 h-4 text-slate-400" />
                            ) : isSelected ? (
                              <CheckSquare className="w-4 h-4 text-white" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="truncate">
                            <span className="truncate block leading-tight">{d.label}</span>
                            {isCurrentOrigin && (
                              <span className="text-[9px] font-medium text-slate-500 block leading-tight mt-0.5">
                                Dia Atual
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2. Copiar para quais turmas? (Opcional) */}
          <div className="p-4 bg-indigo-50/50 border border-indigo-200/90 rounded-2xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsCopySectionOpen(!isCopySectionOpen)}
                className="flex items-center space-x-2 text-xs font-extrabold text-indigo-950 hover:text-indigo-700 transition-colors cursor-pointer text-left"
              >
                <div className="p-1.5 bg-indigo-600 text-white rounded-lg shadow-xs">
                  <Copy className="w-4 h-4" />
                </div>
                <div className="flex items-center space-x-2">
                  <span className="text-sm font-black text-indigo-950">Copiar para quais turmas?</span>
                  {selectedCopyTurmas.length > 0 ? (
                    <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-indigo-600 text-white shadow-xs">
                      {selectedCopyTurmas.length} {selectedCopyTurmas.length === 1 ? 'selecionada' : 'selecionadas'}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-indigo-600/80 bg-indigo-100/70 px-2 py-0.5 rounded-full">
                      Opcional
                    </span>
                  )}
                </div>
                {isCopySectionOpen ? (
                  <ChevronUp className="w-4 h-4 text-indigo-600 ml-1" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-indigo-600 ml-1" />
                )}
              </button>

              {/* Botões de Ação Rápida */}
              <div className="flex items-center space-x-2 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={() => {
                    setIsCopySectionOpen(true);
                    handleSelectAllCopyTurmas();
                  }}
                  className="px-2.5 py-1.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-300 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center space-x-1.5 active:scale-95"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Selecionar Todas</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearCopyTurmas}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95"
                >
                  Limpar
                </button>
              </div>
            </div>

            {/* Conteúdo Expansível: Grade de Seleção de Turmas & Cópia de Mídias */}
            {isCopySectionOpen && (
              <div className="space-y-3 pt-3 border-t border-indigo-200/80 animate-in fade-in">
                {/* Grade de Seleção de Turmas (Checkboxes) */}
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                    Selecione as turmas de destino para replicar este planejamento:
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                    {turmas.map((t, tIdx) => {
                      const isCurrentOrigin = t === turma;
                      const isSelected = selectedCopyTurmas.includes(t);

                      return (
                        <div
                          key={`${t}-${tIdx}`}
                          onClick={() => {
                            if (!isCurrentOrigin) handleToggleCopyTurma(t);
                          }}
                          className={`flex items-center space-x-2 p-2.5 rounded-xl border text-xs font-bold transition-all select-none ${
                            isCurrentOrigin
                              ? 'bg-slate-100/90 text-slate-400 border-slate-200 cursor-not-allowed opacity-75'
                              : isSelected
                              ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs ring-2 ring-indigo-500/20 cursor-pointer'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 cursor-pointer'
                          }`}
                        >
                          <div className="shrink-0">
                            {isCurrentOrigin ? (
                              <CheckCircle2 className="w-4 h-4 text-slate-400" />
                            ) : isSelected ? (
                              <CheckSquare className="w-4 h-4 text-white" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="truncate">
                            <span className="truncate block leading-tight">{t}</span>
                            {isCurrentOrigin && (
                              <span className="text-[9px] font-medium text-slate-500 block leading-tight mt-0.5">
                                Turma Atual
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Opção de Cópia de Registros e Mídias */}
                <div className="pt-2.5 border-t border-indigo-200/70">
                  <label className="flex items-start space-x-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={copyExecutionRecords}
                      onChange={(e) => setCopyExecutionRecords(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-4 w-4 cursor-pointer"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-bold text-slate-900 block">
                        Copiar também o registro de realização?
                      </span>
                      <p className="text-[11px] font-semibold text-indigo-900 bg-indigo-100/80 px-3 py-1.5 rounded-xl border border-indigo-200/80 leading-relaxed">
                        💡 Se houver fotos, vídeos e justificativas salvas para esta atividade na turma atual, eles também serão copiados para a turma de destino.
                      </p>
                    </div>
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* 3. Status de Execução da Atividade */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-2">
                Status de Execução da Atividade
              </label>
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setStatus('realizada')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                    status === 'realizada'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-400 ring-2 ring-emerald-500/20'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Realizada</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatus('pendente')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                    status === 'pendente'
                      ? 'bg-slate-100 text-slate-800 border-slate-400 ring-2 ring-slate-400/20'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Clock className="w-4 h-4 text-slate-500" />
                  <span>Pendente</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatus('substituida')}
                  className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center space-x-2 transition-all cursor-pointer ${
                    status === 'substituida'
                      ? 'bg-amber-50 text-amber-900 border-amber-400 ring-2 ring-amber-500/20'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <RefreshCw className="w-4 h-4 text-amber-600" />
                  <span>Substituída</span>
                </button>
              </div>
            </div>

            {/* Substitution Reason Box */}
            {status === 'substituida' && (
              <div className="pt-2 border-t border-slate-200 animate-in fade-in">
                <label className="block text-xs font-bold text-amber-900 mb-1">
                  Motivo da Substituição da Atividade *
                </label>
                <input
                  type="text"
                  required={status === 'substituida'}
                  value={substitutionReason}
                  onChange={(e) => setSubstitutionReason(e.target.value)}
                  placeholder="Ex: Condição climática chuvosa, reorganização do cronograma comemorativo..."
                  className="w-full px-3 py-2 bg-white border border-amber-300 rounded-xl text-xs text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
            )}
          </div>

          {/* 4. Registros da Atividade (com o botão de anexar fotos) */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700 flex items-center space-x-1.5">
                <ImageIcon className="w-4 h-4 text-indigo-600" />
                <span>Registros da Atividade ({photos.length})</span>
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center space-x-1 cursor-pointer bg-indigo-50 px-2.5 py-1 rounded-lg border border-indigo-200 hover:bg-indigo-100 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Anexar Foto</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleImageUpload}
              className="hidden"
            />

            {photos.length === 0 ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-200 bg-white/70 rounded-xl p-4 text-center hover:border-indigo-400 hover:bg-indigo-50/30 transition-colors cursor-pointer"
              >
                <Upload className="w-6 h-6 text-slate-400 mx-auto mb-1" />
                <p className="text-xs text-slate-500 font-semibold">
                  Clique para anexar registros fotográficos da realização ou substituição da atividade
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                {photos.map((photo, idx) => (
                  <div
                    key={idx}
                    className="relative group rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-square"
                  >
                    <img
                      src={photo}
                      alt={`Evidência ${idx + 1}`}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemovePhoto(idx)}
                      className="absolute top-1 right-1 p-1 bg-rose-600 text-white rounded-lg opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shadow-md"
                      title="Remover foto"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 bg-white/70 rounded-xl flex flex-col items-center justify-center text-slate-400 hover:text-indigo-600 hover:border-indigo-400 transition-colors cursor-pointer aspect-square"
                >
                  <Upload className="w-5 h-5 mb-0.5" />
                  <span className="text-[10px] font-bold">+ Adicionar</span>
                </div>
              </div>
            )}
          </div>
        </form>

        {/* Modal Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            Cancelar
          </button>

          <div className="flex items-center space-x-2">
            {(() => {
              const extraTurmasCount = selectedCopyTurmas.filter((t) => t !== turma).length;
              const extraDaysCount = selectedCopyDays.filter((d) => d !== dayOfWeek).length;
              const totalCopies = (extraTurmasCount + 1) * (extraDaysCount + 1) - 1;

              return (
                <button
                  type="button"
                  onClick={handleSubmit}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-extrabold shadow-sm transition-all cursor-pointer flex items-center space-x-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {totalCopies > 0
                      ? `Salvar & Replicar (+${totalCopies} ${totalCopies === 1 ? 'cópia' : 'cópias'})`
                      : 'Salvar Proposta'}
                  </span>
                </button>
              );
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};
