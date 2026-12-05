import { useCallback, useEffect, useState } from "react";
import {
  RiFileTextLine,
  RiPlayCircleLine,
  RiMicLine,
  RiArrowDownSLine,
  RiRefreshLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { SessionTranscript } from "./session-transcript";
import { FullSessionAudio } from "./full-session-audio";
import type { NextPlan, Session } from "@/lib/workspace";
import {
  postApi,
  duration,
  statusLabels,
  matchLabels,
  completenessLabels,
  type AudioChunk,
  type Transcript,
  type QuestionMatch,
} from "@/lib/postlive";
type Job = {
  id: string;
  state: string;
  phase: string;
  config?: { model?: boolean };
  error?: string;
  progress: {
    processedMs?: number;
    questions?: number;
    modelCalls?: number;
    chapters?: number;
    totalChapters?: number;
    modelName?: string;
    usage?: { model?: string }[];
  };
  result?: Report;
  stale?: boolean;
};
type Finding = { text: string; evidence: string[]; focus?: string };
function reviewProvider(job: Job) {
  const name = job.result?.usage?.[0]?.model ?? job.progress?.usage?.[0]?.model ?? job.progress?.modelName;
  if (name?.startsWith("deepseek-")) return "DeepSeek";
  if (name?.startsWith("doubao-")) return "豆包";
  return "AI";
}
type Report = {
  usage?: { model?: string }[];
  needsRefresh?: boolean;
  simulated: boolean;
  missing: string[];
  metrics: {
    comments: number;
    questionUnits: number;
    questionGroups: number;
    manualAnswered: number;
    completeWindows: number;
    notObserved: number;
    questionComments: number;
    segments: number;
    audioMs: number;
    coverage: number | null;
    statuses: Record<string, number>;
    latencySamples: number;
    medianMs: number | null;
    p90Ms: number | null;
  };
  summary: {
    questionEvidence?: Record<
      string,
      { startMs: number; endMs: number; text: string }
    >;
    mode: string;
    highlights?: Finding[];
    traffic?: {
      samples: number;
      peak: { online: number; atMs: number };
      low: { online: number; atMs: number };
    } | null;
    overview: string;
    blocks: {
      startMs: number;
      endMs: number;
      text: string;
      evidence: string[];
    }[];
    chapters?: {
      startMs: number;
      endMs: number;
      overview: string;
      findings: Finding[];
    }[];
    recommendations: (string | Finding)[];
    limitations: string[];
  };
};
const complete = new Set([
  "completed",
  "partial",
  "failed",
  "cancelled",
  "timed_out",
  "unknown",
]);
export function PostliveReview({
  session,
  plan,
  onVersion,
  seek,
}: {
  session: Session;
  onVersion?: (version: string) => void;
  seek?: { session: string; id: string };
  plan: (p: NextPlan) => void;
}) {
  const [info, setInfo] = useState<{
    recordings: { id: string; state: string; last_seq: number | null; revision: number; asr_state: string; asr_live_state?: string | null }[];
    chunks: AudioChunk[];
    jobs: Job[];
    capabilities: { model: boolean; modelReason?: string | null };
  }>();
  const [jobId, chooseJob] = useState(""),
    [job, setJob] = useState<Job>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [min, setMin] = useState(0),
    [max, setMax] = useState(60);
  const [matches, setMatches] = useState<QuestionMatch[]>([]),
    [matchOffset, setMatchOffset] = useState(0),
    [nextMatch, setNextMatch] = useState<number | null>(null);
  const [tab, setTab] = useState("transcript");
  const [refreshCount, refreshTranscript] = useState(0);
  const [fix, setFix] = useState<QuestionMatch>(),
    [choices, setChoices] = useState<Transcript[]>([]),
    [checked, setChecked] = useState<string[]>([]);
  const [fixStatus, setFixStatus] = useState("unknown"),
    [fixCompleteness, setFixCompleteness] = useState("unknown");
  const [target, setTarget] = useState<{ time: number; end: number }>();
  useEffect(() => {
    if (job) onVersion?.(job.id + ":" + job.state + ":" + job.stale);
  }, [job?.id, job?.state, job?.stale, onVersion]);
  useEffect(() => {
    if (seek?.session === session.id) {
      void perform(async () => {
        await playEvidence(seek.id);
        document
          .getElementById("postlive-review")
          ?.scrollIntoView({ block: "start" });
      });
    }
  }, [seek]);
  const load = useCallback(async () => {
    const data = await postApi("/sessions/" + session.id);
    setInfo(data);
    if (!jobId && data.jobs[0]) chooseJob(data.jobs[0].id);
    if (jobId) setJob(await postApi("/jobs/" + jobId));
  }, [session.id, jobId]);
  useEffect(() => {
    let alive = true;
    void load().catch((e) => alive && setError(e.message));
    const timer = setInterval(() => {
      void load().catch((e) => alive && setError(e.message));
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [load]);
  const loadMatches = useCallback(async () => {
    if (!jobId) return;
    const data = await postApi(
      "/jobs/" + jobId + "/matches?offset=" + matchOffset,
    );
    setMatches(data.items);
    setNextMatch(data.nextOffset);
  }, [jobId, matchOffset]);
  useEffect(() => {
    void loadMatches().catch((e) => setError(e.message));
  }, [loadMatches, job?.state]);
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  function playAt(time: number, end: number) {
    setTarget({ time, end });
  }
  async function playEvidence(id: string) {
    const q = job?.result?.summary.questionEvidence?.[id];
    if (q) {
      playAt(q.startMs, q.endMs);
      return;
    }
    const s = await postApi("/transcripts/" + id);
    playAt(Number(s.start_ms), Number(s.end_ms));
  }
  async function startAnalysis(model: boolean) {
    await perform(async () => {
      const r = await postApi("/sessions/" + session.id + "/analyses", "POST", {
        request: crypto.randomUUID(),
        config: {
          minSeconds: min,
          maxSeconds: max,
          timeBasis: "collector_arrival",
          model,
        },
      });
      setJob(undefined);
      chooseJob(r.id);
      setMatchOffset(0);
      setMatches([]);
      setTab("summary");
    });
  }
  async function editMatch(row: QuestionMatch) {
    await perform(async () => {
      const data = await postApi("/matches/" + row.id + "/candidates");
      setChoices(data.items);
      setFix(row);
      setChecked(row.answer.evidence.map((x) => x.id));
      setFixStatus(row.answer.status);
      setFixCompleteness(row.answer.completeness);
    });
  }
  const report = job?.result,
    summary = report?.summary;
  const audioVersion = [info?.chunks.length, ...(info?.recordings ?? []).map(r => [r.id, r.state, r.last_seq].join(":"))].join("|");
  const textVersion = [refreshCount, job?.state, ...(info?.recordings ?? []).map(r => [r.revision, r.asr_state, r.asr_live_state].join(":"))].join("|");
  const running = job && !complete.has(job.state);
  const blocked =
    busy ||
    !!running ||
    !info?.recordings.length ||
    info.recordings.some((r) => r.state === "recording") ||
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    min < 0 ||
    max > 300 ||
    min >= max;
  function showEvidence(item: Finding) {
    return item.evidence.map((id, i) => {
      const question = summary?.questionEvidence?.[id];
      return question ? (
        <span key={id} className="post-evidence">
          「{question.text}」 · {duration(question.startMs)}
        </span>
      ) : (
        <button
          className="post-link"
          key={id}
          onClick={() => void perform(() => playEvidence(id))}
        >
          <RiPlayCircleLine size={16} aria-hidden="true" /> 回听依据
          {item.evidence.length > 1 ? " " + (i + 1) : ""}
        </button>
      );
    });
  }
  const hasRecording = Boolean(info?.recordings.length);
  const tabs = [
    { id: "transcript", label: "全程文字稿", available: true },
    { id: "summary", label: "整场总结", available: Boolean(summary) },
    { id: "matches", label: "弹幕与回答", available: Boolean(jobId && (matches.length || report?.metrics.questionUnits || matchOffset)) },
  ].filter((item) => item.available);
  const activeTab = tabs.some((item) => item.id === tab) ? tab : "transcript";
  const advice =
    summary?.recommendations.map((x) => (typeof x === "string" ? x : x.text)) ??
    [];
  return (
    <section
      id="postlive-review"
      className="panel post-review"
      aria-label="语音与弹幕复盘"
    >
      <div className="between">
        <div>
          <h2>
            <RiFileTextLine aria-hidden="true" />
            全程讲解与问答复盘
          </h2>
          <p>把观众的问题、主播实际口播和时间统一查看。</p>
        </div>
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void perform(async () => { await load(); refreshTranscript(n => n + 1); })}
        >
          刷新
        </Button>
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <div className="post-tabs" role="tablist" aria-label="复盘内容">
        {tabs.map(({ id, label }, index) => (
          <button key={id} type="button" role="tab" aria-selected={activeTab === id}
            tabIndex={activeTab === id ? 0 : -1} onClick={() => setTab(id)}
            onKeyDown={event => {
              const last = tabs.length - 1;
              let next: number;
              switch (event.key) {
                case "ArrowRight": next = (index + 1) % tabs.length; break;
                case "ArrowLeft": next = (index + last) % tabs.length; break;
                case "Home": next = 0; break;
                case "End": next = last; break;
                default: return;
              }
              event.preventDefault();
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
              setTab(tabs[next].id);
            }}>
            {label}
          </button>
        ))}
      </div>
      {hasRecording && (
        <FullSessionAudio sessionId={session.id} refreshKey={audioVersion} seek={target} />
      )}
      {activeTab === "transcript" && (
        <SessionTranscript session={session} chunks={info?.chunks} version={textVersion}
          onPlayback={playAt} onEdited={load} />
      )}
      {!info && !error && <p role="status">正在读取录音与复盘报告…</p>}
      {info && !hasRecording && (
        <div className="review-recording-empty">
          <RiMicLine aria-hidden="true" />
          <div>
            <h3>本场没有保存录音</h3>
            <p>弹幕已按时间保存在全程文字稿；要记录主播原话，请在开播后开启录音</p>
            <details className="review-fold review-recording-guide">
              <summary>查看录音设置指南 <RiArrowDownSLine aria-hidden="true" /></summary>
              <ol>
                <li>进入直播工作台，先开始场次记录。</li>
                <li>在「全程录音」选择输入来源，点击「开始全程录音」。录制直播标签页时勾选「共享标签页音频」。</li>
                <li>结束前停止录音并等待上传。</li>
              </ol>
            </details>
          </div>
        </div>
      )}
      {hasRecording && (
        <>
          <div className="review-analysis-actions">
            <Button variant="secondary" disabled={blocked} onClick={() => void startAnalysis(false)}>
              转写与规则复盘
            </Button>
            <Button disabled={blocked || !info?.capabilities.model} onClick={() => void startAnalysis(true)}>
              用 DeepSeek 生成 AI 复盘
            </Button>
          </div>
          <small className="post-note">
            {info?.capabilities.model
              ? "DeepSeek 会分析本场转写、提问和流量统计，按项目账号计费。已有文字稿会自动复用。"
              : info?.capabilities.modelReason?.replace("豆包复盘", "AI 复盘")}
          </small>
          <details className="review-fold review-analysis-settings">
            <summary>高级设置 · 弹幕后寻找窗口 <RiArrowDownSLine aria-hidden="true" /></summary>
            <div className="review-analysis-actions">
              <label>
                开始寻找（秒）
                <input type="number" min={0} max={299} value={min} onChange={(e) => setMin(Number(e.target.value))} />
              </label>
              <label>
                结束寻找（秒）
                <input type="number" min={1} max={300} value={max} onChange={(e) => setMax(Number(e.target.value))} />
              </label>
            </div>
            {(!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max > 300 || min >= max) && (
              <p role="status">请输入 0 到 300 之间的整数，结束时间需晚于开始时间。</p>
            )}
          </details>
        </>
      )}
      {info?.recordings
        .filter((r) => r.state === "recording")
        .map((r) => (
          <div className="notice" key={r.id}>
            录音清单尚未完成。请先在录音设备停止并上传。
            {session.ended &&
              Date.now() - Date.parse(session.ended) > 60000 && (
                <Button
                  size="small"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const seq = Math.max(
                        -1,
                        ...info.chunks
                          .filter((c) => c.recording_id === r.id)
                          .map((c) => c.seq),
                      );
                      await postApi(
                        "/recordings/" + r.id + "/finalize",
                        "POST",
                        { lastSeq: seq },
                      );
                      await load();
                    })
                  }
                >
                  原设备已停止：归档已收片段
                </Button>
              )}
          </div>
        ))}
      {!!info?.jobs.length && (
        <label className="post-version">
          报告版本
          <select
            value={jobId}
            onChange={(e) => {
              chooseJob(e.target.value);
              setMatchOffset(0);
              setMatches([]);
              setJob(undefined);
            }}
          >
            {info.jobs.map((j) => (
              <option value={j.id} key={j.id}>
                {new Date(
                  (j as Job & { created_at: string }).created_at,
                ).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}{" "}
                · {j.config?.model ? reviewProvider(j) + " 任务" : "规则复盘"} ·{" "}
                {statusLabels[j.state] ?? j.state}
              </option>
            ))}
          </select>
        </label>
      )}
      {job && (
        <div className="post-progress" role="status">
          <strong>
            {statusLabels[job.state] ?? job.state}
            {job.state !== job.phase
              ? " · " + (statusLabels[job.phase] ?? job.phase)
              : ""}
          </strong>
          <span>
            {job.progress.processedMs != null
              ? "已处理音频 " + duration(job.progress.processedMs)
              : "等待音频处理"}
            {job.progress.questions != null
              ? " · " + job.progress.questions + " 个问题"
              : ""}
          </span>
          {job.config?.model && (job.progress.modelCalls ?? 0) > 0 && (
            <span>
              {reviewProvider(job)} 已请求 {job.progress.modelCalls} 次
              {job.progress.totalChapters
                ? " · 已分析 " +
                  job.progress.chapters +
                  "/" +
                  job.progress.totalChapters +
                  " 段"
                : ""}
            </span>
          )}
          {running && (
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                void perform(async () => {
                  await postApi("/jobs/" + job.id, "DELETE");
                  await load();
                })
              }
            >
              取消任务
            </Button>
          )}
          {job.error && <p role="alert">{job.error}</p>}
        </div>
      )}
      {(job?.stale || report?.needsRefresh) && (
        <p className="notice" role="status">
          本场转写、账号身份或问答关联已更新。重新生成复盘后可查看最新统计。
        </p>
      )}
      {report && (
        <>
          {report.simulated && (
            <p className="notice">本报告来自模拟场次，与真实直播统计分开。</p>
          )}
          {report.missing.map((x) => (
            <p key={x} className="notice">
              {x}
            </p>
          ))}
          <div className="post-metrics">
            {[
              [
                "音频覆盖",
                report.metrics.coverage === null
                  ? "—"
                  : (report.metrics.coverage * 100).toFixed(1) + "%",
              ],
              ["采集弹幕", report.metrics.comments],
              ["问题单位", report.metrics.questionUnits],
              ["转写片段", report.metrics.segments],
              ["待判断", report.metrics.statuses.unknown ?? 0],
              ["问题弹幕", report.metrics.questionComments],
              ["直接回应", report.metrics.statuses.direct ?? 0],
              ["可能回应", report.metrics.statuses.possible ?? 0],
              [
                "回应中位数",
                report.metrics.medianMs === null
                  ? "—"
                  : (report.metrics.medianMs / 1000).toFixed(1) + "秒",
              ],
              [
                "回应 P90",
                report.metrics.p90Ms === null
                  ? "—"
                  : (report.metrics.p90Ms / 1000).toFixed(1) + "秒",
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </>
      )}
      {report && (
        <small>
          回答延迟使用 {report.metrics.latencySamples}{" "}
          个可比较样本；原始问题弹幕与拆分后的问题单位分别统计。观察窗完整{" "}
          {report.metrics.completeWindows} 个，窗口内未见回应{" "}
          {report.metrics.notObserved} 个。
        </small>
      )}
      {activeTab === "summary" && (
        <section role="tabpanel" aria-label="整场总结" className="post-content">
          {!summary ? (
            <p className="empty">
              完成全程转写后，在这里查看内容整理、问答情况与下一场建议。
            </p>
          ) : (
            <>
              <div className="post-overview">
                <small>
                  {summary.mode === "model"
                    ? (job ? reviewProvider(job) : "AI") + " 复盘 · 请结合原文核对"
                    : "规则复盘与原文摘录"}
                </small>
                <h3>
                  {summary.mode === "model" ? "本场经营复盘" : "本场讲了什么"}
                </h3>
                <p>{summary.overview}</p>
              </div>
              {summary.traffic && (
                <p className="post-note">
                  在线人数共采样 {summary.traffic.samples} 次，最高{" "}
                  {summary.traffic.peak.online} 人（
                  {duration(summary.traffic.peak.atMs)}），最低{" "}
                  {summary.traffic.low.online} 人（
                  {duration(summary.traffic.low.atMs)}）。
                </p>
              )}
              {!!summary.highlights?.length && (
                <section className="post-chapter">
                  <h3>全场重点</h3>
                  {summary.highlights.map((item, i) => (
                    <p key={i}>
                      {item.focus && (
                        <strong className="post-badge">{item.focus}</strong>
                      )}{" "}
                      {item.text} {showEvidence(item)}
                    </p>
                  ))}
                </section>
              )}
              {(summary.chapters ?? summary.blocks).map((b, i) => (
                <article className="post-chapter" key={i}>
                  <h3>
                    {duration(b.startMs)}～{duration(b.endMs)}
                  </h3>
                  {"overview" in b && b.overview === summary.overview ? null : (
                    <p>{"overview" in b ? b.overview : b.text}</p>
                  )}
                  {"findings" in b ? (
                    b.findings.map((f, j) => (
                      <p key={j}>
                        {f.focus && (
                          <strong className="post-badge">{f.focus}</strong>
                        )}{" "}
                        {f.text} {showEvidence(f)}
                      </p>
                    ))
                  ) : (
                    <button
                      className="post-link"
                      onClick={() =>
                        void perform(() => playEvidence(b.evidence[0]))
                      }
                    >
                      回听片段
                    </button>
                  )}
                </article>
              ))}
              <h3>下一场可以调整什么</h3>
              <ul>
                {summary.recommendations.map((a, i) => (
                  <li key={i}>
                    {typeof a === "string" ? (
                      a
                    ) : (
                      <>
                        {a.text} {showEvidence(a)}
                      </>
                    )}
                  </li>
                ))}
                {!advice.length && (
                  <li>本场缺少可核实的调整建议，请先核对文字稿和弹幕。</li>
                )}
              </ul>
              <Button
                size="small"
                disabled={
                  job?.state !== "completed" && job?.state !== "partial"
                }
                onClick={() =>
                  plan({
                    source: session,
                    title: session.title.slice(0, 50) + " · 复盘改进",
                    opening: "围绕上场最关心的问题做开场说明。",
                    test: (advice[0] ?? "比较同类问题的回应完整度。").slice(
                      0,
                      400,
                    ),
                    check: (
                      advice[1] ?? "开播前检查录音与弹幕采集状态。"
                    ).slice(0, 400),
                    reportId: jobId,
                  } as NextPlan & { reportId: string })
                }
              >
                带入下一场策划
              </Button>
              {summary.limitations.map((x) => (
                <small className="post-note" key={x}>
                  {x}
                </small>
              ))}
            </>
          )}
        </section>
      )}
      {activeTab === "matches" && (
        <section role="tabpanel" aria-label="弹幕与回答" className="post-content">
          <small>
            人工已答、AI
            建议和实际口播关联分别记录。录音不完整时不会据此断言主播没答。
          </small>
          {!matches.length && (
            <p className="empty">
              完成分析后显示弹幕与回答。没有识别到问题的场次仍可查看全程稿。
            </p>
          )}
          {matches.map((row) => (
            <article className="post-match post-match-pair" key={row.id}>
              <div className="post-match-question">
                <div className="row">
                  <span className="post-badge">观众弹幕</span>
                  <time>{duration(row.question.atMs)}</time>
                  <span className="post-badge">{matchLabels[row.answer.status]}</span>
                </div>
                <p><strong>{row.question.text}</strong></p>
              </div>
              <small>
                {completenessLabels[row.answer.completeness]} ·{" "}
                {row.answer.method === "human"
                  ? "人工核对"
                  : row.answer.method === "model"
                    ? "AI 推断"
                    : "规则候选"}{" "}
                ·{" "}
                {row.question.manualAnswered ? "主播曾标记已答" : "未标记已答"}
              </small>
              {row.answer.evidence.map((e) => (
                <blockquote key={e.id} className="post-match-reply">
                  <div className="row">
                    <span className="post-badge">主播口播</span>
                    <time>{duration(e.startMs)}–{duration(e.endMs)}</time>
                    <button
                      className="post-link"
                      onClick={() => playAt(e.startMs, e.endMs)}
                    >
                      <RiPlayCircleLine size={16} aria-hidden="true" /> 回听
                    </button>
                  </div>
                  <p>{e.quote}</p>
                </blockquote>
              ))}
              <p>
                {row.answer.reason}
                {row.answer.latencyMs !== null
                  ? " · 约 " +
                    (row.answer.latencyMs / 1000).toFixed(1) +
                    " 秒后开始回应"
                  : ""}
              </p>
              <button className="post-link" onClick={() => void editMatch(row)}>
                核对或更改关联
              </button>
              {fix?.id === row.id && (
                <div className="post-fix">
                  <label>
                    关联结论
                    <select
                      value={fixStatus}
                      onChange={(e) => setFixStatus(e.target.value)}
                    >
                      {Object.entries(matchLabels).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    回应完整度
                    <select
                      value={fixCompleteness}
                      onChange={(e) => setFixCompleteness(e.target.value)}
                    >
                      {Object.entries(completenessLabels).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <fieldset>
                    <legend>选择对应口播（最多六段）</legend>
                    {choices.map((s) => (
                      <label key={s.id}>
                        <input
                          type="checkbox"
                          checked={checked.includes(s.id)}
                          disabled={
                            !checked.includes(s.id) && checked.length >= 6
                          }
                          onChange={(e) =>
                            setChecked(
                              e.target.checked
                                ? [...checked, s.id]
                                : checked.filter((x) => x !== s.id),
                            )
                          }
                        />
                        {duration(s.start_ms)} · {s.text}
                      </label>
                    ))}
                  </fieldset>
                  <div className="row">
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          await postApi("/matches/" + row.id, "PATCH", {
                            revision: row.revision,
                            status: fixStatus,
                            completeness: fixCompleteness,
                            segmentIds: checked,
                          });
                          setFix(undefined);
                          await loadMatches();
                          await load();
                        })
                      }
                    >
                      保存核对
                    </Button>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => setFix(undefined)}
                    >
                      取消
                    </Button>
                  </div>
                </div>
              )}
            </article>
          ))}
          <div className="row">
            <Button
              size="small"
              variant="secondary"
              disabled={!matchOffset}
              onClick={() => setMatchOffset(Math.max(0, matchOffset - 50))}
            >
              上一页
            </Button>
            <span>第 {Math.floor(matchOffset / 50) + 1} 页</span>
            <Button
              size="small"
              variant="secondary"
              disabled={nextMatch === null}
              onClick={() => setMatchOffset(nextMatch!)}
            >
              下一页
            </Button>
          </div>
        </section>
      )}
    </section>
  );
}
