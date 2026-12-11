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
const OVERVIEW_STOP_CLUSTER_THRESHOLD = 45;
const OVERVIEW_POLYLINE_DETAIL_LIMIT = 15;
const SPATIAL_GRID_DEG = 0.005;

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

  if ((rota.sentido === 'volta' || rota.sobeDesceAtivo) && hasSchool) {
    pts.push({ lat: escola.lat!, lng: escola.lng! });
  }
  rota.paradas.forEach((p) => {
    if (isValidCoord(p.lat, p.lng)) {
      pts.push({ lat: p.lat, lng: p.lng });
    }
  });
  if ((rota.sentido === 'ida' || rota.sobeDesceAtivo) && hasSchool) {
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
  return `${rota.veiculoId}:${rota.sobeDesceAtivo ? 'sd' : rota.sentido}:${sig}`;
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

interface MarkerRenderEntry {
  key: string;
  rota: TransporteRota;
  position: google.maps.LatLngLiteral;
  label: string;
  title: string;
  zIndex: number;
  size: number;
  fontSize: number;
  isCluster: boolean;
  parada: TransporteRotaParada;
  clusterStops?: TransporteRotaParada[];
}

interface MemoizedStopPinProps {
  entry: MarkerRenderEntry;
  onSelectEntry: (
    entry: MarkerRenderEntry,
    anchor: google.maps.marker.AdvancedMarkerElement
  ) => void;
}

const MemoizedStopPin = React.memo<MemoizedStopPinProps>(
  ({ entry, onSelectEntry }) => {
    const [markerRef, marker] = useAdvancedMarkerRef();

    return (
      <AdvancedMarker
        ref={markerRef}
        position={entry.position}
        zIndex={entry.zIndex}
        anchorLeft="-50%"
        anchorTop="-50%"
        title={entry.title}
        onClick={() => {
          if (marker) {
            onSelectEntry(entry, marker);
          }
        }}
      >
        <div
          style={{
            width: `${entry.size}px`,
            height: `${entry.size}px`,
            borderRadius: '9999px',
            backgroundColor: entry.rota.corHex || '#2563EB',
            color: '#FFFFFF',
            border: entry.isCluster ? '2.5px solid #0F172A' : '2.5px solid #FFFFFF',
            boxShadow: '0 2px 6px rgba(15,23,42,0.38)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace',
            fontSize: `${entry.fontSize}px`,
            fontWeight: 800,
            lineHeight: 1,
            cursor: 'pointer',
          }}
        >
          {entry.label}
        </div>
      </AdvancedMarker>
    );
  },
  (prev, next) =>
    prev.entry.key === next.entry.key &&
    prev.entry.position.lat === next.entry.position.lat &&
    prev.entry.position.lng === next.entry.position.lng &&
    prev.entry.label === next.entry.label &&
    prev.entry.size === next.entry.size &&
    prev.entry.zIndex === next.entry.zIndex &&
    prev.entry.rota.corHex === next.entry.rota.corHex &&
    prev.onSelectEntry === next.onSelectEntry
);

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
      clusterStops?: TransporteRotaParada[];
    }
  | null;

interface GoogleMapInnerProps {
  visibleRotas: TransporteRota[];
  selectedVeiculoId: string;
  escola: {
    lat: number | null;
    lng: number | null;
    endereco?: string;
  };
  useOverviewGrouping: boolean;
  simplifyOverviewPolylines: boolean;
  onSelectVeiculo?: (veiculoId: string) => void;
  onAuthFailure?: (reason: string) => void;
  onQuotaExceeded?: () => void;
  onRouteTracingStatusChange: (loading: boolean, viaRoad: boolean) => void;
}

const GoogleMapInner: React.FC<GoogleMapInnerProps> = React.memo(({
  visibleRotas,
  selectedVeiculoId,
  escola,
  useOverviewGrouping,
  simplifyOverviewPolylines,
  onSelectVeiculo,
  onAuthFailure,
  onQuotaExceeded,
  onRouteTracingStatusChange,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const apiStatus = useApiLoadingStatus();

  const [activeInfo, setActiveInfo] = useState<ActiveInfoWindowState>(null);

  // Pool de polylines por chave de rota para evitar recriação destrutiva
  const polylinesByKeyRef = useRef<
    Map<string, { poly: google.maps.Polyline; sig: string }>
  >(new Map());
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

  // Marcadores: agrupados por região/veículo em "Todos os veículos" (evita 459+ DOM pins)
  // ou paradas numeradas individuais quando um veículo específico está selecionado.
  const markerEntries = useMemo<MarkerRenderEntry[]>(() => {
    const items: MarkerRenderEntry[] = [];

    if (useOverviewGrouping) {
      visibleRotas.forEach((rota) => {
        if (rota.paradas.length === 0) return;
        const clusterBuckets = new Map<
          string,
          { stops: TransporteRotaParada[]; latSum: number; lngSum: number }
        >();

        rota.paradas.forEach((p) => {
          if (!isValidCoord(p.lat, p.lng)) return;
          const gy = Math.round(p.lat / SPATIAL_GRID_DEG);
          const gx = Math.round(p.lng / SPATIAL_GRID_DEG);
          const cellKey = `${rota.id}:${gy}:${gx}`;
          const existing = clusterBuckets.get(cellKey);
          if (existing) {
            existing.stops.push(p);
            existing.latSum += p.lat;
            existing.lngSum += p.lng;
          } else {
            clusterBuckets.set(cellKey, {
              stops: [p],
              latSum: p.lat,
              lngSum: p.lng,
            });
          }
        });

        clusterBuckets.forEach((bucket, cellKey) => {
          const count = bucket.stops.length;
          const isGroup = count > 1;
          const first = bucket.stops[0];
          items.push({
            key: `ov:${cellKey}`,
            rota,
            parada: first,
            clusterStops: isGroup ? bucket.stops : undefined,
            position: {
              lat: bucket.latSum / count,
              lng: bucket.lngSum / count,
            },
            label: isGroup ? String(count) : String(first.ordem),
            title: isGroup
              ? `${rota.veiculoIdentificacao}${
                  rota.veiculoPlaca ? ` (${rota.veiculoPlaca})` : ''
                } — ${count} aluno(s) nesta área`
              : `${rota.veiculoIdentificacao}${
                  rota.veiculoPlaca ? ` (${rota.veiculoPlaca})` : ''
                } — Parada #${first.ordem}: ${first.alunoNome}`,
            zIndex: isGroup ? 320 + count : 200 + first.ordem,
            size: isGroup ? 28 : 22,
            fontSize: isGroup ? 12 : 10,
            isCluster: isGroup,
          });
        });
      });

      return items;
    }

    const coordOccurrences: Record<string, number> = {};
    visibleRotas.forEach((rota) => {
      const isHighlighted = selectedVeiculoId === rota.veiculoId;
      const size = isHighlighted ? 28 : 24;
      const fontSize = isHighlighted ? 12 : 11;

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
          label: String(parada.ordem),
          title: `${rota.veiculoIdentificacao}${
            rota.veiculoPlaca ? ` (${rota.veiculoPlaca})` : ''
          } — Parada #${parada.ordem}: ${parada.alunoNome}`,
          zIndex: (isHighlighted ? 500 : 200) + parada.ordem,
          size,
          fontSize,
          isCluster: false,
        });
      });
    });

    return items;
  }, [visibleRotas, selectedVeiculoId, useOverviewGrouping]);

  const handleSelectEntry = useCallback(
    (
      entry: MarkerRenderEntry,
      anchor: google.maps.marker.AdvancedMarkerElement
    ) => {
      setActiveInfo({
        kind: 'parada',
        key: entry.key,
        anchor,
        rota: entry.rota,
        parada: entry.parada,
        clusterStops: entry.clusterStops,
      });
    },
    []
  );

  // Fechar InfoWindow se a parada deixar de existir no filtro atual
  useEffect(() => {
    if (!activeInfo) return;
    if (activeInfo.kind === 'escola' && !hasSchool) {
      setActiveInfo(null);
      return;
    }
    if (
      activeInfo.kind === 'parada' &&
      !markerEntries.some((m) => m.key === activeInfo.key)
    ) {
      setActiveInfo(null);
    }
  }, [activeInfo, hasSchool, markerEntries]);

  // Ajustar enquadramento da câmera ao mudar filtro ou rota
  const boundsSignature = useMemo(() => {
    const pts = markerEntries.map(
      (m) => `${m.position.lat.toFixed(4)},${m.position.lng.toFixed(4)}`
    );
    const schoolSig = hasSchool
      ? `${escola.lat!.toFixed(5)},${escola.lng!.toFixed(5)}`
      : 'no-school';
    return `${selectedVeiculoId}|${schoolSig}|${pts.join(';')}`;
  }, [markerEntries, selectedVeiculoId, hasSchool, escola.lat, escola.lng]);

  useEffect(() => {
    if (!map) return;
    if (lastBoundsSigRef.current === boundsSignature) return;
    lastBoundsSigRef.current = boundsSignature;

    const allPoints: google.maps.LatLngLiteral[] = [];
    if (hasSchool) {
      allPoints.push({ lat: escola.lat!, lng: escola.lng! });
    }
    markerEntries.forEach((m) => allPoints.push(m.position));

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
  }, [map, boundsSignature, hasSchool, escola.lat, escola.lng, markerEntries]);

  const clearAllPolylines = useCallback(() => {
    polylinesByKeyRef.current.forEach(({ poly }) => poly.setMap(null));
    polylinesByKeyRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearAllPolylines();
    };
  }, [clearAllPolylines]);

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
          .map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
          .join(';')}`;
      })
      .join('|');
  }, [selectedVeiculoId, visibleRotas, escola.lat, escola.lng]);

  // Renderizar polylines reutilizando instâncias e limitando detalhe quando > 15 rotas simultâneas
  useEffect(() => {
    if (!map) return;

    const syncPolylines = (
      specs: Array<{
        key: string;
        path: google.maps.LatLngLiteral[];
        color: string;
        weight: number;
        opacity: number;
        veiculoIdToSelect?: string;
      }>
    ) => {
      const desiredKeys = new Set(specs.map((s) => s.key));
      polylinesByKeyRef.current.forEach((entry, key) => {
        if (!desiredKeys.has(key)) {
          entry.poly.setMap(null);
          polylinesByKeyRef.current.delete(key);
        }
      });

      specs.forEach((spec) => {
        if (spec.path.length < 2) return;
        const sig = `${spec.color}|${spec.weight}|${spec.opacity}|${spec.path.length}|${
          spec.path[0]?.lat.toFixed(4) ?? ''
        },${spec.path[spec.path.length - 1]?.lat.toFixed(4) ?? ''}`;
        const existing = polylinesByKeyRef.current.get(spec.key);
        if (existing) {
          if (existing.sig !== sig) {
            existing.poly.setPath(spec.path);
            existing.poly.setOptions({
              strokeColor: spec.color || '#2563EB',
              strokeWeight: spec.weight,
              strokeOpacity: spec.opacity,
            });
            existing.sig = sig;
          }
          if (existing.poly.getMap() !== map) {
            existing.poly.setMap(map);
          }
        } else {
          const poly = new google.maps.Polyline({
            path: spec.path,
            strokeColor: spec.color || '#2563EB',
            strokeWeight: spec.weight,
            strokeOpacity: spec.opacity,
            geodesic: false,
            clickable: Boolean(spec.veiculoIdToSelect),
            map,
          });
          if (spec.veiculoIdToSelect) {
            const targetId = spec.veiculoIdToSelect;
            poly.addListener('click', () => {
              onSelectVeiculoRef.current?.(targetId);
            });
          }
          polylinesByKeyRef.current.set(spec.key, { poly, sig });
        }
      });
    };

    if (selectedVeiculoId === 'todos') {
      onRouteTracingStatusChangeRef.current(false, false);
      const specs = visibleRotas.map((rota) => {
        const wps = buildOrderedWaypoints(rota, escola);
        const cacheKey = buildRouteCacheKey(rota, wps);
        const cached = simplifyOverviewPolylines
          ? undefined
          : routeGeometryMemoryCache[cacheKey];
        return {
          key: `multi:${rota.id}`,
          path: cached && cached.length >= 2 ? cached : wps,
          color: rota.corHex || '#2563EB',
          weight: simplifyOverviewPolylines ? 3 : 4,
          opacity: simplifyOverviewPolylines ? 0.62 : 0.8,
          veiculoIdToSelect: rota.veiculoId,
        };
      });
      syncPolylines(specs);
      return;
    }

    if (!singleSelectedRota || singleWaypoints.length < 2 || !singleRouteCacheKey) {
      syncPolylines([]);
      onRouteTracingStatusChangeRef.current(false, false);
      return;
    }

    const cachedPath = routeGeometryMemoryCache[singleRouteCacheKey];
    if (cachedPath && cachedPath.length >= 2) {
      syncPolylines([
        {
          key: `single:${singleSelectedRota.id}`,
          path: cachedPath,
          color: singleSelectedRota.corHex || '#2563EB',
          weight: 5,
          opacity: 0.95,
        },
      ]);
      onRouteTracingStatusChangeRef.current(false, true);
      return;
    }

    syncPolylines([
      {
        key: `single:${singleSelectedRota.id}`,
        path: singleWaypoints,
        color: singleSelectedRota.corHex || '#2563EB',
        weight: 4,
        opacity: 0.65,
      },
    ]);

    if (!routesLib) {
      onRouteTracingStatusChangeRef.current(false, false);
      return;
    }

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

          let routes: google.maps.routes.Route[] | undefined;
          let chunkTimeoutId: ReturnType<typeof setTimeout> | undefined;
          try {
            const result = await Promise.race([
              routesLib.Route.computeRoutes(request),
              new Promise<never>((_, reject) => {
                chunkTimeoutId = setTimeout(() => {
                  reject(new Error('TIMEOUT_ROUTE_GEOMETRY'));
                }, 5000);
              }),
            ]);
            routes = result?.routes;
          } catch (chunkErr: unknown) {
            if (isQuotaError(chunkErr) || isAuthError(chunkErr)) {
              throw chunkErr;
            }
            console.warn(
              '[Transporte/GoogleMap] Falha/timeout ao calcular trecho viário; usando linha direta neste trecho.',
              chunkErr instanceof Error ? chunkErr.message : String(chunkErr ?? '')
            );
          } finally {
            if (chunkTimeoutId) clearTimeout(chunkTimeoutId);
          }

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
          syncPolylines([
            {
              key: `single:${singleSelectedRota.id}`,
              path: resolvedPath,
              color: singleSelectedRota.corHex || '#2563EB',
              weight: 5,
              opacity: 0.95,
            },
          ]);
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
        } else {
          console.warn(
            '[Transporte/GoogleMap] Fallback silencioso para traçado geodésico:',
            err instanceof Error ? err.message : String(err ?? '')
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
    singleSelectedRota,
    singleWaypoints,
    singleRouteCacheKey,
    multiRouteSignature,
    simplifyOverviewPolylines,
    visibleRotas,
    escola.lat,
    escola.lng,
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

      {/* Pinos memorizados das paradas / grupos regionais */}
      {markerEntries.map((entry) => (
        <MemoizedStopPin
          key={entry.key}
          entry={entry}
          onSelectEntry={handleSelectEntry}
        />
      ))}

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
          ) : activeInfo.clusterStops && activeInfo.clusterStops.length > 1 ? (
            <div className="text-xs leading-relaxed min-w-[225px] text-slate-800 pr-2 space-y-1.5">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                  style={{ backgroundColor: activeInfo.rota.corHex }}
                />
                <span>
                  {activeInfo.rota.veiculoIdentificacao}
                  {activeInfo.rota.veiculoPlaca
                    ? ` · ${activeInfo.rota.veiculoPlaca}`
                    : ''}
                </span>
              </div>
              <div className="text-[11px] text-slate-600">
                Motorista: {activeInfo.rota.condutorNome || 'Não informado'} ·{' '}
                {activeInfo.clusterStops.length} aluno(s) neste ponto
              </div>
              <div className="max-h-32 overflow-y-auto space-y-0.5 border-t border-slate-100 pt-1 text-[11px]">
                {activeInfo.clusterStops.slice(0, 8).map((st) => (
                  <div key={st.alunoId}>
                    <strong>#{st.ordem}</strong> {st.alunoNome} ({st.horarioPrevisto})
                  </div>
                ))}
                {activeInfo.clusterStops.length > 8 && (
                  <div className="text-slate-500">
                    +{activeInfo.clusterStops.length - 8} aluno(s)...
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onSelectVeiculoRef.current?.(activeInfo.rota.veiculoId);
                  setActiveInfo(null);
                }}
                className="mt-1 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold cursor-pointer"
              >
                Filtrar somente este veículo
              </button>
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
                {activeInfo.rota.sobeDesceAtivo &&
                typeof activeInfo.rota.sobeDesceLotacaoPico === 'number'
                  ? `Pico ${activeInfo.rota.sobeDesceLotacaoPico}/${activeInfo.rota.veiculoCapacidade}`
                  : `${activeInfo.rota.totalAlunos}/${activeInfo.rota.veiculoCapacidade}`}{' '}
                lug.
              </div>
              {activeInfo.rota.sobeDesceAtivo && activeInfo.parada.sobeDesceAcao && (
                <div
                  className={`text-[11px] font-bold mb-1 ${
                    activeInfo.parada.sobeDesceAcao === 'desembarque'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {activeInfo.parada.sobeDesceAcao === 'desembarque'
                    ? 'DESCE · Entrega 12:00'
                    : 'SOBE · Retira 13:00'}
                  {typeof activeInfo.parada.sobeDesceLotacaoApos === 'number'
                    ? ` · A bordo: ${activeInfo.parada.sobeDesceLotacaoApos}/${activeInfo.rota.veiculoCapacidade}`
                    : ''}
                </div>
              )}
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
});

const TransporteGoogleMapBase: React.FC<TransporteGoogleMapProps> = ({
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
  const onSelectVeiculoRef = useRef(onSelectVeiculo);

  useEffect(() => {
    onSelectVeiculoRef.current = onSelectVeiculo;
  });

  useEffect(() => {
    installGmpRuntimeMonitor();
  }, []);

  const visibleRotas = useMemo(() => {
    if (selectedVeiculoId === 'todos') return rotas;
    return rotas.filter((r) => r.veiculoId === selectedVeiculoId);
  }, [rotas, selectedVeiculoId]);

  const totalVisibleStops = useMemo(
    () => visibleRotas.reduce((sum, r) => sum + r.paradas.length, 0),
    [visibleRotas]
  );

  const useOverviewGrouping =
    selectedVeiculoId === 'todos' &&
    (totalVisibleStops > OVERVIEW_STOP_CLUSTER_THRESHOLD ||
      visibleRotas.length > OVERVIEW_POLYLINE_DETAIL_LIMIT);

  const simplifyOverviewPolylines =
    selectedVeiculoId === 'todos' &&
    visibleRotas.length > OVERVIEW_POLYLINE_DETAIL_LIMIT;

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
              visibleRotas={visibleRotas}
              selectedVeiculoId={selectedVeiculoId}
              escola={escola}
              useOverviewGrouping={useOverviewGrouping}
              simplifyOverviewPolylines={simplifyOverviewPolylines}
              onSelectVeiculo={onSelectVeiculo}
              onAuthFailure={onAuthFailure}
              onQuotaExceeded={onQuotaExceeded}
              onRouteTracingStatusChange={handleTracingStatus}
            />
          </GoogleMap>
        </APIProvider>

        {useOverviewGrouping && (
          <div className="pointer-events-none absolute top-3 left-3 z-10 rounded-lg bg-white/95 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm">
            Visão agrupada ({totalVisibleStops} paradas) • Selecione um veículo para ver o traçado completo
          </div>
        )}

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
                onSelectVeiculoRef.current?.(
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

export const TransporteGoogleMap = React.memo(
  TransporteGoogleMapBase,
  (prev, next) =>
    prev.apiKey === next.apiKey &&
    prev.rotas === next.rotas &&
    prev.selectedVeiculoId === next.selectedVeiculoId &&
    prev.escola.lat === next.escola.lat &&
    prev.escola.lng === next.escola.lng &&
    prev.escola.endereco === next.escola.endereco
);
