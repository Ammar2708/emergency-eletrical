import { COMPANY_TIME_ZONE } from '../config/company';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(options: Intl.DateTimeFormatOptions, locale = 'en-GB') {
  const key = JSON.stringify([locale, options]);
  const existing = formatters.get(key);
  if (existing) return existing;
  const created = new Intl.DateTimeFormat(locale, { ...options, timeZone: COMPANY_TIME_ZONE });
  formatters.set(key, created);
  return created;
}

export function formatDubai(value: string | Date | null, options: Intl.DateTimeFormatOptions, locale?: string) {
  const date = value === null ? null : new Date(value);
  return date && Number.isFinite(date.getTime()) ? formatter(options, locale).format(date) : '—';
}

export function dubaiDate(value: string | Date = new Date()) {
  const parts = formatter({ year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const field = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${field('year')}-${field('month')}-${field('day')}`;
}

export function dubaiClock12(value: string | null) {
  return formatDubai(value, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }, 'en-US');
}

export function dubaiClock24(value: string | null, options: { date?: boolean; seconds?: boolean } = {}) {
  return formatDubai(value, {
    ...(options.date ? { day: '2-digit', month: 'short', year: 'numeric' } : {}),
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(options.seconds ? { second: '2-digit' } : {}),
  });
}
