import { appPath } from "./app-path";
import type { Forecast } from "./weather";

export async function fetchRegionalForecast(signal: AbortSignal): Promise<Forecast> {
  const response = await fetch(appPath("/weather.json"), { cache: "no-store", signal });
  if (!response.ok) throw Error("区域预报暂不可用");
  const data: Forecast = await response.json();
  if (data.timezone !== "Asia/Shanghai" || !Number.isFinite(Date.parse(data.updated)) ||
      !Array.isArray(data.daily?.time) || !Array.isArray(data.daily.sunrise) || !Array.isArray(data.daily.sunset) ||
      !Array.isArray(data.hourly?.time) ||
      ![data.hourly.temperature_2m, data.hourly.cloud_cover, data.hourly.precipitation_probability,
        data.hourly.wind_speed_10m, data.hourly.visibility].every(Array.isArray)) throw Error("区域预报数据不完整");
  return data;
}
