import { appPath } from "@/lib/app-path";
import { useEffect, useState } from "react";
import { OpeningWords } from "./opening-words";
import { RiRefreshLine, RiSunFoggyLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { date, type Workspace } from "@/lib/workspace";
import { HourlyWeatherChart } from "./hourly-weather-chart";
import { SunsetSchedule, type TodaySky } from "./sunset-outlook";
import { cameraAdvice, weatherTheme, weatherThemeLabels, type WeatherSource } from "@/lib/weather-presentation";
import { cameraCue, openingTopics, type TopicKnowledge } from "@/lib/weather-opening-topics";
import { metric, WeatherStrip } from "./weather-strip";
import { fetchRegionalForecast } from "@/lib/regional-forecast";
import { automaticWeatherHour, forecastHours, localDayBounds, localSolarDate, nextOpeningTime, openMeteoHours, opportunity, photoConditions, scoreLabel, type DisplayHour, type Forecast, type WeatherQuery } from "@/lib/weather";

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

function TopicWords({ heading, words }: { heading: string; words: readonly string[] }) {
  if (!words.length) return null;
  return <div className="forecast-topic-words">
    <h4>{heading}</h4>
    <ul aria-label={heading}>{words.map(word => <li key={word}>{word}</li>)}</ul>
  </div>;
}

type HourSelection = { day: string; stamp: number; viewAt: number };
type SelectHour = (choice?: HourSelection) => void;

type ForecastSummaryProps = {
  now: number; selection?: HourSelection; onSelect: SelectHour; sunrise?: string | null;
  startBasis?: string;
  knowledge: readonly TopicKnowledge[];
  start?: string; heading: string; badge?: string; score: number | null; scoreType: string;
  reason: string; note?: string; updated: string; provider: WeatherSource;
  day: string; event: string | null; zone: string; todaySky: TodaySky;
  samples: DisplayHour[]; history?: boolean;
  stale?: boolean; alerts?: NonNullable<WeatherQuery["weather"]["alerts"]>;
};

function ForecastSummary({
  start, heading, badge, score, scoreType, reason, note, updated, provider,
  day, event, zone, todaySky, samples, history, stale, alerts, knowledge, now, selection, onSelect, sunrise, startBasis,
}: ForecastSummaryProps) {
  const shown = selection?.day === day ? selection : undefined;
  const today = day === localSolarDate(now, zone);
  const hours = forecastHours(samples, event, day, zone, shown?.viewAt ?? now);
  const opening = start && event ? Date.parse(event) - 30 * 60000 : Date.parse(event ?? "");
  const picked = hours.find(hour => hour.stamp === shown?.stamp);
  const active = picked ?? automaticWeatherHour(hours, now, opening, today);
  const theme = weatherTheme(active, provider);
  const severe = active !== undefined && alerts?.some(alert => {
    if (!/severe|extreme|严重|极端|橙色|红色/i.test(alert.severity ?? "")) return false;
    const starts = Date.parse(alert.effective ?? ""), ends = Date.parse(alert.expires ?? "");
    return (!Number.isFinite(starts) || starts <= active.stamp) && (!Number.isFinite(ends) || ends >= active.stamp);
  });
  const advice = cameraAdvice({ hour: active, event, sunrise, source: provider, stale, history, severe });
  const topics = openingTopics({ label: advice.label, theme, knowledge, day });
  const selectedTime = localTime(active?.time, zone);
  const previewLabel = history ? "历史回看" : picked ? "所选预报" : today ? "自动跟随" : "推荐时段";
  const previewTime = today ? selectedTime : day.slice(5).replace("-", "/") + " " + selectedTime;
  return <>
    <div className="sunset-overview">
      <div className="forecast-opening">
        <div className="forecast-opening-time">
          <span>{start ? "建议开播" : "当地日落"} · {day.slice(5).replace("-", "/")}</span>
          <time dateTime={start ?? event ?? undefined}>{start ?? localTime(event, zone)}</time>
          {start && <small>{startBasis ?? "按当天日落前 30 分钟预热"}</small>}
        </div>
        {advice.keywords.length > 0 && <>
          <OpeningWords words={[advice.label, ...advice.keywords, ...topics.prompts.slice(0, 4)]} />
          <TopicWords heading="延展话题" words={topics.prompts.slice(4)} />
          <TopicWords heading="知识库可聊" words={topics.matches.map(item => item.name)} />
        </>}
      </div>
      <div className="sunset-day">
        <SunsetSchedule source={todaySky} now={now} />
      </div>
      <div className="sunset-summary">
        <div className="forecast-mode">
          <span className="forecast-camera-hour" role="status">{active
            ? previewLabel + " " + previewTime + " · " + weatherThemeLabels[theme]
            : "暂无天气时段"}</span>
          {picked && <Button size="small" variant="secondary" onClick={() => onSelect()}>回到自动</Button>}
        </div>
        <div className="sunset-tags">
          <b>{history ? "主播镜头回看" : "主播镜头建议"}</b>
        </div>
        <p aria-live="polite" title={advice.text}>{cameraCue(advice.label, theme)}</p>
        <div className="forecast-sunset-score" title={[reason, typeof note === "string" ? note : null].filter(Boolean).join(" · ")}>
          <strong>{heading.replace("晚霞观赏条件", "晚霞")}</strong>
          <div className="sunset-tags">
            {badge && <span>{badge}</span>}
            {score !== null && <b>{scoreType} {score} / 100</b>}
          </div>
        </div>
      </div>
    </div>
    <WeatherStrip hour={active} />
    <div className="forecast-source">
      <span>{updated}</span>
    </div>
    <div className="forecast-hourly-layout">
      <HourlyWeatherChart hours={hours} active={active} onPick={stamp => onSelect({ day, stamp, viewAt: shown?.viewAt ?? now })}
        zone={zone} event={event} history={history} />
    </div>
  </>;
}

function ExternalWeather({ data, conditions, start, knowledge, now, selection, onSelect, startBasis }: {
  data: WeatherQuery; conditions: ReturnType<typeof photoConditions>; start?: string;
  knowledge: readonly TopicKnowledge[]; now: number; selection?: HourSelection;
  onSelect: SelectHour; startBasis?: string;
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
    <ForecastSummary start={start} day={data.date} event={conditions.event} zone={zone}
      now={now} selection={selection} onSelect={onSelect} sunrise={weather.sunrise} startBasis={startBasis}
      provider="weatherapi" samples={weather.hourly} todaySky={{ report: data, includeOpening: true }} knowledge={knowledge}
      history={data.kind === "history"} stale={weather.stale || sunset.stale} alerts={weather.alerts ?? undefined}
      score={score} scoreType="模型质量分"
      heading={score == null ? "晚霞评分暂无" : "晚霞" + scoreLabel(score)}
      reason={conditions.reason}
      note={score == null ? (data.kind === "history" ? "历史日期无晚霞预测" : weatherErrors[sunset.status] ?? "晚霞模型暂不可用")
        : "日落质量预测"}
      updated={"更新于 " + localTime(weather.updatedAt, zone, true) + "（" + zone + "）"} />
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

export function ForecastPanel({ w }: { w: Workspace }) {
  const [data, set] = useState<Forecast>();
  const [external, setExternal] = useState<WeatherQuery>();
  const [selection, selectHour] = useState<HourSelection>();
  const [now, setNow] = useState(Date.now);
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
  const [error, fail] = useState("");
  const [version, reload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    fail("");
    async function load() {
      let problem = "天气预报暂不可用，请稍后刷新。";
      try {
        const response = await fetch(appPath("/api/weather"), {
          cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(22000)]),
        });
        if (response.headers.get("content-type")?.includes("application/json")) {
          const result = await response.json();
          if (response.ok && result.place?.timezone && Array.isArray(result.weather?.hourly) && result.sunset) {
            photoConditions(result);
            localTime(result.weather.updatedAt, result.place.timezone);
            if (!abort.signal.aborted) {
              set(undefined);
              setExternal(result);
            }
            return;
          }
          problem = weatherErrors[result.error] ?? problem;
        }
      } catch {
        if (abort.signal.aborted) return;
      }
      try {
        const forecast = await fetchRegionalForecast(AbortSignal.any([abort.signal, AbortSignal.timeout(10000)]));
        if (!abort.signal.aborted) { setExternal(undefined); set(forecast); }
        return;
      } catch {
        if (abort.signal.aborted) return;
      }
      if (!abort.signal.aborted) fail(problem);
    }
    void load();
    const tick = setTimeout(() => reload((v) => v + 1), 15 * 60000);
    return () => {
      abort.abort();
      clearTimeout(tick);
    };
  }, [version]);
  // Refresh the local forecast across midnight, including after a sleeping tab resumes.
  const externalZone = external?.place.timezone;
  useEffect(() => {
    if (!externalZone) return;
    const today = localSolarDate(Date.now(), externalZone);
    const bounds = localDayBounds(today, externalZone);
    if (!bounds) return;
    function checkDate() {
      if (localSolarDate(Date.now(), externalZone!) !== today) reload((v) => v + 1);
    }
    const timer = window.setTimeout(checkDate, Math.max(0, bounds.end - Date.now()) + 20);
    document.addEventListener("visibilitychange", checkDate);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", checkDate); };
  }, [externalZone, version]);
  const zone = external?.place.timezone ?? data?.timezone ?? "Asia/Shanghai";
  const today = localSolarDate(now, zone);
  const fallbackHours = data ? openMeteoHours(data.hourly) : [];
  const todayIndex = data?.daily.time.indexOf(today) ?? -1;
  const todaySunset = data?.daily.sunset[todayIndex];
  let slot: ReturnType<typeof opportunity> | undefined;
  if (data) {
    const todayHours = forecastHours(fallbackHours, todaySunset ? todaySunset + ":00+08:00" : null, today, zone, now);
    const preferred = selection?.day ?? (nextOpeningTime(todayHours, now) !== null ? today : undefined);
    try {
      slot = opportunity(data, now, preferred);
    } catch {
      slot = undefined;
    }
  }
  const photo = external ? photoConditions(external) : undefined;
  const fallbackEvent = slot ? slot.day + "T" + slot.sunset + ":00+08:00" : null;
  const fallbackSunrise = slot?.sunrise ? slot.day + "T" + slot.sunrise + ":00+08:00" : null;
  const forecastDay = external?.date ?? slot?.day;
  const event = photo?.event ?? fallbackEvent;
  const startAt = Date.parse(event ?? "") - 30 * 60000;
  const nextHours = forecastDay === today ? forecastHours(external?.weather.hourly ?? fallbackHours, event, today, zone, now) : [];
  const suggestedStamp = startAt <= now && forecastDay === today ? nextOpeningTime(nextHours, now) : startAt;
  const start = forecastDay && (external ? external.kind === "forecast" && !external.weather.stale : slot) &&
    suggestedStamp !== null && Number.isFinite(suggestedStamp) && suggestedStamp > now
    ? localTime(new Date(suggestedStamp).toISOString(), zone) : undefined;
  const alternate = start && suggestedStamp !== startAt;
  const alternativeAdvice = alternate && suggestedStamp !== null ? cameraAdvice({
    hour: automaticWeatherHour(nextHours, suggestedStamp, startAt, true), event,
    sunrise: external?.weather.sunrise ?? fallbackSunrise, source: external ? "weatherapi" : "open-meteo",
  }) : undefined;
  const startBasis = alternativeAdvice ? "按可用天气时段 · " + alternativeAdvice.label : undefined;
  const openingKnowledge = w.data.items.filter(item => !item.spec?.provisional);
  return (
    <section className="panel forecast">
      <div className="forecast-header">
        <div className="forecast-heading">
          <h2><RiSunFoggyLine aria-hidden="true" />荣山寮 · 直播机会</h2>
          {forecastDay && <time dateTime={forecastDay}>
            {forecastDay.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, "$1年$2月$3日")}
          </time>}
        </div>
        <Button size="small" variant="secondary" leadingIcon={RiRefreshLine} onClick={() => reload((v) => v + 1)}>刷新预报</Button>
      </div>
      {external && photo ? <ExternalWeather data={external} conditions={photo} start={start} knowledge={openingKnowledge}
          now={now} selection={selection} onSelect={selectHour} startBasis={startBasis} />
        : slot && data ? <ForecastSummary start={start} day={slot.day} todaySky={{ fallback: data }} knowledge={openingKnowledge}
          now={now} selection={selection} onSelect={selectHour} sunrise={fallbackSunrise} startBasis={startBasis}
          event={fallbackEvent} zone="Asia/Shanghai" provider="open-meteo" samples={fallbackHours}
          score={slot.score} scoreType="规则指数"
          heading={slot.label.startsWith("观赏") ? "晚霞" + slot.label : slot.label} badge={slot.confidence + "置信度"}
          reason={slot.score == null ? slot.reason : slot.scene === "室内探店" ? "建议备好室内机位，开播前复核西侧天空。" : slot.reason}
          updated={"更新于 " + date(slot.updated) + "（北京时间）"} />
        : <>
          {data && <div className="sunset-day"><SunsetSchedule source={{ fallback: data }} now={now} /></div>}
          <p role="status" className="forecast-message">{error || (data
            ? "暂无可用预报，请刷新。"
            : "正在读取预报…")}</p>
        </>}
    </section>
  );
}
