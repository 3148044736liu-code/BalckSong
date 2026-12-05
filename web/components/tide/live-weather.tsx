import { useEffect, useState } from "react";
import { RiSunFoggyLine } from "@remixicon/react";
import { fetchRegionalForecast } from "@/lib/regional-forecast";
import { localSolarDate, openMeteoHours, type Forecast } from "@/lib/weather";
import { weatherTheme, weatherThemeLabels } from "@/lib/weather-presentation";
import { SunsetSchedule } from "./sunset-outlook";
import { WeatherStrip } from "./weather-strip";

const zone = "Asia/Shanghai";
const updateClock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const dayLabels = ["今天", "明天", "后天"];

export function LiveWeather() {
  const [offset, setOffset] = useState(0);
  const [forecast, setForecast] = useState<Forecast>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [revision, refresh] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      try {
        const result = await fetchRegionalForecast(AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]));
        if (!abort.signal.aborted) { setForecast(result); setFailed(false); }
      } catch { if (!abort.signal.aborted) setFailed(true); }
    };
    void load();
    const update = () => { setNow(Date.now()); refresh(v => v + 1); };
    const timer = window.setTimeout(update, 15 * 60000);
    const resume = () => { if (!document.hidden) update(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      abort.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", resume);
    };
  }, [revision]);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(clock);
  }, []);

  const day = localSolarDate(now + offset * 86400000, zone);
  const index = forecast?.daily.time.indexOf(day) ?? -1;
  const sunset = forecast?.daily.sunset[index];
  const target = offset === 0 ? now : Date.parse((sunset ?? day + "T17:00") + ":00+08:00");
  const hours = forecast ? openMeteoHours(forecast.hourly).filter(h => h.time?.startsWith(day)) : [];
  const hour = hours.reduce<(typeof hours)[number] | undefined>((best, h) =>
    !best || Math.abs(Date.parse(h.time!) - target) < Math.abs(Date.parse(best.time!) - target) ? h : best, undefined);
  const updated = forecast ? Date.parse(forecast.updated) : undefined;
  const updateDay = updated === undefined ? "" : localSolarDate(updated, zone);
  const stale = updated !== undefined && now - updated > 3 * 3600000;
  return <section className="panel live-weather" aria-label="荣山寮天气">
    <div className="live-weather-head">
      <h2><RiSunFoggyLine aria-hidden />荣山寮天气</h2>
      {forecast && updated !== undefined && <a className="weather-updated" href="https://open-meteo.com/" target="_blank" rel="noreferrer"
        title={"天气来源：Open-Meteo · 北京时间 " + updateDay + " " + updateClock.format(updated)}>
        <time dateTime={forecast.updated}>{updateDay !== localSolarDate(now, zone) && updateDay.slice(5) + " "}{updateClock.format(updated)}</time> 更新
      </a>}
    </div>
    <div className="weather-days" role="group" aria-label="预报日期">
      {dayLabels.map((label, i) => <button type="button" key={label} aria-pressed={i === offset}
        onClick={() => setOffset(i)}>{label}</button>)}
    </div>
    <div className="weather-reading" aria-live="polite">
      {hour ? <>
        <div className="weather-summary"><strong>{weatherThemeLabels[weatherTheme(hour, "open-meteo")]}</strong>
          <small>{day.slice(5)} · {hour.time?.slice(11, 16)} 预报</small></div>
        <WeatherStrip hour={hour} sunrise={forecast?.daily.sunrise[index]?.slice(11, 16) ?? "暂无"} />
      </> : <p>{!forecast && !failed ? "正在读取预报…" : day + " 暂无预报"}</p>}
    </div>
    {stale && <small className="weather-cache" role="status">预报缓存已过期</small>}
    {forecast && index >= 0 && <SunsetSchedule source={{ fallback: forecast }} now={now} compactDay={day} />}
    {failed && <button type="button" className="link" onClick={() => refresh(v => v + 1)}>刷新预报</button>}
  </section>;
}
