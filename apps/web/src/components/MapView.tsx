'use client';

/**
 * Map: Leaflet for the markers/geofences, drawn on top of a modern vector
 * base map from OpenFreeMap (free, no API key, no usage limits).
 * Two styles: a calm light map (default) and a detailed street map.
 */
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';

// The map engine draws in a background worker; its file is copied into
// public/maplibre on every build (see "copy-map-worker" in package.json).
setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');

import type { CurrentShift, Site } from '@/lib/supabase';

type Props = {
  sites: Site[];
  people?: CurrentShift[];
  /** Geofence being created/edited, drawn dashed. */
  draft?: { lat: number; lng: number; radius_m: number } | null;
  /** Called when the map is clicked (used to place a job site). */
  onPick?: (lat: number, lng: number) => void;
  /** Move the map here when it changes. */
  focus?: { lat: number; lng: number; zoom?: number } | null;
  /** Breadcrumb trail for one shift, oldest point first. */
  trail?: TrailPoint[] | null;
  /** Where the shift started and ended (shown as IN / OUT pins with the time). */
  ends?: ShiftEnd[];
  /** Live route lines for several people (Live tab), oldest point first. */
  routes?: { id: string; points: TrailPoint[] }[];
  className?: string;
};

export type TrailPoint = { lat: number; lng: number; recorded_at: string; inside_site: boolean | null };
export type ShiftEnd = { kind: 'in' | 'out'; lat: number; lng: number; label: string };

/** No location for this long between two points = a gap (drawn grey and dotted). */
const GAP_MS = 5 * 60 * 1000;

/** A labelled pin for clock-in / clock-out. */
function endIcon(kind: 'in' | 'out', label: string) {
  const color = kind === 'in' ? COLORS.inside : COLORS.outside;
  return L.divIcon({
    className: '',
    iconSize: [0, 0],
    html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 2px 3px rgba(0,0,0,.3))">
      <div style="white-space:nowrap;background:${color};color:#fff;font:600 11px/1 system-ui,sans-serif;padding:5px 7px;border-radius:6px">${escapeHtml(label)}</div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${color}"></div>
    </div>`,
  });
}

const US_CENTER: L.LatLngTuple = [39.5, -98.35];
const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  streets: 'https://tiles.openfreemap.org/styles/liberty',
} as const;
type StyleName = keyof typeof STYLES;
const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

/** True when the device can draw the vector map smoothly (real graphics chip, not software rendering). */
let fastGraphics: boolean | null = null;
function hasFastGraphics() {
  if (fastGraphics === null) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
      fastGraphics = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      fastGraphics = false;
    }
  }
  return fastGraphics;
}

const COLORS = { site: '#111827', inactive: '#9ca3af', inside: '#059669', outside: '#dc2626', trail: '#4f46e5', draft: '#d97706' };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('') || '?';

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A round avatar pin with the person's initials and a status ring. */
function personIcon(name: string, inside: boolean) {
  const color = inside ? COLORS.inside : COLORS.outside;
  return L.divIcon({
    className: '',
    iconSize: [36, 44],
    iconAnchor: [18, 44],
    tooltipAnchor: [0, -40],
    html: `<div style="display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 2px 4px rgba(0,0,0,.25))">
      <div style="width:34px;height:34px;border-radius:9999px;background:#fff;border:3px solid ${color};display:flex;align-items:center;justify-content:center;font:600 12px/1 system-ui,sans-serif;color:#111827">${escapeHtml(initials(name))}</div>
      <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid ${color};margin-top:-1px"></div>
    </div>`,
  });
}

/** Small label pin in the middle of a job site. */
function siteIcon(name: string, active: boolean) {
  return L.divIcon({
    className: '',
    iconSize: [0, 0],
    html: `<div style="position:absolute;left:0;top:0;width:max-content;transform:translate(-50%,-50%);white-space:nowrap;background:${active ? COLORS.site : COLORS.inactive};color:#fff;font:600 11px/1 system-ui,sans-serif;padding:5px 8px;border-radius:6px;box-shadow:0 1px 3px rgba(0,0,0,.3)">${escapeHtml(name)}</div>`,
  });
}

/**
 * Draws a route as a line: indigo while on site, red (dashed) where the person was outside the geofence.
 */
function drawRoute(layer: L.LayerGroup, points: TrailPoint[], weight: number, opacity: number) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const off = b.inside_site === false || a.inside_site === false;
    const gap = new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime() > GAP_MS;
    L.polyline(
      [
        [a.lat, a.lng],
        [b.lat, b.lng],
      ],
      {
        color: gap ? COLORS.inactive : off ? COLORS.outside : COLORS.trail,
        weight: gap ? Math.max(2, weight - 1) : weight,
        opacity,
        dashArray: gap ? '2 7' : off ? '6 6' : undefined,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      },
    ).addTo(layer);
  }
}

export default function MapView({ sites, people = [], draft, onPick, focus, trail, ends, routes, className }: Props) {
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseRef = useRef<L.Layer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const trailLayerRef = useRef<L.LayerGroup | null>(null);
  const fittedRef = useRef(false);
  const trailFittedRef = useRef(false);
  const onPickRef = useRef(onPick);
  const [style, setStyle] = useState<StyleName>('light');

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, { zoomControl: false, attributionControl: true }).setView(US_CENTER, 4);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.attributionControl.setPrefix(false);
    map.on('click', (e: L.LeafletMouseEvent) => onPickRef.current?.(e.latlng.lat, e.latlng.lng));
    routeLayerRef.current = L.layerGroup().addTo(map); // under the people pins
    layerRef.current = L.layerGroup().addTo(map);
    trailLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      baseRef.current = null;
      routeLayerRef.current = null;
      layerRef.current = null;
      trailLayerRef.current = null;
      fittedRef.current = false;
    };
  }, []);

  // Base map style (light / streets).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseRef.current) map.removeLayer(baseRef.current);
    let base: L.Layer;
    let attribution: string;
    if (hasFastGraphics()) {
      base = maplibreGL({ style: STYLES[style], attributionControl: false } as Parameters<typeof maplibreGL>[0]);
      attribution = ATTRIBUTION;
    } else {
      // No graphics acceleration (some older/cheap phones, emulators): use light-weight
      // image tiles so the app never freezes. "Map" gets a soft, muted look to match.
      base = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        className: style === 'light' ? 'map-tiles-muted' : '',
      });
      attribution = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
    }
    base.addTo(map);
    map.attributionControl.addAttribution(attribution);
    baseRef.current = base;
    return () => {
      map.attributionControl.removeAttribution(attribution);
    };
  }, [style]);

  // Redraw sites, people and the draft geofence whenever they change.
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds: L.LatLngTuple[] = [];

    for (const s of sites) {
      const color = s.active ? COLORS.site : COLORS.inactive;
      L.circle([s.lat, s.lng], { radius: s.radius_m, color, weight: 1.5, opacity: 0.6, fillColor: color, fillOpacity: 0.08 })
        .bindTooltip(`${s.name}${s.active ? '' : ' (inactive)'} · ${s.radius_m} m geofence`)
        .addTo(layer);
      L.marker([s.lat, s.lng], { icon: siteIcon(s.name, s.active), interactive: false, keyboard: false }).addTo(layer);
      bounds.push([s.lat, s.lng]);
    }

    for (const p of people) {
      if (p.last_lat == null || p.last_lng == null) continue;
      L.marker([p.last_lat, p.last_lng], { icon: personIcon(p.full_name || 'Employee', p.last_inside), zIndexOffset: 1000 })
        .bindTooltip(`${p.full_name || 'Employee'} · ${p.last_inside ? 'at' : 'OUTSIDE'} ${p.site_name ?? 'site'}`, { direction: 'top' })
        .addTo(layer);
      bounds.push([p.last_lat, p.last_lng]);
    }

    if (draft) {
      L.circle([draft.lat, draft.lng], {
        radius: draft.radius_m,
        color: COLORS.draft,
        dashArray: '6 6',
        weight: 2,
        fillOpacity: 0.12,
      }).addTo(layer);
    }

    // Zoom to fit everything the first time there is something to show.
    if (!fittedRef.current && bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds).pad(0.3), { maxZoom: 16 });
      fittedRef.current = true;
    }
  }, [sites, people, draft]);

  // Breadcrumb trail: a line through every point, red dots where they were off site.
  useEffect(() => {
    const map = mapRef.current;
    const layer = trailLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const pins = ends ?? [];
    for (const e of pins) L.marker([e.lat, e.lng], { icon: endIcon(e.kind, e.label), zIndexOffset: 1000 }).addTo(layer);
    const route = trail ?? [];
    if (route.length === 0 && pins.length === 0) return;

    const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const line: L.LatLngTuple[] = [...route.map((p): L.LatLngTuple => [p.lat, p.lng]), ...pins.map((e): L.LatLngTuple => [e.lat, e.lng])];
    drawRoute(layer, route, 4, 0.8);
    route.forEach((p, i) => {
      const trail = route;
      const isEnd = i === 0 || i === trail.length - 1;
      L.circleMarker([p.lat, p.lng], {
        radius: isEnd ? 7 : 3.5,
        color: '#fff',
        weight: isEnd ? 2.5 : 1,
        fillColor: p.inside_site === false ? COLORS.outside : COLORS.trail,
        fillOpacity: 1,
      })
        .bindTooltip(`${i === 0 ? 'Start · ' : i === trail.length - 1 ? 'Latest · ' : ''}${time(p.recorded_at)}${p.inside_site === false ? ' · off site' : ''}`)
        .addTo(layer);
    });
    // Fit the route the first time it's shown; live updates keep the view where the manager left it.
    if (!trailFittedRef.current) {
      map.fitBounds(L.latLngBounds(line).pad(0.4), { maxZoom: 17 });
      trailFittedRef.current = true;
    }
  }, [trail, ends]);

  // Everyone's route on the Live map.
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const r of routes ?? []) drawRoute(layer, r.points, 3, 0.55);
  }, [routes]);

  useEffect(() => {
    if (focus && mapRef.current) {
      mapRef.current.setView([focus.lat, focus.lng], focus.zoom ?? 17);
    }
  }, [focus]);

  return (
    <div className={`relative overflow-hidden ${className ?? 'h-[480px] w-full rounded-lg border border-gray-200'}`}>
      <div ref={containerRef} className="absolute inset-0" />
      <div className="absolute left-3 top-3 z-[500] flex rounded-md bg-white/95 p-0.5 text-xs font-medium shadow-sm ring-1 ring-gray-200 backdrop-blur">
        {(['light', 'streets'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStyle(s)}
            className={`rounded px-2.5 py-1 capitalize ${style === s ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'}`}
          >
            {s === 'light' ? 'Map' : 'Streets'}
          </button>
        ))}
      </div>
    </div>
  );
}
