import assert from 'node:assert/strict';
import {
  MAX_RADIAL_BACKTRACK_KM,
  MAX_ROUTE_DISTANCE_KM,
  MAX_ROUTE_DURATION_MIN,
  MAX_SCHOOL_RADIUS_KM,
  extractEligibleStudentsForTrip,
  haversineDistanceKm,
  optimizeTripRoutes,
  recalculateRouteMetrics,
  validateCoordinateInRmcPerimeter,
} from '../server/routeOptimizer';
import {
  TransporteAluno,
  TransporteEndereco,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';

const ESCOLA = {
  lat: -22.941382,
  lng: -47.10197,
  endereco: 'Rua da Escola, 100 - Campinas/SP',
};

const VIAGEM_IDA: TransporteViagem = {
  id: 'ida_manha',
  nome: 'Ida da manhã',
  sentido: 'ida',
  horarioLimiteChegada: '07:00',
  horarioSaidaEscola: null,
  regraAlunosAtendidos: { descricao: 'Alunos manhã e integral' },
  ordem: 1,
};

const VIAGEM_VOLTA: TransporteViagem = {
  id: 'volta_1200',
  nome: 'Volta das 12:00',
  sentido: 'volta',
  horarioLimiteChegada: null,
  horarioSaidaEscola: '12:00',
  regraAlunosAtendidos: { descricao: 'Alunos manhã' },
  ordem: 2,
};

function makeAluno(
  id: string,
  nome: string,
  overrides: Partial<TransporteAluno> = {}
): TransporteAluno {
  const now = '2026-01-10T10:00:00.000Z';
  return {
    id,
    nome,
    segmento: 'Fundamental I',
    turma: '3º Ano A',
    turno: 'manhã',
    usaTransporte: true,
    viagensIds: ['ida_manha', 'volta_1200'],
    ativo: true,
    anoLetivo: 2027,
    criadoEm: now,
    atualizadoEm: now,
    ...overrides,
  };
}

function makeEndereco(
  alunoId: string,
  lat: number | null,
  lng: number | null,
  overrides: Partial<TransporteEndereco> = {}
): TransporteEndereco {
  return {
    alunoId,
    logradouro: `Rua Exemplo ${alunoId}`,
    numero: '100',
    bairro: 'Centro',
    cidade: 'Campinas',
    lat,
    lng,
    status: lat !== null && lng !== null ? 'localizado' : 'pendente',
    atualizadoEm: '2026-01-10T10:00:00.000Z',
    ...overrides,
  };
}

function makeVeiculo(
  id: string,
  identificacao: string,
  capacidade: number,
  ativo = true
): TransporteVeiculo {
  return {
    id,
    identificacao,
    tipo: capacidade >= 20 ? 'ônibus' : 'van',
    capacidade,
    condutorNome: `Motorista ${identificacao}`,
    condutorTelefone: '(19) 99999-0000',
    monitorNome: `Monitor ${identificacao}`,
    monitorTelefone: '(19) 98888-0000',
    ativo,
  };
}

function runAllTests() {
  // 1. Respeito estrito à capacidade dos veículos + excedentes explícitos
  {
    const alunos: TransporteAluno[] = [];
    const enderecos: TransporteEndereco[] = [];
    for (let i = 1; i <= 14; i++) {
      const id = `al_${i}`;
      alunos.push(makeAluno(id, `Aluno ${String(i).padStart(2, '0')}`));
      const angle = (i / 14) * Math.PI * 2;
      enderecos.push(
        makeEndereco(
          id,
          ESCOLA.lat + Math.sin(angle) * 0.025,
          ESCOLA.lng + Math.cos(angle) * 0.025
        )
      );
    }

    const veiculos: TransporteVeiculo[] = [
      makeVeiculo('v1', 'Van 01', 6, true),
      makeVeiculo('v2', 'Van 02', 5, true),
      makeVeiculo('v_inativa', 'Van Reserva Inativa', 15, false),
    ];

    const result = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      config: { tempoParadaPorAlunoMin: 2 },
    });

    assert.equal(result.totalElegiveis, 14);
    assert.equal(result.capacidadeTotalFrota, 11);
    assert.equal(result.totalAlocados, 11);
    assert.equal(result.excedentes.length, 3);
    assert.ok(result.rotas.every((r) => r.veiculoId !== 'v_inativa'));
    result.rotas.forEach((rota) => {
      assert.ok(
        rota.paradas.length <= rota.veiculoCapacidade,
        `Capacidade violada em ${rota.veiculoIdentificacao}: ${rota.paradas.length}/${rota.veiculoCapacidade}`
      );
      assert.equal(rota.totalAlunos, rota.paradas.length);
    });
    console.log('✓ Teste 1 passou: capacidade estrita + excedentes explícitos + frota inativa ignorada');
  }

  // 2. Uso de latIda/lngIda na Ida e latVolta/lngVolta na Volta com fallback e isolamento por anoLetivo
  {
    const a1 = makeAluno('a_ida_volta', 'Lucas Dual', {
      anoLetivo: 2027,
      enderecoIda: 'Rua da Vó, 10',
      latIda: -22.910001,
      lngIda: -47.080001,
      enderecoVolta: 'Av do Pai, 500',
      latVolta: -22.960001,
      lngVolta: -47.120001,
    });
    const a2 = makeAluno('a_fallback', 'Marina Principal', { anoLetivo: 2027 });
    const aOutroAno = makeAluno('a_2026', 'Pedro 2026', { anoLetivo: 2026 });
    const aSemCoord = makeAluno('a_pendente', 'Bia Pendente', { anoLetivo: 2027 });

    const enderecos = [
      makeEndereco('a_ida_volta', -22.95, -47.09),
      makeEndereco('a_fallback', -22.93, -47.11),
      makeEndereco('a_2026', -22.92, -47.11),
      makeEndereco('a_pendente', null, null),
    ];

    const idaExtraction = extractEligibleStudentsForTrip({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      alunos: [a1, a2, aOutroAno, aSemCoord],
      enderecos,
    });

    assert.equal(idaExtraction.eligible.length, 2, 'Somente ano 2027 com coord entra na Ida');
    assert.equal(idaExtraction.semCoordenadas.length, 1);
    const lucasIda = idaExtraction.eligible.find((x) => x.aluno.id === 'a_ida_volta')!;
    assert.equal(lucasIda.origemCoordenada, 'ida');
    assert.equal(lucasIda.enderecoTexto, 'Rua da Vó, 10');
    assert.ok(Math.abs(lucasIda.lat - -22.910001) < 1e-6);

    const marinaIda = idaExtraction.eligible.find((x) => x.aluno.id === 'a_fallback')!;
    assert.equal(marinaIda.origemCoordenada, 'principal');

    const voltaExtraction = extractEligibleStudentsForTrip({
      anoLetivo: 2027,
      viagem: VIAGEM_VOLTA,
      alunos: [a1, a2, aOutroAno, aSemCoord],
      enderecos,
    });
    const lucasVolta = voltaExtraction.eligible.find((x) => x.aluno.id === 'a_ida_volta')!;
    assert.equal(lucasVolta.origemCoordenada, 'volta');
    assert.equal(lucasVolta.enderecoTexto, 'Av do Pai, 500');
    assert.ok(Math.abs(lucasVolta.lat - -22.960001) < 1e-6);
    console.log('✓ Teste 2 passou: latIda/lngIda, latVolta/lngVolta, fallback principal e isolamento por anoLetivo');
  }

  // 3. Sentido Ida (mais distante -> Escola no horário limite) vs Sentido Volta (Escola -> entrega crescente)
  {
    const perto = makeAluno('perto', 'Aluno Perto');
    const medio = makeAluno('medio', 'Aluno Médio');
    const longe = makeAluno('longe', 'Aluno Longe');

    const enderecos = [
      makeEndereco('perto', ESCOLA.lat + 0.005, ESCOLA.lng + 0.005),
      makeEndereco('medio', ESCOLA.lat + 0.02, ESCOLA.lng + 0.02),
      makeEndereco('longe', ESCOLA.lat + 0.045, ESCOLA.lng + 0.045),
    ];
    const veiculos = [makeVeiculo('v1', 'Van Única', 15)];

    const idaRes = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos: [perto, medio, longe],
      enderecos,
      veiculos,
      config: { tempoParadaPorAlunoMin: 2 },
    });

    assert.equal(idaRes.rotas.length, 1);
    const rotaIda = idaRes.rotas[0];
    assert.equal(rotaIda.horarioChegadaPrevisto, '07:00');
    assert.equal(rotaIda.paradas[0].horarioPrevisto, rotaIda.horarioSaidaPrevisto);
    assert.equal(rotaIda.paradas[0].alunoId, 'longe', 'Ida deve começar pelo ponto mais distante');
    assert.equal(rotaIda.paradas[2].alunoId, 'perto', 'Ida deve terminar pelo mais próximo da escola');
    assert.ok(
      haversineDistanceKm(ESCOLA, rotaIda.paradas[0]) >
        haversineDistanceKm(ESCOLA, rotaIda.paradas[2])
    );
    assert.ok(
      rotaIda.paradas[0].horarioPrevisto < rotaIda.paradas[1].horarioPrevisto &&
        rotaIda.paradas[1].horarioPrevisto < rotaIda.paradas[2].horarioPrevisto &&
        rotaIda.paradas[2].horarioPrevisto < rotaIda.horarioChegadaPrevisto
    );
    // Verifica também cálculo regressivo sem horário explícito (fallback oficial 07:00)
    const idaSemHorarioRes = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: { ...VIAGEM_IDA, horarioLimiteChegada: null },
      escola: ESCOLA,
      alunos: [perto, medio, longe],
      enderecos,
      veiculos,
      config: { tempoParadaPorAlunoMin: 2 },
    });
    assert.equal(idaSemHorarioRes.rotas[0].horarioChegadaPrevisto, '07:00');

    const voltaRes = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_VOLTA,
      escola: ESCOLA,
      alunos: [perto, medio, longe],
      enderecos,
      veiculos,
      config: { tempoParadaPorAlunoMin: 2 },
    });

    const rotaVolta = voltaRes.rotas[0];
    assert.equal(rotaVolta.horarioSaidaPrevisto, '12:00');
    assert.equal(rotaVolta.paradas[0].alunoId, 'perto', 'Volta parte da escola entregando primeiro o mais próximo');
    assert.equal(rotaVolta.paradas[2].alunoId, 'longe');
    assert.ok(
      rotaVolta.paradas[0].horarioPrevisto < rotaVolta.paradas[1].horarioPrevisto &&
        rotaVolta.paradas[1].horarioPrevisto < rotaVolta.paradas[2].horarioPrevisto
    );
    console.log('✓ Teste 3 passou: direcionalidade e cálculo de horários na Ida e na Volta');
  }

  // 4. Agrupamento de irmãos / mesmo condomínio e preservação de rotas confirmadas/travadas
  {
    const irmao1 = makeAluno('irm_1', 'Ana Silva');
    const irmao2 = makeAluno('irm_2', 'Bruno Silva');
    const outro1 = makeAluno('out_1', 'Carlos Oeste');
    const outro2 = makeAluno('out_2', 'Daniela Oeste');
    const outro3 = makeAluno('out_3', 'Eduardo Sul');

    const enderecos = [
      makeEndereco('irm_1', -22.925, -47.075, { logradouro: 'Rua das Palmeiras', numero: '200' }),
      makeEndereco('irm_2', -22.92505, -47.07505, { logradouro: 'Rua das Palmeiras', numero: '200' }),
      makeEndereco('out_1', -22.945, -47.145),
      makeEndereco('out_2', -22.948, -47.148),
      makeEndereco('out_3', -22.975, -47.105),
    ];

    const veiculos = [
      makeVeiculo('v1', 'Van Alpha', 3),
      makeVeiculo('v2', 'Van Beta', 3),
    ];

    const res = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos: [irmao1, irmao2, outro1, outro2, outro3],
      enderecos,
      veiculos,
    });

    const rotaIrmao1 = res.rotas.find((r) => r.paradas.some((p) => p.alunoId === 'irm_1'));
    const rotaIrmao2 = res.rotas.find((r) => r.paradas.some((p) => p.alunoId === 'irm_2'));
    assert.ok(rotaIrmao1 && rotaIrmao2);
    assert.equal(
      rotaIrmao1.veiculoId,
      rotaIrmao2.veiculoId,
      'Irmãos no mesmo endereço devem permanecer juntos no mesmo veículo quando há capacidade'
    );

    // Trava uma rota e regenera garantindo preservação intacta da rota travada
    const rotaTravada = { ...rotaIrmao1, status: 'confirmada' as const };
    const regen = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos: [irmao1, irmao2, outro1, outro2, outro3],
      enderecos,
      veiculos,
      rotasTravadas: [rotaTravada],
    });

    const lockedPreserved = regen.rotas.find((r) => r.veiculoId === rotaTravada.veiculoId)!;
    assert.equal(lockedPreserved.status, 'confirmada');
    assert.deepEqual(
      lockedPreserved.paradas.map((p) => p.alunoId),
      rotaTravada.paradas.map((p) => p.alunoId)
    );
    assert.equal(regen.totalAlocados, 5);
    console.log('✓ Teste 4 passou: irmãos/mesmo endereço agrupados e rotas confirmadas preservadas na regeração');
  }

  // 5. Recálculo manual de sequência (swap) atualiza ordens e distância total
  {
    const a1 = makeAluno('s1', 'Primeiro');
    const a2 = makeAluno('s2', 'Segundo');
    const res = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_VOLTA,
      escola: ESCOLA,
      alunos: [a1, a2],
      enderecos: [
        makeEndereco('s1', ESCOLA.lat + 0.004, ESCOLA.lng),
        makeEndereco('s2', ESCOLA.lat + 0.03, ESCOLA.lng),
      ],
      veiculos: [makeVeiculo('v1', 'Van Teste', 10)],
    });

    const rotaOriginal = res.rotas[0];
    assert.equal(rotaOriginal.paradas[0].alunoId, 's1');

    // Inverte manualmente para colocar o mais distante primeiro (deve aumentar a distância percorrida ida-e-volta parcial)
    const invertida = recalculateRouteMetrics({
      rota: {
        ...rotaOriginal,
        paradas: [rotaOriginal.paradas[1], rotaOriginal.paradas[0]],
      },
      viagem: VIAGEM_VOLTA,
    });
    assert.equal(invertida.paradas[0].ordem, 1);
    assert.equal(invertida.paradas[0].alunoId, 's2');
    assert.equal(invertida.paradas[1].ordem, 2);
    assert.ok(invertida.distanciaTotalKm > rotaOriginal.distanciaTotalKm);
    console.log('✓ Teste 5 passou: recálculo manual após reordenação atualiza métricas e horários');
  }

  // 6. Bloqueio de Outliers Geográficos (Três Corações MG / > 45 km / fora da RMC)
  {
    const TRES_CORACOES = { lat: -21.6929, lng: -45.2528 };
    const perim = validateCoordinateInRmcPerimeter(TRES_CORACOES, ESCOLA);
    assert.equal(perim.valid, false);
    assert.equal(perim.outsideRmcBox, true);
    assert.equal(perim.outsideRadiusKm, true);
    assert.ok(perim.distanceKm > MAX_SCHOOL_RADIUS_KM);

    const normalAluno = makeAluno('ok_1', 'Lucas Campinas');
    const outlierPrincipal = makeAluno('out_mg', 'João Três Corações');
    const outlierIda = makeAluno('out_ida', 'Maria Ida MG', {
      enderecoIda: 'Fazenda Fora RMC',
      latIda: -21.701,
      lngIda: -45.261,
    });
    const outlierVolta = makeAluno('out_volta', 'Pedro Volta MG', {
      enderecoVolta: 'Praia Litoral',
      latVolta: -23.9608,
      lngVolta: -46.3336,
    });

    const enderecos = [
      makeEndereco('ok_1', ESCOLA.lat + 0.015, ESCOLA.lng + 0.015),
      makeEndereco('out_mg', TRES_CORACOES.lat, TRES_CORACOES.lng, {
        logradouro: 'Rua Três Corações',
        cidade: 'Três Corações',
      }),
      makeEndereco('out_ida', ESCOLA.lat + 0.02, ESCOLA.lng + 0.01),
      makeEndereco('out_volta', ESCOLA.lat + 0.02, ESCOLA.lng + 0.02),
    ];

    const veiculos = [makeVeiculo('v1', 'Van RMC', 15)];
    const resIda = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos: [normalAluno, outlierPrincipal, outlierIda, outlierVolta],
      enderecos,
      veiculos,
    });

    assert.equal(resIda.totalElegiveis, 2, 'ok_1 e out_volta (principal em Campinas) entram na Ida');
    assert.equal(resIda.outliersBloqueados.length, 2, 'out_mg e out_ida devem ser bloqueados na Ida');
    assert.ok(
      resIda.outliersBloqueados.some((o) => o.alunoId === 'out_mg' && o.distanciaEscolaKm > 150)
    );
    assert.ok(
      resIda.outliersBloqueados.some((o) => o.alunoId === 'out_ida' && o.origemCoordenada === 'ida')
    );
    resIda.rotas.forEach((r) => {
      assert.ok(
        r.paradas.every((p) => p.alunoId !== 'out_mg' && p.alunoId !== 'out_ida'),
        'Outliers jamais podem aparecer em nenhuma rota'
      );
    });

    const resVolta = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_VOLTA,
      escola: ESCOLA,
      alunos: [normalAluno, outlierPrincipal, outlierIda, outlierVolta],
      enderecos,
      veiculos,
    });
    assert.ok(
      resVolta.outliersBloqueados.some((o) => o.alunoId === 'out_volta' && o.origemCoordenada === 'volta')
    );
    assert.ok(
      resVolta.rotas.every((r) =>
        r.paradas.every((p) => p.alunoId !== 'out_mg' && p.alunoId !== 'out_volta')
      )
    );
    console.log('✓ Teste 6 passou: outliers geográficos (>45km / fora da RMC) bloqueados na Ida, Volta e rotas');
  }

  // 7. Guarda anti-contrafluxo (sem retornos radiais > 2,5 km na Ida ou na Volta)
  {
    const alunos: TransporteAluno[] = [];
    const enderecos: TransporteEndereco[] = [];
    const radialOffsets = [0.015, 0.04, 0.08, 0.12, 0.15, 0.025, 0.095];
    radialOffsets.forEach((off, idx) => {
      const id = `cf_${idx}`;
      alunos.push(makeAluno(id, `Aluno Radial ${idx}`));
      enderecos.push(
        makeEndereco(id, ESCOLA.lat + off, ESCOLA.lng + (idx % 2 === 0 ? 0.01 : -0.01))
      );
    });

    const resIda = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos: [makeVeiculo('v1', 'Van Corredor', 15)],
    });

    assert.equal(resIda.rotas.length, 1);
    let minRadialSeen = Infinity;
    for (const p of resIda.rotas[0].paradas) {
      const d = haversineDistanceKm(ESCOLA, p);
      if (minRadialSeen < Infinity) {
        assert.ok(
          d - minRadialSeen <= MAX_RADIAL_BACKTRACK_KM + 1e-6,
          `Contrafluxo detectado na Ida: voltou ${d - minRadialSeen} km para fora`
        );
      }
      minRadialSeen = Math.min(minRadialSeen, d);
    }

    const resVolta = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_VOLTA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos: [makeVeiculo('v1', 'Van Corredor', 15)],
    });
    assert.equal(resVolta.rotas.length, 1);
    let maxRadialSeen = 0;
    for (const p of resVolta.rotas[0].paradas) {
      const d = haversineDistanceKm(ESCOLA, p);
      assert.ok(
        maxRadialSeen - d <= MAX_RADIAL_BACKTRACK_KM + 1e-6,
        `Contrafluxo detectado na Volta: voltou ${maxRadialSeen - d} km para dentro`
      );
      maxRadialSeen = Math.max(maxRadialSeen, d);
    }
    console.log('✓ Teste 7 passou: sequenciamento sem contrafluxo radial (>2,5 km) na Ida e na Volta');
  }

  // 8. Limite de extensão (35 km) e duração (65 min) divide para outro veículo mesmo com assentos livres
  {
    const alunos: TransporteAluno[] = [];
    const enderecos: TransporteEndereco[] = [];
    for (let i = 0; i < 24; i++) {
      const id = `cap_${i}`;
      alunos.push(makeAluno(id, `Aluno Extensao ${String(i).padStart(2, '0')}`));
      const angle = (i / 24) * Math.PI * 0.6;
      const radius = 0.035 + (i % 4) * 0.008; // ~4 a 6,5 km da escola
      enderecos.push(
        makeEndereco(id, ESCOLA.lat + Math.sin(angle) * radius, ESCOLA.lng + Math.cos(angle) * radius)
      );
    }

    // Ônibus 01 (44 lugares) comportaria todos os 24 por assento, mas 24 paradas + deslocamento
    // ultrapassariam 65 min, forçando a divisão automática com outros veículos disponíveis.
    const veiculos = [
      makeVeiculo('bus_1', 'Ônibus 01', 44),
      makeVeiculo('bus_2', 'Ônibus 02', 44),
      makeVeiculo('van_3', 'Van Apoio 03', 15),
    ];

    const res = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      config: { tempoParadaPorAlunoMin: 2 },
    });

    assert.equal(res.totalAlocados, 24);
    assert.ok(
      res.rotas.length >= 2,
      'Deve dividir entre múltiplos veículos ao atingir teto de 35 km / 65 min mesmo com assentos livres'
    );
    res.rotas.forEach((r) => {
      if (r.paradas.length > 1) {
        assert.ok(
          r.distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM,
          `Rota ${r.veiculoIdentificacao} excedeu ${MAX_ROUTE_DISTANCE_KM} km (${r.distanciaTotalKm} km)`
        );
        assert.ok(
          r.tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN,
          `Rota ${r.veiculoIdentificacao} excedeu ${MAX_ROUTE_DURATION_MIN} min (${r.tempoEstimadoMin} min)`
        );
      }
    });

    // Com apenas 1 ônibus disponível, respeita o teto de 65 min/35 km e reporta excedentes operacionais
    const singleBusRes = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: VIAGEM_IDA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos: [makeVeiculo('bus_1', 'Ônibus 01', 44)],
      config: { tempoParadaPorAlunoMin: 2 },
    });
    assert.equal(singleBusRes.rotas.length, 1);
    assert.ok(singleBusRes.rotas[0].distanciaTotalKm <= MAX_ROUTE_DISTANCE_KM);
    assert.ok(singleBusRes.rotas[0].tempoEstimadoMin <= MAX_ROUTE_DURATION_MIN);
    assert.ok(singleBusRes.excedentes.length > 0);
    console.log('✓ Teste 8 passou: limite operacional de 35 km e 65 min divide rotas automaticamente');
  }

  // 9. Regras oficiais de elegibilidade nas viagens de Volta + override manual
  {
    const V_IDA_MANHA: TransporteViagem = {
      id: 'viagem_ida_manha',
      nome: 'Ida da manhã',
      sentido: 'ida',
      horarioLimiteChegada: '07:00',
      horarioSaidaEscola: null,
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_IDA_1200: TransporteViagem = {
      id: 'viagem_ida_1200',
      nome: 'Ida das 12:00',
      sentido: 'ida',
      horarioLimiteChegada: '13:00',
      horarioSaidaEscola: null,
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1200: TransporteViagem = {
      id: 'viagem_volta_1200',
      nome: 'Volta das 12:00',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '12:00',
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1330: TransporteViagem = {
      id: 'viagem_volta_1330',
      nome: 'Volta das 13:30',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '13:30',
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1800: TransporteViagem = {
      id: 'viagem_volta_1800',
      nome: 'Volta das 18:00',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '18:00',
      regraAlunosAtendidos: { descricao: '' },
    };
    const allViagens = [V_IDA_MANHA, V_VOLTA_1200, V_IDA_1200, V_VOLTA_1330, V_VOLTA_1800];

    const fundManha = makeAluno('f_m', 'Fund Manhã', {
      segmento: 'Fundamental I',
      turma: '4º Ano A',
      turno: 'manhã',
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1200'],
    });
    const emManha = makeAluno('em_m', 'Aluno EM', {
      segmento: 'EM',
      turma: '2ª Série EM',
      turno: 'manhã',
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1200'],
    });
    const integralAluno = makeAluno('int_1', 'Aluno Integral', {
      segmento: 'Fundamental II',
      turma: '7º Ano B',
      turno: 'integral',
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'],
    });
    const emIntegral = makeAluno('em_int', 'EM Integral', {
      segmento: 'EM',
      turma: '1ª Série EM',
      turno: 'integral',
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'],
    });
    const tardeAluno = makeAluno('tarde_1', 'Aluno Tarde', {
      segmento: 'Fundamental I',
      turma: '2º Ano C',
      turno: 'tarde',
      viagensIds: ['viagem_ida_1200', 'viagem_volta_1800'],
    });
    const semVolta = makeAluno('so_ida', 'Só Ida', {
      segmento: 'Fundamental I',
      turma: '3º Ano B',
      turno: 'manhã',
      viagensIds: ['viagem_ida_manha'],
    });
    const overrideManual = makeAluno('ovr_1', 'Override Manual 18h', {
      segmento: 'Fundamental I',
      turma: '5º Ano A',
      turno: 'manhã',
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'],
      viagensManualOverride: true,
    });

    const testAlunos = [
      fundManha,
      emManha,
      integralAluno,
      emIntegral,
      tardeAluno,
      semVolta,
      overrideManual,
    ];
    const testEnderecos = testAlunos.map((a, idx) =>
      makeEndereco(a.id, ESCOLA.lat + 0.01 * (idx + 1), ESCOLA.lng + 0.01)
    );

    const ext1200 = extractEligibleStudentsForTrip({
      anoLetivo: 2027,
      viagem: V_VOLTA_1200,
      alunos: testAlunos,
      enderecos: testEnderecos,
      escola: ESCOLA,
      allViagens,
    });
    assert.deepEqual(
      ext1200.eligible.map((e) => e.aluno.id),
      ['f_m'],
      'Volta das 12:00 deve incluir apenas Ida da manhã que não seja Integral nem EM'
    );

    const ext1330 = extractEligibleStudentsForTrip({
      anoLetivo: 2027,
      viagem: V_VOLTA_1330,
      alunos: testAlunos,
      enderecos: testEnderecos,
      escola: ESCOLA,
      allViagens,
    });
    assert.deepEqual(
      ext1330.eligible.map((e) => e.aluno.id),
      ['em_m'],
      'Volta das 13:30 deve incluir apenas EM que não esteja no Integral'
    );

    const ext1800 = extractEligibleStudentsForTrip({
      anoLetivo: 2027,
      viagem: V_VOLTA_1800,
      alunos: testAlunos,
      enderecos: testEnderecos,
      escola: ESCOLA,
      allViagens,
    });
    const ids1800 = ext1800.eligible.map((e) => e.aluno.id).sort();
    assert.deepEqual(
      ids1800,
      ['em_int', 'int_1', 'ovr_1', 'tarde_1'],
      'Volta das 18:00 deve incluir Integral (incl. EM Integral) + Ida das 12:00 + override manual'
    );
    console.log('✓ Teste 9 passou: elegibilidade automática das viagens de Volta (12:00, 13:30, 18:00) + override manual');
  }

  // 10. Afinidade Ida -> Volta (mesmo veículo/condutor) e realocação apenas da borda no overflow das 18:00
  {
    const V_IDA_MANHA: TransporteViagem = {
      id: 'viagem_ida_manha',
      nome: 'Ida da manhã',
      sentido: 'ida',
      horarioLimiteChegada: '07:00',
      horarioSaidaEscola: null,
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_IDA_1200: TransporteViagem = {
      id: 'viagem_ida_1200',
      nome: 'Ida das 12:00',
      sentido: 'ida',
      horarioLimiteChegada: '13:00',
      horarioSaidaEscola: null,
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1800: TransporteViagem = {
      id: 'viagem_volta_1800',
      nome: 'Volta das 18:00',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '18:00',
      regraAlunosAtendidos: { descricao: '' },
    };

    const van1 = makeVeiculo('van_1', 'Van 01', 4);
    const van2 = makeVeiculo('van_2', 'Van 02', 4);

    const alunos: TransporteAluno[] = [
      makeAluno('core_1', 'Core 1', { turno: 'integral', viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'] }),
      makeAluno('core_2', 'Core 2', { turno: 'integral', viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'] }),
      makeAluno('core_3', 'Core 3', { turno: 'integral', viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'] }),
      makeAluno('borda_irm1', 'Irmão Borda 1', { turno: 'tarde', viagensIds: ['viagem_ida_1200', 'viagem_volta_1800'] }),
      makeAluno('borda_irm2', 'Irmão Borda 2', { turno: 'tarde', viagensIds: ['viagem_ida_1200', 'viagem_volta_1800'] }),
      makeAluno('v2_1', 'Van2 Tarde 1', { turno: 'tarde', viagensIds: ['viagem_ida_1200', 'viagem_volta_1800'] }),
      makeAluno('v2_2', 'Van2 Tarde 2', { turno: 'tarde', viagensIds: ['viagem_ida_1200', 'viagem_volta_1800'] }),
    ];

    const enderecos: TransporteEndereco[] = [
      makeEndereco('core_1', ESCOLA.lat + 0.015, ESCOLA.lng + 0.015),
      makeEndereco('core_2', ESCOLA.lat + 0.016, ESCOLA.lng + 0.016),
      makeEndereco('core_3', ESCOLA.lat + 0.017, ESCOLA.lng + 0.014),
      makeEndereco('borda_irm1', ESCOLA.lat + 0.055, ESCOLA.lng + 0.055, {
        logradouro: 'Rua da Borda',
        numero: '900',
      }),
      makeEndereco('borda_irm2', ESCOLA.lat + 0.05502, ESCOLA.lng + 0.05502, {
        logradouro: 'Rua da Borda',
        numero: '900',
      }),
      makeEndereco('v2_1', ESCOLA.lat + 0.04, ESCOLA.lng + 0.05),
      makeEndereco('v2_2', ESCOLA.lat + 0.042, ESCOLA.lng + 0.052),
    ];

    const makeIdaRoute = (
      veic: TransporteVeiculo,
      viagem: TransporteViagem,
      ids: string[]
    ) => ({
      id: `2027__${viagem.id}__${veic.id}`,
      anoLetivo: 2027,
      viagemId: viagem.id,
      viagemNome: viagem.nome,
      sentido: 'ida' as const,
      veiculoId: veic.id,
      veiculoIdentificacao: veic.identificacao,
      veiculoTipo: veic.tipo,
      veiculoCapacidade: veic.capacidade,
      condutorNome: veic.condutorNome,
      condutorTelefone: veic.condutorTelefone,
      corHex: '#2563EB',
      status: 'confirmada' as const,
      horarioSaidaPrevisto: '06:30',
      horarioChegadaPrevisto: '07:00',
      escolaLat: ESCOLA.lat,
      escolaLng: ESCOLA.lng,
      totalAlunos: ids.length,
      distanciaTotalKm: 10,
      tempoEstimadoMin: 25,
      paradas: ids.map((id, idx) => {
        const end = enderecos.find((e) => e.alunoId === id)!;
        return {
          ordem: idx + 1,
          alunoId: id,
          alunoNome: id,
          turma: 'Turma',
          segmento: 'Fundamental I',
          enderecoTexto: 'Rua',
          lat: end.lat!,
          lng: end.lng!,
          origemCoordenada: 'principal' as const,
          distanciaAnteriorKm: 1,
          tempoDeslocamentoMin: 3,
          horarioPrevisto: '07:00',
        };
      }),
      criadoEm: '2026-01-10T10:00:00.000Z',
      atualizadoEm: '2026-01-10T10:00:00.000Z',
    });

    const rotasIda = [
      makeIdaRoute(van1, V_IDA_MANHA, ['core_1', 'core_2', 'core_3']),
      makeIdaRoute(van1, V_IDA_1200, ['borda_irm1', 'borda_irm2']),
      makeIdaRoute(van2, V_IDA_1200, ['v2_1', 'v2_2']),
    ];

    const voltaRes = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_VOLTA_1800,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos: [van1, van2],
      rotasIda,
    });

    assert.equal(voltaRes.totalAlocados, 7);
    const rotaVan1 = voltaRes.rotas.find((r) => r.veiculoId === 'van_1')!;
    const rotaVan2 = voltaRes.rotas.find((r) => r.veiculoId === 'van_2')!;
    assert.ok(rotaVan1 && rotaVan2);

    ['core_1', 'core_2', 'core_3'].forEach((id) => {
      const stop = rotaVan1.paradas.find((p) => p.alunoId === id);
      assert.ok(stop, `Aluno central ${id} deve permanecer na Van 01`);
      assert.equal(stop.manteveVeiculoIda, true);
    });

    const irm1Stop = rotaVan2.paradas.find((p) => p.alunoId === 'borda_irm1');
    const irm2Stop = rotaVan2.paradas.find((p) => p.alunoId === 'borda_irm2');
    assert.ok(irm1Stop && irm2Stop, 'Irmãos excedentes da borda devem permanecer juntos na Van 02');
    assert.equal(irm1Stop.manteveVeiculoIda, false);
    assert.equal(irm1Stop.idaVeiculoIdentificacao, 'Van 01');
    assert.equal(irm2Stop.manteveVeiculoIda, false);

    ['v2_1', 'v2_2'].forEach((id) => {
      const stop = rotaVan2.paradas.find((p) => p.alunoId === id);
      assert.ok(stop, `Aluno ${id} deve permanecer na Van 02`);
      assert.equal(stop.manteveVeiculoIda, true);
    });

    console.log('✓ Teste 10 passou: afinidade Ida -> Volta preserva núcleo e realoca apenas borda mantendo irmãos juntos');
  }

  // 11. Viagens de Volta (12:00, 13:30 e 18:00) geram normalmente mesmo antes de haver rotas de Ida ou apenas com rascunhos
  {
    const V_IDA_MANHA: TransporteViagem = {
      id: 'viagem_ida_manha',
      nome: 'Ida da manhã',
      sentido: 'ida',
      horarioLimiteChegada: '07:00',
      horarioSaidaEscola: null,
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1200: TransporteViagem = {
      id: 'viagem_volta_1200',
      nome: 'Volta das 12:00',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '12:00',
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1330: TransporteViagem = {
      id: 'viagem_volta_1330',
      nome: 'Volta das 13:30',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '13:30',
      regraAlunosAtendidos: { descricao: '' },
    };
    const V_VOLTA_1800: TransporteViagem = {
      id: 'viagem_volta_1800',
      nome: 'Volta das 18:00',
      sentido: 'volta',
      horarioLimiteChegada: null,
      horarioSaidaEscola: '18:00',
      regraAlunosAtendidos: { descricao: '' },
    };

    const alunos: TransporteAluno[] = [
      makeAluno('m1', 'Manhã 1', { turno: 'manhã', viagensIds: ['viagem_ida_manha', 'viagem_volta_1200'] }),
      makeAluno('m2', 'Manhã 2', { turno: 'manhã', viagensIds: ['viagem_ida_manha', 'viagem_volta_1200'] }),
      makeAluno('em1', 'EM 1', { segmento: 'EM', turma: '1ª Série EM', turno: 'manhã', viagensIds: ['viagem_ida_manha', 'viagem_volta_1330'] }),
      makeAluno('int1', 'Integral 1', { turno: 'integral', viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'] }),
      makeAluno('int2', 'Integral 2', { turno: 'integral', viagensIds: ['viagem_ida_manha', 'viagem_volta_1800'] }),
    ];
    const enderecos = alunos.map((a, idx) =>
      makeEndereco(a.id, ESCOLA.lat + 0.01 * (idx + 1), ESCOLA.lng + 0.015)
    );
    const veiculos = [
      makeVeiculo('v1', 'Carro 1013', 15),
      makeVeiculo('v2', 'Carro 1024', 18),
    ];

    // Sem nenhuma rota de Ida gerada ainda (rotasIda: [])
    const res1200SemIda = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_VOLTA_1200,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      rotasIda: [],
    });
    assert.equal(res1200SemIda.totalAlocados, 2);
    assert.ok(res1200SemIda.rotas.length >= 1);

    const res1330SemIda = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_VOLTA_1330,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      rotasIda: [],
    });
    assert.equal(res1330SemIda.totalAlocados, 1);
    assert.equal(res1330SemIda.rotas[0].horarioSaidaPrevisto, '13:30');

    const res1800SemIda = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_VOLTA_1800,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      rotasIda: [],
    });
    assert.equal(res1800SemIda.totalAlocados, 2);
    assert.equal(res1800SemIda.rotas[0].horarioSaidaPrevisto, '18:00');

    // Com rota de Ida apenas em rascunho (não confirmada) — deve aproveitar afinidade normalmente
    const resIdaDraft = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_IDA_MANHA,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
    });
    assert.ok(resIdaDraft.rotas.every((r) => r.status === 'rascunho'));

    const res1800ComIdaDraft = optimizeTripRoutes({
      anoLetivo: 2027,
      viagem: V_VOLTA_1800,
      escola: ESCOLA,
      alunos,
      enderecos,
      veiculos,
      rotasIda: resIdaDraft.rotas,
    });
    assert.equal(res1800ComIdaDraft.totalAlocados, 2);
    assert.ok(
      res1800ComIdaDraft.rotas.some((r) =>
        r.paradas.some((p) => p.manteveVeiculoIda === true)
      ),
      'Volta das 18:00 deve aproveitar afinidade mesmo quando rotas da Ida ainda estão como rascunho'
    );
    console.log('✓ Teste 11 passou: viagens de Volta funcionam normalmente antes de Ida confirmada (sem Ida ou com rascunho)');
  }
}

runAllTests();
