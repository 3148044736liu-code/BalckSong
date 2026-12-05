import { RiCloudLine, RiDropLine, RiEyeLine, RiSunLine, RiTempHotLine, RiWindyLine } from "@remixicon/react";
import type { DisplayHour } from "@/lib/weather";

export function metric(value: number | null | undefined, unit: string) {
  return value == null || !Number.isFinite(value) ? "暂无" : Number(value.toFixed(1)) + unit;
}

export function WeatherStrip({ hour, sunrise }: { hour?: DisplayHour; sunrise?: string }) {
  const wind = hour?.windKph;
  const items = [
    { label: "气温", value: metric(hour?.tempC, "°C"), Icon: RiTempHotLine },
    { label: "云量", value: metric(hour?.cloud, "%"), Icon: RiCloudLine },
    { label: "降雨概率", value: metric(hour?.rainChance, "%"), Icon: RiDropLine },
    { label: "能见度", value: metric(hour?.visibilityKm, " km"), Icon: RiEyeLine },
    { label: "风速", value: metric(wind == null ? null : wind / 3.6, " m/s"), Icon: RiWindyLine },
  ];
  if (sunrise !== undefined) items.push({ label: "日出", value: sunrise, Icon: RiSunLine });
  return <dl className="forecast-metrics">{items.map(({ label, value, Icon }) => (
    <div key={label}><dt><Icon aria-hidden="true" />{label}</dt><dd>{value}</dd></div>
  ))}</dl>;
}
