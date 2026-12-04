import { Speech } from "./speech";
import { diagnose } from "@/lib/diagnose";
import { ScreenReader } from "./screen-reader";
import { time, modes, type Workspace } from "@/lib/workspace";
import { useState, useEffect, type ReactNode } from "react";
import {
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
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import type { Feed } from "@/lib/use-danmaku";
import { questions as sample, stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";
import { Preview } from "./preview";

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
  selected,
  choose,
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
  const record = selected !== null ? w?.messages[selected]?.payload : undefined;
  const [filter, filterBy] = useState("全部");
  const [demoAnswered, mark] = useState<number[]>([]);
  const answered = w
    ? w.messages.flatMap((m, i) => (m.answered ? [i] : []))
    : demoAnswered;
  const [large, zoom] = useState(false);
  const pending = questions
    .map((_, i) => i)
    .filter((i) => questions[i][2] !== "互动" && !answered.includes(i));
  const priority = pending.filter((i) =>
    ["购买意向", "售后", "预约"].includes(questions[i][2]),
  );
  const all = questions.map((_, i) => i);
  function visible(group: string) {
    if (group === "优先") return priority;
    if (group === "全部") return all;
    return group === "待回答" ? pending : answered;
  }
  const ids = visible(filter)
    .slice()
    .sort(
      (a, b) =>
        Math.max(b - sample.length + 1, 0) - Math.max(a - sample.length + 1, 0),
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
    (w ? priority.find((i) => i !== selected) : undefined) ??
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
    offline: "已断开",
    error: "数据源异常",
    closed: "直播已结束",
    stopped: "数据源已停止",
    reconnecting: "重连中",
    connecting: "连接中",
  };
  const status =
    labels[streamState?.payload.status ?? ""] ??
    (w?.messages.length || w?.metrics.length
      ? "已收到授权事件"
      : "等待授权事件");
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
                ? "DyHub · " + status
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
              <small role="status">DyHub · {feed.state}</small>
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
            <small>最近 {questions.length} 条</small>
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
          {w && session?.mode !== "dyhub" && (
            <form
              className="manual"
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const input = Object.fromEntries(new FormData(form));
                if (await w.act("note", input)) {
                  form.reset();
                  if (input.content) {
                    filterBy("全部");
                    choose(questions.length);
                  }
                }
              }}
            >
              <input
                aria-label="录入弹幕"
                name="content"
                placeholder="录入观众问题"
                maxLength={500}
              />
              <div className="row">
                <input
                  aria-label="在线人数"
                  name="online"
                  inputMode="numeric"
                  maxLength={9}
                  placeholder="在线人数（可选）"
                />
                <Button type="submit" disabled={w.busy} size="small">
                  记录
                </Button>
              </div>
            </form>
          )}
          <div className="messages">
            {ids.map((i) => {
              const [name, text, kind, time] = questions[i];
              return (
                <button
                  key={i}
                  className="message"
                  aria-pressed={selected === i}
                  onClick={() => choose(i)}
                >
                  <span className={"avatar color" + (i % 7)}>{name[0]}</span>
                  <span className="content">
                    <span className="row">
                      <b>{name}</b>
                      <em data-kind={kind}>
                        {answered.includes(i) ? "已回答" : kind}
                      </em>
                      <time>{time}</time>
                    </span>
                    <span>{text}</span>
                  </span>
                </button>
              );
            })}
            {!ids.length && <p>暂无{filter}的消息</p>}
          </div>
        </section>
        <div className="focus-stack">
          <section className="panel prompt">
            <div className="between">
              <h2>
                <RiSparkling2Fill />
                AI 回复建议
              </h2>
              <Button
                variant="secondary"
                size="small"
                onClick={() => zoom(!large)}
              >
                {large ? "标准字号" : "放大字号"}
              </Button>
            </div>
            {question ? (
              <>
                <div className="quoted">
                  <div className="row">
                    <RiChatQuoteLine size={17} />
                    {question[0]}
                    <em data-kind={question[2]}>{question[2]}</em>
                  </div>
                  <p>{question[1]}</p>
                </div>
                <blockquote
                  aria-live="polite"
                  className={large ? "enlarged" : ""}
                >
                  {question[4]}
                </blockquote>
                {mayHaveAnswered && (
                  <p className="notice">
                    近期讲解和这条咨询有相同关键词，请确认是否已回答。
                  </p>
                )}
                <div className="response-end">
                  <small>
                    {w
                      ? (record?.reference ?? "规则建议 · 请主播核实")
                      : selected !== null && selected >= sample.length
                        ? "DyHub 模拟流 · 规则建议，请核实"
                        : selected === 0
                          ? "预约规则 · 具体余位待核实"
                          : "演示话术 · 请核对实际情况"}
                  </small>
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
                {w && session?.mode === "manual" && (
                  <ScreenReader
                    w={w}
                    added={() => {
                      filterBy("全部");
                      choose(questions.length);
                    }}
                  />
                )}
                <p>
                  {session?.mode === "demo"
                    ? "推送六组模拟弹幕与在线人数，也可录入自定义问题测试知识库。"
                    : session?.mode === "manual"
                      ? "共享已获授权的直播窗口，框选并核对弹幕。也可在左侧录入问题或在线人数。"
                      : "仅显示授权流事件。请在本场记录中核对连接状态。"}{" "}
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
