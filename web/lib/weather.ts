export type Forecast = {
  updated: string;
  timezone: string;
  daily: { time: string[]; sunrise: string[]; sunset: string[] };
  hourly: {
    time: string[];
    temperature_2m: number[];
    cloud_cover: number[];
    precipitation_probability: number[];
    visibility: number[];
    wind_speed_10m: number[];
    cloud_cover_low?: (number | null)[];
    cloud_cover_mid?: (number | null)[];
    cloud_cover_high?: (number | null)[];
    precipitation?: (number | null)[];
    relative_humidity_2m?: (number | null)[];
    wind_direction_10m?: (number | null)[];
    wind_gusts_10m?: (number | null)[];
    weather_code?: (number | null)[];
  };
};
export function dusk(cloud: number, rain: number, visibility: number) {
  if (
    ![cloud, rain, visibility].every(Number.isFinite) ||
    cloud < 0 ||
    rain < 0 ||
    cloud > 100 ||
    rain > 100 ||
    visibility < 0
  )
    throw Error("预报数据缺失");
  if (rain >= 50 || visibility < 5000 || cloud > 85)
    return {
      label: "观赏条件偏弱",
      scene: "室内探店",
      reason: "降雨、厚云或低能见度可能遮挡日落，准备室内镜头。",
      confidence: "低",
    };
  if (cloud >= 25 && cloud <= 70 && rain <= 20 && visibility >= 10000)
    return {
      label: "有机会出现晚霞",
      scene: "海边日落",
      reason: "有一定云层且能见度较好，建议准备海边实景和备用镜头。",
      confidence: "中",
    };
  return {
    label: "晚霞条件不确定",
    scene: "海边探店",
    reason: "建议开播前看一眼西侧天空，再决定是否切换到海边。",
    confidence: "低",
  };
}
export function opportunity(data: Forecast, now = Date.now(), preferredDay?: string) {
  const age = now - Date.parse(data.updated);
  if (
    !Number.isFinite(age) ||
    age < -300000 ||
    age > 3 * 3600000 ||
    data.timezone !== "Asia/Shanghai"
  )
    throw Error("预报已失效");
  const day = preferredDay ? data.daily.time.indexOf(preferredDay) : data.daily.sunset.findIndex(
    (t) => Date.parse(t + ":00+08:00") - 30 * 60000 > now,
  );
  if (day < 0) throw Error("暂无可用时段");
  const sunset = data.daily.sunset[day];
  if (!sunset) throw Error("缺少日落时间");
  const ts = Date.parse(sunset + ":00+08:00");
  const h = data.hourly;
  const index = h.time.findIndex(
    (t) => Math.abs(Date.parse(t + ":00+08:00") - ts) <= 1800000,
  );
  if (index < 0) throw Error("缺少日落时段预报");
  const cloud = h.cloud_cover[index],
    rain = h.precipitation_probability[index],
    visibility = h.visibility[index];
  const temp = h.temperature_2m[index],
    wind = h.wind_speed_10m[index];
  if (![wind, temp].every(Number.isFinite)) throw Error("缺少温度或风速");
  const score = fallbackScore(h, ts);
  const start = new Date(ts - 30 * 60000).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return {
    ...(score === null ? dusk(cloud, rain, visibility) : {
      label: scoreLabel(score),
      scene: score >= 65 ? "海边日落" : score < 35 ? "室内探店" : "海边探店",
      reason: "根据日落窗口的低中高云、降水与能见度估算。出发前复核西侧天空。",
      confidence: "低",
    }),
    score,
    day: data.daily.time[day],
    sunset: sunset.slice(11),
    sunrise: data.daily.sunrise?.[day]?.slice(11) ?? null,
    hour: h.time[index].slice(11),
    start,
    cloud,
    rain,
    visibility,
    temp,
    wind,
    updated: data.updated,
  };
}

/** Percentage of an actual time interval that has elapsed, clamped at both ends. */
export function elapsedTimePercent(start: number, end: number, now: number): number | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(now) || end <= start) return null;
  return Math.max(0, Math.min(100, (now - start) * 100 / (end - start)));
}

/** First and last instants of a civil date. Offsets can change during the date. */
export function localDayBounds(day: string, zone: string) {
  const utc = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return null;
  const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  function firstMinute(epoch: number, target: string) {
    let lo = epoch / 60000 - 1440, hi = epoch / 60000 + 1440;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (calendar.format(mid * 60000) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo * 60000;
  }
  const next = utc + 86400000;
  const start = firstMinute(utc, day), end = firstMinute(next, new Date(next).toISOString().slice(0, 10));
  return end > start ? { start, end } : null;
}

export function localSolarDate(now: number, zone: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function solarTimeline(bounds: { start: number; end: number }, sunrise: string | null, sunset: string | null, now: number) {
  const { start, end } = bounds;
  function onDate(value: string | null) {
    const stamp = Date.parse(value ?? "");
    return stamp >= start && stamp < end ? stamp : null;
  }
  const dawn = onDate(sunrise), dusk = onDate(sunset);
  const known = dawn !== null && dusk !== null && dawn < dusk;
  const relation = now < start ? "future" : now >= end ? "past" : "today";
  const phase = relation !== "today" || !known ? null : now >= dawn && now < dusk ? "day" : "night";
  const progress = relation === "today" ? elapsedTimePercent(start, end, now) : null;
  return { start, end, dawn, dusk, known, relation, phase, progress };
}

export function scoreLabel(score: number) {
  return score >= 65 ? "观赏条件较好" : score >= 35 ? "观赏条件一般" : "观赏条件较差";
}

const weights = { clouds: 40, rain: 25, visibility: 15, humidity: 5, gust: 5, trend: 10 };

function fallbackScore(hourly: Forecast["hourly"], sunset: number) {
  const samples = hourly.time.flatMap((time, i) => {
    const delta = (Date.parse(time + ":00+08:00") - sunset) / 60000;
    const low = hourly.cloud_cover_low?.[i], mid = hourly.cloud_cover_mid?.[i], high = hourly.cloud_cover_high?.[i];
    const cloud = hourly.cloud_cover[i], rain = hourly.precipitation_probability[i], visibility = hourly.visibility[i];
    if (delta < -90 || delta > 30 || low == null || mid == null || high == null ||
      ![low, mid, high, cloud, rain].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) ||
      !Number.isFinite(visibility)) return [];
    return [{ low, mid, high, cloud, rain, visibility, mm: hourly.precipitation?.[i],
      humidity: hourly.relative_humidity_2m?.[i], gust: hourly.wind_gusts_10m?.[i] ?? hourly.wind_speed_10m[i],
      code: hourly.weather_code?.[i] }];
  });
  if (samples.length < 2) return null;
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const clouds = samples.reduce((sum, s) => {
    const clear = clamp((80 - s.low) / 60);
    const upper = clamp(1 - Math.abs(Math.max(s.mid * 0.85, s.high) - 50) / 55);
    return sum + clear * (0.2 + 0.8 * upper) * (s.cloud > 90 ? 0.65 : 1);
  }, 0) / samples.length;
  const components = {
    clouds,
    rain: 1 - Math.max(...samples.map((s) => Math.max(s.rain / 100, clamp((s.mm ?? 0) / 3)))),
    visibility: Math.min(...samples.map((s) => clamp((s.visibility - 2000) / 12000))),
    humidity: samples.every((s) => s.humidity != null) ? Math.min(...samples.map((s) => clamp((100 - s.humidity!) / 25))) : null,
    gust: Math.min(...samples.map((s) => clamp((55 - s.gust) / 35))),
    trend: clamp((45 - (samples[samples.length - 1].low - samples[0].low)) / 55),
  };
  const available = (Object.keys(weights) as (keyof typeof weights)[]).filter((key) => components[key] !== null);
  const score = Math.round(100 * available.reduce((sum, key) => sum + weights[key] * components[key]!, 0) /
    available.reduce((sum, key) => sum + weights[key], 0));
  const poor = samples.some((s) => s.rain >= 70 || (s.mm ?? 0) >= 2 || s.visibility < 3000 || (s.code ?? 0) >= 95);
  return poor ? Math.min(34, score) : score;
}

export type WeatherSample = {
  time: string | null;
  tempC: number | null;
  feelsLikeC: number | null;
  humidity: number | null;
  cloud: number | null;
  rainChance: number | null;
  precipMm: number | null;
  windKph: number | null;
  gustKph: number | null;
  windDirection: number | null;
  visibilityKm: number | null;
  uv: number | null;
  condition: string | null;
  conditionCode: number | null;
  airQuality: { pm25: number | null; pm10: number | null; epaIndex: number | null } | null;
};

export type WeatherQuery = {
  place: { name: string | null; region: string | null; country: string | null; latitude: number; longitude: number; timezone: string };
  date: string;
  kind: "forecast" | "history";
  weather: {
    updatedAt: string; stale: boolean; current: WeatherSample | null; hourly: WeatherSample[];
    alerts: { title: string | null; event: string | null; severity: string | null; effective: string | null; expires: string | null }[] | null;
    sunrise: string | null; sunset: string | null; moonPhase: string | null;
  };
  sunset: {
    status: string; score: number | null; stale?: boolean; updatedAt?: string; modelRun?: string | null;
    qualityText?: string | null; cloud?: number | null; time?: string; direction?: number | null;
    goldenHour?: [string, string] | null; blueHour?: [string, string] | null;
  };
};

export function photoConditions(data: WeatherQuery) {
  const event = data.sunset.time ?? data.weather.sunset;
  const time = Date.parse(event ?? "");
  const from = time - 90 * 60000, to = time + 30 * 60000;
  const near = data.weather.hourly
    .map((sample) => ({ sample, time: Date.parse(sample.time ?? "") }))
    .filter((sample) => sample.time >= from && sample.time <= to)
    .sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time))
    .map(({ sample }) => sample);
  const alerts = data.weather.alerts?.filter((alert) => {
    const start = Date.parse(alert.effective ?? ""), end = Date.parse(alert.expires ?? "");
    return (!Number.isFinite(start) || start <= to) && (!Number.isFinite(end) || end >= from);
  }) ?? [];
  const severe = alerts.some((a) => /severe|extreme|严重|极端|橙色|红色/i.test(a.severity ?? ""));
  const storm = near.some((s) => [1087, 1273, 1276, 1279, 1282].includes(s.conditionCode ?? 0));
  const wet = near.some((s) => (s.rainChance ?? 0) >= 65 || (s.precipMm ?? 0) >= 2);
  const visibility = near.some((s) => s.visibilityKm !== null && s.visibilityKm < 5);
  const windy = near.some((s) => (s.gustKph ?? s.windKph ?? 0) >= 40);
  const complete = near.some((s) => s.rainChance !== null && s.precipMm !== null && s.visibilityKm !== null && s.windKph !== null);
  const score = data.sunset.score;
  const blocked = severe || storm || wet || visibility || windy;
  const fresh = !data.weather.stale && !data.sunset.stale;
  const scene = blocked || (score !== null && score < 35) ? "室内探店"
    : complete && fresh && score !== null && score >= 65 ? "海边日落" : "海边探店";
  const reason = data.kind === "history" ? "历史天气供回看。"
    : severe || storm ? "日落时段存在预警或雷暴迹象，建议改用室内机位。"
    : wet ? "日落前后降雨风险较高，建议准备室内机位。"
    : visibility ? "日落时段能见度偏低，远景可能受遮挡。"
    : windy ? "日落时段风力较强，建议优先用避风机位。"
    : !fresh ? "部分数据来自过期缓存，请复核最新预报后再出发。"
    : !complete || score === null ? "部分天气或晚霞数据暂不可用，出发前请复核现场。"
    : scene === "海边日落" ? "日落质量和近时段天气支持外拍，可优先安排黄金时段。"
    : score < 35 ? "晚霞质量偏低，建议把日落镜头作为备选。"
    : "可备选外拍，临近出发时复核西侧云层和阵雨。";
  return { event, start: Number.isFinite(time) ? new Date(time - 30 * 60000).toISOString() : null,
    nearest: near[0], alerts, scene, reason };
}

export type DisplayHour = Pick<WeatherSample, "time" | "tempC" | "cloud" | "rainChance" |
  "precipMm" | "windKph" | "gustKph" | "windDirection" | "visibilityKm" | "condition"> & { conditionCode?: number | null };

export function openMeteoHours(hourly: Forecast["hourly"]): DisplayHour[] {
  return hourly.time.map((time, i) => ({
    time: time + ":00+08:00",
    tempC: hourly.temperature_2m[i], cloud: hourly.cloud_cover[i],
    rainChance: hourly.precipitation_probability[i], precipMm: hourly.precipitation?.[i] ?? null,
    windKph: hourly.wind_speed_10m[i], gustKph: hourly.wind_gusts_10m?.[i] ?? null,
    windDirection: hourly.wind_direction_10m?.[i] ?? null,
    visibilityKm: Number.isFinite(hourly.visibility[i]) ? hourly.visibility[i] / 1000 : null,
    condition: null, conditionCode: hourly.weather_code?.[i] ?? null,
  }));
}

export function sunsetHours(hours: DisplayHour[], event: string | null) {
  const time = Date.parse(event ?? "");
  return hours.map(hour => ({ ...hour, stamp: Date.parse(hour.time ?? "") }))
    .filter(hour => hour.stamp >= time - 3.5 * 3600000 && hour.stamp < time + 3.5 * 3600000)
    .sort((a, b) => a.stamp - b.stamp);
}

const hourMs = 3600000;
type DatedWeatherHour = ReturnType<typeof sunsetHours>[number];

export function forecastHours(samples: DisplayHour[], event: string | null, day: string, zone: string, viewAt: number) {
  const bounds = localDayBounds(day, zone);
  if (!bounds) return [];
  const dated = samples.filter(sample => {
    const stamp = Date.parse(sample.time ?? "");
    return stamp >= bounds.start && stamp < bounds.end;
  });
  const evening = sunsetHours(dated, event);
  if (viewAt < bounds.start || viewAt >= bounds.end) return evening.length ? evening : dated.slice(0, 7)
    .map(hour => ({ ...hour, stamp: Date.parse(hour.time ?? "") }));
  if (evening.length && viewAt >= evening[0].stamp) return evening;
  // Earlier in the day, put the current hour in the chart while keeping the sunset view for evening.
  return sunsetHours(dated, new Date(viewAt + 2 * hourMs).toISOString());
}

export function automaticWeatherHour(hours: readonly DatedWeatherHour[], now: number, preferred: number, today: boolean) {
  if (today) {
    const current = hours.find(hour => now >= hour.stamp && now < hour.stamp + hourMs);
    if (current) return current;
    return hours.find(hour => hour.stamp > now) ?? hours.at(-1);
  }
  if (!Number.isFinite(preferred)) return hours[0];
  return hours.reduce<DatedWeatherHour | undefined>((best, hour) =>
    !best || Math.abs(hour.stamp - preferred) < Math.abs(best.stamp - preferred) ? hour : best, undefined);
}

export function nextOpeningTime(hours: readonly DatedWeatherHour[], now: number) {
  const next = Math.floor(now / 300000) * 300000 + 300000;
  const hour = hours.find(slot => next < slot.stamp + hourMs);
  return hour ? Math.max(next, hour.stamp) : null;
}
