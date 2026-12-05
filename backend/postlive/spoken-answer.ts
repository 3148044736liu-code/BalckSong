import { db } from "../workspace.ts";
import { completeJSON } from "./model.ts";
const instruction =
  '你判断主播是否已经完整回答待答问题。只返回一个 JSON 对象，例如 {"current":[1],"both":[2]}。current 列单凭当前发言就已答全的问题编号；both 列上一句加当前句才答全的编号。没有则两项均为空数组。每个编号最多出现一次。不要抄写任何文字，只输出编号。只念问题、稍后核实、空泛附和、只答一半或商品不符均不算。多位观众问不同商品而无法区分时留空，不能猜。';
function links(s: string) {
  return [...s.matchAll(/(十|[一二两三四五六七八九]|\d+)\s*号/g)].map(
    (m) =>
      Number(m[1]) ||
      "一二三四五六七八九十".indexOf(m[1].replace("两", "二")) + 1,
  );
}
function clean(s: string) {
  return s.replace(/[\s\p{P}]/gu, "");
}
export function validateSpoken(
  raw: any,
  rows: any[],
  speech: string,
  previous: string,
  previousStart = Infinity,
) {
  if (Array.isArray(raw) && !raw.length) return [];
  if (!Array.isArray(raw?.matches)) throw Error("match_schema");
  return raw.matches.flatMap((m: any) => {
    const r = Number.isInteger(m?.key) && rows[m.key - 1];
    if (
      !r ||
      typeof m.quote !== "string" ||
      !m.quote.trim() ||
      !speech.includes(m.quote) ||
      !clean(m.quote) ||
      /[？?]\s*$|稍后|待会|帮.{0,4}问一下|得问门店|还没确认/.test(m.quote)
    )
      return [];
    if (
      clean(r.payload.content).includes(clean(m.quote)) ||
      /多少钱|几个人吃[？?]?$/.test(m.quote)
    )
      return [];
    if (/^(好的|对的|嗯嗯|没错|我看看|谢谢|欢迎)[啊呀哦。！]*$/.test(m.quote))
      return [];
    const prior =
      typeof m.previousQuote === "string" ? m.previousQuote.trim() : "";
    if (
      prior &&
      (!previous.includes(prior) ||
        previousStart < r.at_ms ||
        /[？?]$/.test(prior))
    )
      return [];
    const support = prior + m.quote;
    if (
      /多少钱|什么价|价格/.test(r.payload.content) &&
      !/[0-9零一二三四五六七八九十百千万]|免费/.test(support)
    )
      return [];
    if (
      /几个人|几人|几位/.test(r.payload.content) &&
      !/[0-9一二两三四五六七八九十]+.{0,2}[人位]|双人|单人/.test(support)
    )
      return [];
    const asked = links(r.payload.content),
      spoken = links(speech),
      earlier = links(previous);
    if (
      asked.length &&
      spoken.length &&
      !asked.every((n) => spoken.includes(n))
    )
      return [];
    if (
      asked.length &&
      !spoken.length &&
      rows.some((other) =>
        links(other.payload.content).some((n) => !asked.includes(n)),
      ) &&
      !asked.every((n) => earlier.includes(n))
    )
      return [];
    return [{ row: r, quote: m.quote, previousQuote: prior }];
  });
}
export async function matchNext(invoke = completeJSON) {
  const row = (
    await db.query(
      `WITH pick AS (SELECT id FROM post_segments WHERE quality->>'matcher'='queued' OR (quality->>'matcher'='working' AND (quality->>'claimed')::timestamptz<now()-interval '90 seconds') ORDER BY start_ms LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE post_segments t SET quality=t.quality||jsonb_build_object('matcher','working','claimed',now(),'claim',$1::text) FROM pick WHERE t.id=pick.id RETURNING t.*`,
      [crypto.randomUUID()],
    )
  ).rows[0];
  if (!row) return false;
  let matches: any[] = [];
  let usage: any;
  let prev: any;
  try {
    const { rows } = await db.query(
      `SELECT e.seq,e.event_id,e.payload,extract(epoch from (e.received-s.started))*1000 AS at_ms FROM events e JOIN sessions s ON s.id=e.session_id JOIN spaces a ON a.id=s.owner
    WHERE s.owner=$1 AND e.session_id=$2 AND e.kind='chat' AND NOT e.answered AND a.ai_enabled
    AND e.received BETWEEN s.started+($3::bigint-90000)*interval '1ms' AND s.started+$3::bigint*interval '1ms'
    AND NOT coalesce((e.payload->>'ignored')::boolean,false) AND NOT coalesce((e.payload->>'blocked')::boolean,false)
    AND coalesce(e.payload->>'answerSource','')<>'manual' AND coalesce(e.payload->>'intent','') NOT IN ('互动','问候') ORDER BY e.received DESC LIMIT 24`,
      [row.owner, row.session_id, row.start_ms],
    );
    const substantive = !/[?？]$|让我问一下|稍后告诉|我去核实/.test(
      row.text.trim(),
    );
    if (rows.length && substantive) {
      prev = (
        await db.query(
          "SELECT id,text,start_ms,end_ms FROM post_segments WHERE recording_id=$1 AND asr_revision=$2 AND end_ms BETWEEN $3::bigint-8000 AND $3 ORDER BY end_ms DESC LIMIT 1",
          [row.recording_id, row.asr_revision, row.start_ms],
        )
      ).rows[0];
      const previous = prev?.text ?? "";
      const result = await invoke(instruction, {
        questions: rows.map((r, i) => ({
          key: i + 1,
          question: r.payload.content,
          viewer: String(r.payload.nickname ?? "")
            .replace(/\d{7,}/g, "")
            .slice(0, 32),
        })),
        previous: previous.slice(-180),
        text: row.text,
      });
      const resultIds = result.value as {
        current?: unknown[];
        both?: unknown[];
      };
      if (!Array.isArray(resultIds?.current) || !Array.isArray(resultIds?.both))
        throw Error("match_schema");
      const raw = {
        matches: [
          ...resultIds.current.map((key) => ({ key, quote: row.text })),
          ...resultIds.both.flatMap((key) =>
            previous ? [{ key, quote: row.text, previousQuote: previous }] : [],
          ),
        ],
      };
      matches = validateSpoken(
        raw,
        rows,
        row.text,
        previous,
        Number(prev?.start_ms),
      );
      usage = result.usage;
    }
    const c = await db.connect();
    try {
      await c.query("BEGIN");
      const claimed = await c.query(
        "SELECT id FROM post_segments WHERE id=$1 AND quality->>'claim'=$2 FOR UPDATE",
        [row.id, row.quality.claim],
      );
      if (!claimed.rowCount) throw Error("claim_lost");
      for (const { row: q, quote, previousQuote } of matches) {
        const evidence = {
          segmentId: row.id,
          recordingId: row.recording_id,
          startMs: Number(row.start_ms),
          endMs: Number(row.end_ms),
          quote,
        };
        const parts = previousQuote
          ? [
              {
                segmentId: prev.id,
                recordingId: row.recording_id,
                startMs: Number(prev.start_ms),
                endMs: Number(prev.end_ms),
                quote: previousQuote,
              },
              evidence,
            ]
          : [evidence];
        const proof = {
          ...evidence,
          quote: parts.map((p) => p.quote).join(" "),
          startMs: parts[0].startMs,
          parts,
        };
        await c.query(
          `UPDATE events e SET answered=true,payload=e.payload||jsonb_build_object('answerSource','volc_asr','answeredAt',s.started+$5::bigint*interval '1ms','hostAnswer',$4::jsonb)
     FROM sessions s WHERE e.session_id=s.id AND s.owner=$1 AND s.id=$2 AND e.seq=$3 AND NOT e.answered AND NOT coalesce((e.payload->>'ignored')::boolean,false) AND coalesce(e.payload->>'answerSource','')<>'manual'`,
          [row.owner, row.session_id, q.seq, proof, row.end_ms],
        );
      }
      await c.query(
        "UPDATE post_segments SET quality=quality||$2::jsonb WHERE id=$1",
        [row.id, { matcher: "done", usage }],
      );
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  } catch (e) {
    const retryable =
      e instanceof Error &&
      (e.message === "match_schema" ||
        ("code" in e &&
          ["MODEL_SCHEMA", "MODEL_TRUNCATED"].includes(String(e.code))));
    const retry = retryable && !row.quality.matchRetry;
    await db.query(
      "UPDATE post_segments SET quality=quality||$3::jsonb WHERE id=$1 AND quality->>'claim'=$2",
      [
        row.id,
        row.quality.claim,
        {
          matcher: retry ? "queued" : "failed",
          matchRetry: retry || !!row.quality.matchRetry,
        },
      ],
    );
    if (!retry) throw e;
  }
  return true;
}
