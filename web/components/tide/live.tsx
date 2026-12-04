import { useState } from "react";
import {
  RiPulseLine,
  RiMessage3Line,
  RiSparkling2Fill,
  RiCheckLine,
  RiArrowRightLine,
  RiMovieLine,
  RiChatQuoteLine,
  RiTimeLine,
  RiCheckboxCircleFill,
  RiArrowDownLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import { trend, questions, stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";

export function Live({ title, review }: { title: string; review: () => void }) {
  const [filter, filterBy] = useState("全部");
  const [answered, mark] = useState<number[]>([]);
  const [chosen, choose] = useState(0);
  const [stage, select] = useState(2);
  const pending = questions
    .map((_, i) => i)
    .filter((i) => questions[i][2] !== "互动" && !answered.includes(i));
  const ids = questions
    .map((_, i) => i)
    .filter(
      (i) =>
        filter === "全部" ||
        (filter === "待回答" ? pending : answered).includes(i),
    );
  const question = questions[chosen];
  const done = answered.includes(chosen);
  const now = trend[24].online;
  const change = trend[19].online - now;
  return (
    <>
      <div className="heading">
        <h1>{title}</h1>
        <span className="live-dot">
          <i />
          直播中
        </span>
        <time>00:24:18</time>
        <Button
          variant="secondary"
          className="ml-auto"
          trailingIcon={RiArrowRightLine}
          onClick={review}
        >
          查看复盘
        </Button>
      </div>
      <div className="live-grid">
        <div className="monitor panel">
          <div className="scene">
            <span>AI 示意图</span>
            <b>
              <RiMovieLine size={16} />
              {stages[stage][1]}
            </b>
          </div>
          <div className="panel-body">
            <h2>
              <RiPulseLine />
              实时流量
            </h2>
            <div className="metrics">
              <div>
                当前在线
                <strong>
                  {now}{" "}
                  <small>
                    <RiArrowDownLine size={13} />
                    {change}
                  </small>
                </strong>
              </div>
              <div>
                累计看播<strong>1,862</strong>
              </div>
              <div>
                平均停留<strong>52 秒</strong>
              </div>
            </div>
            <div className="between">
              <small>在线人数</small>
              <small>近 24 分钟</small>
            </div>
            <AudienceChart />
          </div>
        </div>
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
            onSelectionChange={(keys) => filterBy(String(Array.from(keys)[0]))}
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
                  key={name}
                  className="message"
                  aria-pressed={chosen === i}
                  onClick={() => choose(i)}
                >
                  <span className={"avatar color" + i}>{name[0]}</span>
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
        <aside>
          <section className="panel tint diagnosis">
            <div className="between">
              <h2>
                <RiSparkling2Fill />
                AI 流量诊断
              </h2>
              <small>17:54</small>
            </div>
            <h3>近 5 分钟在线减少 {change} 人</h3>
            <p>
              17:49 至 17:54，在线从 {trend[19].online} 降至 {now}
              。17:50 转讲套餐，随后出现到店咨询，部分观众可能更想看现场。
            </p>
            <div className="advice">
              <b>建议切换海景，边展示边答疑</b>
              <p>“我带大家看一下，坐在这里看海是什么视角。”</p>
            </div>
            <Button
              leadingIcon={stage === 1 ? RiCheckLine : RiMovieLine}
              onClick={() => select(1)}
              disabled={stage === 1}
            >
              {stage === 1 ? "已标记海景展示" : "标记切换到海景"}
            </Button>
          </section>
          <section className="panel answer">
            <h2>
              <RiChatQuoteLine />
              推荐回复
            </h2>
            <p>
              @{question[0]} · {question[2]}咨询
            </p>
            <blockquote>{question[4]}</blockquote>
            <small>
              {chosen === 0
                ? "预约规则 · 余位待商家核实"
                : "模拟话术 · 请主播核实"}
            </small>
            {question[2] !== "互动" && (
              <Button
                variant="secondary"
                leadingIcon={RiCheckLine}
                onClick={() =>
                  mark(
                    done
                      ? answered.filter((i) => i !== chosen)
                      : [...answered, chosen],
                  )
                }
              >
                {done ? "撤销已回答" : "标记已回答"}
              </Button>
            )}
          </section>
        </aside>
      </div>
      <section className="panel flow">
        <h2>
          <RiTimeLine />
          直播流程
        </h2>
        {stages.map(([time, name], i) => (
          <button
            key={name}
            aria-pressed={stage === i}
            onClick={() => select(i)}
          >
            {i < stage ? <RiCheckboxCircleFill size={17} /> : <i />}
            <span>
              {name}
              <time>{time}</time>
            </span>
          </button>
        ))}
      </section>
    </>
  );
}
