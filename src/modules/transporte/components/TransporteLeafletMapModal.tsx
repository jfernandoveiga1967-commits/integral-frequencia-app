import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, RotateCcw, Check, X, Compass } from 'lucide-react';

interface TransporteLeafletMapModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  initialLat: number | null;
  initialLng: number | null;
  schoolLat?: number | null;
  schoolLng?: number | null;
  /** Centro apenas visual quando o ponto ainda está vazio/pendente; não grava automaticamente */
  viewportFallbackLat?: number;
  viewportFallbackLng?: number;
  isSaving?: boolean;
  onConfirm: (lat: number, lng: number) => Promise<void> | void;
  onClose: () => void;
}

const DEFAULT_VIEWPORT_LAT = -22.941382;
const DEFAULT_VIEWPORT_LNG = -47.10197;

function createPinIcon(colorHex: string, label?: string): L.DivIcon {
  const safeLabel = label ? `<span style="position:absolute;top:-22px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.25);">${label}</span>` : '';
  return L.divIcon({
    className: 'transporte-custom-pin',
    html: `<div style="position:relative;width:28px;height:36px;display:flex;align-items:center;justify-content:center;">
      ${safeLabel}
      <svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.268 0 0 6.268 0 14C0 24.5 14 36 14 36C14 36 28 24.5 28 14C28 6.268 21.732 0 14 0Z" fill="${colorHex}"/>
        <circle cx="14" cy="14" r="5.5" fill="#FFFFFF"/>
      </svg>
    </div>`,
    iconSize: [28, 36],
    iconAnchor: [14, 36],
  });
}

export const TransporteLeafletMapModal: React.FC<TransporteLeafletMapModalProps> = ({
  isOpen,
  title,
  subtitle,
  initialLat,
  initialLng,
  schoolLat,
  schoolLng,
  viewportFallbackLat,
  viewportFallbackLng,
  isSaving = false,
  onConfirm,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  const hasSavedPoint =
    typeof initialLat === 'number' &&
    Number.isFinite(initialLat) &&
    typeof initialLng === 'number' &&
    Number.isFinite(initialLng);

  const startCenterLat = hasSavedPoint
    ? initialLat!
    : typeof schoolLat === 'number' && Number.isFinite(schoolLat)
    ? schoolLat
    : viewportFallbackLat ?? DEFAULT_VIEWPORT_LAT;

  const startCenterLng = hasSavedPoint
    ? initialLng!
    : typeof schoolLng === 'number' && Number.isFinite(schoolLng)
    ? schoolLng
    : viewportFallbackLng ?? DEFAULT_VIEWPORT_LNG;

  const [selectedLat, setSelectedLat] = useState<number | null>(
    hasSavedPoint ? initialLat! : null
  );
  const [selectedLng, setSelectedLng] = useState<number | null>(
    hasSavedPoint ? initialLng! : null
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedLat(hasSavedPoint ? initialLat! : null);
    setSelectedLng(hasSavedPoint ? initialLng! : null);
  }, [isOpen, hasSavedPoint, initialLat, initialLng]);

  useEffect(() => {
    if (!isOpen || !containerRef.current) return;

    const map = L.map(containerRef.current, {
      center: [startCenterLat, startCenterLng],
      zoom: hasSavedPoint ? 17 : 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contribuidores',
      maxZoom: 19,
    }).addTo(map);

    if (
      typeof schoolLat === 'number' &&
      Number.isFinite(schoolLat) &&
      typeof schoolLng === 'number' &&
      Number.isFinite(schoolLng)
    ) {
      L.marker([schoolLat, schoolLng], {
        icon: createPinIcon('#0F172A', 'Escola'),
        interactive: false,
      }).addTo(map);
    }

    const placeOrMoveMarker = (lat: number, lng: number) => {
      const fixedLat = Number(lat.toFixed(6));
      const fixedLng = Number(lng.toFixed(6));
      setSelectedLat(fixedLat);
      setSelectedLng(fixedLng);

      if (markerRef.current) {
        markerRef.current.setLatLng([fixedLat, fixedLng]);
      } else {
        const marker = L.marker([fixedLat, fixedLng], {
          draggable: true,
          icon: createPinIcon('#4F46E5'),
        }).addTo(map);

        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          setSelectedLat(Number(pos.lat.toFixed(6)));
          setSelectedLng(Number(pos.lng.toFixed(6)));
        });
        markerRef.current = marker;
      }
    };

    if (hasSavedPoint) {
      placeOrMoveMarker(initialLat!, initialLng!);
    }

    map.on('click', (evt: L.LeafletMouseEvent) => {
      placeOrMoveMarker(evt.latlng.lat, evt.latlng.lng);
    });

    mapRef.current = map;

    const resizeTimer = setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      clearTimeout(resizeTimer);
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [isOpen, startCenterLat, startCenterLng, hasSavedPoint, initialLat, initialLng, schoolLat, schoolLng]);

  if (!isOpen) return null;

  const handleReset = () => {
    if (hasSavedPoint && mapRef.current) {
      const lat = Number(initialLat!.toFixed(6));
      const lng = Number(initialLng!.toFixed(6));
      setSelectedLat(lat);
      setSelectedLng(lng);
      markerRef.current?.setLatLng([lat, lng]);
      mapRef.current.setView([lat, lng], 17);
    } else if (markerRef.current && mapRef.current) {
      mapRef.current.removeLayer(markerRef.current);
      markerRef.current = null;
      setSelectedLat(null);
      setSelectedLng(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 bg-slate-900 text-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-400 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold truncate">{title}</h3>
            </div>
            {subtitle && (
              <p className="text-xs text-slate-300 mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Fechar mapa"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              Clique no mapa para marcar ou arraste o pino azul até o portão exato do endereço.
            </span>
          </div>
          <div className="font-mono tabular-nums text-slate-800 font-semibold">
            {selectedLat !== null && selectedLng !== null
              ? `${selectedLat.toFixed(6)}, ${selectedLng.toFixed(6)}`
              : 'Nenhum ponto selecionado'}
          </div>
        </div>

        <div className="relative flex-1 min-h-[340px] sm:min-h-[430px] bg-slate-100">
          <div ref={containerRef} className="w-full h-full min-h-[340px] sm:min-h-[430px]" />
        </div>

        <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReset}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Redefinir</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={isSaving || selectedLat === null || selectedLng === null}
              onClick={() => {
                if (selectedLat !== null && selectedLng !== null) {
                  onConfirm(selectedLat, selectedLng);
                }
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Salvando...' : 'Confirmar Posição Manual'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
