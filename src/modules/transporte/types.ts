export type TransporteTurno = 'manhã' | 'tarde' | 'integral';

export type TransporteEnderecoStatus = 'localizado' | 'pendente' | 'ajustado_manual';

export type TransporteVeiculoTipo = 'van' | 'ônibus';

export type TransporteViagemSentido = 'ida' | 'volta';

export type TransporteEnderecoPrecisao = 'exata' | 'condominio' | 'aproximada_cep';

export interface TransporteAluno {
  id: string;
  nome: string;
  segmento: string;
  turma: string;
  turno: TransporteTurno;
  usaTransporte: boolean;
  viagensIds: string[];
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
  identificacao: string;
  tipo: TransporteVeiculoTipo;
  capacidade: number;
  condutorNome: string;
  condutorTelefone: string;
  ativo: boolean;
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
