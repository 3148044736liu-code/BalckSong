import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { RiArrowDownLine, RiCloudLine, RiDrizzleLine, RiHazeLine, RiMoonCloudyLine, RiMoonLine, RiSunCloudyLine, RiSunLine, RiTimeLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { localDayBounds, localSolarDate, solarTimeline, sunsetHours, type DisplayHour, type Forecast, type WeatherQuery } from "@/lib/weather";

function clock(stamp: number, zone: string, date = false) {
  return new Intl.DateTimeFormat("zh-CN", { timeZone: zone, hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", ...(date ? { month: "2-digit", day: "2-digit" } : {}) }).format(stamp);
}

function minutesUntil(from: number, to: number) {
  const minutes = Math.max(0, Math.ceil((to - from) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? hours + "小时" + (minutes % 60 ? minutes % 60 + "分" : "") : minutes + "分钟";
}

// The fallback feed carries the civil times of Rongshanliao without UTC offsets.
function fallbackStamp(value?: string) {
  return value ? value + "+08:00" : null;
}

export function SunsetSchedule({ day, sunrise, set, event, zone, warmup, sunset, daily }: {
  day: string; sunrise: string | null; set: string | null; event: string | null; zone: string;
  warmup: boolean; sunset?: WeatherQuery["sunset"]; daily?: Forecast["daily"];
}) {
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
  // Planning moves to the next available slot, but the default live clock stays on today.
  const date = daily ? localSolarDate(now, zone) : day;
  const index = daily?.time.indexOf(date) ?? -1;
  const bounds = useMemo(() => localDayBounds(date, zone), [date, zone]);
  if (!bounds) return null;
  const track = solarTimeline(bounds, daily ? fallbackStamp(daily.sunrise?.[index]) : sunrise,
    daily ? fallbackStamp(daily.sunset?.[index]) : set, now);
  const { dawn, dusk, phase } = track;
  let next = "";
  if (phase === "day" && dusk !== null) next = "距日落 " + minutesUntil(now, dusk);
  else if (phase === "night" && dawn !== null && now < dawn) next = "距日出 " + minutesUntil(now, dawn);
  else if (phase === "night" && dusk !== null) {
    const tomorrowRise = Date.parse(index >= 0 ? fallbackStamp(daily?.sunrise?.[index + 1]) ?? "" : "");
    next = tomorrowRise >= track.end && tomorrowRise < track.end + 86400000
      ? "距明日日出 " + minutesUntil(now, tomorrowRise) : "日落后 " + minutesUntil(dusk, now);
  }
  return <>
    <figure className="daylight-photo">
      <img src="./weather/sanya-bay-sunset.jpg" width={960} height={720} alt="夕阳穿过云层，在三亚湾海面映出金色霞光"
        decoding="async" />
      <figcaption>三亚湾 · 晚霞示意图</figcaption>
    </figure>
    <div className="daylight-times">
      <span>日出 <b>{dawn !== null ? clock(dawn, zone) : "暂无"}</b></span>
      {next && <span className="daylight-state" data-phase={phase}>{next}</span>}
      <span>日落 <b>{dusk !== null ? clock(dusk, zone) : "暂无"}</b></span>
    </div>
    <LightTimeline track={track} date={date} now={now} zone={zone} warmup={warmup && day === date}
      event={day === date ? event : null} sunset={day === date ? sunset : undefined} />
  </>;
}

type WindowPair = [string, string] | null | undefined;
function interval(pair: WindowPair) {
  if (!pair) return null;
  const start = Date.parse(pair[0]), end = Date.parse(pair[1]);
  return Number.isFinite(start) && end > start ? { start, end } : null;
}

function LightTimeline({ track, date, now, warmup, zone, event, sunset }: {
  track: ReturnType<typeof solarTimeline>; date: string; now: number; warmup: boolean; zone: string;
  event: string | null; sunset?: WeatherQuery["sunset"];
}) {
  const { start, end, dawn, dusk, known, relation, phase, progress } = track;
  const pct = (t: number) => Math.max(0, Math.min(100, (t - start) * 100 / (end - start)));
  const time = (t: number) => clock(t, zone, t < start || t >= end);
  const opening = Date.parse(event ?? "") - 30 * 60000;
  const showOpening = warmup && opening >= start && opening < end;
  const periods = [
    { name: "黄金时段", color: "gold", span: interval(sunset?.goldenHour) },
    { name: "蓝调时段", color: "blue", span: interval(sunset?.blueHour) },
  ];
  const phaseText = phase === "day" ? "白昼" : phase === "night" ? "夜间" : "昼夜资料暂无";
  const status = relation === "today" ? phaseText : relation === "past" ? "历史日期" : "预报日期";
  const pointer = progress === null ? date : "现在 " + clock(now, zone);
  const Icon = phase === "night" ? RiMoonLine : phase === "day" ? RiSunLine : RiTimeLine;
  const style = {
    "--sunrise-at": (dawn === null ? 0 : pct(dawn)) + "%",
    "--sunset-at": (dusk === null ? 0 : pct(dusk)) + "%",
    "--elapsed-at": (progress ?? 0) + "%",
  } as CSSProperties;
  return <section className="light-timeline" aria-label="当地昼夜时间轴" data-phase={phase ?? "unavailable"}>
    <div className="outlook-heading"><h3><RiTimeLine aria-hidden="true" />{relation === "today" ? "今日昼夜" : "当日昼夜"}</h3>
      <span className="solar-status"><Icon aria-hidden="true" />{status}</span></div>
    <div className="light-track" style={style}>
      <div className="light-elapsed" data-known={known} role={progress === null ? "img" : "progressbar"}
        aria-label={date + " 当地昼夜时间轴"} aria-valuemin={progress === null ? undefined : 0}
        aria-valuemax={progress === null ? undefined : 100} aria-valuenow={progress === null ? undefined : Math.floor(progress)}
        aria-valuetext={progress === null ? undefined : pointer + "，" + phaseText + "，当天已过 " + Math.floor(progress) + "%"}>
        {progress !== null && <><span className="solar-elapsed-fill" /><i className="solar-now" /></>}
      </div>
      <div className="light-windows" aria-hidden="true">
        {periods.map(p => p.span && p.span.end > start && p.span.start < end && <i key={p.name} data-color={p.color}
          style={{ left: pct(p.span.start) + "%", width: pct(p.span.end) - pct(p.span.start) + "%" }} />)}
        {showOpening && <b className="light-pin opening" style={{ left: pct(opening) + "%" }} />}
        {dusk !== null && <b className="light-pin setting" style={{ left: pct(dusk) + "%" }} />}
      </div>
    </div>
    <div className="light-scale"><span>{clock(start, zone)}</span><b>{pointer}</b><span>{clock(end, zone) === "00:00" ? "24:00" : "次日 " + clock(end, zone)}</span></div>
    <div className="light-legend">
      {known && <><span><i data-color="night" />夜间</span><span><i data-color="day" />白昼</span></>}
      {showOpening && <span><i data-color="opening" />建议开播 <b>{time(opening)}</b></span>}
      {periods.map(p => p.span && <span key={p.name}><i data-color={p.color} />{p.name} <b>{time(p.span.start)} – {time(p.span.end)}</b></span>)}
    </div>
  </section>;
}

const rows = [
  { field: "tempC", label: "气温", unit: "°C" },
  { field: "cloud", label: "云量", unit: "%" },
  { field: "rainChance", label: "降雨概率", unit: "%" },
  { field: "windKph", label: "风速", unit: "km/h" },
  { field: "precipMm", label: "降水量", unit: "mm" },
  { field: "gustKph", label: "阵风", unit: "km/h" },
  { field: "windDirection", label: "风向", unit: "来向" },
  { field: "visibilityKm", label: "能见度", unit: "km" },
] as const;

function number(value: number | null) {
  return value == null || !Number.isFinite(value) ? "—" : String(Number(value.toFixed(1)));
}

export function HourlyOutlook({ samples, event, zone, history }: {
  samples: DisplayHour[]; event: string | null; zone: string; history?: boolean;
}) {
  const hours = sunsetHours(samples, event);
  const sunset = Date.parse(event ?? "");
  const nearest = hours.reduce((best, h) => !best || Math.abs(h.stamp - sunset) < Math.abs(best.stamp - sunset) ? h : best, hours[0]);
  const windScale = Math.max(1, ...hours.flatMap(h => [h.windKph ?? 0, h.gustKph ?? 0]));
  const [picked, pick] = useState<number>();
  const [more, expand] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const active = hours.find(h => h.stamp === picked) ?? nearest;
  useEffect(() => {
    const area = scroll.current;
    const cell = area?.querySelector<HTMLElement>('button[aria-pressed="true"]')?.parentElement;
    if (!area || !cell) return;
    function center() {
      if (!area || !cell || area.scrollWidth <= area.clientWidth) return;
      const labelWidth = area.querySelector("th")?.offsetWidth ?? 0;
      area.scrollLeft += cell.getBoundingClientRect().left + cell.offsetWidth / 2 -
        area.getBoundingClientRect().left - (area.clientWidth + labelWidth) / 2;
    }
    center();
    const observer = new ResizeObserver(center);
    observer.observe(area);
    return () => observer.disconnect();
  }, [active?.stamp]);
  const heading = history ? "日落前后逐小时历史天气" : "日落前后逐小时预报";
  if (!active) return <section className="hourly-outlook"><h3>{heading}</h3><p>暂无可匹配的日落时段数据。</p></section>;
  return <section className="hourly-outlook" aria-label={heading}>
    <div className="outlook-heading"><h3><RiTimeLine aria-hidden="true" />{heading}</h3>
      <Button variant="secondary" size="small" aria-expanded={more} onClick={() => expand(!more)}>{more ? "收起指标" : "更多指标"}</Button></div>
    <div className="hour-scroller" ref={scroll} role="region" aria-label="逐小时天气，可横向滚动" tabIndex={0}>
      <table className="hour-table"><thead><tr><th scope="col">当地时间</th>
        {hours.map(h => {
          const night = h.stamp > sunset;
          const Icon = h.precipMm != null && h.precipMm > 0 ? RiDrizzleLine :
            h.cloud == null ? RiTimeLine : h.cloud >= 65 ? RiCloudLine : h.cloud > 20 ? (night ? RiMoonCloudyLine : RiSunCloudyLine) : (night ? RiMoonLine : RiSunLine);
          return <th key={h.stamp} scope="col" data-active={h.stamp === active.stamp}>
            <button type="button" aria-label={clock(h.stamp, zone, true) + " 时段"} aria-pressed={h.stamp === active.stamp}
              onClick={() => pick(h.stamp)}><time dateTime={h.time ?? undefined}>{clock(h.stamp, zone)}</time><Icon aria-hidden="true" /></button>
          </th>;
        })}</tr></thead>
        <tbody>{rows.slice(0, more ? rows.length : 4).map(({ field, label, unit }) =>
          <tr key={field}><th scope="row">{label}<small>{unit}</small></th>
            {hours.map(h => {
              const value = h[field];
              const percent = field === "cloud" || field === "rainChance";
              const wind = field === "windKph" || field === "gustKph";
              const scale = wind ? windScale : 100;
              return <td key={h.stamp} data-active={h.stamp === active.stamp} data-field={field}>
                {field === "windDirection" && value != null && <RiArrowDownLine className="wind-direction" aria-hidden="true" style={{ "--wind-bearing": value + "deg" } as CSSProperties} />}
                {field === "windDirection" && value != null ? Math.round(value) + "°" : number(value)}
                {(percent || wind) && value != null && <i aria-hidden="true" title={wind ? "风速与阵风使用本时段共同刻度" : undefined}><b style={{ width: Math.min(100, Math.max(0, value / scale * 100)) + "%" }} /></i>}
              </td>;
            })}</tr>)}</tbody></table>
    </div>
    <p className="hour-reading" aria-live="polite"><b>{clock(active.stamp, zone, true)}</b>
      <span>{active.condition ?? "时段详情"}</span><span>能见度 {number(active.visibilityKm)} km</span>
      <span>降水量 {number(active.precipMm)} mm</span></p>
  </section>;
}
