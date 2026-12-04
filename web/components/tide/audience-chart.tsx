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
import { useId } from "react";
import { trend } from "@/lib/demo";

export function AudienceChart({
  minute,
  onPick,
  points,
}: {
  points?: typeof trend;
  minute?: number;
  onPick?: (n: number) => void;
}) {
  const gradient = useId();
  const data = points ?? trend;
  const selected = minute === undefined ? data[data.length - 1] : data[minute];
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
            dataKey="minute"
            tickFormatter={(i) => data[i]?.time ?? ""}
            ticks={ticks.map((t) => t.minute)}
            axisLine={false}
            tickLine={false}
            tickMargin={9}
          />
          <YAxis width={55} axisLine={false} tickLine={false} tickCount={5} />
          <Tooltip
            labelFormatter={(i) => data[Number(i)]?.time ?? ""}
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
            x={selected.minute}
            stroke="var(--ocean)"
            strokeDasharray="3 3"
          />
          <ReferenceDot
            x={selected.minute}
            y={selected.online}
            r={5}
            fill="var(--ocean)"
            stroke="white"
            strokeWidth={2}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
