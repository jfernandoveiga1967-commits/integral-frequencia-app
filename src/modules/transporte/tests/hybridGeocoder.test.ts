import assert from 'node:assert/strict';
import {
  DEFAULT_GOOGLE_BATCH_INTERVAL_MS,
  HybridTransporteGeocoder,
} from '../server/hybridGeocoder';
import { GeocacheAdapter, GeocacheEntry } from '../server/nominatimService';
import {
  isValidStreetCep,
  normalizeNumeroResidencia,
  stripDuplicatedNumberFromLogradouro,
} from '../utils/viagensDefaults';

function createMemoryCache(): GeocacheAdapter & { store: Map<string, GeocacheEntry> } {
  const store = new Map<string, GeocacheEntry>();
  return {
    store,
    async get(id: string) {
      return store.get(id) ?? null;
    },
    async set(id: string, entry: GeocacheEntry) {
      store.set(id, entry);
    },
  };
}

async function runHybridGeocoderTests() {
  const summary: string[] = [];

  // 1. Google Maps ROOFTOP + street_number + cidade compatível -> localizado e cacheado
  {
    const cache = createMemoryCache();
    let googleCalls = 0;
    let nominatimCalls = 0;

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-123',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        if (url.startsWith('https://maps.googleapis.com/')) {
          googleCalls += 1;
          assert.ok(url.includes('key=test-server-key-123'));
          assert.ok(url.includes('components=country%3ABR'));
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'OK',
              results: [
                {
                  geometry: {
                    location: { lat: -22.905678, lng: -47.061234 },
                    location_type: 'ROOFTOP',
                  },
                  address_components: [
                    { long_name: '901', short_name: '901', types: ['street_number'] },
                    {
                      long_name: 'Campinas',
                      short_name: 'Campinas',
                      types: ['administrative_area_level_2', 'political'],
                    },
                  ],
                },
              ],
            }),
          };
        }
        nominatimCalls += 1;
        return { ok: false, status: 500, json: async () => ({}) };
      },
    });

    const first = await geocoder.geocodeOne({
      alunoId: 'al_rooftop',
      logradouro: 'Rua Barão de Jaguara',
      numero: '901',
      cidade: 'Campinas',
      cep: '13015-001',
    });

    assert.equal(first.status, 'localizado');
    assert.equal(first.precisao, 'exata');
    assert.equal(first.provedor, 'google_maps');
    assert.equal(first.fromCache, false);
    assert.equal(first.lat, -22.905678);
    assert.equal(first.lng, -47.061234);
    assert.equal(googleCalls, 1);
    assert.equal(nominatimCalls, 0);

    // 2ª chamada ao mesmo endereço deve vir 100% do cache (0 chamadas externas)
    const second = await geocoder.geocodeOne({
      alunoId: 'al_rooftop_2',
      logradouro: 'Rua Barão de Jaguara',
      numero: '901',
      cidade: 'Campinas',
      cep: '13015-001',
    });
    assert.equal(second.status, 'localizado');
    assert.equal(second.fromCache, true);
    assert.equal(second.provedor, 'cache');
    assert.equal(googleCalls, 1);
    assert.equal(nominatimCalls, 0);
    summary.push('[APROVADO] Google ROOFTOP + street_number -> localizado + cache sem reconsulta');
  }

  // 2. Google Maps RANGE_INTERPOLATED + street_number + cidade compatível -> localizado
  {
    const cache = createMemoryCache();
    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-123',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'OK',
          results: [
            {
              geometry: {
                location: { lat: -22.9412, lng: -47.1018 },
                location_type: 'RANGE_INTERPOLATED',
              },
              address_components: [
                { long_name: '450', short_name: '450', types: ['street_number'] },
                {
                  long_name: 'Campinas',
                  short_name: 'Campinas',
                  types: ['administrative_area_level_2'],
                },
              ],
            },
          ],
        }),
      }),
    });

    const out = await geocoder.geocodeOne({
      alunoId: 'al_range',
      logradouro: 'Avenida das Amoreiras',
      numero: '450',
      cidade: 'Campinas',
    });
    assert.equal(out.status, 'localizado');
    assert.equal(out.precisao, 'exata');
    assert.equal(out.provedor, 'google_maps');
    assert.equal(out.lat, -22.9412);
    assert.equal(out.lng, -47.1018);
    summary.push('[APROVADO] Google RANGE_INTERPOLATED + street_number -> localizado');
  }

  // 3. GEOMETRIC_CENTER (portaria de condomínio) -> localizado ('condominio'); APPROXIMATE sem CEP -> pendente
  {
    const cache = createMemoryCache();
    let mode: 'APPROXIMATE' | 'GEOMETRIC_CENTER' = 'APPROXIMATE';

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-123',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'OK',
          results: [
            {
              geometry: {
                location: { lat: -22.912345, lng: -47.06789 },
                location_type: mode,
              },
              address_components: [
                {
                  long_name: 'Campinas',
                  short_name: 'Campinas',
                  types: ['administrative_area_level_2'],
                },
              ],
            },
          ],
        }),
      }),
    });

    const approxOut = await geocoder.geocodeOne({
      alunoId: 'al_approx',
      logradouro: 'Rua Imprecisa',
      numero: '100',
      cidade: 'Campinas',
    });
    assert.equal(approxOut.status, 'pendente');
    assert.equal(approxOut.lat, null);
    assert.equal(approxOut.lng, null);
    assert.equal(approxOut.provedor, 'google_maps');
    assert.equal(cache.store.size, 0, 'APPROXIMATE sem CEP não deve ser gravado como localizado no cache');

    mode = 'GEOMETRIC_CENTER';
    const geomOut = await geocoder.geocodeOne({
      alunoId: 'al_geom',
      logradouro: 'Condomínio Swiss Park Alameda das Palmeiras',
      numero: '100',
      cidade: 'Campinas',
    });
    assert.equal(geomOut.status, 'localizado');
    assert.equal(geomOut.precisao, 'condominio');
    assert.equal(geomOut.lat, -22.912345);
    assert.equal(geomOut.lng, -47.06789);
    assert.equal(cache.store.size, 1, 'GEOMETRIC_CENTER aceito deve ser cacheado como localizado');
    summary.push('[APROVADO] Google GEOMETRIC_CENTER -> localizado (condominio); APPROXIMATE sem CEP -> pendente');
  }

  // 4. RMC vizinha (Valinhos/Hortolândia/Sumaré) com CEP coincidente -> aceita e corrige cidade; cidade distante -> rejeita
  {
    const cache = createMemoryCache();
    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-123',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        if (url.includes('Esportes') || url.includes('13270-000')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'OK',
              results: [
                {
                  geometry: {
                    location: { lat: -22.970111, lng: -46.995222 },
                    location_type: 'ROOFTOP',
                  },
                  address_components: [
                    { long_name: '250', short_name: '250', types: ['street_number'] },
                    {
                      long_name: 'Valinhos',
                      short_name: 'Valinhos',
                      types: ['administrative_area_level_2'],
                    },
                    { long_name: '13270-000', short_name: '13270-000', types: ['postal_code'] },
                  ],
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                geometry: {
                  location: { lat: -23.5505, lng: -46.6333 },
                  location_type: 'ROOFTOP',
                },
                address_components: [
                  { long_name: '1000', short_name: '1000', types: ['street_number'] },
                  {
                    long_name: 'São Paulo',
                    short_name: 'São Paulo',
                    types: ['administrative_area_level_2'],
                  },
                  { long_name: '01310-100', short_name: '01310-100', types: ['postal_code'] },
                ],
              },
            ],
          }),
        };
      },
    });

    const rmcOut = await geocoder.geocodeOne({
      alunoId: 'al_rmc_valinhos',
      logradouro: 'Avenida dos Esportes',
      numero: '250',
      cidade: 'Campinas',
      cep: '13270-000',
    });
    assert.equal(rmcOut.status, 'localizado');
    assert.equal(rmcOut.cidadeCorrigida, 'Valinhos');
    assert.equal(rmcOut.lat, -22.970111);
    assert.equal(rmcOut.lng, -46.995222);

    const wrongCityOut = await geocoder.geocodeOne({
      alunoId: 'al_wrong_city',
      logradouro: 'Avenida Paulista',
      numero: '1000',
      cidade: 'Campinas',
      cep: '13015-001',
    });
    assert.equal(wrongCityOut.status, 'pendente');
    assert.equal(wrongCityOut.lat, null);
    assert.equal(wrongCityOut.lng, null);
    summary.push('[APROVADO] Cidade vizinha RMC + CEP coincidente -> localizado com cidadeCorrigida; cidade fora da RMC -> pendente');
  }

  // 5. Fallback em cascata completo (Endereço completo -> Sem CEP -> CEP+Número -> Logradouro+Cidade -> Somente CEP aproximado)
  {
    const cache = createMemoryCache();
    const queriesCalled: string[] = [];

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-cascade',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        queriesCalled.push(url);
        const parsedUrl = new URL(url);
        const addressParam = parsedUrl.searchParams.get('address') || '';

        // Tentativas 1, 2, 3 e 4 retornam ZERO_RESULTS
        if (addressParam.includes('Rua Inexistente') || addressParam.includes('777')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'ZERO_RESULTS', results: [] }),
          };
        }

        // Tentativa 5 (somente CEP válido de logradouro) retorna centróide aproximado
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                geometry: {
                  location: { lat: -22.9333, lng: -47.0888 },
                  location_type: 'APPROXIMATE',
                },
                address_components: [
                  {
                    long_name: 'Hortolândia',
                    short_name: 'Hortolândia',
                    types: ['administrative_area_level_2'],
                  },
                  { long_name: '13184-440', short_name: '13184-440', types: ['postal_code'] },
                ],
              },
            ],
          }),
        };
      },
    });

    const cascadeRes = await geocoder.geocodeOne({
      alunoId: 'al_cascade',
      logradouro: 'Rua Inexistente No Mapa',
      numero: '777',
      cidade: 'Campinas',
      cep: '13184-440',
    });

    assert.equal(queriesCalled.length, 5, 'Deve executar todas as 5 etapas da cascata quando CEP é válido e etapas 1-4 retornam ZERO_RESULTS');
    assert.equal(cascadeRes.status, 'localizado');
    assert.equal(cascadeRes.precisao, 'aproximada_cep');
    assert.equal(cascadeRes.cidadeCorrigida, 'Hortolândia');
    assert.equal(cascadeRes.lat, -22.9333);
    assert.equal(cascadeRes.lng, -47.0888);
    summary.push('[APROVADO] Fallback em cascata (Endereço -> Sem CEP -> CEP+Número -> Rua -> CEP centróide) localizado como aproximada_cep');
  }

  // 6. Rate limit de 350ms entre chamadas externas em lote
  {
    assert.equal(DEFAULT_GOOGLE_BATCH_INTERVAL_MS, 350);
    const cache = createMemoryCache();
    const timestamps: number[] = [];

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-ratelimit',
      nominatimMinIntervalMs: 5,
      fetchImpl: async () => {
        timestamps.push(Date.now());
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                geometry: {
                  location: { lat: -22.91, lng: -47.06 },
                  location_type: 'ROOFTOP',
                },
                address_components: [
                  { long_name: '10', short_name: '10', types: ['street_number'] },
                  { long_name: 'Campinas', short_name: 'Campinas', types: ['administrative_area_level_2'] },
                ],
              },
            ],
          }),
        };
      },
    });

    await geocoder.geocodeBatch([
      { alunoId: 'rl_1', logradouro: 'Rua Um', numero: '10', cidade: 'Campinas' },
      { alunoId: 'rl_2', logradouro: 'Rua Dois', numero: '10', cidade: 'Campinas' },
    ]);

    assert.equal(timestamps.length, 2);
    const delta = timestamps[1] - timestamps[0];
    assert.ok(delta >= 320, `Esperado intervalo >= 320ms entre chamadas externas (recebido ${delta}ms)`);
    summary.push(`[APROVADO] Rate limit de ${DEFAULT_GOOGLE_BATCH_INTERVAL_MS}ms validado em lote (${delta}ms medido)`);
  }

  // 7. Sem GOOGLE_MAPS_API_KEY ou OVER_QUERY_LIMIT -> fallback automático para Nominatim
  {
    const cacheNoKey = createMemoryCache();
    let nominatimHits = 0;

    const geocoderNoKey = new HybridTransporteGeocoder({
      cache: cacheNoKey,
      googleApiKey: '',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        assert.ok(url.includes('nominatim.openstreetmap.org'));
        nominatimHits += 1;
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              lat: '-22.9101',
              lon: '-47.0702',
              type: 'house',
              addresstype: 'place',
              address: {
                house_number: '220',
                road: 'Rua Conceição',
                city: 'Campinas',
              },
            },
          ],
        };
      },
    });

    const noKeyRes = await geocoderNoKey.geocodeOne({
      alunoId: 'al_nokey',
      logradouro: 'Rua Conceição',
      numero: '220',
      cidade: 'Campinas',
    });
    assert.equal(noKeyRes.status, 'localizado');
    assert.equal(noKeyRes.provedor, 'nominatim');
    assert.equal(nominatimHits, 1);

    // Com chave configurada, mas Google retorna OVER_QUERY_LIMIT -> cai para Nominatim e ativa cooldown
    const cacheQuota = createMemoryCache();
    let googleQuotaCalls = 0;
    let nominatimQuotaFallbackCalls = 0;

    const geocoderQuota = new HybridTransporteGeocoder({
      cache: cacheQuota,
      googleApiKey: 'test-server-key-quota',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        if (url.startsWith('https://maps.googleapis.com/')) {
          googleQuotaCalls += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              status: 'OVER_QUERY_LIMIT',
              error_message: 'Quota exceeded',
            }),
          };
        }
        nominatimQuotaFallbackCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              lat: '-22.9201',
              lon: '-47.0802',
              type: 'house',
              addresstype: 'place',
              address: {
                house_number: '330',
                road: 'Rua Sacramento',
                city: 'Campinas',
              },
            },
          ],
        };
      },
    });

    const quotaRes = await geocoderQuota.geocodeOne({
      alunoId: 'al_quota',
      logradouro: 'Rua Sacramento',
      numero: '330',
      cidade: 'Campinas',
    });
    assert.equal(quotaRes.status, 'localizado');
    assert.equal(quotaRes.provedor, 'nominatim');
    assert.equal(googleQuotaCalls, 1);
    assert.equal(nominatimQuotaFallbackCalls, 1);

    const quotaRes2 = await geocoderQuota.geocodeOne({
      alunoId: 'al_quota_2',
      logradouro: 'Rua Irmã Serafina',
      numero: '440',
      cidade: 'Campinas',
    });
    assert.equal(quotaRes2.provedor, 'nominatim');
    assert.equal(googleQuotaCalls, 1, 'Durante cooldown de cota não deve tentar Google novamente');
    assert.equal(nominatimQuotaFallbackCalls, 2);

    summary.push('[APROVADO] Sem chave e OVER_QUERY_LIMIT -> fallback automático para Nominatim + cooldown');
  }

  // 8. Normalização pré-consulta (zero à esquerda, número duplicado no logradouro, CEP de condomínio/genérico ignorado)
  {
    assert.equal(normalizeNumeroResidencia('04'), '4');
    assert.equal(normalizeNumeroResidencia('0012A'), '12A');
    assert.equal(
      stripDuplicatedNumberFromLogradouro('Rua Descampado 245', '245'),
      'Rua Descampado'
    );
    assert.equal(
      stripDuplicatedNumberFromLogradouro('Rua Descampado, nº 04', '04'),
      'Rua Descampado'
    );
    assert.equal(isValidStreetCep('13098-901'), false);
    assert.equal(isValidStreetCep('13098-999'), false);
    assert.equal(isValidStreetCep('13100-000'), false);
    assert.equal(isValidStreetCep('13000-001'), false);
    assert.equal(isValidStreetCep('13100-001'), false);
    assert.equal(isValidStreetCep('13015-001'), true);

    const cache = createMemoryCache();
    const sentQueries: Array<{ address: string; components: string }> = [];

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-norm',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        sentQueries.push({
          address: parsed.searchParams.get('address') || '',
          components: parsed.searchParams.get('components') || '',
        });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                geometry: {
                  location: { lat: -22.9111, lng: -47.0555 },
                  location_type: 'ROOFTOP',
                },
                address_components: [
                  { long_name: '245', short_name: '245', types: ['street_number'] },
                  { long_name: 'Campinas', short_name: 'Campinas', types: ['administrative_area_level_2'] },
                ],
              },
            ],
          }),
        };
      },
    });

    const dupNumRes = await geocoder.geocodeOne({
      alunoId: 'al_dup_num',
      logradouro: 'Rua Descampado 245',
      numero: '245',
      complemento: 'Casa 04',
      bairro: 'Jardim Guarani',
      cidade: 'Campinas',
      cep: '13098-901',
    });

    assert.equal(dupNumRes.status, 'localizado');
    assert.equal(sentQueries.length, 1);
    assert.equal(
      sentQueries[0].address,
      'Rua Descampado, 245, Jardim Guarani, Campinas, SP, Brasil'
    );
    assert.equal(sentQueries[0].components, 'country:BR');
    assert.ok(!sentQueries[0].address.includes('13098-901'));
    assert.ok(!sentQueries[0].address.includes('245, 245'));

    const zeroLeftRes = await geocoder.geocodeOne({
      alunoId: 'al_zero_left',
      logradouro: 'Rua dos Lírios',
      numero: '04',
      bairro: 'Vila Nova',
      cidade: 'Campinas',
      cep: '13000-001',
    });
    assert.equal(zeroLeftRes.status, 'localizado');
    assert.equal(
      sentQueries[1].address,
      'Rua dos Lírios, 4, Vila Nova, Campinas, SP, Brasil'
    );
    summary.push('[APROVADO] Normalização: "04"->"4", número duplicado removido e CEP -90x/000/13000-001 ignorado');
  }

  // 9. Tentativa 2 intermediária (Logradouro + Número + Bairro + Cidade + SP sem CEP) resgata falha de CEP na Tentativa 1
  {
    const cache = createMemoryCache();
    const addresses: string[] = [];

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-step2',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        const addr = parsed.searchParams.get('address') || '';
        const comp = parsed.searchParams.get('components') || '';
        addresses.push(addr);

        if (comp.includes('postal_code:')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'ZERO_RESULTS', results: [] }),
          };
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                geometry: {
                  location: { lat: -22.8981, lng: -47.0615 },
                  location_type: 'ROOFTOP',
                },
                address_components: [
                  { long_name: '120', short_name: '120', types: ['street_number'] },
                  { long_name: 'Campinas', short_name: 'Campinas', types: ['administrative_area_level_2'] },
                ],
              },
            ],
          }),
        };
      },
    });

    const step2Res = await geocoder.geocodeOne({
      alunoId: 'al_step2',
      logradouro: 'Rua Paula Bueno',
      numero: '120',
      complemento: 'Bloco B Apto 42',
      bairro: 'Taquaral',
      cidade: 'Campinas',
      cep: '13076-240',
    });

    assert.equal(step2Res.status, 'localizado');
    assert.equal(step2Res.precisao, 'exata');
    assert.equal(addresses.length, 2);
    assert.ok(addresses[0].includes('CEP 13076-240'));
    assert.equal(addresses[1], 'Rua Paula Bueno, 120, Taquaral, Campinas, SP, Brasil');
    summary.push('[APROVADO] Tentativa 2 intermediária (sem CEP e complemento) resgatou endereço após falha da Tentativa 1');
  }

  // 10. Tentativa 4 (centróide da rua -> aproximada_rua) localiza ruas conhecidas sem número ou sem match de número
  {
    const cache = createMemoryCache();
    const addresses: string[] = [];

    const geocoder = new HybridTransporteGeocoder({
      cache,
      googleApiKey: 'test-server-key-street-centroid',
      googleMinIntervalMs: 5,
      nominatimMinIntervalMs: 5,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        const addr = parsed.searchParams.get('address') || '';
        addresses.push(addr);

        // Tentativa com número falha; consulta somente por logradouro + bairro + cidade + SP retorna centróide de rota
        if (addr.includes('9999')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: 'ZERO_RESULTS', results: [] }),
          };
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            results: [
              {
                types: ['route'],
                geometry: {
                  location: { lat: -22.887766, lng: -47.054321 },
                  location_type: 'GEOMETRIC_CENTER',
                },
                address_components: [
                  { long_name: 'Rua Coelho Neto', short_name: 'R. Coelho Neto', types: ['route'] },
                  { long_name: 'Campinas', short_name: 'Campinas', types: ['administrative_area_level_2'] },
                ],
              },
            ],
          }),
        };
      },
    });

    const streetRes = await geocoder.geocodeOne({
      alunoId: 'al_coelho_neto',
      logradouro: 'Rua Coelho Neto',
      numero: '9999',
      bairro: 'Vila Itapura',
      cidade: 'Campinas',
      cep: '13000-001',
    });

    assert.equal(streetRes.status, 'localizado');
    assert.equal(streetRes.precisao, 'aproximada_rua');
    assert.equal(streetRes.lat, -22.887766);
    assert.equal(streetRes.lng, -47.054321);
    assert.equal(addresses.length, 2);
    assert.equal(addresses[1], 'Rua Coelho Neto, Vila Itapura, Campinas, SP, Brasil');
    summary.push('[APROVADO] Tentativa 4 (Logradouro + Bairro + Cidade + SP) localizado como aproximada_rua');
  }

  console.log('\n=== TESTES UNITÁRIOS: HYBRID TRANSPORTE GEOCODER ===');
  summary.forEach((line) => console.log(line));
}

runHybridGeocoderTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('FALHA NO TESTE DO GEOCODER HÍBRIDO:', err);
    process.exit(1);
  });
