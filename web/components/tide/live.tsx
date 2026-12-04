import { useState, type ReactNode } from "react";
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
  stage,
  select,
}: LiveProps) {
  const { questions, last, points, change } = feed;
  const [filter, filterBy] = useState("全部");
  const [answered, mark] = useState<number[]>([]);
  const [large, zoom] = useState(false);
  const pending = questions
    .map((_, i) => i)
    .filter((i) => questions[i][2] !== "互动" && !answered.includes(i));
  const all = questions.map((_, i) => i);
  function visible(group: string) {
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
  const next =
    pending.find((id) => id > (selected ?? -1)) ??
    pending.find((id) => id !== selected);
  function flag() {
    if (selected === null) return;
    if (done) {
      const remaining = answered.filter((id) => id !== selected);
      mark(remaining);
      if (filter === "已回答") choose(remaining[0] ?? null);
    } else {
      mark([...answered, selected]);
      if (next !== undefined) choose(next);
      else if (filter === "待回答") choose(null);
    }
  }
  const now = last.online;
  return (
    <>
      <div className="heading">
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
        <Button
          className="ml-auto"
          variant="secondary"
          trailingIcon={RiArrowRightLine}
          onClick={review}
        >
          查看复盘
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
            {["全部", "待回答", "已回答"].map((label) => (
              <SegmentedControlItem key={label} id={label}>
                {label}
                {label === "待回答" ? " " + pending.length : ""}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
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
                <div className="response-end">
                  <small>
                    {selected !== null && selected >= sample.length
                      ? "DyHub 模拟流 · 规则建议，请核实"
                      : selected === 0
                        ? "预约规则 · 具体余位待核实"
                        : "演示话术 · 请核对实际情况"}
                  </small>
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
              <p>暂无{filter}的咨询。可从全部弹幕中选择消息。</p>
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
                  <time>{time}</time>
                  {name}
                </button>
              ))}
            </div>
            <p>{stages[stage][2]}</p>
          </Card>
        </div>
        <aside className="tools">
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
                累计看播<strong>{points.length === 25 ? "1,862" : "—"}</strong>
              </div>
              <div>
                平均停留<strong>{points.length === 25 ? "52 秒" : "—"}</strong>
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
          <Card label="直播画面" icon={<RiLiveLine />} expanded={false}>
            {active && <Preview />}
          </Card>
        </aside>
      </div>
    </>
  );
}
