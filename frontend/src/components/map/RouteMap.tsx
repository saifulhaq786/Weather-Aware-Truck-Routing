import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Map, {
  AttributionControl,
  Layer,
  Marker,
  NavigationControl,
  ScaleControl,
  Source,
} from '@vis.gl/react-maplibre';
import type { MapLayerMouseEvent, MapRef } from '@vis.gl/react-maplibre';
import { Navigation2 } from 'lucide-react';
import { type Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

if (typeof window !== 'undefined' && maplibreWorkerUrl) {
  setWorkerUrl(maplibreWorkerUrl);
}
import {
  createHeatmapEngine,
  type HeatmapEngineState,
  paintHeatmapImageData,
  renderHeatmapFrame,
  updateEngineTheme,
} from '../../map/heatmapEngine';
import { useTripStore } from '../../store/useTripStore';
import { CorridorAnalyticsDeck } from '../routes/CorridorAnalyticsDeck';
import { CheckpointInspector } from './CheckpointInspector';
import { LayerSwitcher } from './LayerSwitcher';
import { MapLegend } from './MapLegend';
import { NavigationHudBanner } from './NavigationHudBanner';

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dl = toRad(lng2 - lng1);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function getBoundsFromLngLatCoords(
  coords: Array<[number, number]>,
  fallbackBbox?: [number, number, number, number]
): [[number, number], [number, number]] {
  if (coords.length >= 2) {
    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const [lng, lat] of coords) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return [
      [minLng, minLat],
      [maxLng, maxLat],
    ];
  }
  const [w, s, e, n] = fallbackBbox ?? [-120, 25, -70, 49];
  return [
    [w, s],
    [e, n],
  ];
}
import {
  buildCheckpointsGeoJson,
  buildRoutesGeoJson,
  FALLBACK_BLANK_STYLE,
  FALLBACK_LIGHT_STYLE,
  findRoadOrLabelBeforeId,
  getRiskCircleColorExpression,
  SATELLITE_STYLE,
} from './MapStyleLayers';

const STYLE_DARK =
  (import.meta.env.VITE_MAP_STYLE_DARK as string | undefined) ||
  'https://tiles.openfreemap.org/styles/dark';
const STYLE_LIBERTY =
  (import.meta.env.VITE_MAP_STYLE_LIGHT as string | undefined) ||
  'https://tiles.openfreemap.org/styles/liberty';
const STYLE_POSITRON = 'https://tiles.openfreemap.org/styles/positron';

interface HoverPillState {
  x: number;
  y: number;
  mile: number;
  risk: string;
  wind: number;
  rain: number;
  snow: number;
}

export function RouteMap() {
  const analysis = useTripStore((s) => s.analysis);
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const mapPickTarget = useTripStore((s) => s.mapPickTarget);
  const selectedRouteId = useTripStore((s) => s.selectedRouteId);
  const hoveredRouteId = useTripStore((s) => s.hoveredRouteId);
  const selectedCheckpointIndex = useTripStore((s) => s.selectedCheckpointIndex);
  const heatmapMetric = useTripStore((s) => s.heatmapMetric);
  const heatmapVisible = useTripStore((s) => s.heatmapVisible);
  const heatmapOpacity = useTripStore((s) => s.heatmapOpacity);
  const sliderHour = useTripStore((s) => s.sliderHour);
  const resolvedTheme = useTripStore((s) => s.resolvedTheme);

  const setSelectedRouteId = useTripStore((s) => s.setSelectedRouteId);
  const setSelectedCheckpointIndex = useTripStore((s) => s.setSelectedCheckpointIndex);
  const setMapPickTarget = useTripStore((s) => s.setMapPickTarget);
  const pickLocationFromMap = useTripStore((s) => s.pickLocationFromMap);
  const activeStepIndex = useTripStore((s) => s.activeStepIndex);
  const autoRotateCamera = useTripStore((s) => s.autoRotateCamera);

  const mapWrapperRef = useRef<MapRef | null>(null);
  const nativeMapRef = useRef<MapLibreMap | null>(null);
  const engineRef = useRef<HeatmapEngineState | null>(null);

  const [styleLoadFailed, setStyleLoadFailed] = useState(false);
  const [webglLost, setWebglLost] = useState(false);
  const [beforeId, setBeforeId] = useState<string | undefined>(undefined);
  const [hoverPill, setHoverPill] = useState<HoverPillState | null>(null);
  const [cursorPointer, setCursorPointer] = useState(false);
  const [mapVersion, setMapVersion] = useState(0);
  const [mapReadyCount, setMapReadyCount] = useState(0);

  const basemapStyle = useTripStore((s) => s.basemapStyle);
  const mapProjection = useTripStore((s) => s.mapProjection);
  const fitBoundsNonce = useTripStore((s) => s.fitBoundsNonce);

  const mapStyle = styleLoadFailed
    ? resolvedTheme === 'dark'
      ? FALLBACK_BLANK_STYLE
      : FALLBACK_LIGHT_STYLE
    : basemapStyle === 'satellite'
      ? SATELLITE_STYLE
      : basemapStyle === 'dark' || (resolvedTheme === 'dark' && basemapStyle !== 'positron')
        ? STYLE_DARK
        : basemapStyle === 'positron'
          ? STYLE_POSITRON
          : STYLE_LIBERTY;

  // Build imperative heatmap engine once whenever trip payload changes
  useEffect(() => {
    if (!analysis) {
      engineRef.current = null;
      return;
    }
    engineRef.current = createHeatmapEngine(analysis.heatmap, resolvedTheme);
    renderHeatmapFrame(engineRef.current, sliderHour, heatmapMetric, nativeMapRef.current);
  }, [analysis]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update LUT colors immediately on theme change
  useEffect(() => {
    if (!engineRef.current) return;
    updateEngineTheme(engineRef.current, resolvedTheme);
    renderHeatmapFrame(engineRef.current, sliderHour, heatmapMetric, nativeMapRef.current);
  }, [resolvedTheme, sliderHour, heatmapMetric]);

  useEffect(() => {
    setStyleLoadFailed(false);
  }, [basemapStyle, resolvedTheme]);

  useEffect(() => {
    if (!mapPickTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMapPickTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mapPickTarget, setMapPickTarget]);

  // Pre-analysis auto-focus: fly to single picked place OR frame & orient Origin -> Destination
  useEffect(() => {
    const map = nativeMapRef.current;
    if (!map || analysis) return;
    if (origin && destination) {
      const isDesktop = window.innerWidth >= 1024;
      const corridorBearing = computeBearingDeg(
        origin.lat,
        origin.lng,
        destination.lat,
        destination.lng
      );
      map.fitBounds(
        [
          [Math.min(origin.lng, destination.lng), Math.min(origin.lat, destination.lat)],
          [Math.max(origin.lng, destination.lng), Math.max(origin.lat, destination.lat)],
        ],
        {
          padding: isDesktop
            ? { top: 100, right: 68, bottom: 150, left: 68 }
            : { top: 90, right: 28, bottom: 230, left: 28 },
          bearing: autoRotateCamera ? corridorBearing : 0,
          pitch: autoRotateCamera ? 24 : 0,
          duration: 850,
          maxZoom: 11,
        }
      );
    } else if (origin || destination) {
      const target = origin ?? destination;
      if (target) {
        map.flyTo({
          center: [target.lng, target.lat],
          zoom: Math.max(map.getZoom(), 8.5),
          pitch: 20,
          bearing: 0,
          duration: 800,
          essential: true,
        });
      }
    }
  }, [origin, destination, analysis, autoRotateCamera, mapReadyCount]);

  // Fit bounds & orient along active route whenever analysis loads, route switches, or Fit is clicked
  useEffect(() => {
    const map = nativeMapRef.current;
    if (!map || !analysis || activeStepIndex !== null) return;
    const routeObj =
      analysis.routes.find(
        (r) => r.route_id === (selectedRouteId ?? analysis.recommended_route_id)
      ) ?? analysis.routes[0];
    const bounds = getBoundsFromLngLatCoords(
      routeObj?.geometry_geojson.coordinates ?? [],
      analysis.heatmap.grid.bbox
    );
    const corridorBearing = computeBearingDeg(
      analysis.origin.lat,
      analysis.origin.lng,
      analysis.destination.lat,
      analysis.destination.lng
    );
    const isDesktop = window.innerWidth >= 1024;
    map.fitBounds(bounds, {
      padding: isDesktop
        ? { top: 96, right: 56, bottom: 165, left: 56 }
        : { top: 90, right: 24, bottom: 220, left: 24 },
      bearing: autoRotateCamera ? corridorBearing : 0,
      pitch: autoRotateCamera ? 24 : 0,
      duration: 750,
    });
  }, [analysis, selectedRouteId, fitBoundsNonce, autoRotateCamera, activeStepIndex, mapReadyCount]);

  // Google-Maps turn-by-turn camera follow + checkpoint inspection auto-focus
  useEffect(() => {
    const map = nativeMapRef.current;
    if (!map || !analysis) return;
    const routeObj =
      analysis.routes.find(
        (r) => r.route_id === (selectedRouteId ?? analysis.recommended_route_id)
      ) ?? analysis.routes[0];
    if (!routeObj) return;

    if (activeStepIndex !== null && routeObj.directions) {
      const step = routeObj.directions[activeStepIndex];
      if (step) {
        map.flyTo({
          center: [step.lng, step.lat],
          zoom: step.maneuver === 'arrive' ? 13.5 : 11.8,
          bearing: autoRotateCamera ? step.bearing_deg : 0,
          pitch: 52,
          duration: 850,
          essential: true,
        });
      }
      return;
    }

    if (selectedCheckpointIndex !== null) {
      const cp = routeObj.checkpoints.find((c) => c.checkpoint_index === selectedCheckpointIndex);
      if (cp) {
        map.easeTo({
          center: [cp.lng, cp.lat],
          zoom: Math.max(map.getZoom(), 7.8),
          bearing:
            autoRotateCamera && cp.route_bearing_deg != null
              ? cp.route_bearing_deg
              : map.getBearing(),
          pitch: autoRotateCamera ? 34 : map.getPitch(),
          duration: 550,
        });
      }
    }
  }, [analysis, selectedRouteId, activeStepIndex, selectedCheckpointIndex, autoRotateCamera]);

  const initialHeatmapUrl = useMemo(() => {
    if (!analysis) return undefined;
    const tempEngine = createHeatmapEngine(analysis.heatmap, resolvedTheme);
    const imgData = paintHeatmapImageData(tempEngine, 0, heatmapMetric);
    const canvas = document.createElement('canvas');
    canvas.width = imgData.width;
    canvas.height = imgData.height;
    const ctx = canvas.getContext('2d');
    ctx?.putImageData(imgData, 0, 0);
    return canvas.toDataURL();
  }, [analysis]); // eslint-disable-line react-hooks/exhaustive-deps

  const routesGeoJson = useMemo(() => (analysis ? buildRoutesGeoJson(analysis) : null), [analysis]);
  const checkpointsGeoJson = useMemo(
    () => (analysis ? buildCheckpointsGeoJson(analysis) : null),
    [analysis]
  );
  const riskColorExpr = useMemo(() => getRiskCircleColorExpression(resolvedTheme), [resolvedTheme]);

  const syncBeforeId = useCallback((map: MapLibreMap) => {
    setBeforeId(findRoadOrLabelBeforeId(map));
  }, []);

  const handleLoad = useCallback(() => {
    const map = mapWrapperRef.current?.getMap() ?? null;
    nativeMapRef.current = map;
    if (!map) return;
    syncBeforeId(map);

    const canvas = map.getCanvas();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      setWebglLost(true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      setWebglLost(false);
    });

    if (engineRef.current) {
      renderHeatmapFrame(engineRef.current, sliderHour, heatmapMetric, map);
    }
    setMapReadyCount((c) => c + 1);
  }, [syncBeforeId, sliderHour, heatmapMetric]);

  const handleMouseMove = useCallback((e: MapLayerMouseEvent) => {
    const map = nativeMapRef.current;
    if (!map) return;
    const features = e.features ?? [];
    const cpFeat = features.find((f) => f.layer?.id?.startsWith('checkpoints-'));
    if (cpFeat && cpFeat.properties) {
      setCursorPointer(true);
      setHoverPill({
        x: e.point.x,
        y: e.point.y,
        mile: Number(cpFeat.properties.mile_marker ?? 0),
        risk: String(cpFeat.properties.final_risk ?? 'LOW'),
        wind: Number(cpFeat.properties.wind_mph ?? 0),
        rain: Number(cpFeat.properties.rain_in_hr ?? 0),
        snow: Number(cpFeat.properties.snow_in_hr ?? 0),
      });
      return;
    }
    const routeFeat = features.find((f) => f.layer?.id === 'routes-hitarea');
    setCursorPointer(Boolean(routeFeat));
    setHoverPill(null);
  }, []);

  const handleClick = useCallback(
    (e: MapLayerMouseEvent) => {
      if (mapPickTarget) {
        void pickLocationFromMap(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      const features = e.features ?? [];
      const cpFeat = features.find((f) => f.layer?.id?.startsWith('checkpoints-'));
      if (cpFeat && cpFeat.properties) {
        const routeId = String(cpFeat.properties.route_id ?? '');
        const cpIdx = Number(cpFeat.properties.checkpoint_index ?? 0);
        if (routeId) setSelectedRouteId(routeId);
        setSelectedCheckpointIndex(cpIdx);
        return;
      }
      const routeFeat = features.find((f) => f.layer?.id === 'routes-hitarea');
      if (routeFeat && routeFeat.properties?.route_id) {
        setSelectedRouteId(String(routeFeat.properties.route_id));
      }
    },
    [mapPickTarget, pickLocationFromMap, setSelectedCheckpointIndex, setSelectedRouteId]
  );

  const activeRouteId = selectedRouteId ?? analysis?.recommended_route_id ?? '';
  const highlightRouteId = hoveredRouteId ?? activeRouteId;
  const originMarkerPoint = analysis?.origin ?? origin;
  const destMarkerPoint = analysis?.destination ?? destination;
  const activeRouteObj = useMemo(
    () =>
      analysis
        ? (analysis.routes.find((r) => r.route_id === activeRouteId) ?? analysis.routes[0])
        : undefined,
    [analysis, activeRouteId]
  );
  const activeNavStep =
    activeStepIndex !== null && activeRouteObj?.directions
      ? activeRouteObj.directions[activeStepIndex]
      : undefined;
  const previewLineGeoJson = useMemo(
    () =>
      !analysis && origin && destination
        ? {
            type: 'FeatureCollection' as const,
            features: [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: {
                  type: 'LineString' as const,
                  coordinates: [
                    [origin.lng, origin.lat],
                    [destination.lng, destination.lat],
                  ],
                },
              },
            ],
          }
        : null,
    [analysis, origin, destination]
  );

  const heatmapCoords:
    [[number, number], [number, number], [number, number], [number, number]] | null = analysis
    ? [
        [analysis.heatmap.grid.bbox[0], analysis.heatmap.grid.bbox[3]],
        [analysis.heatmap.grid.bbox[2], analysis.heatmap.grid.bbox[3]],
        [analysis.heatmap.grid.bbox[2], analysis.heatmap.grid.bbox[1]],
        [analysis.heatmap.grid.bbox[0], analysis.heatmap.grid.bbox[1]],
      ]
    : null;

  return (
    <div className="relative h-full w-full overflow-hidden">
      <Map
        key={mapVersion}
        ref={mapWrapperRef}
        initialViewState={{ longitude: -98.5, latitude: 39.8, zoom: 3.1 }}
        projection={mapProjection}
        mapStyle={mapStyle}
        attributionControl={false}
        interactiveLayerIds={
          analysis && !mapPickTarget
            ? [
                'checkpoints-critical',
                'checkpoints-detail',
                'checkpoints-every-5th',
                'routes-hitarea',
              ]
            : undefined
        }
        cursor={mapPickTarget ? 'crosshair' : cursorPointer ? 'pointer' : 'grab'}
        onLoad={handleLoad}
        onStyleData={() => {
          const map = mapWrapperRef.current?.getMap();
          if (map) {
            nativeMapRef.current = map;
            syncBeforeId(map);
            if (engineRef.current) {
              renderHeatmapFrame(engineRef.current, sliderHour, heatmapMetric, map);
            }
          }
        }}
        onError={(evt) => {
          const msg = evt.error instanceof Error ? evt.error.message : String(evt.error ?? '');
          const map = mapWrapperRef.current?.getMap();
          const hasLoadedBasemap = (map?.getStyle()?.layers?.length ?? 0) > 2;
          console.warn('[SpotterMap] Map error:', msg);
          // Only drop to blank fallback if the basemap style itself failed to load cleanly.
          if (!styleLoadFailed && !hasLoadedBasemap) {
            setStyleLoadFailed(true);
          }
        }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setHoverPill(null);
          setCursorPointer(false);
        }}
        onClick={handleClick}
        style={{ width: '100%', height: '100%' }}
      >
        <NavigationControl position="top-left" showCompass visualizePitch />
        <ScaleControl position="top-left" unit="imperial" />
        <AttributionControl
          position="bottom-right"
          customAttribution="Weather: Open-Meteo (CC BY 4.0) · Geocoding: Geoapify"
        />

        {analysis && heatmapCoords && initialHeatmapUrl && (
          <Source
            id="corridor-weather"
            type="image"
            url={initialHeatmapUrl}
            coordinates={heatmapCoords}
          >
            <Layer
              id="corridor-weather-raster"
              type="raster"
              beforeId={beforeId}
              layout={{ visibility: heatmapVisible ? 'visible' : 'none' }}
              paint={{
                'raster-opacity': heatmapOpacity,
                'raster-resampling': 'linear',
                'raster-fade-duration': 0,
              }}
            />
          </Source>
        )}

        {previewLineGeoJson && (
          <Source id="preview-corridor" type="geojson" data={previewLineGeoJson}>
            <Layer
              id="preview-corridor-line"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedTheme === 'dark' ? '#38BDF8' : '#0284C7',
                'line-width': 3.5,
                'line-opacity': 0.8,
                'line-dasharray': [2, 2],
              }}
            />
          </Source>
        )}

        {routesGeoJson && (
          <Source id="routes" type="geojson" data={routesGeoJson}>
            <Layer
              id="routes-casing-alt"
              type="line"
              filter={['!=', ['get', 'route_id'], highlightRouteId]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedTheme === 'dark' ? '#0F172A' : '#FFFFFF',
                'line-width': 7,
                'line-opacity': 0.55,
              }}
            />
            <Layer
              id="routes-line-alt"
              type="line"
              filter={['!=', ['get', 'route_id'], highlightRouteId]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedTheme === 'dark' ? '#94A3B8' : '#64748B',
                'line-width': 4,
                'line-opacity': 0.72,
                'line-dasharray': [2, 1.5],
              }}
            />
            <Layer
              id="routes-casing-selected"
              type="line"
              filter={['==', ['get', 'route_id'], highlightRouteId]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedTheme === 'dark' ? '#0F172A' : '#FFFFFF',
                'line-width': 10,
                'line-opacity': 0.9,
              }}
            />
            <Layer
              id="routes-line-selected"
              type="line"
              filter={['==', ['get', 'route_id'], highlightRouteId]}
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{
                'line-color': resolvedTheme === 'dark' ? '#38BDF8' : '#0284C7',
                'line-width': 6,
                'line-opacity': 1,
              }}
            />
            <Layer
              id="routes-hitarea"
              type="line"
              paint={{ 'line-color': '#000000', 'line-width': 18, 'line-opacity': 0 }}
            />
          </Source>
        )}

        {checkpointsGeoJson && (
          <Source id="checkpoints" type="geojson" data={checkpointsGeoJson}>
            <Layer
              id="checkpoints-every-5th"
              type="circle"
              minzoom={0}
              maxzoom={8}
              filter={[
                'all',
                ['in', ['get', 'final_risk'], ['literal', ['LOW', 'MODERATE']]],
                ['==', ['%', ['get', 'checkpoint_index'], 5], 0],
              ]}
              paint={{
                'circle-color': riskColorExpr,
                'circle-radius': ['match', ['get', 'final_risk'], 'MODERATE', 5, 4],
                'circle-stroke-width': 1.5,
                'circle-stroke-color': resolvedTheme === 'dark' ? '#0F172A' : '#FFFFFF',
                'circle-opacity': ['case', ['==', ['get', 'route_id'], activeRouteId], 0.95, 0.25],
                'circle-stroke-opacity': [
                  'case',
                  ['==', ['get', 'route_id'], activeRouteId],
                  0.95,
                  0.25,
                ],
              }}
            />
            <Layer
              id="checkpoints-detail"
              type="circle"
              minzoom={7.5}
              filter={['in', ['get', 'final_risk'], ['literal', ['LOW', 'MODERATE']]]}
              paint={{
                'circle-color': riskColorExpr,
                'circle-radius': ['match', ['get', 'final_risk'], 'MODERATE', 5.5, 4],
                'circle-stroke-width': 1.5,
                'circle-stroke-color': resolvedTheme === 'dark' ? '#0F172A' : '#FFFFFF',
                'circle-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  7.5,
                  0,
                  8.5,
                  ['case', ['==', ['get', 'route_id'], activeRouteId], 0.95, 0.25],
                ],
                'circle-stroke-opacity': [
                  'interpolate',
                  ['linear'],
                  ['zoom'],
                  7.5,
                  0,
                  8.5,
                  ['case', ['==', ['get', 'route_id'], activeRouteId], 0.95, 0.25],
                ],
              }}
            />
            <Layer
              id="checkpoints-critical"
              type="circle"
              minzoom={0}
              filter={['in', ['get', 'final_risk'], ['literal', ['HIGH', 'SEVERE', 'NO_TRAVEL']]]}
              paint={{
                'circle-color': riskColorExpr,
                'circle-radius': [
                  'match',
                  ['get', 'final_risk'],
                  'HIGH',
                  7,
                  'SEVERE',
                  8.5,
                  'NO_TRAVEL',
                  10,
                  6,
                ],
                'circle-stroke-width': 2,
                'circle-stroke-color': '#FFFFFF',
                'circle-opacity': ['case', ['==', ['get', 'route_id'], activeRouteId], 1, 0.3],
                'circle-stroke-opacity': [
                  'case',
                  ['==', ['get', 'route_id'], activeRouteId],
                  1,
                  0.3,
                ],
              }}
            />
            {selectedCheckpointIndex !== null && (
              <Layer
                id="checkpoints-selected-halo"
                type="circle"
                filter={[
                  'all',
                  ['==', ['get', 'route_id'], activeRouteId],
                  ['==', ['get', 'checkpoint_index'], selectedCheckpointIndex],
                ]}
                paint={{
                  'circle-color': 'transparent',
                  'circle-radius': 14,
                  'circle-stroke-width': 3,
                  'circle-stroke-color': '#FFFFFF',
                }}
              />
            )}
          </Source>
        )}

        {originMarkerPoint && (
          <Marker
            longitude={originMarkerPoint.lng}
            latitude={originMarkerPoint.lat}
            anchor="center"
          >
            <div
              aria-label="Origin marker"
              className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-xs font-bold text-white shadow-lg"
            >
              A
            </div>
          </Marker>
        )}
        {destMarkerPoint && (
          <Marker longitude={destMarkerPoint.lng} latitude={destMarkerPoint.lat} anchor="center">
            <div
              aria-label="Destination marker"
              className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-sky-600 text-xs font-bold text-white shadow-lg"
            >
              B
            </div>
          </Marker>
        )}
        {activeNavStep && (
          <Marker
            longitude={activeNavStep.lng}
            latitude={activeNavStep.lat}
            rotation={activeNavStep.bearing_deg}
            rotationAlignment="map"
            anchor="center"
          >
            <div
              aria-label="Active navigation heading marker"
              className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-white shadow-xl ring-4 ring-emerald-400/40"
            >
              <Navigation2 aria-hidden="true" className="h-4.5 w-4.5 fill-current" />
            </div>
          </Marker>
        )}
      </Map>

      {/* Lightweight single floating hover pill (never 900 DOM elements) */}
      {hoverPill && (
        <div
          style={{ left: hoverPill.x + 12, top: hoverPill.y - 12 }}
          className="pointer-events-none absolute z-30 rounded-lg border border-slate-300 bg-white/95 px-2.5 py-1.5 text-[11px] shadow-lg backdrop-blur dark:border-slate-700 dark:bg-slate-900/95"
        >
          <div className="font-mono-num font-bold">
            Mile {hoverPill.mile.toFixed(1)} · {hoverPill.risk.replace('_', ' ')}
          </div>
          <div className="font-mono-num opacity-80">
            Wind {hoverPill.wind.toFixed(0)} mph · Rain {hoverPill.rain.toFixed(2)} · Snow{' '}
            {hoverPill.snow.toFixed(2)}
          </div>
        </div>
      )}

      {/* Map UI HUD Overlay */}
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3 pb-34 sm:p-4 sm:pb-34 lg:pb-4">
        <div className="flex flex-wrap items-start justify-between gap-2 pl-12 sm:pl-10">
          <div className="flex flex-col gap-2">
            {mapPickTarget && (
              <div
                role="status"
                data-testid="map-pick-banner"
                className="glass-surface pointer-events-auto flex items-center gap-2.5 rounded-xl border border-cyan-500/60 px-3 py-2 text-xs font-semibold text-[#0369a1] shadow-lg dark:text-cyan-300"
              >
                <span>
                  Click anywhere on the map to set{' '}
                  <strong>{mapPickTarget === 'origin' ? 'Origin (A)' : 'Destination (B)'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setMapPickTarget(null)}
                  className="rounded-md border border-slate-300 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Cancel
                </button>
              </div>
            )}
            <NavigationHudBanner />
          </div>
          <LayerSwitcher />
        </div>

        <div className="flex flex-col items-center gap-2.5 sm:flex-row sm:items-end sm:justify-between">
          <div className="hidden shrink-0 sm:block">
            <MapLegend />
          </div>
          <div className="flex w-full min-w-0 flex-col items-center gap-2 sm:w-auto sm:flex-1 sm:px-2">
            <CorridorAnalyticsDeck engineRef={engineRef} mapRef={nativeMapRef} />
          </div>
          <CheckpointInspector />
        </div>
      </div>

      {webglLost && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-slate-950/85 text-white">
          <p className="text-sm font-semibold">Graphics context paused</p>
          <button
            type="button"
            onClick={() => {
              setWebglLost(false);
              setMapVersion((v) => v + 1);
            }}
            className="aqua-primary-btn rounded-lg px-4 py-2 text-xs font-semibold text-white"
          >
            Reload Map
          </button>
        </div>
      )}
    </div>
  );
}
