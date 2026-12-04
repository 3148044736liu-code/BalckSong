"use client";
import { Rooms, Timeline } from "@/components/tide/rooms";
import { Library } from "@/components/tide/library";
import { useWorkspace, modes } from "@/lib/workspace";
import { RiVideoAddLine, RiBookOpenLine } from "@remixicon/react";
import { useState } from "react";
import {
  RiSideBarLine,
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
import { Assistant } from "@/components/tide/assistant";
import { useDanmaku } from "@/lib/use-danmaku";
import { Live } from "@/components/tide/live";
import { Review } from "@/components/tide/review";

const tabs = [
  ["播前策划", RiCalendarScheduleLine],
  ["直播工作台", RiLiveLine],
  ["播后复盘", RiBarChartBoxLine],
  ["直播间管理", RiVideoAddLine],
  ["商家知识库", RiBookOpenLine],
] as const;

export default function Home() {
  const feed = useDanmaku();
  const w = useWorkspace();
  const current = w.session && !w.session.ended ? w.session : null;
  const [page, setPage] = useState(1);
  const [title, setTitle] = useState(sessionTitle);
  const [experiment, setExperiment] = useState(false);
  const [collapsed, collapse] = useState(true);
  const [selected, choose] = useState<number | null>(0);
  const [stage, select] = useState(2);
  function enter() {
    feed.stop();
    choose(0);
    setPage(1);
    collapse(true);
  }
  async function navigate(next: number) {
    if (next === 1 && w.active && w.active.id !== current?.id) {
      if (await w.act("read")) enter();
      return;
    }
    if (next !== page) collapse(next === 1);
    setPage(next);
  }
  return (
    <div className="workspace" data-compact={collapsed}>
      <nav aria-label="主导航">
        <div className="brand" title="潮汐副播">
          <i>
            <RiWaterFlashFill size={25} />
          </i>
          {!collapsed && "潮汐副播"}
        </div>
        {tabs.map(([label, Icon], i) => (
          <button
            key={label}
            title={label}
            aria-label={label}
            aria-current={page === i ? "page" : undefined}
            onClick={() => navigate(i)}
          >
            <Icon size={21} />
            {!collapsed && label}
          </button>
        ))}
        <button
          aria-label={collapsed ? "展开导航" : "收起导航"}
          title={collapsed ? "展开导航" : "收起导航"}
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          <RiSideBarLine size={20} />
          {!collapsed && "收起导航"}
        </button>
      </nav>
      <div className="desk">
        <header>
          <div className="wrap bar">
            <b>{tabs[page][0]}</b>
            {page < 3 && (
              <span className="demo">
                {current && page !== 0 ? modes[current.mode] : "模拟演示"}
              </span>
            )}
            {page === 1 && (
              <Button
                variant="secondary"
                size="small"
                onClick={() => navigate(3)}
              >
                直播间管理
              </Button>
            )}
            <div className="account">
              {page < 3 && (
                <Assistant
                  feed={feed}
                  w={current && page !== 0 ? w : undefined}
                  page={page}
                  selected={selected}
                  stage={stage}
                />
              )}
              <RiStore2Line size={18} />
              {current || page >= 3 ? "我的工作区" : "海屿露营地"}
              <span className="avatar">林</span>
            </div>
          </div>
        </header>
        <main className="wrap">
          {w.error && (
            <div className="notice" role="alert">
              {w.error}
              <button onClick={() => w.fail("")}>关闭</button>
            </div>
          )}
          <div hidden={page !== 3}>
            <Rooms w={w} enter={enter} library={() => navigate(4)} />
          </div>
          <div hidden={page !== 4}>
            <Library w={w} />
          </div>
          <div hidden={page !== 0}>
            <Plan
              {...{ title, setTitle, experiment }}
              start={() => navigate(1)}
            />
          </div>
          <div hidden={page !== 1}>
            <Live
              key={current?.id ?? "demo"}
              feed={feed}
              w={current ? w : undefined}
              finish={() => {
                choose(0);
                navigate(3);
              }}
              {...{ title, selected, choose, stage, select }}
              active={page === 1}
              review={() => navigate(2)}
            />
          </div>
          <div hidden={page !== 2}>
            {current ? (
              <Timeline w={w} />
            ) : (
              <Review
                title={title}
                plan={() => {
                  setExperiment(true);
                  navigate(0);
                }}
              />
            )}
          </div>
        </main>
      </div>
    </div>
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
        <h1>今日直播计划</h1>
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
                : "根据观众回答，选择下一个镜头或讲解重点。"}
            </p>
          </section>
        </aside>
      </div>
    </>
  );
}
