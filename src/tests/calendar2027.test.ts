import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INITIAL_HOLIDAYS,
  OFFICIAL_HOLIDAYS_2026,
  OFFICIAL_HOLIDAYS_2027,
  getOfficialHolidaysForYear,
} from '../data/initialData';
import {
  computeHolidaySummaryStats,
  deduplicateHolidaysList,
  getISOWeeksCountInYear,
  getWeekInfo,
  isHolidayOrRecess,
  mergeHolidaysIdempotent,
  sanitizeMisplacedAndDuplicate2026Holidays,
} from '../utils/dateUtils';
import { HolidayItem } from '../types';

describe('Calendário Letivo 2027 — Feriados, Recessos e Saneamento', () => {
  it('inclui os 15 registros oficiais exatos de 2027 com ano: 2027 e datas iniciando em 2027-', () => {
    assert.equal(OFFICIAL_HOLIDAYS_2027.length, 15);

    const expectedDates: Array<{ date: string; endDate?: string; type: 'feriado' | 'recesso' }> = [
      { date: '2027-01-01', type: 'feriado' },
      { date: '2027-02-08', endDate: '2027-02-10', type: 'recesso' },
      { date: '2027-02-09', type: 'feriado' },
      { date: '2027-03-26', type: 'feriado' },
      { date: '2027-04-21', type: 'feriado' },
      { date: '2027-05-01', type: 'feriado' },
      { date: '2027-05-27', endDate: '2027-05-28', type: 'recesso' },
      { date: '2027-07-12', endDate: '2027-07-23', type: 'recesso' },
      { date: '2027-09-07', type: 'feriado' },
      { date: '2027-10-12', type: 'feriado' },
      { date: '2027-11-02', type: 'feriado' },
      { date: '2027-11-15', type: 'feriado' },
      { date: '2027-11-20', type: 'feriado' },
      { date: '2027-12-08', type: 'feriado' },
      { date: '2027-12-20', endDate: '2027-12-31', type: 'recesso' },
    ];

    OFFICIAL_HOLIDAYS_2027.forEach((h) => {
      assert.equal(h.ano, 2027, `Registro ${h.id} deve ter ano: 2027`);
      assert.ok(h.date.startsWith('2027-'), `Data inicial de ${h.id} deve começar com 2027-`);
      if (h.endDate) {
        assert.ok(h.endDate.startsWith('2027-'), `Data final de ${h.id} deve começar com 2027-`);
      }
    });

    expectedDates.forEach((exp) => {
      const match = OFFICIAL_HOLIDAYS_2027.find(
        (h) => h.date === exp.date && (h.endDate || undefined) === exp.endDate && h.type === exp.type
      );
      assert.ok(match, `Esperado registro oficial 2027 em ${exp.date} (${exp.type})`);
    });

    assert.equal(getOfficialHolidaysForYear(2027).length, 15);
    assert.equal(getOfficialHolidaysForYear(2026).length, OFFICIAL_HOLIDAYS_2026.length);
  });

  it('executa mergeHolidaysIdempotent de forma idempotente preservando histórico de 2026 e registros customizados', () => {
    const custom2026: HolidayItem = {
      id: 'custom_2026_10_16',
      ano: 2026,
      date: '2026-10-16',
      name: 'Emenda Escolar Customizada 2026',
      type: 'recesso',
      description: 'Registro manual de 2026',
    };
    const existing = [...OFFICIAL_HOLIDAYS_2026, custom2026];

    // 1ª execução: adiciona os 15 registros de 2027 e mantém todos os de 2026 + customizado intactos
    const firstPass = mergeHolidaysIdempotent(existing, OFFICIAL_HOLIDAYS_2027);
    assert.equal(firstPass.addedCount, 15);
    assert.equal(firstPass.updatedCount, 0);
    assert.equal(firstPass.changedItems.length, 15);
    assert.equal(firstPass.merged.length, existing.length + 15);
    assert.ok(firstPass.merged.some((h) => h.id === custom2026.id));
    OFFICIAL_HOLIDAYS_2026.forEach((h2026) => {
      assert.ok(
        firstPass.merged.some((h) => h.id === h2026.id && h.date === h2026.date),
        `Registro de 2026 ${h2026.id} deve permanecer intacto`
      );
    });

    // 2ª execução repetida: idempotência estrita (zero adições, zero alterações, zero duplicidades)
    const secondPass = mergeHolidaysIdempotent(firstPass.merged, OFFICIAL_HOLIDAYS_2027);
    assert.equal(secondPass.addedCount, 0);
    assert.equal(secondPass.updatedCount, 0);
    assert.equal(secondPass.unchangedCount, 15);
    assert.equal(secondPass.changedItems.length, 0);
    assert.equal(secondPass.merged.length, firstPass.merged.length);

    // Mesmo se receber um item com outro ID mas mesma data/título, evita duplicata semântica
    const semanticDup: HolidayItem = {
      id: 'alt_id_tiradentes_2027',
      ano: 2027,
      date: '2027-04-21',
      name: 'Tiradentes',
      type: 'feriado',
      description: 'Feriado Oficial',
    };
    const thirdPass = mergeHolidaysIdempotent(secondPass.merged, [semanticDup]);
    assert.equal(thirdPass.addedCount, 0);
    assert.equal(thirdPass.merged.length, secondPass.merged.length);

    // deduplicateHolidaysList remove eventuais duplicatas pré-existentes mantendo a lista íntegra
    const deduped = deduplicateHolidaysList([...secondPass.merged, semanticDup]);
    assert.equal(deduped.length, secondPass.merged.length);
  });

  it('remove os 16 registros gravados errados/duplicados em 2026 preservando os 18 registros originais de 2026', () => {
    const originals18: HolidayItem[] = [
      ...OFFICIAL_HOLIDAYS_2026,
      { id: 'orig_2026_07_09', ano: 2026, date: '2026-07-09', name: 'Revolução Constitucionalista', type: 'feriado', createdAt: '2026-01-05T10:00:00.000Z' },
      { id: 'orig_2026_12_08', ano: 2026, date: '2026-12-08', name: 'Imaculada Conceição', type: 'feriado', createdAt: '2026-01-05T10:00:00.000Z' },
      { id: 'orig_2026_emenda_1', ano: 2026, date: '2026-05-04', name: 'Conselho Pedagógico', type: 'recesso', createdAt: '2026-01-05T10:00:00.000Z' },
      { id: 'orig_2026_emenda_2', ano: 2026, date: '2026-08-14', name: 'Reunião de Famílias', type: 'recesso', createdAt: '2026-01-05T10:00:00.000Z' },
    ];
    assert.equal(originals18.length, 18);

    const bogus16From2027Button: HolidayItem[] = [
      { id: 'hol_2026_1770000001', date: '2026-01-01', name: 'Confraternização Universal', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000002', date: '2026-02-08', endDate: '2026-02-10', name: 'Recesso de Carnaval', type: 'recesso', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000003', date: '2026-03-26', name: 'Sexta-feira Santa', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000004', date: '2026-04-21', name: 'Tiradentes', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000005', date: '2026-05-01', name: 'Dia do Trabalho', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000006', date: '2026-05-27', name: 'Corpus Christi', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000007', date: '2026-07-09', name: 'Revolução Constitucionalista', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000008', date: '2026-07-12', endDate: '2026-07-23', name: 'Recesso de Julho', type: 'recesso', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000009', date: '2026-09-07', name: 'Independência do Brasil', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000010', date: '2026-10-12', name: 'N. Sra. Aparecida', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000011', date: '2026-10-15', name: 'Dia do Professor', type: 'recesso', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000012', date: '2026-11-02', name: 'Finados', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000013', date: '2026-11-15', name: 'Proclamação da República', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000014', date: '2026-11-20', name: 'Consciência Negra', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000015', date: '2026-12-08', name: 'Imaculada Conceição', type: 'feriado', createdAt: '2026-12-10T01:00:00.000Z' },
      { id: 'hol_2026_1770000016', date: '2026-12-20', endDate: '2026-12-31', name: 'Recesso de Fim de Ano', type: 'recesso', createdAt: '2026-12-10T01:00:00.000Z' },
    ];
    assert.equal(bogus16From2027Button.length, 16);

    const polluted34 = [...originals18, ...bogus16From2027Button, ...OFFICIAL_HOLIDAYS_2027];
    const { cleaned, removedIds } = sanitizeMisplacedAndDuplicate2026Holidays(polluted34);

    const cleaned2026 = cleaned.filter((h) => h.date.startsWith('2026-'));
    const cleaned2027 = cleaned.filter((h) => h.date.startsWith('2027-'));

    assert.equal(removedIds.length, 16);
    assert.equal(cleaned2026.length, 18);
    assert.equal(cleaned2027.length, 15);
    originals18.forEach((orig) => {
      assert.ok(cleaned2026.some((h) => h.id === orig.id), `Registro original ${orig.id} deve ser mantido`);
    });
  });

  it('calcula exatamente os resumos e descontos de dias úteis letivos para 2027 sem afetar 2026', () => {
    const stats2027 = computeHolidaySummaryStats(INITIAL_HOLIDAYS, '2027');
    assert.equal(stats2027.totalEvents, 15);
    assert.equal(stats2027.totalDays, 39);
    assert.equal(stats2027.totalSchoolDays, 33);
    assert.equal(stats2027.totalRecessoDays, 29);
    assert.equal(stats2027.totalRecessoSchoolDays, 25);
    assert.equal(stats2027.totalFeriadoDays, 11);
    assert.equal(stats2027.totalFeriadoSchoolDays, 9);

    const stats2026 = computeHolidaySummaryStats(INITIAL_HOLIDAYS, '2026');
    assert.equal(stats2026.totalEvents, 14);
    assert.ok(stats2026.totalSchoolDays > 0);
  });

  it('identifica datas de recesso e feriados de 2027 para bloqueio automático de alertas e chamadas', () => {
    assert.equal(isHolidayOrRecess('2027-02-08', INITIAL_HOLIDAYS)?.type, 'recesso');
    assert.equal(isHolidayOrRecess('2027-02-10', INITIAL_HOLIDAYS)?.type, 'recesso');
    assert.equal(isHolidayOrRecess('2027-03-26', INITIAL_HOLIDAYS)?.type, 'feriado');
    assert.equal(isHolidayOrRecess('2027-05-27', INITIAL_HOLIDAYS)?.type, 'recesso');
    assert.equal(isHolidayOrRecess('2027-07-15', INITIAL_HOLIDAYS)?.type, 'recesso');
    assert.equal(isHolidayOrRecess('2027-12-08', INITIAL_HOLIDAYS)?.type, 'feriado');
    assert.equal(isHolidayOrRecess('2027-12-24', INITIAL_HOLIDAYS)?.type, 'recesso');
    assert.equal(isHolidayOrRecess('2027-03-15', INITIAL_HOLIDAYS), undefined);
  });

  it('calcula corretamente semanas ISO na transição de 2026 (53 semanas) para 2027 (52 semanas)', () => {
    assert.equal(getISOWeeksCountInYear(2026), 53);
    assert.equal(getISOWeeksCountInYear(2027), 52);

    const w53_2026 = getWeekInfo(2026, 53);
    assert.equal(w53_2026.startDate, '2026-12-28');
    assert.equal(w53_2026.endDate, '2027-01-01');

    const w1_2027 = getWeekInfo(2027, 1);
    assert.equal(w1_2027.startDate, '2027-01-04');
    assert.equal(w1_2027.endDate, '2027-01-08');
  });
});
