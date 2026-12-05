"use client";
import { useRef, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { PostliveReview } from "@/components/tide/postlive-review";
import { ConnectionStrip, asrLight, type Light } from "@/components/tide/connection-strip";
import { ContinuousRecorder } from "@/components/tide/continuous-recorder";
import { ForecastPanel } from "@/components/tide/forecast";
import { Archive, FollowUp } from "@/components/tide/archive";
import type { NextPlan } from "@/lib/workspace";
import { Rooms, Timeline } from "@/components/tide/rooms";
import { Library } from "@/components/tide/library";
import { useWorkspace, modes, date } from "@/lib/workspace";
import { RiBookOpenLine } from "@remixicon/react";
import { ProductLogo, AppearancePicker, MerchantLogin } from "@/components/tide/brand";
import { useState, useEffect } from "react";
import {
  RiSideBarLine,
  RiLogoutBoxRLine,
  RiCalendarScheduleLine,
  RiLiveLine,
  RiBarChartBoxLine,
  RiCalendarEventLine,
  RiArrowRightLine,
  RiSparkling2Fill,
  RiSunFoggyLine,
  RiEditLine,
  RiTimeLine,
  RiMapPinLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Avatar } from "@/components/base/avatar/avatar";
import { Dropdown, DropdownItem, DropdownPopover, DropdownTrigger } from "@/components/base/dropdown/dropdown";
import { appPath } from "@/lib/app-path";
import { stages, sessionTitle } from "@/lib/demo";
import { Assistant } from "@/components/tide/assistant";
import { useWorkspaceMotion } from "@/lib/use-workspace-motion";
import { useDanmaku } from "@/lib/use-danmaku";
import { WorkspaceSettings } from "@/components/tide/workspace-settings";
import { LiveStatusRow } from "@/components/tide/live-status-row";
import { Live, LiveStandby } from "@/components/tide/live";
import { Review } from "@/components/tide/review";
import { RestaurantReview } from "@/components/tide/review-demo";
import { demoPlan, demoTitle } from "@/lib/review-demo";
import "@/styles/review.css";

const sampleId = "review-demo";
const currentId = "current-live";

const tabs = [
  ["live", "直播工作台", RiLiveLine],
  ["rooms", "场次管理", RiCalendarEventLine],
  ["plan", "播前策划", RiCalendarScheduleLine],
  ["review", "播后复盘", RiBarChartBoxLine],
  ["library", "知识库", RiBookOpenLine],
] as const;

type Page = typeof tabs[number][0] | "settings" | "demo" | "demoReview" | "demoPlan" | "reviewPlan";

const logoutEvent = appPath("/account-signed-out");

export default function Home() {
  const [generation, setGeneration] = useState(0);
  function showLogin() {
    window.history.replaceState(null, "", appPath("/"));
    setGeneration(value => value + 1);
  }
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  return <MerchantDesk key={generation} showLogin={showLogin} />;
}

function MerchantDesk({showLogin}: {showLogin: () => void}) {
  const feed = useDanmaku();
  const w = useWorkspace();
  const assistantDialog = useRef<HTMLDialogElement>(null);
  const openAssistant = () => assistantDialog.current?.showModal();
  const [recorderSlot, setRecorderSlot] = useState<HTMLDivElement | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const beforeLogout = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (!w.data.workspace) return;
    const elsewhere = (event: StorageEvent) => {
      if (event.key === logoutEvent) {
        void Promise.resolve(beforeLogout.current?.()).finally(showLogin);
      }
    };
    window.addEventListener("storage", elsewhere);
    return () => window.removeEventListener("storage", elsewhere);
  }, [w.data.workspace, showLogin]);
  async function signOut() {
    if (signingOut) return;
    setAccountOpen(false);
    setSigningOut(true);
    setLogoutError("");
    try {
      await beforeLogout.current?.();
      const res = await fetch(appPath("/api/login"), {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: {"X-Tide":"1", "Content-Type":"application/json"},
        body: JSON.stringify({action:"logout"}), signal:AbortSignal.timeout(12000)
      });
      if (!res.ok || !(await res.json()).ok) throw Error();
      try { localStorage.setItem(logoutEvent, crypto.randomUUID()); } catch {}
      showLogin();
    } catch {
      setLogoutError("暂时未能确认退出，请重试。");
      setSigningOut(false);
    }
  }
  const [postliveVersion, setPostliveVersion] = useState("");
  const [postliveEvidence, setPostliveEvidence] = useState<{
    session: string;
    id: string;
  }>();
  const current = w.session && !w.session.ended ? w.session : null;
  const [archiveId, chooseArchive] = useState("");
  const archives = w.data.sessions.filter((s) => s.ended);
  const archive = archives.find((s) => s.id === archiveId) ?? archives[0];
  const archiveIndex = archives.findIndex((item) => item.id === archive?.id);
  const liveReview = !!current && (archiveId === currentId || (!archive && archiveId !== sampleId));
  const sampleReview = archiveId === sampleId || (!archive && !current);
  const [sampleDraft, editSampleDraft] = useState<NextPlan>(demoPlan);
  const [draft, editDraft] = useState<NextPlan>();
  const plan = draft ?? w.data.plan;
  const [prepared, prepare] = useState<{
    room: string;
    title: string;
    key: string;
  }>();
  const [page, setPage] = useState<Page>("live");
  useEffect(() => {
    if (!w.data.workspace) return;
    const openRecording = () => {
      if (location.hash === "#postlive") setPage("settings");
    };
    openRecording();
    window.addEventListener("hashchange", openRecording);
    return () => window.removeEventListener("hashchange", openRecording);
  }, [w.data.workspace]);
  const [mic,setMic]=useState<Light>({tone:"idle",state:"未启用",detail:"当前浏览器尚未启用麦克风。"});
  const arrived=useRef<string|null>(null);
  useEffect(()=>{
    if (current?.mode !== "dyhub" || arrived.current === current.id) return;
    if (page === "live" || page === "rooms") {
      arrived.current = current.id;
      if (page === "rooms") { choose(0); setPage("live"); }
    }
  },[page,current?.id,current?.mode]);
  const demo = page === "demo" || page === "demoReview" || page === "demoPlan";
  const pageMotion = useWorkspaceMotion(page);
  const [title, setTitle] = useState(sessionTitle);
  const [experiment, setExperiment] = useState(false);
  const [collapsed, collapse] = useState(false);
  const navTools = useRef<HTMLDivElement>(null);
  function toggleNavigation() {
    const buttons = Array.from(navTools.current?.querySelectorAll<HTMLButtonElement>(
      ".liao-appearance, .settings-trigger, .nav-collapse"
    ) ?? []);
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Capture the visible positions first so reversing an unfinished move is continuous.
    const from = buttons.map(button => button.getBoundingClientRect());
    for (const button of buttons) {
      for (const animation of button.getAnimations()) {
        if (animation.id === "nav-tool-reorder") animation.cancel();
      }
    }
    flushSync(() => collapse(value => !value));
    if (reduceMotion) return;
    const to = buttons.map(button => button.getBoundingClientRect());
    buttons.forEach((button, index) => {
      const dx = from[index].left - to[index].left;
      const dy = from[index].top - to[index].top;
      if (Math.abs(dx) + Math.abs(dy) < 1) return;
      button.animate([
        { translate: dx + "px " + dy + "px" },
        { translate: "0px 0px" },
      ], {
        id: "nav-tool-reorder",
        duration: 260, delay: (collapsed ? 2 - index : index) * 16,
        easing: "cubic-bezier(.22,.72,.22,1)", fill: "backwards",
      });
    });
  }
  useEffect(() => {
    const view = new URLSearchParams(window.location.search).get("view");
    if (view === "forecast") {
      setPage("plan");
      collapse(false);
    } else if (view === "archive" || view === sampleId) {
      if (view === sampleId) chooseArchive(sampleId);
      setPage("review");
    }
  }, []);
  const [selected, choose] = useState<number | null>(0);
  const demoStage = Math.min(feed.last.stage, stages.length - 1);
  const [demoSelected, chooseDemo] = useState<number | null>(0);
  function enter() {
    feed.stop();
    choose(0);
    setPage("live");
  }
  function navigate(next: Page) {
    if (page === "demo" && next !== page && feed.running) feed.stop();
    setPage(next);
  }
  function showArchive(id: string) {
    chooseArchive(id);
    navigate("review");
  }
  function planFromArchive(next: NextPlan) {
    editDraft({ ...next, revision: w.data.plan?.revision });
    navigate("plan");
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
      navigate("rooms");
    }
  }
  const deviceStatus = w.data.workspace ? (
    <ConnectionStrip device={w.data.connection} refreshFailed={w.refreshFailed}
      mic={mic} asr={asrLight(w.data.liveSpeech, w.refreshFailed)} />
  ) : null;
  const statusRow = <LiveStatusRow w={w}>{deviceStatus}</LiveStatusRow>;
  const activeTab = page === "reviewPlan" ? "plan" : page;
  const heading = tabs.find(([key]) => key === activeTab)?.[1] ??
    (page === "settings" ? "直播间设置" : "演示模式");
  const source = page === "review" ? (sampleReview ? null : liveReview ? current : archive) :
    page === "live" ? current : page === "plan" ? plan?.source : null;
  if (page !== "plan" && !w.data.workspace) {
    if (w.data.access === "locked") return <MerchantLogin openDesk={() => w.act("open")} entryError={w.error} />;
    return <main className="liao-signin-status"><ProductLogo />
      <p role="status">{w.error || "正在进入工作台…"}</p>
      {w.error && <Button onClick={() => w.act("open")}>重新连接</Button>}
    </main>;
  }
  return (
    <div className="workspace" data-compact={collapsed} data-live-screen={page === "live" || page === "demo"}>
      <nav aria-label="主导航">
        <div className="brand" title="聊一寮"><ProductLogo /></div>
        {tabs.map(([key, label, Icon], index) => (
          <button
            key={key}
            className="nav-page"
            style={{ "--nav-order": index } as CSSProperties}
            title={label}
            aria-label={label}
            aria-current={activeTab === key ? "page" : undefined}
            onClick={() => navigate(key)}
          >
            <Icon size={21} aria-hidden />
            <span className="nav-label" aria-hidden>{label}</span>
          </button>
        ))}
        <div className="nav-actions" ref={navTools} role="group" aria-label="导航工具">
          <AppearancePicker fromBottomLeft />
          <WorkspaceSettings openSettings={() => navigate("settings")} openDemo={() => navigate("demo")} />
          <button className="nav-collapse" type="button"
            aria-label={collapsed ? "展开导航" : "收起导航"}
            title={collapsed ? "展开导航" : "收起导航"}
            aria-expanded={!collapsed}
            onClick={toggleNavigation}
          >
            <RiSideBarLine size={20} aria-hidden />
          </button>
        </div>
      </nav>
      <div className="desk">
        <header>
          <div className="wrap bar">
            <h1 className="page-title">{heading}</h1>
            {source && <span className="demo">{modes[source.mode]}</span>}
            {demo && <Button variant="secondary" size="small" onClick={() => navigate("live")}>退出演示</Button>}
            {w.data.workspace && (
              <div className="account-tools">
                {page === "live" && <div className="recorder-slot" ref={setRecorderSlot} />}
                <Dropdown isOpen={accountOpen} onOpenChange={setAccountOpen}>
                  <DropdownTrigger className="account-menu-trigger inline-flex size-11 shrink-0 items-center justify-center rounded-full"
                    aria-label="账号菜单，admin" isDisabled={signingOut}>
                    <Avatar size="md" color="blue" initials="A" aria-hidden />
                  </DropdownTrigger>
                  <DropdownPopover aria-label="账号操作" placement="bottom end" variant="compact" className="w-40">
                    <DropdownItem onSelect={signOut} className="min-h-11">
                      <RiLogoutBoxRLine size={18} aria-hidden />退出登录
                    </DropdownItem>
                  </DropdownPopover>
                </Dropdown>
              </div>
            )}
          </div>
        </header>
        {(page === "live" || page === "demo") && <Assistant key={page} dialog={assistantDialog}
          feed={feed} w={demo ? undefined : w}
          selected={demo ? demoSelected : selected} stage={demo ? demoStage : current?.stage ?? 0} />}
        <main className="wrap" ref={pageMotion}>
          {logoutError && <div className="notice" role="alert">{logoutError}</div>}
          {page === "rooms" && statusRow}
          {page === "settings" && deviceStatus}
          {w.data.workspace && <ContinuousRecorder
            toolbar={page === "live" ? recorderSlot : null}
            panelVisible={page === "settings"} showActivity={!demo}
            openSettings={() => navigate("settings")}
            beforeLogout={beforeLogout} onMicStatus={setMic} session={w.active}
            workspace={w.data.workspace} liveASR={!!w.data.liveASR} speech={w.data.liveSpeech}
          />}
          {w.error && !demo && (
            <div className="notice" role="alert">
              {w.error}
              <button onClick={() => w.fail("")}>关闭</button>
            </div>
          )}
          <div data-workspace-page="" hidden={page !== "rooms" && page !== "settings"}>
            <Rooms
              key={[w.data.workspace, w.data.configured, prepared?.key].join(":")}
              prepared={prepared}
              review={showArchive}
              w={w}
              enter={enter}
              settings={page === "settings"}
              configure={() => navigate("settings")}
              home={() => navigate("live")}
            />
          </div>
          <div data-workspace-page="" hidden={page !== "library"}>
            <Library key={w.data.workspace} w={w} />
          </div>
          <div data-workspace-page="" hidden={page !== "plan"}>
            {page === "plan" && (
              <ForecastPanel
                w={w}
                change={editDraft}
              />
            )}
            {plan && (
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
            )}
          </div>
          {page === "reviewPlan" && (
            <div data-workspace-page="">
              <FollowUp preview draft={sampleDraft} change={editSampleDraft}
                back={() => showArchive(sampleId)} />
            </div>
          )}
          <div data-workspace-page="" hidden={page !== "live"}>
            {current ? <Live
              key={current.id} feed={feed} w={w} statusRow={statusRow} openAssistant={openAssistant}
              finish={() => { choose(0); chooseArchive(current.id); navigate("live"); }}
              title={current.title} selected={selected} choose={choose} stage={current.stage}
              active={page === "live"}
            /> : page === "live" && (
              <LiveStandby openAssistant={openAssistant} statusRow={statusRow} />
            )}
          </div>
          {demo && <div data-workspace-page="">
            {page === "demo" && <Live openAssistant={openAssistant}
              feed={feed} title={title} selected={demoSelected} choose={chooseDemo} stage={demoStage}
              active review={() => navigate("demoReview")} finish={() => navigate("demoReview")}
            />}
            {page === "demoReview" && <Review title={title} plan={() => { setExperiment(true); navigate("demoPlan"); }} />}
            {page === "demoPlan" && <Plan {...{ title, setTitle, experiment }} start={() => navigate("demo")} />}
          </div>}
          {page === "review" && <div data-workspace-page="">
            {(archive || current) && (
              <div className="archive-select review-session-picker">
                <label>
                  复盘场次
                  <select value={sampleReview ? sampleId : liveReview ? currentId : archive?.id}
                    onChange={(event) => chooseArchive(event.target.value)}>
                    {current && <option value={currentId}>当前直播记录</option>}
                    {archives.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title} · {modes[item.mode]} · {date(item.started)}
                      </option>
                    ))}
                    <option value={sampleId}>模拟场次 · {demoTitle}</option>
                  </select>
                </label>
                {archive && !sampleReview && !liveReview && (
                  <div className="row" role="group" aria-label="切换历史场次">
                    <Button variant="secondary" size="small" disabled={!archives[archiveIndex + 1]}
                      onClick={() => chooseArchive(archives[archiveIndex + 1].id)}>上一场</Button>
                    <Button variant="secondary" size="small" disabled={!archives[archiveIndex - 1]}
                      onClick={() => chooseArchive(archives[archiveIndex - 1].id)}>下一场</Button>
                  </div>
                )}
                <Button variant="secondary" size="small" onClick={() => navigate("rooms")}>全部历史</Button>
              </div>
            )}
            {sampleReview ? (
              <RestaurantReview plan={() => { editSampleDraft(demoPlan); navigate("reviewPlan"); }} />
            ) : liveReview ? (
              <Timeline w={w} />
            ) : archive && (
              <Archive key={archive.id} revision={postliveVersion} session={archive} plan={planFromArchive}
                onEvidence={(id) => setPostliveEvidence({ session: archive.id, id })}
                analysis={<PostliveReview session={archive} onVersion={setPostliveVersion}
                  seek={postliveEvidence} plan={planFromArchive} />}
              />
            )}
          </div>}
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
        <h2>今日直播计划</h2>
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
