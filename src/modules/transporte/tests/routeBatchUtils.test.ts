import assert from 'node:assert/strict';
import {
  buildRouteWriteBatchPlan,
  chunkArrayItems,
  TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE,
} from '../utils/routeBatchUtils';
import { TransporteRota } from '../types';

function makeDummyRota(idx: number): TransporteRota {
  return {
    id: `2027__viagem_ida_manha__veic_${idx}`,
    anoLetivo: 2027,
    viagemId: 'viagem_ida_manha',
    viagemNome: 'Ida da manhã',
    sentido: 'ida',
    veiculoId: `veic_${idx}`,
    veiculoIdentificacao: `Carro ${1000 + idx}`,
    veiculoTipo: 'van',
    veiculoCapacidade: 15,
    condutorNome: `Motorista ${idx}`,
    condutorTelefone: '',
    corHex: '#2563EB',
    status: 'rascunho',
    horarioSaidaPrevisto: '06:30',
    horarioChegadaPrevisto: '07:00',
    escolaLat: -22.94,
    escolaLng: -47.1,
    totalAlunos: 0,
    distanciaTotalKm: 0,
    tempoEstimadoMin: 0,
    paradas: [],
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  };
}

function runTests() {
  assert.equal(TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE, 15);

  // 1. 42 rotas -> 3 lotes sequenciais (15, 15, 12), auditoria apenas no último
  const rotas42 = Array.from({ length: 42 }, (_, i) => makeDummyRota(i + 1));
  const plan42 = buildRouteWriteBatchPlan(rotas42, []);
  assert.equal(plan42.length, 3);
  assert.deepEqual(
    plan42.map((c) => c.rotasToSet.length),
    [15, 15, 12]
  );
  assert.deepEqual(
    plan42.map((c) => c.includeAudit),
    [false, false, true]
  );
  assert.ok(plan42.every((c) => c.rotasToSet.length <= 15));

  // 2. 45 rotas + 18 obsoletas -> 3 lotes de escrita + 2 lotes de exclusão, todos <= 15 ops
  const rotas45 = Array.from({ length: 45 }, (_, i) => makeDummyRota(i + 1));
  const obsolete18 = Array.from({ length: 18 }, (_, i) => `old_${i + 1}`);
  const planCombined = buildRouteWriteBatchPlan(rotas45, obsolete18);
  assert.equal(planCombined.length, 5);
  assert.deepEqual(
    planCombined.map((c) => c.rotasToSet.length + c.rotaIdsToDelete.length),
    [15, 15, 15, 15, 3]
  );
  assert.equal(planCombined.filter((c) => c.includeAudit).length, 1);
  assert.equal(planCombined[4].includeAudit, true);

  // 3. chunkArrayItems com lista vazia
  assert.deepEqual(chunkArrayItems([], 15), []);

  console.log('✓ Teste de fracionamento em lotes (<= 15 rotas por writeBatch) passou');
}

runTests();
