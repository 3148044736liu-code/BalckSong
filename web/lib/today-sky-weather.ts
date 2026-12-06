import type { DisplayHour } from "./weather.ts";

type LocalDay = { start: number; end: number };

export function currentSkyHour(
  day: LocalDay, now: number, hours: readonly DisplayHour[], current?: DisplayHour | null,
): DisplayHour | null {
  const currentTime = Date.parse(current?.time ?? "");
  if (current && currentTime >= day.start && currentTime < day.end &&
    currentTime <= now + 5 * 60000 && now - currentTime <= 90 * 60000) return current;

  let recent: DisplayHour | null = null;
  let latest = Math.max(day.start, now - 90 * 60000);
  for (const hour of hours) {
    const time = Date.parse(hour.time ?? "");
    if (Number.isFinite(time) && time >= latest && time <= now && time < day.end) {
      recent = hour;
      latest = time;
    }
  }
  return recent;
}
