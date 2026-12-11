import assert from 'node:assert/strict';
import {
  buildDayPackageFileName,
  buildFullDayCompletePackagePdf,
  buildManifestFileName,
  buildSingleManifestPdfDocument,
  buildTripBookletFileName,
  buildTripCompleteBookletPdf,
  groupTripsWithRoutesForDayPackage,
  sortRoutesByCarroPrefix,
} from '../utils/manifestPdfGenerator';
import { DEFAULT_TRANSPORTE_VIAGENS } from '../utils/viagensDefaults';
import { TransporteRota, TransporteVeiculo, TransporteVeiculoTipo } from '../types';

function makeRoute(params: {
  id: string;
  viagemId: string;
  viagemNome: string;
  sentido: 'ida' | 'volta';
  carro: string;
  placa: string;
  motorista: string;
  capacidade: number;
  veiculoTipo?: TransporteVeiculoTipo;
  alunosCount?: number;
  anoLetivo?: number;
}): TransporteRota {
  const count = params.alunosCount ?? 2;
  const paradas = Array.from({ length: count }, (_, idx) => ({
    ordem: idx + 1,
    alunoId: `${params.id}_al_${idx + 1}`,
    alunoNome: `Aluno ${idx + 1} (${params.carro})`,
    turma: '5º Ano A',
    segmento: 'Fundamental I',
    responsavelNome: `Resp ${idx + 1}`,
    responsavelTelefone: '(19) 99999-0000',
    enderecoTexto: `Rua Teste, ${100 + idx} — Campinas/SP`,
    bairro: 'Centro',
    cidade: 'Campinas',
    lat: -22.92 - idx * 0.002,
    lng: -47.08 - idx * 0.002,
    origemCoordenada: params.sentido === 'ida' ? ('ida' as const) : ('volta' as const),
    distanciaAnteriorKm: 1.2,
    tempoDeslocamentoMin: 3,
    horarioPrevisto: params.sentido === 'ida' ? `06:${30 + idx * 5}` : `12:${10 + idx * 5}`,
  }));

  return {
    id: params.id,
    anoLetivo: params.anoLetivo ?? 2027,
    viagemId: params.viagemId,
    viagemNome: params.viagemNome,
    sentido: params.sentido,
    veiculoId: `frota_real_${params.carro}`,
    veiculoPrefixo: params.carro,
    veiculoIdentificacao: `Carro ${params.carro}`,
    veiculoPlaca: params.placa,
    veiculoTipo: params.veiculoTipo || 'van',
    veiculoCapacidade: params.capacidade,
    condutorNome: params.motorista,
    condutorTelefone: '',
    monitorNome: null,
    monitorTelefone: null,
    corHex: '#2563EB',
    status: 'confirmada',
    horarioSaidaPrevisto: params.sentido === 'ida' ? '06:25' : '12:00',
    horarioChegadaPrevisto: params.sentido === 'ida' ? '07:05' : '12:40',
    escolaLat: -22.941382,
    escolaLng: -47.10197,
    escolaEndereco: 'Colégio Crescer — Campinas/SP',
    totalAlunos: paradas.length,
    distanciaTotalKm: 12.4,
    tempoEstimadoMin: 40,
    paradas,
    excedentesCount: 0,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  };
}

async function runManifestPdfGeneratorTests() {
  const veiculos = new Map<string, TransporteVeiculo>([
    [
      'frota_real_1005',
      {
        id: 'frota_real_1005',
        carro: '1005',
        identificacao: 'Carro 1005',
        placa: 'DBB2616',
        tipo: 'micro-ônibus',
        capacidade: 30,
        condutorNome: 'NUNES',
        condutorTelefone: '',
        ativo: true,
      },
    ],
    [
      'frota_real_1013',
      {
        id: 'frota_real_1013',
        carro: '1013',
        identificacao: 'Carro 1013',
        placa: 'DBB4458',
        tipo: 'van',
        capacidade: 15,
        condutorNome: 'AFONSO',
        condutorTelefone: '',
        ativo: true,
      },
    ],
    [
      'frota_real_2012',
      {
        id: 'frota_real_2012',
        carro: '2012',
        identificacao: 'Carro 2012',
        placa: 'FGA1964',
        tipo: 'van',
        capacidade: 39,
        condutorNome: 'ADRIANA',
        condutorTelefone: '',
        ativo: true,
      },
    ],
  ]);

  // 1. Ordenação numérica por prefixo do Carro
  const r2012 = makeRoute({
    id: 'r_2012',
    viagemId: 'viagem_ida_manha',
    viagemNome: 'Ida da manhã',
    sentido: 'ida',
    carro: '2012',
    placa: 'FGA1964',
    motorista: 'ADRIANA',
    capacidade: 39,
  });
  const r1013 = makeRoute({
    id: 'r_1013',
    viagemId: 'viagem_ida_manha',
    viagemNome: 'Ida da manhã',
    sentido: 'ida',
    carro: '1013',
    placa: 'DBB4458',
    motorista: 'AFONSO',
    capacidade: 15,
  });
  const r1005 = makeRoute({
    id: 'r_1005',
    viagemId: 'viagem_ida_manha',
    viagemNome: 'Ida da manhã',
    sentido: 'ida',
    carro: '1005',
    placa: 'DBB2616',
    motorista: 'NUNES',
    capacidade: 30,
    veiculoTipo: 'micro-ônibus',
  });

  const sorted = sortRoutesByCarroPrefix([r2012, r1013, r1005], veiculos);
  assert.deepEqual(
    sorted.map((r) => r.veiculoPrefixo),
    ['1005', '1013', '2012']
  );

  // 2. Nomes de arquivo padronizados
  assert.equal(
    buildManifestFileName(r1005, veiculos),
    'Folha_de_Bordo_Carro_1005_DBB2616_Ida_da_manha.pdf'
  );
  assert.equal(
    buildTripBookletFileName(
      { id: 'viagem_ida_manha', nome: 'Ida da manhã' },
      2027
    ),
    'Caderno_Completo_Ida_da_manha_2027.pdf'
  );
  assert.equal(buildDayPackageFileName(2027), 'Pacote_Completo_Dia_2027.pdf');

  // 3. Folha individual gera PDF válido (1 página) com cabeçalho e assinaturas atualizados
  const singleDoc = await buildSingleManifestPdfDocument(r1005, veiculos);
  assert.equal(singleDoc.getNumberOfPages(), 1);
  const singleOut = singleDoc.output('arraybuffer');
  assert.ok(singleOut.byteLength > 1000);
  const singlePdfText = new TextDecoder('latin1').decode(new Uint8Array(singleOut));
  assert.ok(singlePdfText.includes('30/2 lugares'), 'Deve exibir Capacidade/Ocupação no formato 30/2');
  assert.ok(singlePdfText.includes('Assinatura do Motorista'));
  assert.ok(singlePdfText.includes('NUNES'));
  assert.ok(singlePdfText.includes('Coordenador de Transporte Escolar'));
  assert.ok(!singlePdfText.includes('Monitor'), 'Não deve conter campo/assinatura de Monitor');
  assert.ok(!singlePdfText.includes('Escola Base'), 'Deve substituir Escola Base por Colégio');

  // 4. Caderno completo da viagem: Página 1 (Capa) + 3 Folhas de Bordo = 4 páginas
  const viagemIdaManha = DEFAULT_TRANSPORTE_VIAGENS.find(
    (v) => v.id === 'viagem_ida_manha'
  )!;
  const booklet = await buildTripCompleteBookletPdf({
    viagem: viagemIdaManha,
    anoLetivo: 2027,
    rotas: [r2012, r1005, r1013],
    veiculoById: veiculos,
    escolaEndereco: 'Colégio Crescer — Campinas/SP',
  });
  assert.equal(booklet.fileName, 'Caderno_Completo_Ida_da_manha_2027.pdf');
  assert.equal(booklet.vehicleCount, 3);
  assert.equal(booklet.doc.getNumberOfPages(), 4);
  const bookletHeader = new TextDecoder().decode(
    new Uint8Array(booklet.doc.output('arraybuffer').slice(0, 8))
  );
  assert.ok(bookletHeader.startsWith('%PDF-'));

  // 5. Pacote completo do dia agrupa apenas viagens com rotas na ordem canônica do dia
  const rVolta18 = makeRoute({
    id: 'r_v18_1005',
    viagemId: 'viagem_volta_1800',
    viagemNome: 'Volta das 18:00',
    sentido: 'volta',
    carro: '1005',
    placa: 'DBB2616',
    motorista: 'NUNES',
    capacidade: 30,
    veiculoTipo: 'micro-ônibus',
  });
  const rVolta12 = makeRoute({
    id: 'r_v12_1013',
    viagemId: 'viagem_volta_1200',
    viagemNome: 'Volta das 12:00',
    sentido: 'volta',
    carro: '1013',
    placa: 'DBB4458',
    motorista: 'AFONSO',
    capacidade: 15,
  });
  // Rota de outro ano letivo não deve entrar no pacote de 2027
  const rOutroAno = makeRoute({
    id: 'r_2026_1005',
    viagemId: 'viagem_ida_1200',
    viagemNome: 'Ida das 12:00',
    sentido: 'ida',
    carro: '1005',
    placa: 'DBB2616',
    motorista: 'NUNES',
    capacidade: 30,
    veiculoTipo: 'micro-ônibus',
    anoLetivo: 2026,
  });

  const groups = groupTripsWithRoutesForDayPackage({
    viagens: DEFAULT_TRANSPORTE_VIAGENS,
    rotas: [rVolta18, r2012, rVolta12, r1005, r1013, rOutroAno],
    anoLetivo: 2027,
    veiculoById: veiculos,
  });
  assert.deepEqual(
    groups.map((g) => g.viagem.id),
    ['viagem_ida_manha', 'viagem_volta_1200', 'viagem_volta_1800']
  );

  const dayPkg = await buildFullDayCompletePackagePdf({
    viagens: DEFAULT_TRANSPORTE_VIAGENS,
    rotas: [rVolta18, r2012, rVolta12, r1005, r1013, rOutroAno],
    anoLetivo: 2027,
    veiculoById: veiculos,
    escolaEndereco: 'Colégio Crescer — Campinas/SP',
  });
  assert.equal(dayPkg.fileName, 'Pacote_Completo_Dia_2027.pdf');
  assert.equal(dayPkg.tripCount, 3);
  assert.equal(dayPkg.totalDriverSheets, 5);
  // 3 capas + 5 folhas individuais = 8 páginas
  assert.equal(dayPkg.doc.getNumberOfPages(), 8);

  // 6. Folha de Bordo unificada Sobe-Desce (12:00 + 13:00) e veículo reserva
  const rSobeDesceVolta: TransporteRota = {
    ...makeRoute({
      id: 'r_sd_v12_1013',
      viagemId: 'viagem_volta_1200',
      viagemNome: 'Volta das 12:00',
      sentido: 'volta',
      carro: '1013',
      placa: 'DBB4458',
      motorista: 'AFONSO',
      capacidade: 15,
      alunosCount: 2,
    }),
    usaVeiculoReserva: true,
    sobeDesceAtivo: true,
    sobeDesceParceiraViagemId: 'viagem_ida_1200',
    sobeDesceTotalDesembarques: 2,
    sobeDesceTotalEmbarques: 2,
    sobeDesceLotacaoPico: 3,
    paradas: [
      {
        ...rVolta12.paradas[0],
        sobeDesceAcao: 'desembarque',
        sobeDesceOrdem: 1,
        sobeDesceLotacaoApos: 1,
        horarioPrevisto: '12:08',
      },
      {
        ...rVolta12.paradas[1],
        sobeDesceAcao: 'desembarque',
        sobeDesceOrdem: 3,
        sobeDesceLotacaoApos: 1,
        horarioPrevisto: '12:18',
      },
    ],
  };

  const rSobeDesceIda: TransporteRota = {
    ...makeRoute({
      id: 'r_sd_i12_1013',
      viagemId: 'viagem_ida_1200',
      viagemNome: 'Ida das 12:00',
      sentido: 'ida',
      carro: '1013',
      placa: 'DBB4458',
      motorista: 'AFONSO',
      capacidade: 15,
      alunosCount: 2,
    }),
    usaVeiculoReserva: true,
    sobeDesceAtivo: true,
    sobeDesceParceiraViagemId: 'viagem_volta_1200',
    sobeDesceTotalDesembarques: 2,
    sobeDesceTotalEmbarques: 2,
    sobeDesceLotacaoPico: 3,
    paradas: [
      {
        ...r1013.paradas[0],
        alunoId: 'sd_pick_1',
        alunoNome: 'Aluno Tarde 1',
        sobeDesceAcao: 'embarque',
        sobeDesceOrdem: 2,
        sobeDesceLotacaoApos: 2,
        horarioPrevisto: '12:13',
      },
      {
        ...r1013.paradas[1],
        alunoId: 'sd_pick_2',
        alunoNome: 'Aluno Tarde 2',
        sobeDesceAcao: 'embarque',
        sobeDesceOrdem: 4,
        sobeDesceLotacaoApos: 2,
        horarioPrevisto: '12:24',
      },
    ],
  };

  const sdSingleDoc = await buildSingleManifestPdfDocument(
    rSobeDesceVolta,
    veiculos,
    rSobeDesceIda
  );
  assert.equal(sdSingleDoc.getNumberOfPages(), 1);
  const sdPdfText = new TextDecoder('latin1').decode(
    new Uint8Array(sdSingleDoc.output('arraybuffer'))
  );
  assert.ok(sdPdfText.includes('DESCE 12h'));
  assert.ok(sdPdfText.includes('SOBE 13h'));
  assert.ok(sdPdfText.includes('[Reserva]'));

  const sdBooklet = await buildTripCompleteBookletPdf({
    viagem: DEFAULT_TRANSPORTE_VIAGENS.find((v) => v.id === 'viagem_volta_1200')!,
    anoLetivo: 2027,
    rotas: [rSobeDesceVolta],
    veiculoById: veiculos,
    escolaEndereco: 'Colégio Crescer — Campinas/SP',
    partnerRotasByVehicleId: new Map([['frota_real_1013', rSobeDesceIda]]),
  });
  assert.equal(sdBooklet.doc.getNumberOfPages(), 2);

  console.log(
    '✓ Testes de geração em lote de Folhas de Bordo (Capa + Motoristas + Pacote do Dia + Sobe-Desce) aprovados!'
  );
}

void runManifestPdfGeneratorTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
