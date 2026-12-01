import React, { useState, useMemo } from 'react';
import { useConfirmedAction } from '../hooks/useConfirmedAction';
import { SaveStatusBanner } from './SaveStatusBanner';
import { UserProfile, User, UserRole, UserStatus, ActivityType, ActivityItem, ScheduleBlock, HolidayItem, RegimeTrabalho, TabType, AVAILABLE_APP_TABS, ALL_APP_TAB_IDS, WorkLocation } from '../types';
import { TURMAS_LIST, REMOVED_CATEGORY_NAMES } from '../data/initialData';
import {
  getRoleBadgeStyle,
  isCoordenador,
  formatBirthDateToDisplay,
  canManageStudents,
  canMarkAttendance,
  isUserActive,
  isUserDismissed,
  isUserInactiveOrDismissed,
  getUserStatus,
  getUserStatusBadge,
  normalizeAndDeduplicateUsers,
  UnifiedCargoCategory,
  detectCargoCategory,
  getProfessorPJOficina,
  getUnifiedCargoDisplay,
  isPurgedUser,
} from '../utils/authUtils';
import { formatDateBR } from '../utils/dateUtils';
import { formatPhoneDisplay, generateWhatsAppUrl } from '../utils/whatsappUtils';
import { sortTurmasPedagogical } from '../utils/turmaUtils';
import { generateUsersReportPDF } from '../utils/pdfGenerator';
import { calculateDynamicTetoPrestador } from '../services/DemonstrativoService';
import { calculateCargaSemanalFixa } from '../services/FolhaService';
import {
  calculateDailyHoursFromSchedule,
  formatMinutesToTime,
  formatMinutesToHoursAndMinutes,
  parseHoursAndMinutesStringToMinutes,
  isContinuousShift,
  parseContractSchedule,
} from '../utils/pontoUtils';
import { ActivityBadge, renderActivityIcon, renderActivityIconOrImage, BASE_AVAILABLE_ICONS, detectIconFromActivityName } from './ActivityBadge';
import { ScheduleManager } from './ScheduleManager';
import { HolidayManager } from './HolidayManager';
import { fetchAllUsersDirectFromServer } from '../firebase';
import {
  ShieldCheck,
  GraduationCap,
  UserCheck,
  UserPlus,
  Search,
  Edit3,
  Trash2,
  CheckCircle2,
  XCircle,
  Mail,
  Phone,
  MessageSquare,
  Lock,
  KeyRound,
  ShieldAlert,
  Save,
  Users,
  Check,
  Info,
  Sparkles,
  Plus,
  Calendar,
  CalendarDays,
  CalendarOff,
  BookOpen,
  Cpu,
  Palette,
  Dumbbell,
  Gamepad2,
  Layers,
  Award,
  Trophy,
  Activity as ActivityIcon,
  Music,
  Music2,
  Waves,
  Clock,
  Briefcase,
  Building2,
  DollarSign,
  HeartHandshake,
  HandHeart,
  Heart,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  Upload,
  Image as ImageIcon,
  FileImage,
  X,
  RefreshCw,
  MapPin,
  FileText,
  CheckSquare,
} from 'lucide-react';

interface UserManagementProps {
  currentUser: UserProfile | null;
  users: UserProfile[];
  activitiesList: ActivityItem[];
  turmas?: string[];
  schedules?: ScheduleBlock[];
  holidays?: HolidayItem[];
  onSaveUser: (user: UserProfile) => void | Promise<void>;
  onDeleteUser: (userId: string, email?: string) => void | Promise<void>;
  onSaveActivity: (activity: ActivityItem) => void;
  onDeleteActivity: (activityId: string) => void;
  onSaveScheduleBlock?: (block: ScheduleBlock) => void;
  onDeleteScheduleBlock?: (id: string) => void;
  onBatchSaveSchedules?: (
    blocks: ScheduleBlock[],
    deletedIds?: string[],
    newOrUpdatedOnly?: ScheduleBlock[]
  ) => void;
  onSaveHoliday?: (holiday: HolidayItem) => void;
  onDeleteHoliday?: (id: string) => void;
  onBatchSaveHolidays?: (holidays: HolidayItem[]) => void;
  onForceReloadUsers?: () => Promise<void>;
}

export const UserManagement: React.FC<UserManagementProps> = ({
  currentUser,
  users,
  activitiesList,
  turmas,
  schedules = [],
  holidays = [],
  onSaveUser,
  onDeleteUser,
  onSaveActivity,
  onDeleteActivity,
  onSaveScheduleBlock,
  onDeleteScheduleBlock,
  onBatchSaveSchedules,
  onSaveHoliday,
  onDeleteHoliday,
  onBatchSaveHolidays,
  onForceReloadUsers,
}) => {
  const isAdmin = isCoordenador(currentUser);

  // Dynamic icon library: merges base Lucide presets with any custom icons found in existing/saved activities
  const availableIconList = useMemo(() => {
    const map = new Map<string, { id: string; label: string }>();
    BASE_AVAILABLE_ICONS.forEach((ic) => {
      map.set(ic.id, ic);
    });

    activitiesList.forEach((act) => {
      if (act.icon && !map.has(act.icon)) {
        map.set(act.icon, {
          id: act.icon,
          label: `${act.name} / Personalizado`,
        });
      }
    });

    return Array.from(map.values());
  }, [activitiesList]);

  const availableTurmas = useMemo(() => {
    const rawList = turmas && turmas.length > 0 ? turmas : TURMAS_LIST;
    return sortTurmasPedagogical(rawList);
  }, [turmas]);

  // Sub-tab switcher state
  const [activeSubTab, setActiveSubTab] = useState<'users' | 'activities' | 'schedules' | 'holidays'>('users');

  // Cargo Filter Labels e Opções Unificadas
  const CARGO_FILTER_LABELS: Record<UnifiedCargoCategory, string> = {
    coordenador: 'Coordenador (Admin)',
    auxiliar_adi: 'Auxiliar (ADI)',
    professor_horista: 'Professor Horista (CLT)',
    professor_prestador: 'Professor Prestador (PJ)',
    monitor: 'Monitor',
    nutricionista: 'Nutricionista',
  };

  const CARGO_FILTER_OPTIONS: { id: 'TODOS' | UnifiedCargoCategory; label: string }[] = [
    { id: 'TODOS', label: 'Todos os Cargos' },
    { id: 'coordenador', label: 'Coordenador (Admin)' },
    { id: 'auxiliar_adi', label: 'Auxiliar (ADI)' },
    { id: 'professor_horista', label: 'Professor Horista (CLT)' },
    { id: 'professor_prestador', label: 'Professor Prestador (PJ)' },
    { id: 'monitor', label: 'Monitor' },
    { id: 'nutricionista', label: 'Nutricionista' },
  ];

  // Search & Filter state for Users
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'TODOS' | UnifiedCargoCategory>('TODOS');
  const [statusFilter, setStatusFilter] = useState<'TODOS' | 'ATIVOS' | 'INATIVOS'>('ATIVOS');
  const [isReloadingUsers, setIsReloadingUsers] = useState(false);

  // User Editing state
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [isNewUserModalOpen, setIsNewUserModalOpen] = useState(false);
  const [userToDelete, setUserToDelete] = useState<UserProfile | null>(null);

  // Modal de Personalização de Colunas do Relatório em PDF
  const [isExportPdfModalOpen, setIsExportPdfModalOpen] = useState(false);
  const [selectedPdfColumns, setSelectedPdfColumns] = useState<string[]>([
    'nome',
    'telefone',
  ]);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Confirmed Action Hooks para gravação resiliente com feedback em tempo real
  const userAction = useConfirmedAction();
  const modalAction = useConfirmedAction();
  const [pendingActionLabel, setPendingActionLabel] = useState<string>('');

  // User Form State
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formBirthDate, setFormBirthDate] = useState('1990-01-01');
  const [formRole, setFormRole] = useState<UserRole>('professor');
  const [formStatus, setFormStatus] = useState<UserStatus>('ATIVO');
  const [formStartDate, setFormStartDate] = useState('');
  const [formDataDesligamento, setFormDataDesligamento] = useState('');
  const [formMotivoDesligamento, setFormMotivoDesligamento] = useState('');
  const [formPin, setFormPin] = useState('1234');
  const [formActivities, setFormActivities] = useState<ActivityType[]>([]);
  const [formTurmas, setFormTurmas] = useState<string[]>([]);
  const [formAllowedTabs, setFormAllowedTabs] = useState<TabType[]>([]);
  const [formCanManageStudents, setFormCanManageStudents] = useState(true);
  const [formCanMarkAttendance, setFormCanMarkAttendance] = useState(true);
  const [formPixKey, setFormPixKey] = useState('');
  const [formWorkShiftType, setFormWorkShiftType] = useState<'continua_6h' | 'padrao_8h' | 'personalizada'>('continua_6h');
  const [formContractSchedule, setFormContractSchedule] = useState('');
  const [formContractDailyHours, setFormContractDailyHours] = useState<number | string>(6);
  const [formContractDailyHoursFormatted, setFormContractDailyHoursFormatted] = useState('6h 00min');
  const [formContractDailyMinutes, setFormContractDailyMinutes] = useState(360);
  const [formBaseSalary, setFormBaseSalary] = useState<number | string>(1200);
  const [formRegimeTrabalho, setFormRegimeTrabalho] = useState<RegimeTrabalho>('mensalista');
  const [formValorHoraAula, setFormValorHoraAula] = useState<number | string>('');
  const [formDuracaoAulaMinutos, setFormDuracaoAulaMinutos] = useState<number | string>(50);
  const [formContractDivisorHours, setFormContractDivisorHours] = useState<number | string>(220);
  const [formAjudaDeCusto, setFormAjudaDeCusto] = useState<number | string>(0);
  const [formCompany, setFormCompany] = useState('GADAL - Gestão e Apoio');
  const [formCargoCategory, setFormCargoCategory] = useState<string>('monitor');
  const [formCargoLabel, setFormCargoLabel] = useState<string>('Monitor / Professor');

  // Helper para detectar a categoria padronizada do cargo a partir dos dados do usuário
  const detectCargoCategory = (user: UserProfile): string => {
    if (user.role === 'coordenador' || (user.email && user.email.toLowerCase() === 'jfernandoveiga1967@gmail.com') || user.id === 'usr_coord_1') {
      return 'coordenador';
    }
    if (user.role === 'nutricionista' || (user.cargoLabel && user.cargoLabel.toLowerCase().includes('nutri'))) {
      return 'nutricionista';
    }
    if (
      user.regimeTrabalho === 'prestador_aula_efetiva' ||
      (user.regimeContratual && user.regimeContratual.toLowerCase().includes('efetiv')) ||
      (user.cargoLabel && user.cargoLabel.toLowerCase().includes('prestador'))
    ) {
      return 'professor_prestador';
    }
    if (
      user.regimeTrabalho === 'professor_horista' ||
      (user.regimeContratual && user.regimeContratual.toLowerCase().includes('horista')) ||
      (user.cargoLabel && user.cargoLabel.toLowerCase().includes('horista'))
    ) {
      return 'professor_horista';
    }
    if (
      user.cargoLabel &&
      (user.cargoLabel.toLowerCase().includes('adi') ||
        (user.role === 'auxiliar' && !user.cargoLabel.toLowerCase().includes('monitor')))
    ) {
      return 'auxiliar_adi';
    }
    if (
      (user.cargoLabel && user.cargoLabel.toLowerCase().includes('monitor')) ||
      user.role === 'auxiliar' ||
      user.role === 'professor'
    ) {
      return 'monitor';
    }
    return 'monitor';
  };

  // Sincronização automática do cargo com regime, permissões e abas liberadas
  const handleCargoCategoryChange = (newCategory: string) => {
    setFormCargoCategory(newCategory);

    switch (newCategory) {
      case 'coordenador':
        setFormRole('coordenador');
        setFormCargoLabel('Coordenador (Administrador)');
        setFormCanManageStudents(true);
        setFormCanMarkAttendance(true);
        setFormAllowedTabs([...ALL_APP_TAB_IDS]);
        break;

      case 'auxiliar_adi':
        setFormRole('auxiliar');
        setFormCargoLabel('Auxiliar (ADI)');
        setFormRegimeTrabalho('mensalista');
        setFormContractDivisorHours(220);
        setFormWorkShiftType('padrao_8h');
        setFormAllowedTabs(['momento', 'frequencia', 'semanario', 'ponto', 'cardapio']);
        break;

      case 'professor_horista':
        setFormRole('professor');
        setFormCargoLabel('Professor Horista (CLT)');
        setFormRegimeTrabalho('professor_horista');
        setFormAllowedTabs(['frequencia', 'semanario', 'ponto', 'relatorio']);
        break;

      case 'professor_prestador':
        setFormRole('professor');
        setFormCargoLabel('Professor Prestador (PJ / Aula Efetiva)');
        setFormRegimeTrabalho('prestador_aula_efetiva');
        if (!formValorHoraAula || Number(formValorHoraAula) <= 0) {
          setFormValorHoraAula(33.06);
        }
        if (!formDuracaoAulaMinutos || Number(formDuracaoAulaMinutos) <= 0) {
          setFormDuracaoAulaMinutos(50);
        }
        setFormAllowedTabs(['frequencia', 'semanario', 'relatorio']);
        break;

      case 'monitor':
        setFormRole('professor');
        setFormCargoLabel('Monitor(a)');
        if (formWorkShiftType !== 'padrao_8h') {
          setFormWorkShiftType('continua_6h');
          if (!formContractSchedule || formContractSchedule.includes('/')) {
            setFormContractSchedule('11:40 - 17:40');
          }
          setFormContractDailyHours(6);
          setFormContractDailyHoursFormatted('6h00min');
          setFormContractDailyMinutes(360);
        }
        setFormRegimeTrabalho('mensalista');
        setFormAllowedTabs(['momento', 'frequencia', 'semanario', 'ponto', 'manual']);
        break;

      case 'nutricionista':
        setFormRole('nutricionista');
        setFormCargoLabel('Nutricionista');
        setFormRegimeTrabalho('mensalista');
        setFormAllowedTabs(['cardapio']);
        break;
    }
  };

  // Dynamic calculation for schedule and lunch interval
  const scheduleCalculation = useMemo(() => {
    return calculateDailyHoursFromSchedule(formContractSchedule);
  }, [formContractSchedule]);

  const handleScheduleInputChange = (val: string) => {
    setFormContractSchedule(val);
    if (val.trim()) {
      const calc = calculateDailyHoursFromSchedule(val);
      if (calc.workedMinutes > 0) {
        setFormContractDailyHours(calc.dailyHours);
        setFormContractDailyHoursFormatted(calc.dailyHoursFormatted);
        setFormContractDailyMinutes(calc.workedMinutes);
      }
    }
  };

  const handleDailyHoursChange = (val: string) => {
    setFormContractDailyHoursFormatted(val);
    const parsedMin = parseHoursAndMinutesStringToMinutes(val);
    setFormContractDailyMinutes(parsedMin);
    setFormContractDailyHours(Number((parsedMin / 60).toFixed(2)));
  };

  // Activity Management State
  const [editingActivity, setEditingActivity] = useState<ActivityItem | null>(null);
  const [isNewActivityModalOpen, setIsNewActivityModalOpen] = useState(false);
  const [activityToDelete, setActivityToDelete] = useState<ActivityItem | null>(null);

  // Activity Form State
  const [actName, setActName] = useState('');
  const [actIcon, setActIcon] = useState('Sparkles');
  const [actCustomIconUrl, setActCustomIconUrl] = useState<string>('');
  const [iconUploadError, setIconUploadError] = useState<string>('');
  const [iconSourceTab, setIconSourceTab] = useState<'upload' | 'preset'>('upload');
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [isManualIconChosen, setIsManualIconChosen] = useState(false);
  const [iconSearchTerm, setIconSearchTerm] = useState('');
  const [actDescription, setActDescription] = useState('');
  const [actDefaultEquipment, setActDefaultEquipment] = useState('');
  const [actRequiresRollCall, setActRequiresRollCall] = useState<boolean>(true);

  // Toast Feedback
  const [feedbackMsg, setFeedbackMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [isSavingUser, setIsSavingUser] = useState(false);

  // Accordion Expand/Collapse State for Users
  const [expandedUserIds, setExpandedUserIds] = useState<string[]>([]);

  const toggleUserExpand = (userId: string) => {
    setExpandedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const expandAllUsers = () => {
    setExpandedUserIds(filteredUsers.map((u) => u.id));
  };

  const collapseAllUsers = () => {
    setExpandedUserIds([]);
  };

  // Accordion Expand/Collapse State for Activities / Modalidades
  const [expandedActivityIds, setExpandedActivityIds] = useState<string[]>(() =>
    activitiesList.map((a) => a.id)
  );
  const [activitySearchTerm, setActivitySearchTerm] = useState('');
  const [activityTypeFilter, setActivityTypeFilter] = useState<'TODAS' | 'CHAMADA' | 'ROTINA' | 'PERSONALIZADA'>('TODAS');

  const toggleActivityExpand = (actId: string) => {
    setExpandedActivityIds((prev) =>
      prev.includes(actId) ? prev.filter((id) => id !== actId) : [...prev, actId]
    );
  };

  const expandAllActivities = () => {
    setExpandedActivityIds(filteredActivities.map((a) => a.id));
  };

  const collapseAllActivities = () => {
    setExpandedActivityIds([]);
  };

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setFeedbackMsg({ text, type });
    setTimeout(() => setFeedbackMsg(null), 3500);
  };

  // Restrict access if not admin
  if (!isAdmin) {
    return (
      <div className="max-w-4xl mx-auto my-12 p-8 bg-white border border-slate-200 rounded-3xl shadow-sm text-center">
        <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-extrabold text-slate-800">Acesso Restrito ao Coordenador</h2>
        <p className="text-sm text-slate-600 mt-2 max-w-md mx-auto">
          Apenas usuários com o cargo de <strong>Coordenador (Administrador)</strong> possuem permissão para gerenciar os cadastros de usuários, permissões e criar novas modalidades de atividades.
        </p>
      </div>
    );
  }

  // Filtered & Sorted Users (Admin always pinned on top + alphabetical A-Z for others)
  const filteredUsers = useMemo(() => {
    const deduplicatedUsers = users || [];
    const cleanSearch = searchTerm.toLowerCase().trim();

    return deduplicatedUsers
      .filter((u) => {
        if (!u || isPurgedUser(u)) return false;
        // Busca primária por UID fixo e E-mail cadastrado, complementada por Nome, Empresa e Telefone
        const matchesSearch =
          !cleanSearch ||
          (u.id || '').toLowerCase().includes(cleanSearch) ||
          (u.email || '').toLowerCase().includes(cleanSearch) ||
          (u.name || '').toLowerCase().includes(cleanSearch) ||
          (u.phone || '').toLowerCase().includes(cleanSearch) ||
          (u.company || '').toLowerCase().includes(cleanSearch);
        const matchesRole = roleFilter === 'TODOS' || detectCargoCategory(u) === roleFilter;

        let matchesStatus = true;
        if (statusFilter === 'ATIVOS') {
          matchesStatus = isUserActive(u);
        } else if (statusFilter === 'INATIVOS') {
          matchesStatus = isUserInactiveOrDismissed(u);
        }

        return matchesSearch && matchesRole && matchesStatus;
      })
      .sort((a, b) => {
        // 1. Coordenador/Admin fica sempre no topo
        if (a.role === 'coordenador' && b.role !== 'coordenador') return -1;
        if (a.role !== 'coordenador' && b.role === 'coordenador') return 1;

        // 2. Colaboradores Ativos antes de Desligados/Inativos se visualizando Todos
        const aActive = isUserActive(a) ? 1 : 0;
        const bActive = isUserActive(b) ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;

        // 3. Demais usuários ordenados por nome estritamente em ordem alfabética (A-Z)
        return (a.name || '').localeCompare(b.name || '', 'pt-BR', { sensitivity: 'base' });
      });
  }, [users, searchTerm, roleFilter, statusFilter]);

  // Definição das colunas disponíveis para personalização do relatório em PDF
  const PDF_AVAILABLE_COLUMNS = [
    {
      id: 'nome',
      label: 'Nome Completo',
      desc: 'Nome civil do colaborador e identificação principal',
      required: true,
      icon: Users,
    },
    {
      id: 'telefone',
      label: 'Telefone / WhatsApp',
      desc: 'Número de contato com DDD e link de comunicação',
      required: false,
      icon: Phone,
    },
    {
      id: 'email',
      label: 'E-mail',
      desc: 'E-mail institucional ou endereço de acesso ao sistema',
      required: false,
      icon: Mail,
    },
    {
      id: 'cargo',
      label: 'Cargo / Função',
      desc: 'Atribuição pedagógica, administrativa ou operacional',
      required: false,
      icon: Briefcase,
    },
    {
      id: 'status',
      label: 'Status (Ativo / Inativo)',
      desc: 'Situação cadastral: Ativo, Desligado ou Inativo',
      required: false,
      icon: ShieldCheck,
    },
    {
      id: 'dataCadastro',
      label: 'Data de Cadastro',
      desc: 'Data de admissão ou data de início de registro',
      required: false,
      icon: Calendar,
    },
    {
      id: 'empresa',
      label: 'Empresa / CNPJ',
      desc: 'Empresa conveniada ou razão social vinculada',
      required: false,
      icon: Building2,
    },
    {
      id: 'pix',
      label: 'Chave PIX / Dados Bancários',
      desc: 'Chave PIX para pagamento de salário / honorários (pixKey ou bankData)',
      required: false,
      icon: DollarSign,
    },
  ];

  const handleOpenExportPdfModal = () => {
    setIsExportPdfModalOpen(true);
  };

  const handleTogglePdfColumn = (colId: string) => {
    if (colId === 'nome') return; // Obrigatório / Fixo
    setSelectedPdfColumns((prev) =>
      prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId]
    );
  };

  const handleSelectAllPdfColumns = () => {
    setSelectedPdfColumns(['nome', 'telefone', 'email', 'cargo', 'status', 'dataCadastro', 'empresa', 'pix']);
  };

  const handleSelectOnlyContactsPdfColumns = () => {
    setSelectedPdfColumns(['nome', 'telefone']);
  };

  const handleSelectBasicRegistrationPdfColumns = () => {
    setSelectedPdfColumns(['nome', 'cargo', 'status']);
  };

  // Gerar e exportar relatório cadastral oficial em PDF com as colunas selecionadas
  const handleConfirmExportPdf = async () => {
    try {
      setIsGeneratingPdf(true);
      const filterParts: string[] = [];

      // Filtro de Status
      if (statusFilter === 'ATIVOS') {
        filterParts.push('Status: Ativos');
      } else if (statusFilter === 'INATIVOS') {
        filterParts.push('Status: Inativos / Desligados');
      } else {
        filterParts.push('Status: Todos');
      }

      // Filtro de Cargo
      if (roleFilter !== 'TODOS') {
        filterParts.push(`Cargo: ${CARGO_FILTER_LABELS[roleFilter] || roleFilter}`);
      } else {
        filterParts.push('Cargos: Todos');
      }

      // Busca por termo
      if (searchTerm.trim()) {
        filterParts.push(`Busca: "${searchTerm.trim()}"`);
      }

      const filtersDescription = filterParts.join(' | ');
      await new Promise((resolve) => setTimeout(resolve, 80));
      generateUsersReportPDF(filteredUsers, filtersDescription, selectedPdfColumns);
      setIsExportPdfModalOpen(false);
    } catch (err) {
      console.error('Erro ao gerar relatório em PDF:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Filtered Activities / Modalidades
  const filteredActivities = useMemo(() => {
    return (activitiesList || []).filter((act) => {
      if (!act) return false;
      // Exclui modalidades obsoletas permanentemente
      if (REMOVED_CATEGORY_NAMES.has(act.id) || REMOVED_CATEGORY_NAMES.has(act.name)) {
        return false;
      }

      const search = activitySearchTerm.toLowerCase().trim();
      const matchesSearch =
        !search ||
        (act.name || '').toLowerCase().includes(search) ||
        (act.id || '').toLowerCase().includes(search) ||
        (act.description || '').toLowerCase().includes(search) ||
        (act.defaultEquipment || '').toLowerCase().includes(search);

      if (!matchesSearch) return false;

      if (activityTypeFilter === 'CHAMADA') {
        return act.requiresRollCall !== false;
      }
      if (activityTypeFilter === 'ROTINA') {
        return act.requiresRollCall === false;
      }
      if (activityTypeFilter === 'PERSONALIZADA') {
        return !!act.isCustom;
      }
      return true;
    });
  }, [activitiesList, activitySearchTerm, activityTypeFilter]);

  // Modalidades extracurriculares que exigem chamada individual (inclui "Rotina", "Culinária" e modalidades com requiresRollCall: true, excluindo blocos gerais informativos de rotina que não possuem chamada)
  const rollCallExtracurriculars = useMemo(() => {
    const nonRollCallRoutineKeywords = [
      'acolhimento',
      'almoço',
      'almoco',
      'higienização',
      'higienizacao',
      'higiene',
      'lanche',
      'descanso',
      'sono',
      'parque',
      'recreio',
      'patio',
      'pátio',
      'lição de casa',
      'licao de casa',
      'estudo orientado',
      'saída',
      'saida',
      'entrada',
    ];

    return (activitiesList || []).filter((act) => {
      if (!act) return false;
      // Exclui modalidades obsoletas permanentemente
      if (REMOVED_CATEGORY_NAMES.has(act.id) || REMOVED_CATEGORY_NAMES.has(act.name)) {
        return false;
      }

      const norm = (act.name || act.id || '').toLowerCase().trim();
      const normNoAccent = norm.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

      // Modalidades oficiais que sempre devem estar disponíveis no painel de atribuição
      if (norm === 'rotina' || normNoAccent === 'rotina' || norm === 'culinaria' || normNoAccent === 'culinaria') {
        return true;
      }

      // Deve exigir chamada
      if (act.requiresRollCall === false || (act as any).exigeChamada === false) {
        return false;
      }

      // Exclui termos de rotina secundária/informativa
      if (
        nonRollCallRoutineKeywords.some(
          (k) =>
            norm === k ||
            normNoAccent === k ||
            norm.startsWith(`${k} `) ||
            norm.endsWith(` ${k}`) ||
            normNoAccent.startsWith(`${k} `) ||
            normNoAccent.endsWith(` ${k}`)
        )
      ) {
        return false;
      }

      return true;
    });
  }, [activitiesList]);

  // Stats
  const countCoord = (users || []).filter((u) => u && u.role === 'coordenador').length;
  const countProf = (users || []).filter((u) => u && u.role === 'professor').length;

  // Handlers for User Modal
  const handleOpenEditModal = (user: UserProfile) => {
    setEditingUser(user);
    const cleanInitialName = (user.name || '').replace(/\s*\([^)]*\)\s*$/, '').trim() || user.name || '';
    setFormName(cleanInitialName);
    setFormEmail(user.email || '');
    setFormPhone(user.phone || '');
    setFormBirthDate(user.birthDate || '1990-01-01');
    setFormRole(user.role || 'professor');
    const cat = detectCargoCategory(user);
    setFormCargoCategory(cat);
    setFormCargoLabel(user.cargoLabel || '');

    setFormStatus(getUserStatus(user));
    setFormStartDate((user.startDate || user.dataAdmissao || '').trim());
    setFormDataDesligamento(user.dataDesligamento || '');
    setFormMotivoDesligamento(user.motivoDesligamento || '');
    setFormPin(user.pin || '1234');

    const acts = Array.isArray(user.assignedActivities)
      ? user.assignedActivities
      : (Array.isArray(activitiesList) ? activitiesList.map((a) => a.id) : []);
    const cleanActs = acts.filter(
      (a) => !REMOVED_CATEGORY_NAMES.has(a)
    );
    setFormActivities(cleanActs);
    setFormTurmas(
      Array.isArray(user.allowedClassIds)
        ? user.allowedClassIds
        : (Array.isArray(user.assignedTurmas) ? user.assignedTurmas : availableTurmas)
    );
    const isCoordUser = isCoordenador(user);
    if (isCoordUser) {
      setFormAllowedTabs([...ALL_APP_TAB_IDS]);
    } else {
      setFormAllowedTabs(Array.isArray(user.allowedTabs) ? [...user.allowedTabs] : []);
    }
    setFormCanManageStudents(user.canManageStudents !== undefined ? user.canManageStudents : true);
    setFormCanMarkAttendance(user.canMarkAttendance !== undefined ? user.canMarkAttendance : true);
    setFormPixKey(user.pixKey || user.phone || '');

    const shiftType =
      user.workShiftType || (isContinuousShift(user, user.contractSchedule) ? 'continua_6h' : 'padrao_8h');
    setFormWorkShiftType(shiftType);

    const sched = user.contractSchedule || (shiftType === 'continua_6h' ? '11:40 - 17:40' : '');
    setFormContractSchedule(sched);
    const calc = calculateDailyHoursFromSchedule(sched);

    if (user.contractDailyHoursFormatted) {
      setFormContractDailyHoursFormatted(user.contractDailyHoursFormatted);
      setFormContractDailyMinutes(user.contractDailyMinutes || parseHoursAndMinutesStringToMinutes(user.contractDailyHoursFormatted));
      setFormContractDailyHours(user.contractDailyHours != null ? user.contractDailyHours : calc.dailyHours);
    } else if (user.contractDailyMinutes != null && user.contractDailyMinutes > 0) {
      setFormContractDailyMinutes(user.contractDailyMinutes);
      setFormContractDailyHoursFormatted(formatMinutesToHoursAndMinutes(user.contractDailyMinutes));
      setFormContractDailyHours(user.contractDailyHours != null ? user.contractDailyHours : Number((user.contractDailyMinutes / 60).toFixed(2)));
    } else if (user.contractDailyHours != null) {
      const minutes = Math.round(Number(user.contractDailyHours) * 60);
      setFormContractDailyHours(user.contractDailyHours);
      setFormContractDailyMinutes(minutes);
      setFormContractDailyHoursFormatted(formatMinutesToHoursAndMinutes(minutes));
    } else if (sched && calc.workedMinutes > 0) {
      setFormContractDailyHours(calc.dailyHours);
      setFormContractDailyHoursFormatted(calc.dailyHoursFormatted);
      setFormContractDailyMinutes(calc.workedMinutes);
    } else {
      setFormContractDailyHours(6);
      setFormContractDailyHoursFormatted('6h00min');
      setFormContractDailyMinutes(360);
    }

    setFormBaseSalary(user.baseSalary != null ? user.baseSalary : 1200);
    // Fonte de verdade única e soberana: regimeTrabalho técnico (não o texto legado de regimeContratual)
    const initialRegime: RegimeTrabalho =
      user.regimeTrabalho === 'prestador_aula_efetiva' ||
      (user.regimeContratual && user.regimeContratual.toLowerCase().includes('efetiv'))
        ? 'prestador_aula_efetiva'
        : user.regimeTrabalho === 'professor_horista'
        ? 'professor_horista'
        : 'mensalista';
    setFormRegimeTrabalho(initialRegime);
    setFormValorHoraAula(
      user.valorHoraAula != null && Number(user.valorHoraAula) > 0
        ? user.valorHoraAula
        : (initialRegime === 'prestador_aula_efetiva' ? 33.06 : '')
    );
    setFormDuracaoAulaMinutos(
      user.duracaoAulaMinutos != null && Number(user.duracaoAulaMinutos) > 0
        ? user.duracaoAulaMinutos
        : 50
    );
    setFormContractDivisorHours(user.contractDivisorHours != null ? user.contractDivisorHours : 220);
    setFormAjudaDeCusto(user.ajudaDeCusto != null ? user.ajudaDeCusto : 0);
    setFormCompany(user.empresa || user.company || 'GADAL - Gestão e Apoio');
  };

  const handleReloadUsers = async () => {
    try {
      setIsReloadingUsers(true);
      if (onForceReloadUsers) {
        await onForceReloadUsers();
      } else {
        await fetchAllUsersDirectFromServer();
      }
      showToast('Lista de colaboradores sincronizada diretamente da nuvem (servidor Firestore)!', 'success');
    } catch (err: any) {
      console.error('Erro ao recarregar usuários do servidor:', err);
      showToast('Erro ao sincronizar com o servidor: ' + (err?.message || 'Falha de comunicação'), 'error');
    } finally {
      setIsReloadingUsers(false);
    }
  };

  const handleOpenNewUserModal = () => {
    setEditingUser(null);
    setFormName('');
    setFormEmail('');
    setFormPhone('');
    setFormBirthDate('1995-05-20');
    setFormCargoCategory('monitor');
    setFormCargoLabel('Monitor(a)');
    setFormRole('professor');
    setFormStatus('ATIVO');
    setFormStartDate('');
    setFormDataDesligamento('');
    setFormMotivoDesligamento('');
    setFormPin('1234');
    setFormActivities(activitiesList.slice(0, 3).map((a) => a.id));
    setFormTurmas(availableTurmas);
    setFormAllowedTabs(['momento', 'frequencia', 'semanario', 'ponto', 'manual']);
    setFormCanManageStudents(true);
    setFormCanMarkAttendance(true);
    setFormPixKey('');
    setFormWorkShiftType('continua_6h');
    setFormContractSchedule('11:40 - 17:40');
    setFormContractDailyHours(6);
    setFormContractDailyHoursFormatted('6h00min');
    setFormContractDailyMinutes(360);
    setFormBaseSalary(1200);
    setFormRegimeTrabalho('mensalista');
    setFormValorHoraAula('');
    setFormDuracaoAulaMinutos(50);
    setFormContractDivisorHours(220);
    setFormAjudaDeCusto(0);
    setFormCompany('GADAL - Gestão e Apoio');
    setIsNewUserModalOpen(true);
  };

  const toggleActivityInForm = (activityId: string) => {
    setFormActivities((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      return list.includes(activityId) ? list.filter((a) => a !== activityId) : [...list, activityId];
    });
  };

  const toggleTurmaInForm = (turmaName: string) => {
    setFormTurmas((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      return list.includes(turmaName) ? list.filter((t) => t !== turmaName) : [...list, turmaName];
    });
  };

  const toggleTabInForm = (tabId: TabType) => {
    setFormAllowedTabs((prev) => {
      const currentList = formRole === 'coordenador' && (!prev || prev.length === 0)
        ? [...ALL_APP_TAB_IDS]
        : (Array.isArray(prev) ? prev : []);
      return currentList.includes(tabId) ? currentList.filter((t) => t !== tabId) : [...currentList, tabId];
    });
  };

  const handleSaveFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanName = formName.trim();
    if (!cleanName) {
      showToast('Por favor, informe o Nome Completo do usuário.', 'error');
      return;
    }

    const effectiveBirthDate = formBirthDate || (editingUser?.birthDate) || '1995-01-01';
    const rawEmail = formEmail.trim().toLowerCase();
    const fallbackEmail = `${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'usuario'}${Date.now().toString().slice(-4)}@crescer.local`;
    const normalizedEmail = rawEmail || (editingUser?.email) || fallbackEmail;

    if (!rawEmail && !editingUser?.email) {
      showToast('Por favor, informe o E-mail de acesso do usuário.', 'error');
      return;
    }

    if (isPurgedUser({ email: normalizedEmail, id: editingUser?.id })) {
      showToast('Este e-mail/usuário está na lista de bloqueio permanente (EXCLUDED_USERS_BLACKLIST) e não pode ser cadastrado.', 'error');
      return;
    }

    const roleLabels: Record<UserRole, string> = {
      coordenador: 'Coordenador (Administrador)',
      professor: 'Monitor / Professor',
      auxiliar: 'Auxiliar',
      nutricionista: 'Nutricionista',
    };

    const roleColors: Record<UserRole, string> = {
      coordenador: 'bg-amber-500',
      professor: 'bg-indigo-600',
      auxiliar: 'bg-emerald-600',
      nutricionista: 'bg-teal-600',
    };

    const formattedPass = formatBirthDateToDisplay(effectiveBirthDate);

    const isMasterAdmin =
      normalizedEmail === 'jfernandoveiga1967@gmail.com' ||
      (editingUser && editingUser.id === 'usr_coord_1') ||
      (editingUser && editingUser.email && editingUser.email.toLowerCase() === 'jfernandoveiga1967@gmail.com') ||
      (editingUser && editingUser.name && editingUser.name.toLowerCase().includes('fernando veiga'));

    const effectiveRole: UserRole = isMasterAdmin ? 'coordenador' : formRole;

    const existingUserWithEmail = (users || []).find(
      (u) => u && (u.email || '').trim().toLowerCase() === normalizedEmail && (!editingUser || u.id !== editingUser.id)
    );

    // Parse e validação do Valor da Hora-Aula para Professor Horista ou Prestador por Aula Efetiva
    let parsedHoraAula: number | undefined = undefined;
    if (formRegimeTrabalho === 'professor_horista' || formRegimeTrabalho === 'prestador_aula_efetiva') {
      if (typeof formValorHoraAula === 'number') {
        parsedHoraAula = isNaN(formValorHoraAula) ? undefined : formValorHoraAula;
      } else if (typeof formValorHoraAula === 'string' && formValorHoraAula.trim() !== '') {
        const cleaned = formValorHoraAula.replace(/[^\d.,]/g, '');
        if (cleaned.includes(',') && cleaned.includes('.')) {
          parsedHoraAula = parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || undefined;
        } else if (cleaned.includes(',')) {
          parsedHoraAula = parseFloat(cleaned.replace(',', '.')) || undefined;
        } else {
          parsedHoraAula = parseFloat(cleaned) || undefined;
        }
      }

      if (parsedHoraAula === undefined || isNaN(parsedHoraAula) || parsedHoraAula <= 0) {
        showToast(`Para o regime ${formRegimeTrabalho === 'prestador_aula_efetiva' ? 'Prestador por Aula Efetiva' : 'Professor Horista'}, o campo Valor da Hora-Aula (R$) é obrigatório e deve ser maior que zero (ex: 35.00).`, 'error');
        return;
      }
    }

    // Parse de Ajuda de Custo (suporta valores decimais como '150', '150,00', etc.)
    let parsedAjudaDeCusto = 0;
    if (typeof formAjudaDeCusto === 'number') {
      parsedAjudaDeCusto = isNaN(formAjudaDeCusto) ? 0 : Math.max(0, formAjudaDeCusto);
    } else if (typeof formAjudaDeCusto === 'string' && formAjudaDeCusto.trim() !== '') {
      const cleaned = formAjudaDeCusto.replace(/[^\d.,]/g, '');
      if (cleaned.includes(',') && cleaned.includes('.')) {
        parsedAjudaDeCusto = parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
      } else if (cleaned.includes(',')) {
        parsedAjudaDeCusto = parseFloat(cleaned.replace(',', '.')) || 0;
      } else {
        parsedAjudaDeCusto = parseFloat(cleaned) || 0;
      }
    } else {
      parsedAjudaDeCusto = 0;
    }

    const targetId = isMasterAdmin
      ? 'usr_coord_1'
      : (editingUser ? editingUser.id : (existingUserWithEmail ? existingUserWithEmail.id : 'usr_' + Date.now()));

    const effectiveActivities = (formActivities && formActivities.length > 0)
      ? formActivities.filter((a) => !REMOVED_CATEGORY_NAMES.has(a))
      : (isMasterAdmin ? ['Rotina', 'Natação', 'Balé', 'Dança', 'Judô', 'Futebol', 'Ginástica', 'Flauta'] : []);

    const parsedSalary = formBaseSalary !== '' && !isNaN(Number(formBaseSalary)) ? Math.max(0, Number(formBaseSalary)) : (isMasterAdmin ? 0 : 1200);
    
    // Resolve precise minutes and formatted daily hours string
    let resolvedMinutes = formWorkShiftType === 'padrao_8h' ? 528 : (isMasterAdmin ? 480 : 360);
    if (formContractDailyMinutes && !isNaN(Number(formContractDailyMinutes)) && Number(formContractDailyMinutes) > 0) {
      resolvedMinutes = Math.round(Number(formContractDailyMinutes));
    }
    
    if (formContractDailyHoursFormatted && formContractDailyHoursFormatted.trim()) {
      try {
        const parsed = parseHoursAndMinutesStringToMinutes(formContractDailyHoursFormatted);
        if (!isNaN(parsed) && parsed > 0) {
          resolvedMinutes = parsed;
        }
      } catch (err) {
        console.warn('Formato de carga horária inválido, mantendo valor calculado:', err);
      }
    } else if (formContractDailyHours !== '' && !isNaN(Number(formContractDailyHours))) {
      const parsedHours = Number(formContractDailyHours);
      if (parsedHours > 0) {
        resolvedMinutes = Math.round(parsedHours * 60);
      }
    } else if (formContractSchedule.trim()) {
      try {
        const calc = calculateDailyHoursFromSchedule(formContractSchedule);
        if (calc.workedMinutes > 0) {
          resolvedMinutes = calc.workedMinutes;
        }
      } catch (err) {
        console.warn('Cálculo a partir do horário contratual falhou:', err);
      }
    }

    if (isMasterAdmin && resolvedMinutes <= 360) {
      resolvedMinutes = 480;
    }

    const formattedHoursStr = formatMinutesToHoursAndMinutes(resolvedMinutes);
    const decimalHours = Number((resolvedMinutes / 60).toFixed(2));

    const effectiveStatus: UserStatus = isMasterAdmin ? 'ATIVO' : formStatus;
    const effectiveDataDesligamento =
      !isMasterAdmin && (effectiveStatus === 'DESLIGADO' || effectiveStatus === 'INATIVO') && formDataDesligamento.trim()
        ? formDataDesligamento.trim()
        : undefined;
    const effectiveMotivoDesligamento =
      !isMasterAdmin && (effectiveStatus === 'DESLIGADO' || effectiveStatus === 'INATIVO') && formMotivoDesligamento.trim()
        ? formMotivoDesligamento.trim()
        : undefined;

    const finalSchedule = formContractSchedule.trim() || (isMasterAdmin ? '07:30 - 17:30' : undefined);
    let userHorarioInicio = (editingUser?.horarioInicio || '').trim();
    let userHorarioFim = (editingUser?.horarioFim || '').trim();
    if (finalSchedule) {
      const parsedSched = parseContractSchedule(finalSchedule);
      if (parsedSched.start && parsedSched.end) {
        userHorarioInicio = parsedSched.start;
        userHorarioFim = parsedSched.end;
      }
    }

    const effectiveStartDate = formStartDate.trim() || undefined;

    const updatedUser: UserProfile = {
      id: targetId,
      name: isMasterAdmin ? (cleanName || 'Fernando Veiga') : cleanName,
      email: isMasterAdmin ? 'jfernandoveiga1967@gmail.com' : normalizedEmail,
      phone: formPhone.trim() || undefined,
      role: effectiveRole,
      status: effectiveStatus,
      startDate: effectiveStartDate,
      dataAdmissao: effectiveStartDate,
      dataDesligamento: effectiveDataDesligamento,
      motivoDesligamento: effectiveMotivoDesligamento,
      cargoLabel: formCargoLabel || (editingUser?.cargoLabel) || roleLabels[effectiveRole],
      avatarColor: roleColors[effectiveRole],
      birthDate: effectiveBirthDate,
      pin: formattedPass || effectiveBirthDate,
      assignedActivities: effectiveActivities,
      assignedTurmas: formTurmas,
      allowedClassIds: formTurmas,
      allowedTabs: isMasterAdmin || effectiveRole === 'coordenador'
        ? [...ALL_APP_TAB_IDS]
        : (Array.isArray(formAllowedTabs) ? formAllowedTabs : []),
      canManageStudents: isMasterAdmin ? true : formCanManageStudents,
      canMarkAttendance: isMasterAdmin ? true : formCanMarkAttendance,
      pixKey: formPixKey.trim() || formPhone.trim() || undefined,
      contractSchedule: finalSchedule,
      horarioInicio: userHorarioInicio || undefined,
      horarioFim: userHorarioFim || undefined,
      contractDailyHours: decimalHours,
      contractDailyMinutes: resolvedMinutes,
      contractDailyHoursFormatted: formattedHoursStr,
      baseSalary: parsedSalary,
      regimeTrabalho: formRegimeTrabalho,
      regimeContratual: formRegimeTrabalho === 'prestador_aula_efetiva'
        ? 'Prestador por Aula Efetiva PJ / Horista Efetivo'
        : formRegimeTrabalho === 'professor_horista'
        ? 'Professor Horista CLT (DSR + Hora-Ativ.)'
        : (formWorkShiftType === 'continua_6h'
            ? 'Jornada Contínua / Mensalista (6h)'
            : 'Mensalista Jornada Padrão (220h)'),
      valorHoraAula: (formRegimeTrabalho === 'professor_horista' || formRegimeTrabalho === 'prestador_aula_efetiva') ? parsedHoraAula : undefined,
      duracaoAulaMinutos: Number(formDuracaoAulaMinutos) || 50,
      contractDivisorHours: Number(formContractDivisorHours) || 220,
      hourlyRate: (formRegimeTrabalho === 'professor_horista' || formRegimeTrabalho === 'prestador_aula_efetiva')
        ? (parsedHoraAula || 0)
        : Number((parsedSalary / (Number(formContractDivisorHours) || 220)).toFixed(4)),
      ajudaDeCusto: parsedAjudaDeCusto,
      company: formCompany.trim() || 'GADAL - Gestão e Apoio',
      empresa: formCompany.trim() || 'GADAL - Gestão e Apoio',
      workShiftType: formWorkShiftType,
      allowedLocations: Array.isArray(editingUser?.allowedLocations) && editingUser.allowedLocations.length > 0
        ? editingUser.allowedLocations
        : ['sede'],
      customLocations: editingUser?.customLocations || [],
      updatedAt: new Date().toISOString(),
    };

    setPendingActionLabel(`Gravando dados de ${updatedUser.name} no Firestore...`);
    const success = await modalAction.execute(
      async () => {
        setIsSavingUser(true);
        try {
          await Promise.resolve(onSaveUser(updatedUser));
          if (onForceReloadUsers) {
            await onForceReloadUsers().catch(() => {});
          }
        } finally {
          setIsSavingUser(false);
        }
      },
      {
        loadingMessage: `Gravando perfil de ${updatedUser.name} no servidor Firestore...`,
        successMessage: `Perfil de ${updatedUser.name} salvo e confirmado no Firestore com sucesso!`,
        errorMessage: `Erro ao salvar perfil de ${updatedUser.name} no servidor.`,
      }
    );

    if (success) {
      showToast(`Perfil de ${updatedUser.name} gravado e confirmado no Firestore!`, 'success');
      setTimeout(() => {
        setEditingUser(null);
        setIsNewUserModalOpen(false);
      }, 500);
    }
  };

  const handleQuickRoleChange = async (user: UserProfile, newRole: UserRole) => {
    if (user.role === newRole) return;
    if ((user.email || '').toLowerCase() === 'jfernandoveiga1967@gmail.com' || user.id === 'usr_coord_1') {
      showToast('O perfil do Coordenador Geral não pode ter o cargo alterado.', 'error');
      return;
    }

    const roleLabels: Record<UserRole, string> = {
      coordenador: 'Coordenador (Administrador)',
      professor: 'Monitor / Professor',
      auxiliar: 'Auxiliar',
      nutricionista: 'Nutricionista',
    };

    const roleColors: Record<UserRole, string> = {
      coordenador: 'bg-amber-500',
      professor: 'bg-indigo-600',
      auxiliar: 'bg-emerald-600',
      nutricionista: 'bg-teal-600',
    };

    const updated: UserProfile = {
      ...user,
      role: newRole,
      cargoLabel: roleLabels[newRole],
      avatarColor: roleColors[newRole],
      allowedTabs: newRole === 'coordenador' ? [...ALL_APP_TAB_IDS] : (user.allowedTabs || []),
      canManageStudents: newRole === 'coordenador' ? true : user.canManageStudents,
      canMarkAttendance: newRole === 'coordenador' ? true : user.canMarkAttendance,
      updatedAt: new Date().toISOString(),
    };

    setPendingActionLabel(`Alterando cargo de ${user.name} para ${roleLabels[newRole]}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Alterando cargo de ${user.name} para ${roleLabels[newRole]} no Firestore...`,
        successMessage: `Cargo de ${user.name} alterado para ${roleLabels[newRole]} e confirmado no Firestore!`,
        errorMessage: `Erro ao alterar cargo de ${user.name} no servidor.`,
      }
    );
  };

  const handleQuickStatusChange = async (user: UserProfile, newStatus: UserStatus) => {
    if (user.status === newStatus) return;
    if ((user.email || '').toLowerCase() === 'jfernandoveiga1967@gmail.com' || user.id === 'usr_coord_1') {
      showToast('O status do Coordenador Geral não pode ser alterado.', 'error');
      return;
    }

    const updated: UserProfile = {
      ...user,
      status: newStatus,
      dataDesligamento: newStatus === 'DESLIGADO' ? (user.dataDesligamento || new Date().toISOString().split('T')[0]) : undefined,
      motivoDesligamento: newStatus === 'DESLIGADO' ? (user.motivoDesligamento || 'Desligamento') : undefined,
      updatedAt: new Date().toISOString(),
    };

    setPendingActionLabel(`Alterando status de ${user.name} para ${newStatus}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Alterando status de ${user.name} para ${newStatus} no Firestore...`,
        successMessage: `Status de ${user.name} alterado para ${newStatus} e confirmado no Firestore!`,
        errorMessage: `Erro ao alterar status de ${user.name} no servidor.`,
      }
    );
  };

  const handleToggleCanManageStudents = async (user: UserProfile) => {
    const currentVal = canManageStudents(user);
    const updated: UserProfile = {
      ...user,
      canManageStudents: !currentVal,
      updatedAt: new Date().toISOString(),
    };
    const actionText = !currentVal ? 'liberada' : 'bloqueada';
    setPendingActionLabel(`Atualizando permissão de cadastro de alunos para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Atualizando permissão de cadastro de alunos no Firestore...`,
        successMessage: `Permissão de cadastro de alunos para ${user.name} ${actionText} e confirmada no Firestore!`,
        errorMessage: `Erro ao atualizar permissão de alunos para ${user.name}.`,
      }
    );
  };

  const handleToggleCanMarkAttendance = async (user: UserProfile) => {
    const currentVal = canMarkAttendance(user);
    const updated: UserProfile = {
      ...user,
      canMarkAttendance: !currentVal,
      updatedAt: new Date().toISOString(),
    };
    const actionText = !currentVal ? 'liberada' : 'bloqueada';
    setPendingActionLabel(`Atualizando permissão de chamada para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Atualizando permissão de chamada no Firestore...`,
        successMessage: `Permissão de chamada para ${user.name} ${actionText} e confirmada no Firestore!`,
        errorMessage: `Erro ao atualizar permissão de chamada para ${user.name}.`,
      }
    );
  };

  const handleToggleUserActivity = async (user: UserProfile, activityId: ActivityType) => {
    const currentList = (user.assignedActivities || activitiesList.map((a) => a.id)).filter(
      (a) => !REMOVED_CATEGORY_NAMES.has(a)
    );
    const exists = currentList.includes(activityId);
    const newList = exists ? currentList.filter((a) => a !== activityId) : [...currentList, activityId];

    const updated: UserProfile = {
      ...user,
      assignedActivities: newList,
      updatedAt: new Date().toISOString(),
    };
    const actionText = !exists ? 'atribuída a' : 'removida de';
    setPendingActionLabel(`Atualizando modalidade ${activityId} para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Atualizando modalidade ${activityId} no Firestore...`,
        successMessage: `Modalidade ${activityId} ${actionText} ${user.name} e confirmada no Firestore!`,
        errorMessage: `Erro ao salvar modalidade ${activityId} no Firestore.`,
      }
    );
  };

  const handleAssignAllActivities = async (user: UserProfile) => {
    const allIds = activitiesList
      .filter((a) => !REMOVED_CATEGORY_NAMES.has(a.id) && !REMOVED_CATEGORY_NAMES.has(a.name))
      .map((a) => a.id);
    const updated: UserProfile = {
      ...user,
      assignedActivities: allIds,
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Liberando todas as modalidades para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Liberando modalidades no Firestore...`,
        successMessage: `Todas as modalidades foram liberadas para ${user.name} e confirmadas no Firestore!`,
        errorMessage: `Erro ao liberar modalidades no Firestore.`,
      }
    );
  };

  const handleClearAllActivities = async (user: UserProfile) => {
    const updated: UserProfile = {
      ...user,
      assignedActivities: [],
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Limpando modalidades de ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Limpando modalidades no Firestore...`,
        successMessage: `Modalidades de ${user.name} foram limpas e confirmadas no Firestore!`,
        errorMessage: `Erro ao limpar modalidades no Firestore.`,
      }
    );
  };

  const handleToggleUserTurma = async (user: UserProfile, turmaName: string) => {
    const currentList = Array.isArray(user.allowedClassIds)
      ? user.allowedClassIds
      : (Array.isArray(user.assignedTurmas) ? user.assignedTurmas : availableTurmas);
    const exists = currentList.includes(turmaName);
    const newList = exists ? currentList.filter((t) => t !== turmaName) : [...currentList, turmaName];

    const updated: UserProfile = {
      ...user,
      assignedTurmas: newList,
      allowedClassIds: newList,
      updatedAt: new Date().toISOString(),
    };
    const actionText = !exists ? 'liberada para' : 'revogada de';
    setPendingActionLabel(`Atualizando turma ${turmaName} para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Atualizando turma no Firestore...`,
        successMessage: `Turma ${turmaName} ${actionText} ${user.name} e confirmada no Firestore!`,
        errorMessage: `Erro ao salvar turma no Firestore.`,
      }
    );
  };

  const handleAssignAllTurmas = async (user: UserProfile) => {
    const updated: UserProfile = {
      ...user,
      assignedTurmas: availableTurmas,
      allowedClassIds: availableTurmas,
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Liberando todas as turmas para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Liberando turmas no Firestore...`,
        successMessage: `Todas as turmas foram liberadas para ${user.name} e confirmadas no Firestore!`,
        errorMessage: `Erro ao liberar turmas no Firestore.`,
      }
    );
  };

  const handleClearAllTurmas = async (user: UserProfile) => {
    const updated: UserProfile = {
      ...user,
      assignedTurmas: [],
      allowedClassIds: [],
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Limpando turmas de ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Limpando turmas no Firestore...`,
        successMessage: `Turmas de ${user.name} foram limpas e confirmadas no Firestore!`,
        errorMessage: `Erro ao limpar turmas no Firestore.`,
      }
    );
  };

  const handleToggleUserTab = async (user: UserProfile, tabId: TabType) => {
    if (isCoordenador(user)) {
      showToast('Perfil Coordenador sempre possui acesso a todas as abas.', 'success');
      return;
    }
    const currentList: TabType[] = Array.isArray(user.allowedTabs) ? user.allowedTabs : [];
    const exists = currentList.includes(tabId);
    const newList = exists ? currentList.filter((t) => t !== tabId) : [...currentList, tabId];

    const updated: UserProfile = {
      ...user,
      allowedTabs: newList,
      updatedAt: new Date().toISOString(),
    };
    const tabMeta = AVAILABLE_APP_TABS.find((t) => t.id === tabId);
    const tabName = tabMeta ? tabMeta.label : tabId;
    const actionText = !exists ? 'liberada para' : 'removida de';

    setPendingActionLabel(`Atualizando aba "${tabName}" para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Gravando alteração da aba "${tabName}" no Firestore...`,
        successMessage: `Aba "${tabName}" ${actionText} ${user.name} e confirmada no Firestore!`,
        errorMessage: `Erro ao atualizar aba "${tabName}" no Firestore.`,
      }
    );
  };

  const handleAssignAllTabs = async (user: UserProfile) => {
    const updated: UserProfile = {
      ...user,
      allowedTabs: [...ALL_APP_TAB_IDS],
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Liberando todas as abas para ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Liberando abas no Firestore...`,
        successMessage: `Todas as abas foram liberadas para ${user.name} e confirmadas no Firestore!`,
        errorMessage: `Erro ao liberar abas no Firestore.`,
      }
    );
  };

  const handleClearAllTabs = async (user: UserProfile) => {
    const updated: UserProfile = {
      ...user,
      allowedTabs: [],
      updatedAt: new Date().toISOString(),
    };
    setPendingActionLabel(`Limpando abas de ${user.name}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onSaveUser(updated));
      },
      {
        loadingMessage: `Limpando abas no Firestore...`,
        successMessage: `Abas de ${user.name} foram desmarcadas e confirmadas no Firestore!`,
        errorMessage: `Erro ao limpar abas no Firestore.`,
      }
    );
  };

  const confirmDeleteUser = async () => {
    if (!userToDelete) return;
    if ((userToDelete.email || '').toLowerCase() === 'jfernandoveiga1967@gmail.com' || userToDelete.id === 'usr_coord_1') {
      showToast('O perfil do Coordenador Geral não pode ser excluído.', 'error');
      setUserToDelete(null);
      return;
    }
    const deletedUserName = userToDelete.name;
    const deletedUserId = userToDelete.id;
    const deletedUserEmail = userToDelete.email;
    setUserToDelete(null);

    setPendingActionLabel(`Excluindo ${deletedUserName}...`);
    await userAction.execute(
      async () => {
        await Promise.resolve(onDeleteUser(deletedUserId, deletedUserEmail));
      },
      {
        loadingMessage: `Excluindo usuário ${deletedUserName} no Firestore...`,
        successMessage: `Usuário ${deletedUserName} removido com sucesso e confirmado no Firestore!`,
        errorMessage: `Erro ao excluir usuário ${deletedUserName} no Firestore.`,
      }
    );
  };

  // Handlers for Activity Modal
  const handleOpenNewActivityModal = () => {
    setEditingActivity(null);
    setActName('');
    setActIcon('Sparkles');
    setActCustomIconUrl('');
    setIconUploadError('');
    setIconSourceTab('upload');
    setIsManualIconChosen(false);
    setIconSearchTerm('');
    setActDescription('');
    setActDefaultEquipment('');
    setActRequiresRollCall(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setIsNewActivityModalOpen(true);
  };

  const handleOpenEditActivityModal = (activity: ActivityItem) => {
    setEditingActivity(activity);
    setActName(activity.name);
    setActIcon(activity.icon || detectIconFromActivityName(activity.name) || 'Sparkles');
    setActCustomIconUrl(activity.customIconUrl || '');
    setIconUploadError('');
    setIconSourceTab(activity.customIconUrl ? 'upload' : 'preset');
    setIsManualIconChosen(true);
    setIconSearchTerm('');
    setActDescription(activity.description || '');
    setActDefaultEquipment(activity.defaultEquipment || '');
    setActRequiresRollCall(activity.requiresRollCall !== undefined ? activity.requiresRollCall : true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setIsNewActivityModalOpen(true);
  };

  const handleIconFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setIconUploadError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const validExtensions = /\.(png|svg|jpe?g|webp|gif)$/i;
    const isImage = file.type.startsWith('image/') || validExtensions.test(file.name);
    if (!isImage) {
      setIconUploadError('Por favor, selecione uma imagem válida (PNG, SVG ou JPG).');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setIconUploadError('O arquivo selecionado é muito grande. O limite é 5MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const rawDataUrl = event.target?.result as string;
      if (!rawDataUrl) return;

      // If SVG, save vector format directly
      if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
        setActCustomIconUrl(rawDataUrl);
        setIconSourceTab('upload');
        showToast('Ícone vetorial SVG adicionado com sucesso!');
        return;
      }

      // For raster images (PNG, JPG, WebP), scale to max 256x256 using Canvas
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        let width = img.width;
        let height = img.height;

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const format = file.type.includes('png') ? 'image/png' : 'image/jpeg';
          const optimized = canvas.toDataURL(format, 0.9);
          setActCustomIconUrl(optimized);
        } else {
          setActCustomIconUrl(rawDataUrl);
        }
        setIconSourceTab('upload');
        showToast('Ícone/imagem personalizada processada com sucesso!');
      };
      img.onerror = () => {
        setIconUploadError('Não foi possível ler a imagem selecionada.');
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      setIconUploadError('Erro ao ler arquivo.');
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveCustomIcon = () => {
    setActCustomIconUrl('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    showToast('Ícone personalizado removido. O sistema usará o ícone padrão.');
  };

  const handleActNameChange = (val: string) => {
    setActName(val);
    if (!isManualIconChosen) {
      const autoIcon = detectIconFromActivityName(val);
      setActIcon(autoIcon);
    }
  };

  const handleResetToAutoIcon = () => {
    setIsManualIconChosen(false);
    const autoIcon = detectIconFromActivityName(actName);
    setActIcon(autoIcon);
    showToast(`Ícone representativo definido automaticamente (${autoIcon}).`);
  };

  const handleSaveActivitySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = actName.trim();
    if (!cleanName) {
      showToast('Digite o nome da atividade extracurricular.', 'error');
      return;
    }

    const finalIcon = actIcon || detectIconFromActivityName(cleanName) || 'Sparkles';

    const activityObj: ActivityItem = {
      id: editingActivity ? editingActivity.id : cleanName,
      name: cleanName,
      icon: finalIcon,
      customIconUrl: actCustomIconUrl ? actCustomIconUrl : undefined,
      description: actDescription.trim() || `Modalidade de ${cleanName} no Programa Integral`,
      defaultEquipment: actDefaultEquipment.trim() || 'Material necessário para a aula',
      requiresRollCall: actRequiresRollCall,
      isCustom: true,
    };

    onSaveActivity(activityObj);
    setEditingActivity(null);
    setIsNewActivityModalOpen(false);
    showToast(`Atividade "${activityObj.name}" salva com sucesso!`);
  };

  const confirmDeleteActivity = () => {
    if (!activityToDelete) return;
    onDeleteActivity(activityToDelete.id);
    showToast(`Atividade "${activityToDelete.name}" removida.`);
    setActivityToDelete(null);
  };

  return (
    <div className="space-y-6">
      {/* Toast Feedback */}
      {feedbackMsg && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl shadow-xl border flex items-center space-x-2 text-xs font-bold animate-fade-in ${
            feedbackMsg.type === 'success'
              ? 'bg-slate-900 text-emerald-400 border-emerald-500/30'
              : 'bg-slate-900 text-rose-400 border-rose-500/30'
          }`}
        >
          {feedbackMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          ) : (
            <XCircle className="w-4 h-4 text-rose-400" />
          )}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* Top Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-white shadow-md relative overflow-hidden">
        <div className="absolute right-0 top-0 w-80 h-80 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="inline-flex items-center space-x-2 bg-amber-500/10 border border-amber-500/30 px-3 py-1 rounded-full text-amber-300 text-xs font-bold uppercase tracking-wider mb-2">
              <ShieldCheck className="w-4 h-4" />
              <span>PAINEL DE ADMINISTRADOR • FERNANDO VEIGA</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              Gerenciamento de Usuários e Modalidades
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
              Gerencie cadastros, e-mails e cargos da equipe, e crie ou personalize novas modalidades de atividades extracurriculares.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={handleReloadUsers}
              disabled={isReloadingUsers}
              title="Recarregar e sincronizar a lista de usuários diretamente do Firestore sem cache"
              className="px-4 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs sm:text-sm rounded-2xl border border-slate-700 shadow-md transition-all cursor-pointer flex items-center justify-center space-x-2 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 text-amber-400 ${isReloadingUsers ? 'animate-spin' : ''}`} />
              <span>Sincronizar Lista</span>
            </button>

            <button
              onClick={handleOpenNewUserModal}
              className="px-4 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold text-xs sm:text-sm rounded-2xl shadow-lg shadow-amber-500/20 transition-all cursor-pointer flex items-center justify-center space-x-2"
            >
              <UserPlus className="w-4 h-4" />
              <span>Novo Usuário</span>
            </button>

            <button
              onClick={handleOpenNewActivityModal}
              className="px-4 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs sm:text-sm rounded-2xl shadow-lg shadow-indigo-600/30 transition-all cursor-pointer flex items-center justify-center space-x-2"
            >
              <Plus className="w-4 h-4" />
              <span>Criar Nova Atividade</span>
            </button>
          </div>
        </div>

        {/* Section Navigation Tabs */}
        <div className="flex flex-wrap sm:flex-nowrap bg-slate-950 p-1.5 rounded-2xl border border-slate-800 mt-6 max-w-4xl gap-1">
          <button
            onClick={() => setActiveSubTab('users')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center space-x-2 ${
              activeSubTab === 'users'
                ? 'bg-amber-500 text-slate-950 shadow-md'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Usuários e Permissões ({users.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('activities')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center space-x-2 ${
              activeSubTab === 'activities'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>Modalidades ({activitiesList.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('schedules')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center space-x-2 ${
              activeSubTab === 'schedules'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <CalendarDays className="w-4 h-4" />
            <span>Grade Horária ({schedules.length})</span>
          </button>

          <button
            onClick={() => setActiveSubTab('holidays')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center justify-center space-x-2 ${
              activeSubTab === 'holidays'
                ? 'bg-rose-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <CalendarOff className="w-4 h-4" />
            <span>Feriados e Recessos ({holidays.length})</span>
          </button>
        </div>
      </div>

      {/* ================= SECTION 1: USERS & PERMISSIONS ================= */}
      {activeSubTab === 'users' && (
        <div className="space-y-6">
          <SaveStatusBanner
            id="user-mgmt-status-banner"
            isPending={userAction.isPending}
            pendingText={pendingActionLabel || 'Gravando alteração com segurança no Firestore...'}
            successNotice={userAction.successNotice}
            error={userAction.error}
            onClearError={userAction.clearError}
            className="mb-2"
          />

          {/* Filters, Search & Expand/Collapse Controls */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar por nome, e-mail ou empresa..."
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {/* Status Filter */}
                <div className="flex items-center space-x-1 bg-slate-100 p-1 rounded-xl">
                  {(['ATIVOS', 'INATIVOS', 'TODOS'] as const).map((s) => {
                    const statusLabels: Record<string, string> = {
                      ATIVOS: 'Ativos',
                      INATIVOS: 'Inativos / Desligados',
                      TODOS: 'Todos',
                    };
                    const isSel = statusFilter === s;
                    return (
                      <button
                        key={s}
                        onClick={() => setStatusFilter(s)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                          isSel
                            ? s === 'ATIVOS'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : s === 'INATIVOS'
                              ? 'bg-rose-600 text-white shadow-xs'
                              : 'bg-slate-900 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {statusLabels[s]}
                      </button>
                    );
                  })}
                </div>

                {/* Role Filter */}
                <div className="flex items-center space-x-1 overflow-x-auto pb-1 sm:pb-0">
                  {CARGO_FILTER_OPTIONS.map((item) => {
                    const isSel = roleFilter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setRoleFilter(item.id)}
                        className={`px-2.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                          isSel
                            ? 'bg-slate-900 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Quick Accordion Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-center space-x-2 text-slate-500 font-medium">
                <span>Total: <strong className="text-slate-800 font-bold">{filteredUsers.length}</strong> usuário(s)</span>
                {expandedUserIds.length > 0 && (
                  <span className="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-md font-bold text-[11px] border border-indigo-200">
                    {expandedUserIds.length} expandido(s)
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={handleReloadUsers}
                  disabled={isReloadingUsers}
                  className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300/80 font-bold text-xs transition-all cursor-pointer flex items-center space-x-1.5 disabled:opacity-60 shadow-2xs"
                  title="Executar busca direta do servidor Firestore ignorando o cache offline"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-amber-700 ${isReloadingUsers ? 'animate-spin' : ''}`} />
                  <span>{isReloadingUsers ? 'Sincronizando...' : 'Sincronizar Lista'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenExportPdfModal}
                  disabled={filteredUsers.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-2xs transition-all cursor-pointer flex items-center space-x-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Personalizar colunas e exportar lista de colaboradores em PDF oficial"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>📄 Exportar PDF</span>
                </button>

                <button
                  type="button"
                  onClick={expandAllUsers}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 text-slate-700 font-bold text-xs border border-slate-200 transition-all cursor-pointer flex items-center space-x-1.5"
                  title="Expandir todos os cartões de usuário"
                >
                  <ChevronsDown className="w-3.5 h-3.5" />
                  <span>Expandir Todos</span>
                </button>

                <button
                  type="button"
                  onClick={collapseAllUsers}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs border border-slate-200 transition-all cursor-pointer flex items-center space-x-1.5"
                  title="Recolher todos os cartões de usuário"
                >
                  <ChevronsUp className="w-3.5 h-3.5" />
                  <span>Recolher Todos</span>
                </button>
              </div>
            </div>
          </div>

          {/* Users List Cards - Accordion Layout */}
          <div className="flex flex-col space-y-4 w-full">
            {filteredUsers.length === 0 ? (
              <div className="w-full bg-white border border-slate-200 rounded-3xl p-8 text-center text-slate-500">
                Nenhum usuário encontrado para os critérios selecionados.
              </div>
            ) : (
              filteredUsers.map((user) => {
                const roleStyle = getRoleBadgeStyle(user);
                const userActivities = (user.assignedActivities || activitiesList.map((a) => a.id)).filter(
                  (a) => !REMOVED_CATEGORY_NAMES.has(a)
                );
                const userTurmas = Array.isArray(user.allowedClassIds)
                  ? user.allowedClassIds
                  : (Array.isArray(user.assignedTurmas) ? user.assignedTurmas : availableTurmas);
                const isMasterCoord =
                  user.role === 'coordenador' ||
                  (user.email && user.email.toLowerCase() === 'jfernandoveiga1967@gmail.com') ||
                  user.id === 'usr_coord_1';
                const isExpanded = expandedUserIds.includes(user.id);

                return (
                  <div
                    key={user.id}
                    className={`bg-white border rounded-3xl transition-all w-full overflow-hidden shadow-sm hover:shadow-md ${
                      isExpanded ? 'border-indigo-300 ring-2 ring-indigo-500/10' : 'border-slate-200'
                    }`}
                  >
                    {/* Header (Visível sempre) - Clickable to expand/collapse */}
                    <div
                      onClick={() => toggleUserExpand(user.id)}
                      className={`p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer transition-colors ${
                        isExpanded ? 'bg-slate-50/70 border-b border-slate-100' : 'hover:bg-slate-50/50'
                      }`}
                    >
                      <div className="flex items-start sm:items-center space-x-3.5 min-w-0 flex-1">
                        <div
                          className={`w-12 h-12 rounded-2xl ${
                            user.avatarColor || (isMasterCoord ? 'bg-amber-500' : 'bg-indigo-600')
                          } flex items-center justify-center text-white font-extrabold text-lg shrink-0 shadow-md`}
                        >
                          {user.name ? user.name.charAt(0).toUpperCase() : 'U'}
                        </div>

                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex items-center flex-wrap gap-2">
                            <h3 className="text-base font-extrabold text-slate-900 truncate">{user.name}</h3>
                            {currentUser?.id === user.id && (
                              <span className="text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900 px-2 py-0.5 rounded-md border border-amber-300">
                                Você (Admin)
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-lg border ${roleStyle.bg} ${roleStyle.text} ${roleStyle.border} inline-flex items-center space-x-1`}
                            >
                              {user.role === 'coordenador' ? (
                                <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                              ) : (
                                <GraduationCap className="w-3.5 h-3.5 mr-1" />
                              )}
                              <span>{roleStyle.label}</span>
                            </span>

                            {/* Se for Professor PJ, exibe a oficina vinculada no perfil (ex: 'Professor de Flauta', sem resquícios de Musicalização) */}
                            {(() => {
                              const cargoCat = detectCargoCategory(user);
                              if (cargoCat === 'professor_prestador') {
                                const oficina = getProfessorPJOficina(user);
                                if (oficina) {
                                  return (
                                    <span
                                      title="Oficina Vinculada ao Professor PJ"
                                      className="text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-lg border bg-teal-50 text-teal-800 border-teal-200 inline-flex items-center space-x-1"
                                    >
                                      <Sparkles className="w-3 h-3 text-teal-600 mr-1" />
                                      <span>{oficina}</span>
                                    </span>
                                  );
                                }
                              }
                              return null;
                            })()}

                            {/* Status Badge */}
                            {(() => {
                              const badge = getUserStatusBadge(user);
                              return (
                                <span
                                  className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg border ${badge.bg} ${badge.text} ${badge.border} inline-flex items-center space-x-1`}
                                >
                                  {badge.label}
                                </span>
                              );
                            })()}
                          </div>

                          <div className="flex items-center flex-wrap gap-y-1.5 gap-x-4 text-xs text-slate-500">
                            <span className="flex items-center text-slate-600 font-medium">
                              <Mail className="w-3.5 h-3.5 text-slate-400 mr-1.5 shrink-0" />
                              <span className="truncate">{user.email}</span>
                            </span>

                            {user.phone && (
                              <a
                                href={generateWhatsAppUrl(user.phone, `Olá, ${user.name}! Mensagem da Coordenação do Integral.`)}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Abrir WhatsApp Direct com o colaborador"
                                className="flex items-center text-emerald-700 hover:text-emerald-800 font-bold bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-md border border-emerald-200 text-[11px] transition-colors"
                              >
                                <Phone className="w-3 h-3 text-emerald-600 mr-1 shrink-0" />
                                <span>{formatPhoneDisplay(user.phone)}</span>
                              </a>
                            )}

                            {/* Compact Badges shown in header */}
                            <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                              <BookOpen className="w-3 h-3 text-blue-600" />
                              <span>{isMasterCoord ? 'Todas as Turmas' : `${userTurmas.length} turmas`}</span>
                            </span>

                            <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                              <Sparkles className="w-3 h-3 text-indigo-600" />
                              <span>{userActivities.length} modalidades</span>
                            </span>

                            {isContinuousShift(user, user.contractSchedule) ? (
                              <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                                <Clock className="w-3 h-3 text-amber-600" />
                                <span>Contínua (6h)</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                                <Clock className="w-3 h-3 text-slate-500" />
                                <span>Padrão ({user.contractDailyHoursFormatted || '8h+'})</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Header Action Buttons & Expand Toggle */}
                      <div className="flex items-center space-x-2 shrink-0 self-end md:self-center" onClick={(e) => e.stopPropagation()}>
                        {user.phone && (
                          <a
                            href={generateWhatsAppUrl(user.phone, `Olá, ${user.name}! Tudo bem?\nAqui é a Coordenação do Programa Integral do Colégio Crescer.`)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 transition-all cursor-pointer flex items-center space-x-1 text-xs font-bold shadow-2xs"
                            title="Conversar no WhatsApp"
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="hidden sm:inline">WhatsApp</span>
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenEditModal(user)}
                          className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs transition-all cursor-pointer flex items-center space-x-1.5 shadow-xs"
                          title="Editar cadastro deste usuário"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>

                        {isAdmin && !isMasterCoord && currentUser?.id !== user.id && (
                          <button
                            type="button"
                            onClick={() => setUserToDelete(user)}
                            className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-all cursor-pointer"
                            title="Remover usuário"
                            aria-label={`Remover usuário ${user.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => toggleUserExpand(user.id)}
                          className={`px-3 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer flex items-center space-x-1.5 ${
                            isExpanded
                              ? 'bg-slate-900 text-white shadow-xs hover:bg-slate-800'
                              : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-600/20'
                          }`}
                          title={isExpanded ? 'Recolher detalhes' : 'Expandir detalhes e permissões'}
                        >
                          <span>{isExpanded ? 'Recolher' : 'Ver Detalhes'}</span>
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {/* Accordion Expanded Body */}
                    {isExpanded && (
                      <div className="p-5 sm:p-6 space-y-4 bg-white animate-fade-in border-t border-slate-100">
                        {/* Inactivity / Dismissal Notice */}
                        {isUserInactiveOrDismissed(user) && (
                          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-rose-950">
                            <div className="flex items-center space-x-2.5">
                              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
                              <div>
                                <p className="font-extrabold text-rose-900">
                                  Colaborador(a) {user.status === 'DESLIGADO' ? 'DESLIGADO(A) / CONTRATO ENCERRADO' : 'INATIVO(A) / SUSPENSO(A)'}
                                </p>
                                <p className="text-rose-700 text-[11px] mt-0.5">
                                  {user.dataDesligamento ? `Data do Desligamento: ${formatDateBR(user.dataDesligamento)}` : 'Data de desligamento não informada'}
                                  {user.motivoDesligamento ? ` • Motivo: ${user.motivoDesligamento}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="text-[10px] font-extrabold bg-white text-rose-800 px-2.5 py-1 rounded-lg border border-rose-300 shrink-0">
                              Ocultado da Lista Diária Ativa
                            </span>
                          </div>
                        )}

                        {/* Quick User Details Bar: Password / BirthDate & Direct Edit */}
                        <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                          <div className="flex items-center space-x-2 text-amber-900">
                            <KeyRound className="w-4 h-4 text-amber-600 shrink-0" />
                            <span>
                              Senha de Acesso (Data de Nascimento):{' '}
                              <strong className="font-mono text-slate-900 bg-white px-2 py-0.5 rounded border border-amber-300 text-xs">
                                {formatBirthDateToDisplay(user.birthDate) || user.pin || 'Não cadastrada'}
                              </strong>
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(user)}
                            className="text-amber-800 hover:text-amber-950 font-bold underline cursor-pointer shrink-0"
                          >
                            Alterar dados ou senha completa
                          </button>
                        </div>

                        {/* Contract & Livro Ponto Summary Bar */}
                        <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs text-indigo-950">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="flex items-center space-x-1.5 font-bold">
                              <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>Empresa: <strong className="text-slate-900">{user.empresa || user.company || 'GADAL - Gestão e Apoio'}</strong></span>
                            </div>
                            <span className="text-indigo-300 hidden sm:inline">•</span>
                            <div className="flex items-center space-x-1.5 font-bold">
                              <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>
                                Horário: <strong className="text-slate-900">{user.contractSchedule || 'Conforme escala'}</strong> ({user.contractDailyHoursFormatted || (user.contractDailyHours ? `${user.contractDailyHours}h` : '6h 00min')}/dia)
                              </span>
                            </div>
                            <span className="text-indigo-300 hidden sm:inline">•</span>
                            <div className="flex items-center space-x-1.5 font-bold">
                              <DollarSign className="w-4 h-4 text-emerald-600 shrink-0" />
                              {user.regimeTrabalho === 'prestador_aula_efetiva' ? (
                                (() => {
                                  const dynTeto = calculateDynamicTetoPrestador(user, schedules);
                                  return (
                                    <span>
                                      Regime: <strong className="text-emerald-950 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300">Prestador por Aula Efetiva (PJ/Horista Efetivo)</strong> (R$ {Number(user.valorHoraAula || 33.06).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/aula efetiva) • <span className="text-emerald-800 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Grade: {dynTeto.cargaHorariaSemanalEsperada} aulas/sem (Teto: R$ {dynTeto.tetoFinanceiroSemanal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span> • <span className="text-emerald-700">Ajuda: R$ {Number(user.ajudaDeCusto !== undefined ? user.ajudaDeCusto : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                                    </span>
                                  );
                                })()
                              ) : user.regimeTrabalho === 'professor_horista' ? (
                                (() => {
                                  const cargaInfo = calculateCargaSemanalFixa(user, schedules);
                                  return (
                                    <span>
                                      Regime: <strong className="text-indigo-950 bg-indigo-100 px-1.5 py-0.5 rounded border border-indigo-300">{user.regimeContratual || 'Professor Horista (CLT)'}</strong> (R$ {Number(user.valorHoraAula || 35).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/aula) • <span className="text-indigo-800 font-semibold bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200">Grade: {cargaInfo.aulasSemanaisGrade} aulas/sem (CLT 4,5 sem: {cargaInfo.aulasMensaisContratadas} aulas/mês — Base: R$ {cargaInfo.salarioBaseAulas.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})</span> • <span className="text-emerald-700">Ajuda: R$ {Number(user.ajudaDeCusto !== undefined ? user.ajudaDeCusto : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                                    </span>
                                  );
                                })()
                              ) : (
                                <span>
                                  Regime: <strong className="text-slate-900">{user.regimeContratual || 'Mensalista (220h)'}</strong> — R$ {Number(user.baseSalary !== undefined ? user.baseSalary : 1200).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} • <span className="text-emerald-700">Ajuda: R$ {Number(user.ajudaDeCusto !== undefined ? user.ajudaDeCusto : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                                </span>
                              )}
                            </div>
                          </div>
                          {user.pixKey && (
                            <div className="text-[11px] font-mono text-slate-600 bg-white px-2.5 py-1 rounded-lg border border-indigo-200">
                              PIX: <strong className="text-slate-900">{user.pixKey}</strong>
                            </div>
                          )}
                        </div>

                        {/* Quick Status Control Bar */}
                        {!isMasterCoord && (
                          <div className="bg-slate-100/90 border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs">
                            <div className="flex items-center space-x-2 text-slate-700 font-bold">
                              <UserCheck className="w-4 h-4 text-slate-600 shrink-0" />
                              <span>Status do Colaborador:</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(
                                [
                                  { id: 'ATIVO', label: 'Ativo', bgActive: 'bg-emerald-600 text-white border-emerald-700 shadow-xs' },
                                  { id: 'INATIVO', label: 'Inativo / Suspenso', bgActive: 'bg-rose-600 text-white border-rose-700 shadow-xs' },
                                  { id: 'DESLIGADO', label: 'Desligado', bgActive: 'bg-slate-800 text-white border-slate-900 shadow-xs' },
                                  { id: 'FERIAS', label: 'Férias', bgActive: 'bg-sky-600 text-white border-sky-700 shadow-xs' },
                                  { id: 'LICENCA', label: 'Licença', bgActive: 'bg-amber-600 text-white border-amber-700 shadow-xs' },
                                ] as const
                              ).map((st) => {
                                const isCurrent = (user.status || 'ATIVO') === st.id;
                                return (
                                  <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => handleQuickStatusChange(user, st.id as UserStatus)}
                                    className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                                      isCurrent
                                        ? st.bgActive
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                                    }`}
                                  >
                                    {isCurrent && <span className="mr-1">●</span>}
                                    {st.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Quick Role Control Bar */}
                        {!isMasterCoord && (
                          <div className="bg-slate-100/90 border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs">
                            <div className="flex items-center space-x-2 text-slate-700 font-bold">
                              <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>Cargo / Categoria:</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {(
                                [
                                  { id: 'coordenador', label: 'Coordenador', bgActive: 'bg-amber-500 text-white border-amber-600 shadow-xs' },
                                  { id: 'professor', label: 'Monitor / Professor', bgActive: 'bg-indigo-600 text-white border-indigo-700 shadow-xs' },
                                  { id: 'auxiliar', label: 'Auxiliar', bgActive: 'bg-emerald-600 text-white border-emerald-700 shadow-xs' },
                                  { id: 'nutricionista', label: 'Nutricionista', bgActive: 'bg-teal-600 text-white border-teal-700 shadow-xs' },
                                ] as const
                              ).map((r) => {
                                const isCurrent = (user.role || 'professor') === r.id;
                                return (
                                  <button
                                    key={r.id}
                                    type="button"
                                    onClick={() => handleQuickRoleChange(user, r.id as UserRole)}
                                    className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                                      isCurrent
                                        ? r.bgActive
                                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                                    }`}
                                  >
                                    {isCurrent && <span className="mr-1">●</span>}
                                    {r.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* Permissões, Turmas e Modalidades */}
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3.5 text-xs">
                          {/* Permissões Rápidas: 3 cols on xl */}
                          <div className="xl:col-span-3 bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 flex flex-col justify-between space-y-2.5">
                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                              <span className="font-extrabold text-slate-800 flex items-center space-x-1.5">
                                <ShieldCheck className="w-4 h-4 text-indigo-600" />
                                <span>Permissões de Ação</span>
                              </span>
                              <span className="text-[10px] text-indigo-700 font-bold bg-indigo-100/60 px-2 py-0.5 rounded-full border border-indigo-200">
                                Acesso Direto
                              </span>
                            </div>

                            <div className="space-y-2">
                              <button
                                type="button"
                                onClick={() => handleToggleCanManageStudents(user)}
                                className={`w-full p-2.5 rounded-xl border transition-all text-left flex items-center justify-between cursor-pointer ${
                                  canManageStudents(user)
                                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 font-bold shadow-xs'
                                    : 'bg-white border-slate-200 text-slate-500 font-medium hover:bg-slate-100'
                                }`}
                              >
                                <div className="flex items-center space-x-2 min-w-0">
                                  <Users className={`w-4 h-4 shrink-0 ${canManageStudents(user) ? 'text-emerald-600' : 'text-slate-400'}`} />
                                  <div className="truncate">
                                    <p className="text-[11px] font-extrabold leading-tight">Cadastrar/Editar Alunos</p>
                                    <p className="text-[10px] opacity-80">{canManageStudents(user) ? 'Liberado' : 'Bloqueado'}</p>
                                  </div>
                                </div>
                                <div className={`w-7 h-4 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${canManageStudents(user) ? 'bg-emerald-600 justify-end' : 'bg-slate-300 justify-start'}`}>
                                  <div className="w-3 h-3 rounded-full bg-white shadow-xs" />
                                </div>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleToggleCanMarkAttendance(user)}
                                className={`w-full p-2.5 rounded-xl border transition-all text-left flex items-center justify-between cursor-pointer ${
                                  canMarkAttendance(user)
                                    ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-900 font-bold shadow-xs'
                                    : 'bg-white border-slate-200 text-slate-500 font-medium hover:bg-slate-100'
                                }`}
                              >
                                <div className="flex items-center space-x-2 min-w-0">
                                  <CheckCircle2 className={`w-4 h-4 shrink-0 ${canMarkAttendance(user) ? 'text-indigo-600' : 'text-slate-400'}`} />
                                  <div className="truncate">
                                    <p className="text-[11px] font-extrabold leading-tight">Lançar Chamada & Presença</p>
                                    <p className="text-[10px] opacity-80">{canMarkAttendance(user) ? 'Liberado' : 'Bloqueado'}</p>
                                  </div>
                                </div>
                                <div className={`w-7 h-4 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${canMarkAttendance(user) ? 'bg-indigo-600 justify-end' : 'bg-slate-300 justify-start'}`}>
                                  <div className="w-3 h-3 rounded-full bg-white shadow-xs" />
                                </div>
                              </button>
                            </div>
                          </div>

                          {/* Turmas Liberadas: 4 cols on xl */}
                          <div className="xl:col-span-4 bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 flex flex-col justify-between space-y-2">
                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70 text-[11px] font-extrabold text-slate-800">
                              <span className="flex items-center space-x-1.5 truncate">
                                <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                                <span className="truncate">Turmas ({isMasterCoord ? 'Todas (Admin)' : `${userTurmas.length} de ${availableTurmas.length}`})</span>
                              </span>
                              {!isMasterCoord && (
                                <div className="flex items-center space-x-2 text-[10px] shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleAssignAllTurmas(user)}
                                    className="text-blue-600 hover:text-blue-800 font-extrabold cursor-pointer hover:underline"
                                  >
                                    Todas
                                  </button>
                                  <span className="text-slate-300">•</span>
                                  <button
                                    type="button"
                                    onClick={() => handleClearAllTurmas(user)}
                                    className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                                  >
                                    Limpar
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto py-1">
                              {availableTurmas.map((t, tIdx) => {
                                const isAssigned = isMasterCoord || userTurmas.includes(t);
                                return (
                                  <button
                                    key={`${t}-${tIdx}`}
                                    type="button"
                                    disabled={isMasterCoord}
                                    onClick={() => handleToggleUserTurma(user, t)}
                                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer flex items-center space-x-1 ${
                                      isAssigned
                                        ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                                        : 'bg-white text-slate-400 border-slate-200 hover:border-slate-300 hover:text-slate-600 opacity-60'
                                    } ${isMasterCoord ? 'cursor-default' : ''}`}
                                    title={isAssigned ? `Clique para revogar ${t}` : `Clique para liberar ${t}`}
                                  >
                                    <span>{isAssigned ? '✓' : '+'}</span>
                                    <span>{t}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Modalidades Liberadas: 5 cols on xl */}
                          <div className="md:col-span-2 xl:col-span-5 bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 flex flex-col justify-between space-y-2">
                            <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70 text-[11px] font-extrabold text-slate-800">
                              <span className="flex items-center space-x-1.5 truncate">
                                <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                                <span className="truncate">Modalidades Liberadas ({userActivities.length})</span>
                              </span>
                              <div className="flex items-center space-x-2 text-[10px] shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleAssignAllActivities(user)}
                                  className="text-indigo-600 hover:text-indigo-800 font-extrabold cursor-pointer hover:underline"
                                >
                                  Todas
                                </button>
                                <span className="text-slate-300">•</span>
                                <button
                                  type="button"
                                  onClick={() => handleClearAllActivities(user)}
                                  className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                                >
                                  Limpar
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto py-1">
                              {activitiesList
                                .filter((act) => !REMOVED_CATEGORY_NAMES.has(act.id) && !REMOVED_CATEGORY_NAMES.has(act.name))
                                .map((act) => {
                                const isAssigned = userActivities.includes(act.id);
                                return (
                                  <button
                                    key={act.id}
                                    type="button"
                                    onClick={() => handleToggleUserActivity(user, act.id)}
                                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border transition-all cursor-pointer flex items-center space-x-1 ${
                                      isAssigned
                                        ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                                        : 'bg-white text-slate-400 border-slate-200 hover:border-slate-300 hover:text-slate-600 opacity-60'
                                    }`}
                                    title={isAssigned ? `Clique para revogar ${act.id}` : `Clique para liberar ${act.id}`}
                                  >
                                    <span>{isAssigned ? '✓' : '+'}</span>
                                    <span>{act.id}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>

                        {/* Abas Liberadas */}
                        <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 flex flex-col justify-between space-y-2 mt-3.5">
                          <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70 text-[11px] font-extrabold text-slate-800">
                            <span className="flex items-center space-x-1.5 truncate">
                              <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span className="truncate">
                                Abas Liberadas ({isCoordenador(user) ? 'Todas (Coordenador)' : `${(user.allowedTabs || []).length} de ${AVAILABLE_APP_TABS.length}`})
                              </span>
                            </span>
                            {!isCoordenador(user) && (
                              <div className="flex items-center space-x-2 text-[10px] shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleAssignAllTabs(user)}
                                  className="text-indigo-600 hover:text-indigo-800 font-extrabold cursor-pointer hover:underline"
                                >
                                  Marcar Todas
                                </button>
                                <span className="text-slate-300">•</span>
                                <button
                                  type="button"
                                  onClick={() => handleClearAllTabs(user)}
                                  className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                                >
                                  Desmarcar Todas
                                </button>
                              </div>
                            )}
                          </div>

                          {isCoordenador(user) ? (
                            <div className="p-2.5 bg-amber-50/80 border border-amber-200/80 rounded-xl text-amber-800 text-[11px] flex items-center space-x-2">
                              <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                              <span>Perfil <strong>Coordenador</strong> possui acesso total e irrestrito a todas as abas do sistema por padrão.</span>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-1.5 pt-1">
                              {AVAILABLE_APP_TABS.map((tab) => {
                                const isAssigned = Array.isArray(user.allowedTabs) && user.allowedTabs.includes(tab.id);
                                return (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => handleToggleUserTab(user, tab.id)}
                                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer flex items-center justify-between ${
                                      isAssigned
                                        ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-indigo-300 hover:bg-white hover:text-slate-900'
                                    }`}
                                    title={isAssigned ? `Clique para revogar ${tab.label}` : `Clique para liberar ${tab.label}`}
                                  >
                                    <span className="truncate mr-1">{tab.label}</span>
                                    <span className="shrink-0">{isAssigned ? '✓' : '+'}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ================= SECTION 2: EXTRACURRICULAR ACTIVITIES LAYER (ACCORDION / COLAPSÁVEL) ================= */}
      {activeSubTab === 'activities' && (
        <div className="space-y-6">
          {/* Top Control Bar with Search, Filters & Accordion Actions */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Camada de Gestão de Modalidades</h3>
                <p className="text-xs text-slate-500">
                  Gerencie atividades extracurriculares, especificações de materiais e professores vinculados.
                </p>
              </div>

              <button
                type="button"
                onClick={handleOpenNewActivityModal}
                className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold text-xs rounded-xl shadow-md cursor-pointer flex items-center justify-center space-x-1.5 shrink-0 self-start md:self-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Nova Atividade</span>
              </button>
            </div>

            {/* Search and Category Filters */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={activitySearchTerm}
                  onChange={(e) => setActivitySearchTerm(e.target.value)}
                  placeholder="Buscar modalidade, descrição ou material..."
                  className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Filter Chips */}
              <div className="flex items-center space-x-1 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
                {(
                  [
                    { id: 'TODAS', label: 'Todas as Modalidades' },
                    { id: 'CHAMADA', label: 'Exige Chamada' },
                    { id: 'ROTINA', label: 'Apenas Grade' },
                    { id: 'PERSONALIZADA', label: 'Personalizadas' },
                  ] as const
                ).map((f) => {
                  const isSel = activityTypeFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setActivityTypeFilter(f.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                        isSel
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quick Accordion Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-center space-x-2 text-slate-500 font-medium">
                <span>
                  Total: <strong className="text-slate-800 font-bold">{filteredActivities.length}</strong> modalidade(s)
                </span>
                {expandedActivityIds.length > 0 && (
                  <span className="bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-md font-bold text-[11px] border border-indigo-200">
                    {expandedActivityIds.length} expandida(s)
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={expandAllActivities}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 text-slate-700 font-bold text-xs border border-slate-200 transition-all cursor-pointer flex items-center space-x-1.5"
                  title="Expandir todas as modalidades"
                >
                  <ChevronsDown className="w-3.5 h-3.5" />
                  <span>Expandir Todas</span>
                </button>

                <button
                  type="button"
                  onClick={collapseAllActivities}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs border border-slate-200 transition-all cursor-pointer flex items-center space-x-1.5"
                  title="Recolher todas as modalidades"
                >
                  <ChevronsUp className="w-3.5 h-3.5" />
                  <span>Recolher Todas</span>
                </button>
              </div>
            </div>
          </div>

          {/* Activities List - Accordion Cards */}
          <div className="flex flex-col space-y-4 w-full">
            {filteredActivities.length === 0 ? (
              <div className="w-full bg-white border border-slate-200 rounded-3xl p-8 text-center text-slate-500">
                Nenhuma modalidade encontrada para os critérios selecionados.
              </div>
            ) : (
              filteredActivities.map((act) => {
                const assignedProfs = users.filter((u) => Array.isArray(u.assignedActivities) && u.assignedActivities.includes(act.id));
                const isExpanded = expandedActivityIds.includes(act.id);
                const requiresRoll = act.requiresRollCall !== false;

                return (
                  <div
                    key={act.id}
                    className={`bg-white border rounded-3xl transition-all w-full overflow-hidden shadow-sm hover:shadow-md ${
                      isExpanded ? 'border-indigo-300 ring-2 ring-indigo-500/10' : 'border-slate-200'
                    }`}
                  >
                    {/* Header (Always visible) - Clickable for Accordion Toggle */}
                    <div
                      onClick={() => toggleActivityExpand(act.id)}
                      className={`p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 cursor-pointer transition-colors select-none ${
                        isExpanded ? 'bg-slate-50/70 border-b border-slate-100' : 'hover:bg-slate-50/50'
                      }`}
                      title={isExpanded ? `Clique para recolher ${act.name || act.id}` : `Clique para expandir ${act.name || act.id}`}
                    >
                      {/* Left: Badge, Title, Category Pill, and Summary Tags */}
                      <div className="flex items-start sm:items-center space-x-3.5 min-w-0 flex-1">
                        <div className="shrink-0">
                          <ActivityBadge
                            activity={act.id}
                            iconName={act.icon}
                            customIconUrl={act.customIconUrl}
                            customEquipment={act.defaultEquipment}
                            size="lg"
                          />
                        </div>

                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex items-center flex-wrap gap-2">
                            <h3 className="text-base font-extrabold text-slate-900 truncate">
                              {act.name || act.id}
                            </h3>

                            {requiresRoll ? (
                              <span className="inline-flex items-center space-x-1 text-[10px] font-extrabold uppercase bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full border border-emerald-300">
                                <Check className="w-3 h-3 text-emerald-700 shrink-0" />
                                <span>Exige Chamada</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center space-x-1 text-[10px] font-extrabold uppercase bg-amber-100 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-300">
                                <Clock className="w-3 h-3 text-amber-700 shrink-0" />
                                <span>Grade / Rotina</span>
                              </span>
                            )}

                            {act.isCustom && (
                              <span className="text-[10px] font-extrabold uppercase bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full border border-purple-200">
                                Personalizada
                              </span>
                            )}
                          </div>

                          <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                            <span className="flex items-center space-x-1">
                              <span className="font-semibold text-slate-700">Material Padrão:</span>
                              <span className="truncate max-w-[200px] sm:max-w-xs text-slate-600">
                                {act.defaultEquipment || 'Nenhum material cadastrado'}
                              </span>
                            </span>

                            <span className="flex items-center space-x-1">
                              <span className="font-semibold text-slate-700">Professores:</span>
                              <span className="font-bold text-indigo-600">
                                {assignedProfs.length} vinculado(s)
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Actions (Edit, Delete, Accordion Toggle) */}
                      <div
                        className="flex items-center space-x-2 shrink-0 self-end md:self-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* Edit Button */}
                        <button
                          type="button"
                          onClick={() => handleOpenEditActivityModal(act)}
                          className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-xs transition-all cursor-pointer flex items-center space-x-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Editar</span>
                        </button>

                        {/* Delete Button */}
                        <button
                          type="button"
                          onClick={() => setActivityToDelete(act)}
                          className="p-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition-all cursor-pointer"
                          title="Excluir modalidade"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>

                        {/* Accordion Toggle Arrow */}
                        <button
                          type="button"
                          onClick={() => toggleActivityExpand(act.id)}
                          className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-all cursor-pointer ${
                            isExpanded
                              ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
                              : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200 shadow-2xs'
                          }`}
                          title={isExpanded ? 'Recolher detalhes' : 'Expandir detalhes'}
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Body (Expanded View) */}
                    {isExpanded && (
                      <div className="p-5 sm:p-6 space-y-5 bg-white border-t border-slate-100 animate-fadeIn">
                        {/* Bento Grid: Details & Material */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* Description & Objective */}
                          <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 space-y-2">
                            <div className="flex items-center space-x-1.5 pb-2 border-b border-slate-200/70 text-xs font-extrabold text-slate-800">
                              <Info className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>Descrição & Finalidade Pedagógica</span>
                            </div>
                            <p className="text-xs text-slate-600 leading-relaxed font-medium">
                              {act.description || 'Atividade extracurricular integrada à rotina do Programa Integral.'}
                            </p>
                            <div className="pt-2 text-[11px] text-slate-500">
                              <span className="font-bold text-slate-700">Tipo de Controle: </span>
                              {requiresRoll ? (
                                <span className="text-emerald-700 font-bold">
                                  Lançamento no Diário de Classe com registro de frequência por aluno.
                                </span>
                              ) : (
                                <span className="text-amber-700 font-bold">
                                  Grade horária e rotina geral (não exige lista de chamada individual).
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Equipment & Kit Required */}
                          <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 space-y-2">
                            <div className="flex items-center space-x-1.5 pb-2 border-b border-slate-200/70 text-xs font-extrabold text-slate-800">
                              <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>Equipamentos e Materiais Padrão</span>
                            </div>
                            <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs text-slate-700 font-semibold shadow-2xs">
                              {act.defaultEquipment || 'Sem equipamento específico cadastrado.'}
                            </div>
                            <p className="text-[11px] text-slate-500">
                              💡 Este material é sugerido automaticamente ao cadastrar novos horários desta modalidade na Grade Horária.
                            </p>
                          </div>
                        </div>

                        {/* Associated Teachers & Monitors */}
                        <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-slate-200/70 text-xs font-extrabold text-slate-800">
                            <span className="flex items-center space-x-1.5">
                              <Users className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span>
                                Professores e Monitores Vinculados ({assignedProfs.length})
                              </span>
                            </span>
                            <span className="text-[10px] text-slate-400 font-semibold">
                              Gerenciado na aba Usuários
                            </span>
                          </div>

                          {assignedProfs.length === 0 ? (
                            <div className="bg-white border border-dashed border-slate-200 rounded-xl p-4 text-center">
                              <p className="text-xs text-slate-500 font-medium">
                                Nenhum professor ou monitor vinculado a esta modalidade no momento.
                              </p>
                              <p className="text-[11px] text-indigo-600 font-bold mt-1">
                                Acesse a aba &quot;Usuários e Permissões&quot; para vincular professores a esta atividade.
                              </p>
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                              {assignedProfs.map((prof) => (
                                <div
                                  key={prof.id}
                                  className="bg-white border border-slate-200 rounded-xl p-2.5 flex items-center space-x-2.5 shadow-2xs"
                                >
                                  <div
                                    className={`w-8 h-8 rounded-lg ${
                                      prof.avatarColor || 'bg-indigo-600'
                                    } text-white font-black text-xs flex items-center justify-center shrink-0 shadow-2xs`}
                                  >
                                    {prof.name ? prof.name.charAt(0).toUpperCase() : 'P'}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <h4 className="text-xs font-bold text-slate-900 truncate">
                                      {prof.name}
                                    </h4>
                                    <span className="text-[10px] text-slate-500 truncate block">
                                      {prof.email}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ================= SECTION 3: GRADE HORÁRIA / SCHEDULES ================= */}
      {activeSubTab === 'schedules' && (
        <ScheduleManager
          turmas={availableTurmas}
          activitiesList={activitiesList}
          schedules={schedules}
          users={users}
          currentUser={currentUser}
          onSaveScheduleBlock={onSaveScheduleBlock || (() => {})}
          onDeleteScheduleBlock={onDeleteScheduleBlock || (() => {})}
          onBatchSaveSchedules={onBatchSaveSchedules}
          onUpdateUserPhone={(userId, newPhone) => {
            const target = users.find((u) => u.id === userId);
            if (target) {
              onSaveUser({
                ...target,
                phone: newPhone.trim() || undefined,
                updatedAt: new Date().toISOString(),
              });
            }
          }}
        />
      )}

      {/* ================= SECTION 4: FERIADOS E RECESSOS ESCOLARES ================= */}
      {activeSubTab === 'holidays' && (
        <HolidayManager
          holidays={holidays}
          onSaveHoliday={onSaveHoliday || (() => {})}
          onDeleteHoliday={onDeleteHoliday || (() => {})}
          onBatchSaveHolidays={onBatchSaveHolidays}
        />
      )}

      {/* MODAL: ADD / EDIT USER */}
      {(editingUser || isNewUserModalOpen) && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-5 animate-fade-in my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {editingUser ? 'Editar Cargo e Permissões do Usuário' : 'Cadastrar Novo Usuário por E-mail'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ajuste o e-mail, cargo e modalidades associadas em tempo real.
                </p>
              </div>
              <button
                onClick={() => {
                  setEditingUser(null);
                  setIsNewUserModalOpen(false);
                }}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFormSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Nome Completo:
                  </label>
                  <input
                    type="text"
                    value={formName ?? ''}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Ex: Prof. Roberto Santos"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    required
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                    E-mail:
                  </label>
                  <input
                    type="email"
                    value={formEmail ?? ''}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="Ex: roberto@crescer.edu.br"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Cargo / Categoria de Acesso:
                </label>
                {editingUser && (((editingUser.email || '').toLowerCase() === 'jfernandoveiga1967@gmail.com') || editingUser.id === 'usr_coord_1') ? (
                  <div className="w-full px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 font-bold text-xs flex items-center justify-between shadow-xs">
                    <span className="flex items-center space-x-1.5">
                      <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Coordenador Geral (Administrador Master - Acesso Total)</span>
                    </span>
                    <span className="text-[10px] uppercase font-extrabold bg-amber-200 text-amber-900 px-2 py-0.5 rounded">
                      Perfil Principal Protegido
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <select
                      value={formCargoCategory}
                      onChange={(e) => handleCargoCategoryChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-800 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer text-xs shadow-2xs"
                    >
                      <option value="coordenador">Coordenador (Administrador)</option>
                      <option value="auxiliar_adi">Auxiliar (ADI)</option>
                      <option value="professor_horista">Professor Horista (CLT)</option>
                      <option value="professor_prestador">Professor Prestador (PJ / Aula Efetiva)</option>
                      <option value="monitor">Monitor</option>
                      <option value="nutricionista">Nutricionista (Cardápio e Alimentação)</option>
                    </select>
                    <div className="flex items-start gap-1.5 text-[11px] text-indigo-900 bg-indigo-50/70 p-2.5 rounded-xl border border-indigo-200">
                      <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                      <span className="leading-snug">
                        {formCargoCategory === 'coordenador'
                          ? 'Coordenador (Administrador): Permissão Admin total e 100% das abas do sistema liberadas.'
                          : formCargoCategory === 'auxiliar_adi'
                          ? 'Auxiliar (ADI): Regime Mensalista Jornada Padrão (220h) • Abas: Atividades do Momento, Chamada, Semanário, Livro Ponto e Cardápio.'
                          : formCargoCategory === 'professor_horista'
                          ? 'Professor Horista (CLT): Regime Professor Horista CLT (DSR + Hora-Ativ.) • Abas: Chamada, Semanário, Livro Ponto e Relatório.'
                          : formCargoCategory === 'professor_prestador'
                          ? 'Professor Prestador (PJ / Aula Efetiva): Regime Prestador por Aula Efetiva PJ / Horista Efetivo • Abas: Chamada, Semanário e Demonstrativo Financeiro.'
                          : formCargoCategory === 'monitor'
                          ? 'Monitor: Jornada Contínua (6h) / Padrão • Abas: Atividades do Momento, Chamada, Semanário, Livro Ponto e Manual e Normas.'
                          : 'Configurações sincronizadas para a função selecionada.'}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Status do Colaborador (Situação Funcional & Livro Ponto) */}
              {(!editingUser || (((editingUser.email || '').toLowerCase() !== 'jfernandoveiga1967@gmail.com') && editingUser.id !== 'usr_coord_1')) && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Situação Funcional / Status no Livro Ponto:</span>
                    </label>
                    <span
                      className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                        formStatus === 'ATIVO'
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : formStatus === 'DESLIGADO'
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : 'bg-slate-200 text-slate-700 border-slate-300'
                      }`}
                    >
                      {formStatus === 'ATIVO' ? 'Ativo (Na Escala Diária)' : formStatus === 'DESLIGADO' ? 'Desligado (Histórico Preservado)' : 'Inativo (Suspenso)'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFormStatus('ATIVO');
                        setFormDataDesligamento('');
                        setFormMotivoDesligamento('');
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formStatus === 'ATIVO'
                          ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20 text-emerald-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs text-emerald-800 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          <span>ATIVO</span>
                        </span>
                        {formStatus === 'ATIVO' && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        Aparece na lista de batidas diárias e espelhos de ponto ativos.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFormStatus('INATIVO')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formStatus === 'INATIVO'
                          ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-500/20 text-amber-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs text-amber-800 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          <span>INATIVO</span>
                        </span>
                        {formStatus === 'INATIVO' && <Check className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        Afastado/suspenso temporariamente. Oculto na lista diária.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFormStatus('DESLIGADO');
                        if (!formDataDesligamento) {
                          setFormDataDesligamento(new Date().toISOString().split('T')[0]);
                        }
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formStatus === 'DESLIGADO'
                          ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-500/20 text-rose-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs text-rose-800 flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5 text-rose-600" />
                          <span>DESLIGADO</span>
                        </span>
                        {formStatus === 'DESLIGADO' && <Check className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        Contrato rescindido. Bloqueia novas batidas; preserva relatórios passados.
                      </p>
                    </button>
                  </div>

                  {/* Detalhes de Desligamento / Inativação */}
                  {(formStatus === 'DESLIGADO' || formStatus === 'INATIVO') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 animate-fade-in">
                      <div>
                        <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px] flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span>Data do Desligamento / Inativação:</span>
                        </label>
                        <input
                          type="date"
                          value={formDataDesligamento}
                          onChange={(e) => setFormDataDesligamento(e.target.value)}
                          className="w-full px-3 py-2 bg-white border border-rose-300 rounded-xl text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </div>

                      <div>
                        <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px]">
                          Motivo / Observações do DP:
                        </label>
                        <input
                          type="text"
                          value={formMotivoDesligamento}
                          onChange={(e) => setFormMotivoDesligamento(e.target.value)}
                          placeholder="Ex: Término de contrato, transferência, etc."
                          className="w-full px-3 py-2 bg-white border border-rose-300 rounded-xl text-slate-900 font-medium text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 flex items-center space-x-1.5">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>Data de Nascimento:</span>
                  </label>
                  <input
                    type="date"
                    value={formBirthDate}
                    onChange={(e) => setFormBirthDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    required
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 flex items-center space-x-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Telefone / WhatsApp:</span>
                  </label>
                  <input
                    type="tel"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="Ex: (19) 99999-9999 ou 19999999999"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              {/* Seção Contratual & Livro Ponto */}
              <div className="p-4 bg-gradient-to-br from-indigo-50/80 to-slate-50 border border-indigo-200/90 rounded-2xl space-y-3.5 shadow-2xs">
                <div className="flex items-center justify-between pb-2 border-b border-indigo-100">
                  <span className="text-xs font-black text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
                    <Briefcase className="w-4 h-4 text-indigo-600" />
                    Contrato & Livro Ponto (Empresa / Convênio)
                  </span>
                  <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-indigo-200/80 text-indigo-900 border border-indigo-300/60">
                    Folha & Ponto
                  </span>
                </div>

                {/* Campo Empresa / Convênio */}
                <div>
                  <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px] flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    <span>Empresa Conveniada / Vinculada (Cabeçalho do Ponto & Recibo):</span>
                  </label>
                  <input
                    type="text"
                    value={formCompany}
                    onChange={(e) => setFormCompany(e.target.value)}
                    placeholder="Ex: GADAL - Gestão e Apoio, Colégio Crescer, etc."
                    className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    Nome da empresa conveniada que sairá no cabeçalho do Livro Ponto, Espelho e Recibo de Pagamento.
                  </span>
                </div>

                {/* Grid PIX e Bolsa Auxílio */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px]">
                      Chave PIX para Pagamento:
                    </label>
                    <input
                      type="text"
                      value={formPixKey}
                      onChange={(e) => setFormPixKey(e.target.value)}
                      placeholder="Ex: CPF, celular, e-mail ou chave aleatória"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {/* Seleção de Regime de Trabalho (Mensalista 220h vs Professor Horista vs Prestador por Aula Efetiva) */}
                <div className="p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block font-bold text-indigo-950 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                      <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>Regime de Trabalho Contratual:</span>
                    </label>
                    <span className="text-[10px] font-semibold text-indigo-700 bg-white/80 px-2 py-0.5 rounded-md border border-indigo-100">
                      {formRegimeTrabalho === 'prestador_aula_efetiva'
                        ? 'Aulas Efetivas com Chamada • Sem DSR/Feriados'
                        : formRegimeTrabalho === 'professor_horista'
                        ? 'Aulas Reais + 5% Hora-Ativ. + 1/6 DSR'
                        : 'Jornada Padrão • Divisor 220h'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setFormRegimeTrabalho('mensalista')}
                      className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                        formRegimeTrabalho === 'mensalista'
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-xs">Mensalista</div>
                        <div className={`text-[10px] ${formRegimeTrabalho === 'mensalista' ? 'text-indigo-200' : 'text-slate-500'}`}>
                          Jornada Padrão (220h)
                        </div>
                      </div>
                      {formRegimeTrabalho === 'mensalista' && <Check className="w-4 h-4 text-white" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => setFormRegimeTrabalho('professor_horista')}
                      className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                        formRegimeTrabalho === 'professor_horista'
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-xs">Professor Horista</div>
                        <div className={`text-[10px] ${formRegimeTrabalho === 'professor_horista' ? 'text-indigo-200' : 'text-slate-500'}`}>
                          CLT (DSR + Hora-Ativ.)
                        </div>
                      </div>
                      {formRegimeTrabalho === 'professor_horista' && <Check className="w-4 h-4 text-white" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFormRegimeTrabalho('prestador_aula_efetiva');
                        if (!formValorHoraAula || Number(formValorHoraAula) <= 0) {
                          setFormValorHoraAula(33.06);
                        }
                        if (!formDuracaoAulaMinutos || Number(formDuracaoAulaMinutos) <= 0) {
                          setFormDuracaoAulaMinutos(50);
                        }
                      }}
                      className={`px-3 py-2 rounded-xl text-left border transition text-xs font-semibold flex items-center justify-between cursor-pointer ${
                        formRegimeTrabalho === 'prestador_aula_efetiva'
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="font-bold text-xs">Prestador por Aula Efetiva</div>
                        <div className={`text-[10px] ${formRegimeTrabalho === 'prestador_aula_efetiva' ? 'text-emerald-100' : 'text-slate-500'}`}>
                          PJ / Horista Efetivo
                        </div>
                      </div>
                      {formRegimeTrabalho === 'prestador_aula_efetiva' && <Check className="w-4 h-4 text-white" />}
                    </button>
                  </div>

                  {/* Campos Condicionais conforme o Regime */}
                  {formRegimeTrabalho === 'prestador_aula_efetiva' ? (
                    <div className="p-3 bg-white border border-emerald-300 rounded-xl space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-emerald-950 text-[11px] mb-1 flex items-center justify-between">
                            <span>Valor da Hora-Aula (R$): *</span>
                            <span className="text-[9px] text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">Por Aula Dada</span>
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            required
                            value={formValorHoraAula}
                            onChange={(e) => setFormValorHoraAula(e.target.value)}
                            placeholder="Ex: 33.06"
                            className="w-full px-3 py-2 bg-emerald-50/40 border border-emerald-300 rounded-xl text-emerald-950 font-bold font-mono text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <span className="text-[9px] text-slate-500 block mt-0.5">
                            Valor creditado exclusivamente por aula realizada com chamada
                          </span>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 text-[11px] mb-1">
                            Duração da Aula (minutos):
                          </label>
                          <input
                            type="number"
                            min="30"
                            max="120"
                            value={formDuracaoAulaMinutos}
                            onChange={(e) => setFormDuracaoAulaMinutos(e.target.value === '' ? '' : Math.max(1, Number(e.target.value)))}
                            placeholder="50"
                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <span className="text-[9px] text-slate-400 block mt-0.5">
                            Duração padrão das oficinas: 50 minutos
                          </span>
                        </div>
                      </div>

                      <div className="p-2.5 bg-emerald-50/70 border border-emerald-200 rounded-lg text-[10px] text-emerald-950 space-y-0.5">
                        <div className="font-bold flex items-center gap-1 text-emerald-950">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          Regras de Medição de Prestação de Serviços (Aula Efetiva):
                        </div>
                        <p>
                          • <strong>Sincronização com a Grade Horária:</strong> O teto semanal e a carga horária esperada são derivados DINAMICAMENTE dos horários ativos cadastrados na Grade Horária Semanal (sem travas manuais de teto na ficha de cadastro).
                        </p>
                        <p>
                          • <strong>Aulas Realizadas na Grade:</strong> Remuneração integral (ex: R$ 33,06) por aula com chamada concluída que conste na Grade Horária ('🟢 Aula Efetiva Ministrada').
                        </p>
                        <p>
                          • <strong>Aulas Fora da Grade:</strong> Chamadas realizadas fora da grade ficam como 'Aguardando Validação de Aula Extra/Substituição'.
                        </p>
                        <p>
                          • <strong>Feriados e Recessos:</strong> Aulas não ocorridas em feriados NÃO geram crédito (R$ 0,00).
                        </p>
                        <p>
                          • <strong>Valor Líquido:</strong> Total de Aulas Efetivas Ministradas × Valor da Hora-Aula (sem reflexo de DSR ou hora-atividade).
                        </p>
                      </div>
                    </div>
                  ) : formRegimeTrabalho === 'professor_horista' ? (
                    <div className="p-3 bg-white border border-indigo-200 rounded-xl space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-indigo-950 text-[11px] mb-1 flex items-center justify-between">
                            <span>Valor da Hora-Aula (R$): *</span>
                            <span className="text-[9px] text-rose-600 font-bold bg-rose-50 px-1.5 py-0.5 rounded">Obrigatório</span>
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            required
                            value={formValorHoraAula}
                            onChange={(e) => setFormValorHoraAula(e.target.value)}
                            placeholder="Ex: 31.49"
                            className="w-full px-3 py-2 bg-indigo-50/40 border border-indigo-300 rounded-xl text-indigo-950 font-bold font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-[9px] text-slate-500 block mt-0.5">
                            Remuneração devida por hora-aula ministrada
                          </span>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 text-[11px] mb-1">
                            Duração da Hora-Aula (minutos):
                          </label>
                          <input
                            type="number"
                            min="30"
                            max="120"
                            value={formDuracaoAulaMinutos}
                            onChange={(e) => setFormDuracaoAulaMinutos(e.target.value === '' ? '' : Math.max(1, Number(e.target.value)))}
                            placeholder="50"
                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-[9px] text-slate-400 block mt-0.5">
                            Padrão curricular: 50 minutos por aula
                          </span>
                        </div>
                      </div>

                      <div className="p-2.5 bg-indigo-50/60 rounded-lg text-[10px] text-indigo-900 space-y-0.5">
                        <div className="font-bold flex items-center gap-1 text-indigo-950">
                          <Info className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          Regras CLT do Professor Horista (Sincronizado com a Grade Horária):
                        </div>
                        <p>
                          • <strong>Carga Semanal Fixa da Grade:</strong> calculada dinamicamente dos horários ativos da semana.
                        </p>
                        <p>
                          • <strong>Salário Base CLT (4,5 semanas):</strong> (Aulas Semanais da Grade × 4,5) × Valor da Hora-Aula (Art. 320 § 1º CLT).
                        </p>
                        <p>
                          • <strong>Hora-Atividade (5%):</strong> Salário Base de Aulas × 0,05 (preparação de aulas e planejamento).
                        </p>
                        <p>
                          • <strong>DSR (1/6):</strong> (Salário Base + Hora-Atividade) ÷ 6 (Lei 605/49 e Súmula 351 TST).
                        </p>
                        <p>
                          • <strong>Frequência & Exceções:</strong> Feriados mantêm remuneração integral garantida; faltas injustificadas geram desconto proporcional direto de Aula + HA + DSR; aulas fora da grade entram como Horas Extras (+50%).
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-slate-700 uppercase tracking-wider text-[11px] mb-1 flex items-center gap-1">
                            <DollarSign className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>Salário Base Mensal (R$):</span>
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={formBaseSalary}
                            onChange={(e) => setFormBaseSalary(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))}
                            placeholder="Ex: 1200.00"
                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-[9px] text-slate-400 block mt-0.5">
                            {formBaseSalary ? `Hora contratual: R$ ${(Number(formBaseSalary) / (Number(formContractDivisorHours) || 220)).toFixed(2)}/h` : 'Referência 220h'}
                          </span>
                        </div>

                        <div>
                          <label className="block font-semibold text-slate-700 text-[11px] mb-1">
                            Divisor Mensal (Horas):
                          </label>
                          <input
                            type="number"
                            min="1"
                            value={formContractDivisorHours}
                            onChange={(e) => setFormContractDivisorHours(e.target.value === '' ? '' : Math.max(1, Number(e.target.value)))}
                            placeholder="220"
                            className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <span className="text-[9px] text-slate-400 block mt-0.5">
                            Padrão contratual CLT: 220h (Carga 8,8h/dia)
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Ajuda de Custo Fixa (Válida para Ambos os Regimes) */}
                  <div className="p-3 bg-emerald-50/90 border border-emerald-300 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2">
                      <div className="p-1.5 bg-emerald-100 rounded-lg text-emerald-700 shrink-0">
                        <DollarSign className="w-4 h-4" />
                      </div>
                      <div>
                        <label className="block font-bold text-emerald-950 text-xs">
                          Ajuda de Custo Fixa Mensal (R$):
                        </label>
                        <span className="text-[10px] text-emerald-700 block">
                          Verba não salarial • Paga 100% líquida (sem descontos INSS/FGTS e sem compor base de horas extras/faltas/DSR).
                        </span>
                      </div>
                    </div>
                    <div className="w-full sm:w-36">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={formAjudaDeCusto}
                        onChange={(e) => setFormAjudaDeCusto(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-2.5 py-1.5 bg-white border border-emerald-400 rounded-lg text-emerald-950 font-bold font-mono text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      <span className="text-[9px] text-emerald-700 block text-right mt-0.5">Valor contratual livre</span>
                    </div>
                  </div>
                </div>

                {/* Tipo de Jornada Selector */}
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700 uppercase tracking-wider text-[11px] flex items-center justify-between">
                    <span>Tipo de Jornada de Trabalho:</span>
                    <span className="text-[10px] text-indigo-600 font-bold">
                      {formWorkShiftType === 'continua_6h'
                        ? '2 Batidas (Entrada e Saída Direta • Sem Almoço)'
                        : formWorkShiftType === 'padrao_8h'
                        ? '4 Batidas (Entrada 1, Almoço, Retorno, Saída 2 • 8h48/dia)'
                        : 'Horário Livre'}
                    </span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFormWorkShiftType('continua_6h');
                        if (!formContractSchedule || formContractSchedule.includes('/')) {
                          setFormContractSchedule('11:40 - 17:40');
                        }
                        setFormContractDailyHoursFormatted('6h00min');
                        setFormContractDailyMinutes(360);
                        setFormContractDailyHours(6);
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formWorkShiftType === 'continua_6h'
                          ? 'bg-indigo-50/90 border-indigo-500 ring-2 ring-indigo-500/20 text-indigo-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs flex items-center gap-1.5">
                          <span>⚡</span>
                          <span>Jornada Contínua (6h)</span>
                        </span>
                        {formWorkShiftType === 'continua_6h' && (
                          <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        Exige apenas 2 batidas diárias (Entrada e Saída Direta). Sem intervalo de almoço obrigatório.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFormWorkShiftType('padrao_8h');
                        // Preenchimento livre sem horários fixos engessados
                        if (formContractSchedule === '11:40 - 17:40') {
                          setFormContractSchedule('');
                        }
                        setFormContractDailyHoursFormatted('8h48min');
                        setFormContractDailyMinutes(528);
                        setFormContractDailyHours(8.8);
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formWorkShiftType === 'padrao_8h'
                          ? 'bg-indigo-50/90 border-indigo-500 ring-2 ring-indigo-500/20 text-indigo-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs flex items-center gap-1.5">
                          <span>🍴</span>
                          <span>Jornada Padrão</span>
                        </span>
                        {formWorkShiftType === 'padrao_8h' && (
                          <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        4 batidas (Entrada 1, Almoço, Retorno, Saída 2). Carga diária padrão de 8h48min (44h semanais / 220h mensais).
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFormWorkShiftType('personalizada')}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                        formWorkShiftType === 'personalizada'
                          ? 'bg-indigo-50/90 border-indigo-500 ring-2 ring-indigo-500/20 text-indigo-950 shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-xs flex items-center gap-1.5">
                          <span>⚙️</span>
                          <span>Personalizada</span>
                        </span>
                        {formWorkShiftType === 'personalizada' && (
                          <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 leading-tight">
                        Defina livremente qualquer formato e carga horária específica.
                      </p>
                    </button>
                  </div>
                </div>

                {/* Grid Horário Contratual, Carga Horária e Data de Início / Admissão */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  <div className="sm:col-span-5">
                    <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px] flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>Horário Contratual (Preenchimento Livre):</span>
                    </label>
                    <input
                      type="text"
                      value={formContractSchedule}
                      onChange={(e) => handleScheduleInputChange(e.target.value)}
                      placeholder="Ex: 07:00 - 12:00 / 13:00 - 16:48"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Detecta automaticamente 1 ou 2 turnos com intervalo.
                    </span>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px] flex items-center justify-between">
                      <span>Carga Diária:</span>
                      <span className="text-[10px] font-mono text-indigo-600 font-extrabold">
                        {formContractDailyMinutes} min
                      </span>
                    </label>
                    <input
                      type="text"
                      value={formContractDailyHoursFormatted}
                      onChange={(e) => handleDailyHoursChange(e.target.value)}
                      placeholder="Ex: 8h 48min"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-bold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Formato Xh YYmin ou horas
                    </span>
                  </div>

                  <div className="sm:col-span-4">
                    <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1 text-[11px] flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>Data de Início / Admissão:</span>
                    </label>
                    <input
                      type="date"
                      value={formStartDate}
                      onChange={(e) => setFormStartDate(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 font-semibold text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      Ponto apurado somente a partir desta data.
                    </span>
                  </div>
                </div>

                {/* Dynamic Calculation Helper Card */}
                {scheduleCalculation.shiftsCount > 0 && (
                  <div className="p-3 bg-indigo-50/90 border border-indigo-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-indigo-950">
                    <div className="flex items-center space-x-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-extrabold">{scheduleCalculation.summary}</span>
                    </div>
                    <div className="flex items-center space-x-1.5 self-start sm:self-auto shrink-0">
                      <span className="text-[10px] bg-white text-indigo-900 font-mono font-bold px-2 py-0.5 rounded-md border border-indigo-200">
                        {scheduleCalculation.workedMinutes} min úteis
                      </span>
                      {scheduleCalculation.lunchBreakMinutes > 0 && (
                        <span className="text-[10px] bg-amber-100 text-amber-900 font-extrabold px-2 py-0.5 rounded-full border border-amber-300">
                          Almoço Descontado
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-bold text-slate-800 uppercase tracking-wider text-xs">
                    Atribuir Modalidades Extracurriculares ao Usuário:
                  </label>
                  <div className="flex items-center space-x-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setFormActivities(rollCallExtracurriculars.map((a) => a.id))}
                      className="text-indigo-600 hover:text-indigo-800 font-extrabold cursor-pointer hover:underline"
                    >
                      Todas
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() => setFormActivities([])}
                      className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                    >
                      Limpar
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 mb-2">
                  Selecione as modalidades com chamada individual gerenciadas por este professor/monitor:
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {rollCallExtracurriculars.map((act) => {
                    const isChecked = formActivities.includes(act.id);
                    return (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => toggleActivityInForm(act.id)}
                        className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                          isChecked
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-900 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        <ActivityBadge
                          activity={act.id}
                          iconName={act.icon}
                          customIconUrl={act.customIconUrl}
                          customEquipment={act.defaultEquipment}
                          size="sm"
                        />
                        {isChecked && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Atribuir Turmas Liberadas ao Usuário */}
              <div className="pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-bold text-slate-800 uppercase tracking-wider text-xs">
                    Atribuir Turmas Liberadas ao Usuário:
                  </label>
                  <div className="flex items-center space-x-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setFormTurmas(availableTurmas)}
                      className="text-blue-600 hover:text-blue-800 font-extrabold cursor-pointer hover:underline"
                    >
                      Todas
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() => setFormTurmas([])}
                      className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                    >
                      Limpar
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 mb-2">
                  Selecione os anos escolares e turmas para liberação de acesso:
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto p-1 border border-slate-100 rounded-xl bg-slate-50/50">
                  {availableTurmas.map((t, tIdx) => {
                    const isChecked = formRole === 'coordenador' || formTurmas.includes(t);
                    return (
                      <button
                        key={`${t}-${tIdx}`}
                        type="button"
                        onClick={() => toggleTurmaInForm(t)}
                        className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                          isChecked
                            ? 'bg-blue-50 border-blue-300 text-blue-900 font-bold'
                            : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-100'
                        }`}
                      >
                        <span className="text-xs truncate">{t}</span>
                        {isChecked && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Abas Liberadas */}
              <div className="pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-bold text-slate-800 uppercase tracking-wider text-xs">
                    Abas Liberadas:
                  </label>
                  <div className="flex items-center space-x-2 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setFormAllowedTabs([...ALL_APP_TAB_IDS])}
                      className="text-indigo-600 hover:text-indigo-800 font-extrabold cursor-pointer hover:underline"
                    >
                      Marcar Todas
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() => setFormAllowedTabs([])}
                      className="text-slate-500 hover:text-slate-700 font-bold cursor-pointer hover:underline"
                    >
                      Desmarcar Todas
                    </button>
                  </div>
                </div>

                {formRole === 'coordenador' && (
                  <div className="p-3 mb-2.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Perfil <strong>Coordenador (Administrador)</strong>: Todas as abas do sistema pré-selecionadas. Ajustes finos manuais disponíveis abaixo.</span>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 mb-2">
                  Defina quais abas e módulos do aplicativo este colaborador pode visualizar e acessar:
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1 border border-slate-100 rounded-xl bg-slate-50/50">
                  {AVAILABLE_APP_TABS.map((tab) => {
                    const isChecked = formRole === 'coordenador'
                      ? (Array.isArray(formAllowedTabs) && formAllowedTabs.length > 0 ? formAllowedTabs.includes(tab.id) : true)
                      : (Array.isArray(formAllowedTabs) && formAllowedTabs.includes(tab.id));
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => toggleTabInForm(tab.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                          isChecked
                            ? 'bg-indigo-600 border-indigo-700 text-white font-bold shadow-sm ring-2 ring-indigo-300/70'
                            : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-200 hover:bg-slate-50'
                        }`}
                      >
                        <div className="truncate pr-2">
                          <span className={`text-xs block truncate ${isChecked ? 'text-white font-extrabold' : 'text-slate-800 font-medium'}`}>{tab.label}</span>
                          {tab.description && (
                            <span className={`text-[10px] block truncate font-normal ${isChecked ? 'text-indigo-100' : 'text-slate-400'}`}>
                              {tab.description}
                            </span>
                          )}
                        </div>
                        {isChecked ? (
                          <CheckCircle2 className="w-4 h-4 text-white shrink-0 fill-indigo-700" />
                        ) : (
                          <div className="w-4 h-4 rounded-full border-2 border-slate-300 shrink-0 bg-white" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <SaveStatusBanner
                id="modal-user-status-banner"
                isPending={modalAction.isPending}
                pendingText="Gravando dados do usuário no Firestore..."
                successNotice={modalAction.successNotice}
                error={modalAction.error}
                onClearError={modalAction.clearError}
                className="mt-3"
              />

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingUser(null);
                    setIsNewUserModalOpen(false);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  disabled={modalAction.isPending || isSavingUser}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold shadow-md shadow-indigo-600/30 transition-all cursor-pointer flex items-center space-x-2 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {modalAction.isPending || isSavingUser ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Gravando no Firestore...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>{editingUser ? 'Salvar Alterações' : 'Criar Usuário'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT ACTIVITY */}
      {(editingActivity || isNewActivityModalOpen) && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-5 animate-fade-in my-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {editingActivity ? 'Editar Atividade Extracurricular' : 'Criar Nova Atividade Extracurricular'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Adicione modalidades esportivas, artísticas ou culturais ao programa.
                </p>
              </div>
              <button
                onClick={() => {
                  setEditingActivity(null);
                  setIsNewActivityModalOpen(false);
                }}
                className="p-2 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveActivitySubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Nome da Atividade / Modalidade:
                </label>
                <input
                  type="text"
                  value={actName}
                  onChange={(e) => handleActNameChange(e.target.value)}
                  placeholder="Ex: Xadrez, Teatro, Robótica, Karatê, Capoeira..."
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
              </div>

              {/* Ícone ou Imagem Personalizada */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="block font-bold text-slate-700 uppercase tracking-wider">
                    Identidade Visual / Ícone da Modalidade:
                  </label>
                  <span className="text-[10px] text-slate-500 font-semibold">
                    {actCustomIconUrl ? 'Imagem própria ativa' : `Padrão: ${actIcon}`}
                  </span>
                </div>

                {/* Sub-tabs: Enviar Imagem vs Biblioteca Lucide */}
                <div className="flex p-1 bg-slate-100/90 rounded-xl gap-1 border border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setIconSourceTab('upload')}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      iconSourceTab === 'upload'
                        ? 'bg-white text-indigo-700 shadow-xs border border-slate-200/60'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload de Imagem (PNG, SVG, JPG)</span>
                    {actCustomIconUrl && (
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIconSourceTab('preset')}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      iconSourceTab === 'preset'
                        ? 'bg-white text-indigo-700 shadow-xs border border-slate-200/60'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Biblioteca de Ícones</span>
                  </button>
                </div>

                {/* Hidden File Input */}
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleIconFileUpload}
                  accept="image/png,image/svg+xml,image/jpeg,image/jpg,image/webp"
                  className="hidden"
                />

                {/* Error Banner */}
                {iconUploadError && (
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                    <XCircle className="w-4 h-4 shrink-0 text-rose-500" />
                    <span>{iconUploadError}</span>
                  </div>
                )}

                {/* TAB 1: UPLOAD DE IMAGEM */}
                {iconSourceTab === 'upload' && (
                  <div className="space-y-2">
                    {actCustomIconUrl ? (
                      /* Active Custom Image Box */
                      <div className="bg-emerald-50/70 border border-emerald-200/90 rounded-2xl p-3.5 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-extrabold text-emerald-900 flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Ícone Personalizado Cadastrado</span>
                          </span>
                          <span className="text-[10px] uppercase font-extrabold px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full border border-emerald-200">
                            Ativo
                          </span>
                        </div>

                        <div className="flex items-center gap-3 bg-white/90 p-2.5 rounded-xl border border-emerald-100 shadow-2xs">
                          <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center p-1.5 shrink-0 overflow-hidden">
                            <img
                              src={actCustomIconUrl}
                              alt="Ícone personalizado"
                              className="w-full h-full object-contain"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                (e.currentTarget as HTMLElement).style.display = 'none';
                              }}
                            />
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 truncate">
                              {actName || 'Modalidade'} (Custom Icon)
                            </p>
                            <p className="text-[10px] text-slate-500">
                              Renderizado nos cartões de gestão e chips da grade horária.
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-3 py-1.5 bg-white hover:bg-slate-50 text-indigo-700 font-bold rounded-xl border border-indigo-200 text-xs transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Trocar Imagem</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleRemoveCustomIcon}
                            className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-xl border border-rose-200 text-xs transition-all cursor-pointer flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remover Imagem</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      /* Upload Dropzone / Button */
                      <div
                        onClick={() => fileInputRef.current?.click()}
                        className="border-2 border-dashed border-slate-300 hover:border-indigo-400 bg-slate-50/70 hover:bg-indigo-50/40 rounded-2xl p-4 text-center cursor-pointer transition-all space-y-2 group"
                      >
                        <div className="w-10 h-10 mx-auto rounded-2xl bg-white group-hover:bg-indigo-100/70 text-slate-500 group-hover:text-indigo-600 border border-slate-200 group-hover:border-indigo-300 flex items-center justify-center transition-colors shadow-2xs">
                          <Upload className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-xs font-extrabold text-slate-800 group-hover:text-indigo-900">
                            Clique para selecionar um ícone ou imagem
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            Formatos aceitos: <strong>PNG</strong> (com fundo transparente), <strong>SVG</strong> vetorial ou <strong>JPG</strong> (máx. 5MB).
                          </p>
                        </div>
                        <button
                          type="button"
                          className="px-3 py-1 bg-white group-hover:bg-indigo-600 text-slate-700 group-hover:text-white font-bold rounded-xl border border-slate-200 group-hover:border-indigo-600 text-[11px] transition-colors shadow-2xs pointer-events-none"
                        >
                          Procurar Arquivo no Computador
                        </button>
                      </div>
                    )}

                    <p className="text-[11px] text-slate-500 leading-snug">
                      💡 <strong>Dica de Fallback:</strong> Caso não envie uma imagem ou se ela for removida, o sistema usará automaticamente o ícone selecionado na aba Biblioteca ({actIcon}).
                    </p>
                  </div>
                )}

                {/* TAB 2: BIBLIOTECA DE ÍCONES LUCIDE */}
                {iconSourceTab === 'preset' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-600 font-medium">
                        Selecione o ícone padrão ou de fallback:
                      </span>
                      {actName && (
                        <button
                          type="button"
                          onClick={handleResetToAutoIcon}
                          className="text-[10px] font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 px-2 py-0.5 rounded-lg border border-indigo-200 transition-all cursor-pointer flex items-center gap-1"
                          title="Detectar automaticamente com base no nome digitado"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Auto-detectar</span>
                        </button>
                      )}
                    </div>

                    {/* Icon search / filter */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={iconSearchTerm}
                        onChange={(e) => setIconSearchTerm(e.target.value)}
                        placeholder="Filtrar ícones (ex: esporte, música, arte, luta, natação)..."
                        className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      {iconSearchTerm && (
                        <button
                          type="button"
                          onClick={() => setIconSearchTerm('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                        >
                          ×
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5 max-h-40 overflow-y-auto pr-1 border border-slate-100 rounded-2xl p-1.5 bg-slate-50/50">
                      {availableIconList
                        .filter((ic) => {
                          if (!iconSearchTerm) return true;
                          const q = iconSearchTerm.toLowerCase();
                          return ic.id.toLowerCase().includes(q) || ic.label.toLowerCase().includes(q);
                        })
                        .map((ic) => {
                          const isSel = actIcon === ic.id;
                          return (
                            <button
                              key={ic.id}
                              type="button"
                              onClick={() => {
                                setActIcon(ic.id);
                                setIsManualIconChosen(true);
                              }}
                              className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center space-x-2 shrink-0 ${
                                isSel
                                  ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-xs ring-2 ring-indigo-500/20'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-indigo-50/60 hover:border-indigo-200'
                              }`}
                              title={`${ic.label} (${ic.id})`}
                            >
                              <span className={isSel ? 'text-white' : 'text-indigo-600'}>
                                {renderActivityIcon(ic.id, 'w-4 h-4')}
                              </span>
                              <span className="text-[11px] truncate flex-1 leading-tight">
                                {ic.label.split('/')[0].trim()}
                              </span>
                              {isSel && <Check className="w-3 h-3 text-white shrink-0 ml-auto" />}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* Live Preview Box */}
                <div className="bg-slate-100/90 border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
                  <div>
                    <span className="text-[10px] font-extrabold text-slate-500 uppercase tracking-wider block">
                      Prévia do Chip Visual:
                    </span>
                    <div className="mt-1">
                      <ActivityBadge
                        activity={actName.trim() || 'Nome da Atividade'}
                        iconName={actIcon}
                        customIconUrl={actCustomIconUrl}
                        size="md"
                      />
                    </div>
                  </div>

                  <div className="text-left sm:text-right text-[11px]">
                    {actCustomIconUrl ? (
                      <span className="text-emerald-700 font-extrabold flex items-center sm:justify-end gap-1">
                        <Check className="w-3.5 h-3.5" />
                        Usando Imagem Enviada
                      </span>
                    ) : (
                      <span className="text-slate-600 font-medium">
                        Ícone Padrão: <strong className="text-indigo-700 font-bold">{actIcon}</strong>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Tipo de Atividade & Chamada de Presença:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setActRequiresRollCall(true)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-1.5 ${
                      actRequiresRollCall
                        ? 'bg-emerald-50 border-emerald-300 ring-2 ring-emerald-500/20 text-emerald-950'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-xs flex items-center gap-1.5">
                        <Check className={`w-3.5 h-3.5 ${actRequiresRollCall ? 'text-emerald-600' : 'text-slate-400'}`} />
                        Exige Chamada (Diário)
                      </span>
                      {actRequiresRollCall && (
                        <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Gera lista de presença e coluna no diário de frequência diária.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActRequiresRollCall(false)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between space-y-1.5 ${
                      !actRequiresRollCall
                        ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-500/20 text-amber-950'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-xs flex items-center gap-1.5">
                        <Clock className={`w-3.5 h-3.5 ${!actRequiresRollCall ? 'text-amber-600' : 'text-slate-400'}`} />
                        Apenas Grade
                      </span>
                      {!actRequiresRollCall && (
                        <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Evento ou bloco de horário (ex: Almoço, Lanche, Parque) sem chamada de presença.
                    </p>
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Descrição da Atividade / Modalidade:
                </label>
                <textarea
                  value={actDescription}
                  onChange={(e) => setActDescription(e.target.value)}
                  placeholder="Descreva o objetivo ou dinâmica da aula..."
                  rows={2}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Equipamento / Material Padrão Exigido:
                </label>
                <input
                  type="text"
                  value={actDefaultEquipment}
                  onChange={(e) => setActDefaultEquipment(e.target.value)}
                  placeholder="Ex: Tabuleiro de Xadrez e Caderno de Anotações"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => {
                    setEditingActivity(null);
                    setIsNewActivityModalOpen(false);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 font-bold hover:bg-slate-100 transition-all cursor-pointer"
                >
                  Cancelar
                </button>

                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-500 hover:to-blue-500 text-white font-extrabold shadow-md shadow-indigo-600/30 transition-all cursor-pointer flex items-center space-x-2"
                >
                  <Save className="w-4 h-4" />
                  <span>Salvar Atividade</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: DELETE USER CONFIRMATION */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fade-in text-center">
            <div className="w-14 h-14 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto">
              <Trash2 className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-extrabold text-slate-900">Deseja remover este usuário?</h3>
            <p className="text-xs text-slate-600">
              Tem certeza que deseja excluir permanentemente o cadastro de <strong>{userToDelete.name}</strong> ({userToDelete.email})? Esta ação não pode ser desfeita.
            </p>

            <div className="flex items-center justify-center space-x-3 pt-2">
              <button
                onClick={() => setUserToDelete(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDeleteUser}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer text-xs shadow-md shadow-rose-600/20"
              >
                Sim, Remover Usuário
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE ACTIVITY CONFIRMATION */}
      {activityToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 animate-fade-in text-center">
            <div className="w-14 h-14 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto">
              <Trash2 className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-extrabold text-slate-900">Excluir Atividade Extracurricular?</h3>
            <p className="text-xs text-slate-600">
              Tem certeza que deseja excluir a modalidade <strong>{activityToDelete.name}</strong>?
            </p>

            <div className="flex items-center justify-center space-x-3 pt-2">
              <button
                onClick={() => setActivityToDelete(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDeleteActivity}
                className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer text-xs shadow-md shadow-rose-600/20"
              >
                Sim, Excluir Modalidade
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Personalização de Colunas do Relatório em PDF */}
      {isExportPdfModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl max-w-xl w-full p-6 shadow-2xl space-y-5 animate-fade-in text-left">
            {/* Modal Header */}
            <div className="flex items-start justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-12 h-12 bg-indigo-50 border border-indigo-200 text-indigo-600 rounded-2xl flex items-center justify-center shadow-xs">
                  <FileText className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900">Personalizar Relatório de Colaboradores em PDF</h3>
                  <p className="text-xs text-slate-500">
                    Selecione as colunas que devem constar no relatório cadastral de colaboradores.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExportPdfModalOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Fechar modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Informações de Filtro Ativo */}
            <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center space-x-2">
                <span className="font-semibold text-slate-600">Alvo do Relatório:</span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full font-bold text-xs bg-indigo-100 text-indigo-800 border border-indigo-200">
                  {filteredUsers.length} colaborador(es)
                </span>
              </div>
              <div className="text-[11px] text-slate-500 font-medium">
                {statusFilter === 'ATIVOS' && 'Filtrado: Apenas Ativos'}
                {statusFilter === 'INATIVOS' && 'Filtrado: Inativos / Desligados'}
                {statusFilter === 'TODOS' && 'Filtrado: Todos os Status'}
                {roleFilter !== 'TODOS' && ` • Cargo: ${CARGO_FILTER_LABELS[roleFilter] || roleFilter}`}
                {searchTerm.trim() && ` • Busca: "${searchTerm.trim()}"`}
              </div>
            </div>

            {/* Atalhos de Seleção Rápida */}
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Colunas ({selectedPdfColumns.length} de {PDF_AVAILABLE_COLUMNS.length} selecionadas):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSelectAllPdfColumns}
                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold border border-indigo-200 transition-colors cursor-pointer flex items-center space-x-1"
                  >
                    <CheckSquare className="w-3 h-3" />
                    <span>Marcar Todas</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectOnlyContactsPdfColumns}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold border border-amber-200 transition-colors cursor-pointer flex items-center space-x-1"
                  >
                    <Phone className="w-3 h-3 text-amber-600" />
                    <span>Apenas Contatos (Nome + Telefone)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectBasicRegistrationPdfColumns}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-bold border border-emerald-200 transition-colors cursor-pointer flex items-center space-x-1"
                  >
                    <Briefcase className="w-3 h-3 text-emerald-600" />
                    <span>Apenas Cadastro Básico (Nome + Cargo + Status)</span>
                  </button>
                </div>
              </div>

              {/* Lista de Colunas com Checkboxes Estilizados */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-72 overflow-y-auto pr-1">
                {PDF_AVAILABLE_COLUMNS.map((col) => {
                  const isSelected = selectedPdfColumns.includes(col.id);
                  const Icon = col.icon;
                  const isRequired = col.required;

                  return (
                    <div
                      key={col.id}
                      onClick={() => !isRequired && handleTogglePdfColumn(col.id)}
                      className={`flex items-start space-x-3 p-3 rounded-2xl border transition-all ${
                        isRequired
                          ? 'bg-slate-50 border-slate-200 cursor-not-allowed opacity-90'
                          : isSelected
                          ? 'bg-indigo-50/70 border-indigo-200 shadow-2xs cursor-pointer hover:bg-indigo-50'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={isRequired}
                        onChange={() => {}}
                        className="mt-0.5 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 cursor-pointer disabled:cursor-not-allowed accent-indigo-600"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <Icon className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-indigo-600' : 'text-slate-400'}`} />
                          <span className={`text-xs font-bold truncate ${isSelected ? 'text-indigo-950' : 'text-slate-700'}`}>
                            {col.label}
                          </span>
                          {isRequired && (
                            <span className="text-[10px] bg-slate-200/90 text-slate-700 px-1.5 py-0.2 rounded font-semibold shrink-0">
                              Obrigatório / Fixo
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-tight mt-0.5 line-clamp-1">
                          {col.desc}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsExportPdfModalOpen(false)}
                disabled={isGeneratingPdf}
                className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold hover:bg-slate-100 cursor-pointer text-xs transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmExportPdf}
                disabled={isGeneratingPdf || selectedPdfColumns.length === 0}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md shadow-indigo-600/20 cursor-pointer transition-all flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isGeneratingPdf ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-white" />
                    <span>Gerando e Baixando PDF...</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-4 h-4" />
                    <span>📄 Gerar e Baixar PDF</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
