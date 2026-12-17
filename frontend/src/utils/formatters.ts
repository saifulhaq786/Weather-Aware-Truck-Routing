export function formatDurationSeconds(totalSeconds: number): string {
  const mins = Math.max(0, Math.round(totalSeconds / 60));
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours === 0) return `${remMins}m`;
  if (remMins === 0) return `${hours}h`;
  return `${hours}h ${remMins}m`;
}

export function formatOffsetHours(offsetHours: number): string {
  const totalMins = Math.max(0, Math.round(offsetHours * 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `+${h}h ${m.toString().padStart(2, '0')}m`;
}

export function formatLocalIsoTimestamp(isoStr: string, timezoneIana?: string): string {
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return isoStr;
  try {
    return new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezoneIana,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
}

export function formatSliderTimestamp(
  baseUtcIso: string,
  hourFloat: number,
  timezoneIana?: string
): string {
  const baseMs = Date.parse(baseUtcIso);
  if (Number.isNaN(baseMs)) return `+${Math.round(hourFloat)}h`;
  const target = new Date(baseMs + hourFloat * 3600_000);
  const formatted = formatLocalIsoTimestamp(target.toISOString(), timezoneIana);
  const hWhole = Math.round(hourFloat);
  return `${formatted} (+${hWhole}h)`;
}

export function getNextRoundedHourLocalValue(): string {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
}

export function getOffsetLocalValue(hoursAhead: number): string {
  const target = new Date(Date.now() + hoursAhead * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

export function getTomorrowMorningLocalValue(): string {
  const target = new Date(Date.now() + 24 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T06:00`;
}

export function formatUtcForDatetimeLocal(utcIso: string, timezoneIana?: string): string {
  const d = new Date(utcIso);
  if (Number.isNaN(d.getTime())) return getNextRoundedHourLocalValue();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezoneIana,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hr = map.hour === '24' ? '00' : map.hour;
    return `${map.year}-${map.month}-${map.day}T${hr}:${map.minute}`;
  } catch {
    return d.toISOString().slice(0, 16);
  }
}
