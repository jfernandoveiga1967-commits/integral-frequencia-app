import React, { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { TransporteRota, TransporteRotaParada } from '../types';

interface TransporteRoteirizacaoMapProps {
  rotas: TransporteRota[];
  selectedVeiculoId: string;
  escola: {
    lat: number | null;
    lng: number | null;
    endereco?: string;
  };
  routePathsById?: Record<string, Array<[number, number]>>;
  onSelectVeiculo?: (veiculoId: string) => void;
}

const DEFAULT_CENTER: [number, number] = [-22.941382, -47.10197];
const OVERVIEW_STOP_CLUSTER_THRESHOLD = 45;
const OVERVIEW_POLYLINE_DETAIL_LIMIT = 15;
const SPATIAL_GRID_DEG = 0.005; // ~500m agrupamento por região quando exibindo todos os veículos

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function createSchoolIcon(): L.DivIcon {
  return L.divIcon({
    className: 'transporte-school-pin',
    html: `<div style="position:relative;width:34px;height:40px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;top:-21px;left:50%;transform:translateX(-50%);background:#0F172A;color:#FFFFFF;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.28);">Escola</span>
      <svg width="30" height="38" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.268 0 0 6.268 0 14C0 24.5 14 36 14 36C14 36 28 24.5 28 14C28 6.268 21.732 0 14 0Z" fill="#0F172A"/>
        <circle cx="14" cy="14" r="6" fill="#FBBF24"/>
      </svg>
    </div>`,
    iconSize: [34, 40],
    iconAnchor: [17, 38],
    popupAnchor: [0, -34],
  });
}

function formatOriginLabel(origem: TransporteRotaParada['origemCoordenada']): string {
  if (origem === 'ida') return 'Endereço de Ida';
  if (origem === 'volta') return 'Endereço de Volta';
  return 'Endereço Principal';
}

interface LeafletRenderMarkerSpec {
  key: string;
  lat: number;
  lng: number;
  iconSig: string;
  label: string;
  colorHex: string;
  size: number;
  fontSize: number;
  isCluster: boolean;
  zIndexOffset: number;
  tooltip: string;
  buildPopupHtml: () => string;
}

interface LeafletRenderPolylineSpec {
  key: string;
  coords: Array<[number, number]>;
  color: string;
  weight: number;
  opacity: number;
  tooltip: string;
  veiculoId: string;
}

const TransporteRoteirizacaoMapBase: React.FC<TransporteRoteirizacaoMapProps> = ({
  rotas,
  selectedVeiculoId,
  escola,
  routePathsById = {},
  onSelectVeiculo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);

  // Pools para reutilização de instâncias Leaflet sem destruir/recriar tudo a cada clique
  const schoolMarkerRef = useRef<L.Marker | null>(null);
  const markerPoolRef = useRef<
    Map<string, { marker: L.Marker; iconSig: string; lat: number; lng: number }>
  >(new Map());
  const polylinePoolRef = useRef<
    Map<string, { poly: L.Polyline; veiculoId: string; sig: string }>
  >(new Map());
  const iconCacheRef = useRef<Map<string, L.DivIcon>>(new Map());
  const lastFitSigRef = useRef<string>('');
  const onSelectVeiculoRef = useRef(onSelectVeiculo);

  useEffect(() => {
    onSelectVeiculoRef.current = onSelectVeiculo;
  });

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

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      typeof escola.lat === 'number' && typeof escola.lng === 'number'
        ? [escola.lat, escola.lng]
        : DEFAULT_CENTER;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: 13,
      zoomControl: true,
      preferCanvas: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contribuidores',
      maxZoom: 19,
    }).addTo(map);

    canvasRendererRef.current = L.canvas({ padding: 0.5 });
    const group = L.layerGroup().addTo(map);

    mapRef.current = map;
    layerGroupRef.current = group;

    const timer = setTimeout(() => {
      if (
        mapRef.current === map &&
        containerRef.current?.isConnected &&
        (map as unknown as { _mapPane?: unknown })._mapPane
      ) {
        map.invalidateSize();
      }
    }, 120);

    return () => {
      clearTimeout(timer);
      schoolMarkerRef.current = null;
      markerPoolRef.current.clear();
      polylinePoolRef.current.clear();
      iconCacheRef.current.clear();
      canvasRendererRef.current = null;
      layerGroupRef.current = null;
      mapRef.current = null;
      try {
        map.remove();
      } catch {
        // ignore Leaflet teardown errors if already detached
      }
    };
  }, []);

  const getOrCreatePinIcon = (spec: {
    iconSig: string;
    label: string;
    colorHex: string;
    size: number;
    fontSize: number;
    isCluster: boolean;
  }): L.DivIcon => {
    const cached = iconCacheRef.current.get(spec.iconSig);
    if (cached) return cached;

    const borderStyle = spec.isCluster
      ? '2.5px solid #0F172A'
      : '2.5px solid #FFFFFF';
    const icon = L.divIcon({
      className: 'transporte-stop-number-pin',
      html: `<div style="width:${spec.size}px;height:${spec.size}px;border-radius:9999px;background:${spec.colorHex};color:#FFFFFF;border:${borderStyle};box-shadow:0 2px 6px rgba(15,23,42,0.38);display:flex;align-items:center;justify-content:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:${spec.fontSize}px;font-weight:800;line-height:1;">${escapeHtml(spec.label)}</div>`,
      iconSize: [spec.size, spec.size],
      iconAnchor: [spec.size / 2, spec.size / 2],
      popupAnchor: [0, -14],
    });
    iconCacheRef.current.set(spec.iconSig, icon);
    return icon;
  };

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    const boundsPoints: L.LatLngExpression[] = [];

    const hasSchool =
      typeof escola.lat === 'number' &&
      Number.isFinite(escola.lat) &&
      typeof escola.lng === 'number' &&
      Number.isFinite(escola.lng);

    if (hasSchool) {
      const schoolLatLng: [number, number] = [escola.lat!, escola.lng!];
      boundsPoints.push(schoolLatLng);
      if (!schoolMarkerRef.current) {
        const sm = L.marker(schoolLatLng, {
          icon: createSchoolIcon(),
          zIndexOffset: 900,
        });
        sm.bindPopup(
          () =>
            `<div style="font-size:12px;line-height:1.4;min-width:180px;">
              <strong style="color:#0F172A;">Ponto Base — Escola</strong><br/>
              <span style="color:#475569;">${escapeHtml(escola.endereco || 'Localização configurada')}</span>
            </div>`
        );
        sm.addTo(group);
        schoolMarkerRef.current = sm;
      } else {
        const prevPos = schoolMarkerRef.current.getLatLng();
        if (
          Math.abs(prevPos.lat - schoolLatLng[0]) > 1e-6 ||
          Math.abs(prevPos.lng - schoolLatLng[1]) > 1e-6
        ) {
          schoolMarkerRef.current.setLatLng(schoolLatLng);
        }
        if (!group.hasLayer(schoolMarkerRef.current)) {
          schoolMarkerRef.current.addTo(group);
        }
      }
    } else if (schoolMarkerRef.current) {
      group.removeLayer(schoolMarkerRef.current);
    }

    const desiredPolylines: LeafletRenderPolylineSpec[] = [];
    const desiredMarkers: LeafletRenderMarkerSpec[] = [];
    const coordOccurrences = new Map<string, number>();

    visibleRotas.forEach((rota) => {
      if (rota.paradas.length === 0) return;

      const straightCoords: Array<[number, number]> = [];
      if ((rota.sentido === 'volta' || rota.sobeDesceAtivo) && hasSchool) {
        straightCoords.push([escola.lat!, escola.lng!]);
      }
      rota.paradas.forEach((p) => {
        if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
          straightCoords.push([p.lat, p.lng]);
        }
      });
      if ((rota.sentido === 'ida' || rota.sobeDesceAtivo) && hasSchool) {
        straightCoords.push([escola.lat!, escola.lng!]);
      }

      const customPath = simplifyOverviewPolylines
        ? undefined
        : routePathsById[rota.id];
      const polylineCoords =
        Array.isArray(customPath) && customPath.length >= 2
          ? customPath
          : straightCoords;

      if (polylineCoords.length >= 2) {
        desiredPolylines.push({
          key: `poly:${rota.id}`,
          coords: polylineCoords,
          color: rota.corHex || '#2563EB',
          weight: selectedVeiculoId === rota.veiculoId ? 5 : 3.5,
          opacity: selectedVeiculoId === 'todos' ? 0.68 : 0.94,
          veiculoId: rota.veiculoId,
          tooltip: `${escapeHtml(rota.veiculoIdentificacao)}${
            rota.veiculoPlaca ? ` · ${escapeHtml(rota.veiculoPlaca)}` : ''
          }${rota.condutorNome ? ` · ${escapeHtml(rota.condutorNome)}` : ''} • ${
            rota.totalAlunos
          }/${rota.veiculoCapacidade} lug. • ${rota.distanciaTotalKm.toFixed(1)} km`,
        });
      }

      if (useOverviewGrouping) {
        // Agrupa paradas próximas por veículo (~500m) quando "Todos os veículos" está ativo
        const clusterBuckets = new Map<
          string,
          { stops: TransporteRotaParada[]; latSum: number; lngSum: number }
        >();
        rota.paradas.forEach((p) => {
          if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
          const gy = Math.round(p.lat / SPATIAL_GRID_DEG);
          const gx = Math.round(p.lng / SPATIAL_GRID_DEG);
          const cellKey = `${rota.id}:${gy}:${gx}`;
          const bucket = clusterBuckets.get(cellKey);
          if (bucket) {
            bucket.stops.push(p);
            bucket.latSum += p.lat;
            bucket.lngSum += p.lng;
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
          const avgLat = bucket.latSum / count;
          const avgLng = bucket.lngSum / count;
          boundsPoints.push([avgLat, avgLng]);

          const colorHex = rota.corHex || '#2563EB';
          const isGroup = count > 1;
          const label = isGroup
            ? String(count)
            : String(bucket.stops[0].ordem);
          const size = isGroup ? 28 : 22;
          const fontSize = isGroup ? 12 : 10;
          const iconSig = `ov:${size}:${colorHex}:${label}:${isGroup ? 1 : 0}`;

          desiredMarkers.push({
            key: `ov:${cellKey}`,
            lat: avgLat,
            lng: avgLng,
            iconSig,
            label,
            colorHex,
            size,
            fontSize,
            isCluster: isGroup,
            zIndexOffset: isGroup ? 320 + count : 200 + bucket.stops[0].ordem,
            tooltip: `${rota.veiculoIdentificacao} · ${count} aluno(s)`,
            buildPopupHtml: () => {
              const previewStops = bucket.stops.slice(0, 8);
              const extra = bucket.stops.length - previewStops.length;
              const itemsHtml = previewStops
                .map(
                  (st) =>
                    `<div style="margin-top:3px;"><strong>#${st.ordem}</strong> ${escapeHtml(
                      st.alunoNome
                    )} <span style="color:#64748B;">(${escapeHtml(
                      st.horarioPrevisto
                    )})</span></div>`
                )
                .join('');
              return `<div style="font-size:12px;line-height:1.4;min-width:220px;">
                <div style="font-weight:700;color:#0F172A;">${escapeHtml(
                  rota.veiculoIdentificacao
                )}${
                rota.veiculoPlaca ? ` · ${escapeHtml(rota.veiculoPlaca)}` : ''
              }</div>
                <div style="color:#475569;font-size:11px;margin-bottom:4px;">Motorista: ${escapeHtml(
                  rota.condutorNome || 'Não informado'
                )} · ${count} aluno(s) neste ponto</div>
                ${itemsHtml}
                ${
                  extra > 0
                    ? `<div style="color:#64748B;font-size:11px;margin-top:3px;">+${extra} aluno(s)...</div>`
                    : ''
                }
                <div style="color:#4F46E5;font-size:11px;font-weight:600;margin-top:6px;">Selecione este veículo na legenda ou filtro para ver todas as paradas numeradas.</div>
              </div>`;
            },
          });
        });
      } else {
        rota.paradas.forEach((parada) => {
          if (!Number.isFinite(parada.lat) || !Number.isFinite(parada.lng)) return;

          const spotKey = `${parada.lat.toFixed(4)},${parada.lng.toFixed(4)}`;
          const countAtSpot = coordOccurrences.get(spotKey) || 0;
          coordOccurrences.set(spotKey, countAtSpot + 1);

          let displayLat = parada.lat;
          let displayLng = parada.lng;
          if (countAtSpot > 0) {
            const angle = (countAtSpot * 2.1) % (Math.PI * 2);
            const offset = 0.00011 * (1 + Math.floor(countAtSpot / 6));
            displayLat += Math.sin(angle) * offset;
            displayLng += Math.cos(angle) * offset;
          }

          boundsPoints.push([displayLat, displayLng]);

          const highlighted = selectedVeiculoId === rota.veiculoId;
          const size = highlighted ? 28 : 24;
          const fontSize = highlighted ? 12 : 11;
          const colorHex = rota.corHex || '#2563EB';
          const iconSig = `st:${size}:${colorHex}:${parada.ordem}:${
            highlighted ? 1 : 0
          }`;

          desiredMarkers.push({
            key: `st:${rota.id}:${parada.alunoId}:${parada.ordem}`,
            lat: displayLat,
            lng: displayLng,
            iconSig,
            label: String(parada.ordem),
            colorHex,
            size,
            fontSize,
            isCluster: false,
            zIndexOffset: 200 + parada.ordem,
            tooltip: `#${parada.ordem} ${parada.alunoNome}${
              rota.sobeDesceAtivo && parada.sobeDesceAcao
                ? ` (${parada.sobeDesceAcao === 'desembarque' ? 'DESCE 12h' : 'SOBE 13h'})`
                : ''
            }`,
            buildPopupHtml: () => {
              const origemBadge = formatOriginLabel(parada.origemCoordenada);
              const sobeDesceLine =
                rota.sobeDesceAtivo && parada.sobeDesceAcao
                  ? `<div style="color:${
                      parada.sobeDesceAcao === 'desembarque' ? '#B45309' : '#047857'
                    };font-weight:700;font-size:11px;margin-bottom:3px;">${
                      parada.sobeDesceAcao === 'desembarque'
                        ? 'DESCE · Entrega 12:00'
                        : 'SOBE · Retira 13:00'
                    }${
                      typeof parada.sobeDesceLotacaoApos === 'number'
                        ? ` · A bordo: ${parada.sobeDesceLotacaoApos}/${rota.veiculoCapacidade}`
                        : ''
                    }</div>`
                  : '';
              return `<div style="font-size:12px;line-height:1.45;min-width:225px;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;">
                  <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;color:#0F172A;">
                    <span style="width:9px;height:9px;border-radius:9999px;background:${escapeHtml(
                      rota.corHex
                    )};display:inline-block;"></span>
                    ${escapeHtml(rota.veiculoIdentificacao)}${
                rota.veiculoPlaca ? ` · ${escapeHtml(rota.veiculoPlaca)}` : ''
              }
                  </span>
                  <span style="font-family:ui-monospace,monospace;font-weight:700;color:#334155;">Parada #${
                    parada.ordem
                  } · ${escapeHtml(parada.horarioPrevisto)}</span>
                </div>
                <div style="color:#475569;font-size:11px;margin-bottom:4px;">Motorista: ${escapeHtml(
                  rota.condutorNome || 'Não informado'
                )} · Cap. ${
                rota.sobeDesceAtivo && typeof rota.sobeDesceLotacaoPico === 'number'
                  ? `Pico ${rota.sobeDesceLotacaoPico}/${rota.veiculoCapacidade}`
                  : `${rota.totalAlunos}/${rota.veiculoCapacidade}`
              } lug.</div>
                ${sobeDesceLine}
                <div style="font-weight:700;color:#0F172A;">${escapeHtml(
                  parada.alunoNome
                )}</div>
                <div style="color:#475569;font-size:11px;margin-bottom:4px;">Turma: ${escapeHtml(
                  parada.turma
                )} · ${origemBadge}</div>
                <div style="color:#334155;font-size:11px;">${escapeHtml(
                  parada.enderecoTexto
                )}</div>
                <div style="color:#64748B;font-size:11px;margin-top:4px;">Trecho anterior: ${parada.distanciaAnteriorKm.toFixed(
                  2
                )} km</div>
              </div>`;
            },
          });
        });
      }
    });

    // Reconciliar polylines (reutilizando instâncias existentes no pool)
    const desiredPolyKeys = new Set(desiredPolylines.map((p) => p.key));
    polylinePoolRef.current.forEach((entry, key) => {
      if (!desiredPolyKeys.has(key)) {
        group.removeLayer(entry.poly);
        polylinePoolRef.current.delete(key);
      }
    });

    desiredPolylines.forEach((spec) => {
      const coordSig = `${spec.color}|${spec.weight}|${spec.opacity}|${spec.coords.length}|${
        spec.coords[0]?.[0]?.toFixed(4) ?? ''
      },${spec.coords[spec.coords.length - 1]?.[0]?.toFixed(4) ?? ''}`;
      const existing = polylinePoolRef.current.get(spec.key);
      if (existing) {
        if (existing.sig !== coordSig) {
          existing.poly.setLatLngs(spec.coords);
          existing.poly.setStyle({
            color: spec.color,
            weight: spec.weight,
            opacity: spec.opacity,
          });
          existing.sig = coordSig;
        }
        if (!group.hasLayer(existing.poly)) {
          existing.poly.addTo(group);
        }
      } else {
        const poly = L.polyline(spec.coords, {
          color: spec.color,
          weight: spec.weight,
          opacity: spec.opacity,
          lineJoin: 'round',
          renderer: canvasRendererRef.current || undefined,
        });
        poly.bindTooltip(spec.tooltip, { sticky: true });
        poly.on('click', () => {
          if (selectedVeiculoId === 'todos') {
            onSelectVeiculoRef.current?.(spec.veiculoId);
          }
        });
        poly.addTo(group);
        polylinePoolRef.current.set(spec.key, {
          poly,
          veiculoId: spec.veiculoId,
          sig: coordSig,
        });
      }
    });

    // Reconciliar marcadores (reutilizando instâncias DOM/Leaflet existentes)
    const desiredMarkerKeys = new Set(desiredMarkers.map((m) => m.key));
    markerPoolRef.current.forEach((entry, key) => {
      if (!desiredMarkerKeys.has(key)) {
        group.removeLayer(entry.marker);
        markerPoolRef.current.delete(key);
      }
    });

    desiredMarkers.forEach((spec) => {
      const existing = markerPoolRef.current.get(spec.key);
      if (existing) {
        if (
          Math.abs(existing.lat - spec.lat) > 1e-6 ||
          Math.abs(existing.lng - spec.lng) > 1e-6
        ) {
          existing.marker.setLatLng([spec.lat, spec.lng]);
          existing.lat = spec.lat;
          existing.lng = spec.lng;
        }
        if (existing.iconSig !== spec.iconSig) {
          existing.marker.setIcon(getOrCreatePinIcon(spec));
          existing.iconSig = spec.iconSig;
        }
        if (!group.hasLayer(existing.marker)) {
          existing.marker.addTo(group);
        }
      } else {
        const marker = L.marker([spec.lat, spec.lng], {
          icon: getOrCreatePinIcon(spec),
          zIndexOffset: spec.zIndexOffset,
        });
        marker.bindPopup(spec.buildPopupHtml);
        marker.addTo(group);
        markerPoolRef.current.set(spec.key, {
          marker,
          iconSig: spec.iconSig,
          lat: spec.lat,
          lng: spec.lng,
        });
      }
    });

    const fitSig = `${selectedVeiculoId}|${visibleRotas
      .map((r) => `${r.id}:${r.paradas.length}`)
      .join(',')}|${escola.lat ?? ''},${escola.lng ?? ''}`;
    if (lastFitSigRef.current !== fitSig) {
      lastFitSigRef.current = fitSig;
      if (boundsPoints.length > 0) {
        const bounds = L.latLngBounds(boundsPoints);
        map.fitBounds(bounds, {
          padding: [42, 42],
          maxZoom: 15,
          animate: false,
        });
      } else {
        map.setView(DEFAULT_CENTER, 12);
      }
    }

    const timer = setTimeout(() => {
      if (
        mapRef.current === map &&
        containerRef.current?.isConnected &&
        (map as unknown as { _mapPane?: unknown })._mapPane
      ) {
        map.invalidateSize();
      }
    }, 60);

    return () => {
      clearTimeout(timer);
    };
  }, [
    visibleRotas,
    selectedVeiculoId,
    escola.lat,
    escola.lng,
    escola.endereco,
    routePathsById,
    useOverviewGrouping,
    simplifyOverviewPolylines,
  ]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="relative h-[400px] sm:h-[460px] w-full bg-slate-100">
        <div ref={containerRef} className="w-full h-full z-0" />
        {useOverviewGrouping && (
          <div className="pointer-events-none absolute top-3 right-3 z-10 rounded-lg bg-white/95 border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm">
            Visão agrupada ({totalVisibleStops} paradas) • Selecione um veículo para ver o traçado completo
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
            selectedVeiculoId === 'todos' || selectedVeiculoId === rota.veiculoId;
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

export const TransporteRoteirizacaoMap = React.memo(
  TransporteRoteirizacaoMapBase,
  (prev, next) =>
    prev.rotas === next.rotas &&
    prev.selectedVeiculoId === next.selectedVeiculoId &&
    prev.escola.lat === next.escola.lat &&
    prev.escola.lng === next.escola.lng &&
    prev.escola.endereco === next.escola.endereco &&
    prev.routePathsById === next.routePathsById
);
