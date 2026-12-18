export type ActivityType = string;

export interface ActivityItem {
  id: string; // e.g. 'Natação', 'Xadrez'
  name: string;
  icon: string; // Lucide icon identifier name (fallback)
  customIconUrl?: string; // Base64 data URL (PNG, SVG, JPG) for custom icon
  description: string;
  descricao?: string; // Alias interoperável
  observacao?: string; // Alias interoperável
  detalhes?: string; // Alias interoperável
  defaultEquipment: string;
  requiresRollCall?: boolean; // true = Exige registro de presença na chamada; false = Atividade orientativa da Grade/Rotina
  isCustom?: boolean;
}

export type TurmaType = string;

export type AttendanceStatus =
  | 'presente'
  | 'falta'
  | 'sem_equipamento'
  | 'saida_antecipada';

export type AttendanceFilterStatus =
  | 'TODOS'
  | 'PRESENTE'
  | 'SEM_EQUIPAMENTO'
  | 'FALTA'
  | 'SAIDA_ANTECIPADA'
  | 'PENDENTE';

export type StudentStatus = 'ativo' | 'inativo' | 'cancelado';

export type ContractType = 'regular' | 'avulso';

export type PlanoContratualType =
  | 'Integral Semana (18:30h)'
  | 'Integral Especial - IV (4x 18:30h)'
  | 'Integral Especial - III (3x 18:30h)'
  | 'Integral Especial - II (2x 18:30h)'
  | 'Integral Especial - I (1x 18:30h)'
  | 'Integral Especial - V (5x 14:00h)'
  | 'Diária Integral'
  | 'Personalizado';

export interface PlanoContratualInfo {
  nome: PlanoContratualType;
  valorBase: number;
  horarioPadrao: string;
  descricao?: string;
}

export const PLANOS_CONTRATUAIS_2026: Record<
  PlanoContratualType,
  { valorBase: number; horarioPadrao: string; descricao?: string }
> = {
  'Integral Semana (18:30h)': {
    valorBase: 1120,
    horarioPadrao: '18:30h',
    descricao: '5 dias por semana até 18:30h (Tabela 2026)',
  },
  'Integral Especial - IV (4x 18:30h)': {
    valorBase: 990,
    horarioPadrao: '18:30h',
    descricao: '4 dias por semana até 18:30h (Tabela 2026)',
  },
  'Integral Especial - III (3x 18:30h)': {
    valorBase: 840,
    horarioPadrao: '18:30h',
    descricao: '3 dias por semana até 18:30h (Tabela 2026)',
  },
  'Integral Especial - II (2x 18:30h)': {
    valorBase: 600,
    horarioPadrao: '18:30h',
    descricao: '2 dias por semana até 18:30h (Tabela 2026)',
  },
  'Integral Especial - I (1x 18:30h)': {
    valorBase: 330,
    horarioPadrao: '18:30h',
    descricao: '1 dia por semana até 18:30h (Tabela 2026)',
  },
  'Integral Especial - V (5x 14:00h)': {
    valorBase: 730,
    horarioPadrao: '14:00h',
    descricao: '5 dias por semana até 14:00h (Tabela 2026)',
  },
  'Diária Integral': {
    valorBase: 110,
    horarioPadrao: '18:30h',
    descricao: 'Diária avulsa integral até 18:30h (Tabela 2026)',
  },
  'Personalizado': {
    valorBase: 0,
    horarioPadrao: '18:30h',
    descricao: 'Valor e horário negociados',
  },
};

export const PLANOS_CONTRATUAIS_2027: Record<
  PlanoContratualType,
  { valorBase: number; horarioPadrao: string; descricao?: string }
> = {
  'Integral Semana (18:30h)': {
    valorBase: 1250,
    horarioPadrao: '18:30h',
    descricao: '5 dias por semana até 18:30h (Tabela 2027)',
  },
  'Integral Especial - IV (4x 18:30h)': {
    valorBase: 1100,
    horarioPadrao: '18:30h',
    descricao: '4 dias por semana até 18:30h (Tabela 2027)',
  },
  'Integral Especial - III (3x 18:30h)': {
    valorBase: 935,
    horarioPadrao: '18:30h',
    descricao: '3 dias por semana até 18:30h (Tabela 2027)',
  },
  'Integral Especial - II (2x 18:30h)': {
    valorBase: 670,
    horarioPadrao: '18:30h',
    descricao: '2 dias por semana até 18:30h (Tabela 2027)',
  },
  'Integral Especial - I (1x 18:30h)': {
    valorBase: 365,
    horarioPadrao: '18:30h',
    descricao: '1 dia por semana até 18:30h (Tabela 2027)',
  },
  'Integral Especial - V (5x 14:00h)': {
    valorBase: 810,
    horarioPadrao: '14:00h',
    descricao: '5 dias por semana até 14:00h (Tabela 2027)',
  },
  'Diária Integral': {
    valorBase: 120,
    horarioPadrao: '18:30h',
    descricao: 'Diária avulsa integral até 18:30h (Tabela 2027)',
  },
  'Personalizado': {
    valorBase: 0,
    horarioPadrao: '18:30h',
    descricao: 'Valor e horário negociados',
  },
};

export const TABELAS_PLANOS_POR_ANO: Record<
  number,
  Record<PlanoContratualType, { valorBase: number; horarioPadrao: string; descricao?: string }>
> = {
  2026: PLANOS_CONTRATUAIS_2026,
  2027: PLANOS_CONTRATUAIS_2027,
};

/**
 * Retorna a Tabela Oficial de Planos Contratuais de acordo com o Ano Letivo especificado.
 * Padrão: 2026 (R$ 1.120,00 para Integral Semana) / 2027 (R$ 1.250,00 para Integral Semana).
 */
export function getTabelaPlanosPorAno(
  ano?: number | string
): Record<PlanoContratualType, { valorBase: number; horarioPadrao: string; descricao?: string }> {
  const yearKey = ano ? Number(ano) : 2026;
  if (yearKey === 2027) {
    return PLANOS_CONTRATUAIS_2027;
  }
  return PLANOS_CONTRATUAIS_2026;
}

// Fallback padrão para compatibilidade de módulos
export const PLANOS_CONTRATUAIS_TABELA = PLANOS_CONTRATUAIS_2026;

export interface Student {
  id: string;
  matricula?: string; // Código/RA numérico de matrícula do aluno (ex: '2026123' ou 'st-178...')
  name: string;
  turma: TurmaType;
  activities: ActivityType[]; // Extracurricular activities student is enrolled in
  modalidadesEspeciais?: string[]; // Modalidades paralelas especiais (ex: ['Reforço'])
  specialties?: string[]; // Modalidades paralelas especiais (alias de compatibilidade)
  dataNascimento?: string; // Data de nascimento do aluno (DD/MM/AAAA ou AAAA-MM-DD)
  birthDate?: string; // Data de nascimento (alias de compatibilidade)
  reforcoStartDate?: string; // Data de início do Reforço Escolar (YYYY-MM-DD)
  reforcoEndDate?: string; // Data final do Reforço Escolar (YYYY-MM-DD)
  tipoContrato?: ContractType; // 'regular' | 'avulso' (padrão: 'regular')
  dataInicioContrato?: string; // Data de início do contrato avulso/temporário (YYYY-MM-DD)
  dataTerminoContrato?: string; // Data de término do contrato avulso/temporário (YYYY-MM-DD)
  diasContratados?: DayOfWeek[]; // Dias da semana contratados (ex: Segunda a Sexta)
  diasFrequencia?: DayOfWeek[]; // Dias da semana em que o aluno frequenta o Integral (ex: ['segunda', 'quarta', 'sexta'])
  horariosSaida?: Partial<Record<DayOfWeek, string>>; // Horário de saída por dia da semana (ex: { segunda: '17:00', terca: '18:00' })
  horarioSaida?: string; // Horário de saída fixo/padrão único (para compatibilidade)
  status?: StudentStatus; // 'ativo' | 'inativo' | 'cancelado' (padrão: 'ativo')
  statusMatricula?: StudentStatus; // Alias de compatibilidade com sistemas legados/importações
  inactivationDate?: string; // Data da inativação/cancelamento (YYYY-MM-DD)
  inactivationReason?: string; // Motivo opcional da inativação/cancelamento (ex: 'Contrato Concluído')
  anoLetivo?: number; // Ano letivo da matrícula (padrão: 2026)
  tipoSaida?: 'PAIS' | 'TRANSPORTE_ESCOLAR'; // Logística de deslocamento/saída (padrão: 'PAIS')
  nomeCondutor?: string; // Nome do Condutor / Tio(a) do Transporte Escolar
  notes?: string;
  // Estrutura Financeira dos Planos Contratuais (Válida para 2026 e 2027)
  planoContratual?: PlanoContratualType;
  horarioPermanenciaLimite?: string; // ex: '18:30h' ou '14:00h'
  valorPlanoBase?: number; // Valor de tabela oficial do plano
  descontoBolsa?: number; // Valor em R$ de desconto concedido/bolsa
  valorMensalidadeFinal?: number; // Cálculo automático: Math.max(0, (valorPlanoBase || 0) - (descontoBolsa || 0))
  valorModalidadesExtras?: number; // Valor financeiro incremental de oficinas extras (ex: 0 quando zerado)
  oficinasExtras?: number; // Alias de compatibilidade
  valorOficinas?: number; // Alias de compatibilidade
  valorExtras?: number; // Alias de compatibilidade
  diasExtrasAvulsos?: ExtraDayRecord[]; // Dias Extras Avulsos pontuais (não alteram o plano mensal nem a grade fixa)
  trocasDias?: DaySwapRecord[]; // Trocas / permutas pontuais de dia (sem cobrança adicional e sem alterar a grade fixa)
  origemImportacao?: string; // ex: 'E1_BATCH' | 'MANUAL_BATCH'
  importBatchId?: string; // ID único do lote de importação para auditoria e reversão
  importedAt?: string; // Timestamp ISO da importação
  updatedAt?: string; // Data/hora da última atualização
}

export type ExtraDayStatus = 'ativo' | 'cancelado';

export interface ExtraDayRecord {
  id: string;
  studentId: string;
  studentName: string;
  turma: TurmaType | string;
  anoLetivo: number;
  monthKey: string; // 'YYYY-MM'
  date: string; // 'YYYY-MM-DD'
  horarioSaida: string; // ex: '18:30'
  valorDiaria: number;
  observacao?: string;
  planoMensalAtual?: string;
  statusPagamento: 'PENDENTE' | 'EM_DIA';
  formaPagamento?: string;
  dataPagamento?: string;
  status: ExtraDayStatus;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type DaySwapStatus = 'ativo' | 'cancelado';

export interface DaySwapRecord {
  id: string;
  studentId: string;
  studentName: string;
  turma: TurmaType | string;
  anoLetivo: number;
  dataOrigem: string; // 'YYYY-MM-DD' (dia contratado que o aluno não virá)
  dataDestino: string; // 'YYYY-MM-DD' (dia fora da grade em que o aluno virá no lugar)
  horarioSaida: string; // ex: '18:30'
  observacao?: string;
  status: DaySwapStatus;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AttendanceRecord {
  id: string; // e.g. "studentId_activity_date"
  studentId: string;
  activity: ActivityType;
  turma: TurmaType;
  date: string; // ISO date string "YYYY-MM-DD"
  weekNumber: number;
  year: number;
  status: AttendanceStatus;
  exitTime?: string; // e.g., "15:30" for saida_antecipada
  checkoutConfirmed?: boolean; // Confirmação de baixa/entrega do aluno pela recepção ou monitora
  equipmentMissingDetails?: string; // e.g., "Sem maiô/sunga", "Esqueceu a flauta", "Sem kimono"
  observation?: string; // General notes e.g., "Atestado de 2 dias"
  instructorId?: string; // ID do professor/instrutor responsável logado
  instructorName?: string; // Nome do professor/instrutor responsável logado
  timeSlot?: string; // Bloco/Horário da aula (ex: "13:30 - 14:20")
  tipo?: string; // Modalidade/Tipo da chamada no banco (ex: "ROTINA")
  rawStatus?: string; // Status bruto original do documento (ex: "CONCLUIDO")
  confirmadoNoBloco?: boolean; // Auditoria: true quando o monitor salvou/confirmou a chamada no horário do bloco
  confirmedAt?: string; // Carimbo de data/hora da confirmação do bloco
  createdAt: string;
}

export interface WeekInfo {
  year: number;
  weekNumber: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  label: string; // e.g., "Semana 32 (03/08/2026 a 07/08/2026)"
}

export type DayOfWeek = 'segunda' | 'terca' | 'quarta' | 'quinta' | 'sexta';

export interface ScheduleBlock {
  id: string;
  turma: TurmaType;
  dayOfWeek: DayOfWeek;
  startTime: string; // e.g. "13:30"
  endTime: string;   // e.g. "14:20"
  horaInicio?: string; // Limite de início estrito HH:mm (alias interoperável)
  horaFim?: string;    // Limite de fim estrito HH:mm (alias interoperável)
  activityId: ActivityType; // Refers to an ActivityItem (e.g. "Rotina", "Natação", "Almoço", etc.)
  nome?: string; // Nome da atividade / proposta
  descricao?: string; // Detalhamento da atividade / descrição pedagógica
  observacao?: string; // Observações ou orientações
  detalhes?: string; // Detalhes da atividade
  location?: string; // e.g. "Piscina", "Refeitório", "Sala de Leitura"
  guidelines?: string; // Orientações para a Monitora/Professor
  createdAt?: string;
  updatedAt?: string;
}

export type UserRole = 'coordenador' | 'professor' | 'auxiliar' | 'nutricionista';

export type TabType =
  | 'momento'
  | 'frequencia'
  | 'semanario'
  | 'ponto'
  | 'cardapio'
  | 'alunos'
  | 'financeiro'
  | 'relatorio'
  | 'biblioteca'
  | 'usuarios'
  | 'manual'
  | 'transporte';

export interface AppTabOption {
  id: TabType;
  label: string;
  description?: string;
}

export const AVAILABLE_APP_TABS: AppTabOption[] = [
  { id: 'momento', label: 'Atividades do Momento', description: 'Painel ao vivo das atividades em andamento' },
  { id: 'frequencia', label: 'Chamada de Frequência', description: 'Lançamento de presença, faltas e saídas' },
  { id: 'semanario', label: 'Semanário / Planejamento', description: 'Planejamento pedagógico semanal de atividades' },
  { id: 'ponto', label: 'Livro Ponto', description: 'Registro de ponto eletrônico e folha de frequência' },
  { id: 'cardapio', label: 'Cardápio e Culinária', description: 'Cardápio semanal e oficina de receitas' },
  { id: 'alunos', label: 'Alunos e Turmas', description: 'Cadastro e gestão de alunos e turmas' },
  { id: 'financeiro', label: 'Financeiro', description: 'Gestão Financeira, Contratos e Mensalidades do Integral' },
  { id: 'relatorio', label: 'Relatório Semanal', description: 'Relatório analítico semanal de frequência' },
  { id: 'biblioteca', label: 'Biblioteca de Semanas', description: 'Histórico consolidado de semanas anteriores' },
  { id: 'usuarios', label: 'Gerenciamento de Usuários', description: 'Administração de colaboradores e permissões' },
  { id: 'manual', label: 'Manual e Normas', description: 'Orientações, normas internas e guia de abordagem sensível' },
];

export const ALL_APP_TAB_IDS: TabType[] = AVAILABLE_APP_TABS.map((t) => t.id);

// ---------------------------------------------------------------------------
// GESTÃO FINANCEIRA E CONTRATOS DO INTEGRAL
// ---------------------------------------------------------------------------
export type FinancialPlanHour = 'PARCIAL_4H' | 'INTEGRAL_8H' | 'EXTENDIDO_12H' | 'CUSTOMIZADO';

export type FinancialPaymentStatus = 'EM_DIA' | 'PENDENTE' | 'EM_ATRASO' | 'ISENTO';

export interface StudentFinancialProfile {
  id?: string; // id composto: `${anoLetivo}_${studentId}`
  studentId: string;
  studentName?: string;
  turma?: string;
  anoLetivo: number; // 2026 ou 2027
  planoHora: FinancialPlanHour;
  valorMensalidadeBase: number;
  valorModalidadesExtras: number; // soma dos valores das oficinas extras (Natação, Balé, Judô, etc.)
  oficinasExtras?: number; // Alias de compatibilidade
  valorOficinas?: number; // Alias de compatibilidade
  valorExtras?: number; // Alias de compatibilidade
  descontoPercentual: number;
  valorTotalMensal: number; // (base + extras) * (1 - desconto/100)
  diaVencimento: number; // ex: 5 ou 10
  statusPagamento: FinancialPaymentStatus;
  mesReferencia?: string; // ex: "2026-08"
  dataUltimoPagamento?: string; // YYYY-MM-DD
  observacoes?: string;
  formaPagamentoPadrao?: string; // 'Boleto' | 'PIX' | 'Cartão' | 'Transferência'
  studentStatus?: StudentStatus; // 'ativo' | 'inativo' | 'cancelado'
  planoContratual?: string; // Nome do plano contratual oficial
  descontoBolsa?: number; // Valor em R$ de bolsa concedida
  updatedAt?: string;
  updatedBy?: string;
}

export interface FinancialMetricSummary {
  receitaPrevistaMensal: number;
  receitaConfirmada: number;
  totalEmAtraso: number;
  taxaAdimplencia: number;
  totalContratos: number;
  totalEmDia: number;
  totalPendentes: number;
  totalAtrasados: number;
  totalIsentos: number;
  // Métricas de Saídas e Fluxo de Caixa
  totalDespesasMes: number;
  totalDespesasPagas: number;
  totalDespesasPendentes: number;
  saldoLiquidoOperacional: number; // Receitas (Confirmadas) - Total Despesas
  // Métricas Dinâmicas dos Planos Contratuais dos Alunos
  faturamentoBrutoReal: number; // Soma dos planos base + extras sem desconto
  totalDescontoBolsas: number; // Soma de bolsas e descontos concedidos
  totalAlunosPagantes: number; // Alunos pagantes ativos (valor liquido > 0)
  ticketMedioPorAluno: number; // Receita líquida / total de alunos pagantes
  // Métricas de Custos Operacionais Reais e DRE
  custoFolhaReal?: number; // Custo total com Folha de Pagamento fracionada por cargo (Livro Ponto)
  custoAlimentacaoReal?: number; // Custo com Alimentação Escolar & Refeições (Cardápio)
  custoCulinariaReal?: number; // Custo com Oficinas de Culinária & Insumos (Cardápio / Semanário)
  custoOutrasCategoriasReal?: number; // Soma das despesas em categorias personalizadas criadas manualmente
  custosPorCategoria?: Array<{
    categoria: string;
    label: string;
    shortLabel?: string;
    valor: number;
    isAutoGenerated: boolean;
    origemModulo?: string;
    origemAbaLabel?: string;
  }>;
  totalCustosOperacionaisReais?: number; // Soma de todos os custos operacionais (sincronizados + manuais)
  resultadoOperacionalLiquidoReal?: number; // Receita Líquida dos Alunos - Total Custos Operacionais
  margemOperacionalLiquida?: number; // % sobre a Receita Líquida
  // Diárias Avulsas / Dias Extras Avulsos pontuais
  receitaDiariasAvulsas?: number;
  receitaDiariasAvulsasConfirmadas?: number;
  totalDiariasAvulsas?: number;
}

export type ExpenseCategory = string;

export type CustomCategoryColor =
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'sky'
  | 'purple'
  | 'orange'
  | 'teal'
  | 'slate';

export interface CustomExpenseCategory {
  id: string; // ex: 'custom_manutencao'
  label: string; // ex: 'Manutenção'
  shortLabel?: string;
  colorTheme: CustomCategoryColor;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export type ExpenseStatus = 'PAGO' | 'PENDENTE';

export interface FinancialExpense {
  id: string;
  anoLetivo: number; // 2026 ou 2027
  categoria: ExpenseCategory;
  categoriaLabel?: string; // Rótulo legível persistido para categorias dinâmicas/personalizadas
  subcategoriaCargo?: string; // Para folha fracionada por cargo (Coordenação, Monitoria, etc.)
  descricao: string;
  valor: number;
  dataVencimento: string; // YYYY-MM-DD
  dataPagamento?: string; // YYYY-MM-DD
  status: ExpenseStatus;
  formaPagamento: string;
  fornecedorOuBeneficiario?: string;
  fornecedor?: string;
  observacoes?: string;
  comprovanteRef?: string;
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
  isAutoGenerated?: boolean;
  origemModulo?:
    | 'FOLHA_PONTO'
    | 'CARDAPIO_REFEICOES'
    | 'CULINARIA_OFICINAS'
    | 'SEMANARIO_CULINARIA'
    | 'OFICINAS_EXTRAS'
    | 'MANUAL';
  origemAbaLabel?: string; // Nome da aba de origem exibido no badge ⚡ Automático
  autoSyncKey?: string;
  competenciaMonthKey?: string; // ex: '2026-08'
}

export type RegimeTrabalho = 'mensalista' | 'professor_horista' | 'prestador_aula_efetiva';

export type HolidayType = 'feriado' | 'recesso';

export interface HolidayItem {
  id: string; // e.g. "hol_2026-09-07" or timestamp
  ano?: number; // Explicit academic/calendar year (e.g. 2026 or 2027)
  date: string; // ISO date string "YYYY-MM-DD" (start date)
  endDate?: string; // Optional ISO date string "YYYY-MM-DD" (for ranges/vacations)
  name: string; // e.g. "Independência do Brasil", "Férias Escolares de Julho"
  type: HolidayType;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type PontoStatus =
  | 'normal'
  | 'falta_injustificada'
  | 'falta_justificada'
  | 'atestado'
  | 'feriado'
  | 'recesso'
  | 'compensado'
  | 'sabado'
  | 'domingo'
  | 'pre_admissao'
  | 'nao_admitido'
  | 'falta_nao_abonada'
  | 'Falta Não Abonada (Descontar 1 Diária)';

export type WorkShiftType = 'continua_6h' | 'padrao_8h' | 'personalizada';

export interface WorkLocation {
  id: string; // ex: 'sede', 'academia_fit', 'ext_quadra_esportiva_a1b2'
  name: string; // ex: 'Colégio Crescer (Sede - Rua Itatiba)', 'Academia / Externo'
  address: string; // ex: 'Rua Itatiba, 1427'
  latitude: number;
  longitude: number;
  radiusMeters: number; // Tolerância estrita (padrão: 100m)
  description?: string;
  isCustom?: boolean; // Indica se é um local externo dinâmico cadastrado
}

export interface PontoRecord {
  id: string; // e.g. "userId_YYYY-MM-DD"
  userId: string;
  userName?: string;
  date: string; // ISO date string "YYYY-MM-DD"
  monthKey: string; // "YYYY-MM", e.g. "2026-08"
  dayNumber: number; // 1 to 31
  entry1?: string; // e.g. "11:40"
  exit1?: string; // e.g. ""
  entry2?: string; // e.g. ""
  exit2?: string; // e.g. "17:40"
  entrada_1?: string; // Alias interoperável para Entrada 1
  saida_1?: string; // Alias interoperável para Saída 1
  entrada_2?: string; // Alias interoperável para Entrada 2
  saida_2?: string; // Alias interoperável para Saída 2
  status: PontoStatus;
  manualOverride?: boolean;
  note?: string;
  extraMinutes?: number;
  missingMinutes?: number;
  // Auditoria de Validação por Wi-Fi Institucional / Rede
  wifiValidated?: boolean;
  networkName?: string; // ex: 'Wi-Fi Colégio Crescer'
  clientIp?: string;
  // Auditoria de Geofencing (legado / compatibilidade)
  latitude?: number;
  longitude?: number;
  distanceMeters?: number;
  geofenceValidated?: boolean;
  locationId?: string; // ex: 'sede', 'academia_fit'
  locationName?: string; // ex: 'Colégio Crescer (Sede - Rua Itatiba)', 'Academia Fit'
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PontoMonthClosing {
  id: string; // e.g. "userId_YYYY-MM"
  userId: string;
  userName: string;
  userCargo: string;
  monthKey: string; // "YYYY-MM"
  year: number;
  month: number; // 1-12
  baseSalary: number; // default R$ 1200
  regimeTrabalho?: RegimeTrabalho; // 'mensalista' (220h) | 'professor_horista' (Aulas Dadas)
  valorHoraAula?: number; // Valor da Hora-Aula (R$) obrigatório para Professor Horista
  duracaoAulaMinutos?: number; // Duração de cada aula em minutos (padrão: 50min)
  totalAulas?: number; // Total de aulas reais dadas apuradas no mês (N)
  salarioAulas?: number; // N * valorHoraAula
  horaAtividade?: number; // salarioAulas * 0.05 (5%)
  dsr?: number; // (salarioAulas + horaAtividade) / 6 (1/6)
  divisorDays?: number; // legacy divisor (30 dias)
  divisorHours?: number; // Divisor mensal contratual (padrão 220h)
  hourlyRate?: number; // Valor unitário da hora apurada
  ajudaDeCusto?: number; // Ajuda de Custo mensal não indenizatória (padrão R$ 150,00)
  extraHoursRateMultiplier?: number; // Multiplicador de horas extras (padrão 1.5 - adicional 50%)
  contractDailyHours: number; // default 8.8 (Jornada Padrão) ou 6 (Contínua)
  contractDailyMinutes?: number; // e.g. 528 (8h 48min)
  contractDailyHoursFormatted?: string; // e.g. "8h 48min"
  contractSchedule: string; // default "11:40 - 17:40"
  workShiftType?: WorkShiftType;
  companyName: string; // default "GADAL - Gestão e Apoio"
  institutionName: string; // default "Instituto Educacional Crescer"
  pixKey?: string;
  startDate?: string; // Data de Início / Admissão (YYYY-MM-DD)
  dataAdmissao?: string; // Alias legado compatível para data de admissão / início de contrato (YYYY-MM-DD)
  unjustifiedAbsencesCount: number;
  unjustifiedAbsencesDiscount: number;
  missingMinutesTotal?: number;
  missingHoursDiscount?: number;
  extraMinutesTotal: number;
  extraHoursAmount: number;
  extraMinutes50Total?: number;
  extraHours50Amount?: number;
  extraMinutes100Total?: number;
  extraHours100Amount?: number;
  restDaysWorkedCount?: number;
  manualAddition: number;
  manualAdditionNote?: string;
  manualDiscount: number;
  manualDiscountNote?: string;
  netTotal: number;
  isClosed: boolean;
  closedAt?: string;
  closedBy?: string;
  unlockedAt?: string;
  unlockedBy?: string;
  auditHistory?: Array<{
    action: 'travar' | 'destravar' | 'editar' | 'assinar';
    performedBy: string;
    performedAt: string;
    note?: string;
  }>;
  signedDigitally: boolean;
  signedAt?: string;
  signedBy?: string;
  digitalSignatureHash?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type UserStatus = 'ATIVO' | 'INATIVO' | 'DESLIGADO' | 'ativo' | 'inativo' | 'desligado';

export interface UserProfile {
  id: string;
  uid?: string; // UID alias para compatibilidade com Firebase Auth
  name: string;
  email: string;
  phone?: string; // Telefone / WhatsApp (ex: 19999999999 ou (19) 99999-9999)
  role: UserRole;
  cargoLabel: string;
  avatarColor?: string;
  birthDate?: string; // YYYY-MM-DD or DD/MM/YYYY
  pin?: string;
  status?: UserStatus; // 'ATIVO' | 'INATIVO' | 'DESLIGADO' (padrão: 'ATIVO')
  startDate?: string; // Data de Início / Admissão (YYYY-MM-DD)
  dataAdmissao?: string; // Alias legado compatível para data de admissão / início de contrato (YYYY-MM-DD)
  dataDesligamento?: string; // Data do desligamento/inativação (YYYY-MM-DD)
  motivoDesligamento?: string; // Motivo opcional do desligamento/inativação
  assignedActivities?: ActivityType[]; // Extracurricular activities assigned to this user
  specialtyActivity?: ActivityType; // Legacy or primary specialty activity
  assignedTurmas?: string[]; // Turmas assigned to this user (optional)
  allowedClassIds?: string[]; // List of class IDs/names allowed for this teacher/monitor
  allowedTabs?: TabType[]; // Abas do app liberadas para o usuário (momento, frequencia, etc.)
  canManageStudents?: boolean;
  canMarkAttendance?: boolean;
  pixKey?: string; // Chave PIX (CPF, Telefone, E-mail ou Aleatória)
  contractSchedule?: string; // Horário contratual (ex: "11:40 - 17:40" ou "07:30 - 11:30 / 13:00 - 17:42")
  horarioInicio?: string; // Horário de início do contrato (ex: "13:00" ou "11:40")
  horarioFim?: string; // Horário de fim do contrato (ex: "17:30" ou "17:40")
  contractDailyHours?: number; // Horas diárias contratuais em decimal (ex: 8.7 ou 6)
  contractDailyMinutes?: number; // Horas diárias em minutos totais exatos (ex: 522)
  contractDailyHoursFormatted?: string; // Formato amigável (ex: "8h 42min" ou "6h 00min")
  baseSalary?: number; // Bolsa Auxílio Base (ex: 1200)
  regimeTrabalho?: RegimeTrabalho; // 'mensalista' (220h) | 'professor_horista' (Aulas Dadas)
  regimeContratual?: string; // Regime contratual (ex: 'Prof. Horista', 'CLT', 'mensalista')
  valorHoraAula?: number; // Valor da Hora-Aula (R$) obrigatório para Professor Horista
  duracaoAulaMinutos?: number; // Duração padrão de cada aula em minutos (padrão: 50min)
  hourlyRate?: number; // Valor da hora contratual (ex: baseSalary / 220)
  contractDivisorHours?: number; // Divisor contratual em horas (padrão: 220h)
  ajudaDeCusto?: number; // Valor fixo mensal da Ajuda de Custo (padrão R$ 150,00)
  company?: string; // Empresa conveniada (ex: "GADAL - Gestão e Apoio")
  empresa?: string; // Alias para company / Empresa conveniada
  workShiftType?: 'continua_6h' | 'padrao_8h' | 'personalizada'; // Tipo de jornada (Contínua 6h sem almoço vs Padrão 8h+ com almoço)
  allowedLocations?: string[]; // IDs dos locais de trabalho autorizados para geofencing (ex: ['sede', 'academia_fit']). Padrão: ['sede']
  customLocations?: WorkLocation[]; // Locais externos de trabalho dinâmicos autorizados para o colaborador
  diasGradeAutorizados?: DayOfWeek[]; // Dias autorizados na escala contratual (ex: ['segunda', 'terca'])
  tetoSemanalAulas?: number; // Teto limite máximo semanal de aulas contratadas (ex: 8)
  updatedAt?: string;
}

export type User = UserProfile;

export interface MealDailyEntry {
  date: string; // YYYY-MM-DD
  dayNumber: number; // 1-31
  dayOfWeek: DayOfWeek | 'sabado' | 'domingo';
  dayLabel: string; // "Segunda-feira"
  isSchoolDay: boolean;
  holidayName?: string;
  totalEsperados?: number; // Total dinâmico de alunos esperados (Presenças + Faltas + Atestados + Pendentes)
  presentes?: number; // Presenças da chamada oficial
  faltas?: number; // Faltas registradas na rotina
  atestados?: number; // Atestados médicos / saúde
  pendentes?: number; // Alunos pendentes de registro
  systemCount: number; // Alunos presentes calculados automaticamente pela chamada
  manualCount: number; // Quantidade de alunos (editável pelo financeiro)
  editableStudents?: number; // Campo ALUNOS EDITÁVEL (alias direto e canônico de manualCount)
  isManualOverride?: boolean; // Se o valor foi alterado manualmente pelo usuário
  lastCalculatedMealsCount?: number; // Último snapshot de refeições calculado da chamada concluída
  isReopenedCall?: boolean; // Se a chamada de um dia passado foi reaberta ou está pendente (preserva último snapshot)
  unitPrice: number; // Valor unitário da refeição (editável, ex: 9.00)
  total: number; // manualCount * unitPrice
  notes?: string;
}

export interface MealReportGlobalSettings {
  id?: string;
  unitPrice: number;
  providerName: string;
  responsibleCoordinator?: string;
  coordinatorRole?: string;
  responsibleFinancial?: string;
  financialRole?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface MealReportConfig {
  id: string; // "YYYY-MM"
  monthKey: string; // "YYYY-MM"
  year: number;
  month: number;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  defaultUnitPrice: number; // ex: 9.00
  entries: Record<
    string,
    {
      manualCount?: number;
      editableStudents?: number;
      unitPrice?: number;
      notes?: string;
      isManualOverride?: boolean;
      lastCalculatedMealsCount?: number;
      isReopenedCall?: boolean;
      updatedAt?: string;
    }
  >;
  contractCompany?: string; // ex: "Cantina & Nutrição Escolar"
  providerName?: string; // ex: "Cantina & Nutrição Escolar"
  responsibleCoordinator?: string;
  coordinatorRole?: string;
  responsibleFinancial?: string;
  financialRole?: string;
  generalNotes?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type SemanarioCategory = string;

export type SemanarioStatus = 'realizada' | 'pendente' | 'substituida';

export interface SemanarioPlan {
  id: string; // e.g. "plan_2026_w35_1ano_azul_seg_1"
  turma: TurmaType; // Uma das turmas oficiais do cadastro escolar
  weekNumber: number;
  year: number;
  date: string; // YYYY-MM-DD
  dayOfWeek: DayOfWeek;
  timeSlot?: string; // e.g. "13:30 - 14:30"
  horaInicio?: string; // Limite de início estrito HH:mm (alias interoperável)
  horaFim?: string;    // Limite de fim estrito HH:mm (alias interoperável)
  weekTheme?: string; // Tema da Semana (ex: "Perdoar como Jesus nos ensinou")
  category: string; // Categoria / Prefixo pedagógico oficial (ex: "Artes")
  title: string; // Nome da Atividade / Proposta (ex: "Crescendo com Jesus")
  nome?: string; // Alias para title / Nome da atividade
  descricao?: string; // Alias para development / descrição detalhada
  observacao?: string; // Alias para notes / observações pedagógicas
  detalhes?: string; // Alias para detalhes adicionais
  adiResponsible?: string; // ADI Responsável (ex: "Patrícia")
  monitors?: string; // Monitora(s) (ex: "Sthefany e Márcia")
  objectives?: string; // Objetivos de Aprendizagem & BNCC
  development: string; // Descrição / Passo a passo detalhado da proposta
  materials?: string; // Recursos e materiais necessários
  custoInsumos?: number; // Custo opcional de insumos/materiais da aula prática (R$)
  teacherName?: string; // Legacy/fallback: Monitora ou Professora responsável
  instructorId?: string; // ID do professor/instrutor responsável logado
  instructorName?: string; // Nome do professor/instrutor responsável logado
  status: SemanarioStatus; // 'realizada' | 'pendente' | 'substituida'
  substitutionReason?: string; // Motivo da substituição (quando status === 'substituida')
  photos?: string[]; // URLs ou Base64 das fotos/mídias anexas
  notes?: string; // Observações gerais
  turno?: 'manha' | 'tarde'; // Turno da atividade (especialmente no Curso de Férias: Manhã ou Tarde)
  isCursoFerias?: boolean; // Indica atividade pertencente ao Modo Curso de Férias (13/01 a 29/01/2027)
  createdAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Interface do Quadro de Atribuições de Turma (Monitora Responsável & Sua ADI)
 */
export interface TurmaAtribuicao {
  id: string; // e.g. "atrib_1ano_azul" ou turmaId
  turma: TurmaType;
  monitoraId?: string;
  monitoraName: string; // Nome da Monitora titular (ex: "Ana Clara Carchano Garcia", "Sthefany")
  monitoraPhone?: string; // Telefone / WhatsApp da Monitora
  monitoraAssistenteId?: string;
  monitoraAssistenteName?: string; // Nome da Monitora Assistente
  monitoraAssistentePhone?: string; // Telefone / WhatsApp da Monitora Assistente
  adiId?: string;
  adiName: string; // Nome de Sua ADI (ex: "Patrícia", "Juliana", "Camila")
  adiPhone?: string; // Telefone / WhatsApp da ADI
  horarioTurno?: string; // Horário contratual / turno (ex: "11:40 às 17:40")
  espacoBase?: string; // Espaço de referência (ex: "Sala 04 / Bloco Infantil")
  observacao?: string; // Notas ou orientações pedagógicas da atribuição
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Registro individual de turma dentro de um snapshot cronológico do Quadro de Atribuições
 */
export interface QuadroAtribuicaoSnapshotItem {
  id?: string;
  turma: string;
  adiId?: string;
  adiName: string;
  adiPhone?: string;
  monitors: string[];
  monitoraId?: string;
  monitoraName?: string;
  monitoraPhone?: string;
  monitoraAssistenteId?: string;
  monitoraAssistenteName?: string;
  monitoraAssistentePhone?: string;
  horarioTurno?: string;
  espacoBase?: string;
  notes?: string;
}

/**
 * Snapshot cronológico das atribuições por turma no Quadro Geral de Atribuições
 * Gravado na coleção Firestore 'quadroAtribuicoesHistory/{snapshotId}'
 */
export interface QuadroAtribuicoesSnapshot {
  id: string; // Ex.: YYYY-MM-DD
  effectiveDate: string; // YYYY-MM-DD
  capturedAt: string; // ISO timestamp
  capturedBy: string; // Nome/email do usuário responsável
  changeSummary: string[];
  assignments: QuadroAtribuicaoSnapshotItem[];
}

/**
 * Configuração Global de Aviso de Saída Antecipada/Customizada de Aluno
 */
export interface DepartureAlertSettings {
  id: 'departureAlert';
  alertMinutes: number; // Antecedência em minutos para o disparo do aviso (padrão: 5)
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Configuração de Rede Wi-Fi Institucional / IPs autorizados para registro de ponto
 */
export interface PontoNetworkSettings {
  id: 'pontoNetwork';
  allowedSchoolIPs: string[]; // IPs públicos autorizados do Wi-Fi da escola
  requireRegisteredIP: boolean; // Quando true (ou quando há IPs cadastrados), exige correspondência de IP ou geolocalização
  geofenceRadiusMeters?: number; // Raio de geolocalização permitido ao redor da escola (padrão: 150m)
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Registro de Consolidação Diária de Frequência e Refeições
 * Gravado na coleção Firestore 'relatoriosConsolidados/{date}'
 */
export interface RelatorioConsolidadoDia {
  id: string; // YYYY-MM-DD
  date: string; // YYYY-MM-DD
  status: 'finalizada' | 'pendente' | 'reaberta' | 'fechada_automaticamente';
  dayOfWeek: string;
  totalMatriculados?: number;
  totalEsperados: number;
  presentes: number;
  faltas: number;
  justificados: number;
  saidasAntecipadas: number;
  semEquipamento: number;
  pendentes: number;
  taxaPresenca: number;
  isReopened?: boolean;
  closedAutomatically?: boolean;
  lastCalculatedMealsCount: number;
  byTurma?: Record<
    string,
    {
      totalMatriculados?: number;
      presentes: number;
      faltas: number;
      justificados: number;
      pendentes: number;
      total: number;
    }
  >;
  updatedAt: string;
  updatedBy: string;
}

/**
 * Notificação Direta para Usuário (gravada em 'user_notifications')
 */
export interface UserNotification {
  id: string;
  userId: string;
  userName?: string;
  title: string;
  message: string;
  priority: 'alta' | 'media' | 'baixa';
  type: 'norma_pendente' | 'aviso_geral' | 'lembrete' | 'ia_alerta';
  linkTab?: string;
  actionUrl?: string;
  normaId?: string;
  normaTitle?: string;
  read: boolean;
  status?: 'UNREAD' | 'READ';
  createdAt: string;
  createdBy?: string;
}

/**
 * Registro de Lembrete de Norma Enviado (gravado em 'normas_reminders')
 */
export interface NormaReminderRecord {
  id: string;
  userId: string;
  userName: string;
  normaId?: string;
  normaTitle?: string;
  channel: 'whatsapp' | 'app' | 'ambos';
  lastSentAt: string;
  sentBy?: string;
  messageText?: string;
}

// ---------------------------------------------------------------------------
// Relações Nominais e Relatórios de Presença e Faltas (Nominal Attendance Engine)
// ---------------------------------------------------------------------------

export type NominalAttendanceFilter = 'todos' | 'presentes' | 'faltosos';
export type NominalStudentTypeFilter = 'todos' | 'regular' | 'avulso';
export type NominalPeriodMode = 'dia' | 'intervalo';

export interface NominalReportMetrics {
  totalEsperados: number;
  totalPresentes: number;
  totalFaltosos: number;
  taxaPresenca: number;
  taxaFaltas: number;
}

export interface NominalProcessedStudent {
  student: Student;
  status: 'presente' | 'faltoso';
  tipo: ContractType;
  presenceCount: number;
  absenceCount: number;
  isExpected: boolean;
  departureTime?: string;
}

// ---------------------------------------------------------------------------
// Feedback Pedagógico Cordial & Gestão de Orientações (CNV)
// ---------------------------------------------------------------------------

export type FeedbackStatus = 'PENDING' | 'ACKNOWLEDGED';

export interface PedagogicalFeedback {
  id: string;
  targetUserId: string;
  employee_id: string;
  user_id: string;
  targetUserName: string;
  targetUserEmail?: string;
  targetUserPhone?: string;
  normId: string;
  normTitle: string;
  normSection?: string;
  rawContext: string;
  generatedMessage: string;
  actionPoints: string[];
  checklistItems?: { text: string; checked: boolean }[];
  status: FeedbackStatus;
  displayStatus?: string;
  createdByUserId: string;
  createdByUserName: string;
  createdAt: string;
  acknowledgedAt?: string;
  acknowledgedFormatted?: string;
  acknowledgedIp?: string;
  acknowledgedUserAgent?: string;
  acknowledgedByUserId?: string;
  acknowledgedByUserName?: string;
  whatsappSentAt?: string;
}

export type { NormaAceite } from './types/manualNormas';

// Tipagens do Agente Inteligente Sofia • Colégio Crescer
export type SofiaActionType =
  | 'navegar_modulo'
  | 'consultar_ou_lancar_chamada'
  | 'consultar_livro_ponto'
  | 'consultar_feedbacks'
  | 'consultar_manual_normas'
  | 'consultar_cardapio_ou_semanario'
  | 'info';

export interface SofiaActionPayload {
  type: SofiaActionType;
  title: string;
  details: string;
  badge?: string;
  targetTab?: string;
  functionArgs?: Record<string, any>;
  success?: boolean;
}

export interface SofiaResponsePayload {
  spokenText: string;
  displayText?: string;
  action?: SofiaActionPayload;
  functionCalled?: string;
  functionArgs?: Record<string, any>;
  isAiGenerated?: boolean;
}

// ----------------------------------------------------
// Tipagens do Agente Autônomo e Resolutivo Sofia (Function Calling)
// ----------------------------------------------------
export type SofiaReadToolName =
  | 'buscarAluno'
  | 'listarAlunosPorTurma'
  | 'listarAlunosInativos'
  | 'consultarChamada'
  | 'consultarPontoColaborador'
  | 'listarColaboradores'
  | 'consultarSaidasAntecipadas'
  | 'consultarFinanceiro'
  | 'consultarSemanario'
  | 'consultarAtribuicoes'
  | 'consultarCardapio'
  | 'consultarEscala';

export type SofiaWriteToolName =
  | 'registrarPresencaAluno'
  | 'registrarPontoColaborador'
  | 'registrarSaidaAntecipada'
  | 'navegarParaTela';

export type SofiaAgentToolName = SofiaReadToolName | SofiaWriteToolName;

export interface SofiaToolCall {
  id?: string;
  name: SofiaAgentToolName;
  args: Record<string, any>;
}

export interface SofiaToolResult {
  toolName: SofiaAgentToolName;
  success: boolean;
  error?: string;
  data?: any;
  downloadUrl?: string;
  filename?: string;
  whatsappUrl?: string;
  needsDisambiguation?: boolean;
}

export interface SofiaToolExecutionStep {
  rawModelContent?: any;
  calls: SofiaToolCall[];
  results: Array<{
    id?: string;
    name: SofiaAgentToolName;
    response: Record<string, any>;
  }>;
}

export interface SofiaChatMessage {
  id: string;
  sender: 'user' | 'sofia';
  text: string;
  timestamp: string;
  toolCall?: SofiaToolCall;
  toolResult?: SofiaToolResult;
  toolResults?: SofiaToolResult[];
  toolTurns?: SofiaToolExecutionStep[];
  toolExecuting?: boolean;
  action?: SofiaActionPayload;
}

export interface SofiaPontoBatidaResumo {
  nome: string;
  cargo: string;
  entrada: string | null;
  saida: string | null;
  saldo: string;
}

export interface SofiaPontoSemBatidaResumo {
  nome: string;
  cargo: string;
  horarioContratual: string;
  status: string;
}

export interface SofiaChamadaTurmaResumo {
  turma: string;
  ativos: number;
  presentes: number;
  ausentes: number;
  justificados: number;
  pendentes: number;
}

export interface SofiaAusenteHojeResumo {
  nome: string;
  turma: string;
  justificado: boolean;
  observacao?: string;
}

export interface SofiaSaidaAntecipadaHojeResumo {
  aluno: string;
  turma: string;
  horario: string;
  responsavel: string;
}

export interface AppStateSummary {
  currentTime: string;
  currentDate: string; // YYYY-MM-DD (America/Sao_Paulo)
  dayOfWeek: string;
  dayOfWeekFull?: string; // ex: "quarta-feira"
  formattedDate: string;
  formattedDateExtended?: string; // ex: "quarta-feira, 2 de dezembro de 2026"
  atualizadoEm?: string;
  activeTab?: string;
  selectedTurma?: string;
  totalMatriculados?: number;
  totalAlunosAtivos: number;
  totalPresentesHoje: number;
  totalFaltasHoje: number;
  totalJustificadosHoje?: number;
  totalAlunosEsperadosHoje: number;
  totalAlunosPendentesHoje?: number;
  totalChamadasPendentesBlocoAtual: number;
  turmasComChamadaPendenteHoje: string[];
  livroPontoHoje: {
    totalColaboradoresAtivos: number;
    comBatidaHoje: SofiaPontoBatidaResumo[];
    semBatidaHoje: SofiaPontoSemBatidaResumo[];
  };
  chamadaHojePorTurma: SofiaChamadaTurmaResumo[];
  ausentesHoje: SofiaAusenteHojeResumo[];
  saidasAntecipadasHoje: SofiaSaidaAntecipadaHojeResumo[];
  catalogoTurmas: Array<{ id: string; nome: string }>;
  catalogoModulos: Array<{ id: string; nome: string }>;
  resumoTruncado?: boolean;
  resumoTruncadoMotivo?: string;
  currentUser: {
    id?: string;
    name: string;
    email: string;
    role: string;
    cargoLabel?: string;
    isAdmin: boolean;
    allowedTabs?: string[];
    assignedTurmas?: string[];
  };
}

export interface BlockConfirmation {
  id: string; // e.g. "conf_${date}_${turma}_${activityId}_${timeSlot}"
  turma: string;
  activityId: string;
  date: string; // YYYY-MM-DD
  timeSlot?: string;
  confirmedAt: string; // ISO string
  confirmedBy?: string; // Nome ou ID do monitor responsável
  confirmadoNoBloco: boolean;
}

export interface SofiaAdminAiAlert {
  active: boolean;
  code: number;
  kind: 'billing_depleted' | 'rate_limited' | 'model_not_found' | 'service_error';
  message: string;
  actionUrl?: string;
  detectedAt: string;
  model?: string;
  lastError?: string;
}

export type SofiaSecurityProfile =
  | 'coordenador'
  | 'nao_admin'
  | 'desconhecido';

export type SofiaToolPermissionRule = 'allow' | 'deny';

export type SofiaAuditOutcome =
  | 'sucesso'
  | 'negado'
  | 'erro'
  | 'aguardando_confirmacao';

export interface SofiaAuditLogEntry {
  id: string;
  origem: 'Sofia';
  userId: string;
  userName: string;
  userRole: string;
  userProfile: SofiaSecurityProfile | string;
  toolName: SofiaAgentToolName;
  argsSummary: Record<string, any>;
  valorAnterior?: any;
  valorNovo?: any;
  colecao?: string;
  documentoId?: string;
  timestamp: string;
  formattedDateTime: string;
  outcome: SofiaAuditOutcome;
  detail?: string;
}

export type AdiDemandStatus = 'pendente' | 'em_andamento' | 'concluido';

export type AdiDemandPriority = 'normal' | 'urgente';

export interface AdiDemandRecord {
  id: string;
  adiName: string;
  adiPhone?: string;
  turma?: string;
  studentName?: string;
  titulo: string;
  descricao: string;
  prazoData: string; // YYYY-MM-DD
  prioridade: AdiDemandPriority;
  status: AdiDemandStatus;
  observacaoRetorno?: string;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  resolvedAt?: string;
}


