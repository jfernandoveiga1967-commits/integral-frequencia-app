import type { WorkBook } from 'xlsx';
import {
  ImportAnalysisResult,
  ImportColumnMapping,
  ImportDuplicateConflict,
  ImportFieldKey,
  ImportParsedRow,
  ImportRowError,
  TransporteAluno,
} from '../types';
import {
  buildStudentDedupeKey,
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  deriveDefaultViagensIds,
  MAX_ANO_LETIVO_TRANSPORTE,
  MIN_ANO_LETIVO_TRANSPORTE,
  normalizeAnoLetivo,
  normalizeCep,
  normalizeTextKey,
  normalizeTransporteTurno,
  resolveAlternativeAddressField,
} from '../utils/viagensDefaults';

export interface SpreadsheetParseOutput {
  headers: string[];
  rows: Record<string, string>[];
}

export const IMPORT_FIELD_LABELS: Record<
  ImportFieldKey,
  { label: string; required: boolean; aliases: string[] }
> = {
  nome: {
    label: 'Nome do Aluno',
    required: true,
    aliases: ['nome', 'aluno', 'nome do aluno', 'estudante', 'crianca'],
  },
  turma: {
    label: 'Turma',
    required: true,
    aliases: ['turma', 'serie', 'ano', 'classe'],
  },
  turno: {
    label: 'Turno (manhã | tarde | integral)',
    required: true,
    aliases: ['turno', 'periodo'],
  },
  segmento: {
    label: 'Segmento (Infantil, Fund I, Fund II, EM)',
    required: false,
    aliases: ['segmento', 'nivel', 'etapa'],
  },
  usaTransporte: {
    label: 'Usa Transporte (Sim/Não)',
    required: false,
    aliases: ['usa transporte', 'usatransporte', 'transporte', 'ativo transporte'],
  },
  responsavelNome: {
    label: 'Responsável (opcional)',
    required: false,
    aliases: ['responsavel', 'nome responsavel', 'responsavel nome', 'mae', 'pai'],
  },
  responsavelTelefone: {
    label: 'Telefone Responsável (opcional)',
    required: false,
    aliases: ['telefone', 'celular', 'whatsapp', 'contato', 'telefone responsavel'],
  },
  logradouro: {
    label: 'Logradouro (Rua/Av)',
    required: false,
    aliases: ['logradouro', 'rua', 'avenida', 'endereco', 'endereço'],
  },
  numero: {
    label: 'Número',
    required: false,
    aliases: ['numero', 'num', 'nº', 'n'],
  },
  complemento: {
    label: 'Complemento',
    required: false,
    aliases: ['complemento', 'apto', 'bloco', 'casa'],
  },
  bairro: {
    label: 'Bairro',
    required: false,
    aliases: ['bairro', 'vila', 'jardim'],
  },
  cidade: {
    label: 'Cidade',
    required: false,
    aliases: ['cidade', 'municipio'],
  },
  cep: {
    label: 'CEP',
    required: false,
    aliases: ['cep', 'codigo postal'],
  },
  enderecoIda: {
    label: 'Endereço Ida (Específico)',
    required: false,
    aliases: [
      'endereco ida especifico',
      'endereco ida (especifico)',
      'endereco ida',
      'endereco de ida',
      'embarque ida',
      'ida especifico',
    ],
  },
  enderecoVolta: {
    label: 'Endereço Volta (Específico)',
    required: false,
    aliases: [
      'endereco volta especifico',
      'endereco volta (especifico)',
      'endereco volta',
      'endereco de volta',
      'desembarque volta',
      'volta especifico',
    ],
  },
  anoLetivo: {
    label: 'Ano Letivo (opcional — padrão: ano ativo)',
    required: false,
    aliases: ['ano letivo', 'anoletivo', 'ano escolar'],
  },
};

export async function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  fileName?: string
): Promise<SpreadsheetParseOutput> {
  const XLSX = await import('xlsx');
  let workbook: WorkBook;
  const lowerName = (fileName || '').toLowerCase();

  if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(buffer).replace(/^\uFEFF/, '');
    const firstLine = text.split(/\r?\n/)[0] || '';
    const semicolonCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const fs = semicolonCount > commaCount ? ';' : ',';
    workbook = XLSX.read(text, { type: 'string', FS: fs });
  } else {
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return { headers: [], rows: [] };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (rawMatrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = rawMatrix[0].map((h, idx) => {
    const text = String(h ?? '').trim();
    return text || `Coluna ${idx + 1}`;
  });

  const rows: Record<string, string>[] = [];
  for (let r = 1; r < rawMatrix.length; r++) {
    const rowArr = rawMatrix[r];
    if (!Array.isArray(rowArr)) continue;
    const obj: Record<string, string> = {};
    let hasAnyValue = false;
    headers.forEach((header, idx) => {
      const val = String(rowArr[idx] ?? '').trim();
      if (val) hasAnyValue = true;
      obj[header] = val;
    });
    if (hasAnyValue) {
      rows.push(obj);
    }
  }

  return { headers, rows };
}

export function suggestColumnMapping(headers: string[]): ImportColumnMapping {
  const mapping: ImportColumnMapping = {};
  const normalizedHeaders = headers.map((h) => ({
    raw: h,
    norm: normalizeTextKey(h),
  }));

  (Object.keys(IMPORT_FIELD_LABELS) as ImportFieldKey[]).forEach((fieldKey) => {
    const aliases = IMPORT_FIELD_LABELS[fieldKey].aliases;
    const exactMatch = normalizedHeaders.find((h) => aliases.includes(h.norm));
    if (exactMatch) {
      mapping[fieldKey] = exactMatch.raw;
      return;
    }
    const partialMatch = normalizedHeaders.find((h) => {
      if (fieldKey === 'logradouro' && (h.norm.includes('ida') || h.norm.includes('volta'))) {
        return false;
      }
      return aliases.some((alias) => alias.length >= 3 && h.norm.includes(alias));
    });
    if (partialMatch) {
      mapping[fieldKey] = partialMatch.raw;
    }
  });

  return mapping;
}

function parseUsaTransporte(raw?: string): { valid: boolean; value: boolean } {
  const norm = normalizeTextKey(raw || '');
  if (!norm) return { valid: true, value: true };
  if (['sim', 's', '1', 'true', 'yes', 'ativo', 'usa'].includes(norm)) {
    return { valid: true, value: true };
  }
  if (['nao', 'n', '0', 'false', 'no', 'inativo', 'nao usa'].includes(norm)) {
    return { valid: true, value: false };
  }
  return { valid: false, value: true };
}

function inferSegmentoFromTurma(turma: string): string {
  const norm = normalizeTextKey(turma);
  if (!norm) return '';
  if (/\b(em|ensino medio|1a serie|2a serie|3a serie|1º em|2º em|3º em)\b/.test(norm)) {
    return 'EM';
  }
  if (
    norm.includes('maternal') ||
    norm.includes('bercario') ||
    norm.includes('infantil') ||
    norm.includes('pre') ||
    norm.includes('jardim')
  ) {
    return 'Infantil';
  }
  if (/\b[1-5][ºo°]?\s*ano\b/.test(norm)) {
    return 'Fundamental I';
  }
  if (/\b[6-9][ºo°]?\s*ano\b/.test(norm)) {
    return 'Fundamental II';
  }
  return 'Outro';
}

export function analyzeImportRows(params: {
  rows: Record<string, string>[];
  mapping: ImportColumnMapping;
  existingAlunos: TransporteAluno[];
  defaultAnoLetivo?: number;
}): ImportAnalysisResult {
  const { rows, mapping, existingAlunos } = params;
  const fallbackAnoLetivo = normalizeAnoLetivo(
    params.defaultAnoLetivo,
    DEFAULT_ANO_LETIVO_TRANSPORTE
  );
  const errors: ImportRowError[] = [];
  const validRows: ImportParsedRow[] = [];
  const conflicts: ImportDuplicateConflict[] = [];

  const existingByKey = new Map<string, TransporteAluno>();
  existingAlunos.forEach((a) => {
    existingByKey.set(
      buildStudentDedupeKey(
        a.nome,
        a.turma,
        normalizeAnoLetivo(a.anoLetivo, fallbackAnoLetivo)
      ),
      a
    );
  });

  const seenInSheet = new Map<string, number>();

  rows.forEach((row, index) => {
    const lineNumber = index + 2; // Cabeçalho na linha 1
    const getVal = (key: ImportFieldKey): string => {
      const col = mapping[key];
      return col ? String(row[col] ?? '').trim() : '';
    };

    const nome = getVal('nome');
    const turma = getVal('turma');
    const turnoRaw = getVal('turno');
    const segmentoRaw = getVal('segmento');
    const usaTransporteRaw = getVal('usaTransporte');
    const responsavelNome = getVal('responsavelNome');
    const responsavelTelefone = getVal('responsavelTelefone');
    const logradouro = getVal('logradouro');
    const numero = getVal('numero');
    const complemento = getVal('complemento');
    const bairro = getVal('bairro');
    const cidade = getVal('cidade');
    const cepRaw = getVal('cep');
    const enderecoIdaRaw = getVal('enderecoIda');
    const enderecoVoltaRaw = getVal('enderecoVolta');
    const anoLetivoRaw = getVal('anoLetivo');

    const rowErrors: string[] = [];

    if (!nome) {
      rowErrors.push('Nome do aluno obrigatório.');
    }
    if (!turma) {
      rowErrors.push('Turma obrigatória.');
    }

    const turno = normalizeTransporteTurno(turnoRaw);
    if (!turno) {
      rowErrors.push(
        turnoRaw
          ? `Turno inválido ("${turnoRaw}"). Use manhã, tarde ou integral.`
          : 'Turno obrigatório (manhã, tarde ou integral).'
      );
    }

    const usaT = parseUsaTransporte(usaTransporteRaw);
    if (!usaT.valid) {
      rowErrors.push(`Valor inválido para "Usa Transporte": "${usaTransporteRaw}".`);
    }

    const cepDigits = cepRaw.replace(/\D/g, '');
    if (cepRaw && cepDigits.length !== 8) {
      rowErrors.push(`CEP inválido ("${cepRaw}"). Informe 8 dígitos ou deixe vazio.`);
    }

    let rowAnoLetivo = fallbackAnoLetivo;
    if (anoLetivoRaw) {
      const parsedAno = Number(anoLetivoRaw);
      if (
        !Number.isInteger(parsedAno) ||
        parsedAno < MIN_ANO_LETIVO_TRANSPORTE ||
        parsedAno > MAX_ANO_LETIVO_TRANSPORTE
      ) {
        rowErrors.push(
          `Ano Letivo inválido ("${anoLetivoRaw}"). Use ano entre ${MIN_ANO_LETIVO_TRANSPORTE} e ${MAX_ANO_LETIVO_TRANSPORTE} ou deixe vazio.`
        );
      } else {
        rowAnoLetivo = parsedAno;
      }
    }

    if (rowErrors.length > 0 || !turno) {
      errors.push({
        linha: lineNumber,
        nome: nome || undefined,
        mensagens: rowErrors,
      });
      return;
    }

    const segmento = segmentoRaw || inferSegmentoFromTurma(turma);
    const viagensIds = deriveDefaultViagensIds(segmento, turno, turma);

    const cepFormatted = normalizeCep(cepRaw) || undefined;
    const enderecoIdaResolved = resolveAlternativeAddressField(enderecoIdaRaw, {
      logradouro,
      numero,
      complemento,
      bairro,
      cidade,
      cep: cepFormatted,
    });
    const enderecoVoltaResolved = resolveAlternativeAddressField(enderecoVoltaRaw, {
      logradouro,
      numero,
      complemento,
      bairro,
      cidade,
      cep: cepFormatted,
    });

    const parsed: ImportParsedRow = {
      linha: lineNumber,
      nome,
      segmento,
      turma,
      turno,
      usaTransporte: usaT.value,
      viagensIds,
      responsavelNome: responsavelNome || undefined,
      responsavelTelefone: responsavelTelefone || undefined,
      logradouro,
      numero,
      complemento: complemento || undefined,
      bairro: bairro || undefined,
      cidade,
      cep: cepFormatted,
      enderecoIda: enderecoIdaResolved || undefined,
      enderecoVolta: enderecoVoltaResolved || undefined,
      anoLetivo: rowAnoLetivo,
    };

    const dedupeKey = buildStudentDedupeKey(nome, turma, rowAnoLetivo);
    const existingMatch = existingByKey.get(dedupeKey);
    const firstSheetLine = seenInSheet.get(dedupeKey);

    if (existingMatch) {
      conflicts.push({
        chave: `${dedupeKey}__L${lineNumber}`,
        linha: lineNumber,
        nome,
        turma,
        origemConflito: 'existente',
        alunoExistenteId: existingMatch.id,
        resolucao: 'atualizar',
      });
    } else if (firstSheetLine !== undefined) {
      conflicts.push({
        chave: `${dedupeKey}__L${lineNumber}`,
        linha: lineNumber,
        nome,
        turma,
        origemConflito: 'planilha',
        resolucao: 'ignorar',
      });
    } else {
      seenInSheet.set(dedupeKey, lineNumber);
    }

    validRows.push(parsed);
  });

  return {
    validRows,
    errors,
    conflicts,
    totalRowsRead: rows.length,
  };
}
