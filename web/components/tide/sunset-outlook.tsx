import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { RiMoonLine, RiSunFoggyLine, RiSunLine, RiTimeLine } from "@remixicon/react";
import { appPath } from "@/lib/app-path";
import { localDayBounds, localSolarDate, openMeteoHours, opportunity, solarTimeline, type Forecast, type WeatherQuery } from "@/lib/weather";
import { weatherTheme, weatherThemeLabels } from "@/lib/weather-presentation";
import { currentSkyHour } from "@/lib/today-sky-weather";

function clock(stamp: number, zone: string, withDate = false) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
  }).format(stamp);
}

function interval(pair?: [string, string] | null) {
  if (!pair) return null;
  const start = Date.parse(pair[0]), end = Date.parse(pair[1]);
  return Number.isFinite(start) && end > start ? { start, end } : null;
}

// The default Open-Meteo cache uses civil times in Asia/Shanghai.
function fallbackStamp(value?: string) {
  return value ? value + "+08:00" : null;
}

export type TodaySky = { fallback: Forecast } | { report: WeatherQuery; includeOpening: boolean };

function useTodayReport(report: WeatherQuery | undefined, date: string, zone: string) {
  const place = report?.place;
  const query = report && report.date !== date && place
    ? appPath("/api/weather?" + new URLSearchParams({
      lat: String(place.latitude), lon: String(place.longitude), date,
    }).toString())
    : null;
  const [loaded, setLoaded] = useState<{ query: string; forecast: WeatherQuery }>();
  useEffect(() => {
    if (!query) return;
    const abort = new AbortController();
    async function load(url: string) {
      try {
        const response = await fetch(url, {
          cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(22000)]),
        });
        if (!response.ok) return;
        const forecast: WeatherQuery = await response.json();
        if (!abort.signal.aborted && forecast.date === date && forecast.place?.timezone === zone &&
          Array.isArray(forecast.weather?.hourly) && forecast.sunset) {
          setLoaded({ query: url, forecast });
        }
      } catch {
        // Leave today's timeline neutral when the provider cannot return today's data.
      }
    }
    void load(query);
    return () => abort.abort();
  }, [query, date, zone]);
  return report?.date === date ? report : loaded?.query === query ? loaded?.forecast : undefined;
}

export function SunsetSchedule({ source, now, compactDay }: {
  source: TodaySky; now: number; compactDay?: string;
}) {
  const fallback = "fallback" in source ? source.fallback : undefined;
  const report = "report" in source ? source.report : undefined;
  const zone = report?.place.timezone ?? fallback?.timezone ?? "Asia/Shanghai";
  const warmup = !compactDay && ("fallback" in source || source.includeOpening);
  const date = compactDay ?? localSolarDate(now, zone);
  const today = useTodayReport(report, date, zone);
  const daily = fallback?.daily;
  const index = daily?.time.indexOf(date) ?? -1;
  const sunrise = daily ? fallbackStamp(daily.sunrise?.[index]) : today?.weather.sunrise;
  const set = daily ? fallbackStamp(daily.sunset?.[index]) : today?.weather.sunset ?? today?.sunset.time;
  const bounds = useMemo(() => localDayBounds(date, zone), [date, zone]);
  const track = bounds && solarTimeline(bounds, sunrise ?? null, set ?? null, now);
  const hours = useMemo(() => fallback ? openMeteoHours(fallback.hourly) : today?.weather.hourly ?? [], [fallback, today]);
  const current = today?.weather.current ?? report?.weather.current;
  const sampleTime = compactDay ? track?.dusk ?? now : now;
  const live = bounds ? currentSkyHour(bounds, sampleTime, hours, compactDay ? null : current) : null;
  const theme = weatherTheme(live, fallback ? "open-meteo" : "weatherapi");
  const sunset = today?.sunset;
  const modelTime = Date.parse(sunset?.time ?? "");
  const dusk = bounds && modelTime >= bounds.start && modelTime < bounds.end
    ? modelTime : track?.dusk ?? Number.NaN;
  const night = track?.phase === "night";
  let score = sunset?.score;
  let weakFallback = false;
  let outlook: string | undefined;
  if (fallback && set) {
    try {
      const conditions = opportunity(fallback, now, date);
      outlook = conditions.label;
      score = conditions.score;
      weakFallback = conditions.scene === "室内探店";
    } catch {
      // Show the astronomical reference with a subdued window when the forecast is stale or incomplete.
      weakFallback = true;
    }
  }
  const viewingStrength = today?.weather.stale || sunset?.stale || weakFallback ||
    (score != null && score < 35) || ["rain", "drizzle", "storm", "fog"].includes(theme) ? "weak"
      : score != null && score >= 65 ? "good" : "fair";
  const imageType = ["drizzle", "rain", "storm"].includes(theme) ? "rain"
    : ["cloudy", "fog", "snow", "unknown"].includes(theme) ? "overcast" : night ? "night" : "sunset";
  const images = {
    sunset: "sanya-bay-sunset.jpg",
    rain: "coast-rain-11121564.webp",
    overcast: "coast-cloud-6510279.webp",
    night: "coast-night-10810434.webp",
  };
  const image = images[imageType];
  const golden = interval(sunset?.goldenHour);
  const blue = interval(sunset?.blueHour);
  const view = Number.isFinite(dusk) ? {
    start: Math.min(dusk - 90 * 60000, golden?.start ?? dusk, blue?.start ?? dusk),
    end: Math.max(dusk + 60 * 60000, golden?.end ?? dusk, blue?.end ?? dusk),
  } : null;
  // Without a provider window, use an explicitly labeled astronomical reference.
  const reference = !golden && !blue && Number.isFinite(dusk)
    ? { start: dusk - 15 * 60000, end: dusk + 25 * 60000 } : null;
  const evening = golden ?? reference ?? blue;
  const phase = evening && now >= evening.end ? "ended"
    : evening && now >= evening.start ? "active" : "upcoming";
  const opening = dusk - 30 * 60000;
  const showDark = track?.phase === "night";
  const liveFocus = view && now >= view.start && now <= view.end;
  const windowTitle = golden ? "晚霞重点时段" : blue ? "晚霞参考时段" : "日落观察参考";
  const formatTime = (stamp: number) => clock(stamp, zone, localSolarDate(stamp, zone) !== date);

  return <>
    <div className="sky-timeline" data-day={date} data-theme={theme} data-scene={imageType}>
      <div className="sky-timeline-picture">
        <img key={image} src={appPath("/weather/" + image)} alt=""
          decoding="async" onError={event => { event.currentTarget.hidden = true; }} />
      </div>
      {!compactDay && <div className="sky-timeline-meta">
        <span><b>当地现在 <time dateTime={new Date(now).toISOString()} title={date}>{clock(now, zone)}</time></b> · {weatherThemeLabels[theme]}</span>
      </div>}
      {view && evening ? <section className="sky-timeline-focus" aria-label={compactDay ? date + " 日落晚霞时间轴" : "今日日落晚霞时间轴"} data-strength={viewingStrength} data-phase={phase}>
        <div className="sky-window-heading">
          <h3><RiSunFoggyLine aria-hidden="true" />{compactDay ? "晚霞观察时段" : windowTitle}</h3>
          <strong>{formatTime(evening.start)}–{formatTime(evening.end)}</strong>
        </div>
        <p className="sky-window-source">
          {compactDay ? <>
            {reference ? "天文参考" : "模型预报"} · {outlook ?? "观赏条件暂无评估"}
            {phase === "ended" ? " · 已结束" : phase === "active" ? " · 观察中" : ""}
          </> : <>
            {golden ? "Sunsethue 黄金时段" : blue ? "Sunsethue 蓝调时段" : "天文参考 · 日落前 15 分钟至后 25 分钟"}
            {phase === "ended" ? " · 今日观察窗口已结束"
              : phase === "active" ? " · 观察窗口进行中" : ""}
            {viewingStrength === "weak" && " · 观赏条件偏弱"}
          </>}
        </p>
        {!compactDay && liveFocus && <div className="sky-focus-now">
          <span style={{ "--mark-at": position(now, view) } as CSSProperties}>
            现在 <b>{formatTime(now)}</b>
          </span>
        </div>}
        {warmup && <div className="sky-focus-opening">
          <span style={{ "--mark-at": position(opening, view) } as CSSProperties}>
            开播预热 <b>{formatTime(opening)}</b>
          </span>
        </div>}
        <div className="sky-focus-track" aria-hidden="true">
          {blue && golden && <WindowMark span={blue} view={view} kind="blue" />}
          <WindowMark span={evening} view={view} kind="viewing" />
          <i className="sky-marker setting" style={{ left: position(dusk, view) }} />
          {warmup && <i className="sky-marker opening" style={{ left: position(opening, view) }} />}
          {liveFocus && <i className="sky-marker now" style={{ left: position(now, view) }} />}
        </div>
        <div className="sky-focus-scale">
          <span>{formatTime(view.start)}</span>
          <b style={{ left: position(dusk, view) }}>日落 {formatTime(dusk)}</b>
          <span>{formatTime(view.end)}</span>
        </div>
        {blue && golden && <p className="sky-blue-hour">蓝调时段 <b>{formatTime(blue.start)}–{formatTime(blue.end)}</b></p>}
      </section> : <p className="sky-no-window">{compactDay ? "所选日期暂无日落时段" : "今日日落时段暂无"}</p>}
    </div>
    {!compactDay && track && <section className="solar-context" aria-label="当地昼夜">
      <div className="solar-context-label">
        <h3>{showDark ? <RiMoonLine aria-hidden="true" /> : <RiSunLine aria-hidden="true" />}
          今日昼夜</h3>
        <b className="solar-context-now">
          <RiTimeLine aria-hidden="true" />现在 {clock(now, zone)}{track.known ? " · " + (showDark ? "夜间" : "白昼") : ""}
        </b>
      </div>
      <div className="solar-context-track" data-known={track.known} aria-hidden="true" style={{
        "--solar-rise": track.dawn === null ? "0%" : position(track.dawn, track),
        "--solar-set": track.dusk === null ? "0%" : position(track.dusk, track),
      } as CSSProperties}>
        {track.progress !== null && <span className="solar-passed" style={{ "--solar-now": track.progress + "%" } as CSSProperties} />}
        {track.progress !== null && <i className="sky-marker now" style={{ left: track.progress + "%" }} />}
      </div>
      <div className="solar-context-scale">
        <span>{clock(track.start, zone)}</span>
        <span>日出 <b>{track.dawn === null ? "暂无" : clock(track.dawn, zone)}</b></span>
        <span>日落 <b>{track.dusk === null ? "暂无" : clock(track.dusk, zone)}</b></span>
        <span>{clock(track.end, zone) === "00:00" ? "24:00" : "次日 " + clock(track.end, zone)}</span>
      </div>
    </section>}
  </>;
}

function position(stamp: number, view: { start: number; end: number }) {
  return Math.max(0, Math.min(100, (stamp - view.start) * 100 / (view.end - view.start))) + "%";
}

function WindowMark({ span, view, kind }: {
  span: { start: number; end: number }; view: { start: number; end: number }; kind: "viewing" | "blue";
}) {
  return <i className="sky-window" data-kind={kind} style={{
    left: position(span.start, view), right: "calc(100% - " + position(span.end, view) + ")",
  }} />;
}
