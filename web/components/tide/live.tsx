import { ClosingCue } from "./closing-cue";
import { LivePrompter } from "./live-prompter";
import { AnswerDot, ChatAvatar, LiveChatFeed, chatClock, isStaffChat } from "./live-chat-feed";
import chatStyles from "./live-chat-feed.module.css";
import { LiveWeather } from "./live-weather";
import { LibraryHints } from "./library-hints";
import { diagnose } from "@/lib/diagnose";
import { ScreenReader } from "./screen-reader";
import { time, type Workspace } from "@/lib/workspace";
import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  RiZoomInLine,
  RiZoomOutLine,
  RiPulseLine,
  RiMessage3Line,
  RiSparkling2Fill,
  RiCheckLine,
  RiArrowRightLine,
  RiArrowGoBackLine,
} from "@remixicon/react";
import perchRest from "../../public/brand/yuduoduo-perch-rest.png";
import perchAlert from "../../public/brand/yuduoduo-perch-alert.png";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import type { Feed } from "@/lib/use-danmaku";
import { questions as sample, stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";


import { DesktopReply, AutoReply } from "./desktop-controls";
type Pane = "chat" | "reply" | "data";
const paneLabels = { chat: "弹幕", reply: "回复", data: "数据与天气" } as const;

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
    <h2><RiPulseLine />实时流量</h2>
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
    <SegmentedControl aria-label="筛选弹幕" selectedKeys={[value]}
      onSelectionChange={keys => onChange(String(Array.from(keys)[0]))}>
      {labels.map(label => (
        <SegmentedControlItem key={label} id={label}>
          {label}{label === "优先" ? " " + priority : label === "待回答" ? " " + pending : ""}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

function ReplyPanel({ alert, replyKey, children, controls, openAssistant }: { openAssistant: () => void; alert: boolean; replyKey?: string | number | null; children: ReactNode; controls?: ReactNode }) {
  const [large, zoom] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [replyKey]);
  const zoomLabel = large ? "恢复标准字号" : "放大回复字号";
  return (
    <section className="panel prompt" data-large={large}>
      <div className="reply-perch" data-alert={alert}>
        <span className="perch-notice" role="status">
          {alert ? "负面反馈待处理" : ""}
        </span>
        <button type="button" className="perch-open" onClick={openAssistant}
          aria-label="打开鱼多多助手" title="打开鱼多多助手" aria-haspopup="dialog">
          <span className="perch-pose" aria-hidden="true">
            <img className="perch-rest" src={perchRest.src} alt="" width={340} height={285} />
            <img className="perch-alert" src={perchAlert.src} alt="" width={340} height={285} />
          </span>
        </button>
      </div>
      <div className="between">
        <h2>
          <RiSparkling2Fill />
          AI 回复建议
        </h2>
        <Button variant="ghost" size="small" iconOnly
          className="reply-zoom"
          leadingIcon={large ? RiZoomOutLine : RiZoomInLine}
          aria-label={zoomLabel} title={zoomLabel}
          onClick={() => zoom(previous => !previous)}
        />
      </div>
      {controls}
      <div className="reply-scroll" ref={body} role="region" tabIndex={0} aria-label="回复内容">{children}</div>
    </section>
  );
}

function LiveStatusRow({ status, deviceStatus }: { status: string; deviceStatus?: ReactNode }) {
  return (
    <div className="live-status-wrap">
      <div className="live-status-line">
        <small className="session-state" role="status">{status}</small>
        {deviceStatus}
      </div>
    </div>
  );
}

export function LiveStandby({ status, deviceStatus, openAssistant }: {
  openAssistant: () => void;
  status: string; deviceStatus: ReactNode;
}) {
  const [pane, setPane] = useState<Pane>("reply");
  const [filter, setFilter] = useState("全部");
  return (
    <>
      <LiveStatusRow status={status} deviceStatus={deviceStatus} />
      <PanePicker value={pane} onChange={setPane} />
      <div className="live-grid live-standby" data-pane={pane}>
        <section className="panel chat">
          <div className="between"><h2><RiMessage3Line />实时弹幕</h2></div>
          <ChatFilter value={filter} onChange={setFilter} pending={0} priority={0} />
          <div className="messages"><p className="standby-chat-empty">
            {filter === "全部" ? "接入本场直播后，这里会显示观众弹幕。" : "暂无此类弹幕。"}
          </p></div>
        </section>
        <div className="focus-stack">
          <ReplyPanel openAssistant={openAssistant} alert={false}>
            <div className="standby-reply">
              <blockquote className="reply-copy">等待第一条观众提问</blockquote>
              <p>收到咨询后，鱼多多会在这里给出回复建议。</p>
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
  openAssistant: () => void;
  deviceStatus?: ReactNode;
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
  deviceStatus,
  feed,
  title,
  review,
  active,
  selected: selectedIndex,
  choose: selectIndex,
  stage: sampleStage,
  w,
  finish,
}: LiveProps) {
  const { last } = feed;
  const [pane, setPane] = useState<Pane>("reply");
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
  const [manualPick,setManualPick]=useState(0);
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
  const [demoAnswered, mark] = useState<number[]>([]);
  const answered = w
    ? w.messages.flatMap((m, i) => (m.answered ? [i] : []))
    : demoAnswered;
  const answeredQuestions = answered.filter(isQuestion);
  const alertPerch = !!w?.messages.some(message =>
    message.payload.scene === "负面反馈" && !message.answered && !message.payload.ignored
  );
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
        ["购买意向", "售后", "预约"].includes(questions[i][2]),
    )
    .sort((a, b) =>
      (w?.messages[a].payload.priority ?? "").localeCompare(
        w?.messages[b].payload.priority ?? "",
      ),
    );
  const all = questions.map((_, i) => i);
  function visible(group: string, selectedCategory = category) {
    const indices = group === "全部" ? all : group === "优先" ? priority :
      group === "待回答" ? pending : answeredQuestions;
    return indices.filter(i => !selectedCategory || categoryTags[i].includes(selectedCategory));
  }
  const ids = visible(filter);
  // The standalone replay carries a Shanghai clock string, but no workspace event or seq.
  if (!w) ids.sort((a, b) => questions[a][3].localeCompare(questions[b][3]) || a - b);
  function play() {
    if (feed.running) {
      feed.stop();
      return;
    }
    mark(answered.filter((i) => i < sample.length));
    filterBy("全部");
    setCategory("");
    choose(0);
    setDemoSeed(crypto.randomUUID());
    feed.start();
  }
  function switchGroup(group: string, selectedCategory = category) {
    filterBy(group);
    setCategory(selectedCategory);
    const options = visible(group, selectedCategory);
    if (selected === null || !options.includes(selected)) choose(options[0] ?? null);
  }
  const question = selected === null ? null : questions[selected];
  const done = selected !== null && answered.includes(selected);
  const candidates = filter === "优先" ? priority : pending;
  const next =
    (w
      ? priority.find(
          (i) =>
            i !== selected && w.messages[i].payload.group !== record?.group,
        )
      : undefined) ??
    candidates.find((i) => i > (selected ?? -1)) ??
    candidates.find((i) => i !== selected);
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
        together: !done && (record?.count ?? 0) > 1,
      }))
    )
      return;
    if (done) {
      const remaining = answered.filter((id) => id !== selected);
      mark(remaining);
      if (filter === "已回答") choose(remaining[0] ?? null);
    } else {
      mark([...answered, selected]);
      if (next !== undefined) choose(next);
      else if (filter === "待回答" || filter === "优先") choose(null);
    }
  }
  const streamState = w?.data.events
    .slice()
    .reverse()
    .find(
      (event) => event.kind === "connection" || event.kind === "roomStatus",
    );
  const hasStaffChat = w?.data.events.some(isStaffChat);
  const labels: Record<string, string> = {
    joining: "正在连接房间",
    offline: "已断开，重连次数已用完",
    error: "数据源异常",
    closed:
      w?.messages.length || w?.metrics.length || hasStaffChat
        ? "直播已结束或连接已关闭"
        : "暂未确认开播",
    stopped: "数据源已停止",
    reconnecting: "重连中",
    connecting: "连接中",
  };
  const status =
    labels[streamState?.payload.status ?? ""] ??
    (w?.messages.some((m) => m.source === "dyhub")
      ? "已收到弹幕"
      : hasStaffChat
        ? "已收到工作人员公屏发言"
        : w?.metrics.length
          ? "已收到在线人数，等待弹幕"
          : streamState?.payload.status === "live"
            ? "直播中，等待弹幕"
            : streamState?.payload.status === "connected"
              ? "通道已连接，等待房间数据"
              : "等待连接");
  return (
    <>
      <div className="heading">
        {w && session ? (
          <>
            <h2>{session.title}</h2>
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
              直播中
            </span>
            <time>
              {last.minute === 24 ? "00:24:18" : "00:" + last.minute + ":00"}
            </time>
            <Button variant="secondary" size="small" onClick={play}>
              {feed.running
                ? "停止回放"
                : feed.state === "未开始"
                  ? "体验弹幕流"
                  : "重新回放"}
            </Button>
            {feed.state !== "未开始" && (
              <small role="status">潮汐采集 · {feed.state}</small>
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
            closing={stage === stages.length - 1}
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
      {w && session && (
        <LiveStatusRow deviceStatus={deviceStatus} status={session.mode === "dyhub"
          ? "潮汐采集 · " + status : "记录中 · " + time(session.started)} />
      )}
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
                  choose(questions.length);
                }}
              />
            ) : (
              <small>观众弹幕 {questions.length} 条</small>
            )}
          </div>
          <div className={chatStyles.filters}>
            <ChatFilter value={filter} onChange={switchGroup} pending={visible("待回答").length}
              priority={w ? visible("优先").length : undefined} />
            <label className={chatStyles.category}>问题分类
              <select value={category} onChange={e => switchGroup(filter, e.target.value)}>
                <option value="">全部分类</option>
                {categories.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              </select>
            </label>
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
          <LiveChatFeed key={session?.id} w={w} showAll={filter === "全部" && !category}
            byPriority={filter === "优先"} indices={ids}
            empty={category ? `暂无「${category}」分类下的${filter === "全部" ? "消息" : filter + "消息"}`
              : session?.mode === "dyhub" && filter === "全部"
              ? "等待新弹幕。可用「识别弹幕」补录本机窗口中已显示的评论。"
              : `暂无${filter}的消息`}>
            {(i) => {
              const [name, text, kind, time] = questions[i];
              const payload = w?.messages[i].payload;
              const scene = payload?.scene;
              const negative = scene === "负面反馈";
              const isAnswered = answered.includes(i);
              return (
                <button
                  type="button"
                  className="message"
                  data-negative={negative || undefined}
                  data-handled={isAnswered || payload?.ignored || undefined}
                  aria-pressed={selected === i}
                  onClick={() => {choose(i);setManualPick(n=>n+1);setPane("reply");}}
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
          <ReplyPanel openAssistant={openAssistant} alert={active && alertPerch}
            controls={w && session?.mode === "dyhub" && !session.ended ? <AutoReply w={w} /> : null}
            replyKey={selected === null ? null : w?.messages[selected]?.event_id ?? selected}>
          <LivePrompter w={w} active={active} select={choose} manualPick={manualPick} hasCurrentReply={!!question && !done}>
            {question ? (
              <>
                <div
                  className="quoted"
                  data-negative={record?.scene === "负面反馈" || undefined}
                >
                  <div className="row">
                    <ChatAvatar nickname={question[0]} avatarUrl={record?.avatarUrl} />
                    {question[0]}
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
                <blockquote
                  aria-live="polite"
                  className="reply-copy"
                >
                  {short && record?.brief ? record.brief : question[4]}
                </blockquote>
                {w && record && <LibraryHints w={w} question={record.content} />}
                {w &&
                  session?.mode === "dyhub" &&
                  !session.ended &&
                  selected !== null &&
                  w.messages[selected]?.source === "dyhub" && (
                    <DesktopReply suggestion={short && record?.brief ? record.brief : question[4]}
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
                        : selected !== null && selected >= sample.length
                          ? "潮汐模拟流 · 规则建议，请核实"
                          : selected === 0
                            ? "预约规则 · 具体余位待核实"
                            : "演示话术 · 请核对实际情况"}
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
                          : (record?.count ?? 0) > 1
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
                  </div>
                </div>
              </>
            ) : (
              <p>
                {w && !questions.length
                  ? "收到本场第一条咨询后，这里会显示回复建议。"
                  : "请从弹幕列表选择一条咨询。"}
              </p>
            )}
          </LivePrompter>
          </ReplyPanel>
        </div>
        <aside className="tools">
          <TrafficCard points={points} answered={answeredQuestions.length} pending={pending.length}>
            {advice && <details className="traffic-details"><summary>流量诊断</summary>
              <p>{advice.action}</p><small>{advice.fact} · {advice.queue}</small>
              <p>规则分析 · 低置信度　{advice.guess}</p>
            </details>}
          </TrafficCard>
          {active && <LiveWeather />}
        </aside>
      </div>
    </>
  );
}
