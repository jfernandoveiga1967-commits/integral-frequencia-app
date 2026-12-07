import assert from 'node:assert/strict';
import {
  findSameAddressBatchCandidates,
  findSiblingPositionSuggestions,
  parseDirectCoordinatesInput,
} from '../utils/siblingAddressUtils';
import { TransporteAluno, TransporteEndereco } from '../types';

const escola = { lat: -22.941382, lng: -47.10197 };

function makeAluno(partial: Partial<TransporteAluno> & { id: string; nome: string }): TransporteAluno {
  return {
    segmento: 'Fundamental I',
    turma: '5º A',
    turno: 'manhã',
    usaTransporte: true,
    viagensIds: ['viagem_ida_manha'],
    ativo: true,
    anoLetivo: 2027,
    criadoEm: '2026-01-01T00:00:00Z',
    atualizadoEm: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

function makeEnd(partial: Partial<TransporteEndereco> & { alunoId: string }): TransporteEndereco {
  return {
    logradouro: '',
    numero: '',
    cidade: 'Campinas',
    lat: null,
    lng: null,
    status: 'pendente',
    atualizadoEm: '2026-01-01T00:00:00Z',
    ...partial,
  };
}

// 1. Parse de coordenadas diretas
{
  const c1 = parseDirectCoordinatesInput('-22.92345, -47.01234');
  assert.ok(c1);
  assert.equal(c1.lat, -22.92345);
  assert.equal(c1.lng, -47.01234);
  assert.equal(c1.minDecimals, 5);

  const c2 = parseDirectCoordinatesInput('(-22,92345; -47,01234)');
  assert.ok(c2);
  assert.equal(c2.lat, -22.92345);
  assert.equal(c2.lng, -47.01234);

  assert.equal(parseDirectCoordinatesInput('Rua Coelho Neto, 120'), null);
  assert.equal(parseDirectCoordinatesInput('0, 0'), null);
  console.log('✓ Teste 1 passou: parseDirectCoordinatesInput');
}

// 2. Detecção de irmãos / mesmo endereço com coordenadas válidas na RMC
{
  const target = makeAluno({ id: 'a1', nome: 'Lucas Ferreira Oliveira' });
  const irmaoMesmoEnd = makeAluno({ id: 'a2', nome: 'Mariana Ferreira Oliveira', turma: '3º B' });
  const vizinhoMesmoEnd = makeAluno({ id: 'a3', nome: 'Carlos Mendes', turma: '4º A' });
  const irmaoOutroEnd = makeAluno({ id: 'a4', nome: 'Rafael Ferreira Oliveira', turma: '7º A' });
  const irmaoOutlierMg = makeAluno({ id: 'a5', nome: 'Sofia Ferreira Oliveira', turma: '2º A' });
  const irmaoInativo = makeAluno({ id: 'a6', nome: 'Pedro Ferreira Oliveira', ativo: false });
  const irmaoOutroAno = makeAluno({ id: 'a7', nome: 'Julia Ferreira Oliveira', anoLetivo: 2026 });

  const allAlunos = [
    target,
    irmaoMesmoEnd,
    vizinhoMesmoEnd,
    irmaoOutroEnd,
    irmaoOutlierMg,
    irmaoInativo,
    irmaoOutroAno,
  ];

  const enderecos = [
    makeEnd({ alunoId: 'a1', logradouro: 'Rua das Acácias', numero: '04', cidade: 'Campinas', status: 'pendente' }),
    makeEnd({ alunoId: 'a2', logradouro: 'Rua das Acacias', numero: '4', cidade: 'Campinas', lat: -22.91234, lng: -47.05432, status: 'localizado' }),
    makeEnd({ alunoId: 'a3', logradouro: 'Rua das Acácias', numero: '4', cidade: 'Campinas', lat: -22.91235, lng: -47.05433, status: 'ajustado_manual' }),
    makeEnd({ alunoId: 'a4', logradouro: 'Av. Brasil', numero: '500', cidade: 'Campinas', lat: -22.899, lng: -47.061, status: 'localizado' }),
    makeEnd({ alunoId: 'a5', logradouro: 'Rua das Acácias', numero: '4', cidade: 'Campinas', lat: -21.696, lng: -45.254, status: 'localizado' }),
    makeEnd({ alunoId: 'a6', logradouro: 'Rua das Acácias', numero: '4', cidade: 'Campinas', lat: -22.91234, lng: -47.05432, status: 'localizado' }),
    makeEnd({ alunoId: 'a7', logradouro: 'Rua das Acácias', numero: '4', cidade: 'Campinas', lat: -22.91234, lng: -47.05432, status: 'localizado' }),
  ];

  const endMap = new Map(enderecos.map((e) => [e.alunoId, e]));

  const suggestions = findSiblingPositionSuggestions({
    targetAluno: target,
    targetEndereco: endMap.get('a1'),
    mode: 'principal',
    allAlunos,
    enderecoByAlunoId: endMap,
    escolaCoord: escola,
  });

  assert.equal(suggestions.length, 3);
  assert.equal(suggestions[0].alunoId, 'a2');
  assert.equal(suggestions[0].matchType, 'same_address_and_surname');
  assert.equal(suggestions[1].alunoId, 'a3');
  assert.equal(suggestions[1].matchType, 'same_address');
  assert.equal(suggestions[2].alunoId, 'a4');
  assert.equal(suggestions[2].matchType, 'same_surname');

  const batch = findSameAddressBatchCandidates({
    targetAluno: target,
    targetEndereco: endMap.get('a1'),
    mode: 'principal',
    allAlunos,
    enderecoByAlunoId: endMap,
  });

  const batchIds = batch.map((b) => b.aluno.id).sort();
  assert.deepEqual(batchIds, ['a2', 'a3', 'a5']);
  console.log('✓ Teste 2 passou: sugestões de irmãos/mesmo endereço e candidatos de lote');
}
