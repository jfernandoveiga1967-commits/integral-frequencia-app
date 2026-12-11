import assert from 'node:assert/strict';
import {
  buildSimulatedTransporteFleet,
  isSimulatedTransporteVeiculo,
} from '../services/transporteFirestoreService';
import { optimizeTripRoutes } from '../server/routeOptimizer';
import {
  TransporteAluno,
  TransporteEndereco,
  TransporteVeiculo,
  TransporteViagem,
} from '../types';

function runSimulatedFleetTests() {
  const fleet = buildSimulatedTransporteFleet();

  // 1. Deve gerar exatamente 50 vans + 2 micro-ônibus = 52 veículos (838 vagas)
  assert.equal(fleet.length, 52);
  const vans = fleet.filter((v) => v.tipo === 'van');
  const buses = fleet.filter((v) => v.tipo === 'micro-ônibus');
  assert.equal(vans.length, 50);
  assert.equal(buses.length, 2);

  assert.equal(vans[0].identificacao, 'Van 01');
  assert.equal(vans[0].placa, 'SIM-0001');
  assert.equal(vans[0].condutorNome, 'Motorista 01');
  assert.equal(vans[0].capacidade, 15);
  assert.equal(vans[49].identificacao, 'Van 50');
  assert.equal(vans[49].placa, 'SIM-0050');
  assert.equal(vans[49].condutorNome, 'Motorista 50');
  assert.equal(vans[49].capacidade, 15);

  assert.equal(buses[0].identificacao, 'Micro-ônibus 01');
  assert.equal(buses[0].placa, 'SIM-0051');
  assert.equal(buses[0].condutorNome, 'Motorista 51');
  assert.equal(buses[0].capacidade, 44);
  assert.equal(buses[1].identificacao, 'Micro-ônibus 02');
  assert.equal(buses[1].placa, 'SIM-0052');
  assert.equal(buses[1].condutorNome, 'Motorista 52');
  assert.equal(buses[1].capacidade, 44);

  // Todos ativos e marcados com flag + prefixo de simulação
  assert.ok(fleet.every((v) => v.ativo && v.simulacao === true && v.id.startsWith('sim_veic_')));
  assert.ok(fleet.every((v) => isSimulatedTransporteVeiculo(v)));

  // 2. Veículos reais nunca são identificados como simulação
  const realVehicle: TransporteVeiculo = {
    id: 'veic_abc123',
    identificacao: 'Van Escolar Real 01',
    placa: 'EFG-9H87',
    tipo: 'van',
    capacidade: 15,
    condutorNome: 'João Real',
    condutorTelefone: '(19) 99999-0000',
    ativo: true,
  };
  assert.equal(isSimulatedTransporteVeiculo(realVehicle), false);

  const mixed = [realVehicle, ...fleet];
  const onlySimulated = mixed.filter((v) => isSimulatedTransporteVeiculo(v));
  const onlyReal = mixed.filter((v) => !isSimulatedTransporteVeiculo(v));
  assert.equal(onlySimulated.length, 52);
  assert.equal(onlyReal.length, 1);
  assert.equal(onlyReal[0].id, 'veic_abc123');

  // 3. Simulação CVRP com 585 alunos e a frota de 52 veículos (838 vagas)
  const escola = { lat: -22.941382, lng: -47.10197, endereco: 'Escola Base' };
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
  for (let i = 1; i <= 585; i++) {
    const id = `sim_al_${i}`;
    const angle = (i / 585) * Math.PI * 2;
    const radius = 0.01 + ((i % 10) / 10) * 0.05;
    alunos.push({
      id,
      nome: `Aluno Sim ${i}`,
      segmento: 'Fundamental I',
      turma: '4º Ano A',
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
      logradouro: `Rua ${i}`,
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

  assert.equal(opt.capacidadeTotalFrota, 838);
  assert.equal(opt.totalElegiveis, 585);
  assert.equal(opt.totalAlocados, 585);
  assert.equal(opt.excedentes.length, 0);
  assert.ok(opt.rotas.every((r) => r.totalAlunos <= r.veiculoCapacidade));

  console.log('✓ Testes da Frota de Simulação (50 Vans + 2 Micro-ônibus / 585 alunos) aprovados!');
}

runSimulatedFleetTests();
