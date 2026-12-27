export const RESTAURANT_TIMEZONE = 'Asia/Kolkata';

const kolkataFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: RESTAURANT_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function parseHhMm(value: string): number | null {
  const match = value.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour === 24 && minute === 0) return 24 * 60;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

export function getMinutesSinceMidnightInKolkata(now: Date = new Date()): number {
  const parts = kolkataFormatter.formatToParts(now);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  // Some runtimes emit "24" for midnight under hour12: false.
  const hour = rawHour === 24 ? 0 : rawHour;
  return hour * 60 + minute;
}

export function isWithinOpenHours(
  openHours: string,
  now: Date = new Date()
): boolean {
  const [startRaw, endRaw] = openHours.split('-');
  if (!startRaw || !endRaw) return false;
  const start = parseHhMm(startRaw);
  const end = parseHhMm(endRaw);
  if (start === null || end === null) return false;

  const current = getMinutesSinceMidnightInKolkata(now);
  if (start === end) return true; // 24-hour schedule.
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight window (e.g. 18:00-02:00).
  return current >= start || current < end;
}

export function isRestaurantOpenNow(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date()
): boolean {
  if (!restaurant.isOpen) return false;
  return isWithinOpenHours(restaurant.openHours, now);
}
