import type jsPDF from 'jspdf';
import {
  TransporteRota,
  TransporteRotaParada,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';
import { extractVehiclePrefix } from './officialFleet';
import {
  classifyIdaTripKind,
  classifyReturnTripKind,
  normalizeAnoLetivo,
} from './viagensDefaults';
import { mergeSobeDesceParadasForDisplay } from '../server/routeOptimizer';

export interface RotaFleetDisplay {
  prefixo: string;
  placa: string;
  motorista: string;
  capacidade: number;
  identificacao: string;
  regiao: string;
}

export function resolveRotaFleetDisplay(
  rota: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>
): RotaFleetDisplay {
  const veic = veiculoById?.get(rota.veiculoId) || null;
  const prefixo =
    String(rota.veiculoPrefixo || '').trim() ||
    (veic ? extractVehiclePrefix(veic) : '') ||
    extractVehiclePrefix({
      carro: rota.veiculoPrefixo || undefined,
      identificacao: rota.veiculoIdentificacao,
    });
  const placa =
    String(rota.veiculoPlaca || veic?.placa || '')
      .trim()
      .toUpperCase() || '—';
  const motorista =
    String(rota.condutorNome || veic?.condutorNome || '').trim() ||
    'Não informado';
  const capacidade = Math.round(
    Number(rota.veiculoCapacidade) || veic?.capacidade || 0
  );
  const identificacao =
    String(rota.veiculoIdentificacao || veic?.identificacao || '').trim() ||
    (prefixo ? `Carro ${prefixo}` : 'Veículo');
  const regiao = String(rota.regiaoRota || veic?.regiaoRota || '').trim();

  return {
    prefixo,
    placa,
    motorista,
    capacidade,
    identificacao,
    regiao,
  };
}

export function compareRoutesByCarroPrefix(
  a: TransporteRota,
  b: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>
): number {
  const fleetA = resolveRotaFleetDisplay(a, veiculoById);
  const fleetB = resolveRotaFleetDisplay(b, veiculoById);
  const rawA = fleetA.prefixo || fleetA.identificacao;
  const rawB = fleetB.prefixo || fleetB.identificacao;

  const numA = /^\d+$/.test(rawA) ? Number(rawA) : Number.NaN;
  const numB = /^\d+$/.test(rawB) ? Number(rawB) : Number.NaN;

  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
    return numA - numB;
  }

  return rawA.localeCompare(rawB, 'pt-BR', { numeric: true });
}

export function sortRoutesByCarroPrefix(
  rotas: TransporteRota[],
  veiculoById?: Map<string, TransporteVeiculo>
): TransporteRota[] {
  return [...rotas].sort((a, b) =>
    compareRoutesByCarroPrefix(a, b, veiculoById)
  );
}

export function sanitizePdfSlug(val: string, fallback: string): string {
  const cleaned = String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

export function buildManifestFileName(
  rota: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>
): string {
  const fleet = resolveRotaFleetDisplay(rota, veiculoById);
  const veicSlug = sanitizePdfSlug(
    fleet.prefixo ? `Carro_${fleet.prefixo}` : fleet.identificacao,
    'Veiculo'
  );
  const placaSlug =
    fleet.placa && fleet.placa !== '—'
      ? `_${sanitizePdfSlug(fleet.placa, '')}`
      : '';
  const viagemSlug = sanitizePdfSlug(rota.viagemNome || rota.viagemId, 'Viagem');
  return `Folha_de_Bordo_${veicSlug}${placaSlug}_${viagemSlug}.pdf`;
}

export function buildTripBookletFileName(
  viagem: Pick<TransporteViagem, 'id' | 'nome'>,
  anoLetivo: number
): string {
  const viagemSlug = sanitizePdfSlug(viagem.nome || viagem.id, 'Viagem');
  return `Caderno_Completo_${viagemSlug}_${anoLetivo}.pdf`;
}

export function buildDayPackageFileName(anoLetivo: number): string {
  return `Pacote_Completo_Dia_${anoLetivo}.pdf`;
}

function formatOriginLabel(
  origem: TransporteRotaParada['origemCoordenada']
): string {
  if (origem === 'ida') return 'Ida';
  if (origem === 'volta') return 'Volta';
  return 'Principal';
}

export type AutoTableRunner = (
  doc: jsPDF,
  options: Record<string, unknown>
) => void;

let pdfLibsPromise: Promise<{
  JsPdfCtor: typeof jsPDF;
  runAutoTable: AutoTableRunner;
}> | null = null;

async function loadPdfLibraries(): Promise<{
  JsPdfCtor: typeof jsPDF;
  runAutoTable: AutoTableRunner;
}> {
  if (!pdfLibsPromise) {
    pdfLibsPromise = Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]).then(([jspdfMod, autoTableMod]) => {
      const modAny = jspdfMod as unknown as {
        jsPDF?: typeof jsPDF;
        default?:
          | typeof jsPDF
          | { jsPDF?: typeof jsPDF; default?: typeof jsPDF };
      };
      const defaultVal = modAny.default as
        | (typeof jsPDF & { jsPDF?: typeof jsPDF; default?: typeof jsPDF })
        | undefined;
      const JsPdfCtor =
        (typeof modAny.jsPDF === 'function' && modAny.jsPDF) ||
        (typeof defaultVal === 'function' && defaultVal) ||
        (typeof defaultVal?.jsPDF === 'function' && defaultVal.jsPDF) ||
        (typeof defaultVal?.default === 'function' && defaultVal.default) ||
        (jspdfMod as unknown as typeof jsPDF);

      const autoTableAny = autoTableMod as unknown as {
        default?: AutoTableRunner | { default?: AutoTableRunner };
      };
      const runAutoTable =
        (typeof autoTableAny.default === 'function' && autoTableAny.default) ||
        (typeof (
          autoTableAny.default as { default?: AutoTableRunner } | undefined
        )?.default === 'function' &&
          (autoTableAny.default as { default: AutoTableRunner }).default) ||
        (autoTableMod as unknown as AutoTableRunner);

      return { JsPdfCtor, runAutoTable };
    });
  }
  return pdfLibsPromise;
}

export async function createLandscapeA4PdfWithAutoTable(): Promise<{
  doc: jsPDF;
  runAutoTable: AutoTableRunner;
}> {
  const { JsPdfCtor, runAutoTable } = await loadPdfLibraries();
  const doc = new JsPdfCtor({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });
  return { doc, runAutoTable };
}

function resolveTripScheduleLabel(
  viagem: Partial<TransporteViagem> | null | undefined,
  rotas: TransporteRota[]
): string {
  const explicit =
    viagem?.sentido === 'ida'
      ? viagem?.horarioLimiteChegada
      : viagem?.horarioSaidaEscola;
  if (explicit && explicit.trim()) {
    return viagem?.sentido === 'ida'
      ? `Chegada até ${explicit.trim()}`
      : `Saída às ${explicit.trim()}`;
  }
  const starts = rotas
    .map((r) => r.horarioSaidaPrevisto)
    .filter(Boolean)
    .sort();
  const ends = rotas
    .map((r) => r.horarioChegadaPrevisto)
    .filter(Boolean)
    .sort();
  if (starts.length > 0 && ends.length > 0) {
    return `${starts[0]} às ${ends[ends.length - 1]}`;
  }
  return 'Horário conforme rotas';
}

interface TripCoverPageParams {
  viagem: Pick<
    TransporteViagem,
    'id' | 'nome' | 'sentido' | 'horarioLimiteChegada' | 'horarioSaidaEscola'
  >;
  anoLetivo: number;
  rotas: TransporteRota[];
  veiculoById?: Map<string, TransporteVeiculo>;
  escolaEndereco?: string | null;
  packageSubtitle?: string;
}

function renderTripCoverPageToPdf(
  doc: jsPDF,
  runAutoTable: AutoTableRunner,
  params: TripCoverPageParams
): void {
  const {
    viagem,
    anoLetivo,
    rotas,
    veiculoById,
    escolaEndereco,
    packageSubtitle,
  } = params;
  const sortedRotas = sortRoutesByCarroPrefix(rotas, veiculoById);
  const pageW = doc.internal.pageSize.getWidth();

  const totalAlunos = sortedRotas.reduce((sum, r) => sum + r.totalAlunos, 0);
  const totalCapacidade = sortedRotas.reduce(
    (sum, r) => sum + resolveRotaFleetDisplay(r, veiculoById).capacidade,
    0
  );
  const totalKm = sortedRotas.reduce(
    (sum, r) => sum + (Number(r.distanciaTotalKm) || 0),
    0
  );
  const scheduleLabel = resolveTripScheduleLabel(viagem, sortedRotas);
  const sentidoLabel =
    viagem.sentido === 'ida' ? 'Ida — Recolha' : 'Volta — Entrega';

  // Cabeçalho institucional oficial
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 27, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    `COLÉGIO CRESCER — TRANSPORTE ESCOLAR (${anoLetivo})`,
    14,
    10.5
  );
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(
    packageSubtitle ||
      `FOLHA DE ROSTO / CAPA DA VIAGEM — ${viagem.nome.toUpperCase()}`,
    14,
    17.5
  );
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Sentido: ${sentidoLabel}   |   Horário da Viagem: ${scheduleLabel}${
      escolaEndereco ? `   |   Colégio: ${escolaEndereco}` : ''
    }`,
    14,
    23
  );

  // Quadro resumo da viagem
  const boxY = 32;
  const boxGap = 4;
  const boxW = (pageW - 28 - boxGap * 3) / 4;
  const summaryCards = [
    {
      label: 'VIAGEM / HORÁRIO',
      value: viagem.nome,
      sub: scheduleLabel,
    },
    {
      label: 'VEÍCULOS ATIVOS NA VIAGEM',
      value: `${sortedRotas.length} ${sortedRotas.length === 1 ? 'carro' : 'carros'}`,
      sub: `${totalCapacidade} assentos ofertados`,
    },
    {
      label: 'ALUNOS ALOCADOS',
      value: `${totalAlunos} alunos`,
      sub:
        totalCapacidade > 0
          ? `Ocupação média: ${Math.round((totalAlunos / totalCapacidade) * 100)}%`
          : 'Sem assentos',
    },
    {
      label: 'DISTÂNCIA TOTAL PREVISTA',
      value: `${totalKm.toFixed(1)} km`,
      sub: `Emitido em ${new Date().toLocaleDateString('pt-BR')}`,
    },
  ];

  summaryCards.forEach((card, idx) => {
    const x = 14 + idx * (boxW + boxGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, boxY, boxW, 18, 1.8, 1.8, 'FD');

    doc.setTextColor(100, 116, 139);
    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'bold');
    doc.text(card.label, x + 3, boxY + 5);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text(card.value, x + 3, boxY + 11.2, { maxWidth: boxW - 6 });

    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.text(card.sub, x + 3, boxY + 15.8, { maxWidth: boxW - 6 });
  });

  const rows = sortedRotas.map((r) => {
    const fleet = resolveRotaFleetDisplay(r, veiculoById);
    const carroLabel = `${fleet.prefixo || fleet.identificacao}${
      r.usaVeiculoReserva ? ' (Reserva)' : ''
    }`;
    const ocupacaoLabel =
      r.sobeDesceAtivo && typeof r.sobeDesceLotacaoPico === 'number'
        ? `${r.totalAlunos}/${fleet.capacidade} (Pico ${r.sobeDesceLotacaoPico})`
        : `${r.totalAlunos}/${fleet.capacidade}`;
    return [
      carroLabel,
      fleet.placa,
      fleet.motorista,
      ocupacaoLabel,
      `${r.distanciaTotalKm.toFixed(1)} km`,
      `${r.horarioSaidaPrevisto} / ${r.horarioChegadaPrevisto}`,
    ];
  });

  runAutoTable(doc, {
    startY: 55,
    head: [
      [
        'Carro',
        'Placa',
        'Motorista',
        'Assentos (Ocupados/Capacidade)',
        'Distância (km)',
        'Início/Fim',
      ],
    ],
    body: rows,
    margin: { left: 14, right: 14 },
    styles: {
      fontSize: 8.8,
      cellPadding: 2.4,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { halign: 'center', fontStyle: 'bold', cellWidth: 26 },
      1: { halign: 'center', cellWidth: 32 },
      2: { cellWidth: 76 },
      3: { halign: 'center', cellWidth: 52 },
      4: { halign: 'right', cellWidth: 34 },
      5: { halign: 'center', cellWidth: 47 },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });
}

export async function appendTripCoverPageToPdf(
  doc: jsPDF,
  params: TripCoverPageParams
): Promise<void> {
  const { runAutoTable } = await loadPdfLibraries();
  renderTripCoverPageToPdf(doc, runAutoTable, params);
}

function renderDriverManifestPageToPdf(
  doc: jsPDF,
  runAutoTable: AutoTableRunner,
  rota: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>,
  partnerRota?: TransporteRota | null
): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const fleet = resolveRotaFleetDisplay(rota, veiculoById);
  const timeline =
    rota.sobeDesceAtivo && partnerRota && partnerRota.paradas.length > 0
      ? mergeSobeDesceParadasForDisplay(rota, partnerRota)
      : null;

  // Cabeçalho escuro oficial
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 21, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    `COLÉGIO CRESCER — FOLHA DE BORDO DO MOTORISTA (${rota.anoLetivo})`,
    14,
    9.5
  );
  doc.setFontSize(9.2);
  doc.setFont('helvetica', 'normal');
  const tripHeaderLabel = timeline?.isCombined
    ? `Circuito Sobe-Desce 12h/13h (${rota.viagemNome} + ${partnerRota!.viagemNome})`
    : `${rota.viagemNome} (${
        rota.sentido === 'ida' ? 'Ida — Recolha' : 'Volta — Entrega'
      })`;
  const vehicleKindLabel = `${rota.veiculoTipo === 'ônibus' ? 'Ônibus' : 'Van'}${
    rota.usaVeiculoReserva ? ' [Reserva]' : ''
  }`;
  doc.text(
    `Viagem: ${tripHeaderLabel}   |   Tipo: ${vehicleKindLabel}   |   Status: ${
      rota.status === 'confirmada' ? 'Confirmada' : 'Rascunho'
    }`,
    14,
    16.5
  );

  // Faixa de destaque para prancheta: Carro, Placa, Motorista, Capacidade
  const stripY = 24;
  const gap = 3.5;
  const cardW = (pageW - 28 - gap * 3) / 4;
  const highlights = [
    {
      label: 'CARRO (PREFIXO)',
      value: `${fleet.prefixo ? `Carro ${fleet.prefixo}` : fleet.identificacao}${
        rota.usaVeiculoReserva ? ' (Reserva)' : ''
      }`,
    },
    {
      label: 'PLACA',
      value: fleet.placa,
    },
    {
      label: 'MOTORISTA',
      value: `${fleet.motorista}${
        rota.condutorTelefone ? ` · ${rota.condutorTelefone}` : ''
      }`,
    },
    {
      label: timeline?.isCombined
        ? 'CAPACIDADE / PICO SOBE-DESCE'
        : 'CAPACIDADE / OCUPAÇÃO',
      value: timeline?.isCombined
        ? `${fleet.capacidade} lug. (Pico ${timeline.peakOnboard} · ${timeline.totalDesembarques}↓/${timeline.totalEmbarques}↑)`
        : `${fleet.capacidade}/${rota.totalAlunos} lugares`,
    },
  ];

  highlights.forEach((item, idx) => {
    const x = 14 + idx * (cardW + gap);
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, stripY, cardW, 14.5, 1.5, 1.5, 'FD');

    doc.setTextColor(71, 85, 105);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.text(item.label, x + 3, stripY + 4.5);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(timeline?.isCombined && idx === 3 ? 9.5 : 11);
    doc.setFont('helvetica', 'bold');
    doc.text(item.value, x + 3, stripY + 11.2, { maxWidth: cardW - 6 });
  });

  // Linha complementar de horário, distância, data, região e colégio (sem campo Monitor)
  const displaySaida = timeline?.horarioSaidaPrevisto || rota.horarioSaidaPrevisto;
  const displayChegada =
    timeline?.horarioChegadaPrevisto || rota.horarioChegadaPrevisto;
  const displayDist = timeline?.distanciaTotalKm ?? rota.distanciaTotalKm;
  const displayTempo = timeline?.tempoEstimadoMin ?? rota.tempoEstimadoMin;

  doc.setTextColor(51, 65, 85);
  doc.setFontSize(8.4);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `Horário Previsto: ${displaySaida} às ${displayChegada} (${displayTempo} min)   |   Distância: ${displayDist.toFixed(
      1
    )} km   |   Data: ____/____/______`,
    14,
    43.5
  );
  doc.text(
    `${fleet.regiao ? `Região: ${fleet.regiao}   |   ` : ''}Colégio: ${
      rota.escolaEndereco || `${rota.escolaLat}, ${rota.escolaLng}`
    }`,
    14,
    48.2
  );

  const rows = timeline?.isCombined
    ? timeline.paradas.map((p, idx) => [
        String(p.sobeDesceOrdem ?? idx + 1),
        p.horarioPrevisto,
        p.alunoNome,
        p.turma,
        `${p.enderecoTexto} [${
          p.acaoEfetiva === 'desembarque' ? 'DESCE 12h' : 'SOBE 13h'
        } · Lot.: ${p.lotacaoAposEfetiva}/${fleet.capacidade}]`,
        p.responsavelNome
          ? `${p.responsavelNome}${
              p.responsavelTelefone ? ` (${p.responsavelTelefone})` : ''
            }`
          : p.responsavelTelefone || '—',
        '[   ]',
        '[   ]',
        '[   ]',
      ])
    : rota.paradas.map((p) => [
        String(p.ordem),
        p.horarioPrevisto,
        p.alunoNome,
        p.turma,
        `${p.enderecoTexto} [${formatOriginLabel(p.origemCoordenada)}]`,
        p.responsavelNome
          ? `${p.responsavelNome}${
              p.responsavelTelefone ? ` (${p.responsavelTelefone})` : ''
            }`
          : p.responsavelTelefone || '—',
        '[   ]',
        '[   ]',
        '[   ]',
      ]);

  runAutoTable(doc, {
    startY: 51.5,
    head: [
      [
        '#',
        'Horário',
        'Aluno',
        'Turma',
        'Endereço da Parada',
        'Responsável / Telefone',
        'Embarque',
        'Desembarque',
        'Falta',
      ],
    ],
    body: rows,
    margin: { left: 14, right: 14 },
    styles: {
      fontSize: 8,
      cellPadding: 1.9,
      textColor: [30, 41, 59],
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 9 },
      1: { halign: 'center', cellWidth: 16 },
      2: { cellWidth: 44 },
      3: { cellWidth: 24 },
      4: { cellWidth: 78 },
      5: { cellWidth: 44 },
      6: { halign: 'center', cellWidth: 16 },
      7: { halign: 'center', cellWidth: 22 },
      8: { halign: 'center', cellWidth: 14 },
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const lastAutoY = Number(
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY || 62
  );
  let sigY = lastAutoY + 16;
  if (sigY + 16 > pageH - 8) {
    doc.addPage();
    sigY = 30;
  }

  const leftLineStart = 14;
  const leftLineEnd = 126;
  const rightLineStart = pageW - 126;
  const rightLineEnd = pageW - 14;

  // Nome do motorista em destaque imediatamente acima do traço esquerdo
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(
    fleet.motorista.toUpperCase(),
    (leftLineStart + leftLineEnd) / 2,
    sigY - 2.2,
    { align: 'center', maxWidth: leftLineEnd - leftLineStart }
  );

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.35);
  doc.line(leftLineStart, sigY, leftLineEnd, sigY);
  doc.line(rightLineStart, sigY, rightLineEnd, sigY);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  doc.text(
    'Assinatura do Motorista',
    (leftLineStart + leftLineEnd) / 2,
    sigY + 4.5,
    { align: 'center' }
  );
  doc.text(
    'Coordenador de Transporte Escolar',
    (rightLineStart + rightLineEnd) / 2,
    sigY + 4.5,
    { align: 'center' }
  );
}

export async function appendDriverManifestPageToPdf(
  doc: jsPDF,
  rota: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>,
  partnerRota?: TransporteRota | null
): Promise<void> {
  const { runAutoTable } = await loadPdfLibraries();
  renderDriverManifestPageToPdf(doc, runAutoTable, rota, veiculoById, partnerRota);
}

export async function buildSingleManifestPdfDocument(
  rota: TransporteRota,
  veiculoById?: Map<string, TransporteVeiculo>,
  partnerRota?: TransporteRota | null
): Promise<jsPDF> {
  const { doc, runAutoTable } = await createLandscapeA4PdfWithAutoTable();
  renderDriverManifestPageToPdf(doc, runAutoTable, rota, veiculoById, partnerRota);
  return doc;
}

export async function buildTripCompleteBookletPdf(params: {
  viagem: Pick<
    TransporteViagem,
    'id' | 'nome' | 'sentido' | 'horarioLimiteChegada' | 'horarioSaidaEscola'
  >;
  anoLetivo: number;
  rotas: TransporteRota[];
  veiculoById?: Map<string, TransporteVeiculo>;
  escolaEndereco?: string | null;
  partnerRotasByVehicleId?: Map<string, TransporteRota>;
}): Promise<{ doc: jsPDF; fileName: string; vehicleCount: number }> {
  const {
    viagem,
    anoLetivo,
    rotas,
    veiculoById,
    escolaEndereco,
    partnerRotasByVehicleId,
  } = params;
  const sortedRotas = sortRoutesByCarroPrefix(rotas, veiculoById);
  if (sortedRotas.length === 0) {
    throw new Error('Não há rotas geradas para esta viagem.');
  }

  const { doc, runAutoTable } = await createLandscapeA4PdfWithAutoTable();

  // Página 1: Folha de Rosto / Capa da Viagem
  renderTripCoverPageToPdf(doc, runAutoTable, {
    viagem,
    anoLetivo,
    rotas: sortedRotas,
    veiculoById,
    escolaEndereco: escolaEndereco || sortedRotas[0]?.escolaEndereco || null,
  });

  // Páginas seguintes: Folha de Bordo Individual por Motorista
  sortedRotas.forEach((rota) => {
    doc.addPage();
    const partnerRota = partnerRotasByVehicleId?.get(rota.veiculoId) || null;
    renderDriverManifestPageToPdf(doc, runAutoTable, rota, veiculoById, partnerRota);
  });

  return {
    doc,
    fileName: buildTripBookletFileName(viagem, anoLetivo),
    vehicleCount: sortedRotas.length,
  };
}

function resolveCanonicalTripOrder(viagem: TransporteViagem): number {
  if (typeof viagem.ordem === 'number' && Number.isFinite(viagem.ordem)) {
    return viagem.ordem;
  }
  const idaKind = classifyIdaTripKind(viagem);
  if (idaKind === 'ida_manha') return 1;
  if (idaKind === 'ida_1200') return 3;
  const voltaKind = classifyReturnTripKind(viagem);
  if (voltaKind === 'volta_1200') return 2;
  if (voltaKind === 'volta_1330') return 4;
  if (voltaKind === 'volta_1800') return 5;
  return 999;
}

export function groupTripsWithRoutesForDayPackage(params: {
  viagens: TransporteViagem[];
  rotas: TransporteRota[];
  anoLetivo: number;
  veiculoById?: Map<string, TransporteVeiculo>;
}): Array<{
  viagem: TransporteViagem;
  rotas: TransporteRota[];
}> {
  const { viagens, rotas, anoLetivo, veiculoById } = params;
  const orderedViagens = [...viagens].sort(
    (a, b) => resolveCanonicalTripOrder(a) - resolveCanonicalTripOrder(b)
  );

  const result: Array<{ viagem: TransporteViagem; rotas: TransporteRota[] }> = [];
  const handledViagemIds = new Set<string>();

  orderedViagens.forEach((viagem) => {
    const tripRotas = sortRoutesByCarroPrefix(
      rotas.filter(
        (r) =>
          r.viagemId === viagem.id &&
          normalizeAnoLetivo(r.anoLetivo, anoLetivo) === anoLetivo
      ),
      veiculoById
    );
    if (tripRotas.length > 0) {
      result.push({ viagem, rotas: tripRotas });
      handledViagemIds.add(viagem.id);
    }
  });

  // Caso existam rotas de viagens personalizadas não presentes na lista principal
  const extraViagemIds = Array.from(
    new Set(
      rotas
        .filter(
          (r) =>
            normalizeAnoLetivo(r.anoLetivo, anoLetivo) === anoLetivo &&
            !handledViagemIds.has(r.viagemId)
        )
        .map((r) => r.viagemId)
    )
  );

  extraViagemIds.forEach((vid) => {
    const tripRotas = sortRoutesByCarroPrefix(
      rotas.filter(
        (r) =>
          r.viagemId === vid &&
          normalizeAnoLetivo(r.anoLetivo, anoLetivo) === anoLetivo
      ),
      veiculoById
    );
    if (tripRotas.length > 0) {
      const sample = tripRotas[0];
      result.push({
        viagem: {
          id: vid,
          nome: sample.viagemNome || vid,
          sentido: sample.sentido,
          horarioLimiteChegada: null,
          horarioSaidaEscola: null,
          regraAlunosAtendidos: { descricao: '' },
        },
        rotas: tripRotas,
      });
    }
  });

  return result;
}

export async function buildFullDayCompletePackagePdf(params: {
  viagens: TransporteViagem[];
  rotas: TransporteRota[];
  anoLetivo: number;
  veiculoById?: Map<string, TransporteVeiculo>;
  escolaEndereco?: string | null;
}): Promise<{
  doc: jsPDF;
  fileName: string;
  tripCount: number;
  totalDriverSheets: number;
}> {
  const { viagens, rotas, anoLetivo, veiculoById, escolaEndereco } = params;
  const groups = groupTripsWithRoutesForDayPackage({
    viagens,
    rotas,
    anoLetivo,
    veiculoById,
  });

  if (groups.length === 0) {
    throw new Error(
      `Nenhuma viagem possui rotas geradas para o Ano Letivo ${anoLetivo}.`
    );
  }

  const { doc, runAutoTable } = await createLandscapeA4PdfWithAutoTable();

  let totalDriverSheets = 0;

  groups.forEach((group, groupIdx) => {
    if (groupIdx > 0) {
      doc.addPage();
    }

    renderTripCoverPageToPdf(doc, runAutoTable, {
      viagem: group.viagem,
      anoLetivo,
      rotas: group.rotas,
      veiculoById,
      escolaEndereco:
        escolaEndereco || group.rotas[0]?.escolaEndereco || null,
      packageSubtitle: `PACOTE COMPLETO DO DIA — CAPA DA VIAGEM (${groupIdx + 1}/${groups.length}): ${group.viagem.nome.toUpperCase()}`,
    });

    group.rotas.forEach((rota) => {
      doc.addPage();
      const partnerRota = rota.sobeDesceParceiraViagemId
        ? rotas.find(
            (r2) =>
              r2.viagemId === rota.sobeDesceParceiraViagemId &&
              r2.veiculoId === rota.veiculoId &&
              normalizeAnoLetivo(r2.anoLetivo, anoLetivo) === anoLetivo
          ) || null
        : null;
      renderDriverManifestPageToPdf(
        doc,
        runAutoTable,
        rota,
        veiculoById,
        partnerRota
      );
      totalDriverSheets += 1;
    });
  });

  return {
    doc,
    fileName: buildDayPackageFileName(anoLetivo),
    tripCount: groups.length,
    totalDriverSheets,
  };
}
