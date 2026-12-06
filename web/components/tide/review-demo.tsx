import { useState } from "react";
import {
  RiArrowRightLine,
  RiChat3Line,
  RiCursorLine,
  RiMicLine,
  RiPulseLine,
  RiTimeLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { duration } from "@/lib/postlive";
import {
  chapterAt, chapters, clockAt, demoLength, demoPlan, demoTitle, events, points,
} from "@/lib/review-demo";
import { AudienceChart } from "./audience-chart";
import { ReviewChecklist } from "./review-checklist";

const offset = (seconds: number) => duration(seconds * 1000).slice(3);
const labels = { host: "主播口播", chat: "观众弹幕", action: "直播操作" };
const filters = [
  ["all", "全部"],
  ["host", "主播"],
  ["chat", "弹幕"],
  ["action", "操作"],
] as const;
const peak = points.reduce((best, point) => point.online > best.online ? point : best);
const questions = events.filter((event) => event.kind === "chat" && event.question);
const unanswered = questions.filter((event) => event.kind === "chat" && event.question?.answerAt === undefined).length;

export function RestaurantReview({ plan }: { plan: () => void }) {
  const [at, select] = useState(254);
  const [chartIndex, selectSample] = useState<number>();
  const [filter, setFilter] = useState<(typeof filters)[number][0]>("all");
  const chapterIndex = chapterAt(at);
  const chapter = chapters[chapterIndex];
  const end = chapters[chapterIndex + 1]?.at ?? demoLength;
  const selected = events.find((event) => event.at === at);
  const question = selected?.kind === "chat" ? selected.question : undefined;
  const answer = events.find((event) => event.at === question?.answerAt);
  const relatedQuestions = events.filter((event) => event.kind === "chat" && event.question?.answerAt === at);
  const visible = events.filter((event) =>
    event.at >= chapter.at && event.at < end && (filter === "all" || event.kind === filter),
  );
  const sampleIndex = chartIndex ?? Math.round(at / 30);
  const delta = sampleIndex > 0 ? points[sampleIndex].online - points[sampleIndex - 1].online : null;

  function pickEvent(seconds: number) {
    setFilter("all");
    select(seconds);
    selectSample(undefined);
  }

  function jumpToEvent(seconds: number) {
    pickEvent(seconds);
    requestAnimationFrame(() => {
      const event = document.getElementById("review-event-" + seconds);
      event?.focus({ preventScroll: true });
      event?.scrollIntoView({ block: "nearest" });
    });
  }

  function pickTime(seconds: number, sample?: number) {
    const index = chapterAt(seconds);
    const inChapter = events.filter((event) => chapterAt(event.at) === index);
    const nearest = inChapter.reduce((best, event) =>
      Math.abs(event.at - seconds) < Math.abs(best.at - seconds) ? event : best,
    );
    pickEvent(nearest.at);
    selectSample(sample);
  }

  return (
    <div className="review-demo">
      <section className="panel review-hero" aria-label="场次概览">
      <div className="review-title">
        <div>
          <div className="review-meta">
            <span className="review-tag">模拟场次</span>
            <span>2026 年 12 月 5 日 · 17:50–18:02 · 北京时间</span>
          </div>
          <h2>{demoTitle}</h2>
          <p>椰奶鸡开锅、团购答疑与海边日落</p>
        </div>
        <Button trailingIcon={RiArrowRightLine} onClick={plan}>带入下一场策划</Button>
      </div>

      <div className="review-overview">
        <div><span>直播时长</span><strong>12 <small>分钟</small></strong></div>
        <div><span>模拟在线峰值</span><strong>{peak.online} <small>人</small></strong></div>
        <div><span>观众提问</span><strong>{questions.length} <small>条</small></strong></div>
        <div><span>记录中未回应</span><strong>{unanswered} <small>条</small></strong></div>
      </div>
      </section>

      <section className="panel review-chart" aria-label="模拟在线趋势">
        <div className="review-section-head">
          <div>
            <h2><RiPulseLine aria-hidden="true" />在线人数与直播环节</h2>
            <p>每 30 秒一个模拟采样点，点图表或环节可定位记录。</p>
          </div>
          <Button size="small" variant="secondary" onClick={() => pickTime(peak.minute * 30, peak.minute)}>
            峰值 {clockAt(peak.minute * 30)} · {peak.online} 人
          </Button>
        </div>
        <AudienceChart points={points} minute={sampleIndex} onPick={(i) => pickTime(i * 30, i)} peakMinute={peak.minute} />
        <div className="review-sample-neighbors" role="group" aria-label="查看相邻采样">
          <button type="button" disabled={sampleIndex === 0} onClick={() => pickTime((sampleIndex - 1) * 30, sampleIndex - 1)}>← 前一采样</button>
          <span>
            {clockAt(sampleIndex * 30)} · <strong>{points[sampleIndex].online} 人在线</strong>
            {delta !== null && (
              <small className="review-sample-delta" data-trend={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>
                {delta > 0 ? " ↑ 增加 " + delta + " 人" : delta < 0 ? " ↓ 减少 " + Math.abs(delta) + " 人" : " → 持平"}
              </small>
            )}
          </span>
          <button type="button" disabled={sampleIndex === points.length - 1} onClick={() => pickTime((sampleIndex + 1) * 30, sampleIndex + 1)}>后一采样 →</button>
        </div>
        <div className="review-chapters" role="group" aria-label="按直播环节定位">
          {chapters.map((item, i) => (
            <button key={item.at} type="button" aria-pressed={i === chapterIndex} onClick={() => pickTime(item.at)}>
              <span>{offset(item.at)}</span>
              <strong>{item.title}</strong>
            </button>
          ))}
        </div>
      </section>

      <div className="review-layout">
        <section className="panel review-events" aria-label="直播时间轴">
          <div className="review-section-head">
            <div>
              <h2><RiTimeLine aria-hidden="true" />直播时间轴</h2>
              <p>{chapter.title} · {offset(chapter.at)}–{offset(end)}</p>
            </div>
            <div className="review-filters" role="group" aria-label="筛选事件类型">
              {filters.map(([value, label]) => (
                <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ol>
            {visible.map((event) => (
              <li key={event.at}>
                <button
                  id={"review-event-" + event.at}
                  type="button"
                  className="review-event"
                  aria-pressed={at === event.at}
                  onClick={() => {
                    select(event.at);
                    selectSample(undefined);
                    if (matchMedia("(max-width: 740px)").matches) {
                      const detail = document.getElementById("review-detail");
                      detail?.focus({ preventScroll: true });
                      detail?.scrollIntoView({ block: "start" });
                    }
                  }}
                >
                  <span className="review-event-time">
                    <time>{offset(event.at)}</time>
                    <small>{clockAt(event.at)}</small>
                  </span>
                  <span className="review-event-copy">
                    <span className="review-event-meta">
                      <span className="review-kind" data-kind={event.kind}>{labels[event.kind]}</span>
                      {event.kind === "chat" && <small>{event.name}</small>}
                    </span>
                    <span>{event.text}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {!visible.length && <p className="empty">这个环节没有此类记录。</p>}
        </section>

        <aside className="review-side">
          <section id="review-detail" tabIndex={-1} className="panel review-detail" aria-label="所选事件与关联回应" aria-live="polite">
            <div>
              <h2><RiChat3Line aria-hidden="true" />{question || relatedQuestions.length ? "问答对照" : "事件详情"}</h2>
              <p>已定位 {offset(at)} · {clockAt(at)}</p>
            </div>
            {selected && (
              <div className="review-quote">
                <span className="review-kind" data-kind={selected.kind}>
                  {labels[selected.kind]}{selected.kind === "chat" && " · " + selected.name}
                </span>
                <p>{selected.text}</p>
              </div>
            )}
            {question && (
              <div className="review-reply">
                <div className="review-event-meta">
                  <span className="review-kind" data-kind={answer ? "host" : "attention"}>
                    {answer ? question.deferred ? "已回应 · 待核实" : "已回应" : "记录中未回应"}
                  </span>
                  {answer && <small>{answer.at - at} 秒后开始回应</small>}
                </div>
                {answer && (
                  <>
                    <p>{answer.text}</p>
                    <button type="button" className="review-jump" onClick={() => jumpToEvent(answer.at)}>
                      <RiMicLine aria-hidden="true" /> 定位主播口播 {offset(answer.at)}
                    </button>
                  </>
                )}
              </div>
            )}
            {relatedQuestions.length > 0 && (
              <div className="review-reply">
                <small>回应了 {relatedQuestions.length} 条弹幕</small>
                {relatedQuestions.map((event) => (
                  <button key={event.at} type="button" className="review-jump" onClick={() => jumpToEvent(event.at)}>
                    <RiChat3Line aria-hidden="true" /> {offset(event.at)} · {event.text}
                  </button>
                ))}
              </div>
            )}
          </section>
          <section className="panel review-insight">
            <h2><RiCursorLine aria-hidden="true" />下场验证</h2>
            <p>2、3 号对比讲解与模拟在线峰值接近。这一场只能看到时间上的重合。</p>
            <button type="button" className="review-jump" onClick={() => jumpToEvent(472)}>
              查看漏答 · 8 号焗生蚝每份只数
            </button>
            <ReviewChecklist plan={demoPlan} />
          </section>
          <small className="review-source">口播参考门店知识库与荣山寮村公共知识库。时间、观众昵称和在线数据为模拟，样例提供文字回看。</small>
        </aside>
      </div>
    </div>
  );
}
