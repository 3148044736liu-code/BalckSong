import { Speech } from "./speech";
import { LibraryHints } from "./library-hints";
import { diagnose } from "@/lib/diagnose";
import { ScreenReader } from "./screen-reader";
import { time, modes, type Workspace } from "@/lib/workspace";
import { useState, useEffect, type ReactNode } from "react";
import {
  RiZoomInLine,
  RiZoomOutLine,
  RiPulseLine,
  RiMessage3Line,
  RiSparkling2Fill,
  RiCheckLine,
  RiArrowRightLine,
  RiLiveLine,
  RiTimeLine,
  RiArrowDownSLine,
  RiArrowDownLine,
  RiChatQuoteLine,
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
import { Preview } from "./preview";

import { DesktopReply, AutoReply } from "./desktop-controls";
function Card({
  label,
  icon,
  children,
  expanded = true,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  expanded?: boolean;
}) {
  const [open, toggle] = useState(expanded);
  return (
    <section className="panel fold">
      <h2>
        <button aria-expanded={open} onClick={() => toggle(!open)}>
          {icon}
          {label}
          <RiArrowDownSLine className="arrow" />
        </button>
      </h2>
      {open && children}
    </section>
  );
}
type LiveProps = {
  w?: Workspace;
  finish: () => void;
  feed: Feed;
  title: string;
  review: () => void;
  active: boolean;
  selected: number | null;
  choose: (i: number | null) => void;
  stage: number;
  select: (i: number) => void;
};
export function Live({
  feed,
  title,
  review,
  active,
  selected: selectedIndex,
  choose: selectIndex,
  stage: sampleStage,
  select: sampleSelect,
  w,
  finish,
}: LiveProps) {
  const { last, change } = feed;
  const session = w?.session;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!active || !session) return;
    const timer = setInterval(() => refresh(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [active, session?.id]);
  const advice = w ? diagnose(w.data.events, Date.now()) : null;
  const stage = session?.stage ?? sampleStage;
  function select(stage: number) {
    if (w) void w.act("stage", { stage });
    else sampleSelect(stage);
  }
  const questions = w
    ? w.messages.map((e) => [
        e.payload.nickname,
        e.payload.content,
        e.payload.intent,
        time(e.occurred),
        e.payload.reply,
      ])
    : feed.questions;
  const points = w
    ? w.metrics.map((e, i) => ({
        online: e.payload.online,
        time: time(e.occurred),
        minute: i,
        stage,
      }))
    : feed.points;
  const [pinned, pin] = useState<{ session?: string; id: string } | null>(null);
  const [short, setShort] = useState(false);
  const focused =
    w && pinned && pinned.session === session?.id
      ? w.messages.findIndex((m) => m.event_id === pinned.id)
      : selectedIndex;
  const selected = focused === -1 ? null : focused;
  function choose(index: number | null) {
    const message = index === null ? undefined : w?.messages[index];
    pin(message ? { session: session?.id, id: message.event_id } : null);
    selectIndex(index);
  }
  const record = selected !== null ? w?.messages[selected]?.payload : undefined;
  const [filter, filterBy] = useState("全部");
  const [demoAnswered, mark] = useState<number[]>([]);
  const answered = w
    ? w.messages.flatMap((m, i) => (m.answered ? [i] : []))
    : demoAnswered;
  const [large, zoom] = useState(false);
  const alertPerch = !!w?.messages.some(message =>
    message.payload.scene === "负面反馈" && !message.answered && !message.payload.ignored
  );
  const zoomLabel = large ? "恢复标准字号" : "放大回复字号";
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
        questions[i][2] !== "互动" &&
        w?.messages[i].payload.scene !== "问候" &&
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
  function visible(group: string) {
    if (group === "优先") return priority;
    if (group === "全部") return all;
    return group === "待回答" ? pending : answered;
  }
  const ids = visible(filter)
    .slice()
    .sort((a, b) =>
      filter === "优先"
        ? 0
        : Math.max(b - sample.length + 1, 0) -
          Math.max(a - sample.length + 1, 0),
    );
  function play() {
    if (feed.running) {
      feed.stop();
      return;
    }
    mark(answered.filter((i) => i < sample.length));
    filterBy("全部");
    choose(0);
    feed.start();
  }
  function switchGroup(group: string) {
    filterBy(group);
    choose(visible(group)[0] ?? null);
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
  const now = last.online;
  const streamState = w?.data.events
    .slice()
    .reverse()
    .find(
      (event) => event.kind === "connection" || event.kind === "roomStatus",
    );
  const labels: Record<string, string> = {
    joining: "正在连接房间",
    offline: "已断开，重连次数已用完",
    error: "数据源异常",
    closed:
      w?.messages.length || w?.metrics.length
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
            <h1>{session.title}</h1>
            <a
              href={"https://live.douyin.com/" + session.room}
              rel="noreferrer"
              target="_blank"
            >
              房间 {session.room} ↗
            </a>
            <small>
              {session.mode === "dyhub"
                ? "潮汐采集 · " + status
                : "记录中 · " + time(session.started)}
            </small>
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
            <Button
              size="small"
              variant="secondary"
              disabled={w.busy}
              onClick={async () => {
                if (confirm("结束记录并归档本场？") && (await w.act("end")))
                  finish();
              }}
            >
              结束记录
            </Button>
          </>
        ) : (
          <>
            <h1>{title}</h1>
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
        <Button
          className="ml-auto"
          variant="secondary"
          trailingIcon={RiArrowRightLine}
          onClick={review}
        >
          {w ? "本场记录" : "查看复盘"}
        </Button>
      </div>
      <div className="live-grid">
        <section className="panel chat">
          <div className="between">
            <h2>
              <RiMessage3Line />
              实时弹幕
            </h2>
            {session?.mode === "dyhub" && w && (
              <small>
                采集 {w.messages.filter((m) => m.source === "dyhub").length} 条
              </small>
            )}
            {w && (session?.mode === "manual" || session?.mode === "dyhub") ? (
              <ScreenReader
                w={w}
                added={() => {
                  filterBy("全部");
                  choose(questions.length);
                }}
              />
            ) : (
              <small>最近 {questions.length} 条</small>
            )}
          </div>
          <SegmentedControl
            aria-label="筛选弹幕"
            selectedKeys={[filter]}
            onSelectionChange={(keys) =>
              switchGroup(String(Array.from(keys)[0]))
            }
          >
            {(w
              ? ["全部", "优先", "待回答", "已回答"]
              : ["全部", "待回答", "已回答"]
            ).map((label) => (
              <SegmentedControlItem key={label} id={label}>
                {label}
                {label === "优先"
                  ? " " + priority.length
                  : label === "待回答"
                    ? " " + pending.length
                    : ""}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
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
          <div className="messages">
            {ids.map((i) => {
              const [name, text, kind, time] = questions[i];
              const scene = w?.messages[i].payload.scene;
              const negative = scene === "负面反馈";
              return (
                <button
                  key={w?.messages[i].event_id ?? i}
                  className="message"
                  data-negative={negative || undefined}
                  data-handled={
                    answered.includes(i) ||
                    w?.messages[i].payload.ignored ||
                    undefined
                  }
                  aria-pressed={selected === i}
                  onClick={() => choose(i)}
                >
                  <span className={"avatar color" + (i % 7)}>{name[0]}</span>
                  <span className="content">
                    <span className="row">
                      <b>{name}</b>
                      <em
                        data-kind={kind}
                        data-negative={negative || undefined}
                      >
                        {answered.includes(i)
                          ? "已回答"
                          : w?.messages[i].payload.ignored
                            ? "已忽略"
                            : [
                                w?.messages[i].payload.priority,
                                scene ?? kind,
                              ].join(" ")}
                        {(w?.messages[i].payload.count ?? 0) > 1
                          ? " ×" + w?.messages[i].payload.count
                          : ""}
                      </em>
                      <time>{time}</time>
                    </span>
                    <span>{text}</span>
                  </span>
                </button>
              );
            })}
            {!ids.length && (
              <p>
                {session?.mode === "dyhub" && filter === "全部" ? (
                  "等待新弹幕。可用「识别弹幕」补录本机窗口中已显示的评论。"
                ) : (
                  <>暂无{filter}的消息</>
                )}
              </p>
            )}
          </div>
        </section>
        <div className="focus-stack">
          <section className="panel prompt">
            <div className="reply-perch" data-alert={active && alertPerch}>
              <span className="perch-notice" role="status">
                {active && alertPerch ? "负面反馈待处理" : ""}
              </span>
              <span className="perch-pose" aria-hidden="true">
                <img className="perch-rest" src={perchRest.src} alt="" width={340} height={285} />
                <img className="perch-alert" src={perchAlert.src} alt="" width={340} height={285} />
              </span>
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
            {w && session?.mode === "dyhub" && !session.ended && (
              <AutoReply w={w} />
            )}
            {question ? (
              <>
                <div
                  className="quoted"
                  data-negative={record?.scene === "负面反馈" || undefined}
                >
                  <div className="row">
                    <RiChatQuoteLine size={17} />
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
                  className={large ? "enlarged" : ""}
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
                  ? "记录第一条咨询，或推送模拟弹幕，查看知识库匹配结果。"
                  : "请从弹幕列表选择一条咨询。"}
              </p>
            )}
          </section>
          <Card label="直播流程" icon={<RiTimeLine />}>
            <div className="flow">
              {stages.map(([time, name], i) => (
                <button
                  key={name}
                  aria-pressed={stage === i}
                  onClick={() => select(i)}
                >
                  {!w && <time>{time}</time>}
                  {name}
                </button>
              ))}
            </div>
            {!w && <p>{stages[stage][2]}</p>}
          </Card>
        </div>
        <aside className="tools">
          {w ? (
            <>
              {advice && (
                <Card label="流量诊断" icon={<RiSparkling2Fill />}>
                  <div className="diagnosis" data-highlight={advice.highlight}>
                    <strong>{advice.action}</strong>
                    <small>
                      {advice.fact} · {advice.queue}
                    </small>
                    {advice.host && <p>同期讲解　{advice.host}</p>}
                    <small>规则分析 · 低置信度　{advice.guess}</small>
                  </div>
                </Card>
              )}
              <Card
                label="主播讲解"
                icon={<RiChatQuoteLine />}
                expanded={false}
              >
                <Speech w={w} active={active} />
              </Card>
              <Card label="本场数据" icon={<RiPulseLine />}>
                <div className="metrics">
                  <div>
                    最近在线<strong>{points.at(-1)?.online ?? "—"}</strong>
                  </div>
                  <div>
                    已回答<strong>{answered.length}</strong>
                  </div>
                  <div>
                    待回答<strong>{pending.length}</strong>
                  </div>
                </div>
                <small>
                  {modes[session!.mode]} ·{" "}
                  {points.at(-1)?.time ?? "暂无流量数据"}
                </small>
                {points.length > 1 && <AudienceChart points={points} />}
              </Card>
              {w.data.plan &&
                session?.room === w.data.plan.source.room &&
                session.title === w.data.plan.title && (
                  <Card label="本场计划" icon={<RiTimeLine />} expanded={false}>
                    <small>
                      参考 · {modes[w.data.plan.source.mode]} ·{" "}
                      {w.data.plan.source.title}
                    </small>
                    <blockquote>{w.data.plan.opening}</blockquote>
                    <p>{w.data.plan.test}</p>
                    <p>{w.data.plan.check}</p>
                  </Card>
                )}
              <Card label="记录方式" icon={<RiSparkling2Fill />}>
                <p>
                  {session?.mode === "demo"
                    ? "点击「推送模拟弹幕」查看六组弹幕和在线人数样例。"
                    : session?.mode === "manual"
                      ? "点击「实时弹幕」旁的「识别弹幕」，共享本机窗口并框选弹幕区。每次识别一帧，核对后提交。"
                      : streamState?.payload.status === "closed"
                        ? "采集端暂未确认直播画面。若已开播，请核对房间号和观看权限。"
                        : "直播状态与弹幕分别检测。收到首条评论后会显示「已收到弹幕」。"}{" "}
                </p>
              </Card>
            </>
          ) : (
            <>
              <Card label="实时流量" icon={<RiPulseLine />}>
                <div className="metrics">
                  <div>
                    当前在线
                    <strong>
                      {now}{" "}
                      <small>
                        {change < 0 ? <RiArrowDownLine size={13} /> : "+"}
                        {Math.abs(change)}
                      </small>
                    </strong>
                  </div>
                  <div>
                    累计看播
                    <strong>{points.length === 25 ? "1,862" : "—"}</strong>
                  </div>
                  <div>
                    平均停留
                    <strong>{points.length === 25 ? "52 秒" : "—"}</strong>
                  </div>
                </div>
                <div className="between">
                  <small>在线人数</small>
                  <small>近 {last.minute} 分钟</small>
                </div>
                <AudienceChart points={points} />
              </Card>
              <Card label="AI 流量诊断" icon={<RiSparkling2Fill />}>
                <h3>{feed.diagnosis}</h3>
                <p>
                  {points.length === 25
                    ? "17:50 转讲套餐后，有观众想看营位。可以切到现场边展示边答疑，观察接下来一分钟的变化。"
                    : feed.before.time +
                      " 至 " +
                      last.time +
                      " 在线从 " +
                      feed.before.online +
                      " 变为 " +
                      now +
                      "。可优先回答预约和价格问题，再观察停留变化。"}
                </p>
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => select(1)}
                  disabled={stage === 1}
                >
                  {stage === 1 ? "已切到海景漫游" : "标记海景漫游"}
                </Button>
              </Card>
            </>
          )}
          <Card label="直播画面" icon={<RiLiveLine />} expanded={false}>
            {active && <Preview />}
          </Card>
        </aside>
      </div>
    </>
  );
}
