export type TransporteTurno = 'manhã' | 'tarde' | 'integral';

export type TransporteEnderecoStatus = 'localizado' | 'pendente' | 'ajustado_manual';

export type TransporteVeiculoTipo = 'van' | 'micro-ônibus';

export function normalizeTransporteVeiculoTipo(
  tipo: unknown
): TransporteVeiculoTipo {
  const clean = String(tipo || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    clean === 'micro-onibus' ||
    clean === 'microonibus' ||
    clean === 'micro onibus' ||
    clean === 'onibus'
  ) {
    return 'micro-ônibus';
  }
  return 'van';
}

export function isMicroOnibusTipo(tipo: unknown): boolean {
  return normalizeTransporteVeiculoTipo(tipo) === 'micro-ônibus';
}

export function formatTransporteVeiculoTipoLabel(tipo: unknown): string {
  return isMicroOnibusTipo(tipo) ? 'Micro-ônibus' : 'Van';
}

export type TransporteViagemSentido = 'ida' | 'volta';

export type TransporteRoteirizacaoModo = 'radial' | 'regional_circular' | 'por_condutor';

export type TransporteEnderecoPrecisao =
  | 'exata'
  | 'condominio'
  | 'aproximada_cep'
  | 'aproximada_rua';

export interface TransporteAluno {
  id: string;
  nome: string;
  segmento: string;
  turma: string;
  turno: TransporteTurno;
  usaTransporte: boolean;
  viagensIds: string[];
  viagensManualOverride?: boolean;
  responsavelNome?: string;
  responsavelTelefone?: string;
  enderecoIda?: string | null;
  latIda?: number | null;
  lngIda?: number | null;
  enderecoVolta?: string | null;
  latVolta?: number | null;
  lngVolta?: number | null;
  ativo: boolean;
  anoLetivo: number;
  criadoEm: string;
  atualizadoEm: string;
}

export interface TransporteEndereco {
  alunoId: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro?: string;
  cidade: string;
  cep?: string;
  lat: number | null;
  lng: number | null;
  status: TransporteEnderecoStatus;
  precisao?: TransporteEnderecoPrecisao | null;
  chaveCache?: string | null;
  motivoPendencia?: string | null;
  atualizadoEm: string;
}

export interface TransporteAlunoComEndereco {
  aluno: TransporteAluno;
  endereco: TransporteEndereco | null;
}

export interface TransporteVeiculo {
  id: string;
  carro?: string;
  identificacao: string;
  placa?: string;
  tipo: TransporteVeiculoTipo;
  capacidade: number;
  condutorNome: string;
  condutorTelefone: string;
  regiaoRota?: string;
  monitorNome?: string;
  monitorTelefone?: string;
  ativo: boolean;
  statusOperacional?: 'ativo' | 'reserva' | 'inativo';
  simulacao?: boolean;
}

export interface TransporteViagemRegra {
  segmentos?: string[];
  turnos?: TransporteTurno[];
  descricao: string;
}

export interface TransporteViagem {
  id: string;
  nome: string;
  sentido: TransporteViagemSentido;
  horarioLimiteChegada: string | null;
  horarioSaidaEscola: string | null;
  regraAlunosAtendidos: TransporteViagemRegra;
  ordem?: number;
}

export interface TransporteConfig {
  anoLetivoAtivo: number;
  enderecoEscola: string;
  lat: number | null;
  lng: number | null;
  tempoParadaPorAlunoMin: number | null;
  folgaMinimaEntreViagensMin: number | null;
  tempoMaximoAlunoNoVeiculoMin: number | null;
  atualizadoEm: string;
}

export interface TransporteAuditoria {
  id?: string;
  quem: string;
  quando: string;
  acao: string;
  colecao: string;
  documentoId: string;
  valorAnterior: unknown;
  valorNovo: unknown;
}

export type ImportFieldKey =
  | 'nome'
  | 'segmento'
  | 'turma'
  | 'turno'
  | 'usaTransporte'
  | 'responsavelNome'
  | 'responsavelTelefone'
  | 'logradouro'
  | 'numero'
  | 'complemento'
  | 'bairro'
  | 'cidade'
  | 'cep'
  | 'enderecoIda'
  | 'enderecoVolta'
  | 'anoLetivo';

export type ImportColumnMapping = Partial<Record<ImportFieldKey, string>>;

export interface ImportRowError {
  linha: number;
  nome?: string;
  mensagens: string[];
}

export interface ImportDuplicateConflict {
  chave: string;
  linha: number;
  nome: string;
  turma: string;
  origemConflito: 'existente' | 'planilha';
  alunoExistenteId?: string;
  resolucao: 'atualizar' | 'ignorar' | 'criar_novo';
}

export interface ImportParsedRow {
  linha: number;
  nome: string;
  segmento: string;
  turma: string;
  turno: TransporteTurno;
  usaTransporte: boolean;
  viagensIds: string[];
  responsavelNome?: string;
  responsavelTelefone?: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro?: string;
  cidade: string;
  cep?: string;
  enderecoIda?: string;
  enderecoVolta?: string;
  anoLetivo: number;
}

export interface ImportAnalysisResult {
  validRows: ImportParsedRow[];
  errors: ImportRowError[];
  conflicts: ImportDuplicateConflict[];
  totalRowsRead: number;
}

export interface GeocodeRequestAddress {
  alunoId?: string;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro?: string;
  cidade: string;
  cep?: string;
  statusAtual?: TransporteEnderecoStatus;
  latAtual?: number | null;
  lngAtual?: number | null;
  chaveCacheAtual?: string | null;
}

export interface GeocodeResponseItem {
  alunoId?: string;
  lat: number | null;
  lng: number | null;
  status: TransporteEnderecoStatus;
  fromCache: boolean;
  chaveCache: string;
  provedor?: 'google_maps' | 'nominatim' | 'cache';
  precisao?: TransporteEnderecoPrecisao;
  cidadeCorrigida?: string | null;
  motivo?: string;
  serviceUnavailable?: boolean;
}

export type TransporteRotaStatus = 'rascunho' | 'confirmada';

export interface TransporteRotaParada {
  ordem: number;
  alunoId: string;
  alunoNome: string;
  turma: string;
  segmento: string;
  responsavelNome?: string | null;
  responsavelTelefone?: string | null;
  enderecoTexto: string;
  bairro?: string | null;
  cidade?: string | null;
  lat: number;
  lng: number;
  origemCoordenada: 'ida' | 'volta' | 'principal';
  distanciaAnteriorKm: number;
  tempoDeslocamentoMin: number;
  horarioPrevisto: string;
  idaVeiculoId?: string | null;
  idaVeiculoIdentificacao?: string | null;
  idaCondutorNome?: string | null;
  manteveVeiculoIda?: boolean | null;
  motivoRealocacaoVolta?: string | null;
  sobeDesceAcao?: 'desembarque' | 'embarque' | null;
  sobeDesceOrdem?: number | null;
  sobeDesceLotacaoApos?: number | null;
}

export interface TransporteRotaExcedente {
  alunoId: string;
  alunoNome: string;
  turma: string;
  enderecoTexto: string;
  motivo: string;
}

export interface TransporteRotaSemCoordenada {
  alunoId: string;
  alunoNome: string;
  turma: string;
  motivo: string;
}

export interface TransporteRotaOutlier {
  alunoId: string;
  alunoNome: string;
  turma: string;
  enderecoTexto: string;
  lat: number;
  lng: number;
  distanciaEscolaKm: number;
  origemCoordenada: 'ida' | 'volta' | 'principal';
  outsideRmcBox: boolean;
  outsideRadiusKm: boolean;
  motivo: string;
}

export interface TransporteRota {
  id: string;
  anoLetivo: number;
  viagemId: string;
  viagemNome: string;
  sentido: TransporteViagemSentido;
  veiculoId: string;
  veiculoPrefixo?: string | null;
  veiculoIdentificacao: string;
  veiculoPlaca?: string | null;
  veiculoTipo: TransporteVeiculoTipo;
  veiculoCapacidade: number;
  condutorNome: string;
  condutorTelefone: string;
  regiaoRota?: string | null;
  modoRoteirizacao?: TransporteRoteirizacaoModo;
  monitorNome?: string | null;
  monitorTelefone?: string | null;
  corHex: string;
  status: TransporteRotaStatus;
  usaVeiculoReserva?: boolean;
  sobeDesceAtivo?: boolean;
  sobeDesceParceiraViagemId?: string | null;
  sobeDesceTotalDesembarques?: number | null;
  sobeDesceTotalEmbarques?: number | null;
  sobeDesceLotacaoPico?: number | null;
  horarioSaidaPrevisto: string;
  horarioChegadaPrevisto: string;
  escolaLat: number;
  escolaLng: number;
  escolaEndereco?: string | null;
  totalAlunos: number;
  distanciaTotalKm: number;
  tempoEstimadoMin: number;
  paradas: TransporteRotaParada[];
  excedentesCount?: number;
  criadoEm: string;
  atualizadoEm: string;
}

export interface RoteirizacaoOptimizeRequest {
  anoLetivo: number;
  viagem: TransporteViagem;
  escola: {
    lat: number;
    lng: number;
    endereco?: string;
  };
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
  veiculos: TransporteVeiculo[];
  config?: {
    tempoParadaPorAlunoMin?: number | null;
    tempoMaximoAlunoNoVeiculoMin?: number | null;
  };
  modoRoteirizacao?: TransporteRoteirizacaoModo;
  integrarSobeDesce1200?: boolean;
  rotasTravadas?: TransporteRota[];
  rotasIda?: TransporteRota[];
  allViagens?: TransporteViagem[];
}

export interface RoteirizacaoOptimizeResponse {
  rotas: TransporteRota[];
  excedentes: TransporteRotaExcedente[];
  semCoordenadas: TransporteRotaSemCoordenada[];
  outliersBloqueados: TransporteRotaOutlier[];
  totalElegiveis: number;
  totalAlocados: number;
  capacidadeTotalFrota: number;
  viagemParceiraId?: string | null;
  viagemParceiraNome?: string | null;
  rotasSobeDesceParceira?: TransporteRota[];
  excedentesParceira?: TransporteRotaExcedente[];
  semCoordenadasParceira?: TransporteRotaSemCoordenada[];
  outliersBloqueadosParceira?: TransporteRotaOutlier[];
  totalElegiveisParceira?: number;
  totalAlocadosParceira?: number;
  reservasAcionados?: Array<{
    veiculoId: string;
    identificacao: string;
    placa?: string | null;
    capacidade: number;
  }>;
  onibusExcluidos1800?: number;
}

