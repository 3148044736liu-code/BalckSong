import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { singleStore } from "../bindings.ts";
import { mkdir, open, rename, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { db } from "../workspace.ts";
import { bindings } from "../bindings.ts";

import {
  Fault,
  ensure,
  uuid,
  integer,
  text,
  policy,
  digest,
  manifest,
} from "./domain.ts";

// Match the live copilot entitlement. A new browser workspace is not a paid account.
function modelAccess(owner: string) {
  const enabled = process.env.TIDE_POSTLIVE_ALLOW_MODEL === "1";
  const allowed = enabled && bindings().has(owner);
  return {
    model: allowed,
    modelReason: allowed
      ? null
      : enabled
        ? "请用已开通实时副播的工作区生成豆包复盘"
        : "本服务尚未启用豆包复盘",
  };
}

export function dataRoot() {
  const root = process.env.TIDE_POSTLIVE_DATA;
  ensure(
    root && root.startsWith("/"),
    "NOT_CONFIGURED",
    "复盘录音存储尚未配置",
    503,
  );
  return resolve(root);
}
export function chunkPath(recording: string, seq: number) {
  return join(dataRoot(), uuid(recording), integer(seq, 0, 10000) + ".pcm");
}
async function transaction<T>(fn: (c: any) => Promise<T>) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
async function body(req: IncomingMessage, binary = false) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    ensure(
      size <= (binary ? 320000 : 16384),
      "TOO_LARGE",
      "请求超过大小限制",
      413,
    );
    parts.push(part);
  }
  const b = Buffer.concat(parts);
  if (binary) return b;
  try {
    const x = JSON.parse(b.toString());
    ensure(
      x && typeof x === "object" && !Array.isArray(x),
      "INVALID_JSON",
      "请求格式错误",
    );
    return x;
  } catch (e) {
    if (e instanceof Fault) throw e;
    throw new Fault(400, "INVALID_JSON", "请求必须是 JSON 对象");
  }
}
async function ownedSession(c: any, owner: string, id: string, lock = false) {
  const s = (
    await c.query(
      "SELECT * FROM sessions WHERE owner=$1 AND id=$2" +
        (lock ? " FOR UPDATE" : ""),
      [owner, uuid(id)],
    )
  ).rows[0];
  ensure(s, "NOT_FOUND", "场次不存在或无权访问", 404);
  return s;
}
async function ownedRecording(c: any, owner: string, id: string, lock = false) {
  const r = (
    await c.query(
      "SELECT r.*,s.started,s.ended FROM post_recordings r JOIN sessions s ON s.id=r.session_id WHERE r.owner=$1 AND r.id=$2" +
        (lock ? " FOR UPDATE OF r" : ""),
      [owner, uuid(id)],
    )
  ).rows[0];
  ensure(r, "NOT_FOUND", "录音不存在或无权访问", 404);
  return r;
}
function json(res: ServerResponse, status: number, data: unknown) {
  res
    .writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify(data));
}
export function wave(pcm: Buffer, rate = 16000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
export function byteRange(header: string | undefined, size: number) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  ensure(m && !!(m[1] || m[2]), "RANGE", "音频范围无效", 416);
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1]
    ? m[2]
      ? Math.min(size - 1, Number(m[2]))
      : size - 1
    : size - 1;
  ensure(
    Number.isSafeInteger(start) &&
      Number.isSafeInteger(end) &&
      start >= 0 &&
      end >= start &&
      start < size,
    "RANGE",
    "音频范围无效",
    416,
  );
  return { start, end };
}
export async function postlive(req: IncomingMessage, res: ServerResponse) {
  const received = Date.now(),
    trace = randomUUID();
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Trace-ID", trace);
  try {
    dataRoot();
    const method = req.method ?? "GET",
      url = new URL(req.url!, "http://localhost"),
      path = url.pathname.replace(/^\/postlive/, "");
    ensure(
      ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method),
      "METHOD",
      "不支持此请求",
      405,
    );
    const origin = process.env.TIDE_ORIGIN ?? "https://himice.net";
    ensure(
      !req.headers.origin || req.headers.origin === origin,
      "ORIGIN",
      "来源无效",
      403,
    );
    ensure(
      req.headers["sec-fetch-site"] !== "cross-site",
      "ORIGIN",
      "来源无效",
      403,
    );
    if (method !== "GET")
      ensure(req.headers["x-tide"] === "1", "CSRF", "请求校验失败", 403);
    const key = req.headers.cookie?.match(
      /(?:^|; *)tide_space=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    ensure(key, "UNAUTHENTICATED", "请先打开工作区", 401);
    const owner = (
      await db.query(
        "SELECT id FROM spaces WHERE digest=$1 OR id=(SELECT owner FROM workspace_devices WHERE digest=$1)",
        [createHash("sha256").update(key).digest("hex")],
      )
    ).rows[0]?.id;
    ensure(owner, "UNAUTHENTICATED", "工作区凭证无效", 401);
    if(process.env.TIDE_SINGLE_STORE==="1") ensure(singleStore()?.owner===owner,"UNAUTHENTICATED","请先登录本商家后台",403);
    if (path === "/clock" && method === "GET")
      return json(res, 200, { received, sent: Date.now() });
    let m: RegExpExecArray | null;
    if ((m = /^\/sessions\/([^/]+)$/.exec(path)) && method === "GET") {
      const s = await ownedSession(db, owner, m[1]);
      const recordings = (
        await db.query(
          "SELECT * FROM post_recordings WHERE owner=$1 AND session_id=$2 ORDER BY created_at",
          [owner, s.id],
        )
      ).rows;
      const chunks = (
        await db.query(
          "SELECT c.* FROM post_chunks c JOIN post_recordings r ON r.id=c.recording_id WHERE r.owner=$1 AND r.session_id=$2 ORDER BY c.start_ms,c.seq",
          [owner, s.id],
        )
      ).rows;
      const jobs = (
        await db.query(
          "SELECT id,state,phase,progress,error,config,created_at,updated_at,result IS NOT NULL AS has_result FROM post_jobs WHERE owner=$1 AND session_id=$2 ORDER BY created_at DESC LIMIT 20",
          [owner, s.id],
        )
      ).rows;
      return json(res, 200, {
        session: s,
        recordings,
        chunks,
        jobs,
        capabilities: modelAccess(owner),
      });
    }
    if (
      (m = /^\/sessions\/([^/]+)\/recordings$/.exec(path)) &&
      method === "POST"
    ) {
      const b = await body(req),
        id = uuid(b.id);
      ensure(
        ["microphone", "soundcard", "mixed"].includes(b.source),
        "INVALID_SOURCE",
        "请选择音频来源",
      );
      const uncertainty = integer(b.clock?.uncertaintyMs ?? 60000, 0, 60000);
      return json(
        res,
        201,
        await transaction(async (c) => {
          const s = await ownedSession(c, owner, m![1], true);
          const existing = (
            await c.query(
              "SELECT * FROM post_recordings WHERE owner=$1 AND session_id=$2 AND id=$3",
              [owner, s.id, id],
            )
          ).rows[0];
          if (existing) {
            ensure(
              existing.source === b.source,
              "IDEMPOTENCY_CONFLICT",
              "同一录音标识的参数不同",
              409,
            );
            return existing;
          }
          ensure(!s.ended, "SESSION_ENDED", "场次已结束，不能开始新录音", 409);
          ensure(
            !(
              await c.query(
                "SELECT 1 FROM post_recordings WHERE session_id=$1 AND state='recording'",
                [s.id],
              )
            ).rowCount,
            "RECORDING_ACTIVE",
            "本场已有录音。请先完成或归档旧录音",
            409,
          );
          ensure(
            (
              await c.query(
                "SELECT count(*)::int AS n FROM post_recordings WHERE session_id=$1",
                [s.id],
              )
            ).rows[0].n < 50,
            "QUOTA",
            "本场录音段数已达上限",
            429,
          );
          const liveASR =
            b.liveASR === true &&
            bindings().has(owner) &&
            (
              await c.query("SELECT ai_enabled FROM spaces WHERE id=$1", [
                owner,
              ])
            ).rows[0]?.ai_enabled === true;
          ensure(
            b.liveASR !== true || liveASR,
            "ASR_DISABLED",
            "该工作区尚未开通实时转写",
            403,
          );
          return (
            await c.query(
              "INSERT INTO post_recordings(id,owner,session_id,source,clock) VALUES($1,$2,$3,$4,$5) RETURNING *",
              [
                id,
                owner,
                s.id,
                b.source,
                {
                  uncertaintyMs: uncertainty,
                  method: "clock-probe-v1",
                  liveASR,
                  hostTrack: liveASR && b.hostTrack === true,
                },
              ],
            )
          ).rows[0];
        }),
      );
    }
    if (
      (m = /^\/recordings\/([^/]+)\/chunks\/(\d+)$/.exec(path)) &&
      method === "PUT"
    ) {
      ensure(
        req.headers["content-type"] === "application/octet-stream",
        "CONTENT_TYPE",
        "请上传 PCM 音频",
        415,
      );
      const id = uuid(m[1]),
        seq = integer(Number(m[2]), 0, 10000),
        start = integer(Number(req.headers["x-start-ms"]), 0, 14400000);
      const samples = integer(Number(req.headers["x-samples"]), 1, 160000),
        uncertainty = integer(
          Number(req.headers["x-uncertainty-ms"] ?? 60000),
          0,
          60000,
        );
      const hash = String(req.headers["x-sha256"] ?? "");
      ensure(/^[a-f0-9]{64}$/.test(hash), "INVALID_HASH", "音频摘要无效");
      await ownedRecording(db, owner, id);
      const pcm = (await body(req, true)) as Buffer;
      ensure(
        pcm.length === samples * 2 &&
          createHash("sha256").update(pcm).digest("hex") === hash,
        "AUDIO_CHECKSUM",
        "音频长度或摘要校验失败",
      );
      await transaction(async (c) => {
        const r = await ownedRecording(c, owner, id, true);
        const old = (
          await c.query(
            "SELECT * FROM post_chunks WHERE recording_id=$1 AND seq=$2",
            [id, seq],
          )
        ).rows[0];
        if (old) {
          ensure(
            old.sha256 === hash &&
              Number(old.start_ms) === start &&
              old.samples === samples &&
              old.uncertainty_ms === uncertainty,
            "CHUNK_CONFLICT",
            "同序号音频不同",
            409,
          );
          return;
        }
        ensure(
          r.state === "recording" ||
            (r.state === "partial" && seq <= r.last_seq),
          "SEALED",
          "录音清单已固定",
          409,
        );
        const now = Date.now(),
          sessionStart = r.started.getTime(),
          end = r.ended?.getTime() ?? now;
        ensure(
          now <= end + 86400000,
          "UPLOAD_EXPIRED",
          "录音补传期限已过",
          409,
        );
        ensure(
          start + samples / 16 <= end - sessionStart + 5000,
          "AUDIO_TIME",
          "音频超出本场时间",
        );
        const total = (
          await c.query(
            "SELECT coalesce(sum(samples),0)::bigint AS samples FROM post_chunks c JOIN post_recordings r ON r.id=c.recording_id WHERE r.session_id=$1",
            [r.session_id],
          )
        ).rows[0].samples;
        ensure(
          Number(total) + samples <= 16000 * 14400,
          "QUOTA",
          "本场录音超过四小时配额",
          413,
        );
        const path = chunkPath(id, seq);
        await mkdir(join(dataRoot(), id), { recursive: true, mode: 0o700 });
        let existing: Buffer | undefined;
        try {
          existing = await readFile(path);
        } catch (e: any) {
          if (e.code !== "ENOENT") throw e;
        }
        if (existing)
          ensure(
            createHash("sha256").update(existing).digest("hex") === hash,
            "CHUNK_CONFLICT",
            "磁盘已有不同音频",
            409,
          );
        else {
          const temp = path + "." + randomUUID() + ".tmp",
            file = await open(temp, "wx", 0o600);
          try {
            await file.writeFile(pcm);
            await file.sync();
          } finally {
            await file.close();
          }
          await rename(temp, path);
        }
        await c.query(
          "INSERT INTO post_chunks(recording_id,seq,start_ms,samples,sha256,uncertainty_ms) VALUES($1,$2,$3,$4,$5,$6)",
          [id, seq, start, samples, hash, uncertainty],
        );
        await c.query(
          "UPDATE post_recordings SET revision=revision+1,asr_state='pending' WHERE id=$1",
          [id],
        );
      });
      return json(res, 200, { seq, sha256: hash });
    }
    if (
      (m = /^\/recordings\/([^/]+)\/finalize$/.exec(path)) &&
      method === "POST"
    ) {
      const b = await body(req),
        last = integer(b.lastSeq, -1, 10000);
      const result = await transaction(async (c) => {
        const r = await ownedRecording(c, owner, m![1], true);
        ensure(
          r.last_seq === null || r.last_seq === last,
          "MANIFEST_CONFLICT",
          "末块序号与已固定清单不同",
          409,
        );
        const chunks = (
          await c.query(
            "SELECT * FROM post_chunks WHERE recording_id=$1 ORDER BY seq",
            [r.id],
          )
        ).rows;
        ensure(
          chunks.every((x: any) => x.seq <= last),
          "MANIFEST_CONFLICT",
          "末块序号小于已上传块",
          409,
        );
        const summary = manifest(chunks, last);
        return (
          await c.query(
            "UPDATE post_recordings SET state=$2,last_seq=$3,manifest=$4,finalized_at=now() WHERE id=$1 RETURNING *",
            [r.id, summary.state, last, summary],
          )
        ).rows[0];
      });
      return json(res, 200, result);
    }
    if (
      (m = /^\/recordings\/([^/]+)\/chunks\/(\d+)\/audio$/.exec(path)) &&
      method === "GET"
    ) {
      const r = await ownedRecording(db, owner, m[1]),
        seq = integer(Number(m[2]), 0, 10000);
      ensure(
        (
          await db.query(
            "SELECT 1 FROM post_chunks WHERE recording_id=$1 AND seq=$2",
            [r.id, seq],
          )
        ).rowCount,
        "NOT_FOUND",
        "音频块不存在",
        404,
      );
      const wav = wave(await readFile(chunkPath(r.id, seq))),
        range = byteRange(req.headers.range, wav.length);
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Disposition", 'inline; filename="audio.wav"');
      if (range) {
        res.setHeader(
          "Content-Range",
          "bytes " + range.start + "-" + range.end + "/" + wav.length,
        );
        res.setHeader("Content-Length", range.end - range.start + 1);
        res.writeHead(206).end(wav.subarray(range.start, range.end + 1));
      } else {
        res.setHeader("Content-Length", wav.length);
        res.writeHead(200).end(wav);
      }
      return;
    }
    if (
      (m = /^\/sessions\/([^/]+)\/analyses$/.exec(path)) &&
      method === "POST"
    ) {
      const b = await body(req),
        p = policy(b.config),
        request = uuid(b.request);
      if (p.model) {
        const access = modelAccess(owner);
        ensure(
          access.model,
          "MODEL_DISABLED",
          access.modelReason ?? "豆包复盘未开通",
          403,
        );
      }
      const job = await transaction(async (c) => {
        await c.query("SELECT id FROM spaces WHERE id=$1 FOR UPDATE", [owner]);
        const s = await ownedSession(c, owner, m![1], true);
        const previous = (
          await c.query(
            "SELECT * FROM post_jobs WHERE owner=$1 AND request_id=$2",
            [owner, request],
          )
        ).rows[0];
        if (previous) {
          ensure(
            previous.session_id === s.id &&
              digest(previous.config) === digest(p),
            "IDEMPOTENCY_CONFLICT",
            "重复请求参数不同",
            409,
          );
          return previous;
        }
        ensure(s.ended, "SESSION_ACTIVE", "请先结束本场直播记录", 409);
        const recordings = (
          await c.query(
            "SELECT * FROM post_recordings WHERE owner=$1 AND session_id=$2 ORDER BY id",
            [owner, s.id],
          )
        ).rows;
        ensure(
          recordings.length,
          "NO_AUDIO",
          "本场没有录音，无法还原主播全程讲话",
          409,
        );
        ensure(
          recordings.every((x: any) => x.state !== "recording"),
          "AUDIO_NOT_FINAL",
          "请先停止录音并完成上传或归档缺口",
          409,
        );
        ensure(
          !(
            await c.query(
              "SELECT 1 FROM post_jobs WHERE owner=$1 AND state IN ('queued','running')",
              [owner],
            )
          ).rowCount,
          "BUSY",
          "已有复盘任务正在处理",
          409,
        );
        const watermark = (
          await c.query(
            "SELECT coalesce(max(seq),0)::text AS seq,count(*)::int AS count FROM events WHERE session_id=$1",
            [s.id],
          )
        ).rows[0];
        const input = {
          recordings: recordings.map((x: any) => ({
            id: x.id,
            revision: x.revision,
          })),
          watermark,
          started: s.started.toISOString(),
          ended: s.ended.toISOString(),
        };
        return (
          await c.query(
            "INSERT INTO post_jobs(id,owner,session_id,request_id,input_hash,config,input) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
            [
              randomUUID(),
              owner,
              s.id,
              request,
              digest({ input, p }),
              p,
              input,
            ],
          )
        ).rows[0];
      });
      return json(res, 202, { id: job.id, state: job.state });
    }
    if (
      (m = /^\/jobs\/([^/]+)$/.exec(path)) &&
      ["GET", "DELETE"].includes(method)
    ) {
      const job = (
        await db.query("SELECT * FROM post_jobs WHERE owner=$1 AND id=$2", [
          owner,
          uuid(m[1]),
        ])
      ).rows[0];
      ensure(job, "NOT_FOUND", "任务不存在", 404);
      if (method === "DELETE") {
        await db.query(
          "UPDATE post_jobs SET cancel_requested=true,state=CASE WHEN state='queued' THEN 'cancelled' ELSE state END,updated_at=now() WHERE owner=$1 AND id=$2",
          [owner, job.id],
        );
        return json(res, 200, { id: job.id, cancelRequested: true });
      }
      const current = (
        await db.query(
          "SELECT id,revision FROM post_recordings WHERE owner=$1 AND session_id=$2",
          [owner, job.session_id],
        )
      ).rows;
      const stale =
        current.length !== job.input.recordings.length ||
        current.some(
          (r: any) =>
            !job.input.recordings.some(
              (v: any) => v.id === r.id && v.revision === r.revision,
            ),
        );
      return json(res, 200, {
        ...job,
        lease_id: undefined,
        lease_until: undefined,
        input: undefined,
        stale,
      });
    }
    if (
      (m = /^\/sessions\/([^/]+)\/transcripts$/.exec(path)) &&
      method === "GET"
    ) {
      await ownedSession(db, owner, m[1]);
      const offset = integer(
        Number(url.searchParams.get("offset") ?? 0),
        0,
        1000000,
      );
      const query = url.searchParams.get("q") ?? "";
      ensure(query.length <= 100, "INVALID_SEARCH", "搜索词过长");
      const rows = (
        await db.query(
          "SELECT s.id,s.recording_id,s.start_ms,s.end_ms,s.text,s.quality,s.revision FROM post_segments s JOIN post_recordings r ON r.id=s.recording_id AND r.asr_revision=s.asr_revision WHERE s.owner=$1 AND s.session_id=$2 AND strpos(lower(s.text),lower($4))>0 ORDER BY s.start_ms,s.id LIMIT 101 OFFSET $3",
          [owner, m[1], offset, query],
        )
      ).rows;
      return json(res, 200, {
        items: rows.slice(0, 100),
        nextOffset: rows.length > 100 ? offset + 100 : null,
      });
    }
    if ((m = /^\/jobs\/([^/]+)\/matches$/.exec(path)) && method === "GET") {
      ensure(
        (
          await db.query("SELECT 1 FROM post_jobs WHERE owner=$1 AND id=$2", [
            owner,
            uuid(m[1]),
          ])
        ).rowCount,
        "NOT_FOUND",
        "任务不存在",
        404,
      );
      const offset = integer(
        Number(url.searchParams.get("offset") ?? 0),
        0,
        1000000,
      );
      const rows = (
        await db.query(
          "SELECT id,event_seq,question_index,question,answer,revision FROM post_matches WHERE owner=$1 AND job_id=$2 ORDER BY event_seq,question_index LIMIT 51 OFFSET $3",
          [owner, m[1], offset],
        )
      ).rows;
      return json(res, 200, {
        items: rows.slice(0, 50),
        nextOffset: rows.length > 50 ? offset + 50 : null,
      });
    }
    if ((m = /^\/transcripts\/([^/]+)$/.exec(path)) && method === "GET") {
      const row = (
        await db.query(
          "SELECT id,recording_id,start_ms,end_ms,text,quality,revision FROM post_segments WHERE owner=$1 AND id=$2",
          [owner, uuid(m[1])],
        )
      ).rows[0];
      ensure(row, "NOT_FOUND", "转写不存在", 404);
      return json(res, 200, row);
    }
    if (
      (m = /^\/matches\/([^/]+)\/candidates$/.exec(path)) &&
      method === "GET"
    ) {
      const match = (
        await db.query(
          "SELECT m.*,j.config FROM post_matches m JOIN post_jobs j ON j.id=m.job_id WHERE m.owner=$1 AND m.id=$2",
          [owner, uuid(m[1])],
        )
      ).rows[0];
      ensure(match, "NOT_FOUND", "关联不存在", 404);
      const start = match.question.atMs - 5000,
        end = match.question.atMs + match.config.maxSeconds * 1000;
      const rows = (
        await db.query(
          "SELECT s.id,s.start_ms,s.end_ms,s.text FROM post_segments s JOIN post_recordings r ON r.id=s.recording_id AND r.asr_revision=s.asr_revision WHERE s.owner=$1 AND s.session_id=$2 AND s.end_ms>=$3 AND s.start_ms<=$4 ORDER BY s.start_ms LIMIT 100",
          [owner, match.session_id, start, end],
        )
      ).rows;
      return json(res, 200, { items: rows });
    }
    if ((m = /^\/transcripts\/([^/]+)$/.exec(path)) && method === "PATCH") {
      const b = await body(req),
        content = text(b.text, 3000),
        revision = integer(b.revision, 0, 100000);
      const row = await transaction(async (c) => {
        const old = (
          await c.query(
            "SELECT * FROM post_segments WHERE owner=$1 AND id=$2 FOR UPDATE",
            [owner, uuid(m![1])],
          )
        ).rows[0];
        ensure(old, "NOT_FOUND", "转写不存在", 404);
        ensure(
          old.revision === revision,
          "REVISION_CONFLICT",
          "转写已被修改，请刷新",
          409,
        );
        const updated = (
          await c.query(
            "UPDATE post_segments SET text=$3,revision=revision+1,quality=quality||'{\"edited\":true}' WHERE owner=$1 AND id=$2 RETURNING *",
            [owner, old.id, content],
          )
        ).rows[0];
        await c.query(
          "UPDATE post_recordings SET revision=revision+1 WHERE id=$1",
          [old.recording_id],
        );
        await c.query(
          "INSERT INTO post_edits(owner,session_id,target,kind,previous,updated) VALUES($1,$2,$3,'transcript',$4,$5)",
          [
            owner,
            old.session_id,
            old.id,
            { text: old.text, revision },
            { text: content, revision: updated.revision },
          ],
        );
        return updated;
      });
      return json(res, 200, row);
    }
    if ((m = /^\/matches\/([^/]+)$/.exec(path)) && method === "PATCH") {
      const b = await body(req),
        rev = integer(b.revision, 0, 100000);
      ensure(
        ["direct", "possible", "related", "not_observed", "unknown"].includes(
          b.status,
        ),
        "INVALID_STATUS",
        "关联状态无效",
      );
      ensure(
        ["full", "partial", "deferred", "unknown"].includes(b.completeness),
        "INVALID_STATUS",
        "完整度无效",
      );
      ensure(
        Array.isArray(b.segmentIds) && b.segmentIds.length <= 6,
        "INVALID_EVIDENCE",
        "最多选择六段口播",
      );
      const ids = [...new Set(b.segmentIds.map(uuid))];
      const updated = await transaction(async (c) => {
        const old = (
          await c.query(
            "SELECT * FROM post_matches WHERE owner=$1 AND id=$2 FOR UPDATE",
            [owner, uuid(m![1])],
          )
        ).rows[0];
        ensure(old, "NOT_FOUND", "关联不存在", 404);
        ensure(
          old.revision === rev,
          "REVISION_CONFLICT",
          "关联已被修改，请刷新",
          409,
        );
        const evidence = (
          await c.query(
            "SELECT * FROM post_segments WHERE owner=$1 AND session_id=$2 AND id=ANY($3::uuid[]) ORDER BY start_ms",
            [owner, old.session_id, ids],
          )
        ).rows;
        ensure(
          evidence.length === ids.length,
          "INVALID_EVIDENCE",
          "口播不属于本场",
          403,
        );
        ensure(
          !["direct", "possible", "related"].includes(b.status) ||
            evidence.length,
          "INVALID_EVIDENCE",
          "请指定对应口播",
        );
        const answer = {
          ...old.answer,
          status: b.status,
          completeness: b.completeness,
          method: "human",
          latencyMs: null,
          reason: text(b.reason ?? "主播人工核对", 300),
          evidence: evidence.map((s: any) => ({
            id: s.id,
            quote: s.text,
            startMs: Number(s.start_ms),
            endMs: Number(s.end_ms),
            recordingId: s.recording_id,
          })),
        };
        await c.query(
          "UPDATE post_matches SET answer=$3,revision=revision+1 WHERE owner=$1 AND id=$2",
          [owner, old.id, answer],
        );
        await c.query(
          "INSERT INTO post_edits(owner,session_id,target,kind,previous,updated) VALUES($1,$2,$3,'match',$4,$5)",
          [owner, old.session_id, old.id, old.answer, answer],
        );
        await c.query(
          "UPDATE post_jobs SET result=jsonb_set(coalesce(result,'{}'),'{needsRefresh}','true') WHERE id=$1",
          [old.job_id],
        );
        return { ...old, answer, revision: rev + 1 };
      });
      return json(res, 200, updated);
    }
    throw new Fault(404, "NOT_FOUND", "接口不存在");
  } catch (e: any) {
    const err =
      e instanceof Fault
        ? e
        : new Fault(503, "UNAVAILABLE", "复盘服务暂不可用，请重试");
    if (!(e instanceof Fault))
      console.error("postlive", {
        trace,
        code: String(e?.code ?? "internal").slice(0, 30),
      });
    if (!res.headersSent)
      json(res, err.status, { error: err.message, code: err.code, trace });
    else res.end();
  }
}
