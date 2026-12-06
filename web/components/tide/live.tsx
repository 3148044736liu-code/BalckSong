import { createPortal } from "react-dom";
import { LargeReply, ReplyReader } from "./reply-reader";
import { ClosingCue } from "./closing-cue";
import { LiveTopics } from "./live-prompter";
import { AnswerDot, ChatAvatar, LiveChatFeed, chatClock } from "./live-chat-feed";
import chatStyles from "./live-chat-feed.module.css";
import { LiveWeather } from "./live-weather";
import { LibraryHints } from "./library-hints";
import { diagnose } from "@/lib/diagnose";
import { ScreenReader } from "./screen-reader";
import { time, type Workspace } from "@/lib/workspace";
import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  RiChatVoiceLine, RiLightbulbFlashLine, RiFileCopyLine, RiUserLine, RiEqualizerLine,
  RiRobot2Line,
  RiZoomInLine,
  RiZoomOutLine,
  RiPulseLine,
  RiMessage3Line,
  RiSparkling2Fill,
  RiCheckLine,
  RiArrowRightLine,
  RiArrowGoBackLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import type { Feed } from "@/lib/use-danmaku";
import { previewSelection } from "@/lib/use-danmaku";
import { stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";


import { DesktopReply, AutoReply } from "./desktop-controls";
type Pane = "chat" | "reply" | "traffic" | "weather";
function SessionDuration({ started, ended }: { started: string; ended: string | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (ended) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ended]);
  const elapsed = Math.max(0, Math.floor(((ended ? Date.parse(ended) : now) - Date.parse(started)) / 1000));
  if (!Number.isFinite(elapsed)) return null;
  return <time className="session-clock" aria-label="本场时长">{[
    Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60,
  ].map(n => String(n).padStart(2, "0")).join(":")}</time>;
}
const paneLabels = { chat: "弹幕", reply: "回复", traffic: "流量", weather: "天气" } as const;

function PanePicker({ value, onChange }: { value: Pane; onChange: (pane: Pane) => void }) {
  return <div className="live-pane-picker" role="group" aria-label="工作台面板">
    {(Object.keys(paneLabels) as Pane[]).map(key =>
      <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{paneLabels[key]}</button>)}
  </div>;
}

function TrafficCard({ points, answered, pending, children }: {
  points: Feed["points"]; answered: number; pending: number; children?: ReactNode;
}) {
  return <section className="panel live-traffic" aria-label="本场流量">
    <h2><RiPulseLine />直播实时数据</h2>
    <div className="metrics">
      <div>最近在线<strong>{points.at(-1)?.online ?? "—"}</strong></div>
      <div>已回答<strong>{answered}</strong></div>
      <div>待回答<strong>{pending}</strong></div>
    </div>
    {points.length ? <AudienceChart points={points} /> : <p className="traffic-empty">等待本场在线人数采样</p>}
    {children}
  </section>;
}

function ChatFilter({ value, onChange, pending, priority }: {
  value: string; onChange: (key: string) => void; pending: number; priority?: number;
}) {
  const labels = priority === undefined ? ["全部", "待回答", "已回答"] : ["全部", "优先", "待回答", "已回答"];
  return (
    <SegmentedControl aria-label="筛选弹幕" className="chat-state-filter" variant="plain" selectedKeys={[value]}
      onSelectionChange={keys => onChange(String(Array.from(keys)[0]))}>
      {labels.map(label => (
        <SegmentedControlItem key={label} id={label}>
          {label}{label === "优先" ? " " + priority : label === "待回答" ? " " + pending : ""}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

const replyTabs = [
  { id: "assist", label: "AI 助播", Icon: RiSparkling2Fill },
  { id: "voice", label: "口播建议", Icon: RiChatVoiceLine },
  { id: "topics", label: "冷场话题", Icon: RiLightbulbFlashLine },
] as const;
type ReplyTab = (typeof replyTabs)[number]["id"];

function ReplyPanel({ alert, children, controls, openAssistant, tab, switchTab }: {
  openAssistant: () => void; alert: boolean; children: ReactNode; controls?: ReactNode;
  tab: ReplyTab; switchTab: (value: ReplyTab) => void;
}) {
  const [large, zoom] = useState(false);
  const zoomLabel = large ? "恢复标准字号" : "放大回复字号";
  return (
    <section className="panel prompt" data-large={large}>
      <div className="reply-perch" data-alert={alert}>
        <span className="perch-notice" role="status">
          {alert ? "负面反馈待处理" : ""}
        </span>
        <button type="button" className="perch-open" onClick={openAssistant}
          aria-label="打开鱼多多助手" title="打开鱼多多助手" aria-haspopup="dialog">
          <RiRobot2Line size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="between">
        <div className="assist-tabs" role="group" aria-label="AI 助播视图">
          {replyTabs.map(({ id, label, Icon }) =>
            <button type="button" key={id} aria-pressed={tab === id} onClick={() => switchTab(id)}>
              <Icon size={17} aria-hidden />{label}
            </button>)}
        </div>
        <Button variant="ghost" size="small" iconOnly
          className="reply-zoom"
          leadingIcon={large ? RiZoomOutLine : RiZoomInLine}
          aria-label={zoomLabel} title={zoomLabel}
          onClick={() => zoom(previous => !previous)}
        />
      </div>
      {controls}
      <LargeReply.Provider value={large}>
        <div className="reply-body" role="region" aria-label="回复内容">{children}</div>
      </LargeReply.Provider>
    </section>
  );
}

export function LiveStandby({ statusRow, openAssistant }: {
  openAssistant: () => void;
  statusRow: ReactNode;
}) {
  const [pane, setPane] = useState<Pane>("reply");
  const [tab, setTab] = useState<ReplyTab>("assist");
  const [filter, setFilter] = useState("全部");
  return (
    <>
      {statusRow}
      <PanePicker value={pane} onChange={setPane} />
      <div className="live-grid live-standby" data-pane={pane}>
        <section className="panel chat">
          <div className="between"><h2><RiMessage3Line />实时弹幕</h2></div>
          <div className="audience-filters"><label><RiUserLine size={15} />
            <select aria-label="观众昵称" disabled><option>全部观众</option></select></label>
            <label><RiEqualizerLine size={15} /><select aria-label="问题分类" disabled><option>全部分类</option></select></label></div>
          <ChatFilter value={filter} onChange={setFilter} pending={0} priority={0} />
          <div className="messages"><p className="standby-chat-empty">
            {filter === "全部" ? "接入本场直播后，这里会显示观众弹幕。" : "暂无此类弹幕。"}
          </p></div>
        </section>
        <div className="focus-stack">
          <ReplyPanel tab={tab} switchTab={setTab} openAssistant={openAssistant} alert={false}>
            <div className="standby-reply">
              <blockquote className="reply-copy">{tab === "topics" ? "等待本场话题" : tab === "voice" ? "等待口播建议" : "等待第一条观众提问"}</blockquote>
              <p>{tab === "topics" ? "开播后可在这里翻看本场冷场话题。" : "点选左侧观众弹幕，即可查看对应建议。"}</p>
            </div>
          </ReplyPanel>
        </div>
        <aside className="tools">
          <TrafficCard points={[]} answered={0} pending={0} />
          <LiveWeather />
        </aside>
      </div>
    </>
  );
}

type LiveProps = {
  headerSlot?: HTMLElement | null;
  openAssistant: () => void;
  statusRow?: ReactNode;
  w?: Workspace;
  finish: () => void;
  feed: Feed;
  title: string;
  review?: () => void;
  active: boolean;
  selected: number | null;
  choose: (i: number | null) => void;
  stage: number;
};
export function Live({
  openAssistant,
  statusRow,
  feed,
  title,
  review,
  active,
  headerSlot,
  selected: selectedIndex,
  choose: selectIndex,
  stage: sampleStage,
  w,
  finish,
}: LiveProps) {
  const [pane, setPane] = useState<Pane>("reply");
  const [tab, setTab] = useState<ReplyTab>("assist");
  const session = w?.session;
  const [demoSeed, setDemoSeed] = useState("demo:" + title);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!active || !session) return;
    const timer = setInterval(() => refresh(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [active, session?.id]);
  const advice = w ? diagnose(w.data.events, Date.now()) : null;
  const stage = session?.stage ?? sampleStage;
  const questions = w
    ? w.messages.map((e) => [
        e.payload.nickname,
        e.payload.content,
        e.payload.intent,
        chatClock(e),
        e.payload.reply,
      ])
    : feed.questions;
  const points = w
    ? w.metrics.filter(e => Number.isFinite(e.payload.online) && e.payload.online >= 0 && Number.isFinite(Date.parse(e.occurred))).slice().sort((a, b) => Date.parse(a.occurred) - Date.parse(b.occurred)).map((e, i) => ({
        stamp: Date.parse(e.occurred),
        online: e.payload.online,
        time: time(e.occurred),
        minute: i,
        stage,
      }))
    : feed.points;
  const [pinned, pin] = useState<{ session?: string; id: string } | null>(null);
  const [viewer, setViewer] = useState("");
  const [copied, setCopied] = useState("");
  const diagnostics = useRef<HTMLDialogElement>(null);
  const replySettings = useRef<HTMLDialogElement>(null);
  const nick = (i: number) => questions[i][0]?.trim() || "";
  const viewers = new Map<string, number>();
  questions.forEach((_, i) => {
    const name = nick(i);
    if (name) viewers.set(name, (viewers.get(name) ?? 0) + 1);
  });
  const [short, setShort] = useState(false);
  const pinnedIndex = w && pinned && pinned.session === session?.id
    ? w.messages.findIndex(message => message.event_id === pinned.id)
    : undefined;
  const focused = pinnedIndex ?? selectedIndex;
  const selected = focused === -1 ? null : focused;
  useEffect(() => {
    // The header assistant shares the viewer index when the snapshot window shifts.
    if (pinnedIndex !== undefined && selected !== selectedIndex) selectIndex(selected);
  }, [pinnedIndex, selected, selectedIndex, selectIndex]);
  function choose(index: number | null) {
    const message = index === null ? undefined : w?.messages[index];
    pin(message ? { session: session?.id, id: message.event_id } : null);
    selectIndex(index);
  }
  useEffect(() => {
    const initial = selectedIndex === null ? undefined : w?.messages[selectedIndex];
    if (!pinned && initial) pin({ session: session?.id, id: initial.event_id });
  }, [pinned, selectedIndex, w?.messages, session?.id]);
  const record = selected !== null ? w?.messages[selected]?.payload : undefined;
  const [filter, filterBy] = useState("全部");
  const [category, setCategory] = useState("");
  const categoryTags = questions.map((question, i) => {
    const payload = w?.messages[i].payload;
    const intents = Array.isArray(payload?.intents) ? payload.intents : [];
    return [payload?.scene, question[2], ...intents]
      .flatMap(tag => typeof tag === "string" && tag.trim() ? [tag.trim()] : []);
  });
  const categories = [...new Set(categoryTags.flat().concat(category ? [category] : []))]
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  function isQuestion(i: number) {
    const primary = [w?.messages[i].payload.scene, questions[i][2]];
    return categoryTags[i].length > 0 && !primary.includes("互动") && !primary.includes("问候");
  }
  const [demoMarks, setDemoMarks] = useState<Record<number, boolean>>({});
  const answered = w
    ? w.messages.flatMap((m, i) => (m.answered ? [i] : []))
    : questions.flatMap((_, i) => (demoMarks[i] ?? feed.answered.includes(i)) ? [i] : []);
  const answeredQuestions = answered.filter(isQuestion);
  const alertPerch = w ? w.messages.some(message =>
    message.payload.scene === "负面反馈" && !message.answered && !message.payload.ignored
  ) : questions.some((row, i) => row[2] === "负面反馈" && !answered.includes(i));
  const seen = new Set<string>();
  function first(i: number) {
    const group = w?.messages[i].payload.group;
    if (!group) return true;
    if (seen.has(group)) return false;
    seen.add(group);
    return true;
  }
  const pending = questions
    .map((_, i) => i)
    .filter(
      (i) =>
        isQuestion(i) &&
        !answered.includes(i) &&
        !w?.messages[i].payload.ignored &&
        first(i),
    );
  const priority = pending
    .filter(
      (i) =>
        ["P0", "P1"].includes(w?.messages[i].payload.priority ?? "") ||
        ["购买意向", "售后", "预约", "负面反馈"].includes(questions[i][2]),
    )
    .sort((a, b) =>
      (w?.messages[a].payload.priority ?? "").localeCompare(
        w?.messages[b].payload.priority ?? "",
      ),
    );
  const all = questions.map((_, i) => i);
  function visible(group: string, selectedCategory = category, name = viewer) {
    // Queue grouping spans viewers. Within a nickname show every matching turn.
    const indices = name && (group === "优先" || group === "待回答")
      ? all.filter(i => isQuestion(i) && !answered.includes(i) && !w?.messages[i].payload.ignored &&
          (group !== "优先" || ["P0", "P1"].includes(w?.messages[i].payload.priority ?? "") ||
            ["购买意向", "售后", "预约", "负面反馈"].includes(questions[i][2])))
      : group === "全部" ? all : group === "优先" ? priority : group === "待回答" ? pending : answeredQuestions;
    return indices.filter(i => (!name || nick(i) === name) && (!selectedCategory || categoryTags[i].includes(selectedCategory)));
  }
  const ids = visible(filter);
  // The standalone replay carries a Shanghai clock string, but no workspace event or seq.
  if (!w) ids.sort((a, b) => questions[a][3].localeCompare(questions[b][3]) || a - b);
  function play() {
    if (feed.running) {
      feed.stop();
      return;
    }
    setDemoMarks({});
    filterBy("全部");
    setCategory("");
    choose(previewSelection);
    setViewer("");
    setDemoSeed(crypto.randomUUID());
    feed.start();
  }
  function switchGroup(group: string, selectedCategory = category, name = viewer) {
    setViewer(name);
    filterBy(group);
    setCategory(selectedCategory);
    const options = visible(group, selectedCategory, name);
    if (selected === null || !options.includes(selected)) choose((w ? options.at(-1) : options[0]) ?? null);
  }
  const question = selected === null ? null : questions[selected];
  const replyDialog = useRef<HTMLDialogElement>(null);
  const replyId = selected === null ? null : w?.messages[selected]?.event_id ?? selected;
  const spoken = question ? (short && record?.brief ? record.brief : question[4]) : "";
  const brief = w ? record?.brief : selected !== null ? feed.briefs[selected] : undefined;
  const displayReply = tab === "assist" ? brief || spoken : spoken;
  useEffect(() => setCopied(""), [replyId, displayReply, tab]);
  const lastRead = useRef<{ id: string; question: string; reply: string } | null>(null);
  useEffect(() => {
    if (question && typeof replyId === "string")
      lastRead.current = { id: replyId, question: question[1], reply: displayReply };
  }, [replyId, question, displayReply]);
  const expired = pinnedIndex === -1 && pinned?.id === lastRead.current?.id ? lastRead.current : null;
  useEffect(() => { replyDialog.current?.close(); }, [replyId, active, session?.id]);
  const done = selected !== null && answered.includes(selected);
  const candidates = visible(filter === "优先" ? "优先" : "待回答");
  const next = visible("优先").find(i => i !== selected && (!record?.group || w?.messages[i].payload.group !== record.group)) ??
    candidates.find(i => i > (selected ?? -1)) ?? candidates.find(i => i !== selected);
  const speech = w?.data.events.filter((e) => e.kind === "speech").at(-1);
  const mayHaveAnswered = !!(
    speech &&
    record &&
    w &&
    selected !== null &&
    !done &&
    Date.parse(speech.occurred) >= Date.parse(w.messages[selected].occurred) &&
    Date.parse(speech.occurred) - Date.parse(w.messages[selected].occurred) <=
      120000 &&
    [
      "套餐",
      "停车",
      "房型",
      "预约",
      "优惠",
      "双人",
      "露营",
      "路线",
      "价格",
      "订房",
    ].some(
      (key) =>
        record.content.includes(key) && speech.payload.content.includes(key),
    )
  );
  async function flag() {
    if (selected === null) return;
    if (
      w &&
      !(await w.act("answer", {
        event: w.messages[selected].event_id,
        answered: !done,
        together: !viewer && !done && (record?.count ?? 0) > 1,
      }))
    )
      return;
    if (done) {
      if (!w) setDemoMarks(marks => ({ ...marks, [selected]: false }));
      if (filter === "已回答") choose(visible("已回答").find(i => i !== selected) ?? null);
    } else {
      if (!w) setDemoMarks(marks => ({ ...marks, [selected]: true }));
      if (next !== undefined) choose(next);
      else if (filter === "待回答" || filter === "优先") choose(null);
    }
  }
  const sessionHeading = (
      <div className="heading">
        {w && session ? (
          <>
            <span className="session-title" title={session.title}>{session.title}</span>
            <span className="live-dot"><i />{session.ended ? "已结束" : session.mode === "demo" ? "模拟中" : "直播中"}</span>
            <SessionDuration started={session.started} ended={session.ended} />
            {session.mode === "demo" && (
              <Button
                variant="secondary"
                size="small"
                disabled={w.busy || session.step >= 6}
                onClick={() => w.act("step")}
              >
                {session.step >= 6 ? "样例已推完" : "推送模拟弹幕"}
              </Button>
            )}
          </>
        ) : (
          <>
            <h2>{title}</h2>
            <span className="live-dot">
              <i />
              模拟直播
            </span>
            <time>
              {new Date(feed.elapsed * 1000).toISOString().slice(11, 19)}
            </time>
            <Button variant="secondary" size="small" onClick={play}>
              {feed.running
                ? "停止回放"
                : feed.state === "未开始"
                  ? "体验弹幕流"
                  : "重新回放"}
            </Button>
            {feed.state !== "未开始" && (
              <small role="status">样例弹幕 · {feed.state}</small>
            )}
          </>
        )}
        <div className="live-session-actions">
          {w && session && <a href={"https://live.douyin.com/" + session.room}
            target="_blank" rel="noreferrer">房间 {session.room} ↗</a>}
          <ClosingCue
            key={session?.id ?? demoSeed}
            seed={session?.id ?? demoSeed}
            active={active}
            closing={w ? stage === stages.length - 1 : feed.finalStage}
            busy={w?.busy}
            onEnd={w && session ? async () => {
              const ok = await w.act("end");
              if (ok) finish();
              return ok;
            } : undefined}
          />
          {review && <Button variant="secondary" trailingIcon={RiArrowRightLine} onClick={review}>查看复盘</Button>}
        </div>
      </div>
  );
  return (
    <>
      {active && (headerSlot ? createPortal(sessionHeading, headerSlot) : sessionHeading)}
      {active && statusRow}
      <PanePicker value={pane} onChange={setPane} />
      <div className="live-grid" data-pane={pane}>
        <section className="panel chat">
          <div className="between">
            <h2>
              <RiMessage3Line />
              实时弹幕
            </h2>
            {session?.mode === "dyhub" && w && (
              <small>
                采集 {w.messages.filter((m) => m.source === "dyhub").length} 条观众弹幕
              </small>
            )}
            {w && (session?.mode === "manual" || session?.mode === "dyhub") ? (
              <ScreenReader
                w={w}
                added={() => {
                  filterBy("全部");
                  setCategory("");
                  setViewer("");
                  choose(questions.length);
                }}
              />
            ) : (
              <small>观众弹幕 {questions.length} 条</small>
            )}
          </div>
          <div className={chatStyles.filters}>
            <div className="audience-filters">
              <label title="按本场观众昵称筛选"><RiUserLine size={15} aria-hidden />
                <select aria-label="观众昵称" value={viewer} onChange={e => switchGroup(filter, category, e.target.value)}>
                  <option value="">全部观众</option>
                  {viewer && !viewers.has(viewer) && <option value={viewer}>{viewer}（0）</option>}
                  {Array.from(viewers, ([name, count]) => <option key={name} value={name}>{name}（{count}）</option>)}
                </select>
              </label>
              <label><RiEqualizerLine size={15} aria-hidden /><select aria-label="问题分类" value={category}
                onChange={e => switchGroup(filter, e.target.value)}>
                <option value="">全部分类</option>
                {categories.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              </select></label>
            </div>
            <ChatFilter value={filter} onChange={switchGroup} pending={visible("待回答").length}
              priority={w ? visible("优先").length : undefined} />

          </div>
          {w && session?.mode === "demo" && (
            <form
              className="row"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const content = new FormData(form).get("content");
                if (
                  await w.act("note", {
                    content,
                    person: new FormData(form).get("person"),
                  })
                ) {
                  (
                    form.elements.namedItem("content") as HTMLInputElement
                  ).value = "";
                  filterBy("全部");
                  setCategory("");
                  setViewer("");
                  choose(Math.min(w.messages.length, 499));
                }
              }}
            >
              <select name="person" aria-label="模拟观众">
                <option value="A">观众 A</option>
                <option value="B">观众 B</option>
              </select>
              <input
                name="content"
                className="search min-w-0 flex-1"
                aria-label="模拟提问"
                placeholder="输入模拟提问"
                required
                maxLength={500}
              />
              <Button size="small" type="submit" disabled={w.busy}>
                测试回复
              </Button>
            </form>
          )}
          <LiveChatFeed key={JSON.stringify([session?.id ?? demoSeed, filter, category, viewer])} w={w} showAll={filter === "全部" && !category && !viewer}
            byPriority={filter === "优先"} indices={ids}
            empty={category ? `暂无「${category}」分类下的${filter === "全部" ? "消息" : filter + "消息"}`
              : session?.mode === "dyhub" && filter === "全部"
              ? "等待新弹幕。可用「识别弹幕」补录本机窗口中已显示的评论。"
              : `暂无${filter}的消息`}>
            {(i) => {
              const [name, text, kind, time] = questions[i];
              const payload = w?.messages[i].payload;
              const scene = payload?.scene;
              const negative = (scene ?? kind) === "负面反馈";
              const isAnswered = answered.includes(i);
              return (
                <button
                  type="button"
                  className="message"
                  data-negative={negative || undefined}
                  data-handled={isAnswered || payload?.ignored || undefined}
                  aria-pressed={selected === i}
                  onClick={() => { choose(i); setTab("assist"); setPane("reply"); }}
                >
                  <ChatAvatar nickname={name || ""} avatarUrl={payload?.avatarUrl} />
                  <span className="content">
                    <span className="row">
                      <b>{name}</b>
                      <em
                        data-kind={kind}
                        data-negative={negative || undefined}
                      >
                        {[payload?.priority, scene || kind].filter(Boolean).join(" ")}
                        {(payload?.count ?? 0) > 1 ? " ×" + payload?.count : ""}
                      </em>
                      <time>{time}</time>
                    </span>
                    <span>{text}</span>
                  </span>
                  {isQuestion(i) && <AnswerDot answered={isAnswered} delivery={w?.messages[i].delivery}
                    ignored={payload?.ignored} />}
                </button>
              );
            }}
          </LiveChatFeed>
        </section>
        <div className="focus-stack">
          <ReplyPanel tab={tab} switchTab={setTab} openAssistant={openAssistant} alert={active && alertPerch}
            controls={w && session?.mode === "dyhub" && !session.ended && <div className="assist-settings">
              <button type="button" aria-haspopup="dialog" onClick={() => replySettings.current?.showModal()}>
                <RiEqualizerLine size={15} />自动回复设置
              </button>
              <dialog className="kb-dialog" ref={replySettings} aria-label="自动回复设置">
                <header className="kb-dialog-head"><h2>自动回复设置</h2>
                  <Button variant="ghost" onClick={() => replySettings.current?.close()}>关闭</Button></header>
                <div className="kb-dialog-body"><AutoReply w={w} /></div>
              </dialog>
            </div>}>
          {tab === "topics" ? <LiveTopics w={w} active={active} topic={w ? stages[stage]?.[3] ?? "暂无本环节提问" : feed.topic} /> : (question ? (
              <>
                <div
                  className="quoted reply-preview"
                  data-negative={record?.scene === "负面反馈" || undefined}
                >
                  <div className="row">
                    <ChatAvatar nickname={question[0]} avatarUrl={record?.avatarUrl} />
                    <strong>{question[0]}</strong><time>{question[3]}</time>
                    <em
                      data-kind={question[2]}
                      data-negative={record?.scene === "负面反馈" || undefined}
                    >
                      {record?.scene === "负面反馈"
                        ? "负面反馈 · 主播请关注"
                        : (record?.scene ?? question[2])}
                    </em>
                  </div>
                  <p>{question[1]}</p>
                  {done && record?.hostAnswer && <p><strong>主播已回答</strong> · {record.hostAnswer.quote}</p>}
                  {record?.context?.previous ? (
                    <small>
                      同场追问 · {record.contextNote || "已关联上文"}
                    </small>
                  ) : (
                    session?.mode === "dyhub" &&
                    record?.hasViewer === false && (
                      <small>
                        仅收到昵称 ·{" "}
                        {record.context?.hint
                          ? "人数待确认"
                          : "使用追问版可关联上文"}
                      </small>
                    )
                  )}
                </div>
                <div className="assist-answer">
                  <h3>{tab === "voice" ? <RiChatVoiceLine /> : <RiMessage3Line />}
                    {tab === "voice" ? "主播口播建议" : "助手回复建议"}</h3>
                  <ReplyReader key={replyId} text={displayReply || "正在等待回复建议"} />
                  <div className="assist-actions">
                    <Button leadingIcon={RiFileCopyLine} variant="secondary" size="small" disabled={!displayReply}
                      onClick={async () => {
                        try { await navigator.clipboard.writeText(displayReply); setCopied("已复制"); }
                        catch { setCopied("请选中文字复制"); }
                      }}>{copied || "复制"}</Button>
                    {record && session?.mode === "dyhub" && !session.ended && selected !== null && w?.messages[selected]?.source === "dyhub" &&
                      <Button size="small" aria-haspopup="dialog" onClick={() => replyDialog.current?.showModal()}>
                        {w.messages[selected].delivery ? "查看发送状态" : "编辑公屏回复"}
                      </Button>}
                  </div>
                </div>
                {tab === "assist" && <div className="assist-followup">
                  <h3><RiChatVoiceLine />主播口播建议</h3>
                  <p>{spoken && spoken !== displayReply ? spoken : record?.followup ||
                    (record?.missing?.length ? "回答前先核实：" + record.missing.join("、") :
                      question[2] === "预约" ? "先和观众确认到店日期、时间和人数，再核对可预约的位置。" :
                      question[2] === "套餐" || question[2] === "购买意向" ? "可以把套餐清单拿到镜头前，逐项说明份量和适用人数。" :
                      question[2] === "互动" ? "回应观众刚提到的细节，再邀请对方说说想看什么。" :
                      "先回应观众问到的细节。涉及价格、余位或营业时间时，核实后再给答复。")}</p>
                </div>}
                <dialog className="kb-dialog reply-dialog" ref={replyDialog} aria-label="回复详情">
                  <header className="kb-dialog-head row">
                    <h2>回复详情</h2>
                    <Button variant="ghost" size="small" onClick={() => replyDialog.current?.close()}>关闭</Button>
                  </header>
                  <div className="kb-dialog-body">
                    <div className="quoted"><b>{question[0]}</b><p>{question[1]}</p>
                      {done && record?.hostAnswer && <p>主播已回答 · {record.hostAnswer.quote}</p>}
                    </div>
                    <p className="dialog-spoken">{spoken}</p>
                {w && record && <LibraryHints w={w} question={record.content} />}
                {w &&
                  session?.mode === "dyhub" &&
                  !session.ended &&
                  selected !== null &&
                  w.messages[selected]?.source === "dyhub" && (
                    <DesktopReply suggestion={displayReply}
                      key={w.messages[selected].event_id}
                      w={w}
                      event={w.messages[selected]}
                    />
                  )}
                {w && record?.priority && selected !== null && (
                  <div className="agent-info">
                    <small>
                      {record.priority} · {record.status} ·{" "}
                      {record.intents?.join(" / ")} · {record.purchase}意向
                    </small>
                    <small>
                      {record.state === "ready"
                        ? (record.voiceRoute ?? "豆包已分析")
                        : record.state === "queued"
                          ? "等待豆包"
                          : record.state === "running"
                            ? "豆包生成中"
                            : record.state === "failed"
                              ? "豆包未完成 · 显示规则建议"
                              : "规则建议"}
                      {record.skipReason ? " · " + record.skipReason : ""}
                      {record.usage?.ms
                        ? " · " + (record.usage.ms / 1000).toFixed(1) + "秒"
                        : ""}
                    </small>
                    <details key={w.messages[selected].event_id}>
                      <summary>
                        依据与操作
                        {(record.count ?? 0) > 1
                          ? " · " +
                            record.count +
                            "次" +
                            (record.people
                              ? " / " + record.people + "人"
                              : " / 人数未知")
                          : ""}
                      </summary>
                      <small>
                        {record.reference || "暂无匹配资料"}{" "}
                        {record.version?.slice(0, 8)}
                      </small>
                      {!!record.missing?.length && (
                        <p>待确认 · {record.missing.join("、")}</p>
                      )}
                      {record.followup && <p>追问 · {record.followup}</p>}
                      {(
                        record.context?.trail ??
                        (record.context?.previous
                          ? [record.context.previous]
                          : [])
                      ).map((id) => {
                        const turn = w.messages.find((e) => e.event_id === id);
                        return (
                          <p key={id}>
                            同一观众 ·{" "}
                            {turn
                              ? time(turn.occurred) + " " + turn.payload.content
                              : "上文已超出显示窗口"}
                          </p>
                        );
                      })}
                      {record.group &&
                        (record.count ?? 0) > 1 &&
                        w.messages.map(
                          (e, i) =>
                            e.payload.group === record.group && (
                              <button
                                key={e.event_id}
                                className="block"
                                onClick={() => choose(i)}
                              >
                                {time(e.occurred)} {e.payload.nickname} ·{" "}
                                {e.payload.content}{" "}
                                {e.answered
                                  ? "已答"
                                  : e.payload.ignored
                                    ? "已忽略"
                                    : "待答"}
                              </button>
                            ),
                        )}
                      <div className="row">
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => setShort(!short)}
                        >
                          {short ? "完整口播" : "简短口播"}
                        </Button>
                        {!done && record.intent !== "互动" && (
                          <Button
                            size="small"
                            variant="ghost"
                            onClick={async () => {
                              if (
                                (await w.act("ignore", {
                                  event: w.messages[selected].event_id,
                                  ignored: !record.ignored,
                                })) &&
                                !record.ignored &&
                                next !== undefined
                              )
                                choose(next);
                            }}
                          >
                            {record.ignored ? "恢复问题" : "忽略"}
                          </Button>
                        )}
                        {!done &&
                          !record.ignored &&
                          w.data.options?.ai &&
                          record.priority !== "P3" && (
                            <Button
                              size="small"
                              variant="secondary"
                              disabled={["queued", "running"].includes(
                                record.state ?? "",
                              )}
                              onClick={() =>
                                w.act("retry", {
                                  event: w.messages[selected].event_id,
                                })
                              }
                            >
                              重新生成
                            </Button>
                          )}
                      </div>
                    </details>
                  </div>
                )}
                    {!record?.priority && record?.reference && <small>{record.reference}</small>}
                  </div>
                </dialog>
                {mayHaveAnswered && (
                  <p className="notice">
                    近期讲解和这条咨询有相同关键词，请确认是否已回答。
                  </p>
                )}
                <div className="response-end">
                  {!record?.priority && (
                    <small>
                      {w
                        ? (record?.reference ?? "规则建议 · 请主播核实")
                        : "模拟话术 · 阿富哥椰奶鸡样例"}
                    </small>
                  )}
                  {w && record?.material && (
                    <Button
                      variant="ghost"
                      size="small"
                      onClick={() => w.act("file", { id: record.material })}
                    >
                      下载关联素材
                    </Button>
                  )}
                  <div className="row">
                    {question[2] !== "互动" && (
                      <Button
                        leadingIcon={done ? RiArrowGoBackLine : RiCheckLine}
                        onClick={flag}
                      >
                        {done
                          ? "撤销已回答"
                          : !viewer && (record?.count ?? 0) > 1
                            ? "整组已回答"
                            : next === undefined
                              ? "标记已回答"
                              : "已回答，下一条"}
                      </Button>
                    )}
                    {next !== undefined && !done && (
                      <Button variant="secondary" onClick={() => choose(next)}>
                        稍后回答
                      </Button>
                    )}
                    <Button variant="secondary" size="small" aria-haspopup="dialog"
                      onClick={() => replyDialog.current?.showModal()}>
                      回复详情
                    </Button>
                  </div>
                </div>
              </>
            ) : expired ? (
              <div className="assist-answer"><h3>已移出本场消息窗口</h3><p>{expired.question}</p>
                <ReplyReader text={expired.reply} /></div>
            ) : (
              <p>
                {w && !questions.length
                  ? "收到本场第一条咨询后，这里会显示回复建议。"
                  : "请从弹幕列表选择一条咨询。"}
              </p>
            ))}
          </ReplyPanel>
        </div>
        <aside className="tools">
          <TrafficCard points={points} answered={answeredQuestions.length} pending={pending.length}>
            {advice && <><button type="button" className="live-diagnosis" aria-haspopup="dialog"
              onClick={() => diagnostics.current?.showModal()}>查看流量诊断 ↗</button>
              <dialog className="kb-dialog" ref={diagnostics} aria-label="流量诊断">
                <header className="kb-dialog-head"><h2>流量诊断</h2>
                  <Button variant="ghost" onClick={() => diagnostics.current?.close()}>关闭</Button></header>
                <div className="kb-dialog-body"><p>{advice.action}</p><small>{advice.fact} · {advice.queue}</small>
                  <p>规则分析 · 低置信度　{advice.guess}</p></div>
              </dialog></>}
          </TrafficCard>
          {active && <LiveWeather />}
        </aside>
      </div>
    </>
  );
}
