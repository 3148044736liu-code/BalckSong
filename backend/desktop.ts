import { request } from "node:http";
import { source } from "./collector.ts";
import type { PoolClient } from "pg";

export function deviceRequest(path: string, payload?: object): Promise<any> {
  const target = source();
  if (
    !target ||
    typeof target !== "object" ||
    typeof target.managed !== "string"
  )
    return Promise.resolve(null);
  const socketPath = target.managed;
  return new Promise((resolve) => {
    const req = request(
      {
        socketPath,
        path,
        method: payload ? "POST" : "GET",
        signal: AbortSignal.timeout(payload ? 9500 : 1800),
      },
      (res) => {
        let body = "";
        res.on("error", () => resolve(null));
        res.on("data", (chunk) => {
          if (body.length < 8192) body += chunk;
        });
        res.on("end", () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(body) : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.end(payload ? JSON.stringify(payload) : undefined);
  });
}

// Only exact, single-topic questions qualify. Echo a current merchant record verbatim.
export function factCategory(question: string) {
  const q = question.replace(/[？?！!。 ，,]/g, "");
  if (
    /^(?:请问)?(?:你们|你家|店铺|门店)?(?:的)?(?:店在哪[里儿]?|地址(?:在哪[里儿]?|是什么)?|怎么走|在哪里|在哪儿)$/.test(
      q,
    )
  )
    return "门店地址";
  if (
    /^(?:请问)?(?:你们|你家|门店)?(?:的)?(?:营业时间(?:是几点|是什么)?|几点(?:开门|关门|营业)|什么时候(?:开门|关门|营业))$/.test(
      q,
    )
  )
    return "营业时间";
  return null;
}
export async function verifiedFact(
  c: PoolClient,
  owner: string,
  question: string,
) {
  const category = factCategory(question);
  if (!category) return null;
  const { rows } = await c.query(
    "SELECT k.id,k.detail FROM knowledge k JOIN spaces s ON s.id=k.owner WHERE k.owner=$1 AND s.merchant_enabled AND NOT k.deleted AND k.category=$2 AND NOT coalesce((k.spec->>'provisional')::boolean,false) AND (k.valid_until IS NULL OR k.valid_until >= (now() AT TIME ZONE 'Asia/Shanghai')::date) ORDER BY k.id LIMIT 2",
    [owner, category],
  );
  if (rows.length !== 1) return null;
  const { detail, id } = rows[0];
  const text = category + "：" + detail.trim();
  if (
    [...text].length > 80 ||
    /[\u0000-\u001f\u007f@￥¥<>]|https?:|优惠|免费|赠送|赔偿|保证|退款|微信|电话|库存|预约|私信|元|待确认|待核实|暂定|可能|收款|账号|充值|\d{7,}/i.test(
      detail,
    )
  )
    return null;
  if (
    category === "营业时间" &&
    !/^(?:[周一二三四五六日天至到工作末每天节假平常、，：:；;和与\s\d点时分早上晚下午午间营業业—–~～-])+$/.test(
      detail,
    )
  )
    return null;
  if (
    category === "门店地址" &&
    (!/[省市区县村寮路街巷镇号]/.test(detail) ||
      !/^[\p{Script=Han}\dA-Za-z·（）()，、\s-]+$/u.test(detail))
  )
    return null;
  return { id, text };
}
export async function queueAutomatic(
  c: PoolClient,
  s: any,
  id: string,
  p: any,
) {
  if (
    !s.auto_replies ||
    s.mode !== "dyhub" ||
    p.blocked ||
    p.participantRole === "host" || p.participantRole === "assistant" ||
    p.group !== id ||
    p.priority === "P0"
  )
    return;
  const fact = await verifiedFact(c, s.owner, p.content);
  if (!fact) return;
  await c.query(
    "INSERT INTO desktop_replies(session_id,event_id,mode,body,evidence) VALUES($1,$2,'auto',$3,$4) ON CONFLICT DO NOTHING",
    [s.id, id, fact.text, fact.id],
  );
}
export async function claim(c: PoolClient, s: any) {
  const live = (
    await c.query(
      "SELECT ended,auto_replies FROM sessions WHERE id=$1 AND owner=$2 FOR UPDATE",
      [s.id, s.owner],
    )
  ).rows[0];
  await c.query(
    "UPDATE desktop_replies SET status='unknown',updated=now() WHERE session_id=$1 AND status='inflight' AND updated < now()-interval '15 seconds'",
    [s.id],
  );
  await c.query(
    "UPDATE desktop_replies SET status='expired',updated=now() WHERE session_id=$1 AND status='queued' AND created < now()-interval '45 seconds'",
    [s.id],
  );
  if (!live || live.ended) return null;
  const next = (
    await c.query(
      "SELECT r.*,e.payload,e.answered,(e.kind<>'chat' OR e.event_id IN (SELECT event_id FROM tide_legacy_staff($1))) AS staff_or_nonchat FROM desktop_replies r JOIN events e USING(session_id,event_id) WHERE r.session_id=$1 AND r.status='queued' AND NOT EXISTS (SELECT 1 FROM desktop_replies x WHERE x.session_id=r.session_id AND (x.status='inflight' OR (x.status IN ('submitted','unknown') AND x.updated > now()-interval '8 seconds'))) ORDER BY (r.mode='manual') DESC,r.created LIMIT 1 FOR UPDATE OF r",
      [s.id],
    )
  ).rows[0];
  if (!next) return null;
  if (next.staff_or_nonchat) {
    await c.query("UPDATE desktop_replies SET status='cancelled',updated=now() WHERE id=$1", [next.id]);
    return null;
  }
  if (next.mode === "auto") {
    const fact = await verifiedFact(c, s.owner, next.payload.content);
    if (
      !live.auto_replies ||
      next.answered ||
      next.payload.ignored ||
      next.payload.blocked ||
      fact?.id !== next.evidence ||
      fact?.text !== next.body
    ) {
      await c.query(
        "UPDATE desktop_replies SET status='cancelled',updated=now() WHERE id=$1",
        [next.id],
      );
      return null;
    }
  }
  const claimed = await c.query(
    "UPDATE desktop_replies SET status='inflight',attempt_id=gen_random_uuid(),failure_reason=NULL,updated=now() WHERE id=$1 RETURNING attempt_id",
    [next.id],
  );
  next.attempt_id = claimed.rows[0].attempt_id;
  return next;
}
export const ownerByDigest =
  "SELECT id FROM spaces WHERE digest=$1 OR id=(SELECT owner FROM workspace_devices WHERE digest=$1)";
