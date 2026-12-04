"use client";
import { useState } from "react";
import {
  RiWaterFlashFill,
  RiCalendarScheduleLine,
  RiLiveLine,
  RiBarChartBoxLine,
  RiStore2Line,
  RiArrowRightLine,
  RiSparkling2Fill,
  RiSunFoggyLine,
  RiEditLine,
  RiTimeLine,
  RiMapPinLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { stages, sessionTitle } from "@/lib/demo";
import { Live } from "@/components/tide/live";
import { Review } from "@/components/tide/review";

const tabs = [
  ["播前策划", RiCalendarScheduleLine],
  ["直播工作台", RiLiveLine],
  ["播后复盘", RiBarChartBoxLine],
] as const;

export default function Home() {
  const [page, setPage] = useState(1);
  const [title, setTitle] = useState(sessionTitle);
  const [experiment, setExperiment] = useState(false);
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="brand">
            <i>
              <RiWaterFlashFill size={24} />
            </i>
            潮汐副播
          </div>
          <nav>
            {tabs.map(([label, Icon], i) => (
              <button
                key={label}
                aria-current={page === i ? "page" : undefined}
                onClick={() => setPage(i)}
              >
                <Icon size={18} />
                {label}
              </button>
            ))}
          </nav>
          <div className="account">
            <span className="demo">模拟演示</span>
            <RiStore2Line size={18} />
            海屿露营地<span className="avatar">林</span>
          </div>
        </div>
      </header>
      <main className="wrap">
        <div hidden={page !== 0}>
          <Plan {...{ title, setTitle, experiment }} start={() => setPage(1)} />
        </div>
        <div hidden={page !== 1}>
          <Live title={title} review={() => setPage(2)} />
        </div>
        <div hidden={page !== 2}>
          <Review
            title={title}
            plan={() => {
              setExperiment(true);
              setPage(0);
            }}
          />
        </div>
      </main>
    </>
  );
}

function Plan({
  title,
  setTitle,
  experiment,
  start,
}: {
  title: string;
  setTitle: (s: string) => void;
  experiment: boolean;
  start: () => void;
}) {
  const [editing, edit] = useState(false);
  const [active, select] = useState(1);
  const [draft, update] = useState(title);
  const plan = stages.map((row) => [...row]);
  if (experiment) plan[1][0] = "17:35";
  return (
    <>
      <div className="heading">
        <h1>播前策划</h1>
        <span>12 月 4 日 · 周五</span>
        <Button
          className="ml-auto"
          trailingIcon={RiArrowRightLine}
          onClick={start}
        >
          进入直播工作台
        </Button>
      </div>
      <section className="hero">
        <div className="hero-copy">
          <div className="row">
            <RiMapPinLine size={16} />
            海口 · 荣山寮 <span> / </span> 今日直播机会
          </div>
          {editing ? (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (draft.trim()) {
                  setTitle(draft.trim());
                  edit(false);
                }
              }}
            >
              <input
                aria-label="直播主题"
                value={draft}
                maxLength={24}
                onChange={(e) => update(e.target.value)}
              />
              <Button type="submit">保存</Button>
            </form>
          ) : (
            <h2>
              {title}{" "}
              <button aria-label="编辑主题" onClick={() => edit(true)}>
                <RiEditLine size={20} />
              </button>
            </h2>
          )}
          <p>
            建议 <b>17:30</b>{" "}
            开播，先带观众看海边营位，日落前集中回答双人套餐咨询。
          </p>
          <div className="weather">
            {[
              ["日落时间", "18:02"],
              ["气温", "26°C"],
              ["云量", "38%"],
              ["降雨概率", "10%"],
            ].map(([label, v]) => (
              <div key={label}>
                {label}
                <strong>{v}</strong>
              </div>
            ))}
          </div>
        </div>
        <div className="scene">
          <span>AI 示意图</span>
        </div>
      </section>
      <div className="plan-grid">
        <section className="panel">
          <div className="between">
            <h2>
              <RiTimeLine />
              直播流程
            </h2>
            <small>6 个环节 · 60 分钟</small>
          </div>
          {plan.map(([time, name, desc], i) => (
            <button
              className="stage"
              key={name}
              aria-pressed={active === i}
              onClick={() => select(i)}
            >
              <time>{time}</time>
              <b>{name}</b>
              <span>{desc}</span>
              <RiArrowRightLine size={16} />
            </button>
          ))}
        </section>
        <aside>
          <section className="panel tint">
            <h2>
              <RiSunFoggyLine />
              晚霞观赏条件
            </h2>
            <h3>
              有机会看到晚霞 <small>估算置信度 · 中</small>
            </h3>
            <p>
              云量适中，降雨概率较低。开播前再看一次西侧云层，若遮挡明显，改拍天幕布置。
            </p>
            <small>天气样例 · 16:00 更新 · 模拟估算</small>
          </section>
          <section className="panel">
            <h2>
              <RiSparkling2Fill />
              {plan[active][1]} · 互动话术
            </h2>
            <blockquote>{plan[active][3]}</blockquote>
            <p>
              {experiment
                ? "已带入复盘建议：提前 5 分钟展示海景，对比前十分钟停留。"
                : "点击左侧环节，查看对应话术。"}
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
