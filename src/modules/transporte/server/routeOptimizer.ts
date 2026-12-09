import {
  RoteirizacaoOptimizeRequest,
  RoteirizacaoOptimizeResponse,
  TransporteAluno,
  TransporteEndereco,
  TransporteRota,
  TransporteRotaExcedente,
  TransporteRotaOutlier,
  TransporteRotaParada,
  TransporteRotaSemCoordenada,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import {
  DEFAULT_TRANSPORTE_VIAGENS,
  evaluateStudentTripEligibility,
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
      if (isValidCoordPair(aluno.latIda, aluno.lngIda)) {
        const texto =
          String(aluno.enderecoIda || '').trim() || mainAddressText || 'Endereço de Ida';
        resolved = {
          lat: Number(aluno.latIda.toFixed(6)),
          lng: Number(aluno.lngIda.toFixed(6)),
          texto,
          origemCoordenada: 'ida',
          clusterKey: `coord:${aluno.latIda.toFixed(4)},${aluno.lngIda.toFixed(4)}|${normalizeTextKey(texto)}`,
        };
      }
    } else if (isValidCoordPair(aluno.latVolta, aluno.lngVolta)) {
      const texto =
        String(aluno.enderecoVolta || '').trim() || mainAddressText || 'Endereço de Volta';
      resolved = {
        lat: Number(aluno.latVolta.toFixed(6)),
        lng: Number(aluno.lngVolta.toFixed(6)),
        texto,
        origemCoordenada: 'volta',
        clusterKey: `coord:${aluno.latVolta.toFixed(4)},${aluno.lngVolta.toFixed(4)}|${normalizeTextKey(texto)}`,
      };
    }

    if (!resolved && end && isValidCoordPair(end.lat, end.lng)) {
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
        lat: Number(end.lat.toFixed(6)),
        lng: Number(end.lng.toFixed(6)),
        texto,
        origemCoordenada: 'principal',
        clusterKey:
          streetKey || `coord:${end.lat.toFixed(4)},${end.lng.toFixed(4)}`,
      };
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

function estimateBucketRouteMetrics(
  clusters: StopCluster[],
  sentido: 'ida' | 'volta',
  escola: { lat: number; lng: number },
  dwellMin: number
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

  const ordered = sequenceClustersForVehicle(clusters, sentido, escola);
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

/**
 * Motor CVRP determinístico em 2 fases:
 *  Fase 1: Setorização angular compacta (Sweep + refinamento) respeitando capacidade,
 *          extensão máxima de 35 km e duração máxima de 65 min por rota.
 *          Em viagens de Volta, utiliza o veículo da Ida como âncora prioritária de alocação,
 *          mantendo alunos centrais juntos e realocando apenas o excedente geográfico (borda).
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
  const dwellMin =
    typeof config?.tempoParadaPorAlunoMin === 'number' &&
    Number.isFinite(config.tempoParadaPorAlunoMin) &&
    config.tempoParadaPorAlunoMin >= 0
      ? Math.round(config.tempoParadaPorAlunoMin)
      : DEFAULT_STOP_DWELL_MIN;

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

  const activeVehicles = veiculos
    .filter((v) => v.ativo && Number(v.capacidade) > 0 && !lockedVehicleIds.has(v.id))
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
    .filter((v) => v.ativo && Number(v.capacidade) > 0)
    .reduce((sum, v) => sum + Math.round(Number(v.capacidade)), 0);

  if (activeVehicles.length === 0) {
    const excedentes: TransporteRotaExcedente[] = unlockedEligible.map((s) => ({
      alunoId: s.aluno.id,
      alunoNome: s.aluno.nome,
      turma: s.aluno.turma,
      enderecoTexto: s.enderecoTexto,
      motivo:
        lockedForTrip.length > 0
          ? 'Todas as rotas disponíveis nesta viagem estão confirmadas/travadas.'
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
      capacidadeTotalFrota: allActiveCapacity,
    };
  }

  const maxVehicleCap = Math.max(
    ...activeVehicles.map((v) => Math.round(Number(v.capacidade)))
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

  const buckets: VehicleBucket[] = activeVehicles.map((v, idx) => {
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

  const unlockedTotalCap = buckets.reduce((sum, b) => sum + b.capacidade, 0);
  const totalDemand = unlockedEligible.length;
  const overflowsCapacity = totalDemand > unlockedTotalCap;

  const targetLoads = buckets.map((b) =>
    overflowsCapacity
      ? b.capacidade
      : Math.min(
          b.capacidade,
          Math.max(
            1,
            Math.ceil((totalDemand * b.capacidade) / Math.max(1, unlockedTotalCap))
          )
        )
  );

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
      dwellMin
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
      .sort((a, b) => a.capacidade - b.capacidade);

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
                const metricsA = estimateBucketRouteMetrics(candA, viagem.sentido, escola, dwellMin);
                const metricsB = estimateBucketRouteMetrics(candB, viagem.sentido, escola, dwellMin);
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

                  const metricsA = estimateBucketRouteMetrics(candA, viagem.sentido, escola, dwellMin);
                  const metricsB = estimateBucketRouteMetrics(candB, viagem.sentido, escola, dwellMin);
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
            ? reallocationReasonByClusterId.get(cl.id) ||
              (st.origemCoordenada === 'volta'
                ? 'Endereço de Volta distinto'
                : 'Capacidade / setor na Volta')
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
      veiculoTipo: bucket.veiculo.tipo,
      veiculoCapacidade: bucket.capacidade,
      condutorNome: bucket.veiculo.condutorNome || '',
      condutorTelefone: bucket.veiculo.condutorTelefone || '',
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
    capacidadeTotalFrota: allActiveCapacity,
  };
}
