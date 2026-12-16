import type { ExpressionSpecification, Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { ResolvedTheme, TripAnalyzeResponse } from '../../api/types';

export function findRoadOrLabelBeforeId(map: MapLibreMap): string | undefined {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (
      layer.type === 'symbol' ||
      layer.id.includes('road') ||
      layer.id.includes('highway') ||
      layer.id.includes('motorway') ||
      layer.id.includes('bridge') ||
      layer.id.includes('tunnel')
    ) {
      return layer.id;
    }
  }
  return undefined;
}

export function buildRoutesGeoJson(
  analysis: TripAnalyzeResponse
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: 'FeatureCollection',
    features: analysis.routes.map((route) => ({
      type: 'Feature',
      id: route.route_id,
      properties: {
        route_id: route.route_id,
        label: route.label,
        is_recommended: route.is_recommended,
        recommendation_rank: route.recommendation_rank,
        has_no_travel: route.has_no_travel,
      },
      geometry: {
        type: 'LineString',
        coordinates: route.geometry_geojson.coordinates,
      },
    })),
  };
}

export function buildCheckpointsGeoJson(
  analysis: TripAnalyzeResponse
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const route of analysis.routes) {
    for (const cp of route.checkpoints) {
      features.push({
        type: 'Feature',
        properties: {
          route_id: route.route_id,
          checkpoint_index: cp.checkpoint_index,
          mile_marker: cp.mile_marker,
          final_risk: cp.final_risk,
          base_risk: cp.base_risk,
          load_escalated: cp.load_escalated,
          wind_mph: cp.wind_mph,
          rain_in_hr: cp.rain_in_hr,
          snow_in_hr: cp.snow_in_hr,
          eta_local: cp.eta_local,
          eta_offset_hours: cp.eta_offset_hours,
        },
        geometry: {
          type: 'Point',
          coordinates: [cp.lng, cp.lat],
        },
      });
    }
  }
  return {
    type: 'FeatureCollection',
    features,
  };
}

export function getRiskCircleColorExpression(theme: ResolvedTheme): ExpressionSpecification {
  const dark = theme === 'dark';
  return [
    'match',
    ['get', 'final_risk'],
    'LOW',
    dark ? '#2DD4BF' : '#0D9488',
    'MODERATE',
    dark ? '#FBBF24' : '#D97706',
    'HIGH',
    dark ? '#F97316' : '#EA580C',
    'SEVERE',
    dark ? '#EF4444' : '#DC2626',
    'NO_TRAVEL',
    dark ? '#E879F9' : '#A21CAF',
    '#94A3B8',
  ];
}

export const FALLBACK_BLANK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#0b1120',
      },
    },
  ],
};

export const FALLBACK_LIGHT_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: {
        'background-color': '#eef7fc',
      },
    },
  ],
};

export const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-world-imagery': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 18,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    'esri-ref-places': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 18,
    },
  },
  layers: [
    {
      id: 'esri-satellite-base',
      type: 'raster',
      source: 'esri-world-imagery',
    },
    {
      id: 'esri-satellite-labels',
      type: 'raster',
      source: 'esri-ref-places',
      paint: { 'raster-opacity': 0.88 },
    },
  ],
};
