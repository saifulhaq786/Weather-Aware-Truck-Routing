import type { RouteOption, TripAnalyzeResponse } from '../api/types';
import { formatDurationSeconds, formatLocalIsoTimestamp } from './formatters';

function csvEscape(val: string | number | boolean | null | undefined): string {
  const s = val == null ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildCheckpointsCsv(analysis: TripAnalyzeResponse, route: RouteOption): string {
  const headers = [
    'route_label',
    'checkpoint_index',
    'mile_marker',
    'lat',
    'lng',
    'eta_local',
    'timezone_abbr',
    'wind_mph',
    'wind_gust_mph',
    'wind_compass',
    'crosswind_mph',
    'temperature_f',
    'visibility_miles',
    'rain_in_hr',
    'snow_in_hr',
    'freezing_precip_risk',
    'base_risk',
    'final_risk',
    'load_escalated',
    'triggered_rules',
  ];
  const rows = route.checkpoints.map((cp) => [
    route.label,
    cp.checkpoint_index,
    cp.mile_marker.toFixed(1),
    cp.lat.toFixed(5),
    cp.lng.toFixed(5),
    cp.eta_local,
    cp.timezone_abbr,
    cp.wind_mph.toFixed(1),
    cp.wind_gust_mph.toFixed(1),
    cp.wind_compass ?? '',
    cp.crosswind_mph != null ? cp.crosswind_mph.toFixed(1) : '',
    cp.temperature_f != null ? cp.temperature_f.toFixed(1) : '',
    cp.visibility_miles != null ? cp.visibility_miles.toFixed(1) : '',
    cp.rain_in_hr.toFixed(3),
    cp.snow_in_hr.toFixed(3),
    Boolean(cp.freezing_precip_risk),
    cp.base_risk,
    cp.final_risk,
    cp.load_escalated,
    cp.triggered_rules.map((r) => r.reason).join(' | '),
  ]);
  void analysis;
  return [headers.join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
}

export function downloadCheckpointsCsv(analysis: TripAnalyzeResponse, route: RouteOption): void {
  const csv = buildCheckpointsCsv(analysis, route);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const slug = route.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40);
  link.href = url;
  link.download = `spotter-${slug || 'route'}-checkpoints.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildDispatchBriefText(analysis: TripAnalyzeResponse): string {
  const rec =
    analysis.routes.find((r) => r.route_id === analysis.recommended_route_id) ?? analysis.routes[0];
  const lines: string[] = [
    `SPOTTER WEATHER DISPATCH BRIEF`,
    `Corridor: ${analysis.origin.label} -> ${analysis.destination.label}`,
    `Departure (${analysis.departure_timezone}): ${formatLocalIsoTimestamp(analysis.departure_local)}`,
    `Load Weight: ${analysis.load_weight_lbs.toLocaleString()} lb | Sampling: ${analysis.interval_miles} mi`,
    `Recommended: ${rec ? `${rec.label} (${rec.total_distance_miles} mi, ${formatDurationSeconds(rec.duration_seconds)}, Max Risk: ${rec.max_risk_level})` : 'N/A'}`,
    `Rationale: ${analysis.recommendation_rationale}`,
  ];

  if (analysis.active_alerts && analysis.active_alerts.length > 0) {
    lines.push('');
    lines.push(`ACTIVE NWS WEATHER ALERTS (${analysis.active_alerts.length}):`);
    for (const alert of analysis.active_alerts) {
      lines.push(`- [${alert.severity}] ${alert.event}: ${alert.headline || alert.area_desc}`);
    }
  }

  lines.push('');
  lines.push('ROUTE OPTIONS:');
  for (const r of analysis.routes) {
    const peakWind = r.checkpoints.reduce((m, c) => Math.max(m, c.wind_mph), 0);
    const peakXw = r.checkpoints.reduce((m, c) => Math.max(m, c.crosswind_mph ?? 0), 0);
    lines.push(
      `#${r.recommendation_rank} ${r.label}: ${r.total_distance_miles} mi | ${formatDurationSeconds(r.duration_seconds)} | Max=${r.max_risk_level} | NT=${r.risk_breakdown.no_travel_miles.toFixed(1)} mi | PeakWind=${peakWind.toFixed(0)} mph (XW ${peakXw.toFixed(0)} mph) | ${r.recommendation_reason}`
    );
  }

  if (analysis.departure_advisory) {
    lines.push('');
    lines.push(
      `DEPARTURE ADVISORY: +${analysis.departure_advisory.delay_hours}h -> ${analysis.departure_advisory.reason}`
    );
  }

  return lines.join('\n');
}
