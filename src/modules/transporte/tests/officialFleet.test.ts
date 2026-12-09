import assert from 'node:assert/strict';
import {
  buildOfficialCrescerFleet,
  buildOfficialVehicleId,
  extractVehiclePrefix,
  isFictitiousTransporteVeiculo,
  OFFICIAL_CRESCER_FLEET_RAW,
} from '../utils/officialFleet';
import { optimizeTripRoutes } from '../server/routeOptimizer';
import {
  TransporteAluno,
  TransporteEndereco,
  TransporteViagem,
} from '../types';

function runOfficialFleetTests() {
  const fleet = buildOfficialCrescerFleet();

  // 1. Deve gerar exatamente 48 veículos oficiais (45 ativos + 3 reserva)
  assert.equal(OFFICIAL_CRESCER_FLEET_RAW.length, 48);
  assert.equal(fleet.length, 48);

  const ativos = fleet.filter((v) => v.ativo);
  const reservas = fleet.filter((v) => !v.ativo && v.statusOperacional === 'reserva');
  assert.equal(ativos.length, 45);
  assert.equal(reservas.length, 3);
  assert.deepEqual(
    reservas.map((v) => v.carro).sort(),
    ['2006', '2010', '2011']
  );

  // 2. Conferência de prefixo, placa, motorista, capacidade e tipo
  const byCarro = new Map(fleet.map((v) => [v.carro, v]));

  const c1033 = byCarro.get('1033');
  assert.ok(c1033);
  assert.equal(c1033.id, buildOfficialVehicleId('1033'));
  assert.equal(c1033.placa, 'FVG6101');
  assert.equal(c1033.condutorNome, 'ELIAS');
  assert.equal(c1033.capacidade, 19);
  assert.equal(c1033.tipo, 'van');
  assert.equal(c1033.ativo, true);

  const c2012 = byCarro.get('2012');
  assert.ok(c2012);
  assert.equal(c2012.placa, 'FGA1964');
  assert.equal(c2012.condutorNome, 'ADRIANA');
  assert.equal(c2012.capacidade, 39);
  assert.equal(c2012.tipo, 'ônibus');
  assert.equal(c2012.ativo, true);

  const c1016 = byCarro.get('1016');
  assert.ok(c1016);
  assert.equal(c1016.placa, 'DBB5419');
  assert.equal(c1016.condutorNome, 'ARMENIA');
  assert.equal(c1016.capacidade, 35);
  assert.equal(c1016.tipo, 'ônibus');

  const c2006 = byCarro.get('2006');
  assert.ok(c2006);
  assert.equal(c2006.placa, 'BFZ8258');
  assert.equal(c2006.condutorNome, 'RESERVA');
  assert.equal(c2006.capacidade, 19);
  assert.equal(c2006.ativo, false);
  assert.equal(c2006.statusOperacional, 'reserva');

  const c1030 = byCarro.get('1030');
  assert.ok(c1030);
  assert.equal(c1030.placa, 'EMY9172');
  assert.equal(c1030.condutorNome, 'ZEZE');
  assert.equal(c1030.capacidade, 39);
  assert.equal(c1030.tipo, 'ônibus');

  // 3. Nenhum veículo oficial é marcado como fictício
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
      identificacao: 'Ônibus 01',
      placa: 'ABC-1234',
      condutorNome: 'João',
    }),
    true
  );

  // 4. Otimização de rotas usa somente os 45 ativos e propaga prefixo e placa nas rotas
  const expectedActiveCapacity = ativos.reduce((s, v) => s + v.capacidade, 0);
  assert.equal(expectedActiveCapacity, 938);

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
      turno: 'manhã',
      usaTransporte: true,
      viagensIds: ['ida_manha'],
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

  console.log('✓ Testes da Frota Oficial Real (48 veículos: 45 ativos + 3 reserva) aprovados!');
}

runOfficialFleetTests();
