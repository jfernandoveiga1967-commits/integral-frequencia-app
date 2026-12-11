// Programa do Integral - Colégio Crescer: Aplicação Principal
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { ShieldCheck, GraduationCap, UserCheck, ArrowRight, ChevronDown, ChevronUp, AlertTriangle, X, Search, CheckCircle, Calendar, UserX, Lock, ShieldAlert, Bell, Clock, HeartHandshake } from 'lucide-react';
import { Student, AttendanceRecord, ActivityType, TurmaType, WeekInfo, UserProfile, UserRole, ActivityItem, ScheduleBlock, HolidayItem, PontoRecord, PontoMonthClosing, DayOfWeek, SemanarioPlan, TurmaAtribuicao, DepartureAlertSettings, UserNotification, SofiaAdminAiAlert } from './types';
import { INITIAL_HOLIDAYS, ACTIVITIES_LIST, INITIAL_STUDENTS, TURMAS_LIST, OFFICIAL_ROLL_CALL_MODALITIES } from './data/initialData';
import {
  loadStudents,
  saveStudents,
  fetchStudents,
  removeStudentFromLocalStorage,
  markStudentAsDeleted,
  normalizeStudent,
  mergeStudentData,
  mergeStudentsList,
  loadAttendanceRecords,
  saveAttendanceRecords,
  loadTurmas,
  saveTurmas,
  loadActivities,
  saveActivities,
  loadSchedules,
  saveSchedules,
  loadHolidays,
  saveHolidays,
  loadPontoRecords,
  savePontoRecords,
  loadPontoClosings,
  savePontoClosings,
  loadSemanarioPlans,
  saveSemanarioPlans,
  getSemanarioOutbox,
  resetAllData,
  isMockStudent,
  checkAndInactivateExpiredTemporaryStudents,
  pickMostRecentStudentRecord,
  deduplicateStudentsList,
  getStudentDeduplicationKey,
  parseUpdatedAtMs,
} from './utils/storageUtils';
import { loadLocalQuadroAtribuicoes, saveLocalQuadroAtribuicoes, reconcileAtribuicoesWithTurmas, generateTurmaAtribuicaoId } from './utils/atribuicoesStorage';
import { getISOWeekNumber, getWeekInfo, toISODateString, formatDateBR, formatDiasFrequencia, isHolidayOrRecess, mergeHolidaysIdempotent, deduplicateHolidaysList, sanitizeMisplacedAndDuplicate2026Holidays } from './utils/dateUtils';
import { sortTurmasPedagogical } from './utils/turmaUtils';
import { getDailyConsolidatedMetrics } from './utils/frequenciaUtils';
import { getStoredUser, saveStoredUser, getLocalUsersList, saveLocalUsersList, normalizeAndDeduplicateUsers, ADMIN_EMAIL, PRESET_USERS, isCoordenador, isAdmin, isTabAllowed, getUserAllowedTabs, isPurgedUser } from './utils/authUtils';
import { Header, TabType } from './components/Header';
import { Footer } from './components/Footer';
import { AttendanceSheet } from './components/AttendanceSheet';
import { CurrentActivities } from './components/CurrentActivities';
import { StudentManager } from './components/StudentManager';
import { WeeklyReport } from './components/WeeklyReport';
import { WeeklyLibrary } from './components/WeeklyLibrary';
import { UserManagement } from './components/UserManagement';
import { LivroPonto } from './components/LivroPonto';
import { SemanarioMain } from './components/Semanario/SemanarioMain';
import { CardapioCulinaria } from './components/CardapioCulinaria';
import { ManualOrientacoes } from './components/ManualOrientacoes';
import { FinancialManagement } from './components/FinancialManagement';
import { LoginScreen } from './components/LoginScreen';

const TransporteModule = React.lazy(() => import('./modules/transporte/components/TransporteModule'));
import { DepartureAlertBanner } from './components/DepartureAlertBanner';
import { UserNotificationBanner } from './components/UserNotificationBanner';
import { PedagogicalFeedbackModal } from './components/PedagogicalFeedbackModal';
import { UserProfileModal } from './components/UserProfile';
import { subscribePendingFeedbacksForUser } from './services/feedbackService';
import { deleteUser } from './services/userService';
import { syncSingleStudentFinancialProfile } from './services/financialService';
import { SofiaAssistant } from './components/SofiaAssistant';
import { getStoredSofiaAdminAlert, clearStoredSofiaAdminAlert, SOFIA_ADMIN_ALERT_EVENT } from './services/sofiaService';
import {
  clearServerSession,
  clearSofiaClientMemoryAndStorage,
  establishServerSession,
  getServerSessionToken,
  getSofiaAuthHeaders,
} from './services/authSessionService';
import {
  USER_NOTIFICATIONS_UPDATED_EVENT,
  resolvePersistentSofiaAdminAlert,
  subscribeSofiaPersistentAdminAlert,
} from './services/sofiaSecurityService';
import { useWebPushNotifications } from './hooks/useWebPushNotifications';
import {
  DepartureAlertItem,
  DepartureStage,
  evaluateDepartureAlerts,
  cleanOldDepartureAlertStorageKeys,
  markDepartureAsAlerted,
} from './utils/departureAlertUtils';
import {
  silentUnlockAudioContext,
  isAudioContextReady,
  playDepartureAlertSound,
  playDepartureStage1Sound,
  playDepartureStage2Sound,
  playDepartureStage3Sound,
} from './utils/notificationUtils';
import {
  subscribeStudents,
  subscribeRecords,
  subscribeDepartureAlertSettings,
  subscribeDashboardRecords,
  subscribeTurmas,
  subscribeUsers,
  subscribeActivities,
  subscribeToSchedules,
  subscribeHolidays,
  subscribePontoRecords,
  savePontoRecordToFirestore,
  batchSavePontoRecordsToFirestore,
  subscribePontoClosings,
  savePontoClosingToFirestore,
  subscribeSemanarioPlans,
  subscribeTodaySemanarioPlans,
  saveSemanarioPlanToFirestore,
  deleteSemanarioPlanFromFirestore,
  batchSaveSemanarioPlansToFirestore,
  subscribeQuadroAtribuicoes,
  saveTurmaAtribuicaoToFirestore,
  batchSaveQuadroAtribuicoesToFirestore,
  deleteTurmaAtribuicaoFromFirestore,
  saveStudentToFirestore,
  registerRecentLocalStudentEdit,
  deleteStudentFromFirestore,
  saveRecordToFirestore,
  deleteAttendanceRecordFromFirestore,
  batchSaveRecordsToFirestore,
  batchDeleteAttendanceRecordsFromFirestore,
  reconnectFirestore,
  processAttendanceOutbox,
  processSemanarioOutbox,
  saveTurmaToFirestore,
  deleteTurmaFromFirestore,
  saveUserToFirestore,
  deleteUserFromFirestore,
  fetchAllUsersDirectFromServer,
  saveActivityToFirestore,
  deleteActivityFromFirestore,
  saveScheduleBlockToFirestore,
  deleteScheduleBlockFromFirestore,
  saveAllSchedulesToFirestore,
  batchSyncSchedulesToFirestore,
  saveHolidayToFirestore,
  deleteHolidayFromFirestore,
  batchDeleteHolidaysFromFirestore,
  batchSaveHolidaysToFirestore,
  testFirestoreConnection,
  getIsFirestoreQuotaExceeded,
  forceDirectServerSync,
  recalculateAndTriggerConsolidation,
  autoConsolidateAndClosePastPendingCalls,
  deleteAttendanceRecordsForStudentsOnDate,
  deleteDoc,
  doc,
  db,
} from './firebase';
import {
  broadcastSyncEvent,
  subscribeToSyncEvents,
  initConnectivityMonitor,
  subscribeConnectionStatus,
  forceManualSync,
  ConnectionState,
} from './services/syncService';
import {
  subscribeUserNotifications,
  markUserNotificationAsRead,
} from './services/notificationService';
import { recordQuadroSnapshot } from './services/quadroHistoryService';
import {
  deduplicateSemanarioPlans,
  upsertSemanarioPlans,
  resolveCanonicalSemanarioPlan,
  deduplicateScheduleBlocks,
  upsertScheduleBlocks,
} from './utils/scheduleDeduplication';
import { restoreMiniMaternal2026 } from './services/studentService';

export default function App() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser());
  const [users, setUsers] = useState<UserProfile[]>(() => getLocalUsersList());
  const [activitiesList, setActivitiesList] = useState<ActivityItem[]>(() => loadActivities());
  const [schedules, setSchedules] = useState<ScheduleBlock[]>(() => loadSchedules());
  const [holidays, setHolidays] = useState<HolidayItem[]>(() => loadHolidays());
  const holidaysRef = useRef<HolidayItem[]>(holidays);
  holidaysRef.current = holidays;
  const sanitizedDeletedHolidayIdsRef = useRef<Set<string>>(new Set());
  const [students, setStudents] = useState<Student[]>(() => {
    const local = loadStudents().filter((s) => !isMockStudent(s));
    return local.length > 0 ? local : INITIAL_STUDENTS.map((s) => normalizeStudent(s));
  });
  const recentStudentEditsRef = useRef<Map<string, { student: Student; updatedAtMs: number; expiresAtMs: number }>>(new Map());

  const protectStudentsAgainstStaleIncoming = useCallback(
    (prevStudents: Student[], incomingStudents: Student[]): Student[] => {
      const nowMs = Date.now();
      const prevById = new Map<string, Student>();
      const prevByKey = new Map<string, Student>();
      (prevStudents || []).forEach((st) => {
        if (!st || !st.id) return;
        prevById.set(st.id, st);
        prevByKey.set(getStudentDeduplicationKey(st), st);
      });

      // Limpa entradas expiradas da guarda recente
      recentStudentEditsRef.current.forEach((entry, key) => {
        if (nowMs > entry.expiresAtMs) {
          recentStudentEditsRef.current.delete(key);
        }
      });

      const protectedList = (incomingStudents || []).map((inc) => {
        if (!inc || !inc.id) return inc;
        const incKey = getStudentDeduplicationKey(inc);
        const incTs = parseUpdatedAtMs(inc.updatedAt);

        const guard =
          recentStudentEditsRef.current.get(inc.id) ||
          recentStudentEditsRef.current.get(incKey);
        if (guard && nowMs <= guard.expiresAtMs) {
          if (incTs < guard.updatedAtMs) {
            return { ...guard.student, id: inc.id };
          }
          // Se timestamp empatar ou snapshot parcial ainda vier com atividades antigas dentro da janela de proteção
          if (incTs === guard.updatedAtMs) {
            const incActs = (inc.activities || []).slice().sort().join('|');
            const guardActs = (guard.student.activities || []).slice().sort().join('|');
            if (incActs !== guardActs) {
              return { ...guard.student, id: inc.id };
            }
          }
        }

        const prevMatch = prevById.get(inc.id) || prevByKey.get(incKey);
        if (prevMatch) {
          const prevTs = parseUpdatedAtMs(prevMatch.updatedAt);
          if (prevTs > 0 && (incTs === 0 || prevTs > incTs)) {
            return mergeStudentData(prevMatch, inc);
          }
        }
        return inc;
      });

      return deduplicateStudentsList(protectedList);
    },
    []
  );
  const [isInitialStudentsLoaded, setIsInitialStudentsLoaded] = useState<boolean>(() => {
    const local = loadStudents().filter((s) => !isMockStudent(s));
    return local.length > 0;
  });
  const [records, setRecords] = useState<AttendanceRecord[]>(() => loadAttendanceRecords());
  const [turmas, setTurmas] = useState<string[]>(() => {
    const local = loadTurmas();
    return local.length > 0 ? sortTurmasPedagogical(local) : sortTurmasPedagogical(TURMAS_LIST);
  });
  const [pontoRecords, setPontoRecords] = useState<PontoRecord[]>(() => loadPontoRecords());
  const [pontoClosings, setPontoClosings] = useState<PontoMonthClosing[]>(() => loadPontoClosings());
  const [semanarioPlans, setSemanarioPlans] = useState<SemanarioPlan[]>(() => {
    const base = loadSemanarioPlans();
    const outbox = getSemanarioOutbox();
    if (!outbox || outbox.length === 0) return base;
    const deletedIds = new Set(outbox.filter((o) => o.type === 'DELETE').map((o) => o.planId));
    const pendingSets = outbox.filter((o) => o.type === 'SET' && o.plan).map((o) => o.plan!);
    const filtered = base.filter((p) => !deletedIds.has(p.id));
    return pendingSets.length > 0 ? upsertSemanarioPlans(filtered, pendingSets) : filtered;
  });
  const semanarioPlansRef = useRef<SemanarioPlan[]>(semanarioPlans);
  useEffect(() => {
    semanarioPlansRef.current = semanarioPlans;
  }, [semanarioPlans]);
  const [quadroAtribuicoes, setQuadroAtribuicoes] = useState<TurmaAtribuicao[]>(() => loadLocalQuadroAtribuicoes());
  const [activeTab, setActiveTab] = useState<TabType>('momento');
  const [selectedAcademicYear, setSelectedAcademicYear] = useState<number>(2026);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean>(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>({
    status: 'synced',
    isOnline: true,
    lastSyncTime: Date.now(),
    pendingOutboxCount: 0,
  });

  // Modal de Perfil e Orientações da Colaboradora (Meus Feedbacks e Orientações)
  const [showUserProfileModal, setShowUserProfileModal] = useState<boolean>(false);
  const [pendingFeedbacksCount, setPendingFeedbacksCount] = useState<number>(0);

  // Alerta administrativo exclusivo para coordenação/admin sobre status/créditos da IA Sofia
  const [sofiaAdminAlert, setSofiaAdminAlert] = useState<SofiaAdminAiAlert | null>(() =>
    currentUser && isAdmin(currentUser) ? getStoredSofiaAdminAlert() : null
  );

  useEffect(() => {
    if (!currentUser || !isAdmin(currentUser)) {
      clearSofiaClientMemoryAndStorage();
      setSofiaAdminAlert(null);
      return;
    }

    let cancelled = false;
    const syncAlertFromServer = async () => {
      try {
        if (!getServerSessionToken() && currentUser.email && currentUser.pin) {
          await establishServerSession(currentUser.email, currentUser.pin);
        }
        const res = await fetch('/api/sofia/admin-status', {
          credentials: 'include',
          headers: getSofiaAuthHeaders(),
        });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        if (data?.alert?.active) {
          setSofiaAdminAlert(data.alert);
        } else {
          const localAlert = getStoredSofiaAdminAlert();
          setSofiaAdminAlert(localAlert?.active ? localAlert : null);
        }
      } catch {
        // Silencioso para não poluir UI; fallback no storage local
        if (!cancelled) {
          const localAlert = getStoredSofiaAdminAlert();
          setSofiaAdminAlert(localAlert?.active ? localAlert : null);
        }
      }
    };

    syncAlertFromServer();

    const unsubFirestoreAlert = subscribeSofiaPersistentAdminAlert((remoteAlert) => {
      if (cancelled) return;
      if (remoteAlert?.active) {
        setSofiaAdminAlert(remoteAlert);
      } else {
        setSofiaAdminAlert(null);
      }
    });

    const handleSofiaAlertEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<SofiaAdminAiAlert | null>).detail;
      setSofiaAdminAlert(detail && detail.active ? detail : null);
    };

    window.addEventListener(SOFIA_ADMIN_ALERT_EVENT, handleSofiaAlertEvent);
    return () => {
      cancelled = true;
      unsubFirestoreAlert();
      window.removeEventListener(SOFIA_ADMIN_ALERT_EVENT, handleSofiaAlertEvent);
    };
  }, [currentUser]);

  // Escuta contagem de feedbacks pendentes da colaboradora em tempo real
  useEffect(() => {
    if (!currentUser) {
      setPendingFeedbacksCount(0);
      return;
    }
    const unsub = subscribePendingFeedbacksForUser(
      currentUser.id || currentUser.uid || '',
      currentUser.email,
      (list) => {
        setPendingFeedbacksCount(list.length);
      }
    );
    return () => unsub();
  }, [currentUser]);

  // Keep a stable ref of currentUser for real-time listener updates
  const currentUserRef = useRef<UserProfile | null>(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Rastreamento para disparo de som em tempo real apenas quando registros recebidos forem novidade
  const isInitialRecordsSnapshotRef = useRef(true);
  const previousRecordsStatusMapRef = useRef<Map<string, string>>(new Map());

  // Silent Auto-Unlock do AudioContext no primeiro toque/clique em qualquer lugar da tela
  const [audioUnlockedToast, setAudioUnlockedToast] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isAudioContextReady()) return;

    const handleFirstInteraction = async () => {
      const success = await silentUnlockAudioContext();
      if (success) {
        setAudioUnlockedToast(true);
        setTimeout(() => setAudioUnlockedToast(false), 4500);
      }
      removeListeners();
    };

    const removeListeners = () => {
      window.removeEventListener('click', handleFirstInteraction, true);
      window.removeEventListener('touchstart', handleFirstInteraction, true);
      window.removeEventListener('keydown', handleFirstInteraction, true);
    };

    window.addEventListener('click', handleFirstInteraction, { capture: true, passive: true });
    window.addEventListener('touchstart', handleFirstInteraction, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstInteraction, { capture: true, passive: true });

    return () => {
      removeListeners();
    };
  }, []);

  const handleLogin = (user: UserProfile) => {
    const isMasterAdmin =
      (user.email || '').trim().toLowerCase() === 'jfernandoveiga1967@gmail.com' ||
      user.id === 'usr_coord_1';
    const finalUser = isMasterAdmin
      ? {
          ...user,
          name: 'Fernando Veiga',
          email: 'jfernandoveiga1967@gmail.com',
          role: 'coordenador' as UserRole,
          cargoLabel: 'Coordenador (Administrador)',
          avatarColor: 'bg-amber-500',
          canManageStudents: true,
          canMarkAttendance: true,
        }
      : user;
    setCurrentUser(finalUser);
    saveStoredUser(finalUser);

    if (!isTabAllowed(activeTab, finalUser)) {
      const allowed = getUserAllowedTabs(finalUser);
      if (allowed.length > 0) {
        setActiveTab(allowed[0]);
      }
    }

    // Verificação local de expiração de contratos avulsos ao realizar login (sem sobrescrever o Firestore a partir de cache local obsoleto; o snapshot oficial em subscribeStudents cuida da persistência autoritativa)
    const currentStudents = loadStudents();
    const { updatedStudents: postLoginStudents, inactivatedStudents: loginInactivated } =
      checkAndInactivateExpiredTemporaryStudents(currentStudents);
    if (loginInactivated.length > 0) {
      setStudents(postLoginStudents);
      saveStudents(postLoginStudents);
    }

    // Redirect user to appropriate initial tab:
    // If current tab is not in allowed tabs, direct to the first allowed tab
    if (finalUser.role !== 'coordenador') {
      const allowed = getUserAllowedTabs(finalUser);
      if (allowed.length > 0 && !allowed.includes(activeTab)) {
        setActiveTab(allowed[0]);
      }
    }
  };

  const handleLogout = () => {
    void clearServerSession();
    setCurrentUser(null);
    saveStoredUser(null);
    setActiveTab('momento');
  };

  // Route protection: ensure non-coordenador cannot stay on restricted tabs
  useEffect(() => {
    if (currentUser && !isCoordenador(currentUser)) {
      if (!isTabAllowed(activeTab, currentUser)) {
        const allowed = getUserAllowedTabs(currentUser);
        if (allowed.length > 0) {
          setActiveTab(allowed[0]);
        }
      }
    }
  }, [currentUser, activeTab]);

  // Initial week and date setup
  const initialDateObj = new Date();
  const { year: initialYear, weekNumber: initialWeekNo } = getISOWeekNumber(initialDateObj);
  
  const [currentWeek, setCurrentWeek] = useState<WeekInfo>(() =>
    getWeekInfo(initialYear, initialWeekNo)
  );
  
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    toISODateString(initialDateObj)
  );
  const todayStr = useMemo(() => toISODateString(new Date()), []);

  // Load initial local data & sync with Firebase Firestore real-time listeners
  useEffect(() => {
    const rawLoadedStudents = loadStudents();
    const { updatedStudents: loadedStudents, inactivatedStudents: initInactivated } =
      checkAndInactivateExpiredTemporaryStudents(rawLoadedStudents);
    const loadedRecords = loadAttendanceRecords();
    const loadedTurmas = sortTurmasPedagogical(loadTurmas());
    setStudents(loadedStudents);
    if (initInactivated.length > 0) {
      saveStudents(loadedStudents);
    }
    setRecords(loadedRecords);
    setTurmas(loadedTurmas);

    // Test Firestore connectivity, flush outbox & ensure Mini Maternal 2026 non-destructively after checking Firestore
    testFirestoreConnection().then(async (connected) => {
      setFirebaseConnected(connected);
      if (connected) {
        processAttendanceOutbox().catch(() => {});
        processSemanarioOutbox().catch(() => {});
      }
      try {
        await restoreMiniMaternal2026();
        setTurmas(sortTurmasPedagogical(loadTurmas()));
        const restoredList = loadStudents().filter((s) => !isMockStudent(s));
        setStudents((prev) => {
          if (!prev || prev.length === 0) return deduplicateStudentsList(restoredList);
          return protectStudentsAgainstStaleIncoming(prev, restoredList);
        });
      } catch {}
    });

    // Initialize cross-tab sync & background connectivity engine
    const cleanupConnectivity = initConnectivityMonitor();
    const unsubStatus = subscribeConnectionStatus((statusState) => {
      setConnectionState(statusState);
      setFirebaseConnected(statusState.isOnline && statusState.status !== 'offline');
    });

    const unsubCrossTabSync = subscribeToSyncEvents((message) => {
      switch (message.type) {
        case 'SYNC_ATTENDANCE_RECORDS': {
          const payloadRecords = message.payload as AttendanceRecord[];
          if (Array.isArray(payloadRecords)) {
            setRecords(payloadRecords);
            saveAttendanceRecords(payloadRecords);
          }
          break;
        }
        case 'SYNC_ATTENDANCE_RECORD_UPSERT': {
          const rec = message.payload as AttendanceRecord;
          if (rec && rec.id) {
            setRecords((prev) => {
              const filtered = prev.filter((r) => r.id !== rec.id);
              const updated = [rec, ...filtered];
              saveAttendanceRecords(updated);
              return updated;
            });
          }
          break;
        }
        case 'SYNC_ATTENDANCE_RECORDS_DELETE': {
          const deletedIds = new Set(message.payload as string[]);
          setRecords((prev) => {
            const updated = prev.filter((r) => !deletedIds.has(r.id));
            saveAttendanceRecords(updated);
            return updated;
          });
          break;
        }
        case 'SYNC_STUDENTS': {
          const updatedStudents = message.payload as Student[];
          if (Array.isArray(updatedStudents)) {
            setStudents((prev) => {
              const protectedList = protectStudentsAgainstStaleIncoming(prev, updatedStudents);
              saveStudents(protectedList);
              return protectedList;
            });
          }
          break;
        }
        case 'SYNC_SCHEDULES': {
          const updatedSchedules = message.payload as ScheduleBlock[];
          if (Array.isArray(updatedSchedules)) {
            const clean = deduplicateScheduleBlocks(updatedSchedules);
            setSchedules(clean);
            saveSchedules(clean);
          }
          break;
        }
        case 'SYNC_ACTIVITIES': {
          const updatedActivities = message.payload as ActivityItem[];
          if (Array.isArray(updatedActivities)) {
            setActivitiesList(updatedActivities);
            saveActivities(updatedActivities);
          }
          break;
        }
        case 'SYNC_TURMAS': {
          const updatedTurmas = message.payload as string[];
          if (Array.isArray(updatedTurmas)) {
            const sorted = sortTurmasPedagogical(updatedTurmas);
            setTurmas(sorted);
            saveTurmas(sorted);
          }
          break;
        }
        case 'SYNC_PONTO_RECORDS': {
          const updatedPonto = message.payload as PontoRecord[];
          if (Array.isArray(updatedPonto)) {
            setPontoRecords(updatedPonto);
            savePontoRecords(updatedPonto);
          }
          break;
        }
        case 'SYNC_PONTO_CLOSINGS': {
          const updatedClosings = message.payload as PontoMonthClosing[];
          if (Array.isArray(updatedClosings)) {
            setPontoClosings(updatedClosings);
            savePontoClosings(updatedClosings);
          }
          break;
        }
        case 'SYNC_SEMANARIO': {
          const updatedPlans = message.payload as SemanarioPlan[];
          if (Array.isArray(updatedPlans)) {
            const clean = deduplicateSemanarioPlans(updatedPlans);
            setSemanarioPlans(clean);
            saveSemanarioPlans(clean);
          }
          break;
        }
        case 'SYNC_USERS': {
          const updatedUsers = message.payload as UserProfile[];
          if (Array.isArray(updatedUsers)) {
            setUsers(updatedUsers);
            saveLocalUsersList(updatedUsers);
          }
          break;
        }
        case 'SYNC_QUADRO_ATRIBUICOES': {
          const updatedAtribuicoes = message.payload as TurmaAtribuicao[];
          if (Array.isArray(updatedAtribuicoes)) {
            setQuadroAtribuicoes(updatedAtribuicoes);
            saveLocalQuadroAtribuicoes(updatedAtribuicoes);
          }
          break;
        }
        case 'FORCE_RESYNC': {
          const freshRecords = loadAttendanceRecords();
          if (freshRecords && freshRecords.length > 0) {
            setRecords(freshRecords);
          }
          const freshStudents = deduplicateStudentsList(loadStudents().filter((s) => !isMockStudent(s)));
          if (freshStudents.length > 0) {
            setStudents((prev) => protectStudentsAgainstStaleIncoming(prev, freshStudents));
          }
          break;
        }
      }
    });

    return () => {
      cleanupConnectivity();
      unsubStatus();
      unsubCrossTabSync();
    };
  }, []);

  const isCoord = isCoordenador(currentUser);
  const isLogged = !!currentUser;

  // Sincronização sob demanda (Zero Overhead para dispositivos móveis com conexão restrita)
  // Regra: se a aba correspondente não estiver liberada para o usuário, o listener correspondente NÃO é inicializado.
  // O coordenador possui sempre acesso irrestrito total.
  const shouldSyncStudents = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('alunos', currentUser) || isTabAllowed('relatorio', currentUser) || isTabAllowed('biblioteca', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncTurmas = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('alunos', currentUser) || isTabAllowed('semanario', currentUser) || isTabAllowed('relatorio', currentUser) || isTabAllowed('biblioteca', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncUsers = isLogged; // Otimização ativa: a lista de 24 usuários só é sincronizada após o login; antes do login, a autenticação faz busca pontual por e-mail no Firestore
  const shouldSyncActivities = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('semanario', currentUser) || isTabAllowed('alunos', currentUser) || isTabAllowed('relatorio', currentUser) || isTabAllowed('usuarios', currentUser));
  const shouldSyncSchedules = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('semanario', currentUser) || isTabAllowed('biblioteca', currentUser) || isTabAllowed('usuarios', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncHolidays = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('ponto', currentUser) || isTabAllowed('semanario', currentUser) || isTabAllowed('relatorio', currentUser) || isTabAllowed('usuarios', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncPonto = isLogged && (isCoord || isTabAllowed('ponto', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncSemanario = isLogged && (isCoord || isTabAllowed('semanario', currentUser) || isTabAllowed('biblioteca', currentUser) || isTabAllowed('financeiro', currentUser));
  const shouldSyncQuadro = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('alunos', currentUser) || isTabAllowed('usuarios', currentUser));
  const shouldSyncRecords = isLogged && (isCoord || isTabAllowed('momento', currentUser) || isTabAllowed('frequencia', currentUser) || isTabAllowed('relatorio', currentUser) || isTabAllowed('biblioteca', currentUser) || isTabAllowed('financeiro', currentUser));

  const hasHealedActivitiesRef = useRef(false);

  // 1. Alunos em Tempo Real
  useEffect(() => {
    if (!shouldSyncStudents) return;

    const unsubStudents = subscribeStudents((fsStudents) => {
      setIsInitialStudentsLoaded(true);
      const realStudents = fsStudents.filter((s) => !isMockStudent(s));
      let effectiveList: Student[];
      if (realStudents.length > 0) {
        effectiveList = realStudents;
      } else {
        const currentLocal = loadStudents().filter((s) => !isMockStudent(s));
        effectiveList = currentLocal.length > 0 ? currentLocal : INITIAL_STUDENTS.map((s) => normalizeStudent(s));
      }

      const { updatedStudents: verifiedStudents, inactivatedStudents: syncInactivated } =
        checkAndInactivateExpiredTemporaryStudents(effectiveList);

      setStudents((prev) => {
        const protectedList = protectStudentsAgainstStaleIncoming(prev, verifiedStudents);
        saveStudents(protectedList);
        return protectedList;
      });

      if (realStudents.length > 0 && syncInactivated.length > 0) {
        syncInactivated.forEach((st) => {
          saveStudentToFirestore(st).catch(() => {});
        });
      }
    });

    return () => {
      unsubStudents();
    };
  }, [shouldSyncStudents]);

  // 2. Turmas em Tempo Real
  useEffect(() => {
    if (!shouldSyncTurmas) return;

    const unsubTurmas = subscribeTurmas((fsTurmas) => {
      if (fsTurmas.length > 0) {
        const sortedTurmas = sortTurmasPedagogical(fsTurmas);
        setTurmas(sortedTurmas);
        saveTurmas(sortedTurmas);
      }
    });

    return () => {
      unsubTurmas();
    };
  }, [shouldSyncTurmas]);

  // 3. Usuários / Colaboradores em Tempo Real & Sincronização Dinâmica de Permissões
  useEffect(() => {
    if (!shouldSyncUsers) return;

    const unsubUsers = subscribeUsers((fsUsers) => {
      let effectiveUsers: UserProfile[];
      if (fsUsers && fsUsers.length > 0) {
        effectiveUsers = normalizeAndDeduplicateUsers(fsUsers);
        setUsers(effectiveUsers);
        saveLocalUsersList(effectiveUsers);
      } else {
        const localList = getLocalUsersList();
        if (localList && localList.length > 1) {
          effectiveUsers = localList;
          setUsers(effectiveUsers);
        } else {
          effectiveUsers = normalizeAndDeduplicateUsers(fsUsers || []);
          setUsers(effectiveUsers);
        }
      }

      // Sincronização dinâmica de permissões da sessão ativa em tempo real
      const activeSelf = currentUserRef.current;
      if (activeSelf) {
        const updatedSelf = effectiveUsers.find(
          (u) => u.id === activeSelf.id || (u.email && activeSelf.email && u.email.toLowerCase() === activeSelf.email.toLowerCase())
        );
        if (updatedSelf) {
          const isMasterAdmin =
            (updatedSelf.email && updatedSelf.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) ||
            updatedSelf.id === 'usr_coord_1';
          const enforcedSelf: UserProfile = isMasterAdmin
            ? {
                ...updatedSelf,
                name: 'Fernando Veiga',
                email: ADMIN_EMAIL,
                role: 'coordenador' as UserRole,
                cargoLabel: 'Coordenador (Administrador)',
                avatarColor: 'bg-amber-500',
                canManageStudents: true,
                canMarkAttendance: true,
              }
            : updatedSelf;

          const isDifferent =
            JSON.stringify(enforcedSelf.allowedClassIds) !== JSON.stringify(activeSelf.allowedClassIds) ||
            JSON.stringify(enforcedSelf.assignedTurmas) !== JSON.stringify(activeSelf.assignedTurmas) ||
            JSON.stringify(enforcedSelf.assignedActivities) !== JSON.stringify(activeSelf.assignedActivities) ||
            JSON.stringify(enforcedSelf.allowedTabs) !== JSON.stringify(activeSelf.allowedTabs) ||
            enforcedSelf.role !== activeSelf.role ||
            enforcedSelf.name !== activeSelf.name ||
            enforcedSelf.phone !== activeSelf.phone ||
            enforcedSelf.pixKey !== activeSelf.pixKey ||
            enforcedSelf.contractSchedule !== activeSelf.contractSchedule ||
            enforcedSelf.contractDailyHours !== activeSelf.contractDailyHours ||
            enforcedSelf.baseSalary !== activeSelf.baseSalary ||
            enforcedSelf.company !== activeSelf.company ||
            enforcedSelf.canManageStudents !== activeSelf.canManageStudents ||
            enforcedSelf.canMarkAttendance !== activeSelf.canMarkAttendance;

          if (isDifferent) {
            setCurrentUser(enforcedSelf);
            saveStoredUser(enforcedSelf);
          }
        }
      }
    });

    return () => {
      unsubUsers();
    };
  }, [shouldSyncUsers]);

  // 4. Atividades em Tempo Real
  useEffect(() => {
    if (!shouldSyncActivities) return;

    const unsubActivities = subscribeActivities((fsActivities) => {
      if (fsActivities.length > 0) {
        const officialMap = new Map<string, ActivityItem>();
        ACTIVITIES_LIST.forEach((initAct) => {
          officialMap.set(initAct.id, initAct);
          officialMap.set(initAct.name, initAct);
        });

        const healedActivities = fsActivities.map((act) => {
          const isOfficial = officialMap.has(act.id) || officialMap.has(act.name);
          if (isOfficial) {
            const officialTemplate = officialMap.get(act.id) || officialMap.get(act.name)!;
            const expectedRollCall = officialTemplate.requiresRollCall !== undefined ? officialTemplate.requiresRollCall : false;
            if (!hasHealedActivitiesRef.current && act.requiresRollCall !== expectedRollCall) {
              saveActivityToFirestore({
                ...officialTemplate,
                ...act,
                requiresRollCall: expectedRollCall,
              }).catch((err) => console.warn('Falha na gravação remota:', err));
            }
            return {
              ...officialTemplate,
              ...act,
              requiresRollCall: expectedRollCall,
            };
          }
          return act;
        });

        if (!hasHealedActivitiesRef.current) {
          hasHealedActivitiesRef.current = true;
          ACTIVITIES_LIST.forEach((officialAct) => {
            if (!healedActivities.some((a) => a.id === officialAct.id || a.name === officialAct.name)) {
              saveActivityToFirestore(officialAct).catch((err) => console.warn('Falha na gravação remota:', err));
              healedActivities.push(officialAct);
            }
          });
        }

        setActivitiesList(healedActivities);
        saveActivities(healedActivities);
      } else {
        const defaultActs = loadActivities();
        setActivitiesList(defaultActs);
      }
    });

    return () => {
      unsubActivities();
    };
  }, [shouldSyncActivities]);

  // 5. Horários de Atividades em Tempo Real
  useEffect(() => {
    if (!shouldSyncSchedules) return;

    const unsubSchedules = subscribeToSchedules((fsSchedules) => {
      if (fsSchedules && fsSchedules.length > 0) {
        const cleanSchedules = deduplicateScheduleBlocks(fsSchedules);
        setSchedules(cleanSchedules);
        saveSchedules(cleanSchedules);
      } else {
        const fallback = loadSchedules();
        if (fallback.length > 0) {
          setSchedules(fallback);
        }
      }
    });

    return () => {
      unsubSchedules();
    };
  }, [shouldSyncSchedules]);

  // 6. Feriados e Recessos em Tempo Real
  useEffect(() => {
    if (!shouldSyncHolidays) return;

    const unsubHolidays = subscribeHolidays((fsHolidays) => {
      if (fsHolidays.length > 0) {
        const initialMap = new Map<string, HolidayItem>();
        INITIAL_HOLIDAYS.forEach((initH) => {
          initialMap.set(initH.id, initH);
          const initYear = (initH.date || '').slice(0, 4);
          if (initYear) {
            initialMap.set(`${initYear}|${initH.name.toLowerCase().trim()}`, initH);
          }
        });

        const normalized = fsHolidays.map((h) => {
          let updated = { ...h };
          if ((updated.type as string) === 'ferias' || (updated.type as string) === 'ponto_facultativo') {
            updated.type = 'recesso';
          }
          const hYear = (updated.date || '').slice(0, 4);
          if (typeof updated.ano !== 'number' && /^\d{4}$/.test(hYear)) {
            updated.ano = Number(hYear);
          }
          if (!updated.endDate || updated.endDate === updated.date) {
            const hName = (updated.name || '').toLowerCase().trim();
            const match =
              initialMap.get(updated.id) ||
              (hYear && hName ? initialMap.get(`${hYear}|${hName}`) : undefined);
            if (match && match.endDate && match.endDate !== updated.endDate) {
              updated.endDate = match.endDate;
            }
          }
          return updated;
        });

        const { cleaned, removedIds } = sanitizeMisplacedAndDuplicate2026Holidays(normalized);
        const cleanHolidays = deduplicateHolidaysList(cleaned);
        holidaysRef.current = cleanHolidays;
        setHolidays(cleanHolidays);
        saveHolidays(cleanHolidays);

        const pendingRemoteDeletes = removedIds.filter(
          (id) => !sanitizedDeletedHolidayIdsRef.current.has(id)
        );
        if (pendingRemoteDeletes.length > 0) {
          pendingRemoteDeletes.forEach((id) => sanitizedDeletedHolidayIdsRef.current.add(id));
          batchDeleteHolidaysFromFirestore(pendingRemoteDeletes).catch((err) =>
            console.warn('Falha ao limpar feriados duplicados no Firestore:', err)
          );
        }
      } else {
        const defaultHols = loadHolidays();
        holidaysRef.current = defaultHols;
        setHolidays(defaultHols);
      }
    });

    return () => {
      unsubHolidays();
    };
  }, [shouldSyncHolidays]);

  // 7 & 8. Livro Ponto: Registros e Fechamentos Mensais em Tempo Real
  useEffect(() => {
    if (!shouldSyncPonto) return;

    const unsubPontoRecords = subscribePontoRecords((fsPontoRecords) => {
      if (fsPontoRecords && fsPontoRecords.length > 0) {
        setPontoRecords(fsPontoRecords);
        savePontoRecords(fsPontoRecords);
      } else {
        const localRecs = loadPontoRecords();
        if (localRecs.length > 0) {
          setPontoRecords(localRecs);
        }
      }
    });

    const unsubPontoClosings = subscribePontoClosings((fsPontoClosings) => {
      if (fsPontoClosings && fsPontoClosings.length > 0) {
        setPontoClosings(fsPontoClosings);
        savePontoClosings(fsPontoClosings);
      } else {
        const localClosings = loadPontoClosings();
        if (localClosings.length > 0) {
          setPontoClosings(localClosings);
        }
      }
    });

    return () => {
      unsubPontoRecords();
      unsubPontoClosings();
    };
  }, [shouldSyncPonto]);

  const pendingSemanarioWritesRef = useRef<Map<string, SemanarioPlan>>(new Map());
  const pendingSemanarioDeletesRef = useRef<Set<string>>(new Set());

  // 9. Semanário Pedagógico em Tempo Real
  useEffect(() => {
    if (!shouldSyncSemanario) return;

    const unsubSemanario = subscribeSemanarioPlans((fsPlans) => {
      const outbox = getSemanarioOutbox();
      const outboxDeletedIds = new Set(
        outbox.filter((o) => o.type === 'DELETE').map((o) => o.planId)
      );
      const outboxPendingSets = outbox
        .filter((o) => o.type === 'SET' && o.plan)
        .map((o) => o.plan!);

      const fsFiltered = (fsPlans || []).filter(
        (p) =>
          p &&
          !pendingSemanarioDeletesRef.current.has(p.id) &&
          !outboxDeletedIds.has(p.id)
      );

      // Limpa da lista de exclusões pendentes os IDs que já sumiram do Firestore
      const fsIdMap = new Map(fsFiltered.map((p) => [p.id, p]));
      pendingSemanarioDeletesRef.current.forEach((delId) => {
        if (!fsPlans?.some((p) => p.id === delId)) {
          pendingSemanarioDeletesRef.current.delete(delId);
        }
      });

      // Preserva gravações locais recentes ainda em sincronização para evitar sumiço entre snapshots
      const stillPendingWrites: SemanarioPlan[] = [];
      pendingSemanarioWritesRef.current.forEach((pendingPlan, id) => {
        const remote = fsIdMap.get(id);
        const pendingTime = pendingPlan.updatedAt ? new Date(pendingPlan.updatedAt).getTime() : 0;
        const remoteTime = remote?.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
        if (remote && remoteTime >= pendingTime) {
          pendingSemanarioWritesRef.current.delete(id);
        } else {
          stillPendingWrites.push(pendingPlan);
        }
      });

      const combinedPending = [...stillPendingWrites, ...outboxPendingSets];

      if (fsFiltered.length > 0 || combinedPending.length > 0) {
        const merged =
          combinedPending.length > 0
            ? upsertSemanarioPlans(fsFiltered, combinedPending)
            : deduplicateSemanarioPlans(fsFiltered);
        setSemanarioPlans(merged);
        saveSemanarioPlans(merged);
      } else {
        const localPlans = loadSemanarioPlans();
        if (localPlans.length > 0) {
          const cleanLocal = deduplicateSemanarioPlans(localPlans);
          setSemanarioPlans(cleanLocal);
        }
      }
    });

    return () => {
      unsubSemanario();
    };
  }, [shouldSyncSemanario]);

  // 9b. Semanário Pedagógico de HOJE (Leitura Restrita para aba Atividades do Momento sem acesso à aba Semanário completa)
  const shouldSyncTodaySemanario =
    isLogged && !shouldSyncSemanario && isTabAllowed('momento', currentUser);

  const [todaySemanarioPlans, setTodaySemanarioPlans] = useState<SemanarioPlan[]>([]);

  useEffect(() => {
    if (!shouldSyncTodaySemanario) return;

    const targetDate = selectedDate || todayStr;
    const unsubToday = subscribeTodaySemanarioPlans(
      targetDate,
      (fsTodayPlans) => {
        if (fsTodayPlans && fsTodayPlans.length > 0) {
          const cleanToday = deduplicateSemanarioPlans(fsTodayPlans);
          setTodaySemanarioPlans(cleanToday);
        } else {
          const localPlans = loadSemanarioPlans();
          const filtered = localPlans.filter((p) => p.date === targetDate);
          setTodaySemanarioPlans(deduplicateSemanarioPlans(filtered));
        }
      },
      (err) => {
        console.warn('Erro ao escutar planos do dia do Semanário para aba Momento:', err);
        const localPlans = loadSemanarioPlans();
        const filtered = localPlans.filter((p) => p.date === targetDate);
        setTodaySemanarioPlans(deduplicateSemanarioPlans(filtered));
      }
    );

    return () => {
      unsubToday();
    };
  }, [shouldSyncTodaySemanario, selectedDate, todayStr]);

  const effectiveTodaySemanarioPlans = useMemo(() => {
    const targetDate = selectedDate || todayStr;
    if (shouldSyncSemanario) {
      return deduplicateSemanarioPlans((semanarioPlans || []).filter((p) => p.date === targetDate));
    }
    return deduplicateSemanarioPlans(todaySemanarioPlans);
  }, [shouldSyncSemanario, semanarioPlans, todaySemanarioPlans, selectedDate, todayStr]);

  // 10. Quadro de Atribuições em Tempo Real
  useEffect(() => {
    if (!shouldSyncQuadro) return;

    const unsubQuadro = subscribeQuadroAtribuicoes((fsAtribuicoes) => {
      if (fsAtribuicoes && fsAtribuicoes.length > 0) {
        setQuadroAtribuicoes(fsAtribuicoes);
        saveLocalQuadroAtribuicoes(fsAtribuicoes);
      } else {
        const local = loadLocalQuadroAtribuicoes();
        if (local && local.length > 0) {
          setQuadroAtribuicoes(local);
        }
      }
    });

    return () => {
      unsubQuadro();
    };
  }, [shouldSyncQuadro]);

  // 11. Registros de Frequência / Presença em Tempo Real (Dashboard e Chamada)
  useEffect(() => {
    if (!shouldSyncRecords) return;

    const targetDate = selectedDate || todayStr;
    const unsubRecords = subscribeRecords(
      (fsRecords) => {
        const realRecords = fsRecords.filter(
          (r) => !isMockStudent({ id: r.studentId }) && !r.id.startsWith('st-1_') && !r.id.startsWith('st-2_') && !r.id.startsWith('st-3_') && r.date !== '2026-09-15'
        );

        // Detectar novas saídas antecipadas vindas da nuvem (outros aparelhos)
        if (!isInitialRecordsSnapshotRef.current) {
          let hasNewSaidaAntecipada = false;
          realRecords.forEach((r) => {
            if (r.status === 'saida_antecipada') {
              const previousStatus = previousRecordsStatusMapRef.current.get(r.id);
              if (previousStatus !== 'saida_antecipada') {
                hasNewSaidaAntecipada = true;
              }
            }
          });

          if (hasNewSaidaAntecipada) {
            playDepartureAlertSound();
          }
        } else {
          isInitialRecordsSnapshotRef.current = false;
        }

        realRecords.forEach((r) => {
          previousRecordsStatusMapRef.current.set(r.id, r.status);
        });

        setRecords((prev) => {
          const map = new Map(prev.filter((r) => r.date !== '2026-09-15').map((r) => [r.id, r]));
          realRecords.forEach((r) => map.set(r.id, r));
          const merged = Array.from(map.values());
          saveAttendanceRecords(merged);
          return merged;
        });
      },
      (err) => {
        console.warn('Erro ao escutar attendanceRecords do dashboard:', err);
      },
      targetDate
    );

    return () => {
      unsubRecords();
    };
  }, [shouldSyncRecords, selectedDate, todayStr]);

  // 12. Listener Global de Notificações em Tempo Real (onSnapshot no Firestore)
  // na coleção 'user_notifications' filtrada por userId == currentUser.uid AND status == 'UNREAD'
  const [userNotifications, setUserNotifications] = useState<UserNotification[]>(() => {
    if (!currentUser) return [];
    try {
      const uid = currentUser.uid || currentUser.id;
      const cached = localStorage.getItem(`crescer_notifs_${uid}`);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });

  useEffect(() => {
    const userUid = currentUser?.uid || currentUser?.id;
    if (!userUid) {
      setUserNotifications([]);
      return;
    }

    const unsubNotifications = subscribeUserNotifications(
      userUid,
      (list) => {
        try {
          const cachedRaw = localStorage.getItem(`crescer_notifs_${userUid}`);
          const cachedList: UserNotification[] = cachedRaw ? JSON.parse(cachedRaw) : [];
          const mergedById = new Map<string, UserNotification>();
          [...list, ...cachedList].forEach((n) => {
            if (!n || !n.id) return;
            const isUnread = n.status === 'UNREAD' || (!n.read && n.status !== 'READ');
            if (isUnread && !mergedById.has(n.id)) {
              mergedById.set(n.id, n);
            }
          });
          setUserNotifications(
            Array.from(mergedById.values()).sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            )
          );
        } catch {
          setUserNotifications(list);
        }
      },
      (err) => {
        console.warn('Erro ao escutar notificações em tempo real no App.tsx:', err);
      }
    );

    const handleLocalNotifsUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{ userId?: string; notification?: UserNotification }>).detail;
      if (detail?.userId && detail.userId !== userUid && detail.userId !== currentUser?.id && detail.userId !== currentUser?.uid) {
        return;
      }
      if (detail?.notification) {
        setUserNotifications((prev) => {
          const exists = prev.some((n) => n.id === detail.notification!.id);
          return exists ? prev : [detail.notification!, ...prev];
        });
      }
    };

    window.addEventListener(USER_NOTIFICATIONS_UPDATED_EVENT, handleLocalNotifsUpdated);

    return () => {
      unsubNotifications();
      window.removeEventListener(USER_NOTIFICATIONS_UPDATED_EVENT, handleLocalNotifsUpdated);
    };
  }, [currentUser?.uid, currentUser?.id]);

  // Diagnóstico em console do total de ouvintes ativos em tempo real
  useEffect(() => {
    if (!isLogged) return;
    const activeListeners = [
      shouldSyncStudents && 'Alunos (subscribeStudents)',
      shouldSyncTurmas && 'Turmas (subscribeTurmas)',
      shouldSyncUsers && 'Usuários (subscribeUsers)',
      shouldSyncActivities && 'Atividades (subscribeActivities)',
      shouldSyncSchedules && 'Horários (subscribeToSchedules)',
      shouldSyncHolidays && 'Feriados/Recessos (subscribeHolidays)',
      shouldSyncPonto && 'Ponto - Registros (subscribePontoRecords)',
      shouldSyncPonto && 'Ponto - Fechamentos (subscribePontoClosings)',
      shouldSyncSemanario && 'Semanário (subscribeSemanarioPlans)',
      shouldSyncQuadro && 'Quadro de Atribuições (subscribeQuadroAtribuicoes)',
      shouldSyncRecords && 'Registros de Frequência (subscribeRecords)',
    ].filter(Boolean) as string[];

    console.info(
      `[Sincronização Sob Demanda] Usuário: ${currentUser?.name} (${currentUser?.role}). ` +
      `Ouvintes ativos em tempo real: ${activeListeners.length}/11 [${activeListeners.join(', ')}]`
    );
  }, [
    isLogged,
    currentUser?.name,
    currentUser?.role,
    shouldSyncStudents,
    shouldSyncTurmas,
    shouldSyncUsers,
    shouldSyncActivities,
    shouldSyncSchedules,
    shouldSyncHolidays,
    shouldSyncPonto,
    shouldSyncSemanario,
    shouldSyncQuadro,
    shouldSyncRecords,
  ]);

  // Event listener and handler for date selection from day pills and date input
  const handleSelectDate = useCallback(
    (newDateStr: string) => {
      if (!newDateStr) return;
      setSelectedDate(newDateStr);
      try {
        const [y, m, d] = newDateStr.split('-').map(Number);
        if (y && m && d) {
          const dt = new Date(y, m - 1, d, 12, 0, 0);
          const { year, weekNumber } = getISOWeekNumber(dt);
          if (weekNumber !== currentWeek.weekNumber || year !== currentWeek.year) {
            setCurrentWeek(getWeekInfo(year, weekNumber));
          }
        }
      } catch (err) {
        console.warn('Erro ao sincronizar semana da data selecionada:', err);
      }
    },
    [currentWeek.weekNumber, currentWeek.year]
  );

  useEffect(() => {
    const onAppSelectDate = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      if (customEvent && customEvent.detail) {
        handleSelectDate(customEvent.detail);
      }
    };
    window.addEventListener('app_select_date', onAppSelectDate as EventListener);
    return () => {
      window.removeEventListener('app_select_date', onAppSelectDate as EventListener);
    };
  }, [handleSelectDate]);

  // 12. Autosincro e Encerramento Automático de Chamadas do Dia Anterior / Pendentes / Reabertas
  const hasAutoConsolidatedRef = useRef(false);

  // Arquitetura "Sacramentado ao Clicar": A chamada é persistida imediatamente a cada clique individual,
  // eliminando categoricamente rotinas background que convertiam pendências passadas em falta geral.

  // Save student modifications
  const handleAddStudent = async (newStudentData: Omit<Student, 'id'>) => {
    const nowIso = new Date().toISOString();
    const candidateKey = getStudentDeduplicationKey(newStudentData);
    const existingMatch = students.find((s) => getStudentDeduplicationKey(s) === candidateKey);

    const rawStudent: Student = {
      ...newStudentData,
      id: existingMatch?.id || `st-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      status: newStudentData.status || 'ativo',
      statusMatricula: newStudentData.statusMatricula || newStudentData.status || 'ativo',
      inactivationDate: (newStudentData.status || 'ativo') === 'ativo' ? '' : newStudentData.inactivationDate,
      inactivationReason: (newStudentData.status || 'ativo') === 'ativo' ? '' : newStudentData.inactivationReason,
      updatedAt: nowIso,
    };
    const newStudent = normalizeStudent(rawStudent);

    // Persiste primeiro no Firestore e propaga qualquer erro para a interface (evita perda silenciosa)
    try {
      await saveStudentToFirestore(newStudent);
      await syncSingleStudentFinancialProfile(newStudent, currentUser?.name || 'Cadastro do Aluno').catch((finErr) =>
        console.warn('Aviso ao sincronizar perfil financeiro após cadastro:', finErr)
      );
    } catch (err) {
      console.error('Error adding student to Firestore:', err);
      throw err;
    }

    let updatedList: Student[] = [];
    setStudents((prev) => {
      const filtered = prev.filter(
        (s) => s.id !== newStudent.id && getStudentDeduplicationKey(s) !== candidateKey
      );
      const updated = deduplicateStudentsList([newStudent, ...filtered]);
      updatedList = updated;
      saveStudents(updated);
      return updated;
    });
    if (updatedList.length === 0) {
      const filtered = students.filter(
        (s) => s.id !== newStudent.id && getStudentDeduplicationKey(s) !== candidateKey
      );
      updatedList = deduplicateStudentsList([newStudent, ...filtered]);
      saveStudents(updatedList);
    }
    broadcastSyncEvent('SYNC_STUDENTS', updatedList);
  };

  const handleBatchAddStudents = async (
    names: string[],
    turma: TurmaType,
    activities: ActivityType[],
    diasFrequencia?: DayOfWeek[]
  ) => {
    const nowIso = new Date().toISOString();
    const newStudentsList: Student[] = names.map((name, idx) =>
      normalizeStudent({
        id: `st-${Date.now()}-${idx}-${Math.random().toString(36).substr(2, 4)}`,
        name,
        turma,
        activities,
        diasFrequencia: diasFrequencia && diasFrequencia.length > 0 ? diasFrequencia : ['segunda', 'terca', 'quarta', 'quinta', 'sexta'],
        horariosSaida: {},
        status: 'ativo',
        updatedAt: nowIso,
      })
    );

    let updatedList: Student[] = [];
    setStudents((prev) => {
      const updated = deduplicateStudentsList([...newStudentsList, ...prev]);
      updatedList = updated;
      saveStudents(updated);
      return updated;
    });
    if (updatedList.length === 0) {
      updatedList = deduplicateStudentsList([...newStudentsList, ...students]);
      saveStudents(updatedList);
    }
    broadcastSyncEvent('SYNC_STUDENTS', updatedList);

    try {
      await Promise.allSettled(newStudentsList.map((s) => saveStudentToFirestore(s)));
      await Promise.allSettled(
        newStudentsList.map((s) =>
          syncSingleStudentFinancialProfile(s, currentUser?.name || 'Cadastro em Lote')
        )
      );
    } catch (err) {
      console.error('Error batch adding students to Firestore:', err);
    }
  };

  const handleUpdateStudent = async (updatedStudent: Student) => {
    const existingStudent = students.find((s) => s.id === updatedStudent.id);
    const nowIso = new Date().toISOString();
    const stampedIncoming: Student = {
      ...updatedStudent,
      updatedAt: nowIso,
    };
    const mergedStudent = mergeStudentData(existingStudent, stampedIncoming);
    const editGuardKey = getStudentDeduplicationKey(mergedStudent);
    const guardEntry = {
      student: mergedStudent,
      updatedAtMs: parseUpdatedAtMs(nowIso) || Date.now(),
      expiresAtMs: Date.now() + 20_000,
    };

    // Registra guarda imediata antes da escrita assíncrona para impedir que onSnapshot intermediário reverta o estado local
    recentStudentEditsRef.current.set(mergedStudent.id, guardEntry);
    if (editGuardKey) {
      recentStudentEditsRef.current.set(editGuardKey, guardEntry);
    }
    registerRecentLocalStudentEdit(mergedStudent);

    // Persiste primeiro no Firestore e propaga qualquer falha para a UI em vez de silenciar
    try {
      await saveStudentToFirestore(mergedStudent);
      await syncSingleStudentFinancialProfile(mergedStudent, currentUser?.name || 'Edição do Aluno').catch((finErr) =>
        console.warn('Aviso ao sincronizar perfil financeiro após edição:', finErr)
      );
    } catch (err) {
      recentStudentEditsRef.current.delete(mergedStudent.id);
      if (editGuardKey) recentStudentEditsRef.current.delete(editGuardKey);
      console.error('Error updating student in Firestore:', err);
      throw err;
    }

    const targetKey = getStudentDeduplicationKey(mergedStudent);
    let nextStudentsList: Student[] = [];
    setStudents((prev) => {
      const prevExisting = prev.find((s) => s.id === stampedIncoming.id);
      const prevMerged = mergeStudentData(prevExisting, stampedIncoming);
      const mapped = prev.some((s) => s.id === prevMerged.id)
        ? prev.map((s) => {
            if (s.id === prevMerged.id) return prevMerged;
            if (getStudentDeduplicationKey(s) === targetKey) {
              return { ...prevMerged, id: s.id };
            }
            return s;
          })
        : [prevMerged, ...prev];
      const updated = deduplicateStudentsList(mapped);
      nextStudentsList = updated;
      saveStudents(updated);
      return updated;
    });

    if (nextStudentsList.length === 0) {
      const rawNext = students.some((s) => s.id === mergedStudent.id)
        ? students.map((s) => (s.id === mergedStudent.id ? mergedStudent : s))
        : [mergedStudent, ...students];
      nextStudentsList = deduplicateStudentsList(rawNext);
      saveStudents(nextStudentsList);
    }
    broadcastSyncEvent('SYNC_STUDENTS', nextStudentsList);
  };

  const handleDeleteStudent = async (id: string, studentName?: string, studentTurma?: string): Promise<void> => {
    // 1. Identifica nome, turma e metadados contratuais caso não tenham sido passados
    const targetStudent = students.find((s) => s.id === id);
    const resolvedName = (studentName || targetStudent?.name || '').trim();
    const resolvedTurma = (studentTurma || targetStudent?.turma || '').trim();
    const targetDedupKey = targetStudent ? getStudentDeduplicationKey(targetStudent) : '';

    // 2. Exclusão obrigatória no Firestore (coleções 'alunos' e 'students')
    // Propaga qualquer erro de permissão, cota ou rede para impedir falsa exclusão na interface
    let deletedIds: string[] = [];
    try {
      const res = await deleteStudentFromFirestore(id, resolvedName, resolvedTurma, targetStudent ? {
        anoLetivo: targetStudent.anoLetivo,
        tipoContrato: targetStudent.tipoContrato,
        dataInicioContrato: targetStudent.dataInicioContrato,
        dataTerminoContrato: targetStudent.dataTerminoContrato,
      } : undefined);
      deletedIds = res.deletedIds || [];
    } catch (err) {
      console.error('Falha na exclusão remota no Firestore:', err);
      throw err;
    }

    // 3. Limpeza de Cache ao Deletar (somente após confirmação no Firestore):
    const allIdsToPurge = new Set<string>([id, ...deletedIds]);
    allIdsToPurge.forEach((sid) => {
      removeStudentFromLocalStorage(sid);
      markStudentAsDeleted(sid);
    });

    // 4. Atualiza estado da tela removendo pelo ID e apenas eventuais réplicas com a mesma chave contratual
    const shouldKeep = (s: Student) => {
      if (allIdsToPurge.has(s.id)) return false;
      if (targetDedupKey && getStudentDeduplicationKey(s) === targetDedupKey) {
        return false;
      }
      return true;
    };
    let nextList: Student[] = [];
    setStudents((prev) => {
      const updated = prev.filter(shouldKeep);
      nextList = updated;
      saveStudents(updated);
      return updated;
    });
    if (nextList.length === 0) {
      nextList = students.filter(shouldKeep);
      saveStudents(nextList);
    }
    broadcastSyncEvent('SYNC_STUDENTS', nextList);
  };

  // Save attendance record modifications
  const handleSaveRecord = async (recordData: Omit<AttendanceRecord, 'id' | 'createdAt'>) => {
    const recordId = `${recordData.studentId}_${recordData.activity}_${recordData.date}`;
    const newRecord: AttendanceRecord = {
      ...recordData,
      id: recordId,
      instructorId: recordData.instructorId || currentUser?.id || currentUser?.uid || undefined,
      instructorName: recordData.instructorName || currentUser?.name || undefined,
      createdAt: new Date().toISOString(),
    };
    
    // Atualização local imediata e síncrona
    let updatedRecords: AttendanceRecord[] = [];
    setRecords((prev) => {
      const filtered = prev.filter((r) => r.id !== recordId);
      const updated = [newRecord, ...filtered];
      updatedRecords = updated;
      saveAttendanceRecords(updated);
      return updated;
    });

    // Notificação imediata para outras abas e janelas em tempo real
    broadcastSyncEvent('SYNC_ATTENDANCE_RECORD_UPSERT', newRecord);

    // Gravação direta no Firestore
    try {
      await saveRecordToFirestore(newRecord);
    } catch (err) {
      console.error('Erro ao salvar chamada no Firestore:', err);
      throw err;
    }

    // Trigger de Recálculo Instantâneo da Consolidação e Refeições
    try {
      recalculateAndTriggerConsolidation(recordData.date, students, updatedRecords, {
        currentUserEmail: currentUser?.email,
        isReopened: false,
        turmasList: TURMAS_LIST,
      }).catch((e) => console.warn('Aviso no trigger de consolidação pós-saveRecord:', e));
    } catch (err) {}
  };

  const handleBatchMarkPresent = async (
    studentIds: string[],
    activity: ActivityType | 'TODAS',
    date: string
  ) => {
    const targetKeys = new Set<string>();
    const batchNewRecords: AttendanceRecord[] = [];

    studentIds.forEach((studentId) => {
      const student = students.find((s) => s.id === studentId);
      if (!student) return;

      const activitiesToMark = activity === 'TODAS' ? student.activities : [activity];
      activitiesToMark.forEach((act) => {
        const key = `${studentId}_${act}_${date}`;
        targetKeys.add(key);
        batchNewRecords.push({
          id: key,
          studentId,
          activity: act,
          turma: student.turma,
          date,
          weekNumber: currentWeek.weekNumber,
          year: currentWeek.year,
          status: 'presente',
          instructorId: currentUser?.id || currentUser?.uid || undefined,
          instructorName: currentUser?.name || undefined,
          createdAt: new Date().toISOString(),
        });
      });
    });

    let updatedRecords: AttendanceRecord[] = [];
    setRecords((prev) => {
      const filtered = prev.filter((r) => !targetKeys.has(r.id));
      const updated = [...batchNewRecords, ...filtered];
      updatedRecords = updated;
      saveAttendanceRecords(updated);
      return updated;
    });

    // Notificação imediata para outras abas e dispositivos
    broadcastSyncEvent('SYNC_ATTENDANCE_RECORDS', updatedRecords);

    try {
      // Gravação atômica em batch no Firestore
      await batchSaveRecordsToFirestore(batchNewRecords);

      // Trigger de Recálculo Instantâneo da Consolidação e Refeições
      recalculateAndTriggerConsolidation(date, students, updatedRecords, {
        currentUserEmail: currentUser?.email,
        isReopened: false,
        turmasList: TURMAS_LIST,
      }).catch((e) => console.warn('Aviso no trigger de consolidação pós-batchMarkPresent:', e));
    } catch (err) {
      console.error('Erro ao salvar lote de presença no Firestore:', err);
      throw err;
    }
  };

  const handleClearRecords = async (
    studentIds: string[],
    activity: ActivityType | 'TODAS',
    date: string
  ) => {
    const studentIdSet = new Set(studentIds);
    const targetKeys = new Set<string>();
    const clearAllActivities = activity === 'TODAS' || activity === 'Rotina';

    // Gera chaves determinísticas de todos os alunos selecionados
    studentIds.forEach((studentId) => {
      const student = students.find((s) => s.id === studentId);
      if (clearAllActivities) {
        ['Rotina', 'Reforço', ...OFFICIAL_ROLL_CALL_MODALITIES].forEach((act) => {
          targetKeys.add(`${studentId}_${act}_${date}`);
        });
        if (student?.activities) {
          student.activities.forEach((act) => {
            targetKeys.add(`${studentId}_${act}_${date}`);
          });
        }
      } else {
        targetKeys.add(`${studentId}_${activity}_${date}`);
      }
    });

    let updatedRecords: AttendanceRecord[] = [];
    setRecords((prev) => {
      const updated = prev.filter((r) => {
        // Se pertencer à data e a um dos alunos selecionados
        if (r.date === date && studentIdSet.has(r.studentId)) {
          if (clearAllActivities || r.activity === activity) {
            targetKeys.add(r.id);
            return false; // Remove completamente todas as marcações (presença, falta, saída ant., sem equip.)
          }
        }
        return !targetKeys.has(r.id);
      });
      updatedRecords = updated;
      saveAttendanceRecords(updated);
      return updated;
    });

    // Notificação imediata para outras abas e dispositivos
    broadcastSyncEvent('SYNC_ATTENDANCE_RECORDS', updatedRecords);

    // Dispara evento global para recálculo instantâneo de contadores no cabeçalho
    window.dispatchEvent(
      new CustomEvent('app_attendance_cleared', {
        detail: { studentIds, date, activity, records: updatedRecords },
      })
    );

    try {
      // Exclusão atômica no Firestore com varredura completa da coleção 'attendanceRecords'
      await deleteAttendanceRecordsForStudentsOnDate(
        studentIds,
        date,
        clearAllActivities ? 'TODAS' : activity
      );

      // Trigger de Recálculo Instantâneo da Consolidação e Refeições (reabre a chamada e atualiza contadores)
      recalculateAndTriggerConsolidation(date, students, updatedRecords, {
        currentUserEmail: currentUser?.email,
        isReopened: true,
        turmasList: TURMAS_LIST,
      }).catch((e) => console.warn('Aviso no trigger de consolidação pós-clearRecords:', e));
    } catch (err) {
      console.error('Error clearing Firestore records:', err);
      throw err;
    }
  };

  // Consolidação Oficial da Chamada no Firestore sem converter pendências em faltas artificiais
  const handleFinalizeAttendanceCall = async (date: string) => {
    // Trigger de Recálculo Instantâneo no Firestore (marcação de consolidada com as presenças sacramentadas no clique)
    await recalculateAndTriggerConsolidation(date, students, records, {
      currentUserEmail: currentUser?.email,
      isReopened: false,
      closedAutomatically: false,
      turmasList: TURMAS_LIST,
    });
  };

  // Turma management
  const handleAddTurma = (newTurmaName: string): boolean => {
    const name = newTurmaName.trim();
    if (!name || turmas.includes(name)) return false;
    const updated = sortTurmasPedagogical([...turmas, name]);
    setTurmas(updated);
    saveTurmas(updated);
    broadcastSyncEvent('SYNC_TURMAS', updated);
    saveTurmaToFirestore(name).catch((err) => console.warn('Falha na gravação remota:', err));

    // Integração com o Quadro de Atribuições: cria automaticamente a atribuição para a nova turma
    const safeId = generateTurmaAtribuicaoId(name);
    const newAtribuicao: TurmaAtribuicao = {
      id: safeId,
      turma: name,
      monitoraName: '',
      monitoraPhone: '',
      monitoraAssistenteName: '',
      monitoraAssistentePhone: '',
      adiName: '',
      adiPhone: '',
      horarioTurno: '',
      espacoBase: name,
      observacao: '',
    };
    setQuadroAtribuicoes((prev) => {
      const filtered = prev.filter((a) => a.turma !== name);
      const nextList = [...filtered, newAtribuicao];
      saveLocalQuadroAtribuicoes(nextList);
      broadcastSyncEvent('SYNC_QUADRO_ATRIBUICOES', nextList);
      return nextList;
    });
    saveTurmaAtribuicaoToFirestore(newAtribuicao).catch((err) => console.warn('Falha na gravação remota:', err));

    return true;
  };

  const handleDeleteTurma = (
    turmaName: string,
    deleteStudents: boolean = true,
    targetTurmaToReassign?: string,
    targetAnoLetivo?: number
  ) => {
    const isMiniMaternal = (turmaName || '').toLowerCase().includes('mini') && (turmaName || '').toLowerCase().includes('maternal');
    // A turma oficial do Mini Maternal 2026 é canônica e protegida contra exclusão
    if (isMiniMaternal && (!targetAnoLetivo || targetAnoLetivo === 2026)) {
      console.warn('[App] A turma do Mini Maternal 2026 é oficial e protegida contra exclusão.');
      return;
    }

    const updatedTurmas = isMiniMaternal ? turmas : turmas.filter((t) => t !== turmaName);
    setTurmas(updatedTurmas);
    saveTurmas(updatedTurmas);
    broadcastSyncEvent('SYNC_TURMAS', updatedTurmas);
    if (!isMiniMaternal) {
      deleteTurmaFromFirestore(turmaName).catch((err) => console.warn('Falha na gravação remota:', err));
    }

    // Integração com o Quadro de Atribuições: remove imediatamente a atribuição correspondente
    if (!isMiniMaternal) {
      setQuadroAtribuicoes((prev) => {
        const nextList = prev.filter((a) => a.turma !== turmaName);
        saveLocalQuadroAtribuicoes(nextList);
        broadcastSyncEvent('SYNC_QUADRO_ATRIBUICOES', nextList);
        return nextList;
      });
      deleteTurmaAtribuicaoFromFirestore(turmaName).catch((err) => console.warn('Falha na gravação remota:', err));
    }

    if (deleteStudents) {
      // Regra de isolamento estrito por ano letivo: se targetAnoLetivo for especificado, só afeta alunos desse ano!
      const shouldKeepStudent = (s: Student) => {
        if (s.turma !== turmaName) return true;
        const studentYear = s.anoLetivo !== undefined ? Number(s.anoLetivo) : 2026;
        if (targetAnoLetivo && studentYear !== targetAnoLetivo) {
          return true; // Preserva alunos do outro ano letivo (ex: 2026 protegido ao operar em 2027)
        }
        return false;
      };

      const studentsToRemove = students.filter((s) => !shouldKeepStudent(s));
      const studentIdsToRemove = new Set<string>(studentsToRemove.map((s) => s.id));
      const updatedStudents = students.filter(shouldKeepStudent);
      setStudents(updatedStudents);
      saveStudents(updatedStudents);
      broadcastSyncEvent('SYNC_STUDENTS', updatedStudents);

      studentsToRemove.forEach((s) =>
        deleteStudentFromFirestore(s.id, s.name, s.turma, {
          anoLetivo: s.anoLetivo,
          tipoContrato: s.tipoContrato,
          dataInicioContrato: s.dataInicioContrato,
          dataTerminoContrato: s.dataTerminoContrato,
        }).catch((err) => console.warn('Falha na gravação remota:', err))
      );

      // Clean attendance records for removed students
      const updatedRecords = records.filter((r) => !studentIdsToRemove.has(r.studentId));
      setRecords(updatedRecords);
      saveAttendanceRecords(updatedRecords);
      broadcastSyncEvent('SYNC_ATTENDANCE_RECORDS', updatedRecords);

      records.filter((r) => studentIdsToRemove.has(r.studentId)).forEach((r) => {
        deleteDoc(doc(db, 'attendanceRecords', r.id)).catch(() => {});
      });
    } else if (targetTurmaToReassign) {
      // Reassign students to targetTurmaToReassign respeitando o ano letivo
      const updatedStudents = students.map((s) => {
        if (s.turma !== turmaName) return s;
        const studentYear = s.anoLetivo !== undefined ? Number(s.anoLetivo) : 2026;
        if (targetAnoLetivo && studentYear !== targetAnoLetivo) {
          return s; // Preserva alunos do outro ano
        }
        return { ...s, turma: targetTurmaToReassign };
      });
      setStudents(updatedStudents);
      saveStudents(updatedStudents);
      broadcastSyncEvent('SYNC_STUDENTS', updatedStudents);

      updatedStudents.filter((s) => s.turma === targetTurmaToReassign).forEach((s) => saveStudentToFirestore(s).catch((err) => console.warn('Falha na gravação remota:', err)));

      const updatedRecords = records.map((r) => {
        if (r.turma !== turmaName) return r;
        return { ...r, turma: targetTurmaToReassign };
      });
      setRecords(updatedRecords);
      saveAttendanceRecords(updatedRecords);
      broadcastSyncEvent('SYNC_ATTENDANCE_RECORDS', updatedRecords);

      updatedRecords.filter((r) => r.turma === targetTurmaToReassign).forEach((r) => saveRecordToFirestore(r).catch((err) => console.warn('Falha na gravação remota:', err)));
    }
  };

  const handleResetData = () => {
    resetAllData();
    const loadedStudents = loadStudents();
    const loadedRecords = loadAttendanceRecords();
    const loadedTurmas = loadTurmas();
    setStudents(loadedStudents);
    setRecords(loadedRecords);
    setTurmas(loadedTurmas);
  };

  const handleGoToCurrentWeek = () => {
    const today = new Date();
    const { year, weekNumber } = getISOWeekNumber(today);
    setCurrentWeek(getWeekInfo(year, weekNumber));
    setSelectedDate(toISODateString(today));
  };

  const handleSelectWeekFromLibrary = (weekInfo: WeekInfo, targetTab: 'frequencia' | 'relatorio' = 'frequencia') => {
    setCurrentWeek(weekInfo);
    setSelectedDate(weekInfo.startDate);
    setActiveTab(targetTab);
  };

  const handleForceReloadUsers = async () => {
    try {
      if (getIsFirestoreQuotaExceeded()) {
        const localList = getLocalUsersList();
        if (localList && localList.length > 0) {
          const merged = normalizeAndDeduplicateUsers(localList);
          setUsers(merged);
        }
        return;
      }
      const freshUsers = await fetchAllUsersDirectFromServer();
      if (freshUsers && freshUsers.length > 0) {
        const merged = normalizeAndDeduplicateUsers(freshUsers);
        setUsers(merged);
        saveLocalUsersList(merged);
        broadcastSyncEvent('SYNC_USERS', merged);
      }
    } catch (err) {
      console.warn('Recarregamento do servidor indisponível (mantendo lista local):', err);
      const localList = getLocalUsersList();
      if (localList && localList.length > 0) {
        const merged = normalizeAndDeduplicateUsers(localList);
        setUsers(merged);
      }
    }
  };

  const handleSaveUser = async (userToSave: UserProfile) => {
    if (isPurgedUser(userToSave)) {
      console.warn('[App] Bloqueada tentativa de salvar usuário listado em EXCLUDED_USERS_BLACKLIST:', userToSave?.email || userToSave?.id);
      return;
    }
    try {
      // 1. Gravação resiliente no Firestore e no cache local
      const confirmedUser = await saveUserToFirestore(userToSave);

      // 2. Atualiza estado da tela imediatamente
      const targetId = (confirmedUser.id || userToSave.id || '').trim();
      const targetEmail = (confirmedUser.email || userToSave.email || '').trim().toLowerCase();

      setUsers((prev) => {
        const existingIdx = prev.findIndex(
          (u) => (targetId && u.id === targetId) || (targetEmail && u.email && u.email.trim().toLowerCase() === targetEmail)
        );
        let updatedUsers: UserProfile[];
        if (existingIdx >= 0) {
          updatedUsers = [...prev];
          updatedUsers[existingIdx] = {
            ...prev[existingIdx],
            ...confirmedUser,
          };
        } else {
          updatedUsers = [confirmedUser, ...prev];
        }
        const deduplicated = normalizeAndDeduplicateUsers(updatedUsers);
        saveLocalUsersList(deduplicated);
        broadcastSyncEvent('SYNC_USERS', deduplicated);
        return deduplicated;
      });

      // Se for o usuário atualmente autenticado, atualiza perfil logado
      if (
        currentUser &&
        ((targetId && currentUser.id === targetId) ||
          (currentUser.email && targetEmail && currentUser.email.toLowerCase() === targetEmail))
      ) {
        const updatedCurrent = {
          ...currentUser,
          ...confirmedUser,
        };
        setCurrentUser(updatedCurrent);
        saveStoredUser(updatedCurrent);
      }

      // 3. Atualização opcional de sincronização (apenas se a cota do Firestore não estiver excedida)
      if (!getIsFirestoreQuotaExceeded()) {
        try {
          await handleForceReloadUsers();
        } catch (reloadErr) {
          console.warn('Aviso ao sincronizar lista remota de usuários:', reloadErr);
        }
      }
    } catch (err: any) {
      console.warn('Aviso durante salvamento de usuário (aplicando contingência local):', err);
      // Fallback seguro: garante persistência local mesmo em imprevistos
      setUsers((prev) => {
        const deduplicated = normalizeAndDeduplicateUsers([userToSave, ...prev]);
        saveLocalUsersList(deduplicated);
        return deduplicated;
      });
      // Relança o erro para permitir confirmação real na interface (useConfirmedAction)
      throw err;
    }
  };

  const handleUpdateUserPhone = (userId: string, newPhone: string) => {
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;
    const updated: UserProfile = {
      ...targetUser,
      phone: newPhone.trim() || undefined,
      updatedAt: new Date().toISOString(),
    };
    handleSaveUser(updated);
  };

  const handleDeleteUser = async (userId: string, email?: string) => {
    try {
      const targetUser = users.find((u) => u.id === userId);
      const targetEmail = (email || targetUser?.email || '').trim().toLowerCase();
      const targetName = (targetUser?.name || '').trim();

      // 1. Exclui no Firestore e registra tombstone no cache permanente
      await deleteUser(userId, targetEmail);

      // 2. Atualiza estado e cache local imediatamente
      const updatedUsers = users.filter(
        (u) => u.id !== userId && (!targetEmail || !u.email || u.email.trim().toLowerCase() !== targetEmail)
      );
      const deduplicated = normalizeAndDeduplicateUsers(updatedUsers);
      setUsers(deduplicated);
      saveLocalUsersList(deduplicated);
      broadcastSyncEvent('SYNC_USERS', deduplicated);

      // 3. Remove imediatamente o colaborador das atribuições de turmas (Quadro de Atribuições)
      setQuadroAtribuicoes((prev) => {
        let changed = false;
        const next = (prev || []).map((item) => {
          if (!item) return item;
          let itemChanged = false;
          const copy = { ...item };

          const monNameLower = (copy.monitoraName || '').trim().toLowerCase();
          const adiNameLower = (copy.adiName || '').trim().toLowerCase();
          const asstNameLower = (copy.monitoraAssistenteName || '').trim().toLowerCase();
          const targetNameLower = targetName ? targetName.toLowerCase() : '';

          if (
            copy.monitoraId === userId ||
            (targetNameLower && monNameLower === targetNameLower) ||
            (targetEmail && monNameLower === targetEmail)
          ) {
            copy.monitoraId = '';
            copy.monitoraName = '';
            copy.monitoraPhone = '';
            itemChanged = true;
          }
          if (
            copy.adiId === userId ||
            (targetNameLower && adiNameLower === targetNameLower) ||
            (targetEmail && adiNameLower === targetEmail)
          ) {
            copy.adiId = '';
            copy.adiName = '';
            copy.adiPhone = '';
            itemChanged = true;
          }
          if (
            copy.monitoraAssistenteId === userId ||
            (targetNameLower && asstNameLower === targetNameLower) ||
            (targetEmail && asstNameLower === targetEmail)
          ) {
            copy.monitoraAssistenteId = '';
            copy.monitoraAssistenteName = '';
            copy.monitoraAssistentePhone = '';
            itemChanged = true;
          }

          if (itemChanged) {
            copy.updatedAt = new Date().toISOString();
            changed = true;
            return copy;
          }
          return item;
        });

        if (changed) {
          saveLocalQuadroAtribuicoes(next);
          batchSaveQuadroAtribuicoesToFirestore(next).catch((e) =>
            console.warn('Erro ao sincronizar quadro de atribuições após exclusão de usuário:', e)
          );
        }
        return changed ? next : prev;
      });

      // 4. Força recarga sem cache (garante lista sincronizada do servidor sem ressuscitar o excluído)
      await handleForceReloadUsers();
    } catch (err: any) {
      console.error('Erro ao excluir usuário no Firestore:', err);
      throw err;
    }
  };

  const handleSaveActivity = (activityToSave: ActivityItem) => {
    const existingIdx = activitiesList.findIndex((a) => a.id === activityToSave.id);
    let updatedActs: ActivityItem[];
    if (existingIdx >= 0) {
      updatedActs = [...activitiesList];
      updatedActs[existingIdx] = activityToSave;
    } else {
      updatedActs = [...activitiesList, activityToSave];
    }
    setActivitiesList(updatedActs);
    saveActivities(updatedActs);
    broadcastSyncEvent('SYNC_ACTIVITIES', updatedActs);
    saveActivityToFirestore(activityToSave).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  const handleDeleteActivity = (activityId: string) => {
    const updatedActs = activitiesList.filter((a) => a.id !== activityId);
    setActivitiesList(updatedActs);
    saveActivities(updatedActs);
    broadcastSyncEvent('SYNC_ACTIVITIES', updatedActs);
    deleteActivityFromFirestore(activityId).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  // Schedule Management Handlers
  const handleSaveScheduleBlock = (block: ScheduleBlock) => {
    const updated = upsertScheduleBlocks(schedules, [block]);
    setSchedules(updated);
    saveSchedules(updated);
    broadcastSyncEvent('SYNC_SCHEDULES', updated);
    saveScheduleBlockToFirestore(block).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  const handleDeleteScheduleBlock = (id: string) => {
    const updated = schedules.filter((s) => s.id !== id);
    setSchedules(updated);
    saveSchedules(updated);
    broadcastSyncEvent('SYNC_SCHEDULES', updated);
    deleteScheduleBlockFromFirestore(id).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  const handleBatchSaveSchedules = (
    blocks: ScheduleBlock[],
    deletedIds: string[] = [],
    newOrUpdatedOnly?: ScheduleBlock[]
  ) => {
    const cleanBlocks = deduplicateScheduleBlocks(blocks);
    setSchedules(cleanBlocks);
    saveSchedules(cleanBlocks);
    broadcastSyncEvent('SYNC_SCHEDULES', cleanBlocks);
    if (deletedIds.length > 0) {
      batchSyncSchedulesToFirestore(newOrUpdatedOnly ? deduplicateScheduleBlocks(newOrUpdatedOnly) : cleanBlocks, deletedIds).catch((err) => console.warn('Falha na gravação remota:', err));
    } else {
      saveAllSchedulesToFirestore(newOrUpdatedOnly ? deduplicateScheduleBlocks(newOrUpdatedOnly) : cleanBlocks).catch((err) => console.warn('Falha na gravação remota:', err));
    }
  };

  // Holiday and Recess Management Handlers
  const handleSaveHoliday = (holiday: HolidayItem) => {
    const derivedYear = parseInt((holiday.date || '').slice(0, 4), 10);
    const normalizedHoliday: HolidayItem = {
      ...holiday,
      ano:
        typeof holiday.ano === 'number' && !isNaN(holiday.ano)
          ? holiday.ano
          : !isNaN(derivedYear)
          ? derivedYear
          : undefined,
    };
    const filtered = (holidaysRef.current || []).filter((h) => h.id !== normalizedHoliday.id);
    const updated = deduplicateHolidaysList([...filtered, normalizedHoliday]);
    holidaysRef.current = updated;
    setHolidays(updated);
    saveHolidays(updated);
    saveHolidayToFirestore(normalizedHoliday).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  const handleDeleteHoliday = (holidayId: string) => {
    const updated = (holidaysRef.current || []).filter((h) => h.id !== holidayId);
    holidaysRef.current = updated;
    setHolidays(updated);
    saveHolidays(updated);
    deleteHolidayFromFirestore(holidayId).catch((err) => console.warn('Falha na gravação remota:', err));
  };

  const handleBatchSaveHolidays = (batch: HolidayItem[]) => {
    const { cleaned, removedIds } = sanitizeMisplacedAndDuplicate2026Holidays(holidaysRef.current || []);
    const { merged, changedItems } = mergeHolidaysIdempotent(cleaned, batch);
    holidaysRef.current = merged;
    setHolidays(merged);
    saveHolidays(merged);

    const pendingRemoteDeletes = removedIds.filter(
      (id) => !sanitizedDeletedHolidayIdsRef.current.has(id)
    );
    if (pendingRemoteDeletes.length > 0) {
      pendingRemoteDeletes.forEach((id) => sanitizedDeletedHolidayIdsRef.current.add(id));
      batchDeleteHolidaysFromFirestore(pendingRemoteDeletes).catch((err) =>
        console.warn('Falha ao limpar feriados duplicados no Firestore:', err)
      );
    }

    if (changedItems.length > 0) {
      batchSaveHolidaysToFirestore(changedItems).catch((err) =>
        console.warn('Falha na gravação remota:', err)
      );
    }
  };

  // Ponto Records & Closings Handlers
  const handleSavePontoRecord = async (record: PontoRecord) => {
    setPontoRecords((prev) => {
      const idx = prev.findIndex((r) => r.id === record.id);
      let next: PontoRecord[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = record;
      } else {
        next = [...prev, record];
      }
      savePontoRecords(next);
      broadcastSyncEvent('SYNC_PONTO_RECORDS', next);
      return next;
    });
    try {
      await savePontoRecordToFirestore(record);
    } catch (err) {
      console.error('Erro ao salvar ponto no Firestore:', err);
      throw err;
    }
  };

  const handleBatchSavePontoRecords = async (recordsToSave: PontoRecord[]) => {
    setPontoRecords((prev) => {
      const map = new Map<string, PontoRecord>();
      prev.forEach((r) => map.set(r.id, r));
      recordsToSave.forEach((r) => map.set(r.id, r));
      const merged = Array.from(map.values());
      savePontoRecords(merged);
      broadcastSyncEvent('SYNC_PONTO_RECORDS', merged);
      return merged;
    });
    try {
      await batchSavePontoRecordsToFirestore(recordsToSave);
    } catch (err) {
      console.error('Erro ao salvar lote de pontos no Firestore:', err);
      throw err;
    }
  };

  const handleSavePontoClosing = async (closing: PontoMonthClosing) => {
    try {
      // Gravação direta no Firestore PRIMEIRO para dados sensíveis de fechamento
      await savePontoClosingToFirestore(closing);
      
      setPontoClosings((prev) => {
        const idx = prev.findIndex((c) => c.id === closing.id);
        let next: PontoMonthClosing[];
        if (idx >= 0) {
          next = [...prev];
          next[idx] = closing;
        } else {
          next = [...prev, closing];
        }
        savePontoClosings(next);
        broadcastSyncEvent('SYNC_PONTO_CLOSINGS', next);
        return next;
      });
    } catch (err) {
      console.error('Erro crítico ao salvar fechamento da folha no Firestore:', err);
      throw err;
    }
  };

  // Semanário Pedagogical Planning Handlers
  const handleSaveSemanarioPlan = useCallback((plan: SemanarioPlan) => {
    const stampedPlan: SemanarioPlan = {
      ...plan,
      updatedAt: plan.updatedAt || new Date().toISOString(),
    };
    const { canonicalPlan } = resolveCanonicalSemanarioPlan(semanarioPlansRef.current, stampedPlan);
    const firestorePlan: SemanarioPlan = {
      ...canonicalPlan,
      ...(Boolean((stampedPlan as any).statusOnlyUpdate) ? { statusOnlyUpdate: true } : {}),
      ...(Boolean((stampedPlan as any).explicitModalEdit) ? { explicitModalEdit: true } : {}),
      ...(Boolean((stampedPlan as any).allowClearDescription) ? { allowClearDescription: true } : {}),
    } as any;

    pendingSemanarioDeletesRef.current.delete(canonicalPlan.id);
    pendingSemanarioWritesRef.current.set(canonicalPlan.id, canonicalPlan);

    setSemanarioPlans((prev) => {
      const next = upsertSemanarioPlans(prev, [stampedPlan]);
      semanarioPlansRef.current = next;
      saveSemanarioPlans(next);
      broadcastSyncEvent('SYNC_SEMANARIO', next);
      return next;
    });
    saveSemanarioPlanToFirestore(firestorePlan).catch((err) => {
      console.error('Falha na gravação remota do Semanário (enfileirado na outbox local):', err);
    });
  }, []);

  const handleDeleteSemanarioPlan = useCallback((planId: string) => {
    pendingSemanarioWritesRef.current.delete(planId);
    pendingSemanarioDeletesRef.current.add(planId);

    setSemanarioPlans((prev) => {
      const next = prev.filter((p) => p.id !== planId);
      semanarioPlansRef.current = next;
      saveSemanarioPlans(next);
      broadcastSyncEvent('SYNC_SEMANARIO', next);
      return next;
    });
    deleteSemanarioPlanFromFirestore(planId).catch((err) => {
      console.error('Falha na exclusão remota do Semanário (enfileirada na outbox local):', err);
    });
  }, []);

  const handleBatchSaveSemanarioPlans = useCallback((plansToSave: SemanarioPlan[]) => {
    const nowIso = new Date().toISOString();
    const workingSnapshot = [...semanarioPlansRef.current];
    const firestoreBatchList: SemanarioPlan[] = [];
    const stampedInputList: SemanarioPlan[] = [];

    (plansToSave || []).forEach((p) => {
      if (!p) return;
      const stamped: SemanarioPlan = { ...p, updatedAt: p.updatedAt || nowIso };
      stampedInputList.push(stamped);
      const { canonicalPlan } = resolveCanonicalSemanarioPlan(workingSnapshot, stamped);
      const idx = workingSnapshot.findIndex((w) => w.id === canonicalPlan.id);
      if (idx >= 0) {
        workingSnapshot[idx] = canonicalPlan;
      } else {
        workingSnapshot.push(canonicalPlan);
      }

      const firestorePlan: SemanarioPlan = {
        ...canonicalPlan,
        ...(Boolean((stamped as any).statusOnlyUpdate) ? { statusOnlyUpdate: true } : {}),
        ...(Boolean((stamped as any).explicitModalEdit) ? { explicitModalEdit: true } : {}),
        ...(Boolean((stamped as any).allowClearDescription) ? { allowClearDescription: true } : {}),
      } as any;

      pendingSemanarioDeletesRef.current.delete(canonicalPlan.id);
      pendingSemanarioWritesRef.current.set(canonicalPlan.id, canonicalPlan);
      firestoreBatchList.push(firestorePlan);
    });

    setSemanarioPlans((prev) => {
      const merged = upsertSemanarioPlans(prev, stampedInputList);
      semanarioPlansRef.current = merged;
      saveSemanarioPlans(merged);
      broadcastSyncEvent('SYNC_SEMANARIO', merged);
      return merged;
    });
    batchSaveSemanarioPlansToFirestore(firestoreBatchList).catch((err) => {
      console.error('Falha na gravação em lote do Semanário (enfileirado na outbox local):', err);
    });
  }, []);

  // Quadro de Atribuições estritamente alinhado às turmas ativas de Alunos e Turmas
  const effectiveQuadroAtribuicoes = useMemo(() => {
    return reconcileAtribuicoesWithTurmas(quadroAtribuicoes, turmas);
  }, [quadroAtribuicoes, turmas]);

  const effectiveQuadroAtribuicoesRef = useRef<TurmaAtribuicao[]>(effectiveQuadroAtribuicoes);
  effectiveQuadroAtribuicoesRef.current = effectiveQuadroAtribuicoes;

  const turmasRef = useRef<string[]>(turmas);
  turmasRef.current = turmas;

  const getQuadroSnapshotActorLabel = useCallback(() => {
    const actor = currentUserRef.current;
    if (!actor) return 'Coordenação';
    if (actor.name && actor.email) return `${actor.name} (${actor.email})`;
    return actor.name || actor.email || 'Coordenação';
  }, []);

  const handleSaveTurmaAtribuicao = useCallback((item: TurmaAtribuicao) => {
    const safeId = generateTurmaAtribuicaoId(item.turma);
    const normalizedItem: TurmaAtribuicao = {
      ...item,
      id: safeId,
    };
    const baseSnapshotList = effectiveQuadroAtribuicoesRef.current;
    const existingIdx = baseSnapshotList.findIndex(
      (a) => a.turma === normalizedItem.turma || a.id === safeId
    );
    const snapshotNext =
      existingIdx >= 0
        ? baseSnapshotList.map((entry, idx) => (idx === existingIdx ? normalizedItem : entry))
        : [...baseSnapshotList, normalizedItem];
    const reconciledSnapshotNext = reconcileAtribuicoesWithTurmas(snapshotNext, turmasRef.current);

    setQuadroAtribuicoes((prev) => {
      const idx = prev.findIndex((a) => a.turma === normalizedItem.turma || a.id === safeId);
      let next: TurmaAtribuicao[];
      if (idx >= 0) {
        next = [...prev];
        next[idx] = normalizedItem;
      } else {
        next = [...prev, normalizedItem];
      }
      saveLocalQuadroAtribuicoes(next);
      broadcastSyncEvent('SYNC_QUADRO_ATRIBUICOES', next);
      return next;
    });
    saveTurmaAtribuicaoToFirestore(normalizedItem).catch((err) => console.warn('Falha na gravação remota:', err));
    recordQuadroSnapshot(reconciledSnapshotNext, getQuadroSnapshotActorLabel()).catch((err) =>
      console.warn('Falha ao gravar snapshot histórico do Quadro:', err)
    );
  }, [getQuadroSnapshotActorLabel]);

  const handleBatchSaveQuadroAtribuicoes = useCallback((items: TurmaAtribuicao[]) => {
    setQuadroAtribuicoes(items);
    saveLocalQuadroAtribuicoes(items);
    broadcastSyncEvent('SYNC_QUADRO_ATRIBUICOES', items);
    batchSaveQuadroAtribuicoesToFirestore(items).catch((err) => console.warn('Falha na gravação remota:', err));
    const reconciledSnapshotNext = reconcileAtribuicoesWithTurmas(items, turmasRef.current);
    recordQuadroSnapshot(reconciledSnapshotNext, getQuadroSnapshotActorLabel()).catch((err) =>
      console.warn('Falha ao gravar snapshot histórico em lote do Quadro:', err)
    );
  }, [getQuadroSnapshotActorLabel]);

  // Configuração global de avisos de saída antecipada
  const [departureAlertSettings, setDepartureAlertSettings] = useState<DepartureAlertSettings>(() => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const cached = localStorage.getItem('integral_departure_alert_settings');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed.alertMinutes === 'number') {
            return parsed;
          }
        }
      } catch {}
    }
    return {
      id: 'departureAlert',
      alertMinutes: 5,
    };
  });

  const [activeDepartureAlerts, setActiveDepartureAlerts] = useState<DepartureAlertItem[]>([]);
  const [departureToastMessage, setDepartureToastMessage] = useState<{
    title: string;
    description: string;
    stage: DepartureStage;
  } | null>(null);

  // Escuta configurações de alerta de saída em tempo real do Firestore
  useEffect(() => {
    if (!currentUser) return;
    const unsubAlertSettings = subscribeDepartureAlertSettings((settings) => {
      if (settings && typeof settings.alertMinutes === 'number') {
        setDepartureAlertSettings(settings);
      }
    });
    return () => {
      unsubAlertSettings();
    };
  }, [currentUser]);

  // Monitoramento GLOBAL contínuo de saídas customizadas de alunos (3 estágios graduais automáticos)
  useEffect(() => {
    if (!currentUser) return;

    const runGlobalDepartureCheck = () => {
      if (isHolidayOrRecess(selectedDate, holidays)) {
        return;
      }
      cleanOldDepartureAlertStorageKeys(selectedDate);

      const newAlerts = evaluateDepartureAlerts({
        students,
        records,
        quadroAtribuicoes: effectiveQuadroAtribuicoes,
        selectedDate,
        currentUser,
      });

      if (newAlerts.length > 0) {
        // Grava no localStorage com sufixo do estágio para garantir disparo único por estágio
        newAlerts.forEach((item) => {
          markDepartureAsAlerted(selectedDate, item.studentId, item.departureTime, item.stage);
        });

        // Dispara o som correspondente à maior urgência entre os novos alertas
        const hasStage0 = newAlerts.some((a) => a.stage === '0m');
        const hasStage5 = newAlerts.some((a) => a.stage === '5m');
        if (hasStage0) {
          playDepartureStage3Sound();
        } else if (hasStage5) {
          playDepartureStage2Sound();
        } else {
          playDepartureStage1Sound();
        }

        // Emite Toast com orientação de ação do estágio
        const priorityAlert =
          newAlerts.find((a) => a.stage === '0m') ||
          newAlerts.find((a) => a.stage === '5m') ||
          newAlerts[0];

        setDepartureToastMessage({
          title:
            priorityAlert.stage === '0m'
              ? `🚨 Horário de Saída Atingido: ${priorityAlert.studentName} (${priorityAlert.turma})`
              : priorityAlert.stage === '5m'
              ? `🚶 5 min para Saída: ${priorityAlert.studentName} (${priorityAlert.turma})`
              : `⏳ 10 min para Saída: ${priorityAlert.studentName} (${priorityAlert.turma})`,
          description: priorityAlert.instruction,
          stage: priorityAlert.stage,
        });

        setTimeout(() => {
          setDepartureToastMessage(null);
        }, 7000);

        // Atualiza a lista visual de alertas, substituindo estágios anteriores do mesmo aluno
        setActiveDepartureAlerts((prev) => {
          const newStudentIds = new Set(newAlerts.map((a) => a.studentId));
          const filteredPrev = prev.filter((a) => !newStudentIds.has(a.studentId));
          return [...newAlerts, ...filteredPrev];
        });
      }
    };

    runGlobalDepartureCheck();
    const interval = setInterval(runGlobalDepartureCheck, 30000);
    return () => clearInterval(interval);
  }, [
    currentUser,
    students,
    records,
    effectiveQuadroAtribuicoes,
    selectedDate,
    holidays,
  ]);

  // Navigate from Atividades do Momento directly to attendance sheet with filters
  const handleNavigateToAttendance = (activity?: ActivityType, turma?: TurmaType, date?: string) => {
    if (turma) {
      setSelectedClass(turma);
    }
    if (date) {
      setSelectedDate(date);
    }
    setActiveTab('frequencia');
    setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('app_select_attendance_filter', {
          detail: { activity, turma, date },
        })
      );
    }, 60);
  };

  // Modal de Auditoria de Chamada / Alunos Pendentes
  const [showPendingAuditModal, setShowPendingAuditModal] = useState<boolean>(false);
  const [pendingFilterTurma, setPendingFilterTurma] = useState<string>('all');
  const [pendingSearchTerm, setPendingSearchTerm] = useState<string>('');

  // Contexto de Turma selecionada para o HeaderStats e painel das monitoras
  const [selectedClass, setSelectedClass] = useState<string>(() => {
    if (currentUser?.role !== 'coordenador') {
      const allowed = Array.isArray(currentUser?.allowedClassIds) && currentUser.allowedClassIds.length > 0
        ? currentUser.allowedClassIds
        : currentUser?.assignedTurmas;
      if (allowed && allowed.length === 1) {
        return allowed[0];
      }
    }
    return 'TODAS';
  });

  // Atualiza turma inicial quando o usuário ativo mudar
  useEffect(() => {
    if (currentUser && currentUser.role !== 'coordenador') {
      const allowed = Array.isArray(currentUser.allowedClassIds) && currentUser.allowedClassIds.length > 0
        ? currentUser.allowedClassIds
        : currentUser.assignedTurmas;
      if (allowed && allowed.length === 1) {
        setSelectedClass(allowed[0]);
      } else if (allowed && allowed.length > 1) {
        if (selectedClass !== 'TODAS' && !allowed.includes(selectedClass)) {
          setSelectedClass(allowed[0]);
        }
      }
    }
  }, [currentUser]);

  // Escuta alterações de filtro de turma emitidas pelos componentes
  useEffect(() => {
    const handleTurmaFilterChange = (e: Event) => {
      const customEvent = e as CustomEvent<{ turma?: string }>;
      if (customEvent.detail?.turma !== undefined) {
        setSelectedClass(customEvent.detail.turma);
      }
    };
    const handleAttendanceFilter = (e: Event) => {
      const customEvent = e as CustomEvent<{ turma?: string }>;
      if (customEvent.detail?.turma) {
        setSelectedClass(customEvent.detail.turma);
      }
    };

    window.addEventListener('app_turma_filter_change', handleTurmaFilterChange);
    window.addEventListener('app_select_attendance_filter', handleAttendanceFilter);
    return () => {
      window.removeEventListener('app_turma_filter_change', handleTurmaFilterChange);
      window.removeEventListener('app_select_attendance_filter', handleAttendanceFilter);
    };
  }, []);

  // Filtro de turma ativo para o cabeçalho (undefined caso TODAS)
  const activeHeaderTurma = useMemo(() => {
    if (!selectedClass || selectedClass === 'TODAS' || selectedClass === 'all' || selectedClass === 'Todas as Turmas') {
      return undefined;
    }
    return selectedClass;
  }, [selectedClass]);

  // Contadores em tempo real baseados estritamente na Chamada de Rotina de hoje (Fonte Única da Verdade)
  // Reflete dinamicamente a turma selecionada (se houver) ou o consolidado geral
  const todayConsolidated = useMemo(() => {
    return getDailyConsolidatedMetrics(todayStr, students, records, activeHeaderTurma);
  }, [todayStr, students, records, activeHeaderTurma]);

  // Ano letivo ativo para o cabeçalho (segue a aba Alunos e Turmas quando aberta; ou o ano da data/semana selecionada)
  const activeHeaderYear =
    activeTab === 'alunos'
      ? selectedAcademicYear
      : parseInt((selectedDate || '').split('-')[0], 10) || selectedAcademicYear;

  // Total Matriculados reativo conectado ao estado compartilhado `students`,
  // filtrando estritamente alunos ATIVOS (status === 'ativo'/'regular') do ano letivo ativo (e turma selecionada, se houver)
  const headerTotalMatriculados = useMemo(() => {
    return (students || []).filter((s) => {
      if (!s) return false;
      const sYear = s.anoLetivo !== undefined && s.anoLetivo !== null ? Number(s.anoLetivo) : 2026;
      if (sYear !== activeHeaderYear) return false;
      if (activeHeaderTurma && (s.turma || '').trim() !== activeHeaderTurma.trim()) return false;
      const st = (s.status || '').toLowerCase().trim();
      const stMat = (s.statusMatricula || '').toLowerCase().trim();
      if (st === 'inativo' || st === 'cancelado' || st === 'trancado') return false;
      if (stMat === 'inativo' || stMat === 'cancelado' || stMat === 'trancado') return false;
      return st === 'ativo' || st === 'regular' || (!st && (stMat === 'ativo' || stMat === 'regular'));
    }).length;
  }, [students, activeHeaderYear, activeHeaderTurma]);

  // Web Push Notifications & Background Audio Alerts Engine
  useWebPushNotifications({
    currentUser,
    schedules,
    records,
    students,
    activitiesList,
    holidays,
    onNavigateToAttendance: handleNavigateToAttendance,
  });

  // Filtered pending students for audit modal (always strictly alphabetical A-Z)
  const filteredPendingStudents = useMemo(() => {
    return todayConsolidated.pendingStudents
      .filter((s) => {
        const matchTurma = pendingFilterTurma === 'all' || s.turma === pendingFilterTurma;
        const matchSearch =
          !pendingSearchTerm.trim() ||
          (s.name || '').toLowerCase().includes(pendingSearchTerm.toLowerCase()) ||
          (s.turma || '').toLowerCase().includes(pendingSearchTerm.toLowerCase());
        return matchTurma && matchSearch;
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));
  }, [todayConsolidated.pendingStudents, pendingFilterTurma, pendingSearchTerm]);

  // Manual sync trigger
  const handleForceSync = async () => {
    try {
      await reconnectFirestore(true);
    } catch {}
    await forceManualSync();
    let syncedFromServer = false;
    try {
      const directSync = await forceDirectServerSync(todayStr);
      if (directSync.records && directSync.records.length > 0) {
        saveAttendanceRecords(directSync.records);
        setRecords(directSync.records);
      }
      if (directSync.students && directSync.students.length > 0) {
        const cleanDirectStudents = deduplicateStudentsList(directSync.students.filter((s) => !isMockStudent(s)));
        setStudents((prev) => {
          const protectedList = protectStudentsAgainstStaleIncoming(prev, cleanDirectStudents);
          saveStudents(protectedList);
          broadcastSyncEvent('SYNC_STUDENTS', protectedList);
          return protectedList;
        });
        syncedFromServer = true;
      }
    } catch (e) {
      console.warn('Sync direto do servidor no handleForceSync:', e);
    }
    if (!syncedFromServer) {
      const freshRecords = loadAttendanceRecords();
      if (freshRecords.length > 0) setRecords(freshRecords);
      const freshStudents = deduplicateStudentsList(loadStudents().filter((s) => !isMockStudent(s)));
      if (freshStudents.length > 0) setStudents(freshStudents);
    }
  };

  const handleDismissSofiaAdminAlert = () => {
    if (!currentUser || !isAdmin(currentUser)) return;
    clearStoredSofiaAdminAlert();
    setSofiaAdminAlert(null);
    void resolvePersistentSofiaAdminAlert();
    fetch('/api/sofia/admin-status', {
      method: 'DELETE',
      credentials: 'include',
      headers: getSofiaAuthHeaders(),
    }).catch(() => {});
  };

  const handleDismissUserNotification = async (notifId: string) => {
    setUserNotifications((prev) => prev.filter((n) => n.id !== notifId));
    const userUid = currentUser?.uid || currentUser?.id;
    if (userUid) {
      try {
        const key = `crescer_notifs_${userUid}`;
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed: UserNotification[] = JSON.parse(raw);
          localStorage.setItem(key, JSON.stringify(parsed.filter((n) => n.id !== notifId)));
        }
      } catch {}
    }
    await markUserNotificationAsRead(notifId);
  };

  // If user is not logged in, render the Login Screen with all registered users
  if (!currentUser) {
    return <LoginScreen onLogin={handleLogin} onSaveUser={handleSaveUser} usersList={users} />;
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 font-sans antialiased flex flex-col">
      {/* Top Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        totalStudents={headerTotalMatriculados}
        totalMatriculados={headerTotalMatriculados}
        totalAtivosHoje={todayConsolidated.totalAtivos}
        presentesHoje={todayConsolidated.presentes}
        faltasHoje={todayConsolidated.faltas}
        justificadosHoje={todayConsolidated.justificados}
        pendentesHoje={todayConsolidated.pendentes}
        selectedTurma={activeHeaderTurma}
        onClearTurmaFilter={() => setSelectedClass('TODAS')}
        onNavigateToPending={() => {
          if (activeHeaderTurma) {
            setPendingFilterTurma(activeHeaderTurma);
          }
          setShowPendingAuditModal(true);
        }}
        currentUser={currentUser}
        onLogout={handleLogout}
        connectionState={connectionState}
        onForceSync={handleForceSync}
        onOpenUserProfile={() => setShowUserProfileModal(true)}
        pendingFeedbacksCount={pendingFeedbacksCount}
        notifications={userNotifications.filter((n) => n.type !== 'ia_alerta')}
        onDismissNotification={handleDismissUserNotification}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-5">

        {/* Banner de Orientações e Feedbacks Pedagógicos Pendentes de Assinatura */}
        {pendingFeedbacksCount > 0 && (
          <div className="bg-gradient-to-r from-rose-600 via-rose-500 to-amber-600 text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-rose-400/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex items-start space-x-3.5">
              <div className="p-2.5 bg-white/20 rounded-xl shrink-0 mt-0.5 shadow-inner">
                <HeartHandshake className="w-6 h-6 text-white" />
              </div>
              <div>
                <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                  <span className="text-[10px] font-black uppercase tracking-wider bg-white/30 text-white px-2.5 py-0.5 rounded-full border border-white/20">
                    🔴 PENDENTE DE ASSINATURA
                  </span>
                  <span className="text-xs font-bold text-rose-100">
                    Atenção Colaboradora: {currentUser.name}
                  </span>
                </div>
                <h4 className="text-sm sm:text-base font-black text-white mt-1">
                  Você possui {pendingFeedbacksCount} {pendingFeedbacksCount === 1 ? 'orientação pedagógica cordial com ciência pendente' : 'orientações pedagógicas cordiais com ciência pendente'}.
                </h4>
                <p className="text-xs text-rose-100/95 mt-0.5">
                  Por favor, revise o checklist de compromissos no seu perfil e confirme sua assinatura digital.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowUserProfileModal(true)}
              className="px-5 py-2.5 rounded-xl text-xs font-black text-rose-900 bg-white hover:bg-rose-50 shadow-md hover:scale-[1.02] transition-all cursor-pointer flex items-center justify-center space-x-2 shrink-0 self-start sm:self-auto"
            >
              <HeartHandshake className="w-4 h-4 text-rose-600" />
              <span>Ver e Assinar Orientações ({pendingFeedbacksCount})</span>
            </button>
          </div>
        )}

        {/* Banner de Notificação e Lembrete Direto no App (user_notifications) */}
        <UserNotificationBanner
          currentUser={currentUser}
          notifications={userNotifications.filter((n) => n.type !== 'ia_alerta')}
          onDismissNotification={handleDismissUserNotification}
          onNavigateToTab={(tab) => setActiveTab(tab as TabType)}
        />

        {/* Modal de Leitura e Aceite de Feedback Pedagógico Cordial (CNV) para a Monitora */}
        <PedagogicalFeedbackModal currentUser={currentUser} />

        {/* Global Departure Alert Banner (Alerta de Saída Antecipada visível em qualquer aba) */}
        <DepartureAlertBanner
          alerts={activeDepartureAlerts}
          onDismiss={(alertId) =>
            setActiveDepartureAlerts((prev) => prev.filter((a) => a.id !== alertId))
          }
          onDismissAll={() => setActiveDepartureAlerts([])}
        />

        {/* Fallback quando o usuário não possui nenhuma aba liberada */}
        {getUserAllowedTabs(currentUser).length === 0 && (
          <div className="bg-white rounded-3xl p-8 sm:p-12 text-center max-w-lg mx-auto border border-slate-200 shadow-sm space-y-4 my-8">
            <div className="w-16 h-16 bg-amber-100 text-amber-600 rounded-2xl flex items-center justify-center mx-auto">
              <Lock className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-black text-slate-800">Nenhuma aba liberada</h3>
            <p className="text-sm text-slate-500 leading-relaxed">
              Nenhuma aba liberada para seu usuário. Entre em contato com a coordenação.
            </p>
          </div>
        )}

        {/* Fallback quando o usuário tenta acessar uma aba não permitida */}
        {getUserAllowedTabs(currentUser).length > 0 && !isTabAllowed(activeTab, currentUser) && (
          <div className="bg-white rounded-3xl p-8 sm:p-10 text-center max-w-lg mx-auto border border-slate-200 shadow-sm space-y-4 my-8">
            <div className="w-14 h-14 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-black text-slate-800">Acesso Restrito</h3>
            <p className="text-sm text-slate-500 leading-relaxed">
              Você não possui permissão para acessar esta aba. Entre em contato com a coordenação.
            </p>
          </div>
        )}

        {/* Tab 1: Chamada de Frequência */}
        {activeTab === 'frequencia' && isTabAllowed('frequencia', currentUser) && (
          <AttendanceSheet
            students={students}
            records={records}
            turmas={turmas}
            activitiesList={activitiesList}
            schedules={schedules}
            holidays={holidays}
            currentWeek={currentWeek}
            selectedDate={selectedDate}
            currentUser={currentUser}
            selectedTurma={selectedClass}
            onSelectTurma={(newTurma) => {
              setSelectedClass(newTurma);
            }}
            onSelectDate={handleSelectDate}
            isLoadingStudents={!isInitialStudentsLoaded && students.length === 0}
            onSaveRecord={handleSaveRecord}
          />
        )}

        {/* Tab 2: Atividades do Momento */}
        {activeTab === 'momento' && isTabAllowed('momento', currentUser) && (
          <CurrentActivities
            students={students}
            records={records}
            turmas={turmas}
            activitiesList={activitiesList}
            schedules={schedules}
            holidays={holidays}
            currentWeek={currentWeek}
            selectedDate={selectedDate}
            currentUser={currentUser}
            users={users}
            quadroAtribuicoes={effectiveQuadroAtribuicoes}
            onSaveAtribuicao={handleSaveTurmaAtribuicao}
            onBatchSaveAtribuicoes={handleBatchSaveQuadroAtribuicoes}
            onUpdateUserPhone={handleUpdateUserPhone}
            onSaveRecord={handleSaveRecord}
            onBatchMarkPresent={handleBatchMarkPresent}
            onClearRecords={handleClearRecords}
            onNavigateToAttendance={handleNavigateToAttendance}
            todaySemanarioPlans={effectiveTodaySemanarioPlans}
          />
        )}

        {/* Tab 3: Semanário / Planejamento Pedagógico */}
        {activeTab === 'semanario' && isTabAllowed('semanario', currentUser) && (
          <SemanarioMain
            plans={semanarioPlans}
            turmas={turmas}
            students={students}
            users={users}
            currentUser={currentUser}
            currentWeek={currentWeek}
            activitiesList={activitiesList}
            schedules={schedules}
            quadroAtribuicoes={quadroAtribuicoes}
            onSavePlan={handleSaveSemanarioPlan}
            onDeletePlan={handleDeleteSemanarioPlan}
            onBatchSavePlans={handleBatchSaveSemanarioPlans}
            onSelectWeek={setCurrentWeek}
            onAddTurma={handleAddTurma}
          />
        )}

        {/* Tab 4: Alunos e Turmas */}
        {activeTab === 'alunos' && isTabAllowed('alunos', currentUser) && (
          <StudentManager
            students={students}
            records={records}
            turmas={turmas}
            activitiesList={activitiesList}
            schedules={schedules}
            semanarioPlans={semanarioPlans}
            currentWeek={currentWeek}
            currentUser={currentUser}
            onAddStudent={handleAddStudent}
            onBatchAddStudents={handleBatchAddStudents}
            onUpdateStudent={handleUpdateStudent}
            onDeleteStudent={handleDeleteStudent}
            onAddTurma={handleAddTurma}
            onDeleteTurma={handleDeleteTurma}
            onStudentsReplaced={(nextStudents) => {
              saveStudents(nextStudents);
              setStudents(nextStudents);
            }}
            selectedAnoLetivo={selectedAcademicYear}
            onSelectAnoLetivo={setSelectedAcademicYear}
          />
        )}

        {/* Tab: Gestão Financeira e Contratos */}
        {activeTab === 'financeiro' && isTabAllowed('financeiro', currentUser) && (
          <FinancialManagement
            students={students}
            currentUser={currentUser}
            turmas={turmas}
            users={users}
            pontoRecords={pontoRecords}
            pontoClosings={pontoClosings}
            holidays={holidays}
            attendanceRecords={records}
            schedules={schedules}
            semanarioPlans={semanarioPlans}
            onUpdateStudents={(updated) => setStudents(updated)}
          />
        )}

        {/* Tab 5: Relatório Semanal */}
        {activeTab === 'relatorio' && isTabAllowed('relatorio', currentUser) && (
          <WeeklyReport
            students={students}
            records={records}
            turmas={turmas}
            activitiesList={activitiesList}
            holidays={holidays}
            schedules={schedules}
            currentWeek={currentWeek}
            currentUser={currentUser}
            users={users}
            onDeleteTurma={handleDeleteTurma}
            onFinalizeCall={handleFinalizeAttendanceCall}
          />
        )}

        {/* Tab 6: Biblioteca de Semanas */}
        {activeTab === 'biblioteca' && isTabAllowed('biblioteca', currentUser) && (
          <WeeklyLibrary
            students={students}
            records={records}
            currentWeek={currentWeek}
            onSelectWeek={handleSelectWeekFromLibrary}
          />
        )}

        {/* Tab 7: Gerenciamento de Usuários */}
        {activeTab === 'usuarios' && isTabAllowed('usuarios', currentUser) && (
          <UserManagement
            currentUser={currentUser}
            users={users}
            activitiesList={activitiesList}
            turmas={turmas}
            schedules={schedules}
            holidays={holidays}
            onSaveUser={handleSaveUser}
            onDeleteUser={handleDeleteUser}
            onSaveActivity={handleSaveActivity}
            onDeleteActivity={handleDeleteActivity}
            onSaveScheduleBlock={handleSaveScheduleBlock}
            onDeleteScheduleBlock={handleDeleteScheduleBlock}
            onBatchSaveSchedules={handleBatchSaveSchedules}
            onSaveHoliday={handleSaveHoliday}
            onDeleteHoliday={handleDeleteHoliday}
            onBatchSaveHolidays={handleBatchSaveHolidays}
            onForceReloadUsers={handleForceReloadUsers}
          />
        )}

        {/* Tab 8: Livro Ponto & Folha de Frequência */}
        {activeTab === 'ponto' && isTabAllowed('ponto', currentUser) && (
          <LivroPonto
            currentUser={currentUser}
            users={users}
            holidays={holidays}
            pontoRecords={pontoRecords}
            pontoClosings={pontoClosings}
            attendanceRecords={records}
            schedules={schedules}
            onSavePontoRecord={handleSavePontoRecord}
            onBatchSavePontoRecords={handleBatchSavePontoRecords}
            onSavePontoClosing={handleSavePontoClosing}
            onSaveHoliday={handleSaveHoliday}
            onDeleteHoliday={handleDeleteHoliday}
            onBatchSaveHolidays={handleBatchSaveHolidays}
            onSaveUser={handleSaveUser}
          />
        )}

        {/* Tab 9: Cardápio e Culinária */}
        {activeTab === 'cardapio' && isTabAllowed('cardapio', currentUser) && (
          <CardapioCulinaria currentUser={currentUser} holidays={holidays} />
        )}

        {/* Tab 10: Manual de Orientações e Normas */}
        {activeTab === 'manual' && isTabAllowed('manual', currentUser) && (
          <ManualOrientacoes
            currentUser={currentUser}
            onOpenUserProfile={() => setShowUserProfileModal(true)}
            pendingFeedbacksCount={pendingFeedbacksCount}
          />
        )}

        {/* Tab 12: Transporte Escolar (Lazy Loading, Exclusivo Administrador/Coordenação) */}
        {activeTab === 'transporte' && isAdmin(currentUser) && (
          <React.Suspense
            fallback={
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-600">
                Carregando módulo Transporte Escolar...
              </div>
            }
          >
            <TransporteModule currentUser={currentUser} />
          </React.Suspense>
        )}
      </main>

      {/* Footer */}
      <Footer
        currentUser={currentUser}
        onLogout={handleLogout}
        connectionState={connectionState}
        onForceSync={handleForceSync}
        firebaseConnected={firebaseConnected}
        onOpenUserProfile={() => setShowUserProfileModal(true)}
      />

      {/* Modal de Perfil da Colaboradora (Meus Feedbacks e Orientações) */}
      {currentUser && (
        <UserProfileModal
          currentUser={currentUser}
          isOpen={showUserProfileModal}
          onClose={() => setShowUserProfileModal(false)}
        />
      )}

      {/* Modal de Auditoria de Alunos com Chamada Pendente */}
      {showPendingAuditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95">
            {/* Header */}
            <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xl">
                  <UserX className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white leading-tight">
                    Auditoria de Chamadas Pendentes
                  </h3>
                  <p className="text-xs text-slate-400">
                    {todayConsolidated.pendentes} alunos com presença prevista hoje sem chamada de Rotina em {formatDateBR(todayStr)} ({todayConsolidated.dayName})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPendingAuditModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Subheader Filters & Search */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pendingSearchTerm}
                  onChange={(e) => setPendingSearchTerm(e.target.value)}
                  placeholder="Buscar aluno pendente por nome..."
                  className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                />
              </div>
              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <span className="text-xs font-bold text-slate-600 shrink-0">Turma:</span>
                <select
                  value={pendingFilterTurma}
                  onChange={(e) => setPendingFilterTurma(e.target.value)}
                  className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 w-full sm:w-auto cursor-pointer"
                >
                  <option value="all">Todas as Turmas ({todayConsolidated.pendingStudents.length})</option>
                  {turmas.map((t, tIdx) => {
                    const countInTurma = todayConsolidated.pendingStudents.filter((s) => s.turma === t).length;
                    return (
                      <option key={`${t}-${tIdx}`} value={t}>
                        Turma {t} ({countInTurma})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Students List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 max-h-[50vh]">
              {filteredPendingStudents.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto mb-2 opacity-80" />
                  <p className="text-sm font-extrabold text-slate-700">Nenhum aluno pendente encontrado!</p>
                  <p className="text-xs text-slate-400 mt-0.5">Todos os alunos esperados hoje correspondentes ao filtro estão com chamada lançada.</p>
                </div>
              ) : (
                filteredPendingStudents.map((student) => (
                  <div
                    key={student.id}
                    className="p-3 bg-white border border-slate-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-amber-300 transition-colors"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center font-extrabold text-xs text-slate-700 shrink-0">
                        {student.name.charAt(0)}
                      </div>
                      <div>
                        <div className="flex items-center space-x-2">
                          <span className="text-xs font-bold text-slate-900">{student.name}</span>
                          <span className="text-[10px] font-extrabold px-2 py-0.2 bg-slate-100 text-slate-700 rounded-full border border-slate-200">
                            Turma {student.turma}
                          </span>
                          <span className="text-[10px] font-bold px-2 py-0.2 bg-indigo-50 text-indigo-700 rounded-full border border-indigo-200">
                            {formatDiasFrequencia(student.diasFrequencia)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Matrícula: #{student.id.slice(0, 6)} • Status: <span className="text-amber-600 font-bold">Pendente de Chamada</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center space-x-1.5 self-end sm:self-auto shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const dateObj = new Date(todayStr + 'T12:00:00');
                          const isoWeek = getISOWeekNumber(dateObj);
                          handleSaveRecord({
                            studentId: student.id,
                            turma: student.turma,
                            activity: 'Rotina',
                            date: todayStr,
                            weekNumber: currentWeek?.weekNumber || isoWeek.weekNumber,
                            year: currentWeek?.year || isoWeek.year,
                            status: 'presente',
                            observation: '',
                          });
                        }}
                        className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
                        title="Lançar Presença na Rotina"
                      >
                        Presente
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const dateObj = new Date(todayStr + 'T12:00:00');
                          const isoWeek = getISOWeekNumber(dateObj);
                          handleSaveRecord({
                            studentId: student.id,
                            turma: student.turma,
                            activity: 'Rotina',
                            date: todayStr,
                            weekNumber: currentWeek?.weekNumber || isoWeek.weekNumber,
                            year: currentWeek?.year || isoWeek.year,
                            status: 'falta',
                            observation: '',
                          });
                        }}
                        className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
                        title="Lançar Falta na Rotina"
                      >
                        Falta
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <div className="text-xs text-slate-500 font-medium">
                Fórmula de Auditoria: <span className="font-mono text-slate-700 font-bold">{todayConsolidated.presentes} Pres. + {todayConsolidated.faltas} Falt. + {todayConsolidated.justificados} Atest. + {todayConsolidated.pendentes} Pend. = {todayConsolidated.totalAtivos} Total</span>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (
                      window.confirm(
                        `Deseja encerrar a chamada de hoje e lançar Falta para os ${todayConsolidated.pendentes} alunos pendentes, consolidando o relatório no Firestore?`
                      )
                    ) {
                      await handleFinalizeAttendanceCall(todayStr);
                      setShowPendingAuditModal(false);
                    }
                  }}
                  className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-extrabold shadow-sm transition-colors cursor-pointer flex items-center space-x-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Encerrar Pendências ({todayConsolidated.pendentes})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPendingAuditModal(false);
                    setSelectedDate(todayStr);
                    setActiveTab('frequencia');
                  }}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm transition-colors cursor-pointer"
                >
                  Abrir Chamada Geral
                </button>
                <button
                  type="button"
                  onClick={() => setShowPendingAuditModal(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast visual para os 3 estágios graduais de saída antecipada */}
      {departureToastMessage && (
        <div
          className={`fixed top-5 right-5 z-50 flex items-start space-x-3 p-3.5 sm:p-4 text-white text-xs font-bold rounded-2xl shadow-2xl border backdrop-blur-md max-w-sm sm:max-w-md animate-in fade-in slide-in-from-top-4 duration-300 ${
            departureToastMessage.stage === '0m'
              ? 'bg-rose-600/95 border-rose-300 ring-2 ring-rose-400/50 shadow-rose-950/40'
              : departureToastMessage.stage === '5m'
              ? 'bg-orange-600/95 border-orange-300 shadow-orange-950/30'
              : 'bg-amber-600/95 border-amber-300 shadow-amber-950/30'
          }`}
        >
          <div className="p-2 bg-white/20 rounded-xl shrink-0 mt-0.5">
            {departureToastMessage.stage === '0m' ? (
              <AlertTriangle className="w-4 h-4 text-white animate-pulse" />
            ) : departureToastMessage.stage === '5m' ? (
              <Bell className="w-4 h-4 text-white animate-bounce" />
            ) : (
              <Clock className="w-4 h-4 text-white" />
            )}
          </div>
          <div className="space-y-0.5 flex-1 pr-1">
            <div className="text-xs font-black tracking-tight">{departureToastMessage.title}</div>
            <div className="text-[11px] text-white/95 font-medium leading-snug">{departureToastMessage.description}</div>
          </div>
          <button
            type="button"
            onClick={() => setDepartureToastMessage(null)}
            className="p-1 rounded-lg hover:bg-white/20 text-white/80 hover:text-white transition-colors cursor-pointer shrink-0"
            title="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Toast visual de desbloqueio do áudio pelo navegador */}
      {audioUnlockedToast && (
        <div className="fixed bottom-6 left-6 z-50 flex items-center space-x-2.5 px-4 py-3 bg-slate-900/95 backdrop-blur-md text-white text-xs font-bold rounded-2xl shadow-2xl border border-slate-700 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping shrink-0" />
          <span className="text-emerald-300">Áudio liberado:</span>
          <span className="text-slate-200">Alertas sonoros de chamada e saída ativos</span>
        </div>
      )}

      {/* Assistente Sofia — Exclusiva para Administrador */}
      {currentUser && isAdmin(currentUser) && (
        <SofiaAssistant
          students={students}
          records={records}
          currentUser={currentUser}
          selectedDate={selectedDate}
          selectedTurma={selectedClass}
          activeTab={activeTab}
          schedules={schedules}
          semanarioPlans={semanarioPlans}
          quadroAtribuicoes={effectiveQuadroAtribuicoes}
          users={users}
          holidays={holidays}
          activitiesList={activitiesList}
          pontoRecords={pontoRecords}
          activeTurmas={turmas}
          onSaveRecord={handleSaveRecord}
          onSavePontoRecord={handleSavePontoRecord}
          onNavigateTab={(tab) => setActiveTab(tab)}
          onSelectTurma={(turma) => setSelectedClass(turma)}
          onSelectDate={(date) => setSelectedDate(date)}
          sofiaAdminAlert={isAdmin(currentUser) ? sofiaAdminAlert : null}
          onDismissSofiaAdminAlert={handleDismissSofiaAdminAlert}
        />
      )}
    </div>
  );
}
