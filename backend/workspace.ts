import { pairDesktop, source } from "./collector.ts";
import { bindings } from "./bindings.ts";
import { buildReport } from "./report.ts";
import pg, { type PoolClient } from "pg";
import { randomBytes, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline, suggest, type TideEvent } from "./pipeline.ts";

const db = new pg.Pool({
  host: "/var/run/postgresql",
  user: "tide_copilot",
  database: process.env.TIDE_DB ?? "tide_copilot",
  max: 6,
  allowExitOnIdle: true,
  connectionTimeoutMillis: 2500,
  statement_timeout: 4500,
});
db.on("error", () =>
  console.error("workspace: database connection interrupted"),
);
type Body = Record<string, unknown>;
class Invalid extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Invalid(message);
}
function field(input: unknown, max: number, required = true) {
  const value = typeof input === "string" ? input.trim() : "";
  check(
    (!required || value) && value.length <= max && !value.includes("\0"),
    "请核对必填内容和长度",
  );
  return value;
}
function uuid(input: unknown) {
  const s = field(input, 36);
  check(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s), "标识无效");
  return s;
}
function room(input: unknown) {
  const digits = field(input, 24);
  check(
    /^\d{1,24}$/.test(digits) && /[1-9]/.test(digits),
    "请输入纯数字直播间号",
  );
  return digits;
}
function authorized(owner: string, code: string) {
  return bindings().get(owner)?.room === code;
}
function evidence(rows: pg.QueryResultRow[], intent: string, content: string) {
  const category: Record<string, string[]> = {
    价格: ["商品", "套餐"],
    套餐: ["套餐"],
    预约: ["预约规则"],
    购买意向: ["预约规则"],
    交通: ["停车交通"],
    优惠: ["优惠"],
    环境: ["环境"],
    房型: ["房型"],
  };
  const options = rows.filter(
    (k) => category[intent]?.includes(k.category) && k.valid,
  );
  const named = options.filter((k) => content.includes(k.name));
  const item =
    named.length === 1
      ? named[0]
      : options.length === 1 && !["价格", "套餐", "房型"].includes(intent)
        ? options[0]
        : null;
  if (!item || (intent === "价格" && item.price == null)) return;
  return {
    reply:
      item.name +
      "：" +
      (item.price != null ? item.price + " 元。" : "") +
      item.detail,
    reference:
      item.name + " · 商家确认 · " + item.updated.toISOString().slice(0, 10),
    material: item.mime ? item.id : null,
  };
}
async function catalog(c: PoolClient, owner: string) {
  return (
    await c.query(
      `SELECT id,name,category,detail,price,updated,mime,valid_until::text AS expiry,
 (valid_until IS NULL OR valid_until >= (now() AT TIME ZONE 'Asia/Shanghai')::date) AS valid
 FROM knowledge WHERE owner=$1 AND NOT deleted ORDER BY updated DESC`,
      [owner],
    )
  ).rows;
}
async function saveItem(c: PoolClient, owner: string, b: Body) {
  const name = field(b.name, 60),
    detail = field(b.detail, 1000),
    category = field(b.category, 15);
  check(
    [
      "商品",
      "套餐",
      "房型",
      "预约规则",
      "停车交通",
      "环境",
      "优惠",
      "其他",
    ].includes(category),
    "类型有误",
  );
  const price = field(b.price, 11, false) || null;
  check(!price || /^\d{1,8}(\.\d{1,2})?$/.test(price), "价格最多两位小数");
  const expiry = field(b.expiry, 10, false) || null;
  check(!(price || category === "优惠") || expiry, "价格和优惠必须填写有效期");
  check(
    !expiry ||
      (/^\d{4}-\d\d-\d\d$/.test(expiry) &&
        Number.isFinite(Date.parse(expiry)) &&
        new Date(expiry).toISOString().slice(0, 10) === expiry),
    "日期无效",
  );
  let media: Buffer | null = null;
  let mime: string | null = null;
  if (b.file) {
    media = Buffer.from(field(b.file, 7000000), "base64");
    check(media.length <= 5 * 1024 * 1024, "单份素材最大 5 MB");
    const h = media.subarray(0, 12).toString("hex");
    mime = h.startsWith("ffd8ff")
      ? "image/jpeg"
      : h.startsWith("89504e470d0a1a0a")
        ? "image/png"
        : h.startsWith("255044462d")
          ? "application/pdf"
          : h.slice(8, 16) === "66747970"
            ? "video/mp4"
            : null;
    check(mime, "请上传 PNG、JPEG、PDF 或 MP4");
  }
  const id = b.id ? uuid(b.id) : null;
  const quota = (
    await c.query(
      "SELECT count(*)::int n,coalesce(sum(octet_length(media)),0)::int bytes FROM knowledge WHERE owner=$1 AND NOT deleted AND id IS DISTINCT FROM $2::uuid",
      [owner, id],
    )
  ).rows[0];
  check(
    quota.n < 100 && quota.bytes + (media?.length ?? 0) <= 25 * 1024 * 1024,
    "工作区上限 100 条、25 MB",
  );
  const params = [owner, name, detail, category, price, expiry, media, mime];
  if (id) {
    const result = await c.query(
      `UPDATE knowledge SET name=$2,detail=$3,category=$4,price=$5,valid_until=$6,media=CASE WHEN $10 THEN $7 ELSE media END,mime=CASE WHEN $10 THEN $8 ELSE mime END,updated=now() WHERE owner=$1 AND id=$9 AND NOT deleted`,
      [...params, id, !!media || b.removeFile === true],
    );
    check(result.rowCount, "资料不存在");
  } else
    await c.query(
      "INSERT INTO knowledge(owner,name,detail,category,price,valid_until,media,mime) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      params,
    );
}
async function record(
  c: PoolClient,
  s: pg.QueryResultRow,
  id: string,
  kind: string,
  payload: Body,
  time = new Date().toISOString(),
  origin = s.mode,
) {
  await c.query(
    `INSERT INTO events(session_id,event_id,source,kind,payload,occurred) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [
      s.id,
      id,
      ["stage", "start", "end", "answer", "speech"].includes(kind)
        ? "host"
        : origin,
      kind,
      payload,
      time,
    ],
  );
}
async function persist(
  c: PoolClient,
  s: pg.QueryResultRow,
  event: TideEvent,
  origin = s.mode,
) {
  const { type, event_id, timestamp } = event;
  if (type === "chat") {
    const { nickname, content, intent, reply } = event;
    const facts = evidence(await catalog(c, s.owner), intent, content);
    await record(
      c,
      s,
      event_id,
      type,
      { nickname, content, intent, reply, ...facts },
      timestamp,
      origin,
    );
  } else if (type === "room")
    await record(c, s, event_id, type, { online: event.online }, timestamp);
  else await record(c, s, event_id, type, { status: event.status }, timestamp);
}
async function mutate(
  c: PoolClient,
  owner: string,
  b: Body,
  replay: () => TideEvent[],
) {
  const request = uuid(b.request);
  const saved = await c.query(
    "INSERT INTO requests VALUES($1,$2) ON CONFLICT DO NOTHING",
    [owner, request],
  );
  if (!saved.rowCount) return;
  if (b.action === "savePlan") {
    const source = b.source === null ? null : uuid(b.source);
    let forecast;
    if (source) {
      const archive = await c.query(
        "SELECT 1 FROM sessions WHERE id=$1 AND owner=$2 AND ended IS NOT NULL",
        [source, owner],
      );
      check(archive.rowCount, "参考场次不可用");
    } else {
      const started = field(b.slot, 32);
      check(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+08:00$/.test(started) &&
          Number.isFinite(Date.parse(started)),
        "请核对开播时间",
      );
      forecast = {
        id: null,
        mode: "forecast",
        started,
        room: room(b.room),
        title: field(b.basis, 100),
      };
    }
    const draft = {
      source: forecast,
      title: field(b.title, 80),
      opening: field(b.opening, 400),
      test: field(b.test, 400),
      check: field(b.check, 400),
    };
    const result = await c.query(
      `INSERT INTO next_plans(owner,source,draft,revision) VALUES($1,$2,$3,$4)
    ON CONFLICT(owner) DO UPDATE SET source=excluded.source,draft=excluded.draft,revision=excluded.revision
    WHERE next_plans.revision=$5`,
      [owner, source, draft, request, b.revision ? uuid(b.revision) : null],
    );
    check(result.rowCount, "计划已在其他页面更新，请刷新后重试");
    return;
  }
  if (b.action === "save") return saveItem(c, owner, b);
  if (b.action === "remove") {
    const result = await c.query(
      "UPDATE knowledge SET deleted=true,media=null,mime=null WHERE owner=$1 AND id=$2 AND NOT deleted",
      [owner, uuid(b.id)],
    );
    check(result.rowCount, "资料不存在");
    return;
  }
  if (b.action === "start") {
    const code = room(b.room);
    check(["manual", "demo", "dyhub"].includes(String(b.mode)), "请选择数据源");
    if (b.mode === "dyhub")
      check(
        authorized(owner, code),
        "此房间尚未绑定授权数据源，请选择窗口识别或模拟验收。",
      );
    check(
      !(
        await c.query(
          "SELECT 1 FROM sessions WHERE owner=$1 AND ended IS NULL",
          [owner],
        )
      ).rowCount,
      "请先结束当前场次",
    );
    const s = (
      await c.query(
        "INSERT INTO sessions(owner,room,title,mode,request_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [owner, code, field(b.title, 80), b.mode, request],
      )
    ).rows[0];
    await record(c, s, request, "start", {});
    return;
  }
  const s = (
    await c.query(
      "SELECT * FROM sessions WHERE owner=$1 AND id=$2 AND ended IS NULL FOR UPDATE",
      [owner, uuid(b.session)],
    )
  ).rows[0];
  check(s, "场次已结束或无权访问");
  switch (b.action) {
    case "speech": {
      const text = field(b.content, 1000);
      check(b.method === "manual" || b.method === "vosk", "请选择讲解来源");
      const at = b.at === undefined ? Date.now() : Number(b.at);
      check(
        Number.isSafeInteger(at) &&
          at >= s.started.getTime() - 5000 &&
          at <= Date.now() + 5000,
        "时间超出本场范围，请核对设备时钟",
      );
      await record(
        c,
        s,
        request,
        "speech",
        { content: text, method: b.method },
        new Date(Math.max(at, s.started.getTime())).toISOString(),
      );
      break;
    }
    case "end":
      await c.query("UPDATE sessions SET ended=now() WHERE id=$1", [s.id]);
      await record(c, s, request, "end", {});
      break;
    case "stage":
      check(
        Number.isInteger(b.stage) &&
          Number(b.stage) >= 0 &&
          Number(b.stage) < 6,
        "环节无效",
      );
      await c.query("UPDATE sessions SET stage=$1 WHERE id=$2", [
        b.stage,
        s.id,
      ]);
      await record(c, s, request, "stage", { stage: b.stage });
      break;
    case "answer": {
      check(typeof b.answered === "boolean", "状态无效");
      const r = await c.query(
        "UPDATE events SET answered=$1 WHERE session_id=$2 AND kind='chat' AND event_id=$3",
        [b.answered, s.id, field(b.event, 160)],
      );
      check(r.rowCount, "找不到问题");
      await record(c, s, request, "answer", {
        event: b.event,
        answered: b.answered,
      });
      break;
    }
    case "step": {
      check(s.mode === "demo" && s.step < 6, "模拟回放已结束");
      const pair = replay().slice(s.step * 2, s.step * 2 + 2);
      for (const e of pair)
        await persist(c, s, { ...e, timestamp: new Date().toISOString() });
      await c.query("UPDATE sessions SET step=step+1 WHERE id=$1", [s.id]);
      break;
    }
    case "note": {
      const fromWindow = b.ocr === true && s.mode !== "demo";
      check(
        s.mode !== "dyhub" || (fromWindow && !b.online),
        "潮汐采集场次仅支持补录窗口识别的弹幕",
      );
      const content = field(b.content, 500, false);
      const online = field(b.online, 9, false);
      check(content || online, "请填写弹幕或在线人数");
      const events: TideEvent[] = [];
      const accept = pipeline(
        {
          merchant_id: owner,
          session_id: s.id,
          roomId: s.room,
          simulated: s.mode === "demo",
        },
        (e) => events.push(e),
      );
      const base = { roomId: s.room, ts: Date.now(), platform: "douyin" };
      if (content) {
        accept({
          ...base,
          id: request,
          type: "chat",
          user: {
            nickname: fromWindow ? "窗口识别" : "观众",
          },
          data: { content },
        });
        check(events.length, "请输入有效文字");
      }
      if (online) {
        check(/^\d+$/.test(online), "在线人数应为非负整数");
        accept({
          ...base,
          id: request + "-metric",
          type: "room",
          data: { total: Number(online) },
        });
      }
      for (const e of events)
        await persist(
          c,
          s,
          e,
          fromWindow && e.type === "chat" ? "ocr" : s.mode,
        );
      break;
    }
    default:
      throw new Invalid("未知操作");
  }
}
async function transaction<T>(fn: (c: PoolClient) => Promise<T>) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}

async function snapshot(c: PoolClient, owner: string, b: Body) {
  const sessions = (
    await c.query(
      `SELECT s.id,room,title,mode,stage,step,started,ended,
 (SELECT count(*)::int FROM events WHERE session_id=s.id AND kind='chat') AS chats
 FROM sessions s WHERE owner=$1 ORDER BY started DESC LIMIT 100`,
      [owner],
    )
  ).rows;
  const current = b.view ? uuid(b.view) : sessions.find((x) => !x.ended)?.id;
  let events: pg.QueryResultRow[] = [];
  if (current) {
    check(
      sessions.some((x) => x.id === current),
      "无权查看该场次",
    );
    events = (
      await c.query(
        `SELECT * FROM (SELECT event_id,kind,source,occurred,received,answered,payload,seq
  FROM events WHERE session_id=$1 ORDER BY seq DESC LIMIT 500) AS recent ORDER BY seq`,
        [current],
      )
    ).rows;
  }
  const items = await catalog(c, owner);
  if (current && sessions.some((s) => s.id === current && !s.ended)) {
    // Live answers must follow corrections and expiry. Archive payloads stay historical.
    for (const event of events) {
      if (event.kind !== "chat") continue;
      const { intent, content } = event.payload;
      const facts = evidence(items, intent, content);
      event.payload = {
        ...event.payload,
        reference: undefined,
        material: undefined,
        reply: suggest(content).reply,
        ...facts,
      };
    }
  }
  return {
    workspace: owner,
    plan:
      (
        await c.query(
          `SELECT p.draft || jsonb_build_object('revision',p.revision,'source',CASE WHEN p.source IS NULL THEN p.draft->'source' ELSE jsonb_build_object(
    'id',s.id,'room',s.room,'mode',s.mode,'title',s.title,'started',s.started) END) AS plan
    FROM next_plans p LEFT JOIN sessions s ON p.source=s.id AND s.owner=p.owner WHERE p.owner=$1`,
          [owner],
        )
      ).rows[0]?.plan ?? null,
    sessions,
    events,
    items,
    view: current ?? null,
    configured: bindings().get(owner)?.room ?? null,
  };
}
export async function workspace(
  req: IncomingMessage,
  res: ServerResponse,
  replay: () => TideEvent[],
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST" }).end();
    return;
  }
  if (
    req.headers["content-type"] !== "application/json" ||
    req.headers["x-tide"] !== "1" ||
    (req.headers.origin &&
      req.headers.origin !== (process.env.TIDE_ORIGIN ?? "https://himice.net"))
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    let length = 0;
    const parts: Buffer[] = [];
    for await (const chunk of req) {
      length += chunk.length;
      check(length <= 7100000, "请求过大");
      parts.push(chunk);
    }
    const b: Body = JSON.parse(Buffer.concat(parts).toString());
    check(b && typeof b === "object" && !Array.isArray(b), "请求格式错误");
    const key = req.headers.cookie?.match(
      /(?:^|; *)tide_space=([a-f0-9]{64})(?:;|$)/,
    )?.[1];
    check(key || b.action === "open", "请重新加载工作区");
    const token = key ?? randomBytes(32).toString("hex");
    const digest = createHash("sha256").update(token).digest("hex");
    const result = await transaction(async (c) => {
      if (!key)
        await c.query("INSERT INTO spaces(digest) VALUES($1)", [digest]);
      const space = (
        await c.query("SELECT id FROM spaces WHERE digest=$1 FOR UPDATE", [
          digest,
        ])
      ).rows[0];
      check(space, "工作区无效，请重新打开页面");
      const owner = space.id;
      if (b.action === "report") {
        const id = uuid(b.session);
        const archive = await c.query(
          "SELECT 1 FROM sessions WHERE owner=$1 AND id=$2 AND ended IS NOT NULL",
          [owner, id],
        );
        check(archive.rowCount, "只能复盘自己已结束的场次");
        return { data: await buildReport(c, id) };
      }
      if (b.action === "file") {
        const file = (
          await c.query(
            "SELECT media,mime FROM knowledge WHERE owner=$1 AND id=$2 AND NOT deleted AND media IS NOT NULL",
            [owner, uuid(b.id)],
          )
        ).rows[0];
        check(file, "素材不存在");
        return { file };
      }
      if (b.action === "pair") {
        const code = room(b.room);
        check(authorized(owner, code), "请在已绑定房间的工作区生成配对码");
        return { data: await pairDesktop(code) };
      }
      if (b.action === "probe") {
        const code = room(b.room);
        return { data: { authorized: authorized(owner, code), room: code } };
      }
      if (!["open", "read"].includes(String(b.action)))
        await mutate(c, owner, b, replay);
      return { data: await snapshot(c, owner, b) };
    });
    if (!key)
      res.setHeader(
        "Set-Cookie",
        "tide_space=" +
          token +
          "; HttpOnly; Secure; SameSite=Strict; Path=/tide-copilot/api/; Max-Age=2592000",
      );
    if (result.file) {
      res
        .writeHead(200, {
          "Content-Type": result.file.mime,
          "Content-Disposition": "attachment",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        })
        .end(result.file.media);
    } else
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(result.data));
  } catch (e) {
    const userError = e instanceof Invalid || e instanceof SyntaxError;
    if (!userError) console.error("workspace: database operation failed");
    res
      .writeHead(userError ? 400 : 503, { "Content-Type": "application/json" })
      .end(
        JSON.stringify({
          error:
            e instanceof Invalid
              ? e.message
              : userError
                ? "请求格式错误"
                : "暂时无法读取工作区，请稍后重试",
        }),
      );
  }
}
export async function databaseReady() {
  try {
    await db.query("SELECT 1 FROM sessions, next_plans LIMIT 0");
    return true;
  } catch {
    return false;
  }
}
export async function startAuthorized() {
  const approved = bindings();
  const target = source();
  if (!approved.size || !target) return;
  const { subscribe } = await import("./pipeline.ts");
  const active = new Map<string, () => Promise<void>>();
  const refresh = async () => {
    try {
      const sessions = await db.query(
        "SELECT * FROM sessions WHERE owner=ANY($1::uuid[]) AND mode='dyhub' AND ended IS NULL",
        [Array.from(approved.keys())],
      );
      const current = sessions.rows.filter(
        (s) => approved.get(s.owner)?.room === s.room,
      );
      const liveIds = new Set(current.map((s) => s.id));
      const closures: Promise<void>[] = [];
      for (const [id, stop] of active) {
        if (!liveIds.has(id)) {
          closures.push(stop());
          active.delete(id);
        }
      }
      await Promise.all(closures);
      for (const s of current) {
        if (active.has(s.id)) continue;
        const { owner, roomId } = approved.get(s.owner)!;
        const write = (event: TideEvent) => {
          if (Date.parse(event.timestamp) < s.started.getTime() - 1000) return;
          void transaction(async (c) => {
            const valid = await c.query(
              "SELECT 1 FROM sessions WHERE id=$1 AND owner=$2 AND ended IS NULL FOR UPDATE",
              [s.id, owner],
            );
            if (valid.rowCount) await persist(c, s, event);
          }).catch(() =>
            console.error("authorized stream: event could not be recorded"),
          );
        };
        let statusWrite = Promise.resolve();
        const stop = subscribe(
          { roomId, merchant_id: owner, session_id: s.id, simulated: false },
          target,
          write,
          (status) => {
            const occurred = new Date().toISOString();
            statusWrite = statusWrite
              .then(() =>
                transaction(async (c) => {
                  const valid = await c.query(
                    "SELECT 1 FROM sessions WHERE id=$1 AND ended IS NULL FOR UPDATE",
                    [s.id],
                  );
                  if (valid.rowCount)
                    await record(
                      c,
                      s,
                      crypto.randomUUID(),
                      "connection",
                      {
                        status,
                      },
                      occurred,
                    );
                }),
              )
              .catch(() =>
                console.error("authorized stream: status write failed"),
              );
          },
        );
        active.set(s.id, stop);
      }
    } catch {
      console.error("authorized stream: refresh failed");
    } finally {
      setTimeout(refresh, 3000).unref();
    }
  };
  await refresh();
}
