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
  const data = points ?? trend;
  const selected = minute === undefined ? data[data.length - 1] : trend[minute];
  const ticks = data.filter((point) => point.minute % (onPick ? 5 : 6) === 0);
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
            <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1">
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
            dataKey="time"
            ticks={ticks.map((t) => t.time)}
            axisLine={false}
            tickLine={false}
            tickMargin={9}
          />
          <YAxis width={55} axisLine={false} tickLine={false} tickCount={5} />
          <Tooltip formatter={(value) => [value, "在线人数"]} />
          <Area
            isAnimationActive={false}
            type="monotone"
            dataKey="online"
            stroke="var(--ocean)"
            strokeWidth={2.6}
            fill="url(#sea)"
          />
          <ReferenceLine
            x={selected.time}
            stroke="var(--ocean)"
            strokeDasharray="3 3"
          />
          <ReferenceDot
            x={selected.time}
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
