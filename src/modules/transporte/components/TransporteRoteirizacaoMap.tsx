import React, { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { TransporteRota } from '../types';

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

function createNumberedStopIcon(
  ordem: number,
  colorHex: string,
  highlighted: boolean
): L.DivIcon {
  const size = highlighted ? 28 : 24;
  const fontSize = highlighted ? 12 : 11;
  return L.divIcon({
    className: 'transporte-stop-number-pin',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${colorHex};color:#FFFFFF;border:2.5px solid #FFFFFF;box-shadow:0 2px 6px rgba(15,23,42,0.38);display:flex;align-items:center;justify-content:center;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:${fontSize}px;font-weight:800;line-height:1;">${ordem}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -14],
  });
}

export const TransporteRoteirizacaoMap: React.FC<TransporteRoteirizacaoMapProps> = ({
  rotas,
  selectedVeiculoId,
  escola,
  routePathsById = {},
  onSelectVeiculo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const visibleRotas = useMemo(() => {
    if (selectedVeiculoId === 'todos') return rotas;
    return rotas.filter((r) => r.veiculoId === selectedVeiculoId);
  }, [rotas, selectedVeiculoId]);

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
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contribuidores',
      maxZoom: 19,
    }).addTo(map);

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
      layerGroupRef.current = null;
      mapRef.current = null;
      try {
        map.remove();
      } catch {
        // ignore Leaflet teardown errors if already detached
      }
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    const hasSchool =
      typeof escola.lat === 'number' &&
      Number.isFinite(escola.lat) &&
      typeof escola.lng === 'number' &&
      Number.isFinite(escola.lng);

    if (hasSchool) {
      const schoolLatLng: [number, number] = [escola.lat!, escola.lng!];
      boundsPoints.push(schoolLatLng);
      L.marker(schoolLatLng, {
        icon: createSchoolIcon(),
        zIndexOffset: 900,
      })
        .bindPopup(
          `<div style="font-size:12px;line-height:1.4;min-width:180px;">
            <strong style="color:#0F172A;">Ponto Base — Escola</strong><br/>
            <span style="color:#475569;">${escapeHtml(escola.endereco || 'Localização configurada')}</span>
          </div>`
        )
        .addTo(group);
    }

    // Controle de sobreposição de pinos (irmãos / condomínio)
    const coordOccurrences = new Map<string, number>();

    visibleRotas.forEach((rota) => {
      if (rota.paradas.length === 0) return;

      const straightCoords: Array<[number, number]> = [];
      if (rota.sentido === 'volta' && hasSchool) {
        straightCoords.push([escola.lat!, escola.lng!]);
      }
      rota.paradas.forEach((p) => {
        if (Number.isFinite(p.lat) && Number.isFinite(p.lng)) {
          straightCoords.push([p.lat, p.lng]);
        }
      });
      if (rota.sentido === 'ida' && hasSchool) {
        straightCoords.push([escola.lat!, escola.lng!]);
      }

      const customPath = routePathsById[rota.id];
      const polylineCoords =
        Array.isArray(customPath) && customPath.length >= 2
          ? customPath
          : straightCoords;

      if (polylineCoords.length >= 2) {
        const poly = L.polyline(polylineCoords, {
          color: rota.corHex || '#2563EB',
          weight: selectedVeiculoId === rota.veiculoId ? 5 : 4,
          opacity: selectedVeiculoId === 'todos' ? 0.82 : 0.94,
          lineJoin: 'round',
        }).addTo(group);

        poly.bindTooltip(
          `${escapeHtml(rota.veiculoIdentificacao)}${rota.veiculoPlaca ? ` · ${escapeHtml(rota.veiculoPlaca)}` : ''}${rota.condutorNome ? ` · ${escapeHtml(rota.condutorNome)}` : ''} • ${rota.totalAlunos}/${rota.veiculoCapacidade} lug. • ${rota.distanciaTotalKm.toFixed(1)} km`,
          { sticky: true }
        );
      }

      rota.paradas.forEach((parada) => {
        if (!Number.isFinite(parada.lat) || !Number.isFinite(parada.lng)) return;

        const key = `${parada.lat.toFixed(4)},${parada.lng.toFixed(4)}`;
        const countAtSpot = coordOccurrences.get(key) || 0;
        coordOccurrences.set(key, countAtSpot + 1);

        let displayLat = parada.lat;
        let displayLng = parada.lng;
        if (countAtSpot > 0) {
          const angle = (countAtSpot * 2.1) % (Math.PI * 2);
          const offset = 0.00011 * (1 + Math.floor(countAtSpot / 6));
          displayLat += Math.sin(angle) * offset;
          displayLng += Math.cos(angle) * offset;
        }

        boundsPoints.push([displayLat, displayLng]);

        const origemBadge =
          parada.origemCoordenada === 'ida'
            ? 'Endereço de Ida'
            : parada.origemCoordenada === 'volta'
            ? 'Endereço de Volta'
            : 'Endereço Principal';

        const marker = L.marker([displayLat, displayLng], {
          icon: createNumberedStopIcon(
            parada.ordem,
            rota.corHex || '#2563EB',
            selectedVeiculoId === rota.veiculoId
          ),
          zIndexOffset: 200 + parada.ordem,
        });

        marker.bindPopup(
          `<div style="font-size:12px;line-height:1.45;min-width:225px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;">
              <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;color:#0F172A;">
                <span style="width:9px;height:9px;border-radius:9999px;background:${escapeHtml(rota.corHex)};display:inline-block;"></span>
                ${escapeHtml(rota.veiculoIdentificacao)}${rota.veiculoPlaca ? ` · ${escapeHtml(rota.veiculoPlaca)}` : ''}
              </span>
              <span style="font-family:ui-monospace,monospace;font-weight:700;color:#334155;">Parada #${parada.ordem} · ${escapeHtml(parada.horarioPrevisto)}</span>
            </div>
            <div style="color:#475569;font-size:11px;margin-bottom:4px;">Motorista: ${escapeHtml(rota.condutorNome || 'Não informado')} · Cap. ${rota.totalAlunos}/${rota.veiculoCapacidade} lug.</div>
            <div style="font-weight:700;color:#0F172A;">${escapeHtml(parada.alunoNome)}</div>
            <div style="color:#475569;font-size:11px;margin-bottom:4px;">Turma: ${escapeHtml(parada.turma)} · ${origemBadge}</div>
            <div style="color:#334155;font-size:11px;">${escapeHtml(parada.enderecoTexto)}</div>
            <div style="color:#64748B;font-size:11px;margin-top:4px;">Trecho anterior: ${parada.distanciaAnteriorKm.toFixed(2)} km</div>
          </div>`
        );

        marker.addTo(group);
      });
    });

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
  }, [visibleRotas, selectedVeiculoId, escola.lat, escola.lng, escola.endereco, routePathsById]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="relative h-[400px] sm:h-[460px] w-full bg-slate-100">
        <div ref={containerRef} className="w-full h-full z-0" />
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
