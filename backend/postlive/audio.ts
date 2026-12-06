import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { db } from "../workspace.ts";
import { bytesPerSample, sampleRate, sendWave, type PcmPart } from "./audio-stream.ts";
import { ensure } from "./domain.ts";

type Chunk = PcmPart & { recordingId: string; seq: number; startMs: number };
type FileIssue = "missing-file" | "size-mismatch";
type Missing = { recordingId: string; firstSeq: number; lastSeq: number; reason: "not-uploaded" | FileIssue };
type Span = { recordingId: string; firstSeq: number; lastSeq: number; startMs: number; endMs: number; mediaStartMs: number; mediaEndMs: number };
type Row = {
  recording_id: string; state: string; last_seq: number | null; seq: number | null;
  start_ms: string | null; samples: number | null; rate: number | null; sha256: string | null;
};

export async function fileIssue(file: Pick<PcmPart, "path" | "samples">): Promise<FileIssue | null> {
  try {
    const info = await lstat(file.path);
    return info.isFile() && info.size === file.samples * bytesPerSample ? null : "size-mismatch";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing-file";
    throw error;
  }
}

export async function sessionAudio(
  owner: string, session: { id: string; started: Date; ended: Date | null },
  chunkPath: (recording: string, seq: number) => string,
) {
  // One SQL snapshot fixes the declared tail and all sequence numbers for each recording.
  const { rows } = await db.query<Row>(
    "SELECT r.id AS recording_id,r.state,r.last_seq,c.seq,c.start_ms,c.samples,c.rate,c.sha256 " +
    "FROM post_recordings r LEFT JOIN post_chunks c ON c.recording_id=r.id " +
    "WHERE r.owner=$1 AND r.session_id=$2 ORDER BY r.created_at,r.id,c.seq", [owner, session.id],
  );
  const recordings = new Map<string, { next: number; last: number | null; closed: boolean }>();
  const chunks: Chunk[] = [];
  const missing: Missing[] = [];
  for (const row of rows) {
    const id = row.recording_id;
    let record = recordings.get(id);
    if (!record) {
      record = { next: 0, last: row.last_seq, closed: row.state !== "recording" && row.last_seq !== null };
      recordings.set(id, record);
    }
    if (row.seq === null) continue;
    if (row.seq > record.next) missing.push({ recordingId: id, firstSeq: record.next, lastSeq: row.seq - 1, reason: "not-uploaded" });
    record.next = row.seq + 1;
    ensure(row.rate === sampleRate && row.samples && row.sha256, "AUDIO_FORMAT", "录音样本格式不符合 PCM16 单声道规范", 409);
    chunks.push({ recordingId: id, seq: row.seq, startMs: Number(row.start_ms), samples: row.samples,
      sha256: row.sha256, path: chunkPath(id, row.seq) });
  }
  for (const [recordingId, record] of recordings) {
    if (record.last !== null && record.next <= record.last)
      missing.push({ recordingId, firstSeq: record.next, lastSeq: record.last, reason: "not-uploaded" });
  }

  const files: Chunk[] = [];
  for (let i = 0; i < chunks.length; i += 32) {
    const batch = chunks.slice(i, i + 32);
    const issues = await Promise.all(batch.map(fileIssue));
    batch.forEach((chunk, index) => {
      const reason = issues[index];
      if (reason) missing.push({ recordingId: chunk.recordingId, firstSeq: chunk.seq, lastSeq: chunk.seq, reason });
      else files.push(chunk);
    });
  }
  // Preserve every stored sample, including real silence and independently recorded overlaps.
  // Session time may have holes. Media time advances only for verified-length PCM.
  files.sort((a, b) => a.startMs - b.startMs);
  missing.sort((a, b) => a.recordingId.localeCompare(b.recordingId) || a.firstSeq - b.firstSeq);
  const spans: Span[] = [];
  let samples = 0;
  for (const file of files) {
    const mediaStartMs = samples * 1000 / sampleRate;
    samples += file.samples;
    const mediaEndMs = samples * 1000 / sampleRate;
    const endMs = file.startMs + file.samples * 1000 / sampleRate;
    const previous = spans.at(-1);
    if (previous && previous.recordingId === file.recordingId && previous.lastSeq + 1 === file.seq && previous.endMs === file.startMs) {
      previous.lastSeq = file.seq;
      previous.endMs = endMs;
      previous.mediaEndMs = mediaEndMs;
    } else {
      spans.push({ recordingId: file.recordingId, firstSeq: file.seq, lastSeq: file.seq,
        startMs: file.startMs, endMs, mediaStartMs, mediaEndMs });
    }
  }
  const sessionDurationMs = session.ended ? session.ended.getTime() - session.started.getTime() : null;
  const gaps: { startMs: number; endMs: number }[] = [];
  let coveredEnd = 0, coverageMs = 0;
  for (const span of spans) {
    if (span.startMs > coveredEnd) gaps.push({ startMs: coveredEnd, endMs: span.startMs });
    coverageMs += Math.max(0, span.endMs - Math.max(coveredEnd, span.startMs));
    coveredEnd = Math.max(coveredEnd, span.endMs);
  }
  if (sessionDurationMs !== null && sessionDurationMs > coveredEnd)
    gaps.push({ startMs: coveredEnd, endMs: sessionDurationMs });

  const finalized = recordings.size > 0 && [...recordings.values()].every((r) => r.closed);
  const status = missing.length ? "partial" : recordings.size && !finalized ? "recording" : files.length ? "ready" : "empty";
  const manifest = { status, finalized, sampleRate, samples, playableMs: samples * 1000 / sampleRate,
    sessionDurationMs, coverageMs, spans, gaps, missing };
  const version = createHash("sha256").update(JSON.stringify([session.id, manifest, files.map((c) => c.sha256)])).digest("hex");
  return { manifest: { ...manifest, version }, files, pcmBytes: samples * bytesPerSample };
}

export async function sendSessionAudio(
  req: IncomingMessage, res: ServerResponse, plan: Awaited<ReturnType<typeof sessionAudio>>, version: string | null,
) {
  const { manifest } = plan;
  res.setHeader("X-Audio-Status", manifest.status);
  ensure(version === null || version === manifest.version, "AUDIO_CHANGED", "录音清单已变化，请刷新后重新定位", 409);
  if (manifest.missing.length)
    ensure(version !== null && plan.files.length, "AUDIO_INCOMPLETE", "录音存在缺片，请查看清单并回听可用部分", 409);
  ensure(plan.files.length, "NO_AUDIO", "本场尚无可回听的录音", 404);
  await sendWave(req, res, plan.files, plan.pcmBytes, manifest.version);
}
