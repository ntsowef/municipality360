'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import { MapPin, ShieldCheck } from 'lucide-react';
import { useEffect, useRef } from 'react';

import type { ServiceControlTowerQuery } from '@/lib/queries';

type GeographicIntel = ServiceControlTowerQuery['serviceControlTower']['geographicIntelligence'];
type WardFeature = GeographicIntel['wards'][number];

function hotspotColor(level: string): string {
  if (level === 'critical') return '#dc2626';
  if (level === 'elevated') return '#d97706';
  if (level === 'suppressed') return '#64748b';
  return '#059669';
}

function hotspotBadgeClass(level: string): string {
  if (level === 'critical') return 'border-red-200 bg-red-100 text-red-900';
  if (level === 'elevated') return 'border-amber-200 bg-amber-100 text-amber-900';
  if (level === 'suppressed') return 'border-slate-300 bg-slate-100 text-slate-700';
  return 'border-emerald-200 bg-emerald-100 text-emerald-900';
}

export interface ServiceSpatialMapProps {
  intelligence: GeographicIntel;
  selectedWard?: string | null;
  onSelectWard?: (ward: string) => void;
}

/**
 * Interactive MapLibre GL JS ward-level service delivery hotspot map (Phase 4B Sprint 6).
 * Strictly enforces ward-level aggregation (never individual residential coordinates) and small-count
 * suppression (`n < 5`) on executive maps, using an offline GeoJSON style with clean JSDOM degradation.
 */
export function ServiceSpatialMap({ intelligence, selectedWard, onSelectWard }: ServiceSpatialMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const mappableWards = intelligence.wards.filter(
    (w): w is WardFeature & { centroidLat: number; centroidLng: number } =>
      typeof w.centroidLat === 'number' && typeof w.centroidLng === 'number',
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;
    // Skip WebGL init in JSDOM or zero-sized containers.
    if (el.clientWidth === 0 || el.clientHeight === 0) return;

    const abortState = { cancelled: false };
    let map: import('maplibre-gl').Map | null = null;

    void (async () => {
      try {
        const { Map: MapLibreMap } = await import('maplibre-gl');
        if (abortState.cancelled) return;

        const avgLng =
          mappableWards.length > 0
            ? mappableWards.reduce((sum, w) => sum + w.centroidLng, 0) / mappableWards.length
            : 25.55;
        const avgLat =
          mappableWards.length > 0
            ? mappableWards.reduce((sum, w) => sum + w.centroidLat, 0) / mappableWards.length
            : -33.92;

        const wardsGeoJson = {
          type: 'FeatureCollection' as const,
          features: mappableWards.map((w) => ({
            type: 'Feature' as const,
            properties: {
              ward: w.ward,
              region: w.region,
              level: w.hotSpotLevel,
              color: hotspotColor(w.hotSpotLevel),
              isSelected: w.ward === selectedWard ? 1 : 0,
            },
            geometry: {
              type: 'Point' as const,
              coordinates: [w.centroidLng, w.centroidLat],
            },
          })),
        };

        const instance = new MapLibreMap({
          container: el,
          center: [avgLng, avgLat],
          zoom: 10.5,
          attributionControl: false,
          style: {
            version: 8,
            sources: {
              wards: { type: 'geojson', data: wardsGeoJson },
            },
            layers: [
              {
                id: 'bg',
                type: 'background',
                paint: { 'background-color': '#f1f5f9' },
              },
              {
                id: 'ward-halos',
                type: 'circle',
                source: 'wards',
                paint: {
                  'circle-radius': ['case', ['==', ['get', 'isSelected'], 1], 24, 18],
                  'circle-color': ['get', 'color'],
                  'circle-opacity': 0.2,
                },
              },
              {
                id: 'ward-circles',
                type: 'circle',
                source: 'wards',
                paint: {
                  'circle-radius': ['case', ['==', ['get', 'isSelected'], 1], 13, 10],
                  'circle-color': ['get', 'color'],
                  'circle-stroke-width': 2,
                  'circle-stroke-color': '#ffffff',
                },
              },
            ],
          },
        });
        map = instance;

        instance.on('click', 'ward-circles', (ev) => {
          const feature = ev.features?.[0];
          const ward = typeof feature?.properties['ward'] === 'string' ? feature.properties['ward'] : null;
          if (ward && onSelectWard) onSelectWard(ward);
        });
      } catch {
        // Headless / WebGL-disabled environments degrade cleanly to the accessible ward hotspot cards below.
      }
    })();

    return () => {
      abortState.cancelled = true;
      map?.remove();
    };
  }, [mappableWards, onSelectWard, selectedWard]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <MapPin className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          Ward Service Delivery Hotspot Map (MapLibre GL JS · Aggregated Ward Centroids)
        </h3>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-600" /> Critical
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-600" /> Elevated
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" /> Normal
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-500" /> Suppressed (&lt;{' '}
            {intelligence.suppressionThreshold})
          </span>
        </div>
      </div>

      <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
        <span>
          <strong>POPIA Geographic Privacy Guardrail:</strong> {intelligence.privacyNotice}
          {intelligence.smallCountSuppressionApplied && intelligence.suppressedWardCount > 0 ? (
            <span className="ml-1 font-medium text-slate-900">
              ({intelligence.suppressedWardCount} sparse ward
              {intelligence.suppressedWardCount === 1 ? '' : 's'} suppressed below threshold &lt;{' '}
              {intelligence.suppressionThreshold}.)
            </span>
          ) : null}
        </span>
      </div>

      <div
        ref={containerRef}
        role="img"
        aria-label={`Interactive MapLibre GL JS ward hotspot map showing ${intelligence.wards.length} municipal wards`}
        className="mt-3 h-64 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
      />

      {intelligence.wards.length === 0 ? (
        <p className="mt-3 py-4 text-center text-xs text-slate-500">
          No ward-level service delivery data available for mapping yet.
        </p>
      ) : (
        <ul
          aria-label="Ward service hotspot features"
          className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {intelligence.wards.map((w) => (
            <li key={`${w.region}:${w.ward}`}>
              <button
                type="button"
                onClick={() => {
                  onSelectWard?.(w.ward);
                }}
                className={`w-full rounded-lg border p-3 text-left text-xs transition ${
                  selectedWard === w.ward
                    ? 'border-emerald-600 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50 hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{w.ward}</div>
                    <div className="text-[11px] text-slate-500">{w.region}</div>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${hotspotBadgeClass(w.hotSpotLevel)}`}
                  >
                    {w.suppressedSmallCount
                      ? `Suppressed (< ${intelligence.suppressionThreshold})`
                      : w.hotSpotLevel}
                  </span>
                </div>

                {w.suppressedSmallCount ? (
                  <p className="mt-2 text-[11px] italic text-slate-600">
                    Counts suppressed (&lt; {intelligence.suppressionThreshold} requests) to prevent household
                    re-identification.
                  </p>
                ) : (
                  <dl className="mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                    <div>
                      <dt className="text-slate-500">Requests / Backlog</dt>
                      <dd className="font-mono font-semibold text-slate-900">
                        {w.totalRequests ?? '—'} / {w.openBacklogCount ?? '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Breached / Repeats</dt>
                      <dd className="font-mono font-semibold text-rose-800">
                        {w.breachedSlaCount ?? '—'} / {w.repeatFailureCount ?? '—'}
                      </dd>
                    </div>
                  </dl>
                )}

                {typeof w.centroidLat === 'number' && typeof w.centroidLng === 'number' ? (
                  <div className="mt-1.5 font-mono text-[10px] text-slate-500">
                    Approx. ward centroid (~1 km): {w.centroidLat.toFixed(2)}°, {w.centroidLng.toFixed(2)}°
                  </div>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
