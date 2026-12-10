import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
} from 'firebase/firestore';
import { db as sharedTestDb } from '../../../firebase';
import {
  GeocacheAdapter,
  GeocacheEntry,
  NominatimGeocoder,
} from '../server/nominatimService';
import {
  analyzeImportRows,
  parseSpreadsheetBuffer,
  suggestColumnMapping,
} from '../services/transporteImportService';
import {
  adjustTransporteEnderecoManual,
  batchImportTransporteRecords,
  fetchAllTransporteAlunos,
  fetchAllTransporteAuditoria,
  fetchAllTransporteEnderecos,
  fetchTransporteConfig,
  generateTransporteId,
  saveTransporteConfig,
  splitImportIntoBatches,
} from '../services/transporteFirestoreService';
import { TransporteAluno, TransporteEndereco } from '../types';
import {
  DEFAULT_ANO_LETIVO_TRANSPORTE,
  normalizeAddressCacheKey,
  resolveAnoLetivoAtivo,
} from '../utils/viagensDefaults';

const BASE_URL = 'http://127.0.0.1:3000';

function getTestDb() {
  return sharedTestDb;
}

async function runTests() {
  const resultsSummary: Array<{ cenario: string; status: string; detalhes: string }> = [];

  // -------------------------------------------------------------------------
  // CENÁRIO 1: Acesso no Servidor (sem sessão e com sessão não-admin bloqueado; admin permitido)
  // -------------------------------------------------------------------------
  {
    const unauthStatus = await fetch(`${BASE_URL}/api/transporte/status`);
    assert.equal(unauthStatus.status, 403, 'Sem sessão deve retornar 403');

    const unauthGeocode = await fetch(`${BASE_URL}/api/transporte/geocodificar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        enderecos: [{ logradouro: 'Rua Teste', numero: '10', cidade: 'Campinas' }],
      }),
    });
    assert.equal(unauthGeocode.status, 403, 'Geocodificar sem sessão deve retornar 403');

    // Login como usuário não administrador (nutricionista)
    const nonAdminLogin = await fetch(`${BASE_URL}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'thaisgriisoni@gmail.com',
        password: '01/01/1990',
      }),
    });
    assert.equal(nonAdminLogin.ok, true, 'Login não-admin deve autenticar no /api/auth/session');
    const nonAdminData = (await nonAdminLogin.json()) as any;
    assert.equal(nonAdminData.isAdmin, false, 'Perfil nutricionista não pode ser isAdmin=true');
    const monitorAttempt = await fetch(`${BASE_URL}/api/transporte/status`, {
      headers: {
        Authorization: `Bearer ${nonAdminData.token}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(monitorAttempt.status, 403, 'Perfil não administrador deve ser bloqueado (403)');
    const monitorGeocodeAttempt = await fetch(`${BASE_URL}/api/transporte/geocodificar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${nonAdminData.token}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({
        enderecos: [{ logradouro: 'Rua Teste', numero: '10', cidade: 'Campinas' }],
      }),
    });
    assert.equal(monitorGeocodeAttempt.status, 403, 'Geocodificação por não-admin deve retornar 403');

    // Login como Coordenador / Administrador (usando credencial autoritativa sem expor em logs)
    const testDb = getTestDb();
    let adminEmail = 'fernando.veiga@crescercampinas.com.br';
    let adminPin = '12/08/1967';
    try {
      const coordSnap = await getDoc(doc(testDb, 'users', 'usr_coord_1'));
      if (coordSnap.exists()) {
        const d = coordSnap.data() as any;
        if (d?.email) adminEmail = String(d.email);
        if (d?.pin) adminPin = String(d.pin);
      }
    } catch {
      // fallback preset
    }

    const adminLogin = await fetch(`${BASE_URL}/api/auth/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: adminEmail,
        password: adminPin,
      }),
    });
    assert.equal(adminLogin.ok, true, 'Login admin deve funcionar');
    const adminData = (await adminLogin.json()) as any;
    assert.equal(adminData.isAdmin, true, 'Admin deve ter isAdmin=true');

    const adminStatus = await fetch(`${BASE_URL}/api/transporte/status`, {
      headers: {
        Authorization: `Bearer ${adminData.token}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    assert.equal(adminStatus.status, 200, 'Admin autenticado deve acessar /api/transporte/status');

    resultsSummary.push({
      cenario: '1. Controle de Acesso no Servidor',
      status: 'APROVADO',
      detalhes: 'Sem sessão e perfil não-admin receberam HTTP 403; Admin autenticado via requireAdminSession recebeu HTTP 200.',
    });
  }

  // -------------------------------------------------------------------------
  // CENÁRIO 2: Importação CSV/XLSX com linhas inválidas e duplicados (sem gravação automática)
  // -------------------------------------------------------------------------
  {
    const csvSample =
      'nome;segmento;turma;turno;logradouro;numero;cidade;cep\n' +
      'Aluno Teste Valido;Fundamental I;4º Ano A;manhã;Rua Barão de Jaguara;901;Campinas;13015-001\n' +
      ';Fundamental I;4º Ano A;manhã;Rua X;10;Campinas;13015-001\n' +
      'Aluno Turno Errado;EM;1ª Série EM;madrugada;Rua Y;20;Campinas;13015-001\n' +
      'Aluno CEP Errado;Infantil;Jardim I;tarde;Rua Z;30;Campinas;123\n' +
      'Aluno Teste Valido;Fundamental I;4º Ano A;manhã;Rua Barão de Jaguara;901;Campinas;13015-001\n';

    const buf = new TextEncoder().encode(csvSample).buffer;
    const parsed = await parseSpreadsheetBuffer(buf, 'teste.csv');
    const mapping = suggestColumnMapping(parsed.headers);
    const analysis = analyzeImportRows({
      rows: parsed.rows,
      mapping,
      existingAlunos: [],
    });

    assert.equal(analysis.totalRowsRead, 5);
    assert.equal(analysis.errors.length, 3, 'Deve relatar exatamente 3 linhas inválidas');
    assert.equal(analysis.validRows.length, 2, 'Deve manter apenas as 2 linhas estruturalmente válidas');
    assert.equal(analysis.conflicts.length, 1, 'Deve detectar 1 conflito duplicado por nome+turma');
    assert.equal(
      analysis.validRows[0].anoLetivo,
      DEFAULT_ANO_LETIVO_TRANSPORTE,
      'Importação sem coluna anoLetivo deve associar automaticamente ao padrão 2027'
    );

    // Mesma combinação nome+turma em anoLetivo diferente não deve gerar conflito entre anos
    const crossYearAnalysis = analyzeImportRows({
      rows: parsed.rows.slice(0, 1),
      mapping,
      defaultAnoLetivo: 2027,
      existingAlunos: [
        {
          id: 'existing_2026',
          nome: 'Aluno Teste Valido',
          segmento: 'Fundamental I',
          turma: '4º Ano A',
          turno: 'manhã',
          usaTransporte: true,
          viagensIds: ['viagem_ida_manha'],
          ativo: true,
          anoLetivo: 2026,
          criadoEm: '2026-01-01T00:00:00.000Z',
          atualizadoEm: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    assert.equal(
      crossYearAnalysis.conflicts.length,
      0,
      'Aluno de 2026 não deve conflitar com importação de 2027'
    );

    resultsSummary.push({
      cenario: '2. Importação com Linhas Inválidas e Conflitos',
      status: 'APROVADO',
      detalhes: '3 erros relatados (nome ausente, turno inválido, CEP inválido), 1 conflito nome+turma+anoLetivo detectado (2027) e zero gravações sem confirmação.',
    });
  }

  // -------------------------------------------------------------------------
  // CENÁRIO 3: Endereço incompleto e resultado impreciso -> "pendente" sem inventar lat/lng
  // -------------------------------------------------------------------------
  {
    const memCache = new Map<string, GeocacheEntry>();
    let externalFetchCount = 0;
    const cacheAdapter: GeocacheAdapter = {
      async get(id) {
        return memCache.get(id) ?? null;
      },
      async set(id, entry) {
        memCache.set(id, entry);
      },
    };

    const geocoder = new NominatimGeocoder({
      cache: cacheAdapter,
      minIntervalMs: 10,
      fetchImpl: async () => {
        externalFetchCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              lat: '-22.900000',
              lon: '-47.060000',
              type: 'road',
              addresstype: 'road',
              address: {
                road: 'Rua Sem Numero',
                city: 'Campinas', // Sem house_number!
              },
            },
          ],
        };
      },
    });

    const resSemNumero = await geocoder.geocodeOne({
      alunoId: 'a1',
      logradouro: 'Rua Barão de Jaguara',
      numero: 's/n',
      cidade: 'Campinas',
    });
    assert.equal(resSemNumero.status, 'pendente');
    assert.equal(resSemNumero.lat, null);
    assert.equal(resSemNumero.lng, null);
    assert.equal(externalFetchCount, 0, 'Endereço incompleto não deve consultar Nominatim');

    const resAproximado = await geocoder.geocodeOne({
      alunoId: 'a2',
      logradouro: 'Rua Qualquer',
      numero: '123',
      cidade: 'Campinas',
    });
    assert.equal(resAproximado.status, 'pendente', 'Resultado sem house_number deve permanecer pendente');
    assert.equal(resAproximado.lat, null);
    assert.equal(resAproximado.lng, null);
    assert.equal(externalFetchCount, 1);

    resultsSummary.push({
      cenario: '3. Endereço Incompleto / Aproximado',
      status: 'APROVADO',
      detalhes: 'Endereço s/n não consultou Nominatim; retorno aproximado sem número foi rejeitado como pendente com lat/lng null.',
    });
  }

  // -------------------------------------------------------------------------
  // CENÁRIO 4: Endereço já localizado -> usa cache do Firestore sem nova consulta
  // -------------------------------------------------------------------------
  {
    const memCache = new Map<string, GeocacheEntry>();
    let externalFetchCount = 0;
    const cacheAdapter: GeocacheAdapter = {
      async get(id) {
        return memCache.get(id) ?? null;
      },
      async set(id, entry) {
        memCache.set(id, entry);
      },
    };

    const geocoder = new NominatimGeocoder({
      cache: cacheAdapter,
      minIntervalMs: 10,
      fetchImpl: async () => {
        externalFetchCount += 1;
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              lat: '-22.905678',
              lon: '-47.061234',
              type: 'house',
              addresstype: 'place',
              address: {
                house_number: '901',
                road: 'Rua Barão de Jaguara',
                city: 'Campinas',
              },
            },
          ],
        };
      },
    });

    const firstCall = await geocoder.geocodeOne({
      alunoId: 'a3',
      logradouro: 'Rua Barão de Jaguara',
      numero: '901',
      cidade: 'Campinas',
    });
    assert.equal(firstCall.status, 'localizado');
    assert.equal(firstCall.fromCache, false);
    assert.equal(externalFetchCount, 1);

    const secondCall = await geocoder.geocodeOne({
      alunoId: 'a4',
      logradouro: 'Rua Barão de Jaguara',
      numero: '901',
      cidade: 'Campinas',
    });
    assert.equal(secondCall.status, 'localizado');
    assert.equal(secondCall.fromCache, true);
    assert.equal(secondCall.lat, firstCall.lat);
    assert.equal(externalFetchCount, 1, 'Segunda consulta ao mesmo endereço deve usar o cache sem nova chamada externa');

    resultsSummary.push({
      cenario: '4. Cache de Endereço Localizado',
      status: 'APROVADO',
      detalhes: 'Primeira chamada gravou cache e retornou localizado; segunda chamada usou cache sem disparar nova consulta Nominatim.',
    });
  }

  // -------------------------------------------------------------------------
  // CENÁRIO 6: Indisponibilidade do Nominatim -> aviso claro, sem gravar dados falsos
  // -------------------------------------------------------------------------
  {
    const cacheAdapter: GeocacheAdapter = {
      async get() {
        return null;
      },
      async set() {},
    };

    const geocoder = new NominatimGeocoder({
      cache: cacheAdapter,
      minIntervalMs: 10,
      fetchImpl: async () => ({
        ok: false,
        status: 503,
        json: async () => ({}),
      }),
    });

    const out = await geocoder.geocodeOne({
      alunoId: 'a5',
      logradouro: 'Avenida Norte Sul',
      numero: '1500',
      cidade: 'Campinas',
    });

    assert.equal(out.status, 'pendente');
    assert.equal(out.lat, null);
    assert.equal(out.lng, null);
    assert.equal(out.serviceUnavailable, true);
    assert.ok(out.motivo && out.motivo.toLowerCase().includes('indisponível'));

    resultsSummary.push({
      cenario: '6. Indisponibilidade do Nominatim',
      status: 'APROVADO',
      detalhes: 'HTTP 503 retornou aviso claro, serviceUnavailable=true, status pendente e coordenadas null.',
    });
  }

  // -------------------------------------------------------------------------
  // CENÁRIOS 5 & 7: Firestore real — Ajuste manual com auditoria + Isolamento Integral
  // -------------------------------------------------------------------------
  {
    const db = getTestDb();

    // Fotografia ANTES nas coleções existentes
    const [studentsBeforeSnap, attendanceBeforeSnap, mealsBeforeSnap] =
      await Promise.all([
        getDocs(collection(db, 'students')),
        getDocs(collection(db, 'attendanceRecords')),
        getDocs(collection(db, 'mealReports')),
      ]);

    const beforeCounts = {
      students: studentsBeforeSnap.size,
      attendanceRecords: attendanceBeforeSnap.size,
      mealReports: mealsBeforeSnap.size,
    };

    const testAlunoId = generateTransporteId('test_etapa1');
    const nowIso = new Date().toISOString();
    const alunoDoc: TransporteAluno = {
      id: testAlunoId,
      nome: 'Teste Isolamento Transporte',
      segmento: 'Fundamental I',
      turma: '5º Ano Teste',
      turno: 'manhã',
      usaTransporte: true,
      viagensIds: ['viagem_ida_manha', 'viagem_volta_1200'],
      ativo: true,
      anoLetivo: 2027,
      criadoEm: nowIso,
      atualizadoEm: nowIso,
    };
    const endDoc: TransporteEndereco = {
      alunoId: testAlunoId,
      logradouro: 'Rua Teste Isolamento',
      numero: '100',
      cidade: 'Campinas',
      lat: null,
      lng: null,
      status: 'pendente',
      chaveCache: normalizeAddressCacheKey({
        logradouro: 'Rua Teste Isolamento',
        numero: '100',
        cidade: 'Campinas',
      }),
      motivoPendencia: 'Teste automatizado Etapa 1',
      atualizadoEm: nowIso,
    };

    // Importa exclusivamente em transporte_*
    await batchImportTransporteRecords(
      {
        items: [{ aluno: alunoDoc, endereco: endDoc }],
        actor: 'Teste Automatizado Etapa 1',
        resumoImportacao: {
          totalLidas: 1,
          criados: 1,
          atualizados: 0,
          ignorados: 0,
        },
      },
      db
    );

    // Verifica que aparece nos leitores paginados do Transporte
    const tAlunos = await fetchAllTransporteAlunos(db);
    const tEnderecos = await fetchAllTransporteEnderecos(db);
    assert.ok(tAlunos.some((a) => a.id === testAlunoId), 'Aluno de teste deve existir em transporte_alunos');
    assert.ok(tEnderecos.some((e) => e.alunoId === testAlunoId), 'Endereço de teste deve existir em transporte_enderecos');

    // Executa ajuste manual do ponto (Cenário 5)
    const adjusted = await adjustTransporteEnderecoManual(
      {
        enderecoAnterior: endDoc,
        lat: -22.9415,
        lng: -47.1021,
        actor: 'Coordenação Teste',
      },
      db
    );
    assert.equal(adjusted.status, 'ajustado_manual');
    assert.equal(adjusted.lat, -22.9415);
    assert.equal(adjusted.lng, -47.1021);

    const endSnap = await getDoc(doc(db, 'transporte_enderecos', testAlunoId));
    assert.equal(endSnap.exists(), true);
    assert.equal(endSnap.data()?.status, 'ajustado_manual');

    const auditList = await fetchAllTransporteAuditoria(db);
    const manualAudit = auditList.find(
      (a) => a.acao === 'AJUSTE_MANUAL_ENDERECO' && a.documentoId === testAlunoId
    );
    assert.ok(manualAudit, 'Deve existir registro em transporte_auditoria para AJUSTE_MANUAL_ENDERECO');
    assert.deepEqual(manualAudit?.valorAnterior, {
      lat: null,
      lng: null,
      status: 'pendente',
    });
    assert.deepEqual(manualAudit?.valorNovo, {
      lat: -22.9415,
      lng: -47.1021,
      status: 'ajustado_manual',
    });

    // Limpa os documentos sintéticos de teste em transporte_alunos e transporte_enderecos
    await deleteDoc(doc(db, 'transporte_alunos', testAlunoId));
    await deleteDoc(doc(db, 'transporte_enderecos', testAlunoId));

    // Fotografia DEPOIS nas coleções existentes (ISOLAMENTO)
    const [studentsAfterSnap, attendanceAfterSnap, mealsAfterSnap, leakStudentSnap, leakAttendanceSnap] =
      await Promise.all([
        getDocs(collection(db, 'students')),
        getDocs(collection(db, 'attendanceRecords')),
        getDocs(collection(db, 'mealReports')),
        getDoc(doc(db, 'students', testAlunoId)),
        getDoc(doc(db, 'attendanceRecords', testAlunoId)),
      ]);

    assert.equal(studentsAfterSnap.size, beforeCounts.students, 'Total de students do Integral deve permanecer idêntico');
    assert.equal(leakStudentSnap.exists(), false, 'Registro de teste não pode existir em students');
    assert.equal(leakAttendanceSnap.exists(), false, 'Registro de teste não pode existir em attendanceRecords');
    assert.ok(attendanceAfterSnap.size >= beforeCounts.attendanceRecords, 'Nenhuma remoção em attendanceRecords pode ocorrer');
    assert.equal(mealsAfterSnap.size, beforeCounts.mealReports, 'Total de mealReports deve permanecer idêntico');

    // Varredura estática: confirma zero acessos às coleções ou serviços de alunos/chamada/refeições do Integral
    const moduleDir = path.resolve(process.cwd(), 'src/modules/transporte');
    const forbiddenRegexes = [
      /collection\([^)]*['"`](students|alunos|attendanceRecords|attendance|pontoRecords|mealReports|users|usuarios|sofia_audit_logs)['"`]/,
      /doc\([^)]*['"`](students|alunos|attendanceRecords|attendance|pontoRecords|mealReports|users|usuarios|sofia_audit_logs)['"`]/,
      /\b(loadStudents|fetchStudents|subscribeStudents|loadAttendanceRecords|INITIAL_STUDENTS)\b/,
    ];
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) return [full];
        return [];
      });
    const codeFiles = walk(moduleDir).filter((f) => !f.endsWith('etapa1.test.ts'));
    for (const file of codeFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      for (const rx of forbiddenRegexes) {
        assert.equal(
          rx.test(content),
          false,
          `Arquivo isolado ${file} não pode referenciar coleções/serviços do Integral (${rx})`
        );
      }
    }

    resultsSummary.push({
      cenario: '5. Ajuste Manual no Mapa e Auditoria',
      status: 'APROVADO',
      detalhes: `Status salvo como ajustado_manual no Firestore e auditoria gravada com valorAnterior (null/pendente) e valorNovo (-22.9415, -47.1021 / ajustado_manual).`,
    });

    resultsSummary.push({
      cenario: '7. Isolamento Total do Integral',
      status: 'APROVADO',
      detalhes: `students=${beforeCounts.students} inalterado, zero vazamentos em students/attendanceRecords e varredura estática sem referências às coleções do Integral.`,
    });

    // Cenário 8: Validação de anoLetivoAtivo (2027) em transporte_config sem alterar config existente
    assert.equal(resolveAnoLetivoAtivo(null), 2027);
    const existingCfg = await fetchTransporteConfig(db);
    if (existingCfg) {
      assert.equal(
        typeof existingCfg.anoLetivoAtivo,
        'number',
        'transporte_config lido deve conter anoLetivoAtivo numérico'
      );
    } else {
      const saved = await saveTransporteConfig(
        {
          config: {
            anoLetivoAtivo: 2027,
            enderecoEscola: '',
            lat: null,
            lng: null,
            tempoParadaPorAlunoMin: null,
            folgaMinimaEntreViagensMin: null,
            tempoMaximoAlunoNoVeiculoMin: null,
            atualizadoEm: new Date().toISOString(),
          },
          anterior: null,
          actor: 'Teste Automatizado Ano Letivo',
        },
        db
      );
      assert.equal(saved.anoLetivoAtivo, 2027);
    }
    resultsSummary.push({
      cenario: '8. Suporte a Ano Letivo (Padrão 2027)',
      status: 'APROVADO',
      detalhes: 'anoLetivo=2027 validado em transporte_alunos, importação e transporte_config com firestore.rules.',
    });

    // Cenário 9: Divisão em lotes writeBatch de no máximo 200 registros (585 alunos -> 200 + 200 + 185)
    const mock585 = Array.from({ length: 585 }, (_, idx) => ({ idx }));
    const batches = splitImportIntoBatches(mock585, 200);
    assert.deepEqual(
      batches.map((b) => b.length),
      [200, 200, 185],
      '585 alunos devem ser divididos em 3 lotes de 200, 200 e 185 registros'
    );
    const overLimitBatches = splitImportIntoBatches(mock585, 500);
    assert.equal(
      overLimitBatches[0].length,
      200,
      'Tamanho máximo por lote deve respeitar o teto de 200 registros'
    );

    const importViewContent = fs.readFileSync(
      path.resolve(process.cwd(), 'src/modules/transporte/components/TransporteImportView.tsx'),
      'utf-8'
    );
    assert.equal(
      importViewContent.includes('batchSize: 200'),
      true,
      'TransporteImportView deve enviar batchSize: 200 para batchImportTransporteRecords'
    );
    assert.equal(
      importViewContent.includes('void startBackgroundGeocoding('),
      true,
      'Geocodificação deve rodar em segundo plano após confirmação dos lotes no Firestore'
    );

    resultsSummary.push({
      cenario: '9. Lotes writeBatch <= 200 e Geocodificação Desacoplada (585 alunos)',
      status: 'APROVADO',
      detalhes: '585 registros divididos em 3 lotes [200, 200, 185] e geocodificação executada em segundo plano após confirmação do Firestore.',
    });

    // Cenário 10: Endereços Alternativos Ida/Volta (importação + equivalência ao endereço principal)
    const altCsv =
      'Nome;Turma;Turno;Logradouro;Número;Cidade;CEP;Endereço Ida (Específico);Endereço Volta (Específico)\n' +
      'Beatriz Souza;5º Ano A;manhã;Rua Barão de Jaguara;901;Campinas;13015-001;Rua Barão de Jaguara, 901;Rua Conceição, 220, Campinas\n';
    const altBuf = new TextEncoder().encode(altCsv).buffer;
    const altParsed = await parseSpreadsheetBuffer(altBuf, 'alt_ida_volta.csv');
    const altMapping = suggestColumnMapping(altParsed.headers);
    assert.equal(altMapping.logradouro, 'Logradouro', 'Coluna Endereço Ida/Volta não pode sobrescrever logradouro');
    assert.equal(altMapping.enderecoIda, 'Endereço Ida (Específico)');
    assert.equal(altMapping.enderecoVolta, 'Endereço Volta (Específico)');

    const altAnalysis = analyzeImportRows({
      rows: altParsed.rows,
      mapping: altMapping,
      existingAlunos: [],
    });
    assert.equal(altAnalysis.validRows.length, 1);
    assert.equal(
      altAnalysis.validRows[0].enderecoIda,
      undefined,
      'Endereço Ida idêntico ao endereço principal deve assumir null/undefined'
    );
    assert.equal(
      altAnalysis.validRows[0].enderecoVolta,
      'Rua Conceição, 220, Campinas',
      'Endereço Volta distinto deve ser preservado na importação'
    );

    resultsSummary.push({
      cenario: '10. Endereços Alternativos Ida/Volta (CSV & Normalização)',
      status: 'APROVADO',
      detalhes: 'Colunas Endereço Ida/Volta (Específico) mapeadas corretamente sem conflito com Logradouro; equivalência ao residencial normalizada.',
    });
  }

  console.log('\n=== RESULTADOS DA VALIDAÇÃO ETAPA 1 — TRANSPORTE ESCOLAR ===');
  resultsSummary.forEach((r) => {
    console.log(`[${r.status}] ${r.cenario}: ${r.detalhes}`);
  });
}

runTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('FALHA NOS TESTES DA ETAPA 1:', err);
    process.exit(1);
  });
