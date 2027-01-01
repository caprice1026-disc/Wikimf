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

export function codeDeadline(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '有効期限を確認できません';
  const time = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric',
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).format(date);
  return `${time}まで（日本時間）`;
}

export const sourceLabel = (source: string) =>
  source === 'android_reader' ? 'Android' : source === 'chrome_extension' ? 'Chrome' : '計測元なし';
export function validTimezone(value: string | null, fallback: string) {
  if (!value || /^[+-]/.test(value)) return fallback;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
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

export function libraryDate(value: string | null, timezone: string, now = new Date()) {
  if (!value || !Number.isFinite(Date.parse(value))) return dateTime(value, timezone);
  const day = localDate(new Date(value), timezone);
  const monthDay = dateTime(value, timezone, true);
  const year = day.slice(0, 4);
  return year === localDate(now, timezone).slice(0, 4) ? monthDay : `${year}年${monthDay}`;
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
    // Date.UTC interprets years 0–99 as 1900–1999. Preserve the selected year.
    const represented = new Date(0);
    represented.setUTCFullYear(get('year'), get('month') - 1, get('day'));
    represented.setUTCHours(get('hour'), get('minute'), get('second'));
    const next = midnight - (represented.getTime() - result);
    if (next === result) break;
    result = next;
  }
  return new Date(result).toISOString();
}
// The form includes its last day. The API expects the next local midnight, exclusive.
export function activityDates(
  from: string,
  to: string,
  timezone: string
): {
  error?: string;
  from?: string;
  to?: string;
} {
  if ((from && !isCalendarDate(from)) || (to && !isCalendarDate(to))) {
    return { error: '日付を確認してください。' };
  }
  if (from && to && from > to) {
    return { error: '終了日は開始日以降の日付を選んでください。' };
  }
  const start = from && zonedMidnight(from, timezone);
  const end = to && shiftDate(to, 1);
  // Guard the boundaries of the server's four-digit year range.
  if (start.startsWith('0000-') || (end && !isCalendarDate(end))) {
    return { error: '日付を確認してください。' };
  }
  return { from: start, to: end && zonedMidnight(end, timezone) };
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

function remainingMinutes(ms: number) {
  if (ms <= 0) return '';
  if (ms < 60_000) return 'あと1分未満';
  // Round up to match the tenths of a minute shown below the progress bar.
  return `あと${number(Math.ceil(ms / 6_000) / 10)}分`;
}

export function achievementProgress(item: { id: string; progress: number; target: number }) {
  const remaining = Math.max(0, item.target - item.progress);
  if (item.id === 'reading-hour') {
    const value = item.progress / 60_000;
    const target = item.target / 60_000;
    // Floor the display so an unearned 59.999 minutes never looks like 60/60.
    const shown = Math.floor(item.progress / 6_000) / 10;
    return {
      value,
      target,
      remaining: remainingMinutes(remaining),
      text: `${value > 0 && shown === 0 ? '<0.1' : number(shown)} / ${number(target)} 分`,
    };
  }
  const unit = item.id === 'footprints' ? '記事' : item.id === 'two-languages' ? '言語' : '件';
  return {
    value: item.progress,
    target: item.target,
    remaining: remaining ? `あと${number(remaining)}${unit}` : '',
    text: `${number(item.progress)} / ${number(item.target)} ${unit}`,
  };
}
