"use client";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  ReferenceDot,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { time } from "@/lib/workspace";
import { useId } from "react";
import { trend } from "@/lib/demo";

export function AudienceChart({
  minute,
  onPick,
  points,
  peakMinute,
}: {
  points?: ((typeof trend)[number] & { stamp?: number })[];
  minute?: number;
  peakMinute?: number;
  onPick?: (n: number) => void;
}) {
  const gradient = useId();
  const data = points ?? trend;
  const selected = minute === undefined ? data[data.length - 1] : data[minute];
  const peak = peakMinute === undefined ? undefined : data[peakMinute];
  const stamps = points?.flatMap(p => p.stamp === undefined ? [] : [p.stamp]);
  const timed = !!stamps?.length && stamps.length === data.length;
  const singleTime = timed && stamps[0] === stamps.at(-1);
  const label = (value: number) => timed ? time(new Date(value).toISOString()) : data[value]?.time ?? "";
  if (!selected) return null;
  const selection = timed ? stamps[data.indexOf(selected)] : selected.minute;
  const ticks = data.filter(
    (point) =>
      point.minute %
        (points ? Math.max(1, Math.ceil(data.length / 6)) : onPick ? 5 : 6) ===
      0,
  );
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart
          data={data}
          margin={{ left: -19, right: 22, top: 12, bottom: 0 }}
          onClick={(event) => {
            if (event.activeIndex != null) onPick?.(Number(event.activeIndex));
          }}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--ocean)" stopOpacity={0.21} />
              <stop offset="100%" stopColor="var(--ocean)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            stroke="var(--line)"
            strokeDasharray="4 4"
            vertical={false}
          />
          <XAxis
            dataKey={timed ? "stamp" : "minute"}
            type={timed ? "number" : "category"}
            domain={singleTime ? [stamps[0] - 30000, stamps[0] + 30000] : ["dataMin", "dataMax"]}
            tickFormatter={label}
            ticks={timed ? [...new Set(ticks.map(t => stamps[t.minute]))] : ticks.map(t => t.minute)}
            axisLine={false}
            tickLine={false}
            tickMargin={9}
          />
          <YAxis width={55} axisLine={false} tickLine={false} tickCount={5} />
          <Tooltip
            labelFormatter={i => label(Number(i))}
            formatter={(value) => [value, "在线人数"]}
          />
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="online"
            stroke="var(--ocean)"
            strokeWidth={2.6}
            fill={"url(#" + gradient + ")"}
          />
          <ReferenceLine
            x={selection}
            stroke="var(--ocean)"
            strokeDasharray="3 3"
          />
          <ReferenceDot
            x={selection}
            y={selected.online}
            r={5}
            fill={peak?.minute === selected.minute ? "var(--review-peak, #bb482e)" : "var(--ocean)"}
            stroke="white"
            strokeWidth={2}
          />
          {peak && peak.minute !== selected.minute && (
            <ReferenceDot x={timed ? stamps[data.indexOf(peak)] : peak.minute} y={peak.online} r={5}
              fill="var(--review-peak, #bb482e)" stroke="white" strokeWidth={2} />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
