import { servicePolicy, policyVersion } from "./voice-policy.ts";
import { questionRequest } from "./library-qa.ts";
import { sourceSnapshot } from "./library-qa-sources.ts";
import { DraftError, destination, draftRequest, materializeDraft } from "./library-drafts.ts";
import { dialogue, needs } from "./dialogue.ts";
import {
  analyze,
  revision,
  type Context,
  type Options,
  type Choice,
} from "./agent.ts";
import { forecast, village, villageVersion } from "./local-guide.ts";
import { pairDesktop, source } from "./collector.ts";
import { bindings } from "./bindings.ts";
import { buildReport } from "./report.ts";
import pg, { type PoolClient } from "pg";
import { randomBytes, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline, type TideEvent } from "./pipeline.ts";

export const db = new pg.Pool({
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
export async function knowledge(c: PoolClient, owner: string) {
  const {
    rows: [s],
  } = await c.query(
    'SELECT common_enabled AS common, merchant_enabled AS merchant, ai_enabled AS ai,voice_unit AS "voiceUnit" FROM spaces WHERE id=$1',
    [owner],
  );
  const allowed = bindings().has(owner);
  const options: Options = {
    common: s.common,
    merchant: s.merchant,
    ai: s.ai && allowed,
    voiceUnit: s.voiceUnit,
  };
  const catalogRows = await catalog(c, owner);
  // Keep unpublished materials out of agent context, revision hashes and real replies.
  const items = catalogRows.filter(r => !/^(模拟|待核)·/.test(r.category));
  const simulationItems = catalogRows.filter(r => r.category.startsWith("模拟·"))
    .map(r => ({ ...r, category: r.category.slice(3), simulated: true, spec: null }));
  const pendingItems = catalogRows.filter(r => r.category.startsWith("待核·"))
    .map(r => ({ ...r, category: r.category.slice(3), pending: true, valid: false }));
  const weather = await forecast();
  return {
    items,
    simulationItems,
    pendingItems,
    options,
    allowed,
    weather,
    version: revision(items, options, weather),
  };
}
type Knowledge = Awaited<ReturnType<typeof knowledge>>;

export function suggestion(
  k: Knowledge,
  content: string,
  context: Context,
  choice?: Choice,
) {
  // Workspace supplements are visible to the host only, never auto-sent as facts.
  return analyze(content, k.items.filter((r) => !["服务话术","村庄资料"].includes(r.category)), k.options, context, choice, k.weather);
}

async function chat(
  c: PoolClient,
  s: pg.QueryResultRow,
  event: Extract<TideEvent, { type: "chat" }>,
) {
  const { nickname, content, viewer } = event;
  const k = await knowledge(c, s.owner);
  const { rows: recent } = await c.query(
    `SELECT event_id,kind,payload,received,answered FROM events
 WHERE session_id=$1 AND received>=now()-interval '120 seconds' ORDER BY seq DESC LIMIT 250`,
    [s.id],
  );
  // Session writes are serialized by the existing FOR UPDATE lock. Look up
  // this viewer independently of the room-wide window used for grouping.
  const turns = viewer
    ? (
        await c.query(
          `SELECT event_id,payload FROM events WHERE session_id=$1 AND kind='chat'
      AND payload->>'viewer'=$2 AND received>=now()-interval '10 minutes'
      AND occurred<=$3 AND NOT coalesce((payload->>'ignored')::boolean,false)
      AND coalesce(payload->>'intent','')<>'互动'
      ORDER BY seq DESC LIMIT 6`,
          [s.id, viewer, event.timestamp],
        )
      ).rows
    : [];
  const context: Context = {
    ...dialogue(
      content,
      turns,
      k.options.merchant ? k.items.filter((r) => r.valid) : [],
    ),
    stage: recent.find((r) => r.kind === "stage")?.payload.stage ?? s.stage,
    online: recent.find((r) => r.kind === "room")?.payload.online,
    speech: recent.find((r) => r.kind === "speech")?.event_id,
  };
  // A display name alone never authorizes personal memory or product lookup.
  if (
    !viewer &&
    s.mode === "dyhub" &&
    nickname !== "观众" &&
    !/[*＊]/.test(nickname) &&
    needs(content).hearty &&
    !needs(content).sizes.length
  ) {
    const hints = recent
      .filter(
        (r) =>
          r.kind === "chat" &&
          !r.payload.viewer &&
          r.payload.nickname === nickname &&
          !r.payload.ignored &&
          !r.payload.blocked,
      )
      .flatMap((r) => needs(r.payload.content).sizes);
    if (hints.length && new Set(hints).size === 1) context.hint = hints[0];
  }
  const answer = suggestion(k, content, context);
  const same = recent.find(
    (r) =>
      r.kind === "chat" &&
      r.payload.baseKey === answer.groupKey &&
      r.payload.version === k.version &&
      Date.now() - r.payload.groupStart < 30000,
  );
  const group =
    same && !same.answered && !same.payload.ignored
      ? same.payload.group
      : event.event_id;
  const duplicate = group !== event.event_id;
  const state =
    k.options.ai &&
    answer.priority !== "P3" &&
    (answer.priority !== "P0" || answer.intent === "口味反馈")
      ? "queued"
      : "rules";
  const groupStart = duplicate ? same!.payload.groupStart : Date.now();
  return {
    nickname,
    content,
    viewer,
    context,
    ...answer,
    baseKey: answer.groupKey,
    version: k.version,
    group,
    groupStart,
    state,
    skipReason:
      state === "queued"
        ? null
        : !k.options.ai
          ? "账号未开启豆包"
          : answer.priority === "P3"
            ? "互动或已过滤"
            : "敏感咨询直接转人工",
  };
}

async function catalog(c: PoolClient, owner: string) {
  return (
    await c.query(
      `SELECT id,name,category,detail,price,updated,spec,mime,valid_until::text AS expiry,
 (valid_until IS NULL OR valid_until >= (now() AT TIME ZONE 'Asia/Shanghai')::date) AS valid
 FROM knowledge WHERE owner=$1 AND NOT deleted ORDER BY updated DESC,id`,
      [owner],
    )
  ).rows;
}
async function saveItem(c: PoolClient, owner: string, b: Body, supplement = false, simulated = false, pending = false) {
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
      "门店信息",
      "营业时间",
      "门店地址",
      "使用规则",
      "常见问题",
      ...(supplement ? ["服务话术", "村庄资料"] : []),
    ].includes(category),
    "类型有误",
  );
  const price = field(b.price, 11, false) || null;
  check(!price || /^\d{1,8}(\.\d{1,2})?$/.test(price), "价格最多两位小数");
  const expiry = field(b.expiry, 10, false) || null;
  const prior = b.id
    ? (
        await c.query(
          "SELECT spec,category FROM knowledge WHERE owner=$1 AND id=$2 AND NOT deleted",
          [owner, uuid(b.id)],
        )
      ).rows[0]
    : null;
  check(
    simulated || pending || !(price || category === "优惠") ||
      expiry ||
      (prior?.spec?.provisional && category !== "优惠"),
    "价格和优惠必须填写有效期",
  );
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
  check(!id || prior?.category?.startsWith("模拟·") === simulated, "不能在模拟资料和正式资料之间移动条目");
  const params = [owner, name, detail, (simulated ? "模拟·" : pending ? "待核·" : "") + category, price, expiry, media, mime];
  let spec = prior?.spec ?? null;
  if (b.link !== undefined) {
    const link = Number(b.link);
    if (link) {
      check(
        Number.isInteger(link) &&
          link >= 1 &&
          link <= 999 &&
          ["套餐", "商品"].includes(category),
        "请核对链接编号和类别",
      );
      check(
        !(
          await c.query(
            "SELECT 1 FROM knowledge WHERE owner=$1 AND NOT deleted AND spec->>'link'=$2 AND id IS DISTINCT FROM $3::uuid",
            [owner, String(link), id],
          )
        ).rowCount,
        "链接编号已占用",
      );
      const aliases = field(b.aliases, 200, false)
        .split(/[,，、]/)
        .map((x) => x.trim())
        .filter(Boolean);
      const people = field(b.people, 10, false)
        .split(/[-–至]/)
        .filter(Boolean)
        .map(Number);
      check(
        people.length <= 2 &&
          people.every(
            (p, i) =>
              Number.isInteger(p) &&
              p > 0 &&
              p <= 100 &&
              (!i || people[0] <= p),
          ),
        "请核对适用人数",
      );
      spec = {
        link,
        aliases,
        people,
        flavor: field(b.flavor, 50, false),
        provisional: !expiry && Boolean(prior?.spec?.provisional),
      };
    } else {
      check(pending || !price || expiry, "请填写报价有效期");
      spec = null;
    }
  }
  if (id) {
    const result = await c.query(
      `UPDATE knowledge SET spec=$11,name=$2,detail=$3,category=$4,price=$5,valid_until=$6,media=CASE WHEN $10 THEN $7 ELSE media END,mime=CASE WHEN $10 THEN $8 ELSE mime END,updated=now() WHERE owner=$1 AND id=$9 AND NOT deleted`,
      [...params, id, !!media || b.removeFile === true, spec],
    );
    check(result.rowCount, "资料不存在");
  } else
    await c.query(
      "INSERT INTO knowledge(owner,name,detail,category,price,valid_until,media,mime,spec,updated) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp())",
      [...params, spec],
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
    await record(
      c,
      s,
      event_id,
      type,
      { ...(await chat(c, s, event)), timing: event.timing },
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
  if (b.action === "configure") {
    check(
      typeof b.common === "boolean" &&
        typeof b.merchant === "boolean" &&
        typeof b.ai === "boolean",
      "请核对知识库配置",
    );
    check(!b.ai || bindings().has(owner), "该工作区尚未开通豆包");
    check(
      b.voiceUnit === undefined || ["元", "米"].includes(String(b.voiceUnit)),
      "请选择口播价格单位",
    );
    await c.query(
      "UPDATE spaces SET common_enabled=$2,merchant_enabled=$3,ai_enabled=$4,voice_unit=coalesce($5,voice_unit) WHERE id=$1",
      [owner, b.common, b.merchant, b.ai, b.voiceUnit ?? null],
    );
    return;
  }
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
    if (b.reportId) {
      const report = await c.query("SELECT 1 FROM post_jobs WHERE id=$1 AND owner=$2 AND session_id=$3 AND state IN ('completed','partial')", [uuid(b.reportId), owner, source]);
      check(report.rowCount, "参考复盘报告不可用");
    }
    const draft = {
      reportId: b.reportId ? uuid(b.reportId) : undefined,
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
  if (b.action === "librarySave") {
    check(b.workspace === owner && destination(b.target), "工作区或目标库已变更，请重新打开。");
    const batch = b.autoImport === true ? await materializeDraft(owner, b) : undefined;
    const rows = batch?.rows ?? b.rows;
    check(Array.isArray(rows) && rows.length >= 1 && rows.length <= 50, "每次最多入库 50 条，请分批粘贴。");
    check(batch || rows.every(row => row?.id), "新增资料请刷新页面后使用豆包整理并入库。");
    const category = b.target === "service" ? "服务话术" : b.target === "village" ? "村庄资料" : null;
    const sample = rows.some(r => typeof r?.detail === "string" &&
      /均为虚构|纯属虚构|虚构(?:商家|门店|资料|数据)|不代表真实商家|仅供.{0,18}测试|仅用于.{0,15}测试|模拟商家资料/.test(r.detail));
    const simulated = batch?.simulated || b.simulated === true || sample;
    const existing = await catalog(c, owner);
    let added=0;
    const seen = new Set<string>();
    let total = 0;
    // Newest rows appear first in the catalog, so insert each paste in reverse.
    for (const row of b.autoImport === true ? [...rows].reverse() : rows) {
      check(row && typeof row === "object" && !Array.isArray(row), "资料格式有误");
      const name = field(row.name, 60), detail = field(row.detail, 1000);
      total += detail.length;
      check(total <= 18000, "请分批保存，每次最多 18000 字");
      // A repeated sentence in two different packages is not a duplicate record.
      const key = JSON.stringify([row.id,name,detail,category??row.category,row.price,row.expiry,row.link]);
      if(seen.has(key))continue;
      seen.add(key);
      let previous;
      if (row.id) {
        previous = (await c.query("SELECT category,spec FROM knowledge WHERE owner=$1 AND id=$2 AND NOT deleted FOR UPDATE", [owner,uuid(row.id)])).rows[0];
        check(previous && (category ? previous.category.replace(/^(模拟|待核)·/, "") === category : !["服务话术","村庄资料"].includes(previous.category.replace(/^(模拟|待核)·/, ""))), "资料不存在或已切换知识库");
      }
      const spec = previous?.spec;
      const kind = category ?? row.category;
      const price = category ? "" : row.price;
      const expiry = simulated ? "" : row.expiry;
      const pending = !category && !simulated && !expiry &&
        (b.autoImport === true && !row.id || previous?.category.startsWith("待核·")) &&
        !!(price || kind === "优惠" || /(?:直播间只要|直播价|优惠价|折后价|价格|售价|特价|原价)\s*[：:]?\s*[¥￥]?\s*\d/.test(detail));
      const storedKind = (simulated ? "模拟·" : pending ? "待核·" : "") + kind;
      if (!row.id && existing.some(x =>
          x.category === storedKind && x.detail.trim() === detail &&
          (x.expiry ?? "") === (expiry ?? "") && Number(x.price ?? 0) === Number(price || 0) &&
          (simulated || category || (x.spec?.link ?? 0) === Number(row.link || 0)))) continue;
      await saveItem(c, owner, {
        id: row.id, name, detail, category: category ?? row.category,
        price, expiry,
        link: simulated || category || (spec && String(spec.link)===row.link) ? undefined : row.link,
        aliases: spec?.aliases?.join("、"), people: spec?.people?.join("-"), flavor: spec?.flavor,
      }, !!category, simulated, pending);
      added++;
    }
    return {added,merged:rows.length-added};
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
    case "ignore":
    case "retry": {
      const event = field(b.event, 160);
      const row = (
        await c.query(
          "SELECT payload FROM events WHERE session_id=$1 AND event_id=$2 AND kind='chat' AND NOT answered FOR UPDATE",
          [s.id, event],
        )
      ).rows[0];
      check(row, "找不到待处理问题");
      let patch: Body = { ignored: b.ignored === true };
      if (b.action === "retry") {
        const k = await knowledge(c, owner);
        const answer = suggestion(k, row.payload.content, row.payload.context);
        check(
          k.options.ai &&
            answer.priority !== "P3" &&
            (answer.priority !== "P0" || answer.intent === "口味反馈") &&
            (!["queued", "running"].includes(row.payload.state) ||
              Date.now() - row.payload.groupStart > 12000),
          "请检查模型开关和问题状态",
        );
        patch = {
          ...answer,
          choice: null,
          usage: null,
          voiceRoute: null,
          skipReason: null,
          evidenceDraft: null,
          version: k.version,
          state: "queued",
          group: request,
          groupStart: Date.now(),
          baseKey: answer.groupKey,
          job: null,
        };
      }
      await c.query(
        "UPDATE events SET payload=payload||$3::jsonb WHERE session_id=$1 AND event_id=$2",
        [s.id, event, patch],
      );
      await record(c, s, request, b.action, { event, ignored: patch.ignored });
      break;
    }
    case "answer": {
      check(typeof b.answered === "boolean", "状态无效");
      const target = field(b.event, 160);
      const { rows } = await c.query(
        `SELECT event_id,payload FROM events WHERE session_id=$1 AND kind='chat'
      AND (event_id=$2 OR ($3 AND NOT answered AND NOT coalesce((payload->>'ignored')::boolean,false)
      AND payload->>'group'=(SELECT payload->>'group' FROM events WHERE session_id=$1 AND event_id=$2 AND kind='chat'))) FOR UPDATE`,
        [s.id, target, b.answered && b.together === true],
      );
      check(rows.length, "找不到问题");
      const k = await knowledge(c, owner);
      for (const row of rows) {
        const p = row.payload;
        const weather = p.intents?.some((t: string) =>
          ["天气", "日出日落"].includes(t),
        );
        const fresh =
          p.version !== k.version || weather
            ? suggestion(k, p.content, p.context)
            : undefined;
        const patch =
          fresh &&
          (p.version !== k.version ||
            fresh.brief !== (p.evidenceDraft ?? p.brief) ||
            fresh.status !== p.status)
            ? {
                ...fresh,
                version: k.version,
                state: "rules",
                voiceRoute: "规则建议",
                skipReason: "已按最新资料重新生成",
                choice: null,
                usage: null,
                evidenceDraft: null,
              }
            : {};
        await c.query(
          `UPDATE events SET answered=$1,payload=payload||$4::jsonb||
          jsonb_build_object('answeredAt',CASE WHEN $1 THEN now() ELSE null END,'ignored',false) WHERE session_id=$2 AND event_id=$3`,
          [b.answered, s.id, row.event_id, patch],
        );
      }
      await record(c, s, request, "answer", {
        events: rows.map((r) => r.event_id),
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
            nickname: fromWindow
              ? "窗口识别"
              : s.mode === "demo"
                ? b.person === "B"
                  ? "模拟观众 B"
                  : "模拟观众 A"
                : "观众",
            id:
              s.mode === "demo"
                ? b.person === "B"
                  ? "9002"
                  : "9001"
                : undefined,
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
  const k = await knowledge(c, owner);
  const { items, version, options, allowed } = k;
  if (current && sessions.some((s) => s.id === current && !s.ended)) {
    // Live answers must follow corrections and expiry. Archive payloads stay historical.
    for (const event of events) {
      if (event.kind !== "chat") continue;
      const p = event.payload;
      if (
        p.version !== version ||
        p.intents?.some((t: string) => ["天气", "日出日落"].includes(t))
      ) {
        const fresh = suggestion(k, p.content, p.context);
        if (
          p.version !== version ||
          fresh.brief !== (p.evidenceDraft ?? p.brief) ||
          fresh.status !== p.status
        )
          event.payload = {
            ...p,
            ...fresh,
            version,
            state: "rules",
            voiceRoute: "规则建议",
            usage: null,
            choice: null,
            evidenceDraft: null,
            skipReason: "已按最新资料重新生成",
            topic: fresh.topic,
          };
      }
      if (
        ["queued", "running"].includes(event.payload.state) &&
        Date.now() - p.groupStart > 12000
      )
        event.payload.state = "failed";
    }
  }
  const groups = new Map<string, pg.QueryResultRow[]>();
  for (const e of events.filter((e) => e.kind === "chat")) {
    const p = e.payload;
    const key = JSON.stringify([
      p.group ?? e.event_id,
      p.baseKey,
      e.answered,
      !!p.ignored,
    ]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  for (const rows of groups.values()) {
    const people = rows.every((r) => r.payload.viewer)
      ? new Set(rows.map((r) => r.payload.viewer)).size
      : null;
    for (const row of rows) {
      row.payload.hasViewer = !!row.payload.viewer;
      delete row.payload.viewer;
      row.payload.count = rows.length;
      row.payload.people = people;
      if (
        current &&
        sessions.some((s) => s.id === current && !s.ended) &&
        !row.answered &&
        row.payload.priority === "P2" &&
        (rows.length >= 3 || Date.now() - row.received.getTime() > 60000)
      )
        row.payload.priority = "P1";
    }
  }
  return {
    options,
    allowed,
    village,
    servicePolicy,
    policyVersion,
    villageVersion,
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
    simulationItems: k.simulationItems,
    pendingItems: k.pendingItems,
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
      if (["libraryAsk", "libraryAnswer", "libraryAskCancel"].includes(String(b.action))) {
        check(b.workspace === owner, "请在当前工作区使用知识库问答。");
        check(destination(b.scope) || b.scope === "all", "请选择查询范围。");
        const snapshot = sourceSnapshot(await catalog(c, owner), b.scope);
        return { data: await questionRequest(owner, b, snapshot) };
      }
      if (["libraryDraft","libraryStatus","libraryCancel"].includes(String(b.action))) {
        check(b.workspace === owner, "请在当前工作区使用豆包整理。");
        const draft = await draftRequest(owner, b);
        return { data: draft };
      }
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
      const summary = ["open", "read"].includes(String(b.action)) ? undefined : await mutate(c, owner, b, replay);
      const data = await snapshot(c, owner, b);
      return { data: b.action === "librarySave" ? { ...data, libraryResult:summary } : data };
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
        .writeHead(["libraryDraft", "libraryAsk"].includes(String(b.action)) ? 202 : 200, { "Content-Type": "application/json" })
        .end(JSON.stringify(result.data));
  } catch (e) {
    const userError = e instanceof Invalid || e instanceof DraftError || e instanceof SyntaxError;
    if (!userError) console.error("workspace: database operation failed");
    res
      .writeHead(userError ? 400 : 503, { "Content-Type": "application/json" })
      .end(
        JSON.stringify({
          error:
            e instanceof Invalid || e instanceof DraftError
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
    await db.query(
      "SELECT spaces.ai_enabled,knowledge.spec FROM sessions,next_plans,spaces,knowledge LIMIT 0",
    );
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
