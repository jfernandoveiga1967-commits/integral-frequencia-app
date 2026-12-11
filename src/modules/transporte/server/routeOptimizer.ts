import {
  isMicroOnibusTipo,
  normalizeTransporteVeiculoTipo,
  RoteirizacaoOptimizeRequest,
  RoteirizacaoOptimizeResponse,
  TransporteAluno,
  TransporteEndereco,
  TransporteRota,
  TransporteRotaExcedente,
  TransporteRotaOutlier,
  TransporteRotaParada,
  TransporteRotaSemCoordenada,
  TransporteRoteirizacaoModo,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_TRANSPORTE_VIAGENS,
  classifyReturnTripKind,
  evaluateStudentTripEligibility,
  findSobeDescePartnerTrip,
  formatMainAddressText,
  normalizeAnoLetivo,
  normalizeNumeroResidencia,
  normalizeTextKey,
} from '../utils/viagensDefaults';

export const ROUTE_VEHICLE_COLORS = [
  '#2563EB', // Azul cobalto
  '#DC2626', // Carmim
  '#059669', // Esmeralda
  '#D97706', // Âmbar
  '#7C3AED', // Violeta
  '#0891B2', // Ciano
  '#DB2777', // Magenta
  '#4F46E5', // Índigo
];

export const RMC_BOUNDING_BOX = {
  minLat: -23.25,
  maxLat: -22.6,
  minLng: -47.45,
  maxLng: -46.8,
} as const;

export const MAX_SCHOOL_RADIUS_KM = 45;
export const MAX_RADIAL_BACKTRACK_KM = 2.5;
export const MAX_ROUTE_DISTANCE_KM = 35;
export const MAX_ROUTE_DURATION_MIN = 65;
export const SOBE_DESCE_MAX_DURATION_MIN = 60;

const URBAN_WINDING_FACTOR = 1.32;
const AVERAGE_URBAN_SPEED_KMH = 28;
const DEFAULT_STOP_DWELL_MIN = 2;
const SAME_LOCATION_THRESHOLD_KM = 0.035; // 35m = mesmo prédio / portaria de condomínio
const MAX_SECTOR_SPAN_RAD = 1.25; // ~71° evita misturar lados opostos da cidade

export interface RmcPerimeterCheck {
  valid: boolean;
  distanceKm: number;
  outsideRmcBox: boolean;
  outsideRadiusKm: boolean;
  motivo: string | null;
}

export interface EligibleTripStudent {
  aluno: TransporteAluno;
  lat: number;
  lng: number;
  enderecoTexto: string;
  bairro: string | null;
  cidade: string | null;
  origemCoordenada: 'ida' | 'volta' | 'principal';
  clusterKey: string;
}

interface StopCluster {
  id: string;
  students: EligibleTripStudent[];
  lat: number;
  lng: number;
  angle: number;
  radialKm: number;
  distSchoolKm: number;
}

export function isValidCoordPair(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function validateCoordinateInRmcPerimeter(
  coord: { lat: number; lng: number },
  escola?: { lat: number | null; lng: number | null } | null
): RmcPerimeterCheck {
  const outsideRmcBox =
    coord.lat < RMC_BOUNDING_BOX.minLat ||
    coord.lat > RMC_BOUNDING_BOX.maxLat ||
    coord.lng < RMC_BOUNDING_BOX.minLng ||
    coord.lng > RMC_BOUNDING_BOX.maxLng;

  const hasSchool = Boolean(escola && isValidCoordPair(escola.lat, escola.lng));
  const distanceKm = hasSchool
    ? Number(
        haversineDistanceKm(coord, {
          lat: escola!.lat!,
          lng: escola!.lng!,
        }).toFixed(2)
      )
    : 0;
  const outsideRadiusKm = hasSchool ? distanceKm > MAX_SCHOOL_RADIUS_KM : false;
  const valid = !outsideRmcBox && !outsideRadiusKm;

  let motivo: string | null = null;
  if (!valid) {
    const reasons: string[] = [];
    if (outsideRadiusKm) {
      reasons.push(
        `${distanceKm.toFixed(1)} km em linha reta da escola (máx. ${MAX_SCHOOL_RADIUS_KM} km)`
      );
    }
    if (outsideRmcBox) {
      reasons.push(
        'fora do perímetro geográfico da Região Metropolitana de Campinas (RMC)'
      );
    }
    motivo = `Coordenada fora da área de cobertura: ${reasons.join(' e ')}.`;
  }

  return {
    valid,
    distanceKm,
    outsideRmcBox,
    outsideRadiusKm,
    motivo,
  };
}

export function estimateRoadDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const direct = haversineDistanceKm(a, b);
  if (direct < 0.005) return 0;
  return Number((direct * URBAN_WINDING_FACTOR).toFixed(3));
}

export function estimateTravelMinutes(distanceKm: number): number {
  if (distanceKm <= 0) return 0;
  return Math.max(1, Math.round((distanceKm / AVERAGE_URBAN_SPEED_KMH) * 60));
}

export function resolveDefaultTripAnchorTime(viagem: TransporteViagem): string {
  const explicit =
    viagem.sentido === 'ida'
      ? viagem.horarioLimiteChegada
      : viagem.horarioSaidaEscola;
  if (explicit && /^\d{1,2}:\d{2}$/.test(explicit.trim())) {
    const [hh, mm] = explicit.trim().split(':').map(Number);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }

  const idNorm = normalizeTextKey(viagem.id);
  const nameNorm = normalizeTextKey(viagem.nome);
  if (idNorm.includes('ida_manha') || nameNorm.includes('ida da manha')) {
    return '07:00';
  }
  if (idNorm.includes('volta_1200') || nameNorm.includes('volta das 12')) {
    return '12:00';
  }
  if (idNorm.includes('ida_1200') || nameNorm.includes('ida das 12')) {
    return '13:00';
  }
  if (idNorm.includes('volta_1330') || nameNorm.includes('13:30')) {
    return '13:30';
  }
  if (idNorm.includes('volta_1800') || nameNorm.includes('18:00')) {
    return '18:00';
  }
  return viagem.sentido === 'ida' ? '07:00' : '12:00';
}

function parseHHmmToMinutes(hhmm: string): number {
  const match = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 7 * 60;
  const h = Math.max(0, Math.min(23, Number(match[1])));
  const m = Math.max(0, Math.min(59, Number(match[2])));
  return h * 60 + m;
}

function formatMinutesToHHmm(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function buildRouteDocumentId(
  anoLetivo: number,
  viagemId: string,
  veiculoId: string
): string {
  const safeViagem = String(viagemId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeVeic = String(veiculoId).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${anoLetivo}__${safeViagem}__${safeVeic}`.slice(0, 160);
}

/**
 * Resolve alunos elegíveis da viagem selecionada usando latIda/lngIda na Ida
 * e latVolta/lngVolta na Volta, com fallback para o endereço principal.
 * Bloqueia automaticamente coordenadas fora do perímetro RMC / raio de 45 km da escola.
 */
export function extractEligibleStudentsForTrip(params: {
  anoLetivo: number;
  viagem: TransporteViagem;
  alunos: TransporteAluno[];
  enderecos: TransporteEndereco[];
  escola?: { lat: number | null; lng: number | null } | null;
  allViagens?: TransporteViagem[];
}): {
  eligible: EligibleTripStudent[];
  semCoordenadas: TransporteRotaSemCoordenada[];
  outliersBloqueados: TransporteRotaOutlier[];
  totalVinculadosViagem: number;
} {
  const enderecosByAluno = new Map<string, TransporteEndereco>();
  params.enderecos.forEach((e) => enderecosByAluno.set(e.alunoId, e));

  const targetAno = normalizeAnoLetivo(params.anoLetivo);
  const catalogViagens = params.allViagens || DEFAULT_TRANSPORTE_VIAGENS;
  const vinculados = params.alunos.filter(
    (a) =>
      normalizeAnoLetivo(a.anoLetivo, targetAno) === targetAno &&
      evaluateStudentTripEligibility(a, params.viagem, catalogViagens).eligible
  );

  const eligible: EligibleTripStudent[] = [];
  const semCoordenadas: TransporteRotaSemCoordenada[] = [];
  const outliersBloqueados: TransporteRotaOutlier[] = [];

  for (const aluno of vinculados) {
    const end = enderecosByAluno.get(aluno.id) || null;
    const mainAddressText = end ? formatMainAddressText(end) : '';

    let resolved: {
      lat: number;
      lng: number;
      texto: string;
      origemCoordenada: 'ida' | 'volta' | 'principal';
      clusterKey: string;
    } | null = null;

    if (params.viagem.sentido === 'ida') {
      const latIda = aluno.latIda;
      const lngIda = aluno.lngIda;
      if (typeof lngIda === 'number' && isValidCoordPair(latIda, lngIda)) {
        const texto =
          String(aluno.enderecoIda || '').trim() || mainAddressText || 'Endereço de Ida';
        resolved = {
          lat: Number(latIda.toFixed(6)),
          lng: Number(lngIda.toFixed(6)),
          texto,
          origemCoordenada: 'ida',
          clusterKey: `coord:${latIda.toFixed(4)},${lngIda.toFixed(4)}|${normalizeTextKey(texto)}`,
        };
      }
    } else {
      const latVolta = aluno.latVolta;
      const lngVolta = aluno.lngVolta;
      if (typeof lngVolta === 'number' && isValidCoordPair(latVolta, lngVolta)) {
        const texto =
          String(aluno.enderecoVolta || '').trim() || mainAddressText || 'Endereço de Volta';
        resolved = {
          lat: Number(latVolta.toFixed(6)),
          lng: Number(lngVolta.toFixed(6)),
          texto,
          origemCoordenada: 'volta',
          clusterKey: `coord:${latVolta.toFixed(4)},${lngVolta.toFixed(4)}|${normalizeTextKey(texto)}`,
        };
      }
    }

    if (!resolved && end) {
      const endLat = end.lat;
      const endLng = end.lng;
      if (typeof endLng === 'number' && isValidCoordPair(endLat, endLng)) {
        const texto =
          (params.viagem.sentido === 'ida'
            ? aluno.enderecoIda?.trim()
            : aluno.enderecoVolta?.trim()) ||
          mainAddressText ||
          `${end.logradouro || ''} ${end.numero || ''}`.trim() ||
          'Endereço Principal';
        const streetKey = [
          normalizeTextKey(end.logradouro || ''),
          normalizeNumeroResidencia(end.numero || ''),
          normalizeTextKey(end.cidade || ''),
        ]
          .filter(Boolean)
          .join('|');
        resolved = {
          lat: Number(endLat.toFixed(6)),
          lng: Number(endLng.toFixed(6)),
          texto,
          origemCoordenada: 'principal',
          clusterKey:
            streetKey || `coord:${endLat.toFixed(4)},${endLng.toFixed(4)}`,
        };
      }
    }

    if (!resolved) {
      semCoordenadas.push({
        alunoId: aluno.id,
        alunoNome: aluno.nome,
        turma: aluno.turma,
        motivo: end?.motivoPendencia || 'Endereço pendente sem coordenadas válidas no mapa',
      });
      continue;
    }

    const perimeter = validateCoordinateInRmcPerimeter(
      { lat: resolved.lat, lng: resolved.lng },
      params.escola
    );
    if (!perimeter.valid) {
      outliersBloqueados.push({
        alunoId: aluno.id,
        alunoNome: aluno.nome,
        turma: aluno.turma,
        enderecoTexto: resolved.texto,
        lat: resolved.lat,
        lng: resolved.lng,
        distanciaEscolaKm: perimeter.distanceKm,
        origemCoordenada: resolved.origemCoordenada,
        outsideRmcBox: perimeter.outsideRmcBox,
        outsideRadiusKm: perimeter.outsideRadiusKm,
        motivo:
          perimeter.motivo ||
          'Coordenada fora do perímetro operacional da Região Metropolitana de Campinas.',
      });
      continue;
    }

    eligible.push({
      aluno,
      lat: resolved.lat,
      lng: resolved.lng,
      enderecoTexto: resolved.texto,
      bairro: end?.bairro || null,
      cidade: end?.cidade || null,
      origemCoordenada: resolved.origemCoordenada,
      clusterKey: resolved.clusterKey,
    });
  }

  eligible.sort(
    (a, b) =>
      a.aluno.nome.localeCompare(b.aluno.nome, 'pt-BR') ||
      a.aluno.id.localeCompare(b.aluno.id)
  );
  outliersBloqueados.sort(
    (a, b) =>
      b.distanciaEscolaKm - a.distanciaEscolaKm ||
      a.alunoNome.localeCompare(b.alunoNome, 'pt-BR')
  );

  return {
    eligible,
    semCoordenadas,
    outliersBloqueados,
    totalVinculadosViagem: vinculados.length,
  };
}

/**
 * Agrupa irmãos ou alunos no mesmo endereço/condomínio (<= 35m ou mesma chave de rua+número)
 */
function buildStopClusters(
  students: EligibleTripStudent[],
  escola: { lat: number; lng: number }
): StopCluster[] {
  const clusters: StopCluster[] = [];

  for (const s of students) {
    let matched: StopCluster | null = null;
    for (const c of clusters) {
      const sameKey = c.students[0].clusterKey === s.clusterKey;
      const dist = haversineDistanceKm({ lat: c.lat, lng: c.lng }, { lat: s.lat, lng: s.lng });
      if (sameKey || dist <= SAME_LOCATION_THRESHOLD_KM) {
        matched = c;
        break;
      }
    }

    if (matched) {
      matched.students.push(s);
      const count = matched.students.length;
      matched.lat =
        matched.students.reduce((sum, item) => sum + item.lat, 0) / count;
      matched.lng =
        matched.students.reduce((sum, item) => sum + item.lng, 0) / count;
    } else {
      clusters.push({
        id: `cl_${clusters.length + 1}`,
        students: [s],
        lat: s.lat,
        lng: s.lng,
        angle: 0,
        radialKm: 0,
        distSchoolKm: 0,
      });
    }
  }

  for (const c of clusters) {
    c.angle = Math.atan2(c.lat - escola.lat, c.lng - escola.lng);
    c.radialKm = haversineDistanceKm(c, escola);
    c.distSchoolKm = estimateRoadDistanceKm(c, escola);
  }

  return clusters;
}

/**
 * Se algum condomínio único tiver mais alunos do que a maior capacidade individual da frota,
 * subdivide em subgrupos para nunca violar o limite de capacidade de nenhum veículo.
 */
function splitOversizedClusters(
  clusters: StopCluster[],
  maxVehicleCap: number
): StopCluster[] {
  const out: StopCluster[] = [];
  for (const c of clusters) {
    if (c.students.length <= maxVehicleCap) {
      out.push(c);
      continue;
    }
    for (let i = 0; i < c.students.length; i += maxVehicleCap) {
      const chunk = c.students.slice(i, i + maxVehicleCap);
      out.push({
        id: `${c.id}_part_${Math.floor(i / maxVehicleCap) + 1}`,
        students: chunk,
        lat: c.lat,
        lng: c.lng,
        angle: c.angle,
        radialKm: c.radialKm,
        distSchoolKm: c.distSchoolKm,
      });
    }
  }
  return out;
}

/**
 * Ordena os clusters em sentido angular (Sweep) começando após a maior lacuna angular
 * para evitar partir um bairro naturalmente coeso em -pi/+pi.
 */
function sortClustersBySweep(clusters: StopCluster[]): StopCluster[] {
  if (clusters.length <= 2) {
    return [...clusters].sort((a, b) => a.angle - b.angle);
  }
  const sorted = [...clusters].sort(
    (a, b) => a.angle - b.angle || b.radialKm - a.radialKm
  );

  let maxGap = -1;
  let startIdx = 0;
  for (let i = 0; i < sorted.length; i++) {
    const nextIdx = (i + 1) % sorted.length;
    const rawGap =
      nextIdx === 0
        ? sorted[0].angle + 2 * Math.PI - sorted[i].angle
        : sorted[nextIdx].angle - sorted[i].angle;
    if (rawGap > maxGap) {
      maxGap = rawGap;
      startIdx = nextIdx;
    }
  }

  return [...sorted.slice(startIdx), ...sorted.slice(0, startIdx)];
}

function computeAngularSpanRad(clusters: StopCluster[]): number {
  if (clusters.length <= 1) return 0;
  const angles = clusters.map((c) => c.angle).sort((a, b) => a - b);
  let maxGap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  for (let i = 0; i < angles.length - 1; i++) {
    const gap = angles[i + 1] - angles[i];
    if (gap > maxGap) maxGap = gap;
  }
  return Math.max(0, 2 * Math.PI - maxGap);
}

function hasExcessiveRadialBacktrack(
  path: StopCluster[],
  sentido: 'ida' | 'volta'
): boolean {
  if (path.length <= 1) return false;
  if (sentido === 'ida') {
    let minRadialSeen = path[0].radialKm;
    for (let i = 1; i < path.length; i++) {
      if (path[i].radialKm - minRadialSeen > MAX_RADIAL_BACKTRACK_KM + 1e-6) {
        return true;
      }
      if (path[i].radialKm < minRadialSeen) {
        minRadialSeen = path[i].radialKm;
      }
    }
    return false;
  }

  let maxRadialSeen = path[0].radialKm;
  for (let i = 1; i < path.length; i++) {
    if (maxRadialSeen - path[i].radialKm > MAX_RADIAL_BACKTRACK_KM + 1e-6) {
      return true;
    }
    if (path[i].radialKm > maxRadialSeen) {
      maxRadialSeen = path[i].radialKm;
    }
  }
  return false;
}

/**
 * Fase 2: Sequenciamento de paradas por Vizinho Mais Próximo + 2-opt com guarda anti-contrafluxo
 * (proíbe retornos radiais maiores que 2,5 km na Ida ou na Volta).
 */
function sequenceClustersForVehicle(
  clusters: StopCluster[],
  sentido: 'ida' | 'volta',
  escola: { lat: number; lng: number }
): StopCluster[] {
  if (clusters.length <= 1) return [...clusters];

  const distClusters = (a: StopCluster, b: StopCluster) =>
    estimateRoadDistanceKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });

  const evaluatePath = (path: StopCluster[]): number => {
    if (path.length === 0) return 0;
    let total = 0;
    if (sentido === 'volta') {
      total += estimateRoadDistanceKm(escola, path[0]);
    }
    for (let i = 0; i < path.length - 1; i++) {
      total += distClusters(path[i], path[i + 1]);
    }
    if (sentido === 'ida') {
      total += estimateRoadDistanceKm(path[path.length - 1], escola);
    }
    return total;
  };

  const runTwoOpt = (initial: StopCluster[]): StopCluster[] => {
    const route = [...initial];
    const n = route.length;
    if (n <= 2) return route;

    let improved = true;
    let guard = 0;
    while (improved && guard < 120) {
      improved = false;
      guard += 1;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          if (i === 0 && j === n - 1) continue;

          const beforePrev =
            i === 0
              ? sentido === 'volta'
                ? estimateRoadDistanceKm(escola, route[0])
                : 0
              : distClusters(route[i - 1], route[i]);

          const beforeNext =
            j === n - 1
              ? sentido === 'ida'
                ? estimateRoadDistanceKm(route[n - 1], escola)
                : 0
              : distClusters(route[j], route[j + 1]);

          const afterPrev =
            i === 0
              ? sentido === 'volta'
                ? estimateRoadDistanceKm(escola, route[j])
                : 0
              : distClusters(route[i - 1], route[j]);

          const afterNext =
            j === n - 1
              ? sentido === 'ida'
                ? estimateRoadDistanceKm(route[i], escola)
                : 0
              : distClusters(route[i], route[j + 1]);

          if (afterPrev + afterNext < beforePrev + beforeNext - 1e-6) {
            const candidate = [
              ...route.slice(0, i),
              ...route.slice(i, j + 1).reverse(),
              ...route.slice(j + 1),
            ];
            if (hasExcessiveRadialBacktrack(candidate, sentido)) {
              continue;
            }
            route.splice(0, n, ...candidate);
            improved = true;
          }
        }
      }
    }
    return route;
  };

  if (sentido === 'volta') {
    // Volta: inicia na Escola e entrega em sentido radial crescente sem voltar > 2,5 km para dentro
    const remaining = [...clusters].sort(
      (a, b) => a.radialKm - b.radialKm || a.distSchoolKm - b.distSchoolKm
    );
    const nnPath: StopCluster[] = [];
    let currentPos: { lat: number; lng: number } = escola;
    let maxRadialSeen = 0;

    while (remaining.length > 0) {
      let bestValidIdx = -1;
      let bestValidScore = Infinity;
      let fallbackIdx = 0;
      let fallbackRadial = Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        if (cand.radialKm < fallbackRadial) {
          fallbackRadial = cand.radialKm;
          fallbackIdx = i;
        }

        const nextMaxRadial = Math.max(maxRadialSeen, cand.radialKm);
        let minOtherRemaining = Infinity;
        for (let k = 0; k < remaining.length; k++) {
          if (k === i) continue;
          if (remaining[k].radialKm < minOtherRemaining) {
            minOtherRemaining = remaining[k].radialKm;
          }
        }

        const stepBacktrackOk =
          maxRadialSeen - cand.radialKm <= MAX_RADIAL_BACKTRACK_KM + 1e-6;
        const futureInvariantOk =
          remaining.length === 1 ||
          nextMaxRadial - minOtherRemaining <= MAX_RADIAL_BACKTRACK_KM + 1e-6;

        if (stepBacktrackOk && futureInvariantOk) {
          const leg = estimateRoadDistanceKm(currentPos, cand);
          if (leg < bestValidScore) {
            bestValidScore = leg;
            bestValidIdx = i;
          }
        }
      }

      const chosenIdx = bestValidIdx !== -1 ? bestValidIdx : fallbackIdx;
      const next = remaining.splice(chosenIdx, 1)[0];
      nnPath.push(next);
      currentPos = next;
      maxRadialSeen = Math.max(maxRadialSeen, next.radialKm);
    }

    return runTwoOpt(nnPath);
  }

  // Ida: inicia nos pontos mais distantes e converge para a Escola sem voltar > 2,5 km para fora
  const sortedFarthest = [...clusters].sort(
    (a, b) => b.radialKm - a.radialKm || b.distSchoolKm - a.distSchoolKm
  );
  const maxRadialOverall = sortedFarthest[0].radialKm;
  const startCandidates = sortedFarthest
    .filter((c) => maxRadialOverall - c.radialKm <= MAX_RADIAL_BACKTRACK_KM)
    .slice(0, 3);
  if (startCandidates.length === 0) {
    startCandidates.push(sortedFarthest[0]);
  }

  let bestOverallPath: StopCluster[] = [];
  let bestOverallCost = Infinity;

  for (const startNode of startCandidates) {
    const remaining = clusters.filter((c) => c.id !== startNode.id);
    const nnPath: StopCluster[] = [startNode];
    let current: StopCluster = startNode;
    let minRadialSeen = startNode.radialKm;

    while (remaining.length > 0) {
      let bestValidIdx = -1;
      let bestValidScore = Infinity;
      let fallbackIdx = 0;
      let fallbackRadial = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        if (cand.radialKm > fallbackRadial) {
          fallbackRadial = cand.radialKm;
          fallbackIdx = i;
        }

        const nextMinRadial = Math.min(minRadialSeen, cand.radialKm);
        let maxOtherRemaining = -Infinity;
        for (let k = 0; k < remaining.length; k++) {
          if (k === i) continue;
          if (remaining[k].radialKm > maxOtherRemaining) {
            maxOtherRemaining = remaining[k].radialKm;
          }
        }

        const stepBacktrackOk =
          cand.radialKm - minRadialSeen <= MAX_RADIAL_BACKTRACK_KM + 1e-6;
        const futureInvariantOk =
          remaining.length === 1 ||
          maxOtherRemaining - nextMinRadial <= MAX_RADIAL_BACKTRACK_KM + 1e-6;

        if (stepBacktrackOk && futureInvariantOk) {
          const leg = distClusters(current, cand);
          if (leg < bestValidScore) {
            bestValidScore = leg;
            bestValidIdx = i;
          }
        }
      }

      const chosenIdx = bestValidIdx !== -1 ? bestValidIdx : fallbackIdx;
      const next = remaining.splice(chosenIdx, 1)[0];
      nnPath.push(next);
      current = next;
      minRadialSeen = Math.min(minRadialSeen, next.radialKm);
    }

    const optimized = runTwoOpt(nnPath);
    const cost = evaluatePath(optimized);
    if (cost < bestOverallCost) {
      bestOverallCost = cost;
      bestOverallPath = optimized;
    }
  }

  return bestOverallPath;
}

/**
 * Sequenciamento circular (em laço/circuito) dentro da região do veículo:
 * ordena em sentido horário/anti-horário ao redor do centróide da própria região
 * e refina via 2-opt livre de trava radial rígida, evitando cruzamentos de trajeto.
 */
function sequenceClustersCircular(
  clusters: StopCluster[],
  sentido: 'ida' | 'volta',
  escola: { lat: number; lng: number }
): StopCluster[] {
  if (clusters.length <= 1) return [...clusters];

  const distClusters = (a: StopCluster, b: StopCluster) =>
    estimateRoadDistanceKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng });

  const evaluatePath = (path: StopCluster[]): number => {
    if (path.length === 0) return 0;
    let total = 0;
    if (sentido === 'volta') {
      total += estimateRoadDistanceKm(escola, path[0]);
    }
    for (let i = 0; i < path.length - 1; i++) {
      total += distClusters(path[i], path[i + 1]);
    }
    if (sentido === 'ida') {
      total += estimateRoadDistanceKm(path[path.length - 1], escola);
    }
    return total;
  };

  const runUnconstrainedTwoOpt = (initial: StopCluster[]): StopCluster[] => {
    const route = [...initial];
    const n = route.length;
    if (n <= 2) return route;

    let improved = true;
    let guard = 0;
    while (improved && guard < 160) {
      improved = false;
      guard += 1;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          if (i === 0 && j === n - 1) continue;

          const beforePrev =
            i === 0
              ? sentido === 'volta'
                ? estimateRoadDistanceKm(escola, route[0])
                : 0
              : distClusters(route[i - 1], route[i]);

          const beforeNext =
            j === n - 1
              ? sentido === 'ida'
                ? estimateRoadDistanceKm(route[n - 1], escola)
                : 0
              : distClusters(route[j], route[j + 1]);

          const afterPrev =
            i === 0
              ? sentido === 'volta'
                ? estimateRoadDistanceKm(escola, route[j])
                : 0
              : distClusters(route[i - 1], route[j]);

          const afterNext =
            j === n - 1
              ? sentido === 'ida'
                ? estimateRoadDistanceKm(route[i], escola)
                : 0
              : distClusters(route[i], route[j + 1]);

          if (afterPrev + afterNext < beforePrev + beforeNext - 1e-6) {
            const candidate = [
              ...route.slice(0, i),
              ...route.slice(i, j + 1).reverse(),
              ...route.slice(j + 1),
            ];
            route.splice(0, n, ...candidate);
            improved = true;
          }
        }
      }
    }
    return route;
  };

  const centLat = clusters.reduce((s, c) => s + c.lat, 0) / clusters.length;
  const centLng = clusters.reduce((s, c) => s + c.lng, 0) / clusters.length;

  const byLocalAngle = [...clusters].sort((a, b) => {
    const angA = Math.atan2(a.lat - centLat, a.lng - centLng);
    const angB = Math.atan2(b.lat - centLat, b.lng - centLng);
    return angA - angB || a.radialKm - b.radialKm;
  });

  // Ponto âncora próximo ao corredor de ligação com o colégio (início na Volta, fim na Ida)
  let nearestSchoolIdx = 0;
  let nearestSchoolKm = Infinity;
  byLocalAngle.forEach((c, idx) => {
    if (c.distSchoolKm < nearestSchoolKm) {
      nearestSchoolKm = c.distSchoolKm;
      nearestSchoolIdx = idx;
    }
  });

  const candidates: StopCluster[][] = [];
  const n = byLocalAngle.length;

  // 1) Circuito horário e anti-horário rotacionado pelo acesso ao colégio
  if (sentido === 'volta') {
    const cw = [
      ...byLocalAngle.slice(nearestSchoolIdx),
      ...byLocalAngle.slice(0, nearestSchoolIdx),
    ];
    const ccwRev = [...byLocalAngle].reverse();
    const revIdx = ccwRev.findIndex((c) => c.id === byLocalAngle[nearestSchoolIdx].id);
    const ccw = [
      ...ccwRev.slice(revIdx),
      ...ccwRev.slice(0, revIdx),
    ];
    candidates.push(cw, ccw);
  } else {
    const endPosCw = (nearestSchoolIdx + 1) % n;
    const cw = [
      ...byLocalAngle.slice(endPosCw),
      ...byLocalAngle.slice(0, endPosCw),
    ];
    const ccwRev = [...byLocalAngle].reverse();
    const revIdx = ccwRev.findIndex((c) => c.id === byLocalAngle[nearestSchoolIdx].id);
    const endPosCcw = (revIdx + 1) % n;
    const ccw = [
      ...ccwRev.slice(endPosCcw),
      ...ccwRev.slice(0, endPosCcw),
    ];
    candidates.push(cw, ccw);
  }

  // 2) Vizinho mais próximo partindo de pontos periféricos ou próximos ao acesso
  const startPool =
    sentido === 'volta'
      ? [...clusters].sort((a, b) => a.distSchoolKm - b.distSchoolKm).slice(0, 3)
      : [...clusters].sort((a, b) => b.distSchoolKm - a.distSchoolKm).slice(0, 3);

  for (const startNode of startPool) {
    const remaining = clusters.filter((c) => c.id !== startNode.id);
    const nn: StopCluster[] = [startNode];
    let cur = startNode;
    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = distClusters(cur, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      cur = remaining.splice(bestIdx, 1)[0];
      nn.push(cur);
    }
    candidates.push(nn);
  }

  let bestPath = candidates[0];
  let bestCost = Infinity;
  for (const cand of candidates) {
    const opt = runUnconstrainedTwoOpt(cand);
    const cost = evaluatePath(opt);
    if (cost < bestCost) {
      bestCost = cost;
      bestPath = opt;
    }
  }

  return bestPath;
}

function parseRegionKeywords(raw?: string | null): string[] {
  const clean = String(raw || '').trim();
  if (!clean) return [];
  return clean
    .split(/[,;/|\n]+/)
    .map((part) => normalizeTextKey(part))
    .filter((token) => token.length >= 2);
}

function clusterMatchesRegionKeywords(
  cluster: StopCluster,
  keywords: string[]
): boolean {
  if (keywords.length === 0) return false;
  return cluster.students.some((st) => {
    const bairroNorm = normalizeTextKey(st.bairro || '');
    const cidadeNorm = normalizeTextKey(st.cidade || '');
    const endNorm = normalizeTextKey(st.enderecoTexto || '');
    return keywords.some((kw) => {
      if (bairroNorm && (bairroNorm.includes(kw) || kw.includes(bairroNorm))) {
        return true;
      }
      if (endNorm && endNorm.includes(kw)) {
        return true;
      }
      if (cidadeNorm && cidadeNorm === kw) {
        return true;
      }
      return false;
    });
  });
}

function summarizeRouteRegionLabel(
  clusters: StopCluster[],
  configuredRegion?: string | null
): string | null {
  const explicit = String(configuredRegion || '').trim();
  if (explicit) return explicit;
  if (clusters.length === 0) return null;

  const counts = new Map<string, number>();
  for (const c of clusters) {
    for (const st of c.students) {
      const label = String(st.bairro || st.cidade || '').trim();
      if (!label) continue;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  if (counts.size === 0) return null;

  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
    .slice(0, 2)
    .map(([label]) => label);
  return top.join(' / ').slice(0, 120) || null;
}

function estimateBucketRouteMetrics(
  clusters: StopCluster[],
  sentido: 'ida' | 'volta',
  escola: { lat: number; lng: number },
  dwellMin: number,
  modoRoteirizacao: TransporteRoteirizacaoModo = 'radial'
): {
  ordered: StopCluster[];
  distanciaTotalKm: number;
  tempoEstimadoMin: number;
  angularSpanRad: number;
} {
  if (clusters.length === 0) {
    return {
      ordered: [],
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      angularSpanRad: 0,
    };
  }

  const ordered =
    modoRoteirizacao === 'regional_circular'
      ? sequenceClustersCircular(clusters, sentido, escola)
      : sequenceClustersForVehicle(clusters, sentido, escola);
  let totalKm = 0;
  let totalMin = 0;

  if (sentido === 'volta') {
    for (let i = 0; i < ordered.length; i++) {
      const prev = i === 0 ? escola : ordered[i - 1];
      const legKm = estimateRoadDistanceKm(prev, ordered[i]);
      const legMin = estimateTravelMinutes(legKm);
      const stopWait = i > 0 && legKm > 0 ? dwellMin : 0;
      totalKm += legKm;
      totalMin += legMin + stopWait;
    }
  } else {
    for (let i = 1; i < ordered.length; i++) {
      const legKm = estimateRoadDistanceKm(ordered[i - 1], ordered[i]);
      const legMin = estimateTravelMinutes(legKm);
      const stopWait = legKm > 0 ? dwellMin : 0;
      totalKm += legKm;
      totalMin += legMin + stopWait;
    }
    const lastKm = estimateRoadDistanceKm(ordered[ordered.length - 1], escola);
    totalKm += lastKm;
    totalMin += estimateTravelMinutes(lastKm);
  }

  return {
    ordered,
    distanciaTotalKm: Number(totalKm.toFixed(2)),
    tempoEstimadoMin: Math.max(0, Math.round(totalMin)),
    angularSpanRad: computeAngularSpanRad(ordered),
  };
}

/**
 * Calcula horários previstos, distâncias entre paradas e totais da rota
 * (utilizado tanto após geração CVRP quanto após reordenação/transferência manual).
 */
export function recalculateRouteMetrics(params: {
  rota: TransporteRota;
  viagem?: TransporteViagem;
  tempoParadaPorAlunoMin?: number | null;
}): TransporteRota {
  const { rota, viagem } = params;
  const dwellMin =
    typeof params.tempoParadaPorAlunoMin === 'number' &&
    Number.isFinite(params.tempoParadaPorAlunoMin) &&
    params.tempoParadaPorAlunoMin >= 0
      ? Math.round(params.tempoParadaPorAlunoMin)
      : DEFAULT_STOP_DWELL_MIN;

  const escola = { lat: rota.escolaLat, lng: rota.escolaLng };
  const anchorTime = viagem
    ? resolveDefaultTripAnchorTime(viagem)
    : rota.sentido === 'ida'
    ? rota.horarioChegadaPrevisto || '07:00'
    : rota.horarioSaidaPrevisto || '12:00';
  const anchorMin = parseHHmmToMinutes(anchorTime);

  const stops = [...rota.paradas];
  if (stops.length === 0) {
    return {
      ...rota,
      totalAlunos: 0,
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      horarioSaidaPrevisto: anchorTime,
      horarioChegadaPrevisto: anchorTime,
      paradas: [],
    };
  }

  if (rota.sentido === 'volta') {
    let totalKm = 0;
    let totalMin = 0;
    let cursorMin = anchorMin;
    const updated: TransporteRotaParada[] = [];

    for (let i = 0; i < stops.length; i++) {
      const prevPoint = i === 0 ? escola : stops[i - 1];
      const legKm = estimateRoadDistanceKm(prevPoint, stops[i]);
      const legMin = estimateTravelMinutes(legKm);
      const stopWaitMin = i > 0 && legKm > 0 ? dwellMin : 0;

      cursorMin += stopWaitMin + legMin;
      totalKm += legKm;
      totalMin += stopWaitMin + legMin;

      updated.push({
        ...stops[i],
        ordem: i + 1,
        distanciaAnteriorKm: Number(legKm.toFixed(2)),
        tempoDeslocamentoMin: legMin,
        horarioPrevisto: formatMinutesToHHmm(cursorMin),
      });
    }

    return {
      ...rota,
      totalAlunos: updated.length,
      distanciaTotalKm: Number(totalKm.toFixed(2)),
      tempoEstimadoMin: Math.max(0, Math.round(totalMin)),
      horarioSaidaPrevisto: anchorTime,
      horarioChegadaPrevisto: updated[updated.length - 1].horarioPrevisto,
      paradas: updated,
    };
  }

  // Sentido IDA: última parada converge para a Escola no horário anchorTime
  const n = stops.length;
  const legKmList: number[] = new Array(n).fill(0);
  const legMinList: number[] = new Array(n).fill(0);
  let totalKm = 0;

  for (let i = 1; i < n; i++) {
    const km = estimateRoadDistanceKm(stops[i - 1], stops[i]);
    const min = estimateTravelMinutes(km);
    legKmList[i] = km;
    legMinList[i] = min;
    totalKm += km;
  }

  const lastToSchoolKm = estimateRoadDistanceKm(stops[n - 1], escola);
  const lastToSchoolMin = estimateTravelMinutes(lastToSchoolKm);
  totalKm += lastToSchoolKm;

  const stopTimesMin: number[] = new Array(n).fill(anchorMin);
  let cursorMin = anchorMin - lastToSchoolMin;
  for (let i = n - 1; i >= 0; i--) {
    stopTimesMin[i] = cursorMin;
    if (i > 0) {
      const sameAddressAsPrev = legKmList[i] === 0;
      const stopWait = sameAddressAsPrev ? 0 : dwellMin;
      cursorMin -= legMinList[i] + stopWait;
    }
  }

  const updated: TransporteRotaParada[] = stops.map((s, idx) => ({
    ...s,
    ordem: idx + 1,
    distanciaAnteriorKm: Number(legKmList[idx].toFixed(2)),
    tempoDeslocamentoMin: legMinList[idx],
    horarioPrevisto: formatMinutesToHHmm(stopTimesMin[idx]),
  }));

  const firstStopMin = stopTimesMin[0];
  const totalEstimatedMin = Math.max(0, Math.round(anchorMin - firstStopMin));

  return {
    ...rota,
    totalAlunos: updated.length,
    distanciaTotalKm: Number(totalKm.toFixed(2)),
    tempoEstimadoMin: totalEstimatedMin,
    horarioSaidaPrevisto: updated[0].horarioPrevisto,
    horarioChegadaPrevisto: anchorTime,
    paradas: updated,
  };
}

/**
 * Otimiza a sequência de paradas de um único veículo/condutor via TSP (Vizinho Mais Próximo + 2-opt):
 * - Recolha (Ida): inicia no aluno mais distante do Colégio, encadeia pelo vizinho mais próximo com 2-opt
 *   e converge até o Colégio no horário alvo (07:00 ou 13:00).
 * - Entrega (Volta): parte do Colégio no horário de saída (12:00, 13:30 ou 18:00) e encadeia entregas
 *   na sequência geográfica mais curta.
 * Irmãos / paradas no mesmo local (<= 35m) permanecem agrupados na mesma parada.
 */
export function optimizeStopsSequenceForDriver(params: {
  rota: TransporteRota;
  viagem?: TransporteViagem;
  escola?: { lat: number; lng: number } | null;
  tempoParadaPorAlunoMin?: number | null;
  modoRoteirizacao?: TransporteRoteirizacaoModo;
}): TransporteRota {
  const { rota, viagem } = params;
  const targetModo: TransporteRoteirizacaoModo =
    params.modoRoteirizacao || rota.modoRoteirizacao || 'por_condutor';

  const escolaCoord =
    params.escola && isValidCoordPair(params.escola.lat, params.escola.lng)
      ? { lat: params.escola.lat, lng: params.escola.lng }
      : { lat: rota.escolaLat, lng: rota.escolaLng };

  const sentido: 'ida' | 'volta' = viagem?.sentido || rota.sentido;

  if (rota.paradas.length <= 1 || !isValidCoordPair(escolaCoord.lat, escolaCoord.lng)) {
    return recalculateRouteMetrics({
      rota: {
        ...rota,
        modoRoteirizacao: targetModo,
        escolaLat: Number(escolaCoord.lat.toFixed(6)),
        escolaLng: Number(escolaCoord.lng.toFixed(6)),
      },
      viagem,
      tempoParadaPorAlunoMin: params.tempoParadaPorAlunoMin,
    });
  }

  interface DriverStopGroup {
    stops: TransporteRotaParada[];
    lat: number;
    lng: number;
    distSchoolKm: number;
  }

  const groups: DriverStopGroup[] = [];
  for (const stop of rota.paradas) {
    const existing = groups.find(
      (g) => haversineDistanceKm(g, stop) <= SAME_LOCATION_THRESHOLD_KM
    );
    if (existing) {
      existing.stops.push(stop);
    } else {
      groups.push({
        stops: [stop],
        lat: stop.lat,
        lng: stop.lng,
        distSchoolKm: estimateRoadDistanceKm(stop, escolaCoord),
      });
    }
  }

  groups.forEach((g) => {
    g.stops.sort((a, b) => a.alunoNome.localeCompare(b.alunoNome, 'pt-BR'));
  });

  if (groups.length <= 1) {
    const flattened = groups.flatMap((g) => g.stops);
    return recalculateRouteMetrics({
      rota: {
        ...rota,
        modoRoteirizacao: targetModo,
        escolaLat: Number(escolaCoord.lat.toFixed(6)),
        escolaLng: Number(escolaCoord.lng.toFixed(6)),
        paradas: flattened,
      },
      viagem,
      tempoParadaPorAlunoMin: params.tempoParadaPorAlunoMin,
    });
  }

  const distGroups = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
    estimateRoadDistanceKm(a, b);

  // 1) Construção inicial via Vizinho Mais Próximo (Nearest Neighbor)
  const remaining = [...groups];
  const nnRoute: DriverStopGroup[] = [];

  if (sentido === 'ida') {
    // Recolha: inicia no grupo mais distante do Colégio
    let farthestIdx = 0;
    for (let i = 1; i < remaining.length; i++) {
      if (
        remaining[i].distSchoolKm > remaining[farthestIdx].distSchoolKm + 1e-6 ||
        (Math.abs(remaining[i].distSchoolKm - remaining[farthestIdx].distSchoolKm) <= 1e-6 &&
          remaining[i].stops[0].alunoNome.localeCompare(
            remaining[farthestIdx].stops[0].alunoNome,
            'pt-BR'
          ) < 0)
      ) {
        farthestIdx = i;
      }
    }
    let current = remaining.splice(farthestIdx, 1)[0];
    nnRoute.push(current);

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = distGroups(current, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      current = remaining.splice(bestIdx, 1)[0];
      nnRoute.push(current);
    }
  } else {
    // Entrega: parte do Colégio em direção ao vizinho mais próximo em sequência
    let currentPos: { lat: number; lng: number } = escolaCoord;
    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = distGroups(currentPos, remaining[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const next = remaining.splice(bestIdx, 1)[0];
      nnRoute.push(next);
      currentPos = next;
    }
  }

  // 2) Refinamento 2-opt sobre a cadeia TSP aberta
  const route = [...nnRoute];
  const m = route.length;
  if (m >= 3) {
    // Na Ida preservamos o ponto de partida mais distante (i >= 1) e otimizamos os trechos até o Colégio;
    // na Volta otimizamos todos os trechos a partir do Colégio (i >= 0).
    const minStartIdx = sentido === 'ida' ? 1 : 0;
    let improved = true;
    let guard = 0;
    while (improved && guard < 160) {
      improved = false;
      guard += 1;
      for (let i = minStartIdx; i < m - 1; i++) {
        for (let j = i + 1; j < m; j++) {
          if (i === 0 && j === m - 1) continue;

          const beforePrev =
            i === 0
              ? distGroups(escolaCoord, route[0])
              : distGroups(route[i - 1], route[i]);

          const beforeNext =
            j === m - 1
              ? sentido === 'ida'
                ? distGroups(route[m - 1], escolaCoord)
                : 0
              : distGroups(route[j], route[j + 1]);

          const afterPrev =
            i === 0
              ? distGroups(escolaCoord, route[j])
              : distGroups(route[i - 1], route[j]);

          const afterNext =
            j === m - 1
              ? sentido === 'ida'
                ? distGroups(route[i], escolaCoord)
                : 0
              : distGroups(route[i], route[j + 1]);

          if (afterPrev + afterNext < beforePrev + beforeNext - 1e-6) {
            const candidate = [
              ...route.slice(0, i),
              ...route.slice(i, j + 1).reverse(),
              ...route.slice(j + 1),
            ];
            route.splice(0, m, ...candidate);
            improved = true;
          }
        }
      }
    }
  }

  const orderedParadas = route.flatMap((g) => g.stops);
  return recalculateRouteMetrics({
    rota: {
      ...rota,
      modoRoteirizacao: targetModo,
      escolaLat: Number(escolaCoord.lat.toFixed(6)),
      escolaLng: Number(escolaCoord.lng.toFixed(6)),
      paradas: orderedParadas,
    },
    viagem,
    tempoParadaPorAlunoMin: params.tempoParadaPorAlunoMin,
  });
}

export interface IdaOriginInfo {
  veiculoId: string;
  veiculoIdentificacao: string;
  condutorNome: string;
  viagemId: string;
}

export function buildIdaOriginMapForYear(
  rotasIda: TransporteRota[] | undefined,
  anoLetivo: number
): Map<string, IdaOriginInfo> {
  const map = new Map<string, IdaOriginInfo>();
  if (!Array.isArray(rotasIda) || rotasIda.length === 0) return map;

  const targetAno = normalizeAnoLetivo(anoLetivo);
  const sorted = [...rotasIda]
    .filter(
      (r) =>
        r.sentido === 'ida' &&
        normalizeAnoLetivo(r.anoLetivo, targetAno) === targetAno
    )
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'confirmada' ? 1 : -1;
      }
      return a.viagemId.localeCompare(b.viagemId, 'pt-BR');
    });

  for (const rota of sorted) {
    for (const p of rota.paradas || []) {
      if (!p.alunoId) continue;
      map.set(p.alunoId, {
        veiculoId: rota.veiculoId,
        veiculoIdentificacao: rota.veiculoIdentificacao,
        condutorNome: rota.condutorNome || '',
        viagemId: rota.viagemId,
      });
    }
  }

  return map;
}

export interface MergedSobeDesceStop extends TransporteRotaParada {
  acaoEfetiva: 'desembarque' | 'embarque';
  lotacaoAposEfetiva: number;
  origemRotaId: string;
  origemSentido: 'ida' | 'volta';
}

export interface MergedSobeDesceTimeline {
  paradas: MergedSobeDesceStop[];
  initialOnboard: number;
  peakOnboard: number;
  totalDesembarques: number;
  totalEmbarques: number;
  horarioSaidaPrevisto: string;
  horarioChegadaPrevisto: string;
  distanciaTotalKm: number;
  tempoEstimadoMin: number;
  isCombined: boolean;
}

/**
 * Mescla cronologicamente as paradas de um veículo no circuito Sobe-Desce (12:00 / 13:00)
 * para exibição em cards, mapas e Folhas de Bordo, mantendo compatibilidade caso não haja parceira.
 */
export function mergeSobeDesceParadasForDisplay(
  primaryRota: TransporteRota,
  partnerRota?: TransporteRota | null
): MergedSobeDesceTimeline {
  const defaultActionPrimary: 'desembarque' | 'embarque' =
    primaryRota.sentido === 'volta' ? 'desembarque' : 'embarque';

  const annotatedPrimary = (primaryRota.paradas || []).map((p) => ({
    ...p,
    acaoEfetiva: (p.sobeDesceAcao || defaultActionPrimary) as
      | 'desembarque'
      | 'embarque',
    origemRotaId: primaryRota.id,
    origemSentido: primaryRota.sentido,
  }));

  const defaultActionPartner: 'desembarque' | 'embarque' = partnerRota
    ? partnerRota.sentido === 'volta'
      ? 'desembarque'
      : 'embarque'
    : 'embarque';

  const annotatedPartner = (partnerRota?.paradas || []).map((p) => ({
    ...p,
    acaoEfetiva: (p.sobeDesceAcao || defaultActionPartner) as
      | 'desembarque'
      | 'embarque',
    origemRotaId: partnerRota!.id,
    origemSentido: partnerRota!.sentido,
  }));

  const combined = [...annotatedPrimary, ...annotatedPartner].sort((a, b) => {
    const ordA =
      typeof a.sobeDesceOrdem === 'number' && Number.isFinite(a.sobeDesceOrdem)
        ? a.sobeDesceOrdem
        : Number.MAX_SAFE_INTEGER;
    const ordB =
      typeof b.sobeDesceOrdem === 'number' && Number.isFinite(b.sobeDesceOrdem)
        ? b.sobeDesceOrdem
        : Number.MAX_SAFE_INTEGER;
    if (ordA !== ordB) return ordA - ordB;
    const timeCmp = String(a.horarioPrevisto || '').localeCompare(
      String(b.horarioPrevisto || '')
    );
    if (timeCmp !== 0) return timeCmp;
    return a.ordem - b.ordem;
  });

  const totalDesembarques = combined.filter(
    (s) => s.acaoEfetiva === 'desembarque'
  ).length;
  const totalEmbarques = combined.filter(
    (s) => s.acaoEfetiva === 'embarque'
  ).length;

  let onboard = totalDesembarques;
  let peakOnboard = onboard;

  const paradas: MergedSobeDesceStop[] = combined.map((item, idx) => {
    onboard += item.acaoEfetiva === 'desembarque' ? -1 : 1;
    if (onboard > peakOnboard) peakOnboard = onboard;
    return {
      ...item,
      sobeDesceAcao: item.acaoEfetiva,
      sobeDesceOrdem: item.sobeDesceOrdem ?? idx + 1,
      sobeDesceLotacaoApos:
        typeof item.sobeDesceLotacaoApos === 'number' &&
        Number.isFinite(item.sobeDesceLotacaoApos)
          ? item.sobeDesceLotacaoApos
          : Math.max(0, onboard),
      lotacaoAposEfetiva: Math.max(0, onboard),
    };
  });

  const isCombined = Boolean(partnerRota && annotatedPartner.length > 0 && annotatedPrimary.length > 0);
  const startTime =
    (isCombined
      ? primaryRota.horarioSaidaPrevisto || partnerRota?.horarioSaidaPrevisto
      : primaryRota.horarioSaidaPrevisto) || '12:00';
  const endTime =
    (isCombined
      ? primaryRota.horarioChegadaPrevisto || partnerRota?.horarioChegadaPrevisto
      : primaryRota.horarioChegadaPrevisto) || '13:00';

  return {
    paradas,
    initialOnboard: totalDesembarques,
    peakOnboard:
      typeof primaryRota.sobeDesceLotacaoPico === 'number' &&
      Number.isFinite(primaryRota.sobeDesceLotacaoPico)
        ? Math.max(peakOnboard, primaryRota.sobeDesceLotacaoPico)
        : peakOnboard,
    totalDesembarques,
    totalEmbarques,
    horarioSaidaPrevisto: startTime,
    horarioChegadaPrevisto: endTime,
    distanciaTotalKm: primaryRota.distanciaTotalKm,
    tempoEstimadoMin: primaryRota.tempoEstimadoMin,
    isCombined,
  };
}

/**
 * Recalcula métricas e horários de um circuito Sobe-Desce (12:00 -> 13:00) a partir da lista combinada
 * em ordem cronológica, mantendo cada documento Firestore com <= veiculoCapacidade paradas.
 */
export function recalculateSobeDesceRoutePair(params: {
  voltaRota: TransporteRota;
  idaRota: TransporteRota;
  orderedCombinedStops: MergedSobeDesceStop[];
  tempoParadaPorAlunoMin?: number | null;
}): {
  voltaRota: TransporteRota;
  idaRota: TransporteRota;
  capacityViolationAtOrder: number | null;
} {
  const { voltaRota, idaRota, orderedCombinedStops } = params;
  const dwellMin =
    typeof params.tempoParadaPorAlunoMin === 'number' &&
    Number.isFinite(params.tempoParadaPorAlunoMin) &&
    params.tempoParadaPorAlunoMin >= 0
      ? Math.round(params.tempoParadaPorAlunoMin)
      : DEFAULT_STOP_DWELL_MIN;

  const escola = { lat: voltaRota.escolaLat, lng: voltaRota.escolaLng };
  const startMin = parseHHmmToMinutes('12:00');
  const totalDrops = orderedCombinedStops.filter(
    (s) => s.acaoEfetiva === 'desembarque'
  ).length;
  const totalPicks = orderedCombinedStops.length - totalDrops;
  const cap = Math.max(1, Math.min(voltaRota.veiculoCapacidade, idaRota.veiculoCapacidade));

  let onboard = totalDrops;
  let peakOnboard = onboard;
  let capacityViolationAtOrder: number | null = onboard > cap ? 0 : null;
  let totalKm = 0;
  let totalMin = 0;
  let cursorMin = startMin;

  const updatedVoltaParadas: TransporteRotaParada[] = [];
  const updatedIdaParadas: TransporteRotaParada[] = [];

  for (let i = 0; i < orderedCombinedStops.length; i++) {
    const stop = orderedCombinedStops[i];
    const prevPoint = i === 0 ? escola : orderedCombinedStops[i - 1];
    const legKm = estimateRoadDistanceKm(prevPoint, stop);
    const legMin = estimateTravelMinutes(legKm);
    const waitMin = i > 0 && legKm > 0 ? dwellMin : 0;

    cursorMin += waitMin + legMin;
    totalKm += legKm;
    totalMin += waitMin + legMin;

    onboard += stop.acaoEfetiva === 'desembarque' ? -1 : 1;
    if (onboard > peakOnboard) peakOnboard = onboard;
    if (onboard > cap && capacityViolationAtOrder === null) {
      capacityViolationAtOrder = i + 1;
    }

    const baseUpdated: TransporteRotaParada = {
      ordem:
        stop.acaoEfetiva === 'desembarque'
          ? updatedVoltaParadas.length + 1
          : updatedIdaParadas.length + 1,
      alunoId: stop.alunoId,
      alunoNome: stop.alunoNome,
      turma: stop.turma,
      segmento: stop.segmento,
      responsavelNome: stop.responsavelNome ?? null,
      responsavelTelefone: stop.responsavelTelefone ?? null,
      enderecoTexto: stop.enderecoTexto,
      bairro: stop.bairro ?? null,
      cidade: stop.cidade ?? null,
      lat: stop.lat,
      lng: stop.lng,
      origemCoordenada: stop.origemCoordenada,
      distanciaAnteriorKm: Number(legKm.toFixed(2)),
      tempoDeslocamentoMin: legMin,
      horarioPrevisto: formatMinutesToHHmm(cursorMin),
      sobeDesceAcao: stop.acaoEfetiva,
      sobeDesceOrdem: i + 1,
      sobeDesceLotacaoApos: Math.max(0, onboard),
      ...(stop.idaVeiculoId
        ? {
            idaVeiculoId: stop.idaVeiculoId,
            idaVeiculoIdentificacao: stop.idaVeiculoIdentificacao ?? null,
            idaCondutorNome: stop.idaCondutorNome ?? null,
            manteveVeiculoIda: stop.manteveVeiculoIda ?? null,
            motivoRealocacaoVolta: stop.motivoRealocacaoVolta ?? null,
          }
        : {}),
    };

    if (stop.acaoEfetiva === 'desembarque') {
      updatedVoltaParadas.push(baseUpdated);
    } else {
      updatedIdaParadas.push(baseUpdated);
    }
  }

  if (orderedCombinedStops.length > 0) {
    const returnKm = estimateRoadDistanceKm(
      orderedCombinedStops[orderedCombinedStops.length - 1],
      escola
    );
    const returnMin = estimateTravelMinutes(returnKm);
    totalKm += returnKm;
    totalMin += returnMin;
    cursorMin += returnMin;
  }

  const arrivalTime =
    orderedCombinedStops.length > 0 ? formatMinutesToHHmm(cursorMin) : '12:00';
  const roundedKm = Number(totalKm.toFixed(2));
  const roundedMin = Math.max(0, Math.round(totalMin));
  const activeBoth = updatedVoltaParadas.length > 0 && updatedIdaParadas.length > 0;

  return {
    voltaRota: {
      ...voltaRota,
      totalAlunos: updatedVoltaParadas.length,
      distanciaTotalKm: roundedKm,
      tempoEstimadoMin: roundedMin,
      horarioSaidaPrevisto: '12:00',
      horarioChegadaPrevisto: arrivalTime,
      paradas: updatedVoltaParadas,
      sobeDesceAtivo: activeBoth,
      sobeDesceParceiraViagemId: activeBoth ? idaRota.viagemId : null,
      sobeDesceTotalDesembarques: totalDrops,
      sobeDesceTotalEmbarques: totalPicks,
      sobeDesceLotacaoPico: peakOnboard,
    },
    idaRota: {
      ...idaRota,
      totalAlunos: updatedIdaParadas.length,
      distanciaTotalKm: roundedKm,
      tempoEstimadoMin: roundedMin,
      horarioSaidaPrevisto: '12:00',
      horarioChegadaPrevisto: arrivalTime,
      paradas: updatedIdaParadas,
      sobeDesceAtivo: activeBoth,
      sobeDesceParceiraViagemId: activeBoth ? voltaRota.viagemId : null,
      sobeDesceTotalDesembarques: totalDrops,
      sobeDesceTotalEmbarques: totalPicks,
      sobeDesceLotacaoPico: peakOnboard,
    },
    capacityViolationAtOrder,
  };
}

interface SobeDesceClusterItem {
  kind: 'desembarque' | 'embarque';
  cluster: StopCluster;
}

function isSobeDesceSequenceCapacityValid(
  sequence: SobeDesceClusterItem[],
  initialDropStudentsCount: number,
  capacidade: number
): boolean {
  let onboard = initialDropStudentsCount;
  if (onboard > capacidade) return false;
  for (let i = 0; i < sequence.length; i++) {
    const item = sequence[i];
    if (item.kind === 'desembarque') {
      onboard -= item.cluster.students.length;
    } else {
      onboard += item.cluster.students.length;
      if (onboard > capacidade) return false;
    }
  }
  return onboard <= capacidade;
}

function evaluateSobeDesceClosedLoop(
  sequence: SobeDesceClusterItem[],
  initialDropStudentsCount: number,
  capacidade: number,
  escola: { lat: number; lng: number },
  dwellMin: number
): {
  validCapacity: boolean;
  distanciaTotalKm: number;
  tempoEstimadoMin: number;
  peakOnboard: number;
  angularSpanRad: number;
} {
  if (sequence.length === 0) {
    return {
      validCapacity: initialDropStudentsCount <= capacidade,
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      peakOnboard: initialDropStudentsCount,
      angularSpanRad: 0,
    };
  }

  let onboard = initialDropStudentsCount;
  let peakOnboard = onboard;
  let validCapacity = onboard <= capacidade;
  let totalKm = 0;
  let totalMin = 0;

  for (let i = 0; i < sequence.length; i++) {
    const item = sequence[i];
    const prev = i === 0 ? escola : sequence[i - 1].cluster;
    const legKm = estimateRoadDistanceKm(prev, item.cluster);
    const legMin = estimateTravelMinutes(legKm);
    const stopWait = i > 0 && legKm > 0 ? dwellMin : 0;
    totalKm += legKm;
    totalMin += legMin + stopWait;

    if (item.kind === 'desembarque') {
      onboard -= item.cluster.students.length;
    } else {
      onboard += item.cluster.students.length;
      if (onboard > peakOnboard) peakOnboard = onboard;
      if (onboard > capacidade) validCapacity = false;
    }
  }

  const returnKm = estimateRoadDistanceKm(
    sequence[sequence.length - 1].cluster,
    escola
  );
  totalKm += returnKm;
  totalMin += estimateTravelMinutes(returnKm);

  return {
    validCapacity,
    distanciaTotalKm: Number(totalKm.toFixed(2)),
    tempoEstimadoMin: Math.max(0, Math.round(totalMin)),
    peakOnboard,
    angularSpanRad: computeAngularSpanRad(sequence.map((s) => s.cluster)),
  };
}

function sequenceSobeDesceForVehicle(params: {
  dropClusters: StopCluster[];
  pickClusters: StopCluster[];
  capacidade: number;
  escola: { lat: number; lng: number };
  dwellMin: number;
  modoRoteirizacao: TransporteRoteirizacaoModo;
}): {
  sequence: SobeDesceClusterItem[];
  distanciaTotalKm: number;
  tempoEstimadoMin: number;
  peakOnboard: number;
  angularSpanRad: number;
  validCapacity: boolean;
} {
  const {
    dropClusters,
    pickClusters,
    capacidade,
    escola,
    dwellMin,
    modoRoteirizacao,
  } = params;

  const initialDropSeats = dropClusters.reduce(
    (s, c) => s + c.students.length,
    0
  );
  const totalPickSeats = pickClusters.reduce(
    (s, c) => s + c.students.length,
    0
  );

  if (dropClusters.length === 0 && pickClusters.length === 0) {
    return {
      sequence: [],
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      peakOnboard: 0,
      angularSpanRad: 0,
      validCapacity: true,
    };
  }

  if (initialDropSeats > capacidade || totalPickSeats > capacidade) {
    return {
      sequence: [],
      distanciaTotalKm: Infinity,
      tempoEstimadoMin: Infinity,
      peakOnboard: Math.max(initialDropSeats, totalPickSeats),
      angularSpanRad: Infinity,
      validCapacity: false,
    };
  }

  const runCapacityConstrainedTwoOpt = (
    initial: SobeDesceClusterItem[]
  ): SobeDesceClusterItem[] => {
    const route = [...initial];
    const n = route.length;
    if (n <= 2) return route;

    let bestEval = evaluateSobeDesceClosedLoop(
      route,
      initialDropSeats,
      capacidade,
      escola,
      dwellMin
    );
    if (!bestEval.validCapacity) return route;

    let improved = true;
    let guard = 0;
    while (improved && guard < 120) {
      improved = false;
      guard += 1;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const candidate = [
            ...route.slice(0, i),
            ...route.slice(i, j + 1).reverse(),
            ...route.slice(j + 1),
          ];
          if (
            !isSobeDesceSequenceCapacityValid(
              candidate,
              initialDropSeats,
              capacidade
            )
          ) {
            continue;
          }
          const candEval = evaluateSobeDesceClosedLoop(
            candidate,
            initialDropSeats,
            capacidade,
            escola,
            dwellMin
          );
          if (candEval.distanciaTotalKm + 0.01 < bestEval.distanciaTotalKm) {
            route.splice(0, n, ...candidate);
            bestEval = candEval;
            improved = true;
          }
        }
      }
    }
    return route;
  };

  const candidates: SobeDesceClusterItem[][] = [];

  // Candidato 1: Entrega completa -> Recolha no retorno (garantidamente viável em capacidade)
  const orderedDrops =
    modoRoteirizacao === 'regional_circular'
      ? sequenceClustersCircular(dropClusters, 'volta', escola)
      : sequenceClustersForVehicle(dropClusters, 'volta', escola);
  const orderedPicks =
    modoRoteirizacao === 'regional_circular'
      ? sequenceClustersCircular(pickClusters, 'ida', escola)
      : sequenceClustersForVehicle(pickClusters, 'ida', escola);

  candidates.push([
    ...orderedDrops.map((c) => ({ kind: 'desembarque' as const, cluster: c })),
    ...orderedPicks.map((c) => ({ kind: 'embarque' as const, cluster: c })),
  ]);

  // Candidato 2: Sobe-Desce intercalado pelo vizinho mais próximo respeitando lotação instantânea <= capacidade
  if (dropClusters.length > 0 && pickClusters.length > 0) {
    const remaining: SobeDesceClusterItem[] = [
      ...dropClusters.map((c) => ({ kind: 'desembarque' as const, cluster: c })),
      ...pickClusters.map((c) => ({ kind: 'embarque' as const, cluster: c })),
    ];
    const greedySeq: SobeDesceClusterItem[] = [];
    let currentPos: { lat: number; lng: number } = escola;
    let onboard = initialDropSeats;

    while (remaining.length > 0) {
      let bestIdx = -1;
      let bestScore = Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const item = remaining[i];
        if (
          item.kind === 'embarque' &&
          onboard + item.cluster.students.length > capacidade
        ) {
          continue;
        }
        const legKm = estimateRoadDistanceKm(currentPos, item.cluster);
        // Pequena preferência por liberar assentos no início e convergir à escola no final
        const dropPriorityBias =
          item.kind === 'desembarque' && onboard >= capacidade * 0.75
            ? -0.4
            : 0;
        const score = legKm + dropPriorityBias;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      if (bestIdx === -1) break;
      const chosen = remaining.splice(bestIdx, 1)[0];
      greedySeq.push(chosen);
      currentPos = chosen.cluster;
      onboard +=
        chosen.kind === 'desembarque'
          ? -chosen.cluster.students.length
          : chosen.cluster.students.length;
    }

    if (
      remaining.length === 0 &&
      isSobeDesceSequenceCapacityValid(greedySeq, initialDropSeats, capacidade)
    ) {
      candidates.push(greedySeq);
    }
  }

  // Candidato 3: Circuito angular ao redor do centróide da região (ideal para laço circular)
  if (dropClusters.length > 0 && pickClusters.length > 0) {
    const allItems: SobeDesceClusterItem[] = [
      ...dropClusters.map((c) => ({ kind: 'desembarque' as const, cluster: c })),
      ...pickClusters.map((c) => ({ kind: 'embarque' as const, cluster: c })),
    ];
    const centLat =
      allItems.reduce((s, it) => s + it.cluster.lat, 0) / allItems.length;
    const centLng =
      allItems.reduce((s, it) => s + it.cluster.lng, 0) / allItems.length;

    const sortedItems = [...allItems].sort((a, b) => {
      const angA = Math.atan2(a.cluster.lat - centLat, a.cluster.lng - centLng);
      const angB = Math.atan2(b.cluster.lat - centLat, b.cluster.lng - centLng);
      if (Math.abs(angA - angB) > 1e-4) return angA - angB;
      if (a.kind !== b.kind) return a.kind === 'desembarque' ? -1 : 1;
      return a.cluster.distSchoolKm - b.cluster.distSchoolKm;
    });

    let nearestIdx = 0;
    let nearestDist = Infinity;
    sortedItems.forEach((it, idx) => {
      if (it.cluster.distSchoolKm < nearestDist) {
        nearestDist = it.cluster.distSchoolKm;
        nearestIdx = idx;
      }
    });

    const cwLoop = [
      ...sortedItems.slice(nearestIdx),
      ...sortedItems.slice(0, nearestIdx),
    ];
    const ccwLoop = [
      ...sortedItems.slice(0, nearestIdx + 1).reverse(),
      ...sortedItems.slice(nearestIdx + 1).reverse(),
    ];

    const repairCapacityInOrder = (
      rawOrder: SobeDesceClusterItem[]
    ): SobeDesceClusterItem[] => {
      const pending = [...rawOrder];
      const fixed: SobeDesceClusterItem[] = [];
      let onboard = initialDropSeats;
      while (pending.length > 0) {
        let pickIdx = pending.findIndex(
          (it) =>
            it.kind === 'desembarque' ||
            onboard + it.cluster.students.length <= capacidade
        );
        if (pickIdx === -1) pickIdx = 0;
        const next = pending.splice(pickIdx, 1)[0];
        fixed.push(next);
        onboard +=
          next.kind === 'desembarque'
            ? -next.cluster.students.length
            : next.cluster.students.length;
      }
      return fixed;
    };

    candidates.push(repairCapacityInOrder(cwLoop), repairCapacityInOrder(ccwLoop));
  }

  let bestSequence = candidates[0];
  let bestMetrics = evaluateSobeDesceClosedLoop(
    bestSequence,
    initialDropSeats,
    capacidade,
    escola,
    dwellMin
  );

  for (const cand of candidates) {
    if (!isSobeDesceSequenceCapacityValid(cand, initialDropSeats, capacidade)) {
      continue;
    }
    const polished = runCapacityConstrainedTwoOpt(cand);
    const metrics = evaluateSobeDesceClosedLoop(
      polished,
      initialDropSeats,
      capacidade,
      escola,
      dwellMin
    );
    if (
      metrics.validCapacity &&
      (!bestMetrics.validCapacity ||
        metrics.distanciaTotalKm < bestMetrics.distanciaTotalKm - 1e-6)
    ) {
      bestSequence = polished;
      bestMetrics = metrics;
    }
  }

  return {
    sequence: bestSequence,
    ...bestMetrics,
  };
}

/**
 * Co-otimização Sobe-Desce para as viagens integradas das 12:00 (Volta/entrega) + 13:00 (Ida/recolha).
 * Garante que em nenhum instante do circuito a lotação a bordo exceda a capacidade do veículo,
 * respeita o retorno ao colégio até 13:00 (<= 60 min) e armazena cada sentido em seu documento próprio.
 */
function optimizeSobeDesce1200Trips(params: {
  request: RoteirizacaoOptimizeRequest;
  selectedViagem: TransporteViagem;
  partnerViagem: TransporteViagem;
  normalizedAno: number;
  modoRoteirizacao: TransporteRoteirizacaoModo;
  dwellMin: number;
  nowIso: string;
}): RoteirizacaoOptimizeResponse | null {
  const {
    request,
    selectedViagem,
    partnerViagem,
    normalizedAno,
    modoRoteirizacao,
    dwellMin,
    nowIso,
  } = params;
  const {
    escola,
    alunos,
    enderecos,
    veiculos,
    rotasTravadas,
    rotasIda,
    allViagens,
  } = request;

  const voltaViagem =
    selectedViagem.sentido === 'volta' ? selectedViagem : partnerViagem;
  const idaViagem =
    selectedViagem.sentido === 'ida' ? selectedViagem : partnerViagem;

  const voltaExt = extractEligibleStudentsForTrip({
    anoLetivo: normalizedAno,
    viagem: voltaViagem,
    alunos,
    enderecos,
    escola,
    allViagens,
  });
  const idaExt = extractEligibleStudentsForTrip({
    anoLetivo: normalizedAno,
    viagem: idaViagem,
    alunos,
    enderecos,
    escola,
    allViagens,
  });

  // Se apenas um dos sentidos possui alunos elegíveis, usa otimização padrão de viagem única
  if (voltaExt.eligible.length === 0 || idaExt.eligible.length === 0) {
    return null;
  }

  const filterLockedForTrip = (
    targetTrip: TransporteViagem,
    outliers: TransporteRotaOutlier[]
  ): TransporteRota[] => {
    const outlierSet = new Set(outliers.map((o) => o.alunoId));
    return (rotasTravadas || [])
      .filter(
        (r) =>
          r.status === 'confirmada' &&
          r.viagemId === targetTrip.id &&
          normalizeAnoLetivo(r.anoLetivo, normalizedAno) === normalizedAno
      )
      .map((r) => {
        const clean = (r.paradas || []).filter((p) => !outlierSet.has(p.alunoId));
        return clean.length === r.paradas.length
          ? r
          : { ...r, paradas: clean, totalAlunos: clean.length };
      });
  };

  const lockedVolta = filterLockedForTrip(voltaViagem, voltaExt.outliersBloqueados);
  const lockedIda = filterLockedForTrip(idaViagem, idaExt.outliersBloqueados);

  const lockedVehicleIds = new Set<string>();
  const lockedVoltaAlunoIds = new Set<string>();
  const lockedIdaAlunoIds = new Set<string>();
  lockedVolta.forEach((r) => {
    lockedVehicleIds.add(r.veiculoId);
    r.paradas.forEach((p) => lockedVoltaAlunoIds.add(p.alunoId));
  });
  lockedIda.forEach((r) => {
    lockedVehicleIds.add(r.veiculoId);
    r.paradas.forEach((p) => lockedIdaAlunoIds.add(p.alunoId));
  });

  const unlockedVoltaEligible = voltaExt.eligible.filter(
    (item) => !lockedVoltaAlunoIds.has(item.aluno.id)
  );
  const unlockedIdaEligible = idaExt.eligible.filter(
    (item) => !lockedIdaAlunoIds.has(item.aluno.id)
  );

  const activeVehicles = veiculos
    .filter(
      (v) =>
        v.ativo &&
        v.statusOperacional !== 'reserva' &&
        Number(v.capacidade) > 0 &&
        !lockedVehicleIds.has(v.id)
    )
    .sort(
      (a, b) =>
        Number(b.capacidade) - Number(a.capacidade) ||
        String(a.carro || a.identificacao).localeCompare(
          String(b.carro || b.identificacao),
          'pt-BR',
          { numeric: true }
        )
    );

  const allActiveCapacity = veiculos
    .filter((v) => v.ativo && v.statusOperacional !== 'reserva' && Number(v.capacidade) > 0)
    .reduce((sum, v) => sum + Math.round(Number(v.capacidade)), 0);

  if (activeVehicles.length === 0) {
    const mapLocked = (list: TransporteRota[], trip: TransporteViagem) =>
      list.map((r) =>
        recalculateRouteMetrics({
          rota: r,
          viagem: trip,
          tempoParadaPorAlunoMin: request.config?.tempoParadaPorAlunoMin,
        })
      );
    const voltaRotas = mapLocked(lockedVolta, voltaViagem);
    const idaRotas = mapLocked(lockedIda, idaViagem);

    const buildNoVehicleExc = (
      items: EligibleTripStudent[],
      lockedList: TransporteRota[]
    ): TransporteRotaExcedente[] =>
      items.map((s) => ({
        alunoId: s.aluno.id,
        alunoNome: s.aluno.nome,
        turma: s.aluno.turma,
        enderecoTexto: s.enderecoTexto,
        motivo:
          lockedList.length > 0
            ? 'Todas as rotas disponíveis nesta viagem estão confirmadas/travadas.'
            : 'Nenhum veículo ativo cadastrado para atender a viagem.',
      }));

    const voltaExc = buildNoVehicleExc(unlockedVoltaEligible, lockedVolta);
    const idaExc = buildNoVehicleExc(unlockedIdaEligible, lockedIda);
    const isSelVolta = selectedViagem.id === voltaViagem.id;

    return {
      rotas: isSelVolta ? voltaRotas : idaRotas,
      excedentes: isSelVolta ? voltaExc : idaExc,
      semCoordenadas: isSelVolta ? voltaExt.semCoordenadas : idaExt.semCoordenadas,
      outliersBloqueados: isSelVolta
        ? voltaExt.outliersBloqueados
        : idaExt.outliersBloqueados,
      totalElegiveis: isSelVolta ? voltaExt.eligible.length : idaExt.eligible.length,
      totalAlocados: isSelVolta
        ? voltaExt.eligible.length - unlockedVoltaEligible.length
        : idaExt.eligible.length - unlockedIdaEligible.length,
      capacidadeTotalFrota: allActiveCapacity,
      viagemParceiraId: partnerViagem.id,
      viagemParceiraNome: partnerViagem.nome,
      rotasSobeDesceParceira: isSelVolta ? idaRotas : voltaRotas,
      excedentesParceira: isSelVolta ? idaExc : voltaExc,
      semCoordenadasParceira: isSelVolta
        ? idaExt.semCoordenadas
        : voltaExt.semCoordenadas,
      outliersBloqueadosParceira: isSelVolta
        ? idaExt.outliersBloqueados
        : voltaExt.outliersBloqueados,
      totalElegiveisParceira: isSelVolta
        ? idaExt.eligible.length
        : voltaExt.eligible.length,
      totalAlocadosParceira: isSelVolta
        ? idaExt.eligible.length - unlockedIdaEligible.length
        : voltaExt.eligible.length - unlockedVoltaEligible.length,
    };
  }

  const idaOriginByAlunoId = buildIdaOriginMapForYear(rotasIda, normalizedAno);
  const maxVehicleCap = Math.max(
    ...activeVehicles.map((v) => Math.round(Number(v.capacidade)))
  );

  const dropClusters = splitOversizedClusters(
    buildStopClusters(unlockedVoltaEligible, escola),
    maxVehicleCap
  ).map((c) => ({ kind: 'desembarque' as const, cluster: c }));

  const pickClusters = splitOversizedClusters(
    buildStopClusters(unlockedIdaEligible, escola),
    maxVehicleCap
  ).map((c) => ({ kind: 'embarque' as const, cluster: c }));

  interface SobeDesceBucket {
    veiculo: TransporteVeiculo;
    capacidade: number;
    corHex: string;
    dropClusters: StopCluster[];
    pickClusters: StopCluster[];
    dropSeats: number;
    pickSeats: number;
    cachedEval: ReturnType<typeof sequenceSobeDesceForVehicle>;
  }

  const buckets: SobeDesceBucket[] = activeVehicles.map((v, idx) => ({
    veiculo: v,
    capacidade: Math.round(Number(v.capacidade)),
    corHex:
      ROUTE_VEHICLE_COLORS[(lockedVolta.length + lockedIda.length + idx) % ROUTE_VEHICLE_COLORS.length],
    dropClusters: [],
    pickClusters: [],
    dropSeats: 0,
    pickSeats: 0,
    cachedEval: {
      sequence: [],
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      peakOnboard: 0,
      angularSpanRad: 0,
      validCapacity: true,
    },
  }));

  const getBucketCentroid = (b: SobeDesceBucket): { lat: number; lng: number } | null => {
    const all = [...b.dropClusters, ...b.pickClusters];
    if (all.length === 0) return null;
    return {
      lat: all.reduce((s, c) => s + c.lat, 0) / all.length,
      lng: all.reduce((s, c) => s + c.lng, 0) / all.length,
    };
  };

  const tryEvaluateSobeDesceAddition = (
    bucket: SobeDesceBucket,
    item: SobeDesceClusterItem
  ): {
    fits: boolean;
    evalResult: ReturnType<typeof sequenceSobeDesceForVehicle>;
    addedKm: number;
  } => {
    const seatDelta = item.cluster.students.length;
    if (item.kind === 'desembarque') {
      if (bucket.dropSeats + seatDelta > bucket.capacidade) {
        return { fits: false, evalResult: bucket.cachedEval, addedKm: Infinity };
      }
    } else if (bucket.pickSeats + seatDelta > bucket.capacidade) {
      return { fits: false, evalResult: bucket.cachedEval, addedKm: Infinity };
    }

    const candDrops =
      item.kind === 'desembarque'
        ? [...bucket.dropClusters, item.cluster]
        : bucket.dropClusters;
    const candPicks =
      item.kind === 'embarque'
        ? [...bucket.pickClusters, item.cluster]
        : bucket.pickClusters;

    const evalResult = sequenceSobeDesceForVehicle({
      dropClusters: candDrops,
      pickClusters: candPicks,
      capacidade: bucket.capacidade,
      escola,
      dwellMin,
      modoRoteirizacao,
    });

    if (!evalResult.validCapacity) {
      return { fits: false, evalResult, addedKm: Infinity };
    }

    const wasEmpty =
      bucket.dropClusters.length === 0 && bucket.pickClusters.length === 0;
    const durationCap =
      candDrops.length > 0 && candPicks.length > 0
        ? SOBE_DESCE_MAX_DURATION_MIN
        : MAX_ROUTE_DURATION_MIN;

    if (
      !wasEmpty &&
      (evalResult.distanciaTotalKm > MAX_ROUTE_DISTANCE_KM ||
        evalResult.tempoEstimadoMin > durationCap)
    ) {
      return { fits: false, evalResult, addedKm: Infinity };
    }

    const addedKm =
      evalResult.distanciaTotalKm - bucket.cachedEval.distanciaTotalKm;
    return { fits: true, evalResult, addedKm };
  };

  const commitSobeDesceItem = (
    bucket: SobeDesceBucket,
    item: SobeDesceClusterItem,
    evalResult: ReturnType<typeof sequenceSobeDesceForVehicle>
  ) => {
    if (item.kind === 'desembarque') {
      bucket.dropClusters.push(item.cluster);
      bucket.dropSeats += item.cluster.students.length;
    } else {
      bucket.pickClusters.push(item.cluster);
      bucket.pickSeats += item.cluster.students.length;
    }
    bucket.cachedEval = evalResult;
  };

  const excedentesVolta: TransporteRotaExcedente[] = [];
  const excedentesIda: TransporteRotaExcedente[] = [];
  const anchoredVehicleByClusterId = new Map<string, string>();
  const reallocationReasonByClusterId = new Map<string, string>();

  const recordExcedente = (
    item: SobeDesceClusterItem,
    studentStartIdx: number,
    reason: string
  ) => {
    const targetArr =
      item.kind === 'desembarque' ? excedentesVolta : excedentesIda;
    for (let k = studentStartIdx; k < item.cluster.students.length; k++) {
      const exc = item.cluster.students[k];
      targetArr.push({
        alunoId: exc.aluno.id,
        alunoNome: exc.aluno.nome,
        turma: exc.aluno.turma,
        enderecoTexto: exc.enderecoTexto,
        motivo: reason,
      });
    }
  };

  // Juntar todos os pontos (desembarques 12h + embarques 13h) para planejar por região/corredor
  const allCombinedItems: SobeDesceClusterItem[] = [...dropClusters, ...pickClusters].sort(
    (a, b) => a.cluster.angle - b.cluster.angle || a.cluster.radialKm - b.cluster.radialKm
  );

  // 1) Se modo regional_circular com regiaoRota cadastrada, ancorar entregas e recolhas da região no mesmo carro
  const unfixedItems: SobeDesceClusterItem[] = [];
  if (modoRoteirizacao === 'regional_circular') {
    const fixedRegionBuckets = buckets
      .map((bucket) => ({
        bucket,
        keywords: parseRegionKeywords(bucket.veiculo.regiaoRota),
      }))
      .filter((entry) => entry.keywords.length > 0);

    for (const item of allCombinedItems) {
      const matching = fixedRegionBuckets.filter((entry) =>
        clusterMatchesRegionKeywords(item.cluster, entry.keywords)
      );
      if (matching.length === 0) {
        unfixedItems.push(item);
        continue;
      }

      let bestEntry: (typeof matching)[number] | null = null;
      let bestEval: ReturnType<typeof sequenceSobeDesceForVehicle> | null = null;
      let bestScore = Infinity;

      for (const entry of matching) {
        const res = tryEvaluateSobeDesceAddition(entry.bucket, item);
        if (!res.fits) continue;
        const cent = getBucketCentroid(entry.bucket) || item.cluster;
        const dist = estimateRoadDistanceKm(item.cluster, cent);
        const oppositeActiveBonus =
          (item.kind === 'desembarque' && entry.bucket.pickClusters.length > 0) ||
          (item.kind === 'embarque' && entry.bucket.dropClusters.length > 0)
            ? -2.0
            : 0;
        const score = dist * 1.4 + res.addedKm + oppositeActiveBonus;
        if (score < bestScore) {
          bestScore = score;
          bestEntry = entry;
          bestEval = res.evalResult;
        }
      }

      if (bestEntry && bestEval) {
        commitSobeDesceItem(bestEntry.bucket, item, bestEval);
        anchoredVehicleByClusterId.set(item.cluster.id, bestEntry.bucket.veiculo.id);
      } else {
        unfixedItems.push(item);
      }
    }
  } else {
    unfixedItems.push(...allCombinedItems);
  }

  // 2) Criar zonas/setores geográficos conjuntos (Farthest-First) combinando entregas e recolhas da mesma área
  const remainingZonePool =
    modoRoteirizacao === 'regional_circular'
      ? buckets.filter((b) => parseRegionKeywords(b.veiculo.regiaoRota).length === 0)
      : buckets;

  const candidatePool =
    remainingZonePool.length > 0 ? remainingZonePool : buckets;

  const unfixedDropSeats = unfixedItems
    .filter((i) => i.kind === 'desembarque')
    .reduce((s, i) => s + i.cluster.students.length, 0);
  const unfixedPickSeats = unfixedItems
    .filter((i) => i.kind === 'embarque')
    .reduce((s, i) => s + i.cluster.students.length, 0);
  const maxDirectionalDemand = Math.max(unfixedDropSeats, unfixedPickSeats);

  // Quantos veículos precisamos aproximadamente? Considerar também duração de 60 min (média ~16 alunos/carro ou capacidade)
  const effectiveSeatsPerVehicle = Math.min(18, maxVehicleCap);
  const targetVehicleCount = Math.min(
    candidatePool.length,
    Math.max(
      1,
      Math.ceil(Math.max(maxDirectionalDemand, (unfixedDropSeats + unfixedPickSeats) * 0.6) / Math.max(1, effectiveSeatsPerVehicle))
    )
  );

  // Selecionar sementes geográficas bem separadas sobre os pontos não fixos
  const sortedSeedsPool = [...unfixedItems].sort(
    (a, b) => b.cluster.radialKm - a.cluster.radialKm || a.cluster.angle - b.cluster.angle
  );
  const zoneSeeds: Array<{ lat: number; lng: number }> = [];
  if (sortedSeedsPool.length > 0 && candidatePool.length > 0) {
    zoneSeeds.push({
      lat: sortedSeedsPool[0].cluster.lat,
      lng: sortedSeedsPool[0].cluster.lng,
    });
    while (zoneSeeds.length < candidatePool.length) {
      let bestItem: SobeDesceClusterItem | null = null;
      let bestMinDist = -1;
      for (const it of sortedSeedsPool) {
        let minDist = Infinity;
        for (const seed of zoneSeeds) {
          const d = haversineDistanceKm(it.cluster, seed);
          if (d < minDist) minDist = d;
        }
        if (minDist > bestMinDist) {
          bestMinDist = minDist;
          bestItem = it;
        }
      }
      if (!bestItem || bestMinDist < 0.05) break;
      if (zoneSeeds.length >= targetVehicleCount && bestMinDist < 2.2) {
        break;
      }
      zoneSeeds.push({ lat: bestItem.cluster.lat, lng: bestItem.cluster.lng });
    }
  }

  const activeZoneBuckets = candidatePool.slice(0, Math.max(1, zoneSeeds.length));
  const zoneCentroids = zoneSeeds.map((s) => ({ ...s }));

  // Para cada cluster não-fixo, tentar preservar afinidade Ida manhã se já estiver na zona ou não houver conflito severo,
  // priorizando proximidade geográfica para potencializar Sobe-Desce na mesma região.
  const placeItemIntoPool = (
    item: SobeDesceClusterItem,
    poolBuckets: SobeDesceBucket[],
    centroids?: Array<{ lat: number; lng: number }>
  ): boolean => {
    const scored: Array<{
      bucket: SobeDesceBucket;
      idx: number;
      score: number;
      evalResult: ReturnType<typeof sequenceSobeDesceForVehicle>;
    }> = [];

    // Bônus se alunos de desembarque vieram nesse veículo na Ida da manhã
    let preferredIdaVehicleId: string | null = null;
    if (item.kind === 'desembarque' && idaOriginByAlunoId.size > 0) {
      const counts = new Map<string, number>();
      item.cluster.students.forEach((st) => {
        const orig = idaOriginByAlunoId.get(st.aluno.id);
        if (orig) counts.set(orig.veiculoId, (counts.get(orig.veiculoId) || 0) + 1);
      });
      let maxC = 0;
      counts.forEach((cnt, vid) => {
        if (cnt > maxC) {
          maxC = cnt;
          preferredIdaVehicleId = vid;
        }
      });
    }

    poolBuckets.forEach((bucket, idx) => {
      const res = tryEvaluateSobeDesceAddition(bucket, item);
      if (!res.fits) return;
      const cent =
        getBucketCentroid(bucket) ||
        (centroids && centroids[idx]) ||
        item.cluster;
      const distKm = estimateRoadDistanceKm(item.cluster, cent);
      const isEmpty =
        bucket.dropClusters.length === 0 && bucket.pickClusters.length === 0;
      const oppositeSynergy =
        (item.kind === 'desembarque' && bucket.pickClusters.length > 0) ||
        (item.kind === 'embarque' && bucket.dropClusters.length > 0)
          ? -1.8
          : 0;
      const idaAffinityBonus =
        preferredIdaVehicleId === bucket.veiculo.id && (isEmpty || distKm <= 3.5)
          ? -2.5
          : 0;

      const score =
        distKm * 1.35 +
        res.addedKm +
        res.evalResult.angularSpanRad * 3.5 +
        oppositeSynergy +
        idaAffinityBonus +
        (isEmpty ? 3.5 : 0);

      scored.push({ bucket, idx, score, evalResult: res.evalResult });
    });

    if (scored.length === 0) return false;
    scored.sort((a, b) => a.score - b.score);
    const chosen = scored[0];
    commitSobeDesceItem(chosen.bucket, item, chosen.evalResult);
    if (centroids && centroids[chosen.idx]) {
      const updatedCent = getBucketCentroid(chosen.bucket);
      if (updatedCent) centroids[chosen.idx] = updatedCent;
    }
    if (
      preferredIdaVehicleId &&
      chosen.bucket.veiculo.id !== preferredIdaVehicleId
    ) {
      reallocationReasonByClusterId.set(
        item.cluster.id,
        'Integração Sobe-Desce 12h/13h'
      );
    }
    return true;
  };

  // Agrupar por bairro antes quando em regional_circular para coesão territorial
  const neighborhoodBatches: SobeDesceClusterItem[][] = [];
  if (modoRoteirizacao === 'regional_circular') {
    const byBairro = new Map<string, SobeDesceClusterItem[]>();
    unfixedItems.forEach((it) => {
      const firstSt = it.cluster.students[0];
      const bairroKey = normalizeTextKey(firstSt?.bairro || '');
      const cidadeKey = normalizeTextKey(firstSt?.cidade || '');
      const key = bairroKey ? `${cidadeKey}|${bairroKey}` : `it:${it.cluster.id}`;
      const arr = byBairro.get(key) || [];
      arr.push(it);
      byBairro.set(key, arr);
    });
    neighborhoodBatches.push(
      ...Array.from(byBairro.values()).sort(
        (a, b) =>
          b.reduce((s, i) => s + i.cluster.students.length, 0) -
          a.reduce((s, i) => s + i.cluster.students.length, 0)
      )
    );
  } else {
    // Em radial, agrupar pontos próximos (<= 0.8 km) independentemente de entrega/recolha para emparelhar Sobe-Desce
    unfixedItems.forEach((it) => neighborhoodBatches.push([it]));
  }

  const remainingOverflow: SobeDesceClusterItem[] = [];
  for (const batch of neighborhoodBatches) {
    if (batch.length === 1) {
      if (!placeItemIntoPool(batch[0], activeZoneBuckets, zoneCentroids)) {
        remainingOverflow.push(batch[0]);
      }
      continue;
    }

    // Tentar alocar o bairro inteiro (entregas 12h + recolhas 13h do bairro) no mesmo carro
    const batchDrops = batch
      .filter((b) => b.kind === 'desembarque')
      .reduce((s, b) => s + b.cluster.students.length, 0);
    const batchPicks = batch
      .filter((b) => b.kind === 'embarque')
      .reduce((s, b) => s + b.cluster.students.length, 0);
    const batchCenter = {
      lat: batch.reduce((s, b) => s + b.cluster.lat, 0) / batch.length,
      lng: batch.reduce((s, b) => s + b.cluster.lng, 0) / batch.length,
    };

    const rankedZones = activeZoneBuckets
      .map((bucket, idx) => ({
        bucket,
        idx,
        distKm: haversineDistanceKm(batchCenter, zoneCentroids[idx]),
      }))
      .sort((a, b) => a.distKm - b.distKm);

    let wholeBatchCommitted = false;
    for (const z of rankedZones) {
      if (
        z.bucket.dropSeats + batchDrops > z.bucket.capacidade ||
        z.bucket.pickSeats + batchPicks > z.bucket.capacidade
      ) {
        continue;
      }
      const candDrops = [
        ...z.bucket.dropClusters,
        ...batch.filter((b) => b.kind === 'desembarque').map((b) => b.cluster),
      ];
      const candPicks = [
        ...z.bucket.pickClusters,
        ...batch.filter((b) => b.kind === 'embarque').map((b) => b.cluster),
      ];
      const evalRes = sequenceSobeDesceForVehicle({
        dropClusters: candDrops,
        pickClusters: candPicks,
        capacidade: z.bucket.capacidade,
        escola,
        dwellMin,
        modoRoteirizacao,
      });
      const wasEmpty =
        z.bucket.dropClusters.length === 0 && z.bucket.pickClusters.length === 0;
      const durLimit =
        candDrops.length > 0 && candPicks.length > 0
          ? SOBE_DESCE_MAX_DURATION_MIN
          : MAX_ROUTE_DURATION_MIN;

      if (
        evalRes.validCapacity &&
        (wasEmpty ||
          (evalRes.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM &&
            evalRes.tempoEstimadoMin <= durLimit))
      ) {
        z.bucket.dropClusters = candDrops;
        z.bucket.pickClusters = candPicks;
        z.bucket.dropSeats += batchDrops;
        z.bucket.pickSeats += batchPicks;
        z.bucket.cachedEval = evalRes;
        const nextCent = getBucketCentroid(z.bucket);
        if (nextCent) zoneCentroids[z.idx] = nextCent;
        wholeBatchCommitted = true;
        break;
      }
    }

    if (!wholeBatchCommitted) {
      for (const item of batch) {
        if (!placeItemIntoPool(item, activeZoneBuckets, zoneCentroids)) {
          remainingOverflow.push(item);
        }
      }
    }
  }

  // Fallback para todos os veículos ativos disponíveis (além das sementes iniciais) e subdivisão por assento
  for (const item of remainingOverflow) {
    if (placeItemIntoPool(item, buckets)) continue;

    let studentCursor = 0;
    for (let j = 0; j < buckets.length && studentCursor < item.cluster.students.length; j++) {
      const free =
        item.kind === 'desembarque'
          ? buckets[j].capacidade - buckets[j].dropSeats
          : buckets[j].capacidade - buckets[j].pickSeats;
      if (free <= 0) continue;
      const takeCount = Math.min(free, item.cluster.students.length - studentCursor);
      const subItem: SobeDesceClusterItem = {
        kind: item.kind,
        cluster: {
          ...item.cluster,
          id: `${item.cluster.id}_sd_${j}`,
          students: item.cluster.students.slice(
            studentCursor,
            studentCursor + takeCount
          ),
        },
      };
      const subEval = tryEvaluateSobeDesceAddition(buckets[j], subItem);
      if (subEval.fits) {
        commitSobeDesceItem(buckets[j], subItem, subEval.evalResult);
        studentCursor += takeCount;
      }
    }

    if (studentCursor < item.cluster.students.length) {
      const anyFreeDirectional = buckets.some((b) =>
        item.kind === 'desembarque'
          ? b.dropSeats < b.capacidade
          : b.pickSeats < b.capacidade
      );
      const reason = anyFreeDirectional
        ? `Limite operacional do circuito Sobe-Desce (máx. ${MAX_ROUTE_DISTANCE_KM} km ou ${SOBE_DESCE_MAX_DURATION_MIN} min até 13:00) atingido.`
        : 'Capacidade máxima da frota ativa atingida para esta viagem';
      recordExcedente(item, studentCursor, reason);
    }
  }

  // 3) Montagem final dos documentos de rota separados por viagem (respeitando <= veiculoCapacidade paradas por documento)
  const generatedVoltaRoutes: TransporteRota[] = [];
  const generatedIdaRoutes: TransporteRota[] = [];

  for (const bucket of buckets) {
    if (bucket.dropClusters.length === 0 && bucket.pickClusters.length === 0) {
      continue;
    }

    const hasBoth =
      bucket.dropClusters.length > 0 && bucket.pickClusters.length > 0;

    if (!hasBoth) {
      const isOnlyVolta = bucket.dropClusters.length > 0;
      const targetTrip = isOnlyVolta ? voltaViagem : idaViagem;
      const targetClusters = isOnlyVolta ? bucket.dropClusters : bucket.pickClusters;
      const ordered =
        modoRoteirizacao === 'regional_circular'
          ? sequenceClustersCircular(targetClusters, targetTrip.sentido, escola)
          : sequenceClustersForVehicle(targetClusters, targetTrip.sentido, escola);

      const singleParadas: TransporteRotaParada[] = [];
      ordered.forEach((cl) => {
        cl.students.forEach((st) => {
          const idaOrigin = isOnlyVolta
            ? idaOriginByAlunoId.get(st.aluno.id)
            : undefined;
          const manteve = idaOrigin
            ? idaOrigin.veiculoId === bucket.veiculo.id
            : null;
          const motivoRealoc =
            idaOrigin && !manteve
              ? reallocationReasonByClusterId.get(cl.id) ||
                'Integração Sobe-Desce 12h/13h'
              : null;

          singleParadas.push({
            ordem: singleParadas.length + 1,
            alunoId: st.aluno.id,
            alunoNome: st.aluno.nome,
            turma: st.aluno.turma,
            segmento: st.aluno.segmento,
            responsavelNome: st.aluno.responsavelNome || null,
            responsavelTelefone: st.aluno.responsavelTelefone || null,
            enderecoTexto: st.enderecoTexto,
            bairro: st.bairro,
            cidade: st.cidade,
            lat: st.lat,
            lng: st.lng,
            origemCoordenada: st.origemCoordenada,
            distanciaAnteriorKm: 0,
            tempoDeslocamentoMin: 0,
            horarioPrevisto: '00:00',
            sobeDesceAcao: isOnlyVolta ? 'desembarque' : 'embarque',
            sobeDesceOrdem: null,
            sobeDesceLotacaoApos: null,
            ...(idaOrigin
              ? {
                  idaVeiculoId: idaOrigin.veiculoId,
                  idaVeiculoIdentificacao: idaOrigin.veiculoIdentificacao,
                  idaCondutorNome: idaOrigin.condutorNome || null,
                  manteveVeiculoIda: manteve,
                  motivoRealocacaoVolta: motivoRealoc,
                }
              : {}),
          });
        });
      });

      const baseSingle: TransporteRota = {
        id: buildRouteDocumentId(normalizedAno, targetTrip.id, bucket.veiculo.id),
        anoLetivo: normalizedAno,
        viagemId: targetTrip.id,
        viagemNome: targetTrip.nome,
        sentido: targetTrip.sentido,
        veiculoId: bucket.veiculo.id,
        veiculoPrefixo:
          bucket.veiculo.carro ||
          bucket.veiculo.identificacao.replace(/^Carro\s+/i, '') ||
          null,
        veiculoIdentificacao: bucket.veiculo.identificacao,
        veiculoPlaca: bucket.veiculo.placa || null,
        veiculoTipo: normalizeTransporteVeiculoTipo(bucket.veiculo.tipo),
        veiculoCapacidade: bucket.capacidade,
        condutorNome: bucket.veiculo.condutorNome || '',
        condutorTelefone: bucket.veiculo.condutorTelefone || '',
        regiaoRota:
          modoRoteirizacao === 'regional_circular'
            ? summarizeRouteRegionLabel(ordered, bucket.veiculo.regiaoRota)
            : String(bucket.veiculo.regiaoRota || '').trim() || null,
        modoRoteirizacao,
        monitorNome: bucket.veiculo.monitorNome || null,
        monitorTelefone: bucket.veiculo.monitorTelefone || null,
        corHex: bucket.corHex,
        status: 'rascunho',
        horarioSaidaPrevisto: isOnlyVolta ? '12:00' : '13:00',
        horarioChegadaPrevisto: isOnlyVolta ? '12:00' : '13:00',
        escolaLat: Number(escola.lat.toFixed(6)),
        escolaLng: Number(escola.lng.toFixed(6)),
        escolaEndereco: escola.endereco || null,
        totalAlunos: singleParadas.length,
        distanciaTotalKm: 0,
        tempoEstimadoMin: 0,
        paradas: singleParadas,
        excedentesCount: isOnlyVolta
          ? excedentesVolta.length
          : excedentesIda.length,
        sobeDesceAtivo: false,
        sobeDesceParceiraViagemId: null,
        sobeDesceTotalDesembarques: isOnlyVolta ? singleParadas.length : 0,
        sobeDesceTotalEmbarques: isOnlyVolta ? 0 : singleParadas.length,
        sobeDesceLotacaoPico: singleParadas.length,
        criadoEm: nowIso,
        atualizadoEm: nowIso,
      };

      const recalculated = recalculateRouteMetrics({
        rota: baseSingle,
        viagem: targetTrip,
        tempoParadaPorAlunoMin: request.config?.tempoParadaPorAlunoMin,
      });

      if (isOnlyVolta) {
        generatedVoltaRoutes.push(recalculated);
      } else {
        generatedIdaRoutes.push(recalculated);
      }
      continue;
    }

    // Circuito combinado Sobe-Desce
    const finalSeqEval = sequenceSobeDesceForVehicle({
      dropClusters: bucket.dropClusters,
      pickClusters: bucket.pickClusters,
      capacidade: bucket.capacidade,
      escola,
      dwellMin,
      modoRoteirizacao,
    });

    const combinedStopsFlat: Array<{
      kind: 'desembarque' | 'embarque';
      cluster: StopCluster;
      student: EligibleTripStudent;
    }> = [];

    finalSeqEval.sequence.forEach((item) => {
      item.cluster.students.forEach((st) => {
        combinedStopsFlat.push({
          kind: item.kind,
          cluster: item.cluster,
          student: st,
        });
      });
    });

    const totalDrops = bucket.dropSeats;
    const totalPicks = bucket.pickSeats;
    let onboard = totalDrops;
    let peakOnboard = onboard;
    let cursorMin = parseHHmmToMinutes('12:00');
    let totalKm = 0;
    let totalMin = 0;

    const voltaParadas: TransporteRotaParada[] = [];
    const idaParadas: TransporteRotaParada[] = [];

    for (let i = 0; i < combinedStopsFlat.length; i++) {
      const entry = combinedStopsFlat[i];
      const prevPoint =
        i === 0 ? escola : combinedStopsFlat[i - 1].student;
      const legKm = estimateRoadDistanceKm(prevPoint, entry.student);
      const legMin = estimateTravelMinutes(legKm);
      const stopWait = i > 0 && legKm > 0 ? dwellMin : 0;

      cursorMin += stopWait + legMin;
      totalKm += legKm;
      totalMin += stopWait + legMin;

      onboard += entry.kind === 'desembarque' ? -1 : 1;
      if (onboard > peakOnboard) peakOnboard = onboard;

      const st = entry.student;
      const idaOrigin =
        entry.kind === 'desembarque'
          ? idaOriginByAlunoId.get(st.aluno.id)
          : undefined;
      const manteve = idaOrigin
        ? idaOrigin.veiculoId === bucket.veiculo.id
        : null;
      const motivoRealoc =
        idaOrigin && !manteve
          ? reallocationReasonByClusterId.get(entry.cluster.id) ||
            'Integração Sobe-Desce 12h/13h'
          : null;

      const parada: TransporteRotaParada = {
        ordem:
          entry.kind === 'desembarque'
            ? voltaParadas.length + 1
            : idaParadas.length + 1,
        alunoId: st.aluno.id,
        alunoNome: st.aluno.nome,
        turma: st.aluno.turma,
        segmento: st.aluno.segmento,
        responsavelNome: st.aluno.responsavelNome || null,
        responsavelTelefone: st.aluno.responsavelTelefone || null,
        enderecoTexto: st.enderecoTexto,
        bairro: st.bairro,
        cidade: st.cidade,
        lat: st.lat,
        lng: st.lng,
        origemCoordenada: st.origemCoordenada,
        distanciaAnteriorKm: Number(legKm.toFixed(2)),
        tempoDeslocamentoMin: legMin,
        horarioPrevisto: formatMinutesToHHmm(cursorMin),
        sobeDesceAcao: entry.kind,
        sobeDesceOrdem: i + 1,
        sobeDesceLotacaoApos: Math.max(0, onboard),
        ...(idaOrigin
          ? {
              idaVeiculoId: idaOrigin.veiculoId,
              idaVeiculoIdentificacao: idaOrigin.veiculoIdentificacao,
              idaCondutorNome: idaOrigin.condutorNome || null,
              manteveVeiculoIda: manteve,
              motivoRealocacaoVolta: motivoRealoc,
            }
          : {}),
      };

      if (entry.kind === 'desembarque') {
        voltaParadas.push(parada);
      } else {
        idaParadas.push(parada);
      }
    }

    if (combinedStopsFlat.length > 0) {
      const lastPt = combinedStopsFlat[combinedStopsFlat.length - 1].student;
      const retKm = estimateRoadDistanceKm(lastPt, escola);
      const retMin = estimateTravelMinutes(retKm);
      totalKm += retKm;
      totalMin += retMin;
      cursorMin += retMin;
    }

    const arrivalLoopTime = formatMinutesToHHmm(cursorMin);
    const roundedKm = Number(totalKm.toFixed(2));
    const roundedMin = Math.max(0, Math.round(totalMin));
    const allClustersVehicle = [...bucket.dropClusters, ...bucket.pickClusters];
    const regionLabel =
      modoRoteirizacao === 'regional_circular'
        ? summarizeRouteRegionLabel(allClustersVehicle, bucket.veiculo.regiaoRota)
        : String(bucket.veiculo.regiaoRota || '').trim() || null;

    const commonFields = {
      anoLetivo: normalizedAno,
      veiculoId: bucket.veiculo.id,
      veiculoPrefixo:
        bucket.veiculo.carro ||
        bucket.veiculo.identificacao.replace(/^Carro\s+/i, '') ||
        null,
      veiculoIdentificacao: bucket.veiculo.identificacao,
      veiculoPlaca: bucket.veiculo.placa || null,
      veiculoTipo: normalizeTransporteVeiculoTipo(bucket.veiculo.tipo),
      veiculoCapacidade: bucket.capacidade,
      condutorNome: bucket.veiculo.condutorNome || '',
      condutorTelefone: bucket.veiculo.condutorTelefone || '',
      regiaoRota: regionLabel,
      modoRoteirizacao,
      monitorNome: bucket.veiculo.monitorNome || null,
      monitorTelefone: bucket.veiculo.monitorTelefone || null,
      corHex: bucket.corHex,
      status: 'rascunho' as const,
      horarioSaidaPrevisto: '12:00',
      horarioChegadaPrevisto: arrivalLoopTime,
      escolaLat: Number(escola.lat.toFixed(6)),
      escolaLng: Number(escola.lng.toFixed(6)),
      escolaEndereco: escola.endereco || null,
      distanciaTotalKm: roundedKm,
      tempoEstimadoMin: roundedMin,
      sobeDesceAtivo: true,
      sobeDesceTotalDesembarques: totalDrops,
      sobeDesceTotalEmbarques: totalPicks,
      sobeDesceLotacaoPico: peakOnboard,
      criadoEm: nowIso,
      atualizadoEm: nowIso,
    };

    generatedVoltaRoutes.push({
      ...commonFields,
      id: buildRouteDocumentId(normalizedAno, voltaViagem.id, bucket.veiculo.id),
      viagemId: voltaViagem.id,
      viagemNome: voltaViagem.nome,
      sentido: voltaViagem.sentido,
      totalAlunos: voltaParadas.length,
      paradas: voltaParadas,
      excedentesCount: excedentesVolta.length,
      sobeDesceParceiraViagemId: idaViagem.id,
    });

    generatedIdaRoutes.push({
      ...commonFields,
      id: buildRouteDocumentId(normalizedAno, idaViagem.id, bucket.veiculo.id),
      viagemId: idaViagem.id,
      viagemNome: idaViagem.nome,
      sentido: idaViagem.sentido,
      totalAlunos: idaParadas.length,
      paradas: idaParadas,
      excedentesCount: excedentesIda.length,
      sobeDesceParceiraViagemId: voltaViagem.id,
    });
  }

  const finalVoltaRotas = [
    ...lockedVolta.map((r) =>
      recalculateRouteMetrics({
        rota: r,
        viagem: voltaViagem,
        tempoParadaPorAlunoMin: request.config?.tempoParadaPorAlunoMin,
      })
    ),
    ...generatedVoltaRoutes,
  ].sort((a, b) =>
    a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
  );

  const finalIdaRotas = [
    ...lockedIda.map((r) =>
      recalculateRouteMetrics({
        rota: r,
        viagem: idaViagem,
        tempoParadaPorAlunoMin: request.config?.tempoParadaPorAlunoMin,
      })
    ),
    ...generatedIdaRoutes,
  ].sort((a, b) =>
    a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
  );

  const isSelectedVolta = selectedViagem.id === voltaViagem.id;
  const totalVoltaAloc = finalVoltaRotas.reduce(
    (s, r) => s + r.paradas.length,
    0
  );
  const totalIdaAloc = finalIdaRotas.reduce((s, r) => s + r.paradas.length, 0);

  return {
    rotas: isSelectedVolta ? finalVoltaRotas : finalIdaRotas,
    excedentes: isSelectedVolta ? excedentesVolta : excedentesIda,
    semCoordenadas: isSelectedVolta
      ? voltaExt.semCoordenadas
      : idaExt.semCoordenadas,
    outliersBloqueados: isSelectedVolta
      ? voltaExt.outliersBloqueados
      : idaExt.outliersBloqueados,
    totalElegiveis: isSelectedVolta
      ? voltaExt.eligible.length
      : idaExt.eligible.length,
    totalAlocados: isSelectedVolta ? totalVoltaAloc : totalIdaAloc,
    capacidadeTotalFrota: allActiveCapacity,
    viagemParceiraId: partnerViagem.id,
    viagemParceiraNome: partnerViagem.nome,
    rotasSobeDesceParceira: isSelectedVolta ? finalIdaRotas : finalVoltaRotas,
    excedentesParceira: isSelectedVolta ? excedentesIda : excedentesVolta,
    semCoordenadasParceira: isSelectedVolta
      ? idaExt.semCoordenadas
      : voltaExt.semCoordenadas,
    outliersBloqueadosParceira: isSelectedVolta
      ? idaExt.outliersBloqueados
      : voltaExt.outliersBloqueados,
    totalElegiveisParceira: isSelectedVolta
      ? idaExt.eligible.length
      : voltaExt.eligible.length,
    totalAlocadosParceira: isSelectedVolta ? totalIdaAloc : totalVoltaAloc,
  };
}

/**
 * Motor CVRP determinístico em 2 fases:
 *  Fase 1: Setorização angular compacta (Sweep + refinamento) respeitando capacidade,
 *          extensão máxima de 35 km e duração máxima de 65 min por rota.
 *          Em viagens de Volta, utiliza o veículo da Ida como âncora prioritária de alocação,
 *          mantendo alunos centrais juntos e realocando apenas o excedente geográfico (borda).
 *          Regras operacionais integradas:
 *           - Na Volta das 18:00: proíbe uso de micro-ônibus e aciona veículos reserva se necessário;
 *           - Na entrega das 12:00 + recolha das 13:00: executa Sobe-Desce respeitando capacidade instantânea.
 *  Fase 2: Sequenciamento porta a porta (NN + 2-opt) com guarda anti-contrafluxo (<= 2,5 km).
 */
export function optimizeTripRoutes(
  request: RoteirizacaoOptimizeRequest
): RoteirizacaoOptimizeResponse {
  const {
    anoLetivo,
    viagem,
    escola,
    alunos,
    enderecos,
    veiculos,
    config,
    rotasTravadas,
    rotasIda,
    allViagens,
  } = request;

  if (!isValidCoordPair(escola?.lat, escola?.lng)) {
    throw new Error(
      'As coordenadas da escola não estão configuradas. Acesse "Configurações" e marque a localização da escola no mapa antes de roteirizar.'
    );
  }

  const nowIso = new Date().toISOString();
  const normalizedAno = normalizeAnoLetivo(anoLetivo);
  const modoRoteirizacao: TransporteRoteirizacaoModo =
    request.modoRoteirizacao === 'regional_circular'
      ? 'regional_circular'
      : request.modoRoteirizacao === 'por_condutor'
      ? 'por_condutor'
      : 'radial';
  const dwellMin =
    typeof config?.tempoParadaPorAlunoMin === 'number' &&
    Number.isFinite(config.tempoParadaPorAlunoMin) &&
    config.tempoParadaPorAlunoMin >= 0
      ? Math.round(config.tempoParadaPorAlunoMin)
      : DEFAULT_STOP_DWELL_MIN;

  // Regra 2: Co-otimização Sobe-Desce (Volta 12:00 + Ida 12:00 para as 13:00)
  const partnerSobeDesce =
    request.integrarSobeDesce1200 !== false &&
    Array.isArray(allViagens) &&
    allViagens.length > 0
      ? findSobeDescePartnerTrip(viagem, allViagens)
      : null;

  if (partnerSobeDesce) {
    const sobeDesceRes = optimizeSobeDesce1200Trips({
      request,
      selectedViagem: viagem,
      partnerViagem: partnerSobeDesce,
      normalizedAno,
      modoRoteirizacao,
      dwellMin,
      nowIso,
    });
    if (sobeDesceRes) {
      return sobeDesceRes;
    }
  }

  const idaOriginByAlunoId =
    viagem.sentido === 'volta'
      ? buildIdaOriginMapForYear(rotasIda, normalizedAno)
      : new Map<string, IdaOriginInfo>();

  // 1. Extrair elegíveis bloqueando qualquer outlier fora do perímetro RMC / 45 km
  const { eligible, semCoordenadas, outliersBloqueados } =
    extractEligibleStudentsForTrip({
      anoLetivo: normalizedAno,
      viagem,
      alunos,
      enderecos,
      escola,
      allViagens,
    });

  // 2. Preservar rotas travadas (confirmadas), removendo eventuais paradas fora do perímetro RMC
  const outlierIdsSet = new Set(outliersBloqueados.map((o) => o.alunoId));
  const rawLockedForTrip = (rotasTravadas || []).filter(
    (r) =>
      r.status === 'confirmada' &&
      r.viagemId === viagem.id &&
      normalizeAnoLetivo(r.anoLetivo, normalizedAno) === normalizedAno
  );
  const lockedForTrip: TransporteRota[] = rawLockedForTrip.map((r) => {
    const cleanParadas = r.paradas
      .filter((p) => {
        if (outlierIdsSet.has(p.alunoId)) return false;
        const check = validateCoordinateInRmcPerimeter(
          { lat: p.lat, lng: p.lng },
          escola
        );
        if (!check.valid) {
          outliersBloqueados.push({
            alunoId: p.alunoId,
            alunoNome: p.alunoNome,
            turma: p.turma,
            enderecoTexto: p.enderecoTexto,
            lat: p.lat,
            lng: p.lng,
            distanciaEscolaKm: check.distanceKm,
            origemCoordenada: p.origemCoordenada,
            outsideRmcBox: check.outsideRmcBox,
            outsideRadiusKm: check.outsideRadiusKm,
            motivo:
              check.motivo ||
              'Coordenada fora do perímetro operacional da Região Metropolitana de Campinas.',
          });
          outlierIdsSet.add(p.alunoId);
          return false;
        }
        return true;
      })
      .map((p) => {
        if (viagem.sentido !== 'volta' || idaOriginByAlunoId.size === 0) {
          return p;
        }
        const origin = idaOriginByAlunoId.get(p.alunoId);
        if (!origin) return p;
        const keptSame = origin.veiculoId === r.veiculoId;
        return {
          ...p,
          idaVeiculoId: origin.veiculoId,
          idaVeiculoIdentificacao: origin.veiculoIdentificacao,
          idaCondutorNome: origin.condutorNome || null,
          manteveVeiculoIda: keptSame,
          motivoRealocacaoVolta: keptSame
            ? null
            : p.motivoRealocacaoVolta || 'Capacidade / setor na Volta',
        };
      });
    return cleanParadas.length === r.paradas.length && viagem.sentido !== 'volta'
      ? r
      : { ...r, paradas: cleanParadas, totalAlunos: cleanParadas.length };
  });

  const lockedVehicleIds = new Set(lockedForTrip.map((r) => r.veiculoId));
  const lockedAlunoIds = new Set<string>();
  lockedForTrip.forEach((r) =>
    r.paradas.forEach((p) => lockedAlunoIds.add(p.alunoId))
  );

  const unlockedEligible = eligible.filter(
    (item) => !lockedAlunoIds.has(item.aluno.id)
  );

  const isVolta1800 = classifyReturnTripKind(viagem) === 'volta_1800';
  const allBusVehicleIds = new Set(
    veiculos.filter((v) => isMicroOnibusTipo(v.tipo)).map((v) => v.id)
  );
  const onibusExcluidos1800 = isVolta1800
    ? veiculos.filter((v) => v.ativo && isMicroOnibusTipo(v.tipo)).length
    : 0;

  const compareVehiclePriority = (a: TransporteVeiculo, b: TransporteVeiculo) =>
    Number(b.capacidade) - Number(a.capacidade) ||
    String(a.carro || a.identificacao).localeCompare(
      String(b.carro || b.identificacao),
      'pt-BR',
      { numeric: true }
    );

  const primaryVehicles = veiculos
    .filter(
      (v) =>
        v.ativo &&
        v.statusOperacional !== 'reserva' &&
        Number(v.capacidade) > 0 &&
        !lockedVehicleIds.has(v.id) &&
        (!isVolta1800 || !isMicroOnibusTipo(v.tipo))
    )
    .sort(compareVehiclePriority);

  const reserveVehicles = isVolta1800
    ? veiculos
        .filter(
          (v) =>
            v.statusOperacional === 'reserva' &&
            !isMicroOnibusTipo(v.tipo) &&
            Number(v.capacidade) > 0 &&
            !lockedVehicleIds.has(v.id)
        )
        .sort(compareVehiclePriority)
    : [];

  const allPrimaryEligibleCapacity = veiculos
    .filter(
      (v) =>
        v.ativo &&
        v.statusOperacional !== 'reserva' &&
        Number(v.capacidade) > 0 &&
        (!isVolta1800 || !isMicroOnibusTipo(v.tipo))
    )
    .reduce((sum, v) => sum + Math.round(Number(v.capacidade)), 0);

  if (primaryVehicles.length === 0 && reserveVehicles.length === 0) {
    const excedentes: TransporteRotaExcedente[] = unlockedEligible.map((s) => ({
      alunoId: s.aluno.id,
      alunoNome: s.aluno.nome,
      turma: s.aluno.turma,
      enderecoTexto: s.enderecoTexto,
      motivo:
        lockedForTrip.length > 0
          ? 'Todas as rotas disponíveis nesta viagem estão confirmadas/travadas.'
          : isVolta1800 && onibusExcluidos1800 > 0
          ? 'Micro-ônibus estão restritos na entrega das 18:00 e não há vans ativas ou reservas disponíveis.'
          : 'Nenhum veículo ativo cadastrado para atender a viagem.',
    }));

    return {
      rotas: lockedForTrip.map((r) =>
        recalculateRouteMetrics({
          rota: r,
          viagem,
          tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
        })
      ),
      excedentes,
      semCoordenadas,
      outliersBloqueados,
      totalElegiveis: eligible.length,
      totalAlocados: eligible.length - unlockedEligible.length,
      capacidadeTotalFrota: allPrimaryEligibleCapacity,
      ...(isVolta1800 && onibusExcluidos1800 > 0
        ? { onibusExcluidos1800 }
        : {}),
    };
  }

  const runSingleTripWithVehicles = (
    candidateVehicles: TransporteVeiculo[],
    reserveIdsSet: Set<string>,
    totalFleetCap: number
  ): RoteirizacaoOptimizeResponse => {
    const maxVehicleCap = Math.max(
      ...candidateVehicles.map((v) => Math.round(Number(v.capacidade)))
    );

    // 3. Agrupar irmãos / mesmo condomínio e ordenar por Sweep angular ao redor da escola
    const rawClusters = buildStopClusters(unlockedEligible, escola);
    const safeClusters = splitOversizedClusters(rawClusters, maxVehicleCap);
    const sweptClusters = sortClustersBySweep(safeClusters);

    interface VehicleBucket {
      veiculo: TransporteVeiculo;
      capacidade: number;
      corHex: string;
      clusters: StopCluster[];
      usedSeats: number;
      cachedMetrics: ReturnType<typeof estimateBucketRouteMetrics>;
    }

    const emptyMetrics = {
      ordered: [] as StopCluster[],
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      angularSpanRad: 0,
    };

    const buckets: VehicleBucket[] = candidateVehicles.map((v, idx) => {
      const usedColorIdx = (lockedForTrip.length + idx) % ROUTE_VEHICLE_COLORS.length;
      return {
        veiculo: v,
        capacidade: Math.round(Number(v.capacidade)),
        corHex: ROUTE_VEHICLE_COLORS[usedColorIdx],
        clusters: [],
        usedSeats: 0,
        cachedMetrics: emptyMetrics,
      };
    });

    const primaryCapForTargets = buckets
      .filter((b) => !reserveIdsSet.has(b.veiculo.id))
      .reduce((sum, b) => sum + b.capacidade, 0);
    const reserveCapForTargets = buckets
      .filter((b) => reserveIdsSet.has(b.veiculo.id))
      .reduce((sum, b) => sum + b.capacidade, 0);
    const unlockedTotalCap = primaryCapForTargets + reserveCapForTargets;
    const totalDemand = unlockedEligible.length;

    const targetLoads = buckets.map((b) => {
      const isReserve = reserveIdsSet.has(b.veiculo.id);
      if (reserveIdsSet.size === 0 || primaryCapForTargets === 0) {
        const overflows = totalDemand > unlockedTotalCap;
        return overflows
          ? b.capacidade
          : Math.min(
              b.capacidade,
              Math.max(
                1,
                Math.ceil((totalDemand * b.capacidade) / Math.max(1, unlockedTotalCap))
              )
            );
      }
      if (!isReserve) {
        if (totalDemand >= primaryCapForTargets) return b.capacidade;
        return Math.min(
          b.capacidade,
          Math.max(
            1,
            Math.ceil((totalDemand * b.capacidade) / Math.max(1, primaryCapForTargets))
          )
        );
      }
      const leftoverForReserves = Math.max(0, totalDemand - primaryCapForTargets);
      if (leftoverForReserves === 0) return 0;
      if (leftoverForReserves >= reserveCapForTargets) return b.capacidade;
      return Math.min(
        b.capacidade,
        Math.max(
          1,
          Math.ceil(
            (leftoverForReserves * b.capacidade) / Math.max(1, reserveCapForTargets)
          )
        )
      );
    });

  const tryEvaluateAddition = (
    bucket: VehicleBucket,
    cluster: StopCluster
  ): {
    fits: boolean;
    metrics: ReturnType<typeof estimateBucketRouteMetrics>;
    addedKm: number;
  } => {
    if (bucket.usedSeats + cluster.students.length > bucket.capacidade) {
      return { fits: false, metrics: bucket.cachedMetrics, addedKm: Infinity };
    }
    const candidateClusters = [...bucket.clusters, cluster];
    const metrics = estimateBucketRouteMetrics(
      candidateClusters,
      viagem.sentido,
      escola,
      dwellMin,
      modoRoteirizacao
    );
    if (
      bucket.clusters.length > 0 &&
      (metrics.distanciaTotalKm > MAX_ROUTE_DISTANCE_KM ||
        metrics.tempoEstimadoMin > MAX_ROUTE_DURATION_MIN)
    ) {
      return { fits: false, metrics, addedKm: Infinity };
    }
    const addedKm = metrics.distanciaTotalKm - bucket.cachedMetrics.distanciaTotalKm;
    return { fits: true, metrics, addedKm };
  };

  const commitToBucket = (
    bucket: VehicleBucket,
    cluster: StopCluster,
    metrics: ReturnType<typeof estimateBucketRouteMetrics>
  ) => {
    bucket.clusters.push(cluster);
    bucket.usedSeats += cluster.students.length;
    bucket.cachedMetrics = metrics;
  };

  const excedentesList: TransporteRotaExcedente[] = [];
  const anchoredVehicleByClusterId = new Map<string, string>();
  const reallocationReasonByClusterId = new Map<string, string>();

  const allocateClusterOverflowOrUnanchored = (
    cluster: StopCluster,
    excludeVehicleId?: string,
    reasonIfMoved?: string
  ) => {
    let bestActiveBucket: VehicleBucket | null = null;
    let bestActiveScore = Infinity;
    let bestActiveMetrics: ReturnType<typeof estimateBucketRouteMetrics> | null = null;

    for (const b of buckets) {
      if (excludeVehicleId && b.veiculo.id === excludeVehicleId) continue;
      if (b.clusters.length === 0) continue;
      const evalRes = tryEvaluateAddition(b, cluster);
      if (!evalRes.fits) continue;
      const bLat =
        b.clusters.reduce((s, c) => s + c.lat, 0) / b.clusters.length;
      const bLng =
        b.clusters.reduce((s, c) => s + c.lng, 0) / b.clusters.length;
      const centroidDistKm = estimateRoadDistanceKm(cluster, {
        lat: bLat,
        lng: bLng,
      });
      const score =
        centroidDistKm * 1.4 +
        evalRes.addedKm +
        evalRes.metrics.angularSpanRad * 4;
      if (score < bestActiveScore) {
        bestActiveScore = score;
        bestActiveBucket = b;
        bestActiveMetrics = evalRes.metrics;
      }
    }

    if (bestActiveBucket && bestActiveMetrics) {
      commitToBucket(bestActiveBucket, cluster, bestActiveMetrics);
      if (reasonIfMoved) {
        reallocationReasonByClusterId.set(cluster.id, reasonIfMoved);
      }
      return;
    }

    const emptyCandidates = buckets
      .filter(
        (b) =>
          b.clusters.length === 0 &&
          (!excludeVehicleId || b.veiculo.id !== excludeVehicleId)
      )
      .sort(
        (a, b) =>
          Number(reserveIdsSet.has(a.veiculo.id)) -
            Number(reserveIdsSet.has(b.veiculo.id)) ||
          a.capacidade - b.capacidade
      );

    for (const b of emptyCandidates) {
      const evalRes = tryEvaluateAddition(b, cluster);
      if (evalRes.fits) {
        commitToBucket(b, cluster, evalRes.metrics);
        if (reasonIfMoved) {
          reallocationReasonByClusterId.set(cluster.id, reasonIfMoved);
        }
        return;
      }
    }

    if (excludeVehicleId) {
      const origBucket = buckets.find((b) => b.veiculo.id === excludeVehicleId);
      if (origBucket) {
        const evalRes = tryEvaluateAddition(origBucket, cluster);
        if (evalRes.fits) {
          commitToBucket(origBucket, cluster, evalRes.metrics);
          return;
        }
      }
    }

    let studentCursor = 0;
    for (let j = 0; j < buckets.length && studentCursor < cluster.students.length; j++) {
      const free = buckets[j].capacidade - buckets[j].usedSeats;
      if (free <= 0) continue;
      const takeCount = Math.min(free, cluster.students.length - studentCursor);
      const subCluster: StopCluster = {
        ...cluster,
        id: `${cluster.id}_s_${j}`,
        students: cluster.students.slice(studentCursor, studentCursor + takeCount),
      };
      const subEval = tryEvaluateAddition(buckets[j], subCluster);
      if (subEval.fits) {
        commitToBucket(buckets[j], subCluster, subEval.metrics);
        if (reasonIfMoved) {
          reallocationReasonByClusterId.set(subCluster.id, reasonIfMoved);
        }
        studentCursor += takeCount;
      }
    }

    if (studentCursor < cluster.students.length) {
      const anyFreeSeats = buckets.some((b) => b.usedSeats < b.capacidade);
      const reason = anyFreeSeats
        ? `Limite operacional da rota atingido (máx. ${MAX_ROUTE_DISTANCE_KM} km ou ${MAX_ROUTE_DURATION_MIN} min) para os veículos com vagas livres.`
        : 'Capacidade máxima da frota ativa atingida para esta viagem';
      for (let k = studentCursor; k < cluster.students.length; k++) {
        const exc = cluster.students[k];
        excedentesList.push({
          alunoId: exc.aluno.id,
          alunoNome: exc.aluno.nome,
          turma: exc.aluno.turma,
          enderecoTexto: exc.enderecoTexto,
          motivo: reason,
        });
      }
    }
  };

  if (viagem.sentido === 'volta' && idaOriginByAlunoId.size > 0) {
    const bucketByVehicleId = new Map<string, VehicleBucket>();
    buckets.forEach((b) => bucketByVehicleId.set(b.veiculo.id, b));

    const anchoredByVehicleId = new Map<string, StopCluster[]>();
    const unanchoredClusters: StopCluster[] = [];

    for (const cluster of sweptClusters) {
      const counts = new Map<string, number>();
      let firstVehicleId: string | null = null;
      for (const st of cluster.students) {
        const origin = idaOriginByAlunoId.get(st.aluno.id);
        if (origin) {
          if (!firstVehicleId) firstVehicleId = origin.veiculoId;
          counts.set(origin.veiculoId, (counts.get(origin.veiculoId) || 0) + 1);
        }
      }

      let primaryIdaVehicleId: string | null = null;
      let bestCount = 0;
      counts.forEach((count, vid) => {
        if (
          count > bestCount ||
          (count === bestCount && vid === firstVehicleId)
        ) {
          bestCount = count;
          primaryIdaVehicleId = vid;
        }
      });

      if (primaryIdaVehicleId && bucketByVehicleId.has(primaryIdaVehicleId)) {
        const list = anchoredByVehicleId.get(primaryIdaVehicleId) || [];
        list.push(cluster);
        anchoredByVehicleId.set(primaryIdaVehicleId, list);
      } else {
        unanchoredClusters.push(cluster);
      }
    }

    const overflowEdgeClusters: Array<{
      cluster: StopCluster;
      idaVehicleId: string;
      reason: string;
    }> = [];

    anchoredByVehicleId.forEach((anchoredList, idaVehicleId) => {
      const bucket = bucketByVehicleId.get(idaVehicleId)!;
      const totalWeight = Math.max(
        1,
        anchoredList.reduce((s, c) => s + c.students.length, 0)
      );
      const coreLat =
        anchoredList.reduce((s, c) => s + c.lat * c.students.length, 0) /
        totalWeight;
      const coreLng =
        anchoredList.reduce((s, c) => s + c.lng * c.students.length, 0) /
        totalWeight;
      const coreCentroid = { lat: coreLat, lng: coreLng };

      const sortedCoreFirst = [...anchoredList].sort((a, b) => {
        const dA = estimateRoadDistanceKm(a, coreCentroid);
        const dB = estimateRoadDistanceKm(b, coreCentroid);
        if (Math.abs(dA - dB) > 1e-4) return dA - dB;
        return a.radialKm - b.radialKm;
      });

      for (const cl of sortedCoreFirst) {
        const evalRes = tryEvaluateAddition(bucket, cl);
        if (evalRes.fits) {
          commitToBucket(bucket, cl, evalRes.metrics);
          anchoredVehicleByClusterId.set(cl.id, idaVehicleId);
        } else {
          const reason =
            bucket.usedSeats + cl.students.length > bucket.capacidade
              ? 'Capacidade na Volta'
              : 'Extensão/tempo máximo na Volta';
          overflowEdgeClusters.push({
            cluster: cl,
            idaVehicleId,
            reason,
          });
        }
      }
    });

    overflowEdgeClusters.sort(
      (a, b) => a.cluster.angle - b.cluster.angle || a.cluster.radialKm - b.cluster.radialKm
    );
    for (const edge of overflowEdgeClusters) {
      allocateClusterOverflowOrUnanchored(
        edge.cluster,
        edge.idaVehicleId,
        edge.reason
      );
    }

    const sortedUnanchored = sortClustersBySweep(unanchoredClusters);
    for (const cl of sortedUnanchored) {
      allocateClusterOverflowOrUnanchored(
        cl,
        undefined,
        'Sem vínculo prévio na Ida'
      );
    }
  } else if (modoRoteirizacao === 'regional_circular') {
    // Modo Por Região Exclusiva + Circular:
    // 1) Ancorar primeiro nos veículos que possuem região/bairros definidos (regiaoRota)
    const remainingAfterFixedRegion: StopCluster[] = [];
    const bucketsWithFixedRegion = buckets
      .map((bucket) => ({
        bucket,
        keywords: parseRegionKeywords(bucket.veiculo.regiaoRota),
      }))
      .filter((entry) => entry.keywords.length > 0);

    for (const cluster of sweptClusters) {
      const matchingEntries = bucketsWithFixedRegion.filter((entry) =>
        clusterMatchesRegionKeywords(cluster, entry.keywords)
      );

      if (matchingEntries.length === 0) {
        remainingAfterFixedRegion.push(cluster);
        continue;
      }

      let chosenBucket: VehicleBucket | null = null;
      let chosenMetrics: ReturnType<typeof estimateBucketRouteMetrics> | null = null;
      let chosenScore = Infinity;

      for (const entry of matchingEntries) {
        const evalRes = tryEvaluateAddition(entry.bucket, cluster);
        if (!evalRes.fits) continue;
        const bCentroid =
          entry.bucket.clusters.length > 0
            ? {
                lat:
                  entry.bucket.clusters.reduce((s, c) => s + c.lat, 0) /
                  entry.bucket.clusters.length,
                lng:
                  entry.bucket.clusters.reduce((s, c) => s + c.lng, 0) /
                  entry.bucket.clusters.length,
              }
            : cluster;
        const distToZone = estimateRoadDistanceKm(cluster, bCentroid);
        const score = distToZone * 1.5 + evalRes.addedKm;
        if (score < chosenScore) {
          chosenScore = score;
          chosenBucket = entry.bucket;
          chosenMetrics = evalRes.metrics;
        }
      }

      if (chosenBucket && chosenMetrics) {
        commitToBucket(chosenBucket, cluster, chosenMetrics);
        anchoredVehicleByClusterId.set(cluster.id, chosenBucket.veiculo.id);
      } else {
        remainingAfterFixedRegion.push(cluster);
      }
    }

    // 2) Particionar os demais endereços em regiões/zonas geográficas exclusivas sem invasão entre carros
    if (remainingAfterFixedRegion.length > 0) {
      const remainingDemandSeats = remainingAfterFixedRegion.reduce(
        (sum, c) => sum + c.students.length,
        0
      );
      const openBuckets = buckets.filter(
        (b) => parseRegionKeywords(b.veiculo.regiaoRota).length === 0
      );
      const candidatePool =
        openBuckets.reduce((s, b) => s + (b.capacidade - b.usedSeats), 0) >=
        remainingDemandSeats
          ? openBuckets
          : buckets;

      // Seleciona sementes geográficas bem separadas (Farthest-First) garantindo regiões disjuntas
      const sortedByDist = [...remainingAfterFixedRegion].sort(
        (a, b) => b.radialKm - a.radialKm || a.angle - b.angle
      );
      const zoneSeeds: Array<{ lat: number; lng: number }> = [];
      let coveredCap = 0;

      if (sortedByDist.length > 0 && candidatePool.length > 0) {
        zoneSeeds.push({ lat: sortedByDist[0].lat, lng: sortedByDist[0].lng });
        coveredCap += candidatePool[0].capacidade - candidatePool[0].usedSeats;

        while (zoneSeeds.length < candidatePool.length) {
          let bestNext: StopCluster | null = null;
          let bestMinDist = -1;
          for (const cl of sortedByDist) {
            let minDist = Infinity;
            for (const seed of zoneSeeds) {
              const d = haversineDistanceKm(cl, seed);
              if (d < minDist) minDist = d;
            }
            if (minDist > bestMinDist) {
              bestMinDist = minDist;
              bestNext = cl;
            }
          }
          if (!bestNext || bestMinDist < 0.05) break;
          // Para de abrir novas zonas se a capacidade das zonas atuais já atende com folga
          // e a próxima semente está muito próxima (< 2.5 km) da zona já aberta
          if (coveredCap >= remainingDemandSeats && bestMinDist < 2.5) {
            break;
          }
          const nextBucket = candidatePool[zoneSeeds.length];
          zoneSeeds.push({ lat: bestNext.lat, lng: bestNext.lng });
          coveredCap += nextBucket.capacidade - nextBucket.usedSeats;
        }
      }

      const zoneBuckets = candidatePool.slice(0, Math.max(1, zoneSeeds.length));
      const zoneCentroids = zoneSeeds.map((s) => ({ ...s }));

      // Agrupa por bairro/cidade primeiro para evitar partir um mesmo bairro entre carros distintos
      const neighborhoodGroupsMap = new Map<string, StopCluster[]>();
      remainingAfterFixedRegion.forEach((cl) => {
        const firstSt = cl.students[0];
        const bairroKey = normalizeTextKey(firstSt?.bairro || '');
        const cidadeKey = normalizeTextKey(firstSt?.cidade || '');
        const groupKey = bairroKey ? `${cidadeKey}|${bairroKey}` : `cl:${cl.id}`;
        const list = neighborhoodGroupsMap.get(groupKey) || [];
        list.push(cl);
        neighborhoodGroupsMap.set(groupKey, list);
      });

      const neighborhoodGroups = Array.from(neighborhoodGroupsMap.values()).sort(
        (a, b) => {
          const seatsA = a.reduce((s, c) => s + c.students.length, 0);
          const seatsB = b.reduce((s, c) => s + c.students.length, 0);
          return seatsB - seatsA;
        }
      );

      const overflowClusters: StopCluster[] = [];

      for (const groupClusters of neighborhoodGroups) {
        const groupSeats = groupClusters.reduce((s, c) => s + c.students.length, 0);
        const gLat =
          groupClusters.reduce((s, c) => s + c.lat, 0) / groupClusters.length;
        const gLng =
          groupClusters.reduce((s, c) => s + c.lng, 0) / groupClusters.length;
        const groupCenter = { lat: gLat, lng: gLng };

        // Ordena zonas da mais próxima do bairro para a mais distante
        const rankedZones = zoneBuckets
          .map((bucket, idx) => ({
            bucket,
            idx,
            distKm: haversineDistanceKm(groupCenter, zoneCentroids[idx]),
          }))
          .sort((a, b) => a.distKm - b.distKm);

        let groupAssigned = false;
        // Tenta alocar o bairro inteiro na mesma zona exclusiva se couber
        for (const z of rankedZones) {
          if (z.bucket.usedSeats + groupSeats > z.bucket.capacidade) continue;
          const candidateAll = [...z.bucket.clusters, ...groupClusters];
          const testMetrics = estimateBucketRouteMetrics(
            candidateAll,
            viagem.sentido,
            escola,
            dwellMin,
            modoRoteirizacao
          );
          if (
            z.bucket.clusters.length === 0 ||
            (testMetrics.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM &&
              testMetrics.tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN)
          ) {
            z.bucket.clusters = candidateAll;
            z.bucket.usedSeats += groupSeats;
            z.bucket.cachedMetrics = testMetrics;
            zoneCentroids[z.idx] = {
              lat:
                candidateAll.reduce((s, c) => s + c.lat, 0) / candidateAll.length,
              lng:
                candidateAll.reduce((s, c) => s + c.lng, 0) / candidateAll.length,
            };
            groupAssigned = true;
            break;
          }
        }

        if (!groupAssigned) {
          // Bairro maior que um único veículo: ordena paradas localmente e distribui por proximidade da zona
          const sortedGroup = sortClustersBySweep(groupClusters);
          for (const cl of sortedGroup) {
            const rankedClusterZones = zoneBuckets
              .map((bucket, idx) => ({
                bucket,
                idx,
                distKm: haversineDistanceKm(cl, zoneCentroids[idx]),
              }))
              .sort((a, b) => a.distKm - b.distKm);

            let committed = false;
            for (const z of rankedClusterZones) {
              const evalRes = tryEvaluateAddition(z.bucket, cl);
              if (evalRes.fits) {
                commitToBucket(z.bucket, cl, evalRes.metrics);
                zoneCentroids[z.idx] = {
                  lat:
                    z.bucket.clusters.reduce((s, c) => s + c.lat, 0) /
                    z.bucket.clusters.length,
                  lng:
                    z.bucket.clusters.reduce((s, c) => s + c.lng, 0) /
                    z.bucket.clusters.length,
                };
                committed = true;
                break;
              }
            }
            if (!committed) {
              overflowClusters.push(cl);
            }
          }
        }
      }

      for (const cl of overflowClusters) {
        allocateClusterOverflowOrUnanchored(cl);
      }
    }
  } else {
    let bucketIdx = 0;

    for (let cIdx = 0; cIdx < sweptClusters.length; cIdx++) {
      const cluster = sweptClusters[cIdx];

      while (
        bucketIdx < buckets.length - 1 &&
        buckets[bucketIdx].usedSeats >= targetLoads[bucketIdx]
      ) {
        bucketIdx += 1;
      }

      const primaryEval = tryEvaluateAddition(buckets[bucketIdx], cluster);
      if (primaryEval.fits) {
        commitToBucket(buckets[bucketIdx], cluster, primaryEval.metrics);
        continue;
      }

      let allocated = false;
      for (let j = bucketIdx + 1; j < buckets.length; j++) {
        const nextEval = tryEvaluateAddition(buckets[j], cluster);
        if (nextEval.fits) {
          commitToBucket(buckets[j], cluster, nextEval.metrics);
          bucketIdx = j;
          allocated = true;
          break;
        }
      }
      if (allocated) continue;

      let bestEarlierIdx = -1;
      let bestEarlierScore = Infinity;
      let bestEarlierMetrics: ReturnType<typeof estimateBucketRouteMetrics> | null = null;
      for (let j = 0; j < bucketIdx; j++) {
        const earlierEval = tryEvaluateAddition(buckets[j], cluster);
        if (!earlierEval.fits) continue;
        const spanPenalty = earlierEval.metrics.angularSpanRad * 10;
        const score = earlierEval.addedKm + spanPenalty;
        if (score < bestEarlierScore) {
          bestEarlierScore = score;
          bestEarlierIdx = j;
          bestEarlierMetrics = earlierEval.metrics;
        }
      }

      if (bestEarlierIdx !== -1 && bestEarlierMetrics) {
        commitToBucket(buckets[bestEarlierIdx], cluster, bestEarlierMetrics);
        continue;
      }

      let studentCursor = 0;
      for (let j = 0; j < buckets.length && studentCursor < cluster.students.length; j++) {
        const free = buckets[j].capacidade - buckets[j].usedSeats;
        if (free <= 0) continue;
        const takeCount = Math.min(free, cluster.students.length - studentCursor);
        const subCluster: StopCluster = {
          ...cluster,
          id: `${cluster.id}_s_${j}`,
          students: cluster.students.slice(studentCursor, studentCursor + takeCount),
        };
        const subEval = tryEvaluateAddition(buckets[j], subCluster);
        if (subEval.fits) {
          commitToBucket(buckets[j], subCluster, subEval.metrics);
          studentCursor += takeCount;
        }
      }

      if (studentCursor < cluster.students.length) {
        const anyFreeSeats = buckets.some((b) => b.usedSeats < b.capacidade);
        const reason = anyFreeSeats
          ? `Limite operacional da rota atingido (máx. ${MAX_ROUTE_DISTANCE_KM} km ou ${MAX_ROUTE_DURATION_MIN} min) para os veículos com vagas livres.`
          : 'Capacidade máxima da frota ativa atingida para esta viagem';
        for (let k = studentCursor; k < cluster.students.length; k++) {
          const exc = cluster.students[k];
          excedentesList.push({
            alunoId: exc.aluno.id,
            alunoNome: exc.aluno.nome,
            turma: exc.aluno.turma,
            enderecoTexto: exc.enderecoTexto,
            motivo: reason,
          });
        }
      }
    }
  }

  // Refinamento local preservando setores angulares compactos, afinidade Ida->Volta e o teto de 35 km / 65 min
  if (buckets.length > 1) {
    const computeCentroid = (b: VehicleBucket) => {
      if (b.clusters.length === 0) return escola;
      const lat =
        b.clusters.reduce((sum, c) => sum + c.lat, 0) / b.clusters.length;
      const lng =
        b.clusters.reduce((sum, c) => sum + c.lng, 0) / b.clusters.length;
      return { lat, lng };
    };

    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      const centroids = buckets.map(computeCentroid);

      for (let a = 0; a < buckets.length; a++) {
        if (buckets[a].clusters.length === 0) continue;
        for (let b = a + 1; b < buckets.length; b++) {
          if (buckets[b].clusters.length === 0) continue;

          for (let ia = 0; ia < buckets[a].clusters.length; ia++) {
            const cA = buckets[a].clusters[ia];
            const sizeA = cA.students.length;
            const cAAnchoredHere =
              anchoredVehicleByClusterId.get(cA.id) === buckets[a].veiculo.id;

            if (cAAnchoredHere) continue;

            if (
              buckets[a].clusters.length > 1 &&
              buckets[b].usedSeats + sizeA <= buckets[b].capacidade
            ) {
              const curCentroidDist = estimateRoadDistanceKm(cA, centroids[a]);
              const newCentroidDist = estimateRoadDistanceKm(cA, centroids[b]);
              if (newCentroidDist + 0.25 < curCentroidDist) {
                const candA = buckets[a].clusters.filter((_, idx) => idx !== ia);
                const candB = [...buckets[b].clusters, cA];
                const metricsA = estimateBucketRouteMetrics(candA, viagem.sentido, escola, dwellMin, modoRoteirizacao);
                const metricsB = estimateBucketRouteMetrics(candB, viagem.sentido, escola, dwellMin, modoRoteirizacao);
                const prevSum =
                  buckets[a].cachedMetrics.distanciaTotalKm +
                  buckets[b].cachedMetrics.distanciaTotalKm;
                const nextSum = metricsA.distanciaTotalKm + metricsB.distanciaTotalKm;

                const limitsOk =
                  (candB.length <= 1 ||
                    (metricsB.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM &&
                      metricsB.tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN)) &&
                  metricsB.angularSpanRad <=
                    Math.max(MAX_SECTOR_SPAN_RAD, buckets[b].cachedMetrics.angularSpanRad);

                if (limitsOk && nextSum + 0.1 < prevSum) {
                  buckets[a].clusters = candA;
                  buckets[a].usedSeats -= sizeA;
                  buckets[a].cachedMetrics = metricsA;
                  buckets[b].clusters = candB;
                  buckets[b].usedSeats += sizeA;
                  buckets[b].cachedMetrics = metricsB;
                  changed = true;
                  break;
                }
              }
            }

            for (let ib = 0; ib < buckets[b].clusters.length; ib++) {
              const cB = buckets[b].clusters[ib];
              const cBAnchoredHere =
                anchoredVehicleByClusterId.get(cB.id) === buckets[b].veiculo.id;
              if (cBAnchoredHere) continue;

              const sizeB = cB.students.length;
              if (
                buckets[a].usedSeats - sizeA + sizeB <= buckets[a].capacidade &&
                buckets[b].usedSeats - sizeB + sizeA <= buckets[b].capacidade
              ) {
                const curCost =
                  estimateRoadDistanceKm(cA, centroids[a]) +
                  estimateRoadDistanceKm(cB, centroids[b]);
                const swapCost =
                  estimateRoadDistanceKm(cA, centroids[b]) +
                  estimateRoadDistanceKm(cB, centroids[a]);
                if (swapCost + 0.2 < curCost) {
                  const candA = [...buckets[a].clusters];
                  candA[ia] = cB;
                  const candB = [...buckets[b].clusters];
                  candB[ib] = cA;

                  const metricsA = estimateBucketRouteMetrics(candA, viagem.sentido, escola, dwellMin, modoRoteirizacao);
                  const metricsB = estimateBucketRouteMetrics(candB, viagem.sentido, escola, dwellMin, modoRoteirizacao);
                  const prevSum =
                    buckets[a].cachedMetrics.distanciaTotalKm +
                    buckets[b].cachedMetrics.distanciaTotalKm;
                  const nextSum = metricsA.distanciaTotalKm + metricsB.distanciaTotalKm;

                  const limitsOk =
                    (candA.length <= 1 ||
                      (metricsA.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM &&
                        metricsA.tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN)) &&
                    (candB.length <= 1 ||
                      (metricsB.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM &&
                        metricsB.tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN)) &&
                    metricsA.angularSpanRad <=
                      Math.max(MAX_SECTOR_SPAN_RAD, buckets[a].cachedMetrics.angularSpanRad) &&
                    metricsB.angularSpanRad <=
                      Math.max(MAX_SECTOR_SPAN_RAD, buckets[b].cachedMetrics.angularSpanRad);

                  if (limitsOk && nextSum + 0.1 < prevSum) {
                    buckets[a].clusters = candA;
                    buckets[b].clusters = candB;
                    buckets[a].usedSeats = buckets[a].usedSeats - sizeA + sizeB;
                    buckets[b].usedSeats = buckets[b].usedSeats - sizeB + sizeA;
                    buckets[a].cachedMetrics = metricsA;
                    buckets[b].cachedMetrics = metricsB;
                    changed = true;
                    break;
                  }
                }
              }
            }
            if (changed) break;
          }
          if (changed) break;
        }
        if (changed) break;
      }
      if (!changed) break;
    }
  }

  // Fase 2: Construção final das rotas já sequenciadas e cálculo exato de horários
  const generatedRoutes: TransporteRota[] = [];
  for (const bucket of buckets) {
    if (bucket.clusters.length === 0) continue;

    const orderedClusters =
      bucket.cachedMetrics.ordered.length === bucket.clusters.length
        ? bucket.cachedMetrics.ordered
        : modoRoteirizacao === 'regional_circular'
        ? sequenceClustersCircular(bucket.clusters, viagem.sentido, escola)
        : sequenceClustersForVehicle(bucket.clusters, viagem.sentido, escola);

    const rawParadas: TransporteRotaParada[] = [];
    orderedClusters.forEach((cl) => {
      cl.students.forEach((st) => {
        const idaOrigin =
          viagem.sentido === 'volta'
            ? idaOriginByAlunoId.get(st.aluno.id)
            : undefined;
        const manteveVeiculoIda = idaOrigin
          ? idaOrigin.veiculoId === bucket.veiculo.id
          : null;
        const motivoRealocacaoVolta =
          idaOrigin && !manteveVeiculoIda
            ? (isVolta1800 && allBusVehicleIds.has(idaOrigin.veiculoId)
                ? 'Micro-ônibus restrito às 18:00 (realocado p/ Van)'
                : reallocationReasonByClusterId.get(cl.id) ||
                  (st.origemCoordenada === 'volta'
                    ? 'Endereço de Volta distinto'
                    : 'Capacidade / setor na Volta'))
            : null;

        rawParadas.push({
          ordem: rawParadas.length + 1,
          alunoId: st.aluno.id,
          alunoNome: st.aluno.nome,
          turma: st.aluno.turma,
          segmento: st.aluno.segmento,
          responsavelNome: st.aluno.responsavelNome || null,
          responsavelTelefone: st.aluno.responsavelTelefone || null,
          enderecoTexto: st.enderecoTexto,
          bairro: st.bairro,
          cidade: st.cidade,
          lat: st.lat,
          lng: st.lng,
          origemCoordenada: st.origemCoordenada,
          distanciaAnteriorKm: 0,
          tempoDeslocamentoMin: 0,
          horarioPrevisto: '00:00',
          ...(idaOrigin
            ? {
                idaVeiculoId: idaOrigin.veiculoId,
                idaVeiculoIdentificacao: idaOrigin.veiculoIdentificacao,
                idaCondutorNome: idaOrigin.condutorNome || null,
                manteveVeiculoIda,
                motivoRealocacaoVolta,
              }
            : {}),
        });
      });
    });

    const isReserveVehicle = reserveIdsSet.has(bucket.veiculo.id);
    const baseRoute: TransporteRota = {
      id: buildRouteDocumentId(normalizedAno, viagem.id, bucket.veiculo.id),
      anoLetivo: normalizedAno,
      viagemId: viagem.id,
      viagemNome: viagem.nome,
      sentido: viagem.sentido,
      veiculoId: bucket.veiculo.id,
      veiculoPrefixo:
        bucket.veiculo.carro ||
        bucket.veiculo.identificacao.replace(/^Carro\s+/i, '') ||
        null,
      veiculoIdentificacao: bucket.veiculo.identificacao,
      veiculoPlaca: bucket.veiculo.placa || null,
      veiculoTipo: normalizeTransporteVeiculoTipo(bucket.veiculo.tipo),
      veiculoCapacidade: bucket.capacidade,
      condutorNome: bucket.veiculo.condutorNome || '',
      condutorTelefone: bucket.veiculo.condutorTelefone || '',
      regiaoRota:
        modoRoteirizacao === 'regional_circular'
          ? summarizeRouteRegionLabel(orderedClusters, bucket.veiculo.regiaoRota)
          : String(bucket.veiculo.regiaoRota || '').trim() || null,
      modoRoteirizacao,
      monitorNome: bucket.veiculo.monitorNome || null,
      monitorTelefone: bucket.veiculo.monitorTelefone || null,
      corHex: bucket.corHex,
      status: 'rascunho',
      horarioSaidaPrevisto: '07:00',
      horarioChegadaPrevisto: '07:00',
      escolaLat: Number(escola.lat.toFixed(6)),
      escolaLng: Number(escola.lng.toFixed(6)),
      escolaEndereco: escola.endereco || null,
      totalAlunos: rawParadas.length,
      distanciaTotalKm: 0,
      tempoEstimadoMin: 0,
      paradas: rawParadas,
      excedentesCount: excedentesList.length,
      ...(isReserveVehicle ? { usaVeiculoReserva: true } : {}),
      criadoEm: nowIso,
      atualizadoEm: nowIso,
    };

    generatedRoutes.push(
      recalculateRouteMetrics({
        rota: baseRoute,
        viagem,
        tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
      })
    );
  }

  const allRoutes = [
    ...lockedForTrip.map((r) =>
      recalculateRouteMetrics({
        rota: r,
        viagem,
        tempoParadaPorAlunoMin: config?.tempoParadaPorAlunoMin,
      })
    ),
    ...generatedRoutes,
  ].sort((a, b) =>
    a.veiculoIdentificacao.localeCompare(b.veiculoIdentificacao, 'pt-BR')
  );

  const totalAllocated = allRoutes.reduce((sum, r) => sum + r.paradas.length, 0);

  return {
    rotas: allRoutes,
    excedentes: excedentesList,
    semCoordenadas,
    outliersBloqueados,
    totalElegiveis: eligible.length,
    totalAlocados: totalAllocated,
    capacidadeTotalFrota: totalFleetCap,
  };
  };

  if (primaryVehicles.length > 0) {
    const primaryRes = runSingleTripWithVehicles(
      primaryVehicles,
      new Set<string>(),
      allPrimaryEligibleCapacity
    );

    if (
      !isVolta1800 ||
      primaryRes.excedentes.length === 0 ||
      reserveVehicles.length === 0
    ) {
      return {
        ...primaryRes,
        ...(isVolta1800 && onibusExcluidos1800 > 0
          ? { onibusExcluidos1800 }
          : {}),
      };
    }
  }

  // Fallback incremental com veículos reserva (exclusivo quando a frota de vans ativas das 18:00 não comporta)
  const primaryCapSum = primaryVehicles.reduce(
    (s, v) => s + Math.round(Number(v.capacidade)),
    0
  );
  const missingSeats = Math.max(0, unlockedEligible.length - primaryCapSum);
  let startReserveCount = 1;
  if (missingSeats > 0) {
    let acc = 0;
    startReserveCount = 0;
    for (const rv of reserveVehicles) {
      startReserveCount += 1;
      acc += Math.round(Number(rv.capacidade));
      if (acc >= missingSeats) break;
    }
  }

  let bestWithReserve: RoteirizacaoOptimizeResponse | null = null;
  for (
    let rCount = Math.max(1, startReserveCount);
    rCount <= reserveVehicles.length;
    rCount++
  ) {
    const chosenReserves = reserveVehicles.slice(0, rCount);
    const reserveIdsSet = new Set(chosenReserves.map((rv) => rv.id));
    const chosenReserveCap = chosenReserves.reduce(
      (s, v) => s + Math.round(Number(v.capacidade)),
      0
    );
    const attempt = runSingleTripWithVehicles(
      [...primaryVehicles, ...chosenReserves],
      reserveIdsSet,
      allPrimaryEligibleCapacity + chosenReserveCap
    );
    bestWithReserve = attempt;
    if (attempt.excedentes.length === 0) break;
  }

  const finalAttempt =
    bestWithReserve ||
    runSingleTripWithVehicles(
      primaryVehicles,
      new Set<string>(),
      allPrimaryEligibleCapacity
    );

  const usedReserveEntries = finalAttempt.rotas
    .filter((r) => r.usaVeiculoReserva && r.paradas.length > 0)
    .map((r) => ({
      veiculoId: r.veiculoId,
      identificacao: r.veiculoIdentificacao,
      placa: r.veiculoPlaca ?? null,
      capacidade: r.veiculoCapacidade,
    }));

  return {
    ...finalAttempt,
    ...(usedReserveEntries.length > 0
      ? { reservasAcionados: usedReserveEntries }
      : {}),
    ...(isVolta1800 && onibusExcluidos1800 > 0
      ? { onibusExcluidos1800 }
      : {}),
  };
}
