import {
  isMicroOnibusTipo,
  normalizeTransporteVeiculoTipo,
  TransporteVeiculo,
  TransporteVeiculoTipo,
} from '../types';

export interface OfficialFleetRawEntry {
  carro: string;
  placa: string;
  motorista: string;
  capacidade: number;
  tipo: TransporteVeiculoTipo;
  status: 'ativo' | 'reserva';
}

export const OFFICIAL_BUS_PREFIXES = new Set<string>(['1005', '1016']);

export const OFFICIAL_CRESCER_FLEET_RAW: readonly OfficialFleetRawEntry[] = [
  { carro: '1033', placa: 'FVG6101', motorista: 'ELIAS', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1028', placa: 'GJK9J58', motorista: 'ADEMIR', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '2016', placa: 'EGI9280', motorista: 'ADILSOM', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2012', placa: 'FGA1964', motorista: 'ADRIANA', capacidade: 39, tipo: 'van', status: 'ativo' },
  { carro: '1013', placa: 'DBB4458', motorista: 'AFONSO', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '1016', placa: 'DBB5419', motorista: 'ARMENIA', capacidade: 30, tipo: 'micro-ônibus', status: 'ativo' },
  { carro: '1026', placa: 'CUB3994', motorista: 'CRISTIANE', capacidade: 18, tipo: 'van', status: 'ativo' },
  { carro: '1032', placa: 'DRG4F81', motorista: 'CRISTINA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1024', placa: 'CUB3120', motorista: 'DEYSE', capacidade: 18, tipo: 'van', status: 'ativo' },
  { carro: '2015', placa: 'DUC2209', motorista: 'ELIANE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1027', placa: 'CUB4175', motorista: 'ERIKA', capacidade: 18, tipo: 'van', status: 'ativo' },
  { carro: '2022', placa: 'FNW4H85', motorista: 'FABIANA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1015', placa: 'DBB4935', motorista: 'FERNANDA', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '1023', placa: 'EGM1106', motorista: 'FERNANDO', capacidade: 39, tipo: 'van', status: 'ativo' },
  { carro: '1022', placa: 'EGM1150', motorista: 'FIA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2028', placa: 'FCI2F45', motorista: 'GERSON', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '2013', placa: 'FGA1965', motorista: 'GOMES', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2009', placa: 'ESU5655', motorista: 'GREGÓRIO', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2008', placa: 'ESU5653', motorista: 'JORGE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2019', placa: 'BYX2A37', motorista: 'KELLY', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2007', placa: 'ESU5654', motorista: 'KEZIA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1021', placa: 'DVS4627', motorista: 'KIKO', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1029', placa: 'STT0B35', motorista: 'MARA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2017', placa: 'EUN9D69', motorista: 'MARLENE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1017', placa: 'DBB5283', motorista: 'NEIA', capacidade: 23, tipo: 'van', status: 'ativo' },
  { carro: '2005', placa: 'BFZ8257', motorista: 'NEY', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1005', placa: 'DBB2616', motorista: 'NUNES', capacidade: 30, tipo: 'micro-ônibus', status: 'ativo' },
  { carro: '1014', placa: 'DBB4959', motorista: 'ORLANDO', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '1018', placa: 'DBB5284', motorista: 'OSMAR', capacidade: 23, tipo: 'van', status: 'ativo' },
  { carro: '2006', placa: 'BFZ8258', motorista: 'RESERVA', capacidade: 19, tipo: 'van', status: 'reserva' },
  { carro: '2010', placa: 'FGA1956', motorista: 'RESERVA', capacidade: 19, tipo: 'van', status: 'reserva' },
  { carro: '2011', placa: 'FGA1963', motorista: 'RESERVA', capacidade: 19, tipo: 'van', status: 'reserva' },
  { carro: '2026', placa: 'GGO2D63', motorista: 'ROBERTA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1025', placa: 'CUB2J91', motorista: 'RODRIGO', capacidade: 18, tipo: 'van', status: 'ativo' },
  { carro: '1019', placa: 'DBB5716', motorista: 'ROSELAINE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2014', placa: 'EJM6210', motorista: 'ROVILSON', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2025', placa: 'FRG6H95', motorista: 'RUTH', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2024', placa: 'DSI4D87', motorista: 'SALETE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2027', placa: 'BYQ1E95', motorista: 'SERGIO', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2021', placa: 'GIH7H56', motorista: 'SILVANA', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1020', placa: 'DVS4635', motorista: 'THIAGO', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '1031', placa: 'TIU9F90', motorista: 'TIO JOÃO', capacidade: 23, tipo: 'van', status: 'ativo' },
  { carro: '2020', placa: 'FZU6G97', motorista: 'VANESSA', capacidade: 15, tipo: 'van', status: 'ativo' },
  { carro: '2004', placa: 'ESU5371', motorista: 'VENANCIO', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2018', placa: 'CBP5H18', motorista: 'VITORIO', capacidade: 25, tipo: 'van', status: 'ativo' },
  { carro: '2023', placa: 'GDE5C67', motorista: 'VIVIANE', capacidade: 19, tipo: 'van', status: 'ativo' },
  { carro: '2003', placa: 'ESU5372', motorista: 'WILSON', capacidade: 25, tipo: 'van', status: 'ativo' },
  { carro: '1030', placa: 'EMY9172', motorista: 'ZEZE', capacidade: 39, tipo: 'van', status: 'ativo' },
] as const;

export function buildOfficialVehicleId(carro: string): string {
  const safe = String(carro || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return `frota_real_${safe}`;
}

export function buildOfficialCrescerFleet(): TransporteVeiculo[] {
  return OFFICIAL_CRESCER_FLEET_RAW.map((entry) => {
    const carro = entry.carro.trim();
    const placa = entry.placa.trim().toUpperCase();
    const motorista = entry.motorista.trim();
    const capacidade = Math.round(entry.capacidade);
    const isReserva = entry.status === 'reserva';

    return {
      id: buildOfficialVehicleId(carro),
      carro,
      identificacao: `Carro ${carro}`,
      placa,
      tipo: entry.tipo,
      capacidade,
      condutorNome: motorista,
      condutorTelefone: '',
      monitorNome: '',
      monitorTelefone: '',
      ativo: !isReserva,
      statusOperacional: entry.status,
    };
  });
}

export function extractVehiclePrefix(
  veiculo: Pick<TransporteVeiculo, 'carro' | 'identificacao'>
): string {
  const explicit = String(veiculo.carro || '').trim();
  if (explicit) return explicit;
  const match = String(veiculo.identificacao || '')
    .trim()
    .match(/^(?:Carro\s+)?(\d+)$/i);
  return match ? match[1] : String(veiculo.identificacao || '').trim();
}

export function isFictitiousTransporteVeiculo(
  veiculo: Pick<TransporteVeiculo, 'id' | 'identificacao' | 'placa' | 'condutorNome' | 'simulacao'>
): boolean {
  if (veiculo.simulacao === true) return true;
  const id = String(veiculo.id || '').trim();
  if (id.startsWith('sim_veic_')) return true;
  const placa = String(veiculo.placa || '').trim().toUpperCase();
  if (placa.startsWith('SIM-')) return true;
  const ident = String(veiculo.identificacao || '').trim();
  if (/^(van|ônibus|onibus|micro[- ]?ônibus|micro[- ]?onibus)\s*\d+$/i.test(ident)) return true;
  const condutor = String(veiculo.condutorNome || '').trim();
  if (/^motorista\s*\d+$/i.test(condutor)) return true;
  return false;
}

export interface OfficialFleetReclassificationUpdate {
  before: TransporteVeiculo;
  after: TransporteVeiculo;
}

export function computeOfficialFleetReclassificationUpdates(
  veiculos: TransporteVeiculo[]
): OfficialFleetReclassificationUpdate[] {
  const officialFleet = buildOfficialCrescerFleet();
  const byId = new Map<string, TransporteVeiculo>(
    officialFleet.map((v) => [v.id, v])
  );
  const byCarro = new Map<string, TransporteVeiculo>(
    officialFleet.map((v) => [String(v.carro || ''), v])
  );
  const byPlaca = new Map<string, TransporteVeiculo>(
    officialFleet
      .filter((v) => Boolean(v.placa))
      .map((v) => [String(v.placa || '').toUpperCase(), v])
  );

  const updates: OfficialFleetReclassificationUpdate[] = [];

  for (const v of veiculos) {
    if (isFictitiousTransporteVeiculo(v)) continue;
    const prefixo = extractVehiclePrefix(v);
    const placaUpper = String(v.placa || '').trim().toUpperCase();

    const official =
      byId.get(v.id) ||
      (prefixo ? byCarro.get(prefixo) : undefined) ||
      (placaUpper ? byPlaca.get(placaUpper) : undefined);

    if (!official) continue;

    const targetTipo: TransporteVeiculoTipo = official.tipo;
    const targetCapacidade =
      isMicroOnibusTipo(official.tipo)
        ? official.capacidade
        : Number(v.capacidade) > 0
        ? Math.round(Number(v.capacidade))
        : official.capacidade;

    const currentNormalizedTipo = normalizeTransporteVeiculoTipo(v.tipo);
    const hasLegacyOnibusValue = (v.tipo as string) !== currentNormalizedTipo;
    if (
      hasLegacyOnibusValue ||
      currentNormalizedTipo !== targetTipo ||
      Math.round(Number(v.capacidade)) !== targetCapacidade
    ) {
      updates.push({
        before: v,
        after: {
          ...v,
          tipo: targetTipo,
          capacidade: targetCapacidade,
        },
      });
    }
  }

  return updates;
}
