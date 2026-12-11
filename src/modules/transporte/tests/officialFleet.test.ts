import assert from 'node:assert/strict';
import {
  buildOfficialCrescerFleet,
  buildOfficialVehicleId,
  computeOfficialFleetReclassificationUpdates,
  extractVehiclePrefix,
  isFictitiousTransporteVeiculo,
  OFFICIAL_BUS_PREFIXES,
  OFFICIAL_CRESCER_FLEET_RAW,
} from '../utils/officialFleet';
import { optimizeTripRoutes } from '../server/routeOptimizer';
import {
  normalizeTransporteVeiculoTipo,
  TransporteAluno,
  TransporteEndereco,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';

function runOfficialFleetTests() {
  const fleet = buildOfficialCrescerFleet();

  // 1. Deve gerar exatamente 48 veículos oficiais (2 micro-ônibus + 43 vans ativas + 3 vans reserva)
  assert.equal(OFFICIAL_CRESCER_FLEET_RAW.length, 48);
  assert.equal(fleet.length, 48);

  const ativos = fleet.filter((v) => v.ativo);
  const reservas = fleet.filter((v) => !v.ativo && v.statusOperacional === 'reserva');
  const activeBuses = ativos.filter((v) => v.tipo === 'micro-ônibus');
  const activeVans = ativos.filter((v) => v.tipo === 'van');

  assert.equal(ativos.length, 45);
  assert.equal(activeBuses.length, 2, 'Devem existir exclusivamente 2 micro-ônibus oficiais ativos');
  assert.equal(activeVans.length, 43, 'Devem existir exatamente 43 vans ativas');
  assert.equal(reservas.length, 3);
  assert.ok(reservas.every((v) => v.tipo === 'van'), 'As 3 reservas devem ser vans');
  assert.deepEqual(
    reservas.map((v) => v.carro).sort(),
    ['2006', '2010', '2011']
  );
  assert.deepEqual(
    activeBuses.map((v) => v.carro).sort(),
    Array.from(OFFICIAL_BUS_PREFIXES).sort()
  );
  assert.ok(
    activeBuses.every((v) => v.capacidade === 30),
    'Ambos os micro-ônibus oficiais devem possuir 30 lugares'
  );
  assert.equal(normalizeTransporteVeiculoTipo('ônibus'), 'micro-ônibus');
  assert.equal(normalizeTransporteVeiculoTipo('micro-ônibus'), 'micro-ônibus');

  // 2. Conferência de prefixo, placa, motorista, capacidade e tipo
  const byCarro = new Map(fleet.map((v) => [v.carro, v]));

  const c1005 = byCarro.get('1005');
  assert.ok(c1005);
  assert.equal(c1005.placa, 'DBB2616');
  assert.equal(c1005.condutorNome, 'NUNES');
  assert.equal(c1005.capacidade, 30);
  assert.equal(c1005.tipo, 'micro-ônibus');
  assert.equal(c1005.ativo, true);

  const c1016 = byCarro.get('1016');
  assert.ok(c1016);
  assert.equal(c1016.placa, 'DBB5419');
  assert.equal(c1016.condutorNome, 'ARMENIA');
  assert.equal(c1016.capacidade, 30);
  assert.equal(c1016.tipo, 'micro-ônibus');
  assert.equal(c1016.ativo, true);

  // Os 8 carros de 23/25/39 lugares que antes eram marcados como ônibus devem ser vans
  const reclassifiedVanSpecs: Array<{ carro: string; cap: number }> = [
    { carro: '1017', cap: 23 },
    { carro: '1018', cap: 23 },
    { carro: '1023', cap: 39 },
    { carro: '1030', cap: 39 },
    { carro: '1031', cap: 23 },
    { carro: '2003', cap: 25 },
    { carro: '2012', cap: 39 },
    { carro: '2018', cap: 25 },
  ];
  reclassifiedVanSpecs.forEach(({ carro, cap }) => {
    const veic = byCarro.get(carro);
    assert.ok(veic, `Carro ${carro} deve existir na frota`);
    assert.equal(veic.capacidade, cap);
    assert.equal(veic.tipo, 'van', `Carro ${carro} deve ser classificado como van`);
    assert.equal(veic.ativo, true);
  });

  const c1033 = byCarro.get('1033');
  assert.ok(c1033);
  assert.equal(c1033.id, buildOfficialVehicleId('1033'));
  assert.equal(c1033.placa, 'FVG6101');
  assert.equal(c1033.condutorNome, 'ELIAS');
  assert.equal(c1033.capacidade, 19);
  assert.equal(c1033.tipo, 'van');
  assert.equal(c1033.ativo, true);

  const c2006 = byCarro.get('2006');
  assert.ok(c2006);
  assert.equal(c2006.placa, 'BFZ8258');
  assert.equal(c2006.condutorNome, 'RESERVA');
  assert.equal(c2006.capacidade, 19);
  assert.equal(c2006.tipo, 'van');
  assert.equal(c2006.ativo, false);
  assert.equal(c2006.statusOperacional, 'reserva');

  // 3. Reclassificação automática para documentos legados salvos anteriormente no Firestore
  const legacySavedFleet: TransporteVeiculo[] = fleet.map((v) => {
    if (v.carro === '1016') {
      return { ...v, capacidade: 35, tipo: 'ônibus' as unknown as 'micro-ônibus', regiaoRota: 'Barao Geraldo' };
    }
    if (['1017', '1018', '1023', '1030', '1031', '2003', '2012', '2018'].includes(v.carro || '')) {
      return { ...v, tipo: 'ônibus' as unknown as 'micro-ônibus', regiaoRota: 'Centro' };
    }
    if (v.carro === '2006') {
      return { ...v, tipo: 'ônibus' as unknown as 'micro-ônibus' };
    }
    return { ...v };
  });

  const migrationUpdates = computeOfficialFleetReclassificationUpdates(legacySavedFleet);
  assert.equal(migrationUpdates.length, 10, 'Deve detectar exatamente os 10 veículos divergentes do cadastro legado');
  const migrated1016 = migrationUpdates.find((u) => u.after.carro === '1016');
  assert.ok(migrated1016);
  assert.equal(migrated1016.after.tipo, 'micro-ônibus');
  assert.equal(migrated1016.after.capacidade, 30);
  assert.equal(migrated1016.after.regiaoRota, 'Barao Geraldo', 'Deve preservar campos operacionais existentes');
  assert.ok(
    migrationUpdates
      .filter((u) => u.after.carro !== '1016')
      .every((u) => u.after.tipo === 'van'),
    'Todos os demais registros divergentes devem ser convertidos para van'
  );
  assert.equal(
    computeOfficialFleetReclassificationUpdates(fleet).length,
    0,
    'Frota já reclassificada não deve gerar novas atualizações'
  );

  // 4. Nenhum veículo oficial é marcado como fictício
  assert.ok(fleet.every((v) => !isFictitiousTransporteVeiculo(v)));
  assert.ok(fleet.every((v) => extractVehiclePrefix(v) === v.carro));

  // Veículos antigos fictícios são detectados corretamente
  assert.equal(
    isFictitiousTransporteVeiculo({
      id: 'sim_veic_van_01',
      identificacao: 'Van 01',
      placa: 'SIM-0001',
      condutorNome: 'Motorista 01',
      simulacao: true,
    }),
    true
  );
  assert.equal(
    isFictitiousTransporteVeiculo({
      id: 'veic_old',
      identificacao: 'Micro-ônibus 01',
      placa: 'ABC-1234',
      condutorNome: 'João',
    }),
    true
  );

  // 5. Otimização de rotas na Ida usa os 45 ativos (933 vagas: 60 micro-ônibus + 873 vans)
  const expectedActiveCapacity = ativos.reduce((s, v) => s + v.capacidade, 0);
  assert.equal(expectedActiveCapacity, 933);
  const expectedVansActiveCapacity = activeVans.reduce((s, v) => s + v.capacidade, 0);
  assert.equal(expectedVansActiveCapacity, 873);

  const escola = { lat: -22.941382, lng: -47.10197, endereco: 'Colégio Crescer' };
  const viagem: TransporteViagem = {
    id: 'ida_manha',
    nome: 'Ida da manhã',
    sentido: 'ida',
    horarioLimiteChegada: '07:00',
    horarioSaidaEscola: null,
    regraAlunosAtendidos: { descricao: 'Manhã' },
  };
  const alunos: TransporteAluno[] = [];
  const enderecos: TransporteEndereco[] = [];
  for (let i = 1; i <= 40; i++) {
    const id = `al_real_${i}`;
    const angle = (i / 40) * Math.PI * 2;
    const radius = 0.015 + ((i % 5) / 5) * 0.03;
    alunos.push({
      id,
      nome: `Aluno Real ${i}`,
      segmento: 'Fundamental I',
      turma: '5º Ano A',
      turno: 'integral',
      usaTransporte: true,
      viagensIds: ['ida_manha', 'viagem_volta_1800'],
      ativo: true,
      anoLetivo: 2027,
      criadoEm: '2026-01-01T00:00:00.000Z',
      atualizadoEm: '2026-01-01T00:00:00.000Z',
    });
    enderecos.push({
      alunoId: id,
      logradouro: `Rua Teste ${i}`,
      numero: String(i),
      cidade: 'Campinas',
      lat: escola.lat + Math.sin(angle) * radius,
      lng: escola.lng + Math.cos(angle) * radius,
      status: 'localizado',
      atualizadoEm: '2026-01-01T00:00:00.000Z',
    });
  }

  const opt = optimizeTripRoutes({
    anoLetivo: 2027,
    viagem,
    escola,
    alunos,
    enderecos,
    veiculos: fleet,
  });

  assert.equal(opt.capacidadeTotalFrota, expectedActiveCapacity);
  assert.equal(opt.totalAlocados, 40);
  assert.ok(opt.rotas.length >= 1);
  opt.rotas.forEach((r) => {
    const src = byCarro.get(String(r.veiculoPrefixo || ''));
    assert.ok(src, `Rota ${r.id} deve conter veiculoPrefixo válido`);
    assert.equal(r.veiculoPlaca, src.placa);
    assert.equal(r.condutorNome, src.condutorNome);
    assert.equal(r.veiculoCapacidade, src.capacidade);
    assert.equal(src.ativo, true, 'Veículo reserva não deve ser roteirizado automaticamente');
  });

  // 6. Volta das 18:00 com a frota oficial: exclui exatamente 2 micro-ônibus (1005 e 1016) e escala apenas as 43 vans ativas (873 vagas)
  const viagem1800: TransporteViagem = {
    id: 'viagem_volta_1800',
    nome: 'Volta das 18:00',
    sentido: 'volta',
    horarioLimiteChegada: null,
    horarioSaidaEscola: '18:00',
    regraAlunosAtendidos: { descricao: 'Integral / Tarde' },
  };
  const opt1800 = optimizeTripRoutes({
    anoLetivo: 2027,
    viagem: viagem1800,
    escola,
    alunos,
    enderecos,
    veiculos: fleet,
  });

  assert.equal(opt1800.onibusExcluidos1800, 2, 'Volta das 18:00 deve desconsiderar exatamente 2 micro-ônibus');
  assert.equal(opt1800.capacidadeTotalFrota, expectedVansActiveCapacity);
  assert.equal(opt1800.totalAlocados, 40);
  assert.ok(
    opt1800.rotas.every((r) => r.veiculoTipo === 'van' && r.veiculoPrefixo !== '1005' && r.veiculoPrefixo !== '1016'),
    'Nenhuma rota das 18:00 deve utilizar os 2 micro-ônibus oficiais (1005 e 1016)'
  );
  assert.ok(
    opt1800.rotas.some((r) => ['2012', '1023', '1030', '2003', '2018', '1017', '1018', '1031'].includes(String(r.veiculoPrefixo || ''))),
    'Vans de 23/25/39 lugares reclassificadas devem operar normalmente na Volta das 18:00'
  );

  console.log('✓ Testes da Frota Oficial Real (48 veículos: 2 micro-ônibus de 30 lug., 43 vans ativas + 3 reserva) aprovados!');
}

runOfficialFleetTests();
