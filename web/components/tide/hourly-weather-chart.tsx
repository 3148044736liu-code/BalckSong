"use client";

import { useId, useState } from "react";
import {
  RiCloudLine, RiDrizzleLine, RiFlashlightLine, RiMistLine, RiMoonCloudyLine,
  RiMoonLine, RiSnowflakeLine, RiSunCloudyLine, RiSunLine, RiTimeLine,
} from "@remixicon/react";
import {
  Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Button } from "@/components/base/buttons/button";
import type { sunsetHours } from "@/lib/weather";
import styles from "./hourly-weather-chart.module.css";

type Hour = ReturnType<typeof sunsetHours>[number];

const metrics = [
  { field: "rainChance", label: "降雨概率", unit: "%", domain: [0, 100] },
  { field: "tempC", label: "气温", unit: "°C" },
  { field: "cloud", label: "云量", unit: "%", domain: [0, 100] },
  { field: "windKph", label: "风速", unit: "m/s" },
  { field: "visibilityKm", label: "能见度", unit: "km" },
  { field: "precipMm", label: "降水量", unit: "mm" },
  { field: "gustKph", label: "阵风", unit: "m/s" },
] as const;

type Metric = typeof metrics[number];

function reading(hour: Hour, metric: Metric) {
  const value = hour[metric.field];
  if (value == null || !Number.isFinite(value)) return null;
  return metric.unit === "m/s" ? value / 3.6 : value;
}

const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

function formatReading(value: number | null, unit: string) {
  return value == null ? "暂无数据" : numberFormat.format(value) + (unit === "%" ? unit : " " + unit);
}

function weatherIcon(hour: Hour, night: boolean) {
  const condition = hour.condition ?? "";
  if (/雷|thunder/i.test(condition)) return RiFlashlightLine;
  if (/雪|snow|ice pellets/i.test(condition)) return RiSnowflakeLine;
  if (/雨|rain|drizzle|shower/i.test(condition) || (hour.precipMm ?? 0) > 0) return RiDrizzleLine;
  if (/雾|霭|mist|fog/i.test(condition)) return RiMistLine;
  if (hour.cloud == null) return RiTimeLine;
  if (hour.cloud >= 65) return RiCloudLine;
  if (hour.cloud > 20) return night ? RiMoonCloudyLine : RiSunCloudyLine;
  return night ? RiMoonLine : RiSunLine;
}

export function HourlyWeatherChart({ hours, active, onPick, zone, history, event }: {
  hours: Hour[];
  active: Hour | undefined;
  onPick: (stamp: number) => void;
  zone: string;
  history?: boolean;
  event?: string | null;
}) {
  const gradient = useId();
  const detailId = useId();
  const [field, setField] = useState<Metric["field"]>("rainChance");
  const [more, setMore] = useState(false);
  const metric = metrics.find((option) => option.field === field) ?? metrics[0];
  const sunset = Date.parse(event ?? "");
  const nearSunset = hours.some(hour => Math.abs(hour.stamp - sunset) <= 3600000);
  const title = history ? "逐小时历史天气" : nearSunset ? "日落前后逐小时预报" : "逐小时天气预报";
  const localClock = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  });
  const localDate = new Intl.DateTimeFormat("zh-CN", {
    timeZone: zone, month: "2-digit", day: "2-digit",
  });
  const points = hours.map((hour) => ({
    stamp: hour.stamp, time: localClock.format(hour.stamp), value: reading(hour, metric),
  }));
  const selected = points.find((point) => point.stamp === active?.stamp);
  const hasValues = points.some((point) => point.value != null);
  return <section className={styles.outlook} aria-label={title} data-metric={field}>
    <div className={styles.header}>
      <h3><RiTimeLine aria-hidden="true" />{title}</h3>
      {active && <div className={styles.readout} aria-live="polite">
        <span>{localDate.format(active.stamp)} {selected?.time} · {metric.label}</span>
        <b>{formatReading(selected?.value ?? null, metric.unit)}</b>
      </div>}
    </div>
    {active ? <>
      <div className={styles.controls}>
        <div className={styles.metrics} role="group" aria-label="折线图指标">
          {metrics.slice(0, more ? metrics.length : 4).map((option) =>
            <Button key={option.field} type="button" variant="secondary" size="small"
              className={styles.metric} aria-pressed={option.field === field}
              onClick={() => setField(option.field)}>
              {option.label}
            </Button>,
          )}
        </div>
        <Button type="button" variant="secondary" size="small" aria-expanded={more} onClick={() => {
          if (more && metrics.slice(4).some((option) => option.field === field)) setField(metrics[0].field);
          setMore(!more);
        }}>{more ? "收起指标" : "更多指标"}</Button>
      </div>
      {hasValues ? <div className={styles.plot} data-weather-plot>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <AreaChart data={points} margin={{ top: 12, left: 0, right: 22, bottom: 0 }}
            accessibilityLayer={false} onClick={({ activeIndex }) => {
              if (activeIndex == null) return;
              const point = points[Number(activeIndex)];
              if (point) onPick(point.stamp);
            }}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--weather-series)" stopOpacity={0.18} />
                <stop offset="100%" stopColor="var(--weather-series)" stopOpacity={0.015} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--line)" strokeDasharray="3 5" vertical={false} />
            <XAxis dataKey="stamp" tickFormatter={(stamp) => localClock.format(Number(stamp))}
              axisLine={false} tickLine={false} tickMargin={8} minTickGap={15}
              tick={{ fill: "var(--muted)", fontSize: 12 }} />
            <YAxis width={47} axisLine={false} tickLine={false} tickCount={5}
              domain={"domain" in metric ? [...metric.domain] : metric.field === "tempC" ? ["auto", "auto"] : [0, "auto"]}
              tickFormatter={(value) => numberFormat.format(value)}
              tick={{ fill: "var(--muted)", fontSize: 12 }} unit={metric.unit === "%" ? "%" : undefined} />
            <Tooltip
              cursor={{ stroke: "var(--line)", strokeDasharray: "3 3" }}
              contentStyle={{ backgroundColor: "var(--surface)", borderColor: "var(--line)", borderRadius: 7 }}
              labelStyle={{ color: "var(--ink)" }}
              itemStyle={{ color: "var(--weather-series)" }}
              labelFormatter={(stamp) => localClock.format(Number(stamp))}
              formatter={(value) => [formatReading(typeof value === "number" ? value : null, metric.unit), metric.label]}
            />
            <Area type="linear" dataKey="value" stroke="var(--weather-series)" strokeWidth={2.5}
              fill={"url(#" + gradient + ")"} dot={{ r: 2.5, strokeWidth: 0, fill: "var(--weather-series)" }}
              activeDot={{ r: 5, stroke: "var(--weather-plot)", strokeWidth: 2 }} connectNulls={false} isAnimationActive={false} />
            {selected && <ReferenceLine x={selected.stamp} stroke="var(--weather-series)" strokeDasharray="4 4" />}
            {selected?.value != null && <ReferenceDot x={selected.stamp} y={selected.value} r={5.5}
              fill="var(--weather-series)" stroke="var(--weather-plot)" strokeWidth={2} />}
          </AreaChart>
        </ResponsiveContainer>
      </div> : <p className={styles.empty}>当前时段暂无{metric.label}数据。</p>}
      <div className={styles.hours} role="group" aria-label="选择当地小时">
        {hours.map((hour) => {
          const Icon = weatherIcon(hour, hour.stamp > sunset);
          const time = localClock.format(hour.stamp);
          const value = formatReading(reading(hour, metric), metric.unit);
          return <button key={hour.stamp} type="button" aria-pressed={hour.stamp === active.stamp}
            className={styles.hour} aria-label={localDate.format(hour.stamp) + " " + time + " 时段"}
            title={[hour.condition, metric.label + " " + value].filter(Boolean).join(" · ")}
            onClick={() => onPick(hour.stamp)}>
            <time dateTime={hour.time ?? undefined}>{time}</time>
            <Icon aria-hidden="true" />
          </button>;
        })}
      </div>
      <p className={styles.detail} id={detailId}>
        {active.condition && <span>{active.condition}</span>}
        <span>能见度 {formatReading(active.visibilityKm, "km")}</span>
        <span>降水量 {formatReading(active.precipMm, "mm")}</span>
        {active.windDirection != null && <span>风向 {Math.round(active.windDirection)}°</span>}
      </p>
    </> : <p className={styles.empty}>暂无可匹配的日落时段数据。</p>}
  </section>;
}
