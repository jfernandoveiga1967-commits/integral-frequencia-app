import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  AdvancedMarkerProps,
  InfoWindow,
  Map as GoogleMap,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Loader2, Route } from 'lucide-react';
import { TransporteRota, TransporteRotaParada } from '../types';

export interface TransporteGoogleMapProps {
  apiKey: string;
  rotas: TransporteRota[];
  selectedVeiculoId: string;
  escola: {
    lat: number | null;
    lng: number | null;
    endereco?: string;
  };
  onSelectVeiculo?: (veiculoId: string) => void;
  onAuthFailure?: (reason: string) => void;
  onQuotaExceeded?: () => void;
}

const DEFAULT_CENTER: google.maps.LatLngLiteral = {
  lat: -22.941382,
  lng: -47.10197,
};

const MAX_INTERMEDIATES_PER_REQUEST = 25;

// Cache em memória da sessão por veiculoId + assinatura ordenada de paradas + escola
const routeGeometryMemoryCache: Record<string, google.maps.LatLngLiteral[]> = {};

let globalGmpMonitorInstalled = false;

function installGmpRuntimeMonitor(): void {
  if (globalGmpMonitorInstalled || typeof window === 'undefined') return;
  globalGmpMonitorInstalled = true;

  const previousGmAuthFailure = (
    window as Window & { gm_authFailure?: () => void }
  ).gm_authFailure;

  (window as Window & { gm_authFailure?: () => void }).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    window.dispatchEvent(
      new CustomEvent('gmp-auth-failure', {
        detail: {
          reason:
            'Falha de autenticação ou autorização na chave do Google Maps Platform.',
        },
      })
    );
    if (typeof previousGmAuthFailure === 'function') {
      previousGmAuthFailure();
    }
  };

  const origError = console.error;
  console.error = (...args: unknown[]) => {
    origError.apply(console, args);
    const msg = args
      .map((a) => {
        if (a instanceof Error) return a.message;
        return String(a ?? '');
      })
      .join(' ');

    if (msg.includes('OverQuotaMapError') || msg.includes('QuotaExceededError')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }

    if (
      msg.includes('InvalidKeyMapError') ||
      msg.includes('RefererNotAllowedMapError') ||
      msg.includes('ApiNotActivatedMapError') ||
      msg.includes('ApiProjectMapError')
    ) {
      window.dispatchEvent(
        new CustomEvent('gmp-auth-failure', {
          detail: {
            reason: `Google Maps indisponível neste domínio (${msg.slice(0, 120)}).`,
          },
        })
      );
    }
  };
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lng === 'number' &&
    Number.isFinite(lng)
  );
}

function extractLatLngLiteral(pt: unknown): google.maps.LatLngLiteral | null {
  if (!pt || typeof pt !== 'object') return null;
  const candidate = pt as {
    lat?: number | (() => number);
    lng?: number | (() => number);
  };
  const lat =
    typeof candidate.lat === 'function' ? candidate.lat() : candidate.lat;
  const lng =
    typeof candidate.lng === 'function' ? candidate.lng() : candidate.lng;
  if (isValidCoord(lat, lng)) {
    return { lat: lat as number, lng: lng as number };
  }
  return null;
}

function formatOriginLabel(origem: TransporteRotaParada['origemCoordenada']): string {
  if (origem === 'ida') return 'Endereço de Ida';
  if (origem === 'volta') return 'Endereço de Volta';
  return 'Endereço Principal';
}

function buildOrderedWaypoints(
  rota: TransporteRota,
  escola: { lat: number | null; lng: number | null }
): google.maps.LatLngLiteral[] {
  const hasSchool = isValidCoord(escola.lat, escola.lng);
  const pts: google.maps.LatLngLiteral[] = [];

  if (rota.sentido === 'volta' && hasSchool) {
    pts.push({ lat: escola.lat!, lng: escola.lng! });
  }
  rota.paradas.forEach((p) => {
    if (isValidCoord(p.lat, p.lng)) {
      pts.push({ lat: p.lat, lng: p.lng });
    }
  });
  if (rota.sentido === 'ida' && hasSchool) {
    pts.push({ lat: escola.lat!, lng: escola.lng! });
  }
  return pts;
}

function buildRouteCacheKey(
  rota: TransporteRota,
  waypoints: google.maps.LatLngLiteral[]
): string {
  const sig = waypoints
    .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
    .join(';');
  return `${rota.veiculoId}:${rota.sentido}:${sig}`;
}

function isQuotaError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err ?? '');
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('429') ||
    text.toLowerCase().includes('quota')
  );
}

function isAuthError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err ?? '');
  return (
    text.includes('REQUEST_DENIED') ||
    text.includes('API_KEY') ||
    text.includes('PERMISSION_DENIED') ||
    text.includes('403')
  );
}

interface AdvancedMarkerWithRefProps extends AdvancedMarkerProps {
  onMarkerClick: (marker: google.maps.marker.AdvancedMarkerElement) => void;
}

const AdvancedMarkerWithRef: React.FC<AdvancedMarkerWithRefProps> = ({
  children,
  onMarkerClick,
  ...markerProps
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  return (
    <AdvancedMarker
      ref={markerRef}
      onClick={() => {
        if (marker) {
          onMarkerClick(marker);
        }
      }}
      {...markerProps}
    >
      {children}
    </AdvancedMarker>
  );
};

type ActiveInfoWindowState =
  | {
      kind: 'escola';
      key: string;
      anchor: google.maps.marker.AdvancedMarkerElement;
    }
  | {
      kind: 'parada';
      key: string;
      anchor: google.maps.marker.AdvancedMarkerElement;
      rota: TransporteRota;
      parada: TransporteRotaParada;
    }
  | null;

interface GoogleMapInnerProps {
  rotas: TransporteRota[];
  visibleRotas: TransporteRota[];
  selectedVeiculoId: string;
  escola: {
    lat: number | null;
    lng: number | null;
    endereco?: string;
  };
  onSelectVeiculo?: (veiculoId: string) => void;
  onAuthFailure?: (reason: string) => void;
  onQuotaExceeded?: () => void;
  onRouteTracingStatusChange: (loading: boolean, viaRoad: boolean) => void;
}

const GoogleMapInner: React.FC<GoogleMapInnerProps> = ({
  visibleRotas,
  selectedVeiculoId,
  escola,
  onSelectVeiculo,
  onAuthFailure,
  onQuotaExceeded,
  onRouteTracingStatusChange,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const apiStatus = useApiLoadingStatus();

  const [activeInfo, setActiveInfo] = useState<ActiveInfoWindowState>(null);

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastBoundsSigRef = useRef<string>('');
  const lastFetchedRouteKeyRef = useRef<string | null>(null);
  const inFlightRouteRef = useRef<{
    key: string;
    promise: Promise<google.maps.LatLngLiteral[] | null>;
  } | null>(null);

  const onSelectVeiculoRef = useRef(onSelectVeiculo);
  const onAuthFailureRef = useRef(onAuthFailure);
  const onQuotaExceededRef = useRef(onQuotaExceeded);
  const onRouteTracingStatusChangeRef = useRef(onRouteTracingStatusChange);

  useEffect(() => {
    onSelectVeiculoRef.current = onSelectVeiculo;
    onAuthFailureRef.current = onAuthFailure;
    onQuotaExceededRef.current = onQuotaExceeded;
    onRouteTracingStatusChangeRef.current = onRouteTracingStatusChange;
  });

  useEffect(() => {
    if (
      apiStatus === APILoadingStatus.AUTH_FAILURE ||
      apiStatus === APILoadingStatus.FAILED
    ) {
      onAuthFailureRef.current?.(
        'Não foi possível carregar o Google Maps JavaScript SDK.'
      );
    }
  }, [apiStatus]);

  const hasSchool = isValidCoord(escola.lat, escola.lng);

  // Calcular deslocamentos leves para irmãos/condomínios na mesma coordenada
  const markerPositions = useMemo(() => {
    const coordOccurrences: Record<string, number> = {};
    const items: Array<{
      key: string;
      rota: TransporteRota;
      parada: TransporteRotaParada;
      position: google.maps.LatLngLiteral;
    }> = [];

    visibleRotas.forEach((rota) => {
      rota.paradas.forEach((parada) => {
        if (!isValidCoord(parada.lat, parada.lng)) return;

        const spotKey = `${parada.lat.toFixed(4)},${parada.lng.toFixed(4)}`;
        const countAtSpot = coordOccurrences[spotKey] || 0;
        coordOccurrences[spotKey] = countAtSpot + 1;

        let displayLat = parada.lat;
        let displayLng = parada.lng;
        if (countAtSpot > 0) {
          const angle = (countAtSpot * 2.1) % (Math.PI * 2);
          const offset = 0.00011 * (1 + Math.floor(countAtSpot / 6));
          displayLat += Math.sin(angle) * offset;
          displayLng += Math.cos(angle) * offset;
        }

        items.push({
          key: `${rota.id}:${parada.alunoId}:${parada.ordem}`,
          rota,
          parada,
          position: { lat: displayLat, lng: displayLng },
        });
      });
    });

    return items;
  }, [visibleRotas]);

  // Fechar InfoWindow se a parada deixar de existir no filtro atual
  useEffect(() => {
    if (!activeInfo) return;
    if (activeInfo.kind === 'escola' && !hasSchool) {
      setActiveInfo(null);
      return;
    }
    if (
      activeInfo.kind === 'parada' &&
      !markerPositions.some((m) => m.key === activeInfo.key)
    ) {
      setActiveInfo(null);
    }
  }, [activeInfo, hasSchool, markerPositions]);

  // Ajustar enquadramento da câmera ao mudar filtro ou rota
  const boundsSignature = useMemo(() => {
    const pts = markerPositions.map(
      (m) => `${m.position.lat.toFixed(5)},${m.position.lng.toFixed(5)}`
    );
    const schoolSig = hasSchool
      ? `${escola.lat!.toFixed(5)},${escola.lng!.toFixed(5)}`
      : 'no-school';
    return `${selectedVeiculoId}|${schoolSig}|${pts.join(';')}`;
  }, [markerPositions, selectedVeiculoId, hasSchool, escola.lat, escola.lng]);

  useEffect(() => {
    if (!map) return;
    if (lastBoundsSigRef.current === boundsSignature) return;
    lastBoundsSigRef.current = boundsSignature;

    const allPoints: google.maps.LatLngLiteral[] = [];
    if (hasSchool) {
      allPoints.push({ lat: escola.lat!, lng: escola.lng! });
    }
    markerPositions.forEach((m) => allPoints.push(m.position));

    if (allPoints.length === 0) {
      map.setCenter(DEFAULT_CENTER);
      map.setZoom(12);
      return;
    }

    if (allPoints.length === 1) {
      map.setCenter(allPoints[0]);
      map.setZoom(14);
      return;
    }

    const bounds = new google.maps.LatLngBounds();
    allPoints.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, 44);
  }, [map, boundsSignature, hasSchool, escola.lat, escola.lng, markerPositions]);

  const clearPolylines = useCallback(() => {
    polylinesRef.current.forEach((poly) => poly.setMap(null));
    polylinesRef.current = [];
  }, []);

  // Limpar polylines ao desmontar
  useEffect(() => {
    return () => {
      clearPolylines();
    };
  }, [clearPolylines]);

  const singleSelectedRota = useMemo(() => {
    if (selectedVeiculoId === 'todos') return null;
    return visibleRotas.find((r) => r.veiculoId === selectedVeiculoId) || null;
  }, [visibleRotas, selectedVeiculoId]);

  const singleWaypoints = useMemo(() => {
    if (!singleSelectedRota) return [];
    return buildOrderedWaypoints(singleSelectedRota, escola);
  }, [singleSelectedRota, escola.lat, escola.lng]);

  const singleRouteCacheKey = useMemo(() => {
    if (!singleSelectedRota || singleWaypoints.length < 2) return '';
    return buildRouteCacheKey(singleSelectedRota, singleWaypoints);
  }, [singleSelectedRota, singleWaypoints]);

  const multiRouteSignature = useMemo(() => {
    if (selectedVeiculoId !== 'todos') return '';
    return visibleRotas
      .map((r) => {
        const wps = buildOrderedWaypoints(r, escola);
        return `${r.id}:${r.corHex}:${wps
          .map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`)
          .join(';')}`;
      })
      .join('|');
  }, [selectedVeiculoId, visibleRotas, escola.lat, escola.lng]);

  // Renderizar polylines:
  // - "Todos os veículos": linhas leves diretas pelos pontos sem disparar chamadas em lote à Routes API
  // - Veículo único selecionado: traçado real pelas ruas via Route.computeRoutes (com cache em memória)
  useEffect(() => {
    if (!map) return;

    const drawPath = (
      path: google.maps.LatLngLiteral[],
      color: string,
      weight: number,
      opacity: number,
      veiculoIdToSelect?: string
    ) => {
      if (path.length < 2) return;
      const polyline = new google.maps.Polyline({
        path,
        strokeColor: color || '#2563EB',
        strokeWeight: weight,
        strokeOpacity: opacity,
        geodesic: false,
        clickable: Boolean(veiculoIdToSelect),
        map,
      });
      if (veiculoIdToSelect) {
        polyline.addListener('click', () => {
          onSelectVeiculoRef.current?.(veiculoIdToSelect);
        });
      }
      polylinesRef.current.push(polyline);
    };

    if (selectedVeiculoId === 'todos') {
      clearPolylines();
      onRouteTracingStatusChangeRef.current(false, false);
      visibleRotas.forEach((rota) => {
        const wps = buildOrderedWaypoints(rota, escola);
        const cacheKey = buildRouteCacheKey(rota, wps);
        const cached = routeGeometryMemoryCache[cacheKey];
        drawPath(
          cached && cached.length >= 2 ? cached : wps,
          rota.corHex || '#2563EB',
          4,
          0.8,
          rota.veiculoId
        );
      });
      return;
    }

    if (!singleSelectedRota || singleWaypoints.length < 2 || !singleRouteCacheKey) {
      clearPolylines();
      onRouteTracingStatusChangeRef.current(false, false);
      return;
    }

    // Se já estiver em cache em memória, desenha imediatamente sem nova requisição
    const cachedPath = routeGeometryMemoryCache[singleRouteCacheKey];
    if (cachedPath && cachedPath.length >= 2) {
      clearPolylines();
      drawPath(cachedPath, singleSelectedRota.corHex || '#2563EB', 5, 0.95);
      onRouteTracingStatusChangeRef.current(false, true);
      return;
    }

    // Desenha fallback imediato enquanto carrega ou caso routesLib não esteja disponível
    clearPolylines();
    drawPath(singleWaypoints, singleSelectedRota.corHex || '#2563EB', 4, 0.65);

    if (!routesLib) {
      onRouteTracingStatusChangeRef.current(false, false);
      return;
    }

    // Se esta chave já falhou/foi tentada recentemente sem retry automático
    if (lastFetchedRouteKeyRef.current === singleRouteCacheKey) {
      onRouteTracingStatusChangeRef.current(false, false);
      return;
    }

    let cancelled = false;
    let activePromise: Promise<google.maps.LatLngLiteral[] | null>;

    if (inFlightRouteRef.current?.key === singleRouteCacheKey) {
      activePromise = inFlightRouteRef.current.promise;
    } else {
      const computeChunkedRoutePath = async (): Promise<
        google.maps.LatLngLiteral[] | null
      > => {
        const fullPath: google.maps.LatLngLiteral[] = [];
        // Cada chamada suporta origin + até 25 intermediates + destination = 27 pontos
        const maxChunkPoints = MAX_INTERMEDIATES_PER_REQUEST + 2;

        for (
          let start = 0;
          start < singleWaypoints.length - 1;
          start += maxChunkPoints - 1
        ) {
          const chunk = singleWaypoints.slice(start, start + maxChunkPoints);
          if (chunk.length < 2) break;

          const origin = chunk[0];
          const destination = chunk[chunk.length - 1];
          const intermediates = chunk
            .slice(1, -1)
            .map((location) => ({ location }));

          const request: google.maps.routes.ComputeRoutesRequest = {
            origin,
            destination,
            ...(intermediates.length > 0 ? { intermediates } : {}),
            travelMode: 'DRIVING',
            fields: ['path'],
          };

          const { routes } = await routesLib.Route.computeRoutes(request);
          const primaryRoute = routes?.[0];
          if (primaryRoute?.path && primaryRoute.path.length > 0) {
            primaryRoute.path.forEach((pt, idx) => {
              const lit = extractLatLngLiteral(pt);
              if (!lit) return;
              if (fullPath.length > 0 && idx === 0) return;
              fullPath.push(lit);
            });
          } else {
            chunk.forEach((pt, idx) => {
              if (fullPath.length > 0 && idx === 0) return;
              fullPath.push(pt);
            });
          }
        }

        return fullPath.length >= 2 ? fullPath : null;
      };

      activePromise = computeChunkedRoutePath();
      inFlightRouteRef.current = {
        key: singleRouteCacheKey,
        promise: activePromise,
      };
    }

    onRouteTracingStatusChangeRef.current(true, false);

    activePromise
      .then((resolvedPath) => {
        if (cancelled) return;
        if (inFlightRouteRef.current?.key === singleRouteCacheKey) {
          inFlightRouteRef.current = null;
        }
        lastFetchedRouteKeyRef.current = singleRouteCacheKey;
        onRouteTracingStatusChangeRef.current(false, Boolean(resolvedPath));

        if (resolvedPath && resolvedPath.length >= 2) {
          routeGeometryMemoryCache[singleRouteCacheKey] = resolvedPath;
          clearPolylines();
          drawPath(
            resolvedPath,
            singleSelectedRota.corHex || '#2563EB',
            5,
            0.95
          );
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRouteRef.current?.key === singleRouteCacheKey) {
          inFlightRouteRef.current = null;
        }
        lastFetchedRouteKeyRef.current = singleRouteCacheKey;
        onRouteTracingStatusChangeRef.current(false, false);

        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          onQuotaExceededRef.current?.();
        } else if (isAuthError(err)) {
          onAuthFailureRef.current?.(
            'A API de Rotas do Google Maps rejeitou a autorização da chave.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    map,
    routesLib,
    selectedVeiculoId,
    singleRouteCacheKey,
    multiRouteSignature,
    clearPolylines,
  ]);

  return (
    <>
      {/* Pino da Escola */}
      {hasSchool && (
        <AdvancedMarkerWithRef
          position={{ lat: escola.lat!, lng: escola.lng! }}
          zIndex={900}
          title="Ponto Base — Escola"
          onMarkerClick={(marker) =>
            setActiveInfo({
              kind: 'escola',
              key: 'escola',
              anchor: marker,
            })
          }
        >
          <div className="relative flex flex-col items-center cursor-pointer select-none">
            <span className="mb-0.5 px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold shadow">
              Escola
            </span>
            <svg
              width="28"
              height="34"
              viewBox="0 0 28 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M14 0C6.268 0 0 6.268 0 14C0 24.5 14 36 14 36C14 36 28 24.5 28 14C28 6.268 21.732 0 14 0Z"
                fill="#0F172A"
              />
              <circle cx="14" cy="14" r="6" fill="#FBBF24" />
            </svg>
          </div>
        </AdvancedMarkerWithRef>
      )}

      {/* Pinos numerados das paradas */}
      {markerPositions.map(({ key, rota, parada, position }) => {
        const isHighlighted = selectedVeiculoId === rota.veiculoId;
        const size = isHighlighted ? 28 : 24;
        const fontSize = isHighlighted ? 12 : 11;

        return (
          <AdvancedMarkerWithRef
            key={key}
            position={position}
            zIndex={(isHighlighted ? 500 : 200) + parada.ordem}
            anchorLeft="-50%"
            anchorTop="-50%"
            title={`${rota.veiculoIdentificacao}${rota.veiculoPlaca ? ` (${rota.veiculoPlaca})` : ''} — Parada #${parada.ordem}: ${parada.alunoNome}`}
            onMarkerClick={(marker) =>
              setActiveInfo({
                kind: 'parada',
                key,
                anchor: marker,
                rota,
                parada,
              })
            }
          >
            <div
              style={{
                width: `${size}px`,
                height: `${size}px`,
                borderRadius: '9999px',
                backgroundColor: rota.corHex || '#2563EB',
                color: '#FFFFFF',
                border: '2.5px solid #FFFFFF',
                boxShadow: '0 2px 6px rgba(15,23,42,0.38)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: `${fontSize}px`,
                fontWeight: 800,
                lineHeight: 1,
                cursor: 'pointer',
              }}
            >
              {parada.ordem}
            </div>
          </AdvancedMarkerWithRef>
        );
      })}

      {/* InfoWindow de detalhe ao clicar em Escola ou Parada */}
      {activeInfo && (
        <InfoWindow
          anchor={activeInfo.anchor}
          maxWidth={290}
          onCloseClick={() => setActiveInfo(null)}
        >
          {activeInfo.kind === 'escola' ? (
            <div className="text-xs leading-relaxed min-w-[190px] text-slate-800 pr-2">
              <div className="font-bold text-slate-900">Ponto Base — Escola</div>
              <div className="text-slate-600 mt-0.5">
                {escola.endereco || 'Localização configurada'}
              </div>
            </div>
          ) : (
            <div className="text-xs leading-relaxed min-w-[220px] text-slate-800 pr-2">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                  <span
                    className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                    style={{ backgroundColor: activeInfo.rota.corHex }}
                  />
                  {activeInfo.rota.veiculoIdentificacao}
                  {activeInfo.rota.veiculoPlaca
                    ? ` · ${activeInfo.rota.veiculoPlaca}`
                    : ''}
                </span>
                <span className="font-mono font-bold text-slate-700">
                  Parada #{activeInfo.parada.ordem} ·{' '}
                  {activeInfo.parada.horarioPrevisto}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 mb-1">
                Motorista: {activeInfo.rota.condutorNome || 'Não informado'} · Cap.{' '}
                {activeInfo.rota.totalAlunos}/{activeInfo.rota.veiculoCapacidade} lug.
              </div>
              <div className="font-bold text-slate-900">
                {activeInfo.parada.alunoNome}
              </div>
              <div className="text-[11px] text-slate-600 mb-1">
                Turma: {activeInfo.parada.turma} ·{' '}
                {formatOriginLabel(activeInfo.parada.origemCoordenada)}
              </div>
              <div className="text-[11px] text-slate-700">
                {activeInfo.parada.enderecoTexto}
              </div>
              {(activeInfo.parada.responsavelNome ||
                activeInfo.parada.responsavelTelefone) && (
                <div className="text-[11px] text-slate-600 mt-1 pt-1 border-t border-slate-100">
                  <span className="font-semibold">Responsável:</span>{' '}
                  {[
                    activeInfo.parada.responsavelNome,
                    activeInfo.parada.responsavelTelefone,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              )}
              <div className="text-[11px] text-slate-500 mt-1">
                Trecho anterior:{' '}
                {activeInfo.parada.distanciaAnteriorKm.toFixed(2)} km
              </div>
            </div>
          )}
        </InfoWindow>
      )}
    </>
  );
};

export const TransporteGoogleMap: React.FC<TransporteGoogleMapProps> = ({
  apiKey,
  rotas,
  selectedVeiculoId,
  escola,
  onSelectVeiculo,
  onAuthFailure,
  onQuotaExceeded,
}) => {
  const [isTracingRoad, setIsTracingRoad] = useState(false);
  const [isRoadTraced, setIsRoadTraced] = useState(false);

  useEffect(() => {
    installGmpRuntimeMonitor();
  }, []);

  const visibleRotas = useMemo(() => {
    if (selectedVeiculoId === 'todos') return rotas;
    return rotas.filter((r) => r.veiculoId === selectedVeiculoId);
  }, [rotas, selectedVeiculoId]);

  const initialCenter = useMemo<google.maps.LatLngLiteral>(() => {
    if (isValidCoord(escola.lat, escola.lng)) {
      return { lat: escola.lat!, lng: escola.lng! };
    }
    return DEFAULT_CENTER;
  }, [escola.lat, escola.lng]);

  const handleTracingStatus = useCallback(
    (loading: boolean, viaRoad: boolean) => {
      setIsTracingRoad(loading);
      setIsRoadTraced(viaRoad);
    },
    []
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="relative h-[400px] sm:h-[460px] w-full bg-slate-100">
        <APIProvider
          apiKey={apiKey}
          language="pt-BR"
          region="BR"
          libraries={['marker', 'routes']}
          onError={() => {
            onAuthFailure?.(
              'Falha ao inicializar a Google Maps JavaScript API.'
            );
          }}
        >
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={initialCenter}
            defaultZoom={13}
            gestureHandling="greedy"
            mapTypeControl={true}
            streetViewControl={true}
            zoomControl={true}
            fullscreenControl={true}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            className="w-full h-full"
            style={{ width: '100%', height: '100%' }}
          >
            <GoogleMapInner
              rotas={rotas}
              visibleRotas={visibleRotas}
              selectedVeiculoId={selectedVeiculoId}
              escola={escola}
              onSelectVeiculo={onSelectVeiculo}
              onAuthFailure={onAuthFailure}
              onQuotaExceeded={onQuotaExceeded}
              onRouteTracingStatusChange={handleTracingStatus}
            />
          </GoogleMap>
        </APIProvider>

        {/* Indicador sutil de traçado viário quando 1 veículo está selecionado */}
        {selectedVeiculoId !== 'todos' && (isTracingRoad || isRoadTraced) && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow border border-slate-200">
            {isTracingRoad ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                <span>Traçando trajeto real pelas ruas...</span>
              </>
            ) : (
              <>
                <Route className="w-3.5 h-3.5 text-emerald-600" />
                <span>Traçado viário Google Maps ativo</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Legenda compacta por veículo */}
      <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
          <span className="w-3 h-3 rounded-full bg-slate-900 border-2 border-amber-400 inline-block" />
          <span>Escola</span>
        </div>

        {rotas.map((rota) => {
          const isSelected =
            selectedVeiculoId === 'todos' ||
            selectedVeiculoId === rota.veiculoId;
          return (
            <button
              key={rota.id}
              type="button"
              onClick={() =>
                onSelectVeiculo?.(
                  selectedVeiculoId === rota.veiculoId ? 'todos' : rota.veiculoId
                )
              }
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-xs transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-white border-slate-300 text-slate-800 font-semibold'
                  : 'bg-transparent border-transparent text-slate-400 hover:text-slate-600'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                style={{ backgroundColor: rota.corHex }}
              />
              <span>
                {rota.veiculoIdentificacao}
                {rota.veiculoPlaca ? ` · ${rota.veiculoPlaca}` : ''}
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({rota.totalAlunos}/{rota.veiculoCapacidade})
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
