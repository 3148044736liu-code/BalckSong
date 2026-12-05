import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { db } from "../workspace.ts";
import { chunkPath } from "./http.ts";
import { recognize, type Utterance } from "./volc-stream.ts";
import { matchNext } from "./spoken-answer.ts";

export const revision = "volc-live-v1";
export async function transcribeNext(provider = recognize) {
  const c = await db.connect();
  let rid: string | undefined;
  try {
    const candidates =
      await c.query(`SELECT r.*,s.started FROM post_recordings r JOIN sessions s ON s.id=r.session_id JOIN spaces a ON a.id=r.owner
 WHERE r.clock->>'liveASR'='true' AND a.ai_enabled AND coalesce(r.asr_live_state,'') NOT IN ('complete','partial') AND (r.asr_live_retry IS NULL OR r.asr_live_retry<=now()) AND
 (EXISTS(SELECT 1 FROM post_chunks ch WHERE ch.recording_id=r.id AND ch.seq>=r.asr_live_next) OR (r.state<>'recording')) ORDER BY r.created_at LIMIT 8`);
    for (const r of candidates.rows) {
      const lock = await c.query(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok",
        [r.id],
      );
      if (!lock.rows[0].ok) continue;
      rid = r.id;
      const current = (
        await c.query("SELECT * FROM post_recordings WHERE id=$1", [r.id])
      ).rows[0];
      if (
        current.asr_live_next !== r.asr_live_next ||
        current.asr_live_state === "complete" ||
        current.asr_live_state === "partial"
      )
        return true;
      let next = r.asr_live_next,
        origin = 0,
        edge = 0,
        uncertainty = 0,
        total = 0,
        gap = false;
      async function nextChunk() {
        return (
          await c.query(
            "SELECT * FROM post_chunks WHERE recording_id=$1 AND seq>=$2 ORDER BY seq LIMIT 1",
            [r.id, next],
          )
        ).rows[0];
      }
      let first = await nextChunk();
      if (!first) {
        await c.query(
          "UPDATE post_recordings SET asr_live_state=CASE WHEN state='complete' THEN 'complete' ELSE 'partial' END WHERE id=$1 AND state<>'recording'",
          [r.id],
        );
        return true;
      }
      if (first.seq !== next) {
        if (current.state === "recording") {
          await c.query(
            "UPDATE post_recordings SET asr_live_retry=now()+interval '3 seconds' WHERE id=$1",
            [r.id],
          );
          return false;
        }
        next = first.seq;
        gap = true;
      }
      origin = Number(first.start_ms);
      edge = origin;
      const old = (
        await c.query(
          "SELECT coalesce(max(end_ms),-1)::bigint AS edge FROM post_segments WHERE recording_id=$1 AND asr_revision=$2",
          [r.id, revision],
        )
      ).rows[0];
      async function* audio() {
        let emptySince = 0;
        while (total < 120000) {
          const ch = first ?? (await nextChunk());
          first = undefined;
          if (ch) {
            const start = Number(ch.start_ms);
            if (ch.seq !== next || Math.abs(start - edge) > 2) break;
            const pcm = await readFile(chunkPath(r.id, next));
            if (
              pcm.length !== ch.samples * 2 ||
              createHash("sha256").update(pcm).digest("hex") !== ch.sha256
            )
              throw Error("asr_chunk");
            uncertainty = Math.max(uncertainty, ch.uncertainty_ms);
            total += pcm.length / 32;
            edge = start + pcm.length / 32;
            next++;
            emptySince = 0;
            yield pcm;
          } else {
            const rec = (
              await c.query("SELECT state FROM post_recordings WHERE id=$1", [
                r.id,
              ])
            ).rows[0];
            if (
              rec.state !== "recording" ||
              (emptySince && Date.now() - emptySince > 3500)
            )
              break;
            if (!emptySince) emptySince = Date.now();
            await sleep(180);
          }
        }
      }
      async function save(u: Utterance) {
        const start = Math.round(origin + u.start),
          end = Math.round(origin + u.end);
        if (
          end <= start ||
          end <= Number(old.edge) + 20 ||
          start < Number(old.edge) - 200
        )
          return;
        await c.query(
          `INSERT INTO post_segments(id,owner,session_id,recording_id,asr_revision,start_ms,end_ms,text_raw,text,quality)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9) ON CONFLICT(id) DO NOTHING`,
          [
            createHash("sha256")
              .update(r.id + ":" + start + ":" + end)
              .digest("hex")
              .slice(0, 32),
            r.owner,
            r.session_id,
            r.id,
            revision,
            start,
            end,
            u.text,
            {
              speaker: r.clock.hostTrack ? "host_track" : "mixed",
              uncertaintyMs: uncertainty,
              provider: "volc",
              matcher:
                r.clock.hostTrack && uncertainty <= 2000
                  ? "queued"
                  : "not_applicable",
            },
          ],
        );
      }
      await c.query(
        "UPDATE post_recordings SET asr_live_state='streaming',asr_live_retry=NULL,asr_revision=CASE WHEN asr_state='complete' THEN asr_revision ELSE $2 END WHERE id=$1",
        [r.id, revision],
      );
      await provider(audio(), save);
      await c.query(
        `UPDATE post_recordings SET asr_live_next=$2, asr_live_state=CASE WHEN state<>'recording' AND $2>last_seq THEN CASE WHEN state='complete' AND NOT $3 THEN 'complete' ELSE 'partial' END ELSE 'waiting' END,asr_live_retry=NULL WHERE id=$1`,
        [r.id, next, gap],
      );
      return true;
    }
    return false;
  } catch (e) {
    if (rid) {
      const auth = /asr_http_(401|403)/.test(String(e));
      await c.query(
        "UPDATE post_recordings SET asr_live_state=$2,asr_live_retry=now()+$3::int*interval '1 second' WHERE id=$1",
        [rid, auth ? "auth_error" : "retrying", auth ? 300 : 12],
      );
    }
    throw e;
  } finally {
    try {
      if (rid)
        await c.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
          rid,
        ]);
    } finally {
      c.release();
    }
  }
}
async function loop(step: () => Promise<boolean>) {
  for (;;) {
    try {
      if (!(await step())) await sleep(350);
    } catch (e) {
      console.error(
        "live-asr",
        String(e).match(/asr_[a-z0-9_]+/)?.[0] ?? "worker_error",
      );
      await sleep(1200);
    }
  }
}
if (import.meta.main)
  await Promise.all([loop(transcribeNext), loop(matchNext)]);
