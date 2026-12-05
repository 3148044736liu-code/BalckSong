import { useReviewRead, updating, processing } from "./use-review-read";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  RiFileTextLine,
  RiPlayCircleLine,
  RiRefreshLine,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { NextPlan, Session } from "@/lib/workspace";
import {
  postApi,
  postBase,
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
  plan,
  onVersion,
  seek,
}: {
  session: Session;
  onVersion?: (version: string) => void;
  seek?: { session: string; id: string };
  plan: (p: NextPlan) => void;
}) {
  type ReviewInfo = {
    recordings: { id: string; state: string; last_seq: number | null }[];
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
  const [transcripts, setTranscripts] = useState<Transcript[]>([]),
    [textOffset, setTextOffset] = useState(0),
    [nextText, setNextText] = useState<number | null>(null);
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState("");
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
  const [tab, setTab] = useState("summary"),
    [editing, setEditing] = useState<Transcript>(),
    [editedText, editText] = useState("");
  const [fix, setFix] = useState<QuestionMatch>(),
    [choices, setChoices] = useState<Transcript[]>([]),
    [checked, setChecked] = useState<string[]>([]);
  const [fixStatus, setFixStatus] = useState("unknown"),
    [fixCompleteness, setFixCompleteness] = useState("unknown");
  const [target, setTarget] = useState<{ time: number; end: number }>(),
    [audioIndex, setAudioIndex] = useState(-1);
  const player = useRef<HTMLAudioElement>(null);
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
  const loadText = useCallback(async () => {
    const data = await postApi(
      "/sessions/" +
        session.id +
        "/transcripts?offset=" +
        textOffset +
        "&q=" +
        encodeURIComponent(query),
    );
    setTranscripts(
      data.items.map((x: Transcript) => ({
        ...x,
        start_ms: Number(x.start_ms),
        end_ms: Number(x.end_ms),
      })),
    );
    setNextText(data.nextOffset);
  }, [session.id, textOffset, query]);
  useEffect(() => {
    void loadText().catch((e) => setError(e.message));
  }, [loadText, job?.state]);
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
    const chunks = info?.chunks ?? [],
      index = chunks.findIndex(
        (c) =>
          Number(c.start_ms) + c.samples / 16 > time &&
          Number(c.start_ms) < end,
      );
    if (index < 0) {
      setError("这段原音频缺失或已不可用");
      return;
    }
    setTarget({ time, end });
    setAudioIndex(index);
    if (index === audioIndex && player.current) {
      player.current.currentTime = Math.max(
        0,
        (time - Number(chunks[index].start_ms)) / 1000,
      );
      void player.current.play().catch(() => setError("请点击播放器播放按钮"));
    }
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
    summary = report?.summary,
    chunk = info?.chunks[audioIndex];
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
          onClick={() => void perform(async () => { await Promise.all([load(), loadMatches(), loadText()]); })}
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
      <div className="post-controls">
        <label>
          弹幕后开始寻找（秒）
          <input
            type="number"
            min={0}
            max={299}
            value={min}
            onChange={(e) => setMin(Number(e.target.value))}
          />
        </label>
        <label>
          弹幕后结束寻找（秒）
          <input
            type="number"
            min={1}
            max={300}
            value={max}
            onChange={(e) => setMax(Number(e.target.value))}
          />
        </label>
        <Button
          variant="secondary"
          disabled={blocked}
          onClick={() => void startAnalysis(false)}
        >
          转写与规则复盘
        </Button>
        <Button
          disabled={blocked || !info?.capabilities.model}
          onClick={() => void startAnalysis(true)}
        >
          用 DeepSeek 生成 AI 复盘
        </Button>
      </div>
      <small className="post-note">
        {info?.capabilities.model
          ? "AI 复盘会将本场转写、提问和流量统计交给 DeepSeek 分析，按项目账号计费。已有文字稿会自动复用。"
          : (info?.capabilities.modelReason?.replace("豆包复盘", "AI 复盘") ??
            "正在检查本工作区的 AI 复盘权限…")}
      </small>
      {info && !info.recordings.length && (
        <p className="notice">
          本场没有保存录音。下次开播后点击「开始全程录音」，已有弹幕统计仍可在下方查看。
        </p>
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
          原文或人工关联已更新，此报告保留旧版统计。重新生成后会使用最新校对内容。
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
          {report.participation && (
            <div className="post-note">
              公屏共 {report.participation.publicCount} 条 · 观众 {report.metrics.comments} 条 · 副播 {report.participation.assistantCount} 条
              {report.participation.suspectedCount>0 && <> · 疑似副播 {report.participation.suspectedCount} 条</>}
              {report.participation.publicCount>report.metrics.comments+report.participation.assistantCount+report.participation.suspectedCount &&
                <> · 其他工作人员 {report.participation.publicCount-report.metrics.comments-report.participation.assistantCount-report.participation.suspectedCount} 条</>}
              <br/>仅统计观众提问。公屏回复、复述和追问不计作主播已明确解答。
              {!!report.usage?.length && report.usage.every(u=>typeof u.inputCharacters==="number") &&
                <small> 模型输入共 {report.usage.reduce((sum,u)=>sum+(u.inputCharacters??0),0).toLocaleString("zh-CN")} 字符（含指令）。</small>}
            </div>
          )}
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
      {report && (
        <small>
          回答延迟使用 {report.metrics.latencySamples}{" "}
          个可比较样本；原始问题弹幕与拆分后的问题单位分别统计。观察窗完整{" "}
          {report.metrics.completeWindows} 个，窗口内未见回应{" "}
          {report.metrics.notObserved} 个。
        </small>
      )}
      <div className="post-tabs" role="tablist" aria-label="复盘内容">
        {[
          ["summary", "整场总结"],
          ["transcript", "全程文字稿"],
          ["matches", "弹幕与回答"],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {target && chunk && (
        <div className="post-player">
          <strong>
            回听 {duration(target.time)}～{duration(target.end)}
          </strong>
          <audio
            ref={player}
            controls
            preload="metadata"
            src={
              postBase +
              "/recordings/" +
              chunk.recording_id +
              "/chunks/" +
              chunk.seq +
              "/audio"
            }
            onLoadedMetadata={() => {
              if (player.current) {
                player.current.currentTime = Math.max(
                  0,
                  (target.time - Number(chunk.start_ms)) / 1000,
                );
                void player.current.play().catch(() => {});
              }
            }}
            onTimeUpdate={() => {
              if (
                player.current &&
                Number(chunk.start_ms) + player.current.currentTime * 1000 >=
                  target.end
              )
                player.current.pause();
            }}
            onEnded={() => {
              const next = info?.chunks[audioIndex + 1];
              if (next && Number(next.start_ms) < target.end)
                setAudioIndex(audioIndex + 1);
            }}
            onError={() => setError("音频无法播放，请刷新或核对录音文件")}
          />
        </div>
      )}
      {tab === "summary" && (
        <div role="tabpanel" className="post-content">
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
        </div>
      )}
      {tab === "transcript" && (
        <div role="tabpanel" className="post-content">
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              setTextOffset(0);
              setQuery(search);
            }}
          >
            <label>
              搜索全场文字
              <input
                value={search}
                maxLength={100}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="输入关键词"
              />
            </label>
            <Button size="small" type="submit">
              搜索
            </Button>
          </form>
          {!transcripts.length && (
            <p className="empty">尚无转写结果，或没有匹配的文字。</p>
          )}
          {transcripts.map((s) => (
            <article className="post-transcript" key={s.id}>
              <div className="row">
                <button
                  className="post-link"
                  onClick={() => playAt(s.start_ms, s.end_ms)}
                >
                  <RiPlayCircleLine aria-hidden="true" />
                  {duration(s.start_ms)}～{duration(s.end_ms)}
                </button>
                <small>
                  {s.quality.unclear
                    ? "识别不清，请回听"
                    : s.quality.edited
                      ? "已人工校对"
                      : "自动转写 · 时间为估计"}
                </small>
              </div>
              {editing?.id === s.id ? (
                <>
                  <textarea
                    aria-label="校对转写"
                    value={editedText}
                    maxLength={3000}
                    onChange={(e) => editText(e.target.value)}
                  />
                  <div className="row">
                    <Button
                      size="small"
                      disabled={busy || !editedText.trim()}
                      onClick={() =>
                        void perform(async () => {
                          await postApi("/transcripts/" + s.id, "PATCH", {
                            text: editedText,
                            revision: s.revision,
                          });
                          setEditing(undefined);
                          await loadText();
                          await load();
                        })
                      }
                    >
                      保存校对
                    </Button>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => setEditing(undefined)}
                    >
                      取消
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p>{s.text}</p>
                  <button
                    className="post-link"
                    onClick={() => {
                      setEditing(s);
                      editText(s.text);
                    }}
                  >
                    校对文字
                  </button>
                </>
              )}
            </article>
          ))}
          <div className="row">
            <Button
              size="small"
              variant="secondary"
              disabled={!textOffset}
              onClick={() => setTextOffset(Math.max(0, textOffset - 100))}
            >
              上一页
            </Button>
            <span>第 {Math.floor(textOffset / 100) + 1} 页</span>
            <Button
              size="small"
              variant="secondary"
              disabled={nextText === null}
              onClick={() => setTextOffset(nextText!)}
            >
              下一页
            </Button>
          </div>
        </div>
      )}
      {tab === "matches" && (
        <div role="tabpanel" className="post-content">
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
            <article className="post-match" key={row.id}>
              <div className="row">
                <time>{duration(row.question.atMs)}</time>
                <strong>{row.question.text}</strong>
                <span className="post-badge">
                  {interactionLabels[row.answer.interaction??""] ?? matchLabels[row.answer.status]}
                </span>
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
                <blockquote key={e.id}>
                  <p>{e.quote}</p>
                  <button
                    className="post-link"
                    onClick={() => playAt(e.startMs, e.endMs)}
                  >
                    回听 {duration(e.startMs)}
                  </button>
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
        </div>
      )}
    </section>
  );
}
