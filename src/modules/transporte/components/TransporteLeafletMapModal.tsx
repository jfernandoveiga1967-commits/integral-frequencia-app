import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapPin,
  RotateCcw,
  Check,
  X,
  Compass,
  Search,
  Loader2,
  AlertCircle,
  Users,
} from 'lucide-react';
import { UserProfile } from '../../../types';
import { searchMapCenterViaServer } from '../services/transporteApiService';
import {
  isValidCoordPair,
  validateCoordinateInRmcPerimeter,
} from '../server/routeOptimizer';
import {
  parseDirectCoordinatesInput,
  SameAddressBatchCandidate,
  SiblingPositionSuggestion,
} from '../utils/siblingAddressUtils';

interface TransporteLeafletMapModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  initialLat: number | null;
  initialLng: number | null;
  schoolLat?: number | null;
  schoolLng?: number | null;
  /** Texto inicial sugerido para a barra de busca no mapa (ex.: endereço cadastrado do aluno) */
  defaultSearchQuery?: string;
  currentUser?: UserProfile | null;
  errorMessage?: string | null;
  /** Centro apenas visual quando o ponto ainda está vazio/pendente; não grava automaticamente */
  viewportFallbackLat?: number;
  viewportFallbackLng?: number;
  isSaving?: boolean;
  /** Exige que coordenadas digitadas diretamente estejam dentro do perímetro da RMC (padrão: true) */
  requireRmcValidation?: boolean;
  /** Sugestões de irmãos/moradores do mesmo ano letivo com coordenadas válidas na RMC */
  siblingSuggestions?: SiblingPositionSuggestion[];
  /** Outros alunos ativos no mesmo endereço normalizado elegíveis para atualização em lote */
  batchSiblings?: SameAddressBatchCandidate[];
  onConfirm: (
    lat: number,
    lng: number,
    applyToSiblingIds?: string[]
  ) => Promise<boolean | void> | boolean | void;
  onClose: () => void;
}

const DEFAULT_VIEWPORT_LAT = -22.941382;
const DEFAULT_VIEWPORT_LNG = -47.10197;

function createPinIcon(colorHex: string, label?: string): L.DivIcon {
  const safeLabel = label
    ? `<span style="position:absolute;top:-22px;left:50%;transform:translateX(-50%);background:#0f172a;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.25);">${label}</span>`
    : '';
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
  defaultSearchQuery = '',
  currentUser,
  errorMessage = null,
  viewportFallbackLat,
  viewportFallbackLng,
  isSaving = false,
  requireRmcValidation = true,
  siblingSuggestions = [],
  batchSiblings = [],
  onConfirm,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const placeMarkerRef = useRef<((lat: number, lng: number) => void) | null>(null);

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

  const escolaCoord = useMemo(
    () =>
      isValidCoordPair(schoolLat, schoolLng)
        ? { lat: schoolLat, lng: schoolLng }
        : null,
    [schoolLat, schoolLng]
  );

  const [selectedLat, setSelectedLat] = useState<number | null>(
    hasSavedPoint ? initialLat! : null
  );
  const [selectedLng, setSelectedLng] = useState<number | null>(
    hasSavedPoint ? initialLng! : null
  );
  const [searchQuery, setSearchQuery] = useState<string>(defaultSearchQuery);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchFeedback, setSearchFeedback] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [applyToBatch, setApplyToBatch] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedLat(hasSavedPoint ? initialLat! : null);
    setSelectedLng(hasSavedPoint ? initialLng! : null);
    setSearchQuery(defaultSearchQuery || '');
    setSearchFeedback(null);
    setModalError(null);
    setApplyToBatch(false);
  }, [isOpen, hasSavedPoint, initialLat, initialLng, defaultSearchQuery]);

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
      if (!Number.isFinite(fixedLat) || !Number.isFinite(fixedLng)) return;
      setSelectedLat(fixedLat);
      setSelectedLng(fixedLng);
      setModalError(null);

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

    placeMarkerRef.current = placeOrMoveMarker;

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
      placeMarkerRef.current = null;
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [isOpen, startCenterLat, startCenterLng, hasSavedPoint, initialLat, initialLng, schoolLat, schoolLng]);

  if (!isOpen) return null;

  const applyDirectCoordsIfValid = (
    coords: { lat: number; lng: number }
  ): boolean => {
    if (requireRmcValidation) {
      const check = validateCoordinateInRmcPerimeter(coords, escolaCoord);
      if (!check.valid) {
        setSearchFeedback(null);
        setModalError(
          check.motivo ||
            'As coordenadas informadas estão fora da Região Metropolitana de Campinas (RMC).'
        );
        return false;
      }
    }

    if (mapRef.current) {
      mapRef.current.setView([coords.lat, coords.lng], 17);
    }
    placeMarkerRef.current?.(coords.lat, coords.lng);
    setModalError(null);
    setSearchFeedback(
      `Coordenadas válidas na RMC aplicadas (${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}). Ajuste o pino se necessário e clique em Confirmar.`
    );
    return true;
  };

  const handleSearchInputChange = (nextValue: string) => {
    setSearchQuery(nextValue);
    const direct = parseDirectCoordinatesInput(nextValue);
    if (direct && direct.minDecimals >= 4) {
      applyDirectCoordsIfValid({ lat: direct.lat, lng: direct.lng });
    }
  };

  const handleSearchMap = async () => {
    const clean = searchQuery.trim();
    if (clean.length < 3 || isSearching || isSaving) {
      if (clean.length < 3) {
        setModalError('Digite um endereço, CEP ou coordenadas (lat, lng) para buscar no mapa.');
      }
      return;
    }

    setModalError(null);
    setSearchFeedback(null);

    const directCoords = parseDirectCoordinatesInput(clean);
    if (directCoords) {
      applyDirectCoordsIfValid({ lat: directCoords.lat, lng: directCoords.lng });
      return;
    }

    setIsSearching(true);
    try {
      const found = await searchMapCenterViaServer({
        queryText: clean,
        currentUser,
      });
      if (mapRef.current) {
        mapRef.current.setView([found.lat, found.lng], 17);
      }
      placeMarkerRef.current?.(found.lat, found.lng);
      setSearchFeedback(`Localizado no mapa: ${found.label}. Arraste o pino para ajuste fino se desejar.`);
    } catch (err: any) {
      setModalError(
        err?.message || 'Não foi possível localizar o endereço informado. Clique manualmente no mapa.'
      );
    } finally {
      setIsSearching(false);
    }
  };

  const handleUseSiblingPosition = (suggestion: SiblingPositionSuggestion) => {
    if (isSaving) return;
    if (mapRef.current) {
      mapRef.current.setView([suggestion.lat, suggestion.lng], 17);
    }
    placeMarkerRef.current?.(suggestion.lat, suggestion.lng);
    setModalError(null);
    setSearchFeedback(
      `Posição copiada de ${suggestion.alunoNome} (${suggestion.lat.toFixed(6)}, ${suggestion.lng.toFixed(6)}). Clique em Confirmar Posição Manual para gravar.`
    );
  };

  const handleReset = () => {
    setModalError(null);
    setSearchFeedback(null);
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

  const handleConfirmClick = async () => {
    if (selectedLat === null || selectedLng === null || isSaving) return;
    const latNum = Number(Number(selectedLat).toFixed(6));
    const lngNum = Number(Number(selectedLng).toFixed(6));
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      setModalError('Coordenadas selecionadas inválidas. Clique novamente no mapa.');
      return;
    }
    setModalError(null);
    const batchIds =
      applyToBatch && batchSiblings.length > 0
        ? batchSiblings.map((b) => b.aluno.id)
        : undefined;
    try {
      const res = await onConfirm(latNum, lngNum, batchIds);
      if (res === false) {
        setModalError(
          'Não foi possível confirmar no Firestore. Verifique os detalhes no aviso acima ou tente novamente.'
        );
      }
    } catch (err: any) {
      setModalError(err?.message || 'Não foi possível confirmar as coordenadas no Firestore.');
    }
  };

  const displayedError = errorMessage || modalError;
  const primarySuggestion = siblingSuggestions[0] || null;
  const extraSuggestions = siblingSuggestions.slice(1, 4);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-slate-200 w-full max-w-4xl max-h-[94vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-4 sm:px-6 py-3.5 bg-slate-900 text-white flex items-start justify-between gap-3">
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

        {/* Barra de busca por endereço / CEP / coordenadas */}
        <div
          role="search"
          className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleSearchMap();
                }
              }}
              placeholder="Buscar endereço, CEP (ex.: 13015-001) ou coordenadas (ex.: -22.92345, -47.01234)..."
              className="w-full pl-9 pr-3 py-1.5 border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleSearchMap()}
            disabled={isSearching || isSaving}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shrink-0"
          >
            {isSearching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>{isSearching ? 'Buscando...' : 'Buscar no Mapa'}</span>
          </button>
        </div>

        {/* Banner rápido de irmãos / mesmo endereço com coordenadas válidas na RMC */}
        {primarySuggestion && (
          <div className="px-4 py-2 bg-indigo-50 border-b border-indigo-200 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs text-indigo-950">
                <Users className="w-4 h-4 text-indigo-600 shrink-0" />
                <div className="min-w-0">
                  <span className="font-bold">{primarySuggestion.matchLabel}:</span>{' '}
                  <span className="text-indigo-800 truncate">
                    {primarySuggestion.turma} • {primarySuggestion.addressSummary}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleUseSiblingPosition(primarySuggestion)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer shrink-0 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Usar mesma posição de {primarySuggestion.alunoNome} (
                  {primarySuggestion.lat.toFixed(5)}, {primarySuggestion.lng.toFixed(5)})
                </span>
              </button>
            </div>

            {extraSuggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-900">
                <span className="font-semibold text-indigo-700">Outras correspondências:</span>
                {extraSuggestions.map((s) => (
                  <button
                    key={s.alunoId}
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleUseSiblingPosition(s)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-indigo-300 bg-white hover:bg-indigo-100 text-indigo-900 font-semibold cursor-pointer"
                    title={`${s.matchLabel} • ${s.addressSummary}`}
                  >
                    <span>
                      Usar mesma posição de {s.alunoNome} ({s.lat.toFixed(5)}, {s.lng.toFixed(5)})
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {searchFeedback && (
          <div className="px-4 py-1.5 bg-emerald-50 border-b border-emerald-200 text-[11px] font-medium text-emerald-800">
            {searchFeedback}
          </div>
        )}

        {displayedError && (
          <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 flex items-center gap-2 text-xs font-medium text-rose-800">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{displayedError}</span>
          </div>
        )}

        <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              Busque acima, cole coordenadas (lat, lng), clique no mapa ou arraste o pino azul até o portão exato.
            </span>
          </div>
          <div className="font-mono tabular-nums text-slate-800 font-semibold">
            {selectedLat !== null && selectedLng !== null
              ? `${selectedLat.toFixed(6)}, ${selectedLng.toFixed(6)}`
              : 'Nenhum ponto selecionado'}
          </div>
        </div>

        <div className="relative flex-1 min-h-[290px] sm:min-h-[380px] bg-slate-100">
          <div ref={containerRef} className="w-full h-full min-h-[290px] sm:min-h-[380px]" />
        </div>

        {/* Opção de aplicação em lote para irmãos/moradores no mesmo endereço */}
        {batchSiblings.length > 0 && (
          <div className="px-4 sm:px-6 py-2.5 bg-amber-50/80 border-t border-amber-200">
            <label className="flex items-start gap-2.5 text-xs text-slate-900 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyToBatch}
                disabled={isSaving}
                onChange={(e) => setApplyToBatch(e.target.checked)}
                className="mt-0.5 rounded border-amber-400 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
              />
              <div className="min-w-0">
                <span className="font-bold text-slate-900">
                  Aplicar também aos outros {batchSiblings.length}{' '}
                  {batchSiblings.length === 1
                    ? 'irmão/morador no mesmo endereço'
                    : 'irmãos/moradores no mesmo endereço'}
                </span>
                <div className="text-[11px] text-slate-600 truncate">
                  {batchSiblings
                    .map((b) => `${b.aluno.nome} (${b.aluno.turma})`)
                    .join(' • ')}
                </div>
              </div>
            </label>
          </div>
        )}

        <div className="px-4 sm:px-6 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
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
              onClick={() => void handleConfirmClick()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {isSaving
                  ? 'Salvando...'
                  : applyToBatch && batchSiblings.length > 0
                  ? `Confirmar Posição Manual (${1 + batchSiblings.length} alunos)`
                  : 'Confirmar Posição Manual'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
