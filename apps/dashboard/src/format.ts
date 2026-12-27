export const number = (value: number) => new Intl.NumberFormat('ja-JP').format(value);
export function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (!minutes) return ms > 0 ? '1分未満' : '0分';
  const hours = Math.floor(minutes / 60);
  return (hours ? `${number(hours)}時間` : '') + (minutes % 60 ? `${minutes % 60}分` : '');
}

export function dateTime(value: string | null | undefined, timezone: string, short = false) {
  if (!value) return '記録なし';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '日時不明';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: timezone,
    month: 'short',
    day: 'numeric',
    ...(!short && { year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  }).format(date);
}
export const sourceLabel = (source: string) =>
  source === 'android_reader' ? 'Android' : source === 'chrome_extension' ? 'Chrome' : '計測元なし';
export function validTimezone(value: string | null, fallback: string) {
  if (!value || /^[+-]/.test(value)) return fallback;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return value;
  } catch {
    return fallback;
  }
}

export function localDate(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}-${parts.find((p) => p.type === 'day')!.value}`;
}
export function shiftDate(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function isCalendarDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !value.startsWith('0000') &&
    Number.isFinite(Date.parse(value)) &&
    shiftDate(value, 0) === value
  );
}

// Compare before rounding, so 79.9% stays below the completion threshold
// and exact values such as 0.29 are not lost to floating point multiplication.
export function coveragePercent(value: number) {
  const nearest = Math.round(value * 100);
  return value < nearest / 100 ? nearest - 1 : nearest;
}

export function weekEndingOn(daily: { date: string; active_ms: number }[], today: string) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = shiftDate(today, index - 6);
    return { date, active_ms: daily.find((day) => day.date === date)?.active_ms ?? 0 };
  });
}

export function readingDate(value: string, timezone: string, now = new Date()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '日時不明';
  const today = localDate(now, timezone);
  const day = localDate(date, timezone);
  const options = { timeZone: timezone, hour: '2-digit', minute: '2-digit' } as const;
  if (day === today || day === shiftDate(today, -1)) {
    return `${day === today ? '今日' : '昨日'} ${new Intl.DateTimeFormat('ja-JP', options).format(date)}`;
  }
  if (day.slice(0, 4) !== today.slice(0, 4)) return dateTime(value, timezone);
  return new Intl.DateTimeFormat('ja-JP', { ...options, month: 'short', day: 'numeric' }).format(date);
}

export function zonedMidnight(value: string, timezone: string) {
  const midnight = Date.parse(`${value}T00:00:00Z`);
  let result = midnight;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(result));
    const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    const represented = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second')
    );
    const next = midnight - (represented - result);
    if (next === result) break;
    result = next;
  }
  return new Date(result).toISOString();
}
export function periodQuery(period: string, timezone: string, now = new Date()) {
  const query = new URLSearchParams({ timezone });
  if (period !== 'all') {
    const today = localDate(now, timezone);
    const days = period === 'today' ? 1 : period === '30d' ? 30 : 7;
    query.set('from', zonedMidnight(shiftDate(today, 1 - days), timezone));
    query.set('to', zonedMidnight(shiftDate(today, 1), timezone));
  }
  return query;
}

export function achievementProgress(item: { id: string; progress: number; target: number }) {
  if (item.id === 'reading-hour') {
    const value = item.progress / 60_000;
    const target = item.target / 60_000;
    // Floor the display so an unearned 59.999 minutes never looks like 60/60.
    const shown = Math.floor(item.progress / 6_000) / 10;
    return {
      value,
      target,
      text: `${value > 0 && shown === 0 ? '<0.1' : number(shown)} / ${number(target)} 分`,
    };
  }
  const unit = item.id === 'footprints' ? '記事' : item.id === 'two-languages' ? '言語' : '件';
  return {
    value: item.progress,
    target: item.target,
    text: `${number(item.progress)} / ${number(item.target)} ${unit}`,
  };
}
