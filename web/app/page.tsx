"use client";
import { PostliveReview } from "@/components/tide/postlive-review";
import { ContinuousRecorder } from "@/components/tide/continuous-recorder";
import { ForecastPanel } from "@/components/tide/forecast";
import { Archive, FollowUp } from "@/components/tide/archive";
import type { NextPlan } from "@/lib/workspace";
import { Rooms, Timeline } from "@/components/tide/rooms";
import { Library } from "@/components/tide/library";
import { useWorkspace, modes, date } from "@/lib/workspace";
import { RiVideoAddLine, RiBookOpenLine } from "@remixicon/react";
import { ProductLogo, AppearancePicker } from "@/components/tide/brand";
import { useState, useEffect } from "react";
import {
  RiSideBarLine,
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
import { useWorkspaceMotion } from "@/lib/use-workspace-motion";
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
  const [postliveVersion, setPostliveVersion] = useState("");
  const [postliveEvidence, setPostliveEvidence] = useState<{
    session: string;
    id: string;
  }>();
  useEffect(() => {
    if (location.hash === "#postlive") {
      document
        .getElementById("postlive-recorder")
        ?.scrollIntoView({ block: "start" });
    }
  }, [w.data.workspace]);
  const current = w.session && !w.session.ended ? w.session : null;
  const [archiveId, chooseArchive] = useState("");
  const [liveLog, showLiveLog] = useState(false);
  const archives = w.data.sessions.filter((s) => s.ended);
  const archive = archives.find((s) => s.id === archiveId) ?? archives[0];
  const [draft, editDraft] = useState<NextPlan>();
  const plan = draft ?? w.data.plan;
  const [samplePlan, showSample] = useState(false);
  const [prepared, prepare] = useState<{
    room: string;
    title: string;
    key: string;
  }>();
  const [page, setPage] = useState(1);
  const pageMotion = useWorkspaceMotion(page);
  const [title, setTitle] = useState(sessionTitle);
  const [experiment, setExperiment] = useState(false);
  const [collapsed, collapse] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("view") === "forecast") {
      setPage(0);
      collapse(false);
    }
  }, []);
  const [selected, choose] = useState<number | null>(0);
  const [stage, select] = useState(2);
  function enter() {
    feed.stop();
    choose(0);
    setPage(1);
  }
  async function navigate(next: number) {
    showLiveLog(false);
    if (next === 1 && w.active && w.active.id !== current?.id) {
      if (await w.act("read")) enter();
      return;
    }
    setPage(next);
  }
  function showArchive(id: string) {
    chooseArchive(id);
    navigate(2);
  }
  async function savePlan(start: boolean) {
    if (!plan) return;
    if (draft) {
      const ok = await w.act("savePlan", {
        ...draft,
        source: draft.source.id,
        room: draft.source.room,
        slot: draft.source.started,
        basis: draft.source.title,
      });
      if (!ok) return;
      editDraft(undefined);
    }
    if (start) {
      if (w.active) {
        w.fail("计划已保存。请先结束当前场次，再准备新场次。");
        return;
      }
      prepare({
        room: plan.source.room,
        title: plan.title.trim(),
        key: crypto.randomUUID(),
      });
      navigate(3);
    }
  }
  const source =
    page === 2
      ? liveLog
        ? current
        : (archive ?? current)
      : page === 1
        ? current
        : plan?.source;
  if((w.data.access==="locked" && page!==0) || (!w.data.workspace && w.error && page!==0)) return <section className="panel room-login">
    <ProductLogo/><h1>荣山寮商家工作台</h1>
    <p>在采集电脑点击助手的「打开工作台」。其他电脑首次使用时，打开助手复制的登录链接即可。</p>
    {w.error && <p role="alert">{w.error}</p>}
    <a href="/tide-copilot/TideCapture-1.3.0-win-x64.zip" download>下载 Windows 采集助手</a>
    <Button variant="secondary" size="small" onClick={()=>w.act("open")}>检查登录状态</Button>
  </section>;
  const waitingForRoom=w.data.singleStore && !current && page===1;
  return (
    <div className="workspace" data-compact={collapsed}>
      <nav aria-label="主导航">
        <div className="brand" title="聊一寮"><ProductLogo /></div>
        {tabs.map(([label, Icon], i) => (
          <button
            key={label}
            title={label}
            aria-label={label}
            aria-current={page === i ? "page" : undefined}
            onClick={() => navigate(i)}
          >
            <Icon size={21} />
            {!collapsed && <span className="nav-label">{label}</span>}
          </button>
        ))}
        <button
          aria-label={collapsed ? "展开导航" : "收起导航"}
          title={collapsed ? "展开导航" : "收起导航"}
          aria-expanded={!collapsed}
          onClick={() => collapse(!collapsed)}
        >
          <RiSideBarLine size={20} />
          {!collapsed && <span className="nav-label">收起导航</span>}
        </button>
      </nav>
      <div className="desk">
        <header>
          <div className="wrap bar">
            <b>{tabs[page][0]}</b>
            {page < 3 && (
              <span className="demo">
                {page === 0 && !plan && !samplePlan
                  ? "天气策划"
                  : source
                    ? modes[source.mode]
                    : w.data.singleStore && page===1 ? "等待直播间" : "模拟演示"}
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
              {page < 3 &&
                !(page === 2 && archive) &&
                !(page === 0 && (plan || !samplePlan)) && (
                  <Assistant
                    feed={feed}
                    w={current && page !== 0 ? w : undefined}
                    page={page}
                    selected={selected}
                    stage={stage}
                  />
                )}
              <RiStore2Line size={18} />
              {source || page >= 3 || (page === 0 && !samplePlan)
                ? "我的工作区"
                : "海屿露营地"}

            </div>
            <AppearancePicker />
          </div>
        </header>
        <main className="wrap" ref={pageMotion}>
          {!w.data.workspace && !w.error && !w.data.access && (
            <section className="panel post-recorder" data-idle="true" aria-busy="true">
              <div className="row"><strong>全程录音</strong><span>正在连接工作区…</span></div>
            </section>
          )}
          {!!w.data.workspace && (
            <ContinuousRecorder
              session={w.active}
              workspace={w.data.workspace}
              deviceStatus={w.data.connection} refreshFailed={w.refreshFailed}
              liveASR={!!w.data.liveASR} speech={w.data.liveSpeech}
            />
          )}
          {w.error && (
            <div className="notice" role="alert">
              {w.error}
              <button onClick={() => w.fail("")}>关闭</button>
            </div>
          )}
          <div data-workspace-page="" hidden={page !== 3 && !waitingForRoom}>
            <Rooms
              key={prepared?.key ?? "default"}
              prepared={prepared}
              review={showArchive}
              w={w}
              enter={enter}
              library={() => navigate(4)}
            />
          </div>
          <div data-workspace-page="" hidden={page !== 4}>
            <Library w={w} />
          </div>
          <div data-workspace-page="" hidden={page !== 0}>
            {page === 0 && (
              <ForecastPanel
                w={w}
                change={(next) => {
                  editDraft(next);
                  showSample(false);
                }}
              />
            )}
            {!plan && (
              <Button
                variant="secondary"
                size="small"
                onClick={() => showSample(!samplePlan)}
              >
                {samplePlan ? "收起模拟计划" : "查看模拟计划"}
              </Button>
            )}
            {plan ? (
              <FollowUp
                draft={plan}
                change={editDraft}
                prepare={() => savePlan(true)}
                save={() => savePlan(false)}
                saved={!draft}
                busy={w.busy}
                back={() => {
                  if (plan.source.id) showArchive(plan.source.id);
                }}
              />
            ) : (
              samplePlan && (
                <Plan
                  {...{ title, setTitle, experiment }}
                  start={() => navigate(1)}
                />
              )
            )}
          </div>
          <div data-workspace-page="" hidden={page !== 1 || waitingForRoom || !w.data.workspace}>
            <Live
              key={current?.id ?? "demo"}
              feed={feed}
              w={current ? w : undefined}
              finish={() => {
                choose(0);
                chooseArchive(current?.id ?? "");
                navigate(3);
              }}
              {...{ title, selected, choose, stage, select }}
              active={page === 1}
              review={() => {
                navigate(2);
                showLiveLog(!!current);
              }}
            />
          </div>
          <div data-workspace-page="" hidden={page !== 2}>
            {page === 2 && archive && !liveLog ? (
              <>
                <div className="archive-select">
                  <label>
                    复盘场次
                    <select
                      value={archive.id}
                      onChange={(e) => chooseArchive(e.target.value)}
                    >
                      {archives.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} · {modes[s.mode]} · {date(s.started)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    variant="secondary"
                    size="small"
                    onClick={() => navigate(3)}
                  >
                    历史记录
                  </Button>
                </div>
                <PostliveReview
                  key={archive.id}
                  session={archive}
                  onVersion={setPostliveVersion}
                  seek={postliveEvidence}
                  plan={(next) => {
                    editDraft({ ...next, revision: w.data.plan?.revision });
                    navigate(0);
                  }}
                />
                <Archive
                  key={archive.id}
                  revision={postliveVersion}
                  onEvidence={(id) =>
                    setPostliveEvidence({ session: archive.id, id })
                  }
                  session={archive}
                  plan={(next) => {
                    editDraft({ ...next, revision: w.data.plan?.revision });
                    navigate(0);
                  }}
                />
              </>
            ) : current ? (
              <Timeline w={w} />
            ) : (
              <Review
                title={title}
                plan={() => {
                  showSample(true);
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
