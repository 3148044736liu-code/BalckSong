import { appPath } from "@/lib/app-path";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { RiCalendarScheduleLine, RiCloudLine, RiDropLine, RiExternalLinkLine, RiEyeLine, RiRefreshLine, RiSunFoggyLine, RiTempHotLine, RiTimeLine, RiWindyLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { date, type NextPlan, type Workspace } from "@/lib/workspace";
import { HourlyOutlook, SunsetSchedule } from "./sunset-outlook";
import { localDayBounds, localSolarDate, openMeteoHours, opportunity, photoConditions, scoreLabel, type Forecast, type WeatherQuery } from "@/lib/weather";

const weatherErrors: Record<string, string> = {
  WEATHERAPI_NOT_CONFIGURED: "基础天气服务待配置。",
  SUNSETHUE_NOT_CONFIGURED: "晚霞服务待配置。",
  DATE_OUT_OF_RANGE: "请选择当地昨天、今天或接下来的两天。",
  INVALID_QUERY: "请检查地点、经纬度和查询日期。",
  LOCATION_NOT_FOUND: "未找到该地，请补充省份或国家，也可直接输入经纬度。",
  NO_FORECAST: "所选日期暂无天气数据。",
  NO_MODEL: "这个日期暂无晚霞模型数据。",
  AUTH_FAILED: "数据源认证失败。",
  QUOTA_EXHAUSTED: "数据源调用额度已用尽。",
  RATE_LIMITED: "数据源请求过密，请稍后再试。",
  PLAN_RESTRICTED: "当前套餐未开放这项数据。",
};

function localTime(value: string | null | undefined, timeZone: string, withDate = false) {
  const time = Date.parse(value ?? "");
  return Number.isFinite(time) ? new Intl.DateTimeFormat("zh-CN", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(withDate ? { month: "2-digit", day: "2-digit" } : {}),
  }).format(time) : "暂无";
}

function metric(value: number | null | undefined, unit: string) {
  return value == null ? "暂无" : Number(value.toFixed(1)) + unit;
}

type WeatherMetrics = {
  temp?: number | null; cloud?: number | null; rain?: number | null;
  visibility?: number | null; wind?: number | null;
};

function WeatherStrip({ values }: { values: WeatherMetrics }) {
  const items = [
    { label: "气温", value: metric(values.temp, "°C"), Icon: RiTempHotLine },
    { label: "云量", value: metric(values.cloud, "%"), Icon: RiCloudLine },
    { label: "降雨概率", value: metric(values.rain, "%"), Icon: RiDropLine },
    { label: "能见度", value: metric(values.visibility, " km"), Icon: RiEyeLine },
    { label: "风速", value: metric(values.wind, " km/h"), Icon: RiWindyLine },
  ];
  return <dl className="forecast-metrics">{items.map(({ label, value, Icon }) => (
    <div key={label}><dt><Icon aria-hidden="true" />{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}

function ForecastSummary({ start, set, heading, badge, score, scoreType, reason, note, values, source, updated, daylight, children }: {
  start?: string; set: string; heading: string; badge?: string; score: number | null; scoreType: string;
  reason: string; note: ReactNode; values: WeatherMetrics; source: ReactNode; updated: string; daylight: ReactNode; children: ReactNode;
}) {
  return <>
    <div className="sunset-overview">
      <div className="sunset-start"><span>{start ? "建议开播时间" : "当地日落时间"}</span>
        <strong>{start ?? set}</strong>
        {start && <small><RiTimeLine aria-hidden="true" />日落前 30 分钟预热</small>}
      </div>
      <div className="sunset-day">{daylight}</div>
      <div className="sunset-summary">
        <h3><RiCloudLine aria-hidden="true" />{heading}</h3>
        <div className="sunset-tags">{badge && <span>{badge}</span>}
          {score != null && <b>{scoreType} {score} / 100</b>}</div>
        <p>{reason}</p><small>{note}</small>
      </div>
    </div>
    <WeatherStrip values={values} />
    <div className="forecast-source"><span>{source}</span><span>{updated}</span></div>
    {children}
  </>;
}

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}<RiExternalLinkLine aria-hidden="true" /></a>;
}

function ExternalWeather({ data, conditions, start }: {
  data: WeatherQuery; conditions: ReturnType<typeof photoConditions>; start?: string;
}) {
  const { weather, sunset, place } = data;
  const zone = place.timezone;
  const sample = conditions.nearest;
  const current = weather.current;
  const score = sunset.score;
  const placeName = [...new Set([place.name, place.region, place.country].filter(Boolean))].join(" · ");
  return <>
    {(weather.stale || sunset.stale) && <p role="status" className="forecast-status">部分数据来自过期缓存</p>}
    {conditions.alerts.map((alert, index) => <p key={index} role="status" className="forecast-status forecast-alert">天气预警 · {alert.title ?? alert.event ?? "查看当地气象预警"}</p>)}
    <ForecastSummary start={start} set={localTime(conditions.event, zone)}
      score={score} scoreType="模型质量分"
      heading={score == null ? "晚霞评分暂无" : "晚霞" + scoreLabel(score)}
      reason={conditions.reason}
      note={score == null ? (data.kind === "history" ? "历史日期无晚霞预测" : weatherErrors[sunset.status] ?? "晚霞模型暂不可用")
        : sunset.qualityText ?? "Sunsethue 日落质量预测"}
      values={{ temp: sample?.tempC, cloud: sample?.cloud, rain: sample?.rainChance, visibility: sample?.visibilityKm, wind: sample?.windKph }}
      source={<><SourceLink href="https://www.weatherapi.com/">WeatherAPI.com</SourceLink>
        {sunset.time && <> · <SourceLink href="https://sunsethue.com/">Sunsethue</SourceLink></>}
        {" · "}{localTime(sample?.time, zone)} {data.kind === "history" ? "历史时段" : "预报时段"}</>}
      updated={"更新于 " + localTime(weather.updatedAt, zone, true) + "（" + zone + "）"}
      daylight={<SunsetSchedule day={data.date} sunrise={weather.sunrise} set={weather.sunset ?? conditions.event} event={conditions.event}
        zone={zone} warmup={Boolean(start)} sunset={sunset} />}
    >
      <HourlyOutlook samples={weather.hourly} event={conditions.event} zone={zone} history={data.kind === "history"} />
    </ForecastSummary>
    <details className="forecast-tools"><summary>更多天气详情</summary>
      <div className="forecast-details">
        <p>{placeName} · {zone}{weather.moonPhase && " · 月相 " + weather.moonPhase}</p>
        {current && <p>当前 {current.condition ?? "天气暂无"} · {metric(current.tempC, "°C")} · 体感 {metric(current.feelsLikeC, "°C")}
          {" · 湿度 "}{metric(current.humidity, "%")}{" · PM₂.₅ "}{metric(current.airQuality?.pm25, " μg/m³")}</p>}
        <p>日落附近{sample?.condition && " · " + sample.condition} · 体感 {metric(sample?.feelsLikeC, "°C")} · 降水量 {metric(sample?.precipMm, " mm")}
          {" · 风向 "}{metric(sample?.windDirection, "°")} · 湿度 {metric(sample?.humidity, "%")} · 紫外线 {metric(sample?.uv, "")}</p>
        {weather.alerts === null && data.kind !== "history" && <p>预警数据未提供</p>}
        {sunset.direction != null && <p>日落方向 {metric(sunset.direction, "°")}</p>}
        {sunset.cloud != null && <p>预测云量 {metric(sunset.cloud, "%")}</p>}
        {sunset.time && <p>晚霞模型更新于 {localTime(sunset.modelRun ?? sunset.updatedAt, zone, true)}</p>}
      </div>
    </details>
  </>;
}

export function ForecastPanel({
  w,
  change,
}: {
  w: Workspace;
  change: (p: NextPlan) => void;
}) {
  const [data, set] = useState<Forecast>();
  const [external, setExternal] = useState<WeatherQuery>();
  const [query, setQuery] = useState("");
  const [location, setLocation] = useState("");
  const [day, setDay] = useState("");
  const [fallbackNotice, setFallbackNotice] = useState("");
  const [error, fail] = useState("");
  const [version, reload] = useState(0);
  const [room, setRoom] = useState(
    w.data.plan?.source.room ?? w.data.sessions[0]?.room ?? "",
  );
  const [choice, select] = useState("");
  const [activity, describe] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    set(undefined);
    setExternal(undefined);
    setFallbackNotice("");
    fail("");
    async function load() {
      let problem = "天气预报暂不可用，请稍后刷新。";
      try {
        const response = await fetch(appPath("/api/weather") + query, {
          cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(22000)]),
        });
        if (response.headers.get("content-type")?.includes("application/json")) {
          const result = await response.json();
          if (response.ok && result.place?.timezone && Array.isArray(result.weather?.hourly) && result.sunset) {
            photoConditions(result);
            localTime(result.weather.updatedAt, result.place.timezone);
            if (!abort.signal.aborted) setExternal(result);
            return;
          }
          problem = weatherErrors[result.error] ?? problem;
        }
      } catch {
        if (abort.signal.aborted) return;
      }
      if (!query) {
        try {
          const response = await fetch(appPath("/weather.json"), {
            cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]),
          });
          if (response.ok) {
            const forecast = await response.json();
            opportunity(forecast);
            if (!abort.signal.aborted) {
              set(forecast);
              setFallbackNotice(problem + " 已使用 Open-Meteo 荣山寮预报。");
            }
            return;
          }
        } catch {
          if (abort.signal.aborted) return;
        }
      }
      if (!abort.signal.aborted) fail(problem);
    }
    void load();
    const tick = setTimeout(() => reload((v) => v + 1), 15 * 60000);
    return () => {
      abort.abort();
      clearTimeout(tick);
    };
  }, [version, query]);
  // Free-date queries follow the selected location across midnight, including after a sleeping tab resumes.
  const externalZone = external?.place.timezone;
  useEffect(() => {
    if (!externalZone || new URLSearchParams(query).has("date")) return;
    const today = localSolarDate(Date.now(), externalZone);
    const bounds = localDayBounds(today, externalZone);
    if (!bounds) return;
    function checkDate() {
      if (localSolarDate(Date.now(), externalZone!) !== today) reload((v) => v + 1);
    }
    const timer = window.setTimeout(checkDate, Math.max(0, bounds.end - Date.now()) + 20);
    document.addEventListener("visibilitychange", checkDate);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", checkDate); };
  }, [externalZone, query, version]);
  let slot: ReturnType<typeof opportunity> | undefined;
  try {
    if (data) slot = opportunity(data);
  } catch {
    slot = undefined;
  }
  const photo = external ? photoConditions(external) : undefined;
  const fallbackEvent = slot ? slot.day + "T" + slot.sunset + ":00+08:00" : null;
  const forecastDay = external?.date ?? slot?.day;
  const customLocation = new URLSearchParams(query).has("city") || new URLSearchParams(query).has("lat");
  const plan = external && photo && photo.start && photo.event && !customLocation &&
    external.kind === "forecast" && !external.weather.stale && external.place.timezone === "Asia/Shanghai" &&
    Date.parse(photo.start) > Date.now()
    ? {
      day: external.date, start: localTime(photo.start, "Asia/Shanghai"),
      scene: photo.scene,
      basis: "日落 " + localTime(photo.event, "Asia/Shanghai") + " · " +
        (external.sunset.score === null ? "晚霞评分暂无" : "晚霞观赏指数 " + external.sunset.score) +
        " · " + photo.reason,
    }
    : slot ? {
      day: slot.day, start: slot.start, scene: slot.scene,
      basis: "日落 " + slot.sunset + " · " + slot.label + " · 云量 " + slot.cloud + "% · 降雨概率 " + slot.rain + "%",
    } : undefined;
  const items = w.data.items.filter(
    (i) =>
      i.valid &&
      ["商品", "套餐", "房型", "优惠"].includes(i.category) &&
      (!i.expiry || !plan || i.expiry >= plan.day),
  );
  const product = items.find((i) => i.id === choice);
  function generate() {
    if (!plan) return;
    const scene = plan.scene;
    const item = product?.name || "到店体验";
    const event = activity.trim();
    const action =
      scene === "海边日落"
        ? "带大家看看现在的海面和天空"
        : "带大家看看店里的环境和服务";
    change({
      source: {
        id: null,
        room,
        mode: "forecast",
        started: plan.day + "T" + plan.start + ":00+08:00",
        title: plan.basis.slice(0, 100),
      },
      title: ("荣山寮" + scene + " · " + item).slice(0, 80),
      opening:
        "欢迎来荣山寮！先" +
        action +
        "。大家想先了解" +
        item +
        "，还是先看周边环境？",
      test:
        "先" +
        action +
        "，再介绍" +
        item +
        "。" +
        (event ? "现场活动：" + event + "。" : "") +
        "记录两段在线人数和咨询量，观察讲解切换前后的变化。",
      check:
        "开播前核对天气和现场条件，准备" +
        (product?.mime ? "「" + item + "」对应素材" : "实景和路线图") +
        "。核对当日价格、可预约时段和使用条件。收尾前逐条回答未解决的咨询。",
      revision: w.data.plan?.revision,
    });
  }
  return (
    <section className="panel forecast">
      <div className="forecast-header">
        <div className="forecast-heading">
          <h2><RiSunFoggyLine aria-hidden="true" />{customLocation ? (external?.place.name ?? "查询地点") + " · 天气与晚霞" : "荣山寮 · 直播机会"}</h2>
          {forecastDay && <time dateTime={forecastDay}>
            {forecastDay.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, "$1年$2月$3日")}
          </time>}
        </div>
        <Button size="small" variant="secondary" leadingIcon={RiRefreshLine} onClick={() => reload((v) => v + 1)}>刷新预报</Button>
      </div>
      {external && photo ? <ExternalWeather data={external} conditions={photo} start={plan?.start} />
        : slot && data ? <ForecastSummary start={slot.start} set={slot.sunset}
          score={slot.score} scoreType="规则指数"
          heading={slot.label.startsWith("观赏") ? "晚霞" + slot.label : slot.label} badge={slot.confidence + "置信度"}
          reason={slot.score == null ? slot.reason : slot.scene === "室内探店" ? "建议备好室内机位，开播前复核西侧天空。" : slot.reason} note="Open-Meteo 规则估算 · 未计入西侧云层高度"
          values={{ temp: slot.temp, cloud: slot.cloud, rain: slot.rain, visibility: slot.visibility / 1000, wind: slot.wind }}
          source={<><SourceLink href="https://open-meteo.com/">Open-Meteo 预报</SourceLink> · {slot.hour} 时段</>}
          updated={"更新于 " + date(slot.updated) + "（北京时间）"}
          daylight={<SunsetSchedule day={slot.day} daily={data.daily} sunrise={null} set={null}
            event={fallbackEvent} warmup zone="Asia/Shanghai" />} >
            <HourlyOutlook samples={openMeteoHours(data.hourly)} event={fallbackEvent} zone="Asia/Shanghai" />
          </ForecastSummary>
        : <p role="status" className="forecast-message">{error || (data ? "预报已过期，请刷新。" : "正在读取预报…")}</p>}
      <details className="forecast-tools"><summary>更换地点或日期</summary>
        <form className="forecast-search" onSubmit={(e) => {
          e.preventDefault();
          const params = new URLSearchParams();
          const input = location.trim();
          const coords = input.match(/^([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)$/);
          if (coords) {
            params.set("lat", coords[1]);
            params.set("lon", coords[2]);
          } else if (input) {
            params.set("city", input);
          }
          if (day) params.set("date", day);
          const value = params.toString();
          setQuery(value ? "?" + value : "");
          reload((v) => v + 1);
        }}>
          <label>查询地点<input value={location} onChange={(e) => setLocation(e.target.value)}
            maxLength={80} placeholder="荣山寮，或输入城市 / 纬度,经度" /></label>
          <label>当地日期<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
          <Button type="submit" variant="secondary">查天气</Button>
        </form>
        {fallbackNotice && <p role="status">{fallbackNotice}</p>}
      </details>
      {plan && (
        <details className="forecast-tools"><summary>制定开播计划</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              generate();
            }}
          >
            <label>
              直播间号
              <input
                aria-label="策划直播间号"
                pattern="[0-9]{1,24}"
                required
                inputMode="numeric"
                maxLength={24}
                value={room}
                onChange={(e) => setRoom(e.target.value)}
              />
            </label>
            <label>
              主推内容
              <select value={choice} onChange={(e) => select(e.target.value)}>
                <option value="">到店体验</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              当地活动或优惠
              <input
                maxLength={80}
                placeholder="选填，请填写已核实内容"
                value={activity}
                onChange={(e) => describe(e.target.value)}
              />
            </label>
            <Button
              type="submit"
              disabled={!w.data.workspace || w.busy || !/[1-9]/.test(room)}
              leadingIcon={RiCalendarScheduleLine}
            >
              生成天气策划
            </Button>
          </form>
        </details>
      )}
    </section>
  );
}
