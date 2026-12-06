import { reviewEvents } from "./review-events.ts";
import {
  timelineRows,
  chaptersFor,
  timelineInstruction,
  readChapter,
} from "./timeline-review.ts";
import { db } from "../workspace.ts";
import { runQuestions } from "../library-qa.ts";
import { runDrafts } from "../library-drafts.ts";
import { chunkPath, dataRoot } from "./http.ts";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import {
  ensure,
  digest,
  manifest,
  union,
  covered,
  questions,
  rulesMatch,
  stats,
  extractSummary,
  policy,
  type Segment,
  type Match,
  type Question,
} from "./domain.ts";
import { completeReviewJSON, reviewModel } from "./review-model.ts";
import { synthesisInstruction, validateSummary } from "./model.ts";
const terminal = [
  "completed",
  "partial",
  "failed",
  "cancelled",
  "timed_out",
  "unknown",
];
function stableUUID(value: unknown) {
  const h = digest(value).slice(0, 32);
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    h.slice(12, 16),
    h.slice(16, 20),
    h.slice(20),
  ].join("-");
}
export async function transcribe(
  chunks: any[],
  signal: AbortSignal,
  onProgress: (n: number) => void,
) {
  ensure(
    process.env.TIDE_ASR_PYTHON && process.env.TIDE_ASR_MODEL,
    "ASR_CONFIG",
    "服务端转写模型尚未配置",
    503,
  );
  const asrEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        name.startsWith("TIDE_ASR_") ||
        [
          "PATH",
          "LANG",
          "LC_ALL",
          "HOME",
          "TIDE_POSTLIVE_DATA",
          "OMP_NUM_THREADS",
          "OPENBLAS_NUM_THREADS",
        ].includes(name),
    ),
  );
  const child = spawn(
    process.env.TIDE_ASR_PYTHON,
    [
      fileURLToPath(
        new URL("../../services/postlive-worker/asr.py", import.meta.url),
      ),
    ],
    {
      env: { ...asrEnv, HF_HUB_DISABLE_IMPLICIT_TOKEN: "1" },
      stdio: ["pipe", "pipe", "pipe"],
      signal,
    },
  );
  const rows: any[] = [];
  let complete = false,
    total = 0;
  const lines = createInterface({ input: child.stdout });
  let parseError: Error | undefined;
  lines.on("line", (line) => {
    try {
      total += line.length;
      ensure(total <= 32 * 1024 * 1024, "ASR_SIZE", "转写结果超过限制");
      const x = JSON.parse(line);
      if (x.type === "segment") {
        ensure(rows.length < 50000, "ASR_SIZE", "转写段数超过限制");
        rows.push(x);
      }
      if (x.type === "progress") onProgress(x.processedMs);
      if (x.type === "complete") complete = true;
      if (x.type === "error") throw Error("asr_" + x.code);
    } catch (e) {
      parseError = e as Error;
      child.kill("SIGTERM");
    }
  });
  child.stderr.resume();
  const finished = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 && complete && !parseError
        ? resolve()
        : reject(parseError ?? Error("asr_failed")),
    );
  });
  child.stdin.on("error", () => {});
  child.stdin.end(
    JSON.stringify({ chunks, language: process.env.TIDE_ASR_LANGUAGE ?? "zh" }),
  );
  await finished;
  return rows;
}
type Adapters = {
  transcribe?: typeof transcribe;
  complete?: typeof completeReviewJSON;
};
export async function step(adapters: Adapters = {}) {
  // A lost network request may have been charged. Never silently replay it.
  await db.query(
    "UPDATE post_jobs SET state=CASE WHEN cancel_requested THEN 'cancelled' WHEN coalesce((progress->>'modelCalls')::integer,0)>0 OR coalesce((progress->>'inFlight')::boolean,false) THEN 'unknown' ELSE 'queued' END,error=CASE WHEN coalesce((progress->>'modelCalls')::integer,0)>0 OR coalesce((progress->>'inFlight')::boolean,false) THEN '模型结果未知，需核对后再提交' ELSE error END,lease_id=NULL,lease_until=NULL WHERE state='running' AND lease_until<now()",
  );
  const lease = randomUUID();
  const job = (
    await db.query(
      "WITH pick AS (SELECT id FROM post_jobs WHERE state='queued' AND NOT cancel_requested ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE post_jobs j SET state='running',lease_id=$1,lease_until=now()+interval '90 seconds',updated_at=now() FROM pick WHERE j.id=pick.id RETURNING j.*",
      [lease],
    )
  ).rows[0];
  if (!job) return false;
  const abort = new AbortController();
  let lost = false,
    modelUnknown = false;
  const timer = setInterval(
    () =>
      void db
        .query(
          "UPDATE post_jobs SET lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=$1 AND lease_id=$2 AND state='running' RETURNING cancel_requested",
          [job.id, lease],
        )
        .then((r) => {
          if (!r.rowCount || r.rows[0].cancel_requested) {
            lost = true;
            abort.abort();
          }
        })
        .catch(() => {
          lost = true;
          abort.abort();
        }),
    5000,
  );
  const timeout = setTimeout(
    () => abort.abort(),
    Number(process.env.TIDE_POSTLIVE_TIMEOUT_MS ?? 7200000),
  );
  const maxCalls = Number(process.env.TIDE_POSTLIVE_MAX_CALLS ?? 80);
  let calls = 0;
  const usages: any[] = [];
  let phase = "transcribing";
  let fallback: any;
  let asrMs = 0,
    asrAudioMs = 0;
  const progress = async (value: any) => {
    const r = await db.query(
      "UPDATE post_jobs SET phase=$3,progress=progress||$4::jsonb,updated_at=now() WHERE id=$1 AND lease_id=$2 AND state='running' AND NOT cancel_requested RETURNING id",
      [job.id, lease, phase, value],
    );
    ensure(
      r.rowCount && !lost && !abort.signal.aborted,
      "CANCELLED",
      "任务已取消或租约失效",
      409,
    );
  };
  const invoke = async (instruction: string, input: unknown) => {
    ensure(calls < maxCalls, "MODEL_BUDGET", "本场模型调用额度已用完", 429);
    await progress({
      inFlight: true,
      modelCalls: ++calls,
      modelName: reviewModel,
    });
    try {
      const out = await (adapters.complete ?? completeReviewJSON)(
        instruction,
        input,
        fetch,
        abort.signal,
      );
      usages.push(out.usage);
      await progress({ inFlight: false, modelCalls: calls });
      return out.value;
    } catch (e) {
      // A network failure may still have been billed. A definite provider
      // rejection or schema failure is a known failure, never silently retried.
      modelUnknown = !(e instanceof Error && "status" in e);
      if (!modelUnknown) await progress({ inFlight: false, modelCalls: calls });
      throw e;
    }
  };
  try {
    const p = policy(job.config),
      sessionStart = Date.parse(job.input.started),
      sessionEnd = Date.parse(job.input.ended) - sessionStart;
    const recordings = (
      await db.query(
        "SELECT * FROM post_recordings WHERE owner=$1 AND session_id=$2 ORDER BY created_at",
        [job.owner, job.session_id],
      )
    ).rows;
    ensure(
      recordings.length === job.input.recordings.length &&
        recordings.every((r) =>
          job.input.recordings.some(
            (x: any) => x.id === r.id && x.revision === r.revision,
          ),
        ),
      "STALE",
      "录音或文字稿已更新，请重新分析",
      409,
    );
    let allRanges: { start: number; end: number }[] = [],
      processedMs = 0;
    for (const recording of recordings) {
      await progress({ recording: recording.id, processedMs });
      const chunks = (
        await db.query(
          "SELECT * FROM post_chunks WHERE recording_id=$1 ORDER BY seq",
          [recording.id],
        )
      ).rows.map((x) => ({
        ...x,
        start_ms: Number(x.start_ms),
        recording: recording.id,
      }));
      const audio = manifest(chunks, recording.last_seq);
      allRanges.push(...audio.ranges);
      if (
        recording.asr_live_state === "complete" &&
        recording.asr_revision === "volc-live-v1" &&
        recording.asr_live_next > recording.last_seq &&
        recording.state === "complete"
      ) {
        processedMs += audio.coverageMs;
        continue;
      }
      const revision = digest({
        engine: process.env.TIDE_ASR_REVISION ?? "faster-whisper-1.2.1-small",
        chunks,
      });
      if (
        recording.asr_state === "complete" &&
        recording.asr_revision === revision
      ) {
        processedMs += audio.coverageMs;
        continue;
      }
      if (chunks.length) {
        const asrStarted = performance.now();
        const rows = await (adapters.transcribe ?? transcribe)(
          chunks,
          abort.signal,
          (n) => {
            void progress({ processedMs: processedMs + n }).catch(() =>
              abort.abort(),
            );
          },
        );
        asrMs += performance.now() - asrStarted;
        asrAudioMs += audio.coverageMs;
        await progress({ processedMs: processedMs + audio.coverageMs });
        const c = await db.connect();
        try {
          await c.query("BEGIN");
          const guard = (
            await c.query(
              "SELECT revision FROM post_recordings WHERE id=$1 FOR UPDATE",
              [recording.id],
            )
          ).rows[0];
          ensure(guard.revision === recording.revision, "STALE", "录音已变化");
          for (const [i, s] of rows.entries()) {
            ensure(
              Number.isFinite(s.start_ms + s.end_ms) &&
                s.end_ms > s.start_ms &&
                covered(audio.ranges, s.start_ms, s.end_ms) >=
                  s.end_ms - s.start_ms - 2,
              "ASR_TIME",
              "转写时间不在音频内",
            );
            ensure(
              typeof s.text === "string" &&
                s.text.length > 0 &&
                s.text.length <= 3000,
              "ASR_TEXT",
              "转写文本无效",
            );
            await c.query(
              "INSERT INTO post_segments(id,owner,session_id,recording_id,asr_revision,start_ms,end_ms,text_raw,text,words,quality) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10) ON CONFLICT(id) DO NOTHING",
              [
                stableUUID([recording.id, revision, i]),
                job.owner,
                job.session_id,
                recording.id,
                revision,
                Math.round(s.start_ms),
                Math.round(s.end_ms),
                s.text,
                JSON.stringify(s.words ?? []),
                {
                  ...s.quality,
                  speaker:
                    recording.source === "mixed" ? "mixed" : "host_track",
                  uncertaintyMs: Math.max(
                    ...chunks.map((x) => x.uncertainty_ms),
                  ),
                },
              ],
            );
          }
          ensure(!abort.signal.aborted && !lost, "CANCELLED", "任务已取消");
          await c.query(
            "UPDATE post_recordings SET asr_revision=$2,asr_state='complete' WHERE id=$1",
            [recording.id, revision],
          );
          await c.query("COMMIT");
        } catch (e) {
          await c.query("ROLLBACK");
          throw e;
        } finally {
          c.release();
        }
      } else
        await db.query(
          "UPDATE post_recordings SET asr_revision=$2,asr_state='complete' WHERE id=$1",
          [recording.id, revision],
        );
      processedMs += audio.coverageMs;
    }
    const coverage = union(allRanges, 0, sessionEnd);
    const segments: Segment[] = (
      await db.query(
        "SELECT s.* FROM post_segments s JOIN post_recordings r ON r.id=s.recording_id AND r.asr_revision=s.asr_revision WHERE s.owner=$1 AND s.session_id=$2 ORDER BY s.start_ms,s.id",
        [job.owner, job.session_id],
      )
    ).rows.map((x) => ({
      ...x,
      start_ms: Number(x.start_ms),
      end_ms: Number(x.end_ms),
    }));
    phase = "aligning";
    await progress({ processedMs, segments: segments.length });
    const allEvents = await reviewEvents(
      db,
      job.owner,
      job.session_id,
      job.input.watermark.seq,
    );
    const events = allEvents.filter((e) => e.role === "viewer");
    const qs = questions(events, sessionStart, p);
    const matches = qs.map((question) => ({
      question,
      answer: rulesMatch(question, segments, coverage, p, sessionEnd),
    }));
    // A live suggestion may have been based on a partial question.
    // Re-evaluate it with the entire timeline; preserve manual corrections below.
    if (!p.model) {
      const liveEvidence = new Map(
        events
          .filter(
            (e) =>
              e.answered &&
              e.payload.answerSource === "volc_asr" &&
              e.payload.hostAnswer,
          )
          .map((e) => [String(e.seq), e.payload.hostAnswer]),
      );
      const ids = [...liveEvidence.values()].flatMap((v) =>
        (v.parts ?? [v]).map((p: any) => p.segmentId),
      );
      const linked = ids.length
        ? (
            await db.query(
              "SELECT id,recording_id,text,start_ms,end_ms FROM post_segments WHERE owner=$1 AND session_id=$2 AND id=ANY($3::uuid[])",
              [job.owner, job.session_id, ids],
            )
          ).rows
        : [];
      const linkedById = new Map(linked.map((s) => [s.id, s]));
      for (const item of matches) {
        const proof = liveEvidence.get(item.question.eventSeq);
        if (!proof) continue;
        const parts = proof.parts ?? [proof];
        if (
          !parts.length ||
          !parts.every((p: any) => {
            const s = linkedById.get(p.segmentId);
            return (
              s && s.recording_id === p.recordingId && s.text.includes(p.quote)
            );
          })
        )
          continue;
        item.answer = {
          ...item.answer,
          status: "direct",
          completeness: "full",
          method: "model",
          reason: "实时转写已匹配主播完整回答",
          evidence: parts.map((p: any) => ({
            id: p.segmentId,
            recordingId: p.recordingId,
            startMs: p.startMs,
            endMs: p.endMs,
            quote: p.quote,
          })),
        };
      }
    }
    const human = (
      await db.query(
        "SELECT DISTINCT ON (m.event_seq,m.question_index) m.* FROM post_matches m JOIN post_jobs j ON j.id=m.job_id WHERE m.owner=$1 AND m.session_id=$2 AND m.answer->>'method'='human' ORDER BY m.event_seq,m.question_index,j.created_at DESC",
        [job.owner, job.session_id],
      )
    ).rows;
    for (const item of matches) {
      const prior = human.find(
        (x) =>
          String(x.event_seq) === item.question.eventSeq &&
          x.question_index === item.question.index,
      );
      if (
        prior &&
        prior.answer.evidence.every((e: any) =>
          segments.some((s) => s.id === e.id && s.text.includes(e.quote)),
        )
      )
        item.answer = {
          ...prior.answer,
          windowComplete: item.answer.windowComplete,
        };
    }
    fallback = {
      matches: structuredClone(matches),
      segments,
      coverage,
      processedMs,
      sessionEnd,
      comments: events.length,
    };
    const timeline = timelineRows(
      allEvents,
      segments,
      matches,
      sessionStart,
      p,
    );
    const participation = {
      roles: timeline.roles,
      publicCount: allEvents.length,
      assistantCount: allEvents.filter((e) => e.role === "assistant").length,
      suspectedCount: allEvents.filter((e) => e.role === "suspected").length,
      replies: Object.values(timeline.publicRows).filter(
        (e) => e.role === "assistant" && e.to,
      ),
    };
    fallback.participation = participation;
    let ruleOnlyQuestions = 0;
    phase = "summarizing";
    await progress({ questions: matches.length, matched: 0 });
    const summary: any = extractSummary(segments, matches);
    summary.questionEvidence = Object.fromEntries(
      matches.map((m) => [
        "q:" + m.question.eventSeq + ":" + m.question.index,
        {
          startMs: m.question.atMs,
          endMs: Math.min(sessionEnd, m.question.atMs + p.maxSeconds * 1000),
          text: m.question.text,
        },
      ]),
    );

    for (const [ref, row] of Object.entries(timeline.publicRows))
      summary.questionEvidence[ref] = {
        startMs: row.atMs,
        endMs: Math.min(sessionEnd, row.atMs + p.maxSeconds * 1000),
        text: row.text,
        role: row.role,
      };
    if (p.model && timeline.rows.length) {
      const traffic = (
        await db.query(
          "SELECT occurred, (payload->>'online')::int AS online FROM events WHERE session_id=$1 AND seq<=$2 AND kind='room' AND (payload->>'online') ~ '^[0-9]{1,9}$' ORDER BY occurred,seq",
          [job.session_id, job.input.watermark.seq],
        )
      ).rows.map((row) => ({
        atMs: new Date(row.occurred).getTime() - sessionStart,
        online: row.online,
      }));
      const context = {
        sessionMs: sessionEnd,
        comments: events.length,
        audioMs: Math.round(covered(coverage, 0, sessionEnd)),
        mixed: recordings.some((r) => r.source === "mixed"),
        questionCount: matches.length,
        windowSeconds: [p.minSeconds, p.maxSeconds],
        traffic: traffic.length
          ? {
              samples: traffic.length,
              first: traffic[0],
              last: traffic.at(-1),
              peak: traffic.reduce((a, b) => (a.online >= b.online ? a : b)),
              low: traffic.reduce((a, b) => (a.online <= b.online ? a : b)),
            }
          : null,
      };
      const batches = chaptersFor(timeline.rows, p.maxSeconds);
      ensure(
        calls + batches.length <= maxCalls,
        "MODEL_BUDGET",
        "内容超过本场调用预算，已保留转写",
        429,
      );
      const chapters = [];
      let matched = 0;
      for (const batch of batches) {
        const raw = await invoke(timelineInstruction, {
          session: context,
          timeline: batch,
        });
        const parsed = readChapter(raw, batch, timeline, p);
        chapters.push(parsed.chapter);
        ruleOnlyQuestions += parsed.fallback;
        matched += batch.filter(
          (row) => !row.contextOnly && timeline.tasks.has(row.id),
        ).length;
        await progress({
          chapters: chapters.length,
          totalChapters: batches.length,
          matched,
        });
      }
      summary.mode = "model";
      summary.chapters = chapters;
      summary.traffic = context.traffic;
      summary.overview =
        chapters.length === 1
          ? chapters[0].overview
          : "本场共生成 " + chapters.length + " 段 AI 分析，以下按时间查看。";
      summary.recommendations = chapters.flatMap((ch) => ch.recommendations);
      if (ruleOnlyQuestions)
        summary.limitations.push(
          ruleOnlyQuestions +
            " 个问题缺少有效的模型依据，保留规则判断，请结合原文核对。",
        );
      if (context.mixed)
        summary.limitations.push(
          "观众端播放可能延迟，混合音轨无法确认说话人，请结合原音核对。",
        );
      if (!context.traffic)
        summary.limitations.push("本场没有在线人数样本，无法判断流量变化。");
      if (chapters.length > 1 && calls < maxCalls) {
        // Use bounded chapter extracts for synthesis. Keep every original
        // chapter and map the roll-up's citations back to its evidence.
        const limit = Math.max(80, Math.floor(10500 / chapters.length));
        const overviews = chapters.map((c, i) => ({
          id: "chapter-" + i,
          text: c.overview.slice(0, limit),
          excerpted: c.overview.length > limit,
        }));
        const synthesis = validateSummary(
          await invoke(synthesisInstruction, {
            session: context,
            transcripts: overviews,
          }),
          new Set(overviews.map((o) => o.id)),
        );
        const resolveEvidence = (item: (typeof synthesis.findings)[number]) => {
          const evidence = [
            ...new Set(
              item.evidence.flatMap((id: string) => {
                const ch = chapters[Number(id.slice(8))];
                return [...ch.findings, ...ch.recommendations].flatMap(
                  (f) => f.evidence,
                );
              }),
            ),
          ].slice(0, 6);
          return { ...item, evidence };
        };
        summary.overview = synthesis.overview;
        summary.highlights = synthesis.findings
          .map(resolveEvidence)
          .filter((x) => x.evidence.length);
        const actions = synthesis.recommendations
          .map(resolveEvidence)
          .filter((x) => x.evidence.length);
        if (actions.length) summary.recommendations = actions;
      }
    } else if (p.model) {
      summary.limitations.push("没有可分析的转写或提问，本次未调用 DeepSeek。");
    }
    await progress({ matched: matches.length });
    phase = "validating";
    await progress({ inFlight: false });
    const current = (
      await db.query(
        "SELECT id,revision FROM post_recordings WHERE owner=$1 AND session_id=$2",
        [job.owner, job.session_id],
      )
    ).rows;
    ensure(
      current.length === recordings.length &&
        current.every((r) =>
          recordings.some((o) => o.id === r.id && o.revision === r.revision),
        ),
      "STALE",
      "分析期间资料已更新，请重新生成",
      409,
    );
    const audioMs = covered(coverage, 0, sessionEnd),
      partial =
        recordings.some((r) => r.state === "partial") ||
        audioMs < sessionEnd - 1000;
    const result = {
      version: 1,
      summary,
      participation,
      metrics: {
        ...stats(matches),
        comments: events.length,
        sessionMs: sessionEnd,
        audioMs,
        coverage: sessionEnd > 0 ? audioMs / sessionEnd : null,
        transcribedMs: processedMs,
        segments: segments.length,
        asrMs: Math.round(asrMs),
        asrAudioMs,
        asrRTF: asrAudioMs ? asrMs / asrAudioMs : null,
      },
      coverage,
      missing: partial ? ["本场录音未覆盖完整直播，相关问题可能无法判断"] : [],
      usage: usages,
      generatedAt: new Date().toISOString(),
      simulated:
        (
          await db.query("SELECT mode FROM sessions WHERE id=$1", [
            job.session_id,
          ])
        ).rows[0].mode === "demo",
    };
    const c = await db.connect();
    try {
      await c.query("BEGIN");
      const guard = (
        await c.query(
          "SELECT cancel_requested,lease_id FROM post_jobs WHERE id=$1 FOR UPDATE",
          [job.id],
        )
      ).rows[0];
      ensure(
        guard.lease_id === lease &&
          !guard.cancel_requested &&
          !abort.signal.aborted,
        "CANCELLED",
        "任务已取消",
      );
      for (const m of matches)
        await c.query(
          "INSERT INTO post_matches(id,owner,session_id,job_id,event_seq,question_index,question,answer) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(job_id,event_seq,question_index) DO UPDATE SET question=excluded.question,answer=CASE WHEN post_matches.answer->>'method'='human' THEN post_matches.answer ELSE excluded.answer END",
          [
            randomUUID(),
            job.owner,
            job.session_id,
            job.id,
            m.question.eventSeq,
            m.question.index,
            m.question,
            m.answer,
          ],
        );
      await c.query(
        "UPDATE post_jobs SET state=$3,phase='completed',result=$4,lease_id=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_id=$2",
        [job.id, lease, partial ? "partial" : "completed", result],
      );
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  } catch (e: any) {
    const state = modelUnknown
      ? "unknown"
      : abort.signal.aborted
        ? lost
          ? "cancelled"
          : "timed_out"
        : "failed";
    const message = modelUnknown
      ? "模型调用结果需核对，未自动重试；已完成转写保留"
      : e?.code === "CANCELLED"
        ? "任务已取消"
        : e?.message?.startsWith("asr_")
          ? "语音转写失败，请检查模型与音频"
          : e?.status
            ? e.message
            : "分析失败，请查看脱敏任务状态";
    if (
      fallback &&
      !abort.signal.aborted &&
      (modelUnknown || String(e?.code).startsWith("MODEL_"))
    ) {
      const f = fallback,
        audioMs = covered(f.coverage, 0, f.sessionEnd);
      const result = {
        version: 1,
        summary: extractSummary(f.segments, f.matches),
        participation: f.participation,
        metrics: {
          ...stats(f.matches),
          comments: f.comments,
          sessionMs: f.sessionEnd,
          audioMs,
          coverage: f.sessionEnd ? audioMs / f.sessionEnd : null,
          segments: f.segments.length,
          transcribedMs: f.processedMs,
          asrMs: Math.round(asrMs),
          asrAudioMs,
          asrRTF: asrAudioMs ? asrMs / asrAudioMs : null,
        },
        coverage: f.coverage,
        missing: ["生成式分析未完成，以下保留确定性统计与原文摘录"],
        usage: usages,
        generatedAt: new Date().toISOString(),
        simulated:
          (
            await db.query("SELECT mode FROM sessions WHERE id=$1", [
              job.session_id,
            ])
          ).rows[0].mode === "demo",
      };
      const c = await db.connect();
      try {
        await c.query("BEGIN");
        const guard = (
          await c.query(
            "SELECT lease_id,cancel_requested FROM post_jobs WHERE id=$1 FOR UPDATE",
            [job.id],
          )
        ).rows[0];
        if (guard.lease_id === lease && !guard.cancel_requested) {
          for (const m of f.matches)
            await c.query(
              "INSERT INTO post_matches(id,owner,session_id,job_id,event_seq,question_index,question,answer) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING",
              [
                randomUUID(),
                job.owner,
                job.session_id,
                job.id,
                m.question.eventSeq,
                m.question.index,
                m.question,
                m.answer,
              ],
            );
          await c.query(
            "UPDATE post_jobs SET result=$3 WHERE id=$1 AND lease_id=$2",
            [job.id, lease, result],
          );
        }
        await c.query("COMMIT");
      } catch (error) {
        await c.query("ROLLBACK");
        throw error;
      } finally {
        c.release();
      }
    }
    await db.query(
      "UPDATE post_jobs SET state=$3,error=$4,progress=progress||$5::jsonb,lease_id=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_id=$2",
      [job.id, lease, state, message, { modelCalls: calls, usage: usages }],
    );
  } finally {
    clearInterval(timer);
    clearTimeout(timeout);
  }
  return true;
}
if (import.meta.main) {
  dataRoot();
  void runDrafts();
  void runQuestions();
  for (;;) {
    try {
      if (!(await step())) await sleep(1500);
    } catch {
      console.error("postlive: queue unavailable");
      await sleep(3000);
    }
  }
}
