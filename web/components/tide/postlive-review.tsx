import { useReviewRead, updating, processing } from "./use-review-read";
import { useEffect, useRef, useState } from "react";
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
import { AudienceRecap, type AudienceRecapData } from "./audience-recap";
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
const interactionLabels: Record<string,string> = {
  solved:"已明确解答", partial:"只答了一部分", clarify:"追问确认", repeat:"复述问题",
  deferred:"待核实", related:"相关讲解", none:"未见口播", unknown:"无法判断",
};
type Report = {
  participation?: {
    roles:Record<string,string>; publicCount:number; assistantCount:number; suspectedCount:number;
    replies:{to:string;atMs:number;text:string}[];
  };
  usage?: { model?: string; inputCharacters?:number; inputTokens?:number }[];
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
  audience,
  plan,
  onVersion,
  seek,
}: {
  session: Session;
  audience?: AudienceRecapData & {samples?: number; host?: {segments: number}};
  onVersion?: (version: string) => void;
  seek?: { session: string; id: string };
  plan: (p: NextPlan) => void;
}) {
  type ReviewInfo = {
    recordings: { id: string; state: string; last_seq: number | null; revision: number; asr_state: string; asr_live_state?: string | null }[];
    chunks: AudioChunk[];
    jobs: Job[];
    capabilities: { model: boolean; modelReason?: string | null };
  };
  const [listGeneration, setListGeneration] = useState(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const sessionRead = useReviewRead<ReviewInfo>("/sessions/" + session.id, "场次资料", updating, listGeneration);
  const info = sessionRead.data;
  // The server orders this session's jobs by creation time, newest first.
  const jobId = info?.jobs[0]?.id ?? "";
  const reloadList = sessionRead.reload;
  useEffect(() => {
    const resume = () => { if (!document.hidden) void reloadList(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    let bus: BroadcastChannel | undefined;
    try {
      bus = new BroadcastChannel("tide-postlive-latest");
      bus.onmessage = e => {
        if (e.data === session.id) setListGeneration(n => n + 1);
      };
    } catch { /* Focus and explicit refresh also revalidate the list. */ }
    channel.current = bus ?? null;
    return () => {
      channel.current = null;
      bus?.close();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [session.id, reloadList]);
  const jobRead = useReviewRead<Job>(jobId ? "/jobs/" + jobId : "", "复盘报告", processing);
  const job = jobRead.data;
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [min, setMin] = useState(0),
    [max, setMax] = useState(60);
  const [matchPage, setMatchPage] = useState({ jobId: "", offset: 0 });
  const matchOffset = matchPage.jobId === jobId ? matchPage.offset : 0;
  const setMatchOffset = (offset: number) => setMatchPage({ jobId, offset });
  const matchRead = useReviewRead<{ items: QuestionMatch[]; nextOffset: number | null }>(
    job?.result ? "/jobs/" + jobId + "/matches?offset=" + matchOffset : "", "问答明细"
  );
  const matches = matchRead.data?.items ?? [];
  const nextMatch = matchRead.data?.nextOffset ?? null;
  const loadMatches = matchRead.reload;
  const notice = [sessionRead, jobRead, matchRead].find(r => r.error);
  const [tab, setTab] = useState("");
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
  async function load() {
    await Promise.all([sessionRead.reload(), jobRead.reload()]);
  }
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
      await postApi("/sessions/" + session.id + "/analyses", "POST", {
        request: crypto.randomUUID(),
        config: {
          minSeconds: min,
          maxSeconds: max,
          timeBasis: "collector_arrival",
          model,
        },
      });
      setListGeneration(n => n + 1);
      channel.current?.postMessage(session.id);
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
    !!info?.jobs.some(processing) ||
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
          {id.startsWith("chat:")?"公屏记录 ":""}「{question.text}」 · {duration(question.startMs)}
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
  const audienceFirst = !!info && !!audience && !info.chunks.length && !info.jobs.length &&
    !info.recordings.some(r => r.state === "recording" || (r.last_seq != null && r.last_seq >= 0));
  const emptyCapture = audienceFirst && !audience?.comments &&
    audience?.samples === 0 && audience?.host?.segments === 0;
  const tabs = [
    { id: "audience", label: "弹幕分析", available: audienceFirst },
    { id: "transcript", label: audienceFirst ? "按时间看原文" : "全程文字稿", available: true },
    { id: "summary", label: "整场总结", available: Boolean(summary) },
    { id: "matches", label: "弹幕与回答", available: Boolean(jobId && (matches.length || report?.metrics.questionUnits || matchOffset)) },
  ].filter((item) => item.available);
  const activeTab = !tab && summary ? "summary" :
    tabs.some((item) => item.id === tab) ? tab : tabs[0].id;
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
            {emptyCapture ? "本场暂无可复盘内容" : audienceFirst ? "观众弹幕复盘" : "全程讲解与问答复盘"}
          </h2>
          <p>{emptyCapture ? "没有收到弹幕、在线人数或主播讲解，也没有可用录音。下次开播请先确认房间已开播、采集助手已收到数据，再检查录音状态。" : audienceFirst ? "本场按已采集的观众弹幕梳理关注点，保留提问原话与时间。" : "把观众的问题、主播实际口播和时间统一查看。"}</p>
        </div>
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void perform(async () => { await Promise.all([load(), loadMatches()]); refreshTranscript(n => n + 1); })}
        >
          刷新
        </Button>
      </div>
      {notice?.error && (
        <p className={notice.retrying ? "post-muted" : "notice"} role={notice.retrying ? "status" : "alert"}>
          {notice.error}{notice.data ? " 已保留上次读取的内容。" : ""}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!emptyCapture && <div className="post-tabs" role="tablist" aria-label="复盘内容">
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
      </div>}
      {!emptyCapture && activeTab === "audience" && audience && <AudienceRecap data={audience} />}
      {hasRecording && !audienceFirst && (
        <FullSessionAudio sessionId={session.id} refreshKey={audioVersion} seek={target} />
      )}
      {!emptyCapture && activeTab === "transcript" && (
        <SessionTranscript reviewRoles={report?.participation?.roles} session={session} chunks={info?.chunks} version={textVersion}
          onPlayback={playAt} onEdited={load} />
      )}
      {!info && !error && !notice && <p role="status">正在读取录音与复盘报告…</p>}
      {info && (!hasRecording || audienceFirst) && (
        <details className="review-fold review-recording-guide">
          <summary><RiMicLine aria-hidden="true" /> 本场未保存可用录音 · 查看录音指南 <RiArrowDownSLine aria-hidden="true" /></summary>
          <ol>
            <li>进入AI直播助手，先开始场次记录。</li>
            <li>在录音设置中选择输入来源。录制直播标签页时勾选「共享标签页音频」。</li>
            <li>结束前停止录音并等待上传。</li>
          </ol>
        </details>
      )}
      {hasRecording && !audienceFirst && (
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
              [report.participation?"观众弹幕":"采集弹幕", report.metrics.comments],
              ["问题单位", report.metrics.questionUnits],
              ["转写片段", report.metrics.segments],
              ["待判断", report.metrics.statuses.unknown ?? 0],
              ["问题弹幕", report.metrics.questionComments],
              [report.participation && report.summary.mode==="model"?"明确解答":"直接回应", report.metrics.statuses.direct ?? 0],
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
                  <span className="post-badge">{interactionLabels[row.answer.interaction??""] ?? matchLabels[row.answer.status]}</span>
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
              {report?.participation?.replies.filter(r => r.to === "q:"+row.event_seq+":"+row.question_index).map(r=>(
                <blockquote className="post-match-reply" key={r.to+"-"+r.atMs}>
                  <span className="post-badge">副播公屏回复</span> <time>{duration(r.atMs)}</time>
                  <p>{r.text}</p>
                </blockquote>
              ))}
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
