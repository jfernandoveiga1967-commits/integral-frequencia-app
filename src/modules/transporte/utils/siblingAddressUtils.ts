import {
  TransporteAluno,
  TransporteEndereco,
} from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  extractCepDigits,
  formatMainAddressText,
  normalizeAnoLetivo,
  normalizeNumeroResidencia,
  normalizeTextKey,
  parseFreeformAddressForGeocode,
} from './viagensDefaults';
import {
  isValidCoordPair,
  validateCoordinateInRmcPerimeter,
} from '../server/routeOptimizer';

export type PositionTargetMode = 'principal' | 'ida' | 'volta';

export interface ParsedDirectCoords {
  lat: number;
  lng: number;
  minDecimals: number;
}

export interface SiblingPositionSuggestion {
  alunoId: string;
  alunoNome: string;
  turma: string;
  matchType: 'same_address_and_surname' | 'same_address' | 'same_surname';
  matchLabel: string;
  lat: number;
  lng: number;
  addressSummary: string;
  score: number;
}

export interface SameAddressBatchCandidate {
  aluno: TransporteAluno;
  endereco: TransporteEndereco;
  targetField: PositionTargetMode;
  addressSummary: string;
}

const NAME_CONNECTORS = new Set([
  'da',
  'de',
  'do',
  'das',
  'dos',
  'e',
]);

const GENERATIONAL_SUFFIXES = new Set([
  'jr',
  'junior',
  'filho',
  'filha',
  'neto',
  'neta',
  'sobrinho',
  'sobrinha',
  'segundo',
  'terceiro',
]);

/**
 * Faz o parse de coordenadas digitadas/coladas no formato "lat, lng" (ponto ou vírgula decimal).
 */
export function parseDirectCoordinatesInput(
  input: string
): ParsedDirectCoords | null {
  const cleaned = String(input || '')
    .trim()
    .replace(/^\(\s*/, '')
    .replace(/\s*\)$/, '');
  if (!cleaned) return null;

  const match = cleaned.match(
    /^(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/
  );
  if (!match) return null;

  const latStr = match[1].replace(',', '.');
  const lngStr = match[2].replace(',', '.');
  const lat = Number(latStr);
  const lng = Number(lngStr);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;

  const decLat = latStr.includes('.') ? latStr.split('.')[1].length : 0;
  const decLng = lngStr.includes('.') ? lngStr.split('.')[1].length : 0;

  return {
    lat,
    lng,
    minDecimals: Math.min(decLat, decLng),
  };
}

function normalizeCityKey(raw?: string | null): string {
  return normalizeTextKey(raw || '')
    .replace(/\s*[-/]\s*sp$/, '')
    .trim();
}

function normalizeStreetKey(raw?: string | null): string {
  return normalizeTextKey(raw || '')
    .replace(/\bav\.?\b/g, 'avenida')
    .replace(/\br\.?\b/g, 'rua')
    .replace(/\bal\.?\b/g, 'alameda')
    .replace(/\bestr\.?\b/g, 'estrada')
    .replace(/\bpca\.?\b/g, 'praca')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeNumberKey(raw?: string | null): string {
  const norm = normalizeTextKey(raw || '');
  if (!norm || norm === 'sn' || norm === 's/n' || norm === 's n' || norm === 'sem numero') {
    return '';
  }
  return normalizeNumeroResidencia(norm);
}

interface NormalizedAddrParts {
  street: string;
  number: string;
  city: string;
  cep: string;
  fullText: string;
}

function buildPartsFromEndereco(
  end?: Partial<TransporteEndereco> | null
): NormalizedAddrParts {
  if (!end) {
    return { street: '', number: '', city: '', cep: '', fullText: '' };
  }
  return {
    street: normalizeStreetKey(end.logradouro),
    number: normalizeNumberKey(end.numero),
    city: normalizeCityKey(end.cidade),
    cep: extractCepDigits(end.cep),
    fullText: normalizeTextKey(
      formatMainAddressText({
        logradouro: end.logradouro || '',
        numero: end.numero || '',
        bairro: end.bairro || '',
        cidade: end.cidade || '',
        cep: end.cep || '',
      })
    ),
  };
}

function buildPartsFromFreeform(
  text?: string | null,
  fallbackCity?: string | null
): NormalizedAddrParts {
  const clean = String(text || '').trim();
  if (!clean) {
    return { street: '', number: '', city: '', cep: '', fullText: '' };
  }
  const parsed = parseFreeformAddressForGeocode(clean, fallbackCity || '');
  return {
    street: normalizeStreetKey(parsed.logradouro),
    number: normalizeNumberKey(parsed.numero),
    city: normalizeCityKey(parsed.cidade),
    cep: extractCepDigits(parsed.cep),
    fullText: normalizeTextKey(clean),
  };
}

export function areNormalizedAddressesSame(
  a: NormalizedAddrParts,
  b: NormalizedAddrParts
): boolean {
  if (a.fullText && b.fullText && a.fullText === b.fullText && a.fullText.length >= 6) {
    return true;
  }

  if (a.street.length >= 3 && b.street.length >= 3 && a.street === b.street) {
    if (a.number && b.number && a.number === b.number) {
      if (!a.city || !b.city || a.city === b.city) {
        return true;
      }
      if (a.cep.length === 8 && a.cep === b.cep) {
        return true;
      }
    }
    if (
      !a.number &&
      !b.number &&
      a.street.length >= 5 &&
      a.cep.length === 8 &&
      a.cep === b.cep &&
      (!a.city || !b.city || a.city === b.city)
    ) {
      return true;
    }
  }

  return false;
}

export function extractSurnameTokens(nome: string): string[] {
  const tokens = normalizeTextKey(nome)
    .split(' ')
    .filter((t) => t.length > 0 && !NAME_CONNECTORS.has(t));

  while (
    tokens.length > 2 &&
    GENERATIONAL_SUFFIXES.has(tokens[tokens.length - 1])
  ) {
    tokens.pop();
  }

  if (tokens.length <= 1) return [];
  return tokens.slice(1);
}

function compareSurnames(
  alunoA: TransporteAluno,
  alunoB: TransporteAluno
): { matches: boolean; strong: boolean } {
  const respA = normalizeTextKey(alunoA.responsavelNome || '');
  const respB = normalizeTextKey(alunoB.responsavelNome || '');
  const sameResp = Boolean(respA && respB && respA.length >= 5 && respA === respB);

  const surA = extractSurnameTokens(alunoA.nome);
  const surB = extractSurnameTokens(alunoB.nome);

  if (surA.length === 0 || surB.length === 0) {
    return { matches: sameResp, strong: sameResp };
  }

  const lastA = surA[surA.length - 1];
  const lastB = surB[surB.length - 1];
  const lastMatches = lastA.length >= 2 && lastA === lastB;

  const tailA = surA.slice(-2).join(' ');
  const tailB = surB.slice(-2).join(' ');
  const multiTailMatches =
    surA.length >= 2 && surB.length >= 2 && tailA === tailB;

  if (multiTailMatches || sameResp) {
    return { matches: true, strong: true };
  }

  if (lastMatches) {
    return { matches: true, strong: false };
  }

  return { matches: false, strong: false };
}

function resolveCandidateValidCoord(
  candidate: TransporteAluno,
  candidateEnd: TransporteEndereco | undefined,
  mode: PositionTargetMode,
  escolaCoord: { lat: number | null; lng: number | null } | null
): { lat: number; lng: number } | null {
  const tryOrder: Array<{ lat: number | null | undefined; lng: number | null | undefined }> =
    mode === 'ida'
      ? [
          { lat: candidate.latIda, lng: candidate.lngIda },
          { lat: candidateEnd?.lat, lng: candidateEnd?.lng },
        ]
      : mode === 'volta'
      ? [
          { lat: candidate.latVolta, lng: candidate.lngVolta },
          { lat: candidateEnd?.lat, lng: candidateEnd?.lng },
        ]
      : [
          { lat: candidateEnd?.lat, lng: candidateEnd?.lng },
          { lat: candidate.latIda, lng: candidate.lngIda },
          { lat: candidate.latVolta, lng: candidate.lngVolta },
        ];

  for (const pt of tryOrder) {
    if (!isValidCoordPair(pt.lat, pt.lng)) continue;
    if (
      validateCoordinateInRmcPerimeter({ lat: pt.lat, lng: pt.lng }, escolaCoord)
        .valid
    ) {
      return {
        lat: Number(pt.lat.toFixed(6)),
        lng: Number(pt.lng.toFixed(6)),
      };
    }
  }

  return null;
}

function resolveTargetParts(
  targetAluno: TransporteAluno,
  targetEndereco: TransporteEndereco | null | undefined,
  mode: PositionTargetMode
): NormalizedAddrParts {
  if (mode === 'ida' && targetAluno.enderecoIda?.trim()) {
    return buildPartsFromFreeform(
      targetAluno.enderecoIda,
      targetEndereco?.cidade
    );
  }
  if (mode === 'volta' && targetAluno.enderecoVolta?.trim()) {
    return buildPartsFromFreeform(
      targetAluno.enderecoVolta,
      targetEndereco?.cidade
    );
  }
  return buildPartsFromEndereco(targetEndereco);
}

/**
 * Detecta outros alunos ativos do mesmo Ano Letivo que compartilhem o mesmo endereço
 * normalizado ou mesmo sobrenome e já possuam coordenadas válidas dentro da RMC.
 */
export function findSiblingPositionSuggestions(params: {
  targetAluno: TransporteAluno;
  targetEndereco: TransporteEndereco | null | undefined;
  mode: PositionTargetMode;
  allAlunos: TransporteAluno[];
  enderecoByAlunoId: Map<string, TransporteEndereco>;
  escolaCoord: { lat: number | null; lng: number | null } | null;
}): SiblingPositionSuggestion[] {
  const {
    targetAluno,
    targetEndereco,
    mode,
    allAlunos,
    enderecoByAlunoId,
    escolaCoord,
  } = params;

  const targetAno = normalizeAnoLetivo(
    targetAluno.anoLetivo,
    DEFAULT_ANO_LETIVO_TRANSPORTE
  );
  const targetParts = resolveTargetParts(targetAluno, targetEndereco, mode);
  const targetMainParts = buildPartsFromEndereco(targetEndereco);

  const suggestions: SiblingPositionSuggestion[] = [];

  for (const cand of allAlunos) {
    if (cand.id === targetAluno.id) continue;
    if (!cand.ativo) continue;
    const candAno = normalizeAnoLetivo(
      cand.anoLetivo,
      DEFAULT_ANO_LETIVO_TRANSPORTE
    );
    if (candAno !== targetAno) continue;

    const candEnd = enderecoByAlunoId.get(cand.id);
    const validCoord = resolveCandidateValidCoord(
      cand,
      candEnd,
      mode,
      escolaCoord
    );
    if (!validCoord) continue;

    const candMainParts = buildPartsFromEndereco(candEnd);
    const candIdaParts = cand.enderecoIda?.trim()
      ? buildPartsFromFreeform(cand.enderecoIda, candEnd?.cidade)
      : null;
    const candVoltaParts = cand.enderecoVolta?.trim()
      ? buildPartsFromFreeform(cand.enderecoVolta, candEnd?.cidade)
      : null;

    let sameAddress = areNormalizedAddressesSame(targetParts, candMainParts);
    if (!sameAddress && mode === 'ida' && candIdaParts) {
      sameAddress = areNormalizedAddressesSame(targetParts, candIdaParts);
    }
    if (!sameAddress && mode === 'volta' && candVoltaParts) {
      sameAddress = areNormalizedAddressesSame(targetParts, candVoltaParts);
    }
    if (!sameAddress && mode === 'principal') {
      if (candIdaParts && areNormalizedAddressesSame(targetMainParts, candIdaParts)) {
        sameAddress = true;
      } else if (
        candVoltaParts &&
        areNormalizedAddressesSame(targetMainParts, candVoltaParts)
      ) {
        sameAddress = true;
      }
    }

    const surnameCheck = compareSurnames(targetAluno, cand);
    if (!sameAddress && !surnameCheck.matches) continue;

    let score = 0;
    let matchType: SiblingPositionSuggestion['matchType'] = 'same_surname';
    let matchLabel = 'Mesmo sobrenome';

    if (sameAddress && surnameCheck.matches) {
      score = 100;
      matchType = 'same_address_and_surname';
      matchLabel = 'Mesmo endereço e sobrenome';
    } else if (sameAddress) {
      score = 80;
      matchType = 'same_address';
      matchLabel = 'Mesmo endereço';
    } else if (surnameCheck.strong) {
      score = 50;
      matchType = 'same_surname';
      matchLabel = 'Irmão / mesmo sobrenome';
    } else {
      const sameStreet =
        targetParts.street.length >= 3 &&
        candMainParts.street === targetParts.street;
      score = sameStreet ? 40 : 20;
      matchType = 'same_surname';
      matchLabel = 'Mesmo sobrenome';
    }

    const addrSummary =
      formatMainAddressText({
        logradouro: candEnd?.logradouro || '',
        numero: candEnd?.numero || '',
        bairro: candEnd?.bairro || '',
        cidade: candEnd?.cidade || '',
      }) ||
      cand.enderecoIda ||
      cand.enderecoVolta ||
      'Endereço cadastrado';

    suggestions.push({
      alunoId: cand.id,
      alunoNome: cand.nome,
      turma: cand.turma,
      matchType,
      matchLabel,
      lat: validCoord.lat,
      lng: validCoord.lng,
      addressSummary: addrSummary,
      score,
    });
  }

  suggestions.sort(
    (a, b) =>
      b.score - a.score || a.alunoNome.localeCompare(b.alunoNome, 'pt-BR')
  );

  return suggestions.slice(0, 6);
}

/**
 * Encontra outros alunos ativos do mesmo Ano Letivo que compartilhem o mesmo
 * endereço normalizado (para aplicação em lote ao confirmar posição manual).
 */
export function findSameAddressBatchCandidates(params: {
  targetAluno: TransporteAluno;
  targetEndereco: TransporteEndereco | null | undefined;
  mode: PositionTargetMode;
  allAlunos: TransporteAluno[];
  enderecoByAlunoId: Map<string, TransporteEndereco>;
}): SameAddressBatchCandidate[] {
  const { targetAluno, targetEndereco, mode, allAlunos, enderecoByAlunoId } =
    params;

  const targetAno = normalizeAnoLetivo(
    targetAluno.anoLetivo,
    DEFAULT_ANO_LETIVO_TRANSPORTE
  );
  const targetParts = resolveTargetParts(targetAluno, targetEndereco, mode);

  if (!targetParts.street && !targetParts.fullText) {
    return [];
  }

  const results: SameAddressBatchCandidate[] = [];

  for (const cand of allAlunos) {
    if (cand.id === targetAluno.id) continue;
    if (!cand.ativo) continue;
    const candAno = normalizeAnoLetivo(
      cand.anoLetivo,
      DEFAULT_ANO_LETIVO_TRANSPORTE
    );
    if (candAno !== targetAno) continue;

    const candEnd: TransporteEndereco = enderecoByAlunoId.get(cand.id) || {
      alunoId: cand.id,
      logradouro: '',
      numero: '',
      cidade: '',
      lat: null,
      lng: null,
      status: 'pendente',
      atualizadoEm: cand.atualizadoEm,
    };

    const candMainParts = buildPartsFromEndereco(candEnd);
    const candIdaParts = cand.enderecoIda?.trim()
      ? buildPartsFromFreeform(cand.enderecoIda, candEnd.cidade)
      : null;
    const candVoltaParts = cand.enderecoVolta?.trim()
      ? buildPartsFromFreeform(cand.enderecoVolta, candEnd.cidade)
      : null;

    let matchedField: PositionTargetMode | null = null;
    if (mode === 'ida') {
      if (candIdaParts && areNormalizedAddressesSame(targetParts, candIdaParts)) {
        matchedField = 'ida';
      } else if (areNormalizedAddressesSame(targetParts, candMainParts)) {
        matchedField = 'principal';
      }
    } else if (mode === 'volta') {
      if (candVoltaParts && areNormalizedAddressesSame(targetParts, candVoltaParts)) {
        matchedField = 'volta';
      } else if (areNormalizedAddressesSame(targetParts, candMainParts)) {
        matchedField = 'principal';
      }
    } else {
      if (areNormalizedAddressesSame(targetParts, candMainParts)) {
        matchedField = 'principal';
      }
    }

    if (!matchedField) continue;

    const addrSummary =
      matchedField === 'ida'
        ? cand.enderecoIda || ''
        : matchedField === 'volta'
        ? cand.enderecoVolta || ''
        : formatMainAddressText(candEnd) || 'Mesmo endereço';

    results.push({
      aluno: cand,
      endereco: candEnd,
      targetField: matchedField,
      addressSummary: addrSummary,
    });
  }

  results.sort((a, b) =>
    a.aluno.nome.localeCompare(b.aluno.nome, 'pt-BR')
  );
  return results;
}
