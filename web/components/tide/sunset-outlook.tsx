import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { RiMoonLine, RiSunFoggyLine, RiSunLine, RiTimeLine } from "@remixicon/react";
import { appPath } from "@/lib/app-path";
import { localDayBounds, localSolarDate, solarTimeline, type Forecast, type WeatherQuery } from "@/lib/weather";
import { weatherThemeLabels, type WeatherTheme } from "@/lib/weather-presentation";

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

type ScheduleProps = {
  day: string; sunrise: string | null; set: string | null; event: string | null; zone: string;
  warmup: boolean; sunset?: WeatherQuery["sunset"]; daily?: Forecast["daily"];
  theme: WeatherTheme; selected?: number; viewingStrength: "good" | "fair" | "weak";
};

export function SunsetSchedule({ day, sunrise, set, event, zone, warmup, sunset, daily, theme, selected, viewingStrength }: ScheduleProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: number;
    function tick() {
      const current = Date.now();
      setNow(current);
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, 60000 - current % 60000);
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const date = daily ? localSolarDate(now, zone) : day;
  const index = daily?.time.indexOf(date) ?? -1;
  const bounds = useMemo(() => localDayBounds(date, zone), [date, zone]);
  const track = bounds && solarTimeline(bounds, daily ? fallbackStamp(daily.sunrise?.[index]) : sunrise,
    daily ? fallbackStamp(daily.sunset?.[index]) : set, now);

  const dusk = Date.parse(event ?? "");
  const dawn = Date.parse(sunrise ?? "");
  const night = selected === undefined ? track?.phase === "night"
    : (selected > dusk + 30 * 60000 || selected < dawn);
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
  const opening = dusk - 30 * 60000;
  const showDark = track?.phase === "night";
  const liveFocus = view && now >= view.start && now <= view.end;
  const windowTitle = golden ? "晚霞重点时段" : blue ? "晚霞参考时段" : "日落观察参考";
  const formatTime = (stamp: number) => clock(stamp, zone, localSolarDate(stamp, zone) !== day);

  return <>
    <div className="sky-timeline" data-theme={theme} data-scene={imageType}>
      <div className="sky-timeline-picture">
        <img key={image} src={appPath("/weather/" + image)} alt=""
          decoding="async" onError={event => { event.currentTarget.hidden = true; }} />
      </div>
      <div className="sky-timeline-meta">
        <span>{selected === undefined ? "天气暂无" : <><b>{formatTime(selected)}</b> · {weatherThemeLabels[theme]}</>}</span>
      </div>
      {view && evening ? <section className="sky-timeline-focus" aria-label="日落晚霞时间轴" data-strength={viewingStrength}>
        <div className="sky-window-heading">
          <h3><RiSunFoggyLine aria-hidden="true" />{windowTitle}</h3>
          <strong>{formatTime(evening.start)}–{formatTime(evening.end)}</strong>
        </div>
        <p className="sky-window-source">
          {golden ? "Sunsethue 黄金时段" : blue ? "Sunsethue 蓝调时段" : "天文参考 · 日落前 15 分钟至后 25 分钟"}
          {viewingStrength === "weak" && " · 观赏条件偏弱"}
        </p>
        {warmup && <div className="sky-focus-opening">
          <span style={{ "--opening-at": position(opening, view) } as CSSProperties}>
            建议开播 <b>{formatTime(opening)}</b>
          </span>
        </div>}
        <div className="sky-focus-track" aria-hidden="true">
          {blue && golden && <WindowMark span={blue} view={view} kind="blue" />}
          <WindowMark span={evening} view={view} kind="viewing" />
          <i className="sky-marker setting" style={{ left: position(dusk, view) }} />
          {warmup && <i className="sky-marker opening" style={{ left: position(opening, view) }} />}
          {selected !== undefined && selected >= view.start && selected <= view.end &&
            <i className="sky-marker selected" style={{ left: position(selected, view) }} />}
          {liveFocus && <i className="sky-marker now" style={{ left: position(now, view) }} />}
        </div>
        <div className="sky-focus-scale">
          <span>{formatTime(view.start)}</span>
          <b style={{ left: position(dusk, view) }}>日落 {formatTime(dusk)}</b>
          <span>{formatTime(view.end)}</span>
        </div>
        {blue && golden && <p className="sky-blue-hour">蓝调时段 <b>{formatTime(blue.start)}–{formatTime(blue.end)}</b></p>}
      </section> : <p className="sky-no-window">日落时段暂无</p>}
    </div>
    {track && <section className="solar-context" aria-label="当地昼夜">
      <div className="solar-context-label">
        <h3>{showDark ? <RiMoonLine aria-hidden="true" /> : <RiSunLine aria-hidden="true" />}
          {track.relation === "today" ? "今日昼夜" : "当日昼夜"}</h3>
        {track.relation === "today" && <b className="solar-context-now">
          <RiTimeLine aria-hidden="true" />现在 {clock(now, zone)}{track.known ? " · " + (showDark ? "夜间" : "白昼") : ""}
        </b>}
        {track.relation !== "today" && <span>{date}</span>}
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
