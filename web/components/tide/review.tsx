import { useState } from "react";
import {
  RiSparkling2Fill,
  RiArrowRightLine,
  RiPulseLine,
  RiFocus3Line,
  RiChat3Line,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { trend, stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";

export function Review({ title, plan }: { title: string; plan: () => void }) {
  const [minute, pick] = useState(34);
  const point = trend[minute];
  const stage = stages[point.stage];
  const peak = trend.reduce((best, item) =>
    item.online > best.online ? item : best,
  );
  const low = trend.reduce((best, item) =>
    item.online < best.online ? item : best,
  );
  const metrics = [
    ["累计看播", "3,826"],
    ["在线峰值", peak.online],
    ["平均停留", "58 秒"],
    ["有效咨询", "86"],
    ["预约意向", "24"],
  ];
  return (
    <>
      <div className="heading">
        <h1>本场表现</h1>
        <span>{title} · 17:30 – 18:30</span>
        <Button
          className="ml-auto"
          trailingIcon={RiArrowRightLine}
          onClick={plan}
        >
          带入下一场策划
        </Button>
      </div>
      <section className="panel summary">
        {metrics.map(([name, value]) => (
          <div key={name}>
            {name}
            <strong>{value}</strong>
          </div>
        ))}
      </section>
      <div className="review-grid">
        <section className="panel history">
          <div className="between">
            <h2>
              <RiPulseLine />
              在线人数趋势
            </h2>
            <div className="row">
              <Button
                size="small"
                variant="secondary"
                onClick={() => pick(peak.minute)}
              >
                峰值 {peak.time}
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() => pick(low.minute)}
              >
                低谷 {low.time}
              </Button>
            </div>
          </div>
          <AudienceChart minute={minute} onPick={pick} />
          <div className="evidence">
            <h2>
              <RiFocus3Line />
              {point.time} · {stage[1]}
              <span>{point.online} 人在线</span>
            </h2>
            <p>主播片段　“{stage[3]}”</p>
            <p>
              同期弹幕　
              {
                [
                  "今天去哪儿看日落？",
                  "坐这儿能看到海吗？",
                  "双人套餐里有什么？",
                  "这个位置周末可以预约吗？",
                  "带小朋友怎么订？",
                  "下次什么时候播？",
                ][point.stage]
              }
            </p>
          </div>
        </section>
        <aside>
          <section className="panel">
            <h2>
              <RiChat3Line />
              观众在问什么
            </h2>
            {[
              ["预约与座位", 32],
              ["套餐内容", 26],
              ["交通停车", 18],
              ["其他咨询", 10],
            ].map(([name, n]) => (
              <div key={name} className="demand">
                {name}
                <div>
                  <i style={{ width: (Number(n) / 32) * 100 + "%" }} />
                </div>
                <b>{n}</b>
              </div>
            ))}
          </section>
          <section className="panel tint">
            <h2>
              <RiSparkling2Fill />
              下一场建议
            </h2>
            <h3>把海景漫游提前 5 分钟</h3>
            <p>
              海景漫游期间，在线从 212 升至 295。日落实景环节达到 {peak.online}{" "}
              人峰值。
            </p>
            <p>
              观众可能对环境展示更感兴趣。下场试试 17:35
              开始看海，比较前十分钟平均停留。
            </p>
            <small>单场推测 · 置信度低 · 缺少流量来源</small>
          </section>
        </aside>
      </div>
    </>
  );
}
