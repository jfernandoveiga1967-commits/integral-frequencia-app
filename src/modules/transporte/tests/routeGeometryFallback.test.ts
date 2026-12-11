import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fetchRouteGeometryViaServer,
  getCachedRouteGeometry,
} from '../services/transporteApiService';

test('fetchRouteGeometryViaServer: fallback silencioso em Failed to fetch, HTTP != 200 e cache em sucesso', async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warns: string[] = [];
  console.warn = (...args: unknown[]) => {
    warns.push(args.map((a) => String(a ?? '')).join(' '));
  };

  try {
    // 1) Network failure (TypeError: Failed to fetch)
    const ptsNet = [
      { lat: -22.91, lng: -47.05 },
      { lat: -22.92, lng: -47.06 },
    ];
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    const netFallback = await fetchRouteGeometryViaServer({ points: ptsNet });
    assert.deepEqual(netFallback, [
      [-22.91, -47.05],
      [-22.92, -47.06],
    ]);
    assert.equal(getCachedRouteGeometry(ptsNet), null, 'Falha de rede não deve ser cacheada');

    // 2) HTTP != 200 (ex.: 502)
    const ptsHttp = [
      { lat: -22.93, lng: -47.07 },
      { lat: -22.94, lng: -47.08 },
    ];
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Bad Gateway' }), {
        status: 502,
      })) as typeof fetch;

    const httpFallback = await fetchRouteGeometryViaServer({ points: ptsHttp });
    assert.deepEqual(httpFallback, [
      [-22.93, -47.07],
      [-22.94, -47.08],
    ]);
    assert.equal(getCachedRouteGeometry(ptsHttp), null, 'HTTP != 200 não deve ser cacheado');

    // 3) Sucesso HTTP 200 + cache em memória por assinatura da rota
    const ptsOk = [
      { lat: -22.95, lng: -47.09 },
      { lat: -22.96, lng: -47.1 },
    ];
    const detailedPath: Array<[number, number]> = [
      [-22.95, -47.09],
      [-22.955, -47.095],
      [-22.96, -47.1],
    ];
    let fetchCalls = 0;
    globalThis.fetch = (async (_input, init) => {
      fetchCalls += 1;
      assert.ok(init?.signal instanceof AbortSignal, 'Deve enviar AbortSignal com timeout');
      return new Response(
        JSON.stringify({
          success: true,
          provider: 'google_directions',
          path: detailedPath,
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const first = await fetchRouteGeometryViaServer({ points: ptsOk });
    const second = await fetchRouteGeometryViaServer({ points: ptsOk });
    assert.deepEqual(first, detailedPath);
    assert.deepEqual(second, detailedPath);
    assert.equal(fetchCalls, 1, 'Segunda chamada para mesma assinatura deve usar cache em memória');
    assert.ok(warns.length >= 2, 'Erros devem registrar console.warn discreto');
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  }
});
