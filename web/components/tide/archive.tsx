import { useState, useEffect, type ReactNode } from "react";
import {
  RiPulseLine,
  RiFocus3Line,
  RiChat3Line,
  RiArrowRightLine,
  RiSparkling2Fill,
  RiTimeLine,
  RiArrowDownSLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { date, modes, time, api, type Session } from "@/lib/workspace";
import { stages } from "@/lib/demo";
import { AudienceChart } from "./audience-chart";
import { ReviewChecklist } from "./review-checklist";
import { duration } from "@/lib/postlive";
import type { AudienceRecapData } from "./audience-recap";

type Comment = { at: number; text: string; intent: string; answered: boolean };
type Count = { name: string; count: number };
type Speech = {
  at: number;
  text: string;
  method: string;
  transcriptId?: string;
};
type Report = AudienceRecapData & {
  host: {
    segments: number;
    prompts: number;
    repeats: number;
    latest: Speech[];
  };
  session: string;
  comments: number;
  questions: number;
  answered: number;
  samples: number;
  peak: number;
  low: number;
  series: {
    at: number;
    online: number;
    stage: number | null;
    comment?: Comment;
    speech?: Speech;
    index: number;
  }[];
  matches: Count[];
  pending: Comment[];
  stages: {
    stage: number;
    samples: number;
    average: number | null;
    questions: number;
  }[];
};
import type { NextPlan } from "@/lib/workspace";
const clock = (at: number) => time(new Date(at).toISOString());
function nextPlan(source: Session, r: Report): NextPlan {
  const topic = r.intents[0]?.name;
  const peak = r.series[r.peak];
  const scene =
    peak?.stage != null && r.samples > 1 && peak.online > r.series[r.low].online
      ? stages[peak.stage][1]
      : null;
  const focus = topic ? topic + "答疑" : "到店体验";
  return {
    source,
    title: source.title.slice(0, 64) + " · " + focus,
    opening: topic
      ? "今天先聊上次有朋友问到的" +
        topic +
        "问题。准备来荣山寮的朋友，最想先确认哪一点？"
      : "准备来荣山寮的朋友，你想先看现场环境，还是先了解怎么到店？",
    test: scene
      ? "把「" +
        scene +
        "」放进前十分钟，在相同时间点记录在线人数，和上一场对比。"
      : topic
        ? "开播前三分钟先讲" +
          topic +
          "，对比两场相同主题的未标记已答咨询占比。"
        : "开场邀请观众二选一，每五分钟记录在线人数和咨询量，建立对照。",
    check: r.pending.length
      ? "提前准备" + r.pending[0].intent + "答复，核对有效期和适用条件。"
      : "核对在售项目和预约规则，收尾前清点待答咨询。",
  };
}
export function Archive({
  session,
  plan,
  revision,
  onEvidence,
  analysis,
}: {
  session: Session;
  revision?: string;
  onEvidence?: (id: string) => void;
  analysis?: (audience?: AudienceRecapData) => ReactNode;
  plan: (draft: NextPlan) => void;
}) {
  const [report, set] = useState<Report>();
  const [error, fail] = useState("");
  const [retry, again] = useState(0);
  const [selected, pick] = useState<number>();
  useEffect(() => {
    let active = true;
    fail("");
    api("report", { session: session.id })
      .then((res) => res.json())
      .then((data) => {
        if (active) set(data);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [session.id, retry, revision]);
  if (error)
    return (
      <>
        <div className="notice" role="alert">
          {error}
          <Button onClick={() => again(retry + 1)}>重试</Button>
        </div>
        {analysis?.()}
      </>
    );
  if (!report || report.session !== session.id)
    return (
      <div role="status" className="panel">
        正在读取整场记录…
      </div>
    );
  const r = report;
  const draft = nextPlan(session, r);
  const index = selected ?? r.peak;
  const point = r.series[index];
  const peak = r.series[r.peak],
    low = r.series[r.low];
  const hasPlanBasis = r.questions > 0 || (peak?.stage != null && low && peak.online > low.online);
  const previous = r.series[index - 1];
  const following = r.series[index + 1];
  const labels = r.series.map((p) => clock(p.at));
  const trend = r.series.map((p, i) => ({
    minute: i,
    time:
      labels[i - 1] === labels[i] || labels[i + 1] === labels[i]
        ? labels[i] + " · " + (p.index + 1)
        : labels[i],
    stage: p.stage ?? 0,
    online: p.online,
  }));
  const noActivity = session.mode === "dyhub" && !r.comments && !r.samples;
  const prioritizeComments = !r.samples && (r.comments > 0 || noActivity);
  const unanswered = r.questions - r.answered;
  const metrics = [
    ["在线峰值", peak?.online ?? "—"],
    ["在线低谷", low?.online ?? "—"],
    ["弹幕总数", r.comments],
    ["咨询条数", r.questions],
    ["未标记已答咨询", unanswered],
  ];
  return (
    <div className="archive review-archive">
      <section className="panel review-hero" aria-label="本场表现">
        <div className="review-title">
          <div>
            <div className="review-meta">
              {session.mode !== "dyhub" && <span className="review-tag">{modes[session.mode]}</span>}
              <span>{date(session.started)} – {time(session.ended!)} · 北京时间</span>
            </div>
            <div className="review-session-heading">
              <h2>{session.title}</h2>
              <span className="review-session-duration">{session.mode === "dyhub" ? "场次时长" : "直播时长"} <strong>{duration(Date.parse(session.ended!) - Date.parse(session.started))}</strong></span>
            </div>
          </div>
          {hasPlanBasis && <Button trailingIcon={RiArrowRightLine} onClick={() => plan(draft)}>
            带入下一场策划
          </Button>}
        </div>
        {noActivity && <p role="status">未采集到弹幕或在线人数。场次时长按开始和结束记录计算，无法据此确认实际开播时长。</p>}
        <div className="review-overview review-overview-five">
          {metrics.map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>
      </section>
      <div className="review-grid">
        <div className="stack">
          {prioritizeComments && analysis?.(r)}
          <section className="panel history">
            <div className="between">
              <h2>
                <RiPulseLine />
                在线人数趋势
              </h2>
              {peak && (
                <div className="row">
                  <Button
                    variant="secondary"
                    size="small"
                    onClick={() => pick(r.peak)}
                  >
                    峰值 {trend[r.peak].time}
                  </Button>
                  {peak.online !== low.online && (
                    <Button
                      variant="secondary"
                      size="small"
                      onClick={() => pick(r.low)}
                    >
                      低谷 {trend[r.low].time}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {!point ? (
              <div className="review-chart-empty">
                <RiPulseLine aria-hidden="true" />
                <p>本场没有在线人数采样</p>
                <small>接入在线人数后，可从趋势定位同期讲解与弹幕。</small>
              </div>
            ) : (
              <>
                <AudienceChart points={trend} minute={index} onPick={pick} peakMinute={r.peak} />
                <small>
                  按采样顺序显示 {trend.length} / {r.samples} 个点
                  {r.samples === 1 ? "，仅一个样本，无法判断趋势" : ""}
                </small>
                <div className="evidence" aria-live="polite">
                  <h2>
                    <RiFocus3Line />
                    {trend[index].time} ·{" "}
                    {point.stage === null
                      ? "环节未标记"
                      : stages[point.stage][1]}
                    <span>{point.online} 人在线</span>
                  </h2>
                  {(previous || following) && (
                    <div className="review-sample-neighbors" role="group" aria-label="查看相邻采样">
                      {previous && <button type="button" onClick={() => pick(index - 1)}>← {labels[index - 1]} · {previous.online} 人</button>}
                      {following && <button type="button" onClick={() => pick(index + 1)}>{labels[index + 1]} · {following.online} 人 →</button>}
                    </div>
                  )}
                  <p>
                    {point.speech
                      ? (point.speech.method === "postlive"
                          ? "全程录音转写"
                          : point.speech.method === "vosk"
                            ? "本机转写"
                            : "手动讲解") +
                        " · " +
                        clock(point.speech.at) +
                        "　" +
                        point.speech.text
                      : "同期口播 · 前 90 秒无记录"}
                  </p>
                  {point.speech?.transcriptId && (
                    <button
                      className="post-link"
                      onClick={() => onEvidence?.(point.speech!.transcriptId!)}
                    >
                      回听同期口播
                    </button>
                  )}
                  <p>
                    {point.comment
                      ? "最近弹幕 · " +
                        clock(point.comment.at) +
                        "　" +
                        point.comment.text
                      : "同期弹幕 · 前后 60 秒无记录"}
                  </p>

                </div>
              </>
            )}
          </section>
          {!prioritizeComments && analysis?.(r)}
          <details className="panel review-fold">
            <summary><h2><RiChat3Line aria-hidden="true" />主播讲解 <small>{r.host.segments} 段</small><RiArrowDownSLine aria-hidden="true" /></h2></summary>
            {r.host.segments ? (
              <>
                <p>
                  共 {r.host.segments} 段 · 疑问或互动提示 {r.host.prompts} 段 ·
                  相邻原文重复 {r.host.repeats} 次
                </p>
                <small>依据问号和互动关键词统计，展示最近五段。</small>
                {r.host.latest.map((s, i) => (
                  <p key={i}>
                    <small>
                      {clock(s.at)} ·{" "}
                      {s.method === "postlive"
                        ? "全程录音转写"
                        : s.method === "vosk"
                          ? "本机转写"
                          : "手动记录"}
                    </small>
                    　{s.text}
                    {s.transcriptId && (
                      <button
                        className="post-link"
                        onClick={() => onEvidence?.(s.transcriptId!)}
                      >
                        回听口播
                      </button>
                    )}
                  </p>
                ))}
              </>
            ) : (
              <p>缺少讲解记录。下次可在直播页开启语音识别或手动记录。</p>
            )}
          </details>
          <details className="panel review-fold">
            <summary><h2><RiTimeLine aria-hidden="true" />环节表现 <small>{r.stages.length} 个环节</small><RiArrowDownSLine aria-hidden="true" /></h2></summary>
            {r.stages.length ? (
              <table>
                <thead>
                  <tr>
                    <th>已标记环节</th>
                    <th>采样点</th>
                    <th>平均在线</th>
                    <th>咨询</th>
                  </tr>
                </thead>
                <tbody>
                  {r.stages.map((s) => (
                    <tr key={s.stage}>
                      <td>{stages[s.stage][1]}</td>
                      <td>{s.samples}</td>
                      <td>{s.average ?? "—"}</td>
                      <td>{s.questions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>本场未切换环节。下场讲解前可在流程栏标记环节。</p>
            )}
            <small>
              按各环节内的在线样本取算术平均。缺少曝光、停留和订单数据。
            </small>
          </details>
        </div>
        <aside>
          <details className="panel review-fold" open={r.questions > 0}>
            <summary><h2><RiChat3Line aria-hidden="true" />观众在问什么 <small>{r.questions} 条咨询</small><RiArrowDownSLine aria-hidden="true" /></h2></summary>
            {!r.questions && <p>暂无咨询，普通互动 {r.comments} 条。</p>}
            {r.intents.map((i) => (
              <div key={i.name} className="demand">
                {i.name}
                <div>
                  <i
                    style={{
                      width: (i.count / r.intents[0].count) * 100 + "%",
                    }}
                  />
                </div>
                <b>{i.count}</b>
              </div>
            ))}
          </details>
          <section className="panel review-insight">
            <h2>
              <RiSparkling2Fill />
              下一场建议
            </h2>
            {hasPlanBasis ? <>
              <h3>{r.intents[0] ? r.intents[0].name + "答疑" : "下场讲解安排"}</h3>
              <ReviewChecklist plan={draft} />
              <small>依据本场记录 · 规则分析</small>
            </> : <p>本场暂无足够的咨询或环节记录可生成建议。</p>}
          </section>
          {unanswered > 0 && (
          <section className="panel">
            <h2>未标记已答咨询 · {unanswered}</h2>
            {r.pending.map((q, i) => (
              <p key={i}>
                <small>
                  {clock(q.at)} · {q.intent}
                </small>
                <br />
                {q.text}
              </p>
            ))}
            {unanswered > r.pending.length && (
              <small>按时间顺序显示前 {r.pending.length} 条</small>
            )}
          </section>
          )}
        </aside>
      </div>
    </div>
  );
}

export function FollowUp({
  draft,
  change,
  prepare,
  back,
  save,
  busy,
  saved,
  preview = false,
}: {
  draft: NextPlan;
  change: (next: NextPlan) => void;
  prepare?: () => void;
  back: () => void;
  save?: () => void;
  busy?: boolean;
  saved?: boolean;
  preview?: boolean;
}) {
  const { source } = draft;
  return (
    <div className="archive">
      <div className="heading">
        <h2>下一场策划</h2>
        <span>
          {modes[source.mode]} · {date(source.started)}
        </span>
        {((source.id && source.reviewable !== false) || preview) && (
          <Button className="ml-auto" variant="secondary" onClick={back}>
            回看复盘
          </Button>
        )}
        {!preview && (
          <>
            <Button disabled={busy || saved} variant="secondary" onClick={save}>
              {saved ? "计划已保存" : "保存计划"}
            </Button>
            <Button disabled={busy} onClick={prepare}>
              准备新场次
            </Button>
          </>
        )}
      </div>
      <div className="plan-grid">
        <section className="panel stack">
          <h2>
            <RiTimeLine />
            执行计划
          </h2>
          <label>
            直播主题
            <input
              disabled={busy}
              value={draft.title}
              maxLength={80}
              onChange={(e) => change({ ...draft, title: e.target.value })}
            />
          </label>
          {(
            [
              ["opening", "开场 · 0–3 分钟"],
              ["test", "重点验证 · 3–10 分钟"],
              ["check", "答疑准备与收尾"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              {label}
              <textarea
                rows={3}
                disabled={busy}
                value={draft[key]}
                maxLength={400}
                onChange={(e) => change({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
        </section>
        <aside>
          <section className="panel tint">
            <h2>{source.id || preview ? "参考场次" : "开播安排"}</h2>
            <h3>{source.title}</h3>
            {source.room && <p>房间 {source.room}</p>}
            {source.id || preview ? (
              <p>
                上场于 {time(source.started)}{" "}
                开播。单场数据不足以判断最佳开播时间。
              </p>
            ) : (
              <p>建议时间 · {date(source.started)}，请在开播前核对最新预报。</p>
            )}
          </section>
          <section className="panel">
            <h2>{preview ? "策划预览" : "场次准备"}</h2>
            {preview ? <p>此计划来自模拟场次，编辑内容只保留在当前预览。</p> : <p>
              准备新场次时会带入房间号和主题。保存后可在本工作区继续编辑，同房间、同主题开播后可在直播页展开计划。
            </p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
