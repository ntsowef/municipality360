'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { MapPin } from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { ResearchMunicipalityMapPointsQuery } from '@/lib/queries';

type MapPoint = ResearchMunicipalityMapPointsQuery['researchMunicipalityMapPoints'][number];

/** Simplified public outline of South Africa (WGS 84) for offline MapLibre GL JS context without external tile servers. */
const SOUTH_AFRICA_OUTLINE_GEOJSON = {
  type: 'FeatureCollection' as const,
  features: [
    {
      type: 'Feature' as const,
      properties: { name: 'South Africa' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [16.45, -28.58],
            [17.95, -32.75],
            [18.35, -34.36],
            [20.0, -34.83],
            [22.45, -34.05],
            [25.62, -33.98],
            [27.91, -33.03],
            [29.55, -31.6],
            [31.05, -29.85],
            [32.89, -26.86],
            [31.98, -25.95],
            [31.3, -22.42],
            [29.4, -22.12],
            [26.5, -23.72],
            [25.6, -25.65],
            [22.8, -25.25],
            [20.0, -24.75],
            [20.0, -28.45],
            [16.45, -28.58],
          ],
        ],
      },
    },
  ],
};

function auditColor(code: string | null): string {
  if (code === 'unqualified') return '#059669';
  if (code === 'unqualified_emphasis_of_matter') return '#0284c7';
  if (code === 'qualified') return '#d97706';
  if (code) return '#dc2626';
  return '#64748b';
}

function formatMapMetric(val: string | null | undefined, unit: string): string {
  if (!val) return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return val;
  if (unit === '%') return `${n.toFixed(2)}%`;
  if (unit === 'months') return `${n.toFixed(2)} mo`;
  if (unit.startsWith('ZAR')) {
    return `R ${n.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}${unit === 'ZAR/capita' ? '/cap' : unit === 'ZAR/household' ? '/hh' : ''}`;
  }
  return n.toFixed(2);
}

export interface ResearchSpatialMapProps {
  points: readonly MapPoint[];
  selectedCode?: string | null;
  onSelectMunicipality?: (demarcationCode: string) => void;
}

/**
 * Interactive MapLibre GL JS spatial comparison map for South African municipalities (Phase 2 Sprint 4).
 * Uses an offline GeoJSON style (no external API keys or tile servers) and degrades cleanly in headless/jsdom tests.
 */
export function ResearchSpatialMap({ points, selectedCode, onSelectMunicipality }: ResearchSpatialMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;
    // Skip WebGL init in jsdom / zero-sized containers
    if (el.clientWidth === 0 || el.clientHeight === 0) return;

    const abortState = { cancelled: false };
    let map: import('maplibre-gl').Map | null = null;
    void (async () => {
      try {
        const { Map: MapLibreMap } = await import('maplibre-gl');
        if (abortState.cancelled) return;
        const pointsGeoJson = {
          type: 'FeatureCollection' as const,
          features: points.map((p) => ({
            type: 'Feature' as const,
            properties: {
              code: p.demarcationCode,
              name: p.municipalityName,
              metric: formatMapMetric(p.metricValue, p.metricUnit),
              audit: p.auditOpinionLabel ?? 'Unavailable',
              color: auditColor(p.auditOpinionCode),
              isSelected: p.demarcationCode === selectedCode ? 1 : 0,
            },
            geometry: {
              type: 'Point' as const,
              coordinates: [p.centroidLng, p.centroidLat],
            },
          })),
        };

        const instance = new MapLibreMap({
          container: el,
          center: [24.7, -29.2],
          zoom: 4.3,
          attributionControl: false,
          style: {
            version: 8,
            sources: {
              saOutline: { type: 'geojson', data: SOUTH_AFRICA_OUTLINE_GEOJSON },
              metros: { type: 'geojson', data: pointsGeoJson },
            },
            layers: [
              {
                id: 'bg',
                type: 'background',
                paint: { 'background-color': '#f1f5f9' },
              },
              {
                id: 'sa-fill',
                type: 'fill',
                source: 'saOutline',
                paint: { 'fill-color': '#e2e8f0', 'fill-opacity': 0.85 },
              },
              {
                id: 'sa-line',
                type: 'line',
                source: 'saOutline',
                paint: { 'line-color': '#94a3b8', 'line-width': 1.5 },
              },
              {
                id: 'metro-circles',
                type: 'circle',
                source: 'metros',
                paint: {
                  'circle-radius': ['case', ['==', ['get', 'isSelected'], 1], 12, 9],
                  'circle-color': ['get', 'color'],
                  'circle-stroke-width': 2,
                  'circle-stroke-color': '#ffffff',
                },
              },
            ],
          },
        });
        map = instance;

        instance.on('click', 'metro-circles', (ev) => {
          const feature = ev.features?.[0];
          const code = typeof feature?.properties['code'] === 'string' ? feature.properties['code'] : null;
          if (code && onSelectMunicipality) onSelectMunicipality(code);
        });
      } catch {
        // Headless / WebGL-disabled browsers cleanly fall back to the accessible spatial summary grid below.
      }
    })();

    return () => {
      abortState.cancelled = true;
      map?.remove();
    };
  }, [onSelectMunicipality, points, selectedCode]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          Spatial Municipal Comparison (MapLibre GL JS · WGS 84 Civic Centroids)
        </h4>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" /> Clean
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-600" /> Unqualified (EoM)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-600" /> Qualified
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        role="img"
        aria-label={`Interactive MapLibre GL JS spatial map displaying ${points.length} South African municipalities`}
        className="mt-3 h-64 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
      />

      <ul aria-label="Spatial municipal markers" className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {points.map((p) => (
          <li key={p.demarcationCode}>
            <button
              type="button"
              onClick={() => {
                onSelectMunicipality?.(p.demarcationCode);
              }}
              className={`w-full rounded-lg border px-3 py-2 text-left text-xs transition ${
                selectedCode === p.demarcationCode
                  ? 'border-emerald-600 bg-emerald-50'
                  : 'border-slate-200 bg-slate-50 hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-slate-900">
                  {p.demarcationCode} ({p.provinceCode})
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-800">
                  {formatMapMetric(p.metricValue, p.metricUnit)}
                </span>
              </div>
              <div className="truncate text-[11px] text-slate-600">{p.municipalityName}</div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                {p.centroidLat.toFixed(2)}°, {p.centroidLng.toFixed(2)}° ·{' '}
                {p.auditOpinionLabel ?? 'Audit unavailable'}
              </div>
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-2 text-[11px] text-slate-600">
        Uses public WGS 84 civic centre coordinates pending Municipal Demarcation Board (MDB) MultiPolygon
        redistribution licence verification (D-09).
      </p>
    </div>
  );
}
